# hatch machines

[hatch](https://github.com/Harville-Labs/hatch) runs personal Linux machines on a Kubernetes cluster.
They sleep when idle and wake on an SSH login. If you have an account on a hatch server, Scuttle can
make a machine there and add it to your [SSH hosts](ssh.md).

The machine that runs your Scuttle server needs `ssh` and `ssh-keygen`.

## Connect

Open **Settings → Environments**, enter your hatch address under **hatch machines**, and select
**Connect**. hatch opens in your browser. Check that it shows the same code, then select **Connect**
there.

Scuttle asks hatch for three scopes: `read`, `workspaces` and `ssh`. It makes an SSH key on the machine
that runs your Scuttle server and sends hatch only the public half. The key and hatch's token stay in
the `hatch` folder of Scuttle's data directory, which only your user can read.

A connection lasts 90 days. After that, or when you revoke it on hatch, connect again. Machines you
already made then work again too. If one shows **Offline**, select **Reconnect**.

## Make a machine

Select **New machine**, enter a name, and choose a size or a Git repository to clone if you want one.
hatch installs Scuttle on the machine with the same script as on any SSH host, so the machine must be
able to reach `api.usescuttle.com` and GitHub. If cloning or installing fails, Scuttle shows what hatch
says to do. Fix it, then select **Try again**.

The finished machine is an SSH host with
[Connect only when used](ssh.md#a-machine-that-sleeps-when-idle) on. Sign in to the providers you want
to use on it. The first login adds the SSH host key of the hatch server to your `~/.ssh/known_hosts`,
without asking you to compare it. If you have the key's fingerprint, run `ssh` to the server yourself
first. If the key ever changes, Scuttle refuses to connect.

## Disconnect

**Disconnect** makes Scuttle forget the token and the key. To revoke them, also select **Disconnect**
for Scuttle on hatch's **Account** page: an app can't revoke its own access. Your machines stay on
hatch, where you can sleep or delete them. Remove a deleted machine from **SSH hosts** too.
