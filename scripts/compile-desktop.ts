import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { log, REPO_ARTIFACTS_DIR, REPO_ROOT, rmWithRetry } from "./compile-desktop-shared.ts";
import {
  DESKTOP_CHANNEL_META,
  DESKTOP_COMPILE_USAGE,
  parseDesktopCompileArgs,
} from "./desktop-compile-args.ts";
import { installDesktopBuild, uninstallDesktopApp } from "./desktop-install.ts";
import { cleanStaleTargetResources } from "./desktop-payload.ts";
import { buildDesktopApp, platformOf, TAURI_DIR_REL, type TauriBuild } from "./desktop-tauri.ts";
import { isWindowsDesktopTarget } from "./desktop-wsl.ts";

const copyReleaseArtifacts = async (build: TauriBuild): Promise<void> => {
  await rmWithRetry(REPO_ARTIFACTS_DIR);
  NodeFS.mkdirSync(REPO_ARTIFACTS_DIR, { recursive: true });
  for (const artifact of build.artifacts) {
    NodeFS.copyFileSync(artifact, NodePath.join(REPO_ARTIFACTS_DIR, NodePath.basename(artifact)));
  }
  log(`\nRelease files in ${REPO_ARTIFACTS_DIR}:`);
  for (const artifact of build.artifacts) log(`  - ${NodePath.basename(artifact)}`);
};

const main = async (): Promise<void> => {
  const options = parseDesktopCompileArgs(process.argv.slice(2));
  if (options.help) {
    log(DESKTOP_COMPILE_USAGE);
    return;
  }

  const meta = DESKTOP_CHANNEL_META[options.env];
  if (options.uninstall) {
    const platform = isWindowsDesktopTarget() ? "windows" : platformOf(process.platform);
    await uninstallDesktopApp(meta, platform, options);
    return;
  }

  await cleanStaleTargetResources(NodePath.join(REPO_ROOT, TAURI_DIR_REL));
  const build = await buildDesktopApp(meta, { updaterArtifacts: options.updaterArtifacts });
  await copyReleaseArtifacts(build);
  if (options.install) await installDesktopBuild(meta, build, options);
};

await main();
