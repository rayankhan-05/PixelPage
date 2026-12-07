/**
 * Rich PDF Structure Extractor & Offline Scanned-PDF OCR Reconstructor.
 *
 * Extracts formatted paragraphs, inline runs (font family, size, color, bold, italic,
 * underline, strikethrough, highlight, letter spacing), line/paragraph spacing,
 * alignment, indentation, bulleted & numbered lists, tables, images, multi-column
 * blocks, horizontal rules, headers/footers, and footnotes from native PDFs,
 * and reconstructs scanned PDFs via offline Tesseract OCR with explicit OCR metadata.
 */
(function () {
  'use strict';

  const FONT_STACKS = {
    'Arial': "'PP-Arimo', Arial, Helvetica, sans-serif",
    'Times New Roman': "'PP-Tinos', 'Times New Roman', Times, serif",
    'Courier New': "'PP-Cousine', 'Courier New', monospace",
    'Calibri': "'PP-Carlito', Calibri, 'PP-Arimo', sans-serif",
    'Cambria': "'PP-Caladea', Cambria, 'PP-Tinos', serif",
    'Georgia': "'PP-Gelasio', Georgia, 'PP-Tinos', serif",
    'Noto Sans': "'PP-NotoSans', 'PP-Arimo', sans-serif"
  };

  function uid(prefix) {
    return (prefix || 'b') + '_' + Math.random().toString(36).slice(2, 9);
  }

  function rgbToHex(r, g, b) {
    const cl = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return '#' + [cl(r), cl(g), cl(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  function normColorArg(val) {
    if (val == null) return null;
    if (typeof val === 'string') {
      if (/^#[0-9a-f]{6}$/i.test(val)) return val.toLowerCase();
      if (/^#[0-9a-f]{3}$/i.test(val)) {
        return ('#' + val[1] + val[1] + val[2] + val[2] + val[3] + val[3]).toLowerCase();
      }
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(val);
      if (m) return rgbToHex(+m[1], +m[2], +m[3]);
      return null;
    }
    return null;
  }

  function mulMat(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];
  }

  function applyPt(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }

  function resolveFontMeta(page, styles, fontName, transform) {
    let fObj = null;
    try {
      fObj = page.commonObjs.has(fontName) ? page.commonObjs.get(fontName) : null;
    } catch { }
    const rawName = ((fObj && fObj.name) || '').replace(/^[A-Z]{6}\+/, '');
    const cssFam = (styles && styles[fontName] && styles[fontName].fontFamily) || '';
    const hint = (rawName + ' ' + cssFam).toLowerCase();

    let fontFamily = 'Arial';
    const explicitlySans = /sans|arial|helvetica|arimo|dejavu.*sans|liberation.*sans|nimbus.*sans|gotham|avenir|proxima|montserrat|poppins|inter\b|roboto|lato\b|open.*sans|source.*sans|work.*sans|dm.*sans|jakarta|nunito|quicksand|ubuntu|verdana|tahoma|futura|gill|frutiger|myriad|segoe|calibri|carlito|candara|corbel|trebuchet|fira|sf\s*pro|product\s*sans/i.test(rawName);
    if (/courier|mono|consol|fixed|typewriter|cmtt|inconsolata|menlo|monaco|cousine|dejavu.*mono|jetbrains|fira\s*code/i.test(hint) || (fObj && fObj.monospace)) {
      fontFamily = 'Courier New';
    } else if (/cambria|caladea|constantia|rockwell|arvo|roboto.*slab/i.test(hint)) {
      fontFamily = 'Cambria';
    } else if (/georgia|gelasio|palatino|garamond|book\s*antiqua|minion|century|baskerville|merriweather|lora|playfair|pt\s*serif/i.test(hint)) {
      fontFamily = 'Georgia';
    } else if (/noto/i.test(hint) && (!/serif/i.test(rawName) || /sans/i.test(rawName))) {
      fontFamily = 'Noto Sans';
    } else if (/calibri|carlito|segoe|candara|corbel|trebuchet/i.test(rawName)) {
      fontFamily = 'Calibri';
    } else if (/open\s*sans|lato|inter|roboto|poppins|montserrat|source\s*sans|fira\s*sans|helvetica|arial|arimo/i.test(rawName)) {
      fontFamily = 'Arial';
    } else if (!explicitlySans && (/times|tinos|nimbusrom|liberation\s*serif|dejavu\s*serif|\bcmr\d|\bcmbx|\bcmti|\bcmsl/i.test(hint) || (/serif/i.test(rawName) && !/sans/i.test(rawName)) || (fObj && fObj.serif && !/sans/i.test(hint)))) {
      fontFamily = 'Times New Roman';
    } else if (/serif/i.test(cssFam) && !explicitlySans && !rawName && fObj && fObj.serif) {
      fontFamily = 'Times New Roman';
    } else {
      fontFamily = 'Arial';
    }

    const sz = Math.max(4, Math.hypot(transform[0], transform[1]) || Math.hypot(transform[2], transform[3]) || 11);
    const sx = Math.hypot(transform[0], transform[1]), sy = Math.hypot(transform[2], transform[3]);
    const hScale = (sy > 0.5 && Math.abs(sx / sy - 1) > 0.08 && Math.abs(transform[1]) < 0.05 && Math.abs(transform[2]) < 0.05)
      ? Math.max(0.6, Math.min(1.6, +(sx / sy).toFixed(2)))
      : 1;
    let fontWeight = 400;
    if (/black|ultra|heavy|900/i.test(rawName) || (fObj && fObj.black)) fontWeight = 900;
    else if (/extrabold|800/i.test(rawName)) fontWeight = 800;
    else if (/bold|bd\b|bx\b|700/i.test(rawName) || (fObj && fObj.bold)) fontWeight = 700;
    else if (/semibold|demibold|demi|600/i.test(rawName)) fontWeight = 600;
    else if (/medi(?:um)?|500/i.test(rawName)) fontWeight = 500;
    else if (/light|300/i.test(rawName)) fontWeight = 300;
    else if (/thin|hair|200/i.test(rawName)) fontWeight = 200;
    const bold = fontWeight >= 600;
    const italic = !!(
      (fObj && fObj.italic) ||
      /italic|oblique|slant|inclined|it\b|sl\b|ti\d/i.test(rawName) ||
      (sz > 0 && Math.abs(transform[2]) / sz > 0.08)
    );

    return {
      fontFamily,
      origFontName: rawName || cssFam || fontName,
      fontSize: +sz.toFixed(1),
      fontWeight,
      horizontalScale: hScale,
      bold,
      italic
    };
  }

  function cmykToRgbHex(c, m, y, k) {
    const r = 255 * (1 - c) * (1 - k);
    const g = 255 * (1 - m) * (1 - k);
    const b = 255 * (1 - y) * (1 - k);
    return rgbToHex(r, g, b);
  }

  function quickArrSig(arr, w, h) {
    const n = arr.length;
    let hash = (2166136261 ^ n ^ (w << 16) ^ h) >>> 0;
    const step = Math.max(1, n >> 6);
    for (let i = 0; i < n; i += step) hash = Math.imul(hash ^ arr[i], 16777619) >>> 0;
    return `${w}x${h}_${n}_${hash.toString(36)}`;
  }

  async function extractImageFromPdfObj(imgObj, opts) {
    if (!imgObj) return null;
    const skipUrl = !!(opts && opts.skipObjectUrl);
    const rawImgCache = opts && opts.rawImgCache;
    let rawSig = '';
    if (rawImgCache && imgObj.data && imgObj.width && imgObj.height) {
      rawSig = quickArrSig(imgObj.data, imgObj.width, imgObj.height);
      if (rawImgCache.has(rawSig)) return rawImgCache.get(rawSig);
    }
    const c = document.createElement('canvas');
    try {
      let hasAlpha = false;
      if (imgObj.bitmap) {
        c.width = imgObj.bitmap.width;
        c.height = imgObj.bitmap.height;
        c.getContext('2d').drawImage(imgObj.bitmap, 0, 0);
        hasAlpha = true;
      } else if (imgObj.data && imgObj.width && imgObj.height) {
        const w = imgObj.width, h = imgObj.height;
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        const id = ctx.createImageData(w, h);
        const src = imgObj.data;
        const dst = id.data;
        if (src.length === w * h * 4) {
          dst.set(src);
          for (let i = 3; i < src.length; i += 40) {
            if (src[i] < 250) { hasAlpha = true; break; }
          }
        } else if (src.length === w * h * 3) {
          for (let i = 0, j = 0; i < src.length; i += 3, j += 4) {
            dst[j] = src[i];
            dst[j + 1] = src[i + 1];
            dst[j + 2] = src[i + 2];
            dst[j + 3] = 255;
          }
        } else if (src.length === w * h) {
          for (let i = 0, j = 0; i < src.length; i++, j += 4) {
            dst[j] = dst[j + 1] = dst[j + 2] = src[i];
            dst[j + 3] = 255;
          }
        } else {
          return null;
        }
        ctx.putImageData(id, 0, 0);
      } else {
        return null;
      }
      const pw = c.width, ph = c.height;
      // Large opaque photographic images encode faster and compactly as JPEG; keep lossless PNG for graphics/alpha
      const useJpeg = !hasAlpha && pw * ph >= 200000;
      const mime = useJpeg ? 'image/jpeg' : 'image/png';
      const blob = await new Promise((res) => c.toBlob(res, mime, useJpeg ? 0.9 : undefined));
      if (!blob) return null;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const objectUrl = skipUrl ? null : URL.createObjectURL(blob);
      const outObj = { bytes, mime, objectUrl, dataUrl: null, pixelW: pw, pixelH: ph };
      if (rawImgCache && rawSig) rawImgCache.set(rawSig, outObj);
      return outObj;
    } catch {
      return null;
    } finally {
      c.width = c.height = 1;
    }
  }

  /**
   * Parses PDF page operator list to recover exact text colors, character spacing,
   * invisible/bold rendering modes, vector lines (underlines, strikethroughs, rules, table borders),
   * background/highlight fills, and embedded images.
   */
  async function extractOpSignals(page, pageW, pageH, opts) {
    const OPS = pdfjsLib.OPS || {};
    const opList = await page.getOperatorList().catch(() => null);
    const out = {
      textEvents: [],
      hLines: [],
      vLines: [],
      diagLines: [],
      fillRects: [],
      images: [],
      ocrImageBoxes: [],
      shadingCount: 0,
      formCount: 0,
      alphaCount: 0,
      curveCount: 0,
      diagCount: 0,
      dashCount: 0
    };
    if (!opList || !opList.fnArray) return out;

    const stack = [];
    let gs = {
      ctm: [1, 0, 0, 1, 0, 0],
      fill: '#000000',
      stroke: '#000000',
      fillAlpha: 1,
      lw: 1,
      tm: [1, 0, 0, 1, 0, 0],
      tlm: [1, 0, 0, 1, 0, 0],
      charSpace: 0,
      wordSpace: 0,
      leading: 0,
      textScale: 100,
      renderMode: 0,
      fontSize: 11
    };

    const cloneGs = (g) => ({
      ctm: g.ctm.slice(),
      fill: g.fill,
      stroke: g.stroke,
      fillAlpha: g.fillAlpha,
      lw: g.lw,
      tm: g.tm.slice(),
      tlm: g.tlm.slice(),
      charSpace: g.charSpace,
      wordSpace: g.wordSpace,
      leading: g.leading,
      textScale: g.textScale,
      renderMode: g.renderMode,
      fontSize: g.fontSize
    });

    let curPath = [];
    const flushPath = (doStroke, doFill) => {
      if (!curPath.length) return;
      // Recognize closed 4-edge axis-aligned rectangle paths emitted via DrawOPS (e.g. pdf-lib drawRectangle)
      if (curPath.length === 4 && curPath.every((s) => s.kind === 'line')) {
        const xs = [], ys = [];
        let axisOk = true;
        for (const s of curPath) {
          xs.push(s.x1, s.x2);
          ys.push(s.y1, s.y2);
          if (Math.abs(s.y1 - s.y2) > 0.8 && Math.abs(s.x1 - s.x2) > 0.8) axisOk = false;
        }
        const x0 = Math.min(...xs), x1 = Math.max(...xs);
        const y0 = Math.min(...ys), y1 = Math.max(...ys);
        if (axisOk && x1 - x0 > 1 && y1 - y0 > 1) {
          curPath = [{ kind: 'rect', x: x0, y: y0, w: x1 - x0, h: y1 - y0 }];
        }
      }
      for (const seg of curPath) {
        if (seg.kind === 'rect') {
          const [x1, y1] = applyPt(gs.ctm, seg.x, seg.y);
          const [x2, y2] = applyPt(gs.ctm, seg.x + seg.w, seg.y + seg.h);
          const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
          const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
          if (doFill && rw > 2 && rh > 2) {
            if (rh <= 2.8 && rw >= 6) {
              out.hLines.push({ x0: rx, x1: rx + rw, y: ry + rh / 2, w: rh, color: gs.fill });
            } else if (rw <= 2.8 && rh >= 6) {
              out.vLines.push({ x: rx + rw / 2, y0: ry, y1: ry + rh, w: rw, color: gs.fill });
            } else if (!(rw > pageW * 0.9 && rh > pageH * 0.9 && gs.fill === '#ffffff')) {
              out.fillRects.push({ x: rx, y: ry, w: rw, h: rh, color: gs.fill });
            }
          }
          if (doStroke && rw > 1 && rh > 1) {
            const lw = Math.max(0.5, gs.lw * Math.hypot(gs.ctm[0], gs.ctm[1]));
            out.hLines.push({ x0: rx, x1: rx + rw, y: ry, w: lw, color: gs.stroke });
            out.hLines.push({ x0: rx, x1: rx + rw, y: ry + rh, w: lw, color: gs.stroke });
            out.vLines.push({ x: rx, y0: ry, y1: ry + rh, w: lw, color: gs.stroke });
            out.vLines.push({ x: rx + rw, y0: ry, y1: ry + rh, w: lw, color: gs.stroke });
          }
        } else if (seg.kind === 'line' && doStroke) {
          const [x1, y1] = applyPt(gs.ctm, seg.x1, seg.y1);
          const [x2, y2] = applyPt(gs.ctm, seg.x2, seg.y2);
          const lw = Math.max(0.5, gs.lw * Math.hypot(gs.ctm[0], gs.ctm[1]));
          if (Math.abs(y1 - y2) <= 1.5 && Math.abs(x2 - x1) >= 4) {
            out.hLines.push({ x0: Math.min(x1, x2), x1: Math.max(x1, x2), y: (y1 + y2) / 2, w: lw, color: gs.stroke });
          } else if (Math.abs(x1 - x2) <= 1.5 && Math.abs(y2 - y1) >= 4) {
            out.vLines.push({ x: (x1 + x2) / 2, y0: Math.min(y1, y2), y1: Math.max(y1, y2), w: lw, color: gs.stroke });
          } else if (Math.hypot(x2 - x1, y2 - y1) >= 4) {
            out.diagCount++;
            out.diagLines.push({ x1, y1, x2, y2, w: lw, color: gs.stroke });
          }
        } else if (seg.kind === 'curve') {
          out.curveCount++;
        }
      }
      curPath = [];
    };

    const flatNums = (a) => {
      if (!a || !a.length) return [];
      if (a.length === 1 && a[0] && typeof a[0] === 'object' && typeof a[0].length === 'number') {
        return Array.from(a[0]);
      }
      return Array.from(a);
    };

    const parseColorArgs = (a, prev) => {
      if (!a || !a.length) return prev;
      if (typeof a[0] === 'string') return normColorArg(a[0]) || prev;
      if (typeof a[1] === 'string') return normColorArg(a[1]) || prev;
      const raw0 = a[0];
      const isByteArr = (typeof Uint8ClampedArray !== 'undefined' && raw0 instanceof Uint8ClampedArray) ||
        (typeof Uint8Array !== 'undefined' && raw0 instanceof Uint8Array);
      const nums = flatNums(a);
      if (nums.length >= 3 && typeof nums[0] === 'number') {
        const hasFrac = (nums[0] > 0 && nums[0] < 1) || (nums[1] > 0 && nums[1] < 1) || (nums[2] > 0 && nums[2] < 1);
        const scale = (!isByteArr && hasFrac) ? 255 : 1;
        return rgbToHex(nums[0] * scale, nums[1] * scale, nums[2] * scale);
      }
      return prev;
    };

    const flushDrawOp = (op) => {
      if (op === OPS.stroke || op === OPS.closeStroke) flushPath(true, false);
      else if (op === OPS.fill || op === OPS.eoFill) flushPath(false, true);
      else if (op === OPS.fillStroke || op === OPS.eoFillStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke) flushPath(true, true);
      else if (op === OPS.endPath) curPath = [];
      else flushPath(true, true);
    };

    const parseConstructPath = (args) => {
      // pdf.js v5 constructPath: [drawOpNumber, [Float32Array_of_DrawOPS], minMax]
      if (typeof args[0] === 'number') {
        const drawOp = args[0];
        const raw = args[1];
        const buf = (raw && raw.length === 1 && raw[0] && typeof raw[0].length === 'number') ? raw[0] : (raw || []);
        let i = 0, mx = 0, my = 0, sx = 0, sy = 0;
        while (i < buf.length) {
          const op = buf[i++];
          if (op === 0) { // DrawOPS.moveTo
            mx = sx = buf[i++];
            my = sy = buf[i++];
          } else if (op === 1) { // DrawOPS.lineTo
            const nx = buf[i++], ny = buf[i++];
            if (Math.hypot(nx - mx, ny - my) > 0.25) {
              curPath.push({ kind: 'line', x1: mx, y1: my, x2: nx, y2: ny });
            }
            mx = nx; my = ny;
          } else if (op === 2) { // DrawOPS.curveTo
            curPath.push({ kind: 'curve' });
            i += 4;
            mx = buf[i++]; my = buf[i++];
          } else if (op === 3) { // DrawOPS.quadraticCurveTo
            curPath.push({ kind: 'curve' });
            i += 2;
            mx = buf[i++]; my = buf[i++];
          } else if (op === 4) { // DrawOPS.closePath
            if (Math.hypot(mx - sx, my - sy) > 0.5) {
              curPath.push({ kind: 'line', x1: mx, y1: my, x2: sx, y2: sy });
            }
            mx = sx; my = sy;
          } else {
            break;
          }
        }
        flushDrawOp(drawOp);
        return;
      }

      // pdf.js v3/v4 constructPath: [ops[], coords[], minMax]
      const ops = args[0] || [];
      const coords = args[1] || [];
      let ci = 0, mx = 0, my = 0, sx = 0, sy = 0;
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (op === OPS.moveTo) {
          mx = sx = coords[ci++];
          my = sy = coords[ci++];
        } else if (op === OPS.lineTo) {
          const nx = coords[ci++], ny = coords[ci++];
          curPath.push({ kind: 'line', x1: mx, y1: my, x2: nx, y2: ny });
          mx = nx; my = ny;
        } else if (op === OPS.curveTo) {
          curPath.push({ kind: 'curve' });
          ci += 4;
          mx = coords[ci++]; my = coords[ci++];
        } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
          curPath.push({ kind: 'curve' });
          ci += 2;
          mx = coords[ci++]; my = coords[ci++];
        } else if (op === OPS.closePath) {
          if (Math.hypot(mx - sx, my - sy) > 0.5) {
            curPath.push({ kind: 'line', x1: mx, y1: my, x2: sx, y2: sy });
          }
          mx = sx; my = sy;
        } else if (op === OPS.rectangle) {
          const rx = coords[ci++], ry = coords[ci++], rw = coords[ci++], rh = coords[ci++];
          curPath.push({ kind: 'rect', x: rx, y: ry, w: rw, h: rh });
        }
      }
    };

    const fns = opList.fnArray;
    const argsList = opList.argsArray;
    const pendingImgPromises = [];

    for (let i = 0; i < fns.length; i++) {
      const fn = fns[i];
      const args = argsList[i] || [];

      if (fn === OPS.save) {
        stack.push(cloneGs(gs));
      } else if (fn === OPS.restore) {
        if (stack.length) gs = stack.pop();
      } else if (fn === OPS.transform) {
        const m = flatNums(args);
        if (m.length >= 6) gs.ctm = mulMat(gs.ctm, m.slice(0, 6));
      } else if (fn === OPS.setLineWidth) {
        gs.lw = args[0] || 1;
      } else if (fn === OPS.setFillRGBColor) {
        gs.fill = parseColorArgs(args, gs.fill);
      } else if (fn === OPS.setStrokeRGBColor) {
        gs.stroke = parseColorArgs(args, gs.stroke);
      } else if (fn === OPS.setFillGray) {
        const g = Math.max(0, Math.min(1, args[0] ?? 0)) * 255;
        gs.fill = rgbToHex(g, g, g);
      } else if (fn === OPS.setStrokeGray) {
        const g = Math.max(0, Math.min(1, args[0] ?? 0)) * 255;
        gs.stroke = rgbToHex(g, g, g);
      } else if (fn === OPS.setFillCMYKColor) {
        const nums = flatNums(args);
        gs.fill = cmykToRgbHex(nums[0] || 0, nums[1] || 0, nums[2] || 0, nums[3] || 0);
      } else if (fn === OPS.setStrokeCMYKColor) {
        const nums = flatNums(args);
        gs.stroke = cmykToRgbHex(nums[0] || 0, nums[1] || 0, nums[2] || 0, nums[3] || 0);
      } else if (fn === OPS.setFillColor || fn === OPS.setFillColorN) {
        if (typeof args[0] === 'string') gs.fill = normColorArg(args[0]) || gs.fill;
        else {
          const nums = flatNums(args);
          if (nums.length === 1 && typeof nums[0] === 'number') {
            const g = nums[0] * 255;
            gs.fill = rgbToHex(g, g, g);
          } else if (nums.length === 3) {
            gs.fill = parseColorArgs(nums, gs.fill);
          } else if (nums.length === 4) {
            gs.fill = cmykToRgbHex(nums[0], nums[1], nums[2], nums[3]);
          }
        }
      } else if (fn === OPS.setStrokeColor || fn === OPS.setStrokeColorN) {
        if (typeof args[0] === 'string') gs.stroke = normColorArg(args[0]) || gs.stroke;
        else {
          const nums = flatNums(args);
          if (nums.length >= 3) gs.stroke = parseColorArgs(nums, gs.stroke);
        }
      } else if (fn === OPS.beginText) {
        gs.tm = [1, 0, 0, 1, 0, 0];
        gs.tlm = [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.setTextMatrix) {
        const m = flatNums(args);
        if (m.length >= 6) {
          gs.tm = m.slice(0, 6);
          gs.tlm = m.slice(0, 6);
        }
      } else if (fn === OPS.moveText) {
        const m = [1, 0, 0, 1, args[0] || 0, args[1] || 0];
        gs.tlm = mulMat(gs.tlm, m);
        gs.tm = gs.tlm.slice();
      } else if (fn === OPS.setLeadingMoveText) {
        gs.leading = -(args[1] || 0);
        const m = [1, 0, 0, 1, args[0] || 0, args[1] || 0];
        gs.tlm = mulMat(gs.tlm, m);
        gs.tm = gs.tlm.slice();
      } else if (fn === OPS.nextLine) {
        const m = [1, 0, 0, 1, 0, -gs.leading];
        gs.tlm = mulMat(gs.tlm, m);
        gs.tm = gs.tlm.slice();
      } else if (fn === OPS.setLeading) {
        gs.leading = args[0] || 0;
      } else if (fn === OPS.setCharSpacing) {
        gs.charSpace = args[0] || 0;
      } else if (fn === OPS.setWordSpacing) {
        gs.wordSpace = args[0] || 0;
      } else if (fn === OPS.setHScale) {
        gs.textScale = args[0] || 100;
      } else if (fn === OPS.setTextRenderingMode) {
        gs.renderMode = args[0] || 0;
      } else if (fn === OPS.setGState) {
        const pairs = args[0] || [];
        for (const kv of pairs) {
          if (Array.isArray(kv)) {
            if (kv[0] === 'ca' && typeof kv[1] === 'number') {
              gs.fillAlpha = kv[1];
              if (kv[1] < 0.99) out.alphaCount++;
            } else if ((kv[0] === 'CA' && typeof kv[1] === 'number' && kv[1] < 0.99) || kv[0] === 'SMask') {
              out.alphaCount++;
            }
          }
        }
      } else if (fn === OPS.setDash) {
        const dashArr = args[0];
        if (dashArr && dashArr.length) out.dashCount++;
      } else if (fn === OPS.shadingFill) {
        out.shadingCount++;
      } else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(cloneGs(gs));
        const fm = flatNums(args[0]);
        if (fm.length >= 6) gs.ctm = mulMat(gs.ctm, fm.slice(0, 6));
        out.formCount++;
      } else if (fn === OPS.paintFormXObjectEnd) {
        if (stack.length) gs = stack.pop();
      } else if (fn === OPS.setFont) {
        gs.fontKey = typeof args[0] === 'string' ? args[0] : gs.fontKey;
        gs.fontSize = args[1] || gs.fontSize;
      } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
        const full = mulMat(gs.ctm, gs.tm);
        const effSz = Math.hypot(full[0], full[1]) || gs.fontSize || 11;
        const glyphs = args[0] || [];
        let txt = '';
        let advEm = 0;
        for (const g of glyphs) {
          if (typeof g === 'number') {
            advEm -= g / 1000;
          } else if (g && typeof g === 'object') {
            if (g.unicode) txt += g.unicode;
            advEm += typeof g.width === 'number' ? (g.width > 12 ? g.width / 1000 : g.width) : 0.65;
          }
        }
        if (txt.trim()) {
          const spanW = Math.max(txt.length * effSz * 1.1, advEm * effSz + effSz);
          out.textEvents.push({
            x: full[4],
            y: full[5],
            spanW,
            text: txt,
            color: gs.fill,
            strokeColor: gs.stroke,
            alpha: gs.fillAlpha,
            renderMode: gs.renderMode,
            charSpace: gs.charSpace
          });
        }
      } else if (fn === OPS.constructPath) {
        parseConstructPath(args);
      } else if (fn === OPS.rectangle) {
        curPath.push({ kind: 'rect', x: args[0], y: args[1], w: args[2], h: args[3] });
      } else if (fn === OPS.stroke || fn === OPS.closeStroke) {
        flushPath(true, false);
      } else if (fn === OPS.fill || fn === OPS.eoFill) {
        flushPath(false, true);
      } else if (fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) {
        flushPath(true, true);
      } else if (fn === OPS.endPath) {
        curPath = [];
      } else if (fn === OPS.paintImageXObject || fn === OPS.paintImageMaskXObject) {
        if (opts && opts.skipImages) continue;
        const imgName = args[0];
        const [ox, oy] = applyPt(gs.ctm, 0, 0);
        const [x1, y1] = applyPt(gs.ctm, 1, 1);
        const [hx, hy] = applyPt(gs.ctm, 1, 0);
        const [vx, vy] = applyPt(gs.ctm, 0, 1);
        const minX = Math.min(ox, x1, hx, vx);
        const maxX = Math.max(ox, x1, hx, vx);
        const minY = Math.min(oy, y1, hy, vy);
        const maxY = Math.max(oy, y1, hy, vy);
        const flipH = hx < ox - 1e-3;
        const flipV = vy < oy - 1e-3;
        const w = maxX - minX, h = maxY - minY;
        if (w >= 28 && h >= 14) {
          out.ocrImageBoxes.push({ x: minX, y: minY, w, h, top: pageH - maxY, bottom: pageH - minY });
        }
        if (w >= 8 && h >= 8 && !(w > pageW * 0.94 && h > pageH * 0.94)) {
          const ctmSnap = { x: minX, y: minY, w, h, top: pageH - maxY, bottom: pageH - minY, flipH, flipV };
          const imgCache = opts && opts.imgCache;
          const cacheKey = (typeof imgName === 'string' && imgName.startsWith('g_')) ? ('g:' + imgName) : null;
          pendingImgPromises.push((async () => {
            if (imgCache && cacheKey && imgCache.has(cacheKey)) {
              const cachedExt = await imgCache.get(cacheKey);
              if (cachedExt) out.images.push({ ...ctmSnap, ...cachedExt });
              return;
            }
            const job = (async () => {
              const waitStoreObj = (store) => new Promise((res) => {
                try {
                  if (!store) return res(null);
                  if (store.has(imgName)) return res(store.get(imgName));
                  let settled = false;
                  const tm = setTimeout(() => { if (!settled) { settled = true; res(null); } }, 900);
                  store.get(imgName, (val) => {
                    if (!settled) { settled = true; clearTimeout(tm); res(val); }
                  });
                } catch { res(null); }
              });
              let obj = null;
              if (typeof imgName === 'string' && imgName.startsWith('g_')) {
                obj = await waitStoreObj(page.commonObjs);
              } else {
                obj = await waitStoreObj(page.objs);
                if (!obj) obj = await waitStoreObj(page.commonObjs);
              }
              return await extractImageFromPdfObj(obj, opts);
            })();
            if (imgCache && cacheKey) imgCache.set(cacheKey, job);
            const ext = await job;
            if (ext) out.images.push({ ...ctmSnap, ...ext });
          })());
        }
      } else if (fn === OPS.paintInlineImageXObject) {
        if (opts && opts.skipImages) continue;
        const imgData = args[0];
        const [x0, y0] = applyPt(gs.ctm, 0, 0);
        const [x1, y1] = applyPt(gs.ctm, 1, 1);
        const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
        const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
        const w = maxX - minX, h = maxY - minY;
        if (w >= 28 && h >= 14) {
          out.ocrImageBoxes.push({ x: minX, y: minY, w, h, top: pageH - maxY, bottom: pageH - minY });
        }
        if (w >= 8 && h >= 8 && !(w > pageW * 0.94 && h > pageH * 0.94)) {
          pendingImgPromises.push((async () => {
            const ext = await extractImageFromPdfObj(imgData, opts);
            if (ext) out.images.push({ x: minX, y: minY, w, h, top: pageH - maxY, bottom: pageH - minY, ...ext });
          })());
        }
      }
    }
    if (pendingImgPromises.length) await Promise.all(pendingImgPromises);
    return out;
  }

  /**
   * Robust foreground color & OCR font-family estimation from dominant interior background clustering
   * so text near white borders, colored cards, stripes, or dark banners never mis-samples border halos as #ffffff.
   */
  function sampleCanvasTextColor(ctx, pageH, x, y, w, sz, scale) {
    try {
      const CW = ctx.canvas.width, CH = ctx.canvas.height;
      const px = Math.max(0, Math.floor(x * scale));
      const py = Math.max(0, Math.floor((pageH - y - sz * 0.85) * scale));
      const pw = Math.max(2, Math.min(CW - px, Math.ceil(w * scale)));
      const ph = Math.max(2, Math.min(CH - py, Math.ceil(sz * 1.05 * scale)));
      if (pw <= 0 || ph <= 0) return '#000000';
      const padX = Math.min(px, 2), padY = Math.min(py, 2);
      const sx0 = px - padX, sy0 = py - padY;
      const sw0 = Math.min(CW - sx0, pw + padX * 2), sh0 = Math.min(CH - sy0, ph + padY * 2);
      const d = ctx.getImageData(sx0, sy0, sw0, sh0).data;

      const ix0 = padX, ix1 = Math.min(sw0, padX + pw);
      const iy0 = padY, iy1 = Math.min(sh0, padY + ph);

      // 1. Collect interior low-edge-energy background pixels (excludes bold glyph strokes & sharp outer banner borders)
      const bgBuckets = new Map();
      const addBg = (r, g, b, weight = 1) => {
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        let bk = bgBuckets.get(key);
        if (!bk) { bk = { cnt: 0, sr: 0, sg: 0, sb: 0 }; bgBuckets.set(key, bk); }
        bk.cnt += weight; bk.sr += r * weight; bk.sg += g * weight; bk.sb += b * weight;
      };
      // Include perimeter collar (left/right mid-height + top/bottom 1px), weighted modestly
      for (let xx = 0; xx < sw0; xx++) {
        let o = xx * 4; addBg(d[o], d[o + 1], d[o + 2], 1);
        o = ((sh0 - 1) * sw0 + xx) * 4; addBg(d[o], d[o + 1], d[o + 2], 1);
      }
      for (let yy = Math.floor(sh0 * 0.2); yy < Math.ceil(sh0 * 0.8); yy++) {
        let o = (yy * sw0) * 4; addBg(d[o], d[o + 1], d[o + 2], 2);
        o = (yy * sw0 + sw0 - 1) * 4; addBg(d[o], d[o + 1], d[o + 2], 2);
      }
      // Identify quiet inter-word/inter-letter columns inside [ix0..ix1] where color stays nearly constant vertically
      for (let xx = ix0; xx < ix1; xx += Math.max(1, Math.floor((ix1 - ix0) / 80))) {
        let minL = 255, maxL = 0;
        for (let yy = iy0; yy < iy1; yy++) {
          const o = (yy * sw0 + xx) * 4;
          const l = (d[o] * 299 + d[o + 1] * 587 + d[o + 2] * 114) * 0.001;
          if (l < minL) minL = l;
          if (l > maxL) maxL = l;
        }
        if (maxL - minL < 22) {
          for (let yy = iy0; yy < iy1; yy++) {
            const o = (yy * sw0 + xx) * 4;
            addBg(d[o], d[o + 1], d[o + 2], 2);
          }
        }
      }
      let bestBg = null;
      for (const bk of bgBuckets.values()) {
        if (!bestBg || bk.cnt > bestBg.cnt) bestBg = bk;
      }
      const bg = bestBg ? [bestBg.sr / bestBg.cnt, bestBg.sg / bestBg.cnt, bestBg.sb / bestBg.cnt] : [255, 255, 255];

      // 2. Cluster foreground stroke pixels inside [ix0..ix1, iy0..iy1] separated from bg
      const fgBuckets = new Map();
      const fgPix = [];
      for (let yy = iy0; yy < iy1; yy++) {
        for (let xx = ix0; xx < ix1; xx++) {
          const o = (yy * sw0 + xx) * 4;
          const r = d[o], g = d[o + 1], b = d[o + 2];
          const dist2 = (r - bg[0]) ** 2 + (g - bg[1]) ** 2 + (b - bg[2]) ** 2;
          if (dist2 > 750) {
            const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
            let bk = fgBuckets.get(key);
            if (!bk) { bk = { cnt: 0, sr: 0, sg: 0, sb: 0, dist2Sum: 0 }; fgBuckets.set(key, bk); }
            bk.cnt++; bk.sr += r; bk.sg += g; bk.sb += b; bk.dist2Sum += dist2;
            fgPix.push({ r, g, b, dist2 });
          }
        }
      }
      if (!fgPix.length) {
        const bgLum = bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114;
        return bgLum < 128 ? '#ffffff' : '#111111';
      }
      let topFg = null, topScore = -1;
      for (const bk of fgBuckets.values()) {
        const avgD = Math.sqrt(bk.dist2Sum / bk.cnt);
        // Prioritize genuine high-contrast text strokes over subtle multi-tone background stripes/gradients
        const sc = avgD * avgD * Math.min(18, Math.sqrt(bk.cnt));
        if (sc > topScore) { topScore = sc; topFg = bk; }
      }
      if (!topFg) return '#000000';
      const cR = topFg.sr / topFg.cnt, cG = topFg.sg / topFg.cnt, cB = topFg.sb / topFg.cnt;
      const near = fgPix.filter((p) => (p.r - cR) ** 2 + (p.g - cG) ** 2 + (p.b - cB) ** 2 <= 4200);
      if (!near.length) return rgbToHex(cR, cG, cB);
      near.sort((a, b) => b.dist2 - a.dist2);
      const take = Math.max(1, Math.ceil(near.length * 0.45));
      let sr = 0, sg = 0, sb = 0;
      for (let i = 0; i < take; i++) { sr += near[i].r; sg += near[i].g; sb += near[i].b; }
      return rgbToHex(sr / take, sg / take, sb / take);
    } catch {
      return '#000000';
    }
  }

  function detectOcrFontFamily(ctx, x0, yTop, w, h, scale, fgHex, textStr) {
    try {
      const px = Math.max(0, Math.floor(x0 * scale));
      const py = Math.max(0, Math.floor(yTop * scale));
      const pw = Math.max(8, Math.min(ctx.canvas.width - px, Math.ceil(Math.min(w, 240) * scale)));
      const ph = Math.max(8, Math.min(ctx.canvas.height - py, Math.ceil(h * scale)));
      if (pw < 12 || ph < 8) return 'Arial';
      const d = ctx.getImageData(px, py, pw, ph).data;
      const hm = String(fgHex || '#111111').match(/^#?([0-9a-f]{6})$/i);
      const hv = hm ? parseInt(hm[1], 16) : 0x111111;
      const fr = (hv >> 16) & 255, fg = (hv >> 8) & 255, fb = hv & 255;

      // Measure horizontal foreground span lengths across separated glyphs to detect fixed-pitch monospace
      const colInk = new Uint16Array(pw);
      for (let yy = 0; yy < ph; yy++) {
        for (let xx = 0; xx < pw; xx++) {
          const o = (yy * pw + xx) * 4;
          if ((d[o] - fr) ** 2 + (d[o + 1] - fg) ** 2 + (d[o + 2] - fb) ** 2 < 6400) colInk[xx]++;
        }
      }
      const glyphWidths = [];
      let inG = false, gStart = 0;
      for (let xx = 0; xx < pw; xx++) {
        if (colInk[xx] > 0 && !inG) { inG = true; gStart = xx; }
        else if (colInk[xx] === 0 && inG) { inG = false; if (xx - gStart >= 2) glyphWidths.push(xx - gStart); }
      }
      if (glyphWidths.length >= 6 && (textStr || '').length >= 6) {
        const mean = glyphWidths.reduce((s, v) => s + v, 0) / glyphWidths.length;
        const std = Math.sqrt(glyphWidths.reduce((s, v) => s + (v - mean) ** 2, 0) / glyphWidths.length);
        if (mean >= 4 && std / mean < 0.22 && /[il1]/.test(textStr)) return 'Courier New';
      }
      // Check crisp horizontal baseline foot flares (serifs) in bottom 2 rows above baseline
      let serifHits = 0, stemHits = 0;
      const footY = Math.max(1, Math.min(ph - 2, Math.round(ph * 0.78)));
      for (let xx = 1; xx < pw - 1; xx++) {
        const isInk = (yy) => {
          const o = (yy * pw + xx) * 4;
          return (d[o] - fr) ** 2 + (d[o + 1] - fg) ** 2 + (d[o + 2] - fb) ** 2 < 6400;
        };
        if (isInk(Math.round(ph * 0.5)) && isInk(footY)) {
          stemHits++;
          const oL = (footY * pw + (xx - 1)) * 4, oR = (footY * pw + (xx + 1)) * 4;
          const oML = (Math.round(ph * 0.5) * pw + (xx - 1)) * 4;
          if (((d[oL] - fr) ** 2 + (d[oL + 1] - fg) ** 2 + (d[oL + 2] - fb) ** 2 < 6400 ||
            (d[oR] - fr) ** 2 + (d[oR + 1] - fg) ** 2 + (d[oR + 2] - fb) ** 2 < 6400) &&
            (d[oML] - fr) ** 2 + (d[oML + 1] - fg) ** 2 + (d[oML + 2] - fb) ** 2 > 8000) {
            serifHits++;
          }
        }
      }
      if (stemHits >= 12 && serifHits / stemHits > 0.34) return 'Times New Roman';
      return 'Arial';
    } catch { return 'Arial'; }
  }

  function estimateOcrGlyphWeight(ctx, pageH, x0, yBot, w, sz, scale, fgHex) {
    try {
      const px = Math.max(0, Math.floor(x0 * scale));
      const py = Math.max(0, Math.floor(yBot * scale - sz * 1.15 * scale) - 1);
      const pw = Math.max(4, Math.min(ctx.canvas.width - px, Math.ceil(Math.min(w, 240) * scale)));
      const ph = Math.max(4, Math.min(ctx.canvas.height - py, Math.ceil(sz * 1.2 * scale) + 2));
      if (pw < 4 || ph < 4) return 400;
      const d = ctx.getImageData(px, py, pw, ph).data;
      const hm = String(fgHex || '#111111').match(/^#?([0-9a-f]{6})$/i);
      const hv = hm ? parseInt(hm[1], 16) : 0x111111;
      const fr = (hv >> 16) & 255, fg = (hv >> 8) & 255, fb = hv & 255;
      const prs = [], pgs = [], pbs = [];
      for (let xx = 0; xx < pw; xx++) {
        let o = xx * 4; prs.push(d[o]); pgs.push(d[o + 1]); pbs.push(d[o + 2]);
        o = ((ph - 1) * pw + xx) * 4; prs.push(d[o]); pgs.push(d[o + 1]); pbs.push(d[o + 2]);
      }
      prs.sort((a, b) => a - b); pgs.sort((a, b) => a - b); pbs.sort((a, b) => a - b);
      const mid = prs.length >> 1;
      const br = prs[mid] || 0, bg2 = pgs[mid] || 0, bb = pbs[mid] || 0;
      const mask = new Uint8Array(pw * ph);
      let fgCnt = 0, activeCols = 0, minR = ph, maxR = -1;
      for (let xx = 0; xx < pw; xx++) {
        let colFg = 0;
        for (let yy = 0; yy < ph; yy++) {
          const i = (yy * pw + xx) * 4;
          const df = (d[i] - fr) ** 2 + (d[i + 1] - fg) ** 2 + (d[i + 2] - fb) ** 2;
          const db = (d[i] - br) ** 2 + (d[i + 1] - bg2) ** 2 + (d[i + 2] - bb) ** 2;
          if (df < db * 0.7) {
            colFg++;
            mask[yy * pw + xx] = 1;
            if (yy < minR) minR = yy;
            if (yy > maxR) maxR = yy;
          }
        }
        if (colFg > 0) { activeCols++; fgCnt += colFg; }
      }
      if (activeCols < 3 || maxR <= minR) return 400;
      const tightH = maxR - minR + 1;
      const tightRatio = fgCnt / (activeCols * tightH);
      const runs = [];
      for (let yy = minR; yy <= maxR; yy++) {
        let run = 0;
        for (let xx = 0; xx < pw; xx++) {
          if (mask[yy * pw + xx]) run++;
          else if (run > 0) { runs.push(run); run = 0; }
        }
        if (run > 0) runs.push(run);
      }
      runs.sort((a, b) => a - b);
      const p40Stroke = runs.length ? runs[Math.floor(runs.length * 0.4)] / tightH : 0;
      const score = tightRatio * 0.65 + p40Stroke * 1.15;
      if (score >= 0.56 || tightRatio >= 0.53) return 700;
      if (score >= 0.49 || tightRatio >= 0.48) return 600;
      if (score >= 0.44) return 500;
      return 400;
    } catch { return 400; }
  }

  function matchItemToEvents(item, ops, fallbackCtx, pageH, rastScale) {
    const tx = item.transform[4], ty = item.transform[5];
    const sz = Math.hypot(item.transform[0], item.transform[1]) || 11;
    let best = null, bd = 1e9;
    const strHead = (item.str || '').trim().slice(0, 6);
    for (const ev of ops.textEvents) {
      const dy = Math.abs(ev.y - ty);
      const reachRight = Math.max(sz * 2, (item.width || 10) + 12, (ev.spanW || 0) + 12);
      const inSpanX = tx >= ev.x - Math.max(sz, 8) && tx <= ev.x + reachRight;
      if (dy < sz * 0.6 && inSpanX) {
        const dx = Math.abs(ev.x - tx);
        const insideSpan = tx >= ev.x - 4 && tx <= ev.x + (ev.spanW || 0) + 8;
        const hasStr = strHead && ev.text.includes(strHead);
        const bonus = hasStr ? -120 : (insideSpan ? -40 : 0);
        const hiddenPen = ev.renderMode === 3 ? 600 : 0;
        const dist = dy * 4 + (insideSpan ? dx * 0.15 : dx) + bonus + hiddenPen;
        if (dist < bd) {
          bd = dist;
          best = ev;
        }
      }
    }

    const hasExplicitColor = !!(best && best.color);
    let color = (best && best.color) || null;
    if (!color && fallbackCtx) {
      color = sampleCanvasTextColor(fallbackCtx, pageH, tx, ty, item.width || sz, sz, rastScale);
    }
    color = color || '#000000';
    const alpha = (best && typeof best.alpha === 'number') ? best.alpha : 1;
    const fauxBold = !!(best && best.renderMode === 2);
    const bestHasStr = !!(best && (!strHead || (best.text || '').includes(strHead)));
    const hiddenOcr = !!(best && best.renderMode === 3 && bestHasStr);
    const letterSpacing = (best && Math.abs(best.charSpace) > 0.05) ? +best.charSpace.toFixed(2) : 0;

    // Check underline and strikethrough matching this span x-range & y-baseline
    const x0 = tx, x1 = tx + (item.width || 0);
    let underline = false, strikethrough = false;
    for (const hl of ops.hLines) {
      const ov = Math.min(x1, hl.x1) - Math.max(x0, hl.x0);
      if (ov < Math.min(x1 - x0, hl.x1 - hl.x0) * 0.55 || ov < 4) continue;
      if (hl.y >= ty - sz * 0.28 && hl.y <= ty + sz * 0.06 && hl.w <= sz * 0.22) {
        underline = true;
        hl._used = true;
      } else if (hl.y >= ty + sz * 0.16 && hl.y <= ty + sz * 0.52 && hl.w <= sz * 0.2) {
        strikethrough = true;
        hl._used = true;
      }
    }

    // Check highlight fill rect behind this item
    let highlight = null;
    for (const r of ops.fillRects) {
      if (r.color === '#ffffff') continue;
      const ovX = Math.min(x1, r.x + r.w) - Math.max(x0, r.x);
      const ovY = Math.min(ty + sz * 0.85, r.y + r.h) - Math.max(ty - sz * 0.25, r.y);
      if (ovX > (x1 - x0) * 0.5 && ovY > sz * 0.5 && r.h < sz * 2.2) {
        highlight = r.color;
        r._usedHighlight = true;
        break;
      }
    }

    return { color, hasExplicitColor, alpha, fauxBold, hiddenOcr, letterSpacing, underline, strikethrough, highlight };
  }

  function mergeAdjacentRuns(runs) {
    const out = [];
    for (const r of runs) {
      if (!r || !r.text) continue;
      const prev = out[out.length - 1];
      if (
        prev &&
        prev.fontFamily === r.fontFamily &&
        Math.abs(prev.fontSize - r.fontSize) < 0.25 &&
        prev.color === r.color &&
        prev.bold === r.bold &&
        prev.italic === r.italic &&
        prev.underline === r.underline &&
        prev.strikethrough === r.strikethrough &&
        (prev.highlight || null) === (r.highlight || null) &&
        Math.abs((prev.letterSpacing || 0) - (r.letterSpacing || 0)) < 0.05
      ) {
        prev.text += r.text;
      } else {
        out.push({ ...r });
      }
    }
    return out;
  }

  function buildLineRuns(its, page, styles, ops, fallbackCtx, pageH, rastScale) {
    const sorted = its.slice().sort((a, b) => a.transform[4] - b.transform[4]);
    const runs = [];
    let prevEnd = null;
    for (const it of sorted) {
      const s = (it.str || '').replace(/[\ue000-\uf8ff]/g, '•');
      if (!s) continue;
      const meta = resolveFontMeta(page, styles, it.fontName, it.transform);
      const sig = matchItemToEvents(it, ops, fallbackCtx, pageH, rastScale);
      const x = it.transform[4];
      if (prevEnd !== null) {
        const gap = x - prevEnd;
        if (gap > meta.fontSize * 0.16 && !/\s$/.test(runs.length ? runs[runs.length - 1].text : '') && !/^\s/.test(s)) {
          if (runs.length) runs[runs.length - 1].text += ' ';
        }
      }
      runs.push({
        text: s,
        fontFamily: meta.fontFamily,
        origFontName: meta.origFontName,
        fontSize: meta.fontSize,
        fontWeight: meta.fontWeight || (meta.bold || sig.fauxBold ? 700 : 400),
        horizontalScale: meta.horizontalScale || 1,
        color: sig.color,
        highlight: sig.highlight,
        bold: meta.bold || sig.fauxBold,
        italic: meta.italic,
        underline: sig.underline,
        strikethrough: sig.strikethrough,
        letterSpacing: sig.letterSpacing
      });
      prevEnd = x + (it.width || 0);
    }
    // Trim leading/trailing redundant spaces on line edges cleanly
    const merged = mergeAdjacentRuns(runs);
    if (merged.length) {
      merged[0].text = merged[0].text.replace(/^\s+/, '');
      merged[merged.length - 1].text = merged[merged.length - 1].text.replace(/\s+$/, '');
    }
    return merged.filter((r) => r.text.length > 0);
  }

  function runsText(runs) {
    return (runs || []).map((r) => r.text).join('');
  }

  function stripLeadingMarkerFromRuns(runs, markerLen) {
    let rem = markerLen;
    const out = [];
    for (const r of runs) {
      if (rem <= 0) {
        out.push({ ...r });
        continue;
      }
      if (r.text.length <= rem) {
        rem -= r.text.length;
      } else {
        out.push({ ...r, text: r.text.slice(rem) });
        rem = 0;
      }
    }
    if (out.length) out[0].text = out[0].text.replace(/^\s+/, '');
    return out.filter((r) => r.text.length > 0);
  }

  const BULLET_RE = /^([•▪◦‣⁃●○■□◆◇✓✔➢➤\-–\*])\s+/;
  const NUM_RE = /^((?:\(?\d+[.)]|\(?[a-zA-Z][.)]|[ivxlcdmIVXLCDM]+[.)]))\s+/;

  function detectListPrefix(runs) {
    const txt = runsText(runs);
    const bm = BULLET_RE.exec(txt);
    if (bm) {
      const cleaned = stripLeadingMarkerFromRuns(runs, bm[0].length);
      if (runsText(cleaned).trim()) {
        return {
          list: { type: 'bullet', marker: (bm[1] === '-' || bm[1] === '–' || bm[1] === '*') ? '•' : bm[1], level: 0, index: 1 },
          runs: cleaned
        };
      }
    }
    const nm = NUM_RE.exec(txt);
    if (nm && !/^\d{4}\s*[–-]/.test(txt)) {
      const cleaned = stripLeadingMarkerFromRuns(runs, nm[0].length);
      if (runsText(cleaned).trim()) {
        const nVal = parseInt(nm[1], 10);
        return {
          list: { type: 'number', marker: nm[1], level: 0, index: Number.isFinite(nVal) ? nVal : 1 },
          runs: cleaned
        };
      }
    }
    return { list: null, runs };
  }

  /**
   * Detects bordered tables from intersecting horizontal & vertical lines.
   */
  function detectBorderedTables(ops, items, pageW, pageH) {
    const hLines = ops.hLines.filter((l) => !l._used && l.x1 - l.x0 >= 25);
    const vLines = ops.vLines.filter((l) => l.y1 - l.y0 >= 14);
    if (hLines.length < 2 || vLines.length < 2) return [];

    // Cluster adjacent parallel lines into candidate grid components
    const tables = [];
    const usedH = new Set();

    // Find connected groups of overlapping hLines and vLines
    const intersects = (h, v) =>
      v.x >= h.x0 - 4 && v.x <= h.x1 + 4 && h.y >= v.y0 - 4 && h.y <= v.y1 + 4;

    for (let hi = 0; hi < hLines.length; hi++) {
      if (usedH.has(hi)) continue;
      const gh = new Set([hi]), gv = new Set();
      let changed = true;
      while (changed) {
        changed = false;
        for (const idx of gh) {
          const h = hLines[idx];
          for (let vi = 0; vi < vLines.length; vi++) {
            if (!gv.has(vi) && intersects(h, vLines[vi])) {
              gv.add(vi);
              changed = true;
            }
          }
        }
        for (const vidx of gv) {
          const v = vLines[vidx];
          for (let hj = 0; hj < hLines.length; hj++) {
            if (!gh.has(hj) && intersects(hLines[hj], v)) {
              gh.add(hj);
              changed = true;
            }
          }
        }
      }
      if (gh.size >= 2 && gv.size >= 2) {
        gh.forEach((x) => usedH.add(x));
        const xs = [...new Set([...gv].map((i) => Math.round(vLines[i].x)))].sort((a, b) => a - b);
        const ys = [...new Set([...gh].map((i) => Math.round(hLines[i].y)))].sort((a, b) => b - a);
        // Merge near-duplicate grid coords within 4pt
        const uniq = (arr) => {
          const res = [];
          for (const val of arr) {
            if (!res.length || Math.abs(res[res.length - 1] - val) > 4) res.push(val);
          }
          return res;
        };
        const gx = uniq(xs), gy = uniq(ys);
        if (gx.length >= 2 && gy.length >= 2) {
          const xMin = gx[0], xMax = gx[gx.length - 1];
          const yMax = gy[0], yMin = gy[gy.length - 1];
          const tableItems = items.filter((it) => {
            const cx = it.transform[4] + (it.width || 0) * 0.25;
            const cy = it.transform[5];
            return cx >= xMin - 3 && cx <= xMax + 3 && cy >= yMin - 4 && cy <= yMax + 4;
          });
          if (tableItems.length > 0 || (gx.length >= 3 && gy.length >= 3)) {
            gh.forEach((idx) => { hLines[idx]._used = true; });
            gv.forEach((idx) => { vLines[idx]._used = true; });
            const firstH = hLines[[...gh][0]];
            tables.push({
              x0: xMin, x1: xMax, yMin, yMax,
              gx, gy,
              borderColor: firstH.color || '#666666',
              borderWidth: Math.min(2, Math.max(0.5, firstH.w || 0.75))
            });
          }
        }
      }
    }
    return tables;
  }

  /**
   * Clusters raw text items into horizontal visual lines, splitting wide tab gaps into segments.
   */
  function clusterVisualLines(items) {
    const rawLines = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const y = it.transform[5];
      const sz = Math.hypot(it.transform[0], it.transform[1]) || 11;
      let line = rawLines.find((l) => Math.abs(l.y - y) < Math.max(2.5, sz * 0.28));
      if (!line) {
        line = { y, its: [], maxSz: sz };
        rawLines.push(line);
      }
      line.its.push(it);
      line.maxSz = Math.max(line.maxSz, sz);
    }
    rawLines.sort((a, b) => b.y - a.y);

    const outLines = [];
    for (const l of rawLines) {
      const sorted = l.its.slice().sort((a, b) => a.transform[4] - b.transform[4]);
      const segs = [];
      let cur = [];
      let prevEnd = null;
      for (const it of sorted) {
        const x = it.transform[4];
        const sz = Math.hypot(it.transform[0], it.transform[1]) || 11;
        // Wide gap splits line into separate segments (unless it's a bullet glyph followed by its text)
        const isBulletLead = cur.length === 1 && /^[•▪◦‣⁃●○\-–\ue000-\uf8ff]$/.test(cur[0].str.trim());
        if (prevEnd !== null && x - prevEnd > sz * 1.45 && !(isBulletLead && x - prevEnd < sz * 3.0)) {
          segs.push(cur);
          cur = [];
        }
        cur.push(it);
        prevEnd = x + (it.width || 0);
      }
      if (cur.length) segs.push(cur);
      outLines.push({ y: l.y, maxSz: l.maxSz, segs });
    }
    return outLines;
  }

  function makeParagraphFromLines(lineGroup, colLeft, colRight, pageLeft, pageRight, prevBotY) {
    const first = lineGroup[0];
    const last = lineGroup[lineGroup.length - 1];
    const sz = first.sz;
    let combinedRuns = [];
    for (let idx = 0; idx < lineGroup.length; idx++) {
      const ln = lineGroup[idx];
      if (idx > 0 && ln.runs.length && combinedRuns.length) {
        const prevT = combinedRuns[combinedRuns.length - 1].text;
        const nextT = ln.runs[0].text;
        if (!/\s$/.test(prevT) && !/^\s/.test(nextT)) {
          if (prevT.endsWith('-') && /^[a-z]/.test(nextT)) {
            // Keep hyphenated word wrap clean
          } else {
            combinedRuns[combinedRuns.length - 1].text += ' ';
          }
        }
      }
      combinedRuns.push(...ln.runs);
    }
    combinedRuns = mergeAdjacentRuns(combinedRuns);

    const listRes = detectListPrefix(combinedRuns);
    let runs = listRes.runs;
    const list = listRes.list;

    // Determine alignment & indentation
    const colW = Math.max(40, colRight - colLeft);
    let align = 'left';
    if (lineGroup.length === 1) {
      const centerLine = (first.x0 + first.x1) / 2;
      const centerPage = (pageLeft + pageRight) / 2;
      if (Math.abs(centerLine - centerPage) < sz * 1.8 && first.x0 - pageLeft > sz * 1.8 && pageRight - first.x1 > sz * 1.8) {
        align = 'center';
      } else if (Math.abs(first.x1 - pageRight) < sz * 1.6 && first.x0 > pageLeft + colW * 0.45) {
        align = 'right';
      }
    } else if (lineGroup.length >= 3) {
      const interior = lineGroup.slice(0, -1);
      const rightEdge = Math.max(...interior.map((l) => l.x1));
      const allFlushRight = interior.every((l) => Math.abs(l.x1 - rightEdge) < sz * 0.8);
      const allFlushLeft = interior.every((l) => Math.abs(l.x0 - first.x0) < sz * 0.8);
      if (allFlushLeft && allFlushRight && rightEdge - first.x0 > colW * 0.72) {
        align = 'justify';
      }
    }

    let indentLeft = 0;
    let indentFirst = 0;
    if (align === 'left' || align === 'justify') {
      if (list) {
        const restX = lineGroup.length > 1 ? lineGroup[1].x0 : first.x0 + sz * 1.1;
        indentLeft = Math.max(0, Math.round(restX - colLeft));
        indentFirst = Math.round(first.x0 - restX);
      } else {
        const bodyX = lineGroup.length > 1 ? lineGroup[1].x0 : first.x0;
        indentLeft = Math.max(0, Math.round(bodyX - colLeft));
        indentFirst = Math.round(first.x0 - bodyX);
      }
    }

    let lineSpacing = 1.2;
    if (lineGroup.length > 1) {
      const avgPitch = (first.y - last.y) / (lineGroup.length - 1);
      lineSpacing = Math.max(1.0, Math.min(2.2, +(avgPitch / Math.max(6, sz)).toFixed(2)));
    }

    let spaceBefore = 0;
    if (prevBotY != null) {
      const gap = prevBotY - (first.y + sz * 0.9);
      if (gap > sz * 0.35) {
        spaceBefore = Math.min(36, Math.round(gap));
      }
    }

    const r0 = runs[0] || { fontSize: sz, bold: false };
    const isHeading = !list && lineGroup.length <= 2 && (r0.fontSize >= 13.5 || (r0.bold && runsText(runs).length < 70 && spaceBefore >= 4));

    return {
      id: uid('p'),
      kind: 'paragraph',
      headingLevel: isHeading ? (r0.fontSize >= 17 ? 1 : 2) : 0,
      align,
      indentLeft,
      indentFirst,
      indentRight: 0,
      spaceBefore,
      spaceAfter: isHeading ? 4 : 6,
      lineSpacing,
      list,
      isOcr: false,
      borderBottom: null,
      runs: runs.length ? runs : [{ text: '', fontFamily: 'Arial', fontSize: 11, color: '#000000', bold: false, italic: false, underline: false, strikethrough: false, highlight: null, letterSpacing: 0 }]
    };
  }

  /**
   * Converts a region of visual lines (and optional inline rules/images) into structured Flow Blocks.
   */
  function linesToBlocks(segLines, page, styles, ops, fallbackCtx, pageW, pageH, rastScale, colLeft, colRight, extraHLinePool) {
    const blocks = [];
    // Build typed line segments
    const builtLines = segLines.map((l) => {
      const segObjs = l.segs.map((its) => {
        const sorted = its.slice().sort((a, b) => a.transform[4] - b.transform[4]);
        const x0 = sorted[0].transform[4];
        const last = sorted[sorted.length - 1];
        const x1 = last.transform[4] + (last.width || 0);
        const sz = Math.max(...sorted.map((it) => Math.hypot(it.transform[0], it.transform[1]) || 11));
        const runs = buildLineRuns(sorted, page, styles, ops, fallbackCtx, pageH, rastScale);
        return { y: l.y, x0, x1, sz, runs };
      }).filter((s) => s.runs.length > 0);
      return { y: l.y, maxSz: l.maxSz, segs: segObjs };
    }).filter((l) => l.segs.length > 0);

    // Build flow elements sorted top-to-bottom (including standalone horizontal rules)
    const rules = (extraHLinePool || []).filter((hl) => !hl._used && hl.x1 - hl.x0 > (colRight - colLeft) * 0.35 && hl.x0 >= colLeft - 12 && hl.x1 <= colRight + 12);

    const canMergePara = (grp, seg) => {
      const last = grp[grp.length - 1];
      if (Math.abs(seg.sz - last.sz) > 1.5) return false;
      const pitch = last.y - seg.y;
      if (pitch < seg.sz * 0.75 || pitch > seg.sz * 2.05) return false;
      // Don't merge across horizontal rules sitting between last and seg
      if (rules.some((hl) => hl.y < last.y - 1 && hl.y > seg.y + 1)) return false;
      const txt = runsText(seg.runs);
      if (BULLET_RE.test(txt) || NUM_RE.test(txt)) return false;
      const tol = Math.max(6, seg.sz * 0.85);
      const first = grp[0];
      const matchesX = Math.abs(seg.x0 - last.x0) <= tol || (grp.length === 1 && Math.abs(seg.x0 - first.x0) < seg.sz * 3.5);
      if (!matchesX) return false;
      // Check if previous line ended significantly short (like a heading or short line)
      const colW = colRight - colLeft;
      const lastFill = last.x1 - last.x0;
      const prevTxt = runsText(last.runs);
      const firstWord = txt.split(/\s+/)[0] || '';
      const estFirstW = (seg.x1 - seg.x0) * (firstWord.length / Math.max(1, txt.length));
      if (last.x1 + estFirstW + seg.sz * 0.3 < colRight - Math.max(18, colW * 0.12) && /[.!?:]$/.test(prevTxt)) {
        return false;
      }
      if (lastFill < colW * 0.55 && grp.length === 1 && seg.x1 - seg.x0 < colW * 0.55) {
        // Two consecutive short lines (e.g. name + subtitle, or title + affiliation) shouldn't merge!
        return false;
      }
      return true;
    };

    let curGroup = null;
    let prevBotY = null;
    let i = 0;

    const flushGroup = () => {
      if (!curGroup || !curGroup.length) return;
      const p = makeParagraphFromLines(curGroup, colLeft, colRight, colLeft, colRight, prevBotY);
      const lastL = curGroup[curGroup.length - 1];
      // Attach any horizontal divider immediately under this single-line heading
      const ruleUnder = rules.find((hl) => !hl._emitted && hl.y <= lastL.y + 2 && hl.y >= lastL.y - lastL.sz * 0.85 && (curGroup.length === 1 || hl.x1 - hl.x0 > (colRight - colLeft) * 0.5));
      if (ruleUnder && p.headingLevel > 0) {
        p.borderBottom = { color: ruleUnder.color || '#333333', width: Math.max(0.75, Math.min(2.5, ruleUnder.w || 1)) };
        ruleUnder._emitted = true;
      }
      blocks.push(p);
      prevBotY = lastL.y - lastL.sz * 0.3;
      curGroup = null;
    };

    while (i < builtLines.length) {
      const ln = builtLines[i];

      // Emit any unused horizontal rule above this line
      for (const hl of rules) {
        if (!hl._emitted && hl.y > ln.y + ln.maxSz * 0.9) {
          flushGroup();
          blocks.push({
            id: uid('rule'),
            kind: 'rule',
            color: hl.color || '#333333',
            thickness: Math.max(0.75, Math.min(3, hl.w || 1)),
            widthPct: Math.min(100, Math.round(((hl.x1 - hl.x0) / Math.max(40, colRight - colLeft)) * 100)),
            spaceBefore: 4,
            spaceAfter: 6
          });
          hl._emitted = true;
          prevBotY = hl.y;
        }
      }

      if (ln.segs.length === 1) {
        const seg = ln.segs[0];
        if (curGroup && canMergePara(curGroup, seg)) {
          curGroup.push(seg);
        } else {
          flushGroup();
          curGroup = [seg];
        }
        i++;
      } else {
        flushGroup();
        // Multiple horizontal segments on the same line:
        // Case A: 2 segments where left + right sit near opposite margins (e.g. Resume "Company ... 2022 - Present")
        // OR Case B: Multi-row borderless table!
        let j = i + 1;
        while (j < builtLines.length && builtLines[j].segs.length >= 2 && (builtLines[j - 1].y - builtLines[j].y) < builtLines[j].maxSz * 2.8) {
          j++;
        }
        const rowSlice = builtLines.slice(i, j);
        if (rowSlice.length >= 2) {
          // Build borderless aligned table!
          const maxCols = Math.max(...rowSlice.map((r) => r.segs.length));
          const colW = Math.max(40, colRight - colLeft);
          const colWidths = [];
          for (let c = 0; c < maxCols; c++) {
            colWidths.push(Math.round(colW / maxCols));
          }
          const rows = rowSlice.map((r) => ({
            cells: Array.from({ length: maxCols }, (_, ci) => {
              const s = r.segs[ci];
              const isLastRight = ci === maxCols - 1 && s && Math.abs(s.x1 - colRight) < s.sz * 2.0 && s.x0 > colLeft + colW * 0.55;
              return {
                bgColor: null,
                valign: 'top',
                padding: { top: 2, right: 4, bottom: 2, left: 2 },
                paragraphs: [{
                  id: uid('cp'),
                  kind: 'paragraph',
                  headingLevel: 0,
                  align: isLastRight ? 'right' : 'left',
                  indentLeft: 0,
                  indentFirst: 0,
                  indentRight: 0,
                  spaceBefore: 0,
                  spaceAfter: 2,
                  lineSpacing: 1.15,
                  list: null,
                  isOcr: false,
                  runs: s ? s.runs : [{ text: '', fontFamily: 'Arial', fontSize: 11, color: '#000000', bold: false, italic: false, underline: false, strikethrough: false, highlight: null, letterSpacing: 0 }]
                }]
              };
            })
          }));
          blocks.push({
            id: uid('tbl'),
            kind: 'table',
            borderColor: 'transparent',
            borderWidth: 0,
            borderless: true,
            colWidths,
            spaceBefore: 3,
            spaceAfter: 3,
            rows
          });
          const lastRow = rowSlice[rowSlice.length - 1];
          prevBotY = lastRow.y - lastRow.maxSz * 0.3;
          i = j;
        } else {
          // Single split row (e.g., Title on left + Date on right, or Label: Value)
          const segs = ln.segs;
          const colW = Math.max(40, colRight - colLeft);
          const isLeftRightPair = segs.length === 2 && segs[1].x1 > colLeft + colW * 0.68 && segs[0].x1 < segs[1].x0 - segs[0].sz * 1.5;
          if (isLeftRightPair) {
            const rightW = Math.max(60, Math.round(segs[1].x1 - segs[1].x0 + 24));
            const leftW = Math.max(80, Math.round(colW - rightW));
            blocks.push({
              id: uid('tbl'),
              kind: 'table',
              borderColor: 'transparent',
              borderWidth: 0,
              borderless: true,
              colWidths: [leftW, rightW],
              spaceBefore: prevBotY != null && prevBotY - (ln.y + ln.maxSz) > ln.maxSz * 0.4 ? 4 : 1,
              spaceAfter: 2,
              rows: [{
                cells: [
                  {
                    bgColor: null,
                    valign: 'top',
                    padding: { top: 1, right: 6, bottom: 1, left: 0 },
                    paragraphs: [{
                      id: uid('cp'), kind: 'paragraph', headingLevel: 0, align: 'left',
                      indentLeft: 0, indentFirst: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: 1.15,
                      list: null, isOcr: false, runs: segs[0].runs
                    }]
                  },
                  {
                    bgColor: null,
                    valign: 'top',
                    padding: { top: 1, right: 0, bottom: 1, left: 6 },
                    paragraphs: [{
                      id: uid('cp'), kind: 'paragraph', headingLevel: 0, align: 'right',
                      indentLeft: 0, indentFirst: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: 1.15,
                      list: null, isOcr: false, runs: segs[1].runs
                    }]
                  }
                ]
              }]
            });
          } else {
            // Inline gap segments on same line (e.g. "Relevant Coursework:   Data Structures...") -> join with spaces
            const mergedSegRuns = [];
            segs.forEach((s, si) => {
              if (si > 0 && mergedSegRuns.length) {
                mergedSegRuns[mergedSegRuns.length - 1].text += '  ';
              }
              mergedSegRuns.push(...s.runs);
            });
            const p = makeParagraphFromLines([{ y: ln.y, x0: segs[0].x0, x1: segs[segs.length - 1].x1, sz: ln.maxSz, runs: mergeAdjacentRuns(mergedSegRuns) }], colLeft, colRight, colLeft, colRight, prevBotY);
            blocks.push(p);
          }
          prevBotY = ln.y - ln.maxSz * 0.3;
          i++;
        }
      }
    }
    flushGroup();

    // Any remaining un-emitted horizontal rules below the last line
    for (const hl of rules) {
      if (!hl._emitted) {
        blocks.push({
          id: uid('rule'),
          kind: 'rule',
          color: hl.color || '#333333',
          thickness: Math.max(0.75, Math.min(3, hl.w || 1)),
          widthPct: Math.min(100, Math.round(((hl.x1 - hl.x0) / Math.max(40, colRight - colLeft)) * 100)),
          spaceBefore: 4,
          spaceAfter: 6
        });
        hl._emitted = true;
      }
    }

    return blocks;
  }

  /**
   * Detects 2-column vertical regions in a page (e.g., academic papers / newsletters).
   * Returns segments partitioned into single-column and multi-column Y-bands.
   */
  function detectMultiColumnSections(items, pageLeft, pageRight) {
    const colW = pageRight - pageLeft;
    if (colW < 240 || items.length < 12) return null;
    const mid = (pageLeft + pageRight) / 2;
    const leftOnly = [], rightOnly = [], spanning = [];
    for (const it of items) {
      const x0 = it.transform[4];
      const x1 = x0 + (it.width || 0);
      if (x1 < mid - 6) leftOnly.push(it);
      else if (x0 > mid + 6) rightOnly.push(it);
      else spanning.push(it);
    }
    if (leftOnly.length >= 6 && rightOnly.length >= 6) {
      // Check Y overlap between left and right columns
      const lYs = leftOnly.map((i) => i.transform[5]);
      const rYs = rightOnly.map((i) => i.transform[5]);
      const ovTop = Math.min(Math.max(...lYs), Math.max(...rYs));
      const ovBot = Math.max(Math.min(...lYs), Math.min(...rYs));
      if (ovTop - ovBot > 60) {
        // Check that spanning items don't sit right inside the multi-column Y range
        const midSpan = spanning.filter((i) => i.transform[5] <= ovTop + 4 && i.transform[5] >= ovBot - 4);
        if (midSpan.length <= 2) {
          return {
            yTop: ovTop + 14,
            yBot: ovBot - 10,
            mid,
            above: items.filter((i) => i.transform[5] > ovTop + 14),
            left: leftOnly.filter((i) => i.transform[5] <= ovTop + 14 && i.transform[5] >= ovBot - 10),
            right: rightOnly.filter((i) => i.transform[5] <= ovTop + 14 && i.transform[5] >= ovBot - 10),
            below: items.filter((i) => i.transform[5] < ovBot - 10)
          };
        }
      }
    }
    return null;
  }

  /**
   * Fast non-blocking binary PDF fingerprint + IndexedDB persistent document/page/OCR cache.
   */
  const DOC_CACHE_DB = 'pp_doc_cache';
  const DOC_CACHE_VER = 2;
  const DOC_CACHE_SCHEMA_REV = 7;
  const DOC_CACHE_MAX_DOCS = 16;
  const OCR_POOL_LIMIT = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) >= 6 ? 3 : 2));
  let _idbPromise = null;

  function computePdfFingerprint(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const n = u8.byteLength;
    let h1 = 0x811c9dc5 | 0;
    let h2 = 0x9e3779b9 | 0;
    const step1End = Math.min(n, 4096);
    for (let i = 0; i < step1End; i += 2) {
      h1 = Math.imul(h1 ^ u8[i], 0x01000193);
      h2 = Math.imul(h2 ^ u8[i], 0x85ebca6b);
    }
    const midStart = Math.min(n, 4096);
    const midEnd = Math.max(midStart, n - 4096);
    const midStride = Math.max(1, Math.floor((midEnd - midStart) / 2048));
    for (let i = midStart; i < midEnd; i += midStride) {
      h1 = Math.imul(h1 ^ u8[i], 0x01000193);
      h2 = Math.imul(h2 ^ u8[i], 0xc2b2ae35);
    }
    for (let i = Math.max(0, n - 4096); i < n; i += 2) {
      h1 = Math.imul(h1 ^ u8[i], 0x01000193);
      h2 = Math.imul(h2 ^ u8[i], 0x27d4eb2f);
    }
    return `v${DOC_CACHE_SCHEMA_REV}_${n}_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
  }

  function openCacheDb() {
    if (_idbPromise) return _idbPromise;
    if (typeof indexedDB === 'undefined') {
      _idbPromise = Promise.resolve(null);
      return _idbPromise;
    }
    _idbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DOC_CACHE_DB, DOC_CACHE_VER);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('docs')) {
            db.createObjectStore('docs', { keyPath: 'fp' });
          }
          if (!db.objectStoreNames.contains('pages')) {
            const ps = db.createObjectStore('pages', { keyPath: 'key' });
            ps.createIndex('fp', 'fp', { unique: false });
          }
          if (!db.objectStoreNames.contains('metrics')) {
            db.createObjectStore('metrics', { keyPath: 'fp' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return _idbPromise;
  }

  function stripTransientBlock(b) {
    if (!b || typeof b !== 'object') return b;
    const copy = {};
    for (const k of Object.keys(b)) {
      if (k.charCodeAt(0) === 95 || k === 'objectUrl') continue;
      const v = b[k];
      if (typeof v !== 'function') copy[k] = v;
    }
    if (copy.list && typeof copy.list === 'object') {
      copy.list = {
        type: copy.list.type,
        marker: copy.list.marker,
        level: copy.list.level || 0,
        index: copy.list.index || 1
      };
    }
    if (b.kind === 'image') {
      copy.objectUrl = null;
      return copy;
    }
    if (b.kind === 'table' && Array.isArray(b.rows)) {
      copy.rows = b.rows.map((r) => ({
        ...r,
        cells: (r.cells || []).map((c) => ({
          ...c,
          paragraphs: (c.paragraphs || []).map(stripTransientBlock)
        }))
      }));
      return copy;
    }
    if (b.kind === 'columns' && Array.isArray(b.columns)) {
      copy.columns = b.columns.map((col) => (col || []).map(stripTransientBlock));
      return copy;
    }
    if (b.kind === 'preserved-page' && Array.isArray(b.overlays)) {
      copy.overlays = b.overlays.map(stripTransientBlock);
      return copy;
    }
    return copy;
  }

  async function readCachedDoc(fp) {
    const db = await openCacheDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const hasMetrics = db.objectStoreNames.contains('metrics');
        const stores = hasMetrics ? ['docs', 'pages', 'metrics'] : ['docs', 'pages'];
        const tx = db.transaction(stores, 'readonly');
        const docReq = tx.objectStore('docs').get(fp);
        const pagesReq = tx.objectStore('pages').index('fp').getAll(fp);
        const mReq = hasMetrics ? tx.objectStore('metrics').get(fp) : null;
        let meta = null, pageList = null, metricsRec = null;
        docReq.onsuccess = () => { meta = docReq.result || null; };
        pagesReq.onsuccess = () => { pageList = pagesReq.result || []; };
        if (mReq) mReq.onsuccess = () => { metricsRec = mReq.result || null; };
        tx.oncomplete = () => {
          if (!meta || meta.schemaRev !== DOC_CACHE_SCHEMA_REV) return resolve(null);
          const pageMap = new Map();
          for (const pr of pageList || []) {
            pageMap.set(pr.p, pr);
          }
          resolve({ meta, pageMap, metrics: (metricsRec && metricsRec.entries) || null });
        };
        tx.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function saveCachedMetrics(fp, entries) {
    if (!fp || !entries || !entries.length) return false;
    const db = await openCacheDb();
    if (!db || !db.objectStoreNames.contains('metrics')) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(['metrics'], 'readwrite');
        tx.objectStore('metrics').put({ fp, entries, updatedAt: Date.now() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function pruneOldCacheDocs(db) {
    try {
      const hasMetrics = db.objectStoreNames.contains('metrics');
      const tx = db.transaction(hasMetrics ? ['docs', 'pages', 'metrics'] : ['docs', 'pages'], 'readwrite');
      const docsStore = tx.objectStore('docs');
      const pagesIdx = tx.objectStore('pages').index('fp');
      const allReq = docsStore.getAll();
      allReq.onsuccess = () => {
        const all = (allReq.result || []).sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
        if (all.length <= DOC_CACHE_MAX_DOCS) return;
        const removeCount = all.length - DOC_CACHE_MAX_DOCS;
        for (let i = 0; i < removeCount; i++) {
          const oldFp = all[i].fp;
          docsStore.delete(oldFp);
          if (hasMetrics) tx.objectStore('metrics').delete(oldFp);
          const keysReq = pagesIdx.getAllKeys(oldFp);
          keysReq.onsuccess = () => {
            const ps = tx.objectStore('pages');
            for (const k of keysReq.result || []) ps.delete(k);
          };
        }
      };
    } catch { }
  }

  async function writeCachedDocMeta(meta) {
    const db = await openCacheDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(['docs'], 'readwrite');
        tx.objectStore('docs').put({ ...meta, schemaRev: DOC_CACHE_SCHEMA_REV, updatedAt: Date.now() });
        tx.oncomplete = () => { pruneOldCacheDocs(db); resolve(true); };
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function writeCachedPagesBatch(fp, pageRecs) {
    if (!pageRecs || !pageRecs.length) return;
    const db = await openCacheDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(['pages'], 'readwrite');
        const store = tx.objectStore('pages');
        const now = Date.now();
        for (const rec of pageRecs) {
          store.put({
            key: `${fp}#${rec.p}`,
            fp,
            p: rec.p,
            pw: rec.pw,
            ph: rec.ph,
            isOcr: !!rec.isOcr,
            isGraphical: !!(rec.isGraphical || (rec.blocks && rec.blocks.some((b) => b && b.kind === 'preserved-page'))),
            ocrCompleted: !!rec.ocrCompleted,
            minX: rec.minX,
            maxX: rec.maxX,
            minTop: rec.minTop,
            maxBot: rec.maxBot,
            headerCand: rec.headerCand || null,
            footerCand: rec.footerCand || null,
            blocks: (rec.blocks || []).map(stripTransientBlock),
            updatedAt: now
          });
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function clearDocCache() {
    const db = await openCacheDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const hasMetrics = db.objectStoreNames.contains('metrics');
        const stores = hasMetrics ? ['docs', 'pages', 'metrics'] : ['docs', 'pages'];
        const tx = db.transaction(stores, 'readwrite');
        tx.objectStore('docs').clear();
        tx.objectStore('pages').clear();
        if (hasMetrics) tx.objectStore('metrics').clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  /**
   * Offline Tesseract OCR bounded worker pool for parallel scanned PDF processing.
   */
  let _tessLibPromise = null;
  function ensureTesseractLib() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (_tessLibPromise) return _tessLibPromise;
    _tessLibPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'libs/tesseract/tesseract.min.js';
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => {
        _tessLibPromise = null;
        reject(new Error('Offline OCR engine could not be loaded.'));
      };
      document.head.appendChild(s);
    });
    return _tessLibPromise;
  }

  const _ocrPool = [];
  const _ocrWaiters = [];
  let _ocrCreating = 0;
  let _ocrIdleTimer = null;
  let _ocrWarmPromise = null;

  function withOcrTimeout(promise, ms, label) {
    let tid = null;
    const to = new Promise((_, reject) => {
      tid = setTimeout(() => reject(new Error((label || 'OCR') + ' timed out after ' + ms + 'ms')), ms);
    });
    return Promise.race([
      promise.finally(() => { if (tid) clearTimeout(tid); }),
      to
    ]);
  }

  async function createOcrPoolEntry(lang = 'eng') {
    const T = await withOcrTimeout(ensureTesseractLib(), 8000, 'OCR engine load');
    const reqLang = String(lang || 'eng').trim() || 'eng';
    const worker = await withOcrTimeout(T.createWorker(reqLang, 1, {
      workerPath: 'libs/tesseract/worker.min.js',
      corePath: 'libs/tesseract/',
      langPath: 'libs/tesseract/lang',
      workerBlobURL: false,
      gzip: false,
      cacheMethod: 'none'
    }), 15000, 'OCR worker init');
    const entry = { worker, lang: reqLang, busy: false, lastUsed: Date.now(), psm: null };
    _ocrPool.push(entry);
    return entry;
  }

  function evictOcrWorker(entry) {
    const idx = _ocrPool.indexOf(entry);
    if (idx >= 0) _ocrPool.splice(idx, 1);
    try { entry.worker.terminate(); } catch { }
    // Wake next waiter by spawning a fresh worker if queue is waiting
    if (_ocrWaiters.length && _ocrPool.length + _ocrCreating < OCR_POOL_LIMIT) {
      const next = _ocrWaiters.shift();
      _ocrCreating++;
      createOcrPoolEntry(next.lang || 'eng')
        .then((fresh) => {
          _ocrCreating--;
          fresh.busy = true;
          fresh.lastUsed = Date.now();
          next.resolve(fresh);
        })
        .catch((err) => {
          _ocrCreating--;
          next.reject(err);
        });
    }
  }

  function prewarmOcrWorker(lang = 'eng') {
    const reqLang = String(lang || 'eng').trim() || 'eng';
    const hit = _ocrPool.find((e) => e.lang === reqLang);
    if (hit) return Promise.resolve(hit);
    if (_ocrWarmPromise && _ocrWarmPromise._lang === reqLang) return _ocrWarmPromise;
    _ocrCreating++;
    const p = createOcrPoolEntry(reqLang)
      .then((entry) => {
        _ocrCreating = Math.max(0, _ocrCreating - 1);
        if (_ocrWarmPromise === p) _ocrWarmPromise = null;
        if (_ocrWaiters.length && !entry.busy) {
          const wIdx = _ocrWaiters.findIndex((w) => (w.lang || 'eng') === entry.lang);
          if (wIdx >= 0) {
            const next = _ocrWaiters.splice(wIdx, 1)[0];
            entry.busy = true;
            entry.lastUsed = Date.now();
            next.resolve(entry);
          }
        }
        return entry;
      })
      .catch((err) => {
        _ocrCreating = Math.max(0, _ocrCreating - 1);
        if (_ocrWarmPromise === p) _ocrWarmPromise = null;
        throw err;
      });
    p._lang = reqLang;
    _ocrWarmPromise = p;
    return p;
  }

  function scheduleOcrExtraCleanup() {
    if (_ocrIdleTimer) clearTimeout(_ocrIdleTimer);
    _ocrIdleTimer = setTimeout(() => {
      _ocrIdleTimer = null;
      // Release auxiliary workers > 1 when idle while keeping 1 warm worker
      for (let i = _ocrPool.length - 1; i >= 1; i--) {
        const e = _ocrPool[i];
        if (!e.busy) {
          _ocrPool.splice(i, 1);
          try { e.worker.terminate(); } catch { }
        }
      }
    }, 3500);
  }

  async function acquireOcrWorker(maxDesired = OCR_POOL_LIMIT, lang = 'eng') {
    if (_ocrIdleTimer) { clearTimeout(_ocrIdleTimer); _ocrIdleTimer = null; }
    const reqLang = String(lang || 'eng').trim() || 'eng';
    for (const e of _ocrPool) {
      if (!e.busy && e.lang === reqLang) {
        e.busy = true;
        e.lastUsed = Date.now();
        return e;
      }
    }
    if (_ocrWarmPromise && _ocrWarmPromise._lang === reqLang && maxDesired >= 1) {
      try {
        const warmed = await _ocrWarmPromise;
        if (warmed && !warmed.busy && warmed.lang === reqLang && _ocrPool.includes(warmed)) {
          warmed.busy = true;
          warmed.lastUsed = Date.now();
          return warmed;
        }
      } catch { }
    }
    const target = Math.max(1, Math.min(OCR_POOL_LIMIT, maxDesired));
    // Evict idle workers of a different language so memory stays bounded and slot opens cleanly
    for (let i = _ocrPool.length - 1; i >= 0 && _ocrPool.length + _ocrCreating >= target; i--) {
      if (!_ocrPool[i].busy && _ocrPool[i].lang !== reqLang) {
        const drop = _ocrPool.splice(i, 1)[0];
        try { drop.worker.terminate(); } catch { }
      }
    }
    if (_ocrPool.length + _ocrCreating < target) {
      _ocrCreating++;
      try {
        const e = await createOcrPoolEntry(reqLang);
        e.busy = true;
        e.lastUsed = Date.now();
        return e;
      } finally {
        _ocrCreating = Math.max(0, _ocrCreating - 1);
      }
    }
    return new Promise((resolve, reject) => {
      const waiter = { lang: reqLang, resolve: null, reject: null };
      const timer = setTimeout(() => {
        const idx = _ocrWaiters.indexOf(waiter);
        if (idx >= 0) _ocrWaiters.splice(idx, 1);
        reject(new Error('OCR worker queue timed out'));
      }, 15000);
      waiter.resolve = (entry) => { clearTimeout(timer); resolve(entry); };
      waiter.reject = (err) => { clearTimeout(timer); reject(err); };
      _ocrWaiters.push(waiter);
    });
  }

  function releaseOcrWorker(entry) {
    if (!_ocrPool.includes(entry)) return;
    entry.lastUsed = Date.now();
    if (_ocrWaiters.length) {
      const wIdx = _ocrWaiters.findIndex((w) => (w.lang || 'eng') === entry.lang);
      if (wIdx >= 0) {
        const next = _ocrWaiters.splice(wIdx, 1)[0];
        entry.busy = true;
        next.resolve(entry);
        return;
      }
    }
    entry.busy = false;
    scheduleOcrExtraCleanup();
  }

  async function runOcrWithPool(canvas, poolHint = 1, opts = null) {
    const reqLang = (opts && opts.lang) ? String(opts.lang).trim() : 'eng';
    const entry = await acquireOcrWorker(poolHint, reqLang);
    let broken = false;
    try {
      const wantPsm = (opts && opts.psm != null) ? String(opts.psm) : '6';
      if (entry.psm !== wantPsm && typeof entry.worker.setParameters === 'function') {
        await withOcrTimeout(entry.worker.setParameters({ tessedit_pageseg_mode: wantPsm }), 5000, 'OCR params');
        entry.psm = wantPsm;
      }
      const timeoutMs = (opts && opts.timeoutMs) || 15000;
      const outputOpts = (opts && opts.textOnly)
        ? { text: true, blocks: false, hocr: false, tsv: false }
        : undefined;
      return await withOcrTimeout(
        outputOpts ? entry.worker.recognize(canvas, undefined, outputOpts) : entry.worker.recognize(canvas),
        timeoutMs,
        'OCR recognize'
      );
    } catch (err) {
      broken = true;
      evictOcrWorker(entry);
      throw err;
    } finally {
      if (!broken) releaseOcrWorker(entry);
    }
  }

  async function getTesseractWorker(lang = 'eng') {
    const reqLang = String(lang || 'eng').trim() || 'eng';
    const hit = _ocrPool.find((e) => !e.busy && e.lang === reqLang) || _ocrPool.find((e) => e.lang === reqLang);
    if (hit) return hit.worker;
    const entry = await prewarmOcrWorker(reqLang);
    return entry.worker;
  }

  async function terminateAllOcrWorkers() {
    if (_ocrIdleTimer) { clearTimeout(_ocrIdleTimer); _ocrIdleTimer = null; }
    while (_ocrWaiters.length) {
      const w = _ocrWaiters.shift();
      try { w.reject(new Error('OCR terminated')); } catch { }
    }
    while (_ocrPool.length) {
      const e = _ocrPool.pop();
      try { await e.worker.terminate(); } catch { }
    }
  }

  function buildOcrBlocksFromLines(lines, pageNum, pageW, pageH) {
    const minX = Math.max(24, Math.min(...lines.map((l) => l.x0)));
    const maxX = Math.min(pageW - 24, Math.max(...lines.map((l) => l.x1)));
    const minTop = Math.max(24, Math.min(...lines.map((l) => l.yTop)));
    const maxBot = Math.min(pageH - 24, Math.max(...lines.map((l) => l.yBot)));
    const blocks = [];

    let curGrp = [];
    let prevBot = null;
    const flush = () => {
      if (!curGrp.length) return;
      const first = curGrp[0], last = curGrp[curGrp.length - 1];
      const text = curGrp.map((l) => l.text).join(' ');
      const avgConf = Math.round(curGrp.reduce((a, b) => a + b.conf, 0) / curGrp.length);
      const sz = first.sz;
      let align = 'left';
      const cx = (first.x0 + first.x1) / 2, mid = (minX + maxX) / 2;
      if (curGrp.length === 1 && Math.abs(cx - mid) < sz * 1.8 && first.x0 - minX > sz * 1.8 && maxX - first.x1 > sz * 1.8) {
        align = 'center';
      }
      const listRes = detectListPrefix([{
        text, fontFamily: 'Arial', fontSize: sz, color: first.color,
        highlight: null, bold: first.bold, italic: first.italic,
        underline: false, strikethrough: false, letterSpacing: 0
      }]);
      blocks.push({
        id: uid('ocr'),
        kind: 'paragraph',
        headingLevel: !listRes.list && curGrp.length === 1 && (sz >= 14 || first.bold) && text.length < 70 ? 2 : 0,
        align,
        indentLeft: listRes.list ? 18 : Math.max(0, Math.round(first.x0 - minX)),
        indentFirst: listRes.list ? -14 : 0,
        indentRight: 0,
        spaceBefore: prevBot != null ? Math.max(0, Math.min(28, Math.round(first.yTop - prevBot))) : 0,
        spaceAfter: 6,
        lineSpacing: curGrp.length > 1 ? Math.max(1.1, Math.min(1.8, +((last.yTop - first.yTop) / ((curGrp.length - 1) * sz)).toFixed(2))) : 1.2,
        list: listRes.list,
        isOcr: true,
        ocrConfidence: avgConf,
        sourcePage: pageNum,
        runs: listRes.runs
      });
      prevBot = last.yBot;
      curGrp = [];
    };

    for (const l of lines) {
      if (!curGrp.length) {
        curGrp.push(l);
      } else {
        const last = curGrp[curGrp.length - 1];
        const gap = l.yTop - last.yBot;
        if (gap < l.sz * 0.9 && Math.abs(l.sz - last.sz) <= 2 && Math.abs(l.x0 - last.x0) < l.sz * 1.8 && !BULLET_RE.test(l.text) && !NUM_RE.test(l.text)) {
          curGrp.push(l);
        } else {
          flush();
          curGrp.push(l);
        }
      }
    }
    flush();

    return { blocks, minX, maxX, minTop, maxBot };
  }

  async function extractScannedPageViaOcr(page, pageNum, pageW, pageH, poolHint = 1) {
    // 1.95x balanced DPI gives crisp character segmentation with ~35% less memory & faster OCR
    const scale = Math.min(2.0, 1650 / Math.max(pageW, pageH));
    const vp = page.getViewport({ scale });
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(vp.width);
    cv.height = Math.ceil(vp.height);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    try {
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      const ptPerPx = pageW / cv.width;
      let lines = [];
      try {
        const res = await runOcrWithPool(cv, poolHint);
        const rawLines = (res && res.data && res.data.lines) || [];
        lines = [];
        for (const l of rawLines) {
          if (!l.text || !l.text.trim()) continue;
          const b = l.bbox;
          const hPt = Math.max(8, Math.min(48, (b.y1 - b.y0) * ptPerPx * 0.88));
          const words = (l.words || []).filter((w) => w.text && w.text.trim() && w.bbox);
          const segs = [];
          if (words.length > 1) {
            let curWds = [words[0]];
            for (let wi = 1; wi < words.length; wi++) {
              const prevW = words[wi - 1], nw = words[wi];
              const gapPt = (nw.bbox.x0 - prevW.bbox.x1) * ptPerPx;
              if (gapPt > Math.max(9, hPt * 1.1)) {
                segs.push(curWds);
                curWds = [nw];
              } else {
                curWds.push(nw);
              }
            }
            segs.push(curWds);
          } else {
            segs.push(words.length ? words : [{ text: l.text.trim(), bbox: b }]);
          }
          for (const ws of segs) {
            const sx0 = Math.min(...ws.map((w) => w.bbox.x0)) * ptPerPx;
            const sx1 = Math.max(...ws.map((w) => w.bbox.x1)) * ptPerPx;
            const syTop = Math.min(...ws.map((w) => w.bbox.y0)) * ptPerPx;
            const syBot = Math.max(...ws.map((w) => w.bbox.y1)) * ptPerPx;
            const segH = Math.max(7.5, Math.min(48, (syBot - syTop) * 0.88));
            const txt = ws.map((w) => w.text.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
            if (!txt) continue;
            const w0 = ws[0] || {};
            const fg = sampleCanvasTextColor(ctx, pageH, sx0, pageH - syBot, Math.max(4, sx1 - sx0), segH, scale);
            const wt = estimateOcrGlyphWeight(ctx, pageH, sx0, syBot, Math.max(4, sx1 - sx0), segH, scale, fg);
            const isB = !!(w0.is_bold || wt >= 600);
            lines.push({
              text: txt,
              x0: sx0, x1: sx1,
              yTop: syTop, yBot: syBot,
              y: pageH - syBot + segH * 0.12,
              sz: +segH.toFixed(1),
              fontWeight: Math.max(wt, isB ? 700 : 400),
              bold: isB,
              italic: !!w0.is_italic,
              color: fg,
              conf: l.confidence || 0
            });
          }
        }
      } catch {
        if (typeof detectText === 'function' && typeof readText === 'function') {
          const boxes = detectText(cv).sort((a, b) => a.y - b.y || a.x - b.x);
          for (const r of boxes) {
            const rd = await readText(cv, r, 1, { bg: '#ffffff', fg: '#000000', size: Math.max(8, r.h * 0.85), bold: 0 });
            if (rd && rd.text) {
              lines.push({
                text: rd.text.trim(),
                x0: r.x * ptPerPx,
                x1: (r.x + r.w) * ptPerPx,
                yTop: r.y * ptPerPx,
                yBot: (r.y + r.h) * ptPerPx,
                y: pageH - (r.y + r.h) * ptPerPx,
                sz: Math.max(8, +(r.h * ptPerPx * 0.85).toFixed(1)),
                bold: false,
                italic: false,
                color: '#000000',
                conf: 65
              });
            }
          }
        }
      }

      if (!lines.length) {
        const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.92));
        const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : null;
        const objectUrl = blob ? URL.createObjectURL(blob) : null;
        return {
          blocks: [{
            id: uid('img'),
            kind: 'image',
            width: Math.round(pageW - 72),
            height: Math.round((pageW - 72) * cv.height / cv.width),
            align: 'center',
            spaceBefore: 0,
            spaceAfter: 8,
            objectUrl,
            dataUrl: null,
            bytes,
            mime: 'image/jpeg',
            aspect: cv.width / cv.height,
            sourcePage: pageNum,
            isOcr: true
          }],
          minX: 48, maxX: pageW - 48, minTop: 48, maxBot: pageH - 48, hasOcr: true
        };
      }

      const built = buildOcrBlocksFromLines(lines, pageNum, pageW, pageH);
      return { ...built, lines, hasOcr: true };
    } finally {
      cv.width = cv.height = 1;
    }
  }

  function assignOverlayColBounds(overlays, pageW) {
    for (const ov of overlays) {
      let minRight = pageW - 10;
      const oy0 = ov.origYTop != null ? ov.origYTop : (ov.yTop || 0);
      const oy1 = oy0 + (ov.origH || 14);
      const oxEnd = (ov.x || 0) + (ov.origBoxWidth || ov.boxWidth || 20);
      for (const other of overlays) {
        if (other === ov) continue;
        const ny0 = other.origYTop != null ? other.origYTop : (other.yTop || 0);
        const ny1 = ny0 + (other.origH || 14);
        const vertOverlap = Math.min(oy1, ny1) - Math.max(oy0, ny0);
        if (vertOverlap > 2 && (other.x || 0) > oxEnd + 8) {
          minRight = Math.min(minRight, (other.x || 0) - 6);
        }
      }
      ov.maxColW = Math.max((ov.origBoxWidth || ov.boxWidth || 24) + 12, +(minRight - (ov.x || 0)).toFixed(1));
    }
  }

  function buildOcrPreservedBlock(pageNum, pageW, pageH, lines) {
    const overlays = (lines || []).filter((l) => l.text && l.text.trim()).map((l) => {
      const boxW = Math.max(18, +(l.x1 - l.x0).toFixed(1));
      const sz = Math.max(7, +(l.sz || 11).toFixed(1));
      const h = Math.max(10, +((l.yBot - l.yTop) || sz * 1.15).toFixed(2));
      return {
        id: uid('ov'),
        kind: 'paragraph',
        isOverlay: true,
        isOcr: true,
        _dirty: false,
        x: +l.x0.toFixed(2),
        yTop: +l.yTop.toFixed(2),
        origYTop: +l.yTop.toFixed(2),
        origH: h,
        _dy: 0,
        baselineY: +(pageH - l.yTop - sz * 0.85).toFixed(2),
        ascent: 0.85,
        angle: 0,
        boxWidth: boxW,
        origBoxWidth: boxW,
        headingLevel: 0,
        align: 'left',
        indentLeft: 0,
        indentFirst: 0,
        indentRight: 0,
        spaceBefore: 0,
        spaceAfter: 0,
        lineSpacing: 1.15,
        list: null,
        runs: [{
          text: l.text.trim(),
          fontFamily: 'Arial',
          fontSize: sz,
          fontWeight: l.fontWeight || (l.bold ? 700 : 400),
          horizontalScale: 1,
          color: l.color || '#111111',
          bold: !!l.bold,
          italic: !!l.italic,
          underline: false,
          strikethrough: false,
          highlight: null,
          letterSpacing: 0
        }]
      };
    });
    assignOverlayColBounds(overlays, pageW);
    return {
      id: uid('ppage'),
      kind: 'preserved-page',
      sourcePage: pageNum,
      pageWidth: pageW,
      pageHeight: pageH,
      isOcrPreserved: true,
      isPlaceholder: !(lines && lines.length),
      overlays,
      images: [],
      diagnostics: {
        page: pageNum,
        totalNativeItems: 0,
        nativeOverlays: 0,
        hiddenOcrPromoted: 0,
        rotatedOverlays: 0,
        ocrCandidates: 1,
        ocrRecognized: overlays.length,
        ocrSkippedLowConf: 0
      }
    };
  }

  /**
   * Computes clamped document margins from per-page bounds.
   */
  function clampDocMargins(pageW, pageH, bounds) {
    return {
      left: Math.max(24, Math.min(84, Math.round(bounds.minLeft))),
      right: Math.max(24, Math.min(84, Math.round(pageW - bounds.maxRight))),
      top: Math.max(28, Math.min(84, Math.round(bounds.minTop))),
      bottom: Math.max(28, Math.min(84, Math.round(pageH - bounds.maxBot)))
    };
  }

  function invertAffine(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    if (!det || Math.abs(det) < 1e-9) return null;
    const inv = 1 / det;
    return [
      m[3] * inv, -m[1] * inv,
      -m[2] * inv, m[0] * inv,
      (m[2] * m[5] - m[3] * m[4]) * inv,
      (m[1] * m[4] - m[0] * m[5]) * inv
    ];
  }

  /**
   * Produces a valid PDF copy with text rendering suppressed either globally (preview background)
   * or selectively ONLY for dirty/edited text regions (export), preserving all untouched original
   * embedded fonts, colors, gradients, paths, Form XObjects, and layout verbatim.
   */
  function hideTextInStreamBytes(bytes, stripText, dirtyBoxes, initCtm, doTracker) {
    let str = '';
    for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    const selective = Array.isArray(dirtyBoxes);
    if (selective && dirtyBoxes.length === 0 && !doTracker) {
      return bytes;
    }
    let res = '';
    let i = 0;
    const n = str.length;
    const isWs = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f' || c === '\0';
    const isDelim = (c) => isWs(c) || '()<>[]{}/%'.includes(c);
    let inInlineDict = false;
    let inTextObj = false;
    let textMode = 0;
    let ctm = initCtm ? initCtm.slice() : [1, 0, 0, 1, 0, 0];
    const ctmStack = [];
    let tm = [1, 0, 0, 1, 0, 0];
    let tlm = [1, 0, 0, 1, 0, 0];
    let textLeading = 0;
    let fontSz = 11;
    let curFill = null;
    let opStack = [];
    let lastShownInLine = false;

    const pushOp = (v) => {
      opStack.push(v);
      if (opStack.length > 24) opStack.shift();
    };
    const popNums = (cnt) => {
      if (opStack.length < cnt) { opStack.length = 0; return null; }
      const sliced = opStack.slice(opStack.length - cnt).map(Number);
      opStack.length = 0;
      return sliced.every((x) => !Number.isNaN(x)) ? sliced : null;
    };

    const hitsDirtyBox = (px, py, effSz) => {
      if (!dirtyBoxes || !dirtyBoxes.length) return false;
      const padH = Math.max(8, effSz * 0.85);
      const padV = Math.max(7, effSz * 0.75);
      for (const b of dirtyBoxes) {
        if (px >= b.x0 - padH && px <= b.x1 + padH && py >= b.y0 - padV && py <= b.y1 + padV) {
          if (curFill && b.origColor && b.matchFillOnly && curFill !== b.origColor) continue;
          return true;
        }
      }
      return false;
    };

    const blankLastStrOrArr = () => {
      let k = res.length - 1;
      while (k >= 0 && isWs(res[k])) k--;
      if (k < 0) return;
      if (res[k] === ')') {
        let j = k - 1;
        while (j >= 0) {
          if (res[j] === '(') {
            let bs = 0;
            for (let b = j - 1; b >= 0 && res[b] === '\\'; b--) bs++;
            if ((bs & 1) === 0) { res = res.slice(0, j) + '()' + res.slice(k + 1); return; }
          }
          j--;
        }
      } else if (res[k] === '>') {
        let j = k - 1;
        while (j >= 0 && res[j] !== '<') j--;
        if (j >= 0) { res = res.slice(0, j) + '<>' + res.slice(k + 1); return; }
      } else if (res[k] === ']') {
        let j = k - 1, depth = 1;
        while (j >= 0 && depth > 0) {
          if (res[j] === ')') {
            j--;
            while (j >= 0) {
              if (res[j] === '(') {
                let bs = 0;
                for (let b = j - 1; b >= 0 && res[b] === '\\'; b--) bs++;
                if ((bs & 1) === 0) break;
              }
              j--;
            }
          } else if (res[j] === ']') depth++;
          else if (res[j] === '[') depth--;
          if (depth === 0) break;
          j--;
        }
        if (depth === 0 && j >= 0) res = res.slice(0, j) + '[]' + res.slice(k + 1);
      }
    };

    const extractLastStrTokenStart = () => {
      let k = res.length - 1;
      while (k >= 0 && isWs(res[k])) k--;
      if (k < 0) return -1;
      if (res[k] === ')') {
        let j = k - 1;
        while (j >= 0) {
          if (res[j] === '(') {
            let bs = 0;
            for (let b = j - 1; b >= 0 && res[b] === '\\'; b--) bs++;
            if ((bs & 1) === 0) return j;
          }
          j--;
        }
      } else if (res[k] === '>') {
        let j = k - 1;
        while (j >= 0 && res[j] !== '<') j--;
        return j >= 0 ? j : -1;
      } else if (res[k] === ']') {
        let j = k - 1, depth = 1;
        while (j >= 0 && depth > 0) {
          if (res[j] === ')') {
            j--;
            while (j >= 0) {
              if (res[j] === '(') {
                let bs = 0;
                for (let b = j - 1; b >= 0 && res[b] === '\\'; b--) bs++;
                if ((bs & 1) === 0) break;
              }
              j--;
            }
          } else if (res[j] === ']') depth++;
          else if (res[j] === '[') depth--;
          if (depth === 0) break;
          j--;
        }
        return (depth === 0 && j >= 0) ? j : -1;
      }
      return -1;
    };

    while (i < n) {
      const ch = str[i];
      if (ch === '(') {
        let j = i + 1, depth = 1;
        while (j < n && depth > 0) {
          if (str[j] === '\\') { j += 2; continue; }
          if (str[j] === '(') depth++;
          else if (str[j] === ')') depth--;
          j++;
        }
        res += str.slice(i, j);
        opStack.length = 0;
        i = j;
        continue;
      }
      if (ch === '<' && str[i + 1] !== '<') {
        let j = str.indexOf('>', i);
        if (j < 0) j = n - 1;
        res += str.slice(i, j + 1);
        opStack.length = 0;
        i = j + 1;
        continue;
      }
      if (ch === '%') {
        let j = str.indexOf('\n', i);
        if (j < 0) j = n;
        res += str.slice(i, j);
        i = j;
        continue;
      }
      if (ch === '/') {
        let j = i + 1;
        while (j < n && !isDelim(str[j])) j++;
        const nameTok = str.slice(i, j);
        pushOp(nameTok);
        res += nameTok;
        i = j;
        continue;
      }
      if (!isDelim(ch)) {
        let j = i;
        while (j < n && !isDelim(str[j])) j++;
        const tok = str.slice(i, j);
        if (tok === 'BI') {
          inInlineDict = true;
          opStack.length = 0;
          res += tok;
          i = j;
          continue;
        }
        if (inInlineDict && tok === 'ID') {
          inInlineDict = false;
          let pos = j + (j < n && isWs(str[j]) ? 1 : 0);
          res += str.slice(i, pos);
          let endPos = n;
          for (let k = pos; k + 2 < n; k++) {
            if (isWs(str[k]) && str[k + 1] === 'E' && str[k + 2] === 'I' && (k + 3 >= n || isDelim(str[k + 3]))) {
              endPos = k;
              break;
            }
          }
          res += str.slice(pos, endPos);
          i = endPos;
          continue;
        }

        // Numeric literal operand
        if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
          pushOp(tok);
          res += tok;
          i = j;
          continue;
        }

        if (tok === 'q') {
          ctmStack.push({ ctm: ctm.slice(), fill: curFill, tm: tm.slice(), tlm: tlm.slice(), textMode, fontSz });
          opStack.length = 0;
        } else if (tok === 'Q') {
          if (ctmStack.length) {
            const prev = ctmStack.pop();
            ctm = prev.ctm; curFill = prev.fill; fontSz = prev.fontSz;
          }
          opStack.length = 0;
        } else if (tok === 'cm') {
          const m = popNums(6);
          if (m) ctm = mulMat(ctm, m);
        } else if (tok === 'Do') {
          const xName = opStack.length ? String(opStack[opStack.length - 1]) : '';
          opStack.length = 0;
          if (doTracker && xName.startsWith('/')) {
            doTracker.push({ name: xName.slice(1), ctm: ctm.slice() });
          }
        } else if (tok === 'BT') {
          inTextObj = true;
          tm = [1, 0, 0, 1, 0, 0];
          tlm = [1, 0, 0, 1, 0, 0];
          lastShownInLine = false;
          opStack.length = 0;
          if (!selective) {
            textMode = 3;
            res += 'BT 3 Tr';
            i = j;
            continue;
          }
        } else if (tok === 'ET') {
          inTextObj = false;
          lastShownInLine = false;
          opStack.length = 0;
          if (!selective) {
            textMode = 0;
            res += '0 Tr ET';
            i = j;
            continue;
          } else {
            textMode = 0;
          }
        } else if (tok === 'Tm') {
          const m = popNums(6);
          if (m) { tm = m; tlm = m.slice(); lastShownInLine = false; }
        } else if (tok === 'Td') {
          const d = popNums(2);
          if (d) { tlm = mulMat(tlm, [1, 0, 0, 1, d[0], d[1]]); tm = tlm.slice(); lastShownInLine = false; }
        } else if (tok === 'TD') {
          const d = popNums(2);
          if (d) { textLeading = -d[1]; tlm = mulMat(tlm, [1, 0, 0, 1, d[0], d[1]]); tm = tlm.slice(); lastShownInLine = false; }
        } else if (tok === 'T*') {
          tlm = mulMat(tlm, [1, 0, 0, 1, 0, -textLeading]);
          tm = tlm.slice();
          lastShownInLine = false;
          opStack.length = 0;
        } else if (tok === 'TL') {
          const l = popNums(1);
          if (l) textLeading = l[0];
        } else if (tok === 'Tf') {
          const nSz = opStack.length >= 1 ? Number(opStack[opStack.length - 1]) : NaN;
          if (!Number.isNaN(nSz) && nSz > 0) fontSz = nSz;
          opStack.length = 0;
        } else if (tok === 'Tr') {
          if (!selective) {
            const m = /([0-7])(\s*)$/.exec(res);
            if (m) {
              textMode = (+m[1]) >= 4 ? 7 : 3;
              res = res.slice(0, res.length - m[0].length) + String(textMode) + m[2] + 'Tr';
              opStack.length = 0;
              i = j;
              continue;
            }
          } else {
            const trV = popNums(1);
            if (trV) textMode = trV[0];
          }
        } else if (inTextObj && textMode < 4 && (tok === 'Tj' || tok === 'TJ' || tok === "'" || tok === '"')) {
          if (tok === "'" || tok === '"') {
            tlm = mulMat(tlm, [1, 0, 0, 1, 0, -textLeading]);
            tm = tlm.slice();
            lastShownInLine = false;
          }
          if (!selective) {
            if (stripText) blankLastStrOrArr();
          } else {
            const full = mulMat(ctm, tm);
            const effSz = Math.max(4, Math.hypot(full[0], full[1]) * (fontSz || 1) || fontSz || 11);
            if (hitsDirtyBox(full[4], full[5], effSz)) {
              const sIdx = extractLastStrTokenStart();
              if (sIdx >= 0 && lastShownInLine) {
                // Keep glyph advance intact for sibling unedited inline runs on the same line while hiding pixels
                res = res.slice(0, sIdx) + ' 3 Tr ' + res.slice(sIdx) + tok + ' ' + textMode + ' Tr ';
                opStack.length = 0;
                lastShownInLine = true;
                i = j;
                continue;
              } else {
                blankLastStrOrArr();
              }
            }
            lastShownInLine = true;
          }
          opStack.length = 0;
        } else {
          opStack.length = 0;
        }
        res += tok;
        i = j;
        continue;
      }
      res += ch;
      i++;
    }
    const outU8 = new Uint8Array(res.length);
    for (let k = 0; k < res.length; k++) outU8[k] = res.charCodeAt(k) & 255;
    return outU8;
  }

  /**
   * Builds a graphics-only (or selectively dirty-text-stripped) PDF copy from sourceBytes.
   * When opts.dirtyBoxesByPage is supplied, ONLY text operators matching edited overlay rects
   * are suppressed, keeping all untouched native text streams and embedded fonts verbatim.
   */
  async function buildGraphicsOnlyPdfBytes(srcBytes, pageFilterSet, opts) {
    if (!window.PDFLib) return srcBytes;
    const stripText = !!(opts && opts.stripText);
    const dirtyMap = (opts && opts.dirtyBoxesByPage) || null;
    const u8 = srcBytes instanceof Uint8Array ? srcBytes : new Uint8Array(srcBytes);
    const pdf = await PDFLib.PDFDocument.load(u8, { ignoreEncryption: true });
    const seen = new Set();

    const procStreamObj = (obj, pageBoxes, initCtm, doTracker) => {
      if (!obj || !obj.dict) return;
      if (!pageBoxes && seen.has(obj)) return;
      seen.add(obj);
      try {
        const rawBytes = PDFLib.decodePDFRawStream(obj).decode();
        const upd = hideTextInStreamBytes(rawBytes, stripText, pageBoxes, initCtm, doTracker);
        if (upd === rawBytes) return;
        const cleanDict = obj.dict.clone(pdf.context);
        cleanDict.delete(PDFLib.PDFName.of('Length'));
        cleanDict.delete(PDFLib.PDFName.of('Filter'));
        cleanDict.delete(PDFLib.PDFName.of('DecodeParms'));
        const comp = pdf.context.flateStream(upd, cleanDict);
        const ref = pdf.context.getObjectRef(obj);
        if (ref) pdf.context.assign(ref, comp);
      } catch { }
    };

    const visitResources = (res, pageBoxes, doInvokes) => {
      if (!res || !(res instanceof PDFLib.PDFDict)) return;
      const xo = res.lookupMaybe(PDFLib.PDFName.of('XObject'), PDFLib.PDFDict);
      if (xo) {
        for (const [kName, v] of xo.entries()) {
          const xKey = kName.decodeText ? kName.decodeText() : String(kName).replace(/^\//, '');
          const obj = pdf.context.lookup(v);
          if (obj && obj.dict && obj.dict.get(PDFLib.PDFName.of('Subtype')) === PDFLib.PDFName.of('Form')) {
            const wasSeen = seen.has(obj);
            let formCtm = null;
            if (pageBoxes && doInvokes && doInvokes.length) {
              const hit = doInvokes.find((d) => d.name === xKey);
              if (hit) {
                const fMatArr = obj.dict.lookupMaybe(PDFLib.PDFName.of('Matrix'), PDFLib.PDFArray);
                const fMat = fMatArr ? fMatArr.asArray().map((x) => Number(x && x.asNumber ? x.asNumber() : x) || 0) : [1, 0, 0, 1, 0, 0];
                const eff = fMat.length >= 6 ? mulMat(hit.ctm, fMat.slice(0, 6)) : hit.ctm;
                formCtm = eff;
              }
            }
            const subDos = [];
            // For Form XObjects with un-tracked transforms in selective mode, strip whole form only if page had edits & form wasn't mapped
            if (pageBoxes && !formCtm) {
              // Skip modifying uninvoked/ambiguous Form XObjects so untouched graphics remain verbatim
            } else {
              procStreamObj(obj, pageBoxes || null, formCtm, subDos);
            }
            if (!wasSeen) {
              const subRes = obj.dict.lookupMaybe(PDFLib.PDFName.of('Resources'), PDFLib.PDFDict);
              if (subRes) visitResources(subRes, pageBoxes, subDos);
            }
          }
        }
      }
    };

    const pages = pdf.getPages();
    let tSlice = typeof performance !== 'undefined' ? performance.now() : 0;
    for (let pi = 0; pi < pages.length; pi++) {
      const pageNum = pi + 1;
      if (pageFilterSet && !pageFilterSet.has(pageNum)) continue;
      const pg = pages[pi];
      let pageBoxes = dirtyMap ? (dirtyMap.get(pageNum) || []) : null;
      if (pageBoxes && pg.getRotation && pg.getRotation().angle) {
        const ang = ((pg.getRotation().angle || 0) % 360 + 360) % 360;
        const mb = pg.getMediaBox();
        const mw = mb.width || 595, mh = mb.height || 842;
        const mapUprightToRaw = (ux, uy) => {
          if (ang === 90) return [mh - uy + mb.x, ux + mb.y];
          if (ang === 180) return [mw - ux + mb.x, mh - uy + mb.y];
          if (ang === 270) return [uy + mb.x, mw - ux + mb.y];
          return [ux, uy];
        };
        pageBoxes = pageBoxes.map((b) => {
          const p1 = mapUprightToRaw(b.x0, b.y0);
          const p2 = mapUprightToRaw(b.x1, b.y1);
          return {
            ...b,
            x0: Math.min(p1[0], p2[0]), y0: Math.min(p1[1], p2[1]),
            x1: Math.max(p1[0], p2[0]), y1: Math.max(p1[1], p2[1])
          };
        });
      }
      const cRef = pg.node.get(PDFLib.PDFName.of('Contents'));
      const refs = cRef instanceof PDFLib.PDFArray ? cRef.asArray() : (cRef ? [cRef] : []);
      const doInvokes = [];
      for (const r of refs) {
        const obj = pdf.context.lookup(r);
        if (obj) procStreamObj(obj, pageBoxes, null, doInvokes);
      }
      visitResources(pg.node.Resources(), pageBoxes, doInvokes);
      if (typeof performance !== 'undefined' && performance.now() - tSlice > 8) {
        await new Promise((r) => setTimeout(r, 0));
        tSlice = performance.now();
      }
    }

    return await pdf.save();
  }

  /**
   * Extracts exact positioned & editable text overlays for graphically-rich pages
   * while keeping all charts, backgrounds, curves, gradients, and shapes intact underneath.
   */
  function extractPreservedPageModel(page, pageNum, pw, ph, tc, rawItems, ops, fallbackCtx, rastScale) {
    const styles = tc.styles || {};
    const entries = [];
    const hiddenEntries = [];
    const seenEntries = new Set();
    let rotatedOverlays = 0;
    for (const it of rawItems) {
      const sig = matchItemToEvents(it, ops, fallbackCtx, ph, rastScale);
      const tx = it.transform[4];
      const ty = it.transform[5];
      const ek = `${Math.round(tx * 4)}:${Math.round(ty * 4)}:${(it.str || '').trim()}:${sig.hiddenOcr ? 'h' : 'v'}`;
      if (seenEntries.has(ek)) continue;
      seenEntries.add(ek);
      const angleRad = Math.atan2(it.transform[1], it.transform[0]);
      const angleDeg = Math.abs(angleRad) < 0.02 ? 0 : +((-angleRad * 180 / Math.PI).toFixed(1));
      if (Math.abs(angleDeg) > 0.5 && !sig.hiddenOcr) rotatedOverlays++;
      const meta = resolveFontMeta(page, styles, it.fontName, it.transform);
      const stObj = styles[it.fontName];
      const ascent = (stObj && typeof stObj.ascent === 'number' && stObj.ascent > 0.4)
        ? Math.min(1.05, stObj.ascent)
        : 0.88;
      const estW = Math.max(it.width || 0, ((it.str || '').trim().length || 1) * meta.fontSize * 0.48);
      const entry = {
        it,
        sig,
        meta,
        tx,
        ty,
        sz: meta.fontSize,
        w: estW,
        angleDeg,
        ascent
      };
      if (sig.hiddenOcr) hiddenEntries.push(entry);
      else entries.push(entry);
    }

    // Group collinear adjacent horizontal spans belonging to one phrase/label
    const overlays = [];
    let cur = null;
    const flushOverlay = (markOcr = false) => {
      if (!cur || !cur.items.length) return;
      const first = cur.items[0];
      const last = cur.items[cur.items.length - 1];
      const runs = [];
      let prevEndX = null;
      for (const e of cur.items) {
        const s = (e.it.str || '').replace(/[\ue000-\uf8ff]/g, '•');
        if (!s) continue;
        if (prevEndX !== null) {
          const gap = e.tx - prevEndX;
          if (gap > e.sz * 0.16 && !/\s$/.test(runs.length ? runs[runs.length - 1].text : '') && !/^\s/.test(s)) {
            if (runs.length) runs[runs.length - 1].text += ' ';
          }
        }
        runs.push({
          text: s,
          fontFamily: e.meta.fontFamily,
          origFontName: e.meta.origFontName,
          fontKey: e.it.fontName || '',
          fontSize: e.meta.fontSize,
          fontWeight: e.meta.fontWeight || (e.meta.bold || e.sig.fauxBold ? 700 : 400),
          horizontalScale: e.meta.horizontalScale || 1,
          color: e.sig.color,
          opacity: (e.sig.alpha != null && e.sig.alpha < 0.99) ? +e.sig.alpha.toFixed(2) : 1,
          highlight: null,
          bold: e.meta.bold || e.sig.fauxBold,
          italic: e.meta.italic,
          underline: e.sig.underline,
          strikethrough: e.sig.strikethrough,
          letterSpacing: e.sig.letterSpacing
        });
        prevEndX = e.tx + e.w;
      }
      const merged = mergeAdjacentRuns(runs).filter((r) => r.text && r.text.trim().length > 0);
      if (!merged.length) { cur = null; return; }
      const origText = merged.map((r) => r.text).join('');
      const totalSpanW = Math.abs(first.angleDeg) > 0.5
        ? Math.max(first.w + 6, Math.hypot(last.tx - first.tx, last.ty - first.ty) + last.w + 6)
        : Math.max(first.w + 6, (last.tx + last.w) - first.tx + 6);
      const yTop = first.angleDeg === 0
        ? +(ph - first.ty - first.sz * first.ascent).toFixed(2)
        : +(ph - first.ty).toFixed(2);
      overlays.push({
        id: uid('ov'),
        kind: 'paragraph',
        isOverlay: true,
        sourcePage: pageNum,
        origText,
        x: +first.tx.toFixed(2),
        yTop,
        origYTop: yTop,
        origH: +(first.sz * 1.15).toFixed(2),
        _dy: 0,
        baselineY: +first.ty.toFixed(2),
        ascent: first.ascent,
        angle: first.angleDeg,
        boxWidth: +totalSpanW.toFixed(1),
        origBoxWidth: +totalSpanW.toFixed(1),
        headingLevel: 0,
        align: 'left',
        indentLeft: 0,
        indentFirst: 0,
        indentRight: 0,
        spaceBefore: 0,
        spaceAfter: 0,
        lineSpacing: 1.15,
        list: null,
        isOcr: !!markOcr,
        _dirty: false,
        runs: merged
      });
      cur = null;
    };

    for (const e of entries) {
      if (!cur) {
        cur = { items: [e] };
        continue;
      }
      const prev = cur.items[cur.items.length - 1];
      const gap = e.tx - (prev.tx + prev.w);
      const maxSameGap = (prev.meta.fontFamily === e.meta.fontFamily && prev.meta.bold === e.meta.bold && Math.abs(e.sz - prev.sz) < 0.8)
        ? prev.sz * 1.35
        : prev.sz * 0.95;
      const sameHoriz =
        Math.abs(prev.angleDeg) < 1 &&
        Math.abs(e.angleDeg) < 1 &&
        Math.abs(e.ty - prev.ty) <= prev.sz * 0.38 &&
        Math.abs(e.sz - prev.sz) <= Math.max(1.2, prev.sz * 0.14) &&
        prev.sig.color === e.sig.color &&
        Math.abs((prev.sig.alpha ?? 1) - (e.sig.alpha ?? 1)) < 0.08 &&
        gap >= -prev.sz * 0.3 &&
        gap <= maxSameGap;
      if (sameHoriz) {
        cur.items.push(e);
      } else {
        flushOverlay(false);
        cur = { items: [e] };
      }
    }
    flushOverlay(false);

    // Promote hidden (3 Tr) OCR items only where no visible native overlay covers them
    let hiddenOcrPromoted = 0;
    if (hiddenEntries.length) {
      const visBoxes = overlays.map((ov) => ({
        x0: ov.x || 0,
        y0: ov.yTop || 0,
        x1: (ov.x || 0) + (ov.origBoxWidth || ov.boxWidth || 20),
        y1: (ov.yTop || 0) + (ov.origH || 14)
      }));
      const filteredHidden = hiddenEntries.filter((e) => {
        const y0 = ph - e.ty - e.sz * e.ascent, y1 = y0 + e.sz * 1.15;
        const x0 = e.tx, x1 = e.tx + e.w;
        const area = Math.max(1, (x1 - x0) * (y1 - y0));
        return !visBoxes.some((vb) => {
          const ix = Math.max(0, Math.min(x1, vb.x1) - Math.max(x0, vb.x0));
          const iy = Math.max(0, Math.min(y1, vb.y1) - Math.max(y0, vb.y0));
          return (ix * iy) / area > 0.25;
        });
      });
      cur = null;
      for (const e of filteredHidden) {
        if (!cur) { cur = { items: [e] }; continue; }
        const prev = cur.items[cur.items.length - 1];
        const gap = e.tx - (prev.tx + prev.w);
        if (Math.abs(e.ty - prev.ty) <= prev.sz * 0.4 && Math.abs(e.sz - prev.sz) <= Math.max(1.5, prev.sz * 0.2) && gap >= -prev.sz * 0.3 && gap <= prev.sz * 1.35) {
          cur.items.push(e);
        } else {
          const beforeN = overlays.length;
          flushOverlay(true);
          if (overlays.length > beforeN) hiddenOcrPromoted++;
          cur = { items: [e] };
        }
      }
      const beforeN = overlays.length;
      flushOverlay(true);
      if (overlays.length > beforeN) hiddenOcrPromoted++;
    }
    assignOverlayColBounds(overlays, pw);

    const images = (ops && ops.images ? ops.images : []).map((im, idx) => ({
      id: uid('pimg'),
      kind: 'pres-image',
      sourcePage: pageNum,
      x: +im.x.toFixed(2),
      top: +im.top.toFixed(2),
      width: +im.w.toFixed(2),
      height: +im.h.toFixed(2),
      origX: +im.x.toFixed(2),
      origTop: +im.top.toFixed(2),
      origW: +im.w.toFixed(2),
      origH: +im.h.toFixed(2),
      bytes: im.bytes || null,
      mime: im.mime || 'image/png',
      aspect: im.w / Math.max(1, im.h),
      angle: 0,
      skewX: 0,
      flipH: !!im.flipH,
      flipV: !!im.flipV,
      opacity: 1,
      crop: null,
      lockAspect: true,
      zIndex: idx + 1,
      deleted: false,
      dirty: false
    }));

    return {
      id: uid('ppage'),
      kind: 'preserved-page',
      sourcePage: pageNum,
      pageWidth: pw,
      pageHeight: ph,
      overlays,
      images,
      diagnostics: {
        page: pageNum,
        totalNativeItems: rawItems.length,
        nativeOverlays: overlays.length - hiddenOcrPromoted,
        hiddenOcrPromoted,
        rotatedOverlays,
        ocrCandidates: 0,
        ocrRecognized: 0,
        ocrSkippedLowConf: 0
      }
    };
  }

  function regionHasTextualStrokes(ctx, rx, ry, rw, rh) {
    try {
      const cw = ctx.canvas.width, ch = ctx.canvas.height;
      const x0 = Math.max(0, Math.floor(rx)), y0 = Math.max(0, Math.floor(ry));
      const w = Math.min(cw - x0, Math.ceil(rw)), h = Math.min(ch - y0, Math.ceil(rh));
      if (w < 16 || h < 8) return false;
      const data = ctx.getImageData(x0, y0, w, h).data;
      let textRows = 0;
      const stepY = Math.max(1, Math.floor(h / 72));
      for (let y = 0; y < h; y += stepY) {
        let edges = 0;
        let prevL = 0;
        for (let x = 0; x < w; x += 2) {
          const idx = (y * w + x) * 4;
          const l = (data[idx] * 299 + data[idx + 1] * 587 + data[idx + 2] * 114) * 0.001;
          if (x > 0 && Math.abs(l - prevL) > 20) edges++;
          prevL = l;
        }
        if (edges >= 4) textRows++;
        if (textRows >= 2) return true;
      }
      return false;
    } catch { return false; }
  }

  async function extractHybridOcrRegions(page, pageNum, pw, ph, ops, preservedBlock) {
    if (!preservedBlock || !Array.isArray(preservedBlock.overlays)) return;
    const existing = preservedBlock.overlays
      .filter((ov) => {
        const ang = Math.abs(ov.angle || 0);
        const op = (ov.runs && ov.runs[0] && ov.runs[0].opacity != null) ? ov.runs[0].opacity : 1;
        return ang <= 8 && op >= 0.4;
      })
      .map((ov) => ({
        x0: ov.x || 0,
        y0: ov.yTop || 0,
        x1: (ov.x || 0) + Math.max(8, ov.origBoxWidth || ov.boxWidth || 20),
        y1: (ov.yTop || 0) + Math.max(8, ov.origH || 14)
      }));

    const overlapsExisting = (bx0, by0, bx1, by1, thresh = 0.25) => {
      const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0);
      for (const ex of existing) {
        const ix = Math.max(0, Math.min(bx1, ex.x1) - Math.max(bx0, ex.x0));
        const iy = Math.max(0, Math.min(by1, ex.y1) - Math.max(by0, ex.y0));
        if (ix > 1.5 && iy > 1.5 && ((ix * iy) / (bw * bh) >= thresh || (ix * iy) / Math.max(1, (ex.x1 - ex.x0) * (ex.y1 - ex.y0)) >= 0.45)) return true;
      }
      return false;
    };

    // Subtract covered native horizontal intervals inside a rectangle [rx0..rx1, ry0..ry1]
    const subtractExistingIntervals = (rx0, ry0, rx1, ry1) => {
      const covered = [];
      const rowH = Math.max(1, ry1 - ry0);
      for (const ex of existing) {
        const oy = Math.min(ry1, ex.y1) - Math.max(ry0, ex.y0);
        const exH = Math.max(1, ex.y1 - ex.y0);
        // Only carve out an X interval if the native overlay occupies the bulk of this band's height,
        // never slicing full horizontal lines because a small label brushed the top/bottom border.
        if (oy >= Math.min(rowH, exH) * 0.65) {
          const cx0 = Math.max(rx0, ex.x0), cx1 = Math.min(rx1, ex.x1);
          if (cx1 - cx0 > 4) covered.push([cx0, cx1]);
        }
      }
      covered.sort((a, b) => a[0] - b[0]);
      const merged = [];
      for (const iv of covered) {
        if (!merged.length || iv[0] > merged[merged.length - 1][1] + 6) merged.push([iv[0], iv[1]]);
        else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], iv[1]);
      }
      const uncovered = [];
      let curX = rx0;
      for (const [cx0, cx1] of merged) {
        if (cx0 - curX >= 28) uncovered.push([curX, cx0]);
        curX = Math.max(curX, cx1);
      }
      if (rx1 - curX >= 28) uncovered.push([curX, rx1]);
      return uncovered;
    };

    const rawCands = [];
    const addSlicedRegions = (rx0, ry0, rx1, ry1, sliceH, kind) => {
      const slices = [];
      for (let sy = ry0; sy < ry1 - 6; sy += sliceH) {
        const sy1 = Math.min(ry1, sy + sliceH);
        if (sy1 - sy < 10) continue;
        for (const [ux0, ux1] of subtractExistingIntervals(rx0, sy, rx1, sy1)) {
          slices.push({ x: ux0, y: sy, w: ux1 - ux0, h: sy1 - sy, kind });
        }
      }
      // Merge vertically adjacent slices with matching X bounds into cohesive crops
      for (const sl of slices) {
        const prev = rawCands.find((c) => c.kind === kind && Math.abs(c.x - sl.x) < 20 && Math.abs((c.x + c.w) - (sl.x + sl.w)) < 20 && sl.y <= c.y + c.h + 8 && c.h + sl.h <= 280);
        if (prev) {
          const nx0 = Math.min(prev.x, sl.x), nx1 = Math.max(prev.x + prev.w, sl.x + sl.w);
          prev.x = nx0; prev.w = nx1 - nx0; prev.h = Math.max(prev.y + prev.h, sl.y + sl.h) - prev.y;
        } else {
          rawCands.push(sl);
        }
      }
    };

    // 1. Check ALL raster image boxes (keep full horizontal extent intact so lines are never clipped by overlapsExisting)
    const imgBoxes = (ops && (ops.ocrImageBoxes && ops.ocrImageBoxes.length ? ops.ocrImageBoxes : ops.images)) || [];
    for (const im of imgBoxes) {
      const iw = im.w || 0, ih = im.h || 0;
      if (iw < 28 || ih < 14) continue;
      const ix0 = Math.max(0, im.x || 0);
      const iy0 = Math.max(0, im.top != null ? im.top : (ph - (im.y || 0) - ih));
      const ix1 = Math.min(pw, ix0 + iw), iy1 = Math.min(ph, iy0 + ih);
      const boxH = iy1 - iy0;
      if (boxH <= 260) {
        if (!overlapsExisting(ix0, iy0, ix1, iy1, 0.78)) {
          rawCands.push({ x: ix0, y: iy0, w: ix1 - ix0, h: boxH, kind: 'image' });
        }
      } else {
        for (let sy = iy0; sy < iy1 - 6; sy += 220) {
          const sy1 = Math.min(iy1, sy + 240);
          if (!overlapsExisting(ix0, sy, ix1, sy1, 0.78)) {
            rawCands.push({ x: ix0, y: sy, w: ix1 - ix0, h: sy1 - sy, kind: 'image' });
          }
        }
      }
    }

    // 2. Check colored banners / badges / boxes (catching white-on-blue or dark pills)
    for (const fr of (ops && ops.fillRects ? ops.fillRects : [])) {
      if (fr.color === '#ffffff' || fr.w < 36 || fr.h < 10) continue;
      const fy0 = Math.max(0, ph - (fr.y + fr.h)), fy1 = Math.min(ph, ph - fr.y);
      const fx0 = Math.max(0, fr.x), fx1 = Math.min(pw, fr.x + fr.w);
      if (fx1 - fx0 < 36 || fy1 - fy0 < 10) continue;
      if (!overlapsExisting(fx0, fy0, fx1, fy1, 0.2)) {
        rawCands.push({ x: fx0, y: fy0, w: fx1 - fx0, h: fy1 - fy0, kind: 'banner' });
      }
    }

    // 3. Scan uncovered page bands when artwork/curves/forms exist OR when native text leaves big uncovered gaps
    const nativeCovArea = existing.reduce((s, e) => s + Math.max(0, e.x1 - e.x0) * Math.max(0, e.y1 - e.y0), 0);
    const hasHeavyArtwork = (ops && ((ops.curveCount || 0) >= 8 || (ops.formCount || 0) >= 1)) || nativeCovArea < (pw * ph * 0.25);
    if (hasHeavyArtwork) {
      addSlicedRegions(6, 6, pw - 6, ph - 6, 56, 'band');
    }

    // Deduplicate overlapping candidates
    const candRegions = [];
    for (const r of rawCands) {
      const dup = candRegions.some((c) => {
        const ix = Math.max(0, Math.min(c.x + c.w, r.x + r.w) - Math.max(c.x, r.x));
        const iy = Math.max(0, Math.min(c.y + c.h, r.y + r.h) - Math.max(c.y, r.y));
        return (ix * iy) / Math.max(1, r.w * r.h) > 0.72;
      });
      if (!dup) candRegions.push(r);
    }

    if (preservedBlock.diagnostics) preservedBlock.diagnostics.ocrCandidates = candRegions.length;
    if (!candRegions.length) return;

    const scale = Math.min(2.6, Math.max(1.9, 1900 / Math.max(pw, ph)));
    const vp = page.getViewport({ scale });
    const pageCv = document.createElement('canvas');
    pageCv.width = Math.ceil(vp.width);
    pageCv.height = Math.ceil(vp.height);
    const pCtx = pageCv.getContext('2d', { willReadFrequently: true });
    pCtx.fillStyle = '#ffffff';
    pCtx.fillRect(0, 0, pageCv.width, pageCv.height);
    try {
      await page.render({ canvasContext: pCtx, viewport: vp }).promise;
      const ptPerPx = pw / pageCv.width;
      const cropCv = document.createElement('canvas');
      const cropCtx = cropCv.getContext('2d', { willReadFrequently: true });
      const invCv = document.createElement('canvas');
      const invCtx = invCv.getContext('2d', { willReadFrequently: true });

      const buildInvertedContrastCanvas = (srcCtx, w, h) => {
        const id = srcCtx.getImageData(0, 0, w, h);
        const d = id.data;
        let darkCnt = 0;
        const tot = w * h;
        for (let i = 0; i < d.length; i += 4) {
          const lum = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) * 0.001;
          if (lum < 130) darkCnt++;
        }
        if (darkCnt / Math.max(1, tot) < 0.24) return null;
        invCv.width = w; invCv.height = h;
        const out = invCtx.createImageData(w, h);
        const od = out.data;
        for (let i = 0; i < d.length; i += 4) {
          const lum = Math.round((d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) * 0.001);
          const v = Math.max(0, Math.min(255, 255 - lum));
          od[i] = od[i + 1] = od[i + 2] = v;
          od[i + 3] = 255;
        }
        invCtx.putImageData(out, 0, 0);
        return invCv;
      };

      const acceptOcrLines = (rawLines, rx, ry, upFactor, minConf) => {
        for (const l of rawLines) {
          const txtClean = (l.text || '').trim();
          const conf = l.confidence || 0;
          if (!txtClean || (conf < minConf && !/[A-Za-z0-9]{2,}/.test(txtClean))) {
            if (preservedBlock.diagnostics && txtClean) preservedBlock.diagnostics.ocrSkippedLowConf++;
            continue;
          }
          const rawWords = (l.words || []).filter((w) => w.text && w.text.trim() && w.bbox);
          // Compute true median height from alphanumeric words so stray tall border artifacts ("|") never inflate line size
          const alphaHeights = rawWords
            .filter((w) => /[A-Za-z0-9]/.test(w.text) && (w.bbox.y1 - w.bbox.y0) > 2)
            .map((w) => w.bbox.y1 - w.bbox.y0)
            .sort((a, b) => a - b);
          const medWordPxH = alphaHeights.length ? alphaHeights[alphaHeights.length >> 1] : (l.bbox.y1 - l.bbox.y0);
          const words = rawWords.filter((w) => {
            const wtClean = w.text.trim();
            const wh = w.bbox.y1 - w.bbox.y0;
            const ww = w.bbox.x1 - w.bbox.x0;
            if (/^[\|\[\]\{\}\\_~`]+$/.test(wtClean)) return false;
            if (!/[A-Za-z0-9]/.test(wtClean) && (wh > medWordPxH * 1.9 || (w.confidence || 0) < 60)) return false;
            if (wtClean.length === 1 && ww < 6 && wh > medWordPxH * 2.1) return false;
            return true;
          });
          const hPt = Math.max(6.0, Math.min(54, (medWordPxH / upFactor) * ptPerPx * 0.92));
          const segs = [];
          if (words.length > 1) {
            let curWds = [words[0]];
            for (let wi = 1; wi < words.length; wi++) {
              const prevW = words[wi - 1], nw = words[wi];
              const gapPt = ((nw.bbox.x0 - prevW.bbox.x1) / upFactor) * ptPerPx;
              if (gapPt > Math.max(12, hPt * 1.55)) {
                segs.push(curWds); curWds = [nw];
              } else curWds.push(nw);
            }
            segs.push(curWds);
          } else {
            segs.push(words.length ? words : [{ text: txtClean, bbox: l.bbox }]);
          }
          for (const ws of segs) {
            const stxt = ws.map((w) => w.text.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
            if (!stxt || (stxt.length < 2 && !/[A-Za-z0-9]/.test(stxt))) continue;
            if (ws.length === 1 && stxt.length <= 3 && conf < 52 && !/\d/.test(stxt)) continue;
            const sx0 = (rx + Math.min(...ws.map((w) => w.bbox.x0)) / upFactor) * ptPerPx;
            const sx1 = (rx + Math.max(...ws.map((w) => w.bbox.x1)) / upFactor) * ptPerPx;
            const syTopRaw = (ry + Math.min(...ws.map((w) => w.bbox.y0)) / upFactor) * ptPerPx;
            const syBotRaw = (ry + Math.max(...ws.map((w) => w.bbox.y1)) / upFactor) * ptPerPx;
            const fullLineH = (medWordPxH / upFactor) * ptPerPx;
            const segH = Math.max(4, syBotRaw - syTopRaw);
            const lacksAsc = !/[bdfhkltA-Z0-9gpqy]/.test(stxt);
            const effH = (lacksAsc || segH < fullLineH * 0.72) ? Math.max(segH, fullLineH * 0.92) : Math.min(segH, fullLineH * 1.25);
            const syTop = syTopRaw;
            const syBot = Math.max(syBotRaw, syTop + effH);
            if (overlapsExisting(sx0, syTop, sx1, syBot, 0.25)) continue;
            const sz = +Math.max(6.0, Math.min(54, effH * 0.88)).toFixed(1);
            const fg = sampleCanvasTextColor(pCtx, ph, sx0, ph - syBot, Math.max(4, sx1 - sx0), sz, scale);
            const wt = estimateOcrGlyphWeight(pCtx, ph, sx0, syBot, Math.max(4, sx1 - sx0), sz, scale, fg);
            const ocrFam = detectOcrFontFamily(pCtx, sx0, syTop, Math.max(4, sx1 - sx0), effH, scale, fg, stxt);
            const w0 = ws[0] || {};
            const isB = !!(w0.is_bold || wt >= 600);
            const boxW = Math.max(14, +(sx1 - sx0).toFixed(1));
            const hOv = Math.max(8, +(syBot - syTop).toFixed(2));
            const baselineY = +(ph - syTop - sz * 0.85).toFixed(2);
            const newOv = {
              id: uid('ov'),
              kind: 'paragraph',
              isOverlay: true,
              isOcr: true,
              _dirty: false,
              sourcePage: pageNum,
              origText: stxt,
              x: +sx0.toFixed(2),
              yTop: +syTop.toFixed(2),
              origYTop: +syTop.toFixed(2),
              origH: hOv,
              _dy: 0,
              baselineY,
              ascent: 0.85,
              angle: 0,
              boxWidth: boxW,
              origBoxWidth: boxW,
              headingLevel: 0,
              align: 'left',
              indentLeft: 0,
              indentFirst: 0,
              indentRight: 0,
              spaceBefore: 0,
              spaceAfter: 0,
              lineSpacing: 1.15,
              list: null,
              runs: [{
                text: stxt,
                fontFamily: ocrFam,
                origFontName: '',
                fontSize: sz,
                fontWeight: Math.max(wt, isB ? 700 : 400),
                horizontalScale: 1,
                color: fg || '#111111',
                bold: isB,
                italic: !!w0.is_italic,
                underline: false,
                strikethrough: false,
                highlight: null,
                letterSpacing: 0
              }]
            };
            preservedBlock.overlays.push(newOv);
            existing.push({ x0: sx0, y0: syTop, x1: sx1, y1: syBot });
            if (preservedBlock.diagnostics) preservedBlock.diagnostics.ocrRecognized++;
          }
        }
      };

      for (const reg of candRegions) {
        const pad = 3;
        const rx = Math.max(0, Math.floor((reg.x - pad) * scale));
        const ry = Math.max(0, Math.floor((reg.y - pad) * scale));
        const rw = Math.min(pageCv.width - rx, Math.ceil((reg.w + pad * 2) * scale));
        const rh = Math.min(pageCv.height - ry, Math.ceil((reg.h + pad * 2) * scale));
        if (rw < 20 || rh < 10) continue;
        if (!regionHasTextualStrokes(pCtx, rx, ry, rw, rh)) continue;

        const upFactor = rh < 52 ? 2 : 1;
        cropCv.width = rw * upFactor;
        cropCv.height = rh * upFactor;
        cropCtx.imageSmoothingEnabled = true;
        cropCtx.drawImage(pageCv, rx, ry, rw, rh, 0, 0, cropCv.width, cropCv.height);

        let rawLines = [];
        try {
          const res = await runOcrWithPool(cropCv, 1);
          rawLines = (res && res.data && res.data.lines) || [];
        } catch { }

        // Inverted contrast pass for white-on-blue, white-on-red, or mixed-polarity banners
        const invEl = buildInvertedContrastCanvas(cropCtx, cropCv.width, cropCv.height);
        let invLines = [];
        if (invEl) {
          try {
            const invRes = await runOcrWithPool(invEl, 1);
            invLines = (invRes && invRes.data && invRes.data.lines) || [];
          } catch { }
        }

        // On predominantly dark banners/cards, prefer high-contrast inverted OCR lines first so a noisy
        // white-on-dark first pass cannot fragment a full clean line into separate partial overlays.
        const rawScore = rawLines.reduce((s, l) => s + ((l.text || '').trim().length * Math.max(1, l.confidence || 0)), 0);
        const invScore = invLines.reduce((s, l) => s + ((l.text || '').trim().length * Math.max(1, l.confidence || 0)), 0);
        if (invLines.length && invScore >= rawScore) {
          acceptOcrLines(invLines, rx, ry, upFactor, 28);
          acceptOcrLines(rawLines, rx, ry, upFactor, 26);
        } else {
          acceptOcrLines(rawLines, rx, ry, upFactor, 26);
          if (invLines.length) acceptOcrLines(invLines, rx, ry, upFactor, 28);
        }
      }
      cropCv.width = cropCv.height = 1;
      invCv.width = invCv.height = 1;

      // Merge co-linear adjacent OCR fragments on the same baseline with a normal word gap
      const ocrOvs = preservedBlock.overlays.filter((o) => o && o.isOcr && o.runs && o.runs.length);
      if (ocrOvs.length > 1) {
        ocrOvs.sort((a, b) => (a.yTop - b.yTop) || (a.x - b.x));
        const removed = new Set();
        const hexDistSq = (h1, h2) => {
          const p = (h) => {
            const c = String(h || '#000000').replace('#', '');
            return c.length === 6 ? [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)] : [0, 0, 0];
          };
          const a = p(h1), b = p(h2);
          return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
        };
        for (let i = 0; i < ocrOvs.length; i++) {
          const a = ocrOvs[i];
          if (removed.has(a.id)) continue;
          for (let j = i + 1; j < ocrOvs.length; j++) {
            const b = ocrOvs[j];
            if (removed.has(b.id)) continue;
            const ayMid = a.yTop + (a.origH || 10) * 0.5;
            const byMid = b.yTop + (b.origH || 10) * 0.5;
            const minH = Math.min(a.origH || 10, b.origH || 10);
            const maxH = Math.max(a.origH || 10, b.origH || 10);
            if (Math.abs(ayMid - byMid) > Math.max(4.5, minH * 0.45)) continue;
            if (maxH > minH * 1.55) continue;
            const yOv = Math.min(a.yTop + a.origH, b.yTop + b.origH) - Math.max(a.yTop, b.yTop);
            if (yOv < minH * 0.45) continue;
            const left = a.x <= b.x ? a : b;
            const right = left === a ? b : a;
            const gap = right.x - (left.x + left.boxWidth);
            const maxGap = Math.max(12, Math.max(left.runs[0].fontSize || 10, right.runs[0].fontSize || 10) * 1.35);
            if (gap < -4 || gap > maxGap) continue;
            if (hexDistSq(a.runs[0].color, b.runs[0].color) > 3600) continue;
            const mergedTxt = (left.runs[0].text.trim() + ' ' + right.runs[0].text.trim()).replace(/\s+/g, ' ');
            const nx0 = left.x;
            const nx1 = Math.max(left.x + left.boxWidth, right.x + right.boxWidth);
            const ny0 = Math.min(left.yTop, right.yTop);
            const ny1 = Math.max(left.yTop + left.origH, right.yTop + right.origH);
            const lSz = left.runs[0].fontSize || 10, rSz = right.runs[0].fontSize || 10;
            const keepSz = Math.max(lSz, rSz);
            a.x = +nx0.toFixed(2);
            a.yTop = +ny0.toFixed(2);
            a.origYTop = a.yTop;
            a.origH = Math.max(8, +(ny1 - ny0).toFixed(2));
            a.boxWidth = Math.max(14, +(nx1 - nx0).toFixed(1));
            a.origBoxWidth = a.boxWidth;
            a.origText = mergedTxt;
            a.runs[0].text = mergedTxt;
            a.runs[0].fontSize = +keepSz.toFixed(1);
            a.runs[0].bold = !!(left.runs[0].bold || right.runs[0].bold);
            a.runs[0].fontWeight = Math.max(left.runs[0].fontWeight || 400, right.runs[0].fontWeight || 400);
            a.baselineY = +(ph - ny0 - keepSz * 0.85).toFixed(2);
            removed.add(b.id);
          }
        }
        if (removed.size) {
          preservedBlock.overlays = preservedBlock.overlays.filter((o) => !removed.has(o.id));
        }
      }

      assignOverlayColBounds(preservedBlock.overlays, pw);
    } finally {
      pageCv.width = pageCv.height = 1;
    }
  }

  /**
   * Inspects one PDF page: fast-paths scanned pages before running expensive op/image extraction,
   * detects graphically-rich pages to preserve original visual appearance cleanly,
   * and converts text-flow pages into editable Word blocks.
   */
  async function extractSinglePageRaw(pdfDoc, p, docW, docH, preserveAllLayout = true) {
    const page = await pdfDoc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const pw = vp.width || docW, ph = vp.height || docH;

    const tc = await page.getTextContent();
    let rawItems = (tc.items || []).filter((it) => it.str && it.str.trim());
    const ops = await extractOpSignals(page, pw, ph);

    // Transform coordinates into upright viewport space when page has /Rotate (90/180/270)
    const rotDeg = ((page.rotate || 0) % 360 + 360) % 360;
    if (rotDeg !== 0 && typeof pdfjsLib !== 'undefined' && pdfjsLib.Util && pdfjsLib.Util.transform) {
      const rotMat = vp.transform;
      const toUprightPt = (px, py) => {
        const [vx, vyTop] = applyPt(rotMat, px, py);
        return [vx, ph - vyTop];
      };
      rawItems = rawItems.map((it) => {
        const m = pdfjsLib.Util.transform(rotMat, it.transform);
        return { ...it, transform: [m[0], -m[1], -m[2], -m[3], m[4], ph - m[5]] };
      });
      for (const ev of ops.textEvents) {
        const [ux, uy] = toUprightPt(ev.x, ev.y);
        ev.x = ux; ev.y = uy;
      }
      for (const fr of ops.fillRects) {
        const [x0, y0] = toUprightPt(fr.x, fr.y);
        const [x1, y1] = toUprightPt(fr.x + fr.w, fr.y + fr.h);
        fr.x = Math.min(x0, x1); fr.y = Math.min(y0, y1);
        fr.w = Math.abs(x1 - x0); fr.h = Math.abs(y1 - y0);
      }
      const rotBox = (b) => {
        const [x0, y0] = toUprightPt(b.x, b.y);
        const [x1, y1] = toUprightPt(b.x + b.w, b.y + b.h);
        b.x = Math.min(x0, x1); b.y = Math.min(y0, y1);
        b.w = Math.abs(x1 - x0); b.h = Math.abs(y1 - y0);
        b.top = ph - (b.y + b.h); b.bottom = ph - b.y;
      };
      ops.images.forEach(rotBox);
      if (ops.ocrImageBoxes) ops.ocrImageBoxes.forEach(rotBox);
    }

    // Fast scanned-page detection only when BOTH native items and images absent — otherwise check raster OCR
    const hasImageBoxes = (ops.ocrImageBoxes && ops.ocrImageBoxes.length > 0) || (ops.images && ops.images.length > 0);
    if (rawItems.length < 4 && !hasImageBoxes) {
      return { status: 'needs-ocr', p, pw, ph, page };
    }

    // Ensure embedded font descriptors referenced on this page finish decoding before metadata lookup
    const fontKeys = Object.keys(tc.styles || {});
    if (fontKeys.length) {
      const waitFonts = fontKeys
        .filter((k) => !page.commonObjs.has(k) || !page.commonObjs.get(k)?.name)
        .map((k) => new Promise((res) => { try { page.commonObjs.get(k, res); } catch { res(); } }));
      if (waitFonts.length) {
        await Promise.race([Promise.all(waitFonts), new Promise((r) => setTimeout(r, 240))]);
      }
    }

    let fallbackCtx = null;
    const rastScale = 1.5;
    const needsFallbackRender = ops.textEvents.length === 0 || rawItems.some((it) => !matchItemToEvents(it, ops, null, ph, rastScale).hasExplicitColor);
    if (needsFallbackRender) {
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(pw * rastScale);
      cv.height = Math.ceil(ph * rastScale);
      fallbackCtx = cv.getContext('2d', { willReadFrequently: true });
      try {
        await page.render({ canvasContext: fallbackCtx, viewport: page.getViewport({ scale: rastScale }) }).promise;
      } catch (e) {
        if (cv) cv.width = cv.height = 1;
        if (e && /RenderingCancelled/i.test(String(e.name || e.message || e))) return { status: 'cancelled', p, pw, ph, page };
        throw e;
      }
    }

    let visibleCount = 0;
    let rotatedCount = 0;
    for (const it of rawItems) {
      const sig = matchItemToEvents(it, ops, fallbackCtx, ph, rastScale);
      if (!sig.hiddenOcr) visibleCount++;
      if (Math.abs(it.transform[1]) > 0.08 && Math.abs(it.transform[0]) < 0.5) rotatedCount++;
    }

    if (visibleCount < 3 && !hasImageBoxes) {
      if (fallbackCtx) fallbackCtx.canvas.width = fallbackCtx.canvas.height = 1;
      return { status: 'needs-ocr', p, pw, ph, page };
    }

    const tables = detectBorderedTables(ops, rawItems, pw, ph);
    const inTable = (fr) => tables.some((t) =>
      fr.x >= t.xMin - 8 && (fr.x + fr.w) <= t.xMax + 8 &&
      fr.y >= t.yMin - 8 && (fr.y + fr.h) <= t.yMax + 8
    );
    const nonTableColored = ops.fillRects.filter((fr) => fr.color !== '#ffffff' && fr.w > 18 && fr.h > 18 && !inTable(fr));
    const largeColoredBg = nonTableColored.some((fr) => fr.w > pw * 0.25 && fr.h > ph * 0.25);

    // Detect vector-rich charts, colored cards, gradients, transparency, Form XObjects, or rotated diagrams
    const isGraphicalPage =
      ops.shadingCount > 0 ||
      ops.formCount > 0 ||
      ops.curveCount >= 2 ||
      ops.diagCount >= 4 ||
      ops.dashCount > 0 ||
      largeColoredBg ||
      nonTableColored.length >= 3 ||
      rotatedCount > 0 ||
      (ops.alphaCount >= 3 && ops.fillRects.length >= 2);

    // In Edit PDF layout-preservation mode, preserve EVERY native PDF page visually identically to Preview
    if (preserveAllLayout || isGraphicalPage) {
      const preservedBlock = extractPreservedPageModel(page, p, pw, ph, tc, rawItems, ops, fallbackCtx, rastScale);
      if (fallbackCtx) fallbackCtx.canvas.width = fallbackCtx.canvas.height = 1;
      try {
        await extractHybridOcrRegions(page, p, pw, ph, ops, preservedBlock);
      } catch { }
      return {
        status: 'ready',
        isGraphical: true,
        p, pw, ph,
        isOcr: false,
        ocrCompleted: true,
        blocks: [preservedBlock],
        minX: 0,
        maxX: pw,
        minTop: 0,
        maxBot: ph,
        headerCand: null,
        footerCand: null
      };
    }

    let minLeft = pw * 0.5, maxRight = pw * 0.5, minTop = ph * 0.5, maxBot = ph * 0.5;
    for (const it of rawItems) {
      const x0 = it.transform[4], x1 = x0 + (it.width || 0);
      const y = it.transform[5], sz = Math.hypot(it.transform[0], it.transform[1]) || 11;
      const top = ph - y - sz * 0.9, bot = ph - y + sz * 0.25;
      minLeft = Math.min(minLeft, x0);
      maxRight = Math.max(maxRight, x1);
      minTop = Math.min(minTop, top);
      maxBot = Math.max(maxBot, bot);
    }

    const margins = clampDocMargins(pw, ph, { minLeft, maxRight, minTop, maxBot });
    const colLeft = margins.left;
    const colRight = pw - margins.right;
    const styles = tc.styles || {};

    // Identify outer header/footer candidates so multi-page normalization can clean them later
    const topBand = Math.min(54, Math.max(32, margins.top - 4));
    const botBand = Math.min(54, Math.max(32, margins.bottom - 4));
    const topIts = rawItems.filter((it) => ph - it.transform[5] < topBand);
    const botIts = rawItems.filter((it) => it.transform[5] < botBand);
    const headerCand = topIts.length && topIts.length <= 5 ? topIts.map((i) => i.str).join(' ').trim() : null;
    const footerCand = botIts.length && botIts.length <= 5 ? botIts.map((i) => i.str).join(' ').trim() : null;

    const consumedItems = new Set();
    const positionedUnits = [];

    for (const tbl of tables) {
      const gx = tbl.gx, gy = tbl.gy;
      const colWidths = [];
      for (let c = 0; c < gx.length - 1; c++) colWidths.push(Math.max(24, Math.round(gx[c + 1] - gx[c])));
      const rows = [];
      for (let r = 0; r < gy.length - 1; r++) {
        const yTop = gy[r], yBot = gy[r + 1];
        const cells = [];
        for (let c = 0; c < gx.length - 1; c++) {
          const x0 = gx[c], x1 = gx[c + 1];
          const cellIts = rawItems.filter((it) => {
            const ix = it.transform[4] + (it.width || 0) * 0.25;
            const iy = it.transform[5];
            return ix >= x0 - 2 && ix <= x1 + 2 && iy <= yTop + 3 && iy >= yBot - 3;
          });
          cellIts.forEach((it) => consumedItems.add(it));
          const cellLines = clusterVisualLines(cellIts);
          const cellParas = cellLines.length
            ? linesToBlocks(cellLines, page, styles, ops, fallbackCtx, pw, ph, rastScale, x0 + 2, x1 - 2, [])
            : [{
              id: uid('cp'), kind: 'paragraph', headingLevel: 0, align: 'left',
              indentLeft: 0, indentFirst: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: 1.15,
              list: null, isOcr: false,
              runs: [{ text: '', fontFamily: 'Arial', fontSize: 10.5, color: '#000000', bold: false, italic: false, underline: false, strikethrough: false, highlight: null, letterSpacing: 0 }]
            }];
          const bgR = ops.fillRects.find((fr) =>
            fr.color !== '#ffffff' &&
            Math.abs(fr.x - x0) < 6 && Math.abs((fr.x + fr.w) - x1) < 6 &&
            Math.abs(fr.y - yBot) < 6 && Math.abs((fr.y + fr.h) - yTop) < 6
          );
          cells.push({
            bgColor: bgR ? bgR.color : null,
            valign: 'top',
            padding: { top: 4, right: 6, bottom: 4, left: 6 },
            paragraphs: cellParas.filter((b) => b.kind === 'paragraph')
          });
        }
        rows.push({ cells });
      }
      positionedUnits.push({
        topY: ph - tbl.yMax,
        block: {
          id: uid('tbl'),
          kind: 'table',
          borderColor: tbl.borderColor,
          borderWidth: tbl.borderWidth,
          borderless: false,
          colWidths,
          spaceBefore: 6,
          spaceAfter: 8,
          sourcePage: p,
          rows
        }
      });
    }

    const remItems = rawItems.filter((it) => !consumedItems.has(it));
    const multiCol = detectMultiColumnSections(remItems, colLeft, colRight);

    if (multiCol) {
      if (multiCol.above.length) {
        const blks = linesToBlocks(clusterVisualLines(multiCol.above), page, styles, ops, fallbackCtx, pw, ph, rastScale, colLeft, colRight, ops.hLines);
        blks.forEach((b, k) => positionedUnits.push({ topY: ph - multiCol.yTop - 40 + k * 0.01, block: b }));
      }
      const leftBlks = linesToBlocks(clusterVisualLines(multiCol.left), page, styles, ops, fallbackCtx, pw, ph, rastScale, colLeft, multiCol.mid - 8, ops.hLines);
      const rightBlks = linesToBlocks(clusterVisualLines(multiCol.right), page, styles, ops, fallbackCtx, pw, ph, rastScale, multiCol.mid + 8, colRight, ops.hLines);
      const halfW = Math.round((colRight - colLeft - 16) / 2);
      positionedUnits.push({
        topY: ph - multiCol.yTop,
        block: {
          id: uid('cols'),
          kind: 'columns',
          gap: 16,
          colWidths: [halfW, halfW],
          columns: [leftBlks, rightBlks],
          sourcePage: p
        }
      });
      if (multiCol.below.length) {
        const blks = linesToBlocks(clusterVisualLines(multiCol.below), page, styles, ops, fallbackCtx, pw, ph, rastScale, colLeft, colRight, ops.hLines);
        blks.forEach((b, k) => positionedUnits.push({ topY: ph - multiCol.yBot + 10 + k * 0.01, block: b }));
      }
    } else {
      const usableImages = ops.images.filter((im) => im.w >= 20 && im.h >= 20).sort((a, b) => a.top - b.top);
      const visLines = clusterVisualLines(remItems);
      if (!usableImages.length) {
        const blks = linesToBlocks(visLines, page, styles, ops, fallbackCtx, pw, ph, rastScale, colLeft, colRight, ops.hLines);
        blks.forEach((b, k) => positionedUnits.push({ topY: k, block: b }));
      } else {
        let lastCutTop = -1e9;
        for (const im of usableImages) {
          const bandLines = visLines.filter((l) => {
            const ly = ph - l.y;
            return ly > lastCutTop && ly < im.top + 6;
          });
          if (bandLines.length) {
            const blks = linesToBlocks(bandLines, page, styles, ops, fallbackCtx, pw, ph, rastScale, colLeft, colRight, ops.hLines);
            blks.forEach((b, k) => positionedUnits.push({ topY: lastCutTop + 1 + k * 0.01, block: b }));
          }
          const maxW = colRight - colLeft;
          const sc = im.w > maxW ? maxW / im.w : 1;
          const wPt = Math.round(im.w * sc), hPt = Math.round(im.h * sc);
          const cx = im.x + im.w / 2;
          const imAlign = Math.abs(cx - pw / 2) < 28 ? 'center' : (im.x > colLeft + (colRight - colLeft) * 0.5 ? 'right' : 'left');
          positionedUnits.push({
            topY: im.top,
            block: {
              id: uid('img'),
              kind: 'image',
              width: wPt,
              height: hPt,
              align: imAlign,
              spaceBefore: 6,
              spaceAfter: 8,
              objectUrl: im.objectUrl || null,
              dataUrl: im.dataUrl || null,
              bytes: im.bytes,
              mime: im.mime,
              aspect: im.w / Math.max(1, im.h),
              sourcePage: p
            }
          });
          lastCutTop = im.bottom - 4;
        }
        const tailLines = visLines.filter((l) => (ph - l.y) >= lastCutTop);
        if (tailLines.length) {
          const blks = linesToBlocks(tailLines, page, styles, ops, fallbackCtx, pw, ph, rastScale, colLeft, colRight, ops.hLines);
          blks.forEach((b, k) => positionedUnits.push({ topY: lastCutTop + 1 + k * 0.01, block: b }));
        }
      }
    }

    if (fallbackCtx) {
      fallbackCtx.canvas.width = fallbackCtx.canvas.height = 1;
    }

    positionedUnits.sort((a, b) => a.topY - b.topY);
    const blocks = positionedUnits.map((u) => {
      u.block.sourcePage = p;
      return u.block;
    });

    return {
      status: 'ready',
      p, pw, ph,
      isOcr: false,
      ocrCompleted: true,
      blocks,
      minX: minLeft,
      maxX: maxRight,
      minTop,
      maxBot,
      headerCand: headerCand && headerCand.length <= 72 ? headerCand : null,
      footerCand: footerCand && footerCand.length <= 72 ? footerCand : null
    };
  }

  /**
   * Opens a PDF progressively: returns the initial editable DocModel immediately after
   * cache lookup / Page 1 fast probe, while continuing layout extraction and parallel OCR
   * asynchronously in prioritized background batches.
   */
  async function openPdfProgressive(srcBytes, fileName, callbacks = {}) {
    const bytes = srcBytes instanceof Uint8Array ? srcBytes : new Uint8Array(srcBytes);
    const fp = computePdfFingerprint(bytes);
    const preserveAllLayout = callbacks.preserveLayout !== false;

    let pdfDoc = null;
    let pdfDocPromise = null;
    const ensurePdfDoc = async () => {
      if (pdfDoc) return pdfDoc;
      if (!pdfDocPromise) {
        pdfDocPromise = pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise.then((d) => {
          pdfDoc = d;
          return d;
        });
      }
      return pdfDocPromise;
    };

    let graphicsPdfDoc = null;
    let graphicsPdfBytes = null;
    let graphicsPdfPromise = null;
    const preservedPageSet = new Set();
    let docModelRef = null;
    const ensureGraphicsPdfDoc = async () => {
      if (graphicsPdfDoc) return graphicsPdfDoc;
      if (!graphicsPdfPromise) {
        graphicsPdfPromise = (async () => {
          graphicsPdfBytes = await buildGraphicsOnlyPdfBytes(bytes, null);
          if (docModelRef) docModelRef._graphicsPdfBytes = graphicsPdfBytes;
          const d = await pdfjsLib.getDocument({ data: new Uint8Array(graphicsPdfBytes) }).promise;
          graphicsPdfDoc = d;
          return d;
        })();
      }
      return graphicsPdfPromise;
    };

    const cached = await readCachedDoc(fp);
    const isFullCacheHit = !!(
      cached &&
      cached.meta &&
      cached.meta.numPages > 0 &&
      cached.pageMap.size === cached.meta.numPages &&
      (() => {
        for (let p = 1; p <= cached.meta.numPages; p++) {
          const r = cached.pageMap.get(p);
          if (!r || (r.isOcr && !r.ocrCompleted) || !Array.isArray(r.blocks)) return false;
        }
        return true;
      })()
    );

    if (!isFullCacheHit) {
      await ensurePdfDoc();
    }
    const numPages = isFullCacheHit ? cached.meta.numPages : pdfDoc.numPages;

    let pageW = (cached && cached.meta && cached.meta.pageW) || 595.28;
    let pageH = (cached && cached.meta && cached.meta.pageH) || 841.89;
    if (!cached || !cached.meta) {
      const p1 = await pdfDoc.getPage(1);
      const vp1 = p1.getViewport({ scale: 1 });
      pageW = vp1.width || 595.28;
      pageH = vp1.height || 841.89;
    }

    const bounds = {
      minLeft: (cached && cached.meta && cached.meta.minLeft) ?? pageW * 0.5,
      maxRight: (cached && cached.meta && cached.meta.maxRight) ?? pageW * 0.5,
      minTop: (cached && cached.meta && cached.meta.minTop) ?? pageH * 0.5,
      maxBot: (cached && cached.meta && cached.meta.maxBot) ?? pageH * 0.5
    };

    const pageResults = new Array(numPages + 1).fill(null); // index 1..numPages
    const pageMetaCands = new Array(numPages + 1).fill(null);
    const extractQueue = [];
    const ocrQueue = [];
    const ocrEnqueued = new Set();
    const ocrDone = new Set();
    let nativeCount = 0;
    let ocrCount = 0;

    const cachedMap = (cached && cached.pageMap) || new Map();

    // Helper: create placeholder block for unextracted / pending-OCR page
    const makePendingBlock = (p, kind, statusText) => ({
      id: uid(kind === 'scanned-pending' ? 'sp' : 'pp'),
      kind,
      sourcePage: p,
      pageWidth: pageW,
      pageHeight: pageH,
      status: statusText,
      isOcr: kind === 'scanned-pending'
    });

    // Populate Page 1 synchronously (never wait on OCR!) and check cache for remaining pages
    for (let p = 1; p <= numPages; p++) {
      const cRec = cachedMap.get(p);
      if (cRec && (!cRec.isOcr || cRec.ocrCompleted) && Array.isArray(cRec.blocks)) {
        pageResults[p] = cRec.blocks;
        if (cRec.isGraphical || cRec.blocks.some((b) => b && b.kind === 'preserved-page')) {
          preservedPageSet.add(p);
        }
        if (cRec.isOcr) { ocrCount++; ocrDone.add(p); } else nativeCount++;
        if (!cRec.isGraphical) {
          if (cRec.minX != null) bounds.minLeft = Math.min(bounds.minLeft, cRec.minX);
          if (cRec.maxX != null) bounds.maxRight = Math.max(bounds.maxRight, cRec.maxX);
          if (cRec.minTop != null) bounds.minTop = Math.min(bounds.minTop, cRec.minTop);
          if (cRec.maxBot != null) bounds.maxBot = Math.max(bounds.maxBot, cRec.maxBot);
        }
        pageMetaCands[p] = { headerCand: cRec.headerCand, footerCand: cRec.footerCand, isOcr: cRec.isOcr, isGraphical: !!cRec.isGraphical };
        continue;
      }

      if (p === 1) {
        const res1 = await extractSinglePageRaw(pdfDoc, 1, pageW, pageH, preserveAllLayout);
        if (res1.status === 'ready') {
          pageResults[1] = res1.blocks;
          if (res1.isGraphical) preservedPageSet.add(1);
          nativeCount++;
          if (!res1.isGraphical) {
            bounds.minLeft = Math.min(bounds.minLeft, res1.minX);
            bounds.maxRight = Math.max(bounds.maxRight, res1.maxX);
            bounds.minTop = Math.min(bounds.minTop, res1.minTop);
            bounds.maxBot = Math.max(bounds.maxBot, res1.maxBot);
          }
          pageMetaCands[1] = { headerCand: res1.headerCand, footerCand: res1.footerCand, isOcr: false, isGraphical: !!res1.isGraphical };
          writeCachedPagesBatch(fp, [{ ...res1 }]);
        } else {
          pageResults[1] = preserveAllLayout
            ? [buildOcrPreservedBlock(1, res1.pw, res1.ph, [])]
            : [makePendingBlock(1, 'scanned-pending', 'Recognizing text (OCR)…')];
          ocrQueue.push({ p: 1, pw: res1.pw, ph: res1.ph, page: res1.page });
          ocrEnqueued.add(1);
        }
      } else {
        pageResults[p] = preserveAllLayout
          ? [buildOcrPreservedBlock(p, pageW, pageH, [])]
          : [makePendingBlock(p, 'pending-page', 'Loading page…')];
        extractQueue.push(p);
      }
    }

    const margins = (cached && cached.meta && cached.meta.margins)
      ? cached.meta.margins
      : clampDocMargins(pageW, pageH, bounds);

    const initialBlocks = [];
    for (let p = 1; p <= numPages; p++) {
      if (pageResults[p] && pageResults[p].length) initialBlocks.push(...pageResults[p]);
    }
    if (!initialBlocks.length) {
      initialBlocks.push({
        id: uid('p'),
        kind: 'paragraph',
        headingLevel: 0,
        align: 'left',
        indentLeft: 0,
        indentFirst: 0,
        indentRight: 0,
        spaceBefore: 0,
        spaceAfter: 6,
        lineSpacing: 1.2,
        list: null,
        isOcr: ocrQueue.length > 0,
        runs: [{ text: '', fontFamily: 'Arial', fontSize: 11, color: '#000000', bold: false, italic: false, underline: false, strikethrough: false, highlight: null, letterSpacing: 0 }]
      });
    }

    const docModel = {
      _fp: fp,
      sourceName: fileName || 'document.pdf',
      sourceBytes: bytes,
      sourceKind: ocrQueue.length > 0 && nativeCount === 0 ? 'ocr' : (ocrCount > 0 && nativeCount === 0 ? 'ocr' : (ocrCount > 0 ? 'mixed' : 'text')),
      ocrPages: ocrCount,
      nativePages: nativeCount,
      hasPreservedGraphics: preservedPageSet.size > 0,
      originalPageCount: numPages,
      pageSetup: {
        width: pageW,
        height: pageH,
        margins,
        headerHeight: (cached && cached.meta && cached.meta.headerText) ? 24 : 0,
        footerHeight: (cached && cached.meta && cached.meta.footerText) ? 24 : 0
      },
      headerText: (cached && cached.meta && cached.meta.headerText) || null,
      footerText: (cached && cached.meta && cached.meta.footerText) || null,
      blocks: initialBlocks,
      diagnostics: null
    };
    const computeDocDiagnostics = (dm) => {
      const blocks = (dm && dm.blocks) || [];
      let totalNativeItems = 0, nativeOverlays = 0, hiddenOcrPromoted = 0, rotatedOverlays = 0;
      let ocrCandidates = 0, ocrRecognized = 0, ocrSkippedLowConf = 0;
      const pages = [];
      for (const b of blocks) {
        if (!b || b.kind !== 'preserved-page') continue;
        const d = b.diagnostics || {
          page: b.sourcePage,
          totalNativeItems: 0,
          nativeOverlays: (b.overlays || []).filter((o) => !o.isOcr).length,
          hiddenOcrPromoted: 0,
          rotatedOverlays: (b.overlays || []).filter((o) => Math.abs(o.angle || 0) > 0.5).length,
          ocrCandidates: b.isOcrPreserved ? 1 : 0,
          ocrRecognized: (b.overlays || []).filter((o) => o.isOcr).length,
          ocrSkippedLowConf: 0
        };
        totalNativeItems += d.totalNativeItems || 0;
        nativeOverlays += d.nativeOverlays || 0;
        hiddenOcrPromoted += d.hiddenOcrPromoted || 0;
        rotatedOverlays += d.rotatedOverlays || 0;
        ocrCandidates += d.ocrCandidates || 0;
        ocrRecognized += d.ocrRecognized || 0;
        ocrSkippedLowConf += d.ocrSkippedLowConf || 0;
        pages.push(d);
      }
      const diag = {
        pages,
        totalNativeItems,
        nativeOverlays,
        hiddenOcrPromoted,
        rotatedOverlays,
        ocrCandidates,
        ocrRecognized,
        ocrSkippedLowConf,
        totalDetectedRegions: nativeOverlays + hiddenOcrPromoted + ocrRecognized,
        unsupportedRegions: ocrSkippedLowConf
      };
      if (dm) dm.diagnostics = diag;
      if (typeof window !== 'undefined') window.__WP_LAST_DIAGNOSTICS = diag;
      return diag;
    };
    computeDocDiagnostics(docModel);
    docModelRef = docModel;
    if (preservedPageSet.size > 0) {
      ensureGraphicsPdfDoc().catch(() => { });
    }

    if (!cached || !cached.meta) {
      writeCachedDocMeta({
        fp,
        numPages,
        pageW,
        pageH,
        margins,
        headerText: docModel.headerText,
        footerText: docModel.footerText,
        ...bounds
      });
    }

    let cancelled = false;
    let priorityPage = 1;
    let extractDoneCount = numPages - extractQueue.length;
    let ocrWaitersWake = [];
    const activePreviewTasks = new Map(); // canvas -> pdf.js RenderTask

    const sortByPriority = (arr, getPage) => {
      if (arr.length <= 1) return;
      arr.sort((a, b) => {
        const pa = getPage(a), pb = getPage(b);
        const da = Math.abs(pa - priorityPage) + (pa < priorityPage ? 0.35 : 0);
        const db = Math.abs(pb - priorityPage) + (pb < priorityPage ? 0.35 : 0);
        return da - db;
      });
    };

    const emitStateCounts = () => ({
      totalPages: numPages,
      extractedPages: extractDoneCount,
      ocrCompleted: ocrDone.size,
      ocrTotal: cached ? (Array.from(cachedMap.values()).filter((r) => r.isOcr).length + ocrEnqueued.size) : ocrEnqueued.size,
      pendingExtract: extractQueue.length,
      pendingOcr: Math.max(0, ocrEnqueued.size - ocrDone.size)
    });

    const pendingBatch = [];
    let batchTimer = null;
    const flushBatch = () => {
      if (batchTimer) { clearTimeout(batchTimer); batchTimer = null; }
      if (!pendingBatch.length || cancelled) return;
      const patches = pendingBatch.splice(0, pendingBatch.length);
      computeDocDiagnostics(docModel);
      if (callbacks.onBatchReady) {
        callbacks.onBatchReady(patches, emitStateCounts());
      }
    };

    const queueBatchPatch = (patch, immediate = false) => {
      pendingBatch.push(patch);
      if (immediate || Math.abs(patch.sourcePage - priorityPage) <= 2 || pendingBatch.length >= 2) {
        flushBatch();
      } else if (!batchTimer) {
        batchTimer = setTimeout(flushBatch, 32);
      }
    };

    const cacheWriteBuf = [];
    let cacheFlushTimer = null;
    const flushCacheBuf = async () => {
      if (cacheFlushTimer) { clearTimeout(cacheFlushTimer); cacheFlushTimer = null; }
      if (!cacheWriteBuf.length) return;
      const slice = cacheWriteBuf.splice(0, cacheWriteBuf.length);
      await writeCachedPagesBatch(fp, slice);
    };
    const scheduleCacheWrite = (rec) => {
      cacheWriteBuf.push(rec);
      if (cacheWriteBuf.length >= 6) flushCacheBuf();
      else if (!cacheFlushTimer) cacheFlushTimer = setTimeout(flushCacheBuf, 250);
    };

    const notifyOcrAvailable = () => {
      while (ocrWaitersWake.length) {
        const w = ocrWaitersWake.shift();
        w();
      }
    };

    const runOcrWorkerLoop = async (workerIdx) => {
      while (!cancelled) {
        if (ocrQueue.length) {
          sortByPriority(ocrQueue, (item) => item.p);
          const job = ocrQueue.shift();
          if (!job || ocrDone.has(job.p)) continue;
          const hint = Math.min(OCR_POOL_LIMIT, Math.max(1, ocrQueue.length + 1));
          let ocrRes;
          try {
            ocrRes = await extractScannedPageViaOcr(job.page, job.p, job.pw, job.ph, hint);
          } catch (err) {
            if (cancelled || /Transport destroyed|RenderingCancelled|worker/i.test(String(err?.message || err))) break;
            throw err;
          }
          if (cancelled) break;
          ocrDone.add(job.p);
          ocrCount++;
          const ocrBlocks = preserveAllLayout
            ? [buildOcrPreservedBlock(job.p, job.pw, job.ph, ocrRes.lines || [])]
            : ocrRes.blocks;
          pageResults[job.p] = ocrBlocks;
          pageMetaCands[job.p] = { headerCand: null, footerCand: null, isOcr: true };
          scheduleCacheWrite({
            p: job.p,
            pw: job.pw,
            ph: job.ph,
            isOcr: true,
            ocrCompleted: true,
            minX: ocrRes.minX,
            maxX: ocrRes.maxX,
            minTop: ocrRes.minTop,
            maxBot: ocrRes.maxBot,
            blocks: ocrBlocks
          });
          queueBatchPatch({
            sourcePage: job.p,
            blocks: ocrBlocks,
            isOcr: true,
            bounds: { minLeft: ocrRes.minX, maxRight: ocrRes.maxX, minTop: ocrRes.minTop, maxBot: ocrRes.maxBot }
          });
          continue;
        }
        // Only wait while extractQueue might still discover more scanned pages
        if (extractQueue.length > 0 && workerIdx < OCR_POOL_LIMIT) {
          await new Promise((res) => ocrWaitersWake.push(res));
          continue;
        }
        break;
      }
    };

    let ocrLoopsPromise = null;
    const ensureOcrLoopsStarted = () => {
      if (ocrLoopsPromise || (!ocrQueue.length && !extractQueue.length)) return;
      const numWorkers = ocrQueue.length > 1 || extractQueue.length > 3 ? OCR_POOL_LIMIT : 1;
      const loops = [];
      for (let w = 0; w < numWorkers; w++) loops.push(runOcrWorkerLoop(w));
      ocrLoopsPromise = Promise.all(loops).then(() => { ocrLoopsPromise = null; });
    };

    const yieldFrameBudget = () => new Promise((r) => setTimeout(r, 0));

    const runBackground = async () => {
      try {
        if (ocrQueue.length) ensureOcrLoopsStarted();

        let sliceStart = performance.now();
        while (!cancelled && extractQueue.length) {
          sortByPriority(extractQueue, (p) => p);
          const p = extractQueue.shift();
          let res;
          try {
            res = await extractSinglePageRaw(pdfDoc, p, pageW, pageH, preserveAllLayout);
          } catch (err) {
            if (cancelled || /Transport destroyed|RenderingCancelled|worker/i.test(String(err?.message || err))) break;
            throw err;
          }
          if (cancelled) break;
          extractDoneCount++;

          if (res.status === 'ready') {
            nativeCount++;
            pageResults[p] = res.blocks;
            if (res.isGraphical) {
              preservedPageSet.add(p);
              docModel.hasPreservedGraphics = true;
              if (!graphicsPdfPromise) ensureGraphicsPdfDoc().catch(() => { });
            } else {
              bounds.minLeft = Math.min(bounds.minLeft, res.minX);
              bounds.maxRight = Math.max(bounds.maxRight, res.maxX);
              bounds.minTop = Math.min(bounds.minTop, res.minTop);
              bounds.maxBot = Math.max(bounds.maxBot, res.maxBot);
            }
            pageMetaCands[p] = { headerCand: res.headerCand, footerCand: res.footerCand, isOcr: false, isGraphical: !!res.isGraphical };
            scheduleCacheWrite({ ...res });
            queueBatchPatch({
              sourcePage: p,
              blocks: res.blocks,
              isOcr: false,
              isGraphical: !!res.isGraphical,
              bounds
            });
          } else {
            const pendBlock = preserveAllLayout
              ? buildOcrPreservedBlock(p, res.pw, res.ph, [])
              : makePendingBlock(p, 'scanned-pending', 'Recognizing text (OCR)…');
            pageResults[p] = [pendBlock];
            if (!ocrEnqueued.has(p)) {
              ocrEnqueued.add(p);
              ocrQueue.push({ p, pw: res.pw, ph: res.ph, page: res.page });
              ensureOcrLoopsStarted();
              notifyOcrAvailable();
            }
            queueBatchPatch({
              sourcePage: p,
              blocks: [pendBlock],
              isOcr: true,
              isPendingOcr: true
            });
          }

          // Yield frequently so main thread never triggers >50ms long tasks on huge PDFs
          if (performance.now() - sliceStart >= 8) {
            await yieldFrameBudget();
            sliceStart = performance.now();
          }
        }

        notifyOcrAvailable();
        if (ocrLoopsPromise) await ocrLoopsPromise;
        flushBatch();

        if (cancelled) return docModel;

        // Multi-page header/footer detection once pages finish
        let headerText = docModel.headerText;
        let footerText = docModel.footerText;
        if (!cached && numPages >= 2 && nativeCount >= 2) {
          const topCands = [], botCands = [];
          for (let p = 1; p <= numPages; p++) {
            const c = pageMetaCands[p];
            if (!c || c.isOcr || c.isGraphical) continue;
            if (c.headerCand) topCands.push({ p, text: c.headerCand });
            if (c.footerCand) botCands.push({ p, text: c.footerCand });
          }
          const minMatch = Math.max(2, Math.ceil(numPages * 0.5));
          const normPgNum = (s, p) => s.replace(new RegExp('\\b' + p + '\\b', 'g'), '{page}').replace(/\b\d+\b(?=\s*$)/, '{page}');
          if (topCands.length >= minMatch) {
            const pats = topCands.map((c) => normPgNum(c.text, c.p));
            if (pats.every((x) => x === pats[0]) && pats[0]) headerText = pats[0];
          }
          if (botCands.length >= minMatch) {
            const pats = botCands.map((c) => normPgNum(c.text, c.p));
            if (pats.every((x) => x === pats[0]) && pats[0]) footerText = pats[0];
          }
        }

        const finalMargins = clampDocMargins(pageW, pageH, bounds);
        const sourceKind = ocrCount === 0 ? 'text' : (nativeCount === 0 ? 'ocr' : 'mixed');
        docModel.sourceKind = sourceKind;
        docModel.ocrPages = ocrCount;
        docModel.nativePages = nativeCount;
        docModel.hasPreservedGraphics = preservedPageSet.size > 0;
        docModel.pageSetup.margins = finalMargins;
        docModel.headerText = headerText;
        docModel.footerText = footerText;
        const mergedPages = [];
        for (let pi = 1; pi <= numPages; pi++) {
          if (pageResults[pi] && pageResults[pi].length) mergedPages.push(...pageResults[pi]);
        }
        computeDocDiagnostics({ blocks: mergedPages });
        if (mergedPages.length && typeof window !== 'undefined') docModel.diagnostics = window.__WP_LAST_DIAGNOSTICS;

        await Promise.all([
          writeCachedDocMeta({
            fp,
            numPages,
            pageW,
            pageH,
            margins: finalMargins,
            headerText,
            footerText,
            ...bounds
          }),
          flushCacheBuf()
        ]);

        if (callbacks.onAllDone) callbacks.onAllDone(docModel, emitStateCounts());
        return docModel;
      } catch (err) {
        if (cancelled || /Transport destroyed|RenderingCancelled|worker/i.test(String(err?.message || err))) return docModel;
        throw err;
      }
    };

    const renderDocPageToCanvas = async (getDocFn, pageNum, canvas, desiredScale) => {
      if (cancelled || !canvas) return false;
      const tok = (canvas._ppRenderTok = (canvas._ppRenderTok || 0) + 1);
      const prevTask = activePreviewTasks.get(canvas);
      if (prevTask) {
        try { prevTask.cancel(); } catch { }
        activePreviewTasks.delete(canvas);
        try { await prevTask.promise; } catch { }
      }
      if (cancelled || canvas._ppRenderTok !== tok) return false;
      let tmpCv = null;
      try {
        const doc = await getDocFn();
        if (cancelled || !doc || canvas._ppRenderTok !== tok) return false;
        const page = await doc.getPage(pageNum);
        if (cancelled || canvas._ppRenderTok !== tok) return false;
        const vp = page.getViewport({ scale: desiredScale });
        const w = Math.max(1, Math.round(vp.width));
        const h = Math.max(1, Math.round(vp.height));
        const useBuf = canvas.width > 16 && (Math.abs(canvas.width - w) > 2 || Math.abs(canvas.height - h) > 2);
        const targetCv = useBuf ? (tmpCv = document.createElement('canvas')) : canvas;
        if (targetCv.width !== w || targetCv.height !== h) {
          targetCv.width = w;
          targetCv.height = h;
        }
        const ctx = targetCv.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        const rt = page.render({ canvasContext: ctx, viewport: vp });
        activePreviewTasks.set(canvas, rt);
        await rt.promise;
        if (activePreviewTasks.get(canvas) === rt) activePreviewTasks.delete(canvas);
        if (cancelled || canvas._ppRenderTok !== tok) return false;
        if (useBuf && tmpCv) {
          canvas.width = w;
          canvas.height = h;
          const dst = canvas.getContext('2d');
          dst.setTransform(1, 0, 0, 1, 0, 0);
          dst.drawImage(tmpCv, 0, 0);
        }
        return true;
      } catch {
        return false;
      } finally {
        if (tmpCv) { tmpCv.width = tmpCv.height = 0; tmpCv = null; }
      }
    };

    const allDoneSync = extractQueue.length === 0 && ocrQueue.length === 0;
    const bgPromise = allDoneSync
      ? Promise.resolve(docModel).then((m) => {
        if (callbacks.onAllDone) callbacks.onAllDone(m, emitStateCounts());
        return m;
      })
      : runBackground();

    return {
      fp,
      docModel,
      fromCache: isFullCacheHit,
      allDoneSync,
      cachedMetrics: (cached && cached.metrics) || null,
      bgPromise,
      setPriorityPage(p) {
        const clamped = Math.max(1, Math.min(numPages, p | 0));
        if (priorityPage !== clamped) {
          priorityPage = clamped;
          sortByPriority(extractQueue, (n) => n);
          sortByPriority(ocrQueue, (o) => o.p);
        }
      },
      async renderPageCanvas(pageNum, canvas, desiredScale) {
        return renderDocPageToCanvas(ensurePdfDoc, pageNum, canvas, desiredScale);
      },
      async renderGraphicsPageCanvas(pageNum, canvas, desiredScale) {
        return renderDocPageToCanvas(ensureGraphicsPdfDoc, pageNum, canvas, desiredScale);
      },
      async getGraphicsPdfBytes() {
        if (!preservedPageSet.size && !(docModel.blocks || []).some((b) => b && b.kind === 'preserved-page')) return null;
        if (graphicsPdfBytes) return graphicsPdfBytes;
        await ensureGraphicsPdfDoc();
        return graphicsPdfBytes;
      },
      cancelPageCanvas(canvas) {
        const prevTask = activePreviewTasks.get(canvas);
        if (prevTask) {
          try { prevTask.cancel(); } catch { }
          activePreviewTasks.delete(canvas);
        }
      },
      async ensureAll() {
        await bgPromise;
        return docModel;
      },
      getStats: emitStateCounts,
      destroy() {
        cancelled = true;
        if (batchTimer) clearTimeout(batchTimer);
        flushCacheBuf();
        extractQueue.length = 0;
        ocrQueue.length = 0;
        notifyOcrAvailable();
        for (const rt of activePreviewTasks.values()) {
          try { rt.cancel(); } catch { }
        }
        activePreviewTasks.clear();
        if (graphicsPdfDoc) {
          try { graphicsPdfDoc.destroy(); } catch { }
          graphicsPdfDoc = null;
        }
        if (pdfDoc) {
          try { pdfDoc.destroy(); } catch { }
          pdfDoc = null;
        }
      }
    };
  }

  /**
   * Backward-compatible synchronous-style full extraction API.
   */
  async function extractPdfToDocModel(bytes, fileName, onProgress, opts = {}) {
    let modelRef = null;
    const ctrl = await openPdfProgressive(bytes, fileName, {
      preserveLayout: opts.preserveLayout !== undefined ? !!opts.preserveLayout : false,
      onBatchReady(patches, stats) {
        if (modelRef && patches && patches.length) {
          for (const pt of patches) {
            const blocks = modelRef.blocks;
            for (let i = blocks.length - 1; i >= 0; i--) {
              const b = blocks[i];
              if (b.sourcePage === pt.sourcePage && (b.kind === 'pending-page' || b.kind === 'scanned-pending' || b.isPlaceholder)) {
                blocks.splice(i, 1, ...pt.blocks);
              }
            }
          }
        }
        if (onProgress) onProgress(stats.extractedPages, stats.totalPages, stats.pendingOcr ? 'Recognizing scanned text…' : 'Extracting document layout…');
      }
    });
    modelRef = ctrl.docModel;
    const doc = await ctrl.ensureAll();
    // Assemble final ordered blocks safely
    const finalBlocks = [...ctrl.docModel.blocks];
    doc.blocks = finalBlocks;
    ctrl.destroy();
    return doc;
  }

  window.PDF_STRUCT = {
    FONT_STACKS,
    openPdfProgressive,
    extractPdfToDocModel,
    buildGraphicsOnlyPdfBytes,
    extractOpSignals,
    matchItemToEvents,
    resolveFontMeta,
    detectMultiColumnSections,
    detectListPrefix,
    sampleCanvasTextColor,
    getTesseractWorker,
    prewarmOcrWorker,
    runOcrWithPool,
    clearDocCache,
    saveCachedMetrics,
    computePdfFingerprint,
    terminateAllOcrWorkers
  };
})();
