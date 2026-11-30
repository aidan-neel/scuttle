import type { Database } from "bun:sqlite";
import { AssistantAttachment } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { safeJsonParse } from "./rowDecoders.ts";

const decodeAssistantAttachments = Schema.decodeUnknownOption(Schema.Array(AssistantAttachment));

export const parseAssistantAttachments = (
  raw: string | null | undefined,
): ReadonlyArray<AssistantAttachment> => {
  if (!raw) return [];
  const decoded = decodeAssistantAttachments(safeJsonParse(raw));
  return decoded._tag === "Some" ? decoded.value : [];
};

export const readAssistantAttachments = (
  db: Database,
  turnId: string,
): ReadonlyArray<AssistantAttachment> =>
  parseAssistantAttachments(
    db
      .query<{ readonly assistant_attachments_json: string | null }, [string]>(
        "SELECT assistant_attachments_json FROM turns WHERE id = ?",
      )
      .get(turnId)?.assistant_attachments_json,
  );

export const appendAssistantAttachment = (
  db: Database,
  turnId: string,
  attachment: AssistantAttachment,
): void => {
  db.query("UPDATE turns SET assistant_attachments_json = ? WHERE id = ?").run(
    JSON.stringify([...readAssistantAttachments(db, turnId), attachment]),
    turnId,
  );
};
