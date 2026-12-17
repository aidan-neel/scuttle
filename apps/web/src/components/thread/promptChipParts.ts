import { keepValidPromptChips, type PromptChip, type PromptChipSpan } from "@scuttle/contracts";

export type PromptPart =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "chip";
      readonly chip: PromptChip;
      readonly imageNumber: number | null;
      readonly slice?: string;
    };

const SPACE_AFTER = /^[^\s.,;:!?)\]}]/;

/** Splits a sent prompt into text and chips, spacing the chips that took no prompt text. */
export function splitPromptChips(
  prompt: string,
  attachmentCount: number,
  chips: ReadonlyArray<PromptChipSpan>,
): ReadonlyArray<PromptPart> {
  const parts: PromptPart[] = [];
  const pushText = (text: string) => {
    if (text.length === 0) return;
    const last = parts.at(-1);
    if (last?.kind === "text") parts[parts.length - 1] = { kind: "text", text: last.text + text };
    else parts.push({ kind: "text", text });
  };
  const endsInWord = () => {
    const last = parts.at(-1);
    return last !== undefined && (last.kind === "chip" || /\S$/.test(last.text));
  };

  let cursor = 0;
  let images = 0;
  for (const span of keepValidPromptChips(prompt, attachmentCount, chips)) {
    pushText(prompt.slice(cursor, span.start));
    const bare = span.start === span.end;
    if (bare && endsInWord()) pushText(" ");

    const imageNumber = span.chip.kind === "image" ? ++images : null;
    parts.push({
      kind: "chip",
      chip: span.chip,
      imageNumber,
      ...(span.chip.kind === "lens" ? { slice: prompt.slice(span.start, span.end) } : {}),
    });
    cursor = span.end;
    if (bare && SPACE_AFTER.test(prompt.slice(cursor))) pushText(" ");
  }
  pushText(prompt.slice(cursor));

  return parts;
}
