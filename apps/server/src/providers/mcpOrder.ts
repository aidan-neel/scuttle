import type { ExternalMcpServer } from "@scuttle/contracts";

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const orderedServers = (servers: readonly ExternalMcpServer[] | undefined) =>
  [...(servers ?? [])].sort((a, b) => compare(a.name, b.name));

export const orderedEntries = (record: Readonly<Record<string, string>>) =>
  Object.entries(record).sort(([a], [b]) => compare(a, b));
