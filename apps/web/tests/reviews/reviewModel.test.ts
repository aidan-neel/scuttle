import { describe, expect, test } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
import {
  countFindings,
  filterFindings,
  filterReviews,
  findingLocation,
  groupFindings,
  pipelineStates,
  reviewAttention,
  reviewOutcome,
  severityCountsLabel,
  sortReviews,
  targetLabel,
  targetTitle,
  verdictCountLabel,
} from "@/components/reviews/reviewModel.ts";
import { counts, makeFinding, makeReview } from "./reviewFixtures.ts";

const ids = (items: ReadonlyArray<{ readonly id: string }>) => items.map((item) => String(item.id));

const running = makeReview("running", { status: "running", stage: "reviewing" });
const queued = makeReview("queued", { status: "queued", stage: "queued" });
const clean = makeReview("clean");
const withFindings = makeReview("findings", { findingCounts: counts({ low: 2 }) });
const failedCheck = makeReview("failed-check", {
  status: "failed",
  findingCounts: counts({ high: 1 }),
});
const crashed = makeReview("crashed", { status: "failed", stage: "failed" });
const cancelled = makeReview("cancelled", { status: "cancelled", stage: "cancelled" });
const all = [running, queued, clean, withFindings, failedCheck, crashed, cancelled];

describe("reviewOutcome", () => {
  test("tells a crashed run from a finished one whose findings fail the check", () => {
    expect(reviewOutcome(crashed)).toBe("error");
    expect(reviewOutcome(failedCheck)).toBe("findings");
  });

  test("counts queued reviews as running", () => {
    expect(reviewOutcome(queued)).toBe("running");
  });

  test("ignores partial findings on a cancelled review", () => {
    expect(reviewOutcome({ ...cancelled, findingCounts: counts({ high: 1 }) })).toBe("cancelled");
  });
});

describe("filterReviews", () => {
  const filter = { tab: "all", query: "", projectId: null } as const;

  test("keeps every review on All, including failed and cancelled ones", () => {
    expect(filterReviews(all, filter)).toHaveLength(all.length);
  });

  test("splits the other tabs by outcome", () => {
    expect(ids(filterReviews(all, { ...filter, tab: "running" }))).toEqual(["running", "queued"]);
    expect(ids(filterReviews(all, { ...filter, tab: "findings" }))).toEqual([
      "findings",
      "failed-check",
    ]);
    expect(ids(filterReviews(all, { ...filter, tab: "clean" }))).toEqual(["clean"]);
  });

  test("searches titles, projects, branches and pull request numbers", () => {
    const branch = makeReview("branch", {
      title: "Move price rounding",
      projectName: "harbor-api",
      target: { kind: "branch", baseRef: "main", headRef: "chore/round-prices" },
    });
    const search = (query: string) => ids(filterReviews([clean, branch], { ...filter, query }));
    expect(search("  ROUNDING ")).toEqual(["branch"]);
    expect(search("harbor")).toEqual(["branch"]);
    expect(search("chore/round")).toEqual(["branch"]);
    expect(search("northwind/atlas#479")).toEqual(["clean"]);
    expect(search("nothing here")).toEqual([]);
  });

  test("combines the project with the tab", () => {
    const other = makeReview("other", { projectId: ProjectId.make("p2") });
    expect(
      ids(filterReviews([...all, other], { tab: "clean", query: "", projectId: "p2" })),
    ).toEqual(["other"]);
  });
});

describe("sortReviews", () => {
  test("puts running reviews first, then the newest", () => {
    const old = makeReview("old", { createdAt: "2026-12-01T00:00:00.000Z" });
    const recent = makeReview("recent", { createdAt: "2026-12-22T00:00:00.000Z" });
    const oldRunning = { ...running, createdAt: "2026-11-01T00:00:00.000Z" };
    expect(ids(sortReviews([old, recent, oldRunning]))).toEqual(["running", "recent", "old"]);
  });
});

test("reviewAttention counts what the sidebar shows", () => {
  expect(reviewAttention(all)).toEqual({ running: 2, withFindings: 2 });
});

