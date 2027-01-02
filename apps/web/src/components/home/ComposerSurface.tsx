import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import type { InteractionMode } from "@scuttle/contracts";
import { CLEAR_HISTORY_COMMAND, HISTORIC_TAG, type LexicalEditor } from "lexical";
import { AnimatePresence, motion } from "motion/react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { isSubmitKey, usePreferences } from "@/components/settings/preferences.ts";
import { COMPOSER_ID } from "@/components/shell/AppShell.tsx";
import { LazyComposerEmbedPreviewDialog } from "@/components/shell/lazyDialogs.ts";
import { useComposerTakeover } from "@/components/thread/QuestionTakeover.tsx";
import { ComposerDictationBar } from "@/components/speech/ComposerDictationBar.tsx";
import { ComposerDictationDraft } from "@/components/speech/ComposerDictationDraft.tsx";
import { ComposerVoiceButton } from "@/components/speech/ComposerVoiceButton.tsx";
import { ComposerVoiceNotice } from "@/components/speech/ComposerVoiceNotice.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { useComposerVoice } from "@/speech/useComposerVoice.ts";
import { cn } from "@/lib/utils";
import { ComposerEditorContext } from "@/lib/composerFocus.ts";
import { selectActiveSkills } from "@/lib/skillSettings.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import {
  type ComposerDraftPayload,
  type ComposerSubmitOutcome,
  isQueueShortcut,
  resolveSendMode,
} from "./ComposerBottomBar.tsx";
import { ComposerEditorField } from "./ComposerEditorField.tsx";
import { ComposerDropOverlay } from "./ComposerEmbedNode.tsx";
import { ComposerInputRow, type ComposerTray } from "./ComposerInputRow.tsx";
import type { PreviewableEmbed } from "./ComposerEmbedPreviewDialog.tsx";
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
  type EditorSnapshot,
  snapshotPlainText,
  SUBMIT_CLEAR_TAG,
  stepComposerHistory,
} from "./ComposerLexicalPlugins.tsx";
import {
  $readSavedDraft,
  $setSavedDraft,
  ComposerDraftPlugin,
  mergeSavedDrafts,
} from "./ComposerDraftPlugin.tsx";
import { ComposerImageDiscardPlugin } from "./ComposerImageDiscardPlugin.tsx";
import { ComposerPaletteMenu } from "./ComposerPaletteMenu.tsx";
import type { SlashOptions } from "./ComposerSlashMenu.tsx";
import {
  type ComposerEmbed,
  createSkillEmbed,
  createSnippetEmbed,
  extractInlineSkillCommand,
  reconcileTrackedBlobUrls,
  type StoredImage,
} from "./composerEmbeds.ts";
import { serializeComposerSegments } from "./composerSerialize.ts";
import { lastSnippetIndex } from "./composerDraftEmbeds.ts";
import { deleteComposerDraft, readComposerDraft, saveComposerDraft } from "./composerDrafts.ts";
import type { SavedDraft } from "./composerDrafts.ts";
import { type ComposerView, EMPTY_VIEW, nextComposerView } from "./composerView.ts";
import { IDLE_HISTORY, reconcileHistoryBrowse, recordHistoryPrompt } from "./composerHistory.ts";
import { type ScreenedFiles, useComposerFileIngest } from "./useComposerFileIngest.ts";
import {
  type PaletteEditorOps,
  readPaletteTrigger,
  useComposerPalette,
} from "./useComposerPalette.ts";

export interface ComposerHandle {
  readonly setDraft: (text: string, images?: ReadonlyArray<StoredImage>) => void;
  readonly appendDraft: (draft: SavedDraft) => void;
  readonly focus: () => void;
}

interface ComposerSurfaceProps {
  readonly ref?: Ref<ComposerHandle>;
  readonly id?: string;
  readonly draftKey?: string;
  /** A draft saved under this key moves to `draftKey` when `draftKey` has none yet. */
  readonly adoptDraftKey?: string;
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
  readonly history?: boolean;
  readonly tray: ComposerTray;
  readonly takeover?: ReactNode;
}

const isPlan = (embed: ComposerEmbed) => embed.kind === "command" && embed.command === "plan";

const isPreviewable = (embed: ComposerEmbed | undefined): embed is PreviewableEmbed =>
  embed?.kind === "image" || embed?.kind === "snippet" || embed?.kind === "lens";

