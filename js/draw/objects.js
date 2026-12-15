// Çizim nesneleri: geometri, çizim, sınır kutusu ve isabet testi.
// Her nesne yerel geometri + dönüşüm (x, y, rot, sx, sy) taşır; böylece taşıma/döndürme/ölçekleme kayıpsızdır.
import { M, setT, roundRectPath, distToSeg, detectDir } from '../util.js';

export const PTS_TYPES = new Set(['pen', 'highlighter', 'line', 'arrow', 'darrow', 'curvearrow', 'underline']);
export const BOX_TYPES = new Set(['rect', 'rrect', 'circle', 'ellipse', 'diamond']);

export const FONTS = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", "Geeza Pro", sans-serif',
  serif: 'Georgia, "Times New Roman", "Noto Serif", "Noto Naskh Arabic", "Geeza Pro", serif',
  naskh: '"Noto Naskh Arabic", "Amiri", "Scheherazade New", "Traditional Arabic", "Geeza Pro", serif',
  hand: '"Bradley Hand", "Segoe Print", "Comic Sans MS", "Chalkboard SE", cursive',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
};
export const fontCss = (size, key, weight = '') => `${weight} ${Math.max(1, size)}px ${FONTS[key] || FONTS.sans}`.trim();

const measureCtx = document.createElement('canvas').getContext('2d');

export function objMatrix(o) {
  let m = M.translate(o.x || 0, o.y || 0);
  if (o.rot) m = M.mul(m, M.rotate(o.rot));
  if ((o.sx ?? 1) !== 1 || (o.sy ?? 1) !== 1) m = M.mul(m, M.scale(o.sx ?? 1, o.sy ?? 1));
  return m;
}

export function textMetrics(o) {
  const st = o.style;
  const lines = String(o.text || '').split('\n');
  measureCtx.font = fontCss(st.fontSize, st.font);
  let w = 0;
  for (const l of lines) w = Math.max(w, measureCtx.measureText(l).width);
  const lh = st.fontSize * 1.25;
  return { lines, w: Math.max(w, st.fontSize * 0.5), h: Math.max(lh * lines.length, lh), lh };
}

/** Yerel (dönüşüm öncesi) sınırlar */
export function localBounds(o) {
  if (PTS_TYPES.has(o.type)) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of o.pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const p = (o.style.width || 2) / 2;
    return { x0: x0 - p, y0: y0 - p, x1: x1 + p, y1: y1 + p };
  }
  if (BOX_TYPES.has(o.type) || o.type === 'image') return { x0: -o.w / 2, y0: -o.h / 2, x1: o.w / 2, y1: o.h / 2 };
  if (o.type === 'text') {
    const m = textMetrics(o);
    return { x0: -m.w / 2 - 6, y0: -m.h / 2 - 4, x1: m.w / 2 + 6, y1: m.h / 2 + 4 };
  }
  return { x0: 0, y0: 0, x1: 0, y1: 0 };
}

/** Katman koordinatlarında (dönmüş) köşe noktaları */
export function corners(o) {
  const b = localBounds(o), m = objMatrix(o);
  return [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => M.apply(m, x, y));
}

