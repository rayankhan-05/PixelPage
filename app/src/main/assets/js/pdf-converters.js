/**
 * Layout-Aware Offline PDF Document Converters for PixelPage.
 *
 * Implements:
 *  - PDF -> Word (DOCX): styles.xml (Normal/Heading1-3/ListParagraph), numbering.xml (bullets & numbers),
 *    header1.xml & footer1.xml with PAGE/NUMPAGES fields, per-page portrait/landscape sections,
 *    native 2-column continuous sections (<w:cols>), bordered tables with gridSpan/vMerge & tblHeader,
 *    borderless tables, right-tab key/value lines, underline/strikethrough/highlight/fonts/colors,
 *    orientation-corrected deduplicated images, and word-split OCR + blank-page raster fallback.
 *  - PDF -> Excel (XLSX): bordered & borderless tables, real <mergeCells>, header & fill styling,
 *    numeric/currency ($ ₹ € £ ¥)/percent/date typing, multi-page table continuity & header deduplication,
 *    word-split OCR table columns, and honest paragraph-mode handling for non-table PDFs.
 *  - PDF -> PowerPoint (PPTX): preserves slide size, vector backgrounds/cards/lines, hybrid graphics-only
 *    chart/diagram backdrop (via buildGraphicsOnlyPdfBytes) for vector-complex pages so charts remain intact
 *    while textboxes & tables stay 100% editable, native tables (with spans), multi-column textboxes, and OCR.
 */
