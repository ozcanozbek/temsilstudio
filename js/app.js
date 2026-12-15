// Uygulama çekirdeği: tek paylaşılan durum nesnesi ve kalıcı ayarlar.
import { Emitter, deepCopy } from './util.js';

const SETTINGS_KEY = 'temsil-studio.settings.v1';

export const DEFAULT_STYLES = {
  pen: { color: '#2dd4bf', width: 6, opacity: 1, dash: 'solid' },
  highlighter: { color: '#facc15', width: 26, opacity: 0.35, dash: 'solid' },
  line: { color: '#f8fafc', width: 6, opacity: 1, dash: 'solid' },
  arrow: { color: '#f43f5e', width: 7, opacity: 1, dash: 'solid' },
  darrow: { color: '#f43f5e', width: 7, opacity: 1, dash: 'solid' },
  curvearrow: { color: '#f43f5e', width: 7, opacity: 1, dash: 'solid' },
  rect: { color: '#38bdf8', width: 5, opacity: 1, dash: 'solid', fill: '' },
  rrect: { color: '#38bdf8', width: 5, opacity: 1, dash: 'solid', fill: '' },
  circle: { color: '#a78bfa', width: 5, opacity: 1, dash: 'solid', fill: '' },
  ellipse: { color: '#a78bfa', width: 5, opacity: 1, dash: 'solid', fill: '' },
  diamond: { color: '#fb923c', width: 5, opacity: 1, dash: 'solid', fill: '' },
  underline: { color: '#facc15', width: 6, opacity: 1, dash: 'solid' },
  connector: { color: '#e2e8f0', width: 5, opacity: 1, dash: 'solid' },
  text: { color: '#f8fafc', width: 2, opacity: 1, fontSize: 56, font: 'sans', fill: '' },
};

export const DEFAULT_SETTINGS = {
  lang: 'tr',
  theme: 'dark',
  res: '1080',
  fps: 30,
  format: 'auto',
  separateAudio: 'wav',
  countdown: 3,
  audio: { deviceId: '', gain: 1, ns: false, ec: false, agc: false, monitor: false, route: 'webaudio', enabled: true },
  cam: { face: { deviceId: '', res: '1080' }, book: { deviceId: '', res: '1080' } },
  safe: { show: true, include: false, top: 12, bottom: 22, left: 3, right: 15, onlyVertical: true },
  tool: 'pen',
  styles: DEFAULT_STYLES,
  temp: { on: false, secs: 4 },
  drawTarget: 'auto',
  penOnly: true,
  lowPerf: false,
  lastProject: null,
  mode: 'prep',
  open: {},
};

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
  const out = Array.isArray(base) ? [] : { ...base };
  for (const k of Object.keys(over)) {
    out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) && base[k] !== null ? merge(base[k], over[k]) : over[k];
  }
  return out;
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return merge(deepCopy(DEFAULT_SETTINGS), JSON.parse(raw));
  } catch { /* bozuk ayar */ }
  return deepCopy(DEFAULT_SETTINGS);
}

class App extends Emitter {
  constructor() {
    super();
    this.settings = loadSettings();
    this.caps = null;
    this.project = null;
    // modüller main.js tarafından bağlanır
    this.sources = null; this.audio = null; this.comp = null; this.draw = null;
    this.rec = null; this.ui = null; this.scenes = null; this.stage = null; this.reader = null;
    this.state = { activeWin: null, readerMark: null, recording: false, penSeen: false };
    this._saveT = null;
  }
  saveSettings() {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => {
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* kota */ }
    }, 200);
  }
  setSetting(path, value) {
    const parts = path.split('.');
    let o = this.settings;
    for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]] ??= {};
    o[parts.at(-1)] = value;
    this.saveSettings();
    this.emit('settings', path, value);
  }
}

export const app = new App();
window.__temsil = app; // hata ayıklama ve testler için
