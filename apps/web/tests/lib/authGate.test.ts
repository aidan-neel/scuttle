import { describe, expect, test } from "bun:test";
import { CloudStatus } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  type AuthGateChoice,
  choiceToRemember,
  type GateView,
  resolveGateView,
} from "../../src/lib/authGate.ts";
import type { CloudAccountLoad } from "../../src/lib/cloudAccount.ts";

const decodeStatus = Schema.decodeUnknownSync(CloudStatus);

const SIGNED_OUT = decodeStatus({
  cloudUrl: "https://api.usescuttle.com",
  account: { kind: "signed-out" },
  sync: { enabled: true, version: null, lastSyncedAt: null },
  telemetry: { enabled: true, blockedBy: null },
});

const SIGNED_IN = decodeStatus({
  ...SIGNED_OUT,
  account: {
    kind: "signed-in",
    signedInAt: "2026-12-06T10:00:00Z",
    user: {
      id: "u_1",
      login: "octocat",
      name: null,
      avatarUrl: null,
      createdAt: "2026-12-01T00:00:00Z",
    },
  },
});

type LoadName = "loading" | "failed" | "signed-out" | "signed-in";

const LOADS: Record<LoadName, CloudAccountLoad> = {
  loading: { kind: "loading" },
  failed: { kind: "failed", message: "Server offline" },
  "signed-out": { kind: "ready", status: SIGNED_OUT },
  "signed-in": { kind: "ready", status: SIGNED_IN },
};

describe("resolveGateView", () => {
  test.each<[AuthGateChoice | null, LoadName, boolean, GateView]>([
    ["guest", "loading", false, "app"],
    ["guest", "signed-out", false, "app"],
    ["account", "signed-out", false, "app"],
    ["account", "failed", false, "app"],
    [null, "loading", false, "wait"],
    [null, "loading", true, "app"],
    [null, "failed", false, "app"],
    [null, "signed-in", false, "app"],
    [null, "signed-out", false, "gate"],
    [null, "signed-out", true, "gate"],
  ])("stored %p with %s status (patience spent: %p) shows %s", (choice, load, spent, view) => {
    expect(resolveGateView({ choice, load: LOADS[load], patienceSpent: spent })).toBe(view);
  });
});

describe("choiceToRemember", () => {
  test("remembers an account when a first launch finds the user signed in", () => {
    expect(choiceToRemember(null, LOADS["signed-in"])).toBe("account");
  });

  test("keeps an existing choice and remembers nothing while signed out or loading", () => {
    expect(choiceToRemember("guest", LOADS["signed-in"])).toBeNull();
    expect(choiceToRemember(null, LOADS["signed-out"])).toBeNull();
    expect(choiceToRemember(null, LOADS.loading)).toBeNull();
  });
});
