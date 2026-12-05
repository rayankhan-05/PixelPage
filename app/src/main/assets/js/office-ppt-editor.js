/**
 * PixelPage WPS-Style PowerPoint (.pptx) Editor
 * Preserves OOXML theme colors, slideMasters, slideLayouts, placeholders, group transforms,
 * bodyPr insets/anchor/normAutofit, multi-run formatting, and run-preserving XML writeback.
 * Supports free-space slide centering, shared PinchZoom (25%-400%), inline text editing with
 * keyboard-aware caret scrolling, collapsible filmstrip + prev/next arrows + empty-stage swipe,
 * docked Find & Replace, Speaker Notes, Play/Projection mode, and Trimmed File Menu.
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

  const DEFAULT_THEME = {
    dk1: '#000000', lt1: '#ffffff', dk2: '#1f497d', lt2: '#eeece1',
    accent1: '#4f81bd', accent2: '#c0504d', accent3: '#9bbb59', accent4: '#8064a2', accent5: '#4bacc6', accent6: '#f79646',
    hlink: '#0000ff', folHlink: '#800080',
    mjFont: 'Calibri', mnFont: 'Calibri'
  };

  function resolveZipFile(z, p) {
    const clean = String(p || '').replace(/^\/+/, '');
    if (z.file(clean)) return z.file(clean);
    const low = clean.toLowerCase();
    for (const k of Object.keys(z.files)) if (!z.files[k].dir && k.toLowerCase() === low) return z.files[k];
    return null;
  }

  function resolveRelTarget(basePartPath, target) {
    const cleanTarget = String(target || '').replace(/\\/g, '/');
    if (cleanTarget.startsWith('/')) return cleanTarget.replace(/^\/+/, '');
    const baseDir = basePartPath.includes('/') ? basePartPath.slice(0, basePartPath.lastIndexOf('/')) : '';
    const parts = (baseDir ? baseDir + '/' + cleanTarget : cleanTarget).split('/');
    const out = [];
    for (const seg of parts) {
      if (seg === '..') out.pop();
      else if (seg && seg !== '.') out.push(seg);
    }
    return out.join('/');
  }

  function xmlParse(s) {
    if (!s) return null;
    const d = new DOMParser().parseFromString(String(s).replace(/^\uFEFF/, ''), 'application/xml');
    return d && d.documentElement && d.documentElement.localName !== 'parsererror' ? d : null;
  }

  function applyColorTransforms(hex, clrEl) {
    if (!hex || !clrEl) return hex;
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    let r = parseInt(m[1].slice(0, 2), 16);
    let g = parseInt(m[1].slice(2, 4), 16);
    let b = parseInt(m[1].slice(4, 6), 16);
    for (const mod of clrEl.children) {
      const val = +(mod.getAttribute('val') || 0) / 100000;
      if (mod.localName === 'tint') {
        r = Math.round(r + (255 - r) * (1 - val));
        g = Math.round(g + (255 - g) * (1 - val));
        b = Math.round(b + (255 - b) * (1 - val));
      } else if (mod.localName === 'shade') {
        r = Math.round(r * val);
        g = Math.round(g * val);
        b = Math.round(b * val);
      } else if (mod.localName === 'lumMod') {
        r = Math.min(255, Math.round(r * val));
        g = Math.min(255, Math.round(g * val));
        b = Math.min(255, Math.round(b * val));
      } else if (mod.localName === 'lumOff') {
        const d = Math.round(255 * val);
        r = Math.max(0, Math.min(255, r + d));
        g = Math.max(0, Math.min(255, g + d));
        b = Math.max(0, Math.min(255, b + d));
      }
    }
    const h2 = (v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
    return '#' + h2(r) + h2(g) + h2(b);
  }

  function resolveColorEl(container, theme) {
    if (!container) return '';
    const srgb = c1(container, 'srgbClr') || deep(container, 'srgbClr')[0];
    if (srgb && srgb.getAttribute('val')) {
      return applyColorTransforms('#' + srgb.getAttribute('val'), srgb);
    }
    const sch = c1(container, 'schemeClr') || deep(container, 'schemeClr')[0];
    if (sch && sch.getAttribute('val')) {
      const k = sch.getAttribute('val');
      const alias = k === 'tx1' ? 'dk1' : k === 'bg1' ? 'lt1' : k === 'tx2' ? 'dk2' : k === 'bg2' ? 'lt2' : k;
      const base = theme[alias] || theme[k] || '#111827';
      return applyColorTransforms(base, sch);
    }
    const prstClr = c1(container, 'prstClr') || deep(container, 'prstClr')[0];
    if (prstClr) {
      const v = prstClr.getAttribute('val');
      if (v === 'white') return '#ffffff';
      if (v === 'black') return '#000000';
      if (v === 'red') return '#dc2626';
      if (v === 'blue') return '#2563eb';
    }
    return '';
  }

  function parseThemeDoc(tDoc) {
    const t = { ...DEFAULT_THEME };
    if (!tDoc) return t;
    const clrSch = deep(tDoc.documentElement, 'clrScheme')[0];
    if (clrSch) {
      for (const node of clrSch.children) {
        const val = resolveColorEl(node, DEFAULT_THEME);
        if (val) t[node.localName] = val;
      }
    }
    const mj = deep(tDoc.documentElement, 'majorFont')[0];
    const mn = deep(tDoc.documentElement, 'minorFont')[0];
    const mjLat = mj && c1(mj, 'latin');
    const mnLat = mn && c1(mn, 'latin');
    if (mjLat?.getAttribute('typeface')) t.mjFont = mjLat.getAttribute('typeface');
    if (mnLat?.getAttribute('typeface')) t.mnFont = mnLat.getAttribute('typeface');
    return t;
  }

  function parsePlaceholders(xmlDoc, theme) {
    const map = {};
    if (!xmlDoc) return map;
    const spTree = deep(xmlDoc.documentElement, 'spTree')[0];
    if (!spTree) return map;
    for (const sp of deep(spTree, 'sp')) {
      const ph = deep(sp, 'ph')[0];
      if (!ph) continue;
      const pType = ph.getAttribute('type') || '';
      const pIdx = ph.getAttribute('idx') || '';
      const spPr = c1(sp, 'spPr');
      const xfrm = spPr ? c1(spPr, 'xfrm') : null;
      const off = xfrm ? c1(xfrm, 'off') : null;
      const ext = xfrm ? c1(xfrm, 'ext') : null;
      const box = {
        x: off ? Math.round((+(off.getAttribute('x') || 0)) / 12700) : null,
        y: off ? Math.round((+(off.getAttribute('y') || 0)) / 12700) : null,
        w: ext ? Math.round((+(ext.getAttribute('cx') || 0)) / 12700) : null,
        h: ext ? Math.round((+(ext.getAttribute('cy') || 0)) / 12700) : null,
        defSz: null,
        defBold: /title|ctrTitle/i.test(pType),
        defColor: '',
        defAlign: /ctrTitle/i.test(pType) ? 'center' : ''
      };
      const txBody = c1(sp, 'txBody');
      if (txBody) {
        const defRpr = deep(txBody, 'defRPr')[0];
        if (defRpr) {
          if (defRpr.getAttribute('sz')) box.defSz = Math.round(+defRpr.getAttribute('sz') / 100);
          if (defRpr.getAttribute('b') === '1') box.defBold = true;
          const sf = c1(defRpr, 'solidFill');
          if (sf) box.defColor = resolveColorEl(sf, theme);
        }
        const lvl1 = deep(txBody, 'lvl1pPr')[0];
        if (lvl1?.getAttribute('algn')) {
          const al = lvl1.getAttribute('algn');
          box.defAlign = al === 'ctr' ? 'center' : al === 'r' ? 'right' : al === 'just' ? 'justify' : 'left';
        }
      }
      if (pType && pIdx) map[`${pType}:${pIdx}`] = box;
      if (pType && !map[pType]) map[pType] = box;
      if (pIdx && !map[`idx:${pIdx}`]) map[`idx:${pIdx}`] = box;
    }
    return map;
  }

  function resolveFace(tf, theme) {
    if (!tf) return '';
    if (tf === '+mj-lt' || tf === '+mj-ea') return theme.mjFont || 'Calibri';
    if (tf === '+mn-lt' || tf === '+mn-ea') return theme.mnFont || 'Calibri';
    return tf;
  }

  async function parsePptxDeck(rawBytes) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const z = await JSZip.loadAsync(rawBytes);
    const rd = async (p) => { const f = resolveZipFile(z, p); return f ? f.async('string') : null; };
    const rb = async (p) => { const f = resolveZipFile(z, p); return f ? f.async('uint8array') : null; };

    const presXml = await rd('ppt/presentation.xml');
    const presDoc = xmlParse(presXml);
    const sldSz = presDoc ? c1(presDoc.documentElement, 'sldSz') : null;
    const slideW = Math.round((+(sldSz?.getAttribute('cx') || 12192000)) / 12700);
    const slideH = Math.round((+(sldSz?.getAttribute('cy') || 6858000)) / 12700);

    const presRels = xmlParse(await rd('ppt/_rels/presentation.xml.rels'));
    const relMap = {};
    if (presRels) {
      for (const r of deep(presRels.documentElement, 'Relationship')) {
        const t = resolveRelTarget('ppt/presentation.xml', r.getAttribute('Target'));
        relMap[r.getAttribute('Id')] = t;
      }
    }

    // Parse default theme (ppt/theme/theme1.xml or first theme)
    let theme = { ...DEFAULT_THEME };
    const themePath = Object.keys(z.files).find((k) => /^ppt\/theme\/theme\d+\.xml$/i.test(k));
    if (themePath) {
      const tDoc = xmlParse(await rd(themePath));
      theme = parseThemeDoc(tDoc);
    }

    const phCache = {};
    const bgCache = {};
    const decorCache = {};
    const mediaUrlCache = {};
    const uid = () => 'o_' + Math.random().toString(36).slice(2, 9);

    const parsePartShapes = async (doc, partPath, relsMap, phLookup, onlyNonPh = false) => {
      const list = [];
      if (!doc) return list;
      const spTree = deep(doc.documentElement, 'spTree')[0];
      if (!spTree) return list;
      let shapeSerial = 0;

      const walk = async (treeNode, grpXf) => {
        if (!treeNode) return;
        for (const node of treeNode.children) {
          const tag = node.localName;
          if (tag === 'grpSp') {
            const grpPr = c1(node, 'grpSpPr');
            const gXfrm = grpPr ? c1(grpPr, 'xfrm') : null;
            let nextXf = grpXf;
            if (gXfrm) {
              const gOff = c1(gXfrm, 'off'), gExt = c1(gXfrm, 'ext');
              const chOff = c1(gXfrm, 'chOff'), chExt = c1(gXfrm, 'chExt');
              const ox = +(gOff?.getAttribute('x') || 0), oy = +(gOff?.getAttribute('y') || 0);
              const ow = +(gExt?.getAttribute('cx') || 1), oh = +(gExt?.getAttribute('cy') || 1);
              const cx0 = +(chOff?.getAttribute('x') || 0), cy0 = +(chOff?.getAttribute('y') || 0);
              const cw0 = Math.max(1, +(chExt?.getAttribute('cx') || ow));
              const ch0 = Math.max(1, +(chExt?.getAttribute('cy') || oh));
              nextXf = { ox, oy, sx: ow / cw0, sy: oh / ch0, cx0, cy0, parent: grpXf };
            }
            await walk(node, nextXf);
            continue;
          }
          if (tag !== 'sp' && tag !== 'pic' && tag !== 'graphicFrame') continue;

          const ph = deep(node, 'ph')[0];
          if (onlyNonPh && ph) continue;

          const spPr = c1(node, 'spPr');
          const xfrm = (spPr && c1(spPr, 'xfrm')) || c1(node, 'xfrm') || deep(node, 'xfrm')[0];
          const off = xfrm ? c1(xfrm, 'off') : null;
          const ext = xfrm ? c1(xfrm, 'ext') : null;
          const pType = ph?.getAttribute('type') || '';
          const pIdx = ph?.getAttribute('idx') || '';
          const phDef = (ph && phLookup && (phLookup[`${pType}:${pIdx}`] || phLookup[pType] || phLookup[`idx:${pIdx}`])) || null;

          let rawX = off ? +(off.getAttribute('x') || 0) : null;
          let rawY = off ? +(off.getAttribute('y') || 0) : null;
          let rawW = ext ? +(ext.getAttribute('cx') || 0) : null;
          let rawH = ext ? +(ext.getAttribute('cy') || 0) : null;
          let g = grpXf;
          while (g && rawX != null && rawY != null) {
            rawX = g.ox + (rawX - g.cx0) * g.sx;
            rawY = g.oy + (rawY - g.cy0) * g.sy;
            if (rawW != null) rawW *= g.sx;
            if (rawH != null) rawH *= g.sy;
            g = g.parent;
          }
          const x = rawX != null ? Math.round(rawX / 12700) : (phDef?.x ?? 48);
          const y = rawY != null ? Math.round(rawY / 12700) : (phDef?.y ?? 48);
          const w = rawW != null && rawW > 0 ? Math.max(20, Math.round(rawW / 12700)) : (phDef?.w ?? 240);
          const h = rawH != null && rawH > 0 ? Math.max(16, Math.round(rawH / 12700)) : (phDef?.h ?? 80);
          const rotAttr = xfrm ? xfrm.getAttribute('rot') : null;
          const angle = rotAttr ? Math.round(+rotAttr / 60000) : 0;

          if (tag === 'pic') {
            const bl = deep(node, 'blip')[0];
            const rid = bl && (bl.getAttribute('r:embed') || bl.getAttribute('embed'));
            const mPath = rid && relsMap ? relsMap[rid] : '';
            let dataUrl = '';
            if (mPath) {
              if (!mediaUrlCache[mPath]) {
                const by = await rb(mPath);
                if (by) {
                  const extN = mPath.split('.').pop().toLowerCase();
                  const mime = extN === 'png' ? 'image/png' : (extN === 'svg' ? 'image/svg+xml' : 'image/jpeg');
                  mediaUrlCache[mPath] = { dataUrl: URL.createObjectURL(new Blob([by], { type: mime })), bytes: by, mime };
                }
              }
              dataUrl = mediaUrlCache[mPath]?.dataUrl || '';
            }
            const bf = c1(node, 'blipFill');
            const sr = bf && c1(bf, 'srcRect');
            const crop = sr ? {
              l: +(sr.getAttribute('l') || 0) / 100000,
              t: +(sr.getAttribute('t') || 0) / 100000,
              r: +(sr.getAttribute('r') || 0) / 100000,
              b: +(sr.getAttribute('b') || 0) / 100000
            } : { l: 0, t: 0, r: 0, b: 0 };
            const amf = bl && deep(bl, 'alphaModFix')[0];
            const opacity = amf && amf.getAttribute('amt') != null ? Math.max(0.05, Math.min(1, +amf.getAttribute('amt') / 100000)) : 1;
            const flipH = xfrm?.getAttribute('flipH') === '1';
            const flipV = xfrm?.getAttribute('flipV') === '1';
            const serial = shapeSerial++;
            list.push({
              id: uid(), kind: 'image', origIdx: onlyNonPh ? undefined : serial, x, y, w, h, angle,
              origW: w, origH: h, lockAspect: true, flipH, flipV, crop, opacity,
              rid, mPath, dataUrl, phType: pType
            });
            continue;
          }

          if (tag === 'graphicFrame') {
            const tbl = deep(node, 'tbl')[0];
            if (tbl) {
              const rows = ch(tbl, 'tr').map((tr) =>
                ch(tr, 'tc').map((tc) => deep(tc, 't').map((t) => t.textContent).join(''))
              );
              const tableText = rows.map((r) => r.join(' | ')).join('\n');
              const serial = shapeSerial++;
              list.push({ id: uid(), kind: 'table', origIdx: onlyNonPh ? undefined : serial, x, y, w, h, angle, fill: '', stroke: '#cbd5e1', rows, text: tableText, fontSize: 12, color: '#111827' });
            }
            continue;
          }

          const serial = shapeSerial++;
          const prst = (spPr && c1(spPr, 'prstGeom')?.getAttribute('prst')) || 'rect';
          let fill = '';
          const sf = spPr && c1(spPr, 'solidFill');
          if (sf) fill = resolveColorEl(sf, theme);
          else if (spPr && c1(spPr, 'gradFill')) {
            const gs = deep(c1(spPr, 'gradFill'), 'gs')[0];
            if (gs) fill = resolveColorEl(gs, theme);
          }

          let stroke = '', strokeW = 1.5;
          const ln = spPr && c1(spPr, 'ln');
          if (ln && !c1(ln, 'noFill')) {
            const lnSf = c1(ln, 'solidFill');
            if (lnSf) {
              stroke = resolveColorEl(lnSf, theme);
              if (ln.getAttribute('w')) strokeW = Math.max(0.75, Math.min(6, (+ln.getAttribute('w')) / 12700));
            }
          }

          const txBody = c1(node, 'txBody');
          const bodyPr = txBody ? c1(txBody, 'bodyPr') : null;
          const insL = bodyPr?.getAttribute('lIns') != null ? Math.round((+bodyPr.getAttribute('lIns')) / 12700) : 7;
          const insT = bodyPr?.getAttribute('tIns') != null ? Math.round((+bodyPr.getAttribute('tIns')) / 12700) : 4;
          const insR = bodyPr?.getAttribute('rIns') != null ? Math.round((+bodyPr.getAttribute('rIns')) / 12700) : 7;
          const insB = bodyPr?.getAttribute('bIns') != null ? Math.round((+bodyPr.getAttribute('bIns')) / 12700) : 4;
          const anchorAttr = bodyPr?.getAttribute('anchor') || 't';
          const vAlign = anchorAttr === 'ctr' ? 'center' : (anchorAttr === 'b' ? 'flex-end' : 'flex-start');
          const normAf = bodyPr ? c1(bodyPr, 'normAutofit') : null;
          const fontScale = normAf?.getAttribute('fontScale') ? (+normAf.getAttribute('fontScale') / 100000) : 1;
          const lnRed = normAf?.getAttribute('lnSpcReduction') ? (+normAf.getAttribute('lnSpcReduction') / 100000) : 0;

          const paragraphs = [];
          const pEls = txBody ? ch(txBody, 'p') : [];
          for (const pEl of pEls) {
            const ppr = c1(pEl, 'pPr');
            const al = ppr?.getAttribute('algn') || '';
            const pAlign = al === 'ctr' ? 'center' : al === 'r' ? 'right' : al === 'just' ? 'justify' : (phDef?.defAlign || 'left');
            const buChar = ppr && c1(ppr, 'buChar')?.getAttribute('char');
            const hasBu = ppr && !c1(ppr, 'buNone') && (buChar || c1(ppr, 'buAutoNum'));
            const bullet = buChar ? buChar + ' ' : (hasBu ? '• ' : '');
            const runs = [];
            for (const pChild of pEl.children) {
              if (pChild.localName === 'br') { runs.push({ text: '\n', br: true }); continue; }
              if (pChild.localName !== 'r' && pChild.localName !== 'fld') continue;
              const rpr = c1(pChild, 'rPr');
              const tNode = c1(pChild, 't');
              const txt = tNode ? tNode.textContent : '';
              const baseSz = rpr?.getAttribute('sz') ? (+rpr.getAttribute('sz') / 100) : (phDef?.defSz || 18);
              const sz = Math.max(7, Math.round(baseSz * fontScale * 10) / 10);
              const b = rpr?.getAttribute('b') != null ? rpr.getAttribute('b') === '1' : !!phDef?.defBold;
              const it = rpr?.getAttribute('i') === '1';
              const u = !!(rpr?.getAttribute('u') && rpr.getAttribute('u') !== 'none');
              const sfRun = rpr && c1(rpr, 'solidFill');
              const rCol = (sfRun ? resolveColorEl(sfRun, theme) : '') || phDef?.defColor || '#111827';
              const lat = rpr && c1(rpr, 'latin');
              const fName = resolveFace(lat?.getAttribute('typeface'), theme) || theme.mnFont || 'Calibri';
              runs.push({ text: txt, fontSize: sz, bold: b, italic: it, underline: u, color: rCol, fontName: fName });
            }
            if (!runs.length) {
              const eRpr = c1(pEl, 'endParaRPr');
              const baseSz = eRpr?.getAttribute('sz') ? (+eRpr.getAttribute('sz') / 100) : (phDef?.defSz || 16);
              runs.push({ text: '', fontSize: Math.round(baseSz * fontScale), bold: !!phDef?.defBold, italic: false, underline: false, color: phDef?.defColor || '#111827', fontName: theme.mnFont || 'Calibri' });
            }
            paragraphs.push({ align: pAlign, bullet, runs });
          }

          const flatText = paragraphs.map((p) => (p.bullet || '') + p.runs.map((r) => r.text).join('')).join('\n');
          const rFirst = paragraphs.find((p) => p.runs.length)?.runs[0] || {};
          const fullSlideBg = !ph && !flatText.trim() && x <= 8 && y <= 8 && w >= slideW * 0.92 && h >= slideH * 0.92;
          list.push({
            id: uid(),
            kind: 'shape',
            origIdx: onlyNonPh ? undefined : serial,
            hasTxBody: !!txBody,
            isBgShape: fullSlideBg,
            phType: pType,
            prst,
            x, y, w, h, angle,
            fill,
            stroke,
            strokeW,
            insL, insT, insR, insB,
            vAlign,
            lnSpc: Math.max(1.0, 1.18 * (1 - lnRed)),
            paragraphs,
            text: flatText,
            fontSize: rFirst.fontSize || phDef?.defSz || 18,
            bold: !!rFirst.bold,
            italic: !!rFirst.italic,
            color: rFirst.color || phDef?.defColor || '#111827',
            align: paragraphs[0]?.align || 'left',
            animation: ''
          });
        }
      };
      await walk(spTree, null);
      return list;
    };

    const loadPartRels = async (partPath) => {
      const rp = partPath.replace(/\/([^/]+)$/, '/_rels/$1.rels');
      const rDoc = xmlParse(await rd(rp));
      const m = {};
      if (rDoc) {
        for (const r of deep(rDoc.documentElement, 'Relationship')) {
          m[r.getAttribute('Id')] = resolveRelTarget(partPath, r.getAttribute('Target'));
        }
      }
      return m;
    };

    const loadXmlWithPh = async (partPath) => {
      if (!partPath) return { ph: {}, bg: '', decorObjs: [], name: '' };
      if (phCache[partPath]) return { ph: phCache[partPath], bg: bgCache[partPath] || '', decorObjs: decorCache[partPath] || [], name: '' };
      const doc = xmlParse(await rd(partPath));
      const ph = parsePlaceholders(doc, theme);
      let bg = '';
      const bgEl = doc ? deep(doc.documentElement, 'bg')[0] : null;
      if (bgEl) bg = resolveColorEl(c1(bgEl, 'bgPr') || bgEl, theme);
      const partRels = await loadPartRels(partPath);
      const decorObjs = await parsePartShapes(doc, partPath, partRels, ph, true);
      const cSld = doc ? deep(doc.documentElement, 'cSld')[0] : null;
      const name = cSld?.getAttribute('name') || '';
      phCache[partPath] = ph;
      bgCache[partPath] = bg;
      decorCache[partPath] = decorObjs;
      return { ph, bg, decorObjs, name };
    };

    const masterInfoGlobal = { bg: '#ffffff', name: 'Master 1', decorObjs: [] };
    const masterPathAny = Object.keys(z.files).find((k) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/i.test(k));
    if (masterPathAny) {
      const mInfo = await loadXmlWithPh(masterPathAny);
      if (mInfo.bg) masterInfoGlobal.bg = mInfo.bg;
      if (mInfo.name) masterInfoGlobal.name = mInfo.name;
      if (mInfo.decorObjs) masterInfoGlobal.decorObjs = mInfo.decorObjs;
    }
    const layoutList = [];
    for (const lp of Object.keys(z.files).filter((k) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(k)).sort((a, b) => (+a.match(/\d+/)[0]) - (+b.match(/\d+/)[0]))) {
      const lDoc = xmlParse(await rd(lp));
      const cSld = lDoc ? deep(lDoc.documentElement, 'cSld')[0] : null;
      const lName = cSld?.getAttribute('name') || lp.split('/').pop().replace('.xml', '');
      const info = await loadXmlWithPh(lp);
      const combinedDecor = [...(masterInfoGlobal.decorObjs || []), ...(info.decorObjs || [])];
      layoutList.push({
        path: lp,
        relTarget: '../slideLayouts/' + lp.split('/').pop(),
        name: lName,
        bg: info.bg || masterInfoGlobal.bg,
        ph: info.ph,
        decorObjs: combinedDecor
      });
    }

    const slidePaths = [];
    if (presDoc) {
      for (const sldId of deep(presDoc.documentElement, 'sldId')) {
        const rid = sldId.getAttribute('r:id') || sldId.getAttribute('id');
        if (rid && relMap[rid]) slidePaths.push(relMap[rid]);
      }
    }
    if (!slidePaths.length) {
      Object.keys(z.files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => (+a.match(/\d+/)[0]) - (+b.match(/\d+/)[0]))
        .forEach((p) => slidePaths.push(p));
    }

    const slides = [];

    for (let si = 0; si < slidePaths.length; si++) {
      const sPath = slidePaths[si];
      const sDoc = xmlParse(await rd(sPath));
      const sRelPath = sPath.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
      const sRelRaw = await rd(sRelPath);
      const sRelDoc = xmlParse(sRelRaw);
      const sRels = {};
      let notePath = '', layoutPath = '';
      if (sRelDoc) {
        for (const r of deep(sRelDoc.documentElement, 'Relationship')) {
          const rid = r.getAttribute('Id');
          const type = r.getAttribute('Type') || '';
          const resolved = resolveRelTarget(sPath, r.getAttribute('Target'));
          sRels[rid] = resolved;
          if (/notesSlide/i.test(type)) notePath = resolved;
          if (/slideLayout/i.test(type)) layoutPath = resolved;
        }
      }

      // Resolve layout + master placeholders and fallback background
      let masterPath = '';
      if (layoutPath) {
        const lRelDoc = xmlParse(await rd(layoutPath.replace('ppt/slideLayouts/', 'ppt/slideLayouts/_rels/') + '.rels'));
        if (lRelDoc) {
          for (const r of deep(lRelDoc.documentElement, 'Relationship')) {
            if (/slideMaster/i.test(r.getAttribute('Type') || '')) {
              masterPath = resolveRelTarget(layoutPath, r.getAttribute('Target'));
              break;
            }
          }
        }
      }
      const mergePhMap = (baseMap, overMap) => {
        const out = {};
        const keys = new Set([...Object.keys(baseMap || {}), ...Object.keys(overMap || {})]);
        for (const k of keys) {
          const b = baseMap?.[k] || {};
          const o = overMap?.[k] || {};
          out[k] = {
            x: o.x != null ? o.x : b.x ?? null,
            y: o.y != null ? o.y : b.y ?? null,
            w: o.w != null ? o.w : b.w ?? null,
            h: o.h != null ? o.h : b.h ?? null,
            defSz: o.defSz != null ? o.defSz : b.defSz ?? null,
            defBold: o.defBold || b.defBold || false,
            defColor: o.defColor || b.defColor || '',
            defAlign: o.defAlign || b.defAlign || ''
          };
        }
        return out;
      };
      const layoutInfo = await loadXmlWithPh(layoutPath);
      const masterInfo = await loadXmlWithPh(masterPath);
      const mergedPh = mergePhMap(masterInfo.ph, layoutInfo.ph);

      let notes = '';
      if (notePath) {
        const nDoc = xmlParse(await rd(notePath));
        if (nDoc) {
          notes = deep(nDoc.documentElement, 'p').map((p) => deep(p, 't').map((t) => t.textContent).join('')).filter(Boolean).join('\n');
        }
      }

      let bgColor = '#ffffff';
      const bgEl = sDoc ? deep(sDoc.documentElement, 'bg')[0] : null;
      const resolvedSlideBg = bgEl ? resolveColorEl(c1(bgEl, 'bgPr') || bgEl, theme) : '';
      if (resolvedSlideBg) bgColor = resolvedSlideBg;
      else if (layoutInfo.bg) bgColor = layoutInfo.bg;
      else if (masterInfo.bg) bgColor = masterInfo.bg;

      const objects = await parsePartShapes(sDoc, sPath, sRels, mergedPh, false);
      const showMasterSp = sDoc?.documentElement?.getAttribute('showMasterSp') !== '0';

      const isHidden = !!(sDoc?.documentElement?.getAttribute('show') === '0');
      const sXmlOrig = sDoc ? new XMLSerializer().serializeToString(sDoc) : '';
      slides.push({ id: uid(), origPath: sPath, origXml: sXmlOrig, origRelXml: sRelRaw || '', layoutPath, showMasterSp, notePath, hidden: isHidden, bgColor, origBgColor: bgColor, transition: 'none', objects, notes });
    }

    if (!slides.length) {
      slides.push({
        id: uid(), origPath: null, origXml: '', origRelXml: '', layoutPath: layoutList[0]?.path || '', showMasterSp: true, hidden: false, bgColor: masterInfoGlobal.bg || '#ffffff', origBgColor: masterInfoGlobal.bg || '#ffffff', transition: 'none', notes: '',
        objects: [{ id: uid(), kind: 'shape', prst: 'rect', x: 60, y: 80, w: slideW - 120, h: 120, angle: 0, fill: '', stroke: '', insL: 7, insT: 4, insR: 7, insB: 4, vAlign: 'center', lnSpc: 1.15, paragraphs: [{ align: 'center', bullet: '', runs: [{ text: 'Double-tap to add text', fontSize: 28, bold: true, italic: false, underline: false, color: theme.dk1 || '#0f172a', fontName: theme.mjFont || 'Calibri' }] }], text: 'Double-tap to add text', fontSize: 28, bold: true, italic: false, color: theme.dk1 || '#0f172a', align: 'center', animation: '' }]
      });
    }

    return {
      zip: z,
      slideW,
      slideH,
      theme,
      masterBg: masterInfoGlobal.bg || '#ffffff',
      masterName: masterInfoGlobal.name || 'Master 1',
      masterDecorObjs: masterInfoGlobal.decorObjs || [],
      layouts: layoutList,
      slides
    };
  }

  function applyShapeToOriginalXml(spNode, o, doc) {
    if (!spNode || !o) return;
    const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
    const spPr = c1(spNode, 'spPr');
    if (spPr) {
      const xfrm = c1(spPr, 'xfrm');
      if (xfrm) {
        const off = c1(xfrm, 'off'), ext = c1(xfrm, 'ext');
        if (off) { off.setAttribute('x', Math.round(o.x * 12700)); off.setAttribute('y', Math.round(o.y * 12700)); }
        if (ext) { ext.setAttribute('cx', Math.round(o.w * 12700)); ext.setAttribute('cy', Math.round(o.h * 12700)); }
        if (o.angle) xfrm.setAttribute('rot', Math.round(o.angle * 60000));
        else xfrm.removeAttribute('rot');
        if (o.flipH) xfrm.setAttribute('flipH', '1');
        else xfrm.removeAttribute('flipH');
        if (o.flipV) xfrm.setAttribute('flipV', '1');
        else xfrm.removeAttribute('flipV');
      }
    }
    if (o.kind === 'image' && doc) {
      const bf = c1(spNode, 'blipFill');
      if (bf) {
        const bl = c1(bf, 'blip');
        if (bl) {
          if (o.rid) bl.setAttribute('r:embed', o.rid);
          let amf = deep(bl, 'alphaModFix')[0];
          if (o.opacity != null && o.opacity < 0.999) {
            if (!amf) { amf = doc.createElementNS(A_NS, 'a:alphaModFix'); bl.appendChild(amf); }
            amf.setAttribute('amt', String(Math.round(o.opacity * 100000)));
          } else if (amf) {
            amf.remove();
          }
        }
        let sr = c1(bf, 'srcRect');
        const c = o.crop;
        const hasCrop = c && (c.l > 0.001 || c.t > 0.001 || c.r > 0.001 || c.b > 0.001);
        if (hasCrop) {
          if (!sr) {
            sr = doc.createElementNS(A_NS, 'a:srcRect');
            const stretch = c1(bf, 'stretch');
            if (stretch) bf.insertBefore(sr, stretch);
            else bf.appendChild(sr);
          }
          ['l', 't', 'r', 'b'].forEach((k) => {
            if ((c[k] || 0) > 0.001) sr.setAttribute(k, String(Math.round(c[k] * 100000)));
            else sr.removeAttribute(k);
          });
        } else if (sr) {
          sr.remove();
        }
      }
    }
    let txBody = c1(spNode, 'txBody');
    if (!txBody && o.kind === 'shape' && o.text && doc) {
      txBody = doc.createElementNS('http://schemas.openxmlformats.org/presentationml/2006/main', 'p:txBody');
      txBody.appendChild(doc.createElementNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'a:bodyPr'));
      txBody.appendChild(doc.createElementNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'a:lstStyle'));
      spNode.appendChild(txBody);
    }
    if (txBody && o.kind === 'shape') {
      const pEls = ch(txBody, 'p');
      const lines = (Array.isArray(o.paragraphs) && o.paragraphs.length)
        ? o.paragraphs.map((p) => (p.bullet ? p.bullet : '') + p.runs.map((r) => r.text).join(''))
        : String(o.text || '').split(/\r?\n/);

      // Update existing paragraphs/runs in-place preserving <a:rPr> & <a:pPr>
      const templateP = pEls[0];
      for (let pi = 0; pi < Math.max(pEls.length, lines.length); pi++) {
        if (pi >= lines.length) {
          pEls[pi].remove();
          continue;
        }
        let pNode = pEls[pi];
        if (!pNode && templateP) {
          pNode = templateP.cloneNode(true);
          txBody.appendChild(pNode);
        } else if (!pNode && doc) {
          pNode = doc.createElementNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'a:p');
          txBody.appendChild(pNode);
        }
        if (!pNode) continue;
        const pObj = o.paragraphs && o.paragraphs[pi];
        const rawLine = pObj ? pObj.runs.map((r) => r.text).join('') : lines[pi];
        const rEls = ch(pNode, 'r');
        if (pObj && pObj.runs && rEls.length === pObj.runs.length && rEls.length > 0) {
          rEls.forEach((rn, ri) => {
            const tEl = c1(rn, 't');
            if (tEl) tEl.textContent = pObj.runs[ri].text || '';
          });
        } else if (rEls.length > 0) {
          const firstT = c1(rEls[0], 't');
          if (firstT) firstT.textContent = rawLine;
          for (let ri = 1; ri < rEls.length; ri++) rEls[ri].remove();
        } else if (doc) {
          const rNew = doc.createElementNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'a:r');
          const tNew = doc.createElementNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'a:t');
          tNew.textContent = rawLine;
          rNew.appendChild(tNew);
          pNode.insertBefore(rNew, c1(pNode, 'endParaRPr'));
        }
      }
    }
  }

  async function serializePptxDeck(deck) {
    const z = deck.zip;
    let maxRid = 40;
    const presRelsFile = resolveZipFile(z, 'ppt/_rels/presentation.xml.rels');
    const keptRels = [];
    let masterRid = '';
    if (presRelsFile) {
      const prDoc = xmlParse(await presRelsFile.async('string'));
      if (prDoc) {
        for (const r of deep(prDoc.documentElement, 'Relationship')) {
          const t = r.getAttribute('Type') || '';
          const id = r.getAttribute('Id') || '';
          const m = /^rId(\d+)$/.exec(id);
          if (m) maxRid = Math.max(maxRid, +m[1]);
          if (/\/slideMaster$/i.test(t) && !masterRid) masterRid = id;
          if (!/\/slide$/i.test(t)) keptRels.push(new XMLSerializer().serializeToString(r));
        }
      }
    }

    // Remove old slide / notes XML and rels so deleted slides leave zero orphans
    for (const k of Object.keys(z.files)) {
      if (/^ppt\/(slides\/(_rels\/)?slide\d+\.xml(\.rels)?|notesSlides\/(_rels\/)?notesSlide\d+\.xml(\.rels)?)$/i.test(k)) {
        z.remove(k);
      }
    }

    let sldIdListXml = '';
    let slideRelEntries = '';
    const ctOverrides = [];
    const claimedMedia = new Set();

    for (let i = 0; i < deck.slides.length; i++) {
      const s = deck.slides[i];
      const sNum = i + 1;
      const sPath = `ppt/slides/slide${sNum}.xml`;
      maxRid++;
      const rid = `rId${maxRid}`;
      sldIdListXml += `<p:sldId id="${256 + sNum}" r:id="${rid}"/>`;
      slideRelEntries += `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${sNum}.xml"/>`;
      ctOverrides.push(`<Override PartName="/${sPath}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);

      const sRels = [];
      const fallbackLayout = s.layoutPath ? ('../' + s.layoutPath.replace(/^ppt\//i, '')) : '../slideLayouts/slideLayout1.xml';
      const layRel = `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="${xesc(fallbackLayout)}"/>`;
      const relSourceXml = s.origRelXml || (s.origPath ? (await resolveZipFile(z, s.origPath.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels')?.async('string')) : '');
      const ridRemap = {};
      if (relSourceXml) {
        const srDoc = xmlParse(relSourceXml);
        if (srDoc) {
          for (const r of deep(srDoc.documentElement, 'Relationship')) {
            const tp = r.getAttribute('Type') || '';
            const oldRid = r.getAttribute('Id') || '';
            const oldTgt = r.getAttribute('Target') || '';
            const mRidN = /^rId(\d+)$/.exec(oldRid);
            if (mRidN) maxRid = Math.max(maxRid, +mRidN[1]);
            if (/slideLayout|theme/i.test(tp)) {
              const resT = resolveRelTarget(s.origPath || 'ppt/slides/slide1.xml', oldTgt);
              if (!resT || resolveZipFile(z, resT)) sRels.push(new XMLSerializer().serializeToString(r));
            } else if (/image/i.test(tp)) {
              const resM = resolveRelTarget(s.origPath || 'ppt/slides/slide1.xml', oldTgt);
              const mf = resM && resolveZipFile(z, resM);
              if (mf) {
                if (!claimedMedia.has(resM)) {
                  claimedMedia.add(resM);
                  sRels.push(new XMLSerializer().serializeToString(r));
                } else {
                  // Duplicated slide image: give unique file name & unique rId
                  const by = await mf.async('uint8array');
                  maxRid++;
                  const newId = `rId${maxRid}`;
                  const extN = resM.split('.').pop().toLowerCase() || 'png';
                  const newMPath = `ppt/media/dup_${sNum}_${maxRid}.${extN}`;
                  z.file(newMPath, by);
                  claimedMedia.add(newMPath);
                  ridRemap[oldRid] = newId;
                  sRels.push(`<Relationship Id="${newId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${newMPath.split('/').pop()}"/>`);
                }
              }
            }
          }
        }
      }
      // Also ensure non-origXml or copied image objects pointing to o.mPath have valid rels
      for (const o of s.objects) {
        if (o.kind === 'image' && o.mPath && !o._newBytes) {
          if (o.rid && ridRemap[o.rid]) o.rid = ridRemap[o.rid];
          else if (!s.origXml && o.mPath) {
            const mf = resolveZipFile(z, o.mPath);
            if (mf) {
              const by = await mf.async('uint8array');
              maxRid++;
              const newId = `rIdM${maxRid}`;
              const extN = o.mPath.split('.').pop().toLowerCase() || 'png';
              const newMPath = `ppt/media/dup_${sNum}_${maxRid}.${extN}`;
              z.file(newMPath, by);
              claimedMedia.add(newMPath);
              o.rid = newId;
              o.mPath = newMPath;
              sRels.push(`<Relationship Id="${newId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${newMPath.split('/').pop()}"/>`);
            }
          }
        }
      }
      if (!sRels.some((x) => /slideLayout/i.test(x))) sRels.unshift(layRel);

      let noteRelXml = '';
      if (s.notes && s.notes.trim()) {
        const nPath = `ppt/notesSlides/notesSlide${sNum}.xml`;
        noteRelXml = `<Relationship Id="rIdN${sNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${sNum}.xml"/>`;
        ctOverrides.push(`<Override PartName="/${nPath}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
        z.file(nPath, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${s.notes.split(/\r?\n/).map((ln) => `<a:p><a:r><a:t>${xesc(ln)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp></p:spTree></p:cSld></p:notes>`);
      }

      // F8 Run-preserving XML writeback when origXml exists!
      const origDoc = s.origXml ? xmlParse(s.origXml) : null;
      if (origDoc) {
        const origNodes = [];
        const walkOrig = (tn) => {
          if (!tn) return;
          for (const nd of tn.children) {
            if (nd.localName === 'grpSp') walkOrig(nd);
            else if (nd.localName === 'sp' || nd.localName === 'pic' || nd.localName === 'graphicFrame') origNodes.push(nd);
          }
        };
        walkOrig(deep(origDoc.documentElement, 'spTree')[0]);
        const spTree = deep(origDoc.documentElement, 'spTree')[0];
        const keptOrigSet = new Set();

        const orderedNodes = [];
        for (let oi = 0; oi < s.objects.length; oi++) {
          const o = s.objects[oi];
          if (o.kind === 'image' && o._newBytes && !o._written && o.origIdx != null) {
            maxRid++;
            const nr = maxRid;
            const ridImg = 'rIdM' + nr;
            const ext = o.mime === 'image/png' ? 'png' : 'jpg';
            const mPath = `ppt/media/pp_${Date.now()}_${nr}.${ext}`;
            z.file(mPath, o._newBytes);
            o.rid = ridImg; o.mPath = mPath; o._written = true;
            sRels.push(`<Relationship Id="${ridImg}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mPath.split('/').pop()}"/>`);
          }
          if (typeof o.origIdx === 'number' && origNodes[o.origIdx]) {
            keptOrigSet.add(o.origIdx);
            applyShapeToOriginalXml(origNodes[o.origIdx], o, origDoc);
            orderedNodes.push(origNodes[o.origIdx]);
          } else if (spTree) {
            // New object inserted during editing: append clean OOXML node
            const fragXml = buildSingleObjectXml(o, oi + 100, sRels, z, () => ++maxRid);
            if (fragXml) {
              const pFrag = xmlParse(`<p:wrap xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">${fragXml}</p:wrap>`);
              if (pFrag && pFrag.documentElement.firstElementChild) {
                const imported = origDoc.importNode(pFrag.documentElement.firstElementChild, true);
                spTree.appendChild(imported);
                orderedNodes.push(imported);
              }
            }
          }
        }
        origNodes.forEach((nd, idx) => { if (!keptOrigSet.has(idx)) nd.remove(); });
        if (spTree && orderedNodes.length > 1) {
          for (const nd of orderedNodes) {
            if (nd.parentNode === spTree) spTree.appendChild(nd);
          }
        }
        if (s.bgColor !== s.origBgColor) {
          const cSld = deep(origDoc.documentElement, 'cSld')[0];
          const oldBg = cSld && c1(cSld, 'bg');
          if (oldBg) oldBg.remove();
          if (s.bgColor && cSld) {
            const bFrag = xmlParse(`<p:bg xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:bgPr><a:solidFill><a:srgbClr val="${s.bgColor.replace('#', '').toUpperCase()}"/></a:solidFill></p:bgPr></p:bg>`);
            if (bFrag) cSld.insertBefore(origDoc.importNode(bFrag.documentElement, true), cSld.firstChild);
          }
        }
        if (s.origXml && Object.keys(ridRemap).length) {
          for (const bl of deep(origDoc.documentElement, 'blip')) {
            const cur = bl.getAttribute('r:embed');
            if (cur && ridRemap[cur]) bl.setAttribute('r:embed', ridRemap[cur]);
          }
        }
        if (s.hidden) origDoc.documentElement.setAttribute('show', '0');
        else origDoc.documentElement.removeAttribute('show');
        z.file(sPath, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + new XMLSerializer().serializeToString(origDoc.documentElement));
      } else {
        const spXml = s.objects.map((o, oi) => buildSingleObjectXml(o, oi + 2, sRels, z, () => ++maxRid)).join('');
        const bgXml = s.bgColor && s.bgColor !== '#ffffff'
          ? `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${s.bgColor.replace('#', '').toUpperCase()}"/></a:solidFill></p:bgPr></p:bg>`
          : '';
        const transXml = s.transition && s.transition !== 'none'
          ? `<p:transition><p:${xesc(s.transition)}/></p:transition>`
          : '';
        z.file(sPath, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"${s.hidden ? ' show="0"' : ''}>
<p:cSld>${bgXml}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${spXml}</p:spTree></p:cSld>${transXml}</p:sld>`);
      }

      const relStr = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sRels.join('')}${noteRelXml}</Relationships>`;
      z.file(`ppt/slides/_rels/slide${sNum}.xml.rels`, relStr);
      s.origPath = sPath;
      s.origRelXml = relStr;
    }

    z.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRelEntries}${keptRels.join('')}</Relationships>`);

    z.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
${masterRid ? `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${xesc(masterRid)}"/></p:sldMasterIdLst>` : ''}
<p:sldIdLst>${sldIdListXml}</p:sldIdLst>
<p:sldSz cx="${Math.round(deck.slideW * 12700)}" cy="${Math.round(deck.slideH * 12700)}" type="screen16x9"/>
<p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);

    // Prune orphaned media parts not referenced by any surviving .rels file
    const liveMedia = new Set();
    for (const rp of Object.keys(z.files).filter((k) => /\.rels$/i.test(k))) {
      const rDoc = xmlParse(await z.file(rp).async('string'));
      if (!rDoc) continue;
      const basePart = rp.replace('/_rels/', '/').replace(/\.rels$/i, '');
      for (const r of deep(rDoc.documentElement, 'Relationship')) {
        const tgt = r.getAttribute('Target') || '';
        const res = resolveRelTarget(basePart, tgt);
        if (res && /^ppt\/media\//i.test(res)) liveMedia.add(res.toLowerCase());
      }
    }
    for (const mk of Object.keys(z.files)) {
      if (/^ppt\/media\//i.test(mk) && !liveMedia.has(mk.toLowerCase())) z.remove(mk);
    }

    const ctFile = resolveZipFile(z, '[Content_Types].xml');
    if (ctFile) {
      let ct = (await ctFile.async('string')).replace(/<Override[^>]+PartName="\/ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml"[^>]*\/>/g, '');
      if (!ct.includes('Extension="png"')) ct = ct.replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>');
      if (!ct.includes('Extension="jpg"')) ct = ct.replace('</Types>', '<Default Extension="jpg" ContentType="image/jpeg"/></Types>');
      if (!ct.includes('Extension="jpeg"')) ct = ct.replace('</Types>', '<Default Extension="jpeg" ContentType="image/jpeg"/></Types>');
      ct = ct.replace('</Types>', ctOverrides.join('') + '</Types>');
      z.file('[Content_Types].xml', ct);
    }

    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  }

  function buildSingleObjectXml(o, idNum, sRels, z, nextRid) {
    const xEmu = Math.round(o.x * 12700), yEmu = Math.round(o.y * 12700);
    const wEmu = Math.round(o.w * 12700), hEmu = Math.round(o.h * 12700);
    const rotAttr = (o.angle ? ` rot="${Math.round(o.angle * 60000)}"` : '') + (o.flipH ? ' flipH="1"' : '') + (o.flipV ? ' flipV="1"' : '');
    if (o.kind === 'image') {
      let ridImg = o.rid;
      if (o._newBytes && !o._written) {
        const nr = nextRid();
        ridImg = 'rIdM' + nr;
        const ext = o.mime === 'image/png' ? 'png' : 'jpg';
        const mPath = `ppt/media/pp_${Date.now()}_${nr}.${ext}`;
        z.file(mPath, o._newBytes);
        o.rid = ridImg; o.mPath = mPath; o._written = true;
        sRels.push(`<Relationship Id="${ridImg}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mPath.split('/').pop()}"/>`);
      }
      if (!ridImg) return '';
      const amfXml = (o.opacity != null && o.opacity < 0.999) ? `<a:alphaModFix amt="${Math.round(o.opacity * 100000)}"/>` : '';
      const c = o.crop;
      const srAttrs = c ? ['l', 't', 'r', 'b'].filter((k) => (c[k] || 0) > 0.001).map((k) => `${k}="${Math.round(c[k] * 100000)}"`).join(' ') : '';
      const srXml = srAttrs ? `<a:srcRect ${srAttrs}/>` : '';
      return `<p:pic><p:nvPicPr><p:cNvPr id="${idNum}" name="Picture ${idNum}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${xesc(ridImg)}">${amfXml}</a:blip>${srXml}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm${rotAttr}><a:off x="${xEmu}" y="${yEmu}"/><a:ext cx="${wEmu}" cy="${hEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    const prst = o.prst || 'rect';
    const algn = o.align === 'center' ? 'ctr' : (o.align === 'right' ? 'r' : 'l');
    const fillXml = o.fill ? `<a:solidFill><a:srgbClr val="${o.fill.replace('#', '').toUpperCase()}"/></a:solidFill>` : '<a:noFill/>';
    const lineXml = o.stroke ? `<a:ln w="12700"><a:solidFill><a:srgbClr val="${o.stroke.replace('#', '').toUpperCase()}"/></a:solidFill></a:ln>` : '';
    const colHex = (o.color || '#111827').replace('#', '').toUpperCase();
    const sz100 = Math.round((o.fontSize || 18) * 100);
    const parasXml = String(o.text || '').split(/\r?\n/).map((line) =>
      `<a:p><a:pPr algn="${algn}"/><a:r><a:rPr sz="${sz100}" b="${o.bold ? 1 : 0}" i="${o.italic ? 1 : 0}"><a:solidFill><a:srgbClr val="${colHex}"/></a:solidFill></a:rPr><a:t>${xesc(line)}</a:t></a:r></a:p>`
    ).join('');
    return `<p:sp><p:nvSpPr><p:cNvPr id="${idNum}" name="Shape ${idNum}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm${rotAttr}><a:off x="${xEmu}" y="${yEmu}"/><a:ext cx="${wEmu}" cy="${hEmu}"/></a:xfrm><a:prstGeom prst="${xesc(prst)}"><a:avLst/></a:prstGeom>${fillXml}${lineXml}</p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${parasXml}</p:txBody></p:sp>`;
  }

  function ensurePptCss() {
    if (document.getElementById('oe-ppt-css')) return;
    const st = document.createElement('style');
    st.id = 'oe-ppt-css';
    st.textContent = `
      .op-stage-wrap{flex:1;min-height:0;overflow:auto;background:#16171b;position:relative;touch-action:pan-x pan-y;padding:0}
      .op-sizer{position:relative;margin:0;min-width:100%;min-height:100%;display:block}
      .op-canvas{position:relative;background:#ffffff;border:0;border-radius:0;overflow:hidden;flex:none;transform-origin:0 0;box-shadow:0 4px 20px rgba(0,0,0,.45)}
      .op-deg-badge{position:absolute;top:14px;right:14px;background:rgba(15,17,22,.92);color:#fff;font-size:13px;font-weight:800;padding:5px 10px;border-radius:10px;z-index:35;pointer-events:none;display:none;box-shadow:0 4px 14px rgba(0,0,0,.45)}
      .op-deg-badge.on{display:block}
      .op-obj{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;user-select:none;will-change:transform}
      .op-obj.bg-obj{pointer-events:none !important;z-index:0 !important}
      .op-obj.sel{outline:1.8px solid #ea580c;outline-offset:1px;z-index:12;touch-action:none}
      .op-obj.msel{outline:2px dashed #fb923c;outline-offset:1px;z-index:12}
      .op-obj .wp-hdl{position:absolute;width:11px;height:11px;border-radius:50%;background:#ffffff;border:2px solid #ea580c;box-sizing:border-box;z-index:25;touch-action:none}
      .op-obj .wp-hdl-nw{top:-5.5px;left:-5.5px;cursor:nwse-resize}
      .op-obj .wp-hdl-n{top:-5.5px;left:50%;transform:translateX(-50%);cursor:ns-resize}
      .op-obj .wp-hdl-ne{top:-5.5px;right:-5.5px;cursor:nesw-resize}
      .op-obj .wp-hdl-e{top:50%;right:-5.5px;transform:translateY(-50%);cursor:ew-resize}
      .op-obj .wp-hdl-se{bottom:-5.5px;right:-5.5px;cursor:nwse-resize}
      .op-obj .wp-hdl-s{bottom:-5.5px;left:50%;transform:translateX(-50%);cursor:ns-resize}
      .op-obj .wp-hdl-sw{bottom:-5.5px;left:-5.5px;cursor:nesw-resize}
      .op-obj .wp-hdl-w{top:50%;left:-5.5px;transform:translateY(-50%);cursor:ew-resize}
      .op-obj .wp-hdl-stem{position:absolute;left:50%;top:-19px;width:1.5px;height:14px;transform:translateX(-50%);background:#ea580c;pointer-events:none;z-index:24}
      .op-obj .wp-hdl-rot{position:absolute;left:50%;top:-31px;width:14px;height:14px;transform:translateX(-50%);border-radius:50%;background:#ffffff;border:2px solid #ea580c;box-shadow:0 2px 6px rgba(0,0,0,.45);cursor:grab;z-index:25;touch-action:none}
      .op-img-clip{width:100%;height:100%;overflow:hidden;position:relative;pointer-events:none}
      .op-crop-hd{position:absolute;background:#ea580c;border:1.5px solid #fff;border-radius:3px;z-index:26;touch-action:none}
      .op-crop-hd.n,.op-crop-hd.s{width:28px;height:8px;left:50%;transform:translateX(-50%);cursor:ns-resize}
      .op-crop-hd.n{top:-4px}.op-crop-hd.s{bottom:-4px}
      .op-crop-hd.w,.op-crop-hd.e{width:8px;height:28px;top:50%;transform:translateY(-50%);cursor:ew-resize}
      .op-crop-hd.w{left:-4px}.op-crop-hd.e{right:-4px}
      .op-pic-sec{margin-bottom:10px}
      .op-pic-lbl{font-size:11px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:.04em;margin:0 0 6px 2px}
      .op-pic-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
      .op-pic-grid.c4{grid-template-columns:repeat(4,1fr)}
      .op-pic-grid.c2{grid-template-columns:repeat(2,1fr)}
      .op-pic-btn{border:1px solid #353844;background:#23252d;color:#f3f4f6;border-radius:9px;padding:8px 6px;font-size:12px;font-weight:700;cursor:pointer;text-align:center}
      .op-pic-btn.on{background:#ea580c;border-color:#c2410c;color:#fff}
      .op-pic-btn.dan{color:#f87171;border-color:#5b2626}
      .op-pic-num{width:100%;box-sizing:border-box;background:#111216;border:1px solid #353844;border-radius:8px;color:#fff;padding:6px 8px;font-size:12.5px;font-weight:700;outline:none}
      .op-pic-field{display:flex;flex-direction:column;gap:3px;font-size:11px;color:#9ca3af;font-weight:600}
      .op-obj.editing{overflow:visible!important;z-index:22}
      .op-obj-tx{width:100%;height:100%;box-sizing:border-box;outline:none;overflow:hidden;word-wrap:break-word;display:flex;flex-direction:column}
      .op-obj.editing .op-obj-tx{overflow:visible;min-height:100%;user-select:text}
      .op-obj-p{margin:0;padding:0;word-wrap:break-word}
      .op-snap-x{position:absolute;left:50%;top:0;bottom:0;width:1px;background:#ea580c;pointer-events:none;z-index:20;display:none}
      .op-snap-y{position:absolute;top:50%;left:0;right:0;height:1px;background:#ea580c;pointer-events:none;z-index:20;display:none}
      .op-edge-x{position:absolute;top:0;bottom:0;width:0;border-left:1.5px dashed #ef4444;pointer-events:none;z-index:20;display:none}
      .op-edge-y{position:absolute;left:0;right:0;height:0;border-top:1.5px dashed #ef4444;pointer-events:none;z-index:20;display:none}
      .op-notes{flex:none;background:#1c1d20;border-top:1px solid #2b2d33;padding:6px 12px;display:none}
      .op-notes.on{display:block}
      .op-notes textarea{width:100%;min-height:46px;max-height:84px;border-radius:10px;border:1px solid #353740;background:#111216;color:#f5f5f7;padding:7px 9px;font-size:12.5px;box-sizing:border-box;resize:none}
      .op-strip-wrap{flex:none;background:#111216;padding:6px 0 4px;display:flex;flex-direction:column;position:relative}
      .op-strip{height:58px;display:flex;align-items:center;gap:8px;padding:4px 12px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}
      .op-strip::-webkit-scrollbar{display:none}
      .op-thumb{width:82px;height:47px;border-radius:3px;background:#fff;border:1.5px solid #373942;color:#111;font-size:8px;overflow:hidden;position:relative;flex:none;cursor:pointer;padding:0;text-align:left;user-select:none;transition:transform .12s}
      .op-thumb.on{border:2px solid #ea580c}
      .op-thumb.hid{opacity:.45}
      .op-thumb.dragging{opacity:.78;transform:scale(1.08);border:2px solid #fb923c;box-shadow:0 8px 20px rgba(0,0,0,.6);z-index:10}
      .op-thumb.drop-before{box-shadow:-4px 0 0 0 #ea580c}
      .op-thumb.drop-after{box-shadow:4px 0 0 0 #ea580c}
      .op-thumb b{position:absolute;right:0;bottom:0;background:rgba(15,17,22,.78);color:#fff;font-size:9px;font-weight:800;padding:1px 5px;border-top-left-radius:4px;line-height:1.2}
      .op-thumb.on b{background:#ea580c;color:#fff}
      .op-addbtn{width:68px;height:47px;border-radius:3px;border:1px solid #353740;background:#26282e;color:#e5e7eb;font-size:22px;font-weight:600;flex:none;cursor:pointer;display:grid;place-items:center}
      .op-thumb-pop{position:absolute;bottom:68px;left:12px;right:12px;margin:0 auto;max-width:348px;background:#282a31;border:1px solid #3b3e49;border-radius:14px;padding:8px 6px;box-shadow:0 10px 28px rgba(0,0,0,.65);z-index:38;display:flex;flex-direction:column;gap:4px}
      .op-pop-row{display:flex;flex-wrap:wrap;gap:2px}
      .op-pop-btn{flex:1;min-width:56px;border:0;background:transparent;color:#f3f4f6;border-radius:9px;padding:6px 4px;display:flex;flex-direction:column;align-items:center;gap:3px;font-size:10px;font-weight:600;cursor:pointer;white-space:nowrap}
      .op-pop-btn:active{background:rgba(255,255,255,.1)}
      .op-pop-btn svg{width:17px;height:17px}
      .op-obj-menu{position:fixed;background:#26282f;border:1px solid #3a3d48;border-radius:14px;padding:6px;box-shadow:0 10px 26px rgba(0,0,0,.65);z-index:34;display:flex;flex-direction:column;gap:4px;max-width:calc(100vw - 16px)}
      .op-obj-menu .op-pop-row{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}
      .op-obj-menu .op-pop-row::-webkit-scrollbar{display:none}
      .op-layout-ov{position:fixed;inset:0;z-index:52;background:#16171b;color:#f3f4f6;display:flex;flex-direction:column}
      .op-layout-hd{flex:none;display:flex;align-items:center;gap:10px;padding:calc(8px + var(--sat,0px)) 12px 10px;background:#1c1d20;border-bottom:1px solid #2b2d33}
      .op-layout-hd b{font-size:16px;font-weight:800}
      .op-layout-body{flex:1;overflow-y:auto;padding:12px 14px 28px}
      .op-layout-master{font-size:13px;font-weight:700;color:#d1d5db;margin:4px 2px 10px}
      .op-lay-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;padding:2px}
      .op-lay-card{border:0;background:transparent;padding:0;display:flex;flex-direction:column;align-items:center;gap:6px;color:#d1d5db;cursor:pointer;text-align:center}
      .op-lay-card.on .op-lay-prev{border:2px solid #ea580c}
      .op-lay-prev{width:100%;aspect-ratio:16/9;border-radius:4px;position:relative;overflow:hidden;border:1px solid rgba(255,255,255,.15);background:#fff;box-sizing:border-box}
      .op-lay-ph{position:absolute;border:1px dashed rgba(100,116,139,.45);background:rgba(148,163,184,.08);display:flex;align-items:center;justify-content:center;font-size:7px;color:#64748b;overflow:hidden}
      .op-img-dock{flex:none;background:#1a1b20;border-top:1px solid #2e3038;display:flex;flex-direction:column;height:44vh;min-height:240px;max-height:380px;z-index:26}
      .op-img-topacts{display:grid;grid-template-columns:1fr 1fr auto;gap:8px;padding:8px 12px 4px;align-items:center}
      .op-img-actbtn{border:0;background:#262831;color:#f3f4f6;border-radius:10px;padding:9px 10px;font-size:12.5px;font-weight:700;display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer}
      .op-img-actbtn svg{width:16px;height:16px}
      .op-img-tabs{display:flex;gap:14px;padding:4px 12px;border-bottom:1px solid #2a2c34;overflow-x:auto;scrollbar-width:none}
      .op-img-tabs::-webkit-scrollbar{display:none}
      .op-img-tab{border:0;background:none;color:#9ca3af;font-size:12.5px;font-weight:700;padding:4px 0;border-bottom:2px solid transparent;cursor:pointer;white-space:nowrap}
      .op-img-tab.on{color:#fb923c;border-bottom-color:#ea580c}
      .op-img-grid{flex:1;overflow-y:auto;padding:8px 12px;display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
      .op-img-card{border:1px solid #2e313b;background:#23252d;border-radius:8px;overflow:hidden;cursor:pointer;aspect-ratio:16/10;position:relative;padding:0}
      .op-img-card img{width:100%;height:100%;object-fit:cover;display:block}
      .op-img-card span{position:absolute;left:6px;bottom:5px;background:rgba(0,0,0,.62);color:#fff;font-size:10px;font-weight:700;padding:2px 6px;border-radius:5px}
      .op-cam-ov,.op-iproc-ov{position:fixed;inset:0;z-index:72;background:#0a0b0e;color:#fff;display:flex;flex-direction:column}
      .op-cam-bar,.op-iproc-hd{flex:none;display:flex;align-items:center;justify-content:space-between;padding:calc(10px + var(--sat,0px)) 14px 10px;background:rgba(15,17,22,.9)}
      .op-cam-stage{flex:1;position:relative;display:grid;place-items:center;overflow:hidden;background:#000}
      .op-cam-foot{flex:none;display:flex;align-items:center;justify-content:space-around;padding:18px 20px calc(22px + var(--oe-nav-sab,0px));background:#0d0e12}
      .op-shutter{width:64px;height:64px;border-radius:50%;border:4px solid rgba(255,255,255,.4);background:#fff;cursor:pointer}
      .op-iproc-ft{flex:none;display:flex;align-items:center;gap:6px;padding:10px 10px calc(12px + var(--oe-nav-sab,0px));background:#18191e;border-top:1px solid #2b2d34}
      .op-iproc-ft .op-pop-btn{flex:1}
      .op-iproc-exp{background:#2563eb;color:#fff;border:0;border-radius:10px;padding:10px 16px;font-size:13px;font-weight:800;cursor:pointer;flex:none}
      mark.op-find-hl{background:#fde047;color:#111}
      mark.op-find-cur{background:#fb923c;color:#111}
      .op-player{position:fixed;inset:0;z-index:80;background:#000;display:flex;flex-direction:column}
      .op-player-bar{flex:none;display:flex;align-items:center;gap:8px;padding:10px 14px;background:rgba(20,20,24,.9);color:#fff}
      .op-sorter-ov{position:fixed;inset:0;z-index:48;background:#121318;display:flex;flex-direction:column;color:#f3f4f6}
      .op-sorter-hd{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;background:#1b1d23;border-bottom:1px solid #2b2d35}
      .op-sorter-hd b{flex:1;font-size:15px}
      .op-sorter-hd button{border:1px solid #353844;background:#262933;color:#f3f4f6;border-radius:9px;padding:6px 11px;font-size:12.5px;font-weight:700;cursor:pointer}
      .op-sorter-hd button.pri{background:#ea580c;border-color:#c2410c;color:#fff}
      .op-sorter-grid{flex:1;overflow-y:auto;padding:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(156px,1fr));gap:12px;align-content:start}
      .op-scard{position:relative;border-radius:11px;background:#1e2028;border:2px solid #2e313d;padding:6px;display:flex;flex-direction:column;gap:5px;user-select:none;touch-action:none;cursor:pointer}
      .op-scard.on{border-color:#ea580c;box-shadow:0 0 0 2px rgba(234,88,12,.3)}
      .op-scard.hid{opacity:.5}
      .op-scard.dragging{opacity:.42;transform:scale(.97);border-style:dashed;border-color:#fb923c}
      .op-scard.drop-before{box-shadow:-4px 0 0 0 #ea580c}
      .op-scard.drop-after{box-shadow:4px 0 0 0 #ea580c}
      .op-smini{position:relative;width:100%;aspect-ratio:16/9;border-radius:6px;overflow:hidden;border:1px solid #3a3d49;background:#fff}
      .op-smeta{display:flex;align-items:center;justify-content:space-between;font-size:11.5px;font-weight:700;color:#d1d5db}
      .op-snum{background:#2d303c;color:#fff;padding:1px 7px;border-radius:6px;font-size:11px}
      .op-smbtn{border:0;background:#2c2f3a;color:#e5e7eb;width:26px;height:22px;border-radius:6px;font-weight:900;cursor:pointer;line-height:1}
    `;
    document.head.appendChild(st);
  }

  async function enterPptEditor(viewerState, opts) {
    ensurePptCss();
    const deck = await parsePptxDeck(viewerState.raw);
    const hist = new (SH().HistoryStack)(60);
    let dirty = false;
    let renamed = false;
    let initialSig = '';
    let curSlide = 0;
    let selectedObjId = null;
    let editingObjId = null;
    let multiSelectMode = false;
    const multiSelIds = new Set();
    let cropModeObjId = null;
    let notesOpen = false;
    let insertBarOpen = false;
    let copiedSlide = null;
    let copiedBg = null;
    let copiedObj = null;
    let copiedFormat = null;
    let objMenuVisible = false;
    let thumbMenuIdx = -1;
    let dockPanel = null;
    let fitScale = Math.min(1, (window.innerWidth || 390) / deck.slideW);
    let findState = { active: false, q: '', matchCase: false, wholeWord: false, matches: [], cur: -1, bar: null };
    let recId = window.RECOVERY_MGR ? window.RECOVERY_MGR.makeKey('pptx', viewerState.name, viewerState.raw.byteLength) : '';

    const isBgObject = (o) => !!(o && (o.isBgShape || (o.kind === 'shape' && !o.phType && !(o.text || '').trim() && o.x <= 8 && o.y <= 8 && o.w >= deck.slideW * 0.92 && o.h >= deck.slideH * 0.92)));

    const cloneSlideObj = (o, freshIds) => {
      const copy = {
        ...o,
        id: freshIds ? ('o_' + Math.random().toString(36).slice(2, 9)) : o.id,
        origIdx: freshIds ? undefined : o.origIdx,
        _newBytes: o._newBytes ? new Uint8Array(o._newBytes) : undefined,
        _written: freshIds ? false : o._written,
        paragraphs: Array.isArray(o.paragraphs) ? o.paragraphs.map((p) => ({
          ...p,
          runs: Array.isArray(p.runs) ? p.runs.map((r) => ({ ...r })) : []
        })) : undefined,
        rows: Array.isArray(o.rows) ? o.rows.map((r) => [...r]) : undefined
      };
      if (freshIds && copy._newBytes && copy.mime) {
        copy.dataUrl = URL.createObjectURL(new Blob([copy._newBytes], { type: copy.mime }));
      }
      return copy;
    };
    const cloneSlide = (s, freshIds = false) => ({
      ...s,
      origXml: freshIds ? '' : s.origXml,
      origPath: freshIds ? null : s.origPath,
      origRelXml: freshIds ? '' : s.origRelXml,
      id: freshIds ? ('sl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)) : s.id,
      objects: (s.objects || []).map((o) => cloneSlideObj(o, freshIds))
    });
    const slideNow = () => deck.slides[curSlide] || deck.slides[0];
    const selObj = () => {
      const o = slideNow().objects.find((x) => x.id === selectedObjId) || null;
      return o && !isBgObject(o) ? o : null;
    };
    const snapSlides = () => deck.slides.map((s) => cloneSlide(s, false));
    const sigSlides = () => JSON.stringify(deck.slides.map((s) => {
      const c = cloneSlide(s, false);
      if (c.objects) c.objects.forEach((o) => { delete o.natW; delete o.natH; });
      return c;
    }));
    const syncDirtyState = () => {
      dirty = renamed || (!!initialSig && sigSlides() !== initialSig);
      if (window.RECOVERY_MGR && recId) {
        if (dirty) window.RECOVERY_MGR.markDirty(recId);
        else window.RECOVERY_MGR.clearSession(recId);
      }
      if (typeof shell !== 'undefined' && shell && shell.setSaveState) {
        shell.setSaveState(dirty, 'Save');
      }
      return dirty;
    };
    initialSig = sigSlides();
    const pushHist = () => {
      hist.push(snapSlides());
      dirty = true;
      shell.syncUndoRedo(hist.canUndo(), hist.canRedo());
      shell.setSaveState(true, 'Save');
      if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.markDirty(recId);
      queueMicrotask(() => syncDirtyState());
    };

    const ensureEditingBoxVisible = () => {
      const edEl = cv.querySelector('.op-obj.editing') || (document.activeElement === ntInp ? ntBox : null);
      if (edEl) shell.ensureElementVisible(edEl.getBoundingClientRect(), wrap);
    };

    let wrap = null, sizer = null, cv = null, pz = null, degBadge = null;
    const recomputeFitScale = () => {
      if (!wrap || !cv) return;
      const w = Math.max(160, (wrap.clientWidth || window.innerWidth || 390));
      const h = Math.max(120, (wrap.clientHeight || 300) - 8);
      fitScale = Math.max(0.1, Math.min(w / deck.slideW, h / deck.slideH));
      cv.style.width = Math.round(deck.slideW * fitScale) + 'px';
      cv.style.height = Math.round(deck.slideH * fitScale) + 'px';
      if (pz) pz.refreshLayout();
    };

    const shell = SH().createShell({
      format: 'pptx',
      fileName: viewerState.name,
      subTitle: 'PowerPoint Editor',
      hideTitle: true,
      countBadge: deck.slides.length,
      saveMode: 'checkPill',
      saveLabel: 'Save',
      fileSizeBytes: viewerState.raw.byteLength,
      onViewportResize: ({ kbdOpen }) => {
        recomputeFitScale();
        if (kbdOpen) requestAnimationFrame(ensureEditingBoxVisible);
      }
    });

    const host = document.getElementById('docpv') || document.body;
    shell.mount(host);
    shell.bodyEl.innerHTML = `
      <div class="op-stage-wrap" id="op-wrap">
        <div class="op-deg-badge" id="op-deg">0°</div>
        <div class="op-sizer" id="op-sizer">
          <div class="op-canvas" id="op-cv"></div>
        </div>
      </div>
      <div class="op-notes" id="op-notes">
        <textarea id="op-nt-in" placeholder="Tap to add speaker notes…"></textarea>
      </div>
      <div id="op-dock-host"></div>
      <div class="op-strip-wrap" id="op-strip-wrap">
        <div id="op-thumb-pop-host"></div>
        <div class="op-strip" id="op-strip"></div>
      </div>
    `;

    wrap = shell.bodyEl.querySelector('#op-wrap');
    degBadge = shell.bodyEl.querySelector('#op-deg');
    sizer = shell.bodyEl.querySelector('#op-sizer');
    cv = shell.bodyEl.querySelector('#op-cv');
    const ntBox = shell.bodyEl.querySelector('#op-notes');
    const ntInp = shell.bodyEl.querySelector('#op-nt-in');
    const stripWrap = shell.bodyEl.querySelector('#op-strip-wrap');
    const strip = shell.bodyEl.querySelector('#op-strip');
    const thumbPopHost = shell.bodyEl.querySelector('#op-thumb-pop-host');
    const dockHost = shell.bodyEl.querySelector('#op-dock-host');

    const syncPill = () => {
      const o = selObj();
      if (insertBarOpen) {
        shell.setPillItems([
          { id: 'newslide', icon: 'newSlide', label: 'New Slide' },
          { id: 'image', icon: 'image', label: 'Image' },
          { id: 'textbox', icon: 'textbox', label: 'Text Box' },
          { id: 'shape', icon: 'shape', label: 'Shape' },
          { type: 'divider' },
          { id: 'tools', icon: 'tools', label: 'Tools' }
        ]);
      } else if (!o) {
        shell.setPillItems([
          { id: 'aislides', icon: 'sparkles', label: 'AI Slides' },
          { id: 'beautify', icon: 'wand', label: 'Beautify' },
          { id: 'newslide', icon: 'newSlide', label: 'New Slide' },
          { id: 'image', icon: 'image', label: 'Image' },
          { type: 'divider' },
          { id: 'tools', icon: 'tools', label: 'Tools' }
        ]);
      } else if (o.kind === 'image') {
        shell.setPillItems([
          { id: 'aislides', icon: 'sparkles', label: 'AI Slides' },
          { id: 'editimg', icon: 'format', label: 'Edit Image' },
          { id: 'crop', icon: 'crop', label: 'Crop' },
          { id: 'saveimg', icon: 'saveImg', label: 'Save Image' },
          { type: 'divider' },
          { id: 'tools', icon: 'tools', label: 'Tools' }
        ]);
      } else if (o.kind === 'shape' && !o.hasTxBody && !o.text && o.fill) {
        shell.setPillItems([
          { id: 'aislides', icon: 'sparkles', label: 'AI Slides' },
          { id: 'fillline', icon: 'fillc', label: 'Fill/Line' },
          { id: 'edittext', icon: 'textbox', label: 'Text' },
          { id: 'arrange', icon: 'layer', label: 'Arrange' },
          { type: 'divider' },
          { id: 'tools', icon: 'tools', label: 'Tools' }
        ]);
      } else {
        shell.setPillItems([
          { id: 'aislides', icon: 'sparkles', label: 'AI Slides' },
          { id: 'decfont', icon: 'decFont', label: 'Font -' },
          { id: 'incfont', icon: 'incFont', label: 'Font +' },
          { type: 'divider' },
          { id: 'tools', icon: 'tools', label: 'Tools' },
          { id: 'kbd', icon: 'kbd', label: 'Keyboard' }
        ]);
      }
      shell.syncUndoRedo(hist.canUndo(), hist.canRedo());
      shell.setCountBadge(deck.slides.length);
      shell.setSaveState(dirty, 'Save');
    };

    pz = SH().createPinchZoom(wrap, cv, {
      sizerEl: sizer,
      minScale: 0.25,
      maxScale: 4.0,
      fitScale: 1.0,
      initialScale: 1.0,
      centerY: true,
      getContentWidth: () => Math.max(100, deck.slideW * fitScale),
      getContentHeight: () => Math.max(80, deck.slideH * fitScale),
      onPinchStart: () => { /* release any drag state */ },
      onToast: (pct) => shell.showZoomToast(pct)
    });

    const rzObs = window.ResizeObserver ? new ResizeObserver(() => {
      const prevFit = fitScale;
      recomputeFitScale();
      if (Math.abs(prevFit - fitScale) > 0.01) renderCanvas();
    }) : null;
    if (rzObs) rzObs.observe(wrap);

    const enterInlineEdit = (o, txEl, ev) => {
      selectedObjId = o.id;
      editingObjId = o.id;
      objMenuVisible = false;
      hideObjMenu();
      const objEl = txEl.closest('.op-obj');
      if (objEl) objEl.classList.add('editing');
      txEl.contentEditable = 'true';
      if (o.isPlaceholderPrompt || o.text === 'Double-tap to add text') {
        txEl.textContent = '';
        o.text = '';
        o.isPlaceholderPrompt = false;
      }
      txEl.focus();
      if (ev && document.caretRangeFromPoint) {
        try {
          const r = document.caretRangeFromPoint(ev.clientX, ev.clientY);
          if (r && txEl.contains(r.startContainer)) {
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
          }
        } catch (_) { }
      }
      shell.setKeyboardBar(true, {
        bold: !!o.bold,
        italic: !!o.italic,
        underline: false,
        color: o.color || '#111827',
        onAction: (cmd) => {
          pushHist();
          if (cmd === 'color') {
            shell.openColorPicker({
              title: 'Text Color',
              currentColor: o.color,
              onSelect: (c) => { o.color = c; (o.paragraphs || []).forEach((p) => p.runs.forEach((r) => r.color = c)); renderCanvas(); }
            });
            return;
          }
          o[cmd] = !o[cmd];
          (o.paragraphs || []).forEach((p) => p.runs.forEach((r) => { r[cmd] = o[cmd]; }));
          shell.updateKeyboardBarState({ bold: !!o.bold, italic: !!o.italic });
          renderCanvas();
        },
        onDone: () => {
          editingObjId = null;
          txEl.blur();
          shell.setKeyboardBar(false);
          syncPill();
          renderCanvas();
        }
      });
      requestAnimationFrame(ensureEditingBoxVisible);
    };

    const syncObjectTextFromDom = (o, txEl) => {
      const txt = txEl.innerText || txEl.textContent || '';
      o.text = txt;
      const lines = txt.split(/\r?\n/);
      if (Array.isArray(o.paragraphs) && o.paragraphs.length) {
        const templateRun = o.paragraphs[0].runs[0] || { fontSize: o.fontSize || 18, bold: o.bold, italic: o.italic, color: o.color || '#111827', fontName: 'Calibri' };
        o.paragraphs = lines.map((ln, li) => {
          const prevP = o.paragraphs[li];
          if (prevP && prevP.runs.length === 1) return { ...prevP, runs: [{ ...prevP.runs[0], text: ln }] };
          return { align: prevP?.align || o.align || 'left', bullet: '', runs: [{ ...(prevP?.runs[0] || templateRun), text: ln }] };
        });
      }
    };

    const renderShapeRichText = (tx, o, scale, slideIdx) => {
      const mList = findState.active ? findState.matches.map((m, mi) => ({ ...m, mi })).filter((m) => m.slideIdx === slideIdx && m.objId === o.id) : [];
      if (Array.isArray(o.paragraphs) && o.paragraphs.length && !mList.length) {
        tx.innerHTML = o.paragraphs.map((p) => {
          const runsHtml = p.runs.map((r) => {
            if (r.br) return '<br>';
            const st = `font-size:${Math.max(7, (r.fontSize || 18) * scale).toFixed(1)}px;font-weight:${r.bold ? 700 : 400};font-style:${r.italic ? 'italic' : 'normal'};color:${r.color || '#111827'};font-family:${esc(r.fontName || 'Calibri')},Arial,sans-serif;${r.underline ? 'text-decoration:underline;' : ''}`;
            return `<span style="${st}">${esc(r.text)}</span>`;
          }).join('');
          return `<div class="op-obj-p" style="text-align:${p.align || o.align || 'left'};line-height:${o.lnSpc || 1.15}">${p.bullet ? `<span>${esc(p.bullet)}</span>` : ''}${runsHtml || '&nbsp;'}</div>`;
        }).join('');
      } else if (mList.length) {
        const full = o.text || '';
        const escQ = SH().escapeRegExp(findState.q);
        const re = new RegExp(findState.wholeWord ? `\\b${escQ}\\b` : escQ, findState.matchCase ? 'g' : 'gi');
        let html = '', last = 0, match;
        const curM = findState.matches[findState.cur];
        while ((match = re.exec(full)) !== null) {
          if (match[0].length === 0) { re.lastIndex++; continue; }
          if (match.index > last) html += esc(full.slice(last, match.index));
          const isCur = curM && curM.slideIdx === slideIdx && curM.objId === o.id && curM.start === match.index;
          html += `<mark class="${isCur ? 'op-find-cur' : 'op-find-hl'}">${esc(match[0])}</mark>`;
          last = match.index + match[0].length;
        }
        if (last < full.length) html += esc(full.slice(last));
        tx.innerHTML = `<div class="op-obj-p" style="font-size:${Math.max(8, (o.fontSize || 18) * scale)}px;color:${o.color || '#111'};text-align:${o.align || 'left'}">${html}</div>`;
      } else {
        tx.textContent = o.text || '';
      }
    };

    const renderShapeVectorSvg = (o) => {
      const f = o.fill || '#ffedd5', st = o.stroke || '#ea580c', sw = o.stroke ? (o.strokeW || 2) : 0;
      const paths = {
        triangle: '<polygon points="50,6 95,94 5,94"/>',
        diamond: '<polygon points="50,4 96,50 50,96 4,50"/>',
        rtArrow: '<polygon points="6,30 60,30 60,12 96,50 60,88 60,70 6,70"/>',
        star5: '<polygon points="50,4 63,34 96,38 72,60 78,94 50,78 22,94 28,60 4,38 37,34"/>',
        wedgeRoundRectCallout: '<path d="M10,8 H90 Q96,8 96,16 V66 Q96,74 90,74 H40 L20,94 L24,74 H10 Q4,74 4,66 V16 Q4,8 10,8 Z"/>',
        line: `<line x1="4" y1="50" x2="96" y2="50" stroke="${st || '#ea580c'}" stroke-width="6" stroke-linecap="round"/>`
      };
      const shp = paths[o.prst];
      if (!shp) return '';
      return `<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none" fill="${o.prst === 'line' ? 'none' : f}" stroke="${st || 'none'}" stroke-width="${sw ? 3 : 0}">${shp}</svg>`;
    };

    const findEmptySpot = (s, bw, bh) => {
      const pad = 28;
      const cw = deck.slideW, ch = deck.slideH;
      const content = (s.objects || []).filter((x) => !isBgObject(x));
      const overlapArea = (cx, cy) => content.reduce((sum, x) => {
        const ox = Math.max(0, Math.min(cx + bw, x.x + x.w) - Math.max(cx, x.x));
        const oy = Math.max(0, Math.min(cy + bh, x.y + x.h) - Math.max(cy, x.y));
        return sum + ox * oy;
      }, 0);
      const candidates = [
        [Math.round((cw - bw) * 0.5), Math.round((ch - bh) * 0.5)],
        [Math.round((cw - bw) * 0.5), Math.round(ch * 0.62 - bh * 0.5)],
        [Math.round(cw * 0.68 - bw * 0.5), Math.round(ch * 0.45 - bh * 0.5)],
        [Math.round(cw * 0.32 - bw * 0.5), Math.round(ch * 0.58 - bh * 0.5)],
        [pad, Math.round(ch - bh - 56)],
        [cw - bw - pad, pad + 32]
      ];
      let best = candidates[0], bestScore = Infinity;
      for (const [cx, cy] of candidates) {
        const x = Math.max(16, Math.min(cw - bw - 16, cx));
        const y = Math.max(16, Math.min(ch - bh - 16, cy));
        const ov = overlapArea(x, y);
        if (ov < 1) return { x, y };
        if (ov < bestScore) { bestScore = ov; best = [x, y]; }
      }
      return { x: Math.max(16, Math.min(cw - bw - 16, best[0])), y: Math.max(16, Math.min(ch - bh - 16, best[1])) };
    };

    const hideObjMenu = () => {
      shell.root.querySelectorAll('.op-obj-menu').forEach((n) => n.remove());
    };

    const showObjContextMenu = (o, targetEl) => {
      hideObjMenu();
      if (!o || isBgObject(o) || editingObjId === o.id || cropModeObjId === o.id || !objMenuVisible) return;
      const rc = targetEl.getBoundingClientRect();
      const wrapRc = wrap.getBoundingClientRect();
      const pop = document.createElement('div');
      pop.className = 'op-obj-menu';
      const isText = o.kind === 'shape';
      const isImg = o.kind === 'image';
      pop.innerHTML = `
        <div class="op-pop-row">
          ${isText ? `<button class="op-pop-btn" data-om="edittext">${SH().svgIcon('edit')}<span>Edit Text</span></button>` : ''}
          <button class="op-pop-btn" data-om="copy">${SH().svgIcon('copy')}<span>Copy</span></button>
          <button class="op-pop-btn" data-om="cut">${SH().svgIcon('cut')}<span>Cut</span></button>
          ${copiedObj ? `<button class="op-pop-btn" data-om="paste">${SH().svgIcon('paste')}<span>Paste</span></button>` : ''}
          <button class="op-pop-btn" data-om="del">${SH().svgIcon('trash')}<span>Delete</span></button>
          <button class="op-pop-btn" data-om="copyfmt">${SH().svgIcon('styleA')}<span>${copiedFormat ? 'Apply Fmt' : 'Copy Fmt'}</span></button>
          <button class="op-pop-btn" data-om="lock">${SH().svgIcon('lock')}<span>${o.locked ? 'Unlock' : 'Lock'}</span></button>
        </div>
        <div class="op-pop-row" style="border-top:1px solid rgba(255,255,255,.08);padding-top:4px">
          ${isImg ? `<button class="op-pop-btn" data-om="crop">${SH().svgIcon('crop')}<span>Crop</span></button>` : ''}
          <button class="op-pop-btn" data-om="front">${SH().svgIcon('layer')}<span>To Front</span></button>
          <button class="op-pop-btn" data-om="back">${SH().svgIcon('layer')}<span>To Back</span></button>
          <button class="op-pop-btn" data-om="center">${SH().svgIcon('align')}<span>Center</span></button>
          <button class="op-pop-btn" data-om="dup">${SH().svgIcon('duplicate')}<span>Duplicate</span></button>
        </div>`;
      const topY = rc.top > wrapRc.top + 115 ? Math.max(wrapRc.top + 6, rc.top - 102) : Math.min(wrapRc.bottom - 106, rc.bottom + 14);
      const leftX = Math.max(8, Math.min(window.innerWidth - 360, rc.left + rc.width * 0.5 - 172));
      pop.style.top = Math.round(topY) + 'px';
      pop.style.left = Math.round(leftX) + 'px';
      pop.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      pop.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const om = ev.target.closest('[data-om]')?.dataset.om;
        if (!om) return;
        const s = slideNow();
        if (om === 'edittext') {
          objMenuVisible = false; hideObjMenu();
          const tx = cv.querySelector(`[data-oid="${o.id}"] .op-obj-tx`);
          if (tx) enterInlineEdit(o, tx, null);
          return;
        }
        if (om === 'copy') { copiedObj = cloneSlideObj(o, true); window.toast && toast('Copied object'); hideObjMenu(); objMenuVisible = false; return; }
        if (om === 'copyfmt' && !copiedFormat) {
          copiedFormat = { fill: o.fill, stroke: o.stroke, color: o.color, fontSize: o.fontSize, bold: o.bold, italic: o.italic };
          window.toast && toast('Format copied');
          hideObjMenu(); objMenuVisible = false; return;
        }
        pushHist();
        if (om === 'cut') { copiedObj = cloneSlideObj(o, true); s.objects = s.objects.filter((x) => x.id !== o.id); selectedObjId = null; objMenuVisible = false; }
        else if (om === 'paste' && copiedObj) { const no = cloneSlideObj(copiedObj, true); const sp = findEmptySpot(s, no.w, no.h); no.x = sp.x; no.y = sp.y; s.objects.push(no); selectedObjId = no.id; objMenuVisible = false; }
        else if (om === 'del') { s.objects = s.objects.filter((x) => x.id !== o.id); selectedObjId = null; objMenuVisible = false; }
        else if (om === 'copyfmt' && copiedFormat) { Object.assign(o, { fill: copiedFormat.fill, stroke: copiedFormat.stroke, color: copiedFormat.color, fontSize: copiedFormat.fontSize, bold: copiedFormat.bold, italic: copiedFormat.italic }); if (o.paragraphs) o.paragraphs.forEach((p) => p.runs.forEach((r) => { r.color = o.color; r.fontSize = o.fontSize; r.bold = o.bold; r.italic = o.italic; })); copiedFormat = null; objMenuVisible = false; }
        else if (om === 'lock') { o.locked = !o.locked; objMenuVisible = false; }
        else if (om === 'crop' && isImg) { cropModeObjId = o.id; objMenuVisible = false; }
        else if (om === 'front') { s.objects = s.objects.filter((x) => x.id !== o.id); s.objects.push(o); objMenuVisible = false; }
        else if (om === 'back') { s.objects = s.objects.filter((x) => x.id !== o.id); const bgCnt = s.objects.filter(isBgObject).length; s.objects.splice(bgCnt, 0, o); objMenuVisible = false; }
        else if (om === 'center') { o.x = Math.round((deck.slideW - o.w) * 0.5); objMenuVisible = false; }
        else if (om === 'dup') { const no = cloneSlideObj(o, true); no.x = Math.min(deck.slideW - no.w, o.x + 24); no.y = Math.min(deck.slideH - no.h, o.y + 24); s.objects.push(no); selectedObjId = no.id; objMenuVisible = false; }
        renderCanvas();
      });
      shell.root.appendChild(pop);
    };

    const closeThumbPopup = () => {
      thumbMenuIdx = -1;
      if (thumbPopHost) thumbPopHost.innerHTML = '';
    };

    const openThumbPopup = (idx) => {
      thumbMenuIdx = idx;
      const s = deck.slides[idx];
      if (!s || !thumbPopHost) return;
      thumbPopHost.innerHTML = `
        <div class="op-thumb-pop" id="op-thumb-pop">
          <div class="op-pop-row">
            <button class="op-pop-btn" data-tp="copy">${SH().svgIcon('copy')}<span>Copy</span></button>
            ${copiedSlide ? `<button class="op-pop-btn" data-tp="paste">${SH().svgIcon('paste')}<span>Paste</span></button>` : ''}
            <button class="op-pop-btn" data-tp="copybg">${SH().svgIcon('fillc')}<span>${copiedBg ? 'Apply bg' : 'Copy background'}</span></button>
            <button class="op-pop-btn" data-tp="new">${SH().svgIcon('newSlide')}<span>New</span></button>
            <button class="op-pop-btn" data-tp="del">${SH().svgIcon('trash')}<span>Delete</span></button>
            <button class="op-pop-btn" data-tp="hide">${SH().svgIcon('eyeOff')}<span>${s.hidden ? 'Unhide' : 'Hide'}</span></button>
          </div>
          <div class="op-pop-row">
            <button class="op-pop-btn" data-tp="comment">${SH().svgIcon('comment')}<span>Comment</span></button>
            <button class="op-pop-btn" data-tp="layout">${SH().svgIcon('layout')}<span>Layout</span></button>
          </div>
        </div>`;
      const popEl = thumbPopHost.querySelector('#op-thumb-pop');
      popEl.addEventListener('pointerdown', (e) => e.stopPropagation());
      popEl.addEventListener('click', async (e) => {
        e.stopPropagation();
        const tp = e.target.closest('[data-tp]')?.dataset.tp;
        if (!tp) return;
        closeThumbPopup();
        if (tp === 'copy') {
          copiedSlide = cloneSlide(deck.slides[idx], true);
          duplicateSlideAt(idx);
          window.toast && toast('Slide duplicated & copied');
          return;
        }
        if (tp === 'paste' && copiedSlide) {
          pushHist();
          deck.slides.splice(idx + 1, 0, cloneSlide(copiedSlide, true));
          curSlide = idx + 1; selectedObjId = null; editingObjId = null;
          renderCanvas(); return;
        }
        if (tp === 'copybg') {
          if (copiedBg) {
            pushHist();
            s.bgColor = copiedBg.bgColor;
            s.objects = s.objects.filter((x) => !isBgObject(x));
            if (copiedBg.bgObj) s.objects.unshift(cloneSlideObj(copiedBg.bgObj, true));
            renderCanvas();
            copiedBg = null;
          } else {
            copiedBg = { bgColor: s.bgColor, bgObj: s.objects.find(isBgObject) ? cloneSlideObj(s.objects.find(isBgObject), true) : null };
            window.toast && toast('Background copied');
          }
          return;
        }
        if (tp === 'new') { addNewSlide('titleContent', idx); return; }
        if (tp === 'del') { await deleteSlideAt(idx); return; }
        if (tp === 'hide') { pushHist(); deck.slides[idx].hidden = !deck.slides[idx].hidden; renderCanvas(); return; }
        if (tp === 'comment') {
          shell.openSheet({
            title: `Slide ${idx + 1} Comment / Notes`,
            bodyHtml: `<textarea id="op-cmt-ta" style="width:100%;min-height:110px;border-radius:10px;border:1px solid #3c3e48;background:#111216;color:#fff;padding:10px;font-size:13.5px;box-sizing:border-box">${esc(s.notes || '')}</textarea><div style="display:flex;justify-content:flex-end;margin-top:10px"><button class="oe-dlg-btn pri" id="op-cmt-save">Save Comment</button></div>`,
            onMount: (bd) => {
              const ta = bd.querySelector('#op-cmt-ta');
              bd.querySelector('#op-cmt-save').onclick = () => {
                if (ta.value !== (s.notes || '')) { pushHist(); s.notes = ta.value; renderCanvas(); }
                shell.closeSheet();
              };
            }
          });
          return;
        }
        if (tp === 'layout') { openLayoutPage(idx); return; }
      });
    };

    const renderStrip = () => {
      strip.innerHTML = deck.slides.map((s, i) => `
        <button class="op-thumb ${i === curSlide ? 'on' : ''} ${s.hidden ? 'hid' : ''}" data-sl="${i}" style="background:${s.bgColor || '#fff'}">
          ${renderMiniSlideHtml(s).replace(/^<div class="op-smini"[^>]*>|<\/div>$/g, '')}
          <b>${i + 1}</b>
        </button>`).join('') + '<button class="op-addbtn" id="op-addsl" aria-label="New Slide">+</button>';
      const actEl = strip.querySelector(`.op-thumb[data-sl="${curSlide}"]`);
      if (actEl && typeof actEl.scrollIntoView === 'function') {
        actEl.scrollIntoView({ inline: 'center', block: 'nearest' });
      }
      shell.setCountBadge(deck.slides.length);
    };

    const renderCanvas = () => {
      const s = slideNow();
      recomputeFitScale();
      const scale = fitScale;
      cv.style.background = s.bgColor || '#ffffff';
      cv.innerHTML = '<div class="op-snap-x" id="op-sx"></div><div class="op-snap-y" id="op-sy"></div><div class="op-edge-x" id="op-ex"></div><div class="op-edge-y" id="op-ey"></div>';
      const sxLine = cv.querySelector('#op-sx'), syLine = cv.querySelector('#op-sy');
      const exLine = cv.querySelector('#op-ex'), eyLine = cv.querySelector('#op-ey');
      hideObjMenu();

      const objTransformCss = (o, tx = 0, ty = 0) => {
        const parts = [];
        if (tx || ty) parts.push(`translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0)`);
        if (o.angle) parts.push(`rotate(${o.angle}deg)`);
        if (o.flipH || o.flipV) parts.push(`scale(${o.flipH ? -1 : 1},${o.flipV ? -1 : 1})`);
        return parts.join(' ') || 'none';
      };

      let selDomEl = null;
      for (const o of s.objects) {
        const bgObj = isBgObject(o);
        const el = document.createElement('div');
        const isSel = !bgObj && o.id === selectedObjId;
        const isMsel = !bgObj && multiSelectMode && multiSelIds.has(o.id);
        el.className = 'op-obj' + (bgObj ? ' bg-obj' : '') + (isSel ? ' sel' : '') + (isMsel && !isSel ? ' msel' : '') + (!bgObj && o.id === editingObjId ? ' editing' : '');
        el.dataset.oid = o.id;
        const svgShape = o.kind === 'shape' ? renderShapeVectorSvg(o) : '';
        el.style.cssText = `left:${(o.x * scale).toFixed(1)}px;top:${(o.y * scale).toFixed(1)}px;width:${(o.w * scale).toFixed(1)}px;height:${(o.h * scale).toFixed(1)}px;transform:${objTransformCss(o)};${o.opacity != null && o.opacity < 1 ? `opacity:${o.opacity};` : ''}${!svgShape && o.prst === 'ellipse' ? 'border-radius:50%;' : !svgShape && o.prst === 'roundRect' ? 'border-radius:12px;' : ''}${!svgShape && o.fill ? `background:${o.fill};` : ''}${!svgShape && o.stroke ? `border:${(o.strokeW || 1.5)}px solid ${o.stroke};` : ''}`;
        if (svgShape) el.innerHTML = svgShape;

        if (o.kind === 'image' && o.dataUrl) {
          const clip = document.createElement('div');
          clip.className = 'op-img-clip';
          const im = document.createElement('img');
          im.src = o.dataUrl;
          const cr = o.crop || { l: 0, t: 0, r: 0, b: 0 };
          const visW = Math.max(0.05, 1 - (cr.l || 0) - (cr.r || 0));
          const visH = Math.max(0.05, 1 - (cr.t || 0) - (cr.b || 0));
          im.style.cssText = `position:absolute;max-width:none;max-height:none;width:${(100 / visW).toFixed(2)}%;height:${(100 / visH).toFixed(2)}%;left:${(-(cr.l || 0) * 100 / visW).toFixed(2)}%;top:${(-(cr.t || 0) * 100 / visH).toFixed(2)}%;pointer-events:none`;
          im.onload = () => {
            if (!o.natW && im.naturalWidth) { o.natW = im.naturalWidth; o.natH = im.naturalHeight; }
          };
          clip.appendChild(im);
          el.appendChild(clip);
        } else if (o.kind === 'table' && Array.isArray(o.rows)) {
          const tbl = document.createElement('table');
          tbl.style.cssText = `width:100%;height:100%;border-collapse:collapse;font-size:${Math.max(7, Math.round(11 * scale))}px;color:#111`;
          o.rows.forEach((row) => {
            const tr = document.createElement('tr');
            row.forEach((cell) => {
              const td = document.createElement('td');
              td.style.cssText = 'border:1px solid #cbd5e1;padding:2px 4px';
              td.textContent = cell;
              tr.appendChild(td);
            });
            tbl.appendChild(tr);
          });
          el.appendChild(tbl);
        } else if (o.hasTxBody !== false || o.text) {
          const tx = document.createElement('div');
          tx.className = 'op-obj-tx';
          tx.contentEditable = !bgObj && editingObjId === o.id ? 'true' : 'false';
          const padT = Math.max(1, Math.round((o.insT ?? 4) * scale));
          const padR = Math.max(2, Math.round((o.insR ?? 7) * scale));
          const padB = Math.max(1, Math.round((o.insB ?? 4) * scale));
          const padL = Math.max(2, Math.round((o.insL ?? 7) * scale));
          tx.style.cssText = `position:relative;z-index:1;padding:${padT}px ${padR}px ${padB}px ${padL}px;justify-content:${o.vAlign || 'flex-start'};font-size:${Math.max(8, (o.fontSize || 18) * scale).toFixed(1)}px;color:${o.color || '#111'};text-align:${o.align || 'left'}`;
          renderShapeRichText(tx, o, scale, curSlide);

          if (!bgObj) {
            tx.addEventListener('dblclick', (ev) => {
              ev.stopPropagation();
              enterInlineEdit(o, tx, ev);
            });
            tx.addEventListener('input', () => {
              syncObjectTextFromDom(o, tx);
              dirty = true;
              shell.setSaveState(true, 'Save');
              if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.markDirty(recId);
              renderStrip();
              ensureEditingBoxVisible();
            });
            tx.addEventListener('blur', () => {
              editingObjId = null;
              tx.contentEditable = 'false';
              el.classList.remove('editing');
              const before = o.text;
              syncObjectTextFromDom(o, tx);
              shell.setKeyboardBar(false);
              syncPill();
              if (o.text !== before) { pushHist(); renderStrip(); }
            });
          }
          el.appendChild(tx);
        }

        if (!bgObj && o.kind === 'image' && cropModeObjId === o.id && o.id === selectedObjId) {
          ['n', 's', 'w', 'e'].forEach((edge) => {
            const chd = document.createElement('div');
            chd.className = `op-crop-hd ${edge}`;
            chd.dataset.crop = edge;
            chd.addEventListener('pointerdown', (ev) => {
              ev.preventDefault(); ev.stopPropagation();
              try { chd.setPointerCapture && chd.setPointerCapture(ev.pointerId); } catch {}
              const sx = ev.clientX, sy = ev.clientY;
              const totS = scale * (pz ? pz.getScale() : 1);
              const orig = { x: o.x, y: o.y, w: o.w, h: o.h, c: { l: 0, t: 0, r: 0, b: 0, ...(o.crop || {}) } };
              let pushed = false;
              const onMv = (mvEv) => {
                if (!pushed) { pushHist(); pushed = true; }
                const dx = (mvEv.clientX - sx) / totS, dy = (mvEv.clientY - sy) / totS;
                const fullW = orig.w / Math.max(0.05, 1 - orig.c.l - orig.c.r);
                const fullH = orig.h / Math.max(0.05, 1 - orig.c.t - orig.c.b);
                const nc = { ...orig.c };
                let nx = orig.x, ny = orig.y, nw = orig.w, nh = orig.h;
                if (edge === 'w') {
                  const dl = Math.max(-orig.c.l, Math.min(0.8 - orig.c.l - orig.c.r, dx / fullW));
                  nc.l = +(orig.c.l + dl).toFixed(4);
                  nx = orig.x + dl * fullW;
                  nw = Math.max(16, orig.w - dl * fullW);
                } else if (edge === 'e') {
                  const dr = Math.max(-orig.c.r, Math.min(0.8 - orig.c.l - orig.c.r, -dx / fullW));
                  nc.r = +(orig.c.r + dr).toFixed(4);
                  nw = Math.max(16, orig.w - dr * fullW);
                } else if (edge === 'n') {
                  const dt = Math.max(-orig.c.t, Math.min(0.8 - orig.c.t - orig.c.b, dy / fullH));
                  nc.t = +(orig.c.t + dt).toFixed(4);
                  ny = orig.y + dt * fullH;
                  nh = Math.max(16, orig.h - dt * fullH);
                } else if (edge === 's') {
                  const db = Math.max(-orig.c.b, Math.min(0.8 - orig.c.t - orig.c.b, -dy / fullH));
                  nc.b = +(orig.c.b + db).toFixed(4);
                  nh = Math.max(16, orig.h - db * fullH);
                }
                o.crop = nc; o.x = +nx.toFixed(1); o.y = +ny.toFixed(1); o.w = +nw.toFixed(1); o.h = +nh.toFixed(1);
                el.style.left = (o.x * scale).toFixed(1) + 'px';
                el.style.top = (o.y * scale).toFixed(1) + 'px';
                el.style.width = (o.w * scale).toFixed(1) + 'px';
                el.style.height = (o.h * scale).toFixed(1) + 'px';
                const im = el.querySelector('img');
                if (im) {
                  const vw2 = Math.max(0.05, 1 - nc.l - nc.r), vh2 = Math.max(0.05, 1 - nc.t - nc.b);
                  im.style.width = (100 / vw2).toFixed(2) + '%';
                  im.style.height = (100 / vh2).toFixed(2) + '%';
                  im.style.left = (-nc.l * 100 / vw2).toFixed(2) + '%';
                  im.style.top = (-nc.t * 100 / vh2).toFixed(2) + '%';
                }
              };
              const onUp = () => {
                window.removeEventListener('pointermove', onMv);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
              };
              window.addEventListener('pointermove', onMv);
              window.addEventListener('pointerup', onUp);
              window.addEventListener('pointercancel', onUp);
            });
            el.appendChild(chd);
          });
        } else if (!bgObj && !o.locked && window.EDITOR_OBJECTS && o.id === selectedObjId && editingObjId !== o.id) {
          const proxyObj = {
            get x() { return o.x; }, set x(v) { o.x = v; },
            get top() { return o.y; }, set top(v) { o.y = v; },
            get width() { return o.w; }, set width(v) { o.w = v; },
            get height() { return o.h; }, set height(v) { o.h = v; },
            get angle() { return o.angle; }, set angle(v) { o.angle = v; },
            lockAspect: o.lockAspect !== undefined ? o.lockAspect : true
          };
          let pushed = false;
          window.EDITOR_OBJECTS.appendTransformHandles(el, proxyObj, {
            accentColor: '#ea580c',
            getScale: () => scale * (pz ? pz.getScale() : 1),
            onStartDrag: () => { objMenuVisible = false; hideObjMenu(); if (!pushed) { pushHist(); pushed = true; } },
            onRotate: (deg) => {
              if (degBadge) {
                const normD = Math.round(((deg % 360) + 360) % 360);
                degBadge.textContent = normD + '°';
                degBadge.classList.add('on');
              }
            },
            onRotateEnd: () => {
              if (degBadge) degBadge.classList.remove('on');
            },
            onLiveUpdate: () => {
              el.style.left = (o.x * scale).toFixed(1) + 'px';
              el.style.top = (o.y * scale).toFixed(1) + 'px';
              el.style.width = (o.w * scale).toFixed(1) + 'px';
              el.style.height = (o.h * scale).toFixed(1) + 'px';
              el.style.transform = objTransformCss(o);
            }
          });
        }

        if (!bgObj) {
          el.addEventListener('pointerdown', (e) => {
            if (e.target.closest('[data-hdl],[data-crop]') || editingObjId === o.id) return;
            e.stopPropagation();
            closeThumbPopup();
            insertBarOpen = false;
            if (multiSelectMode) {
              if (multiSelIds.has(o.id)) multiSelIds.delete(o.id);
              else multiSelIds.add(o.id);
              selectedObjId = o.id;
              renderCanvas();
              return;
            }
            if (selectedObjId !== o.id) {
              selectedObjId = o.id;
              cropModeObjId = null;
              editingObjId = null;
              objMenuVisible = true;
              renderCanvas();
              return;
            }
            if (o.locked) { objMenuVisible = !objMenuVisible; renderCanvas(); return; }
            try { el.setPointerCapture && el.setPointerCapture(e.pointerId); } catch {}
            const x0 = o.x, y0 = o.y, sx = e.clientX, sy = e.clientY;
            const totScale = Math.max(0.25, scale * (pz ? pz.getScale() : 1));
            const snapThresh = 5 / totScale;
            const maxX = Math.max(0, deck.slideW - o.w);
            const maxY = Math.max(0, deck.slideH - o.h);
            const xTargets = [
              { ox: 0, gx: 0, ctr: false },
              { ox: deck.slideW / 2 - o.w / 2, gx: deck.slideW / 2, ctr: true },
              { ox: deck.slideW - o.w, gx: deck.slideW, ctr: false }
            ];
            const yTargets = [
              { oy: 0, gy: 0, ctr: false },
              { oy: deck.slideH / 2 - o.h / 2, gy: deck.slideH / 2, ctr: true },
              { oy: deck.slideH - o.h, gy: deck.slideH, ctr: false }
            ];
            for (const sib of s.objects) {
              if (sib.id === o.id || isBgObject(sib)) continue;
              xTargets.push(
                { ox: sib.x, gx: sib.x, ctr: false },
                { ox: sib.x + sib.w - o.w, gx: sib.x + sib.w, ctr: false },
                { ox: sib.x - o.w, gx: sib.x, ctr: false },
                { ox: sib.x + sib.w, gx: sib.x + sib.w, ctr: false },
                { ox: sib.x + sib.w / 2 - o.w / 2, gx: sib.x + sib.w / 2, ctr: false }
              );
              yTargets.push(
                { oy: sib.y, gy: sib.y, ctr: false },
                { oy: sib.y + sib.h - o.h, gy: sib.y + sib.h, ctr: false },
                { oy: sib.y - o.h, gy: sib.y, ctr: false },
                { oy: sib.y + sib.h, gy: sib.y + sib.h, ctr: false },
                { oy: sib.y + sib.h / 2 - o.h / 2, gy: sib.y + sib.h / 2, ctr: false }
              );
            }

            let mv = false, rafDrag = 0;
            let curNx = x0, curNy = y0, lastCx = sx, lastCy = sy;
            const applyDragFrame = () => {
              rafDrag = 0;
              const dx = (lastCx - sx) / totScale, dy = (lastCy - sy) / totScale;
              let nx = Math.max(0, Math.min(maxX, x0 + dx));
              let ny = Math.max(0, Math.min(maxY, y0 + dy));
              let guideX = null, bestDx = snapThresh, gxCtr = false;
              for (const xt of xTargets) {
                const d = Math.abs(nx - xt.ox);
                if (d < bestDx) { bestDx = d; nx = Math.max(0, Math.min(maxX, xt.ox)); guideX = xt.gx; gxCtr = !!xt.ctr; }
              }
              let guideY = null, bestDy = snapThresh, gyCtr = false;
              for (const yt of yTargets) {
                const d = Math.abs(ny - yt.oy);
                if (d < bestDy) { bestDy = d; ny = Math.max(0, Math.min(maxY, yt.oy)); guideY = yt.gy; gyCtr = !!yt.ctr; }
              }
              curNx = nx; curNy = ny;
              sxLine.style.display = (guideX !== null && gxCtr) ? 'block' : 'none';
              if (guideX !== null && gxCtr) sxLine.style.left = (guideX * scale).toFixed(1) + 'px';
              exLine.style.display = (guideX !== null && !gxCtr) ? 'block' : 'none';
              if (guideX !== null && !gxCtr) exLine.style.left = (guideX * scale).toFixed(1) + 'px';
              syLine.style.display = (guideY !== null && gyCtr) ? 'block' : 'none';
              if (guideY !== null && gyCtr) syLine.style.top = (guideY * scale).toFixed(1) + 'px';
              eyLine.style.display = (guideY !== null && !gyCtr) ? 'block' : 'none';
              if (guideY !== null && !gyCtr) eyLine.style.top = (guideY * scale).toFixed(1) + 'px';
              el.style.transform = objTransformCss(o, (nx - x0) * scale, (ny - y0) * scale);
            };

            const onMv = (ev) => {
              lastCx = ev.clientX; lastCy = ev.clientY;
              if (!mv && Math.hypot(lastCx - sx, lastCy - sy) > 3) {
                mv = true;
                objMenuVisible = false;
                hideObjMenu();
              }
              if (!mv) return;
              if (!rafDrag) rafDrag = requestAnimationFrame(applyDragFrame);
            };
            const onUp = (ev) => {
              if (rafDrag) { cancelAnimationFrame(rafDrag); applyDragFrame(); }
              sxLine.style.display = 'none'; syLine.style.display = 'none';
              exLine.style.display = 'none'; eyLine.style.display = 'none';
              window.removeEventListener('pointermove', onMv);
              window.removeEventListener('pointerup', onUp);
              window.removeEventListener('pointercancel', onUp);
              if (mv) {
                pushHist();
                o.x = +curNx.toFixed(1);
                o.y = +curNy.toFixed(1);
                el.style.left = (o.x * scale).toFixed(1) + 'px';
                el.style.top = (o.y * scale).toFixed(1) + 'px';
                el.style.transform = objTransformCss(o);
                renderStrip();
              } else {
                objMenuVisible = !objMenuVisible;
                if (objMenuVisible) showObjContextMenu(o, el);
                else hideObjMenu();
              }
            };
            window.addEventListener('pointermove', onMv);
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onUp);
          });
        }

        if (isSel) selDomEl = el;
        cv.appendChild(el);
      }

      if (selDomEl && objMenuVisible && editingObjId !== selectedObjId) {
        requestAnimationFrame(() => { if (selDomEl && selDomEl.isConnected) showObjContextMenu(selObj(), selDomEl); });
      }
      ntBox.classList.toggle('on', notesOpen);
      ntInp.value = s.notes || '';
      syncPill();
      renderStrip();
    };

    const extractDeckChrome = (refSlide) => {
      const chrome = [];
      const candidates = [];
      const ref = refSlide || deck.slides[curSlide] || deck.slides[1] || deck.slides[0];
      if (ref && ref.objects) candidates.push(...ref.objects);
      const lay = (deck.layouts || []).find((l) => l.path === (ref && ref.layoutPath)) || (deck.layouts && deck.layouts[0]);
      const layDecor = (lay && lay.decorObjs) || deck.masterDecorObjs || [];
      for (const d of layDecor) candidates.push(d);
      const H = deck.slideH, W = deck.slideW;
      const seenKey = new Set();
      for (const o of candidates) {
        const isFooterBar = o.kind === 'shape' && !o.text?.trim() && o.fill && o.y >= H * 0.84 && o.w >= W * 0.6;
        const isFooterText = o.kind === 'shape' && (o.y >= H * 0.85) && (o.fontSize || 12) <= 16;
        const isLogo = o.kind === 'image' && o.w <= W * 0.28 && o.h <= H * 0.22 && (o.y <= H * 0.25 || o.y >= H * 0.78);
        const isFullBg = isBgObject(o);
        const fromLayDecor = layDecor.includes(o);
        if (fromLayDecor || isFooterBar || isFooterText || isLogo || isFullBg) {
          const key = `${o.kind}:${Math.round(o.x)}:${Math.round(o.y)}:${Math.round(o.w)}`;
          if (seenKey.has(key)) continue;
          seenKey.add(key);
          chrome.push(cloneSlideObj(o, true));
        }
      }
      return chrome;
    };

    const makeSlideFromLayout = (layOrKey, afterIdx = curSlide) => {
      const th = deck.theme || DEFAULT_THEME;
      const refSlide = deck.slides[afterIdx] || deck.slides[curSlide] || deck.slides[0];
      const layObj = typeof layOrKey === 'object' ? layOrKey : null;
      const layKey = typeof layOrKey === 'string' ? layOrKey : (layObj?.name || 'titleContent');
      const matchedLay = layObj || (deck.layouts || []).find((l) => l.path === refSlide?.layoutPath) || (deck.layouts || []).find((l) => new RegExp(layKey.replace(/([A-Z])/g, '.*$1'), 'i').test(l.name)) || (deck.layouts && deck.layouts[0]);
      const chromeObjs = extractDeckChrome(refSlide);
      const hasDarkFooterBg = chromeObjs.some(isBgObject);
      const slideBg = layObj?.bg || (!hasDarkFooterBg ? (refSlide?.bgColor || deck.masterBg || th.lt1 || '#ffffff') : '#ffffff');
      const titleCol = th.dk1 || '#0f172a';
      const bodyCol = th.dk2 || '#334155';
      const accCol = th.acc1 || '#ea580c';
      const mjF = th.mjFont || 'Calibri';
      const mnF = th.mnFont || 'Calibri';
      const mkBox = (x, y, w, h, text, fontSize, bold, align, color, fontName, fill = '') => ({
        id: 'o_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        kind: 'shape', prst: 'rect', x, y, w, h, angle: 0, fill, stroke: '',
        insL: 8, insT: 6, insR: 8, insB: 6, vAlign: bold ? 'center' : 'flex-start', lnSpc: 1.15,
        paragraphs: [{ align, bullet: '', runs: [{ text, fontSize, bold, italic: false, underline: false, color, fontName }] }],
        text, fontSize, bold, italic: false, color, align, animation: '', isPlaceholderPrompt: text === 'Double-tap to add text'
      });
      const W = deck.slideW, H = deck.slideH;
      const contentH = chromeObjs.some((o) => o.y >= H * 0.84) ? Math.round(H * 0.82) : (H - 40);
      let objects = [];
      if (/blank/i.test(layKey)) {
        objects = [];
      } else if (/title.*slide|title$/i.test(layKey) && !/content/i.test(layKey)) {
        objects = [
          mkBox(70, Math.round(H * 0.28), W - 140, 100, 'Presentation Title', 34, true, 'center', titleCol, mjF),
          mkBox(110, Math.round(H * 0.50), W - 220, 70, 'Subtitle or presenter name', 18, false, 'center', accCol, mnF)
        ];
      } else if (/section/i.test(layKey)) {
        objects = [
          mkBox(70, Math.round(H * 0.34), W - 140, 90, 'Section Header', 32, true, 'left', titleCol, mjF),
          mkBox(70, Math.round(H * 0.54), W - 140, 60, 'Section description', 18, false, 'left', bodyCol, mnF)
        ];
      } else if (/twoContent|comparison/i.test(layKey)) {
        const colW = Math.round((W - 150) / 2);
        objects = [
          mkBox(120, 26, W - 160, 64, 'Slide Title', 26, true, 'left', titleCol, mjF),
          mkBox(56, 108, colW, contentH - 118, 'Left column content', 17, false, 'left', bodyCol, mnF),
          mkBox(94 + colW, 108, colW, contentH - 118, 'Right column content', 17, false, 'left', bodyCol, mnF)
        ];
      } else if (/titleOnly/i.test(layKey)) {
        objects = [mkBox(120, 26, W - 160, 68, 'Slide Title', 28, true, 'left', titleCol, mjF)];
      } else {
        objects = [
          mkBox(120, 26, W - 160, 64, 'Slide Title', 28, true, 'left', titleCol, mjF),
          mkBox(56, 106, W - 112, contentH - 120, '• Tap to add content', 18, false, 'left', bodyCol, mnF)
        ];
      }
      return {
        id: 'sl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
        origPath: null,
        origXml: '',
        origRelXml: '',
        layoutPath: matchedLay?.path || '',
        showMasterSp: true,
        hidden: false,
        bgColor: slideBg,
        origBgColor: slideBg,
        transition: 'none',
        notes: '',
        objects: [...chromeObjs, ...objects]
      };
    };

    const addNewSlide = (layOrKey = 'titleContent', afterIdx = curSlide, onDone) => {
      pushHist();
      deck.slides.splice(afterIdx + 1, 0, makeSlideFromLayout(layOrKey, afterIdx));
      curSlide = afterIdx + 1;
      selectedObjId = null;
      editingObjId = null;
      objMenuVisible = false;
      renderCanvas();
      if (onDone) onDone();
    };

    const getDisplayLayouts = () => {
      const fromDeck = Array.isArray(deck.layouts) && deck.layouts.length ? deck.layouts : [];
      if (fromDeck.length >= 4) return fromDeck;
      const baseChrome = extractDeckChrome(slideNow());
      const stdNames = ['Title Slide', 'Title and Content', 'Section Header', 'Two Content', 'Comparison', 'Title Only', 'Blank'];
      const merged = [...fromDeck];
      stdNames.forEach((n, i) => {
        if (!merged.some((l) => l.name.toLowerCase() === n.toLowerCase())) {
          merged.push({ path: `virtual:${i}`, name: n, bg: deck.masterBg || '#ffffff', ph: {}, decorObjs: baseChrome });
        }
      });
      return merged;
    };

    const applyLayoutToSlide = (s, lay) => {
      if (!s || !lay) return;
      pushHist();
      s.layoutPath = lay.path || s.layoutPath;
      const fresh = makeSlideFromLayout(lay, curSlide);
      const oldTexts = (s.objects || []).filter((o) => !isBgObject(o) && o.kind === 'shape' && o.text?.trim() && o.y < deck.slideH * 0.85);
      const oldImages = (s.objects || []).filter((o) => o.kind === 'image' && !(o.w <= deck.slideW * 0.28 && o.h <= deck.slideH * 0.22));
      const newBoxes = fresh.objects.filter((o) => !isBgObject(o) && o.kind === 'shape' && o.y < deck.slideH * 0.85);
      newBoxes.forEach((nb, idx) => {
        if (oldTexts[idx]) {
          nb.text = oldTexts[idx].text;
          nb.paragraphs = oldTexts[idx].paragraphs ? oldTexts[idx].paragraphs.map((p) => ({ ...p, runs: p.runs.map((r) => ({ ...r })) })) : nb.paragraphs;
        }
      });
      if (oldTexts.length > newBoxes.length) {
        for (let k = newBoxes.length; k < oldTexts.length; k++) fresh.objects.push(oldTexts[k]);
      }
      oldImages.forEach((im) => fresh.objects.push(im));
      s.objects = fresh.objects;
      if (fresh.bgColor) s.bgColor = fresh.bgColor;
      selectedObjId = null;
      editingObjId = null;
      renderCanvas();
    };

    const openLayoutPage = (slideIdx = curSlide) => {
      const targetSlide = deck.slides[slideIdx] || slideNow();
      const layouts = getDisplayLayouts();
      const masterTitle = deck.masterName || 'Master 1';
      const ov = document.createElement('div');
      ov.className = 'op-layout-ov';
      ov.id = 'op-layout-ov';
      const chromeMini = extractDeckChrome(targetSlide).filter((o) => o.kind === 'shape' && o.fill && o.y >= deck.slideH * 0.82);
      const footerBarStyle = chromeMini[0] ? `<div style="position:absolute;left:0;right:0;bottom:0;height:14%;background:${chromeMini[0].fill || '#00092f'}"></div>` : '';
      ov.innerHTML = `
        <div class="op-layout-hd">
          <button class="oe-ib" id="op-lay-back" aria-label="Back">${SH().svgIcon('back')}</button>
          <b>Layout</b>
        </div>
        <div class="op-layout-body">
          <div class="op-layout-master">${esc(masterTitle)}</div>
          <div class="op-lay-grid">
            ${layouts.map((l, idx) => {
              const nm = l.name || ('Layout ' + (idx + 1));
              const active = targetSlide.layoutPath && l.path === targetSlide.layoutPath;
              let phHtml = footerBarStyle;
              if (/blank/i.test(nm)) phHtml = footerBarStyle;
              else if (/two|compar/i.test(nm)) phHtml += '<div class="op-lay-ph" style="left:8%;top:12%;width:84%;height:18%">Title</div><div class="op-lay-ph" style="left:8%;top:34%;width:40%;height:46%">Content</div><div class="op-lay-ph" style="left:52%;top:34%;width:40%;height:46%">Content</div>';
              else if (/title only/i.test(nm)) phHtml += '<div class="op-lay-ph" style="left:8%;top:12%;width:84%;height:20%">Title</div>';
              else if (/section|title slide/i.test(nm)) phHtml += '<div class="op-lay-ph" style="left:14%;top:28%;width:72%;height:24%">Title</div><div class="op-lay-ph" style="left:20%;top:56%;width:60%;height:14%">Subtitle</div>';
              else phHtml += '<div class="op-lay-ph" style="left:8%;top:12%;width:84%;height:18%">Title</div><div class="op-lay-ph" style="left:8%;top:34%;width:84%;height:46%">Content</div>';
              return `<button type="button" class="op-lay-card ${active ? 'on' : ''}" data-lidx="${idx}">
                <div class="op-lay-prev" style="background:${l.bg || '#ffffff'}">${phHtml}</div>
                <span style="font-size:12px;font-weight:600">${esc(nm)}</span>
              </button>`;
            }).join('')}
          </div>
        </div>`;
      ov.querySelector('#op-lay-back').onclick = () => ov.remove();
      ov.addEventListener('click', (e) => {
        const card = e.target.closest('[data-lidx]');
        if (!card) return;
        const lay = layouts[+card.dataset.lidx];
        ov.remove();
        if (lay) applyLayoutToSlide(targetSlide, lay);
      });
      shell.root.appendChild(ov);
    };

    const openNewSlideSheet = (afterIdx = curSlide, onInserted) => {
      const th = deck.theme || DEFAULT_THEME;
      const bg = deck.masterBg || th.lt1 || '#ffffff';
      const acc = th.acc1 || '#ea580c';
      const lays = [
        { k: 'title', name: 'Title Slide', prev: `<div style="height:28%;margin:22% 14% 8%;background:${th.dk1};opacity:.8;border-radius:2px"></div><div style="height:14%;margin:0 24%;background:${acc};opacity:.7;border-radius:2px"></div>` },
        { k: 'titleContent', name: 'Title and Content', prev: `<div style="height:22%;background:${th.dk1};opacity:.8;border-radius:2px;margin-bottom:8%"></div><div style="height:56%;background:${th.dk2};opacity:.25;border-radius:2px"></div>` },
        { k: 'section', name: 'Section Header', prevBg: acc, prev: `<div style="height:26%;margin:24% 8% 8% 0;background:#fff;opacity:.92;border-radius:2px"></div><div style="height:14%;width:60%;background:#fff;opacity:.6;border-radius:2px"></div>` },
        { k: 'twoContent', name: 'Two Content', prev: `<div style="height:20%;background:${th.dk1};opacity:.8;border-radius:2px;margin-bottom:8%"></div><div style="display:flex;gap:6%;height:58%"><div style="flex:1;background:${th.dk2};opacity:.25;border-radius:2px"></div><div style="flex:1;background:${th.dk2};opacity:.25;border-radius:2px"></div></div>` },
        { k: 'titleOnly', name: 'Title Only', prev: `<div style="height:22%;background:${th.dk1};opacity:.8;border-radius:2px"></div>` },
        { k: 'blank', name: 'Blank', prev: '' }
      ];
      shell.openSheet({
        title: 'New Slide Layout',
        bodyHtml: `<div class="op-lay-grid">${lays.map((l) => `
          <button type="button" class="op-lay-card" data-lay="${l.k}">
            <div class="op-lay-prev" style="background:${l.prevBg || bg};padding:6px">${l.prev}</div>
            <b style="font-size:12.5px">${l.name}</b>
          </button>`).join('')}</div>`,
        onMount: (bd) => bd.addEventListener('click', (e) => {
          const k = e.target.closest('[data-lay]')?.dataset.lay;
          if (!k) return;
          shell.closeSheet();
          addNewSlide(k, afterIdx, onInserted);
        })
      });
    };

    const slideHasContent = (s) => !!(s && ((s.notes && s.notes.trim()) || (s.objects || []).some((o) => o.kind === 'image' || o.kind === 'table' || (o.text && o.text.trim()) || o.fill)));

    const duplicateSlideAt = (idx) => {
      if (idx < 0 || idx >= deck.slides.length) return;
      pushHist();
      const copy = cloneSlide(deck.slides[idx], true);
      deck.slides.splice(idx + 1, 0, copy);
      curSlide = idx + 1;
      selectedObjId = null;
      editingObjId = null;
      renderCanvas();
    };

    const deleteSlideAt = async (idx) => {
      if (deck.slides.length <= 1) {
        pushHist();
        deck.slides = [makeSlideFromLayout('blank', 0)];
        curSlide = 0; selectedObjId = null; editingObjId = null;
        window.toast && toast('Replaced last slide with blank master slide');
        renderCanvas();
        return true;
      }
      pushHist();
      deck.slides.splice(idx, 1);
      if (curSlide >= deck.slides.length) curSlide = deck.slides.length - 1;
      else if (curSlide > idx) curSlide--;
      selectedObjId = null;
      editingObjId = null;
      objMenuVisible = false;
      renderCanvas();
      return true;
    };

    let sorterOv = null;
    const renderMiniSlideHtml = (s) => {
      const objs = (s.objects || []).slice(0, 12).map((o) => {
        const l = ((o.x / deck.slideW) * 100).toFixed(1), t = ((o.y / deck.slideH) * 100).toFixed(1);
        const w = Math.max(4, (o.w / deck.slideW) * 100).toFixed(1), h = Math.max(4, (o.h / deck.slideH) * 100).toFixed(1);
        if (o.kind === 'image' && o.dataUrl) return `<img src="${o.dataUrl}" style="position:absolute;left:${l}%;top:${t}%;width:${w}%;height:${h}%;object-fit:contain;pointer-events:none">`;
        return `<div style="position:absolute;left:${l}%;top:${t}%;width:${w}%;height:${h}%;overflow:hidden;font-size:6px;line-height:1.1;color:${o.color || '#111'};font-weight:${o.bold ? 700 : 400};${o.fill ? `background:${o.fill};` : ''}pointer-events:none">${esc((o.text || '').slice(0, 48))}</div>`;
      }).join('');
      return `<div class="op-smini" style="background:${s.bgColor || '#fff'}">${objs}</div>`;
    };

    const openSlideSorter = () => {
      if (sorterOv) { sorterOv.remove(); sorterOv = null; }
      const ov = document.createElement('div');
      ov.className = 'op-sorter-ov';
      ov.id = 'op-sorter';
      sorterOv = ov;
      document.body.appendChild(ov);

      const paintSorter = () => {
        if (!ov.isConnected) return;
        ov.innerHTML = `
          <div class="op-sorter-hd">
            <b>Slide Sorter (${deck.slides.length})</b>
            <button id="op-srt-undo" ${hist.canUndo() ? '' : 'disabled style="opacity:.4"'}>Undo</button>
            <button id="op-srt-new" class="pri">+ New Slide</button>
            <button id="op-srt-done">Done</button>
          </div>
          <div class="op-sorter-grid" id="op-srt-grid">
            ${deck.slides.map((s, i) => `
              <div class="op-scard ${i === curSlide ? 'on' : ''} ${s.hidden ? 'hid' : ''}" data-si="${i}">
                ${renderMiniSlideHtml(s)}
                <div class="op-smeta">
                  <span class="op-snum">${i + 1}${s.hidden ? ' Hidden' : ''}</span>
                  <button type="button" class="op-smbtn" data-sm="${i}" aria-label="Slide actions">⋮</button>
                </div>
              </div>`).join('')}
          </div>`;
      };
      paintSorter();

      const openSlideMenu = (idx) => {
        const s = deck.slides[idx];
        shell.openSheet({
          title: `Slide ${idx + 1}`,
          bodyHtml: `<div class="oe-card">
            <button class="oe-row" data-sa="dup"><span class="oe-rlbl">Duplicate</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-sa="newafter"><span class="oe-rlbl">New Slide After</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-sa="hide"><span class="oe-rlbl">${s.hidden ? 'Unhide' : 'Hide'} Slide</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-sa="del"><span class="oe-rlbl" style="color:#f87171">Delete</span><span class="oe-rval">›</span></button>
          </div>`,
          onMount: (bd) => bd.addEventListener('click', async (e) => {
            const act = e.target.closest('[data-sa]')?.dataset.sa;
            if (!act) return;
            shell.closeSheet();
            if (act === 'dup') { duplicateSlideAt(idx); paintSorter(); }
            else if (act === 'newafter') openNewSlideSheet(idx, paintSorter);
            else if (act === 'hide') { pushHist(); deck.slides[idx].hidden = !deck.slides[idx].hidden; renderCanvas(); paintSorter(); }
            else if (act === 'del') { if (await deleteSlideAt(idx)) paintSorter(); }
          })
        });
      };

      ov.addEventListener('click', (e) => {
        if (e.target.closest('#op-srt-done')) { ov.remove(); sorterOv = null; return; }
        if (e.target.closest('#op-srt-new')) { openNewSlideSheet(curSlide, paintSorter); return; }
        if (e.target.closest('#op-srt-undo') && hist.canUndo()) {
          hist.redo.push(snapSlides());
          deck.slides = hist.undo.pop();
          curSlide = Math.min(curSlide, deck.slides.length - 1);
          renderCanvas();
          paintSorter();
          return;
        }
        const mb = e.target.closest('[data-sm]');
        if (mb) { e.stopPropagation(); openSlideMenu(+mb.dataset.sm); }
      });

      ov.addEventListener('pointerdown', (e) => {
        if (e.target.closest('[data-sm]')) return;
        const card = e.target.closest('.op-scard');
        if (!card) return;
        const fromIdx = +card.dataset.si;
        const sx = e.clientX, sy = e.clientY;
        let dragging = false;
        let longPressed = false;
        let dropIdx = fromIdx;
        const lpTm = setTimeout(() => {
          longPressed = true;
          card.classList.add('dragging');
        }, 260);

        const clearIndicators = () => ov.querySelectorAll('.op-scard').forEach((c) => c.classList.remove('drop-before', 'drop-after'));

        const onMv = (ev) => {
          const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
          if (!dragging && dist > 12) {
            clearTimeout(lpTm);
            dragging = true;
            card.classList.add('dragging');
          }
          if (!dragging) return;
          const cards = [...ov.querySelectorAll('.op-scard')];
          clearIndicators();
          let target = cards.find((c) => {
            const r = c.getBoundingClientRect();
            return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
          });
          if (!target && cards.length) {
            target = cards.reduce((best, c) => {
              const r = c.getBoundingClientRect();
              const d = Math.hypot(ev.clientX - (r.left + r.width / 2), ev.clientY - (r.top + r.height / 2));
              return !best || d < best.d ? { el: c, d } : best;
            }, null)?.el;
          }
          if (target) {
            const ti = +target.dataset.si;
            dropIdx = ti;
            if (ti !== fromIdx) target.classList.add(ti < fromIdx ? 'drop-before' : 'drop-after');
          }
        };

        const onUp = () => {
          clearTimeout(lpTm);
          window.removeEventListener('pointermove', onMv);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          card.classList.remove('dragging');
          clearIndicators();
          if (dragging && dropIdx !== fromIdx) {
            pushHist();
            const [mv] = deck.slides.splice(fromIdx, 1);
            deck.slides.splice(dropIdx, 0, mv);
            if (curSlide === fromIdx) curSlide = dropIdx;
            else if (fromIdx < curSlide && dropIdx >= curSlide) curSlide--;
            else if (fromIdx > curSlide && dropIdx <= curSlide) curSlide++;
            renderCanvas();
            paintSorter();
          } else if (!dragging && longPressed) {
            openSlideMenu(fromIdx);
          } else if (!dragging) {
            curSlide = fromIdx;
            selectedObjId = null; editingObjId = null;
            ov.remove(); sorterOv = null;
            renderCanvas();
          }
        };
        window.addEventListener('pointermove', onMv);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    };

    // F10 Find & Replace across all slides
    const buildPptMatches = (q, matchCase, wholeWord) => {
      findState.matches = [];
      if (!q) { findState.cur = -1; return; }
      const escQ = SH().escapeRegExp(q);
      const re = new RegExp(wholeWord ? `\\b${escQ}\\b` : escQ, matchCase ? 'g' : 'gi');
      deck.slides.forEach((s, slideIdx) => {
        s.objects.forEach((o) => {
          if (o.kind !== 'shape' || !o.text) return;
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(o.text)) !== null) {
            if (m[0].length === 0) { re.lastIndex++; continue; }
            findState.matches.push({ slideIdx, objId: o.id, start: m.index, end: m.index + m[0].length });
          }
        });
      });
      findState.cur = findState.matches.length ? 0 : -1;
    };

    const focusPptMatch = () => {
      if (findState.bar) findState.bar.setCount(findState.cur + 1, findState.matches.length);
      if (findState.cur >= 0 && findState.matches[findState.cur]) {
        curSlide = findState.matches[findState.cur].slideIdx;
        selectedObjId = findState.matches[findState.cur].objId;
      }
      renderCanvas();
    };

    const openPptFind = () => {
      findState.active = true;
      findState.bar = shell.openFindBar({
        initialQuery: findState.q,
        onQuery: ({ query, matchCase, wholeWord }) => {
          findState.q = query; findState.matchCase = matchCase; findState.wholeWord = wholeWord;
          buildPptMatches(query, matchCase, wholeWord);
          focusPptMatch();
        },
        onStep: (dir) => {
          if (!findState.matches.length) return;
          findState.cur = (findState.cur + dir + findState.matches.length) % findState.matches.length;
          focusPptMatch();
        },
        onReplace: ({ replaceText }) => {
          if (findState.cur < 0 || !findState.matches.length) return;
          const m = findState.matches[findState.cur];
          const s = deck.slides[m.slideIdx];
          const o = s?.objects.find((x) => x.id === m.objId);
          if (!o) return;
          pushHist();
          o.text = (o.text || '').slice(0, m.start) + replaceText + (o.text || '').slice(m.end);
          if (Array.isArray(o.paragraphs)) o.paragraphs = o.text.split(/\r?\n/).map((ln, i) => ({ ...(o.paragraphs[i] || {}), bullet: '', runs: [{ ...(o.paragraphs[i]?.runs[0] || { fontSize: o.fontSize, bold: o.bold, italic: o.italic, color: o.color }), text: ln }] }));
          buildPptMatches(findState.q, findState.matchCase, findState.wholeWord);
          if (findState.matches.length) findState.cur = Math.min(findState.cur, findState.matches.length - 1);
          focusPptMatch();
        },
        onReplaceAll: ({ replaceText }) => {
          if (!findState.matches.length) return;
          pushHist();
          const count = findState.matches.length;
          for (let i = findState.matches.length - 1; i >= 0; i--) {
            const m = findState.matches[i];
            const o = deck.slides[m.slideIdx]?.objects.find((x) => x.id === m.objId);
            if (!o) continue;
            o.text = (o.text || '').slice(0, m.start) + replaceText + (o.text || '').slice(m.end);
            if (Array.isArray(o.paragraphs)) o.paragraphs = o.text.split(/\r?\n/).map((ln, li) => ({ ...(o.paragraphs[li] || {}), bullet: '', runs: [{ ...(o.paragraphs[li]?.runs[0] || { fontSize: o.fontSize, bold: o.bold, italic: o.italic, color: o.color }), text: ln }] }));
          }
          buildPptMatches(findState.q, findState.matchCase, findState.wholeWord);
          focusPptMatch();
          if (window.toast) window.toast(`Replaced ${count}`);
        },
        onClose: () => {
          findState.active = false;
          findState.matches = [];
          findState.cur = -1;
          findState.bar = null;
          renderCanvas();
        }
      });
    };

    const startPlayMode = () => {
      let pIdx = curSlide;
      let penOn = false;
      const pl = document.createElement('div');
      pl.className = 'op-player';
      pl.innerHTML = `
        <div class="op-player-bar">
          <button class="oe-ib" id="pl-exit">${SH().svgIcon('back')}</button>
          <b id="pl-lbl" style="flex:1">Slide ${pIdx + 1} / ${deck.slides.length}</b>
          <button class="oe-dlg-btn" id="pl-pen">Pen Off</button>
          <button class="oe-dlg-btn" id="pl-prev">◀</button>
          <button class="oe-dlg-btn pri" id="pl-next">▶</button>
        </div>
        <div id="pl-stage" style="flex:1;position:relative;display:grid;place-items:center;overflow:hidden">
          <div id="pl-slide" style="position:relative;background:#fff;overflow:hidden"></div>
          <canvas id="pl-draw" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"></canvas>
        </div>`;
      document.body.appendChild(pl);
      const sBox = pl.querySelector('#pl-slide');
      const dCv = pl.querySelector('#pl-draw');
      const paint = () => {
        const s = deck.slides[pIdx];
        const k = Math.min((window.innerWidth - 16) / deck.slideW, (window.innerHeight - 80) / deck.slideH);
        sBox.style.cssText = `width:${Math.round(deck.slideW * k)}px;height:${Math.round(deck.slideH * k)}px;background:${s.bgColor || '#fff'};position:relative;overflow:hidden`;
        sBox.innerHTML = s.objects.map((o) => `<div style="position:absolute;left:${o.x * k}px;top:${o.y * k}px;width:${o.w * k}px;height:${o.h * k}px;transform:rotate(${o.angle || 0}deg);${o.fill ? `background:${o.fill};` : ''}${o.stroke ? `border:${o.strokeW || 1.5}px solid ${o.stroke};` : ''}${o.prst === 'ellipse' ? 'border-radius:50%;' : ''}display:flex;align-items:center;justify-content:center;padding:6px;box-sizing:border-box">${o.kind === 'image' && o.dataUrl ? `<img src="${o.dataUrl}" style="width:100%;height:100%;object-fit:contain">` : `<div style="width:100%;color:${o.color || '#111'};font-size:${Math.max(8, (o.fontSize || 18) * k)}px;font-weight:${o.bold ? 700 : 400};text-align:${o.align || 'left'};white-space:pre-wrap">${esc(o.text || '')}</div>`}</div>`).join('');
        pl.querySelector('#pl-lbl').textContent = `Slide ${pIdx + 1} / ${deck.slides.length}`;
      };
      pl.querySelector('#pl-exit').onclick = () => pl.remove();
      pl.querySelector('#pl-prev').onclick = () => { if (pIdx > 0) { pIdx--; paint(); } };
      pl.querySelector('#pl-next').onclick = () => { if (pIdx < deck.slides.length - 1) { pIdx++; paint(); } };
      pl.querySelector('#pl-pen').onclick = () => {
        penOn = !penOn;
        pl.querySelector('#pl-pen').textContent = penOn ? 'Pen On' : 'Pen Off';
        dCv.style.pointerEvents = penOn ? 'auto' : 'none';
        dCv.width = dCv.clientWidth; dCv.height = dCv.clientHeight;
      };
      let drawing = false;
      dCv.onpointerdown = (e) => { if (!penOn) return; drawing = true; const x = dCv.getContext('2d'); x.strokeStyle = '#ef4444'; x.lineWidth = 3; x.beginPath(); x.moveTo(e.offsetX, e.offsetY); };
      dCv.onpointermove = (e) => { if (!drawing) return; const x = dCv.getContext('2d'); x.lineTo(e.offsetX, e.offsetY); x.stroke(); };
      dCv.onpointerup = () => { drawing = false; };
      paint();
    };

    const insertTextBoxSmart = () => {
      const s = slideNow();
      const bw = 280, bh = 72;
      const pos = findEmptySpot(s, bw, bh);
      pushHist();
      const no = {
        id: 'o_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
        kind: 'shape', prst: 'rect', x: pos.x, y: pos.y, w: bw, h: bh, angle: 0,
        fill: '', stroke: '', insL: 7, insT: 4, insR: 7, insB: 4, vAlign: 'center', lnSpc: 1.15,
        paragraphs: [{ align: 'center', bullet: '', runs: [{ text: 'Double-tap to add text', fontSize: 20, bold: false, italic: false, underline: false, color: '#111827', fontName: 'Calibri' }] }],
        text: 'Double-tap to add text', isPlaceholderPrompt: true,
        fontSize: 20, bold: false, italic: false, color: '#111827', align: 'center', animation: ''
      };
      s.objects.push(no);
      selectedObjId = no.id;
      insertBarOpen = false;
      objMenuVisible = true;
      renderCanvas();
      return no;
    };

    const insertShapeSmart = (prst = 'roundRect', label = '') => {
      const s = slideNow();
      const isLine = prst === 'line' || prst === 'rtArrow';
      const bw = isLine ? 220 : 160, bh = isLine ? (prst === 'line' ? 28 : 74) : 120;
      const pos = findEmptySpot(s, bw, bh);
      pushHist();
      const no = {
        id: 'o_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
        kind: 'shape', prst, x: pos.x, y: pos.y, w: bw, h: bh, angle: 0,
        fill: prst === 'line' ? '' : '#ffedd5', stroke: '#ea580c', strokeW: 2,
        insL: 7, insT: 4, insR: 7, insB: 4, vAlign: 'center', lnSpc: 1.15,
        text: label, fontSize: 16, bold: false, italic: false, color: '#7c2d12', align: 'center', animation: ''
      };
      s.objects.push(no);
      selectedObjId = no.id;
      insertBarOpen = false;
      objMenuVisible = true;
      renderCanvas();
      return no;
    };

    const insertImageBytes = (bytes, mime = 'image/png', replaceTarget = null, natW = 0, natH = 0) => {
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      pushHist();
      if (replaceTarget) {
        replaceTarget._newBytes = bytes;
        replaceTarget._written = false;
        replaceTarget.mime = mime;
        replaceTarget.dataUrl = url;
        replaceTarget.crop = { l: 0, t: 0, r: 0, b: 0 };
      } else {
        const s = slideNow();
        let w = 260, h = 180;
        if (natW > 0 && natH > 0) {
          const maxW = Math.min(340, deck.slideW * 0.45);
          const maxH = Math.min(240, deck.slideH * 0.5);
          const sc = Math.min(maxW / natW, maxH / natH);
          w = Math.max(80, Math.round(natW * sc));
          h = Math.max(60, Math.round(natH * sc));
        }
        const pos = findEmptySpot(s, w, h);
        const no = {
          id: 'im_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
          kind: 'image', x: pos.x, y: pos.y, w, h, origW: w, origH: h,
          lockAspect: true, flipH: false, flipV: false,
          crop: { l: 0, t: 0, r: 0, b: 0 }, opacity: 1, angle: 0,
          _newBytes: bytes, mime, dataUrl: url, natW, natH
        };
        s.objects.push(no);
        selectedObjId = no.id;
        objMenuVisible = false;
      }
      renderCanvas();
    };

    const pickImage = (replaceTarget) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        const bytes = new Uint8Array(await f.arrayBuffer());
        insertImageBytes(bytes, f.type || 'image/jpeg', replaceTarget);
      };
      inp.click();
    };

    const closeImageDock = () => {
      if (dockPanel) { dockPanel.remove(); dockPanel = null; insertBarOpen = false; recomputeFitScale(); renderCanvas(); }
    };

    const generateStockGraphicPng = (title, c1Hex, c2Hex, motif) => new Promise((resolve) => {
      const cvg = document.createElement('canvas');
      cvg.width = 480; cvg.height = 300;
      const ctx = cvg.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 480, 300);
      g.addColorStop(0, c1Hex); g.addColorStop(1, c2Hex);
      ctx.fillStyle = g; ctx.fillRect(0, 0, 480, 300);
      ctx.globalAlpha = 0.22; ctx.fillStyle = '#ffffff';
      if (motif === 'wave') {
        ctx.beginPath(); ctx.moveTo(0, 210); ctx.bezierCurveTo(140, 120, 320, 260, 480, 150); ctx.lineTo(480, 300); ctx.lineTo(0, 300); ctx.closePath(); ctx.fill();
      } else if (motif === 'nodes') {
        [[90, 90], [210, 70], [340, 130], [160, 210], [300, 220]].forEach(([x, y], idx, arr) => {
          ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.fill();
          if (arr[idx + 1]) { ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(arr[idx + 1][0], arr[idx + 1][1]); ctx.stroke(); }
        });
      } else {
        ctx.beginPath(); ctx.arc(370, 90, 88, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(110, 230, 62, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 0.92; ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.fillText(title, 26, 264);
      cvg.toBlob(async (b) => resolve(b ? new Uint8Array(await b.arrayBuffer()) : null), 'image/png');
    });

    const openImageProcessingModal = (imgBytes, mime = 'image/jpeg') => {
      let curBytes = imgBytes;
      let curMime = mime;
      let rotDeg = 0;
      let url = URL.createObjectURL(new Blob([curBytes], { type: curMime }));
      const ov = document.createElement('div');
      ov.className = 'op-iproc-ov';
      ov.id = 'op-iproc-ov';
      ov.innerHTML = `
        <div class="op-iproc-hd">
          <button class="oe-ib" id="ip-close" aria-label="Close">${SH().svgIcon('x')}</button>
          <b style="font-size:15.5px">Image Processing</b>
          <span style="width:36px"></span>
        </div>
        <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px;min-height:0">
          <img id="ip-img" src="${url}" style="max-width:100%;max-height:100%;object-fit:contain;border-radius:4px">
          <div style="margin-top:8px;font-size:12px;color:#9ca3af;font-weight:700">1 / 1</div>
        </div>
        <div class="op-iproc-ft">
          <button class="op-pop-btn" id="ip-croprot">${SH().svgIcon('crop')}<span>Crop &amp; Rotate</span></button>
          <button class="op-pop-btn" id="ip-ocr">${SH().svgIcon('format')}<span>Extract Text</span></button>
          <button class="op-pop-btn" id="ip-pdf">${SH().svgIcon('pdf')}<span>Convert to PDF</span></button>
          <button class="op-iproc-exp" id="ip-export">Export</button>
        </div>`;
      const imgEl = ov.querySelector('#ip-img');
      const bakeRotation = () => new Promise((resolve) => {
        if (!rotDeg) { resolve({ bytes: curBytes, mime: curMime, w: imgEl.naturalWidth || 480, h: imgEl.naturalHeight || 360 }); return; }
        const c = document.createElement('canvas');
        const nw = imgEl.naturalWidth || 480, nh = imgEl.naturalHeight || 360;
        const swap = (rotDeg % 180) !== 0;
        c.width = swap ? nh : nw; c.height = swap ? nw : nh;
        const ctx = c.getContext('2d');
        ctx.translate(c.width / 2, c.height / 2);
        ctx.rotate((rotDeg * Math.PI) / 180);
        ctx.drawImage(imgEl, -nw / 2, -nh / 2);
        c.toBlob(async (bl) => resolve({ bytes: new Uint8Array(await bl.arrayBuffer()), mime: 'image/png', w: c.width, h: c.height }), 'image/png');
      });
      ov.querySelector('#ip-close').onclick = () => { URL.revokeObjectURL(url); ov.remove(); };
      ov.querySelector('#ip-croprot').onclick = () => { rotDeg = (rotDeg + 90) % 360; imgEl.style.transform = `rotate(${rotDeg}deg)`; };
      ov.querySelector('#ip-ocr').onclick = async () => {
        if (window.OCR_ENGINE && window.OCR_ENGINE.recognize) {
          const b = await bakeRotation();
          const txt = await window.OCR_ENGINE.recognize(b.bytes).catch(() => '');
          window.toast && toast(txt ? 'Extracted: ' + txt.slice(0, 60) : 'No text detected');
        } else {
          window.toast && toast('Open OCR tool from Pixel Page home to extract text');
        }
      };
      ov.querySelector('#ip-pdf').onclick = async () => {
        if (typeof window.saveBlob === 'function' && typeof window.PDFLib !== 'undefined') {
          const b = await bakeRotation();
          const doc = await window.PDFLib.PDFDocument.create();
          const im = b.mime === 'image/png' ? await doc.embedPng(b.bytes) : await doc.embedJpg(b.bytes);
          const pg = doc.addPage([im.width, im.height]);
          pg.drawImage(im, { x: 0, y: 0, width: im.width, height: im.height });
          await window.saveBlob('capture.pdf', new Blob([await doc.save()], { type: 'application/pdf' }));
          window.toast && toast('Saved PDF');
        }
      };
      ov.querySelector('#ip-export').onclick = async () => {
        const res = await bakeRotation();
        URL.revokeObjectURL(url);
        ov.remove();
        insertImageBytes(res.bytes, res.mime, null, res.w, res.h);
      };
      document.body.appendChild(ov);
    };

    const openPptCameraCapture = async () => {
      let stream = null;
      const ov = document.createElement('div');
      ov.className = 'op-cam-ov';
      ov.id = 'op-cam-ov';
      ov.innerHTML = `
        <div class="op-cam-bar">
          <button class="oe-ib" id="cam-close" aria-label="Back">${SH().svgIcon('back')}</button>
          <b style="font-size:15px">Camera</b>
          <button class="oe-dlg-btn" id="cam-pick">Gallery</button>
        </div>
        <div class="op-cam-stage">
          <video id="cam-vid" autoplay playsinline muted style="width:100%;height:100%;object-fit:cover"></video>
          <div id="cam-fallback" style="display:none;position:absolute;inset:0;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center">
            <p style="color:#cbd5e1;font-size:14px">Camera stream unavailable in this view. Capture or choose a photo below.</p>
            <button class="oe-dlg-btn pri" id="cam-native">Open Camera / Photo</button>
          </div>
        </div>
        <div class="op-cam-foot">
          <span style="width:42px"></span>
          <button class="op-shutter" id="cam-snap" aria-label="Capture photo"></button>
          <span style="width:42px"></span>
        </div>`;
      const stopStream = () => { if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; } };
      const pickNative = () => {
        const inp = document.createElement('input');
        inp.type = 'file'; inp.accept = 'image/*'; inp.capture = 'environment';
        inp.onchange = async () => {
          const f = inp.files && inp.files[0];
          if (!f) return;
          const bytes = new Uint8Array(await f.arrayBuffer());
          stopStream(); ov.remove();
          openImageProcessingModal(bytes, f.type || 'image/jpeg');
        };
        inp.click();
      };
      ov.querySelector('#cam-close').onclick = () => { stopStream(); ov.remove(); };
      ov.querySelector('#cam-pick').onclick = pickNative;
      ov.querySelector('#cam-native').onclick = pickNative;
      ov.querySelector('#cam-snap').onclick = async () => {
        const v = ov.querySelector('#cam-vid');
        if (stream && v.videoWidth > 0) {
          const c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d').drawImage(v, 0, 0);
          c.toBlob(async (bl) => {
            if (!bl) return;
            const bytes = new Uint8Array(await bl.arrayBuffer());
            stopStream(); ov.remove();
            openImageProcessingModal(bytes, 'image/jpeg');
          }, 'image/jpeg', 0.92);
        } else {
          pickNative();
        }
      };
      document.body.appendChild(ov);
      try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          ov.querySelector('#cam-vid').srcObject = stream;
        } else {
          ov.querySelector('#cam-fallback').style.display = 'flex';
        }
      } catch (_) {
        ov.querySelector('#cam-fallback').style.display = 'flex';
      }
    };

    const STOCK_GALLERY = [
      { cat: 'Pictures', tag: 'Abstract', title: 'Solar Horizon', c1: '#f59e0b', c2: '#0f766e', motif: 'wave' },
      { cat: 'Pictures', tag: 'Tech', title: 'Connected Nodes', c1: '#1e3a8a', c2: '#06b6d4', motif: 'nodes' },
      { cat: 'Backgrounds', tag: 'Minimal', title: 'Midnight Slate', c1: '#0f172a', c2: '#1e293b', motif: 'circle' },
      { cat: 'Backgrounds', tag: 'Business', title: 'Warm Amber Mesh', c1: '#ea580c', c2: '#7c2d12', motif: 'wave' },
      { cat: 'Cutouts', tag: 'Business', title: 'Badge Accent', c1: '#dc2626', c2: '#fb923c', motif: 'circle' },
      { cat: 'People', tag: 'Business', title: 'Team Network', c1: '#312e81', c2: '#6366f1', motif: 'nodes' },
      { cat: 'Illustrations', tag: 'Tech', title: 'Geometric Wave', c1: '#059669', c2: '#0284c7', motif: 'wave' },
      { cat: 'Illustrations', tag: 'Minimal', title: 'Orbit Graphic', c1: '#7c3aed', c2: '#ec4899', motif: 'circle' }
    ];

    const openImageDockPanel = () => {
      if (dockPanel) { closeImageDock(); return; }
      let curCat = 'Pictures';
      let curFilter = 'All';
      const panel = document.createElement('div');
      panel.className = 'op-img-dock';
      panel.id = 'op-img-dock';
      dockPanel = panel;
      const paintDock = () => {
        const items = STOCK_GALLERY.filter((x) => (curCat === 'All' || x.cat === curCat || !STOCK_GALLERY.some((y) => y.cat === curCat)) && (curFilter === 'All' || x.tag === curFilter));
        panel.innerHTML = `
          <div class="op-img-topacts">
            <button class="op-img-actbtn" id="dock-cam">${SH().svgIcon('camera')}<span>Take a photo</span></button>
            <button class="op-img-actbtn" id="dock-gal">${SH().svgIcon('image')}<span>Photos</span></button>
            <button class="oe-ib" id="dock-hide" aria-label="Hide panel">${SH().svgIcon('chevD')}</button>
          </div>
          <div class="op-img-tabs">
            ${['Pictures', 'Backgrounds', 'Cutouts', 'People', 'Illustrations'].map((c) => `<button class="op-img-tab ${c === curCat ? 'on' : ''}" data-ic="${c}">${c}</button>`).join('')}
            <select id="dock-flt" style="margin-left:auto;background:#262831;color:#cbd5e1;border:0;border-radius:6px;padding:2px 6px;font-size:11.5px;font-weight:700">
              ${['All', 'Abstract', 'Tech', 'Business', 'Minimal'].map((f) => `<option value="${f}" ${f === curFilter ? 'selected' : ''}>Filter: ${f}</option>`).join('')}
            </select>
          </div>
          <div class="op-img-grid" id="dock-grid">
            ${items.map((it, idx) => `<button class="op-img-card" data-gi="${STOCK_GALLERY.indexOf(it)}" style="background:linear-gradient(135deg,${it.c1},${it.c2})"><span>${esc(it.title)}</span></button>`).join('')}
          </div>`;
        panel.querySelector('#dock-cam').onclick = () => openPptCameraCapture();
        panel.querySelector('#dock-gal').onclick = () => pickImage();
        panel.querySelector('#dock-hide').onclick = closeImageDock;
        panel.querySelector('#dock-flt').onchange = (ev) => { curFilter = ev.target.value; paintDock(); };
      };
      panel.addEventListener('click', async (ev) => {
        const ic = ev.target.closest('[data-ic]')?.dataset.ic;
        if (ic) { curCat = ic; paintDock(); return; }
        const gi = ev.target.closest('[data-gi]')?.dataset.gi;
        if (gi != null) {
          const item = STOCK_GALLERY[+gi];
          if (!item) return;
          const bytes = await generateStockGraphicPng(item.title, item.c1, item.c2, item.motif);
          if (bytes) insertImageBytes(bytes, 'image/png', null, 480, 300);
        }
      });
      paintDock();
      dockHost.appendChild(panel);
      recomputeFitScale();
    };

    const openToolsSheet = (initialTab = 'Start') => {
      let curTab = initialTab;
      const TABS = ['Start', 'Insert', 'Design', 'Transitions', 'Animations', 'Review', 'View'];
      const buildBody = () => {
        const s = slideNow(), o = selObj();
        if (curTab === 'Start') {
          return `<div class="oe-card">
            <button class="oe-row" data-pt="sorter"><span class="oe-rlbl">Slide Sorter (Reorder &amp; Organize)</span><span class="oe-rval">${deck.slides.length} ›</span></button>
            <button class="oe-row" data-pt="newlay"><span class="oe-rlbl">New Slide (Choose Layout)</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-pt="applylay"><span class="oe-rlbl">Slide Layout (${esc(deck.masterName || 'Master 1')})</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-pt="dup"><span class="oe-rlbl">Duplicate Current Slide</span></button>
            <button class="oe-row" data-pt="del"><span class="oe-rlbl" style="color:#f87171">Delete Current Slide</span></button>
            <button class="oe-row" data-pt="moveR"><span class="oe-rlbl">Move Slide Right</span></button>
            <button class="oe-row" data-pt="hide"><span class="oe-rlbl">${s.hidden ? 'Unhide' : 'Hide'} Slide</span></button>
            ${o ? `<button class="oe-row" data-pt="delobj"><span class="oe-rlbl" style="color:#f87171">Delete Selected Object</span></button>` : ''}
          </div>`;
        }
        if (curTab === 'Insert') {
          return `
            <div class="oe-sec">Content</div>
            <div class="oe-qrow">
              <button class="oe-qbtn" data-pt="tb">${SH().svgIcon('textbox')}<span>Text Box</span></button>
              <button class="oe-qbtn" data-pt="img">${SH().svgIcon('image')}<span>Image</span></button>
              <button class="oe-qbtn" data-pt="cam">${SH().svgIcon('camera')}<span>Camera</span></button>
              <button class="oe-qbtn" data-pt="tbl">${SH().svgIcon('table')}<span>Table</span></button>
            </div>
            <div class="oe-sec">Shapes &amp; Graphics</div>
            <div class="op-pic-grid c4">
              <button class="op-pic-btn" data-pt="shp-rect">Rectangle</button>
              <button class="op-pic-btn" data-pt="shp-roundRect">Rounded</button>
              <button class="op-pic-btn" data-pt="shp-ellipse">Circle</button>
              <button class="op-pic-btn" data-pt="shp-triangle">Triangle</button>
              <button class="op-pic-btn" data-pt="shp-line">Line</button>
              <button class="op-pic-btn" data-pt="shp-rtArrow">Arrow</button>
              <button class="op-pic-btn" data-pt="shp-star5">Star</button>
              <button class="op-pic-btn" data-pt="shp-diamond">Diamond</button>
              <button class="op-pic-btn" data-pt="shp-wedgeRoundRectCallout">Callout</button>
              <button class="op-pic-btn" data-pt="chart">Chart</button>
            </div>`;
        }
        if (curTab === 'Design') {
          return `<div class="oe-card">
            <button class="oe-row" data-pt="applylay"><span class="oe-rlbl">Change Slide Layout</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-pt="bg"><span class="oe-rlbl">Slide Background Color</span><span class="oe-rval">${esc(s.bgColor)} ›</span></button>
            <button class="oe-row" data-pt="sz169"><span class="oe-rlbl">Widescreen 16:9</span></button>
            <button class="oe-row" data-pt="sz43"><span class="oe-rlbl">Standard 4:3</span></button>
          </div>`;
        }
        if (curTab === 'Transitions') {
          return `<div class="oe-card">${['none', 'fade', 'push', 'wipe', 'zoom'].map((t) =>
            `<button class="oe-row" data-pt="tr-${t}"><span class="oe-rlbl">${t.toUpperCase()}</span><span class="oe-rval">${s.transition === t ? '✓' : ''}</span></button>`).join('')}</div>`;
        }
        if (curTab === 'Animations') {
          return `<div class="oe-card">${['none', 'appear', 'fadeIn', 'flyIn', 'zoomIn'].map((a) =>
            `<button class="oe-row" data-pt="an-${a}"><span class="oe-rlbl">${a}</span><span class="oe-rval">${o?.animation === a ? '✓' : ''}</span></button>`).join('')}</div>`;
        }
        if (curTab === 'Review') {
          return `<div class="oe-card">
            <button class="oe-row" data-pt="tognotes"><span class="oe-rlbl">${notesOpen ? 'Hide' : 'Add / Edit'} Slide Comment &amp; Notes</span><span class="oe-rval">›</span></button>
            <button class="oe-row" data-pt="find"><span class="oe-rlbl">Find &amp; Replace Across Deck</span><span class="oe-rval">›</span></button>
          </div>`;
        }
        return `<div class="oe-card">
          <button class="oe-row" data-pt="play"><span class="oe-rlbl">Play Slideshow from Here</span></button>
          <div class="oe-row"><span class="oe-rlbl">Show Speaker Notes</span><button class="oe-sw ${notesOpen ? 'on' : ''}" data-pt="tognotes"></button></div>
        </div>`;
      };
      const draw = (bd) => {
        bd.querySelector('.oe-sh-body').innerHTML = `<div class="oe-tabs">${TABS.map((t) => `<button class="oe-tab ${t === curTab ? 'on' : ''}" data-ptt="${t}">${t}</button>`).join('')}</div><div style="padding:10px 4px">${buildBody()}</div>`;
      };
      shell.openSheet({
        title: 'Tools', tall: true, bodyHtml: '',
        onMount: (bd) => {
          draw(bd);
          bd.addEventListener('click', async (e) => {
            const tab = e.target.closest('[data-ptt]')?.dataset.ptt;
            if (tab) { curTab = tab; draw(bd); return; }
            const pt = e.target.closest('[data-pt]')?.dataset.pt;
            if (!pt) return;
            const s = slideNow(), o = selObj();
            if (pt === 'play') { shell.closeSheet(); startPlayMode(); return; }
            if (pt === 'sorter') { shell.closeSheet(); openSlideSorter(); return; }
            if (pt === 'newlay') { shell.closeSheet(); openNewSlideSheet(curSlide); return; }
            if (pt === 'applylay') { shell.closeSheet(); openLayoutPage(curSlide); return; }
            if (pt === 'find') { shell.closeSheet(); openPptFind(); return; }
            if (pt === 'bg') { shell.openColorPicker({ title: 'Slide Background', currentColor: s.bgColor, onSelect: (c) => { pushHist(); s.bgColor = c; renderCanvas(); } }); return; }
            if (pt === 'dup') { duplicateSlideAt(curSlide); shell.closeSheet(); return; }
            if (pt === 'del') { shell.closeSheet(); deleteSlideAt(curSlide); return; }
            if (pt === 'tb') { shell.closeSheet(); insertTextBoxSmart(); return; }
            if (pt === 'img') { shell.closeSheet(); openImageDockPanel(); return; }
            if (pt === 'cam') { shell.closeSheet(); openPptCameraCapture(); return; }
            if (pt.startsWith('shp-')) { shell.closeSheet(); insertShapeSmart(pt.slice(4)); return; }
            if (pt === 'chart') {
              shell.closeSheet();
              const bytes = await generateStockGraphicPng('Sample Chart', '#1e3a8a', '#2563eb', 'nodes');
              if (bytes) insertImageBytes(bytes, 'image/png', null, 420, 260);
              return;
            }
            pushHist();
            if (pt === 'moveR' && curSlide < deck.slides.length - 1) { const [mv] = deck.slides.splice(curSlide, 1); deck.slides.splice(curSlide + 1, 0, mv); curSlide++; }
            else if (pt === 'hide') s.hidden = !s.hidden;
            else if (pt === 'delobj' && o) { s.objects = s.objects.filter((x) => x.id !== o.id); selectedObjId = null; }
            else if (pt === 'tbl') {
              const pos = findEmptySpot(s, 320, 140);
              const no = { id: 'tb_' + Date.now(), kind: 'table', x: pos.x, y: pos.y, w: 320, h: 140, angle: 0, fill: '', stroke: '#cbd5e1', rows: [['Column A', 'Column B', 'Column C'], ['Item 1', '100', '200'], ['Item 2', '150', '250']], text: 'Column A | Column B | Column C', fontSize: 12, color: '#111827' };
              s.objects.push(no); selectedObjId = no.id; shell.closeSheet();
            } else if (pt === 'sz169') { deck.slideW = 960; deck.slideH = 540; }
            else if (pt === 'sz43') { deck.slideW = 720; deck.slideH = 540; }
            else if (pt.startsWith('tr-')) s.transition = pt.slice(3);
            else if (pt.startsWith('an-') && o) o.animation = pt.slice(3);
            else if (pt === 'tognotes') notesOpen = !notesOpen;
            renderCanvas();
            if (bd.isConnected) draw(bd);
          });
        }
      });
    };

    const openPptPictureSheet = (o) => {
      if (!o) return;
      const drawBody = () => {
        const opPct = Math.round(((o.opacity != null ? o.opacity : 1)) * 100);
        const lockA = o.lockAspect !== false;
        const mCount = multiSelIds.size;
        return `
          <div class="op-pic-sec">
            <div class="op-pic-lbl">Rotate &amp; Flip</div>
            <div class="op-pic-grid c4" style="margin-bottom:6px">
              <button class="op-pic-btn" data-pa="rotL">↺ -90°</button>
              <button class="op-pic-btn" data-pa="rotR">↻ +90°</button>
              <button class="op-pic-btn ${o.flipH ? 'on' : ''}" data-pa="flipH">Flip H</button>
              <button class="op-pic-btn ${o.flipV ? 'on' : ''}" data-pa="flipV">Flip V</button>
            </div>
            <div class="op-pic-field">Angle (°)
              <input type="number" class="op-pic-num" data-pf="angle" value="${Math.round(o.angle || 0)}" min="-360" max="360">
            </div>
          </div>
          <div class="op-pic-sec">
            <div class="op-pic-lbl">Align to Slide</div>
            <div class="op-pic-grid" style="margin-bottom:6px">
              <button class="op-pic-btn" data-pa="al-l">Left</button>
              <button class="op-pic-btn" data-pa="al-c">Center</button>
              <button class="op-pic-btn" data-pa="al-r">Right</button>
              <button class="op-pic-btn" data-pa="al-t">Top</button>
              <button class="op-pic-btn" data-pa="al-m">Middle</button>
              <button class="op-pic-btn" data-pa="al-b">Bottom</button>
            </div>
            <div class="op-pic-grid">
              <button class="op-pic-btn ${multiSelectMode ? 'on' : ''}" data-pa="msel">Multi (${mCount})</button>
              <button class="op-pic-btn" data-pa="distH" ${mCount < 3 ? 'disabled style="opacity:.4"' : ''}>Distribute H</button>
              <button class="op-pic-btn" data-pa="distV" ${mCount < 3 ? 'disabled style="opacity:.4"' : ''}>Distribute V</button>
            </div>
          </div>
          <div class="op-pic-sec">
            <div class="op-pic-lbl">Size &amp; Position (pt)</div>
            <div class="op-pic-grid c4" style="margin-bottom:6px">
              <label class="op-pic-field">W<input type="number" class="op-pic-num" data-pf="w" value="${Math.round(o.w)}"></label>
              <label class="op-pic-field">H<input type="number" class="op-pic-num" data-pf="h" value="${Math.round(o.h)}"></label>
              <label class="op-pic-field">X<input type="number" class="op-pic-num" data-pf="x" value="${Math.round(o.x)}"></label>
              <label class="op-pic-field">Y<input type="number" class="op-pic-num" data-pf="y" value="${Math.round(o.y)}"></label>
            </div>
            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:#e5e7eb;font-weight:600">
              <input type="checkbox" data-pf="lock" ${lockA ? 'checked' : ''} style="accent-color:#ea580c"> Lock aspect ratio
            </label>
          </div>
          <div class="op-pic-sec">
            <div class="op-pic-lbl">Arrange Order</div>
            <div class="op-pic-grid c4">
              <button class="op-pic-btn" data-pa="ord-front">To Front</button>
              <button class="op-pic-btn" data-pa="ord-fwd">Forward</button>
              <button class="op-pic-btn" data-pa="ord-back">Backward</button>
              <button class="op-pic-btn" data-pa="ord-bot">To Back</button>
            </div>
          </div>
          <div class="op-pic-sec">
            <div class="op-pic-lbl">Opacity: <span id="op-pic-oplbl">${opPct}%</span></div>
            <input type="range" min="10" max="100" value="${opPct}" data-pf="opacity" style="width:100%;accent-color:#ea580c">
          </div>
          <div class="op-pic-grid c2">
            <button class="op-pic-btn ${cropModeObjId === o.id ? 'on' : ''}" data-pa="crop">${cropModeObjId === o.id ? 'Done Crop' : 'Crop Edges'}</button>
            <button class="op-pic-btn" data-pa="uncrop">Reset Crop</button>
            <button class="op-pic-btn" data-pa="replace">Replace Image</button>
            <button class="op-pic-btn" data-pa="resetSz">Reset Size</button>
          </div>
          <div style="margin-top:8px">
            <button class="op-pic-btn dan" style="width:100%" data-pa="del">Delete Picture</button>
          </div>
        `;
      };
      shell.openSheet({
        title: 'Picture Format',
        tall: true,
        bodyHtml: drawBody(),
        onMount: (bd) => {
          const bBody = bd.querySelector('.oe-sh-body');
          const refresh = () => { if (bBody) bBody.innerHTML = drawBody(); };
          bBody.addEventListener('change', (ev) => {
            const pf = ev.target.dataset.pf;
            if (!pf) return;
            pushHist();
            if (pf === 'lock') { o.lockAspect = ev.target.checked; renderCanvas(); return; }
            const val = parseFloat(ev.target.value);
            if (!isFinite(val)) return;
            if (pf === 'angle') o.angle = Math.round(((val % 360) + 360) % 360);
            else if (pf === 'w') {
              const nw = Math.max(20, Math.min(deck.slideW, val));
              if (o.lockAspect !== false && o.w > 0) o.h = Math.max(16, +(o.h * (nw / o.w)).toFixed(1));
              o.w = nw;
            } else if (pf === 'h') {
              const nh = Math.max(16, Math.min(deck.slideH, val));
              if (o.lockAspect !== false && o.h > 0) o.w = Math.max(20, +(o.w * (nh / o.h)).toFixed(1));
              o.h = nh;
            } else if (pf === 'x') o.x = Math.max(0, Math.min(deck.slideW - o.w, val));
            else if (pf === 'y') o.y = Math.max(0, Math.min(deck.slideH - o.h, val));
            else if (pf === 'opacity') o.opacity = Math.max(0.1, Math.min(1, val / 100));
            renderCanvas();
            refresh();
          });
          bBody.addEventListener('input', (ev) => {
            if (ev.target.dataset.pf === 'opacity') {
              const lbl = bBody.querySelector('#op-pic-oplbl');
              if (lbl) lbl.textContent = ev.target.value + '%';
              o.opacity = Math.max(0.1, Math.min(1, +ev.target.value / 100));
              const el = cv.querySelector(`[data-oid="${o.id}"]`);
              if (el) el.style.opacity = o.opacity;
            }
          });
          bBody.addEventListener('click', (ev) => {
            const pa = ev.target.closest('[data-pa]')?.dataset.pa;
            if (!pa) return;
            const s = slideNow();
            if (pa === 'msel') {
              multiSelectMode = !multiSelectMode;
              if (multiSelectMode && selectedObjId) multiSelIds.add(selectedObjId);
              else multiSelIds.clear();
              renderCanvas(); refresh(); return;
            }
            if (pa === 'replace') { shell.closeSheet(); pickImage(o); return; }
            if (pa === 'crop') { cropModeObjId = (cropModeObjId === o.id ? null : o.id); shell.closeSheet(); renderCanvas(); return; }
            pushHist();
            if (pa === 'rotL') o.angle = ((o.angle || 0) - 90 + 360) % 360;
            else if (pa === 'rotR') o.angle = ((o.angle || 0) + 90) % 360;
            else if (pa === 'flipH') o.flipH = !o.flipH;
            else if (pa === 'flipV') o.flipV = !o.flipV;
            else if (pa === 'al-l') o.x = 0;
            else if (pa === 'al-c') o.x = Math.round((deck.slideW - o.w) * 0.5);
            else if (pa === 'al-r') o.x = Math.round(deck.slideW - o.w);
            else if (pa === 'al-t') o.y = 0;
            else if (pa === 'al-m') o.y = Math.round((deck.slideH - o.h) * 0.5);
            else if (pa === 'al-b') o.y = Math.round(deck.slideH - o.h);
            else if ((pa === 'distH' || pa === 'distV') && multiSelIds.size >= 3) {
              const items = s.objects.filter((q) => multiSelIds.has(q.id));
              if (pa === 'distH') {
                items.sort((a, b) => a.x - b.x);
                const minX = items[0].x, maxR = items[items.length - 1].x + items[items.length - 1].w;
                const sumW = items.reduce((acc, q) => acc + q.w, 0);
                const gap = (maxR - minX - sumW) / (items.length - 1);
                let curX = minX;
                items.forEach((q) => { q.x = Math.round(curX); curX += q.w + gap; });
              } else {
                items.sort((a, b) => a.y - b.y);
                const minY = items[0].y, maxB = items[items.length - 1].y + items[items.length - 1].h;
                const sumH = items.reduce((acc, q) => acc + q.h, 0);
                const gap = (maxB - minY - sumH) / (items.length - 1);
                let curY = minY;
                items.forEach((q) => { q.y = Math.round(curY); curY += q.h + gap; });
              }
            } else if (pa.startsWith('ord-')) {
              const idx = s.objects.indexOf(o);
              if (idx >= 0) {
                s.objects.splice(idx, 1);
                if (pa === 'ord-front') s.objects.push(o);
                else if (pa === 'ord-bot') s.objects.unshift(o);
                else if (pa === 'ord-fwd') s.objects.splice(Math.min(s.objects.length, idx + 1), 0, o);
                else s.objects.splice(Math.max(0, idx - 1), 0, o);
              }
            } else if (pa === 'uncrop') o.crop = { l: 0, t: 0, r: 0, b: 0 };
            else if (pa === 'resetSz') {
              o.angle = 0; o.flipH = false; o.flipV = false; o.opacity = 1;
              o.crop = { l: 0, t: 0, r: 0, b: 0 };
              if (o.natW && o.natH) {
                const maxW = deck.slideW * 0.75, maxH = deck.slideH * 0.75;
                const sc = Math.min(1, maxW / o.natW, maxH / o.natH);
                o.w = Math.round(o.natW * sc); o.h = Math.round(o.natH * sc);
              } else if (o.origW && o.origH) {
                o.w = o.origW; o.h = o.origH;
              }
            } else if (pa === 'del') {
              s.objects = s.objects.filter((x) => x.id !== o.id);
              selectedObjId = null; cropModeObjId = null;
              shell.closeSheet(); renderCanvas(); return;
            }
            renderCanvas();
            refresh();
          });
        }
      });
    };

    const doSaveBytes = async () => serializePptxDeck(deck);
    let activeSave = null;
    const doSave = (asCopy) => {
      const p = (async () => {
        const outBytes = await doSaveBytes();
        viewerState.raw = outBytes;
        renamed = false;
        initialSig = sigSlides();
        dirty = false;
        if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.clearSession(recId);
        if (window.OFFICE_CFB && window.OFFICE_CFB.extractPptxDeckInfo) {
          viewerState.deckInfo = await window.OFFICE_CFB.extractPptxDeckInfo(outBytes).catch(() => viewerState.deckInfo);
          if (viewerState.deckInfo) {
            viewerState.notes = viewerState.deckInfo.notes || viewerState.notes;
            viewerState.slideTexts = viewerState.deckInfo.slideTexts || viewerState.slideTexts;
          }
        }
        if (typeof window.pptxPages === 'function') viewerState.pages = await window.pptxPages(outBytes).catch(() => viewerState.pages);
        const outName = asCopy ? viewerState.name.replace(/\.pptx?$/i, '') + '-copy.pptx' : viewerState.name;
        if (window.HIST_MGR) await window.HIST_MGR.record({ name: outName, tool: 'PowerPoint Editor', bytes: outBytes, mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }).catch(() => { });
        if (window.saveBlob) await window.saveBlob(outName, new Blob([outBytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }));
        return outBytes;
      })();
      activeSave = p;
      p.finally(() => { if (activeSave === p) activeSave = null; });
      return p;
    };

    // Swipe on empty wrap area switches slides (F9) when zoomed out near fit
    let swX = null, swY = null;
    wrap.addEventListener('pointerdown', (e) => {
      if (e.target === wrap || e.target === sizer) { swX = e.clientX; swY = e.clientY; }
      else swX = null;
    }, { passive: true });
    wrap.addEventListener('pointerup', (e) => {
      if (swX == null || (pz && pz.getScale() > 1.15)) { swX = null; return; }
      const dx = e.clientX - swX, dy = e.clientY - swY;
      swX = null;
      if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0 && curSlide < deck.slides.length - 1) { curSlide++; selectedObjId = null; editingObjId = null; objMenuVisible = false; closeThumbPopup(); renderCanvas(); }
        else if (dx > 0 && curSlide > 0) { curSlide--; selectedObjId = null; editingObjId = null; objMenuVisible = false; closeThumbPopup(); renderCanvas(); }
      }
    }, { passive: true });

    const deselectAll = () => {
      const hadActive = !!(selectedObjId || editingObjId || cropModeObjId || objMenuVisible || thumbMenuIdx >= 0);
      closeThumbPopup();
      if (!hadActive) {
        if (insertBarOpen) { insertBarOpen = false; syncPill(); }
        return;
      }
      selectedObjId = null;
      editingObjId = null;
      cropModeObjId = null;
      objMenuVisible = false;
      insertBarOpen = false;
      hideObjMenu();
      shell.setKeyboardBar(false);
      cv.querySelectorAll('.op-obj.sel,.op-obj.msel,.op-obj.editing').forEach((n) => n.classList.remove('sel', 'msel', 'editing'));
      cv.querySelectorAll('.wp-hdl,.wp-hdl-rot,.wp-hdl-stem,.op-crop-hd').forEach((n) => n.remove());
      syncPill();
    };

    wrap.addEventListener('click', (e) => {
      if (!e.target.closest('.op-obj:not(.bg-obj),[data-hdl],[data-crop],.op-obj-menu')) {
        deselectAll();
      }
    });

    ntInp.addEventListener('focus', () => requestAnimationFrame(ensureEditingBoxVisible));
    ntInp.addEventListener('input', () => {
      slideNow().notes = ntInp.value;
      dirty = true;
      shell.setSaveState(true, 'Save');
      if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.markDirty(recId);
    });

    // Filmstrip: tap to jump, long-press (~420ms) for 2-row context popup, horizontal drag to reorder
    let lpHandled = false;
    strip.addEventListener('pointerdown', (e) => {
      const thEl = e.target.closest('.op-thumb');
      if (!thEl) return;
      lpHandled = false;
      const fromIdx = +thEl.dataset.sl;
      const sx = e.clientX, sy = e.clientY;
      let dragging = false;
      let dropIdx = fromIdx;
      const lpTimer = setTimeout(() => {
        lpHandled = true;
        openThumbPopup(fromIdx);
      }, 420);

      const clearInd = () => strip.querySelectorAll('.op-thumb').forEach((c) => c.classList.remove('drop-before', 'drop-after'));

      const onMv = (ev) => {
        const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
        if (!dragging && dist > 12) {
          clearTimeout(lpTimer);
          if (lpHandled) return;
          dragging = true;
          thEl.classList.add('dragging');
          closeThumbPopup();
        }
        if (!dragging) return;
        const thumbs = [...strip.querySelectorAll('.op-thumb')];
        clearInd();
        const tgt = thumbs.reduce((best, c) => {
          const r = c.getBoundingClientRect();
          const d = Math.abs(ev.clientX - (r.left + r.width * 0.5));
          return !best || d < best.d ? { el: c, d } : best;
        }, null)?.el;
        if (tgt) {
          const ti = +tgt.dataset.sl;
          dropIdx = ti;
          if (ti !== fromIdx) tgt.classList.add(ti < fromIdx ? 'drop-before' : 'drop-after');
        }
      };

      const onUp = () => {
        clearTimeout(lpTimer);
        window.removeEventListener('pointermove', onMv);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        thEl.classList.remove('dragging');
        clearInd();
        if (dragging && dropIdx !== fromIdx) {
          lpHandled = true;
          pushHist();
          const [mv] = deck.slides.splice(fromIdx, 1);
          deck.slides.splice(dropIdx, 0, mv);
          if (curSlide === fromIdx) curSlide = dropIdx;
          else if (fromIdx < curSlide && dropIdx >= curSlide) curSlide--;
          else if (fromIdx > curSlide && dropIdx <= curSlide) curSlide++;
          renderCanvas();
        }
      };
      window.addEventListener('pointermove', onMv);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    }, { passive: true });

    strip.addEventListener('contextmenu', (e) => {
      const thEl = e.target.closest('.op-thumb');
      if (thEl) { e.preventDefault(); lpHandled = true; openThumbPopup(+thEl.dataset.sl); }
    });

    strip.addEventListener('click', (e) => {
      if (e.target.closest('#op-addsl')) { closeThumbPopup(); addNewSlide('titleContent', curSlide); return; }
      if (lpHandled) { lpHandled = false; return; }
      const sl = e.target.closest('[data-sl]');
      if (sl) {
        closeThumbPopup();
        curSlide = +sl.dataset.sl;
        selectedObjId = null; editingObjId = null; objMenuVisible = false;
        shell.setKeyboardBar(false);
        renderCanvas();
      }
    });

    const cleanup = () => {
      closeImageDock();
      closeThumbPopup();
      hideObjMenu();
      shell.root.querySelectorAll('#op-layout-ov,#op-cam-ov,#op-iproc-ov').forEach((n) => n.remove());
      if (sorterOv) { sorterOv.remove(); sorterOv = null; }
      if (rzObs) rzObs.disconnect();
      if (pz) pz.destroy();
    };

    shell.root.addEventListener('click', async (e) => {
      const oe = e.target.closest('[data-oe]')?.dataset.oe;
      if (oe) {
        const exitPptToViewer = async () => {
          if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.stopSession(recId, !dirty);
          cleanup();
          shell.destroy();
          if (opts && opts.onExit) await opts.onExit();
        };
        if (oe === 'back') {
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
          await exitPptToViewer();
          return;
        }
        if (oe === 'undo' && hist.canUndo()) { hist.redo.push(snapSlides()); deck.slides = hist.undo.pop(); curSlide = Math.min(curSlide, deck.slides.length - 1); selectedObjId = null; editingObjId = null; objMenuVisible = false; syncDirtyState(); renderCanvas(); return; }
        if (oe === 'redo' && hist.canRedo()) { hist.undo.push(snapSlides()); deck.slides = hist.redo.pop(); curSlide = Math.min(curSlide, deck.slides.length - 1); selectedObjId = null; editingObjId = null; objMenuVisible = false; syncDirtyState(); renderCanvas(); return; }
        if (oe === 'fit') { openSlideSorter(); return; }
        if (oe === 'share') { const b = await doSaveBytes(); window.shareBlob && window.shareBlob(viewerState.name, new Blob([b], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })); return; }
        if (oe === 'save') {
          if (syncDirtyState()) { await doSave(false); window.toast && toast('Saved'); }
          await exitPptToViewer();
          return;
        }
        if (oe === 'menu') {
          shell.openFileMenu({
            onSaveAs: () => doSave(true),
            onFind: openPptFind,
            onShare: async () => { const b = await doSaveBytes(); window.shareBlob && window.shareBlob(viewerState.name, new Blob([b])); },
            onPrint: () => window.print && window.print(),
            onRename: () => { const n = prompt('File name:', viewerState.name); if (n && n.trim()) { viewerState.name = n.trim().endsWith('.pptx') ? n.trim() : n.trim() + '.pptx'; shell.setTitle(viewerState.name); renamed = true; syncDirtyState(); } },
            onExportPdf: async () => {
              const b = await doSaveBytes();
              if (typeof window.pptxPages === 'function' && typeof window.pagesToPdf === 'function') {
                const doc = await window.pagesToPdf(await window.pptxPages(b), { K: 2.2 });
                await window.saveBlob(viewerState.name.replace(/\.pptx?$/i, '.pdf'), new Blob([await doc.save()], { type: 'application/pdf' }));
              }
            },
            onExportImage: async () => {
              const b = await doSaveBytes();
              if (typeof window.pptxPages === 'function' && typeof window.pageCanvas === 'function' && window.saveBlob) {
                const pgs = await window.pptxPages(b);
                if (pgs && pgs[curSlide]) {
                  const cvImg = await window.pageCanvas(pgs[curSlide], 2, '#ffffff');
                  cvImg.toBlob((bl) => { if (bl) window.saveBlob(viewerState.name.replace(/\.pptx?$/i, `_slide${curSlide + 1}.png`), bl); }, 'image/png');
                }
              }
            },
            onDocInfo: () => shell.showConfirmDialog({
              title: 'Document Information',
              message: `File: ${viewerState.name}\nSlides: ${deck.slides.length}`,
              buttons: [{ id: 'ok', label: 'Close', cls: 'pri' }],
              accent: shell.accent
            })
          });
        }
      }

      const p = e.target.closest('[data-p]')?.dataset.p;
      if (p) {
        const o = selObj();
        if (p === 'aislides' || p === 'beautify') {
          shell.showConfirmDialog({
            title: p === 'aislides' ? 'AI Slides' : 'One-click Beautify',
            message: 'Smart AI slide layout & theme assistant is coming soon to Pixel Page.',
            buttons: [{ id: 'ok', label: 'Got it', cls: 'pri' }],
            accent: shell.accent
          });
        } else if (p === 'newslide') addNewSlide('titleContent', curSlide);
        else if (p === 'textbox') insertTextBoxSmart();
        else if (p === 'image') { insertBarOpen = true; syncPill(); openImageDockPanel(); }
        else if (p === 'shape') openToolsSheet('Insert');
        else if (p === 'decfont' && o) {
          pushHist();
          o.fontSize = Math.max(8, (o.fontSize || 18) - 2);
          if (o.paragraphs) o.paragraphs.forEach((pr) => pr.runs.forEach((r) => { r.fontSize = Math.max(8, (r.fontSize || o.fontSize) - 2); }));
          renderCanvas();
        } else if (p === 'incfont' && o) {
          pushHist();
          o.fontSize = Math.min(96, (o.fontSize || 18) + 2);
          if (o.paragraphs) o.paragraphs.forEach((pr) => pr.runs.forEach((r) => { r.fontSize = Math.min(96, (r.fontSize || o.fontSize) + 2); }));
          renderCanvas();
        } else if (p === 'editimg' && o) openPptPictureSheet(o);
        else if (p === 'crop' && o && o.kind === 'image') { cropModeObjId = (cropModeObjId === o.id ? null : o.id); objMenuVisible = false; renderCanvas(); }
        else if (p === 'saveimg' && o && o.kind === 'image' && window.saveBlob) {
          const bytes = o._newBytes || (o.dataUrl ? new Uint8Array(await (await fetch(o.dataUrl)).arrayBuffer()) : null);
          if (bytes) { await window.saveBlob(`slide_${curSlide + 1}_image.${o.mime === 'image/png' ? 'png' : 'jpg'}`, new Blob([bytes], { type: o.mime || 'image/png' })); window.toast && toast('Image saved'); }
        } else if (p === 'fillline' && o) {
          shell.openColorPicker({ title: 'Shape Fill Color', currentColor: o.fill || '#ffedd5', onSelect: (c) => { pushHist(); o.fill = c; renderCanvas(); } });
        } else if ((p === 'edittext' || p === 'kbd') && o && o.kind === 'shape') {
          const tx = cv.querySelector(`[data-oid="${o.id}"] .op-obj-tx`);
          if (tx) enterInlineEdit(o, tx, null);
        } else if (p === 'arrange' && o) {
          openPptPictureSheet(o);
        } else if (p === 'format' && o) {
          if (o.kind === 'image') openPptPictureSheet(o);
          else shell.openColorPicker({ title: 'Shape Fill / Text Color', currentColor: o.fill || o.color, onSelect: (c) => { pushHist(); if (o.text) { o.color = c; (o.paragraphs || []).forEach((pr) => pr.runs.forEach((r) => r.color = c)); } else o.fill = c; renderCanvas(); } });
        } else if (p === 'layout') openLayoutPage(curSlide);
        else if (p === 'tools') openToolsSheet('Start');
        else if (p === 'kbd') startPlayMode();
      }
    });

    if (window.RECOVERY_MGR && recId) {
      window.RECOVERY_MGR.startSession(recId, { kind: 'pptx', name: viewerState.name }, () => snapSlides(), () => dirty);
      window.RECOVERY_MGR.getDraft(recId).then(async (dr) => {
        if (!dr || !shell.root.isConnected) return;
        const ans = await shell.showConfirmDialog({
          title: 'Restore unsaved draft?',
          message: `Found an autosaved PowerPoint draft from ${new Date(dr.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
          buttons: [{ id: 'discard', label: 'Discard' }, { id: 'restore', label: 'Restore', cls: 'pri' }],
          accent: shell.accent
        });
        if (ans === 'restore' && dr.payload) { deck.slides = dr.payload; curSlide = 0; dirty = true; renderCanvas(); }
        else window.RECOVERY_MGR.eraseDraft(recId);
      });
    }

    renderCanvas();
    requestAnimationFrame(() => recomputeFitScale());
    return {
      close: () => shell.root.querySelector('[data-oe="back"]')?.click(),
      getBytes: doSaveBytes,
      isDirty: () => dirty,
      startPlayMode
    };
  }

  window.OFFICE_PPT_EDITOR = { enter: enterPptEditor, parsePptxDeck, serializePptxDeck };
})();
