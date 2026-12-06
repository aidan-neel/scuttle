import { MCP_STDIO_BRIDGE_COMMAND, runStdioBridgeFromEnv } from "@scuttle/server/stdioBridge";

import { runCli } from "./cli.ts";
import { realDeps } from "./realDeps.ts";

const argv = process.argv.slice(2);

if (argv[0] === MCP_STDIO_BRIDGE_COMMAND) process.exit(await runStdioBridgeFromEnv(process.env));

const controller = new AbortController();

process.once("SIGINT", () => controller.abort());
process.once("SIGTERM", () => controller.abort());

const code = await runCli(argv, realDeps(controller.signal));

process.exit(code);
