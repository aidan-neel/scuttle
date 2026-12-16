use std::fs;
use std::io::Read;
use std::path::PathBuf;
#[cfg(not(windows))]
use std::process::{Command, Stdio};
#[cfg(not(windows))]
use std::time::{Duration, Instant};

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

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct LensCrop {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl LensCrop {
    pub const FULL: Self = Self {
        x: 0.0,
        y: 0.0,
        width: 1.0,
        height: 1.0,
    };

    fn clipped(window: Frame, area: Frame, width: u32, height: u32) -> (Self, u32, u32) {
        let axis = |origin: i32, size: u32, start: i32, extent: u32, pixels: u32| {
            let offset = i64::from(origin) - i64::from(start);
            let pixel = |value: i64| {
                let value = value.clamp(0, i64::from(extent));
                let extent = u64::from(extent.max(1));
                let scaled = u64::try_from(value).unwrap_or_default() * u64::from(pixels);

                u32::try_from((scaled + extent / 2) / extent).unwrap_or(pixels)
            };
            let left = pixel(offset);
            let length = pixel(offset + i64::from(size)) - left;

            (
                f64::from(left) / f64::from(pixels),
                f64::from(length) / f64::from(pixels),
                length,
            )
        };

        let (x, w, crop_width) = axis(window.x, window.width, area.x, area.width, width);
        let (y, h, crop_height) = axis(window.y, window.height, area.y, area.height, height);
        if crop_width == 0 || crop_height == 0 {
            return (Self::FULL, width, height);
        }

        (
            Self {
                x,
                y,
                width: w,
                height: h,
            },
            crop_width,
            crop_height,
        )
    }
}

struct Shot {
    window: Foreground,
    display: Display,
    window_only: bool,
}

pub struct Capture {
    pub window: Foreground,
    pub monitor_bounds: LensMonitorBounds,
    pub overlay_bounds: Frame,
    pub png: Vec<u8>,
    pub crop: LensCrop,
    pub crop_width: u32,
    pub crop_height: u32,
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

#[cfg(any(not(windows), test))]
fn monitor(displays: &[Display], bounds: Frame, logical: bool) -> Result<Display, String> {
    let x = i64::from(bounds.x) + i64::from(bounds.width / 2);
    let y = i64::from(bounds.y) + i64::from(bounds.height / 2);

    displays
        .iter()
        .find(|display| {
            let area = if logical {
                logical_bounds(**display)
            } else {
                display.bounds
            };
            let (left, top) = (i64::from(area.x), i64::from(area.y));

            bounds.width > 0
                && bounds.height > 0
                && (left..left + i64::from(area.width)).contains(&x)
                && (top..top + i64::from(area.height)).contains(&y)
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

    #[cfg(not(windows))]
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
    let shot = {
        use tauri::Manager;

        let wayland = app.state::<crate::shell::Shell>().wayland;
        linux::platform_capture(&scratch, &screens, wayland)?
    };
    #[cfg(target_os = "macos")]
    let shot = platform_capture(&scratch, &screens)?;
    #[cfg(windows)]
    let shot = windows::capture(&scratch, &screens)?;

    let mut png = Vec::new();
    fs::File::open(scratch.png())
        .and_then(|file| file.take(MAX_SAVE_BYTES as u64 + 1).read_to_end(&mut png))
        .map_err(|e| format!("Could not read the Lens screenshot: {e}"))?;
    if png.len() > MAX_SAVE_BYTES {
        return Err("The Lens screenshot exceeds 32 MB. Try a lower display resolution.".into());
    }
    let (width, height) = png_dimensions(&png)?;

    let Shot {
        mut window,
        display,
        window_only,
    } = shot;
    let mut overlay_bounds = display.bounds;
    if window_only {
        if window.bounds.width == 0 || window.bounds.height == 0 {
            window.bounds = Frame {
                width,
                height,
                ..display.bounds
            };
        }
        overlay_bounds = window.bounds;
    } else if window.bounds.width == 0 || window.bounds.height == 0 {
        window.bounds = display.bounds;
    }
    let (crop, crop_width, crop_height) =
        LensCrop::clipped(window.bounds, overlay_bounds, width, height);

    Ok(Capture {
        window,
        overlay_bounds,
        png,
        crop,
        crop_width,
        crop_height,
        monitor_bounds: LensMonitorBounds {
            bounds: display.bounds,
            scale_factor: display.scale,
        },
        width,
        height,
    })
}

#[cfg(target_os = "linux")]
mod linux;

#[cfg(windows)]
pub mod windows;

#[cfg(any(not(windows), test))]
fn logical_bounds(display: Display) -> Frame {
    let area = display.bounds;
    let pos = tauri::PhysicalPosition::new(area.x, area.y).to_logical(display.scale);
    let size = tauri::PhysicalSize::new(area.width, area.height).to_logical(display.scale);

    Frame {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    }
}

#[cfg(not(windows))]
fn physical_bounds(bounds: Frame, scale: f64) -> Frame {
    let pos = tauri::LogicalPosition::new(bounds.x, bounds.y).to_physical(scale);
    let size = tauri::LogicalSize::new(bounds.width, bounds.height).to_physical(scale);

    Frame {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    }
}

#[cfg(target_os = "macos")]
fn platform_capture(scratch: &Scratch, screens: &[Display]) -> Result<Shot, String> {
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

    let display = monitor(screens, window.bounds, true)?;
    let area = logical_bounds(display);
    let region = format!("-R{},{},{},{}", area.x, area.y, area.width, area.height);
    window.bounds = physical_bounds(window.bounds, display.scale);

    if shoot(&[&region]) || (screens.len() == 1 && shoot(&[])) {
        return Ok(Shot {
            window,
            display,
            window_only: false,
        });
    }

    if let Some(id) = window.window_id
        && shoot(&["-o", "-l", &id.to_string()])
    {
        return Ok(Shot {
            window,
            display,
            window_only: true,
        });
    }

    Err("Allow Scuttle in System Settings → Privacy & Security → Screen Recording, then retry Lens.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clips_to_monitor_pixels_before_normalizing_across_scales() {
        let screen = Frame {
            x: -1600,
            y: 120,
            width: 1600,
            height: 900,
        };
        let window = Frame {
            x: -1200,
            y: 30,
            width: 1300,
            height: 540,
        };
        assert_eq!(
            LensCrop::clipped(window, screen, 3200, 1800),
            (
                LensCrop {
                    x: 0.25,
                    y: 0.0,
                    width: 0.75,
                    height: 0.5
                },
                2400,
                900
            )
        );

        for bounds in [Frame::default(), screen, Frame { x: 50, ..window }] {
            assert_eq!(
                LensCrop::clipped(bounds, screen, 1600, 900),
                (LensCrop::FULL, 1600, 900)
            );
        }
    }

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
