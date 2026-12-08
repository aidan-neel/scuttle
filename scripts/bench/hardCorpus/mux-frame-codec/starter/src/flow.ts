import { MAX_WINDOW, MuxError } from "./frame.ts";

/** A flow-control window: bytes the peer may still send (receive side) or we may send (send side). */
export class FlowWindow {
  #available: number;

  constructor(initial: number) {
    if (!Number.isInteger(initial) || initial < 0 || initial > MAX_WINDOW)
      throw new RangeError(`invalid window ${initial}`);
    this.#available = initial;
  }

  get available(): number {
    return this.#available;
  }

  consume(bytes: number): void {
    if (bytes > this.#available)
      throw new MuxError(
        "FLOW_CONTROL",
        `${bytes} bytes exceed the ${this.#available}-byte window`,
      );
    this.#available -= bytes;
  }

  increase(bytes: number): void {
    this.#available = Math.min(MAX_WINDOW, this.#available + bytes);
  }
}
