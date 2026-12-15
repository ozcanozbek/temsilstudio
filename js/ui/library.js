// Çalışma ve kayıt arşivi
import { app } from '../app.js';
import { h, fmtBytes, fmtTime, downloadBlob } from '../util.js';
import { db, storageInfo, requestPersist } from '../db.js';
import { modal } from './dialogs.js';

const safeName = (s) => String(s || 'kayit').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80);

export async function openLibrary(tab = 'projects') {
  const t = app.t;
  const body = h('div', { class: 'modal-b', style: { padding: 0 } });
  const tabs = h('div', { class: 'seg' });
  let cur = tab;
  const render = async () => {
    tabs.replaceChildren(...[['projects', t('lib.projects')], ['recs', t('lib.recordings')], ['storage', t('lib.storage')]].map(([k, l]) => h('button', { class: k === cur ? 'on' : '', onclick: () => { cur = k; render(); } }, l)));
    body.replaceChildren(h('p', { class: 'note' }, '…'));
    if (cur === 'projects') body.replaceChildren(...(await projectsView(render)));
    else if (cur === 'recs') body.replaceChildren(...(await recsView(render)));
    else body.replaceChildren(...(await storageView(render)));
  };
  const wrap = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, tabs, body);
  render();
  await modal({ title: t('lib.title'), body: wrap, wide: true });
}

async function projectsView(rerender) {
  const t = app.t;
  const list = (await db.all('projects')).sort((a, b) => b.updated - a.updated);
  return [
    h('div', { class: 'btns' },
      h('button', { class: 'btn pri', onclick: async () => { await app.newProject(); closeTop(); } }, t('project.new')),
      h('button', { class: 'btn', onclick: async () => { await app.importProject(); rerender(); } }, t('project.import'))),
    h('div', { class: 'list' }, list.map((p) => h('div', { class: 'item' + (p.id === app.project.id ? ' cur' : '') },
      h('div', { class: 'grow' }, h('div', { class: 't1' }, p.name), h('div', { class: 't2' }, `${new Date(p.updated).toLocaleString()} · ${p.aspect} · ${p.scenes.length} ${t('lib.scenes')}`)),
      p.id !== app.project.id ? h('button', { class: 'btn sm pri', onclick: async () => { await app.openProject(p.id); closeTop(); } }, t('open')) : h('span', { class: 'note' }, t('lib.current')),
      h('button', { class: 'btn sm', onclick: async () => { const v = await app.ui.prompt({ title: t('project.rename'), value: p.name }); if (v) { p.name = v; await db.put('projects', p); if (p.id === app.project.id) { app.project.name = v; app.scenes.changed('name'); } rerender(); } } }, t('rename')),
      h('button', { class: 'btn sm', onclick: async () => { await app.duplicateProject(p.id); rerender(); } }, t('project.duplicate')),
      h('button', { class: 'btn sm', onclick: () => app.exportProject(p) }, t('project.export')),
      p.id !== app.project.id ? h('button', { class: 'btn sm danger', onclick: async () => { if (await app.ui.confirm(t('project.deleteConfirm', { n: p.name }), { danger: true, ok: t('delete') })) { await app.deleteProject(p.id); rerender(); } } }, t('delete')) : null,
    ))),
  ];
}

