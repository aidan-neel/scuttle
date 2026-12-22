import { mock } from "bun:test";
import { tmpdir } from "node:os";
import { relative } from "node:path";
import type { claudeCli } from "../../src/providers/claudeProbeCli.ts";

// Auth and update tests supply their own executables. Never launch an installed Claude Code.
mock.module("../../src/providers/claudeProbeCli.ts", () => ({
  claudeCli: {
    version: async (command, args, env) => {
      if (!relative(tmpdir(), command).startsWith("scuttle-"))
        return { ok: false, stdout: "", stderr: "Claude CLI not installed in tests." };
      const { runCliProbe } = await import("../../src/providers/adapterSupport.ts");
      return runCliProbe(command, args, env);
    },
    initialize: async () => "",
  } satisfies typeof claudeCli,
}));
