use std::os::unix::fs::PermissionsExt;
use std::sync::{Arc, Mutex, PoisonError};

use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::*;
use crate::health::{self, Probe};
use crate::runtime::{RuntimeController, RuntimeEvent};
use crate::runtime_pref::ModeInputs;

async fn listener(instance: &'static str) -> std::io::Result<String> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let url = format!("http://{}", listener.local_addr()?);
    tokio::spawn(async move {
        let response = format!(
            "HTTP/1.1 200 OK\r\nx-scuttle-instance: {instance}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
        );
        while let Ok((mut stream, _)) = listener.accept().await {
            let mut buf = [0; 1024];
            let _ = stream.read(&mut buf).await;
            let _ = stream.write_all(response.as_bytes()).await;
        }
    });
    Ok(url)
}

#[tokio::test]
async fn rejects_reused_ports_and_detaches_without_stopping_a_live_service()
-> Result<(), Box<dyn std::error::Error>> {
    let url = listener("current").await?;
    let client = http_client();
    let limit = Duration::from_secs(1);
    let previous = health::probe(&client, &url, Some("previous"), limit).await;
    assert_eq!(previous, Probe::Replaced);

    let endpoint = serde_json::from_value(
        serde_json::json!({"url":url,"pid":13,"dbPath":"test","instance":"current"}),
    )?;
    let server = ServerHandle::attached(endpoint);
    server.stop(false).await;
    server.stop(true).await;
    assert_eq!(server.probe(&client, limit).await, Probe::Healthy);
    Ok(())
}

fn script(path: &Path, body: &str) -> std::io::Result<()> {
    fs::write(path, format!("#!/bin/sh\nset -eu\n{body}\n"))?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
}

#[tokio::test]
async fn switches_ownership_and_recovers_when_systemd_is_unavailable()
-> Result<(), Box<dyn std::error::Error>> {
    if let Some(dir) = std::env::var_os("SCUTTLE_TEST_MANAGER") {
        let dir = PathBuf::from(dir);
        assert_eq!(std::env::current_dir()?, dir);
        assert_eq!(std::env::var_os("PATH").as_deref(), Some(dir.as_os_str()));
        return exercise(dir).await;
    }
    let dir = scratch_dir("relay-switch");
    fs::create_dir_all(&dir)?;
    script(
        &dir.join("systemctl"),
        r#"
if [ -f offline ]; then
  echo 'No user bus' >&2
  exit 1
fi
case "$2" in
  restart) /bin/cp ready relay-endpoint.json; echo start >> calls ;;
  disable) /bin/rm -f relay-endpoint.json; echo stop >> calls ;;
  is-active) test -f relay-endpoint.json ;;
esac"#,
    )?;
    script(&dir.join("loginctl"), "exit 1")?;

    let name = std::thread::current()
        .name()
        .ok_or("missing test name")?
        .to_owned();
    let result = std::process::Command::new(std::env::current_exe()?)
        .args(["--exact", &name, "--nocapture"])
        .current_dir(&dir)
        .env("PATH", &dir)
        .env("SCUTTLE_TEST_MANAGER", &dir)
        .output()?;
    fs::remove_dir_all(dir)?;
    assert!(
        result.status.success(),
        "{}{}",
        String::from_utf8_lossy(&result.stdout),
        String::from_utf8_lossy(&result.stderr)
    );
    Ok(())
}

async fn exercise(dir: PathBuf) -> Result<(), Box<dyn std::error::Error>> {
    let child = listener("child").await?;
    let relay = listener("relay").await?;
    let launch = launcher(&dir);
    let ready = serde_json::json!({"url":relay,"pid":5,"dbPath":launch.db_path,"instance":"relay"});
    fs::write(dir.join("ready"), ready.to_string())?;
    script(
        &dir.join("bun"),
        &format!(
            r#"echo 'SCUTTLE_SERVER_READY {{"host":"127.0.0.1","port":1,"url":"{child}"}}'
/bin/cat >/dev/null
echo eof >> calls"#
        ),
    )?;
    let service = Service::new(
        &launch,
        BuildFlavor::Dev,
        dir.clone(),
        &dir,
        &dir,
        vec![("PATH".into(), "/tools".into())],
        None,
    )?;
    let unit = service.definition.path.clone();
    let navigated = Arc::new(Mutex::new(Vec::new()));
    let events = navigated.clone();
    let runtime = RuntimeController::new(
        Box::new(launch),
        Arc::new(move |event| {
            if let RuntimeEvent::Navigate(url) = event {
                events
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(url);
            }
        }),
        dir.clone(),
        ModeInputs::default(),
        http_client(),
        Ok(service),
    );
    runtime.start(false).await;
    assert_eq!(runtime.server_url(), child);

    let enabled = runtime.set_service(true).await?;
    assert!(enabled.attached && enabled.enabled);
    assert!(enabled.reason.is_some());
    assert_eq!(runtime.server_url(), relay);
    runtime.stop().await;
    assert!(unit.exists());
    runtime.start(false).await;
    assert!(runtime.service_state().attached);
    assert_eq!(fs::read_to_string("calls")?, "eof\nstart\n");

    runtime.restart().await?;
    assert!(runtime.service_state().attached);
    assert_eq!(fs::read_to_string("calls")?, "eof\nstart\nstop\nstart\n");

    crate::self_dev::stage_test_build(&dir)?;
    assert!(runtime.restart().await.is_err());
    assert!(runtime.service_state().attached);
    assert!(crate::self_dev::clear_override(&dir, None));

    let disabled = runtime.set_service(false).await?;
    assert_eq!(disabled.status, Status::NotInstalled);
    assert!(!disabled.attached && !disabled.enabled);
    assert_eq!(runtime.server_url(), child);
    assert!(!unit.exists());
    assert_eq!(
        *navigated.lock().unwrap_or_else(PoisonError::into_inner),
        [relay.clone(), relay, child.clone()]
    );

    fs::write("offline", "")?;
    let degraded = runtime.set_service(true).await?;
    assert_eq!(degraded.status, Status::Stopped);
    assert!(unit.exists() && !degraded.attached);
    assert!(
        degraded
            .error
            .is_some_and(|e| e.contains("systemctl --user enable"))
    );
    assert_eq!(runtime.server_url(), child);
    let cleared = runtime.set_service(false).await?;
    assert!(!cleared.enabled && !unit.exists());
    runtime.stop().await;
    Ok(())
}
