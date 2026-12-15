// Temsil bileşenleri: düzenlenebilir hazır şemalar (kutular + bağlantılar, grup halinde).
import { app } from '../app.js';
import { uid } from '../util.js';

export const TEMPLATES = ['problem', 'cause', 'beforeAfter', 'twoOptions', 'dilemma', 'decisionTree', 'flow', 'conceptMap', 'timeline', 'innerOuter', 'characters', 'knowToSkill'];

const C = { a: '#38bdf8', b: '#2dd4bf', c: '#f472b6', d: '#facc15', e: '#a78bfa', f: '#fb923c', g: '#94a3b8' };

function box(type, cx, cy, w, h, label, color, extra = {}) {
  return {
    id: uid('o'), type, x: cx, y: cy, rot: 0, sx: 1, sy: 1, w, h, label,
    style: { color, width: 5, opacity: 1, dash: extra.dash || 'solid', fill: extra.fill ?? colorFill(color), fontSize: extra.fs || 34, font: 'sans', textColor: extra.textColor || '#f8fafc' },
  };
}
const colorFill = (hex) => hex + '33';
function link(a, b, color = '#e2e8f0', head = true) {
  return { id: uid('o'), type: 'connector', from: a.id, to: b.id, head, x: 0, y: 0, style: { color, width: 5, opacity: 1, dash: 'solid' } };
}
function text(cx, cy, s, fs = 34, color = '#e2e8f0') {
  return { id: uid('o'), type: 'text', text: s, x: cx, y: cy, rot: 0, sx: 1, sy: 1, style: { color, width: 2, opacity: 1, fontSize: fs, font: 'sans', fill: '' } };
}
function line(type, x0, y0, x1, y1, color = '#e2e8f0', w = 5) {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { id: uid('o'), type, x: cx, y: cy, rot: 0, sx: 1, sy: 1, pts: [[x0 - cx, y0 - cy], [x1 - cx, y1 - cy]], style: { color, width: w, opacity: 1, dash: 'solid' } };
}

/** Bir zincir (yatay ya da dikey) */
function chain(labels, colors, portrait, W = 360, H = 170, gap = 110) {
  const objs = [], boxes = [];
  labels.forEach((l, i) => {
    const cx = portrait ? 0 : i * (W + gap), cy = portrait ? i * (H + gap) : 0;
    const b = box('rrect', cx, cy, W, H, l, colors[i % colors.length]);
    boxes.push(b); objs.push(b);
  });
  for (let i = 0; i < boxes.length - 1; i++) objs.push(link(boxes[i], boxes[i + 1]));
  return objs;
}

function build(name, portrait) {
  const t = (k) => app.t('tpl.' + k);
  switch (name) {
    case 'problem': return chain([t('problem'), t('solution')], [C.c, C.b], portrait, 420, 220);
    case 'cause': return chain([t('cause'), t('effect')], [C.f, C.a], portrait, 420, 220);
    case 'knowToSkill': return chain([t('know'), t('understand'), t('apply'), t('skill')], [C.g, C.a, C.e, C.b], portrait, 320, 150, 90);
    case 'beforeAfter': {
      const W = portrait ? 640 : 520, H = portrait ? 420 : 560;
      const a = box('rect', 0, 0, W, H, '', C.g, { fill: '#94a3b822' });
      const b = box('rect', portrait ? 0 : W + 60, portrait ? H + 60 : 0, W, H, '', C.b, { fill: '#2dd4bf22' });
      return [a, b, text(a.x, a.y - H / 2 + 50, t('before'), 44), text(b.x, b.y - H / 2 + 50, t('after'), 44), link(a, b, '#e2e8f0')];
    }
    case 'twoOptions': {
      const s = box('rrect', 0, 0, 420, 170, t('situation'), C.a);
      const a = box('rrect', portrait ? -250 : 560, portrait ? 360 : -180, 420, 170, t('optionA'), C.b);
      const b = box('rrect', portrait ? 250 : 560, portrait ? 360 : 180, 420, 170, t('optionB'), C.c);
      if (portrait) { a.w = b.w = 380; }
      return [s, a, b, link(s, a), link(s, b)];
    }
    case 'dilemma': {
      const me = box('circle', 0, 0, 220, 220, t('me'), C.d);
      const a = box('rrect', portrait ? 0 : -480, portrait ? -380 : 0, 380, 170, t('pathA'), C.a);
      const b = box('rrect', portrait ? 0 : 480, portrait ? 380 : 0, 380, 170, t('pathB'), C.c);
      return [a, me, b, link(me, a), link(me, b)];
    }
    case 'decisionTree': {
      const r = box('diamond', 0, 0, 360, 220, t('question'), C.d);
      const W = portrait ? 300 : 340, dx = portrait ? 330 : 420, dy = 300;
      const y = box('rrect', -dx, dy, W, 150, t('yes'), C.b), n = box('rrect', dx, dy, W, 150, t('no'), C.c);
      const g = [r, y, n, link(r, y), link(r, n)];
      if (!portrait) {
        const r1 = box('rect', -dx - 200, dy * 2, 300, 130, t('result') + ' 1', C.g), r2 = box('rect', -dx + 200, dy * 2, 300, 130, t('result') + ' 2', C.g);
        const r3 = box('rect', dx - 200, dy * 2, 300, 130, t('result') + ' 3', C.g), r4 = box('rect', dx + 200, dy * 2, 300, 130, t('result') + ' 4', C.g);
        g.push(r1, r2, r3, r4, link(y, r1), link(y, r2), link(n, r3), link(n, r4));
      } else {
        const r1 = box('rect', -dx, dy * 2, W, 130, t('result') + ' 1', C.g), r2 = box('rect', dx, dy * 2, W, 130, t('result') + ' 2', C.g);
        g.push(r1, r2, link(y, r1), link(n, r2));
      }
      return g;
    }
    case 'flow': {
      const step = portrait ? [0, 250] : [420, 0];
      const s = box('ellipse', 0, 0, 300, 140, t('start'), C.b);
      const p = box('rect', step[0], step[1], 320, 150, t('step'), C.a);
      const d = box('diamond', step[0] * 2, step[1] * 2, 320, 200, t('check'), C.d);
      const e = box('ellipse', step[0] * 3, step[1] * 3, 300, 140, t('end'), C.c);
      return [s, p, d, e, link(s, p), link(p, d), link(d, e)];
    }
    case 'conceptMap': {
      const c = box('ellipse', 0, 0, 380, 200, t('concept'), C.d);
      const R = portrait ? [430, 520] : [620, 340];
      const objs = [c];
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy], i) => {
        const b = box('rrect', sx * R[0] * 0.75, sy * R[1] * 0.75, 320, 140, t('idea') + ' ' + (i + 1), [C.a, C.b, C.c, C.e][i]);
        objs.push(b, link(c, b, '#e2e8f0', false));
      });
      return objs;
    }
    case 'timeline': {
      const n = 4, L = portrait ? 1300 : 1600;
      const objs = [];
      const ax = portrait ? line('arrow', 0, -60, 0, L) : line('arrow', -60, 0, L, 0);
      objs.push(ax);
      for (let i = 0; i < n; i++) {
        const p = (i + 0.5) * (L / n);
        const dot = box('circle', portrait ? 0 : p, portrait ? p : 0, 46, 46, '', C.d, { fill: C.d });
        objs.push(dot);
        objs.push(text(portrait ? 200 : p, portrait ? p : (i % 2 ? 90 : -90), t('event') + ' ' + (i + 1), 34));
      }
      return objs;
    }
    case 'innerOuter': {
      const W = portrait ? 860 : 1200, H = portrait ? 1100 : 700;
      const outer = box('rrect', 0, 0, W, H, '', C.a, { fill: '#38bdf814' });
      const inner = box('rrect', 0, H * 0.08, W * 0.55, H * 0.5, t('inner'), C.c, { dash: 'dash', fill: '#f472b622' });
      return [outer, inner, text(0, -H / 2 + 60, t('outer'), 44)];
    }
    case 'characters': {
      const n = 3, W = portrait ? 700 : 440, H = portrait ? 300 : 520;
      return Array.from({ length: n }, (_, i) => {
        const b = box('rrect', portrait ? 0 : i * (W + 60), portrait ? i * (H + 50) : 0, W, H, `${t('character')} ${i + 1}\n${t('wants')}: …\n${t('fears')}: …`, [C.a, C.c, C.d][i], { fs: 32 });
        return b;
      });
    }
    default: return [];
  }
}

