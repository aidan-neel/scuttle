import type { ProviderModel, RuntimeMode } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { extractAcpModels } from "./acpModels.ts";
import { ALL_EFFORT_LEVELS } from "./catalog.ts";
import type { StdioJsonRpcProcess } from "./stdioJsonRpc.ts";

const hasVariants = Schema.is(
  Schema.Struct({
    models: Schema.Struct({
      availableModels: Schema.Array(Schema.Struct({ modelId: Schema.String })),
    }),
  }),
);

// thought_level only describes the selected model. The flat list includes every effort variant.
export const extractAntigravityModels = (
  session: unknown,
  fallback: ReadonlyArray<ProviderModel>,
) => {
  const models = extractAcpModels(session, fallback);
  if (!hasVariants(session) || models === fallback) return models;
  const ids = new Set(session.models.availableModels.map(({ modelId }) => modelId));
  return models.map((model) => {
    const efforts = ALL_EFFORT_LEVELS.filter((level) => ids.has(`${model.slug}-${level}`));
    if (!efforts.length && !ids.has(model.slug)) return model;
    const { defaultEffort, ...rest } = model;
    if (!efforts.length) return { ...rest, efforts };
    const selected =
      defaultEffort && efforts.includes(defaultEffort)
        ? defaultEffort
        : efforts.includes("high")
          ? "high"
          : efforts[0]!;
    return { ...rest, efforts, defaultEffort: selected };
  });
};

const hasModes = Schema.is(
  Schema.Struct({
    modes: Schema.Struct({
      currentModeId: Schema.String,
      availableModes: Schema.Array(Schema.Struct({ id: Schema.String })),
    }),
  }),
);

export const setAntigravityMode = async (
  rpc: StdioJsonRpcProcess,
  sessionId: string,
  session: unknown,
  mode: RuntimeMode,
) => {
  if (!hasModes(session)) return;
  const modeId =
    mode === "auto-accept-edits" ? "accept-edits" : mode === "auto" ? "auto" : "default";
  const { currentModeId, availableModes } = session.modes;
  const selected = availableModes.some(({ id }) => id === modeId) ? modeId : "default";
  if (currentModeId !== selected)
    await rpc.request("session/set_mode", { sessionId, modeId: selected });
};
