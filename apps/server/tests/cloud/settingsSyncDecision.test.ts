import { describe, expect, it } from "bun:test";
import type { SettingsSnapshot } from "@scuttle/contracts";
import { decideSync } from "../../src/cloud/settingsSyncDecision.ts";

const snapshot = (
  version: number,
  settings: SettingsSnapshot["settings"],
  updatedAt: string | null = "2026-12-01T00:00:00Z",
): SettingsSnapshot => ({ version, settings, updatedAt });

describe("decideSync", () => {
  const cases: ReadonlyArray<{
    readonly name: string;
    readonly local: SettingsSnapshot["settings"];
    readonly lastKnown: number | null;
    readonly remote: SettingsSnapshot;
    readonly localEdited?: boolean;
    readonly expected: ReturnType<typeof decideSync>["kind"];
  }> = [
    {
      name: "pulls when the cloud saved a newer version",
      local: { theme: "dark" },
      lastKnown: 1,
      remote: snapshot(2, { theme: "light" }),
      expected: "pull",
    },
    {
      name: "pulls on first sync when the cloud already holds settings",
      local: { theme: "dark" },
      lastKnown: null,
      remote: snapshot(1, { theme: "light" }),
      expected: "pull",
    },
    {
      name: "pushes on first sync when the cloud holds nothing yet",
      local: { theme: "dark" },
      lastKnown: null,
      remote: snapshot(0, {}, null),
      expected: "push",
    },
    {
      name: "is unchanged when versions match and settings are deep-equal",
      local: { theme: "dark", favoriteModels: ["a", "b"] },
      lastKnown: 3,
      remote: snapshot(3, { favoriteModels: ["a", "b"], theme: "dark" }),
      expected: "unchanged",
    },
    {
      name: "pushes when local differs at the same version",
      local: { theme: "dark", favoriteModels: ["a"] },
      lastKnown: 3,
      remote: snapshot(3, { theme: "dark", favoriteModels: ["a", "b"] }),
      expected: "push",
    },
    {
      name: "pushes a local edit on top of a newer cloud version instead of reverting it",
      local: { theme: "dark" },
      lastKnown: 1,
      remote: snapshot(2, { theme: "light" }),
      localEdited: true,
      expected: "push",
    },
    {
      name: "pushes when local is ahead of an older cloud version",
      local: { theme: "dark" },
      lastKnown: 5,
      remote: snapshot(4, { theme: "light" }),
      expected: "push",
    },
  ];

  for (const row of cases) {
    it(row.name, () => {
      expect(decideSync(row.local, row.lastKnown, row.remote, row.localEdited ?? false).kind).toBe(
        row.expected,
      );
    });
  }

  it("pushes with the remote version as the base version", () => {
    const decision = decideSync({ theme: "dark" }, 1, snapshot(3, { theme: "light" }), true);

    expect(decision).toEqual({ kind: "push", baseVersion: 3 });
  });
});
