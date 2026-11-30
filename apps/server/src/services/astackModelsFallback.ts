import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ModelTierConfig } from "@scuttle/contracts";
import { getBuiltInProviderSpec, resolveExecutable } from "../providers/catalog.ts";
import {
  type AstackProvider,
  parseAstackModels,
  resolveAstackModelTiers,
} from "./astackModelsParser.ts";
import {
  type ProviderConfigRow,
  rowToConfig,
  SELECT_PROVIDER_COLUMNS,
} from "./providerConfigHelpers.ts";

const MAX_FILE_BYTES = 256 * 1024;

export interface AstackModelsFallback {
  readonly path: string;
  readonly isAvailable?: (provider: AstackProvider) => boolean;
}

/** Keyed by database so a server's fallback never reaches another database in the process. */
const fallbacks = new WeakMap<Database, AstackModelsFallback>();

export const defaultAstackModelsPath = (): string =>
  NodePath.join(NodeOS.homedir(), ".config", "astack", "models.md");

export const registerAstackModelsFallback = (
  db: Database,
  fallback: AstackModelsFallback,
): void => {
  fallbacks.set(db, fallback);
};

const isInstalled = (provider: AstackProvider): boolean =>
  provider.kind === "acp-registry"
    ? provider.binaryPath.trim() !== "" && resolveExecutable(provider.binaryPath, "") !== undefined
    : resolveExecutable(
        provider.binaryPath,
        getBuiltInProviderSpec(provider.kind).defaultBinary,
      ) !== undefined;

const readModelsFile = (path: string): string | null => {
  try {
    const stat = NodeFS.statSync(path);
    return stat.isFile() && stat.size <= MAX_FILE_BYTES ? NodeFS.readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
};

export const readAstackModelsFallback = (db: Database): ModelTierConfig | undefined => {
  const fallback = fallbacks.get(db);
  if (!fallback) return undefined;
  const text = readModelsFile(fallback.path);
  if (text === null) return undefined;
  const isAvailable = fallback.isAvailable ?? isInstalled;
  const providers = db
    .query<ProviderConfigRow, []>(
      `SELECT ${SELECT_PROVIDER_COLUMNS} FROM provider_configs ORDER BY created_at, id`,
    )
    .all()
    .flatMap((row) => {
      const config = rowToConfig(row);
      return config?.enabled && isAvailable(config) ? [config] : [];
    });
  const config = resolveAstackModelTiers(parseAstackModels(text), providers);
  return Object.keys(config).length > 0 ? config : undefined;
};
