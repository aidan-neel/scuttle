export type AvccChunkType = "description" | "keyframe" | "delta" | "seed" | "end";

export interface AvccChunk {
  readonly type: AvccChunkType;
  readonly payload: Uint8Array;
}

const CHUNK_TAGS: Readonly<Record<number, AvccChunkType>> = {
  1: "description",
  2: "keyframe",
  3: "delta",
  4: "seed",
  7: "end",
};

export const avcCodecString = (record: Uint8Array): string => {
  if (record.length < 4) return "avc1.42E01E";
  const hex = (byte: number | undefined) => (byte ?? 0).toString(16).padStart(2, "0");

  return `avc1.${hex(record[1])}${hex(record[2])}${hex(record[3])}`;
};

/**
 * Splits serve-sim's `stream.avcc` body into chunks. Each chunk is a big-endian
 * u32 length, then a one-byte tag, then `length - 1` payload bytes.
 */
export class AvccDemuxer {
  private buffer = new Uint8Array(64 * 1024);
  private length = 0;

  push(bytes: Uint8Array): ReadonlyArray<AvccChunk> {
    this.reserve(bytes.length);
    this.buffer.set(bytes, this.length);
    this.length += bytes.length;

    const chunks: Array<AvccChunk> = [];
    let offset = 0;
    while (this.length - offset >= 4) {
      const view = new DataView(this.buffer.buffer, this.buffer.byteOffset + offset, 4);
      const size = view.getUint32(0, false);
      if (this.length - offset - 4 < size) break;
      const type = size >= 1 ? CHUNK_TAGS[this.buffer[offset + 4] ?? 0] : undefined;
      if (type !== undefined) {
        chunks.push({ type, payload: this.buffer.slice(offset + 5, offset + 4 + size) });
      }
      offset += 4 + size;
    }
    if (offset > 0) {
      this.buffer.copyWithin(0, offset, this.length);
      this.length -= offset;
    }

    return chunks;
  }

  private reserve(extra: number) {
    if (this.length + extra <= this.buffer.length) return;
    let capacity = this.buffer.length;
    while (capacity < this.length + extra) capacity *= 2;
    const grown = new Uint8Array(capacity);
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
  }
}
