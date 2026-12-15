// Kayıt yöneticisi: kompozisyon tuvali + kalıcı ses izi → MediaRecorder.
// Parçalı kayıt: her saniyelik parça IndexedDB'ye yazılır (uzun kayıtlarda bellek sınırlı kalır).
import { app } from './app.js';
import { chunks, db } from './db.js';
import { pickVideoMime } from './caps.js';
import { uid } from './util.js';
import { fixWebmDuration } from './webm-duration.js';

const extOf = (mime) => (mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : 'webm');

export class Recorder {
  constructor() {
    this.active = false;
    this.paused = false;
    this.elapsed = 0;
    this._t0 = 0;
    this.bytes = 0;
    this.warnings = new Set();
  }

  time() { return this.active ? this.elapsed + (this.paused ? 0 : performance.now() - this._t0) : 0; }

  async start() {
    if (this.active || this.starting) return;
    const caps = app.caps;
    if (!caps.canRecord) { app.ui.toast(app.t('err.noRecorder'), 'error', 8000); return; }
    this.starting = true;
    try {
      // izinli mikrofon (kullanıcı açıksa)
      app.audio.ensureCtx();
      if (app.settings.audio.enabled && app.audio.status !== 'live') {
        const ok = await app.audio.start();
        if (!ok && !(await app.ui.confirm(app.t('rec.noMicConfirm')))) return;
      }
      if (app.settings.countdown > 0) {
        const ok = await app.ui.countdown(app.settings.countdown);
        if (!ok) return;
      }
      await this._begin();
    } finally { this.starting = false; }
  }

  async _begin() {
    const caps = app.caps, s = app.settings;
    app.comp.resize();
    const fps = s.fps >= 60 ? 60 : 30;
    const vstream = app.comp.canvas.captureStream(fps);
    const tracks = [...vstream.getVideoTracks()];
    const atrack = app.audio.recordTrack();
    if (atrack) tracks.push(atrack);
    this.stream = new MediaStream(tracks);
    this.vstream = vstream;
    const fmt = s.format === 'auto' ? (caps.mp4 ? 'mp4' : 'webm') : s.format;
    const pick = pickVideoMime(caps, fmt);
    const short = Math.min(app.comp.canvas.width, app.comp.canvas.height);
    const vbps = (short >= 1080 ? 9_000_000 : 5_000_000) * (fps === 60 ? 1.5 : 1);
    const opts = { videoBitsPerSecond: vbps, audioBitsPerSecond: 192_000 };
    if (pick.mime) opts.mimeType = pick.mime;
    let mr;
    try { mr = new MediaRecorder(this.stream, opts); } catch (e) {
      try { mr = new MediaRecorder(this.stream); } catch (e2) { app.ui.toast(app.t('err.recStart') + ': ' + e2.message, 'error'); return; }
    }
    this.id = uid('r');
    this.mr = mr;
    this.seq = 0; this.bytes = 0; this.warnings.clear();
    this.meta = {
      id: this.id, status: 'recording', name: `${app.project.name} — ${new Date().toLocaleString()}`,
      projectId: app.project.id, created: Date.now(), width: app.comp.canvas.width, height: app.comp.canvas.height,
      fps, aspect: app.project.aspect, mime: mr.mimeType || pick.mime || 'video/webm',
    };
    this._writes = Promise.resolve();
    mr.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      const seq = this.seq++;
      this.bytes += e.data.size;
      this._writes = this._writes.then(() => chunks.put(this.id, 'v', seq, e.data)).catch((err) => this._storageError(err));
    };
    this._stopped = new Promise((r) => { mr.onstop = r; });
    mr.onerror = (e) => app.ui.toast(app.t('err.recRuntime') + ': ' + (e.error?.message || ''), 'error');

