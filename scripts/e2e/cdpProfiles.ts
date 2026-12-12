import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { CHROMIUM_PROFILE_ROOT } from "../../apps/server/src/services/browser/chromiumProcess.ts";
import { rmWithRetry } from "../compile-desktop-shared.ts";

const CDP_PROFILE_PREFIX = `scuttle-cdp-${process.pid}-`;

export const cdpProfiles = (): ReadonlySet<string> => {
  try {
    return new Set(
      NodeFS.readdirSync(CHROMIUM_PROFILE_ROOT).filter((n) => n.startsWith(CDP_PROFILE_PREFIX)),
    );
  } catch {
    return new Set();
  }
};

const ownerAlive = (profile: string): boolean => {
  try {
    const pid = Number(
      /-(\d+)$/.exec(NodeFS.readlinkSync(NodePath.join(profile, "SingletonLock")))?.[1],
    );
    if (!Number.isInteger(pid)) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const cleanupProfiles = async (profilesBefore: ReadonlySet<string>) => {
  for (const name of cdpProfiles()) {
    const profile = NodePath.join(CHROMIUM_PROFILE_ROOT, name);
    if (profilesBefore.has(name) || ownerAlive(profile)) continue;
    await rmWithRetry(profile);
  }
};
