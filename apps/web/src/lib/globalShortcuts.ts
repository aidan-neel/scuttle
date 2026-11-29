export type GlobalShortcutAction =
  | { readonly kind: "toggle-search" }
  | { readonly kind: "toggle-sidebar" }
  | { readonly kind: "new-thread" }
  | { readonly kind: "toggle-settings" }
  | { readonly kind: "focus-composer" }
  | { readonly kind: "close-tab" }
  | { readonly kind: "cycle-tab"; readonly delta: 1 | -1 }
  | { readonly kind: "select-tab"; readonly index: number };

export interface ShortcutKeyEvent {
  readonly key: string;
  readonly code?: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented?: boolean;
  readonly isComposing?: boolean;
}

export interface ResolveShortcutOptions {
  readonly isMac: boolean;
  readonly isDesktop: boolean;
  readonly isEditableTarget: boolean;
  readonly hasOpenDialog?: boolean;
}

export const isEditableElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.closest('[contenteditable="true"], [role="textbox"]') !== null;
};

const digitIndexFromKey = (key: string, code?: string): number | null => {
  if (key >= "1" && key <= "9") return Number(key) - 1;
  if (code !== undefined && /^Digit[1-9]$/.test(code)) {
    return Number(code.slice(5)) - 1;
  }
  return null;
};

export const resolveGlobalShortcut = (
  event: ShortcutKeyEvent,
  options: ResolveShortcutOptions,
): GlobalShortcutAction | null => {
  if (event.defaultPrevented || event.isComposing) return null;

  const mod = options.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = event.key.toLowerCase();

  if (
    !options.isEditableTarget &&
    !options.hasOpenDialog &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.key === "/"
  ) {
    return { kind: "focus-composer" };
  }

  if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "Tab") {
    return { kind: "cycle-tab", delta: event.shiftKey ? -1 : 1 };
  }

  if (mod && !event.altKey && !event.shiftKey && key === "k") {
    return { kind: "toggle-search" };
  }

  if (mod && !event.altKey && !event.shiftKey && key === "b") {
    return { kind: "toggle-sidebar" };
  }

  if (mod && !event.altKey && !event.shiftKey && key === ",") {
    return { kind: "toggle-settings" };
  }

  if (mod && !event.altKey && event.shiftKey && key === "n") {
    return { kind: "new-thread" };
  }

  if (options.isDesktop && mod && !event.altKey && !event.shiftKey && key === "n") {
    return { kind: "new-thread" };
  }

  if (options.isDesktop && mod && !event.altKey && !event.shiftKey && key === "w") {
    return { kind: "close-tab" };
  }

  if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    if (key === "[") return { kind: "cycle-tab", delta: -1 };
    if (key === "]") return { kind: "cycle-tab", delta: 1 };
    if (key === "w" && !options.isEditableTarget) return { kind: "close-tab" };
  }

  if (options.isDesktop && mod && !event.altKey && !event.shiftKey) {
    const idx = digitIndexFromKey(event.key, event.code);
    if (idx !== null) return { kind: "select-tab", index: idx };
  }

  if (!options.isMac && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    const idx = digitIndexFromKey(event.key, event.code);
    if (idx !== null) return { kind: "select-tab", index: idx };
  }

  return null;
};
