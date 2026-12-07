import type { PreviewActionInput, PreviewColorScheme, PreviewTab } from "@scuttle/contracts";
import { displayPreviewAddress, previewErrorCount } from "./previewModel.ts";

export type BrowserEvent =
  | { readonly kind: "opened"; readonly url: string }
  | { readonly kind: "navigated"; readonly url: string }
  | { readonly kind: "loaded"; readonly url: string; readonly title: string }
  | { readonly kind: "viewport"; readonly width: number; readonly height: number }
  | { readonly kind: "appearance"; readonly scheme: PreviewColorScheme }
  | { readonly kind: "errors"; readonly count: number }
  | { readonly kind: "click"; readonly x: number; readonly y: number }
  | { readonly kind: "type"; readonly characters: number }
  | { readonly kind: "press"; readonly key: string }
  | { readonly kind: "scroll"; readonly deltaY: number }
  | { readonly kind: "take-over" }
  | { readonly kind: "hand-back" };

export interface BrowserActivity {
  readonly id: number;
  readonly at: string;
  readonly event: BrowserEvent;
}

export interface ActivityLog {
  readonly entries: ReadonlyArray<BrowserActivity>;
  readonly nextId: number;
}

export const EMPTY_ACTIVITY: ActivityLog = { entries: [], nextId: 0 };

const LOG_LIMIT = 60;
const MERGE_WINDOW_MS = 4000;

const addressOf = (url: string) => displayPreviewAddress(url) || "blank page";

export const tabEvents = (
  previous: PreviewTab | undefined,
  next: PreviewTab,
): ReadonlyArray<BrowserEvent> => {
  if (previous === undefined) return [{ kind: "opened", url: addressOf(next.url) }];
  if (next.revision < previous.revision) return [];
  const events: BrowserEvent[] = [];
  if (previous.url !== next.url) events.push({ kind: "navigated", url: addressOf(next.url) });
  if (previous.loading && !next.loading) {
    events.push({ kind: "loaded", url: addressOf(next.url), title: next.title });
  }
  if (previous.width !== next.width || previous.height !== next.height) {
    events.push({
      kind: "viewport",
      width: Math.round(next.width),
      height: Math.round(next.height),
    });
  }
  if (previous.colorScheme !== next.colorScheme) {
    events.push({ kind: "appearance", scheme: next.colorScheme });
  }
  if (previewErrorCount(next) > previewErrorCount(previous)) {
    events.push({ kind: "errors", count: previewErrorCount(next) });
  }
  return events;
};

export const actionEvent = (action: PreviewActionInput): BrowserEvent | null => {
  switch (action.kind) {
    case "click":
      return { kind: "click", x: action.x ?? 0, y: action.y ?? 0 };
    case "type":
    case "fill":
      return { kind: "type", characters: [...(action.value ?? "")].length };
    case "press":
      return action.key === undefined ? null : { kind: "press", key: action.key };
    case "scroll":
      return { kind: "scroll", deltaY: action.deltaY ?? 0 };
    case "hover":
      return null;
  }
};

const merge = (last: BrowserActivity, event: BrowserEvent, at: string): BrowserActivity | null => {
  if (Date.parse(at) - Date.parse(last.at) > MERGE_WINDOW_MS) return null;
  if (last.event.kind === "type" && event.kind === "type") {
    return {
      ...last,
      at,
      event: { kind: "type", characters: last.event.characters + event.characters },
    };
  }
  if (last.event.kind === "scroll" && event.kind === "scroll") {
    return { ...last, at, event: { kind: "scroll", deltaY: last.event.deltaY + event.deltaY } };
  }
  return null;
};

export const recordActivity = (
  log: ActivityLog,
  events: ReadonlyArray<BrowserEvent>,
  at: string,
): ActivityLog => {
  if (events.length === 0) return log;
  let { entries, nextId } = log;
  for (const event of events) {
    const last = entries.at(-1);
    const merged = last === undefined ? null : merge(last, event, at);
    if (merged !== null) {
      entries = [...entries.slice(0, -1), merged];
      continue;
    }
    entries = [...entries, { id: nextId, at, event }];
    nextId += 1;
  }
  return { entries: entries.slice(-LOG_LIMIT), nextId };
};

export const describeEvent = (
  event: BrowserEvent,
): { readonly verb: string; readonly subject: string | null; readonly detail: string | null } => {
  switch (event.kind) {
    case "opened":
      return { verb: "Opened", subject: event.url, detail: null };
    case "navigated":
      return { verb: "Went to", subject: event.url, detail: null };
    case "loaded":
      return { verb: "Loaded", subject: event.url, detail: event.title || null };
    case "viewport":
      return { verb: "Set viewport", subject: `${event.width} × ${event.height}`, detail: null };
    case "appearance":
      return { verb: "Switched appearance", subject: event.scheme, detail: null };
    case "errors":
      return {
        verb: "Page reported",
        subject: `${event.count} ${event.count === 1 ? "error" : "errors"}`,
        detail: null,
      };
    case "click":
      return { verb: "You clicked", subject: `${event.x}, ${event.y}`, detail: null };
    case "type":
      return {
        verb: "You typed",
        subject: `${event.characters} ${event.characters === 1 ? "character" : "characters"}`,
        detail: null,
      };
    case "press":
      return { verb: "You pressed", subject: event.key, detail: null };
    case "scroll":
      return {
        verb: "You scrolled",
        subject: event.deltaY < 0 ? "up" : "down",
        detail: `${Math.abs(Math.round(event.deltaY))} px`,
      };
    case "take-over":
      return { verb: "You took over", subject: null, detail: null };
    case "hand-back":
      return { verb: "You handed back control", subject: null, detail: null };
  }
};

export type BrowserDriver =
  | { readonly kind: "agent"; readonly name: string }
  | { readonly kind: "you" }
  | { readonly kind: "idle"; readonly name: string };

export const browserDriver = (
  name: string,
  agentRunning: boolean,
  takenOver: boolean,
): BrowserDriver => {
  if (takenOver) return { kind: "you" };
  return agentRunning ? { kind: "agent", name } : { kind: "idle", name };
};
