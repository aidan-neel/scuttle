import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import type { ServerPushEvent, ThreadTurn, TurnOrigin } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { SEND_TO_USER_TOOL } from "../../src/mcp/speechMcpTools.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import {
  CAPTAIN_WAKEUP_PROMPT,
  PARTIAL_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { registerMcpSessionRegistry } from "../../src/services/scuttleMcpRegistry.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { privateNotes } from "../../src/services/turnThoughts.ts";
import { awaitTurn, createProjectAgent, findTurn, runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

type Send = (message: unknown) => Promise<unknown>;
type Script = (input: HarnessTurnInput, send: Send) => Promise<HarnessTurnResult>;

const say = (input: HarnessTurnInput, text: string) =>
  input.emit({ kind: "assistant.delta", text });

const useTool = (input: HarnessTurnInput, key: string) => {
  input.emit({
    kind: "activity.started",
    key,
    activityKind: "command",
    label: "Ran tests",
    activeLabel: "Running tests",
  });
  input.emit({ kind: "activity.updated", key, status: "completed" });
};

describe("a lead speaks to the user only through its message tool", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  const runLeadTurn = async (
    script: Script,
    check: (turn: ThreadTurn, events: ReadonlyArray<ServerPushEvent>, prompt: string) => void,
    options: {
      readonly prompt?: string;
      readonly origin?: TurnOrigin;
      readonly status?: ThreadTurn["status"];
    } = {},
  ) => {
    const { repo } = temp.gitRepo("scuttle-lead-speech-", { "app.txt": "v0\n" });
    const prompt = options.prompt ?? "Is the build green?";
    const apiBaseUrlRef = { url: "http://127.0.0.1:4310" };
    registerMcpSessionRegistry(apiBaseUrlRef, makeMcpSessionRegistry());

    await runApp(
      (events) =>
        Effect.gen(function* () {
          const deps = yield* buildScuttleMcpDeps;
          const { agent, project } = yield* createProjectAgent(repo, "lead");
          const threadId = ThreadId.make(agent.primaryThreadId);
          const send: Send = async (message) => {
            const outcome = await deps.dispatchExtension(
              SEND_TO_USER_TOOL,
              { message },
              { threadId, projectId: project.id, createdAt: Date.now(), lastSeenAt: Date.now() },
            );
            return outcome.handled ? outcome.result : undefined;
          };
          let delivered = "";
          spyOn(claudeAdapter, "runTurn").mockImplementation((input) => {
            delivered = `${input.systemPromptAppend ?? ""}\n${input.prompt}`;
            return script(input, send);
          });
          const agents = yield* AgentService.AgentService;
          yield* agents.sendTurn(
            agent.id,
            { prompt, modelSelection: { ...agent.modelSelection, providerKind: "claude" } },
            options.origin ? { origin: options.origin } : undefined,
          );
          const status = options.status ?? "completed";
          yield* awaitTurn(events, { userMessage: prompt }, status);
          const settled = findTurn(events, { userMessage: prompt }, status)!;
          const detail = yield* (yield* ThreadService.ThreadService).getDetail(threadId);
          check(
            detail.turns.find((turn) => turn.id === settled.id)!,
            events,
            delivered,
          );
          const late = yield* Effect.promise(() =>
            send("Too late").then(
              () => "sent",
              (error: unknown) => String(error),
            ),
          );
          expect(late).toContain("Nothing was sent");
        }),
      makeAppLayer({ dbPath: ":memory:", apiBaseUrlRef }),
    );
  };

  it("shows sent messages and keeps the rest as private notes", () =>
    runLeadTurn(
      async (input, send) => {
        say(input, "Let me check CI. ");
        say(input, "Going with bun test because it is faster.");
        useTool(input, "t-1");
        await send("Checking now.");
        say(input, "All 12 passed.");
        await send("Yes, the build is green.");
        say(input, "Told the user.");
        return { finalText: "Told the user." };
      },
      (turn, events, prompt) => {
        expect(prompt).toContain("The user never sees your normal text");
        expect(turn.assistantMessage.trim()).toBe("Checking now.\n\nYes, the build is green.");
        expect(privateNotes(turn)).toBe(
          "Let me check CI. Going with bun test because it is faster.\n\nAll 12 passed.\n\nTold the user.",
        );
        const streamed = events
          .flatMap((event) => (event.kind === "turn.delta" ? [JSON.stringify(event)] : []))
          .join("");
        expect(streamed).toContain("Checking now.");
        expect(streamed).not.toContain("Let me check CI");
      },
    ));

  it("falls back to the last note when the lead forgets to send anything", () =>
    runLeadTurn(
      async (input) => {
        say(input, "Looking.");
        useTool(input, "t-1");
        say(input, "Yes, the build is green.");
        return { finalText: "Yes, the build is green." };
      },
      (turn) => expect(turn.assistantMessage).toBe("Yes, the build is green."),
    ));

  it.each([PARTIAL_WAKEUP_PROMPT, CAPTAIN_WAKEUP_PROMPT, "[PR Watch Update] o/r#1 (Fix)"])(
    "ends silently on a wake-up that changes nothing for the user: %p",
    (wakeup) =>
      runLeadTurn(
        async (input) => {
          say(input, "Checked the results, nothing to report.");
          return { finalText: "Checked the results, nothing to report." };
        },
        (turn, events) => {
          expect(turn.assistantMessage).toBe("");
          expect(privateNotes(turn)).toBe("Checked the results, nothing to report.");
          expect(events.some((event) => event.kind === "turn.delta")).toBe(false);
        },
        { prompt: wakeup, origin: "system" },
      ),
  );

  it("never reveals notes from a stopped turn", () =>
    runLeadTurn(
      async (input) => {
        say(input, "Half a thought");
        return { interrupted: true };
      },
      (turn) => {
        expect(turn.assistantMessage).toBe("");
        expect(privateNotes(turn)).toBe("Half a thought");
      },
      { status: "interrupted" },
    ));

  it("answers another agent with its normal reply", () =>
    runLeadTurn(
      async (input, send) => {
        await expect(send("Hello")).rejects.toThrow("Nothing was sent");
        say(input, "The API uses cursors.");
        return { finalText: "The API uses cursors." };
      },
      (turn) => expect(turn.assistantMessage).toBe("The API uses cursors."),
      { origin: "agent" },
    ));

  it("points a turn that answers a worker to the user note", () =>
    runLeadTurn(
      async (input, send) => {
        await expect(send("PR #7 is merged.")).rejects.toThrow("<user_note>");
        say(input, "Use port 4100. <user_note>PR #7 is merged.</user_note>");
        return {};
      },
      (turn, _events, prompt) => {
        expect(prompt).toContain("anything for the user goes in <user_note>");
        expect(turn.userNote).toBe("PR #7 is merged.");
      },
      { origin: "bounce" },
    ));

  it("rejects a blank message", () =>
    runLeadTurn(
      async (input, send) => {
        await expect(send("  \n")).rejects.toThrow();
        await send("Done.");
        return {};
      },
      (turn) => expect(turn.assistantMessage.trim()).toBe("Done."),
    ));
});
