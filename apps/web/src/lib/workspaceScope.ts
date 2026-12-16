import { resolveTargetApiBaseUrl, type WorkspaceTarget } from "@scuttle/client-runtime";
import type { Thread } from "@scuttle/contracts";
import { createContext, use } from "react";
import { NEW_THREAD_LOCATION } from "./workspaceTabRestore.ts";
import { resolveDesktopServerUrl } from "./desktopBridge.ts";

export const LOCAL: WorkspaceTarget = { kind: "local" };
export const TargetContext = createContext<WorkspaceTarget>(LOCAL);
export const useWorkspaceTarget = () => use(TargetContext);

export function perWorkspace<T extends object>(create: (target: WorkspaceTarget) => T) {
  const instances = new WeakMap<WorkspaceTarget, T>();

  return (target: WorkspaceTarget): T => {
    const key = target.kind === "local" ? LOCAL : target;
    const known = instances.get(key);
    if (known) return known;

    const value = create(key);
    instances.set(key, value);
    return value;
  };
}

export const workspaceScope = (target: WorkspaceTarget) =>
  target.kind === "local" ? "local" : `env:${target.environmentId}`;

export const scopedKey = (target: WorkspaceTarget, key: string) =>
  target.kind === "local" ? key : `${workspaceScope(target)}:${key}`;

export const targetBaseUrl = async (target: WorkspaceTarget) =>
  resolveTargetApiBaseUrl((await resolveDesktopServerUrl()) ?? "", target);

export const threadLocation = (threadId: string, environmentId?: string) =>
  environmentId === undefined
    ? ({ to: "/threads/$threadId", params: { threadId } } as const)
    : ({ to: "/e/$environmentId/threads/$threadId", params: { environmentId, threadId } } as const);

export const threadDestination = (thread: Thread, environmentId?: string) =>
  thread.environment && thread.remoteThreadId
    ? threadLocation(thread.remoteThreadId, thread.environment.id)
    : threadLocation(thread.id, environmentId);

export const homeLocation = (environmentId?: string) =>
  environmentId === undefined
    ? NEW_THREAD_LOCATION
    : ({ to: "/e/$environmentId", params: { environmentId } } as const);
