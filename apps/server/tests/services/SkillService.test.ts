import * as NodePath from "node:path";
import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as SkillService from "../../src/services/SkillService.ts";

const VENDORED_ROOT = NodePath.resolve(import.meta.dir, "../../../../vendor/astack");

describe("SkillService short and prefixed invocations", () => {
  const skills = SkillService.scanVendoredSkills(VENDORED_ROOT);

  test("looksLikeSkillInvocation accepts /scuttle:<id>, /skuttle:<id>, /<id>, and $<id>", () => {
    expect(SkillService.looksLikeSkillInvocation("/scuttle:go fix it")).toBe(true);
    expect(SkillService.looksLikeSkillInvocation("/skuttle:design polish")).toBe(true);
    expect(SkillService.looksLikeSkillInvocation("/go fix it")).toBe(true);
    expect(SkillService.looksLikeSkillInvocation("$go fix it")).toBe(true);
    expect(SkillService.looksLikeSkillInvocation("/go")).toBe(true);
    expect(SkillService.looksLikeSkillInvocation("$go")).toBe(true);
    expect(SkillService.looksLikeSkillInvocation("plain message")).toBe(false);
    expect(SkillService.looksLikeSkillInvocation("/Users/aidan/file.ts")).toBe(false);
  });

  test("matchSkillInvocation resolves /go, $go, and /scuttle:go while returning null for unknown commands", () => {
    const slashGo = SkillService.matchSkillInvocation(skills, "/go fix it");
    expect(slashGo?.skill.id).toBe("go");
    expect(slashGo?.remainder).toBe("fix it");

    const dollarGo = SkillService.matchSkillInvocation(skills, "$go fix it");
    expect(dollarGo?.skill.id).toBe("go");
    expect(dollarGo?.remainder).toBe("fix it");

    const bareGo = SkillService.matchSkillInvocation(skills, "$go");
    expect(bareGo?.skill.id).toBe("go");
    expect(bareGo?.remainder).toBe("");

    const prefixedGo = SkillService.matchSkillInvocation(skills, "/scuttle:go fix it");
    expect(prefixedGo?.skill.id).toBe("go");
    expect(prefixedGo?.remainder).toBe("fix it");

    expect(SkillService.matchSkillInvocation(skills, "/unknown-cmd")).toBeNull();
    expect(SkillService.matchSkillInvocation(skills, "$unknown-cmd fix it")).toBeNull();
    expect(SkillService.matchSkillInvocation(skills, "/nope")).toBeNull();
  });

  test("SkillService.resolveInvocation works through Effect layer", async () => {
    const configLayer = ServerConfig.layer({
      dbPath: ":memory:",
      port: 0,
      skillsRoot: VENDORED_ROOT,
    });
    const layer = SkillService.layer.pipe(
      Layer.provide(Sqlite.layer.pipe(Layer.provide(configLayer))),
      Layer.provide(EventBus.layer),
      Layer.provide(configLayer),
    );
    const resolved = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SkillService.SkillService;
        const a = yield* service.resolveInvocation("/go ship it");
        const b = yield* service.resolveInvocation("$go ship it");
        const c = yield* service.resolveInvocation("/nope");
        return { a, b, c };
      }).pipe(Effect.provide(layer)),
    );

    expect(resolved.a?.skill.id).toBe("go");
    expect(resolved.a?.remainder).toBe("ship it");
    expect(resolved.b?.skill.id).toBe("go");
    expect(resolved.b?.remainder).toBe("ship it");
    expect(resolved.c).toBeNull();
  });
});
