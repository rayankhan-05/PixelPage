/**
 * High-Fidelity Unicode Vector PDF Export Engine.
 *
 * Exports the paginated Word-style DocModel into a valid, selectable PDF using
 * pdf-lib + @pdf-lib/fontkit and our bundled open-source metric-compatible TTFs
 * (Arimo/Tinos/Cousine/Carlito/Caladea/Gelasio/NotoSans), matching the live preview.
 */
(function () {
  'use strict';

  const FONT_FILES = {
    'Arial': {
      r: 'fonts/Arimo_400Regular.ttf',
      b: 'fonts/Arimo_700Bold.ttf',
      i: 'fonts/Arimo_400Regular_Italic.ttf',
      bi: 'fonts/Arimo_700Bold_Italic.ttf'
    },
    'Times New Roman': {
      r: 'fonts/Tinos_400Regular.ttf',
      b: 'fonts/Tinos_700Bold.ttf',
      i: 'fonts/Tinos_400Regular_Italic.ttf',
      bi: 'fonts/Tinos_700Bold_Italic.ttf'
    },
    'Courier New': {
      r: 'fonts/Cousine_400Regular.ttf',
      b: 'fonts/Cousine_700Bold.ttf',
      i: 'fonts/Cousine_400Regular_Italic.ttf',
      bi: 'fonts/Cousine_700Bold_Italic.ttf'
    },
    'Calibri': {
      r: 'fonts/Carlito_400Regular.ttf',
      b: 'fonts/Carlito_700Bold.ttf',
      i: 'fonts/Carlito_400Regular_Italic.ttf',
      bi: 'fonts/Carlito_700Bold_Italic.ttf'
    },
    'Cambria': {
      r: 'fonts/Caladea_400Regular.ttf',
      b: 'fonts/Caladea_700Bold.ttf',
      i: 'fonts/Caladea_400Regular_Italic.ttf',
      bi: 'fonts/Caladea_700Bold_Italic.ttf'
    },
    'Georgia': {
      r: 'fonts/Gelasio_400Regular.ttf',
      b: 'fonts/Gelasio_700Bold.ttf',
      i: 'fonts/Gelasio_400Regular_Italic.ttf',
      bi: 'fonts/Gelasio_700Bold_Italic.ttf'
    },
    'Noto Sans': {
      r: 'fonts/NotoSans_400Regular.ttf',
      b: 'fonts/NotoSans_700Bold.ttf',
      i: 'fonts/NotoSans_400Regular_Italic.ttf',
      bi: 'fonts/NotoSans_700Bold_Italic.ttf'
    }
  };

  const fontBytesCache = new Map();

  async function loadFontBytes(family, bold, italic) {
    const fam = FONT_FILES[family] ? family : 'Arial';
    const key = (bold ? 'b' : '') + (italic ? 'i' : '') || 'r';
    const url = FONT_FILES[fam][key];
    if (fontBytesCache.has(url)) return fontBytesCache.get(url);
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('Could not load font ' + url);
    const buf = new Uint8Array(await resp.arrayBuffer());
    fontBytesCache.set(url, buf);
    return buf;
  }

  function hexToRgb(hex) {
    const raw = String(hex || '#000000').trim();
    const rgbM = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(raw);
    if (rgbM) {
      return PDFLib.rgb(
        Math.min(1, Math.max(0, +rgbM[1] / 255)),
        Math.min(1, Math.max(0, +rgbM[2] / 255)),
        Math.min(1, Math.max(0, +rgbM[3] / 255))
      );
    }
    const h = raw.replace('#', '');
    const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h.padEnd(6, '0');
    const r = parseInt(full.slice(0, 2), 16) / 255 || 0;
    const g = parseInt(full.slice(2, 4), 16) / 255 || 0;
    const b = parseInt(full.slice(4, 6), 16) / 255 || 0;
    return PDFLib.rgb(Math.min(1, Math.max(0, r)), Math.min(1, Math.max(0, g)), Math.min(1, Math.max(0, b)));
  }

  function sanitizeTextForFont(font, fallbackFont, text) {
    const out = [];
    let curFont = font, curBuf = '';
    const canDraw = (f, ch) => {
      try {
        f.encodeText(ch);
        return true;
      } catch {
        return false;
      }
    };
    const flush = () => {
      if (curBuf) out.push({ font: curFont, text: curBuf });
      curBuf = '';
    };
    for (const ch of String(text || '')) {
      if (ch === '\r' || ch === '\n' || ch === '\u200b' || ch === '\ufeff') continue;
      if (canDraw(font, ch)) {
        if (curFont !== font) { flush(); curFont = font; }
        curBuf += ch;
      } else if (fallbackFont && canDraw(fallbackFont, ch)) {
        if (curFont !== fallbackFont) { flush(); curFont = fallbackFont; }
        curBuf += ch;
      } else {
        // Skip unsupported surrogate/emoji safely instead of throwing
      }
    }
    flush();
    return out;
  }

  function drawStyledText(page, text, x, yBaseline, size, primaryFont, fallbackFont, colorHex, letterSpacing, opts) {
    const o = opts || {};
    const parts = sanitizeTextForFont(primaryFont, fallbackFont, text);
    const color = hexToRgb(colorHex);
    const rotDeg = o.angleDeg ? -Number(o.angleDeg) : 0;
    const rad = rotDeg ? (rotDeg * Math.PI) / 180 : 0;
    const cosA = rotDeg ? Math.cos(rad) : 1;
    const sinA = rotDeg ? Math.sin(rad) : 0;
    const opacity = (o.opacity != null && o.opacity < 0.99) ? o.opacity : undefined;
    const hs = (o.horizontalScale && Math.abs(o.horizontalScale - 1) > 0.04) ? Math.max(0.5, Math.min(1.6, o.horizontalScale)) : 1;
    const rotOpt = rotDeg ? PDFLib.degrees(rotDeg) : undefined;
    let appliedTz = false;
    if (hs !== 1 && PDFLib.PDFOperator && PDFLib.PDFNumber) {
      try {
        page.pushOperators(PDFLib.PDFOperator.of('Tz', [PDFLib.PDFNumber.of(Math.round(hs * 100))]));
        appliedTz = true;
      } catch { }
    }
    let dist = 0;
    const ls = Number(letterSpacing) || 0;
    for (const part of parts) {
      if (Math.abs(ls) > 0.05) {
        for (const ch of part.text) {
          const drawOpts = { x: x + dist * cosA, y: yBaseline + dist * sinA, size, font: part.font, color };
          if (rotOpt) drawOpts.rotate = rotOpt;
          if (opacity !== undefined) drawOpts.opacity = opacity;
          page.drawText(ch, drawOpts);
          dist += part.font.widthOfTextAtSize(ch, size) * hs + ls;
        }
      } else {
        const drawOpts = { x: x + dist * cosA, y: yBaseline + dist * sinA, size, font: part.font, color };
        if (rotOpt) drawOpts.rotate = rotOpt;
        if (opacity !== undefined) drawOpts.opacity = opacity;
        page.drawText(part.text, drawOpts);
        dist += part.font.widthOfTextAtSize(part.text, size) * hs;
      }
    }
    if (appliedTz && PDFLib.PDFOperator && PDFLib.PDFNumber) {
      try { page.pushOperators(PDFLib.PDFOperator.of('Tz', [PDFLib.PDFNumber.of(100)])); } catch { }
    }
    return dist;
  }

  function measureStyledWidth(text, size, primaryFont, fallbackFont, letterSpacing) {
    const parts = sanitizeTextForFont(primaryFont, fallbackFont, text);
    let w = 0;
    const ls = Number(letterSpacing) || 0;
    for (const part of parts) {
      w += part.font.widthOfTextAtSize(part.text, size);
      if (Math.abs(ls) > 0.05) w += ls * Math.max(0, [...part.text].length - 1);
    }
    return w;
  }

  async function exportWordDocToPdf(docModel, paginatedPages, extraAnnotations, exportCtrl) {
    const pdfDoc = await PDFLib.PDFDocument.create();
    if (window.fontkit) {
      pdfDoc.registerFontkit(window.fontkit);
    }

    const embeddedFonts = new Map();
    const getFont = async (family, bold, italic) => {
      const fam = FONT_FILES[family] ? family : 'Arial';
      const key = fam + '|' + (bold ? 1 : 0) + '|' + (italic ? 1 : 0);
      if (embeddedFonts.has(key)) return embeddedFonts.get(key);
      let f;
      if (window.fontkit) {
        const bytes = await loadFontBytes(fam, bold, italic);
        try {
          f = await pdfDoc.embedFont(bytes, { subset: true });
        } catch {
          f = await pdfDoc.embedFont(bytes, { subset: false });
        }
      } else {
        const std = fam === 'Times New Roman' || fam === 'Georgia' || fam === 'Cambria' ? 'TimesRoman' : fam === 'Courier New' ? 'Courier' : 'Helvetica';
        const name = std + (bold ? 'Bold' : '') + (italic ? (std === 'TimesRoman' ? 'Italic' : 'Oblique') : '');
        f = await pdfDoc.embedFont(PDFLib.StandardFonts[name]);
      }
      embeddedFonts.set(key, f);
      return f;
    };

    const fallbackNotoR = await getFont('Noto Sans', false, false);
    const fallbackNotoB = await getFont('Noto Sans', true, false);
    const imageCache = new Map();

    const getImage = async (imgBlock) => {
      const k = (imgBlock.bytes ? ('b:' + imgBlock.id + ':' + imgBlock.bytes.byteLength) : null) || imgBlock.objectUrl || imgBlock.dataUrl || imgBlock.id;
      if (imageCache.has(k)) return imageCache.get(k);
      let im = null;
      if (imgBlock.bytes) {
        try {
          if (imgBlock.mime === 'image/jpeg' || imgBlock.mime === 'image/jpg') im = await pdfDoc.embedJpg(imgBlock.bytes);
          else im = await pdfDoc.embedPng(imgBlock.bytes);
        } catch {}
      }
      const srcUrl = imgBlock.objectUrl || imgBlock.dataUrl;
      if (!im && srcUrl) {
        const resp = await fetch(srcUrl);
        const buf = new Uint8Array(await resp.arrayBuffer());
        im = (imgBlock.mime === 'image/jpeg' || /^data:image\/jpe?g/i.test(srcUrl)) ? await pdfDoc.embedJpg(buf) : await pdfDoc.embedPng(buf);
      }
      if (im) imageCache.set(k, im);
      return im;
    };

    const ps = docModel.pageSetup;
    const defaultPageW = ps.width;
    const defaultPageH = ps.height;
    const margins = ps.margins;
    const totalPages = paginatedPages.length;

    let srcGfxDoc = null;
    let srcOrigDoc = null;
    let selectiveStripOk = false;
    const exportReport = { reusedFonts: [], substitutedFonts: [], selectivePages: [], fullStripPages: [], complexBgCount: 0 };
    const isPresBlockEdited = (pb) => !!(pb && (
      (pb.overlays || []).some((o) => o && (o._dirty || Math.abs(o._dy || 0) > 0.4)) ||
      (pb.images || []).some((im) => im && (im.dirty || im.deleted))
    ));
    const hasPreservedPages = paginatedPages.some((pl) => pl.fragments && pl.fragments.some((f) => f.kind === 'preserved-page'));
    if (hasPreservedPages) {
      if (docModel.sourceBytes) {
        srcOrigDoc = await PDFLib.PDFDocument.load(docModel.sourceBytes, { ignoreEncryption: true });
      }
      const dirtyNativePages = new Set();
      const dirtyBoxesByPage = new Map();
      for (const pl of paginatedPages) {
        const pgH = pl.pageHeight || defaultPageH;
        for (const f of (pl.fragments || [])) {
          if (f.kind === 'preserved-page' && f.block && !f.block.isOcrPreserved && !f.block._altSourceBytes && isPresBlockEdited(f.block)) {
            dirtyNativePages.add(f.sourcePage);
            const boxes = [];
            for (const o of (f.block.overlays || [])) {
              if (!o || o.isOcr || (!o._dirty && Math.abs(o._dy || 0) <= 0.4)) continue;
              const r0 = (o.runs && o.runs[0]) || {};
              const sz = r0.fontSize || 11;
              const ox = o.origX != null ? o.origX : (o.x || 0);
              const ow = o.origBoxWidth != null ? o.origBoxWidth : (o.boxWidth || 40);
              const yBase = o.baselineY != null ? o.baselineY : (pgH - (o._origBaseTop != null ? o._origBaseTop : (o.yTop || 0)) - sz * (o.ascent || 0.88));
              boxes.push({
                x0: ox,
                x1: ox + ow,
                y0: yBase - sz * 0.45,
                y1: yBase + sz * 1.05,
                origColor: r0.color || null
              });
            }
            dirtyBoxesByPage.set(f.sourcePage, boxes);
            exportReport.selectivePages.push(f.sourcePage);
          }
        }
      }
      if (dirtyNativePages.size > 0) {
        let gfxBytes = null;
        if (docModel.sourceBytes && window.PDF_STRUCT && window.PDF_STRUCT.buildGraphicsOnlyPdfBytes) {
          gfxBytes = await window.PDF_STRUCT.buildGraphicsOnlyPdfBytes(docModel.sourceBytes, dirtyNativePages, {
            stripText: true,
            dirtyBoxesByPage
          });
          if (gfxBytes) selectiveStripOk = true;
        }
        if (!gfxBytes) {
          gfxBytes = docModel._graphicsPdfBytes || null;
          selectiveStripOk = false;
        }
        if (gfxBytes) {
          srcGfxDoc = await PDFLib.PDFDocument.load(gfxBytes, { ignoreEncryption: true });
        }
      }
    }

    // Cache & inspect original PDF embedded fonts on srcOrigDoc so edited text reuses original fonts when complete & legally embeddable
    const origFontPool = new Map();
    const collectSrcFonts = async (pageNum) => {
      if (!srcOrigDoc || !pageNum || origFontPool.has(pageNum)) return origFontPool.get(pageNum) || [];
      const list = [];
      origFontPool.set(pageNum, list);
      if (pageNum < 1 || pageNum > srcOrigDoc.getPageCount()) return list;
      const pg = srcOrigDoc.getPage(pageNum - 1);
      const seenFontDicts = new Set();
      const visitRes = (res) => {
        if (!res || !(res instanceof PDFLib.PDFDict)) return;
        const fd = res.lookupMaybe(PDFLib.PDFName.of('Font'), PDFLib.PDFDict);
        if (fd) {
          for (const [kName, refVal] of fd.entries()) {
            const fDict = srcOrigDoc.context.lookup(refVal, PDFLib.PDFDict);
            if (!fDict || seenFontDicts.has(fDict)) continue;
            seenFontDicts.add(fDict);
            const rawBase = fDict.get(PDFLib.PDFName.of('BaseFont'))?.toString()?.replace(/^\//, '') || '';
            const cleanBase = rawBase.replace(/^[A-Z]{6}\+/, '');
            const subtype = fDict.get(PDFLib.PDFName.of('Subtype'))?.toString()?.replace(/^\//, '') || '';
            let desc = fDict.lookupMaybe(PDFLib.PDFName.of('FontDescriptor'), PDFLib.PDFDict);
            if (!desc && fDict.get(PDFLib.PDFName.of('DescendantFonts'))) {
              try {
                const arr = srcOrigDoc.context.lookup(fDict.get(PDFLib.PDFName.of('DescendantFonts')), PDFLib.PDFArray);
                const cid = arr && arr.size() > 0 ? srcOrigDoc.context.lookup(arr.get(0), PDFLib.PDFDict) : null;
                desc = cid?.lookupMaybe(PDFLib.PDFName.of('FontDescriptor'), PDFLib.PDFDict) || null;
              } catch { }
            }
            const ffRef = desc ? (desc.get(PDFLib.PDFName.of('FontFile2')) || desc.get(PDFLib.PDFName.of('FontFile3'))) : null;
            list.push({
              resKey: kName.decodeText ? kName.decodeText() : String(kName).replace(/^\//, ''),
              rawBase,
              cleanBase,
              subtype,
              ffRef,
              cachedFk: undefined,
              cachedPdfFont: undefined,
              triedEmbed: false
            });
          }
        }
        const xo = res.lookupMaybe(PDFLib.PDFName.of('XObject'), PDFLib.PDFDict);
        if (xo) {
          for (const [, xv] of xo.entries()) {
            try {
              const xObj = srcOrigDoc.context.lookup(xv);
              if (xObj && xObj.dict && xObj.dict.get(PDFLib.PDFName.of('Subtype')) === PDFLib.PDFName.of('Form')) {
                const subRes = xObj.dict.lookupMaybe(PDFLib.PDFName.of('Resources'), PDFLib.PDFDict);
                if (subRes) visitRes(subRes);
              }
            } catch { }
          }
        }
      };
      try { visitRes(pg.node.Resources()); } catch { }
      return list;
    };

    const canFontDrawAll = (pdfFont, fkFont, txt) => {
      if (!pdfFont || !txt) return false;
      for (const ch of String(txt)) {
        if (ch === '\r' || ch === '\n' || ch === '\u200b' || ch === '\ufeff') continue;
        try { pdfFont.encodeText(ch); } catch { return false; }
        if (fkFont) {
          try {
            const cp = ch.codePointAt(0);
            const g = fkFont.glyphForCodePoint(cp);
            if (!g || !g.id) return false;
          } catch { return false; }
        }
      }
      return true;
    };

    const resolveFontForRun = async (r, pageNum, textForRun) => {
      const isB = !!(r.bold || (r.fontWeight && r.fontWeight >= 600));
      const isI = !!r.italic;
      const origName = (r.origFontName || '').trim();
      // Only attempt original PDF embedded font reuse when user has not explicitly picked a different family/bold/italic override
      if (srcOrigDoc && pageNum && origName && !r.fontModified) {
        const cleanWant = origName.replace(/^[A-Z]{6}\+/, '').toLowerCase();
        const pool = await collectSrcFonts(pageNum);
        const match = pool.find((entry) => {
          const cb = entry.cleanBase.toLowerCase();
          return cb === cleanWant || cb.includes(cleanWant) || cleanWant.includes(cb);
        });
        if (match) {
          // Standard 14 exact PDF fonts (Helvetica, Times-Roman, Courier)
          const stdMap = {
            'helvetica': 'Helvetica', 'helvetica-bold': 'HelveticaBold', 'helvetica-oblique': 'HelveticaOblique', 'helvetica-boldoblique': 'HelveticaBoldOblique',
            'times-roman': 'TimesRoman', 'times-bold': 'TimesRomanBold', 'times-italic': 'TimesRomanItalic', 'times-bolditalic': 'TimesRomanBoldItalic',
            'courier': 'Courier', 'courier-bold': 'CourierBold', 'courier-oblique': 'CourierOblique', 'courier-boldoblique': 'CourierBoldOblique'
          };
          const stdName = stdMap[match.cleanBase.toLowerCase()];
          if (stdName && PDFLib.StandardFonts[stdName]) {
            const sk = 'std:' + stdName;
            let sf = embeddedFonts.get(sk);
            if (!sf) { sf = await pdfDoc.embedFont(PDFLib.StandardFonts[stdName]); embeddedFonts.set(sk, sf); }
            if (canFontDrawAll(sf, null, textForRun)) {
              if (!exportReport.reusedFonts.includes(match.cleanBase)) exportReport.reusedFonts.push(match.cleanBase);
              return sf;
            }
          }
          // Embedded TrueType / OpenType stream check (fsType licensing + full cmap glyph coverage)
          if (match.ffRef && window.fontkit && !match.triedEmbed) {
            match.triedEmbed = true;
            try {
              const streamObj = srcOrigDoc.context.lookup(match.ffRef);
              const rawFontBytes = streamObj ? PDFLib.decodePDFRawStream(streamObj).decode() : null;
              if (rawFontBytes && rawFontBytes.length > 64) {
                const fk = window.fontkit.create(rawFontBytes);
                const fsType = (fk['OS/2'] && typeof fk['OS/2'].fsType === 'number') ? fk['OS/2'].fsType : 0;
                const restricted = (fsType & 0x0f) === 0x02;
                const hasCmap = !!fk.cmap;
                if (!restricted && hasCmap) {
                  match.cachedFk = fk;
                  match.cachedPdfFont = await pdfDoc.embedFont(rawFontBytes, { subset: true });
                }
              }
            } catch {
              match.cachedPdfFont = null;
              match.cachedFk = null;
            }
          }
          if (match.cachedPdfFont && canFontDrawAll(match.cachedPdfFont, match.cachedFk, textForRun)) {
            if (!exportReport.reusedFonts.includes(match.cleanBase)) exportReport.reusedFonts.push(match.cleanBase);
            return match.cachedPdfFont;
          }
        }
      }
      const subFam = FONT_FILES[r.fontFamily] ? r.fontFamily : 'Arial';
      if (origName && !exportReport.substitutedFonts.some((x) => x.orig === origName)) {
        exportReport.substitutedFonts.push({ orig: origName, sub: subFam });
      }
      return await getFont(subFam, isB, isI);
    };

    const drawOverlayRuns = async (page, ov, pW, pH) => {
      const runs = ov.runs || [];
      const fullText = runs.map((r) => r.text || '').join('');
      if (!fullText.trim()) return;

      const r0 = runs[0] || { fontFamily: 'Arial', fontSize: 11, color: '#000000' };
      const angleDeg = Math.abs(ov.angle || 0) > 0.5 ? ov.angle : 0;
      const rotDeg = angleDeg ? -angleDeg : 0;
      const rad = (rotDeg * Math.PI) / 180;
      const cosA = angleDeg ? Math.cos(rad) : 1;
      const sinA = angleDeg ? Math.sin(rad) : 0;
      const lineStep = (r0.fontSize || 11) * (ov.lineSpacing || 1.15);
      const x0 = ov.x || 0;
      const dyShift = ov._dy || 0;
      const yBase0 = (ov.baselineY != null ? ov.baselineY : (pH - (ov.yTop || 0) - (r0.fontSize || 11) * (ov.ascent || 0.88))) - dyShift;
      const maxAvailW = angleDeg
        ? Math.max((ov.origBoxWidth || ov.boxWidth || 80) + 40, pH * 0.9)
        : (ov.maxColW ? Math.max(ov.origBoxWidth || ov.boxWidth || 24, ov.maxColW) : Math.max((ov.boxWidth || 40) + 24, pW - x0 - 8));

      // Split into logical lines on explicit newlines first, then wrap horizontally if user added long text
      const logicalLines = [[]];
      for (const r of runs) {
        const parts = String(r.text || '').split('\n');
        for (let i = 0; i < parts.length; i++) {
          if (i > 0) logicalLines.push([]);
          if (parts[i]) logicalLines[logicalLines.length - 1].push({ ...r, text: parts[i] });
        }
      }

      const visualLines = [];
      for (const lRuns of logicalLines) {
        if (!lRuns.length) { visualLines.push([]); continue; }
        let curLine = [], curW = 0;
        for (const r of lRuns) {
          const isB = !!(r.bold || (r.fontWeight && r.fontWeight >= 600));
          const f = await resolveFontForRun(r, ov.sourcePage, r.text);
          const fb = isB ? fallbackNotoB : fallbackNotoR;
          const sz = r.fontSize || 11;
          const hs = (r.horizontalScale && Math.abs(r.horizontalScale - 1) > 0.04) ? r.horizontalScale : 1;
          const w = measureStyledWidth(r.text, sz, f, fb, r.letterSpacing) * hs;
          if (!angleDeg && curLine.length && curW + w > maxAvailW + 2) {
            visualLines.push(curLine);
            curLine = [];
            curW = 0;
          }
          // If one run exceeds maxAvailW on horizontal lines, word-wrap it cleanly
          if (!angleDeg && w > maxAvailW + 4 && /\s/.test(r.text)) {
            const tokens = r.text.split(/(\s+)/);
            for (const tok of tokens) {
              if (!tok) continue;
              const tw = measureStyledWidth(tok, sz, f, fb, r.letterSpacing);
              if (curLine.length && curW + tw > maxAvailW + 2 && !/^\s+$/.test(tok)) {
                visualLines.push(curLine);
                curLine = [];
                curW = 0;
                if (/^\s+$/.test(tok)) continue;
              }
              curLine.push({ r, f, fb, sz, text: tok });
              curW += tw;
            }
          } else {
            curLine.push({ r, f, fb, sz, text: r.text });
            curW += w;
          }
        }
        if (curLine.length) visualLines.push(curLine);
      }

      for (let li = 0; li < visualLines.length; li++) {
        const vSegs = visualLines[li];
        // Line drop vector perpendicular to baseline toward page down: (sinA, -cosA)
        const lx0 = x0 + li * lineStep * sinA;
        const ly0 = yBase0 - li * lineStep * cosA;
        let dist = 0;
        if (!angleDeg && (ov.align === 'center' || ov.align === 'right')) {
          let lw = 0;
          for (const sg of vSegs) lw += measureStyledWidth(sg.text, sg.sz, sg.f, sg.fb, sg.r.letterSpacing);
          if (ov.align === 'center') dist = Math.max(0, (maxAvailW - lw) / 2);
          else dist = Math.max(0, maxAvailW - lw);
        }
        for (const seg of vSegs) {
          const { r, f, fb, sz, text } = seg;
          const sx = lx0 + dist * cosA;
          const sy = ly0 + dist * sinA;
          if (r.highlight && r.highlight !== 'transparent' && !angleDeg) {
            const hw = measureStyledWidth(text, sz, f, fb, r.letterSpacing);
            page.drawRectangle({
              x: sx,
              y: sy - sz * 0.22,
              width: Math.max(1, hw),
              height: sz * 1.15,
              color: hexToRgb(r.highlight)
            });
          }
          const drawnW = drawStyledText(page, text, sx, sy, sz, f, fb, r.color, r.letterSpacing, {
            angleDeg,
            opacity: r.opacity,
            horizontalScale: r.horizontalScale
          });
          if (r.underline && drawnW > 0.5) {
            const uy = sy - Math.max(1.0, sz * 0.12) * cosA;
            const ux = sx + Math.max(1.0, sz * 0.12) * sinA;
            page.drawLine({
              start: { x: ux, y: uy },
              end: { x: ux + drawnW * cosA, y: uy + drawnW * sinA },
              thickness: Math.max(0.5, sz * 0.065),
              color: hexToRgb(r.color)
            });
          }
          if (r.strikethrough && drawnW > 0.5) {
            const k = sz * 0.30;
            const ky = sy + k * cosA;
            const kx = sx - k * sinA;
            page.drawLine({
              start: { x: kx, y: ky },
              end: { x: kx + drawnW * cosA, y: ky + drawnW * sinA },
              thickness: Math.max(0.5, sz * 0.065),
              color: hexToRgb(r.color)
            });
          }
          dist += drawnW;
        }
      }
    };

    const drawParagraphLines = async (page, pageH, para, lines, boxLeft, boxWidth, startTopY) => {
      // lines: array of { yTopOffset, baselineOffset, lineHeight, segments: [{ text, run, xOffset, width }] }
      for (let li = 0; li < lines.length; li++) {
        const ln = lines[li];
        const pdfBaselineY = pageH - (startTopY + ln.baselineOffset);
        const pdfTopY = pageH - (startTopY + ln.yTopOffset);

        // List marker on first fragment line
        if (ln.marker) {
          const r0 = para.runs[0] || { fontFamily: 'Arial', fontSize: 11, color: '#000000', bold: false, italic: false };
          const mf = await getFont(r0.fontFamily, r0.bold, r0.italic);
          const fb = r0.bold ? fallbackNotoB : fallbackNotoR;
          const mx = boxLeft + (para.indentLeft || 0) + (para.indentFirst || -14);
          drawStyledText(page, ln.marker, mx, pdfBaselineY, r0.fontSize, mf, fb, r0.color, 0);
        }

        // Compute exact pdf widths to match DOM alignment & prevent right-edge overflow
        const segInfos = [];
        let totalW = 0;
        for (const seg of ln.segments) {
          const r = seg.run;
          const f = await getFont(r.fontFamily, r.bold, r.italic);
          const fb = r.bold ? fallbackNotoB : fallbackNotoR;
          const w = measureStyledWidth(seg.text, r.fontSize, f, fb, r.letterSpacing);
          segInfos.push({ seg, r, f, fb, w });
          totalW += w;
        }

        const firstLineExtra = ln.isFirstParaLine ? (para.indentFirst || 0) : 0;
        const leftEdge = boxLeft + (para.indentLeft || 0) + (para.list && ln.isFirstParaLine ? 0 : firstLineExtra);
        const availW = Math.max(20, boxWidth - (para.indentLeft || 0) - (para.indentRight || 0) - (para.list && ln.isFirstParaLine ? 0 : firstLineExtra));

        let xCursor = leftEdge;
        if (para.align === 'center') {
          xCursor = boxLeft + (para.indentLeft || 0) + Math.max(0, (boxWidth - (para.indentLeft || 0) - (para.indentRight || 0) - totalW) / 2);
        } else if (para.align === 'right') {
          xCursor = boxLeft + boxWidth - (para.indentRight || 0) - totalW;
        }

        // Handle justify on wrapped lines (not last line of paragraph)
        let extraSpacePerSpace = 0;
        if (para.align === 'justify' && !ln.isLastParaLine && totalW < availW * 0.99 && totalW > availW * 0.55) {
          const spaceCount = segInfos.reduce((acc, s) => acc + (s.seg.text.match(/ /g) || []).length, 0);
          if (spaceCount > 0) extraSpacePerSpace = (availW - totalW) / spaceCount;
        }

        // Slight squeeze only if font metrics slightly exceed availW
        const scaleX = totalW > availW + 1 ? availW / totalW : 1;

        for (const info of segInfos) {
          const { seg, r, f, fb } = info;
          const sz = r.fontSize * (scaleX < 1 ? Math.max(0.92, scaleX) : 1);
          let drawW = info.w * (sz / r.fontSize);

          if (r.highlight && r.highlight !== 'transparent') {
            page.drawRectangle({
              x: xCursor,
              y: pdfTopY - ln.lineHeight,
              width: Math.max(1, drawW + (extraSpacePerSpace * (seg.text.match(/ /g) || []).length)),
              height: ln.lineHeight,
              color: hexToRgb(r.highlight)
            });
          }

          if (extraSpacePerSpace > 0) {
            const words = seg.text.split(/( )/);
            let wx = xCursor;
            for (const part of words) {
              if (part === ' ') {
                wx += measureStyledWidth(' ', sz, f, fb, r.letterSpacing) + extraSpacePerSpace;
              } else if (part) {
                wx += drawStyledText(page, part, wx, pdfBaselineY, sz, f, fb, r.color, r.letterSpacing);
              }
            }
            drawW = wx - xCursor;
          } else {
            drawW = drawStyledText(page, seg.text, xCursor, pdfBaselineY, sz, f, fb, r.color, r.letterSpacing);
          }

          if (r.underline && drawW > 0.5) {
            const uy = pdfBaselineY - Math.max(1.2, sz * 0.12);
            page.drawLine({
              start: { x: xCursor, y: uy },
              end: { x: xCursor + drawW, y: uy },
              thickness: Math.max(0.5, sz * 0.065),
              color: hexToRgb(r.color)
            });
          }
          if (r.strikethrough && drawW > 0.5) {
            const sy = pdfBaselineY + sz * 0.30;
            page.drawLine({
              start: { x: xCursor, y: sy },
              end: { x: xCursor + drawW, y: sy },
              thickness: Math.max(0.5, sz * 0.065),
              color: hexToRgb(r.color)
            });
          }
          xCursor += drawW;
        }
      }

      if (para.borderBottom && lines.length) {
        const last = lines[lines.length - 1];
        const by = pageH - (startTopY + last.yTopOffset + last.lineHeight + 2);
        page.drawLine({
          start: { x: boxLeft, y: by },
          end: { x: boxLeft + boxWidth, y: by },
          thickness: para.borderBottom.width || 1,
          color: hexToRgb(para.borderBottom.color || '#333333')
        });
      }
    };

    const altSrcDocs = new Map();
    for (let pi = 0; pi < totalPages; pi++) {
      if (exportCtrl && exportCtrl.cancelled) throw new Error('EXPORT_CANCELLED');
      if (exportCtrl && typeof exportCtrl.onProgress === 'function') {
        try { exportCtrl.onProgress(pi + 1, totalPages); } catch { }
      }
      if (pi > 0 && (pi & 15) === 15) {
        await new Promise((r) => setTimeout(r, 0));
      }
      const pLayout = paginatedPages[pi];
      const pageW = pLayout.pageWidth || defaultPageW;
      const pageH = pLayout.pageHeight || defaultPageH;
      const usableW = pageW - margins.left - margins.right;
      const preservedFrag = pLayout.fragments && pLayout.fragments.find((f) => f.kind === 'preserved-page');

      const presEdited = !!(preservedFrag && preservedFrag.block && isPresBlockEdited(preservedFrag.block));
      let page = null;
      let activeSrcDoc = (preservedFrag && (!presEdited || (preservedFrag.block && preservedFrag.block.isOcrPreserved)) && srcOrigDoc)
        ? srcOrigDoc
        : (srcGfxDoc || srcOrigDoc);
      if (preservedFrag && preservedFrag.block && preservedFrag.block._altSourceBytes) {
        const ab = preservedFrag.block._altSourceBytes;
        activeSrcDoc = altSrcDocs.get(ab);
        if (!activeSrcDoc) {
          try {
            activeSrcDoc = await PDFLib.PDFDocument.load(ab, { ignoreEncryption: true });
            altSrcDocs.set(ab, activeSrcDoc);
          } catch { activeSrcDoc = null; }
        }
      }
      if (preservedFrag && activeSrcDoc && preservedFrag.sourcePage >= 1 && preservedFrag.sourcePage <= activeSrcDoc.getPageCount()) {
        const [copiedPage] = await pdfDoc.copyPages(activeSrcDoc, [preservedFrag.sourcePage - 1]);
        page = pdfDoc.addPage(copiedPage);
        try {
          if (PDFLib.setTextRenderingMode && PDFLib.TextRenderingMode) {
            page.pushOperators(PDFLib.setTextRenderingMode(PDFLib.TextRenderingMode.Fill));
          }
        } catch { }
      } else {
        page = pdfDoc.addPage([pageW, pageH]);
        // White page background
        page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: PDFLib.rgb(1, 1, 1) });

        // Header & footer
        if (docModel.headerText) {
          const hTxt = docModel.headerText.replace(/\{page\}/g, String(pi + 1)).replace(/\{total\}/g, String(totalPages));
          const hf = await getFont('Arial', false, false);
          drawStyledText(page, hTxt, margins.left, pageH - Math.max(16, margins.top * 0.55), 9, hf, fallbackNotoR, '#666666', 0);
        }
        if (docModel.footerText) {
          const fTxt = docModel.footerText.replace(/\{page\}/g, String(pi + 1)).replace(/\{total\}/g, String(totalPages));
          const ff = await getFont('Arial', false, false);
          const fw = measureStyledWidth(fTxt, 9, ff, fallbackNotoR, 0);
          drawStyledText(page, fTxt, pageW / 2 - fw / 2, Math.max(14, margins.bottom * 0.45), 9, ff, fallbackNotoR, '#666666', 0);
        }
      }

      for (const frag of pLayout.fragments) {
        const topY = frag.yTop;
        if (frag.kind === 'preserved-page') {
          if (!presEdited) continue;
          const blkImgs = (frag.block.images || []).slice().sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
          for (const pim of blkImgs) {
            if (pim.dirty || pim.deleted) {
              page.drawRectangle({
                x: Math.max(0, pim.origX - 1),
                y: Math.max(0, pageH - pim.origTop - pim.origH - 1),
                width: pim.origW + 2,
                height: pim.origH + 2,
                color: PDFLib.rgb(1, 1, 1)
              });
            }
          }
          for (const pim of blkImgs) {
            if (pim.deleted || !pim.dirty) continue;
            let embedIm = null;
            if ((pim.crop || pim.flipH || pim.flipV) && window.EDITOR_OBJECTS) {
              const tBytes = await window.EDITOR_OBJECTS.renderTransformedImageToPngBytes(pim, pim.width, pim.height);
              if (tBytes) embedIm = await pdfDoc.embedPng(tBytes);
            }
            if (!embedIm) embedIm = await getImage(pim);
            if (embedIm) {
              const ang = pim.angle || 0;
              const rad = (-ang * Math.PI) / 180;
              const cx = (pim.x || 0) + pim.width / 2;
              const cy = pageH - (pim.top || 0) - pim.height / 2;
              const dx = ang ? (-pim.width / 2) * Math.cos(rad) - (-pim.height / 2) * Math.sin(rad) : -pim.width / 2;
              const dy = ang ? (-pim.width / 2) * Math.sin(rad) + (-pim.height / 2) * Math.cos(rad) : -pim.height / 2;
              const optsIm = {
                x: cx + dx,
                y: cy + dy,
                width: pim.width,
                height: pim.height
              };
              if (pim.opacity != null && pim.opacity < 0.99) optsIm.opacity = pim.opacity;
              if (ang) optsIm.rotate = PDFLib.degrees(-ang);
              page.drawImage(embedIm, optsIm);
              if (pim.borderColor && pim.borderColor !== 'transparent' && (pim.borderWidth || 0) > 0) {
                const bw = Math.min(pim.width / 3, pim.height / 3, +pim.borderWidth || 1);
                const ix0 = -pim.width / 2 + bw / 2, iy0 = -pim.height / 2 + bw / 2;
                const bdx = ang ? ix0 * Math.cos(rad) - iy0 * Math.sin(rad) : ix0;
                const bdy = ang ? ix0 * Math.sin(rad) + iy0 * Math.cos(rad) : iy0;
                const bOpts = {
                  x: cx + bdx, y: cy + bdy,
                  width: Math.max(2, pim.width - bw), height: Math.max(2, pim.height - bw),
                  borderColor: hexToRgb(pim.borderColor), borderWidth: bw
                };
                if (pim.opacity != null && pim.opacity < 0.99) bOpts.opacity = pim.opacity;
                if (ang) bOpts.rotate = PDFLib.degrees(-ang);
                page.drawRectangle(bOpts);
              }
            }
          }
          // 1. Paint all dirty OCR/image-backed background patches first so no patch covers neighbor overlay text
          for (const ov of (frag.block.overlays || [])) {
            if ((frag.block.isOcrPreserved || ov.isOcr) && ov._dirty) {
              if (ov._complexBgWarning) exportReport.complexBgCount++;
              const pr = ov._patchRect;
              const ox = ov.origX != null ? ov.origX : (ov.x || 0);
              const patchX = pr ? pr.x : Math.max(0, ox - 1);
              const patchTop = pr ? pr.top : (ov._origBaseTop != null ? ov._origBaseTop : (ov._baseTop != null ? ov._baseTop : (ov.yTop || 0)));
              const patchW = pr ? pr.w : Math.max(8, (ov.origBoxWidth || ov.boxWidth || 40) + 2);
              const patchH = pr ? pr.h : Math.max(8, (ov.origH || 14) + 1);
              const patchY = Math.max(0, pageH - patchTop - patchH);
              if (ov._patchBytes) {
                try {
                  const pIm = await pdfDoc.embedPng(ov._patchBytes);
                  page.drawImage(pIm, { x: patchX, y: patchY, width: patchW, height: patchH });
                } catch (_) {
                  page.drawRectangle({ x: patchX, y: patchY, width: patchW, height: patchH, color: hexToRgb(ov._sampledBg || '#ffffff') });
                }
              } else {
                page.drawRectangle({ x: patchX, y: patchY, width: patchW, height: patchH, color: hexToRgb(ov._sampledBg || '#ffffff') });
              }
            }
          }
          // 2. Draw text overlays (for selectively-stripped native pages, unedited overlays remain verbatim in source stream!)
          for (const ov of (frag.block.overlays || [])) {
            const isOcrOv = !!(frag.block.isOcrPreserved || ov.isOcr);
            const isDirtyOv = !!(ov._dirty || Math.abs(ov._dy || 0) > 0.4);
            if (isOcrOv && !isDirtyOv) continue;
            if (!isOcrOv && selectiveStripOk && !isDirtyOv) continue;
            await drawOverlayRuns(page, ov, pageW, pageH);
          }
        } else if (frag.kind === 'paragraph') {
          await drawParagraphLines(page, pageH, frag.block, frag.lines, frag.xLeft ?? margins.left, frag.width ?? usableW, topY);
        } else if (frag.kind === 'rule') {
          const ry = pageH - (topY + (frag.block.spaceBefore || 0) + (frag.block.thickness || 1) / 2);
          const rw = usableW * ((frag.block.widthPct || 100) / 100);
          page.drawLine({
            start: { x: margins.left, y: ry },
            end: { x: margins.left + rw, y: ry },
            thickness: frag.block.thickness || 1,
            color: hexToRgb(frag.block.color || '#333333')
          });
        } else if (frag.kind === 'image') {
          const imBlock = frag.block;
          let im = null;
          const iw = frag.renderWidth || imBlock.width;
          const ih = frag.renderHeight || imBlock.height;
          if ((imBlock.crop || imBlock.flipH || imBlock.flipV) && window.EDITOR_OBJECTS) {
            const tBytes = await window.EDITOR_OBJECTS.renderTransformedImageToPngBytes(imBlock, iw, ih);
            if (tBytes) im = await pdfDoc.embedPng(tBytes);
          }
          if (!im) im = await getImage(imBlock);
          if (im) {
            let ix = margins.left;
            if (imBlock.align === 'center') ix = margins.left + Math.max(0, (usableW - iw) / 2);
            else if (imBlock.align === 'right') ix = margins.left + Math.max(0, usableW - iw);
            ix += (imBlock.offsetX || 0);
            const iy = pageH - (topY + ih) - (imBlock.offsetY || 0);
            const imOpts = { x: ix, y: iy, width: iw, height: ih };
            if (imBlock.opacity != null && imBlock.opacity < 0.99) imOpts.opacity = imBlock.opacity;
            if (imBlock.angle) imOpts.rotate = PDFLib.degrees(-imBlock.angle);
            page.drawImage(im, imOpts);
          }
        } else if (frag.kind === 'table') {
          const tbl = frag.block;
          const totalColW = tbl.colWidths.reduce((a, b) => a + b, 0) || usableW;
          const scaleW = totalColW > usableW ? usableW / totalColW : 1;
          let ry = topY;
          for (const rowLayout of frag.rowLayouts) {
            let cx = margins.left;
            for (let ci = 0; ci < rowLayout.cells.length; ci++) {
              const cellLayout = rowLayout.cells[ci];
              const cw = (tbl.colWidths[ci] || (usableW / rowLayout.cells.length)) * scaleW;
              const ch = rowLayout.height;
              if (cellLayout.cell.bgColor) {
                page.drawRectangle({
                  x: cx, y: pageH - (ry + ch), width: cw, height: ch,
                  color: hexToRgb(cellLayout.cell.bgColor)
                });
              }
              if (!tbl.borderless && (tbl.borderWidth || 0.75) > 0) {
                const bc = hexToRgb(tbl.borderColor || '#888888');
                const bw = tbl.borderWidth || 0.75;
                page.drawRectangle({
                  x: cx, y: pageH - (ry + ch), width: cw, height: ch,
                  borderColor: bc, borderWidth: bw
                });
              }
              const pad = cellLayout.cell.padding || { top: 3, right: 5, bottom: 3, left: 5 };
              let py = ry + (pad.top || 3);
              for (const cp of cellLayout.paraLayouts) {
                await drawParagraphLines(page, pageH, cp.block, cp.lines, cx + (pad.left || 4), Math.max(10, cw - (pad.left || 4) - (pad.right || 4)), py + cp.spaceBefore);
                py += cp.totalHeight;
              }
              cx += cw;
            }
            ry += rowLayout.height;
          }
        } else if (frag.kind === 'columns') {
          for (const colItem of frag.colItems) {
            for (const subFrag of colItem.fragments) {
              if (subFrag.kind === 'paragraph') {
                await drawParagraphLines(page, pageH, subFrag.block, subFrag.lines, colItem.xLeft, colItem.width, subFrag.yTop);
              } else if (subFrag.kind === 'rule') {
                const ry = pageH - (subFrag.yTop + (subFrag.block.spaceBefore || 0) + 1);
                page.drawLine({
                  start: { x: colItem.xLeft, y: ry },
                  end: { x: colItem.xLeft + colItem.width, y: ry },
                  thickness: subFrag.block.thickness || 1,
                  color: hexToRgb(subFrag.block.color || '#333333')
                });
              }
            }
          }
        }
      }

      // Floating Text Boxes, Stickers & Positioned Images on this page
      const centeredBox = (x, top, w, h, ang) => {
        const rad = (-ang * Math.PI) / 180;
        const cx = x + w / 2, cy = pageH - top - h / 2;
        const rx = ang ? (-w / 2) * Math.cos(rad) - (-h / 2) * Math.sin(rad) : -w / 2;
        const ry = ang ? (-w / 2) * Math.sin(rad) + (-h / 2) * Math.cos(rad) : -h / 2;
        return { x: cx + rx, y: cy + ry, cx, cy, rad };
      };
      const pageFloats = (docModel.floatObjs || []).filter((f) => f && f.pageIndex === pi).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
      for (const fl of pageFloats) {
        if (fl.kind === 'sticker' && window.EDITOR_OBJECTS) {
          const fw = fl.width || 60, fh = fl.height || 60;
          const sk = fl.skewX ? Math.tan((fl.skewX * Math.PI) / 180) : 0;
          const extraW = sk ? Math.abs(sk) * fh * 1.04 : 0;
          const png = await window.EDITOR_OBJECTS.renderStickerToPngBytes(fl.stickerId, fl.color, fw, fh, {
            skewX: fl.skewX || 0,
            flipH: !!fl.flipH,
            flipV: !!fl.flipV
          });
          if (png) {
            const im = await pdfDoc.embedPng(png);
            const ang = fl.angle || 0;
            const pos = centeredBox((fl.x || 0) - extraW / 2, fl.top || 0, fw + extraW, fh, ang);
            const stOpts = { x: pos.x, y: pos.y, width: fw + extraW, height: fh };
            if (fl.opacity != null && fl.opacity < 0.99) stOpts.opacity = fl.opacity;
            if (ang) stOpts.rotate = PDFLib.degrees(-ang);
            page.drawImage(im, stOpts);
          }
        } else if (fl.kind === 'image') {
          let im = null;
          const fw = fl.width || 80, fh = fl.height || 80;
          const sk = fl.skewX ? Math.tan((fl.skewX * Math.PI) / 180) : 0;
          const extraW = sk ? Math.abs(sk) * fh * 1.04 : 0;
          if ((fl.crop || fl.flipH || fl.flipV || fl.skewX) && window.EDITOR_OBJECTS) {
            const tBytes = await window.EDITOR_OBJECTS.renderTransformedImageToPngBytes(fl, fw, fh);
            if (tBytes) im = await pdfDoc.embedPng(tBytes);
          }
          if (!im) im = await getImage(fl);
          if (im) {
            const ang = fl.angle || 0;
            const drawW = fw + extraW;
            const pos = centeredBox((fl.x || 0) - extraW / 2, fl.top || 0, drawW, fh, ang);
            const imOpts = { x: pos.x, y: pos.y, width: drawW, height: fh };
            if (fl.opacity != null && fl.opacity < 0.99) imOpts.opacity = fl.opacity;
            if (ang) imOpts.rotate = PDFLib.degrees(-ang);
            page.drawImage(im, imOpts);
            if (fl.borderColor && fl.borderColor !== 'transparent' && (fl.borderWidth || 0) > 0) {
              const bw = Math.min(drawW / 3, fh / 3, +fl.borderWidth || 1);
              const ix0 = -drawW / 2 + bw / 2, iy0 = -fh / 2 + bw / 2;
              const bdx = ang ? ix0 * Math.cos(pos.rad) - iy0 * Math.sin(pos.rad) : ix0;
              const bdy = ang ? ix0 * Math.sin(pos.rad) + iy0 * Math.cos(pos.rad) : iy0;
              const bOpts = {
                x: pos.cx + bdx, y: pos.cy + bdy,
                width: Math.max(2, drawW - bw), height: Math.max(2, fh - bw),
                borderColor: hexToRgb(fl.borderColor), borderWidth: bw
              };
              if (fl.opacity != null && fl.opacity < 0.99) bOpts.opacity = fl.opacity;
              if (ang) bOpts.rotate = PDFLib.degrees(-ang);
              page.drawRectangle(bOpts);
            }
          }
        } else if (fl.kind === 'textbox') {
          const bx = fl.x || 0, by = pageH - (fl.top || 0) - (fl.height || 40), bw = fl.width || 160, bh = fl.height || 40;
          const op = fl.opacity != null ? fl.opacity : 1;
          if (fl.bgColor && fl.bgColor !== 'transparent') {
            page.drawRectangle({ x: bx, y: by, width: bw, height: bh, color: hexToRgb(fl.bgColor), opacity: op });
          }
          if (fl.borderColor && fl.borderWidth) {
            page.drawRectangle({ x: bx, y: by, width: bw, height: bh, borderColor: hexToRgb(fl.borderColor), borderWidth: fl.borderWidth, opacity: op });
          }
          const f = await getFont(fl.fontFamily || 'Arial', !!fl.bold, !!fl.italic);
          const fb = fl.bold ? fallbackNotoB : fallbackNotoR;
          const sz = fl.fontSize || 12;
          const lh = sz * 1.25;
          const pad = 6;
          const rawLines = String(fl.text || '').split(/\r?\n/);
          const wrapped = [];
          for (const rl of rawLines) {
            const ws = rl.split(/\s+/);
            let cur = '';
            for (const w of ws) {
              const t = cur ? cur + ' ' + w : w;
              if (measureStyledWidth(t, sz, f, fb, 0) > Math.max(20, bw - pad * 2) && cur) { wrapped.push(cur); cur = w; }
              else cur = t;
            }
            wrapped.push(cur);
          }
          for (let li = 0; li < wrapped.length; li++) {
            const ln = wrapped[li];
            const baseline = pageH - ((fl.top || 0) + pad + sz * 0.85 + li * lh);
            if (baseline < by + 2) break;
            const lw = measureStyledWidth(ln, sz, f, fb, 0);
            let tx = bx + pad;
            if (fl.align === 'center') tx = bx + Math.max(pad, (bw - lw) / 2);
            else if (fl.align === 'right') tx = bx + Math.max(pad, bw - pad - lw);
            drawStyledText(page, ln, tx, baseline, sz, f, fb, fl.color || '#000000', 0, { opacity: op });
          }
        }
      }

      // Vector strokes / shapes drawn directly in Word Editor on this page
      const pageStrokes = docModel.pageDrawings && docModel.pageDrawings[pi];
      if (pageStrokes && pageStrokes.length) {
        for (const o of pageStrokes) {
          const col = hexToRgb(o.c || '#ff2d55');
          const op = o.t === 'hl' ? 0.35 : 1;
          const th = (o.lw || 2.5) * (o.t === 'hl' ? 3.2 : 1);
          if ((o.t === 'pen' || o.t === 'hl') && o.pts && o.pts.length > 1) {
            for (let i = 1; i < o.pts.length; i++) {
              page.drawLine({
                start: { x: o.pts[i - 1][0], y: pageH - o.pts[i - 1][1] },
                end: { x: o.pts[i][0], y: pageH - o.pts[i][1] },
                thickness: th, color: col, opacity: op
              });
            }
          } else if (o.t === 'rect') {
            page.drawRectangle({ x: o.x, y: pageH - o.y - o.h, width: o.w, height: o.h, borderColor: col, borderWidth: th });
          } else if (o.t === 'ell') {
            page.drawEllipse({ x: o.x + o.w / 2, y: pageH - (o.y + o.h / 2), xScale: Math.abs(o.w / 2), yScale: Math.abs(o.h / 2), borderColor: col, borderWidth: th });
          } else if (o.t === 'line' || o.t === 'arrow') {
            page.drawLine({ start: { x: o.x, y: pageH - o.y }, end: { x: o.x2, y: pageH - o.y2 }, thickness: th, color: col });
            if (o.t === 'arrow') {
              const ang = Math.atan2(o.y2 - o.y, o.x2 - o.x);
              const hs = Math.max(th * 4, 12);
              const ax1 = o.x2 - hs * Math.cos(ang - 0.45), ay1 = pageH - (o.y2 - hs * Math.sin(ang - 0.45));
              const ax2 = o.x2 - hs * Math.cos(ang + 0.45), ay2 = pageH - (o.y2 - hs * Math.sin(ang + 0.45));
              page.drawLine({ start: { x: o.x2, y: pageH - o.y2 }, end: { x: ax1, y: ay1 }, thickness: th, color: col });
              page.drawLine({ start: { x: o.x2, y: pageH - o.y2 }, end: { x: ax2, y: ay2 }, thickness: th, color: col });
            }
          }
        }
      }

      // Optional overlay drawings / signatures on this page
      const annObjs = extraAnnotations && extraAnnotations[pi + 1];
      if (annObjs && annObjs.length && typeof Annot === 'function' && typeof blobBytes === 'function') {
        const K = Math.min(4, 3200 / Math.max(pageW, pageH));
        const cv = document.createElement('canvas');
        cv.width = Math.ceil(pageW * K);
        cv.height = Math.ceil(pageH * K);
        Annot(document.createElement('canvas'), pageW, pageH).paint(cv.getContext('2d'), K, annObjs);
        const png = await blobBytes(cv, 'image/png');
        const im = await pdfDoc.embedPng(png);
        page.drawImage(im, { x: 0, y: 0, width: pageW, height: pageH });
        cv.width = cv.height = 1;
      }
    }

    if (typeof cfg !== 'undefined' && cfg.author) {
      pdfDoc.setAuthor(cfg.author);
    }
    pdfDoc.setProducer('Pixel Page Word Editor');
    pdfDoc.setTitle((docModel.sourceName || 'document').replace(/\.pdf$/i, ''));
    docModel._lastExportReport = exportReport;
    window.__WP_LAST_EXPORT_REPORT = exportReport;

    return await pdfDoc.save();
  }

  window.PDF_EXPORT = {
    FONT_FILES,
    loadFontBytes,
    exportWordDocToPdf
  };
})();
