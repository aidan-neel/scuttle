import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

// Keyed on size and mtime: every compile rewrites server.mjs, so a new build always gets a new key
// without reading the bundle's contents.
export const computeRuntimeCacheKey = (paths: ReadonlyArray<string>): string | undefined => {
  try {
    const stamps = paths.map((path) => {
      const stat = NodeFS.statSync(path);

      return [NodePath.basename(path), stat.size, Math.trunc(stat.mtimeMs)];
    });

    return NodeCrypto.createHash("sha256")
      .update(JSON.stringify(stamps))
      .digest("hex")
      .slice(0, 16);
  } catch {
    return undefined;
  }
};

export const runtimeCacheKeyInputs = (options: {
  readonly serverScriptWin: string;
  readonly webDistWin?: string;
  readonly skillsRootWin?: string;
}): ReadonlyArray<string> => {
  const pathLib = options.serverScriptWin.includes("\\") ? NodePath.win32 : NodePath;

  return [
    options.serverScriptWin,
    pathLib.join(pathLib.dirname(options.serverScriptWin), "stdioBridge.mjs"),
    ...(options.webDistWin === undefined ? [] : [pathLib.join(options.webDistWin, "index.html")]),
    ...(options.skillsRootWin === undefined ? [] : [options.skillsRootWin]),
  ];
};

// Reading the bundle from /mnt/c goes through WSL's 9P bridge, which is about 160x slower than
// ext4, so each build is copied once into the distro and served from there.
export const buildRuntimeCacheLines = (options: {
  readonly channelFolder: string;
  readonly key: string;
  readonly hasWebDist: boolean;
  readonly hasSkillsRoot: boolean;
}): ReadonlyArray<string> => {
  const copies = [
    'cp -R "$(dirname "$SERVER_SCRIPT")" "$RUNTIME_STAGE/wsl-server"',
    ...(options.hasWebDist ? ['cp -R "$WEB_DIST" "$RUNTIME_STAGE/mainview"'] : []),
    ...(options.hasSkillsRoot ? ['cp -R "$ASTACK_DIR" "$RUNTIME_STAGE/astack"'] : []),
    'touch "$RUNTIME_STAGE/.complete"',
  ];

  return [
    `RUNTIME_ROOT="\${XDG_CACHE_HOME:-$HOME/.cache}/scuttle/runtime/${options.channelFolder}"`,
    `RUNTIME_DIR="$RUNTIME_ROOT/${options.key}"`,
    'if [ ! -f "$RUNTIME_DIR/.complete" ]; then',
    '  RUNTIME_STAGE="$RUNTIME_ROOT/.stage-$$"',
    '  rm -rf "$RUNTIME_STAGE" "$RUNTIME_DIR"',
    `  if mkdir -p "$RUNTIME_STAGE" && ${copies.join(" && ")}; then`,
    '    mv -T "$RUNTIME_STAGE" "$RUNTIME_DIR" 2>/dev/null || true',
    "  fi",
    '  rm -rf "$RUNTIME_STAGE"',
    "fi",
    'if [ -f "$RUNTIME_DIR/.complete" ]; then',
    '  SERVER_SCRIPT="$RUNTIME_DIR/wsl-server/$(basename "$SERVER_SCRIPT")"',
    ...(options.hasWebDist ? ['  WEB_DIST="$RUNTIME_DIR/mainview"'] : []),
    ...(options.hasSkillsRoot ? ['  ASTACK_DIR="$RUNTIME_DIR/astack"'] : []),
    '  for stale in "$RUNTIME_ROOT"/* "$RUNTIME_ROOT"/.stage-*; do',
    '    [ -e "$stale" ] && [ "$stale" != "$RUNTIME_DIR" ] || continue',
    '    case "$stale" in *"/.stage-"*) kill -0 "${stale##*.stage-}" 2>/dev/null && continue ;; esac',
    '    rm -rf "$stale"',
    "  done",
    "fi",
  ];
};
