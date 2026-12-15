// Ayar çekmecesi: açılır-kapanır bölümler (ayrıntılı gruplar varsayılan kapalı)
import { app } from '../app.js';
import { h, pickFile, fmtBytes, downloadBlob, uid } from '../util.js';
import { icon } from './icons.js';
import { contentRect, clampWin, ASPECTS, newBoardPage, SOURCE_IDS } from '../project.js';
import { storageInfo, requestPersist, assets } from '../db.js';
import { extractText } from '../pdf.js';
import { FONTS, setImageSource } from '../draw/objects.js';
import { openLibrary } from './library.js';

const SECTIONS = ['scene', 'win', 'sources', 'audio', 'rec', 'reader', 'board', 'draw', 'project', 'app'];

// ---- küçük form yardımcıları ----
const row = (label, ...ctl) => h('div', { class: 'row' }, h('label', null, label), h('div', { class: 'ctl' }, ...ctl));
function slider({ min, max, step = 1, value, fmt = (v) => v, onInput, onChange }) {
  const val = h('span', { class: 'val' }, fmt(value));
  const inp = h('input', { type: 'range', min, max, step, value });
  inp.addEventListener('input', () => { val.textContent = fmt(+inp.value); onInput?.(+inp.value); });
  inp.addEventListener('change', () => onChange?.(+inp.value));
  return [inp, val];
}
const seg = (opts, cur, on) => h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { class: v === cur ? 'on' : '', onclick: () => on(v) }, l)));
const chk = (label, checked, on) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked, onchange: (e) => on(e.target.checked) }), label);
const color = (value, on) => h('input', { type: 'color', value: (value || '#000000').slice(0, 7), oninput: (e) => on(e.target.value) });
const btn = (label, on, cls = '') => h('button', { class: 'btn sm ' + cls, onclick: on }, label);
const note = (txt, cls = '') => h('p', { class: 'note ' + cls, style: { margin: 0 } }, txt);

