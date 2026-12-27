import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  EnvironmentHandoff,
  EnvironmentId,
  type HealthStatus,
  LinkedEnvironment,
  RemoteWorkerRef,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentBadge } from "../../../src/components/environment/EnvironmentBadge.tsx";
import { moveNotes } from "../../../src/components/environment/MoveNotes.tsx";
import { MovedRows } from "../../../src/components/environment/MoveRow.tsx";
import { deriveLocalMachine } from "../../../src/lib/localMachine.ts";
import { WorkerMachine } from "../../../src/components/thread/crew/WorkerMachine.tsx";
import { setLocalHealth } from "../../../src/lib/useLocalMachine.ts";
import {
  EnvironmentTargetList,
  LOCAL_TARGET,
  moveDestinations,
  onlyReachable,
} from "../../../src/components/environment/EnvironmentTargetList.tsx";

const HEALTH: HealthStatus = {
  status: "ok",
  service: "scuttle-server",
  version: "1.0.0",
  uptimeMs: 1,
  databaseReady: true,
  timestamp: "2026-12-07T00:00:00Z",
};

beforeAll(() => GlobalRegistrator.register());

afterAll(() => GlobalRegistrator.unregister());

const WORKSTATION = Schema.decodeUnknownSync(LinkedEnvironment)({
  id: "env-ws",
  name: "workstation",
  hostname: "ws.local",
  os: "linux",
  arch: "x64",
  scuttleVersion: "1.0.0",
  status: "online",
  localServer: "up",
  lastSeenAt: "2026-12-07T00:00:00Z",
  createdAt: "2026-12-01T00:00:00Z",
});

const HANDOFF = Schema.decodeUnknownSync(EnvironmentHandoff)({
  id: "h1",
  threadId: "t1",
  afterTurnId: "turn-1",
  from: null,
  to: { id: "env-ws", name: "workstation" },
  fromCwd: "/repo",
  toCwd: "/home/ada/repo",
  summary: "# Environment handoff\nFrom: This machine, /repo",
  createdAt: "2026-12-07T00:00:00Z",
});

describe("EnvironmentBadge", () => {
  test("names the linked machine a thread runs on", () => {
    const markup = renderToStaticMarkup(
      <EnvironmentBadge environment={{ id: WORKSTATION.id, name: WORKSTATION.name }} />,
    );

    expect(markup).toContain("Runs on workstation");
  });

  test("stays hidden for a thread on this machine", () => {
    expect(renderToStaticMarkup(<EnvironmentBadge environment={undefined} />)).toBe("");
  });
});

describe("WorkerMachine", () => {
  const remote = (sync: unknown) =>
    Schema.decodeUnknownSync(RemoteWorkerRef)({
      environment: { id: "env-ws", name: "workstation" },
      threadId: "t2",
      delegationId: "d1",
      sync,
    });
  const at = "2026-12-07T00:00:00Z";

  test("says a worker's machine is unreachable, not that the worker finished", () => {
    const stale = remote({
      kind: "stale",
      at,
      reason: "offline",
      message: "workstation isn't connected right now.",
    });

    expect(renderToStaticMarkup(<WorkerMachine remote={stale} />)).toContain("Unreachable");
  });

  test("names only the machine while it is connected", () => {
    const markup = renderToStaticMarkup(<WorkerMachine remote={remote({ kind: "live", at })} />);

    expect(markup).toContain("workstation");
    expect(markup).not.toContain("Unreachable");
  });
});

describe("MovedRows", () => {
  test("shows where the conversation moved and keeps the summary collapsed", () => {
    setLocalHealth({ ...HEALTH, hostname: "homeserver" });
    const markup = renderToStaticMarkup(<MovedRows handoffs={[HANDOFF]} />);

    expect(markup).toContain("Moved to workstation");
    expect(markup).toContain("From homeserver");
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("hidden");
  });

  test("renders nothing when a turn has no moves after it", () => {
    expect(renderToStaticMarkup(<MovedRows handoffs={undefined} />)).toBe("");
  });
});

const OFFLINE = Schema.decodeUnknownSync(LinkedEnvironment)({
  ...Schema.encodeSync(LinkedEnvironment)(WORKSTATION),
  id: "env-air",
  name: "macbook-pro",
  status: "offline",
  lastSeenAt: null,
});

const MACHINE = deriveLocalMachine({
  health: { ...HEALTH, hostname: "homeserver" },
  desktopServerHost: null,
  pageHostname: "homeserver",
  userAgent: "",
});

const destinationsFrom = (
  currentId: string | null,
  environments: ReadonlyArray<LinkedEnvironment>,
) => moveDestinations(MACHINE, true, environments, currentId);

const renderTargets = (
  destinations: ReturnType<typeof destinationsFrom>,
  value: typeof LOCAL_TARGET | null = null,
) =>
  renderToStaticMarkup(
    <EnvironmentTargetList
      value={value}
      onValueChange={() => undefined}
      destinations={destinations}
    />,
  );

