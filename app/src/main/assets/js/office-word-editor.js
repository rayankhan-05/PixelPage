/**
 * PixelPage WPS-Style Word (.docx) Editor
 * Lossless OOXML JSZip package parser & writer preserving untouched parts,
 * paginated A4/Letter white-paper surfaces with corner crop marks, live character count,
 * live cursor & reflow across pages, Format/Paragraph/Image(Mine|Fonts|Image|Icons)/Insert/Tools sheets.
 * Zero AI features by design.
 */
(function () {
  'use strict';

  const SH = () => window.OFFICE_EDITOR_SHELL;
  const esc = (s) => SH().esc(s);
  const xesc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const ch = (el, n) => el ? [...el.children].filter((c) => c.localName === n) : [];
  const c1 = (el, n) => el ? ([...el.children].find((c) => c.localName === n) || null) : null;
  const deep = (el, n) => el ? [...el.getElementsByTagNameNS('*', n)] : [];
  const aW = (el, n) => {
    if (!el) return null;
    const v = el.getAttribute(n);
    if (v !== null) return v;
    const loc = n.includes(':') ? n.split(':')[1] : n;
    for (const at of el.attributes) if (at.localName === loc) return at.value;
    return null;
  };
  const mkTblCell = (over) => ({
    text: '', colspan: 1, rowspan: 1, vMergeCont: false, hMerged: false,
    fill: '', hAlign: 'left', vAlign: 'top', bold: false, fontSize: 11, color: '#111111', borders: null,
    images: [], pad: null,
    ...over
  });
  const tblCellText = (c) => (typeof c === 'string' ? c : (c && c.text != null ? String(c.text) : ''));

  const wordFontCss = (f) => {
    const n = String(f || 'Calibri').trim();
    const low = n.toLowerCase();
    if (/times|bookman|palatino|garamond|century|serif/.test(low) && !/sans/.test(low)) return `'${n}','Tinos','Caladea','Times New Roman',serif`;
    if (/cambria/.test(low)) return `'${n}','Caladea','Tinos',serif`;
    if (/georgia/.test(low)) return `'${n}','Gelasio','Tinos',serif`;
    if (/courier|consolas|mono/.test(low)) return `'${n}','Cousine','Courier New',monospace`;
    if (/arial|tahoma|helvetica|verdana|segoe/.test(low)) return `'${n}','Arimo','Carlito','NotoSans',Arial,sans-serif`;
    return `'${n}','Carlito','Arimo','NotoSans',Arial,sans-serif`;
  };
  let _wmc = null, _wmcF = '';
  const wordMeasureW = (txt, fontCss) => {
    if (!_wmc) _wmc = document.createElement('canvas').getContext('2d');
    if (_wmcF !== fontCss) { _wmc.font = fontCss; _wmcF = fontCss; }
    return _wmc.measureText(String(txt || '')).width;
  };

  function guessImageMime(path, bytes) {
    const ext = String(path || '').split('.').pop().toLowerCase();
    const map = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml', emf: 'image/x-emf', wmf: 'image/x-wmf' };
    if (map[ext]) return map[ext];
    if (bytes && bytes.length >= 4) {
      if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
      if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
      if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
      if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
    }
    return 'image/png';
  }

  function decodeMetafileToPngUrl(bytes, isEmf, wPx = 220, hPx = 150) {
    try {
      // Check if an embedded PNG/JPEG/BMP DIB payload exists inside EMF/WMF
      if (bytes && bytes.length > 40) {
        for (let i = 0; i < bytes.length - 8; i++) {
          if (bytes[i] === 0x89 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x47) {
            return URL.createObjectURL(new Blob([bytes.subarray(i)], { type: 'image/png' }));
          }
          if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
            return URL.createObjectURL(new Blob([bytes.subarray(i)], { type: 'image/jpeg' }));
          }
        }
      }
      const cv = document.createElement('canvas');
      cv.width = Math.max(80, Math.min(600, Math.round(wPx || 220)));
      cv.height = Math.max(60, Math.min(600, Math.round(hPx || 150)));
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, cv.width - 4, cv.height - 4);
      ctx.fillStyle = '#475569';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(isEmf ? 'EMF Graphic' : 'WMF Graphic', cv.width / 2, cv.height / 2 + 4);
      return cv.toDataURL('image/png');
    } catch { return ''; }
  }

  function resolveZipFile(z, p) {
    const clean = String(p || '').replace(/^\/+/, '');
    if (z.file(clean)) return z.file(clean);
    const low = clean.toLowerCase();
    for (const k of Object.keys(z.files)) if (!z.files[k].dir && k.toLowerCase() === low) return z.files[k];
    return null;
  }

  function xmlParse(s) {
    if (!s) return null;
    const d = new DOMParser().parseFromString(String(s).replace(/^\uFEFF/, ''), 'application/xml');
    return d && d.documentElement && d.documentElement.localName !== 'parsererror' ? d : null;
  }

  const BUNDLED_ICONS = [
    { name: 'Checkmark', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="#2563eb" fill-opacity=".16" stroke="#2563eb" stroke-width="4"/><path d="M18 33l9 9 19-19" fill="none" stroke="#2563eb" stroke-width="5" stroke-linecap="round"/></svg>' },
    { name: 'Star', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 6l7.8 16 17.6 2.5-12.7 12.4 3 17.5L32 46.2 16.3 54.4l3-17.5L6.6 24.5 24.2 22z" fill="#f59e0b" stroke="#b45309" stroke-width="3"/></svg>' },
    { name: 'Badge', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 48"><rect x="3" y="3" width="114" height="42" rx="8" fill="#16a34a" fill-opacity=".15" stroke="#16a34a" stroke-width="4"/><text x="60" y="30" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="17" fill="#15803d">VERIFIED</text></svg>' },
    { name: 'Chart', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="10" y="32" width="10" height="22" fill="#3b82f6"/><rect x="27" y="18" width="10" height="36" fill="#16a34a"/><rect x="44" y="10" width="10" height="44" fill="#ea580c"/></svg>' },
    { name: 'Arrow', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M8 32h40M36 16l18 16-18 16" fill="none" stroke="#1e293b" stroke-width="6" stroke-linecap="round"/></svg>' },
    { name: 'Note', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="12" y="8" width="40" height="48" rx="4" fill="#fef08a" stroke="#ca8a04" stroke-width="3"/><path d="M20 22h24M20 32h24M20 42h16" stroke="#854d0e" stroke-width="3"/></svg>' }
  ];

  function readImageHeaderDims(bytes, mime) {
    try {
      if (!bytes || bytes.length < 16) return null;
      // PNG IHDR
      if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes.length >= 24) {
        const w = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
        const h = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
        if (w > 0 && h > 0) return { natW: w >>> 0, natH: h >>> 0 };
      }
      // GIF
      if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes.length >= 10) {
        const w = bytes[6] | (bytes[7] << 8);
        const h = bytes[8] | (bytes[9] << 8);
        if (w > 0 && h > 0) return { natW: w, natH: h };
      }
      // BMP
      if (bytes[0] === 0x42 && bytes[1] === 0x4d && bytes.length >= 26) {
        const w = bytes[18] | (bytes[19] << 8) | (bytes[20] << 16) | (bytes[21] << 24);
        const hRaw = bytes[22] | (bytes[23] << 8) | (bytes[24] << 16) | (bytes[25] << 24);
        const h = Math.abs(hRaw | 0);
        if (w > 0 && h > 0) return { natW: w >>> 0, natH: h };
      }
      // JPEG SOF0..SOF11
      if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        let i = 2;
        while (i + 8 < bytes.length) {
          if (bytes[i] !== 0xff) { i++; continue; }
          while (i < bytes.length && bytes[i] === 0xff) i++;
          if (i >= bytes.length) break;
          const mk = bytes[i++];
          if (mk === 0xd8 || mk === 0xd9 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) continue;
          if (i + 2 > bytes.length) break;
          const len = (bytes[i] << 8) | bytes[i + 1];
          if ((mk >= 0xc0 && mk <= 0xc3) || (mk >= 0xc5 && mk <= 0xc7) || (mk >= 0xc9 && mk <= 0xcb) || (mk >= 0xcd && mk <= 0xcf)) {
            if (i + 7 <= bytes.length) {
              const h = (bytes[i + 3] << 8) | bytes[i + 4];
              const w = (bytes[i + 5] << 8) | bytes[i + 6];
              if (w > 0 && h > 0) return { natW: w, natH: h };
            }
            break;
          }
          i += Math.max(2, len);
        }
      }
      // WebP (RIFF....WEBP VP8/VP8L/VP8X)
      if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes.length >= 30) {
        if (bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
          const tag = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
          if (tag === 'VP8X' && bytes.length >= 30) {
            const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
            const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
            if (w > 0 && h > 0) return { natW: w, natH: h };
          } else if (tag === 'VP8L' && bytes.length >= 25) {
            const b0 = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
            const w = (b0 & 0x3fff) + 1, h = ((b0 >> 14) & 0x3fff) + 1;
            if (w > 0 && h > 0) return { natW: w, natH: h };
          } else if (tag === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
            const w = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
            const h = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
            if (w > 0 && h > 0) return { natW: w, natH: h };
          }
        }
      }
      // SVG viewBox / width / height
      if (mime === 'image/svg+xml' || (bytes[0] === 0x3c)) {
        const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
        if (/<svg\b/i.test(head)) {
          const vb = /viewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)/i.exec(head);
          if (vb && +vb[1] > 0 && +vb[2] > 0) return { natW: +vb[1], natH: +vb[2] };
          const wm = /\bwidth\s*=\s*["']([\d.]+)/i.exec(head), hm = /\bheight\s*=\s*["']([\d.]+)/i.exec(head);
          if (wm && hm && +wm[1] > 0 && +hm[1] > 0) return { natW: +wm[1], natH: +hm[1] };
        }
      }
    } catch {}
    return null;
  }

  async function parseDocxModel(rawBytes) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const z = await JSZip.loadAsync(rawBytes);
    const rd = async (p) => { const f = resolveZipFile(z, p); return f ? f.async('string') : null; };
    const rb = async (p) => { const f = resolveZipFile(z, p); return f ? f.async('uint8array') : null; };
    let _lastYieldTs = performance.now();
    const _yieldParse = async () => {
      if (performance.now() - _lastYieldTs > 22) {
        await new Promise((r) => setTimeout(r, 0));
        _lastYieldTs = performance.now();
      }
    };

    const docXml = await rd('word/document.xml');
    const doc = xmlParse(docXml);
    const relsXml = await rd('word/_rels/document.xml.rels');
    const relsDoc = xmlParse(relsXml);
    const stylesDoc = xmlParse(await rd('word/styles.xml'));
    const themeDoc = xmlParse(await rd('word/theme/theme1.xml'));
    const settingsDoc = xmlParse(await rd('word/settings.xml'));
    const evenOddHeaders = !!(settingsDoc && deep(settingsDoc.documentElement, 'evenAndOddHeaders').length);

    const themeColors = {};
    let themeMajorFont = '', themeMinorFont = '';
    if (themeDoc) {
      const clr = deep(themeDoc.documentElement, 'clrScheme')[0];
      if (clr) {
        for (const c of clr.children) {
          const sr = c1(c, 'srgbClr'), sy = c1(c, 'sysClr');
          const v = (sr && sr.getAttribute('val')) || (sy && (sy.getAttribute('lastClr') || sy.getAttribute('val')));
          if (v && /^[0-9a-fA-F]{6}$/.test(v)) themeColors[c.localName] = v.toLowerCase();
        }
      }
      const fs = deep(themeDoc.documentElement, 'fontScheme')[0];
      if (fs) {
        const mj = c1(c1(fs, 'majorFont'), 'latin'), mn = c1(c1(fs, 'minorFont'), 'latin');
        if (mj && mj.getAttribute('typeface')) themeMajorFont = mj.getAttribute('typeface');
        if (mn && mn.getAttribute('typeface')) themeMinorFont = mn.getAttribute('typeface');
      }
    }
    const THM_MAP = { text1: 'dk1', text2: 'dk2', background1: 'lt1', background2: 'lt2', dk1: 'dk1', lt1: 'lt1', dk2: 'dk2', lt2: 'lt2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hyperlink: 'hlink', followedHyperlink: 'folHlink' };
    const resolveWordColor = (el, attr = 'w:val', thAttr = 'w:themeColor', fallback = null) => {
      if (!el) return fallback;
      const v = aW(el, attr);
      const tc = aW(el, thAttr);
      if (tc && THM_MAP[tc] && themeColors[THM_MAP[tc]]) {
        const h = themeColors[THM_MAP[tc]];
        const n = parseInt(h, 16);
        let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        const sh = aW(el, attr === 'w:fill' ? 'w:themeFillShade' : 'w:themeShade');
        const ti = aW(el, attr === 'w:fill' ? 'w:themeFillTint' : 'w:themeTint');
        if (sh) { const f = parseInt(sh, 16) / 255; r *= f; g *= f; b *= f; }
        else if (ti) { const f = parseInt(ti, 16) / 255; r = 255 - (255 - r) * f; g = 255 - (255 - g) * f; b = 255 - (255 - b) * f; }
        const clamp = (x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0');
        return '#' + clamp(r) + clamp(g) + clamp(b);
      }
      if (v && v !== 'auto' && v !== 'none' && /^[0-9a-fA-F]{6}$/.test(v)) return '#' + v.toLowerCase();
      return fallback;
    };

    // Parse docDefaults + style map from styles.xml
    const docDefaults = { fontName: themeMinorFont || 'Calibri', fontSize: 11, align: 'left', lineSpacing: 1.15, linePx: 0, lineRule: 'auto', spaceBefore: 0, spaceAfter: 6 };
    const styleById = {};
    if (stylesDoc) {
      const dd = c1(stylesDoc.documentElement, 'docDefaults');
      if (dd) {
        const dr = c1(c1(dd, 'rPrDefault'), 'rPr');
        const dp = c1(c1(dd, 'pPrDefault'), 'pPr');
        if (dr) {
          const rf = c1(dr, 'rFonts');
          let fn = rf && (aW(rf, 'w:ascii') || aW(rf, 'w:hAnsi'));
          const at = rf && (aW(rf, 'w:asciiTheme') || aW(rf, 'w:hAnsiTheme'));
          if (at) fn = (/major/i.test(at) ? themeMajorFont : themeMinorFont) || fn;
          if (fn) docDefaults.fontName = fn;
          const sz = c1(dr, 'sz');
          if (sz && aW(sz, 'w:val')) docDefaults.fontSize = +aW(sz, 'w:val') / 2;
        }
        if (dp) {
          const sp = c1(dp, 'spacing');
          if (sp) {
            if (aW(sp, 'w:before') != null) docDefaults.spaceBefore = Math.round(+aW(sp, 'w:before') / 20 * 1.333);
            if (aW(sp, 'w:after') != null) docDefaults.spaceAfter = Math.round(+aW(sp, 'w:after') / 20 * 1.333);
            if (aW(sp, 'w:line')) {
              const lr = aW(sp, 'w:lineRule') || 'auto';
              docDefaults.lineRule = lr;
              if (lr === 'exact' || lr === 'atLeast') {
                docDefaults.linePx = Math.max(2, Math.round((+aW(sp, 'w:line') / 20) * 1.333));
                docDefaults.lineSpacing = Math.max(lr === 'exact' ? 0.5 : 1, docDefaults.linePx / Math.max(8, Math.round(docDefaults.fontSize * 1.333)));
              } else {
                docDefaults.lineSpacing = Math.max(1, +aW(sp, 'w:line') / 240);
              }
            }
          }
          const jc = c1(dp, 'jc');
          if (jc && aW(jc, 'w:val')) docDefaults.align = aW(jc, 'w:val') === 'both' ? 'justify' : aW(jc, 'w:val');
        }
      }
      for (const st of ch(stylesDoc.documentElement, 'style')) {
        const sid = aW(st, 'w:styleId');
        if (!sid) continue;
        const pPr = c1(st, 'pPr'), rPr = c1(st, 'rPr'), sp = pPr && c1(pPr, 'spacing'), jc = pPr && c1(pPr, 'jc');
        const rf = rPr && c1(rPr, 'rFonts');
        let stFont = rf ? (aW(rf, 'w:ascii') || aW(rf, 'w:hAnsi')) : null;
        const stAt = rf && (aW(rf, 'w:asciiTheme') || aW(rf, 'w:hAnsiTheme'));
        if (stAt) stFont = (/major/i.test(stAt) ? themeMajorFont : themeMinorFont) || stFont;
        const spLr = sp ? (aW(sp, 'w:lineRule') || null) : null;
        const spLine = sp && aW(sp, 'w:line') ? +aW(sp, 'w:line') : 0;
        const spSz = rPr && c1(rPr, 'sz') ? +aW(c1(rPr, 'sz'), 'w:val') / 2 : null;
        const refPx = Math.max(8, Math.round((spSz || docDefaults.fontSize) * 1.333));
        const lrIsPx = spLine && (spLr === 'exact' || spLr === 'atLeast');
        styleById[sid] = {
          base: aW(c1(st, 'basedOn'), 'w:val') || '',
          fontSize: spSz,
          fontName: stFont,
          bold: rPr && c1(rPr, 'b') ? aW(c1(rPr, 'b'), 'w:val') !== '0' : null,
          italic: rPr && c1(rPr, 'i') ? aW(c1(rPr, 'i'), 'w:val') !== '0' : null,
          color: resolveWordColor(rPr && c1(rPr, 'color'), 'w:val', 'w:themeColor', null),
          align: jc ? (aW(jc, 'w:val') === 'both' ? 'justify' : aW(jc, 'w:val')) : null,
          spaceBefore: sp && aW(sp, 'w:before') != null ? Math.round(+aW(sp, 'w:before') / 20 * 1.333) : null,
          spaceAfter: sp && aW(sp, 'w:after') != null ? Math.round(+aW(sp, 'w:after') / 20 * 1.333) : null,
          lineRule: spLr,
          linePx: lrIsPx ? Math.max(2, Math.round((spLine / 20) * 1.333)) : null,
          lineSpacing: spLine ? (lrIsPx ? Math.max(spLr === 'exact' ? 0.5 : 1, Math.round((spLine / 20) * 1.333) / refPx) : Math.max(1, spLine / 240)) : null
        };
      }
    }
    const resolveStyle = (sid) => {
      const chain = []; let cur = sid, g = 0;
      while (cur && styleById[cur] && g++ < 12) { chain.unshift(styleById[cur]); cur = styleById[cur].base; }
      const out = { ...docDefaults, bold: false, italic: false, color: '#111111' };
      for (const s of chain) {
        for (const k of ['fontSize', 'fontName', 'bold', 'italic', 'color', 'align', 'spaceBefore', 'spaceAfter', 'lineSpacing', 'linePx', 'lineRule']) {
          if (s[k] != null) out[k] = s[k];
        }
      }
      return out;
    };

    const mediaMap = {};
    const hfMediaMap = {};
    const relTargets = {};
    const relTypes = {};
    const registerMediaBlob = async (targetPath, targetMap, rid) => {
      if (!targetPath || targetMap[rid]) return;
      const bytes = await rb(targetPath);
      if (!bytes) return;
      const mime = guessImageMime(targetPath, bytes);
      const dims = readImageHeaderDims(bytes, mime);
      let dataUrl = '';
      if (mime === 'image/x-emf' || mime === 'image/x-wmf') dataUrl = decodeMetafileToPngUrl(bytes, mime === 'image/x-emf', dims?.natW || 220, dims?.natH || 150);
      else dataUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
      targetMap[rid] = { bytes, mime, path: targetPath, dataUrl, natW: dims ? dims.natW : 0, natH: dims ? dims.natH : 0 };
    };
    if (relsDoc) {
      for (const r of deep(relsDoc.documentElement, 'Relationship')) {
        const id = r.getAttribute('Id'), t = (r.getAttribute('Target') || '').replace(/\\/g, '/').replace(/^\/+/, '');
        const full = t.startsWith('word/') ? t : ('word/' + t.replace(/^\.\//, ''));
        relTargets[id] = full;
        relTypes[id] = r.getAttribute('Type') || '';
        if (/image/i.test(relTypes[id])) {
          await registerMediaBlob(full, mediaMap, id);
        }
      }
    }

    const acHasVisual = (el) => !!(el && (deep(el, 'blip')[0] || deep(el, 'imagedata')[0] || deep(el, 'txbxContent')[0] || deep(el, 'wsp')[0] || deep(el, 'wgp')[0] || deep(el, 't')[0] || deep(el, 'drawing')[0] || deep(el, 'pict')[0]));
    const unwrapChildren = (el) => {
      const out = [];
      if (!el) return out;
      for (const c of el.children) {
        if (c.localName === 'sdt') {
          const sc = c1(c, 'sdtContent');
          if (sc) out.push(...unwrapChildren(sc));
        } else if (c.localName === 'AlternateContent') {
          const chEl = c1(c, 'Choice'), fbEl = c1(c, 'Fallback');
          const pick = (chEl && acHasVisual(chEl)) ? chEl : (fbEl || chEl);
          if (pick) out.push(...unwrapChildren(pick));
        } else {
          out.push(c);
        }
      }
      return out;
    };

    const body = doc ? (c1(doc.documentElement, 'body') || doc.documentElement) : null;
    const sp = body ? c1(body, 'sectPr') : null;
    const sectToPageSetup = (secEl) => {
      const pgSz = secEl && c1(secEl, 'pgSz');
      const pgMar = secEl && c1(secEl, 'pgMar');
      const orient = pgSz && aW(pgSz, 'w:orient') === 'landscape';
      let w = Math.round(((+(aW(pgSz, 'w:w') || 11906)) / 20) * 1.333);
      let h = Math.round(((+(aW(pgSz, 'w:h') || 16838)) / 20) * 1.333);
      if (orient && w < h) { [w, h] = [h, w]; }
      const hf = {};
      if (secEl) {
        for (const hr of [...ch(secEl, 'headerReference'), ...ch(secEl, 'footerReference')]) {
          hf[(hr.localName[0]) + ':' + (aW(hr, 'w:type') || 'default')] = aW(hr, 'r:id');
        }
      }
      const sectType = (secEl && aW(c1(secEl, 'type'), 'w:val')) || 'nextPage';
      const colsEl = secEl && c1(secEl, 'cols');
      const colsNum = Math.max(1, +(colsEl && aW(colsEl, 'w:num')) || (colsEl ? ch(colsEl, 'col').length : 0) || 1);
      const pgBdEl = secEl && c1(secEl, 'pgBorders');
      let pgBd = null;
      if (pgBdEl) {
        pgBd = {};
        for (const side of ['top', 'left', 'bottom', 'right']) {
          const sb = c1(pgBdEl, side), sv = sb && aW(sb, 'w:val');
          if (sb && sv && sv !== 'nil' && sv !== 'none') {
            pgBd[side] = {
              w: Math.max(1, Math.round((((+(aW(sb, 'w:sz') || 4)) / 8)) * 1.333)),
              c: resolveWordColor(sb, 'w:color', 'w:themeColor', '#000000') || '#000000',
              sp: Math.round((+(aW(sb, 'w:space') || 24)) * 1.333),
              offPage: aW(pgBdEl, 'w:offsetFrom') === 'page'
            };
          }
        }
        if (!Object.keys(pgBd).length) pgBd = null;
      }
      return {
        w, h,
        mt: Math.round(((+(aW(pgMar, 'w:top') || 1440)) / 20) * 1.333),
        mb: Math.round(((+(aW(pgMar, 'w:bottom') || 1440)) / 20) * 1.333),
        ml: Math.round(((+(aW(pgMar, 'w:left') || 1440)) / 20) * 1.333),
        mr: Math.round(((+(aW(pgMar, 'w:right') || 1440)) / 20) * 1.333),
        hd: Math.round(((+(aW(pgMar, 'w:header') || 720)) / 20) * 1.333),
        fd: Math.round(((+(aW(pgMar, 'w:footer') || 720)) / 20) * 1.333),
        titlePg: !!(secEl && c1(secEl, 'titlePg')),
        type: sectType,
        cols: colsNum,
        pgBd,
        hf,
        origSectXml: secEl ? new XMLSerializer().serializeToString(secEl) : ''
      };
    };
    const pageSetup = sectToPageSetup(sp);
    const uid = () => 'b_' + Math.random().toString(36).slice(2, 9);
    const serXml = new XMLSerializer();

    // Load headers & footers (text tokens, embedded images/watermarks & watermark text)
    const hfParts = {};
    for (const key of Object.keys(relTargets)) {
      if (!/header|footer/i.test(relTypes[key] || '')) continue;
      const p = relTargets[key];
      const hDoc = xmlParse(await rd(p));
      if (!hDoc) continue;
      const hDir = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : 'word/';
      const hBase = p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p;
      const hRelsDoc = xmlParse(await rd(hDir + '_rels/' + hBase + '.rels'));
      const localHfMedia = {};
      if (hRelsDoc) {
        for (const hr of deep(hRelsDoc.documentElement, 'Relationship')) {
          const hId = hr.getAttribute('Id'), hT = (hr.getAttribute('Target') || '').replace(/\\/g, '/').replace(/^\/+/, '');
          const hFull = hT.startsWith('word/') ? hT : (hDir + hT.replace(/^\.\//, ''));
          if (/image/i.test(hr.getAttribute('Type') || '')) {
            await registerMediaBlob(hFull, localHfMedia, hId);
            if (localHfMedia[hId]) hfMediaMap[`${key}:${hId}`] = localHfMedia[hId];
          }
        }
      }
      const collectParas = (el) => {
        const list = [];
        for (const c of unwrapChildren(el)) {
          if (c.localName === 'p') list.push(c);
          else if (c.localName === 'tbl') {
            for (const tr of unwrapChildren(c)) if (tr.localName === 'tr') for (const tc of unwrapChildren(tr)) if (tc.localName === 'tc') list.push(...collectParas(tc));
          }
        }
        return list;
      };
      const hfImages = [];
      const paras = collectParas(hDoc.documentElement).map((pe) => {
        let str = '';
        for (const chP of unwrapChildren(pe)) {
          if (chP.localName === 'fldSimple') {
            const ins = aW(chP, 'w:instr') || '';
            str += /NUMPAGES/i.test(ins) ? '{NUMPAGES}' : (/PAGE/i.test(ins) ? '{PAGE}' : (chP.textContent || ''));
          } else if (chP.localName === 'r') {
            for (const rn of unwrapChildren(chP)) {
              if (rn.localName === 'instrText') {
                const ins = rn.textContent || '';
                if (/\bNUMPAGES\b/i.test(ins)) str += '{NUMPAGES}';
                else if (/\bPAGE\b/i.test(ins)) str += '{PAGE}';
              } else if (rn.localName === 'fldChar') {
                const t = aW(rn, 'w:fldCharType');
                if (t === 'begin') chP._inFld = 1;
                else if (t === 'separate') chP._inFld = 2;
                else if (t === 'end') chP._inFld = 0;
              } else if (rn.localName === 't' && chP._inFld !== 2) {
                str += rn.textContent || '';
              } else if (rn.localName === 'tab') str += '  ';
              else if (rn.localName === 'drawing' || rn.localName === 'pict') {
                const im = Object.keys(localHfMedia).length ? extractImageFromDrawOrPict(rn, localHfMedia, false) : null;
                if (im) {
                  im.dataUrl = localHfMedia[im.rid]?.dataUrl || '';
                  hfImages.push(im);
                }
              }
            }
          }
        }
        str = str.replace(/\s+/g, ' ').trim();
        const jc = aW(c1(c1(pe, 'pPr'), 'jc'), 'w:val') || 'left';
        return str ? { text: str, align: jc === 'both' ? 'left' : jc } : null;
      }).filter(Boolean);
      const wmNode = deep(hDoc.documentElement, 'textpath')[0];
      const wmText = wmNode ? (aW(wmNode, 'string') || '') : '';
      hfParts[key] = { paras, wmText, images: hfImages };
    }

    const blocks = [];
    let rawBodyPicCount = 0;

    function extractImageFromDrawOrPict(node, customMediaMap = mediaMap, keepRawXml = true) {
      if (!node) return null;
      const unwrapAcDeep = (el) => {
        if (!el) return el;
        const ac = el.localName === 'AlternateContent' ? el : c1(el, 'AlternateContent');
        if (!ac) return el;
        const chEl = c1(ac, 'Choice'), fbEl = c1(ac, 'Fallback');
        if (chEl && (deep(chEl, 'blip')[0] || deep(chEl, 'imagedata')[0] || deep(chEl, 'txbxContent')[0] || deep(chEl, 'wsp')[0] || deep(chEl, 'wgp')[0])) return chEl;
        return fbEl || chEl || el;
      };
      const rootNode = unwrapAcDeep(node);
      const isPict = node.localName === 'pict' || (!deep(rootNode, 'blip')[0] && !!deep(rootNode, 'imagedata')[0]);
      let rid = '';
      if (isPict) {
        const imd = deep(rootNode, 'imagedata')[0];
        rid = imd && (aW(imd, 'r:id') || aW(imd, 'o:relid'));
      } else {
        const bl = deep(rootNode, 'blip')[0];
        rid = bl && (aW(bl, 'r:embed') || aW(bl, 'r:link'));
      }
      if (!rid || !customMediaMap[rid]) return null;
      const mEntry = customMediaMap[rid];
      const natW = mEntry.natW || 0, natH = mEntry.natH || 0;
      let w = 0, h = 0, rot = 0, flipH = false, flipV = false, opacity = 1, crop = null;
      let wrap = 'inline', behindDoc = false, floating = false, x = 0, top = 0, rh = 'column', rv = 'paragraph', ax = null, ay = null, distT = 0, distB = 0;
      if (isPict) {
        const imd = deep(rootNode, 'imagedata')[0];
        const sh = (imd && imd.parentElement && ['shape', 'rect', 'roundrect', 'oval'].includes(imd.parentElement.localName))
          ? imd.parentElement
          : (deep(rootNode, 'shape')[0] || deep(rootNode, 'rect')[0] || deep(rootNode, 'roundrect')[0] || deep(rootNode, 'oval')[0]);
        let grp = sh ? sh.parentElement : null;
        while (grp && grp.localName !== 'group' && grp !== rootNode) grp = grp.parentElement;
        if (!grp || grp.localName !== 'group') grp = null;
        const vmlPxRaw = (stStr, prop, grpScale) => {
          const m = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*(-?[\\d.]+)\\s*(%|pt|px|in|cm|mm|pc)?', 'i').exec(stStr || '');
          if (!m) return null;
          if (m[2] === '%') return null;
          const v = parseFloat(m[1]);
          if (!m[2]) {
            if (grpScale) return v * grpScale;
            // Guard against raw VML coordsize integer literals without a unit (e.g. 21600) blowing up logos
            if (Math.abs(v) > 800) return null;
            return v * 1.333;
          }
          const u = m[2].toLowerCase();
          return u === 'in' ? v * 96 : u === 'pt' ? v * 1.333 : u === 'cm' ? v * 37.795 : u === 'mm' ? v * 3.7795 : u === 'pc' ? v * 16 : v;
        };
        let gsX = 0, gsY = 0, grpSt = '', posEl = sh;
        if (grp) {
          grpSt = aW(grp, 'style') || '';
          const gw = vmlPxRaw(grpSt, 'width', 0), gh = vmlPxRaw(grpSt, 'height', 0);
          const cs = (aW(grp, 'coordsize') || '1000,1000').split(/[\s,]+/).map(Number);
          if (gw > 0 && cs[0] > 0) gsX = gw / cs[0];
          if (gh > 0 && cs[1] > 0) gsY = gh / cs[1];
          posEl = grp;
        }
        const st = (sh && aW(sh, 'style')) || '';
        const mw2 = vmlPxRaw(st, 'width', gsX), mh2 = vmlPxRaw(st, 'height', gsY);
        const gw2 = grp ? vmlPxRaw(grpSt, 'width', 0) : null, gh2 = grp ? vmlPxRaw(grpSt, 'height', 0) : null;
        const useW = mw2 && mw2 > 0 ? mw2 : gw2;
        const useH = mh2 && mh2 > 0 ? mh2 : gh2;
        if (useW && useW > 0) w = Math.max(8, Math.round(useW));
        if (useH && useH > 0) h = Math.max(8, Math.round(useH));
        const mr = /rotation\s*:\s*([-\d.]+)/i.exec(st) || (grp && /rotation\s*:\s*([-\d.]+)/i.exec(grpSt));
        if (mr) rot = Math.round(+mr[1]);
        const posSt = (posEl && aW(posEl, 'style')) || st;
        const zM = /z-index\s*:\s*(-?\d+)/i.exec(posSt) || /z-index\s*:\s*(-?\d+)/i.exec(st);
        const zIdx = zM ? parseInt(zM[1], 10) : null;
        const shId = (sh ? (aW(sh, 'id') || '') + ' ' + (aW(sh, 'o:spid') || '') : '');
        const hasWash = !!(imd && (aW(imd, 'gain') || aW(imd, 'blacklevel'))) || /PowerPlusWaterMark|WordPictureWatermark/i.test(shId);
        if (hasWash) opacity = 0.24;
        const wrapEl = (posEl && deep(posEl, 'wrap')[0]) || (sh && deep(sh, 'wrap')[0]);
        const wrapType = wrapEl ? aW(wrapEl, 'type') : null;
        if (/position\s*:\s*absolute/i.test(posSt) || /position\s*:\s*absolute/i.test(st) || (zIdx !== null && zIdx < 0) || hasWash) {
          behindDoc = (zIdx !== null && zIdx < 0) || hasWash || wrapType === 'behind';
          wrap = behindDoc ? 'behind' : (wrapType === 'topAndBottom' ? 'topBottom' : (wrapType === 'square' || wrapType === 'tight' ? 'square' : 'front'));
          floating = true;
          let mlPx = vmlPxRaw(posSt, 'margin-left', 0); if (mlPx === null) mlPx = vmlPxRaw(posSt, 'left', 0);
          let mtPx = vmlPxRaw(posSt, 'margin-top', 0); if (mtPx === null) mtPx = vmlPxRaw(posSt, 'top', 0);
          if (mlPx !== null) x = Math.round(mlPx);
          if (mtPx !== null) top = Math.round(mtPx);
          const hRelM = /mso-position-horizontal-relative\s*:\s*([\w-]+)/i.exec(posSt);
          const vRelM = /mso-position-vertical-relative\s*:\s*([\w-]+)/i.exec(posSt);
          const hAlM = /mso-position-horizontal\s*:\s*([\w-]+)/i.exec(posSt);
          const vAlM = /mso-position-vertical\s*:\s*([\w-]+)/i.exec(posSt);
          if (hRelM) rh = hRelM[1];
          if (vRelM) rv = vRelM[1]; else if (hasWash) rv = 'page';
          if (hAlM && hAlM[1] !== 'absolute') ax = hAlM[1];
          if (vAlM && vAlM[1] !== 'absolute') ay = vAlM[1];
        }
      } else {
        const an = deep(rootNode, 'anchor')[0];
        const inl = !an ? deep(rootNode, 'inline')[0] : null;
        let exW = 0, exH = 0;
        const primaryExt = (an || inl) && c1(an || inl, 'extent');
        if (primaryExt) {
          exW = +aW(primaryExt, 'cx') || 0;
          exH = +aW(primaryExt, 'cy') || 0;
        }
        if (!(exW > 0 && exH > 0)) {
          const xf = deep(rootNode, 'xfrm')[0];
          const xfExt = xf && c1(xf, 'ext');
          if (xfExt) {
            if (!exW) exW = +aW(xfExt, 'cx') || 0;
            if (!exH) exH = +aW(xfExt, 'cy') || 0;
          }
        }
        if (!(exW > 0 && exH > 0)) {
          for (const cand of [...deep(rootNode, 'extent'), ...deep(rootNode, 'ext')]) {
            const cx = +aW(cand, 'cx') || 0, cy = +aW(cand, 'cy') || 0;
            if (!exW && cx > 0) exW = cx;
            if (!exH && cy > 0) exH = cy;
            if (exW > 0 && exH > 0) break;
          }
        }
        if (exW > 0) w = Math.max(8, Math.round(exW / 9525));
        if (exH > 0) h = Math.max(8, Math.round(exH / 9525));
        const xf = deep(rootNode, 'xfrm')[0];
        if (xf) {
          const rAttr = aW(xf, 'rot');
          if (rAttr) rot = Math.round(+rAttr / 60000);
          flipH = aW(xf, 'flipH') === '1';
          flipV = aW(xf, 'flipV') === '1';
        }
        const am = deep(rootNode, 'alphaModFix')[0];
        if (am && aW(am, 'amt')) opacity = Math.max(0.05, Math.min(1, +aW(am, 'amt') / 100000));
        const lum = deep(rootNode, 'lum')[0];
        if (lum && +aW(lum, 'bright') >= 40000) opacity = Math.min(opacity, 0.25);
        const sr = deep(rootNode, 'srcRect')[0];
        if (sr) {
          const g = (k) => (+aW(sr, k) || 0) / 100000;
          const cl = g('l'), ct = g('t'), cr = g('r'), cb = g('b');
          if (cl || ct || cr || cb) crop = { l: cl, t: ct, r: cr, b: cb };
        }
        if (an) {
          behindDoc = aW(an, 'behindDoc') === '1';
          const wrapTag = ['wrapNone', 'wrapSquare', 'wrapTight', 'wrapTopAndBottom', 'wrapThrough'].find((k) => c1(an, k));
          wrap = wrapTag === 'wrapSquare' || wrapTag === 'wrapTight' ? 'square' : (wrapTag === 'wrapTopAndBottom' ? 'topBottom' : (behindDoc ? 'behind' : 'front'));
          floating = true;
          distT = Math.round((+(aW(an, 'distT') || 0)) / 9525);
          distB = Math.round((+(aW(an, 'distB') || 0)) / 9525);
          const pH = c1(an, 'positionH'), pV = c1(an, 'positionV');
          if (pH) {
            rh = aW(pH, 'relativeFrom') || 'column';
            const alH = c1(pH, 'align');
            if (alH && alH.textContent) ax = alH.textContent.trim();
            const offH = c1(pH, 'posOffset');
            if (offH) x = Math.round(+offH.textContent / 9525);
          }
          if (pV) {
            rv = aW(pV, 'relativeFrom') || 'paragraph';
            const alV = c1(pV, 'align');
            if (alV && alV.textContent) ay = alV.textContent.trim();
            const offV = c1(pV, 'posOffset');
            if (offV) top = Math.round(+offV.textContent / 9525);
          }
        }
      }
      // Preserve true bitmap aspect ratio whenever either or both OOXML extent dimensions are absent
      if (w > 0 && !h) {
        h = (natW > 0 && natH > 0) ? Math.max(8, Math.round(w * (natH / natW))) : w;
      } else if (h > 0 && !w) {
        w = (natW > 0 && natH > 0) ? Math.max(8, Math.round(h * (natW / natH))) : h;
      } else if (!w && !h) {
        if (natW > 0 && natH > 0) {
          let rw = natW, rh2 = natH;
          if (rw > 600 || rh2 > 900) {
            const sk = Math.min(600 / rw, 900 / rh2);
            rw *= sk; rh2 *= sk;
          }
          w = Math.max(8, Math.round(rw));
          h = Math.max(8, Math.round(rh2));
        } else {
          w = 200; h = 150;
        }
      }
      return {
        id: uid(), kind: 'image', rid, w, h, natW: w, natH: h,
        rot, angle: rot, flipH, flipV, opacity, crop,
        wrap, behindDoc, floating, x, top, rh, rv, ax, ay, distT, distB, offsetX: 0, offsetY: 0,
        lockAspect: true, origNodeXml: keepRawXml ? serXml.serializeToString(node) : '', _imgDirty: false
      };
    };

    const parseRun = (rEl, stDef) => {
      const rpr = c1(rEl, 'rPr');
      const sz = rpr && c1(rpr, 'sz') ? +(aW(c1(rpr, 'sz'), 'w:val') || (stDef.fontSize * 2)) / 2 : (stDef.fontSize || 11);
      const hl = rpr && c1(rpr, 'highlight') ? aW(c1(rpr, 'highlight'), 'w:val') : null;
      const rf = rpr && c1(rpr, 'rFonts');
      let fontN = rf ? (aW(rf, 'w:ascii') || aW(rf, 'w:hAnsi')) : null;
      const at = rf && (aW(rf, 'w:asciiTheme') || aW(rf, 'w:hAnsiTheme'));
      if (at) fontN = (/major/i.test(at) ? themeMajorFont : themeMinorFont) || fontN;
      const va = rpr && c1(rpr, 'vertAlign') ? aW(c1(rpr, 'vertAlign'), 'w:val') : '';
      const style = {
        fontName: fontN || stDef.fontName || 'Calibri',
        fontSize: sz,
        bold: rpr && c1(rpr, 'b') ? aW(c1(rpr, 'b'), 'w:val') !== '0' : !!stDef.bold,
        italic: rpr && c1(rpr, 'i') ? aW(c1(rpr, 'i'), 'w:val') !== '0' : !!stDef.italic,
        underline: !!(rpr && c1(rpr, 'u') && aW(c1(rpr, 'u'), 'w:val') !== 'none'),
        strike: !!(rpr && c1(rpr, 'strike')),
        color: resolveWordColor(rpr && c1(rpr, 'color'), 'w:val', 'w:themeColor', stDef.color || '#111111'),
        highlight: hl || '',
        vertAlign: va || ''
      };

      let txt = '';
      let hasPageBreak = false, hasColBreak = false;
      const images = [], textboxes = [];
      for (const node of unwrapChildren(rEl)) {
        if (node.localName === 't') txt += node.textContent;
        else if (node.localName === 'tab') txt += '    ';
        else if (node.localName === 'noBreakHyphen') txt += '-';
        else if (node.localName === 'br' || node.localName === 'cr') {
          const bt = aW(node, 'w:type');
          if (bt === 'page') hasPageBreak = true;
          else if (bt === 'column') hasColBreak = true;
          else txt += '\n';
        } else if (node.localName === 'drawing' || node.localName === 'pict') {
          const im = extractImageFromDrawOrPict(node);
          if (im) { rawBodyPicCount++; images.push(im); }
          const txbx = deep(node, 'txbxContent')[0];
          if (txbx && (!im || deep(node, 'wgp')[0] || deep(node, 'group')[0])) {
            const tPs = unwrapChildren(txbx).filter((x) => x.localName === 'p');
            const tStr = tPs.map((tp) => deep(tp, 't').map((t) => t.textContent).join('')).filter(Boolean).join('\n');
            if (tStr.trim()) textboxes.push({ text: tStr.trim(), style });
          }
        }
      }
      return { txt, style, hasPageBreak, hasColBreak, images, textboxes };
    };

    const parsePara = (pEl) => {
      const ppr = c1(pEl, 'pPr');
      const ps = ppr && c1(ppr, 'pStyle') ? aW(c1(ppr, 'pStyle'), 'w:val') : 'Normal';
      const stDef = resolveStyle(ps);
      const jc = ppr && c1(ppr, 'jc') ? aW(c1(ppr, 'jc'), 'w:val') : stDef.align;
      const spc = ppr && c1(ppr, 'spacing');
      const lineRule = spc && aW(spc, 'w:lineRule') ? aW(spc, 'w:lineRule') : (stDef.lineRule || 'auto');
      const lineRaw = spc && aW(spc, 'w:line') ? +aW(spc, 'w:line') : 0;
      const pRpr = ppr && c1(ppr, 'rPr');
      const pSz = pRpr && c1(pRpr, 'sz') ? (+aW(c1(pRpr, 'sz'), 'w:val') / 2) : null;
      const effSz = pSz || stDef.fontSize || 11;
      const lrIsPx = lineRaw && (lineRule === 'exact' || lineRule === 'atLeast');
      const linePx = lrIsPx ? Math.max(2, Math.round((lineRaw / 20) * 1.333)) : (lineRaw ? 0 : (stDef.linePx || 0));
      const lineSpacing = lineRaw
        ? (lrIsPx ? Math.max(lineRule === 'exact' ? 0.5 : 1, linePx / Math.max(8, Math.round(effSz * 1.333))) : Math.max(1, lineRaw / 240))
        : (stDef.lineSpacing || 1.15);
      const spaceBefore = spc && aW(spc, 'w:before') != null ? Math.round((+(aW(spc, 'w:before')) / 20) * 1.333) : (stDef.spaceBefore || 0);
      const spaceAfter = spc && aW(spc, 'w:after') != null ? Math.round((+(aW(spc, 'w:after')) / 20) * 1.333) : (stDef.spaceAfter || 0);
      const ind = ppr && c1(ppr, 'ind');
      const indentLeft = ind && (aW(ind, 'w:left') || aW(ind, 'w:start')) ? Math.round((+(aW(ind, 'w:left') || aW(ind, 'w:start')) / 20) * 1.333) : 0;
      const firstLine = ind && aW(ind, 'w:firstLine') ? Math.round((+aW(ind, 'w:firstLine') / 20) * 1.333) : 0;
      const hanging = ind && aW(ind, 'w:hanging') ? Math.round((+aW(ind, 'w:hanging') / 20) * 1.333) : 0;
      const numPr = ppr && c1(ppr, 'numPr');
      const list = numPr ? (aW(c1(numPr, 'numId'), 'w:val') === '2' ? 'number' : 'bullet') : '';
      const pAlign = jc === 'both' ? 'left' : (jc || 'left');
      const runs = [];
      let pbBefore = !!(ppr && c1(ppr, 'pageBreakBefore') && aW(c1(ppr, 'pageBreakBefore'), 'w:val') !== '0');
      const keepNext = !!(ppr && c1(ppr, 'keepNext'));
      const contextualSpacing = !!(ppr && c1(ppr, 'contextualSpacing'));

      const paraImgs = [];
      for (const node of unwrapChildren(pEl)) {
        if (node.localName === 'r' || node.localName === 'hyperlink' || node.localName === 'smartTag' || node.localName === 'ins') {
          const targets = node.localName === 'r' ? [node] : deep(node, 'r');
          for (const rEl of targets) {
            const pr = parseRun(rEl, stDef);
            if (pr.hasPageBreak) {
              if (runs.length || paraImgs.length) {
                if (pbBefore) { blocks.push({ id: uid(), kind: 'pagebreak' }); pbBefore = false; }
                for (const im of paraImgs.splice(0)) { im.pAlign = pAlign; blocks.push(im); }
                if (runs.length) blocks.push({ id: uid(), kind: 'para', pStyle: ps || 'Normal', align: jc === 'both' ? 'justify' : (jc || 'left'), lineSpacing, linePx, lineRule, spaceBefore, spaceAfter, indentLeft, firstLine, hanging, keepNext, contextualSpacing, list, runs: runs.splice(0) });
              }
              blocks.push({ id: uid(), kind: 'pagebreak' });
            }
            if (pr.hasColBreak) {
              if (runs.length || paraImgs.length) {
                for (const im of paraImgs.splice(0)) { im.pAlign = pAlign; blocks.push(im); }
                if (runs.length) blocks.push({ id: uid(), kind: 'para', pStyle: ps || 'Normal', align: jc === 'both' ? 'justify' : (jc || 'left'), lineSpacing, linePx, lineRule, spaceBefore, spaceAfter, indentLeft, firstLine, hanging, keepNext, contextualSpacing, list, runs: runs.splice(0) });
              }
              blocks.push({ id: uid(), kind: 'colbreak' });
            }
            for (const im of pr.images) { im.pAlign = pAlign; paraImgs.push(im); }
            for (const tbItem of (pr.textboxes || [])) {
              blocks.push({ id: uid(), kind: 'textbox', text: tbItem.text, ...tbItem.style, userEdited: true, isPlaceholder: false });
            }
            if (pr.txt) runs.push({ text: pr.txt, ...pr.style });
          }
        }
      }
      if (pbBefore) blocks.push({ id: uid(), kind: 'pagebreak' });
      for (const im of paraImgs) { im.pAlign = pAlign; blocks.push(im); }
      if (runs.length || !paraImgs.length) {
        if (!runs.length) runs.push({ text: '', fontName: stDef.fontName || 'Calibri', fontSize: effSz, bold: !!stDef.bold, italic: !!stDef.italic, underline: false, strike: false, color: stDef.color || '#111111', highlight: '', vertAlign: '' });
        blocks.push({ id: uid(), kind: 'para', pStyle: ps || 'Normal', align: jc === 'both' ? 'justify' : (jc || 'left'), lineSpacing, linePx, lineRule, spaceBefore, spaceAfter, indentLeft, firstLine, hanging, keepNext, contextualSpacing, list, runs });
      }
      const pSect = ppr && c1(ppr, 'sectPr');
      if (pSect) blocks.push({ id: uid(), kind: 'pagebreak', sectSetup: sectToPageSetup(pSect) });
    };

    const availW = Math.max(160, pageSetup.w - pageSetup.ml - pageSetup.mr);
    const normalizeColWidths = (rawWidths, nc, tblIndPx = 0) => {
      const n = Math.max(1, nc || 1);
      const maxFit = Math.max(160, pageSetup.w - Math.max(8, pageSetup.ml + tblIndPx) - 10);
      const arr = Array.from({ length: n }, (_, i) => (rawWidths && rawWidths[i] > 10 ? rawWidths[i] : Math.floor(availW / n)));
      const tot = arr.reduce((a, b) => a + b, 0) || 1;
      const scale = tot > maxFit ? (maxFit / tot) : (tot < availW * 0.4 && (!rawWidths || !rawWidths.length) ? (availW / tot) : 1);
      return arr.map((w) => Math.max(20, Math.round(w * scale)));
    };
    const parseTblBlock = (tblEl, maxScopeW = null) => {
      const tblPr = c1(tblEl, 'tblPr');
      const tblIndEl = tblPr && c1(tblPr, 'tblInd');
      const tblInd = tblIndEl && aW(tblIndEl, 'w:w') ? Math.round((+aW(tblIndEl, 'w:w') / 20) * 1.333) : 0;
      const tblJc = tblPr && c1(tblPr, 'jc') ? aW(c1(tblPr, 'jc'), 'w:val') : '';
      const tblpEl = tblPr && c1(tblPr, 'tblpPr');
      const tblp = tblpEl ? {
        x: aW(tblpEl, 'w:tblpX') != null ? Math.round((+aW(tblpEl, 'w:tblpX') / 20) * 1.333) : null,
        xSpec: aW(tblpEl, 'w:tblpXSpec') || '',
        ha: aW(tblpEl, 'w:horzAnchor') || 'text',
        y: aW(tblpEl, 'w:tblpY') != null ? Math.round((+aW(tblpEl, 'w:tblpY') / 20) * 1.333) : 0,
        va: aW(tblpEl, 'w:vertAnchor') || 'text',
        origXml: serXml.serializeToString(tblpEl)
      } : null;
      const tblStyleVal = (tblPr && aW(c1(tblPr, 'tblStyle'), 'w:val')) || '';
      const tblBds = tblPr && c1(tblPr, 'tblBorders');
      let borderMode = (!tblBds && !/grid|box|list|medium|dark|light/i.test(tblStyleVal)) ? 'none' : 'all';
      let borderColor = '#64748b';
      if (tblBds) {
        const isOn = (side) => {
          const s = c1(tblBds, side);
          if (!s) return false;
          const v = aW(s, 'w:val');
          return v && v !== 'none' && v !== 'nil';
        };
        const topEl = c1(tblBds, 'top') || c1(tblBds, 'insideH');
        const resolvedBdCol = resolveWordColor(topEl, 'w:color', 'w:themeColor', null);
        if (resolvedBdCol) borderColor = resolvedBdCol;
        const outerOn = isOn('top') || isOn('left') || isOn('bottom') || isOn('right');
        const innerOn = isOn('insideH') || isOn('insideV');
        if (!outerOn && !innerOn) borderMode = 'none';
        else if (outerOn && !innerOn) borderMode = 'outer';
      }
      const gridCols = ch(c1(tblEl, 'tblGrid'), 'gridCol').map((g) => Math.round(((+(aW(g, 'w:w') || 1800)) / 20) * 1.333));
      const trs = unwrapChildren(tblEl).filter((x) => x.localName === 'tr');
      let repeatHeader = false;
      const rawRows = trs.map((tr, rIdx) => {
        const trPr = c1(tr, 'trPr');
        if (rIdx === 0 && trPr && c1(trPr, 'tblHeader')) repeatHeader = true;
        const thEl = trPr && c1(trPr, 'trHeight');
        const minRowH = thEl && aW(thEl, 'w:val') ? Math.round((+aW(thEl, 'w:val') / 20) * 1.333) : 0;
        const rowCells = [];
        let colCursor = 0;
        for (const tc of unwrapChildren(tr).filter((x) => x.localName === 'tc')) {
          const tcPr = c1(tc, 'tcPr');
          const colspan = Math.max(1, +(tcPr && c1(tcPr, 'gridSpan') ? aW(c1(tcPr, 'gridSpan'), 'w:val') : 1));
          const vmEl = tcPr && c1(tcPr, 'vMerge');
          const vmVal = vmEl ? (aW(vmEl, 'w:val') || 'continue') : '';
          const vMergeCont = vmEl && vmVal !== 'restart';
          const shdEl = tcPr && c1(tcPr, 'shd');
          const shdFill = shdEl && aW(shdEl, 'w:fill');
          const fill = (shdFill && /^[0-9a-fA-F]{6}$/.test(shdFill)) ? ('#' + shdFill.toLowerCase()) : '';
          const vaEl = tcPr && c1(tcPr, 'vAlign');
          const vaRaw = vaEl ? (aW(vaEl, 'w:val') || '') : '';
          const vAlign = vaRaw === 'center' ? 'middle' : (vaRaw === 'bottom' ? 'bottom' : 'top');
          const tcBdsEl = tcPr && c1(tcPr, 'tcBorders');
          let borders = null;
          if (tcBdsEl) {
            borders = {};
            for (const s of ['top', 'right', 'bottom', 'left']) {
              const sel = c1(tcBdsEl, s);
              if (sel) {
                const v = aW(sel, 'w:val');
                borders[s] = (!v || v === 'none' || v === 'nil') ? 'none' : 'single';
              }
            }
          }
          const tcKids = unwrapChildren(tc);
          const ps = tcKids.filter((x) => x.localName === 'p');
          const nestedTblEls = tcKids.filter((x) => x.localName === 'tbl');
          const p0Pr = ps[0] && c1(ps[0], 'pPr');
          const jcRaw = p0Pr && c1(p0Pr, 'jc') ? aW(c1(p0Pr, 'jc'), 'w:val') : '';
          const hAlign = jcRaw === 'both' ? 'justify' : (jcRaw || 'left');
          const firstR = ps[0] && c1(ps[0], 'r');
          const firstRPr = firstR && c1(firstR, 'rPr');
          const cellPStyle = p0Pr && c1(p0Pr, 'pStyle') ? aW(c1(p0Pr, 'pStyle'), 'w:val') : '';
          const cellStDef = cellPStyle ? resolveStyle(cellPStyle) : docDefaults;
          const tblRf = firstRPr && c1(firstRPr, 'rFonts');
          const fontName = (tblRf && (aW(tblRf, 'w:ascii') || aW(tblRf, 'w:hAnsi'))) || cellStDef.fontName || docDefaults.fontName || 'Calibri';
          const bold = firstRPr && c1(firstRPr, 'b') ? aW(c1(firstRPr, 'b'), 'w:val') !== '0' : !!cellStDef.bold;
          const italic = firstRPr && c1(firstRPr, 'i') ? aW(c1(firstRPr, 'i'), 'w:val') !== '0' : !!cellStDef.italic;
          const sz = firstRPr && c1(firstRPr, 'sz') ? (+(aW(c1(firstRPr, 'sz'), 'w:val') || ((cellStDef.fontSize || 11) * 2)) / 2) : (cellStDef.fontSize || 11);
          const color = resolveWordColor(firstRPr && c1(firstRPr, 'color'), 'w:val', 'w:themeColor', cellStDef.color || '#111111');
          const text = ps.map((p) => deep(p, 't').map((t) => t.textContent).join('')).join('\n');
          const cellImages = [];
          const walkCellPics = (node) => {
            for (const cNode of unwrapChildren(node)) {
              if (cNode.localName === 'tbl') continue; // handled via nestedTables
              if (cNode.localName === 'drawing' || cNode.localName === 'pict') {
                const im = extractImageFromDrawOrPict(cNode);
                if (im) { rawBodyPicCount++; cellImages.push(im); }
              } else {
                walkCellPics(cNode);
              }
            }
          };
          for (const p of ps) walkCellPics(p);
          const estSpanW = gridCols.slice(colCursor, colCursor + colspan).reduce((a, b) => a + b, 0) || maxScopeW || availW;
          const nestedTables = nestedTblEls.map((nt) => parseTblBlock(nt, Math.max(80, estSpanW - 12))).filter((nt) => nt.rows.length);
          rowCells[colCursor] = mkTblCell({ text, images: cellImages, nestedTables, minRowH, colspan, rowspan: 1, vMergeCont, fill, hAlign, vAlign, fontName, bold, italic, fontSize: sz, color, borders });
          for (let k = 1; k < colspan; k++) rowCells[colCursor + k] = mkTblCell({ hMerged: true });
          colCursor += colspan;
        }
        return rowCells;
      });
      const nc = Math.max(1, gridCols.length, ...rawRows.map((r) => r.length));
      for (const r of rawRows) {
        while (r.length < nc) r.push(mkTblCell());
        for (let c = 0; c < nc; c++) if (!r[c]) r[c] = mkTblCell();
      }
      for (let c = 0; c < nc; c++) {
        for (let r = rawRows.length - 1; r >= 0; r--) {
          if (rawRows[r][c] && rawRows[r][c].vMergeCont) {
            let top = r - 1;
            while (top >= 0 && rawRows[top][c] && rawRows[top][c].vMergeCont) top--;
            if (top >= 0 && rawRows[top][c]) rawRows[top][c].rowspan = (r - top) + 1;
          }
        }
      }
      let colWidths = normalizeColWidths(gridCols, nc, tblInd);
      if (maxScopeW) {
        const tot = colWidths.reduce((a, b) => a + b, 0) || 1;
        if (tot > maxScopeW) colWidths = colWidths.map((w) => Math.max(16, Math.round(w * (maxScopeW / tot))));
      }
      return { id: uid(), kind: 'table', colWidths, tblInd, tblJc, tblp, borderMode, borderColor, repeatHeader, rows: rawRows };
    };

    if (body) {
      for (const el of unwrapChildren(body)) {
        await _yieldParse();
        if (el.localName === 'p') parsePara(el);
        else if (el.localName === 'tbl') {
          const tblBlk = parseTblBlock(el);
          if (tblBlk.rows.length) blocks.push(tblBlk);
        }
      }
    }

    // In OOXML, <w:pPr><w:sectPr> closes the PRECEDING section while body-level <w:sectPr> closes the final section.
    // Shift section setups cleanly so Section 0..N-1 each keep their exact page geometry and headers/footers.
    const sectBreakBlks = blocks.filter((b) => b.kind === 'pagebreak' && b.sectSetup);
    const tailSectSetup = sectToPageSetup(sp);
    if (sectBreakBlks.length) {
      const s0 = sectBreakBlks[0].sectSetup;
      Object.assign(pageSetup, {
        w: s0.w, h: s0.h, mt: s0.mt, mb: s0.mb, ml: s0.ml, mr: s0.mr,
        hd: s0.hd, fd: s0.fd, titlePg: s0.titlePg, type: s0.type,
        cols: s0.cols || 1, pgBd: s0.pgBd || null, hf: { ...s0.hf },
        origSectXml: s0.origSectXml
      });
      for (let si = 0; si < sectBreakBlks.length; si++) {
        const nextSect = (si + 1 < sectBreakBlks.length) ? sectBreakBlks[si + 1].sectSetup : tailSectSetup;
        sectBreakBlks[si].sectSetup = { ...nextSect, origSectXml: sectBreakBlks[si].sectSetup.origSectXml || nextSect.origSectXml };
      }
    }

    if (!blocks.length) {
      blocks.push({ id: uid(), kind: 'para', pStyle: 'Normal', align: 'left', lineSpacing: docDefaults.lineSpacing, spaceBefore: 0, spaceAfter: 6, indentLeft: 0, firstLine: 0, hanging: 0, list: '', runs: [{ text: '', fontName: docDefaults.fontName, fontSize: docDefaults.fontSize, bold: false, italic: false, underline: false, strike: false, color: '#111111', highlight: '', vertAlign: '' }] });
    }

    const countTablePics = (tbl) => {
      let n = 0;
      for (const row of (tbl.rows || [])) for (const cell of (row || [])) {
        if (!cell) continue;
        if (Array.isArray(cell.images)) n += cell.images.length;
        if (Array.isArray(cell.nestedTables)) for (const nt of cell.nestedTables) n += countTablePics(nt);
      }
      return n;
    };
    const countModelPics = () => {
      let n = 0;
      for (const b of blocks) {
        if (b.kind === 'image') n++;
        else if (b.kind === 'table') n += countTablePics(b);
      }
      return n;
    };
    const sourceImageCount = rawBodyPicCount;
    const extractedImageCount = countModelPics();
    if (sourceImageCount !== extractedImageCount) {
      console.error(`[PixelPage H2 Image Audit MISMATCH] source=${sourceImageCount}, extracted=${extractedImageCount}`);
    }

    return { zip: z, pageSetup, tailSectSetup, mediaMap, hfMediaMap, relTargets, hfParts, evenOddHeaders, docDefaults, blocks, mineGallery: [], watermark: '', sourceImageCount, extractedImageCount };
  }

  async function serializeDocxModel(model) {
    const z = model.zip;
    let maxRid = 20;
    const relsFile = resolveZipFile(z, 'word/_rels/document.xml.rels');
    let existingRels = '';
    if (relsFile) {
      const rx = await relsFile.async('string');
      const rDoc = xmlParse(rx);
      if (rDoc) {
        for (const r of deep(rDoc.documentElement, 'Relationship')) {
          const id = r.getAttribute('Id') || '';
          const m = /^rId(\d+)$/.exec(id);
          if (m) maxRid = Math.max(maxRid, +m[1]);
          existingRels += new XMLSerializer().serializeToString(r);
        }
      }
    }

    // Write any newly added or replaced images (block-level and table-cell images)
    let extraRels = '';
    const registerNewImgBytes = (im) => {
      if (!im || !im._newBytes || im._written) return;
      maxRid++;
      const rid = 'rId' + maxRid;
      const ext = im.mime === 'image/png' ? 'png' : 'jpg';
      const mPath = `word/media/pp_${Date.now()}_${maxRid}.${ext}`;
      z.file(mPath, im._newBytes);
      im.rid = rid;
      im._written = true;
      im._imgDirty = true;
      extraRels += `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mPath.split('/').pop()}"/>`;
    };
    const registerTblNewImgs = (tbl) => {
      for (const row of (tbl.rows || [])) for (const c of (row || [])) {
        if (!c) continue;
        if (Array.isArray(c.images)) c.images.forEach(registerNewImgBytes);
        if (Array.isArray(c.nestedTables)) c.nestedTables.forEach(registerTblNewImgs);
      }
    };
    for (const b of model.blocks) {
      if (b.kind === 'image') registerNewImgBytes(b);
      else if (b.kind === 'table') registerTblNewImgs(b);
    }

    if (extraRels || !relsFile) {
      z.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${existingRels}${extraRels}</Relationships>`);
    }

    let imgSeq = 1;
    const imageToRunXml = (im) => {
      if (!im._imgDirty && im.origNodeXml) return `<w:r>${im.origNodeXml}</w:r>`;
      const nId = imgSeq++;
      const cx = Math.round((im.w || 200) * 9525), cy = Math.round((im.h || 150) * 9525);
      const rot = im.angle != null ? im.angle : (im.rot || 0);
      const rotAttr = rot ? ` rot="${Math.round(rot * 60000)}"` : '';
      const fhAttr = im.flipH ? ' flipH="1"' : '';
      const fvAttr = im.flipV ? ' flipV="1"' : '';
      const cr = im.crop;
      const srcRectXml = cr ? `<a:srcRect l="${Math.round((cr.l || 0) * 100000)}" t="${Math.round((cr.t || 0) * 100000)}" r="${Math.round((cr.r || 0) * 100000)}" b="${Math.round((cr.b || 0) * 100000)}"/>` : '';
      const alphaXml = (im.opacity != null && im.opacity < 0.999) ? `<a:alphaModFix amt="${Math.round(im.opacity * 100000)}"/>` : '';
      const picXml = `<pic:pic><pic:nvPicPr><pic:cNvPr id="${nId}" name="img_${nId}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${xesc(im.rid)}">${alphaXml}</a:blip>${srcRectXml}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm${rotAttr}${fhAttr}${fvAttr}><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`;
      if (im.floating || (im.wrap && im.wrap !== 'inline')) {
        const px = Math.round((im.x || im.offsetX || 0) * 9525);
        const py = Math.round((im.top || im.offsetY || 0) * 9525);
        const behind = im.wrap === 'behind' || im.behindDoc ? '1' : '0';
        const wrapTag = im.wrap === 'square' ? '<wp:wrapSquare wrapText="bothSides"/>' : (im.wrap === 'topBottom' ? '<wp:wrapTopAndBottom/>' : '<wp:wrapNone/>');
        return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251658240" behindDoc="${behind}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>${px}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${py}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${nId}" name="Image ${nId}"/>${wrapTag}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">${picXml}</a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
      }
      return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${nId}" name="Image ${nId}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">${picXml}</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    };

    const bodyXml = model.blocks.map((b, bi) => {
      if (b.kind === 'pagebreak') return b.sectSetup ? `<w:p><w:pPr>${b.sectSetup.origSectXml || ''}</w:pPr></w:p>` : '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      if (b.kind === 'colbreak') return '<w:p><w:r><w:br w:type="column"/></w:r></w:p>';
      if (b.kind === 'textbox') {
        if (!b.userEdited || !String(b.text || '').trim()) return '';
        const colHex = (b.color || '#111111').replace('#', '').toUpperCase();
        const sz = Math.round((b.fontSize || 11) * 2);
        const rpr = `<w:rPr>${b.fontName ? `<w:rFonts w:ascii="${xesc(b.fontName)}" w:hAnsi="${xesc(b.fontName)}"/>` : ''}${b.bold ? '<w:b/>' : ''}${b.italic ? '<w:i/>' : ''}${b.underline ? '<w:u w:val="single"/>' : ''}${colHex !== '111111' && colHex !== '000000' ? `<w:color w:val="${colHex}"/>` : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
        return `<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="94A3B8"/><w:left w:val="single" w:sz="4" w:space="6" w:color="94A3B8"/><w:bottom w:val="single" w:sz="4" w:space="4" w:color="94A3B8"/><w:right w:val="single" w:sz="4" w:space="6" w:color="94A3B8"/></w:pBdr></w:pPr><w:r>${rpr}<w:t xml:space="preserve">${xesc(b.text)}</w:t></w:r></w:p>`;
      }
      if (b.kind === 'image') {
        const imJc = (b.pAlign && b.pAlign !== 'left') ? `<w:pPr><w:jc w:val="${xesc(b.pAlign === 'justify' ? 'both' : b.pAlign)}"/></w:pPr>` : '';
        return `<w:p>${imJc}${imageToRunXml(b)}</w:p>`;
      }
      const serializeTblXml = (tb) => {
        const nc = Math.max(1, tb.colWidths?.length || 0, ...(tb.rows || [[]]).map((r) => r.length));
        const availDxa = Math.max(2400, Math.round(((model.pageSetup.w - model.pageSetup.ml - model.pageSetup.mr) / 1.333) * 20));
        const rawDxa = Array.from({ length: nc }, (_, i) => Math.max(360, Math.round((((tb.colWidths && tb.colWidths[i]) || Math.floor(availDxa / nc * 1.333 / 20)) / 1.333) * 20)));
        const sumRaw = rawDxa.reduce((s, v) => s + v, 0) || 1;
        const scaleDxa = sumRaw > availDxa + 1200 ? (availDxa / sumRaw) : 1;
        const colDxa = rawDxa.map((d) => Math.max(360, Math.round(d * scaleDxa)));
        const totDxa = colDxa.reduce((s, v) => s + v, 0);
        const indDxa = tb.tblInd ? Math.round((tb.tblInd / 1.333) * 20) : 0;
        const indXml = indDxa ? `<w:tblInd w:w="${indDxa}" w:type="dxa"/>` : '';
        const bm = tb.borderMode || 'all';
        const bdCol = (tb.borderColor || '#64748b').replace('#', '').toUpperCase();
        const tblBdsXml = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => {
          const on = bm === 'all' || (bm === 'outer' && !k.startsWith('inside'));
          return on ? `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="${bdCol}"/>` : `<w:${k} w:val="none"/>`;
        }).join('');
        const rowsXml = (tb.rows || []).map((row, ri) => {
          const trPr = (ri === 0 && tb.repeatHeader) ? '<w:trPr><w:tblHeader/></w:trPr>' : '';
          let tcsXml = '';
          for (let ci = 0; ci < nc; ci++) {
            const c = typeof row[ci] === 'string' ? mkTblCell({ text: row[ci] }) : (row[ci] || mkTblCell());
            if (c.hMerged) continue;
            const span = Math.max(1, c.colspan || 1);
            let wDxa = 0;
            for (let k = 0; k < span; k++) wDxa += (colDxa[ci + k] || colDxa[0] || 1200);
            const gsXml = span > 1 ? `<w:gridSpan w:val="${span}"/>` : '';
            const vmXml = c.vMergeCont ? '<w:vMerge/>' : ((c.rowspan || 1) > 1 ? '<w:vMerge w:val="restart"/>' : '');
            const shdXml = c.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${c.fill.replace('#', '').toUpperCase()}"/>` : '';
            const vaXml = c.vAlign && c.vAlign !== 'top' ? `<w:vAlign w:val="${c.vAlign === 'middle' ? 'center' : xesc(c.vAlign)}"/>` : '';
            let tcBdsXml = '';
            if (c.borders) {
              tcBdsXml = '<w:tcBorders>' + ['top', 'left', 'bottom', 'right'].map((s) =>
                c.borders[s] === 'none' ? `<w:${s} w:val="none"/>` : `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="${bdCol}"/>`
              ).join('') + '</w:tcBorders>';
            }
            const jcXml = c.hAlign && c.hAlign !== 'left' ? `<w:jc w:val="${c.hAlign === 'justify' ? 'both' : xesc(c.hAlign)}"/>` : '';
            const rCol = (c.color || '#111111').replace('#', '').toUpperCase();
            const sz = Math.round((c.fontSize || 11) * 2);
            const cFont = c.fontName ? `<w:rFonts w:ascii="${xesc(c.fontName)}" w:hAnsi="${xesc(c.fontName)}"/>` : '';
            const rPrXml = `<w:rPr>${cFont}${c.bold ? '<w:b/>' : ''}${c.italic ? '<w:i/>' : ''}${rCol !== '111111' && rCol !== '000000' ? `<w:color w:val="${rCol}"/>` : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
            const cellImgsXml = (c.images || []).map((im) => `<w:p>${jcXml ? `<w:pPr>${jcXml}</w:pPr>` : ''}${imageToRunXml(im)}</w:p>`).join('');
            const nestedXml = (c.nestedTables || []).map((nt) => serializeTblXml(nt)).join('');
            const txtStr = tblCellText(c);
            const lines = txtStr.split('\n');
            const psXml = (txtStr || (!cellImgsXml && !nestedXml))
              ? lines.map((ln) => `<w:p>${jcXml ? `<w:pPr>${jcXml}</w:pPr>` : ''}<w:r>${rPrXml}<w:t xml:space="preserve">${xesc(ln)}</w:t></w:r></w:p>`).join('')
              : '';
            tcsXml += `<w:tc><w:tcPr><w:tcW w:w="${wDxa}" w:type="dxa"/>${gsXml}${tcBdsXml}${shdXml}${vaXml}${vmXml}</w:tcPr>${cellImgsXml}${nestedXml}${psXml || '<w:p/>'}</w:tc>`;
          }
          return `<w:tr>${trPr}${tcsXml}</w:tr>`;
        }).join('');
        const tblpXml = tb.tblp && tb.tblp.origXml ? tb.tblp.origXml : '';
        const tblJcXml = tb.tblJc && tb.tblJc !== 'left' ? `<w:jc w:val="${xesc(tb.tblJc)}"/>` : '';
        return `<w:tbl><w:tblPr>${tblpXml}<w:tblW w:w="${totDxa}" w:type="dxa"/>${indXml}${tblJcXml}<w:tblBorders>${tblBdsXml}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${colDxa.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rowsXml}</w:tbl>`;
      };
      if (b.kind === 'table') return serializeTblXml(b);
      const pStyle = b.pStyle && b.pStyle !== 'Normal' ? `<w:pStyle w:val="${xesc(b.pStyle)}"/>` : '';
      const jc = b.align && b.align !== 'left' ? `<w:jc w:val="${b.align === 'justify' ? 'both' : xesc(b.align)}"/>` : '';
      const befXml = b.spaceBefore ? ` w:before="${Math.round((b.spaceBefore / 1.333) * 20)}"` : '';
      const lRule = b.lineRule || 'auto';
      const lVal = (lRule === 'exact' || lRule === 'atLeast') && b.linePx ? Math.round((b.linePx / 1.333) * 20) : Math.round((b.lineSpacing || 1.15) * 240);
      const spc = `<w:spacing${befXml} w:after="${Math.round(((b.spaceAfter || 0) / 1.333) * 20)}" w:line="${lVal}" w:lineRule="${xesc(lRule)}"/>`;
      const indL = b.indentLeft ? ` w:left="${Math.round((b.indentLeft / 1.333) * 20)}"` : '';
      const indF = b.firstLine ? ` w:firstLine="${Math.round((b.firstLine / 1.333) * 20)}"` : '';
      const indH = b.hanging ? ` w:hanging="${Math.round((b.hanging / 1.333) * 20)}"` : '';
      const ind = (indL || indF || indH) ? `<w:ind${indL}${indF}${indH}/>` : '';
      const numPr = b.list ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${b.list === 'number' ? '2' : '1'}"/></w:numPr>` : '';
      const runsXml = (b.runs || []).map((r) => {
        const colHex = (r.color || '#111111').replace('#', '').toUpperCase();
        const sz = Math.round((r.fontSize || 11) * 2);
        const hlXml = r.highlight ? (r.highlight.startsWith('#') ? `<w:shd w:val="clear" w:fill="${r.highlight.replace('#', '').toUpperCase()}"/>` : `<w:highlight w:val="${xesc(r.highlight)}"/>`) : '';
        const rpr = `<w:rPr>${r.fontName ? `<w:rFonts w:ascii="${xesc(r.fontName)}" w:hAnsi="${xesc(r.fontName)}"/>` : ''}${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}${r.underline ? '<w:u w:val="single"/>' : ''}${r.strike ? '<w:strike/>' : ''}${colHex !== '111111' && colHex !== '000000' ? `<w:color w:val="${colHex}"/>` : ''}${hlXml}${r.vertAlign ? `<w:vertAlign w:val="${xesc(r.vertAlign)}"/>` : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
        return `<w:r>${rpr}<w:t xml:space="preserve">${xesc(r.text || '')}</w:t></w:r>`;
      }).join('');
      return `<w:p><w:pPr>${pStyle}${numPr}${spc}${ind}${jc}</w:pPr>${runsXml}</w:p>`;
    }).join('');

    const tailSect = model.tailSectSetup || model.pageSetup;
    const sectPr = tailSect.origSectXml && !model.pageSetup._customPageSetup
      ? tailSect.origSectXml
      : `<w:sectPr><w:pgSz w:w="${Math.round((model.pageSetup.w / 1.333) * 20)}" w:h="${Math.round((model.pageSetup.h / 1.333) * 20)}"/><w:pgMar w:top="${Math.round((model.pageSetup.mt / 1.333) * 20)}" w:right="${Math.round((model.pageSetup.mr / 1.333) * 20)}" w:bottom="${Math.round((model.pageSetup.mb / 1.333) * 20)}" w:left="${Math.round((model.pageSetup.ml / 1.333) * 20)}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;

    z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"><w:body>${bodyXml}${sectPr}</w:body></w:document>`);

    const ctFile = resolveZipFile(z, '[Content_Types].xml');
    if (ctFile) {
      let ct = await ctFile.async('string');
      if (!ct.includes('Extension="png"')) ct = ct.replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>');
      if (!ct.includes('Extension="jpg"')) ct = ct.replace('</Types>', '<Default Extension="jpg" ContentType="image/jpeg"/></Types>');
      z.file('[Content_Types].xml', ct);
    }

    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  }

  function ensureWordCss() {
    if (document.getElementById('oe-doc-css')) return;
    const st = document.createElement('style');
    st.id = 'oe-doc-css';
    st.textContent = `
      .ow-vp{flex:1;min-height:0;overflow:auto;background:#16181e;padding:10px 7px calc(44px + var(--oe-nav-sab,0px));position:relative;touch-action:pan-x pan-y;-webkit-tap-highlight-color:transparent}
      .ow-sizer{position:relative;min-width:100%;display:flex;flex-direction:column;align-items:center}
      .ow-stack{display:flex;flex-direction:column;align-items:center;gap:10px;transform-origin:0 0}
      .ow-paper{position:relative;background:#ffffff;color:#111111;border:1px solid rgba(255,255,255,.12);box-sizing:border-box;font-family:'Carlito','Arimo',Arial,sans-serif;overflow:hidden;contain:layout style;flex:none}
      .ow-p,.ow-tc-txt,.ow-textbox-txt{caret-color:#2f6bff}
      .ow-char-pill{position:absolute;left:12px;bottom:10px;background:rgba(28,29,34,.9);color:#d1d5db;font-size:11.5px;font-weight:700;padding:5px 11px;border-radius:14px;border:1px solid rgba(255,255,255,.12);z-index:15;pointer-events:none;box-shadow:0 3px 10px rgba(0,0,0,.35)}
      .ow-caret-drop{position:fixed;width:16px;height:16px;border-radius:50% 50% 50% 2px;background:#2f6bff;transform:translate(-50%,2px) rotate(-45deg);box-shadow:0 2px 8px rgba(47,107,255,.55);z-index:21;display:none;touch-action:none;cursor:ew-resize;border:1.5px solid #ffffff}
      .ow-hf{position:absolute;left:0;right:0;pointer-events:none;font-size:10.5px;color:#334155;line-height:1.25;z-index:2;overflow:hidden}
      .ow-wm{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;z-index:1;overflow:hidden}
      .ow-wm span{font-size:64px;font-weight:800;color:rgba(148,163,184,.22);transform:rotate(-38deg);white-space:nowrap;user-select:none}
      .ow-crop{position:absolute;width:12px;height:12px;border-color:#cbd5e1;border-style:solid;pointer-events:none}
      .ow-crop.tl{border-width:1px 0 0 1px}.ow-crop.tr{border-width:1px 1px 0 0}.ow-crop.bl{border-width:0 0 1px 1px}.ow-crop.br{border-width:0 1px 1px 0}
      .ow-pgbd{position:absolute;pointer-events:none;box-sizing:border-box;z-index:1}
      .ow-tc-txt{outline:none;min-height:14px;word-wrap:break-word;white-space:pre-wrap;cursor:text}
      .ow-textbox{position:relative;margin:8px 0;padding:8px 10px;background:transparent;border:1px solid transparent;border-radius:3px;min-height:38px;color:#111111;outline:none;-webkit-tap-highlight-color:transparent}
      .ow-textbox.sel{border:1px solid #2f6bff}
      .ow-textbox-txt{outline:none;min-height:20px;background:transparent;word-wrap:break-word;white-space:pre-wrap;cursor:text;-webkit-tap-highlight-color:transparent}
      .ow-textbox-txt::selection,.ow-textbox-txt *::selection{background:rgba(47,107,255,.18)}
      .ow-textbox-hd{display:none;position:absolute;width:9px;height:9px;border-radius:50%;background:#ffffff;border:1.5px solid #2f6bff;pointer-events:none;box-sizing:border-box}
      .ow-textbox.sel .ow-textbox-hd{display:block}
      .ow-textbox.sel .ow-textbox-hd.tl{left:-5px;top:-5px}.ow-textbox.sel .ow-textbox-hd.tr{right:-5px;top:-5px}
      .ow-textbox.sel .ow-textbox-hd.bl{left:-5px;bottom:-5px}.ow-textbox.sel .ow-textbox-hd.br{right:-5px;bottom:-5px}
      .ow-tbl{width:auto;max-width:none;table-layout:fixed;border-collapse:collapse;margin:4px 0;font-size:13px}
      .ow-tbl td{padding:3px 5px;min-width:18px;outline:none;word-wrap:break-word;overflow-wrap:anywhere;box-sizing:border-box;position:relative;vertical-align:top}
      .ow-tbl td.ow-tbl-cur{outline:2px solid #2f6bff;outline-offset:-2px;z-index:2}
      .ow-tbl td.ow-tbl-sel{background-image:linear-gradient(rgba(47,107,255,.22),rgba(47,107,255,.22))}
      .ow-col-resizer{position:absolute;top:0;right:-4px;width:9px;height:100%;cursor:col-resize;touch-action:none;z-index:5}
      .ow-col-resizer:active{background:rgba(47,107,255,.45)}
      .ow-tblbar{flex:none;display:none;align-items:center;gap:5px;padding:6px 8px;background:#1c1e24;border-top:1px solid #2f3340;overflow-x:auto;scrollbar-width:none;z-index:22}
      .ow-tblbar.on{display:flex}
      .ow-tblbar button{flex:none;height:30px;padding:0 9px;border-radius:8px;border:1px solid #353844;background:#262933;color:#f3f4f6;font-size:11.5px;font-weight:700;cursor:pointer;white-space:nowrap}
      .ow-tblbar button.on{background:#2f6bff;border-color:#2563eb;color:#fff}
      .ow-tblbar button.dan{color:#f87171;border-color:#5b2626}
      .ow-tblbar button.dim{opacity:.4;pointer-events:none}
      .ow-tblgrid{display:grid;grid-template-columns:repeat(8,1fr);gap:4px;max-width:272px;margin:8px auto}
      .ow-tblgrid-cell{height:24px;border-radius:4px;border:1px solid #3c404d;background:#20222a;cursor:pointer}
      .ow-tblgrid-cell.on{background:rgba(47,107,255,.45);border-color:#2f6bff}
      .ow-img-box{position:relative;display:inline-block;margin:3px 0;max-width:100%;touch-action:none;user-select:none}
      .ow-img-box.floating{position:absolute;z-index:4;margin:0}
      .ow-img-box.float-l{float:left;margin:4px 12px 4px 0;z-index:4}
      .ow-img-box.float-r{float:right;margin:4px 0 4px 12px;z-index:4}
      .ow-img-box.behind{z-index:0}
      .ow-img-box.sel{outline:2px solid #2f6bff;outline-offset:2px;z-index:12}
      .ow-img-flow{position:relative;width:100%;margin:4px 0}
      .ow-img-anchor{position:relative;width:100%;height:0;overflow:visible}
      .ow-tbl-row{position:relative;width:100%;margin:4px 0}
      .ow-cols{display:grid;gap:18px;align-items:start;width:100%}
      .ow-col{min-width:0}
      .ow-p{margin:0;outline:none;min-height:14px;word-wrap:break-word;white-space:pre-wrap;cursor:text}
      .ow-img-clip{width:100%;height:100%;overflow:hidden;position:relative;pointer-events:none}
      .ow-img-box img{display:block;width:100%;height:100%;object-fit:fill;pointer-events:none}
      .ow-pg-pill{position:absolute;right:26px;bottom:10px;background:rgba(28,29,32,.92);color:#e5e7eb;font-size:11.5px;font-weight:700;padding:5px 11px;border-radius:14px;border:1px solid rgba(255,255,255,.14);z-index:15;cursor:pointer}
      mark.ow-find-hl{background:#fde047;color:#111111;border-radius:2px;padding:0 1px}
      mark.ow-find-cur{background:#fb923c;color:#111111;border-radius:2px;padding:0 1px}
      .ow-selbar{position:absolute;left:50%;transform:translateX(-50%);top:8px;z-index:16;background:rgba(28,29,32,.95);border:1px solid #353740;border-radius:12px;display:none;padding:3px 6px;gap:2px}
      .ow-selbar.on{display:flex}
      .ow-selbar button{border:0;background:transparent;color:#fff;font-size:12px;font-weight:600;padding:6px 10px;border-radius:8px;cursor:pointer}
    `;
    document.head.appendChild(st);
  }

  async function enterWordEditor(viewerState, opts) {
    ensureWordCss();
    const model = await parseDocxModel(viewerState.raw);
    const hist = new (SH().HistoryStack)(60);
    let dirty = false;
    let renamed = false;
    let initialSig = '';
    viewerState._lastEditSaved = false;
    viewerState._lastEditSaved = false;
    const fitScale = Math.max(0.2, Math.min(1, ((window.innerWidth || 390) - 14) / model.pageSetup.w));
    let zoom = fitScale;
    let committedZoom = fitScale;
    let activeIdx = 0;
    let selectedImgRef = null; // { kind:'block', bi } or { kind:'cell', ti, ri, ci, imi }
    let selectedTbIdx = -1;
    let tblSel = null; // { ti, r1, c1, r2, c2 }
    let tblDrag = null;
    let kbdOpen = false;
    let preKbdScrollTop = null;
    let preKbdZoom = null;
    let readingMode = false;
    let findState = { active: false, q: '', matchCase: false, wholeWord: false, matches: [], cur: -1, bar: null };
    let recId = window.RECOVERY_MGR ? window.RECOVERY_MGR.makeKey('docx', viewerState.name, viewerState.raw.byteLength) : '';
    let editRev = 0, savedRev = 0;

    // Fast structural block clone sharing immutable XML strings/byte arrays by reference
    const cloneImgFast = (im) => im ? { ...im, crop: im.crop ? { ...im.crop } : null } : im;
    const cloneTblFast = (tb) => ({
      ...tb,
      colWidths: tb.colWidths ? tb.colWidths.slice() : [],
      tblp: tb.tblp ? { ...tb.tblp } : null,
      rows: (tb.rows || []).map((row) => (row || []).map((c) => (typeof c === 'string' ? c : {
        ...c,
        borders: c.borders ? { ...c.borders } : null,
        images: Array.isArray(c.images) ? c.images.map(cloneImgFast) : [],
        nestedTables: Array.isArray(c.nestedTables) ? c.nestedTables.map(cloneTblFast) : []
      })))
    });
    const cloneBlockFast = (b) => {
      if (!b || typeof b !== 'object') return b;
      if (b.kind === 'para') return { ...b, runs: (b.runs || []).map((r) => ({ ...r })) };
      if (b.kind === 'image') return cloneImgFast(b);
      if (b.kind === 'table') return cloneTblFast(b);
      return { ...b };
    };
    const cloneBlocks = () => model.blocks.map(cloneBlockFast);
    const cloneHistorySnap = () => ({ rev: editRev, blocks: cloneBlocks() });
    const syncDirtyState = () => {
      dirty = renamed || (editRev !== savedRev);
      if (window.RECOVERY_MGR && recId) {
        if (dirty) window.RECOVERY_MGR.markDirty(recId);
        else window.RECOVERY_MGR.clearSession(recId);
      }
      if (typeof shell !== 'undefined' && shell && shell.setSaveState) {
        shell.setSaveState(dirty, 'Save');
      }
      return dirty;
    };
    const pushHist = () => {
      hist.push(cloneHistorySnap());
      editRev++;
      dirty = true;
      shell.syncUndoRedo(hist.canUndo(), hist.canRedo());
      shell.setSaveState(true, 'Save');
      if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.markDirty(recId);
    };

    const ensureCaretNow = () => {
      if (typeof updateCaretDrop === 'function') updateCaretDrop();
      if (!kbdOpen && !shell.isKeyboardOpen()) return;
      const ae = document.activeElement;
      if (!ae || !vp.contains(ae)) return;
      requestAnimationFrame(() => {
        const rect = shell.getCaretRect(ae);
        shell.ensureElementVisible(rect, vp);
        if (typeof updateCaretDrop === 'function') updateCaretDrop();
      });
    };

    const shell = SH().createShell({
      format: 'docx',
      fileName: viewerState.name,
      subTitle: 'Word Editor',
      hideTitle: true,
      countBadge: 1,
      saveMode: 'checkPill',
      saveLabel: 'Save',
      fileSizeBytes: viewerState.raw.byteLength,
      onViewportResize: ({ kbdOpen: nextKbd }) => {
        if (nextKbd) ensureCaretNow();
      }
    });

    const host = document.getElementById('docpv') || document.body;
    shell.mount(host);
    shell.bodyEl.innerHTML = `
      <div class="ow-selbar" id="ow-selbar">
        <button data-sb="cut">Cut</button>
        <button data-sb="copy">Copy</button>
        <button data-sb="paste">Paste</button>
        <button data-sb="all">Select All</button>
        <button data-sb="fmt">Format</button>
      </div>
      <div class="ow-vp" id="ow-vp"><div class="ow-sizer" id="ow-sizer"><div class="ow-stack" id="ow-stack"></div></div></div>
      <div class="ow-caret-drop" id="ow-caret-drop" aria-hidden="true"></div>
      <div class="ow-tblbar" id="ow-tblbar">
        <button data-ta="row-above">+ Row ↑</button>
        <button data-ta="row-below">+ Row ↓</button>
        <button data-ta="col-left">+ Col ←</button>
        <button data-ta="col-right">+ Col →</button>
        <button data-ta="del-row">Del Row</button>
        <button data-ta="del-col">Del Col</button>
        <button data-ta="merge" id="ow-tb-merge">Merge Cells</button>
        <button data-ta="shade">Shade</button>
        <button data-ta="borders">Borders</button>
        <button data-ta="align">Align</button>
        <button data-ta="repeat-hdr" id="ow-tb-rephdr">Repeat Header</button>
        <button data-ta="del-tbl" class="dan">Del Table</button>
      </div>
      <div class="ow-char-pill" id="ow-charpill">Full text: 0</div>
      <button class="ow-pg-pill" id="ow-pgpill">1 / 1</button>
    `;

    const vp = shell.bodyEl.querySelector('#ow-vp');
    const sizer = shell.bodyEl.querySelector('#ow-sizer');
    const stack = shell.bodyEl.querySelector('#ow-stack');
    const pgPill = shell.bodyEl.querySelector('#ow-pgpill');
    const charPill = shell.bodyEl.querySelector('#ow-charpill');
    const caretDrop = shell.bodyEl.querySelector('#ow-caret-drop');
    const selBar = shell.bodyEl.querySelector('#ow-selbar');
    const tblBar = shell.bodyEl.querySelector('#ow-tblbar');

    const updateCharCountPill = () => {
      if (charPill) charPill.textContent = `Full text: ${fullCharCount()}`;
    };

    const updateCaretDrop = () => {
      if (!caretDrop) return;
      const ae = document.activeElement;
      if (!kbdOpen || !ae || !vp.contains(ae)) { caretDrop.style.display = 'none'; return; }
      const rc = shell.getCaretRect(ae);
      const vpRc = vp.getBoundingClientRect();
      if (!rc || rc.bottom < vpRc.top || rc.top > vpRc.bottom) { caretDrop.style.display = 'none'; return; }
      caretDrop.style.left = Math.round(rc.left) + 'px';
      caretDrop.style.top = Math.round(rc.bottom) + 'px';
      caretDrop.style.display = 'block';
    };

    caretDrop.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      try { caretDrop.setPointerCapture && caretDrop.setPointerCapture(e.pointerId); } catch {}
      const onMv = (ev) => {
        caretDrop.style.left = Math.round(ev.clientX) + 'px';
        caretDrop.style.top = Math.round(ev.clientY) + 'px';
        if (document.caretRangeFromPoint) {
          try {
            const rng = document.caretRangeFromPoint(ev.clientX, Math.max(vp.getBoundingClientRect().top + 10, ev.clientY - 18));
            if (rng && vp.contains(rng.startContainer)) {
              const s = window.getSelection();
              s.removeAllRanges();
              s.addRange(rng);
            }
          } catch (_) {}
        }
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMv);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        updateCaretDrop();
      };
      window.addEventListener('pointermove', onMv);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    const tblAvailW = () => Math.max(160, model.pageSetup.w - model.pageSetup.ml - model.pageSetup.mr);

    const makeNewTableBlock = (rowsCnt, colsCnt, withHeaderTxt = false) => {
      const nc = Math.max(1, Math.min(12, +colsCnt || 3));
      const nr = Math.max(1, Math.min(100, +rowsCnt || 3));
      const cw = Math.floor(tblAvailW() / nc);
      const colWidths = Array.from({ length: nc }, () => cw);
      const rows = Array.from({ length: nr }, (_, ri) =>
        Array.from({ length: nc }, (__, ci) => mkTblCell({
          text: withHeaderTxt ? (ri === 0 ? `Header ${ci + 1}` : (ri === 1 ? `Value ${ci + 1}` : '')) : '',
          bold: withHeaderTxt && ri === 0
        }))
      );
      return { id: 'tb_' + Date.now(), kind: 'table', colWidths, borderMode: 'all', borderColor: '#64748b', repeatHeader: false, rows };
    };

    const syncTblBar = () => {
      if (!tblSel || !model.blocks[tblSel.ti] || model.blocks[tblSel.ti].kind !== 'table') {
        tblBar.classList.remove('on');
        return;
      }
      const tbl = model.blocks[tblSel.ti];
      const r1 = Math.min(tblSel.r1, tblSel.r2), r2 = Math.max(tblSel.r1, tblSel.r2);
      const c1i = Math.min(tblSel.c1, tblSel.c2), c2i = Math.max(tblSel.c1, tblSel.c2);
      const multi = r1 !== r2 || c1i !== c2i;
      const anchor = tbl.rows[r1]?.[c1i];
      const canUnmerge = !multi && anchor && ((anchor.colspan || 1) > 1 || (anchor.rowspan || 1) > 1);
      const mBtn = tblBar.querySelector('#ow-tb-merge');
      if (mBtn) {
        mBtn.textContent = canUnmerge ? 'Unmerge' : 'Merge Cells';
        mBtn.classList.toggle('dim', !multi && !canUnmerge);
      }
      const rhBtn = tblBar.querySelector('#ow-tb-rephdr');
      if (rhBtn) rhBtn.classList.toggle('on', !!tbl.repeatHeader);
      tblBar.classList.add('on');
    };

    const paintTblSelOnly = () => {
      stack.querySelectorAll('.ow-tbl td.ow-tbl-sel, .ow-tbl td.ow-tbl-cur').forEach((td) => {
        td.classList.remove('ow-tbl-sel', 'ow-tbl-cur');
      });
      if (!tblSel) { syncTblBar(); return; }
      const r1 = Math.min(tblSel.r1, tblSel.r2), r2 = Math.max(tblSel.r1, tblSel.r2);
      const c1i = Math.min(tblSel.c1, tblSel.c2), c2i = Math.max(tblSel.c1, tblSel.c2);
      const multi = r1 !== r2 || c1i !== c2i;
      stack.querySelectorAll(`.ow-tbl td[data-ti="${tblSel.ti}"]`).forEach((td) => {
        const ri = +td.dataset.ri, ci = +td.dataset.ci;
        if (ri >= r1 && ri <= r2 && ci >= c1i && ci <= c2i) {
          if (multi) td.classList.add('ow-tbl-sel');
          if (ri === tblSel.r1 && ci === tblSel.c1) td.classList.add('ow-tbl-cur');
        }
      });
      syncTblBar();
    };

    let _cachedCharTotal = null;
    const recomputeCharCount = () => {
      _cachedCharTotal = model.blocks.reduce((sum, b) => {
        if (b.kind === 'para') return sum + b.runs.reduce((s, r) => s + (r.text || '').length, 0);
        if (b.kind === 'textbox' && b.userEdited) return sum + (b.text || '').length;
        if (b.kind === 'table') return sum + b.rows.flat().map(tblCellText).join('').length;
        return sum;
      }, 0);
      return _cachedCharTotal;
    };
    const fullCharCount = (forceRecalc = false) => (_cachedCharTotal === null || forceRecalc) ? recomputeCharCount() : _cachedCharTotal;

    const getSelectedImage = () => {
      if (!selectedImgRef) return null;
      if (selectedImgRef.kind === 'block') {
        const b = model.blocks[selectedImgRef.bi];
        return (b && b.kind === 'image') ? b : null;
      }
      if (selectedImgRef.kind === 'cell') {
        const t = model.blocks[selectedImgRef.ti];
        const cell = t && t.rows && t.rows[selectedImgRef.ri] && t.rows[selectedImgRef.ri][selectedImgRef.ci];
        return (cell && Array.isArray(cell.images)) ? (cell.images[selectedImgRef.imi] || null) : null;
      }
      return null;
    };

    const deleteSelectedImage = () => {
      if (!selectedImgRef) return false;
      if (selectedImgRef.kind === 'block') {
        model.blocks.splice(selectedImgRef.bi, 1);
      } else if (selectedImgRef.kind === 'cell') {
        const t = model.blocks[selectedImgRef.ti];
        const cell = t && t.rows && t.rows[selectedImgRef.ri] && t.rows[selectedImgRef.ri][selectedImgRef.ci];
        if (cell && Array.isArray(cell.images)) cell.images.splice(selectedImgRef.imi, 1);
      }
      selectedImgRef = null;
      return true;
    };

    const classifyWordImg = (im, ps, capW) => {
      if (!im || !im.floating) return 'inline';
      const isPageAbs = im.rv === 'page' || im.rv === 'margin' || im.rv === 'topMargin' || im.rv === 'bottomMargin';
      if (isPageAbs) return 'abs';
      if (im.wrap === 'behind') return 'anchor';
      const avail = capW || Math.max(120, (ps?.w || 595) - (ps?.ml || 72) - (ps?.mr || 72));
      if (im.wrap === 'square' && (im.w || 0) <= avail * 0.65) {
        if (im.ax === 'right' || (!im.ax && (im.x || 0) > avail * 0.25)) return 'float-r';
        if (im.ax === 'left' || (!im.ax && (im.x || 0) <= avail * 0.25)) return 'float-l';
      }
      const isFlow = im.wrap === 'topBottom' || (im.wrap === 'square' && (im.ax === 'center' || !im.ax || (im.w || 0) > avail * 0.65));
      return isFlow ? 'flow' : 'anchor';
    };

    const paginateBlocks = () => {
      let curPs = model.pageSetup;
      let maxH = Math.max(120, curPs.h - curPs.mt - curPs.mb);
      const pages = [{ sect: curPs, items: [] }];
      let curH = 0, lastAfter = 0, lastPStyle = '', lastCtx = false, justAutoBroke = false, justSectBroke = false;
      let fltRowState = null, fltRowSeq = 0;
      const flushFltRow = () => {
        if (!fltRowState) return;
        curH = Math.max(curH, fltRowState.baseH + fltRowState.maxH + 6);
        fltRowState = null;
      };
      const newPage = (sect) => {
        flushFltRow();
        if (sect) curPs = sect;
        maxH = Math.max(120, curPs.h - curPs.mt - curPs.mb);
        pages.push({ sect: curPs, items: [] });
        curH = 0; lastAfter = 0; lastPStyle = ''; lastCtx = false;
      };
      const estParaH = (b) => {
        const cw = Math.max(80, (curPs.w - curPs.ml - curPs.mr - (b.indentLeft || 0) - (b.list ? 18 : 0)) / Math.max(1, curPs.cols || 1));
        const lrKey = `${cw}|${b.lineRule || ''}|${b.linePx || 0}|${b.lineSpacing || 1.15}`;
        if (b._estH > 0 && b._estKey === lrKey) return b._estH;
        const runs = b.runs || [];
        const txt = runs.map((r) => r.text).join('');
        let maxSzPx = 15, totW = 0;
        for (const r of runs) {
          const szPx = Math.round((r.fontSize || 11) * 1.333);
          if (szPx > maxSzPx) maxSzPx = szPx;
          if (r.text) {
            const fCss = `${r.italic ? 'italic ' : ''}${r.bold ? '700 ' : ''}${szPx}px ${wordFontCss(r.fontName)}`;
            totW += wordMeasureW(r.text, fCss);
          }
        }
        if (!runs.length) maxSzPx = 15;
        let explicitLines = 1;
        if (txt) {
          const splitN = txt.split('\n');
          explicitLines = splitN.length > 1
            ? splitN.reduce((acc, s) => acc + Math.max(1, Math.ceil((totW * (s.length / Math.max(1, txt.length))) / cw)), 0)
            : Math.max(1, Math.ceil(totW / cw));
        }
        const resH = ((b.lineRule === 'exact' || b.lineRule === 'atLeast') && b.linePx)
          ? explicitLines * (b.lineRule === 'exact' ? b.linePx : Math.max(b.linePx, maxSzPx))
          : explicitLines * maxSzPx * (b.lineSpacing || 1.15);
        b._estH = resH;
        b._estKey = lrKey;
        return resH;
      };
      const estRowH = (tbl, row) => {
        const availW = tblAvailW();
        const nc = Math.max(1, row.length);
        let maxHCell = 22;
        row.forEach((cell, ci) => {
          if (!cell || cell.hMerged || cell.vMergeCont) return;
          if (cell.minRowH) maxHCell = Math.max(maxHCell, cell.minRowH);
          const span = Math.max(1, cell.colspan || 1);
          let spanW = 0;
          for (let k = 0; k < span; k++) spanW += ((tbl.colWidths && tbl.colWidths[ci + k]) || Math.floor(availW / nc));
          const colW = Math.max(24, spanW - 10);
          const txt = tblCellText(cell);
          const fPx = Math.round((cell.fontSize || 11) * 1.333);
          const fCss = `${cell.italic ? 'italic ' : ''}${cell.bold ? '700 ' : ''}${fPx}px ${wordFontCss(cell.fontName || 'Calibri')}`;
          let cellH = 8;
          if (Array.isArray(cell.images) && cell.images.length) {
            for (const im of cell.images) {
              const sc = im.w > colW ? (colW / im.w) : 1;
              cellH += Math.round((im.h || 100) * sc) + 6;
            }
          }
          if (Array.isArray(cell.nestedTables) && cell.nestedTables.length) {
            for (const nt of cell.nestedTables) {
              cellH += (nt.rows || []).reduce((acc, r2) => acc + estRowH(nt, r2), 0) + 6;
            }
          }
          if (txt) {
            let lines = 0;
            for (const ln of txt.split('\n')) {
              lines += Math.max(1, Math.ceil(Math.max(1, wordMeasureW(ln, fCss)) / colW));
            }
            cellH += lines * (fPx * 1.2);
          }
          maxHCell = Math.max(maxHCell, cellH);
        });
        return maxHCell;
      };
      model.blocks.forEach((b, idx) => {
        if (b.kind === 'pagebreak') {
          if (b.sectSetup) {
            const isCont = b.sectSetup.type === 'continuous' && Math.abs((b.sectSetup.w || curPs.w) - curPs.w) < 2;
            if (isCont) {
              flushFltRow();
              curPs = b.sectSetup;
              maxH = Math.max(120, curPs.h - curPs.mt - curPs.mb);
              if (pages[pages.length - 1].items.length === 0) pages[pages.length - 1].sect = curPs;
              justAutoBroke = false; justSectBroke = false;
              return;
            }
            if (pages[pages.length - 1].items.length > 0) newPage(b.sectSetup);
            else { curPs = b.sectSetup; maxH = Math.max(120, curPs.h - curPs.mt - curPs.mb); pages[pages.length - 1].sect = curPs; }
            justAutoBroke = false; justSectBroke = true;
            return;
          }
          if (!justAutoBroke && !justSectBroke && pages[pages.length - 1].items.length > 0) {
            newPage(curPs);
          }
          justAutoBroke = false; justSectBroke = false;
          return;
        }
        if (b.kind === 'colbreak') {
          pages[pages.length - 1].items.push({ b, idx });
          return;
        }
        if (b.kind === 'table' && (b.rows || []).length) {
          const rHeights = b._rHeights && b._rHKey === curPs.w ? b._rHeights : (b._rHKey = curPs.w, b._rHeights = b.rows.map((r) => estRowH(b, r)));
          const totTblH = rHeights.reduce((a, c) => a + c, 0);
          if (b.tblp && b.tblp.va !== 'page') {
            const availW = Math.max(120, curPs.w - curPs.ml - curPs.mr);
            const totW = (b.colWidths || []).reduce((s, w) => s + w, 0) || 120;
            const refW = b.tblp.ha === 'page' ? curPs.w : availW;
            let fx = b.tblp.ha === 'page' ? -curPs.ml : 0;
            if (b.tblp.xSpec === 'center') fx += Math.round((refW - totW) / 2);
            else if (b.tblp.xSpec === 'right') fx += Math.max(0, refW - totW);
            else if (b.tblp.x != null) fx += b.tblp.x;
            fx = Math.max(0, Math.min(Math.max(0, availW - totW), fx));
            const x2 = fx + totW;
            const collidesX = fltRowState && fltRowState.rects.some((rc) => Math.min(x2, rc.x2) - Math.max(fx, rc.x1) > 4);
            const largeY = fltRowState && Math.abs((b.tblp.y || 0) - fltRowState.baseY) > 28;
            if (collidesX || largeY) flushFltRow();
            if (!fltRowState) {
              if (pages[pages.length - 1].items.length > 0 && curH + totTblH > maxH) {
                newPage(curPs); justAutoBroke = true;
              }
              fltRowSeq++;
              fltRowState = { id: fltRowSeq, baseH: curH, maxH: 0, baseY: b.tblp.y || 0, rects: [] };
            }
            fltRowState.maxH = Math.max(fltRowState.maxH, totTblH + Math.max(0, (b.tblp.y || 0) - fltRowState.baseY));
            fltRowState.rects.push({ x1: fx, x2 });
            pages[pages.length - 1].items.push({ b, idx, rowStart: 0, rowEnd: b.rows.length - 1, fltRowId: fltRowState.id, fltX: fx, fltY: Math.max(0, (b.tblp.y || 0) - fltRowState.baseY), fltH: totTblH });
            justAutoBroke = false; justSectBroke = false;
            return;
          }
          flushFltRow();
          const hdrH = rHeights[0] || 28;
          let rStart = 0;
          while (rStart < b.rows.length) {
            const firstExtra = rStart > 0 && b.repeatHeader ? hdrH : 0;
            if (pages[pages.length - 1].items.length > 0 && curH + firstExtra + rHeights[rStart] > maxH) {
              newPage(curPs);
              justAutoBroke = true;
            }
            const extraHdr = rStart > 0 && b.repeatHeader ? hdrH : 0;
            let sliceH = extraHdr;
            let rEnd = rStart;
            while (rEnd < b.rows.length) {
              const rh = rHeights[rEnd];
              if (rEnd > rStart && curH + sliceH + rh > maxH) break;
              sliceH += rh;
              rEnd++;
            }
            pages[pages.length - 1].items.push({ b, idx, rowStart: rStart, rowEnd: rEnd - 1 });
            curH += sliceH + 8;
            lastAfter = 0; lastPStyle = ''; lastCtx = false;
            justAutoBroke = false; justSectBroke = false;
            rStart = rEnd;
            if (rStart < b.rows.length) { newPage(curPs); justAutoBroke = true; }
          }
          return;
        }
        flushFltRow();
        let estH = 22, bef = 0, aft = 0;
        if (b.kind === 'para') {
          if (b.contextualSpacing && lastCtx && b.pStyle === lastPStyle) {
            bef = 0;
            curH = Math.max(0, curH - lastAfter);
          } else {
            bef = curH > 0 ? Math.max(0, (b.spaceBefore || 0) - lastAfter) : 0;
          }
          estH = estParaH(b);
          aft = b.spaceAfter || 0;
        } else if (b.kind === 'textbox') {
          estH = Math.max(44, Math.ceil(((b.text || '').length || 16) / 36) * 20 + 18);
        } else if (b.kind === 'image') {
          const imMode = classifyWordImg(b, curPs);
          if (imMode === 'abs' || imMode === 'anchor' || imMode === 'float-l' || imMode === 'float-r') {
            pages[pages.length - 1].items.push({ b, idx });
            return;
          }
          const avail = Math.max(120, curPs.w - curPs.ml - curPs.mr);
          const dispW = Math.min(b.w || 200, avail);
          const dispH = (b.w && dispW !== b.w) ? Math.max(16, Math.round((b.h || 150) * (dispW / b.w))) : (b.h || 150);
          estH = dispH + (b.distB || 6) + (imMode === 'flow' ? Math.max(0, Math.min(80, b.top || 0)) : 4);
        }

        if (pages[pages.length - 1].items.length > 0 && (curH + bef + estH + (b.keepNext ? 28 : 0) > maxH)) {
          newPage(curPs);
          bef = 0;
          justAutoBroke = true;
        }
        pages[pages.length - 1].items.push({ b, idx });
        curH += bef + estH + aft;
        lastAfter = aft;
        lastPStyle = b.kind === 'para' ? (b.pStyle || '') : '';
        lastCtx = !!(b.kind === 'para' && b.contextualSpacing);
        justAutoBroke = false; justSectBroke = false;
      });
      flushFltRow();
      if (pages.length > 1 && pages[pages.length - 1].items.length === 0) pages.pop();
      return pages;
    };

    const curPara = () => {
      const b = model.blocks[activeIdx];
      return b && b.kind === 'para' ? b : model.blocks.find((x) => x.kind === 'para');
    };

    const curTextTarget = () => {
      const b = model.blocks[selectedTbIdx >= 0 ? selectedTbIdx : activeIdx];
      if (b && b.kind === 'textbox') return { isTb: true, block: b };
      const p = curPara();
      return p ? { isTb: false, block: p, r0: p.runs[0] || {} } : null;
    };

    const syncKbdBarState = () => {
      if (!kbdOpen) return;
      const t = curTextTarget();
      const s = t ? (t.isTb ? t.block : t.r0) : {};
      shell.updateKeyboardBarState({
        bold: !!s.bold,
        italic: !!s.italic,
        underline: !!s.underline,
        color: s.color || '#111111'
      });
    };

    const exitKeyboardMode = (restoreScroll = true) => {
      kbdOpen = false;
      shell.setKeyboardBar(false);
      if (tblSel) { tblSel = null; paintTblSelOnly(); }
      updateCaretDrop();
      if (document.activeElement && vp.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      if (restoreScroll && preKbdZoom !== null && pz && Math.abs(preKbdZoom - zoom) > 0.05) {
        const tz = preKbdZoom;
        preKbdZoom = null;
        pz.setScale(tz, undefined, undefined, false);
      } else {
        preKbdZoom = null;
      }
      if (restoreScroll && preKbdScrollTop !== null) {
        const dst = preKbdScrollTop;
        preKbdScrollTop = null;
        vp.scrollTo({ top: dst, behavior: 'smooth' });
      } else {
        preKbdScrollTop = null;
      }
      syncPill();
    };

    const enterKeyboardMode = () => {
      const firstOpen = !kbdOpen;
      if (preKbdScrollTop === null) preKbdScrollTop = vp.scrollTop;
      if (preKbdZoom === null) preKbdZoom = zoom;
      kbdOpen = true;
      const t = curTextTarget();
      const s = t ? (t.isTb ? t.block : t.r0) : {};
      shell.setKeyboardBar(true, {
        bold: !!s.bold,
        italic: !!s.italic,
        underline: !!s.underline,
        color: s.color || '#111111',
        items: [
          { id: 'w-sel', icon: 'selectCur', ariaLabel: 'Selection Tools' },
          { id: 'w-tb', icon: 'textbox', ariaLabel: 'Insert Text Box' },
          { id: 'w-align', icon: 'align', ariaLabel: 'Paragraph & Alignment' },
          { id: 'w-img', icon: 'image', ariaLabel: 'Add Image' },
          { id: 'w-plus', icon: 'plus', ariaLabel: 'Insert' },
          { id: 'w-style', icon: 'styleA', ariaLabel: 'Text Style', on: !!s.bold || !!s.italic },
          { id: 'w-tbl', icon: 'table', ariaLabel: 'Insert Table' },
          { type: 'divider' },
          { id: 'done', label: 'Done', isDone: true }
        ],
        onAction: (cmd) => {
          if (cmd === 'w-sel') {
            selBar.classList.toggle('on');
            return;
          }
          if (cmd === 'w-tb') { insertNewTextBox(); return; }
          if (cmd === 'w-align') { openParagraphSheet(); return; }
          if (cmd === 'w-img') { openImageSheet(); return; }
          if (cmd === 'w-plus') { openInsertSheet(); return; }
          if (cmd === 'w-style') { openFormatSheet(); return; }
          if (cmd === 'w-tbl') { openInsertTableSheet(); return; }
          const tgt = curTextTarget();
          if (!tgt) return;
          if (cmd === 'color') {
            shell.openColorPicker({
              title: 'Font Color',
              currentColor: tgt.isTb ? tgt.block.color : tgt.r0.color,
              onSelect: (c) => {
                pushHist();
                if (tgt.isTb) { tgt.block.color = c; }
                else tgt.block.runs.forEach((r) => r.color = c);
                renderDoc(tgt.isTb ? -1 : activeIdx, tgt.isTb ? selectedTbIdx : -1);
                syncKbdBarState();
              }
            });
            return;
          }
          pushHist();
          if (tgt.isTb) {
            tgt.block[cmd] = !tgt.block[cmd];
            renderDoc(-1, selectedTbIdx);
          } else {
            tgt.block.runs.forEach((r) => { r[cmd] = !r[cmd]; });
            renderDoc(activeIdx);
          }
          syncKbdBarState();
        },
        onDone: () => exitKeyboardMode(true)
      });
      if (firstOpen && zoom < 1.3 && pz) {
        const ae = document.activeElement;
        const r = ae && vp.contains(ae) ? ae.getBoundingClientRect() : null;
        const vpR = vp.getBoundingClientRect();
        const fx = r ? (r.left - vpR.left + 40) : vpR.width * 0.35;
        const fy = r ? (r.top - vpR.top + 12) : vpR.height * 0.35;
        pz.setScale(1.48, fx, fy, false);
      }
      requestAnimationFrame(ensureCaretNow);
    };

    const syncPill = () => {
      const hasSelImg = !!getSelectedImage();
      const hasPara = !!curPara();
      const items = [
        { id: 'fitscreen', icon: 'fit', label: 'Fit to Screen' },
        { id: 'fmt', icon: 'format', label: hasSelImg ? 'Picture' : 'Format', dim: !hasPara && !hasSelImg, on: hasSelImg },
        { id: 'para', icon: 'para', label: 'Paragraph', dim: !hasPara },
        { id: 'img', icon: 'image', label: 'Add Image' },
        { type: 'divider' },
        { id: 'tools', icon: 'tools', label: 'Tools' },
        { id: 'kbd', icon: 'kbd', label: 'Keyboard', on: kbdOpen }
      ];
      shell.setPillItems(items);
      shell.syncUndoRedo(hist.canUndo(), hist.canRedo());
      shell.setCountBadge(pageCount || 1);
      shell.setSaveState(dirty, 'Save');
      updateCharCountPill();
    };

    let pz = null;
    let pageCount = 1;
    let curPageIdx = 0;
    let lastPages = [];
    let pageTops = [0];
    const wordModel = window.ScrollModel ? new window.ScrollModel({ mode: 'center_or_max_area' }) : null;
    let _wordModelSig = '';

    const recomputePageTops = () => {
      pageTops = [];
      const sizes = [];
      let y = 0;
      const gap = 10;
      for (let i = 0; i < lastPages.length; i++) {
        pageTops.push(y);
        const h = lastPages[i].sect?.h || model.pageSetup.h;
        sizes.push(h);
        y += h + gap;
      }
      if (wordModel) {
        const sc = zoom || 1;
        const vh = vp.clientHeight || 560;
        const sig = `${sizes.length}|${sc.toFixed(4)}|${vh}|${sizes[0] || 0}`;
        if (sig !== _wordModelSig) {
          _wordModelSig = sig;
          wordModel.rebuild({
            sizes: sizes.length ? sizes : [model.pageSetup.h],
            gap,
            startPadding: 0,
            endPadding: 14,
            zoom: sc,
            viewportHeight: vh,
            mode: 'center_or_max_area'
          });
        }
      }
    };

    const getCurPageIdx = () => {
      if (wordModel && wordModel.count() > 0) return wordModel.indexAt(vp.scrollTop || 0);
      return 0;
    };

    const jumpToPage = (pgIdx) => {
      if (!lastPages.length) return;
      const clamped = Math.max(0, Math.min(lastPages.length - 1, pgIdx));
      curPageIdx = clamped;
      syncVirtualWindow(true);
      pgPill.textContent = `${curPageIdx + 1} / ${pageCount}`;
      const y = wordModel ? wordModel.offsetForIndex(clamped, 'auto') : Math.max(0, (pageTops[clamped] || 0) * (zoom || 1) - 6);
      if (scrubber && scrubber.verifyOffset) scrubber.verifyOffset(y);
      else vp.scrollTop = y;
    };

    let scrollRaf = 0, scrollIdleTm = 0;
    const syncVirtualWindow = (force = false) => {
      const cur = curPageIdx;
      const papers = stack.children;
      const radius = force ? 2 : 1;
      const hi = Math.min(papers.length - 1, cur + radius);
      const lo = Math.max(0, cur - radius);
      for (let i = 0; i < papers.length; i++) {
        const pgEl = papers[i];
        if (!pgEl) continue;
        const keep = (i >= lo && i <= hi) || (pgEl.dataset.hasAct === '1');
        if (keep && !pgEl._hydrated) hydrateWordPage(pgEl, i);
        else if (!keep && pgEl._hydrated && papers.length > 6 && !force && Math.abs(i - cur) > 3) dehydrateWordPage(pgEl, i);
      }
    };

    const scrubber = (window.PP_UI && PP_UI.createScrollPill && wordModel) ? PP_UI.createScrollPill(shell.bodyEl, {
      scrollEl: vp,
      barEl: shell.root,
      model: wordModel,
      viewerName: 'WORD-EDIT',
      checkTitle: true,
      showBubble: false,
      initialLabel: '1 / 1',
      formatLabel: (idx, tot) => `${idx + 1} / ${tot}`,
      getTitleText: () => pgPill ? pgPill.textContent : '',
      onFrameIndex: (idx) => {
        curPageIdx = idx;
        pgPill.textContent = `${idx + 1} / ${pageCount}`;
        if (lastPages.length) syncVirtualWindow(false);
      },
      onStep: (delta) => jumpToPage(curPageIdx + delta)
    }) : null;

    let lastIndTs = 0;
    const syncPageIndicator = (showBubble = false, force = false) => {
      recomputePageTops();
      curPageIdx = getCurPageIdx();
      const now = performance.now();
      if (!force && !showBubble && now - lastIndTs < 100) return;
      lastIndTs = now;
      pgPill.textContent = `${curPageIdx + 1} / ${pageCount}`;
      if (scrubber && scrubber.syncMetrics) scrubber.syncMetrics();
      if (scrubber && scrubber.syncFromModel) scrubber.syncFromModel();
    };
    vp.addEventListener('scroll', () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        syncPageIndicator(false, false);
        syncVirtualWindow(false);
      });
      clearTimeout(scrollIdleTm);
      scrollIdleTm = setTimeout(() => { syncPageIndicator(false, true); syncVirtualWindow(false); }, 150);
    }, { passive: true });

    const buildHlHtml = (txt, blockIdx, subKey = '') => {
      if (!findState.active || !findState.matches.length) return esc(txt);
      const list = findState.matches.map((m, mi) => ({ ...m, mi })).filter((m) => m.blockIdx === blockIdx && (m.subKey || '') === subKey);
      if (!list.length) return esc(txt);
      list.sort((a, b) => a.start - b.start);
      let out = '', pos = 0;
      for (const m of list) {
        if (m.start > pos) out += esc(txt.slice(pos, m.start));
        const cls = m.mi === findState.cur ? 'ow-find-cur' : 'ow-find-hl';
        out += `<mark class="${cls}" data-fmi="${m.mi}">${esc(txt.slice(m.start, m.end))}</mark>`;
        pos = m.end;
      }
      if (pos < txt.length) out += esc(txt.slice(pos));
      return out;
    };

    const isImgSelected = (ref) => {
      if (!selectedImgRef || !ref || selectedImgRef.kind !== ref.kind) return false;
      if (ref.kind === 'block') return selectedImgRef.bi === ref.bi;
      return selectedImgRef.ti === ref.ti && selectedImgRef.ri === ref.ri && selectedImgRef.ci === ref.ci && selectedImgRef.imi === ref.imi;
    };

    const createWordImgElement = (im, ref, maxW, psOverride = null) => {
      const box = document.createElement('div');
      const isSel = isImgSelected(ref);
      const ps = psOverride || model.pageSetup;
      const capW = maxW || Math.max(120, ps.w - ps.ml - ps.mr);
      const imMode = classifyWordImg(im, ps, capW);
      const isPageAbs = imMode === 'abs';
      const isFlowSlot = imMode === 'flow';
      const isParaAnchor = imMode === 'anchor';
      const isFloatWrap = imMode === 'float-l' || imMode === 'float-r';
      const wrapCls = (isPageAbs || isParaAnchor)
        ? (' floating' + (im.wrap === 'behind' ? ' behind' : ''))
        : (imMode === 'float-l' ? ' float-l' : (imMode === 'float-r' ? ' float-r' : ''));
      box.className = 'ow-img-box' + wrapCls + (isSel ? ' sel' : '');
      box.dataset.owImg = '1';
      box.dataset.imgMode = imMode;
      box.contentEditable = 'false';
      if (ref.kind === 'block') box.dataset.ii = ref.bi;
      else { box.dataset.ti = ref.ti; box.dataset.ri = ref.ri; box.dataset.ci = ref.ci; box.dataset.imi = ref.imi; }

      const dispW = (!isPageAbs || im.w > ps.w - 16) ? Math.min(im.w || 200, isPageAbs ? ps.w - 16 : capW) : (im.w || 200);
      const dispH = (im.w && dispW !== im.w) ? Math.max(16, Math.round((im.h || 150) * (dispW / im.w))) : (im.h || 150);
      box.dataset.dispH = String(dispH);
      const rot = im.angle != null ? im.angle : (im.rot || 0);
      const scaleFlip = (im.flipH || im.flipV) ? ` scale(${im.flipH ? -1 : 1},${im.flipV ? -1 : 1})` : '';
      const tx = (im.offsetX || 0), ty = (im.offsetY || 0);
      let posCss = '';
      if (isPageAbs) {
        let px = im.x || 0;
        const availPgW = Math.max(80, ps.w - ps.ml - ps.mr);
        if (im.ax === 'center') px = im.rh === 'page' ? Math.round((ps.w - dispW) / 2) : Math.round(ps.ml + (availPgW - dispW) / 2);
        else if (im.ax === 'right') px = im.rh === 'page' ? (ps.w - dispW - 6) : (ps.w - ps.mr - dispW);
        else if (im.rh !== 'page' && im.rh !== 'leftMargin') px = ps.ml + px;
        px = Math.max(4, Math.min(ps.w - dispW - 4, px));

        let py = im.top || 0;
        const availPgH = Math.max(120, ps.h - ps.mt - ps.mb);
        if (im.ay === 'center') py = im.rv === 'page' ? Math.round((ps.h - dispH) / 2) : Math.round(ps.mt + (availPgH - dispH) / 2);
        else if (im.ay === 'bottom') py = im.rv === 'page' ? (ps.h - dispH - 6) : (ps.h - ps.mb - dispH);
        else if (im.rv === 'margin') py = ps.mt + py;
        else if (im.rv === 'bottomMargin') py = ps.h - ps.mb + py;
        py = Math.max(4, Math.min(ps.h - dispH - 4, py));
        posCss = `left:${px}px;top:${py}px;`;
      } else if (isParaAnchor) {
        let px = im.x || 0;
        if (im.ax === 'center' || (!im.x && im.pAlign === 'center')) px = Math.round((capW - dispW) / 2);
        else if (im.ax === 'right' || (!im.x && im.pAlign === 'right')) px = Math.max(0, capW - dispW);
        else if (im.rh === 'page') px = px - ps.ml;
        else if (im.rh === 'leftMargin') px = px - ps.ml;
        px = Math.max(-ps.ml + 6, Math.min(capW + ps.mr - dispW - 6, px));
        const py = Math.max(-ps.mt, Math.min(ps.h - dispH, im.top || 0));
        posCss = `left:${px}px;top:${py}px;`;
      } else if (isFloatWrap) {
        posCss = '';
      } else {
        const isCtr = im.ax === 'center' || (isFlowSlot && !im.x && im.pAlign === 'center') || (!im.floating && im.pAlign === 'center');
        const isRgt = im.ax === 'right' || (!im.floating && im.pAlign === 'right');
        const alignCss = isCtr
          ? 'display:block;margin:4px auto;'
          : (isRgt
            ? 'display:block;margin:4px 0 4px auto;'
            : (isFlowSlot ? `display:block;margin:4px 0 4px ${Math.max(0, Math.min(capW - dispW, im.rh === 'page' ? (im.x - ps.ml) : (im.x || 0)))}px;` : ''));
        posCss = alignCss;
      }
      box.style.cssText = `${posCss}width:${dispW}px;height:${dispH}px;opacity:${im.opacity ?? 1};transform:translate3d(${tx}px,${ty}px,0) rotate(${rot}deg)${scaleFlip}`;

      const src = im.dataUrl || (model.mediaMap[im.rid] && model.mediaMap[im.rid].dataUrl) || '';
      if (src) {
        const clip = document.createElement('div');
        clip.className = 'ow-img-clip';
        const elem = document.createElement('img');
        elem.src = src;
        elem.decoding = 'async';
        if (im.crop && (im.crop.l || im.crop.t || im.crop.r || im.crop.b)) {
          const vw = Math.max(0.05, 1 - (im.crop.l || 0) - (im.crop.r || 0));
          const vh = Math.max(0.05, 1 - (im.crop.t || 0) - (im.crop.b || 0));
          elem.style.cssText = `width:${(100 / vw).toFixed(2)}%;height:${(100 / vh).toFixed(2)}%;margin-left:${(-((im.crop.l || 0) / vw) * 100).toFixed(2)}%;margin-top:${(-((im.crop.t || 0) / vh) * 100).toFixed(2)}%;object-fit:fill`;
        }
        clip.appendChild(elem);
        box.appendChild(clip);
      }

      if (isSel && window.EDITOR_OBJECTS) {
        const proxyObj = {
          kind: 'image',
          floating: !!im.floating,
          lockAspect: im.lockAspect !== false,
          get width() { return im.w; }, set width(v) { im.w = Math.max(20, Math.round(v)); },
          get height() { return im.h; }, set height(v) { im.h = Math.max(16, Math.round(v)); },
          get angle() { return im.angle != null ? im.angle : (im.rot || 0); },
          set angle(v) {
            const snaps = [0, 45, 90, 135, 180, 225, 270, 315, 360, -45, -90, -135, -180];
            let deg = v;
            for (const sp of snaps) if (Math.abs(((deg - sp + 540) % 360) - 180) <= 3) { deg = sp; break; }
            im.angle = im.rot = Math.round(((deg % 360) + 360) % 360);
          },
          get x() { return im.x || 0; }, set x(v) { im.x = Math.round(v); },
          get top() { return im.top || 0; }, set top(v) { im.top = Math.round(v); },
          get offsetX() { return im.offsetX || 0; }, set offsetX(v) { im.offsetX = Math.round(v); },
          get offsetY() { return im.offsetY || 0; }, set offsetY(v) { im.offsetY = Math.round(v); }
        };
        let pushed = false;
        window.EDITOR_OBJECTS.appendTransformHandles(box, proxyObj, {
          getScale: () => zoom || 1,
          onStartDrag: () => { if (!pushed) { pushHist(); pushed = true; im._imgDirty = true; } },
          onLiveUpdate: () => {
            im._imgDirty = true;
            box.style.width = proxyObj.width + 'px';
            box.style.height = proxyObj.height + 'px';
            if (im.floating) { box.style.left = proxyObj.x + 'px'; box.style.top = proxyObj.top + 'px'; }
            const sf = (im.flipH || im.flipV) ? ` scale(${im.flipH ? -1 : 1},${im.flipV ? -1 : 1})` : '';
            box.style.transform = `translate3d(${im.floating ? 0 : (im.offsetX || 0)}px,${im.floating ? 0 : (im.offsetY || 0)}px,0) rotate(${proxyObj.angle}deg)${sf}`;
          },
          onCommit: () => { dirty = true; im._imgDirty = true; }
        });
      }

      // Smooth rAF + translate3d pointer drag for moving pictures in Word Edit
      box.addEventListener('pointerdown', (e) => {
        if (e.target.closest('[data-hdl]')) return;
        if (!isImgSelected(ref)) return;
        e.preventDefault();
        e.stopPropagation();
        try { box.setPointerCapture(e.pointerId); } catch {}
        const sx = e.clientX, sy = e.clientY;
        const sc = zoom || 1;
        const ox0 = im.floating ? (im.x || 0) : (im.offsetX || 0);
        const oy0 = im.floating ? (im.top || 0) : (im.offsetY || 0);
        const r0 = im.angle != null ? im.angle : (im.rot || 0);
        const sf = (im.flipH || im.flipV) ? ` scale(${im.flipH ? -1 : 1},${im.flipV ? -1 : 1})` : '';
        let moved = false, dx = 0, dy = 0, raf = 0;
        const paintMove = () => {
          raf = 0;
          if (im.floating) {
            box.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0) rotate(${r0}deg)${sf}`;
          } else {
            box.style.transform = `translate3d(${(ox0 + dx).toFixed(1)}px,${(oy0 + dy).toFixed(1)}px,0) rotate(${r0}deg)${sf}`;
          }
        };
        const onMv = (ev) => {
          dx = (ev.clientX - sx) / sc;
          dy = (ev.clientY - sy) / sc;
          if (!moved && Math.hypot(dx, dy) > 3) moved = true;
          if (moved && !raf) raf = requestAnimationFrame(paintMove);
        };
        const onUp = () => {
          if (raf) { cancelAnimationFrame(raf); raf = 0; }
          try { box.releasePointerCapture(e.pointerId); } catch {}
          window.removeEventListener('pointermove', onMv);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (moved) {
            pushHist();
            im._imgDirty = true;
            if (im.floating) {
              im.x = Math.max(0, Math.min(model.pageSetup.w - im.w, Math.round(ox0 + dx)));
              im.top = Math.max(0, Math.min(model.pageSetup.h - im.h, Math.round(oy0 + dy)));
              box.style.left = im.x + 'px';
              box.style.top = im.top + 'px';
              box.style.transform = `translate3d(0px,0px,0) rotate(${r0}deg)${sf}`;
            } else {
              im.offsetX = Math.round(ox0 + dx);
              im.offsetY = Math.round(oy0 + dy);
              box.style.transform = `translate3d(${im.offsetX}px,${im.offsetY}px,0) rotate(${r0}deg)${sf}`;
            }
          }
        };
        window.addEventListener('pointermove', onMv);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
      return box;
    };

    function dehydrateWordPage(pgEl, pi) {
      if (!pgEl || !pgEl._hydrated) return;
      pgEl._hydrated = false;
      pgEl.innerHTML = `<div style="position:absolute;inset:0;display:grid;place-items:center;color:#94a3b8;font-size:12px">Page ${pi + 1}</div>`;
    }

    function hydrateWordPage(pgEl, pi) {
      const pageObj = lastPages[pi];
      if (!pgEl || !pageObj) return;
      pgEl._hydrated = true;
      pgEl.innerHTML = '';
      const ps = pageObj.sect || model.pageSetup;
      if (!readingMode) {
        pgEl.innerHTML = `
          <div class="ow-crop tl" style="left:${ps.ml - 12}px;top:${ps.mt - 12}px"></div>
          <div class="ow-crop tr" style="right:${ps.mr - 12}px;top:${ps.mt - 12}px"></div>
          <div class="ow-crop bl" style="left:${ps.ml - 12}px;bottom:${ps.mb - 12}px"></div>
          <div class="ow-crop br" style="right:${ps.mr - 12}px;bottom:${ps.mb - 12}px"></div>`;
      }
      if (ps.pgBd) {
        const bdEl = document.createElement('div');
        bdEl.className = 'ow-pgbd';
        const gS = (sd) => ps.pgBd[sd] ? `${ps.pgBd[sd].w}px solid ${ps.pgBd[sd].c}` : '0 solid transparent';
        const pad = 24;
        const bx1 = ps.pgBd.left ? (ps.pgBd.left.offPage ? Math.min(pad, ps.pgBd.left.sp) : Math.max(6, ps.ml - ps.pgBd.left.sp)) : ps.ml;
        const bx2 = ps.pgBd.right ? (ps.pgBd.right.offPage ? Math.min(pad, ps.pgBd.right.sp) : Math.max(6, ps.mr - ps.pgBd.right.sp)) : ps.mr;
        const by1 = ps.pgBd.top ? (ps.pgBd.top.offPage ? Math.min(pad, ps.pgBd.top.sp) : Math.max(6, ps.mt - ps.pgBd.top.sp)) : ps.mt;
        const by2 = ps.pgBd.bottom ? (ps.pgBd.bottom.offPage ? Math.min(pad, ps.pgBd.bottom.sp) : Math.max(6, ps.mb - ps.pgBd.bottom.sp)) : ps.mb;
        bdEl.style.cssText = `left:${bx1}px;right:${bx2}px;top:${by1}px;bottom:${by2}px;border-top:${gS('top')};border-right:${gS('right')};border-bottom:${gS('bottom')};border-left:${gS('left')}`;
        pgEl.appendChild(bdEl);
      }
      // Headers & Footers & Watermark
      const hfObj = ps.hf || {};
      const isEven = ((pi + 1) % 2 === 0);
      for (const kind of ['h', 'f']) {
        let rid = (pi === 0 && ps.titlePg) ? hfObj[kind + ':first'] : null;
        if (!rid && isEven && model.evenOddHeaders) rid = hfObj[kind + ':even'];
        if (!rid && !(pi === 0 && ps.titlePg)) rid = hfObj[kind + ':default'];
        const part = rid && model.hfParts && model.hfParts[rid];
        if (!part) continue;
        if (part.wmText && !model.watermark) {
          const wm = document.createElement('div');
          wm.className = 'ow-wm';
          wm.innerHTML = `<span>${esc(part.wmText)}</span>`;
          pgEl.appendChild(wm);
        }
        if (part.paras && part.paras.length) {
          const hfEl = document.createElement('div');
          hfEl.className = 'ow-hf';
          hfEl.style.cssText = kind === 'h'
            ? `top:${Math.max(6, ps.hd || 24)}px;left:${ps.ml}px;right:${ps.mr}px;`
            : `bottom:${Math.max(6, ps.fd || 24)}px;left:${ps.ml}px;right:${ps.mr}px;`;
          hfEl.innerHTML = part.paras.map((hp) => {
            const txt = hp.text.replace(/\{PAGE\}/g, String(pi + 1)).replace(/\{NUMPAGES\}/g, String(pageCount));
            return `<div style="text-align:${hp.align || 'left'}">${esc(txt)}</div>`;
          }).join('');
          pgEl.appendChild(hfEl);
        }
        if (part.images && part.images.length) {
          for (const him of part.images) {
            if (!him.dataUrl) continue;
            const himEl = document.createElement('img');
            himEl.src = him.dataUrl;
            himEl.decoding = 'async';
            const hw = Math.min(him.w || 120, ps.w - 12);
            const hh = him.w && hw !== him.w ? Math.round((him.h || 100) * (hw / him.w)) : (him.h || 100);
            let hx = him.x || 0, hy = him.top || 0;
            const avW = Math.max(80, ps.w - ps.ml - ps.mr);
            if (him.ax === 'center') hx = him.rh === 'page' ? Math.round((ps.w - hw) / 2) : Math.round(ps.ml + (avW - hw) / 2);
            else if (him.ax === 'right') hx = him.rh === 'page' ? (ps.w - hw - 6) : (ps.w - ps.mr - hw);
            else if (him.rh !== 'page' && him.rh !== 'leftMargin') hx = ps.ml + hx;
            if (him.ay === 'center') hy = Math.round((ps.h - hh) / 2);
            else if (him.ay === 'bottom') hy = kind === 'f' ? Math.max(6, ps.h - hh - (ps.fd || 24)) : (ps.h - hh - 8);
            else if (kind === 'h') hy = (him.rv === 'page' ? 0 : Math.max(6, ps.hd || 24)) + hy;
            else hy = Math.max(6, ps.h - ps.mb + hy);
            himEl.style.cssText = `position:absolute;left:${Math.max(4, Math.min(ps.w - hw - 4, hx))}px;top:${Math.max(4, Math.min(ps.h - hh - 4, hy))}px;width:${hw}px;height:${hh}px;opacity:${him.opacity ?? 1};pointer-events:none;z-index:${him.behindDoc ? 0 : 2};object-fit:contain;${him.rot ? `transform:rotate(${him.rot}deg);` : ''}`;
            pgEl.appendChild(himEl);
          }
        }
      }
      if (model.watermark) {
        const wm = document.createElement('div');
        wm.className = 'ow-wm';
        wm.innerHTML = `<span>${esc(model.watermark)}</span>`;
        pgEl.appendChild(wm);
      }

      const items = pageObj.items || [];
      let prevAfter = 0, prevPStyle = '', prevCtx = false, lastParaDom = null;
      const runCss = (r) => {
        const rSz = Math.round((r.fontSize || 11) * 1.333);
        const deco = [r.underline ? 'underline' : '', r.strike ? 'line-through' : ''].filter(Boolean).join(' ');
        return `font-family:${wordFontCss(r.fontName)};font-size:${rSz}px;font-weight:${r.bold ? 700 : 400};font-style:${r.italic ? 'italic' : 'normal'};color:${r.color || '#111'};${r.highlight ? `background:${r.highlight};` : ''}${deco ? `text-decoration:${deco};` : ''}${r.vertAlign === 'superscript' ? 'vertical-align:super;font-size:0.72em;' : (r.vertAlign === 'subscript' ? 'vertical-align:sub;font-size:0.72em;' : '')}`;
      };
      const fltRowWraps = new Map();
      let activeColsWrap = null, activeColEl = null, curColSlot = 0;
      const hostFor = (item) => {
        if ((ps.cols || 1) > 1 && item.b.kind !== 'table') {
          if (!activeColsWrap) {
            activeColsWrap = document.createElement('div');
            activeColsWrap.className = 'ow-cols';
            activeColsWrap.style.gridTemplateColumns = `repeat(${ps.cols},minmax(0,1fr))`;
            curColSlot = 0;
            activeColEl = document.createElement('div');
            activeColEl.className = 'ow-col';
            activeColsWrap.appendChild(activeColEl);
            pgEl.appendChild(activeColsWrap);
          }
          return activeColEl;
        }
        activeColsWrap = null; activeColEl = null;
        return pgEl;
      };
      for (const item of items) {
        const { b, idx } = item;
        if (b.kind === 'colbreak') {
          if (activeColsWrap && curColSlot + 1 < (ps.cols || 1)) {
            curColSlot++;
            activeColEl = document.createElement('div');
            activeColEl.className = 'ow-col';
            activeColsWrap.appendChild(activeColEl);
          }
          prevAfter = 0;
          continue;
        }
        const targetHost = hostFor(item);
        if (b.kind === 'para') {
          const p = document.createElement('div');
          p.className = 'ow-p';
          p.contentEditable = 'true';
          p.dataset.bi = idx;
          const r0 = b.runs[0] || {};
          const szPx = Math.round((r0.fontSize || 11) * 1.333);
          const ctxHit = !!(b.contextualSpacing && prevCtx && b.pStyle === prevPStyle);
          if (ctxHit && lastParaDom) lastParaDom.style.marginBottom = '0px';
          const mt = ctxHit ? 0 : Math.max(0, (b.spaceBefore || 0) - prevAfter);
          const ti = (b.firstLine || 0) - (b.hanging || 0);
          const lhCss = ((b.lineRule === 'exact' || b.lineRule === 'atLeast') && b.linePx) ? `${b.linePx}px` : String(b.lineSpacing || 1.15);
          p.style.cssText = `text-align:${b.align || 'left'};line-height:${lhCss};margin-top:${mt}px;margin-bottom:${b.spaceAfter || 0}px;padding-left:${b.indentLeft || 0}px;text-indent:${ti}px;font-family:${wordFontCss(r0.fontName)};font-size:${szPx}px;font-weight:${r0.bold ? 700 : 400};font-style:${r0.italic ? 'italic' : 'normal'};color:${r0.color || '#111'};${r0.highlight ? `background:${r0.highlight};` : ''}`;
          prevAfter = b.spaceAfter || 0;
          prevPStyle = b.pStyle || '';
          prevCtx = !!b.contextualSpacing;
          lastParaDom = p;
          const prefix = b.list === 'bullet' ? '• ' : b.list === 'number' ? `${idx + 1}. ` : '';
          const plain = b.runs.map((r) => r.text).join('');
          if (findState.active && findState.matches.length) p.innerHTML = esc(prefix) + buildHlHtml(plain, idx, '');
          else if (b.runs.length > 1) {
            p.innerHTML = (prefix ? `<span class="ow-run-pfx">${esc(prefix)}</span>` : '') + b.runs.map((r, ri) => `<span class="ow-run" data-ri="${ri}" style="${runCss(r)}">${esc(r.text || '')}</span>`).join('');
          } else {
            p.textContent = prefix + plain;
          }
          if (b.runs.length <= 1 && (r0.underline || r0.strike)) p.style.textDecoration = [r0.underline ? 'underline' : '', r0.strike ? 'line-through' : ''].filter(Boolean).join(' ');
          targetHost.appendChild(p);
        } else if (b.kind === 'textbox') {
          prevAfter = 0; prevPStyle = ''; prevCtx = false; lastParaDom = null;
          const tb = document.createElement('div');
          tb.className = 'ow-textbox' + (selectedTbIdx === idx ? ' sel' : '');
          tb.dataset.tbi = idx;
          const szPx = Math.round((b.fontSize || 11) * 1.333);
          const txtEl = document.createElement('div');
          txtEl.className = 'ow-textbox-txt';
          txtEl.contentEditable = 'true';
          txtEl.dataset.tbi = idx;
          txtEl.style.cssText = `font-family:${wordFontCss(b.fontName)};font-size:${szPx}px;font-weight:${b.bold ? 700 : 400};font-style:${b.italic ? 'italic' : 'normal'};color:${b.color || '#111111'};${b.underline ? 'text-decoration:underline;' : ''}`;
          if (findState.active && findState.matches.length && b.userEdited) txtEl.innerHTML = buildHlHtml(b.text || '', idx, 'tb');
          else txtEl.textContent = b.text || '';
          tb.appendChild(txtEl);
          ['tl', 'tr', 'bl', 'br'].forEach((pos) => { const hd = document.createElement('span'); hd.className = 'ow-textbox-hd ' + pos; tb.appendChild(hd); });
          targetHost.appendChild(tb);
        } else if (b.kind === 'image') {
          prevAfter = 0; prevPStyle = ''; prevCtx = false; lastParaDom = null;
          const capW = ps.w - ps.ml - ps.mr;
          const box = createWordImgElement(b, { kind: 'block', bi: idx }, capW, ps);
          if (box.dataset.imgMode === 'flow') {
            const slot = document.createElement('div');
            slot.className = 'ow-img-flow';
            slot.style.cssText = `min-height:${(+(box.dataset.dispH || 100)) + (b.distB || 4)}px;margin-top:${Math.max(0, Math.min(80, b.top || 0))}px`;
            slot.appendChild(box);
            targetHost.appendChild(slot);
          } else if (box.dataset.imgMode === 'float-l' || box.dataset.imgMode === 'float-r') {
            targetHost.appendChild(box);
          } else if (box.dataset.imgMode === 'anchor') {
            const anc = document.createElement('div');
            anc.className = 'ow-img-anchor';
            anc.appendChild(box);
            targetHost.appendChild(anc);
          } else {
            pgEl.appendChild(box);
          }
        } else if (b.kind === 'table') {
          prevAfter = 0; prevPStyle = ''; prevCtx = false; lastParaDom = null;
          const renderTblDom = (tbObj, tblIdx, rStart0, rEnd0, isNested = false, ntIdx = 0, pRi = 0, pCi = 0) => {
            const tbl = document.createElement('table');
            tbl.className = 'ow-tbl' + (isNested ? ' ow-tbl-nested' : '');
            tbl.dataset.ti = tblIdx;
            const nc = Math.max(1, tbObj.colWidths?.length || 0, ...(tbObj.rows || [[]]).map((r) => r.length));
            const colsW = Array.from({ length: nc }, (_, ci) => (tbObj.colWidths && tbObj.colWidths[ci]) || Math.floor((ps.w - ps.ml - ps.mr) / nc));
            const totW = colsW.reduce((s, w) => s + w, 0);
            tbl.style.width = totW + 'px';
            if (!isNested && tbObj.tblJc === 'center') tbl.style.margin = '4px auto';
            else if (tbObj.tblInd && !isNested) {
              const safeInd = Math.max(12 - ps.ml, tbObj.tblInd);
              tbl.style.marginLeft = safeInd + 'px';
            }
            const cg = document.createElement('colgroup');
            colsW.forEach((w) => { const colEl = document.createElement('col'); colEl.style.width = w + 'px'; cg.appendChild(colEl); });
            tbl.appendChild(cg);

            const bm = tbObj.borderMode || 'all';
            const bCol = tbObj.borderColor || '#64748b';
            const renderRowIndices = [];
            if (rStart0 > 0 && tbObj.repeatHeader && tbObj.rows[0]) renderRowIndices.push({ ri: 0, isRepHdr: true });
            for (let ri = rStart0; ri <= rEnd0; ri++) renderRowIndices.push({ ri, isRepHdr: false });

            const selMinR = !isNested && tblSel && tblSel.ti === tblIdx ? Math.min(tblSel.r1, tblSel.r2) : -1;
            const selMaxR = !isNested && tblSel && tblSel.ti === tblIdx ? Math.max(tblSel.r1, tblSel.r2) : -1;
            const selMinC = !isNested && tblSel && tblSel.ti === tblIdx ? Math.min(tblSel.c1, tblSel.c2) : -1;
            const selMaxC = !isNested && tblSel && tblSel.ti === tblIdx ? Math.max(tblSel.c1, tblSel.c2) : -1;
            const isMultiSel = selMinR !== selMaxR || selMinC !== selMaxC;
            const resizerPlaced = new Set();

            renderRowIndices.forEach(({ ri, isRepHdr }, visIdx) => {
              const row = tbObj.rows[ri];
              if (!row) return;
              const tr = document.createElement('tr');
              if (isRepHdr) tr.className = 'ow-tbl-rephdr';
              const isLastVisRow = visIdx === renderRowIndices.length - 1;
              row.forEach((rawCell, ci) => {
                const c = typeof rawCell === 'string' ? mkTblCell({ text: rawCell }) : (rawCell || mkTblCell());
                if (c.hMerged) return;
                if (c.vMergeCont && !(visIdx === 0 && !isRepHdr)) return;
                const td = document.createElement('td');
                if (!isNested) { td.dataset.ti = tblIdx; td.dataset.ri = ri; td.dataset.ci = ci; }
                if ((c.colspan || 1) > 1) td.colSpan = c.colspan;
                if (!c.vMergeCont && (c.rowspan || 1) > 1) td.rowSpan = Math.min(c.rowspan, (rEnd0 - ri) + 1);
                const cellTxt = tblCellText(c);
                const endCi = ci + (c.colspan || 1) - 1;
                const defSide = (on) => (on ? `1px solid ${bCol}` : '0 solid transparent');
                const bTop = c.borders?.top === 'none' ? '0 solid transparent' : (c.borders?.top === 'single' ? `1px solid ${bCol}` : defSide(bm === 'all' || (bm === 'outer' && visIdx === 0)));
                const bBot = c.borders?.bottom === 'none' ? '0 solid transparent' : (c.borders?.bottom === 'single' ? `1px solid ${bCol}` : defSide(bm === 'all' || (bm === 'outer' && isLastVisRow)));
                const bLeft = c.borders?.left === 'none' ? '0 solid transparent' : (c.borders?.left === 'single' ? `1px solid ${bCol}` : defSide(bm === 'all' || (bm === 'outer' && ci === 0)));
                const bRight = c.borders?.right === 'none' ? '0 solid transparent' : (c.borders?.right === 'single' ? `1px solid ${bCol}` : defSide(bm === 'all' || (bm === 'outer' && endCi >= nc - 1)));
                const szPx = Math.round((c.fontSize || 11) * 1.333);
                td.style.cssText = `border-top:${bTop};border-bottom:${bBot};border-left:${bLeft};border-right:${bRight};text-align:${c.hAlign || 'left'};vertical-align:${c.vAlign || 'top'};font-family:${wordFontCss(c.fontName || 'Calibri')};font-size:${szPx}px;font-weight:${c.bold ? 700 : 400};font-style:${c.italic ? 'italic' : 'normal'};color:${c.color || '#111111'};${c.fill ? `background-color:${c.fill};` : ''}`;
                if (!isNested && !isRepHdr && tblSel && tblSel.ti === tblIdx && ri >= selMinR && ri <= selMaxR && ci >= selMinC && ci <= selMaxC) {
                  if (isMultiSel) td.classList.add('ow-tbl-sel');
                  if (ri === tblSel.r1 && ci === tblSel.c1) td.classList.add('ow-tbl-cur');
                }

                const cellWAvail = Math.max(24, (colsW[ci] || 80) - 10);
                if (Array.isArray(c.images) && c.images.length) {
                  c.images.forEach((im, imi) => {
                    td.appendChild(createWordImgElement(im, { kind: 'cell', ti: tblIdx, ri: isNested ? pRi : ri, ci: isNested ? pCi : ci, imi, nested: isNested }, cellWAvail));
                  });
                }

                if (Array.isArray(c.nestedTables) && c.nestedTables.length) {
                  c.nestedTables.forEach((nt, nti) => {
                    td.appendChild(renderTblDom(nt, tblIdx, 0, (nt.rows || []).length - 1, true, nti, ri, ci));
                  });
                }

                if (cellTxt || (!isNested && !(c.nestedTables && c.nestedTables.length))) {
                  const txtDiv = document.createElement('div');
                  txtDiv.className = 'ow-tc-txt';
                  txtDiv.contentEditable = (isRepHdr || isNested) ? 'false' : 'true';
                  if (!isNested) { txtDiv.dataset.ti = tblIdx; txtDiv.dataset.ri = ri; txtDiv.dataset.ci = ci; }
                  if (!isNested && findState.active && findState.matches.length) txtDiv.innerHTML = buildHlHtml(cellTxt, tblIdx, `${ri},${ci}`);
                  else txtDiv.textContent = cellTxt;
                  td.appendChild(txtDiv);
                }

                if (!isNested && !isRepHdr && (c.colspan || 1) === 1 && ci < nc - 1 && !resizerPlaced.has(ci)) {
                  resizerPlaced.add(ci);
                  const rz = document.createElement('span');
                  rz.className = 'ow-col-resizer';
                  rz.contentEditable = 'false';
                  rz.dataset.ti = tblIdx;
                  rz.dataset.col = ci;
                  td.appendChild(rz);
                }
                tr.appendChild(td);
              });
              tbl.appendChild(tr);
            });
            return tbl;
          };
          const tblNode = renderTblDom(b, idx, item.rowStart ?? 0, item.rowEnd ?? ((b.rows || []).length - 1), false);
          if (item.fltRowId) {
            let rowWrap = fltRowWraps.get(item.fltRowId);
            if (!rowWrap) {
              rowWrap = document.createElement('div');
              rowWrap.className = 'ow-tbl-row';
              rowWrap.dataset.fltH = '0';
              fltRowWraps.set(item.fltRowId, rowWrap);
              pgEl.appendChild(rowWrap);
            }
            tblNode.style.position = 'absolute';
            tblNode.style.margin = '0';
            tblNode.style.left = (item.fltX || 0) + 'px';
            tblNode.style.top = (item.fltY || 0) + 'px';
            const needH = Math.max(+(rowWrap.dataset.fltH || 0), (item.fltY || 0) + (item.fltH || 60) + 4);
            rowWrap.dataset.fltH = String(needH);
            rowWrap.style.minHeight = needH + 'px';
            rowWrap.appendChild(tblNode);
          } else {
            pgEl.appendChild(tblNode);
          }
        }
      }
    }

    const renderDoc = (keepFocusIdx = -1, focusTbIdx = -1) => {
      _cachedCharTotal = null;
      const pages = paginateBlocks();
      lastPages = pages;
      pageCount = pages.length;
      recomputePageTops();
      const ps0 = model.pageSetup;
      stack.style.width = ps0.w + 'px';

      const frag = document.createDocumentFragment();
      pages.forEach((pageObj, pi) => {
        const ps = pageObj.sect || ps0;
        const pg = document.createElement('div');
        pg.className = 'ow-paper';
        pg.dataset.pg = pi;
        const hasActive = (pageObj.items || []).some((it) => it.idx === keepFocusIdx || it.idx === focusTbIdx || (selectedImgRef && ((selectedImgRef.kind === 'block' && selectedImgRef.bi === it.idx) || (selectedImgRef.kind === 'cell' && selectedImgRef.ti === it.idx))));
        if (hasActive) pg.dataset.hasAct = '1';
        pg.style.cssText = `width:${ps.w}px;height:${ps.h}px;padding:${ps.mt}px ${ps.mr}px ${ps.mb}px ${ps.ml}px`;
        if (Math.abs(pi - curPageIdx) <= 2 || hasActive || pages.length <= 5) {
          hydrateWordPage(pg, pi);
        } else {
          dehydrateWordPage(pg, pi);
        }
        frag.appendChild(pg);
      });
      stack.replaceChildren(frag);
      if (pz) pz.refreshLayout();
      syncPageIndicator(false, true);
      syncPill();
      if (focusTbIdx >= 0) {
        const el = stack.querySelector(`.ow-textbox-txt[data-tbi="${focusTbIdx}"]`);
        if (el) {
          el.focus();
          const b = model.blocks[focusTbIdx];
          if (b && b.isPlaceholder) {
            try {
              const r = document.createRange();
              r.selectNodeContents(el);
              const sel = window.getSelection();
              sel.removeAllRanges();
              sel.addRange(r);
            } catch (_) { }
          }
        }
      } else if (keepFocusIdx >= 0) {
        const el = stack.querySelector(`[data-bi="${keepFocusIdx}"]`);
        if (el) el.focus();
      }
    };

    const applyWordZoomFrame = (s, tx, ty, pinching) => {
      const vw = Math.max(200, (vp.clientWidth || window.innerWidth || 360) - 14);
      const cw = Math.max(1, model.pageSetup.w);
      const sw = Math.ceil(cw * s);
      if (sizer) {
        sizer.style.width = (!pinching && sw <= vw + 2) ? '100%' : (Math.max(vw, sw) + 'px');
        sizer.style.height = 'auto';
      }
      if (pinching) {
        const rel = s / Math.max(0.1, committedZoom);
        vp.scrollLeft = 0;
        vp.scrollTop = 0;
        stack.style.transformOrigin = '0 0';
        stack.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${rel.toFixed(4)})`;
      } else {
        committedZoom = s;
        zoom = s;
        stack.style.transform = '';
        stack.style.zoom = s.toFixed(4);
        vp.scrollLeft = sw > vw ? Math.max(0, Math.min(sw - vw, -tx)) : 0;
        vp.scrollTop = Math.max(0, -ty);
        if (kbdOpen) updateCaretDrop();
      }
    };

    pz = SH().createPinchZoom(vp, stack, {
      sizerEl: sizer,
      minScale: 0.25,
      maxScale: 4.0,
      fitScale,
      initialScale: zoom,
      getContentWidth: () => model.pageSetup.w,
      getContentHeight: () => Math.max(model.pageSetup.h, stack.scrollHeight || model.pageSetup.h),
      onZoomFrame: applyWordZoomFrame,
      onToast: (pct) => shell.showZoomToast(pct),
      onZoomCommit: (s) => { zoom = s; _wordModelSig = ''; syncPageIndicator(false, true); updateCaretDrop(); }
    });
    applyWordZoomFrame(zoom, 0, 0, false);

    const applyParaPatch = (fn) => {
      const p = curPara();
      if (!p) return;
      pushHist();
      fn(p);
      p._estH = 0;
      renderDoc(activeIdx);
    };

    const insertNewImageFromBytes = (bytes, mime) => {
      pushHist();
      const dataUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
      model.mineGallery.push({ bytes, mime, dataUrl });
      model.blocks.splice(activeIdx + 1, 0, { id: 'im_' + Date.now(), kind: 'image', _newBytes: bytes, mime, dataUrl, w: 240, h: 160, rot: 0, wrap: 'inline' });
      renderDoc();
    };

    const openImageSheet = () => {
      let curImgTab = 'Mine';
      const renderTabContent = () => {
        if (curImgTab === 'Mine') {
          const allImgs = [...Object.values(model.mediaMap), ...model.mineGallery];
          return allImgs.length
            ? `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">${allImgs.map((m, i) => `<button data-pick="${i}" style="padding:0;border:1px solid #3c3f49;border-radius:10px;overflow:hidden;height:82px;background:#fff"><img src="${m.dataUrl}" style="width:100%;height:100%;object-fit:cover"></button>`).join('')}</div>`
            : '<p style="color:#9ca3af;text-align:center;font-size:13px;padding:18px 0">No recent images yet. Use Photos or Take a photo above.</p>';
        }
        if (curImgTab === 'Fonts') {
          return ['Calibri', 'Arial', 'Times New Roman', 'Georgia', 'Courier New'].map((f) =>
            `<div class="oe-card"><button class="oe-row" data-fnt="${f}"><span class="oe-rlbl" style="font-family:${f}">${f}</span><span class="oe-rval">Apply ›</span></button></div>`).join('');
        }
        return `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">${BUNDLED_ICONS.map((ic, i) => `<button data-bicon="${i}" style="padding:8px;border:1px solid #3c3f49;border-radius:10px;background:#fff;display:flex;flex-direction:column;align-items:center;gap:4px">${ic.svg}<span style="font-size:10px;color:#111;font-weight:700">${ic.name}</span></button>`).join('')}</div>`;
      };

      shell.openSheet({
        title: 'Add Image',
        tall: true,
        bodyHtml: `
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
            <button class="oe-qbtn" id="ow-cam" style="height:68px"><span>Take a photo</span></button>
            <button class="oe-qbtn" id="ow-gal" style="height:68px"><span>Photos</span></button>
          </div>
          <div id="ow-im-body">${renderTabContent()}</div>
          <div class="oe-tabs" style="margin-top:12px;border-top:1px solid #2b2d33;border-bottom:0">
            ${['Mine', 'Fonts', 'Image', 'Icons'].map((t) => `<button class="oe-tab ${t === curImgTab ? 'on' : ''}" data-imt="${t}">${t}</button>`).join('')}
          </div>`,
        onMount: (bd) => {
          bd.addEventListener('click', (e) => {
            const tab = e.target.closest('[data-imt]')?.dataset.imt;
            if (tab) { curImgTab = tab; bd.querySelectorAll('[data-imt]').forEach((b) => b.classList.toggle('on', b.dataset.imt === tab)); bd.querySelector('#ow-im-body').innerHTML = renderTabContent(); return; }
            const fnt = e.target.closest('[data-fnt]')?.dataset.fnt;
            if (fnt) { shell.closeSheet(); applyParaPatch((p) => p.runs.forEach((r) => r.fontName = fnt)); return; }
            const bi = e.target.closest('[data-bicon]');
            if (bi) {
              const svgStr = BUNDLED_ICONS[+bi.dataset.bicon].svg;
              const img = new Image();
              img.onload = () => {
                const c = document.createElement('canvas'); c.width = 240; c.height = 180;
                c.getContext('2d').drawImage(img, 0, 0, 240, 180);
                c.toBlob(async (bl) => {
                  if (bl) insertNewImageFromBytes(new Uint8Array(await bl.arrayBuffer()), 'image/png');
                  shell.closeSheet();
                }, 'image/png');
              };
              img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(svgStr);
            }
          });
          const pickPhoto = (capture) => {
            const runPick = () => {
              const inp = document.createElement('input');
              inp.type = 'file'; inp.accept = 'image/*';
              if (capture) inp.capture = 'environment';
              inp.onchange = async () => {
                const f = inp.files && inp.files[0];
                if (!f) return;
                insertNewImageFromBytes(new Uint8Array(await f.arrayBuffer()), f.type || 'image/jpeg');
                shell.closeSheet();
              };
              inp.click();
            };
            if (!localStorage.getItem('pk_file_perm_ok')) {
              shell.showConfirmDialog({
                title: 'Storage Access',
                message: 'Allow access to open, edit and save files and photos.',
                buttons: [{ id: 'deny', label: 'Deny' }, { id: 'allow', label: 'Allow', cls: 'pri' }],
                accent: shell.accent
              }).then((ans) => {
                if (ans === 'allow') { localStorage.setItem('pk_file_perm_ok', '1'); runPick(); }
              });
            } else runPick();
          };
          bd.querySelector('#ow-cam').onclick = () => pickPhoto(true);
          bd.querySelector('#ow-gal').onclick = () => pickPhoto(false);
        }
      });
    };

    const openFontSelectSheet = (sheetOpts = {}) => {
      const r = curPara()?.runs[0] || {};
      const curFont = r.fontName || 'Calibri';
      const FONTS = ['Calibri', 'Arial', 'Times New Roman', 'Georgia', 'Courier New', 'Roboto', 'Liberation Sans', 'Liberation Serif', 'Liberation Mono'];
      shell.openSheet({
        title: 'Font Selection',
        push: !!sheetOpts.push,
        keepStack: !!sheetOpts.keepStack,
        reopen: (ex) => openFontSelectSheet(ex),
        bodyHtml: `<div class="oe-card">${FONTS.map((f) =>
          `<button class="oe-row" data-wfnt="${f}"><span class="oe-rlbl" style="font-family:'${f}',sans-serif">${f}</span><span class="oe-rval">${curFont === f ? '✓' : 'Apply ›'}</span></button>`
        ).join('')}</div>`,
        onMount: (bd) => bd.addEventListener('click', (e) => {
          const f = e.target.closest('[data-wfnt]')?.dataset.wfnt;
          if (!f) return;
          applyParaPatch((pg) => pg.runs.forEach((rn) => rn.fontName = f));
          if (shell.popSheet) shell.popSheet();
          else shell.closeSheet();
        })
      });
    };

    const openFontOptionsSheet = (sheetOpts = {}) => {
      const p = curPara(), r = p?.runs[0] || {};
      shell.openSheet({
        title: 'Font Options',
        push: !!sheetOpts.push,
        keepStack: !!sheetOpts.keepStack,
        reopen: (ex) => openFontOptionsSheet(ex),
        bodyHtml: `
          <div class="oe-card">
            <button class="oe-row" data-wfo="family"><span class="oe-rlbl">Font</span><span class="oe-rval">${esc(r.fontName || 'Calibri')} ›</span></button>
            <div class="oe-row"><span class="oe-rlbl">Font Size</span><div class="oe-step"><button data-wfo="sz-">-</button><b>${r.fontSize || 11}</b><button data-wfo="sz+">+</button></div></div>
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn ${r.bold ? 'on' : ''}" data-wfo="b"><b>B</b></button>
              <button class="oe-fmt-btn ${r.italic ? 'on' : ''}" data-wfo="i"><i>I</i></button>
              <button class="oe-fmt-btn ${r.underline ? 'on' : ''}" data-wfo="u"><u>U</u></button>
              <button class="oe-fmt-btn ${r.strike ? 'on' : ''}" data-wfo="s"><s>S</s></button>
            </div>
            <button class="oe-row" data-wfo="col"><span class="oe-rlbl">Font Color</span><span class="oe-rval">${esc(r.color || '#111')} ›</span></button>
            <button class="oe-row" data-wfo="hl"><span class="oe-rlbl">Highlight Color</span><span class="oe-rval">${esc(r.highlight || 'None')} ›</span></button>
          </div>`,
        onMount: (bd) => bd.addEventListener('click', (e) => {
          const k = e.target.closest('[data-wfo]')?.dataset.wfo;
          if (!k) return;
          if (k === 'family') { openFontSelectSheet({ push: true }); return; }
          if (k === 'col') { shell.openColorPicker({ title: 'Font Color', currentColor: r.color || '#111111', push: true, onSelect: (c) => applyParaPatch((pg) => pg.runs.forEach((rn) => rn.color = c)) }); return; }
          if (k === 'hl') { shell.openColorPicker({ title: 'Highlight', currentColor: r.highlight || '#ffff00', push: true, onSelect: (c) => applyParaPatch((pg) => pg.runs.forEach((rn) => rn.highlight = c)) }); return; }
          if (k === 'b') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.bold = !r.bold));
          else if (k === 'i') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.italic = !r.italic));
          else if (k === 'u') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.underline = !r.underline));
          else if (k === 's') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.strike = !r.strike));
          else if (k === 'sz+') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.fontSize = Math.min(72, (rn.fontSize || 11) + 1)));
          else if (k === 'sz-') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.fontSize = Math.max(7, (rn.fontSize || 11) - 1)));
          openFontOptionsSheet({ keepStack: true });
        })
      });
    };

    const openFormatSheet = (sheetOpts = {}) => {
      const p = curPara(), r = p?.runs[0] || {};
      shell.openSheet({
        title: 'Text Formatting',
        push: !!sheetOpts.push,
        keepStack: !!sheetOpts.keepStack,
        reopen: (ex) => openFormatSheet(ex),
        bodyHtml: `
          <div class="oe-card">
            <button class="oe-row" data-wf="fontopts"><span class="oe-rlbl">Font Options</span><span class="oe-rval">${esc(r.fontName || 'Calibri')} · ${r.fontSize || 11}pt ›</span></button>
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn ${r.bold ? 'on' : ''}" data-wf="b"><b>B</b></button>
              <button class="oe-fmt-btn ${r.italic ? 'on' : ''}" data-wf="i"><i>I</i></button>
              <button class="oe-fmt-btn ${r.underline ? 'on' : ''}" data-wf="u"><u>U</u></button>
              <button class="oe-fmt-btn ${r.strike ? 'on' : ''}" data-wf="s"><s>S</s></button>
              <button class="oe-fmt-btn ${r.vertAlign === 'superscript' ? 'on' : ''}" data-wf="sup">x²</button>
              <button class="oe-fmt-btn ${r.vertAlign === 'subscript' ? 'on' : ''}" data-wf="sub">x₂</button>
            </div>
            <div class="oe-row"><span class="oe-rlbl">Font Size</span><div class="oe-step"><button data-wf="sz-">-</button><b>${r.fontSize || 11}</b><button data-wf="sz+">+</button></div></div>
            <button class="oe-row" data-wf="col"><span class="oe-rlbl">Font Color</span><span class="oe-rval">${esc(r.color || '#111')} ›</span></button>
            <button class="oe-row" data-wf="hl"><span class="oe-rlbl">Highlight Color</span><span class="oe-rval">${esc(r.highlight || 'None')} ›</span></button>
            <button class="oe-row" data-wf="case"><span class="oe-rlbl">Change Case (UPPER / lower / Title)</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-wf="clear"><span class="oe-rlbl">Clear Formatting</span><span class="oe-rval">›</span></button>
          </div>`,
        onMount: (bd) => bd.addEventListener('click', (e) => {
          const k = e.target.closest('[data-wf]')?.dataset.wf;
          if (!k) return;
          if (k === 'fontopts') { openFontOptionsSheet({ push: true }); return; }
          if (k === 'b') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.bold = !r.bold));
          else if (k === 'i') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.italic = !r.italic));
          else if (k === 'u') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.underline = !r.underline));
          else if (k === 's') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.strike = !r.strike));
          else if (k === 'sup' || k === 'sub') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.vertAlign = rn.vertAlign === (k === 'sup' ? 'superscript' : 'subscript') ? '' : (k === 'sup' ? 'superscript' : 'subscript')));
          else if (k === 'sz+') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.fontSize = Math.min(72, (rn.fontSize || 11) + 1)));
          else if (k === 'sz-') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.fontSize = Math.max(7, (rn.fontSize || 11) - 1)));
          else if (k === 'col') { shell.openColorPicker({ title: 'Font Color', currentColor: r.color || '#111111', push: true, onSelect: (c) => applyParaPatch((pg) => pg.runs.forEach((rn) => rn.color = c)) }); return; }
          else if (k === 'hl') { shell.openColorPicker({ title: 'Highlight', currentColor: r.highlight || '#ffff00', push: true, onSelect: (c) => applyParaPatch((pg) => pg.runs.forEach((rn) => rn.highlight = c)) }); return; }
          else if (k === 'case') applyParaPatch((pg) => pg.runs.forEach((rn) => rn.text = rn.text === rn.text.toUpperCase() ? rn.text.toLowerCase() : rn.text.toUpperCase()));
          else if (k === 'clear') applyParaPatch((pg) => pg.runs.forEach((rn) => Object.assign(rn, { bold: false, italic: false, underline: false, strike: false, color: '#111111', highlight: '' })));
          openFormatSheet({ keepStack: true });
        })
      });
    };

    const openParagraphSheet = (sheetOpts = {}) => {
      const p = curPara() || {};
      shell.openSheet({
        title: 'Paragraph',
        push: !!sheetOpts.push,
        keepStack: !!sheetOpts.keepStack,
        reopen: (ex) => openParagraphSheet(ex),
        bodyHtml: `
          <div class="oe-card">
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn ${p.align === 'left' ? 'on' : ''}" data-wp="al-left">Left</button>
              <button class="oe-fmt-btn ${p.align === 'center' ? 'on' : ''}" data-wp="al-center">Center</button>
              <button class="oe-fmt-btn ${p.align === 'right' ? 'on' : ''}" data-wp="al-right">Right</button>
              <button class="oe-fmt-btn ${p.align === 'justify' ? 'on' : ''}" data-wp="al-justify">Justify</button>
            </div>
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn ${p.list === 'bullet' ? 'on' : ''}" data-wp="bullet">• Bullets</button>
              <button class="oe-fmt-btn ${p.list === 'number' ? 'on' : ''}" data-wp="number">1. Number</button>
              <button class="oe-fmt-btn" data-wp="ind-">Indent −</button>
              <button class="oe-fmt-btn" data-wp="ind+">Indent +</button>
            </div>
            <div class="oe-row"><span class="oe-rlbl">Line Spacing</span><div class="oe-step"><button data-wp="ls-">-</button><b>${(p.lineSpacing || 1.18).toFixed(2)}</b><button data-wp="ls+">+</button></div></div>
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn" data-wp="st-Normal">Normal</button>
              <button class="oe-fmt-btn" data-wp="st-Heading1">H1</button>
              <button class="oe-fmt-btn" data-wp="st-Heading2">H2</button>
              <button class="oe-fmt-btn" data-wp="st-Title">Title</button>
            </div>
          </div>`,
        onMount: (bd) => bd.addEventListener('click', (e) => {
          const k = e.target.closest('[data-wp]')?.dataset.wp;
          if (!k) return;
          if (k.startsWith('al-')) applyParaPatch((pg) => pg.align = k.slice(3));
          else if (k === 'bullet' || k === 'number') applyParaPatch((pg) => pg.list = pg.list === k ? '' : k);
          else if (k === 'ind+') applyParaPatch((pg) => pg.indentLeft = (pg.indentLeft || 0) + 18);
          else if (k === 'ind-') applyParaPatch((pg) => pg.indentLeft = Math.max(0, (pg.indentLeft || 0) - 18));
          else if (k === 'ls+') applyParaPatch((pg) => pg.lineSpacing = Math.min(2.5, +((pg.lineSpacing || 1.18) + 0.15).toFixed(2)));
          else if (k === 'ls-') applyParaPatch((pg) => pg.lineSpacing = Math.max(1.0, +((pg.lineSpacing || 1.18) - 0.15).toFixed(2)));
          else if (k.startsWith('st-')) {
            const stName = k.slice(3);
            const szMap = { Normal: 11, Heading1: 18, Heading2: 14, Title: 22 };
            applyParaPatch((pg) => {
              pg.pStyle = stName;
              pg.runs.forEach((rn) => { rn.fontSize = szMap[stName] || 11; rn.bold = stName !== 'Normal'; });
            });
          }
          openParagraphSheet({ keepStack: true });
        })
      });
    };

    const openInsertTableSheet = (sheetOpts = {}) => {
      let pickR = 3, pickC = 3;
      const gridCells = [];
      for (let r = 1; r <= 8; r++) {
        for (let c = 1; c <= 8; c++) {
          gridCells.push(`<button type="button" class="ow-tblgrid-cell" data-gr="${r}" data-gc="${c}"></button>`);
        }
      }
      shell.openSheet({
        title: 'Insert Table',
        push: !!sheetOpts.push,
        keepStack: !!sheetOpts.keepStack,
        reopen: (ex) => openInsertTableSheet(ex),
        bodyHtml: `
          <div style="text-align:center;font-size:13px;font-weight:700;color:#93c5fd;margin-bottom:4px" id="ow-tgrid-lbl">3 × 3 Table</div>
          <div class="ow-tblgrid" id="ow-tgrid">${gridCells.join('')}</div>
          <div style="display:flex;align-items:center;gap:8px;margin:10px 0">
            <label style="flex:1;font-size:12px;color:#9ca3af">Rows<input id="ow-tr-in" type="number" min="1" max="100" value="3" style="width:100%;margin-top:4px;height:36px;border-radius:8px;border:1px solid #3c3e48;background:#111216;color:#fff;padding:0 10px;font-size:14px;box-sizing:border-box"></label>
            <label style="flex:1;font-size:12px;color:#9ca3af">Columns<input id="ow-tc-in" type="number" min="1" max="12" value="3" style="width:100%;margin-top:4px;height:36px;border-radius:8px;border:1px solid #3c3e48;background:#111216;color:#fff;padding:0 10px;font-size:14px;box-sizing:border-box"></label>
          </div>
          <button id="ow-tgrid-go" style="width:100%;padding:12px;border-radius:10px;border:0;background:#2f6bff;color:#fff;font-weight:800;font-size:14px;cursor:pointer">Insert Table</button>`,
        onMount: (bd) => {
          const rInp = bd.querySelector('#ow-tr-in');
          const cInp = bd.querySelector('#ow-tc-in');
          const lbl = bd.querySelector('#ow-tgrid-lbl');
          const paintGrid = () => {
            lbl.textContent = `${pickR} × ${pickC} Table`;
            bd.querySelectorAll('.ow-tblgrid-cell').forEach((b) => {
              const r = +b.dataset.gr, c = +b.dataset.gc;
              b.classList.toggle('on', r <= pickR && c <= pickC);
            });
          };
          paintGrid();
          bd.querySelector('#ow-tgrid').addEventListener('click', (ev2) => {
            const cell = ev2.target.closest('.ow-tblgrid-cell');
            if (!cell) return;
            pickR = +cell.dataset.gr; pickC = +cell.dataset.gc;
            rInp.value = pickR; cInp.value = pickC;
            paintGrid();
          });
          rInp.addEventListener('input', () => { pickR = Math.max(1, Math.min(100, +rInp.value || 1)); paintGrid(); });
          cInp.addEventListener('input', () => { pickC = Math.max(1, Math.min(12, +cInp.value || 1)); paintGrid(); });
          bd.querySelector('#ow-tgrid-go').addEventListener('click', () => {
            const nr = Math.max(1, Math.min(100, +rInp.value || pickR));
            const nc = Math.max(1, Math.min(12, +cInp.value || pickC));
            shell.closeSheet();
            pushHist();
            const tblBlk = makeNewTableBlock(nr, nc, false);
            const insAt = Math.min(model.blocks.length, activeIdx + 1);
            model.blocks.splice(insAt, 0, tblBlk);
            tblSel = { ti: insAt, r1: 0, c1: 0, r2: 0, c2: 0 };
            renderDoc();
          });
        }
      });
    };

    const openInsertSheet = (sheetOpts = {}) => {
      shell.openSheet({
        title: 'Insert',
        push: !!sheetOpts.push,
        keepStack: !!sheetOpts.keepStack,
        reopen: (ex) => openInsertSheet(ex),
        bodyHtml: `
          <div class="oe-qrow">
            <button class="oe-qbtn" data-wi="tbl"><span>Table 3×3</span></button>
            <button class="oe-qbtn" data-wi="tbx"><span>Text Box</span></button>
            <button class="oe-qbtn" data-wi="img"><span>Image</span></button>
            <button class="oe-qbtn" data-wi="pb"><span>Page Break</span></button>
          </div>
          <div class="oe-card">
            <button class="oe-row" data-wi="tblcustom"><span class="oe-rlbl">Table (Grid Picker &amp; Size…)</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-wi="date"><span class="oe-rlbl">Date / Time</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-wi="tblrow"><span class="oe-rlbl">Add Row to Table</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-wi="hr"><span class="oe-rlbl">Divider / Bookmark</span><span class="oe-rval">›</span></button>
          </div>`,
        onMount: (bd) => bd.addEventListener('click', (e) => {
          const k = e.target.closest('[data-wi]')?.dataset.wi;
          if (!k) return;
          if (k === 'img') { shell.closeSheet(); openImageSheet(); return; }
          if (k === 'tblcustom') { openInsertTableSheet({ push: true }); return; }
          shell.closeSheet();
          if (k === 'tbx') { insertNewTextBox(); return; }
          pushHist();
          if (k === 'tbl') {
            const insAt = Math.min(model.blocks.length, activeIdx + 1);
            model.blocks.splice(insAt, 0, makeNewTableBlock(3, 3, true));
            tblSel = { ti: insAt, r1: 0, c1: 0, r2: 0, c2: 0 };
          }
          else if (k === 'pb') model.blocks.splice(activeIdx + 1, 0, { id: 'pb_' + Date.now(), kind: 'pagebreak' });
          else if (k === 'date') { const p = curPara(); if (p && p.runs[0]) p.runs[0].text += ' ' + new Date().toLocaleDateString(); }
          else if (k === 'hr') model.blocks.splice(activeIdx + 1, 0, { id: 'p_' + Date.now(), kind: 'para', pStyle: 'Normal', align: 'left', lineSpacing: 1.18, spaceAfter: 6, indentLeft: 0, list: '', runs: [{ text: '────────────────', fontName: 'Calibri', fontSize: 11, bold: false, italic: false, underline: false, strike: false, color: '#64748b', highlight: '', vertAlign: '' }] });
          else if (k === 'tblrow') {
            const tb = (tblSel && model.blocks[tblSel.ti]?.kind === 'table' ? model.blocks[tblSel.ti] : null) || model.blocks.find((b) => b.kind === 'table');
            if (tb) {
              const nc = tb.rows[0]?.length || 2;
              tb.rows.push(Array.from({ length: nc }, () => mkTblCell()));
            }
          }
          renderDoc();
        })
      });
    };

    const openToolsSheet = (initialTab = 'Home', sheetOpts = {}) => {
      let curTab = initialTab;
      const TABS = ['Home', 'Insert', 'Layout', 'Review', 'View'];
      const bodyHtmlOf = () => {
        if (curTab === 'Home') return `<div class="oe-card"><button class="oe-row" data-wt="fmt"><span class="oe-rlbl">Font &amp; Text Format</span><span class="oe-rval">›</span></button><button class="oe-row" data-wt="para"><span class="oe-rlbl">Paragraph &amp; Lists</span><span class="oe-rval">›</span></button></div>`;
        if (curTab === 'Insert') return `<div class="oe-card"><button class="oe-row" data-wt="instbl"><span class="oe-rlbl">Table</span><span class="oe-rval">8×8 Grid ›</span></button><button class="oe-row" data-wt="ins"><span class="oe-rlbl">Text Box, Page Break, Date, Image</span><span class="oe-rval">›</span></button></div>`;
        if (curTab === 'Layout') return `<div class="oe-card"><button class="oe-row" data-wt="orient"><span class="oe-rlbl">Orientation (${model.pageSetup.w > model.pageSetup.h ? 'Landscape' : 'Portrait'})</span><span class="oe-rval">Toggle ›</span></button><button class="oe-row" data-wt="margins"><span class="oe-rlbl">Narrow Margins</span><span class="oe-rval">›</span></button></div>`;
        if (curTab === 'Review') return `<div class="oe-card"><button class="oe-row" data-wt="wc"><span class="oe-rlbl">Word &amp; Character Count</span><span class="oe-rval">${fullCharCount()} chars</span></button></div>`;
        return `<div class="oe-card"><div class="oe-row"><span class="oe-rlbl">Reading Mode (Hide crop marks)</span><button class="oe-sw ${readingMode ? 'on' : ''}" data-wt="readmode"></button></div></div>`;
      };
      const draw = (bd) => {
        bd.querySelector('.oe-sh-body').innerHTML = `<div class="oe-tabs">${TABS.map((t) => `<button class="oe-tab ${t === curTab ? 'on' : ''}" data-wtt="${t}">${t}</button>`).join('')}</div><div style="padding:10px 4px">${bodyHtmlOf()}</div>`;
      };
      shell.openSheet({
        title: 'Tools', tall: true, bodyHtml: '',
        push: !!sheetOpts.push,
        keepStack: !!sheetOpts.keepStack,
        reopen: (ex) => openToolsSheet(curTab, ex),
        onMount: (bd) => {
          draw(bd);
          bd.addEventListener('click', (e) => {
            const tab = e.target.closest('[data-wtt]')?.dataset.wtt;
            if (tab) { curTab = tab; draw(bd); return; }
            const k = e.target.closest('[data-wt]')?.dataset.wt;
            if (!k) return;
            if (k === 'fmt') openFormatSheet({ push: true });
            else if (k === 'para') openParagraphSheet({ push: true });
            else if (k === 'instbl') openInsertTableSheet({ push: true });
            else if (k === 'ins') openInsertSheet({ push: true });
            else if (k === 'orient') { pushHist(); const s = model.pageSetup; [s.w, s.h] = [s.h, s.w]; s._customPageSetup = true; renderDoc(); draw(bd); }
            else if (k === 'margins') { pushHist(); model.pageSetup.ml = model.pageSetup.mr = 42; model.pageSetup._customPageSetup = true; renderDoc(); draw(bd); }
            else if (k === 'readmode') { readingMode = !readingMode; renderDoc(); draw(bd); }
          });
        }
      });
    };

    const doSaveBytes = async () => serializeDocxModel(model);
    let activeSave = null;
    const doSave = (asCopy) => {
      const p = (async () => {
        const outBytes = await doSaveBytes();
        viewerState.raw = outBytes;
        viewerState._lastEditSaved = true;
        renamed = false;
        savedRev = editRev;
        dirty = false;
        if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.clearSession(recId);
        const outName = asCopy ? viewerState.name.replace(/\.docx?$/i, '') + '-copy.docx' : viewerState.name;
        if (window.saveBlob) await window.saveBlob(outName, new Blob([outBytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
        if (window.HIST_MGR) await window.HIST_MGR.record({ name: outName, tool: 'Word Editor', bytes: outBytes, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }).catch(() => { });
        if (window.OFFICE_CFB && window.OFFICE_CFB.extractDocxInfo) {
          viewerState.docMeta = await window.OFFICE_CFB.extractDocxInfo(outBytes).catch(() => viewerState.docMeta);
          if (viewerState.docMeta && viewerState.docMeta.fullText) viewerState.text = viewerState.docMeta.fullText;
        }
        if (typeof window.docxPages === 'function') viewerState.pages = await window.docxPages(outBytes).catch(() => viewerState.pages);
        if (window.__activeOfficeEditTabId && window.TB && Array.isArray(TB.list)) {
          const t = TB.list.find((x) => String(x.id) === String(window.__activeOfficeEditTabId));
          if (t) {
            t.name = viewerState.name || t.name;
            t.size = outBytes.byteLength || t.size;
            if (typeof window.tbQuickHash === 'function') t.hash = window.tbQuickHash(outBytes);
            if (typeof window.tbPut === 'function') window.tbPut('b' + t.id, outBytes);
            if (typeof window.tbSaveNow === 'function') window.tbSaveNow();
          }
        }
        return outBytes;
      })();
      activeSave = p;
      p.finally(() => { if (activeSave === p) activeSave = null; });
      return p;
    };

    const insertNewTextBox = () => {
      pushHist();
      const idx = Math.min(model.blocks.length, activeIdx + 1);
      model.blocks.splice(idx, 0, {
        id: 'tbx_' + Date.now(),
        kind: 'textbox',
        text: 'Text box content',
        isPlaceholder: true,
        userEdited: false,
        fontName: 'Calibri',
        fontSize: 11,
        bold: false,
        italic: false,
        underline: false,
        color: '#111111'
      });
      selectedTbIdx = idx;
      selectedImgRef = null;
      enterKeyboardMode();
      renderDoc(-1, idx);
      ensureCaretNow();
    };

    const replaceInParaRuns = (para, start, end, repl) => {
      const runs = para.runs || [];
      let pos = 0;
      const out = [];
      let inserted = false;
      for (const r of runs) {
        const t = r.text || '';
        const rStart = pos;
        const rEnd = pos + t.length;
        pos = rEnd;
        if (rEnd <= start || rStart >= end) {
          out.push(r);
          continue;
        }
        const before = start > rStart ? t.slice(0, start - rStart) : '';
        const after = end < rEnd ? t.slice(end - rStart) : '';
        const mid = inserted ? '' : repl;
        inserted = true;
        out.push({ ...r, text: before + mid + after });
      }
      if (!inserted) out.push({ ...(runs[0] || { fontName: 'Calibri', fontSize: 11, color: '#111111' }), text: repl });
      para.runs = out;
    };

    const buildWordFindMatches = (q, matchCase, wholeWord) => {
      findState.matches = [];
      if (!q) { findState.cur = -1; return; }
      const escQ = SH().escapeRegExp(q);
      const flags = matchCase ? 'g' : 'gi';
      const re = new RegExp(wholeWord ? `\\b${escQ}\\b` : escQ, flags);
      const scanText = (txt, blockIdx, subKey) => {
        if (!txt) return;
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(txt)) !== null) {
          if (m[0].length === 0) { re.lastIndex++; continue; }
          findState.matches.push({ blockIdx, subKey, start: m.index, end: m.index + m[0].length });
        }
      };
      model.blocks.forEach((b, bi) => {
        if (b.kind === 'para') scanText(b.runs.map((r) => r.text).join(''), bi, '');
        else if (b.kind === 'textbox' && b.userEdited) scanText(b.text || '', bi, 'tb');
        else if (b.kind === 'table') {
          (b.rows || []).forEach((row, ri) => row.forEach((cell, ci) => scanText(tblCellText(cell), bi, `${ri},${ci}`)));
        }
      });
      findState.cur = findState.matches.length ? 0 : -1;
    };

    const focusWordMatch = () => {
      if (findState.bar) findState.bar.setCount(findState.cur + 1, findState.matches.length);
      renderDoc();
      const mk = stack.querySelector('mark.ow-find-cur');
      if (mk) {
        const rect = mk.getBoundingClientRect();
        shell.ensureElementVisible(rect, vp);
        syncPageIndicator(false);
      }
    };

    const openWordFind = () => {
      findState.active = true;
      findState.bar = shell.openFindBar({
        initialQuery: findState.q,
        onQuery: ({ query, matchCase, wholeWord }) => {
          findState.q = query; findState.matchCase = matchCase; findState.wholeWord = wholeWord;
          buildWordFindMatches(query, matchCase, wholeWord);
          focusWordMatch();
        },
        onStep: (dir) => {
          if (!findState.matches.length) return;
          findState.cur = (findState.cur + dir + findState.matches.length) % findState.matches.length;
          focusWordMatch();
        },
        onReplace: ({ replaceText }) => {
          if (findState.cur < 0 || !findState.matches.length) return;
          const m = findState.matches[findState.cur];
          const b = model.blocks[m.blockIdx];
          if (!b) return;
          pushHist();
          if (b.kind === 'para') replaceInParaRuns(b, m.start, m.end, replaceText);
          else if (b.kind === 'textbox') { b.text = (b.text || '').slice(0, m.start) + replaceText + (b.text || '').slice(m.end); b.userEdited = true; b.isPlaceholder = false; }
          else if (b.kind === 'table' && m.subKey) {
            const [ri, ci] = m.subKey.split(',').map(Number);
            const cell = b.rows[ri]?.[ci];
            const cur = tblCellText(cell);
            const nextTxt = cur.slice(0, m.start) + replaceText + cur.slice(m.end);
            if (cell && typeof cell === 'object') cell.text = nextTxt;
            else if (b.rows[ri]) b.rows[ri][ci] = mkTblCell({ text: nextTxt });
          }
          buildWordFindMatches(findState.q, findState.matchCase, findState.wholeWord);
          if (findState.matches.length) findState.cur = Math.min(findState.cur, findState.matches.length - 1);
          focusWordMatch();
        },
        onReplaceAll: ({ replaceText }) => {
          if (!findState.matches.length) return;
          pushHist();
          const count = findState.matches.length;
          for (let i = findState.matches.length - 1; i >= 0; i--) {
            const m = findState.matches[i];
            const b = model.blocks[m.blockIdx];
            if (!b) continue;
            if (b.kind === 'para') replaceInParaRuns(b, m.start, m.end, replaceText);
            else if (b.kind === 'textbox') { b.text = (b.text || '').slice(0, m.start) + replaceText + (b.text || '').slice(m.end); b.userEdited = true; b.isPlaceholder = false; }
            else if (b.kind === 'table' && m.subKey) {
              const [ri, ci] = m.subKey.split(',').map(Number);
              const cell = b.rows[ri]?.[ci];
              const cur = tblCellText(cell);
              const nextTxt = cur.slice(0, m.start) + replaceText + cur.slice(m.end);
              if (cell && typeof cell === 'object') cell.text = nextTxt;
              else if (b.rows[ri]) b.rows[ri][ci] = mkTblCell({ text: nextTxt });
            }
          }
          buildWordFindMatches(findState.q, findState.matchCase, findState.wholeWord);
          focusWordMatch();
          if (window.toast) window.toast(`Replaced ${count}`);
        },
        onClose: () => {
          findState.active = false;
          findState.matches = [];
          findState.cur = -1;
          findState.bar = null;
          renderDoc();
        }
      });
    };

    // Contextual table toolbar actions + drag-select + column resize
    const applyTblCells = (fn) => {
      if (!tblSel) return;
      const tbl = model.blocks[tblSel.ti];
      if (!tbl || tbl.kind !== 'table') return;
      const r1 = Math.min(tblSel.r1, tblSel.r2), r2 = Math.max(tblSel.r1, tblSel.r2);
      const c1i = Math.min(tblSel.c1, tblSel.c2), c2i = Math.max(tblSel.c1, tblSel.c2);
      pushHist();
      for (let r = r1; r <= r2; r++) {
        for (let c = c1i; c <= c2i; c++) {
          const cur = tbl.rows[r]?.[c];
          if (!cur) continue;
          const obj = typeof cur === 'string' ? mkTblCell({ text: cur }) : cur;
          tbl.rows[r][c] = obj;
          fn(obj, r, c);
        }
      }
      renderDoc();
    };

    tblBar.addEventListener('pointerdown', (e) => e.preventDefault());
    tblBar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ta]');
      if (!btn || !tblSel) return;
      const act = btn.dataset.ta;
      const ti = tblSel.ti;
      const tbl = model.blocks[ti];
      if (!tbl || tbl.kind !== 'table') return;
      const r1 = Math.min(tblSel.r1, tblSel.r2), r2 = Math.max(tblSel.r1, tblSel.r2);
      const c1i = Math.min(tblSel.c1, tblSel.c2), c2i = Math.max(tblSel.c1, tblSel.c2);
      const nc = Math.max(1, tbl.colWidths?.length || tbl.rows[0]?.length || 1);

      if (act === 'row-above' || act === 'row-below') {
        pushHist();
        const refRow = tbl.rows[act === 'row-above' ? r1 : r2] || [];
        const newRow = Array.from({ length: nc }, (_, ci) => {
          const refC = refRow[ci];
          return mkTblCell({
            fill: refC?.fill || '', hAlign: refC?.hAlign || 'left', vAlign: refC?.vAlign || 'top',
            fontSize: refC?.fontSize || 11, color: refC?.color || '#111111', borders: refC?.borders ? { ...refC.borders } : null
          });
        });
        const at = act === 'row-above' ? r1 : r2 + 1;
        tbl.rows.splice(at, 0, newRow);
        tblSel = { ti, r1: at, c1: c1i, r2: at, c2: c1i };
        renderDoc();
      } else if (act === 'col-left' || act === 'col-right') {
        pushHist();
        const at = act === 'col-left' ? c1i : c2i + 1;
        const availW = tblAvailW();
        const avgW = Math.max(32, Math.round(availW / (nc + 1)));
        tbl.colWidths = tbl.colWidths || Array.from({ length: nc }, () => Math.floor(availW / nc));
        tbl.colWidths.splice(at, 0, avgW);
        const tot = tbl.colWidths.reduce((s, w) => s + w, 0) || 1;
        if (tot > availW) tbl.colWidths = tbl.colWidths.map((w) => Math.max(24, Math.round((w * availW) / tot)));
        for (const row of tbl.rows) row.splice(at, 0, mkTblCell());
        tblSel = { ti, r1, c1: at, r2: r1, c2: at };
        renderDoc();
      } else if (act === 'del-row') {
        pushHist();
        tbl.rows.splice(r1, r2 - r1 + 1);
        if (!tbl.rows.length) {
          model.blocks.splice(ti, 1);
          tblSel = null;
        } else {
          const nr = Math.min(r1, tbl.rows.length - 1);
          tblSel = { ti, r1: nr, c1: c1i, r2: nr, c2: c1i };
        }
        renderDoc();
      } else if (act === 'del-col') {
        pushHist();
        const delCnt = c2i - c1i + 1;
        if (nc - delCnt <= 0) {
          model.blocks.splice(ti, 1);
          tblSel = null;
          renderDoc();
          return;
        }
        const availW = tblAvailW();
        tbl.colWidths = tbl.colWidths || Array.from({ length: nc }, () => Math.floor(availW / nc));
        const prevTot = Math.min(availW, tbl.colWidths.reduce((s, w) => s + w, 0));
        tbl.colWidths.splice(c1i, delCnt);
        const newSum = tbl.colWidths.reduce((s, w) => s + w, 0) || 1;
        tbl.colWidths = tbl.colWidths.map((w) => Math.max(24, Math.round((w * prevTot) / newSum)));
        for (const row of tbl.rows) row.splice(c1i, delCnt);
        const ncLeft = tbl.colWidths.length;
        tblSel = { ti, r1, c1: Math.min(c1i, ncLeft - 1), r2: r1, c2: Math.min(c1i, ncLeft - 1) };
        renderDoc();
      } else if (act === 'del-tbl') {
        pushHist();
        model.blocks.splice(ti, 1);
        tblSel = null;
        renderDoc();
      } else if (act === 'merge') {
        const multi = r1 !== r2 || c1i !== c2i;
        const anchor = tbl.rows[r1]?.[c1i];
        if (!multi && anchor && ((anchor.colspan || 1) > 1 || (anchor.rowspan || 1) > 1)) {
          pushHist();
          const cs = anchor.colspan || 1, rs = anchor.rowspan || 1;
          anchor.colspan = 1; anchor.rowspan = 1;
          for (let r = r1; r < r1 + rs && r < tbl.rows.length; r++) {
            for (let c = c1i; c < c1i + cs && c < nc; c++) {
              if (r === r1 && c === c1i) continue;
              tbl.rows[r][c] = mkTblCell();
            }
          }
          renderDoc();
        } else if (multi) {
          pushHist();
          const parts = [];
          for (let r = r1; r <= r2; r++) {
            for (let c = c1i; c <= c2i; c++) {
              const cell = tbl.rows[r]?.[c];
              const txt = tblCellText(cell).trim();
              if (txt) parts.push(txt);
            }
          }
          const topLeft = typeof anchor === 'string' ? mkTblCell({ text: anchor }) : (anchor || mkTblCell());
          topLeft.text = parts.join(' ');
          topLeft.colspan = c2i - c1i + 1;
          topLeft.rowspan = r2 - r1 + 1;
          topLeft.hMerged = false;
          topLeft.vMergeCont = false;
          tbl.rows[r1][c1i] = topLeft;
          for (let r = r1; r <= r2; r++) {
            for (let c = c1i; c <= c2i; c++) {
              if (r === r1 && c === c1i) continue;
              tbl.rows[r][c] = mkTblCell({ hMerged: c > c1i, vMergeCont: c === c1i && r > r1 });
            }
          }
          tblSel = { ti, r1, c1: c1i, r2: r1, c2: c1i };
          renderDoc();
        }
      } else if (act === 'shade') {
        const curFill = tbl.rows[r1]?.[c1i]?.fill || '#ffffff';
        shell.openColorPicker({
          title: 'Cell Shading',
          currentColor: curFill,
          onSelect: (col) => { shell.closeSheet(); applyTblCells((cell) => { cell.fill = col === '#ffffff' ? '' : col; }); }
        });
      } else if (act === 'borders') {
        shell.openSheet({
          title: 'Table Borders',
          bodyHtml: `<div class="oe-card">
            <button class="oe-row" data-tbd="all"><span class="oe-rlbl">All Borders</span><span class="oe-rval">${(tbl.borderMode || 'all') === 'all' ? '✓' : ''}</span></button>
            <button class="oe-row" data-tbd="outer"><span class="oe-rlbl">Outer Borders Only</span><span class="oe-rval">${tbl.borderMode === 'outer' ? '✓' : ''}</span></button>
            <button class="oe-row" data-tbd="none"><span class="oe-rlbl">No Borders</span><span class="oe-rval">${tbl.borderMode === 'none' ? '✓' : ''}</span></button>
          </div>`,
          onMount: (bd) => bd.addEventListener('click', (ev2) => {
            const m = ev2.target.closest('[data-tbd]')?.dataset.tbd;
            if (!m) return;
            pushHist();
            tbl.borderMode = m;
            for (const row of tbl.rows) for (const cl of row) if (cl && typeof cl === 'object') cl.borders = null;
            shell.closeSheet();
            renderDoc();
          })
        });
      } else if (act === 'align') {
        const refCell = tbl.rows[r1]?.[c1i] || {};
        shell.openSheet({
          title: 'Cell Alignment',
          bodyHtml: `
            <div class="oe-sec">Horizontal</div>
            <div class="oe-card"><div class="oe-fmt-row">
              <button class="oe-fmt-btn ${(refCell.hAlign || 'left') === 'left' ? 'on' : ''}" data-tha="left">Left</button>
              <button class="oe-fmt-btn ${refCell.hAlign === 'center' ? 'on' : ''}" data-tha="center">Center</button>
              <button class="oe-fmt-btn ${refCell.hAlign === 'right' ? 'on' : ''}" data-tha="right">Right</button>
            </div></div>
            <div class="oe-sec">Vertical</div>
            <div class="oe-card"><div class="oe-fmt-row">
              <button class="oe-fmt-btn ${(refCell.vAlign || 'top') === 'top' ? 'on' : ''}" data-tva="top">Top</button>
              <button class="oe-fmt-btn ${refCell.vAlign === 'middle' ? 'on' : ''}" data-tva="middle">Middle</button>
              <button class="oe-fmt-btn ${refCell.vAlign === 'bottom' ? 'on' : ''}" data-tva="bottom">Bottom</button>
            </div></div>`,
          onMount: (bd) => bd.addEventListener('click', (ev2) => {
            const ha = ev2.target.closest('[data-tha]')?.dataset.tha;
            const va = ev2.target.closest('[data-tva]')?.dataset.tva;
            if (ha) { shell.closeSheet(); applyTblCells((c) => { c.hAlign = ha; }); }
            else if (va) { shell.closeSheet(); applyTblCells((c) => { c.vAlign = va; }); }
          })
        });
      } else if (act === 'repeat-hdr') {
        pushHist();
        tbl.repeatHeader = !tbl.repeatHeader;
        renderDoc();
      }
    });

    // Inline text editing sync + IME caret visibility + textbox selection + table drag-select & column resize
    stack.addEventListener('pointerdown', (e) => {
      const rz = e.target.closest('.ow-col-resizer');
      if (rz) {
        e.preventDefault(); e.stopPropagation();
        const ti = +rz.dataset.ti, colIdx = +rz.dataset.col;
        const tbl = model.blocks[ti];
        const tblEl = rz.closest('.ow-tbl');
        if (!tbl || tbl.kind !== 'table' || !tblEl) return;
        const nc = tbl.colWidths.length;
        if (colIdx >= nc - 1) return;
        const origW1 = tbl.colWidths[colIdx], origW2 = tbl.colWidths[colIdx + 1];
        const startX = e.clientX, sc = zoom || 1;
        let pushed = false;
        const onMove = (ev) => {
          const dx = (ev.clientX - startX) / sc;
          if (!pushed && Math.abs(dx) > 2) { pushHist(); pushed = true; }
          const clamped = Math.max(28 - origW1, Math.min(origW2 - 28, dx));
          tbl.colWidths[colIdx] = Math.round(origW1 + clamped);
          tbl.colWidths[colIdx + 1] = Math.round(origW2 - clamped);
          const cols = tblEl.querySelectorAll('colgroup col');
          if (cols[colIdx]) cols[colIdx].style.width = tbl.colWidths[colIdx] + 'px';
          if (cols[colIdx + 1]) cols[colIdx + 1].style.width = tbl.colWidths[colIdx + 1] + 'px';
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (pushed) renderDoc();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        return;
      }

      const td = e.target.closest('td[data-ti]');
      if (td && !td.closest('tr.ow-tbl-rephdr')) {
        const ti = +td.dataset.ti, sr = +td.dataset.ri, sc = +td.dataset.ci;
        tblSel = { ti, r1: sr, c1: sc, r2: sr, c2: sc };
        paintTblSelOnly();
        let dragged = false;
        const onMove = (ev) => {
          const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('td[data-ti]');
          if (over && +over.dataset.ti === ti && !over.closest('tr.ow-tbl-rephdr')) {
            const rr = +over.dataset.ri, cc = +over.dataset.ci;
            if (rr !== sr || cc !== sc) dragged = true;
            if (dragged) {
              try { window.getSelection()?.removeAllRanges(); } catch (_) { }
              tblSel = { ti, r1: sr, c1: sc, r2: rr, c2: cc };
              paintTblSelOnly();
            }
          }
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      }
    });

    stack.addEventListener('focusin', (e) => {
      const pEl = e.target.closest('.ow-p');
      const tbTxt = e.target.closest('.ow-textbox-txt');
      const td = e.target.closest('td[data-ti]');
      if (pEl) {
        activeIdx = +pEl.dataset.bi;
        selectedImgRef = null;
        selectedTbIdx = -1;
        tblSel = null;
        paintTblSelOnly();
        stack.querySelectorAll('.ow-textbox.sel').forEach((n) => n.classList.remove('sel'));
        enterKeyboardMode();
        ensureCaretNow();
      } else if (tbTxt) {
        const tbi = +tbTxt.dataset.tbi;
        activeIdx = tbi;
        selectedImgRef = null;
        selectedTbIdx = tbi;
        tblSel = null;
        paintTblSelOnly();
        stack.querySelectorAll('.ow-textbox').forEach((n) => n.classList.toggle('sel', +n.dataset.tbi === tbi));
        const b = model.blocks[tbi];
        if (b && b.kind === 'textbox' && b.isPlaceholder) {
          try {
            const r = document.createRange();
            r.selectNodeContents(tbTxt);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
          } catch (_) { }
        }
        enterKeyboardMode();
        ensureCaretNow();
      } else if (td && !td.closest('tr.ow-tbl-rephdr')) {
        activeIdx = +td.dataset.ti;
        selectedImgRef = null;
        selectedTbIdx = -1;
        if (!tblSel || tblSel.ti !== activeIdx) {
          tblSel = { ti: activeIdx, r1: +td.dataset.ri, c1: +td.dataset.ci, r2: +td.dataset.ri, c2: +td.dataset.ci };
        }
        paintTblSelOnly();
        stack.querySelectorAll('.ow-textbox.sel').forEach((n) => n.classList.remove('sel'));
        enterKeyboardMode();
        ensureCaretNow();
      }
    });

    const onCaretAct = () => {
      if (kbdOpen && document.activeElement && vp.contains(document.activeElement)) ensureCaretNow();
    };
    stack.addEventListener('keyup', onCaretAct);
    document.addEventListener('selectionchange', onCaretAct);

    stack.addEventListener('input', (e) => {
      const pEl = e.target.closest('.ow-p');
      if (pEl) {
        const bi = +pEl.dataset.bi, b = model.blocks[bi];
        if (b && b.kind === 'para') {
          const prevLen = (b.runs || []).reduce((s, r) => s + (r.text || '').length, 0);
          if (!b._undid) { pushHist(); b._undid = 1; setTimeout(() => { b._undid = 0; }, 800); }
          else { editRev++; dirty = true; if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.markDirty(recId); }
          b._estH = 0;
          const runSpans = pEl.querySelectorAll('span.ow-run[data-ri]');
          if (runSpans.length && b.runs.length > 1) {
            const nextRuns = [];
            for (const chNode of pEl.childNodes) {
              if (chNode.nodeType === 1 && chNode.classList && chNode.classList.contains('ow-run-pfx')) continue;
              if (chNode.nodeType === 1 && chNode.dataset && chNode.dataset.ri != null) {
                const ri = +chNode.dataset.ri;
                const base = b.runs[ri] || b.runs[0] || {};
                const txt = chNode.textContent || '';
                nextRuns.push({ ...base, text: txt });
              } else {
                const txt = (chNode.textContent || '').replace(/^•\s+|^\d+\.\s+/, '');
                if (txt) {
                  if (nextRuns.length) nextRuns[nextRuns.length - 1].text += txt;
                  else nextRuns.push({ ...(b.runs[0] || {}), text: txt });
                }
              }
            }
            b.runs = nextRuns.length ? nextRuns : [{ ...(b.runs[0] || {}), text: '' }];
          } else {
            const rawTxt = pEl.textContent.replace(/^•\s+|^\d+\.\s+/, '');
            b.runs = [{ ...(b.runs[0] || {}), text: rawTxt }];
          }
          const nextLen = (b.runs || []).reduce((s, r) => s + (r.text || '').length, 0);
          if (_cachedCharTotal !== null) _cachedCharTotal = Math.max(0, _cachedCharTotal + (nextLen - prevLen));
        }
        ensureCaretNow();
      }
      const tbTxt = e.target.closest('.ow-textbox-txt');
      if (tbTxt) {
        const bi = +tbTxt.dataset.tbi, b = model.blocks[bi];
        if (b && b.kind === 'textbox') {
          const prevLen = b.userEdited ? (b.text || '').length : 0;
          if (!b._undid) { pushHist(); b._undid = 1; setTimeout(() => { b._undid = 0; }, 800); }
          else { editRev++; dirty = true; if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.markDirty(recId); }
          b.text = tbTxt.textContent;
          b.isPlaceholder = false;
          b.userEdited = true;
          if (_cachedCharTotal !== null) _cachedCharTotal = Math.max(0, _cachedCharTotal + ((b.text || '').length - prevLen));
        }
        ensureCaretNow();
      }
      const tcTxt = e.target.closest('.ow-tc-txt');
      if (tcTxt) {
        const tb = model.blocks[+tcTxt.dataset.ti];
        const ri = +tcTxt.dataset.ri, ci = +tcTxt.dataset.ci;
        if (tb && tb.rows[ri]) {
          const cur = tb.rows[ri][ci];
          const prevLen = tblCellText(cur).length;
          if (!tb._undid) { pushHist(); tb._undid = 1; setTimeout(() => { tb._undid = 0; }, 800); }
          else { editRev++; dirty = true; if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.markDirty(recId); }
          tb._rHeights = null;
          if (cur && typeof cur === 'object') cur.text = tcTxt.textContent;
          else tb.rows[ri][ci] = mkTblCell({ text: tcTxt.textContent });
          if (_cachedCharTotal !== null) _cachedCharTotal = Math.max(0, _cachedCharTotal + ((tcTxt.textContent || '').length - prevLen));
        }
        ensureCaretNow();
      }
      updateCharCountPill();
      shell.setSaveState(dirty, 'Save');
    });
    stack.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.closest('.ow-p')) {
        e.preventDefault();
        pushHist();
        const bi = +e.target.closest('.ow-p').dataset.bi;
        const r0 = { ...(model.blocks[bi]?.runs[0] || {}), text: '' };
        model.blocks.splice(bi + 1, 0, { id: 'p_' + Date.now(), kind: 'para', pStyle: 'Normal', align: model.blocks[bi]?.align || 'left', lineSpacing: model.blocks[bi]?.lineSpacing || 1.15, spaceAfter: 6, indentLeft: model.blocks[bi]?.indentLeft || 0, list: model.blocks[bi]?.list || '', runs: [r0] });
        activeIdx = bi + 1;
        renderDoc(activeIdx);
        ensureCaretNow();
      }
    });

    const openWordPictureSheet = () => {
      const im = getSelectedImage();
      if (!im) return;
      const paintSheet = (bd) => {
        const curAng = im.angle != null ? im.angle : (im.rot || 0);
        const curOp = Math.round((im.opacity ?? 1) * 100);
        const isBlk = selectedImgRef?.kind === 'block';
        bd.querySelector('.oe-sh-body').innerHTML = `
          <div class="oe-sec">Rotate &amp; Flip</div>
          <div class="oe-card">
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn" data-wim="rotL">↺ 90°</button>
              <button class="oe-fmt-btn" data-wim="rotR">↻ 90°</button>
              <button class="oe-fmt-btn ${im.flipH ? 'on' : ''}" data-wim="flipH">Flip H</button>
              <button class="oe-fmt-btn ${im.flipV ? 'on' : ''}" data-wim="flipV">Flip V</button>
            </div>
            <div class="oe-row"><span class="oe-rlbl">Angle (deg)</span><input id="ow-pic-ang" type="number" min="-360" max="360" value="${curAng}" style="width:74px;height:30px;border-radius:7px;border:1px solid #3c3e48;background:#111216;color:#fff;padding:0 8px;text-align:center"></div>
          </div>
          <div class="oe-sec">Wrap Text &amp; Align</div>
          <div class="oe-card">
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn ${(im.wrap || 'inline') === 'inline' ? 'on' : ''}" data-wim="wr-inline">Inline</button>
              <button class="oe-fmt-btn ${im.wrap === 'square' ? 'on' : ''}" data-wim="wr-square">Square</button>
              <button class="oe-fmt-btn ${im.wrap === 'topBottom' ? 'on' : ''}" data-wim="wr-topBottom">Top/Bot</button>
              <button class="oe-fmt-btn ${im.wrap === 'behind' ? 'on' : ''}" data-wim="wr-behind">Behind</button>
              <button class="oe-fmt-btn ${im.wrap === 'front' ? 'on' : ''}" data-wim="wr-front">Front</button>
            </div>
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn" data-wim="al-left">Left</button>
              <button class="oe-fmt-btn" data-wim="al-center">Center</button>
              <button class="oe-fmt-btn" data-wim="al-right">Right</button>
            </div>
          </div>
          <div class="oe-sec">Size &amp; Position</div>
          <div class="oe-card" style="padding:8px 10px">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">
              <label style="font-size:11px;color:#9ca3af">W<input id="ow-pic-w" type="number" min="20" value="${im.w}" style="width:100%;height:30px;margin-top:3px;border-radius:7px;border:1px solid #3c3e48;background:#111216;color:#fff;padding:0 8px"></label>
              <label style="font-size:11px;color:#9ca3af">H<input id="ow-pic-h" type="number" min="16" value="${im.h}" style="width:100%;height:30px;margin-top:3px;border-radius:7px;border:1px solid #3c3e48;background:#111216;color:#fff;padding:0 8px"></label>
            </div>
            <div class="oe-row" style="padding:4px 0"><span class="oe-rlbl">Lock Aspect Ratio</span><button class="oe-sw ${im.lockAspect !== false ? 'on' : ''}" data-wim="lockasp"></button></div>
            <div class="oe-row" style="padding:4px 0"><span class="oe-rlbl">Opacity (${curOp}%)</span><input id="ow-pic-op" type="range" min="10" max="100" value="${curOp}" style="width:120px;accent-color:#2f6bff"></div>
          </div>
          <div class="oe-sec">Order &amp; Picture Actions</div>
          <div class="oe-card">
            ${isBlk ? `<div class="oe-fmt-row">
              <button class="oe-fmt-btn" data-wim="fwd">Bring Fwd</button>
              <button class="oe-fmt-btn" data-wim="back">Send Back</button>
            </div>` : ''}
            <div class="oe-fmt-row">
              <button class="oe-fmt-btn" data-wim="crop">Crop</button>
              <button class="oe-fmt-btn" data-wim="replace">Replace</button>
              <button class="oe-fmt-btn" data-wim="reset">Reset Size</button>
              <button class="oe-fmt-btn" data-wim="del" style="color:#f87171">Delete</button>
            </div>
          </div>`;
        bd.querySelector('#ow-pic-ang')?.addEventListener('change', (ev) => {
          pushHist();
          im._imgDirty = true;
          im.angle = im.rot = Math.round(+ev.target.value || 0);
          renderDoc();
        });
        const wIn = bd.querySelector('#ow-pic-w'), hIn = bd.querySelector('#ow-pic-h');
        wIn?.addEventListener('change', () => {
          pushHist();
          im._imgDirty = true;
          const nw = Math.max(20, Math.round(+wIn.value || im.w));
          if (im.lockAspect !== false && im.w > 0) im.h = Math.max(16, Math.round(im.h * (nw / im.w)));
          im.w = nw;
          hIn.value = im.h;
          renderDoc();
        });
        hIn?.addEventListener('change', () => {
          pushHist();
          im._imgDirty = true;
          const nh = Math.max(16, Math.round(+hIn.value || im.h));
          if (im.lockAspect !== false && im.h > 0) im.w = Math.max(20, Math.round(im.w * (nh / im.h)));
          im.h = nh;
          wIn.value = im.w;
          renderDoc();
        });
        bd.querySelector('#ow-pic-op')?.addEventListener('input', (ev) => {
          im.opacity = Math.max(0.1, Math.min(1, (+ev.target.value || 100) / 100));
          im._imgDirty = true;
          dirty = true;
          const el = stack.querySelector('.ow-img-box.sel');
          if (el) el.style.opacity = im.opacity;
        });
      };

      const openCropSubsheet = () => {
        const cr = { ...(im.crop || { l: 0, t: 0, r: 0, b: 0 }) };
        shell.openSheet({
          title: 'Crop Picture',
          push: true,
          bodyHtml: `
            <div class="oe-card" style="padding:10px">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                <label style="font-size:11.5px;color:#9ca3af">Left %<input id="wc-l" type="range" min="0" max="45" value="${Math.round(cr.l * 100)}" style="width:100%;accent-color:#2f6bff"></label>
                <label style="font-size:11.5px;color:#9ca3af">Right %<input id="wc-r" type="range" min="0" max="45" value="${Math.round(cr.r * 100)}" style="width:100%;accent-color:#2f6bff"></label>
                <label style="font-size:11.5px;color:#9ca3af">Top %<input id="wc-t" type="range" min="0" max="45" value="${Math.round(cr.t * 100)}" style="width:100%;accent-color:#2f6bff"></label>
                <label style="font-size:11.5px;color:#9ca3af">Bottom %<input id="wc-b" type="range" min="0" max="45" value="${Math.round(cr.b * 100)}" style="width:100%;accent-color:#2f6bff"></label>
              </div>
              <div style="display:flex;gap:8px;margin-top:12px">
                <button class="oe-fmt-btn" id="wc-rst">Reset</button>
                <button class="oe-fmt-btn on" id="wc-ok">Apply Crop</button>
              </div>
            </div>`,
          onMount: (cbd) => {
            cbd.querySelector('#wc-rst').onclick = () => {
              pushHist(); im.crop = null; im._imgDirty = true; if (shell.popSheet) shell.popSheet(); else shell.closeSheet(); renderDoc();
            };
            cbd.querySelector('#wc-ok').onclick = () => {
              pushHist();
              im.crop = {
                l: (+cbd.querySelector('#wc-l').value || 0) / 100,
                t: (+cbd.querySelector('#wc-t').value || 0) / 100,
                r: (+cbd.querySelector('#wc-r').value || 0) / 100,
                b: (+cbd.querySelector('#wc-b').value || 0) / 100
              };
              im._imgDirty = true;
              if (shell.popSheet) shell.popSheet(); else shell.closeSheet();
              renderDoc();
            };
          }
        });
      };

      shell.openSheet({
        title: 'Picture Options', tall: true, bodyHtml: '',
        reopen: () => openWordPictureSheet(),
        onMount: (bd) => {
          paintSheet(bd);
          bd.addEventListener('click', (ev) => {
            const act = ev.target.closest('[data-wim]')?.dataset.wim;
            if (!act) return;
            if (act === 'crop') { openCropSubsheet(); return; }
            if (act === 'replace') {
              const inp = document.createElement('input');
              inp.type = 'file'; inp.accept = 'image/*';
              inp.onchange = async () => {
                const f = inp.files && inp.files[0];
                if (!f) return;
                pushHist();
                im._newBytes = new Uint8Array(await f.arrayBuffer());
                im._written = false;
                im._imgDirty = true;
                im.mime = f.type || 'image/jpeg';
                im.dataUrl = URL.createObjectURL(new Blob([im._newBytes], { type: im.mime }));
                shell.closeSheet();
                renderDoc();
              };
              inp.click();
              return;
            }
            pushHist();
            im._imgDirty = true;
            if (act === 'rotL') im.angle = im.rot = ((im.angle != null ? im.angle : (im.rot || 0)) + 270) % 360;
            else if (act === 'rotR') im.angle = im.rot = ((im.angle != null ? im.angle : (im.rot || 0)) + 90) % 360;
            else if (act === 'flipH') im.flipH = !im.flipH;
            else if (act === 'flipV') im.flipV = !im.flipV;
            else if (act === 'lockasp') im.lockAspect = im.lockAspect === false;
            else if (act === 'reset') { im.w = im.natW || im.w; im.h = im.natH || im.h; im.crop = null; im.rot = im.angle = 0; im.flipH = im.flipV = false; im.opacity = 1; }
            else if (act.startsWith('wr-')) {
              const wMode = act.slice(3);
              im.wrap = wMode;
              im.floating = wMode !== 'inline';
              im.behindDoc = wMode === 'behind';
              if (im.floating && !im.x && !im.top) { im.x = model.pageSetup.ml; im.top = model.pageSetup.mt + 40; }
            } else if (act.startsWith('al-')) {
              const al = act.slice(3);
              const contentW = model.pageSetup.w - model.pageSetup.ml - model.pageSetup.mr;
              if (im.floating) {
                im.x = al === 'center' ? Math.round(model.pageSetup.ml + (contentW - im.w) / 2) : al === 'right' ? (model.pageSetup.w - model.pageSetup.mr - im.w) : model.pageSetup.ml;
              } else {
                im.offsetX = al === 'center' ? Math.round((contentW - im.w) / 2) : al === 'right' ? Math.max(0, contentW - im.w) : 0;
              }
            } else if (act === 'fwd' && selectedImgRef?.kind === 'block' && selectedImgRef.bi < model.blocks.length - 1) {
              const i = selectedImgRef.bi;
              [model.blocks[i], model.blocks[i + 1]] = [model.blocks[i + 1], model.blocks[i]];
              selectedImgRef.bi = i + 1;
            } else if (act === 'back' && selectedImgRef?.kind === 'block' && selectedImgRef.bi > 0) {
              const i = selectedImgRef.bi;
              [model.blocks[i], model.blocks[i - 1]] = [model.blocks[i - 1], model.blocks[i]];
              selectedImgRef.bi = i - 1;
            } else if (act === 'del') {
              deleteSelectedImage();
              shell.closeSheet();
              renderDoc();
              return;
            }
            renderDoc();
            if (bd.isConnected) paintSheet(bd);
          });
        }
      });
    };

    const refreshSelectedImgPages = (oldRef, newRef) => {
      const targetIndices = new Set();
      const collectPgForRef = (ref) => {
        if (!ref) return;
        const bIdx = ref.kind === 'block' ? ref.bi : ref.ti;
        for (let pi = 0; pi < lastPages.length; pi++) {
          if ((lastPages[pi].items || []).some((it) => it.idx === bIdx)) targetIndices.add(pi);
        }
      };
      collectPgForRef(oldRef);
      collectPgForRef(newRef);
      for (const pi of targetIndices) {
        const pgEl = stack.children[pi];
        if (pgEl && pgEl._hydrated) hydrateWordPage(pgEl, pi);
      }
      syncPill();
    };

    stack.addEventListener('click', (e) => {
      const tbBox = e.target.closest('.ow-textbox');
      if (!tbBox && selectedTbIdx >= 0) {
        selectedTbIdx = -1;
        stack.querySelectorAll('.ow-textbox.sel').forEach((n) => n.classList.remove('sel'));
      }
      if (!e.target.closest('.ow-tbl') && tblSel) {
        tblSel = null;
        paintTblSelOnly();
      }
      const im = e.target.closest('.ow-img-box');
      if (im) {
        e.stopPropagation();
        const prevRef = selectedImgRef;
        if (im.dataset.ii != null) selectedImgRef = { kind: 'block', bi: +im.dataset.ii };
        else if (im.dataset.ti != null) selectedImgRef = { kind: 'cell', ti: +im.dataset.ti, ri: +im.dataset.ri, ci: +im.dataset.ci, imi: +im.dataset.imi };
        refreshSelectedImgPages(prevRef, selectedImgRef);
        return;
      }
      if (selectedImgRef && !e.target.closest('[data-hdl]')) {
        const prevRef = selectedImgRef;
        selectedImgRef = null;
        refreshSelectedImgPages(prevRef, null);
      }
    });
    vp.addEventListener('click', (e) => {
      if (!e.target.closest('.ow-tbl, .ow-tblbar') && tblSel) {
        tblSel = null;
        paintTblSelOnly();
      }
    });

    pgPill.onclick = () => {
      const heads = model.blocks.map((b, i) => ({ b, i })).filter((x) => x.b.kind === 'para' && /Heading|Title/i.test(x.b.pStyle || ''));
      shell.openSheet({
        title: 'Go to Page',
        bodyHtml: `
          <div class="oe-card" style="padding:12px">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
              <span style="font-size:13px;color:#cbd5e1;font-weight:700">Page (1 – ${pageCount})</span>
              <input id="ow-goto-num" type="number" min="1" max="${pageCount}" value="${curPageIdx + 1}" style="flex:1;height:36px;border-radius:8px;border:1px solid #3c3e48;background:#111216;color:#fff;padding:0 10px;font-size:14px;font-weight:700">
              <button class="oe-save" id="ow-goto-go" style="background:${shell.accent}">Go</button>
            </div>
            <input id="ow-goto-rng" type="range" min="1" max="${pageCount}" value="${curPageIdx + 1}" style="width:100%;accent-color:${shell.accent}">
          </div>
          ${heads.length ? `<div class="oe-sec">Outline</div>` + heads.map((x) => `<div class="oe-card"><button class="oe-row" data-jp="${x.i}"><span class="oe-rlbl">${esc(x.b.runs.map((r) => r.text).join('').slice(0, 60))}</span><span class="oe-rval">›</span></button></div>`).join('') : ''}`,
        onMount: (bd) => {
          const num = bd.querySelector('#ow-goto-num');
          const rng = bd.querySelector('#ow-goto-rng');
          const syncV = (v) => {
            const p = Math.max(1, Math.min(pageCount, Math.round(+v || 1)));
            num.value = p; rng.value = p;
            return p;
          };
          rng.oninput = () => { const p = syncV(rng.value); jumpToPage(p - 1); };
          num.oninput = () => syncV(num.value);
          bd.querySelector('#ow-goto-go').onclick = () => { const p = syncV(num.value); shell.closeSheet(); jumpToPage(p - 1); };
          bd.addEventListener('click', (e) => {
            const jp = e.target.closest('[data-jp]')?.dataset.jp;
            if (jp != null) { shell.closeSheet(); stack.querySelector(`[data-bi="${jp}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
          });
        }
      });
    };

    const revokeEditorUrls = () => {
      const rev = (u) => { if (u && typeof u === 'string' && u.startsWith('blob:')) { try { URL.revokeObjectURL(u); } catch {} } };
      for (const m of Object.values(model.mediaMap || {})) rev(m && m.dataUrl);
      for (const m of Object.values(model.hfMediaMap || {})) rev(m && m.dataUrl);
      for (const m of (model.mineGallery || [])) rev(m && m.dataUrl);
      for (const b of (model.blocks || [])) if (b && b.kind === 'image') rev(b.dataUrl);
    };

    const cleanupListeners = () => {
      document.removeEventListener('selectionchange', onCaretAct);
      if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
      clearTimeout(scrollIdleTm);
      if (scrubber) scrubber.destroy();
      if (pz) pz.destroy();
      revokeEditorUrls();
    };

    shell.root.addEventListener('click', async (e) => {
      const oe = e.target.closest('[data-oe]')?.dataset.oe;
      if (oe) {
        const exitWordToViewer = async () => {
          if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.stopSession(recId, !dirty);
          cleanupListeners();
          shell.destroy();
          if (opts && opts.onExit) await opts.onExit();
        };
        if (oe === 'back') {
          if (shell.hasSheet && shell.hasSheet()) {
            if (shell.popSheet) shell.popSheet(); else shell.closeSheet();
            return;
          }
          if (shell.isFindOpen && shell.isFindOpen()) { shell.closeFindBar(); return; }
          if (kbdOpen) { exitKeyboardMode(true); return; }
          if (activeSave) await activeSave.catch(() => { });
          if (syncDirtyState()) {
            const ans = await shell.showConfirmDialog({
              title: 'Save changes?',
              message: 'Save your edits before returning to the viewer?',
              buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'discard', label: 'Discard', cls: 'dan' }, { id: 'save', label: 'Save', cls: 'pri' }],
              accent: shell.accent
            });
            if (ans === 'cancel') return;
            if (ans === 'save') await doSave(false);
            else if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.clearSession(recId);
          }
          await exitWordToViewer();
          return;
        }
        if (oe === 'undo' && hist.canUndo()) {
          hist.redo.push(cloneHistorySnap());
          const snap = hist.undo.pop();
          model.blocks = Array.isArray(snap) ? snap : snap.blocks;
          editRev = Array.isArray(snap) ? (editRev + 1) : snap.rev;
          _cachedCharTotal = null;
          syncDirtyState(); renderDoc(); return;
        }
        if (oe === 'redo' && hist.canRedo()) {
          hist.undo.push(cloneHistorySnap());
          const snap = hist.redo.pop();
          model.blocks = Array.isArray(snap) ? snap : snap.blocks;
          editRev = Array.isArray(snap) ? (editRev + 1) : snap.rev;
          _cachedCharTotal = null;
          syncDirtyState(); renderDoc(); return;
        }
        if (oe === 'fit') { pgPill.onclick(); return; }
        if (oe === 'share') { const b = await doSaveBytes(); window.shareBlob && window.shareBlob(viewerState.name, new Blob([b], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })); return; }
        if (oe === 'save') {
          if (syncDirtyState()) { await doSave(false); window.toast && toast('Saved'); }
          await exitWordToViewer();
          return;
        }
        if (oe === 'menu') {
          shell.openFileMenu({
            onSaveAs: () => doSave(true),
            onFind: openWordFind,
            onShare: async () => { const b = await doSaveBytes(); window.shareBlob && window.shareBlob(viewerState.name, new Blob([b])); },
            onPrint: () => window.print && window.print(),
            onRename: () => { const n = prompt('File name:', viewerState.name); if (n && n.trim()) { viewerState.name = n.trim().endsWith('.docx') ? n.trim() : n.trim() + '.docx'; shell.setTitle(viewerState.name); renamed = true; syncDirtyState(); } },
            onExportPdf: async () => {
              const b = await doSaveBytes();
              if (typeof window.docxPages === 'function' && typeof window.pagesToPdf === 'function') {
                const doc = await window.pagesToPdf(await window.docxPages(b), { K: 2.2 });
                await window.saveBlob(viewerState.name.replace(/\.docx?$/i, '.pdf'), new Blob([await doc.save()], { type: 'application/pdf' }));
              }
            },
            onExportImage: async () => {
              const b = await doSaveBytes();
              if (typeof window.docxPages === 'function' && typeof window.pageCanvas === 'function' && window.saveBlob) {
                const pgs = await window.docxPages(b);
                if (pgs && pgs[curPageIdx || 0]) {
                  const cv = await window.pageCanvas(pgs[curPageIdx || 0], 2, '#ffffff');
                  cv.toBlob((bl) => { if (bl) window.saveBlob(viewerState.name.replace(/\.docx?$/i, `_p${curPageIdx + 1}.png`), bl); }, 'image/png');
                }
              }
            },
            onDocInfo: () => shell.showConfirmDialog({
              title: 'Document Information',
              message: `File: ${viewerState.name}\nPages: ${pageCount}\nCharacters: ${fullCharCount()}`,
              buttons: [{ id: 'ok', label: 'Close', cls: 'pri' }],
              accent: shell.accent
            })
          });
        }
      }

      const p = e.target.closest('[data-p]')?.dataset.p;
      if (p) {
        if (p === 'fitscreen') { zoom = fitScale; if (pz) pz.setScale(fitScale, undefined, undefined, true); }
        else if (p === 'fmt') { if (getSelectedImage()) openWordPictureSheet(); else openFormatSheet(); }
        else if (p === 'para' || p === 'para2') openParagraphSheet();
        else if (p === 'img') openImageSheet();
        else if (p === 'ins') openInsertSheet();
        else if (p === 'tools') openToolsSheet('Home');
        else if (p === 'textbox') { insertNewTextBox(); }
        else if (p === 'kbd') {
          if (kbdOpen) exitKeyboardMode(true);
          else {
            enterKeyboardMode();
            stack.querySelector(`[data-bi="${activeIdx}"]`)?.focus();
            ensureCaretNow();
          }
        }
      }
    });

    if (window.RECOVERY_MGR && recId) {
      window.RECOVERY_MGR.startSession(recId, { kind: 'docx', name: viewerState.name }, () => cloneBlocks(), () => dirty);
      window.RECOVERY_MGR.getDraft(recId).then(async (dr) => {
        if (!dr || !shell.root.isConnected) return;
        const ans = await shell.showConfirmDialog({
          title: 'Restore unsaved draft?',
          message: `Found an autosaved Word draft from ${new Date(dr.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
          buttons: [{ id: 'discard', label: 'Discard' }, { id: 'restore', label: 'Restore', cls: 'pri' }],
          accent: shell.accent
        });
        if (ans === 'restore' && dr.payload) { model.blocks = dr.payload; dirty = true; renderDoc(); }
        else window.RECOVERY_MGR.eraseDraft(recId);
      });
    }

    if (opts && opts.initialPage > 0) curPageIdx = opts.initialPage;
    renderDoc();
    if (opts && opts.initialPage > 0 && pageCount > 1) {
      jumpToPage(Math.min(pageCount - 1, opts.initialPage));
    }
    // Automated H2 parity verification: confirm paginated/model image count matches source document picture count
    let paginatedImgCount = 0;
    const seenCellImg = new Set();
    const countTblImgsRec = (tb, rs0, re0) => {
      for (let ri = rs0; ri <= re0; ri++) {
        for (const c of (tb.rows[ri] || [])) {
          if (!c) continue;
          if (Array.isArray(c.images)) c.images.forEach((im) => { if (!seenCellImg.has(im.id)) { seenCellImg.add(im.id); paginatedImgCount++; } });
          if (Array.isArray(c.nestedTables)) for (const nt of c.nestedTables) countTblImgsRec(nt, 0, (nt.rows || []).length - 1);
        }
      }
    };
    for (const pg of lastPages) {
      for (const it of (pg.items || [])) {
        if (it.b.kind === 'image') paginatedImgCount++;
        else if (it.b.kind === 'table') {
          countTblImgsRec(it.b, it.rowStart ?? 0, it.rowEnd ?? (it.b.rows.length - 1));
        }
      }
    }
    const hydratedImgEls = stack.querySelectorAll('[data-ow-img="1"]').length;
    window.__OW_LAST_IMG_AUDIT = { sourceImageCount: model.sourceImageCount, extractedImageCount: model.extractedImageCount, paginatedImgCount, hydratedImgEls };
    if (model.sourceImageCount !== paginatedImgCount) {
      console.error(`[PixelPage H2 Image Parity Error] source=${model.sourceImageCount}, renderedModel=${paginatedImgCount}`);
    }
    return {
      close: () => shell.root.querySelector('[data-oe="back"]')?.click(),
      getBytes: doSaveBytes,
      isDirty: () => dirty,
      getPageCount: () => pageCount,
      getScrollPos: () => ({ top: vp.scrollTop, left: vp.scrollLeft, zoom }),
      setScrollPos: (pos) => { if (!pos) return; if (pos.zoom && pz) pz.setScale(pos.zoom); vp.scrollTop = pos.top || 0; vp.scrollLeft = pos.left || 0; }
    };
  }

  window.OFFICE_WORD_EDITOR = { enter: enterWordEditor, parseDocxModel, serializeDocxModel };
})();

