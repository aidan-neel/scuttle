import { type RefObject, useImperativeHandle, useLayoutEffect, useState } from "react";
import { type MentionView, useMentionContent } from "./ComposerMentionMenu.tsx";
import {
  ComposerPalette,
  flattenSections,
  type PaletteContent,
  paletteOptionId,
} from "./ComposerPalette.tsx";
import { type SlashOptions, type SlashView, useSlashContent } from "./ComposerSlashMenu.tsx";
import type { ComposerEmbed } from "./composerEmbeds.ts";
import { isMultiWordQuery } from "./composerTriggers.ts";
import type { PaletteNav, PaletteTrigger } from "./useComposerPalette.ts";

export interface PaletteKeys {
  readonly handleKeyDown: (event: KeyboardEvent) => boolean;
}

interface ListboxProps {
  readonly listboxId: string;
  readonly trigger: PaletteTrigger;
  readonly keysRef: RefObject<PaletteKeys | null>;
  readonly onActiveOptionChange: (optionId: string | null) => void;
  readonly onDismiss: () => void;
}

export interface PaletteMenuProps extends ListboxProps {
  readonly nav: PaletteNav;
  readonly filesRoot: string | undefined;
  readonly slash: SlashOptions | null;
  readonly onDrill: (nav: Partial<PaletteNav>) => void;
  readonly onEmbed: (embed: ComposerEmbed) => void;
  readonly onRun: (action: () => void) => void;
  readonly onInsert: (text: string) => void;
}

const NO_INDEX = { key: "", index: 0 };

const viewId = (view: MentionView | SlashView) =>
  view.kind === "files" ? `files:${view.dir}` : view.kind;

/** The open `@` or `/` menu. It mounts with the trigger, so only an open menu reads its data. */
export function ComposerPaletteMenu({
  nav,
  filesRoot,
  slash,
  onDrill,
  onEmbed,
  onRun,
  onInsert,
  ...listbox
}: PaletteMenuProps) {
  if (listbox.trigger.kind === "mention") {
    return (
      <MentionPaletteMenu
        listbox={listbox}
        view={nav.mention}
        filesRoot={filesRoot}
        onDrill={(mention) => onDrill({ mention })}
        onEmbed={onEmbed}
      />
    );
  }
  if (slash === null) return null;

  return (
    <SlashPaletteMenu
      listbox={listbox}
      view={nav.slash}
      slash={slash}
      onDrill={(view) => onDrill({ slash: view })}
      onEmbed={onEmbed}
      onRun={onRun}
      onInsert={onInsert}
    />
  );
}

function MentionPaletteMenu({
  listbox,
  view,
  filesRoot,
  onDrill,
  onEmbed,
}: {
  readonly listbox: ListboxProps;
  readonly view: MentionView;
  readonly filesRoot: string | undefined;
  readonly onDrill: (view: MentionView) => void;
  readonly onEmbed: (embed: ComposerEmbed) => void;
}) {
  const content = useMentionContent({
    view,
    query: listbox.trigger.query,
    filesRoot,
    drill: onDrill,
    embed: onEmbed,
  });

  return <PaletteListbox {...listbox} view={view} content={content} />;
}

function SlashPaletteMenu({
  listbox,
  view,
  slash,
  onDrill,
  onEmbed,
  onRun,
  onInsert,
}: {
  readonly listbox: ListboxProps;
  readonly view: SlashView;
  readonly slash: SlashOptions;
  readonly onDrill: (view: SlashView) => void;
  readonly onEmbed: (embed: ComposerEmbed) => void;
  readonly onRun: (action: () => void) => void;
  readonly onInsert: (text: string) => void;
}) {
  const content = useSlashContent({
    ...slash,
    view,
    query: listbox.trigger.query,
    drill: onDrill,
    insert: onInsert,
    run: onRun,
    embed: onEmbed,
  });

  return <PaletteListbox {...listbox} view={view} content={content} />;
}

function PaletteListbox({
  listboxId,
  trigger,
  keysRef,
  onActiveOptionChange,
  onDismiss,
  view,
  content,
}: ListboxProps & { readonly view: MentionView | SlashView; readonly content: PaletteContent }) {
  const query = trigger.query;
  const items = flattenSections(content.sections);
  const holdsEmptyView = view.kind !== "root" && !isMultiWordQuery(query);
  const open = items.length > 0 || holdsEmptyView || content.loading === true;

  const indexKey = `${trigger.nodeKey}:${trigger.start}|${viewId(view)}|${query}`;
  const [indexState, setIndexState] = useState(NO_INDEX);
  const [previousIndexKey, setPreviousIndexKey] = useState(indexKey);
  if (previousIndexKey !== indexKey) {
    setPreviousIndexKey(indexKey);
    if (indexState.key === indexKey && content.currentId !== undefined) setIndexState(NO_INDEX);
  }

  const currentIndex = query === "" ? items.findIndex((item) => item.id === content.currentId) : -1;
  const activeIndex =
    indexState.key === indexKey
      ? Math.min(indexState.index, Math.max(items.length - 1, 0))
      : Math.max(currentIndex, 0);
  const setActiveIndex = (index: number) => setIndexState({ key: indexKey, index });
  const activeOptionId = open ? paletteOptionId(listboxId, activeIndex) : null;

  useLayoutEffect(() => {
    onActiveOptionChange(activeOptionId);
    return () => onActiveOptionChange(null);
  }, [activeOptionId, onActiveOptionChange]);

  const handleKeyDown = (event: KeyboardEvent): boolean => {
    if (!open) return false;
    const consume = (action: () => void) => {
      event.preventDefault();
      action();
      return true;
    };
    switch (event.key) {
      case "Escape":
        return consume(onDismiss);
      case "Backspace":
        if (query.length > 0 || !content.onBack) return false;
        return consume(content.onBack);
      case "ArrowDown":
      case "ArrowUp": {
        if (items.length === 0) return false;
        const step = event.key === "ArrowDown" ? 1 : -1;
        return consume(() => setActiveIndex((activeIndex + step + items.length) % items.length));
      }
      case "Enter":
      case "Tab": {
        if (event.shiftKey) return false;
        return consume(() => items[activeIndex]?.onSelect());
      }
      default:
        return false;
    }
  };

  useImperativeHandle(keysRef, () => ({ handleKeyDown }));

  if (!open) return null;

  return (
    <ComposerPalette
      listboxId={listboxId}
      content={content}
      activeIndex={activeIndex}
      onActiveIndexChange={setActiveIndex}
    />
  );
}
