import { describe, expect, it } from "bun:test";
import type { ForgeKind, GitRepoStatus, PrSnapshot, PrWatch } from "@scuttle/contracts";
import { PrWatchId, ProjectId, ThreadId } from "@scuttle/shared/ids";
import {
  buildDoors,
  type Door,
  type DoorId,
  type PaneView,
  paneToReopen,
  summarizeRequests,
} from "../../../src/components/thread/panelDoors.ts";

const CLOSED: PaneView = { kind: "closed" };

const repo = (overrides: Partial<GitRepoStatus> = {}): GitRepoStatus => ({
  kind: "repo",
  branch: "main",
  upstream: null,
  ahead: 0,
  behind: 0,
  hasCommits: true,
  remote: null,
  forge: "github",
  files: [],
  summary: { changed: 0, staged: 0, untracked: 0, conflicted: 0, additions: 0, deletions: 0 },
  ...overrides,
});

const snapshot = (number: number, overrides: Partial<PrSnapshot>): PrSnapshot => ({
  forge: "github",
  repo: "acme/widgets",
  number,
  title: "Widgets",
  url: `https://github.com/acme/widgets/pull/${number}`,
  state: "open",
  isDraft: false,
  headSha: "abc",
  headBranch: "feat",
  baseBranch: "main",
  mergeable: "mergeable",
  passedChecks: 0,
  failedChecks: 0,
  pendingChecks: 0,
  checks: [],
  comments: [],
  updatedAt: "2026-11-27T12:00:00Z",
  ...overrides,
});

const watch = (
  number: number,
  checks: Partial<PrSnapshot> | null,
  overrides: { readonly forge?: ForgeKind; readonly updatedAt?: string } = {},
): PrWatch => ({
  id: PrWatchId.make(`watch-${number}`),
  threadId: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  forge: "github",
  repo: "acme/widgets",
  number,
  url: `https://github.com/acme/widgets/pull/${number}`,
  title: "Widgets",
  until: "merged",
  status: "watching",
  createdAt: "2026-11-27T12:00:00Z",
  updatedAt: "2026-11-27T12:00:00Z",
  ...(checks === null ? {} : { lastSnapshot: snapshot(number, checks) }),
  ...overrides,
});

const doorsFor = (input: Partial<Parameters<typeof buildDoors>[0]>) =>
  buildDoors({
    git: repo(),
    watches: [],
    hasDesign: false,
    pane: CLOSED,
    scratch: false,
    pageErrors: null,
    ...input,
  });

const doorOf = (doors: ReadonlyArray<Door>, id: DoorId): Door => {
  const door = doors.find((candidate) => candidate.id === id);
  if (door === undefined) throw new Error(`No ${id} door`);
  return door;
};

const ids = (doors: ReadonlyArray<Door>) => doors.map((door) => door.id);

