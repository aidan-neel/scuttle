import { createLruCache } from "./lruCache.ts";
import type { WorkspaceTarget } from "@scuttle/client-runtime";
import { LOCAL, scopedKey } from "./workspaceScope.ts";
import type {
  DesktopPlatform,
  ServerPushEvent,
  Thread,
  ThreadTurn,
  TurnStatus,
} from "@scuttle/contracts";
import { isPartialWakeup } from "@scuttle/shared/partialWakeup";
import { isAgentStarted } from "./sidebarThreads.ts";
import { readPreferences } from "@/components/settings/preferences.ts";

const notificationsUnsupported = () =>
  typeof window === "undefined" || typeof Notification === "undefined";

export const getBrowserNotificationPermission = (): NotificationPermission | "unsupported" => {
  if (notificationsUnsupported()) return "unsupported";
  return Notification.permission;
};

export const requestBrowserNotificationPermission = async (): Promise<
  NotificationPermission | "unsupported"
> => {
  if (notificationsUnsupported()) return "unsupported";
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

const showOsNotification = (
  workspace: WorkspaceTarget,
  input: {
    readonly title: string;
    readonly body: string;
    readonly tag: string;
    readonly threadId: string;
  },
): void => {
  if (notificationsUnsupported()) return;
  if (Notification.permission !== "granted") return;
  try {
    const notification = new Notification(input.title, {
      body: input.body,
      tag: input.tag,
      silent: true,
    });
    notification.onclick = () => {
      window.focus();
      const prefix =
        workspace.kind === "remote" ? `/e/${encodeURIComponent(workspace.environmentId)}` : "";
      const target = `${prefix}/threads/${encodeURIComponent(input.threadId)}`;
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

export const showBackgroundNotice = (platform: DesktopPlatform | undefined): void => {
  if (notificationsUnsupported() || Notification.permission !== "granted") return;
  const place = platform === "darwin" ? "the menu bar" : "the tray";
  try {
    const notice = new Notification("Scuttle is still running", {
      body: `Agents keep working in the background. Open Scuttle from ${place} to come back.`,
      tag: "scuttle-background",
      silent: true,
    });
    notice.onclick = () => notice.close();
  } catch {
    // Ignore environments that restrict Notification construction.
  }
};

interface TurnNotificationContext {
  readonly activeThreadId: string | null;
  readonly threads: ReadonlyArray<Thread>;
  readonly isWindowFocused?: () => boolean;
}

interface TurnNotificationDecision {
  readonly threadId: string;
  readonly title: string;
  readonly body: string;
  readonly tag: string;
}

/** A lead checked one worker's result while others run and had nothing to tell the user. */
const isWordlessWakeup = (turn: ThreadTurn): boolean =>
  turn.status === "completed" &&
  isPartialWakeup(turn.origin, turn.userMessage) &&
  turn.assistantMessage.trim().length === 0 &&
  (turn.assistantAttachments?.length ?? 0) === 0;

export const createTurnNotificationTracker = (target: WorkspaceTarget = LOCAL) => {
  const turnStatuses = createLruCache<string, TurnStatus>(2048);
  const notifiedTurnIds = createLruCache<string, boolean>(2048);
  const notifiedApprovalIds = createLruCache<string, boolean>(2048);

  const defaultFocused = (): boolean =>
    typeof document !== "undefined" ? !document.hidden && document.hasFocus() : true;

  const evaluateEvents = (
    events: ReadonlyArray<ServerPushEvent>,
    context: TurnNotificationContext,
  ): ReadonlyArray<TurnNotificationDecision> => {
    if (
      !events.some((event) => event.kind === "turn.upserted" || event.kind === "approval.updated")
    )
      return [];
    const prefs = readPreferences();
    const isFocused = (context.isWindowFocused ?? defaultFocused)();
    let threadById: Map<string, Thread> | undefined;
    const lookup = (id: string) => {
      threadById ??= new Map(context.threads.map((t) => [t.id, t]));
      return threadById.get(id);
    };
    const decisions: TurnNotificationDecision[] = [];

    const shouldNotify = (threadId: string): boolean =>
      prefs.notifyOnTurnComplete &&
      (!prefs.notifyOnlyWhenUnfocused || !isFocused || context.activeThreadId !== threadId);
    const threadTitleOf = (threadId: Thread["id"]) => lookup(threadId)?.title || "Thread";

    for (const event of events) {
      if (event.kind === "turn.upserted") {
        const { turn } = event;
        const prev = turnStatuses.get(turn.id);
        turnStatuses.set(turn.id, turn.status);
        const thread = lookup(turn.threadId);
        const justFinished =
          prev === "running" && (turn.status === "completed" || turn.status === "failed");
        if (
          !justFinished ||
          (turn.origin === "bounce" && turn.userNote === undefined) ||
          notifiedTurnIds.get(turn.id) === true ||
          (thread !== undefined && isAgentStarted(thread))
        )
          continue;
        notifiedTurnIds.set(turn.id, true);

        if (!shouldNotify(turn.threadId) || isWordlessWakeup(turn)) continue;
        const failed = turn.status === "failed";
        decisions.push({
          threadId: turn.threadId,
          title: `${threadTitleOf(turn.threadId)} ${failed ? "failed" : "finished"}`,
          body: truncateBody(
            failed
              ? turn.error || "The turn ended with an error."
              : (turn.userNote ?? turn.assistantMessage) || "Finished running.",
          ),
          tag: scopedKey(target, `scuttle-turn-${turn.id}`),
        });
      } else if (event.kind === "approval.updated") {
        const { approval } = event;
        if (approval.status !== "pending" || notifiedApprovalIds.get(approval.id) === true)
          continue;
        notifiedApprovalIds.set(approval.id, true);
        if (!shouldNotify(approval.threadId)) continue;
        decisions.push({
          threadId: approval.threadId,
          title: `${threadTitleOf(approval.threadId)} needs input`,
          body: truncateBody(approval.title),
          tag: scopedKey(target, `scuttle-approval-${approval.id}`),
        });
      }
    }

    return decisions;
  };

  const handleEvents = (
    events: ReadonlyArray<ServerPushEvent>,
    context: TurnNotificationContext,
  ): void => {
    for (const decision of evaluateEvents(events, context)) showOsNotification(target, decision);
  };

  return { evaluateEvents, handleEvents };
};
