import type { TurnUsage } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import { activityStarted, startFirstTokenClock } from "./adapterSupport.ts";
import { asString, isObject } from "./guards.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { presentToolActivity } from "./toolLabel.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import { parseClaudeUsage } from "./usageParsing.ts";

const decodeEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

type Frame = Record<string, unknown>;

const contentText = (value: unknown): string => {
  if (!Array.isArray(value)) return asString(value) ?? "";

  return value
    .filter(isObject)
    .map((part) => {
      const item = isObject(part.content) ? part.content : part;
      return asString(item.text) ?? "";
    })
    .join("");
};

export const cursorStream = (input: HarnessTurnInput) => {
  const { emit } = input;
  const firstToken = startFirstTokenClock();
  const tools = new Set<string>();
  let providerSessionId = input.providerSessionId;
  let text = "";
  let failure: string | undefined;
  let usage: TurnUsage | undefined;
  let costUsd: number | undefined;

  const append = (chunk: string, thinking = false) => {
    if (!chunk) return;
    firstToken.mark();
    if (!thinking) text += chunk;
    emit({ kind: thinking ? "thinking.delta" : "assistant.delta", text: chunk });
  };

  const tool = (frame: Frame) => {
    const key =
      asString(frame.toolCallId) ??
      asString(frame.call_id) ??
      asString(frame.tool_call_id) ??
      asString(frame.id);
    if (!key) return;

    const [variant, payload] = isObject(frame.tool_call)
      ? (Object.entries(frame.tool_call)[0] ?? [])
      : [];
    const call = isObject(payload) ? payload : frame;
    if (!tools.has(key)) {
      tools.add(key);
      const name =
        asString(frame.toolName) ??
        asString(frame.name) ??
        variant?.replace(/ToolCall$/, "") ??
        asString(frame.title) ??
        "Tool";
      emit(
        activityStarted(key, presentToolActivity(name, call.rawInput ?? call.args ?? call.input)),
      );
    }

    const output = frame.rawOutput ?? call.result ?? call.output;
    const detail =
      contentText(frame.content) ||
      asString(output) ||
      (output != null ? JSON.stringify(output) : "");
    if (detail) emit({ kind: "activity.output", key, mode: "replace", text: detail });

    const status = frame.status ?? frame.subtype;
    const failed =
      status === "failed" || frame.is_error === true || (isObject(output) && "error" in output);
    if (failed || status === "completed" || frame.type === "tool_result") {
      emit({ kind: "activity.updated", key, status: failed ? "failed" : "completed" });
    }
  };

  const line = (raw: string) => {
    const decoded = decodeEvent(raw);
    if (decoded._tag === "None") return append(raw);
    const frame = decoded.value;
    const id = asString(frame.sessionId) ?? asString(frame.session_id);
    if (id && id !== providerSessionId) {
      providerSessionId = id;
      emit({ kind: "session", providerSessionId: id });
    }

    if (frame.type === "error" || (frame.is_error === true && frame.type === "result")) {
      const error = isObject(frame.error) ? frame.error.message : frame.error;
      failure = safeErrorLine(
        asString(frame.message) ??
          asString(error) ??
          asString(frame.result) ??
          "Grok Build failed.",
      );
      return;
    }

    const next = parseClaudeUsage(frame);
    if (next) {
      usage = next;
      emit({ kind: "usage", usage });
    }
    if (typeof frame.total_cost_usd === "number" && frame.total_cost_usd >= 0)
      costUsd = frame.total_cost_usd;

    const delta = isObject(frame.delta) ? frame.delta.text : frame.delta;
    const chunk =
      asString(frame.data) ?? asString(delta) ?? asString(frame.text) ?? contentText(frame.content);
    switch (frame.type) {
      case "thought":
      case "thinking":
      case "thinking_delta":
      case "reasoning":
      case "reasoning_delta":
        return append(chunk || asString(frame.thinking) || asString(frame.reasoning) || "", true);
      case "text":
      case "text_delta":
      case "assistant_delta":
      case "assistant.delta":
        return append(chunk);
      case "assistant":
        return append(isObject(frame.message) ? contentText(frame.message.content) : chunk);
      case "tool_call":
      case "tool_call_update":
      case "tool_result":
        return tool(frame);
      case "result":
        if (!text) append(asString(frame.result) ?? "");
    }
  };

  const finish = (): HarnessTurnResult => {
    if (input.signal.aborted) return { interrupted: true, ...omitUndefined({ providerSessionId }) };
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
