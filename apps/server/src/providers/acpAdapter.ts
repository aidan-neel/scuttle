import { omitUndefined } from "@scuttle/shared/object";
import * as NodeOS from "node:os";
import type {
  ProviderConfig,
  ProviderKind,
  ProviderModel,
  ProviderSnapshot,
  TurnUsage,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  acpInitParams,
  authenticateAcpIfNeeded,
  buildAcpMcpServers,
  openAcpSession,
  runAcpSessionProbe,
} from "./acpMcp.ts";
import { currentAcpModel, extractAcpModels, findThinkingOption } from "./acpModels.ts";
import {
  extractQuirkToolTitle,
  filterPermissionOptions,
  shouldAlwaysSetModel,
} from "./acpQuirks.ts";
import {
  activityStarted,
  buildProviderRuntime,
  type ProbeableAdapter,
  runCliProbe,
  startFirstTokenClock,
  startProbe,
} from "./adapterSupport.ts";
import {
  getBuiltInProviderSpec,
  parseVersionNumber,
  resolveExecutable,
  tokenizeLaunchArgs,
} from "./catalog.ts";
import { asString, isObject } from "./guards.ts";
import type { ResolvedProviderRuntime } from "./shadowHomes.ts";
import { StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import { presentToolActivity } from "./toolLabel.ts";
import {
  type ApprovalDecision,
  buildAcpPromptBlocks,
  filterImageAttachments,
  type HarnessTurnInput,
  type SteerHandler,
} from "./types.ts";
import { parseAcpCostUsd, parseAcpUsage } from "./usageParsing.ts";

type AcpProviderKind = Extract<
  ProviderKind,
  "antigravity" | "opencode" | "copilot" | "acp-registry"
>;
const ACP_BASE_ARGS: Record<AcpProviderKind, ReadonlyArray<string>> = {
  antigravity: ["acp"],
  opencode: ["acp"],
  copilot: ["--acp"],
  "acp-registry": [],
};

const ACP_PROMPT_TIMEOUT_MS = 30 * 60 * 1000;
const STEER_ACCEPT_WINDOW_MS = 150;

const resolveAcpSpec = (kind: AcpProviderKind, config: ProviderConfig) =>
  kind === "acp-registry"
    ? {
        name: config.name,
        defaultBinary: config.binaryPath,
        setupHint: `Install ${config.name} from the ACP Registry.`,
        fallbackModels: [
          { slug: "default", name: `${config.name} Default`, isDefault: true, efforts: [] },
        ] satisfies ReadonlyArray<ProviderModel>,
      }
    : getBuiltInProviderSpec(kind);

const resolveAcpBinary = (kind: AcpProviderKind, config: ProviderConfig, defaultBinary: string) =>
  kind === "acp-registry" && !config.binaryPath.trim()
    ? undefined
    : resolveExecutable(config.binaryPath, defaultBinary);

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

const makeAcpNotificationHandler = (
  agentId: string,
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
      const usage = parseAcpUsage(update);
      if (usage) {
        onUsage(usage);
        input.emit({ kind: "usage", usage });
      }
      return;
    }

    if (tag !== "tool_call" && tag !== "tool_call_update") return;
    const key = asString(update.toolCallId);
    if (!key) return;
    const quirkTitle = extractQuirkToolTitle(agentId, update);
    const presentation = presentToolActivity(
      quirkTitle ?? asString(update.kind) ?? "tool",
      update.rawInput,
      asString(update.title) ?? quirkTitle,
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
      ...(asString(update.title) || quirkTitle
        ? { label: presentation.label, activeLabel: presentation.activeLabel }
        : {}),
      ...(presentation.detail ? { detail: presentation.detail } : {}),
    });
  };
};

const selectedOutcome = (optionId: string) => ({ outcome: { outcome: "selected", optionId } });

