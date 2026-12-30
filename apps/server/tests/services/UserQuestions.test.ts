import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { codexAdapter } from "../../src/providers/codexAdapter.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { fakeProviderConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

describe("Claude AskUserQuestion", () => {
  it("never auto-approves AskUserQuestion in full-access mode and formats multi-select answers", async () => {
    const dir = temp.make("scuttle-claude-q-");
    const capturePath = NodePath.join(dir, "captured.json");
    const questionsInput = [
      {
        question: "Which auth method?",
        header: "Auth",
        options: [
          { label: "OAuth", description: "Standard OAuth2" },
          { label: "JWT", description: "Stateless token" },
        ],
        multiSelect: false,
      },
      {
        question: "Which extras?",
        header: "Extras",
        options: [{ label: "MFA" }, { label: "Audit" }],
        multiSelect: true,
      },
    ];
    const script = writeFakeScript(
      dir,
      "fake-claude-q",
      `import * as NodeFS from "node:fs";
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const captured = [];
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.type === "user") {
    process.stdout.write(JSON.stringify({
      type: "control_request",
      request_id: "req-ask-1",
      request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: ${JSON.stringify(questionsInput)} } },
    }) + "\\n");
  } else if (msg.type === "control_response") {
    captured.push(msg);
    if (captured.length === 1) {
      process.stdout.write(JSON.stringify({
        type: "control_request",
        request_id: "req-ask-2",
        request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: ${JSON.stringify([questionsInput[0]])} } },
      }) + "\\n");
    } else {
      NodeFS.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(captured));
      process.stdout.write(JSON.stringify({ type: "result", session_id: "sess-q", is_error: false, result: "Done." }) + "\\n");
    }
  }
});`,
    );

    const emitted: Array<Extract<HarnessEvent, { kind: "approval.requested" }>> = [];
    let callCount = 0;
    const result = await claudeAdapter.runTurn({
      config: fakeProviderConfig("claude", "claude", script),
      cwd: dir,
      prompt: "Ask me",
      model: "claude-sonnet-4-6",
      runtimeMode: "full-access",
      interactionMode: "default",
      signal: new AbortController().signal,
      emit: (e) => {
        if (e.kind !== "approval.requested") return;
        emitted.push(e);
        callCount += 1;
        if (callCount === 1) {
          e.resolve({
            optionId: "",
            answers: {
              "Which auth method?": "OAuth",
              "Which extras?": ["MFA", "Audit"],
            },
          });
        } else {
          e.resolve({ optionId: "", dismissed: true });
        }
      },
    });

    expect(result.finalText).toBe("Done.");
    expect(emitted).toHaveLength(2);
    expect(emitted[0]?.approvalKind).toBe("question");
    expect(emitted[0]?.title).toBe("Auth");
    expect(emitted[0]?.questions).toEqual([
      {
        id: "Which auth method?",
        header: "Auth",
        question: "Which auth method?",
        options: [
          { id: "OAuth", label: "OAuth", description: "Standard OAuth2" },
          { id: "JWT", label: "JWT", description: "Stateless token" },
        ],
        multiSelect: false,
        allowCustom: true,
      },
      {
        id: "Which extras?",
        header: "Extras",
        question: "Which extras?",
        options: [
          { id: "MFA", label: "MFA" },
          { id: "Audit", label: "Audit" },
        ],
        multiSelect: true,
        allowCustom: true,
      },
    ]);

    const captured = JSON.parse(NodeFS.readFileSync(capturePath, "utf8")) as Array<{
      response: { request_id: string; response: Record<string, unknown> };
    }>;
    expect(captured[0]?.response.response).toEqual({
      behavior: "allow",
      updatedInput: {
        questions: questionsInput,
        answers: {
          "Which auth method?": "OAuth",
          "Which extras?": "MFA, Audit",
        },
      },
    });
    expect(captured[1]?.response.response).toEqual({
      behavior: "deny",
      message: "User dismissed question.",
    });
  });
});

describe("Codex item/tool/requestUserInput", () => {
  it("preserves all 3 questions, multi-select, and per-question answers", async () => {
    const dir = temp.make("scuttle-codex-q-");
    const capturePath = NodePath.join(dir, "codex-answers.json");
    const script = writeFakeScript(
      dir,
      "fake-codex-q",
      `import * as NodeFS from "node:fs";
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const captured = [];
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\\n");
  } else if (msg.method === "thread/start") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "ct-1" } } }) + "\\n");
  } else if (msg.method === "turn/start") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: "turn-1" } } }) + "\\n");
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: 901,
      method: "item/tool/requestUserInput",
      params: {
        questions: [
          { id: "framework", header: "Stack", question: "Choose framework", options: [{ label: "React" }, { label: "Svelte" }] },
          { id: "features", header: "Features", question: "Pick features", isMultiSelect: true, options: [{ label: "Auth" }, { label: "Billing" }] },
          { id: "notes", header: "Notes", question: "Extra notes", isOther: false, options: [{ label: "None" }, { label: "Urgent" }] }
        ]
      }
    }) + "\\n");
  } else if (msg.id === 901) {
    captured.push(msg.result);
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: 902,
      method: "item/tool/requestUserInput",
      params: { questions: [{ id: "confirm", header: "Confirm", question: "Proceed?" }] }
    }) + "\\n");
  } else if (msg.id === 902) {
    captured.push(msg.result);
    NodeFS.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(captured));
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "item/completed", params: { item: { id: "m1", type: "agentMessage", text: "Codex done" } } }) + "\\n");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "turn/completed", params: { turn: { id: "turn-1", status: "completed" } } }) + "\\n");
  }
});`,
    );

    const emitted: Array<Extract<HarnessEvent, { kind: "approval.requested" }>> = [];
    const res = await codexAdapter.runTurn({
      config: fakeProviderConfig("codex", "codex", script),
      cwd: dir,
      prompt: "Run codex questions",
      model: "gpt-5.3-codex",
      runtimeMode: "approval-required",
      interactionMode: "default",
      signal: new AbortController().signal,
      emit: (e) => {
        if (e.kind !== "approval.requested") return;
        emitted.push(e);
        if (emitted.length === 1) {
          e.resolve({
            optionId: "",
            answers: {
              framework: "React",
              features: ["Auth", "Billing"],
              notes: "Urgent",
            },
          });
        } else {
          e.resolve({ optionId: "", dismissed: true });
        }
      },
    });

    expect(res.finalText).toBe("Codex done");
    expect(emitted).toHaveLength(2);
    expect(emitted[0]?.questions).toHaveLength(3);
    expect(emitted[0]?.questions?.[1]?.multiSelect).toBe(true);
    expect(emitted[0]?.questions?.[2]?.allowCustom).toBe(false);

    const captured = JSON.parse(NodeFS.readFileSync(capturePath, "utf8")) as Array<unknown>;
    expect(captured[0]).toEqual({
      answers: {
        framework: { answers: ["React"] },
        features: { answers: ["Auth", "Billing"] },
        notes: { answers: ["Urgent"] },
      },
    });
    expect(captured[1]).toEqual({ answers: {} });
  });
});
