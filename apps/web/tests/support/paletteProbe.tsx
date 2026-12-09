import { mock } from "bun:test";
import type { ReactNode } from "react";
import type { EditorCaret } from "../../src/components/home/ComposerLexicalPlugins.tsx";
import type { PaletteContent } from "../../src/components/home/ComposerPalette.tsx";

type PaletteModule = typeof import("../../src/components/home/useComposerPalette.ts");
type MenuModule = typeof import("../../src/components/home/ComposerPaletteMenu.tsx");
type PaletteOptions = Parameters<PaletteModule["useComposerPalette"]>[0];
export type PaletteState = ReturnType<PaletteModule["useComposerPalette"]>;

export interface ShownPalette {
  readonly content: PaletteContent;
  readonly activeIndex: number;
}

const PALETTE_VIEW = Bun.resolveSync(
  "../../src/components/home/ComposerPalette.tsx",
  import.meta.dir,
);

let shown: ShownPalette | null = null;
let originalView: object | null = null;
let modules: { readonly palette: PaletteModule; readonly menu: MenuModule } | null = null;

/**
 * Swaps the palette's view for one that records what the open menu asks it to show. Call it after
 * mocking the workspace, since it imports the palette modules.
 */
export async function installPaletteProbe(): Promise<void> {
  originalView = { ...(await import(PALETTE_VIEW)) };
  await mock.module(PALETTE_VIEW, () => ({
    ...originalView,
    ComposerPalette: ({ content, activeIndex }: ShownPalette) => {
      shown = { content, activeIndex };
      return null;
    },
  }));
  modules = {
    palette: await import("../../src/components/home/useComposerPalette.ts"),
    menu: await import("../../src/components/home/ComposerPaletteMenu.tsx"),
  };
}

export async function removePaletteProbe(): Promise<void> {
  const view = originalView;
  if (view !== null) await mock.module(PALETTE_VIEW, () => view);
  shown = null;
}

/** The open menu's content and highlighted row, or null while no menu shows. */
export const shownPalette = (): ShownPalette | null => shown;

/** Runs the palette the way the composer does: the hook, plus its menu while a trigger is open. */
export function usePaletteProbe({
  caret,
  ...options
}: Omit<PaletteOptions, "trigger"> & { readonly caret: EditorCaret | null }): {
  readonly state: PaletteState;
  readonly menu: ReactNode;
} {
  if (modules === null) throw new Error("Call installPaletteProbe before rendering the palette.");
  const { palette, menu } = modules;
  shown = null;
  const state = palette.useComposerPalette({
    ...options,
    trigger: palette.readPaletteTrigger(caret),
  });
  const Menu = menu.ComposerPaletteMenu;

  return { state, menu: state.menu === null ? null : <Menu {...state.menu} /> };
}
