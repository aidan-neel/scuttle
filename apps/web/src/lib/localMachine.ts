import {
  type EnvironmentBinding,
  type EnvironmentId,
  type HealthStatus,
  LOCAL_ENVIRONMENT_LABEL,
  type LinkedEnvironment,
} from "@scuttle/contracts";

export type LocalMachine = {
  readonly label: string;
  readonly detail: string | null;
  readonly viewerIsHere: boolean;
  readonly linked: EnvironmentBinding | null;
  /** Null unless the viewer sits at the server, so a remote server never claims a same-named link. */
  readonly viewerHost: HostIdentity | null;
};

type HostIdentity = {
  readonly hostname: string;
  readonly platform: string;
};

export type LocalMachineInput = {
  readonly health: HealthStatus | null;
  /** The host of the server the desktop app talks to, or null in a plain browser. */
  readonly desktopServerHost: string | null;
  readonly pageHostname: string;
  readonly userAgent: string;
};

type ViewerOs = "windows" | "macos" | "linux" | "mobile" | "unknown";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SERVER_FALLBACK_LABEL = "Scuttle server";

const isLoopback = (hostname: string): boolean => LOOPBACK_HOSTS.has(hostname.toLowerCase());

const viewerOs = (userAgent: string): ViewerOs => {
  if (/iPhone|iPad|iPod|Android|Mobile/i.test(userAgent)) return "mobile";
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "macos";
  if (/Linux|X11|CrOS/i.test(userAgent)) return "linux";

  return "unknown";
};

const osMatchesServer = (os: ViewerOs, health: HealthStatus | null): boolean => {
  if (os === "mobile") return false;
  const platform = health?.platform;
  if (os === "unknown" || platform === undefined) return true;
  if (os === "windows")
    return platform === "win32" || (platform === "linux" && !!health?.wslDistro);
  if (os === "macos") return platform === "darwin";

  return platform === "linux";
};

const platformName = (health: HealthStatus): string | null => {
  if (health.wslDistro !== undefined) return `WSL (${health.wslDistro})`;
  if (health.platform === "win32") return "Windows";
  if (health.platform === "darwin") return "macOS";
  if (health.platform === "linux") return "Linux";

  return health.platform ?? null;
};

const normalizeHostname = (hostname: string): string =>
  hostname.toLowerCase().replace(/\.local$/, "");

const hostIdentity = (health: HealthStatus | null): HostIdentity | null => {
  if (health?.hostname === undefined || health.platform === undefined) return null;

  return { hostname: normalizeHostname(health.hostname), platform: health.platform };
};

export const deriveLocalMachine = ({
  health,
  desktopServerHost,
  pageHostname,
  userAgent,
}: LocalMachineInput): LocalMachine => {
  const viewerIsHere =
    desktopServerHost === null
      ? isLoopback(pageHostname) && osMatchesServer(viewerOs(userAgent), health)
      : isLoopback(desktopServerHost);
  const linked = health?.linkedEnvironment ?? null;
  const label = viewerIsHere
    ? LOCAL_ENVIRONMENT_LABEL
    : (linked?.name ?? health?.hostname ?? SERVER_FALLBACK_LABEL);

  return {
    label,
    detail: health === null ? null : platformName(health),
    viewerIsHere,
    linked,
    viewerHost: viewerIsHere ? hostIdentity(health) : null,
  };
};

export const isSelfEnvironment = (machine: LocalMachine, id: EnvironmentId | null): boolean =>
  id !== null && machine.linked?.id === id;

/** Also matches by host, for a link the server has not reported yet or one left by an old pairing. */
export const isOwnLink = (machine: LocalMachine, environment: LinkedEnvironment): boolean => {
  if (isSelfEnvironment(machine, environment.id)) return true;
  const host = machine.viewerHost;

  return (
    host !== null &&
    environment.os === host.platform &&
    normalizeHostname(environment.hostname) === host.hostname
  );
};

/** Linked machines other than the server's own, which the local option already covers. */
export const remoteEnvironments = (
  machine: LocalMachine,
  environments: ReadonlyArray<LinkedEnvironment>,
): ReadonlyArray<LinkedEnvironment> =>
  environments.filter((environment) => !isOwnLink(machine, environment));

export const bindingLabel = (
  machine: LocalMachine,
  binding: EnvironmentBinding | null | undefined,
): string => binding?.name ?? machine.label;
