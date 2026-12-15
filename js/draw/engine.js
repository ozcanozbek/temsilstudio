// Çizim motoru: araçlar, katmanlar, seçim/dönüştürme, geri al–ileri al, geçici işaretler, lazer.
import { app } from '../app.js';
import { M, uid, deepCopy, clamp } from '../util.js';
import {
  PTS_TYPES, BOX_TYPES, fromWorldPts, simplify, hitTest, aabb, unionBox, corners, localBounds, objMatrix, textMetrics,
} from './objects.js';

export const DRAW_TOOLS = new Set(['pen', 'highlighter', 'line', 'arrow', 'darrow', 'curvearrow', 'rect', 'rrect', 'circle', 'ellipse', 'diamond', 'underline', 'connector', 'text']);
const HISTORY_MAX = 120;

export class DrawEngine {
  constructor() {
    this.undoStack = [];
    this.redoStack = [];
    this.mem = new Map(); // dondurulmuş kare işaretleri (kalıcı değil)
    this.live = null; // { key, obj } — çizilmekte olan nesne (kayda girer)
    this.sel = null; // { key, ids:Set }
    this.drag = null;
    this.marquee = null;
    this.lasers = [];
    this.tempKeys = new Set();
    setInterval(() => this.sweep(), 200);
  }

  // ---------------- Katman deposu ----------------
  stageKey() { return `stage:${app.project.sceneId}:${app.project.aspect}`; }
  objects(key) {
    const p = app.project;
    if (key.startsWith('stage:')) {
      const [, sid, asp] = key.split(':');
      const sc = p.scenes.find((s) => s.id === sid);
      return sc ? app.scenes.layoutFor(sc, asp).objects : [];
    }
    if (key.startsWith('board:')) return p.boards.pages.find((g) => g.id === key.slice(6))?.objects || [];
    if (key === 'reader') return p.reader.objects;
    if (key.startsWith('file:')) return (p.annotations[key] ||= []);
    if (key.startsWith('freeze:')) { if (!this.mem.has(key)) this.mem.set(key, []); return this.mem.get(key); }
    return [];
  }
  setObjects(key, arr) {
    const p = app.project;
    if (key.startsWith('stage:')) {
      const [, sid, asp] = key.split(':');
      const sc = p.scenes.find((s) => s.id === sid);
      if (sc) app.scenes.layoutFor(sc, asp).objects = arr;
    } else if (key.startsWith('board:')) {
      const pg = p.boards.pages.find((g) => g.id === key.slice(6));
      if (pg) pg.objects = arr;
    } else if (key === 'reader') p.reader.objects = arr;
    else if (key.startsWith('file:')) p.annotations[key] = arr;
    else if (key.startsWith('freeze:')) this.mem.set(key, arr);
    if (arr.some((o) => o.expires)) this.tempKeys.add(key);
  }
  dropLayer(key) { this.mem.delete(key); if (this.sel?.key === key) this.clearSelection(); }

  changed(key) {
    if (!key.startsWith('freeze:')) app.scenes.changed('draw');
    app.emit('draw');
  }

  // ---------------- Geçmiş ----------------
  snapshot(key) { return JSON.stringify(this.objects(key).filter((o) => !o.expires)); }
  commit(key, before) {
    const after = this.snapshot(key);
    if (after === before) return;
    this.undoStack.push({ key, before, after });
    if (this.undoStack.length > HISTORY_MAX) this.undoStack.shift();
    this.redoStack.length = 0;
    this.changed(key);
  }
  _restore(key, json) {
    const now = Date.now();
    const temps = this.objects(key).filter((o) => o.expires && o.expires > now);
    this.setObjects(key, JSON.parse(json).concat(temps));
  }
  undo() {
    const e = this.undoStack.pop();
    if (!e) return;
    this.clearSelection();
    this._restore(e.key, e.before);
    this.redoStack.push(e);
    this.changed(e.key);
  }
  redo() {
    const e = this.redoStack.pop();
    if (!e) return;
    this.clearSelection();
    this._restore(e.key, e.after);
    this.undoStack.push(e);
    this.changed(e.key);
  }

