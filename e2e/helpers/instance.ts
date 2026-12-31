export const READY_PREFIX = "SCUTTLE_E2E_READY ";

export type WebMode = "vite" | "dist";

export interface ScuttleInstance {
  readonly serverUrl: string;
  readonly webUrl: string;
  readonly cookieName: string;
  readonly cookieValue: string;
  readonly repoDir: string;
  readonly projectId: string;
  readonly providerId: string;
  readonly providerKind: string;
  readonly modelSlug: string;
}

const isInstance = (value: unknown): value is ScuttleInstance => {
  if (typeof value !== "object" || value === null) return false;
  const keys = [
    "serverUrl",
    "webUrl",
    "cookieName",
    "cookieValue",
    "repoDir",
    "projectId",
    "providerId",
    "providerKind",
    "modelSlug",
  ];
  return keys.every((key) => typeof Reflect.get(value, key) === "string");
};

export const parseReadyLine = (line: string): ScuttleInstance | null => {
  if (!line.startsWith(READY_PREFIX)) return null;
  const parsed: unknown = JSON.parse(line.slice(READY_PREFIX.length));
  if (!isInstance(parsed)) throw new Error(`Malformed harness ready line: ${line}`);
  return parsed;
};
