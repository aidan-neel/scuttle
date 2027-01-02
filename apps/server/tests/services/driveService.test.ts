import { afterEach, beforeEach, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as Effect from "effect/Effect";
import { DriveService, DriveError } from "../../src/services/drive/DriveService.ts";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "drive-test-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
const run = <T, E>(effect: Effect.Effect<T, E, DriveService>) =>
  Effect.runPromise(Effect.provide(effect, DriveService.layerWithRoot(root)));

test("Captain starters migrate instructions and memories once", () =>
  run(
    Effect.gen(function* () {
      const drive = yield* DriveService;
      const dir = yield* drive.ensureCaptainDrive("c", {
        name: "Ops",
        instructionsMd: "Check logs",
        legacyMemories: [{ title: "Build", content: "Use Bun" }],
      });
      expect(dir).toBe(path.join(root, "captains/c"));
      expect((yield* drive.readFile("captain", "c", "AGENTS.md")).content).toContain("Check logs");
      expect((yield* drive.readFile("captain", "c", "NOTES.md")).content).toContain("Use Bun");
      const entries = yield* drive.listEntries("captain", "c");
      expect(entries.map((e) => e.path)).toEqual([
        "AGENTS.md",
        "CREW.md",
        "DIGEST.md",
        "handoffs",
        "NOTES.md",
        "pages",
        "reports",
        "skills",
      ]);
      yield* drive.writeFile("captain", "c", "CREW.md", "Custom");
      yield* drive.ensureCaptainDrive("c", { name: "Ops" });
      expect((yield* drive.readFile("captain", "c", "CREW.md")).content).toBe("Custom");
      expect(yield* drive.listRevisions("captain", "c")).toHaveLength(2);
    }),
  ));

test("nested file edits, no-op, deletion and forward restore", () =>
  run(
    Effect.gen(function* () {
      const d = yield* DriveService;
      const p = "pages/[a].md";
      expect(yield* d.listRevisions("project", "p")).toEqual([]);
      const first = yield* d.writeFile("project", "p", p, "one", "First");
      expect(
        (yield* d.listEntries("project", "p", undefined, true)).map((entry) => entry.path),
      ).toEqual(["pages", p]);
      expect((yield* d.listEntries("project", "p", "pages"))[0]).toMatchObject({
        path: p,
        kind: "file",
        sizeBytes: 3,
      });
      yield* d.writeFile("project", "p", p, "one");
      yield* d.writeFile("project", "p", p, "two");
      yield* d.deleteFile("project", "p", p);
      expect(yield* d.listEntries("project", "p", "pages")).toEqual([]);
      const history = yield* d.listRevisions("project", "p");
      expect(history).toHaveLength(3);
      expect(history[2]).toMatchObject({
        id: first.revisionId,
        author: "Scuttle Drive",
        message: "First",
        changedPaths: ["projects/p/" + p],
      });
      expect(yield* d.readFileAtRevision("project", "p", first.revisionId!, p)).toEqual({
        ...first,
        revisionId: history[2]!.id,
        updatedAt: history[2]!.timestamp,
      });
      for (const [id, file] of [
        ["HEAD", p],
        ["--help", p],
        [history[0]!.id, p],
        [first.revisionId!, "pages"],
        [first.revisionId!, "../p/" + p],
        [first.revisionId!, "/absolute"],
      ] as const) {
        expect(yield* Effect.flip(d.readFileAtRevision("project", "p", id, file))).toBeInstanceOf(
          DriveError,
        );
      }
      expect(yield* d.listEntries("project", "p", "pages")).toEqual([]);
      const restored = yield* d.restoreRevision("project", "p", first.revisionId!, p);
      expect(restored.message).toContain("Restore");
      expect(yield* d.readFile("project", "p", p)).toMatchObject({
        content: "one",
        revisionId: restored.id,
      });
      expect((yield* d.listRevisions("project", "p")).slice(1)).toEqual(history);
    }),
  ));

test("scope restore removes later additions and preserves other scopes", () =>
  run(
    Effect.gen(function* () {
      const d = yield* DriveService;
      const first = yield* d.writeFile("automation", "job", "PROMPT.md", "before");
      yield* d.writeFile("automation", "job", "state.md", "later");
      yield* d.writeFile("automation", "job", "PROMPT.md", "after");
      yield* d.writeFile("automation", "other", "state.md", "keep");
      yield* d.restoreRevision("automation", "job", first.revisionId!);
      expect((yield* d.readFile("automation", "job", "PROMPT.md")).content).toBe("before");
      expect((yield* d.readFile("automation", "other", "state.md")).content).toBe("keep");
      expect(yield* d.listEntries("automation", "job")).toHaveLength(1);
    }),
  ));

test("digest falls back in order", () =>
  run(
    Effect.gen(function* () {
      const d = yield* DriveService;
      expect(yield* d.readDigest("c")).toBeNull();
      for (const p of ["NOTES.md", "ONGOING.md", "DIGEST.md"]) {
        yield* d.writeFile("captain", "c", p, p);
        expect(yield* d.readDigest("c")).toMatchObject({ path: p, content: p });
      }
    }),
  ));

test("crew context includes absolute paths even when truncated", () =>
  run(
    Effect.gen(function* () {
      const d = yield* DriveService;
      yield* d.writeFile("global", "", "AGENTS.md", "global rules");
      yield* d.writeFile("project", "p", "AGENTS.md", "project rules");
      yield* d.writeFile("captain", "c", "CREW.md", "crew rules");
      yield* d.writeFile("captain", "c", "AGENTS.md", "captain only");
      const input = { projectId: "p", captainThreadId: "c" };
      const crew = yield* d.resolveEffectiveCrewContext(input);
      expect(crew.context).toMatch(/global rules.*project rules.*crew rules/s);
      expect(crew.context).not.toContain("captain only");
      expect(crew.paths.every(path.isAbsolute)).toBe(true);
      expect(
        (yield* d.resolveEffectiveCrewContext({ ...input, forCaptain: true })).context,
      ).toContain("captain only");
      expect(yield* d.resolveEffectiveCrewContext({ ...input, maxChars: 10 })).toEqual({
        context: crew.context.slice(0, 10),
        paths: crew.paths,
      });
    }),
  ));

test("invalid paths and symlink escapes fail with DriveError", () =>
  run(
    Effect.gen(function* () {
      const d = yield* DriveService;
      fs.mkdirSync(path.join(root, "global"));
      fs.symlinkSync(root, path.join(root, "global/link"), "junction");
      for (const p of [
        "",
        "../x",
        "a/../b",
        ".git/config",
        "a/.GIT/config",
        "/absolute",
        "C:\\abs",
        "bad\0name",
        "link/x",
      ]) {
        expect(yield* Effect.flip(d.writeFile("global", "", p, "x"))).toBeInstanceOf(DriveError);
      }
      expect(yield* Effect.flip(d.listEntries("project", "../global"))).toBeInstanceOf(DriveError);
      expect(yield* Effect.flip(d.restoreRevision("global", "", "--help"))).toBeInstanceOf(
        DriveError,
      );
    }),
  ));

test("restoring unchanged content returns the new commit", () =>
  run(
    Effect.gen(function* () {
      const d = yield* DriveService;
      const first = yield* d.writeFile("global", "", "AGENTS.md", "rules");
      const restored = yield* d.restoreRevision("global", "", first.revisionId!, "AGENTS.md");
      expect(restored.id).not.toBe(first.revisionId);
      expect(restored.changedPaths).toEqual([]);
      expect(restored.message).toContain("Restore");
    }),
  ));

test("an unrelated snapshot cannot erase a newer scope", () =>
  run(
    Effect.gen(function* () {
      const d = yield* DriveService;
      const other = yield* d.writeFile("project", "a", "notes", "earlier");
      yield* d.writeFile("project", "b", "notes", "keep");
      expect(
        yield* Effect.flip(d.restoreRevision("project", "b", other.revisionId!)),
      ).toBeInstanceOf(DriveError);
      expect((yield* d.readFile("project", "b", "notes")).content).toBe("keep");
    }),
  ));
