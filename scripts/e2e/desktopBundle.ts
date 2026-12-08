import * as NodeFS from "node:fs";
import { isBuiltin } from "node:module";
import * as NodePath from "node:path";

export interface DesktopBundleLayout {
  readonly kind: "desktop-bundle";
  readonly bundleDir: string;
  readonly executable: string;
  readonly bunRuntime: string;
  readonly resourcesDir: string;
  readonly serverScript: string;
  readonly stdioBridge: string;
  readonly webDistDir: string;
  readonly skillsRoot: string;
}

interface LayoutCheck {
  readonly label: string;
  readonly ok: boolean;
  readonly detail: string;
}

const SIDECAR = "scuttle-bun";
const NOT_THE_APP = /^(?:scuttle-bun|uninstall)(?:\.exe)?$/i;

const listFiles = (dir: string): readonly string[] =>
  NodeFS.existsSync(dir)
    ? NodeFS.readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .toSorted()
    : [];

export const pickAppExecutable = (names: readonly string[]): string | null => {
  const candidates = names.filter((name) => !NOT_THE_APP.test(name));
  const windowsExe = candidates.find((name) => name.toLowerCase().endsWith(".exe"));
  if (windowsExe !== undefined) return windowsExe;
  return candidates.find((name) => !name.includes(".")) ?? null;
};

export const readPlistExecutable = (infoPlistXml: string): string | null =>
  /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(infoPlistXml)?.[1] ?? null;

const resolveDirs = (bundleDir: string) => {
  const at = (...parts: ReadonlyArray<string>) => NodePath.join(bundleDir, ...parts);
  const infoPlist = at("Contents/Info.plist");
  if (NodeFS.existsSync(infoPlist)) {
    const named = readPlistExecutable(NodeFS.readFileSync(infoPlist, "utf8"));
    return { exeDir: at("Contents/MacOS"), resourcesDir: at("Contents/Resources"), named };
  }
  if (NodeFS.existsSync(at("usr/bin"))) {
    const libDir = at("usr/lib");
    const appLib = NodeFS.existsSync(libDir)
      ? NodeFS.readdirSync(libDir).find((name) =>
          NodeFS.existsSync(NodePath.join(libDir, name, "server")),
        )
      : undefined;
    return { exeDir: at("usr/bin"), resourcesDir: at("usr/lib", appLib ?? "scuttle"), named: null };
  }
  return { exeDir: bundleDir, resourcesDir: bundleDir, named: null };
};

// Tauri puts the app and its sidecar in one folder (Contents/MacOS, usr/bin, or the Windows
// install folder) and the mapped resources in Contents/Resources, usr/lib/<product>, or beside the exe.
export const resolveBundleLayout = (bundleDir: string): DesktopBundleLayout => {
  const { exeDir, resourcesDir, named } = resolveDirs(bundleDir);
  const files = listFiles(exeDir);
  const executable = named ?? pickAppExecutable(files) ?? "missing-app-executable";
  const bunRuntime = files.includes(`${SIDECAR}.exe`) ? `${SIDECAR}.exe` : SIDECAR;
  return {
    kind: "desktop-bundle",
    bundleDir,
    executable: NodePath.join(exeDir, executable),
    bunRuntime: NodePath.join(exeDir, bunRuntime),
    resourcesDir,
    serverScript: NodePath.join(resourcesDir, "server/server.mjs"),
    stdioBridge: NodePath.join(resourcesDir, "server/stdioBridge.mjs"),
    webDistDir: NodePath.join(resourcesDir, "web"),
    skillsRoot: NodePath.join(resourcesDir, "astack"),
  };
};

const isNonEmptyFile = (path: string): boolean => {
  const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
  return stat !== undefined && stat.isFile() && stat.size > 0;
};

