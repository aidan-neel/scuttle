interface PcmResampler {
  readonly push: (input: Float32Array) => Float32Array<ArrayBuffer>;
  readonly flush: () => Float32Array<ArrayBuffer>;
}

const concat = (a: Float32Array, b: Float32Array): Float32Array => {
  if (a.length === 0) return b;
  const out = new Float32Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
};

const averageWindow = (data: Float32Array, start: number, end: number): number => {
  let sum = 0;
  for (let index = Math.floor(start); index < Math.ceil(end) && index < data.length; index += 1) {
    const overlap = Math.min(end, index + 1) - Math.max(start, index);
    sum += data[index]! * overlap;
  }
  return sum / (end - start);
};

export function createPcmResampler(inputRate: number, outputRate: number): PcmResampler {
  if (!(inputRate > 0) || !(outputRate > 0)) {
    throw new Error(`Invalid resample rates ${inputRate} -> ${outputRate}.`);
  }
  if (inputRate === outputRate) {
    return { push: (input) => Float32Array.from(input), flush: () => new Float32Array(0) };
  }
  const ratio = inputRate / outputRate;
  let carry: Float32Array = new Float32Array(0);
  let offset = 0;

  return {
    push: (input) => {
      const data = concat(carry, input);
      const out = new Float32Array(Math.max(0, Math.floor((data.length - offset) / ratio)));
      let written = 0;
      while (written < out.length && offset + ratio <= data.length + 1e-9) {
        out[written] = averageWindow(data, offset, offset + ratio);
        written += 1;
        offset += ratio;
      }
      const consumed = Math.min(Math.floor(offset), data.length);
      carry = data.slice(consumed);
      offset -= consumed;
      return written === out.length ? out : out.slice(0, written);
    },
    flush: () => {
      const remaining = carry.length - offset;
      const out =
        remaining > 1e-9
          ? Float32Array.of(averageWindow(carry, offset, carry.length))
          : new Float32Array(0);
      carry = new Float32Array(0);
      offset = 0;
      return out;
    },
  };
}

export function rmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return loudness(Math.sqrt(sum / samples.length));
}

/** How loud an RMS amplitude sounds, from 0 to 1. Speech sits near 0.1, so a linear bar barely moves. */
export function loudness(rms: number): number {
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db + 60) / 50));
}

export function concatPcm(chunks: ReadonlyArray<Float32Array>): Float32Array<ArrayBuffer> {
  const out = new Float32Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
