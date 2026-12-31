import { isRecord } from "./json.ts";

const REVIEW_PROMPT = "Review supplied data only.";
const VERIFY_PROMPT = "one verdict per input index";

const firstAddedLine = (prompt: string) => {
  let path: string | null = null;
  let line = 0;
  for (const text of prompt.split("\n")) {
    const file = /^\+\+\+ b\/(src\/(?!contracts\/).+)$/.exec(text);
    const hunk = /^@@ -\S+ \+(\d+)/.exec(text);
    if (text.startsWith("+++ ")) path = file?.[1] ?? null;
    else if (hunk?.[1] !== undefined) line = Number(hunk[1]);
    else if (path !== null && line > 0 && text.startsWith("+")) return { path, line };
    else if (!text.startsWith("-")) line += 1;
  }
  return null;
};

const claimCount = (prompt: string): number => {
  for (const line of prompt.split("\n")) {
    if (!line.startsWith('{"guidelines"')) continue;
    const parsed: unknown = JSON.parse(line);
    if (isRecord(parsed) && Array.isArray(parsed.claims)) return parsed.claims.length;
  }
  return 0;
};

/** Answers a review prompt the way a real reviewer does, with one finding it then confirms. */
export const fakeReview = (prompt: string): string | null => {
  if (!prompt.includes(REVIEW_PROMPT)) return null;
  if (prompt.includes(VERIFY_PROMPT)) {
    const verdicts = Array.from({ length: claimCount(prompt) }, (_, index) => ({
      index,
      status: "verified",
      evidence: "The loop has no upper bound on the delay.",
    }));
    return JSON.stringify({ verdicts });
  }
  const added = firstAddedLine(prompt);
  if (added === null) return JSON.stringify({ findings: [] });

  return JSON.stringify({
    findings: [
      {
        title: "Retry delay grows without a cap",
        summary: "A long outage pushes the wait past an hour.",
        category: "logic",
        severity: "medium",
        filePath: added.path,
        startLine: added.line,
        evidenceKind: "traced",
        evidence: "Each attempt doubles the delay and nothing limits it.",
      },
    ],
  });
};
