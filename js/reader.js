// Dijital metin okuyucu: kelime düzeyinde yerleşim (LTR/RTL), işaretleme, büyüteç.
// Orijinal metin hiçbir zaman değiştirilmez; işaretler kelime dizinleriyle ayrı saklanır.
import { app } from './app.js';
import { setT, detectDir, hexToRgba } from './util.js';
import { fontCss } from './draw/objects.js';

export const COL_W = 1000;
const PAD = 56, GAP = 60, SIDE_BASE = 1000000;
const SENT_END = /[.!?…؟۔।]["'”’»)\]]*$/;

const mctx = document.createElement('canvas').getContext('2d');

export class Reader {
  constructor() { this._key = null; this._layout = null; this.drag = null; }

  get r() { return app.project.reader; }

  contentSize() {
    const L = this.layout();
    return { w: L.width, h: Math.max(L.height, 400) };
  }

  sideText() { return this.r.side === 'explanation' ? this.r.explanation : this.r.side === 'notes' ? this.r.notes : ''; }

  layout() {
    const r = this.r, st = r.settings;
    const side = r.side !== 'none';
    const key = [r.text, side ? this.sideText() : '', r.side, st.fontSize, st.lineHeight, st.font].join('\u0001');
    if (key === this._key && this._layout) return this._layout;
    const lines = [], words = new Map();
    const fs = st.fontSize, lh = fs * st.lineHeight;
    const colH = [];
    const doCol = (text, col, base, fsize) => {
      mctx.font = fontCss(fsize, st.font);
      const space = mctx.measureText(' ').width;
      const x0 = col * (COL_W + GAP) + PAD, maxW = COL_W - PAD * 2;
      let y = PAD, idx = base, sent = 0;
      const llh = fsize * st.lineHeight;
      for (const para of String(text || '').split('\n')) {
        const toks = para.split(/\s+/).filter(Boolean);
        if (!toks.length) { y += llh * 0.6; sent++; continue; }
        const dir = detectDir(para);
        let line = { y, h: llh, col, dir, words: [] }, cx = 0;
        const flush = () => { if (line.words.length) { lines.push(line); y += llh; } line = { y, h: llh, col, dir, words: [] }; cx = 0; };
        for (const t of toks) {
          const w = mctx.measureText(t).width;
          if (cx > 0 && cx + w > maxW) flush();
          const x = dir === 'rtl' ? x0 + maxW - cx - w : x0 + cx;
          const wd = { i: idx, x, w, t, sent, line: null };
          line.words.push(wd);
          words.set(idx, wd);
          idx++;
          cx += w + space;
          if (SENT_END.test(t)) sent++;
        }
        flush();
        sent++;
        y += llh * 0.35; // paragraf aralığı
      }
      colH[col] = y + PAD;
    };
    doCol(r.text || app.t('reader.empty'), 0, 0, fs);
    if (side) doCol(this.sideText() || '…', 1, SIDE_BASE, fs * 0.85);
    for (const l of lines) for (const w of l.words) w.line = l;
    this._key = key;
    this._layout = { lines, words, width: side ? COL_W * 2 + GAP : COL_W, height: Math.max(...colH), lh, fs };
    return this._layout;
  }

  /** Sentence (cümle) aralığı */
  sentenceRange(i) {
    const L = this.layout(), w = L.words.get(i);
    if (!w) return [i, i];
    let a = i, b = i;
    while (L.words.get(a - 1)?.sent === w.sent && (a - 1 >= SIDE_BASE) === (i >= SIDE_BASE)) a--;
    while (L.words.get(b + 1)?.sent === w.sent && (b + 1 >= SIDE_BASE) === (i >= SIDE_BASE)) b++;
    return [a, b];
  }

  wordAt(q) {
    const L = this.layout();
    let best = null, bd = Infinity;
    for (const l of L.lines) {
      if (q[1] < l.y - 4 || q[1] > l.y + l.h + 4) continue;
      for (const w of l.words) {
        const d = q[0] < w.x ? w.x - q[0] : q[0] > w.x + w.w ? q[0] - (w.x + w.w) : 0;
        if (d < bd) { bd = d; best = w; }
      }
    }
    return bd < 60 ? best : null;
  }

  // ---------- İşaretleme ----------
  markDown(q) {
    const w = this.wordAt(q);
    if (!w) return false;
    this.drag = { a: w.i, b: w.i };
    app.emit('draw-live');
    return true;
  }
  markMove(q) {
    if (!this.drag) return;
    const w = this.wordAt(q);
    if (w && (w.i >= SIDE_BASE) === (this.drag.a >= SIDE_BASE)) this.drag.b = w.i;
  }
  markUp() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const mode = app.state.readerMark; // 'hl' | 'sent' | 'ul' | 'zoom'
    let a = Math.min(d.a, d.b), b = Math.max(d.a, d.b);
    if (mode === 'sent' || (mode === 'zoom' && a === b)) { a = this.sentenceRange(a)[0]; b = this.sentenceRange(b)[1]; }
    const type = mode === 'sent' ? 'hl' : mode;
    const marks = this.r.marks;
    // aynı işarete tek dokunuş → kaldır
    if (d.a === d.b) {
      const ex = marks.findIndex((m) => m.type === type && d.a >= m.a && d.a <= m.b);
      if (ex >= 0) { marks.splice(ex, 1); app.scenes.changed('reader'); return; }
    }
    if (type === 'zoom') for (let i = marks.length - 1; i >= 0; i--) if (marks[i].type === 'zoom') marks.splice(i, 1);
    marks.push({ type, a, b, color: this.r.settings.markColor });
    app.scenes.changed('reader');
  }
  clearMarks() { this.r.marks = []; app.scenes.changed('reader'); }

  zoomText() {
    const m = this.r.marks.find((x) => x.type === 'zoom');
    if (!m) return null;
    const L = this.layout(), out = [];
    for (let i = m.a; i <= m.b; i++) { const w = L.words.get(i); if (w) out.push(w.t); }
    return out.length ? { text: out.join(' '), color: m.color } : null;
  }

  // ---------- Çizim ----------
  /** LM: içerik → tuval; vis: içerikte görünür dikdörtgen (kırpma için) */
  render(ctx, LM, vis) {
    const L = this.layout(), r = this.r, st = r.settings;
    setT(ctx, LM);
    ctx.fillStyle = st.bg;
    ctx.fillRect(vis.x, vis.y, vis.w, vis.h);
    if (r.side !== 'none') {
      ctx.fillStyle = hexToRgba(st.fg, 0.05);
      ctx.fillRect(COL_W + GAP / 2, Math.max(0, vis.y), COL_W + GAP / 2, vis.h);
      ctx.strokeStyle = hexToRgba(st.fg, 0.2);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(COL_W + GAP / 2, vis.y); ctx.lineTo(COL_W + GAP / 2, vis.y + vis.h); ctx.stroke();
    }
    const y0 = vis.y - L.lh, y1 = vis.y + vis.h + L.lh;
    const marks = r.marks.slice();
    if (this.drag) {
      const mode = app.state.readerMark;
      marks.push({ type: mode === 'sent' ? 'hl' : mode, a: Math.min(this.drag.a, this.drag.b), b: Math.max(this.drag.a, this.drag.b), color: st.markColor, live: true });
    }
    // vurgular (metnin arkasında)
    for (const l of L.lines) {
      if (l.y > y1 || l.y + l.h < y0) continue;
      for (const m of marks) {
        if (m.type !== 'hl' && m.type !== 'zoom') continue;
        const ws = l.words.filter((w) => w.i >= m.a && w.i <= m.b);
        if (!ws.length) continue;
        const xa = Math.min(...ws.map((w) => w.x)) - 6, xb = Math.max(...ws.map((w) => w.x + w.w)) + 6;
        ctx.fillStyle = hexToRgba(m.color, m.type === 'zoom' ? 0.22 : 0.38);
        ctx.fillRect(xa, l.y + l.h * 0.08, xb - xa, l.h * 0.84);
      }
    }
    // metin
    for (const l of L.lines) {
      if (l.y > y1 || l.y + l.h < y0) continue;
      const side = l.col === 1;
      const fs = side ? L.fs * 0.85 : L.fs;
      ctx.font = fontCss(fs, st.font);
      ctx.fillStyle = side ? hexToRgba(st.fg, 0.82) : st.fg;
      ctx.textBaseline = 'middle';
      ctx.direction = l.dir;
      ctx.textAlign = l.dir === 'rtl' ? 'right' : 'left';
      const cy = l.y + l.h / 2;
      for (const w of l.words) ctx.fillText(w.t, l.dir === 'rtl' ? w.x + w.w : w.x, cy);
    }
    // altı çizili
    for (const l of L.lines) {
      if (l.y > y1 || l.y + l.h < y0) continue;
      for (const m of marks) {
        if (m.type !== 'ul') continue;
        const ws = l.words.filter((w) => w.i >= m.a && w.i <= m.b);
        if (!ws.length) continue;
        const xa = Math.min(...ws.map((w) => w.x)), xb = Math.max(...ws.map((w) => w.x + w.w));
        ctx.strokeStyle = m.color;
        ctx.lineWidth = Math.max(3, L.fs * 0.08);
        ctx.lineCap = 'round';
        const yy = l.y + l.h * 0.5 + L.fs * 0.62;
        ctx.beginPath(); ctx.moveTo(xa, yy); ctx.lineTo(xb, yy); ctx.stroke();
      }
    }
  }

  /** Büyüteç: seçili metni pencerenin altında büyük gösterir (sahne koordinatlarında) */
  renderZoom(ctx, OUT, win) {
    const z = this.zoomText();
    if (!z) return;
    const st = this.r.settings;
    const pad = Math.max(16, win.w * 0.04);
    const fs = Math.max(28, Math.min(win.w * 0.075, 120));
    ctx.font = fontCss(fs, st.font, '600');
    const dir = detectDir(z.text);
    const maxW = win.w - pad * 4;
    const words = z.text.split(' '), lines = [];
    let line = '';
    for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
    lines.push(line);
    const lh = fs * 1.35, maxLines = Math.max(1, Math.floor((win.h * 0.45) / lh));
    const shown = lines.slice(0, maxLines);
    const bh = shown.length * lh + pad * 1.6;
    const bx = win.x + pad, by = win.y + win.h - bh - pad, bw = win.w - pad * 2;
    setT(ctx, OUT);
    ctx.save();
    ctx.fillStyle = 'rgba(8,12,24,0.88)';
    ctx.strokeStyle = z.color; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 18) : ctx.rect(bx, by, bw, bh);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.direction = dir;
    ctx.textAlign = 'center';
    shown.forEach((l, i) => ctx.fillText(l, bx + bw / 2, by + pad * 0.8 + lh * (i + 0.5)));
    ctx.restore();
  }
}

export const READER_SIDE_BASE = SIDE_BASE;
