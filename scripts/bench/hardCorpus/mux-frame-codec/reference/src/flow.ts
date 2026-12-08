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
    if (!Number.isInteger(bytes) || bytes <= 0)
      throw new MuxError("PROTOCOL", `window increment must be positive, got ${bytes}`);
    if (this.#available + bytes > MAX_WINDOW)
      throw new MuxError("FLOW_CONTROL", "window update overflows the maximum window");
    this.#available += bytes;
  }
}
