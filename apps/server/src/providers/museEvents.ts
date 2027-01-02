import type { TurnUsage } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import { activityStarted, startFirstTokenClock } from "./adapterSupport.ts";
import { presentToolActivity } from "./toolLabel.ts";
import type { HarnessTurnInput } from "./types.ts";
import { addTurnUsage } from "./usageParsing.ts";

const optionalText = Schema.optionalKey(Schema.String);
const Item = Schema.Struct({
  itemId: Schema.String,
  kind: Schema.String,
  status: Schema.String,
  messagePhase: optionalText,
  text: optionalText,
  summary: Schema.optionalKey(Schema.Array(Schema.String)),
  tool: optionalText,
  args: optionalText,
  commandText: optionalText,
  bashTitle: optionalText,
  visibleOutput: optionalText,
  failureReason: optionalText,
  durationMs: Schema.optionalKey(Schema.Number),
});
const decodeItem = Schema.decodeUnknownSync(Schema.Struct({ item: Item }));
const decodeDelta = Schema.decodeUnknownSync(
  Schema.Struct({ itemId: Schema.String, delta: Schema.String, field: optionalText }),
);
const parseArgs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const presentation = (item: typeof Item.Type) => {
  if (item.kind === "userShell") return presentToolActivity("shell", { command: item.commandText });
  if (item.kind === "webSearch") return presentToolActivity("web_search", { query: item.text });
  const args = parseArgs(item.args ?? "");
  const name = item.tool === "exec_command" ? "shell" : (item.tool ?? item.kind);

  return presentToolActivity(
    name,
    args._tag === "Some" ? args.value : { command: item.commandText },
    item.bashTitle,
  );
};

const Usage = Schema.Struct({
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cachedTokens: Schema.optionalKey(Schema.Number),
  cacheReadTokens: Schema.optionalKey(Schema.Number),
  cacheWriteTokens: Schema.optionalKey(Schema.Number),
});
const decodeTokens = Schema.decodeUnknownSync(
  Schema.Struct({ promptTokens: Schema.Number, usage: Usage }),
);
const decodeContext = Schema.decodeUnknownSync(
  Schema.Struct({ usedTokens: Schema.Number, windowTokens: Schema.optionalKey(Schema.Number) }),
);
const decodeCompleted = Schema.decodeUnknownSync(
  Schema.Struct({
    terminal: Schema.String,
    reason: optionalText,
    error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
    usage: Schema.optionalKey(Usage),
  }),
);

export const museEvents = (emit: HarnessTurnInput["emit"]) => {
  const firstToken = startFirstTokenClock();
  const channels = new Map<string, "thinking.delta" | "assistant.delta" | "activity.output">();
  const textByItem = new Map<string, string>();
  let finalText: string | undefined;
  let commentary: string | undefined;
  let usage: TurnUsage | undefined;
  let turnTotals: TurnUsage | undefined;
  let windowTokens: number | undefined;

  const append = (key: string, text: string) => {
    const kind = channels.get(key);
    if (!kind || !text) return;
    if (kind === "activity.output") {
      emit({ kind, key, text, mode: "append" });
      return;
    }

    firstToken.mark();
    const accumulated = (textByItem.get(key) ?? "") + text;
    textByItem.set(key, accumulated);
    if (kind === "assistant.delta") finalText = accumulated;
    emit({ kind, text });
  };

  const onItem = (item: typeof Item.Type, completed: boolean) => {
    const key = item.itemId;
    if (item.kind === "agentMessage" || item.kind === "reasoning") {
      const thinking = item.kind === "reasoning" || item.messagePhase === "commentary";
      channels.set(key, thinking ? "thinking.delta" : "assistant.delta");
      const snapshot = item.text ?? item.summary?.join("\n");
      const streamed = textByItem.get(key) ?? "";
      if (snapshot?.startsWith(streamed)) append(key, snapshot.slice(streamed.length));
      if (completed && item.kind === "agentMessage") {
        if (thinking) commentary = snapshot || streamed;
        else finalText = snapshot || streamed;
      }
      return;
    }

    if (!["toolCall", "userShell", "webSearch"].includes(item.kind)) return;
    const info = presentation(item);
    const started = channels.has(key);
    if (!started) {
      channels.set(key, "activity.output");
      emit(activityStarted(key, info));
    }
    if (started || completed) {
      const status = item.status === "completed" ? "completed" : "failed";
      emit({
        kind: "activity.updated",
        key,
        status: completed ? status : "running",
        label: info.label,
        activeLabel: info.activeLabel,
        ...omitUndefined({ detail: info.detail, durationMs: item.durationMs }),
      });
    }

    const output = item.visibleOutput || item.failureReason;
    if (output) emit({ kind: "activity.output", key, text: output, mode: "replace" });
  };

  const count = (tokens: typeof Usage.Type, promptTokens: number) => {
    const read = tokens.cacheReadTokens ?? tokens.cachedTokens ?? 0;
    const written = tokens.cacheWriteTokens ?? 0;
    usage = {
      inputTokens: Math.max(0, promptTokens - read - written),
      outputTokens: tokens.outputTokens,
      ...omitUndefined({
        cacheReadTokens: tokens.cacheReadTokens ?? tokens.cachedTokens,
        cacheCreationTokens: written || undefined,
        contextWindowTokens: windowTokens,
      }),
    };
    turnTotals = addTurnUsage(turnTotals, usage);
    emit({ kind: "usage", usage, turnTotals });
  };

  const notify = (method: string, params: unknown) => {
    switch (method) {
      case "item/started":
      case "item/updated":
      case "item/completed":
        onItem(decodeItem(params).item, method === "item/completed");
        break;
      case "item/delta": {
        const { itemId, delta, field = "text" } = decodeDelta(params);
        if (
          field === "text" ||
          field.startsWith("summary.") ||
          field === "output" ||
          field === "visibleOutput"
        )
          append(itemId, delta);
        break;
      }
      case "session/tokenUsage": {
        const tokens = decodeTokens(params);
        count(tokens.usage, tokens.promptTokens);
        break;
      }
      case "session/contextUsage": {
        const context = decodeContext(params);
        windowTokens = context.windowTokens ?? windowTokens;
        usage = {
          contextTokens: context.usedTokens,
          inputTokens: 0,
          outputTokens: 0,
          ...omitUndefined({ contextWindowTokens: windowTokens }),
        };
        emit({ kind: "usage", usage, ...omitUndefined({ turnTotals }) });
        break;
      }
      case "turn/completed": {
        const { terminal, error, reason, usage: tokens } = decodeCompleted(params);
        if (terminal === "failed") throw new Error(error?.message ?? reason ?? "Muse turn failed.");
        if (!turnTotals && tokens) count(tokens, tokens.inputTokens);
        return { interrupted: terminal === "cancelled" || terminal === "interrupted" };
      }
    }
  };

  return {
    notify,
    result: () => ({
      ...omitUndefined({ finalText: finalText || commentary || undefined, usage, turnTotals }),
      ...firstToken.result(),
    }),
  };
};
