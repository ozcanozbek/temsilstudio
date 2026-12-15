// Kaynak yöneticisi: Facecam, Bookcam, Screencam, Dosya, Tahta, Okuyucu.
// Akışlar sahnelerden bağımsız yaşar; sahne değişimi akışları yeniden başlatmaz.
import { app } from './app.js';
import { assets } from './db.js';
import { h, uid } from './util.js';
import { openPdf, renderPage } from './pdf.js';

const RES = { '720': [1280, 720], '1080': [1920, 1080], '4k': [3840, 2160] };

function makeVideo() {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.autoplay = true;
  v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
  return v;
}

export class SourceManager {
  constructor() {
    // iOS Safari'de görüntünün tuvale akması için video öğeleri DOM'da (görünmez) tutulur.
    this.host = h('div', { id: 'mediaHost', 'aria-hidden': 'true' });
    document.body.appendChild(this.host);
    this.s = {
      face: { id: 'face', kind: 'camera', facing: 'user', status: 'off', stream: null, video: null, frozen: null, error: null },
      book: { id: 'book', kind: 'camera', facing: 'environment', status: 'off', stream: null, video: null, frozen: null, error: null },
      screen: { id: 'screen', kind: 'display', status: 'off', stream: null, video: null, frozen: null, error: null },
      file: { id: 'file', kind: 'file', status: 'off', type: null, el: null, pdf: null, pages: 0, pageCache: new Map(), error: null },
      board: { id: 'board', kind: 'board', status: 'live' },
      reader: { id: 'reader', kind: 'reader', status: 'live' },
    };
    this.devices = { video: [], audio: [] };
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.listDevices());
  }

  get(id) { return this.s[id]; }
  isLive(id) { return this.s[id]?.status === 'live'; }
  rotation(id) { return app.project?.sourcePrefs?.[id]?.rotation || 0; }

  async listDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return this.devices;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      this.devices.video = list.filter((d) => d.kind === 'videoinput');
      this.devices.audio = list.filter((d) => d.kind === 'audioinput');
    } catch { /* izin yok */ }
    app.emit('devices', this.devices);
    return this.devices;
  }

  _setStatus(id, status, error = null) {
    const s = this.s[id];
    s.status = status; s.error = error;
    app.emit('source', id, status);
  }

  // ---------------- Kameralar ----------------
  async startCamera(id, opts = {}) {
    const s = this.s[id];
    if (!app.caps.getUserMedia) {
      this._setStatus(id, 'error', app.t('err.noCamera'));
      app.ui?.toast(app.t('err.noCamera'), 'error');
      return false;
    }
    if (s.status === 'starting') return false;
    const other = id === 'face' ? this.s.book : this.s.face;
    // Bu cihazda iki kamera aynı anda çalışmıyorsa: hızlı geçiş (diğerini serbest bırak)
    if (app.caps.concurrentCameras === false && other.status === 'live') this.stop(other.id, { keepStatus: 'paused' });
    this._stopTracks(s);
    this._setStatus(id, 'starting');
    const pref = app.settings.cam[id] || {};
    const [rw, rh] = RES[opts.res || pref.res || '1080'] || RES['1080'];
    const video = { width: { ideal: rw }, height: { ideal: rh }, frameRate: { ideal: app.settings.fps >= 60 ? 60 : 30 } };
    const deviceId = opts.deviceId ?? pref.deviceId;
    if (deviceId) video.deviceId = { exact: deviceId };
    else video.facingMode = { ideal: s.facing };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (e) {
      if (deviceId && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
        app.settings.cam[id].deviceId = '';
        app.saveSettings();
        this.s[id].status = 'off';
        return this.startCamera(id, { ...opts, deviceId: '' });
      }
      const msg = e.name === 'NotAllowedError' ? app.t('err.permission') : e.name === 'NotReadableError' ? app.t('err.cameraBusy') : (e.message || e.name);
      this._setStatus(id, 'error', msg);
      app.ui?.toast(`${app.t('src.' + id)}: ${msg}`, 'error');
      return false;
    }
    const otherWasLive = other.status === 'live' && other.stream;
    this._attach(s, stream);
    this._setStatus(id, 'live');
    this.listDevices();
    // Eşzamanlı kamera desteğini sına
    if (otherWasLive && app.caps.concurrentCameras === null) {
      setTimeout(() => {
        const t = other.stream?.getVideoTracks()[0];
        const lost = !t || t.readyState === 'ended' || t.muted;
        if (lost) {
          app.caps.concurrentCameras = false;
          other.status = 'paused';
          app.emit('source', other.id, 'paused');
          app.ui?.toast(app.t('warn.noConcurrent'), 'warn', 8000);
        } else app.caps.concurrentCameras = true;
      }, 1500);
    }
    return true;
  }

  _attach(s, stream) {
    s.stream = stream;
    if (!s.video) {
      s.video = makeVideo();
      this.host.appendChild(s.video);
      // ilk kare/boyut gelince arayüzü güncelle (yer tutucu kalksın)
      s.video.addEventListener('loadedmetadata', () => app.emit('source', s.id, s.status));
      s.video.addEventListener('resize', () => app.emit('source', s.id, s.status));
    }
    s.video.srcObject = stream;
    s.video.play().catch(() => {});
    const track = stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener('ended', () => {
        if (s.stream !== stream) return;
        this._setStatus(s.id, s.kind === 'display' ? 'off' : 'paused');
        if (s.kind === 'display') app.ui?.toast(app.t('info.screenEnded'), 'info');
        else app.ui?.toast(`${app.t('src.' + s.id)}: ${app.t('warn.trackEnded')}`, 'warn');
      });
    }
  }

  _stopTracks(s) {
    s.stream?.getTracks().forEach((t) => t.stop());
    s.stream = null;
    if (s.video) s.video.srcObject = null;
  }

  /** Kaynağı kapatır ve cihazı serbest bırakır */
  stop(id, { keepStatus } = {}) {
    const s = this.s[id];
    if (!s) return;
    if (s.kind === 'camera' || s.kind === 'display') {
      this._stopTracks(s);
      s.frozen = null;
      this._setStatus(id, keepStatus || 'off');
    }
  }

  async startScreen() {
    const s = this.s.screen;
    if (!app.caps.getDisplayMedia) return false;
    this._setStatus('screen', 'starting');
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
      });
      this._stopTracks(s);
      this._attach(s, stream);
      this._setStatus('screen', 'live');
      return true;
    } catch (e) {
      this._setStatus('screen', 'off', e.name === 'NotAllowedError' ? null : e.message);
      if (e.name !== 'NotAllowedError') app.ui?.toast(app.t('err.screen') + ': ' + (e.message || e.name), 'error');
      return false;
    }
  }

  /** Kamera denetimleri (yakınlaştırma, ışık, odak, pozlama) — yalnızca destekleniyorsa */
  controls(id) {
    const t = this.s[id]?.stream?.getVideoTracks()[0];
    if (!t || !t.getCapabilities) return null;
    try {
      const caps = t.getCapabilities();
      const st = t.getSettings();
      return { caps, settings: st };
    } catch { return null; }
  }
  async applyControl(id, name, value) {
    const t = this.s[id]?.stream?.getVideoTracks()[0];
    if (!t) return false;
    try {
      const c = { [name]: value };
      if (name === 'focusDistance') c.focusMode = 'manual';
      if (name === 'exposureCompensation') c.exposureMode = 'continuous';
      await t.applyConstraints({ advanced: [c] });
      return true;
    } catch (e) {
      app.ui?.toast(app.t('err.control') + ': ' + (e.message || e.name), 'warn');
      return false;
    }
  }

  rotate(id, dir) {
    const s = this.s[id];
    if (s.frozen) { app.ui?.toast(app.t('warn.rotateFrozen'), 'info'); return; }
    const pr = (app.project.sourcePrefs[id] ||= { rotation: 0 });
    pr.rotation = ((pr.rotation || 0) + (dir > 0 ? 90 : 270)) % 360;
    app.scenes.changed('source');
  }

  freeze(id) {
    const s = this.s[id];
    const v = s.video;
    if (!v || !v.videoWidth) return false;
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    s.frozen = { canvas: c, key: uid('fz'), rotation: this.rotation(id) };
    app.emit('source', id, s.status);
    return true;
  }
  unfreeze(id) {
    const s = this.s[id];
    if (s.frozen) app.draw?.dropLayer('freeze:' + s.frozen.key);
    s.frozen = null;
    app.emit('source', id, s.status);
  }

  // ---------------- Dosya kaynağı (ekran paylaşımı alternatifi) ----------------
  async loadFile(file) {
    const type = file.type || '';
    const isPdf = type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const kind = isPdf ? 'pdf' : type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : null;
    if (!kind) { app.ui?.toast(app.t('err.fileType'), 'error'); return false; }
    const rec = await assets.add(file, file.name);
    app.project.file = { assetId: rec.id, kind, name: file.name, page: 1 };
    await this.openFileAsset();
    app.scenes.changed('file');
    return true;
  }

  async openFileAsset() {
    const s = this.s.file;
    const f = app.project.file;
    if (s.el && s.el.tagName === 'VIDEO') { s.el.pause(); s.el.remove(); }
    if (s.url) URL.revokeObjectURL(s.url);
    Object.assign(s, { type: null, el: null, pdf: null, pages: 0, pageCache: new Map(), url: null, error: null });
    if (!f?.assetId) { this._setStatus('file', 'off'); return; }
    this._setStatus('file', 'starting');
    try {
      const rec = await assets.get(f.assetId);
      if (!rec) throw new Error(app.t('err.assetMissing'));
      s.type = f.kind;
      if (f.kind === 'pdf') {
        s.pdf = await openPdf(rec.blob);
        s.pages = s.pdf.numPages;
        f.page = Math.min(Math.max(1, f.page || 1), s.pages);
        await this._ensurePage(f.page);
      } else if (f.kind === 'image') {
        s.url = URL.createObjectURL(rec.blob);
        const img = new Image();
        img.decoding = 'async';
        img.src = s.url;
        await img.decode();
        s.el = img;
      } else if (f.kind === 'video') {
        s.url = URL.createObjectURL(rec.blob);
        const v = makeVideo();
        v.loop = true; v.autoplay = false; v.src = s.url;
        this.host.appendChild(v);
        await new Promise((res) => { v.onloadeddata = res; v.onerror = res; });
        s.el = v;
      }
      this._setStatus('file', 'live');
    } catch (e) {
      console.error(e);
      this._setStatus('file', 'error', e.message);
      app.ui?.toast(app.t('err.file') + ': ' + e.message, 'error');
    }
  }

  async _ensurePage(n) {
    const s = this.s.file;
    if (!s.pdf || s.pageCache.has(n)) return;
    s.pageCache.set(n, { pending: true });
    try {
      const r = await renderPage(s.pdf, n, app.settings.lowPerf ? 1600 : 2400);
      s.pageCache.set(n, r);
      // bellek sınırı: en fazla 6 sayfa önbellekte
      if (s.pageCache.size > 6) {
        const first = s.pageCache.keys().next().value;
        if (first !== n) s.pageCache.delete(first);
      }
      app.emit('source', 'file', s.status);
    } catch (e) { s.pageCache.delete(n); console.error(e); }
  }

  async setPage(delta) {
    const s = this.s.file, f = app.project.file;
    if (!s.pdf) return;
    const n = Math.min(s.pages, Math.max(1, (f.page || 1) + delta));
    if (n === f.page) return;
    app.draw?.clearSelection();
    f.page = n;
    await this._ensurePage(n);
    this._ensurePage(Math.min(s.pages, n + 1)); // ön yükleme
    app.scenes.changed('file');
  }

  toggleVideoPlay() {
    const v = this.s.file.el;
    if (!v || v.tagName !== 'VIDEO') return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    app.emit('source', 'file', 'live');
  }

  /** Penceredeki içerik için çizilebilir kaynak ve içerik boyutu (döndürme sonrası) */
  drawable(id) {
    const s = this.s[id];
    if (!s) return null;
    if (s.kind === 'camera' || s.kind === 'display') {
      if (s.frozen) {
        const c = s.frozen.canvas, r = s.frozen.rotation;
        const sw = r % 180 ? c.height : c.width, sh = r % 180 ? c.width : c.height;
        return { img: c, iw: c.width, ih: c.height, w: sw, h: sh, rot: r, frozen: true };
      }
      if (s.status !== 'live' || !s.video || !s.video.videoWidth) return null;
      const v = s.video, r = s.kind === 'camera' ? this.rotation(id) : 0;
      const sw = r % 180 ? v.videoHeight : v.videoWidth, sh = r % 180 ? v.videoWidth : v.videoHeight;
      return { img: v, iw: v.videoWidth, ih: v.videoHeight, w: sw, h: sh, rot: r };
    }
    if (s.kind === 'file') {
      if (s.status !== 'live') return null;
      if (s.type === 'pdf') {
        const pg = s.pageCache.get(app.project.file.page);
        if (!pg || pg.pending) return null;
        return { img: pg.canvas, iw: pg.canvas.width, ih: pg.canvas.height, w: pg.w, h: pg.h, rot: 0 };
      }
      if (s.type === 'image' && s.el) return { img: s.el, iw: s.el.naturalWidth, ih: s.el.naturalHeight, w: s.el.naturalWidth, h: s.el.naturalHeight, rot: 0 };
      if (s.type === 'video' && s.el && s.el.videoWidth) return { img: s.el, iw: s.el.videoWidth, ih: s.el.videoHeight, w: s.el.videoWidth, h: s.el.videoHeight, rot: 0 };
    }
    return null;
  }

  /** Bu pencerede içerik-bağlı çizim katmanı anahtarı (yoksa null → sahne katmanı) */
  contentLayerKey(id) {
    const s = this.s[id];
    if (id === 'board') return 'board:' + app.project.boards.pages[app.project.boards.current].id;
    if (id === 'reader') return 'reader';
    if (id === 'file' && s.status === 'live') {
      if (s.type === 'pdf') return `file:${app.project.file.assetId}:${app.project.file.page}`;
      if (s.type === 'image') return `file:${app.project.file.assetId}:1`;
      if (s.type === 'video' && s.el?.paused) return null;
    }
    if (s?.frozen) return 'freeze:' + s.frozen.key;
    return null;
  }

  stopAll() { ['face', 'book', 'screen'].forEach((id) => this.stop(id)); }
}
