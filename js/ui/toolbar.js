// Çizim araç çubuğu ve açılır menüleri
import { app } from '../app.js';
import { h } from '../util.js';
import { icon } from './icons.js';
import { TEMPLATES, insertTemplate } from '../draw/templates.js';
import { FONTS } from '../draw/objects.js';

export const SHAPES = ['line', 'arrow', 'darrow', 'curvearrow', 'rect', 'rrect', 'circle', 'ellipse', 'diamond', 'underline', 'connector'];
const PALETTE = ['#f8fafc', '#0f172a', '#2dd4bf', '#38bdf8', '#a78bfa', '#f472b6', '#f43f5e', '#fb923c', '#facc15', '#4ade80', '#94a3b8', '#7c2d12', '#1d4ed8', '#be123c', '#065f46', '#ff2d55'];

const BOX_LABEL = (o) => !!o.w && o.type !== 'image';
let pop = null;
export function closePop() { pop?.remove(); pop = null; document.removeEventListener('pointerdown', outside, true); }
function outside(e) { if (pop && !pop.contains(e.target) && !e.target.closest('[data-pop-anchor]')) closePop(); }
export function openPop(anchor, content) {
  const same = pop && pop._anchor === anchor;
  closePop();
  if (same) return null;
  pop = h('div', { class: 'pop' }, content);
  pop._anchor = anchor;
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  let x, y;
  if (r.left < 80 && vw > 760) { x = r.right + 8; y = Math.min(r.top, vh - pr.height - 8); } else { x = Math.min(Math.max(8, r.left + r.width / 2 - pr.width / 2), vw - pr.width - 8); y = r.top - pr.height - 8; if (y < 8) y = r.bottom + 8; }
  pop.style.left = Math.max(8, x) + 'px';
  pop.style.top = Math.max(8, y) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  return pop;
}

export class Toolbar {
  constructor(el) {
    this.el = el;
    this.lastShape = SHAPES.includes(app.settings.tool) ? app.settings.tool : 'arrow';
    app.on('tool', () => this.render());
    app.on('selection', () => this.render());
    app.on('draw', () => this.updateUndo());
    app.on('settings', (p) => { if (p.startsWith('temp') || p === 'lang' || p === 'drawTarget') this.render(); });
    app.on('pen', () => this.render());
    this.render();
  }

  setTool(t) {
    if (SHAPES.includes(t)) this.lastShape = t;
    if (t !== 'select') app.draw.clearSelection();
    app.setSetting('tool', t);
    app.emit('tool');
  }

  render() {
    const t = app.t, tool = app.settings.tool;
    const tb = (name, title, onClick, { on = false, sub = false, cls = '', inner } = {}) => {
      const b = h('button', { class: `tbtn ${on ? 'on' : ''} ${cls}`, title, 'aria-label': title, 'aria-pressed': on ? 'true' : 'false', onclick: (e) => onClick(e.currentTarget) });
      b.innerHTML = inner || icon(name);
      if (sub) { b.append(h('span', { class: 'sub' })); b.dataset.popAnchor = '1'; }
      return b;
    };
    const st = app.settings.styles[SHAPES.includes(tool) || app.settings.styles[tool] ? tool : 'pen'] || app.settings.styles.pen;
    const shapeOn = SHAPES.includes(tool);
    const items = [
      tb('pen', t('tool.pen'), () => this.setTool('pen'), { on: tool === 'pen' }),
      tb('highlighter', t('tool.highlighter'), () => this.setTool('highlighter'), { on: tool === 'highlighter' }),
      tb(shapeOn ? tool : this.lastShape, t('tool.shapes'), (b) => (shapeOn ? this.shapesPop(b) : this.setTool(this.lastShape)), { on: shapeOn, sub: true }),
      tb('text', t('tool.text'), () => this.setTool('text'), { on: tool === 'text' }),
      tb('laser', t('tool.laser'), () => this.setTool('laser'), { on: tool === 'laser' }),
      tb('eraser', t('tool.eraser'), () => this.setTool('eraser'), { on: tool === 'eraser' }),
      tb('select', t('tool.select'), () => this.setTool('select'), { on: tool === 'select' }),
      tb('move', t('tool.move'), () => this.setTool('move'), { on: tool === 'move' }),
      tb('hand', t('tool.hand'), () => this.setTool('hand'), { on: tool === 'hand' }),
      h('div', { class: 'tsep' }),
      tb('palette', t('tool.style'), (b) => this.stylePop(b), { sub: true, inner: `<span class="swatch" style="background:${st.color}"></span>` }),
      tb('temp', t('tool.temp'), (b) => this.tempPop(b), { on: app.settings.temp.on, sub: true, cls: 'temp' }),
      tb('template', t('tool.templates'), (b) => this.templatesPop(b), { sub: true }),
    ];
    if (app.draw.sel?.ids.size) {
      items.push(h('div', { class: 'tsep' }),
        tb('layers', t('sel.actions'), (b) => this.selPop(b), { sub: true, on: true }),
        tb('trash', t('sel.delete'), () => app.draw.deleteSelected()));
    }
    items.push(h('div', { class: 'tsep' }),
      this.undoBtn = tb('undo', t('tool.undo'), () => app.draw.undo()),
      this.redoBtn = tb('redo', t('tool.redo'), () => app.draw.redo()),
      tb('x', t('tool.clear'), () => app.ui.clearDialog()));
    this.el.replaceChildren(...items);
    this.updateUndo();
  }

