import { omitUndefined } from "@scuttle/shared/object";
import * as NodeOS from "node:os";
import type {
  EffortLevel,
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
  ALL_EFFORT_LEVELS,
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
} from "./types.ts";
import { parseAcpCostUsd, parseAcpUsage } from "./usageParsing.ts";

const toEffort = (value: unknown) =>
  typeof value === "string"
    ? ALL_EFFORT_LEVELS.find((level) => level === value.toLowerCase())
    : undefined;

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

const THINKING_IDS = new Set(["thought_level", "thinking", "reasoning_effort", "effort"]);
const findConfigOption = (sessionResult: unknown, match: (o: Record<string, unknown>) => boolean) =>
  isObject(sessionResult) && Array.isArray(sessionResult.configOptions)
    ? sessionResult.configOptions.find((o): o is Record<string, unknown> => isObject(o) && match(o))
    : undefined;
const findThinkingOption = (sessionResult: unknown) =>
  findConfigOption(
    sessionResult,
    (o) => THINKING_IDS.has(asString(o.id) ?? "") || o.category === "thought_level",
  );
const findModelOption = (sessionResult: unknown) =>
  findConfigOption(sessionResult, (o) => o.id === "model" || o.category === "model");
const currentAcpModel = (sessionResult: unknown) =>
  asString(findModelOption(sessionResult)?.currentValue) ??
  (isObject(sessionResult) && isObject(sessionResult.models)
    ? asString(sessionResult.models.currentModelId)
    : undefined);

const pushModels = (
  items: ReadonlyArray<unknown>,
  currentModel: string | undefined,
  efforts: ReadonlyArray<EffortLevel>,
  defaultEffort: EffortLevel | undefined,
  flat = false,
): ProviderModel[] => {
  const models: ProviderModel[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!isObject(item)) continue;
    for (const e of !flat && Array.isArray(item.options) ? item.options : [item]) {
      if (!isObject(e)) continue;
      const slug = asString(flat ? e.modelId : e.value) ?? asString(e.id);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      models.push({
        slug,
        name: asString(e.name) ?? slug,
        ...(slug === currentModel ? { isDefault: true } : {}),
        efforts: [...efforts],
        ...omitUndefined({ defaultEffort }),
      });
    }
  }
  return models;
};

const extractAcpModels = (
  sessionResult: unknown,
  fallback: ReadonlyArray<ProviderModel>,
): ReadonlyArray<ProviderModel> => {
  if (!isObject(sessionResult)) return fallback;
  const effortCfg = findThinkingOption(sessionResult);
  const effortSet = new Set<EffortLevel>();
  if (Array.isArray(effortCfg?.options)) {
    for (const e of effortCfg.options) {
      const f = isObject(e) ? toEffort(e.value ?? e.id) : undefined;
      if (f) effortSet.add(f);
    }
  }
  const efforts = Array.from(effortSet);
  const defaultEffortLevel = effortCfg ? toEffort(effortCfg.currentValue) : undefined;
  const modelCfg = findModelOption(sessionResult);
  const models =
    modelCfg && Array.isArray(modelCfg.options)
      ? pushModels(modelCfg.options, asString(modelCfg.currentValue), efforts, defaultEffortLevel)
      : isObject(sessionResult.models) && Array.isArray(sessionResult.models.availableModels)
        ? pushModels(
            sessionResult.models.availableModels,
            asString(sessionResult.models.currentModelId),
            efforts,
            defaultEffortLevel,
            true,
          )
        : [];
  return models.length > 0 ? models : fallback;
};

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

const handleAcpNotification = (
  agentId: string,
  seenToolIds: Set<string>,
  input: HarnessTurnInput,
  method: string,
  params: unknown,
  onUsage: (usage: TurnUsage) => void,
  onFirstToken: () => void,
) => {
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
  } else {
    const raw = asString(update.status);
    const status =
      raw === "completed"
        ? "completed"
        : raw === "failed" || raw === "cancelled"
          ? "failed"
          : "running";
    input.emit({
      kind: "activity.updated",
      key,
      status,
      ...(asString(update.title) || quirkTitle
        ? { label: presentation.label, activeLabel: presentation.activeLabel }
        : {}),
      ...(presentation.detail ? { detail: presentation.detail } : {}),
    });
  }
};

const selectedOutcome = (optionId: string) => ({ outcome: { outcome: "selected", optionId } });

const handleAcpPermission = async (
  agentId: string,
  input: HarnessTurnInput,
  id: string | number,
  params: unknown,
): Promise<unknown> => {
  if (!isObject(params)) return {};
  const raw = Array.isArray(params.options) ? params.options : [];
  const parsed = raw.flatMap((o) => {
    if (!isObject(o)) return [];
    const optionId = asString(o.optionId) ?? asString(o.id);
    const label = asString(o.name) ?? asString(o.label) ?? optionId;
    return optionId && label ? [{ id: optionId, optionId, label, kind: asString(o.kind) }] : [];
  });
  const options = filterPermissionOptions(agentId, parsed);
  if (input.runtimeMode === "full-access" || input.runtimeMode === "auto") {
    const allow =
      options.find((o) => o.kind === "allow_once" || o.kind === "allow_always") ?? options[0];
    if (allow) return selectedOutcome(allow.id);
  }
  const title =
    (isObject(params.toolCall) ? asString(params.toolCall.title) : undefined) ??
    "Approve tool action";
  const promptOpts =
    options.length > 0 ? options.map((o) => ({ id: o.id, label: o.label })) : DEFAULT_PERM_OPTIONS;
  const decision = await new Promise<ApprovalDecision>((resolve) => {
    input.emit({
      kind: "approval.requested",
      requestId: String(id),
      approvalKind: "permission",
      title,
      options: promptOpts,
      resolve,
    });
  });
  return selectedOutcome(decision.optionId);
};

