import type { ProviderSnapshot, TurnUsage } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  activityStarted,
  buildProviderRuntime,
  type ProbeableAdapter,
  runCliProbe,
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
  buildClaudeSteerMessage,
  buildClaudeUserContent,
  hasClaudeAuthHints,
  writeClaudeMcpConfigFile,
} from "./claudeMcpAndSteer.ts";
import { handleClaudeControlRequest } from "./claudePermissions.ts";
import { asString, isObject } from "./guards.ts";
import { terminateProcess } from "./processTermination.ts";
import { readLines } from "./stdioJsonRpc.ts";
import { presentToolActivity } from "./toolLabel.ts";
import type { ApprovalDecision, HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import {
  addTurnUsage,
  parseClaudeModelCosts,
  parseClaudeStreamedCall,
  parseClaudeTurnTotals,
  parseClaudeUsage,
} from "./usageParsing.ts";

const mapPermissionMode = (input: HarnessTurnInput): string => {
  if (input.interactionMode === "plan") return "plan";
  switch (input.runtimeMode) {
    case "full-access":
      return "bypassPermissions";
    case "auto":
      return "acceptEdits";
    case "approval-required":
      return "default";
  }
};

const buildClaudeArgs = (input: HarnessTurnInput): string[] => {
  const args = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-mode",
    mapPermissionMode(input),
    "--permission-prompt-tool",
    "stdio",
  ];
  if (input.runtimeMode === "full-access") args.push("--allow-dangerously-skip-permissions");
  if (input.model.trim().length > 0 && input.model !== "default") {
    args.push("--model", input.model);
  }
  if (input.effort) args.push("--effort", input.effort);
  if (input.providerSessionId) args.push("--resume", input.providerSessionId);
  return args;
};

const probeClaude: ProbeableAdapter["probe"] = (config, options) =>
  Effect.promise(async (): Promise<ProviderSnapshot> => {
    const spec = getBuiltInProviderSpec("claude");
    const { base, unavailable, buildRuntime } = startProbe("claude", config, spec, options);
    if (!config.enabled) return { ...base, status: "disabled" };

    const resolvedPath = resolveExecutable(config.binaryPath, spec.defaultBinary);
    if (!resolvedPath) return unavailable("Claude CLI not found on PATH.");

    const built = buildRuntime();
    if (!built.ok) return unavailable(built.message, resolvedPath);

    const probe = await runCliProbe(resolvedPath, ["--version"], built.runtime.env);
    if (!probe.ok)
      return unavailable(probe.stderr || "Failed to execute Claude CLI.", resolvedPath);

    const version = parseVersionNumber(probe.stdout || probe.stderr);
    const authed = hasClaudeAuthHints(built.runtime);
    return {
      ...base,
      resolvedPath,
      ...(version ? { version } : {}),
      status: authed ? "ready" : "unauthenticated",
      ...(authed ? {} : { message: "Run `claude login` to authenticate Claude Code." }),
    };
  });

