use std::fmt::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::bridge::{BuildFlavor, Platform};

#[derive(Clone)]
pub struct Definition {
    pub platform: Platform,
    pub name: String,
    pub path: PathBuf,
    pub home: PathBuf,
    pub endpoint: PathBuf,
    pub command: Launch,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Launch {
    pub program: PathBuf,
    pub script: PathBuf,
    pub env: Vec<(String, String)>,
}

impl Definition {
    pub fn new(
        platform: Platform,
        flavor: BuildFlavor,
        home: PathBuf,
        config: &Path,
        data: &Path,
        command: Launch,
    ) -> Self {
        let dev = flavor == BuildFlavor::Dev;
        let id = if dev {
            "dev.scuttle.app.dev"
        } else {
            "dev.scuttle.app"
        };
        let label = format!("{id}.relay");
        let unit = if dev {
            "scuttle-desktop-dev.service"
        } else {
            "scuttle-desktop.service"
        };
        let (name, path) = match platform {
            Platform::Linux => (unit.into(), config.join("systemd/user").join(unit)),
            Platform::Darwin => (
                label.clone(),
                home.join("Library/LaunchAgents")
                    .join(format!("{label}.plist")),
            ),
            Platform::Win32 => (label, data.join("relay.json")),
        };

        Self {
            platform,
            name,
            path,
            home,
            endpoint: data.join("relay-endpoint.json"),
            command,
        }
    }

    pub fn render(&self) -> Result<String, String> {
        match self.platform {
            Platform::Darwin => Ok(self.plist()),
            Platform::Linux => Ok(self.unit()),
            Platform::Win32 => serde_json::to_string(&self.command).map_err(|e| e.to_string()),
        }
    }

    pub fn log_path(&self) -> PathBuf {
        self.home
            .join("Library/Logs/Scuttle")
            .join(format!("{}.log", self.name))
    }

    fn plist(&self) -> String {
        let text = |value: &str| {
            format!(
                "<string>{}</string>",
                value
                    .replace('&', "&amp;")
                    .replace('<', "&lt;")
                    .replace('>', "&gt;")
            )
        };
        let log = text(&self.log_path().to_string_lossy());
        let mut env = String::new();
        for (key, value) in &self.command.env {
            let _ = write!(env, "<key>{key}</key>{}", text(value));
        }

        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key>{}
<key>ProgramArguments</key><array>{}{}</array>
<key>EnvironmentVariables</key><dict>{env}</dict>
<key>WorkingDirectory</key>{}
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>5</integer>
<key>ProcessType</key><string>Background</string>
<key>StandardOutPath</key>{log}
<key>StandardErrorPath</key>{log}
</dict></plist>
"#,
            text(&self.name),
            text(&self.command.program.to_string_lossy()),
            text(&self.command.script.to_string_lossy()),
            text(&self.home.to_string_lossy())
        )
    }

    fn unit(&self) -> String {
        let quote = |v: &str| {
            format!(
                "\"{}\"",
                v.replace('\\', "\\\\")
                    .replace('"', "\\\"")
                    .replace('\n', "\\n")
                    .replace('\r', "\\r")
                    .replace('%', "%%")
            )
        };
        let arg = |v: &Path| quote(&v.to_string_lossy().replace('$', "$$"));
        let mut env = String::new();
        for (key, value) in &self.command.env {
            let _ = writeln!(env, "Environment={}", quote(&format!("{key}={value}")));
        }

        format!(
            "[Unit]
Description=Scuttle Desktop background service
StartLimitIntervalSec=0

[Service]
Type=exec
KillMode=mixed
TimeoutStopSec=10
ExecStart={} {}
WorkingDirectory=~
{env}UnsetEnvironment=SCUTTLE_EXIT_ON_STDIN_EOF
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
",
            arg(&self.command.program),
            arg(&self.command.script)
        )
    }
}
