export interface SigningKey {
  readonly kid: string;
  readonly secret: string;
}

interface KeyState extends SigningKey {
  readonly retiredAt: number | null;
}

export type KeyLookup =
  | { readonly ok: true; readonly secret: string }
  | { readonly ok: false; readonly reason: "unknown-key" | "key-expired" };

/**
 * One active signing key plus retired keys that still verify for `graceMs` after they were
 * rotated out.
 */
export class KeyRing {
  readonly #keys = new Map<string, KeyState>();
  readonly #graceMs: number;
  #active: string;

  constructor(initial: SigningKey, options: { readonly graceMs?: number } = {}) {
    if (initial.secret.length < 16) throw new RangeError("secrets must be at least 16 characters");
    this.#graceMs = options.graceMs ?? 5 * 60_000;
    this.#keys.set(initial.kid, { ...initial, retiredAt: null });
    this.#active = initial.kid;
  }

  get active(): SigningKey {
    const key = this.#keys.get(this.#active)!;
    return { kid: key.kid, secret: key.secret };
  }

  rotate(next: SigningKey, now: number): void {
    if (this.#keys.has(next.kid)) throw new RangeError(`key id ${next.kid} was already used`);
    if (next.secret.length < 16) throw new RangeError("secrets must be at least 16 characters");
    const current = this.#keys.get(this.#active)!;
    this.#keys.set(current.kid, { ...current, retiredAt: now });
    this.#keys.set(next.kid, { ...next, retiredAt: null });
    this.#active = next.kid;
  }

  lookup(kid: string, now: number): KeyLookup {
    const key = this.#keys.get(kid);
    if (!key) return { ok: false, reason: "unknown-key" };
    if (key.retiredAt !== null && now > key.retiredAt + this.#graceMs * 1_000)
      return { ok: false, reason: "key-expired" };
    return { ok: true, secret: key.secret };
  }
}
