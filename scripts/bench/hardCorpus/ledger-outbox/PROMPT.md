# Harden the ledger and transactional outbox

This repository is a small double-entry ledger with a transactional outbox, built on `bun:sqlite`. Payment services call `Ledger.post` and a fleet of delivery workers drains the outbox with `Outbox.claim` / `ack` / `nack`. Several workers, each in its own thread or process, run against the same database file at once.

The code works for the happy path and the smoke tests pass, but production has seen double-delivered events, ledgers that do not sum to zero, and retries that silently post different amounts. Bring the implementation up to the contract below. Keep the public API exported from `src/index.ts` unchanged, use only Bun built-ins, and keep every source file under 500 lines. Add tests for what you fix.

## Ledger contract

- `createAccount({ id, currency, allowNegative? })`: `currency` is a three-letter upper-case code. A duplicate id throws `DUPLICATE_ACCOUNT`.
- `post({ idempotencyKey, memo?, entries, events? })`:
  - Needs at least two entries. Each amount is a non-zero safe integer in minor units. Otherwise `VALIDATION`.
  - Every account must exist (`UNKNOWN_ACCOUNT`).
  - Entries must sum to zero **per currency**, where the currency is the account's currency (`UNBALANCED`). Multi-currency transactions are fine when each currency balances.
  - An account may appear more than once. An account with `allowNegative: false` must not end the transaction below zero; the check is on its net change (`INSUFFICIENT_FUNDS`).
  - The postings, the balance updates and every outbox event in `events` commit atomically. Either all of them become visible or none do.
  - Idempotency: the key identifies a logical request. The payload is `{ memo, entries, events }`. Two payloads are equal when they are equal as JSON values, regardless of object key order. Arrays are ordered.
    - Same key and same payload: return `{ txId, replayed: true, eventIds }` with the original transaction id and its event ids. Nothing new is posted or enqueued.
    - Same key and a different payload: throw `IDEMPOTENCY_CONFLICT`.
    - A post that failed leaves no trace, so its key can be retried.
    - This must hold across separate connections to the same file.
- `balance(id)` and `transaction(txId)` read state. `transaction` returns postings in entry order, or `null`.

## Outbox contract

`new Outbox(db, { now?, maxAttempts = 5, baseBackoffMs = 1000, maxBackoffMs = 60000 })`

- `claim(workerId, { limit, leaseMs })` leases up to `limit` events. `limit` and `leaseMs` must be positive integers (`VALIDATION`).
  - Events of one `stream` are delivered strictly in insertion order. A stream's next event cannot be claimed while an earlier event of that stream is leased, pending a retry, or otherwise undelivered. Delivered and dead-lettered events do not block.
  - An event is claimable when it is pending and its `available_at` has passed, or when its lease has expired.
  - Each claim increments the event's attempt count. `Lease.attempt` is 1-based.
  - Every lease gets a **fencing token**. Tokens are unique and strictly increasing across every connection to the database file.
  - Concurrent claimers on the same file (threads or processes) must never lease the same event at the same time.
  - An event whose lease expired on its final allowed attempt is dead-lettered with `lastError` set to `"lease expired"` instead of being leased again.
- `ack(eventId, token)` marks the event delivered. `nack(eventId, token, error)` returns `"retry"` or `"dead"`.
  - Both succeed only if `token` is the event's current fencing token and the event is still leased. Otherwise they throw `STALE_LEASE`. An expired lease that nobody re-claimed still belongs to its holder. An unknown event throws `UNKNOWN_EVENT`.
  - A `nack` on the final allowed attempt dead-letters the event and records `error`. Otherwise the event goes back to pending with a delay of `min(maxBackoffMs, baseBackoffMs * 2^(attempt - 1))`.
- `deadLetters()` lists dead events in id order. `stats()` counts events by status.

Errors are `LedgerError` instances with a `code` from `src/errors.ts`.
