import * as Schema from "effect/Schema";

export const MAX_PROMPT_CHIPS = 128;

const Offset = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
const Label = Schema.String.check(Schema.isMaxLength(512));

export const PromptChip = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("image"), attachment: Offset }),
  Schema.Struct({
    kind: Schema.Literal("lens"),
    attachment: Offset,
    label: Label,
    noteCount: Offset,
  }),
  Schema.Struct({ kind: Schema.Literal("file"), attachment: Offset }),
  Schema.Struct({ kind: Schema.Literal("snippet"), attachment: Offset, lineCount: Offset }),
  Schema.Struct({ kind: Schema.Literal("skill"), command: Label, name: Label }),
  Schema.Struct({ kind: Schema.Literal("command"), command: Schema.Literal("plan"), label: Label }),
  Schema.Struct({
    kind: Schema.Literal("context"),
    target: Schema.Literals(["thread", "folder", "file", "agent"]),
    key: Label,
    label: Label,
    path: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  }),
]);
export type PromptChip = typeof PromptChip.Type;

/** A chip the composer showed over `[start, end)` of the sent prompt; `start === end` marks a chip with no prompt text. */
export const PromptChipSpan = Schema.Struct({ start: Offset, end: Offset, chip: PromptChip });
export type PromptChipSpan = typeof PromptChipSpan.Type;

export const PromptChips = Schema.Array(PromptChipSpan).check(Schema.isMaxLength(MAX_PROMPT_CHIPS));
export type PromptChips = typeof PromptChips.Type;

/** Keeps the spans that sit in order inside `prompt` and point at an attachment the turn has. */
export const keepValidPromptChips = (
  prompt: string,
  attachmentCount: number,
  chips: ReadonlyArray<PromptChipSpan>,
): ReadonlyArray<PromptChipSpan> => {
  const kept: PromptChipSpan[] = [];
  let lastEnd = 0;
  for (const span of chips) {
    const inOrder = lastEnd <= span.start && span.start <= span.end && span.end <= prompt.length;
    const attached = !("attachment" in span.chip) || span.chip.attachment < attachmentCount;
    if (!inOrder || !attached) continue;
    kept.push(span);
    lastEnd = span.end;
  }

  return kept;
};