const parseAcpPermissionOptions = (agentId: string, rawOptions: unknown) => {
  const parsed = (Array.isArray(rawOptions) ? rawOptions : []).flatMap((option) => {
    if (!isObject(option)) return [];
    const optionId = asString(option.optionId) ?? asString(option.id);
    const label = asString(option.name) ?? asString(option.label) ?? optionId;
    return optionId && label
      ? [{ id: optionId, optionId, label, kind: asString(option.kind) }]
      : [];
  });
  return filterPermissionOptions(agentId, parsed);
};

const handleAcpPermission = async (
  agentId: string,
  input: HarnessTurnInput,
  id: string | number,
  params: unknown,
): Promise<unknown> => {
  if (!isObject(params)) return {};
  const options = parseAcpPermissionOptions(agentId, params.options);

  if (input.runtimeMode === "full-access" || input.runtimeMode === "auto") {
    const allow =
      options.find((option) => option.kind === "allow_once" || option.kind === "allow_always") ??
      options[0];
    if (allow) return selectedOutcome(allow.id);
  }

  const title =
    (isObject(params.toolCall) ? asString(params.toolCall.title) : undefined) ??
    "Approve tool action";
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
      options: promptOptions,
      resolve,
    });
  });
  return selectedOutcome(decision.optionId);
};

const setOption = (rpc: StdioJsonRpcProcess, sessionId: string, configId: string, value: string) =>
  rpc.request("session/set_config_option", { sessionId, configId, value });

const applyAcpModelAndEffort = async (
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
  if (wantsModel) {
    await setOption(rpc, sessionId, "model", input.model).catch(() =>
      rpc.request("session/set_model", { sessionId, modelId: input.model }).catch(() => null),
    );
  }

  const thinkingId = input.effort ? asString(findThinkingOption(sessionResult)?.id) : undefined;
  if (input.effort && thinkingId) {
    await setOption(rpc, sessionId, thinkingId, input.effort).catch(() => null);
  }
};

/** Each steer is its own session/prompt call; the turn waits for all of them to settle. */
const makeAcpSteerQueue = (
  rpc: StdioJsonRpcProcess,
  sessionId: string,
  supportsImages: boolean,
) => {
  const pending = new Set<Promise<unknown>>();

  const send: SteerHandler = async (payload) => {
    const attachments = filterImageAttachments(payload.attachments);
    const request = rpc.request(
      "session/prompt",
      { sessionId, prompt: buildAcpPromptBlocks(payload.prompt, attachments, supportsImages) },
      ACP_PROMPT_TIMEOUT_MS,
    );
    const tracked = request
      .catch(() => undefined)
      .finally(() => {
        pending.delete(tracked);
      });
    pending.add(tracked);

    const early = await Promise.race([
      request.then(() => "ok" as const).catch(() => "err" as const),
      new Promise<"pending">((resolve) =>
        setTimeout(() => resolve("pending"), STEER_ACCEPT_WINDOW_MS),
      ),
    ]);
    return early !== "err";
  };

  const drain = async (promptResult: unknown, aborted: () => boolean) => {
    let latest = promptResult;
    while (pending.size > 0 && !aborted()) {
      const settled = await Promise.allSettled(Array.from(pending));
      for (const item of settled) {
        if (item.status === "fulfilled" && item.value !== undefined) latest = item.value;
      }
    }
    return latest;
  };

  return { send, drain };
};

/** The prompt result's usage wins, but only session updates carry the context window. */
const finalAcpUsage = (promptUsage: TurnUsage | undefined, streamedUsage: TurnUsage | undefined) =>
  promptUsage?.contextWindowTokens === undefined &&
  promptUsage &&
  streamedUsage?.contextWindowTokens !== undefined
    ? { ...promptUsage, contextWindowTokens: streamedUsage.contextWindowTokens }
    : (promptUsage ?? streamedUsage);

