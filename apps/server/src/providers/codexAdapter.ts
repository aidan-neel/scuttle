import { omitUndefined } from "@scuttle/shared/object";
import * as NodeOS from "node:os";
import type { ProviderModel, ProviderSnapshot, TurnUsage } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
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
  buildCodexMcpConfig,
  buildCodexTurnInput,
  buildCodexUserInputResponse,
  CODEX_INITIALIZE_PARAMS,
  codexAppServerArgs,
  describeCodexItem,
  mapApprovalPolicy,
  mapSandbox,
  parseCodexModels,
  parseCodexUserInputQuestions,
} from "./codexHelpers.ts";
import { asString, isObject } from "./guards.ts";
import { StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import type { ApprovalDecision, HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import { parseCodexTokenUsage } from "./usageParsing.ts";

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

const APPROVAL_METHODS = new Set([
  "item/commandExecution/requestApproval",
  "item/fileChange/requestApproval",
]);

const requestCodexApproval = async (
  input: HarnessTurnInput,
  requestId: string,
  method: string,
  params: Record<string, unknown>,
) => {
  if (input.runtimeMode === "full-access") return { decision: "accept" };
  const reason = asString(params.reason);
  const command = asString(params.command) ?? reason;
  const decision = await new Promise<ApprovalDecision>((resolve) => {
    input.emit({
      kind: "approval.requested",
      requestId,
      approvalKind: "permission",
      title:
        method === "item/commandExecution/requestApproval"
          ? "Approve command execution"
          : "Approve file changes",
      ...omitUndefined({ description: reason, command }),
      options: [
        { id: "accept", label: "Approve once" },
        { id: "acceptForSession", label: "Approve for session" },
        { id: "decline", label: "Decline" },
      ],
      resolve,
    });
  });
  return { decision: decision.optionId };
};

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

const openCodexThread = async (
  rpc: StdioJsonRpcProcess,
  input: HarnessTurnInput,
  storedThreadId: string | undefined,
): Promise<{ readonly threadId: string; readonly prompt: string }> => {
  const sessionParams = {
    cwd: input.cwd,
    model: input.model,
    approvalPolicy: mapApprovalPolicy(input.runtimeMode),
    sandbox: mapSandbox(input.runtimeMode),
    ...buildCodexMcpConfig(input.mcpServer, input.externalMcpServers),
  };
  if (storedThreadId) {
    const resumed = await rpc
      .request("thread/resume", { threadId: storedThreadId, ...sessionParams })
      .catch(() => null);
    if (isObject(resumed)) return { threadId: storedThreadId, prompt: input.prompt };
  }

  const started = await rpc.request("thread/start", sessionParams);
  const threadId =
    isObject(started) && isObject(started.thread) ? asString(started.thread.id) : undefined;
  if (!threadId) throw new Error("Codex app-server did not return a thread ID.");
  input.emit({ kind: "session", providerSessionId: threadId });
  const prompt = storedThreadId ? (input.freshSessionPrompt ?? input.prompt) : input.prompt;
  return { threadId, prompt };
};

const runCodexTurn = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  const spec = getBuiltInProviderSpec("codex");
  const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!executable) throw new Error("Codex CLI binary not found. Configure it in Settings.");
  const runtime = buildProviderRuntime("codex", input.config);

  const firstToken = startFirstTokenClock();
  let providerThreadId = input.providerSessionId;
  let activeTurnId: string | undefined;
  let streamedAssistant = "";
  let finalAssistantText: string | undefined;
  const commentaryItemIds = new Set<string>();
  let latestCommentary: string | undefined;
  let streamedThinking = false;
  let latestUsage: TurnUsage | undefined;
  let turnEnded = false;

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
          input.emit({ kind: "assistant.replace", text });
        }
      }
      return;
    }
    if (!itemId || itemType === "userMessage" || itemType === "reasoning") return;
    const failed = item.status === "failed" || item.status === "declined";
    input.emit({ kind: "activity.updated", key: itemId, status: failed ? "failed" : "completed" });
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
        if (isObject(params.turn) && !activeTurnId) activeTurnId = asString(params.turn.id);
        return;
      case "item/started":
        if (isObject(params.item)) onItemStarted(params.item);
        return;
      case "item/completed":
        if (isObject(params.item)) onItemCompleted(params.item);
        return;
      case "thread/tokenUsage/updated": {
        const usage = parseCodexTokenUsage(params);
        if (usage) {
          latestUsage = usage;
          input.emit({ kind: "usage", usage });
        }
        return;
      }
      case "turn/completed": {
        turnEnded = true;
        const turn = isObject(params.turn) ? params.turn : undefined;
        if (asString(turn?.status) !== "failed") {
          resolveDone();
          return;
        }
        const error = isObject(turn?.error) ? turn.error : undefined;
        rejectDone(new Error(asString(error?.message) ?? "Codex turn failed."));
      }
    }
  };

  const rpc = new StdioJsonRpcProcess({
    command: executable,
    args: codexAppServerArgs(runtime, input.config.launchArgs),
    cwd: input.cwd,
    env: { ...runtime.env, ...input.extraEnv },
    replaceEnv: true,
    onNotification: ({ method, params }) => {
      if (isObject(params)) onNotification(method, params);
    },
    onRequest: async ({ id, method, params }) => {
      const record = isObject(params) ? params : {};
      if (APPROVAL_METHODS.has(method)) {
        return await requestCodexApproval(input, String(id), method, record);
      }
      if (method === "item/tool/requestUserInput") {
        return await requestCodexUserInput(input, String(id), record);
      }
      return {};
    },
  });

  const onAbort = () => {
    turnEnded = true;
    if (providerThreadId && activeTurnId) {
      void rpc
        .request("turn/interrupt", { threadId: providerThreadId, turnId: activeTurnId }, 3_000)
        .catch(() => {});
    }
    rpc.kill();
    resolveDone();
  };
  if (input.signal.aborted) onAbort();
  else input.signal.addEventListener("abort", onAbort, { once: true });

  try {
    await rpc.request("initialize", CODEX_INITIALIZE_PARAMS);
    rpc.notify("initialized");

    const thread = await openCodexThread(rpc, input, providerThreadId);
    providerThreadId = thread.threadId;

    const turnStarted = await rpc.request("turn/start", {
      threadId: providerThreadId,
      input: buildCodexTurnInput(thread.prompt, input.resolvedAttachments),
      model: input.model,
      ...omitUndefined({ effort: input.effort }),
      cwd: input.cwd,
    });
    activeTurnId = turnIdOf(turnStarted) ?? activeTurnId;

    input.registerSteer?.(async (payload) => {
      if (turnEnded || input.signal.aborted || !providerThreadId || !activeTurnId) return false;
      try {
        await rpc.request("turn/steer", {
          threadId: providerThreadId,
          expectedTurnId: activeTurnId,
          input: buildCodexTurnInput(payload.prompt, payload.attachments),
        });
        return true;
      } catch {
        return false;
      }
    });

    await Promise.race([
      turnDone,
      rpc.exited.then((code) => {
        if (!input.signal.aborted && code !== 0) {
          throw new Error(rpc.stderr.trim() || `Codex app-server exited with code ${code}.`);
        }
      }),
    ]);
  } finally {
    turnEnded = true;
    input.signal.removeEventListener("abort", onAbort);
    rpc.kill();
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
    ...omitUndefined({ usage: latestUsage }),
    ...firstToken.result(),
  };
};

export const codexAdapter: ProbeableAdapter = {
  kind: "codex",
  probe: probeCodex,
  runTurn: runCodexTurn,
};
