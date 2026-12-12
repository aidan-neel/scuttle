import { expect, test } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  ModelTierConfig,
  type CustomModelRole,
  resolveEffectiveModelTiers,
  resolveModelForRole,
  formatResolvedModelTiers,
} from "../src/astack.ts";

const docs = (model: string): CustomModelRole => ({
  key: "custom:docs",
  name: "Docs",
  description: "Write API guides",
  selection: { providerId: ProviderId.make("claude"), providerKind: "claude", model },
});

test("custom roles merge by key, preserve unrelated roles and respect the stack switch", () => {
  const config = {
    enabled: true,
    global: {
      customRoles: [docs("global"), { ...docs("other"), key: "custom:tests", name: "Tests" }],
    },
    projects: { project: { customRoles: [docs("project")] } },
    agents: { bot: { customRoles: [docs("bot")] } },
  };
  const target = { projectId: "project", agentId: "bot" };
  const resolved = resolveEffectiveModelTiers(config, target);
  expect(resolveModelForRole(resolved, "custom:docs")?.model).toBe("bot");
  expect(resolveModelForRole(resolved, "custom:tests")?.model).toBe("other");
  expect(
    resolveModelForRole(resolveEffectiveModelTiers(config, { projectId: "project" }), "custom:docs")
      ?.model,
  ).toBe("project");
  expect(formatResolvedModelTiers(resolved)).toContain("Write API guides");
  const off = resolveEffectiveModelTiers({ ...config, enabled: false }, target);
  expect(resolveModelForRole(off, "custom:docs")).toBeUndefined();
  expect(formatResolvedModelTiers(off)).not.toContain("custom:docs");
});

test("legacy sizes and named roles resolve to the same scoped assignments", () => {
  const selection = docs("old").selection;
  for (const [old, name] of Object.entries({
    nano: "exploration",
    small: "verification",
    medium: "worker",
    large: "hard",
    max: "escalation",
    design: "design",
    xlarge: "xlarge",
  })) {
    const resolved = resolveEffectiveModelTiers({
      enabled: true,
      global: { [old]: selection },
      projects: {},
      agents: {},
    });
    expect(resolveModelForRole(resolved, name)).toEqual(selection);
    expect(resolveModelForRole(resolved, old)).toEqual(selection);
  }
});

test("wire input rejects duplicate keys, blank instructions and built-in collisions", () => {
  const valid = Schema.is(ModelTierConfig);
  const role = docs("model");
  expect(valid({ customRoles: [role] })).toBe(true);
  expect(valid({ customRoles: [role, role] })).toBe(false);
  expect(valid({ customRoles: [{ ...role, description: " " }] })).toBe(false);
  expect(valid({ customRoles: [{ ...role, key: "design" }] })).toBe(false);
});
