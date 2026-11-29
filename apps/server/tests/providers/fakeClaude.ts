import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderConfig } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";

export const writeFakeClaudeScript = (
  dir: string,
  filename: string,
  scriptBody: string,
): string => {
  const scriptPath = NodePath.join(dir, filename);
  NodeFS.writeFileSync(scriptPath, `#!/usr/bin/env bun\n${scriptBody}\n`, { mode: 0o755 });
  return scriptPath;
};

export const makeClaudeConfig = (binaryPath: string): ProviderConfig => ({
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "Claude Code",
  enabled: true,
  binaryPath,
  launchArgs: "",
});
