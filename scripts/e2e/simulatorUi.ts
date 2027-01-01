import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { Driver, type Page } from "./cdpDriver.ts";
import { MOCK_DEVICE } from "./deviceMockScreen.ts";
import { type MockInput, prepareDeviceRig, readMockInputs } from "./deviceRig.ts";
import { createThread, setupFixture, waitForIdle } from "./fixtures.ts";
import { startHarness, type WebMode } from "./harness.ts";
import { asRect, isRecord } from "./json.ts";
import { COMPOSER, js, networkFailuresOf } from "./scenarioKit.ts";

/**
 * Drives the Simulator tab end to end against the real server and a mock expo-device-hub:
 * setup gate, enable, find and boot, live MJPEG frames, tap and key input over the proxied
 * socket, the Tools drawer, floating and docking, and Settings → Devices SSH hosts.
 *
 *   bun scripts/e2e/simulatorUi.ts [--web vite|dist] [--screenshots-dir <dir>] [--keep-temp]
 */

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    web: { type: "string", default: "vite" },
    "screenshots-dir": { type: "string" },
    "keep-temp": { type: "boolean", default: false },
  },
});
const web: WebMode = values.web === "dist" ? "dist" : "vite";
const shotsDir =
  values["screenshots-dir"] ??
  NodeFS.mkdtempSync(NodePath.join(process.env.TMPDIR ?? "/tmp", "scuttle-simulator-e2e-"));
NodeFS.mkdirSync(shotsDir, { recursive: true });

const SCREEN = "[data-simulator-screen]";
const WORKSPACE = "[data-simulator-workspace]";
const FLOATING = "[data-floating-simulator]";
const TOOLS = 'aside[aria-label="Simulator tools"]';
const STREAMING = `${SCREEN}[data-stream-status="streaming"]`;
const DEEP_LINK = "exp://127.0.0.1:8081/--/settings";
const SSH_LABEL = "Studio Mac";

const failures: Array<string> = [];
const check = (ok: boolean, label: string, detail: unknown = "") => {
  console.log(
    `${ok ? "ok  " : "FAIL"} ${label}${ok || detail === "" ? "" : ` → ${JSON.stringify(detail)}`}`,
  );
  if (!ok) failures.push(label);
};

const shot = async (page: Page, name: string) => {
  await Bun.sleep(350);
  const path = NodePath.join(shotsDir, `${name}.png`);
  await page.screenshot(path);
  console.log(`     screenshot ${path}`);
};

const setTheme = (page: Page, theme: "obsidian" | "daylight") =>
  page.eval(`(() => {
    const root = document.documentElement;
    root.dataset.theme = ${js(theme)};
    root.dataset.appearance = ${js(theme === "daylight" ? "light" : "dark")};
  })()`);

const clickByText = async (page: Page, selector: string, text: string, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const picked = await page.pick(selector, { text, exact: true });
    if (picked !== null) {
      await page.click(picked);
      return;
    }
    await Bun.sleep(100);
  }
  throw new Error(`No ${selector} with text or label "${text}" appeared`);
};

const fill = async (page: Page, label: string, value: string) => {
  await page.click(`input[aria-label=${js(label)}]`);
  await page.type(value);
};

/** Draws the stream twice, 400ms apart, and counts how many sampled pixels changed. */
const sampleFrames = (scope: string) => `(async () => {
  const img = document.querySelector(${js(`${scope} ${SCREEN} img`)});
  if (!img || img.naturalWidth === 0) return null;
  const grab = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 78;
    canvas.height = 169;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const first = grab();
  await new Promise((resolve) => setTimeout(resolve, 400));
  const second = grab();
  let changed = 0;
  for (let i = 0; i < first.length; i++) if (first[i] !== second[i]) changed++;
  return { width: img.naturalWidth, height: img.naturalHeight, changed };
})()`;

const readSample = async (page: Page, scope: string) => {
  const sample = await page.eval(sampleFrames(scope));
  if (!isRecord(sample)) return null;
  return {
    width: Number(sample.width),
    height: Number(sample.height),
    changed: Number(sample.changed),
  };
};

const waitForInputs = async (
  dataDir: string,
  predicate: (inputs: ReadonlyArray<MockInput>) => boolean,
): Promise<ReadonlyArray<MockInput>> => {
  const deadline = Date.now() + 5_000;
  let inputs = await readMockInputs(dataDir);
  while (!predicate(inputs) && Date.now() < deadline) {
    await Bun.sleep(100);
    inputs = await readMockInputs(dataDir);
  }
  return inputs;
};

const waitForXcrun = async (calls: () => ReadonlyArray<string>, line: string) => {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    if (calls().includes(line)) return true;
    await Bun.sleep(100);
  }
  return false;
};

