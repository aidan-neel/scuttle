import type { ProofCheck, ProofCheckKind } from "@scuttle/contracts";
import { CHECK_LABEL } from "@/components/reviews/proofModel.ts";
import { formatElapsedSeconds } from "@/lib/format.ts";

export interface ProofStep {
  readonly kind: ProofCheckKind;
  readonly label: string;
  readonly status: ProofCheck["status"];
  readonly result: string;
}

const KINDS: ReadonlyArray<ProofCheckKind> = ["typecheck", "lint", "test"];

const WORST_FIRST: ReadonlyArray<ProofCheck["status"]> = [
  "failed",
  "timed-out",
  "running",
  "pending",
  "passed",
];

/** Jest and Vitest also count files on their own line, so their `Tests` line is read first. */
const testCount = (excerpt: string, outcome: "pass" | "fail"): number | null => {
  const count = `(\\d[\\d,]*) ${outcome}(?:ed)?\\b`;
  const match =
    new RegExp(`^\\s*Tests:?\\s.*?${count}`, "m").exec(excerpt) ??
    new RegExp(`\\b${count}`).exec(excerpt);
  return match?.[1] === undefined ? null : Number(match[1].replaceAll(",", ""));
};

const totalTests = (checks: ReadonlyArray<ProofCheck>, outcome: "pass" | "fail") => {
  const counts = checks.map(({ excerpt }) => testCount(excerpt, outcome));
  return counts.every((count) => count !== null)
    ? counts.reduce((total, count) => total + count, 0)
    : null;
};

const elapsed = (checks: ReadonlyArray<ProofCheck>) =>
  checks.every((check) => check.durationMs === undefined)
    ? ""
    : formatElapsedSeconds(checks.reduce((total, check) => total + (check.durationMs ?? 0), 0));

const resultOf = (
  kind: ProofCheckKind,
  status: ProofCheck["status"],
  checks: ReadonlyArray<ProofCheck>,
): string => {
  switch (status) {
    case "pending":
      return "Waiting";
    case "running":
      return "Running";
    case "timed-out":
      return "Timed out";
    case "failed": {
      const broken = checks.filter((check) => check.status === "failed");
      const failed = kind === "test" ? totalTests(broken, "fail") : null;
      return failed === null || failed === 0 ? "Failed" : `${failed.toLocaleString("en")} failed`;
    }
    case "passed": {
      const passed = kind === "test" ? totalTests(checks, "pass") : null;
      return passed === null ? elapsed(checks) : `${passed.toLocaleString("en")} passed`;
    }
  }
};

/** One step per kind of check, whatever number of packages it ran in. The worst run decides it. */
export const proofSteps = (checks: ReadonlyArray<ProofCheck>): ReadonlyArray<ProofStep> =>
  KINDS.flatMap((kind) => {
    const ran = checks.filter((check) => check.kind === kind);
    const status = WORST_FIRST.find((worst) => ran.some((check) => check.status === worst));
    return status === undefined
      ? []
      : [{ kind, label: CHECK_LABEL[kind], status, result: resultOf(kind, status, ran) }];
  });
