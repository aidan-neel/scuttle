use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError, mpsc};
use std::time::{Duration, Instant};

use serde::Deserialize;

use super::{Display, Foreground, Frame, Scratch, Shot};

const IDLE_TIMEOUT_MS: u64 = 60_000;
const REAP_INTERVAL: Duration = Duration::from_secs(5);

fn uptime_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    u64::try_from(START.get_or_init(Instant::now).elapsed().as_millis()).unwrap_or(u64::MAX)
}

fn reap_expired(last_used_ms: u64, now_ms: u64) -> bool {
    now_ms.saturating_sub(last_used_ms) >= IDLE_TIMEOUT_MS
}

const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing,System -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class Lens {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect {
        public int Left, Top, Right, Bottom;
        public Rectangle Bounds { get { return Rectangle.FromLTRB(Left, Top, Right, Bottom); } }
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MonitorInfo {
        public int Size;
        public Rect Monitor, Work;
        public uint Flags;
    }

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDpiAwarenessContext();
    [DllImport("user32.dll")] static extern bool AreDpiAwarenessContextsEqual(IntPtr a, IntPtr b);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int len);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll", ExactSpelling=true)]
    static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info);
    [DllImport("dwmapi.dll")]
    static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect rect, int size);

    public static void Initialize() {
        var perMonitorV2 = new IntPtr(-4);
        if (!SetProcessDpiAwarenessContext(perMonitorV2))
            SetThreadDpiAwarenessContext(perMonitorV2);
        if (!AreDpiAwarenessContextsEqual(GetThreadDpiAwarenessContext(), perMonitorV2))
            throw new InvalidOperationException("Could not enable per-monitor DPI awareness.");
    }

    public static object Capture(string path) {
        IntPtr hwnd = GetForegroundWindow();
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        var title = new StringBuilder(4096);
        GetWindowTextW(hwnd, title, title.Capacity);
        Rect r;
        if (DwmGetWindowAttribute(hwnd, 9, out r, Marshal.SizeOf(typeof(Rect))) != 0)
            GetWindowRect(hwnd, out r);

        var info = new MonitorInfo { Size = Marshal.SizeOf(typeof(MonitorInfo)) };
        if (!GetMonitorInfoW(MonitorFromWindow(hwnd, 2), ref info))
            throw new InvalidOperationException("Cannot locate the active monitor.");
        Rectangle monitor = info.Monitor.Bounds;
        Rectangle area = Rectangle.Intersect(r.Bounds, monitor);
        if (area.Width <= 0 || area.Height <= 0) area = monitor;

        string name = "";
        try { using (var process = Process.GetProcessById((int)pid)) name = process.ProcessName; }
        catch (ArgumentException) {}
        catch (System.ComponentModel.Win32Exception) {}

        using (var image = new Bitmap(monitor.Width, monitor.Height, PixelFormat.Format32bppRgb))
        using (var g = Graphics.FromImage(image)) {
            g.CopyFromScreen(monitor.Location, Point.Empty, monitor.Size);
            image.Save(path, ImageFormat.Png);
        }

        return new { appName = name, windowTitle = title.ToString(), pid = pid,
            x = area.X, y = area.Y, width = area.Width, height = area.Height,
            monitorX = monitor.X, monitorY = monitor.Y,
            monitorWidth = monitor.Width, monitorHeight = monitor.Height };
    }
}
'@
[Lens]::Initialize()
$utf8 = [Text.UTF8Encoding]::new($false)
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8)
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), $utf8)
$writer.AutoFlush = $true
while ($null -ne ($path = $reader.ReadLine())) {
    $result = [Lens]::Capture($path)
    $writer.WriteLine(($result | ConvertTo-Json -Compress))
}
"#;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Metadata {
    #[serde(flatten)]
    window: Foreground,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    monitor_height: u32,
}

