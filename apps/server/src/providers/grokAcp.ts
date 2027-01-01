import * as NodeOS from "node:os";
import type { ProviderModel, ProviderSnapshot, TurnUsage } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import { applyAcpModelAndEffort, makeAcpNotificationHandler } from "./acpAdapter.ts";
import { acpInitParams, buildAcpMcpServers, isAcpAuthRequired, openAcpSession } from "./acpMcp.ts";
import { extractAcpModels, toEffort } from "./acpModels.ts";
import { startFirstTokenClock } from "./adapterSupport.ts";
import { ALL_EFFORT_LEVELS, getBuiltInProviderSpec, tokenizeLaunchArgs } from "./catalog.ts";
import { isXaiKeyRejected } from "./cursorModels.ts";
import { handleGrokRequest, normalizeGrokUpdate } from "./grokEvents.ts";
import { errorMessage, isObject } from "./guards.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { JsonRpcResponseError, StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import {
  buildAcpPromptBlocks,
  filterImageAttachments,
  type HarnessTurnInput,
  type HarnessTurnResult,
} from "./types.ts";
import { parseAcpUsage } from "./usageParsing.ts";

const spec = getBuiltInProviderSpec("cursor");
const INITIALIZE_MS = 20_000;
const SIGN_IN_MESSAGE = "Run `grok login` to sign in, or check XAI_API_KEY.";

const GrokModel = Schema.Struct({
  modelId: Schema.String,
  name: Schema.optional(Schema.String),
  _meta: Schema.optional(
    Schema.Struct({
      totalContextTokens: Schema.optional(Schema.Number),
      reasoningEffort: Schema.optional(Schema.NullOr(Schema.String)),
      reasoningEfforts: Schema.optional(
        Schema.NullOr(Schema.Array(Schema.Struct({ value: Schema.String }))),
      ),
    }),
  ),
});
const GrokModels = Schema.Struct({
  currentModelId: Schema.optional(Schema.NullOr(Schema.String)),
  availableModels: Schema.Array(GrokModel),
});
const decodeModels = Schema.decodeUnknownOption(GrokModels);
const decodeInitialize = Schema.decodeUnknownOption(
  Schema.Struct({
    _meta: Schema.Struct({
      defaultAuthMethodId: Schema.optional(Schema.NullOr(Schema.String)),
      modelState: Schema.optional(GrokModels),
    }),
  }),
);

const grokArgs = (launchArgs: string) => [
  ...tokenizeLaunchArgs(launchArgs),
  "--no-auto-update",
  "agent",
  "--no-leader",
  "stdio",
];

const toProviderModels = (
  state: typeof GrokModels.Type | undefined,
): ReadonlyArray<ProviderModel> => {
  if (!state?.availableModels.length) return spec.fallbackModels;
  return state.availableModels.map(({ modelId, name, _meta }) => {
    const offered = new Set(_meta?.reasoningEfforts?.map((effort) => toEffort(effort.value)));
    const defaultEffort = toEffort(_meta?.reasoningEffort);
    return {
      slug: modelId,
      name: name ?? modelId,
      ...(modelId === state.currentModelId ? { isDefault: true } : {}),
      efforts: ALL_EFFORT_LEVELS.filter((level) => offered.has(level)),
      ...omitUndefined({
        defaultEffort: defaultEffort && offered.has(defaultEffort) ? defaultEffort : undefined,
      }),
    };
  });
};

export const probeGrok = async (
  binary: string,
  env: Record<string, string>,
  installed: Omit<ProviderSnapshot, "status">,
  request: typeof fetch,
): Promise<ProviderSnapshot> => {
  const rpc = new StdioJsonRpcProcess({
    command: binary,
    args: grokArgs(installed.launchArgs),
    cwd: NodeOS.homedir(),
    env,
    replaceEnv: true,
  });
  let initialized: unknown;
  try {
    initialized = await rpc.request("initialize", acpInitParams("cursor"), INITIALIZE_MS);
  } catch (error) {
    return {
      ...installed,
      status: "unavailable",
      message: safeErrorLine(errorMessage(error)) || "Failed to start Grok Build.",
    };
  } finally {
    rpc.kill();
  }

  const decoded = decodeInitialize(initialized);
  const meta = decoded._tag === "Some" ? decoded.value._meta : undefined;
  if (!meta?.defaultAuthMethodId)
    return { ...installed, status: "unauthenticated", message: SIGN_IN_MESSAGE };

  const key = env.XAI_API_KEY?.trim();
  if (key && meta.defaultAuthMethodId === "xai.api_key" && (await isXaiKeyRejected(key, request))) {
    return {
      ...installed,
      status: "unauthenticated",
      message: "xAI rejected the key. Check XAI_API_KEY or sign in again.",
    };
  }

  const models = toProviderModels(meta.modelState);
  const stored = models.some((model) => model.slug === installed.defaultModel);
  // Reviews and workers use the saved default as is, so one Grok no longer offers must not reach them.
  const fallback = models.find((model) => model.isDefault) ?? models[0];
  return {
    ...installed,
    status: "ready",
    models,
    ...(stored || !fallback ? {} : { defaultModel: fallback.slug }),
  };
};