async function recsView(rerender) {
  const t = app.t;
  const list = (await db.all('recordings')).filter((r) => r.status === 'done').sort((a, b) => b.created - a.created);
  if (!list.length) return [h('p', { class: 'note' }, t('lib.noRecs'))];
  return [h('div', { class: 'list' }, list.map((r) => h('div', { class: 'item' },
    h('div', { class: 'grow' }, h('div', { class: 't1' }, r.name), h('div', { class: 't2' }, `${fmtTime(r.duration || 0)} · ${r.width}×${r.height} · ${r.fps || 30}fps · ${(r.ext || '').toUpperCase()} · ${fmtBytes(r.size)}${r.audioBlob ? ` · ${t('lib.audio')}: ${(r.audioExt || '').toUpperCase()} ${fmtBytes(r.audioSize)}` : ''}`)),
    h('button', { class: 'btn sm pri', onclick: () => showRecording(r) }, t('play')),
    h('button', { class: 'btn sm', onclick: () => downloadBlob(r.blob, `${safeName(r.name)}.${r.ext}`) }, t('lib.video')),
    r.audioBlob ? h('button', { class: 'btn sm', onclick: () => downloadBlob(r.audioBlob, `${safeName(r.name)}.${r.audioExt}`) }, t('lib.audio')) : null,
    h('button', { class: 'btn sm danger', onclick: async () => { if (await app.ui.confirm(t('lib.deleteRec', { n: r.name }), { danger: true, ok: t('delete') })) { await db.del('recordings', r.id); rerender(); } } }, t('delete')),
  )))];
}

async function storageView(rerender) {
  const t = app.t;
  const s = await storageInfo();
  const recs = await db.all('recordings');
  const total = recs.reduce((a, r) => a + (r.size || 0) + (r.audioSize || 0), 0);
  return [
    h('div', { class: 'kv' },
      h('span', { class: 'k' }, t('storage.used')), h('span', null, fmtBytes(s.usage)),
      h('span', { class: 'k' }, t('storage.quota')), h('span', null, fmtBytes(s.quota)),
      h('span', { class: 'k' }, t('storage.recs')), h('span', null, `${recs.length} · ${fmtBytes(total)}`),
      h('span', { class: 'k' }, t('storage.persisted')), h('span', { class: s.persisted ? 'ok' : 'mid' }, s.persisted ? t('yes') : t('no'))),
    h('button', { class: 'btn', onclick: async () => { await requestPersist(); rerender(); } }, t('storage.persist')),
    h('p', { class: 'note warn' }, t('storage.warning')),
  ];
}

function closeTop() { document.querySelector('#modalRoot .modal')?._close(null); }

export function showRecording(rec) {
  const t = app.t;
  const url = URL.createObjectURL(rec.blob);
  const v = h('video', { src: url, controls: true, playsinline: true });
  v.setAttribute('playsinline', '');
  const isWebm = rec.ext === 'webm';
  const body = [
    v,
    h('div', { class: 'kv' },
      h('span', { class: 'k' }, t('lib.duration')), h('span', null, fmtTime(rec.duration || 0)),
      h('span', { class: 'k' }, t('lib.resolution')), h('span', null, `${rec.width}×${rec.height} · ${rec.fps}fps · ${rec.aspect || ''}`),
      h('span', { class: 'k' }, t('lib.format')), h('span', null, `${rec.mime}`),
      h('span', { class: 'k' }, t('lib.size')), h('span', null, fmtBytes(rec.size)),
      rec.audioBlob ? h('span', { class: 'k' }, t('lib.audioFile')) : null,
      rec.audioBlob ? h('span', null, `${(rec.audioExt || '').toUpperCase()} · ${fmtBytes(rec.audioSize)}`) : null),
    isWebm ? h('p', { class: 'note warn' }, t('rec.webmConvert')) : null,
    rec.audioBlob ? h('p', { class: 'note' }, t('rec.syncNote')) : null,
  ];
  return modal({
    title: rec.name,
    body: h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, body),
    wide: true,
    onClose: () => { v.pause(); URL.revokeObjectURL(url); },
    buttons: [
      { label: t('lib.deleteShort'), cls: 'danger', onClick: async (close) => { if (await app.ui.confirm(t('lib.deleteRec', { n: rec.name }), { danger: true, ok: t('delete') })) { await db.del('recordings', rec.id); close(null); } } },
      rec.audioBlob ? { label: t('lib.dlAudio'), onClick: () => downloadBlob(rec.audioBlob, `${safeName(rec.name)}.${rec.audioExt}`) } : null,
      { label: t('lib.dlVideo'), cls: 'pri', onClick: () => downloadBlob(rec.blob, `${safeName(rec.name)}.${rec.ext}`) },
    ].filter(Boolean),
  });
}