  updateUndo() {
    if (this.undoBtn) this.undoBtn.disabled = !app.draw.undoStack.length;
    if (this.redoBtn) this.redoBtn.disabled = !app.draw.redoStack.length;
    if (this.undoBtn) this.undoBtn.style.opacity = app.draw.undoStack.length ? 1 : 0.35;
    if (this.redoBtn) this.redoBtn.style.opacity = app.draw.redoStack.length ? 1 : 0.35;
  }

  shapesPop(anchor) {
    const grid = h('div', { class: 'pop-grid' }, SHAPES.map((s) => {
      const b = h('button', { class: 'tbtn' + (app.settings.tool === s ? ' on' : ''), title: app.t('tool.' + s), 'aria-label': app.t('tool.' + s), onclick: () => { this.setTool(s); closePop(); } });
      b.innerHTML = icon(s);
      return b;
    }));
    openPop(anchor, [h('h4', null, app.t('tool.shapes')), grid]);
  }

  stylePop(anchor) {
    const tool = app.settings.tool;
    const key = app.settings.styles[tool] ? tool : 'pen';
    const st = app.settings.styles[key];
    const set = (patch) => { app.draw.applyStyle(patch); this.render(); };
    const sel = app.draw.selected();
    const s0 = sel[0]?.style || st;
    const row = (label, ctl) => h('div', { class: 'row' }, h('span', { class: 'lab' }, label), h('div', { class: 'ctl' }, ctl));
    const range = (k, min, max, step, v, fmt = (x) => x) => {
      const val = h('span', { class: 'val' }, fmt(v));
      const inp = h('input', { type: 'range', min, max, step, value: v, oninput: () => { val.textContent = fmt(+inp.value); }, onchange: () => set({ [k]: +inp.value }) });
      return [inp, val];
    };
    const content = [
      h('h4', null, `${app.t('tool.style')} — ${app.t('tool.' + key)}${sel.length ? ' + ' + app.t('sel.selected', { n: sel.length }) : ''}`),
      h('div', { class: 'colors' }, PALETTE.map((c) => h('button', { class: s0.color === c ? 'on' : '', style: { background: c }, 'aria-label': c, onclick: () => set({ color: c }) })),
        h('input', { type: 'color', value: s0.color?.slice(0, 7) || '#ffffff', style: { width: '30px', height: '30px', padding: 0, border: 0, background: 'none' }, onchange: (e) => set({ color: e.target.value }) })),
      row(app.t('style.width'), range('width', 1, 60, 1, st.width)),
      row(app.t('style.opacity'), range('opacity', 0.1, 1, 0.05, st.opacity ?? 1, (x) => Math.round(x * 100) + '%')),
      row(app.t('style.dash'), h('div', { class: 'seg' }, ['solid', 'dash', 'dot'].map((d) => h('button', { class: (st.dash || 'solid') === d ? 'on' : '', onclick: () => set({ dash: d }) }, app.t('dash.' + d))))),
    ];
    if (['rect', 'rrect', 'circle', 'ellipse', 'diamond', 'text'].includes(key) || sel.some((o) => o.w || o.type === 'text')) {
      content.push(row(app.t('style.fill'), h('div', { class: 'ctl' },
        h('button', { class: 'btn sm' + (!s0.fill ? ' on' : ''), onclick: () => set({ fill: '' }) }, app.t('style.none')),
        h('input', { type: 'color', value: (s0.fill || '#334155').slice(0, 7), onchange: (e) => set({ fill: e.target.value + '55' }) }),
        h('input', { type: 'color', title: app.t('style.solidFill'), value: (s0.fill || '#334155').slice(0, 7), onchange: (e) => set({ fill: e.target.value }) }))));
    }
    if (key === 'text' || sel.some((o) => o.type === 'text' || o.label !== undefined)) {
      const ts = app.settings.styles.text;
      if (sel.some((o) => o.label !== undefined || BOX_LABEL(o))) {
        content.push(h('h4', null, app.t('style.textColor')));
        content.push(h('div', { class: 'colors' }, PALETTE.map((c) => h('button', { class: s0.textColor === c ? 'on' : '', style: { background: c }, 'aria-label': c, onclick: () => set({ textColor: c }) }))));
      }
      content.push(row(app.t('style.fontSize'), range('fontSize', 16, 200, 2, ts.fontSize)));
      content.push(row(app.t('style.font'), h('select', { class: 'field', onchange: (e) => set({ font: e.target.value }) }, Object.keys(FONTS).map((f) => h('option', { value: f, selected: (s0.font || ts.font) === f }, app.t('font.' + f))))));
    }
    if (tool === 'laser') content.splice(1, 99, h('div', { class: 'colors' }, PALETTE.map((c) => h('button', { style: { background: c }, onclick: () => { app.settings.styles.laser = { color: c }; app.saveSettings(); closePop(); } }))));
    openPop(anchor, content);
  }