describe("EnvironmentTargetList", () => {
  test("leaves out the machine the conversation runs on", () => {
    const here = destinationsFrom(null, [WORKSTATION]);
    const there = destinationsFrom(WORKSTATION.id, [WORKSTATION]);

    expect(here.map(({ name }) => name)).toEqual(["workstation"]);
    expect(there.map(({ key }) => key)).toEqual([LOCAL_TARGET]);
    expect(renderTargets(there, LOCAL_TARGET)).toContain('aria-checked="true"');
  });

  test("lists reachable machines first and won't let an offline one be picked", () => {
    const destinations = destinationsFrom(null, [OFFLINE, WORKSTATION]);
    const markup = renderTargets(destinations);

    expect(destinations.map(({ name }) => name)).toEqual(["workstation", "macbook-pro"]);
    expect(markup).toContain(">Offline<");
    expect(markup.match(/data-disabled/g)).toHaveLength(1);
  });

  test("adds how long ago an offline machine was seen", () => {
    const lastSeenAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const markup = renderTargets(destinationsFrom(null, [{ ...OFFLINE, lastSeenAt }]));

    expect(markup).toContain("Offline, seen 2h ago");
  });

  test("keeps an idle on-demand SSH host selectable and labels it", () => {
    const idleHost: LinkedEnvironment = {
      ...WORKSTATION,
      id: EnvironmentId.make("ssh_hatch"),
      name: "hatch-box",
      status: "idle",
    };
    const destinations = destinationsFrom(null, [OFFLINE, idleHost, WORKSTATION]);
    const markup = renderTargets(destinations);

    expect(destinations.map(({ name }) => name)).toEqual([
      "workstation",
      "hatch-box",
      "macbook-pro",
    ]);
    expect(markup).toContain("Connects when used");
    expect(markup.match(/data-disabled/g)).toHaveLength(1);
  });

  test("renders nothing when there is no other machine", () => {
    expect(renderTargets(destinationsFrom(null, []))).toBe("");
  });
});

describe("onlyReachable", () => {
  test("picks the one machine that can take the move", () => {
    expect(onlyReachable(destinationsFrom(null, [WORKSTATION, OFFLINE]))).toBe(WORKSTATION.id);
  });

  test("leaves the choice open with none or several", () => {
    expect(onlyReachable(destinationsFrom(null, [OFFLINE]))).toBeNull();
    expect(onlyReachable(destinationsFrom(OFFLINE.id, [WORKSTATION, OFFLINE]))).toBeNull();
  });
});

describe("moveNotes", () => {
  const ready = {
    kind: "ready",
    isRunning: false,
    activeWorkers: 0,
    uncommittedFiles: 0,
    unpushedCommits: 0,
    queuedWithAttachments: 0,
    webhooks: 0,
    watchedForges: [],
    triagesIssues: false,
  } as const;
  const texts = (
    preview: Parameters<typeof moveNotes>[0]["preview"],
    sourceName: string,
    syncedAt: string | null,
    signedOutForges: ReadonlyArray<"github" | "gitlab"> = [],
  ) =>
    moveNotes({
      preview,
      sourceName,
      syncedAt,
      destination: { name: "workstation", signedOutForges },
    }).map(({ text }) => text);

  test("says nothing when everything travels", () => {
    expect(texts(ready, "homeserver", null)).toEqual([]);
    expect(texts({ kind: "unknown" }, "homeserver", null)).toEqual([]);
  });

  test("says workers keep running and what stays behind", () => {
    const busy = { ...ready, activeWorkers: 2, uncommittedFiles: 3, unpushedCommits: 1 };

    expect(texts(busy, "homeserver", null)).toEqual([
      "2 workers keep running on homeserver and still report back.",
      "3 uncommitted files and 1 unpushed commit stay on homeserver.",
    ]);
  });

  test("says that attachments on queued messages stay behind", () => {
    expect(texts({ ...ready, queuedWithAttachments: 1 }, "homeserver", null)).toEqual([
      "Attachments on 1 queued message stay on homeserver.",
    ]);
  });

  test("says what schedules and pull request watches still need", () => {
    const duties = {
      ...ready,
      webhooks: 1,
      watchedForges: ["github"],
      triagesIssues: true,
    } as const;

    expect(texts(duties, "homeserver", null, ["github"])).toEqual([
      "Webhooks still arrive through homeserver, so keep it online.",
      "Pull request watches wait until you sign in to GitHub on workstation.",
      "Issue triage uses the issues and GitHub sync on workstation.",
    ]);
    expect(texts({ ...duties, webhooks: 0, triagesIssues: false }, "homeserver", null)).toEqual([]);
  });

  test("says an offline machine's newer work stays and its workers aren't finished", () => {
    const environment = { id: WORKSTATION.id, name: "workstation" };
    const [unreachable] = texts({ kind: "unreachable", environment }, "workstation", null);
    const [synced] = texts(ready, "workstation", "10:38 AM");

    expect(unreachable).toContain("workstation is offline. This continues from the last move.");
    expect(synced).toContain("This continues from 10:38 AM.");
    expect(synced).toContain("running workers report back once it’s online");
  });
});
