import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const REPO_ROOT = NodePath.join(import.meta.dirname, "..");
const WEB_DIR = NodePath.join(REPO_ROOT, "apps/web");
const ROUTE_TREE = NodePath.join(WEB_DIR, "src/routeTree.gen.ts");
const LOCAL_TSC = NodePath.join(REPO_ROOT, "node_modules/.bin/tsc");
const TSC = NodeFS.existsSync(LOCAL_TSC) ? [LOCAL_TSC] : ["bunx", "tsc"];

const baseTargets = [
  "packages/contracts",
  "packages/shared",
  "packages/client-runtime",
  "apps/server",
  "apps/web",
  "apps/desktop",
  "apps/site",
  "apps/cli",
  "scripts",
  "scripts/e2e",
  "e2e",
];

const targets = baseTargets.filter((target) =>
  NodeFS.existsSync(NodePath.join(REPO_ROOT, target, "tsconfig.json")),
);

interface Result {
  readonly label: string;
  readonly code: number;
  readonly output: string;
}

const run = async (label: string, cmd: readonly string[], cwd = REPO_ROOT): Promise<Result> => {
  const proc = Bun.spawn([...cmd], { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { label, code, output: `${stdout}${stderr}` };
};

// Resolving the Vite config runs the TanStack Router plugin's configResolved hook, which writes
// the route tree in under a second instead of a full `vite build`. It runs every time because the
// file is untracked, so a merge that adds a route leaves an existing one stale.
const GENERATE_ROUTES = `
import { resolveConfig } from "vite";
await resolveConfig({ configFile: "vite.config.ts", logLevel: "silent" }, "build");
`;

const generateRouteTree = async (): Promise<Result | null> => {
  const result = await run("apps/web route tree", ["bun", "-e", GENERATE_ROUTES], WEB_DIR);
  if (result.code === 0 && !NodeFS.existsSync(ROUTE_TREE)) {
    return {
      ...result,
      code: 1,
      output: `${result.output}Route generation finished without writing ${ROUTE_TREE}. Run \`bun run --filter @scuttle/web build\` to see why.\n`,
    };
  }

  return result.code === 0 ? null : result;
};

const typecheck = (target: string) =>
  run(target, [...TSC, "--project", `${target}/tsconfig.json`, "--noEmit"]);

const checkWeb = async (): Promise<Result> => {
  const routes = await generateRouteTree();

  return routes ?? typecheck("apps/web");
};

const results = await Promise.all(
  targets.map((target) => (target === "apps/web" ? checkWeb() : typecheck(target))),
);
const failures = results.filter((result) => result.code !== 0);

for (const failure of failures) {
  console.error(`\n✗ ${failure.label} (exit ${failure.code})\n${failure.output.trimEnd()}`);
}

if (failures.length > 0) {
  process.exit(1);
}

console.log(`typecheck ok (${targets.length} projects)`);