const turnUsage = (
  promptResult: unknown,
  sessionResult: unknown,
  model: string,
): { readonly usage?: TurnUsage; readonly turnTotals?: TurnUsage } => {
  const meta = isObject(promptResult) ? promptResult._meta : undefined;
  if (!isObject(meta)) return {};
  const models = decodeModels(isObject(sessionResult) ? sessionResult.models : undefined);
  const contextWindowTokens =
    models._tag === "Some"
      ? models.value.availableModels.find((entry) => entry.modelId === model)?._meta
          ?.totalContextTokens
      : undefined;
  // The outer counts describe the last model call, so they show how full the context is.
  return omitUndefined({
    usage: parseAcpUsage({ usage: meta, contextWindowTokens }),
    turnTotals: parseAcpUsage({ usage: meta.usage }),
  });
};

const assertModelOffered = (sessionResult: unknown, model: string) => {
  const offered = extractAcpModels(sessionResult, []);
  if (model === "default" || !offered.length || offered.some((entry) => entry.slug === model))
    return;
  const names = offered.map((entry) => entry.slug).join(", ");
  throw new Error(`Grok Build does not offer ${model}. Choose one of: ${names}.`);
};

const turnError = (error: unknown) => {
  if (isAcpAuthRequired(error)) return new Error(SIGN_IN_MESSAGE, { cause: error });
  const reason = error instanceof JsonRpcResponseError ? error.detail : undefined;
  const message = [errorMessage(error), reason].filter(Boolean).join(": ");
  return new Error(safeErrorLine(message, 400) || "Grok Build failed.", { cause: error });
};

export const runGrokTurn = async (
  input: HarnessTurnInput,
  executable: string,
  env: Record<string, string>,
): Promise<HarnessTurnResult> => {
  const firstToken = startFirstTokenClock();
  let activeSessionId = input.providerSessionId;
  const onNotification = makeAcpNotificationHandler(input, () => {}, firstToken.mark);

  const rpc = new StdioJsonRpcProcess({
    command: executable,
    args: grokArgs(input.config.launchArgs),
    cwd: input.cwd,
    // Scuttle's own question tool reaches the user, so Grok's terminal one is turned off.
    env: { ...env, ...input.extraEnv, GROK_ASK_USER_QUESTION: "false" },
    replaceEnv: true,
    killTreeOnFinish: input.threadRole === "worker",
    onStarted: input.onProviderStarted,
    onNotification: ({ method, params }) => {
      // Subagents stream on this connection too, under session IDs of their own.
      if (!isObject(params) || !isObject(params.update) || params.sessionId !== activeSessionId)
        return;
      onNotification(method, { ...params, update: normalizeGrokUpdate(params.update) });
    },
    onRequest: (request) => handleGrokRequest(input, request),
  });

  const onAbort = () => {
    if (activeSessionId) rpc.notify("session/cancel", { sessionId: activeSessionId });
    rpc.abort();
  };
  if (input.signal.aborted) onAbort();
  else input.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const initialized = await rpc.request("initialize", acpInitParams("cursor"), INITIALIZE_MS);
    const capabilities = isObject(initialized) ? initialized.agentCapabilities : null;
    const mcpServers = buildAcpMcpServers(capabilities, input.mcpServer, input.externalMcpServers);
    const { sessionId, sessionResult, turnPrompt } = await openAcpSession(rpc, input, mcpServers);
    activeSessionId = sessionId;
    assertModelOffered(sessionResult, input.model);
    await applyAcpModelAndEffort(rpc, "cursor", input, sessionId, sessionResult);

    const images = filterImageAttachments(input.resolvedAttachments);
    const promptResult = await rpc.request(
      "session/prompt",
      { sessionId, prompt: buildAcpPromptBlocks(turnPrompt, images, true) },
      null,
    );
    return {
      providerSessionId: sessionId,
      ...(input.signal.aborted ? { interrupted: true } : {}),
      ...turnUsage(promptResult, sessionResult, input.model),
      ...firstToken.result(),
    };
  } catch (error) {
    if (input.signal.aborted)
      return { interrupted: true, ...omitUndefined({ providerSessionId: activeSessionId }) };
    throw turnError(error);
  } finally {
    input.signal.removeEventListener("abort", onAbort);
    await rpc.finish();
  }
};
