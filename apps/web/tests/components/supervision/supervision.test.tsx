import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import {
  type DiffHunk,
  hunkRerollPrompt,
  splitHunks,
} from "../../../src/components/supervision/diffHunks.ts";
import type { HunkState } from "../../../src/components/supervision/HunkActions.tsx";
import {
  finalPlan,
  needsPlanCheckpoint,
  PLAN_LINE_LIMIT,
  planScopeLabel,
  type PlanStep,
} from "../../../src/components/supervision/planCheckpoint.ts";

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

const stepsOf = (count: number): ReadonlyArray<PlanStep> =>
  Array.from({ length: count }, (_, index) => ({
    id: `s${index}`,
    kind: "step",
    text: `Step ${index + 1}`,
  }));

describe("plan checkpoint scale", () => {
  test("stops only wide runs", () => {
    expect(needsPlanCheckpoint({ files: 3, workers: 1 })).toBe(false);
    expect(needsPlanCheckpoint({ files: 8, workers: 0 })).toBe(true);
    expect(needsPlanCheckpoint({ files: 0, workers: 2 })).toBe(true);
  });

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
  const mount = async (count: number) => {
    const onStart = mock((_steps: ReadonlyArray<PlanStep>) => {});
    const onCancel = mock(() => {});
    const host = await render(
      <plan.PlanCheckpointCard
        steps={stepsOf(count)}
        scope={{ files: 12, workers: 3 }}
        onStart={onStart}
        onCancel={onCancel}
      />,
    );
    const lines = () => [...host.querySelectorAll<HTMLTextAreaElement>("[data-plan-step]")];
    return { host, onStart, onCancel, lines };
  };

  test("starts the plan as edited", async () => {
    const { host, onStart, lines } = await mount(2);
    const [first] = lines();
    if (first === undefined) throw new Error("No plan lines.");
    await type(first, "Port the parser");
    await press(first, "Enter");
    expect(lines()).toHaveLength(3);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Step 2");

    await click(host, "Start");
    expect(onStart.mock.calls[0]?.[0].map((step) => step.text)).toEqual([
      "Port the parser",
      "Step 2",
    ]);
  });

  test("Backspace on an empty line removes it, and the last line stays", async () => {
    const { lines } = await mount(2);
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

  test("folds a long plan at fifteen lines but starts all of it", async () => {
    const { host, onStart, lines } = await mount(20);
    expect(lines()).toHaveLength(PLAN_LINE_LIMIT);

    await click(host, "Start");
    expect(onStart.mock.calls[0]?.[0]).toHaveLength(20);
    await click(host, "Show 5 more");
    expect(lines()).toHaveLength(20);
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
});

describe("HunkActions", () => {
  const mount = async (state: HunkState) => {
    const calls: string[] = [];
    const host = await render(
      <hunks.HunkActions
        hunk={firstHunk()}
        state={state}
        onKeep={() => calls.push("keep")}
        onReopen={() => calls.push("reopen")}
        onSend={(_, prompt) => calls.push(prompt.split("\n")[0] ?? "")}
      />,
    );
    return { host, calls };
  };

  test("keeps in one press and asks the agent to revert a rejected hunk", async () => {
    const { host, calls } = await mount("open");
    await click(host, "Keep");
    await click(host, "Reject");
    expect(calls).toEqual([
      "keep",
      "Revert only this hunk in src/a.ts, lines 1-4. Leave the rest of the diff as it is.",
    ]);
  });

  test("a comment re-rolls the hunk", async () => {
    const { host, calls } = await mount("open");
    await click(host, "Comment");
    const field = host.querySelector("textarea");
    if (field === null) throw new Error("No comment field.");
    await type(field, "Use a map");
    await press(field, "Enter");

    expect(calls).toEqual(["Use a map"]);
    expect(host.querySelector("textarea")).toBeNull();
  });

  test("a kept hunk can be reopened, and one the agent has cannot", async () => {
    const { host, calls } = await mount("kept");
    expect(host.textContent).toContain("Kept");
    await click(host, "Undo");
    expect(calls).toEqual(["reopen"]);

    const sent = await mount("sent");
    expect(sent.host.textContent).toBe("Sent to agent");
  });
});