export function aabb(o, objs) {
  if (o.type === 'connector') {
    const e = connectorEnds(o, objs);
    if (!e) return null;
    return { x0: Math.min(e[0], e[2]), y0: Math.min(e[1], e[3]), x1: Math.max(e[0], e[2]), y1: Math.max(e[1], e[3]) };
  }
  const c = corners(o);
  const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function unionBox(boxes) {
  const b = boxes.filter(Boolean);
  if (!b.length) return null;
  return { x0: Math.min(...b.map((q) => q.x0)), y0: Math.min(...b.map((q) => q.y0)), x1: Math.max(...b.map((q) => q.x1)), y1: Math.max(...b.map((q) => q.y1)) };
}

function worldPts(o) {
  const m = objMatrix(o);
  return o.pts.map(([x, y]) => M.apply(m, x, y));
}

/** Bağlantı çizgisi uçları: iki nesnenin merkezleri arası, kutu kenarlarında kırpılmış */
export function connectorEnds(o, objs) {
  const A = objs.find((q) => q.id === o.from), B = objs.find((q) => q.id === o.to);
  if (!A || !B) return null;
  const ba = aabb(A, objs), bb = aabb(B, objs);
  const ca = [(ba.x0 + ba.x1) / 2, (ba.y0 + ba.y1) / 2], cb = [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2];
  const clip = (c, box, toward) => {
    const dx = toward[0] - c[0], dy = toward[1] - c[1];
    const hw = (box.x1 - box.x0) / 2 + 6, hh = (box.y1 - box.y0) / 2 + 6;
    const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity, 1);
    return [c[0] + dx * t, c[1] + dy * t];
  };
  const p = clip(ca, ba, cb), q = clip(cb, bb, ca);
  return [p[0], p[1], q[0], q[1]];
}

// ------------------- Çizim -------------------
function applyStroke(ctx, st, scale = 1) {
  ctx.strokeStyle = st.color;
  ctx.lineWidth = st.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const w = st.width;
  if (st.dash === 'dash') ctx.setLineDash([w * 3, w * 2]);
  else if (st.dash === 'dot') ctx.setLineDash([0.01, w * 2]);
  else ctx.setLineDash([]);
}

function smoothPath(ctx, pts) {
  ctx.beginPath();
  if (pts.length === 1) { ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[0][0] + 0.01, pts[0][1]); return; }
  ctx.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 2) { ctx.lineTo(pts[1][0], pts[1][1]); return; }
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const l = pts[pts.length - 1];
  ctx.lineTo(l[0], l[1]);
}

function arrowHead(ctx, tip, from, w, color) {
  const ang = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const L = Math.max(14, w * 3.6), A = 0.45;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(tip[0], tip[1]);
  ctx.lineTo(tip[0] - L * Math.cos(ang - A), tip[1] - L * Math.sin(ang - A));
  ctx.lineTo(tip[0] - L * Math.cos(ang + A), tip[1] - L * Math.sin(ang + A));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/** Eğri ok için uç yönü: son noktalardan yeterince uzak bir nokta */
function tailRef(pts, minDist) {
  const tip = pts[pts.length - 1];
  for (let i = pts.length - 2; i >= 0; i--) if (Math.hypot(pts[i][0] - tip[0], pts[i][1] - tip[1]) >= minDist) return pts[i];
  return pts[0];
}

function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    const words = para.split(/\s+/);
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}

const imgCache = new Map();
export function setImageSource(assetId, img) { imgCache.set(assetId, img); }
export function getImageSource(assetId) { return imgCache.get(assetId); }

/**
 * Nesneyi çizer. LM = çıktı ∘ katman matrisi (katman koordinatlarından tuval piksellerine).
 * Çizgi kalınlıkları katman biriminde: içerik yakınlaşınca birlikte büyür.
 */
