import type { TurnUsage } from "@scuttle/contracts";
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

type Frame = Record<string, unknown>;

const toolKey = (frame: Frame) =>
  asString(frame.tool_use_id) ?? asString(frame.tool_call_id) ?? asString(frame.id);

const errorText = (frame: Frame) => {
  const error = isObject(frame.error) ? frame.error.message : frame.error;

  return safeErrorLine(
    asString(error) ?? asString(frame.message) ?? asString(frame.result) ?? "Devin failed.",
  );
};

export const devinStream = (input: HarnessTurnInput) => {
  const { emit } = input;
  const firstToken = startFirstTokenClock();
  const tools = new Set<string>();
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

  const metrics = (frame: Frame) => {
    const counts = isObject(frame.usage) ? frame.usage : frame;
    const next = parseAcpUsage({ usage: counts });
    if (next) {
      usage = next;
      emit({ kind: "usage", usage });
    }

    const cost =
      frame.total_cost_usd ?? frame.cost_usd ?? frame.costUsd ?? counts.cost_usd ?? counts.costUsd;
    if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) costUsd = cost;
  };

  const block = (part: Frame) => {
    const key = toolKey(part);
    if (part.type === "tool_use" && key && !tools.has(key)) {
      tools.add(key);
      emit(activityStarted(key, presentToolActivity(asString(part.name) ?? "Tool", part.input)));
      return;
    }

    if (part.type === "tool_result" && key) {
      const output = asString(part.content) ?? asString(part.output);
      if (output) emit({ kind: "activity.output", key, mode: "replace", text: output });
      const failed = part.is_error === true || part.success === false || part.status === "failed";
      emit({ kind: "activity.updated", key, status: failed ? "failed" : "completed" });
      return;
    }

    const chunk =
      asString(part.text) ??
      asString(part.delta) ??
      asString(part.reasoning) ??
      asString(part.thinking) ??
      asString(part.content);
    if (!chunk) return;
    if (
      part.type === "text_delta" ||
      part.type === "assistant_delta" ||
      part.type === "assistant.delta"
    ) {
      append(chunk);
    } else if (part.type === "text") {
      if (!text.endsWith(chunk)) append(chunk);
    } else if (
      typeof part.type === "string" &&
      /^(thinking|reasoning)([._]delta)?$/.test(part.type)
    ) {
      firstToken.mark();
      emit({ kind: "thinking.delta", text: chunk });
    }
  };

  const event = (frame: Frame) => {
    const id = asString(frame.session_id) ?? asString(frame.sessionId);
    if (id && id !== providerSessionId) {
      providerSessionId = id;
      emit({ kind: "session", providerSessionId: id });
    }

    if (
      frame.type === "error" ||
      frame.type === "auth_error" ||
      (frame.type === "result" && frame.is_error === true)
    ) {
      failure = errorText(frame);
      return;
    }

    metrics(frame);
    const body = isObject(frame.event) ? frame.event : frame;
    const message = isObject(body.message) ? body.message : body;
    if (message !== frame) metrics(message);
    if (body.type === "result") {
      const result = asString(body.result);
      if (result && !text) append(result);
      return;
    }

    if (isObject(body.delta)) return block({ type: body.type, ...body.delta });
    if (isObject(body.content_block)) return block(body.content_block);
    if (body.type === "tool_result") return block(body);
    if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (!isObject(part)) continue;
        if ((body.type === "user" || message.role === "user") && part.type !== "tool_result")
          continue;
        block(part);
      }
      return;
    }

    if (
      body.type === "assistant" ||
      body.type === "assistant_message" ||
      message.role === "assistant"
    ) {
      const chunk =
        asString(message.content) ??
        asString(message.text) ??
        asString(body.message) ??
        asString(body.delta);
      if (chunk && !text.endsWith(chunk)) append(chunk);
      return;
    }

    block(body);
  };

  const line = (raw: string) => {
    const decoded = decodeEvent(raw);
    if (decoded._tag === "Some") event(decoded.value);
    else append(raw);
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

  return { line, append, finish };
};
