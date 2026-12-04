import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as NodePath from "node:path";
import { type ServerPushEvent, SkillSettings } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as SkillService from "../../src/services/SkillService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { runApp, SONNET_4_5 } from "../support/appRun.ts";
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

const decodeSettings = Schema.decodeUnknownSync(SkillSettings);
const decodeWorkspaceSettings = Schema.decodeUnknownSync(
  Schema.Struct({ skillSettings: SkillSettings }),
);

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

describe("skill settings", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("default to off and keep the opt-in prompt resolved once enabled or dismissed", async () => {
    await runApp((events) =>
      Effect.gen(function* () {
        const skills = yield* SkillService.SkillService;
        expect(yield* skills.getSettings()).toEqual({ enabled: false, optInPromptResolved: false });

        const workspace = yield* api("/api/workspace");
        expect(decodeWorkspaceSettings(workspace.body).skillSettings).toEqual({
          enabled: false,
          optInPromptResolved: false,
        });

        const dismissed = yield* api("/api/skill-settings", "PATCH", { optInPromptResolved: true });
        expect(decodeSettings(dismissed.body)).toEqual({
          enabled: false,
          optInPromptResolved: true,
        });

        const rejected = yield* api("/api/skill-settings", "PATCH", { optInPromptResolved: false });
        expect(rejected.status).toBe(400);

        const enabled = yield* api("/api/skill-settings", "PATCH", { enabled: true });
        expect(decodeSettings(enabled.body)).toEqual({ enabled: true, optInPromptResolved: true });
        expect(events).toContainEqual({
          kind: "skills.settings.updated",
          settings: { enabled: true, optInPromptResolved: true },
        });

        const off = yield* api("/api/skill-settings", "PATCH", { enabled: false });
        expect(decodeSettings(off.body)).toEqual({ enabled: false, optInPromptResolved: true });
      }),
    );
  });

  it("resolve the opt-in prompt when skills are turned on directly", async () => {
    await runApp(() =>
      Effect.gen(function* () {
        const skills = yield* SkillService.SkillService;
        yield* skills.updateSettings({ enabled: true });
        const settings = yield* skills.updateSettings({ enabled: false });
        expect(settings).toEqual({ enabled: false, optInPromptResolved: true });
      }),
    );
  });

  it("inject skills into turns only while they are enabled", async () => {
    const turns: HarnessTurnInput[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      turns.push(input);
      return { finalText: "Done." };
    });
    const dir = temp.make("scuttle-skill-gate-");

    await runApp(
      (events) =>
        Effect.gen(function* () {
          const skills = yield* SkillService.SkillService;
          const threads = yield* ThreadService.ThreadService;
          const project = yield* (yield* ProjectService.ProjectService).create({
            path: dir,
            name: "skill-gate",
          });
          const created = yield* threads.create({
            projectId: project.id,
            prompt: "/scuttle:go while off",
            runtime: "local",
            branch: "main",
            modelSelection: SONNET_4_5,
          });
          yield* waitCompleted(events, "/scuttle:go while off");

          yield* skills.updateSettings({ enabled: true });
          yield* threads.sendTurn(created.thread.id, { prompt: "/scuttle:go while on" });
          yield* waitCompleted(events, "/scuttle:go while on");

          yield* skills.updateSettings({ enabled: false });
          yield* threads.sendTurn(created.thread.id, { prompt: "/scuttle:go off again" });
          yield* waitCompleted(events, "/scuttle:go off again");
        }),
      makeAppLayer({ dbPath: ":memory:", skillsRoot: VENDORED_ROOT }),
    );

    const [off, on, offAgain] = turns;
    expect(turns).toHaveLength(3);
    expect(off?.prompt).not.toContain("<scuttle_skill");
    expect(off?.extraEnv?.SCUTTLE_SKILLS_DIR).toBeUndefined();
    expect(on?.prompt).toContain('<scuttle_skill command="/scuttle:go"');
    expect(on?.extraEnv?.SCUTTLE_SKILLS_DIR).toBe(VENDORED_ROOT);
    expect(offAgain?.prompt).not.toContain("<scuttle_skill");
    expect(offAgain?.extraEnv?.SCUTTLE_SKILLS_DIR).toBeUndefined();
  });
});
