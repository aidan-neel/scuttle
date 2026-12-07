import { describe, expect, it } from "bun:test";
import * as Schema from "effect/Schema";
import { EnsureScratchProjectInput, Project } from "../src/index.ts";

const decodeProject = Schema.decodeUnknownSync(Project);
const decodeEnsure = Schema.decodeUnknownSync(EnsureScratchProjectInput);

const ROW = {
  id: "proj-1",
  name: "scuttle",
  path: "/repo",
  isGitRepo: true,
  defaultBranch: "main",
  createdAt: "2026-12-07T00:00:00.000Z",
  updatedAt: "2026-12-07T00:00:00.000Z",
};

describe("Project.isScratch", () => {
  it("defaults to false when an older server leaves it out", () => {
    expect(decodeProject(ROW).isScratch).toBe(false);
  });

  it("keeps the flag a server sends for the No project folder", () => {
    expect(decodeProject({ ...ROW, isScratch: true }).isScratch).toBe(true);
  });

  it("rejects a flag that is not a boolean", () => {
    expect(() => decodeProject({ ...ROW, isScratch: "yes" })).toThrow();
  });
});

describe("EnsureScratchProjectInput", () => {
  it("accepts this machine by omission or by null", () => {
    expect(decodeEnsure({})).toEqual({});
    expect(decodeEnsure({ environmentId: null })).toEqual({ environmentId: null });
  });
});