const setOption = (rpc: StdioJsonRpcProcess, sessionId: string, configId: string, value: string) =>
  rpc.request("session/set_config_option", { sessionId, configId, value });

export const createAcpAdapter = (kind: AcpProviderKind): ProbeableAdapter => ({
  kind,

  probe: (config, options) =>
    Effect.promise(async (): Promise<ProviderSnapshot> => {
      const spec = resolveAcpSpec(kind, config);
      const { base, unavailable, buildRuntime } = startProbe(kind, config, spec, options);
      if (!config.enabled) return { ...base, status: "disabled" };

      const bin = resolveAcpBinary(kind, config, spec.defaultBinary);
      if (!bin) {
        return unavailable(
          kind === "acp-registry"
            ? `${spec.name} binary path is not configured or missing.`
            : `${spec.name} CLI (${spec.defaultBinary}) not found on PATH.`,
        );
      }

      const built = buildRuntime();
      if (!built.ok) return unavailable(built.message, bin);
      const { runtime } = built;

      const versionProbe = await runCliProbe(bin, ["--version"], runtime.env);
      if (!versionProbe.ok && kind !== "acp-registry") {
        return unavailable(versionProbe.stderr || `Failed to execute ${spec.name} CLI.`, bin);
      }

      const version = versionProbe.ok
        ? parseVersionNumber(versionProbe.stdout || versionProbe.stderr)
        : config.acpVersion;
      const rpc = new StdioJsonRpcProcess({
        command: bin,
        args: buildAcpArgs(kind, runtime, config.launchArgs),
        cwd: NodeOS.homedir(),
        env: runtime.env,
        replaceEnv: true,
      });
      return {
        ...base,
        resolvedPath: bin,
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
    const seenToolIds = new Set<string>();

    const rpc = new StdioJsonRpcProcess({
      command: executable,
      args: buildAcpArgs(kind, runtime, input.config.launchArgs),
      cwd: input.cwd,
      env: { ...runtime.env, ...input.extraEnv },
      replaceEnv: true,
      onNotification: ({ method, params }) =>
        handleAcpNotification(
          agentId,
          seenToolIds,
          input,
          method,
          params,
          (usage) => {
            latestUsage = usage;
          },
          firstToken.mark,
        ),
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
      const initRes = await rpc.request("initialize", acpInitParams(agentId));
      await authenticateAcpIfNeeded(rpc, input.config);
      const ac = isObject(initRes) ? initRes.agentCapabilities : null;
      const supportsImages =
        isObject(ac) && isObject(ac.promptCapabilities) && ac.promptCapabilities.image === true;
      const mcpServers = buildAcpMcpServers(ac, input.mcpServer, input.externalMcpServers);
      const { sessionId, sessionResult, turnPrompt } = await openAcpSession(rpc, input, mcpServers);
      activeSessionId = sessionId;

      if (
        input.model.trim() &&
        input.model !== "default" &&
        (shouldAlwaysSetModel(agentId) || currentAcpModel(sessionResult) !== input.model)
      ) {
        await setOption(rpc, sessionId, "model", input.model).catch(() =>
          rpc.request("session/set_model", { sessionId, modelId: input.model }).catch(() => null),
        );
      }
      const thinkId = input.effort ? asString(findThinkingOption(sessionResult)?.id) : undefined;
      if (input.effort && thinkId) {
        await setOption(rpc, sessionId, thinkId, input.effort).catch(() => null);
      }

      const pendingSteers = new Set<Promise<unknown>>();
      input.registerSteer?.(async (payload) => {
        if (turnEnded || input.signal.aborted || !activeSessionId) return false;
        const steerAttachments = filterImageAttachments(payload.attachments);
        const steerReq = rpc.request(
          "session/prompt",
          {
            sessionId: activeSessionId,
            prompt: buildAcpPromptBlocks(payload.prompt, steerAttachments, supportsImages),
          },
          30 * 60 * 1000,
        );
        const tracked = steerReq
          .catch(() => undefined)
          .finally(() => {
            pendingSteers.delete(tracked);
          });
        pendingSteers.add(tracked);
        const early = await Promise.race([
          steerReq.then(() => "ok" as const).catch(() => "err" as const),
          new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), 150)),
        ]);
        return early !== "err";
      });

      const attachments = filterImageAttachments(input.resolvedAttachments);
      let promptRes: unknown = await rpc.request(
        "session/prompt",
        { sessionId, prompt: buildAcpPromptBlocks(turnPrompt, attachments, supportsImages) },
        30 * 60 * 1000,
      );
      while (pendingSteers.size > 0 && !input.signal.aborted) {
        const batch = Array.from(pendingSteers);
        const settled = await Promise.allSettled(batch);
        for (const item of settled) {
          if (item.status === "fulfilled" && item.value !== undefined) {
            promptRes = item.value;
          }
        }
      }
      turnEnded = true;
      const costUsd = parseAcpCostUsd(promptRes);
      const pu = isObject(promptRes) ? parseAcpUsage(promptRes) : undefined;
      const usage =
        pu?.contextWindowTokens === undefined &&
        pu &&
        latestUsage?.contextWindowTokens !== undefined
          ? { ...pu, contextWindowTokens: latestUsage.contextWindowTokens }
          : (pu ?? latestUsage);
      if (pu && usage) input.emit({ kind: "usage", usage });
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