describe("buildDoors", () => {
  it("lists Browser, Changes, Pull request, Console, and Simulator, then Design only with a design file", () => {
    expect(ids(doorsFor({}))).toEqual(["browser", "changes", "requests", "console", "simulator"]);
    expect(ids(doorsFor({ hasDesign: true }))).toEqual([
      "browser",
      "changes",
      "requests",
      "console",
      "simulator",
      "design",
    ]);
  });

  it("drops the Changes and Pull request doors for a thread without a project", () => {
    expect(ids(doorsFor({ scratch: true, git: null }))).toEqual([
      "browser",
      "console",
      "simulator",
    ]);
    expect(ids(doorsFor({ scratch: true, hasDesign: true }))).toEqual([
      "browser",
      "console",
      "simulator",
      "design",
    ]);
  });

  it("badges the changed file count and puts it in the accessible name", () => {
    const clean = doorOf(doorsFor({}), "changes");
    expect([clean.badge, clean.name]).toEqual([null, "Changes"]);

    const changed = (count: number) =>
      doorOf(
        doorsFor({ git: repo({ summary: { ...repo().summary, changed: count } }) }),
        "changes",
      );
    expect([changed(1).badge, changed(1).name]).toEqual([
      { kind: "count", value: 1, tone: "neutral" },
      "Changes, 1 file",
    ]);
    expect(changed(7).name).toBe("Changes, 7 files");
  });

  it("dots the request door with the tone of its checks", () => {
    const tone = (checks: Partial<PrSnapshot> | null) =>
      doorOf(doorsFor({ watches: [watch(258, checks)] }), "requests").badge;
    expect(tone({ pendingChecks: 2 })).toEqual({ kind: "dot", tone: "warning" });
    expect(tone({ failedChecks: 1 })).toEqual({ kind: "dot", tone: "danger" });
    expect(tone({ passedChecks: 3 })).toEqual({ kind: "dot", tone: "success" });
    expect(tone(null)).toBeNull();
    expect(doorOf(doorsFor({ watches: [watch(258, null)] }), "requests").label).toBe("#258");
  });

  it("counts page errors on the console door and stays plain without a page", () => {
    const consoleDoor = (pageErrors: number | null) => doorOf(doorsFor({ pageErrors }), "console");
    expect([consoleDoor(null).badge, consoleDoor(null).name]).toEqual([null, "Console"]);
    expect([consoleDoor(0).badge, consoleDoor(0).name]).toEqual([
      { kind: "dot", tone: "success" },
      "Console, no errors",
    ]);
    expect([consoleDoor(3).badge, consoleDoor(3).name]).toEqual([
      { kind: "count", value: 3, tone: "danger" },
      "Console, 3 errors",
    ]);
  });

  it("disables only the git doors outside a repository and drops their shortcuts", () => {
    const doors = doorsFor({ git: { kind: "not-a-repo", path: "/tmp/plain" } });
    expect(doors.map((door) => [door.id, door.disabled, door.shortcut])).toEqual([
      ["browser", false, "B"],
      ["changes", true, null],
      ["requests", true, null],
      ["console", false, "C"],
      ["simulator", false, "S"],
    ]);
    expect(doorOf(doors, "changes").tooltip).toBe("Changes: not a Git repository");
  });

  it("keeps the git doors enabled while the status is still loading", () => {
    expect(doorsFor({ git: null }).map((door) => door.disabled)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("carries B, D, P, C, and S as shortcuts and none for Design", () => {
    expect(doorsFor({ hasDesign: true }).map((door) => door.shortcut)).toEqual([
      "B",
      "D",
      "P",
      "C",
      "S",
      null,
    ]);
  });

  it("presses the door of the open panel", () => {
    const pressed = (pane: PaneView) =>
      ids(doorsFor({ pane, hasDesign: true }).filter((door) => door.pressed));
    expect(pressed(CLOSED)).toEqual([]);
    expect(pressed({ kind: "preview", surface: "changes" })).toEqual(["changes"]);
    expect(pressed({ kind: "preview", surface: "requests" })).toEqual(["requests"]);
    expect(pressed({ kind: "preview", surface: "browser" })).toEqual(["browser"]);
    expect(pressed({ kind: "preview", surface: "new-tab" })).toEqual(["browser"]);
    expect(pressed({ kind: "preview", surface: "console" })).toEqual(["console"]);
    expect(pressed({ kind: "design" })).toEqual(["design"]);
  });

  it("labels the request door with the forge's short noun when nothing is watched", () => {
    expect(doorOf(doorsFor({}), "requests")).toMatchObject({ label: "PR", name: "Pull request" });
    expect(doorOf(doorsFor({ git: repo({ forge: "gitlab" }) }), "requests")).toMatchObject({
      label: "MR",
      name: "Merge request",
    });
  });
});

describe("summarizeRequests", () => {
  it("shows one request's number and check state, and says both in its name", () => {
    const failing = watch(128, { passedChecks: 6, failedChecks: 1 });
    expect(summarizeRequests([failing], "github")).toEqual({
      label: "#128",
      name: "Pull request #128, 1 failing",
      checks: { kind: "failing", count: 1 },
    });
    expect(summarizeRequests([watch(131, { pendingChecks: 3 })], "github").checks).toEqual({
      kind: "running",
      count: 3,
    });
    expect(summarizeRequests([watch(9, { passedChecks: 2 })], "github").name).toBe(
      "Pull request #9, passing",
    );
  });

  it("shows no check state before the first check or when there are no checks", () => {
    expect(summarizeRequests([watch(9, null)], "github").checks).toBeNull();
    expect(summarizeRequests([watch(9, {})], "github").checks).toBeNull();
  });

  it("uses merge request wording and ! for GitLab", () => {
    expect(
      summarizeRequests([watch(4, { passedChecks: 1 }, { forge: "gitlab" })], "gitlab"),
    ).toMatchObject({ label: "!4", name: "Merge request !4, passing" });
  });

  it("counts several open requests and reports the worst state among them", () => {
    const passing = watch(1, { passedChecks: 1 });
    const running = watch(2, { pendingChecks: 4 });
    const failing = watch(3, { failedChecks: 5 });
    expect(summarizeRequests([passing, running, failing], "github")).toEqual({
      label: "3 PRs",
      name: "3 pull requests, 1 failing",
      checks: { kind: "failing", count: 1 },
    });
    expect(summarizeRequests([passing, running], "github").checks).toEqual({
      kind: "running",
      count: 1,
    });
    expect(summarizeRequests([passing, watch(5, { passedChecks: 1 })], "github").checks).toEqual({
      kind: "passing",
    });
    expect(summarizeRequests([passing, watch(6, null)], "github").checks).toBeNull();
  });

  it("prefers an open request, and otherwise shows the most recently updated one", () => {
    const merged = watch(1, { state: "merged" }, { updatedAt: "2026-11-29T12:00:00Z" });
    const closed = watch(2, { state: "closed" }, { updatedAt: "2026-11-28T12:00:00Z" });
    expect(summarizeRequests([merged, watch(3, null)], "github").label).toBe("#3");
    expect(summarizeRequests([closed, merged], "github")).toMatchObject({
      label: "#1",
      checks: { kind: "merged" },
    });
  });
});

describe("paneToReopen", () => {
  it("reopens the last used panel, unless its design file is gone", () => {
    expect(paneToReopen("preview", true)).toBe("preview");
    expect(paneToReopen("design", true)).toBe("design");
    expect(paneToReopen("design", false)).toBe("preview");
  });
});
