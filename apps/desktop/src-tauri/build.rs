const COMMANDS: &[&str] = &[
    "get_desktop_info",
    "get_boot_state",
    "open_external",
    "open_folder",
    "save_file",
    "minimize_window",
    "toggle_maximize_window",
    "close_window",
    "start_window_drag",
    "get_window_state",
    "set_zoom",
    "get_update_state",
    "check_for_update",
    "download_update",
    "apply_update",
    "set_update_track",
    "set_voice_global_shortcut",
    "set_voice_hud_state",
    "set_lens_global_shortcut",
    "set_lens_target",
    "trigger_lens_capture",
    "get_lens_session",
    "reveal_lens_overlay",
    "submit_lens_capture",
    "cancel_lens_capture",
    "get_runtime_state",
    "set_runtime_preference",
    "restart_backend",
    "retry_backend",
    "report_renderer_error",
    "get_background_service_state",
    "set_background_service_enabled",
    "get_keep_running_in_background",
    "set_keep_running_in_background",
];

fn main() {
    // An app manifest makes every app command opt-in per capability, which remote origins need.
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    if let Err(error) =
        tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
    {
        println!("cargo::error={error:#}");
    }
}
