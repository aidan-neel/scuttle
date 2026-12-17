import type { ActivityStatus, TurnUsage } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import { activityStarted, startFirstTokenClock } from "./adapterSupport.ts";
import { asString, isObject } from "./guards.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { presentToolActivity } from "./toolLabel.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import { parseAcpUsage } from "./usageParsing.ts";

const decodeEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

type Frame = Record<string, unknown>;

const asNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const firstNumber = (
  record: Record<string, unknown>,
  keys: ReadonlyArray<string>,
): number | undefined => {
  for (const key of keys) {
    const value = asNumber(record[key]);
    if (value !== undefined) return value;
  }

  return undefined;
};

const toolKey = (frame: Frame): string | undefined =>
  asString(frame.tool_call_id) ??
  asString(frame.toolCallId) ??
  asString(frame.tool_use_id) ??
  asString(frame.callId) ??
  asString(frame.call_id) ??
  asString(frame.id);

const sessionIdOf = (frame: Frame): string | undefined => {
  const direct =
    asString(frame.session_id) ?? asString(frame.sessionId) ?? asString(frame.sessionID);
  if (direct) return direct;
  const session = isObject(frame.session) ? frame.session : undefined;

  return session ? (asString(session.id) ?? asString(session.sessionId)) : undefined;
};

const parseArguments = (raw: unknown): unknown => {
  if (typeof raw !== "string") return raw;
  const decoded = decodeJson(raw);

  return decoded._tag === "Some" ? decoded.value : raw;
};

const blockText = (part: Frame): string | undefined =>
  asString(part.text) ??
  asString(part.delta) ??
  asString(part.reasoning) ??
  asString(part.thinking) ??
  asString(part.content);

const contentText = (value: unknown): string | undefined => {
  if (typeof value === "string" && value.length > 0) return value;
  if (Array.isArray(value)) {
    const pieces = value.flatMap((entry) => {
      if (typeof entry === "string" && entry.length > 0) return [entry];
      if (!isObject(entry)) return [];
      const piece = asString(entry.text) ?? asString(entry.content) ?? asString(entry.output);

      return piece ? [piece] : [];
    });

    return pieces.length > 0 ? pieces.join("\n") : undefined;
  }
  if (isObject(value)) {
    const direct =
      asString(value.text) ??
      asString(value.content) ??
      asString(value.output) ??
      asString(value.message);
    if (direct) return direct;
    try {
      return JSON.stringify(value);
    } catch {
      return undefined;
    }
  }

  return undefined;
};

const isErrorFrame = (frame: Frame): boolean => {
  const type = asString(frame.type);
  if (type === "effect") return false;
  if (type === "error" || type === "auth_error") return true;
  if (type === "result" && frame.is_error === true) return true;
  if (frame.error !== undefined && frame.error !== null) {
    if (typeof frame.error === "string") return frame.error.length > 0;
    if (isObject(frame.error)) {
      return Boolean(asString(frame.error.message) || asString(frame.error.code));
    }
  }

  return false;
};

const errorText = (frame: Frame): string => {
  const error = isObject(frame.error) ? frame.error.message : frame.error;
  const message =
    asString(error) ??
    asString(frame.message) ??
    asString(frame.result) ??
    asString(frame.reason) ??
    "Mistral Vibe failed.";

  return safeErrorLine(message);
};

const toolResultStatus = (frame: Frame): ActivityStatus => {
  const status = asString(frame.status);
  const failed =
    frame.is_error === true ||
    frame.success === false ||
    frame.ok === false ||
    (frame.error !== undefined && frame.error !== null) ||
    status === "failed" ||
    status === "error" ||
    status === "cancelled" ||
    status === "skipped";

  return failed ? "failed" : "completed";
};

