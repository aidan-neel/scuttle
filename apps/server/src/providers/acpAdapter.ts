import { omitUndefined } from "@scuttle/shared/object";
import * as NodeOS from "node:os";
import type { ProviderKind, ProviderSnapshot, TurnUsage } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  acpInitParams,
  antigravitySignInMessage,
  authenticateAcpIfNeeded,
  buildAcpMcpServers,
  isAcpAuthRequired,
  openAcpSession,
  runAcpSessionProbe,
} from "./acpMcp.ts";
import { discoverPerModelEfforts } from "./acpModelEfforts.ts";
import { currentAcpModel, extractAcpModels, findThinkingOption } from "./acpModels.ts";
import { discoversEffortsPerModel, shouldAlwaysSetModel } from "./acpQuirks.ts";
import {
  activityStarted,
  buildProviderRuntime,
  type ProbeableAdapter,
  runCliProbe,
  startFirstTokenClock,
  startProbe,
} from "./adapterSupport.ts";
import { extractAntigravityModels, setAntigravityMode } from "./antigravityAcp.ts";
import { ANTIGRAVITY_STARTUP_MS, antigravityProbeEnv } from "./antigravityPolicy.ts";
import {
  getBuiltInProviderSpec,
  parseVersionNumber,
  resolveExecutable,
  tokenizeLaunchArgs,
} from "./catalog.ts";
import { SEND_TO_USER_TOOL } from "../mcp/speechMcpTools.ts";
import { asString, isObject } from "./guards.ts";
import { hideOpenCodeSession } from "./openCodeSession.ts";
import { acpTurnError } from "./quotaError.ts";
import { type ApprovalRequestKind, approvalDisposition } from "./runtimePolicy.ts";
import type { ResolvedProviderRuntime } from "./shadowHomes.ts";
import { JsonRpcResponseError, StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import { presentToolActivity } from "./toolLabel.ts";
import {
  type ApprovalDecision,
  buildAcpPromptBlocks,
  filterImageAttachments,
  type HarnessTurnInput,
} from "./types.ts";
import { parseAcpCostUsd, parseAcpUsage } from "./usageParsing.ts";

type AcpProviderKind = Extract<ProviderKind, "antigravity" | "opencode">;
const ACP_BASE_ARGS: Record<AcpProviderKind, ReadonlyArray<string>> = {
  antigravity: ["acp"],
  opencode: ["acp"],
};

const buildAcpArgs = (
  kind: AcpProviderKind,
  runtime: ResolvedProviderRuntime,
  launchArgs: string,
) => [...ACP_BASE_ARGS[kind], ...runtime.extraLaunchArgs, ...tokenizeLaunchArgs(launchArgs)];

const DEFAULT_PERM_OPTIONS = [
  { id: "allow_once", label: "Allow once" },
  { id: "reject_once", label: "Reject" },
];

const acpToolStatus = (status: string | undefined) =>
  status === "completed"
    ? "completed"
    : status === "failed" || status === "cancelled"
      ? "failed"
      : "running";

export const makeAcpNotificationHandler = (
  input: HarnessTurnInput,
  onUsage: (usage: TurnUsage) => void,
  onFirstToken: () => void,
) => {
  const seenToolIds = new Set<string>();

  return (method: string, params: unknown) => {
    if (method !== "session/update" || !isObject(params) || !isObject(params.update)) return;
    const update = params.update;
    const tag = asString(update.sessionUpdate);

    if (tag === "agent_message_chunk" || tag === "agent_thought_chunk") {
      const content = update.content;
      const text =
        isObject(content) && content.type === "text" && typeof content.text === "string"
          ? content.text
          : "";
      if (text) {
        onFirstToken();
        input.emit({
          kind: tag === "agent_message_chunk" ? "assistant.delta" : "thinking.delta",
          text,
        });
      }
      return;
    }

    if (tag === "usage_update") {
      const usage = parseAcpUsage({ used: update.used, size: update.size });
      if (usage) {
        onUsage(usage);
        input.emit({ kind: "usage", usage });
      }
      return;
    }

    if (tag !== "tool_call" && tag !== "tool_call_update") return;
    const key = asString(update.toolCallId);
    if (!key) return;
    const presentation = presentToolActivity(
      asString(update.kind) ?? "tool",
      update.rawInput,
      asString(update.title),
    );
    if (!seenToolIds.has(key)) {
      seenToolIds.add(key);
      input.emit(activityStarted(key, presentation));
      return;
    }
    input.emit({
      kind: "activity.updated",
      key,
      status: acpToolStatus(asString(update.status)),
      ...(asString(update.title)
        ? { label: presentation.label, activeLabel: presentation.activeLabel }
        : {}),
      ...(presentation.detail ? { detail: presentation.detail } : {}),
    });
    const output = acpToolContentText(update.content);
    if (output !== null)
      input.emit({ kind: "activity.output", key, text: output, mode: "replace" });
  };
};

// ACP sends a tool call's whole content on each update, so it replaces what came before.
const acpToolContentText = (content: unknown): string | null => {
  if (!Array.isArray(content)) return null;
  const texts = content.flatMap((entry) =>
    isObject(entry) &&
    entry.type === "content" &&
    isObject(entry.content) &&
    entry.content.type === "text" &&
    typeof entry.content.text === "string"
      ? [entry.content.text]
      : [],
  );
  return texts.length > 0 ? texts.join("\n") : null;
};

const selectedOutcome = (optionId: string) => ({ outcome: { outcome: "selected", optionId } });

const parseAcpPermissionOptions = (rawOptions: unknown) => {
  return (Array.isArray(rawOptions) ? rawOptions : []).flatMap((option) => {
    if (!isObject(option)) return [];
    const optionId = asString(option.optionId) ?? asString(option.id);
    const label = asString(option.name) ?? asString(option.label) ?? optionId;
    return optionId && label ? [{ id: optionId, label, kind: asString(option.kind) }] : [];
  });
};

const ACP_REQUEST_KINDS: ReadonlyMap<string, ApprovalRequestKind> = new Map([
  ["read", "read"],
  ["search", "read"],
  ["think", "read"],
  ["edit", "edit"],
  ["delete", "edit"],
  ["move", "edit"],
  ["execute", "command"],
]);

/** OpenCode prefixes an MCP tool with its server's name. */
const SPEECH_TOOL_NAMES: ReadonlySet<string> = new Set([
  SEND_TO_USER_TOOL,
  `scuttle_${SEND_TO_USER_TOOL}`,
]);

const REFUSAL = /reject|deny|decline|cancel|abort/i;

const acpRequestKind = (kind: string | undefined): ApprovalRequestKind =>
  ACP_REQUEST_KINDS.get(kind ?? "") ?? "other";

const acpCommand = (rawInput: unknown): string | undefined => {
  if (!isObject(rawInput)) return undefined;
  const { command, args } = rawInput;
  const words = [command, args].flatMap((part) => (Array.isArray(part) ? part : [part]));
  const text = words.filter((word) => typeof word === "string").join(" ");
  return text.trim() ? text : undefined;
};

const acpRequestCommand = (
  requestKind: ReturnType<typeof acpRequestKind>,
  rawInput: unknown,
  title: string,
): string | undefined => {
  if (requestKind === "command") return acpCommand(rawInput) ?? title;
  return requestKind === "other" ? acpCommand(rawInput) : undefined;
};

const acpPaths = (toolCall: Record<string, unknown>): ReadonlyArray<string> =>
  [toolCall.locations, toolCall.content].flatMap((entries) =>
    (Array.isArray(entries) ? entries : []).flatMap((entry) =>
      isObject(entry) && typeof entry.path === "string" ? [entry.path] : [],
    ),
  );

export const handleAcpPermission = async (
  input: HarnessTurnInput,
  id: string | number,
  params: unknown,
  known: {
    readonly allow?: boolean;
    readonly title?: string;
    readonly description?: string;
  } = {},
): Promise<unknown> => {
  if (input.signal.aborted) return { outcome: { outcome: "cancelled" } };
  if (!isObject(params)) return {};
  const options = parseAcpPermissionOptions(params.options);

  const toolCall = isObject(params.toolCall) ? params.toolCall : {};
  if (
    known.allow ||
    SPEECH_TOOL_NAMES.has(asString(toolCall.name) ?? "") ||
    approvalDisposition(
      input.runtimeMode,
      acpRequestKind(asString(toolCall.kind)),
      input.config.kind === "antigravity" ? "provider" : "scuttle",
    ) === "allow"
  ) {
    const allow =
      options.find((option) => option.kind === "allow_once") ??
      options.find((option) => option.kind === "allow_always") ??
      options.find((option) => option.kind === undefined && !REFUSAL.test(option.id));
    if (allow) return selectedOutcome(allow.id);
  }

  const title = known.title ?? asString(toolCall.title) ?? "Approve tool action";
  const requestKind = acpRequestKind(asString(toolCall.kind));
  const command = acpRequestCommand(requestKind, toolCall.rawInput, title);
  const promptOptions =
    options.length > 0
      ? options.map((option) => ({ id: option.id, label: option.label }))
      : DEFAULT_PERM_OPTIONS;
  const decision = await new Promise<ApprovalDecision>((resolve) => {
    input.emit({
      kind: "approval.requested",
      requestId: String(id),
      approvalKind: "permission",
      title,
      ...omitUndefined({ command, description: known.description }),
      requestKind,
      paths: acpPaths(toolCall),
      tool: asString(toolCall.name) ?? title,
      options: promptOptions,
      resolve,
    });
  });
  return input.signal.aborted
    ? { outcome: { outcome: "cancelled" } }
    : selectedOutcome(decision.optionId);
};

const setOption = (rpc: StdioJsonRpcProcess, sessionId: string, configId: string, value: string) =>
  rpc.request("session/set_config_option", { sessionId, configId, value });

const offersValue = (option: Record<string, unknown>, value: string) =>
  !Array.isArray(option.options) ||
  option.options.some((entry) => isObject(entry) && (entry.value ?? entry.id) === value);

export const applyAcpModelAndEffort = async (
  rpc: StdioJsonRpcProcess,
  agentId: string,
  input: HarnessTurnInput,
  sessionId: string,
  sessionResult: unknown,
) => {
  const wantsModel =
    input.model.trim() &&
    input.model !== "default" &&
    (shouldAlwaysSetModel(agentId) || currentAcpModel(sessionResult) !== input.model);
  const modelResult = wantsModel
    ? await setOption(rpc, sessionId, "model", input.model).catch((error: unknown) => {
        if (agentId === "antigravity") {
          if (!(error instanceof JsonRpcResponseError && error.code === -32601)) throw error;
          return rpc.request("session/set_model", { sessionId, modelId: input.model });
        }
        return rpc
          .request("session/set_model", { sessionId, modelId: input.model })
          .catch(() => null);
      })
    : null;

  // The effort choices can change with the model, as with OpenCode's per-model variants.
  const thinking = findThinkingOption(modelResult) ?? findThinkingOption(sessionResult);
  const thinkingId = asString(thinking?.id);
  if (!input.effort || !thinking || !thinkingId || !offersValue(thinking, input.effort)) return;
  await setOption(rpc, sessionId, thinkingId, input.effort).catch(() => null);
};

export const createAcpAdapter = (
  kind: AcpProviderKind,
  cancelGraceMs = 1500,
): ProbeableAdapter => ({
  kind,

  probe: (config, options) =>
    Effect.promise(async (): Promise<ProviderSnapshot> => {
      const spec = getBuiltInProviderSpec(kind);
      const { base, unavailable, buildRuntime } = startProbe(kind, config, spec, options);
      if (!config.enabled) return { ...base, status: "disabled" };

      const binary = resolveExecutable(config.binaryPath, spec.defaultBinary);
      if (!binary) {
        return unavailable(`${spec.name} CLI (${spec.defaultBinary}) not found on PATH.`);
      }

      const built = buildRuntime();
      if (!built.ok) return unavailable(built.message, binary);
      const { runtime } = built;

      const versionProbe = await runCliProbe(
        binary,
        ["--version"],
        runtime.env,
        kind === "antigravity" ? ANTIGRAVITY_STARTUP_MS : undefined,
      );
      if (!versionProbe.ok) {
        return unavailable(versionProbe.stderr || `Failed to execute ${spec.name} CLI.`, binary);
      }

      const version = parseVersionNumber(versionProbe.stdout || versionProbe.stderr);
      const rpc = new StdioJsonRpcProcess({
        command: binary,
        args: buildAcpArgs(kind, runtime, config.launchArgs),
        cwd: NodeOS.homedir(),
        env: antigravityProbeEnv(config, runtime.env),
        replaceEnv: true,
      });
      return {
        ...base,
        resolvedPath: binary,
        ...(version ? { version } : {}),
        ...(await runAcpSessionProbe(
          rpc,
          kind,
          spec,
          kind === "antigravity" ? extractAntigravityModels : extractAcpModels,
          NodeOS.homedir(),
          config,
          discoversEffortsPerModel(kind) ? discoverPerModelEfforts : undefined,
        )),
      };
    }),

  runTurn: async (input) => {
    const spec = getBuiltInProviderSpec(kind);
    const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
    if (!executable)
      throw new Error(`${spec.name} CLI binary not found. Configure it in Settings.`);
    const runtime = buildProviderRuntime(kind, input.config, input.dataDir);

    const firstToken = startFirstTokenClock();
    let activeSessionId = input.providerSessionId;
    let prompting = false;
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;
    let latestUsage: TurnUsage | undefined;
    const onNotification = makeAcpNotificationHandler(
      input,
      (usage) => {
        latestUsage = usage;
      },
      firstToken.mark,
    );

    const rpc = new StdioJsonRpcProcess({
      command: executable,
      args: buildAcpArgs(kind, runtime, input.config.launchArgs),
      cwd: input.cwd,
      env: { ...runtime.env, ...input.extraEnv },
      replaceEnv: true,
      onStarted: input.onProviderStarted,
      killTreeOnFinish: input.threadRole === "worker",
      onNotification: ({ method, params }) => {
        if (
          !prompting ||
          input.signal.aborted ||
          (isObject(params) && params.sessionId && params.sessionId !== activeSessionId)
        )
          return;
        onNotification(method, params);
      },
      onRequest: ({ id, method, params }) =>
        method === "session/request_permission"
          ? handleAcpPermission(input, id, params)
          : Promise.resolve({}),
    });

    const onAbort = () => {
      input.mcpServer?.revoke?.();
      if (!activeSessionId || !prompting) return rpc.abort();
      cancelTimer = setTimeout(() => rpc.abort(), cancelGraceMs);
      rpc.notify("session/cancel", { sessionId: activeSessionId });
    };
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const initResult = await rpc.request(
        "initialize",
        acpInitParams(kind),
        kind === "antigravity" ? ANTIGRAVITY_STARTUP_MS : undefined,
      );
      await authenticateAcpIfNeeded(rpc, input.config);
      const capabilities = isObject(initResult) ? initResult.agentCapabilities : null;
      const supportsImages =
        isObject(capabilities) &&
        isObject(capabilities.promptCapabilities) &&
        capabilities.promptCapabilities.image === true;
      const mcpServers = buildAcpMcpServers(
        capabilities,
        input.mcpServer,
        input.externalMcpServers,
      );

      const { sessionId, sessionResult, turnPrompt } = await openAcpSession(rpc, input, mcpServers);
      activeSessionId = sessionId;
      if (kind === "antigravity")
        await setAntigravityMode(rpc, sessionId, sessionResult, input.runtimeMode);
      await applyAcpModelAndEffort(rpc, kind, input, sessionId, sessionResult);

      const attachments = filterImageAttachments(input.resolvedAttachments);
      prompting = true;
      const promptResult = await rpc.request(
        "session/prompt",
        { sessionId, prompt: buildAcpPromptBlocks(turnPrompt, attachments, supportsImages) },
        null,
      );

      prompting = false;
      const costUsd = parseAcpCostUsd(promptResult);
      // The prompt result sums every model call in the turn, so only usage_update shows occupancy.
      const turnTotals =
        isObject(promptResult) && isObject(promptResult.usage)
          ? parseAcpUsage(promptResult)
          : undefined;
      return {
        ...(sessionId ? { providerSessionId: sessionId } : {}),
        ...(input.signal.aborted ||
        (isObject(promptResult) && promptResult.stopReason === "cancelled")
          ? { interrupted: true }
          : {}),
        ...omitUndefined({ costUsd, usage: latestUsage, turnTotals }),
        ...firstToken.result(),
      };
    } catch (error) {
      if (
        kind === "antigravity" &&
        isAcpAuthRequired(error) &&
        (input.config.authMethod ?? "oauth-personal") === "oauth-personal"
      ) {
        throw new Error(antigravitySignInMessage, { cause: error });
      }
      throw acpTurnError(kind, error);
    } finally {
      input.signal.removeEventListener("abort", onAbort);
      prompting = false;
      clearTimeout(cancelTimer);
      if (input.signal.aborted) rpc.abort();
      else if (kind === "antigravity") await rpc.close();
      else await rpc.finish();
      if (
        kind === "opencode" &&
        activeSessionId &&
        activeSessionId !== input.providerSessionId &&
        !input.signal.aborted
      )
        await hideOpenCodeSession(executable, runtime.env, activeSessionId).catch(() => {});
    }
  },
});
