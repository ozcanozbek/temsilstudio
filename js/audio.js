// Ses yöneticisi: mikrofon → kazanç → (sessize alma) → kayıt hedefi.
// Kayıt hedefi (MediaStreamDestination) kalıcıdır: mikrofon değişse, sahne değişse bile kayıttaki ses izi kesilmez.
import { app } from './app.js';

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.stream = null; // ham mikrofon akışı
    this.src = null;
    this.status = 'off'; // off | starting | live | error
    this.error = null;
    this.level = 0; this.peak = 0; this.db = -100;
    this._lastSound = performance.now();
    this.pcmNode = null;
    this.pcmReady = false;
  }

  ensureCtx() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    // Örnekleme hızı zorlanmaz (Firefox farklı hızlı bağlantıyı reddeder); WAV gerçek hızla yazılır
    try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch { this.ctx = new AC(); }
    const c = this.ctx;
    this.gain = c.createGain();
    this.mute = c.createGain();
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 1024;
    this.dest = c.createMediaStreamDestination();
    this.monitorGain = c.createGain();
    this.monitorGain.gain.value = 0;
    this.gain.connect(this.mute);
    this.mute.connect(this.analyser);
    this.mute.connect(this.dest);
    this.mute.connect(this.monitorGain);
    this.monitorGain.connect(c.destination);
    this.gain.gain.value = app.settings.audio.gain;
    this.mute.gain.value = app.settings.audio.enabled ? 1 : 0;
    this._buf = new Float32Array(this.analyser.fftSize);
    this.setMonitor(app.settings.audio.monitor);
    if (c.state === 'suspended') c.resume().catch(() => {});
    return c;
  }

  async start(deviceId = app.settings.audio.deviceId) {
    if (!app.caps.getUserMedia) { this.status = 'error'; this.error = app.t('err.noMic'); app.emit('audio'); return false; }
    const c = this.ensureCtx();
    this.status = 'starting'; app.emit('audio');
    const a = app.settings.audio;
    const constraints = {
      echoCancellation: a.ec, noiseSuppression: a.ns, autoGainControl: a.agc,
      channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 },
    };
    if (deviceId) constraints.deviceId = { exact: deviceId };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: constraints, video: false });
    } catch (e) {
      if (deviceId) { app.setSetting('audio.deviceId', ''); return this.start(''); }
      this.status = 'error';
      this.error = e.name === 'NotAllowedError' ? app.t('err.permission') : (e.message || e.name);
      app.emit('audio');
      app.ui?.toast(app.t('src.mic') + ': ' + this.error, 'error');
      return false;
    }
    const old = this.stream;
    if (this.src) { try { this.src.disconnect(); } catch { /* */ } }
    this.stream = stream;
    if (c) {
      this.src = c.createMediaStreamSource(stream);
      this.src.connect(this.gain);
    }
    old?.getTracks().forEach((t) => t.stop());
    const track = stream.getAudioTracks()[0];
    track.addEventListener('ended', () => {
      if (this.stream !== stream) return;
      this.status = 'error'; this.error = app.t('warn.micLost');
      app.emit('audio');
      app.ui?.toast(app.t('warn.micLost'), 'error', 8000);
      // varsayılan cihazla yeniden bağlanmayı dene (kayıt hedefi aynı kalır)
      setTimeout(() => this.start('').then((ok) => ok && app.ui?.toast(app.t('info.micBack'), 'info')), 1000);
    });
    track.addEventListener('mute', () => { if (this.stream === stream) app.ui?.toast(app.t('warn.micMuted'), 'warn'); });
    track.addEventListener('unmute', () => { if (this.stream === stream) app.emit('audio'); });
    this.status = 'live'; this.error = null;
    this.deviceLabel = track.label;
    app.emit('audio');
    app.sources?.listDevices();
    return true;
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    try { this.src?.disconnect(); } catch { /* */ }
    this.stream = null; this.src = null;
    this.status = 'off';
    app.emit('audio');
  }

  setGain(v) { app.setSetting('audio.gain', v); if (this.gain) this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }
  setEnabled(on) {
    app.setSetting('audio.enabled', on);
    if (this.mute) this.mute.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.01);
    app.emit('audio');
  }
  setMonitor(on) {
    app.setSetting('audio.monitor', on);
    if (this.monitorGain) this.monitorGain.gain.value = on ? 1 : 0;
  }
  async setProcessing(key, on) {
    app.setSetting('audio.' + key, on);
    const t = this.stream?.getAudioTracks()[0];
    if (!t) return;
    const map = { ns: 'noiseSuppression', ec: 'echoCancellation', agc: 'autoGainControl' };
    try { await t.applyConstraints({ [map[key]]: on }); } catch { await this.start(); }
  }

  /** Ölçer: her karede çağrılır */
  tick() {
    if (!this.analyser || this.status !== 'live') { this.level = 0; this.db = -100; return; }
    this.analyser.getFloatTimeDomainData(this._buf);
    let sum = 0, pk = 0;
    for (let i = 0; i < this._buf.length; i++) { const v = this._buf[i]; sum += v * v; const a = Math.abs(v); if (a > pk) pk = a; }
    const rms = Math.sqrt(sum / this._buf.length);
    this.db = 20 * Math.log10(rms || 1e-6);
    this.level = Math.min(1, Math.max(0, (this.db + 60) / 60));
    this.peak = Math.max(pk, this.peak * 0.95);
    if (this.db > -65) this._lastSound = performance.now();
  }
  /** Uzun sessizlik (bağlantı kesintisi işareti olabilir) */
  silentFor() { return performance.now() - this._lastSound; }

  /** Kayda girecek ses izi */
  recordTrack() {
    if (app.settings.audio.route === 'direct') return this.stream?.getAudioTracks()[0] || null;
    this.ensureCtx();
    return this.dest?.stream.getAudioTracks()[0] || null;
  }

  // ------------- Ham PCM (WAV) yakalama -------------
  async ensurePcm() {
    if (this.pcmReady) return true;
    const c = this.ensureCtx();
    if (!c || !c.audioWorklet) return false;
    try {
      await c.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
      this.pcmNode = new AudioWorkletNode(c, 'pcm-tap', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
      this.mute.connect(this.pcmNode);
      this.pcmReady = true;
      return true;
    } catch (e) { console.warn('PCM worklet', e); return false; }
  }

  /** Mikrofon testi: 4 sn kaydedip çalar */
  async test(seconds = 4) {
    if (this.status !== 'live' && !(await this.start())) return;
    const track = this.recordTrack();
    if (!track || typeof MediaRecorder === 'undefined') return;
    const mime = app.caps.audioTypes[0]?.mime;
    const rec = new MediaRecorder(new MediaStream([track]), mime ? { mimeType: mime } : undefined);
    const parts = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const done = new Promise((r) => { rec.onstop = r; });
    rec.start();
    app.ui?.toast(app.t('audio.testing', { s: seconds }), 'info', seconds * 1000);
    await new Promise((r) => setTimeout(r, seconds * 1000));
    rec.stop();
    await done;
    const blob = new Blob(parts, { type: rec.mimeType });
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    a.onended = () => URL.revokeObjectURL(url);
    a.play().catch(() => app.ui?.toast(app.t('err.play'), 'warn'));
  }
}
