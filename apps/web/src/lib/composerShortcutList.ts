import type { ActiveTurnDispatch, EnterBehavior } from "@/components/settings/preferences.ts";
import { chordSearchTerms, type ShortcutChord } from "./globalShortcutList.ts";
import { formatShortcut, shortcutKeys } from "./shortcutLabels.ts";

export const UPLOAD_ATTACHMENT_CHORD: ShortcutChord = { modifiers: ["mod"], key: "/" };

export const uploadAttachmentLabel = (isMac: boolean): string =>
  formatShortcut(isMac, UPLOAD_ATTACHMENT_CHORD.modifiers, UPLOAD_ATTACHMENT_CHORD.key);

interface ComposerShortcutOptions {
  readonly isMac: boolean;
  readonly enterBehavior: EnterBehavior;
  readonly activeTurnDispatch: ActiveTurnDispatch;
}

export const composerShortcutRows = ({
  isMac,
  enterBehavior,
  activeTurnDispatch,
}: ComposerShortcutOptions) => [
  {
    action: "Send message",
    keys: shortcutKeys(isMac, enterBehavior === "enter" ? [] : ["mod"], "Enter"),
  },
  {
    action: "New line",
    keys: shortcutKeys(isMac, enterBehavior === "enter" ? ["shift"] : [], "Enter"),
  },
  {
    action:
      activeTurnDispatch === "steer"
        ? "Queue message while running (steers a bot)"
        : "Steer turn while running",
    keys: shortcutKeys(isMac, ["alt"], "Enter"),
  },
  { action: "Stop the running agent", keys: ["Esc"] },
  {
    action: "Upload attachment",
    keys: shortcutKeys(isMac, UPLOAD_ATTACHMENT_CHORD.modifiers, UPLOAD_ATTACHMENT_CHORD.key),
  },
];

export const composerShortcutSearchTerms = (): ReadonlyArray<string> => [
  "send message",
  "new line",
  "steer",
  "queue",
  "upload attachment",
  ...chordSearchTerms(UPLOAD_ATTACHMENT_CHORD),
];
