# SSH hosts

Run bots and threads on a Linux or macOS machine you can reach with `ssh`. SSH hosts don't need a
Scuttle Connect account, and only the Scuttle server you add them to can see them.

## Before you add a host

Scuttle runs the `ssh` command on the machine where your Scuttle server runs, and never answers a
prompt. From that machine:

1. Set up a key, so `ssh user@host` logs in without a password. Your `~/.ssh/config` applies,
   including aliases, `ProxyJump` and agent keys.
2. Run `ssh user@host` once and accept the host key.

On the host, install the Scuttle CLI and sign in to the providers you want to use there:

```bash
curl -fsSL https://api.usescuttle.com/install.sh | sh
```

## Add a host

Open **Settings → Environments** and select **Add SSH host**. Use **Choose from your SSH config** to
search for a host by name or address, or type an **SSH target**: `user@host`, a host name, or an
alias. Scuttle logs in once to check the host before saving it.

The suggestions are the `Host` entries in `~/.ssh/config` on the machine that runs your Scuttle
server, and in the files it includes. Wildcard patterns, entries with `User git`, and hosts you
already added are left out. Scuttle only reads the file, and `ssh` applies the entry's port, key and
other options when it connects.

The host then appears next to your linked machines: pick it for a new thread or bot, add a project on
it, or move a thread there and back.

## How it connects

Scuttle forwards a local port to `127.0.0.1:4310` on the host through `ssh -L`. If no Scuttle server
answers there, it runs `scuttle serve` on the host and logs to `~/.scuttle/ssh-serve.log`. A machine
that already runs `scuttle pair` keeps using its own service.

- Every Scuttle server needs a token. It makes a new one each time it starts and keeps it in a
  `server-token` file that only your user on the host can read. Scuttle reads that file over SSH and
  sends the token through the tunnel, so there is nothing to sign in to. When the server on the host
  restarts, Scuttle reads the new token and reconnects.
- The server on the host keeps running when you disconnect, quit Scuttle, or remove the host, so its
  agents keep working. Stop it there with `pkill -f 'scuttle serve'`.
- Scuttle connects to every saved host at startup and reconnects when the tunnel drops, unless the
  host [connects only when used](#a-machine-that-sleeps-when-idle). After a failure you need to fix,
  such as a rejected key, it waits for **Reconnect**.
- `scuttle update` on the host updates it. **Settings → Updates** covers linked machines only.

## Open the host's own page

To use the server on the host from your own browser, forward the port yourself and sign in once:

```bash
ssh -L 4310:127.0.0.1:4310 user@host
scuttle open   # on the host; prints a link that works once, for 5 minutes
```

Open the link in the browser on your machine. If port 4310 is taken there, forward another one and
change the port in the link.

A script on the host can use the token itself:

```bash
curl -H "Authorization: Bearer $(cat ~/.scuttle/server-token)" http://127.0.0.1:4310/api/health
```

The server also refuses, with a `403`, any request a website on another origin makes and any host name
it doesn't know. To reach it through a name of your own, such as a reverse proxy, set
`SCUTTLE_ALLOWED_HOSTS=scuttle.example.com` where the server runs.

## A machine that sleeps when idle

Select **Connect only when used** when you add or edit a host that suspends when idle and wakes when
you log in over SSH. The setting is off by default. With it on:

- Scuttle doesn't connect at startup or after the tunnel drops. It connects when you move a thread
  to or from the host, an agent sends work there, or you select **Connect** in
  **Settings → Environments** or in a thread you moved there. It waits up to 2.5 minutes for the
  host to wake.
- It disconnects after 10 minutes without use. An open window, the machine list and settings sync
  don't count as use. A running turn on the host, or an unfinished task an agent sent there, keeps it
  connected.
- While it's disconnected, the host shows **Connects when used**, and threads and bots that started on
  it aren't in the sidebar.

A dev server tunnel you open to the host has an SSH connection of its own, which stays until you
close the tunnel. Scuttle's own connection carries a small check every 30 seconds, so the host may
only start to idle once Scuttle disconnects. **Save** logs in to check the host, which wakes it.

## Limits

- On a host you share, other users can reach port 4310 on its loopback address, but without the token
  they get nothing past the health check at `/healthz`. The host's administrators can read the token.
- Only one user on a host can run Scuttle for SSH, because the port is fixed. If another user's server
  has it, adding the host fails.
- A server from before this login still connects, but it has no protection of its own. Run
  `scuttle update` on the host.
- Windows hosts aren't supported. Link a Windows machine through [Scuttle Connect](connect.md).
- A thread started from here can move to an SSH host and back. Work that started on the host itself
  can move here only when both machines are linked to the same Scuttle Connect account.
- Scuttle Connect and the iOS app don't list SSH hosts. Threads you moved to one sync as this
  machine's.
