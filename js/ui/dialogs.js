// Bildirimler ve diyaloglar (DOM — kayda girmez)
import { app } from '../app.js';
import { h, $ } from '../util.js';
import { icon } from './icons.js';

export function toast(msg, kind = 'info', ms = 3500) {
  const box = $('#toasts');
  const el = h('div', { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' }, msg);
  box.append(el);
  while (box.children.length > 4) box.firstChild.remove();
  const kill = () => { el.style.opacity = '0'; setTimeout(() => el.remove(), 250); };
  setTimeout(kill, ms);
  el.addEventListener('click', kill);
}

/** Genel modal. body: Node; buttons: [{label, cls, value}] → Promise<value> */
export function modal({ title, body, buttons = [], wide = false, onClose }) {
  return new Promise((resolve) => {
    const root = $('#modalRoot');
    let done = false;
    const close = (v) => {
      if (done) return;
      done = true;
      back.remove();
      document.removeEventListener('keydown', key);
      onClose?.(v);
      resolve(v);
    };
    const key = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', key);
    const foot = buttons.length ? h('div', { class: 'modal-f' }, buttons.map((b) => h('button', { class: 'btn ' + (b.cls || ''), onclick: () => (b.onClick ? b.onClick(close) : close(b.value)) }, b.label))) : null;
    const m = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-h' }, h('h3', null, title), h('button', { class: 'ibtn', 'aria-label': app.t('close'), html: icon('x', 20), onclick: () => close(null) })),
      h('div', { class: 'modal-b' }, body),
      foot,
    );
    const back = h('div', { class: 'modal-back', onpointerdown: (e) => { if (e.target === back) close(null); } }, m);
    root.append(back);
    setTimeout(() => m.querySelector('textarea, input:not([type=checkbox])')?.focus(), 50);
    resolve.close = close;
    m._close = close;
  });
}

export function confirmDlg(msg, { ok, danger } = {}) {
  return modal({
    title: app.t('confirm.title'),
    body: h('p', { style: { margin: 0, whiteSpace: 'pre-line' } }, msg),
    buttons: [{ label: app.t('cancel'), value: false }, { label: ok || app.t('ok'), cls: danger ? 'danger' : 'pri', value: true }],
  }).then((v) => !!v);
}

export function promptDlg({ title, value = '', multiline = false, placeholder = '' }) {
  const inp = multiline
    ? h('textarea', { class: 'field', rows: 5, placeholder, dir: 'auto' })
    : h('input', { class: 'field', type: 'text', placeholder, dir: 'auto' });
  inp.value = value;
  if (!multiline) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.closest('.modal')?._close(inp.value); });
  return modal({
    title,
    body: inp,
    buttons: [{ label: app.t('cancel'), value: null }, { label: app.t('ok'), cls: 'pri', onClick: (close) => close(inp.value) }],
  }).then((v) => (v === undefined ? null : v));
}

export function countdown(n) {
  return new Promise((resolve) => {
    let k = n;
    const num = h('div', null, String(k));
    const el = h('div', { class: 'countdown' }, num, h('button', { class: 'btn', onclick: () => { clearInterval(t); el.remove(); resolve(false); } }, app.t('cancel')));
    document.body.append(el);
    const t = setInterval(() => {
      k--;
      if (k <= 0) { clearInterval(t); el.remove(); resolve(true); } else num.textContent = String(k);
    }, 1000);
  });
}
