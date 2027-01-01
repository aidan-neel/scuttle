import type { ProposeSwarmRequest, SwarmPattern } from "@scuttle/contracts";

export type CaptainSlashCommand =
  | { kind: "side"; prompt: string }
  | { kind: "fork"; mode: "full" | "summary"; prompt: string }
  | {
      kind: "goal";
      rawArgs: string;
      key?: string;
      target?: number;
      unit?: string;
      direction?: "higher" | "lower";
      title: string;
    }
  | {
      kind: "swarm";
      pattern: SwarmPattern;
      workers?: number;
      maxBudgetUsd?: number;
      brief: string;
    };

function parseGoal(rawArgs: string): CaptainSlashCommand {
  const match = /^([\w.-]+)\s*([<>])=?\s*(-?(?:\d+\.?\d*|\.\d+))([^\s\d]*)?(?:\s+(.+))?$/s.exec(
    rawArgs,
  );
  const key = match?.[1];
  const target = Number(match?.[3]);
  if (!match || !key || !Number.isFinite(target)) return { kind: "goal", rawArgs, title: rawArgs };
  return {
    kind: "goal",
    rawArgs,
    key,
    target,
    ...(match[4] && { unit: match[4] }),
    direction: match[2] === "<" ? "lower" : "higher",
    title: match[5] ?? key,
  };
}

function parseSwarm(args: string): CaptainSlashCommand | null {
  const pattern = args.split(/\s/, 1)[0];
  if (pattern !== "hillclimb" && pattern !== "sweep" && pattern !== "build") return null;
  let brief = args.slice(pattern.length).trimStart();
  const options: { workers?: number; maxBudgetUsd?: number } = {};
  while (brief.startsWith("--")) {
    const flag = /^--(workers|budget)(?:\s+|=)(\d+(?:\.\d+)?)(?:\s+|$)/.exec(brief);
    if (!flag) return null;
    const value = Number(flag[2]);
    if (flag[1] === "workers") {
      if (options.workers !== undefined || !Number.isSafeInteger(value) || value < 1) return null;
      options.workers = value;
    } else {
      if (options.maxBudgetUsd !== undefined || !Number.isFinite(value)) return null;
      options.maxBudgetUsd = value;
    }
    brief = brief.slice(flag[0].length);
  }
  return { kind: "swarm", pattern, ...options, brief };
}

export function parseCaptainSlashCommand(text: string): CaptainSlashCommand | null {
  const input = text.trim();
  const command = input.split(/\s/, 1)[0];
  if (!command?.startsWith("/")) return null;
  const prompt = input.slice(command.length).trimStart();
  switch (command) {
    case "/side":
      return { kind: "side", prompt };
    case "/fork":
    case "/fork-summary":
      return { kind: "fork", mode: command === "/fork" ? "full" : "summary", prompt };
    case "/goal":
      return parseGoal(prompt);
    case "/swarm":
      return parseSwarm(prompt);
    default:
      return null;
  }
}

export function formatSwarmProposalBullets({
  pattern,
  plannedWorkers,
  maxBudgetUsd,
  maxTurnsPerWorker,
  models,
}: ProposeSwarmRequest) {
  const names = [...new Set(models.map(({ model }) => model))];
  return [
    `${pattern} · ${plannedWorkers} worker${plannedWorkers === 1 ? "" : "s"}`,
    names.join(", ") || "Default model",
    [
      maxBudgetUsd === null ? "No budget cap" : `$${maxBudgetUsd} cap`,
      maxTurnsPerWorker === null ? "No turn cap" : `${maxTurnsPerWorker} turns per worker`,
    ].join(" · "),
  ];
}
