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
