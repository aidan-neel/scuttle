use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::file_save::MAX_SAVE_BYTES;
use crate::window::displays;
use crate::window_frame::{Display, Frame};

pub type LensWindowBounds = Frame;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LensMonitorBounds {
    #[serde(flatten)]
    pub bounds: Frame,
    pub scale_factor: f64,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Foreground {
    pub app_name: String,
    pub window_title: String,
    pub pid: u32,
    #[serde(flatten)]
    pub bounds: Frame,
    #[cfg(target_os = "macos")]
    window_id: Option<u32>,
}

pub struct Capture {
    pub window: Foreground,
    pub monitor_bounds: LensMonitorBounds,
    pub image_base64: String,
    pub width: u32,
    pub height: u32,
}

pub fn png_dimensions(png: &[u8]) -> Result<(u32, u32), String> {
    let invalid = "Lens needs a PNG screenshot with valid dimensions.";
    if !png.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") || png.len() < 24 {
        return Err(invalid.into());
    }

    let dimension = |bytes: &[u8]| {
        bytes
            .try_into()
            .map(u32::from_be_bytes)
            .map_err(|_| invalid)
    };
    let size = (dimension(&png[16..20])?, dimension(&png[20..24])?);

    match size {
        (0, _) | (_, 0) => Err(invalid.into()),
        _ => Ok(size),
    }
}

fn monitor(displays: &[Display], bounds: Frame, logical: bool) -> Result<Display, String> {
    let x = i64::from(bounds.x) + i64::from(bounds.width / 2);
    let y = i64::from(bounds.y) + i64::from(bounds.height / 2);

    displays
        .iter()
        .find(|display| {
            let scale = if logical { display.scale } else { 1.0 };
            let area = display.bounds;
            let point = tauri::PhysicalPosition::new(area.x, area.y).to_logical::<i32>(scale);
            let size = tauri::PhysicalSize::new(area.width, area.height).to_logical::<u32>(scale);
            let (left, top) = (i64::from(point.x), i64::from(point.y));

            bounds.width > 0
                && bounds.height > 0
                && (left..left + i64::from(size.width)).contains(&x)
                && (top..top + i64::from(size.height)).contains(&y)
        })
        .or_else(|| displays.iter().find(|d| d.is_primary))
        .or_else(|| displays.first())
        .copied()
        .ok_or_else(|| "Connect a display to use Lens.".into())
}

struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

impl Scratch {
    fn new() -> std::io::Result<Self> {
        let name = format!(
            "scuttle-lens-{}-{}",
            std::process::id(),
            time::OffsetDateTime::now_utc().unix_timestamp_nanos()
        );
        let path = std::env::temp_dir().join(name);
        #[cfg(unix)]
        {
            let mut builder = fs::DirBuilder::new();
            std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
            builder.create(&path)?;
        }
        #[cfg(not(unix))]
        fs::DirBuilder::new().create(&path)?;

        Ok(Self(path))
    }

    fn png(&self) -> PathBuf {
        self.0.join("window.png")
    }

    fn run(&self, command: &mut Command) -> Option<String> {
        let output = self.0.join("metadata");
        let mut child = command
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .stdout(fs::File::create(&output).ok()?)
            .spawn()
            .ok()?;
        let start = Instant::now();

        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => break,
                Ok(None) if start.elapsed() < Duration::from_secs(8) => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
            }
        }

        let mut text = String::new();
        fs::File::open(output)
            .ok()?
            .take(4 * 1024 * 1024)
            .read_to_string(&mut text)
            .ok()?;

        Some(text.trim().to_owned())
    }
}

