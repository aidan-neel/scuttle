import type { ScuttleSkill } from "@scuttle/contracts";
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  type LexicalEditor,
  SKIP_DOM_SELECTION_TAG,
  SKIP_SELECTION_FOCUS_TAG,
} from "lexical";
import { type RefObject, useEffect, useEffectEvent, useId } from "react";
import {
  $insertEmbedsAtSelection,
  $removeEmbeds,
} from "@/components/home/ComposerLexicalPlugins.tsx";
import { createSkillEmbed } from "@/components/home/composerEmbeds.ts";
import { useVoice } from "./VoiceContext.tsx";
import { isActivePhase, joinDictation } from "./voiceModel.ts";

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
  const node = selection.anchor.getNode();
  const before = $isTextNode(node) ? node.getTextContent().slice(0, selection.anchor.offset) : "";
  selection.insertText(joinDictation(before, text));
}

export function insertDictation(
  editor: LexicalEditor,
  text: string,
  skill: ScuttleSkill | null,
): void {
  const root = editor.getRootElement();
  const focused = root !== null && root.contains(document.activeElement);
  editor.update(() => $insertDictation(text, skill), {
    discrete: true,
    ...(focused ? {} : { tag: [SKIP_SELECTION_FOCUS_TAG, SKIP_DOM_SELECTION_TAG] }),
  });
}

export type ComposerVoice = ReturnType<typeof useComposerVoice>;

export function useComposerVoice(input: {
  readonly editorRef: RefObject<LexicalEditor | null>;
  readonly submit: () => void;
}) {
  const targetId = useId();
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
  const mine =
    phase !== null &&
    phase.kind !== "idle" &&
    (phase.targetId === targetId || phase.targetId === null);

  return {
    targetId,
    voice,
    focusEditor,
    mine,
    dictating: mine && phase !== null && isActivePhase(phase),
    interceptSubmit: () => controller?.requestSubmit(targetId) ?? false,
  };
}
