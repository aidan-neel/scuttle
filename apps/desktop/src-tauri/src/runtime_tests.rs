use std::time::Duration;

use super::*;

struct Failing;

impl Launcher for Failing {
    fn start(&self, target: Target) -> BoxFuture<Result<ServerHandle, String>> {
        Box::pin(async move { Err(format!("{target:?} failed to start.")) })
    }

    fn list_distros(&self) -> BoxFuture<Vec<WslDistro>> {
        Box::pin(async { Vec::new() })
    }
}

fn controller(inputs: ModeInputs, events: Arc<Mutex<Vec<RuntimeState>>>) -> Arc<RuntimeController> {
    let sink: Sink = Arc::new(move |event| {
        if let RuntimeEvent::State(state) = event {
            events
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(state);
        }
    });

    RuntimeController::new(
        Box::new(Failing),
        sink,
        std::env::temp_dir(),
        inputs,
        crate::test_support::http_client(),
        Err("No bundled server".into()),
    )
}

#[tokio::test]
async fn reports_the_failure_and_stays_local_when_no_server_starts() {
    let events = Arc::new(Mutex::new(Vec::new()));
    let runtime = controller(ModeInputs::default(), events.clone());
    runtime.start(false).await;
    let state = runtime.state();
    runtime.stop().await;
    assert_eq!(state.active_mode, BackendMode::Local);
    assert_eq!(state.error.as_deref(), Some("Local failed to start."));
    assert!(runtime.server_url().is_empty());
    let recorded = events.lock().unwrap_or_else(PoisonError::into_inner).len();
    assert!(recorded > 0);
}

#[tokio::test]
async fn refuses_wsl_off_windows_without_touching_the_backend() {
    let events = Arc::new(Mutex::new(Vec::new()));
    let runtime = controller(ModeInputs::default(), events);

    let state = runtime.set_preference(BackendMode::Wsl, None).await;

    assert_eq!(
        state.ok().and_then(|s| s.error).as_deref(),
        Some("WSL backend is only supported on Windows.")
    );
}

struct SlowDistros {
    answer: Arc<Notify>,
}

impl Launcher for SlowDistros {
    fn start(&self, target: Target) -> BoxFuture<Result<ServerHandle, String>> {
        Failing.start(target)
    }

    fn list_distros(&self) -> BoxFuture<Vec<WslDistro>> {
        let answer = Arc::clone(&self.answer);
        Box::pin(async move {
            answer.notified().await;
            vec![WslDistro {
                name: "Ubuntu".into(),
                is_default: true,
                state: "Running".into(),
                version: 2,
            }]
        })
    }
}

