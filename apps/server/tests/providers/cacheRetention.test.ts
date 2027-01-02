import { expect, test, describe, spyOn } from "bun:test";
import { McpServerId } from "@scuttle/shared/ids";
import type { ExternalMcpServer } from "@scuttle/contracts";
import { buildClaudeMcpConfigArg } from "../../src/providers/claudeMcpAndSteer.ts";
import { buildClaudeTurnEnv } from "../../src/providers/claudeEnv.ts";
import { buildAcpMcpServers } from "../../src/providers/acpMcp.ts";
import { codexAdapter } from "../../src/providers/codexAdapter.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { fakeProviderConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { makeQueueHarness, runUntilStopped } from "../support/queueHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

describe("retaining provider sessions", () => {
  const temp = useTempDirs();
  test("orders MCP servers, headers and environment without changing argument order", () => {
    const server = (name: string, vars: Record<string, string>): ExternalMcpServer => ({
      name,
      id: McpServerId.make(name),
      transport: name === "http" ? "http" : "stdio",
      scope: "global",
      enabled: true,
      command: "run",
      args: ["z", "a"],
      url: "https://example.com",
      env: vars,
      headers: vars,
      createdAt: "now",
      updatedAt: "now",
    });
    const a = { a: "first", z: "last" };
    const b = { z: "last", a: "first" };
    const first = [server("local", a), server("http", a)];
    const second = [server("http", b), server("local", b)];
    const config = buildClaudeMcpConfigArg(undefined, first);
    expect(config).toBe(buildClaudeMcpConfigArg(undefined, second)!);
    expect(config).toContain('"args":["z","a"]');
    expect(buildAcpMcpServers({}, undefined, first)).toEqual(
      buildAcpMcpServers({}, undefined, second),
    );
  });
  test("requests one-hour caching for captains and preserves explicit choices", () => {
    const captain = { captain: true };
    expect(buildClaudeTurnEnv({}, undefined, {}, captain).ENABLE_PROMPT_CACHING_1H).toBe("1");
    expect(
      buildClaudeTurnEnv({ ENABLE_PROMPT_CACHING_1H: "0" }, undefined, {}, captain)
        .ENABLE_PROMPT_CACHING_1H,
    ).toBe("0");
    expect(
      buildClaudeTurnEnv({ CLAUDE_CODE_PROMPT_CACHE_TTL: "5m" }, undefined, {}, captain)
        .ENABLE_PROMPT_CACHING_1H,
    ).toBeUndefined();
    expect(buildClaudeTurnEnv({}, undefined).ENABLE_PROMPT_CACHING_1H).toBeUndefined();
  });
  test.each(["claude", "codex"] as const)(
    "sends a native steer to the active %s process",
    async (kind) => {
      const cwd = temp.make("scuttle-steering-");
      const binary = writeFakeScript(
        cwd,
        "steer",
        `
const rl=(await import("node:readline")).createInterface({input:process.stdin});
const send=msg=>console.log(JSON.stringify(msg));
let interrupted=false;
rl.on("line",line=>{
 const {id,method,params,type,request,message,uuid}=JSON.parse(line);
 if(type==="user"){
   send({type:"system",subtype:"init",session_id:"existing"});
   send({type:"user",isReplay:true,uuid,message});
   if(interrupted)send({type:"result",result:message.content,session_id:"existing",usage:{input_tokens:50,cache_read_input_tokens:100,output_tokens:5}});
 } else if(request?.subtype==="interrupt"){
   interrupted=true;
   send({type:"result",is_error:true,subtype:"error_during_execution",session_id:"existing"});
 } else if(method==="thread/start")send({id,result:{thread:{id:"existing"}}});
 else if(method==="turn/start"){send({method:"turn/started",params:{threadId:"existing",turn:{id:"active"}}});send({id,result:{turn:{id:"active"}}});setTimeout(()=>send({id:"q",method:"item/tool/requestUserInput",params:{questions:[]}}),10);}
 else if(id==="q")send({method:"item/agentMessage/delta",params:{itemId:"note",delta:"answered"}});
 else if(method==="turn/steer"){
   if(params.threadId!=="existing" || params.expectedTurnId!=="active")process.exit(1);
   send({id,result:{turnId:"active"}});
   send({method:"item/completed",params:{item:{id:"m",type:"agentMessage",text:params.input[0].text}}});
   send({method:"turn/completed",params:{turn:{status:"completed"}}});
 } else if(id!==undefined)send({id,result:{}});
});`,
      );
      const ready = Promise.withResolvers<(prompt: string) => Promise<boolean>>();
      const adapter = kind === "claude" ? claudeAdapter : codexAdapter;
      let registered = false;
      let receipts = 0;
      const answered = Promise.withResolvers<void>();
      const result = adapter.runTurn({
        config: fakeProviderConfig(kind, kind, binary),
        cwd,
        signal: new AbortController().signal,
        prompt: "start",
        model: "default",
        interactionMode: "default",
        runtimeMode: "auto",
        emit: (event) => {
          if (event.kind === "approval.requested") {
            event.resolve({ optionId: "Continue" });
            answered.resolve();
          }
        },
        onPromptReceived: () => {
          receipts++;
        },
        onSteerReady: (send) => {
          registered = !!send;
          if (send) ready.resolve(send);
        },
      });
      const send = await ready.promise;
      if (kind === "codex") await answered.promise;
      const retained = registered;
      expect(await send("change course")).toBe(true);
      expect(await result).toMatchObject({
        providerSessionId: "existing",
        finalText: "change course",
      });
      expect(retained).toBe(true);
      expect(receipts).toBe(1);
    },
  );
  test("preserves the terminal answer if Claude exits without acknowledging the steer", async () => {
    const cwd = temp.make("scuttle-steer-exit-");
    const binary = writeFakeScript(
      cwd,
      "final",
      `
const rl=(await import("node:readline")).createInterface({input:process.stdin});
const send=msg=>console.log(JSON.stringify(msg));
rl.on("line",line=>{
 const msg=JSON.parse(line);
 if(msg.type!=="user") return;
 if(msg.message.content==="start") return send({type:"system",subtype:"init",session_id:"existing"});
 send({type:"user",isReplay:true,uuid:"another-message",message:msg.message});
 send({type:"result",result:"original answer",session_id:"existing"});
 setTimeout(()=>process.exit(0),20);
});`,
    );
    const ready = Promise.withResolvers<(prompt: string) => Promise<boolean>>();
    const result = claudeAdapter.runTurn({
      config: fakeProviderConfig("claude", "claude", binary),
      cwd,
      signal: new AbortController().signal,
      prompt: "start",
      model: "default",
      interactionMode: "default",
      runtimeMode: "auto",
      emit: () => {},
      onSteerReady: (send) => {
        if (send) ready.resolve(send);
      },
    });
    const send = await ready.promise;
    expect(await send("too late")).toBe(false);
    expect(await result).toMatchObject({ finalText: "original answer" });
  });
  test("does not steer into a process running with superseded settings", async () => {
    const env = await makeQueueHarness();
    const ready = Promise.withResolvers<void>();
    const run = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      if (input.interactionMode === "plan") return { finalText: "planned" };
      input.onSteerReady?.(async () => true);
      ready.resolve();
      return runUntilStopped(input);
    });
    try {
      const first = await env.run(env.threads.sendTurn(env.thread.id, { prompt: "Original" }));
      await ready.promise;
      await env.run(env.threads.update(env.thread.id, { interactionMode: "plan" }));
      const next = await env.run(env.threads.sendTurn(env.thread.id, { prompt: "Plan first" }));
      expect(next.id).not.toBe(first.id);
      await waitUntil(() => env.status()?.kind === "idle");
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      run.mockRestore();
      await env.dispose();
    }
  });
  test("keeps a steer on the running turn, leaves queued messages alone and respects Stop", async () => {
    const env = await makeQueueHarness();
    const ready = Promise.withResolvers<void>();
    const received: string[] = [];
    const run = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      input.onSteerReady?.(async (text) => {
        received.push(text);
        return true;
      });
      ready.resolve();
      await new Promise<void>((resolve) =>
        input.signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      return { interrupted: true };
    });
    try {
      const first = await env.run(env.threads.sendTurn(env.thread.id, { prompt: "Original" }));
      await ready.promise;
      const queue = await env.run(
        env.threads.dispatchTurn(env.thread.id, { prompt: "Later", mode: "queue" }),
      );
      expect(queue.kind).toBe("queued");
      const result = await env.run(
        env.threads.dispatchTurn(env.thread.id, { prompt: "Now", mode: "steer" }),
      );
      expect(result).toMatchObject({
        kind: "steered",
        turn: {
          id: first.id,
          userMessage: "Original",
          steeringMessages: [{ prompt: "Now", origin: "user" }],
        },
      });
      expect(received).toEqual(["Now"]);
      expect(run).toHaveBeenCalledTimes(1);
      if (queue.kind === "queued")
        await env.run(env.threads.promoteQueuedTurn(env.thread.id, queue.queuedTurn.id));
      expect(received).toEqual(["Now", "Later"]);
      expect(await env.run(env.threads.listQueuedTurns(env.thread.id))).toEqual([]);
      await env.run(env.threads.interrupt(env.thread.id));
      await waitUntil(() => env.status()?.kind === "idle");
      expect((await env.turns())[0]).toMatchObject({
        id: first.id,
        status: "interrupted",
        userMessage: "Original",
        steeringMessages: [
          { prompt: "Now", origin: "user" },
          { prompt: "Later", origin: "user" },
        ],
      });
    } finally {
      run.mockRestore();
      await env.dispose();
    }
  });
});
