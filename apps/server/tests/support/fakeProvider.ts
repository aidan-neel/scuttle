import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderConfig } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";

/** Writes an executable Bun script that stands in for a provider CLI. */
export const writeFakeScript = (dir: string, filename: string, body: string): string => {
  const scriptPath = NodePath.join(dir, filename);
  NodeFS.writeFileSync(scriptPath, `#!/usr/bin/env bun\n${body}\n`, { mode: 0o755 });
  if (process.platform === "win32") {
    const launcher = `${scriptPath}.cmd`;
    NodeFS.writeFileSync(launcher, `@"${process.execPath}" "${scriptPath}" %*\r\n`);
    return launcher;
  }

  return scriptPath;
};

/** An enabled provider config named after its id that launches `binaryPath`. */
export const fakeProviderConfig = (
  id: string,
  kind: ProviderConfig["kind"],
  binaryPath: string,
): ProviderConfig => ({
  id: ProviderId.make(id),
  kind,
  name: id,
  enabled: true,
  binaryPath,
  launchArgs: "",
});

export const makeClaudeConfig = (binaryPath: string): ProviderConfig => ({
  ...fakeProviderConfig("claude", "claude", binaryPath),
  name: "Claude Code",
});
