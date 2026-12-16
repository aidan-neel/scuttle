import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ModelStackSyncReport } from "../../cloud/ModelStackSyncService.ts";
import type { ModelTierService } from "../ModelTierService.ts";
import type { ProviderService } from "../ProviderService.ts";
import { listAgents, readAgentById, readAgentByPrimaryThreadId } from "./agentStore.ts";
import { notFound, toInvalidError } from "./errors.ts";

const Role = Schema.Literals([...new Set([...C.MODEL_TIER_SIZES, ...C.TASK_ROLES])]);
const Edit = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("setRole"), role: Role, selection: C.ModelSelection }),
  Schema.Struct({ kind: Schema.Literal("setCustom"), role: C.CustomModelRole }),
  Schema.Struct({
    kind: Schema.Literal("setSeats"),
    group: C.MultiSeatRole,
    seats: Schema.NonEmptyArray(C.ModelSelection),
  }),
  Schema.Struct({ kind: Schema.Literal("setBudget"), budget: C.ReasoningBudget }),
  Schema.Struct({
    kind: Schema.Literal("clear"),
    role: Schema.Union([Role, C.CustomRoleKey, C.MultiSeatRole, Schema.Literal("budget")]),
  }),
  Schema.Struct({ kind: Schema.Literal("resetScope") }),
]);
type Edit = typeof Edit.Type;

export const StackUpdate = Schema.Struct({
  change: Schema.Union([
    C.UpdateModelStackEnabledInput,
    Schema.Struct({ scope: C.ModelTierScope, edit: Edit }),
  ]),
});

const selections = (edit: Edit) => {
  switch (edit.kind) {
    case "setRole":
      return [edit.selection];
    case "setCustom":
      return [edit.role.selection];
    case "setSeats":
      return edit.seats;
    default:
      return [];
  }
};

const slot = (role: string): string => (C.isTaskRole(role) ? C.TASK_ROLE_KEYS[role] : role);

const applyEdit = (config: C.ModelTierConfig, edit: Edit): C.ModelTierConfig => {
  const normalized = C.normalizeModelTierConfig(config);
  switch (edit.kind) {
    case "resetScope":
      return {};
    case "setBudget":
      return { ...normalized, budget: edit.budget };
    case "setRole":
      return { ...normalized, [slot(edit.role)]: edit.selection };
    case "setSeats":
      return { ...normalized, [edit.group]: edit.seats };
    case "setCustom": {
      const roles = new Map(normalized.customRoles?.map((role) => [role.key, role]));
      roles.set(edit.role.key, edit.role);
      return { ...normalized, customRoles: [...roles.values()] };
    }
    case "clear": {
      if (edit.role.startsWith("custom:"))
        return {
          ...normalized,
          customRoles: normalized.customRoles?.filter((role) => role.key !== edit.role) ?? [],
        };
      return Object.fromEntries(
        Object.entries(normalized).filter(([key]) => key !== slot(edit.role)),
      );
    }
  }
};

const scoped = (tiers: C.ScopedModelTierConfigs, scope: C.ModelTierScope) => {
  switch (scope.kind) {
    case "global":
      return tiers.global;
    case "project":
      return tiers.projects[scope.projectId] ?? {};
    case "agent":
      return tiers.agents[scope.agentId] ?? {};
  }
};

interface Session {
  readonly threadId: string;
  readonly projectId: string;
  readonly agentId?: string | undefined;
  readonly delegationId?: string | undefined;
}

export const manageModelStack = Effect.fn("ModelTierService.manageModelStack")(function* (
  db: Database,
  tiers: ModelTierService["Service"],
  providers: ProviderService["Service"],
  session: Session,
  update?: typeof StackUpdate.Type,
  syncGlobal?: () => Effect.Effect<ModelStackSyncReport>,
) {
  const author = readAgentByPrimaryThreadId(db, session.threadId);
  if (
    !author ||
    session.delegationId !== undefined ||
    author.projectId !== session.projectId ||
    (session.agentId !== undefined && author.id !== session.agentId)
  )
    return yield* toInvalidError({
      message: "Manage the model stack from a Scuttle agent's primary thread.",
    });

  if (!update)
    return {
      current: { projectId: author.projectId, agentId: author.id },
      projects: db.query<{ id: string; name: string }, []>("SELECT id, name FROM projects").all(),
      agents: listAgents(db).map(({ id, name, projectId }) => ({ id, name, projectId })),
      stack: yield* tiers.getAll(),
    };

  const { change } = update;
  if ("enabled" in change) {
    const { enabled } = yield* tiers.setEnabled(change.enabled);
    const sync = syncGlobal ? yield* syncGlobal() : undefined;
    return {
      enabled,
      ...(sync && (sync.synced.length > 0 || sync.failed.length > 0) ? { sync } : {}),
    };
  }

  const { scope, edit } = change;
  const models = selections(edit);
  if (models.length) {
    const snapshots = yield* providers.listSnapshots();
    for (const selection of models) {
      const provider = snapshots.find(
        (p) => p.id === selection.providerId && p.kind === selection.providerKind,
      );
      const model = provider?.models.find((m) => m.slug === selection.model);
      if (
        !provider?.enabled ||
        !model ||
        !selection.model.trim() ||
        (selection.effort && !model.efforts.includes(selection.effort))
      )
        return yield* toInvalidError({
          message:
            "Choose an enabled provider, matching model and supported effort from scuttle_capabilities.",
        });
    }
  }

  if (scope.kind === "agent" && !readAgentById(db, scope.agentId))
    return yield* notFound("Agent", scope.agentId);
  if (
    scope.kind === "project" &&
    !db.query("SELECT 1 FROM projects WHERE id = ?").get(scope.projectId)
  )
    return yield* notFound("Project", scope.projectId);

  const before = scoped(yield* tiers.getAll(), scope);
  const config = yield* Schema.decodeUnknownEffect(C.ModelTierConfig)(applyEdit(before, edit)).pipe(
    Effect.mapError(toInvalidError),
  );
  const saved = yield* tiers.setScope(scope, config);
  const sync = scope.kind === "global" && syncGlobal ? yield* syncGlobal() : undefined;
  return {
    enabled: saved.enabled,
    scope,
    config: scoped(saved, scope),
    ...(sync && (sync.synced.length > 0 || sync.failed.length > 0) ? { sync } : {}),
  };
});
