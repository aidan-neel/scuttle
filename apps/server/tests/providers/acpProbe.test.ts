import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import { writeFakeAcpAgent } from "../support/fakeAcpAgent.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const probeOpencode = (dir: string, binaryPath: string) =>
  Effect.runPromise(
    createAcpAdapter("opencode").probe(fakeProviderConfig("opencode", "opencode", binaryPath), {
      dataDir: dir,
    }),
  );

describe("ACP readiness probe", () => {
  it("deletes its probe session when the agent supports session/delete", async () => {
    const dir = temp.make("scuttle-acp-probe-");
    const agent = writeFakeAcpAgent(dir, {
      initialize: {
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { delete: {} } },
      },
      "session/new": { sessionId: "probe-session" },
      "session/delete": {},
    });

    const snapshot = await probeOpencode(dir, agent.binaryPath);

    expect(snapshot.status).toBe("ready");
    expect(agent.calls()).toContainEqual({
      method: "session/delete",
      params: { sessionId: "probe-session" },
    });
  });

  it("leaves the probe session alone when the agent does not advertise session/delete", async () => {
    const dir = temp.make("scuttle-acp-probe-nodelete-");
    const agent = writeFakeAcpAgent(dir, {
      initialize: { protocolVersion: 1, agentCapabilities: {} },
      "session/new": { sessionId: "probe-session" },
    });

    const snapshot = await probeOpencode(dir, agent.binaryPath);

    expect(snapshot.status).toBe("ready");
    expect(agent.calls().map((call) => call.method)).toEqual(["initialize", "session/new"]);
  });
});
