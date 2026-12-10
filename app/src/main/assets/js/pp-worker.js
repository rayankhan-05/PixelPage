/* PixelPage Worker Pool Worker — keeps JSZip, pdf-lib, pdf.js & image encoders warm off the UI thread. */
'use strict';

let zipReady = false;
let pdfLibReady = false;
let pdfJsMod = null;

function ensureZip() {
  if (!zipReady && typeof JSZip === 'undefined') {
    importScripts('../libs/jszip.min.js');
  }
  zipReady = true;
}

function ensurePdfLib() {
  if (!pdfLibReady && typeof PDFLib === 'undefined') {
    importScripts('../libs/pdf-lib.min.js');
    const hadWin = typeof window !== 'undefined';
    if (!hadWin) self.window = self;
    try { importScripts('../libs/fontkit.min.js'); } catch {}
    if (!hadWin) {
      if (self.window && self.window.fontkit) self.fontkit = self.window.fontkit;
      try { delete self.window; } catch {}
    }
  }
  pdfLibReady = true;
}

const wFontBytesCache = new Map();
const FONT_FILE_MAP = {
  'Arial|0|0': 'Arimo_400Regular.ttf',
  'Arial|1|0': 'Arimo_700Bold.ttf',
  'Arial|0|1': 'Arimo_400Regular_Italic.ttf',
  'Arial|1|1': 'Arimo_700Bold_Italic.ttf',
  'Times New Roman|0|0': 'Tinos_400Regular.ttf',
  'Times New Roman|1|0': 'Tinos_700Bold.ttf',
  'Times New Roman|0|1': 'Tinos_400Regular_Italic.ttf',
  'Times New Roman|1|1': 'Tinos_700Bold_Italic.ttf',
  'Courier New|0|0': 'Cousine_400Regular.ttf',
  'Courier New|1|0': 'Cousine_700Bold.ttf',
  'Courier New|0|1': 'Cousine_400Regular_Italic.ttf',
  'Courier New|1|1': 'Cousine_700Bold_Italic.ttf',
  'Calibri|0|0': 'Carlito_400Regular.ttf',
  'Calibri|1|0': 'Carlito_700Bold.ttf',
  'Calibri|0|1': 'Carlito_400Regular_Italic.ttf',
  'Calibri|1|1': 'Carlito_700Bold_Italic.ttf',
  'Cambria|0|0': 'Caladea_400Regular.ttf',
  'Cambria|1|0': 'Caladea_700Bold.ttf',
  'Cambria|0|1': 'Caladea_400Regular_Italic.ttf',
  'Cambria|1|1': 'Caladea_700Bold_Italic.ttf',
  'Georgia|0|0': 'Gelasio_400Regular.ttf',
  'Georgia|1|0': 'Gelasio_700Bold.ttf',
  'Georgia|0|1': 'Gelasio_400Regular_Italic.ttf',
  'Georgia|1|1': 'Gelasio_700Bold_Italic.ttf',
  'Noto Sans|0|0': 'NotoSans_400Regular.ttf',
  'Noto Sans|1|0': 'NotoSans_700Bold.ttf',
  'Noto Sans|0|1': 'NotoSans_400Regular_Italic.ttf',
  'Noto Sans|1|1': 'NotoSans_700Bold_Italic.ttf'
};

async function fetchFontBytesWorker(family, bold, italic) {
  const key = `${family || 'Arial'}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
  if (wFontBytesCache.has(key)) return wFontBytesCache.get(key);
  const file = FONT_FILE_MAP[key] || FONT_FILE_MAP[`Arial|${bold ? 1 : 0}|${italic ? 1 : 0}`] || 'Arimo_400Regular.ttf';
  const resp = await fetch('../fonts/' + file);
  if (!resp.ok) throw new Error('Font fetch failed: ' + file);
  const u8 = new Uint8Array(await resp.arrayBuffer());
  wFontBytesCache.set(key, u8);
  return u8;
}

async function ensurePdfJs() {
  if (pdfJsMod) return pdfJsMod;
  const mod = await import('../libs/pdf.min.mjs');
  const lib = mod.default || mod;
  try {
    if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) {
      lib.GlobalWorkerOptions.workerSrc = '../libs/pdf.worker.min.mjs';
    }
  } catch {}
  pdfJsMod = lib;
  return lib;
}

/* ---- OffscreenCanvas 2D CanvasFactory for pdf.js inside Web Worker ---- */
class OffscreenCanvasFactory {
  create(width, height) {
    const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    const context = canvas.getContext('2d', { alpha: false });
    return { canvas, context };
  }
  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width));
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height));
  }
  destroy(canvasAndContext) {
    if (canvasAndContext && canvasAndContext.canvas) {
      canvasAndContext.canvas.width = 0;
      canvasAndContext.canvas.height = 0;
    }
  }
}

/* ---- Fast image algorithms inside Worker ---- */
function imAlphaData(data) {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

function medianCut(px, step, K) {
  const hist = new Map();
  const inc = Math.max(1, step) * 4;
  for (let i = 0; i < px.length; i += inc) {
    if (px[i + 3] < 128) continue;
    const k = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
    hist.set(k, (hist.get(k) || 0) + 1);
  }
  const init = [];
  hist.forEach((c, k) => {
    init.push({ r: ((k >> 10) & 31) * 8 + 4, g: ((k >> 5) & 31) * 8 + 4, b: (k & 31) * 8 + 4, c });
  });
  if (!init.length) return [[255, 255, 255]];
  const boxes = [init];
  while (boxes.length < K) {
    let bi = -1, bs = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].length < 2) continue;
      let s = 0;
      for (const p of boxes[i]) s += p.c;
      if (s > bs) { bs = s; bi = i; }
    }
    if (bi < 0) break;
    const b = boxes[bi];
    let r0 = 255, g0 = 255, b0 = 255, r1 = 0, g1 = 0, b1 = 0, tot = 0;
    for (const p of b) {
      if (p.r < r0) r0 = p.r; if (p.r > r1) r1 = p.r;
      if (p.g < g0) g0 = p.g; if (p.g > g1) g1 = p.g;
      if (p.b < b0) b0 = p.b; if (p.b > b1) b1 = p.b;
      tot += p.c;
    }
    const dr = r1 - r0, dg = g1 - g0, db = b1 - b0;
    const key = dr >= dg && dr >= db ? 'r' : (dg >= db ? 'g' : 'b');
    b.sort((a, c) => a[key] - c[key]);
    const half = tot * 0.5;
    let acc = 0, cut = 1;
    for (let i = 0; i < b.length; i++) {
      acc += b[i].c;
      if (acc >= half) { cut = Math.max(1, Math.min(b.length - 1, i + 1)); break; }
    }
    boxes.splice(bi, 1, b.slice(0, cut), b.slice(cut));
  }
  return boxes.filter((b) => b.length).map((b) => {
    let sr = 0, sg = 0, sb = 0, sc = 0;
    for (const p of b) { sr += p.r * p.c; sg += p.g * p.c; sb += p.b * p.c; sc += p.c; }
    return [Math.round(sr / sc), Math.round(sg / sc), Math.round(sb / sc)];
  });
}

function rdp(pts, eps) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    let md = 0, mi = -1;
    const [x1, y1] = pts[a], [x2, y2] = pts[b];
    const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / l;
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

function traceSvgOffscreen(bm, srcW, srcH, o) {
  const K = o.colors || 24, max = o.detail || 1000;
  const k = Math.min(1, max / Math.max(srcW, srcH));
  const w = Math.max(2, Math.round(srcW * k)), h = Math.max(2, Math.round(srcH * k));
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.fillStyle = '#fff';
  x.fillRect(0, 0, w, h);
  x.drawImage(bm, 0, 0, w, h);
  const px = x.getImageData(0, 0, w, h).data;
  const pal = medianCut(px, 1, K);
  const lab = new Int16Array(w * h);
  const cache = new Map();
  const cnt = new Int32Array(pal.length);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const key = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
    let v = cache.get(key);
    if (v === undefined) {
      let bd = 1e9; v = 0;
      for (let q = 0; q < pal.length; q++) {
        const dr = pal[q][0] - px[i], dg = pal[q][1] - px[i + 1], db = pal[q][2] - px[i + 2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; v = q; }
      }
      cache.set(key, v);
    }
    lab[j] = v; cnt[v]++;
  }
  c.width = c.height = 0;
  const order = Array.from({ length: pal.length }, (_, i) => i).sort((a, b) => cnt[b] - cnt[a]);
  const hex = (p) => '#' + p.map((v) => v.toString(16).padStart(2, '0')).join('');
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${srcW}" height="${srcH}" viewBox="0 0 ${w} ${h}" shape-rendering="geometricPrecision"><rect width="${w}" height="${h}" fill="${hex(pal[order[0]])}"/>`;
  const W1 = w + 1;
  for (let oi = 1; oi < order.length; oi++) {
    const col = order[oi];
    if (!cnt[col]) continue;
    const edges = new Map();
    const add = (a, b) => { let l = edges.get(a); if (l) l.push(b); else edges.set(a, [b]); };
    for (let y = 0; y < h; y++) {
      const yw = y * w;
      for (let xx = 0; xx < w; xx++) {
        if (lab[yw + xx] !== col) continue;
        if (!(y > 0 && lab[yw - w + xx] === col)) add(y * W1 + xx, y * W1 + xx + 1);
        if (!(xx < w - 1 && lab[yw + xx + 1] === col)) add(y * W1 + xx + 1, (y + 1) * W1 + xx + 1);
        if (!(y < h - 1 && lab[yw + w + xx] === col)) add((y + 1) * W1 + xx + 1, (y + 1) * W1 + xx);
        if (!(xx > 0 && lab[yw + xx - 1] === col)) add((y + 1) * W1 + xx, y * W1 + xx);
      }
    }
    let d = '';
    for (const [start] of edges) {
      while (edges.get(start) && edges.get(start).length) {
        let cur = start, pts = [], guard = 0, lastDir = '';
        do {
          const l = edges.get(cur);
          if (!l || !l.length) break;
          const nx = l.pop();
          const x1 = cur % W1, y1 = (cur / W1) | 0, x2 = nx % W1, y2 = (nx / W1) | 0;
          const dir = (x2 - x1) + ',' + (y2 - y1);
          if (dir !== lastDir) pts.push([x1, y1]);
          lastDir = dir; cur = nx;
        } while (cur !== start && ++guard < 4e6);
        if (pts.length > 2) {
          const sp = rdp(pts, o.smooth === false ? 0.4 : 0.75);
          if (sp.length > 2) {
            if (o.smooth === false) {
              d += 'M' + sp.map((p) => p[0] + ' ' + p[1]).join('L') + 'Z';
            } else {
              const n = sp.length;
              for (let i = 0; i < n; i++) {
                const c2 = sp[i], p = sp[(i + n - 1) % n], q = sp[(i + 1) % n];
                const v1x = c2[0] - p[0], v1y = c2[1] - p[1], v2x = q[0] - c2[0], v2y = q[1] - c2[1];
                const cs = (v1x * v2x + v1y * v2y) / ((Math.hypot(v1x, v1y) || 1) * (Math.hypot(v2x, v2y) || 1));
                const sharp = Math.acos(Math.max(-1, Math.min(1, cs))) > 0.85;
                if (sharp) {
                  d += (i === 0 ? 'M' : 'L') + c2[0] + ' ' + c2[1];
                } else {
                  const ax = c2[0] + (p[0] - c2[0]) * 0.35, ay = c2[1] + (p[1] - c2[1]) * 0.35;
                  const bx = c2[0] + (q[0] - c2[0]) * 0.35, by = c2[1] + (q[1] - c2[1]) * 0.35;
                  d += (i === 0 ? 'M' : 'L') + ax.toFixed(1) + ' ' + ay.toFixed(1) + 'Q' + c2[0] + ' ' + c2[1] + ' ' + bx.toFixed(1) + ' ' + by.toFixed(1);
                }
              }
              d += 'Z';
            }
          }
        }
      }
    }
    if (d) svg += `<path fill="${hex(pal[col])}" fill-rule="evenodd" d="${d}"/>`;
  }
  svg += '</svg>';
  return new TextEncoder().encode(svg).buffer;
}

