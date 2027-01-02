import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CaptainFacet, UpdateCaptainRequest } from "@scuttle/contracts";
import { DriveRevisionId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import type { CaptainSettingsModalProps } from "../src/components/captains/settings/index.ts";
import * as driveModel from "../src/components/captains/settings/driveModel.ts";
import { resetRenderModeCache } from "../src/lib/renderMode.ts";
import "./support/happyDomAnimationCancel.ts";

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const noop = () => undefined;
const done = async () => undefined;
const offline = () => Promise.reject(new Error("offline"));

let isoLayoutEffect: Record<string, unknown>;
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let settings: typeof import("../src/components/captains/settings/index.ts");
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  settings = await import("../src/components/captains/settings/index.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

const render = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  await settle();
};

const query = (selector: string) => document.querySelector<HTMLElement>(selector);

const find = (selector: string): HTMLElement => {
  const element = query(selector);
  if (element === null) throw new Error(`Expected ${selector} to be rendered`);
  return element;
};

const exists = (selector: string) => query(selector) !== null;

const findButton = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button, [role="radio"]')].find(
    (button) => button.getAttribute("aria-label") === name || button.textContent === name,
  );

const clickOn = async (element: HTMLElement | undefined) => {
  if (element === undefined) throw new Error("Expected something to click");
  await act(async () => element.click());
  await settle();
};
const click = (name: string) => clickOn(findButton(name));

const press = async (element: HTMLElement, key: string) => {
  await act(async () =>
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
  );
  await settle();
};

