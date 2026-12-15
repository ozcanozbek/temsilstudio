// Çalışma (proje) modeli, sahne ön ayarları, düzen üretimi ve otomatik kayıt.
import { app } from './app.js';
import { db } from './db.js';
import { uid, deepCopy, debounce, clamp } from './util.js';

export const SOURCE_IDS = ['face', 'book', 'screen', 'file', 'board', 'reader'];

export const ASPECTS = {
  '9:16': { W: 1080, H: 1920 },
  '16:9': { W: 1920, H: 1080 },
  '1:1': { W: 1080, H: 1080 },
  '4:5': { W: 1080, H: 1350 },
};

export const PRESETS = ['face', 'book', 'reader', 'board', 'book_reader', 'book_board', 'screen_draw', 'face_book_board', 'free'];

export function stageSize(aspect) { return ASPECTS[aspect] || ASPECTS['9:16']; }

export function defaultWin(id) {
  return {
    visible: false, x: 0, y: 0, w: 400, h: 400, z: 1,
    fit: id === 'face' ? 'cover' : id === 'reader' ? 'width' : 'contain',
    zoom: 1, panX: 0, panY: 0,
    crop: { l: 0, t: 0, r: 0, b: 0 },
    mirror: id === 'face',
    radius: id === 'face' ? 24 : 16,
    border: { color: '#2dd4bf', width: id === 'face' ? 6 : 0, opacity: 1 },
    opacity: 1,
    locked: false,
  };
}

export function defaultMargins() {
  return { t: 0, b: 0, l: 0, r: 0, unit: 'px', linked: false, color: '#000000' };
}

/** Kenar boşlukları düşüldükten sonraki içerik alanı (sahne koordinatlarında) */
export function contentRect(layout, aspect) {
  const { W, H } = stageSize(aspect);
  const m = layout.margins;
  const conv = (v, ref) => (m.unit === '%' ? (v / 100) * ref : v);
  const l = conv(m.l, W), r = conv(m.r, W), t = conv(m.t, H), b = conv(m.b, H);
  return { x: l, y: t, w: Math.max(50, W - l - r), h: Math.max(50, H - t - b) };
}

/** Ön ayar sahnesi için düzen üretir */
export function buildLayout(preset, aspect, margins) {
  const layout = { windows: {}, margins: margins ? deepCopy(margins) : defaultMargins(), bg: '#05070d', objects: [] };
  for (const id of SOURCE_IDS) layout.windows[id] = defaultWin(id);
  const R = contentRect(layout, aspect);
  const portrait = R.h > R.w * 1.05;
  const W = layout.windows;
  const full = (id) => Object.assign(W[id], { visible: true, x: R.x, y: R.y, w: R.w, h: R.h, radius: 0, border: { ...W[id].border, width: 0 } });
  const half = (id, second) => {
    const gap = 0;
    if (portrait) Object.assign(W[id], { visible: true, x: R.x, w: R.w, h: (R.h - gap) / 2, y: second ? R.y + (R.h + gap) / 2 : R.y });
    else Object.assign(W[id], { visible: true, y: R.y, h: R.h, w: (R.w - gap) / 2, x: second ? R.x + (R.w + gap) / 2 : R.x });
    W[id].radius = 0; W[id].border = { ...W[id].border, width: 0 };
  };
  const pip = (id = 'face') => {
    const s = portrait ? R.w * 0.34 : R.h * 0.34;
    const x = R.x + R.w - s - R.w * 0.04;
    const y = portrait ? R.y + R.h * 0.60 : R.y + R.h - s - R.h * 0.05;
    Object.assign(W[id], { visible: true, x, y, w: s, h: s, radius: s / 2, z: 10, border: { color: '#2dd4bf', width: 6, opacity: 1 } });
  };
  let z = 1;
  const order = (ids) => ids.forEach((id) => { W[id].z = z++; });
  switch (preset) {
    case 'face': full('face'); W.face.radius = 0; break;
    case 'book': full('book'); pip(); break;
    case 'reader': full('reader'); pip(); break;
    case 'board': full('board'); pip(); break;
    case 'book_reader': half('book'); half('reader', true); break;
    case 'book_board': half('book'); half('board', true); break;
    case 'screen_draw':
      full(app.caps?.getDisplayMedia ? 'screen' : 'file'); pip(); break;
    case 'face_book_board': half('book'); half('board', true); pip(); break;
    case 'free':
    default: {
      const s = Math.min(R.w, R.h) * 0.6;
      Object.assign(W.face, { visible: true, x: R.x + (R.w - s) / 2, y: R.y + (R.h - s) / 2, w: s, h: s, radius: 32 });
    }
  }
  order(['board', 'reader', 'file', 'screen', 'book']);
  W.face.z = 20;
  // gizli pencereler açıldığında makul yerde dursun: yüz küçük köşe, diğerleri tam alan
  for (const id of SOURCE_IDS) {
    if (W[id].visible) continue;
    if (id === 'face') pip('face'), (W.face.visible = false);
    else Object.assign(W[id], { x: R.x, y: R.y, w: R.w, h: R.h, radius: 0, border: { ...W[id].border, width: 0 } });
  }
  return layout;
}