export class Panels {
  constructor(el) {
    this.el = el;
    const rr = () => { if (!this.isClosed()) this.render(); };
    app.on('project', (w) => { if (['scene', 'aspect', 'file', 'boardpage', 'open', 'name'].includes(w)) rr(); });
    app.on('source', rr); app.on('audio', rr); app.on('devices', rr); app.on('activeWin', rr); app.on('rec', (e) => { if (e !== 'tick') rr(); });
    app.on('selection', () => {});
  }
  isClosed() { return this.el.classList.contains('closed'); }
  toggle() { if (this.isClosed()) this.open(); else this.close(); }
  close() { this.el.classList.add('closed'); setTimeout(() => app.stage.fit(), 30); }
  open(section) {
    if (section) app.settings.open[section] = true;
    this.el.classList.remove('closed');
    this.render();
    setTimeout(() => app.stage.fit(), 30);
    if (section) setTimeout(() => this.el.querySelector(`[data-sec="${section}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
  }
  openPanel(s) { this.open(s); }

  render() {
    if (!app.project) return;
    const t = app.t;
    const scroll = this.el.scrollTop;
    const head = h('div', { class: 'dhead' }, h('h3', null, t('settings')), h('button', { class: 'ibtn', html: icon('x', 20), 'aria-label': t('close'), onclick: () => this.close() }));
    const secs = SECTIONS.map((k) => {
      const d = h('details', { class: 'sec', 'data-sec': k, open: !!app.settings.open[k] }, h('summary', null, t('sec.' + k)));
      d.addEventListener('toggle', () => {
        app.settings.open[k] = d.open; app.saveSettings();
        if (d.open && !d._filled) { d.append(this['sec_' + k]()); d._filled = true; }
      });
      if (d.open) { d.append(this['sec_' + k]()); d._filled = true; }
      return d;
    });
    this.el.replaceChildren(head, ...secs);
    this.el.scrollTop = scroll;
  }
  body(...c) { return h('div', { class: 'sec-body' }, ...c); }

  // ================= Sahne & düzen =================
  sec_scene() {
    const t = app.t, sm = app.scenes, L = sm.layout, m = L.margins;
    const asp = app.project.aspect;
    const applyMargins = (fn) => {
      const R0 = contentRect(L, asp);
      fn();
      const R1 = contentRect(L, asp);
      // pencereleri yeni içerik alanına orantılı taşı (taşma olmaz)
      for (const w of Object.values(L.windows)) {
        w.x = R1.x + ((w.x - R0.x) / R0.w) * R1.w; w.y = R1.y + ((w.y - R0.y) / R0.h) * R1.h;
        w.w *= R1.w / R0.w; w.h *= R1.h / R0.h;
        clampWin(w, R1);
      }
      sm.changed('layout');
      app.stage.layoutChrome();
    };
    const { W, H } = ASPECTS[asp];
    const mslider = (side) => {
      const max = m.unit === '%' ? 25 : 200;
      return row(t('margin.' + side), ...slider({ min: 0, max, step: m.unit === '%' ? 0.5 : 1, value: m[side], fmt: (v) => v + (m.unit === '%' ? '%' : 'px'),
        onInput: (v) => applyMargins(() => { if (m.linked) { m.t = m.b = m.l = m.r = v; } else m[side] = v; }),
        onChange: () => { if (m.linked) this.render(); } }));
    };
    return this.body(
      h('div', { class: 'scene-strip' }, app.project.scenes.map((s) => h('button', { class: s.id === app.project.sceneId ? 'on' : '', onclick: () => sm.switchTo(s.id) }, sm.sceneName(s)))),
      note(t('scene.keepsMedia')),
      h('div', { class: 'btns' },
        btn(t('scene.add'), () => sm.addScene(true)),
        btn(t('scene.duplicate'), () => sm.duplicateScene()),
        btn(t('scene.rename'), async () => { const v = await app.ui.prompt({ title: t('scene.rename'), value: sm.sceneName(sm.scene) }); if (v) sm.renameScene(v); }),
        btn(t('scene.reset'), async () => { if (await app.ui.confirm(t('scene.resetConfirm'))) sm.resetScene(); }),
        btn(t('scene.delete'), async () => { if (await app.ui.confirm(t('scene.deleteConfirm'), { danger: true, ok: t('delete') })) sm.deleteScene(app.project.sceneId); }, 'danger')),
      row(t('aspect'), seg(Object.keys(ASPECTS).map((k) => [k, k]), asp, (v) => sm.setAspect(v))),
      note(t('aspect.perScene', { w: W, h: H })),
      row(t('scene.bg'), color(L.bg, (v) => { L.bg = v; sm.changed('layout'); })),
      h('h4', { style: { margin: '6px 0 0' } }, t('margin.title')),
      row(t('margin.unit'), seg([['px', 'px'], ['%', '%']], m.unit, (v) => { applyMargins(() => { const R = ASPECTS[asp]; const conv = (x, ref) => (v === '%' ? +(x / ref * 100).toFixed(1) : Math.round(x / 100 * ref)); m.t = conv(m.t, R.H); m.b = conv(m.b, R.H); m.l = conv(m.l, R.W); m.r = conv(m.r, R.W); m.unit = v; }); this.render(); })),
      chk(t('margin.linked'), m.linked, (v) => { m.linked = v; sm.changed('layout'); this.render(); }),
      mslider('t'), mslider('b'), mslider('l'), mslider('r'),
      row(t('margin.color'), color(m.color, (v) => { m.color = v; sm.changed('layout'); })),
      h('h4', { style: { margin: '6px 0 0' } }, t('safe.title')),
      chk(t('safe.show'), app.settings.safe.show, (v) => app.setSetting('safe.show', v)),
      chk(t('safe.include'), app.settings.safe.include, (v) => app.setSetting('safe.include', v)),
      chk(t('safe.onlyVertical'), app.settings.safe.onlyVertical, (v) => app.setSetting('safe.onlyVertical', v)),
      ...['top', 'bottom', 'left', 'right'].map((k) => row(t('safe.' + k), ...slider({ min: 0, max: 40, step: 0.5, value: app.settings.safe[k], fmt: (v) => v + '%', onInput: (v) => { app.settings.safe[k] = v; app.comp.markOverlay(); }, onChange: (v) => app.setSetting('safe.' + k, v) }))),
      note(t('safe.help')),
    );
  }

  // ================= Seçili pencere =================
  sec_win() {
    const t = app.t, L = app.scenes.layout;
    let id = app.state.activeWin;
    if (!id || !L.windows[id]) id = SOURCE_IDS.find((s) => L.windows[s].visible) || 'face';
    const w = L.windows[id];
    const R = contentRect(L, app.project.aspect);
    const ch = (what = 'winprop') => { app.scenes.changed(what); app.stage.layoutChrome(); };
    const pick = seg(SOURCE_IDS.map((s) => [s, t('srcShort.' + s) + (L.windows[s].visible ? ' •' : '')]), id, (v) => { app.state.activeWin = v; app.stage.renderChrome(); this.render(); });
    const pct = (v) => Math.round(v) + '%';
    const isBoard = id === 'board', isReader = id === 'reader';
    const parts = [
      pick,
      chk(t('win.visible'), w.visible, (v) => { app.ui.setVisible(id, v); this.render(); }),
      chk(t('win.lock'), w.locked, (v) => { w.locked = v; ch(); app.stage.renderChrome(); }),
      row(t('win.width'), ...slider({ min: 5, max: 100, step: 0.5, value: (w.w / R.w) * 100, fmt: pct, onInput: (v) => { const cx = w.x + w.w / 2, cy = w.y + w.h / 2, ar = w.h / w.w; w.w = (v / 100) * R.w; w.h = Math.min(R.h, w.w * ar); w.x = cx - w.w / 2; w.y = cy - w.h / 2; clampWin(w, R); ch(); } })),
      row(t('win.height'), ...slider({ min: 3, max: 100, step: 0.5, value: (w.h / R.h) * 100, fmt: pct, onInput: (v) => { const cy = w.y + w.h / 2; w.h = (v / 100) * R.h; w.y = cy - w.h / 2; clampWin(w, R); ch(); } })),
      row(t('win.x'), ...slider({ min: 0, max: 100, step: 0.5, value: ((w.x - R.x) / Math.max(1, R.w - w.w)) * 100 || 0, fmt: pct, onInput: (v) => { w.x = R.x + (v / 100) * (R.w - w.w); ch(); } })),
      row(t('win.y'), ...slider({ min: 0, max: 100, step: 0.5, value: ((w.y - R.y) / Math.max(1, R.h - w.h)) * 100 || 0, fmt: pct, onInput: (v) => { w.y = R.y + (v / 100) * (R.h - w.h); ch(); } })),
      h('div', { class: 'btns' },
        btn(t('win.fill'), () => { Object.assign(w, { x: R.x, y: R.y, w: R.w, h: R.h }); ch(); this.render(); }),
        !isBoard && !isReader ? btn(t('win.fitSource'), () => { const g = app.comp.geom(id, w); const ar = g.C.h / g.C.w; const hh = Math.min(R.h, w.w * ar); w.h = hh; w.w = hh / ar; clampWin(w, R); ch(); this.render(); }) : null,
        btn(t('win.square'), () => { const s = Math.min(w.w, w.h); w.w = w.h = s; clampWin(w, R); ch(); this.render(); }),
        btn(t('win.front'), () => { w.z = Math.max(...Object.values(L.windows).map((x) => x.z)) + 1; ch(); }),
        btn(t('win.back'), () => { w.z = Math.min(...Object.values(L.windows).map((x) => x.z)) - 1; ch(); })),
    ];
    if (!isBoard) {
      parts.push(h('h4', { style: { margin: '6px 0 0' } }, t('win.content')));
      if (!isReader) parts.push(row(t('win.fit'), seg([['contain', t('fit.contain')], ['cover', t('fit.cover')], ['width', t('fit.width')]], w.fit, (v) => { w.fit = v; w.panX = w.panY = 0; ch(); this.render(); })));
      parts.push(
        row(t('win.zoom'), ...slider({ min: isReader ? 0.5 : 1, max: 5, step: 0.05, value: w.zoom, fmt: (v) => v.toFixed(2) + '×', onInput: (v) => { const g = app.comp.geom(id, w); app.comp.setView(id, w, g.cx, g.cy, g.s0 * v); }, onChange: () => ch() })),
      );
      if (!isReader) {
        const g = app.comp.geom(id, w);
        parts.push(
          row(t('win.panX'), ...slider({ min: -50, max: 50, step: 0.5, value: (w.panX / g.C.w) * 100, fmt: pct, onInput: (v) => { w.panX = (v / 100) * g.C.w; }, onChange: () => ch() })),
          row(t('win.panY'), ...slider({ min: -50, max: 50, step: 0.5, value: (w.panY / g.C.h) * 100, fmt: pct, onInput: (v) => { w.panY = (v / 100) * g.C.h; }, onChange: () => ch() })),
          chk(t('win.mirror'), w.mirror, (v) => { w.mirror = v; ch(); }),
          h('h4', { style: { margin: '6px 0 0' } }, t('win.crop')),
          ...['l', 't', 'r', 'b'].map((k) => row(t('crop.' + k), ...slider({ min: 0, max: 45, step: 0.5, value: w.crop[k] * 100, fmt: pct, onInput: (v) => { w.crop[k] = v / 100; }, onChange: () => ch() }))),
        );
      }
      parts.push(btn(t('win.resetView'), () => { app.comp.resetView(id, w); w.crop = { l: 0, t: 0, r: 0, b: 0 }; this.render(); }));
    } else parts.push(btn(t('win.resetView'), () => app.comp.resetView('board', w)));
    parts.push(
      h('h4', { style: { margin: '6px 0 0' } }, t('win.look')),
      row(t('win.radius'), ...slider({ min: 0, max: Math.round(Math.min(w.w, w.h) / 2), step: 1, value: Math.min(w.radius, Math.min(w.w, w.h) / 2), onInput: (v) => { w.radius = v; }, onChange: () => ch() })),
      row(t('win.opacity'), ...slider({ min: 0.05, max: 1, step: 0.05, value: w.opacity, fmt: (v) => Math.round(v * 100) + '%', onInput: (v) => { w.opacity = v; }, onChange: () => ch() })),
      row(t('win.border'), color(w.border.color, (v) => { w.border.color = v; ch(); }), ...slider({ min: 0, max: 30, step: 1, value: w.border.width, onInput: (v) => { w.border.width = v; }, onChange: () => ch() })),
      row(t('win.borderOpacity'), ...slider({ min: 0, max: 1, step: 0.05, value: w.border.opacity, fmt: (v) => Math.round(v * 100) + '%', onInput: (v) => { w.border.opacity = v; }, onChange: () => ch() })),
    );
    return this.body(...parts);
  }

  // ================= Kaynaklar =================
  sec_sources() {
    const t = app.t, S = app.sources;
    const devs = S.devices.video;
    const camBlock = (id) => {
      const s = S.get(id);
      const pref = app.settings.cam[id];
      const live = s.status === 'live';
      const ctrls = live ? S.controls(id) : null;
      const out = [
        h('h4', { style: { margin: '4px 0 0' } }, t('src.' + id) + ' — ' + t('status.' + s.status)),
        s.error ? note(s.error, 'err') : null,
        h('div', { class: 'btns' },
          live ? btn(t('src.stop'), () => S.stop(id)) : btn(t('src.start'), () => app.ui.activateSource(id, { start: true }), 'pri'),
          live ? btn(s.frozen ? t('win.unfreeze') : t('win.freeze'), () => (s.frozen ? S.unfreeze(id) : S.freeze(id))) : null,
          btn('⟲ 90°', () => S.rotate(id, -1)), btn('⟳ 90°', () => S.rotate(id, 1))),
        row(t('src.device'), h('select', { onchange: (e) => { pref.deviceId = e.target.value; app.saveSettings(); if (live || s.status === 'paused') S.startCamera(id, { deviceId: e.target.value }); } },
          h('option', { value: '' }, t(id === 'face' ? 'src.frontAuto' : 'src.backAuto')),
          devs.map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === pref.deviceId }, d.label || `${t('src.camera')} ${i + 1}`)))),
        row(t('src.res'), seg([['720', '720p'], ['1080', '1080p'], ['4k', '4K']], pref.res, (v) => { pref.res = v; app.saveSettings(); if (live) S.startCamera(id); this.render(); })),
      ];
      if (ctrls) {
        const c = ctrls.caps, st = ctrls.settings;
        const num = (name, label) => {
          if (!c[name] || c[name].min === undefined) return null;
          return row(label, ...slider({ min: c[name].min, max: c[name].max, step: c[name].step || 0.1, value: st[name] ?? c[name].min, fmt: (v) => (+v).toFixed(1), onChange: (v) => S.applyControl(id, name, v) }));
        };
        const any = [num('zoom', t('cam.zoom')), num('focusDistance', t('cam.focus')), num('exposureCompensation', t('cam.exposure'))];
        if (c.torch) any.push(chk(t('cam.torch'), !!st.torch, (v) => S.applyControl(id, 'torch', v)));
        if (c.focusMode?.includes?.('continuous')) any.push(btn(t('cam.autofocus'), () => S.applyControl(id, 'focusMode', 'continuous')));
        const real = any.filter(Boolean);
        out.push(real.length ? h('div', { class: 'sec-body', style: { padding: 0 } }, ...real) : note(t('cam.noControls')));
        if (st.width) out.push(note(`${st.width}×${st.height} @ ${Math.round(st.frameRate || 0)} fps`));
      }
      return out;
    };
    const fs = S.get('file');
    return this.body(
      ...camBlock('face'),
      ...camBlock('book'),
      app.caps.concurrentCameras === false ? note(t('warn.noConcurrent'), 'warn') : null,
      note(t('src.altHelp')),
      h('h4', { style: { margin: '8px 0 0' } }, t('src.screen') + ' — ' + t('status.' + S.get('screen').status)),
      app.caps.getDisplayMedia
        ? h('div', { class: 'btns' }, S.isLive('screen') ? btn(t('src.stop'), () => S.stop('screen')) : btn(t('src.shareScreen'), () => app.ui.activateSource('screen', { start: true }), 'pri'), S.isLive('screen') ? btn(t('src.change'), () => S.startScreen()) : null)
        : note(t('screen.unsupported'), 'warn'),
      note(t('screen.help')),
      h('h4', { style: { margin: '8px 0 0' } }, t('src.file')),
      note(app.project.file.assetId ? `${app.project.file.name} (${app.project.file.kind}${fs.pages ? ', ' + fs.pages + ' ' + t('pages') : ''})` : t('file.none')),
      h('div', { class: 'btns' },
        btn(t('file.load'), async () => { const f = await pickFile('image/*,video/*,application/pdf,.pdf'); if (f && await S.loadFile(f)) app.ui.setVisible('file', true); }, 'pri'),
        app.project.file.kind === 'pdf' ? btn(t('file.pdfToReader'), async () => { const a = await assets.get(app.project.file.assetId); if (a) await this.loadPdfText(a.blob, a.name); }) : null),
    );
  }

  // ================= Ses =================
  sec_audio() {
    const t = app.t, A = app.audio, a = app.settings.audio;
    return this.body(
      row(t('status'), h('span', { class: A.status === 'live' ? 'ok' : A.status === 'error' ? 'no' : '' }, t('status.' + A.status) + (A.deviceLabel ? ' — ' + A.deviceLabel : ''))),
      A.error ? note(A.error, 'err') : null,
      h('div', { class: 'btns' },
        A.status === 'live' ? btn(t('src.stop'), () => A.stop()) : btn(t('audio.start'), () => A.start(), 'pri'),
        btn(t('audio.test'), () => A.test()),
        btn(a.enabled ? t('audio.mute') : t('audio.unmute'), () => app.ui.toggleMic())),
      row(t('src.device'), h('select', { onchange: (e) => { app.setSetting('audio.deviceId', e.target.value); A.start(e.target.value); } },
        h('option', { value: '' }, t('audio.default')),
        app.sources.devices.audio.map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === a.deviceId }, d.label || `${t('src.mic')} ${i + 1}`)))),
      row(t('audio.gain'), ...slider({ min: 0, max: 4, step: 0.05, value: a.gain, fmt: (v) => (20 * Math.log10(v || 0.0001)).toFixed(1) + ' dB', onInput: (v) => A.setGain(v) })),
      chk(t('audio.ns'), a.ns, (v) => A.setProcessing('ns', v)),
      chk(t('audio.ec'), a.ec, (v) => A.setProcessing('ec', v)),
      chk(t('audio.agc'), a.agc, (v) => A.setProcessing('agc', v)),
      note(t('audio.natural')),
      chk(t('audio.monitor'), a.monitor, (v) => A.setMonitor(v)),
      note(t('audio.monitorWarn'), 'warn'),
      row(t('audio.route'), seg([['webaudio', t('audio.route.webaudio')], ['direct', t('audio.route.direct')]], a.route, (v) => { app.setSetting('audio.route', v); this.render(); })),
      note(t('audio.routeHelp')),
    );
  }

  // ================= Kayıt =================
  sec_rec() {
    const t = app.t, s = app.settings, c = app.caps;
    const fmts = [['auto', t('rec.auto')], ['mp4', 'MP4' + (c.mp4 ? '' : ' ✕')], ['webm', 'WebM' + (c.webm ? '' : ' ✕')]];
    const locked = app.rec.active;
    return this.body(
      locked ? note(t('rec.lockedWhileRec'), 'warn') : null,
      row(t('rec.res'), seg([['720', '720p'], ['1080', '1080p']], s.res, (v) => { if (!locked) { app.setSetting('res', v); this.render(); } })),
      note(t('rec.resNow', { w: app.comp.canvas.width, h: app.comp.canvas.height })),
      row(t('rec.fps'), seg([[30, '30'], [60, '60']], s.fps, (v) => { if (!locked) { app.setSetting('fps', v); this.render(); } })),
      s.fps === 60 ? note(t('rec.fps60'), 'warn') : null,
      row(t('rec.format'), seg(fmts, s.format, (v) => { if (!locked) { app.setSetting('format', v); this.render(); } })),
      note(c.videoTypes.length ? t('rec.supported') + ': ' + c.videoTypes.map((x) => x.mime).join(', ') : t('rec.noTypes'), c.videoTypes.length ? '' : 'warn'),
      !c.mp4 ? note(t('rec.noMp4'), 'warn') : null,
      row(t('rec.sepAudio'), seg([['wav', 'WAV'], ['compressed', t('rec.compressed')], ['off', t('off')]], s.separateAudio, (v) => { app.setSetting('separateAudio', v); this.render(); })),
      note(t('rec.sepAudioHelp')),
      row(t('rec.countdown'), seg([[0, t('off')], [3, '3 sn'], [5, '5 sn']], s.countdown, (v) => { app.setSetting('countdown', v); this.render(); })),
      chk(t('rec.lowPerf'), s.lowPerf, (v) => { if (!locked) app.setSetting('lowPerf', v); }),
      note(t('rec.memory')),
      btn(t('lib.recordings'), () => openLibrary('recs')),
    );
  }

  // ================= Okuyucu =================
  async loadTextFile(f) {
    const text = await f.text();
    const r = app.project.reader;
    r.text = text; r.title = f.name; r.marks = []; r.objects = [];
    app.scenes.changed('reader-text');
    app.ui.setVisible('reader', true);
    this.render();
  }
  async loadPdfText(blob, name) {
    app.ui.toast(app.t('reader.extracting'), 'info');
    try {
      const text = await extractText(blob);
      if (!text.trim()) { app.ui.toast(app.t('reader.noPdfText'), 'warn', 7000); return; }
      const r = app.project.reader;
      r.text = text; r.title = name; r.marks = []; r.objects = [];
      app.scenes.changed('reader-text');
      app.ui.setVisible('reader', true);
      this.render();
    } catch (e) { app.ui.toast(app.t('err.file') + ': ' + e.message, 'error'); }
  }
  sec_reader() {
    const t = app.t, r = app.project.reader, st = r.settings;
    const ch = () => { app.scenes.changed('reader'); };
    const ta = (key, ph) => {
      const el = h('textarea', { class: 'field', dir: 'auto', placeholder: ph, rows: 6 });
      el.value = r[key] || '';
      let tm;
      el.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { if (key === 'text' && r.marks.length && !confirmShift(r, el.value)) r.marks = []; r[key] = el.value; ch(); }, 400); });
      return el;
    };
    return this.body(
      note(t('reader.help')),
      h('div', { class: 'btns' },
        btn(t('reader.loadTxt'), async () => { const f = await pickFile('.txt,text/plain'); if (f) this.loadTextFile(f); }),
        btn(t('reader.loadPdf'), async () => { const f = await pickFile('application/pdf,.pdf'); if (f) this.loadPdfText(f, f.name); }),
        btn(t('reader.show'), () => app.ui.setVisible('reader', true), 'pri')),
      h('label', { class: 'note' }, t('reader.text')),
      ta('text', t('reader.paste')),
      row(t('reader.side'), seg([['none', t('off')], ['explanation', t('reader.explanation')], ['notes', t('reader.notes')]], r.side, (v) => { r.side = v; ch(); this.render(); })),
      r.side === 'explanation' ? ta('explanation', t('reader.explanationPh')) : null,
      r.side === 'notes' ? ta('notes', t('reader.notesPh')) : null,
      row(t('reader.fontSize'), ...slider({ min: 20, max: 120, step: 1, value: st.fontSize, onInput: (v) => { st.fontSize = v; }, onChange: ch })),
      row(t('reader.lineHeight'), ...slider({ min: 1, max: 2.6, step: 0.05, value: st.lineHeight, fmt: (v) => v.toFixed(2), onInput: (v) => { st.lineHeight = v; }, onChange: ch })),
      row(t('style.font'), h('select', { onchange: (e) => { st.font = e.target.value; ch(); } }, Object.keys(FONTS).map((f) => h('option', { value: f, selected: st.font === f }, t('font.' + f))))),
      row(t('reader.fg'), color(st.fg, (v) => { st.fg = v; ch(); })),
      row(t('reader.bg'), color(st.bg, (v) => { st.bg = v; ch(); })),
      h('div', { class: 'btns' },
        btn(t('reader.preset.dark'), () => { Object.assign(st, { fg: '#e5e7eb', bg: '#0f172a' }); ch(); this.render(); }),
        btn(t('reader.preset.paper'), () => { Object.assign(st, { fg: '#1f2937', bg: '#fbf7ee' }); ch(); this.render(); }),
        btn(t('reader.preset.contrast'), () => { Object.assign(st, { fg: '#ffffff', bg: '#000000' }); ch(); this.render(); })),
      row(t('reader.markColor'), color(st.markColor, (v) => { st.markColor = v; app.saveSettings(); ch(); })),
      note(t('reader.markHelp')),
      h('div', { class: 'btns' }, ...['hl', 'sent', 'ul', 'zoom'].map((m) => btn(t('reader.mark.' + m), () => { app.state.readerMark = app.state.readerMark === m ? null : m; app.stage.renderChrome(); this.render(); }, app.state.readerMark === m ? 'on' : '')),
        btn(t('reader.clearMarks'), async () => { if (await app.ui.confirm(t('reader.clearMarksConfirm'))) app.reader.clearMarks(); })),
    );
  }

  // ================= Tahta =================
  sec_board() {
    const t = app.t, b = app.project.boards, pg = b.pages[b.current];
    const ch = (w = 'board') => app.scenes.changed(w);
    return this.body(
      row(t('board.page'), h('span', null, `${b.current + 1} / ${b.pages.length}`), btn('‹', () => app.ui.boardPage(-1)), btn('›', () => app.ui.boardPage(1))),
      h('div', { class: 'btns' },
        btn(t('board.addPage'), () => { b.pages.splice(b.current + 1, 0, newBoardPage(b.pages.length + 1)); b.current++; ch('boardpage'); }),
        btn(t('board.dupPage'), () => { const c = JSON.parse(JSON.stringify(pg)); c.id = 'pg' + uid(); c.objects.forEach((o) => { o.id = uid('o'); }); b.pages.splice(b.current + 1, 0, c); b.current++; ch('boardpage'); }),
        btn(t('board.delPage'), async () => { if (b.pages.length > 1 && await app.ui.confirm(t('board.delConfirm'), { danger: true, ok: t('delete') })) { b.pages.splice(b.current, 1); b.current = Math.max(0, b.current - 1); ch('boardpage'); } }, 'danger')),
      row(t('board.bg'), color(pg.bg.color, (v) => { pg.bg.color = v; ch(); })),
      h('div', { class: 'btns' }, [['#f8fafc', t('board.white')], ['#0b1220', t('board.black')], ['#14532d', t('board.green')], ['#fdf6e3', t('board.cream')]].map(([c, l]) => btn(l, () => { pg.bg.color = c; ch(); this.render(); }))),
      row(t('board.pattern'), seg([['plain', t('board.plain')], ['grid', t('board.grid')], ['lines', t('board.lines')], ['dots', t('board.dots')]], pg.bg.pattern, (v) => { pg.bg.pattern = v; ch(); this.render(); })),
      h('div', { class: 'btns' },
        btn(t('board.addImage'), () => this.addBoardImage(), 'pri'),
        btn(t('board.addText'), () => { app.ui.toolbar.setTool('text'); app.ui.toast(app.t('board.tapToText'), 'info'); }),
        btn(t('board.exportPng'), () => this.exportBoardPng()),
        btn(t('win.resetView'), () => app.comp.resetView('board', app.scenes.win('board')))),
      note(t('board.help')),
    );
  }
  async addBoardImage() {
    const f = await pickFile('image/*');
    if (!f) return;
    const rec = await assets.add(f, f.name);
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {});
    setImageSource(rec.id, img);
    app.ui.setVisible('board', true);
    const target = app.comp.templateTarget();
    const v = target.view;
    const k = Math.min((v.w * 0.6) / img.naturalWidth, (v.h * 0.6) / img.naturalHeight);
    app.draw.add(target.key, { type: 'image', assetId: rec.id, x: v.x + v.w / 2, y: v.y + v.h / 2, rot: 0, sx: 1, sy: 1, w: img.naturalWidth * k, h: img.naturalHeight * k, style: { opacity: 1 } }, { temp: false, select: true });
    app.ui.toolbar.setTool('select');
    app.draw.sel = { key: target.key, ids: new Set([app.draw.objects(target.key).at(-1).id]) };
    app.emit('selection');
  }
  async exportBoardPng() {
    const b = app.project.boards, pg = b.pages[b.current];
    const { drawObject, aabb, unionBox } = await import('../draw/objects.js');
    const box = unionBox(pg.objects.map((o) => aabb(o, pg.objects))) || { x0: 0, y0: 0, x1: 1080, y1: 1080 };
    const pad = 60, W = box.x1 - box.x0 + pad * 2, H = box.y1 - box.y0 + pad * 2;
    const k = Math.min(4, 4096 / Math.max(W, H), Math.max(1, 2000 / Math.max(W, H)));
    const c = document.createElement('canvas');
    c.width = Math.ceil(W * k); c.height = Math.ceil(H * k);
    const ctx = c.getContext('2d');
    ctx.fillStyle = pg.bg.color; ctx.fillRect(0, 0, c.width, c.height);
    const LM = [k, 0, 0, k, (pad - box.x0) * k, (pad - box.y0) * k];
    for (const o of pg.objects) drawObject(ctx, o, LM, pg.objects, Date.now());
    c.toBlob((blob) => downloadBlob(blob, `${app.project.name}-tahta-${b.current + 1}.png`), 'image/png');
  }

  // ================= Çizim =================
  sec_draw() {
    const t = app.t;
    return this.body(
      row(t('draw.target'), seg([['auto', t('draw.target.auto')], ['stage', t('draw.target.stage')]], app.settings.drawTarget, (v) => { app.setSetting('drawTarget', v); this.render(); })),
      note(t('draw.targetHelp')),
      chk(t('draw.penOnly'), app.settings.penOnly, (v) => app.setSetting('penOnly', v)),
      note(app.state.penSeen ? t('draw.penSeen') : t('draw.penHelp')),
      note(t('draw.gestures')),
      btn(t('tool.clear'), () => app.ui.clearDialog(), 'danger'),
    );
  }

  // ================= Çalışma =================
  sec_project() {
    const t = app.t;
    const info = h('div', { class: 'kv' }, h('span', { class: 'k' }, t('storage.used')), h('span', null, '…'));
    storageInfo().then((s) => {
      info.replaceChildren(
        h('span', { class: 'k' }, t('storage.used')), h('span', null, fmtBytes(s.usage)),
        h('span', { class: 'k' }, t('storage.quota')), h('span', null, fmtBytes(s.quota)),
        h('span', { class: 'k' }, t('storage.persisted')), h('span', { class: s.persisted ? 'ok' : 'mid' }, s.persisted ? t('yes') : t('no')));
    });
    return this.body(
      row(t('project.name'), h('input', { class: 'field', value: app.project.name, onchange: (e) => { app.project.name = e.target.value || app.project.name; app.scenes.changed('name'); } })),
      h('div', { class: 'btns' },
        btn(t('lib.title'), () => openLibrary('projects'), 'pri'),
        btn(t('project.new'), () => app.newProject()),
        btn(t('project.duplicate'), () => app.duplicateProject()),
        btn(t('project.export'), () => app.exportProject()),
        btn(t('project.import'), () => app.importProject())),
      info,
      h('div', { class: 'btns' }, btn(t('storage.persist'), async () => { const ok = await requestPersist(); app.ui.toast(t(ok ? 'storage.persistOk' : 'storage.persistNo'), ok ? 'info' : 'warn', 6000); this.render(); })),
      note(t('storage.warning'), 'warn'),
    );
  }

  // ================= Uygulama =================
  sec_app() {
    const t = app.t, c = app.caps;
    const yn = (v, okText, noText) => h('span', { class: v === true ? 'ok' : v === false ? 'no' : 'mid' }, v === true ? (okText || t('yes')) : v === false ? (noText || t('no')) : t('unknown'));
    const rows = [
      ['caps.secure', c.secure], ['caps.camera', c.getUserMedia], ['caps.screen', c.getDisplayMedia], ['caps.recorder', c.mediaRecorder],
      ['caps.canvasCapture', c.canvasCapture], ['caps.mp4', c.mp4], ['caps.webm', c.webm], ['caps.worklet', c.audioWorklet],
      ['caps.idb', c.indexedDB], ['caps.fullscreen', c.fullscreen], ['caps.concurrent', c.concurrentCameras], ['caps.wakeLock', c.wakeLock],
      ['caps.webCodecs', c.webCodecs], ['caps.standalone', c.standalone],
    ];
    return this.body(
      row(t('app.lang'), seg([['tr', 'Türkçe'], ['en', 'English']], app.settings.lang, (v) => { app.setSetting('lang', v); })),
      row(t('app.theme'), seg([['dark', t('app.dark')], ['light', t('app.light')]], app.settings.theme, (v) => { app.setSetting('theme', v); this.render(); })),
      h('h4', { style: { margin: '6px 0 0' } }, t('caps.title')),
      h('div', { class: 'kv' }, ...rows.flatMap(([k, v]) => [h('span', { class: 'k' }, t(k)), yn(v)])),
      !c.secure ? note(t('caps.needHttps'), 'err') : null,
      note(c.ios ? t('caps.iosNote') : t('caps.desktopNote')),
      note(t('app.install')),
      h('p', { class: 'note', style: { margin: '6px 0 0', fontStyle: 'italic' } }, t('slogan')),
    );
  }
}

/** Metin değişince eski kelime dizinli işaretler kayabilir: sadece sona ekleme ise koru */
function confirmShift(r, newText) { return newText.startsWith(r.text); }
