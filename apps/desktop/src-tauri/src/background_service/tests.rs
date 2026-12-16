use super::*;
use crate::log::RotatingLog;
use crate::paths::Resources;
use crate::test_support::{http_client, scratch_dir};

fn definition(platform: Platform, flavor: BuildFlavor) -> Definition {
    let command = Launch {
        program: "/App $name/100%/bun".into(),
        script: "/one & two/<>/server.mjs".into(),
        env: vec![
            ("PATH".into(), "/foo & bar/50%".into()),
            ("VALUE".into(), "a\"b\nc".into()),
        ],
    };
    Definition::new(
        platform,
        flavor,
        "/home/user".into(),
        Path::new("/xdg"),
        Path::new("/data"),
        command,
    )
}

#[test]
fn linux_quotes_arguments_and_env_and_keeps_builds_separate() -> Result<(), String> {
    let stable = definition(Platform::Linux, BuildFlavor::Stable);
    let dev = definition(Platform::Linux, BuildFlavor::Dev);
    assert_eq!(
        stable.path,
        Path::new("/xdg/systemd/user/scuttle-desktop.service")
    );
    assert_eq!(dev.name, "scuttle-desktop-dev.service");
    let unit = stable.render()?;
    for expected in [
        "Type=exec",
        "KillMode=mixed",
        r#"ExecStart="/App $$name/100%%/bun" "/one & two/<>/server.mjs""#,
        r#"Environment="PATH=/foo & bar/50%%""#,
        r#"Environment="VALUE=a\"b\nc""#,
        "Restart=always",
        "RestartSec=3",
        "WantedBy=default.target",
    ] {
        assert!(unit.contains(expected), "{expected}");
    }
    Ok(())
}

#[test]
fn launch_agents_escape_xml_and_use_scoped_labels_and_logs() -> Result<(), String> {
    let stable = definition(Platform::Darwin, BuildFlavor::Stable);
    let dev = definition(Platform::Darwin, BuildFlavor::Dev);
    assert_eq!(stable.name, "dev.scuttle.app.relay");
    assert_eq!(
        dev.path,
        Path::new("/home/user/Library/LaunchAgents/dev.scuttle.app.dev.relay.plist")
    );

    let plist = dev.render()?.replace('\\', "/");
    for expected in [
        "/one &amp; two/&lt;&gt;/server.mjs",
        "/foo &amp; bar/50%",
        "Library/Logs/Scuttle/dev.scuttle.app.dev.relay.log",
        "<key>RunAtLoad</key><true/>",
        "<key>KeepAlive</key><true/>",
        "<integer>5</integer>",
        "<string>Background</string>",
    ] {
        assert!(plist.contains(expected), "{expected}");
    }
    Ok(())
}

#[test]
fn windows_uses_a_quoted_per_user_run_entry_and_a_separate_launch_config() -> Result<(), String> {
    let dev = definition(Platform::Win32, BuildFlavor::Dev);
    let exe = Path::new(r"C:\Program Files\Scuttle Dev\scuttle.exe");
    let args = headless::registry_args(&dev.name, Some(exe));
    assert_eq!(args[0], "add");
    assert!(args[1].starts_with(r"HKCU\"));
    assert_eq!(args[3], "dev.scuttle.app.dev.relay");
    assert_eq!(
        args[6],
        r#""C:\Program Files\Scuttle Dev\scuttle.exe" --background-relay"#
    );
    let remove = headless::registry_args(&dev.name, None);
    assert_eq!(remove[0], "delete");
    assert_eq!(remove[1..], args[1..5]);

    let launch: Launch = serde_json::from_str(&dev.render()?).map_err(|e| e.to_string())?;
    assert_eq!(launch.env, dev.command.env);
    assert_eq!(launch.program, dev.command.program);
    Ok(())
}

fn launcher(data: &Path) -> ShellLauncher {
    ShellLauncher {
        resources: Resources {
            bun: Ok(data.join("bun")),
            server_script: Some(data.join("server.mjs")),
            web_dist: Some(data.join("web")),
            astack: Some(data.join("astack")),
        },
        server_log: RotatingLog::new(data, "test.log", 1024),
        http: http_client(),
        db_path: data.join("state.sqlite"),
        preferred_port: 5444,
        wsl_data_folder: "test",
        forwarded_env: vec![],
    }
}

#[test]
fn persists_the_choice_and_reuses_desktop_resources_without_stdin_ownership() -> Result<(), String>
{
    let dir = scratch_dir("service-env");
    let mut launch = launcher(&dir);
    let build = |launcher: &ShellLauncher, flavor| {
        Service::new(
            launcher,
            flavor,
            dir.clone(),
            &dir,
            &dir,
            vec![("PATH".into(), "/tools".into())],
            None,
        )
    };
    assert!(build(&launch, BuildFlavor::DevServer).is_err());
    let service = build(&launch, BuildFlavor::Dev)?;
    assert!(!service.enabled());
    service.persist(true)?;
    let env = &service.definition.command.env;
    let value = |name: &str| env.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
    assert_eq!(value("SCUTTLE_EXIT_ON_STDIN_EOF"), None);
    assert_eq!(value("SCUTTLE_PORT"), Some("5444"));
    assert_eq!(value("PATH"), Some("/tools"));
    for (name, child) in [
        ("SCUTTLE_WEB_DIST_DIR", "web"),
        ("SCUTTLE_ASTACK_DIR", "astack"),
        ("SCUTTLE_DB_PATH", "state.sqlite"),
        ("SCUTTLE_ENDPOINT_FILE", "relay-endpoint.json"),
    ] {
        assert_eq!(value(name).map(Path::new), Some(dir.join(child).as_path()));
    }

    launch.resources.server_script = Some(dir.join("new/server.mjs"));
    let updated = build(&launch, BuildFlavor::Dev)?;
    assert!(updated.enabled());
    assert_ne!(updated.definition.render()?, service.definition.render()?);
    updated.persist(false)?;
    assert!(!service.enabled());
    fs::remove_dir_all(dir).map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
mod lifecycle;
