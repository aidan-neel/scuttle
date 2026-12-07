const MAIN = `scuttle: run Scuttle on this machine and link it to Scuttle Connect

Usage:
  scuttle <command> [options]

Commands:
  serve      Run the Scuttle app and server for your browser
  pair       Get a pairing code and link this machine to your account
  status     Show whether this machine is linked and online
  unpair     Unlink this machine and delete its saved credentials
  connect    Stay online in the foreground: heartbeat to Scuttle Connect
  agent      Run connect in the background (start, stop, status)

Options:
  -h, --help     Show help (also: scuttle <command> --help)
  -v, --version  Print the version

Environment:
  SCUTTLE_CONNECT_URL  Scuttle Connect server (default https://api.usescuttle.com)
  SCUTTLE_HOME         Where credentials and app state live (default ~/.scuttle)

Get started:
  scuttle serve                 Use Scuttle in your browser at http://127.0.0.1:4310
  scuttle pair                  Link this machine to your Scuttle Connect account
  scuttle agent start           Keep it online in the background while serve runs
`;

const COMMANDS: Record<string, string> = {
  serve: `Usage: scuttle serve [--port N] [--host ADDR] [--state-dir DIR] [--open]

Runs the Scuttle server with the web app built in, until you press Ctrl-C.
Run it in a project folder to add that project on first start.

  --port N         Port to listen on (default 4310; 0 picks a free port)
  --host ADDR      Address to listen on (default 127.0.0.1). A non-loopback address
                   lets other machines reach Scuttle, which has no login.
  --state-dir DIR  Where the database and worktrees live (default SCUTTLE_HOME, ~/.scuttle)
  --open           Open the app in your browser

To show this machine in Scuttle Connect, run \`scuttle pair\` once, then
\`scuttle agent start\`. It reports whether serve answers at its --local-url
(default http://127.0.0.1:4310), so pass --local-url if you change --port or --host.
`,
  pair: `Usage: scuttle pair [--server URL] [--name NAME] [--force]

Prints an 8-character code. Enter it in Scuttle, under Settings, Connect & Account,
or open the approve URL, to link this machine to your account.

  --server URL   Scuttle Connect server (https; plain http only for localhost)
  --name NAME    Name shown in the app (default: this machine's hostname)
  --force        Pair again even if this machine is already paired
`,
  status: `Usage: scuttle status [--server URL]

Shows the saved pairing and asks Scuttle Connect whether this machine is online.
--server, like SCUTTLE_CONNECT_URL, must name the server this machine is paired with.
`,
  unpair: `Usage: scuttle unpair [--server URL] [--force]

Unlinks this machine from Scuttle Connect and deletes the saved credentials.

  --force   Delete the credentials even if Scuttle Connect cannot be reached

--server, like SCUTTLE_CONNECT_URL, must name the server this machine is paired with.
`,
  connect: `Usage: scuttle connect [--server URL] [--local-url URL]

Heartbeats to Scuttle Connect until you press Ctrl-C, and reports whether a local
Scuttle server, such as \`scuttle serve\`, answers at --local-url
(default http://127.0.0.1:4310).
--server, like SCUTTLE_CONNECT_URL, must name the server this machine is paired with.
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
