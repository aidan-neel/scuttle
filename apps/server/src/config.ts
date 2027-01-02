import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DEFAULT_CLOUD_URL } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import serverPackage from "../package.json";
import { createToken } from "./auth/secretToken.ts";
import { normalizeCloudUrl } from "./cloud/cloudUrl.ts";
import { readServerLimits, type ServerLimits } from "./serverLimits.ts";
import { harnessSkillDirs } from "./services/skills/harnessSpecs.ts";

declare const __SCUTTLE_DESKTOP_BUILD__: {
  readonly version: string;
  readonly env: "dev" | "stable";
};
export const desktopBuild =
  typeof __SCUTTLE_DESKTOP_BUILD__ === "undefined" ? undefined : __SCUTTLE_DESKTOP_BUILD__;

export type CloudUrlEnvVar = "SCUTTLE_CONNECT_URL" | "SCUTTLE_CLOUD_URL";

export interface CloudConfig {
  readonly url: string;
  readonly urlRejectedBy: CloudUrlEnvVar | null;
  readonly telemetryBlockedBy: "DO_NOT_TRACK" | "SCUTTLE_TELEMETRY" | null;
  readonly isDesktop: boolean;
}

export interface ServerConfigValues {
  readonly host: string;
  readonly port: number;
  readonly dbPath: string;
  readonly dataDir: string;
  readonly worktreeRoot: string;
  readonly scratchRoot: string;
  readonly webDistDir: string | undefined;
  readonly skillsRoot: string;
  readonly personalSkillsDir: string;
  readonly agentSkillDirs: ReadonlyArray<string>;
  /** Checkouts of Git-backed skills, one folder per skill. */
  readonly externalSkillsDir: string;
  /** Model tiers of last resort. Unset unless an entrypoint opts in. */
  readonly seedCwdProject: boolean;
  readonly version: string;
  readonly limits: ServerLimits;
  readonly apiBaseUrlRef: { url: string };
  /** The bearer token that opens this launch's API. Never log it. */
  readonly authToken: string;
  readonly cloud: CloudConfig;
}

export type ServerConfigOverrides = Partial<Omit<ServerConfigValues, "cloud">> & {
  readonly cloud?: Partial<CloudConfig>;
};

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigValues>()(
  "scuttle/server/ServerConfig",
) {}

const resolveDefaultSkillsRoot = (): string => {
  const candidates = [
    NodePath.resolve(import.meta.dir, "../../../vendor/astack"),
    NodePath.resolve(process.cwd(), "vendor/astack"),
  ];
  for (const candidate of candidates) {
    if (NodeFS.existsSync(NodePath.join(candidate, "skills"))) {
      return candidate;
    }
  }
  return candidates[0]!;
};

const ephemeralDataDirPrefix = () => NodePath.join(NodeOS.tmpdir(), "scuttle-mem-");

export const expandHomeDir = (value: string): string => {
  if (value === "~") return NodeOS.homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return NodePath.join(NodeOS.homedir(), value.slice(2));
  }
  return value;
};

const readCloudUrl = (overrides?: Partial<CloudConfig>) => {
  if (overrides?.url !== undefined) {
    return {
      url: overrides.url,
      urlRejectedBy: overrides.urlRejectedBy ?? null,
    };
  }

  const rawConnect = process.env.SCUTTLE_CONNECT_URL?.trim();
  const rawCloud = process.env.SCUTTLE_CLOUD_URL?.trim();
  const raw = rawConnect || rawCloud;
  if (!raw) return { url: DEFAULT_CLOUD_URL, urlRejectedBy: null };

  const source: CloudUrlEnvVar = rawConnect ? "SCUTTLE_CONNECT_URL" : "SCUTTLE_CLOUD_URL";
  const url = normalizeCloudUrl(raw);

  return url === null
    ? { url: DEFAULT_CLOUD_URL, urlRejectedBy: source }
    : { url, urlRejectedBy: null };
};

const readCloudConfig = (overrides?: Partial<CloudConfig>): CloudConfig => {
  const doNotTrack = process.env.DO_NOT_TRACK?.trim().toLowerCase();
  const telemetry = process.env.SCUTTLE_TELEMETRY?.trim().toLowerCase();
  const telemetryBlockedBy =
    doNotTrack === "1" || doNotTrack === "true"
      ? "DO_NOT_TRACK"
      : telemetry === "0" || telemetry === "false" || telemetry === "off"
        ? "SCUTTLE_TELEMETRY"
        : null;

  return {
    ...readCloudUrl(overrides),
    telemetryBlockedBy:
      overrides !== undefined && "telemetryBlockedBy" in overrides
        ? (overrides.telemetryBlockedBy ?? null)
        : telemetryBlockedBy,
    isDesktop: overrides?.isDesktop ?? desktopBuild !== undefined,
  };
};

