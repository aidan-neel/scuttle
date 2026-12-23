import { describe, expect, it } from "bun:test";
import { codexAppServerArgs, describeCodexItem } from "../../src/providers/codexHelpers.ts";

const emptyRuntime = {
  env: {},
  extraLaunchArgs: [],
};

describe("codex compaction helpers", () => {
  it("classifies contextCompaction items as compaction activities", () => {
    expect(describeCodexItem({ type: "contextCompaction" })).toEqual({
      activityKind: "compaction",
      label: "Compacted context",
      activeLabel: "Compacting context",
    });
    expect(describeCodexItem({ type: "context_compaction" })).toEqual({
      activityKind: "compaction",
      label: "Compacted context",
      activeLabel: "Compacting context",
    });
  });

  it("forwards compactAtTokens via model_auto_compact_token_limit unless already configured", () => {
    expect(codexAppServerArgs(emptyRuntime, "", { compactAtTokens: 320_000 })).toEqual([
      "app-server",
      "-c",
      "thread_unload_delay_secs=0",
      "-c",
      "model_auto_compact_token_limit=320000",
    ]);

    expect(
      codexAppServerArgs(emptyRuntime, "-c model_auto_compact_token_limit=250000", {
        compactAtTokens: 320_000,
      }),
    ).toEqual([
      "app-server",
      "-c",
      "thread_unload_delay_secs=0",
      "-c",
      "model_auto_compact_token_limit=250000",
    ]);
  });
});
