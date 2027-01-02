import { it, expect, spyOn } from "bun:test";
import { Agent } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeRestartHost } from "../support/restartHost.ts";
import { until } from "../support/crewHarness.ts";

it("delivers the retried answer over MCP after a live HTTP steer", async () => {
  const host = makeRestartHost();
  try {
    await host.start();
    const target = await host.captain();
    const source = Schema.decodeUnknownSync(Agent)(
      await host.request("/api/agents", "POST", { kind: "orchestrator", name: "Sender" }),
    );
    const calls: string[] = [];
    const response = Promise.withResolvers<unknown>();
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      input.emit({ kind: "session", providerSessionId: "session-" + input.mcpServer?.threadId });
      if (input.mcpServer?.threadId === source.primaryThreadId) {
        const { url, authorizationHeader } = input.mcpServer;
        if (new URL(url).port === "4310") throw Error("Expected an isolated server");
        const reply = await fetch(url, {
          method: "POST",
          headers: { authorization: authorizationHeader, "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "scuttle_agent_message",
              arguments: {
                agent: target.id,
                message: "private question",
                wait: true,
                timeoutSeconds: 5,
              },
            },
          }),
        });
        response.resolve(await reply.json());
        return { finalText: "sent" };
      }
      const hold = () =>
        new Promise<void>((resolve) =>
          input.signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      if (input.prompt.includes("Resume the interrupted work below")) {
        calls.push("resume");
        return { finalText: "finished" };
      }
      if (input.prompt.includes("Answer only the sending agent")) {
        if (!calls.includes("partial")) {
          calls.push("partial");
          input.emit({ kind: "assistant.delta", text: "partial answer" });
          await hold();
          return { interrupted: true };
        }
        calls.push("answer");
        return { finalText: "real answer" };
      }
      if (input.prompt.includes("user priority")) {
        calls.push("user");
        return { finalText: "user answer" };
      }
      calls.push("original");
      await hold();
      return { interrupted: true };
    });
    const send = (agent: Agent, prompt: string) =>
      host.request("/api/threads/" + agent.primaryThreadId + "/turns", "POST", {
        prompt,
        mode: "steer",
      });
    await send(target, "original task");
    await until(async () => calls.includes("original"));
    await send(source, "ask target");
    await until(async () => calls.includes("partial"));
    await send(target, "user priority");
    expect(await response.promise).toMatchObject({
      result: {
        isError: false,
        structuredContent: { delivery: "steered", status: "completed", reply: "real answer" },
      },
    });
    await until(async () =>
      (await host.turns(target.primaryThreadId)).some(
        (t) => t.continuation && t.status === "completed",
      ),
    );
    expect(calls).toEqual(["original", "partial", "user", "answer", "resume"]);
  } finally {
    await host.dispose();
  }
}, 15000);
