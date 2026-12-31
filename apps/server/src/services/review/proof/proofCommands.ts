import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ProofCheckKind, ReviewProof } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface PlannedCheck {
  readonly kind: ProofCheckKind;
  readonly directory: string;
  readonly command: string;
}

type Unavailable = Extract<ReviewProof, { readonly kind: "unavailable" }>["reason"];
export type ProofPlan =
  | { readonly kind: "checks"; readonly checks: ReadonlyArray<PlannedCheck> }
  | { readonly kind: "unavailable"; readonly reason: Unavailable };

const KINDS: ReadonlyArray<ProofCheckKind> = ["typecheck", "lint", "test"];
const MAX_PACKAGES = 3;
const MANIFESTS = ["package.json", "Cargo.toml", "go.mod", "pyproject.toml"];

const Dependencies = Schema.optionalKey(Schema.Record(Schema.String, Schema.String));
const PackageManifest = Schema.Struct({
  scripts: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  packageManager: Schema.optionalKey(Schema.String),
  dependencies: Dependencies,
  devDependencies: Dependencies,
});
const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(PackageManifest));

const SCRIPT_NAMES: Readonly<Record<ProofCheckKind, ReadonlyArray<string>>> = {
  typecheck: ["typecheck", "type-check", "check-types", "check:types", "types:check", "tsc"],
  lint: ["lint", "lint:check"],
  test: ["test", "test:unit"],
};
const NOT_A_CHECK = /no test specified|--watch(?!(?:All)?=false)|--fix\b/;

const LOCKFILES: ReadonlyArray<readonly [string, string]> = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

const readManifest = (directory: string) => {
  try {
    return Option.getOrNull(decodeManifest(readFileSync(join(directory, "package.json"), "utf8")));
  } catch {
    return null;
  }
};

const packageManager = (root: string): string => {
  const pinned = /^(bun|pnpm|yarn|npm)@/.exec(readManifest(root)?.packageManager ?? "")?.[1];
  return pinned ?? LOCKFILES.find(([file]) => existsSync(join(root, file)))?.[1] ?? "npm";
};

const scriptChecks = (root: string, directory: string): PlannedCheck[] => {
  const manifest = readManifest(join(root, directory));
  if (!manifest) return [];
  const runner = packageManager(root);
  return KINDS.flatMap((kind) => {
    const script = SCRIPT_NAMES[kind].find((name) => {
      const body = manifest.scripts?.[name];
      return body !== undefined && !NOT_A_CHECK.test(body);
    });
    return script ? [{ kind, directory, command: `${runner} run ${script}` }] : [];
  });
};

const toolchainChecks = (root: string, directory: string): PlannedCheck[] => {
  const has = (file: string) => existsSync(join(root, directory, file));
  if (has("Cargo.toml"))
    return [
      { kind: "typecheck", directory, command: "cargo check --all-targets" },
      { kind: "test", directory, command: "cargo test" },
    ];
  if (has("go.mod"))
    return [
      { kind: "typecheck", directory, command: "go build ./..." },
      { kind: "lint", directory, command: "go vet ./..." },
      { kind: "test", directory, command: "go test ./..." },
    ];
  if (has("pyproject.toml") && (has("tests") || has("test")))
    return [
      { kind: "test", directory, command: `${has("uv.lock") ? "uv run" : "python -m"} pytest` },
    ];
  return [];
};

const needsInstall = (root: string, checks: ReadonlyArray<PlannedCheck>) =>
  checks.some(({ directory, command }) => {
    if (!/^(?:bun|pnpm|yarn|npm) run /.test(command)) return false;
    const manifest = readManifest(join(root, directory));
    const wanted = { ...manifest?.dependencies, ...manifest?.devDependencies };
    if (Object.keys(wanted).length === 0) return false;
    return ![root, join(root, directory)].some(
      (folder) => existsSync(join(folder, "node_modules")) || existsSync(join(folder, ".pnp.cjs")),
    );
  });

const nearestPackage = (root: string, file: string): string | undefined => {
  for (let folder = dirname(file); folder !== "."; folder = dirname(folder)) {
    if (MANIFESTS.some((manifest) => existsSync(join(root, folder, manifest)))) return folder;
  }
  return undefined;
};

/** Uses the commands a project already declares. A root script covers its packages for that kind. */
export const planProof = (root: string, changedFiles: ReadonlyArray<string>): ProofPlan => {
  if (!existsSync(root)) return { kind: "unavailable", reason: "no-worktree" };
  const checksIn = (directory: string) => {
    const scripts = scriptChecks(root, directory);
    return scripts.length > 0 ? scripts : toolchainChecks(root, directory);
  };
  const atRoot = checksIn(".");
  const packages = [
    ...new Set(changedFiles.flatMap((file) => nearestPackage(root, file) ?? [])),
  ].slice(0, MAX_PACKAGES);
  const covered = new Set(atRoot.map((check) => check.kind));
  const inPackages = packages.flatMap(checksIn).filter((check) => !covered.has(check.kind));
  const checks = [...atRoot, ...inPackages].toSorted(
    (a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind),
  );
  if (checks.length === 0) return { kind: "unavailable", reason: "no-checks" };
  if (needsInstall(root, checks)) return { kind: "unavailable", reason: "no-dependencies" };
  return { kind: "checks", checks };
};