export const defaultServerConfig = (overrides?: ServerConfigOverrides): ServerConfigValues => {
  const envPort = process.env.SCUTTLE_PORT ?? process.env.PORT;
  const parsedPort = envPort !== undefined ? Number.parseInt(envPort, 10) : 4310;
  const port = Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 4310;
  const host = overrides?.host ?? process.env.SCUTTLE_HOST ?? "127.0.0.1";
  const resolvedPort = overrides?.port ?? port;
  const defaultDbPath = NodePath.resolve(process.cwd(), ".scuttle/state.sqlite");
  const rawDbPath = overrides?.dbPath ?? process.env.SCUTTLE_DB_PATH ?? defaultDbPath;
  const dbPath = rawDbPath === ":memory:" ? ":memory:" : expandHomeDir(rawDbPath);
  const rawDataDir =
    overrides?.dataDir ??
    process.env.SCUTTLE_DATA_DIR ??
    (dbPath !== ":memory:"
      ? NodePath.dirname(dbPath)
      : `${ephemeralDataDirPrefix()}${crypto.randomUUID()}`);
  const dataDir = expandHomeDir(rawDataDir);
  const isolatedDataDir =
    overrides?.dataDir !== undefined ||
    process.env.SCUTTLE_DATA_DIR !== undefined ||
    dbPath === ":memory:";
  const worktreeRoot = expandHomeDir(
    overrides?.worktreeRoot ??
      (isolatedDataDir
        ? NodePath.join(dataDir, "worktrees")
        : NodePath.join(NodeOS.homedir(), ".scuttle", "worktrees")),
  );
  const scratchRoot = expandHomeDir(
    overrides?.scratchRoot ??
      (isolatedDataDir
        ? NodePath.join(dataDir, "scratch")
        : NodePath.join(NodeOS.homedir(), ".scuttle", "scratch")),
  );
  const personalSkillsDir = expandHomeDir(
    overrides?.personalSkillsDir ??
      (isolatedDataDir
        ? NodePath.join(dataDir, "skills")
        : NodePath.join(NodeOS.homedir(), ".scuttle", "skills")),
  );
  const externalSkillsDir = expandHomeDir(
    overrides?.externalSkillsDir ??
      (isolatedDataDir
        ? NodePath.join(dataDir, "external-skills")
        : NodePath.join(NodeOS.homedir(), ".scuttle", "external-skills")),
  );
  const rawWebDistDir = overrides?.webDistDir ?? process.env.SCUTTLE_WEB_DIST_DIR;
  const webDistDir = rawWebDistDir !== undefined ? expandHomeDir(rawWebDistDir) : undefined;
  const skillsRoot = expandHomeDir(
    overrides?.skillsRoot ?? process.env.SCUTTLE_ASTACK_DIR ?? resolveDefaultSkillsRoot(),
  );

  return {
    host,
    port: resolvedPort,
    dbPath,
    dataDir,
    worktreeRoot,
    scratchRoot,
    webDistDir,
    skillsRoot,
    personalSkillsDir,
    agentSkillDirs:
      overrides?.agentSkillDirs ??
      (isolatedDataDir ? [] : harnessSkillDirs(NodeOS.homedir(), process.env)),
    externalSkillsDir,
    seedCwdProject: overrides?.seedCwdProject ?? process.env.SCUTTLE_SEED_CWD_PROJECT !== "0",
    version: overrides?.version ?? desktopBuild?.version ?? serverPackage.version,
    limits:
      overrides?.limits ??
      readServerLimits(
        process.env.NODE_ENV === "test"
          ? { ...process.env, SCUTTLE_MAX_ACTIVE_WORKERS: "0" }
          : process.env,
      ),
    apiBaseUrlRef: overrides?.apiBaseUrlRef ?? {
      url: `http://${host}:${resolvedPort > 0 ? resolvedPort : 4310}`,
    },
    authToken: overrides?.authToken ?? createToken(),
    cloud: readCloudConfig(overrides?.cloud),
  };
};

const removeEphemeralDataDir = (config: ServerConfigValues) => {
  if (config.dbPath !== ":memory:" || !config.dataDir.startsWith(ephemeralDataDirPrefix())) return;
  NodeFS.rmSync(config.dataDir, { recursive: true, force: true });
};

export const layer = (overrides?: ServerConfigOverrides) => {
  const config = defaultServerConfig(overrides);
  return Layer.effect(
    ServerConfig,
    Effect.acquireRelease(Effect.succeed(config), (values) =>
      Effect.sync(() => removeEphemeralDataDir(values)),
    ),
  );
};
