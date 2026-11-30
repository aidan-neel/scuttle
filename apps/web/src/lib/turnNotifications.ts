import type { ServerPushEvent, Thread, TurnStatus } from "@scuttle/contracts";
import { readPreferences } from "@/components/settings/preferences.ts";
import { getDesktopBridge } from "./desktopBridge.ts";

export const getBrowserNotificationPermission = (): NotificationPermission | "unsupported" => {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
};

export const requestBrowserNotificationPermission = async (): Promise<
  NotificationPermission | "unsupported"
> => {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
};

const truncateBody = (text: string, max = 140): string => {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
};

const showOsNotification = (input: {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly threadId: string;
}): void => {
  const bridge = getDesktopBridge();
  if (bridge?.showNotification) {
    void bridge
      .showNotification({ title: input.title, body: input.body, tag: input.tag })
      .catch(() => undefined);
    return;
  }
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  try {
    const notification = new Notification(input.title, {
      body: input.body,
      tag: input.tag,
      silent: true,
    });
    notification.onclick = () => {
      window.focus();
      const target = `/threads/${encodeURIComponent(input.threadId)}`;
      if (window.location.pathname !== target) {
        window.history.pushState(null, "", target);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
      notification.close();
    };
  } catch {
    // Ignore environments that restrict Notification construction.
  }
};

export interface TurnNotificationContext {
  readonly activeThreadId: string | null;
  readonly threads: ReadonlyArray<Thread>;
  readonly isWindowFocused?: () => boolean;
}

export interface TurnNotificationDecision {
  readonly threadId: string;
  readonly title: string;
  readonly body: string;
  readonly tag: string;
}

export const createTurnNotificationTracker = () => {
  const turnStatuses = new Map<string, TurnStatus>();
  const notifiedTurnIds = new Set<string>();
  const notifiedApprovalIds = new Set<string>();

  const defaultFocused = (): boolean =>
    typeof document !== "undefined" ? !document.hidden && document.hasFocus() : true;

  const evaluateEvents = (
    events: ReadonlyArray<ServerPushEvent>,
    ctx: TurnNotificationContext,
  ): ReadonlyArray<TurnNotificationDecision> => {
    const prefs = readPreferences();
    const isFocused = (ctx.isWindowFocused ?? defaultFocused)();
    const threadById = new Map(ctx.threads.map((t) => [t.id, t] as const));
    const decisions: TurnNotificationDecision[] = [];

    const isBackgroundFor = (threadId: string): boolean =>
      !isFocused || ctx.activeThreadId !== threadId;

    for (const event of events) {
      if (event.kind === "turn.upserted") {
        const { turn } = event;
        const prev = turnStatuses.get(turn.id);
        turnStatuses.set(turn.id, turn.status);
        const justFinished =
          prev === "running" && (turn.status === "completed" || turn.status === "failed");
        if (!justFinished || turn.origin === "bounce" || notifiedTurnIds.has(turn.id)) continue;
        notifiedTurnIds.add(turn.id);

        const thread = threadById.get(turn.threadId);
        const threadTitle = thread?.title || "Thread";
        const body =
          turn.status === "failed"
            ? truncateBody(turn.error || "The turn ended with an error.")
            : truncateBody(turn.assistantMessage || "Finished running.");
        const title =
          turn.status === "failed" ? `${threadTitle} failed` : `${threadTitle} finished`;
        const background = isBackgroundFor(turn.threadId);
        if (prefs.notifyOnTurnComplete && (!prefs.notifyOnlyWhenUnfocused || background)) {
          decisions.push({
            threadId: turn.threadId,
            title,
            body,
            tag: `scuttle-turn-${turn.id}`,
          });
        }
      } else if (event.kind === "approval.updated") {
        const { approval } = event;
        if (approval.status !== "pending" || notifiedApprovalIds.has(approval.id)) continue;
        notifiedApprovalIds.add(approval.id);
        const thread = threadById.get(approval.threadId);
        const threadTitle = thread?.title || "Thread";
        const background = isBackgroundFor(approval.threadId);
        if (prefs.notifyOnTurnComplete && (!prefs.notifyOnlyWhenUnfocused || background)) {
          decisions.push({
            threadId: approval.threadId,
            title: `${threadTitle} needs input`,
            body: truncateBody(approval.title),
            tag: `scuttle-approval-${approval.id}`,
          });
        }
      }
    }

    return decisions;
  };

  const handleEvents = (
    events: ReadonlyArray<ServerPushEvent>,
    ctx: TurnNotificationContext,
  ): void => {
    for (const decision of evaluateEvents(events, ctx)) showOsNotification(decision);
  };

  return { evaluateEvents, handleEvents };
};