    // ayrı ses dosyası
    this.audioMode = atrack ? s.separateAudio : 'off';
    if (this.audioMode === 'wav' && !(await app.audio.ensurePcm())) this.audioMode = caps.audioTypes.length ? 'compressed' : 'off';
    if (this.audioMode === 'compressed') {
      const am = caps.audioTypes[0]?.mime;
      try {
        this.amr = new MediaRecorder(new MediaStream([atrack]), am ? { mimeType: am, audioBitsPerSecond: 256_000 } : undefined);
        this.aseq = 0;
        this.amr.ondataavailable = (e) => { if (e.data.size) { const q = this.aseq++; this._writes = this._writes.then(() => chunks.put(this.id, 'a', q, e.data)); } };
        this._astopped = new Promise((r) => { this.amr.onstop = r; });
      } catch { this.audioMode = 'off'; }
    }
    if (this.audioMode === 'wav') {
      this.pcm = { parts: [], len: 0, seq: 0, total: 0 };
      const port = app.audio.pcmNode.port;
      this._pcmDone = new Promise((r) => { this._pcmResolve = r; });
      port.onmessage = (e) => {
        if (e.data?.done) { this._flushPcm(true); this._pcmResolve(); return; }
        const f = e.data;
        const i16 = new Int16Array(f.length);
        for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i])); i16[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
        this.pcm.parts.push(i16); this.pcm.len += i16.length; this.pcm.total += i16.length;
        if (this.pcm.len >= 48000 * 2) this._flushPcm();
      };
    }
    Object.assign(this.meta, { audioMode: this.audioMode, sampleRate: app.audio.ctx?.sampleRate || 48000 });
    await db.put('recordings', { ...this.meta });
    // başlat (aynı anda)
    mr.start(1000);
    if (this.amr) this.amr.start(1000);
    if (this.audioMode === 'wav') app.audio.pcmNode.port.postMessage('start');
    this.active = true; this.paused = false; this.elapsed = 0; this._t0 = performance.now();
    app.state.recording = true;
    app.emit('rec', 'start');
    this._wake();
    this._mon = setInterval(() => this._monitor(), 2000);
  }

  _flushPcm(final = false) {
    const p = this.pcm;
    if (!p || (!p.len && !final)) return;
    if (p.len) {
      const blob = new Blob(p.parts, { type: 'application/octet-stream' });
      const q = p.seq++;
      this._writes = this._writes.then(() => chunks.put(this.id, 'a', q, blob));
      p.parts = []; p.len = 0;
    }
  }

  _storageError(err) {
    console.error(err);
    if (!this.warnings.has('storage')) {
      this.warnings.add('storage');
      app.ui.toast(app.t('err.storageWrite'), 'error', 10000);
    }
  }

  async _monitor() {
    if (!this.active) return;
    const st = app.comp.stats;
    const budget = 1000 / (app.settings.fps >= 60 ? 60 : 30);
    const heavy = st.renderMs > budget * 0.7 || (st.fps && st.fps < (app.settings.fps >= 60 ? 45 : 22) && !document.hidden);
    if (heavy && !this.warnings.has('perf')) { this.warnings.add('perf'); app.ui.toast(app.t('warn.perf'), 'warn', 8000); }
    if (app.settings.audio.enabled && app.audio.status === 'live' && app.audio.silentFor() > 15000 && !this.paused && !this.warnings.has('silence')) {
      this.warnings.add('silence'); app.ui.toast(app.t('warn.silence'), 'warn', 8000);
    }
    if (app.settings.audio.enabled && app.audio.status !== 'live' && !this.warnings.has('mic')) { this.warnings.add('mic'); app.ui.toast(app.t('warn.micLost'), 'error', 8000); }
    if (navigator.storage?.estimate && (this._est = (this._est || 0) + 1) % 15 === 0) {
      const e = await navigator.storage.estimate();
      if (e.quota && e.quota - e.usage < 300 * 1024 * 1024 && !this.warnings.has('quota')) { this.warnings.add('quota'); app.ui.toast(app.t('warn.quota'), 'warn', 10000); }
    }
    app.emit('rec', 'tick');
  }

  pause() {
    if (!this.active || this.paused) return;
    try { this.mr.pause(); this.amr?.pause(); } catch { /* */ }
    if (this.audioMode === 'wav') app.audio.pcmNode.port.postMessage('pause');
    this.elapsed += performance.now() - this._t0;
    this.paused = true;
    app.emit('rec', 'pause');
  }
  resume() {
    if (!this.active || !this.paused) return;
    try { this.mr.resume(); this.amr?.resume(); } catch { /* */ }
    if (this.audioMode === 'wav') app.audio.pcmNode.port.postMessage('resume');
    this._t0 = performance.now();
    this.paused = false;
    app.emit('rec', 'resume');
  }

  async stop() {
    if (!this.active) return null;
    const duration = this.time();
    clearInterval(this._mon);
    this.active = false; this.paused = false;
    app.state.recording = false;
    app.emit('rec', 'stopping');
    try { if (this.mr.state !== 'inactive') this.mr.stop(); } catch { /* */ }
    try { if (this.amr && this.amr.state !== 'inactive') this.amr.stop(); } catch { /* */ }
    if (this.audioMode === 'wav') app.audio.pcmNode.port.postMessage('stop');
    await this._stopped;
    if (this.amr) await this._astopped;
    if (this.audioMode === 'wav') await Promise.race([this._pcmDone, new Promise((r) => setTimeout(r, 1500))]);
    await this._writes;
    this.vstream?.getTracks().forEach((t) => t.stop());
    this._wakeRelease();
    const rec = await assemble(this.id, { ...this.meta, duration });
    this.mr = null; this.amr = null; this.pcm = null;
    app.emit('rec', 'stop', rec);
    return rec;
  }

  async _wake() {
    try { if (navigator.wakeLock) this.wl = await navigator.wakeLock.request('screen'); } catch { /* */ }
  }
  _wakeRelease() { try { this.wl?.release(); } catch { /* */ } this.wl = null; }
}

