// The AudioContext supplies mono 16 kHz samples. Batch render quanta to
// avoid dispatching a message on the main thread for every 128 samples.
class VoiceRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(1600);
    this.count = 0;
    this.port.onmessage = () => {
      this.done = true;
      this.port.postMessage(this.buffer.slice(0, this.count));
      this.port.postMessage(null);
    };
  }
  process(inputs) {
    if (this.done) return false;
    const input = inputs[0]?.[0];
    if (input)
      for (const sample of input) {
        this.buffer[this.count++] = Math.max(-1, Math.min(1, sample));
        if (this.count === this.buffer.length) {
          this.port.postMessage(this.buffer.slice());
          this.count = 0;
        }
      }
    return true;
  }
}
registerProcessor("voice-recorder", VoiceRecorder);