async function lineArtBuffer(bm, w, h, th) {
  const c = new OffscreenCanvas(w, h);
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bm, 0, 0, w, h);
  const id = cx.getImageData(0, 0, w, h);
  const src = id.data;
  const n = w * h;
  const g = new Float32Array(n);
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    const a = src[i + 3] / 255;
    g[j] = (0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]) * a + 255 * (1 - a);
  }
  const blur = (a, r) => {
    const o = new Float32Array(n), t = new Float32Array(n);
    const inv = 1 / (2 * r + 1);
    for (let y = 0; y < h; y++) {
      let s = 0, yw = y * w;
      for (let x = -r; x <= r; x++) s += a[yw + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        t[yw + x] = s * inv;
        s += a[yw + Math.min(w - 1, x + r + 1)] - a[yw + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += t[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        o[y * w + x] = s * inv;
        s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
      }
    }
    return o;
  };
  const b1 = blur(blur(g, 1), 1);
  const m = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    const yw = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = yw + x;
      const gx = b1[i + 1] - b1[i - 1] + (b1[i - w + 1] - b1[i - w - 1] + b1[i + w + 1] - b1[i + w - 1]) * 0.5;
      const gy = b1[i + w] - b1[i - w] + (b1[i + w - 1] - b1[i - w - 1] + b1[i + w + 1] - b1[i - w + 1]) * 0.5;
      m[i] = Math.hypot(gx, gy);
    }
  }
  const sorted = Float32Array.from(m).sort();
  const mx = sorted[Math.floor(sorted.length * 0.985)] || 1;
  const denom = Math.max(0.01, 1 - th);
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Math.min(1, ((m[i] / mx) - th) / denom * 1.4));
    const p = 255 - Math.round(v * 255);
    const o4 = i * 4;
    src[o4] = src[o4 + 1] = src[o4 + 2] = p; src[o4 + 3] = 255;
  }
  cx.putImageData(id, 0, 0);
  const blob = await c.convertToBlob({ type: 'image/png' });
  c.width = c.height = 0;
  return await blob.arrayBuffer();
}

async function convertImageWorkerJob(payload) {
  const { bitmap, fmt, opts = {} } = payload;
  const maxSide = opts.maxSide || 8000;
  let sw = bitmap.width, sh = bitmap.height, capped = false;
  let bm = bitmap;
  if (Math.max(sw, sh) > maxSide) {
    const sc = maxSide / Math.max(sw, sh);
    sw = Math.max(1, Math.round(sw * sc));
    sh = Math.max(1, Math.round(sh * sc));
    bm = await createImageBitmap(bitmap, { resizeWidth: sw, resizeHeight: sh, resizeQuality: 'high' });
    try { bitmap.close && bitmap.close(); } catch {}
    capped = true;
  }

  let outBuf, mime = 'image/png';
  try {
    if (fmt === 'trace') {
      outBuf = traceSvgOffscreen(bm, sw, sh, opts);
      mime = 'image/svg+xml';
    } else if (fmt === 'line') {
      outBuf = await lineArtBuffer(bm, sw, sh, opts.th ?? 0.18);
      mime = 'image/png';
    } else if (fmt === 'half') {
      const hw = Math.max(1, Math.round(sw / 2)), hh = Math.max(1, Math.round(sh / 2));
      const c = new OffscreenCanvas(hw, hh);
      const cx = c.getContext('2d', { alpha: false });
      cx.imageSmoothingQuality = 'high';
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, hw, hh);
      cx.drawImage(bm, 0, 0, hw, hh);
      const bl = await c.convertToBlob({ type: 'image/jpeg', quality: 0.97 });
      c.width = c.height = 0;
      outBuf = await bl.arrayBuffer();
      mime = 'image/jpeg';
    } else if (fmt === 'bmp') {
      const c = new OffscreenCanvas(sw, sh);
      const cx = c.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, sw, sh); cx.drawImage(bm, 0, 0);
      const d = cx.getImageData(0, 0, sw, sh).data;
      c.width = c.height = 0;
      const rs = (sw * 3 + 3) & ~3, size = 54 + rs * sh;
      const buf = new Uint8Array(size), dv = new DataView(buf.buffer);
      buf[0] = 66; buf[1] = 77; dv.setUint32(2, size, true); dv.setUint32(10, 54, true);
      dv.setUint32(14, 40, true); dv.setInt32(18, sw, true); dv.setInt32(22, sh, true);
      dv.setUint16(26, 1, true); dv.setUint16(28, 24, true); dv.setUint32(34, rs * sh, true);
      dv.setUint32(38, 2835, true); dv.setUint32(42, 2835, true);
      let p = 54;
      for (let y = sh - 1; y >= 0; y--) {
        const start = p;
        for (let x = 0; x < sw; x++) {
          const i = (y * sw + x) * 4;
          buf[p++] = d[i + 2]; buf[p++] = d[i + 1]; buf[p++] = d[i];
        }
        p = start + rs;
      }
      outBuf = buf.buffer; mime = 'image/bmp';
    } else if (fmt === 'tiff') {
      const c = new OffscreenCanvas(sw, sh);
      const cx = c.getContext('2d'); cx.drawImage(bm, 0, 0);
      const src = cx.getImageData(0, 0, sw, sh).data;
      c.width = c.height = 0;
      const al = imAlphaData(src), ch = al ? 4 : 3, n = sw * sh * ch, N = al ? 13 : 12;
      const ifdOff = 8 + n, bitsOff = ifdOff + 2 + N * 12 + 4, resOff = bitsOff + 8, total = resOff + 16;
      const buf = new Uint8Array(total), dv = new DataView(buf.buffer);
      buf[0] = 73; buf[1] = 73; dv.setUint16(2, 42, true); dv.setUint32(4, ifdOff, true);
      let p = 8;
      for (let i = 0; i < sw * sh; i++) {
        const a = src[i * 4 + 3];
        if (!al) {
          const f = a / 255, inv = 255 * (1 - f);
          buf[p++] = Math.round(src[i * 4] * f + inv);
          buf[p++] = Math.round(src[i * 4 + 1] * f + inv);
          buf[p++] = Math.round(src[i * 4 + 2] * f + inv);
        } else {
          buf[p++] = src[i * 4]; buf[p++] = src[i * 4 + 1]; buf[p++] = src[i * 4 + 2]; buf[p++] = a;
        }
      }
      dv.setUint16(ifdOff, N, true);
      let e = ifdOff + 2;
      const ent = (tag, type, count, val) => {
        dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, count, true);
        if (type === 3 && count === 1) dv.setUint16(e + 8, val, true); else dv.setUint32(e + 8, val, true);
        e += 12;
      };
      ent(256, 4, 1, sw); ent(257, 4, 1, sh); ent(258, 3, ch, bitsOff); ent(259, 3, 1, 1); ent(262, 3, 1, 2);
      ent(273, 4, 1, 8); ent(277, 3, 1, ch); ent(278, 4, 1, sh); ent(279, 4, 1, n);
      ent(282, 5, 1, resOff); ent(283, 5, 1, resOff + 8); ent(296, 3, 1, 2); if (al) ent(338, 3, 1, 2);
      dv.setUint32(e, 0, true);
      for (let i = 0; i < ch; i++) dv.setUint16(bitsOff + i * 2, 8, true);
      dv.setUint32(resOff, 300, true); dv.setUint32(resOff + 4, 1, true);
      dv.setUint32(resOff + 8, 300, true); dv.setUint32(resOff + 12, 1, true);
      outBuf = buf.buffer; mime = 'image/tiff';
    } else if (fmt === 'ico') {
      const sizes = [256, 128, 64, 48, 32, 16], pngs = [];
      for (const s of sizes) {
        const c = new OffscreenCanvas(s, s), cx = c.getContext('2d');
        cx.imageSmoothingQuality = 'high';
        const k = Math.min(s / sw, s / sh), w = sw * k, h = sh * k;
        cx.drawImage(bm, (s - w) / 2, (s - h) / 2, w, h);
        const bl = await c.convertToBlob({ type: 'image/png' });
        c.width = c.height = 0;
        pngs.push(new Uint8Array(await bl.arrayBuffer()));
      }
      let off = 6 + 16 * sizes.length;
      const tot = off + pngs.reduce((a, b) => a + b.length, 0);
      const buf = new Uint8Array(tot), dv = new DataView(buf.buffer);
      dv.setUint16(2, 1, true); dv.setUint16(4, sizes.length, true);
      sizes.forEach((s, i) => {
        const e = 6 + i * 16;
        buf[e] = s >= 256 ? 0 : s; buf[e + 1] = s >= 256 ? 0 : s;
        dv.setUint16(e + 4, 1, true); dv.setUint16(e + 6, 32, true);
        dv.setUint32(e + 8, pngs[i].length, true); dv.setUint32(e + 12, off, true);
        buf.set(pngs[i], off); off += pngs[i].length;
      });
      outBuf = buf.buffer; mime = 'image/x-icon';
    } else if (fmt === 'gif') {
      const M = 4096;
      const k = Math.min(1, M / Math.max(sw, sh));
      const gw = Math.max(1, Math.round(sw * k)), gh = Math.max(1, Math.round(sh * k));
      const c = new OffscreenCanvas(gw, gh), cx = c.getContext('2d');
      cx.drawImage(bm, 0, 0, gw, gh);
      const px = cx.getImageData(0, 0, gw, gh).data;
      c.width = c.height = 0;
      const al = imAlphaData(px);
      const pal = medianCut(px, Math.max(1, Math.floor((gw * gh) / 200000)), al ? 255 : 256);
      const cache = new Map(), idx = new Uint8Array(gw * gh), tr = al ? pal.length : -1;
      if (al) pal.push([0, 0, 0]);
      for (let i = 0, j = 0; i < px.length; i += 4, j++) {
        if (al && px[i + 3] < 128) { idx[j] = tr; continue; }
        const key = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
        let v = cache.get(key);
        if (v === undefined) {
          let bd = 1e9; v = 0;
          const lim = pal.length - (al ? 1 : 0);
          for (let q = 0; q < lim; q++) {
            const dr = pal[q][0] - px[i], dg = pal[q][1] - px[i + 1], db = pal[q][2] - px[i + 2];
            const d = dr * dr + dg * dg + db * db;
            if (d < bd) { bd = d; v = q; }
          }
          cache.set(key, v);
        }
        idx[j] = v;
      }
      const out = []; const w16 = (v) => out.push(v & 255, (v >> 8) & 255);
      out.push(71, 73, 70, 56, 57, 97); w16(gw); w16(gh); out.push(0xF7, 0, 0);
      const full = [...pal]; while (full.length < 256) full.push([0, 0, 0]);
      for (const clr of full) out.push(clr[0], clr[1], clr[2]);
      if (al) out.push(0x21, 0xF9, 4, 1, 0, 0, tr, 0);
      out.push(0x2C); w16(0); w16(0); w16(gw); w16(gh); out.push(0, 8);
      const sub = []; let bits = 0, nb = 0;
      const emit = (cc, sz) => { bits |= cc << nb; nb += sz; while (nb >= 8) { sub.push(bits & 255); bits >>= 8; nb -= 8; } };
      let size = 9, next = 258, dict = new Map();
      emit(256, size);
      let pre = idx[0];
      for (let i = 1; i < idx.length; i++) {
        const cc = idx[i], key = pre * 256 + cc, v = dict.get(key);
        if (v !== undefined) pre = v;
        else {
          emit(pre, size);
          if (next < 4096) { dict.set(key, next++); if (next > (1 << size) && size < 12) size++; }
          else { emit(256, size); dict = new Map(); next = 258; size = 9; }
          pre = cc;
        }
      }
      emit(pre, size); emit(257, size); if (nb > 0) sub.push(bits & 255);
      for (let i = 0; i < sub.length; i += 255) { const n = Math.min(255, sub.length - i); out.push(n); for (let q = 0; q < n; q++) out.push(sub[i + q]); }
      out.push(0, 0x3B);
      outBuf = new Uint8Array(out).buffer; mime = 'image/gif';
    } else if (fmt === 'svg') {
      const c = new OffscreenCanvas(sw, sh), cx = c.getContext('2d');
      cx.drawImage(bm, 0, 0);
      const png = await c.convertToBlob({ type: 'image/png' });
      c.width = c.height = 0;
      const u8 = new Uint8Array(await png.arrayBuffer());
      let bin = '';
      for (let i = 0; i < u8.length; i += 32768) bin += String.fromCharCode(...u8.subarray(i, i + 32768));
      const b64 = btoa(bin);
      outBuf = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${sw}" height="${sh}" viewBox="0 0 ${sw} ${sh}"><image width="${sw}" height="${sh}" xlink:href="data:image/png;base64,${b64}"/></svg>`).buffer;
      mime = 'image/svg+xml';
    } else {
      const tMap = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };
      mime = tMap[fmt];
      if (!mime) throw new Error('Unsupported format: ' + fmt);
      const c = new OffscreenCanvas(sw, sh), cx = c.getContext('2d', { alpha: fmt !== 'jpg' });
      if (fmt === 'jpg') { cx.fillStyle = '#fff'; cx.fillRect(0, 0, sw, sh); }
      cx.drawImage(bm, 0, 0);
      const bl = await c.convertToBlob({ type: mime, quality: fmt === 'png' ? undefined : (opts.q || 0.96) });
      c.width = c.height = 0;
      if (!bl || bl.type !== mime) throw new Error('This device does not support saving ' + fmt.toUpperCase());
      outBuf = await bl.arrayBuffer();
    }
  } finally {
    try { bm.close && bm.close(); } catch {}
  }
  return { result: { buf: outBuf, mime, w: sw, h: sh, capped }, transfers: [outBuf] };
}

