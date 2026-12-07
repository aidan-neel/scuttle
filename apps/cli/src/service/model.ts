import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { ExecResult } from "../deps.ts";

export const SERVICE_RUN_ARGS = ["service", "run"] as const;

export interface ServiceSpec {
  argv: readonly string[];
  env: Readonly<Record<string, string>>;
  workingDirectory: string;
}

export type ServiceState =
  | { kind: "not-installed" }
  | { kind: "running" }
  | { kind: "stopped"; detail: string }
  | { kind: "unknown"; detail: string };

export type InstallOutcome =
  | { kind: "running"; notes: readonly string[] }
  | { kind: "not-started"; reason: string; hint: string; notes: readonly string[] };

export type UninstallOutcome =
  | { kind: "not-installed" }
  | { kind: "removed"; stopFailure: string | null };

export type RestartOutcome =
  | { kind: "restarted" }
  | { kind: "not-installed" }
  | { kind: "failed"; reason: string };

export interface ServiceManager {
  definitionPath: string;
  logs: string;
  install: (spec: ServiceSpec) => Promise<InstallOutcome>;
  uninstall: () => Promise<UninstallOutcome>;
  status: () => Promise<ServiceState>;
  restart: () => Promise<RestartOutcome>;
}

export const execFailure = (result: ExecResult): string =>
  (result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`).split("\n")[0] ?? "";

export function writeDefinition(path: string, text: string): void {
  const temp = `${path}.${crypto.randomUUID()}.tmp`;

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(temp, text, { mode: 0o644 });
  renameSync(temp, path);
}
