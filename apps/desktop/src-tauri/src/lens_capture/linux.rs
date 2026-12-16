use std::process::Command;

use serde_json::Value;

use super::{Display, Foreground, Frame, Scratch, monitor};

fn focused(node: &Value) -> Option<&Value> {
    if node["focused"] == true {
        return Some(node);
    }

    ["nodes", "floating_nodes"]
        .iter()
        .filter_map(|key| node[key].as_array())
        .flatten()
        .find_map(focused)
}

#[derive(serde::Deserialize)]
struct HyprWindow {
    class: String,
    title: String,
    pid: u32,
    at: [i32; 2],
    size: [u32; 2],
}

fn wayland_window(scratch: &Scratch) -> Option<Foreground> {
    if let Some(json) = scratch.run(Command::new("hyprctl").args(["activewindow", "-j"]))
        && let Ok(node) = serde_json::from_str::<HyprWindow>(&json)
    {
        let [x, y] = node.at;
        let [width, height] = node.size;

        return Some(Foreground {
            app_name: node.class,
            window_title: node.title,
            pid: node.pid,
            bounds: Frame {
                x,
                y,
                width,
                height,
            },
        });
    }

    let json = scratch.run(Command::new("swaymsg").args(["-t", "get_tree"]))?;
    let tree: Value = serde_json::from_str(&json).ok()?;
    let node = focused(&tree)?;
    let class = node["app_id"]
        .as_str()
        .or_else(|| node["window_properties"]["class"].as_str());

    let title = node["name"].as_str().unwrap_or_default();

    Some(Foreground {
        app_name: class.unwrap_or_default().into(),
        window_title: title.into(),
        pid: serde_json::from_value(node["pid"].clone()).unwrap_or_default(),
        bounds: serde_json::from_value(node["rect"].clone()).ok()?,
    })
}

fn x11_id(scratch: &Scratch) -> Option<String> {
    let id = scratch
        .run(Command::new("xdotool").arg("getactivewindow"))
        .and_then(|id| id.parse::<u32>().ok())
        .or_else(|| {
            let output =
                scratch.run(Command::new("xprop").args(["-root", "_NET_ACTIVE_WINDOW"]))?;
            let hex = output.split_whitespace().last()?.strip_prefix("0x")?;
            u32::from_str_radix(hex, 16).ok()
        })?;

    (id != 0).then(|| id.to_string())
}

fn x11_window(scratch: &Scratch, id: &str) -> Foreground {
    let props = scratch
        .run(Command::new("xprop").args([
            "-id",
            id,
            "_NET_WM_PID",
            "WM_CLASS",
            "_NET_WM_NAME",
            "WM_NAME",
        ]))
        .unwrap_or_default();
    let property = |name: &str| {
        props
            .lines()
            .find(|line| line.starts_with(name))
            .and_then(|line| line.split_once(" = "))
            .map(|(_, value)| value.trim_matches('"'))
    };
    let title = property("_NET_WM_NAME")
        .or_else(|| property("WM_NAME"))
        .unwrap_or_default();
    let class = property("WM_CLASS").unwrap_or_default();
    let app_name = class.rsplit_once("\", \"").map_or(class, |(_, name)| name);
    let geometry = scratch
        .run(
            Command::new("xwininfo")
                .env("LC_ALL", "C")
                .args(["-id", id]),
        )
        .unwrap_or_default();
    let field = |name: &str| {
        geometry
            .lines()
            .find_map(|line| line.trim().strip_prefix(name))
            .map(str::trim)
            .unwrap_or_default()
    };

    Foreground {
        app_name: app_name.into(),
        window_title: title.into(),
        pid: property("_NET_WM_PID")
            .and_then(|pid| pid.parse().ok())
            .unwrap_or_default(),
        bounds: Frame {
            x: field("Absolute upper-left X:").parse().unwrap_or_default(),
            y: field("Absolute upper-left Y:").parse().unwrap_or_default(),
            width: field("Width:").parse().unwrap_or_default(),
            height: field("Height:").parse().unwrap_or_default(),
        },
    }
}

fn region(area: Frame) -> String {
    format!("{},{} {}x{}", area.x, area.y, area.width, area.height)
}

pub(super) fn platform_capture(
    scratch: &Scratch,
    screens: &[Display],
    wayland: bool,
) -> Result<(Foreground, bool), String> {
    let shoot = |tool: &str, args: &[&str]| {
        let path = scratch.png();
        let _ = std::fs::remove_file(&path);
        scratch
            .run(Command::new(tool).args(args).arg(&path))
            .is_some()
            && path.metadata().is_ok_and(|meta| meta.len() >= 24)
    };

    let mut window = Foreground::default();
    if wayland {
        if let Some(active) = wayland_window(scratch) {
            window = active;
            if shoot("grim", &["-g", &region(window.bounds)]) {
                return Ok((window, true));
            }
        }
    } else if let Some(id) = x11_id(scratch) {
        window = x11_window(scratch, &id);
        if shoot("maim", &["-i", &id]) || shoot("import", &["-window", &id]) {
            return Ok((window, false));
        }
    }

    if shoot("gnome-screenshot", &["-w", "-f"])
        || (wayland && shoot("spectacle", &["-a", "-b", "-n", "-o"]))
        || (!wayland && shoot("scrot", &["-u"]))
    {
        return Ok((window, wayland));
    }

    let display = monitor(screens, window.bounds, wayland)?;
    let area = display.bounds;
    let geometry = format!("{}x{}{:+}{:+}", area.width, area.height, area.x, area.y);
    let captured = if wayland {
        let pos = tauri::PhysicalPosition::new(area.x, area.y).to_logical(display.scale);
        let size = tauri::PhysicalSize::new(area.width, area.height).to_logical(display.scale);
        let logical = Frame {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };

        shoot("grim", &["-g", &region(logical)]) || (screens.len() == 1 && shoot("grim", &[]))
    } else {
        shoot("maim", &["-g", &geometry])
            || shoot("import", &["-window", "root", "-crop", &geometry])
    };

    if !captured {
        return Err("Lens could not capture the screen. Install grim, gnome-screenshot or Spectacle on Wayland, or xdotool, xprop, xwininfo and maim, ImageMagick or scrot on X11.".into());
    }

    window.bounds = area;

    Ok((window, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_focused_floating_sway_window() {
        let tree =
            serde_json::json!({"nodes": [{"floating_nodes": [{"focused": true, "pid": 73}]}]});
        assert_eq!(
            focused(&tree).and_then(|node| node["pid"].as_u64()),
            Some(73)
        );
        assert!(focused(&Value::Null).is_none());
    }
}
