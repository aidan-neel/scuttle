const MAIN = `scuttle: link this machine to Scuttle Cloud

Usage:
  scuttle <command> [options]

Commands:
  pair       Get a pairing code and link this machine to your account
  status     Show whether this machine is linked and online
  unpair     Unlink this machine and delete its saved credentials
  connect    Stay online in the foreground: heartbeat to Scuttle Cloud
  agent      Run connect in the background (start, stop, status)

Options:
  -h, --help     Show help (also: scuttle <command> --help)
  -v, --version  Print the version

Environment:
  SCUTTLE_CLOUD_URL  Scuttle Cloud server (default https://api.usescuttle.com)
  SCUTTLE_HOME       Where credentials live (default ~/.scuttle)
`;

const COMMANDS: Record<string, string> = {
  pair: `Usage: scuttle pair [--server URL] [--name NAME] [--force]

Prints an 8-character code. Enter it in Scuttle, under Settings, Cloud & Account,
or open the approve URL, to link this machine to your account.

  --server URL   Scuttle Cloud server (https; plain http only for localhost)
  --name NAME    Name shown in the app (default: this machine's hostname)
  --force        Pair again even if this machine is already paired
`,
  status: `Usage: scuttle status [--server URL]

Shows the saved pairing and asks the cloud whether this machine is online.
--server, like SCUTTLE_CLOUD_URL, must name the server this machine is paired with.
`,
  unpair: `Usage: scuttle unpair [--server URL] [--force]

Unlinks this machine from the cloud and deletes the saved credentials.

  --force   Delete the credentials even if the cloud cannot be reached

--server, like SCUTTLE_CLOUD_URL, must name the server this machine is paired with.
`,
  connect: `Usage: scuttle connect [--server URL] [--local-url URL]

Heartbeats to Scuttle Cloud until you press Ctrl-C, and reports whether a local
Scuttle server answers at --local-url (default http://127.0.0.1:4310).
--server, like SCUTTLE_CLOUD_URL, must name the server this machine is paired with.
`,
  agent: `Usage: scuttle agent <start|stop|status> [--local-url URL]

Runs "scuttle connect" in the background. The log is <SCUTTLE_HOME>/agent.log.

  start   Launch the background agent
  stop    Stop it
  status  Show whether it is running
`,
};

export const helpFor = (command: string | undefined): string =>
  (command && Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined) ?? MAIN;

export const isCommand = (name: string): boolean => Object.hasOwn(COMMANDS, name);
