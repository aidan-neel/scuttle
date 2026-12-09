import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { findCssViolations, findViolations, maskRust } from "../check-tauri-safety.ts";

const rules = (source: string, path = "commands.rs") =>
  findViolations([{ path, source }]).map((violation) => [violation.rule, violation.line]);

describe("maskRust", () => {
  it("blanks comments and literal contents while keeping offsets and lines", () => {
    const source = [
      'let a = "set_zoom(\\"x\\")"; // open_in_browser(',
      '/* fs:: /* nested */ still */ let b = r#"log.error("#;',
      "let c = '{'; fn f<'a>(x: &'a str) {}",
    ].join("\n");
    const masked = maskRust(source);

    expect(masked).toHaveLength(source.length);
    expect(masked.split("\n")).toHaveLength(3);
    expect(masked).not.toMatch(/set_zoom|open_in_browser|fs::|log\.error|'\{'/);
    expect(masked).toContain("fn f<'a>(x: &'a str) {}");
  });

  it("keeps every real Tauri source the same length", () => {
    const dir = NodePath.join(import.meta.dirname, "../../apps/desktop/src-tauri/src");
    for (const name of NodeFS.readdirSync(dir).filter((file) => file.endsWith(".rs"))) {
      const source = NodeFS.readFileSync(NodePath.join(dir, name), "utf8");

      expect(maskRust(source)).toHaveLength(source.length);
    }
  });
});

describe("sync tauri commands", () => {
  it("flags each main-thread hazard in a sync command, on the fn line", () => {
    const source = `
#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> Reply<()> {
    window::open_in_browser(&app, &url)
}

#[tauri::command]
pub fn set_zoom(window: WebviewWindow, shell: State<'_, Shell>, step: ZoomStep) -> Reply<f64> {
    shell.zoom.step(&window, step).map_err(failed)
}

#[tauri::command]
pub fn set_voice_hud_state(app: AppHandle, shell: State<'_, Shell>, state: HudState) {
    shell.voice.set_hud(&app, &state);
}

#[tauri::command]
pub fn report_renderer_error(shell: State<'_, Shell>, report: Value) {
    shell.log.error("renderer-error", &report);
}

#[tauri::command(rename_all = "snake_case")]
fn write_it(path: String) -> Reply<()> {
    std::fs::write(path, b"{").map_err(failed)
}

#[tauri::command]
pub fn start_window_drag(window: Window) -> Reply<()> {
    window.start_dragging().map_err(failed)
}
`;

    expect(rules(source)).toEqual([
      ["sync-command", 3],
      ["sync-command", 8],
      ["sync-command", 13],
      ["sync-command", 18],
      ["sync-command", 23],
      ["sync-command", 28],
    ]);
  });

  it("allows async commands and sync commands without hazards", () => {
    const source = `
#[tauri::command]
pub async fn open_external(app: AppHandle, url: String) -> Reply<()> {
    let opened = tauri::async_runtime::spawn_blocking(move || window::open_in_browser(&app, &url));
    opened.await.map_err(failed)?
}

#[tauri::command]
pub async fn set_zoom(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    step: ZoomStep,
) -> Reply<f64> {
    shell.zoom.step(&window, step).map_err(failed)
}

#[tauri::command]
pub fn get_boot_state(shell: State<'_, Shell>) -> Value {
    json!({ "note": "set_zoom( fs:: log.error(" })
}

// #[tauri::command]
// pub fn dead(app: AppHandle) { open_in_browser(&app, "x") }
`;

    expect(rules(source)).toEqual([]);
  });
});

describe("webview builder callbacks", () => {
  it("flags inline browser opens and unguarded page-load zoom", () => {
    const source = `
fn create_main(app: &AppHandle) {
    WebviewWindowBuilder::new(app, MAIN_LABEL, url)
        .on_page_load(|webview, _payload| {
            let _ = webview.set_zoom(DEFAULT_ZOOM);
        })
        .on_navigation(move |url| {
            let _ = open_in_browser(&nav_app, url.as_str());
            false
        })
        .on_new_window(move |url, _features| {
            let _ = popup_app.opener().open_url(url.as_str(), None::<&str>);
            NewWindowResponse::Deny
        });
}
`;

    expect(rules(source, "window.rs")).toEqual([
      ["navigation-open", 8],
      ["navigation-open", 12],
      ["page-load-zoom", 4],
    ]);
  });

  it("allows detached opens and zoom applied only on Finished", () => {
    const source = `
fn create_main(app: &AppHandle) {
    WebviewWindowBuilder::new(app, MAIN_LABEL, url)
        .on_page_load(|webview, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            let _ = webview.set_zoom(DEFAULT_ZOOM);
        })
        .on_navigation(move |url| {
            open_in_browser_detached(&nav_app, url);
            false
        })
        .on_new_window(move |url, _features| {
            let app = popup_app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let _ = open_in_browser(&app, url.as_str());
            });
            NewWindowResponse::Deny
        });
}
`;

    expect(rules(source, "window.rs")).toEqual([]);
  });
});

describe("css app-region", () => {
  it("flags -webkit-app-region and app-region declarations while ignoring comments", () => {
    const source = `
/* -webkit-app-region: drag; */
.desktop-drag {
  -webkit-app-region: drag;
  app-region: drag;
  user-select: none;
}
`;

    const found = findCssViolations([{ path: "index.css", source }]).map((v) => [v.rule, v.line]);
    expect(found).toEqual([
      ["css-app-region", 4],
      ["css-app-region", 5],
    ]);
  });

  it("allows clean desktop-drag rules without app-region", () => {
    const source = `.desktop-drag { user-select: none; }`;
    expect(findCssViolations([{ path: "index.css", source }])).toEqual([]);
  });
});
