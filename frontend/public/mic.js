class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Int16Array(480);
    this.index = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (input)
      for (const value of input) {
        this.chunk[this.index++] = Math.round(
          Math.max(-1, Math.min(1, value)) * 32767,
        );
        if (this.index === 480) {
          this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
          this.chunk = new Int16Array(480);
          this.index = 0;
        }
      }
    return true;
  }
}
registerProcessor("pcm-capture", PcmCapture);
