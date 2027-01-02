use std::error::Error;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Child, Command, Stdio};

use super::*;
use crate::test_support::http_client;

const LIMIT: Duration = Duration::from_secs(20);
/// Ends a fake relay that a failed test left behind.
const RELAY_LIFETIME: Duration = Duration::from_secs(60);
/// How many health checks a fake relay answers before it stops identifying itself.
const HEALTHY_ANSWERS: &str = "SCUTTLE_TEST_HEALTHY_ANSWERS";

/// A child process that must not outlive its test.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn required(name: &str) -> Result<PathBuf, String> {
    std::env::var_os(name)
        .map(PathBuf::from)
        .ok_or_else(|| format!("missing {name}"))
}

/// This test binary, running only the named helper below.
fn helper(name: &str) -> std::io::Result<Command> {
    let mut command = Command::new(std::env::current_exe()?);
    command
        .arg(format!("background_service::tests::windows::{name}"))
        .args(["--exact", "--ignored"])
        .stdin(Stdio::null())
        .stdout(Stdio::null());
    Ok(command)
}

#[test]
#[ignore = "the tests below run it as a child process"]
fn fake_relay() -> Result<(), Box<dyn Error>> {
    std::thread::spawn(|| {
        std::thread::sleep(RELAY_LIFETIME);
        std::process::exit(1);
    });
    std::thread::spawn(|| {
        let mut line = String::new();
        // A closed stdin is ignored on purpose: only the job may end a relay without a supervisor.
        if std::io::stdin().read_line(&mut line).is_ok() && line.trim() == "stop" {
            std::process::exit(0);
        }
    });

    let listener = TcpListener::bind("127.0.0.1:0")?;
    let ready = serde_json::json!({
        "url": format!("http://{}", listener.local_addr()?),
        "dbPath": required("SCUTTLE_DB_PATH")?,
        "pid": std::process::id(),
        "instance": "fake",
    });
    save(&required("SCUTTLE_ENDPOINT_FILE")?, &ready.to_string())?;
    let healthy_answers = std::env::var(HEALTHY_ANSWERS).map_or(Ok(usize::MAX), |n| n.parse())?;
    for (answered, stream) in listener.incoming().enumerate() {
        let mut stream = stream?;
        let _ = stream.read(&mut [0; 1024]);
        let instance = if answered < healthy_answers {
            "fake"
        } else {
            "other"
        };
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nx-scuttle-instance: {instance}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
        );
    }
    Ok(())
}

#[test]
#[ignore = "the tests below run it as a child process"]
fn fake_supervisor() -> Result<(), Box<dyn Error>> {
    let data = required("SCUTTLE_TEST_DATA")?;
    headless::supervise(&mut helper("fake_relay")?, &data)?;
    Ok(())
}

fn service(dir: &Path) -> Result<Service, Box<dyn Error>> {
    fs::create_dir_all(dir)?;
    let mut launch = launcher(dir);
    launch.resources.bun = Ok(std::env::current_exe()?);
    let mut service = Service::new(
        &launch,
        BuildFlavor::Dev,
        dir.to_path_buf(),
        dir,
        dir,
        vec![],
        None,
    )?;
    // Stopping deletes the Run entry with this name, so it must never be the installed app's.
    service.definition.name = format!("dev.scuttle.app.test.{}", std::process::id());
    Ok(service)
}

