use std::path::Path;

use crate::bridge::Platform;

pub const HEADLESS: &str = "--background-relay";
pub(super) const RUN: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

pub fn registry_args(name: &str, exe: Option<&Path>) -> Vec<String> {
    let verb = if exe.is_some() { "add" } else { "delete" };
    let mut args = vec![
        verb.to_owned(),
        RUN.into(),
        "/v".into(),
        name.into(),
        "/f".into(),
    ];
    if let Some(exe) = exe {
        args.extend(["/d".into(), format!(r#""{}" {HEADLESS}"#, exe.display())]);
    }

    args
}

pub fn run(context: &tauri::Context<tauri::Wry>) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe
        .parent()
        .ok_or("Missing Scuttle installation directory.")?;
    let root = tauri::utils::platform::resource_dir(context.package_info(), &tauri::Env::default())
        .map_err(|e| e.to_string())?;
    let bun = dir.join(format!("scuttle-bun{}", std::env::consts::EXE_SUFFIX));
    let mut command = std::process::Command::new(bun);
    command
        .arg(root.join("server/server.mjs"))
        .env_remove("SCUTTLE_EXIT_ON_STDIN_EOF");

    match Platform::current() {
        Platform::Linux => {
            command
                .env("SCUTTLE_WEB_DIST_DIR", root.join("web"))
                .env("SCUTTLE_ASTACK_DIR", root.join("astack"));
            #[cfg(target_os = "linux")]
            {
                use std::os::unix::process::CommandExt;
                return Err(command.exec().to_string());
            }
        }
        Platform::Win32 => {
            command.env("SCUTTLE_EXIT_ON_STDIN_EOF", "1");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                let data =
                    std::env::var_os("LOCALAPPDATA").ok_or("Missing local app data directory.")?;
                let data = Path::new(&data).join(&context.config().identifier);
                command.creation_flags(0x0800_0000);
                return supervise(&mut command, &data).map_err(|e| e.to_string());
            }
        }
        Platform::Darwin => {}
    }
    Err("This platform uses a native service manager.".into())
}

pub fn supervisor_lock(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::File::options()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(path.with_extension("lock"))
}

#[cfg(windows)]
pub(super) fn supervise(command: &mut std::process::Command, data: &Path) -> std::io::Result<()> {
    use std::fs;
    use std::io::Write;
    use std::process::Stdio;
    use std::thread::sleep;
    use std::time::Duration;

    let path = data.join("relay.json");
    let lock = supervisor_lock(&path)?;
    lock.try_lock()?;
    let bytes = fs::read(&path)?;
    let launch: super::definition::Launch = serde_json::from_slice(&bytes)?;
    command
        .envs(launch.env)
        .stdin(Stdio::piped())
        .current_dir(data);

    let job = super::relay_process::RelayJob::enter()?;
    while path.is_file() {
        let mut child = job.spawn(command)?;
        while child.try_wait()?.is_none() {
            sleep(Duration::from_millis(250));
            if path.is_file() {
                continue;
            }

            if let Some(mut input) = child.stdin.take() {
                let _ = input.write_all(b"stop\n");
            }
            for _ in 0..50 {
                if child.try_wait()?.is_some() {
                    return Ok(());
                }
                sleep(Duration::from_millis(100));
            }

            child.kill()?;
            child.wait()?;
            return Ok(());
        }
        sleep(Duration::from_secs(3));
    }

    Ok(())
}
