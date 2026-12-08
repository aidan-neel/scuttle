import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import {
  listSessionTools,
  listsQuestionTool,
  QUESTION_TOOL_NAMES,
} from "../../src/mcp/sessionTools.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import {
  claudeDuplicateBuiltIns,
  mergeDisallowedTools,
} from "../../src/providers/claudeToolGate.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const mcpServer = (offersQuestionTool: boolean) => ({
  url: "http://127.0.0.1:4310/mcp",
  authorizationHeader: "Bearer tok",
  threadId: "th-1",
  offersQuestionTool,
});

const SESSIONS = [
  { kind: "plain thread", claims: {}, question: "scuttle_ask_user" },
  { kind: "bot lead", claims: { agentId: "a-1" }, question: "scuttle_ask_user" },
  {
    kind: "bot worker",
    claims: { agentId: "a-1", delegationId: "d-1" },
    question: "scuttle_ask_parent",
  },
  { kind: "thread worker", claims: { delegationId: "d-1" }, question: "scuttle_ask_parent" },
];

describe("claudeDuplicateBuiltIns", () => {
  it.each(SESSIONS)(
    "gives a $kind exactly one question tool: $question, not AskUserQuestion",
    ({ claims, question }) => {
      const listed = listSessionTools(SCUTTLE_MCP_TOOLS, claims).map((tool) => tool.name);
      expect(listed.filter((name) => QUESTION_TOOL_NAMES.has(name))).toEqual([question]);
      expect(claudeDuplicateBuiltIns({ mcpServer: mcpServer(listsQuestionTool(claims)) })).toEqual([
        "AskUserQuestion",
      ]);
    },
  );

  it("keeps AskUserQuestion without Scuttle MCP or a Scuttle question tool", () => {
    expect(claudeDuplicateBuiltIns({})).toEqual([]);
    expect(claudeDuplicateBuiltIns({ mcpServer: mcpServer(false) })).toEqual([]);
  });
});

describe("mergeDisallowedTools", () => {
  it("returns the launch args unchanged when nothing is added", () => {
    expect(mergeDisallowedTools(["--disallowedTools", "Bash"], [])).toEqual([
      "--disallowedTools",
      "Bash",
    ]);
  });

  it("appends one trailing flag when the user denied nothing", () => {
    expect(mergeDisallowedTools(["--max-turns", "3"], ["AskUserQuestion"])).toEqual([
      "--max-turns",
      "3",
      "--disallowedTools",
      "AskUserQuestion",
    ]);
  });

  it("folds every user spelling of the flag into one list without dropping values", () => {
    expect(
      mergeDisallowedTools(
        [
          "--disallowedTools",
          "Bash(git push:*)",
          "WebFetch",
          "--add-dir",
          "/tmp/x",
          "--disallowed-tools=Edit,Write",
          "--disallowedTools",
          "AskUserQuestion",
        ],
        ["AskUserQuestion"],
      ),
    ).toEqual([
      "--add-dir",
      "/tmp/x",
      "--disallowedTools",
      "Bash(git push:*)",
      "WebFetch",
      "Edit,Write",
      "AskUserQuestion",
    ]);
  });
});

const launchArgsFor = async (mode: Pick<HarnessTurnInput, "runtimeMode" | "interactionMode">) => {
  const dir = temp.make("scuttle-claude-gate-");
  const capturePath = NodePath.join(dir, "argv.json");
  const scriptPath = writeFakeScript(
    dir,
    "fake-claude",
    `import * as NodeFS from "node:fs";
NodeFS.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(process.argv.slice(2)));
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", () => {
  process.stdout.write(JSON.stringify({ type: "result", session_id: "s-1", is_error: false, result: "ok" }) + "\\n");
});`,
  );

  await claudeAdapter.runTurn({
    config: { ...makeClaudeConfig(scriptPath), launchArgs: "--disallowedTools WebFetch" },
    cwd: dir,
    prompt: "hi",
    model: "claude-sonnet-4-6",
    ...mode,
    mcpServer: mcpServer(true),
    signal: new AbortController().signal,
    emit: () => {},
  });

  return Schema.decodeUnknownSync(Schema.Array(Schema.String))(
    JSON.parse(NodeFS.readFileSync(capturePath, "utf8")),
  );
};

describe("claudeAdapter disallowed tools", () => {
  it("denies AskUserQuestion identically in default, full-access, and plan mode", async () => {
    const launches = await Promise.all([
      launchArgsFor({ runtimeMode: "approval-required", interactionMode: "default" }),
      launchArgsFor({ runtimeMode: "full-access", interactionMode: "default" }),
      launchArgsFor({ runtimeMode: "full-access", interactionMode: "plan" }),
    ]);

    for (const args of launches) {
      expect(args.filter((arg) => arg === "--disallowedTools")).toHaveLength(1);
      expect(args.slice(args.indexOf("--disallowedTools"))).toEqual([
        "--disallowedTools",
        "WebFetch",
        "AskUserQuestion",
      ]);
      expect(args).toContain("--mcp-config");
    }
  });
});