async function pdfRenderSliceJob(payload) {
  const lib = await ensurePdfJs();
  const { pdfBuf, pageNums, scale = 150 / 72, mime = 'image/jpeg', quality = 0.9 } = payload;
  const factory = new OffscreenCanvasFactory();
  const _pjsWBase = new URL('../libs/pdfjs/', self.location.href).href;
  const loading = lib.getDocument({
    data: new Uint8Array(pdfBuf),
    disableWorker: true,
    canvasFactory: factory,
    cMapUrl: _pjsWBase + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: _pjsWBase + 'standard_fonts/',
    wasmUrl: _pjsWBase + 'wasm/'
  });
  const doc = await loading.promise;
  const out = [];
  const transfers = [];
  const cv = new OffscreenCanvas(2, 2);
  const cx = cv.getContext('2d', { alpha: false });
  try {
    for (const p of pageNums) {
      const pg = await doc.getPage(p);
      const vp = pg.getViewport({ scale });
      cv.width = Math.max(1, Math.round(vp.width));
      cv.height = Math.max(1, Math.round(vp.height));
      cx.fillStyle = '#ffffff';
      cx.fillRect(0, 0, cv.width, cv.height);
      await pg.render({ canvasContext: cx, viewport: vp, canvasFactory: factory }).promise;
      pg.cleanup && pg.cleanup();
      const blob = await cv.convertToBlob({ type: mime, quality });
      const buf = await blob.arrayBuffer();
      transfers.push(buf);
      out.push({ page: p, w: vp.width / scale, h: vp.height / scale, buf });
    }
  } finally {
    cv.width = cv.height = 0;
    doc.destroy && doc.destroy();
  }
  return { result: out, transfers };
}

async function pdfTextSliceJob(payload) {
  const lib = await ensurePdfJs();
  const { pdfBuf, pageNums } = payload;
  const _pjsWBase = new URL('../libs/pdfjs/', self.location.href).href;
  const loading = lib.getDocument({
    data: new Uint8Array(pdfBuf),
    disableWorker: true,
    cMapUrl: _pjsWBase + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: _pjsWBase + 'standard_fonts/',
    wasmUrl: _pjsWBase + 'wasm/'
  });
  const doc = await loading.promise;
  const out = [];
  try {
    for (const p of pageNums) {
      const pg = await doc.getPage(p);
      const vp = pg.getViewport({ scale: 1 });
      const tc = await pg.getTextContent();
      const items = (tc.items || []).filter((i) => i.str && i.str.trim());
      const ls = [];
      for (const it of items) {
        const y = Math.round(it.transform[5]);
        let l = null;
        for (const q of ls) if (Math.abs(q.y - y) < 3) { l = q; break; }
        if (!l) ls.push(l = { y, its: [] });
        l.its.push(it);
      }
      ls.sort((a, b) => b.y - a.y);
      for (const l of ls) l.its.sort((a, b) => a.transform[4] - b.transform[4]);
      const lines = ls.map((l) => l.its.map((i) => i.str).join('').replace(/\s+/g, ' ').trim()).filter(Boolean);
      out.push({ page: p, w: vp.width, h: vp.height, lines });
      pg.cleanup && pg.cleanup();
    }
  } finally {
    doc.destroy && doc.destroy();
  }
  return { result: out, transfers: [] };
}

function mkDocxWorkerJob(payload) {
  ensureZip();
  const { pages } = payload;
  const e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let body = '';
  pages.forEach((ls, i) => {
    ls.forEach((t) => { body += `<w:p><w:r><w:t xml:space="preserve">${e(t)}</w:t></w:r></w:p>`; });
    if (i < pages.length - 1) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  });
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/main"><w:body>${body}</w:body></w:document>`);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 1 } }).then((u8) => ({
    result: u8.buffer,
    transfers: [u8.buffer]
  }));
}

async function pdfCombineImagesJob(payload) {
  ensurePdfLib();
  const { items } = payload; // [{ page, w, h, mime, buf }]
  const doc = await PDFLib.PDFDocument.create();
  for (const it of items) {
    const u8 = new Uint8Array(it.buf);
    const im = it.mime === 'image/png' ? await doc.embedPng(u8) : await doc.embedJpg(u8);
    doc.addPage([it.w, it.h]).drawImage(im, { x: 0, y: 0, width: it.w, height: it.h });
  }
  const u8 = await doc.save();
  return { result: u8.buffer, transfers: [u8.buffer] };
}

function wToPdfRgb(h) {
  if (!h) return PDFLib.rgb(1, 1, 1);
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(h);
  if (m) return PDFLib.rgb(+m[1] / 255, +m[2] / 255, +m[3] / 255);
  let s = String(h).replace('#', '').trim();
  if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  if (s.length !== 6) return PDFLib.rgb(0, 0, 0);
  return PDFLib.rgb((parseInt(s.slice(0, 2), 16) || 0) / 255, (parseInt(s.slice(2, 4), 16) || 0) / 255, (parseInt(s.slice(4, 6), 16) || 0) / 255);
}

const wWinAnsi = (s) => String(s || '')
  .replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201c\u201d]/g, '"')
  .replace(/[\u2013\u2014\u2212]/g, '-')
  .replace(/\u2026/g, '...')
  .replace(/\u2192/g, '->')
  .replace(/[\u25aa\u25e6]/g, '\u2022')
  .replace(/\u2713/g, 'v')
  .replace(/[^\x09\x0a\x0d\x20-\xff\u2022]/g, '?');

const W_INDIC_RANGES = [
  [0x0900, 0x097F, 'indic/NotoSansDevanagari-Regular.ttf'],
  [0x0980, 0x09FF, 'indic/NotoSansBengali-Regular.ttf'],
  [0x0A00, 0x0A7F, 'indic/NotoSansGurmukhi-Regular.ttf'],
  [0x0A80, 0x0AFF, 'indic/NotoSansGujarati-Regular.ttf'],
  [0x0B80, 0x0BFF, 'indic/NotoSansTamil-Regular.ttf'],
  [0x0C00, 0x0C7F, 'indic/NotoSansTelugu-Regular.ttf'],
  [0x0C80, 0x0CFF, 'indic/NotoSansKannada-Regular.ttf'],
  [0x0D00, 0x0D7F, 'indic/NotoSansMalayalam-Regular.ttf']
];

