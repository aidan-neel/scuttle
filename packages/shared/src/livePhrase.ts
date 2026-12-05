const MAX_PHRASE = 56;
const MAX_TAIL_LINE = 160;
const GENERIC_COMMAND_LABEL = "Running a script";
const RUNNER_VERBS = new Set(["run", "exec", "x", "dlx", "test"]);
const RUNNERS = new Set(["bun", "bunx", "npm", "npx", "pnpm", "yarn", "uv", "cargo", "go", "make"]);
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
// oxlint-disable-next-line no-control-regex -- matches terminal escape sequences in command output.
const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;

const DELEGATION_PHRASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/scuttle[ _]delegate[ _]task/i, "Starting a worker"],
  [/scuttle[ _]task[ _]status/i, "Checking on workers"],
  [/scuttle[ _]task[ _]steer/i, "Steering a worker"],
  [/scuttle[ _]task[ _]message/i, "Messaging a worker"],
  [/scuttle[ _]task[ _]answer/i, "Answering a worker"],
  [/scuttle[ _]task[ _]cancel/i, "Stopping a worker"],
  [/scuttle[ _]ask[ _]parent/i, "Asking the Lead"],
  [/scuttle[ _]ask[ _]user/i, "Asking you"],
  [/scuttle[ _]pr[ _]watch/i, "Watching CI"],
];

export interface LiveToolInput {
  readonly activityKind: string;
  readonly activeLabel: string;
  readonly detail?: string | undefined;
}

export interface LiveToolPhrase {
  readonly phrase: string;
  readonly note?: string | undefined;
}

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

const basename = (path: string): string => {
  const parts = path.replaceAll("\\", "/").split("/").filter(Boolean);
  return parts.at(-1) ?? path;
};

const lastSegment = (command: string): string => {
  const segments = command.split(/\s*(?:&&|\|\||;)\s*/).filter((part) => part.trim().length > 0);
  const meaningful = segments.filter((part) => !/^(?:cd|export|set|source)\b/.test(part.trim()));
  return (meaningful.at(-1) ?? segments.at(-1) ?? command).trim();
};

/** `cd web && FOO=1 bun run check --watch` → `bun run check`. */
export const commandSummary = (command: string): string => {
  const words = lastSegment(command.replace(/\s+/g, " ").trim())
    .split(" ")
    .filter((word) => !ENV_ASSIGNMENT.test(word));
  const [program = "", second, third] = words;
  const tool = basename(program);
  if (second === undefined || second.startsWith("-")) return clip(tool, 40);
  const takesThird = RUNNERS.has(tool) && RUNNER_VERBS.has(second) && third !== undefined;
  const picked = takesThird && !third.startsWith("-") ? [tool, second, third] : [tool, second];
  return clip(picked.join(" "), 40);
};

const delegationPhrase = (label: string): string | undefined =>
  DELEGATION_PHRASES.find(([pattern]) => pattern.test(label))?.[1];

const filePhrase = (activeLabel: string, detail: string | undefined): string => {
  if (detail === undefined) return activeLabel;
  const verb = activeLabel.split(" ")[0] ?? "Reading";
  return `${verb} ${basename(detail)}`;
};

/** Turns a recorded tool call into the short present-tense phrase the presence line shows. */
export const liveToolPhrase = ({
  activityKind,
  activeLabel,
  detail,
}: LiveToolInput): LiveToolPhrase => {
  const delegation = delegationPhrase(activeLabel);
  if (delegation !== undefined) return { phrase: delegation };
  if (activityKind === "command") {
    if (detail === undefined || detail.trim().length === 0)
      return { phrase: clip(activeLabel, MAX_PHRASE) };
    const phrase = `Running ${commandSummary(detail)}`;
    const described = activeLabel !== GENERIC_COMMAND_LABEL && activeLabel !== phrase;
    return described ? { phrase, note: clip(activeLabel, MAX_PHRASE) } : { phrase };
  }
  if (activityKind === "file") return { phrase: clip(filePhrase(activeLabel, detail), MAX_PHRASE) };
  return { phrase: clip(activeLabel, MAX_PHRASE) };
};

export const approvalPhrase = (kind: "permission" | "question", title: string): string => {
  const subject = title.trim();
  if (kind === "question") return "Waiting for your answer";
  return subject.length === 0
    ? "Waiting for your OK"
    : clip(`Waiting for your OK · ${subject}`, MAX_PHRASE);
};

/** One printable output line: escapes stripped, carriage-return redraws collapsed, length bounded. */
export const cleanOutputLine = (raw: string): string => {
  const redrawn =
    raw
      .split("\r")
      .filter((part) => part.length > 0)
      .at(-1) ?? "";
  return clip(redrawn.replace(ANSI_ESCAPE, "").trimEnd(), MAX_TAIL_LINE);
};
