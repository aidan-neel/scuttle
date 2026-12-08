import { canonicalJson, sha256Hex } from "./encoding.ts";

export interface AuditRecord {
  readonly decision: "allow" | "deny";
  readonly reason: string;
  readonly action: string;
  readonly path: string;
  readonly subject: string | null;
  readonly tenant: string | null;
  readonly tokenId: string | null;
}

export interface AuditEntry extends AuditRecord {
  readonly seq: number;
  readonly at: number;
  readonly prevHash: string;
  readonly hash: string;
}

export const GENESIS_HASH = "0".repeat(64);

const hashEntry = (entry: Omit<AuditEntry, "hash">): string =>
  sha256Hex(entry.prevHash + canonicalJson(entry));

/** An append-only log where each entry commits to the previous entry's hash. */
export class AuditLog {
  readonly #entries: AuditEntry[] = [];

  append(record: AuditRecord, at: number): AuditEntry {
    const prevHash = this.#entries.at(-1)?.hash ?? GENESIS_HASH;
    const body = { ...record, seq: this.#entries.length + 1, at, prevHash };
    const entry = { ...body, hash: hashEntry(body) };
    this.#entries.push(entry);
    return { ...entry };
  }

  entries(): AuditEntry[] {
    return this.#entries.map((entry) => ({ ...entry }));
  }

  head(): string {
    return this.#entries.at(-1)?.hash ?? GENESIS_HASH;
  }
}

/** The 1-based position of the first entry that breaks the chain, or null when it is intact. */
export const verifyChain = (entries: ReadonlyArray<AuditEntry>): number | null => {
  let prevHash = GENESIS_HASH;
  for (const [index, entry] of entries.entries()) {
    const { hash, ...body } = entry;
    if (entry.seq !== index + 1 || entry.prevHash !== prevHash || hashEntry(body) !== hash)
      return index + 1;
    prevHash = hash;
  }
  return null;
};
