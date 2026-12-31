/**
 * Web Audio AudioWorkletProcessor that downsamples microphone input from the device
 * hardware rate (e.g., 44.1 / 48 kHz) to 16 kHz mono PCM frames (320 samples = 20 ms)
 * off the main UI thread for continuous low-latency VAD & "Kural" wake-word spotting.
 */
class KuralKwsProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.chunkSize = 320; // 20 ms at 16 kHz
    this.outBuffer = new Float32Array(this.chunkSize);
    this.outIndex = 0;
    this.phase = 0;
  }

  process(inputs) {
    const inputList = inputs[0];
    if (!inputList || inputList.length === 0) {
      return true;
    }

    const channel = inputList[0];
    if (!channel || channel.length === 0) {
      return true;
    }

    const step = sampleRate / this.targetRate;
    while (this.phase < channel.length) {
      const idx = Math.floor(this.phase);
      const nextIdx = Math.min(channel.length - 1, idx + 1);
      const frac = this.phase - idx;
      const sample = channel[idx] * (1 - frac) + channel[nextIdx] * frac;

      this.outBuffer[this.outIndex++] = sample;
      if (this.outIndex >= this.chunkSize) {
        const chunkCopy = new Float32Array(this.outBuffer);
        this.port.postMessage(
          { type: 'PCM_CHUNK', pcm: chunkCopy },
          [chunkCopy.buffer]
        );
        this.outIndex = 0;
      }

      this.phase += step;
    }

    this.phase -= channel.length;
    return true;
  }
}

registerProcessor('kural-kws-processor', KuralKwsProcessor);
