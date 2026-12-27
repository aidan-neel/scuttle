import type { ReviewDiffFile } from "@scuttle/contracts";
import { redactSecrets as redactForgeSecrets } from "../gitForge/redact.ts";
import type { Candidate } from "./reviewConsolidate.ts";
import { changedLines } from "./reviewDiff.ts";

const secretPattern =
  /(?:\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[pousr]_[\w]{24,}|\bsk-[\w-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:password|api[_-]?key|secret|access[_-]?token|auth[_-]?token)\s*[:=]\s*["'][^"'\s]{8,}["'])/gi;
export const redactSecrets = (text: string) =>
  redactForgeSecrets(text.replace(secretPattern, "[REDACTED CREDENTIAL]"));

export const detectFindings = (files: readonly ReviewDiffFile[]) => {
  const items: Candidate[] = [];
  for (const file of files) {
    const changes = [...changedLines(file.patch)];
    for (const [i, { line, text }] of changes.entries()) {
      const add = (
        category: Candidate["category"],
        severity: Candidate["severity"],
        title: string,
        summary: string,
      ) =>
        items.push({
          category,
          severity,
          title,
          summary,
          filePath: file.path,
          startLine: line,
          evidenceKind: "detector",
          evidence: `${file.path}#${line} ${title}`,
        });
      if (
        /(?:\b(?:it|test|describe|suite|context)\.skip\b|\b(?:xit|xdescribe|xtest)\s*\(|pytest\.mark\.skip\b|#\s*\[ignore\b)/.test(
          text,
        )
      )
        add(
          "test",
          "medium",
          "Test disabled",
          "The changed test will no longer run in the normal suite.",
        );
      if (/^\s*(?:<{7}|={7}|>{7}|\|{7})(?:\s|$)/.test(text))
        add(
          "bug",
          "high",
          "Unresolved merge marker",
          "Resolve the conflicting changes before merging.",
        );
      if (
        redactSecrets(text) !== text ||
        text.includes("[REDACTED CREDENTIAL]") ||
        text.includes("[redacted]")
      )
        add(
          "security",
          "high",
          "Possible hardcoded credential",
          "Remove the literal and load it from a secret store.",
        );
      const next = changes[i + 1];
      if (
        /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(text) ||
        (/\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/.test(text) &&
          next?.line === line + 1 &&
          /^\s*\}/.test(next.text))
      )
        add(
          "logic",
          "medium",
          "Exception silently discarded",
          "An empty catch hides failures from the caller.",
        );
      if (/\bdebugger\s*;|\bbreakpoint\s*\(\s*\)/.test(text))
        add(
          "bug",
          "medium",
          "Debug breakpoint left in code",
          "Execution can pause when this path runs.",
        );
    }
  }
  return items;
};
