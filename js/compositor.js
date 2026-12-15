// Kompozisyon katmanı: tüm kaynakları, çizimleri ve işaretçileri tek tuvalde birleştirir.
// Bu tuval hem önizleme hem de kaydın kendisidir (ayar panelleri DOM'dadır, kayda girmez).
import { app } from './app.js';
import { M, setT, roundRectPath, clamp } from './util.js';
import { stageSize, contentRect, SOURCE_IDS } from './project.js';
import { drawObject } from './draw/objects.js';

const MEDIA = new Set(['face', 'book', 'screen', 'file']);

export class Compositor {
  constructor(canvas, overlay) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: false });
    this.overlay = overlay;
    this.octx = overlay.getContext('2d');
    this.last = 0;
    this.stats = { fps: 0, renderMs: 0, dropped: 0 };
    this._frames = 0; this._fpsT = performance.now();
    this._overlayDirty = true;
    this.frameHooks = new Set();
    this.resize();
  }

  get size() { return stageSize(app.project.aspect); }
  get layout() { return app.scenes.layout; }

  /** Çıktı çözünürlüğü: kısa kenar 720 ya da 1080 */
  outScale() {
    const res = app.settings.lowPerf ? 720 : Number(app.settings.res) || 1080;
    const { W, H } = this.size;
    return res / Math.min(W, H);
  }

  resize() {
    const { W, H } = this.size;
    const k = this.outScale();
    const w = Math.round((W * k) / 2) * 2, h = Math.round((H * k) / 2) * 2;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      if (app.rec?.active) return false; // kayıt sırasında boyut değişmez
      this.canvas.width = w; this.canvas.height = h;
    }
    this.OUT = [w / W, 0, 0, h / H, 0, 0];
    return true;
  }

  // ---------------- Pencere görünümü ----------------
  geom(id, win) {
    if (id === 'board') {
      const pg = app.project.boards.pages[app.project.boards.current];
      const s = pg.view.zoom * (win.w / 1080);
      return { kind: 'board', s, cx: pg.view.cx, cy: pg.view.cy };
    }
    let cw = 1280, ch = 720;
    const d = id === 'reader' ? null : app.sources.drawable(id);
    if (id === 'reader') { const sz = app.reader.contentSize(); cw = sz.w; ch = sz.h; } else if (d) { cw = d.w; ch = d.h; }
    const cr = id === 'reader' ? { l: 0, t: 0, r: 0, b: 0 } : win.crop;
    const C = { x: cw * cr.l, y: ch * cr.t, w: Math.max(1, cw * (1 - cr.l - cr.r)), h: Math.max(1, ch * (1 - cr.t - cr.b)) };
    const fit = id === 'reader' ? 'width' : win.fit;
    const s0 = fit === 'cover' ? Math.max(win.w / C.w, win.h / C.h) : fit === 'width' ? win.w / C.w : Math.min(win.w / C.w, win.h / C.h);
    const s = s0 * win.zoom;
    const bx = C.x + C.w / 2;
    const by = fit === 'width' ? C.y + win.h / (2 * s) : C.y + C.h / 2;
    return { kind: id === 'reader' ? 'reader' : 'media', d, cw, ch, C, fit, s0, s, cx: bx + win.panX, cy: by + win.panY, bx, by };
  }

  matrix(win, g) {
    const wx = win.x + win.w / 2, wy = win.y + win.h / 2;
    return [g.s, 0, 0, g.s, wx - g.cx * g.s, wy - g.cy * g.s];
  }

  /** Görünümü (merkez + ölçek) ayarla: iki parmak / el aracı */
  setView(id, win, cx, cy, s) {
    if (id === 'board') {
      const pg = app.project.boards.pages[app.project.boards.current];
      pg.view.zoom = clamp(s / (win.w / 1080), 0.08, 12);
      pg.view.cx = cx; pg.view.cy = cy;
      return;
    }
    const g = this.geom(id, win);
    const zmin = id === 'reader' ? 0.5 : 1, zmax = 5;
    win.zoom = clamp(s / g.s0, zmin, zmax);
    const g2 = this.geom(id, { ...win, panX: 0, panY: 0 });
    let px = cx - g2.bx, py = cy - g2.by;
    if (id === 'reader') {
      const halfH = win.h / (2 * g2.s), halfW = win.w / (2 * g2.s);
      const ycen = clamp(cy, halfH, Math.max(halfH, g2.ch - halfH * 0.3));
      py = ycen - g2.by;
      const xcen = g2.cw > 2 * halfW ? clamp(cx, halfW, g2.cw - halfW) : g2.cw / 2;
      px = xcen - g2.bx;
    } else {
      px = clamp(px, -g2.C.w / 2, g2.C.w / 2);
      py = clamp(py, -g2.C.h / 2, g2.C.h / 2);
    }
    win.panX = px; win.panY = py;
  }

  resetView(id, win) {
    if (id === 'board') {
      const pg = app.project.boards.pages[app.project.boards.current];
      pg.view = { zoom: 1, cx: 540, cy: 540 * (win.h / win.w) };
    } else { win.zoom = 1; win.panX = 0; win.panY = 0; }
    app.scenes.changed('view');
  }

  // ---------------- Katmanlar ----------------
  visibleWindows() {
    const W = this.layout.windows;
    return SOURCE_IDS.filter((id) => W[id].visible).sort((a, b) => W[a].z - W[b].z);
  }
  isDrawn(id) {
    if (!MEDIA.has(id)) return true;
    return !!app.sources.drawable(id);
  }
  windowAt(P, drawnOnly = false) {
    const ids = this.visibleWindows();
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = ids[i], w = this.layout.windows[id];
      if (drawnOnly && !this.isDrawn(id)) continue;
      if (P[0] >= w.x && P[0] <= w.x + w.w && P[1] >= w.y && P[1] <= w.y + w.h) return id;
    }
    return null;
  }
  stageLayer() { return { key: app.draw.stageKey(), m: M.I(), win: null }; }

  layerAt(P, contentOnly = false) {
    if (app.settings.drawTarget === 'stage' && !contentOnly) return this.stageLayer();
    const id = this.windowAt(P, true);
    if (id) {
      const key = app.sources.contentLayerKey(id);
      if (key) {
        const win = this.layout.windows[id];
        return { key, m: this.matrix(win, this.geom(id, win)), win: id };
      }
    }
    return contentOnly ? null : this.stageLayer();
  }

  layerByKey(key) {
    if (key.startsWith('stage:')) return { key, m: M.I(), win: null };
    for (const id of SOURCE_IDS) {
      if (app.sources.contentLayerKey(id) === key) {
        const win = this.layout.windows[id];
        return { key, m: this.matrix(win, this.geom(id, win)), win: id };
      }
    }
    return { key, m: M.I(), win: null, hidden: true };
  }

  /** Şablonların ekleneceği katman ve görünür alanı */
  templateTarget() {
    const W = this.layout.windows;
    for (const id of ['board']) {
      if (W[id].visible) {
        const layer = this.layerByKey(app.sources.contentLayerKey(id));
        const inv = M.inv(layer.m);
        const [x0, y0] = M.apply(inv, W[id].x, W[id].y), [x1, y1] = M.apply(inv, W[id].x + W[id].w, W[id].y + W[id].h);
        return { key: layer.key, view: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
      }
    }
    const R = contentRect(this.layout, app.project.aspect);
    return { key: app.draw.stageKey(), view: R };
  }

  // ---------------- Çizim döngüsü ----------------
  start() {
    let token = 0;
    const run = () => {
      const my = ++token; // tek döngü garantisi
      const loop = (t) => {
        if (my !== token || document.hidden) return; // gizliyken işçi zamanlayıcısı devralır
        this.tick(t);
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    };
    run();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
    // Sekme arka plandayken (ör. ekran paylaşımında başka sekmeye geçildiğinde) kaydın donmaması için
    try {
      const src = 'let t=null;onmessage=e=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(0),e.data)}';
      this.ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      this.ticker.onmessage = () => { if (document.hidden) this.tick(performance.now(), true); };
      this.ticker.postMessage(1000 / 30);
    } catch { /* işçi yok */ }
  }

  tick(now, bg = false) {
    const fps = app.settings.fps >= 60 ? 60 : 30;
    if (!bg && now - this.last < 1000 / fps - 4) return;
    const dt = now - this.last;
    this.last = now;
    if (dt > (1000 / fps) * 2.5 && app.rec?.active) this.stats.dropped++;
    const t0 = performance.now();
    try { this.render(now); } catch (e) { console.error(e); }
    const rt = performance.now() - t0;
    this.stats.renderMs = this.stats.renderMs * 0.9 + rt * 0.1;
    app.audio?.tick();
    this._frames++;
    if (now - this._fpsT > 1000) { this.stats.fps = (this._frames * 1000) / (now - this._fpsT); this._frames = 0; this._fpsT = now; }
    if (!bg) { this.renderOverlay(); for (const f of this.frameHooks) f(now); }
  }

  render(now) {
    const ctx = this.ctx, L = this.layout, OUT = this.OUT;
    const { W, H } = this.size;
    const wall = Date.now();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = L.margins.color || '#000';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const R = contentRect(L, app.project.aspect);
    setT(ctx, OUT);
    ctx.fillStyle = L.bg || '#05070d';
    ctx.fillRect(R.x, R.y, R.w, R.h);
    // pencereler
    for (const id of this.visibleWindows()) this.drawWindow(ctx, id, L.windows[id], wall);
    // sahne üstü çizimler
    ctx.save();
    setT(ctx, OUT);
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    const key = app.draw.stageKey();
    const objs = app.draw.objects(key);
    for (const o of objs) drawObject(ctx, o, OUT, objs, wall);
    const live = app.draw.live;
    if (live && live.key === key && live.obj) drawObject(ctx, live.obj, OUT, objs, wall);
    ctx.restore();
    this.drawLasers(ctx, now);
    if (app.settings.safe.show && app.settings.safe.include && this.guidesApply()) this.drawGuides(ctx, OUT, 'rec');
  }

  drawWindow(ctx, id, win, wall) {
    const g = this.geom(id, win);
    if (g.kind === 'media' && !g.d) return;
    const OUT = this.OUT;
    ctx.save();
    setT(ctx, OUT);
    ctx.globalAlpha = clamp(win.opacity ?? 1, 0, 1);
    const r = Math.min(win.radius || 0, win.w / 2, win.h / 2);
    roundRectPath(ctx, win.x, win.y, win.w, win.h, r);
    ctx.clip();
    const m = this.matrix(win, g);
    const LM = M.mul(OUT, m);
    const inv = M.inv(m);
    const [vx0, vy0] = M.apply(inv, win.x, win.y), [vx1, vy1] = M.apply(inv, win.x + win.w, win.y + win.h);
    const vis = { x: vx0, y: vy0, w: vx1 - vx0, h: vy1 - vy0 };
    if (g.kind === 'media') {
      ctx.fillStyle = '#000';
      ctx.fillRect(win.x, win.y, win.w, win.h);
      // kırpma alanı
      const C = g.C;
      const [cx0, cy0] = M.apply(m, C.x, C.y), [cx1, cy1] = M.apply(m, C.x + C.w, C.y + C.h);
      ctx.beginPath(); ctx.rect(cx0, cy0, cx1 - cx0, cy1 - cy0); ctx.clip();
      const d = g.d;
      let IM = M.mul(LM, M.translate(d.w / 2, d.h / 2));
      if (win.mirror) IM = M.mul(IM, M.scale(-1, 1));
      if (d.rot) IM = M.mul(IM, M.rotate((d.rot * Math.PI) / 180));
      setT(ctx, IM);
      try { ctx.drawImage(d.img, -d.iw / 2, -d.ih / 2, d.iw, d.ih); } catch { /* kare hazır değil */ }
    } else if (g.kind === 'board') {
      this.drawBoardBg(ctx, LM, vis, g.s);
    } else if (g.kind === 'reader') {
      app.reader.render(ctx, LM, vis);
    }
    // içerik-bağlı işaretler
    const key = app.sources.contentLayerKey(id);
    if (key) {
      const objs = app.draw.objects(key);
      for (const o of objs) drawObject(ctx, o, LM, objs, wall);
      const live = app.draw.live;
      if (live && live.key === key && live.obj) drawObject(ctx, live.obj, LM, objs, wall);
    }
    if (g.kind === 'reader') app.reader.renderZoom(ctx, OUT, win);
    ctx.restore();
    // çerçeve
    const b = win.border;
    if (b && b.width > 0 && b.opacity > 0) {
      ctx.save();
      setT(ctx, OUT);
      ctx.globalAlpha = clamp(b.opacity, 0, 1) * clamp(win.opacity ?? 1, 0, 1);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = b.width;
      const hw = b.width / 2;
      roundRectPath(ctx, win.x + hw, win.y + hw, win.w - b.width, win.h - b.width, Math.max(0, r - hw));
      ctx.stroke();
      ctx.restore();
    }
  }

  drawBoardBg(ctx, LM, vis, s) {
    const pg = app.project.boards.pages[app.project.boards.current];
    const bg = pg.bg;
    setT(ctx, LM);
    ctx.fillStyle = bg.color;
    ctx.fillRect(vis.x, vis.y, vis.w, vis.h);
    if (bg.pattern === 'plain') return;
    const dark = luminance(bg.color) < 0.45;
    const col = dark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.10)';
    let step = 60;
    while (step * s < 14) step *= 4;
    const x0 = Math.floor(vis.x / step) * step, y0 = Math.floor(vis.y / step) * step;
    const lw = 1.5 / s;
    ctx.strokeStyle = col; ctx.fillStyle = col.replace('0.10', '0.28'); ctx.lineWidth = lw;
    ctx.beginPath();
    if (bg.pattern === 'grid' || bg.pattern === 'lines') {
      for (let y = y0; y <= vis.y + vis.h; y += step) { ctx.moveTo(vis.x, y); ctx.lineTo(vis.x + vis.w, y); }
      if (bg.pattern === 'grid') for (let x = x0; x <= vis.x + vis.w; x += step) { ctx.moveTo(x, vis.y); ctx.lineTo(x, vis.y + vis.h); }
      ctx.stroke();
    } else if (bg.pattern === 'dots') {
      const r = 2.2 / s;
      for (let y = y0; y <= vis.y + vis.h; y += step) for (let x = x0; x <= vis.x + vis.w; x += step) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); }
      ctx.fill();
    }
  }

  drawLasers(ctx, now) {
    const lasers = app.draw.lasers;
    if (!lasers.length) return;
    const OUT = this.OUT, life = 900;
    ctx.save();
    setT(ctx, OUT);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const l of lasers) {
      const pts = l.pts.filter((p) => now - p[2] < life);
      l.pts = pts.length > 400 ? pts.slice(-400) : pts;
      if (!pts.length) continue;
      for (let i = 1; i < pts.length; i++) {
        const a = 1 - (now - pts[i][2]) / life;
        ctx.strokeStyle = l.color;
        ctx.globalAlpha = Math.max(0, a) * 0.85;
        ctx.lineWidth = 10 * Math.max(0.3, a);
        ctx.beginPath(); ctx.moveTo(pts[i - 1][0], pts[i - 1][1]); ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke();
      }
      if (!l.done) {
        const p = pts[pts.length - 1];
        ctx.globalAlpha = 1;
        ctx.shadowColor = l.color; ctx.shadowBlur = 24;
        ctx.fillStyle = l.color;
        ctx.beginPath(); ctx.arc(p[0], p[1], 14, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
    app.draw.lasers = lasers.filter((l) => !l.done || l.pts.length);
  }

  guidesApply() {
    return !app.settings.safe.onlyVertical || app.project.aspect === '9:16';
  }

  /** Shorts güvenli alan kılavuzu */
  drawGuides(ctx, T, mode) {
    const { W, H } = this.size, s = app.settings.safe;
    setT(ctx, T);
    ctx.save();
    ctx.fillStyle = mode === 'rec' ? 'rgba(244,63,94,0.16)' : 'rgba(244,63,94,0.08)';
    const t = (H * s.top) / 100, b = (H * s.bottom) / 100, l = (W * s.left) / 100, r = (W * s.right) / 100;
    ctx.fillRect(0, 0, W, t);
    ctx.fillRect(0, H - b, W, b);
    ctx.fillRect(0, t, l, H - t - b);
    ctx.fillRect(W - r, t, r, H - t - b);
    ctx.strokeStyle = 'rgba(244,63,94,0.9)';
    ctx.lineWidth = 3 / M.scaleOf(T);
    ctx.setLineDash([12 / M.scaleOf(T), 8 / M.scaleOf(T)]);
    ctx.strokeRect(l, t, W - l - r, H - t - b);
    ctx.restore();
  }

  // ---------------- Kayda girmeyen üst katman ----------------
  markOverlay() { this._overlayDirty = true; }
  renderOverlay() {
    const st = app.stage;
    if (!st) return;
    const o = this.overlay, ctx = this.octx;
    const k = st.cssScale * st.dpr; // sahne → overlay pikseli
    const needs = app.draw.sel || app.draw.marquee || (app.settings.safe.show && this.guidesApply() && !app.settings.safe.include) || app.reader?.drag || st.hoverWin;
    if (!needs && !this._overlayDirty) return;
    this._overlayDirty = !!needs;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, o.width, o.height);
    const T = [k, 0, 0, k, 0, 0];
    if (app.settings.safe.show && this.guidesApply() && !app.settings.safe.include && app.settings.mode !== 'broadcast') this.drawGuides(ctx, T, 'ui');
    const tol = st.tolStage();
    // seçim
    const hs = app.draw.handles(tol);
    if (hs) {
      setT(ctx, T);
      ctx.lineWidth = 2 / k;
      ctx.strokeStyle = hs.locked ? '#f59e0b' : '#2dd4bf';
      ctx.setLineDash([6 / k, 4 / k]);
      ctx.beginPath();
      hs.corners.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath(); ctx.stroke();
      ctx.setLineDash([]);
      if (!hs.locked) {
        const r = 7 / k;
        ctx.fillStyle = '#fff';
        for (const p of hs.corners) { ctx.beginPath(); ctx.rect(p[0] - r, p[1] - r, r * 2, r * 2); ctx.fill(); ctx.stroke(); }
        ctx.beginPath(); ctx.moveTo(hs.top[0], hs.top[1]); ctx.lineTo(hs.rot[0], hs.rot[1]); ctx.stroke();
        ctx.beginPath(); ctx.arc(hs.rot[0], hs.rot[1], r * 1.2, 0, Math.PI * 2); ctx.fillStyle = '#2dd4bf'; ctx.fill(); ctx.stroke();
      }
    }
    const mq = app.draw.marquee;
    if (mq) {
      setT(ctx, T);
      ctx.fillStyle = 'rgba(45,212,191,0.12)'; ctx.strokeStyle = '#2dd4bf'; ctx.lineWidth = 1.5 / k;
      const x = Math.min(mq.a[0], mq.b[0]), y = Math.min(mq.a[1], mq.b[1]);
      ctx.fillRect(x, y, Math.abs(mq.a[0] - mq.b[0]), Math.abs(mq.a[1] - mq.b[1]));
      ctx.strokeRect(x, y, Math.abs(mq.a[0] - mq.b[0]), Math.abs(mq.a[1] - mq.b[1]));
    }
  }
}

function luminance(hex) {
  const c = (hex || '#fff').replace('#', '');
  const n = parseInt(c.length === 3 ? c.split('').map((x) => x + x).join('') : c.slice(0, 6), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}