export function drawObject(ctx, o, LM, objs, now = 0) {
  const st = o.style || {};
  let alpha = st.opacity ?? 1;
  if (o.expires) {
    const left = o.expires - now;
    if (left < 600) alpha *= Math.max(0, left / 600);
  }
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  setT(ctx, LM);
  const t = o.type;
  if (PTS_TYPES.has(t)) {
    const pts = worldPts(o);
    applyStroke(ctx, st);
    if (t === 'highlighter') { ctx.lineCap = 'butt'; ctx.lineJoin = 'round'; }
    if (t === 'pen' || t === 'highlighter' || t === 'curvearrow') {
      smoothPath(ctx, pts);
      ctx.stroke();
      if (t === 'curvearrow' && pts.length > 1) arrowHead(ctx, pts[pts.length - 1], tailRef(pts, st.width * 4), st.width, st.color);
    } else {
      const [a, b] = [pts[0], pts[pts.length - 1]];
      const L = Math.max(14, st.width * 3.6) * 0.8;
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      // ok uçlarında çizgiyi kısalt (sivri uç kalın görünmesin)
      const a2 = t === 'darrow' ? [a[0] + Math.cos(ang) * L, a[1] + Math.sin(ang) * L] : a;
      const b2 = t === 'arrow' || t === 'darrow' ? [b[0] - Math.cos(ang) * L, b[1] - Math.sin(ang) * L] : b;
      ctx.beginPath(); ctx.moveTo(a2[0], a2[1]); ctx.lineTo(b2[0], b2[1]); ctx.stroke();
      if (t === 'arrow' || t === 'darrow') arrowHead(ctx, b, a, st.width, st.color);
      if (t === 'darrow') arrowHead(ctx, a, b, st.width, st.color);
    }
  } else if (BOX_TYPES.has(t)) {
    const OM = M.mul(LM, objMatrix(o));
    setT(ctx, OM);
    const w = o.w, hh = o.h;
    if (t === 'rect') { ctx.beginPath(); ctx.rect(-w / 2, -hh / 2, w, hh); }
    else if (t === 'rrect') roundRectPath(ctx, -w / 2, -hh / 2, w, hh, Math.min(Math.abs(w), Math.abs(hh)) * 0.18);
    else if (t === 'circle' || t === 'ellipse') { ctx.beginPath(); ctx.ellipse(0, 0, Math.abs(w / 2), Math.abs(hh / 2), 0, 0, Math.PI * 2); }
    else if (t === 'diamond') { ctx.beginPath(); ctx.moveTo(0, -hh / 2); ctx.lineTo(w / 2, 0); ctx.lineTo(0, hh / 2); ctx.lineTo(-w / 2, 0); ctx.closePath(); }
    setT(ctx, LM); // kalınlık ölçeklenmesin
    if (st.fill) { ctx.fillStyle = st.fill; ctx.fill(); }
    if (st.width > 0) { applyStroke(ctx, st); ctx.stroke(); }
    if (o.label) {
      setT(ctx, OM);
      const fs = st.fontSize || 40;
      ctx.font = fontCss(fs, st.font || 'sans', '600');
      ctx.fillStyle = st.textColor || st.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = detectDir(o.label);
      const lines = wrapLines(ctx, o.label, Math.abs(w) * (t === 'diamond' || t === 'ellipse' || t === 'circle' ? 0.7 : 0.88));
      const lh = fs * 1.2;
      lines.forEach((l, i) => ctx.fillText(l, 0, (i - (lines.length - 1) / 2) * lh));
    }
  } else if (t === 'text') {
    const OM = M.mul(LM, objMatrix(o));
    setT(ctx, OM);
    const m = textMetrics(o);
    if (st.fill) { ctx.fillStyle = st.fill; roundRectPath(ctx, -m.w / 2 - 12, -m.h / 2 - 8, m.w + 24, m.h + 16, 10); ctx.fill(); }
    ctx.font = fontCss(st.fontSize, st.font);
    ctx.fillStyle = st.color;
    ctx.textBaseline = 'middle';
    const dir = detectDir(o.text);
    ctx.direction = dir;
    ctx.textAlign = dir === 'rtl' ? 'right' : 'left';
    const xx = dir === 'rtl' ? m.w / 2 : -m.w / 2;
    m.lines.forEach((l, i) => ctx.fillText(l, xx, -m.h / 2 + m.lh * (i + 0.5)));
  } else if (t === 'image') {
    const img = imgCache.get(o.assetId);
    setT(ctx, M.mul(LM, objMatrix(o)));
    if (img && (img.complete === undefined || img.complete)) ctx.drawImage(img, -o.w / 2, -o.h / 2, o.w, o.h);
    else { ctx.fillStyle = 'rgba(128,128,128,.3)'; ctx.fillRect(-o.w / 2, -o.h / 2, o.w, o.h); }
  } else if (t === 'connector') {
    const e = connectorEnds(o, objs);
    if (e) {
      applyStroke(ctx, st);
      const L = Math.max(14, st.width * 3.6) * 0.8;
      const ang = Math.atan2(e[3] - e[1], e[2] - e[0]);
      ctx.beginPath(); ctx.moveTo(e[0], e[1]); ctx.lineTo(e[2] - Math.cos(ang) * L, e[3] - Math.sin(ang) * L); ctx.stroke();
      if (o.head !== false) arrowHead(ctx, [e[2], e[3]], [e[0], e[1]], st.width, st.color);
    }
  }
  ctx.restore();
}

