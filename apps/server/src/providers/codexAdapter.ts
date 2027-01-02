import { omitUndefined } from "@scuttle/shared/object";
import * as NodeOS from "node:os";
import type { ProviderModel, ProviderSnapshot, TurnUsage } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { parseCodexRateLimits } from "../services/usage/limits/codexLimits.ts";
import { reportRateLimits } from "../services/usage/limits/rateLimitFeed.ts";
import {
  activityStarted,
  buildProviderRuntime,
  type ProbeableAdapter,
  runCliProbe,
  startFirstTokenClock,
  startProbe,
} from "./adapterSupport.ts";
import { getBuiltInProviderSpec, parseVersionNumber, resolveExecutable } from "./catalog.ts";
import {
  buildCodexTurnInput,
  buildCodexUserInputResponse,
  CODEX_INITIALIZE_PARAMS,
  codexAppServerArgs,
  describeCodexItem,
  parseCodexModels,
  parseCodexUserInputQuestions,
} from "./codexHelpers.ts";
import { answerCodexServerRequest } from "./codexApprovals.ts";
import { hideCodexThread, openCodexThread } from "./codexThread.ts";
import { asString, isObject } from "./guards.ts";
import { codexTurnError } from "./quotaError.ts";
import { JsonRpcResponseError, StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import type { ApprovalDecision, HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import {
  parseCodexTokenTotal,
  parseCodexTokenUsage,
  promptTokens,
  toolResultChars,
  subtractTurnUsage,
} from "./usageParsing.ts";

const probeCodex: ProbeableAdapter["probe"] = (config, options) =>
  Effect.promise(async (): Promise<ProviderSnapshot> => {
    const spec = getBuiltInProviderSpec("codex");
    const { base, unavailable, buildRuntime } = startProbe("codex", config, spec, options);
    if (!config.enabled) return { ...base, status: "disabled" };

    const resolvedPath = resolveExecutable(config.binaryPath, spec.defaultBinary);
    if (!resolvedPath) return unavailable("Codex CLI not found on PATH.");

    const built = buildRuntime();
    if (!built.ok) return unavailable(built.message, resolvedPath);

    const versionProbe = await runCliProbe(resolvedPath, ["--version"], built.runtime.env);
    if (!versionProbe.ok) {
      return unavailable(versionProbe.stderr || "Failed to execute Codex CLI.", resolvedPath);
    }

    const version = parseVersionNumber(versionProbe.stdout || versionProbe.stderr);
    let models: ReadonlyArray<ProviderModel> = spec.fallbackModels;
    let status: ProviderSnapshot["status"] = "ready";
    let message: string | undefined;

    const rpc = new StdioJsonRpcProcess({
      command: resolvedPath,
      args: codexAppServerArgs(built.runtime, config.launchArgs),
      cwd: NodeOS.homedir(),
      env: built.runtime.env,
      replaceEnv: true,
    });

    try {
      await rpc.request("initialize", CODEX_INITIALIZE_PARAMS, 7_000);
      rpc.notify("initialized");
      const [account, modelList] = await Promise.all([
        rpc.request("account/read", {}, 6_000).catch(() => null),
        rpc.request("model/list", { includeHidden: false }, 6_000).catch(() => null),
      ]);
      const discovered = parseCodexModels(modelList);
      if (discovered.length > 0) models = discovered;
      if (isObject(account) && account.requiresOpenaiAuth === true && !account.account) {
        status = "unauthenticated";
        message = "Run `codex login` to sign in to Codex.";
      }
    } catch {
      /* keep bundled fallback models */
    } finally {
      rpc.kill();
    }

    return {
      ...base,
      resolvedPath,
      ...(version ? { version } : {}),
      status,
      ...(message ? { message } : {}),
      models: [...models],
    };
  });

const requestCodexUserInput = async (
  input: HarnessTurnInput,
  requestId: string,
  params: Record<string, unknown>,
) => {
  const questions = parseCodexUserInputQuestions(params.questions);
  const first = questions[0];
  const decision = await new Promise<ApprovalDecision>((resolve) => {
    if (input.signal.aborted) {
      resolve({ optionId: "decline", dismissed: true });
      return;
    }
    const onAbort = () => resolve({ optionId: "decline", dismissed: true });
    input.signal.addEventListener("abort", onAbort, { once: true });
    input.emit({
      kind: "approval.requested",
      requestId,
      approvalKind: "question",
      title: first?.header ?? "Codex needs your input",
      ...omitUndefined({ description: first?.question }),
      options:
        first && first.options.length > 0 ? first.options : [{ id: "Continue", label: "Continue" }],
      ...(questions.length > 0 ? { questions } : {}),
      resolve: (value) => {
        input.signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
    });
  });
  return buildCodexUserInputResponse(questions, decision);
};

const turnIdOf = (response: unknown): string | undefined =>
  isObject(response) && isObject(response.turn) ? asString(response.turn.id) : undefined;

const runCodexTurn = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  const spec = getBuiltInProviderSpec("codex");
  const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!executable) throw new Error("Codex CLI binary not found. Configure it in Settings.");
  const runtime = buildProviderRuntime("codex", input.config, input.dataDir);

  const firstToken = startFirstTokenClock();
  let providerThreadId = input.providerSessionId;
  let activeTurnId: string | undefined;
  let startingTurn = false;
  const recordTurnStart = (id: string | undefined) => {
    if (!startingTurn || !id || activeTurnId) return;
    activeTurnId = id;
    input.onPromptReceived?.();
  };
  let streamedAssistant = "";
  let finalAssistantText: string | undefined;
  const commentaryItemIds = new Set<string>();
  let latestCommentary: string | undefined;
  let streamedThinking = false;
  let latestUsage: TurnUsage | undefined;
  let threadTotalBeforeTurn: TurnUsage | undefined;
  let turnTotals: TurnUsage | undefined;

  const emitThinking = (text: string) => {
    streamedThinking = true;
    input.emit({ kind: "thinking.delta", text });
  };

  const {
    promise: turnDone,
    resolve: resolveDone,
    reject: rejectDone,
  } = Promise.withResolvers<void>();

  const onItemStarted = (item: Record<string, unknown>) => {
    const itemId = asString(item.id);
    const itemType = asString(item.type);
    if (itemType === "agentMessage") {
      if (itemId && item.phase === "commentary") {
        commentaryItemIds.add(itemId);
        if (streamedThinking) emitThinking("\n\n");
        return;
      }
      if (streamedAssistant.length > 0 && !streamedAssistant.endsWith("\n")) {
        streamedAssistant += "\n\n";
        input.emit({ kind: "assistant.delta", text: "\n\n" });
      }
      return;
    }
    if (!itemId || itemType === "userMessage" || itemType === "reasoning") return;
    input.emit(activityStarted(itemId, describeCodexItem(item)));
  };

  const onItemCompleted = (item: Record<string, unknown>) => {
    const itemId = asString(item.id);
    const itemType = asString(item.type);
    if (itemType === "agentMessage") {
      const text = asString(item.text);
      if (item.phase === "commentary" || (itemId && commentaryItemIds.has(itemId))) {
        latestCommentary = text ?? latestCommentary;
        return;
      }
      if (text) {
        finalAssistantText = text;
        if (streamedAssistant.length === 0) {
          firstToken.mark();
          input.emit({ kind: "assistant.replace", text, author: "model" });
        }
      }
      return;
    }
    if (!itemId || itemType === "userMessage" || itemType === "reasoning") return;
    const failed = item.status === "failed" || item.status === "declined";
    input.emit({
      kind: "activity.updated",
      key: itemId,
      status: failed ? "failed" : "completed",
      ...omitUndefined({
        resultChars: toolResultChars(
          item.aggregatedOutput ??
            (isObject(item.result) ? item.result.content : item.contentItems),
        ),
      }),
    });
  };

  const onNotification = (method: string, params: Record<string, unknown>) => {
    switch (method) {
      case "item/agentMessage/delta": {
        const delta = asString(params.delta);
        if (!delta) return;
        firstToken.mark();
        const itemId = asString(params.itemId);
        if (itemId && commentaryItemIds.has(itemId)) {
          emitThinking(delta);
          return;
        }
        streamedAssistant += delta;
        input.emit({ kind: "assistant.delta", text: delta });
        return;
      }
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta": {
        const delta = asString(params.delta);
        if (delta) {
          firstToken.mark();
          emitThinking(delta);
        }
        return;
      }
      case "turn/started":
        if (!params.threadId || params.threadId === providerThreadId)
          recordTurnStart(turnIdOf(params));
        return;
      case "item/started":
        if (isObject(params.item)) onItemStarted(params.item);
        return;
      case "item/completed":
        if (isObject(params.item)) onItemCompleted(params.item);
        return;
      case "item/commandExecution/outputDelta": {
        const itemId = asString(params.itemId);
        if (itemId && typeof params.delta === "string" && params.delta.length > 0) {
          input.emit({ kind: "activity.output", key: itemId, text: params.delta, mode: "append" });
        }
        return;
      }
      case "thread/tokenUsage/updated": {
        const usage = parseCodexTokenUsage(params);
        const threadTotal = parseCodexTokenTotal(params);
        if (usage && threadTotal) {
          threadTotalBeforeTurn ??= subtractTurnUsage(threadTotal, usage);
          turnTotals = subtractTurnUsage(threadTotal, threadTotalBeforeTurn);
        }
        if (usage) {
          latestUsage = {
            ...usage,
            startContextTokens: latestUsage?.startContextTokens ?? promptTokens(usage),
          };
          input.emit({ kind: "usage", usage: latestUsage, ...omitUndefined({ turnTotals }) });
        }
        return;
      }
      case "account/rateLimits/updated":
        reportRateLimits(input.config, parseCodexRateLimits(params.rateLimits));
        return;
      case "turn/completed": {
        input.onSteerReady?.(undefined);
        const turn = isObject(params.turn) ? params.turn : undefined;
        if (asString(turn?.status) !== "failed") {
          resolveDone();
          return;
        }
        rejectDone(codexTurnError(turn?.error));
      }
    }
  };

  const rpc = new StdioJsonRpcProcess({
    command: executable,
    args: codexAppServerArgs(runtime, input.config.launchArgs, input),
    cwd: input.cwd,
    env: { ...runtime.env, ...input.extraEnv },
    replaceEnv: true,
    onStarted: input.onProviderStarted,
    killTreeOnFinish: input.threadRole === "worker",
    onNotification: ({ method, params }) => {
      if (isObject(params)) onNotification(method, params);
    },
    onRequest: async ({ id, method, params }) => {
      const record = isObject(params) ? params : {};
      if (method === "item/tool/requestUserInput") {
        return await requestCodexUserInput(input, String(id), record);
      }
      return await answerCodexServerRequest(input, String(id), method, record);
    },
  });

  const onAbort = () => {
    if (providerThreadId && activeTurnId) {
      void rpc
        .request("turn/interrupt", { threadId: providerThreadId, turnId: activeTurnId }, 3_000)
        .catch(() => {});
    } else {
      rpc.abort();
    }
    resolveDone();
  };
  if (input.signal.aborted) onAbort();
  else input.signal.addEventListener("abort", onAbort, { once: true });

  try {
    await rpc.request("initialize", CODEX_INITIALIZE_PARAMS);
    rpc.notify("initialized");

    const thread = await openCodexThread(rpc, input, providerThreadId);
    providerThreadId = thread.threadId;

    startingTurn = true;
    const turnStarted = await rpc.request("turn/start", {
      threadId: providerThreadId,
      input: buildCodexTurnInput(thread.prompt, input.resolvedAttachments),
      model: input.model,
      ...omitUndefined({ effort: input.effort }),
      cwd: input.cwd,
    });
    recordTurnStart(turnIdOf(turnStarted));
    if (activeTurnId) {
      input.onSteerReady?.(async (prompt) => {
        if (input.signal.aborted) return false;
        const reply = await rpc
          .request(
            "turn/steer",
            {
              threadId: thread.threadId,
              expectedTurnId: activeTurnId,
              input: buildCodexTurnInput(prompt, undefined),
            },
            3000,
          )
          .catch((error: unknown) => {
            if (error instanceof JsonRpcResponseError) return null;
            throw error;
          });
        return isObject(reply) && reply.turnId === activeTurnId;
      });
    }

    await Promise.race([
      turnDone,
      rpc.exited.then((code) => {
        if (!input.signal.aborted && code !== 0) {
          throw new Error(rpc.stderr.trim() || `Codex app-server exited with code ${code}.`);
        }
      }),
    ]);
  } finally {
    input.signal.removeEventListener("abort", onAbort);
    input.onSteerReady?.(undefined);
    if (providerThreadId && activeTurnId) await hideCodexThread(rpc, providerThreadId);
    if (input.signal.aborted) rpc.abort();
    await rpc.finish();
  }

  // A turn that ends without a final answer still has to say something.
  const commentaryReply =
    streamedAssistant.length === 0 && !input.signal.aborted ? latestCommentary : undefined;
  const finalText = finalAssistantText ?? commentaryReply;
  return {
    ...omitUndefined({
      finalText: finalText || undefined,
      providerSessionId: providerThreadId || undefined,
    }),
    ...(input.signal.aborted ? { interrupted: true } : {}),
    ...omitUndefined({ usage: latestUsage, turnTotals }),
    ...firstToken.result(),
  };
};

export const codexAdapter: ProbeableAdapter = {
  kind: "codex",
  probe: probeCodex,
  runTurn: runCodexTurn,
};
