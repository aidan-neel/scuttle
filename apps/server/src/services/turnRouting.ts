import type { Database } from "bun:sqlite";
import { TurnRouting, type MessageSender } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const codec = Schema.fromJsonString(TurnRouting);
const encode = Schema.encodeSync(codec);
const parse = Schema.decodeUnknownOption(codec);
export const routingJson = (route?: TurnRouting) => (route ? encode(route) : null);
export const decodeRouting = (raw?: string | null) => {
  if (raw == null) return undefined;
  const route = parse(raw);
  if (route._tag === "Some") return route.value;
  console.warn("Ignoring invalid turn routing");
  return undefined;
};

export const readRouting = (db: Database, table: "turns" | "queued_turns", id: string) =>
  decodeRouting(
    db
      .query<{ routing_json: string | null }, [string]>(
        `SELECT routing_json FROM ${table} WHERE id=?`,
      )
      .get(id)?.routing_json,
  );

export const visibleRouting = (
  route?: TurnRouting,
): { sender?: MessageSender; continuation?: boolean } =>
  route?.kind === "continuation"
    ? { continuation: true }
    : route?.sender
      ? { sender: route.sender }
      : {};

export const routedPrompt = (prompt: string, route?: TurnRouting) => {
  if (!route) return prompt;
  if (route.kind === "continuation")
    return (
      "Resume the interrupted work below where you left off. Check what already finished before repeating actions. The intervening agent messages were answered separately.\n\n" +
      prompt
    );
  return (
    "Answer only the sending agent in normal text, then end this turn. Do not send this answer to the user. Scuttle resumes interrupted work separately.\n\n" +
    prompt
  );
};