  tempPop(anchor) {
    const tp = app.settings.temp;
    const val = h('span', { class: 'val' }, tp.secs + ' sn');
    openPop(anchor, [
      h('h4', null, app.t('tool.temp')),
      h('p', { class: 'note' }, app.t('temp.help')),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: tp.on, onchange: (e) => { app.setSetting('temp.on', e.target.checked); } }), app.t('temp.on')),
      h('div', { class: 'row' }, h('span', { class: 'lab' }, app.t('temp.secs')), h('div', { class: 'ctl' },
        h('input', { type: 'range', min: 1, max: 30, step: 1, value: tp.secs, oninput: (e) => { val.textContent = e.target.value + ' sn'; }, onchange: (e) => app.setSetting('temp.secs', +e.target.value) }), val)),
    ]);
  }

  templatesPop(anchor) {
    openPop(anchor, [
      h('h4', null, app.t('tool.templates')),
      h('p', { class: 'note' }, app.t('tpl.help')),
      h('div', { class: 'tpl-list' }, TEMPLATES.map((k) => h('button', { onclick: () => { closePop(); insertTemplate(k); } }, app.t('tplname.' + k)))),
    ]);
  }

  selPop(anchor) {
    const d = app.draw;
    const objs = d.selected();
    const locked = objs.some((o) => o.locked);
    const grouped = objs.some((o) => o.group);
    const b = (label, fn, cls = '') => h('button', { class: 'btn sm ' + cls, onclick: () => { fn(); closePop(); } }, label);
    openPop(anchor, [
      h('h4', null, app.t('sel.selected', { n: objs.length })),
      h('div', { class: 'btns' },
        objs.some((o) => o.type === 'text' || o.w) ? b(app.t('sel.editText'), () => d.editSelected()) : null,
        b(app.t('sel.duplicate'), () => d.duplicateSelected()),
        objs.length > 1 ? b(app.t('sel.group'), () => d.groupSelected()) : null,
        grouped ? b(app.t('sel.ungroup'), () => d.ungroupSelected()) : null,
        b(locked ? app.t('sel.unlock') : app.t('sel.lock'), () => d.lockSelected(!locked)),
        b(app.t('sel.front'), () => d.orderSelected(true)),
        b(app.t('sel.back'), () => d.orderSelected(false)),
        b(app.t('sel.delete'), () => d.deleteSelected(), 'danger')),
      h('p', { class: 'note' }, app.t('sel.help')),
    ]);
  }
}

export function closeAllPops() { closePop(); }
