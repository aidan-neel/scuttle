import { MCP_STDIO_BRIDGE_COMMAND, runStdioBridgeFromEnv } from "@scuttle/server/stdioBridge";

import { runCli } from "./cli.ts";
import { realDeps } from "./realDeps.ts";

const argv = process.argv.slice(2);

if (argv[0] === MCP_STDIO_BRIDGE_COMMAND) {
  process.exitCode = await runStdioBridgeFromEnv(process.env);
} else {
  const controller = new AbortController();

  process.once("SIGINT", () => controller.abort());
  process.once("SIGTERM", () => controller.abort());
  process.exit(await runCli(argv, realDeps(controller.signal)));
}