async fn healthy(service: &Service) -> Result<Endpoint, Box<dyn Error>> {
    let endpoint = timeout(LIMIT, async {
        loop {
            if let Some(endpoint) = service.probe().await {
                break endpoint;
            }
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await?;
    Ok(endpoint)
}

async fn start_orphan(service: &Service) -> Result<Running, Box<dyn Error>> {
    let env = service.definition.command.env.clone();
    let orphan = Running(helper("fake_relay")?.envs(env).spawn()?);
    healthy(service).await?;
    Ok(orphan)
}

async fn start_supervisor(service: &Service, dir: &Path) -> Result<Running, Box<dyn Error>> {
    save(&service.definition.path, &service.definition.render()?)?;
    let supervisor = helper("fake_supervisor")?
        .env("SCUTTLE_TEST_DATA", dir)
        .spawn()?;
    let supervisor = Running(supervisor);
    healthy(service).await?;
    Ok(supervisor)
}

#[tokio::test]
async fn stops_an_orphaned_relay_without_a_supervisor_or_launch_config()
-> Result<(), Box<dyn Error>> {
    let dir = scratch_dir("relay-orphan");
    let service = service(&dir)?;
    let mut orphan = start_orphan(&service).await?;
    assert!(!service.definition.path.exists());
    assert!(!service.definition.active().await);

    service.stop(true).await?;

    assert!(orphan.0.try_wait()?.is_some());
    assert!(!service.definition.endpoint.exists());
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[tokio::test]
async fn refuses_to_end_a_process_that_runs_another_program() -> Result<(), Box<dyn Error>> {
    let dir = scratch_dir("relay-impostor");
    let mut service = service(&dir)?;
    let mut impostor = start_orphan(&service).await?;
    let bun = dir.join("scuttle-bun.exe");
    fs::write(&bun, "")?;
    service.definition.command.program = bun;

    let refused = service.stop(true).await;

    assert!(refused.is_err_and(|error| error.contains("not Scuttle")));
    assert!(impostor.0.try_wait()?.is_none());
    assert!(service.definition.endpoint.exists());
    drop(impostor);
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[tokio::test]
async fn keeps_the_process_and_endpoint_when_the_relay_stops_identifying_itself()
-> Result<(), Box<dyn Error>> {
    let dir = scratch_dir("relay-reused-pid");
    let mut service = service(&dir)?;
    // Startup and finding the orphan use one answer each. The check before ending it gets none.
    let answers = (HEALTHY_ANSWERS.to_owned(), "2".to_owned());
    service.definition.command.env.push(answers);
    let mut stranger = start_orphan(&service).await?;

    let refused = service.stop(true).await;

    assert!(refused.is_err_and(|error| error.contains("no longer answers")));
    assert!(stranger.0.try_wait()?.is_none());
    assert!(service.definition.endpoint.exists());
    drop(stranger);
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[tokio::test]
async fn leaves_a_relay_to_the_supervisor_that_holds_the_lock() -> Result<(), Box<dyn Error>> {
    let dir = scratch_dir("relay-owned");
    let service = service(&dir)?;
    let mut relay = start_orphan(&service).await?;
    let lock = headless::supervisor_lock(&service.definition.path)?;
    lock.try_lock()?;

    service.stop_orphan().await?;

    assert!(relay.0.try_wait()?.is_none());
    assert!(service.definition.endpoint.exists());
    drop(relay);
    drop(lock);
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[tokio::test]
async fn keeps_an_endpoint_that_another_relay_has_replaced() -> Result<(), Box<dyn Error>> {
    let dir = scratch_dir("relay-replaced");
    fs::create_dir_all(&dir)?;
    let path = dir.join("relay-endpoint.json");
    let publish = |instance: &str| {
        let body = serde_json::json!({
            "url": "http://127.0.0.1:4312", "dbPath": dir, "pid": 5, "instance": instance,
        });
        save(&path, &body.to_string())
    };
    publish("old")?;
    let old = Endpoint::read(&path, &dir).ok_or("missing endpoint")?;
    publish("new")?;

    old.withdraw(&path)?;

    assert!(path.exists());
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[tokio::test]
async fn waits_for_a_supervisor_whose_launch_config_is_already_gone() -> Result<(), Box<dyn Error>>
{
    let dir = scratch_dir("relay-retry");
    let service = service(&dir)?;
    let mut supervisor = start_supervisor(&service, &dir).await?;
    assert!(service.definition.active().await);
    fs::remove_file(&service.definition.path)?;

    service.stop(true).await?;

    assert!(!service.definition.active().await);
    assert!(service.probe().await.is_none());
    assert!(supervisor.0.wait()?.success());
    fs::remove_dir_all(dir)?;
    Ok(())
}

#[tokio::test]
async fn killing_the_supervisor_ends_its_relay() -> Result<(), Box<dyn Error>> {
    let dir = scratch_dir("relay-job");
    let service = service(&dir)?;
    let mut supervisor = start_supervisor(&service, &dir).await?;
    let relay = healthy(&service).await?;

    supervisor.0.kill()?;
    supervisor.0.wait()?;

    timeout(LIMIT, async {
        while relay.healthy(&http_client()).await {
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await?;
    fs::remove_dir_all(dir)?;
    Ok(())
}