#[tokio::test]
async fn settles_the_local_backend_before_wsl_lists_its_distros() {
    let answer = Arc::new(Notify::new());
    let sink: Sink = Arc::new(|_| {});
    let inputs = ModeInputs {
        is_windows: true,
        ..ModeInputs::default()
    };
    let launcher = SlowDistros {
        answer: Arc::clone(&answer),
    };
    let runtime = RuntimeController::new(
        Box::new(launcher),
        sink,
        std::env::temp_dir(),
        inputs,
        crate::test_support::http_client(),
        Err("No bundled server".into()),
    );

    let started = tokio::time::timeout(Duration::from_secs(1), runtime.start(false)).await;
    let settled = runtime.state();
    answer.notify_one();
    let listed = tokio::time::timeout(Duration::from_secs(1), async {
        while !runtime.state().wsl_available {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await;
    let state = runtime.state();
    runtime.stop().await;

    assert!(started.is_ok(), "start waited for wsl.exe -l -v");
    assert_eq!(settled.active_mode, BackendMode::Local);
    assert_eq!(settled.error.as_deref(), Some("Local failed to start."));
    assert!(!settled.wsl_available);
    assert!(listed.is_ok(), "the distro listing never reached the state");
    assert_eq!(state.available_distros.len(), 1);
    assert_eq!(state.preferred_wsl_distro.as_deref(), Some("Ubuntu"));
}

struct Recording {
    targets: Arc<Mutex<Vec<Target>>>,
    answer: Arc<Notify>,
}

impl Launcher for Recording {
    fn start(&self, target: Target) -> BoxFuture<Result<ServerHandle, String>> {
        self.targets
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(target.clone());
        Failing.start(target)
    }

    fn list_distros(&self) -> BoxFuture<Vec<WslDistro>> {
        let answer = Arc::clone(&self.answer);
        Box::pin(async move {
            answer.notified().await;
            Vec::new()
        })
    }
}

fn recording_runtime(
    inputs: ModeInputs,
) -> (Arc<RuntimeController>, Arc<Mutex<Vec<Target>>>, Arc<Notify>) {
    let targets = Arc::new(Mutex::new(Vec::new()));
    let answer = Arc::new(Notify::new());
    let launcher = Recording {
        targets: Arc::clone(&targets),
        answer: Arc::clone(&answer),
    };
    let sink: Sink = Arc::new(|_| {});
    let runtime = RuntimeController::new(
        Box::new(launcher),
        sink,
        std::env::temp_dir(),
        inputs,
        crate::test_support::http_client(),
        Err("No bundled server".into()),
    );

    (runtime, targets, answer)
}

fn saved_wsl(distro: Option<&str>) -> ModeInputs {
    ModeInputs {
        is_windows: true,
        saved: Some(Preference {
            mode: BackendMode::Wsl,
            wsl_distro: distro.map(str::to_owned),
        }),
        ..ModeInputs::default()
    }
}

#[tokio::test]
async fn launches_a_saved_wsl_distro_without_waiting_for_the_distro_listing() {
    let (runtime, targets, _answer) = recording_runtime(saved_wsl(Some("Debian")));

    let started = tokio::time::timeout(Duration::from_secs(1), runtime.start(false)).await;
    runtime.stop().await;

    assert!(started.is_ok(), "start waited for wsl.exe -l -v");
    let launched = targets.lock().unwrap_or_else(PoisonError::into_inner);
    assert_eq!(launched.first(), Some(&Target::Wsl("Debian".into())));
}

#[tokio::test]
async fn falls_back_to_local_with_the_error_when_the_saved_distro_cannot_start() {
    let (runtime, targets, _answer) = recording_runtime(saved_wsl(Some("Removed")));

    let started = tokio::time::timeout(Duration::from_secs(1), runtime.start(false)).await;
    let state = runtime.state();
    runtime.stop().await;

    assert!(started.is_ok(), "start waited for wsl.exe -l -v");
    let launched = targets
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    assert_eq!(
        launched[..2],
        [Target::Wsl("Removed".into()), Target::Local]
    );
    assert_eq!(state.active_mode, BackendMode::Local);
    assert_eq!(
        state.error.as_deref(),
        Some("Wsl(\"Removed\") failed to start.")
    );
}

#[tokio::test]
async fn waits_for_the_distro_listing_when_wsl_has_no_saved_distro() {
    let (runtime, targets, answer) = recording_runtime(saved_wsl(None));

    let blocked = tokio::time::timeout(Duration::from_millis(100), runtime.start(false)).await;
    let before = targets.lock().unwrap_or_else(PoisonError::into_inner).len();
    answer.notify_one();
    let resumed = tokio::time::timeout(Duration::from_secs(1), runtime.start(false)).await;
    runtime.stop().await;

    assert!(
        blocked.is_err(),
        "start did not wait for the distro listing"
    );
    assert_eq!(before, 0);
    assert!(resumed.is_ok());
}

/// Serves `/api/health` and starts `sh` servers whose first run crashes right after it is ready.
#[cfg(unix)]
struct CrashOnce {
    url: String,
    starts: Arc<Mutex<u32>>,
}

#[cfg(unix)]
impl Launcher for CrashOnce {
    fn start(&self, _target: Target) -> BoxFuture<Result<ServerHandle, String>> {
        let starts = Arc::clone(&self.starts);
        let url = self.url.clone();
        Box::pin(async move {
            let run = {
                let mut starts = starts.lock().unwrap_or_else(PoisonError::into_inner);
                *starts += 1;
                *starts
            };
            let ready =
                format!(r#"SCUTTLE_SERVER_READY {{"host":"127.0.0.1","port":1,"url":"{url}"}}"#);
            let body = if run == 1 {
                "sleep 0.3; exit 1"
            } else {
                "cat >/dev/null"
            };
            let spec = crate::server::ServerSpec {
                label: "test server".into(),
                program: "sh".into(),
                args: vec!["-c".into(), format!("echo '{ready}'; {body}")],
                env: Vec::new(),
                log: crate::log::RotatingLog::new(
                    &crate::test_support::scratch_dir("crash-once"),
                    "server.log",
                    4096,
                ),
                wsl_distro: None,
                start_timeout: Duration::from_secs(5),
            };
            crate::server::spawn(spec, &crate::test_support::http_client()).await
        })
    }

    fn list_distros(&self) -> BoxFuture<Vec<WslDistro>> {
        Box::pin(async { Vec::new() })
    }
}

#[cfg(unix)]
async fn serve_health() -> Result<String, String> {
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
                .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok")
                .await;
        }
    });

    Ok(url)
}

#[cfg(unix)]
#[tokio::test]
async fn restarts_a_server_that_exits_on_its_own_but_not_one_it_stopped() -> Result<(), String> {
    let starts = Arc::new(Mutex::new(0));
    let launcher = CrashOnce {
        url: serve_health().await?,
        starts: Arc::clone(&starts),
    };
    let runtime = RuntimeController::new(
        Box::new(launcher),
        Arc::new(|_| {}),
        std::env::temp_dir(),
        ModeInputs::default(),
        crate::test_support::http_client(),
        Err("No bundled server".into()),
    );
    let count = || *starts.lock().unwrap_or_else(PoisonError::into_inner);

    runtime.start(false).await;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while count() < 2 && tokio::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let restarted = count();
    runtime.stop().await;
    tokio::time::sleep(Duration::from_secs(1)).await;

    assert_eq!(restarted, 2, "the crashed server was not started again");
    assert_eq!(count(), 2, "a deliberate stop started the server again");
    assert!(runtime.server_url().is_empty());
    Ok(())
}
