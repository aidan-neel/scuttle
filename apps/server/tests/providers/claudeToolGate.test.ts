import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { sessionToolNames } from "../../src/mcp/sessionTools.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import {
  claudeDuplicateBuiltIns,
  mergeDisallowedTools,
} from "../../src/providers/claudeToolGate.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const mcpServer = (offersAskUser: boolean) => ({
  url: "http://127.0.0.1:4310/mcp",
  authorizationHeader: "Bearer tok",
  threadId: "th-1",
  offersAskUser,
});

describe("claudeDuplicateBuiltIns", () => {
  it("drops the built-in AskUserQuestion when Scuttle MCP lists scuttle_ask_user", () => {
    expect(
      claudeDuplicateBuiltIns({ mcpServer: mcpServer(true), interactionMode: "default" }),
    ).toEqual(["AskUserQuestion"]);
  });

  it("keeps AskUserQuestion without Scuttle MCP, when the session lacks scuttle_ask_user, or in plan mode", () => {
    expect(claudeDuplicateBuiltIns({ interactionMode: "default" })).toEqual([]);
    expect(
      claudeDuplicateBuiltIns({ mcpServer: mcpServer(false), interactionMode: "default" }),
    ).toEqual([]);
    expect(
      claudeDuplicateBuiltIns({ mcpServer: mcpServer(true), interactionMode: "plan" }),
    ).toEqual([]);
  });

  it("lists scuttle_ask_user only for plain threads, not agent leads or delegated workers", () => {
    expect(sessionToolNames({}).has("scuttle_ask_user")).toBe(true);
    expect(sessionToolNames({ agentId: "a-1" }).has("scuttle_ask_user")).toBe(false);
    expect(sessionToolNames({ agentId: "a-1", delegationId: "d-1" }).has("scuttle_ask_user")).toBe(
      false,
    );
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

describe("claudeAdapter disallowed tools", () => {
  it("launches Claude with AskUserQuestion denied and keeps the user's launch-arg denials", async () => {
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
      runtimeMode: "full-access",
      interactionMode: "default",
      mcpServer: mcpServer(true),
      signal: new AbortController().signal,
      emit: () => {},
    });

    const args = Schema.decodeUnknownSync(Schema.Array(Schema.String))(
      JSON.parse(NodeFS.readFileSync(capturePath, "utf8")),
    );
    expect(args.filter((arg) => arg === "--disallowedTools")).toHaveLength(1);
    expect(args.slice(args.indexOf("--disallowedTools"))).toEqual([
      "--disallowedTools",
      "WebFetch",
      "AskUserQuestion",
    ]);
    expect(args).toContain("--mcp-config");
  });
});
