# Scuttle Privacy Policy

Scuttle is a local-first app. Your threads, prompts, replies, code, and API keys stay on your
machine. This page lists the small amount of data that can leave it, and how to turn each part
off.

## Secret Vault

When an agent asks for a secret, saving is optional. Choose **Save encrypted in Vault** or add a
credential in **Settings → Secrets**. The vault belongs to the Scuttle server handling the request,
including when you work on a linked machine. It is shared across projects on that server.

Scuttle encrypts each value with AES-256-GCM in `secrets/vault.enc.json` under the server data
directory. The separate `secrets/vault.key` file is on the same machine. Anyone who can read both
files can decrypt the values, including programs running under your account. Protect both files
and their backups. Losing the key prevents recovery. Names, labels, timestamps, IDs, and the last
four characters of values longer than 12 characters are visible metadata. Keep sensitive text out
of names and labels.

An agent can suggest a name. You choose the saved secret and select **Send securely** for each
request. Scuttle resolves the value on the server and delivers a one-use reference or, for file
delivery, a temporary private plaintext file. Only approve requests from agents you trust.
Deleting a saved entry does not revoke the credential at its provider or undo previous deliveries.

## Usage metrics (on by default, opt out in one click)

Scuttle sends usage counts to Scuttle Connect so we can see which providers and models people use
and how the app performs. Each event holds only these fields:

| Field                                                                | Example                           | Why                                                                                                        |
| -------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `eventType`                                                          | `turn_completed` or `app_started` | What happened                                                                                              |
| `installId`                                                          | a random UUID                     | Counts active installs. It is made on your machine, replaced every 30 days, and never linked to an account |
| `provider`, `model`                                                  | `claude`, `claude-opus-5-5`       | Which models people use                                                                                    |
| `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens` | `1200`                            | Token volume                                                                                               |
| `durationMs`                                                         | `5400`                            | How long a turn took                                                                                       |
| `costUsd`                                                            | `0.04`                            | Estimated cost of a turn                                                                                   |
| `appVersion`, `osPlatform`, `isDesktop`                              | `0.2.0`, `darwin`, `true`         | Which builds are in use                                                                                    |
| `timestamp`                                                          | `2026-12-06T10:00:00Z`            | When it happened                                                                                           |
| `accountHash` (signed in only)                                       | 64 hex characters                 | Counts active accounts. See below                                                                          |

Scuttle **never** sends:

- prompts, replies, thinking, or tool output
- file names, file paths, file contents, or repository names
- your name, GitHub handle, email address, or raw Scuttle Connect account id
- API keys, tokens, or any other secret

The server rejects any event with a field outside the list above. It does not store your IP
address; it keeps it in memory for at most an hour, only to rate-limit requests.

### Hashed account id

When you are signed in, each event also carries `accountHash`: an HMAC-SHA256 of your Scuttle
Connect account id, keyed with a secret that only Scuttle Connect holds. Scuttle Connect hands this
hash to your app when you sign in. It lets us count how many accounts were active in the last
day, week, and month without your name, email, GitHub handle, or raw account id ever entering
metrics. The hash cannot be reversed without that secret. Scuttle Connect holds the secret, so it
could match a hash to an account; it uses the hashes only to count distinct active accounts and
never joins them with your account data. Hashes are kept for about 31 days after an account is
last seen, and they never appear in metric labels. Guests send no `accountHash`.

### How to opt out

Any one of these turns metrics off at once, with nothing sent afterwards:

- Turn off **Settings → Connect & Account → Usage metrics**.
- Set `DO_NOT_TRACK=1` in the environment that starts Scuttle.
- Set `SCUTTLE_TELEMETRY=0` in the environment that starts Scuttle.

## Scuttle Connect account (optional, off until you sign in)

You can sign in with an email and password, or with GitHub, to sync settings across devices and
to link remote machines. You can also continue as a guest and sign in later. When you sign in,
Scuttle Connect stores:

- with email sign-in: your email address, the name you entered (if any), and a salted Argon2id
  hash of your password. The password itself is never stored.
- with GitHub sign-in: your GitHub user id, login, display name, and avatar URL
- the non-secret preferences you sync: theme, fonts, background, composer behavior,
  notification choices, and favorite models. API keys and other secrets are never synced.
- for each project with a Git remote that you sync: its name, remote URL with any credentials
  removed, GitHub `owner/repo`, and default branch. Local folder paths are never synced.
- for each machine you link with `scuttle pair`: the name you gave it, its hostname, OS, CPU
  architecture, Scuttle version, and when it last checked in
- sign-in sessions and machine tokens, stored only as SHA-256 hashes

Usage metrics are never joined with this account data. The only account-related value in
metrics is the hashed account id described above.

## Deleting your data

- **Remove one project:** Settings → Projects → Cloud projects → Remove. Local files stay.
- **Remove one machine:** Settings → Connect & Account → Linked environments → Remove, or run
  `scuttle unpair` on that machine.
- **Delete your account:** Settings → Connect & Account → Delete Scuttle Connect account. This deletes your
  user record, synced settings, sessions, and every linked environment at once.

## Which server Scuttle talks to

Scuttle uses the official Scuttle Connect service at `https://api.usescuttle.com`. The app has no
setting to change it. The client code and wire contracts in this repository define everything
Scuttle sends to it; the Scuttle Connect server code is private, and the sections above describe
how it stores and handles that data.

## Contact

Open an issue at <https://github.com/aidan-neel/scuttle/issues> with questions about this policy.
