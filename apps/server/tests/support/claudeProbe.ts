import { mock } from "bun:test";
import type { claudeCli } from "../../src/providers/claudeProbeCli.ts";

// Enabling a provider in an app test must never start the developer's installed Claude Code.
mock.module("../../src/providers/claudeProbeCli.ts", () => ({
  claudeCli: {
    version: async () => ({ ok: true, stdout: "2.1.354 (Claude Code)", stderr: "" }),
    initialize: async () =>
      JSON.stringify({
        type: "control_response",
        response: {
          subtype: "success",
          request_id: "models",
          response: { models: [{ value: "claude-opus-5-5" }, { value: "claude-sonnet-5-5" }] },
        },
      }),
  } satisfies typeof claudeCli,
}));
