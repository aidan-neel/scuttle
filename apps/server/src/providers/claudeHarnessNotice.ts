import { isObject } from "./guards.ts";

/** Text Claude Code wrote in place of a reply, which must never read as the model's words. */
export interface HarnessNotice {
  readonly kind: "placeholder" | "api-error";
  readonly text: string;
}

// Claude Code marks the frames it writes itself, such as API errors, with this model.
export const isSynthetic = (message: Record<string, unknown>) => message.model === "<synthetic>";

export const assistantText = (content: ReadonlyArray<unknown>): string =>
  content
    .map((block) =>
      isObject(block) && block.type === "text" && typeof block.text === "string" ? block.text : "",
    )
    .join("");

/**
 * An API error is not always the end: when the connection drops after a finished tool call, Claude
 * Code reports it, then carries on with the turn. Other synthetic frames still show as replies.
 */
export const readHarnessNotice = (
  frame: Record<string, unknown>,
  message: Record<string, unknown>,
  text: string,
): HarnessNotice | undefined => {
  if (!isSynthetic(message)) return undefined;
  if (frame.is_api_error_message === true || typeof frame.error === "string")
    return { kind: "api-error", text };
  return text.trim() === "No response requested." ? { kind: "placeholder", text } : undefined;
};
