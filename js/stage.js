// Sahne: boyutlandırma, işaretçi/dokunma hareketleri ve pencere kontrolleri (DOM, kayda girmez).
// Hareket kuralları (çakışma olmasın diye):
//  - Çizim araçları: tek parmak çizer; ikinci parmak gelince çizim iptal → içerik yakınlaştırma/kaydırma
//  - Taşı (move): tek parmak pencereyi taşır, iki parmak pencereyi büyütür/küçültür
//  - El (hand): tek parmak pencere içeriğini kaydırır, iki parmak içerik yakınlaştırır
//  - Pencere tutamağı (⠿) ve köşe tutamağı her araçta çalışır
//  - Kalem (Apple Pencil) algılanınca, ayara göre parmak dokunuşu çizmez, kaydırır
import { app } from './app.js';
import { h, clamp, M } from './util.js';
import { contentRect, clampWin, SOURCE_IDS } from './project.js';
import { DRAW_TOOLS } from './draw/engine.js';

const ICON = {
  face: '◉', book: '▤', screen: '▭', file: '▧', board: '▦', reader: '¶',
};

export class Stage {
  constructor(wrap) {
    this.wrap = wrap;
    this.el = wrap.querySelector('#stage');
    this.canvas = wrap.querySelector('#out');
    this.overlay = wrap.querySelector('#overlay');
    this.chrome = wrap.querySelector('#chrome');
    this.pointers = new Map();
    this.gesture = null;
    this.cssScale = 1;
    this.dpr = window.devicePixelRatio || 1;
    this.hoverWin = null;
    this._lastTap = { t: 0, x: 0, y: 0 };
    new ResizeObserver(() => this.fit()).observe(wrap);
    window.addEventListener('orientationchange', () => setTimeout(() => this.fit(), 300));
    this.bindInput();
    app.on('project', () => { this.fit(); this.renderChrome(); });
    app.on('source', () => this.renderChrome());
    app.on('mode', () => this.renderChrome());
    app.on('selection', () => app.comp.markOverlay());
    app.on('settings', (p) => { if (p.startsWith('safe') || p === 'res' || p === 'lowPerf') { app.comp.resize(); app.comp.markOverlay(); } });
  }

  get size() { return app.comp.size; }

  fit() {
    const { W, H } = this.size;
    const r = this.wrap.getBoundingClientRect();
    const pad = 0;
    const s = Math.min((r.width - pad) / W, (r.height - pad) / H);
    const cw = Math.max(10, Math.floor(W * s)), ch = Math.max(10, Math.floor(H * s));
    this.el.style.width = cw + 'px';
    this.el.style.height = ch + 'px';
    this.cssScale = cw / W;
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    this.overlay.width = Math.round(cw * this.dpr);
    this.overlay.height = Math.round(ch * this.dpr);
    app.comp.resize();
    app.comp.markOverlay();
    this.layoutChrome();
  }

  /** İstemci koordinatından sahne koordinatına */
  toStage(e) {
    const r = this.el.getBoundingClientRect();
    return [(e.clientX - r.left) / this.cssScale, (e.clientY - r.top) / this.cssScale];
  }
  /** ~13 CSS pikseli dokunma toleransı (sahne biriminde) */
  tolStage() { return 13 / this.cssScale; }

