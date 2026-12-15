// pdf.js (yerel kopya) — sadece gerektiğinde yüklenir.
let lib = null;

async function load() {
  if (lib) return lib;
  const base = new URL('../vendor/pdfjs/', import.meta.url).href;
  lib = await import(base + 'pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  return lib;
}

export async function openPdf(blob) {
  const pdfjs = await load();
  const data = new Uint8Array(await blob.arrayBuffer());
  return pdfjs.getDocument({ data, isEvalSupported: false }).promise;
}

export const PDF_SCALE = 2; // içerik koordinat ölçeği (işaretlemeler bu uzayda saklanır)

/** Sayfayı tuvale çizer; içerik boyutu her zaman PDF_SCALE viewport'udur */
export async function renderPage(doc, n, maxSide = 2400) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: PDF_SCALE });
  const k = Math.min(1, maxSide / Math.max(vp.width, vp.height));
  const rvp = page.getViewport({ scale: PDF_SCALE * k });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(rvp.width);
  canvas.height = Math.round(rvp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: rvp }).promise;
  return { canvas, w: vp.width, h: vp.height };
}

export async function extractText(blob) {
  const doc = await openPdf(blob);
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    let line = '';
    for (const it of tc.items) {
      line += it.str;
      if (it.hasEOL) { out.push(line); line = ''; } else if (it.str && !it.str.endsWith(' ')) line += ' ';
    }
    if (line.trim()) out.push(line);
    out.push('');
  }
  return out.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
