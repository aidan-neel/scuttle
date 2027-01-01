const MAIN = `scuttle: run Scuttle on this machine and link it to Scuttle Connect

Usage:
  scuttle <command> [options]

Commands:
  serve      Run the Scuttle app and server for your browser
  open       Sign in to the running Scuttle from your browser
  pair       Link this machine to your account and keep it online in the background
  status     Show whether this machine is linked, online, and running its service
  unpair     Unlink this machine, remove its service, and delete its credentials
  service    Manage the always-on background service (install, uninstall, status, restart)
  connect    Stay online in the foreground: heartbeat to Scuttle Connect
  agent      Run connect in the background until logout (start, stop, status)
  mcp        Let other apps, such as T3 Code or Claude Code, message your agents over MCP
  update     Update the scuttle binary to the latest release and restart the service

Options:
  -h, --help     Show help (also: scuttle <command> --help)
  -v, --version  Print the version

Environment:
  SCUTTLE_CONNECT_URL  Scuttle Connect server (default https://api.usescuttle.com)
  SCUTTLE_HOME         Where credentials and app state live (default ~/.scuttle)

Get started:
  scuttle serve --open          Use Scuttle in your browser
  scuttle pair                  Link this machine and keep it online, even after a restart
  scuttle service status        Check the always-on background service
`;

const COMMANDS: Record<string, string> = {
  serve: `Usage: scuttle serve [--port N] [--host ADDR] [--state-dir DIR] [--open]

Runs the Scuttle server with the web app built in, until you press Ctrl-C.
Run it in a project folder to add that project on first start.

  --port N         Port to listen on (default 4310; 0 picks a free port)
  --host ADDR      Address to listen on (default 127.0.0.1). A non-loopback address
                   lets other machines reach Scuttle over plain HTTP.
  --state-dir DIR  Where the database and worktrees live (default SCUTTLE_HOME, ~/.scuttle)
  --open           Open the app in your browser, signed in

Set SCUTTLE_ALLOWED_HOSTS to a comma-separated list of host names to reach Scuttle
through a name of your own, such as a reverse proxy.

To use this machine from Scuttle Connect, run \`scuttle pair\` once. It installs a
background service that serves Scuttle at http://127.0.0.1:4310 and keeps the
machine online, so you do not need to keep \`scuttle serve\` running.
`,
  open: `Usage: scuttle open [--data-dir DIR]

Prints a sign-in link for the running Scuttle and opens it in your browser. The
link works once, for 5 minutes. The browser then stays signed in for 90 days.

  --data-dir    Scuttle's data folder (default: the running Scuttle app or server;
                also read from SCUTTLE_DATA_DIR or SCUTTLE_DB_PATH)
`,
  pair: `Usage: scuttle pair [--server URL] [--name NAME] [--force] [--no-service]

Prints an 8-character code. Enter it in Scuttle, under Settings, Connect & Account,
or open the approve URL, to link this machine to your account.

Once approved, it installs and starts an always-on background service (a systemd
user service on Linux, a launchd agent on macOS). The service serves Scuttle at
http://127.0.0.1:4310 and heartbeats to Scuttle Connect, and it comes back after
restarts, logouts, sleep, and network drops.

  --server URL   Scuttle Connect server (https; plain http only for localhost)
  --name NAME    Name shown in the app (default: this machine's hostname)
  --force        Pair again even if this machine is already paired
  --no-service   Only save the credentials; do not install the background service
`,
  status: `Usage: scuttle status [--server URL]

Shows the saved pairing, whether the background service is running, and whether
Scuttle Connect sees this machine online.
--server, like SCUTTLE_CONNECT_URL, must name the server this machine is paired with.
`,
  unpair: `Usage: scuttle unpair [--server URL] [--force]

Unlinks this machine from Scuttle Connect, stops and removes the background
service, and deletes the saved credentials.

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
It does not survive a restart; \`scuttle pair\` installs a service that does.

  start   Launch the background agent
  stop    Stop it
  status  Show whether it is running
`,
  mcp: `Usage: scuttle mcp [config|rotate-token] [--data-dir DIR]

Connects MCP clients on this machine to your agents. With no subcommand it
runs an MCP server on stdin and stdout that forwards to the running Scuttle, so a
client config only needs { "command": "scuttle", "args": ["mcp"] }.

  config        Print ready-to-paste configs for T3 Code, Claude Code, Codex, and HTTP
  rotate-token  Replace the Scuttle MCP token; HTTP clients then need the new one
  --data-dir    Scuttle's data folder (default: the running Scuttle app or server;
                also read from SCUTTLE_DATA_DIR or SCUTTLE_DB_PATH)

Scuttle must be running: open the app or run \`scuttle serve\`.
`,
  service: `Usage: scuttle service <install|uninstall|status|restart>

Manages the always-on background service that \`scuttle pair\` installs. It serves
Scuttle at http://127.0.0.1:4310 and heartbeats to Scuttle Connect, restarts if it
stops, starts at boot or login, and checks in right away after sleep.

  install    Write the service definition and start it (needs a pairing)
  uninstall  Stop the service and remove its definition
  status     Show whether the service is running
  restart    Restart the service, for example after updating scuttle

Linux uses a systemd user service, ~/.config/systemd/user/scuttle-connect.service.
macOS uses a launchd agent, ~/Library/LaunchAgents/com.usescuttle.connect.plist.
`,
  update: `Usage: scuttle update [--check]

Downloads the latest standalone scuttle release from GitHub, verifies its SHA-256
checksum, replaces this binary atomically, and restarts the background service if
it is running.

  --check    Check whether a newer release is available without installing it
`,
};

export const helpFor = (command: string | undefined): string =>
  (command && Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined) ?? MAIN;

export const isCommand = (name: string): boolean => Object.hasOwn(COMMANDS, name);
