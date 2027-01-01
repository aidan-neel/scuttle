const PUBLIC_PREFIX = "(?:VITE_|NEXT_PUBLIC_|NUXT_PUBLIC_|EXPO_PUBLIC_|REACT_APP_|PUBLIC_)?";
const SERVICES =
  "VITE|NEXT_PUBLIC|NUXT|ASTRO|EXPO|RCT_METRO|METRO|STORYBOOK|API|APP|WEB|SITE|DOCS|ADMIN|UI|SERVER|CLIENT|FRONTEND|BACKEND|WS|WEBSOCKET|SOCKET|HMR|HTTP|HTTPS|DEV|DEV_SERVER|INSPECT|INSPECTOR|DEBUG|METRICS|HEALTH|PREVIEW|WORKER|GATEWAY|PROXY";
const PORT_KEY = new RegExp(`^${PUBLIC_PREFIX}(?:(?:${SERVICES})_)*PORT$`);

// Databases, queues and other tools people run once and share, so a URL to one keeps its port.
const SHARED_SERVICE_PORTS = new Set([
  1025, 1433, 3306, 4222, 4317, 4318, 4566, 5432, 5433, 5672, 6379, 6380, 8025, 8123, 9000, 9001,
  9092, 9200, 11211, 11434, 15672, 27017, 54321, 54322, 54323, 54324,
]);

const LOCAL_ADDRESS =
  /((?:https?|wss?):\/\/|(?<![\w.\-/@:]))((?:[\w-]+\.)*localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})(?!\d)/g;

export const isPortKey = (key: string): boolean => PORT_KEY.test(key);

export const readPort = (value: string): number | null => {
  if (!/^\d{1,5}$/.test(value)) return null;
  const port = Number(value);
  return port >= 1 && port <= 65_535 ? port : null;
};

export interface PortEntry {
  readonly file: string;
  readonly key: string;
  readonly value: string;
}

export interface PortMap {
  readonly get: (port: number) => number | undefined;
  /** Ports only a URL mentions, so nothing in the env files makes a service listen there. */
  readonly undeclared: ReadonlySet<number>;
  readonly isFull: boolean;
}

const localPorts = (value: string): ReadonlyArray<number> =>
  [...value.matchAll(LOCAL_ADDRESS)].flatMap((match) => readPort(match[3] ?? "") ?? []);

const keyRank = (key: string): number => (key === "PORT" ? 0 : 1);
const depth = (file: string): number => file.split("/").length;

/**
 * Gives every port the project uses one in the slot's range. The same port always maps to the same
 * one across files, so a web app's API_URL still reaches the API next to it.
 */
export const mapPorts = (
  entries: ReadonlyArray<PortEntry>,
  range: { readonly port: number; readonly portCount: number },
): PortMap => {
  const declared = entries
    .filter((entry) => isPortKey(entry.key))
    .sort(
      (a, b) =>
        keyRank(a.key) - keyRank(b.key) ||
        depth(a.file) - depth(b.file) ||
        a.file.localeCompare(b.file),
    )
    .flatMap((entry) => readPort(entry.value) ?? []);
  const declaredSet = new Set(declared);
  const linked = entries
    .filter((entry) => !isPortKey(entry.key))
    .flatMap((entry) => localPorts(entry.value))
    .filter((port) => !declaredSet.has(port) && !SHARED_SERVICE_PORTS.has(port));
  const wanted = [...new Set([...declared, ...linked])];
  const mapped = new Map(
    wanted.slice(0, range.portCount).map((port, offset) => [port, range.port + offset]),
  );
  return {
    get: (port) => mapped.get(port),
    undeclared: new Set(linked),
    isFull: wanted.length > range.portCount,
  };
};

export const rewriteLocalUrls = (
  value: string,
  ports: PortMap,
): { readonly value: string; readonly undeclared: boolean } => {
  let undeclared = false;
  const rewritten = value.replace(
    LOCAL_ADDRESS,
    (whole, scheme: string, host: string, digits: string) => {
      const original = Number(digits);
      const port = ports.get(original);
      if (port === undefined) return whole;
      undeclared ||= ports.undeclared.has(original);
      return `${scheme}${host}:${port}`;
    },
  );
  return { value: rewritten, undeclared };
};