  // ---------------- Giriş ----------------
  bindInput() {
    const el = this.el;
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e, true));
    el.addEventListener('lostpointercapture', (e) => { if (this.pointers.has(e.pointerId)) this.onUp(e, true); });
    el.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // iOS Safari'nin kendi kıstırma-yakınlaştırmasını engelle
    ['gesturestart', 'gesturechange'].forEach((n) => el.addEventListener(n, (e) => e.preventDefault()));
  }

  info(e) {
    const now = performance.now();
    const P = this.toStage(e);
    const dbl = now - this._lastTap.t < 320 && Math.hypot(P[0] - this._lastTap.x, P[1] - this._lastTap.y) < this.tolStage() * 2;
    return { tol: this.tolStage(), shift: e.shiftKey, dbl, tap2: dbl, pointerType: e.pointerType };
  }

  effectiveTool(e) {
    const tool = app.settings.tool;
    if (e.pointerType === 'pen') {
      if (!app.state.penSeen) { app.state.penSeen = true; app.emit('pen'); }
      return tool;
    }
    if (e.pointerType === 'touch' && app.state.penSeen && app.settings.penOnly && (DRAW_TOOLS.has(tool) || tool === 'eraser' || tool === 'laser')) return 'hand';
    if (e.button === 1) return 'hand';
    return tool;
  }

  onDown(e) {
    if (e.target.closest?.('.win-ui')) return;
    e.preventDefault();
    try { this.el.setPointerCapture(e.pointerId); } catch { /* */ }
    const P = this.toStage(e);
    this.pointers.set(e.pointerId, { P, start: P, type: e.pointerType });
    const info = this.info(e);
    this._lastTap = { t: performance.now(), x: P[0], y: P[1] };

    if (this.pointers.size === 2) {
      // ikinci parmak: süren tek-parmak işlemini iptal et, iki parmak hareketine geç
      app.draw.cancel();
      if (app.reader.drag) app.reader.drag = null;
      this.beginTwoFinger();
      return;
    }
    if (this.pointers.size > 2) return;

    const tool = this.effectiveTool(e);
    this.gesture = { kind: null, tool, pointerId: e.pointerId };

    // Okuyucu işaretleme kipi
    if (app.state.readerMark && this.isDrawTool(tool)) {
      const id = app.comp.windowAt(P, true);
      if (id === 'reader') {
        const win = app.comp.layout.windows.reader;
        const q = M.apply(M.inv(app.comp.matrix(win, app.comp.geom('reader', win))), P[0], P[1]);
        // işaretleme kipinde okuyucu üstünde çizim yapılmaz (kelime dışına dokunuş yok sayılır)
        if (app.reader.markDown(q)) this.gesture.kind = 'mark';
        return;
      }
    }

    if (tool === 'move') {
      const id = app.comp.windowAt(P);
      if (id) {
        this.selectWin(id);
        const win = app.comp.layout.windows[id];
        if (!win.locked) this.gesture = { kind: 'winmove', id, start: P, orig: { ...win }, pointerId: e.pointerId };
      } else this.selectWin(null);
      return;
    }
    if (tool === 'hand') {
      const id = app.comp.windowAt(P, true);
      if (id) {
        if (info.dbl) { app.comp.resetView(id, app.comp.layout.windows[id]); return; }
        const win = app.comp.layout.windows[id];
        const g = app.comp.geom(id, win);
        this.gesture = { kind: 'pan', id, start: P, cx: g.cx, cy: g.cy, s: g.s, pointerId: e.pointerId };
      }
      return;
    }
    if (this.isDrawTool(tool) || tool === 'select' || tool === 'eraser' || tool === 'laser') {
      this.gesture.kind = 'draw';
      app.draw.down(P, info);
    }
  }

  isDrawTool(t) { return DRAW_TOOLS.has(t); }

  onMove(e) {
    const p = this.pointers.get(e.pointerId);
    const P = this.toStage(e);
    if (!p) {
      if (e.pointerType === 'mouse') this.hover(P);
      return;
    }
    p.P = P;
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'two') return this.updateTwoFinger();
    if (g.pointerId !== e.pointerId) return;
    const info = this.info(e);
    if (g.kind === 'draw') {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
      if (evs && evs.length > 1 && app.draw.live) for (const ce of evs) app.draw.move(this.toStage(ce), info);
      else app.draw.move(P, info);
    } else if (g.kind === 'mark') {
      const win = app.comp.layout.windows.reader;
      app.reader.markMove(M.apply(M.inv(app.comp.matrix(win, app.comp.geom('reader', win))), P[0], P[1]));
    } else if (g.kind === 'winmove') {
      const win = app.comp.layout.windows[g.id];
      win.x = g.orig.x + (P[0] - g.start[0]);
      win.y = g.orig.y + (P[1] - g.start[1]);
      clampWin(win, contentRect(app.comp.layout, app.project.aspect));
      this.layoutChrome();
    } else if (g.kind === 'pan') {
      const win = app.comp.layout.windows[g.id];
      app.comp.setView(g.id, win, g.cx - (P[0] - g.start[0]) / g.s, g.cy - (P[1] - g.start[1]) / g.s, g.s);
    }
  }

  onUp(e, cancelled = false) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'two') {
      if (this.pointers.size < 2) { this.endTwoFinger(); }
      return;
    }
    if (g.pointerId !== e.pointerId) return;
    const P = this.toStage(e);
    if (g.kind === 'draw') { if (cancelled) app.draw.cancel(); else app.draw.up(P, this.info(e)); }
    else if (g.kind === 'mark') { if (cancelled) app.reader.drag = null; else app.reader.markUp(); }
    else if (g.kind === 'winmove' || g.kind === 'pan') app.scenes.changed('layout'); // bırakılan konumda kalır
    this.gesture = null;
    app.comp.markOverlay();
  }

  beginTwoFinger() {
    const pts = Array.from(this.pointers.values()).map((p) => p.P);
    const c = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
    const d = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) || 1;
    const tool = app.settings.tool;
    if (tool === 'move') {
      const id = this.gesture?.id || app.comp.windowAt(c);
      if (!id) { this.gesture = { kind: 'two', mode: 'none' }; return; }
      const win = app.comp.layout.windows[id];
      this.gesture = { kind: 'two', mode: win.locked ? 'none' : 'winscale', id, c0: c, d0: d, orig: { ...win } };
      return;
    }
    const id = app.comp.windowAt(c, true);
    if (!id) { this.gesture = { kind: 'two', mode: 'none' }; return; }
    const win = app.comp.layout.windows[id];
    const g = app.comp.geom(id, win);
    // parmak ortasının içerik koordinatı sabit tutulur
    const q = [g.cx + (c[0] - (win.x + win.w / 2)) / g.s, g.cy + (c[1] - (win.y + win.h / 2)) / g.s];
    this.gesture = { kind: 'two', mode: 'view', id, c0: c, d0: d, s0: g.s, q };
  }

  updateTwoFinger() {
    const g = this.gesture;
    if (!g || g.mode === 'none' || this.pointers.size < 2) return;
    const pts = Array.from(this.pointers.values()).slice(0, 2).map((p) => p.P);
    const c = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
    const d = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) || 1;
    const win = app.comp.layout.windows[g.id];
    if (g.mode === 'winscale') {
      const R = contentRect(app.comp.layout, app.project.aspect);
      const k = d / g.d0;
      const ar = g.orig.h / g.orig.w;
      const w = clamp(g.orig.w * k, R.w * 0.05, R.w);
      const hh = Math.min(w * ar, R.h);
      const wf = hh / ar;
      const cx = g.orig.x + g.orig.w / 2 + (c[0] - g.c0[0]), cy = g.orig.y + g.orig.h / 2 + (c[1] - g.c0[1]);
      const kr = wf / g.orig.w;
      Object.assign(win, { w: wf, h: hh, x: cx - wf / 2, y: cy - hh / 2 });
      if (g.orig.radius) win.radius = g.orig.radius * kr;
      clampWin(win, R);
      this.layoutChrome();
    } else if (g.mode === 'view') {
      const s = g.s0 * (d / g.d0);
      const wcx = win.x + win.w / 2, wcy = win.y + win.h / 2;
      // q içerik noktası c sahne noktasına gelsin
      const cg = app.comp.geom(g.id, win);
      const sEff = g.id === 'board' ? s : clamp(s, cg.s0 * (g.id === 'reader' ? 0.5 : 1), cg.s0 * 5);
      app.comp.setView(g.id, win, g.q[0] - (c[0] - wcx) / sEff, g.q[1] - (c[1] - wcy) / sEff, sEff);
    }
  }

  endTwoFinger() {
    const g = this.gesture;
    this.gesture = null;
    if (g && g.mode !== 'none') app.scenes.changed('layout');
    // kalan parmak yeni bir çizim başlatmasın
    for (const id of this.pointers.keys()) this.pointers.delete(id);
  }

  onWheel(e) {
    e.preventDefault();
    const P = this.toStage(e);
    const id = app.comp.windowAt(P, true);
    if (!id) return;
    const win = app.comp.layout.windows[id];
    const g = app.comp.geom(id, win);
    if (e.ctrlKey || e.metaKey) {
      // yakınlaştırma (trackpad kıstırma ctrl+wheel olarak gelir)
      const k = Math.exp(-e.deltaY * 0.01);
      const q = [g.cx + (P[0] - (win.x + win.w / 2)) / g.s, g.cy + (P[1] - (win.y + win.h / 2)) / g.s];
      const s = g.s * k;
      app.comp.setView(id, win, q[0] - (P[0] - (win.x + win.w / 2)) / s, q[1] - (P[1] - (win.y + win.h / 2)) / s, s);
    } else {
      const dx = (e.shiftKey ? e.deltaY : e.deltaX) / this.cssScale, dy = (e.shiftKey ? 0 : e.deltaY) / this.cssScale;
      app.comp.setView(id, win, g.cx + dx / g.s, g.cy + dy / g.s, g.s);
    }
    clearTimeout(this._wheelT);
    this._wheelT = setTimeout(() => app.scenes.changed('view'), 300);
  }

  hover(P) {
    const id = app.settings.tool === 'move' ? app.comp.windowAt(P) : null;
    if (id !== this.hoverWin) { this.hoverWin = id; this.el.style.cursor = id ? 'move' : ''; }
  }

  /** Etkin pencereyi seçer; sürükleme sırasında DOM yeniden kurulmaz (işaretçi yakalaması korunur) */
  selectWin(id) {
    if (app.state.activeWin === id) return;
    app.state.activeWin = id;
    for (const n of this.chrome.querySelectorAll('.win')) n.classList.toggle('active', n.dataset.win === id);
    app.emit('activeWin', id);
  }

  // ---------------- Pencere kontrolleri (DOM) ----------------
  renderChrome() {
    const c = this.chrome;
    c.innerHTML = '';
    if (!app.project) return;
    const L = app.comp.layout;
    const broadcast = app.settings.mode === 'broadcast';
    c.classList.toggle('hidden', broadcast);
    if (broadcast) return;
    const t = app.t;
    for (const id of SOURCE_IDS) {
      const win = L.windows[id];
      if (!win.visible) continue;
      const s = app.sources.get(id);
      const live = app.comp.isDrawn(id);
      const btn = (label, title, fn, cls = '') => h('button', { class: 'win-ui wbtn ' + cls, title, 'aria-label': title, onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); fn(e); } }, label);
      const bar = h('div', { class: 'win-ui win-bar' },
        h('span', { class: 'win-ui grip', title: t('win.drag'), 'data-grip': id }, '⠿'),
        h('span', { class: 'win-title' }, ICON[id] + ' ' + t('src.' + id)),
      );
      if (id === 'book' || id === 'face' || id === 'screen') {
        if (s.status === 'live' || s.frozen) bar.append(btn(s.frozen ? '▶' : '❄', t(s.frozen ? 'win.unfreeze' : 'win.freeze'), () => (s.frozen ? app.sources.unfreeze(id) : app.sources.freeze(id)), s.frozen ? 'on' : ''));
        if (id !== 'screen') bar.append(btn('⟲', t('win.rotL'), () => app.sources.rotate(id, -1)), btn('⟳', t('win.rotR'), () => app.sources.rotate(id, 1)));
      }
      if (id === 'file' && s.type === 'pdf') bar.append(btn('‹', t('win.prev'), () => app.sources.setPage(-1)), h('span', { class: 'win-page' }, `${app.project.file.page}/${s.pages}`), btn('›', t('win.next'), () => app.sources.setPage(1)));
      if (id === 'file' && s.type === 'video') bar.append(btn(s.el?.paused ? '▶' : '❚❚', t('win.play'), () => app.sources.toggleVideoPlay()));
      if (id === 'board') {
        const b = app.project.boards;
        bar.append(btn('‹', t('win.prev'), () => app.ui.boardPage(-1)), h('span', { class: 'win-page' }, `${b.current + 1}/${b.pages.length}`), btn('›', t('win.next'), () => app.ui.boardPage(1)), btn('⌂', t('win.resetView'), () => app.comp.resetView('board', win)));
      }
      if (id === 'reader') {
        const rm = app.state.readerMark;
        const mk = (mode, label) => btn(label, t('reader.mark.' + mode), () => { app.state.readerMark = rm === mode ? null : mode; this.renderChrome(); app.emit('readerMark'); }, rm === mode ? 'on' : '');
        bar.append(mk('hl', 'A̲'), mk('sent', '“…”'), mk('ul', 'U̲'), mk('zoom', '⌕'));
      }
      if (Math.abs(win.zoom - 1) > 0.001 || win.panX || win.panY) if (id !== 'board') bar.append(btn('1×', t('win.resetView'), () => app.comp.resetView(id, win)));
      bar.append(btn(win.locked ? '🔒' : '🔓', t('win.lock'), () => { win.locked = !win.locked; app.scenes.changed('layout'); this.renderChrome(); }, win.locked ? 'on' : ''));
      bar.append(btn('⚙', t('win.settings'), () => { this.selectWin(id); app.ui.openPanel('win'); }));
      const node = h('div', { class: 'win' + (app.state.activeWin === id ? ' active' : '') + (live ? '' : ' off'), 'data-win': id }, bar);
      if (!live) {
        const small = win.w * this.cssScale < 180;
        const label = s.status === 'starting' ? t('src.starting') : s.status === 'paused' ? t('src.pausedTap') : s.status === 'error' ? (small ? '⚠' : s.error || t('src.error')) : small ? '▶' : id === 'file' ? t('src.fileTap') : t('src.offTap');
        node.append(h('button', { class: 'win-ui win-off', onpointerdown: (e) => e.stopPropagation(), onclick: () => app.ui.activateSource(id, { start: true }) }, label));
      }
      if (!win.locked) node.append(h('span', { class: 'win-ui win-resize', 'data-resize': id, title: t('win.resize') }));
      c.append(node);
    }
    this.layoutChrome();
    this.bindChromeDrag();
  }

  layoutChrome() {
    if (!app.project) return;
    const L = app.comp.layout;
    const k = this.cssScale;
    for (const node of this.chrome.querySelectorAll('.win')) {
      const w = L.windows[node.dataset.win];
      Object.assign(node.style, { left: w.x * k + 'px', top: w.y * k + 'px', width: w.w * k + 'px', height: w.h * k + 'px' });
      node.classList.toggle('compact', w.w * k < 210);
      node.classList.toggle('tiny', w.w * k < 110);
    }
  }

  bindChromeDrag() {
    const startDrag = (e, id, mode) => {
      e.preventDefault(); e.stopPropagation();
      const win = app.comp.layout.windows[id];
      if (win.locked) return;
      this.selectWin(id);
      const el = e.currentTarget;
      try { el.setPointerCapture(e.pointerId); } catch { /* */ }
      const start = this.toStage(e), orig = { ...win };
      const R = contentRect(app.comp.layout, app.project.aspect);
      const move = (ev) => {
        const P = this.toStage(ev);
        if (mode === 'move') { win.x = orig.x + P[0] - start[0]; win.y = orig.y + P[1] - start[1]; }
        else {
          const ar = orig.h / orig.w;
          let w = clamp(orig.w + (P[0] - start[0]), R.w * 0.05, R.w);
          if (ev.shiftKey) { win.h = clamp(orig.h + (P[1] - start[1]), 20, R.h); win.w = w; }
          else { let hh = w * ar; if (hh > R.h) { hh = R.h; w = hh / ar; } win.w = w; win.h = hh; if (orig.radius >= orig.w / 2 - 1) win.radius = w / 2; }
        }
        clampWin(win, R);
        this.layoutChrome();
      };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); app.scenes.changed('layout'); };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };
    for (const g of this.chrome.querySelectorAll('[data-grip]')) g.addEventListener('pointerdown', (e) => startDrag(e, g.dataset.grip, 'move'));
    for (const g of this.chrome.querySelectorAll('[data-resize]')) g.addEventListener('pointerdown', (e) => startDrag(e, g.dataset.resize, 'resize'));
  }
}
