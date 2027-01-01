import { omitUndefined } from "@scuttle/shared/object";
import type { ProviderConfig, ProviderSnapshot, TurnUsage } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { parseClaudeRateLimitEvent } from "../services/usage/limits/claudeLimits.ts";
import { reportRateLimits } from "../services/usage/limits/rateLimitFeed.ts";
import { RUNTIME_POLICY } from "./runtimePolicy.ts";
import {
  activityStarted,
  buildProviderRuntime,
  type ProbeableAdapter,
  type ProbeOptions,
  startFirstTokenClock,
  startProbe,
} from "./adapterSupport.ts";
import { paragraphSeparator } from "./assistantTextJoin.ts";
import {
  getBuiltInProviderSpec,
  parseVersionNumber,
  resolveExecutable,
  tokenizeLaunchArgs,
} from "./catalog.ts";
import { makeClaudeCompactionTracker } from "./claudeCompaction.ts";
import { buildClaudeTurnEnv } from "./claudeEnv.ts";
import {
  assistantText,
  type HarnessNotice,
  isSynthetic,
  readHarnessNotice,
} from "./claudeHarnessNotice.ts";
import {
  buildClaudeUserContent,
  claudeMcpCliArgs,
  hasClaudeAuthHints,
  writeClaudeMcpConfigFile,
} from "./claudeMcpAndSteer.ts";
import { readClaudeModels } from "./claudeModels.ts";
import { handleClaudeControlRequest } from "./claudePermissions.ts";
import { claudeCli } from "./claudeProbeCli.ts";
import { ClaudeSessionLostError, claudeFailure } from "./claudeResultError.ts";
import { countLiveBackgroundTasks, makeClaudeStdin } from "./claudeStdin.ts";
import { claudeDuplicateBuiltIns, mergeDisallowedTools } from "./claudeToolGate.ts";
import { asString, errorMessage, isObject } from "./guards.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { claudeResultError, isClaudeLimitRejection } from "./quotaError.ts";
import { ABORTED_RUN_WAIT_MS } from "./processTermination.ts";
import { superviseProvider } from "./providerTree.ts";
import { readLines } from "./stdioJsonRpc.ts";
import { presentToolActivity } from "./toolLabel.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import { trackWorker } from "./workerProcesses.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";
import {
  addTurnUsage,
  parseClaudeModelCosts,
  parseClaudeStreamedCall,
  parseClaudeTurnTotals,
  parseClaudeUsage,
  promptTokens,
  toolResultChars,
} from "./usageParsing.ts";

const claudePermissionMode = (input: HarnessTurnInput): string =>
  input.interactionMode === "plan"
    ? "plan"
    : RUNTIME_POLICY[input.runtimeMode].claude.permissionMode;

export const buildClaudeArgs = (input: HarnessTurnInput): string[] => {
  const args = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-mode",
    claudePermissionMode(input),
    "--permission-prompt-tool",
    "stdio",
  ];
  if (RUNTIME_POLICY[input.runtimeMode].claude.skipPermissionsFlag)
    args.push("--allow-dangerously-skip-permissions");
  if (input.model.trim().length > 0 && input.model !== "default") {
    args.push("--model", input.model);
  }
  if (input.effort) args.push("--effort", input.effort);
  if (input.providerSessionId) args.push("--resume", input.providerSessionId);
  return args;
};

export const probeClaude = Effect.fn("Claude.probe")(function* (
  config: ProviderConfig,
  options?: ProbeOptions,
  cli: typeof claudeCli = claudeCli,
): Effect.fn.Return<ProviderSnapshot> {
  const spec = getBuiltInProviderSpec("claude");
  const { base, unavailable, buildRuntime } = startProbe("claude", config, spec, options);
  if (!config.enabled) return { ...base, status: "disabled" };

  const warn = (reason: string) =>
    Effect.logWarning(
      `Claude model discovery failed for ${config.id}, using fallback models: ${safeErrorLine(reason)}`,
    );
  const failed = (reason: string, path?: string) =>
    warn(reason).pipe(Effect.as(unavailable(reason, path)));
  const resolvedPath = resolveExecutable(config.binaryPath, spec.defaultBinary);
  if (!resolvedPath) return yield* failed("Claude CLI not found on PATH.");

  const built = buildRuntime();
  if (!built.ok) return yield* failed(built.message, resolvedPath);
  const { env } = built.runtime;
  const probe = yield* Effect.promise(() => cli.version(resolvedPath, ["--version"], env));
  if (!probe.ok)
    return yield* failed(
      safeErrorLine(probe.stderr) || "Failed to execute Claude CLI.",
      resolvedPath,
    );

  const version = parseVersionNumber(probe.stdout || probe.stderr);
  const installed = { ...base, resolvedPath, ...omitUndefined({ version }) };
  const discovery = yield* Effect.tryPromise({
    try: async (signal) => readClaudeModels(await cli.initialize(resolvedPath, env, signal)),
    catch: errorMessage,
  }).pipe(Effect.timeout("5 seconds"), Effect.result);
  if (discovery._tag === "Failure") {
    const cause = discovery.failure;
    yield* warn(typeof cause === "string" ? cause : "Timed out after 5 seconds");
    if (yield* Effect.promise(() => hasClaudeAuthHints(built.runtime)))
      return { ...installed, status: "ready" };
  } else if (discovery.success) {
    return { ...installed, status: "ready", models: discovery.success };
  } else {
    yield* warn("Claude Code is not signed in.");
  }
  return {
    ...installed,
    status: "unauthenticated",
    message: "Run `claude login` to authenticate Claude Code.",
  };
});

