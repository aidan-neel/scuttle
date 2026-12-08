import { describe, expect, it } from "bun:test";
import { type CloudProject, CloudProjectId } from "@scuttle/contracts";
import { emptyProjectSync } from "../../src/cloud/cloudStateStore.ts";
import {
  liveCatalog,
  planProjectPush,
  recordProjectSync,
  withTombstone,
} from "../../src/cloud/projectSyncDecision.ts";

const project = (id: string, updatedAt: string, deletedAt?: string): CloudProject => ({
  id: CloudProjectId.make(id),
  name: id.split("/").at(-1) ?? id,
  repoUrl: `https://github.com/${id.replace("github:", "")}.git`,
  updatedAt,
  ...(deletedAt === undefined ? {} : { deletedAt }),
});

const EARLY = "2026-12-01T00:00:00.000Z";
const MIDDLE = "2026-12-05T00:00:00.000Z";
const LATE = "2026-12-08T00:00:00.000Z";

describe("planProjectPush", () => {
  it("pushes a local project the cloud has never had", () => {
    const local = [project("github:a/new", MIDDLE)];

    expect(planProjectPush(local, [], emptyProjectSync("u"))).toEqual(local);
  });

  it("skips a project the cloud already lists", () => {
    const local = [project("github:a/live", MIDDLE)];

    expect(
      planProjectPush(local, [project("github:a/live", EARLY)], emptyProjectSync("u")),
    ).toEqual([]);
  });

  it("keeps a project deleted elsewhere deleted, unless it was added here afterwards", () => {
    const remote = [project("github:a/gone", MIDDLE, MIDDLE)];
    const state = emptyProjectSync("u");

    expect(planProjectPush([project("github:a/gone", EARLY)], remote, state)).toEqual([]);
    expect(planProjectPush([project("github:a/gone", LATE)], remote, state)).toHaveLength(1);
  });

  it("does not re-add a project that vanished from the cloud after this machine saw it", () => {
    const state = { ...emptyProjectSync("u"), seen: [{ id: "github:a/hard", at: MIDDLE }] };

    expect(planProjectPush([project("github:a/hard", EARLY)], [], state)).toEqual([]);
  });

  it("resends a tombstone whose delete never reached the cloud", () => {
    const state = withTombstone(emptyProjectSync("u"), project("github:a/x", EARLY), MIDDLE, true);
    const pushed = planProjectPush(
      [project("github:a/x", EARLY)],
      [project("github:a/x", EARLY)],
      state,
    );

    expect(pushed).toEqual([expect.objectContaining({ id: "github:a/x", deletedAt: MIDDLE })]);
  });

  it("drops a pending tombstone when another machine re-added the project later", () => {
    const state = withTombstone(emptyProjectSync("u"), project("github:a/x", EARLY), MIDDLE, true);

    expect(planProjectPush([], [project("github:a/x", LATE)], state)).toEqual([]);
  });
});

describe("recordProjectSync", () => {
  it("stores the live catalog, marks pushed tombstones sent, and remembers what it saw", () => {
    const tombstoned = withTombstone(
      emptyProjectSync("u"),
      project("github:a/x", EARLY),
      MIDDLE,
      true,
    );
    const pushed = planProjectPush([], [], tombstoned);
    const next = recordProjectSync(
      tombstoned,
      [project("github:a/x", MIDDLE, MIDDLE), project("github:a/y", EARLY)],
      pushed,
      LATE,
    );

    expect(next.catalog.map((entry) => String(entry.id))).toEqual(["github:a/y"]);
    expect(next.tombstones).toEqual([expect.objectContaining({ pending: false })]);
    expect(next.seen).toEqual([{ id: "github:a/y", at: LATE }]);
    expect(next.syncedAt).toBe(LATE);
  });

  it("hides a project this machine removed while the cloud still lists an older copy", () => {
    const tombstoned = withTombstone(
      emptyProjectSync("u"),
      project("github:a/x", EARLY),
      MIDDLE,
      true,
    );

    expect(liveCatalog([project("github:a/x", EARLY)], tombstoned.tombstones)).toEqual([]);
  });
});
