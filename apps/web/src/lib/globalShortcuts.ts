export type GlobalShortcutAction =
  | { readonly kind: "toggle-search" }
  | { readonly kind: "toggle-sidebar" }
  | { readonly kind: "new-thread" }
  | { readonly kind: "toggle-settings" }
  | { readonly kind: "focus-composer" }
  | { readonly kind: "next-needs-you" }
  | { readonly kind: "close-tab" }
  | { readonly kind: "cycle-tab"; readonly delta: 1 | -1 }
  | { readonly kind: "select-tab"; readonly index: number };

interface ShortcutKeyEvent {
  readonly key: string;
  readonly code?: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly defaultPrevented?: boolean;
  readonly isComposing?: boolean;
}

interface ResolveShortcutOptions {
  readonly isMac: boolean;
  readonly isDesktop: boolean;
  readonly isEditableTarget: boolean;
  readonly hasOpenDialog?: boolean | (() => boolean);
}

const dialogIsOpen = (probe: boolean | (() => boolean) | undefined): boolean =>
  typeof probe === "function" ? probe() : probe === true;

export const isEditableElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.closest('[contenteditable="true"], [role="textbox"]') !== null;
};

const TEXT_ENTRY_INPUT_TYPES = new Set([
  "date",
  "datetime-local",
  "email",
  "month",
  "number",
  "password",
  "search",
  "tel",
  "text",
  "time",
  "url",
  "week",
]);

const isTextField = (
  target: EventTarget | null,
): target is HTMLInputElement | HTMLTextAreaElement =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && TEXT_ENTRY_INPUT_TYPES.has(target.type));

const acceptsTextEntry = (target: EventTarget | null): boolean => {
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return isTextField(target) && !target.readOnly;
};

// Read-only fields still select their own text, so ⌘A stays native in them.
export const selectsOwnText = (target: EventTarget | null): boolean =>
  (target instanceof HTMLElement && target.isContentEditable) || isTextField(target);

export const isSelectAllChord = (
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): boolean =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  !event.shiftKey &&
  event.key.toLowerCase() === "a";

const SELECT_ALL_REGION = "[data-dialog-select-all]";

// The browser's own select-all spans the whole page behind a dialog or sheet. It stays native in
// text fields; elsewhere it selects the surface's marked text region, or nothing.
export const containSelectAll = (
  event: Parameters<typeof isSelectAllChord>[0] & {
    readonly target: EventTarget | null;
    readonly currentTarget: Element;
    readonly preventDefault: () => void;
  },
) => {
  if (!isSelectAllChord(event) || selectsOwnText(event.target)) return;
  event.preventDefault();
  const region = event.currentTarget.querySelector(SELECT_ALL_REGION);
  if (region !== null) window.getSelection()?.selectAllChildren(region);
};

// WKWebView maps a bare Backspace to history Back (Shift+Backspace to Forward) when the
// focused element does not take text, which drops the user out of their thread.
export const isHistoryBackspace = (
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "target">,
): boolean =>
  event.key === "Backspace" &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.altKey &&
  !acceptsTextEntry(event.target);

const digitIndexFromKey = (key: string, code?: string): number | null => {
  if (key >= "1" && key <= "9") return Number(key) - 1;
  if (code !== undefined && /^Digit[1-9]$/.test(code)) {
    return Number(code.slice(5)) - 1;
  }
  return null;
};

export const isBareSlash = (event: ShortcutKeyEvent): boolean =>
  event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;

/**
 * Every global shortcut is a bare `/` or holds Ctrl, ⌘ or Alt, so a keydown that fails this is
 * plain typing and needs no dialog or focus lookups to resolve.
 */
export const mayBeGlobalShortcut = (
  event: Pick<ShortcutKeyEvent, "key" | "metaKey" | "ctrlKey" | "altKey">,
): boolean => event.ctrlKey || event.metaKey || event.altKey || event.key === "/";

export const resolveGlobalShortcut = (
  event: ShortcutKeyEvent,
  options: ResolveShortcutOptions,
): GlobalShortcutAction | null => {
  if (event.defaultPrevented || event.isComposing || !mayBeGlobalShortcut(event)) return null;

  const mod = options.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const modOnly = mod && !event.altKey && !event.shiftKey;
  const altOnly = event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey;
  const key = event.key.toLowerCase();

  if (!options.isEditableTarget && isBareSlash(event) && !dialogIsOpen(options.hasOpenDialog)) {
    return { kind: "focus-composer" };
  }

  if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "Tab") {
    return { kind: "cycle-tab", delta: event.shiftKey ? -1 : 1 };
  }

  if (modOnly && key === "k") return { kind: "toggle-search" };
  if (modOnly && key === "j") return { kind: "next-needs-you" };
  if (modOnly && key === "b") return { kind: "toggle-sidebar" };
  if (modOnly && key === ",") return { kind: "toggle-settings" };

  if (mod && !event.altKey && event.shiftKey && key === "n") {
    return { kind: "new-thread" };
  }

  if (options.isDesktop && modOnly && key === "n") return { kind: "new-thread" };
  if (options.isDesktop && modOnly && key === "w") return { kind: "close-tab" };

  if (altOnly) {
    if (key === "[" || event.code === "BracketLeft") return { kind: "cycle-tab", delta: -1 };
    if (key === "]" || event.code === "BracketRight") return { kind: "cycle-tab", delta: 1 };
    if ((key === "w" || event.code === "KeyW") && !options.isEditableTarget) {
      return { kind: "close-tab" };
    }
  }

  if ((options.isDesktop && modOnly) || (!options.isMac && altOnly)) {
    const index = digitIndexFromKey(event.key, event.code);
    if (index !== null) return { kind: "select-tab", index };
  }

  return null;
};
