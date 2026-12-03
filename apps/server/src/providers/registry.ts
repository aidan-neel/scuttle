import type { ProviderConfig, ProviderKind, ProviderSnapshot } from "@scuttle/contracts";
import type * as Effect from "effect/Effect";
import { createAcpAdapter } from "./acpAdapter.ts";
import type { ProbeableAdapter, ProbeOptions } from "./adapterSupport.ts";
import { claudeAdapter } from "./claudeAdapter.ts";
import { codexAdapter } from "./codexAdapter.ts";
import type { HarnessAdapter } from "./types.ts";

const ADAPTERS: Record<ProviderKind, ProbeableAdapter> = {
  claude: claudeAdapter,
  codex: codexAdapter,
  antigravity: createAcpAdapter("antigravity"),
  opencode: createAcpAdapter("opencode"),
  copilot: createAcpAdapter("copilot"),
  "acp-registry": createAcpAdapter("acp-registry"),
};

export const getHarnessAdapter = (kind: ProviderKind): HarnessAdapter => ADAPTERS[kind];

export const probeHarnessAdapter = (
  config: ProviderConfig,
  options?: ProbeOptions,
): Effect.Effect<ProviderSnapshot> => ADAPTERS[config.kind].probe(config, options);