const runClaudeSession = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  const spec = getBuiltInProviderSpec("claude");
  const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!executable) {
    throw new Error("Claude CLI binary not found. Configure it in Settings.");
  }

  const initialContent = buildClaudeUserContent(input.prompt, input.resolvedAttachments);
  const args = buildClaudeArgs(input);
  const mcpConfigFile = writeClaudeMcpConfigFile(input.mcpServer, input.externalMcpServers);
  try {
    const runtime = buildProviderRuntime("claude", input.config, input.dataDir);
    const launchArgs = [...runtime.extraLaunchArgs, ...tokenizeLaunchArgs(input.config.launchArgs)];
    args.push(...claudeMcpCliArgs(mcpConfigFile, input.threadRole, launchArgs));
    args.push(...mergeDisallowedTools(launchArgs, claudeDuplicateBuiltIns(input)));
    const env = buildClaudeTurnEnv(runtime.env, input.extraEnv, input.config.env, {
      compactAtTokens: input.compactAtTokens,
      contextWindowTokens: input.contextWindowTokens,
    });

    const firstToken = startFirstTokenClock();
    const target = resolveSpawnTarget(executable, args);
    const proc = Bun.spawn([target.command, ...target.args], {
      cwd: input.cwd,
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      detached: process.platform !== "win32",
      windowsHide: true,
    });

    const tree = superviseProvider(proc, { killTreeOnExit: input.threadRole === "worker" });
    input.onProviderStarted?.(tree);
    trackWorker(proc, input.extraEnv?.SCUTTLE_DELEGATION_ID);
    const stdin = makeClaudeStdin(proc.stdin);
    const onAbort = () => {
      stdin.endTurn("Turn interrupted.");
      void tree.stop();
    };
    if (input.signal.aborted) {
      onAbort();
    } else {
      input.signal.addEventListener("abort", onAbort, { once: true });
      stdin.write({ type: "user", message: { role: "user", content: initialContent } });
    }

    let providerSessionId = input.providerSessionId;
    let streamedAssistant = "";
    let harnessNotice: HarnessNotice | undefined;
    let textBlockBreakPending = false;
    let finalResultText: string | undefined;
    let failedResult: Record<string, unknown> | undefined;
    let limitRejected = false;
    let sessionCostUsd: number | undefined;
    let sessionModelCosts: HarnessTurnResult["sessionModelCosts"];
    let turnUsage: TurnUsage | undefined;
    let turnTotals: TurnUsage | undefined;
    let currentCall:
      | { priorTotals: TurnUsage | undefined; usage: TurnUsage | undefined }
      | undefined;
    let lastCallUsage: TurnUsage | undefined;
    let startContextTokens: number | undefined;
    const seenToolIds = new Set<string>();
    const compaction = makeClaudeCompactionTracker(input.emit);

    let stderrText = "";
    const stderrPromise = (async () => {
      try {
        stderrText = await new Response(proc.stderr).text();
      } catch {}
    })();

    const onToolUse = (block: Record<string, unknown>, updateIfSeen: boolean) => {
      const toolId = asString(block.id);
      if (!toolId) return;
      const seen = seenToolIds.has(toolId);
      if (seen && !updateIfSeen) return;

      const presentation = presentToolActivity(asString(block.name) ?? "tool", block.input);
      if (!seen) {
        seenToolIds.add(toolId);
        input.emit(activityStarted(toolId, presentation));
        return;
      }
      input.emit({
        kind: "activity.updated",
        key: toolId,
        status: "running",
        label: presentation.label,
        activeLabel: presentation.activeLabel,
        ...(presentation.detail ? { detail: presentation.detail } : {}),
      });
    };

    const onTextDelta = (delta: string) => {
      let text = delta;
      if (text.length > 0) {
        firstToken.mark();
        if (textBlockBreakPending) {
          textBlockBreakPending = false;
          text = paragraphSeparator(streamedAssistant, text) + text;
        }
      }
      streamedAssistant += text;
      input.emit({ kind: "assistant.delta", text });
    };

    const onStreamEvent = (parsed: Record<string, unknown>, inner: Record<string, unknown>) => {
      const innerType = asString(inner.type);
      if (innerType === "content_block_delta" && isObject(inner.delta)) {
        const deltaType = asString(inner.delta.type);
        if (deltaType === "text_delta" && typeof inner.delta.text === "string") {
          onTextDelta(inner.delta.text);
        } else if (deltaType === "thinking_delta" && typeof inner.delta.thinking === "string") {
          if (inner.delta.thinking.length > 0) firstToken.mark();
          input.emit({ kind: "thinking.delta", text: inner.delta.thinking });
        }
      } else if (innerType === "content_block_start" && isObject(inner.content_block)) {
        firstToken.mark();
        const block = inner.content_block;
        if (block.type === "text" && streamedAssistant.length > 0) {
          textBlockBreakPending = true;
        } else if (block.type === "tool_use") {
          onToolUse(block, false);
        }
      }
      // Subagent calls carry a parent id and must not stand in for this thread's context.
      if (typeof parsed.parent_tool_use_id === "string") return;
      // A call's input is billed from its start, so a turn stopped before the call ends still has a price.
      if (innerType === "message_start" && isObject(inner.message)) {
        harnessNotice = undefined;
        const call = parseClaudeStreamedCall(inner.message);
        currentCall = { priorTotals: turnTotals, usage: call };
        if (call) {
          startContextTokens ??= promptTokens(call);
          turnTotals = addTurnUsage(currentCall.priorTotals, call);
          input.emit({
            kind: "usage",
            usage: { ...call, ...omitUndefined({ startContextTokens }) },
            turnTotals,
          });
        }
      } else if (innerType === "message_delta") {
        const call = parseClaudeStreamedCall(inner, currentCall?.usage);
        if (call) {
          const priorTotals = currentCall ? currentCall.priorTotals : turnTotals;
          if (currentCall) currentCall.usage = call;
          lastCallUsage = call;
          turnTotals = addTurnUsage(priorTotals, call);
          input.emit({
            kind: "usage",
            usage: { ...call, ...omitUndefined({ startContextTokens }) },
            turnTotals,
          });
        }
      } else if (innerType === "message_stop") {
        currentCall = undefined;
      }
    };

    const onAssistantMessage = (
      frame: Record<string, unknown>,
      message: Record<string, unknown>,
      content: ReadonlyArray<unknown>,
    ) => {
      for (const block of content) {
        if (isObject(block) && block.type === "tool_use") onToolUse(block, true);
      }
      const messageText = assistantText(content);
      const notice = readHarnessNotice(frame, message, messageText);
      if (typeof frame.parent_tool_use_id !== "string") harnessNotice = notice;
      if (notice) return;
      if (messageText.length > 0 && streamedAssistant.length === 0) {
        firstToken.mark();
        streamedAssistant = messageText;
        input.emit({
          kind: "assistant.replace",
          text: messageText,
          author: isSynthetic(message) ? "harness" : "model",
        });
      }
    };

    const onToolResults = (content: ReadonlyArray<unknown>) => {
      for (const block of content) {
        if (!isObject(block) || block.type !== "tool_result") continue;
        const toolUseId = asString(block.tool_use_id);
        if (!toolUseId) continue;
        input.emit({
          kind: "activity.updated",
          key: toolUseId,
          ...omitUndefined({ resultChars: toolResultChars(block.content) }),
          status: block.is_error === true ? "failed" : "completed",
        });
      }
    };

    const onResult = (parsed: Record<string, unknown>) => {
      if (typeof parsed.total_cost_usd === "number" && Number.isFinite(parsed.total_cost_usd)) {
        sessionCostUsd = parsed.total_cost_usd;
      }
      turnTotals = parseClaudeTurnTotals(parsed) ?? turnTotals;
      sessionModelCosts = parseClaudeModelCosts(parsed);
      const parsedUsage = parseClaudeUsage(parsed, input.model, lastCallUsage);
      if (parsedUsage) {
        turnUsage = { ...parsedUsage, ...omitUndefined({ startContextTokens }) };
        input.emit({ kind: "usage", usage: turnUsage });
      }

      if (parsed.is_error === true) {
        failedResult = parsed;
      } else if (
        typeof parsed.result === "string" &&
        parsed.result.length > 0 &&
        parsed.result !== harnessNotice?.text
      ) {
        finalResultText = parsed.result;
        if (streamedAssistant.length === 0) {
          input.emit({ kind: "assistant.replace", text: parsed.result, author: "model" });
        }
      }

      stdin.replySettled();
      compaction.turnEnded();
    };

    const processEvent = (parsed: Record<string, unknown>) => {
      const sessionId = asString(parsed.session_id);
      if (sessionId && sessionId !== providerSessionId) {
        providerSessionId = sessionId;
        input.emit({ kind: "session", providerSessionId: sessionId });
      }

      const type = asString(parsed.type);
      if (type === "control_request" || type === "stream_event" || type === "assistant") {
        stdin.replyStarted();
      }
      switch (type) {
        case "control_request":
          void handleClaudeControlRequest({
            parsed,
            input,
            writeStdin: (payload) => {
              stdin.write(payload);
            },
            pendingResolvers: stdin.pendingApprovals,
          });
          return;
        case "system":
          if (parsed.subtype === "init") stdin.replyStarted();
          else if (parsed.subtype === "background_tasks_changed") {
            stdin.backgroundTasksChanged(countLiveBackgroundTasks(parsed.tasks));
          }
          compaction.handleSystemEvent(parsed);
          return;
        case "stream_event":
          if (isObject(parsed.event)) onStreamEvent(parsed, parsed.event);
          return;
        case "assistant":
          if (isObject(parsed.message) && Array.isArray(parsed.message.content)) {
            onAssistantMessage(parsed, parsed.message, parsed.message.content);
          }
          return;
        case "user":
          if (isObject(parsed.message) && Array.isArray(parsed.message.content)) {
            onToolResults(parsed.message.content);
          }
          return;
        case "rate_limit_event":
          limitRejected = isClaudeLimitRejection(parsed);
          reportRateLimits(input.config, parseClaudeRateLimitEvent(parsed));
          return;
        case "result":
          onResult(parsed);
      }
    };

    try {
      const reader = proc.stdout.getReader();
      void proc.exited.then(() => {
        if (input.signal.aborted) reader.cancel().catch(() => undefined);
      });
      await readLines(reader, (line) => {
        try {
          const parsed: unknown = JSON.parse(line);
          if (isObject(parsed)) processEvent(parsed);
        } catch {
          // Ignore non-JSON diagnostic lines.
        }
      });
    } finally {
      stdin.endTurn("Claude process exited.");
      input.signal.removeEventListener("abort", onAbort);
    }

    const exitCode = await proc.exited;
    if (input.threadRole === "worker") {
      await Promise.race([tree.ended, Bun.sleep(ABORTED_RUN_WAIT_MS)]);
    }
    if (input.signal.aborted) {
      return {
        ...omitUndefined({ providerSessionId: providerSessionId || undefined, turnTotals }),
        interrupted: true,
      };
    }
    await stderrPromise;

    if (failedResult) throw claudeFailure(failedResult, { stderr: stderrText, limitRejected });
    if (harnessNotice?.kind === "api-error")
      throw claudeResultError(harnessNotice.text, limitRejected);
    if (exitCode !== 0 && streamedAssistant.length === 0 && !finalResultText) {
      throw new Error(stderrText.trim() || `Claude CLI exited with status ${exitCode}.`);
    }

    return {
      ...omitUndefined({
        finalText: finalResultText || undefined,
        providerSessionId: providerSessionId || undefined,
      }),
      ...(sessionCostUsd !== undefined && sessionCostUsd > 0 ? { sessionCostUsd } : {}),
      ...omitUndefined({ usage: turnUsage, turnTotals, sessionModelCosts }),
      ...firstToken.result(),
    };
  } finally {
    mcpConfigFile?.cleanup();
  }
};

const runClaudeTurn = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  try {
    return await runClaudeSession(input);
  } catch (error) {
    if (!(error instanceof ClaudeSessionLostError) || !input.providerSessionId) throw error;
    return runClaudeSession({
      ...input,
      providerSessionId: undefined,
      prompt: input.freshSessionPrompt ?? input.prompt,
    });
  }
};

export const claudeAdapter: ProbeableAdapter = {
  kind: "claude",
  probe: probeClaude,
  runTurn: runClaudeTurn,
};
