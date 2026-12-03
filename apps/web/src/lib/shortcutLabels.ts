export type ShortcutModifier = "mod" | "ctrl" | "alt" | "shift";

const MAC_MODIFIERS: Record<ShortcutModifier, string> = {
  mod: "⌘",
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
};

const PC_MODIFIERS: Record<ShortcutModifier, string> = {
  mod: "Ctrl",
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
};

export const shortcutKeys = (
  isMac: boolean,
  modifiers: ReadonlyArray<ShortcutModifier>,
  ...keys: ReadonlyArray<string>
): ReadonlyArray<string> => [
  ...modifiers.map((modifier) => (isMac ? MAC_MODIFIERS : PC_MODIFIERS)[modifier]),
  ...keys,
];

export const formatShortcut = (
  isMac: boolean,
  modifiers: ReadonlyArray<ShortcutModifier>,
  key: string,
): string => shortcutKeys(isMac, modifiers, key).join(isMac ? "" : "+");
