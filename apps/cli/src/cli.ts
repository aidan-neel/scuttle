import { parseArgs } from "node:util";

import { agentCommand } from "./commands/agent.ts";
import { connectCommand } from "./commands/connect.ts";
import { mcpCommand } from "./commands/mcp.ts";
import { openCommand } from "./commands/open.ts";
import { pairCommand } from "./commands/pair.ts";
import { serveCommand } from "./commands/serve.ts";
import { serviceCommand } from "./commands/service.ts";
import { statusCommand } from "./commands/status.ts";
import { unpairCommand } from "./commands/unpair.ts";
import { updateCommand } from "./commands/update.ts";
import { type CliDeps, say, warn } from "./deps.ts";
import { helpFor, isCommand } from "./help.ts";

const OPTIONS = {
  server: { type: "string" },
  name: { type: "string" },
  force: { type: "boolean" },
  "no-service": { type: "boolean" },
  "local-url": { type: "string" },
  port: { type: "string" },
  host: { type: "string" },
  "state-dir": { type: "string" },
  "data-dir": { type: "string" },
  open: { type: "boolean" },
  check: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  let parsed: ReturnType<typeof parse>;

  try {
    parsed = parse(argv);
  } catch (error) {
    warn(
      deps,
      `${error instanceof Error ? error.message : String(error)}\nRun \`scuttle --help\` for usage.`,
    );

    return 2;
  }

  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;

  if (values.version) {
    say(deps, deps.version);

    return 0;
  }

  if (values.help || command === undefined || command === "help") {
    say(deps, helpFor(command === "help" ? rest[0] : command));

    return command === undefined && !values.help ? 2 : 0;
  }

  if (!isCommand(command)) {
    warn(deps, `Unknown command "${command}".\n\n${helpFor(undefined)}`);

    return 2;
  }

  const server = values.server;
  const force = values.force ?? false;

  switch (command) {
    case "serve":
      return serveCommand(deps, {
        port: values.port,
        host: values.host,
        stateDir: values["state-dir"],
        open: values.open ?? false,
      });
    case "open":
      return openCommand(deps, { dataDir: values["data-dir"] });
    case "pair":
      return pairCommand(deps, {
        server,
        name: values.name,
        force,
        noService: values["no-service"] ?? false,
      });
    case "status":
      return statusCommand(deps, { server });
    case "unpair":
      return unpairCommand(deps, { server, force });
    case "connect":
      return connectCommand(deps, { server, localUrl: values["local-url"] });
    case "service":
      return serviceCommand(deps, rest[0]);
    case "mcp":
      return mcpCommand(deps, rest[0], { dataDir: values["data-dir"] });
    case "update":
      return updateCommand(deps, { check: values.check ?? false });
    default:
      return agentCommand(deps, rest[0], { server, localUrl: values["local-url"] });
  }
}

function parse(argv: readonly string[]) {
  return parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
}
