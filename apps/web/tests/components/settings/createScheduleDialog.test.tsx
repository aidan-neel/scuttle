import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type DialogModule = typeof import("../../../src/components/settings/CreateScheduleDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const state: WorkspaceState = { ...createInitialWorkspaceState(), loading: false };

let originals: { workspace: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let dialog: DialogModule;
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  dialog = await import("../../../src/components/settings/CreateScheduleDialog.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

const openDialog = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  const { CreateScheduleDialog } = dialog;
  await act(async () =>
    root?.render(
      <CreateScheduleDialog
        open
        task={null}
        onOpenChange={() => undefined}
        onSaved={() => undefined}
      />,
    ),
  );
  await settle();
};

const field = (label: string) => {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[aria-label="${label}"]`,
  );
  if (element === null) throw new Error(`The ${label} field is not on screen.`);

  return element;
};

const segment = (label: string) => {
  const element = [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (candidate) => candidate.textContent === label,
  );
  if (element === undefined) throw new Error(`The ${label} option is not on screen.`);

  return element;
};

const type = (element: HTMLInputElement | HTMLTextAreaElement, text: string) =>
  act(async () => {
    const prototype = Object.getPrototypeOf(element);
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

const submitFromCreateButton = async () => {
  const button = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === "Create schedule",
  );
  if (button === undefined) throw new Error("The Create schedule button is not on screen.");
  button.focus();
  await act(async () => button.click());
  await settle();

  return button;
};

describe("CreateScheduleDialog", () => {
  test.each(["Name", "Prompt", "Cron expression"])(
    "turns off autocomplete, autocorrect, autocapitalize, and spellcheck on %s",
    async (label) => {
      await openDialog();
      const element = field(label);

      expect(element.getAttribute("autocomplete")).toBe("off");
      expect(element.getAttribute("autocorrect")).toBe("off");
      expect(element.getAttribute("autocapitalize")).toBe("off");
      expect(element.getAttribute("spellcheck")).toBe("false");
    },
  );

  test("moves focus to Name when a save is blocked by an empty name", async () => {
    await openDialog();
    await type(field("Prompt"), "Check dependencies");

    await submitFromCreateButton();

    expect(document.body.textContent).toContain("Give the schedule a name.");
    expect(document.activeElement).toBe(field("Name"));
  });

  test("keeps focus on the Create button when the name is filled but the prompt is empty", async () => {
    await openDialog();
    await type(field("Name"), "zzq l15 schedule");

    const button = await submitFromCreateButton();

    expect(document.body.textContent).toContain("Write the prompt to run.");
    expect(document.activeElement).toBe(button);
  });

  test("fills the cron expression from the picked preset", async () => {
    await openDialog();

    await act(async () => segment("Weekdays at 9:00").click());

    expect(field("Cron expression").value).toBe("0 9 * * 1-5");
    expect(segment("Weekdays at 9:00").getAttribute("aria-checked")).toBe("true");
  });

  test("selects Custom when the typed cron expression matches no preset", async () => {
    await openDialog();

    await type(field("Cron expression"), "30 7 * * *");

    expect(segment("Custom").getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).toContain("Daily at 7:30");
  });

  test("keeps the cron expression when Custom is picked", async () => {
    await openDialog();
    const cron = field("Cron expression").value;

    await act(async () => segment("Custom").click());

    expect(segment("Custom").getAttribute("aria-checked")).toBe("true");
    expect(field("Cron expression").value).toBe(cron);
  });

  test("explains an invalid cron expression next to the field", async () => {
    await openDialog();

    await type(field("Cron expression"), "0 9 *");

    const message = document.getElementById(
      field("Cron expression").getAttribute("aria-describedby") ?? "",
    );
    expect(field("Cron expression").getAttribute("aria-invalid")).toBe("true");
    expect(message?.textContent).toContain("Expected 5 cron fields");
  });

  test("swaps the repeat controls for a run time when the schedule is one-shot", async () => {
    await openDialog();

    await act(async () => segment("One-shot").click());

    expect(field("Run at").getAttribute("type")).toBe("datetime-local");
    expect(document.querySelector('[aria-label="Cron expression"]')).toBeNull();
  });
});
