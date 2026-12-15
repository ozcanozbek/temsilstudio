// Ham PCM yakalayıcı (ayrı, sıkıştırılmamış ses dosyası için)
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.buf = new Float32Array(Math.round(sampleRate / 4));
    this.n = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'start') this.on = true;
      else if (e.data === 'stop' || e.data === 'pause') { this.flush(); this.on = false; if (e.data === 'stop') this.port.postMessage({ done: true }); }
      else if (e.data === 'resume') this.on = true;
    };
  }
  flush() {
    if (this.n > 0) {
      this.port.postMessage(this.buf.slice(0, this.n));
      this.n = 0;
    }
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (this.on && ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) this.flush();
      }
    }
    return true;
  }
}
registerProcessor('pcm-tap', PcmTap);