function wFontSpec(fontCss) {
  const f = String(fontCss || ''), b = /\b(700|bold|black|heavy)\b/i.test(f), it = /italic|oblique/i.test(f);
  const afterPx = f.replace(/^.*?\d+(?:\.\d+)?px\s*/i, '');
  const primary = (afterPx.split(',')[0] || f).toLowerCase();
  let fam = 'Calibri';
  if (/courier|cousine|consol|mono|code/i.test(primary)) fam = 'Courier New';
  else if (/georgia|gelasio/i.test(primary)) fam = 'Georgia';
  else if (/cambria|caladea/i.test(primary)) fam = 'Cambria';
  else if (/times|tinos|garamond|palatino|serif/i.test(primary) && !/sans/i.test(primary)) fam = 'Times New Roman';
  else if (/arial|arimo|helvetica|verdana|tahoma|segoe/i.test(primary)) fam = 'Arial';
  else if (/notosans|noto sans/i.test(primary)) fam = 'Noto Sans';
  else if (/calibri|carlito/i.test(primary)) fam = 'Calibri';
  else if (/courier|cousine|consol|mono|code/i.test(f)) fam = 'Courier New';
  else if (/georgia|gelasio/i.test(f)) fam = 'Georgia';
  else if (/cambria|caladea/i.test(f)) fam = 'Cambria';
  else if (/times|tinos|garamond|palatino|serif/i.test(f) && !/sans/i.test(f)) fam = 'Times New Roman';
  else if (/notosans|noto sans/i.test(f)) fam = 'Noto Sans';
  else if (/arial|arimo|helvetica|verdana|tahoma|segoe/i.test(f)) fam = 'Arial';
  return { fam, bold: b, italic: it, key: `${fam}|${b ? 1 : 0}|${it ? 1 : 0}` };
}

function wShapeSvgPath(kind, X, Y, W, H, adj, path) {
  const a0 = adj && adj[0] !== undefined && !isNaN(adj[0]) ? adj[0] : null, ss = Math.min(W, H), f = (v) => v.toFixed(2);
  switch (kind) {
    case 'ellipse': case 'cloud': {
      const rx = W / 2, ry = H / 2, cx = X + rx, cy = Y + ry, kx = rx * 0.552285, ky = ry * 0.552285;
      return `M ${f(cx)} ${f(Y)} C ${f(cx + kx)} ${f(Y)} ${f(X + W)} ${f(cy - ky)} ${f(X + W)} ${f(cy)} C ${f(X + W)} ${f(cy + ky)} ${f(cx + kx)} ${f(Y + H)} ${f(cx)} ${f(Y + H)} C ${f(cx - kx)} ${f(Y + H)} ${f(X)} ${f(cy + ky)} ${f(X)} ${f(cy)} C ${f(X)} ${f(cy - ky)} ${f(cx - kx)} ${f(Y)} ${f(cx)} ${f(Y)} Z`;
    }
    case 'roundRect': {
      const r = Math.min(ss * ((a0 ?? 16667) / 100000), W / 2, H / 2);
      if (r <= 0.25) return `M ${f(X)} ${f(Y)} L ${f(X + W)} ${f(Y)} L ${f(X + W)} ${f(Y + H)} L ${f(X)} ${f(Y + H)} Z`;
      const k = r * 0.552285;
      return `M ${f(X + r)} ${f(Y)} L ${f(X + W - r)} ${f(Y)} C ${f(X + W - r + k)} ${f(Y)} ${f(X + W)} ${f(Y + r - k)} ${f(X + W)} ${f(Y + r)} L ${f(X + W)} ${f(Y + H - r)} C ${f(X + W)} ${f(Y + H - r + k)} ${f(X + W - r + k)} ${f(Y + H)} ${f(X + W - r)} ${f(Y + H)} L ${f(X + r)} ${f(Y + H)} C ${f(X + r - k)} ${f(Y + H)} ${f(X)} ${f(Y + H - r + k)} ${f(X)} ${f(Y + H - r)} L ${f(X)} ${f(Y + r)} C ${f(X)} ${f(Y + r - k)} ${f(X + r - k)} ${f(Y)} ${f(X + r)} ${f(Y)} Z`;
    }
    case 'triangle': { const a = (a0 ?? 50000) / 100000; return `M ${f(X + W * a)} ${f(Y)} L ${f(X + W)} ${f(Y + H)} L ${f(X)} ${f(Y + H)} Z`; }
    case 'rtTriangle': return `M ${f(X)} ${f(Y)} L ${f(X + W)} ${f(Y + H)} L ${f(X)} ${f(Y + H)} Z`;
    case 'diamond': return `M ${f(X + W / 2)} ${f(Y)} L ${f(X + W)} ${f(Y + H / 2)} L ${f(X + W / 2)} ${f(Y + H)} L ${f(X)} ${f(Y + H / 2)} Z`;
    case 'parallelogram': { const d = ss * ((a0 ?? 25000) / 100000); return `M ${f(X + d)} ${f(Y)} L ${f(X + W)} ${f(Y)} L ${f(X + W - d)} ${f(Y + H)} L ${f(X)} ${f(Y + H)} Z`; }
    case 'trapezoid': { const d = ss * ((a0 ?? 25000) / 100000); return `M ${f(X + d)} ${f(Y)} L ${f(X + W - d)} ${f(Y)} L ${f(X + W)} ${f(Y + H)} L ${f(X)} ${f(Y + H)} Z`; }
    case 'hexagon': { const d = ss * ((a0 ?? 25000) / 100000); return `M ${f(X + d)} ${f(Y)} L ${f(X + W - d)} ${f(Y)} L ${f(X + W)} ${f(Y + H / 2)} L ${f(X + W - d)} ${f(Y + H)} L ${f(X + d)} ${f(Y + H)} L ${f(X)} ${f(Y + H / 2)} Z`; }
    case 'homePlate': { const d = ss * ((a0 ?? 50000) / 100000); return `M ${f(X)} ${f(Y)} L ${f(X + W - d)} ${f(Y)} L ${f(X + W)} ${f(Y + H / 2)} L ${f(X + W - d)} ${f(Y + H)} L ${f(X)} ${f(Y + H)} Z`; }
    case 'pentagon': return `M ${f(X + W / 2)} ${f(Y)} L ${f(X + W)} ${f(Y + H * 0.38)} L ${f(X + W * 0.81)} ${f(Y + H)} L ${f(X + W * 0.19)} ${f(Y + H)} L ${f(X)} ${f(Y + H * 0.38)} Z`;
    case 'star5': { const cx = X + W / 2, cy = Y + H / 2, R = Math.min(W, H) / 2, r2 = R * 0.382; let d = ''; for (let i = 0; i < 10; i++) { const rr = i % 2 ? r2 : R, an = -Math.PI / 2 + i * Math.PI / 5; d += (i ? ' L ' : 'M ') + f(cx + rr * Math.cos(an) * (W / Math.min(W, H))) + ' ' + f(cy + rr * Math.sin(an) * (H / Math.min(W, H))); } return d + ' Z'; }
    case 'rightArrow': { const t = H * 0.25, hd = Math.min(W * 0.5, H * 0.5); return `M ${f(X)} ${f(Y + t)} L ${f(X + W - hd)} ${f(Y + t)} L ${f(X + W - hd)} ${f(Y)} L ${f(X + W)} ${f(Y + H / 2)} L ${f(X + W - hd)} ${f(Y + H)} L ${f(X + W - hd)} ${f(Y + H - t)} L ${f(X)} ${f(Y + H - t)} Z`; }
    case 'leftArrow': { const t = H * 0.25, hd = Math.min(W * 0.5, H * 0.5); return `M ${f(X + W)} ${f(Y + t)} L ${f(X + hd)} ${f(Y + t)} L ${f(X + hd)} ${f(Y)} L ${f(X)} ${f(Y + H / 2)} L ${f(X + hd)} ${f(Y + H)} L ${f(X + hd)} ${f(Y + H - t)} L ${f(X + W)} ${f(Y + H - t)} Z`; }
    case 'upArrow': { const t = W * 0.25, hd = Math.min(H * 0.5, W * 0.5); return `M ${f(X + t)} ${f(Y + H)} L ${f(X + t)} ${f(Y + hd)} L ${f(X)} ${f(Y + hd)} L ${f(X + W / 2)} ${f(Y)} L ${f(X + W)} ${f(Y + hd)} L ${f(X + W - t)} ${f(Y + hd)} L ${f(X + W - t)} ${f(Y + H)} Z`; }
    case 'downArrow': { const t = W * 0.25, hd = Math.min(H * 0.5, W * 0.5); return `M ${f(X + t)} ${f(Y)} L ${f(X + t)} ${f(Y + H - hd)} L ${f(X)} ${f(Y + H - hd)} L ${f(X + W / 2)} ${f(Y + H)} L ${f(X + W)} ${f(Y + H - hd)} L ${f(X + W - t)} ${f(Y + H - hd)} L ${f(X + W - t)} ${f(Y)} Z`; }
    case 'chevron': { const d = ss * ((a0 ?? 50000) / 100000); return `M ${f(X)} ${f(Y)} L ${f(X + W - d)} ${f(Y)} L ${f(X + W)} ${f(Y + H / 2)} L ${f(X + W - d)} ${f(Y + H)} L ${f(X)} ${f(Y + H)} L ${f(X + d)} ${f(Y + H / 2)} Z`; }
    case 'plus': { const t = ss * 0.33; return `M ${f(X + t)} ${f(Y)} L ${f(X + W - t)} ${f(Y)} L ${f(X + W - t)} ${f(Y + t)} L ${f(X + W)} ${f(Y + t)} L ${f(X + W)} ${f(Y + H - t)} L ${f(X + W - t)} ${f(Y + H - t)} L ${f(X + W - t)} ${f(Y + H)} L ${f(X + t)} ${f(Y + H)} L ${f(X + t)} ${f(Y + H - t)} L ${f(X)} ${f(Y + H - t)} L ${f(X)} ${f(Y + t)} L ${f(X + t)} ${f(Y + t)} Z`; }
    case 'cust': if (path && path.length) { return path.map((c) => c[0] === 'M' ? `M ${f(X + c[1] * W)} ${f(Y + c[2] * H)}` : c[0] === 'L' ? `L ${f(X + c[1] * W)} ${f(Y + c[2] * H)}` : c[0] === 'C' ? `C ${f(X + c[1] * W)} ${f(Y + c[2] * H)} ${f(X + c[3] * W)} ${f(Y + c[4] * H)} ${f(X + c[5] * W)} ${f(Y + c[6] * H)}` : c[0] === 'Q' ? `Q ${f(X + c[1] * W)} ${f(Y + c[2] * H)} ${f(X + c[3] * W)} ${f(Y + c[4] * H)}` : 'Z').join(' '); }
    default: return `M ${f(X)} ${f(Y)} L ${f(X + W)} ${f(Y)} L ${f(X + W)} ${f(Y + H)} L ${f(X)} ${f(Y + H)} Z`;
  }
}

