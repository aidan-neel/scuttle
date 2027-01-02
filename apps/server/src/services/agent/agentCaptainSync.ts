import type { Database } from "bun:sqlite";
import type { Agent } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { agentCaptainInsert } from "../../persistence/captainSchemas.ts";
import { insertAgent } from "./agentStore.ts";

export const syncAgentCaptain = (db: Database, agent: Agent) => {
  const avatar = { kind: "preset", ...botAvatarFor(agent) };
  db.query(`${agentCaptainInsert}
    ON CONFLICT(thread_id) DO UPDATE SET
      legacy_agent_id=excluded.legacy_agent_id, name=excluded.name,
      avatar_json=excluded.avatar_json, description=excluded.description,
      default_model_stack_json=excluded.default_model_stack_json,
      check_in_interval_minutes=excluded.check_in_interval_minutes,
      pinned=excluded.pinned, updated_at=excluded.updated_at`).run(
    JSON.stringify(avatar),
    agent.id,
  );
};

export const insertAgentWithCaptain = (db: Database, agent: Agent) => {
  insertAgent(db, agent);
  syncAgentCaptain(db, agent);
};
