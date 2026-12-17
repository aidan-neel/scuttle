import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EnvironmentHandoff, type HealthStatus, LinkedEnvironment } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentBadge } from "../../../src/components/environment/EnvironmentBadge.tsx";
import { EnvironmentHandoffList } from "../../../src/components/environment/EnvironmentHandoffCard.tsx";
import { setLocalHealth } from "../../../src/lib/useLocalMachine.ts";
import {
  EnvironmentTargetList,
  LOCAL_TARGET,
  offlineLabel,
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

describe("EnvironmentHandoffList", () => {
  test("shows where the conversation moved and keeps the summary collapsed", () => {
    setLocalHealth({ ...HEALTH, hostname: "homeserver" });
    const markup = renderToStaticMarkup(<EnvironmentHandoffList handoffs={[HANDOFF]} />);

    expect(markup).toContain("Moved to workstation");
    expect(markup).toContain("From homeserver");
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("hidden");
  });

  test("renders nothing when a turn has no moves after it", () => {
    expect(renderToStaticMarkup(<EnvironmentHandoffList handoffs={undefined} />)).toBe("");
  });
});

describe("EnvironmentTargetList", () => {
  const OFFLINE = Schema.decodeUnknownSync(LinkedEnvironment)({
    ...Schema.encodeSync(LinkedEnvironment)(WORKSTATION),
    id: "env-air",
    name: "macbook-pro",
    status: "offline",
    lastSeenAt: null,
  });

  test("leaves the machine the conversation runs on out of the destinations", () => {
    const markup = renderToStaticMarkup(
      <EnvironmentTargetList
        value={null}
        onValueChange={() => undefined}
        currentId={null}
        environments={[WORKSTATION]}
      />,
    );

    expect(markup.match(/role="radio"/g)).toHaveLength(1);
    expect(markup).toContain("workstation");
    expect(markup).toContain("Linux · x64 · ws.local");
    expect(markup).toContain("Relay");
    expect(markup).not.toContain("Current");
    expect(markup).not.toContain("data-disabled");
  });

  test("offers only This machine once the thread runs on the one linked machine", () => {
    const markup = renderToStaticMarkup(
      <EnvironmentTargetList
        value={LOCAL_TARGET}
        onValueChange={() => undefined}
        currentId={WORKSTATION.id}
        environments={[WORKSTATION]}
      />,
    );

    expect(markup.match(/role="radio"/g)).toHaveLength(1);
    expect(markup).toContain('aria-checked="true"');
    expect(markup).toContain("Ready");
    expect(markup).not.toContain("workstation");
  });

  test("labels an offline machine that was never seen as plain Offline", () => {
    const markup = renderToStaticMarkup(
      <EnvironmentTargetList
        value={null}
        onValueChange={() => undefined}
        currentId={null}
        environments={[OFFLINE]}
      />,
    );

    expect(markup).toContain("macbook-pro");
    expect(markup).toContain(">Offline<");
    expect(markup).toContain("data-disabled");
  });

  test("renders nothing when there is no other machine to move to", () => {
    const markup = renderToStaticMarkup(
      <EnvironmentTargetList
        value={null}
        onValueChange={() => undefined}
        currentId={null}
        environments={[]}
      />,
    );

    expect(markup).toBe("");
  });
});

describe("offlineLabel", () => {
  test("adds how long ago the machine was last seen", () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

    expect(offlineLabel(twoHoursAgo)).toBe("Offline · 2h ago");
    expect(offlineLabel(null)).toBe("Offline");
  });
});