describe("findings", () => {
  const findings = [
    makeFinding("low", { severity: "low" }),
    makeFinding("late", { severity: "high", startLine: 40 }),
    makeFinding("early", { severity: "high", startLine: 4 }),
    makeFinding("info", { severity: "info", state: "dismissed" }),
    makeFinding("fixed", { severity: "high", state: "fixed" }),
  ];

  test("groups by state, most severe first, then by line", () => {
    expect(ids(filterFindings(findings, { state: "open", severity: "all" }))).toEqual([
      "early",
      "late",
      "low",
    ]);
    expect(ids(filterFindings(findings, { state: "dismissed", severity: "all" }))).toEqual([
      "info",
    ]);
  });

  test("applies severity within the state", () => {
    expect(ids(filterFindings(findings, { state: "fixed", severity: "high" }))).toEqual(["fixed"]);
    expect(filterFindings(findings, { state: "fixed", severity: "low" })).toEqual([]);
  });

  test("counts and names severities, skipping the empty ones", () => {
    const counted = countFindings(findings);
    expect(counted).toEqual({ high: 3, medium: 0, low: 1, info: 1, total: 5 });
    expect(severityCountsLabel(counted)).toBe("3 high, 1 low, 1 info");
  });

  test("shows a line only when there is one", () => {
    expect(findingLocation({ filePath: "src/a.ts", startLine: 12 })).toBe("src/a.ts:12");
    expect(findingLocation({ filePath: "src/a.ts" })).toBe("src/a.ts");
  });
});

describe("pipelineStates", () => {
  const states = (stage: Parameters<typeof pipelineStates>[0]) =>
    pipelineStates(stage).map((step) => step.state);

  test("marks the steps around the current one", () => {
    expect(states("reviewing")).toEqual(["done", "done", "done", "current", "waiting", "waiting"]);
  });

  test("finishes every step once the review completes", () => {
    expect(new Set(states("completed"))).toEqual(new Set(["done"]));
  });

  test("claims no progress for a run that failed", () => {
    expect(new Set(states("failed"))).toEqual(new Set(["waiting"]));
  });
});

test("targets read as a short label and a full title", () => {
  const branch = { kind: "branch", baseRef: "main", headRef: "feat/stock" } as const;
  expect(targetLabel(clean.target)).toBe("#479");
  expect(targetLabel(branch)).toBe("feat/stock");
  expect(targetTitle(branch)).toBe("feat/stock into main");
  expect(targetLabel({ kind: "uncommitted", stagedOnly: false })).toBe("Uncommitted");
  expect(targetLabel({ kind: "uncommitted", stagedOnly: true })).toBe("Staged changes");
});

describe("groupFindings", () => {
  const placed = (
    id: string,
    placement: "ranked" | "collapsed" | "suppressed",
    severity: "high" | "low",
  ) => makeFinding(id, { severity, adjudication: { placement, agreement: "single", votes: [] } });
  const findings = [
    placed("agreed-low", "ranked", "low"),
    placed("lone-high", "ranked", "high"),
    placed("nit", "collapsed", "low"),
    placed("noise", "suppressed", "low"),
    makeFinding("done", { state: "fixed" }),
  ];

  test("keeps the server's ranking instead of sorting by severity", () => {
    const groups = groupFindings(findings, { state: "open", severity: "all" });
    expect(ids(groups.ranked)).toEqual(["agreed-low", "lone-high"]);
    expect(ids(groups.collapsed)).toEqual(["nit"]);
    expect(ids(groups.suppressed)).toEqual(["noise"]);
  });

  test("filters each group by severity", () => {
    const groups = groupFindings(findings, { state: "open", severity: "high" });
    expect(ids(groups.ranked)).toEqual(["lone-high"]);
    expect(groups.collapsed).toEqual([]);
  });

  test("lists handled and unadjudicated findings together", () => {
    expect(ids(groupFindings(findings, { state: "fixed", severity: "all" }).ranked)).toEqual([
      "done",
    ]);
    const plain = [
      makeFinding("low", { severity: "low" }),
      makeFinding("high", { severity: "high" }),
    ];
    expect(ids(groupFindings(plain, { state: "open", severity: "all" }).ranked)).toEqual([
      "high",
      "low",
    ]);
  });
});

describe("verdictCountLabel", () => {
  const { metrics } = makeReview("counted");

  test("counts findings and files, with the files left out", () => {
    const label = (total: number, filesReviewed: number, filesOmitted = 0) =>
      verdictCountLabel({
        findingCounts: counts({ low: total }),
        metrics: { ...metrics, filesReviewed, filesOmitted },
      });

    expect(label(3, 5)).toBe("3 findings in 5 files");
    expect(label(1, 1)).toBe("1 finding in 1 file");
    expect(label(0, 4, 2)).toBe("No findings in 4 files, 2 skipped");
  });
});
