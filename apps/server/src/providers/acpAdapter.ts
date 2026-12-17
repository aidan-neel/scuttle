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
import { discoverPerModelEfforts } from "./acpModelEfforts.ts";
import { currentAcpModel, extractAcpModels, findThinkingOption } from "./acpModels.ts";
import {
  discoversEffortsPerModel,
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
import { antigravityProbeEnv } from "./antigravityPolicy.ts";
import {
  getBuiltInProviderSpec,
  parseVersionNumber,
  resolveExecutable,
  tokenizeLaunchArgs,
} from "./catalog.ts";
import { asString, isObject } from "./guards.ts";
import { type ApprovalRequestKind, approvalDisposition } from "./runtimePolicy.ts";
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

type AcpProviderKind = Extract<
  ProviderKind,
  "antigravity" | "opencode" | "copilot" | "muse" | "acp-registry"
>;
const ACP_BASE_ARGS: Record<AcpProviderKind, ReadonlyArray<string>> = {
  antigravity: ["acp"],
  opencode: ["acp"],
  copilot: ["--acp"],
  muse: ["acp"],
  "acp-registry": [],
};

const ACP_PROMPT_TIMEOUT_MS = 30 * 60 * 1000;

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

// Muse takes `-c` values as JSON, so its effort must arrive quoted, as `reasoning_effort="high"`.
const effortLaunchArgs = (kind: AcpProviderKind, effort: EffortLevel | undefined) =>
  kind === "muse" && effort ? ["-c", `reasoning_effort="${effort}"`] : [];

const buildAcpArgs = (
  kind: AcpProviderKind,
  runtime: ResolvedProviderRuntime,
  launchArgs: string,
  effort?: EffortLevel,
) => [
  ...ACP_BASE_ARGS[kind],
  ...effortLaunchArgs(kind, effort),
  ...runtime.extraLaunchArgs,
  ...tokenizeLaunchArgs(launchArgs),
];

const withStaticEfforts =
  (efforts: Pick<ProviderModel, "efforts" | "defaultEffort"> | undefined) =>
  (sessionResult: unknown, fallback: ReadonlyArray<ProviderModel>) => {
    const models = extractAcpModels(sessionResult, fallback);
    if (!efforts) return models;

    return models.map((model) => (model.efforts.length > 0 ? model : { ...model, ...efforts }));
  };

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

const ACP_REQUEST_KINDS: ReadonlyMap<string, ApprovalRequestKind> = new Map([
  ["read", "read"],
  ["search", "read"],
  ["think", "read"],
  ["edit", "edit"],
  ["delete", "edit"],
  ["move", "edit"],
  ["execute", "command"],
]);

const REFUSAL = /reject|deny|decline|cancel|abort/i;

const acpRequestKind = (kind: string | undefined): ApprovalRequestKind =>
  ACP_REQUEST_KINDS.get(kind ?? "") ?? "other";

export const handleAcpPermission = async (
  agentId: string,
  input: HarnessTurnInput,
  id: string | number,
  params: unknown,
): Promise<unknown> => {
  if (!isObject(params)) return {};
  const options = parseAcpPermissionOptions(agentId, params.options);

  const toolCall = isObject(params.toolCall) ? params.toolCall : {};
  if (
    approvalDisposition(input.runtimeMode, acpRequestKind(asString(toolCall.kind)), "scuttle") ===
    "allow"
  ) {
    const allow =
      options.find((option) => option.kind === "allow_once") ??
      options.find((option) => option.kind === "allow_always") ??
      options.find((option) => option.kind === undefined && !REFUSAL.test(option.id));
    if (allow) return selectedOutcome(allow.id);
  }

  const title = asString(toolCall.title) ?? "Approve tool action";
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

const offersValue = (option: Record<string, unknown>, value: string) =>
  !Array.isArray(option.options) ||
  option.options.some((entry) => isObject(entry) && (entry.value ?? entry.id) === value);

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
  const modelResult = wantsModel
    ? await setOption(rpc, sessionId, "model", input.model).catch(() =>
        rpc.request("session/set_model", { sessionId, modelId: input.model }).catch(() => null),
      )
    : null;

  // The effort choices can change with the model, as with OpenCode's per-model variants.
  const thinking = findThinkingOption(modelResult) ?? findThinkingOption(sessionResult);
  const thinkingId = asString(thinking?.id);
  if (!input.effort || !thinking || !thinkingId || !offersValue(thinking, input.effort)) return;
  await setOption(rpc, sessionId, thinkingId, input.effort).catch(() => null);
};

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
        env: antigravityProbeEnv(config, runtime.env),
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
          withStaticEfforts(
            "discoveredModelEfforts" in spec ? spec.discoveredModelEfforts : undefined,
          ),
          NodeOS.homedir(),
          config,
          discoversEffortsPerModel(config.acpAgentId ?? kind) ? discoverPerModelEfforts : undefined,
        )),
      };
    }),

  runTurn: async (input) => {
    const spec = resolveAcpSpec(kind, input.config);
    const executable = resolveAcpBinary(kind, input.config, spec.defaultBinary);
    if (!executable)
      throw new Error(`${spec.name} CLI binary not found. Configure it in Settings.`);
    const runtime = buildProviderRuntime(kind, input.config, input.dataDir);
    const agentId = input.config.acpAgentId ?? kind;

    const firstToken = startFirstTokenClock();
    let activeSessionId = input.providerSessionId;
    let latestUsage: TurnUsage | undefined;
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
      args: buildAcpArgs(kind, runtime, input.config.launchArgs, input.effort),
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

      const attachments = filterImageAttachments(input.resolvedAttachments);
      const promptResult = await rpc.request(
        "session/prompt",
        { sessionId, prompt: buildAcpPromptBlocks(turnPrompt, attachments, supportsImages) },
        ACP_PROMPT_TIMEOUT_MS,
      );

      const costUsd = parseAcpCostUsd(promptResult);
      // The prompt result sums every model call in the turn, so only usage_update shows occupancy.
      const turnTotals = isObject(promptResult) ? parseAcpUsage(promptResult) : undefined;
      return {
        ...(sessionId ? { providerSessionId: sessionId } : {}),
        ...(input.signal.aborted ? { interrupted: true } : {}),
        ...omitUndefined({ costUsd, usage: latestUsage, turnTotals }),
        ...firstToken.result(),
      };
    } finally {
      input.signal.removeEventListener("abort", onAbort);
      rpc.kill();
    }
  },
});