const type = async (selector: string, value: string) => {
  const field = find(selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const AT = "2026-12-30T09:00:00.000Z";
const CREW = "CREW.md";
const EDITOR = 'textarea[aria-label^="Edit "]';

const unset = { description: null, alias: null, checkInIntervalMinutes: null, legacyAgentId: null };
const captain: CaptainFacet = {
  ...unset,
  status: null,
  name: "Rook",
  avatar: { kind: "preset", shape: "orb", color: "orange" },
  visibility: "private",
  drivePath: "~/.scuttle/drive/captains/rook",
  limits: { maxBudgetUsd: 40, maxTurns: 200, maxConcurrentCrew: 4, allowedModels: [] },
  defaultModelStack: {},
  pinned: false,
};

const files = ["skills/review.md", "pages/replay-rules.md", "NOTES.md", CREW, "AGENTS.md"];
const entries = [
  ...["skills", "pages"].map((path) => ({ path, kind: "dir" as const })),
  ...files.map((path) => ({ path, kind: "file" as const })),
].map((entry) => ({ ...entry, sizeBytes: 1, updatedAt: AT }));

const LATEST = DriveRevisionId.make("c81e4f0aaaa");
const OLDER = DriveRevisionId.make("7ad2093bbbb");
const revision = { timestamp: AT, changedPaths: [CREW] };

const MARKDOWN =
  "# Working with the crew\n\nRead `src`.\n\n## Who does what\n\n- **Codex** reviews";

const drive = () => ({
  entries,
  path: CREW,
  revisions: [
    { ...revision, id: LATEST, message: "Cap pull requests", author: "captain" as const },
    { ...revision, id: OLDER, message: "First version", author: "you" as const },
  ],
  readers: ["claude", "codex"] as const,
  onPathChange: mock((_path: string) => undefined),
  onSave: mock(async (_path: string, _content: string) => undefined),
  onAdd: mock(async (_path: string) => undefined),
  onRestore: mock(async (_id: DriveRevisionId, _path: string) => undefined),
  onPreview: mock(async (_id: DriveRevisionId, _path: string) => "# The old rules"),
});

const stored = { scope: "captain", scopeId: "rook", path: CREW, updatedAt: AT } as const;
const driveFile = (content: string) => ({ ...stored, content, revisionId: LATEST });

function Modal({
  data = drive(),
  ...props
}: Partial<CaptainSettingsModalProps> & { readonly data?: ReturnType<typeof drive> }) {
  const [content, setContent] = useState(MARKDOWN);
  return (
    <settings.CaptainSettingsModal
      open
      onOpenChange={noop}
      captain={captain}
      models={[]}
      onUpdate={done}
      drive={{
        kind: "ready",
        value: {
          ...data,
          file: driveFile(content),
          onSave: async (path, next) => {
            await data.onSave(path, next);
            setContent(next);
          },
        },
      }}
      automations={{ items: [], onToggle: noop, onAdd: noop }}
      skills={{ skills: [], servers: [], onToggleSkill: noop, onToggleServer: noop }}
      issues={{ items: [], onOpen: noop, onAdd: noop }}
      danger={{ onDemote: noop, onArchive: noop }}
      {...props}
    />
  );
}

const currentPane = () =>
  query('nav[aria-label="Settings"] [aria-current="page"]')?.textContent ?? "";

const renderDrive = async (data = drive(), draft?: string) => {
  await render(<Modal data={data} />);
  await click("Drive");
  if (draft === undefined) return;
  await click("Edit");
  await type(EDITOR, draft);
};

describe("CaptainSettingsModal", () => {
  test("opens each pane under the same face", async () => {
    await render(<Modal />);
    const nav = find('nav[aria-label="Settings"]');
    const names = [...nav.querySelectorAll("button")].map(({ textContent }) => textContent ?? "");
    expect(names.join()).toBe("General,Models,Automations,Skills,Drive,Issues");
    for (const name of names) {
      await click(name);
      expect(currentPane()).toBe(name);
      expect(exists(`section[aria-label="${name}"]`)).toBe(true);
      expect(exists('input[aria-label="Name"]')).toBe(true);
    }
  });

  test("closes on Escape", async () => {
    const onOpenChange = mock((_open: boolean) => undefined);
    await render(<Modal onOpenChange={onOpenChange} />);
    await press(find('[role="dialog"]'), "Escape");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test("asks before an unsaved Drive edit is lost", async () => {
    await renderDrive(drive(), "# Changed");
    await click("Models");
    expect(currentPane()).toBe("Drive");
    await click("Discard");
    expect(currentPane()).toBe("Models");
  });

  test("saves edits from every tab in one change, then closes", async () => {
    const onUpdate = mock(async (_patch: UpdateCaptainRequest) => undefined);
    const onOpenChange = mock((_open: boolean) => undefined);
    await render(<Modal onUpdate={onUpdate} onOpenChange={onOpenChange} />);
    expect(findButton("Save")?.disabled).toBe(true);
    await type('input[aria-label="Name"]', " Scout ");
    await type('input[aria-label="Budget in US dollars"]', "");
    await click("Issues");
    await click("Teal");
    expect(onUpdate).not.toHaveBeenCalled();
    await click("Save");
    expect(onUpdate.mock.calls).toEqual([
      [
        {
          name: "Scout",
          avatar: { kind: "preset", shape: "orb", color: "teal" },
          limits: { ...captain.limits, maxBudgetUsd: null },
        },
      ],
    ]);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 700)));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test("keeps the edit when saving fails", async () => {
    await render(<Modal onUpdate={offline} />);
    await type('input[aria-label="Turns"]', "50");
    await click("Save");
    expect(find('[role="alert"]').textContent).toBe("Couldn't save");
    expect(find('input[aria-label="Turns"]')).toHaveProperty("value", "50");
    expect(findButton("Save")?.disabled).toBe(false);
  });

  test("asks before unsaved settings are lost", async () => {
    const onOpenChange = mock((_open: boolean) => undefined);
    await render(<Modal onOpenChange={onOpenChange} />);
    await type('input[aria-label="Alias"]', "@scout");
    await click("Close");
    expect(onOpenChange).not.toHaveBeenCalled();
    await click("Discard");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("DrivePane", () => {
  test("renders Markdown with serif headings", async () => {
    await renderDrive();
    expect(find("article h1").className).toContain("type-serif-h1");
    expect(find("article h2").className).toContain("type-serif-h2");
    expect(find("article strong").textContent).toBe("Codex");
    expect(find("article code").textContent).toBe("src");
  });

  test("keeps raw HTML as text and drops unsafe links", async () => {
    const content =
      '<img src="x" onerror="boom()">\n\n[bad](javascript:boom()) [ok](https://a.dev)';
    const pane = { ...drive(), captain, file: driveFile(content) };
    await render(<settings.DrivePane {...pane} renderHeader={(tools) => tools} />);
    expect(exists("article img")).toBe(false);
    const links = [...document.querySelectorAll("article a")];
    expect(links.map(({ textContent }) => textContent)).toEqual(["ok"]);
  });

  test("edits and saves the open file", async () => {
    const data = drive();
    await renderDrive(data, MARKDOWN);
    expect(findButton("Save")?.disabled).toBe(true);
    await type(EDITOR, "# New rules");
    await click("Save");
    expect(data.onSave).toHaveBeenCalledWith(CREW, "# New rules");
    expect(exists(EDITOR)).toBe(false);
    expect(find("article h1").textContent).toBe("New rules");
  });

  test("keeps the draft when saving fails", async () => {
    const data = drive();
    data.onSave.mockImplementation(offline);
    await renderDrive(data, "# New rules");
    await click("Save");
    expect(find('[role="alert"]').textContent).toBe("Couldn't save");
    expect(find(EDITOR)).toHaveProperty("value", "# New rules");
  });

  test("previews an older revision and restores it", async () => {
    const data = drive();
    await renderDrive(data);
    expect(findButton("Restore") === undefined).toBe(true);
    await clickOn(find('[aria-label^="First version"]'));
    expect(data.onPreview).toHaveBeenCalledWith(OLDER, CREW);
    expect(find("article h1").textContent).toBe("The old rules");
    await click("Restore");
    expect(data.onRestore).toHaveBeenCalledWith(OLDER, CREW);
    expect(findButton("Restore") === undefined).toBe(true);
  });

  test("orders the tree, counts closed folders and opens them for a search", () => {
    const closed = new Set(["skills"]);
    const rows = driveModel.driveRows(entries, closed, "");
    expect(rows.map(({ path }) => path).join()).toBe(
      "AGENTS.md,CREW.md,NOTES.md,pages,pages/replay-rules.md,skills",
    );
    expect(rows.at(-1)?.fileCount).toBe(1);
    const found = driveModel.driveRows(entries, closed, "review");
    expect(found.map(({ path }) => path)).toEqual(["skills", "skills/review.md"]);
  });

  test("accepts only new file names inside the Drive", () => {
    expect(driveModel.newDrivePath("pages/plan", entries)).toBe("pages/plan.md");
    for (const bad of ["", "/etc/hosts", "../up", "a//b", ".git/config", "crew.md"]) {
      expect(driveModel.newDrivePath(bad, entries)).toBeNull();
    }
  });

  test("shortens revision times", () => {
    const now = new Date(2027, 0, 1, 12).getTime();
    const at = (day: number) => new Date(2027, 0, day, 11).toISOString();
    expect(driveModel.formatRevisionTime(at(0), now)).toBe("Yesterday");
    expect(driveModel.formatRevisionTime(at(-2), now)).toBe("Tue");
    expect(driveModel.formatRevisionTime(at(-19), now)).toBe("12 Dec");
  });
});
