import * as NodeFS from "node:fs";
import { isBuiltin } from "node:module";
import * as NodePath from "node:path";

export interface DesktopBundleLayout {
  readonly kind: "desktop-bundle";
  readonly bundleDir: string;
  readonly launcher: string;
  readonly bunRuntime: string;
  readonly resourcesDir: string;
  readonly bunEntry: string;
  readonly serverScript: string;
  readonly stdioBridge: string;
  readonly webDistDir: string;
  readonly skillsRoot: string;
}

export interface LayoutCheck {
  readonly label: string;
  readonly ok: boolean;
  readonly detail: string;
}

const WINDOWS_LAUNCHER = "bin/launcher.exe";
const MACOS_LAUNCHER = "Contents/MacOS/launcher";

export const resolveBundleLayout = (bundleDir: string): DesktopBundleLayout => {
  const has = (rel: string) => NodeFS.existsSync(NodePath.join(bundleDir, rel));
  const [launcher, bunRuntime, resources] = has(WINDOWS_LAUNCHER)
    ? ([WINDOWS_LAUNCHER, "bin/bun.exe", "Resources"] as const)
    : has(MACOS_LAUNCHER)
      ? ([MACOS_LAUNCHER, "Contents/MacOS/bun", "Contents/Resources"] as const)
      : (["bin/launcher", "bin/bun", "Resources"] as const);
  const at = (...parts: ReadonlyArray<string>) => NodePath.join(bundleDir, ...parts);
  return {
    kind: "desktop-bundle",
    bundleDir,
    launcher: at(launcher),
    bunRuntime: at(bunRuntime),
    resourcesDir: at(resources),
    bunEntry: at(resources, "app/bun/index.js"),
    serverScript: at(resources, "app/wsl-server/server.mjs"),
    stdioBridge: at(resources, "app/wsl-server/stdioBridge.mjs"),
    webDistDir: at(resources, "app/views/mainview"),
    skillsRoot: at(resources, "app/astack"),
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
    return [{ label: "views/mainview/index.html", ok: false, detail: `missing ${indexPath}` }];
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
      label: "views/mainview/index.html loads a module script",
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

const checkManifest = (label: string, path: string, expectedKeys: ReadonlyArray<string>) => {
  if (!isNonEmptyFile(path)) return { label, ok: false, detail: `missing ${path}` };
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(path, "utf8"));
    const absent = expectedKeys.filter(
      (key) => typeof parsed !== "object" || parsed === null || !(key in parsed),
    );
    return {
      label,
      ok: absent.length === 0,
      detail: absent.length === 0 ? path : `missing keys: ${absent.join(", ")}`,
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
  { label: "launcher binary", ok: isNonEmptyFile(layout.launcher), detail: layout.launcher },
  { label: "Bun runtime binary", ok: isNonEmptyFile(layout.bunRuntime), detail: layout.bunRuntime },
  checkManifest("build.json", NodePath.join(layout.resourcesDir, "build.json"), [
    "mainProcess",
    "electrobunVersion",
  ]),
  checkManifest("version.json", NodePath.join(layout.resourcesDir, "version.json"), [
    "version",
    "identifier",
    "channel",
  ]),
  checkSelfContainedScript("bun/index.js", layout.bunEntry),
  checkSelfContainedScript("wsl-server/server.mjs", layout.serverScript),
  checkSelfContainedScript("wsl-server/stdioBridge.mjs", layout.stdioBridge),
  ...checkWebAssets(layout.webDistDir),
  checkSkills(layout.skillsRoot),
];
