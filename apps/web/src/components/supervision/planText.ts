import type { PlanScope, PlanStep } from "./planCheckpoint.ts";

const LINE_PREFIX = /^(\s*(?:(?:[-*+]|\d+[.)])\s+|#{1,6}\s+)?)(.*)$/;
const NUMBERED = /^(\s*)\d+([.)])/;
const PATH = /(?:[\w@.-]+\/)+[\w@.[\]$-]*\w\.[a-z]\w{0,5}\b|`[\w@.-]+\.[a-z]\w{0,5}`/gi;
const URL = /\bhttps?:\/\/\S+/gi;
const WORKERS = /\b(\d{1,2})\s+(?:parallel\s+)?(?:workers?|subagents?|sub-agents?)\b/gi;

interface PlanLine extends PlanStep {
  /** Indent and Markdown marker, kept out of the field and put back when the plan is sent. */
  readonly prefix: string;
}

export interface ParsedPlan {
  /** The Markdown as the agent wrote it. */
  readonly source: string;
  readonly lines: ReadonlyArray<PlanLine>;
  readonly scope: PlanScope;
}

/** What a plan says it touches: the files it names and the largest worker count it gives. */
const planScope = (text: string): PlanScope => {
  const prose = text.replace(URL, "");
  const files = new Set([...prose.matchAll(PATH)].map(([path]) => path.replaceAll("`", "")));
  const workers = [...prose.matchAll(WORKERS)].map(([, count]) => Number(count));
  return { files: files.size, workers: Math.max(0, ...workers) };
};

const lineKind = (prefix: string): PlanStep["kind"] => {
  if (prefix.includes("#")) return "heading";
  return /^\s/.test(prefix) ? "detail" : "step";
};

export const parsePlan = (text: string): ParsedPlan => ({
  source: text,
  lines: text.split("\n").flatMap((line, index) => {
    const [, prefix = "", content = ""] = LINE_PREFIX.exec(line) ?? [];
    const text = content.trim();
    return text === "" ? [] : [{ id: `line-${index}`, kind: lineKind(prefix), prefix, text }];
  }),
  scope: planScope(text),
});

const isUnchanged = (lines: ReadonlyArray<PlanLine>, steps: ReadonlyArray<PlanStep>) =>
  lines.length === steps.length &&
  lines.every(({ id, text }, index) => steps[index]?.id === id && steps[index].text === text);

/** The plan as Markdown again, or null when the reader changed nothing. */
export const editedPlan = (
  { lines }: Pick<ParsedPlan, "lines">,
  steps: ReadonlyArray<PlanStep>,
): string | null => {
  if (isUnchanged(lines, steps)) return null;
  let previous = "- ";
  let number = 0;

  return steps
    .map(({ id, text }) => {
      const prefix = lines.find((line) => line.id === id)?.prefix ?? previous;
      if (prefix.includes("#")) {
        previous = "- ";
        number = 0;
        return `\n${prefix}${text}\n`;
      }
      previous = prefix;
      const numbered = NUMBERED.exec(prefix);
      if (numbered === null || numbered[1] !== "") return `${prefix}${text}`;
      number += 1;
      return `${number}${numbered[2]} ${text}`;
    })
    .join("\n")
    .trim();
};