export const findIndexAssetRefs = (html: string): ReadonlyArray<string> =>
  [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)]
    .map((match) => match[1]!)
    .filter((ref) => !/^(?:[a-z]+:)?\/\//i.test(ref) && !ref.startsWith("data:"));

const HASHED_ASSET =
  /["'`(](?:\.\/|\/?assets\/)([\w.~-]+-[\w-]{8}\.(?:js|css|woff2?|svg|png|wasm))\b/g;

export const findHashedAssetRefs = (source: string): ReadonlyArray<string> =>
  [...source.matchAll(HASHED_ASSET)].map((match) => match[1]!);

const checkWebAssets = (webDistDir: string): ReadonlyArray<LayoutCheck> => {
  const indexPath = NodePath.join(webDistDir, "index.html");
  if (!isNonEmptyFile(indexPath)) {
    return [{ label: "web/index.html", ok: false, detail: `missing ${indexPath}` }];
  }
  const html = NodeFS.readFileSync(indexPath, "utf8");
  const indexRefs = findIndexAssetRefs(html);
  const missingIndexRefs = indexRefs.filter(
    (ref) => !isNonEmptyFile(NodePath.join(webDistDir, ref.replace(/[?#].*$/, ""))),
  );
  const hasModuleScript = /<script\b[^>]*type="module"[^>]*\bsrc="/.test(html);

  const assetsDir = NodePath.join(webDistDir, "assets");
  const assets = NodeFS.existsSync(assetsDir) ? NodeFS.readdirSync(assetsDir) : [];
  const chunkRefs = new Set(
    assets
      .filter((name) => /\.(?:js|css)$/.test(name))
      .flatMap((name) =>
        findHashedAssetRefs(NodeFS.readFileSync(NodePath.join(assetsDir, name), "utf8")),
      ),
  );
  const missingChunkRefs = [...chunkRefs].filter(
    (name) => !isNonEmptyFile(NodePath.join(assetsDir, name)),
  );
  return [
    {
      label: "web/index.html loads a module script",
      ok: hasModuleScript,
      detail: indexPath,
    },
    {
      label: "every <script>/<link> asset in index.html exists",
      ok: indexRefs.length > 0 && missingIndexRefs.length === 0,
      detail: missingIndexRefs.join(", ") || `${indexRefs.length} refs`,
    },
    {
      label: "every chunk, stylesheet and font the assets reference exists",
      ok: chunkRefs.size > 0 && missingChunkRefs.length === 0,
      detail: missingChunkRefs.join(", ") || `${chunkRefs.size} refs, ${assets.length} files`,
    },
  ];
};

const checkSelfContainedScript = (label: string, path: string): LayoutCheck => {
  if (!isNonEmptyFile(path)) return { label, ok: false, detail: `missing ${path}` };
  try {
    const unresolved = new Bun.Transpiler({ loader: "js" })
      .scanImports(NodeFS.readFileSync(path, "utf8"))
      .map((entry) => entry.path)
      .filter((name) => !isBuiltin(name) && name !== "bun" && !name.startsWith("bun:"));
    return {
      label,
      ok: unresolved.length === 0,
      detail: unresolved.length === 0 ? path : `unbundled imports: ${unresolved.join(", ")}`,
    };
  } catch (err) {
    return { label, ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
};

const checkSkills = (skillsRoot: string): LayoutCheck => {
  const skillsDir = NodePath.join(skillsRoot, "skills");
  const skills = NodeFS.existsSync(skillsDir)
    ? NodeFS.readdirSync(skillsDir).filter((name) =>
        isNonEmptyFile(NodePath.join(skillsDir, name, "SKILL.md")),
      )
    : [];
  return { label: "astack/skills", ok: skills.length > 0, detail: `${skills.length} skills` };
};

export const checkBundleLayout = (layout: DesktopBundleLayout): ReadonlyArray<LayoutCheck> => [
  { label: "app executable", ok: isNonEmptyFile(layout.executable), detail: layout.executable },
  {
    label: "scuttle-bun sidecar",
    ok: isNonEmptyFile(layout.bunRuntime),
    detail: layout.bunRuntime,
  },
  checkSelfContainedScript("server/server.mjs", layout.serverScript),
  checkSelfContainedScript("server/stdioBridge.mjs", layout.stdioBridge),
  ...checkWebAssets(layout.webDistDir),
  checkSkills(layout.skillsRoot),
];
