import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import {
  buildUpdatedAgent,
  insertAgent,
  readAgentById,
  updateAgentRow,
} from "../../src/services/agent/agentStore.ts";

const NOW = "2026-12-04T00:00:00.000Z";

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-opus-5-5",
};

const makeDb = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.prepare(
    `INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at)
     VALUES ('proj-1', 'scuttle', '/tmp/scuttle', 0, 'main', ?, ?)`,
  ).run(NOW, NOW);

  return db;
};

const seedAgent = (db: Database, id: string, avatar?: Agent["avatar"]): Agent => {
  const threadId = ThreadId.make(`thread-${id}`);
  db.prepare(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id,
      provider_kind, model, status_json, created_at, updated_at)
     VALUES (?, 'proj-1', 'scuttle', 'Bot', 'local', 'main', '/tmp/scuttle', 'claude', 'claude',
      'claude-opus-5-5', '{"kind":"idle"}', ?, ?)`,
  ).run(threadId, NOW, NOW);

  const agent: Agent = {
    id: AgentId.make(id),
    kind: "lead",
    projectId: ProjectId.make("proj-1"),
    projectName: "scuttle",
    projectPath: "/tmp/scuttle",
    name: "Bot",
    ...(avatar === undefined ? {} : { avatar }),
    purpose: "",
    primaryThreadId: threadId,
    runtime: "local",
    modelSelection: MODEL,
    modelStack: {},
    instructionsMd: "",
    pinned: false,
    needsAttention: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
  insertAgent(db, agent);

  return agent;
};

const setStoredAvatar = (db: Database, id: string, raw: string | null) =>
  db.prepare("UPDATE agents SET identicon_style = ? WHERE id = ?").run(raw, id);

describe("agent avatar persistence", () => {
  it("round-trips an explicit shape and color through insert and update", () => {
    const db = makeDb();
    const agent = seedAgent(db, "agent-explicit", { shape: "clover", color: "green" });

    expect(readAgentById(db, agent.id)?.avatar).toEqual({ shape: "clover", color: "green" });

    updateAgentRow(db, buildUpdatedAgent(agent, { avatar: { shape: "drop", color: "white" } }));

    expect(readAgentById(db, agent.id)?.avatar).toEqual({ shape: "drop", color: "white" });
  });

  it("maps legacy style names, empty, garbage, and NULL rows onto the id-derived avatar", () => {
    const db = makeDb();

    for (const raw of ["bottts-neutral", "identicon", "", "orb:mauve", "%%%", null]) {
      const id = `agent-legacy-${raw ?? "null"}`;
      seedAgent(db, id);
      setStoredAvatar(db, id, raw);

      const first = readAgentById(db, AgentId.make(id))?.avatar;

      expect(first).toEqual(deriveBotAvatar(id));
      expect(readAgentById(db, AgentId.make(id))?.avatar).toEqual(first);
    }
  });

  it("keeps the derived avatar when an update leaves the avatar unspecified", () => {
    const db = makeDb();
    seedAgent(db, "agent-rename");
    setStoredAvatar(db, "agent-rename", "rings");
    const loaded = readAgentById(db, AgentId.make("agent-rename"));
    if (loaded === null) throw new Error("seeded agent is missing");

    updateAgentRow(db, buildUpdatedAgent(loaded, { name: "Renamed" }));

    expect(readAgentById(db, loaded.id)?.avatar).toEqual(deriveBotAvatar("agent-rename"));
    expect(readAgentById(db, loaded.id)?.name).toBe("Renamed");
  });
});
