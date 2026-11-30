import type { ServerPushEvent, Thread, TurnStatus } from "@scuttle/contracts";
import { readPreferences } from "@/components/settings/preferences.ts";
import { getDesktopBridge } from "./desktopBridge.ts";

export type NotificationTone = "completed" | "failed" | "needs-input";

let sharedAudioContext: AudioContext | null = null;

export const getSharedAudioContext = (): AudioContext | null => {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { readonly webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedAudioContext ??= new Ctor();
    if (sharedAudioContext.state === "suspended") {
      void sharedAudioContext.resume().catch(() => undefined);
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
};

export type Tone = readonly [frequency: number, offset: number, duration: number];

export interface ToneContext {
  readonly currentTime: number;
  readonly destination: AudioNode;
  readonly createOscillator: () => OscillatorNode;
  readonly createGain: () => GainNode;
}

export const playTones = (
  ctx: ToneContext | null,
  notes: ReadonlyArray<Tone>,
  options: { readonly type?: OscillatorType; readonly peak?: number } = {},
): boolean => {
  if (!ctx) return false;
  try {
    const now = ctx.currentTime;
    for (const [freq, offset, duration] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = options.type ?? "sine";
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(options.peak ?? 0.07, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + duration + 0.02);
    }
    return true;
  } catch {
    return false;
  }
};

const TURN_TONES: Readonly<Record<NotificationTone, ReadonlyArray<Tone>>> = {
  completed: [
    [587.33, 0, 0.14],
    [880.0, 0.075, 0.18],
  ],
  "needs-input": [
    [659.25, 0, 0.12],
    [783.99, 0.08, 0.16],
  ],
  failed: [
    [440.0, 0, 0.12],
    [349.23, 0.085, 0.18],
  ],
};

export const playTurnSound = (tone: NotificationTone = "completed"): boolean =>
  playTones(getSharedAudioContext(), TURN_TONES[tone]);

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
  readonly tone: NotificationTone;
  readonly threadId: string;
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly playSound: boolean;
  readonly showDesktop: boolean;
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
        const tone: NotificationTone = turn.status === "failed" ? "failed" : "completed";
        const body =
          turn.status === "failed"
            ? truncateBody(turn.error || "The turn ended with an error.")
            : truncateBody(turn.assistantMessage || "Finished running.");
        const title =
          turn.status === "failed" ? `${threadTitle} failed` : `${threadTitle} finished`;
        const background = isBackgroundFor(turn.threadId);
        const showDesktop =
          prefs.notifyOnTurnComplete && (!prefs.notifyOnlyWhenUnfocused || background);
        const playSound =
          prefs.soundOnTurnComplete && (!prefs.notifyOnlyWhenUnfocused || background);
        if (showDesktop || playSound) {
          decisions.push({
            tone,
            threadId: turn.threadId,
            title,
            body,
            tag: `scuttle-turn-${turn.id}`,
            playSound,
            showDesktop,
          });
        }
      } else if (event.kind === "approval.updated") {
        const { approval } = event;
        if (approval.status !== "pending" || notifiedApprovalIds.has(approval.id)) continue;
        notifiedApprovalIds.add(approval.id);
        const thread = threadById.get(approval.threadId);
        const threadTitle = thread?.title || "Thread";
        const background = isBackgroundFor(approval.threadId);
        const showDesktop =
          prefs.notifyOnTurnComplete && (!prefs.notifyOnlyWhenUnfocused || background);
        const playSound =
          prefs.soundOnTurnComplete && (!prefs.notifyOnlyWhenUnfocused || background);
        if (showDesktop || playSound) {
          decisions.push({
            tone: "needs-input",
            threadId: approval.threadId,
            title: `${threadTitle} needs input`,
            body: truncateBody(approval.title),
            tag: `scuttle-approval-${approval.id}`,
            playSound,
            showDesktop,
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
    const decisions = evaluateEvents(events, ctx);
    for (const item of decisions) {
      if (item.playSound) playTurnSound(item.tone);
      if (item.showDesktop) {
        showOsNotification({
          title: item.title,
          body: item.body,
          tag: item.tag,
          threadId: item.threadId,
        });
      }
    }
  };

  return { evaluateEvents, handleEvents };
};