/** Var olan düzeni başka ekran oranına orantılı taşır (taşmayı önler) */
export function convertLayout(src, fromAspect, toAspect) {
  const l = deepCopy(src);
  const A = contentRect(src, fromAspect);
  l.objects = []; // çizimler oran bazında ayrı saklanır
  const B = contentRect(l, toAspect);
  const sx = B.w / A.w, sy = B.h / A.h;
  const s = Math.min(sx, sy);
  for (const w of Object.values(l.windows)) {
    const cx = B.x + (w.x + w.w / 2 - A.x) * sx;
    const cy = B.y + (w.y + w.h / 2 - A.y) * sy;
    // tam ekran pencereler tam ekran kalsın
    const isFull = Math.abs(w.w - A.w) < 2 && Math.abs(w.h - A.h) < 2;
    if (isFull) Object.assign(w, { x: B.x, y: B.y, w: B.w, h: B.h });
    else {
      w.w = clamp(w.w * s, 40, B.w); w.h = clamp(w.h * s, 40, B.h);
      w.x = cx - w.w / 2; w.y = cy - w.h / 2;
      if (w.radius > 0) w.radius *= s;
    }
    clampWin(w, B);
  }
  return l;
}

export function clampWin(w, R) {
  w.w = clamp(w.w, Math.max(20, R.w * 0.05), R.w);
  w.h = clamp(w.h, 20, R.h);
  w.x = clamp(w.x, R.x, R.x + R.w - w.w);
  w.y = clamp(w.y, R.y, R.y + R.h - w.h);
}

export function newBoardPage(n = 1) {
  return { id: uid('pg'), name: String(n), bg: { color: '#f8fafc', pattern: 'grid' }, view: { cx: 540, cy: 960, zoom: 1 }, objects: [] };
}

export function newProject(name) {
  const scenes = PRESETS.map((p) => ({ id: uid('sc'), preset: p, name: null, layouts: {} }));
  return {
    id: uid('p'),
    version: 1,
    name: name || 'Yeni çalışma',
    created: Date.now(),
    updated: Date.now(),
    aspect: '9:16',
    sceneId: scenes[1].id,
    scenes,
    boards: { pages: [newBoardPage(1)], current: 0 },
    reader: {
      title: '', text: '', explanation: '', notes: '', side: 'none',
      settings: { fontSize: 44, lineHeight: 1.6, fg: '#e5e7eb', bg: '#0f172a', font: 'serif', markColor: '#facc15', align: 'start' },
      marks: [], objects: [],
    },
    file: { assetId: null, kind: null, name: '', page: 1 },
    annotations: {}, // 'file:<asset>:<page>' -> nesneler
    sourcePrefs: { face: { rotation: 0 }, book: { rotation: 0 }, screen: {} },
  };
}

