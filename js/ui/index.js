// Arayüz denetleyicisi: üst/alt çubuk, modlar, kaynak düğmeleri, kayıt kontrolleri, kısayollar
import { app } from '../app.js';
import { h, $, fmtTime, pickFile } from '../util.js';
import { icon } from './icons.js';
import { toast, modal, confirmDlg, promptDlg, countdown } from './dialogs.js';
import { Toolbar, closePop, openPop } from './toolbar.js';
import { Panels } from './panels.js';
import { openLibrary, showRecording } from './library.js';
import { ASPECTS, contentRect, newBoardPage } from '../project.js';

const SRC_BTNS = ['face', 'book', 'screen', 'board', 'reader', 'file'];

export class UI {
  constructor() {
    this.toast = toast; this.modal = modal; this.confirm = confirmDlg; this.prompt = promptDlg; this.countdown = countdown;
  }

  init() {
    this.toolbar = new Toolbar($('#toolbar'));
    this.panels = new Panels($('#drawer'));
    this.initTop();
    this.renderBottom();
    this.applyMode(app.settings.mode, true);
    this.applyTheme();
    this.bindKeys();
    app.on('source', () => this.renderBottom());
    app.on('audio', () => this.renderBottom());
    app.on('rec', (ev, rec) => {
      this.renderBottom(); this.renderDock();
      if (ev === 'stop' && rec) showRecording(rec);
    });
    app.on('project', (what) => {
      if (['scene', 'aspect', 'name', 'open'].includes(what)) this.renderTop();
      if (['scene', 'aspect', 'open', 'layout', 'winprop'].includes(what)) this.renderBottom();
    });
    app.on('saved', () => { const d = $('#saveDot'); d.classList.add('ok'); d.title = app.t('saved'); clearTimeout(this._sd); this._sd = setTimeout(() => d.classList.remove('ok'), 1200); });
    app.on('settings', (p) => {
      if (p === 'lang') { this.renderTop(); this.renderBottom(); this.toolbar.render(); this.panels.render(); app.stage.renderChrome(); document.documentElement.lang = app.settings.lang; }
      if (p === 'theme') this.applyTheme();
    });
    // kare başına hafif güncellemeler (ölçer, süre)
    app.comp.frameHooks.add(() => this.frameUpdate());
    document.addEventListener('fullscreenchange', () => this.renderTop());
    document.addEventListener('webkitfullscreenchange', () => this.renderTop());
  }

  applyTheme() { document.documentElement.dataset.theme = app.settings.theme; }

  // ---------------- Üst çubuk ----------------
  initTop() {
    $('#projName').addEventListener('click', () => openLibrary());
    $('#aspectSel').addEventListener('change', (e) => { app.scenes.setAspect(e.target.value); });
    $('#sceneSel').addEventListener('change', (e) => app.scenes.switchTo(e.target.value));
    $('#fullBtn').addEventListener('click', () => this.toggleFullscreen());
    $('#setBtn').addEventListener('click', () => this.panels.toggle());
    $('#setBtn').innerHTML = icon('settings');
    this.renderTop();
  }
  renderTop() {
    if (!app.project) return;
    $('#projName').textContent = app.project.name;
    $('#projName').title = app.t('lib.title');
    const as = $('#aspectSel');
    as.replaceChildren(...Object.keys(ASPECTS).map((k) => h('option', { value: k, selected: k === app.project.aspect }, window.innerWidth < 760 ? k : `${k} ${app.t('aspect.' + k)}`)));
    const ss = $('#sceneSel');
    ss.replaceChildren(...app.project.scenes.map((s) => h('option', { value: s.id, selected: s.id === app.project.sceneId }, app.scenes.sceneName(s))));
    const fs = this.isFullscreen();
    $('#fullBtn').innerHTML = icon(fs ? 'exitFull' : 'fullscreen');
    $('#fullBtn').title = app.t(fs ? 'full.exit' : 'full.enter');
    $('#setBtn').title = app.t('settings');
  }

