import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import { ALL_EFFORT_LEVELS } from "../../src/providers/catalog.ts";
import {
  getAuthRuntimeSpec,
  parseMuseAccountHint,
} from "../../src/providers/providerAuthCatalog.ts";
import { writeFakeAcpAgent } from "../support/fakeAcpAgent.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import { makeHarnessInput } from "../support/harnessInput.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const museResults = {
  initialize: { protocolVersion: 1, agentCapabilities: {} },
  "session/new": {
    sessionId: "m-1",
    configOptions: [
      {
        id: "model",
        category: "model",
        type: "select",
        currentValue: "muse-ember-1.1",
        options: [
          { value: "muse-ember-1.1", name: "Muse Ember 1.1" },
          { value: "muse-spark-1.3", name: "Muse Spark 1.3" },
        ],
      },
    ],
  },
  "session/set_config_option": {},
  "session/prompt": { stopReason: "end_turn" },
};

const probeMuse = (dir: string, binaryPath: string) =>
  Effect.runPromise(
    createAcpAdapter("muse").probe(fakeProviderConfig("muse", "muse", binaryPath), {
      dataDir: dir,
    }),
  );

describe("Muse Code provider", () => {
  it("lists the agent's models with every effort level, defaulting to high", async () => {
    const dir = temp.make("scuttle-muse-probe-");
    const agent = writeFakeAcpAgent(dir, museResults);

    const snapshot = await probeMuse(dir, agent.binaryPath);

    expect(snapshot.status).toBe("ready");
    expect(
      snapshot.models.map(({ slug, efforts, defaultEffort }) => ({ slug, efforts, defaultEffort })),
    ).toEqual([
      {
        slug: "muse-ember-1.1",
        efforts: ["low", "medium", "high", "xhigh", "max"],
        defaultEffort: "high",
      },
      {
        slug: "muse-spark-1.3",
        efforts: ["low", "medium", "high", "xhigh", "max"],
        defaultEffort: "high",
      },
    ]);
    expect(agent.launches().at(-1)).toEqual(["acp"]);
  });

  it("reports signed out when Muse refuses to open a session", async () => {
    const dir = temp.make("scuttle-muse-signed-out-");
    const agent = writeFakeAcpAgent(dir, museResults, {
      "session/new": { code: -32000, message: "log in to Muse before opening a session" },
    });

    const snapshot = await probeMuse(dir, agent.binaryPath);

    expect(snapshot.status).toBe("unauthenticated");
    expect(snapshot.message).toContain("log in to Muse");
  });

  it("launches each turn with the chosen reasoning effort", async () => {
    const dir = temp.make("scuttle-muse-effort-");
    const agent = writeFakeAcpAgent(dir, museResults);
    const { input } = makeHarnessInput("full-access", {
      config: fakeProviderConfig("muse", "muse", agent.binaryPath),
      cwd: dir,
      dataDir: dir,
      model: "muse-spark-1.3",
      effort: "low",
    });

    await createAcpAdapter("muse").runTurn(input);

    expect(agent.launches().at(-1)).toEqual(["acp", "-c", 'reasoning_effort="low"']);
    expect(
      agent.calls().filter((call) => call.method === "session/set_config_option"),
    ).toContainEqual({
      method: "session/set_config_option",
      params: { sessionId: "m-1", configId: "model", value: "muse-spark-1.3" },
    });
  });

  it("passes every effort level as JSON with no other cmd.exe metacharacter", async () => {
    const dir = temp.make("scuttle-muse-efforts-");
    const agent = writeFakeAcpAgent(dir, museResults);

    for (const effort of ALL_EFFORT_LEVELS) {
      const { input } = makeHarnessInput("full-access", {
        config: fakeProviderConfig("muse", "muse", agent.binaryPath),
        cwd: dir,
        dataDir: dir,
        model: "muse-ember-1.1",
        effort,
      });
      await createAcpAdapter("muse").runTurn(input);

      const argv = agent.launches().at(-1) ?? [];
      expect(argv.slice(0, 2)).toEqual(["acp", "-c"]);
      const config = argv[2] ?? "";
      expect(config.startsWith("reasoning_effort=")).toBe(true);
      expect(JSON.parse(config.slice("reasoning_effort=".length))).toBe(effort);
      expect(config.replaceAll('"', "")).not.toMatch(/[&|<>^%()!\r\n]/);
    }
  });
});

describe("Muse Code account hint", () => {
  it("reads the plan tier from `muse usage --json`", () => {
    const output = JSON.stringify({
      allowance: { tier: "Muse Code High Usage", remaining: 3 },
      schemaVersion: 1,
    });

    expect(parseMuseAccountHint(output)).toBe("Muse Code High Usage");
    expect(getAuthRuntimeSpec("muse").accountHint?.args).toEqual(["usage", "--json"]);
  });

  it("returns no hint for output it cannot read", () => {
    expect(parseMuseAccountHint("not logged in: run `muse login` first")).toBeNull();
  });
});