// ---------------- Sahne yöneticisi ----------------
export class SceneManager {
  constructor() {
    this.autosave = debounce(() => this.saveNow(), 700);
  }
  get p() { return app.project; }
  get scene() { return this.p.scenes.find((s) => s.id === this.p.sceneId) || this.p.scenes[0]; }
  /** Geçerli sahnenin geçerli orandaki düzeni (yoksa üretilir) */
  get layout() { return this.layoutFor(this.scene, this.p.aspect); }
  layoutFor(scene, aspect) {
    if (!scene.layouts[aspect]) {
      // aynı sahnenin başka oran düzeni varsa ön ayardan üret; serbest sahnede dönüştür
      const other = Object.keys(scene.layouts)[0];
      if (other && scene.preset === 'free') scene.layouts[aspect] = convertLayout(scene.layouts[other], other, aspect);
      else scene.layouts[aspect] = buildLayout(scene.preset, aspect, other ? scene.layouts[other].margins : null);
    }
    return scene.layouts[aspect];
  }
  sceneName(s) {
    return s.name || app.t?.('preset.' + s.preset) || s.preset;
  }
  switchTo(id) {
    if (id === this.p.sceneId) return;
    app.draw?.clearSelection();
    this.p.sceneId = id;
    this.layout; // üret
    this.changed('scene');
  }
  setAspect(a) {
    if (!ASPECTS[a] || a === this.p.aspect) return;
    app.draw?.clearSelection();
    this.p.aspect = a;
    this.layout;
    this.changed('aspect');
  }
  addScene(copyCurrent = true) {
    const s = { id: uid('sc'), preset: 'free', name: (app.t?.('scene.new') || 'Sahne') + ' ' + (this.p.scenes.length + 1), layouts: {} };
    if (copyCurrent) s.layouts[this.p.aspect] = deepCopy(this.layout);
    this.p.scenes.push(s);
    this.p.sceneId = s.id;
    this.changed('scene');
    return s;
  }
  duplicateScene() {
    const cur = this.scene;
    const s = deepCopy(cur);
    s.id = uid('sc');
    s.name = this.sceneName(cur) + ' (2)';
    s.preset = 'free';
    this.p.scenes.splice(this.p.scenes.indexOf(cur) + 1, 0, s);
    this.p.sceneId = s.id;
    this.changed('scene');
  }
  deleteScene(id) {
    if (this.p.scenes.length <= 1) return false;
    const i = this.p.scenes.findIndex((s) => s.id === id);
    if (i < 0) return false;
    this.p.scenes.splice(i, 1);
    if (this.p.sceneId === id) this.p.sceneId = this.p.scenes[Math.max(0, i - 1)].id;
    this.changed('scene');
    return true;
  }
  resetScene() {
    const s = this.scene;
    const keepObjects = s.layouts[this.p.aspect]?.objects || [];
    s.layouts[this.p.aspect] = buildLayout(s.preset, this.p.aspect, s.layouts[this.p.aspect]?.margins);
    s.layouts[this.p.aspect].objects = keepObjects;
    this.changed('layout');
  }
  renameScene(name) { this.scene.name = name; this.changed('scene'); }
  /** Bir kaynak herhangi bir sahnede görünür mü? (kamera serbest bırakma kararı) */
  isUsedAnywhere(srcId) {
    return this.p.scenes.some((s) => Object.values(s.layouts).some((l) => l.windows[srcId]?.visible));
  }
  win(id) { return this.layout.windows[id]; }
  changed(what = 'layout') {
    this.p.updated = Date.now();
    app.emit('project', what);
    this.autosave();
  }
  async saveNow() {
    if (!this.p) return;
    try {
      const copy = deepCopy(this.p);
      // geçici işaretler kaydedilmez
      const strip = (arr) => (arr || []).filter((o) => !o.expires);
      for (const s of copy.scenes) for (const l of Object.values(s.layouts)) l.objects = strip(l.objects);
      for (const pg of copy.boards.pages) pg.objects = strip(pg.objects);
      copy.reader.objects = strip(copy.reader.objects);
      for (const k of Object.keys(copy.annotations)) copy.annotations[k] = strip(copy.annotations[k]);
      await db.put('projects', copy);
      app.emit('saved');
    } catch (e) {
      console.error('Kaydetme hatası', e);
      app.ui?.toast(app.t('err.save') + ': ' + e.message, 'error');
    }
  }
}

/** Eski/eksik proje verisini tamamlar */
export function normalizeProject(p) {
  const base = newProject(p.name);
  for (const k of Object.keys(base)) if (p[k] === undefined) p[k] = base[k];
  p.reader = { ...base.reader, ...p.reader, settings: { ...base.reader.settings, ...(p.reader?.settings || {}) } };
  p.reader.objects ||= []; p.reader.marks ||= [];
  if (!p.boards?.pages?.length) p.boards = base.boards;
  for (const s of p.scenes) {
    s.layouts ||= {};
    for (const l of Object.values(s.layouts)) {
      l.objects ||= [];
      l.margins = { ...defaultMargins(), ...(l.margins || {}) };
      for (const id of SOURCE_IDS) l.windows[id] = { ...defaultWin(id), ...(l.windows[id] || {}) };
    }
  }
  if (!p.scenes.find((s) => s.id === p.sceneId)) p.sceneId = p.scenes[0].id;
  return p;
}
