import type { GlobalShortcutAction } from "./globalShortcuts.ts";
import { formatShortcut, type ShortcutModifier, shortcutKeys } from "./shortcutLabels.ts";
import { LAST_TAB_SHORTCUT_INDEX } from "./workspaceTabs.ts";

export interface ShortcutEnvironment {
  readonly isMac: boolean;
  readonly isDesktop: boolean;
}

export interface ShortcutChord {
  readonly modifiers: ReadonlyArray<ShortcutModifier>;
  readonly key: string;
}

interface HandledChord extends ShortcutChord {
  readonly action: GlobalShortcutAction;
}

type GlobalShortcutRow =
  | {
      readonly kind: "handled";
      readonly action: string;
      readonly keys: ReadonlyArray<string>;
      readonly chords: ReadonlyArray<HandledChord>;
      readonly searchTerms: ReadonlyArray<string>;
    }
  | {
      readonly kind: "app-menu";
      readonly action: string;
      readonly keys: ReadonlyArray<string>;
      readonly chords: ReadonlyArray<ShortcutChord>;
      readonly searchTerms: ReadonlyArray<string>;
    };

const chord = (
  modifiers: ReadonlyArray<ShortcutModifier>,
  key: string,
  action: GlobalShortcutAction,
): HandledChord => ({ modifiers, key, action });

const tabDigitChords = (
  modifierSets: ReadonlyArray<ReadonlyArray<ShortcutModifier>>,
  digits: ReadonlyArray<number>,
): ReadonlyArray<HandledChord> =>
  modifierSets.flatMap((modifiers) =>
    digits.map((digit) =>
      chord(modifiers, String(digit), { kind: "select-tab", index: digit - 1 }),
    ),
  );

const LAST_TAB_DIGIT = LAST_TAB_SHORTCUT_INDEX + 1;

const NUMBERED_TAB_DIGITS = Array.from(
  { length: LAST_TAB_SHORTCUT_INDEX },
  (_, index) => index + 1,
);

const tabDigitModifiers = ({
  isMac,
  isDesktop,
}: ShortcutEnvironment): ReadonlyArray<ReadonlyArray<ShortcutModifier>> => {
  if (isDesktop && isMac) return [["mod"]];
  if (isDesktop) return [["mod"], ["alt"]];
  if (isMac) return [];
  return [["alt"]];
};

const tabDigitRows = (env: ShortcutEnvironment): ReadonlyArray<GlobalShortcutRow> => {
  const modifierSets = tabDigitModifiers(env);
  const primary = modifierSets[0];
  if (primary === undefined) return [];

  return [
    {
      kind: "handled",
      action: `Switch to tab 1–${LAST_TAB_SHORTCUT_INDEX}`,
      keys: shortcutKeys(env.isMac, primary, `1–${LAST_TAB_SHORTCUT_INDEX}`),
      chords: tabDigitChords(modifierSets, NUMBERED_TAB_DIGITS),
      searchTerms: ["switch tab", "go to tab", "jump to tab", "tab number"],
    },
    {
      kind: "handled",
      action: "Switch to last tab",
      keys: shortcutKeys(env.isMac, primary, String(LAST_TAB_DIGIT)),
      chords: tabDigitChords(modifierSets, [LAST_TAB_DIGIT]),
      searchTerms: ["last tab", "switch tab"],
    },
  ];
};

interface HandledSpec {
  readonly action: string;
  readonly modifiers: ReadonlyArray<ShortcutModifier>;
  readonly keys: ReadonlyArray<string>;
  readonly chords: ReadonlyArray<HandledChord>;
  readonly searchTerms: ReadonlyArray<string>;
}

const handled = (env: ShortcutEnvironment, spec: HandledSpec): GlobalShortcutRow => ({
  kind: "handled",
  action: spec.action,
  keys: shortcutKeys(env.isMac, spec.modifiers, ...spec.keys),
  chords: spec.chords,
  searchTerms: spec.searchTerms,
});

const appMenu = (
  env: ShortcutEnvironment,
  action: string,
  key: string,
  searchTerms: ReadonlyArray<string>,
): GlobalShortcutRow => ({
  kind: "app-menu",
  action,
  keys: shortcutKeys(env.isMac, ["mod"], key),
  chords: [{ modifiers: ["mod"], key }],
  searchTerms,
});

const NEW_THREAD = { kind: "new-thread" } as const;

const CLOSE_TAB = { kind: "close-tab" } as const;

const newThreadSpec = (isDesktop: boolean) =>
  ({
    action: "New thread",
    modifiers: isDesktop ? ["mod"] : ["mod", "shift"],
    keys: ["N"],
    chords: [
      ...(isDesktop ? [chord(["mod"], "N", NEW_THREAD)] : []),
      chord(["mod", "shift"], "N", NEW_THREAD),
    ],
    searchTerms: ["new thread"],
  }) as const satisfies HandledSpec;

export const newThreadShortcut = ({ isDesktop, isMac }: ShortcutEnvironment) => {
  const spec = newThreadSpec(isDesktop);
  return formatShortcut(isMac, spec.modifiers, spec.keys[0]);
};

