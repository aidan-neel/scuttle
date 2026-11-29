import { runTogether } from "./run-together.ts";

await runTogether([
  ["bun", "--filter", "@scuttle/server", "dev"],
  ["bun", "--filter", "@scuttle/web", "dev"],
]);
