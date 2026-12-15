// MediaRecorder WebM çıktısına süre bilgisi ekler (yoksa oynatıcılarda ileri sarma çalışmaz).
// Sadece dosya başındaki Segment > Info öğesini yeniden yazar.

function readVint(b, p) {
  const first = b[p];
  let len = 1, mask = 0x80;
  while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
  if (len > 8) return null;
  let val = first & (mask - 1);
  let allOnes = val === mask - 1;
  for (let i = 1; i < len; i++) { val = val * 256 + b[p + i]; if (b[p + i] !== 0xff) allOnes = false; }
  return { len, val, unknown: allOnes };
}
function readId(b, p) {
  const first = b[p];
  let len = 1, mask = 0x80;
  while (len <= 4 && !(first & mask)) { len++; mask >>= 1; }
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + b[p + i];
  return { id, len };
}
function sizeVint8(n) {
  const out = new Uint8Array(8);
  out[0] = 0x01;
  for (let i = 7; i >= 1; i--) { out[i] = n & 0xff; n = Math.floor(n / 256); }
  return out;
}

export async function fixWebmDuration(blob, durationMs) {
  try {
    const headLen = Math.min(blob.size, 256 * 1024);
    const b = new Uint8Array(await blob.slice(0, headLen).arrayBuffer());
    let p = 0;
    // EBML başlığı
    let e = readId(b, p); if (e.id !== 0x1a45dfa3) return blob;
    let s = readVint(b, p + e.len); p += e.len + s.len + s.val;
    // Segment
    e = readId(b, p); if (e.id !== 0x18538067) return blob;
    s = readVint(b, p + e.len); p += e.len + s.len;
    // Segment çocukları arasında Info'yu bul
    while (p < b.length - 8) {
      const c = readId(b, p);
      const cs = readVint(b, p + c.len);
      if (!cs) return blob;
      const dataStart = p + c.len + cs.len;
      if (c.id === 0x1549a966) {
        const end = dataStart + cs.val;
        if (end > b.length) return blob;
        // Info içinde mevcut Duration varsa çıkar, yenisini ekle
        const kept = [];
        let q = dataStart;
        while (q < end) {
          const ci = readId(b, q), csz = readVint(b, q + ci.len);
          const tot = ci.len + csz.len + csz.val;
          if (ci.id !== 0x4489) kept.push(b.subarray(q, q + tot));
          q += tot;
        }
        const dur = new Uint8Array(11);
        dur[0] = 0x44; dur[1] = 0x89; dur[2] = 0x88; // ID + boyut(8)
        new DataView(dur.buffer).setFloat64(3, durationMs);
        const bodyLen = kept.reduce((a, x) => a + x.length, 0) + dur.length;
        const head = new Uint8Array([0x15, 0x49, 0xa9, 0x66]);
        const parts = [blob.slice(0, p), head, sizeVint8(bodyLen), ...kept, dur, blob.slice(end)];
        return new Blob(parts, { type: blob.type });
      }
      if (c.id === 0x1f43b675) return blob; // Cluster'a gelindi, Info yok
      p = dataStart + (cs.unknown ? 0 : cs.val);
      if (cs.unknown) return blob;
    }
  } catch (err) { console.warn('webm süre düzeltme', err); }
  return blob;
}
