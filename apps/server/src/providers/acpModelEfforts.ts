import type { ProviderModel } from "@scuttle/contracts";
import { acpModelEfforts } from "./acpModels.ts";
import type { StdioJsonRpcProcess } from "./stdioJsonRpc.ts";

const DISCOVERY_BUDGET_MS = 15_000;
const SWITCH_TIMEOUT_MS = 3_000;

const withEfforts = (model: ProviderModel, setResult: unknown): ProviderModel => {
  const { efforts, defaultEffort } = acpModelEfforts(setResult);
  const { defaultEffort: _previous, ...rest } = model;
  return { ...rest, efforts, ...(defaultEffort ? { defaultEffort } : {}) };
};

// OpenCode lists a model's variants only once that model is selected, so the probe selects each
// model in turn on its throwaway session. Models past the time budget keep the shared list.
export const discoverPerModelEfforts = async (
  rpc: StdioJsonRpcProcess,
  sessionId: string,
  models: ReadonlyArray<ProviderModel>,
  budgetMs = DISCOVERY_BUDGET_MS,
  now: () => number = Date.now,
): Promise<ReadonlyArray<ProviderModel>> => {
  const deadline = now() + budgetMs;
  const discovered: ProviderModel[] = [];
  for (const model of models) {
    if (now() >= deadline) {
      discovered.push(model);
      continue;
    }
    const setResult = await rpc
      .request(
        "session/set_config_option",
        { sessionId, configId: "model", value: model.slug },
        SWITCH_TIMEOUT_MS,
      )
      .catch(() => null);
    discovered.push(setResult === null ? model : withEfforts(model, setResult));
  }
  return discovered;
};