struct Helper {
    child: Child,
    requests: mpsc::Sender<(PathBuf, mpsc::Sender<String>)>,
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Helper {
    fn spawn() -> Result<Self, String> {
        let child = Command::new("powershell.exe")
            .creation_flags(0x0800_0000)
            .args(["-NoProfile", "-NonInteractive", "-Command", SCRIPT])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Could not start PowerShell for Lens: {e}"))?;
        let (requests, queue) = mpsc::channel();
        let mut helper = Self { child, requests };
        let mut input = helper
            .child
            .stdin
            .take()
            .ok_or("Missing Lens capture input.")?;
        let output = helper
            .child
            .stdout
            .take()
            .ok_or("Missing Lens capture output.")?;

        std::thread::spawn(move || {
            let mut lines = BufReader::new(output).lines();
            for (path, reply) in queue {
                if writeln!(input, "{}", path.display()).is_err() {
                    break;
                }

                let Some(Ok(line)) = lines.next() else { break };
                if reply.send(line).is_err() {
                    break;
                }
            }
        });

        Ok(helper)
    }
}

struct Running {
    helper: Helper,
    generation: u64,
    activity: Arc<AtomicU64>,
}

enum State {
    Idle,
    Running(Running),
    Closed,
}

static HELPER: Mutex<State> = Mutex::new(State::Idle);
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

fn spawn_reaper(generation: u64, activity: Arc<AtomicU64>) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(REAP_INTERVAL);
            let mut state = HELPER.lock().unwrap_or_else(PoisonError::into_inner);
            let current = match &*state {
                State::Running(running) => running.generation == generation,
                _ => false,
            };
            if !current {
                break;
            }
            if reap_expired(activity.load(Ordering::Acquire), uptime_ms()) {
                *state = State::Idle;
                break;
            }
        }
    });
}

impl State {
    fn start(&mut self) -> Result<&mut Running, String> {
        if matches!(self, Self::Idle) {
            let helper = Helper::spawn()?;
            let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
            let activity = Arc::new(AtomicU64::new(uptime_ms()));
            spawn_reaper(generation, Arc::clone(&activity));
            *self = Self::Running(Running {
                helper,
                generation,
                activity,
            });
        }

        match self {
            Self::Running(running) => Ok(running),
            _ => Err("Lens is shutting down.".into()),
        }
    }
}

pub fn dispose() {
    *HELPER.lock().unwrap_or_else(PoisonError::into_inner) = State::Closed;
}

fn request(scratch: &Scratch) -> Result<Metadata, String> {
    let (reply, receiver) = mpsc::channel();
    {
        let mut state = HELPER.lock().unwrap_or_else(PoisonError::into_inner);
        let running = state.start()?;
        running.activity.store(uptime_ms(), Ordering::Release);
        running
            .helper
            .requests
            .send((scratch.png(), reply))
            .map_err(|_| "The Lens capture helper stopped.")?;
    }

    let line = receiver
        .recv_timeout(Duration::from_secs(8))
        .map_err(|e| format!("Lens capture failed. Check PowerShell and try again: {e}"))?;

    serde_json::from_str(&line).map_err(|e| format!("Invalid Windows capture details: {e}"))
}

fn reset() {
    let mut state = HELPER.lock().unwrap_or_else(PoisonError::into_inner);
    if matches!(*state, State::Running(_)) {
        *state = State::Idle;
    }
}

pub(super) fn capture(scratch: &Scratch, screens: &[Display]) -> Result<Shot, String> {
    let data = request(scratch).or_else(|_| {
        reset();
        request(scratch).inspect_err(|_| reset())
    })?;
    let bounds = Frame {
        x: data.monitor_x,
        y: data.monitor_y,
        width: data.monitor_width,
        height: data.monitor_height,
    };
    let display = screens
        .iter()
        .find(|screen| screen.bounds == bounds)
        .copied()
        .unwrap_or(Display {
            bounds,
            work_area: bounds,
            scale: 1.0,
            is_primary: false,
        });

    Ok(Shot {
        window: data.window,
        display,
        window_only: false,
    })
}

#[cfg(test)]
mod tests {
    use super::reap_expired;

    #[test]
    fn reaps_the_helper_only_after_the_idle_timeout() {
        assert!(!reap_expired(1_000, 60_999));
        assert!(reap_expired(1_000, 61_000));
    }
}
