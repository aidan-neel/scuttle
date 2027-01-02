import { orderedServers, orderedEntries } from "./mcpOrder.ts";
import type {
  EffortLevel,
  ExternalMcpServer,
  ProviderModel,
  UserInputQuestion,
} from "@scuttle/contracts";
import { SEND_TO_USER_TOOL } from "../mcp/speechMcpTools.ts";
import { ALL_EFFORT_LEVELS, tokenizeLaunchArgs } from "./catalog.ts";
import { asString, isObject, parseQuestionOptions } from "./guards.ts";
import type { ResolvedProviderRuntime } from "./shadowHomes.ts";
import { presentToolActivity } from "./toolLabel.ts";
import {
  type ApprovalDecision,
  filterImageAttachments,
  type HarnessTurnInput,
  type ResolvedAttachment,
  SCUTTLE_MCP_TOOL_TIMEOUT_SEC,
  toBase64,
} from "./types.ts";

const toEffort = (value: unknown) => ALL_EFFORT_LEVELS.find((level) => level === value);

export const parseCodexModels = (raw: unknown): ReadonlyArray<ProviderModel> => {
  if (!isObject(raw)) return [];
  const list = Array.isArray(raw.data) ? raw.data : Array.isArray(raw.models) ? raw.models : [];
  const models: ProviderModel[] = [];
  for (const entry of list) {
    if (!isObject(entry) || entry.hidden === true) continue;
    const slug = asString(entry.model) ?? asString(entry.id) ?? asString(entry.slug);
    if (!slug) continue;
    const name = asString(entry.displayName) ?? asString(entry.name) ?? slug;
    const efforts: EffortLevel[] = [];
    if (Array.isArray(entry.supportedReasoningEfforts)) {
      for (const eff of entry.supportedReasoningEfforts) {
        const parsed = toEffort(isObject(eff) ? eff.reasoningEffort : eff);
        if (parsed && !efforts.includes(parsed)) efforts.push(parsed);
      }
    }
    const defaultEffort = toEffort(entry.defaultReasoningEffort);
    models.push({
      slug,
      name,
      ...(entry.isDefault === true ? { isDefault: true } : {}),
      efforts: efforts.length > 0 ? efforts : ["low", "medium", "high"],
      ...(defaultEffort ? { defaultEffort } : {}),
    });
  }
  return models;
};

export const CODEX_INITIALIZE_PARAMS = {
  clientInfo: { name: "Scuttle", title: "Scuttle", version: "0.1.0" },
  capabilities: { experimentalApi: true },
};

const hasCodexConfigKey = (args: ReadonlyArray<string>, key: string): boolean => {
  const prefix = `${key}=`;
  return args.some((arg) => arg.startsWith(prefix) || arg.includes(` ${prefix}`));
};

// Codex can print both copies of an MCP reply (text and structuredContent), about 20,000 characters
// for a two-tool scuttle_tool_search. 4,000 tokens still clips that.
const WORKER_TOOL_OUTPUT_TOKEN_LIMIT = 5_000;

export const codexAppServerArgs = (
  runtime: ResolvedProviderRuntime,
  launchArgs: string,
  { compactAtTokens, threadRole }: Pick<HarnessTurnInput, "compactAtTokens" | "threadRole"> = {},
) => {
  const userArgs = [...runtime.extraLaunchArgs, ...tokenizeLaunchArgs(launchArgs)];
  const compactArgs =
    compactAtTokens !== undefined &&
    compactAtTokens > 0 &&
    !hasCodexConfigKey(userArgs, "model_auto_compact_token_limit")
      ? ["-c", `model_auto_compact_token_limit=${Math.round(compactAtTokens)}`]
      : [];
  const toolOutputArgs =
    threadRole === "worker" && !hasCodexConfigKey(userArgs, "tool_output_token_limit")
      ? ["-c", `tool_output_token_limit=${WORKER_TOOL_OUTPUT_TOKEN_LIMIT}`]
      : [];
  return [
    "app-server",
    "-c",
    "thread_unload_delay_secs=0",
    ...compactArgs,
    ...toolOutputArgs,
    ...userArgs,
  ];
};

