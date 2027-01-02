import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import {
  buildUpdaterFragment,
  DEFAULT_REPO,
  fragmentFileName,
  isUpdaterPlatform,
  mergeUpdaterManifest,
  parseUpdaterFragment,
  parseUpdaterManifest,
  UPDATER_PLATFORMS,
} from "./updater.ts";

const USAGE = `Usage:
  bun scripts/release/merge-updater-manifest.ts fragment --platform <platform> --tag v1.2.3
      [--artifacts apps/desktop/artifacts] [--repo owner/name] [--out-dir .]
      Write updater-<platform>.json from the platform's updater assets and their .sig files.
  bun scripts/release/merge-updater-manifest.ts merge --tag v1.2.3 --fragments <dir>
      [--base latest.json] [--require-all] [--out latest.json] [--repo owner/name] [--artifacts <dir>]
      Merge updater fragments (and an existing latest.json for the same version) into the
      Tauri v2 updater manifest. The rolling nightly release uses --tag nightly with
      --nightly-version 1.2.4-nightly.42.20270102.

Platforms: ${UPDATER_PLATFORMS.join(", ")}`;

const readJson = (path: string): unknown => JSON.parse(NodeFS.readFileSync(path, "utf8"));

const writeJson = (path: string, value: unknown): void => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  console.log(`Wrote ${path}`);
};

const stringValue = (value: string | boolean | undefined): string | undefined =>
  typeof value === "string" ? value : undefined;

const requireOption = (value: string | undefined, flag: string): string => {
  if (value === undefined || value.trim() === "")
    throw new Error(`${flag} is required.\n\n${USAGE}`);
  return value;
};

const writeFragment = (values: Record<string, string | boolean | undefined>): void => {
  const platform = requireOption(stringValue(values.platform), "--platform");
  if (!isUpdaterPlatform(platform)) {
    throw new Error(`--platform must be one of ${UPDATER_PLATFORMS.join(", ")}, not ${platform}.`);
  }
  const artifactsDir = NodePath.resolve(stringValue(values.artifacts) ?? "apps/desktop/artifacts");
  const fragment = buildUpdaterFragment({
    platform,
    assets: NodeFS.readdirSync(artifactsDir),
    readSignature: (asset) => {
      const path = NodePath.join(artifactsDir, `${asset}.sig`);
      return NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : null;
    },
    repo: stringValue(values.repo) ?? process.env.GITHUB_REPOSITORY ?? DEFAULT_REPO,
    tag: requireOption(stringValue(values.tag), "--tag"),
  });
  const outDir = NodePath.resolve(stringValue(values["out-dir"]) ?? ".");
  writeJson(NodePath.join(outDir, fragmentFileName(platform)), fragment);
};

const writeManifest = (values: Record<string, string | boolean | undefined>): void => {
  const fragmentsDir = NodePath.resolve(
    requireOption(stringValue(values.fragments), "--fragments"),
  );
  const fragments = NodeFS.readdirSync(fragmentsDir)
    .filter((name) => /^updater-.+\.json$/.test(name))
    .toSorted()
    .map((name) => parseUpdaterFragment(readJson(NodePath.join(fragmentsDir, name))));
  const basePath = stringValue(values.base);
  const base =
    basePath !== undefined && NodeFS.existsSync(basePath)
      ? parseUpdaterManifest(readJson(basePath))
      : undefined;
  const manifest = mergeUpdaterManifest({
    tag: requireOption(stringValue(values.tag), "--tag"),
    repo: stringValue(values.repo) ?? process.env.GITHUB_REPOSITORY ?? DEFAULT_REPO,
    nightlyVersion: stringValue(values["nightly-version"]),
    pubDate: new Date(),
    fragments,
    base,
    requireAll: values["require-all"] === true,
  });
  const artifacts = stringValue(values.artifacts);
  if (artifacts !== undefined) {
    const files = new Set(
      NodeFS.readdirSync(artifacts, { withFileTypes: true })
        .filter((file) => file.isFile())
        .map((file) => file.name),
    );
    for (const { url, signature } of Object.values(manifest.platforms)) {
      const asset = NodePath.basename(url);
      if (!files.has(asset)) throw new Error(`Missing updater asset ${asset}.`);
      const sig = `${asset}.sig`;
      if (
        !files.has(sig) ||
        NodeFS.readFileSync(NodePath.join(artifacts, sig), "utf8").trim() !== signature
      ) {
        throw new Error(`Missing or mismatched signature ${sig}.`);
      }
    }
  }
  writeJson(NodePath.resolve(stringValue(values.out) ?? "latest.json"), manifest);
  console.log(`Platforms: ${Object.keys(manifest.platforms).join(", ") || "none"}`);
};

const main = (): void => {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      platform: { type: "string" },
      tag: { type: "string" },
      "nightly-version": { type: "string" },
      artifacts: { type: "string" },
      repo: { type: "string" },
      "out-dir": { type: "string" },
      fragments: { type: "string" },
      base: { type: "string" },
      out: { type: "string" },
      "require-all": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command] = positionals;
  if (values.help || positionals.length !== 1) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }
  if (command === "fragment") return writeFragment(values);
  if (command === "merge") return writeManifest(values);
  throw new Error(`Unknown command "${command}".\n\n${USAGE}`);
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
