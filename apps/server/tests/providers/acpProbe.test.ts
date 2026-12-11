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

  const probeRegistryAgent = (
    dir: string,
    results: Readonly<Record<string, unknown>>,
    errors?: Parameters<typeof writeFakeAcpAgent>[2],
  ) => {
    const agent = writeFakeAcpAgent(dir, results, errors);
    return Effect.runPromise(
      createAcpAdapter("acp-registry").probe(
        fakeProviderConfig("acp-muse-code", "acp-registry", agent.binaryPath, "muse-code"),
        { dataDir: dir },
      ),
    );
  };

  it("lists the models a registry agent advertises in session/new", async () => {
    const snapshot = await probeRegistryAgent(temp.make("scuttle-acp-registry-models-"), {
      initialize: { protocolVersion: 1 },
      "session/new": {
        sessionId: "s-1",
        configOptions: [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: "muse-ember-1.1",
            options: [
              { value: "muse-wonder-1.0", name: "muse-wonder-1.0" },
              { value: "muse-ember-1.1", name: "muse-ember-1.1" },
            ],
          },
        ],
      },
    });

    expect(snapshot.status).toBe("ready");
    expect(snapshot.models.map((model) => [model.slug, model.isDefault ?? false])).toEqual([
      ["muse-wonder-1.0", false],
      ["muse-ember-1.1", true],
    ]);
  });

  it("reports an agent unauthenticated when session/new returns ACP auth_required (-32000)", async () => {
    const snapshot = await probeRegistryAgent(
      temp.make("scuttle-acp-registry-auth-code-"),
      { initialize: { protocolVersion: 1 } },
      { "session/new": { code: -32000, message: "Finish setup before opening a session" } },
    );

    expect(snapshot.status).toBe("unauthenticated");
    expect(snapshot.message).toBe("Finish setup before opening a session");
  });

  it("reports an agent unauthenticated when session/new says to log in or add an API key", async () => {
    for (const message of [
      "log in to Muse before opening a session",
      "Missing API key for mistral provider.",
    ]) {
      const snapshot = await probeRegistryAgent(
        temp.make("scuttle-acp-registry-auth-msg-"),
        { initialize: { protocolVersion: 1 } },
        { "session/new": { code: -32603, message } },
      );

      expect(snapshot).toMatchObject({ status: "unauthenticated", message });
    }
  });

  it("stays ready on the fallback model when session/new fails for another reason", async () => {
    const snapshot = await probeRegistryAgent(
      temp.make("scuttle-acp-registry-other-"),
      { initialize: { protocolVersion: 1 } },
      { "session/new": { code: -32603, message: "Workspace index is busy" } },
    );

    expect(snapshot.status).toBe("ready");
    expect(snapshot.models.map((model) => model.slug)).toEqual(["default"]);
  });
});
