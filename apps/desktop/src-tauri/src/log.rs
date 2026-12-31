use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::thread;

use regex::Regex;
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

pub const SERVER_LOG_MAX_BYTES: u64 = 5 * 1024 * 1024;
pub const DESKTOP_LOG_MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_FIELD_CHARS: usize = 4_000;
const MAX_DEPTH: usize = 4;
const MAX_ARRAY_ITEMS: usize = 50;
const LOG_QUEUE: usize = 1_024;

static SECRET_KEY: LazyLock<Regex> = LazyLock::new(|| {
    compiled(r"(?i)token|secret|password|passwd|authorization|cookie|api[-_]?key|credential")
});

static SECRET_VALUES: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
    [
        (r#"(?i)\b([a-z][\w+.-]*://)[^\s/@"'<>]+@"#, "${1}[redacted]@"),
        (
            r#"(?i)\b([a-z][\w+.-]*://[^\s?#"'<>]+)[?#][^\s"'<>]*"#,
            "${1}?[redacted]",
        ),
        (r"(?i)\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+", "${1} [redacted]"),
        (r"\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}", "${1}-[redacted]"),
        (r"\b(gh[pousr]|github_pat)_[A-Za-z0-9_]{8,}", "${1}_[redacted]"),
        (
            r#"(?i)\b([\w.-]*(?:token|secret|passw(?:or)?d|api[-_]?key|private[-_]?key|credential|cookie)[\w.-]*)("?\s*[=:]\s*)(?:(")(?:[^"\\]|\\.)*"|(')[^']*'|[^\s,;&"'}]+)"#,
            "${1}${2}${3}${4}[redacted]${3}${4}",
        ),
        (
            r#"(?i)\b(authorization)("?\s*[=:]\s*)(?:(")(?:[^"\\]|\\.)*"|[^\r\n,;}]+)"#,
            "${1}${2}${3}[redacted]${3}",
        ),
    ]
    .into_iter()
    .map(|(pattern, replacement)| (compiled(pattern), replacement))
    .collect()
});

/// Substrings every secret pattern needs, so a line without one skips the regex passes entirely.
const SECRET_HINTS: &[&[u8]] = &[
    b"://",
    b"bearer",
    b"basic",
    b"sk-",
    b"pk-",
    b"rk-",
    b"gh",
    b"token",
    b"secret",
    b"pass",
    b"api",
    b"private",
    b"credential",
    b"cookie",
    b"auth",
];

fn involves_secret(text: &str) -> bool {
    let bytes = text.as_bytes();
    SECRET_HINTS
        .iter()
        .any(|hint| contains_ascii_ci(bytes, hint))
}

fn contains_ascii_ci(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window.eq_ignore_ascii_case(needle))
}

#[allow(clippy::expect_used)]
fn compiled(pattern: &str) -> Regex {
    Regex::new(pattern).expect("redaction patterns are static and valid")
}

/// Appends to `<dir>/<name>` and moves it to `<stem>.1.log` once it would pass `max_bytes`.
/// A dedicated thread owns the open file, so callers never touch the disk. When the queue is
/// full, lines are dropped rather than stalling a server pipe or the UI thread.
#[derive(Clone)]
pub struct RotatingLog {
    queue: SyncSender<Job>,
    max_bytes: u64,
}

enum Job {
    Append(Vec<u8>),
    Flush(mpsc::Sender<()>),
}

struct Paths {
    dir: PathBuf,
    current: PathBuf,
    archive: PathBuf,
}

impl RotatingLog {
    pub fn new(dir: &Path, file_name: &str, max_bytes: u64) -> Self {
        let stem = file_name.strip_suffix(".log").unwrap_or(file_name);
        let writer = Writer {
            paths: Paths {
                dir: dir.to_path_buf(),
                current: dir.join(file_name),
                archive: dir.join(format!("{stem}.1.log")),
            },
            max_bytes,
            file: None,
            written: 0,
        };
        let (queue, jobs) = mpsc::sync_channel(LOG_QUEUE);
        let _ = thread::Builder::new()
            .name(format!("log-{stem}"))
            .spawn(move || writer.run(&jobs));

        Self { queue, max_bytes }
    }

    pub fn append(&self, bytes: &[u8]) {
        let keep = usize::try_from(self.max_bytes).unwrap_or(usize::MAX);
        let tail = &bytes[bytes.len().saturating_sub(keep)..];

        let _ = self.queue.try_send(Job::Append(tail.to_vec()));
    }

    /// Blocks until every line queued before this call is on disk.
    pub fn flush(&self) {
        let (done, finished) = mpsc::channel();
        if self.queue.send(Job::Flush(done)).is_ok() {
            let _ = finished.recv();
        }
    }
}

