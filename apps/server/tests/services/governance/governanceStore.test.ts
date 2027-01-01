import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { DEFAULT_GOVERNANCE_SETTINGS, DEFAULT_RUN_CAPS, type PolicyRule } from "@scuttle/contracts";
import {
  readGovernanceSettings,
  updateGovernanceSettings,
} from "../../../src/services/governance/governanceStore.ts";

const RULE: PolicyRule = {
  id: "publish",
  verdict: "deny",
  match: { kind: "command", pattern: "npm publish*" },
};

const makeDb = () => {
  const db = new Database(":memory:");
  db.run("CREATE TABLE scuttle_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  return db;
};

describe("governance settings", () => {
  it("starts with no user rules and the default caps", () => {
    expect(readGovernanceSettings(makeDb())).toEqual(DEFAULT_GOVERNANCE_SETTINGS);
    expect(DEFAULT_RUN_CAPS).toMatchObject({ maxReviewRounds: 3, maxConcurrentWorkers: 4 });
  });

  it("updates rules and caps separately", () => {
    const db = makeDb();
    updateGovernanceSettings(db, { rules: [RULE] });
    updateGovernanceSettings(db, { runCaps: { ...DEFAULT_RUN_CAPS, maxTurns: 10 } });
    expect(readGovernanceSettings(db)).toEqual({
      rules: [RULE],
      runCaps: { ...DEFAULT_RUN_CAPS, maxTurns: 10 },
    });
  });

  it("falls back to the defaults when the stored value is unreadable", () => {
    const db = makeDb();
    db.run("INSERT INTO scuttle_meta VALUES ('governance.settings', '{\"rules\":7}')");
    expect(readGovernanceSettings(db)).toEqual(DEFAULT_GOVERNANCE_SETTINGS);
  });
});
