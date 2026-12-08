# Fix the stream multiplexer

This repository implements a small multiplexed binary protocol, similar in spirit to HTTP/2 framing, that carries many independent byte streams over one ordered transport (a TCP or WebSocket connection). It has a frame codec (`encodeFrame`, `FrameDecoder`), flow-control windows (`FlowWindow`), and `Session` / `MuxStream` for each side of a connection.

Under real network conditions, sessions hang, lose data, mis-parse frames, accept abusive peers, and stall when one consumer stops reading. Make the implementation match the protocol below. Keep the exported API in `src/index.ts`, use only Bun built-ins, keep every source file under 500 lines, and add tests for what you fix.

## Wire format

- Each frame is a 9-byte header followed by its payload. The header is: payload length (24-bit big-endian), type (8-bit), flags (8-bit), and stream id (32-bit big-endian). The most significant bit of the stream id is reserved. Senders write 0 there and receivers ignore it.
- Types: `DATA = 0`, `WINDOW_UPDATE = 1` (4-byte increment), `RST = 2` (4-byte error code), `PING = 3` (8 bytes), `GOAWAY = 4` (4-byte last stream id plus 4-byte error code). Flags: `FIN = 0x1` on DATA, `ACK = 0x2` on PING.
- `FrameDecoder.push(chunk)` returns the frames that the chunk completes:
  - The transport may split or coalesce frames at any byte boundary.
  - Decoding must be linear in the bytes received, even for byte-at-a-time input.
  - Returned payloads must not alias the caller's chunk, because callers reuse their buffers.
  - A length above `maxFrameSize` throws `FRAME_TOO_LARGE` as soon as the header is read, without waiting for or buffering the payload. A control frame with the wrong payload size throws `FRAME_SIZE`.
  - After an error, every later `push` throws the same error.

## Flow control

- Each stream has a send window and a receive window, and the connection has its own pair. All start at `initialWindow`, which defaults to 65535.
- A sender may only send a DATA payload that fits both the stream's and the connection's send window. Payloads are split into frames of at most `maxFrameSize`.
- The receiver returns stream credit only when the application reads: `read()` sends a stream `WINDOW_UPDATE` for exactly the bytes it returns.
- The receiver returns connection credit as soon as DATA is accepted into a stream buffer. Each stream's buffer is already bounded by its own window, so a stream that nobody reads must never block other streams.
- A peer that sends more than a window allows causes a connection error, `FLOW_CONTROL`. So does a `WINDOW_UPDATE` that would push a window above 2^31 − 1. A zero increment is a `PROTOCOL` error.

## Streams

- Clients open odd stream ids (1, 3, 5, …) and servers open even ones (2, 4, …). `openStream()` must announce the stream to the peer immediately, so streams are created on the peer in id order no matter which one writes first.
- An incoming frame for a new peer stream id calls `onStream`. A peer that uses the local side's id parity for a stream the local side never opened, or sends DATA on stream 0, causes a `PROTOCOL` connection error.
- `write(data)` resolves once all of its bytes have been handed to the transport.
- `end()` half-closes the local side: it sends `FIN` after the queued data. It is idempotent, so a second call returns the same promise. Writing after `end()` rejects with `STREAM_CLOSED`. The other direction stays open until the peer ends it.
- DATA that arrives after the peer's FIN on the same stream is a stream error. The receiver sends `RST` (`STREAM_CLOSED`) for that stream and the connection stays up.
- A stream is closed once both sides have ended, or once it is reset. A closed stream is removed from its session (`activeStreams`).
- `reset()` sends `RST`. On the peer, pending writes and `readAll()` reject with `STREAM_RESET`. Other streams are unaffected.

## Connection errors

- On a connection error the session sends `GOAWAY`, closes itself (`isClosed`, `closeError.code`), and fails every stream. `openStream()` then throws.
- A received `GOAWAY` closes the session with `SESSION_CLOSED`.
- A `PING` without `ACK` is answered with `ACK` and the same payload. `ping()` resolves when its ACK arrives.