struct Writer {
    paths: Paths,
    max_bytes: u64,
    file: Option<File>,
    written: u64,
}

impl Writer {
    fn run(mut self, jobs: &Receiver<Job>) {
        for job in jobs {
            match job {
                // Logging is best effort: a full disk or a locked file must never take the shell down.
                Job::Append(bytes) => {
                    if self.write(&bytes).is_err() {
                        self.file = None;
                    }
                }
                Job::Flush(done) => {
                    let _ = done.send(());
                }
            }
        }
    }

    fn write(&mut self, bytes: &[u8]) -> std::io::Result<()> {
        let incoming = bytes.len() as u64;
        if self.file.is_some() && self.written + incoming > self.max_bytes {
            self.file = None;
            fs::rename(&self.paths.current, &self.paths.archive)?;
            self.written = 0;
        }

        let file = match self.file.take() {
            Some(file) => file,
            None => self.open(incoming)?,
        };
        self.file.insert(file).write_all(bytes)?;
        self.written += incoming;

        Ok(())
    }

    fn open(&mut self, incoming: u64) -> std::io::Result<File> {
        let paths = &self.paths;
        self.written = match fs::symlink_metadata(&paths.current) {
            Ok(meta) if !meta.is_file() => {
                return Err(std::io::Error::other("the log path is not a regular file"));
            }
            Ok(meta) if meta.len() + incoming > self.max_bytes => {
                fs::rename(&paths.current, &paths.archive)?;
                0
            }
            Ok(meta) => meta.len(),
            Err(_) => {
                create_private_dir(&paths.dir)?;
                0
            }
        };

        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);

        options.open(&paths.current)
    }
}

fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);

    builder.create(dir)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level {
    Info,
    Warn,
    Error,
}

impl Level {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Info => "info",
            Self::Warn => "warn",
            Self::Error => "error",
        }
    }
}

/// The redacted JSON-lines log at `<app data>/logs/desktop.log`.
#[derive(Clone)]
pub struct DesktopLog {
    file: RotatingLog,
}

impl DesktopLog {
    pub fn new(log_dir: &Path) -> Self {
        Self {
            file: RotatingLog::new(log_dir, "desktop.log", DESKTOP_LOG_MAX_BYTES),
        }
    }

    pub fn log(&self, level: Level, event: &str, detail: &Value) {
        let ts = OffsetDateTime::now_utc()
            .format(&Rfc3339)
            .unwrap_or_default();
        self.file
            .append(log_entry(&ts, level, event, detail).as_bytes());
    }

    pub fn info(&self, event: &str, detail: &Value) {
        self.log(Level::Info, event, detail);
    }

    pub fn warn(&self, event: &str, detail: &Value) {
        self.log(Level::Warn, event, detail);
    }

    pub fn error(&self, event: &str, detail: &Value) {
        self.log(Level::Error, event, detail);
    }

    pub fn flush(&self) {
        self.file.flush();
    }
}

pub fn log_entry(ts: &str, level: Level, event: &str, detail: &Value) -> String {
    let mut entry = json!({ "ts": ts, "level": level.as_str(), "event": event });
    if let Some(map) = entry.as_object_mut() {
        map.insert("detail".into(), sanitize(detail, 0));
    }

    format!("{entry}\n")
}

/// Masks tokens, credentials, and secret assignments in free text such as server output.
pub fn redact_secrets(text: &str) -> String {
    if !involves_secret(text) {
        return text.to_owned();
    }
    SECRET_VALUES
        .iter()
        .fold(text.to_owned(), |current, (pattern, replacement)| {
            pattern.replace_all(&current, *replacement).into_owned()
        })
}

pub fn redact_text(text: &str) -> String {
    let redacted = redact_secrets(text);
    let total = redacted.chars().count();
    if total <= MAX_FIELD_CHARS {
        return redacted;
    }

    let kept: String = redacted.chars().take(MAX_FIELD_CHARS).collect();

    format!("{kept}… ({} more chars)", total - MAX_FIELD_CHARS)
}

