import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type {
  HunkVerdict,
  ReviewFinding,
  ReviewProof,
  ReviewSummary,
  UpsertHunkVerdictRequest,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { act, useState } from "react";
import { createVerdictStore } from "../src/components/captains/review/captainVerdictStore.ts";
import { computeHunkContentHash, parseHunks } from "../src/components/captains/review/hunkHash.ts";
import { proofSteps } from "../src/components/captains/review/proofSteps.ts";
import type { Loadable } from "../src/components/reviews/useReviews.ts";
import { makeReview } from "./reviews/reviewFixtures.ts";
import {
  detail,
  BROWSER,
  FILE,
  FIRST_HUNK,
  fromRequest,
  PATH,
  proof,
  SEATS,
  SECOND_HUNK,
  serverHash,
  SHOTS,
  verdictFor,
  vote,
  voted,
} from "./support/captainReviewFixtures.ts";

type ReviewModule = typeof import("../src/components/captains/review/index.ts");
let ui: ReviewModule;
let client: typeof import("react-dom/client");
let root: import("react-dom/client").Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  (await import("motion/react")).MotionGlobalConfig.skipAnimations = true;
  client = await import("react-dom/client");
  ui = await import("../src/components/captains/review/index.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  (await import("motion/react")).MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));

const render = async (node: React.ReactNode): Promise<HTMLElement> => {
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = client.createRoot(host);
  root = mounted;
  await act(async () => mounted.render(node));
  await settle();
  return host;
};

const button = (host: ParentNode, label: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === label || item.getAttribute("aria-label") === label,
  );
  if (found === undefined) throw new Error(`No button named ${label}`);
  return found;
};

const click = async (target: HTMLElement) => {
  await act(async () => target.click());
  await settle();
};

describe("verdict header", () => {
  const verdictOf = (overrides: Partial<ReviewSummary>) =>
    ui.reviewVerdictKind(makeReview("r1", overrides));
  const outcome = (value: "ready" | "needs-work" | "unproven") => ({
    outcome: value,
    checks: "passed" as const,
    ranked: 0,
    collapsed: 0,
    suppressed: 0,
  });

  test("tells a broken run from one that found problems", () => {
    expect(verdictOf({ verdict: outcome("needs-work"), status: "failed" })).toBe("needs-work");
    expect(verdictOf({ verdict: outcome("ready") })).toBe("ready");
    expect(verdictOf({ verdict: outcome("unproven") })).toBe("unproven");
    expect(verdictOf({ status: "running", stage: "reviewing" })).toBe("reviewing");
    expect(verdictOf({ status: "failed", stage: "failed" })).toBe("failed");
    expect(verdictOf({ status: "cancelled", stage: "cancelled" })).toBe("cancelled");
    expect(verdictOf({ status: "failed", stage: "completed" })).toBe("needs-work");
  });

  const header = (verdict: "needs-work" | "ready" | "reviewing", fixableCount: number) => (
    <ui.ReviewVerdictHeader
      verdict={verdict}
      title="Show failed deliveries"
      additions={214}
      deletions={38}
      fileCount={6}
      fixableCount={fixableCount}
      onRerun={() => undefined}
      onFixAll={() => undefined}
    />
  );

  test("shows the verdict, title and counts", async () => {
    const host = await render(header("needs-work", 5));
    expect(host.textContent).toContain("Needs work");
    expect(host.textContent).toContain("Show failed deliveries+214−386 files");
    expect(host.querySelector("h2 svg")?.getAttribute("class")).toContain("text-danger");
    expect(button(host, "Fix all").className).toContain("h-[1.875rem]");
  });

  test("leaves out Fix all when there is nothing to fix", async () => {
    const host = await render(header("ready", 0));
    expect(host.querySelector("h2 svg")?.getAttribute("class")).toContain("text-success");
    expect(host.textContent).not.toContain("Fix all");
  });

  test("locks its actions while reviewing", async () => {
    const host = await render(header("reviewing", 2));
    expect(host.querySelector(".working-dots")).not.toBeNull();
    expect(button(host, "Rerun").getAttribute("aria-disabled")).toBe("true");
    expect(button(host, "Fix all").getAttribute("aria-disabled")).toBe("true");
  });
});

describe("proof card", () => {
  const card = (state: Loadable<ReviewProof>, onRun = () => {}) => (
    <ui.CaptainProofCard state={state} threadId="t1" screenshots={SHOTS} onRun={onRun} />
  );

  test("binds its steps to a commit and tree", async () => {
    const host = await render(card(proof()));
    expect(host.textContent).toContain("9f3c21atree4be07d2");
    expect(host.textContent).toContain("Typecheck8s");
    expect(host.textContent).toContain("Lint3s");
    expect(host.textContent).toContain("Tests386 passed");
    expect(host.textContent).not.toContain("Browser Proof");
    expect(host.querySelector("img")).toBeNull();
  });

  test("shows a clean Browser Proof and opens its screenshots", async () => {
    const host = await render(card(proof({ browserProof: BROWSER })));
    expect(host.textContent).toContain("/failures?status=500");
    expect(host.textContent).toContain("0 console errors · 0 failed requests");
    expect(host.textContent).toContain("4 screenshots");
    expect(host.querySelector('[aria-label="Browser Proof"] .text-danger')).toBeNull();

    await click(button(host, "Open screenshots"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.querySelector("img")?.getAttribute("src")).toBe("https://example.test/1.png");
  });

  test("marks console errors and failed requests", async () => {
    const host = await render(
      card(
        proof({
          browserProof: {
            ...BROWSER,
            consoleErrorCount: 1,
            failedRequestCount: 3,
            consoleErrors: ["TypeError"],
            failedRequests: ["GET /api/failures"],
          },
        }),
      ),
    );
    const bad = [...host.querySelectorAll('[aria-label="Browser Proof"] span.text-danger')];
    expect(bad.map((item) => item.textContent)).toEqual(["1 console error", "3 failed requests"]);
  });

  test("offers a run when there is no proof or it is out of date", async () => {
    const onRun = mock(() => undefined);
    const host = await render(card({ kind: "ready", value: { kind: "not-run" } }, onRun));
    await click(button(host, "Run"));
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  test("lets the worst package decide a step", () => {
    const [lint, tests] = proofSteps([
      { kind: "lint", directory: "a", command: "l", status: "passed", excerpt: "" },
      { kind: "lint", directory: "b", command: "l", status: "timed-out", excerpt: "" },
      { kind: "test", directory: "a", command: "t", status: "passed", excerpt: "40 pass\n0 fail" },
      { kind: "test", directory: "b", command: "t", status: "failed", excerpt: "9 pass\n2 fail" },
    ]);
    expect(lint).toMatchObject({ status: "timed-out", result: "Timed out" });
    expect(tests).toMatchObject({ status: "failed", result: "2 failed" });
  });
});

describe("hunk hash", () => {
  test("matches the server and survives a rebase", async () => {
    const expected = serverHash(PATH, FIRST_HUNK);
    expect(await computeHunkContentHash(PATH, FIRST_HUNK)).toBe(expected);

    const moved = [
      "@@ -112,3 +140,4 @@ other context",
      " a different line above",
      ...FIRST_HUNK.slice(2, 5).map((line) => `${line}\r`),
      " a different line below",
    ];
    expect(await computeHunkContentHash(PATH, moved)).toBe(expected);
    expect(await computeHunkContentHash("src/other.ts", FIRST_HUNK)).not.toBe(expected);
    expect(await computeHunkContentHash(PATH, FIRST_HUNK.slice(0, 4))).not.toBe(expected);
  });

  test("reads ranges, symbols and lines that look like file headers", () => {
    const hunks = parseHunks(
      PATH,
      [...FIRST_HUNK, "@@ -50,2 +51,2 @@", "--- old", "+++ new", " same", ""].join("\n"),
    );
    expect(hunks.map(({ range, symbol }) => [range, symbol])).toEqual([
      ["@@ −12,3 +12,4", "listFailures"],
      ["@@ −50,2 +51,2", ""],
    ]);
    expect(hunks[1]?.lines.map(({ kind, text }) => [kind, text])).toEqual([
      ["remove", "-- old"],
      ["add", "++ new"],
      ["context", "same"],
    ]);
    expect(hunks[1]?.hashInput).toBe(JSON.stringify([PATH, ["--- old", "+++ new"]]));
  });
});

describe("diff panel", () => {
  function Panel({
    initial = [],
    onSave,
    onDelete,
  }: {
    readonly initial?: ReadonlyArray<HunkVerdict>;
    readonly onSave: (request: UpsertHunkVerdictRequest) => Promise<unknown>;
    readonly onDelete: (filePath: string, hash: string) => Promise<unknown>;
  }) {
    const [files] = useState([FILE]);
    const [verdicts, setVerdicts] = useState(initial);
    const without = (filePath: string, hash: string) =>
      verdicts.filter((item) => item.filePath !== filePath || item.contentHash !== hash);
    return (
      <ui.CaptainDiffPanel
        files={files}
        verdicts={verdicts}
        verdictsReady
        onSaveVerdict={async (request) => {
          await onSave(request);
          setVerdicts([...without(request.filePath, request.contentHash), fromRequest(request)]);
        }}
        onDeleteVerdict={async (filePath, hash) => {
          await onDelete(filePath, hash);
          setVerdicts(without(filePath, hash));
        }}
      />
    );
  }
  const hunkAt = (host: HTMLElement, index: number): HTMLElement => {
    const hunk = host.querySelectorAll<HTMLElement>("[data-hunk-state]")[index];
    if (hunk === undefined) throw new Error(`No hunk ${index}`);
    return hunk;
  };

  test("saves a keep and takes it back", async () => {
    const onSave = mock(async (_request: UpsertHunkVerdictRequest) => undefined);
    const onDelete = mock(async (_filePath: string, _hash: string) => undefined);
    const host = await render(<Panel onSave={onSave} onDelete={onDelete} />);

    await click(button(hunkAt(host, 0), "Keep"));
    const contentHash = serverHash(PATH, FIRST_HUNK);
    expect(onSave.mock.calls).toEqual([
      [{ filePath: PATH, contentHash, verdict: "keep", comment: null }],
    ]);
    expect(hunkAt(host, 0).textContent).toContain("KeptUndo");
    expect(hunkAt(host, 1).dataset["hunkState"]).toBe("open");

    await click(button(hunkAt(host, 0), "Undo"));
    expect(onDelete.mock.calls).toEqual([[PATH, contentHash]]);
    expect(hunkAt(host, 0).dataset["hunkState"]).toBe("open");
  });

  test("saves a rejection without losing the comment", async () => {
    const onSave = mock(async (_request: UpsertHunkVerdictRequest) => undefined);
    const initial = [verdictFor(FIRST_HUNK, { verdict: "comment", comment: "Cap it at 50" })];
    const host = await render(
      <Panel initial={initial} onSave={onSave} onDelete={async () => undefined} />,
    );

    await click(button(hunkAt(host, 0), "Reject"));
    expect(onSave.mock.calls.at(-1)?.[0]).toMatchObject({
      verdict: "reject",
      comment: "Cap it at 50",
    });
    expect(hunkAt(host, 0).textContent).toContain("RejectedUndoCap it at 50");

    await click(button(hunkAt(host, 0), "Undo"));
    expect(onSave.mock.calls.at(-1)?.[0]).toMatchObject({
      verdict: "comment",
      comment: "Cap it at 50",
    });
  });

  test("opens a box to comment", async () => {
    const host = await render(<Panel onSave={async () => {}} onDelete={async () => {}} />);
    await click(button(hunkAt(host, 0), "Comment"));
    expect(hunkAt(host, 0).querySelector('textarea[aria-label="Comment"]')).not.toBeNull();
  });

  test("keeps the hunk open and says why when saving fails", async () => {
    const host = await render(
      <Panel
        onSave={() => Promise.reject(new Error("Server is offline"))}
        onDelete={async () => undefined}
      />,
    );
    await click(button(hunkAt(host, 0), "Keep"));
    expect(hunkAt(host, 0).dataset["hunkState"]).toBe("open");
    expect(hunkAt(host, 0).querySelector('[role="alert"]')?.textContent).not.toBe("");
  });

  test("never puts faint text on a changed line", async () => {
    const host = await render(<Panel onSave={async () => {}} onDelete={async () => {}} />);
    const changed = host.querySelectorAll('[class*="diff-add-bg"], [class*="diff-remove-bg"]');
    expect(changed.length).toBe(4);
    for (const line of changed) expect(line.innerHTML).not.toContain("text-fg-faint");
  });
});

describe("verdict store", () => {
  test("keeps the saved verdicts of a thread current", async () => {
    const threadId = ThreadId.make("t1");
    const deleted: string[] = [];
    const store = createVerdictStore(async () => ({
      listHunkVerdicts: async () => [verdictFor(SECOND_HUNK)],
      upsertHunkVerdict: async (_threadId, request) => fromRequest(request),
      deleteHunkVerdict: async (_threadId, _filePath, hash) => void deleted.push(hash),
    }));
    await store.verdicts.ensure(threadId);

    const contentHash = serverHash(PATH, FIRST_HUNK);
    await store.save(threadId, { filePath: PATH, contentHash, verdict: "keep" });
    await store.save(threadId, { filePath: PATH, contentHash, verdict: "reject" });
    const saved = await store.verdicts.ensure(threadId);
    expect(saved).toHaveLength(1);

    await store.remove(threadId, PATH, contentHash);
    expect(deleted).toEqual([contentHash]);
  });
});

describe("findings rail", () => {
  const ALL = [vote("claude"), vote("codex"), vote("antigravity", "confirmed")];
  const FINDINGS = [
    voted("low", "low", [vote("antigravity")]),
    voted("medium-one", "medium", [vote("codex"), vote("claude", "refuted")]),
    voted("high-two", "high", [vote("claude"), vote("codex")]),
    voted("medium-two", "medium", [vote("claude"), vote("codex")]),
    voted("high-three", "high", ALL),
    voted("low-silent", "low", [vote("codex", "silent")]),
    voted("fixed", "high", ALL, { state: "fixed" }),
    voted("hidden", "high", ALL, {
      adjudication: { placement: "suppressed", agreement: "dissent", votes: ALL },
    }),
  ];
  const rail = (selectedId: string | null, onSelect = (_finding: ReviewFinding) => {}) => (
    <ui.CrossVendorFindingsRail
      findings={FINDINGS}
      reviewers={ui.findingReviewers({ seats: SEATS }, FINDINGS)}
      selectedId={selectedId}
      onSelect={onSelect}
      onFix={() => undefined}
      onDismiss={() => undefined}
    />
  );
  const shown = (host: HTMLElement) =>
    [...host.querySelectorAll<HTMLElement>("[data-finding]")].map((row) => row.dataset["finding"]);

  test("shows five, by severity and then votes", async () => {
    const host = await render(rail(null));
    const five = ["high-three", "high-two", "medium-two", "medium-one", "low"];
    expect(shown(host)).toEqual(five);
    await click(button(host, "Show all"));
    expect(shown(host)).toEqual([...five, "low-silent"]);
  });

  test("names who agrees and dims the rest in a fixed order", async () => {
    const host = await render(rail(null));
    const votes = [...host.querySelectorAll('li [role="img"]')].filter((item) =>
      item.querySelector("[data-vote]"),
    );
    expect(votes.map((item) => item.getAttribute("aria-label"))).toEqual([
      "Claude Code, Codex and Antigravity agree",
      "Claude Code and Codex agree",
      "Claude Code and Codex agree",
      "Only Codex agrees",
      "Only Antigravity agrees",
    ]);
    const last = [...(votes[4]?.querySelectorAll<HTMLElement>("[data-vote]") ?? [])];
    expect(last.map((item) => item.dataset["vote"])).toEqual(["false", "false", "true"]);
    expect(last[0]?.className).toContain("opacity-28 grayscale");
  });

  test("offers Fix and Dismiss on the selected finding only", async () => {
    const onSelect = mock((_finding: ReviewFinding) => undefined);
    const host = await render(rail("high-two", onSelect));
    expect(host.querySelectorAll("li button").length).toBe(5 + 2 + 1);
    expect(host.querySelector('[data-finding="high-two"]')?.className).toContain("bg-selected");
    const first = host.querySelector<HTMLElement>('[data-finding="high-three"] button');
    if (first !== null) await click(first);
    expect(onSelect.mock.calls.map(([finding]) => String(finding.id))).toEqual(["high-three"]);
  });
});

describe("review tab", () => {
  const view = (overrides: Partial<Parameters<ReviewModule["CaptainDiffReviewView"]>[0]> = {}) => (
    <ui.CaptainDiffReviewView
      detail={detail}
      proof={proof()}
      verdicts={{ kind: "ready", value: [verdictFor(FIRST_HUNK)] }}
      threadId="t1"
      onRerun={() => undefined}
      onRunProof={() => undefined}
      onFixAll={() => undefined}
      onFix={() => undefined}
      onDismiss={() => undefined}
      onSaveVerdict={async () => undefined}
      onDeleteVerdict={async () => undefined}
      {...overrides}
    />
  );

  test("scrolls to a finding's line, even in a collapsed file", async () => {
    const host = await render(<div style={{ overflowY: "auto" }}>{view()}</div>);
    const scroller = host.firstElementChild ?? host;
    const scrollTo = spyOn(scroller, "scrollTo").mockImplementation(() => undefined);
    const rects = spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const line = Number(this.getAttribute("data-diff-line"));
      return this === scroller ? new DOMRect(0, 0, 0, 100) : new DOMRect(0, line * 20, 0, 20);
    });
    expect(host.querySelector('[data-hunk-state="kept"]')).not.toBeNull();
    await click(button(host, `${PATH}+3−1`));
    expect(host.querySelector("[data-diff-line]")).toBeNull();

    const finding = host.querySelector<HTMLElement>('[data-finding="one"] button');
    if (finding !== null) await click(finding);
    expect(host.querySelector("[data-targeted]")?.getAttribute("data-diff-line")).toBe("13");
    expect<unknown>(scrollTo.mock.calls).toEqual([[{ top: 13 * 20 - 40 }]]);
    if (finding !== null) await click(finding);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    rects.mockRestore();
  });

  test("sends every open finding to Fix all", async () => {
    const onFixAll = mock((_findings: ReadonlyArray<ReviewFinding>) => undefined);
    const host = await render(view({ onFixAll }));
    await click(button(host, "Fix all"));
    expect(onFixAll.mock.calls[0]?.[0].map(({ id }) => String(id))).toEqual(["one", "two"]);
  });

  test("toggles Point and prompt only when the host supports it", async () => {
    const onToggle = mock(() => undefined);
    const host = await render(view({ pointAndPrompt: { active: true, onToggle } }));
    const picker = button(host, "Point and prompt");
    expect(picker.getAttribute("aria-pressed")).toBe("true");
    await click(picker);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  test("locks hunks until saved verdicts are known", async () => {
    const host = await render(view({ verdicts: { kind: "loading" } }));
    expect(button(host, "Keep").getAttribute("aria-disabled")).toBe("true");
  });

  test("says so when the thread has no review", async () => {
    const host = await render(
      <ui.CaptainDiffReviewTab
        threadId={ThreadId.make("t1")}
        reviewId={null}
        onFixFindings={async () => undefined}
      />,
    );
    expect(host.textContent).toBe("No review yet");
  });
});