export const describeCodexItem = (item: Record<string, unknown>) => {
  const itemType = asString(item.type) ?? "tool";
  if (itemType === "contextCompaction" || itemType === "context_compaction") {
    return {
      activityKind: "compaction" as const,
      label: "Compacted context",
      activeLabel: "Compacting context",
    };
  }
  if (itemType === "commandExecution") {
    const cmd = Array.isArray(item.command)
      ? item.command.filter((p): p is string => typeof p === "string").join(" ")
      : asString(item.command);
    return presentToolActivity("command_execution", { command: cmd });
  }
  if (itemType === "fileChange") {
    const first = Array.isArray(item.changes) ? item.changes[0] : undefined;
    return presentToolActivity("file_change", {
      path: isObject(first) ? asString(first.path) : undefined,
    });
  }
  if (itemType === "mcpToolCall") {
    return presentToolActivity(asString(item.tool) ?? "mcp_tool", item.arguments);
  }
  if (itemType === "webSearch") {
    return presentToolActivity("web_search", { query: asString(item.query) });
  }
  return presentToolActivity(itemType, item);
};

export const buildCodexTurnInput = (
  prompt: string,
  attachments?: ReadonlyArray<ResolvedAttachment>,
) => [
  { type: "text" as const, text: prompt },
  ...filterImageAttachments(attachments).map((att) => ({
    type: "image" as const,
    url: `data:${att.mimeType};base64,${toBase64(att.bytes)}`,
  })),
];

export const buildCodexMcpConfig = (
  mcpServer: HarnessTurnInput["mcpServer"],
  externalMcpServers?: ReadonlyArray<ExternalMcpServer>,
) => {
  const config: Record<string, Record<string, unknown>> = {};
  if (mcpServer) {
    config["mcp_servers.scuttle"] = {
      url: mcpServer.url,
      http_headers: { Authorization: mcpServer.authorizationHeader },
      tool_timeout_sec: SCUTTLE_MCP_TOOL_TIMEOUT_SEC,
      // Codex asks before MCP calls outside full access, which would gate every message to the user.
      tools: { [SEND_TO_USER_TOOL]: { approval_mode: "approve" } },
    };
  }
  for (const srv of orderedServers(externalMcpServers)) {
    if (!srv.enabled || srv.name.toLowerCase() === "scuttle") continue;
    const key = `mcp_servers.${srv.name}`;
    if (srv.transport === "http" && srv.url) {
      config[key] = {
        url: srv.url,
        ...(Object.keys(srv.headers).length > 0
          ? { http_headers: Object.fromEntries(orderedEntries(srv.headers)) }
          : {}),
      };
    } else if (srv.transport === "stdio" && srv.command) {
      config[key] = {
        command: srv.command,
        args: [...srv.args],
        ...(Object.keys(srv.env).length > 0
          ? { env: Object.fromEntries(orderedEntries(srv.env)) }
          : {}),
      };
    }
  }
  return Object.keys(config).length > 0 ? { config } : {};
};

export const parseCodexUserInputQuestions = (raw: unknown): ReadonlyArray<UserInputQuestion> => {
  if (!Array.isArray(raw)) return [];
  const questions: UserInputQuestion[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isObject(entry)) continue;
    const id = asString(entry.id) ?? `q${i + 1}`;
    const header = asString(entry.header);
    const question = asString(entry.question) ?? header ?? id;
    questions.push({
      id,
      ...(header !== undefined ? { header } : {}),
      question,
      options: parseQuestionOptions(entry.options),
      multiSelect: Boolean(entry.multiSelect || entry.isMultiSelect),
      allowCustom: entry.isOther !== false,
    });
  }
  return questions;
};

export const buildCodexUserInputResponse = (
  questions: ReadonlyArray<UserInputQuestion>,
  decision: ApprovalDecision,
): { readonly answers: Record<string, { readonly answers: ReadonlyArray<string> }> } => {
  if (decision.dismissed) return { answers: {} };
  const answers: Record<string, { readonly answers: ReadonlyArray<string> }> = {};
  if (questions.length === 0) {
    const fallback = decision.customText?.trim() || decision.optionId;
    if (fallback) answers.answer = { answers: [fallback] };
    return { answers };
  }
  const hasExplicitAnswers =
    decision.answers !== undefined && Object.keys(decision.answers).length > 0;
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i]!;
    const val = decision.answers?.[q.id];
    if (val !== undefined) {
      answers[q.id] = { answers: Array.isArray(val) ? [...val] : val ? [val] : [] };
    } else if (i === 0 && !hasExplicitAnswers) {
      const fallback = decision.customText?.trim() || decision.optionId;
      answers[q.id] = { answers: fallback ? [fallback] : [] };
    } else {
      answers[q.id] = { answers: [] };
    }
  }
  return { answers };
};
