use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Deserialize;
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, sleep, sleep_until, timeout};

use crate::log::RotatingLog;
use crate::wsl::{self, StopSignal};

const READY_PREFIX: &str = "SCUTTLE_SERVER_READY ";
const PID_PREFIX: &str = "SCUTTLE_SERVER_PID ";
pub const START_TIMEOUT: Duration = Duration::from_secs(20);
const GRACEFUL_STOP: Duration = Duration::from_secs(4);
const SIGNAL_GRACE: Duration = Duration::from_secs(2);
const STARTUP_PROBE_TIMEOUT: Duration = Duration::from_millis(1_500);
const STARTUP_PROBE_INTERVAL: Duration = Duration::from_millis(100);
const STDERR_DRAIN: Duration = Duration::from_millis(250);
const MAX_STDERR_TAIL: usize = 8_192;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Ready {
    pub host: String,
    pub port: u16,
    pub url: String,
}

pub fn parse_ready_line(line: &str) -> Option<Ready> {
    let ready: Ready = serde_json::from_str(line.strip_prefix(READY_PREFIX)?).ok()?;

    (ready.port > 0 && !ready.url.is_empty()).then_some(ready)
}

fn parse_pid_line(line: &str) -> Option<u32> {
    line.strip_prefix(PID_PREFIX)?.trim().parse().ok()
}

pub struct ServerSpec {
    pub label: String,
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub log: RotatingLog,
    pub wsl_distro: Option<String>,
    pub start_timeout: Duration,
}

pub struct LocalEnv {
    pub db_path: PathBuf,
    pub preferred_port: u16,
    pub web_dist: Option<PathBuf>,
    pub astack: Option<PathBuf>,
}

/// The server reads these on boot. `SCUTTLE_EXIT_ON_STDIN_EOF` ties its life to our stdin pipe.
pub fn local_env(env: &LocalEnv) -> Vec<(String, String)> {
    let mut vars = vec![
        ("SCUTTLE_HOST", "127.0.0.1".to_owned()),
        ("SCUTTLE_PORT", env.preferred_port.to_string()),
        ("SCUTTLE_PORT_FALLBACK", "1".to_owned()),
        ("SCUTTLE_DB_PATH", env.db_path.display().to_string()),
        ("SCUTTLE_SEED_CWD_PROJECT", "0".to_owned()),
        ("SCUTTLE_EXIT_ON_STDIN_EOF", "1".to_owned()),
    ];
    if let Some(dir) = &env.web_dist {
        vars.push(("SCUTTLE_WEB_DIST_DIR", dir.display().to_string()));
    }
    if let Some(dir) = &env.astack {
        vars.push(("SCUTTLE_ASTACK_DIR", dir.display().to_string()));
    }

    vars.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()
}

pub async fn is_healthy(client: &reqwest::Client, url: &str, limit: Duration) -> bool {
    let health = format!("{}/api/health", url.trim_end_matches('/'));
    let response = client.get(health).timeout(limit).send().await;

    response.is_ok_and(|r| r.status().is_success())
}

struct Process {
    label: String,
    stdin: Mutex<Option<ChildStdin>>,
    exit: watch::Receiver<Option<String>>,
    kill: Mutex<Option<oneshot::Sender<()>>>,
    server_pid: Arc<AtomicU32>,
    wsl_distro: Option<String>,
    stopping: AtomicBool,
}

impl Process {
    async fn exited_within(&self, limit: Duration) -> bool {
        let mut exit = self.exit.clone();

        matches!(
            timeout(limit, exit.wait_for(Option::is_some)).await,
            Ok(Ok(_))
        )
    }

    fn kill(&self) {
        if let Some(kill) = self.kill.lock().ok().and_then(|mut slot| slot.take()) {
            let _ = kill.send(());
        }
    }
}

/// A running server child. The stdin pipe stays open until [`ServerHandle::stop`].
#[derive(Clone)]
pub struct ServerHandle {
    pub url: String,
    process: Arc<Process>,
}

impl ServerHandle {
    /// Closes stdin so the server exits on its own, then escalates to signals and a kill.
    pub async fn stop(&self, hung: bool) {
        let process = &self.process;
        process.stopping.store(true, Ordering::SeqCst);
        drop(process.stdin.lock().ok().and_then(|mut stdin| stdin.take()));
        let graceful = if hung { Duration::ZERO } else { GRACEFUL_STOP };
        if process.exited_within(graceful).await {
            return;
        }

        let pid = process.server_pid.load(Ordering::SeqCst);
        if let (Some(distro), true) = (&process.wsl_distro, pid != 0) {
            wsl::signal_process(distro.clone(), pid, StopSignal::Term).await;
            if process.exited_within(SIGNAL_GRACE).await {
                return;
            }
            wsl::signal_process(distro.clone(), pid, StopSignal::Kill).await;
        }
        process.kill();
        process.exited_within(SIGNAL_GRACE).await;
    }