async function fetchIndicFontBytesWorker(relFile) {
  if (wFontBytesCache.has(relFile)) return wFontBytesCache.get(relFile);
  const resp = await fetch('../fonts/' + relFile);
  if (!resp.ok) throw new Error('Font fetch failed: ' + relFile);
  const u8 = new Uint8Array(await resp.arrayBuffer());
  wFontBytesCache.set(relFile, u8);
  return u8;
}

async function pagesToPdfWorkerJob(payload) {
  ensurePdfLib();
  const { pages, images, author } = payload; // images: [{ bytes, kind }]
  const doc = await PDFLib.PDFDocument.create();
  const fk = (typeof fontkit !== 'undefined' ? fontkit : (self.window && self.window.fontkit)) || null;
  if (fk) doc.registerFontkit(fk);
  const sf = PDFLib.StandardFonts;
  const SFMAP = { H: sf.Helvetica, HB: sf.HelveticaBold, HI: sf.HelveticaOblique, HBI: sf.HelveticaBoldOblique, T: sf.TimesRoman, TB: sf.TimesRomanBold, TI: sf.TimesRomanItalic, TBI: sf.TimesRomanBoldItalic, C: sf.Courier, CB: sf.CourierBold, CI: sf.CourierOblique, CBI: sf.CourierBoldOblique };
  const stdKey = (fontCss) => {
    const f = String(fontCss || ''), b = /\b(700|bold|black|heavy)\b/i.test(f), i = /italic|oblique/i.test(f);
    const fam = /mono|courier|consol/i.test(f) ? 'C' : (/times|serif|georgia|cambria/i.test(f) && !/sans/i.test(f)) ? 'T' : 'H';
    return fam + (b ? 'B' : '') + (i ? 'I' : '');
  };
  const stdFonts = {};
  const ttfFonts = {};
  const neededTtfSpecs = new Map();
  const neededIndic = new Set();
  for (const pg of pages) {
    if (pg.rasterIdx != null || !pg.ops) continue;
    for (const q of pg.ops) {
      if (q.t === 'tx' && q.s) {
        const sp = wFontSpec(q.font);
        neededTtfSpecs.set(sp.key, sp);
        for (const ch of String(q.s)) {
          const cp = ch.codePointAt(0);
          for (const [lo, hi, file] of W_INDIC_RANGES) {
            if (cp >= lo && cp <= hi) { neededIndic.add(file); break; }
          }
        }
      }
    }
  }
  const embedTtfSpec = async (key, sp) => {
    if (ttfFonts[key] || !fk) return ttfFonts[key] || null;
    try {
      const bytes = await fetchFontBytesWorker(sp.fam, sp.bold, sp.italic);
      let f;
      try { f = await doc.embedFont(bytes, { subset: true }); } catch { f = await doc.embedFont(bytes, { subset: false }); }
      ttfFonts[key] = f;
      return f;
    } catch { return null; }
  };
  const embedIndicFile = async (file) => {
    if (ttfFonts[file] || !fk) return ttfFonts[file] || null;
    try {
      const bytes = await fetchIndicFontBytesWorker(file);
      let f;
      try { f = await doc.embedFont(bytes, { subset: true }); } catch { f = await doc.embedFont(bytes, { subset: false }); }
      ttfFonts[file] = f;
      return f;
    } catch { return null; }
  };
  const embImages = new Array((images || []).length);
  await Promise.all([
    embedTtfSpec('Calibri|0|0', { fam: 'Calibri', bold: false, italic: false }),
    embedTtfSpec('Noto Sans|0|0', { fam: 'Noto Sans', bold: false, italic: false }),
    ...[...neededTtfSpecs.entries()].map(([k, sp]) => embedTtfSpec(k, sp)),
    ...[...neededIndic].map((file) => embedIndicFile(file)),
    Promise.all((images || []).map(async (it, i) => {
      if (!it || !it.bytes) return;
      const u8 = new Uint8Array(it.bytes);
      try {
        embImages[i] = it.kind === 'jpg' ? await doc.embedJpg(u8) : await doc.embedPng(u8);
      } catch {
        try { embImages[i] = await doc.embedPng(u8); } catch {}
      }
    }))
  ]);
  const getFontW = async (fontCss) => {
    const sp = wFontSpec(fontCss);
    if (ttfFonts[sp.key]) return ttfFonts[sp.key];
    if (fk) {
      const f = await embedTtfSpec(sp.key, sp);
      if (f) return f;
    }
    const sk = stdKey(fontCss);
    if (!stdFonts[sk]) stdFonts[sk] = await doc.embedFont(SFMAP[sk]);
    return stdFonts[sk];
  };
  const fbNoto = ttfFonts['Noto Sans|0|0'] || null;
  const fallbackStdH = ttfFonts['Calibri|0|0'] || await doc.embedFont(sf.Helvetica);
  const canFontCp = (f, cp) => (f && f.embedder && f.embedder.font && typeof f.embedder.font.hasGlyphForCodePoint === 'function')
    ? f.embedder.font.hasGlyphForCodePoint(cp) : cp < 0x100;
  const drawVecTextW = (p, pgH, q, priFont) => {
    const raw = String(q.s || '');
    if (!raw) return;
    const mSz = /([\d.]+)px/.exec(q.font || ''), sz = Math.max(1, q.sz || (mSz ? +mSz[1] : 10));
    const col = wToPdfRgb(q.color || '#111111'), yBase = pgH - q.y;
    const allPri = [...raw].every((ch) => canFontCp(priFont, ch.codePointAt(0)));
    if (allPri) {
      p.drawText(raw, { x: q.x, y: yBase, size: sz, font: priFont, color: col });
      return;
    }
    let cx = q.x, buf = '', curFont = priFont;
    const flush = () => {
      if (!buf) return;
      try { p.drawText(buf, { x: cx, y: yBase, size: sz, font: curFont, color: col }); cx += curFont.widthOfTextAtSize(buf, sz); } catch {}
      buf = '';
    };
    for (const ch of raw) {
      const cp = ch.codePointAt(0);
      if (cp === 0x2713 || cp === 0x2714) {
        flush();
        const cw = sz * 0.72, px = cx, py = yBase;
        try {
          p.drawLine({ start: { x: px + cw * 0.12, y: py + sz * 0.35 }, end: { x: px + cw * 0.42, y: py + sz * 0.08 }, thickness: Math.max(0.7, sz * 0.11), color: col });
          p.drawLine({ start: { x: px + cw * 0.42, y: py + sz * 0.08 }, end: { x: px + cw * 0.92, y: py + sz * 0.78 }, thickness: Math.max(0.7, sz * 0.11), color: col });
        } catch {}
        cx += cw;
        continue;
      }
      let f = priFont;
      if (!canFontCp(f, cp)) {
        for (const [lo, hi, file] of W_INDIC_RANGES) {
          if (cp >= lo && cp <= hi && ttfFonts[file] && canFontCp(ttfFonts[file], cp)) { f = ttfFonts[file]; break; }
        }
        if (f === priFont && fbNoto && canFontCp(fbNoto, cp)) f = fbNoto;
      }
      if (!canFontCp(f, cp)) {
        flush();
        const safe = wWinAnsi(ch);
        if (safe && safe !== '?') { try { p.drawText(safe, { x: cx, y: yBase, size: sz, font: priFont, color: col }); cx += priFont.widthOfTextAtSize(safe, sz); } catch {} }
        continue;
      }
      if (f !== curFont && buf) flush();
      curFont = f;
      buf += ch;
    }
    flush();
  };
  const coalesceOpsW = (ops) => {
    const out = [];
    for (const q of ops) {
      if (q.t === 'tx' && !q.rtl && out.length) {
        const prev = out[out.length - 1];
        const sz = q.sz || 11;
        if (prev.t === 'tx' && !prev.rtl && Math.abs(prev.y - q.y) < 0.6 && prev.font === q.font && (prev.color || '') === (q.color || '') && !prev.fld && !q.fld) {
          const prevEnd = prev.x + (prev.w || 0);
          const gap = q.x - prevEnd;
          if (gap >= -1.5 && gap <= sz * 0.85) {
            const needSpace = gap > sz * 0.12 && !/\s$/.test(prev.s) && !/^\s/.test(q.s);
            out[out.length - 1] = { ...prev, s: prev.s + (needSpace ? ' ' : '') + q.s, w: Math.max(prev.w || 0, (q.x + (q.w || 0)) - prev.x) };
            continue;
          }
        }
      }
      out.push(q);
    }
    return out;
  };
  for (const pg of pages) {
    const p = doc.addPage([pg.w, pg.h]);
    if (pg.rasterIdx != null && embImages[pg.rasterIdx]) {
      p.drawRectangle({ x: 0, y: 0, width: pg.w, height: pg.h, color: wToPdfRgb(pg.bg || '#ffffff') });
      p.drawImage(embImages[pg.rasterIdx], { x: 0, y: 0, width: pg.w, height: pg.h });
      for (const t of pg.ghostTx || []) {
        const s = String(t.s || '');
        if (!s.trim()) continue;
        try { p.drawText(s, { x: t.x, y: pg.h - t.y, size: Math.max(1, t.sz || 10), font: fallbackStdH, opacity: 0 }); } catch {
          try { const ws = wWinAnsi(s); if (ws.trim()) p.drawText(ws, { x: t.x, y: pg.h - t.y, size: Math.max(1, t.sz || 10), font: fallbackStdH, opacity: 0 }); } catch {}
        }
      }
      continue;
    }
    p.drawRectangle({ x: 0, y: 0, width: pg.w, height: pg.h, color: wToPdfRgb(pg.bg || '#ffffff') });
    for (const q of coalesceOpsW(pg.ops || [])) {
      try {
        if (q.t === 'cl') {
          p.pushOperators(PDFLib.pushGraphicsState(), PDFLib.rectangle(q.x, pg.h - q.y - q.h, Math.max(0.1, q.w), Math.max(0.1, q.h)), PDFLib.clip(), PDFLib.endPath());
        } else if (q.t === 'sv') {
          const th = -(q.rot || 0), cos = Math.cos(th), sin = Math.sin(th), cyP = pg.h - q.cy;
          p.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(cos, sin, -sin, cos, q.cx - q.cx * cos + cyP * sin, cyP - q.cx * sin - cyP * cos));
        } else if (q.t === 'rs') {
          p.pushOperators(PDFLib.popGraphicsState());
        } else if (q.t === 'r') {
          p.drawRectangle({ x: q.x, y: pg.h - q.y - q.h, width: Math.max(0.1, q.w), height: Math.max(0.1, q.h), color: wToPdfRgb(q.f) });
        } else if (q.t === 'l') {
          const lo = { start: { x: q.x1, y: pg.h - q.y1 }, end: { x: q.x2, y: pg.h - q.y2 }, thickness: Math.max(0.35, q.w || 0.5), color: wToPdfRgb(q.c || '#000000') };
          if (q.d && q.d.length) lo.dashArray = q.d;
          p.drawLine(lo);
        } else if (q.t === 'shape') {
          if (q.kind === 'line') {
            if (q.line) {
              const lw = Math.max(0.35, q.line.w || 1), lo = { start: { x: q.x, y: pg.h - q.y }, end: { x: q.x + q.w, y: pg.h - q.y - q.h }, thickness: lw, color: wToPdfRgb(q.line.c || '#000000'), opacity: q.line.a ?? 1 };
              const d = q.line.dash;
              if (d === 'dash') lo.dashArray = [4 * lw, 3 * lw]; else if (d === 'sysDash') lo.dashArray = [3 * lw, lw]; else if (d === 'dot' || d === 'sysDot') lo.dashArray = [lw, lw]; else if (d === 'lgDash') lo.dashArray = [8 * lw, 3 * lw];
              p.drawLine(lo);
            }
          } else {
            if (q.fh || q.fv) {
              const fx = q.fh ? -1 : 1, fy = q.fv ? -1 : 1, cxF = q.x + q.w / 2, cyF = pg.h - (q.y + q.h / 2);
              p.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(fx, 0, 0, fy, q.fh ? 2 * cxF : 0, q.fv ? 2 * cyF : 0));
            }
            const so = {};
            if (q.fill && q.fill.t === 's') { so.color = wToPdfRgb(q.fill.c); so.opacity = q.fill.a ?? 1; }
            if (q.line) {
              const lw = Math.max(0.35, q.line.w || 1), d = q.line.dash;
              so.borderColor = wToPdfRgb(q.line.c || '#000000'); so.borderWidth = lw; so.borderOpacity = q.line.a ?? 1;
              if (d === 'dash') so.borderDashArray = [4 * lw, 3 * lw]; else if (d === 'sysDash') so.borderDashArray = [3 * lw, lw]; else if (d === 'dot' || d === 'sysDot') so.borderDashArray = [lw, lw]; else if (d === 'lgDash') so.borderDashArray = [8 * lw, 3 * lw];
            }
            if (!q.kind || q.kind === 'rect') {
              p.drawRectangle({ x: q.x, y: pg.h - q.y - q.h, width: Math.max(0.1, q.w), height: Math.max(0.1, q.h), ...so });
            } else {
              p.drawSvgPath(wShapeSvgPath(q.kind, q.x, q.y, q.w, q.h, q.adj, q.path), { x: 0, y: pg.h, scale: 1, ...so });
            }
            if (q.fh || q.fv) p.pushOperators(PDFLib.popGraphicsState());
          }
        } else if (q.t === 'tx') {
          const fnt = await getFontW(q.font);
          drawVecTextW(p, pg.h, q, fnt);
        } else if (q.t === 'im' && q.imgIdx != null && embImages[q.imgIdx]) {
          if (q.fh || q.fv) {
            const fx = q.fh ? -1 : 1, fy = q.fv ? -1 : 1, cxF = q.x + q.w / 2, cyF = pg.h - (q.y + q.h / 2);
            p.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(fx, 0, 0, fy, q.fh ? 2 * cxF : 0, q.fv ? 2 * cyF : 0));
            p.drawImage(embImages[q.imgIdx], { x: q.x, y: pg.h - q.y - q.h, width: q.w, height: q.h });
            p.pushOperators(PDFLib.popGraphicsState());
          } else {
            p.drawImage(embImages[q.imgIdx], { x: q.x, y: pg.h - q.y - q.h, width: q.w, height: q.h });
          }
        }
      } catch {}
    }
  }
  if (author) doc.setAuthor(author);
  doc.setProducer('Pixel Page');
  const u8 = await doc.save();
  return { result: u8.buffer, transfers: [u8.buffer] };
}

