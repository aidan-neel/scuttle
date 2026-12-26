import { expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderId, ReviewId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { mentionInstructions } from "../../src/services/review/AutoReviewWatcher.ts";
import { defaultReviewSettings } from "../../src/services/review/ReviewSettingsStore.ts";
import { detectFindings, redactSecrets } from "../../src/services/review/reviewDetectors.ts";
import { changedLines, parseReviewDiff } from "../../src/services/review/reviewDiff.ts";
import { reviewGuidelines } from "../../src/services/review/reviewGuidelines.ts";
import { resolveModel, type ReviewCall } from "../../src/services/review/reviewModel.ts";
import { partitionUnits, runReviewPipeline } from "../../src/services/review/reviewPipeline.ts";

const patch = (path: string, body = "+return null;") => `diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -9,2 +9,2 @@
 before
-return value;
${body}
`;
it("parses changes, renames, omissions and new-side coordinates", () => {
  const raw =
    patch("src/a.ts") +
    patch("docs/file.txt") +
    patch("README.md") +
    "diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n";
  const { files, filesOmitted, unifiedDiff } = parseReviewDiff(raw, ["docs/**", "**/*.md"]);
  expect(filesOmitted).toBe(2);
  expect(files[0]).toMatchObject({
    path: "src/a.ts",
    status: "modified",
    additions: 1,
    deletions: 1,
  });
  expect(files[1]).toMatchObject({ path: "b", oldPath: "a", status: "renamed" });
  expect(unifiedDiff).not.toContain("README");
  expect([...changedLines(files[0]!.patch)]).toEqual([{ line: 10, text: "return null;" }]);
  expect(parseReviewDiff(raw, [], 5).filesOmitted).toBe(4);
  expect(parseReviewDiff(raw, [], 10000, 1).filesOmitted).toBe(3);
});
it("only detects added defects and never quotes secret literals", () => {
  const lines = [
    "test.skip('test')",
    "xit('test')",
    "xdescribe('suite')",
    "@pytest.mark.skip",
    "#[ignore]",
    "<<<<<<< HEAD",
    "catch (e) {}",
    "debugger;",
    "breakpoint()",
    'const apiKey = "example-only-value";',
  ];
  const { files } = parseReviewDiff(
    patch("app.ts", lines.map((line) => "+" + line).join("\n")).replace(
      "-return value;",
      "-debugger;",
    ),
  );
  const findings = detectFindings(files);
  expect(findings).toHaveLength(lines.length);
  expect(findings.every((item) => item.evidenceKind === "detector")).toBeTrue();
  expect(JSON.stringify(findings)).not.toContain("example-only-value");
  expect(redactSecrets(files[0]!.patch)).not.toContain("example-only-value");
});
it("prefers review-specific repository guidance, then global, then general guidance", async () => {
  const path = mkdtempSync(join(tmpdir(), "review-guidelines-"));
  try {
    writeFileSync(join(path, "AGENTS.md"), "general");
    expect(await Effect.runPromise(reviewGuidelines(path, ""))).toBe("general");
    expect(await Effect.runPromise(reviewGuidelines(path, "global"))).toBe("global");
    writeFileSync(join(path, "RECODER.md"), "repo");
    expect(await Effect.runPromise(reviewGuidelines(path, "global"))).toBe("repo");
    writeFileSync(join(path, "SCUTTLE_REVIEW.md"), "specific");
    expect(await Effect.runPromise(reviewGuidelines(path, "global"))).toBe("specific");
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
});
it("parses mentions outside code and quotes, including a configurable handle and alias", () => {
  const mention = (text: string) => mentionInstructions(text, "@audit");
  for (const body of [
    "\x60@audit\x60",
    "~~~ts\n@audit\n~~~",
    "\x60\x60\x60\n@recoder\n\x60\x60\x60",
    "> @audit",
    "user@audit",
    "@audit-team",
    "@scuttle",
    "<!-- scuttle-review:1 --> @audit",
  ])
    expect(mention(body)).toBeNull();
  expect(mention("please @AUDIT check this")).toBe("check this");
  expect(mention("@recoder")).toBe("");
});

const files = parseReviewDiff(
  ["a.ts", "b.ts", "c.ts", "d.ts"].map((path) => patch(path)).join(""),
).files;
it("scales deep partitions to budget and patch size", () => {
  expect(partitionUnits(files, "low")).toHaveLength(1);
  expect(partitionUnits(files, "medium")).toHaveLength(2);
  expect(
    partitionUnits(
      files.map((file) => ({ ...file, patch: "x".repeat(13000) })),
      "medium",
    ),
  ).toHaveLength(3);
  expect(partitionUnits(files, "high").flat()).toEqual(files);
});

for (const mode of ["spark", "flash", "deep"] as const) {
  it(`${mode} anchors candidates and runs only the expected model passes`, async () => {
    const calls: ReviewCall[] = [];
    const selection = {
      providerId: ProviderId.make("test"),
      providerKind: "codex",
      model: "review",
    } as const;
    const item = {
      title: "Unexpected null",
      summary: "Null dereference",
      category: "bug",
      severity: "high",
      filePath: "a.ts",
      startLine: 10,
      evidenceKind: "traced",
      evidence: "called before initialization",
    };
    const reply = JSON.stringify({
      findings: [
        item,
        item,
        { ...item, filePath: "b.ts", severity: "medium" },
        { ...item, filePath: "c.ts", severity: "low" },
        { ...item, filePath: "unknown.ts" },
        { ...item, startLine: 9 },
        { ...item, startLine: 99 },
        { ...item, category: "invalid" },
      ],
    });
    const outcome = await Effect.runPromise(
      runReviewPipeline({
        reviewId: ReviewId.make("id"),
        files,
        filesOmitted: 1,
        settings: {
          ...defaultReviewSettings(),
          verifierModelSelection: { ...selection, model: "verifier" },
        },
        mode,
        budget: "medium",
        selection,
        instructions: "look here",
        guidelines: "rules",
        signal: new AbortController().signal,
        progress: () => {},
        source: () => Effect.succeed("current source"),
        run: (call) => {
          calls.push(call);
          if (call.role !== "verify") return Effect.succeed(reply);
          return Effect.succeed(
            JSON.stringify({
              verdicts: [
                { index: 0, status: "verified", evidence: "leads to null" },
                { index: 1, status: "refuted", evidence: "guarded" },
                ...(mode === "deep" ? [{ index: 2, status: "verified", evidence: "minor" }] : []),
              ],
            }),
          );
        },
      }),
    );
    expect(calls.map((call) => call.role)).toEqual(
      mode === "spark"
        ? ["review"]
        : mode === "flash"
          ? ["review", "verify"]
          : ["review", "review", "hunt", "verify"],
    );
    expect(outcome.metrics.modelCalls).toBe(calls.length);
    expect(outcome.metrics.filesOmitted).toBe(1);
    if (mode === "spark") {
      expect(calls[0]?.selection.effort).toBe("low");
      expect(outcome.findings).toHaveLength(2);
      expect(outcome.findings[0]?.verificationStatus).toBe("unverified");
    } else {
      expect(calls.at(-1)?.selection.model).toBe("verifier");
      expect(calls.at(-1)?.prompt).toContain("current source");
      expect(outcome.findings).toHaveLength(1);
      expect(outcome.findings[0]).toMatchObject({
        filePath: "a.ts",
        verificationStatus: "verified",
        verificationNote: "leads to null",
      });
      expect(outcome.metrics.candidatesRefuted).toBe(1);
      expect(outcome.summary).toContain("Unexpected null");
    }
  });
}

it("resolves an explicit model first and otherwise uses the first ready provider's default", async () => {
  const ready = {
    id: ProviderId.make("ready"),
    kind: "codex",
    name: "Test",
    enabled: true,
    status: "ready",
    binaryPath: "",
    launchArgs: "",
    checkedAt: new Date().toISOString(),
    models: [
      { slug: "other", name: "Other", efforts: [] },
      { slug: "default", name: "Default", efforts: [], isDefault: true },
    ],
  } as const;
  const listSnapshots = () =>
    Effect.succeed([{ ...ready, status: "probing" as const, defaultModel: "not-ready" }, ready]);
  expect(await Effect.runPromise(resolveModel({ listSnapshots }, null))).toEqual({
    model: "default",
    providerId: ready.id,
    providerKind: "codex",
  });
  const preferred = { model: "preferred", providerId: ready.id, providerKind: "codex" } as const;
  expect(await Effect.runPromise(resolveModel({ listSnapshots }, preferred))).toEqual(preferred);
});
