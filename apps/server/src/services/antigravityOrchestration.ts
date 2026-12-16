import type { Database } from "bun:sqlite";
import { type AgentDelegation, type ModelSelection, ProviderKind } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  checkAntigravityOrchestrationPolicy,
  isAntigravityInstance,
} from "../providers/antigravityPolicy.ts";
import { readInboundParent } from "./environment/remote/inboundParents.ts";
import { readThreadById } from "./threadStore.ts";

const isProviderKind = Schema.is(ProviderKind);
const decodeAcpMeta = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ acpAgentId: Schema.optionalKey(Schema.String) })),
);

interface InstanceRow {
  readonly kind: string;
  readonly binary_path: string;
  readonly acp_registry_json: string | null;
}

const readInstance = (db: Database, providerId: string) => {
  const row = db
    .query<InstanceRow, [string]>(
      "SELECT kind, binary_path, acp_registry_json FROM provider_configs WHERE id = ?",
    )
    .get(providerId);
  if (!row || !isProviderKind(row.kind)) return null;
  const meta = row.acp_registry_json ? decodeAcpMeta(row.acp_registry_json) : null;
  const acpAgentId = meta?._tag === "Some" ? meta.value.acpAgentId : undefined;
  return {
    kind: row.kind,
    binaryPath: row.binary_path,
    ...(acpAgentId !== undefined ? { acpAgentId } : {}),
  };
};

// Callers supply providerKind next to providerId, so the stored instance is checked as well.
export const targetProviderKind = (
  db: Database,
  selection: Pick<ModelSelection, "providerId" | "providerKind">,
): ProviderKind => {
  const instance = readInstance(db, selection.providerId);
  return instance && isAntigravityInstance(instance) ? "antigravity" : selection.providerKind;
};

// Only the native provider may control Antigravity, so a lookalike ACP id or binary grants nothing.
export const controllerProviderKind = (
  db: Database,
  selection: Pick<ModelSelection, "providerId" | "providerKind">,
): ProviderKind => readInstance(db, selection.providerId)?.kind ?? selection.providerKind;

const readThreadControllerKind = (
  db: Database,
  threadId: string,
  providerId?: string,
): ProviderKind | undefined => {
  const inbound = readInboundParent(db, threadId);
  if (inbound) return inbound.callerProviderKind;

  const instance = providerId ? readInstance(db, providerId) : null;
  if (instance) return instance.kind;

  const thread = readThreadById(db, ThreadId.make(threadId));
  return thread ? controllerProviderKind(db, thread.modelSelection) : undefined;
};

// The session's provider is the one running now; the thread row may already hold a pending switch.
export const readCallerProviderKind = (
  db: Database,
  caller: { readonly threadId: string; readonly providerId?: string | undefined },
): ProviderKind | undefined => readThreadControllerKind(db, caller.threadId, caller.providerId);

export const checkThreadControl = (
  db: Database,
  input: {
    readonly callerProviderKind: ProviderKind | undefined;
    readonly threadId: string;
    readonly actionLabel: string;
  },
): string | null => {
  const thread = readThreadById(db, ThreadId.make(input.threadId));
  if (!thread) return null;
  return checkAntigravityOrchestrationPolicy({
    callerProviderKind: input.callerProviderKind,
    targetProviderKind: targetProviderKind(db, thread.modelSelection),
    actionLabel: input.actionLabel,
  });
};

export const checkDelegationControl = (
  db: Database,
  delegation: AgentDelegation,
  actionLabel: string,
  callerProviderKind: ProviderKind | undefined,
): string | null => {
  const selection =
    readThreadById(db, delegation.childThreadId)?.modelSelection ?? delegation.modelSelection;
  return checkAntigravityOrchestrationPolicy({
    callerProviderKind,
    targetProviderKind: targetProviderKind(db, selection),
    actionLabel,
  });
};

export const checkParentControl = (
  db: Database,
  delegation: AgentDelegation,
  actionLabel: string,
): string | null =>
  checkDelegationControl(
    db,
    delegation,
    actionLabel,
    readThreadControllerKind(db, delegation.parentThreadId),
  );