pub fn capture(app: &AppHandle) -> Result<Capture, String> {
    let scratch =
        Scratch::new().map_err(|e| format!("Cannot create a temporary Lens folder: {e}"))?;
    let mut screens = displays(app);
    if screens.is_empty()
        && let Ok(Some(primary)) = app.primary_monitor()
    {
        let bounds = Frame {
            x: primary.position().x,
            y: primary.position().y,
            width: primary.size().width,
            height: primary.size().height,
        };
        screens.push(Display {
            bounds,
            work_area: bounds,
            scale: primary.scale_factor(),
            is_primary: true,
        });
    }

    #[cfg(target_os = "linux")]
    let (mut window, logical) = {
        use tauri::Manager;

        let wayland = app.state::<crate::shell::Shell>().wayland;
        linux::platform_capture(&scratch, &screens, wayland)?
    };
    #[cfg(not(target_os = "linux"))]
    let (mut window, logical) = platform_capture(&scratch, &screens)?;

    let display = monitor(&screens, window.bounds, logical)?;
    let bounds = &mut window.bounds;
    if bounds.width == 0 || bounds.height == 0 {
        *bounds = display.bounds;
    } else if logical {
        let pos = tauri::LogicalPosition::new(bounds.x, bounds.y).to_physical(display.scale);
        let size = tauri::LogicalSize::new(bounds.width, bounds.height).to_physical(display.scale);
        *bounds = Frame {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };
    }

    let mut png = Vec::new();
    fs::File::open(scratch.png())
        .and_then(|file| file.take(MAX_SAVE_BYTES as u64 + 1).read_to_end(&mut png))
        .map_err(|e| format!("Could not read the Lens screenshot: {e}"))?;
    if png.len() > MAX_SAVE_BYTES {
        return Err("The Lens screenshot exceeds 32 MB. Try a smaller window.".into());
    }
    let (width, height) = png_dimensions(&png)?;

    Ok(Capture {
        window,
        monitor_bounds: LensMonitorBounds {
            bounds: display.bounds,
            scale_factor: display.scale,
        },
        image_base64: STANDARD.encode(png),
        width,
        height,
    })
}

#[cfg(target_os = "linux")]
mod linux;

#[cfg(windows)]
fn platform_capture(scratch: &Scratch, _: &[Display]) -> Result<(Foreground, bool), String> {
    use std::os::windows::process::CommandExt;

    const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class Lens {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int len);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect rect, int size);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);

    static bool Printed(IntPtr hwnd, Graphics g, Bitmap image) {
        IntPtr dc = g.GetHdc();
        try { if (!PrintWindow(hwnd, dc, 2)) return false; }
        finally { g.ReleaseHdc(dc); }

        Color first = image.GetPixel(0, 0);
        for (int y = 0; y < image.Height; y += Math.Max(1, image.Height / 24))
            for (int x = 0; x < image.Width; x += Math.Max(1, image.Width / 24))
                if (image.GetPixel(x, y) != first) return true;
        return false;
    }

    static void Save(IntPtr hwnd, Rectangle area, string path) {
        using (var image = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb))
        using (var g = Graphics.FromImage(image)) {
            if (hwnd == IntPtr.Zero || !Printed(hwnd, g, image))
                g.CopyFromScreen(area.Location, Point.Empty, area.Size);
            image.Save(path, ImageFormat.Png);
        }
    }

    public static object Capture(string path) {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
        catch (EntryPointNotFoundException) {}

        IntPtr hwnd = GetForegroundWindow();
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        var title = new StringBuilder(4096);
        GetWindowTextW(hwnd, title, title.Capacity);
        string name = "";
        try { using (var process = Process.GetProcessById((int)pid)) name = process.ProcessName; }
        catch (ArgumentException) {}

        Rect r;
        if (DwmGetWindowAttribute(hwnd, 9, out r, 16) != 0) GetWindowRect(hwnd, out r);
        var area = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
        try {
            if (area.Width <= 0 || area.Height <= 0 || (long)area.Width * area.Height > 64000000)
                throw new ArgumentException();
            Save(hwnd, area, path);
        } catch {
            area = Screen.FromHandle(hwnd).Bounds;
            Save(IntPtr.Zero, area, path);
        }

        return new { appName = name, windowTitle = title.ToString(), pid = pid,
            x = area.X, y = area.Y, width = area.Width, height = area.Height };
    }
}
'@
[Lens]::Capture($env:SCUTTLE_LENS_PNG) | ConvertTo-Json -Compress
"#;

    let mut command = Command::new("powershell.exe");
    command
        .creation_flags(0x0800_0000)
        .env("SCUTTLE_LENS_PNG", scratch.png())
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            SCRIPT,
        ]);
    let metadata = scratch
        .run(&mut command)
        .ok_or("Lens could not capture this window. Check PowerShell and try another window.")?;
    let window = serde_json::from_str(&metadata)
        .map_err(|e| format!("Invalid Windows capture details: {e}"))?;

    Ok((window, false))
}

