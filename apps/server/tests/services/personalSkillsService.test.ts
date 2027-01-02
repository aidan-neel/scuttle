import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { type ServerPushEvent, SkillSourcesState } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as SkillService from "../../src/services/SkillService.ts";
import { harnessSkillDirs } from "../../src/services/skills/harnessSpecs.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { runApp, SONNET_4_5, startThread } from "../support/appRun.ts";
import { linkDir } from "../support/platform.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const VENDORED_ROOT = NodePath.resolve(import.meta.dir, "../../../../vendor/astack");

const api = (path: string, method = "GET", body?: unknown) =>
  Effect.flatMap(
    handleApiRequest(
      new Request(`http://127.0.0.1${path}`, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      }),
      new URL(`http://127.0.0.1${path}`),
    ),
    (res) => Effect.promise(async () => ({ status: res?.status, body: await res?.json() })),
  );

const decodeSources = Schema.decodeUnknownSync(SkillSourcesState);

const writeSkill = (root: string, id: string, description: string) => {
  NodeFS.mkdirSync(NodePath.join(root, id), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(root, id, "SKILL.md"),
    `---\nname: ${id}\ndescription: ${description}\n---\n\nDo the ${id} thing.\n`,
  );
};

const waitCompleted = (events: ReadonlyArray<ServerPushEvent>, prompt: string) =>
  Effect.promise(async () => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const done = events.some(
        (e) =>
          e.kind === "turn.upserted" &&
          e.turn.userMessage === prompt &&
          e.turn.status === "completed",
      );
      if (done) return;
      await Bun.sleep(15);
    }
    throw new Error(`Timed out waiting for turn "${prompt}".`);
  });

describe("SkillService personal sources", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("resolves a newly linked agent skill on the next turn without a manual rescan", async () => {
    const turns: HarnessTurnInput[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      turns.push(input);
      return { finalText: "Done." };
    });
    const home = temp.make("scuttle-agent-home-");
    const project = temp.make("scuttle-project-");
    const source = NodePath.join(home, "astack", "skills");
    const installed = NodePath.join(home, ".agents", "skills");
    writeSkill(source, "hill", "Local hill.");
    NodeFS.mkdirSync(installed, { recursive: true });
    await runApp(
      (events) =>
        Effect.gen(function* () {
          const skills = yield* SkillService.SkillService;
          yield* skills.updateSettings({ enabled: true });
          expect((yield* skills.resolveInvocation("/hill"))?.skill.source).toBe("vendored");
          linkDir(NodePath.join(source, "hill"), NodePath.join(installed, "hill"));
          yield* startThread(project, "agent-skills", "/hill run");
          yield* waitCompleted(events, "/hill run");
        }),
      makeAppLayer({
        dbPath: ":memory:",
        skillsRoot: VENDORED_ROOT,
        agentSkillDirs: harnessSkillDirs(home, {}),
      }),
    );
    expect(turns[0]?.prompt).toContain('source="personal"');
    expect(turns[0]?.prompt).toContain(
      NodeFS.realpathSync(NodePath.join(source, "hill", "SKILL.md")),
    );
  });

  it("adds extra folders, rescans, and reports bad skills over HTTP", async () => {
    const personalDir = NodePath.join(temp.make("scuttle-home-"), "skills");
    const extra = temp.make("scuttle-extra-");
    writeSkill(extra, "notes", "Take notes.");
    NodeFS.mkdirSync(NodePath.join(extra, "broken"));

    await runApp(
      (events) =>
        Effect.gen(function* () {
          const initial = decodeSources((yield* api("/api/skill-sources")).body);
          expect(initial).toEqual({ personalDir, extraDirs: [], errors: [] });
          expect(NodeFS.existsSync(personalDir)).toBe(true);

          const relative = yield* api("/api/skill-sources", "PUT", { extraDirs: ["skills"] });
          expect(relative.status).toBe(400);

          const updated = yield* api("/api/skill-sources", "PUT", { extraDirs: [extra] });
          expect(updated.status).toBe(200);
          expect(decodeSources(updated.body).errors).toEqual([
            { path: NodePath.join(extra, "broken"), reason: "Add a SKILL.md file to this folder." },
          ]);
          const listed = yield* (yield* SkillService.SkillService).list();
          expect(listed.find((skill) => skill.id === "notes")?.source).toBe("personal");

          writeSkill(personalDir, "go", "My go.");
          yield* api("/api/skill-sources/rescan", "POST");
          const catalogEvent = events.findLast((e) => e.kind === "skills.catalog.updated");
          const go = catalogEvent?.kind === "skills.catalog.updated" ? catalogEvent.skills : [];
          expect(go.find((skill) => skill.id === "go")).toMatchObject({
            source: "personal",
            overridesBuiltIn: true,
          });
        }),
      makeAppLayer({
        dbPath: ":memory:",
        skillsRoot: VENDORED_ROOT,
        personalSkillsDir: personalDir,
      }),
    );
  });

  it("delivers a personal skill to a launched turn in place of the bundled one", async () => {
    const turns: HarnessTurnInput[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      turns.push(input);
      return { finalText: "Done." };
    });
    const personalDir = temp.make("scuttle-personal-");
    const extra = temp.make("scuttle-extra-");
    writeSkill(personalDir, "go", "My own go.");
    writeSkill(extra, "release", "Cut a release.");
    const project = temp.make("scuttle-skill-project-");

    await runApp(
      (events) =>
        Effect.gen(function* () {
          const skills = yield* SkillService.SkillService;
          yield* skills.updateSettings({ enabled: true });
          yield* skills.updateSources({ extraDirs: [extra] });
          const threads = yield* ThreadService.ThreadService;
          const created = yield* threads.create({
            projectId: (yield* (yield* ProjectService.ProjectService).create({
              path: project,
              name: "personal-skills",
            })).id,
            prompt: "/scuttle:go ship it",
            runtime: "local",
            branch: "main",
            modelSelection: SONNET_4_5,
          });
          yield* waitCompleted(events, "/scuttle:go ship it");
          yield* threads.sendTurn(created.thread.id, { prompt: "$release v2" });
          yield* waitCompleted(events, "$release v2");
        }),
      makeAppLayer({
        dbPath: ":memory:",
        skillsRoot: VENDORED_ROOT,
        personalSkillsDir: personalDir,
      }),
    );

    const [go, release] = turns;
    const goPath = NodePath.join(NodeFS.realpathSync(personalDir), "go", "SKILL.md");
    expect(go?.prompt).toContain(`<scuttle_skill command="/scuttle:go" name="go"`);
    expect(go?.prompt).toContain('source="personal"');
    expect(go?.prompt).toContain(`Read and follow the skill instructions at \`${goPath}\`.`);
    expect(go?.prompt).not.toContain(`${VENDORED_ROOT}/skills/go/SKILL.md`);
    expect(release?.prompt).toContain('<scuttle_skill command="/scuttle:release"');
    expect(release?.prompt).toContain("v2");
  });
});
