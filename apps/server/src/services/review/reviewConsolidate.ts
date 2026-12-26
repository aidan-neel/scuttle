import {
  ReviewCategory,
  ReviewSeverity,
  type ReviewDiffFile,
  type ReviewFinding,
} from "@scuttle/contracts";
import { ReviewFindingId, type ReviewId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { changedLines } from "./reviewDiff.ts";

const text = Schema.String.check(Schema.isMinLength(1));
export const ModelCandidate = Schema.Struct({
  severity: ReviewSeverity,
  category: ReviewCategory,
  title: text,
  summary: text,
  filePath: text,
  startLine: Schema.Int,
  endLine: Schema.optionalKey(Schema.Int),
  evidenceKind: Schema.Literals(["traced", "repo-rule"]),
  evidence: text,
  suggestedPatch: Schema.optionalKey(text),
});
export type Candidate = Omit<typeof ModelCandidate.Type, "evidenceKind"> & {
  readonly evidenceKind: "traced" | "repo-rule" | "detector";
};
export const priority = { high: 4, medium: 3, low: 2, info: 1 };

export const anchorCandidates = (files: readonly ReviewDiffFile[], items: readonly Candidate[]) => {
  const changed = new Map(
    files.map((file) => [
      file.path,
      new Set(Array.from(changedLines(file.patch), (change) => change.line)),
    ]),
  );
  return items.filter((item) => {
    const lines = changed.get(item.filePath);
    const end = item.endLine ?? item.startLine;
    return (
      lines?.has(item.startLine) &&
      end >= item.startLine &&
      lines.has(end) &&
      item.evidence.trim() &&
      item.title.trim()
    );
  });
};

export const toFinding = (reviewId: ReviewId, item: Candidate): ReviewFinding => {
  const now = new Date().toISOString();
  return {
    ...item,
    id: ReviewFindingId.make(crypto.randomUUID()),
    reviewId,
    verificationStatus: "unverified",
    state: "open",
    createdAt: now,
    updatedAt: now,
  };
};

export const consolidate = (items: readonly ReviewFinding[], reportLow: boolean) => {
  const findings: ReviewFinding[] = [];
  const sorted = items
    .filter(
      (item) =>
        item.verificationStatus !== "refuted" &&
        (reportLow || priority[item.severity] >= priority.medium),
    )
    .sort(
      (a, b) =>
        Number(b.verificationStatus === "verified") - Number(a.verificationStatus === "verified") ||
        priority[b.severity] - priority[a.severity] ||
        a.filePath.localeCompare(b.filePath) ||
        (a.startLine ?? 0) - (b.startLine ?? 0),
    );
  for (const item of sorted) {
    if (
      findings.some(
        (other) =>
          other.filePath === item.filePath &&
          (other.category === item.category ||
            other.title.toLowerCase() === item.title.toLowerCase()) &&
          (other.startLine ?? 0) <= (item.endLine ?? item.startLine ?? 0) &&
          (item.startLine ?? 0) <= (other.endLine ?? other.startLine ?? 0),
      )
    )
      continue;
    findings.push(item);
  }
  return findings.sort((a, b) => priority[b.severity] - priority[a.severity]);
};

export const findingCounts = (items: readonly ReviewFinding[]) => {
  const open = items.filter((item) => item.state === "open");
  const counts = { high: 0, medium: 0, low: 0, info: 0, total: open.length };
  for (const item of open) counts[item.severity]++;
  return counts;
};

export const executiveSummary = (
  findings: readonly ReviewFinding[],
  files: number,
  omitted: number,
) => {
  const coverage = `Reviewed ${files} file${files === 1 ? "" : "s"}.${omitted ? ` Omitted ${omitted}.` : ""}`;
  if (files === 0) return `No changes to review. ${coverage}`;
  if (!findings.length) return `${coverage} No reportable findings.`;
  const top = findings
    .slice(0, 3)
    .map((f) => `${f.title} (${f.filePath}#${f.startLine})`)
    .join(" · ");
  return `${coverage} ${findings.length} finding${findings.length === 1 ? "" : "s"}. ${top}`;
};
