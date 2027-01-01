import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { dirname } from "node:path";
import { Agent, REMOTE_AGENT_CREATE_FEATURE } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { startScuttleServer } from "../../src/server.ts";
import { makeRemoteAgentCreator } from "../../src/services/agent/agentRemoteCreate.ts";
import { RemoteTransportError } from "../../src/services/environment/remote/EnvironmentTransport.ts";
import { remoteAgentHarness as setup } from "./remoteAgentCreateHarness.ts";
import { aId, bId, serverConfig } from "./twoServerHarness.ts";

describe("retrying remote agent creation", () => {
  it("returns the first agent when a REST create is retried after a lost reply", async () => {
    await using t = await setup();
    const before = t.count("agents");
    const input = { name: "Retry editor", requestId: "draft-1" };
    t.loseReply(() => new Response(null, { status: 504 }));
    const lost = await t.createOverRest(input);
    expect(lost.status).toBe(422);
    expect(JSON.stringify(lost.body)).toContain("not confirmed");
    expect(t.count("agents").b).toBe(before.b + 1);

    t.harness.relay.intercept(() => undefined);
    const retried = await t.createOverRest(input);
    expect(retried.status, JSON.stringify(retried.body)).toBe(201);
    expect(t.count("agents")).toEqual({ a: before.a, b: before.b + 1 });

    const other = await t.createOverRest({ ...input, requestId: "draft-2" });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    const decode = Schema.decodeUnknownSync(Agent);
    expect(decode(other.body).id).not.toBe(decode(retried.body).id);
    expect(t.count("agents")).toEqual({ a: before.a, b: before.b + 2 });
  }, 20_000);

  it("records the created agent before onboarding and keeps it when the target restarts", async () => {
    await using t = await setup();
    const { b, bPath, relay } = t.harness;
    const before = t.count("agents");
    {
      using remote = new Database(bPath);
      remote.run("CREATE TABLE onboarding_probe (recorded INTEGER)");
      remote.run(`CREATE TRIGGER onboarding_probe AFTER INSERT ON turns BEGIN
        INSERT INTO onboarding_probe SELECT COUNT(*) FROM mcp_client_requests; END`);
    }
    const input = { name: "Restart editor", requestId: "draft-1", startOnboarding: true };
    t.loseReply(() => new Response(null, { status: 502 }));
    expect((await t.createOverRest(input)).status).toBe(422);
    relay.intercept(() => undefined);
    {
      using remote = new Database(bPath, { readonly: true });
      expect(remote.query("SELECT recorded FROM onboarding_probe").all()).toEqual([
        { recorded: 1 },
      ]);
    }

    await b.stop();
    const restarted = await startScuttleServer({
      ...serverConfig(dirname(bPath), relay.url),
      port: Number(new URL(b.url).port),
      // The harness tunnel outlives the restart and keeps the first token.
      authToken: b.authToken,
    });
    try {
      const retried = await t.createOverRest(input);
      expect(retried.status, JSON.stringify(retried.body)).toBe(201);
      expect(t.count("agents")).toEqual({ a: before.a, b: before.b + 1 });
    } finally {
      await restarted.stop();
    }
  }, 30_000);

  it("says a create is not confirmed unless the target definitely refused it", async () => {
    await using t = await setup();
    const dropped = () =>
      new Response(new ReadableStream({ pull: (controller) => controller.error() }));
    const unclear: ReadonlyArray<readonly [string, () => Response]> = [
      ["dropped connection", dropped],
      ["502", () => new Response(null, { status: 502 })],
      ["503", () => new Response(null, { status: 503 })],
      ["500", () => new Response(null, { status: 500 })],
      ["408", () => new Response(null, { status: 408 })],
      ["409", () => new Response(null, { status: 409 })],
      ["413", () => new Response(null, { status: 413 })],
      ["unreadable reply", () => new Response("<html>")],
      ["unreadable agent", () => Response.json({ kind: "ok", result: { id: 1 } })],
    ];
    for (const [name, reply] of unclear) {
      const before = t.count("agents").b;
      t.loseReply(reply);
      const { status, body } = await t.createOverRest({ name });
      expect(status, name).toBe(422);
      expect(JSON.stringify(body), name).toContain(
        "Creating the agent on env_b was not confirmed. Check its agents before trying again.",
      );
      expect(t.count("agents").b, name).toBe(before + 1);
    }

    const before = t.count("agents");
    t.harness.relay.intercept((call, phase) =>
      phase === "request" && call === "POST /api/threads/orchestrate"
        ? Response.json({ error: "Not allowed here." }, { status: 403 })
        : undefined,
    );
    const refused = await t.createOverRest({ name: "Refused" });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain("Could not create the agent on env_b");
    expect(JSON.stringify(refused.body)).toContain("Not allowed here.");
    expect(t.count("agents")).toEqual(before);
  }, 30_000);

  it("does not trust a refusal that follows an unanswered attempt", async () => {
    const createWith = async (retried: boolean) => {
      const error = new RemoteTransportError({
        reason: "rejected",
        detail: "Too many requests.",
        status: 429,
        retried,
      });
      const creator = makeRemoteAgentCreator({
        db: new Database(":memory:"),
        resolveEnvironment: () => Effect.succeed(null),
        client: {
          self: () => Effect.succeed({ id: aId, name: "A" }),
          getCapabilities: () =>
            Effect.succeed({
              protocolVersion: 1,
              serverVersion: "0.11.3",
              environment: { id: bId, name: "B" },
              features: [REMOTE_AGENT_CREATE_FEATURE],
              roles: [],
              roleModels: {},
              providers: [],
            }),
          orchestrate: () => Effect.fail(error),
        },
      });
      const request = { name: "Editor", project: { kind: "scratch" as const } };
      const failure = await Effect.runPromise(
        creator.createAsUser({ id: bId, name: "B" }, request).pipe(Effect.flip),
      );
      return failure.detail;
    };

    expect(await createWith(false)).toBe("Could not create the agent on B: Too many requests.");
    expect(await createWith(true)).toContain("was not confirmed");
  });
});
