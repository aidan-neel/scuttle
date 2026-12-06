# Scuttle Privacy Policy

Scuttle is a local-first app. Your threads, prompts, replies, code, and API keys stay on your
machine. This page lists the small amount of data that can leave it, and how to turn each part
off.

## Anonymous usage metrics (on by default, opt out in one click)

Scuttle sends anonymous usage counts to Scuttle Cloud so we can see which providers and models
people use and how the app performs. Each event holds only these fields:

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

Scuttle **never** sends:

- prompts, replies, thinking, or tool output
- file names, file paths, file contents, or repository names
- your name, GitHub handle, email address, or Scuttle Cloud account id
- API keys, tokens, or any other secret

The server rejects any event with a field outside the list above. It does not store your IP
address; it keeps it in memory for at most an hour, only to rate-limit requests.

### How to opt out

Any one of these turns metrics off at once, with nothing sent afterwards:

- Turn off **Settings → Cloud & Account → Anonymous usage metrics**.
- Set `DO_NOT_TRACK=1` in the environment that starts Scuttle.
- Set `SCUTTLE_TELEMETRY=0` in the environment that starts Scuttle.

## Scuttle Cloud account (optional, off until you sign in)

You can sign in with GitHub to sync settings across devices and to link remote machines. When
you do, Scuttle Cloud stores:

- your GitHub user id, login, display name, and avatar URL
- the non-secret preferences you sync: theme, fonts, background, composer behavior,
  notification choices, and favorite models. API keys and other secrets are never synced.
- for each machine you link with `scuttle pair`: the name you gave it, its hostname, OS, CPU
  architecture, Scuttle version, and when it last checked in
- sign-in sessions and machine tokens, stored only as SHA-256 hashes

The anonymous metrics above are never joined with this account data.

## Deleting your data

- **Remove one machine:** Settings → Cloud & Account → Linked environments → Remove, or run
  `scuttle unpair` on that machine.
- **Delete your account:** Settings → Cloud & Account → Delete cloud account. This deletes your
  user record, synced settings, sessions, and every linked environment at once.

## Self-hosting

Scuttle Cloud is open source. Set `SCUTTLE_CLOUD_URL` to point Scuttle and the `scuttle` CLI at
your own server instead of `https://api.usescuttle.com`.

## Contact

Open an issue at <https://github.com/aidan-neel/scuttle/issues> with questions about this policy.
