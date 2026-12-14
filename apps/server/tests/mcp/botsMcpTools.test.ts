import { beforeAll, describe, expect, it } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { botsMcpPaths, readBotsMcpToken } from "../../src/mcp/botsMcpAuth.ts";
import { startBotsMcp } from "../../src/mcp/botsMcpStartup.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { makeBotMessaging } from "../../src/services/botMessaging.ts";
import { callBotsTool } from "../support/botsMcpClient.ts";
import { useSharedApp } from "../support/sharedApp.ts";
import { waitUntil } from "../support/wait.ts";

const prompts: string[] = [];
let held = Promise.withResolvers<() => void>();

/** Resolves with the release function once a HOLD turn reaches the provider. */
const nextHeldTurn = async () => {
  const release = await held.promise;
  held = Promise.withResolvers();
  return release;
};

const latestMessage = (prompt: string) =>
  [...prompt.matchAll(/\[Message from [^\]]+\]:\n(.+)$/gm)].at(-1)?.[1] ?? "nothing";

const claudeTurn = async (input: HarnessTurnInput) => {
  prompts.push(input.prompt);
  const message = latestMessage(input.prompt);
  if (message.includes("HOLD")) {
    await new Promise<void>((resolve) => held.resolve(resolve));
  }
  return {
    finalText: `Scuttlehead reply to ${message}`,
    usage: { inputTokens: 1, outputTokens: 1 },
  };
};

describe("Scuttleheads MCP tools", () => {
  const { run, root, newProjectAgent } = useSharedApp("scuttle-bots-mcp-", { claudeTurn });
  let call: (name: string, args?: Record<string, unknown>) => ReturnType<typeof callBotsTool>;
  let harbor: Agent;
  let quill: Agent;

  const quillSummary = async () =>
    JSON.stringify((await call("scuttle_head_read", { bot: quill.id })).data.bot);

  beforeAll(async () => {
    const bots = await run(makeBotMessaging);
    const { handler } = startBotsMcp({ dataDir: root(), bots, warn: () => {} });
    const token = readBotsMcpToken(botsMcpPaths(root()).tokenPath)!;
    call = (name, args = {}) => callBotsTool(handler, token, name, args);
    [harbor, quill] = await run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const { project, agent } = yield* newProjectAgent("bots");
        const renamed = yield* agents.update(agent.id, { name: "Harbor", purpose: "Ships PRs" });
        const second = yield* agents.create({ projectId: project.id, name: "Quill" });
        return [renamed, second] as const;
      }),
    );
  });

  it("lists every Scuttlehead with its status and primary thread", async () => {
    const { isError, data } = await call("scuttle_heads_list");
    expect(isError).toBe(false);
    expect(data.bots).toContainEqual(
      expect.objectContaining({
        id: harbor.id,
        name: "Harbor",
        description: "Ships PRs",
        status: "idle",
        primaryThreadId: harbor.primaryThreadId,
        queuedMessages: 0,
      }),
    );
  });

  it("sends a message by name in any case, waits, and returns the Scuttlehead's reply", async () => {
    const { isError, data } = await call("scuttle_head_message", {
      bot: "hArBoR",
      message: "what changed?",
      from: "T3 Code",
      wait: true,
      timeoutSeconds: 30,
    });
    expect(isError).toBe(false);
    expect(data).toMatchObject({
      delivered: true,
      delivery: "started",
      status: "completed",
      reply: "Scuttlehead reply to what changed?",
      bot: { id: harbor.id, name: "Harbor" },
    });
    expect(prompts.at(-1)).toContain("[Message from T3 Code via the Scuttle MCP server]:");
  });

  it("reads a Scuttlehead's latest messages, tagged as coming from an outside app", async () => {
    const { isError, data } = await call("scuttle_head_read", { bot: harbor.id, messages: 1 });
    expect(isError).toBe(false);
    expect(data.bot).toMatchObject({ id: harbor.id, status: "idle" });
    expect(data.messages).toEqual([
      expect.objectContaining({
        from: "agent",
        status: "completed",
        message: "[Message from T3 Code via the Scuttle MCP server]:\nwhat changed?",
        reply: "Scuttlehead reply to what changed?",
      }),
    ]);
  });

  it("queues a message for a running Scuttlehead without interrupting it, then waits for its reply", async () => {
    const first = await call("scuttle_head_message", { bot: quill.id, message: "HOLD please" });
    expect(first.data).toMatchObject({ delivered: true, delivery: "started" });
    const release = await nextHeldTurn();

    const pending = call("scuttle_head_message", {
      bot: "Quill",
      message: "next one",
      wait: true,
      timeoutSeconds: 30,
    });
    await waitUntil(async () => (await quillSummary()).includes('"queuedMessages":1'));
    release();
    const { data } = await pending;

    expect(data).toMatchObject({
      delivery: "queued",
      status: "completed",
      reply: "Scuttlehead reply to next one",
    });

    const read = await call("scuttle_head_read", { bot: quill.id, messages: 2 });
    expect(read.data.messages).toEqual([
      expect.objectContaining({ status: "completed", reply: "Scuttlehead reply to HOLD please" }),
      expect.objectContaining({ status: "completed", reply: "Scuttlehead reply to next one" }),
    ]);
  });

  it("returns still_running when the Scuttlehead does not reply in time", async () => {
    const { data } = await call("scuttle_head_message", {
      bot: quill.id,
      message: "HOLD again",
      wait: true,
      timeoutSeconds: 1,
    });
    expect(data).toMatchObject({ delivery: "started", status: "still_running" });
    expect(data.turnId).toEqual(expect.any(String));
    (await nextHeldTurn())();
  });

  it("names the valid Scuttleheads when the target matches none", async () => {
    for (const tool of ["scuttle_head_read", "scuttle_head_message"]) {
      const { isError, data } = await call(tool, { bot: "Nobody", message: "hi" });
      expect(isError).toBe(true);
      expect(String(data.error)).toContain('No Scuttlehead matches "Nobody"');
      expect(String(data.error)).toContain("Harbor");
      expect(String(data.error)).toContain("Quill");
    }
  });

  it("asks for the id when several Scuttleheads share a name", async () => {
    const twin = await run(
      Effect.flatMap(AgentService.AgentService, (agents) =>
        agents.create({ projectId: harbor.projectId, name: "HARBOR" }),
      ),
    );
    const { isError, data } = await call("scuttle_head_message", { bot: "harbor", message: "hi" });
    expect(isError).toBe(true);
    expect(String(data.error)).toContain("Pass the id instead");
    expect(String(data.error)).toContain(twin.id);
  });

  it("rejects an empty or oversized message and a timeout past the cap", async () => {
    const cases = [
      { bot: quill.id, message: "   " },
      { bot: quill.id, message: "x".repeat(16_001) },
      { bot: quill.id, message: "hi", wait: true, timeoutSeconds: 601 },
    ];
    for (const args of cases) {
      const { isError, data } = await call("scuttle_head_message", args);
      expect(isError).toBe(true);
      expect(String(data.error)).toContain("Invalid scuttle_head_message arguments");
    }
  });
});