// ------------------- İsabet testi -------------------
/** p: katman koordinatı, tol: katman biriminde tolerans */
export function hitTest(o, p, tol, objs) {
  const t = o.type;
  if (t === 'connector') {
    const e = connectorEnds(o, objs);
    return !!e && distToSeg(p[0], p[1], e[0], e[1], e[2], e[3]) <= tol + o.style.width / 2;
  }
  if (PTS_TYPES.has(t)) {
    const pts = worldPts(o);
    const w = o.style.width / 2 + tol;
    if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) <= w;
    for (let i = 0; i < pts.length - 1; i++) if (distToSeg(p[0], p[1], pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= w) return true;
    return false;
  }
  const inv = M.inv(objMatrix(o));
  const [lx, ly] = M.apply(inv, p[0], p[1]);
  const b = localBounds(o);
  const sc = Math.max(1e-3, Math.min(Math.abs(o.sx ?? 1), Math.abs(o.sy ?? 1)));
  const lt = tol / sc;
  if (t === 'text' || t === 'image' || o.style?.fill || o.label) {
    if (t === 'circle' || t === 'ellipse') {
      const rx = Math.abs(o.w / 2) + lt, ry = Math.abs(o.h / 2) + lt;
      return (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1;
    }
    return lx >= b.x0 - lt && lx <= b.x1 + lt && ly >= b.y0 - lt && ly <= b.y1 + lt;
  }
  if (t === 'circle' || t === 'ellipse') {
    const rx = Math.abs(o.w / 2), ry = Math.abs(o.h / 2);
    const k = Math.sqrt((lx * lx) / (rx * rx || 1) + (ly * ly) / (ry * ry || 1));
    return Math.abs(k - 1) * Math.min(rx, ry) <= lt + o.style.width;
  }
  if (t === 'diamond') {
    const hw = o.w / 2, hh = o.h / 2;
    const P = [[0, -hh], [hw, 0], [0, hh], [-hw, 0]];
    for (let i = 0; i < 4; i++) { const a = P[i], c = P[(i + 1) % 4]; if (distToSeg(lx, ly, a[0], a[1], c[0], c[1]) <= lt + o.style.width) return true; }
    return false;
  }
  // kenar isabeti (içi boş dikdörtgen)
  const inOuter = lx >= b.x0 - lt && lx <= b.x1 + lt && ly >= b.y0 - lt && ly <= b.y1 + lt;
  const m = lt + o.style.width;
  const inInner = lx > b.x0 + m && lx < b.x1 - m && ly > b.y0 + m && ly < b.y1 - m;
  return inOuter && !inInner;
}

// ------------------- Oluşturma yardımcıları -------------------
/** Dünya noktalarından nokta-tabanlı nesne (merkez = sınır kutusu merkezi) */
export function fromWorldPts(type, wpts, style, extra = {}) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of wpts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { type, x: cx, y: cy, rot: 0, sx: 1, sy: 1, pts: wpts.map(([x, y]) => [x - cx, y - cy]), style, ...extra };
}

/** Ramer–Douglas–Peucker sadeleştirme */
export function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1]);
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
