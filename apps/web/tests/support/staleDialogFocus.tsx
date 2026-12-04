import { act } from "react";
import type { Root } from "react-dom/client";
import { DialogShell } from "../../src/components/ui/DialogShell.tsx";

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

// Base UI keeps one page-wide list of the controls focused as modal dialogs opened, and falls back
// to its newest entry when a dialog opened with <body> focused. That is the state macOS WebKit
// leaves after a click, since it doesn't focus a clicked button. This opens and closes a dialog
// from `decoy`, then drops focus to <body>, so the next dialog has a stale control to jump to.
export async function seedStaleDialogFocus(root: Root, decoy: HTMLElement) {
  decoy.focus();
  const shell = (open: boolean) => (
    <DialogShell open={open} onOpenChange={() => undefined} className="w-96">
      <button type="button">Inside</button>
    </DialogShell>
  );
  await act(async () => root.render(shell(true)));
  await settle();
  await act(async () => root.render(shell(false)));
  await settle();
  decoy.blur();
}
