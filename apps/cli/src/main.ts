import { runCli } from "./cli.ts";
import { realDeps } from "./realDeps.ts";

const controller = new AbortController();

process.once("SIGINT", () => controller.abort());
process.once("SIGTERM", () => controller.abort());

const code = await runCli(process.argv.slice(2), realDeps(controller.signal));

process.exit(code);
