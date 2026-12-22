import * as NodeFS from "node:fs";
import { isBuiltin } from "node:module";
import * as NodePath from "node:path";
import { speechRuntimePackages } from "../desktop-speech.ts";

export interface DesktopBundleLayout {
  readonly kind: "desktop-bundle";
  readonly bundleDir: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly executable: string;
  readonly bunRuntime: string;
  readonly resourcesDir: string;
  readonly serverScript: string;
  readonly serverModulesDir: string;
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

const BINARY_HEADER_BYTES = 4096;

const readBinaryArch = (path: string): string | null => {
  let fd: number;
  try {
    fd = NodeFS.openSync(path, "r");
  } catch {
    return null;
  }
  try {
    const bytes = new Uint8Array(BINARY_HEADER_BYTES);
    const read = NodeFS.readSync(fd, bytes, 0, bytes.length, 0);
    const view = new DataView(bytes.buffer, 0, read);
    if (read >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a && read >= 0x40) {
      const pe = view.getUint32(0x3c, true);
      if (pe + 6 <= read && view.getUint32(pe, true) === 0x00004550) {
        const machine = view.getUint16(pe + 4, true);
        return machine === 0x8664 ? "x64" : machine === 0xaa64 ? "arm64" : null;
      }
    }
    if (
      read >= 20 &&
      bytes[0] === 0x7f &&
      bytes[1] === 0x45 &&
      bytes[2] === 0x4c &&
      bytes[3] === 0x46
    ) {
      const machine = view.getUint16(18, bytes[5] !== 2);
      return machine === 0x3e ? "x64" : machine === 0xb7 ? "arm64" : null;
    }
    if (read >= 8) {
      const magic = view.getUint32(0, true);
      if (magic === 0xfeedfacf || magic === 0xfeedface) {
        const cpu = view.getUint32(4, true);
        return cpu === 0x01000007 ? "x64" : cpu === 0x0100000c ? "arm64" : null;
      }
    }
    return null;
  } finally {
    NodeFS.closeSync(fd);
  }
};

const resolveDirs = (bundleDir: string) => {
  const at = (...parts: ReadonlyArray<string>) => NodePath.join(bundleDir, ...parts);
  const infoPlist = at("Contents/Info.plist");
  if (NodeFS.existsSync(infoPlist)) {
    const named = readPlistExecutable(NodeFS.readFileSync(infoPlist, "utf8"));
    return {
      platform: "darwin" as const,
      exeDir: at("Contents/MacOS"),
      resourcesDir: at("Contents/Resources"),
      named,
    };
  }
  if (NodeFS.existsSync(at("usr/bin"))) {
    const libDir = at("usr/lib");
    const appLib = NodeFS.existsSync(libDir)
      ? NodeFS.readdirSync(libDir).find((name) =>
          NodeFS.existsSync(NodePath.join(libDir, name, "server")),
        )
      : undefined;
    return {
      platform: "linux" as const,
      exeDir: at("usr/bin"),
      resourcesDir: at("usr/lib", appLib ?? "scuttle"),
      named: null,
    };
  }
  return {
    platform: "win32" as const,
    exeDir: bundleDir,
    resourcesDir: bundleDir,
    named: null,
  };
};

// Tauri puts the app and its sidecar in one folder (Contents/MacOS, usr/bin, or the Windows
// install folder) and the mapped resources in Contents/Resources, usr/lib/<product>, or beside the exe.
export const resolveBundleLayout = (bundleDir: string): DesktopBundleLayout => {
  const { exeDir, resourcesDir, named, platform } = resolveDirs(bundleDir);
  const files = listFiles(exeDir);
  const executable = named ?? pickAppExecutable(files) ?? "missing-app-executable";
  const bunRuntime = files.includes(`${SIDECAR}.exe`) ? `${SIDECAR}.exe` : SIDECAR;
  const bunRuntimePath = NodePath.join(exeDir, bunRuntime);
  return {
    kind: "desktop-bundle",
    bundleDir,
    platform,
    arch: readBinaryArch(bunRuntimePath) ?? process.arch,
    executable: NodePath.join(exeDir, executable),
    bunRuntime: bunRuntimePath,
    resourcesDir,
    serverScript: NodePath.join(resourcesDir, "server/server.mjs"),
    serverModulesDir: NodePath.join(resourcesDir, "server/node_modules"),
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

const checkSpeechRuntime = (layout: DesktopBundleLayout): LayoutCheck => {
  const modules = layout.serverModulesDir;
  const expected = speechRuntimePackages(layout.platform, layout.arch);
  const issues: string[] = [];
  if (!isNonEmptyFile(NodePath.join(modules, expected.transcribe, "dist/index.js"))) {
    issues.push(`missing ${expected.transcribe}/dist/index.js`);
  }
  if (!isNonEmptyFile(NodePath.join(modules, expected.koffi, "index.js"))) {
    issues.push(`missing ${expected.koffi}/index.js`);
  }
  const backendRoot = NodePath.join(modules, "@transcribe-cpp");
  const backends = NodeFS.existsSync(backendRoot)
    ? NodeFS.readdirSync(backendRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => `@transcribe-cpp/${entry.name}`)
    : [];
  if (backends.length !== 1) {
    issues.push(`expected one @transcribe-cpp backend, found ${backends.length}`);
  } else {
    const backend = backends[0]!;
    if (backend !== expected.backend) {
      issues.push(`expected backend ${expected.backend}, found ${backend}`);
    } else if (!isNonEmptyFile(NodePath.join(modules, backend, "contract.json"))) {
      issues.push(`missing ${backend}/contract.json`);
    }
  }
  if (!isNonEmptyFile(NodePath.join(modules, expected.koffiNative, "package.json"))) {
    issues.push(`missing ${expected.koffiNative}`);
  }
  return {
    label: "server speech runtime",
    ok: issues.length === 0,
    detail:
      issues.length === 0 ? `${expected.backend}, ${expected.koffiNative}` : issues.join("; "),
  };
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
  checkSpeechRuntime(layout),
  ...checkWebAssets(layout.webDistDir),
  checkSkills(layout.skillsRoot),
];