pub fn sanitize(value: &Value, depth: usize) -> Value {
    match value {
        Value::String(text) => Value::String(redact_text(text)),
        Value::Array(_) | Value::Object(_) if depth >= MAX_DEPTH => "[nested]".into(),
        Value::Array(items) => items
            .iter()
            .take(MAX_ARRAY_ITEMS)
            .map(|item| sanitize(item, depth + 1))
            .collect(),
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, item)| {
                    let clean = if SECRET_KEY.is_match(key) {
                        "[redacted]".into()
                    } else {
                        sanitize(item, depth + 1)
                    };
                    (key.clone(), clean)
                })
                .collect::<Map<_, _>>(),
        ),
        other => other.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    #[test]
    fn redacts_bearer_tokens_and_assignments() {
        let header = redact_text("Authorization: Bearer abc.def");
        let fields = redact_text("password=hunter2 api_key=\"xyz\" user=ok");

        assert_eq!(header, "Authorization: [redacted]");
        assert_eq!(fields, "password=[redacted] api_key=\"[redacted]\" user=ok");
    }

    #[test]
    fn keeps_a_redacted_json_line_parseable() {
        let line = redact_secrets(r#"{"url":"http://127.0.0.1:1","token":"s3cr\"et","n":1}"#);
        let parsed: Value = serde_json::from_str(&line).unwrap_or_default();

        assert_eq!(parsed["url"], "http://127.0.0.1:1");
        assert_eq!(parsed["token"], "[redacted]");
        assert_eq!(parsed["n"], 1);
    }

    #[test]
    fn redacts_url_credentials_and_query_strings() {
        let redacted = redact_text("fetch https://user:pw@example.com/a?token=1#x failed");

        assert_eq!(
            redacted,
            "fetch https://[redacted]@example.com/a?[redacted] failed"
        );
    }

    #[test]
    fn redacts_provider_key_shapes() {
        let redacted = redact_text("keys sk-abcdefghijk ghp_abcdefghijklmnop");

        assert_eq!(redacted, "keys sk-[redacted] ghp_[redacted]");
    }

    #[test]
    fn skips_the_regex_passes_for_lines_without_secret_markers() {
        let line = "server listening on 127.0.0.1 port 4310";

        assert!(!involves_secret(line));
        assert_eq!(redact_secrets(line), line);
    }

    #[test]
    fn keeps_redacting_lines_that_carry_a_marker() {
        assert!(involves_secret("Connection: keep-alive AUTHORIZATION"));
        assert_eq!(
            redact_secrets("API_KEY=xyz password=hunter2"),
            "API_KEY=[redacted] password=[redacted]"
        );
    }

    #[test]
    fn redacts_secret_keys_in_nested_objects() {
        let detail = json!({ "headers": { "Cookie": "a=b", "accept": "json" }, "list": ["ok"] });
        let clean = sanitize(&detail, 0);

        assert_eq!(clean["headers"]["Cookie"], "[redacted]");
        assert_eq!(clean["headers"]["accept"], "json");
        assert_eq!(clean["list"][0], "ok");
    }

    #[test]
    fn replaces_values_deeper_than_the_depth_limit() {
        let detail = json!({ "a": { "b": { "c": { "d": { "e": 1 } } } } });

        assert_eq!(sanitize(&detail, 0)["a"]["b"]["c"]["d"], "[nested]");
    }

    #[test]
    fn clips_long_fields_and_reports_the_remainder() {
        let redacted = redact_text(&"x".repeat(MAX_FIELD_CHARS + 5));

        assert!(redacted.ends_with("… (5 more chars)"));
    }

    #[test]
    fn writes_one_json_line_per_entry() {
        let line = log_entry(
            "2026-01-01T00:00:00Z",
            Level::Warn,
            "probe",
            &json!({ "token": "t" }),
        );
        let parsed: Value = serde_json::from_str(line.trim_end()).unwrap_or_default();

        assert!(line.ends_with('\n'));
        assert_eq!(parsed["level"], "warn");
        assert_eq!(parsed["detail"]["token"], "[redacted]");
    }

    #[test]
    fn rotates_once_the_cap_would_be_exceeded() {
        let dir = scratch_dir("rotate");
        let log = RotatingLog::new(&dir, "server.log", 10);
        log.append(b"123456");
        log.append(b"789012");
        log.flush();

        assert_eq!(
            fs::read(dir.join("server.1.log")).unwrap_or_default(),
            b"123456"
        );
        assert_eq!(
            fs::read(dir.join("server.log")).unwrap_or_default(),
            b"789012"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn keeps_only_the_tail_of_an_oversized_chunk() {
        let dir = scratch_dir("tail");
        let log = RotatingLog::new(&dir, "server.log", 4);
        log.append(b"abcdef");
        log.flush();

        assert_eq!(
            fs::read(dir.join("server.log")).unwrap_or_default(),
            b"cdef"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn keeps_appending_to_the_open_file_until_the_cap() {
        let dir = scratch_dir("reuse");
        let log = RotatingLog::new(&dir, "server.log", 8);
        for line in [b"ab", b"cd", b"ef", b"gh", b"ij"] {
            log.append(line);
        }
        log.flush();

        assert_eq!(
            fs::read(dir.join("server.1.log")).unwrap_or_default(),
            b"abcdefgh"
        );
        assert_eq!(fs::read(dir.join("server.log")).unwrap_or_default(), b"ij");
        let _ = fs::remove_dir_all(dir);
    }
}
