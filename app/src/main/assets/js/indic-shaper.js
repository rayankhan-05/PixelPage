/**
 * PixelPage HarfBuzz WASM Indic & Complex Script Vector PDF Shaper (`window.INDIC_SHAPER`).
 * Loads HarfBuzz WASM once, caches hb.Font + Noto Indic TTF bytes across pages/runs,
 * shapes every run to exact glyph IDs & offsets, subsets via pdf-lib Identity-H CIDFont,
 * and writes valid ToUnicode + /ActualText for crisp copyable vector PDFs.
 */
(function () {
  'use strict';

  const SCRIPT_FONT_FILE = {
    deva: 'indic/NotoSansDevanagari-Regular.ttf',
    knda: 'indic/NotoSansKannada-Regular.ttf',
    telu: 'indic/NotoSansTelugu-Regular.ttf',
    taml: 'indic/NotoSansTamil-Regular.ttf',
    mlym: 'indic/NotoSansMalayalam-Regular.ttf',
    beng: 'indic/NotoSansBengali-Regular.ttf',
    gujr: 'indic/NotoSansGujarati-Regular.ttf',
    guru: 'indic/NotoSansGurmukhi-Regular.ttf',
    latn: 'NotoSans_400Regular.ttf'
  };

  let hbModPromise = null;
  const fontBytesCache = new Map();
  const hbFontCache = new Map(); // scriptKey -> { blob, face, font, upem, bytes }
  const shapeSegCache = new Map(); // text -> shaped runs (LRU capped at 600 entries)

  function scriptForCodePoint(cp) {
    if (cp >= 0x0900 && cp <= 0x097F || cp >= 0xA8E0 && cp <= 0xA8FF) return 'deva';
    if (cp >= 0x0980 && cp <= 0x09FF) return 'beng';
    if (cp >= 0x0A00 && cp <= 0x0A7F) return 'guru';
    if (cp >= 0x0A80 && cp <= 0x0AFF) return 'gujr';
    if (cp >= 0x0B80 && cp <= 0x0BFF) return 'taml';
    if (cp >= 0x0C00 && cp <= 0x0C7F) return 'telu';
    if (cp >= 0x0C80 && cp <= 0x0CFF) return 'knda';
    if (cp >= 0x0D00 && cp <= 0x0D7F) return 'mlym';
    return 'latn';
  }

  function hasIndicScript(text) {
    return /[\u0900-\u0D7F]/.test(text || '');
  }

  function isRtlScript(text) {
    return /[\u0590-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text || '');
  }

  async function ensureHarfBuzz() {
    if (hbModPromise) return hbModPromise;
    hbModPromise = (async () => {
      const mod = await import('../libs/harfbuzz/hbjs.mjs');
      return mod;
    })();
    return hbModPromise;
  }

  async function loadScriptFontBytes(scriptKey) {
    const key = SCRIPT_FONT_FILE[scriptKey] ? scriptKey : 'latn';
    if (fontBytesCache.has(key)) return fontBytesCache.get(key);
    const p = (async () => {
      const url = 'fonts/' + SCRIPT_FONT_FILE[key];
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('Font load failed: ' + url);
      return new Uint8Array(await resp.arrayBuffer());
    })();
    fontBytesCache.set(key, p);
    return p;
  }

  async function getHbFont(scriptKey) {
    const key = SCRIPT_FONT_FILE[scriptKey] ? scriptKey : 'latn';
    if (hbFontCache.has(key)) return hbFontCache.get(key);
    const hb = await ensureHarfBuzz();
    const bytes = await loadScriptFontBytes(key);
    const blob = new hb.Blob(bytes);
    const face = new hb.Face(blob, 0);
    const font = new hb.Font(face);
    const entry = { hb, blob, face, font, upem: face.upem || 1000, bytes };
    hbFontCache.set(key, entry);
    return entry;
  }

  /**
   * Splits normalized text into contiguous script runs so spaces/punctuation keep natural attachment
   * where supported or cleanly route to NotoSans Latin when missing in an Indic subset font.
   */
  function splitRuns(text) {
    const s = String(text || '').normalize('NFC');
    if (!s) return [];
    const runs = [];
    let curScript = null;
    let curStr = '';
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      let sc = scriptForCodePoint(cp);
      // Spaces keep the current Indic script run if already inside one; punctuation defaults cleanly to checkable script/latn
      if (ch === ' ' && curScript && curScript !== 'latn') sc = curScript;
      if (sc !== curScript) {
        if (curStr) runs.push({ script: curScript, text: curStr });
        curScript = sc;
        curStr = ch;
      } else {
        curStr += ch;
      }
    }
    if (curStr) runs.push({ script: curScript, text: curStr });
    return runs;
  }

  async function shapeSegment(text, scriptHint) {
    const s = String(text || '').normalize('NFC');
    if (!s) return [];
    const ck = (scriptHint || '') + '|' + s;
    if (shapeSegCache.has(ck)) return shapeSegCache.get(ck);
    const rawRuns = splitRuns(s);
    const out = [];
    for (const rr of rawRuns) {
      const targetScript = rr.script === 'latn' && scriptHint && SCRIPT_FONT_FILE[scriptHint] && /^[\s.,:;!?()\-\d]+$/.test(rr.text)
        ? rr.script
        : rr.script;
      const hf = await getHbFont(targetScript);
      const buf = new hf.hb.Buffer();
      buf.addText(rr.text);
      buf.guessSegmentProperties();
      hf.hb.shape(hf.font, buf);
      const infos = buf.getGlyphInfos();
      const pos = buf.getGlyphPositions();
      if (buf.free) buf.free();

      // If Indic font lacks a glyph (gid === 0, e.g. '·' or symbol), split & fallback that glyph cleanly to Latin
      let hasMissing = false;
      for (let i = 0; i < infos.length; i++) {
        if (infos[i].codepoint === 0) { hasMissing = true; break; }
      }
      if (!hasMissing || targetScript === 'latn') {
        out.push({ script: targetScript, text: rr.text, infos, pos, upem: hf.upem });
      } else {
        // Fallback per-char checking so zero boxes appear
        const latHf = await getHbFont('latn');
        let sub = '';
        let subScript = targetScript;
        const flushSub = () => {
          if (!sub) return;
          const useHf = subScript === 'latn' ? latHf : hf;
          const b2 = new useHf.hb.Buffer();
          b2.addText(sub);
          b2.guessSegmentProperties();
          useHf.hb.shape(useHf.font, b2);
          out.push({
            script: subScript,
            text: sub,
            infos: b2.getGlyphInfos(),
            pos: b2.getGlyphPositions(),
            upem: useHf.upem
          });
          if (b2.free) b2.free();
          sub = '';
        };
        for (const ch of rr.text) {
          const bTest = new hf.hb.Buffer();
          bTest.addText(ch);
          bTest.guessSegmentProperties();
          hf.hb.shape(hf.font, bTest);
          const g0 = bTest.getGlyphInfos()[0];
          const ok = !!(g0 && g0.codepoint !== 0);
          if (bTest.free) bTest.free();
          const need = ok ? targetScript : 'latn';
          if (need !== subScript && sub) flushSub();
          subScript = need;
          sub += ch;
        }
        flushSub();
      }
    }
    if (s.length <= 160) {
      if (shapeSegCache.size > 600) shapeSegCache.clear();
      shapeSegCache.set(ck, out);
    }
    return out;
  }

  async function measureTextWidth(text, sizePt) {
    const runs = await shapeSegment(text);
    let total = 0;
    for (const r of runs) {
      const k = sizePt / r.upem;
      for (let i = 0; i < r.pos.length; i++) {
        total += r.pos[i].xAdvance * k;
      }
    }
    return total;
  }

  function toUtf16BeHex(str) {
    let hex = '';
    for (let i = 0; i < str.length; i++) {
      hex += str.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
    }
    return hex || '0020';
  }

  function toUtf16BeBomHex(str) {
    return 'FEFF' + toUtf16BeHex(str);
  }

  function buildCustomToUnicodeCmap(pairs) {
    const lines = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /Adobe-Identity-UCS def',
      '/CMapType 2 def',
      '1 begincodespacerange',
      '<0000> <FFFF>',
      'endcodespacerange'
    ];
    for (let off = 0; off < pairs.length; off += 100) {
      const chunk = pairs.slice(off, off + 100);
      lines.push(`${chunk.length} beginbfchar`);
      for (const [sid, ustr] of chunk) {
        lines.push(`<${sid.toString(16).toUpperCase().padStart(4, '0')}> <${toUtf16BeHex(ustr)}>`);
      }
      lines.push('endbfchar');
    }
    lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
    return lines.join('\n');
  }

  async function getOrEmbedDocFont(pdfDoc, fontStateMap, scriptKey) {
    const key = SCRIPT_FONT_FILE[scriptKey] ? scriptKey : 'latn';
    let st = fontStateMap.get(key);
    if (st) return st;
    const hf = await getHbFont(key);
    const pdfFont = await pdfDoc.embedFont(hf.bytes, { subset: true });
    const emb = pdfFont.embedder;
    const toUni = new Map();
    emb.embedUnicodeCmap = function (ctx) {
      const pairs = [...toUni.entries()].sort((a, b) => a[0] - b[0]);
      const cmap = buildCustomToUnicodeCmap(pairs);
      return ctx.register(ctx.flateStream(cmap));
    };
    st = { key, pdfFont, emb, toUni, upem: hf.upem, pageFontKeys: new WeakMap() };
    fontStateMap.set(key, st);
    return st;
  }

  function pageFontKey(page, st) {
    let fk = st.pageFontKeys.get(page);
    if (!fk) {
      fk = page.node.newFontDictionary(st.pdfFont.name, st.pdfFont.ref);
      st.pageFontKeys.set(page, fk);
    }
    return fk;
  }

  async function drawShapedLine(pdfDoc, page, fontStateMap, lineText, opts) {
    const cleanText = String(lineText || '').normalize('NFC');
    if (!cleanText.trim()) return 0;
    const size = opts.size || 12;
    const x0 = opts.x || 0;
    const y0 = opts.y || 0;
    const r = opts.rgb ? opts.rgb.red : 0;
    const g = opts.rgb ? opts.rgb.green : 0;
    const b = opts.rgb ? opts.rgb.blue : 0;
    const angleDeg = opts.angleDeg || 0;

    const runs = await shapeSegment(cleanText);
    const ops = [PDFLib.pushGraphicsState()];
    if (Math.abs(angleDeg) > 4) {
      const th = angleDeg * Math.PI / 180;
      const c = Math.cos(th), s = Math.sin(th);
      ops.push(PDFLib.PDFOperator.of(`${c.toFixed(5)} ${s.toFixed(5)} ${(-s).toFixed(5)} ${c.toFixed(5)} ${x0.toFixed(3)} ${y0.toFixed(3)} cm`));
    }
    ops.push(PDFLib.PDFOperator.of(`/Span << /ActualText <${toUtf16BeBomHex(cleanText)}> >> BDC`));
    ops.push(PDFLib.setFillingRgbColor(r, g, b));
    ops.push(PDFLib.beginText());

    let penX = Math.abs(angleDeg) > 4 ? 0 : x0;
    let penY = Math.abs(angleDeg) > 4 ? 0 : y0;
    let totalW = 0;

    for (const run of runs) {
      const st = await getOrEmbedDocFont(pdfDoc, fontStateMap, run.script);
      const fk = pageFontKey(page, st);
      const k = size / st.upem;

      const uniqCl = [...new Set(run.infos.map(gi => gi.cluster))].sort((a, b) => a - b);
      const clText = new Map();
      for (let i = 0; i < uniqCl.length; i++) {
        clText.set(uniqCl[i], run.text.slice(uniqCl[i], i + 1 < uniqCl.length ? uniqCl[i + 1] : run.text.length));
      }
      const seenCl = new Set();

      ops.push(PDFLib.setFontAndSize(fk, size));
      for (let i = 0; i < run.infos.length; i++) {
        const gid = run.infos[i].codepoint;
        const gObj = st.emb.font.getGlyph(gid);
        const sid = st.emb.subset.includeGlyph(gObj);
        st.emb.glyphs[sid - 1] = gObj;
        st.emb.glyphIdMap.set(gObj.id, sid);
        if (!seenCl.has(run.infos[i].cluster) && !st.toUni.has(sid)) {
          seenCl.add(run.infos[i].cluster);
          st.toUni.set(sid, clText.get(run.infos[i].cluster) || ' ');
        }
        const gx = penX + run.pos[i].xOffset * k;
        const gy = penY + run.pos[i].yOffset * k;
        ops.push(PDFLib.setTextMatrix(1, 0, 0, 1, gx, gy));
        ops.push(PDFLib.showText(PDFLib.PDFHexString.of(sid.toString(16).toUpperCase().padStart(4, '0'))));
        const advX = run.pos[i].xAdvance * k;
        penX += advX;
        penY += run.pos[i].yAdvance * k;
        totalW += advX;
      }
      st.emb.glyphCache.invalidate();
    }

    ops.push(PDFLib.endText(), PDFLib.PDFOperator.of('EMC'), PDFLib.popGraphicsState());
    page.pushOperators(...ops);
    return totalW;
  }

  async function prewarmIndic(scriptList) {
    try {
      await ensureHarfBuzz();
      await Promise.all((scriptList || ['knda', 'deva', 'telu', 'taml', 'mlym', 'latn']).map(s => getHbFont(s)));
    } catch {}
  }

  window.INDIC_SHAPER = {
    hasIndicScript,
    isRtlScript,
    shapeSegment,
    measureTextWidth,
    drawShapedLine,
    prewarmIndic,
    SCRIPT_FONT_FILE
  };
})();
