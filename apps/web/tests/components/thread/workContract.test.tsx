import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import "../../support/happyDomAnimationCancel.ts";
import { checkText, workContract } from "../../../src/components/thread/workContract.ts";
import { makeTurn } from "../../support/workspaceFixtures.ts";

let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let work: typeof import("../../../src/components/thread/WorkProgress.tsx");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  work = await import("../../../src/components/thread/WorkProgress.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

let serial = 0;
const step = (overrides: Partial<ActivityItem>): ActivityItem => ({
  id: ActivityId.make(`step-${serial++}`),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "command",
  label: "Ran a command",
  activeLabel: "Running a command",
  status: "completed",
  startedAt: new Date(Date.now() - 60_000).toISOString(),
  ...overrides,
});

const edit = (path: string, overrides: Partial<ActivityItem> = {}) =>
  step({
    kind: "file",
    label: `Edited ${path}`,
    activeLabel: `Editing ${path}`,
    detail: `/repo/${path}`,
    ...overrides,
  });
const run = (detail: string, overrides: Partial<ActivityItem> = {}) =>
  step({ detail, ...overrides });

const turnOf = (activities: ReadonlyArray<ActivityItem>, overrides: Partial<ThreadTurn> = {}) =>
  makeTurn("thread-1", "turn-1", {
    startedAt: new Date(Date.now() - 65_000).toISOString(),
    activities,
    ...overrides,
  });

const checkOf = (...activities: ReadonlyArray<ActivityItem>) => {
  const { check } = workContract(turnOf(activities));
  return check === null ? null : checkText(check);
};

describe("workContract", () => {
  test("counts each changed file once and never a read or an unfinished edit", () => {
    const facts = workContract(
      turnOf([
        edit("a.ts"),
        edit("a.ts"),
        edit("b.ts"),
        edit("c.ts", { status: "running" }),
        step({ kind: "file", label: "Read d.ts", detail: "/repo/d.ts" }),
      ]),
    );

    expect(facts.filesTouched).toBe(2);
    expect(facts.step).toBe("Editing c.ts");
  });

  test.each([
    ["bun run test", "Tests passed"],
    ["cd apps/web && bun test tests/lib", "Tests passed"],
    ["bun run typecheck 2>&1", "Typecheck passed"],
    ["bunx oxlint src", "Lint passed"],
    ["bun run check:fast", "Checks passed"],
    ["cargo build --release", "Build passed"],
  ])("reads %p", (command, text) => {
    expect(checkOf(run(command))).toBe(text);
  });

  test("claims no pass when the command hides the check's exit code", () => {
    expect(checkOf(run("bun test | tail -5"))).toBe("Tests ran");
    expect(checkOf(run("bun test; echo done"))).toBe("Tests ran");
    expect(checkOf(run("bun test || true"))).toBe("Tests ran");
  });

  test("reports the last check, and says when edits came after it", () => {
    expect(checkOf(run("bun test", { status: "failed" }), run("bun run lint"))).toBe("Lint passed");
    expect(checkOf(run("bun test"), edit("a.ts"))).toBe("Tests passed earlier");
    expect(checkOf(edit("a.ts"), run("bun test", { status: "failed" }))).toBe("Tests failed");
    expect(checkOf(run("git status"))).toBeNull();
  });

  test("a finished turn has no current step", () => {
    const facts = workContract(turnOf([run("ls", { status: "running" })], { status: "failed" }));
    expect(facts.step).toBeNull();
  });
});

const render = async (turn: ThreadTurn) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<work.WorkProgress turn={turn} />));
  return host;
};

const partOf = (host: HTMLElement, part: string) =>
  host.querySelector(`[data-contract-${part}]`)?.textContent ?? null;
const isOpen = (host: HTMLElement) =>
  host.querySelector("[data-work-row] button")?.getAttribute("aria-expanded");

describe("the collapsed Working row", () => {
  test("shows step, files, last check and cost beside the clock", async () => {
    const host = await render(
      turnOf([edit("a.ts"), run("bun test"), run("ls", { status: "running" })], { costUsd: 0.42 }),
    );

    expect(isOpen(host)).toBe("false");
    expect(partOf(host, "step")).toBe("Running a command");
    expect(partOf(host, "files")).toBe("1 file");
    expect(partOf(host, "check")).toBe("Tests passed");
    expect(partOf(host, "cost")).toBe("$0.42");
  });

  test("claims nothing before there is anything to report", async () => {
    const host = await render(turnOf([]));
    expect(host.querySelector("[data-work-contract]")).toBeNull();
  });

  test("opens by itself on a failure", async () => {
    const host = await render(
      turnOf([run("bun test", { status: "failed" })], { status: "failed", error: "Exited" }),
    );
    expect(isOpen(host)).toBe("true");
  });

  test("opens by itself when the turn waits on the reader, and stays closed if they close it", async () => {
    const host = await render(
      turnOf([run("bun test")], {
        approvals: [
          {
            id: ApprovalId.make("a"),
            threadId: ThreadId.make("thread-1"),
            turnId: TurnId.make("turn-1"),
            kind: "permission",
            title: "Run command",
            options: [{ id: "accept", label: "Allow" }],
            status: "pending",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
    );
    expect(isOpen(host)).toBe("true");

    await act(async () => host.querySelector<HTMLButtonElement>("[data-work-row] button")?.click());
    expect(isOpen(host)).toBe("false");
  });
});