function hideTextInStreamBytesW(bytes) {
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  let res = '', i = 0;
  const n = str.length;
  const isWs = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f' || c === '\0';
  const isDelim = (c) => isWs(c) || '()<>[]{}/%'.includes(c);
  let inInlineDict = false;
  while (i < n) {
    const ch = str[i];
    if (ch === '(') {
      let j = i + 1, depth = 1;
      while (j < n && depth > 0) {
        if (str[j] === '\\') { j += 2; continue; }
        if (str[j] === '(') depth++; else if (str[j] === ')') depth--;
        j++;
      }
      res += str.slice(i, j); i = j; continue;
    }
    if (ch === '<' && str[i + 1] !== '<') {
      let j = str.indexOf('>', i); if (j < 0) j = n - 1;
      res += str.slice(i, j + 1); i = j + 1; continue;
    }
    if (ch === '%') {
      let j = str.indexOf('\n', i); if (j < 0) j = n;
      res += str.slice(i, j); i = j; continue;
    }
    if (ch === '/') {
      let j = i + 1; while (j < n && !isDelim(str[j])) j++;
      res += str.slice(i, j); i = j; continue;
    }
    if (!isDelim(ch)) {
      let j = i; while (j < n && !isDelim(str[j])) j++;
      const tok = str.slice(i, j);
      if (tok === 'BI') { inInlineDict = true; res += tok; i = j; continue; }
      if (inInlineDict && tok === 'ID') {
        inInlineDict = false;
        let pos = j + (j < n && isWs(str[j]) ? 1 : 0);
        res += str.slice(i, pos);
        let endPos = n;
        for (let k = pos; k + 2 < n; k++) {
          if (isWs(str[k]) && str[k + 1] === 'E' && str[k + 2] === 'I' && (k + 3 >= n || isDelim(str[k + 3]))) {
            endPos = k; break;
          }
        }
        res += str.slice(pos, endPos); i = endPos; continue;
      }
      if (tok === 'BT') { res += 'BT 3 Tr'; i = j; continue; }
      if (tok === 'Tr') {
        const m = /([0-7])(\s*)$/.exec(res);
        if (m) { res = res.slice(0, res.length - m[0].length) + ((+m[1]) >= 4 ? '7' : '3') + m[2] + 'Tr'; i = j; continue; }
      }
      res += tok; i = j; continue;
    }
    res += ch; i++;
  }
  const outU8 = new Uint8Array(res.length);
  for (let k = 0; k < res.length; k++) outU8[k] = res.charCodeAt(k) & 255;
  return outU8;
}

async function stripPdfGraphicsOnlyWorker(srcU8) {
  const pdf = await PDFLib.PDFDocument.load(srcU8, { ignoreEncryption: true });
  const seen = new Set();
  const procStreamObj = (obj) => {
    if (!obj || !obj.dict || seen.has(obj)) return;
    seen.add(obj);
    try {
      const rawBytes = PDFLib.decodePDFRawStream(obj).decode();
      const upd = hideTextInStreamBytesW(rawBytes);
      const cleanDict = obj.dict.clone(pdf.context);
      cleanDict.delete(PDFLib.PDFName.of('Length'));
      cleanDict.delete(PDFLib.PDFName.of('Filter'));
      cleanDict.delete(PDFLib.PDFName.of('DecodeParms'));
      const comp = pdf.context.flateStream(upd, cleanDict);
      const ref = pdf.context.getObjectRef(obj);
      if (ref) pdf.context.assign(ref, comp);
    } catch {}
  };
  const visitResources = (res) => {
    if (!res || !(res instanceof PDFLib.PDFDict)) return;
    const xo = res.lookupMaybe(PDFLib.PDFName.of('XObject'), PDFLib.PDFDict);
    if (xo) {
      for (const [, v] of xo.entries()) {
        const obj = pdf.context.lookup(v);
        if (obj && obj.dict && obj.dict.get(PDFLib.PDFName.of('Subtype')) === PDFLib.PDFName.of('Form')) {
          const wasSeen = seen.has(obj);
          procStreamObj(obj);
          if (!wasSeen) {
            const subRes = obj.dict.lookupMaybe(PDFLib.PDFName.of('Resources'), PDFLib.PDFDict);
            if (subRes) visitResources(subRes);
          }
        }
      }
    }
  };
  for (const pg of pdf.getPages()) {
    const cRef = pg.node.get(PDFLib.PDFName.of('Contents'));
    const refs = cRef instanceof PDFLib.PDFArray ? cRef.asArray() : (cRef ? [cRef] : []);
    for (const r of refs) {
      const obj = pdf.context.lookup(r);
      if (obj) procStreamObj(obj);
    }
    visitResources(pg.node.Resources());
  }
  return await pdf.save();
}

function wWordWrap(text, maxW, measureFn) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? cur + ' ' + w : w;
    if (!cur || measureFn(cand) <= maxW) { cur = cand; }
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