const rig = prepareDeviceRig();
const h = await startHarness({
  web,
  home: "isolated",
  startupProbes: false,
  keepTemp: values["keep-temp"],
  log: (line) => console.error(line),
  env: rig.env,
});
const driver = Driver.launch(h);
let current: Page | null = null;

try {
  rig.seedHub(h.dataDir);
  const fx = await setupFixture(h);
  const threadId = await createThread(h, fx, "Check the app on the simulator");
  await waitForIdle(h, threadId);
  const base = h.webUrl ?? h.serverUrl;
  const page = await driver.newPage(1440, 900);
  current = page;
  await page.goto(`${base}/threads/${threadId}`);
  await page.waitForSelector(COMPOSER, 30_000);
  page.clearDiagnostics();

  await page.click('button[aria-label="Show workspace"]');
  await page.waitForSelector('button[aria-label="Simulator"]', 5_000);
  await Bun.sleep(600);
  await page.click('button[aria-label="Simulator"]');
  await page.waitForSelector('button[aria-label="Simulator"][aria-pressed="true"]', 5_000);
  await page.waitFor(`document.body.innerText.includes("Run simulators beside the chat")`, 10_000);
  const settingsBefore = await h.apiOk("GET", "/api/devices/state");
  check(
    JSON.stringify(settingsBefore).includes('"enabled":false'),
    "Opening the tab leaves simulators off and starts no hub",
  );
  check(
    !NodeFS.existsSync(NodePath.join(h.dataDir, "device", "hub.json")),
    "No hub runs before Enable",
  );
  await shot(page, "01-simulator-setup-obsidian");
  await setTheme(page, "daylight");
  await shot(page, "01-simulator-setup-daylight");
  await setTheme(page, "obsidian");

  await clickByText(page, "button", "Enable Simulators");
  await clickByText(page, "button", "Find devices", 15_000);
  await clickByText(page, "button", `Boot ${MOCK_DEVICE.name}`, 30_000);
  await page.waitForSelector(STREAMING, 30_000);
  await page.waitFor(`document.querySelector(${js(`${SCREEN} img`)})?.naturalWidth > 0`, 10_000);
  const frames = await readSample(page, WORKSPACE);
  check(
    frames !== null && frames.width === 390 && frames.height === 844,
    "MJPEG frames arrive at 390×844",
    frames,
  );
  check((frames?.changed ?? 0) > 50, "Live frames keep changing in the docked tab", frames);
  check(
    (await page.eval(`document.querySelector(${js(SCREEN)}).dataset.transport`)) === "mjpeg",
    "The stream used the MJPEG transport the hub advertised",
  );

  const screen = asRect(await page.rect(SCREEN), "screen");
  const tap = { x: screen.x + screen.width * 0.3, y: screen.y + screen.height * 0.4 };
  await page.mouse(tap.x, tap.y);
  const touches = await waitForInputs(h.dataDir, (all) =>
    all.some((entry) => entry.tag === 0x03 && entry.payload.type === "end"),
  );
  const begin = touches.find((entry) => entry.tag === 0x03 && entry.payload.type === "begin");
  const bx = Number(begin?.payload.x);
  const by = Number(begin?.payload.y);
  check(
    Math.abs(bx - 0.3) < 0.01 && Math.abs(by - 0.4) < 0.01,
    "A tap reaches the hub at the same normalized point",
    begin?.payload,
  );
  check(
    touches.some((entry) => entry.tag === 0x03 && entry.payload.type === "end"),
    "The tap ends with a touch end",
  );

  await page.press("h");
  await page.press("i");
  const keys = await waitForInputs(
    h.dataDir,
    (all) => all.filter((entry) => entry.tag === 0x06).length >= 4,
  );
  const strokes = keys
    .filter((entry) => entry.tag === 0x06)
    .map((entry) => `${String(entry.payload.type)}:${Number(entry.payload.usage).toString(16)}`);
  check(
    JSON.stringify(strokes) === JSON.stringify(["down:b", "up:b", "down:c", "up:c"]),
    "Keys reach the hub as HID usages h=0x0b and i=0x0c",
    strokes,
  );
  await page.click('button[aria-label="Home"]');
  const buttons = await waitForInputs(h.dataDir, (all) => all.some((entry) => entry.tag === 0x04));
  check(
    buttons.some((entry) => entry.tag === 0x04 && entry.payload.button === "home"),
    "The Home button reaches the hub",
  );

  await Bun.sleep(900);
  await shot(page, "02-simulator-docked-live-obsidian");
  await setTheme(page, "daylight");
  await shot(page, "02-simulator-docked-live-daylight");
  await setTheme(page, "obsidian");

  await page.click('button[aria-label="Tools"]');
  await page.waitForSelector(TOOLS, 5_000);
  await page.waitFor(
    `!document.querySelector(${js(`${TOOLS} [role="radio"]`)})?.hasAttribute("data-disabled")`,
    10_000,
  );
  await clickByText(page, `${TOOLS} [role="radio"]`, "Dark");
  const udid = MOCK_DEVICE.id;
  check(
    await waitForXcrun(rig.xcrunCalls, `simctl ui ${udid} appearance dark`),
    "Dark runs simctl ui appearance dark",
  );
  await page.waitFor(
    `document.querySelector(${js(TOOLS)}).innerText.includes("Appearance set to Dark.")`,
    5_000,
  );
  await fill(page, "Deep link URL", DEEP_LINK);
  await clickByText(page, `${TOOLS} button`, "Open link");
  check(
    await waitForXcrun(rig.xcrunCalls, `simctl openurl ${udid} ${DEEP_LINK}`),
    "Open link runs simctl openurl",
  );
  await page.click(`${TOOLS} [role="switch"][aria-label="AX Overlay"]`);
  const axCount = await page.waitFor(
    `document.querySelectorAll("[data-ax-element]").length`,
    8_000,
  );
  check(Number(axCount) >= 20, "The AX overlay outlines the hub's accessibility elements", axCount);
  await page.hover(`[data-ax-element]`);
  await Bun.sleep(1_200);
  await shot(page, "03-simulator-tools-drawer-obsidian");
  await page.click(`${TOOLS} [role="switch"][aria-label="AX Overlay"]`);
  await page.click(`${TOOLS} button[aria-label="Close tools"]`);

  await page.click('button[aria-label="Float over chat"]');
  await page.waitForSelector(`${FLOATING} ${STREAMING}`, 15_000);
  const before = asRect(await page.rect(FLOATING), "floating");
  await page.drag({ x: before.x + 60, y: before.y + 18 }, { x: before.x - 20, y: before.y + 58 });
  const after = asRect(await page.rect(FLOATING), "floating");
  check(
    Math.round(before.x - after.x) === 80 && Math.round(after.y - before.y) === 40,
    "Dragging the header moves the floating window",
    { before, after },
  );
  const floatingFrames = await readSample(page, FLOATING);
  check((floatingFrames?.changed ?? 0) > 50, "Frames keep arriving while floating", floatingFrames);
  check(
    String(await page.text(WORKSPACE)).includes("is floating over the chat"),
    "The tab shows a placeholder while the simulator floats",
  );
  await shot(page, "04-simulator-floating-obsidian");
  await clickByText(page, `${FLOATING} button`, "Dock to panel");
  await page.waitForGone(FLOATING, 5_000);
  await page.waitForSelector(`${WORKSPACE} ${STREAMING}`, 15_000);
  check(true, "Dock to panel returns the stream to the tab");

  await page.goto(`${base}/settings/devices`);
  await page.waitFor(`document.body.innerText.includes("Use Simulators & Emulators")`, 15_000);
  await clickByText(page, "button", "Add machine over SSH");
  await fill(page, "Name", SSH_LABEL);
  await fill(page, "SSH target", "e2e@mac-studio.invalid");
  await clickByText(page, 'form[aria-label="Add machine over SSH"] button', "Test connection");
  const tested = await page.waitFor(
    `document.querySelector('form[aria-label="Add machine over SSH"] [role="status"]')?.innerText`,
    30_000,
  );
  check(String(tested).length > 0, "Test connection reports the SSH result", tested);
  await clickByText(page, "button", "Add machine");
  await page.waitForSelector("[data-ssh-host]", 10_000);
  check(true, "The SSH host appears in the list");
  await clickByText(page, "[data-ssh-host] button", "Test connection");
  const rowResult = await page.waitFor(
    `document.querySelector('[data-ssh-host] [role="status"]')?.innerText`,
    30_000,
  );
  check(String(rowResult).length > 0, "A saved host can be tested again", rowResult);
  await shot(page, "05-settings-devices-obsidian");
  await setTheme(page, "daylight");
  await shot(page, "05-settings-devices-daylight");
  await setTheme(page, "obsidian");
  await page.click(`button[aria-label=${js(`Remove ${SSH_LABEL}`)}]`);
  await page.waitForGone("[data-ssh-host]", 10_000);
  check(true, "Remove deletes the SSH host");

  const errors = page.consoleErrors();
  check(errors.length === 0, "No console errors", errors);
  const failed = networkFailuresOf(page);
  check(failed.length === 0, "No failed requests", failed);
} catch (cause) {
  failures.push(cause instanceof Error ? cause.message : String(cause));
  console.error(cause);
  if (current !== null) {
    await current.screenshot(NodePath.join(shotsDir, "failure.png")).catch(() => undefined);
    console.error("console:", current.consoleErrors(), "network:", networkFailuresOf(current));
  }
} finally {
  await driver.close();
  await h.stop();
  rig.dispose();
}

console.log(`\nScreenshots: ${shotsDir}`);
if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("All simulator checks passed.");
