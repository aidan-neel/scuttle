const MAX_PHRASE = 56;
const MAX_TAIL_LINE = 160;
const GENERIC_COMMAND_LABEL = "Running a script";
const RUNNER_VERBS = new Set(["run", "exec", "x", "dlx", "test"]);
const RUNNERS = new Set(["bun", "bunx", "npm", "npx", "pnpm", "yarn", "uv", "cargo", "go", "make"]);
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
const QUOTED_WORD = /^(['"])(.*)\1$/;
const SHELL_WRAPPER =
  /^(?:\S*\/)?(?:ba|z|da|k)?sh(?:\s+-[A-Za-z]+)*?\s+-[A-Za-z]*c[A-Za-z]*\s+([\s\S]+)$/;
const SHELL_KEYWORD_PREFIX = /^(?:(?:do|then|else|\{)\s+|\(\s*)+/;
const SHELL_STRUCTURE =
  /^(?:done|fi|esac|then|do|else|for|while|until|if|elif|case|select|[{}()])(?:\s.*)?$/;
const SETUP_COMMAND = /^(?:cd|export|set|source)\b/;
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

const INTERNAL_TOOL_PHRASES: ReadonlyMap<string, string> = new Map([
  ["ToolSearch", "Searching tools"],
  ["TodoWrite", "Updating the plan"],
  ["update plan", "Updating the plan"],
  ["Task", "Starting a subagent"],
  ["Agent", "Starting a subagent"],
  ["Skill", "Loading a skill"],
  ["BashOutput", "Checking command output"],
  ["KillShell", "Stopping a command"],
  ["ExitPlanMode", "Sharing the plan"],
  ["AskUserQuestion", "Asking you"],
]);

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

const unwrapShell = (command: string): string => {
  const script = SHELL_WRAPPER.exec(command.trim())?.[1]?.trim();
  if (script === undefined) return command;
  const quote = script[0];
  if (quote !== "'" && quote !== '"') return script;
  const close = script.indexOf(quote, 1);
  return close === -1 ? script.slice(1) : script.slice(1, close);
};

const lastSegment = (command: string): string => {
  const segments = unwrapShell(command)
    .split(/\s*(?:&&|\|\||;)\s*/)
    .map((part) =>
      part
        .trim()
        .replace(SHELL_KEYWORD_PREFIX, "")
        .replace(/\s*\)+$/, ""),
    )
    .filter((part) => part.length > 0 && !SHELL_STRUCTURE.test(part));
  const meaningful = segments.filter((part) => !SETUP_COMMAND.test(part));
  return meaningful.at(-1) ?? segments.at(-1) ?? command.trim();
};

const unquote = (word: string) => word.replace(QUOTED_WORD, "$2");

const isSubcommand = (word: string) => !word.startsWith("-") && !/['"`]/.test(word);

/** `cd web && FOO=1 bun run check --watch` → `bun run check`. */
export const commandSummary = (command: string): string => {
  const words = lastSegment(command.replace(/\s+/g, " ").trim())
    .split(" ")
    .filter((word) => !ENV_ASSIGNMENT.test(word))
    .map(unquote);
  const [program = "", second, third] = words;
  const tool = basename(program);
  if (second === undefined || !isSubcommand(second)) return clip(tool, 40);
  const takesThird = RUNNERS.has(tool) && RUNNER_VERBS.has(second);
  const picked =
    takesThird && third !== undefined && isSubcommand(third)
      ? [tool, second, third]
      : [tool, second];
  return clip(picked.join(" "), 40);
};

const delegationPhrase = (label: string): string | undefined =>
  DELEGATION_PHRASES.find(([pattern]) => pattern.test(label))?.[1];

const internalToolPhrase = (label: string): string | undefined =>
  INTERNAL_TOOL_PHRASES.get(label.replace(/^Running\s+/, "").trim());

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
  const internal = activityKind === "tool" ? internalToolPhrase(activeLabel) : undefined;
  return { phrase: internal ?? clip(activeLabel, MAX_PHRASE) };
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
