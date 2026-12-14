# Message Scuttleheads from other apps

Scuttle runs an MCP server for your Scuttleheads. Other MCP clients on the same machine, such as T3 Code,
Claude Code, Codex, and Cursor, can use it to list your Scuttleheads, see what a Scuttlehead is doing, and send a
Scuttlehead a message. A client can also wait for the Scuttlehead's reply.

Scuttle must be running: open the desktop app, or run `scuttle serve`.

## Connect a client

Use the `scuttle` CLI as a stdio MCP server. `scuttle mcp` finds the running Scuttle, reads its
token, and forwards each request. You never copy a token or a port, and the client keeps working
after Scuttle restarts on a new port.

### T3 Code, Cursor, and other JSON configs

Add a stdio server named `scuttleheads`:

```json
{
  "mcpServers": {
    "scuttleheads": { "command": "scuttle", "args": ["mcp"] }
  }
}
```

### Claude Code

```bash
claude mcp add scuttleheads -- scuttle mcp
```

### Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.scuttleheads]
command = "scuttle"
args = ["mcp"]
```

### Clients that only speak HTTP

The server also listens at `POST /mcp/bots` on the Scuttle server, for example
`http://127.0.0.1:4310/mcp/bots`. Every request needs `Authorization: Bearer <token>`. Run
`scuttle mcp config` to print a ready-to-paste HTTP config with the current URL and token. The port
can change when Scuttle restarts, so prefer stdio.

## Which Scuttle `scuttle mcp` uses

`scuttle mcp` uses the first of these that applies:

1. `--data-dir DIR`, the folder Scuttle keeps its database in.
2. `SCUTTLE_DATA_DIR`, or the folder of `SCUTTLE_DB_PATH`. The server reads the same variables.
3. The most recently started Scuttle that is still running. It looks in `SCUTTLE_HOME` (default
   `~/.scuttle`, used by `scuttle serve`), the desktop app's Stable and Dev data folders, the WSL
   backend folders `~/.local/share/scuttle` and `~/.local/share/scuttle-dev`, and `.scuttle` in the
   current folder.

On start, the server writes `<data dir>/mcp/bots.json` with its URL, process id, and token path. It
removes the file when it stops. The CLI does not read the data of a Scuttle desktop app on Windows
that runs its server inside WSL; run `scuttle mcp` inside WSL for that setup.

## Tools

| Tool                   | What it does                                                                                                                                                                                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scuttle_heads_list`   | Lists each Scuttlehead's id, name, project, description, status (`idle`, `running`, `waiting`, `failed`), primary thread id, last activity time, and queued messages.                                                                                                                           |
| `scuttle_head_read`    | Shows one Scuttlehead's status, last summary, and latest messages (default 6, at most 20). Long text ends with a truncation marker.                                                                                                                                                             |
| `scuttle_head_message` | Sends a Scuttlehead a message of up to 16,000 characters. An idle Scuttlehead starts a turn. A busy Scuttlehead gets the message queued and is never interrupted. With `wait: true` it returns the reply, or `{ "status": "still_running" }` after `timeoutSeconds` (default 120, at most 600). |

Pass the Scuttlehead’s id or name in the `bot` field. Names are case-insensitive. If two Scuttleheads share a name, the tool asks for the id.
If no Scuttlehead matches, the error lists the Scuttlehead names.

Each message reaches the Scuttlehead as `[Message from <from> via the Scuttle MCP server]:` followed by the
text, so the Scuttlehead and its thread show that it came from another app. Pass `from`, such as
`"T3 Code"`, to name the sender.

## Security

- The server accepts only requests with the Scuttleheads token. Scuttle creates the token on first start
  in `<data dir>/mcp/bots-token`, readable only by your user (mode 0600), and never logs it.
- Requests that a web page sends from another origin are refused, so a website cannot message your
  Scuttleheads.
- Anyone with the token can make your Scuttleheads run turns, and Scuttleheads can run commands in your projects.
  Treat the token like a password. Run `scuttle mcp rotate-token` to replace it. A running Scuttle
  picks up the new token at once. `scuttle mcp` reads it on its next request; HTTP clients need the
  new value from `scuttle mcp config`.
- The settings API `GET /api/mcp/bots/connection` returns the endpoint URL and the token file path,
  never the token.
