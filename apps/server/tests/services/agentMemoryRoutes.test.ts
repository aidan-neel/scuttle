import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { Agent, AgentMemory } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { startScuttleServer } from "../../src/server.ts";
import { makeTempGitRepo } from "../support/gitRepo.ts";
import { removeDir } from "../support/removeDir.ts";
import { signedInFetch } from "../support/signedIn.ts";

const decodeMemory = Schema.decodeUnknownSync(AgentMemory);
const decodeMemories = Schema.decodeUnknownSync(Schema.Array(AgentMemory));

describe("Agent memory HTTP routes", () => {
  let tempDir = "";
  let repo = "";
  let dbPath = "";
  let server: Awaited<ReturnType<typeof startScuttleServer>>;

  const req = async (method: string, path: string, body?: unknown) => {
    const res = await signedInFetch(server)(`${server.url}${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const text = await res.text();
    const raw: unknown = text.length > 0 ? JSON.parse(text) : null;
    return { status: res.status, raw };
  };

  const storedRows = () => {
    const db = new Database(dbPath, { readonly: true });
    try {
      return db
        .query<{ id: string; pinned: number }, []>(
          "SELECT id, pinned FROM agent_memories ORDER BY id",
        )
        .all();
    } finally {
      db.close();
    }
  };

  const createBot = async () => {
    const res = await req("POST", "/api/agents", { path: repo, name: "Sivir Builder" });
    expect(res.status).toBe(201);
    return Schema.decodeUnknownSync(Agent)(res.raw);
  };

  const saveMemory = async (agentId: string, title: string, pinned = false) => {
    const res = await req("POST", `/api/agents/${agentId}/memories`, {
      category: "fact",
      title,
      content: `${title} details`,
      pinned,
    });
    expect(res.status).toBe(201);
    return decodeMemory(res.raw);
  };

  beforeAll(async () => {
    tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-memory-routes-"));
    repo = makeTempGitRepo(tempDir, "widgets");
    dbPath = NodePath.join(tempDir, "scuttle.db");
    server = await startScuttleServer({
      port: 0,
      dbPath,
      dataDir: tempDir,
      worktreeRoot: NodePath.join(tempDir, "worktrees"),
    });
  });

  afterAll(async () => {
    await server.stop();
    removeDir(tempDir);
  });

  it("lists a bot's memories with pinned ones first", async () => {
    const bot = await createBot();
    const loose = await saveMemory(bot.id, "Release branch");
    const pinned = await saveMemory(bot.id, "Deploy target", true);

    const res = await req("GET", `/api/agents/${bot.id}/memories`);

    expect(res.status).toBe(200);
    expect(decodeMemories(res.raw).map((m) => [m.id, m.pinned])).toEqual([
      [pinned.id, true],
      [loose.id, false],
    ]);
  });

  it("pins and unpins a memory and persists the flag in agent_memories", async () => {
    const bot = await createBot();
    const memory = await saveMemory(bot.id, "Stale branch dogfood/scuttle-test-loop1");

    const pinRes = await req("PATCH", `/api/agents/${bot.id}/memories/${memory.id}`, {
      pinned: true,
    });

    expect(pinRes.status).toBe(200);
    expect(decodeMemory(pinRes.raw)).toMatchObject({ id: memory.id, pinned: true });
    expect(storedRows().find((row) => row.id === memory.id)?.pinned).toBe(1);

    const unpinRes = await req("PATCH", `/api/agents/${bot.id}/memories/${memory.id}`, {
      pinned: false,
    });

    expect(decodeMemory(unpinRes.raw).pinned).toBe(false);
    expect(storedRows().find((row) => row.id === memory.id)?.pinned).toBe(0);
    const listed = decodeMemories((await req("GET", `/api/agents/${bot.id}/memories`)).raw);
    expect(listed.find((m) => m.id === memory.id)?.pinned).toBe(false);
  });

  it("deletes a memory from agent_memories and 404s when it is already gone", async () => {
    const bot = await createBot();
    const kept = await saveMemory(bot.id, "Test command");
    const stale = await saveMemory(bot.id, "Old worktree path");

    const deleted = await req("DELETE", `/api/agents/${bot.id}/memories/${stale.id}`);

    expect(deleted.status).toBe(204);
    expect(storedRows().some((row) => row.id === stale.id)).toBe(false);
    const listed = decodeMemories((await req("GET", `/api/agents/${bot.id}/memories`)).raw);
    expect(listed.map((m) => m.id)).toEqual([kept.id]);
    expect((await req("DELETE", `/api/agents/${bot.id}/memories/${stale.id}`)).status).toBe(404);
  });

  it("rejects a pin toggle for a memory that belongs to another bot", async () => {
    const owner = await createBot();
    const other = await createBot();
    const memory = await saveMemory(owner.id, "Owner only");

    const res = await req("PATCH", `/api/agents/${other.id}/memories/${memory.id}`, {
      pinned: true,
    });

    expect(res.status).toBe(404);
    expect(storedRows().find((row) => row.id === memory.id)?.pinned).toBe(0);
  });
});
