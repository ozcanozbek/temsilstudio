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

/**
 * PDF metnini satır ve kelime boşluklarını konuma göre kurarak çıkarır.
 * (Parça başına boşluk eklemek "İ Ç İ NDEK İ LER" gibi bölünmelere yol açıyordu.)
 */
export async function extractText(blob) {
  const doc = await openPdf(blob);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const lines = [];
    let line = '', lastY = null, lastEnd = null, lastH = 10;
    for (const it of tc.items) {
      if (typeof it.str !== 'string') continue;
      const [, , , d, x, y] = it.transform;
      const h = Math.abs(d) || it.height || lastH;
      if (lastY !== null && Math.abs(y - lastY) > h * 0.5) {
        lines.push({ text: line, y: lastY, h: lastH });
        line = ''; lastEnd = null;
      }
      if (it.str) {
        if (lastEnd !== null && x - lastEnd > h * 0.18 && !line.endsWith(' ') && !it.str.startsWith(' ')) line += ' ';
        line += it.str;
        lastEnd = x + (it.width || 0);
      }
      lastY = y; lastH = h;
    }
    if (line.trim()) lines.push({ text: line, y: lastY, h: lastH });
    // satırları paragraflara topla: büyük dikey boşluk = yeni paragraf
    let out = '', prev = null;
    for (const l of lines) {
      let t = l.text.replace(/\s+/g, ' ').trim();
      // Arapça "sunum biçimi" harfleri görsel sırada gelir: mantıksal sıraya çevir
      if (/[\uFB50-\uFDFF\uFE70-\uFEFF]/.test(t)) t = [...t].reverse().join('').normalize('NFKC');
      // içindekiler noktalı çizgileri satırı taşırmasın
      t = t.replace(/(\s*[.·…_]){5,}\s*/g, ' … ');
      if (!t) { prev = null; continue; }
      if (prev) {
        const gap = Math.abs(prev.y - l.y);
        out += gap > prev.h * 1.9 ? '\n\n' : '\n';
      }
      out += t;
      prev = l;
    }
    pages.push(out);
  }
  return pages.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}
