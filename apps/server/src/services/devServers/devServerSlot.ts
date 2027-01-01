import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { WorktreeSlot } from "@scuttle/contracts";
import { parseEnv } from "../worktree/envFile.ts";
import { readPort } from "../worktree/envPorts.ts";
import { isSlotPort } from "../worktree/slotStore.ts";
import { DevServerFailure, type ServerRecord } from "./devServerRecord.ts";

// Frameworks let an earlier file win over a later one.
const ENV_FILES = [".env.development.local", ".env.local", ".env.development", ".env"];

/** The folder that holds `.git`, which tells one worktree of a repository from another. */
export const checkoutRoot = (cwd: string): string | null => {
  let folder = cwd;
  for (;;) {
    if (NodeFS.existsSync(NodePath.join(folder, ".git"))) return folder;
    const parent = NodePath.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
};

export const isOtherCheckout = (left: string, right: string): boolean => {
  const [a, b] = [checkoutRoot(left), checkoutRoot(right)];
  return a !== null && b !== null && a !== b;
};

export const refuseOtherCheckout = (
  owner: Pick<ServerRecord, "name" | "cwd">,
  port: number,
  slot: WorktreeSlot | null,
): DevServerFailure =>
  new DevServerFailure(
    "invalid",
    `Port ${port} belongs to dev server "${owner.name}" in another checkout, ${owner.cwd}. ${
      slot === null
        ? "Pick another port."
        : `This worktree's ports are ${slot.port} to ${slot.port + slot.portCount - 1}. Leave out the port to get one.`
    }`,
  );

export const refuseForeignPort = (port: number, slot: WorktreeSlot): DevServerFailure =>
  new DevServerFailure(
    "invalid",
    `Something Scuttle did not start already listens on port ${port}, which is not one of this worktree's ports (${slot.port} to ${slot.port + slot.portCount - 1}). It may serve another checkout. Leave out the port to get one.`,
  );

const readEnvPort = (cwd: string, slot: WorktreeSlot): number | null => {
  for (const file of ENV_FILES) {
    const path = NodePath.join(cwd, file);
    if (!NodeFS.existsSync(path)) continue;
    const entry = parseEnv(NodeFS.readFileSync(path, "utf8"))
      .entries()
      .find(({ key }) => key === "PORT");
    const port = entry === undefined ? null : readPort(entry.value);
    if (port !== null && isSlotPort(slot, port)) return port;
  }
  return null;
};

/** The port this folder's env files name, else the first free one in the worktree's range. */
export const pickSlotPort = async (
  cwd: string,
  slot: WorktreeSlot,
  isFree: (port: number) => Promise<boolean>,
): Promise<number> => {
  const range = Array.from({ length: slot.portCount }, (_, offset) => slot.port + offset);
  const preferred = readEnvPort(cwd, slot);
  for (const port of preferred === null ? range : [preferred, ...range]) {
    if (await isFree(port)) return port;
  }
  throw new DevServerFailure(
    "limit",
    `Every port of this worktree is in use (${slot.port} to ${slot.port + slot.portCount - 1}). Stop a server first.`,
  );
};

/** Set when a server ignored the port it was given, so nobody opens the wrong one. */
export const describeDrift = (expected: number | null, actual: number): string | null =>
  expected === null || expected === actual
    ? null
    : `Listening on port ${actual}, not on ${expected} as asked. Make the command use $PORT and fail when it is taken, for example with --port ${expected} --strictPort.`;
