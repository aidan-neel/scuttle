# Make the job scheduler production-ready

This repository is a SQLite-backed job queue with a cron scheduler and a worker runtime (`bun:sqlite`). Several worker processes share one database file. The on-call team reports these incidents:

- Jobs ran twice.
- Cron jobs fired at the wrong hour on servers outside UTC, or not at all on leap days.
- Retries hammered a failing dependency.
- Low-priority jobs never ran.
- Deploys lost in-flight jobs.

Make the implementation meet the contract below. Keep the exported API in `src/index.ts`, use only Bun built-ins, keep every source file under 500 lines, and add tests for what you fix.

## Cron (`parseCron`, `nextRun`, `matches`)

- Five fields: minute (0–59), hour (0–23), day of month (1–31), month (1–12), day of week (0–7, where both 0 and 7 mean Sunday).
- Each field is a comma-separated list of items. An item is `*`, `n`, `a-b`, `*/s`, `a-b/s`, or `n/s` (from `n` to the field maximum). Steps count from the start of the range.
- Anything else throws `CronError`: the wrong number of fields, out-of-range values, reversed ranges, a step of 0, empty list items, or names.
- Day matching follows classic cron. If either day field **begins with `*`** (this includes `*/2`), a day must match both fields. Otherwise both fields are restricted, and a day matches if **either** one matches (`0 0 13 * 5` means the 13th or any Friday).
- Everything is evaluated in **UTC**, whatever the process time zone.
- `nextRun(expr, after)` returns the first matching minute strictly after `after` (seconds ignored), or `null` if nothing matches within ten years. It must handle leap years (2100 is not one), short months, and year rollover. Sparse or impossible schedules such as `0 0 30 2 *` must return quickly.

## Queue (`JobQueue`)

`new JobQueue(db, { now, random, agingMs = 60000, baseDelayMs = 1000, maxDelayMs = 300000 })`

- `enqueue({ type, payload, runAt, priority = 0, maxAttempts = 3, dedupeKey })` returns `{ id, deduped }`. An existing job with the same `dedupeKey` is returned instead of creating a new one.
- `acquire(workerId, { leaseMs })` leases one ready job, or returns `null`.
  - A job is ready when it is queued and `runAt <= now`, or when it is leased and its lease has expired.
  - Choose by effective priority, then earlier `runAt`, then lower id. Effective priority is `priority + floor((now - runAt) / agingMs)`, so waiting jobs age upward and cannot starve.
  - Every acquire spends one attempt and issues a fencing token. Tokens are strictly increasing and unique across every connection to the file.
  - Concurrent processes must never lease the same job at the same time.
  - A job whose lease expired on its final attempt is marked `failed` with `lastError: "lease expired"` instead of running again.
- `renew(jobId, token, leaseMs)` extends a lease and returns the new expiry. It throws `QueueError` with code `LEASE_LOST` if the token is not current or if the lease has already expired, even when nobody took the job.
- `complete(jobId, token)` and `fail(jobId, token, error)` need the current token and a leased job, otherwise they throw `LEASE_LOST`. An expired lease that nobody re-acquired still counts as held.
- On a failure that is not the last attempt, the job is re-queued after `floor(cap / 2 + random() * cap / 2)` ms, where `cap = min(maxDelayMs, baseDelayMs * 2^(attempt - 1))`. On the last attempt the job becomes `failed` with the error recorded.
- `release(jobId, token)` makes the job ready immediately and does not count the attempt.

## Scheduler (`CronScheduler`)

- `register(name, expr, template)` validates the expression and remembers the registration time as the entry's anchor. Re-registering keeps the anchor.
- `tick()` enqueues, for each entry, only the **latest** occurrence in `(anchor, now]`, with `runAt` set to that occurrence. Earlier missed occurrences are skipped. It then advances the anchor.
- Several schedulers sharing one database must never enqueue the same occurrence twice.
- `tick()` returns the ids it newly enqueued.

## Worker

`new Worker(queue, handler, { workerId, concurrency = 1, leaseMs = 30000 })`

- `runOnce()` fills the free slots and returns how many handlers it started.
- A handler that resolves completes its job. A handler that throws fails it.
- While a handler runs, the worker renews the lease about every `leaseMs / 3`. If renewal fails, the handler's `signal` aborts, and the worker never overwrites the new owner's result.
- `drain({ timeoutMs })` stops new work and waits up to `timeoutMs` for running handlers. It then aborts and **releases** any handler still running, so no job is lost or stuck. It returns `{ completed, released }`, where `completed` counts handlers that finished while draining. Jobs that never started stay queued.
