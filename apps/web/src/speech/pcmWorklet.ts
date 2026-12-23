export const PCM_WORKLET_PROCESSOR = "scuttle-pcm-capture";
const PCM_WORKLET_FRAMES = 2048;
const METER_INTERVAL_SECONDS = 0.04;

const PCM_WORKLET_SOURCE = `
class ScuttlePcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(${PCM_WORKLET_FRAMES});
    this.length = 0;
    this.meterFrames = Math.round(sampleRate * ${METER_INTERVAL_SECONDS});
    this.meterLength = 0;
    this.meterEnergy = 0;
    this.port.onmessage = (event) => {
      if (event.data !== "flush") return;
      this.port.postMessage({ flushed: this.buffer.slice(0, this.length) });
      this.length = 0;
    };
  }
  meter(sample) {
    this.meterEnergy += sample * sample;
    this.meterLength += 1;
    if (this.meterLength < this.meterFrames) return;
    this.port.postMessage(Math.sqrt(this.meterEnergy / this.meterLength));
    this.meterLength = 0;
    this.meterEnergy = 0;
  }
  process(inputs) {
    const channels = inputs[0];
    const first = channels && channels[0];
    if (!first) return true;
    for (let i = 0; i < first.length; i += 1) {
      let sample = 0;
      for (let c = 0; c < channels.length; c += 1) sample += channels[c][i];
      sample /= channels.length;
      this.meter(sample);
      this.buffer[this.length] = sample;
      this.length += 1;
      if (this.length === this.buffer.length) {
        const out = this.buffer;
        this.port.postMessage(out, [out.buffer]);
        this.buffer = new Float32Array(${PCM_WORKLET_FRAMES});
        this.length = 0;
      }
    }
    return true;
  }
}
registerProcessor("${PCM_WORKLET_PROCESSOR}", ScuttlePcmCapture);
`;

let workletUrl: string | null = null;

export const pcmWorkletUrl = (): string => {
  workletUrl ??= URL.createObjectURL(
    new Blob([PCM_WORKLET_SOURCE], { type: "application/javascript" }),
  );
  return workletUrl;
};