function wavHeader(dataLen, sampleRate, ch = 1) {
  const b = new ArrayBuffer(44), v = new DataView(b);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, dataLen, true);
  return b;
}

/** Parçaları birleştirip kalıcı kayda dönüştürür (kurtarmada da kullanılır) */
export async function assemble(id, meta) {
  const vparts = await chunks.list(id, 'v');
  const mime = (meta.mime || 'video/webm').split(';')[0];
  let video = new Blob(vparts.map((c) => c.blob), { type: mime });
  if (mime.includes('webm') && meta.duration) video = await fixWebmDuration(video, meta.duration);
  const rec = { ...meta, status: 'done', size: video.size, blob: video, ext: extOf(mime) };
  const aparts = await chunks.list(id, 'a');
  if (aparts.length) {
    if (meta.audioMode === 'wav') {
      const len = aparts.reduce((a, c) => a + c.blob.size, 0);
      rec.audioBlob = new Blob([wavHeader(len, meta.sampleRate || 48000), ...aparts.map((c) => c.blob)], { type: 'audio/wav' });
      rec.audioExt = 'wav';
    } else {
      const am = app.caps.audioTypes[0]?.mime || 'audio/webm';
      rec.audioBlob = new Blob(aparts.map((c) => c.blob), { type: am.split(';')[0] });
      rec.audioExt = extOf(am);
      if (rec.audioExt === 'webm' && meta.duration) rec.audioBlob = await fixWebmDuration(rec.audioBlob, meta.duration);
    }
    rec.audioSize = rec.audioBlob.size;
  }
  await db.put('recordings', rec);
  await chunks.clear(id);
  return rec;
}

/** Yarım kalmış kayıtları (sekme kapanması vb.) kurtar */
export async function recoverOrphans() {
  const ids = await chunks.orphans();
  const out = [];
  for (const id of ids) {
    const meta = (await db.get('recordings', id)) || { id, name: 'Kurtarılan kayıt', created: Date.now(), mime: 'video/webm' };
    if (meta.status === 'done') { await chunks.clear(id); continue; }
    out.push(await assemble(id, { ...meta, name: meta.name + ' (kurtarıldı)', audioMode: meta.audioMode || 'wav' }));
  }
  return out;
}
