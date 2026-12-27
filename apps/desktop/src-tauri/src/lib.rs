mod background;
mod background_service;
mod bridge;
mod commands;
mod file_save;
mod frame_tracker;
mod graphics;
mod health;
mod ipc_scope;
mod launcher;
mod lens;
mod lens_capture;
mod log;
#[cfg(target_os = "macos")]
mod menu;
mod paths;
mod runtime;
mod runtime_pref;
mod runtime_watch;
mod self_dev;
mod server;
mod shell;
mod tray;
mod update_auto;
mod update_state;
mod update_track;
mod updater;
mod voice;
mod watchdog;
mod window;
mod window_frame;
mod wsl;

pub fn run() {
    let context = tauri::generate_context!();
    if std::env::args_os().nth(1).as_deref()
        == Some(background_service::headless::HEADLESS.as_ref())
    {
        if let Err(error) = background_service::headless::run(&context) {
            eprintln!("Could not start Scuttle in the background: {error}");
            std::process::exit(1);
        }
        return;
    }
    install_crypto_provider();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::focus_main(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_uri_scheme_protocol(voice::HUD_SCHEME, voice::serve_hud)
        .register_uri_scheme_protocol(lens::OVERLAY_SCHEME, lens::serve_overlay)
        .invoke_handler(tauri::generate_handler![
            commands::get_desktop_info,
            commands::get_boot_state,
            commands::open_external,
            commands::open_folder,
            commands::save_file,
            commands::minimize_window,
            commands::toggle_maximize_window,
            commands::close_window,
            commands::start_window_drag,
            commands::get_window_state,
            commands::set_zoom,
            commands::get_update_state,
            commands::check_for_update,
            commands::download_update,
            commands::apply_update,
            commands::set_update_track,
            commands::set_voice_global_shortcut,
            commands::set_voice_hud_state,
            commands::set_lens_global_shortcut,
            commands::set_lens_target,
            commands::trigger_lens_capture,
            commands::get_lens_session,
            commands::reveal_lens_overlay,
            commands::submit_lens_capture,
            commands::cancel_lens_capture,
            commands::get_runtime_state,
            commands::set_runtime_preference,
            commands::restart_backend,
            commands::retry_backend,
            commands::report_renderer_error,
            commands::get_background_service_state,
            commands::set_background_service_enabled,
            commands::get_keep_running_in_background,
            commands::set_keep_running_in_background,
        ])
        .on_window_event(shell::on_window_event)
        .setup(shell::setup)
        .build(context);

    match app {
        Ok(app) => app.run(shell::on_run_event),
        Err(error) => {
            eprintln!("Scuttle could not start: {error}");
            std::process::exit(1);
        }
    }
}

/// reqwest links rustls without a crypto provider. Ring is the one tauri-plugin-updater already
/// links; aws-lc-rs would add a C toolchain to every build.
#[allow(
    deprecated,
    reason = "rustls 0.23.48 deprecates ring without a ring replacement"
)]
pub(crate) fn install_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

#[cfg(test)]
mod test_support {
    use std::path::PathBuf;

    pub fn http_client() -> reqwest::Client {
        super::install_crypto_provider();
        reqwest::Client::new()
    }

    /// A fresh per-process directory under the system temp dir.
    pub fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "scuttle-desktop-test-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }
}
