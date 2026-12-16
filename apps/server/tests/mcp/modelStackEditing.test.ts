import { describe, expect, it, spyOn } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import { listSessionTools, searchTools } from "../../src/mcp/sessionTools.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import { ModelTierService } from "../../src/services/ModelTierService.ts";
import { ProviderService } from "../../src/services/ProviderService.ts";
import { useSharedApp } from "../support/sharedApp.ts";

const get = "scuttle_model_stack_get";
const update = "scuttle_model_stack_update";
const global = { kind: "global" };
const selection = (model: string) =>
  ({
    providerId: ProviderId.make("gateway"),
    providerKind: "opencode",
    model,
    effort: "high",
  }) as const;
const gpt = selection("gpt-a");
const claude = selection("claude-b");
const gemini = selection("gemini-c");
const second = selection("gpt-d");
const role = { key: "custom:docs", name: "Docs", description: "Write guides", selection: gpt };

describe("model stack MCP", () => {
  const app = useSharedApp("stack-edit-", { inMemoryDb: true });
  const setup = async () => {
    const { project, agent } = await app.run(app.newProjectAgent("stack"));
    const providers = await app.run(ProviderService);
    const tiers = await app.run(ModelTierService);
    await app.run(tiers.setScope({ kind: "global" }, {}));
    await app.run(tiers.setEnabled(false));
    spyOn(providers, "listSnapshots").mockReturnValue(
      Effect.succeed([
        {
          id: gpt.providerId,
          kind: gpt.providerKind,
          enabled: true,
          name: "Gateway",
          status: "ready",
          binaryPath: "",
          launchArgs: "",
          checkedAt: new Date().toISOString(),
          models: [gpt, claude, gemini, second].map(({ model }) => ({
            slug: model,
            name: model,
            efforts: ["low", "high"],
          })),
        },
      ]),
    );
    const deps = await app.run(buildScuttleMcpDeps);
    const session = {
      threadId: agent.primaryThreadId,
      projectId: project.id,
      agentId: agent.id,
      createdAt: 0,
      lastSeenAt: 0,
    };
    const call = (change: unknown) => deps.dispatchExtension(update, { change }, session);
    return {
      session,
      deps,
      call,
      edit: (scope: unknown, edit: unknown) => call({ scope, edit }),
      read: () => app.run(tiers.getAll()),
      projectScope: { kind: "project", projectId: project.id },
      agentScope: { kind: "agent", agentId: agent.id },
    };
  };

  it("discovers both tools lazily and reads IDs and saved overrides while off", async () => {
    const { session, deps, edit } = await setup();
    const found = searchTools(SCUTTLE_MCP_TOOLS, { query: "model stack" }).tools;
    for (const name of [get, update]) {
      expect(found.find((tool) => tool.name === name)?.inputSchema.type).toBe("object");
      expect(listSessionTools(SCUTTLE_MCP_TOOLS, session).some((tool) => tool.name === name)).toBe(
        false,
      );
    }
    await edit(global, { kind: "setRole", role: "worker", selection: gpt });
    expect(await deps.dispatchExtension(get, {}, session)).toMatchObject({
      handled: true,
      result: {
        current: { agentId: session.agentId, projectId: session.projectId },
        stack: { enabled: false, global: { medium: gpt } },
      },
    });
    await expect(deps.dispatchExtension(get, { unknown: true }, session)).rejects.toThrow();
  });

  it("toggles independently and restores inheritance after clearing or resetting a scope", async () => {
    const { edit, call, read, projectScope, agentScope, session } = await setup();
    await call({ enabled: true });
    await edit(global, { kind: "setRole", role: "medium", selection: gpt });
    await edit(projectScope, { kind: "setRole", role: "exploration", selection: claude });
    await edit(agentScope, { kind: "setRole", role: "nano", selection: gemini });
    await edit(agentScope, { kind: "setBudget", budget: "large" });
    expect(await read()).toMatchObject({
      enabled: true,
      global: { medium: gpt },
      projects: { [session.projectId]: { medium: claude } },
      agents: { [session.agentId]: { medium: gemini, budget: "large" } },
    });
    await edit(agentScope, { kind: "clear", role: "exploration" });
    expect((await read()).agents[session.agentId]).toEqual({ budget: "large" });
    await edit(agentScope, { kind: "resetScope" });
    await edit(projectScope, { kind: "resetScope" });
    await call({ enabled: false });
    const stack = await read();
    expect(stack.enabled).toBe(false);
    expect(stack.global.medium).toEqual(gpt);
    expect(stack.agents[session.agentId]).toBeUndefined();
    expect(stack.projects[session.projectId]).toBeUndefined();
  });

  it("upserts custom roles by key and clears just one", async () => {
    const { edit, read } = await setup();
    const other = { ...role, key: "custom:spec" };
    for (const item of [role, other, { ...role, selection: claude }])
      await edit(global, { kind: "setCustom", role: item });
    expect((await read()).global.customRoles).toEqual([{ ...role, selection: claude }, other]);
    await edit(global, { kind: "clear", role: role.key });
    expect((await read()).global.customRoles).toEqual([other]);
  });

  it("validates group size, distinct models, council vendors and effort before saving", async () => {
    const { edit, read } = await setup();
    const seats = (group: string, seats: unknown[]) =>
      edit(global, { kind: "setSeats", group, seats });
    await seats("panel", [gpt, second]);
    await seats("council", [gpt, claude, gemini]);
    await expect(seats("panel", [])).rejects.toThrow();
    await expect(seats("panel", [gpt])).rejects.toThrow(/2 to 6/);
    await expect(seats("panel", [gpt, gpt])).rejects.toThrow(/different model/);
    await expect(seats("council", [gpt, claude])).rejects.toThrow(/3 to 4/);
    await expect(seats("council", [gpt, second, claude])).rejects.toThrow(/vendor/);
    await expect(seats("council", [gpt, claude, { ...gemini, effort: "low" }])).rejects.toThrow(
      /High effort/,
    );
    expect((await read()).global).toEqual({ panel: [gpt, second], council: [gpt, claude, gemini] });
    await edit(global, { kind: "clear", role: "panel" });
    expect((await read()).global.panel).toBeUndefined();
  });

  it("rejects ambiguous, unsupported and unauthorized edits without writing", async () => {
    const { edit, read, call, deps, session } = await setup();
    for (const change of [
      { enabled: "true" },
      { enabled: true, scope: global, edit: { kind: "resetScope" } },
      { scope: { kind: "agent" }, edit: { kind: "resetScope" } },
    ])
      await expect(call(change)).rejects.toThrow();
    for (const scope of [
      { kind: "project", projectId: "missing" },
      { kind: "agent", agentId: "missing" },
    ])
      await expect(edit(scope, { kind: "resetScope" })).rejects.toThrow(/not found/);
    for (const invalid of [
      { providerId: "missing" },
      { providerKind: "codex" },
      { model: "unknown" },
      { effort: "max" },
      { effort: "invalid" },
      { extra: true },
    ])
      await expect(
        edit(global, { kind: "setRole", role: "coding", selection: { ...gpt, ...invalid } }),
      ).rejects.toThrow();
    await expect(
      edit(global, { kind: "setCustom", role: { ...role, key: "coding" } }),
    ).rejects.toThrow();
    await expect(edit(global, { kind: "clear", role: "unknown" })).rejects.toThrow();
    for (const invalid of [
      { threadId: "plain" },
      { delegationId: "worker" },
      { agentId: "another" },
      { projectId: "another" },
    ])
      await expect(
        deps.dispatchExtension(update, { change: { enabled: true } }, { ...session, ...invalid }),
      ).rejects.toThrow(/primary/);
    expect(await read()).toMatchObject({ enabled: false, global: {} });
  });
});
