import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import {
  type DiffHunk,
  hunkRerollPrompt,
  hunkRestorePrompt,
  splitHunks,
} from "../../../src/components/supervision/diffHunks.ts";
import type { HunkState } from "../../../src/components/supervision/HunkActions.tsx";
import { finalPlan, planScopeLabel } from "../../../src/components/supervision/planCheckpoint.ts";
import { parsePlan } from "../../../src/components/supervision/planText.ts";

let client: typeof import("react-dom/client");
let plan: typeof import("../../../src/components/supervision/PlanCheckpointCard.tsx");
let hunks: typeof import("../../../src/components/supervision/HunkActions.tsx");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  plan = await import("../../../src/components/supervision/PlanCheckpointCard.tsx");
  hunks = await import("../../../src/components/supervision/HunkActions.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (node: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(node));
  return host;
};

const click = async (host: HTMLElement, label: string) => {
  const button = [...host.querySelectorAll("button")].find(
    (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label,
  );
  if (button === undefined) throw new Error(`No ${label} button.`);
  await act(async () => button.click());
};

const type = (field: HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

const press = async (field: HTMLElement, key: string) => {
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  await act(async () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
};

describe("plan checkpoint model", () => {
  test("names the scope it knows", () => {
    expect(planScopeLabel({ files: 12, workers: 1 })).toBe("12 files, 1 worker");
    expect(planScopeLabel({ files: 0, workers: 3 })).toBe("3 workers");
  });

  test("drops emptied lines from what runs", () => {
    expect(
      finalPlan([
        { id: "a", kind: "step", text: "  " },
        { id: "b", kind: "step", text: " Port " },
      ]),
    ).toEqual([{ id: "b", kind: "step", text: "Port" }]);
  });
});

describe("PlanCheckpointCard", () => {
  const mount = async (text: string) => {
    const onStart = mock((_edited: string | null) => {});
    const host = await render(
      <plan.PlanCheckpointCard plan={parsePlan(text)} onStart={onStart} onCancel={() => {}} />,
    );
    const lines = () => [...host.querySelectorAll<HTMLTextAreaElement>("[data-plan-step]")];
    return { host, onStart, lines };
  };

  test("reads as rendered Markdown and starts unchanged", async () => {
    const { host, onStart, lines } = await mount("## Move retries\n\n1. Port the parser");
    expect(lines()).toHaveLength(0);
    expect(host.querySelector("[data-plan-text]")?.textContent).not.toContain("##");

    await click(host, "Start");
    expect(onStart.mock.calls).toEqual([[null]]);
  });

  test("starts the plan as edited, and shows the edit once done", async () => {
    const { host, onStart, lines } = await mount("1. One\n2. Two");
    await click(host, "Edit");
    const [first] = lines();
    if (first === undefined) throw new Error("No plan lines.");
    await type(first, "Port the parser");
    await press(first, "Enter");
    expect(lines()).toHaveLength(3);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Step 2");

    await click(host, "Done");
    expect(host.querySelector("[data-plan-text]")?.textContent).toContain("Port the parser");
    await click(host, "Start");
    expect(onStart.mock.calls).toEqual([["1. Port the parser\n2. Two"]]);
  });

  test("Backspace on an empty line removes it, and the last line stays", async () => {
    const { host, lines } = await mount("1. One\n2. Two");
    await click(host, "Edit");
    const second = lines()[1];
    if (second === undefined) throw new Error("No second line.");
    await type(second, "");
    await press(second, "Backspace");
    expect(lines()).toHaveLength(1);

    const [last] = lines();
    if (last === undefined) throw new Error("No last line.");
    await type(last, "");
    await press(last, "Backspace");
    expect(lines()).toHaveLength(1);
  });
});

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,3 +1,4 @@ const a",
  " one",
  "-two",
  "+two!",
  "+three",
  " four",
  "@@ -20 +21 @@",
  "-x",
  "+y",
  "",
].join("\n");

const firstHunk = (): DiffHunk => {
  const [hunk] = splitHunks("src/a.ts", PATCH);
  if (hunk === undefined) throw new Error("No hunks.");
  return hunk;
};

describe("splitHunks", () => {
  test("cuts a patch into hunks with their lines and counts", () => {
    expect(
      splitHunks("src/a.ts", PATCH).map(({ newStart, newEnd, additions, deletions }) => ({
        newStart,
        newEnd,
        additions,
        deletions,
      })),
    ).toEqual([
      { newStart: 1, newEnd: 4, additions: 2, deletions: 1 },
      { newStart: 21, newEnd: 21, additions: 1, deletions: 1 },
    ]);
    expect(firstHunk().patch).toEndWith(" four\n");
    expect(firstHunk().range).toBe("@@ -1,3 +1,4 @@");
  });

  test("finds nothing in a binary or empty patch", () => {
    expect(splitHunks("a.png", "Binary files differ")).toEqual([]);
    expect(splitHunks("a.ts", "")).toEqual([]);
  });

  test("a re-roll names the file, its lines and the hunk, and survives fences in the code", () => {
    const hunk = { ...firstHunk(), patch: "@@ -1 +1 @@\n+```ts\n" };
    const prompt = hunkRerollPrompt(hunk, " Keep the name ");

    expect(prompt).toStartWith("Keep the name\n\nChange only this hunk in src/a.ts, lines 1-4.");
    expect(prompt).toContain("````diff\n@@ -1 +1 @@\n+```ts\n````");
  });

  test("a rejection taken back names the same lines", () => {
    expect(hunkRestorePrompt(firstHunk())).toStartWith("Put this hunk in src/a.ts, lines 1-4 back");
  });
});

describe("HunkActions", () => {
  const mount = async (state: HunkState) => {
    const calls: string[] = [];
    const host = await render(
      <hunks.HunkActions
        hunk={firstHunk()}
        state={state}
        onKeep={() => calls.push("keep")}
        onReject={() => calls.push("reject")}
        onComment={(_, text) => calls.push(text)}
        onUndo={() => calls.push("undo")}
      />,
    );
    return { host, calls };
  };

  test("keeps and rejects in one press", async () => {
    const { host, calls } = await mount("open");
    await click(host, "Keep");
    await click(host, "Reject");
    expect(calls).toEqual(["keep", "reject"]);
  });

  test("asks what to change only once Comment is pressed", async () => {
    const { host, calls } = await mount("open");
    expect(host.querySelector("textarea")).toBeNull();
    await click(host, "Comment");
    const field = host.querySelector("textarea");
    if (field === null) throw new Error("No comment field.");
    await type(field, "Use a map");
    await press(field, "Enter");

    expect(calls).toEqual(["Use a map"]);
    expect(host.querySelector("textarea")).toBeNull();
  });

  test("a kept or rejected hunk can be undone, and one the agent is redoing cannot", async () => {
    for (const [state, label] of [
      ["kept", "Kept"],
      ["rejected", "Rejected"],
    ] as const) {
      const { host, calls } = await mount(state);
      expect(host.textContent).toContain(label);
      await click(host, "Undo");
      expect(calls).toEqual(["undo"]);
    }

    const sent = await mount("sent");
    expect(sent.host.textContent).toBe("Sent to agent");
  });
});
