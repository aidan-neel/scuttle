import type { ScuttleSkill } from "@scuttle/contracts";
import {
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  type LexicalEditor,
  type LexicalNode,
  type PointType,
} from "lexical";
import { type RefObject, useEffect, useEffectEvent } from "react";
import {
  $insertEmbedsAtSelection,
  $removeEmbeds,
  keepFocusTags,
} from "@/components/home/ComposerLexicalPlugins.tsx";
import { createSkillEmbed } from "@/components/home/composerEmbeds.ts";
import { useVoice } from "./VoiceContext.tsx";
import { isActivePhase, joinDictation, ownsVoicePhase } from "./voiceModel.ts";

function $insertDictation(text: string, skill: ScuttleSkill | null): void {
  if (skill !== null) {
    $removeEmbeds((embed) => embed.kind === "skill");
    $insertEmbedsAtSelection([createSkillEmbed(skill)]);
  }
  if (text.length === 0) return;
  let selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    $getRoot().selectEnd();
    selection = $getSelection();
  }
  if (!$isRangeSelection(selection)) return;
  const [start, end] = selection.isBackward()
    ? [selection.focus, selection.anchor]
    : [selection.anchor, selection.focus];
  selection.insertText(joinDictation($textBefore(start), text, $textAfter(end)));
}

/** Stands in for a file or skill chip, which is not text but still needs a space beside it. */
const EMBED_CHARACTER = "\uFFFC";

const $siblingText = (node: LexicalNode | null): string => {
  if (node === null || $isLineBreakNode(node) || $isElementNode(node)) return "";
  return $isTextNode(node) ? node.getTextContent() : EMBED_CHARACTER;
};

const $textBefore = (point: PointType): string => {
  const node = point.getNode();
  if ($isElementNode(node)) return $siblingText(node.getChildAtIndex(point.offset - 1));
  return node.getTextContent().slice(0, point.offset) || $siblingText(node.getPreviousSibling());
};

const $textAfter = (point: PointType): string => {
  const node = point.getNode();
  if ($isElementNode(node)) return $siblingText(node.getChildAtIndex(point.offset));
  return node.getTextContent().slice(point.offset) || $siblingText(node.getNextSibling());
};

export function insertDictation(
  editor: LexicalEditor,
  text: string,
  skill: ScuttleSkill | null,
): void {
  editor.update(() => $insertDictation(text, skill), {
    discrete: true,
    tag: keepFocusTags(editor),
  });
}

export type ComposerVoice = ReturnType<typeof useComposerVoice>;

export function useComposerVoice(input: {
  readonly targetId: string;
  readonly editorRef: RefObject<LexicalEditor | null>;
  readonly submit: () => void;
}) {
  const { targetId } = input;
  const voice = useVoice();
  const controller = voice?.controller ?? null;
  const submit = useEffectEvent(input.submit);
  const { editorRef } = input;

  useEffect(() => {
    if (controller === null) return;
    const unregister = controller.registerTarget({
      id: targetId,
      root: () => editorRef.current?.getRootElement() ?? null,
      insert: (text, skill) => {
        const editor = editorRef.current;
        if (editor !== null) insertDictation(editor, text, skill);
      },
      submit: () => submit(),
    });
    const onFocus = () => controller.noteFocus(targetId);
    const unlistenRoot = editorRef.current?.registerRootListener((root, previous) => {
      previous?.removeEventListener("focusin", onFocus);
      root?.addEventListener("focusin", onFocus);
    });
    return () => {
      unlistenRoot?.();
      editorRef.current?.getRootElement()?.removeEventListener("focusin", onFocus);
      unregister();
    };
  }, [controller, editorRef, targetId]);

  const focusEditor = () => editorRef.current?.focus();

  const phase = voice?.snapshot.phase ?? null;
  const mine = phase !== null && ownsVoicePhase(phase, targetId);

  return {
    targetId,
    voice,
    focusEditor,
    mine,
    dictating: mine && phase !== null && isActivePhase(phase),
    /** Whether there is speech to send: the microphone is live, or its words are being written. */
    listening: mine && (phase?.kind === "recording" || phase?.kind === "transcribing"),
    interceptSubmit: () => controller?.requestSubmit(targetId) ?? false,
  };
}
