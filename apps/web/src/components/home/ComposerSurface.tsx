import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import type { InteractionMode, ThreadAttachment } from "@scuttle/contracts";
import { CLEAR_HISTORY_COMMAND, HISTORIC_TAG, type LexicalEditor } from "lexical";
import { AnimatePresence, motion } from "motion/react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { isSubmitKey, usePreferences } from "@/components/settings/preferences.ts";
import { COMPOSER_ID } from "@/components/shell/AppShell.tsx";
import { useComposerTakeover } from "@/components/thread/QuestionTakeover.tsx";
import { ComposerVoiceButton } from "@/components/speech/ComposerVoiceButton.tsx";
import { ComposerVoiceNotice } from "@/components/speech/ComposerVoiceNotice.tsx";
import { ComposerVoicePill } from "@/components/speech/VoiceInputPill.tsx";
import { useComposerVoice } from "@/speech/useComposerVoice.ts";
import { cn } from "@/lib/utils";
import { selectActiveSkills } from "@/lib/skillSettings.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  type ActiveDispatchMode,
  COMPOSER_INLINE_EDITOR,
  ComposerActionRow,
  type ComposerSubmitOutcome,
  isQueueShortcut,
  resolveSendMode,
} from "./ComposerBottomBar.tsx";
import { ComposerDropOverlay, EmbedTokenContext } from "./ComposerEmbedNode.tsx";
import {
  ComposerEmbedPreviewDialog,
  type PreviewableEmbed,
} from "./ComposerEmbedPreviewDialog.tsx";
import {
  $clearComposer,
  $insertEmbedsAtSelection,
  $insertTriggerAtSelection,
  $removeEmbedNode,
  $removeEmbeds,
  $replaceEmbedWithText,
  $replaceRangeWithEmbed,
  $replaceRangeWithText,
  $readSnapshot,
  $setComposerDraft,
  COMPOSER_HISTORY_TAG,
  ComposerEditorPlugin,
  type ComposerHistoryBrowse,
  classifyComposerPaste,
  DRAFT_RESTORE_TAG,
  EMPTY_SNAPSHOT,
  type EditorSnapshot,
  snapshotPlainText,
  SUBMIT_CLEAR_TAG,
  stepComposerHistory,
} from "./ComposerLexicalPlugins.tsx";
import { $readSavedDraft, ComposerDraftPlugin } from "./ComposerDraftPlugin.tsx";
import { ComposerImageDiscardPlugin } from "./ComposerImageDiscardPlugin.tsx";
import { ComposerPalette, paletteOptionId } from "./ComposerPalette.tsx";
import type { SlashOptions } from "./ComposerSlashMenu.tsx";
import {
  type ComposerEmbed,
  createSkillEmbed,
  createSnippetEmbed,
  extractInlineSkillCommand,
  reconcileTrackedBlobUrls,
  serializeComposerSegments,
  type StoredImage,
} from "./composerEmbeds.ts";
import { lastSnippetIndex } from "./composerDraftEmbeds.ts";
import { deleteComposerDraft, saveComposerDraft } from "./composerDrafts.ts";
import { IDLE_HISTORY, reconcileHistoryBrowse, recordHistoryPrompt } from "./composerHistory.ts";
import { type ScreenedFiles, useComposerFileIngest } from "./useComposerFileIngest.ts";
import { type PaletteEditorOps, useComposerPalette } from "./useComposerPalette.ts";

interface ComposerDraftPayload {
  readonly prompt: string;
  readonly attachments: ReadonlyArray<ThreadAttachment>;
  readonly mode?: ActiveDispatchMode | undefined;
}

export interface ComposerHandle {
  readonly setDraft: (text: string, images?: ReadonlyArray<StoredImage>) => void;
  readonly focus: () => void;
}

interface ComposerSurfaceProps {
  readonly ref?: Ref<ComposerHandle>;
  readonly id?: string;
  readonly draftKey?: string;
  readonly placeholder?: string | undefined;
  readonly ariaLabel?: string;
  readonly sendLabel?: string;
  readonly slash: SlashOptions | null;
  readonly running?: boolean;
  readonly stoppable?: boolean;
  readonly disabled?: boolean;
  readonly onSubmit: (
    payload: ComposerDraftPayload,
  ) => Promise<ComposerSubmitOutcome | void> | ComposerSubmitOutcome | void;
  readonly onStop?: () => void;
  readonly onInteractionModeChange?: ((mode: InteractionMode) => void) | undefined;
  readonly interactionMode?: InteractionMode | undefined;
  readonly filesRoot?: string | undefined;
  readonly screenFiles?: (files: ReadonlyArray<File>) => ScreenedFiles;
  readonly compact?: boolean;
  readonly history?: boolean;
  readonly footer?: ReactNode;
  readonly takeover?: ReactNode;
}

