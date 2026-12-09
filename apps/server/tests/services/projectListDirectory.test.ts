import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

const listDirectory = (path: string, options?: { readonly includeFiles?: boolean }) => {
  const configLayer = ServerConfig.layer({ dbPath: ":memory:" });
  const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
  const deps = Layer.mergeAll(sqliteLayer, GitService.layer, EventBus.layer);
  const layer = ProjectService.layer.pipe(Layer.provide(deps));
  const program = Effect.gen(function* () {
    const projects = yield* ProjectService.ProjectService;
    return yield* projects.listDirectory(path, options);
  });

  return Effect.runPromise(program.pipe(Effect.provide(layer)));
};

const makeTree = () => {
  const root = dirs.make("scuttle-list-dir-");
  NodeFS.mkdirSync(NodePath.join(root, "plain"));
  NodeFS.mkdirSync(NodePath.join(root, "repo", ".git"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(root, ".hidden"));
  NodeFS.mkdirSync(NodePath.join(root, "node_modules"));
  NodeFS.writeFileSync(NodePath.join(root, "notes.txt"), "x");

  return root;
};

describe("ProjectService.listDirectory", () => {
  it("lists visible folders with git repositories first", async () => {
    const root = makeTree();

    const listing = await listDirectory(root);

    expect(listing.path).toBe(root);
    expect(listing.entries.map((entry) => [entry.name, entry.isGitRepo])).toEqual([
      ["repo", true],
      ["node_modules", false],
      ["plain", false],
    ]);
  });

  it("adds files and skips ignored folders when files are requested", async () => {
    const root = makeTree();

    const listing = await listDirectory(root, { includeFiles: true });

    expect(listing.entries.map((entry) => [entry.name, entry.kind])).toEqual([
      ["repo", "directory"],
      ["plain", "directory"],
      ["notes.txt", "file"],
    ]);
  });

  it("fails with a clear error when the path is not a directory", async () => {
    const root = makeTree();

    await expect(listDirectory(NodePath.join(root, "notes.txt"))).rejects.toThrow(
      /Directory not found/,
    );
    await expect(listDirectory(NodePath.join(root, "missing"))).rejects.toThrow(
      /Directory not found/,
    );
  });
});