export function ComposerSurface({
  ref,
  id = COMPOSER_ID,
  draftKey = id,
  adoptDraftKey,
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
  history = true,
  tray,
  takeover = null,
}: ComposerSurfaceProps) {
  const { enterBehavior, activeTurnDispatch } = usePreferences();
  const [viewState, setViewState] = useState<{
    readonly draftKey: string;
    readonly view: ComposerView;
  }>({ draftKey, view: EMPTY_VIEW });
  const [focused, setFocused] = useState(false);
  const [previewState, setPreviewState] = useState<{
    readonly draftKey: string;
    readonly nodeKey: string | null;
  }>({ draftKey, nodeKey: null });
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
  // The surface is reused across drafts now, so its view never shows the draft it just left.
  const view = viewState.draftKey === draftKey ? viewState.view : EMPTY_VIEW;
  const previewKey = previewState.draftKey === draftKey ? previewState.nodeKey : null;

  const changeView = (recipe: (current: ComposerView) => ComposerView) =>
    setViewState((previous) => {
      const current = previous.draftKey === draftKey ? previous.view : EMPTY_VIEW;
      const next = recipe(current);
      return previous.draftKey === draftKey && next === previous.view
        ? previous
        : { draftKey, view: next };
    });

  const showPreview = (nodeKey: string | null) =>
    setPreviewState((previous) =>
      previous.draftKey === draftKey && previous.nodeKey === nodeKey
        ? previous
        : { draftKey, nodeKey },
    );

  useEffect(() => {
    draftKeyRef.current = draftKey;
  }, [draftKey]);

  useLayoutEffect(() => {
    historyRef.current = IDLE_HISTORY;
    snippetCountRef.current = 0;
  }, [draftKey]);

  const edit = (fn: () => void) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.update(fn);
    editor.focus();
  };

  const { blobUrls, dragging, uploadingCount, uploadError, clearUploadError, addFiles, ...ingest } =
    useComposerFileIngest({
      resetKey: draftKey,
      insertEmbeds: (embeds) => edit(() => $insertEmbedsAtSelection(embeds)),
      screenFiles,
    });

  useImperativeHandle(ref, () => ({
    setDraft: (text, images = []) => edit(() => $setComposerDraft(text, images)),
    appendDraft: (draft) => edit(() => $setSavedDraft(mergeSavedDrafts($readSavedDraft(), draft))),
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

  const palette = useComposerPalette({ trigger: view.trigger, ops, filesRoot, focused, slash });

  const planNodePresent = view.embeds.some(({ embed }) => isPlan(embed));
  const planPill =
    interactionMode === "plan" && onInteractionModeChange !== undefined && !planNodePresent;
  const previewed = view.embeds.find(({ nodeKey }) => nodeKey === previewKey)?.embed;
  const previewEmbed = isPreviewable(previewed) ? previewed : null;

  const onEditorUpdate = (
    next: EditorSnapshot,
    tags: ReadonlySet<string>,
    contentChanged: boolean,
  ) => {
    const trigger = readPaletteTrigger(next.caret);
    changeView((current) => nextComposerView(current, next, trigger, contentChanged));
    if (!contentChanged) return;
    const recalled = tags.has(COMPOSER_HISTORY_TAG);
    const restored = tags.has(DRAFT_RESTORE_TAG);
    if (restored) {
      historyRef.current = IDLE_HISTORY;
      snippetCountRef.current = lastSnippetIndex(next.embeds);
      reconcileTrackedBlobUrls(blobUrls, next.embeds);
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
  const ready = !disabled && uploadingCount === 0;
  const canSend = (view.hasDraft || voice.listening) && ready;
  const room = tray.kind === "inside" ? "tall" : "inline";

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
    // The composer clears and unlocks at once, so the next message can be typed and sent while
    // this one is still on its way. A failed send puts the draft back only if nothing replaced it.
    editor.update(() => $clearComposer(), { tag: SUBMIT_CLEAR_TAG });
    editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    snippetCountRef.current = 0;
    deleteComposerDraft(submittedKey);
    const run = async () => {
      const outcome = await onSubmit({
        ...submittedDraft,
        mode,
      });
      if (outcome?.kind !== "failed") {
        reconcileTrackedBlobUrls(blobUrls, editor.read($readSnapshot).embeds);
        return;
      }
      const failedDraft = submittedState.read($readSavedDraft, { editor });
      if (draftKeyRef.current !== submittedKey) {
        const existing = readComposerDraft(submittedKey);
        saveComposerDraft(
          submittedKey,
          existing === null ? failedDraft : mergeSavedDrafts(existing, failedDraft),
        );
        return;
      }
      if (serializeComposerSegments(editor.read($readSnapshot).segments) === null) {
        editor.setEditorState(submittedState);
        return;
      }
      const currentDraft = editor.read($readSavedDraft);
      editor.update(() => $setSavedDraft(mergeSavedDrafts(currentDraft, failedDraft)));
    };
    void run();
  };

  const onEditorKeyDown = (event: KeyboardEvent): boolean => {
    if (event.isComposing) return false;
    if (palette.handleKeyDown(event)) return true;
    const editor = editorRef.current;
    const stepped =
      editor && history && palette.activeOptionId === null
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

  const onEditorPaste = (event: ClipboardEvent | InputEvent): boolean => {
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

  const paletteOpen =
    palette.activeOptionId === null
      ? null
      : { listboxId: palette.listboxId, activeOptionId: palette.activeOptionId };

  return (
    <ComposerEditorContext value={{ element: rootRef, focus: () => editorRef.current?.focus() }}>
      <div data-composer="" className={cn(takenOver && "flex min-h-0 shrink! flex-col")}>
        <EditorRefPlugin editorRef={editorRef} />
        <ComposerEditorPlugin
          onKeyDown={onEditorKeyDown}
          onPaste={onEditorPaste}
          onUpdate={onEditorUpdate}
        />
        <HistoryPlugin />
        <ComposerDraftPlugin draftKey={draftKey} adoptDraftKey={adoptDraftKey} />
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
            "relative bg-composer [[data-home-hero]_&]:border [[data-home-hero]_&]:border-fg/10",
            tray.kind === "inside" ? "rounded-composer-tall" : "rounded-composer",
            takenOver && "flex min-h-0 flex-col",
          )}
        >
          <AnimatePresence mode="popLayout">{takeover}</AnimatePresence>
          {palette.menu && !takenOver && <ComposerPaletteMenu {...palette.menu} />}
          <motion.div
            data-composer-body=""
            hidden={takenOver && !bodyLeaving}
            inert={takenOver}
            {...bodyFade}
            className={cn(
              "@container/composer",
              bodyLeaving && "pointer-events-none absolute inset-x-0 top-0",
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => void ingest.onFilesPicked(event)}
            />
            <ComposerVoiceNotice composerVoice={voice} />
            <ComposerInputRow
              tray={tray}
              dictation={
                voice.dictating ? (
                  <ComposerDictationBar composerVoice={voice} hasDraft={view.hasDraft} />
                ) : null
              }
              plusMenu={{
                editorRef: rootRef,
                filesAvailable: filesRoot !== undefined,
                filesRoot,
                onUpload: () => fileInputRef.current?.click(),
                onMention: palette.openMentionCategory,
                onCompact: slash?.compactBusy ? "busy" : slash?.onCompact,
                onSkills: slash === null || skills.length === 0 ? undefined : palette.openSlashMenu,
              }}
              onPlanOff={planPill ? () => onInteractionModeChange?.("default") : null}
              uploadingCount={uploadingCount}
              uploadError={uploadError}
              onDismissUploadError={clearUploadError}
              running={running}
              stoppable={stoppable}
              canSend={canSend}
              hasDraft={view.hasDraft || voice.listening}
              onStop={onStop}
              sendLabel={sendLabel}
              dispatchMode={running ? activeTurnDispatch : undefined}
              voice={<ComposerVoiceButton composerVoice={voice} disabled={disabled} />}
            >
              <ComposerDictationDraft composerVoice={voice} room={room} hasDraft={view.hasDraft}>
                <ComposerEditorField
                  inputRef={rootRef}
                  id={id}
                  ariaLabel={ariaLabel}
                  placeholder={placeholder}
                  room={room}
                  palette={paletteOpen}
                  onFocusChange={setFocused}
                  onPreviewEmbed={showPreview}
                  embeds={view.embeds}
                />
              </ComposerDictationDraft>
            </ComposerInputRow>
          </motion.div>
          <ComposerDropOverlay active={dragging} />
        </form>
        <LazyMount when={previewEmbed !== null} onDismiss={() => showPreview(null)}>
          <LazyComposerEmbedPreviewDialog
            embed={previewEmbed}
            returnFocusRef={rootRef}
            onClose={() => showPreview(null)}
            onRemove={() => previewKey !== null && edit(() => $removeEmbedNode(previewKey))}
            onMoveToInput={() =>
              previewKey !== null &&
              previewEmbed?.kind === "snippet" &&
              edit(() => $replaceEmbedWithText(previewKey, previewEmbed.content))
            }
          />
        </LazyMount>
        {tray.kind === "beneath" && tray.bar}
      </div>
    </ComposerEditorContext>
  );
}