  // ---------------- Yardımcılar ----------------
  tool() { return app.settings.tool; }
  style(tool = this.tool()) { return deepCopy(app.settings.styles[tool] || app.settings.styles.pen); }
  layer(P) { return app.comp.layerAt(P); }
  toLayer(layer, P) { return M.apply(M.inv(layer.m), P[0], P[1]); }
  tolFor(layer, tolStage) { return tolStage / M.scaleOf(layer.m); }

  sweep() {
    if (!this.tempKeys.size) return;
    const now = Date.now();
    for (const key of Array.from(this.tempKeys)) {
      const arr = this.objects(key);
      const keep = arr.filter((o) => !o.expires || o.expires > now);
      if (keep.length !== arr.length) {
        this.setObjects(key, keep);
        if (this.sel?.key === key) for (const o of arr) if (!keep.includes(o)) this.sel.ids.delete(o.id);
      }
      if (!keep.some((o) => o.expires)) this.tempKeys.delete(key);
    }
  }

  // ---------------- İşaretçi olayları (sahne koordinatları) ----------------
  down(P, info) {
    const tool = this.tool();
    this.downInfo = info;
    if (tool === 'laser') {
      this.laser = { pts: [[P[0], P[1], performance.now()]], color: app.settings.styles.laser?.color || '#ff2d55' };
      this.lasers.push(this.laser);
      return;
    }
    if (tool === 'select') return this._selectDown(P, info);
    if (tool === 'eraser') {
      this.erase = { before: new Map() };
      this._eraseAt(P, info);
      return;
    }
    if (!DRAW_TOOLS.has(tool)) return;
    const layer = this.layer(P);
    const q = this.toLayer(layer, P);
    if (tool === 'text') { this._createText(layer, q); return; }
    const st = this.style(tool);
    // ekranda tutarlı kalınlık: içerik katmanı yakınlaştırılmışsa katman birimine çevir
    const k = M.scaleOf(layer.m);
    st.width = st.width / k;
    let obj;
    if (tool === 'pen' || tool === 'highlighter' || tool === 'curvearrow') obj = { type: tool, raw: [q], style: st };
    else if (PTS_TYPES.has(tool) || tool === 'connector') obj = { type: tool === 'connector' ? 'arrow' : tool, raw: [q, q], style: st };
    else if (BOX_TYPES.has(tool)) obj = { type: tool, start: q, end: q, style: st };
    if (tool === 'connector') {
      const hit = this._hitObj(layer.key, q, this.tolFor(layer, info.tol));
      obj.from = hit && hit.type !== 'connector' ? hit.id : null;
    }
    this.live = { key: layer.key, layer, obj: this._materialize(obj), proto: obj };
  }

