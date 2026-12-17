use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::json;
use tauri::{App, AppHandle, Emitter, Manager, RunEvent, WebviewUrl, Window, WindowEvent};

use crate::background::{self, Background, CloseSource};
use crate::background_service::Service;
use crate::bridge::{
    self, BEFORE_QUIT_EVENT, BuildFlavor, DesktopInfo, Platform, RUNTIME_STATE_EVENT,
};
use crate::frame_tracker::FrameTracker;
use crate::graphics;
use crate::ipc_scope::{IpcGrants, origin_of};
use crate::launcher::ShellLauncher;
use crate::lens::Lens;
use crate::log::{DesktopLog, RotatingLog, SERVER_LOG_MAX_BYTES};
use crate::paths::{self, Env};
use crate::runtime::{RuntimeController, RuntimeEvent, Sink};
use crate::runtime_pref::{ModeInputs, RuntimeState, read_preference};
use crate::server::MAX_STOP;
use crate::update_auto::auto_update_enabled;
use crate::update_state::UpdateState;
use crate::update_track::{read_track, sanitize_repo};
use crate::updater::UpdateController;
use crate::voice::Voice;
use crate::window::{self, MAIN_LABEL, MainWindow, Zoom};
use crate::window_frame::read_placement;

const SHUTDOWN_BUDGET: Duration = Duration::from_secs(12);
const _: () = assert!(
    SHUTDOWN_BUDGET.as_millis() > MAX_STOP.as_millis(),
    "quit must outlast the slowest server stop, WSL signals included"
);

/// Where the UI comes from: a fixed URL (dev server or `SCUTTLE_SERVER_URL`) or a managed backend.
pub enum Backend {
    Fixed(String),
    Managed(Arc<RuntimeController>),
}

pub struct Shell {
    pub platform: Platform,
    pub app_version: String,
    pub flavor: BuildFlavor,
    pub log: DesktopLog,
    pub backend: Backend,
    pub updater: Arc<UpdateController>,
    pub voice: Arc<Voice>,
    pub lens: Lens,
    #[cfg(target_os = "linux")]
    pub wayland: bool,
    pub shortcut_changes: tokio::sync::Semaphore,
    pub frames: Arc<FrameTracker>,
    pub zoom: Zoom,
    pub background: Background,
    dev_origin: Option<String>,
    quitting: AtomicBool,
    cleaned_up: AtomicBool,
}

impl Shell {
    pub fn server_url(&self) -> String {
        match &self.backend {
            Backend::Fixed(url) => url.clone(),
            Backend::Managed(runtime) => runtime.server_url(),
        }
    }

    /// The origins the main window may show: the live server, plus the Vite dev server in dev.
    pub fn app_origins(&self) -> Vec<String> {
        origin_of(&self.server_url())
            .into_iter()
            .chain(self.dev_origin.clone())
            .collect()
    }

    pub fn desktop_info(&self) -> DesktopInfo {
        DesktopInfo {
            platform: self.platform,
            app_version: self.app_version.clone(),
            flavor: self.flavor,
            server_url: self.server_url(),
        }
    }

    pub fn runtime(&self) -> Option<&Arc<RuntimeController>> {
        match &self.backend {
            Backend::Managed(runtime) => Some(runtime),
            Backend::Fixed(_) => None,
        }
    }

    pub fn runtime_state(&self) -> RuntimeState {
        self.runtime()
            .map(|runtime| runtime.state())
            .unwrap_or_default()
    }

    /// Flushes state, tells the page, stops the backend gracefully, then exits.
    pub fn quit(&self, app: &AppHandle) {
        if self.quitting.swap(true, Ordering::SeqCst) {
            return;
        }

        self.log.info("quit-requested", &json!({}));
        self.frames.flush();
        if let Some(window) = app.get_webview_window(MAIN_LABEL) {
            let _ = window.hide();
        }
        let _ = app.emit(BEFORE_QUIT_EVENT, ());
        Lens::dispose(app);
        Voice::dispose(app);
        let runtime = self.runtime().cloned();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Some(runtime) = runtime {
                let _ = tokio::time::timeout(SHUTDOWN_BUDGET, runtime.stop()).await;
            }
            let shell = app.state::<Shell>();
            shell.log.flush();
            shell.cleaned_up.store(true, Ordering::SeqCst);
            app.exit(0);
        });
    }
}

fn runtime_sink(app: &AppHandle, log: &DesktopLog, grants: Arc<IpcGrants>) -> Sink {
    let (app, log) = (app.clone(), log.clone());

    Arc::new(move |event| match event {
        RuntimeEvent::Service(state) => {
            let _ = app.emit(bridge::SERVICE_STATE_EVENT, state);
        }
        RuntimeEvent::State(state) => {
            let _ = app.emit(RUNTIME_STATE_EVENT, state);
        }
        RuntimeEvent::Serving(url) => {
            if let Err(error) = grants.allow(&app, &url) {
                log.error("ipc-grant-failed", &json!({ "error": error }));
            }
        }
        RuntimeEvent::Navigate(url) => {
            if let Err(error) = grants.allow(&app, &url) {
                log.error("ipc-grant-failed", &json!({ "error": error }));
            }
            window::navigate_main(&app, &url);
        }
        RuntimeEvent::Log(level, event, detail) => log.log(level, event, &detail),
    })
}

