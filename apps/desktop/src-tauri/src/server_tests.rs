use super::*;
#[cfg(unix)]
use crate::test_support::scratch_dir;

#[test]
fn parses_the_ready_line() {
    let line =
        r#"SCUTTLE_SERVER_READY {"host":"127.0.0.1","port":4312,"url":"http://127.0.0.1:4312"}"#;

    assert_eq!(
        parse_ready_line(line),
        Some(Ready {
            host: "127.0.0.1".into(),
            port: 4312,
            url: "http://127.0.0.1:4312".into(),
            token: None,
        })
    );
}

#[test]
fn keeps_the_token_out_of_the_url_that_others_see() {
    let mut handle = ServerHandle {
        url: "http://127.0.0.1:4312".into(),
        token: Some("t0k3n".into()),
        owner: Ownership::Service("one".into()),
    };
    assert_eq!(handle.url, "http://127.0.0.1:4312");
    assert_eq!(
        handle.entry_url(),
        "http://127.0.0.1:4312/auth/login?token=t0k3n"
    );

    handle.token = None;
    assert_eq!(handle.entry_url(), handle.url);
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
                .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok")
                .await;
        }
    });
    let ready =
        format!(r#"{READY_PREFIX}{{"host":"127.0.0.1","port":1,"url":"{url}","token":"t0k3n"}}"#);
    let dir = scratch_dir("server");
    let log = RotatingLog::new(&dir, "server.log", 1024);
    let spec = ServerSpec {
        label: "test server".into(),
        program: PathBuf::from("sh"),
        args: vec!["-c".into(), format!("echo '{ready}'; cat >/dev/null")],
        env: Vec::new(),
        log: log.clone(),
        wsl_distro: None,
        start_timeout: Duration::from_secs(5),
    };

    let handle = spawn(spec, &crate::test_support::http_client()).await?;
    let started = std::time::Instant::now();
    handle.stop(false).await;

    assert_eq!(handle.url, url);
    assert!(handle.entry_url().ends_with("?token=t0k3n"));
    assert!(
        started.elapsed() < GRACEFUL_STOP,
        "stdin EOF should end the server"
    );
    log.flush();
    let log = std::fs::read_to_string(dir.join("server.log")).unwrap_or_default();
    assert!(log.contains(READY_PREFIX));
    assert!(!log.contains("t0k3n"), "{log}");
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

#[cfg(unix)]
#[tokio::test]
async fn redacts_secrets_from_the_server_log_and_the_startup_error() {
    let dir = scratch_dir("server-redact");
    let log = RotatingLog::new(&dir, "server.log", 4096);
    let spec = ServerSpec {
        label: "test server".into(),
        program: PathBuf::from("sh"),
        args: vec![
            "-c".into(),
            "echo 'api_key=sk-live-abcdef123456 Authorization: Bearer abc.def' >&2; exit 1".into(),
        ],
        env: Vec::new(),
        log: log.clone(),
        wsl_distro: None,
        start_timeout: Duration::from_secs(5),
    };

    let error = spawn(spec, &crate::test_support::http_client())
        .await
        .err()
        .unwrap_or_default();
    log.flush();
    let log = std::fs::read_to_string(dir.join("server.log")).unwrap_or_default();

    for text in [&error, &log] {
        assert!(text.contains("api_key=[redacted]"), "{text}");
        assert!(!text.contains("abcdef123456"), "{text}");
        assert!(!text.contains("abc.def"), "{text}");
    }
    let _ = std::fs::remove_dir_all(dir);
}
