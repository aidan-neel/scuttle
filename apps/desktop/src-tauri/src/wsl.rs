use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;

const IGNORED_DISTROS: [&str; 2] = ["docker-desktop", "docker-desktop-data"];
const FORWARDED_ENV: [&str; 2] = ["DO_NOT_TRACK", "SCUTTLE_TELEMETRY"];
const LIST_TIMEOUT: Duration = Duration::from_secs(10);
pub const SIGNAL_TIMEOUT: Duration = Duration::from_millis(1_500);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WslDistro {
    pub name: String,
    pub is_default: bool,
    pub state: String,
    pub version: u32,
}

#[derive(Default)]
pub struct DistroCache {
    entry: Option<(u64, Vec<WslDistro>)>,
}

impl DistroCache {
    pub fn get(&self, now_ms: u64, ttl_ms: u64) -> Option<Vec<WslDistro>> {
        self.entry.as_ref().and_then(|(stored_ms, distros)| {
            (now_ms.saturating_sub(*stored_ms) < ttl_ms).then(|| distros.clone())
        })
    }

    pub fn store(&mut self, now_ms: u64, distros: Vec<WslDistro>) {
        self.entry = Some((now_ms, distros));
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopSignal {
    Term,
    Kill,
}

impl StopSignal {
    const fn name(self) -> &'static str {
        match self {
            Self::Term => "TERM",
            Self::Kill => "KILL",
        }
    }
}

/// `wsl.exe -l -v` prints UTF-16LE, usually without a BOM; UTF-8 output appears under some locales.
pub fn decode_output(raw: &[u8]) -> String {
    let utf16 = |bytes: &[u8]| {
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    };
    let text = if let Some(rest) = raw.strip_prefix(&[0xff, 0xfe]) {
        utf16(rest)
    } else if let Some(rest) = raw.strip_prefix(&[0xef, 0xbb, 0xbf]) {
        String::from_utf8_lossy(rest).into_owned()
    } else if looks_utf16le(raw) {
        utf16(raw)
    } else {
        String::from_utf8_lossy(raw).into_owned()
    };

    text.trim_start_matches('\u{feff}').replace('\0', "")
}

fn looks_utf16le(raw: &[u8]) -> bool {
    let sample = &raw[..raw.len().min(64)];

    sample
        .chunks_exact(2)
        .any(|pair| pair[1] == 0 && pair[0] != 0)
}

pub fn parse_list_verbose(raw: &[u8]) -> Vec<WslDistro> {
    decode_output(raw).lines().filter_map(parse_line).collect()
}

fn parse_line(raw: &str) -> Option<WslDistro> {
    let line = raw.trim();
    let (is_default, rest) = match line.strip_prefix('*') {
        Some(rest) => (true, rest.trim_start()),
        None => (false, line),
    };
    let (rest, version) = rest.trim_end().rsplit_once(char::is_whitespace)?;
    let (name, state) = rest.trim_end().rsplit_once(char::is_whitespace)?;
    let version: u32 = version.parse().ok()?;
    let name = name.trim();
    let ignored = IGNORED_DISTROS.contains(&name.to_ascii_lowercase().as_str());
    if version == 0 || name.is_empty() || state.is_empty() || ignored {
        return None;
    }

    Some(WslDistro {
        name: name.to_owned(),
        is_default,
        state: state.to_owned(),
        version,
    })
}

pub async fn list_distros() -> Vec<WslDistro> {
    let mut command = tokio::process::Command::new("wsl.exe");
    command
        .args(["-l", "-v"])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    hide_console(&mut command);
    match tokio::time::timeout(LIST_TIMEOUT, command.output()).await {
        Ok(Ok(output)) if output.status.success() => parse_list_verbose(&output.stdout),
        _ => Vec::new(),
    }
}

pub fn hide_console(command: &mut tokio::process::Command) {
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    #[cfg(not(windows))]
    let _ = command;
}

fn sh_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

pub struct LaunchScript<'a> {
    pub server_script_win: &'a str,
    pub web_dist_win: Option<&'a str>,
    pub astack_win: Option<&'a str>,
    pub data_folder: &'a str,
    pub preferred_port: u16,
    pub cache_key: Option<&'a str>,
    pub forwarded_env: Vec<(String, String)>,
}

const PATH_PREAMBLE: &str = r#"set -eu
for dir in "$HOME/.bun/bin" "$HOME/.local/bin" "$HOME/.opencode/bin" "$HOME/.cargo/bin" "$HOME/.npm-global/bin"; do
  if [ -d "$dir" ]; then case ":$PATH:" in *":$dir:"*) ;; *) PATH="$dir:$PATH" ;; esac; fi
