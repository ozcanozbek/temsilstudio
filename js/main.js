// Temsil Studio — açılış
import { app } from './app.js';
import { detectCaps } from './caps.js';
import { makeT } from './i18n.js';
import { db, assets, requestPersist } from './db.js';
import { SourceManager } from './sources.js';
import { AudioManager } from './audio.js';
import { Reader } from './reader.js';
import { DrawEngine } from './draw/engine.js';
import { SceneManager, newProject, normalizeProject } from './project.js';
import { Compositor } from './compositor.js';
import { Stage } from './stage.js';
import { Recorder, recoverOrphans } from './recorder.js';
import { UI } from './ui/index.js';
import { setImageSource } from './draw/objects.js';
import { $, deepCopy, uid, downloadBlob, pickFile, blobToDataURL, dataURLToBlob } from './util.js';

app.t = makeT(() => app.settings.lang);

function collectAssetIds(p) {
  const ids = new Set();
  JSON.stringify(p, (k, v) => { if (k === 'assetId' && v) ids.add(v); return v; });
  return ids;
}

async function preloadImages(p) {
  const ids = collectAssetIds(p);
  ids.delete(p.file?.assetId);
  await Promise.all(Array.from(ids).map(async (id) => {
    try {
      const a = await assets.get(id);
      if (!a || !a.type.startsWith('image/')) return;
      const img = new Image();
      img.src = URL.createObjectURL(a.blob);
      await img.decode().catch(() => {});
      setImageSource(id, img);
    } catch { /* yok */ }
  }));
}

async function setProject(p, isNew = false) {
  app.draw.clearSelection();
  app.draw.undoStack.length = 0; app.draw.redoStack.length = 0;
  app.project = normalizeProject(p);
  app.settings.lastProject = p.id;
  app.saveSettings();
  app.scenes.layout; // geçerli düzeni üret
  app.comp?.resize();
  await preloadImages(app.project);
  await app.sources.openFileAsset();
  if (isNew) await app.scenes.saveNow();
  app.emit('project', 'open');
}

// ----- çalışma işlemleri (arayüz tarafından kullanılır) -----
app.openProject = async (id) => {
  if (app.rec.active) { app.ui.toast(app.t('rec.busy'), 'warn'); return; }
  await app.scenes.saveNow();
  const p = await db.get('projects', id);
  if (p) await setProject(p);
};
app.newProject = async () => {
  if (app.rec.active) { app.ui.toast(app.t('rec.busy'), 'warn'); return; }
  const name = await app.ui.prompt({ title: app.t('project.new'), value: app.t('project.defaultName') });
  if (name === null) return;
  await app.scenes.saveNow();
  const p = newProject(name || app.t('project.defaultName'));
  p.aspect = app.project?.aspect || p.aspect;
  await setProject(p, true);
};
app.duplicateProject = async (id) => {
  const src = id ? await db.get('projects', id) : deepCopy(app.project);
  if (!src) return;
  const c = deepCopy(src);
  c.id = uid('p'); c.name = src.name + ' (' + app.t('copy') + ')'; c.created = c.updated = Date.now();
  await db.put('projects', c);
  app.ui.toast(app.t('project.duplicated'), 'info');
};
app.deleteProject = async (id) => {
  const p = await db.get('projects', id);
  if (!p) return;
  await db.del('projects', id);
  // başka çalışmanın kullanmadığı varlıkları sil
  const others = await db.all('projects');
  const used = new Set();
  others.forEach((o) => collectAssetIds(o).forEach((x) => used.add(x)));
  for (const a of collectAssetIds(p)) if (!used.has(a)) await assets.del(a);
};
app.exportProject = async (p = app.project) => {
  if (p === app.project) await app.scenes.saveNow();
  const data = { format: 'temsil-studio', version: 1, exported: new Date().toISOString(), project: p, assets: {} };
  for (const id of collectAssetIds(p)) {
    const a = await assets.get(id);
    if (a) data.assets[id] = { name: a.name, type: a.type, data: await blobToDataURL(a.blob) };
  }
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  downloadBlob(blob, `${p.name.replace(/[\\/:*?"<>|]+/g, '-')}.temsil.json`);
};
app.importProject = async () => {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.format !== 'temsil-studio' || !data.project) throw new Error(app.t('err.notProject'));
    for (const [id, a] of Object.entries(data.assets || {})) {
      if (!(await assets.get(id))) await assets.add(await dataURLToBlob(a.data), a.name, id);
    }
    const p = data.project;
    p.id = uid('p'); p.name = p.name + ' (' + app.t('imported') + ')'; p.updated = Date.now();
    await db.put('projects', p);
    if (!app.rec.active) await setProject(p);
    app.ui.toast(app.t('project.importedOk'), 'info');
  } catch (e) {
    app.ui.toast(app.t('err.import') + ': ' + e.message, 'error', 7000);
  }
};

async function boot() {
  app.caps = detectCaps();
  if (app.caps.ios) document.documentElement.classList.add('ios');
  document.documentElement.lang = app.settings.lang;
  app.sources = new SourceManager();
  app.audio = new AudioManager();
  app.reader = new Reader();
  app.draw = new DrawEngine();
  app.scenes = new SceneManager();
  app.rec = new Recorder();
  app.ui = new UI();

  let p = null;
  try {
    await db.open();
    if (app.settings.lastProject) p = await db.get('projects', app.settings.lastProject);
    if (!p) { const all = await db.all('projects'); p = all.sort((a, b) => b.updated - a.updated)[0]; }
  } catch (e) {
    console.error(e);
    app.caps.indexedDB = false;
  }
  const isNew = !p;
  if (!p) p = newProject(app.t('project.defaultName'));
  app.project = normalizeProject(p);
  app.scenes.layout;

  app.comp = new Compositor($('#out'), $('#overlay'));
  app.stage = new Stage($('#stageWrap'));
  app.ui.init();
  await setProject(app.project, isNew);
  app.stage.fit();
  app.stage.renderChrome();
  app.comp.start();

  // uyarılar
  if (!app.caps.secure) app.ui.toast(app.t('caps.needHttps'), 'error', 12000);
  if (!app.caps.indexedDB) app.ui.toast(app.t('err.noIdb'), 'error', 12000);
  if (!app.caps.canRecord) app.ui.toast(app.t('err.noRecorder'), 'warn', 9000);

  // yarım kalan kayıtları kurtar
  try {
    const rec = await recoverOrphans();
    if (rec.length) app.ui.toast(app.t('rec.recovered', { n: rec.length }), 'info', 8000);
  } catch (e) { console.warn(e); }

  requestPersist();
  app.sources.listDevices();

  // sekme kapanırken kayıt uyarısı
  window.addEventListener('beforeunload', (e) => {
    app.scenes.saveNow();
    if (app.rec.active) { e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) app.scenes.saveNow(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
    navigator.serviceWorker?.register('sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('SW', e));
  }
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', `<div style="position:fixed;inset:auto 10px 10px 10px;background:#7f1d1d;color:#fff;padding:12px;border-radius:10px;z-index:999">Temsil Studio başlatılamadı: ${String(e.message || e).replace(/</g, '&lt;')}</div>`);
});
