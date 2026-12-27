import type { Database } from "bun:sqlite";
import { type AgentDelegation, ModelFallback, type ModelSelection } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { inertTags, truncate } from "./agentText.ts";

export type RuledOutModel = ModelFallback["ruledOut"][number];

export const decodeModelFallback = Schema.decodeUnknownSync(Schema.fromJsonString(ModelFallback));

const MAX_REASON_CHARS = 300;

export const ruleOut = (
  { providerId, model }: Pick<ModelSelection, "providerId" | "model">,
  reason: string,
): RuledOutModel => ({
  providerId,
  model,
  reason: inertTags(truncate(reason.replace(/\s+/g, " ").trim(), MAX_REASON_CHARS)),
});

export const isRuledOut = (
  { ruledOut }: Pick<ModelFallback, "ruledOut">,
  selection: Pick<ModelSelection, "providerId" | "model">,
): boolean =>
  ruledOut.some(
    (entry) => entry.providerId === selection.providerId && entry.model === selection.model,
  );

export const saveModelFallback = (db: Database, id: string, fallback: ModelFallback): void => {
  db.query("UPDATE agent_delegations SET model_fallback_json = ? WHERE id = ?").run(
    JSON.stringify(fallback),
    id,
  );
};

export const saveWorkerModel = (db: Database, id: string, selection: ModelSelection): void => {
  db.query("UPDATE agent_delegations SET model_selection_json = ? WHERE id = ?").run(
    JSON.stringify(selection),
    id,
  );
};

const nameModel = ({ providerId, model }: Pick<ModelSelection, "providerId" | "model">) =>
  `${model} (${providerId})`;

const listReasons = ({ ruledOut }: ModelFallback): string =>
  ruledOut.map((entry) => `${nameModel(entry)}: ${entry.reason}`).join("; ");

export const describeExhaustedModels = (fallback: ModelFallback): string =>
  `No model could run it. ${listReasons(fallback)}`;

/** Which models a worker left and why, or nothing when it stayed on the model it was given. */
export const describeModelFallback = (
  delegation: Pick<AgentDelegation, "modelSelection" | "modelFallback" | "status">,
): string | undefined => {
  const { modelSelection, modelFallback, status } = delegation;
  if (!modelFallback?.ruledOut.length) return undefined;
  if (!isRuledOut(modelFallback, modelSelection))
    return `Moved to ${nameModel(modelSelection)}, because Scuttle ruled out ${listReasons(modelFallback)}`;
  // A follow-up can still succeed on the last model once its quota resets.
  return status === "failed" ? describeExhaustedModels(modelFallback) : undefined;
};