  // ---------------- Tam ekran ----------------
  isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement) || document.body.classList.contains('expanded'); }
  async toggleFullscreen() {
    const de = document.documentElement;
    if (this.isFullscreen()) {
      document.body.classList.remove('expanded');
      try { if (document.fullscreenElement) await document.exitFullscreen(); else if (document.webkitFullscreenElement) document.webkitExitFullscreen(); } catch { /* */ }
    } else if (de.requestFullscreen || de.webkitRequestFullscreen) {
      try { await (de.requestFullscreen ? de.requestFullscreen({ navigationUI: 'hide' }) : de.webkitRequestFullscreen()); } catch {
        document.body.classList.add('expanded'); // uygulama içi genişletilmiş görünüm
      }
    } else {
      document.body.classList.add('expanded');
      if (!this._fsHint) { this._fsHint = true; toast(app.t('full.fallback'), 'info', 6000); }
    }
    // akışlar yeniden başlatılmaz; yalnızca sahne yeniden sığdırılır
    setTimeout(() => { app.stage.fit(); this.renderTop(); }, 150);
  }

  // ---------------- Modlar ----------------
  applyMode(mode, initial = false) {
    app.settings.mode = mode;
    app.saveSettings();
    document.body.classList.remove('mode-prep', 'mode-live', 'mode-broadcast');
    document.body.classList.add('mode-' + mode);
    if (mode !== 'prep' && !initial) this.panels.close();
    closePop();
    $('#toolbar').classList.toggle('collapsed', mode === 'broadcast' && !this.dockTools);
    this.renderBottom();
    this.renderDock();
    app.emit('mode', mode);
    setTimeout(() => app.stage?.fit(), 50);
  }
  setMode(mode) { this.applyMode(mode); toast(app.t('mode.' + mode + '.hint'), 'info', 3000); }

  renderDock() {
    const d = $('#miniDock');
    const on = app.settings.mode === 'broadcast';
    d.classList.toggle('hidden', !on);
    if (!on) return;
    const r = app.rec;
    d.replaceChildren(...[
      h('button', { class: 'ibtn' + (this.dockTools ? ' on' : ''), title: app.t('tool.style'), html: icon('pen'), onclick: () => { this.dockTools = !this.dockTools; $('#toolbar').classList.toggle('collapsed', !this.dockTools); this.renderDock(); setTimeout(() => app.stage.fit(), 30); } }),
      r.active ? h('button', { class: 'ibtn', title: app.t(r.paused ? 'rec.resume' : 'rec.pause'), html: icon(r.paused ? 'play' : 'pause'), onclick: () => (r.paused ? r.resume() : r.pause()) }) : null,
      h('button', { class: 'recbtn' + (r.active ? ' on' : ''), title: app.t(r.active ? 'rec.stop' : 'rec.start'), html: icon(r.active ? 'stop' : 'rec', 24), onclick: () => this.toggleRec() }),
      h('button', { class: 'ibtn', title: app.t('scene.quick'), html: icon('scenes'), onclick: (e) => this.scenePop(e.currentTarget) }),
      h('button', { class: 'ibtn', title: app.t('mode.exitBroadcast'), html: icon('prep'), onclick: () => this.setMode('live') }),
    ].filter(Boolean));
  }

  // ---------------- Alt çubuk ----------------
  srcState(id) {
    const s = app.sources.get(id);
    const win = app.scenes.win(id);
    const visible = win?.visible;
    let live = s.status === 'live';
    if (id === 'board') live = true;
    if (id === 'reader') live = !!app.project.reader.text;
    if (id === 'file') live = s.status === 'live';
    return { visible, live, status: s.status };
  }

  renderBottom() {
    const bb = $('#bottombar');
    if (!app.project) return;
    const t = app.t;
    const items = [];
    for (const id of SRC_BTNS) {
      if (id === 'file' && !app.project.file.assetId && app.caps.getDisplayMedia) continue;
      const st = this.srcState(id);
      const cls = ['sbtn', st.live ? 'live' : '', st.visible ? 'on' : '', st.status === 'error' ? 'err' : '', st.status === 'paused' ? 'paused' : ''].join(' ');
      const b = h('button', { class: cls, title: t('src.' + id) + ' — ' + t('src.tapHelp'), onclick: () => this.activateSource(id) },
        h('span', { class: 'st' }), h('span', { html: icon(id) }), h('span', { class: 'lbl' }, t('srcShort.' + id)));
      // uzun basma / sağ tık: kaynak ayarları
      let lp;
      b.addEventListener('pointerdown', () => { lp = setTimeout(() => { lp = 'done'; this.openSourceSettings(id); }, 550); });
      b.addEventListener('pointerup', () => { if (lp !== 'done') clearTimeout(lp); });
      b.addEventListener('pointerleave', () => { if (lp !== 'done') clearTimeout(lp); });
      b.addEventListener('click', (e) => { if (lp === 'done') { e.stopImmediatePropagation(); lp = null; } }, true);
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); this.openSourceSettings(id); });
      items.push(b);
    }
    items.push(h('div', { class: 'bsep' }));
    // mikrofon
    const a = app.audio;
    const micOn = app.settings.audio.enabled && a.status === 'live';
    const micBtn = h('button', { class: 'sbtn ' + (micOn ? 'on live' : a.status === 'error' ? 'err' : a.status === 'live' ? 'live' : ''), title: t('src.mic'), onclick: () => this.toggleMic() },
      h('span', { class: 'st' }), h('span', { html: icon(micOn || a.status !== 'live' && app.settings.audio.enabled ? 'mic' : 'micOff') }), h('span', { class: 'lbl' }, t('srcShort.mic')));
    micBtn.addEventListener('contextmenu', (e) => { e.preventDefault(); this.panels.open('audio'); });
    this.meterEl = h('i');
    items.push(micBtn, h('div', { class: 'meter', title: t('audio.level') }, this.meterEl));
    items.push(h('div', { class: 'bsep' }));
    // kayıt
    const r = app.rec;
    this.timeEl = h('span', { class: 'rtime' + (r.active ? ' on' : '') }, fmtTime(r.time()));
    const recItems = [];
    recItems.push(h('button', { class: 'recbtn' + (r.active ? ' on' : ''), disabled: r.starting, title: t(r.active ? 'rec.stop' : 'rec.start'), html: icon(r.active ? 'stop' : 'rec', 26), onclick: () => this.toggleRec() }));
    if (r.active) recItems.unshift(h('button', { class: 'sbtn', title: t(r.paused ? 'rec.resume' : 'rec.pause'), onclick: () => (r.paused ? r.resume() : r.pause()) }, h('span', { html: icon(r.paused ? 'play' : 'pause') }), h('span', { class: 'lbl' }, t(r.paused ? 'rec.resume' : 'rec.pause'))));
    recItems.push(this.timeEl);
    // sahne ve mod
    items.push(h('button', { class: 'sbtn', title: t('scene.quick'), 'data-pop-anchor': '1', onclick: (e) => this.scenePop(e.currentTarget) }, h('span', { html: icon('scenes') }), h('span', { class: 'lbl' }, t('srcShort.scene'))));
    const mode = app.settings.mode;
    items.push(h('button', { class: 'sbtn' + (mode === 'live' ? ' on' : ''), title: t('mode.live'), onclick: () => this.setMode(mode === 'live' ? 'prep' : 'live') }, h('span', { html: icon(mode === 'live' ? 'live' : 'prep') }), h('span', { class: 'lbl' }, t(mode === 'live' ? 'srcShort.live' : 'srcShort.prep'))));
    items.push(h('button', { class: 'sbtn', title: t('mode.broadcast'), onclick: () => this.setMode('broadcast') }, h('span', { html: icon('broadcast') }), h('span', { class: 'lbl' }, t('srcShort.broadcast'))));
    // kayıt düğmesi her zaman görünür kalsın: kaynaklar kaydırılabilir, kayıt bölümü sabit
    bb.replaceChildren(h('div', { class: 'bb-scroll' }, ...items), h('div', { class: 'bb-rec' }, ...recItems));
  }

  frameUpdate() {
    const a = app.audio;
    if (this.meterEl) this.meterEl.style.height = Math.round(a.level * 100) + '%';
    const r = app.rec;
    if (r.active && this.timeEl) {
      const txt = fmtTime(r.time());
      if (this.timeEl.textContent !== txt) this.timeEl.textContent = txt;
    }
    const badge = $('#recBadge');
    if (r.active) {
      badge.classList.remove('hidden');
      badge.classList.toggle('paused', r.paused);
      badge.querySelector('.t').textContent = (r.paused ? '❚❚ ' : '') + fmtTime(r.time());
    } else if (!badge.classList.contains('hidden')) badge.classList.add('hidden');
  }

  scenePop(anchor) {
    const strip = h('div', { class: 'scene-strip' }, app.project.scenes.map((s) => h('button', { class: s.id === app.project.sceneId ? 'on' : '', onclick: () => { app.scenes.switchTo(s.id); closePop(); } }, app.scenes.sceneName(s))));
    openPop(anchor, [h('h4', null, app.t('scene.quick')), strip, h('p', { class: 'note' }, app.t('scene.keepsMedia'))]);
  }

  async toggleRec() {
    const r = app.rec;
    if (r.active) await r.stop();
    else await r.start();
    this.renderBottom();
  }

  async toggleMic() {
    const a = app.audio;
    a.ensureCtx();
    if (a.status !== 'live') { app.setSetting('audio.enabled', true); await a.start(); a.setEnabled(true); return; }
    a.setEnabled(!app.settings.audio.enabled);
    this.renderBottom();
    toast(app.t(app.settings.audio.enabled ? 'audio.unmuted' : 'audio.muted'), 'info', 1500);
  }

  // ---------------- Kaynak etkinleştirme ----------------
  setVisible(id, on) {
    const win = app.scenes.win(id);
    if (win.visible === on) return;
    win.visible = on;
    if (on) {
      // pencere görünür alan dışındaysa veya çok küçükse makul bir yere koy
      const R = contentRect(app.scenes.layout, app.project.aspect);
      if (win.w < R.w * 0.05 || win.x > R.x + R.w || win.y > R.y + R.h) Object.assign(win, { x: R.x + R.w * 0.1, y: R.y + R.h * 0.1, w: R.w * 0.8, h: R.h * 0.45 });
      // yeni pencere öne gelsin; küçük yüz penceresi (köşe) yine en üstte kalsın
      const W = app.scenes.layout.windows;
      const faceSmall = W.face.visible && W.face.w < R.w * 0.6;
      if (id === 'face') win.z = Math.max(...Object.values(W).map((w) => w.z)) + 1;
      else {
        win.z = Math.max(...Object.entries(W).filter(([k]) => k !== id && !(k === 'face' && faceSmall)).map(([, w]) => w.z)) + 1;
        if (faceSmall && W.face.z <= win.z) W.face.z = win.z + 1;
      }
      app.state.activeWin = id;
    }
    app.scenes.changed('layout');
    if (!on) this.maybeRelease(id);
  }

  maybeRelease(id) {
    if ((id === 'face' || id === 'book' || id === 'screen') && !app.scenes.isUsedAnywhere(id) && app.sources.isLive(id)) {
      app.sources.stop(id);
      toast(app.t('src.released', { s: app.t('src.' + id) }), 'info', 2500);
    }
  }

  /**
   * @param {string} id kaynak
   * @param {{start?: boolean}} opt start: yer tutucuya/başlat düğmesine dokunuldu → hep başlat.
   *   Alt çubuktaki düğme (start yok): görünürse gizler (kaynak kapalı olsa bile), gizliyse gösterip başlatır.
   */
  async activateSource(id, opt = {}) {
    const s = app.sources.get(id);
    const win = app.scenes.win(id);
    if (id === 'face' || id === 'book') {
      if (!opt.start && win.visible) { this.setVisible(id, false); return; }
      if (s.status !== 'live') { this.setVisible(id, true); await app.sources.startCamera(id); return; }
      this.setVisible(id, !win.visible);
      return;
    }
    if (id === 'screen') {
      if (!app.caps.getDisplayMedia) {
        toast(app.t('screen.unsupported'), 'warn', 6000);
        return this.activateSource('file');
      }
      if (!opt.start && win.visible) { this.setVisible(id, false); return; }
      if (s.status !== 'live') { this.setVisible(id, true); await app.sources.startScreen(); return; }
      this.setVisible(id, !win.visible);
      return;
    }
    if (id === 'file') {
      if (!app.project.file.assetId || s.status === 'error') {
        const f = await pickFile('image/*,video/*,application/pdf,.pdf,text/plain,.txt');
        if (!f) return;
        if (/\.txt$/i.test(f.name) || f.type === 'text/plain') { await this.panels.loadTextFile(f); return; }
        if (await app.sources.loadFile(f)) this.setVisible('file', true);
        return;
      }
      this.setVisible(id, !win.visible);
      return;
    }
    if (id === 'reader' && !app.project.reader.text && !win.visible) { this.setVisible(id, true); this.panels.open('reader'); return; }
    this.setVisible(id, !win.visible);
  }

  openSourceSettings(id) {
    if (id === 'reader') return this.panels.open('reader');
    if (id === 'board') return this.panels.open('board');
    this.panels.open('sources');
  }

  // ---------------- Tahta sayfaları ----------------
  boardPage(delta) {
    const b = app.project.boards;
    app.draw.clearSelection();
    const n = b.current + delta;
    if (n >= b.pages.length) {
      b.pages.push(newBoardPage(b.pages.length + 1));
      toast(app.t('board.pageAdded'), 'info', 1500);
    }
    b.current = Math.max(0, Math.min(b.pages.length - 1, n));
    app.scenes.changed('boardpage');
  }

  async clearDialog() {
    const d = app.draw;
    const stageKey = d.stageKey();
    const content = ['board', 'reader', 'file', 'book', 'face', 'screen'].map((id) => (app.scenes.win(id).visible ? app.sources.contentLayerKey(id) : null)).filter(Boolean);
    const all = [stageKey, ...content];
    const v = await modal({
      title: app.t('clear.title'),
      body: h('p', { class: 'note' }, app.t('clear.help')),
      buttons: [
        { label: app.t('cancel'), value: null },
        { label: app.t('clear.stage'), value: 'stage', cls: '' },
        { label: app.t('clear.all'), value: 'all', cls: 'danger' },
      ],
    });
    if (v === 'stage') d.clearLayers([stageKey]);
    else if (v === 'all') d.clearLayers(all);
  }

  // ---------------- Klavye kısayolları ----------------
  bindKeys() {
    document.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea, select, [contenteditable]')) return;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) app.draw.redo(); else app.draw.undo(); return; }
      if (mod && k === 'y') { e.preventDefault(); app.draw.redo(); return; }
      if (mod && k === 'd') { e.preventDefault(); app.draw.duplicateSelected(); return; }
      if (mod) return;
      if ((k === 'delete' || k === 'backspace') && app.draw.sel) { e.preventDefault(); app.draw.deleteSelected(); return; }
      if (k === 'escape') { app.draw.clearSelection(); closePop(); return; }
      const map = { p: 'pen', h: 'highlighter', a: 'arrow', l: 'line', r: 'rect', o: 'ellipse', t: 'text', e: 'eraser', v: 'select', m: 'move', ' ': 'hand', x: 'laser', u: 'underline', c: 'connector' };
      if (map[k] && !(k === ' ' && e.repeat)) { e.preventDefault(); this.toolbar.setTool(map[k]); return; }
      if (/^[1-9]$/.test(k)) { const s = app.project.scenes[+k - 1]; if (s) app.scenes.switchTo(s.id); return; }
      if (k === 'f') this.toggleFullscreen();
      if (k === 'b') this.setMode(app.settings.mode === 'broadcast' ? 'live' : 'broadcast');
    });
  }
}