    /// Resolves with a description once the server dies without [`Self::stop`] being called.
    pub async fn unexpected_exit(&self) -> String {
        let mut exit = self.process.exit.clone();
        let detail = exit
            .wait_for(Option::is_some)
            .await
            .ok()
            .and_then(|value| value.clone());
        match detail {
            Some(detail) if !self.process.stopping.load(Ordering::SeqCst) => detail,
            _ => std::future::pending().await,
        }
    }
}

pub async fn spawn(spec: ServerSpec, client: &reqwest::Client) -> Result<ServerHandle, String> {
    let mut command = Command::new(&spec.program);
    command
        .args(&spec.args)
        .envs(spec.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    wsl::hide_console(&mut command);
    let mut child = command.spawn().map_err(|error| {
        format!(
            "Could not start {} with {}: {error}.",
            spec.label,
            spec.program.display()
        )
    })?;

    let server_pid = Arc::new(AtomicU32::new(0));
    let tail = Arc::new(Mutex::new(String::new()));
    let (ready_tx, ready_rx) = oneshot::channel();
    let stdin = child.stdin.take();
    if let Some(stdout) = child.stdout.take() {
        tokio::spawn(read_stdout(
            stdout,
            spec.log.clone(),
            server_pid.clone(),
            ready_tx,
        ));
    }
    let stderr_task = child
        .stderr
        .take()
        .map(|stderr| tokio::spawn(read_stderr(stderr, spec.log.clone(), tail.clone())));

    let (exit_tx, exit_rx) = watch::channel(None);
    let (kill_tx, kill_rx) = oneshot::channel();
    tokio::spawn(wait_child(
        child,
        kill_rx,
        exit_tx,
        spec.label.clone(),
        tail,
        stderr_task,
    ));

    let process = Arc::new(Process {
        label: spec.label,
        stdin: Mutex::new(stdin),
        exit: exit_rx,
        kill: Mutex::new(Some(kill_tx)),
        server_pid,
        wsl_distro: spec.wsl_distro,
        stopping: AtomicBool::new(false),
    });
    let deadline = Instant::now() + spec.start_timeout;
    match await_ready(&process, ready_rx, deadline, client).await {
        Ok(url) => Ok(ServerHandle { url, process }),
        Err(message) => {
            let handle = ServerHandle {
                url: String::new(),
                process,
            };
            handle.stop(true).await;
            Err(message)
        }
    }
}

async fn await_ready(
    process: &Process,
    ready_rx: oneshot::Receiver<Ready>,
    deadline: Instant,
    client: &reqwest::Client,
) -> Result<String, String> {
    let label = &process.label;
    let mut exit = process.exit.clone();
    let exited = |detail: Option<String>| {
        format!(
            "Failed to start {label}: {}",
            detail.unwrap_or_else(|| "it exited before it was ready.".into())
        )
    };
    let ready = tokio::select! {
        ready = ready_rx => ready.ok(),
        result = exit.wait_for(Option::is_some) => {
            return Err(exited(result.ok().and_then(|value| value.clone())));
        }
        () = sleep_until(deadline) => return Err(format!("Timed out starting {label}.")),
    };
    let Some(ready) = ready else {
        let detail = timeout(STDERR_DRAIN * 4, exit.wait_for(Option::is_some)).await;
        return Err(exited(
            detail.ok().and_then(Result::ok).and_then(|v| v.clone()),
        ));
    };

    while Instant::now() < deadline {
        if exit.borrow().is_some() {
            return Err(exited(exit.borrow().clone()));
        }
        if is_healthy(client, &ready.url, STARTUP_PROBE_TIMEOUT).await {
            return Ok(ready.url);
        }
        sleep(STARTUP_PROBE_INTERVAL).await;
    }

    Err(format!(
        "{label} started at {} but never became reachable over HTTP.",
        ready.url
    ))
}

async fn read_stdout(
    stdout: impl AsyncRead + Unpin,
    log: RotatingLog,
    server_pid: Arc<AtomicU32>,
    ready_tx: oneshot::Sender<Ready>,
) {
    let mut lines = BufReader::new(stdout).lines();
    let mut ready_tx = Some(ready_tx);
    while let Ok(Some(line)) = lines.next_line().await {
        log.append(format!("{line}\n").as_bytes());
        if ready_tx.is_none() {
            continue;
        }

        let line = line.trim();
        if let Some(pid) = parse_pid_line(line) {
            server_pid.store(pid, Ordering::SeqCst);
        }
        if let Some(ready) = parse_ready_line(line)
            && let Some(sender) = ready_tx.take()
        {
            let _ = sender.send(ready);
        }
    }
}

async fn read_stderr(stderr: impl AsyncRead + Unpin, log: RotatingLog, tail: Arc<Mutex<String>>) {
    let mut lines = BufReader::new(stderr).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        log.append(format!("{line}\n").as_bytes());
        let Ok(mut tail) = tail.lock() else {
            continue;
        };
        tail.push_str(&line);
        tail.push('\n');
        if tail.len() > MAX_STDERR_TAIL {
            let mut cut = tail.len() - MAX_STDERR_TAIL;
            while !tail.is_char_boundary(cut) {
                cut += 1;
            }
            tail.drain(..cut);
        }
    }
}