export const createAcpAdapter = (kind: AcpProviderKind): ProbeableAdapter => ({
  kind,

  probe: (config, options) =>
    Effect.promise(async (): Promise<ProviderSnapshot> => {
      const spec = resolveAcpSpec(kind, config);
      const { base, unavailable, buildRuntime } = startProbe(kind, config, spec, options);
      if (!config.enabled) return { ...base, status: "disabled" };

      const binary = resolveAcpBinary(kind, config, spec.defaultBinary);
      if (!binary) {
        return unavailable(
          kind === "acp-registry"
            ? `${spec.name} binary path is not configured or missing.`
            : `${spec.name} CLI (${spec.defaultBinary}) not found on PATH.`,
        );
      }

      const built = buildRuntime();
      if (!built.ok) return unavailable(built.message, binary);
      const { runtime } = built;

      const versionProbe = await runCliProbe(binary, ["--version"], runtime.env);
      if (!versionProbe.ok && kind !== "acp-registry") {
        return unavailable(versionProbe.stderr || `Failed to execute ${spec.name} CLI.`, binary);
      }

      const version = versionProbe.ok
        ? parseVersionNumber(versionProbe.stdout || versionProbe.stderr)
        : config.acpVersion;
      const rpc = new StdioJsonRpcProcess({
        command: binary,
        args: buildAcpArgs(kind, runtime, config.launchArgs),
        cwd: NodeOS.homedir(),
        env: runtime.env,
        replaceEnv: true,
      });
      return {
        ...base,
        resolvedPath: binary,
        ...(version ? { version } : {}),
        ...(await runAcpSessionProbe(
          rpc,
          config.acpAgentId ?? kind,
          spec,
          versionProbe.ok,
          extractAcpModels,
          NodeOS.homedir(),
          config,
        )),
      };
    }),

  runTurn: async (input) => {
    const spec = resolveAcpSpec(kind, input.config);
    const executable = resolveAcpBinary(kind, input.config, spec.defaultBinary);
    if (!executable)
      throw new Error(`${spec.name} CLI binary not found. Configure it in Settings.`);
    const runtime = buildProviderRuntime(kind, input.config);
    const agentId = input.config.acpAgentId ?? kind;

    const firstToken = startFirstTokenClock();
    let activeSessionId = input.providerSessionId;
    let latestUsage: TurnUsage | undefined;
    let turnEnded = false;
    const onNotification = makeAcpNotificationHandler(
      agentId,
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
      onNotification: ({ method, params }) => onNotification(method, params),
      onRequest: ({ id, method, params }) =>
        method === "session/request_permission"
          ? handleAcpPermission(agentId, input, id, params)
          : Promise.resolve({}),
    });

    const onAbort = () => {
      turnEnded = true;
      if (activeSessionId) rpc.notify("session/cancel", { sessionId: activeSessionId });
      rpc.kill();
    };
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const initResult = await rpc.request("initialize", acpInitParams(agentId));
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
      await applyAcpModelAndEffort(rpc, agentId, input, sessionId, sessionResult);

      const steers = makeAcpSteerQueue(rpc, sessionId, supportsImages);
      input.registerSteer?.(async (payload) => {
        if (turnEnded || input.signal.aborted || !sessionId) return false;
        return await steers.send(payload);
      });

      const attachments = filterImageAttachments(input.resolvedAttachments);
      const promptResult = await steers.drain(
        await rpc.request(
          "session/prompt",
          { sessionId, prompt: buildAcpPromptBlocks(turnPrompt, attachments, supportsImages) },
          ACP_PROMPT_TIMEOUT_MS,
        ),
        () => input.signal.aborted,
      );
      turnEnded = true;

      const costUsd = parseAcpCostUsd(promptResult);
      const promptUsage = isObject(promptResult) ? parseAcpUsage(promptResult) : undefined;
      const usage = finalAcpUsage(promptUsage, latestUsage);
      if (promptUsage && usage) input.emit({ kind: "usage", usage });

      return {
        ...(sessionId ? { providerSessionId: sessionId } : {}),
        ...(input.signal.aborted ? { interrupted: true } : {}),
        ...omitUndefined({ costUsd, usage }),
        ...firstToken.result(),
      };
    } finally {
      turnEnded = true;
      input.signal.removeEventListener("abort", onAbort);
      rpc.kill();
    }
  },
});