const closeTabSpec = (isDesktop: boolean): HandledSpec => ({
  action: "Close active tab",
  modifiers: isDesktop ? ["mod"] : ["alt"],
  keys: ["W"],
  chords: [...(isDesktop ? [chord(["mod"], "W", CLOSE_TAB)] : []), chord(["alt"], "W", CLOSE_TAB)],
  searchTerms: ["close tab"],
});

export const globalShortcutRows = (env: ShortcutEnvironment): ReadonlyArray<GlobalShortcutRow> => {
  const specs: ReadonlyArray<HandledSpec> = [
    {
      action: "Focus composer",
      modifiers: [],
      keys: ["/"],
      chords: [chord([], "/", { kind: "focus-composer" })],
      searchTerms: ["focus composer"],
    },
    {
      action: "Search threads and projects",
      modifiers: ["mod"],
      keys: ["K"],
      chords: [chord(["mod"], "K", { kind: "toggle-search" })],
      searchTerms: ["search", "find thread", "command palette"],
    },
    {
      action: "Next item that needs you",
      modifiers: ["mod"],
      keys: ["J"],
      chords: [chord(["mod"], "J", { kind: "next-needs-you" })],
      searchTerms: ["needs you", "inbox", "next approval", "triage"],
    },
    {
      action: "Toggle sidebar",
      modifiers: ["mod"],
      keys: ["B"],
      chords: [chord(["mod"], "B", { kind: "toggle-sidebar" })],
      searchTerms: ["toggle sidebar", "hide sidebar", "show sidebar"],
    },
    newThreadSpec(env.isDesktop),
    {
      action: "Open or close settings",
      modifiers: ["mod"],
      keys: [","],
      chords: [chord(["mod"], ",", { kind: "toggle-settings" })],
      searchTerms: ["open settings", "close settings", "preferences"],
    },
    {
      action: "Next open tab",
      modifiers: ["ctrl"],
      keys: ["Tab"],
      chords: [chord(["ctrl"], "Tab", { kind: "cycle-tab", delta: 1 })],
      searchTerms: ["next tab", "switch tab"],
    },
    {
      action: "Previous open tab",
      modifiers: ["ctrl", "shift"],
      keys: ["Tab"],
      chords: [chord(["ctrl", "shift"], "Tab", { kind: "cycle-tab", delta: -1 })],
      searchTerms: ["previous tab", "switch tab"],
    },
    {
      action: "Cycle tabs",
      modifiers: ["alt"],
      keys: ["[", "]"],
      chords: [
        chord(["alt"], "[", { kind: "cycle-tab", delta: -1 }),
        chord(["alt"], "]", { kind: "cycle-tab", delta: 1 }),
      ],
      searchTerms: ["cycle tabs", "switch tab"],
    },
    closeTabSpec(env.isDesktop),
  ];

  return [...specs.map((spec) => handled(env, spec)), ...tabDigitRows(env)];
};

export const appMenuShortcutRows = (env: ShortcutEnvironment): ReadonlyArray<GlobalShortcutRow> =>
  env.isDesktop && env.isMac
    ? [
        appMenu(env, "Minimize window", "M", ["minimize window"]),
        appMenu(env, "Hide the app", "H", ["hide window"]),
        appMenu(env, "Quit the app", "Q", ["quit", "exit"]),
      ]
    : [];

const MAC_WORDS: Record<ShortcutModifier, string> = {
  mod: "cmd",
  ctrl: "ctrl",
  alt: "option",
  shift: "shift",
};

const PC_WORDS: Record<ShortcutModifier, string> = {
  mod: "ctrl",
  ctrl: "ctrl",
  alt: "alt",
  shift: "shift",
};

export const chordSearchTerms = ({ modifiers, key }: ShortcutChord): ReadonlyArray<string> => {
  const lowerKey = key.toLowerCase();
  const spelled = [MAC_WORDS, PC_WORDS].flatMap((words) => {
    const parts = [...modifiers.map((modifier) => words[modifier]), lowerKey];
    return [parts.join(" "), parts.join("+")];
  });

  return [
    ...spelled,
    formatShortcut(true, modifiers, key).toLowerCase(),
    formatShortcut(false, modifiers, key).toLowerCase(),
  ];
};

const ALL_ENVIRONMENTS: ReadonlyArray<ShortcutEnvironment> = [
  { isMac: true, isDesktop: true },
  { isMac: false, isDesktop: true },
  { isMac: true, isDesktop: false },
  { isMac: false, isDesktop: false },
];

export const shortcutSearchTerms = (): ReadonlyArray<string> => {
  const rows = ALL_ENVIRONMENTS.flatMap((env) => [
    ...globalShortcutRows(env),
    ...appMenuShortcutRows(env),
  ]);
  const terms = rows.flatMap((row) => [
    ...row.searchTerms,
    ...row.chords.flatMap(chordSearchTerms),
  ]);

  return [...new Set(terms)];
};
