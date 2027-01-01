import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  Agent,
  AgentCheckIn,
  AgentDelegation,
  AgentDetail,
  AgentIssue,
  AgentMemory,
  ThreadTurn,
  WorkspaceSnapshot,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { startScuttleServer } from "../../src/server.ts";
import { until } from "../support/crewHarness.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { removeDir } from "../support/removeDir.ts";
import { signedInFetch } from "../support/signedIn.ts";

describe("Agent HTTP routes", () => {
  let tempDir = "";
  let repoWithCommit = "";
  const isolatedConfig = () => ({
    dbPath: ":memory:",
    dataDir: tempDir,
    worktreeRoot: NodePath.join(tempDir, "worktrees"),
  });

  beforeAll(() => {
    tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-agent-http-"));
    repoWithCommit = makeTempGitRepo(tempDir, "widgets", {
      origin: "https://github.com/acme/widgets.git",
    });
  });

  afterAll(() => {
    removeDir(tempDir);
  });

  it("serves all Agent HTTP endpoints cleanly", async () => {
    const runSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      const waitMs = input.prompt.includes("Quick check") ? 400 : 30;
      await Bun.sleep(waitMs);
      if (input.signal.aborted) return { interrupted: true };
      return { finalText: "Setup complete." };
    });

    const server = await startScuttleServer({ port: 0, ...isolatedConfig() });
    const req = async (method: string, path: string, body?: unknown) => {
      const res = await signedInFetch(server)(`${server.url}${path}`, {
        method,
        ...(body !== undefined
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
      const text = await res.text();
      const parsed: unknown = text.length > 0 ? JSON.parse(text) : null;
      return { status: res.status, raw: parsed };
    };

    try {
      expect(
        (await req("PATCH", "/api/worktree-settings", { startFromOrigin: false })).status,
      ).toBe(200);
      const wsRes = await req("GET", "/api/workspace");
      expect(wsRes.status).toBe(200);
      const ws = Schema.decodeUnknownSync(WorkspaceSnapshot)(wsRes.raw);
      expect(ws.agents.length).toBeGreaterThanOrEqual(1);

      const createdRes = await req("POST", "/api/agents", {
        path: repoWithCommit,
        name: "Atlas",
        avatar: { shape: "cloud", color: "teal" },
        startOnboarding: true,
      });
      expect(createdRes.status).toBe(201);
      const created = Schema.decodeUnknownSync(Agent)(createdRes.raw);
      expect(created.name).toBe("Atlas");
      expect(created.avatar).toEqual({ shape: "cloud", color: "teal" });
      expect(created.purpose).toBe("");

      const detailRes = await req("GET", `/api/agents/${created.id}`);
      expect(detailRes.status).toBe(200);
      const createdDetail = Schema.decodeUnknownSync(AgentDetail)(detailRes.raw);
      expect(createdDetail.agent.id).toBe(created.id);
      expect(createdDetail.agent.avatar).toEqual({ shape: "cloud", color: "teal" });
      expect(createdDetail.primaryThread.turns).toHaveLength(1);
      expect(createdDetail.primaryThread.turns[0]?.origin).toBe("system");

      // Wait for onboarding turn to settle before running a second setup turn below.
      await until(async () => {
        const res = await req("GET", `/api/agents/${created.id}`);
        const detail = Schema.decodeUnknownSync(AgentDetail)(res.raw);
        return detail.primaryThread.thread.status.kind === "idle";
      });

      const patchedRes = await req("PATCH", `/api/agents/${created.id}`, {
        avatar: { shape: "heart", color: "pink" },
        instructionsMd: "# HTTP Skill\nVerify all endpoints.",
      });
      expect(patchedRes.status).toBe(200);
      const patched = Schema.decodeUnknownSync(Agent)(patchedRes.raw);
      expect(patched.avatar).toEqual({ shape: "heart", color: "pink" });
      expect(patched.instructionsMd).toContain("HTTP Skill");

      const memRes = await req("POST", `/api/agents/${created.id}/memories`, {
        category: "fact",
        title: "API port",
        content: "Runs on ephemeral port in tests",
        pinned: true,
      });
      expect(memRes.status).toBe(201);
      const mem = Schema.decodeUnknownSync(AgentMemory)(memRes.raw);
      const memSearchRes = await req("GET", `/api/agents/${created.id}/memories?q=ephemeral`);
      const memSearch = Schema.decodeUnknownSync(Schema.Array(AgentMemory))(memSearchRes.raw);
      expect(memSearch.map((m) => m.id)).toContain(mem.id);

      const issueRes = await req("POST", `/api/agents/${created.id}/issues`, {
        title: "Verify HTTP routes",
        labels: ["api"],
      });
      expect(issueRes.status).toBe(201);
      const issue = Schema.decodeUnknownSync(AgentIssue)(issueRes.raw);
      const updatedIssueRes = await req("PATCH", `/api/agents/${created.id}/issues/${issue.id}`, {
        state: "in_progress",
      });
      expect(Schema.decodeUnknownSync(AgentIssue)(updatedIssueRes.raw).state).toBe("in_progress");

      const delegationRes = await req("POST", `/api/agents/${created.id}/delegations`, {
        role: "fast",
        kind: "task",
        title: "Quick check",
        brief: "Inspect status",
        runtime: "local",
        providerId: "claude",
        model: "claude-sonnet-5-5",
      });
      expect(delegationRes.status).toBe(201);
      const delegation = Schema.decodeUnknownSync(AgentDelegation)(delegationRes.raw);
      expect(delegation.modelSelection.providerId).toBe(ProviderId.make("claude"));
      expect(delegation.modelSelection.model).toBe("claude-sonnet-5-5");
      const canceledRes = await req(
        "POST",
        `/api/agents/${created.id}/delegations/${delegation.id}/cancel`,
      );
      expect(canceledRes.status).toBe(200);
      expect(Schema.decodeUnknownSync(AgentDelegation)(canceledRes.raw).status).toBe("canceled");

      const nestedRes = await req("POST", `/api/agents/${created.id}/delegations`, {
        role: "fast",
        kind: "task",
        title: "Nested selection",
        brief: "Prefer nested model",
        runtime: "local",
        providerId: "claude",
        model: "claude-sonnet-5-5",
        modelSelection: {
          providerId: "claude",
          providerKind: "claude",
          model: "claude-opus-5-6",
        },
      });
      expect(nestedRes.status).toBe(201);
      const nested = Schema.decodeUnknownSync(AgentDelegation)(nestedRes.raw);
      expect(nested.modelSelection.model).toBe("claude-opus-5-6");
      expect(
        (await req("POST", `/api/agents/${created.id}/delegations/${nested.id}/cancel`)).status,
      ).toBe(200);

      const checkInRes = await req("POST", `/api/agents/${created.id}/checkins`, {
        focus: "API health",
      });
      expect(checkInRes.status).toBe(201);
      expect(Schema.decodeUnknownSync(AgentCheckIn)(checkInRes.raw).agentId).toBe(created.id);

      const setupTurnRes = await req("POST", `/api/agents/${created.id}/setup/start`, {
        instructions: "Focus on tests",
      });
      expect(setupTurnRes.status).toBe(201);
      const setupTurn = Schema.decodeUnknownSync(ThreadTurn)(setupTurnRes.raw);
      expect(setupTurn.origin).toBe("system");
      expect(setupTurn.userMessage).toContain("Focus on tests");

      expect((await req("DELETE", `/api/agents/${created.id}/issues/${issue.id}`)).status).toBe(
        204,
      );
      expect((await req("DELETE", `/api/agents/${created.id}/memories/${mem.id}`)).status).toBe(
        204,
      );
      expect((await req("DELETE", `/api/agents/${created.id}`)).status).toBe(204);
      expect((await req("GET", `/api/agents/${created.id}`)).status).toBe(404);
    } finally {
      runSpy.mockRestore();
      await server.stop();
    }
  });
});