done
export PATH
BUN_BIN="$(command -v bun 2>/dev/null || true)"
for candidate in "$HOME/.bun/bin/bun" "/usr/local/bin/bun" "$HOME/.local/bin/bun"; do
  if [ -z "$BUN_BIN" ] && [ -x "$candidate" ]; then BUN_BIN="$candidate"; fi
done
if [ -z "$BUN_BIN" ]; then
  echo "Bun runtime not found in this WSL distro. Install Bun (curl -fsSL https://bun.sh/install | bash) and try again." >&2
  exit 127
fi
echo "SCUTTLE_SERVER_PID $$""#;

pub fn launch_script(options: &LaunchScript<'_>) -> String {
    let folder = options.data_folder;
    let mut lines: Vec<String> = vec![
        PATH_PREAMBLE.to_owned(),
        format!(
            r#"SERVER_SCRIPT="$(wslpath -u {})""#,
            sh_quote(options.server_script_win)
        ),
    ];
    if let Some(web) = options.web_dist_win {
        lines.push(format!(r#"WEB_DIST="$(wslpath -u {})""#, sh_quote(web)));
    }
    if let Some(astack) = options.astack_win {
        lines.push(format!(
            r#"ASTACK_DIR="$(wslpath -u {})""#,
            sh_quote(astack)
        ));
    }
    if let Some(key) = options.cache_key {
        lines.extend(runtime_cache_lines(
            folder,
            key,
            options.web_dist_win.is_some(),
            options.astack_win.is_some(),
        ));
    }
    lines.extend([
        r#"export SCUTTLE_HOST="127.0.0.1""#.to_owned(),
        format!(r#"export SCUTTLE_PORT="{}""#, options.preferred_port),
        r#"export SCUTTLE_PORT_FALLBACK="1""#.to_owned(),
        format!(r#"export SCUTTLE_DB_PATH="$HOME/.local/share/{folder}/state.sqlite""#),
        r#"export SCUTTLE_SEED_CWD_PROJECT="0""#.to_owned(),
        r#"export SCUTTLE_EXIT_ON_STDIN_EOF="1""#.to_owned(),
        r#"export SCUTTLE_READY_TOKEN="1""#.to_owned(),
        r#"export SCUTTLE_HYDRATE_SHELL_PATH="1""#.to_owned(),
    ]);
    if options.web_dist_win.is_some() {
        lines.push(r#"export SCUTTLE_WEB_DIST_DIR="$WEB_DIST""#.to_owned());
    }
    if options.astack_win.is_some() {
        lines.push(r#"export SCUTTLE_ASTACK_DIR="$ASTACK_DIR""#.to_owned());
    }
    for (key, value) in &options.forwarded_env {
        lines.push(format!("export {key}={}", sh_quote(value)));
    }
    lines.push(r#"cd "$HOME" 2>/dev/null || true"#.to_owned());
    lines.push(r#"exec "$BUN_BIN" "$SERVER_SCRIPT""#.to_owned());

    lines.join("\n")
}

pub fn forwarded_env(read: impl Fn(&str) -> Option<String>) -> Vec<(String, String)> {
    FORWARDED_ENV
        .iter()
        .filter_map(|key| read(key).map(|value| ((*key).to_owned(), value)))
        .collect()
}

/// Reading the bundle through WSL's 9P bridge is slow, so each build is copied into the distro
/// once. A launch marks its copy with its pid, and pruning skips copies with a live owner.
fn runtime_cache_lines(folder: &str, key: &str, web: bool, astack: bool) -> Vec<String> {
    let mut copies = vec![r#"cp -R "$(dirname "$SERVER_SCRIPT")" "$RUNTIME_STAGE/server""#];
    if web {
        copies.push(r#"cp -R "$WEB_DIST" "$RUNTIME_STAGE/web""#);
    }
    if astack {
        copies.push(r#"cp -R "$ASTACK_DIR" "$RUNTIME_STAGE/astack""#);
    }
    copies.push(r#"touch "$RUNTIME_STAGE/.complete""#);
    let mut lines = vec![
        format!(r#"RUNTIME_ROOT="${{XDG_CACHE_HOME:-$HOME/.cache}}/scuttle/runtime/{folder}""#),
        format!(r#"RUNTIME_DIR="$RUNTIME_ROOT/{key}""#),
        r#"if [ ! -f "$RUNTIME_DIR/.complete" ]; then"#.to_owned(),
        r#"  RUNTIME_STAGE="$RUNTIME_ROOT/.stage-$$""#.to_owned(),
        r#"  rm -rf "$RUNTIME_STAGE" 2>/dev/null || true"#.to_owned(),
        format!(r#"  if mkdir -p "$RUNTIME_STAGE" && {}; then"#, copies.join(" && ")),
        r#"    mv -T "$RUNTIME_STAGE" "$RUNTIME_DIR" 2>/dev/null || true"#.to_owned(),
        "  fi".to_owned(),
        r#"  rm -rf "$RUNTIME_STAGE" 2>/dev/null || true"#.to_owned(),
        "fi".to_owned(),
        r#"if [ -f "$RUNTIME_DIR/.complete" ] && mkdir -p "$RUNTIME_DIR/.owners" 2>/dev/null && touch "$RUNTIME_DIR/.owners/$$" 2>/dev/null; then"#.to_owned(),
        r#"  SERVER_SCRIPT="$RUNTIME_DIR/server/$(basename "$SERVER_SCRIPT")""#.to_owned(),
    ];
    if web {
        lines.push(r#"  WEB_DIST="$RUNTIME_DIR/web""#.to_owned());
    }
    if astack {
        lines.push(r#"  ASTACK_DIR="$RUNTIME_DIR/astack""#.to_owned());
    }
    lines.extend(
        [
            r#"  for stale in "$RUNTIME_ROOT"/* "$RUNTIME_ROOT"/.stage-*; do"#,
            r#"    [ -e "$stale" ] && [ "$stale" != "$RUNTIME_DIR" ] || continue"#,
            r#"    case "$stale" in *"/.stage-"*) kill -0 "${stale##*.stage-}" 2>/dev/null && continue ;; esac"#,
            "    in_use=0",
            r#"    for owner in "$stale"/.owners/*; do"#,
            r#"      [ -e "$owner" ] && kill -0 "${owner##*/}" 2>/dev/null && in_use=1 && break"#,
            "    done",
            r#"    [ "$in_use" = 1 ] || rm -rf "$stale" 2>/dev/null || true"#,
            "  done",
            "fi",
        ]
        .map(str::to_owned),
    );

    lines
}

/// `--exec` skips WSL's outer shell, so Windows argument quoting never mangles the script.
pub fn spawn_args(distro: &str, script: &str) -> Vec<String> {
    let encoded = STANDARD.encode(script);

    vec![
        "-d".into(),
        distro.into(),
        "--exec".into(),
        "bash".into(),
        "-lc".into(),
        format!(r#"eval "$(printf '%s' '{encoded}' | base64 -d)""#),
    ]
}

pub fn signal_args(distro: &str, pid: u32, signal: StopSignal) -> Vec<String> {
    [
        "-d",
        distro,
        "--exec",
        "sh",
        "-c",
        r#"kill -s "$1" "$2""#,
        "sh",
        signal.name(),
    ]
    .map(str::to_owned)
    .into_iter()
    .chain([pid.to_string()])
    .collect()
}

pub async fn signal_process(distro: String, pid: u32, signal: StopSignal) {
    let mut command = tokio::process::Command::new("wsl.exe");
    command
        .args(signal_args(&distro, pid, signal))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    hide_console(&mut command);
    let _ = tokio::time::timeout(SIGNAL_TIMEOUT, command.status()).await;
}

/// Keyed on name, size, and mtime: every build rewrites `server.mjs`, so it always gets a new key.
pub fn runtime_cache_key(paths: &[PathBuf]) -> Option<String> {
    let mut hasher = DefaultHasher::new();
    for path in paths {
        let meta = std::fs::metadata(path).ok()?;
        let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
        path.file_name().hash(&mut hasher);
        meta.len().hash(&mut hasher);
        modified.as_millis().hash(&mut hasher);
    }

    Some(format!("{:016x}", hasher.finish()))
}

pub fn cache_key_inputs(
    server_script: &Path,
    web: Option<&Path>,
    astack: Option<&Path>,
) -> Vec<PathBuf> {
    let mut inputs = vec![server_script.to_path_buf()];
    if let Some(dir) = server_script.parent() {
        inputs.push(dir.join("stdioBridge.mjs"));
    }
    inputs.extend(web.map(|dir| dir.join("index.html")));
    inputs.extend(astack.map(Path::to_path_buf));

    inputs
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16(text: &str, bom: bool) -> Vec<u8> {
        let mut bytes = if bom { vec![0xff, 0xfe] } else { Vec::new() };
        bytes.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        bytes
    }

    const LISTING: &str = "  NAME                   STATE           VERSION\r\n* Ubuntu-24.04           Running         2\r\n  docker-desktop         Stopped         2\r\n  Debian Testing         Stopped         1\r\n";

    #[test]
    fn parses_utf16le_listings_with_and_without_a_bom() {
        for bom in [true, false] {
            let distros = parse_list_verbose(&utf16(LISTING, bom));

            assert_eq!(distros.len(), 2);
            assert_eq!(
                distros[0],
                WslDistro {
                    name: "Ubuntu-24.04".into(),
                    is_default: true,
                    state: "Running".into(),
                    version: 2
                }
            );
            assert_eq!(distros[1].name, "Debian Testing");
            assert!(!distros[1].is_default);
        }
    }

    #[test]
    fn parses_utf8_listings_and_skips_the_header() {
        let distros = parse_list_verbose(LISTING.as_bytes());

        assert_eq!(distros.len(), 2);
        assert_eq!(distros[1].version, 1);
    }

    #[test]
    fn ignores_garbage_and_empty_output() {
        assert!(parse_list_verbose(b"").is_empty());
        assert!(
            parse_list_verbose(b"Windows Subsystem for Linux has no installed distributions.")
                .is_empty()
        );
    }

    #[test]
    fn builds_a_launch_script_with_quoted_paths_and_forwarded_env() {
        let script = launch_script(&LaunchScript {
            server_script_win: r"C:\Program Files\Scuttle's\server\server.mjs",
            web_dist_win: Some(r"C:\app\web"),
            astack_win: None,
            data_folder: "scuttle",
            preferred_port: 4312,
            cache_key: Some("abc"),
            forwarded_env: vec![("DO_NOT_TRACK".into(), "1".into())],
        });

        assert!(script.contains(r"wslpath -u 'C:\Program Files\Scuttle'\''s\server\server.mjs'"));
        assert!(
            script.contains(r#"export SCUTTLE_DB_PATH="$HOME/.local/share/scuttle/state.sqlite""#)
        );
        assert!(script.contains(r#"export SCUTTLE_EXIT_ON_STDIN_EOF="1""#));
        assert!(script.contains(r#"export SCUTTLE_READY_TOKEN="1""#));
        assert!(script.contains(r#"export SCUTTLE_HYDRATE_SHELL_PATH="1""#));
        assert!(script.contains("scuttle/runtime/scuttle"));
        assert!(script.contains("export DO_NOT_TRACK='1'"));
        assert!(!script.contains("ASTACK_DIR"));
        assert!(script.ends_with(r#"exec "$BUN_BIN" "$SERVER_SCRIPT""#));
    }

    #[test]
    fn encodes_the_script_so_wsl_never_reinterprets_it() {
        let args = spawn_args("Ubuntu", "echo \"$HOME\"");

        assert_eq!(args[..5], ["-d", "Ubuntu", "--exec", "bash", "-lc"]);
        assert_eq!(
            args[5],
            r#"eval "$(printf '%s' 'ZWNobyAiJEhPTUUi' | base64 -d)""#
        );
    }

    #[test]
    fn signals_the_server_pid_inside_the_distro() {
        assert_eq!(
            signal_args("Ubuntu", 42, StopSignal::Term),
            [
                "-d",
                "Ubuntu",
                "--exec",
                "sh",
                "-c",
                r#"kill -s "$1" "$2""#,
                "sh",
                "TERM",
                "42"
            ]
        );
    }

    #[test]
    fn forwards_only_the_telemetry_opt_outs() {
        let env = forwarded_env(|key| (key == "SCUTTLE_TELEMETRY").then(|| "0".to_owned()));

        assert_eq!(env, [("SCUTTLE_TELEMETRY".to_owned(), "0".to_owned())]);
    }

    #[test]
    fn caches_distro_listings_until_the_ttl_expires() {
        let mut cache = DistroCache::default();
        let distros = vec![WslDistro {
            name: "Ubuntu".into(),
            is_default: true,
            state: "Running".into(),
            version: 2,
        }];
        cache.store(1_000, distros.clone());

        assert_eq!(cache.get(30_999, 30_000), Some(distros));
        assert_eq!(cache.get(31_000, 30_000), None);
    }
}