#[cfg(target_os = "macos")]
fn platform_capture(scratch: &Scratch, screens: &[Display]) -> Result<(Foreground, bool), String> {
    const SCRIPT: &str = r"
ObjC.import('AppKit')
ObjC.import('CoreGraphics')
const app = $.NSWorkspace.sharedWorkspace.frontmostApplication
const pid = app.processIdentifier
const list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(17, 0)) || []
const win = list.find(w => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === 0 &&
    w.kCGWindowBounds.Width > 0 && w.kCGWindowBounds.Height > 0) || {}
const rect = win.kCGWindowBounds || {}
JSON.stringify({
    appName: ObjC.unwrap(app.localizedName) || '', pid, windowId: win.kCGWindowNumber,
    windowTitle: win.kCGWindowName || '', x: Math.round(rect.X || 0), y: Math.round(rect.Y || 0),
    width: Math.round(rect.Width || 0), height: Math.round(rect.Height || 0)
})
";
    let mut window = scratch
        .run(Command::new("/usr/bin/osascript").args(["-l", "JavaScript", "-e", SCRIPT]))
        .and_then(|text| serde_json::from_str::<Foreground>(&text).ok())
        .unwrap_or_default();
    let shoot = |args: &[&str]| {
        scratch
            .run(
                Command::new("/usr/sbin/screencapture")
                    .arg("-x")
                    .args(args)
                    .arg(scratch.png()),
            )
            .is_some()
    };

    if let Some(id) = window.window_id
        && shoot(&["-o", "-l", &id.to_string()])
    {
        return Ok((window, true));
    }

    let display = monitor(screens, window.bounds, true)?;
    let area = display.bounds;
    let pos = tauri::PhysicalPosition::new(area.x, area.y).to_logical::<i32>(display.scale);
    let size = tauri::PhysicalSize::new(area.width, area.height).to_logical::<u32>(display.scale);
    let region = format!("-R{},{},{},{}", pos.x, pos.y, size.width, size.height);
    let options = [region.as_str()];
    if !shoot(if screens.len() > 1 { &options } else { &[] }) {
        return Err("Allow Scuttle in System Settings → Privacy & Security → Screen Recording, then retry Lens.".into());
    }

    window.bounds = area;

    Ok((window, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_png_ihdr_and_rejects_truncation_other_formats_and_zero_sizes() {
        let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x05\0\0\0\x03\x20";
        assert_eq!(png_dimensions(png), Ok((1280, 800)));

        for end in 0..24 {
            assert!(png_dimensions(&png[..end]).is_err());
        }

        for index in [0, 12, 18] {
            let mut corrupt = *png;
            corrupt[index] = 0;
            assert!(png_dimensions(&corrupt).is_err());
        }
    }

    #[test]
    fn uses_the_center_across_displays_and_falls_back_to_primary() -> Result<(), String> {
        let bounds = Frame {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        let primary = Display {
            bounds,
            work_area: bounds,
            scale: 1.0,
            is_primary: true,
        };
        let left = Display {
            bounds: Frame { x: -1920, ..bounds },
            is_primary: false,
            scale: 2.0,
            ..primary
        };
        let screens = [left, primary];
        let window = Frame {
            x: -200,
            width: 300,
            height: 100,
            ..bounds
        };

        assert_eq!(monitor(&screens, window, false)?, left);
        assert_eq!(
            monitor(&screens, Frame { x: -150, ..window }, false)?,
            primary
        );
        assert_eq!(
            monitor(&screens, Frame { x: -1200, ..window }, true)?,
            primary
        );
        assert_eq!(monitor(&screens, Frame::default(), false)?, primary);
        assert!(monitor(&[], window, false).is_err());

        Ok(())
    }
}