async function translateKeepLayoutWorkerJob(payload) {
  ensurePdfLib();
  const { origBuf, pagesMeta, translations, targetInfo, author } = payload;
  const origU8 = new Uint8Array(origBuf);
  const hasNative = pagesMeta.some((p) => !p.isScanned);
  const baseU8 = hasNative ? await stripPdfGraphicsOnlyWorker(origU8) : origU8;
  const outDoc = await PDFLib.PDFDocument.load(baseU8, { ignoreEncryption: true });
  if (typeof fontkit !== 'undefined') outDoc.registerFontkit(fontkit);

  const embeddedFonts = new Map();
  const loadFont = async (fam, bold, italic) => {
    const fk = `${fam}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
    if (embeddedFonts.has(fk)) return embeddedFonts.get(fk);
    try {
      const fb = await fetchFontBytesWorker(fam, bold, italic);
      let f;
      try {
        f = await outDoc.embedFont(fb, { subset: true });
      } catch {
        f = await outDoc.embedFont(fb, { subset: false });
      }
      embeddedFonts.set(fk, f);
      return f;
    } catch {
      const std = await outDoc.embedFont(PDFLib.StandardFonts.Helvetica);
      embeddedFonts.set(fk, std);
      return std;
    }
  };
  const fallbackArial = await loadFont('Arial', false, false);
  for (const pm of pagesMeta) {
    for (const blk of pm.blocks) await loadFont(blk.fontFamily, blk.bold, blk.italic);
  }

  let trIdx = 0;
  for (let pi = 0; pi < pagesMeta.length; pi++) {
    const pm = pagesMeta[pi], page = outDoc.getPage(pi), rtl = !!targetInfo.rtl;
    for (const blk of pm.blocks) {
      const translated = translations[trIdx++] || blk.text;
      const font = await loadFont(blk.fontFamily, blk.bold, blk.italic) || fallbackArial;
      const boxW = Math.max(blk.w || 40, blk.maxW || 40);
      const maxH = blk.maxH || (blk.fontSize * 3);
      let sz = blk.fontSize || 11;
      const minSz = Math.max(5.5, sz * 0.55);
      const safeText = String(translated || '');
      const measure = (s, fs) => { try { return font.widthOfTextAtSize(s, fs); } catch { return s.length * fs * 0.52; } };
      let lines = [safeText];
      for (; sz >= minSz; sz -= 0.5) {
        lines = wWordWrap(safeText, boxW, (s) => measure(s, sz));
        const maxLines = Math.max(1, Math.floor((maxH + sz * 0.35) / (sz * (blk.lineSpacing || 1.2))));
        if (lines.length <= maxLines && Math.max(...lines.map((l) => measure(l, sz)), 0) <= boxW * 1.05) break;
      }
      const lh = sz * (blk.lineSpacing || 1.2);
      const lineWidths = lines.map((l) => measure(l, sz));
      if (pm.isScanned && blk.bgColor) {
        page.drawRectangle({ x: Math.max(0, blk.x - 1.5), y: Math.max(0, blk.y - blk.fontSize * 0.35), width: Math.min(pm.pageW - Math.max(0, blk.x - 1.5), boxW + 3), height: blk.fontSize * 1.25 + 2, color: wToPdfRgb(blk.bgColor) });
      }
      if (blk.highlight && !pm.isScanned) {
        page.drawRectangle({ x: blk.x - 1, y: blk.y - sz * 0.25, width: Math.max(...lineWidths, blk.w) + 2, height: sz * 1.15, color: wToPdfRgb(blk.highlight), opacity: 0.45 });
      }
      const pdfColor = wToPdfRgb(blk.color || '#111111');
      let align = blk.align || 'left'; if (rtl && align === 'left') align = 'right';
      for (let li = 0; li < lines.length; li++) {
        const lw = lineWidths[li] || 0, baselineY = blk.y - li * lh;
        let drawX = blk.x;
        if (align === 'center') drawX = blk.x + (blk.w - lw) / 2;
        else if (align === 'right') drawX = blk.x + Math.max(blk.w, blk.x1 ? blk.x1 - blk.x : blk.w) - lw;
        try {
          page.drawText(lines[li], { x: Math.max(4, drawX), y: Math.max(4, baselineY), size: sz, font, color: pdfColor, opacity: typeof blk.alpha === 'number' ? blk.alpha : 1, rotate: Math.abs(blk.angleDeg || 0) > 4 ? PDFLib.degrees(blk.angleDeg) : undefined });
        } catch {
          page.drawText(wWinAnsi(lines[li]), { x: Math.max(4, drawX), y: Math.max(4, baselineY), size: sz, font: fallbackArial, color: pdfColor });
        }
      }
    }
  }
  if (author) outDoc.setAuthor(author);
  outDoc.setProducer('Pixel Page PDF Translator');
  const u8 = await outDoc.save({ useObjectStreams: true });
  return { result: u8.buffer, transfers: [u8.buffer] };
}

async function wDeflateRaw(u8) {
  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate');
    const wr = cs.writable.getWriter();
    wr.write(u8);
    wr.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  }
  ensureZip();
  const z = new JSZip();
  z.file('d', u8, { compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const zipBytes = await z.generateAsync({ type: 'uint8array' });
  // Fallback if CompressionStream unavailable: return uncompressed DEFLATE blocks wrapped in zlib
  const blocks = [];
  blocks.push(0x78, 0x01);
  let pos = 0;
  while (pos < u8.length) {
    const chunk = Math.min(65535, u8.length - pos);
    const last = (pos + chunk >= u8.length) ? 1 : 0;
    blocks.push(last, chunk & 255, chunk >> 8, (~chunk) & 255, ((~chunk) >> 8) & 255);
    for (let i = 0; i < chunk; i++) blocks.push(u8[pos + i]);
    pos += chunk;
  }
  let s1 = 1, s2 = 0;
  for (let i = 0; i < u8.length; i++) { s1 = (s1 + u8[i]) % 65521; s2 = (s2 + s1) % 65521; }
  blocks.push((s2 >> 8) & 255, s2 & 255, (s1 >> 8) & 255, s1 & 255);
  void zipBytes;
  return new Uint8Array(blocks);
}

let _wCrcTbl = null;
function wCrc32(buf, start, len) {
  if (!_wCrcTbl) {
    _wCrcTbl = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      _wCrcTbl[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < start + len; i++) c = _wCrcTbl[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function workerBuildIndexedPng(rgba, w, h, maxColors) {
  const n = w * h;
  const counts = new Map();
  const step = Math.max(1, Math.floor(n / 70000));
  let hasAlpha = false;
  for (let p = 0; p < n; p += step) {
    const i = p * 4;
    const a = rgba[i + 3];
    if (a < 254) hasAlpha = true;
    const k = ((rgba[i] >> 3) << 13) | ((rgba[i + 1] >> 3) << 8) | ((rgba[i + 2] >> 3) << 3) | (a >> 5);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  if (!hasAlpha) {
    const ck = Math.max(1, Math.floor(n / 16000));
    for (let p = 0; p < n; p += ck) {
      if (rgba[p * 4 + 3] < 254) { hasAlpha = true; break; }
    }
  }
  const buckets = [];
  for (const [k, c] of counts.entries()) {
    buckets.push({
      r: Math.min(255, ((k >> 13) & 31) * 8 + 4),
      g: Math.min(255, ((k >> 8) & 31) * 8 + 4),
      b: Math.min(255, ((k >> 3) & 31) * 8 + 4),
      a: (k & 7) === 7 ? 255 : Math.min(255, (k & 7) * 36),
      c
    });
  }
  if (!buckets.length) buckets.push({ r: 0, g: 0, b: 0, a: 255, c: 1 });
  const boxes = [buckets];
  while (boxes.length < maxColors) {
    let bi = -1, bs = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].length < 2) continue;
      let s = 0;
      for (const p of boxes[i]) s += p.c;
      if (s > bs) { bs = s; bi = i; }
    }
    if (bi < 0) break;
    const bx = boxes[bi];
    let mnR = 255, mxR = 0, mnG = 255, mxG = 0, mnB = 255, mxB = 0, mnA = 255, mxA = 0, tot = 0;
    for (const p of bx) {
      if (p.r < mnR) mnR = p.r; if (p.r > mxR) mxR = p.r;
      if (p.g < mnG) mnG = p.g; if (p.g > mxG) mxG = p.g;
      if (p.b < mnB) mnB = p.b; if (p.b > mxB) mxB = p.b;
      if (p.a < mnA) mnA = p.a; if (p.a > mxA) mxA = p.a;
      tot += p.c;
    }
    const rr = mxR - mnR, gr = mxG - mnG, br = mxB - mnB, ar = (mxA - mnA) * 2;
    const axis = ar >= rr && ar >= gr && ar >= br ? 'a' : (rr >= gr && rr >= br ? 'r' : (gr >= br ? 'g' : 'b'));
    bx.sort((u, v) => u[axis] - v[axis]);
    let acc = 0, cut = 1, half = tot / 2;
    for (let i = 0; i < bx.length; i++) {
      acc += bx[i].c;
      if (acc >= half) { cut = Math.max(1, Math.min(bx.length - 1, i + 1)); break; }
    }
    boxes.splice(bi, 1, bx.slice(0, cut), bx.slice(cut));
  }
  const palLen = boxes.length;
  const pr = new Uint8Array(palLen), pg = new Uint8Array(palLen), pb = new Uint8Array(palLen), pa = new Uint8Array(palLen);
  for (let i = 0; i < palLen; i++) {
    let sr = 0, sg = 0, sb = 0, sa = 0, sc = 0;
    for (const p of boxes[i]) { sr += p.r * p.c; sg += p.g * p.c; sb += p.b * p.c; sa += p.a * p.c; sc += p.c; }
    const inv = 1 / Math.max(1, sc);
    pr[i] = Math.round(sr * inv); pg[i] = Math.round(sg * inv); pb[i] = Math.round(sb * inv);
    pa[i] = hasAlpha ? Math.round(sa * inv) : 255;
  }
  const lut = new Int16Array(65536).fill(-1);
  const raw = new Uint8Array(h * (w + 1));
  let rp = 0;
  for (let y = 0; y < h; y++) {
    raw[rp++] = 0;
    for (let x = 0; x < w; x++) {
      const i4 = (y * w + x) * 4;
      const r = rgba[i4], g = rgba[i4 + 1], b = rgba[i4 + 2], a = rgba[i4 + 3];
      const key = ((r >> 4) << 12) | ((g >> 4) << 8) | ((b >> 4) << 4) | (a >> 4);
      let best = lut[key];
      if (best < 0) {
        let bd = 1e9; best = 0;
        for (let k = 0; k < palLen; k++) {
          const dr = pr[k] - r, dg = pg[k] - g, db = pb[k] - b, da = hasAlpha ? (pa[k] - a) * 2 : 0;
          const d = dr * dr + dg * dg + db * db + da * da;
          if (d < bd) { bd = d; best = k; }
        }
        lut[key] = best;
      }
      raw[rp++] = best;
    }
  }
  const idat = await wDeflateRaw(raw);
  let lastAlpha = -1;
  if (hasAlpha) { for (let i = 0; i < palLen; i++) if (pa[i] < 255) lastAlpha = i; }
  const trnsLen = lastAlpha >= 0 ? lastAlpha + 1 : 0;
  const totalLen = 8 + (12 + 13) + (12 + palLen * 3) + (trnsLen ? 12 + trnsLen : 0) + (12 + idat.length) + 12;
  const out = new Uint8Array(totalLen);
  out.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  const dv = new DataView(out.buffer);
  let off = 8;
  const writeChunk = (tag, dataLen, fillFn) => {
    dv.setUint32(off, dataLen); off += 4;
    out[off] = tag.charCodeAt(0); out[off + 1] = tag.charCodeAt(1); out[off + 2] = tag.charCodeAt(2); out[off + 3] = tag.charCodeAt(3);
    const crcStart = off;
    off += 4;
    fillFn(off);
    off += dataLen;
    dv.setUint32(off, wCrc32(out, crcStart, 4 + dataLen));
    off += 4;
  };
  writeChunk('IHDR', 13, (p) => { dv.setUint32(p, w); dv.setUint32(p + 4, h); out[p + 8] = 8; out[p + 9] = 3; });
  writeChunk('PLTE', palLen * 3, (p) => {
    for (let i = 0; i < palLen; i++) { out[p + i * 3] = pr[i]; out[p + i * 3 + 1] = pg[i]; out[p + i * 3 + 2] = pb[i]; }
  });
  if (trnsLen) {
    writeChunk('tRNS', trnsLen, (p) => { for (let i = 0; i < trnsLen; i++) out[p + i] = pa[i]; });
  }
  writeChunk('IDAT', idat.length, (p) => { out.set(idat, p); });
  writeChunk('IEND', 0, () => {});
  return out;
}

async function compressImageWorkerJob(payload) {
  const t0 = performance.now();
  const { file, targetKb, fmt } = payload;
  const f = (fmt || 'jpeg').toLowerCase();
  const isWebp = f === 'webp' || f === 'image/webp';
  const isPng = f === 'png' || f === 'image/png';
  const isJpeg = !isWebp && !isPng;
  const outMime = isWebp ? 'image/webp' : (isPng ? 'image/png' : 'image/jpeg');
  const target = Math.max(10 * 1024, (targetKb || 200) * 1024);

  let bm;
  try {
    bm = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bm = await createImageBitmap(file);
  }
  const srcW = bm.width, srcH = bm.height;
  const inType = String(file.type || '').toLowerCase();
  const sameFmt = (isJpeg && (inType === 'image/jpeg' || inType === 'image/jpg')) ||
    (isWebp && inType === 'image/webp') ||
    (isPng && inType === 'image/png');

  if (sameFmt && file.size <= target) {
    bm.close();
    const buf = await file.arrayBuffer();
    return {
      result: { buf, mime: outMime, w: srcW, h: srcH, encodes: 0, elapsedMs: Math.round(performance.now() - t0), same: 1 },
      transfers: [buf]
    };
  }

  let encodes = 0;
  let bestBlob = null, bestW = srcW, bestH = srcH;
  let smallestBlob = null, smallestW = srcW, smallestH = srcH;

  const workCv = new OffscreenCanvas(srcW, srcH);
  const workCtx = workCv.getContext('2d', { willReadFrequently: isPng, alpha: !isJpeg });

  const drawScaled = async (w, h) => {
    if (workCv.width !== w || workCv.height !== h) {
      workCv.width = w; workCv.height = h;
    }
    if (isJpeg) {
      workCtx.fillStyle = '#fff';
      workCtx.fillRect(0, 0, w, h);
    } else {
      workCtx.clearRect(0, 0, w, h);
    }
    if (w < srcW || h < srcH) {
      const scaledBm = await createImageBitmap(bm, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      workCtx.drawImage(scaledBm, 0, 0);
      scaledBm.close();
    } else {
      workCtx.drawImage(bm, 0, 0);
    }
  };

  const tryEncode = async (q) => {
    encodes++;
    return await workCv.convertToBlob({ type: outMime, quality: q });
  };

  try {
    if (isPng) {
      let scale = 1.0;
      for (let it = 0; it < 6; it++) {
        const w = Math.max(16, Math.round(srcW * scale)), h = Math.max(16, Math.round(srcH * scale));
        await drawScaled(w, h);
        const rgba = workCtx.getImageData(0, 0, w, h).data;
        let minAtScale = null;
        let hit = false;
        for (const kColors of [256, 64, 24]) {
          encodes++;
          const u8 = await workerBuildIndexedPng(rgba, w, h, kColors);
          const bl = new Blob([u8], { type: 'image/png' });
          if (!smallestBlob || bl.size < smallestBlob.size) { smallestBlob = bl; smallestW = w; smallestH = h; }
          if (!minAtScale || bl.size < minAtScale.size) minAtScale = bl;
          if (bl.size <= target) { bestBlob = bl; bestW = w; bestH = h; hit = true; break; }
        }
        if (hit) break;
        const ratio = Math.sqrt((target * 0.90) / Math.max(1, minAtScale.size));
        scale *= Math.max(0.25, Math.min(0.85, ratio));
        if (Math.min(w, h) < 120) break;
      }
    } else {
      const qFloor = 0.25;
      const qCeil = 0.95;
      const minBppCap = isWebp ? 0.14 : 0.22;
      let scale = 1.0;

      for (let it = 0; it < 6; it++) {
        const w = Math.max(16, Math.round(srcW * scale)), h = Math.max(16, Math.round(srcH * scale));
        await drawScaled(w, h);

        const bpp = (target * 8) / Math.max(1, w * h);
        const relBpp = bpp / (isWebp ? 0.65 : 1.0);
        const qEst = Math.max(qFloor + 0.02, Math.min(qCeil, +(0.22 + 0.54 * Math.pow(relBpp, 0.52)).toFixed(2)));

        let sFloor = -1, lo = -1, hi = -1, sLo = -1, sHi = -1;

        if (bpp < minBppCap) {
          const bMin = await tryEncode(qFloor);
          sFloor = bMin.size;
          if (!smallestBlob || sFloor < smallestBlob.size) { smallestBlob = bMin; smallestW = w; smallestH = h; }
          if (sFloor > target) {
            const ratio = Math.sqrt((target * 0.97) / Math.max(1, sFloor));
            const nextScale = scale * Math.max(0.28, Math.min(0.94, ratio));
            if (Math.min(w, h) <= 180 || nextScale * Math.min(srcW, srcH) < 120) break;
            scale = nextScale;
            continue;
          }
          bestBlob = bMin; bestW = w; bestH = h;
          lo = qFloor; sLo = sFloor;
        }

        if (sFloor < 0 || qEst > qFloor + 0.02) {
          const b1 = await tryEncode(qEst);
          const s1 = b1.size;
          if (!smallestBlob || s1 < smallestBlob.size) { smallestBlob = b1; smallestW = w; smallestH = h; }
          if (s1 <= target) {
            bestBlob = b1; bestW = w; bestH = h;
            lo = qEst; sLo = s1;
            if (s1 >= target * 0.90 || qEst >= qCeil - 0.01) break;
            const probeUp = s1 >= target * 0.72 ? Math.min(qCeil, +(qEst + 0.14).toFixed(2)) : qCeil;
            const bUp = await tryEncode(probeUp);
            const sUp = bUp.size;
            if (sUp <= target) {
              bestBlob = bUp; bestW = w; bestH = h;
              lo = probeUp; sLo = sUp;
              if (probeUp >= qCeil || sUp >= target * 0.92) break;
              hi = qCeil;
            } else {
              hi = probeUp; sHi = sUp;
            }
          } else {
            hi = qEst; sHi = s1;
            if (lo < 0) {
              const bMin = await tryEncode(qFloor);
              sFloor = bMin.size;
              if (!smallestBlob || sFloor < smallestBlob.size) { smallestBlob = bMin; smallestW = w; smallestH = h; }
              if (sFloor > target) {
                const ratio = Math.sqrt((target * 0.97) / Math.max(1, sFloor));
                const nextScale = scale * Math.max(0.28, Math.min(0.94, ratio));
                if (Math.min(w, h) <= 180 || nextScale * Math.min(srcW, srcH) < 120) break;
                scale = nextScale;
                continue;
              }
              bestBlob = bMin; bestW = w; bestH = h;
              lo = qFloor; sLo = sFloor;
            }
          }
        } else {
          hi = qCeil;
        }

        for (let step = 0; step < 3; step++) {
          if (hi - lo <= 0.03) break;
          if (bestBlob && bestBlob.size >= target * 0.93) break;
          const frac = (sHi > sLo && sLo > 0)
            ? Math.max(0.18, Math.min(0.82, (Math.log(target) - Math.log(sLo)) / Math.max(0.01, Math.log(sHi) - Math.log(sLo))))
            : 0.5;
          let mid = lo + frac * (hi - lo);
          if (mid <= lo + 0.005) mid = lo + 0.01;
          if (mid >= hi - 0.005) mid = hi - 0.01;
          const bmTry = await tryEncode(mid);
          if (bmTry.size <= target) {
            bestBlob = bmTry; bestW = w; bestH = h;
            lo = mid; sLo = bmTry.size;
          } else {
            hi = mid; sHi = bmTry.size;
          }
        }
        if (bestBlob) break;
      }
    }
  } finally {
    try { workCv.width = workCv.height = 0; } catch {}
    try { bm.close(); } catch {}
  }

  const finalBlob = bestBlob || smallestBlob;
  if (!finalBlob) throw new Error('Compression failed');
  const buf = await finalBlob.arrayBuffer();
  return {
    result: {
      buf,
      mime: outMime,
      w: bestBlob ? bestW : smallestW,
      h: bestBlob ? bestH : smallestH,
      encodes,
      elapsedMs: Math.round(performance.now() - t0),
      same: 0
    },
    transfers: [buf]
  };
}

self.onmessage = async (ev) => {
  const { id, op, payload } = ev.data || {};
  try {
    let out;
    if (op === 'warmup') {
      ensureZip();
      ensurePdfLib();
      await ensurePdfJs();
      out = { result: { warm: true }, transfers: [] };
    } else if (op === 'imgConvert') {
      out = await convertImageWorkerJob(payload);
    } else if (op === 'imgCompress') {
      out = await compressImageWorkerJob(payload);
    } else if (op === 'pdfRenderSlice') {
      out = await pdfRenderSliceJob(payload);
    } else if (op === 'pdfTextSlice') {
      out = await pdfTextSliceJob(payload);
    } else if (op === 'mkDocx') {
      out = await mkDocxWorkerJob(payload);
    } else if (op === 'pdfCombineImages') {
      out = await pdfCombineImagesJob(payload);
    } else if (op === 'pagesToPdfVector') {
      out = await pagesToPdfWorkerJob(payload);
    } else if (op === 'translateKeepLayoutWorker') {
      out = await translateKeepLayoutWorkerJob(payload);
    } else {
      throw new Error('Unknown worker op: ' + op);
    }
    self.postMessage({ id, ok: true, result: out.result }, out.transfers || []);
  } catch (err) {
    self.postMessage({ id, ok: false, error: (err && err.message) || String(err || 'Worker error') });
  }
};
