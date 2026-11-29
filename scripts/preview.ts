import { runTogether } from "./run-together.ts";

const build = Bun.spawnSync(["bun", "--filter", "@scuttle/web", "build"], {
  stdout: "inherit",
  stderr: "inherit",
});
if (build.exitCode !== 0) process.exit(build.exitCode);

await runTogether([
  ["bun", "--filter", "@scuttle/server", "start"],
  ["bun", "--filter", "@scuttle/web", "preview"],
]);
