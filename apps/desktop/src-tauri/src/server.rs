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

use crate::background_service::endpoint::Endpoint;
use crate::health::{self, Probe};
use crate::log::{RotatingLog, redact_secrets};
use crate::wsl::{self, SIGNAL_TIMEOUT, StopSignal};

const READY_PREFIX: &str = "SCUTTLE_SERVER_READY ";
const PID_PREFIX: &str = "SCUTTLE_SERVER_PID ";
pub const START_TIMEOUT: Duration = Duration::from_secs(20);
const GRACEFUL_STOP: Duration = Duration::from_secs(4);
const SIGNAL_GRACE: Duration = Duration::from_secs(2);
/// The longest [`ServerHandle::stop`] can take: stdin EOF, then TERM and KILL inside WSL.
pub const MAX_STOP: Duration = GRACEFUL_STOP
    .saturating_add(SIGNAL_TIMEOUT)
    .saturating_add(SIGNAL_GRACE)
    .saturating_add(SIGNAL_TIMEOUT)
    .saturating_add(SIGNAL_GRACE);
const STARTUP_PROBE_TIMEOUT: Duration = Duration::from_millis(1_500);
const STARTUP_PROBE_INTERVAL: Duration = Duration::from_millis(10);
const STDERR_DRAIN: Duration = Duration::from_millis(250);
const MAX_STDERR_TAIL: usize = 8_192;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Ready {
    pub host: String,
    pub port: u16,
    pub url: String,
    /// Missing from servers built before Scuttle had a login.
    pub token: Option<String>,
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

#[derive(Clone)]
enum Ownership {
    Child(Arc<Process>),
    Service(String),
}

#[derive(Clone)]
pub struct ServerHandle {
    pub url: String,
    token: Option<String>,
    owner: Ownership,
}

impl ServerHandle {
    pub fn attached(endpoint: Endpoint) -> Self {
        Self {
            url: endpoint.url,
            token: endpoint.token,
            owner: Ownership::Service(endpoint.instance),
        }
    }

    /// The address that signs the window in. It holds the token, so only the window may see it.
    pub fn entry_url(&self) -> String {
        self.token.as_ref().map_or_else(
            || self.url.clone(),
            |token| {
                format!(
                    "{}/auth/login?token={token}",
                    self.url.trim_end_matches('/')
                )
            },
        )
    }

    pub fn get(&self, client: &reqwest::Client, path: &str) -> reqwest::RequestBuilder {
        let request = client.get(format!("{}{path}", self.url.trim_end_matches('/')));
        match &self.token {
            Some(token) => request.bearer_auth(token),
            None => request,
        }
    }

    pub fn is_attached(&self) -> bool {
        matches!(self.owner, Ownership::Service(_))
    }

    pub async fn probe(&self, client: &reqwest::Client, limit: Duration) -> Probe {
        let instance = match &self.owner {
            Ownership::Child(_) => None,
            Ownership::Service(instance) => Some(instance.as_str()),
        };

        health::probe(client, &self.url, instance, limit).await
    }

    pub async fn stop(&self, hung: bool) {
        let Ownership::Child(process) = &self.owner else {
            return;
        };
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
        let Ownership::Child(process) = &self.owner else {
            return std::future::pending().await;
        };
        let mut exit = process.exit.clone();
        let detail = exit
            .wait_for(Option::is_some)
            .await
            .ok()
            .and_then(|value| value.clone());
        match detail {
            Some(detail) if !process.stopping.load(Ordering::SeqCst) => detail,
            _ => std::future::pending().await,
        }
    }
}

pub async fn spawn(spec: ServerSpec, client: &reqwest::Client) -> Result<ServerHandle, String> {
    let mut command = Command::new(&spec.program);
    command.env_remove("SCUTTLE_ENDPOINT_FILE");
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
        Ok(ready) => Ok(ServerHandle {
            url: ready.url,
            token: ready.token,
            owner: Ownership::Child(process),
        }),
        Err(message) => {
            let handle = ServerHandle {
                url: String::new(),
                token: None,
                owner: Ownership::Child(process),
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
) -> Result<Ready, String> {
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
        let seen = health::probe(client, &ready.url, None, STARTUP_PROBE_TIMEOUT).await;
        if seen == Probe::Healthy {
            return Ok(ready);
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
        log.append(format!("{}\n", redact_secrets(&line)).as_bytes());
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
        let line = redact_secrets(&line);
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
#[path = "server_tests.rs"]
mod tests;