(function () {
  'use strict';

  const cleanXmlText = (s) => String(s == null ? '' : s)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');

  const xmlEsc = (s) => cleanXmlText(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const famForPdfFont = (n) => {
    const s = String(n || '').toLowerCase();
    if (/courier|mono|consol|cousine|inconsolata/.test(s)) return 'Courier New';
    if (/cambria|caladea|constantia/.test(s)) return 'Cambria';
    if (/georgia|gelasio|palatino|garamond/.test(s)) return 'Georgia';
    if (/times|tinos|serif|minion|nimbusrom/.test(s) && !/sans/.test(s)) return 'Times New Roman';
    if (/calibri|carlito/.test(s)) return 'Calibri';
    if (/arial|arimo|helvet|swiss/.test(s)) return 'Arial';
    if (/noto/.test(s)) return 'Noto Sans';
    return 'Calibri';
  };

  const hexNoHash = (h, fallback = '000000') => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim());
    return m ? m[1].toUpperCase() : fallback;
  };

  function fastBytesSig(u8) {
    if (!u8 || !u8.length) return '0';
    const n = u8.length;
    let h = (2166136261 ^ n) >>> 0;
    const step = Math.max(1, n >> 6);
    for (let i = 0; i < n; i += step) h = Math.imul(h ^ u8[i], 16777619) >>> 0;
    return n + '_' + h.toString(36);
  }

  function sameU8(a, b) {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function u8ToB64(u8) {
    let bin = '';
    for (let i = 0; i < u8.length; i += 32768) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
    }
    return btoa(bin);
  }

  function uniqSortedCoords(vals, tol = 4) {
    const s = vals.slice().sort((a, b) => a - b);
    const out = [];
    for (const v of s) {
      if (!out.length || Math.abs(out[out.length - 1] - v) > tol) out.push(v);
    }
    return out;
  }

  /**
   * Detects bordered rectangular tables from PDF vector horizontal & vertical lines.
   */
  function detectVectorTables(ops, items, pageW, pageH) {
    const hLines = (ops && ops.hLines ? ops.hLines : []).map((l) => ({ ...l }));
    const vLines = (ops && ops.vLines ? ops.vLines : []).map((l) => ({ ...l }));
    if (hLines.length < 2 || vLines.length < 2) return [];

    const tol = 5;
    const adjH = hLines.map(() => new Set());
    const adjV = vLines.map(() => new Set());

    for (let hi = 0; hi < hLines.length; hi++) {
      const h = hLines[hi];
      if (h.x1 - h.x0 < 10) continue;
      for (let vi = 0; vi < vLines.length; vi++) {
        const v = vLines[vi];
        if (v.y1 - v.y0 < 8) continue;
        if (v.x >= h.x0 - tol && v.x <= h.x1 + tol && h.y >= v.y0 - tol && h.y <= v.y1 + tol) {
          adjH[hi].add(vi);
          adjV[vi].add(hi);
        }
      }
    }

    const usedH = new Set();
    const tables = [];

    for (let hi = 0; hi < hLines.length; hi++) {
      if (usedH.has(hi) || adjH[hi].size === 0) continue;
      const gh = new Set([hi]);
      const gv = new Set();
      const q = [{ kind: 'h', idx: hi }];
      while (q.length) {
        const cur = q.shift();
        if (cur.kind === 'h') {
          for (const vi of adjH[cur.idx]) {
            if (!gv.has(vi)) { gv.add(vi); q.push({ kind: 'v', idx: vi }); }
          }
        } else {
          for (const hj of adjV[cur.idx]) {
            if (!gh.has(hj)) { gh.add(hj); q.push({ kind: 'h', idx: hj }); }
          }
        }
      }
      if (gh.size < 2 || gv.size < 2) continue;
      gh.forEach((x) => usedH.add(x));

      const rawGx = uniqSortedCoords([...gv].map((i) => Math.round(vLines[i].x)), 4);
      const gy = uniqSortedCoords([...gh].map((i) => Math.round(hLines[i].y)), 4).sort((a, b) => b - a);
      if (rawGx.length < 2 || gy.length < 2) continue;

      const gx = [rawGx[0]];
      for (let i = 1; i < rawGx.length; i++) {
        const prevX = gx[gx.length - 1];
        const curX = rawGx[i];
        if (curX - prevX < 14 && i < rawGx.length - 1) {
          const hasSliverTxt = items.some((it) => {
            const cx = it.transform[4] + (it.width || 0) * 0.25;
            const cy = it.transform[5];
            return cx >= prevX - 1 && cx <= curX + 1 && cy >= gy[gy.length - 1] - 4 && cy <= gy[0] + 4;
          });
          if (!hasSliverTxt) continue;
        }
        gx.push(curX);
      }
      if (gx.length < 2) continue;

      const xMin = gx[0], xMax = gx[gx.length - 1];
      const yMax = gy[0], yMin = gy[gy.length - 1];
      if (xMax - xMin < 30 || yMax - yMin < 14) continue;

      const hasInsideItems = items.some((it) => {
        const cx = it.transform[4] + (it.width || 0) * 0.25;
        const cy = it.transform[5];
        return cx >= xMin - 3 && cx <= xMax + 3 && cy >= yMin - 4 && cy <= yMax + 4;
      });
      if (!hasInsideItems && (gx.length < 3 || gy.length < 3)) continue;

      const firstH = hLines[[...gh][0]];
      tables.push({
        x0: xMin,
        x1: xMax,
        yMin,
        yMax,
        gx,
        gy,
        hLines: [...gh].map((i) => hLines[i]),
        vLines: [...gv].map((i) => vLines[i]),
        borderColor: firstH.color || '#666666',
        borderWidth: Math.min(2, Math.max(0.5, firstH.w || 0.75))
      });
    }

    tables.sort((a, b) => b.yMax - a.yMax);
    return tables;
  }

  /**
   * Computes colSpan & rowSpan across bordered table cells by checking missing internal border lines.
   */
  function computeTableCellSpans(tbl, grid) {
    const nr = tbl.gy.length - 1;
    const nc = tbl.gx.length - 1;
    const vLines = tbl.vLines || [];
    const hLines = tbl.hLines || [];
    const tol = 5.5;

    const hasVDivider = (colEdgeIdx, yBot, yTop) => {
      if (colEdgeIdx <= 0 || colEdgeIdx >= nc) return true;
      const x = tbl.gx[colEdgeIdx];
      const cellH = Math.max(2, yTop - yBot);
      for (const l of vLines) {
        if (Math.abs(l.x - x) <= tol) {
          const ov = Math.min(yTop, l.y1) - Math.max(yBot, l.y0);
          if (ov >= cellH * 0.5) return true;
        }
      }
      return false;
    };

    const hasHDivider = (rowEdgeIdx, xL, xR) => {
      if (rowEdgeIdx <= 0 || rowEdgeIdx >= nr) return true;
      const y = tbl.gy[rowEdgeIdx];
      const cellW = Math.max(2, xR - xL);
      for (const l of hLines) {
        if (Math.abs(l.y - y) <= tol) {
          const ov = Math.min(xR, l.x1) - Math.max(xL, l.x0);
          if (ov >= cellW * 0.5) return true;
        }
      }
      return false;
    };

    const meta = Array.from({ length: nr }, () => Array.from({ length: nc }, () => ({ skip: false, colSpan: 1, rowSpan: 1, vMerge: null })));

    for (let r = 0; r < nr; r++) {
      const yTop = tbl.gy[r], yBot = tbl.gy[r + 1];
      for (let c = 0; c < nc; c++) {
        if (meta[r][c].skip) continue;
        let cs = 1;
        while (c + cs < nc && !meta[r][c + cs].skip && !hasVDivider(c + cs, yBot, yTop)) {
          cs++;
        }
        if (cs > 1) {
          const mergedItems = grid[r][c].slice();
          for (let k = 1; k < cs; k++) {
            if (grid[r][c + k].length) mergedItems.push(...grid[r][c + k]);
            grid[r][c + k] = [];
            meta[r][c + k].skip = true;
          }
          grid[r][c] = mergedItems;
          meta[r][c].colSpan = cs;
        }
      }
    }

    for (let r = 0; r < nr; r++) {
      for (let c = 0; c < nc; c++) {
        const m = meta[r][c];
        if (m.skip || m.vMerge) continue;
        const xL = tbl.gx[c], xR = tbl.gx[c + m.colSpan];
        let rs = 1;
        while (r + rs < nr) {
          if (hasHDivider(r + rs, xL, xR)) break;
          let canMerge = true;
          for (let k = 0; k < m.colSpan; k++) {
            if (meta[r + rs][c + k].skip && !(k > 0 && meta[r + rs][c].colSpan === m.colSpan)) { canMerge = false; break; }
            if (k === 0 && meta[r + rs][c].colSpan !== m.colSpan) { canMerge = false; break; }
            if (grid[r + rs][c + k].length) { canMerge = false; break; }
          }
          if (!canMerge) break;
          for (let k = 0; k < m.colSpan; k++) {
            meta[r + rs][c + k].vMerge = 'continue';
            if (k > 0) meta[r + rs][c + k].skip = true;
          }
          rs++;
        }
        if (rs > 1) {
          m.rowSpan = rs;
          m.vMerge = 'restart';
        }
      }
    }
    return meta;
  }

  /**
   * Re-orients an extracted PDF image if its CTM was flipped horizontally/vertically.
   */
  async function normalizeExtractedImage(imgObj, normCache) {
    if (!imgObj || !imgObj.bytes) return null;
    if (!imgObj.flipH && !imgObj.flipV) return imgObj;
    if (normCache && normCache.has(imgObj)) {
      const cached = normCache.get(imgObj);
      return { ...imgObj, bytes: cached.bytes, mime: cached.mime, flipH: false, flipV: false };
    }
    try {
      const bl = new Blob([imgObj.bytes], { type: imgObj.mime || 'image/png' });
      const bm = await createImageBitmap(bl);
      const c = document.createElement('canvas');
      c.width = Math.max(1, bm.width);
      c.height = Math.max(1, bm.height);
      const cx = c.getContext('2d');
      cx.save();
      cx.translate(imgObj.flipH ? c.width : 0, imgObj.flipV ? c.height : 0);
      cx.scale(imgObj.flipH ? -1 : 1, imgObj.flipV ? -1 : 1);
      cx.drawImage(bm, 0, 0);
      cx.restore();
      bm.close && bm.close();
      const outMime = imgObj.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      const outBlob = await new Promise((r) => c.toBlob(r, outMime, outMime === 'image/jpeg' ? 0.92 : undefined));
      c.width = c.height = 0;
      if (!outBlob) return imgObj;
      const bytes = new Uint8Array(await outBlob.arrayBuffer());
      if (normCache) normCache.set(imgObj, { bytes, mime: outMime });
      return { ...imgObj, bytes, mime: outMime, flipH: false, flipV: false };
    } catch (_) {
      return imgObj;
    }
  }

  function resolveItemMeta(page, styles, item) {
    if (window.PDF_STRUCT && typeof PDF_STRUCT.resolveFontMeta === 'function') {
      const m = PDF_STRUCT.resolveFontMeta(page, styles, item.fontName, item.transform || [11, 0, 0, 11, 0, 0]);
      return { sz: m.fontSize, fontFamily: m.fontFamily, bold: m.bold, italic: m.italic };
    }
    const tr = item.transform || [11, 0, 0, 11, 0, 0];
    const sz = Math.max(4, Math.hypot(tr[0], tr[1]) || Math.hypot(tr[2], tr[3]) || 11);
    let rawFont = '';
    try {
      if (page && page.commonObjs && page.commonObjs.has(item.fontName)) {
        rawFont = page.commonObjs.get(item.fontName)?.name || '';
      }
    } catch (_) { }
    if (!rawFont && styles && styles[item.fontName]) {
      rawFont = styles[item.fontName].fontFamily || '';
    }
    const bold = /bold|black|heavy|semibold|demi/i.test(rawFont);
    const italic = /italic|oblique/i.test(rawFont) || (sz > 0 && Math.abs(tr[2]) / sz > 0.08);
    return { sz, fontFamily: famForPdfFont(rawFont), bold, italic };
  }

  /**
   * Builds unified enriched items + ops for one PDF page, running offline OCR fallback if scanned,
   * preserving hidden 3-Tr OCR layers when no visible text exists, and splitting OCR words cleanly by gap.
   */
  async function extractPageLayoutBundle(page, pageNum, opts = {}) {
    const vp = page.getViewport({ scale: 1 });
    const pw = vp.width || 595;
    const ph = vp.height || 842;
    const vpT = (vp && Array.isArray(vp.transform) && vp.transform.length === 6) ? vp.transform : [1, 0, 0, -1, 0, ph];
    const hasNonIdentityVp = ((page.rotate || 0) % 360 !== 0) || Math.abs(vpT[0] - 1) > 1e-3 || Math.abs(vpT[1]) > 1e-3 || Math.abs(vpT[2]) > 1e-3 || Math.abs(vpT[3] + 1) > 1e-3 || Math.abs(vpT[4]) > 1e-2 || Math.abs(vpT[5] - ph) > 1e-2;
    const toVisPt = (px, py) => [
      vpT[0] * px + vpT[2] * py + vpT[4],
      ph - (vpT[1] * px + vpT[3] * py + vpT[5])
    ];
    const mulMat = (m1, m2) => [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];

    const opOpts = {
      skipImages: !!opts.skipImages,
      skipObjectUrl: true,
      imgCache: opts.imgCache || null,
      rawImgCache: opts.rawImgCache || null
    };

    const [tc, opsRaw] = await Promise.all([
      page.getTextContent().catch(() => ({ items: [], styles: {} })),
      (window.PDF_STRUCT && typeof PDF_STRUCT.extractOpSignals === 'function')
        ? PDF_STRUCT.extractOpSignals(page, pw, ph, opOpts).catch(() => null)
        : Promise.resolve(null)
    ]);

    const rawItems = (tc.items || []).filter((it) => it.str && cleanXmlText(it.str).trim());
    const styles = tc.styles || {};
    const ops = opsRaw || {
      textEvents: [], hLines: [], vLines: [], diagLines: [], fillRects: [], images: [],
      shadingCount: 0, formCount: 0, alphaCount: 0, curveCount: 0, diagCount: 0, dashCount: 0
    };
    if (hasNonIdentityVp && opsRaw) {
      const nextH = [], nextV = [];
      for (const l of ops.hLines || []) {
        const [x0, y0] = toVisPt(l.x0, l.y), [x1, y1] = toVisPt(l.x1, l.y);
        if (Math.abs(y1 - y0) <= 2) nextH.push({ ...l, x0: Math.min(x0, x1), x1: Math.max(x0, x1), y: (y0 + y1) * 0.5 });
        else if (Math.abs(x1 - x0) <= 2) nextV.push({ ...l, x: (x0 + x1) * 0.5, y0: Math.min(y0, y1), y1: Math.max(y0, y1) });
      }
      for (const l of ops.vLines || []) {
        const [x0, y0] = toVisPt(l.x, l.y0), [x1, y1] = toVisPt(l.x, l.y1);
        if (Math.abs(x1 - x0) <= 2) nextV.push({ ...l, x: (x0 + x1) * 0.5, y0: Math.min(y0, y1), y1: Math.max(y0, y1) });
        else if (Math.abs(y1 - y0) <= 2) nextH.push({ ...l, x0: Math.min(x0, x1), x1: Math.max(x0, x1), y: (y0 + y1) * 0.5 });
      }
      ops.hLines = nextH;
      ops.vLines = nextV;
      ops.fillRects = (ops.fillRects || []).map((r) => {
        const [x1, y1] = toVisPt(r.x, r.y), [x2, y2] = toVisPt(r.x + r.w, r.y + r.h);
        return { ...r, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
      });
    }

    let isScanned = false;
    let items = [];
    let scanSnapshot = null;

    if (rawItems.length > 0) {
      const fKeys = Object.keys(styles);
      if (fKeys.length && page.commonObjs) {
        const waits = fKeys
          .filter((k) => !page.commonObjs.has(k) || !page.commonObjs.get(k)?.name)
          .map((k) => new Promise((res) => { try { page.commonObjs.get(k, res); } catch { res(); } }));
        if (waits.length) await Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, 30))]);
      }
      const metaCache = new Map();
      const matchFn = (window.PDF_STRUCT && typeof PDF_STRUCT.matchItemToEvents === 'function')
        ? PDF_STRUCT.matchItemToEvents
        : null;
      const hasEvts = !!(matchFn && ops.textEvents && ops.textEvents.length);
      const visibleList = [];
      const hiddenList = [];

      for (const it of rawItems) {
        const cleanStr = cleanXmlText(it.str);
        if (!cleanStr.trim()) continue;
        const tr = it.transform || [11, 0, 0, 11, 0, 0];
        const tx = hasNonIdentityVp ? mulMat(vpT, tr) : [tr[0], -tr[1], tr[2], -tr[3], tr[4], ph - tr[5]];
        const visX = hasNonIdentityVp ? tx[4] : tr[4];
        const visY = hasNonIdentityVp ? (ph - tx[5]) : tr[5];
        let meta = metaCache.get(it.fontName);
        if (!meta) {
          const baseMeta = resolveItemMeta(page, styles, it);
          meta = { fontFamily: baseMeta.fontFamily, bold: baseMeta.bold, italic: baseMeta.italic };
          metaCache.set(it.fontName, meta);
        }
        const sz = Math.max(4, Math.hypot(tr[0], tr[1]) || Math.hypot(tr[2], tr[3]) || 11);
        let bold = meta.bold;
        const italic = meta.italic || (sz > 0 && Math.abs(tr[2]) / sz > 0.08);
        let color = '#000000';
        let underline = false, strikethrough = false, highlight = null, letterSpacing = 0, hiddenOcr = false;
        if (hasEvts) {
          const sig = matchFn(it, ops, null, ph, 1.5);
          if (sig) {
            hiddenOcr = !!sig.hiddenOcr;
            if (sig.color) color = sig.color;
            if (sig.bold) bold = true;
            underline = !!sig.underline;
            strikethrough = !!sig.strikethrough;
            highlight = sig.highlight || null;
            letterSpacing = sig.letterSpacing || 0;
          }
        }
        const entry = {
          str: cleanStr,
          x: visX,
          y: visY,
          w: Math.max(1, it.width || (cleanStr.length * sz * 0.5)),
          sz,
          fontFamily: meta.fontFamily,
          bold,
          italic,
          underline,
          strikethrough,
          highlight,
          letterSpacing,
          color: hiddenOcr ? '#111111' : color,
          transform: tr,
          width: Math.max(1, it.width || 1),
          angleDeg: hasNonIdentityVp ? +(Math.atan2(-tx[1], tx[0]) * 180 / Math.PI).toFixed(1) : +(Math.atan2(tr[1], tr[0]) * 180 / Math.PI).toFixed(1),
          isOcr: hiddenOcr
        };
        if (hiddenOcr) hiddenList.push(entry);
        else visibleList.push(entry);
      }

      if (visibleList.length > 0 || hiddenList.length < 3) {
        items = visibleList;
      } else {
        // Document contains solely a hidden 3-Tr OCR layer (searchable scan PDF): preserve editable OCR text!
        items = hiddenList;
        isScanned = true;
      }
    }

    const needOcrFallback = items.length === 0 || (items.length < 3 && ops.images && ops.images.length > 0);
    const preOcrItems = items.slice();
    if (needOcrFallback && window.PDF_STRUCT && typeof PDF_STRUCT.runOcrWithPool === 'function') {
      isScanned = true;
      const ocrItems = [];
      const sc = Math.min(2.0, 1650 / Math.max(1, pw, ph));
      const ovp = page.getViewport({ scale: sc });
      const cv = opts.scratchCanvas || document.createElement('canvas');
      cv.width = Math.max(1, Math.ceil(ovp.width));
      cv.height = Math.max(1, Math.ceil(ovp.height));
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.fillStyle = '#ffffff';
      cx.fillRect(0, 0, cv.width, cv.height);
      try {
        await page.render({ canvasContext: cx, viewport: ovp }).promise;
        const ocrLang = (opts && opts.ocrLang) || (window.XS && window.XS.ocrLang) || 'eng';
        const ocrRes = await PDF_STRUCT.runOcrWithPool(cv, opts.ocrPoolHint || 2, { psm: '6', lang: ocrLang });
        const ptPerPx = pw / cv.width;
        const lines = (ocrRes && ocrRes.data && ocrRes.data.lines) || [];
        for (const ln of lines) {
          if (!ln.text || !ln.text.trim()) continue;
          const b = ln.bbox;
          const hPt = Math.max(7, Math.min(48, (b.y1 - b.y0) * ptPerPx * 0.88));
          const words = (ln.words || []).filter((w) => w && w.text && w.text.trim());
          if (words.length >= 2) {
            // Group horizontally adjacent OCR words, breaking when wide column/cell gap >= 1.15 * hPt occurs!
            const chunks = [];
            let cur = [words[0]];
            for (let wi = 1; wi < words.length; wi++) {
              const prev = words[wi - 1], w = words[wi];
              const gapPt = (w.bbox.x0 - prev.bbox.x1) * ptPerPx;
              if (gapPt > Math.max(9, hPt * 1.15)) {
                chunks.push(cur);
                cur = [];
              }
              cur.push(w);
            }
            if (cur.length) chunks.push(cur);

            for (const ch of chunks) {
              const txt = ch.map((w) => w.text.trim()).join(' ').trim();
              if (!txt) continue;
              const x0 = ch[0].bbox.x0 * ptPerPx;
              const x1 = ch[ch.length - 1].bbox.x1 * ptPerPx;
              const yBotPt = ph - Math.max(...ch.map((w) => w.bbox.y1)) * ptPerPx;
              const cwPt = Math.max(4, x1 - x0);
              const w0 = ch[0] || {};
              const fg = (PDF_STRUCT.sampleCanvasTextColor)
                ? PDF_STRUCT.sampleCanvasTextColor(cx, ph, x0, yBotPt, cwPt, hPt, sc)
                : '#111111';
              ocrItems.push({
                str: cleanXmlText(txt), x: x0, y: yBotPt, w: cwPt, sz: hPt, fontFamily: 'Arial',
                bold: !!(w0.is_bold || hPt >= 15), italic: !!w0.is_italic, underline: false, strikethrough: false,
                highlight: null, letterSpacing: 0, color: fg, transform: [hPt, 0, 0, hPt, x0, yBotPt],
                width: cwPt, angleDeg: 0, isOcr: true
              });
            }
          } else {
            const x0 = b.x0 * ptPerPx;
            const x1 = b.x1 * ptPerPx;
            const yBotPt = ph - b.y1 * ptPerPx;
            const w0 = words[0] || {};
            const fg = (PDF_STRUCT.sampleCanvasTextColor)
              ? PDF_STRUCT.sampleCanvasTextColor(cx, ph, x0, yBotPt, Math.max(4, x1 - x0), hPt, sc)
              : '#111111';
            ocrItems.push({
              str: cleanXmlText(ln.text.trim().replace(/\s+/g, ' ')), x: x0, y: yBotPt, w: Math.max(4, x1 - x0), sz: hPt,
              fontFamily: 'Arial', bold: !!(w0.is_bold || hPt >= 15), italic: !!w0.is_italic,
              underline: false, strikethrough: false, highlight: null, letterSpacing: 0, color: fg,
              transform: [hPt, 0, 0, hPt, x0, yBotPt], width: Math.max(4, x1 - x0), angleDeg: 0, isOcr: true
            });
          }
        }
        const preChars = preOcrItems.reduce((s, it) => s + (it.str ? it.str.trim().length : 0), 0);
        const ocrChars = ocrItems.reduce((s, it) => s + (it.str ? it.str.trim().length : 0), 0);
        if (ocrChars > preChars || preChars === 0) items = ocrItems;
        else { items = preOcrItems; isScanned = false; }
        // Snapshot for PPTX scanned slide OR Word/empty-OCR fallback so a page is never blank
        if (opts.needScanSnapshot || (items.length === 0 && !ops.images.length)) {
          const bl = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.9));
          if (bl) scanSnapshot = { bytes: new Uint8Array(await bl.arrayBuffer()), mime: 'image/jpeg', w: pw, h: ph };
        }
      } catch (_) { } finally {
        if (!opts.scratchCanvas) cv.width = cv.height = 0;
      }
    }

    const tables = detectVectorTables(ops, items, pw, ph);
    const normImages = [];
    if (!opts.skipImages && ops.images && ops.images.length) {
      for (const im of ops.images) {
        const nim = await normalizeExtractedImage(im, opts.normImgCache);
        if (nim && nim.bytes) normImages.push(nim);
      }
    }

    return { pw, ph, items, tables, ops, images: normImages, isScanned, scanSnapshot };
  }

  /**
   * Extracts all page bundles using bounded concurrent workers while preserving exact page order.
   */
  async function extractAllPageBundles(doc, opts = {}, onProgress = null, signal = null) {
    const n = doc.numPages;
    const bundles = new Array(n);
    const sharedOpts = {
      ...opts,
      imgCache: opts.skipImages ? null : new Map(),
      rawImgCache: opts.skipImages ? null : new Map(),
      normImgCache: opts.skipImages ? null : new WeakMap()
    };
    const concurrency = Math.min(n, Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4))));
    sharedOpts.ocrPoolHint = Math.min(3, concurrency);
    let nextPage = 1;
    let done = 0;

    const runSlot = async () => {
      const scratchCv = document.createElement('canvas');
      try {
        while (nextPage <= n) {
          if (signal && signal.aborted) throw new Error('Operation cancelled');
          const p = nextPage++;
          const pg = await doc.getPage(p);
          try {
            bundles[p - 1] = await extractPageLayoutBundle(pg, p, { ...sharedOpts, scratchCanvas: scratchCv });
          } finally {
            pg.cleanup && pg.cleanup();
          }
          done++;
          if (onProgress) onProgress(done / n, p, n);
        }
      } finally {
        scratchCv.width = scratchCv.height = 0;
      }
    };

    await Promise.all(Array.from({ length: concurrency }, runSlot));
    return bundles;
  }

  function groupItemsIntoLines(items) {
    if (!items || !items.length) return [];
    const sorted = [];
    for (const it of items) {
      if (it.str && it.str.trim()) sorted.push(it);
    }
    if (!sorted.length) return [];
    sorted.sort((a, b) => b.y - a.y || a.x - b.x);

    const lines = [];
    for (const it of sorted) {
      let matched = null;
      for (let i = lines.length - 1; i >= 0 && i >= lines.length - 6; i--) {
        const ln = lines[i];
        const tol = Math.max(2.6, Math.min(ln.maxSz, it.sz) * 0.35);
        if (Math.abs(ln.y - it.y) <= tol) {
          matched = ln;
          break;
        }
        if (ln.y - it.y > Math.max(ln.maxSz, it.sz) * 1.8) break;
      }
      if (!matched) {
        matched = { y: it.y, maxSz: it.sz, its: [] };
        lines.push(matched);
      }
      matched.its.push(it);
      if (it.sz > matched.maxSz) matched.maxSz = it.sz;
    }
    for (const ln of lines) {
      if (ln.its.length > 1) ln.its.sort((a, b) => a.x - b.x);
      ln.x0 = ln.its[0].x;
      const last = ln.its[ln.its.length - 1];
      ln.x1 = last.x + last.w;
    }
    return lines;
  }

  function bucketTableItems(tbl, items, claimedSet) {
    const nc = tbl.gx.length - 1;
    const nr = tbl.gy.length - 1;
    const grid = Array.from({ length: nr }, () => Array.from({ length: nc }, () => []));
    const gx = tbl.gx;
    const gy = tbl.gy;
    for (const it of items) {
      const cx = it.x + it.w * 0.25;
      const cy = it.y;
      if (cx < gx[0] - 4 || cx > gx[nc] + 4 || cy < gy[nr] - 5 || cy > gy[0] + 5) continue;
      let rIdx = -1;
      for (let r = 0; r < nr; r++) {
        if (cy >= gy[r + 1] - 3 && cy <= gy[r] + 3) { rIdx = r; break; }
      }
      if (rIdx < 0) continue;
      let cIdx = -1;
      for (let c = 0; c < nc; c++) {
        if (cx >= gx[c] - 3 && cx < gx[c + 1] + 3) { cIdx = c; break; }
      }
      if (cIdx < 0) continue;
      grid[rIdx][cIdx].push(it);
      if (claimedSet) claimedSet.add(it);
    }
    return grid;
  }

  function joinLineToRuns(its) {
    const sorted = its.slice().sort((a, b) => a.x - b.x);
    const runs = [];
    let prevEnd = null;
    for (const it of sorted) {
      let text = String(it.str || '').replace(/[\ue000-\uf8ff]/g, '•');
      if (!text) continue;
      if (prevEnd !== null) {
        const gap = it.x - prevEnd;
        const lastRun = runs[runs.length - 1];
        if (lastRun && gap > it.sz * 0.16 && !/\s$/.test(lastRun.text) && !/^\s/.test(text)) {
          lastRun.text += ' ';
        }
      }
      prevEnd = it.x + it.w;
      const prev = runs[runs.length - 1];
      if (
        prev &&
        prev.fontFamily === it.fontFamily &&
        Math.abs(prev.fontSize - it.sz) < 0.8 &&
        prev.bold === !!it.bold &&
        prev.italic === !!it.italic &&
        !!prev.underline === !!it.underline &&
        !!prev.strikethrough === !!it.strikethrough &&
        (prev.highlight || null) === (it.highlight || null) &&
        prev.color === (it.color || '#000000')
      ) {
        prev.text += text;
      } else {
        runs.push({
          text,
          fontFamily: it.fontFamily || 'Calibri',
          fontSize: Math.max(6, Math.round(it.sz * 2) / 2),
          bold: !!it.bold,
          italic: !!it.italic,
          underline: !!it.underline,
          strikethrough: !!it.strikethrough,
          highlight: it.highlight || null,
          letterSpacing: it.letterSpacing || 0,
          color: it.color || '#000000'
        });
      }
    }
    return runs;
  }

  function bgFillAtPoint(ops, x, y) {
    if (!ops || !ops.fillRects) return null;
    for (let i = ops.fillRects.length - 1; i >= 0; i--) {
      const r = ops.fillRects[i];
      if (!r || !r.color || r.color.toLowerCase() === '#ffffff') continue;
      if (x >= r.x - 2 && x <= r.x + r.w + 2 && y >= r.y - 2 && y <= r.y + r.h + 2) {
        return r.color;
      }
    }
    return null;
  }

  /* ==================== 1. PDF TO WORD (LAYOUT-AWARE DOCX) ==================== */

  function docxRunsXml(runs, opts = null) {
    const out = [];
    for (const r of runs) {
      if (!r.text) continue;
      const szHalf = Math.max(10, Math.round((r.fontSize || 11) * 2));
      const fam = xmlEsc(r.fontFamily || 'Calibri');
      const col = hexNoHash(r.color, '000000');
      const colXml = col !== '000000' ? `<w:color w:val="${col}"/>` : '';
      const uXml = r.underline ? '<w:u w:val="single"/>' : '';
      const stXml = r.strikethrough ? '<w:strike/>' : '';
      const hlXml = r.highlight ? `<w:shd w:val="clear" w:color="auto" w:fill="${hexNoHash(r.highlight)}"/>` : '';
      const spXml = r.letterSpacing ? `<w:spacing w:val="${Math.round(r.letterSpacing * 20)}"/>` : '';
      const rpr = `<w:rPr><w:rFonts w:ascii="${fam}" w:hAnsi="${fam}" w:cs="${fam}"/>${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}${stXml}${uXml}${colXml}${spXml}<w:sz w:val="${szHalf}"/><w:szCs w:val="${szHalf}"/>${hlXml}</w:rPr>`;

      if (opts && opts.replacePageFields) {
        const pnMatch = /(.*?\bPage\s+)(\d+)(\s+of\s+)(\d+)(.*)/i.exec(r.text);
        if (pnMatch) {
          if (pnMatch[1]) out.push(`<w:r>${rpr}<w:t xml:space="preserve">${xmlEsc(pnMatch[1])}</w:t></w:r>`);
          out.push(`<w:r>${rpr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rpr}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r>${rpr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rpr}<w:t>${xmlEsc(pnMatch[2])}</w:t></w:r><w:r>${rpr}<w:fldChar w:fldCharType="end"/></w:r>`);
          if (pnMatch[3]) out.push(`<w:r>${rpr}<w:t xml:space="preserve">${xmlEsc(pnMatch[3])}</w:t></w:r>`);
          out.push(`<w:r>${rpr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rpr}<w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r><w:r>${rpr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rpr}<w:t>${xmlEsc(pnMatch[4])}</w:t></w:r><w:r>${rpr}<w:fldChar w:fldCharType="end"/></w:r>`);
          if (pnMatch[5]) out.push(`<w:r>${rpr}<w:t xml:space="preserve">${xmlEsc(pnMatch[5])}</w:t></w:r>`);
          continue;
        }
        if (/^\s*\d+\s*$/.test(r.text)) {
          out.push(`<w:r>${rpr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rpr}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r>${rpr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rpr}<w:t>${xmlEsc(r.text.trim())}</w:t></w:r><w:r>${rpr}<w:fldChar w:fldCharType="end"/></w:r>`);
          continue;
        }
      }
      out.push(`<w:r>${rpr}<w:t xml:space="preserve">${xmlEsc(r.text)}</w:t></w:r>`);
    }
    return out.join('');
  }

  /**
   * Detects recurring headers & footers across >= 2 pages, removes them from body items, and returns
   * normalized templates for header1.xml & footer1.xml.
   */
  function detectRepeatingHeadersFooters(pageBundles) {
    if (!pageBundles || pageBundles.length < 2) return { header: null, footer: null, excludedByPage: pageBundles.map(() => new Set()) };
    const n = pageBundles.length;
    const excludedByPage = pageBundles.map(() => new Set());
    const collectBand = (isTop) => {
      const freq = new Map();
      pageBundles.forEach((b, pi) => {
        const yCut = isTop ? b.ph * 0.88 : b.ph * 0.12;
        const bandItems = b.items.filter((it) => {
          if (it.sz > 14) return false;
          if (b.tables.some((t) => it.x >= t.x0 - 4 && it.x <= t.x1 + 4 && it.y >= t.yMin - 4 && it.y <= t.yMax + 4)) return false;
          return isTop ? (it.y >= yCut) : (it.y <= yCut);
        });
        const lines = groupItemsIntoLines(bandItems);
        if (!lines.length) return;
        const ln = isTop ? lines[0] : lines[lines.length - 1];
        const raw = ln.its.map((x) => x.str).join(' ').replace(/\s+/g, ' ').trim();
        if (!raw || raw.length > 90) return;
        const sig = raw.replace(/\d+/g, '#').toLowerCase();
        if (!freq.has(sig)) freq.set(sig, []);
        freq.get(sig).push({ pi, ln, b });
      });
      let best = null;
      for (const [, arr] of freq.entries()) {
        if (arr.length >= Math.max(2, Math.ceil(n * 0.5)) && (!best || arr.length > best.length)) best = arr;
      }
      if (!best) return null;
      const picked = new Set(best.map((x) => x.pi));
      best.forEach(({ pi, ln }) => ln.its.forEach((it) => excludedByPage[pi].add(it)));
      const sample = best[0];
      const runs = joinLineToRuns(sample.ln.its);
      const cx = (sample.ln.x0 + sample.ln.x1) * 0.5;
      const jc = Math.abs(cx - sample.b.pw * 0.5) < sample.b.pw * 0.12 ? '<w:jc w:val="center"/>'
        : (sample.ln.x0 > sample.b.pw * 0.55 ? '<w:jc w:val="right"/>' : '');
      return {
        pages: picked,
        xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr>${jc}<w:spacing w:before="0" w:after="0"/></w:pPr>${docxRunsXml(runs, { replacePageFields: true })}</w:p></w:hdr>`
      };
    };
    const header = collectBand(true);
    const footerRes = collectBand(false);
    const footer = footerRes ? {
      pages: footerRes.pages,
      xml: footerRes.xml.replace(/^<\?xml[^?]+\?><w:hdr /, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ').replace(/<\/w:hdr>$/, '</w:ftr>')
    } : null;
    return { header, footer, excludedByPage };
  }

  /**
   * Detects horizontal side-by-side columns vs standard single-column flow paragraphs.
   */
  function partitionVisualBlocksWithColumns(lines, usableLeft, usableRight) {
    const itemsOut = [];
    const segLines = lines.map((ln) => {
      const segs = [];
      let cur = [];
      let prevEnd = null;
      for (const it of ln.its) {
        const isBullet = cur.length === 1 && /^[•▪◦‣⁃●○\-–]$/.test(cur[0].str.trim());
        if (prevEnd !== null && it.x - prevEnd > Math.max(12, ln.maxSz * 1.6) && !(isBullet && it.x - prevEnd < ln.maxSz * 3)) {
          segs.push(cur);
          cur = [];
        }
        cur.push(it);
        prevEnd = it.x + it.w;
      }
      if (cur.length) segs.push(cur);
      return { y: ln.y, maxSz: ln.maxSz, segs };
    });

    let i = 0;
    while (i < segLines.length) {
      const curL = segLines[i];
      if (curL.segs.length >= 2) {
        const group = [curL];
        let j = i + 1;
        while (j < segLines.length && segLines[j].segs.length >= 2 && (segLines[j - 1].y - segLines[j].y) < segLines[j].maxSz * 2.6) {
          group.push(segLines[j]);
          j++;
        }
        const colBounds = [];
        for (const gLine of group) {
          for (const sg of gLine.segs) {
            const sx0 = sg[0].x;
            const last = sg[sg.length - 1];
            const sx1 = last.x + last.w;
            let hit = colBounds.find((cb) => sx0 <= cb.x1 + 12 && sx1 >= cb.x0 - 12);
            if (!hit) colBounds.push({ x0: sx0, x1: sx1 });
            else { hit.x0 = Math.min(hit.x0, sx0); hit.x1 = Math.max(hit.x1, sx1); }
          }
        }
        colBounds.sort((a, b) => a.x0 - b.x0);
        const cols = [];
        for (const cb of colBounds) {
          const prev = cols[cols.length - 1];
          if (prev && cb.x0 <= prev.x1 + 10) prev.x1 = Math.max(prev.x1, cb.x1);
          else cols.push({ ...cb });
        }
        if (cols.length >= 2 && cols.length <= 6) {
          itemsOut.push({ kind: 'colgroup', yTop: group[0].y + group[0].maxSz, yBot: group[group.length - 1].y, cols, lines: group });
          i = j;
          continue;
        }
      }
      const paraLines = [curL];
      let j = i + 1;
      const listPrefixRe = /^([•▪◦‣⁃●○\-–\*]|\d+[.)]|[a-zA-Z][.)])\s/;
      while (j < segLines.length && segLines[j].segs.length === 1) {
        const a = paraLines[paraLines.length - 1];
        const b = segLines[j];
        const gap = a.y - b.y;
        const aFirst = a.segs[0][0], bFirst = b.segs[0][0];
        const bTxt = b.segs[0].map((x) => x.str).join('');
        const sameStyle =
          gap > 0 &&
          gap <= Math.max(a.maxSz, b.maxSz) * 1.65 &&
          Math.abs(a.maxSz - b.maxSz) <= 1.5 &&
          Math.abs(aFirst.x - bFirst.x) <= Math.max(14, b.maxSz * 1.4) &&
          !listPrefixRe.test(bTxt.trim());
        if (!sameStyle) break;
        paraLines.push(b);
        j++;
      }
      itemsOut.push({ kind: 'para', yTop: paraLines[0].y + paraLines[0].maxSz, yBot: paraLines[paraLines.length - 1].y, lines: paraLines });
      i = j;
    }
    return itemsOut;
  }

  /**
   * Detects clean vertical left+right continuous prose columns across a page region (even with unaligned baselines).
   */
  function splitVerticalTwoColumns(items, leftBound, rightBound) {
    if (!items || items.length < 10) return null;
    const w = rightBound - leftBound;
    if (w < 240) return null;
    const mid = (leftBound + rightBound) * 0.5;
    const leftOnly = [], rightOnly = [], spanning = [];
    for (const it of items) {
      const x1 = it.x + it.w;
      if (x1 < mid - 6) leftOnly.push(it);
      else if (it.x > mid + 6) rightOnly.push(it);
      else spanning.push(it);
    }
    if (leftOnly.length < 5 || rightOnly.length < 5) return null;
    let lMinY = Infinity, lMaxY = -Infinity, rMinY = Infinity, rMaxY = -Infinity;
    for (const x of leftOnly) { if (x.y < lMinY) lMinY = x.y; if (x.y > lMaxY) lMaxY = x.y; }
    for (const x of rightOnly) { if (x.y < rMinY) rMinY = x.y; if (x.y > rMaxY) rMaxY = x.y; }
    const ovTop = Math.min(lMaxY, rMaxY);
    const ovBot = Math.max(lMinY, rMinY);
    if (ovTop - ovBot < 55) return null;
    const midSpan = spanning.filter((it) => it.y <= ovTop + 6 && it.y >= ovBot - 6);
    if (midSpan.length > 2) return null;
    return {
      yTop: ovTop + 14,
      yBot: ovBot - 10,
      mid,
      above: items.filter((it) => it.y > ovTop + 14),
      left: leftOnly.filter((it) => it.y <= ovTop + 14 && it.y >= ovBot - 10),
      right: rightOnly.filter((it) => it.y <= ovTop + 14 && it.y >= ovBot - 10),
      below: items.filter((it) => it.y < ovBot - 10)
    };
  }

  const DOCX_LIST_BULLET_RE = /^([•▪◦‣⁃●○\-–\*])\s+/;
  const DOCX_LIST_NUM_RE = /^((?:\(?\d+[.)]|\(?[a-zA-Z][.)]|[ivxlcdmIVXLCDM]+[.)]))\s+/;

  function detectListRunsForDocx(runs) {
    const full = runs.map((r) => r.text).join('');
    let m = DOCX_LIST_BULLET_RE.exec(full);
    let kind = null, stripLen = 0;
    if (m) {
      kind = 'bullet'; stripLen = m[0].length;
    } else {
      m = DOCX_LIST_NUM_RE.exec(full);
      if (m && !/^\d{4}\s*[–-]/.test(full)) { kind = 'number'; stripLen = m[0].length; }
    }
    if (!kind) return { listType: null, runs };
    let rem = stripLen;
    const cleaned = [];
    for (const r of runs) {
      if (rem <= 0) { cleaned.push(r); continue; }
      if (r.text.length <= rem) rem -= r.text.length;
      else { cleaned.push({ ...r, text: r.text.slice(rem) }); rem = 0; }
    }
    if (cleaned.length) cleaned[0] = { ...cleaned[0], text: cleaned[0].text.replace(/^\s+/, '') };
    const cleanFinal = cleaned.filter((r) => r.text.length > 0);
    return cleanFinal.length ? { listType: kind, runs: cleanFinal } : { listType: null, runs };
  }

  async function convertPdfToDocx(bytes, mode, prog, signal) {
    const libFn = window.lib;
    if (libFn) await libFn('zip');
    const JSZip = window.JSZip;
    if (!JSZip) throw new Error('ZIP library unavailable');

    const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

    if (mode === 'img') {
      const doc = await (window.pdocs ? window.pdocs(bytes) : pdfjsLib.getDocument({ data: bytes.slice() }).promise);
      const z = new JSZip();
      let pw = 11906, ph = 16838;
      const pageImgs = [];
      try {
        const n = doc.numPages;
        pageImgs.length = n;
        const conc = Math.min(n, Math.max(2, Math.min(3, (navigator.hardwareConcurrency || 4))));
        let nextP = 1, doneP = 0;
        await Promise.all(Array.from({ length: conc }, async () => {
          const cv = document.createElement('canvas');
          try {
            while (nextP <= n) {
              if (signal && signal.aborted) throw new Error('Operation cancelled');
              const p = nextP++;
              const pg = await doc.getPage(p);
              try {
                const vp = pg.getViewport({ scale: 2 });
                const w = vp.width / 2, h = vp.height / 2;
                cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
                const cx = cv.getContext('2d', { alpha: false });
                cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
                await pg.render({ canvasContext: cx, viewport: vp }).promise;
                const bl = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.91));
                const by = new Uint8Array(await bl.arrayBuffer());
                pageImgs[p - 1] = { w, h, by };
              } finally {
                pg.cleanup && pg.cleanup();
              }
              doneP++;
              if (prog) prog(doneP / n);
            }
          } finally {
            cv.width = cv.height = 0;
          }
        }));
      } finally {
        doc.destroy && doc.destroy();
      }
      const bodyParts = [];
      const relsParts = [];
      for (let p = 1; p <= pageImgs.length; p++) {
        const { w, h, by } = pageImgs[p - 1];
        z.file(`word/media/p${p}.jpg`, by, { compression: 'STORE' });
        relsParts.push(`<Relationship Id="rId${p + 10}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p${p}.jpg"/>`);
        if (p === 1) { pw = Math.round(w * 20); ph = Math.round(h * 20); }
        const cxEmu = Math.round(w * 12700), cyEmu = Math.round(h * 12700);
        bodyParts.push(`<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cxEmu}" cy="${cyEmu}"/><wp:docPr id="${p}" name="Page ${p}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${p}" name="p${p}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${p + 10}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cxEmu}" cy="${cyEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
      }
      z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
      z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      z.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsParts.join('')}</Relationships>`);
      z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${bodyParts.join('')}<w:sectPr><w:pgSz w:w="${pw}" w:h="${ph}"/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`);
      return z.generateAsync({ type: 'uint8array', compression: 'STORE' });
    }

    const z = new JSZip();
    const doc = await (window.pdocs ? window.pdocs(bytes) : pdfjsLib.getDocument({ data: bytes.slice() }).promise);
    const bodyParts = [];
    const relsParts = [
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
    ];
    let mediaIdx = 10;
    let docPwPt = 595.28, docPhPt = 841.89;
    let minLeftPt = 36, minRightPt = 36, minTopPt = 36, minBotPt = 36;
    let pageBundles = [];

    try {
      pageBundles = await extractAllPageBundles(
        doc,
        { needImages: true, needScanSnapshot: false },
        (frac, p, total) => { if (prog) prog(0.8 * frac, `Converting page ${p} / ${total}…`); },
        signal
      );
      if (pageBundles.length) {
        const b0 = pageBundles[0];
        docPwPt = b0.pw;
        docPhPt = b0.ph;
        if (b0.items.length) {
          let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yTopMax = -Infinity;
          for (const x of b0.items) {
            if (x.x < xMin) xMin = x.x;
            if (x.x + x.w > xMax) xMax = x.x + x.w;
            if (x.y < yMin) yMin = x.y;
            if (x.y + x.sz > yTopMax) yTopMax = x.y + x.sz;
          }
          minLeftPt = Math.max(18, Math.min(72, Math.floor(xMin)));
          minRightPt = Math.max(18, Math.min(72, Math.floor(b0.pw - xMax)));
          minTopPt = Math.max(18, Math.min(72, Math.floor(b0.ph - yTopMax)));
          minBotPt = Math.max(18, Math.min(72, Math.floor(yMin)));
        }
      }
    } finally {
      doc.destroy && doc.destroy();
    }

    const hf = detectRepeatingHeadersFooters(pageBundles);
    let hdrRid = null, ftrRid = null;
    const overridesXml = [
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
    ];
    if (hf.header) {
      hdrRid = 'rId4';
      z.file('word/header1.xml', hf.header.xml);
      relsParts.push(`<Relationship Id="${hdrRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`);
      overridesXml.push('<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>');
    }
    if (hf.footer) {
      ftrRid = 'rId5';
      z.file('word/footer1.xml', hf.footer.xml);
      relsParts.push(`<Relationship Id="${ftrRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`);
      overridesXml.push('<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>');
    }

    const buildSectPrXml = (pWpt, pHpt, opts = null) => {
      const pwD = Math.round(pWpt * 20);
      const phD = Math.round(pHpt * 20);
      const mLD = Math.round(minLeftPt * 20);
      const mRD = Math.round(minRightPt * 20);
      const mTD = Math.round(minTopPt * 20);
      const mBD = Math.round(minBotPt * 20);
      const orient = pWpt > pHpt ? ' w:orient="landscape"' : '';
      const hRef = hdrRid ? `<w:headerReference w:type="default" r:id="${hdrRid}"/>` : '';
      const fRef = ftrRid ? `<w:footerReference w:type="default" r:id="${ftrRid}"/>` : '';
      const typeXml = (opts && opts.type) ? `<w:type w:val="${opts.type}"/>` : '';
      const colsXml = (opts && opts.cols > 1) ? `<w:cols w:num="${opts.cols}" w:space="480"/>` : '';
      return `<w:sectPr>${hRef}${fRef}${typeXml}<w:pgSz w:w="${pwD}" w:h="${phD}"${orient}/><w:pgMar w:top="${mTD}" w:right="${mRD}" w:bottom="${mBD}" w:left="${mLD}" w:header="360" w:footer="360" w:gutter="0"/>${colsXml}</w:sectPr>`;
    };

    const mediaBySig = new Map();
    const addImageXml = (im, maxW) => {
      const ext = im.mime === 'image/jpeg' ? 'jpg' : 'png';
      const sig = fastBytesSig(im.bytes) + '_' + ext;
      let rec = null;
      const bucket = mediaBySig.get(sig);
      if (bucket) {
        for (const cand of bucket) {
          if (sameU8(cand.bytes, im.bytes)) { rec = cand; break; }
        }
      }
      if (!rec) {
        const rid = `rId${++mediaIdx}`;
        const fname = `media/img_${mediaIdx}.${ext}`;
        z.file(`word/${fname}`, im.bytes, { compression: 'STORE' });
        relsParts.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${fname}"/>`);
        rec = { rid, docPrId: mediaIdx, fname, bytes: im.bytes };
        if (bucket) bucket.push(rec); else mediaBySig.set(sig, [rec]);
      }
      const dispW = Math.min(maxW, Math.max(16, im.w));
      const dispH = dispW * (im.h / Math.max(1, im.w));
      const cxEmu = Math.round(dispW * 12700);
      const cyEmu = Math.round(dispH * 12700);
      const centerX = im.x + im.w * 0.5;
      const jc = Math.abs(centerX - (maxW + minLeftPt + minRightPt) * 0.5) < maxW * 0.14 ? '<w:jc w:val="center"/>'
        : (im.x > maxW * 0.58 ? '<w:jc w:val="right"/>' : '');
      return `<w:p><w:pPr>${jc}<w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cxEmu}" cy="${cyEmu}"/><wp:docPr id="${rec.docPrId}" name="img_${rec.docPrId}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${rec.docPrId}" name="img_${rec.docPrId}.${ext}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rec.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cxEmu}" cy="${cyEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
    };

    const emitVisualBlocks = (lines, b, leftPt, rightPt, usableWPt, usableDxaVal) => {
      const visBlocks = partitionVisualBlocksWithColumns(lines, leftPt, rightPt);
      const out = [];
      for (const vb of visBlocks) {
        if (vb.kind === 'colgroup') {
          const nc = vb.cols.length;
          // Single-line 2-part header/resume line (left text + right text): emit clean right-tabbed editable paragraph!
          if (nc === 2 && vb.lines.length === 1) {
            const leftRuns = joinLineToRuns(vb.lines[0].segs[0]);
            const rightRuns = vb.lines[0].segs[1] ? joinLineToRuns(vb.lines[0].segs.slice(1).flat()) : [];
            const sz = vb.lines[0].maxSz || 11;
            const tabDxa = Math.max(1200, Math.round((rightPt - leftPt) * 20));
            const pXml = `<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="${tabDxa}"/></w:tabs><w:spacing w:before="20" w:after="30" w:line="${Math.round(sz * 1.2 * 20)}" w:lineRule="atLeast"/></w:pPr>${docxRunsXml(leftRuns)}<w:r><w:tab/></w:r>${docxRunsXml(rightRuns)}</w:p>`;
            out.push({ yTop: vb.yTop, xml: pXml });
            continue;
          }

          const colDxas = vb.cols.map((c, idx) => {
            const nextX0 = vb.cols[idx + 1] ? vb.cols[idx + 1].x0 : rightPt;
            const prevX0 = idx === 0 ? leftPt : c.x0;
            return Math.max(40, nextX0 - prevX0);
          });
          const sumBands = colDxas.reduce((s, v) => s + v, 0) || usableWPt;
          const normDxas = colDxas.map((v) => Math.max(600, Math.floor((v / sumBands) * usableDxaVal)));
          const diff = usableDxaVal - normDxas.reduce((s, v) => s + v, 0);
          if (normDxas.length) normDxas[normDxas.length - 1] += diff;

          const cgParts = [`<w:tbl><w:tblPr><w:tblW w:w="${usableDxaVal}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders><w:tblCellMar><w:top w:w="10" w:type="dxa"/><w:left w:w="40" w:type="dxa"/><w:bottom w:w="10" w:type="dxa"/><w:right w:w="40" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${normDxas.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`];
          for (const gLine of vb.lines) {
            cgParts.push('<w:tr><w:trPr><w:cantSplit/></w:trPr>');
            for (let c = 0; c < nc; c++) {
              const colB = vb.cols[c];
              const matchSegs = gLine.segs.filter((sg) => {
                const cx = sg[0].x;
                const prevEnd = c === 0 ? -9999 : (vb.cols[c - 1].x1 + colB.x0) * 0.5;
                const nextStart = c === nc - 1 ? 99999 : (colB.x1 + vb.cols[c + 1].x0) * 0.5;
                return cx >= prevEnd && cx < nextStart;
              });
              const mergedIts = matchSegs.flat();
              const runs = mergedIts.length ? joinLineToRuns(mergedIts) : [];
              const fillHex = mergedIts.length ? bgFillAtPoint(b.ops, mergedIts[0].x + 2, mergedIts[0].y + 2) : null;
              const shdXml = fillHex ? `<w:shd w:val="clear" w:color="auto" w:fill="${hexNoHash(fillHex)}"/>` : '';
              cgParts.push(`<w:tc><w:tcPr><w:tcW w:w="${normDxas[c]}" w:type="dxa"/>${shdXml}</w:tcPr><w:p><w:pPr><w:spacing w:before="10" w:after="10"/></w:pPr>${runs.length ? docxRunsXml(runs) : ''}</w:p></w:tc>`);
            }
            cgParts.push('</w:tr>');
          }
          cgParts.push('</w:tbl>');
          out.push({ yTop: vb.yTop, xml: cgParts.join('') });
        } else {
          const mergedRuns = [];
          for (let li = 0; li < vb.lines.length; li++) {
            const rList = joinLineToRuns(vb.lines[li].segs[0]);
            if (li > 0 && mergedRuns.length && rList.length) {
              const lastR = mergedRuns[mergedRuns.length - 1];
              if (!/\s$/.test(lastR.text) && !/^\s/.test(rList[0].text)) {
                lastR.text += (lastR.text.endsWith('-') && /^[a-z]/.test(rList[0].text)) ? '' : ' ';
              }
            }
            for (const r of rList) {
              const prev = mergedRuns[mergedRuns.length - 1];
              if (
                prev && prev.fontFamily === r.fontFamily && prev.fontSize === r.fontSize &&
                prev.bold === r.bold && prev.italic === r.italic && !!prev.underline === !!r.underline &&
                !!prev.strikethrough === !!r.strikethrough && (prev.highlight || null) === (r.highlight || null) &&
                prev.color === r.color
              ) {
                prev.text += r.text;
              } else {
                mergedRuns.push(r);
              }
            }
          }
          const listRes = detectListRunsForDocx(mergedRuns);
          const finalRuns = listRes.runs;
          const plainStr = finalRuns.map((r) => r.text).join('');
          const firstSeg = vb.lines[0].segs[0];
          const x0 = firstSeg[0].x;
          const lastSegItem = firstSeg[firstSeg.length - 1];
          const x1 = lastSegItem.x + lastSegItem.w;
          const cx = (x0 + x1) * 0.5;
          const colMid = (leftPt + rightPt) * 0.5;
          let jcXml = '';
          if (vb.lines.length === 1 && Math.abs(cx - colMid) < (rightPt - leftPt) * 0.08 && x0 > leftPt + 18 && rightPt - x1 > 18) {
            jcXml = '<w:jc w:val="center"/>';
          } else if (vb.lines.length === 1 && x1 > rightPt - 14 && x0 > colMid) {
            jcXml = '<w:jc w:val="right"/>';
          } else if (vb.lines.length >= 3) {
            const intLines = vb.lines.slice(0, -1);
            const rEdge = Math.max(...intLines.map((l) => { const sg = l.segs[0]; return sg[sg.length - 1].x + sg[sg.length - 1].w; }));
            if (intLines.every((l) => Math.abs(l.segs[0][0].x - x0) < 10) && intLines.every((l) => { const sg = l.segs[0]; return Math.abs(sg[sg.length - 1].x + sg[sg.length - 1].w - rEdge) < 10; }) && rEdge - x0 > usableWPt * 0.7) {
              jcXml = '<w:jc w:val="both"/>';
            }
          }

          const sz = vb.lines[0].maxSz || 11;
          const isBoldHead = finalRuns[0] && finalRuns[0].bold && plainStr.length < 76;
          const headingStyle = !listRes.listType && vb.lines.length <= 2
            ? (sz >= 17 ? 'Heading1' : (sz >= 13.5 || (isBoldHead && sz >= 11.5) ? 'Heading2' : null))
            : null;
          let pStyleXml = '';
          let numPrXml = '';
          let indXml = '';
          if (listRes.listType) {
            pStyleXml = '<w:pStyle w:val="ListParagraph"/>';
            numPrXml = `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${listRes.listType === 'bullet' ? 1 : 2}"/></w:numPr>`;
            const listInd = Math.max(360, Math.round((x0 - leftPt) * 20) + 360);
            indXml = `<w:ind w:left="${listInd}" w:hanging="360"/>`;
          } else if (headingStyle) {
            pStyleXml = `<w:pStyle w:val="${headingStyle}"/>`;
          } else {
            const ind = Math.max(0, Math.round((x0 - leftPt) * 20));
            if (!jcXml && ind > 80) indXml = `<w:ind w:left="${ind}"/>`;
          }

          const fillHex = bgFillAtPoint(b.ops, x0 + 2, vb.lines[0].y + 2);
          const shdXml = fillHex ? `<w:shd w:val="clear" w:color="auto" w:fill="${hexNoHash(fillHex)}"/>` : '';
          const pXml = `<w:p><w:pPr>${pStyleXml}${numPrXml}${jcXml}${indXml}${shdXml}<w:spacing w:before="${headingStyle ? 120 : 20}" w:after="${headingStyle ? 60 : 40}" w:line="${Math.round(sz * 1.2 * 20)}" w:lineRule="atLeast"/></w:pPr>${docxRunsXml(finalRuns)}</w:p>`;
          out.push({ yTop: vb.yTop, xml: pXml });
        }
      }
      return out;
    };

    for (let pi = 0; pi < pageBundles.length; pi++) {
      const b = pageBundles[pi];
      const usableW = Math.max(200, b.pw - minLeftPt - minRightPt);
      const usableDxa = Math.round(usableW * 20);
      const pageContentBlocks = [];

      // Exclude detected recurring headers/footers on pages where they occur cleanly
      const claimedItems = new Set(hf.excludedByPage[pi] || []);

      // 1. Bordered Vector Tables with real gridSpan + vMerge + tblHeader
      for (const tbl of b.tables) {
        const nc = tbl.gx.length - 1;
        const nr = tbl.gy.length - 1;
        const rawWidths = [];
        for (let c = 0; c < nc; c++) rawWidths.push(Math.max(24, tbl.gx[c + 1] - tbl.gx[c]));
        const sumW = rawWidths.reduce((s, v) => s + v, 0) || usableW;
        const scale = Math.min(1.05, usableDxa / Math.max(1, sumW * 20));
        const colDxas = rawWidths.map((w) => Math.max(360, Math.floor(w * 20 * scale)));
        const totDxa = colDxas.reduce((s, v) => s + v, 0);
        if (totDxa !== usableDxa && colDxas.length) {
          colDxas[colDxas.length - 1] = Math.max(360, colDxas[colDxas.length - 1] + (usableDxa - totDxa));
        }

        const grid = bucketTableItems(tbl, b.items, claimedItems);
        const spanMeta = computeTableCellSpans(tbl, grid);
        const bdHex = hexNoHash(tbl.borderColor, '94A3B8');
        const tblParts = [`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${usableDxa}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="${bdHex}"/>`).join('')}</w:tblBorders><w:tblCellMar><w:top w:w="30" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="30" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${colDxas.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`];

        for (let r = 0; r < nr; r++) {
          const yTop = tbl.gy[r], yBot = tbl.gy[r + 1];
          const isHdrRow = r === 0 && grid[r].some((cellIts, c) => {
            const fillH = bgFillAtPoint(b.ops, (tbl.gx[c] + tbl.gx[c + 1]) * 0.5, (yTop + yBot) * 0.5);
            return (fillH && hexNoHash(fillH) !== 'FFFFFF') || cellIts.some((it) => it.bold);
          });
          tblParts.push(`<w:tr><w:trPr><w:cantSplit/>${isHdrRow ? '<w:tblHeader/>' : ''}</w:trPr>`);
          for (let c = 0; c < nc; c++) {
            const m = spanMeta[r][c];
            if (m.skip) continue;
            let cellW = 0;
            for (let k = 0; k < m.colSpan; k++) cellW += colDxas[c + k];
            const xL = tbl.gx[c], xR = tbl.gx[c + m.colSpan];
            const cellIts = grid[r][c];
            const cellLines = groupItemsIntoLines(cellIts);
            const fillHex = bgFillAtPoint(b.ops, (xL + xR) * 0.5, (yTop + yBot) * 0.5);
            const shdXml = fillHex ? `<w:shd w:val="clear" w:color="auto" w:fill="${hexNoHash(fillHex)}"/>` : '';
            const gsXml = m.colSpan > 1 ? `<w:gridSpan w:val="${m.colSpan}"/>` : '';
            const vmXml = m.vMerge === 'restart' ? '<w:vMerge w:val="restart"/>' : (m.vMerge === 'continue' ? '<w:vMerge/>' : '');
            const parasXml = cellLines.length
              ? cellLines.map((ln) => `<w:p><w:pPr><w:spacing w:before="10" w:after="10"/></w:pPr>${docxRunsXml(joinLineToRuns(ln.its))}</w:p>`).join('')
              : '<w:p><w:pPr><w:spacing w:before="10" w:after="10"/></w:pPr></w:p>';
            tblParts.push(`<w:tc><w:tcPr><w:tcW w:w="${cellW}" w:type="dxa"/>${gsXml}${vmXml}${shdXml}</w:tcPr>${parasXml}</w:tc>`);
          }
          tblParts.push('</w:tr>');
        }
        tblParts.push('</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="20"/></w:pPr></w:p>');
        pageContentBlocks.push({ yTop: tbl.yMax, xml: tblParts.join('') });
      }

      // 2. Embedded Images & Logos (outside full-page watermarks)
      for (const im of b.images) {
        pageContentBlocks.push({ yTop: im.y + im.h, xml: addImageXml(im, usableW) });
      }

      // 3. Remaining text items -> check genuine vertical 2-column sections first, else standard flow
      const freeItems = claimedItems.size ? b.items.filter((it) => !claimedItems.has(it)) : b.items;
      const rightEdge = b.pw - minRightPt;
      const twoCol = !b.tables.length || freeItems.length >= 12 ? splitVerticalTwoColumns(freeItems, minLeftPt, rightEdge) : null;
      if (twoCol) {
        if (twoCol.above.length) {
          pageContentBlocks.push(...emitVisualBlocks(groupItemsIntoLines(twoCol.above), b, minLeftPt, rightEdge, usableW, usableDxa));
        }
        const halfW = Math.max(120, (twoCol.mid - minLeftPt - 8));
        const halfDxa = Math.round(halfW * 20);
        const colLeftBlocks = emitVisualBlocks(groupItemsIntoLines(twoCol.left), b, minLeftPt, twoCol.mid - 6, halfW, halfDxa);
        const colRightBlocks = emitVisualBlocks(groupItemsIntoLines(twoCol.right), b, twoCol.mid + 6, rightEdge, halfW, halfDxa);
        const secXml =
          `<w:p><w:pPr>${buildSectPrXml(b.pw, b.ph, { type: 'continuous', cols: 1 })}</w:pPr></w:p>` +
          colLeftBlocks.map((x) => x.xml).join('') +
          '<w:p><w:r><w:br w:type="column"/></w:r></w:p>' +
          colRightBlocks.map((x) => x.xml).join('') +
          `<w:p><w:pPr>${buildSectPrXml(b.pw, b.ph, { type: 'continuous', cols: 2 })}</w:pPr></w:p>`;
        pageContentBlocks.push({ yTop: twoCol.yTop, xml: secXml });
        if (twoCol.below.length) {
          pageContentBlocks.push(...emitVisualBlocks(groupItemsIntoLines(twoCol.below), b, minLeftPt, rightEdge, usableW, usableDxa));
        }
      } else {
        pageContentBlocks.push(...emitVisualBlocks(groupItemsIntoLines(freeItems), b, minLeftPt, rightEdge, usableW, usableDxa));
      }

      // Fallback if scanned page had no recognized OCR text or vector tables/images
      if (!pageContentBlocks.length && b.scanSnapshot) {
        pageContentBlocks.push({ yTop: b.ph, xml: addImageXml({ ...b.scanSnapshot, x: minLeftPt, y: minBotPt }, usableW) });
      }

      pageContentBlocks.sort((a, c) => c.yTop - a.yTop);
      if (pageContentBlocks.length) {
        for (const blk of pageContentBlocks) bodyParts.push(blk.xml);
      } else {
        bodyParts.push('<w:p/>');
      }
      if (pi < pageBundles.length - 1) {
        const nextB = pageBundles[pi + 1];
        const sizeChanged = Math.abs(b.pw - nextB.pw) > 8 || Math.abs(b.ph - nextB.ph) > 8;
        if (sizeChanged) {
          bodyParts.push(`<w:p><w:pPr>${buildSectPrXml(b.pw, b.ph)}</w:pPr></w:p>`);
        } else {
          bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        }
      }
      if (prog) prog(0.8 + 0.16 * ((pi + 1) / pageBundles.length), `Building Word document (${pi + 1}/${pageBundles.length})…`);
    }

    const lastB = pageBundles[pageBundles.length - 1] || { pw: docPwPt, ph: docPhPt };
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="140" w:after="60"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;
    const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;

    z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>${overridesXml.join('')}</Types>`);
    z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    z.file('word/styles.xml', stylesXml);
    z.file('word/numbering.xml', numberingXml);
    z.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsParts.join('')}</Relationships>`);
    z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${bodyParts.join('')}${buildSectPrXml(lastB.pw, lastB.ph)}</w:body></w:document>`);
    if (prog) prog(1);
    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  }

  /* ==================== 2. PDF TO EXCEL (TABLE-RECONSTRUCTED XLSX) ==================== */

  function colToA1(n) {
    let s = '', k = n + 1;
    while (k > 0) {
      const m = (k - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      k = Math.floor((k - 1) / 26);
    }
    return s;
  }

  const XLS_CURR_MAP = { '$': 'usd', '₹': 'inr', '€': 'eur', '£': 'gbp', '¥': 'jpy' };
  const XLS_MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  function classifyXlsCell(rawStr) {
    const s = String(rawStr || '').trim();
    if (!s) return { kind: 'empty', v: '' };
    const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
    if (iso) {
      const d = Date.UTC(+iso[1], +iso[2] - 1, +iso[3]);
      if (!isNaN(d)) return { kind: 'date', v: Math.round(d / 86400000 + 25569) };
    }
    const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
    if (dmy) {
      const a = +dmy[1], b = +dmy[2], yy = +dmy[3];
      const mm = b > 12 ? a : b, dd = b > 12 ? b : a;
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        const d = Date.UTC(yy, mm - 1, dd);
        if (!isNaN(d)) return { kind: 'date', v: Math.round(d / 86400000 + 25569) };
      }
    }
    const dMonY = /^(\d{1,2})[-\s](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-\s,](\d{4})$/i.exec(s);
    if (dMonY) {
      const mi = XLS_MONTHS[dMonY[2].toLowerCase().slice(0, 3)];
      const d = Date.UTC(+dMonY[3], mi, +dMonY[1]);
      if (!isNaN(d)) return { kind: 'date', v: Math.round(d / 86400000 + 25569) };
    }
    const monDY = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s);
    if (monDY) {
      const mi = XLS_MONTHS[monDY[1].toLowerCase().slice(0, 3)];
      const d = Date.UTC(+monDY[3], mi, +monDY[2]);
      if (!isNaN(d)) return { kind: 'date', v: Math.round(d / 86400000 + 25569) };
    }

    const curMatch = /^(-?)\s*([₹$€£¥])\s*(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)$/.exec(s);
    if (curMatch) {
      const sign = (curMatch[1] || curMatch[3].startsWith('-')) ? -1 : 1;
      const val = Math.abs(parseFloat(curMatch[3].replace(/,/g, ''))) * sign;
      if (isFinite(val)) return { kind: XLS_CURR_MAP[curMatch[2]] || 'dec', v: val };
    }

    if (/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%$/.test(s)) {
      const val = parseFloat(s.replace(/[,%]/g, '')) / 100;
      if (isFinite(val)) return { kind: 'pct', v: val };
    }
    if (/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s) && !/^0\d/.test(s)) {
      const val = parseFloat(s.replace(/,/g, ''));
      if (isFinite(val)) {
        return { kind: s.includes('.') ? 'dec' : 'int', v: val };
      }
    }
    return { kind: 'str', v: s };
  }

  function extractRowsForXlsxPage(b) {
    const outRows = [];
    const merges = [];
    const claimed = new Set();
    let tableCount = 0;

    // 1. Bordered Vector Tables with exact cell spans -> Excel <mergeCells>
    for (const tbl of b.tables) {
      tableCount++;
      const nc = tbl.gx.length - 1;
      const nr = tbl.gy.length - 1;
      const grid = bucketTableItems(tbl, b.items, claimed);
      const spanMeta = computeTableCellSpans(tbl, grid);
      const startRowIdx = outRows.length;

      for (let r = 0; r < nr; r++) {
        const yTop = tbl.gy[r], yBot = tbl.gy[r + 1];
        const rowCells = new Array(nc).fill('');
        const rowFills = new Array(nc).fill(null);
        let anyBold = false;
        let hasFill = false;

        for (let c = 0; c < nc; c++) {
          const m = spanMeta[r][c];
          if (m.skip && m.vMerge !== 'continue') continue;
          if (m.vMerge === 'continue') continue;
          const xL = tbl.gx[c], xR = tbl.gx[c + m.colSpan];
          const cellIts = grid[r][c];
          for (const it of cellIts) { if (it.bold) { anyBold = true; break; } }
          const lines = groupItemsIntoLines(cellIts);
          rowCells[c] = lines.map((ln) => joinLineToRuns(ln.its).map((r0) => r0.text).join('')).join('\n').trim();
          const fillHex = bgFillAtPoint(b.ops, (xL + xR) * 0.5, (yTop + yBot) * 0.5);
          if (fillHex && hexNoHash(fillHex) !== 'FFFFFF') {
            hasFill = true;
            rowFills[c] = hexNoHash(fillHex);
          }
          if (m.colSpan > 1 || m.rowSpan > 1) {
            merges.push({
              r1: startRowIdx + r,
              c1: c,
              r2: startRowIdx + r + m.rowSpan - 1,
              c2: c + m.colSpan - 1
            });
          }
        }
        const isHeader = (r === 0 && (anyBold || hasFill));
        outRows.push({ cells: rowCells, fills: rowFills, isHeader, tblSig: `b_${nc}` });
      }
      outRows.push({ cells: [], isHeader: false });
    }

    // 2. Borderless tables & structured / paragraph text outside vector grids
    const free = claimed.size ? b.items.filter((it) => !claimed.has(it)) : b.items;
    const lines = groupItemsIntoLines(free);

    const lineSegs = lines.map((ln) => {
      const segs = [];
      let cur = [];
      let prevEnd = null;
      for (const it of ln.its) {
        if (prevEnd !== null && it.x - prevEnd > Math.max(7, ln.maxSz * 0.7)) {
          segs.push(cur);
          cur = [];
        }
        cur.push(it);
        prevEnd = it.x + it.w;
      }
      if (cur.length) segs.push(cur);
      return {
        y: ln.y,
        maxSz: ln.maxSz,
        bold: ln.its.some((x) => x.bold),
        cols: segs.map((sg) => ({
          x: sg[0].x,
          x1: sg[sg.length - 1].x + sg[sg.length - 1].w,
          text: joinLineToRuns(sg).map((r) => r.text).join('').trim()
        })).filter((c) => c.text)
      };
    }).filter((l) => l.cols.length > 0);

    let idx = 0;
    while (idx < lineSegs.length) {
      if (lineSegs[idx].cols.length >= 2) {
        tableCount++;
        const grp = [lineSegs[idx]];
        const anchors = lineSegs[idx].cols.map((c) => ({ min: c.x, max: c.x, sum: c.x, n: 1 }));
        let j = idx + 1;
        while (j < lineSegs.length && (lineSegs[j - 1].y - lineSegs[j].y) < 38) {
          const cand = lineSegs[j];
          // Allow single-cell / sparse continuation row if its X aligns cleanly with an existing anchor!
          const alignsAnchor = cand.cols.length >= 2 || cand.cols.some((c) => anchors.some((a) => c.x >= a.min - 18 && c.x <= a.max + 18));
          if (!alignsAnchor) break;
          grp.push(cand);
          for (const c of cand.cols) {
            const hit = anchors.find((a) => c.x >= a.min - 16 && c.x <= a.max + 16);
            if (!hit && cand.cols.length >= 2) anchors.push({ min: c.x, max: c.x, sum: c.x, n: 1 });
            else if (hit) {
              hit.min = Math.min(hit.min, c.x);
              hit.max = Math.max(hit.max, c.x);
              hit.sum += c.x;
              hit.n++;
            }
          }
          j++;
        }
        anchors.sort((a, b) => (a.sum / a.n) - (b.sum / b.n));
        const centers = anchors.map((a) => a.sum / a.n);
        const sig = 'u_' + centers.map((v) => Math.round(v / 12)).join('_');
        grp.forEach((g, gi) => {
          const row = new Array(centers.length).fill('');
          for (const c of g.cols) {
            let bestC = 0, bestD = Infinity;
            for (let ci = 0; ci < centers.length; ci++) {
              const d = Math.abs(centers[ci] - c.x);
              if (d < bestD) { bestD = d; bestC = ci; }
            }
            row[bestC] = row[bestC] ? (row[bestC] + ' ' + c.text) : c.text;
          }
          outRows.push({ cells: row, isHeader: gi === 0 && g.bold, tblSig: sig });
        });
        idx = j;
      } else {
        const curL = lineSegs[idx];
        const txt = curL.cols[0].text;
        const kv = /^([^:\n]{2,40}):\s+(.+)$/.exec(txt);
        if (kv) {
          outRows.push({ cells: [kv[1].trim(), kv[2].trim()], isHeader: false });
          idx++;
        } else {
          // Group consecutive prose lines belonging to the same paragraph cleanly instead of splitting line-by-line
          const parts = [txt];
          let j = idx + 1;
          while (
            j < lineSegs.length &&
            lineSegs[j].cols.length === 1 &&
            !/^([^:\n]{2,40}):\s+(.+)$/.test(lineSegs[j].cols[0].text) &&
            (lineSegs[j - 1].y - lineSegs[j].y) <= curL.maxSz * 1.65 &&
            Math.abs(lineSegs[j].cols[0].x - curL.cols[0].x) <= 14 &&
            Math.abs(lineSegs[j].maxSz - curL.maxSz) <= 1.2 &&
            !curL.bold && !lineSegs[j].bold
          ) {
            parts.push(lineSegs[j].cols[0].text);
            j++;
          }
          outRows.push({ cells: [parts.join(' ').replace(/\s+/g, ' ').trim()], isHeader: curL.bold });
          idx = j;
        }
      }
    }

    while (outRows.length && !outRows[outRows.length - 1].cells.some((c) => c)) outRows.pop();
    return { rows: outRows.length ? outRows : [{ cells: [''], isHeader: false }], merges, tableCount };
  }

  async function convertPdfToXlsx(bytes, mode, prog, signal) {
    const libFn = window.lib;
    if (libFn) await libFn('zip');
    const JSZip = window.JSZip;
    if (!JSZip) throw new Error('ZIP library unavailable');

    const doc = await (window.pdocs ? window.pdocs(bytes) : pdfjsLib.getDocument({ data: bytes.slice() }).promise);
    let pageSheets = [];
    try {
      const pageBundles = await extractAllPageBundles(
        doc,
        { skipImages: true, needScanSnapshot: false },
        (frac, p, total) => { if (prog) prog(0.85 * frac, `Extracting tables (${p}/${total})…`); },
        signal
      );
      pageSheets = pageBundles.map((b, i) => ({ page: i + 1, ...extractRowsForXlsxPage(b) }));
    } finally {
      doc.destroy && doc.destroy();
    }

    const totalTables = pageSheets.reduce((s, p) => s + (p.tableCount || 0), 0);
    const sheets = [];
    if (mode === 'per') {
      pageSheets.forEach((ps, i) => {
        sheets.push({ name: `Page ${i + 1}`, rows: ps.rows, merges: ps.merges });
      });
    } else {
      const combined = [];
      const combMerges = [];
      let prevHeaderSig = null;
      pageSheets.forEach((ps, i) => {
        let rowsToAdd = ps.rows;
        let rowSkip = 0;
        const firstNonEmpty = rowsToAdd.find((r) => r.cells && r.cells.some(Boolean));
        const curHeaderSig = firstNonEmpty && firstNonEmpty.tblSig ? (firstNonEmpty.tblSig + '|' + firstNonEmpty.cells.join('|')) : null;
        if (i > 0 && prevHeaderSig && curHeaderSig === prevHeaderSig && rowsToAdd.length > 1) {
          // Multi-page continuing table: omit duplicate repeated table header row seamlessly!
          const firstIdx = rowsToAdd.indexOf(firstNonEmpty);
          rowsToAdd = rowsToAdd.slice(firstIdx + 1);
          rowSkip = firstIdx + 1;
        } else if (i > 0 && combined.length) {
          combined.push({ cells: [], isHeader: false });
        }
        const offsetR = combined.length;
        combined.push(...rowsToAdd);
        for (const m of (ps.merges || [])) {
          if (m.r1 >= rowSkip) {
            combMerges.push({ r1: m.r1 - rowSkip + offsetR, c1: m.c1, r2: m.r2 - rowSkip + offsetR, c2: m.c2 });
          }
        }
        if (curHeaderSig) prevHeaderSig = curHeaderSig;
      });
      sheets.push({ name: 'Extracted Data', rows: combined.length ? combined : [{ cells: [''], isHeader: false }], merges: combMerges });
    }

    const z = new JSZip();
    z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
    z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name.replace(/[\\/*?:\[\]]/g, '_').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
    z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);

    // Styles:
    // 0=Normal+Wrap, 1=BoldHeader+Fill, 2=Decimal(#,##0.00), 3=Int(#,##0), 4=Percent(0.00%), 5=Date(yyyy-mm-dd)
    // 6=USD($#,##0.00), 7=INR(₹#,##0.00), 8=EUR(€#,##0.00), 9=GBP(£#,##0.00), 10=JPY(¥#,##0)
    z.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="6"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="166" formatCode="&quot;₹&quot;#,##0.00"/><numFmt numFmtId="167" formatCode="&quot;€&quot;#,##0.00"/><numFmt numFmtId="168" formatCode="&quot;£&quot;#,##0.00"/><numFmt numFmtId="169" formatCode="&quot;¥&quot;#,##0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="167" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="168" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="169" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/></cellXfs></styleSheet>`);

    const styleByKind = { dec: 2, int: 3, pct: 4, date: 5, usd: 6, inr: 7, eur: 8, gbp: 9, jpy: 10 };

    sheets.forEach((s, si) => {
      const colMaxLen = [];
      for (const r of s.rows) {
        (r.cells || []).forEach((val, ci) => {
          const lines = String(val || '').split('\n');
          const maxL = Math.max(8, ...lines.map((x) => x.length));
          colMaxLen[ci] = Math.min(60, Math.max(colMaxLen[ci] || 10, maxL + 3));
        });
      }
      const colsXml = colMaxLen.length
        ? `<cols>${colMaxLen.map((w, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${w}" customWidth="1" bestFit="1"/>`).join('')}</cols>`
        : '';

      const bodyParts = [];
      s.rows.forEach((r, idx) => {
        const rn = idx + 1;
        if (!r.cells || !r.cells.some((c) => c !== '')) return;
        bodyParts.push(`<row r="${rn}">`);
        r.cells.forEach((val, ci) => {
          if (val === '' || val == null) return;
          const ref = colToA1(ci) + rn;
          const cls = r.isHeader ? { kind: 'str', v: val } : classifyXlsCell(val);
          const sId = styleByKind[cls.kind];
          if (sId !== undefined) {
            bodyParts.push(`<c r="${ref}" s="${sId}"><v>${cls.v}</v></c>`);
          } else {
            const stAttr = r.isHeader ? ' s="1"' : ' s="0"';
            bodyParts.push(`<c r="${ref}"${stAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(cls.v)}</t></is></c>`);
          }
        });
        bodyParts.push('</row>');
      });
      const mList = (s.merges || []).filter((m) => m.r2 > m.r1 || m.c2 > m.c1);
      const mergeXml = mList.length
        ? `<mergeCells count="${mList.length}">${mList.map((m) => `<mergeCell ref="${colToA1(m.c1)}${m.r1 + 1}:${colToA1(m.c2)}${m.r2 + 1}"/>`).join('')}</mergeCells>`
        : '';
      z.file(`xl/worksheets/sheet${si + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${colsXml}<sheetData>${bodyParts.join('')}</sheetData>${mergeXml}</worksheet>`);
    });

    if (prog) prog(1);
    const out = await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 1 } });
    out._tableCount = totalTables;
    out._note = totalTables > 0
      ? `${totalTables} table(s) reconstructed with typed numbers, dates & currencies.`
      : 'No structured tables detected — extracted paragraphs cleanly by page.';
    return out;
  }

  /* ==================== 3. PDF TO POWERPOINT (EDITABLE PPTX) ==================== */

  async function renderComplexGraphicsBackdrops(srcBytes, pageNums, prog, signal) {
    const out = new Map();
    if (!pageNums.length || !window.PDF_STRUCT || typeof PDF_STRUCT.buildGraphicsOnlyPdfBytes !== 'function') return out;
    let gfxDoc = null;
    try {
      const gfxBytes = await PDF_STRUCT.buildGraphicsOnlyPdfBytes(srcBytes, new Set(pageNums));
      gfxDoc = await (window.pdocs ? window.pdocs(gfxBytes) : pdfjsLib.getDocument({ data: gfxBytes.slice() }).promise);
      const cv = document.createElement('canvas');
      try {
        for (let i = 0; i < pageNums.length; i++) {
          if (signal && signal.aborted) throw new Error('Operation cancelled');
          const p = pageNums[i];
          const pg = await gfxDoc.getPage(p);
          try {
            const vp = pg.getViewport({ scale: 1.8 });
            cv.width = Math.max(1, Math.ceil(vp.width));
            cv.height = Math.max(1, Math.ceil(vp.height));
            const cx = cv.getContext('2d', { alpha: false });
            cx.fillStyle = '#ffffff';
            cx.fillRect(0, 0, cv.width, cv.height);
            await pg.render({ canvasContext: cx, viewport: vp }).promise;
            const bl = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.9));
            if (bl) out.set(p, new Uint8Array(await bl.arrayBuffer()));
          } finally {
            pg.cleanup && pg.cleanup();
          }
          if (prog) prog(0.75 + 0.1 * ((i + 1) / pageNums.length));
        }
      } finally {
        cv.width = cv.height = 0;
      }
    } catch (_) { } finally {
      gfxDoc && gfxDoc.destroy && gfxDoc.destroy();
    }
    return out;
  }

  async function convertPdfToPptx(bytes, mode, prog, signal) {
    const libFn = window.lib;
    if (libFn) await libFn('pptx');
    const PptxGenJS = window.PptxGenJS;
    if (!PptxGenJS) throw new Error('PPTX generator unavailable');

    const pr = new PptxGenJS();
    const b64BySig = new Map();
    const cachedDataUri = (mime, bytesU8) => {
      const sig = fastBytesSig(bytesU8) + '_' + mime;
      const bucket = b64BySig.get(sig);
      if (bucket) {
        for (const entry of bucket) {
          if (sameU8(entry.bytes, bytesU8)) return entry.uri;
        }
      }
      const uri = `${mime};base64,${u8ToB64(bytesU8)}`;
      const rec = { bytes: bytesU8, uri };
      if (bucket) bucket.push(rec); else b64BySig.set(sig, [rec]);
      return uri;
    };

    if (mode === 'pic') {
      const doc = await (window.pdocs ? window.pdocs(bytes) : pdfjsLib.getDocument({ data: bytes.slice() }).promise);
      const slideImgs = [];
      try {
        const n = doc.numPages;
        slideImgs.length = n;
        const conc = Math.min(n, Math.max(2, Math.min(3, (navigator.hardwareConcurrency || 4))));
        let nextP = 1, doneP = 0;
        await Promise.all(Array.from({ length: conc }, async () => {
          const cv = document.createElement('canvas');
          try {
            while (nextP <= n) {
              if (signal && signal.aborted) throw new Error('Operation cancelled');
              const p = nextP++;
              const pg = await doc.getPage(p);
              try {
                const vp = pg.getViewport({ scale: 2 });
                const w = vp.width / 2, h = vp.height / 2;
                cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
                const cx = cv.getContext('2d', { alpha: false });
                cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
                await pg.render({ canvasContext: cx, viewport: vp }).promise;
                const bl = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.91));
                const by = new Uint8Array(await bl.arrayBuffer());
                slideImgs[p - 1] = { w, h, by };
              } finally {
                pg.cleanup && pg.cleanup();
              }
              doneP++;
              if (prog) prog(doneP / n);
            }
          } finally {
            cv.width = cv.height = 0;
          }
        }));
      } finally {
        doc.destroy && doc.destroy();
      }
      slideImgs.forEach(({ w, h, by }, i) => {
        if (i === 0) {
          pr.defineLayout({ name: 'PG', width: w / 72, height: h / 72 });
          pr.layout = 'PG';
        }
        pr.addSlide().addImage({ data: 'image/jpeg;base64,' + u8ToB64(by), x: 0, y: 0, w: w / 72, h: h / 72 });
      });
      return new Uint8Array(await pr.write({ outputType: 'arraybuffer', compression: false }));
    }

    const doc = await (window.pdocs ? window.pdocs(bytes) : pdfjsLib.getDocument({ data: bytes.slice() }).promise);
    let pageBundles = [];
    try {
      pageBundles = await extractAllPageBundles(
        doc,
        { needImages: true, needScanSnapshot: true },
        (frac, p, total) => { if (prog) prog(0.75 * frac, `Extracting slide ${p}/${total}…`); },
        signal
      );
    } finally {
      doc.destroy && doc.destroy();
    }

    // Identify vector-complex slides (charts, gradients, curves, XObject forms) for hybrid editable reconstruction:
    // keeps all graphics/charts 100% accurate via hidden-text backdrop WHILE overlaying editable textboxes & tables!
    const complexPages = [];
    pageBundles.forEach((b, idx) => {
      const o = b.ops || {};
      if (!b.isScanned && ((o.curveCount || 0) > 2 || (o.diagCount || 0) > 4 || (o.shadingCount || 0) > 0 || (o.formCount || 0) > 0 || (o.alphaCount || 0) > 2)) {
        complexPages.push(idx + 1);
      }
    });
    const complexBackdrops = complexPages.length ? await renderComplexGraphicsBackdrops(bytes, complexPages, prog, signal) : new Map();

    let first = true;
    const totalSlides = pageBundles.length;
    let imgDataBytes = 0;

    for (let si = 0; si < totalSlides; si++) {
      const b = pageBundles[si];
      const wIn = Math.max(2, b.pw / 72);
      const hIn = Math.max(2, b.ph / 72);
      if (first) {
        pr.defineLayout({ name: 'PG', width: wIn, height: hIn });
        pr.layout = 'PG';
        first = false;
      }
      const slide = pr.addSlide();
      const backdropBytes = complexBackdrops.get(si + 1) || (b.isScanned && b.scanSnapshot ? b.scanSnapshot.bytes : null);

      if (backdropBytes) {
        imgDataBytes += backdropBytes.length;
        slide.addImage({
          data: cachedDataUri('image/jpeg', backdropBytes),
          x: 0, y: 0, w: wIn, h: hIn
        });
      } else {
        const rects = (b.ops && b.ops.fillRects ? b.ops.fillRects : [])
          .filter((r) => r && r.color && r.w > 6 && r.h > 6 && !(r.w > b.pw * 0.94 && r.h > b.ph * 0.94 && hexNoHash(r.color) === 'FFFFFF'));
        for (const r of rects) {
          slide.addShape(pr.ShapeType.rect, {
            x: Math.max(0, r.x / 72),
            y: Math.max(0, (b.ph - r.y - r.h) / 72),
            w: Math.max(0.05, r.w / 72),
            h: Math.max(0.05, r.h / 72),
            fill: { color: hexNoHash(r.color, 'FFFFFF') },
            line: { type: 'none' }
          });
        }

        // Preserve diagonal chart trendlines & connectors natively as PPTX line shapes
        for (const dl of (b.ops && b.ops.diagLines ? b.ops.diagLines : [])) {
          const x1In = dl.x1 / 72, y1In = (b.ph - dl.y1) / 72;
          const x2In = dl.x2 / 72, y2In = (b.ph - dl.y2) / 72;
          const lx = Math.min(x1In, x2In), ly = Math.min(y1In, y2In);
          const lw = Math.max(0.02, Math.abs(x2In - x1In)), lh = Math.max(0.02, Math.abs(y2In - y1In));
          slide.addShape(pr.ShapeType.line, {
            x: lx, y: ly, w: lw, h: lh,
            flipH: x2In < x1In,
            flipV: y2In < y1In,
            line: { color: hexNoHash(dl.color, '1E293B'), width: Math.max(0.5, dl.w || 1) }
          });
        }

        for (const im of b.images) {
          const mime = im.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
          imgDataBytes += im.bytes.length;
          slide.addImage({
            data: cachedDataUri(mime, im.bytes),
            x: Math.max(0, im.x / 72),
            y: Math.max(0, im.top / 72),
            w: Math.max(0.1, im.w / 72),
            h: Math.max(0.1, im.h / 72)
          });
        }
      }

      // Native editable PPTX tables (with span support)
      const claimed = new Set();
      for (const tbl of b.tables) {
        const nc = tbl.gx.length - 1;
        const nr = tbl.gy.length - 1;
        const colW = [];
        for (let c = 0; c < nc; c++) colW.push(Math.max(0.25, (tbl.gx[c + 1] - tbl.gx[c]) / 72));
        const grid = bucketTableItems(tbl, b.items, claimed);
        const spanMeta = computeTableCellSpans(tbl, grid);
        const rowsData = [];
        for (let r = 0; r < nr; r++) {
          const yTop = tbl.gy[r], yBot = tbl.gy[r + 1];
          const row = [];
          for (let c = 0; c < nc; c++) {
            const m = spanMeta[r][c];
            if (m.skip) continue;
            const xL = tbl.gx[c], xR = tbl.gx[c + m.colSpan];
            const cellIts = grid[r][c];
            const txt = groupItemsIntoLines(cellIts).map((ln) => joinLineToRuns(ln.its).map((z) => z.text).join('')).join('\n');
            const firstIt = cellIts[0];
            const fillHex = !backdropBytes ? bgFillAtPoint(b.ops, (xL + xR) * 0.5, (yTop + yBot) * 0.5) : null;
            const cellOpts = {
              fontSize: Math.max(6, Math.min(24, firstIt ? firstIt.sz : 9)),
              fontFace: firstIt ? firstIt.fontFamily : 'Arial',
              bold: !!(firstIt && firstIt.bold),
              italic: !!(firstIt && firstIt.italic),
              underline: !!(firstIt && firstIt.underline),
              color: hexNoHash(firstIt ? firstIt.color : '#000000'),
              border: backdropBytes ? { type: 'none' } : { pt: 0.5, color: hexNoHash(tbl.borderColor, '94A3B8') },
              valign: 'top',
              margin: [2, 3, 2, 3]
            };
            if (fillHex) cellOpts.fill = { color: hexNoHash(fillHex) };
            if (m.colSpan > 1) cellOpts.colspan = m.colSpan;
            if (m.rowSpan > 1) cellOpts.rowspan = m.rowSpan;
            row.push({ text: cleanXmlText(txt), options: cellOpts });
          }
          if (row.length) rowsData.push(row);
        }
        if (rowsData.length) {
          slide.addTable(rowsData, {
            x: Math.max(0, tbl.x0 / 72),
            y: Math.max(0, (b.ph - tbl.yMax) / 72),
            w: Math.max(0.5, (tbl.x1 - tbl.x0) / 72),
            colW
          });
        }
      }

      // Editable textboxes respecting 2-column splits cleanly
      const free = claimed.size ? b.items.filter((it) => !claimed.has(it)) : b.items;
      const emitSlideTextBlocks = (linesSubset, colMinX, colMaxX) => {
        const segBlocks = partitionVisualBlocksWithColumns(linesSubset, colMinX, colMaxX);
        for (const sb of segBlocks) {
          if (sb.kind === 'colgroup') {
            for (let c = 0; c < sb.cols.length; c++) {
              const colB = sb.cols[c];
              const colParagraphs = [];
              let minY = Infinity, maxY = -Infinity, maxSz = 10;
              for (const gLine of sb.lines) {
                const matchSegs = gLine.segs.filter((sg) => sg[0].x >= colB.x0 - 10 && sg[0].x <= colB.x1 + 10);
                const mergedIts = matchSegs.flat();
                if (!mergedIts.length) continue;
                minY = Math.min(minY, gLine.y);
                maxY = Math.max(maxY, gLine.y + gLine.maxSz);
                maxSz = Math.max(maxSz, gLine.maxSz);
                colParagraphs.push(joinLineToRuns(mergedIts));
              }
              if (!colParagraphs.length) continue;
              const richRuns = [];
              colParagraphs.forEach((pRuns, pi) => {
                pRuns.forEach((r, ri) => {
                  richRuns.push({
                    text: cleanXmlText(r.text),
                    options: {
                      fontSize: Math.max(5, r.fontSize),
                      fontFace: r.fontFamily,
                      bold: r.bold,
                      italic: r.italic,
                      underline: r.underline,
                      color: hexNoHash(r.color, '000000'),
                      breakLine: ri === pRuns.length - 1 && pi < colParagraphs.length - 1
                    }
                  });
                });
              });
              slide.addText(richRuns, {
                x: Math.max(0, colB.x0 / 72),
                y: Math.max(0, (b.ph - maxY - 2) / 72),
                w: Math.min(wIn - Math.max(0, colB.x0 / 72), Math.max(0.4, (colB.x1 - colB.x0 + 14) / 72)),
                h: Math.max(0.22, (maxY - minY + maxSz * 0.45) / 72),
                margin: 0, valign: 'top', wrap: true
              });
            }
          } else {
            const first = sb.lines[0], last = sb.lines[sb.lines.length - 1];
            const minX = Math.min(...sb.lines.map((l) => l.segs[0][0].x));
            const maxX = Math.max(...sb.lines.map((l) => { const sg = l.segs[0]; return sg[sg.length - 1].x + sg[sg.length - 1].w; }));
            const midBox = (minX + maxX) * 0.5, colMid = (colMinX + colMaxX) * 0.5;
            let alignOpt = 'left';
            if (sb.lines.length === 1 && Math.abs(midBox - colMid) < (colMaxX - colMinX) * 0.08 && minX > colMinX + 24 && colMaxX - maxX > 24) alignOpt = 'center';
            else if (sb.lines.length === 1 && maxX > colMaxX - 20 && minX > colMid) alignOpt = 'right';
            const richRuns = [];
            sb.lines.forEach((ln, li) => {
              const pRuns = joinLineToRuns(ln.segs[0]);
              pRuns.forEach((r, ri) => {
                richRuns.push({
                  text: cleanXmlText(r.text),
                  options: {
                    fontSize: Math.max(5, r.fontSize),
                    fontFace: r.fontFamily,
                    bold: r.bold,
                    italic: r.italic,
                    underline: r.underline,
                    color: hexNoHash(r.color, '000000'),
                    breakLine: ri === pRuns.length - 1 && li < sb.lines.length - 1
                  }
                });
              });
            });
            if (richRuns.length) {
              const boxTop = (b.ph - (first.y + first.maxSz * 1.05)) / 72;
              const boxH = Math.max(0.22, ((first.y - last.y) + first.maxSz * 1.35) / 72);
              slide.addText(richRuns, {
                x: Math.max(0, minX / 72),
                y: Math.max(0, boxTop),
                w: Math.min(wIn - Math.max(0, minX / 72), Math.max(0.4, (maxX - minX + 18) / 72)),
                h: boxH, align: alignOpt, margin: 0, valign: 'top', wrap: true
              });
            }
          }
        }
      };

      const vCol = splitVerticalTwoColumns(free, 0, b.pw);
      if (vCol) {
        if (vCol.above.length) emitSlideTextBlocks(groupItemsIntoLines(vCol.above), 0, b.pw);
        if (vCol.left.length) emitSlideTextBlocks(groupItemsIntoLines(vCol.left), 0, vCol.mid);
        if (vCol.right.length) emitSlideTextBlocks(groupItemsIntoLines(vCol.right), vCol.mid, b.pw);
        if (vCol.below.length) emitSlideTextBlocks(groupItemsIntoLines(vCol.below), 0, b.pw);
      } else {
        emitSlideTextBlocks(groupItemsIntoLines(free), 0, b.pw);
      }
      if (prog) prog(0.85 + 0.12 * ((si + 1) / totalSlides), `Building PowerPoint slide ${si + 1}/${totalSlides}…`);
    }
    if (prog) prog(1);
    return new Uint8Array(await pr.write({ outputType: 'arraybuffer', compression: imgDataBytes < 150000 }));
  }

  window.PDF_CONVERTERS = {
    convertPdfToDocx,
    convertPdfToXlsx,
    convertPdfToPptx,
    detectVectorTables
  };
})();
