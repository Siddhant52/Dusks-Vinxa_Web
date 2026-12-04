// Runs inside AudioWorkletGlobalScope. 16 kHz mono PCM16 LE, 3200 samples (200 ms) per frame.
// frame = [1 byte channel][uint32 LE sequence number][6400 bytes audio]  (must match src/types.ts)
export const workletSource = `
class Framer extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.channel = options.processorOptions.channel;
    this.ratio = sampleRate / 16000;
    this.phase = 0;
    this.acc = 0;
    this.n = 0;
    this.FRAME = 3200;
    this.buf = new Int16Array(this.FRAME);
    this.len = 0;
    this.seq = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i];
      this.n++;
      this.phase += 1;
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        let v = this.acc / this.n;
        this.acc = 0;
        this.n = 0;
        v = Math.max(-1, Math.min(1, v));
        this.buf[this.len++] = v < 0 ? v * 32768 : v * 32767;
        if (this.len === this.FRAME) this.flush();
      }
    }
    return true;
  }
  flush() {
    const out = new ArrayBuffer(5 + this.FRAME * 2);
    const view = new DataView(out);
    view.setUint8(0, this.channel);
    view.setUint32(1, this.seq++, true);
    for (let i = 0; i < this.FRAME; i++) view.setInt16(5 + i * 2, this.buf[i], true);
    this.port.postMessage(out, [out]);
    this.len = 0;
  }
}
registerProcessor('pcm16-framer', Framer);
`;