/** Şablonu verilen katmanda görünür alanın ortasına yerleştirir */
export function insertTemplate(name) {
  const target = app.comp.templateTarget();
  const portrait = target.view.h > target.view.w * 1.05;
  const objs = build(name, portrait);
  if (!objs.length) return;
  // tasarım sınırlarını bul
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const o of objs) {
    if (o.type === 'connector') continue;
    const hw = o.w ? o.w / 2 : o.pts ? Math.max(...o.pts.map((p) => Math.abs(p[0]))) : 150;
    const hh = o.h ? o.h / 2 : o.pts ? Math.max(...o.pts.map((p) => Math.abs(p[1]))) : 30;
    x0 = Math.min(x0, o.x - hw); x1 = Math.max(x1, o.x + hw); y0 = Math.min(y0, o.y - hh); y1 = Math.max(y1, o.y + hh);
  }
  const v = target.view;
  const k = Math.min((v.w * 0.84) / (x1 - x0), (v.h * 0.7) / (y1 - y0));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  // zemin açık renkliyse yazı ve çizgiler koyu olsun (beyaz tahtada beyaz yazı görünmezdi)
  const pg = target.key.startsWith('board:') ? app.project.boards.pages.find((g) => g.id === target.key.slice(6)) : null;
  const bg = pg ? pg.bg.color : app.scenes.layout.bg;
  const light = luminance(bg) > 0.55;
  for (const o of objs) {
    // her parça bağımsızdır (ayrı seçilir/boyanır); bağlantı çizgileri kutulara bağlı kalır
    if (light) {
      if (o.style.textColor === '#f8fafc') o.style.textColor = '#0f172a';
      if (o.style.color === '#e2e8f0') o.style.color = '#334155';
    }
    if (o.type === 'connector') { o.style.width *= k; continue; }
    o.x = v.x + v.w / 2 + (o.x - cx) * k;
    o.y = v.y + v.h / 2 + (o.y - cy) * k;
    o.sx = 1; o.sy = 1;
    if (o.w) { o.w *= k; o.h *= k; }
    if (o.pts) o.pts = o.pts.map(([x, y]) => [x * k, y * k]);
    o.style.width *= k;
    if (o.style.fontSize) o.style.fontSize *= k;
  }
  app.draw.insertMany(target.key, objs);
  app.draw.clearSelection(); // ilk dokunuş tek parçayı seçsin
  app.settings.tool = 'select';
  app.saveSettings();
  app.emit('tool');
}

function luminance(hex) {
  const c = (hex || '#fff').replace('#', '');
  const n = parseInt(c.length === 3 ? c.split('').map((x) => x + x).join('') : c.slice(0, 6), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}
