import type { CreateGoalRequest, SwarmPattern } from "@scuttle/contracts";

export type CaptainCommand =
  | { readonly kind: "side-chat"; readonly prompt: string }
  | { readonly kind: "fork"; readonly summary: boolean; readonly prompt: string }
  | { readonly kind: "goal"; readonly goal: CreateGoalRequest }
  | {
      readonly kind: "swarm";
      readonly pattern: SwarmPattern;
      readonly workers: number | null;
      readonly budgetUsd: number | null;
      readonly title: string;
      readonly brief: string;
    }
  | { readonly kind: "invalid"; readonly message: string };

const COMMAND = /^\/(side|fork-summary|fork|goal|swarm)(?:\s+([\s\S]*))?$/;
const METRIC = /^([\w.-]+)\s*([<>])=?\s*(-?(?:\d+\.?\d*|\.\d+))([^\s\d]*)?(?:\s+(.+))?$/s;
const FLAG = /^--(workers|budget)(?:\s+|=)(\d+(?:\.\d+)?)(?:\s+|$)/;
const PATTERN = /^(hillclimb|sweep|build)(?:\s+|$)/;
const GOAL_USAGE = "Write a goal, like /goal bundle_kb < 200.";
const SWARM_USAGE = "Write a brief, like /swarm build --workers 3 Add tests.";
const MAX_TITLE = 80;
const MAX_KEY = 40;

const firstLine = (text: string) => {
  const line = text.split("\n", 1)[0]?.trim() ?? "";
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
};

const keyFrom = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_KEY)
    .replace(/^-+|-+$/g, "") || "goal";

const parseGoal = (text: string): CaptainCommand => {
  if (text === "") return { kind: "invalid", message: GOAL_USAGE };
  const match = METRIC.exec(text);
  const key = match?.[1];
  if (match === null || key === undefined) {
    return { kind: "goal", goal: { key: keyFrom(text), title: text, kind: "outcome" } };
  }
  const unit = match[4] ?? "";
  return {
    kind: "goal",
    goal: {
      key,
      title: match[5]?.trim() || key,
      kind: "metric",
      metricName: key,
      direction: match[2] === "<" ? "lower" : "higher",
      targetValue: Number(match[3]),
      ...(unit !== "" && { unit }),
    },
  };
};

const patternOf = (word: string | undefined): SwarmPattern =>
  word === "hillclimb" || word === "sweep" ? word : "build";

const parseSwarm = (text: string): CaptainCommand => {
  const named = PATTERN.exec(text);
  let rest = text.slice(named?.[0].length ?? 0);
  const flags = new Map<string, number>();
  for (let flag = FLAG.exec(rest); flag !== null; flag = FLAG.exec(rest)) {
    const name = flag[1] ?? "";
    if (flags.has(name)) return { kind: "invalid", message: SWARM_USAGE };
    flags.set(name, Number(flag[2]));
    rest = rest.slice(flag[0].length);
  }
  const workers = flags.get("workers") ?? null;
  const brief = rest.trim();
  const badWorkers = workers !== null && (!Number.isInteger(workers) || workers < 1);
  if (brief === "" || brief.startsWith("--") || badWorkers) {
    return { kind: "invalid", message: SWARM_USAGE };
  }
  return {
    kind: "swarm",
    pattern: patternOf(named?.[1]),
    workers,
    budgetUsd: flags.get("budget") ?? null,
    title: firstLine(brief),
    brief,
  };
};

/** Null when the message is not one of these commands and should be sent as usual. */
export const parseCaptainCommand = (message: string): CaptainCommand | null => {
  const match = COMMAND.exec(message.trim());
  if (match === null) return null;
  const text = match[2]?.trim() ?? "";
  switch (match[1]) {
    case "side":
      return { kind: "side-chat", prompt: text };
    case "fork":
      return { kind: "fork", summary: false, prompt: text };
    case "fork-summary":
      return { kind: "fork", summary: true, prompt: text };
    case "goal":
      return parseGoal(text);
    case "swarm":
      return parseSwarm(text);
    default:
      return null;
  }
};