const isPlan = (embed: ComposerEmbed) => embed.kind === "command" && embed.command === "plan";

// macOS WebView autocorrect rewrites code identifiers and names (e.g. "Sivir" -> "Savior").
export const COMPOSER_TYPING_PROPS = {
  spellCheck: true,
  autoCorrect: "off",
  autoCapitalize: "off",
} as const;

export function ComposerSurface({
  ref,
  id = COMPOSER_ID,
  draftKey = id,
  placeholder = "Ask anything, / for commands, @ for context",
  ariaLabel = "Task",
  sendLabel = "Send message",
  slash,
  running = false,
  stoppable = false,
  disabled = false,
  onSubmit,
  onStop,
  interactionMode,
  onInteractionModeChange,
  filesRoot,
  screenFiles,
  compact = false,
  history = true,
  footer,
  takeover = null,
}: ComposerSurfaceProps) {
  const { enterBehavior, activeTurnDispatch } = usePreferences();
  const [snapshot, setSnapshot] = useState<EditorSnapshot>(EMPTY_SNAPSHOT);
  const [focused, setFocused] = useState(false);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const skills = useWorkspaceSelector(selectActiveSkills);
  const editorRef = useRef<LexicalEditor | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const planNodeRef = useRef(false);
  const snippetCountRef = useRef(0);
  const historyRef = useRef<ComposerHistoryBrowse>(IDLE_HISTORY);
  const draftKeyRef = useRef(draftKey);
  const formRef = useRef<HTMLFormElement | null>(null);
  const takenOver = takeover !== null;
  const { bodyLeaving, bodyFade } = useComposerTakeover(formRef, rootRef, takeover);

  useEffect(() => {
    draftKeyRef.current = draftKey;
  }, [draftKey]);

  const edit = (fn: () => void) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.update(fn);
    editor.focus();
  };

  const {
    blobUrlsRef,
    dragging,
    uploadingCount,
    uploadError,
    clearUploadError,
    addFiles,
    ...ingest
  } = useComposerFileIngest({
    insertEmbeds: (embeds) => edit(() => $insertEmbedsAtSelection(embeds)),
    screenFiles,
  });

  useImperativeHandle(ref, () => ({
    setDraft: (text, images = []) => edit(() => $setComposerDraft(text, images)),
    focus: () => editorRef.current?.focus(),
  }));

  useEffect(() => {
    if (interactionMode === "plan" || !planNodeRef.current) return;
    editorRef.current?.update(() => $removeEmbeds(isPlan));
  }, [interactionMode]);

  const insertEmbed = (embed: ComposerEmbed, place: () => void) => {
    edit(() => {
      place();
      if (embed.kind !== "skill" && embed.kind !== "command") return;
      $removeEmbeds((other) => other.kind === embed.kind && other.id !== embed.id);
    });
  };

  const ops: PaletteEditorOps = {
    replaceWithEmbed: (trigger, embed) =>
      insertEmbed(embed, () =>
        $replaceRangeWithEmbed(trigger.nodeKey, trigger.start, trigger.end, embed),
      ),
    replaceWithText: (trigger, start, text) =>
      edit(() => $replaceRangeWithText(trigger.nodeKey, start, trigger.end, text)),
    insertTrigger: (char) => edit(() => $insertTriggerAtSelection(char)),
  };

  const palette = useComposerPalette({ caret: snapshot.caret, ops, filesRoot, focused, slash });

  const draft = serializeComposerSegments(snapshot.segments);
  const planNodePresent = snapshot.embeds.some(({ embed }) => isPlan(embed));
  const planPill =
    interactionMode === "plan" && onInteractionModeChange !== undefined && !planNodePresent;
  const previewPlaced = snapshot.embeds.find(({ nodeKey }) => nodeKey === previewKey);
  const previewEmbed: PreviewableEmbed | null =
    previewPlaced?.embed.kind === "image" || previewPlaced?.embed.kind === "snippet"
      ? previewPlaced.embed
      : null;

  const onEditorUpdate = (next: EditorSnapshot, tags: ReadonlySet<string>) => {
    setSnapshot(next);
    const recalled = tags.has(COMPOSER_HISTORY_TAG);
    const restored = tags.has(DRAFT_RESTORE_TAG);
    if (restored) {
      historyRef.current = IDLE_HISTORY;
      snippetCountRef.current = lastSnippetIndex(next.embeds);
      reconcileTrackedBlobUrls(blobUrlsRef.current, next.embeds);
    }
    if (!recalled) {
      historyRef.current = reconcileHistoryBrowse(historyRef.current, snapshotPlainText(next));
    }
    const hasPlan = next.embeds.some(({ embed }) => isPlan(embed));
    if (hasPlan !== planNodeRef.current) {
      planNodeRef.current = hasPlan;
      const restoredPlan = restored && hasPlan && interactionMode !== "plan";
      if (!tags.has(SUBMIT_CLEAR_TAG) && !recalled && (!restored || restoredPlan)) {
        onInteractionModeChange?.(hasPlan ? "plan" : "default");
      }
    }
    const caret = next.caret;
    if (slash === null || tags.has(HISTORIC_TAG) || recalled || restored || caret === null) return;
    const promoted = extractInlineSkillCommand(caret.text.slice(0, caret.offset), skills);
    if (!promoted) return;
    const embed = createSkillEmbed(promoted.skill);
    insertEmbed(embed, () =>
      $replaceRangeWithEmbed(caret.nodeKey, promoted.start, promoted.end, embed),
    );
  };

  const voice = useComposerVoice({ targetId: draftKey, editorRef, submit: () => submit() });
  const ready = !disabled && !submitting && uploadingCount === 0;
  const canSend = (draft !== null || voice.dictating) && ready;

  const submit = (flip = false) => {
    const editor = editorRef.current;
    if (voice.interceptSubmit() || editor === null || !ready) return;
    const submittedState = editor.getEditorState();
    const submittedDraft = serializeComposerSegments(editor.read($readSnapshot).segments);
    if (submittedDraft === null) return;
    if (history) recordHistoryPrompt(submittedDraft.prompt);
    historyRef.current = IDLE_HISTORY;
    const submittedKey = draftKey;
    const mode = resolveSendMode(running, activeTurnDispatch, flip);
    const shouldClearImmediately = running || mode === undefined;
    const clearSubmitted = () => {
      editor.update(() => $clearComposer(), { tag: SUBMIT_CLEAR_TAG });
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
      snippetCountRef.current = 0;
      deleteComposerDraft(submittedKey);
    };
    if (shouldClearImmediately) clearSubmitted();
    setSubmitting(true);
    const run = async () => {
      const outcome = await onSubmit({
        prompt: submittedDraft.prompt,
        attachments: submittedDraft.attachments,
        mode,
      });
      if (outcome?.kind === "failed") {
        if (draftKeyRef.current !== submittedKey) {
          if (shouldClearImmediately) {
            saveComposerDraft(submittedKey, submittedState.read($readSavedDraft, { editor }));
          }
          return;
        }
        if (
          shouldClearImmediately &&
          serializeComposerSegments(editor.read($readSnapshot).segments) === null
        ) {
          editor.setEditorState(submittedState);
        }
        return;
      }
      if (!shouldClearImmediately) {
        if (draftKeyRef.current === submittedKey) clearSubmitted();
        else deleteComposerDraft(submittedKey);
      }
      reconcileTrackedBlobUrls(blobUrlsRef.current, editor.read($readSnapshot).embeds);
    };
    void run().finally(() => setSubmitting(false));
  };

  const onEditorKeyDown = (event: KeyboardEvent): boolean => {
    if (event.isComposing) return false;
    if (palette.handleKeyDown(event)) return true;
    const editor = editorRef.current;
    const stepped =
      editor && history && palette.content === null
        ? stepComposerHistory(editor, event, historyRef.current)
        : null;
    if (stepped !== null) {
      historyRef.current = stepped;
      return true;
    }
    if (event.key === "Escape" && (running || stoppable) && onStop) {
      event.preventDefault();
      onStop();
      return true;
    }
    if (running && isQueueShortcut(event)) {
      event.preventDefault();
      queueMicrotask(() => submit(true));
      return true;
    }
    if (!isSubmitKey(enterBehavior, event)) return false;
    event.preventDefault();
    // Submitting inside the key command would commit the editor while Lexical still handles it.
    queueMicrotask(() => submit());
    return true;
  };

  const onEditorPaste = (event: ClipboardEvent): boolean => {
    const paste = classifyComposerPaste(event);
    if (paste === null) return false;
    event.preventDefault();
    if (paste.kind === "files") {
      void addFiles(paste.files);
      return true;
    }
    snippetCountRef.current += 1;
    const snippet = createSnippetEmbed(paste.text, snippetCountRef.current);
    edit(() => $insertEmbedsAtSelection([snippet]));
    return true;
  };

  const onFormKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "/") {
      event.preventDefault();
      fileInputRef.current?.click();
    }
  };

  const activeOptionId =
    palette.content === null ? undefined : paletteOptionId(palette.listboxId, palette.activeIndex);

  return (
    <div className={cn(takenOver && "flex min-h-0 shrink! flex-col")}>
      <EditorRefPlugin editorRef={editorRef} />
      <ComposerEditorPlugin
        onKeyDown={onEditorKeyDown}
        onPaste={onEditorPaste}
        onUpdate={onEditorUpdate}
      />
      <HistoryPlugin />
      <ComposerDraftPlugin draftKey={draftKey} />
      <ComposerImageDiscardPlugin />
      <form
        ref={formRef}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onKeyDown={onFormKeyDown}
        {...(takenOver ? {} : ingest.dropHandlers)}
        className={cn(
          "relative rounded-composer border border-edge bg-panel transition-[background-color,border-color] duration-150 ease-out focus-within:border-edge-strong",
          takenOver ? "flex min-h-0 flex-col" : "focus-within:bg-raised",
        )}
      >
        <AnimatePresence mode="popLayout">{takeover}</AnimatePresence>
        {palette.content && !takenOver && (
          <ComposerPalette
            listboxId={palette.listboxId}
            content={palette.content}
            activeIndex={palette.activeIndex}
            onActiveIndexChange={palette.setActiveIndex}
          />
        )}
        <motion.div
          data-composer-body=""
          hidden={takenOver && !bodyLeaving}
          inert={takenOver}
          {...bodyFade}
          className={cn(
            "@container/composer flex flex-wrap items-end",
            bodyLeaving && "pointer-events-none absolute inset-x-0 top-0",
          )}
        >
          <EmbedTokenContext value={{ onPreview: setPreviewKey }}>
            <div className={cn("relative min-w-0 basis-full", compact && COMPOSER_INLINE_EDITOR)}>
              <PlainTextPlugin
                contentEditable={
                  <ContentEditable
                    ref={rootRef}
                    id={id}
                    data-composer-input=""
                    role="combobox"
                    aria-label={ariaLabel}
                    aria-multiline
                    aria-autocomplete="list"
                    aria-expanded={palette.content !== null}
                    aria-controls={palette.content ? palette.listboxId : undefined}
                    aria-activedescendant={activeOptionId}
                    {...COMPOSER_TYPING_PROPS}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    // macOS WebKit redraws a focused caret every frame as it fades. Its own layer
                    // keeps each frame from repainting the conversation around it.
                    className={cn(
                      "block w-full overflow-x-hidden overflow-y-auto px-3.5 text-prompt break-words whitespace-pre-wrap text-fg caret-fg outline-none will-change-transform",
                      compact
                        ? "max-h-[12.5rem] min-h-12 pt-3 pb-1 @lg/composer:min-h-[2.875rem] @lg/composer:px-1.5 @lg/composer:py-3"
                        : "max-h-[13.75rem] min-h-[4.3125rem] pt-[0.9375rem] pb-1.5",
                    )}
                  />
                }
                placeholder={
                  <div
                    className={cn(
                      "pointer-events-none absolute right-3.5 left-3.5 truncate text-prompt text-fg-muted select-none",
                      compact ? "top-3 @lg/composer:inset-x-1.5" : "top-[0.9375rem]",
                    )}
                  >
                    {placeholder}
                  </div>
                }
                ErrorBoundary={LexicalErrorBoundary}
              />
            </div>
          </EmbedTokenContext>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => void ingest.onFilesPicked(event)}
          />
          <ComposerVoiceNotice composerVoice={voice} />
          <ComposerActionRow
            compact={compact}
            plusMenu={{
              editorRef: rootRef,
              filesAvailable: filesRoot !== undefined,
              onUpload: () => fileInputRef.current?.click(),
              onMention: palette.openMentionCategory,
              onSkills: slash === null || skills.length === 0 ? undefined : palette.openSlashMenu,
            }}
            onPlanOff={planPill ? () => onInteractionModeChange?.("default") : null}
            uploadingCount={uploadingCount}
            uploadError={uploadError}
            onDismissUploadError={clearUploadError}
            running={running || stoppable}
            canSend={canSend}
            hasDraft={draft !== null || voice.dictating}
            onStop={onStop}
            sendLabel={sendLabel}
            voice={<ComposerVoiceButton composerVoice={voice} disabled={disabled} />}
            voicePill={<ComposerVoicePill composerVoice={voice} />}
          />
        </motion.div>
        <ComposerDropOverlay active={dragging} />
      </form>
      <ComposerEmbedPreviewDialog
        embed={previewEmbed}
        returnFocusRef={rootRef}
        onClose={() => setPreviewKey(null)}
        onRemove={() => {
          if (previewKey !== null) edit(() => $removeEmbedNode(previewKey));
        }}
        onMoveToInput={() => {
          if (previewKey === null || previewEmbed?.kind !== "snippet") return;
          const content = previewEmbed.content;
          edit(() => $replaceEmbedWithText(previewKey, content));
        }}
      />
      {footer}
    </div>
  );
}
