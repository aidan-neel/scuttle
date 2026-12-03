/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  checkThreadCode,
  normalizeThreadCode,
} from "../../../src/components/settings/ProjectSetupDialog.tsx";
import { worktreeSettingsPatch } from "../../../src/components/settings/WorktreeSettingsGroup.tsx";

describe("thread code", () => {
  test("normalizes typing to uppercase alphanumerics, max 8", () => {
    expect(normalizeThreadCode("scut-1")).toBe("SCUT1");
    expect(normalizeThreadCode("abcdefghij")).toBe("ABCDEFGH");
  });

  test("validates the stored code", () => {
    expect(checkThreadCode("")).toEqual({ kind: "clear" });
    expect(checkThreadCode("SCUT")).toEqual({ kind: "valid", code: "SCUT" });
    expect(checkThreadCode("S").kind).toBe("invalid");
  });
});

describe("worktreeSettingsPatch", () => {
  const saved = {
    worktreeRoot: "~/.scuttle/worktrees",
    branchPrefix: "scuttle/",
    startFromOrigin: true,
  };

  test("is null when nothing changed", () => {
    expect(worktreeSettingsPatch(saved, saved)).toBeNull();
    expect(worktreeSettingsPatch(saved, { ...saved, worktreeRoot: "  " })).toBeNull();
  });

  test("includes only changed, valid fields", () => {
    expect(
      worktreeSettingsPatch(saved, { worktreeRoot: " /tmp/wt ", branchPrefix: "aidan/" }),
    ).toEqual({ worktreeRoot: "/tmp/wt", branchPrefix: "aidan/" });
    expect(worktreeSettingsPatch(saved, { ...saved, branchPrefix: "bad prefix" })).toBeNull();
    expect(worktreeSettingsPatch(saved, { ...saved, branchPrefix: "" })).toEqual({
      branchPrefix: "",
    });
  });
});
