export interface BuildCache {
  get(key: string): { readonly value: unknown } | undefined;
  set(key: string, value: unknown): void;
}

export class MemoryCache implements BuildCache {
  readonly #entries = new Map<string, unknown>();
  hits = 0;
  misses = 0;

  get(key: string): { readonly value: unknown } | undefined {
    if (!this.#entries.has(key)) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    return { value: this.#entries.get(key) };
  }

  set(key: string, value: unknown): void {
    this.#entries.set(key, value);
  }

  get size(): number {
    return this.#entries.size;
  }
}
