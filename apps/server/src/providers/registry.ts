import type { ProviderConfig, ProviderKind, ProviderSnapshot } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { createAcpAdapter } from "./acpAdapter.ts";
import type { ProbeableAdapter, ProbeOptions } from "./adapterSupport.ts";
import { claudeAdapter } from "./claudeAdapter.ts";
import { runCliTurn } from "./cliUpdateGate.ts";
import { codexAdapter } from "./codexAdapter.ts";
import { cursorAdapter } from "./cursorAdapter.ts";
import { devinAdapter } from "./devinAdapter.ts";
import { museAdapter } from "./museAdapter.ts";
import { hydrateShellPath } from "./shellPath.ts";
import type { HarnessAdapter, HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import { vibeAdapter } from "./vibeAdapter.ts";

const ADAPTERS: Record<ProviderKind, ProbeableAdapter> = {
  claude: claudeAdapter,
  codex: codexAdapter,
  antigravity: createAcpAdapter("antigravity"),
  opencode: createAcpAdapter("opencode"),
  muse: museAdapter,
  devin: devinAdapter,
  "mistral-vibe": vibeAdapter,
  cursor: cursorAdapter,
};

export const getHarnessAdapter = (kind: ProviderKind): HarnessAdapter => ADAPTERS[kind];

/** Starts a turn once no update is replacing the adapter's CLI. */
export const runHarnessTurn = (
  adapter: HarnessAdapter,
  input: HarnessTurnInput,
): Promise<HarnessTurnResult> =>
  runCliTurn(adapter.kind, input.signal, () => adapter.runTurn(input));

export const probeHarnessAdapter = (
  config: ProviderConfig,
  options?: ProbeOptions,
): Effect.Effect<ProviderSnapshot> =>
  Effect.flatMap(
    Effect.promise(() => hydrateShellPath()),
    () => ADAPTERS[config.kind].probe(config, options),
  );
