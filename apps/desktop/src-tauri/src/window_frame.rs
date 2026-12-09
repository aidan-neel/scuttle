use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

const FILE_NAME: &str = "window-frame.json";
const VERSION: u32 = 2;
const DEFAULT_SIZE: (f64, f64) = (1280.0, 820.0);
const DEFAULT_POSITION: (i32, i32) = (120, 120);
pub const MIN_SIZE: (f64, f64) = (640.0, 480.0);
const MIN_SAVABLE: (f64, f64) = (320.0, 240.0);
const MINIMIZED_SENTINEL: f64 = -10_000.0;
const MAX_EXTENT: f64 = 16_384.0;
const MAX_OFFSET: f64 = 65_536.0;
const MIN_VISIBLE_PX: i64 = 48;
const DISPLAY_MARGIN_PX: f64 = 48.0;
const MIN_TASKBAR_OVERLAP_PX: i64 = 20;

/// A window or work-area rectangle in physical pixels.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Frame {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Frame {
    fn right(self) -> i64 {
        i64::from(self.x) + i64::from(self.width)
    }

    fn bottom(self) -> i64 {
        i64::from(self.y) + i64::from(self.height)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Display {
    pub work_area: Frame,
    pub bounds: Frame,
    pub is_primary: bool,
    pub scale: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Placement {
    pub frame: Frame,
    pub maximized: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Observed {
    pub minimized: bool,
    pub fullscreen: bool,
    pub maximized: bool,
    pub frame: Frame,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Insets {
    pub top: u32,
    pub right: u32,
    pub bottom: u32,
    pub left: u32,
}

impl Insets {
    /// The page lays out in CSS pixels, so physical overlap is divided by the DPI scale.
    pub fn to_logical(self, scale: f64) -> Self {
        let scale = scale.max(1.0);
        let convert = |px: u32| to_u32(f64::from(px) / scale);

        Self {
            top: convert(self.top),
            right: convert(self.right),
            bottom: convert(self.bottom),
            left: convert(self.left),
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
struct SavedFrame {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    version: Option<u32>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    #[serde(default)]
    maximized: Option<bool>,
}

#[allow(clippy::cast_possible_truncation)]
fn to_i32(value: f64) -> i32 {
    value
        .round()
        .clamp(f64::from(i32::MIN), f64::from(i32::MAX)) as i32
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn to_u32(value: f64) -> u32 {
    value.round().clamp(0.0, f64::from(u32::MAX)) as u32
}

fn primary(displays: &[Display]) -> Option<&Display> {
    let mut usable = displays
        .iter()
        .filter(|d| d.work_area.width > 0 && d.work_area.height > 0);
    let first = usable.clone().next();

    usable.find(|d| d.is_primary).or(first)
}

fn center_on(area: Frame, width: u32, height: u32) -> Frame {
    let free_x = (f64::from(area.width) - f64::from(width)).max(0.0);
    let free_y = (f64::from(area.height) - f64::from(height)).max(0.0);

    Frame {
        x: to_i32(f64::from(area.x) + free_x / 2.0),
        y: to_i32(f64::from(area.y) + free_y / 2.0),
        width,
        height,
    }
}

fn overlaps(frame: Frame, area: Frame) -> bool {
    let visible_x = frame.right().min(area.right()) - i64::from(frame.x.max(area.x));
    let visible_y = frame.bottom().min(area.bottom()) - i64::from(frame.y.max(area.y));

    visible_x >= MIN_VISIBLE_PX && visible_y >= MIN_VISIBLE_PX
}

/// 1280×820 logical pixels centred on the primary display, shrunk to fit small screens.
pub fn default_frame(displays: &[Display]) -> Frame {
    let Some(display) = primary(displays) else {
        return Frame {
            x: DEFAULT_POSITION.0,
            y: DEFAULT_POSITION.1,
            width: to_u32(DEFAULT_SIZE.0),
            height: to_u32(DEFAULT_SIZE.1),
        };
    };
    let scale = if display.scale > 0.0 {
        display.scale
    } else {
        1.0
    };
    let fit = |preferred: f64, available: u32, minimum: f64| {
        let room = f64::from(available) - 2.0 * DISPLAY_MARGIN_PX * scale;
        to_u32((preferred * scale).min(room.max(minimum * scale)))
    };
    let area = display.work_area;

    center_on(
        area,
        fit(DEFAULT_SIZE.0, area.width, MIN_SIZE.0),
        fit(DEFAULT_SIZE.1, area.height, MIN_SIZE.1),
    )
}

/// Rejects the frames a minimized or half-created window reports so they never get saved.
pub fn is_savable(x: f64, y: f64, width: f64, height: f64) -> bool {
    width >= MIN_SAVABLE.0
        && height >= MIN_SAVABLE.1
        && x > MINIMIZED_SENTINEL
        && y > MINIMIZED_SENTINEL
}

fn is_savable_frame(frame: Frame) -> bool {
    is_savable(
        f64::from(frame.x),
        f64::from(frame.y),
        f64::from(frame.width),
        f64::from(frame.height),
    )
}

fn normalize(saved: &SavedFrame, displays: &[Display]) -> Frame {
    let frame = Frame {
        x: to_i32(saved.x.clamp(-MAX_OFFSET, MAX_OFFSET)),
        y: to_i32(saved.y.clamp(-MAX_OFFSET, MAX_OFFSET)),
        width: to_u32(saved.width.clamp(MIN_SIZE.0, MAX_EXTENT)),
        height: to_u32(saved.height.clamp(MIN_SIZE.1, MAX_EXTENT)),
    };
    let mut usable = displays
        .iter()
        .filter(|d| d.work_area.width > 0 && d.work_area.height > 0)
        .peekable();
    if usable.peek().is_none() || usable.any(|d| overlaps(frame, d.work_area)) {
        return frame;
    }

    primary(displays).map_or(frame, |display| {
        center_on(display.work_area, frame.width, frame.height)
    })
}

/// The poisoned frame older builds saved: a 640×480 window pinned at the top-left corner.
fn is_poisoned_legacy(saved: &SavedFrame) -> bool {
    saved.version.is_none()
        && saved.x == 0.0
        && saved.y == 0.0
        && saved.width <= MIN_SIZE.0
        && saved.height <= MIN_SIZE.1
}

pub fn parse_placement(raw: Option<&str>, displays: &[Display]) -> Placement {
    let fallback = Placement {
        frame: default_frame(displays),
        maximized: false,
    };
    let Some(saved) = raw.and_then(|text| serde_json::from_str::<SavedFrame>(text).ok()) else {
        return fallback;
    };
    if is_poisoned_legacy(&saved) || !is_savable(saved.x, saved.y, saved.width, saved.height) {
        return fallback;
    }

    Placement {
        frame: normalize(&saved, displays),
        maximized: saved.maximized == Some(true),
    }
}

pub fn read_placement(dir: &Path, displays: &[Display]) -> Placement {
    let raw = fs::read_to_string(dir.join(FILE_NAME)).ok();

    parse_placement(raw.as_deref(), displays)
}

pub fn write_placement(dir: &Path, placement: Placement) -> std::io::Result<bool> {
    if !is_savable_frame(placement.frame) {
        return Ok(false);
    }

    let frame = placement.frame;
    let saved = SavedFrame {
        version: Some(VERSION),
        x: f64::from(frame.x),
        y: f64::from(frame.y),
        width: f64::from(frame.width),
        height: f64::from(frame.height),
        maximized: Some(placement.maximized),
    };
    fs::create_dir_all(dir)?;
    let staged = dir.join(format!("{FILE_NAME}.tmp"));
    fs::write(&staged, serde_json::to_vec(&saved)?)?;
    fs::rename(staged, dir.join(FILE_NAME))?;

    Ok(true)
}

/// Folds one observation of the live window into the placement worth restoring next launch.
pub fn track(previous: Placement, observed: Observed) -> Placement {
    if observed.minimized || observed.fullscreen {
        return previous;
    }
    if observed.maximized {
        return Placement {
            frame: previous.frame,
            maximized: true,
        };
    }
    if !is_savable_frame(observed.frame) {
        return previous;
    }

    Placement {
        frame: observed.frame,
        maximized: false,
    }
}

fn edge_inset(taskbar_band: i64, overflow: i64) -> u32 {
    if taskbar_band < MIN_TASKBAR_OVERLAP_PX || overflow < MIN_TASKBAR_OVERLAP_PX {
        return 0;
    }

    u32::try_from(taskbar_band.min(overflow)).unwrap_or(0)
}

/// How far a maximized frameless window on Windows spills under the taskbar on each edge.
pub fn maximized_insets(frame: Frame, display: &Display) -> Insets {
    let (bounds, work) = (display.bounds, display.work_area);
    if bounds.width == 0 || bounds.height == 0 || work.width == 0 || work.height == 0 {
        return Insets::default();
    }

    Insets {
        top: edge_inset(
            i64::from(work.y) - i64::from(bounds.y),
            i64::from(work.y) - i64::from(frame.y),
        ),
        left: edge_inset(
            i64::from(work.x) - i64::from(bounds.x),
            i64::from(work.x) - i64::from(frame.x),
        ),
        right: edge_inset(bounds.right() - work.right(), frame.right() - work.right()),
        bottom: edge_inset(
            bounds.bottom() - work.bottom(),
            frame.bottom() - work.bottom(),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    const fn rect(x: i32, y: i32, width: u32, height: u32) -> Frame {
        Frame {
            x,
            y,
            width,
            height,
        }
    }

    fn screen(work_area: Frame, scale: f64) -> Display {
        Display {
            work_area,
            bounds: work_area,
            is_primary: true,
            scale,
        }
    }

    #[test]
    fn centres_the_default_frame_on_the_primary_display() {
        let frame = default_frame(&[screen(rect(0, 0, 1920, 1040), 1.0)]);

        assert_eq!(frame, rect(320, 110, 1280, 820));
    }

    #[test]
    fn scales_the_default_frame_and_fits_it_to_small_displays() {
        let hidpi = default_frame(&[screen(rect(0, 0, 3840, 2120), 2.0)]);
        let small = default_frame(&[screen(rect(0, 0, 1024, 700), 1.0)]);

        assert_eq!((hidpi.width, hidpi.height), (2560, 1640));
        assert_eq!((small.width, small.height), (928, 604));
    }

    #[test]
    fn rejects_the_poisoned_top_left_legacy_frame() {
        let displays = [screen(rect(0, 0, 1920, 1040), 1.0)];
        let placement = parse_placement(
            Some(r#"{"x":0,"y":0,"width":640,"height":480,"maximized":false}"#),
            &displays,
        );

        assert_eq!(placement.frame, default_frame(&displays));
    }

    #[test]
    fn rejects_minimized_sentinels_and_tiny_frames() {
        let displays = [screen(rect(0, 0, 1920, 1040), 1.0)];
        let fallback = default_frame(&displays);
        let minimized = r#"{"version":2,"x":-32000,"y":-32000,"width":800,"height":600}"#;
        let tiny = r#"{"version":2,"x":10,"y":10,"width":200,"height":100}"#;

        assert_eq!(parse_placement(Some(minimized), &displays).frame, fallback);
        assert_eq!(parse_placement(Some(tiny), &displays).frame, fallback);
        assert_eq!(parse_placement(Some("not json"), &displays).frame, fallback);
    }

    #[test]
    fn restores_a_visible_saved_frame_and_its_maximized_flag() {
        let displays = [screen(rect(0, 0, 1920, 1040), 1.0)];
        let raw = r#"{"version":2,"x":40,"y":50,"width":1000,"height":700,"maximized":true}"#;

        assert_eq!(
            parse_placement(Some(raw), &displays),
            Placement {
                frame: rect(40, 50, 1000, 700),
                maximized: true
            }
        );
    }

    #[test]
    fn recentres_a_frame_left_on_a_disconnected_display() {
        let displays = [screen(rect(0, 0, 1920, 1040), 1.0)];
        let raw = r#"{"version":2,"x":5000,"y":40,"width":1000,"height":700}"#;

        assert_eq!(
            parse_placement(Some(raw), &displays).frame,
            rect(460, 170, 1000, 700)
        );
    }

    #[test]
    fn tracking_keeps_the_normal_frame_while_maximized_or_minimized() {
        let start = Placement {
            frame: rect(10, 10, 900, 700),
            maximized: false,
        };
        let observed = |minimized, maximized, frame| Observed {
            minimized,
            fullscreen: false,
            maximized,
            frame,
        };

        let maxed = track(start, observed(false, true, rect(0, 0, 1920, 1040)));
        let minimized = track(maxed, observed(true, false, rect(-32000, -32000, 160, 28)));
        let restored = track(minimized, observed(false, false, rect(30, 30, 1000, 720)));

        assert_eq!(maxed.frame, start.frame);
        assert!(maxed.maximized);
        assert_eq!(minimized, maxed);
        assert_eq!(
            restored,
            Placement {
                frame: rect(30, 30, 1000, 720),
                maximized: false
            }
        );
    }

    #[test]
    fn saves_and_reloads_a_placement() -> std::io::Result<()> {
        let dir = scratch_dir("frame");
        let placement = Placement {
            frame: rect(64, 64, 1100, 760),
            maximized: false,
        };
        let skipped = write_placement(
            &dir,
            Placement {
                frame: rect(0, 0, 10, 10),
                maximized: false,
            },
        )?;

        assert!(!skipped);
        assert!(write_placement(&dir, placement)?);
        assert_eq!(read_placement(&dir, &[]), placement);
        let _ = fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn reports_taskbar_insets_only_where_the_frame_spills_over() {
        let display = Display {
            work_area: rect(0, 0, 1920, 1040),
            bounds: rect(0, 0, 1920, 1080),
            is_primary: true,
            scale: 1.0,
        };
        let spilling = maximized_insets(rect(-8, -8, 1936, 1096), &display);
        let fitted = maximized_insets(rect(0, 0, 1920, 1040), &display);

        assert_eq!(
            spilling,
            Insets {
                top: 0,
                right: 0,
                bottom: 40,
                left: 0
            }
        );
        assert_eq!(fitted, Insets::default());
    }

    #[test]
    fn converts_physical_insets_to_css_pixels_at_150_percent() {
        let physical = Insets {
            top: 0,
            right: 3,
            bottom: 72,
            left: 12,
        };
        let logical = Insets {
            top: 0,
            right: 2,
            bottom: 48,
            left: 8,
        };

        assert_eq!(physical.to_logical(1.5), logical);
        assert_eq!(physical.to_logical(0.5), physical);
    }
}