fn managed_runtime(
    app: &AppHandle,
    env: &Env,
    data_dir: &Path,
    log: &DesktopLog,
    http: &reqwest::Client,
    grants: Arc<IpcGrants>,
) -> Arc<RuntimeController> {
    let roots = paths::resource_roots(app.path().resource_dir().ok());
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(PathBuf::from));
    let launcher = ShellLauncher {
        data_dir: data_dir.to_path_buf(),
        resources: paths::resolve_resources(&roots, exe_dir.as_deref(), cfg!(debug_assertions)),
        server_log: RotatingLog::new(&data_dir.join("logs"), "server.log", SERVER_LOG_MAX_BYTES),
        http: http.clone(),
        db_path: paths::db_path(data_dir, env.db_path.as_deref()),
        preferred_port: env.preferred_port(),
        wsl_data_folder: wsl_data_folder(&app.config().identifier),
        forwarded_env: env.forwarded.clone(),
    };
    let inputs = ModeInputs {
        is_windows: cfg!(windows),
        env_mode: env.runtime_mode.clone(),
        env_distro: env.wsl_distro.clone(),
        saved: read_preference(data_dir),
        build_distro: option_env!("SCUTTLE_DEFAULT_WSL_DISTRO").map(str::to_owned),
    };

    let service = (|| {
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        let config = app.path().config_dir().map_err(|e| e.to_string())?;
        #[cfg(target_os = "linux")]
        let image = app.env().appimage.map(PathBuf::from);
        #[cfg(not(target_os = "linux"))]
        let image = None;
        Service::new(
            &launcher,
            build_flavor(tauri::is_dev(), &app.config().identifier),
            home,
            &config,
            data_dir,
            env.service_vars.clone(),
            image,
        )
    })();

    RuntimeController::new(
        Box::new(launcher),
        runtime_sink(app, log, grants),
        data_dir.to_path_buf(),
        inputs,
        http.clone(),
        service,
    )
}

fn fixed_url(app: &AppHandle, env: &Env) -> Option<String> {
    if let Some(url) = env.server_url.clone().or_else(|| env.web_dev_url.clone()) {
        return Some(url);
    }

    tauri::is_dev()
        .then(|| app.config().build.dev_url.as_ref().map(ToString::to_string))
        .flatten()
}

fn is_dev_identifier(identifier: &str) -> bool {
    identifier.rsplit('.').next() == Some("dev")
}

fn build_flavor(is_dev: bool, identifier: &str) -> BuildFlavor {
    if is_dev {
        BuildFlavor::DevServer
    } else if is_dev_identifier(identifier) {
        BuildFlavor::Dev
    } else {
        BuildFlavor::Stable
    }
}

/// `Scuttle Dev` installs (`dev.scuttle.app.dev`) keep their WSL state apart from stable's.
fn wsl_data_folder(identifier: &str) -> &'static str {
    if is_dev_identifier(identifier) {
        "scuttle-dev"
    } else {
        "scuttle"
    }
}

fn initial_update_state(
    flavor: BuildFlavor,
    package_version: &str,
    track: crate::update_track::Track,
) -> UpdateState {
    if flavor == BuildFlavor::Stable {
        UpdateState::idle(package_version, track)
    } else {
        UpdateState::unsupported(
            package_version,
            track,
            "Local dev builds are updated with bun run desktop:install.",
        )
    }
}

pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    let data_dir = app.path().app_local_data_dir()?;
    let log = DesktopLog::new(&data_dir.join("logs"));
    let env = Env::read(|key| std::env::var(key).ok());
    let package_version = app.package_info().version.to_string();
    let app_version = if tauri::is_dev() {
        format!("{package_version}-dev")
    } else {
        package_version.clone()
    };
    let platform = Platform::current();
    let graphics_policy = graphics::detect_policy(platform, &env.graphics);
    log.info(
        "app-start",
        &json!({ "version": app_version, "platform": platform, "pid": std::process::id(), "graphics": graphics_policy }),
    );

    let http = reqwest::Client::builder().build()?;
    // The sidecar is always probed on loopback, so its client never consults an OS proxy or PAC.
    let loopback_http = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let grants = Arc::new(IpcGrants::default());
    let backend = if let Some(url) = fixed_url(&handle, &env) {
        grants.allow(&handle, &url)?;
        Backend::Fixed(url)
    } else {
        let runtime = managed_runtime(&handle, &env, &data_dir, &log, &loopback_http, grants);
        let starting = Arc::clone(&runtime);
        tauri::async_runtime::spawn(async move { starting.start(false).await });
        Backend::Managed(runtime)
    };
    let window_url = match &backend {
        Backend::Fixed(url) => WebviewUrl::External(url.parse()?),
        Backend::Managed(_) => WebviewUrl::App("index.html".into()),
    };
    let dev_origin = tauri::is_dev()
        .then(|| app.config().build.dev_url.as_ref())
        .flatten()
        .and_then(|url| origin_of(url.as_str()));

    let flavor = build_flavor(tauri::is_dev(), &app.config().identifier);
    let track = read_track(&data_dir, &package_version);
    let initial_update = initial_update_state(flavor, &package_version, track);
    let updater = UpdateController::new(
        handle.clone(),
        sanitize_repo(env.update_repo.as_deref()),
        auto_update_enabled(env.auto_update.as_deref()),
        data_dir.clone(),
        http,
        loopback_http,
        log.clone(),
        match &backend {
            Backend::Managed(runtime) => Some(Arc::clone(runtime)),
            Backend::Fixed(_) => None,
        },
        initial_update,
    );
    let placement = read_placement(&data_dir, &window::displays(&handle));
    let shell = Shell {
        platform,
        app_version,
        flavor,
        log,
        backend,
        updater: Arc::clone(&updater),
        voice: Arc::new(Voice::default()),
        lens: Lens::default(),
        #[cfg(target_os = "linux")]
        wayland: std::env::var_os("WAYLAND_DISPLAY").is_some(),
        shortcut_changes: tokio::sync::Semaphore::new(1),
        background: Background::load(data_dir.clone()),
        frames: FrameTracker::new(data_dir, placement),
        zoom: Zoom::default(),
        dev_origin,
        quitting: AtomicBool::new(false),
        cleaned_up: AtomicBool::new(false),
    };
    let init_script = bridge::init_script(&shell.desktop_info());
    app.manage(shell);

    #[cfg(target_os = "macos")]
    app.set_menu(crate::menu::build(&handle)?)?;
    window::create_main(
        &handle,
        MainWindow {
            url: window_url,
            init_script,
            placement,
            flavor,
            graphics: graphics_policy,
        },
    )?;

    prewarm_lens(handle.clone());
    install_tray(&handle);
    if flavor == BuildFlavor::Stable {
        updater.spawn_background_checks();
    }

    Ok(())
}

fn install_tray(handle: &AppHandle) {
    if let Err(error) = crate::tray::install(handle) {
        let shell = handle.state::<Shell>();
        shell
            .log
            .error("tray-failed", &json!({ "error": error.to_string() }));
    }
}

fn prewarm_lens(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let shell = app.state::<Shell>();
        if let Err(error) = shell.lens.prewarm(&app).await {
            shell
                .log
                .error("lens-prewarm-failed", &json!({ "error": error }));
        }
    });
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != MAIN_LABEL {
        return;
    }

    let Some(shell) = window.try_state::<Shell>() else {
        return;
    };
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => shell.frames.observe(window),
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            background::close_main(window.app_handle(), CloseSource::Native);
        }
        _ => {}
    }
}

pub fn on_run_event(app: &AppHandle, event: RunEvent) {
    #[cfg(target_os = "macos")]
    if let RunEvent::Reopen { .. } = event {
        window::focus_main(app);
        return;
    }
    let RunEvent::ExitRequested { code, api, .. } = event else {
        return;
    };
    if code == Some(tauri::RESTART_EXIT_CODE) {
        return;
    }

    let Some(shell) = app.try_state::<Shell>() else {
        return;
    };
    if !shell.cleaned_up.load(Ordering::SeqCst) {
        api.prevent_exit();
        shell.quit(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_scuttle_dev_wsl_state_apart_from_stable() {
        assert_eq!(wsl_data_folder("dev.scuttle.app.dev"), "scuttle-dev");
        assert_eq!(wsl_data_folder("dev.scuttle.app"), "scuttle");
    }

    #[test]
    fn detects_build_flavor_from_dev_mode_and_identifier() {
        assert_eq!(build_flavor(false, "dev.scuttle.app"), BuildFlavor::Stable);
        assert_eq!(build_flavor(false, "dev.scuttle.app.dev"), BuildFlavor::Dev);
        assert_eq!(
            build_flavor(true, "dev.scuttle.app"),
            BuildFlavor::DevServer
        );
        assert_eq!(
            build_flavor(true, "dev.scuttle.app.dev"),
            BuildFlavor::DevServer
        );
        assert_eq!(BuildFlavor::Stable.as_str(), "stable");
        assert_eq!(BuildFlavor::Dev.as_str(), "dev");
        assert_eq!(BuildFlavor::DevServer.as_str(), "dev-server");
    }
}