  move(P, info) {
    const tool = this.tool();
    if (this.laser) { this.laser.pts.push([P[0], P[1], performance.now()]); return; }
    if (this.erase) { this._eraseAt(P, info); return; }
    if (this.drag || this.marquee) return this._selectMove(P, info);
    if (!this.live) return;
    const pr = this.live.proto;
    const q = this.toLayer(this.live.layer, P);
    if (pr.raw && (pr.type === 'pen' || pr.type === 'highlighter' || pr.type === 'curvearrow')) {
      const last = pr.raw[pr.raw.length - 1];
      const minD = 1.2 / M.scaleOf(this.live.layer.m);
      if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= minD) pr.raw.push(q);
    } else if (pr.raw) {
      pr.raw[1] = q;
      if (pr.type === 'underline') pr.raw[1] = [q[0], pr.raw[0][1]];
      if (info.shift && pr.type !== 'underline') {
        // 45° adımlarına kilitle
        const a = pr.raw[0], dx = q[0] - a[0], dy = q[1] - a[1];
        const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), L = Math.hypot(dx, dy);
        pr.raw[1] = [a[0] + Math.cos(ang) * L, a[1] + Math.sin(ang) * L];
      }
    } else if (pr.start) {
      pr.end = q;
      if (pr.type === 'circle' || info.shift) {
        const dx = q[0] - pr.start[0], dy = q[1] - pr.start[1], s = Math.max(Math.abs(dx), Math.abs(dy));
        pr.end = [pr.start[0] + Math.sign(dx || 1) * s, pr.start[1] + Math.sign(dy || 1) * s];
      }
    }
    this.live.obj = this._materialize(pr);
  }

  up(P, info) {
    if (this.laser) { this.laser.done = true; this.laser = null; return; }
    if (this.erase) {
      for (const [key, before] of this.erase.before) this.commit(key, before);
      this.erase = null;
      return;
    }
    if (this.drag || this.marquee) return this._selectUp(P, info);
    if (!this.live) return;
    const { key, layer, proto } = this.live;
    let obj = this._materialize(proto, true);
    this.live = null;
    if (!obj) return;
    if (proto.type === 'arrow' && this.tool() === 'connector') {
      const q = this.toLayer(layer, P);
      const hit = this._hitObj(key, q, this.tolFor(layer, info.tol));
      if (proto.from && hit && hit.id !== proto.from && hit.type !== 'connector') {
        obj = { type: 'connector', from: proto.from, to: hit.id, style: proto.style, x: 0, y: 0 };
      }
    }
    // çok küçük şekilleri at (yanlış dokunuş)
    const b = obj.type === 'connector' ? { x0: 0, y0: 0, x1: 99, y1: 99 } : aabb(obj, []);
    const sz = Math.max(b.x1 - b.x0, b.y1 - b.y0) * M.scaleOf(layer.m);
    if (sz < 4 && obj.type !== 'pen' && obj.type !== 'highlighter') return;
    this.add(key, obj);
  }

  cancel() {
    this.live = null;
    if (this.laser) { this.laser.done = true; this.laser = null; }
    if (this.erase) { for (const [key, before] of this.erase.before) this.commit(key, before); this.erase = null; }
    this.drag = null; this.marquee = null;
  }

  /** Yeni nesne ekler (geçici kip açıksa süreli) */
  add(key, obj, { temp = app.settings.temp.on, select = false } = {}) {
    obj.id ||= uid('o');
    const before = this.snapshot(key);
    if (temp) { obj.expires = Date.now() + app.settings.temp.secs * 1000; this.tempKeys.add(key); }
    this.objects(key).push(obj);
    if (temp) { this.changed(key); return obj; }
    this.commit(key, before);
    if (select) this.sel = { key, ids: new Set([obj.id]) };
    return obj;
  }

  insertMany(key, objs) {
    const before = this.snapshot(key);
    const arr = this.objects(key);
    for (const o of objs) { o.id ||= uid('o'); arr.push(o); }
    this.commit(key, before);
    this.sel = { key, ids: new Set(objs.map((o) => o.id)) };
    app.emit('selection');
  }

  _materialize(pr, final = false) {
    if (pr.raw) {
      let pts = pr.raw;
      if (final && pts.length > 2 && (pr.type === 'pen' || pr.type === 'highlighter' || pr.type === 'curvearrow')) {
        pts = simplify(pts, 0.6 / M.scaleOf(this.live?.layer?.m || [1, 0, 0, 1, 0, 0]));
      }
      if (!final && pts.length === 0) return null;
      return fromWorldPts(pr.type, pts, pr.style);
    }
    if (pr.start) {
      const [x0, y0] = pr.start, [x1, y1] = pr.end;
      return { type: pr.type, x: (x0 + x1) / 2, y: (y0 + y1) / 2, rot: 0, sx: 1, sy: 1, w: Math.abs(x1 - x0), h: Math.abs(y1 - y0), style: pr.style };
    }
    return null;
  }

  async _createText(layer, q, existing) {
    const val = await app.ui.prompt({ title: app.t('tool.text'), value: existing?.text || '', multiline: true });
    if (val === null || !val.trim()) return;
    const st = this.style('text');
    // ekranda okunur boyut: katman ölçeğine göre yazı boyutu
    const k = M.scaleOf(layer.m);
    const obj = { type: 'text', text: val, x: q[0], y: q[1], rot: 0, sx: 1, sy: 1, style: { ...st, fontSize: st.fontSize / k } };
    const m = textMetrics(obj);
    obj.x += m.w / 2; // dokunulan nokta metnin sol kenarı olsun
    this.add(layer.key, obj, { select: true });
    app.emit('selection');
  }

  async editText(o, key) {
    const isLabel = o.type !== 'text';
    const val = await app.ui.prompt({ title: app.t(isLabel ? 'draw.editLabel' : 'draw.editText'), value: (isLabel ? o.label : o.text) || '', multiline: true });
    if (val === null) return;
    const before = this.snapshot(key);
    if (isLabel) o.label = val; else o.text = val;
    this.commit(key, before);
  }

  // ---------------- Silgi ----------------
  _eraseAt(P, info) {
    const layers = this._layersAt(P);
    for (const layer of layers) {
      const q = this.toLayer(layer, P);
      const arr = this.objects(layer.key);
      const tol = this.tolFor(layer, info.tol * 1.4);
      const hits = arr.filter((o) => !o.locked && hitTest(o, q, tol, arr));
      if (!hits.length) continue;
      if (!this.erase.before.has(layer.key)) this.erase.before.set(layer.key, this.snapshot(layer.key));
      const ids = new Set(hits.map((o) => o.id));
      // bağlı bağlantı çizgilerini de sil
      const keep = arr.filter((o) => !ids.has(o.id) && !(o.type === 'connector' && (ids.has(o.from) || ids.has(o.to))));
      this.setObjects(layer.key, keep);
      this.clearSelection();
      app.emit('draw');
      return;
    }
  }

  /** Sahne katmanı + (varsa) noktadaki pencerenin içerik katmanı */
  _layersAt(P) {
    const st = app.comp.layerByKey(this.stageKey());
    const under = app.comp.layerAt(P, true);
    return under && under.key !== st.key ? [st, under] : [st];
  }

  _hitObj(key, q, tol) {
    const arr = this.objects(key);
    for (let i = arr.length - 1; i >= 0; i--) if (!arr[i].locked && hitTest(arr[i], q, tol, arr)) return arr[i];
    return null;
  }

  // ---------------- Seçim ----------------
  clearSelection() { if (this.sel) { this.sel = null; app.emit('selection'); } }
  selected() {
    if (!this.sel) return [];
    const arr = this.objects(this.sel.key);
    return arr.filter((o) => this.sel.ids.has(o.id));
  }
  selectionLayer() { return this.sel ? app.comp.layerByKey(this.sel.key) : null; }

  /** Seçim çerçevesi (katman koordinatlarında köşeler) */
  selectionFrame() {
    const objs = this.selected();
    if (!objs.length) return null;
    const all = this.objects(this.sel.key);
    if (objs.length === 1 && objs[0].type !== 'connector') {
      const o = objs[0];
      return { single: o, pts: corners(o), rot: o.rot || 0 };
    }
    const b = unionBox(objs.map((o) => aabb(o, all)));
    if (!b) return null;
    return { pts: [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]], rot: 0, box: b };
  }

  /** Tutamaçlar sahne koordinatlarında */
  handles(tolStage) {
    const fr = this.selectionFrame();
    const layer = this.selectionLayer();
    if (!fr || !layer) return null;
    const S = fr.pts.map(([x, y]) => M.apply(layer.m, x, y));
    const top = [(S[0][0] + S[1][0]) / 2, (S[0][1] + S[1][1]) / 2];
    const bot = [(S[2][0] + S[3][0]) / 2, (S[2][1] + S[3][1]) / 2];
    const len = Math.hypot(top[0] - bot[0], top[1] - bot[1]) || 1;
    const nx = (top[0] - bot[0]) / len, ny = (top[1] - bot[1]) / len;
    const rotH = [top[0] + nx * tolStage * 3, top[1] + ny * tolStage * 3];
    const locked = this.selected().some((o) => o.locked);
    return { corners: S, rot: rotH, top, locked, single: fr.single };
  }

  _selectDown(P, info) {
    const hs = this.handles(info.tol);
    if (hs && !hs.locked) {
      const near = (a) => Math.hypot(a[0] - P[0], a[1] - P[1]) <= info.tol * 1.6;
      if (near(hs.rot)) return this._beginDrag('rotate', P);
      const ci = hs.corners.findIndex(near);
      if (ci >= 0) return this._beginDrag('scale', P, ci);
    }
    // nesne isabeti: önce sahne katmanı, sonra alttaki içerik katmanı
    for (const layer of this._layersAt(P)) {
      const q = this.toLayer(layer, P);
      const arr = this.objects(layer.key);
      const tol = this.tolFor(layer, info.tol);
      let hit = null;
      for (let i = arr.length - 1; i >= 0; i--) if (hitTest(arr[i], q, tol, arr)) { hit = arr[i]; break; }
      if (!hit) continue;
      const already = this.sel?.key === layer.key && this.sel.ids.has(hit.id);
      if (info.dbl && (hit.type === 'text' || hit.label !== undefined)) { this.editText(hit, layer.key); return; }
      if (!already || info.shift) {
        const group = hit.group ? arr.filter((o) => o.group === hit.group).map((o) => o.id) : [hit.id];
        if (info.shift && this.sel?.key === layer.key) group.forEach((id) => this.sel.ids.add(id));
        else this.sel = { key: layer.key, ids: new Set(group) };
      }
      // zaten seçili grubun bir öğesine (sürüklemeden) dokunulursa yalnızca o öğeye in
      this.narrow = already && !info.shift && hit.group && this.sel.ids.size > 1 ? { key: layer.key, id: hit.id } : null;
      app.emit('selection');
      if (!hit.locked) this._beginDrag('move', P);
      else if (this.narrow) { this.sel = { key: layer.key, ids: new Set([hit.id]) }; this.narrow = null; app.emit('selection'); }
      return;
    }
    // boş alan: çerçeveyle seç
    const layer = this.layer(P);
    this.clearSelection();
    this.marquee = { key: layer.key, layer, a: P, b: P };
  }

  _beginDrag(mode, P, corner) {
    const layer = this.selectionLayer();
    const objs = this.selected();
    if (!layer || !objs.length) return;
    this.drag = {
      mode, corner, layer, key: this.sel.key, startP: P,
      startQ: this.toLayer(layer, P),
      before: this.snapshot(this.sel.key),
      orig: objs.map((o) => deepCopy(o)),
      frame: this.selectionFrame(),
      moved: false,
    };
  }

  _selectMove(P, info) {
    if (this.marquee) { this.marquee.b = P; return; }
    const d = this.drag;
    if (!d) return;
    const q = this.toLayer(d.layer, P);
    const objs = this.selected();
    const byId = new Map(d.orig.map((o) => [o.id, o]));
    d.moved = true;
    if (d.mode === 'move') {
      const dx = q[0] - d.startQ[0], dy = q[1] - d.startQ[1];
      for (const o of objs) { const o0 = byId.get(o.id); o.x = o0.x + dx; o.y = o0.y + dy; }
    } else if (d.mode === 'rotate') {
      const fr = d.frame;
      const c = fr.single ? [fr.single.x, fr.single.y] : [(fr.box.x0 + fr.box.x1) / 2, (fr.box.y0 + fr.box.y1) / 2];
      let a = Math.atan2(q[1] - c[1], q[0] - c[0]) - Math.atan2(d.startQ[1] - c[1], d.startQ[0] - c[0]);
      const snap = Math.PI / 12;
      const total = (fr.single?.rot || 0) + a;
      if (Math.abs(total - Math.round(total / snap) * snap) < 0.05) a = Math.round(total / snap) * snap - (fr.single?.rot || 0);
      const R = M.rotate(a);
      for (const o of objs) {
        const o0 = byId.get(o.id);
        if (o.type === 'connector') continue;
        const [rx, ry] = M.apply(R, o0.x - c[0], o0.y - c[1]);
        o.x = c[0] + rx; o.y = c[1] + ry; o.rot = (o0.rot || 0) + a;
      }
    } else if (d.mode === 'scale') {
      const fr = d.frame;
      const ai = (d.corner + 2) % 4;
      if (fr.single) {
        const o0 = byId.get(fr.single.id), o = objs[0];
        const lb = localBounds(o0);
        const LC = [[lb.x0, lb.y0], [lb.x1, lb.y0], [lb.x1, lb.y1], [lb.x0, lb.y1]];
        const aL = LC[ai], hL = LC[d.corner];
        const sx0 = o0.sx ?? 1, sy0 = o0.sy ?? 1;
        const Rinv = M.rotate(-(o0.rot || 0));
        const [ux, uy] = M.apply(Rinv, q[0] - o0.x, q[1] - o0.y);
        const ax = aL[0] * sx0, ay = aL[1] * sy0, hx = hL[0] * sx0, hy = hL[1] * sy0;
        let fx = (ux - ax) / ((hx - ax) || 1e-6), fy = (uy - ay) / ((hy - ay) || 1e-6);
        const uniform = o0.type === 'text' || o0.type === 'image' || o0.type === 'circle' || info.shift;
        if (uniform) {
          const vx = hx - ax, vy = hy - ay;
          const f = ((ux - ax) * vx + (uy - ay) * vy) / ((vx * vx + vy * vy) || 1e-6);
          fx = fy = f;
        }
        fx = clamp(fx, 0.03, 50); fy = clamp(fy, 0.03, 50);
        o.sx = sx0 * fx; o.sy = sy0 * fy;
        // çapa noktası sabit kalsın
        const A0 = M.apply(objMatrix(o0), aL[0], aL[1]);
        const RS = M.mul(M.rotate(o0.rot || 0), M.scale(o.sx, o.sy));
        const [rx, ry] = M.apply(RS, aL[0], aL[1]);
        o.x = A0[0] - rx; o.y = A0[1] - ry;
      } else {
        const A = fr.pts[ai], H = fr.pts[d.corner];
        const vx = H[0] - A[0], vy = H[1] - A[1];
        let f = ((q[0] - A[0]) * vx + (q[1] - A[1]) * vy) / ((vx * vx + vy * vy) || 1e-6);
        f = clamp(f, 0.05, 50);
        for (const o of objs) {
          const o0 = byId.get(o.id);
          if (o.type === 'connector') continue;
          o.x = A[0] + (o0.x - A[0]) * f; o.y = A[1] + (o0.y - A[1]) * f;
          o.sx = (o0.sx ?? 1) * f; o.sy = (o0.sy ?? 1) * f;
        }
      }
    }
    app.emit('draw-live');
  }

  _selectUp(P, info) {
    if (this.marquee) {
      const { layer, a, b } = this.marquee;
      this.marquee = null;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < info.tol) return;
      const inv = M.inv(layer.m);
      const qa = M.apply(inv, a[0], a[1]), qb = M.apply(inv, b[0], b[1]);
      const box = { x0: Math.min(qa[0], qb[0]), y0: Math.min(qa[1], qb[1]), x1: Math.max(qa[0], qb[0]), y1: Math.max(qa[1], qb[1]) };
      const arr = this.objects(layer.key);
      const ids = arr.filter((o) => { const bb = aabb(o, arr); return bb && bb.x0 >= box.x0 && bb.x1 <= box.x1 && bb.y0 >= box.y0 && bb.y1 <= box.y1; }).map((o) => o.id);
      // grup bütünlüğü
      const groups = new Set(arr.filter((o) => ids.includes(o.id) && o.group).map((o) => o.group));
      arr.forEach((o) => { if (o.group && groups.has(o.group) && !ids.includes(o.id)) ids.push(o.id); });
      if (ids.length) { this.sel = { key: layer.key, ids: new Set(ids) }; app.emit('selection'); }
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (d?.moved) this.commit(d.key, d.before);
    else if (this.narrow) { this.sel = { key: this.narrow.key, ids: new Set([this.narrow.id]) }; app.emit('selection'); }
    this.narrow = null;
  }

  // ---------------- Seçim komutları ----------------
  _mutate(fn) {
    if (!this.sel) return;
    const key = this.sel.key;
    const before = this.snapshot(key);
    fn(this.objects(key), key);
    this.commit(key, before);
    app.emit('selection');
  }
  deleteSelected() {
    this._mutate((arr, key) => {
      const ids = this.sel.ids;
      this.setObjects(key, arr.filter((o) => !ids.has(o.id) && !(o.type === 'connector' && (ids.has(o.from) || ids.has(o.to)))));
    });
    this.sel = null;
    app.emit('selection');
  }
  duplicateSelected() {
    if (!this.sel) return;
    const key = this.sel.key;
    const layer = this.selectionLayer();
    const off = 30 / M.scaleOf(layer.m);
    const map = new Map();
    const copies = this.selected().map((o) => { const c = deepCopy(o); c.id = uid('o'); map.set(o.id, c.id); c.x += off; c.y += off; return c; });
    const gid = uid('g');
    for (const c of copies) {
      if (c.type === 'connector') { c.from = map.get(c.from) || c.from; c.to = map.get(c.to) || c.to; }
      if (c.group) c.group = gid;
      delete c.expires;
    }
    this.insertMany(key, copies);
  }
  groupSelected() {
    const gid = uid('g');
    this._mutate((arr) => arr.forEach((o) => { if (this.sel.ids.has(o.id)) o.group = gid; }));
  }
  ungroupSelected() { this._mutate((arr) => arr.forEach((o) => { if (this.sel.ids.has(o.id)) delete o.group; })); }
  lockSelected(on) { this._mutate((arr) => arr.forEach((o) => { if (this.sel.ids.has(o.id)) o.locked = on; })); }
  orderSelected(front) {
    this._mutate((arr, key) => {
      const sel = arr.filter((o) => this.sel.ids.has(o.id)), rest = arr.filter((o) => !this.sel.ids.has(o.id));
      this.setObjects(key, front ? rest.concat(sel) : sel.concat(rest));
    });
  }
  applyStyle(patch) {
    const tool = this.tool();
    if (app.settings.styles[tool]) {
      Object.assign(app.settings.styles[tool], patch);
      app.saveSettings();
    }
    if (this.sel) {
      this._mutate((arr) => arr.forEach((o) => {
        if (!this.sel.ids.has(o.id)) return;
        const p = { ...patch };
        if (p.fontSize && o.style.fontSize) {
          // yazı boyutu ekran ölçeğinde verilir
          const layer = this.selectionLayer();
          p.fontSize = p.fontSize / M.scaleOf(layer.m) / (o.sy ?? 1);
        }
        if (p.color && o.w && o.style.fill) {
          // kutu: çerçeve rengiyle birlikte içi de (saydamlığı koruyarak) boyanır
          const f = o.style.fill;
          p.fill = f.length === 9 ? p.color + f.slice(7) : p.color;
        }
        Object.assign(o.style, p);
      }));
    }
  }
  /** Seçili tek metin/etiketli nesneyi düzenle */
  editSelected() {
    const objs = this.selected();
    const o = objs.find((x) => x.type === 'text' || BOX_TYPES.has(x.type));
    if (o) this.editText(o, this.sel.key);
  }

  clearLayers(keys) {
    for (const key of keys) {
      const before = this.snapshot(key);
      this.setObjects(key, []);
      this.commit(key, before);
    }
    this.clearSelection();
    app.emit('draw');
  }
}
