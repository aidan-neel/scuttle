import { describe, expect, test } from "bun:test";
import {
  hostCountsLabel,
  unpairDescription,
} from "../../../src/components/settings/cloudFormat.ts";

describe("cloudFormat host helpers", () => {
  test("formats host counts with singular and plural labels", () => {
    expect(hostCountsLabel({ agents: 0, threads: 0 })).toBe("0 agents · 0 threads");
    expect(hostCountsLabel({ agents: 1, threads: 1 })).toBe("1 agent · 1 thread");
    expect(hostCountsLabel({ agents: 2, threads: 3 })).toBe("2 agents · 3 threads");
  });

  test("states exact agent and thread counts in the unpair copy", () => {
    expect(unpairDescription("build-box", { agents: 1, threads: 3 })).toBe(
      "build-box hosts 1 agent and 3 threads. Unpairing revokes its token; your synced agents and threads stay in your account and can be moved to another machine. Run scuttle pair on it again to reconnect.",
    );
    expect(unpairDescription("build-box", { agents: 0, threads: 0 })).toContain(
      "build-box hosts 0 agents and 0 threads.",
    );
  });
});
