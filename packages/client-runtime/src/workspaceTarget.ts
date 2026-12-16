import type { EnvironmentId } from "@scuttle/contracts";
import { resolveWebSocketUrl } from "./connection.ts";

export type WorkspaceTarget =
  | { readonly kind: "local" }
  | {
      readonly kind: "remote";
      readonly environmentId: EnvironmentId;
      readonly environmentName?: string;
    };

const cleanBase = (baseUrl: string): string => baseUrl.replace(/\/+$/, "");

export const resolveTargetApiBaseUrl = (baseUrl: string, target: WorkspaceTarget): string => {
  if (target.kind === "local") return baseUrl;
  const remoteBase = cleanBase(baseUrl);
  return `${remoteBase}/api/environments/${encodeURIComponent(target.environmentId)}/proxy`;
};

export const resolveTargetWsUrl = (baseUrl: string, target: WorkspaceTarget): string => {
  if (target.kind === "local") return resolveWebSocketUrl(baseUrl);
  const parsed = new URL(resolveWebSocketUrl(baseUrl));
  parsed.pathname = `/api/environments/${encodeURIComponent(target.environmentId)}/ws`;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
};

export const resolveTargetAssetUrl = (
  baseUrl: string,
  target: WorkspaceTarget,
  apiPath: string,
): string => {
  if (/^https?:\/\//i.test(apiPath)) return apiPath;
  const normalizedPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  if (target.kind === "remote") {
    return `${resolveTargetApiBaseUrl(baseUrl, target)}${normalizedPath}`;
  }
  return `${cleanBase(baseUrl)}${normalizedPath}`;
};
