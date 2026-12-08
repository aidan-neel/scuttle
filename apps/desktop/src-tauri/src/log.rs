use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};

use regex::Regex;
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

pub const SERVER_LOG_MAX_BYTES: u64 = 5 * 1024 * 1024;
pub const DESKTOP_LOG_MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_FIELD_CHARS: usize = 4_000;
const MAX_DEPTH: usize = 4;
const MAX_ARRAY_ITEMS: usize = 50;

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
            r#"(?i)\b([\w.-]*(?:token|secret|passw(?:or)?d|api[-_]?key|private[-_]?key|credential|cookie)[\w.-]*)("?\s*[=:]\s*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;&"'}]+)"#,
            "${1}${2}[redacted]",
        ),
        (
            r#"(?i)\b(authorization)("?\s*[=:]\s*)("(?:[^"\\]|\\.)*"|[^\r\n,;}]+)"#,
            "${1}${2}[redacted]",
        ),
    ]
    .into_iter()
    .map(|(pattern, replacement)| (compiled(pattern), replacement))
    .collect()
});

#[allow(clippy::expect_used)]
fn compiled(pattern: &str) -> Regex {
    Regex::new(pattern).expect("redaction patterns are static and valid")
}

/// Appends to `<dir>/<name>` and moves it to `<stem>.1.log` once it would pass `max_bytes`.
#[derive(Clone)]
pub struct RotatingLog {
    inner: Arc<Mutex<Paths>>,
    max_bytes: u64,
}

struct Paths {
    dir: PathBuf,
    current: PathBuf,
    archive: PathBuf,
}

impl RotatingLog {
    pub fn new(dir: &Path, file_name: &str, max_bytes: u64) -> Self {
        let stem = file_name.strip_suffix(".log").unwrap_or(file_name);
        let paths = Paths {
            dir: dir.to_path_buf(),
            current: dir.join(file_name),
            archive: dir.join(format!("{stem}.1.log")),
        };

        Self {
            inner: Arc::new(Mutex::new(paths)),
            max_bytes,
        }
    }

    pub fn append(&self, bytes: &[u8]) {
        let Ok(paths) = self.inner.lock() else {
            return;
        };
        let keep = usize::try_from(self.max_bytes).unwrap_or(usize::MAX);
        let tail = &bytes[bytes.len().saturating_sub(keep)..];

        // Logging is best effort: a full disk or a locked file must never take the shell down.
        let _ = append_rotating(&paths, tail, self.max_bytes);
    }
}

fn append_rotating(paths: &Paths, bytes: &[u8], max_bytes: u64) -> std::io::Result<()> {
    match fs::symlink_metadata(&paths.current) {
        Ok(meta) if !meta.is_file() => return Ok(()),
        Ok(meta) if meta.len() + bytes.len() as u64 > max_bytes => {
            fs::rename(&paths.current, &paths.archive)?;
        }
        Ok(_) => {}
        Err(_) => create_private_dir(&paths.dir)?,
    }

    let mut options = OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);

    options.open(&paths.current)?.write_all(bytes)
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
        assert_eq!(fields, "password=[redacted] api_key=[redacted] user=ok");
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
        RotatingLog::new(&dir, "server.log", 4).append(b"abcdef");

        assert_eq!(
            fs::read(dir.join("server.log")).unwrap_or_default(),
            b"cdef"
        );
        let _ = fs::remove_dir_all(dir);
    }
}
