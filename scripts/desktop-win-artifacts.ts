import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { DesktopCompileEnv } from "./desktop-compile-args.ts";

// Electrobun ships Setup.exe zipped next to the payload it installs, and drops the
// channel from the installer's prefix on stable only.
export const expectedWindowsReleaseArtifacts = (
  env: Exclude<DesktopCompileEnv, "dev">,
): readonly string[] => {
  const feed = `${env}-win-x64`;
  const archive = env === "stable" ? "Scuttle" : `Scuttle-${env}`;
  const installer =
    env === "stable" ? "win-x64-Scuttle-Setup.zip" : `${feed}-Scuttle-Setup-${env}.zip`;

  return [installer, `${feed}-update.json`, `${feed}-checksum.json`, `${feed}-${archive}.tar.zst`];
};

export const assertWindowsReleaseArtifacts = (env: DesktopCompileEnv, dir: string): void => {
  if (env === "dev") return;

  const missing = expectedWindowsReleaseArtifacts(env).filter((name) => {
    const stat = NodeFS.statSync(NodePath.join(dir, name), { throwIfNoEntry: false });
    return stat === undefined || stat.size === 0;
  });
  if (missing.length === 0) return;

  const found = NodeFS.existsSync(dir) ? NodeFS.readdirSync(dir).join(", ") : "";
  throw new Error(
    `The ${env} Windows build is missing ${missing.join(", ")} in ${dir} (found: ${found || "nothing"}). Check the Electrobun output above.`,
  );
};
