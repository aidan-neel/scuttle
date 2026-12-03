import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { PendingApproval, ServerPushEvent, Thread, ThreadTurn } from "@scuttle/contracts";
import { ApprovalId, ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { readPreferences, writePreference } from "../../src/components/settings/preferences.ts";
import { createTurnNotificationTracker } from "../../src/lib/turnNotifications.ts";

const AUDIO_APIS = ["AudioContext", "webkitAudioContext", "Audio", "HTMLAudioElement"] as const;
const PREFERENCES_KEY = "scuttle.preferences.v1";

const modelSelection: Thread["modelSelection"] = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-sonnet-4-6",
};

const thread = (id: string, title: string): Thread => ({
  id: ThreadId.make(id),
  projectId: ProjectId.make("proj-1"),
  projectName: "Scuttle",
  title,
  runtime: "local",
  branch: "main",
  cwd: "/tmp/scuttle",
  modelSelection,
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-11-27T10:00:00.000Z",
  updatedAt: "2026-11-27T10:00:00.000Z",
});

const THREADS = [thread("captain", "Captain"), thread("worker", "SCUT-1")];

const turnEvent = (
  threadId: string,
  status: ThreadTurn["status"],
  extra: Partial<ThreadTurn> = {},
): ServerPushEvent => ({
  kind: "turn.upserted",
  turn: {
    id: TurnId.make(`turn-${threadId}`),
    threadId: ThreadId.make(threadId),
    userMessage: "Run tests",
    assistantMessage: "Done.",
    thinkingText: "",
    status,
    startedAt: "2026-11-27T10:00:00.000Z",
    modelSelection,
    activities: [],
    approvals: [],
    ...extra,
  },
});

const approval: PendingApproval = {
  id: ApprovalId.make("app-1"),
  threadId: ThreadId.make("worker"),
  turnId: TurnId.make("turn-worker"),
  kind: "permission",
  title: "Run rm -rf dist",
  options: [{ id: "allow", label: "Allow" }],
  status: "pending",
  createdAt: "2026-11-27T10:01:00.000Z",
};

let audioAccess: string[] = [];
let shown: Array<{ readonly title: string; readonly options: NotificationOptions }> = [];
let stored = new Map<string, string>();
let fakeWindow: Record<string, unknown> = {};
const originals = new Map<string, PropertyDescriptor | undefined>();

const setGlobal = (name: string, descriptor: PropertyDescriptor) => {
  if (!originals.has(name)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  }
  Object.defineProperty(globalThis, name, { configurable: true, ...descriptor });
};

beforeEach(() => {
  audioAccess = [];
  shown = [];
  stored = new Map();
  fakeWindow = { dispatchEvent: () => true };
  for (const name of AUDIO_APIS) {
    const trap = {
      configurable: true,
      get: () => {
        audioAccess.push(name);
        return undefined;
      },
    };
    Object.defineProperty(fakeWindow, name, trap);
    setGlobal(name, trap);
  }
  class FakeNotification {
    static readonly permission = "granted";
    constructor(title: string, options: NotificationOptions) {
      shown.push({ title, options });
    }
  }
  setGlobal("window", { value: fakeWindow });
  setGlobal("Notification", { value: FakeNotification });
  setGlobal("localStorage", {
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => {
        stored.set(key, value);
      },
    },
  });
});

afterEach(() => {
  for (const [name, descriptor] of originals) {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, descriptor);
  }
  originals.clear();
});

const notify = (...batches: ReadonlyArray<ReadonlyArray<ServerPushEvent>>) => {
  const tracker = createTurnNotificationTracker();
  for (const events of batches) {
    tracker.handleEvents(events, {
      activeThreadId: null,
      threads: THREADS,
      isWindowFocused: () => false,
    });
  }
};

describe("turn notifications make no sound", () => {
  it.each([
    { status: "completed" as const, title: "Captain finished" },
    { status: "failed" as const, title: "Captain failed" },
  ])("shows a silent OS notification when a turn has $status", ({ status, title }) => {
    notify([turnEvent("captain", "running")], [turnEvent("captain", status)]);

    expect(shown.map((n) => [n.title, n.options.silent])).toEqual([[title, true]]);
    expect(audioAccess).toEqual([]);
  });

  it("shows a silent OS notification when a turn needs input", () => {
    notify([{ kind: "approval.updated", approval }]);

    expect(shown.map((n) => [n.title, n.options.silent])).toEqual([["SCUT-1 needs input", true]]);
    expect(audioAccess).toEqual([]);
  });

  it("notifies visually for a settled worker and the captain's wake-up turn", () => {
    notify(
      [turnEvent("worker", "running", { origin: "agent" })],
      [turnEvent("worker", "completed", { origin: "agent" })],
      [turnEvent("captain", "running", { origin: "system" })],
      [turnEvent("captain", "completed", { origin: "system" })],
    );

    expect(shown.map((n) => [n.title, n.options.silent])).toEqual([
      ["SCUT-1 finished", true],
      ["Captain finished", true],
    ]);
    expect(audioAccess).toEqual([]);
  });

  it("keeps the notification silent inside the desktop app", () => {
    const bridged: string[] = [];
    fakeWindow["scuttleDesktop"] = {
      showNotification: async (input: { readonly title: string }) => {
        bridged.push(input.title);
      },
    };

    notify([turnEvent("captain", "running")], [turnEvent("captain", "completed")]);

    expect(bridged).toEqual([]);
    expect(shown.map((n) => [n.title, n.options.silent])).toEqual([["Captain finished", true]]);
    expect(audioAccess).toEqual([]);
  });

  it("stays quiet when desktop notifications are off", () => {
    writePreference("notifyOnTurnComplete", false);

    notify([turnEvent("captain", "running")], [turnEvent("captain", "completed")]);

    expect(shown).toEqual([]);
    expect(audioAccess).toEqual([]);
  });
});

describe("preferences saved with the removed completion sound key", () => {
  it("still load the other settings and drop the old key on the next write", () => {
    stored.set(
      PREFERENCES_KEY,
      JSON.stringify({ soundOnTurnComplete: true, notifyOnlyWhenUnfocused: false }),
    );

    expect(readPreferences().notifyOnlyWhenUnfocused).toBe(false);
    expect(readPreferences()).not.toHaveProperty("soundOnTurnComplete");

    writePreference("notifyOnTurnComplete", false);

    expect(JSON.parse(stored.get(PREFERENCES_KEY) ?? "{}")).not.toHaveProperty(
      "soundOnTurnComplete",
    );
  });
});
