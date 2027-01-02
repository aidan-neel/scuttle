import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ExternalSkill } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as SkillService from "../../src/services/SkillService.ts";
import { checkoutToCopy, copyRestOfCheckout } from "../../src/services/skills/externalSkillCopy.ts";
import * as ExternalSkills from "../../src/services/skills/ExternalSkillsService.ts";
import { syncLocalHarnesses } from "../../src/services/skills/harnessSync.ts";
import { readHarnessSyncSource } from "../../src/services/skills/harnessSource.ts";
import { gitSync, makeRepoWithLocalOrigin } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const skillMd = (body: string) =>
  `---\nname: release-notes\ndescription: Draft release notes.\n---\n${body}\n`;

const HOUR_MS = 60 * 60 * 1000;

describe("external skills", () => {
  const temp = useTempDirs();

  const makeWorld = () => {
    const root = temp.make("scuttle-external-skills-");
    const { repo, origin } = makeRepoWithLocalOrigin(root, "release-notes");
    const publish = (files: Readonly<Record<string, string>>) => {
      for (const [file, content] of Object.entries(files)) {
        NodeFS.writeFileSync(NodePath.join(repo, file), content);
      }
      gitSync(repo, "add", "-A");
      gitSync(repo, "commit", "-m", "update");
      gitSync(repo, "push", "origin", "HEAD:main");
      return gitSync(repo, "rev-parse", "HEAD");
    };
    const first = publish({ "SKILL.md": skillMd("v1") });
    const homeDir = NodePath.join(root, "home");
    NodeFS.mkdirSync(NodePath.join(homeDir, ".claude"), { recursive: true });
    const clock = { now: new Date("2026-12-31T08:00:00.000Z") };
    const config = ServerConfig.layer(
      ServerConfig.defaultServerConfig({
        dbPath: ":memory:",
        dataDir: NodePath.join(root, "data"),
        agentSkillDirs: [NodePath.join(homeDir, ".claude", "skills")],
      }),
    );
    const sqlite = Sqlite.layer.pipe(Layer.provide(config));
    const skills = SkillService.layer.pipe(Layer.provide([config, sqlite, EventBus.layer]));
    const layer = ExternalSkills.layer({ homeDir, now: () => clock.now }).pipe(
      Layer.provideMerge(Layer.mergeAll(config, sqlite, skills)),
    );

    return {
      origin,
      source: { repoUrl: origin, id: "release-notes" },
      homeDir,
      publish,
      first,
      checkout: NodePath.join(root, "data", "external-skills", "release-notes"),
      advanceHours: (hours: number) => {
        clock.now = new Date(clock.now.getTime() + hours * HOUR_MS);
      },
      run: <A, E>(
        body: (
          external: ExternalSkills.ExternalSkillsService["Service"],
        ) => Effect.Effect<A, E, Layer.Success<typeof layer>>,
      ) =>
        Effect.runPromise(
          ExternalSkills.ExternalSkillsService.pipe(
            Effect.flatMap(body),
            Effect.provide(layer),
            Effect.scoped,
          ),
        ),
    };
  };

  const only = (skills: ReadonlyArray<ExternalSkill>) => skills[0]!;

  test("clones a repository into the catalog as an external skill", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        const added = yield* external.add(world.source);

        expect(added).toEqual({
          id: "release-notes",
          repoUrl: world.origin,
          branch: "main",
          activation: "slash",
          autoUpdate: true,
          checkIntervalHours: 24,
          pinnedCommit: null,
          commit: world.first,
          path: world.checkout,
          lastCheckedAt: "2026-12-31T08:00:00.000Z",
          state: { kind: "current" },
        });
        const catalog = yield* (yield* SkillService.SkillService).list();
        expect(catalog.find((skill) => skill.id === "release-notes")).toMatchObject({
          source: "external",
          command: "/scuttle:release-notes",
          hidden: true,
        });
      }),
    );
  });

  test("takes its name from the repository when none is given", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        const added = yield* external.add({ repoUrl: world.origin });

        expect(added.id).toBe("release-notes-origin");
      }),
    );
  });

  test("rejects unsafe sources before running git", async () => {
    const world = makeWorld();
    const inputs = [
      { repoUrl: "ext::sh -c whoami" },
      { repoUrl: "--upload-pack=whoami" },
      { repoUrl: "file:///etc" },
      { repoUrl: "https://user:token@example.com/owner/repo" },
      { repoUrl: world.origin, branch: "--force" },
      { repoUrl: world.origin, branch: "a..b" },
      { repoUrl: world.origin, id: "../escape" },
      { repoUrl: world.origin, id: "Not Kebab" },
    ];

    await world.run((external) =>
      Effect.gen(function* () {
        for (const input of inputs) {
          const error = yield* Effect.flip(external.add(input));
          expect([input, error.reason]).toEqual([input, "invalid"]);
          expect(error.detail).not.toContain("token@");
        }
        expect(yield* external.list()).toEqual([]);
      }),
    );
  });

  test("leaves nothing behind when the repository has no usable SKILL.md", async () => {
    const world = makeWorld();
    world.publish({ "SKILL.md": "no frontmatter" });

    await world.run((external) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(external.add(world.source));

        expect(error.reason).toBe("invalid");
        expect(NodeFS.existsSync(world.checkout)).toBe(false);
        expect(NodeFS.readdirSync(NodePath.join(world.checkout, "..", ".staging"))).toEqual([]);
        expect(yield* external.list()).toEqual([]);
      }),
    );
  });

  test("refuses a name that is already taken", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);

        const error = yield* Effect.flip(external.add(world.source));

        expect(error.reason).toBe("conflict");
      }),
    );
  });

  test("fast-forwards to the newest commit when checked", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);
        const second = world.publish({ "SKILL.md": skillMd("v2") });

        const checked = yield* external.check("release-notes");

        expect(checked).toMatchObject({ commit: second, state: { kind: "current" } });
        expect(NodeFS.readFileSync(NodePath.join(world.checkout, "SKILL.md"), "utf8")).toContain(
          "v2",
        );
      }),
    );
  });

  test("never updates over local edits, even when forced", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);
        world.publish({ "SKILL.md": skillMd("v2") });
        NodeFS.writeFileSync(NodePath.join(world.checkout, "SKILL.md"), skillMd("mine"));
        NodeFS.writeFileSync(NodePath.join(world.checkout, "notes.md"), "mine");

        const error = yield* Effect.flip(external.check("release-notes", { force: true }));

        expect(error.reason).toBe("dirty");
        expect(NodeFS.readFileSync(NodePath.join(world.checkout, "SKILL.md"), "utf8")).toContain(
          "mine",
        );
        expect(only(yield* external.list())).toMatchObject({
          commit: world.first,
          state: { kind: "dirty", changedFiles: ["SKILL.md", "notes.md"] },
        });
      }),
    );
  });

  test("goes back to the last good commit when an update breaks the skill", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);
        world.publish({ "SKILL.md": "broken" });

        const error = yield* Effect.flip(external.check("release-notes"));

        expect(error.reason).toBe("invalid");
        expect(gitSync(world.checkout, "rev-parse", "HEAD")).toBe(world.first);
        expect(only(yield* external.list()).state.kind).toBe("error");
      }),
    );
  });

  test("refuses a rewritten branch and a checkout moved to another branch or origin", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);

        gitSync(world.checkout, "checkout", "-q", "-b", "other");
        const wrongBranch = yield* Effect.flip(external.check("release-notes"));
        gitSync(world.checkout, "checkout", "-q", "main");
        gitSync(world.checkout, "remote", "set-url", "origin", "https://example.com/a/b");
        const wrongOrigin = yield* Effect.flip(external.check("release-notes"));
        gitSync(world.checkout, "remote", "set-url", "origin", world.origin);
        const repo = NodePath.join(NodePath.dirname(world.homeDir), "release-notes");
        gitSync(repo, "commit", "--amend", "-m", "rewritten");
        gitSync(repo, "push", "--force", "origin", "HEAD:main");
        const rewritten = yield* Effect.flip(external.check("release-notes"));

        expect([wrongBranch.reason, wrongOrigin.reason, rewritten.reason]).toEqual([
          "conflict",
          "conflict",
          "git-failed",
        ]);
        expect(gitSync(world.checkout, "rev-parse", "HEAD")).toBe(world.first);
      }),
    );
  });

  test("background checks wait for the interval", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add({ ...world.source, checkIntervalHours: 6 });
        const second = world.publish({ "SKILL.md": skillMd("v2") });

        world.advanceHours(5);
        yield* external.checkDue();
        const early = only(yield* external.list());
        world.advanceHours(1);
        yield* external.checkDue();
        const due = only(yield* external.list());

        expect([early.commit, due.commit]).toEqual([world.first, second]);
        expect(due.lastCheckedAt).toBe("2026-12-31T14:00:00.000Z");
      }),
    );
  });

  test("background checks only report an update when auto-update is off", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add({ ...world.source, autoUpdate: false });
        const second = world.publish({ "SKILL.md": skillMd("v2") });

        world.advanceHours(24);
        yield* external.checkDue();

        expect(only(yield* external.list())).toMatchObject({
          commit: world.first,
          state: { kind: "update-available", commit: second },
        });
      }),
    );
  });

  test("a pin holds the commit until it is forced or released", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);
        const pinned = yield* external.update("release-notes", { pinned: true });
        const second = world.publish({ "SKILL.md": skillMd("v2") });

        world.advanceHours(48);
        yield* external.checkDue();
        const held = yield* external.check("release-notes");
        const forced = yield* external.check("release-notes", { force: true });
        const released = yield* external.update("release-notes", { pinned: false });

        expect(pinned.pinnedCommit).toBe(world.first);
        expect(held).toMatchObject({
          commit: world.first,
          state: { kind: "update-available", commit: second },
        });
        expect(forced).toMatchObject({ commit: second, pinnedCommit: second });
        expect(released.pinnedCommit).toBeNull();
      }),
    );
  });

  test("clones a deleted checkout again on the next check", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);
        NodeFS.rmSync(world.checkout, { recursive: true, force: true });
        expect(only(yield* external.list()).state).toEqual({ kind: "missing" });

        const restored = yield* external.check("release-notes");

        expect(restored).toMatchObject({ commit: world.first, state: { kind: "current" } });
      }),
    );
  });

  test("always-on activation shows in the catalog right away", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);

        yield* external.update("release-notes", { activation: "always" });

        const catalog = yield* (yield* SkillService.SkillService).list();
        expect(catalog.find((skill) => skill.id === "release-notes")?.hidden).toBe(false);
      }),
    );
  });

  test("a first edit copies the other files, without git data and without undoing the edit", async () => {
    const world = makeWorld();
    world.publish({ "CHECKLIST.md": "- tag" });

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);
        const { db } = yield* Sqlite.SqliteDatabase;
        const { personalSkillsDir } = yield* ServerConfig.ServerConfig;
        const copy = NodePath.join(personalSkillsDir, "release-notes");
        const checkout = checkoutToCopy(db, personalSkillsDir, "release-notes");
        NodeFS.mkdirSync(copy, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(copy, "SKILL.md"), skillMd("mine"));

        copyRestOfCheckout(checkout!, copy);

        expect(NodeFS.readdirSync(copy).toSorted()).toEqual(
          NodeFS.readdirSync(world.checkout)
            .filter((name) => name !== ".git")
            .toSorted(),
        );
        expect(NodeFS.existsSync(NodePath.join(copy, "CHECKLIST.md"))).toBe(true);
        expect(NodeFS.readFileSync(NodePath.join(copy, "SKILL.md"), "utf8")).toBe(skillMd("mine"));
        expect(checkoutToCopy(db, personalSkillsDir, "release-notes")).toBeNull();
      }),
    );
  });

  test("an explicit harness folder preserves a synced Git skill's activation and removal", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);
        const { db } = yield* Sqlite.SqliteDatabase;
        const { personalSkillsDir } = yield* ServerConfig.ServerConfig;
        const dirs = { personalDir: personalSkillsDir, homeDir: world.homeDir };
        const skills = yield* SkillService.SkillService;
        const installed = yield* skills.list();
        syncLocalHarnesses(readHarnessSyncSource(db, dirs, installed));
        const linkDir = NodePath.join(world.homeDir, ".claude", "skills");
        expect(NodeFS.readdirSync(linkDir)).toEqual(["release-notes"]);
        const sources = yield* skills.updateSources({ extraDirs: [linkDir] });
        expect(sources.errors).toEqual([]);
        const synced = (yield* skills.list()).find((skill) => skill.id === "release-notes");
        expect(synced).toMatchObject({ source: "external", hidden: true });
        expect(synced?.importedFromAgent).toBeUndefined();

        const left = yield* external.remove("release-notes", { force: false });

        expect(left).toEqual([]);
        expect(NodeFS.existsSync(world.checkout)).toBe(false);
        expect(NodeFS.readdirSync(linkDir)).toEqual([]);
        const catalog = yield* (yield* SkillService.SkillService).list();
        expect(catalog.some((skill) => skill.id === "release-notes")).toBe(false);
      }),
    );
  });

  test("removing local edits needs force", async () => {
    const world = makeWorld();

    await world.run((external) =>
      Effect.gen(function* () {
        yield* external.add(world.source);
        NodeFS.writeFileSync(NodePath.join(world.checkout, "notes.md"), "mine");

        const error = yield* Effect.flip(external.remove("release-notes", { force: false }));
        expect(error.reason).toBe("dirty");
        expect(NodeFS.existsSync(NodePath.join(world.checkout, "notes.md"))).toBe(true);

        yield* external.remove("release-notes", { force: true });
        expect(NodeFS.existsSync(world.checkout)).toBe(false);
      }),
    );
  });
});