async fn wait_child(
    mut child: Child,
    kill_rx: oneshot::Receiver<()>,
    exit_tx: watch::Sender<Option<String>>,
    label: String,
    tail: Arc<Mutex<String>>,
    stderr_task: Option<JoinHandle<()>>,
) {
    let status = tokio::select! {
        status = child.wait() => status,
        _ = kill_rx => {
            let _ = child.start_kill();
            child.wait().await
        }
    };
    if let Some(task) = stderr_task {
        let _ = timeout(STDERR_DRAIN, task).await;
    }

    let code = match status {
        Ok(status) => status
            .code()
            .map_or_else(|| "a signal".to_owned(), |code| code.to_string()),
        Err(error) => error.to_string(),
    };
    let stderr = tail.lock().map(|t| t.trim().to_owned()).unwrap_or_default();
    let detail = if stderr.is_empty() {
        format!("{label} exited with status {code}.")
    } else {
        format!("{label} exited ({code}): {stderr}")
    };
    let _ = exit_tx.send(Some(detail));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    #[test]
    fn parses_the_ready_line() {
        let line = r#"SCUTTLE_SERVER_READY {"host":"127.0.0.1","port":4312,"url":"http://127.0.0.1:4312"}"#;

        assert_eq!(
            parse_ready_line(line),
            Some(Ready {
                host: "127.0.0.1".into(),
                port: 4312,
                url: "http://127.0.0.1:4312".into()
            })
        );
    }

    #[test]
    fn rejects_malformed_ready_lines() {
        for line in [
            "SCUTTLE_SERVER_READY {}",
            r#"SCUTTLE_SERVER_READY {"host":"h","port":0,"url":"u"}"#,
            r#"SCUTTLE_SERVER_READY {"host":"h","port":1,"url":""}"#,
            r#"READY {"host":"h","port":1,"url":"u"}"#,
            "SCUTTLE_SERVER_READY not json",
        ] {
            assert_eq!(parse_ready_line(line), None, "{line}");
        }
    }

    #[test]
    fn parses_the_wsl_server_pid_line() {
        assert_eq!(parse_pid_line("SCUTTLE_SERVER_PID 812"), Some(812));
        assert_eq!(parse_pid_line("SCUTTLE_SERVER_PID x"), None);
    }

    #[test]
    fn builds_the_local_server_environment() {
        let env = local_env(&LocalEnv {
            db_path: PathBuf::from("/data/state.sqlite"),
            preferred_port: 4312,
            web_dist: Some(PathBuf::from("/res/web")),
            astack: None,
        });
        let get = |key: &str| env.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str());

        assert_eq!(get("SCUTTLE_HOST"), Some("127.0.0.1"));
        assert_eq!(get("SCUTTLE_PORT"), Some("4312"));
        assert_eq!(get("SCUTTLE_EXIT_ON_STDIN_EOF"), Some("1"));
        assert_eq!(get("SCUTTLE_DB_PATH"), Some("/data/state.sqlite"));
        assert_eq!(get("SCUTTLE_WEB_DIST_DIR"), Some("/res/web"));
        assert_eq!(get("SCUTTLE_ASTACK_DIR"), None);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn starts_on_the_ready_line_and_exits_when_stdin_closes() -> Result<(), String> {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| e.to_string())?;
        let url = format!(
            "http://{}",
            listener.local_addr().map_err(|e| e.to_string())?
        );
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut buffer = [0_u8; 1024];
                let _ = socket.read(&mut buffer).await;
                let _ = socket
                    .write_all(
                        b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok",
                    )
                    .await;
            }
        });
        let ready = format!(r#"{READY_PREFIX}{{"host":"127.0.0.1","port":1,"url":"{url}"}}"#);
        let dir = scratch_dir("server");
        let spec = ServerSpec {
            label: "test server".into(),
            program: PathBuf::from("sh"),
            args: vec!["-c".into(), format!("echo '{ready}'; cat >/dev/null")],
            env: Vec::new(),
            log: RotatingLog::new(&dir, "server.log", 1024),
            wsl_distro: None,
            start_timeout: Duration::from_secs(5),
        };

        let handle = spawn(spec, &crate::test_support::http_client()).await?;
        let started = std::time::Instant::now();
        handle.stop(false).await;

        assert_eq!(handle.url, url);
        assert!(
            started.elapsed() < GRACEFUL_STOP,
            "stdin EOF should end the server"
        );
        let log = std::fs::read_to_string(dir.join("server.log")).unwrap_or_default();
        assert!(log.contains(READY_PREFIX));
        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn reports_stderr_when_the_server_dies_before_ready() {
        let spec = ServerSpec {
            label: "test server".into(),
            program: PathBuf::from("sh"),
            args: vec!["-c".into(), "echo boom >&2; exit 3".into()],
            env: Vec::new(),
            log: RotatingLog::new(&scratch_dir("server-fail"), "server.log", 1024),
            wsl_distro: None,
            start_timeout: Duration::from_secs(5),
        };

        let error = spawn(spec, &crate::test_support::http_client())
            .await
            .err()
            .unwrap_or_default();

        assert!(error.contains("boom"), "{error}");
        assert!(error.contains("(3)"), "{error}");
    }
}
