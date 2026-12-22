import { EffortLevel, type ProviderModel } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { getBuiltInProviderSpec } from "./catalog.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { killProcessTree } from "./processTree.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";

// The Agent SDK's initialize reply includes both the selectable models and sign-in state.
const request = {
  type: "control_request",
  request_id: "models",
  request: { subtype: "initialize" },
};

export const initializeClaude = async (
  command: string,
  env: Record<string, string>,
  signal: AbortSignal,
) => {
  const target = resolveSpawnTarget(command, [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--safe-mode",
    "--strict-mcp-config",
  ]);
  const proc = Bun.spawn([target.command, ...target.args], {
    env,
    stdin: Buffer.from(JSON.stringify(request) + "\n"),
    stdout: "pipe",
    stderr: "pipe",
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  const abort = () => killProcessTree(proc, "SIGKILL");
  signal.addEventListener("abort", abort, { once: true });
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(safeErrorLine(stderr) || "Claude exited with status " + code);
    return stdout;
  } finally {
    signal.removeEventListener("abort", abort);
  }
};

const modelId = Schema.String.check(Schema.isPattern(/^[^\s-]\S*$/));
const modelInfo = Schema.Struct({
  value: modelId,
  resolvedModel: Schema.optionalKey(modelId),
  displayName: Schema.optionalKey(Schema.String),
  supportsEffort: Schema.optionalKey(Schema.Boolean),
  supportedEffortLevels: Schema.optionalKey(Schema.Array(EffortLevel)),
});

const decodeControl = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literal("control_response"),
      response: Schema.Struct({
        request_id: Schema.Literal(request.request_id),
        subtype: Schema.String,
        error: Schema.optionalKey(Schema.String),
        response: Schema.optionalKey(Schema.Unknown),
      }),
    }),
  ),
);

const decodeCatalog = Schema.decodeUnknownOption(
  Schema.Struct({
    models: Schema.NonEmptyArray(modelInfo),
    account: Schema.optionalKey(
      Schema.Struct({
        tokenSource: Schema.optionalKey(Schema.String),
        apiKeySource: Schema.optionalKey(Schema.String),
        apiProvider: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
);

const fallback = getBuiltInProviderSpec("claude").fallbackModels;

const version = (slug: string) => {
  const match = /^(?:claude-)?(opus|sonnet|haiku|fable)\b(?:-(\d+)(?:-(\d{1,2})\b)?)?/.exec(slug);
  if (!match) return;
  return { family: match[1], major: Number(match[2] ?? 0), minor: Number(match[3] ?? 0) };
};

const closestModel = (slug: string) => {
  const wanted = version(slug);
  if (!wanted) return;
  let closest: ProviderModel | undefined;
  let distance = Infinity;
  for (const model of fallback) {
    const candidate = version(model.slug);
    if (!candidate || candidate.family !== wanted.family) continue;
    if (!wanted.major) return model;
    const diff =
      Math.abs(candidate.major - wanted.major) * 100 + Math.abs(candidate.minor - wanted.minor);
    if (diff < distance) {
      closest = model;
      distance = diff;
    }
  }
  return closest;
};

const displayName = (slug: string) =>
  slug
    .replace(/-\d{8}$/, "")
    .replace(/(\d+)-(\d+)$/, "$1.$2")
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const toModel = (slug: string, row: typeof modelInfo.Type): ProviderModel => {
  const exact = fallback.find((model) => model.slug === slug);
  const reference = exact ?? closestModel(slug);
  const efforts =
    row.supportsEffort === false ? [] : (row.supportedEffortLevels ?? reference?.efforts ?? []);
  const preferred = reference?.defaultEffort ?? "high";
  const defaultEffort = efforts.includes(preferred) ? preferred : efforts[0];
  return {
    slug,
    name: row.displayName?.trim() || exact?.name || displayName(slug),
    efforts,
    ...(defaultEffort ? { defaultEffort } : {}),
    ...(exact?.isDefault ? { isDefault: true } : {}),
  };
};

export const readClaudeModels = (stdout: string) => {
  for (const line of stdout.split("\n")) {
    const decoded = decodeControl(line);
    if (decoded._tag === "None") continue;
    const reply = decoded.value.response;
    if (reply.subtype !== "success") throw new Error(reply.error || "Claude initialization failed");
    const catalog = decodeCatalog(reply.response);
    if (catalog._tag === "None") throw new Error("Invalid or empty Claude model catalog");
    const { account, models } = catalog.value;
    if (
      account?.tokenSource === "none" &&
      (!account.apiKeySource || account.apiKeySource === "none") &&
      (!account.apiProvider || account.apiProvider === "firstParty")
    )
      return null;

    const unique = new Map<string, ProviderModel>();
    for (const row of models) {
      const slug = row.resolvedModel ?? row.value;
      if (slug === "default" || (row.value === "default" && unique.has(slug))) continue;
      unique.set(slug, toModel(slug, row));
    }
    if (!unique.size) throw new Error("No selectable Claude models");
    const preferred = fallback.find((model) => model.isDefault);
    if (preferred && !unique.has(preferred.slug)) unique.set(preferred.slug, preferred);
    return [...unique.values()];
  }
  throw new Error("Missing Claude initialization response");
};
