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
  test("disables the machine the conversation already runs on", () => {
    const markup = renderToStaticMarkup(
      <EnvironmentTargetList
        value={null}
        onValueChange={() => undefined}
        currentId={null}
        environments={[WORKSTATION]}
      />,
    );

    expect(markup).toContain("Current");
    expect(markup).toContain("workstation");
    expect(markup).toContain("Linux · x64 · ws.local");
    expect(markup.match(/data-disabled/g)?.length ?? 0).toBeGreaterThan(0);
  });

  test("marks This machine as a target once the thread runs elsewhere", () => {
    const markup = renderToStaticMarkup(
      <EnvironmentTargetList
        value={LOCAL_TARGET}
        onValueChange={() => undefined}
        currentId={WORKSTATION.id}
        environments={[WORKSTATION]}
      />,
    );

    const [local = "", remote = ""] = markup.split('value="local"');
    expect(local).toContain('aria-checked="true"');
    expect(local).not.toContain("data-disabled");
    expect(remote).toContain("Current");
  });
});