export const vibeStream = (input: HarnessTurnInput) => {
  const { emit } = input;
  const firstToken = startFirstTokenClock();
  const tools = new Set<string>();
  let toolSeq = 0;
  let lastToolKey: string | undefined;
  let providerSessionId = input.providerSessionId;
  let text = "";
  let failure: string | undefined;
  let usage: TurnUsage | undefined;
  let costUsd: number | undefined;

  const append = (chunk: string) => {
    if (!chunk) return;
    firstToken.mark();
    text += chunk;
    emit({ kind: "assistant.delta", text: chunk });
  };

  const appendIfNew = (chunk: string | undefined) => {
    if (!chunk) return;
    if (!text) return append(chunk);
    if (text.endsWith(chunk)) return;
    if (chunk.startsWith(text)) return append(chunk.slice(text.length));
    append(chunk);
  };

  const thinking = (chunk: string | undefined) => {
    if (!chunk) return;
    firstToken.mark();
    emit({ kind: "thinking.delta", text: chunk });
  };

  const startTool = (
    rawKey: string | undefined,
    name: string,
    rawInput?: unknown,
    fallbackTitle?: string,
  ) => {
    const key = rawKey && rawKey.length > 0 ? rawKey : `tool-${++toolSeq}`;
    if (!tools.has(key)) {
      tools.add(key);
      emit(activityStarted(key, presentToolActivity(name || "Tool", rawInput, fallbackTitle)));
    }
    lastToolKey = key;

    return key;
  };

  const metrics = (frame: Frame) => {
    const raw = isObject(frame.usage) ? frame.usage : frame;
    const inputTokens = firstNumber(raw, [
      "prompt_tokens",
      "promptTokens",
      "total_prompt_tokens",
      "totalPromptTokens",
      "input_tokens",
      "inputTokens",
    ]);
    const outputTokens = firstNumber(raw, [
      "completion_tokens",
      "completionTokens",
      "total_completion_tokens",
      "totalCompletionTokens",
      "output_tokens",
      "outputTokens",
    ]);
    const details = isObject(raw.prompt_tokens_details)
      ? raw.prompt_tokens_details
      : isObject(raw.input_tokens_details)
        ? raw.input_tokens_details
        : undefined;
    const cacheRead =
      firstNumber(raw, [
        "cache_read_input_tokens",
        "cacheReadTokens",
        "cached_tokens",
        "cachedTokens",
      ]) ?? (details ? firstNumber(details, ["cached_tokens", "cachedTokens"]) : undefined);
    const cacheCreation = firstNumber(raw, [
      "cache_creation_input_tokens",
      "cacheCreationTokens",
      "cache_write_tokens",
      "cacheWriteTokens",
    ]);
    if (inputTokens !== undefined || outputTokens !== undefined) {
      const next = parseAcpUsage({
        usage: {
          ...(inputTokens !== undefined ? { input_tokens: inputTokens } : {}),
          ...(outputTokens !== undefined ? { output_tokens: outputTokens } : {}),
          ...(cacheRead !== undefined ? { cache_read_input_tokens: cacheRead } : {}),
          ...(cacheCreation !== undefined ? { cache_creation_input_tokens: cacheCreation } : {}),
        },
      });
      if (next) {
        usage = next;
        emit({ kind: "usage", usage });
      }
    }
    const cost =
      firstNumber(frame, ["total_cost_usd", "cost_usd", "costUsd"]) ??
      firstNumber(raw, ["cost_usd", "costUsd", "total_cost_usd"]);
    if (cost !== undefined && cost >= 0) costUsd = cost;
  };

  const handleToolCall = (frame: Frame) => {
    const fn = isObject(frame.function) ? frame.function : undefined;
    const name =
      asString(frame.name) ??
      asString(frame.tool_name) ??
      asString(frame.toolName) ??
      asString(fn?.name) ??
      asString(frame.tool) ??
      "Tool";
    const rawInput = frame.input ?? frame.arguments ?? frame.args ?? fn?.arguments ?? fn?.args;
    startTool(toolKey(frame), name, parseArguments(rawInput));
  };

  const handleToolResult = (frame: Frame) => {
    const existing = toolKey(frame) ?? lastToolKey;
    const key = startTool(
      existing,
      asString(frame.name) ?? asString(frame.tool_name) ?? "Tool",
      undefined,
    );
    const output = contentText(frame.content ?? frame.output ?? frame.result ?? frame.text);
    if (output) emit({ kind: "activity.output", key, text: output, mode: "replace" });
    emit({ kind: "activity.updated", key, status: toolResultStatus(frame) });
  };

  const handleEffect = (frame: Frame) => {
    const detail = isObject(frame.detail) ? frame.detail : undefined;
    const state = isObject(frame.state) ? frame.state : undefined;
    const stateDisplay = state && isObject(state.display) ? state.display : undefined;
    const detailDisplay = detail && isObject(detail.display) ? detail.display : undefined;
    const display = stateDisplay ?? detailDisplay;
    const name =
      asString(detail?.toolName) ??
      asString(detail?.tool_name) ??
      asString(detail?.kind) ??
      asString(frame.toolName) ??
      asString(frame.name) ??
      "Tool";
    const key = startTool(
      asString(frame.toolCallId) ?? asString(frame.tool_call_id) ?? asString(frame.id),
      name,
      detail?.input ?? frame.input,
      asString(display?.message) ?? asString(display?.settledMessage),
    );
    const errorTextValue =
      state && isObject(state.error) ? asString(state.error.message) : undefined;
    const output =
      asString(state?.outputText) ||
      contentText(state?.output) ||
      errorTextValue ||
      (frame.error !== undefined ? contentText(frame.error) : undefined);
    if (output) emit({ kind: "activity.output", key, text: output, mode: "replace" });
    if (state) {
      const status = asString(state.status);
      const mapped: ActivityStatus =
        status === "failed" || status === "cancelled" || status === "skipped" || status === "error"
          ? "failed"
          : status === "completed"
            ? "completed"
            : "running";
      emit({ kind: "activity.updated", key, status: mapped });
    } else if (asString(frame.generationStatus) === "completed") {
      emit({ kind: "activity.updated", key, status: "completed" });
    }
  };

  const handleBlock = (part: Frame) => {
    const type = asString(part.type) ?? "";
    if (type === "tool_use" || type === "tool_call" || type === "function") {
      handleToolCall(part);
      return;
    }
    if (type === "tool_result") {
      handleToolResult(part);
      return;
    }
    const chunk = blockText(part);
    if (!chunk) return;
    if (/^(?:thinking|reasoning|thought)/u.test(type)) {
      thinking(chunk);
      return;
    }
    if (type === "text" || type === "message" || type === "output_text") {
      appendIfNew(chunk);
      return;
    }
    if (/delta$/u.test(type) || /\.delta$/u.test(type) || type === "content_block_delta") {
      append(chunk);
    }
  };

  const handleAssistantMessage = (message: Frame, entry: Frame) => {
    const content = message.content ?? entry.content;
    if (typeof content === "string") appendIfNew(content);
    else if (Array.isArray(content)) {
      for (const part of content) {
        if (isObject(part)) handleBlock(part);
      }
    }
    const toolCalls = message.tool_calls ?? entry.tool_calls;
    if (Array.isArray(toolCalls)) {
      for (const call of toolCalls) {
        if (isObject(call)) handleToolCall(call);
      }
    }
    const delta = entry.delta ?? message.delta;
    if (typeof delta === "string") append(delta);
    else if (isObject(delta)) handleBlock(delta);
    const textField = asString(message.text) ?? asString(entry.text);
    if (textField) appendIfNew(textField);
    const reasoning =
      asString(message.reasoning_content) ??
      asString(entry.reasoning_content) ??
      asString(message.reasoning) ??
      asString(entry.reasoning);
    if (reasoning) thinking(reasoning);
  };

  const handle = (frame: Frame) => {
    const entry = isObject(frame.entry) ? frame.entry : isObject(frame.event) ? frame.event : frame;
    const id = sessionIdOf(frame) ?? sessionIdOf(entry);
    if (id && id !== providerSessionId) {
      providerSessionId = id;
      emit({ kind: "session", providerSessionId: id });
    }
    if (isErrorFrame(entry)) {
      failure = errorText(entry);
      return;
    }

    metrics(frame);
    if (entry !== frame) metrics(entry);

    const type = asString(entry.type) ?? "";
    if (type === "effect") return handleEffect(entry);
    if (type === "reasoning" || type === "thinking") {
      thinking(asString(entry.text) ?? asString(entry.content) ?? asString(entry.delta));
      return;
    }
    if (type === "tool_call" || type === "tool_use" || type === "tool.started") {
      handleToolCall(entry);
      return;
    }
    if (
      type === "tool_result" ||
      type === "tool.completed" ||
      type === "function_call_output" ||
      type === "tool.execution_end"
    ) {
      handleToolResult(entry);
      return;
    }

    const message = isObject(entry.message) ? entry.message : entry;
    const role = asString(message.role) ?? asString(entry.role);
    if (role === "user" || role === "system") return;
    if (role === "tool") return handleToolResult(entry);
    if (role === "assistant" || type === "assistant" || type === "assistant_message") {
      return handleAssistantMessage(message, entry);
    }
    if (Array.isArray(entry.tool_calls)) {
      for (const call of entry.tool_calls) {
        if (isObject(call)) handleToolCall(call);
      }
    }
    if (type === "result") {
      const result = asString(entry.result);
      if (result && !text) appendIfNew(result);
      return;
    }

    const delta = entry.delta;
    if (typeof delta === "string") return append(delta);
    if (isObject(delta)) {
      const deltaType = asString(delta.type) ?? type;
      const chunk = blockText(delta);
      if (!chunk) return;
      if (/thinking|reasoning/u.test(deltaType)) return thinking(chunk);
      if (/text|assistant|delta/u.test(deltaType) || deltaType === "") return append(chunk);
      return;
    }
    if (/delta$/u.test(type) || /\.delta$/u.test(type)) {
      const chunk = blockText(entry);
      if (chunk) append(chunk);
      return;
    }
    if (type === "text" || type === "message" || type === "output_text") {
      const chunk = blockText(entry);
      if (chunk) appendIfNew(chunk);
      return;
    }
    if (Array.isArray(entry.content)) {
      for (const part of entry.content) {
        if (isObject(part)) handleBlock(part);
      }
    }
  };

  const line = (raw: string) => {
    if (!raw.trim()) return;
    const decoded = decodeEvent(raw);
    if (decoded._tag === "Some") handle(decoded.value);
    else append(raw);
  };

  const finish = (): HarnessTurnResult => {
    if (input.signal.aborted) {
      return { interrupted: true, ...omitUndefined({ providerSessionId }) };
    }
    if (failure) throw new Error(failure);

    return {
      ...omitUndefined({
        providerSessionId,
        finalText: text.trimEnd() || undefined,
        usage,
        costUsd,
      }),
      ...firstToken.result(),
    };
  };

  return { line, finish };
};
