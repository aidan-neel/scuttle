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

- The server on the host keeps running when you disconnect, quit Scuttle, or remove the host, so its
  agents keep working. Stop it there with `pkill -f 'scuttle serve'`.
- Scuttle connects to every saved host at startup and reconnects when the tunnel drops. After a
  failure you need to fix, such as a rejected key, it waits for **Reconnect**.
- `scuttle update` on the host updates it. **Settings → Updates** covers linked machines only.

## Limits

- Scuttle has no login. On a host you share, other users can reach port 4310 on its loopback address.
- Windows hosts aren't supported. Link a Windows machine through [Scuttle Connect](connect.md).
- A thread started from here can move to an SSH host and back. Work that started on the host itself
  can move here only when both machines are linked to the same Scuttle Connect account.
- Scuttle Connect and the iOS app don't list SSH hosts. Threads you moved to one sync as this
  machine's.
