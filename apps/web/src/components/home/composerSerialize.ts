import type { PromptChip, PromptChipSpan, ThreadAttachment } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import type { ComposerEmbed, ComposerSegment } from "./composerEmbeds.ts";

export interface ComposerDraft {
  readonly prompt: string;
  readonly attachments: ReadonlyArray<ThreadAttachment>;
  readonly promptChips: ReadonlyArray<PromptChipSpan>;
}

type Piece =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "token"; readonly text: string; readonly chip: PromptChip }
  | { readonly kind: "gap"; readonly chip: PromptChip | null };

interface InlinePiece {
  readonly piece: Piece;
  readonly attachment: ThreadAttachment | null;
}

const inlinePiece = (embed: ComposerEmbed, attachment: number): InlinePiece => {
  switch (embed.kind) {
    case "context": {
      const { target, key, label } = embed;
      const chip: PromptChip = {
        kind: "context",
        target,
        key,
        label,
        ...omitUndefined({ path: embed.path }),
      };
      return { piece: { kind: "token", text: embed.token, chip }, attachment: null };
    }
    case "image":
      return {
        piece: { kind: "gap", chip: { kind: "image", attachment } },
        attachment: embed.attachment,
      };
    case "lens":
      return {
        piece: {
          kind: "token",
          text: embed.prompt,
          chip: {
            kind: "lens",
            attachment,
            label: embed.label,
            noteCount: embed.noteCount,
          },
        },
        attachment: embed.attachment,
      };
    case "file":
      return {
        piece: { kind: "token", text: `[File: ${embed.name}]`, chip: { kind: "file", attachment } },
        attachment: embed.attachment,
      };
    case "snippet":
      return {
        piece: {
          kind: "token",
          text: `[Snippet: ${embed.label}]`,
          chip: { kind: "snippet", attachment, lineCount: embed.lineCount },
        },
        attachment: { name: embed.label, content: embed.content, mimeType: "text/plain" },
      };
    case "skill":
      return {
        piece: { kind: "gap", chip: { kind: "skill", command: embed.command, name: embed.name } },
        attachment: null,
      };
    case "command":
      return {
        piece: {
          kind: "gap",
          chip: { kind: "command", command: embed.command, label: embed.label },
        },
        attachment: null,
      };
  }
};

const joinAcrossGap = (before: string, after: string): string => {
  if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) return before + after.slice(1);
  const glued = /\S$/.test(before) && /^[^\s.,;:!?)\]}]/.test(after);
  return glued ? `${before} ${after}` : before + after;
};

const shiftSpans = (
  spans: ReadonlyArray<PromptChipSpan>,
  by: number,
  length: number,
): ReadonlyArray<PromptChipSpan> => {
  const clamp = (offset: number) => Math.min(Math.max(offset + by, 0), length);
  return spans.map((span) => ({ ...span, start: clamp(span.start), end: clamp(span.end) }));
};

const joinPieces = (
  pieces: ReadonlyArray<Piece>,
): { readonly text: string; readonly spans: ReadonlyArray<PromptChipSpan> } => {
  const spans: PromptChipSpan[] = [];
  let out = "";
  let afterGap = false;
  for (const piece of pieces) {
    if (piece.kind === "gap") {
      if (piece.chip !== null) spans.push({ start: out.length, end: out.length, chip: piece.chip });
      afterGap = true;
      continue;
    }

    out = afterGap ? joinAcrossGap(out, piece.text) : out + piece.text;
    afterGap = false;
    if (piece.kind === "token") {
      spans.push({ start: out.length - piece.text.length, end: out.length, chip: piece.chip });
    }
  }

  const text = out.trim();
  return { text, spans: shiftSpans(spans, out.trimStart().length - out.length, text.length) };
};

/** Whether the segments carry something sendable, without building the whole draft. */
export const hasComposerDraft = (segments: ReadonlyArray<ComposerSegment>): boolean =>
  segments.some((segment) =>
    segment.kind === "embed" ? segment.embed.kind !== "command" : segment.text.trim().length > 0,
  );

export function serializeComposerSegments(
  segments: ReadonlyArray<ComposerSegment>,
): ComposerDraft | null {
  const pieces: Piece[] = [];
  const attachments: ThreadAttachment[] = [];
  let skill: { readonly command: string; readonly chip: PromptChip } | null = null;
  for (const segment of segments) {
    if (segment.kind === "text") {
      pieces.push({ kind: "text", text: segment.text });
      continue;
    }

    const { embed } = segment;
    if (embed.kind === "skill" && skill === null) {
      skill = {
        command: embed.command,
        chip: { kind: "skill", command: embed.command, name: embed.name },
      };
      pieces.push({ kind: "gap", chip: null });
      continue;
    }

    const { piece, attachment } = inlinePiece(embed, attachments.length);
    pieces.push(piece);
    if (attachment) attachments.push(attachment);
  }

  const body = joinPieces(pieces);
  if (body.text.length === 0 && skill === null && attachments.length === 0) return null;
  if (skill === null) return { prompt: body.text, attachments, promptChips: body.spans };

  const prompt = `${skill.command} ${body.text}`.trim();
  const skillSpan = { start: 0, end: skill.command.length, chip: skill.chip };
  const shifted = shiftSpans(body.spans, prompt.length - body.text.length, prompt.length);

  return { prompt, attachments, promptChips: [skillSpan, ...shifted] };
}
