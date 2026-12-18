import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import { MAX_RESTART_RESUMES } from "../../src/services/agent/agentMaintenanceStore.ts";
import { RESUME_PROMPT } from "../../src/services/agent/agentWorkerResume.ts";
import { THREAD_RESUME_PROMPT } from "../../src/services/agent/threadRestartResume.ts";
import { until } from "../support/crewHarness.ts";
import { makeRestartHost, type RestartHost } from "../support/restartHost.ts";
import { runtimeLogLines } from "../support/runtimeLogLines.ts";

const QUIET_MS = 500;
const TASK = "Refactor the parser";

describe("restarting the server while a thread works", () => {
  let host: RestartHost;
  let captain: Agent;
  beforeEach(async () => {
    host = makeRestartHost();
    await host.start();
    captain = await host.captain();
  });
  afterEach(() => host.dispose());

  const thread = () => captain.primaryThreadId;
  const send = (prompt: string) =>
    host.request(`/api/threads/${thread()}/turns`, "POST", { prompt });
  const lastTurn = async () => (await host.turns(thread())).at(-1);
  const resumePrompts = () => host.prompts.filter((p) => p.includes(THREAD_RESUME_PROMPT));
  const startHungTask = async () => {
    host.hangPromptsWith(TASK);
    await send(TASK);
    await until(async () => (await lastTurn())?.status === "running");
  };

  it("picks the cut-off turn back up once the server is back", async () => {
    using info = spyOn(console, "info").mockImplementation(() => undefined);
    await startHungTask();
    host.hangPromptsWith(null);
    await host.restart();

    await until(async () => (await lastTurn())?.status === "completed");
    const turns = await host.turns(thread());
    expect(turns.at(-2)?.status).toBe("interrupted");
    expect(turns.at(-1)?.origin).toBe("system");
    expect(turns.at(-1)?.userMessage).toBe(THREAD_RESUME_PROMPT);
    expect(runtimeLogLines(info.mock.calls)).toContain(
      `[scuttle] event=thread.resumed threadId=${thread()} queued=false`,
    );
  });

  it("starts the message queued behind the cut-off turn instead of a resume prompt", async () => {
    await startHungTask();
    await send("Then update the docs");
    expect(host.sql("SELECT id FROM queued_turns WHERE thread_id = ?", thread())).toHaveLength(1);
    host.hangPromptsWith(null);
    await host.restart();

    await until(async () => {
      const last = await lastTurn();
      return last?.userMessage === "Then update the docs" && last.status === "completed";
    });
    expect(resumePrompts()).toHaveLength(0);
  });

  it("leaves a thread for the user once restarts keep cutting it off", async () => {
    await startHungTask();
    host.hangPromptsWith(THREAD_RESUME_PROMPT);
    for (let restart = 1; restart <= MAX_RESTART_RESUMES; restart += 1) {
      await host.restart();
      await until(() => resumePrompts().length === restart);
    }
    await host.restart();

    await Bun.sleep(QUIET_MS);
    expect(resumePrompts()).toHaveLength(MAX_RESTART_RESUMES);
    expect((await lastTurn())?.status).toBe("interrupted");
  });

  it("does not touch a thread whose turn finished before the restart", async () => {
    await send("Hello");
    await until(async () => (await lastTurn())?.status === "completed");
    await host.restart();

    await Bun.sleep(QUIET_MS);
    expect(resumePrompts()).toHaveLength(0);
    expect(await host.turns(thread())).toHaveLength(1);
  });

  it("leaves interrupted workers to their own resume", async () => {
    await host.delegate(captain, "Parser");
    await host.restart();

    await until(() => host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT)));
    await Bun.sleep(QUIET_MS);
    expect(resumePrompts()).toHaveLength(0);
  });
});
