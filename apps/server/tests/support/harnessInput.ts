import type { RuntimeMode } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import type { HarnessEvent, HarnessTurnInput } from "../../src/providers/types.ts";

export const makeHarnessInput = (
  runtimeMode: RuntimeMode,
  overrides: Partial<HarnessTurnInput> = {},
): { readonly input: HarnessTurnInput; readonly events: HarnessEvent[] } => {
  const events: HarnessEvent[] = [];
  const input: HarnessTurnInput = {
    config: {
      id: ProviderId.make("fake"),
      kind: "claude",
      name: "fake",
      enabled: true,
      binaryPath: "fake",
      launchArgs: "",
    },
    cwd: "/tmp",
    prompt: "go",
    model: "default",
    runtimeMode,
    interactionMode: "default",
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
    ...overrides,
  };
  return { input, events };
};