const runClaudeTurn = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  const spec = getBuiltInProviderSpec("claude");
  const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!executable) {
    throw new Error("Claude CLI binary not found. Configure it in Settings.");
  }

  const initialContent = buildClaudeUserContent(input.prompt, input.resolvedAttachments);
  const args = buildClaudeArgs(input);
  const mcpConfigFile = writeClaudeMcpConfigFile(input.mcpServer, input.externalMcpServers);
  try {
    if (mcpConfigFile !== null) args.push("--mcp-config", mcpConfigFile.filePath);
    const runtime = buildProviderRuntime("claude", input.config);
    args.push(...runtime.extraLaunchArgs, ...tokenizeLaunchArgs(input.config.launchArgs));
    const env = buildClaudeTurnEnv(runtime.env, input.extraEnv, input.config.env);

    const firstToken = startFirstTokenClock();
    const proc = Bun.spawn([executable, ...args], {
      cwd: input.cwd,
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
    });

    let stdinClosed = false;
    let turnEnded = false;
    const writeStdin = (payload: unknown): boolean => {
      if (stdinClosed || turnEnded) return false;
      try {
        proc.stdin.write(`${JSON.stringify(payload)}\n`);
        void proc.stdin.flush();
        return true;
      } catch {
        stdinClosed = true;
        return false;
      }
    };
    const closeStdin = () => {
      if (stdinClosed) return;
      stdinClosed = true;
      try {
        void proc.stdin.end();
      } catch {}
    };

    const pendingApprovalResolvers = new Set<(decision: ApprovalDecision) => void>();
    const endTurn = (reason: string) => {
      turnEnded = true;
      for (const resolve of pendingApprovalResolvers) {
        resolve({ optionId: "deny", customText: reason });
      }
      pendingApprovalResolvers.clear();
      closeStdin();
    };

    const onAbort = () => {
      endTurn("Turn interrupted.");
      terminateProcess(proc);
    };
    if (input.signal.aborted) {
      onAbort();
    } else {
      input.signal.addEventListener("abort", onAbort, { once: true });
      writeStdin({ type: "user", message: { role: "user", content: initialContent } });
      input.registerSteer?.(async (payload) => {
        if (stdinClosed || turnEnded || input.signal.aborted) return false;
        try {
          return writeStdin(buildClaudeSteerMessage(payload.prompt, payload.attachments));
        } catch {
          return false;
        }
      });
    }

    let providerSessionId = input.providerSessionId;
    let streamedAssistant = "";
    let textBlockBreakPending = false;
    let finalResultText: string | undefined;
    let resultError: string | undefined;
    let sessionCostUsd: number | undefined;
    let sessionModelCosts: HarnessTurnResult["sessionModelCosts"];
    let turnUsage: TurnUsage | undefined;
    let turnTotals: TurnUsage | undefined;
    let lastCallUsage: TurnUsage | undefined;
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

    const onStreamEvent = (parsed: Record<string, unknown>, inner: Record<string, unknown>) => {
      const innerType = asString(inner.type);
      if (innerType === "content_block_delta" && isObject(inner.delta)) {
        const deltaType = asString(inner.delta.type);
        if (deltaType === "text_delta" && typeof inner.delta.text === "string") {
          let text = inner.delta.text;
          if (text.length > 0) {
            firstToken.mark();
            if (textBlockBreakPending) {
              textBlockBreakPending = false;
              text = paragraphSeparator(streamedAssistant, text) + text;
            }
          }
          streamedAssistant += text;
          input.emit({ kind: "assistant.delta", text });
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
      if (innerType === "message_delta" && typeof parsed.parent_tool_use_id !== "string") {
        const call = parseClaudeStreamedCall(inner);
        if (call) {
          lastCallUsage = call;
          turnTotals = addTurnUsage(turnTotals, call);
          input.emit({ kind: "usage", usage: call });
        }
      }
    };

    const onAssistantMessage = (content: ReadonlyArray<unknown>) => {
      let messageText = "";
      for (const block of content) {
        if (!isObject(block)) continue;
        if (block.type === "tool_use") onToolUse(block, true);
        else if (block.type === "text" && typeof block.text === "string") messageText += block.text;
      }
      if (messageText.length > 0 && streamedAssistant.length === 0) {
        firstToken.mark();
        streamedAssistant = messageText;
        input.emit({ kind: "assistant.replace", text: messageText });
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
        turnUsage = parsedUsage;
        input.emit({ kind: "usage", usage: parsedUsage });
      }

      if (parsed.is_error === true) {
        resultError = asString(parsed.result) ?? "Claude Code returned an error.";
      } else if (typeof parsed.result === "string" && parsed.result.length > 0) {
        finalResultText = parsed.result;
        if (streamedAssistant.length === 0) {
          input.emit({ kind: "assistant.replace", text: parsed.result });
        }
      }

      turnEnded = true;
      compaction.turnEnded();
      closeStdin();
    };

    const processEvent = (parsed: Record<string, unknown>) => {
      const sessionId = asString(parsed.session_id);
      if (sessionId && sessionId !== providerSessionId) {
        providerSessionId = sessionId;
        input.emit({ kind: "session", providerSessionId: sessionId });
      }

      switch (asString(parsed.type)) {
        case "control_request":
          void handleClaudeControlRequest({
            parsed,
            input,
            writeStdin: (payload) => {
              writeStdin(payload);
            },
            pendingResolvers: pendingApprovalResolvers,
          });
          return;
        case "system":
          compaction.handleSystemEvent(parsed);
          return;
        case "stream_event":
          if (isObject(parsed.event)) onStreamEvent(parsed, parsed.event);
          return;
        case "assistant":
          if (isObject(parsed.message) && Array.isArray(parsed.message.content)) {
            onAssistantMessage(parsed.message.content);
          }
          return;
        case "user":
          if (isObject(parsed.message) && Array.isArray(parsed.message.content)) {
            onToolResults(parsed.message.content);
          }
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
      endTurn("Claude process exited.");
      input.signal.removeEventListener("abort", onAbort);
    }

    const exitCode = await proc.exited;
    if (input.signal.aborted) {
      return {
        ...(providerSessionId ? { providerSessionId } : {}),
        ...(turnTotals ? { turnTotals } : {}),
        interrupted: true,
      };
    }
    await stderrPromise;

    if (resultError) throw new Error(resultError);
    if (exitCode !== 0 && streamedAssistant.length === 0 && !finalResultText) {
      throw new Error(stderrText.trim() || `Claude CLI exited with status ${exitCode}.`);
    }

    return {
      ...(finalResultText ? { finalText: finalResultText } : {}),
      ...(providerSessionId ? { providerSessionId } : {}),
      ...(sessionCostUsd !== undefined && sessionCostUsd > 0 ? { sessionCostUsd } : {}),
      ...(turnUsage ? { usage: turnUsage } : {}),
      ...(turnTotals ? { turnTotals } : {}),
      ...(sessionModelCosts ? { sessionModelCosts } : {}),
      ...firstToken.result(),
    };
  } finally {
    mcpConfigFile?.cleanup();
  }
};

export const claudeAdapter: ProbeableAdapter = {
  kind: "claude",
  probe: probeClaude,
  runTurn: runClaudeTurn,
};
