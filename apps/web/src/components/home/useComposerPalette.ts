import { useId, useRef, useState } from "react";
import type { MentionView } from "./ComposerMentionMenu.tsx";
import type { PaletteKeys, PaletteMenuProps } from "./ComposerPaletteMenu.tsx";
import type { SlashOptions, SlashView } from "./ComposerSlashMenu.tsx";
import type { EditorCaret } from "./ComposerLexicalPlugins.tsx";
import type { ComposerEmbed } from "./composerEmbeds.ts";
import { type ComposerTrigger, detectTrigger, type TriggerChar } from "./composerTriggers.ts";

export type MentionCategory = "agents" | "threads" | "files";

export interface PaletteTrigger extends ComposerTrigger {
  readonly nodeKey: string;
}

export interface PaletteEditorOps {
  readonly replaceWithEmbed: (trigger: PaletteTrigger, embed: ComposerEmbed) => void;
  readonly replaceWithText: (trigger: PaletteTrigger, start: number, text: string) => void;
  readonly insertTrigger: (char: TriggerChar) => void;
}

export interface PaletteNav {
  readonly mention: MentionView;
  readonly slash: SlashView;
}

interface NavState extends PaletteNav {
  readonly key: string;
}

interface UseComposerPaletteOptions {
  readonly trigger: PaletteTrigger | null;
  readonly ops: PaletteEditorOps;
  readonly filesRoot: string | undefined;
  readonly focused: boolean;
  readonly slash: SlashOptions | null;
}

interface ComposerPaletteState {
  readonly listboxId: string;
  /** The open menu's props, or null while no trigger sits at the caret. */
  readonly menu: PaletteMenuProps | null;
  /** The open menu's active option, or null while no menu shows. */
  readonly activeOptionId: string | null;
  readonly handleKeyDown: (event: KeyboardEvent) => boolean;
  readonly openMentionCategory: (category: MentionCategory) => void;
  readonly openSlashMenu: () => void;
}

const MENTION_ROOT: MentionView = { kind: "root" };
const SLASH_ROOT: SlashView = { kind: "root" };
const INITIAL_NAV: NavState = { key: "", mention: MENTION_ROOT, slash: SLASH_ROOT };
const PENDING_KEY = "pending";

export const readPaletteTrigger = (caret: EditorCaret | null): PaletteTrigger | null => {
  if (caret === null) return null;
  const trigger = detectTrigger(caret.text, caret.offset);

  return trigger === null ? null : { ...trigger, nodeKey: caret.nodeKey };
};

export const samePaletteTrigger = (a: PaletteTrigger | null, b: PaletteTrigger | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.nodeKey === b.nodeKey &&
    a.kind === b.kind &&
    a.start === b.start &&
    a.end === b.end &&
    a.query === b.query);

/**
 * The palette's navigation state. The menu's data lives in `ComposerPaletteMenu`, which mounts
 * only while a trigger sits at the caret, so typing plain text never reads or ranks threads,
 * bots, files, or skills.
 */
export function useComposerPalette({
  trigger: caretTrigger,
  ops,
  filesRoot,
  focused,
  slash,
}: UseComposerPaletteOptions): ComposerPaletteState {
  const listboxId = useId();
  const keysRef = useRef<PaletteKeys | null>(null);
  const trigger = caretTrigger?.kind === "slash" && slash === null ? null : caretTrigger;
  const key = trigger ? `${trigger.nodeKey}:${trigger.kind}:${trigger.start}` : "";
  const [nav, setNav] = useState<NavState>(INITIAL_NAV);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);
  const [previousKey, setPreviousKey] = useState(key);
  if (previousKey !== key) {
    setPreviousKey(key);
    if (key === "") {
      setNav(INITIAL_NAV);
      setDismissed(null);
    } else if (nav.key === PENDING_KEY) {
      setNav({ ...nav, key });
    }
  }

  const current = nav.key === key ? nav : { key, mention: MENTION_ROOT, slash: SLASH_ROOT };
  const showing = focused && trigger !== null && dismissed !== key;

  const clearQuery = () => {
    if (trigger) ops.replaceWithText(trigger, trigger.start + 1, "");
  };

  const menu: PaletteMenuProps | null =
    !showing || trigger === null
      ? null
      : {
          listboxId,
          trigger,
          nav: current,
          filesRoot,
          slash,
          keysRef,
          onActiveOptionChange: setActiveOptionId,
          onDismiss: () => setDismissed(key),
          onDrill: (next) => {
            setNav({ ...current, ...next });
            clearQuery();
          },
          onEmbed: (embed) => ops.replaceWithEmbed(trigger, embed),
          onInsert: (text) => ops.replaceWithText(trigger, trigger.start, text),
          onRun: (action) => {
            ops.replaceWithText(trigger, trigger.start, "");
            action();
          },
        };

  const handleKeyDown = (event: KeyboardEvent): boolean =>
    keysRef.current?.handleKeyDown(event) ?? false;

  const openMentionCategory = (category: MentionCategory) => {
    const mention: MentionView =
      category === "files" && filesRoot !== undefined
        ? { kind: "files", dir: filesRoot }
        : category === "files"
          ? MENTION_ROOT
          : { kind: category };
    setNav({ key: PENDING_KEY, mention, slash: SLASH_ROOT });
    setDismissed(null);
    ops.insertTrigger("@");
  };

  const openSlashMenu = () => {
    setNav(INITIAL_NAV);
    setDismissed(null);
    ops.insertTrigger("/");
  };

  return {
    listboxId,
    menu,
    activeOptionId: menu === null ? null : activeOptionId,
    handleKeyDown,
    openMentionCategory,
    openSlashMenu,
  };
}
