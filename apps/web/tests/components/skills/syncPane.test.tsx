import { beforeEach, describe, expect, test } from "bun:test";
import type { SkillsHubStatus } from "@scuttle/contracts";
import { act } from "react";
import { SyncPane } from "../../../src/components/skills/sync/SyncPane.tsx";
import { makeHarness, makeHubStatus } from "../../support/agentStackFixtures.ts";
import {
  buttonByText,
  renderComponent,
  switchNamed,
  useCloudSettingsHarness,
  waitForGone,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const SYNC_SWITCH = "Sync instructions to harnesses";

const CONFLICTED = makeHarness("claude", "Claude Code", {
  standards: {
    kind: "conflict",
    path: "/home/me/.claude/CLAUDE.md",
    hasAstackBlock: true,
    detail: "The astack block markers are incomplete or repeated.",
  },
});
const MUSE = makeHarness("muse", "Muse Code");
const CURSOR = makeHarness("cursor", "Cursor", { standards: { kind: "unsupported" } });
const DEVIN = makeHarness("devin", "Devin", { status: "not-installed" });

let toggles: Array<boolean> = [];
let prompts: Array<string> = [];

const renderSync = (overrides: Partial<SkillsHubStatus> = {}) => {
  const status = makeHubStatus({ harnesses: [CONFLICTED, MUSE, CURSOR, DEVIN], ...overrides });
  return renderComponent(
    () => (
      <SyncPane
        status={status}
        harnesses={status.harnesses}
        skillCount={3}
        busy={false}
        actionError={null}
        lastSyncSummary={null}
        onUpdateConfig={async () => true}
        onReplaceLocalEdits={async () => null}
        onStandardsSyncChange={async (enabled) => {
          toggles.push(enabled);
          return true;
        }}
        onAskAgent={(prompt) => prompts.push(prompt)}
      />
    ),
    "This machine",
  );
};

const clickSwitch = (host: HTMLElement) =>
  act(async () =>
    switchNamed(host, SYNC_SWITCH)?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );

const click = (root: HTMLElement, text: string) =>
  act(async () => {
    const button = buttonByText(root, text);
    if (button === undefined) throw new Error(`No "${text}" button.`);
    button.click();
  });

describe("sync pane", () => {
  beforeEach(() => {
    toggles = [];
    prompts = [];
  });

  test("reports skills and instructions separately for each harness", async () => {
    const host = await renderSync();

    expect(buttonByText(host, "Claude Code")?.textContent).toContain(
      "Skills: Up to dateInstructions: Conflict",
    );
    expect(buttonByText(host, "Muse Code")?.textContent).toContain("Instructions: Off");
    expect(buttonByText(host, "Cursor")?.textContent).toContain("Instructions: Not supported");
    expect(buttonByText(host, "Devin")).toBeUndefined();
    expect(host.textContent).toContain("Not installed");
  });

  test("opens a conflict to show its file, its reason and a way to resolve it", async () => {
    const host = await renderSync();
    const row = buttonByText(host, "Claude Code");
    expect(row?.getAttribute("aria-expanded")).toBe("false");

    await click(host, "Claude Code");

    expect(row?.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("/home/me/.claude/CLAUDE.md");
    expect(host.textContent).toContain("Shared with an astack block");
    expect(host.textContent).toContain("The astack block markers are incomplete or repeated.");
    await click(host, "Ask agent to resolve");
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("/home/me/.claude/CLAUDE.md");
  });

  test("names the files it will write and waits for a yes before syncing instructions", async () => {
    const host = await renderSync();

    await clickSwitch(host);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
    expect(toggles).toEqual([]);
    expect([...(dialog?.querySelectorAll("li") ?? [])].map((file) => file.textContent)).toEqual([
      "/home/me/.claude/CLAUDE.md",
      "/home/me/.muse/RULES.md",
    ]);
    await click(document.body, "Turn on");
    await waitForGone('[role="dialog"], [role="alertdialog"]');
    expect(toggles).toEqual([true]);
  });

  test("leaves syncing off when the question is cancelled", async () => {
    const host = await renderSync();

    await clickSwitch(host);
    await click(document.body, "Cancel");

    await waitForGone('[role="dialog"], [role="alertdialog"]');
    expect(toggles).toEqual([]);
  });

  test("turns syncing off right away", async () => {
    const host = await renderSync({ standardsSync: true });

    await clickSwitch(host);

    expect(toggles).toEqual([false]);
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
  });

  test("shows what the last sync could not do", async () => {
    const host = await renderSync({ lastError: "Could not write /home/me/.codex/AGENTS.md." });

    expect(host.textContent).toContain("Could not write /home/me/.codex/AGENTS.md.");
  });
});
