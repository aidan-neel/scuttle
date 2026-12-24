use std::error::Error;
use std::io;
use std::time::Duration;

/// What one request to a server's health endpoint saw.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Probe {
    Healthy,
    /// Nothing listens on the port.
    Refused,
    /// Another server answers on the port, so the one asked about is gone.
    Replaced,
    TimedOut,
    Failed(String),
}

impl Probe {
    /// Whether this answer means the server is gone, not just slow.
    pub fn is_gone(&self) -> bool {
        matches!(self, Self::Refused | Self::Replaced)
    }

    pub fn describe(&self) -> &str {
        match self {
            Self::Healthy => "healthy",
            Self::Refused => "refused",
            Self::Replaced => "another server answered",
            Self::TimedOut => "timeout",
            Self::Failed(reason) => reason,
        }
    }
}

/// Asks `url` for its health. With an `instance`, only that server's answer counts.
pub async fn probe(
    client: &reqwest::Client,
    url: &str,
    instance: Option<&str>,
    limit: Duration,
) -> Probe {
    let health = format!("{}/api/health", url.trim_end_matches('/'));
    let response = match client.get(health).timeout(limit).send().await {
        Ok(response) => response,
        Err(error) if is_refused(&error) => return Probe::Refused,
        Err(error) if error.is_timeout() => return Probe::TimedOut,
        Err(error) => return Probe::Failed(error.without_url().to_string()),
    };

    let answered_by = response.headers().get("x-scuttle-instance");
    if instance.is_some_and(|expected| answered_by.is_none_or(|value| value != expected)) {
        return Probe::Replaced;
    }
    if response.status().is_success() {
        Probe::Healthy
    } else {
        Probe::Failed(format!("status {}", response.status().as_u16()))
    }
}

fn is_refused(error: &reqwest::Error) -> bool {
    let mut cause = error.source();
    while let Some(inner) = cause {
        if inner
            .downcast_ref::<io::Error>()
            .is_some_and(|io| io.kind() == io::ErrorKind::ConnectionRefused)
        {
            return true;
        }
        cause = inner.source();
    }

    false
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;
    use crate::test_support::http_client;

    const LIMIT: Duration = Duration::from_secs(10);

    async fn listen() -> io::Result<(TcpListener, String)> {
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let url = format!("http://{}", listener.local_addr()?);

        Ok((listener, url))
    }

    async fn answer_once(listener: TcpListener, response: &'static str) -> io::Result<()> {
        let (mut socket, _) = listener.accept().await?;
        let mut request = [0_u8; 1024];
        let _ = socket.read(&mut request).await?;

        socket.write_all(response.as_bytes()).await
    }

    #[tokio::test]
    async fn reports_a_closed_port_as_refused() -> io::Result<()> {
        let (listener, url) = listen().await?;
        drop(listener);

        assert_eq!(
            probe(&http_client(), &url, None, LIMIT).await,
            Probe::Refused
        );
        Ok(())
    }

    #[tokio::test]
    async fn reports_a_server_that_accepts_but_never_answers_as_timed_out() -> io::Result<()> {
        let (_listener, url) = listen().await?;

        let seen = probe(&http_client(), &url, None, Duration::from_millis(200)).await;

        assert_eq!(seen, Probe::TimedOut);
        Ok(())
    }

    #[tokio::test]
    async fn reports_an_error_status_as_failed() -> io::Result<()> {
        let (listener, url) = listen().await?;
        let response =
            "HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0\r\nconnection: close\r\n\r\n";
        tokio::spawn(answer_once(listener, response));

        assert_eq!(
            probe(&http_client(), &url, None, LIMIT).await,
            Probe::Failed("status 503".into())
        );
        Ok(())
    }

    #[tokio::test]
    async fn reports_an_answer_from_another_instance_as_replaced() -> io::Result<()> {
        let (listener, url) = listen().await?;
        let response = "HTTP/1.1 200 OK\r\nx-scuttle-instance: new\r\ncontent-length: 0\r\nconnection: close\r\n\r\n";
        tokio::spawn(answer_once(listener, response));

        assert_eq!(
            probe(&http_client(), &url, Some("old"), LIMIT).await,
            Probe::Replaced
        );
        Ok(())
    }
}
