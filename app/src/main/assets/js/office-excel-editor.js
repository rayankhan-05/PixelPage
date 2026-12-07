/**
 * PixelPage WPS-Style Excel (.xlsx) Editor
 * Lossless JSZip OOXML reader/writer (preserves untouched charts, drawings, pivot tables, macros),
 * full formula engine (SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, IF, IFS, VLOOKUP, XLOOKUP, HLOOKUP,
 * INDEX, MATCH, SUMIF, SUMIFS, COUNTIF, COUNTIFS, CONCAT, TEXT, LEFT, RIGHT, MID, LEN, TRIM, UPPER,
 * LOWER, ROUND, TODAY, NOW), virtualized grid, frozen panes, merged cells, conditional formatting,
 * data validation dropdowns, 2-page cell context menu, Home/View/Insert/Data/Review Tools tabs.
 * Zero AI features by design.
 */
(function () {
  'use strict';

  const SH = () => window.OFFICE_EDITOR_SHELL;
  const esc = (s) => SH().esc(s);

  // Continuous empty-grid extent beyond used cells (like Mi Spreadsheet): easy to tune
  const XLS_EXTENT_CFG = {
    minRows: 1000,
    extraRows: 200,
    minCols: 52,
    extraCols: 26
  };

  function applySheetViewerExtent(sh) {
    if (!sh) return;
    let maxDR = -1, maxDC = -1;
    if (sh.cells) {
      for (const k of sh.cells.keys()) {
        const sep = k.indexOf(',');
        const r = +k.slice(0, sep), c = +k.slice(sep + 1);
        if (r > maxDR) maxDR = r;
        if (c > maxDC) maxDC = c;
      }
    }
    if (sh.merges) {
      for (const m of sh.merges) {
        if (m.r2 > maxDR) maxDR = m.r2;
        if (m.c2 > maxDC) maxDC = m.c2;
      }
    }
    sh.usedMaxR = Math.max(0, maxDR);
    sh.usedMaxC = Math.max(0, maxDC);
    const usedRows = maxDR >= 0 ? (maxDR + 1) : 0;
    const usedCols = maxDC >= 0 ? (maxDC + 1) : 0;
    sh.maxR = Math.max(usedRows + XLS_EXTENT_CFG.extraRows, XLS_EXTENT_CFG.minRows) - 1;
    sh.maxC = Math.max(usedCols + XLS_EXTENT_CFG.extraCols, XLS_EXTENT_CFG.minCols) - 1;
  }

  const colToName = (idx) => {
    let s = '', n = idx + 1;
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  };
  const nameToCol = (str) => {
    let n = 0;
    for (const ch of String(str).toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  };
  const parseRef = (ref) => {
    const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(String(ref || '').trim());
    if (!m) return null;
    return { r: parseInt(m[2], 10) - 1, c: nameToCol(m[1]) };
  };
  const refStr = (r, c) => colToName(c) + (r + 1);

  function xmlParse(s) {
    if (!s) return null;
    const d = new DOMParser().parseFromString(String(s).replace(/^\uFEFF/, ''), 'application/xml');
    return d && d.documentElement && d.documentElement.localName !== 'parsererror' ? d : null;
  }
  const ch = (el, n) => el ? [...el.children].filter((c) => c.localName === n) : [];
  const c1 = (el, n) => el ? ([...el.children].find((c) => c.localName === n) || null) : null;
  const deep = (el, n) => el ? [...el.getElementsByTagNameNS('*', n)] : [];
  const attr = (el, n) => el ? el.getAttribute(n) : null;

  function resolveZipFile(z, p) {
    const clean = String(p || '').replace(/^\/+/, '');
    if (z.file(clean)) return z.file(clean);
    const low = clean.toLowerCase();
    for (const k of Object.keys(z.files)) {
      if (!z.files[k].dir && k.toLowerCase() === low) return z.files[k];
    }
    return null;
  }

  function defaultStyle() {
    return {
      fontName: 'Calibri', fontSize: 11, bold: false, italic: false, underline: false, strike: false,
      color: '#111111', fill: '', hAlign: '', vAlign: 'center', wrap: false, indent: 0,
      numFmt: 'General', border: '' // 'all' | 'outside' | 'thick' | ''
    };
  }

  async function parseXlsxPackage(rawBytes) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const z = await JSZip.loadAsync(rawBytes);
    const rd = async (p) => { const f = resolveZipFile(z, p); return f ? f.async('string') : null; };

    const wbXml = await rd('xl/workbook.xml');
    const wbDoc = xmlParse(wbXml);
    const relsXml = await rd('xl/_rels/workbook.xml.rels');
    const relsDoc = xmlParse(relsXml);
    const ssXml = await rd('xl/sharedStrings.xml');
    const ssDoc = xmlParse(ssXml);
    const styXml = await rd('xl/styles.xml');
    const styDoc = xmlParse(styXml);

    const relMap = {};
    if (relsDoc) {
      for (const r of deep(relsDoc.documentElement, 'Relationship')) {
        let tgt = (r.getAttribute('Target') || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!tgt.startsWith('xl/')) tgt = 'xl/' + tgt.replace(/^\.\//, '');
        relMap[r.getAttribute('Id')] = tgt;
      }
    }

    const SS = ssDoc ? ch(ssDoc.documentElement, 'si').map((si) =>
      deep(si, 't').filter((t) => !(t.parentElement && t.parentElement.localName === 'rPh')).map((t) => t.textContent).join('')
    ) : [];

    // Parse basic styles palette
    const nfMap = {};
    if (styDoc) {
      for (const n of deep(styDoc.documentElement, 'numFmt')) {
        nfMap[n.getAttribute('numFmtId')] = n.getAttribute('formatCode') || 'General';
      }
    }
    const BI_FMT = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'yyyy-mm-dd', 20: 'h:mm', 49: '@' };
    const parseColor = (el) => {
      if (!el) return '';
      const rgb = el.getAttribute('rgb');
      if (rgb && rgb.length >= 6) return '#' + rgb.slice(-6).toLowerCase();
      return '';
    };
    const fonts = styDoc ? ch(c1(styDoc.documentElement, 'fonts'), 'font').map((f) => ({
      fontSize: +(attr(c1(f, 'sz'), 'val') || 11),
      fontName: attr(c1(f, 'name'), 'val') || 'Calibri',
      bold: !!c1(f, 'b') && attr(c1(f, 'b'), 'val') !== '0',
      italic: !!c1(f, 'i') && attr(c1(f, 'i'), 'val') !== '0',
      underline: !!c1(f, 'u') && attr(c1(f, 'u'), 'val') !== 'none',
      strike: !!c1(f, 'strike'),
      color: parseColor(c1(f, 'color')) || '#111111'
    })) : [defaultStyle()];

    const fills = styDoc ? ch(c1(styDoc.documentElement, 'fills'), 'fill').map((f) => {
      const pf = c1(f, 'patternFill');
      if (!pf || attr(pf, 'patternType') === 'none' || attr(pf, 'patternType') === 'gray125') return '';
      return parseColor(c1(pf, 'fgColor'));
    }) : [''];

    const bds = styDoc ? ch(c1(styDoc.documentElement, 'borders'), 'border').map((b) => {
      const hasAny = ['left', 'right', 'top', 'bottom'].some((s) => c1(b, s) && attr(c1(b, s), 'style'));
      return hasAny ? 'all' : '';
    }) : [''];

    const xfs = styDoc ? ch(c1(styDoc.documentElement, 'cellXfs'), 'xf').map((xf) => {
      const f = fonts[+(xf.getAttribute('fontId') || 0)] || fonts[0];
      const fill = fills[+(xf.getAttribute('fillId') || 0)] || '';
      const border = bds[+(xf.getAttribute('borderId') || 0)] || '';
      const nfId = xf.getAttribute('numFmtId') || '0';
      const al = c1(xf, 'alignment');
      return {
        ...defaultStyle(),
        ...f,
        fill,
        border,
        numFmt: nfMap[nfId] || BI_FMT[nfId] || 'General',
        hAlign: (al && al.getAttribute('horizontal')) || '',
        vAlign: (al && al.getAttribute('vertical')) || 'center',
        wrap: !!(al && al.getAttribute('wrapText') === '1'),
        indent: +(al && al.getAttribute('indent')) || 0
      };
    }) : [defaultStyle()];

    // Defined names
    const namedRanges = {};
    if (wbDoc) {
      for (const dn of deep(wbDoc.documentElement, 'definedName')) {
        const nm = dn.getAttribute('name');
        if (nm) namedRanges[nm.toUpperCase()] = dn.textContent.trim();
      }
    }

    const sheets = [];
    const sheetEls = wbDoc ? deep(wbDoc.documentElement, 'sheet') : [];
    for (let si = 0; si < sheetEls.length; si++) {
      const shEl = sheetEls[si];
      const name = shEl.getAttribute('name') || ('Sheet' + (si + 1));
      const hidden = shEl.getAttribute('state') === 'hidden';
      const tabColor = parseColor(c1(shEl, 'tabColor')) || '';
      const rid = shEl.getAttribute('r:id') || shEl.getAttribute('id');
      const path = relMap[rid] || `xl/worksheets/sheet${si + 1}.xml`;
      const xml = await rd(path);
      const doc = xmlParse(xml);

      const sheet = {
        name,
        path,
        hidden,
        tabColor,
        cells: new Map(), // 'r,c' -> { v, raw, f, type, style, comment, validation }
        colWidths: {},    // c -> px width
        rowHeights: {},   // r -> px height
        hiddenCols: new Set(),
        hiddenRows: new Set(),
        merges: [],       // { r1, c1, r2, c2 }
        freeze: { r: 0, c: 0 },
        showGrid: true,
        showHeaders: true,
        filterRange: null,
        colFilters: {},
        charts: [],
        images: [],
        protectedPw: '',
        condRules: [],
        maxR: 49,
        maxC: 15,
        origDoc: doc
      };

      if (doc) {
        const root = doc.documentElement;
        const sv = c1(c1(root, 'sheetViews'), 'sheetView');
        if (sv) {
          if (sv.getAttribute('showGridLines') === '0') sheet.showGrid = false;
          if (sv.getAttribute('showRowColHeaders') === '0') sheet.showHeaders = false;
          const pn = c1(sv, 'pane');
          if (pn && pn.getAttribute('state') === 'frozen') {
            sheet.freeze = {
              c: Math.max(0, Math.round(+(pn.getAttribute('xSplit') || 0))),
              r: Math.max(0, Math.round(+(pn.getAttribute('ySplit') || 0)))
            };
          }
        }
        const colsEl = c1(root, 'cols');
        if (colsEl) {
          for (const cEl of ch(colsEl, 'col')) {
            const minC = +(cEl.getAttribute('min') || 1) - 1;
            const maxC = Math.min(200, +(cEl.getAttribute('max') || 1) - 1);
            const wChar = +(cEl.getAttribute('width') || 10);
            const hid = cEl.getAttribute('hidden') === '1';
            const px = Math.max(36, Math.round(wChar * 7.5 + 8));
            for (let k = minC; k <= maxC; k++) {
              sheet.colWidths[k] = px;
              if (hid) sheet.hiddenCols.add(k);
            }
          }
        }
        const sData = c1(root, 'sheetData');
        if (sData) {
          for (const rEl of ch(sData, 'row')) {
            const r = +(rEl.getAttribute('r') || 1) - 1;
            if (r > sheet.maxR - 5) sheet.maxR = Math.min(100000, r + 20);
            if (rEl.getAttribute('ht')) sheet.rowHeights[r] = Math.max(20, Math.round(+(rEl.getAttribute('ht')) * 1.45));
            if (rEl.getAttribute('hidden') === '1') sheet.hiddenRows.add(r);
            for (const cEl of ch(rEl, 'c')) {
              const p = parseRef(cEl.getAttribute('r'));
              if (!p) continue;
              if (p.c > sheet.maxC - 3) sheet.maxC = Math.min(256, p.c + 8);
              const sIdx = +(cEl.getAttribute('s') || 0);
              const style = { ...(xfs[sIdx] || defaultStyle()) };
              const t = cEl.getAttribute('t') || '';
              const fEl = c1(cEl, 'f');
              const vEl = c1(cEl, 'v');
              const isEl = c1(cEl, 'is');
              const f = fEl ? ('=' + fEl.textContent.replace(/^=/, '')) : '';
              let raw = '';
              let val = '';
              if (t === 's' && vEl) {
                val = SS[+vEl.textContent] ?? '';
                raw = String(val);
              } else if (t === 'inlineStr' && isEl) {
                val = deep(isEl, 't').map((x) => x.textContent).join('');
                raw = String(val);
              } else if (t === 'b' && vEl) {
                val = vEl.textContent === '1';
                raw = val ? 'TRUE' : 'FALSE';
              } else if (vEl) {
                const txt = vEl.textContent;
                if (t === 'str' || t === 'e') { val = txt; raw = f || txt; }
                else { val = txt === '' ? '' : (isNaN(+txt) ? txt : +txt); raw = f || txt; }
              } else if (f) {
                raw = f;
              }
              sheet.cells.set(`${p.r},${p.c}`, { raw, v: val, f, style });
            }
          }
        }
        for (const mEl of deep(root, 'mergeCell')) {
          const [a, b] = (mEl.getAttribute('ref') || '').split(':');
          const p1 = parseRef(a), p2 = parseRef(b || a);
          if (p1 && p2) {
            sheet.merges.push({ r1: Math.min(p1.r, p2.r), c1: Math.min(p1.c, p2.c), r2: Math.max(p1.r, p2.r), c2: Math.max(p1.c, p2.c) });
          }
        }
        const af = c1(root, 'autoFilter');
        if (af && af.getAttribute('ref')) {
          sheet.filterRange = af.getAttribute('ref');
          const baseC = parseRef(sheet.filterRange.split(':')[0] || 'A1')?.c || 0;
          for (const fc of ch(af, 'filterColumn')) {
            const absC = baseC + (+(fc.getAttribute('colId') || 0));
            const flts = c1(fc, 'filters');
            const cflts = c1(fc, 'customFilters');
            if (flts) {
              const vals = ch(flts, 'filter').map((f) => {
                const v = f.getAttribute('val');
                return v === '' || v == null ? '(Blank)' : v;
              });
              if (flts.getAttribute('blank') === '1' && !vals.includes('(Blank)')) vals.push('(Blank)');
              sheet.colFilters[absC] = { values: new Set(vals) };
            } else if (cflts) {
              const items = ch(cflts, 'customFilter');
              if (items.length >= 2) {
                sheet.colFilters[absC] = { numOp: 'between', v1: items[0].getAttribute('val') || '', v2: items[1].getAttribute('val') || '' };
              } else if (items.length === 1) {
                const op = items[0].getAttribute('operator') || 'greaterThan';
                sheet.colFilters[absC] = { numOp: op === 'lessThan' ? 'lt' : 'gt', v1: items[0].getAttribute('val') || '', v2: '' };
              }
            }
          }
        }
        // Parse native drawing + charts attached to this worksheet
        const shRelPath = path.replace('xl/worksheets/', 'xl/worksheets/_rels/') + '.rels';
        const shRelXml = await rd(shRelPath);
        const shRelDoc = xmlParse(shRelXml);
        if (shRelDoc) {
          const resolveRel = (base, tgt) => {
            const cleanT = String(tgt || '').replace(/\\/g, '/');
            if (cleanT.startsWith('/')) return cleanT.slice(1);
            const dir = base.slice(0, base.lastIndexOf('/'));
            const out = (dir ? dir + '/' + cleanT : cleanT).split('/');
            const st = [];
            for (const p of out) { if (p === '..') st.pop(); else if (p && p !== '.') st.push(p); }
            return st.join('/');
          };
          const stripShPrefix = (f) => {
            const s = String(f || '').trim();
            const ex = s.indexOf('!');
            return ex >= 0 ? s.slice(ex + 1) : s;
          };
          const expandChartBound = (fStr, box) => {
            const core = stripShPrefix(fStr);
            const parts = core.split(':');
            const p1 = parseRef(parts[0]), p2 = parseRef(parts[1] || parts[0]);
            if (!p1 || !p2) return;
            box.r1 = box.r1 == null ? Math.min(p1.r, p2.r) : Math.min(box.r1, p1.r, p2.r);
            box.r2 = box.r2 == null ? Math.max(p1.r, p2.r) : Math.max(box.r2, p1.r, p2.r);
            box.c1 = box.c1 == null ? Math.min(p1.c, p2.c) : Math.min(box.c1, p1.c, p2.c);
            box.c2 = box.c2 == null ? Math.max(p1.c, p2.c) : Math.max(box.c2, p1.c, p2.c);
          };
          for (const rel of deep(shRelDoc.documentElement, 'Relationship')) {
            if (!/\/drawing$/i.test(rel.getAttribute('Type') || '')) continue;
            const dPath = resolveRel(path, rel.getAttribute('Target'));
            const dDoc = xmlParse(await rd(dPath));
            const dRelDoc = xmlParse(await rd(dPath.replace('xl/drawings/', 'xl/drawings/_rels/') + '.rels'));
            const dRels = {};
            if (dRelDoc) for (const dr of deep(dRelDoc.documentElement, 'Relationship')) dRels[dr.getAttribute('Id')] = resolveRel(dPath, dr.getAttribute('Target'));
            if (!dDoc) continue;
            for (const anch of [...ch(dDoc.documentElement, 'twoCellAnchor'), ...ch(dDoc.documentElement, 'oneCellAnchor')]) {
              const fm = c1(anch, 'from'), to = c1(anch, 'to'), ex = c1(anch, 'ext');
              const fc = fm ? +(c1(fm, 'col')?.textContent || 0) : 0, fco = fm ? +(c1(fm, 'colOff')?.textContent || 0) : 0;
              const fr = fm ? +(c1(fm, 'row')?.textContent || 0) : 0, fro = fm ? +(c1(fm, 'rowOff')?.textContent || 0) : 0;
              let x = Math.round(fc * 84 + fco / 9525), y = Math.round(fr * 30 + fro / 9525), w = 260, h = 180;
              if (to) {
                const tc = +(c1(to, 'col')?.textContent || 0), tco = +(c1(to, 'colOff')?.textContent || 0);
                const tr = +(c1(to, 'row')?.textContent || 0), tro = +(c1(to, 'rowOff')?.textContent || 0);
                w = Math.max(40, Math.round((tc * 84 + tco / 9525) - x));
                h = Math.max(30, Math.round((tr * 30 + tro / 9525) - y));
              } else if (ex) {
                w = Math.max(40, Math.round((+(ex.getAttribute('cx') || 2857500)) / 9525));
                h = Math.max(30, Math.round((+(ex.getAttribute('cy') || 2000250)) / 9525));
              }
              const chRefEl = deep(anch, 'chart')[0];
              const chRid = chRefEl && (chRefEl.getAttribute('r:id') || chRefEl.getAttribute('id'));
              const cPath = chRid && dRels[chRid];
              if (!cPath) {
                const picEl = deep(anch, 'pic')[0];
                const blipEl = picEl && deep(picEl, 'blip')[0];
                const pRid = blipEl && (blipEl.getAttribute('r:embed') || blipEl.getAttribute('r:link'));
                const iPath = pRid && dRels[pRid];
                if (iPath && z.file(iPath)) {
                  try {
                    const u8 = await z.file(iPath).async('uint8array');
                    const extImg = iPath.split('.').pop().toLowerCase();
                    const mime = extImg === 'png' ? 'image/png' : extImg === 'webp' ? 'image/webp' : extImg === 'gif' ? 'image/gif' : 'image/jpeg';
                    const blobUrl = URL.createObjectURL(new Blob([u8], { type: mime }));
                    sheet.images.push({ id: 'im_' + Math.random().toString(36).slice(2, 9), x: Math.max(0, x), y: Math.max(0, y), w, h, src: blobUrl, bytes: u8, mime });
                  } catch { }
                }
                continue;
              }
              const cDoc = xmlParse(await rd(cPath));
              if (!cDoc) continue;
              w = Math.max(160, w); h = Math.max(120, h);
              const plot = deep(cDoc.documentElement, 'plotArea')[0];
              let cType = 'column';
              if (plot && deep(plot, 'pieChart').length) cType = 'pie';
              else if (plot && deep(plot, 'lineChart').length) cType = 'line';
              else if (plot && deep(plot, 'barChart').length) {
                const dir = deep(plot, 'barDir')[0]?.getAttribute('val') || 'col';
                cType = dir === 'bar' ? 'bar' : 'column';
              }
              const titleEl = c1(deep(cDoc.documentElement, 'chart')[0], 'title');
              const title = titleEl ? deep(titleEl, 't').map((t) => t.textContent).join('') : '';
              const showLegend = !!deep(cDoc.documentElement, 'legend').length;
              const dLbl = deep(cDoc.documentElement, 'dLbls')[0];
              const showLabels = !!(dLbl && c1(dLbl, 'showVal')?.getAttribute('val') === '1');
              const box = { r1: null, c1: null, r2: null, c2: null };
              const cachedCats = [], cachedSeries = [];
              for (const ser of deep(cDoc.documentElement, 'ser')) {
                const txF = deep(c1(ser, 'tx'), 'f')[0]?.textContent;
                const txV = deep(c1(ser, 'tx'), 'v')[0]?.textContent || `Series ${cachedSeries.length + 1}`;
                if (txF) expandChartBound(txF, box);
                const catF = deep(c1(ser, 'cat'), 'f')[0]?.textContent;
                if (catF) expandChartBound(catF, box);
                if (!cachedCats.length && c1(ser, 'cat')) {
                  deep(c1(ser, 'cat'), 'pt').forEach((pt) => cachedCats.push(c1(pt, 'v')?.textContent || ''));
                }
                const valF = deep(c1(ser, 'val'), 'f')[0]?.textContent;
                if (valF) expandChartBound(valF, box);
                const vals = deep(c1(ser, 'val'), 'pt').map((pt) => +(c1(pt, 'v')?.textContent || 0));
                cachedSeries.push({ name: txV, vals });
              }
              sheet.charts.push({
                id: 'ch_' + Math.random().toString(36).slice(2, 9),
                type: cType,
                range: box.r1 != null ? box : { r1: 0, c1: 0, r2: 4, c2: 1 },
                x: Math.max(0, x), y: Math.max(0, y), w, h,
                title, showLegend, showLabels, themeIdx: 0,
                cachedData: cachedSeries.length ? { cats: cachedCats, series: cachedSeries } : null
              });
            }
          }
        }
      }
      sheets.push(sheet);
    }

    if (!sheets.length) {
      sheets.push({
        name: 'Sheet1', path: 'xl/worksheets/sheet1.xml', hidden: false, tabColor: '',
        cells: new Map(), colWidths: {}, rowHeights: {}, hiddenCols: new Set(), hiddenRows: new Set(),
        merges: [], freeze: { r: 0, c: 0 }, showGrid: true, showHeaders: true, filterRange: null, colFilters: {}, charts: [], images: [],
        protectedPw: '', condRules: [], maxR: 49, maxC: 15
      });
    }

    return { zip: z, sheets, namedRanges };
  }

  /* ==================== Built-in Spreadsheet Formula Evaluator ==================== */
  const FN_CATALOG = [
    'SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'IF', 'AND', 'OR', 'NOT',
    'COUNTIF', 'SUMIF', 'ROUND', 'ABS', 'CONCAT', 'LEFT', 'RIGHT', 'LEN',
    'UPPER', 'LOWER', 'TODAY', 'VLOOKUP', 'IFS', 'SUMIFS', 'COUNTIFS',
    'HLOOKUP', 'XLOOKUP', 'INDEX', 'MATCH', 'ROUNDUP', 'ROUNDDOWN', 'SQRT',
    'POWER', 'MOD', 'INT', 'TRIM', 'PROPER', 'MID', 'CONCATENATE', 'TEXT', 'NOW'
  ];

  function createEvaluator(wb) {
    const stack = new Set();
    const ERR_RE = /^#(REF!|DIV\/0!|NAME\?|VALUE!|N\/A|NUM!)$/;
    const toNumStrict = (v) => {
      if (typeof v === 'string' && ERR_RE.test(v)) throw new Error(v);
      if (v === '' || v == null) return 0;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (typeof v === 'number') return isFinite(v) ? v : 0;
      const n = Number(v);
      if (!isNaN(n) && String(v).trim() !== '') return n;
      throw new Error('#VALUE!');
    };

    const getCellRawOrVal = (sheet, r, c) => {
      const cell = sheet.cells.get(`${r},${c}`);
      if (!cell) return '';
      if (cell.f) return evalCell(sheet, r, c);
      return cell.v;
    };

    const resolveSheet = (curSheet, sheetPrefix) => {
      if (!sheetPrefix) return curSheet;
      const clean = sheetPrefix.replace(/^'|'$/g, '');
      const found = wb.sheets.find((s) => s.name.toLowerCase() === clean.toLowerCase());
      if (!found) throw new Error('#REF!');
      return found;
    };

    const splitSheetAndCore = (token) => {
      const exIdx = token.indexOf('!');
      if (exIdx < 0) return { sp: '', core: token };
      return { sp: token.slice(0, exIdx), core: token.slice(exIdx + 1) };
    };

    const expandRange = (curSheet, rngToken) => {
      const { sp, core } = splitSheetAndCore(rngToken);
      const targetSheet = resolveSheet(curSheet, sp);
      const parts = core.split(':');
      if (parts.length === 1) {
        const p = parseRef(parts[0]);
        return p ? [[getCellRawOrVal(targetSheet, p.r, p.c)]] : [];
      }
      const p1 = parseRef(parts[0]), p2 = parseRef(parts[1]);
      if (!p1 || !p2) throw new Error('#REF!');
      const r1 = Math.min(p1.r, p2.r), r2 = Math.max(p1.r, p2.r);
      const c1i = Math.min(p1.c, p2.c), c2i = Math.max(p1.c, p2.c);
      const grid = [];
      for (let r = r1; r <= r2; r++) {
        const row = [];
        for (let c = c1i; c <= c2i; c++) row.push(getCellRawOrVal(targetSheet, r, c));
        grid.push(row);
      }
      return grid;
    };

    const checkErr = (v) => { if (typeof v === 'string' && ERR_RE.test(v)) throw new Error(v); };

    const flatNums = (args, curSheet) => {
      const out = [];
      for (const a of args) {
        if (a && a.__range) {
          for (const row of expandRange(curSheet, a.__range)) {
            for (const v of row) { checkErr(v); if (typeof v === 'number' && isFinite(v)) out.push(v); }
          }
        } else if (Array.isArray(a)) {
          for (const row of a) for (const v of (Array.isArray(row) ? row : [row])) { checkErr(v); if (typeof v === 'number' && isFinite(v)) out.push(v); }
        } else {
          checkErr(a);
          if (typeof a === 'number' && isFinite(a)) out.push(a);
          else if (typeof a === 'string' && a !== '' && !isNaN(+a)) out.push(+a);
        }
      }
      return out;
    };

    const matchCond = (val, crit) => {
      const cs = String(crit ?? '');
      const m = /^(<=|>=|<>|<|>|=)(.*)$/.exec(cs);
      if (m) {
        const op = m[1], rhsRaw = m[2];
        const rhsNum = parseFloat(rhsRaw), lhsNum = typeof val === 'number' ? val : parseFloat(val);
        const bothNum = !isNaN(rhsNum) && !isNaN(lhsNum);
        const a = bothNum ? lhsNum : String(val ?? '').toLowerCase();
        const b = bothNum ? rhsNum : rhsRaw.toLowerCase();
        if (op === '=') return a === b;
        if (op === '<>') return a !== b;
        if (op === '<') return a < b;
        if (op === '<=') return a <= b;
        if (op === '>') return a > b;
        if (op === '>=') return a >= b;
      }
      if (typeof val === 'number' && !isNaN(+cs) && cs !== '') return val === +cs;
      return String(val ?? '').toLowerCase() === cs.toLowerCase();
    };

    const FNS = {
      SUM: (args, sh) => flatNums(args, sh).reduce((s, v) => s + v, 0),
      AVERAGE: (args, sh) => { const n = flatNums(args, sh); if (!n.length) throw new Error('#DIV/0!'); return n.reduce((s, v) => s + v, 0) / n.length; },
      MIN: (args, sh) => { const n = flatNums(args, sh); return n.length ? Math.min(...n) : 0; },
      MAX: (args, sh) => { const n = flatNums(args, sh); return n.length ? Math.max(...n) : 0; },
      COUNT: (args, sh) => flatNums(args, sh).length,
      COUNTA: (args, sh) => {
        let cnt = 0;
        for (const a of args) {
          const vals = a && a.__range ? expandRange(sh, a.__range).flat() : [a];
          for (const v of vals) if (v !== '' && v != null) cnt++;
        }
        return cnt;
      },
      IF: (args) => { checkErr(args[0]); return args[0] ? (args[1] ?? '') : (args.length >= 3 ? (args[2] ?? '') : false); },
      IFS: (args) => { for (let i = 0; i + 1 < args.length; i += 2) { checkErr(args[i]); if (args[i]) return args[i + 1]; } throw new Error('#N/A'); },
      AND: (args) => { args.forEach(checkErr); return args.every(Boolean); },
      OR: (args) => { args.forEach(checkErr); return args.some(Boolean); },
      NOT: (args) => { checkErr(args[0]); return !args[0]; },
      ABS: (args) => Math.abs(toNumStrict(args[0])),
      SQRT: (args) => { const v = toNumStrict(args[0]); if (v < 0) throw new Error('#NUM!'); return Math.sqrt(v); },
      POWER: (args) => Math.pow(toNumStrict(args[0]), toNumStrict(args[1])),
      MOD: (args) => { const d = toNumStrict(args[1]); if (d === 0) throw new Error('#DIV/0!'); return toNumStrict(args[0]) % d; },
      INT: (args) => Math.floor(toNumStrict(args[0])),
      ROUND: (args) => { const d = Math.pow(10, Math.round(toNumStrict(args[1] ?? 0))); return Math.round(toNumStrict(args[0]) * d) / d; },
      ROUNDUP: (args) => { const v = toNumStrict(args[0]), d = Math.pow(10, Math.round(toNumStrict(args[1] ?? 0))); return (v >= 0 ? Math.ceil(v * d) : Math.floor(v * d)) / d; },
      ROUNDDOWN: (args) => { const v = toNumStrict(args[0]), d = Math.pow(10, Math.round(toNumStrict(args[1] ?? 0))); return Math.trunc(v * d) / d; },
      LEN: (args) => { checkErr(args[0]); return String(args[0] ?? '').length; },
      TRIM: (args) => { checkErr(args[0]); return String(args[0] ?? '').replace(/\s+/g, ' ').trim(); },
      UPPER: (args) => { checkErr(args[0]); return String(args[0] ?? '').toUpperCase(); },
      LOWER: (args) => { checkErr(args[0]); return String(args[0] ?? '').toLowerCase(); },
      PROPER: (args) => { checkErr(args[0]); return String(args[0] ?? '').replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()); },
      LEFT: (args) => { checkErr(args[0]); return String(args[0] ?? '').slice(0, args[1] != null ? toNumStrict(args[1]) : 1); },
      RIGHT: (args) => { checkErr(args[0]); const s = String(args[0] ?? ''), n = args[1] != null ? toNumStrict(args[1]) : 1; return n <= 0 ? '' : s.slice(-n); },
      MID: (args) => { checkErr(args[0]); return String(args[0] ?? '').substr(Math.max(0, toNumStrict(args[1] ?? 1) - 1), toNumStrict(args[2] ?? 0)); },
      CONCAT: (args, sh) => args.map((a) => (a && a.__range) ? expandRange(sh, a.__range).flat().join('') : (checkErr(a), String(a ?? ''))).join(''),
      CONCATENATE: (args, sh) => FNS.CONCAT(args, sh),
      TEXT: (args) => formatValue(args[0], String(args[1] || 'General')),
      TODAY: () => { const now = new Date(); return Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(1899, 11, 30)) / 86400000); },
      NOW: () => (Date.now() - Date.UTC(1899, 11, 30)) / 86400000,
      SUMIF: (args, sh) => {
        if (args.length < 2 || !args[0] || !args[0].__range) throw new Error('#VALUE!');
        const condGrid = expandRange(sh, args[0].__range).flat();
        const sumGrid = (args[2] && args[2].__range) ? expandRange(sh, args[2].__range).flat() : condGrid;
        let tot = 0;
        for (let i = 0; i < condGrid.length; i++) if (matchCond(condGrid[i], args[1])) tot += (+sumGrid[i] || 0);
        return tot;
      },
      SUMIFS: (args, sh) => {
        if (args.length < 3 || !args[0] || !args[0].__range) throw new Error('#VALUE!');
        const sumG = expandRange(sh, args[0].__range).flat();
        const pairs = [];
        for (let i = 1; i + 1 < args.length; i += 2) {
          pairs.push({ g: expandRange(sh, args[i].__range).flat(), c: args[i + 1] });
        }
        let tot = 0;
        for (let i = 0; i < sumG.length; i++) {
          if (pairs.every((p) => matchCond(p.g[i], p.c))) tot += (+sumG[i] || 0);
        }
        return tot;
      },
      COUNTIF: (args, sh) => {
        if (args.length < 2 || !args[0] || !args[0].__range) throw new Error('#VALUE!');
        return expandRange(sh, args[0].__range).flat().filter((v) => matchCond(v, args[1])).length;
      },
      COUNTIFS: (args, sh) => {
        if (args.length < 2) throw new Error('#VALUE!');
        const pairs = [];
        for (let i = 0; i + 1 < args.length; i += 2) pairs.push({ g: expandRange(sh, args[i].__range).flat(), c: args[i + 1] });
        const len = pairs[0] ? pairs[0].g.length : 0;
        let cnt = 0;
        for (let i = 0; i < len; i++) if (pairs.every((p) => matchCond(p.g[i], p.c))) cnt++;
        return cnt;
      },
      VLOOKUP: (args, sh) => {
        const key = args[0], grid = args[1] && args[1].__range ? expandRange(sh, args[1].__range) : null, colIdx = toNumStrict(args[2] ?? 1) - 1;
        if (!grid || colIdx < 0) throw new Error('#VALUE!');
        const approx = args.length >= 4 && (args[3] === true || args[3] === 1);
        for (const row of grid) {
          if (typeof row[0] === 'number' && typeof key === 'number') { if (row[0] === key) return row[colIdx] ?? ''; }
          else if (String(row[0] ?? '').toLowerCase() === String(key ?? '').toLowerCase()) return row[colIdx] ?? '';
        }
        if (approx) {
          let best = null;
          for (const row of grid) {
            if (typeof row[0] === 'number' && typeof key === 'number' && row[0] <= key) best = row;
          }
          if (best) return best[colIdx] ?? '';
        }
        throw new Error('#N/A');
      },
      HLOOKUP: (args, sh) => {
        const key = args[0], grid = args[1] && args[1].__range ? expandRange(sh, args[1].__range) : null, rowIdx = (+args[2] || 1) - 1;
        if (!grid || !grid.length || rowIdx < 0) throw new Error('#VALUE!');
        const ci = grid[0].findIndex((v) => String(v ?? '').toLowerCase() === String(key ?? '').toLowerCase());
        if (ci < 0) throw new Error('#N/A');
        return (grid[rowIdx] && grid[rowIdx][ci]) ?? '';
      },
      XLOOKUP: (args, sh) => {
        const key = args[0];
        const lArr = args[1] && args[1].__range ? expandRange(sh, args[1].__range).flat() : [];
        const rArr = args[2] && args[2].__range ? expandRange(sh, args[2].__range).flat() : [];
        const idx = lArr.findIndex((v) => String(v ?? '').toLowerCase() === String(key ?? '').toLowerCase());
        if (idx >= 0) return rArr[idx] ?? '';
        if (args.length >= 4) return args[3];
        throw new Error('#N/A');
      },
      INDEX: (args, sh) => {
        const grid = args[0] && args[0].__range ? expandRange(sh, args[0].__range) : [];
        const r = (+args[1] || 1) - 1, c = (+args[2] || 1) - 1;
        if (!grid[r] || grid[r][c] === undefined) throw new Error('#REF!');
        return grid[r][c];
      },
      MATCH: (args, sh) => {
        const key = args[0], arr = args[1] && args[1].__range ? expandRange(sh, args[1].__range).flat() : [];
        const idx = arr.findIndex((v) => String(v ?? '').toLowerCase() === String(key ?? '').toLowerCase());
        if (idx < 0) throw new Error('#N/A');
        return idx + 1;
      }
    };

    function tokenize(expr) {
      const toks = [];
      let i = 0;
      const s = String(expr || '').trim().replace(/^=/, '');
      while (i < s.length) {
        if (/\s/.test(s[i])) { i++; continue; }
        if (s[i] === '"') {
          let j = i + 1, str = '';
          while (j < s.length) {
            if (s[j] === '"' && s[j + 1] === '"') { str += '"'; j += 2; continue; }
            if (s[j] === '"') break;
            str += s[j++];
          }
          toks.push({ t: 'str', v: str });
          i = j + 1; continue;
        }
        const two = s.slice(i, i + 2);
        if (two === '<>' || two === '<=' || two === '>=') { toks.push({ t: 'op', v: two }); i += 2; continue; }
        if ('+-*/^&=<>(),'.includes(s[i])) { toks.push({ t: s[i] === '(' || s[i] === ')' || s[i] === ',' ? s[i] : 'op', v: s[i] }); i++; continue; }
        // Quoted sheet ref: 'My Sheet'!A1 or 'My Sheet'!A1:B5
        if (s[i] === "'") {
          const qm = /^('[^']+'!\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?)/.exec(s.slice(i));
          if (qm) { toks.push({ t: 'id', v: qm[1] }); i += qm[1].length; continue; }
        }
        if (s[i] === '#' && /^#(REF!|DIV\/0!|NAME\?|VALUE!|N\/A|NUM!)/.test(s.slice(i))) {
          const em = /^#(REF!|DIV\/0!|NAME\?|VALUE!|N\/A|NUM!)/.exec(s.slice(i));
          toks.push({ t: 'err', v: em[0] }); i += em[0].length; continue;
        }
        if (/\d/.test(s[i]) || (s[i] === '.' && /\d/.test(s[i + 1] || ''))) {
          let j = i;
          while (j < s.length && /[\d.]/.test(s[j])) j++;
          toks.push({ t: 'num', v: parseFloat(s.slice(i, j)) });
          i = j; continue;
        }
        const m = /^([A-Za-z0-9_$!]+(?::\$?[A-Za-z0-9_$]+)?)/.exec(s.slice(i));
        if (m) {
          toks.push({ t: 'id', v: m[1] });
          i += m[1].length;
          continue;
        }
        i++;
      }
      return toks;
    }

    function evalTokens(toks, curSheet) {
      let pos = 0;
      const peek = () => toks[pos];
      const eat = () => toks[pos++];

      const parseCmp = () => {
        let l = parseConcat();
        while (peek() && peek().t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(peek().v)) {
          const op = eat().v, r = parseConcat();
          checkErr(l); checkErr(r);
          const a = typeof l === 'string' && typeof r === 'string' ? l.toLowerCase() : l;
          const b = typeof l === 'string' && typeof r === 'string' ? r.toLowerCase() : r;
          if (op === '=') l = (a == b);
          else if (op === '<>') l = (a != b);
          else if (op === '<') l = (a < b);
          else if (op === '>') l = (a > b);
          else if (op === '<=') l = (a <= b);
          else if (op === '>=') l = (a >= b);
        }
        return l;
      };
      const parseConcat = () => {
        let l = parseAdd();
        while (peek() && peek().t === 'op' && peek().v === '&') {
          eat(); const r = parseAdd();
          checkErr(l); checkErr(r);
          l = String(l ?? '') + String(r ?? '');
        }
        return l;
      };
      const parseAdd = () => {
        let l = parseMul();
        while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
          const op = eat().v, r = parseMul();
          const a = toNumStrict(l), b = toNumStrict(r);
          l = op === '+' ? (a + b) : (a - b);
        }
        return l;
      };
      const parseMul = () => {
        let l = parsePow();
        while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/')) {
          const op = eat().v, r = parsePow();
          const a = toNumStrict(l), b = toNumStrict(r);
          if (op === '/') { if (b === 0) throw new Error('#DIV/0!'); l = a / b; }
          else l = a * b;
        }
        return l;
      };
      const parsePow = () => {
        let l = parseUnary();
        if (peek() && peek().t === 'op' && peek().v === '^') {
          eat(); const r = parsePow();
          l = Math.pow(toNumStrict(l), toNumStrict(r));
        }
        return l;
      };
      const parseUnary = () => {
        if (peek() && peek().t === 'op' && peek().v === '-') { eat(); return -toNumStrict(parseUnary()); }
        if (peek() && peek().t === 'op' && peek().v === '+') { eat(); return toNumStrict(parseUnary()); }
        return parsePrimary();
      };
      const parsePrimary = () => {
        const tk = peek();
        if (!tk) return 0;
        if (tk.t === 'err') { eat(); throw new Error(tk.v); }
        if (tk.t === 'num' || tk.t === 'str') { eat(); return tk.v; }
        if (tk.t === '(') { eat(); const v = parseCmp(); if (peek() && peek().t === ')') eat(); return v; }
        if (tk.t === 'id') {
          eat();
          const up = tk.v.toUpperCase();
          if (up === 'TRUE') return true;
          if (up === 'FALSE') return false;
          if (peek() && peek().t === '(') {
            eat();
            const args = [];
            while (peek() && peek().t !== ')') {
              const next = peek();
              if (next.t === 'id' && next.v.includes(':') && (!toks[pos + 1] || toks[pos + 1].t === ',' || toks[pos + 1].t === ')')) {
                eat();
                args.push({ __range: next.v });
              } else {
                args.push(parseCmp());
              }
              if (peek() && peek().t === ',') eat();
            }
            if (peek() && peek().t === ')') eat();
            const fn = FNS[up];
            if (!fn) throw new Error('#NAME?');
            return fn(args, curSheet);
          }
          if (wb.namedRanges && wb.namedRanges[up]) {
            const ref = wb.namedRanges[up];
            if (ref.includes(':')) return { __range: ref };
            const p = parseRef(ref.replace(/^.*!/, ''));
            if (p) return getCellRawOrVal(curSheet, p.r, p.c);
          }
          if (tk.v.includes(':')) return { __range: tk.v };
          const { sp, core } = splitSheetAndCore(tk.v);
          const target = resolveSheet(curSheet, sp);
          const p = parseRef(core);
          if (!p) throw new Error('#NAME?');
          return getCellRawOrVal(target, p.r, p.c);
        }
        eat();
        return 0;
      };
      return parseCmp();
    }

    // Dependency graph for incremental recalculation & cycle tracking
    const deps = new Map();  // cellKey -> Set<referencedKey>
    const rdeps = new Map(); // referencedKey -> Set<dependentCellKey>

    const cellKey = (sh, r, c) => `${sh.name}!${r},${c}`;
    const clearNodeDeps = (key) => {
      const old = deps.get(key);
      if (old) {
        for (const dep of old) rdeps.get(dep)?.delete(key);
        old.clear();
      }
    };

    const registerCellDeps = (sheet, r, c, expr) => {
      const key = cellKey(sheet, r, c);
      clearNodeDeps(key);
      if (!expr) return;
      const set = new Set();
      for (const tk of tokenize(expr)) {
        if (tk.t !== 'id') continue;
        const { sp, core } = splitSheetAndCore(tk.v);
        let tgt;
        try { tgt = resolveSheet(sheet, sp); } catch { continue; }
        const parts = core.split(':');
        if (parts.length === 2) {
          const p1 = parseRef(parts[0]), p2 = parseRef(parts[1]);
          if (p1 && p2) {
            const r1 = Math.min(p1.r, p2.r), r2 = Math.min(Math.max(p1.r, p2.r), r1 + 1500);
            const c1i = Math.min(p1.c, p2.c), c2i = Math.min(Math.max(p1.c, p2.c), c1i + 120);
            for (let rr = r1; rr <= r2; rr++) for (let cc = c1i; cc <= c2i; cc++) set.add(cellKey(tgt, rr, cc));
          }
        } else {
          const p = parseRef(core);
          if (p) set.add(cellKey(tgt, p.r, p.c));
        }
      }
      deps.set(key, set);
      for (const d of set) {
        if (!rdeps.has(d)) rdeps.set(d, new Set());
        rdeps.get(d).add(key);
      }
    };

    const rebuildGraph = () => {
      deps.clear();
      rdeps.clear();
      for (const sh of wb.sheets) {
        for (const [rc, cell] of sh.cells.entries()) {
          if (cell.f) {
            const [r, c] = rc.split(',').map(Number);
            registerCellDeps(sh, r, c, cell.f);
          }
        }
      }
    };

    function evalCell(sheet, r, c) {
      const cell = sheet.cells.get(`${r},${c}`);
      if (!cell || !cell.f) return cell ? cell.v : '';
      const key = cellKey(sheet, r, c);
      if (stack.has(key)) { cell.v = '#REF!'; return '#REF!'; }
      stack.add(key);
      try {
        const res = evalTokens(tokenize(cell.f), sheet);
        cell.v = res;
        return res;
      } catch (err) {
        cell.v = ERR_RE.test(err.message) ? err.message : '#VALUE!';
        return cell.v;
      } finally {
        stack.delete(key);
      }
    }

    function recalculateDependents(sheet, r, c) {
      const rootKey = cellKey(sheet, r, c);
      const cell = sheet.cells.get(`${r},${c}`);
      if (cell && cell.f) registerCellDeps(sheet, r, c, cell.f);
      else clearNodeDeps(rootKey);

      const queue = [];
      const visited = new Set();
      if (cell && cell.f) { queue.push({ sh: sheet, r, c, key: rootKey }); visited.add(rootKey); }
      const pushRdeps = (k) => {
        const set = rdeps.get(k);
        if (!set) return;
        for (const dk of set) {
          if (visited.has(dk)) continue;
          visited.add(dk);
          const bang = dk.indexOf('!');
          const sName = dk.slice(0, bang), rc = dk.slice(bang + 1);
          const [dr, dc] = rc.split(',').map(Number);
          const dSh = wb.sheets.find((s) => s.name === sName);
          if (dSh) queue.push({ sh: dSh, r: dr, c: dc, key: dk });
        }
      };
      pushRdeps(rootKey);
      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        evalCell(cur.sh, cur.r, cur.c);
        pushRdeps(cur.key);
      }
      return visited.size;
    }

    function recalculateAll() {
      rebuildGraph();
      for (const sh of wb.sheets) {
        for (const [rc, cell] of sh.cells.entries()) {
          if (cell.f) {
            const [r, c] = rc.split(',').map(Number);
            evalCell(sh, r, c);
          }
        }
      }
    }

    rebuildGraph();
    return { evalCell, recalculateDependents, recalculateAll, rebuildGraph, getDepsCount: (sh, r, c) => (rdeps.get(cellKey(sh, r, c))?.size || 0) };
  }

  function formatValue(v, numFmt) {
    if (v === '' || v == null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'string') return v;
    const fmt = String(numFmt || 'General');
    if (fmt === 'General' || fmt === '@' || fmt === 'Text') return Number.isInteger(v) ? String(v) : String(+v.toPrecision(10));
    if (fmt.includes('%')) {
      const dec = (fmt.split('.')[1] || '').replace(/[^0#]/g, '').length;
      return (v * 100).toFixed(dec) + '%';
    }
    if (/yy|mm|dd/i.test(fmt)) {
      const d = new Date(Math.round((v - 25569) * 86400000));
      if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
    const dec = fmt.includes('.') ? (fmt.split('.')[1] || '').replace(/[^0#]/g, '').length : (/0\.\d+/.test(fmt) ? 2 : 0);
    let out = v.toFixed(dec);
    if (fmt.includes(',')) {
      const [a, b] = out.split('.');
      out = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (b ? '.' + b : '');
    }
    if (fmt.includes('$')) out = '$' + out;
    else if (fmt.includes('₹')) out = '₹' + out;
    else if (fmt.includes('€')) out = '€' + out;
    return out;
  }

  function shiftFormulaRefs(formula, dr, dc) {
    if (!formula || !formula.startsWith('=')) return formula;
    return formula.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)/g, (m, d1, col, d2, row) => {
      const nc = d1 ? nameToCol(col) : Math.max(0, nameToCol(col) + dc);
      const nr = d2 ? parseInt(row, 10) - 1 : Math.max(0, parseInt(row, 10) - 1 + dr);
      return `${d1}${colToName(nc)}${d2}${nr + 1}`;
    });
  }

  /* ==================== Charts Data Extraction & SVG Renderer ==================== */
  const CHART_PALETTES = [
    { name: 'Emerald', colors: ['#16a34a', '#0ea5e9', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6'], bg: '#ffffff', fg: '#0f172a', grid: '#e2e8f0' },
    { name: 'Dark Slate', colors: ['#22c55e', '#38bdf8', '#fb923c', '#f472b6', '#a78bfa', '#2dd4bf'], bg: '#181920', fg: '#f8fafc', grid: '#334155' },
    { name: 'Sunset', colors: ['#ea580c', '#f59e0b', '#e11d48', '#7c3aed', '#0d9488', '#2563eb'], bg: '#ffffff', fg: '#0f172a', grid: '#f1f5f9' },
    { name: 'Cobalt', colors: ['#2563eb', '#0891b2', '#4f46e5', '#059669', '#d97706', '#db2777'], bg: '#ffffff', fg: '#0f172a', grid: '#e2e8f0' }
  ];

  function extractChartData(sh, chObj) {
    const rng = chObj?.range;
    if (!sh || !rng) return chObj?.cachedData || { cats: [], series: [] };
    const r1 = Math.min(rng.r1, rng.r2), r2 = Math.max(rng.r1, rng.r2);
    const c1i = Math.min(rng.c1, rng.c2), c2i = Math.max(rng.c1, rng.c2);
    const isTxt = (v) => typeof v === 'string' && v.trim() !== '' && isNaN(+v);
    const toN = (v) => (typeof v === 'number' ? v : (v !== '' && v != null && !isNaN(+v) ? +v : 0));

    let hasRowHdr = false;
    if (r2 > r1) {
      for (let c = c1i; c <= c2i; c++) {
        if (isTxt(sh.cells.get(`${r1},${c}`)?.v)) { hasRowHdr = true; break; }
      }
    }
    const dataStartR = hasRowHdr ? r1 + 1 : r1;
    let hasColCat = false;
    if (c2i > c1i) {
      for (let r = dataStartR; r <= r2; r++) {
        if (isTxt(sh.cells.get(`${r},${c1i}`)?.v)) { hasColCat = true; break; }
      }
    }
    const seriesStartC = hasColCat ? c1i + 1 : c1i;
    const cats = [];
    for (let r = dataStartR; r <= r2; r++) {
      cats.push(hasColCat ? String(sh.cells.get(`${r},${c1i}`)?.v ?? '') : String(r - dataStartR + 1));
    }
    const shQ = `'${String(sh.name || 'Sheet1').replace(/'/g, "''")}'`;
    const catRef = hasColCat ? `${shQ}!$${colToName(c1i)}$${dataStartR + 1}:$${colToName(c1i)}$${r2 + 1}` : '';
    const series = [];
    for (let c = seriesStartC; c <= c2i; c++) {
      const name = hasRowHdr ? String(sh.cells.get(`${r1},${c}`)?.v || `Series ${series.length + 1}`) : `Series ${series.length + 1}`;
      const nameRef = hasRowHdr ? `${shQ}!$${colToName(c)}$${r1 + 1}` : '';
      const valRef = `${shQ}!$${colToName(c)}$${dataStartR + 1}:$${colToName(c)}$${r2 + 1}`;
      const vals = [];
      for (let r = dataStartR; r <= r2; r++) vals.push(toN(sh.cells.get(`${r},${c}`)?.v));
      series.push({ name, nameRef, valRef, vals });
    }
    if (!series.length && chObj?.cachedData?.series?.length) return chObj.cachedData;
    return { cats, catRef, series };
  }

  function renderChartSvg(chObj, data, width, height) {
    const W = Math.max(160, Math.round(width || 300));
    const H = Math.max(110, Math.round(height || 210));
    const pal = CHART_PALETTES[chObj.themeIdx || 0] || CHART_PALETTES[0];
    const cats = data.cats || [];
    const series = data.series || [];
    const titleH = chObj.title ? 24 : 8;
    const legH = chObj.showLegend ? 24 : 6;
    const padL = chObj.type === 'bar' ? 62 : 38;
    const padR = 14, padT = titleH + 6, padB = 26 + legH;
    const pw = Math.max(40, W - padL - padR), ph = Math.max(36, H - padT - padB);
    const xesc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    let body = `<rect x="0" y="0" width="${W}" height="${H}" rx="8" fill="${pal.bg}"/>`;
    if (chObj.title) {
      body += `<text x="${W / 2}" y="18" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="700" fill="${pal.fg}">${xesc(chObj.title)}</text>`;
    }

    if (!series.length || !cats.length) {
      body += `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="11" fill="#9ca3af">No chart data</text>`;
    } else if (chObj.type === 'pie') {
      const vals = series[0].vals.map((v) => Math.max(0, +v || 0));
      const sum = vals.reduce((a, b) => a + b, 0) || 1;
      const cx = W / 2, cy = padT + (H - padT - legH) / 2;
      const rad = Math.max(20, Math.min(W - 40, H - padT - legH - 14) / 2);
      let ang = -Math.PI / 2;
      vals.forEach((v, i) => {
        const frac = v / sum;
        const pct = +(frac * 100).toFixed(1);
        const col = pal.colors[i % pal.colors.length];
        if (frac >= 0.9999) {
          body += `<circle class="ox-pslice" data-pct="${pct}" cx="${cx}" cy="${cy}" r="${rad}" fill="${col}"/>`;
        } else if (frac > 0) {
          const a2 = ang + frac * Math.PI * 2;
          const x1 = cx + rad * Math.cos(ang), y1 = cy + rad * Math.sin(ang);
          const x2 = cx + rad * Math.cos(a2), y2 = cy + rad * Math.sin(a2);
          const large = frac > 0.5 ? 1 : 0;
          body += `<path class="ox-pslice" data-pct="${pct}" d="M${cx},${cy} L${x1.toFixed(2)},${y1.toFixed(2)} A${rad},${rad} 0 ${large},1 ${x2.toFixed(2)},${y2.toFixed(2)} Z" fill="${col}" stroke="${pal.bg}" stroke-width="1.2"/>`;
          if (chObj.showLabels && frac > 0.05) {
            const mid = ang + frac * Math.PI;
            const lx = cx + rad * 0.62 * Math.cos(mid), ly = cy + rad * 0.62 * Math.sin(mid) + 3;
            body += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#fff">${pct}%</text>`;
          }
          ang = a2;
        }
      });
    } else if (chObj.type === 'bar') {
      const allV = series.flatMap((s) => s.vals);
      const maxV = Math.max(1, ...allV, 0);
      for (let g = 0; g <= 4; g++) {
        const gx = padL + (pw * g) / 4;
        body += `<line x1="${gx}" y1="${padT}" x2="${gx}" y2="${padT + ph}" stroke="${pal.grid}" stroke-width="1"/>`;
        body += `<text x="${gx}" y="${padT + ph + 12}" text-anchor="middle" font-size="9" fill="#64748b">${Math.round((maxV * g) / 4)}</text>`;
      }
      const grpH = ph / Math.max(1, cats.length);
      const barH = Math.max(3, (grpH * 0.72) / series.length);
      cats.forEach((cat, ci) => {
        const gy = padT + ci * grpH;
        body += `<text x="${padL - 4}" y="${(gy + grpH / 2 + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${pal.fg}">${xesc(String(cat).slice(0, 10))}</text>`;
        series.forEach((sr, si) => {
          const val = Math.max(0, sr.vals[ci] || 0);
          const bw = (val / maxV) * pw;
          const by = gy + grpH * 0.14 + si * barH;
          body += `<rect class="ox-hbar" data-v="${val}" x="${padL}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(2, barH - 1).toFixed(1)}" rx="2" fill="${pal.colors[si % pal.colors.length]}"/>`;
          if (chObj.showLabels) body += `<text x="${(padL + bw + 3).toFixed(1)}" y="${(by + barH * 0.7).toFixed(1)}" font-size="8.5" fill="${pal.fg}">${val}</text>`;
        });
      });
    } else {
      const allV = series.flatMap((s) => s.vals);
      const maxV = Math.max(1, ...allV, 0);
      for (let g = 0; g <= 4; g++) {
        const gy = padT + ph - (ph * g) / 4;
        body += `<line x1="${padL}" y1="${gy}" x2="${padL + pw}" y2="${gy}" stroke="${pal.grid}" stroke-width="1"/>`;
        body += `<text x="${padL - 4}" y="${gy + 3}" text-anchor="end" font-size="9" fill="#64748b">${Math.round((maxV * g) / 4)}</text>`;
      }
      const grpW = pw / Math.max(1, cats.length);
      if (chObj.type === 'line') {
        series.forEach((sr, si) => {
          const col = pal.colors[si % pal.colors.length];
          const pts = cats.map((_, ci) => {
            const px = padL + ci * grpW + grpW / 2;
            const val = Math.max(0, sr.vals[ci] || 0);
            const py = padT + ph - (val / maxV) * ph;
            return `${px.toFixed(1)},${py.toFixed(1)}`;
          });
          body += `<polyline class="ox-cline" fill="none" stroke="${col}" stroke-width="2.2" points="${pts.join(' ')}"/>`;
          cats.forEach((_, ci) => {
            const [px, py] = pts[ci].split(',');
            const val = Math.max(0, sr.vals[ci] || 0);
            body += `<circle class="ox-cpoint" data-v="${val}" cx="${px}" cy="${py}" r="3.4" fill="${col}" stroke="${pal.bg}" stroke-width="1"/>`;
            if (chObj.showLabels) body += `<text x="${px}" y="${(+py - 5).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${pal.fg}">${val}</text>`;
          });
        });
      } else {
        const barW = Math.max(4, (grpW * 0.68) / series.length);
        cats.forEach((_, ci) => {
          const gx = padL + ci * grpW;
          series.forEach((sr, si) => {
            const val = Math.max(0, sr.vals[ci] || 0);
            const bh = (val / maxV) * ph;
            const bx = gx + grpW * 0.16 + si * barW;
            const by = padT + ph - bh;
            body += `<rect class="ox-cbar" data-v="${val}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${Math.max(2, barW - 1.5).toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${pal.colors[si % pal.colors.length]}"/>`;
            if (chObj.showLabels) body += `<text x="${(bx + barW / 2).toFixed(1)}" y="${Math.max(padT + 8, by - 3).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${pal.fg}">${val}</text>`;
          });
        });
      }
      cats.forEach((cat, ci) => {
        const lx = padL + ci * grpW + grpW / 2;
        body += `<text x="${lx.toFixed(1)}" y="${padT + ph + 13}" text-anchor="middle" font-size="9" fill="${pal.fg}">${xesc(String(cat).slice(0, 8))}</text>`;
      });
    }

    if (chObj.showLegend) {
      const items = chObj.type === 'pie'
        ? cats.map((c, i) => ({ lbl: c, col: pal.colors[i % pal.colors.length] }))
        : series.map((s, i) => ({ lbl: s.name, col: pal.colors[i % pal.colors.length] }));
      const ly = H - 11;
      const step = Math.min(82, (W - 20) / Math.max(1, items.length));
      const startX = Math.max(10, (W - items.length * step) / 2);
      items.slice(0, 6).forEach((it, i) => {
        const ix = startX + i * step;
        body += `<rect class="ox-cleg" x="${ix.toFixed(1)}" y="${ly - 7}" width="8" height="8" rx="2" fill="${it.col}"/><text x="${(ix + 11).toFixed(1)}" y="${ly}" font-size="9" fill="${pal.fg}">${xesc(String(it.lbl).slice(0, 9))}</text>`;
      });
    }
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
  }

  /* ==================== Lossless OOXML Save (.xlsx Writer) ==================== */
  async function serializeXlsxPackage(wb) {
    const z = wb.zip;
    const xesc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    // Deduplicate style objects -> styles.xml
    const fonts = [];
    const fills = [{ none: true }, { gray: true }];
    const borders = [{ none: true }];
    const numFmts = [];
    const xfs = [];
    const styleKeyMap = new Map();

    const getOrAdd = (arr, item, eq) => {
      const idx = arr.findIndex((x) => eq(x, item));
      if (idx >= 0) return idx;
      arr.push(item);
      return arr.length - 1;
    };

    const registerStyle = (st) => {
      const s = st || defaultStyle();
      const key = JSON.stringify(s);
      if (styleKeyMap.has(key)) return styleKeyMap.get(key);
      const fId = getOrAdd(fonts, { name: s.fontName, sz: s.fontSize, b: s.bold, i: s.italic, u: s.underline, st: s.strike, c: s.color },
        (a, b) => a.name === b.name && a.sz === b.sz && a.b === b.b && a.i === b.i && a.u === b.u && a.st === b.st && a.c === b.c);
      const fillId = s.fill ? getOrAdd(fills, { c: s.fill }, (a, b) => a.c === b.c) : 0;
      const bdId = s.border ? getOrAdd(borders, { k: s.border }, (a, b) => a.k === b.k) : 0;
      let nfId = 0;
      if (s.numFmt && s.numFmt !== 'General') {
        const idx = numFmts.indexOf(s.numFmt);
        nfId = idx >= 0 ? 164 + idx : (numFmts.push(s.numFmt), 164 + numFmts.length - 1);
      }
      const xfId = xfs.length;
      xfs.push({ fId, fillId, bdId, nfId, h: s.hAlign, v: s.vAlign, wrap: s.wrap, indent: s.indent });
      styleKeyMap.set(key, xfId);
      return xfId;
    };
    registerStyle(defaultStyle());

    const ssList = [];
    const ssMap = new Map();
    const internStr = (str) => {
      const s = String(str);
      if (ssMap.has(s)) return ssMap.get(s);
      const idx = ssList.length;
      ssList.push(s);
      ssMap.set(s, idx);
      return idx;
    };

    // Build sheet XMLs & update workbook.xml / rels / Content_Types
    const ctXml = await (resolveZipFile(z, '[Content_Types].xml')?.async('string') || Promise.resolve(''));
    const relsXml = await (resolveZipFile(z, 'xl/_rels/workbook.xml.rels')?.async('string') || Promise.resolve(''));

    let wbSheetsXml = '';
    let relsExtra = '';
    const existingOverrides = new Set();

    for (const k of Object.keys(z.files)) {
      if (!z.files[k].dir && /^xl\/(drawings|charts)\//i.test(k)) z.remove(k);
    }
    let drawSeq = 0, chartSeq = 0;
    const chartOverrides = [];

    for (let idx = 0; idx < wb.sheets.length; idx++) {
      const sh = wb.sheets[idx];
      const sNum = idx + 1;
      sh.path = `xl/worksheets/sheet${sNum}.xml`;
      existingOverrides.add('/' + sh.path);
      wbSheetsXml += `<sheet name="${xesc(sh.name.slice(0, 31))}" sheetId="${sNum}"${sh.hidden ? ' state="hidden"' : ''} r:id="rId${sNum}"/>`;
      relsExtra += `<Relationship Id="rId${sNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sNum}.xml"/>`;

      // Rows sorted
      const byRow = new Map();
      for (const [rc, cell] of sh.cells.entries()) {
        const [r, c] = rc.split(',').map(Number);
        const stIdx = registerStyle(cell.style);
        const hasVal = cell.v !== '' && cell.v != null;
        if (!hasVal && !cell.f && stIdx === 0) continue;
        if (!byRow.has(r)) byRow.set(r, []);
        byRow.get(r).push({ c, cell, stIdx });
      }
      for (const r of sh.hiddenRows) if (!byRow.has(r)) byRow.set(r, []);
      for (const rStr of Object.keys(sh.rowHeights)) { const r = +rStr; if (!byRow.has(r)) byRow.set(r, []); }

      const colsArr = Object.keys(sh.colWidths).map(Number).sort((a, b) => a - b);
      for (const hc of sh.hiddenCols) if (!colsArr.includes(hc)) colsArr.push(hc);
      const colsXml = colsArr.length ? `<cols>${colsArr.map((c) => {
        const w = sh.colWidths[c] ? Math.max(2, +((sh.colWidths[c] - 8) / 7.5).toFixed(2)) : 10;
        return `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"${sh.hiddenCols.has(c) ? ' hidden="1"' : ''}/>`;
      }).join('')}</cols>` : '';

      for (const hr of (sh.hiddenRows || [])) if (!byRow.has(hr)) byRow.set(hr, []);
      const rowKeys = [...byRow.keys()].sort((a, b) => a - b);
      let rowsXml = '';
      for (const r of rowKeys) {
        const items = byRow.get(r).sort((a, b) => a.c - b.c);
        const htAttr = sh.rowHeights[r] ? ` ht="${(sh.rowHeights[r] / 1.45).toFixed(1)}" customHeight="1"` : '';
        const hidAttr = sh.hiddenRows.has(r) ? ' hidden="1"' : '';
        const cellsXml = items.map(({ c, cell, stIdx }) => {
          const ref = refStr(r, c);
          const sAttr = stIdx ? ` s="${stIdx}"` : '';
          const fXml = cell.f ? `<f>${xesc(cell.f.replace(/^=/, ''))}</f>` : '';
          let tAttr = '', vXml = '';
          if (typeof cell.v === 'boolean') {
            tAttr = ' t="b"';
            vXml = `<v>${cell.v ? 1 : 0}</v>`;
          } else if (typeof cell.v === 'number' && isFinite(cell.v)) {
            vXml = `<v>${cell.v}</v>`;
          } else if (cell.f && typeof cell.v === 'string' && cell.v.startsWith('#')) {
            tAttr = ' t="e"';
            vXml = `<v>${xesc(cell.v)}</v>`;
          } else if (cell.v !== '' && cell.v != null) {
            if (cell.f) {
              tAttr = ' t="str"';
              vXml = `<v>${xesc(cell.v)}</v>`;
            } else {
              tAttr = ' t="s"';
              vXml = `<v>${internStr(cell.v)}</v>`;
            }
          }
          return `<c r="${ref}"${sAttr}${tAttr}>${fXml}${vXml}</c>`;
        }).join('');
        rowsXml += `<row r="${r + 1}"${htAttr}${hidAttr}>${cellsXml}</row>`;
      }

      const freezeXml = (sh.freeze.r > 0 || sh.freeze.c > 0)
        ? `<pane${sh.freeze.c ? ` xSplit="${sh.freeze.c}"` : ''}${sh.freeze.r ? ` ySplit="${sh.freeze.r}"` : ''} topLeftCell="${refStr(sh.freeze.r, sh.freeze.c)}" state="frozen"/>`
        : '';
      const mergeXml = sh.merges.length
        ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${refStr(m.r1, m.c1)}:${refStr(m.r2, m.c2)}"/>`).join('')}</mergeCells>`
        : '';
      let afXml = '';
      if (sh.filterRange) {
        const baseC = parseRef(sh.filterRange.split(':')[0] || 'A1')?.c || 0;
        const fcEntries = Object.entries(sh.colFilters || {}).filter(([, flt]) => flt && (flt.numOp || flt.values));
        const fcXml = fcEntries.map(([absC, flt]) => {
          const cid = Math.max(0, (+absC) - baseC);
          if (flt.numOp === 'between') {
            return `<filterColumn colId="${cid}"><customFilters and="1"><customFilter operator="greaterThanOrEqual" val="${xesc(flt.v1)}"/><customFilter operator="lessThanOrEqual" val="${xesc(flt.v2)}"/></customFilters></filterColumn>`;
          }
          if (flt.numOp === 'gt' || flt.numOp === 'lt') {
            const op = flt.numOp === 'lt' ? 'lessThan' : 'greaterThan';
            return `<filterColumn colId="${cid}"><customFilters><customFilter operator="${op}" val="${xesc(flt.v1)}"/></customFilters></filterColumn>`;
          }
          const vals = [...(flt.values || [])];
          const hasBlank = vals.includes('(Blank)');
          const fItems = vals.filter((v) => v !== '(Blank)').map((v) => `<filter val="${xesc(v)}"/>`).join('');
          return `<filterColumn colId="${cid}"><filters${hasBlank ? ' blank="1"' : ''}>${fItems}</filters></filterColumn>`;
        }).join('');
        afXml = `<autoFilter ref="${xesc(sh.filterRange)}">${fcXml}</autoFilter>`;
      }
      let drawTag = '';
      const shRelKey = `xl/worksheets/_rels/sheet${sNum}.xml.rels`;
      if (sh.charts && sh.charts.length) {
        drawSeq++;
        const dPath = `xl/drawings/drawing${drawSeq}.xml`;
        chartOverrides.push({ pn: '/' + dPath, ct: 'application/vnd.openxmlformats-officedocument.drawing+xml' });
        let anchorsXml = '';
        let dRelsXml = '';
        sh.charts.forEach((chObj, ci) => {
          chartSeq++;
          const cPath = `xl/charts/chart${chartSeq}.xml`;
          chartOverrides.push({ pn: '/' + cPath, ct: 'application/vnd.openxmlformats-officedocument.chart+xml' });
          const rIdCh = `rId${ci + 1}`;
          dRelsXml += `<Relationship Id="${rIdCh}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartSeq}.xml"/>`;
          const fc = Math.max(0, Math.floor((chObj.x || 0) / 84)), fco = Math.round(((chObj.x || 0) % 84) * 9525);
          const fr = Math.max(0, Math.floor((chObj.y || 0) / 30)), fro = Math.round(((chObj.y || 0) % 30) * 9525);
          const x2 = (chObj.x || 0) + (chObj.w || 300), y2 = (chObj.y || 0) + (chObj.h || 210);
          const tc = Math.max(fc, Math.floor(x2 / 84)), tco = Math.round((x2 % 84) * 9525);
          const tr = Math.max(fr, Math.floor(y2 / 30)), tro = Math.round((y2 % 30) * 9525);
          anchorsXml += `<xdr:twoCellAnchor><xdr:from><xdr:col>${fc}</xdr:col><xdr:colOff>${fco}</xdr:colOff><xdr:row>${fr}</xdr:row><xdr:rowOff>${fro}</xdr:rowOff></xdr:from><xdr:to><xdr:col>${tc}</xdr:col><xdr:colOff>${tco}</xdr:colOff><xdr:row>${tr}</xdr:row><xdr:rowOff>${tro}</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${ci + 2}" name="Chart ${ci + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${rIdCh}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;

          const cData = extractChartData(sh, chObj);
          const catsPts = cData.cats.map((v, k) => `<c:pt idx="${k}"><c:v>${xesc(v)}</c:v></c:pt>`).join('');
          const serXml = cData.series.map((sr, si) => {
            const valPts = sr.vals.map((v, k) => `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`).join('');
            const txXml = sr.nameRef
              ? `<c:tx><c:strRef><c:f>${xesc(sr.nameRef)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${xesc(sr.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`
              : `<c:tx><c:v>${xesc(sr.name)}</c:v></c:tx>`;
            const catXml = cData.catRef
              ? `<c:cat><c:strRef><c:f>${xesc(cData.catRef)}</c:f><c:strCache><c:ptCount val="${cData.cats.length}"/>${catsPts}</c:strCache></c:strRef></c:cat>`
              : '';
            return `<c:ser><c:idx val="${si}"/><c:order val="${si}"/>${txXml}${catXml}<c:val><c:numRef><c:f>${xesc(sr.valRef)}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${sr.vals.length}"/>${valPts}</c:numCache></c:numRef></c:val></c:ser>`;
          }).join('');
          const dLblsXml = `<c:dLbls><c:showVal val="${chObj.showLabels ? 1 : 0}"/><c:showCatName val="0"/><c:showSerName val="0"/></c:dLbls>`;
          let plotXml = '';
          if (chObj.type === 'pie') {
            plotXml = `<c:pieChart>${serXml}${dLblsXml}</c:pieChart>`;
          } else if (chObj.type === 'line') {
            plotXml = `<c:lineChart><c:grouping val="standard"/>${serXml}${dLblsXml}<c:axId val="1"/><c:axId val="2"/></c:lineChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`;
          } else {
            plotXml = `<c:barChart><c:barDir val="${chObj.type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="clustered"/>${serXml}${dLblsXml}<c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>`;
          }
          const tXml = chObj.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${xesc(chObj.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : '';
          const legXml = chObj.showLegend ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>` : '';
          z.file(cPath, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart>${tXml}<c:plotArea>${plotXml}</c:plotArea>${legXml}</c:chart></c:chartSpace>`);
        });
        z.file(dPath, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchorsXml}</xdr:wsDr>`);
        z.file(`xl/drawings/_rels/drawing${drawSeq}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${dRelsXml}</Relationships>`);
        z.file(shRelKey, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdD1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawSeq}.xml"/></Relationships>`);
        drawTag = '<drawing r:id="rIdD1"/>';
      } else {
        z.remove(shRelKey);
      }
      const svAttrs = `${sh.showGrid ? '' : ' showGridLines="0"'}${sh.showHeaders ? '' : ' showRowColHeaders="0"'}`;

      z.file(sh.path, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"${svAttrs}>${freezeXml}</sheetView></sheetViews>
${colsXml}<sheetData>${rowsXml}</sheetData>${mergeXml}${afXml}${drawTag}</worksheet>`);
    }

    // Write sharedStrings.xml
    z.file('xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${ssList.length}" uniqueCount="${ssList.length}">
${ssList.map((s) => `<si><t xml:space="preserve">${xesc(s)}</t></si>`).join('')}</sst>`);

    // Write styles.xml
    const numFmtsXml = numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((c, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xesc(c)}"/>`).join('')}</numFmts>` : '';
    const fontsXml = `<fonts count="${fonts.length}">${fonts.map((f) => `<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}${f.u ? '<u/>' : ''}${f.st ? '<strike/>' : ''}<sz val="${f.sz}"/><color rgb="FF${f.c.replace('#', '').toUpperCase()}"/><name val="${xesc(f.name)}"/></font>`).join('')}</fonts>`;
    const fillsXml = `<fills count="${fills.length}">${fills.map((fl) => fl.none ? '<fill><patternFill patternType="none"/></fill>' : fl.gray ? '<fill><patternFill patternType="gray125"/></fill>' : `<fill><patternFill patternType="solid"><fgColor rgb="FF${fl.c.replace('#', '').toUpperCase()}"/></patternFill></fill>`).join('')}</fills>`;
    const bordersXml = `<borders count="${borders.length}">${borders.map((bd) => bd.none ? '<border><left/><right/><top/><bottom/><diagonal/></border>' : `<border>${['left', 'right', 'top', 'bottom'].map((s) => `<${s} style="${bd.k === 'thick' ? 'medium' : 'thin'}"><color rgb="FF334155"/></${s}>`).join('')}<diagonal/></border>`).join('')}</borders>`;
    const xfsXml = `<cellXfs count="${xfs.length}">${xfs.map((x) => {
      const al = (x.h || x.v || x.wrap || x.indent) ? `<alignment${x.h ? ` horizontal="${x.h}"` : ''}${x.v ? ` vertical="${x.v}"` : ''}${x.wrap ? ' wrapText="1"' : ''}${x.indent ? ` indent="${x.indent}"` : ''}/>` : '';
      return `<xf numFmtId="${x.nfId}" fontId="${x.fId}" fillId="${x.fillId}" borderId="${x.bdId}" xfId="0"${x.fId ? ' applyFont="1"' : ''}${x.fillId ? ' applyFill="1"' : ''}${x.bdId ? ' applyBorder="1"' : ''}${al ? ' applyAlignment="1"' : ''}>${al}</xf>`;
    }).join('')}</cellXfs>`;

    z.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmtsXml}${fontsXml}${fillsXml}${bordersXml}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${xfsXml}</styleSheet>`);

    // Update xl/workbook.xml & rels preserving untouched non-sheet relationships
    const relsDoc = relsXml ? xmlParse(relsXml) : null;
    const preservedRels = relsDoc
      ? deep(relsDoc.documentElement, 'Relationship')
        .filter((r) => !/worksheet$/i.test(r.getAttribute('Type') || '') && !/styles|sharedStrings/i.test(r.getAttribute('Type') || ''))
        .map((r, i) => `<Relationship Id="rId${wb.sheets.length + 10 + i}" Type="${xesc(r.getAttribute('Type'))}" Target="${xesc(r.getAttribute('Target'))}"/>`).join('')
      : '';
    const baseN = wb.sheets.length;
    z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsExtra}
<Relationship Id="rId${baseN + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId${baseN + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
${preservedRels}</Relationships>`);

    z.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheetsXml}</sheets></workbook>`);

    if (ctXml) {
      const ctDoc = xmlParse(ctXml);
      if (ctDoc) {
        const root = ctDoc.documentElement;
        ch(root, 'Override').filter((o) => /^\/xl\/(drawings|charts)\//i.test(o.getAttribute('PartName') || '')).forEach((o) => o.remove());
        const hasPart = (pn) => ch(root, 'Override').some((o) => o.getAttribute('PartName') === pn);
        for (const pn of [...existingOverrides, '/xl/styles.xml', '/xl/sharedStrings.xml', '/xl/workbook.xml']) {
          if (!hasPart(pn)) {
            const ov = ctDoc.createElement('Override');
            ov.setAttribute('PartName', pn);
            ov.setAttribute('ContentType', pn.includes('worksheets/')
              ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'
              : pn.includes('styles') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml'
                : pn.includes('sharedStrings') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml'
                  : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml');
            root.appendChild(ov);
          }
        }
        for (const { pn, ct } of chartOverrides) {
          const ov = ctDoc.createElement('Override');
          ov.setAttribute('PartName', pn);
          ov.setAttribute('ContentType', ct);
          root.appendChild(ov);
        }
        z.file('[Content_Types].xml', new XMLSerializer().serializeToString(ctDoc));
      }
    }

    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  }

  /* ==================== Excel Editor UI & Interaction ==================== */
  function ensureExcelCss() {
    if (document.getElementById('oe-xls-css')) return;
    const st = document.createElement('style');
    st.id = 'oe-xls-css';
    st.textContent = `
      .ox-sbar{flex:none;height:38px;background:#1c1d20;border-bottom:1px solid #2b2d33;display:flex;align-items:center;gap:6px;padding:0 10px}
      .ox-stab{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:8px;background:#26272b;border:1px solid #353740;color:#fff;font-size:13px;font-weight:700;cursor:pointer}
      .ox-stab i{width:8px;height:8px;border-radius:50%;background:#16a34a}
      .ox-main{position:relative;flex:1;min-height:0;display:flex;flex-direction:column;background:#ffffff}
      .ox-grid-cv{position:absolute;left:0;top:0;pointer-events:none;z-index:0}
      .ox-gridwrap{position:relative;flex:1;min-height:0;overflow:auto;background:transparent;color:#111111;touch-action:pan-x pan-y;-webkit-tap-highlight-color:transparent;z-index:1}
      .ox-gridspacer{position:relative;min-width:100%;min-height:100%}
      .ox-sel-clip{position:absolute;left:0;top:0;right:0;bottom:0;overflow:hidden;pointer-events:none;z-index:4}
      .ox-selbox{position:absolute;border:2px solid #16a34a;background:rgba(22,163,74,.09);pointer-events:none;z-index:7;box-sizing:border-box}
      .ox-selbox.filltgt{border:2px dashed #16a34a;background:rgba(22,163,74,.14)}
      .ox-handle{position:absolute;width:10px;height:10px;border-radius:50%;background:#16a34a;border:2px solid #fff;pointer-events:auto;touch-action:none;box-shadow:0 1px 4px rgba(0,0,0,.38);box-sizing:border-box}
      .ox-handle.tl{left:-6px;top:-6px}
      .ox-handle.br{right:-6px;bottom:-6px}
      .ox-farrow{position:absolute;width:28px;height:28px;border-radius:50%;background:#16a34a;color:#fff;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);display:grid;place-items:center;font-size:13px;font-weight:900;pointer-events:auto;touch-action:none;cursor:grab;z-index:11}
      .ox-farrow.up{left:50%;top:-15px;transform:translateX(-50%)}
      .ox-farrow.down{left:50%;bottom:-15px;transform:translateX(-50%)}
      .ox-farrow.left{top:50%;left:-15px;transform:translateY(-50%)}
      .ox-farrow.right{top:50%;right:-15px;transform:translateY(-50%)}
      .ox-fill-touch{position:fixed;width:44px;height:44px;border-radius:50%;background:rgba(22,163,74,.28);border:2px solid #16a34a;pointer-events:none;transform:translate(-50%,-50%);z-index:45;display:none}
      .ox-fill-pop{position:fixed;z-index:44;background:#1f2026;border:1px solid #353844;border-radius:12px;box-shadow:0 10px 26px rgba(0,0,0,.6);padding:6px;display:flex;flex-direction:column;gap:4px;min-width:190px}
      .ox-fill-pop button{border:0;background:#2a2c35;color:#f3f4f6;border-radius:8px;padding:9px 12px;font-size:13px;font-weight:700;text-align:left;cursor:pointer}
      .ox-fill-pop button:active{background:#16a34a;color:#fff}
      .ox-ctx{position:fixed;z-index:38;background:rgba(26,27,32,.97);border:1px solid #363945;border-radius:14px;box-shadow:0 10px 28px rgba(0,0,0,.62);padding:6px;width:min(336px,94vw);display:grid;grid-template-columns:repeat(5,1fr);gap:4px}
      .ox-ctx button{border:0;background:transparent;color:#f3f4f6;font-size:10.5px;font-weight:600;padding:7px 2px;border-radius:9px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;cursor:pointer;line-height:1.15;text-align:center}
      .ox-ctx button svg{width:17px;height:17px}
      .ox-ctx button:active{background:rgba(255,255,255,.14)}
      .ox-ctx button.dim{opacity:.35;pointer-events:none}
      .ox-fbar{flex:none;background:#1c1d20;border-bottom:1px solid #2b2d33;z-index:20;padding:5px 8px;display:flex;flex-direction:column;gap:5px}
      .ox-frow{display:flex;align-items:center;gap:6px}
      .ox-fref{min-width:46px;height:32px;border-radius:8px;background:#26272b;color:#86efac;display:grid;place-items:center;font-size:12px;font-weight:800;padding:0 6px}
      .ox-finp{flex:1;min-width:0;min-height:32px;border-radius:9px;border:1px solid #383a44;background:#111216;color:#fff;padding:4px 10px;font-size:13.5px;outline:none}
      .ox-finp:focus{border-color:#16a34a}
      .ox-fok{width:34px;height:32px;border-radius:9px;border:0;background:#16a34a;color:#fff;font-weight:800;cursor:pointer;display:none}
      .ox-fbar.on .ox-fok{display:block}
      .ox-ac{display:none;gap:5px;overflow-x:auto;padding:2px 0;scrollbar-width:none}
      .ox-ac.on{display:flex}
      .ox-ac button{border:1px solid #353844;background:#252730;color:#86efac;border-radius:8px;padding:4px 9px;font-size:11.5px;font-weight:800;white-space:nowrap;cursor:pointer}
      .ox-krow{display:none;grid-template-columns:repeat(6,1fr);gap:4px}
      .ox-fbar.on .ox-krow{display:grid}
      .ox-kbtn{height:30px;border-radius:7px;border:0;background:#26272b;color:#e5e7eb;font-size:12px;font-weight:700;cursor:pointer}
      .ox-kbtn:active{background:#34363f}
      .ox-flt-btn{position:absolute;width:18px;height:18px;border-radius:4px;border:1px solid #cbd5e1;background:#f1f5f9;color:#334155;font-size:10px;line-height:1;display:grid;place-items:center;padding:0;cursor:pointer;z-index:9;pointer-events:auto}
      .ox-flt-btn.on{background:#16a34a;border-color:#15803d;color:#fff}
      .ox-flist{max-height:220px;overflow-y:auto;border:1px solid #2e313a;border-radius:10px;background:#16171b;padding:4px;display:flex;flex-direction:column;gap:2px}
      .ox-fitem{display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:7px;color:#e5e7eb;font-size:13px;cursor:pointer}
      .ox-fitem:hover{background:#24262e}
      .ox-fitem input{accent-color:#16a34a;width:16px;height:16px}
      .ox-fitem span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ox-fitem small{color:#9ca3af;font-size:11px}
      .ox-fnum{display:flex;flex-direction:column;gap:6px;background:#1c1d22;border:1px solid #2e313a;border-radius:10px;padding:8px;margin-bottom:8px}
      .ox-fin{width:100%;box-sizing:border-box;background:#111216;border:1px solid #353844;border-radius:8px;color:#fff;padding:7px 10px;font-size:13px;outline:none}
      .ox-sort-dirs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}
      .ox-sort-dir{padding:10px;border-radius:10px;border:1px solid #353844;background:#23252d;color:#e5e7eb;font-size:13px;font-weight:700;cursor:pointer}
      .ox-sort-dir.on{background:#16a34a;border-color:#15803d;color:#fff}
      .ox-chart-box{position:absolute;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.22);border:1px solid #cbd5e1;background:#fff;z-index:10;box-sizing:border-box;touch-action:none;cursor:move;user-select:none}
      .ox-chart-box.sel{outline:2.5px solid #16a34a;outline-offset:1px;z-index:12}
      .ox-ch-hd{display:none;position:absolute;width:11px;height:11px;border-radius:50%;background:#16a34a;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);touch-action:none;z-index:14}
      .ox-chart-box.sel .ox-ch-hd{display:block}
      .ox-ch-hd.tl{left:-6px;top:-6px;cursor:nwse-resize}.ox-ch-hd.tr{right:-6px;top:-6px;cursor:nesw-resize}
      .ox-ch-hd.bl{left:-6px;bottom:-6px;cursor:nesw-resize}.ox-ch-hd.br{right:-6px;bottom:-6px;cursor:nwse-resize}
      .ox-ch-bar{display:none;position:absolute;right:4px;top:-30px;gap:4px;background:rgba(24,25,30,.95);border:1px solid #353844;border-radius:8px;padding:3px 5px;z-index:15}
      .ox-chart-box.sel .ox-ch-bar{display:flex}
      .ox-ch-bar button{border:0;background:#2b2d37;color:#fff;font-size:11px;font-weight:700;border-radius:6px;padding:3px 8px;cursor:pointer}
      .ox-ch-bar button.dan{color:#f87171}
      .ox-ch-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;padding:4px}
      .ox-ch-pick{border:1px solid #353844;background:#20222a;border-radius:12px;padding:8px;display:flex;flex-direction:column;gap:6px;align-items:center;color:#f3f4f6;cursor:pointer}
      .ox-ch-pick:active,.ox-ch-pick:hover{border-color:#16a34a;background:#1e2b24}
      /* M1 Excel Grid Viewer Styles */
      .xlv-root{position:relative;flex:1;min-height:0;width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden;background:var(--bg,#0f1218);overscroll-behavior:none}
      .xlv-shtbar{position:fixed;left:0;right:0;top:calc(54px + var(--sat,0px));height:38px;background:#14171f;border-bottom:1px solid rgba(255,255,255,.1);display:flex;align-items:center;gap:6px;padding:0 10px;z-index:18;transition:transform .2s cubic-bezier(.22,1,.36,1),opacity .18s ease;will-change:transform,opacity}
      #docpv.has-ws-tabs .xlv-shtbar{top:calc(96px + var(--sat,0px))}
      #docpv.bars-hid .xlv-shtbar{transform:translate3d(0,calc(-100% - 200px - var(--sat,0px)),0);opacity:0;pointer-events:none}
      .xlv-shbtn{display:inline-flex;align-items:center;gap:6px;background:transparent;border:0;color:#2dd4bf;font-size:13.5px;font-weight:800;padding:4px 6px;border-radius:8px;cursor:pointer;max-width:58vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .xlv-shbtn:active{background:rgba(255,255,255,.08)}
      .xlv-shdots{width:28px;height:28px;border-radius:8px;border:0;background:rgba(255,255,255,.07);color:#cbd5e1;font-weight:900;font-size:15px;display:grid;place-items:center;cursor:pointer;flex:none}
      .xlv-vp{position:relative;z-index:2;flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;background:transparent;touch-action:pan-x pan-y;overscroll-behavior:none;user-select:none;padding-top:0!important;box-sizing:border-box}
      .xlv-top-sp{display:none;height:0}
      .xlv-cv-box{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1}
      .xlv-cv{display:block;pointer-events:none}
      .xlv-sp{position:relative;min-width:100%;min-height:100%;background:transparent}
      .xlv-hbar{position:fixed;left:8px;right:26px;bottom:calc(68px + var(--oe-nav-sab,0px));height:4px;border-radius:99px;background:rgba(148,163,184,.16);z-index:20;pointer-events:none;opacity:0;transition:opacity .18s ease}
      .xlv-hbar.vis{opacity:1}
      #docpv.bars-hid .xlv-hbar{bottom:calc(8px + var(--oe-nav-sab,0px))}
      .xlv-hthumb{position:absolute;top:0;left:0;height:100%;min-width:28px;border-radius:99px;background:rgba(148,163,184,.65);will-change:transform,width}
      .xlv-sel-ovl{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:4}
      .xlv-modal-bd{position:fixed;inset:0;background:rgba(0,0,0,.58);z-index:85;display:flex;align-items:flex-end;justify-content:center;padding:10px}
      .xlv-modal{width:min(460px,100%);background:#1c1e24;color:#f3f4f6;border-radius:20px;border:1px solid rgba(255,255,255,.09);padding:16px 16px calc(16px + env(safe-area-inset-bottom,0px));box-shadow:0 -10px 36px rgba(0,0,0,.6);max-height:82vh;display:flex;flex-direction:column;gap:10px}
      .xlv-modal h3{margin:0;text-align:center;font-size:16px;font-weight:800;color:#fff}
      .xlv-mopt{width:100%;padding:13px 14px;border-radius:12px;border:0;background:#262932;color:#f3f4f6;font-size:14.5px;font-weight:700;text-align:center;cursor:pointer}
      .xlv-mopt:active{background:#2f6bff;color:#fff}
      .xlv-mopt.pri{color:#60a5fa}
      .xlv-mopt.dan{color:#f87171}
      .xlv-fchk-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:48px;padding:10px 10px;border-radius:10px;cursor:pointer;font-size:13.5px;color:#e5e7eb;box-sizing:border-box}
      .xlv-fchk-row:active{background:#252832}
      .xlv-fchk-row.sa{color:#60a5fa;font-weight:700;border-bottom:1px solid rgba(255,255,255,.08);border-radius:0;padding-bottom:12px}
      .xlv-circ{width:20px;height:20px;border-radius:50%;border:2px solid #64748b;display:grid;place-items:center;flex:none;transition:background .12s,border-color .12s}
      .xlv-circ.on,.xlv-circ.indet{background:#2f6bff;border-color:#2f6bff}
      .xlv-circ.on::after{content:'✓';color:#fff;font-size:12px;font-weight:900;line-height:1}
      .xlv-circ.indet::after{content:'—';color:#fff;font-size:11px;font-weight:900;line-height:1}
      .xlv-fbtns{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:4px}
      .xlv-fbtns button{min-height:48px;padding:12px;border-radius:12px;border:0;font-size:14px;font-weight:800;cursor:pointer}
      .xlv-fbtns button:disabled{opacity:.42;cursor:not-allowed}
      .xlv-proj-bar{position:fixed;left:12px;right:12px;top:calc(10px + var(--sat,0px));display:flex;align-items:center;justify-content:space-between;gap:8px;z-index:80;pointer-events:auto}
      .xlv-proj-bar button{background:rgba(15,23,42,.88);color:#fff;border:1px solid rgba(255,255,255,.16);border-radius:99px;padding:8px 14px;font-size:12.5px;font-weight:800;cursor:pointer}
    `;
    document.head.appendChild(st);
  }

  /* ==================== Shared Grid Core & M1 Viewer ==================== */
  function findSlotCore(arr, maxIdx, pos) {
    let lo = 0, hi = maxIdx;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pos < arr[mid]) hi = mid - 1;
      else if (pos >= arr[mid + 1]) lo = mid + 1;
      else return mid;
    }
    let idx = Math.max(0, Math.min(maxIdx, lo));
    while (idx > 0 && arr[idx + 1] <= arr[idx]) idx--;
    return idx;
  }

  function getMergeMapsCore(sh) {
    const mSig = sh.merges.length ? sh.merges.map((m) => `${m.r1},${m.c1}:${m.r2},${m.c2}`).join(';') : '';
    if (sh._mCache && sh._mCache.sig === mSig) return sh._mCache;
    const mergedSkip = new Set();
    const mergeOrigin = new Map();
    const cellToMerge = new Map();
    for (const m of sh.merges) {
      mergeOrigin.set(`${m.r1},${m.c1}`, m);
      for (let rr = m.r1; rr <= m.r2; rr++) {
        for (let cc = m.c1; cc <= m.c2; cc++) {
          const kk = `${rr},${cc}`;
          cellToMerge.set(kk, m);
          if (rr !== m.r1 || cc !== m.c1) mergedSkip.add(kk);
        }
      }
    }
    sh._mCache = { sig: mSig, mergedSkip, mergeOrigin, cellToMerge };
    return sh._mCache;
  }

  function parseFilterBoundsCore(sh) {
    if (!sh.filterRange) return null;
    const fp = sh.filterRange.split(':');
    const fp1 = parseRef(fp[0] || 'A1'), fp2 = parseRef(fp[1] || fp[0] || 'A1');
    if (!fp1 || !fp2) return null;
    return { r1: fp1.r, c1: Math.min(fp1.c, fp2.c), r2: Math.max(fp1.r, fp2.r), c2: Math.max(fp1.c, fp2.c) };
  }

  function getCellDispTextCore(cell) {
    return (cell && cell.v !== '' && cell.v != null ? formatValue(cell.v, cell.style?.numFmt) : '(Blank)');
  }

  function applyColFiltersCore(sh) {
    sh.hiddenRows.clear();
    const b = parseFilterBoundsCore(sh);
    if (!b || !sh.colFilters) return;
    const active = Object.entries(sh.colFilters).filter(([, flt]) => flt && (flt.numOp || flt.values));
    if (!active.length) return;
    let lastDataR = b.r1;
    for (const rc of sh.cells.keys()) {
      const [rr, cc] = rc.split(',').map(Number);
      if (rr > b.r1 && rr <= Math.max(b.r2, sh.maxR) && cc >= b.c1 && cc <= b.c2) lastDataR = Math.max(lastDataR, rr);
    }
    const endR = Math.min(b.r2, lastDataR);
    for (let r = b.r1 + 1; r <= endR; r++) {
      let ok = true;
      for (const [cStr, flt] of active) {
        const c = +cStr;
        const cell = sh.cells.get(`${r},${c}`);
        if (flt.numOp) {
          const rawV = cell ? cell.v : '';
          const numV = typeof rawV === 'number' ? rawV : (typeof rawV === 'string' && rawV.trim() !== '' && !isNaN(+rawV) ? +rawV : NaN);
          const v1 = parseFloat(flt.v1), v2 = parseFloat(flt.v2);
          if (isNaN(numV)) { ok = false; break; }
          if (flt.numOp === 'gt' && !(numV > v1)) { ok = false; break; }
          if (flt.numOp === 'lt' && !(numV < v1)) { ok = false; break; }
          if (flt.numOp === 'between' && !(numV >= Math.min(v1, v2) && numV <= Math.max(v1, v2))) { ok = false; break; }
        } else if (flt.values) {
          if (!flt.values.has(getCellDispTextCore(cell))) { ok = false; break; }
        }
      }
      if (!ok) sh.hiddenRows.add(r);
    }
  }

  function workbookFromRows(sheetMap) {
    const sheets = [];
    let idx = 1;
    for (const [sName, rows] of Object.entries(sheetMap || {})) {
      const cells = new Map();
      let maxR = Math.max(39, (rows ? rows.length : 0) + 2);
      let maxC = 11;
      const colWidths = {};
      (rows || []).forEach((row, r) => {
        (row || []).forEach((v, c) => {
          maxC = Math.max(maxC, c);
          if (v === '' || v == null) return;
          const st = defaultStyle();
          if (r === 0) { st.bold = true; st.fill = '#dbeafe'; }
          cells.set(`${r},${c}`, { raw: String(v), v, f: '', style: st });
          const approx = Math.min(260, Math.max(76, String(v).length * 7.5 + 16));
          if (!colWidths[c] || approx > colWidths[c]) colWidths[c] = Math.round(approx);
        });
      });
      sheets.push({
        name: sName || `Sheet ${idx}`, path: `xl/worksheets/sheet${idx}.xml`, hidden: false, tabColor: '',
        cells, colWidths, rowHeights: {}, hiddenCols: new Set(), hiddenRows: new Set(),
        merges: [], freeze: { r: 0, c: 0 }, showGrid: true, showHeaders: true,
        filterRange: null, colFilters: {}, charts: [], protectedPw: '', condRules: [], maxR, maxC
      });
      idx++;
    }
    return { zip: null, sheets, namedRanges: {} };
  }

  function drawSheetToCanvasCore(gridCv, gridCtx, sh, opts) {
    if (!gridCv || !gridCtx) return;
    const {
      colX, rowY, sl, stp, vw, vh, zoom, sr1, sr2, sc1, sc2,
      selR1, selC1, highlightCross, findSet, curFindKey, filterMetaGrid, mergeMeta, rw, ch,
      topOff = 0, themeBg = null, tileCache = null, lodActive = false, dataVer = 0, skipTileCache = false
    } = opts;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const cwPx = Math.max(1, Math.round(vw * dpr));
    const chPx = Math.max(1, Math.round(vh * dpr));
    if (gridCv.width !== cwPx || gridCv.height !== chPx) {
      gridCv.width = cwPx;
      gridCv.height = chPx;
      gridCv.style.width = vw + 'px';
      gridCv.style.height = vh + 'px';
    }
    const ctx = gridCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const isLightTheme = document.documentElement.dataset.theme === 'light';
    ctx.fillStyle = themeBg || (isLightTheme ? '#f4f4f7' : '#0f1218');
    ctx.fillRect(0, 0, vw, topOff > 0 ? topOff : vh);
    if (topOff < vh) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, topOff, vw, vh - topOff);
    }

    const { mergedSkip, mergeOrigin } = mergeMeta;
    const fzR = Math.max(0, Math.min(sh.maxR + 1, (sh.freeze && sh.freeze.r) || 0));
    const fzC = Math.max(0, Math.min(sh.maxC + 1, (sh.freeze && sh.freeze.c) || 0));
    const fzW = fzC > 0 ? Math.max(0, Math.min(vw - rw, (colX[fzC] || rw) - rw)) : 0;
    const fzH = fzR > 0 ? Math.max(0, Math.min(Math.max(0, vh - topOff - ch), (rowY[fzR] || ch) - ch)) : 0;

    // Fast tile-agnostic cell range painter: batches all fills, single-path gridlines, and text (or LOD bars at <42% zoom)
    const drawCellsFast = (tCtx, rStart, rEnd, cStart, cEnd, offX, offY, rx, ry, rwBox, rhBox, isLod) => {
      const contentW = Math.min(rwBox, Math.max(0, colX[cEnd + 1] - offX - rx));
      const contentH = Math.min(rhBox, Math.max(0, topOff + rowY[rEnd + 1] - offY - ry));
      if (contentW <= 0 || contentH <= 0) return;
      tCtx.fillStyle = '#ffffff';
      tCtx.fillRect(rx, ry, contentW, contentH);

      const drawnMerges = new Set();
      const mergedRectsToCover = [];
      const cellsToDraw = [];
      for (let r = rStart; r <= rEnd; r++) {
        const hBase = rowY[r + 1] - rowY[r];
        if (hBase <= 0) continue;
        for (let c = cStart; c <= cEnd; c++) {
          const k = `${r},${c}`;
          let mr = r, mc = c, w, h, mSpan = null;
          if (mergedSkip.has(k)) {
            const m = mergeMeta.cellToMerge.get(k);
            if (!m || (m.r1 >= rStart && m.c1 >= cStart)) continue;
            const mk = `${m.r1},${m.c1}`;
            if (drawnMerges.has(mk)) continue;
            drawnMerges.add(mk);
            mr = m.r1; mc = m.c1;
            w = colX[m.c2 + 1] - colX[m.c1];
            h = rowY[m.r2 + 1] - rowY[m.r1];
            mSpan = m;
          } else {
            const m = mergeOrigin.get(k);
            w = m ? (colX[m.c2 + 1] - colX[m.c1]) : (colX[c + 1] - colX[c]);
            h = m ? (rowY[m.r2 + 1] - rowY[m.r1]) : hBase;
            if (m) { drawnMerges.add(k); mSpan = m; }
          }
          if (w <= 0 || h <= 0) continue;
          const x = colX[mc] - offX;
          const y = topOff + rowY[mr] - offY;
          const ck = `${mr},${mc}`;
          const cell = sh.cells.get(ck);
          const st = cell ? cell.style : defaultStyle();
          const bg = ck === curFindKey ? '#fed7aa' : (findSet && findSet.has(ck) ? '#fef08a' : (st.fill || (highlightCross && (mr === selR1 || mc === selC1) ? '#f0fdf4' : '')));
          if (bg) {
            tCtx.fillStyle = bg;
            tCtx.fillRect(x, y, w, h);
          }
          if (mSpan && (mSpan.r2 > mSpan.r1 || mSpan.c2 > mSpan.c1)) {
            mergedRectsToCover.push({ x, y, w, h, bg: bg || '#ffffff' });
          }
          if (cell || st.border || ck === curFindKey) {
            cellsToDraw.push({ mr, mc, ck, x, y, w, h, cell, st });
          }
        }
      }

      // Batch ALL gridlines in ONE single stroke call per tile/region
      if (sh.showGrid) {
        tCtx.strokeStyle = '#e2e8f0';
        tCtx.lineWidth = 1;
        tCtx.beginPath();
        const xEnd = rx + contentW, yEnd = ry + contentH;
        for (let r = rStart; r <= rEnd; r++) {
          const ly = topOff + rowY[r + 1] - offY - 0.5;
          if (ly >= ry && ly <= yEnd) { tCtx.moveTo(rx, ly); tCtx.lineTo(xEnd, ly); }
        }
        for (let c = cStart; c <= cEnd; c++) {
          const lx = colX[c + 1] - offX - 0.5;
          if (lx >= rx && lx <= xEnd) { tCtx.moveTo(lx, ry); tCtx.lineTo(lx, yEnd); }
        }
        tCtx.stroke();
        // Paint merged cell interiors over gridlines while keeping outer cell boundary intact
        for (let mi = 0; mi < mergedRectsToCover.length; mi++) {
          const m = mergedRectsToCover[mi];
          const mx0 = Math.max(rx, m.x + 0.5), my0 = Math.max(ry, m.y + 0.5);
          const mx1 = Math.min(xEnd, m.x + m.w - 1), my1 = Math.min(yEnd, m.y + m.h - 1);
          if (mx1 > mx0 && my1 > my0) {
            tCtx.fillStyle = m.bg;
            tCtx.fillRect(mx0, my0, mx1 - mx0, my1 - my0);
          }
        }
      }

      let lastFont = '', lastFill = '', lastAlign = '';
      if (isLod || cellsToDraw.length > 2600) {
        // LOD (<42% zoom during scroll): skip glyph shaping completely, paint proportional ink bars + custom borders
        for (let i = 0; i < cellsToDraw.length; i++) {
          const it = cellsToDraw[i];
          const { x, y, w, h, cell, st, ck } = it;
          if (st.border === 'thick') {
            tCtx.strokeStyle = '#334155'; tCtx.lineWidth = 2;
            tCtx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
          } else if (st.border === 'all') {
            tCtx.strokeStyle = '#475569'; tCtx.lineWidth = 1;
            tCtx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
          }
          if (ck === curFindKey) {
            tCtx.strokeStyle = '#ea580c'; tCtx.lineWidth = 2;
            tCtx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
          }
          if (cell && cell.v !== '' && cell.v != null) {
            const innerW = Math.max(0, w - 4);
            if (innerW > 2) {
              const sLen = String(cell.v).length;
              const barH = Math.max(2, Math.min(5, Math.round(h * 0.32)));
              const barW = Math.min(innerW, Math.max(4, Math.round(sLen * Math.max(2.2, 5.5 * zoom))));
              const isNum = typeof cell.v === 'number';
              const hal = st.hAlign || (isNum ? 'right' : 'left');
              const bx = hal === 'right' ? (x + w - 2 - barW) : (hal === 'center' ? (x + (w - barW) * 0.5) : (x + 2));
              const fillC = st.color || '#334155';
              if (fillC !== lastFill) { tCtx.fillStyle = fillC; lastFill = fillC; }
              tCtx.globalAlpha = 0.68;
              tCtx.fillRect(bx, y + (h - barH) * 0.5, barW, barH);
              tCtx.globalAlpha = 1;
            }
          }
        }
        return;
      }

      tCtx.textBaseline = 'middle';
      for (let i = 0; i < cellsToDraw.length; i++) {
        const it = cellsToDraw[i];
        const { mr, mc, ck, x, y, w, h, cell, st } = it;
        if (st.border === 'thick') {
          tCtx.strokeStyle = '#334155'; tCtx.lineWidth = 2;
          tCtx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
        } else if (st.border === 'all') {
          tCtx.strokeStyle = '#475569'; tCtx.lineWidth = 1;
          tCtx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
        }
        if (ck === curFindKey) {
          tCtx.strokeStyle = '#ea580c'; tCtx.lineWidth = 2;
          tCtx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
        }
        const val = cell ? formatValue(cell.v, st.numFmt) : '';
        if (val === '') continue;
        const isNum = cell && typeof cell.v === 'number';
        const hasFltBtn = !!(filterMetaGrid && mr === filterMetaGrid.r && mc >= filterMetaGrid.c1 && mc <= filterMetaGrid.c2);
        const fsz = Math.max(6, Math.round((st.fontSize || 11) * zoom));
        const padR = hasFltBtn ? 22 : 4;
        const padL = 4;
        const innerW = Math.max(0, w - padL - padR);
        if (innerW <= 2) continue;

        const fontStr = `${st.italic ? 'italic ' : ''}${st.bold ? 700 : 400} ${fsz}px "NotoSans", system-ui, sans-serif`;
        const fillStr = st.color || '#111111';
        const hal = st.hAlign || (isNum ? 'right' : 'left');
        const alignStr = hal === 'center' ? 'center' : (hal === 'right' ? 'right' : 'left');
        const needClip = st.wrap || (val.length * fsz * 0.62 > innerW);

        if (needClip) {
          tCtx.save();
          tCtx.beginPath();
          tCtx.rect(x + padL, y + 1, innerW, Math.max(0, h - 2));
          tCtx.clip();
        }
        if (fontStr !== lastFont) { tCtx.font = fontStr; lastFont = fontStr; }
        if (fillStr !== lastFill) { tCtx.fillStyle = fillStr; lastFill = fillStr; }
        if (alignStr !== lastAlign) { tCtx.textAlign = alignStr; lastAlign = alignStr; }
        const tx = hal === 'center' ? (x + padL + innerW * 0.5) : (hal === 'right' ? (x + w - padR) : (x + padL));
        if (st.wrap) {
          const rawLines = String(val).split('\n');
          const lines = [];
          for (const rl of rawLines) {
            const words = rl.split(/(\s+)/);
            let curLine = '';
            for (const wd of words) {
              const cand = curLine + wd;
              if (curLine && tCtx.measureText(cand).width > innerW) {
                lines.push(curLine.trimEnd());
                curLine = wd.trimStart();
              } else {
                curLine = cand;
              }
            }
            lines.push(curLine);
          }
          const lh = fsz * 1.22;
          const startY = y + h * 0.5 - ((lines.length - 1) * lh) * 0.5;
          for (let li = 0; li < lines.length; li++) tCtx.fillText(lines[li], tx, startY + li * lh);
        } else {
          const ty = y + h * 0.5;
          tCtx.fillText(val, tx, ty);
          if (st.underline || st.strike) {
            const tw = Math.min(innerW, tCtx.measureText(val).width);
            const lx0 = hal === 'center' ? tx - tw * 0.5 : (hal === 'right' ? tx - tw : tx);
            tCtx.strokeStyle = fillStr;
            tCtx.lineWidth = Math.max(1, fsz * 0.08);
            if (st.underline) {
              tCtx.beginPath(); tCtx.moveTo(lx0, ty + fsz * 0.45); tCtx.lineTo(lx0 + tw, ty + fsz * 0.45); tCtx.stroke();
            }
            if (st.strike) {
              tCtx.beginPath(); tCtx.moveTo(lx0, ty); tCtx.lineTo(lx0 + tw, ty); tCtx.stroke();
            }
          }
        }
        if (needClip) {
          tCtx.restore();
          lastFont = ''; lastFill = ''; lastAlign = '';
        }
      }
    };

    const drawRegion = (rx, ry, rwBox, rhBox, rStart, rEnd, cStart, cEnd, offX, offY, useLod = false) => {
      if (rwBox <= 0 || rhBox <= 0 || rStart > rEnd || cStart > cEnd) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(rx, ry, rwBox, rhBox);
      ctx.clip();
      drawCellsFast(ctx, rStart, rEnd, cStart, cEnd, offX, offY, rx, ry, rwBox, rhBox, useLod);
      ctx.restore();
    };

    const cBodyStart = Math.max(fzC, findSlotCore(colX, sh.maxC, sl + rw + fzW));
    const cBodyEnd = Math.min(sh.maxC, findSlotCore(colX, sh.maxC, sl + vw) + 1);
    const bodyScrollBottom = Math.max(ch, vh - topOff + stp);
    const rBodyStart = Math.max(fzR, findSlotCore(rowY, sh.maxR, stp + ch + fzH));
    const rBodyEnd = Math.min(sh.maxR, findSlotCore(rowY, sh.maxR, bodyScrollBottom) + 1);

    // 1. Scrollable main quadrant: use 256px offscreen tile cache (+ <42% LOD fast mode; direct draw during pinch)
    const mainRx = rw + fzW;
    const mainRy = topOff + ch + fzH;
    const mainRw = Math.max(0, vw - mainRx);
    const mainRh = Math.max(0, vh - mainRy);
    let tileMeta = null;
    if (mainRw > 0 && mainRh > 0 && rBodyStart <= rBodyEnd && cBodyStart <= cBodyEnd) {
      const canUseTileCache = !!(!skipTileCache && tileCache && (!findSet || findSet.size === 0) && !curFindKey && !highlightCross);
      if (canUseTileCache) {
        const tcMeta = `${sh.name}|${zoom}|${dataVer}|${sh.showGrid ? 1 : 0}`;
        if (tileCache.meta !== tcMeta) {
          tileCache.meta = tcMeta;
          for (const oldE of tileCache.tiles.values()) {
            if (oldE && oldE.cv) { try { oldE.cv.width = oldE.cv.height = 1; } catch { } }
          }
          tileCache.tiles.clear();
        }
        const TILE = 256;
        const isLod = !!(lodActive && zoom < 0.42);
        const lodTag = isLod ? 'L' : 'F';
        const totSheetW = colX[sh.maxC + 1];
        const totSheetH = rowY[sh.maxR + 1];
        const vSheetL = mainRx + sl;
        const vSheetT = (mainRy - topOff) + stp;
        const vSheetR = Math.min(totSheetW, vSheetL + mainRw);
        const vSheetB = Math.min(totSheetH, vSheetT + mainRh);
        const tx0 = Math.max(0, Math.floor(vSheetL / TILE));
        const tx1 = Math.max(tx0, Math.floor(Math.max(0, vSheetR - 1) / TILE));
        const ty0 = Math.max(0, Math.floor(vSheetT / TILE));
        const ty1 = Math.max(ty0, Math.floor(Math.max(0, vSheetB - 1) / TILE));
        const maxTx = Math.max(0, Math.floor(Math.max(0, totSheetW - 1) / TILE));
        const maxTy = Math.max(0, Math.floor(Math.max(0, totSheetH - 1) / TILE));

        const getOrBuildTile = (tx, ty) => {
          const sTop = ty * TILE;
          const tileH = Math.min(TILE, Math.max(0, totSheetH - sTop));
          const sLeft = tx * TILE;
          const tileW = Math.min(TILE, Math.max(0, totSheetW - sLeft));
          if (tileW <= 0 || tileH <= 0) return null;
          const tKey = `${lodTag}:${tx},${ty}`;
          let ent = tileCache.tiles.get(tKey);
          if (!ent) {
            const tCv = document.createElement('canvas');
            const tdpr = isLod ? Math.min(1.5, dpr) : Math.min(2.0, dpr);
            tCv.width = Math.max(1, Math.round(tileW * tdpr));
            tCv.height = Math.max(1, Math.round(tileH * tdpr));
            const tCtx = tCv.getContext('2d', { alpha: false });
            tCtx.setTransform(tdpr, 0, 0, tdpr, 0, 0);
            const tr0 = Math.max(fzR, findSlotCore(rowY, sh.maxR, sTop));
            const tr1 = Math.min(sh.maxR, findSlotCore(rowY, sh.maxR, sTop + tileH - 1) + 1);
            const tc0 = Math.max(fzC, findSlotCore(colX, sh.maxC, sLeft));
            const tc1 = Math.min(sh.maxC, findSlotCore(colX, sh.maxC, sLeft + tileW - 1) + 1);
            drawCellsFast(tCtx, tr0, tr1, tc0, tc1, sLeft, sTop + topOff, 0, 0, tileW, tileH, isLod);
            ent = { cv: tCv, w: tileW, h: tileH };
            tileCache.tiles.set(tKey, ent);
            if (tileCache.tiles.size > 96) {
              const oldK = tileCache.tiles.keys().next().value;
              const oldE = tileCache.tiles.get(oldK);
              if (oldE && oldE.cv) { try { oldE.cv.width = oldE.cv.height = 1; } catch { } }
              tileCache.tiles.delete(oldK);
            }
          } else {
            tileCache.tiles.delete(tKey);
            tileCache.tiles.set(tKey, ent);
          }
          return ent;
        };

        ctx.save();
        ctx.beginPath();
        ctx.rect(mainRx, mainRy, mainRw, mainRh);
        ctx.clip();
        for (let ty = ty0; ty <= ty1; ty++) {
          const sTop = ty * TILE;
          for (let tx = tx0; tx <= tx1; tx++) {
            const sLeft = tx * TILE;
            const ent = getOrBuildTile(tx, ty);
            if (!ent) continue;
            const dx = sLeft - sl;
            const dy = topOff + sTop - stp;
            ctx.drawImage(ent.cv, 0, 0, ent.cv.width, ent.cv.height, dx, dy, ent.w, ent.h);
          }
        }
        ctx.restore();
        tileCache.prewarm = (dirY = 1) => {
          if (tileCache.meta !== tcMeta) return false;
          const rowsAhead = dirY < 0
            ? [Math.max(0, ty0 - 1), Math.max(0, ty0 - 2)]
            : [Math.min(maxTy, ty1 + 1), Math.min(maxTy, ty1 + 2)];
          let built = 0;
          for (const ty of rowsAhead) {
            for (let tx = tx0; tx <= Math.min(maxTx, tx1 + 1); tx++) {
              const k = `${lodTag}:${tx},${ty}`;
              if (!tileCache.tiles.has(k)) {
                getOrBuildTile(tx, ty);
                built++;
                if (built >= 3) return true;
              }
            }
          }
          return false;
        };
        tileMeta = { tx0, tx1, ty0, ty1 };
      } else {
        drawRegion(mainRx, mainRy, mainRw, mainRh, rBodyStart, rBodyEnd, cBodyStart, cBodyEnd, sl, stp, !!(lodActive && zoom < 0.72));
      }
    }
    // 2. Frozen left columns
    if (fzC > 0 && fzW > 0) drawRegion(rw, topOff + ch + fzH, fzW, Math.max(0, vh - topOff - ch - fzH), rBodyStart, rBodyEnd, 0, fzC - 1, 0, stp);
    // 3. Frozen top rows
    if (fzR > 0 && fzH > 0) drawRegion(rw + fzW, topOff + ch, Math.max(0, vw - rw - fzW), fzH, 0, fzR - 1, cBodyStart, cBodyEnd, sl, 0);
    // 4. Frozen corner
    if (fzR > 0 && fzC > 0 && fzW > 0 && fzH > 0) drawRegion(rw, topOff + ch, fzW, fzH, 0, fzR - 1, 0, fzC - 1, 0, 0);

    // Freeze divider lines
    if (fzC > 0 || fzR > 0) {
      ctx.save();
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.5;
      if (fzC > 0 && fzW > 0) {
        ctx.beginPath(); ctx.moveTo(rw + fzW - 0.5, topOff); ctx.lineTo(rw + fzW - 0.5, vh); ctx.stroke();
      }
      if (fzR > 0 && fzH > 0) {
        ctx.beginPath(); ctx.moveTo(0, topOff + ch + fzH - 0.5); ctx.lineTo(vw, topOff + ch + fzH - 0.5); ctx.stroke();
      }
      ctx.restore();
    }

    if (sh.showHeaders) {
      const hdrFs = Math.max(8, Math.round(11 * zoom));
      ctx.font = `700 ${hdrFs}px system-ui, sans-serif`;
      ctx.textBaseline = 'middle';

      const paintColHdrRange = (rx, rwBox, cStart, cEnd, offX) => {
        if (rwBox <= 0 || cStart > cEnd) return;
        ctx.save(); ctx.beginPath(); ctx.rect(rx, topOff, rwBox, ch); ctx.clip();
        for (let c = cStart; c <= cEnd; c++) {
          const w = colX[c + 1] - colX[c];
          if (w <= 0) continue;
          const x = colX[c] - offX;
          const isSel = c >= sc1 && c <= sc2;
          const isFiltered = !!(sh.colFilters && sh.colFilters[c]);
          ctx.fillStyle = isSel ? '#16a34a' : '#f3f4f6';
          ctx.fillRect(x, topOff, w, ch);
          ctx.strokeStyle = isSel ? '#15803d' : '#cbd5e1';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x + w - 0.5, topOff); ctx.lineTo(x + w - 0.5, topOff + ch);
          ctx.moveTo(x, topOff + ch - 0.5); ctx.lineTo(x + w, topOff + ch - 0.5);
          ctx.stroke();
          ctx.fillStyle = isSel ? '#ffffff' : '#334155';
          ctx.textAlign = 'center';
          ctx.fillText(colToName(c), x + w * 0.5 - (isFiltered ? 5 : 0), topOff + ch * 0.5);
          if (isFiltered) {
            const fx = x + w * 0.5 + 8, fy = topOff + ch * 0.5 - 4;
            ctx.fillStyle = isSel ? '#ffffff' : '#2f6bff';
            ctx.beginPath();
            ctx.moveTo(fx, fy); ctx.lineTo(fx + 8, fy); ctx.lineTo(fx + 5, fy + 3.5);
            ctx.lineTo(fx + 5, fy + 7); ctx.lineTo(fx + 3, fy + 8); ctx.lineTo(fx + 3, fy + 3.5);
            ctx.closePath(); ctx.fill();
          }
        }
        ctx.restore();
      };
      paintColHdrRange(rw + fzW, Math.max(0, vw - rw - fzW), cBodyStart, cBodyEnd, sl);
      if (fzC > 0 && fzW > 0) paintColHdrRange(rw, fzW, 0, fzC - 1, 0);

      const paintRowHdrRange = (ry, rhBox, rStart, rEnd, offY) => {
        if (rhBox <= 0 || rStart > rEnd) return;
        ctx.save(); ctx.beginPath(); ctx.rect(0, ry, rw, rhBox); ctx.clip();
        for (let r = rStart; r <= rEnd; r++) {
          const h = rowY[r + 1] - rowY[r];
          if (h <= 0) continue;
          const y = topOff + rowY[r] - offY;
          const isSel = r >= sr1 && r <= sr2;
          ctx.fillStyle = isSel ? '#16a34a' : '#f3f4f6';
          ctx.fillRect(0, y, rw, h);
          ctx.strokeStyle = isSel ? '#15803d' : '#cbd5e1';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(rw - 0.5, y); ctx.lineTo(rw - 0.5, y + h);
          ctx.moveTo(0, y + h - 0.5); ctx.lineTo(rw, y + h - 0.5);
          ctx.stroke();
          ctx.fillStyle = isSel ? '#ffffff' : '#334155';
          ctx.textAlign = 'center';
          ctx.fillText(String(r + 1), rw * 0.5, y + h * 0.5);
        }
        ctx.restore();
      };
      paintRowHdrRange(topOff + ch + fzH, Math.max(0, vh - topOff - ch - fzH), rBodyStart, rBodyEnd, stp);
      if (fzR > 0 && fzH > 0) paintRowHdrRange(topOff + ch, fzH, 0, fzR - 1, 0);

      ctx.fillStyle = '#f3f4f6';
      ctx.fillRect(0, topOff, rw, ch);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rw - 0.5, topOff); ctx.lineTo(rw - 0.5, topOff + ch);
      ctx.moveTo(0, topOff + ch - 0.5); ctx.lineTo(rw, topOff + ch - 0.5);
      ctx.stroke();
    }
    return { cBodyStart, cBodyEnd, rBodyStart, rBodyEnd, fzR, fzC, fzW, fzH };
  }

  async function enterExcelEditor(viewerState, opts) {
    ensureExcelCss();
    const wb = await parseXlsxPackage(viewerState.raw);
    const ev = createEvaluator(wb);
    ev.recalculateAll();

    const hist = new (SH().HistoryStack)(60);
    let dirty = false;
    let renamed = false;
    let initialSig = '';
    let curSheetIdx = 0;
    let sel = { r1: 0, c1: 0, r2: 0, c2: 0 };
    let zoom = 1;
    let editing = false;
    let ctxOpen = false;
    let ctxPage = 0;
    let showSum = true;
    let statsMode = 0; // 0: Count/Sum/Avg, 1: Min, 2: Max, 3: Count-all
    let highlightCross = false;
    let clipboard = null; // { mode: 'copy'|'cut', r1, c1, r2, c2, items: [...] }
    let formatPainter = null;
    let fillMode = null; // { source, target, direction, snapshotDone }
    let formulaOrigin = null; // { sheetIdx, r, c }
    let findState = { active: false, q: '', matchCase: false, wholeWord: false, inFormulas: false, allSheets: false, matches: [], cur: -1, bar: null };
    let selectedChartId = null;
    let preKbdScroll = null;
    let recId = window.RECOVERY_MGR ? window.RECOVERY_MGR.makeKey('xlsx', viewerState.name, viewerState.raw.byteLength) : '';

    const cloneCharts = (arr) => (arr || []).map((c) => ({ ...c, range: c.range ? { ...c.range } : null, cachedData: c.cachedData ? JSON.parse(JSON.stringify(c.cachedData)) : null }));
    const cloneFilters = (cf) => {
      const out = {};
      for (const [k, v] of Object.entries(cf || {})) {
        if (!v) continue;
        out[k] = v.values ? { values: new Set(v.values) } : { numOp: v.numOp, v1: v.v1, v2: v.v2 };
      }
      return out;
    };
    const curSheet = () => wb.sheets[curSheetIdx] || wb.sheets[0];
    const snapSheet = () => wb.sheets.map((s) => ({
      name: s.name, path: s.path || '', rId: s.rId || '', sheetId: s.sheetId || '',
      hidden: s.hidden, tabColor: s.tabColor, freeze: { ...s.freeze }, showGrid: s.showGrid,
      showHeaders: s.showHeaders, colWidths: { ...s.colWidths }, rowHeights: { ...s.rowHeights },
      hiddenCols: [...(s.hiddenCols || [])], hiddenRows: [...(s.hiddenRows || [])],
      condRules: (s.condRules || []).map((r) => ({ ...r })), filterRange: s.filterRange || null,
      colFilters: Object.fromEntries(Object.entries(s.colFilters || {}).map(([k, v]) => [k, v.values ? { values: [...v.values] } : { ...v }])),
      charts: cloneCharts(s.charts),
      protectedPw: s.protectedPw || '',
      merges: s.merges.map((m) => ({ ...m })), maxR: s.maxR, maxC: s.maxC,
      cells: [...s.cells.entries()].map(([k, v]) => [k, { ...v, style: { ...v.style } }])
    }));
    const restoreSnap = (snap) => {
      wb.sheets.length = 0;
      for (const s of snap) {
        wb.sheets.push({
          ...s,
          path: s.path || '', rId: s.rId || '', sheetId: s.sheetId || '',
          hiddenCols: new Set(s.hiddenCols || []), hiddenRows: new Set(s.hiddenRows || []),
          condRules: (s.condRules || []).map((r) => ({ ...r })), filterRange: s.filterRange || null,
          colFilters: cloneFilters(s.colFilters),
          charts: cloneCharts(s.charts),
          protectedPw: s.protectedPw || '',
          cells: new Map(s.cells.map(([k, v]) => [k, { ...v, style: { ...v.style } }]))
        });
      }
      if (curSheetIdx >= wb.sheets.length) curSheetIdx = 0;
      ev.recalculateAll();
    };
    const syncDirtyState = () => {
      dirty = renamed || (!!initialSig && JSON.stringify(snapSheet()) !== initialSig);
      if (window.RECOVERY_MGR && recId) {
        if (dirty) window.RECOVERY_MGR.markDirty(recId);
        else window.RECOVERY_MGR.clearSession(recId);
      }
      if (typeof shell !== 'undefined' && shell && shell.setSaveState) {
        shell.setSaveState(dirty, 'Save');
      }
      return dirty;
    };
    initialSig = JSON.stringify(snapSheet());
    const pushHist = () => {
      hist.push(snapSheet());
      dirty = true;
      shell.syncUndoRedo(hist.canUndo(), hist.canRedo());
      shell.setSaveState(true, 'Save');
      if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.markDirty(recId);
      queueMicrotask(() => syncDirtyState());
    };

    const ensureActiveCellVisible = () => {
      if (!gw) return;
      const sh = curSheet();
      const { colX, rowY } = getCellOffsets(sh);
      const sx = colX[Math.min(sel.r1, sel.r2) >= 0 ? Math.min(sel.c1, sel.c2) : 0];
      const sy = rowY[Math.min(sel.r1, sel.r2)];
      const sw = colX[Math.max(sel.c1, sel.c2) + 1] - sx;
      const shh = rowY[Math.max(sel.r1, sel.r2) + 1] - sy;
      const gwRect = gw.getBoundingClientRect();
      const topBarBot = (shell.findHostEl.offsetHeight ? shell.findHostEl.getBoundingClientRect().bottom : shell.topEl.getBoundingClientRect().bottom) + 8;
      const pillTop = shell.pillWrapEl.getBoundingClientRect().top - (fbar.classList.contains('on') ? fbar.offsetHeight : 0) - 8;
      const cellScrTop = gwRect.top + (sy - gw.scrollTop);
      const cellScrBot = cellScrTop + shh;
      if (cellScrTop < topBarBot || cellScrBot > pillTop) {
        const bandH = Math.max(40, pillTop - topBarBot);
        const desiredY = topBarBot + bandH * 0.35;
        gw.scrollTop = Math.max(0, gw.scrollTop + (cellScrTop - desiredY));
      }
      const cellScrL = gwRect.left + (sx - gw.scrollLeft);
      if (cellScrL < gwRect.left + ROW_HDR_W()) {
        gw.scrollLeft = Math.max(0, sx - ROW_HDR_W() - 16);
      } else if (cellScrL + sw > gwRect.right - 8) {
        gw.scrollLeft = Math.max(0, gw.scrollLeft + (cellScrL + sw - (gwRect.right - 20)));
      }
    };

    const shell = SH().createShell({
      format: 'xlsx',
      fileName: viewerState.name,
      subTitle: 'Excel Editor',
      hideTitle: true,
      countBadge: wb.sheets.length,
      saveMode: 'checkPill',
      saveLabel: 'Save',
      fileSizeBytes: viewerState.raw.byteLength,
      onViewportResize: ({ kbdOpen }) => {
        if (kbdOpen && editing) requestAnimationFrame(ensureActiveCellVisible);
      }
    });

    const host = document.getElementById('docpv') || document.body;
    shell.mount(host);
    shell.bodyEl.innerHTML = `
      <div class="ox-sbar">
        <button class="ox-stab" id="ox-stab"><i></i><span id="ox-sname">${esc(curSheet().name)}</span><span>⋯</span></button>
        <span id="ox-refpill" style="margin-left:auto;font-size:11.5px;font-weight:700;color:#9ca3af"></span>
      </div>
      <div class="ox-fbar" id="ox-fbar">
        <div class="ox-frow">
          <div class="ox-fref" id="ox-fref">A1</div>
          <input class="ox-finp" id="ox-finp" placeholder="fx  Enter value or =formula">
          <button class="ox-fok" id="ox-fok">✓</button>
        </div>
        <div class="ox-ac" id="ox-ac"></div>
        <div class="ox-krow">
          <button class="ox-kbtn" data-fk="fx">fx</button>
          <button class="ox-kbtn" data-fk="num">123</button>
          <button class="ox-kbtn" data-fk="abc">ABC</button>
          <button class="ox-kbtn" data-fk="eq">=</button>
          <button class="ox-kbtn" data-fk="enter">↵</button>
          <button class="ox-kbtn" data-fk="tab">Tab</button>
        </div>
      </div>
      <div class="ox-main" id="ox-main">
        <canvas class="ox-grid-cv" id="ox-grid-cv"></canvas>
        <div class="ox-gridwrap" id="ox-gw"><div class="ox-gridspacer" id="ox-gs"></div></div>
        <div class="ox-sel-clip" id="ox-sel-clip"></div>
      </div>
      <div class="ox-fill-touch" id="ox-ftouch"></div>
    `;

    const mainBox = shell.bodyEl.querySelector('#ox-main');
    const gridCv = shell.bodyEl.querySelector('#ox-grid-cv');
    const gridCtx = gridCv ? gridCv.getContext('2d', { alpha: false }) : null;
    const gw = shell.bodyEl.querySelector('#ox-gw');
    const gs = shell.bodyEl.querySelector('#ox-gs');
    const selClip = shell.bodyEl.querySelector('#ox-sel-clip');
    const sname = shell.bodyEl.querySelector('#ox-sname');
    const refPill = shell.bodyEl.querySelector('#ox-refpill');
    const fbar = shell.bodyEl.querySelector('#ox-fbar');
    const fref = shell.bodyEl.querySelector('#ox-fref');
    const finp = shell.bodyEl.querySelector('#ox-finp');
    const acBox = shell.bodyEl.querySelector('#ox-ac');
    const fillTouch = shell.bodyEl.querySelector('#ox-ftouch');

    let ctxEl = null;
    let fillPopEl = null;
    const hideFillPop = () => { if (fillPopEl) { fillPopEl.remove(); fillPopEl = null; } };
    const hideCtx = () => { if (ctxEl) { ctxEl.remove(); ctxEl = null; ctxOpen = false; } };

    const colW = (sh, c) => sh.hiddenCols.has(c) ? 0 : Math.max(12, Math.round((sh.colWidths[c] || 84) * zoom));
    const rowH = (sh, r) => sh.hiddenRows.has(r) ? 0 : Math.max(8, Math.round((sh.rowHeights[r] || 30) * zoom));
    const ROW_HDR_W = () => Math.max(18, Math.round(40 * zoom));
    const COL_HDR_H = () => Math.max(14, Math.round(26 * zoom));

    for (const sh of wb.sheets) applySheetViewerExtent(sh);
    let _offKey = '';
    let _offCache = null;
    const getCellOffsets = (sh, force = false) => {
      const k = `${curSheetIdx}|${zoom}|${sh.maxR}|${sh.maxC}|${sh.hiddenRows.size}|${sh.hiddenCols.size}|${sh.showHeaders ? 1 : 0}|${sh.cells.size}`;
      if (!force && _offCache && _offKey === k) return _offCache;
      const rw = sh.showHeaders ? ROW_HDR_W() : 0;
      const ch = sh.showHeaders ? COL_HDR_H() : 0;
      const colX = [rw];
      for (let c = 0; c <= sh.maxC; c++) colX.push(colX[c] + colW(sh, c));
      const rowY = [ch];
      for (let r = 0; r <= sh.maxR; r++) rowY.push(rowY[r] + rowH(sh, r));
      _offKey = k;
      _offCache = { colX, rowY, rw, ch };
      return _offCache;
    };

    const getActiveCell = () => {
      const sh = curSheet();
      return sh.cells.get(`${sel.r1},${sel.c1}`) || { raw: '', v: '', f: '', style: defaultStyle() };
    };

    const syncFormulaBar = () => {
      if (editing) return;
      const acCell = getActiveCell();
      fref.textContent = refStr(sel.r1, sel.c1);
      finp.value = acCell.f || (acCell.raw !== '' ? String(acCell.raw) : String(acCell.v ?? ''));
    };

    const syncPill = () => {
      if (editing) return;
      const st = getActiveCell().style || defaultStyle();
      const isRange = sel.r1 !== sel.r2 || sel.c1 !== sel.c2;
      shell.setPillItems([
        { id: 'bold', icon: 'bold', label: 'Bold', on: !!st.bold },
        { id: 'fcol', icon: 'fontc', label: 'Color', colorBar: st.color || '#111111' },
        { id: 'fill', icon: 'fillc', label: 'Fill', colorBar: st.fill || '#facc15' },
        { id: 'merge', icon: 'merge', label: 'Merge', dim: !isRange },
        { id: 'wrap', icon: 'wrap', label: 'Wrap', on: !!st.wrap },
        { type: 'divider' },
        { id: 'tools', icon: 'tools', label: 'Tools' },
        { id: 'kbd', icon: 'kbd', label: 'Keys', on: editing }
      ]);
      shell.syncUndoRedo(hist.canUndo(), hist.canRedo());
      shell.setCountBadge(wb.sheets.length);
      shell.setSaveState(dirty, 'Save');
    };

    const trimNum = (n) => {
      if (!isFinite(n)) return '0';
      return String(Math.round(n * 100) / 100);
    };

    const updateTopStats = () => {
      if (fillMode) return;
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
      const rows = sr2 - sr1 + 1, cols = sc2 - sc1 + 1;
      const totalCells = rows * cols;
      refPill.textContent = totalCells >= 2 ? `${refStr(sr1, sc1)}:${refStr(sr2, sc2)}` : refStr(sr1, sc1);

      if (!showSum || totalCells < 2) {
        shell.setTopStats(null);
        return;
      }
      const sh = curSheet();
      const nums = [];
      let nonEmpty = 0;
      const maxScanC = Math.min(sc2, sh.maxC);
      const maxScanR = Math.min(sr2, sh.maxR);
      for (const [rc, cell] of sh.cells.entries()) {
        const [r, c] = rc.split(',').map(Number);
        if (r >= sr1 && r <= maxScanR && c >= sc1 && c <= maxScanC) {
          if (cell && (cell.raw !== '' || cell.v !== '')) nonEmpty++;
          if (cell && typeof cell.v === 'number' && isFinite(cell.v)) nums.push(cell.v);
        }
      }
      const sum = nums.reduce((a, b) => a + b, 0);
      const avg = nums.length ? sum / nums.length : 0;
      const minV = nums.length ? Math.min(...nums) : 0;
      const maxV = nums.length ? Math.max(...nums) : 0;
      const dimTxt = `${rows}R x ${cols}C`;
      let str = '';
      if (statsMode === 0) str = `Count=${nums.length} Sum=${trimNum(sum)} Average=${trimNum(avg)}   ${dimTxt}`;
      else if (statsMode === 1) str = `Min=${trimNum(minV)} Count=${nums.length}   ${dimTxt}`;
      else if (statsMode === 2) str = `Max=${trimNum(maxV)} Sum=${trimNum(sum)}   ${dimTxt}`;
      else str = `Count=${nonEmpty} Numeric=${nums.length}   ${dimTxt}`;

      shell.setTopStats(str, () => {
        statsMode = (statsMode + 1) % 4;
        updateTopStats();
      });
    };

    const oxModel = window.ScrollModel ? new window.ScrollModel({ mode: 'first_fully_visible' }) : null;
    let _oxModelSig = '';
    const syncOxModel = (force = false) => {
      if (!oxModel) return;
      const sh = curSheet();
      const { rowY, ch } = getCellOffsets(sh, force);
      const vhLive = gw.clientHeight || 560;
      const fzR = Math.max(0, Math.min(sh.maxR + 1, (sh.freeze && sh.freeze.r) || 0));
      const fzH = fzR > 0 ? Math.max(0, (rowY[fzR] || ch) - ch) : 0;
      const sig = `${curSheetIdx}|${zoom}|${sh.maxR}|${sh.hiddenRows.size}|${sh.showHeaders ? 1 : 0}|${vhLive}|${fzR}`;
      if (!force && sig === _oxModelSig) return;
      _oxModelSig = sig;
      const sizes = new Float64Array(sh.maxR + 1);
      for (let r = 0; r <= sh.maxR; r++) sizes[r] = rowY[r + 1] - rowY[r];
      oxModel.rebuild({
        sizes,
        zoom: 1,
        gap: 0,
        fixedTop: ch,
        startPadding: 0,
        endPadding: 0,
        stickyTop: ch + fzH,
        viewportHeight: vhLive,
        minIndex: fzR,
        mode: 'first_fully_visible'
      });
    };
    syncOxModel(true);
    const rowScrubber = (window.PP_UI && PP_UI.createScrollPill && oxModel) ? PP_UI.createScrollPill(mainBox, {
      scrollEl: gw,
      barEl: shell.root,
      model: oxModel,
      viewerName: 'XLS-EDIT',
      checkTitle: false,
      showBubble: true,
      getZoom: () => zoom,
      initialLabel: 'Row 1',
      formatLabel: (idx) => `Row ${(idx + 1).toLocaleString()}`,
      onStep: (delta) => {
        const curIdx = oxModel.indexAt(gw.scrollTop || 0);
        const nxt = Math.max(oxModel.startIndex(), Math.min(oxModel.count() - 1, curIdx + delta * 15));
        const tgt = oxModel.offsetForIndex(nxt, 'top');
        if (rowScrubber && rowScrubber.verifyOffset) rowScrubber.verifyOffset(tgt);
        else gw.scrollTop = tgt;
      }
    }) : null;

    const pz = SH().createPinchZoom(gw, gs, {
      minScale: 0.25,
      maxScale: 4.0,
      fitScale: 1.0,
      initialScale: zoom,
      enableDoubleTap: false,
      getContentWidth: () => getCellOffsets(curSheet()).colX.slice(-1)[0] || 600,
      getContentHeight: () => getCellOffsets(curSheet()).rowY.slice(-1)[0] || 800,
      onPinchStart: () => hideCtx(),
      onToast: (pct) => shell.showZoomToast(pct),
      onZoomFrame: (newS, _tx, _ty, isPinch) => {
        if (isPinch) {
          const rScale = (newS / (zoom || 1)).toFixed(4);
          gs.style.transformOrigin = '0 0';
          gs.style.transform = `scale(${rScale})`;
          if (gridCv) {
            gridCv.style.transformOrigin = '0 0';
            gridCv.style.transform = `scale(${rScale})`;
          }
        } else if (Math.abs(newS - zoom) > 1e-4 || gs.style.transform) {
          gs.style.transform = '';
          if (gridCv) gridCv.style.transform = '';
          zoom = newS;
          renderGrid(true);
        }
      },
      onZoomCommit: (newS) => {
        if (Math.abs(newS - zoom) > 1e-4 || gs.style.transform) {
          gs.style.transform = '';
          if (gridCv) gridCv.style.transform = '';
          zoom = newS;
          renderGrid(true);
        }
      }
    });

    const findSlot = (arr, maxIdx, pos) => {
      let lo = 0, hi = maxIdx;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (pos < arr[mid]) hi = mid - 1;
        else if (pos >= arr[mid + 1]) lo = mid + 1;
        else return mid;
      }
      let idx = Math.max(0, Math.min(maxIdx, lo));
      while (idx > 0 && arr[idx + 1] <= arr[idx]) idx--;
      return idx;
    };

    const getMergeMaps = (sh) => {
      const mSig = sh.merges.length ? sh.merges.map((m) => `${m.r1},${m.c1}:${m.r2},${m.c2}`).join(';') : '';
      if (sh._mCache && sh._mCache.sig === mSig) return sh._mCache;
      const mergedSkip = new Set();
      const mergeOrigin = new Map();
      const cellToMerge = new Map();
      for (const m of sh.merges) {
        mergeOrigin.set(`${m.r1},${m.c1}`, m);
        for (let rr = m.r1; rr <= m.r2; rr++) {
          for (let cc = m.c1; cc <= m.c2; cc++) {
            const kk = `${rr},${cc}`;
            cellToMerge.set(kk, m);
            if (rr !== m.r1 || cc !== m.c1) mergedSkip.add(kk);
          }
        }
      }
      sh._mCache = { sig: mSig, mergedSkip, mergeOrigin, cellToMerge };
      return sh._mCache;
    };

    const hitTestGrid = (clientX, clientY) => {
      const sh = curSheet();
      const rc = gw.getBoundingClientRect();
      const lx = clientX - rc.left;
      const ly = clientY - rc.top;
      if (lx < 0 || ly < 0 || lx > rc.width || ly > rc.height) return null;
      const { colX, rowY } = getCellOffsets(sh);
      const rw = sh.showHeaders ? ROW_HDR_W() : 0;
      const ch = sh.showHeaders ? COL_HDR_H() : 0;
      const fzR = Math.max(0, Math.min(sh.maxR + 1, (sh.freeze && sh.freeze.r) || 0));
      const fzC = Math.max(0, Math.min(sh.maxC + 1, (sh.freeze && sh.freeze.c) || 0));
      const fzW = fzC > 0 ? Math.max(0, (colX[fzC] || rw) - rw) : 0;
      const fzH = fzR > 0 ? Math.max(0, (rowY[fzR] || ch) - ch) : 0;
      if (sh.showHeaders && lx < rw && ly < ch) return { zone: 'corner' };
      const gx = (lx - rw < fzW) ? lx : (lx + gw.scrollLeft);
      const gy = (ly - ch < fzH) ? ly : (ly + gw.scrollTop);
      if (sh.showHeaders && ly < ch) {
        const c = findSlotCore(colX, sh.maxC, gx);
        return { zone: 'colhdr', c };
      }
      if (sh.showHeaders && lx < rw) {
        const r = findSlotCore(rowY, sh.maxR, gy);
        return { zone: 'rowhdr', r };
      }
      let r = findSlotCore(rowY, sh.maxR, gy);
      let c = findSlotCore(colX, sh.maxC, gx);
      const { cellToMerge } = getMergeMaps(sh);
      const mg = cellToMerge.get(`${r},${c}`);
      if (mg) { r = mg.r1; c = mg.c1; }
      return { zone: 'cell', r, c };
    };

    let renderRaf = 0;
    let renderedWin = null;
    let lastChartSig = '';

    const drawGridCanvas = (sh, colX, rowY, sl, stp, vw, vh, c0, c1v, r0, r1v, sr1, sr2, sc1, sc2, findSet, curFindKey, filterMetaGrid, mergeMeta) => {
      const rw = sh.showHeaders ? ROW_HDR_W() : 0;
      const ch = sh.showHeaders ? COL_HDR_H() : 0;
      drawSheetToCanvasCore(gridCv, gridCtx, sh, {
        colX, rowY, sl, stp, vw, vh, zoom, sr1, sr2, sc1, sc2,
        selR1: sel.r1, selC1: sel.c1, highlightCross, findSet, curFindKey,
        filterMetaGrid, mergeMeta, rw, ch
      });
    };

    const syncSelectionClip = (sh, colX, rowY, sl, stp, c0, c1v, r0, r1v, sr1, sr2, sc1, sc2, filterMetaGrid) => {
      if (!selClip) return;
      const rw = sh.showHeaders ? ROW_HDR_W() : 0;
      const ch = sh.showHeaders ? COL_HDR_H() : 0;
      selClip.style.left = rw + 'px';
      selClip.style.top = ch + 'px';
      const frag = document.createDocumentFragment();

      if (fillMode && fillMode.target) {
        const fr1 = Math.min(fillMode.target.r1, fillMode.target.r2), fr2 = Math.max(fillMode.target.r1, fillMode.target.r2);
        const fc1 = Math.min(fillMode.target.c1, fillMode.target.c2), fc2 = Math.max(fillMode.target.c1, fillMode.target.c2);
        const fbox = document.createElement('div');
        fbox.className = 'ox-selbox filltgt';
        const fx = colX[fc1] - sl - rw, fy = rowY[fr1] - stp - ch;
        fbox.style.cssText = `left:${fx}px;top:${fy}px;width:${colX[fc2 + 1] - colX[fc1]}px;height:${rowY[fr2 + 1] - rowY[fr1]}px`;
        frag.appendChild(fbox);
      }

      const sbox = document.createElement('div');
      sbox.id = 'ox-sbox';
      sbox.className = 'ox-selbox';
      const fzR = Math.max(0, Math.min(sh.maxR + 1, (sh.freeze && sh.freeze.r) || 0));
      const fzC = Math.max(0, Math.min(sh.maxC + 1, (sh.freeze && sh.freeze.c) || 0));
      const sx = (sc1 < fzC ? colX[sc1] : (colX[sc1] - sl)) - rw;
      const sy = (sr1 < fzR ? rowY[sr1] : (rowY[sr1] - stp)) - ch;
      const sw = colX[sc2 + 1] - colX[sc1], shh = rowY[sr2 + 1] - rowY[sr1];
      sbox.style.cssText = `left:${sx}px;top:${sy}px;width:${sw}px;height:${shh}px`;
      if (fillMode) {
        sbox.innerHTML = `
          <button class="ox-farrow up" data-fd="up" aria-label="Fill Up">↑</button>
          <button class="ox-farrow down" data-fd="down" aria-label="Fill Down">↓</button>
          <button class="ox-farrow left" data-fd="left" aria-label="Fill Left">←</button>
          <button class="ox-farrow right" data-fd="right" aria-label="Fill Right">→</button>`;
      } else {
        sbox.innerHTML = '<div class="ox-handle tl" data-hd="tl"></div><div class="ox-handle br" data-hd="br"></div>';
      }
      frag.appendChild(sbox);

      if (filterMetaGrid && filterMetaGrid.r >= r0 && filterMetaGrid.r <= r1v) {
        const fr = filterMetaGrid.r;
        const fh = rowY[fr + 1] - rowY[fr];
        if (fh > 0) {
          for (let c = Math.max(c0, filterMetaGrid.c1); c <= Math.min(c1v, filterMetaGrid.c2); c++) {
            const cw = colX[c + 1] - colX[c];
            if (cw < 18) continue;
            const btn = document.createElement('button');
            const isColFlt = !!(sh.colFilters && sh.colFilters[c]);
            btn.type = 'button';
            btn.className = 'ox-flt-btn' + (isColFlt ? ' on' : '');
            btn.dataset.fc = c;
            btn.title = `Filter ${colToName(c)}`;
            btn.textContent = '▾';
            const bx = (c < fzC ? colX[c + 1] : (colX[c + 1] - sl)) - rw - 20;
            const by = (fr < fzR ? rowY[fr] : (rowY[fr] - stp)) - ch + Math.max(1, (fh - 18) * 0.5);
            btn.style.cssText = `left:${bx}px;top:${by}px`;
            frag.appendChild(btn);
          }
        }
      }
      selClip.replaceChildren(frag);
    };

    const renderGrid = (immediate = false) => {
      const doPaint = () => {
        renderRaf = 0;
        const sh = curSheet();
        sname.textContent = sh.name;
        const { colX, rowY } = getCellOffsets(sh);
        const totW = colX[colX.length - 1], totH = rowY[rowY.length - 1];
        gs.style.width = totW + 'px';
        gs.style.height = totH + 'px';

        const sl = gw.scrollLeft, stp = gw.scrollTop;
        const vw = gw.clientWidth || 380, vh = gw.clientHeight || 560;
        const rw = sh.showHeaders ? ROW_HDR_W() : 0;
        const ch = sh.showHeaders ? COL_HDR_H() : 0;

        const c0 = findSlot(colX, sh.maxC, sl + rw);
        const c1v = Math.min(sh.maxC, findSlot(colX, sh.maxC, sl + vw) + 1);
        const r0 = findSlot(rowY, sh.maxR, stp + ch);
        const r1v = Math.min(sh.maxR, findSlot(rowY, sh.maxR, stp + vh) + 1);
        renderedWin = { c0, c1v, r0, r1v, shIdx: curSheetIdx, zoom, colX, rowY };

        const mergeMeta = getMergeMaps(sh);
        const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
        const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);

        const findSet = new Set();
        let curFindKey = '';
        if (findState.active && findState.matches.length) {
          findState.matches.forEach((m, mi) => {
            if (m.sheetIdx !== curSheetIdx) return;
            const kk = `${m.r},${m.c}`;
            findSet.add(kk);
            if (mi === findState.cur) curFindKey = kk;
          });
        }

        let filterMetaGrid = null;
        if (sh.filterRange) {
          const fp = sh.filterRange.split(':');
          const fp1 = parseRef(fp[0] || 'A1'), fp2 = parseRef(fp[1] || fp[0] || 'A1');
          if (fp1 && fp2) filterMetaGrid = { r: fp1.r, c1: Math.min(fp1.c, fp2.c), c2: Math.max(fp1.c, fp2.c) };
        }

        drawGridCanvas(sh, colX, rowY, sl, stp, vw, vh, c0, c1v, r0, r1v, sr1, sr2, sc1, sc2, findSet, curFindKey, filterMetaGrid, mergeMeta);
        syncSelectionClip(sh, colX, rowY, sl, stp, c0, c1v, r0, r1v, sr1, sr2, sc1, sc2, filterMetaGrid);

        // Native Charts overlay inside gs (only rebuild when charts change)
        const baseX = rw, baseY = ch;
        const chartSig = JSON.stringify({
          si: curSheetIdx,
          z: zoom,
          sel: selectedChartId,
          bx: baseX,
          by: baseY,
          ch: (sh.charts || []).map((c) => [c.id, c.type, c.x, c.y, c.w, c.h, c.title, c.themeIdx, c.showLegend, c.showLabels, c.range, extractChartData(sh, c)])
        });
        if (chartSig !== lastChartSig) {
          lastChartSig = chartSig;
          const chartFrag = document.createDocumentFragment();
          for (const chObj of (sh.charts || [])) {
            const box = document.createElement('div');
            const isSel = selectedChartId === chObj.id;
            box.className = 'ox-chart-box' + (isSel ? ' sel' : '');
            box.dataset.chid = chObj.id;
            const cw = Math.max(120, Math.round((chObj.w || 300) * zoom));
            const chh = Math.max(90, Math.round((chObj.h || 210) * zoom));
            box.style.cssText = `left:${Math.round(baseX + (chObj.x || 20) * zoom)}px;top:${Math.round(baseY + (chObj.y || 20) * zoom)}px;width:${cw}px;height:${chh}px`;
            const cData = extractChartData(sh, chObj);
            box.innerHTML = renderChartSvg(chObj, cData, chObj.w || 300, chObj.h || 210) +
              `<div class="ox-ch-bar">
                <button type="button" data-chact="opt">Options</button>
                <button type="button" class="dan" data-chact="del">Delete</button>
              </div>
              <div class="ox-ch-hd tl" data-chd="tl"></div>
              <div class="ox-ch-hd tr" data-chd="tr"></div>
              <div class="ox-ch-hd bl" data-chd="bl"></div>
              <div class="ox-ch-hd br" data-chd="br"></div>`;
            chartFrag.appendChild(box);
          }
          gs.replaceChildren(chartFrag);
        }

        syncFormulaBar();
        updateTopStats();
        syncPill();
        syncOxModel(false);
        if (rowScrubber && rowScrubber.syncMetrics) rowScrubber.syncMetrics();
      };
      if (immediate) {
        if (renderRaf) { cancelAnimationFrame(renderRaf); renderRaf = 0; }
        doPaint();
      } else {
        if (!renderRaf) renderRaf = requestAnimationFrame(doPaint);
      }
    };

    const updateSelectionOnly = () => {
      renderGrid(true);
    };

    const setCellValue = (r, c, inputStr, targetSheet) => {
      const sh = targetSheet || curSheet();
      const s = String(inputStr ?? '');
      const prev = sh.cells.get(`${r},${c}`) || { raw: '', v: '', f: '', style: defaultStyle() };
      const st = { ...(prev.style || defaultStyle()) };
      if (s.startsWith('=')) {
        if (/^=TODAY\s*\(/i.test(s.trim()) && st.numFmt === 'General') st.numFmt = 'yyyy-mm-dd';
        sh.cells.set(`${r},${c}`, { raw: s, f: s, v: '', style: st });
      } else if (s === '') {
        sh.cells.set(`${r},${c}`, { raw: '', f: '', v: '', style: st });
      } else if (/^-?\d+(\.\d+)?$/.test(s.trim())) {
        const num = parseFloat(s);
        sh.cells.set(`${r},${c}`, { raw: s, f: '', v: num, style: st });
      } else if (/^-?\d+(\.\d+)?%$/.test(s.trim())) {
        const num = parseFloat(s) / 100;
        if (st.numFmt === 'General') st.numFmt = '0%';
        sh.cells.set(`${r},${c}`, { raw: s, f: '', v: num, style: st });
      } else if (/^(TRUE|FALSE)$/i.test(s.trim())) {
        sh.cells.set(`${r},${c}`, { raw: s.toUpperCase(), f: '', v: s.trim().toUpperCase() === 'TRUE', style: st });
      } else {
        sh.cells.set(`${r},${c}`, { raw: s, f: '', v: s, style: st });
      }
      ev.recalculateDependents(sh, r, c);
    };

    const applyRangeStyle = (patch) => {
      pushHist();
      const sh = curSheet();
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
      for (let r = sr1; r <= sr2; r++) {
        for (let c = sc1; c <= sc2; c++) {
          const cur = sh.cells.get(`${r},${c}`) || { raw: '', f: '', v: '', style: defaultStyle() };
          const next = typeof patch === 'function' ? patch(cur.style) : { ...cur.style, ...patch };
          sh.cells.set(`${r},${c}`, { ...cur, style: next });
        }
      }
      renderGrid(true);
    };

    const updateFormulaAc = () => {
      if (!acBox) return;
      const val = finp.value || '';
      if (!val.trim().startsWith('=')) { acBox.classList.remove('on'); acBox.innerHTML = ''; return; }
      const cPos = finp.selectionStart != null ? finp.selectionStart : val.length;
      const left = val.slice(0, cPos);
      const m = /(?:^|[=+\-*/^(&,])\s*([A-Za-z]{1,12})$/.exec(left);
      if (!m) { acBox.classList.remove('on'); acBox.innerHTML = ''; return; }
      const pfx = m[1].toUpperCase();
      const matches = FN_CATALOG.filter((fn) => fn.startsWith(pfx)).slice(0, 8);
      if (!matches.length) { acBox.classList.remove('on'); acBox.innerHTML = ''; return; }
      acBox.innerHTML = matches.map((fn) => `<button data-ac="${fn}">${fn}(</button>`).join('');
      acBox.classList.add('on');
    };

    const startEditing = () => {
      if (preKbdScroll === null) preKbdScroll = gw.scrollTop;
      editing = true;
      formulaOrigin = { sheetIdx: curSheetIdx, r: sel.r1, c: sel.c1 };
      hideCtx();
      hideFillPop();
      const cell = getActiveCell();
      const st = cell.style || defaultStyle();
      fref.textContent = refStr(sel.r1, sel.c1);
      finp.value = cell.f || (cell.raw !== '' ? cell.raw : String(cell.v ?? ''));
      fbar.classList.add('on');
      updateFormulaAc();
      shell.setKeyboardBar(true, {
        bold: !!st.bold,
        italic: !!st.italic,
        underline: !!st.underline,
        color: st.color || '#111111',
        onAction: (cmd) => {
          if (cmd === 'color') {
            shell.openColorPicker({ title: 'Font Color', currentColor: st.color, onSelect: (c) => applyRangeStyle({ color: c }) });
            return;
          }
          const curSt = getActiveCell().style || defaultStyle();
          applyRangeStyle({ [cmd]: !curSt[cmd] });
          shell.updateKeyboardBarState({ [cmd]: !curSt[cmd] });
        },
        onDone: () => {
          commitEditing();
          if (preKbdScroll !== null) {
            gw.scrollTo({ top: preKbdScroll, behavior: 'smooth' });
            preKbdScroll = null;
          }
        }
      });
      finp.focus();
      requestAnimationFrame(ensureActiveCellVisible);
    };

    const commitEditing = (moveDir) => {
      if (!editing) return;
      const org = formulaOrigin || { sheetIdx: curSheetIdx, r: sel.r1, c: sel.c1 };
      const targetSh = wb.sheets[org.sheetIdx] || curSheet();
      const curCell = targetSh.cells.get(`${org.r},${org.c}`) || { raw: '', v: '', f: '', style: defaultStyle() };
      const newVal = finp.value;
      const oldVal = curCell.f || (curCell.raw !== '' ? curCell.raw : String(curCell.v ?? ''));
      if (newVal !== oldVal) {
        pushHist();
        setCellValue(org.r, org.c, newVal, targetSh);
      }
      curSheetIdx = org.sheetIdx;
      editing = false;
      formulaOrigin = null;
      fbar.classList.remove('on');
      if (acBox) { acBox.classList.remove('on'); acBox.innerHTML = ''; }
      shell.setKeyboardBar(false);
      if (document.activeElement === finp) finp.blur();
      if (moveDir === 'down') sel = { r1: Math.min(curSheet().maxR, org.r + 1), c1: org.c, r2: Math.min(curSheet().maxR, org.r + 1), c2: org.c };
      else if (moveDir === 'right') sel = { r1: org.r, c1: Math.min(curSheet().maxC, org.c + 1), r2: org.r, c2: Math.min(curSheet().maxC, org.c + 1) };
      else sel = { r1: org.r, c1: org.c, r2: org.r, c2: org.c };
      renderGrid(true);
      ensureActiveCellVisible();
      if (editing === false && !moveDir) preKbdScroll = null;
    };

    // ==================== F7 Fill Engine (Copy / Sequential Numbers / Smart Fill) ====================
    const DAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const DAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const MON_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const MON_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    const matchListPattern = (vals) => {
      const s = String(vals[0] || '').trim();
      const lists = [DAYS_SHORT, DAYS_LONG, MON_SHORT, MON_LONG];
      for (const lst of lists) {
        const idx = lst.findIndex((x) => x.toLowerCase() === s.toLowerCase());
        if (idx >= 0) {
          let step = 1;
          if (vals.length >= 2) {
            const i2 = lst.findIndex((x) => x.toLowerCase() === String(vals[1] || '').trim().toLowerCase());
            if (i2 >= 0) step = ((i2 - idx) + lst.length) % lst.length || 1;
          }
          return (stepOffset) => {
            const res = lst[(idx + stepOffset * step) % lst.length];
            if (s === s.toUpperCase()) return res.toUpperCase();
            if (s === s.toLowerCase()) return res.toLowerCase();
            return res;
          };
        }
      }
      return null;
    };

    const applyDirectionalFill = (src, tgt, dir, mode) => {
      const sh = curSheet();
      // Keep entire fill interaction (copy + sequential/smart follow-up) as ONE undo step!
      if (!fillMode || !fillMode.baseSnap) {
        pushHist();
      } else {
        // Restore state right after initial fill snapshot before applying Sequential / Smart Fill
        restoreSnap(JSON.parse(JSON.stringify(fillMode.baseSnap)));
      }
      const sr1 = Math.min(src.r1, src.r2), sr2 = Math.max(src.r1, src.r2);
      const sc1 = Math.min(src.c1, src.c2), sc2 = Math.max(src.c1, src.c2);
      const tr1 = Math.min(tgt.r1, tgt.r2), tr2 = Math.max(tgt.r1, tgt.r2);
      const tc1 = Math.min(tgt.c1, tgt.c2), tc2 = Math.max(tgt.c1, tgt.c2);
      const sRows = sr2 - sr1 + 1, sCols = sc2 - sc1 + 1;

      const fillLine = (coords) => {
        // coords: ordered cells starting from source side into target extension
        const srcVals = [];
        const srcCells = [];
        for (const p of coords.src) {
          const cl = curSheet().cells.get(`${p.r},${p.c}`) || { raw: '', v: '', f: '', style: defaultStyle() };
          srcCells.push(cl);
          srcVals.push(cl.raw !== '' ? cl.raw : cl.v);
        }
        const nSrc = srcCells.length;
        if (!nSrc) return;

        // Detect series generator for 'series' or 'smart'
        let genFn = null;
        if (mode === 'series' || mode === 'smart') {
          const nums = srcVals.map((v) => (v !== '' && !isNaN(Number(v)) ? Number(v) : null));
          const allNum = nums.every((x) => x !== null);
          if (allNum) {
            const step = nSrc >= 2 ? (nums[nSrc - 1] - nums[nSrc - 2]) : 1;
            const last = nums[nSrc - 1];
            genFn = (k) => String(last + (k + 1) * step);
          } else if (mode === 'smart' && matchListPattern(srcVals)) {
            const patFn = matchListPattern(srcVals);
            genFn = (k) => patFn(nSrc + k);
          } else {
            // Trailing number ("Item 1", "Row 05") or date YYYY-MM-DD / M/D/YYYY
            const lastStr = String(srcVals[nSrc - 1] || '');
            const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(lastStr);
            if (mode === 'smart' && dm) {
              const baseD = new Date(+dm[1], +dm[2] - 1, +dm[3]);
              genFn = (k) => {
                const d = new Date(baseD.getTime());
                d.setDate(d.getDate() + (k + 1));
                return d.toISOString().slice(0, 10);
              };
            } else {
              const tm = /^(.*?)(\d+)$/.exec(lastStr);
              if (tm) {
                const prefix = tm[1], width = tm[2].length;
                let step = 1;
                if (nSrc >= 2) {
                  const prevM = /^(.*?)(\d+)$/.exec(String(srcVals[nSrc - 2] || ''));
                  if (prevM && prevM[1] === prefix) step = (+tm[2]) - (+prevM[2]);
                }
                genFn = (k) => prefix + String(Math.max(0, (+tm[2]) + (k + 1) * step)).padStart(tm[2].startsWith('0') ? width : 0, '0');
              }
            }
          }
        }

        coords.dest.forEach((p, idx) => {
          const tmpl = srcCells[idx % nSrc];
          const dr = p.r - coords.src[idx % nSrc].r, dc = p.c - coords.src[idx % nSrc].c;
          if (genFn) {
            setCellValue(p.r, p.c, genFn(idx));
            const nc = curSheet().cells.get(`${p.r},${p.c}`);
            if (nc) nc.style = { ...tmpl.style };
          } else if (tmpl.f) {
            curSheet().cells.set(`${p.r},${p.c}`, { raw: shiftFormulaRefs(tmpl.f, dr, dc), f: shiftFormulaRefs(tmpl.f, dr, dc), v: '', style: { ...tmpl.style } });
          } else {
            curSheet().cells.set(`${p.r},${p.c}`, { raw: tmpl.raw, f: '', v: tmpl.v, style: { ...tmpl.style } });
          }
        });
      };

      if (dir === 'down' && tr2 > sr2) {
        for (let c = sc1; c <= sc2; c++) {
          const srcList = []; for (let r = sr1; r <= sr2; r++) srcList.push({ r, c });
          const destList = []; for (let r = sr2 + 1; r <= tr2; r++) destList.push({ r, c });
          fillLine({ src: srcList, dest: destList });
        }
      } else if (dir === 'up' && tr1 < sr1) {
        for (let c = sc1; c <= sc2; c++) {
          const srcList = []; for (let r = sr2; r >= sr1; r--) srcList.push({ r, c });
          const destList = []; for (let r = sr1 - 1; r >= tr1; r--) destList.push({ r, c });
          fillLine({ src: srcList, dest: destList });
        }
      } else if (dir === 'right' && tc2 > sc2) {
        for (let r = sr1; r <= sr2; r++) {
          const srcList = []; for (let c = sc1; c <= sc2; c++) srcList.push({ r, c });
          const destList = []; for (let c = sc2 + 1; c <= tc2; c++) destList.push({ r, c });
          fillLine({ src: srcList, dest: destList });
        }
      } else if (dir === 'left' && tc1 < sc1) {
        for (let r = sr1; r <= sr2; r++) {
          const srcList = []; for (let c = sc2; c >= sc1; c--) srcList.push({ r, c });
          const destList = []; for (let c = sc1 - 1; c >= tc1; c--) destList.push({ r, c });
          fillLine({ src: srcList, dest: destList });
        }
      } else if (sRows > 0 && sCols > 0) {
        // Formula Shift / Down direct fill inside selection
        if (dir === 'down' && sRows >= 2) {
          for (let c = sc1; c <= sc2; c++) {
            const srcList = [{ r: sr1, c }];
            const destList = []; for (let r = sr1 + 1; r <= sr2; r++) destList.push({ r, c });
            fillLine({ src: srcList, dest: destList });
          }
        }
      }
      ev.recalculateAll();
      dirty = true;
      sel = { r1: Math.min(sr1, tr1), c1: Math.min(sc1, tc1), r2: Math.max(sr2, tr2), c2: Math.max(sc2, tc2) };
      renderGrid(true);
    };

    const showFillOptionsPopup = (clientX, clientY) => {
      hideFillPop();
      if (!fillMode) return;
      fillPopEl = document.createElement('div');
      fillPopEl.className = 'ox-fill-pop';
      fillPopEl.innerHTML = `
        <button data-fp="series">Fill Sequential Numbers</button>
        <button data-fp="smart">Smart Fill</button>
      `;
      const x = Math.max(10, Math.min(window.innerWidth - 205, (clientX || window.innerWidth * 0.5) - 95));
      const y = Math.max(70, Math.min(window.innerHeight - 170, (clientY || window.innerHeight * 0.5) - 95));
      fillPopEl.style.left = x + 'px';
      fillPopEl.style.top = y + 'px';
      fillPopEl.addEventListener('click', (e) => {
        const fp = e.target.closest('[data-fp]')?.dataset.fp;
        if (!fp || !fillMode) return;
        applyDirectionalFill(fillMode.source, fillMode.target, fillMode.direction, fp);
        hideFillPop();
      });
      shell.root.appendChild(fillPopEl);
    };

    const enterFillMode = () => {
      hideCtx();
      hideFillPop();
      const baseSrc = {
        r1: Math.min(sel.r1, sel.r2), c1: Math.min(sel.c1, sel.c2),
        r2: Math.max(sel.r1, sel.r2), c2: Math.max(sel.c1, sel.c2)
      };
      fillMode = { source: { ...baseSrc }, target: { ...baseSrc }, direction: 'down', baseSnap: null };
      shell.setTopFillMode(true, exitFillMode);
      renderGrid(true);
    };

    const exitFillMode = () => {
      fillMode = null;
      hideFillPop();
      fillTouch.style.display = 'none';
      shell.setTopFillMode(false);
      renderGrid(true);
    };

    // ==================== F6 Dark Rounded 5-Column Grid Context Menu ====================
    const openCellContextMenu = () => {
      hideCtx();
      ctxOpen = true;
      const sh = curSheet();
      const { colX, rowY } = getCellOffsets(sh);
      const r = gw.getBoundingClientRect();
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      const sc1 = Math.min(sel.c1, sel.c2);
      const selTop = r.top + (rowY[sr1] - gw.scrollTop);
      const selBot = r.top + (rowY[sr2 + 1] - gw.scrollTop);
      const menuH = 128;
      // Place strictly ABOVE selection if room, otherwise strictly BELOW (never overlapping selection!)
      let top = selTop - menuH - 8;
      if (top < r.top + 8) top = Math.min(r.bottom - menuH - 8, Math.max(selBot + 8, r.top + 8));
      const left = Math.max(8, Math.min(window.innerWidth - 344, r.left + (colX[sc1] - gw.scrollLeft)));

      ctxEl = document.createElement('div');
      ctxEl.className = 'ox-ctx';
      ctxEl.style.top = Math.round(top) + 'px';
      ctxEl.style.left = Math.round(left) + 'px';

      const drawCtx = () => {
        const hasClip = !!clipboard;
        const ic = SH().svgIcon;
        const cellBtns = ctxPage === 0
          ? [
            { id: 'copy', ic: 'copy', lbl: 'Copy' },
            { id: 'cut', ic: 'cut', lbl: 'Cut' },
            { id: 'paste', ic: 'paste', lbl: 'Paste', dim: !hasClip },
            { id: 'format', ic: 'format', lbl: 'Format' },
            { id: 'filter', ic: 'filter', lbl: 'Filter' },
            { id: 'clear', ic: 'clear', lbl: 'Clear Contents' },
            { id: 'insrow', ic: 'rowIns', lbl: 'Insert Row' },
            { id: 'delrow', ic: 'rowDel', lbl: 'Delete Row' },
            { id: 'fillmode', ic: 'fill', lbl: 'Fill' },
            { id: 'more', ic: 'more', lbl: 'More' }
          ]
          : [
            { id: 'edit', ic: 'format', lbl: 'Edit Cell' },
            { id: 'painter', ic: 'fillc', lbl: 'Painter' },
            { id: 'clearall', ic: 'clear', lbl: 'Clear All' },
            { id: 'inscol', ic: 'plus', lbl: 'Insert Col' },
            { id: 'back', ic: 'chevL', lbl: 'Back' }
          ];
        ctxEl.innerHTML = cellBtns.map((b) =>
          `<button data-ca="${b.id}" class="${b.dim ? 'dim' : ''}">${ic(b.ic)}<span>${b.lbl}</span></button>`
        ).join('');
      };
      ctxPage = 0;
      drawCtx();
      ctxEl.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ca]');
        if (!b) return;
        const ca = b.dataset.ca;
        if (ca === 'more') { ctxPage = 1; drawCtx(); return; }
        if (ca === 'back') { ctxPage = 0; drawCtx(); return; }
        hideCtx();
        if (ca === 'edit') startEditing();
        else if (ca === 'fillmode') enterFillMode();
        else if (ca === 'insrow') insertRow(sr1);
        else if (ca === 'delrow') deleteRow(sr1);
        else if (ca === 'inscol') insertCol(sc1);
        else if (ca === 'filter') { pushHist(); sh.filterRange = sh.filterRange ? null : `${refStr(0, 0)}:${refStr(sh.maxR, sh.maxC)}`; renderGrid(); window.toast && toast(sh.filterRange ? 'Filter enabled' : 'Filter cleared'); }
        else if (ca === 'copy' || ca === 'cut') {
          const items = [];
          const sc2 = Math.max(sel.c1, sel.c2);
          for (let rr = sr1; rr <= sr2; rr++) {
            for (let cc = sc1; cc <= sc2; cc++) {
              const cell = sh.cells.get(`${rr},${cc}`);
              items.push({ dr: rr - sr1, dc: cc - sc1, cell: cell ? { ...cell, style: { ...cell.style } } : null });
            }
          }
          clipboard = { mode: ca, srcR: sr1, srcC: sc1, items };
          if (ca === 'cut') {
            pushHist();
            for (let rr = sr1; rr <= sr2; rr++) for (let cc = sc1; cc <= sc2; cc++) sh.cells.delete(`${rr},${cc}`);
            ev.recalculateAll();
            renderGrid(true);
          }
          window.toast && toast(ca === 'copy' ? 'Copied' : 'Cut');
        } else if (ca === 'paste' && clipboard) {
          pushHist();
          for (const it of clipboard.items) {
            const tr = sel.r1 + it.dr, tc = sel.c1 + it.dc;
            if (!it.cell) { sh.cells.delete(`${tr},${tc}`); continue; }
            const f = it.cell.f ? shiftFormulaRefs(it.cell.f, tr - (clipboard.srcR + it.dr), tc - (clipboard.srcC + it.dc)) : '';
            sh.cells.set(`${tr},${tc}`, { ...it.cell, f, style: { ...it.cell.style } });
          }
          ev.recalculateAll();
          renderGrid(true);
        } else if (ca === 'format' || ca === 'fmtcells') openToolsSheet('Home');
        else if (ca === 'painter') {
          formatPainter = { ...getActiveCell().style };
          window.toast && toast('Tap target cell to apply formatting');
        } else if (ca === 'clear' || ca === 'clearall') {
          pushHist();
          for (let rr = sr1; rr <= sr2; rr++) {
            for (let cc = sc1; cc <= Math.max(sel.c1, sel.c2); cc++) {
              if (ca === 'clearall') sh.cells.delete(`${rr},${cc}`);
              else { const cur = sh.cells.get(`${rr},${cc}`); if (cur) sh.cells.set(`${rr},${cc}`, { raw: '', f: '', v: '', style: cur.style }); }
            }
          }
          ev.recalculateAll();
          renderGrid(true);
        }
      });
      shell.root.appendChild(ctxEl);
    };

    const openToolsSheet = (initialTab = 'Home') => {
      let curTab = initialTab;
      const TABS = ['Home', 'View', 'Insert', 'Data', 'Review'];

      const buildBody = () => {
        const sh = curSheet(), st = getActiveCell().style || defaultStyle();
        if (curTab === 'Home') {
          return `
            <div class="oe-cap">Font Format</div>
            <div class="oe-card">
              <div class="oe-fmt-row">
                <button class="oe-fmt-btn ${st.bold ? 'on' : ''}" data-ht="bold"><b>B</b></button>
                <button class="oe-fmt-btn ${st.italic ? 'on' : ''}" data-ht="italic"><i>I</i></button>
                <button class="oe-fmt-btn ${st.underline ? 'on' : ''}" data-ht="underline"><u>U</u></button>
                <button class="oe-fmt-btn ${st.strike ? 'on' : ''}" data-ht="strike"><s>S</s></button>
              </div>
              <button class="oe-row" data-ht="font"><span class="oe-rlbl">Font</span><span class="oe-rval">${esc(st.fontName || 'Calibri')} ›</span></button>
              <div class="oe-row"><span class="oe-rlbl">Size</span><div class="oe-step"><button data-ht="sz-">-</button><b>${st.fontSize || 11}</b><button data-ht="sz+">+</button></div></div>
              <button class="oe-row" data-ht="fcol"><span class="oe-rlbl">Font Color</span><span class="oe-rval"><i style="width:18px;height:18px;border-radius:50%;background:${esc(st.color || '#111')};border:1px solid #666;display:inline-block"></i> ›</span></button>
              <button class="oe-row" data-ht="fill"><span class="oe-rlbl">Fill Color</span><span class="oe-rval"><i style="width:18px;height:18px;border-radius:50%;background:${esc(st.fill || '#ffffff')};border:1px solid #666;display:inline-block"></i> ›</span></button>
            </div>
            <div class="oe-cap">Alignment &amp; Number Format</div>
            <div class="oe-card">
              <div class="oe-fmt-row">
                <button class="oe-fmt-btn ${st.hAlign === 'left' ? 'on' : ''}" data-ht="al-left">L</button>
                <button class="oe-fmt-btn ${st.hAlign === 'center' ? 'on' : ''}" data-ht="al-center">C</button>
                <button class="oe-fmt-btn ${st.hAlign === 'right' ? 'on' : ''}" data-ht="al-right">R</button>
                <button class="oe-fmt-btn ${st.wrap ? 'on' : ''}" data-ht="wrap">Wrap</button>
                <button class="oe-fmt-btn" data-ht="merge">Merge</button>
              </div>
              <button class="oe-row" data-ht="numfmt"><span class="oe-rlbl">Number Format</span><span class="oe-rval">${esc(st.numFmt || 'General')} ›</span></button>
              <button class="oe-row" data-ht="borders"><span class="oe-rlbl">Borders</span><span class="oe-rval">${esc(st.border || 'None')} ›</span></button>
            </div>
            <div class="oe-cap">Adjust Row &amp; Column</div>
            <div class="oe-card">
              <div class="oe-fmt-row">
                <button class="oe-fmt-btn" data-ht="autosum">Σ AutoSum</button>
                <button class="oe-fmt-btn" data-ht="fill-pop">Fill ▸</button>
              </div>
              <button class="oe-row" data-ht="autofit-c"><span class="oe-rlbl">AutoFit Column Width</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-ht="autofit-r"><span class="oe-rlbl">AutoFit Row Height</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-ht="ins-r"><span class="oe-rlbl">Insert Row Above</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-ht="del-r"><span class="oe-rlbl">Delete Selected Row</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-ht="ins-c"><span class="oe-rlbl">Insert Column Left</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-ht="del-c"><span class="oe-rlbl">Delete Selected Column</span><span class="oe-rval">›</span></button>
            </div>`;
        }
        if (curTab === 'View') {
          return `
            <div class="oe-qrow">
              <button class="oe-qbtn" data-vt="find"><span>Find</span></button>
              <button class="oe-qbtn" data-vt="fit"><span>Fit</span></button>
              <button class="oe-qbtn" data-vt="z+"><span>Zoom +</span></button>
              <button class="oe-qbtn" data-vt="z-"><span>Zoom −</span></button>
            </div>
            <div class="oe-card">
              <div class="oe-row"><span class="oe-rlbl">Show Sum</span><button class="oe-sw ${showSum ? 'on' : ''}" data-vt="showsum"></button></div>
              <button class="oe-row" data-vt="goto"><span class="oe-rlbl">Go to Cells</span><span class="oe-rval">›</span></button>
              <div class="oe-row"><span class="oe-rlbl">Highlight Row &amp; Column</span><button class="oe-sw ${highlightCross ? 'on' : ''}" data-vt="cross"></button></div>
              <button class="oe-row" data-vt="freeze"><span class="oe-rlbl">Freeze Panes</span><span class="oe-rval">${sh.freeze.r || sh.freeze.c ? `${sh.freeze.r}R ${sh.freeze.c}C` : 'Off'} ›</span></button>
              <div class="oe-row"><span class="oe-rlbl">Show Gridlines</span><button class="oe-sw ${sh.showGrid ? 'on' : ''}" data-vt="grid"></button></div>
              <div class="oe-row"><span class="oe-rlbl">Show Headings</span><button class="oe-sw ${sh.showHeaders ? 'on' : ''}" data-vt="hdrs"></button></div>
            </div>`;
        }
        if (curTab === 'Insert') {
          const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
          const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
          const hasMulti = sr2 > sr1 || sc2 > sc1;
          return `
            <div class="oe-qrow">
              <button class="oe-qbtn" data-it="row"><span>Row</span></button>
              <button class="oe-qbtn" data-it="col"><span>Column</span></button>
              <button class="oe-qbtn" data-it="fx"><span>Function</span></button>
              <button class="oe-qbtn" data-it="sum"><span>AutoSum</span></button>
            </div>
            <div class="oe-card">
              <button class="oe-row" data-it="chart"><span class="oe-rlbl">Chart</span><span class="oe-rval">${hasMulti ? `${refStr(sr1, sc1)}:${refStr(sr2, sc2)}` : 'Select data'} ›</span></button>
            </div>
            <div id="ox-ins-msg" style="display:none;color:#fbbf24;font-size:12.5px;font-weight:700;padding:6px 4px;text-align:center"></div>`;
        }
        if (curTab === 'Data') {
          const hasFltActive = Object.keys(sh.colFilters || {}).length > 0 || (sh.hiddenRows && sh.hiddenRows.size > 0);
          return `
            <div class="oe-qrow">
              <button class="oe-qbtn" data-dt="sort"><span>Sort</span></button>
              <button class="oe-qbtn" data-dt="filter"><span>${sh.filterRange ? 'Filter Off' : 'Filter'}</span></button>
              <button class="oe-qbtn" data-dt="clearfilter"><span>${hasFltActive ? 'Clear Filter ●' : 'Clear Filter'}</span></button>
              <button class="oe-qbtn" data-dt="recalc"><span>Recalculate</span></button>
            </div>
            <div class="oe-card">
              <button class="oe-row" data-dt="asc"><span class="oe-rlbl">Quick Sort A→Z (Column ${colToName(sel.c1)})</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-dt="desc"><span class="oe-rlbl">Quick Sort Z→A (Column ${colToName(sel.c1)})</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-dt="dedup"><span class="oe-rlbl">Remove Duplicates</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-dt="condfmt"><span class="oe-rlbl">Conditional Formatting (Highlight &gt; Avg)</span><span class="oe-rval">›</span></button>
              <button class="oe-row" data-dt="splitcol"><span class="oe-rlbl">Split Column by Comma</span><span class="oe-rval">›</span></button>
            </div>`;
        }
        return `
          <div class="oe-card">
            <button class="oe-row" data-rt="info"><span class="oe-rlbl">Document Information</span><span class="oe-rval">${wb.sheets.length} sheet(s)</span></button>
            <button class="oe-row" data-rt="recalc"><span class="oe-rlbl">Verify Formulas</span><span class="oe-rval">OK</span></button>
          </div>`;
      };

      const renderInside = (body) => {
        body.innerHTML = `<div class="oe-tabs">${TABS.map((t) => `<button class="oe-tab ${t === curTab ? 'on' : ''}" data-ot="${t}">${t}</button>`).join('')}</div><div id="oe-tc" style="padding:10px 4px">${buildBody()}</div>`;
      };

      shell.openSheet({
        title: 'Tools',
        tall: true,
        bodyHtml: '',
        onMount: (bd, body) => {
          renderInside(body);
          bd.addEventListener('click', (e) => {
            const tb = e.target.closest('[data-ot]');
            if (tb) { curTab = tb.dataset.ot; renderInside(body); return; }

            const ht = e.target.closest('[data-ht]');
            if (ht) {
              const a = ht.dataset.ht, sh = curSheet(), st = getActiveCell().style || defaultStyle();
              if (a === 'bold') applyRangeStyle((s) => ({ ...s, bold: !st.bold }));
              else if (a === 'italic') applyRangeStyle((s) => ({ ...s, italic: !st.italic }));
              else if (a === 'underline') applyRangeStyle((s) => ({ ...s, underline: !st.underline }));
              else if (a === 'strike') applyRangeStyle((s) => ({ ...s, strike: !st.strike }));
              else if (a === 'sz+') applyRangeStyle((s) => ({ ...s, fontSize: Math.min(48, (s.fontSize || 11) + 1) }));
              else if (a === 'sz-') applyRangeStyle((s) => ({ ...s, fontSize: Math.max(7, (s.fontSize || 11) - 1) }));
              else if (a === 'fcol') { shell.openColorPicker({ title: 'Font Color', currentColor: st.color, onSelect: (c) => applyRangeStyle({ color: c }) }); return; }
              else if (a === 'fill') { shell.openColorPicker({ title: 'Fill Color', currentColor: st.fill || '#ffffff', onSelect: (c) => applyRangeStyle({ fill: c }) }); return; }
              else if (a === 'al-left' || a === 'al-center' || a === 'al-right') applyRangeStyle({ hAlign: a.slice(3) });
              else if (a === 'wrap') applyRangeStyle((s) => ({ ...s, wrap: !st.wrap }));
              else if (a === 'merge') toggleMerge();
              else if (a === 'numfmt') {
                const cycle = ['General', '0.00', '$#,##0.00', '0%', 'yyyy-mm-dd', 'Text'];
                applyRangeStyle({ numFmt: cycle[(cycle.indexOf(st.numFmt) + 1) % cycle.length] });
              } else if (a === 'borders') {
                const cycle = ['', 'all', 'thick'];
                applyRangeStyle({ border: cycle[(cycle.indexOf(st.border || '') + 1) % cycle.length] });
              } else if (a === 'autofit-c') {
                pushHist();
                let maxLen = 6;
                for (let rr = 0; rr <= sh.maxR; rr++) { const cl = sh.cells.get(`${rr},${sel.c1}`); if (cl) maxLen = Math.max(maxLen, String(cl.v ?? '').length); }
                sh.colWidths[sel.c1] = Math.min(280, maxLen * 9 + 18); renderGrid();
              } else if (a === 'fill-pop') {
                shell.openSheet({
                  title: 'Fill',
                  bodyHtml: `<div class="oe-card">
                    <button class="oe-row" data-fdir="drag"><span class="oe-rlbl">Drag Arrow to Fill Cells</span><span class="oe-rval">›</span></button>
                    <button class="oe-row" data-fdir="down"><span class="oe-rlbl">Fill Down</span><span class="oe-rval">↓</span></button>
                    <button class="oe-row" data-fdir="right"><span class="oe-rlbl">Fill Right</span><span class="oe-rval">→</span></button>
                    <button class="oe-row" data-fdir="up"><span class="oe-rlbl">Fill Up</span><span class="oe-rval">↑</span></button>
                    <button class="oe-row" data-fdir="left"><span class="oe-rlbl">Fill Left</span><span class="oe-rval">←</span></button>
                    <button class="oe-row" data-fdir="series"><span class="oe-rlbl">Fill Sequential Numbers</span><span class="oe-rval">1,2…</span></button>
                  </div>`,
                  onMount: (fbd) => fbd.addEventListener('click', (ev2) => {
                    const fd = ev2.target.closest('[data-fdir]')?.dataset.fdir;
                    if (!fd) return;
                    shell.closeSheet();
                    if (fd === 'drag') { enterFillMode(); return; }
                    const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
                    const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
                    if (fd === 'series') {
                      const srcRow = { r1: sr1, c1: sc1, r2: Math.min(sr2, sr1 + 1), c2: sc2 };
                      applyDirectionalFill(srcRow, { r1: sr1, c1: sc1, r2: Math.max(sr2, sr1 + 9), c2: sc2 }, 'down', 'series');
                    } else if (fd === 'down') applyDirectionalFill({ r1: sr1, c1: sc1, r2: sr1, c2: sc2 }, { r1: sr1, c1: sc1, r2: Math.max(sr2, sr1 + 1), c2: sc2 }, 'down', 'copy');
                    else if (fd === 'right') applyDirectionalFill({ r1: sr1, c1: sc1, r2: sr2, c2: sc1 }, { r1: sr1, c1: sc1, r2: sr2, c2: Math.max(sc2, sc1 + 1) }, 'right', 'copy');
                    else if (fd === 'up' && sr1 > 0) applyDirectionalFill({ r1: sr2, c1: sc1, r2: sr2, c2: sc2 }, { r1: Math.max(0, sr1 - 1), c1: sc1, r2: sr2, c2: sc2 }, 'up', 'copy');
                    else if (fd === 'left' && sc1 > 0) applyDirectionalFill({ r1: sr1, c1: sc2, r2: sr2, c2: sc2 }, { r1: sr1, c1: Math.max(0, sc1 - 1), r2: sr2, c2: sc2 }, 'left', 'copy');
                  })
                });
                return;
              } else if (a === 'autofit-r') {
                pushHist(); sh.rowHeights[sel.r1] = 38; renderGrid();
              } else if (a === 'ins-r') insertRow(sel.r1);
              else if (a === 'del-r') deleteRow(sel.r1);
              else if (a === 'ins-c') insertCol(sel.c1);
              else if (a === 'del-c') deleteCol(sel.c1);
              else if (a === 'autosum') { shell.closeSheet(); insertAutoSum(); return; }
              renderInside(body);
              return;
            }

            const vt = e.target.closest('[data-vt]');
            if (vt) {
              const a = vt.dataset.vt, sh = curSheet();
              if (a === 'showsum') { showSum = !showSum; updateTopStats(); }
              else if (a === 'cross') { highlightCross = !highlightCross; renderGrid(); }
              else if (a === 'grid') { sh.showGrid = !sh.showGrid; renderGrid(); }
              else if (a === 'hdrs') { sh.showHeaders = !sh.showHeaders; renderGrid(); }
              else if (a === 'freeze') { pushHist(); sh.freeze = (sh.freeze.r || sh.freeze.c) ? { r: 0, c: 0 } : { r: Math.max(1, sel.r1), c: sel.c1 }; renderGrid(); }
              else if (a === 'fit') { if (pz) pz.setScale(1.0); else { zoom = 1; renderGrid(); shell.showZoomToast(100); } }
              else if (a === 'z+') { if (pz) pz.setScale(Math.min(4.0, +(zoom + 0.25).toFixed(2))); else { zoom = Math.min(4.0, +(zoom + 0.25).toFixed(2)); renderGrid(); shell.showZoomToast(zoom * 100); } }
              else if (a === 'z-') { if (pz) pz.setScale(Math.max(0.25, +(zoom - 0.25).toFixed(2))); else { zoom = Math.max(0.25, +(zoom - 0.25).toFixed(2)); renderGrid(); shell.showZoomToast(zoom * 100); } }
              else if (a === 'goto') { shell.closeSheet(); openGotoCellSheet(); return; }
              else if (a === 'find') { shell.closeSheet(); openFindReplace(); return; }
              renderInside(body);
              return;
            }

            const it = e.target.closest('[data-it]');
            if (it) {
              const a = it.dataset.it;
              if (a === 'chart') {
                const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
                const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
                if (sr1 === sr2 && sc1 === sc2) {
                  const msgEl = bd.querySelector('#ox-ins-msg');
                  if (msgEl) { msgEl.textContent = 'Select the data first'; msgEl.style.display = 'block'; }
                  if (window.toast) toast('Select the data first');
                  return;
                }
                shell.closeSheet();
                openInsertChartSheet({ r1: sr1, c1: sc1, r2: sr2, c2: sc2 });
                return;
              }
              shell.closeSheet();
              if (a === 'row') insertRow(sel.r1);
              else if (a === 'col') insertCol(sel.c1);
              else if (a === 'sum') insertAutoSum();
              else if (a === 'fx') { startEditing(); if (!finp.value.startsWith('=')) finp.value = '=SUM('; }
              return;
            }

            const dt = e.target.closest('[data-dt]');
            if (dt) {
              const a = dt.dataset.dt, sh = curSheet();
              if (a === 'recalc') { ev.recalculateAll(); renderGrid(); window.toast && toast('Recalculated'); }
              else if (a === 'sort') { shell.closeSheet(); openSortSheet(); return; }
              else if (a === 'asc' || a === 'desc') { sortColumn(sel.c1, a === 'asc', true); }
              else if (a === 'filter') { shell.closeSheet(); toggleFilterRange(); return; }
              else if (a === 'clearfilter') { shell.closeSheet(); clearSheetFilter(); return; }
              else if (a === 'condfmt') applyConditionalHighlightAboveAvg();
              else if (a === 'splitcol') splitColumnByComma(sel.c1);
              else if (a === 'dedup') removeDuplicateRows(sel.c1);
              renderInside(body);
            }
          });
        }
      });
    };

    const toggleMerge = () => {
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
      if (sr1 === sr2 && sc1 === sc2) return;
      pushHist();
      const sh = curSheet();
      const existing = sh.merges.findIndex((m) => m.r1 === sr1 && m.c1 === sc1 && m.r2 === sr2 && m.c2 === sc2);
      if (existing >= 0) sh.merges.splice(existing, 1);
      else {
        sh.merges = sh.merges.filter((m) => m.r2 < sr1 || m.r1 > sr2 || m.c2 < sc1 || m.c1 > sc2);
        sh.merges.push({ r1: sr1, c1: sc1, r2: sr2, c2: sc2 });
      }
      renderGrid(true);
    };

    const insertRow = (atR) => {
      pushHist();
      const sh = curSheet();
      const next = new Map();
      for (const [rc, cell] of sh.cells.entries()) {
        const [r, c] = rc.split(',').map(Number);
        next.set(`${r >= atR ? r + 1 : r},${c}`, cell);
      }
      sh.cells = next; sh.maxR++;
      sh.merges = sh.merges.map((m) => ({ ...m, r1: m.r1 >= atR ? m.r1 + 1 : m.r1, r2: m.r2 >= atR ? m.r2 + 1 : m.r2 }));
      ev.recalculateAll(); renderGrid();
    };

    const deleteRow = (atR) => {
      pushHist();
      const sh = curSheet();
      const next = new Map();
      for (const [rc, cell] of sh.cells.entries()) {
        const [r, c] = rc.split(',').map(Number);
        if (r === atR) continue;
        next.set(`${r > atR ? r - 1 : r},${c}`, cell);
      }
      sh.cells = next;
      ev.recalculateAll(); renderGrid();
    };

    const insertCol = (atC) => {
      pushHist();
      const sh = curSheet();
      const next = new Map();
      for (const [rc, cell] of sh.cells.entries()) {
        const [r, c] = rc.split(',').map(Number);
        next.set(`${r},${c >= atC ? c + 1 : c}`, cell);
      }
      sh.cells = next; sh.maxC++;
      ev.recalculateAll(); renderGrid();
    };

    const deleteCol = (atC) => {
      pushHist();
      const sh = curSheet();
      const next = new Map();
      for (const [rc, cell] of sh.cells.entries()) {
        const [r, c] = rc.split(',').map(Number);
        if (c === atC) continue;
        next.set(`${r},${c > atC ? c - 1 : c}`, cell);
      }
      sh.cells = next;
      ev.recalculateAll(); renderGrid();
    };

    const insertAutoSum = () => {
      const sh = curSheet();
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
      pushHist();
      if (sr1 !== sr2 || sc1 !== sc2) {
        // Range selected: place =SUM(...) below if empty, else beside it!
        const dstR = Math.min(sh.maxR, sr2 + 1);
        const belowBusy = dstR === sr2 || [...Array(sc2 - sc1 + 1)].every((_, i) => {
          const cl = sh.cells.get(`${dstR},${sc1 + i}`);
          return cl && (cl.v !== '' && cl.v != null);
        });
        if (!belowBusy && dstR > sr2) {
          for (let c = sc1; c <= sc2; c++) {
            setCellValue(dstR, c, `=SUM(${refStr(sr1, c)}:${refStr(sr2, c)})`, sh);
          }
          sel = { r1: dstR, c1: sc1, r2: dstR, c2: sc2 };
        } else {
          const dstC = Math.min(sh.maxC, sc2 + 1);
          for (let r = sr1; r <= sr2; r++) {
            setCellValue(r, dstC, `=SUM(${refStr(r, sc1)}:${refStr(r, sc2)})`, sh);
          }
          sel = { r1: sr1, c1: dstC, r2: sr2, c2: dstC };
        }
      } else {
        let rTop = sel.r1 - 1;
        while (rTop >= 0 && typeof (sh.cells.get(`${rTop},${sel.c1}`)?.v) === 'number') rTop--;
        const startR = Math.min(sel.r1, rTop + 1);
        let expr = startR < sel.r1 ? `=SUM(${refStr(startR, sel.c1)}:${refStr(sel.r1 - 1, sel.c1)})` : '';
        if (!expr) {
          let cLeft = sel.c1 - 1;
          while (cLeft >= 0 && typeof (sh.cells.get(`${sel.r1},${cLeft}`)?.v) === 'number') cLeft--;
          const startC = Math.min(sel.c1, cLeft + 1);
          expr = startC < sel.c1 ? `=SUM(${refStr(sel.r1, startC)}:${refStr(sel.r1, sel.c1 - 1)})` : '=SUM(A1:A5)';
        }
        setCellValue(sel.r1, sel.c1, expr, sh);
      }
      renderGrid(true);
    };

    const parseFilterBounds = (sh) => {
      if (!sh.filterRange) return null;
      const fp = sh.filterRange.split(':');
      const fp1 = parseRef(fp[0] || 'A1'), fp2 = parseRef(fp[1] || fp[0] || 'A1');
      if (!fp1 || !fp2) return null;
      return { r1: fp1.r, c1: Math.min(fp1.c, fp2.c), r2: Math.max(fp1.r, fp2.r), c2: Math.max(fp1.c, fp2.c) };
    };

    const getCellDispText = (cell) => (cell && cell.v !== '' && cell.v != null ? formatValue(cell.v, cell.style?.numFmt) : '(Blank)');

    const applyColFilters = (sh) => {
      sh.hiddenRows.clear();
      const b = parseFilterBounds(sh);
      if (!b || !sh.colFilters) return;
      const active = Object.entries(sh.colFilters).filter(([, flt]) => flt && (flt.numOp || flt.values));
      if (!active.length) return;
      let lastDataR = b.r1;
      for (const rc of sh.cells.keys()) {
        const [rr, cc] = rc.split(',').map(Number);
        if (rr > b.r1 && rr <= Math.max(b.r2, sh.maxR) && cc >= b.c1 && cc <= b.c2) lastDataR = Math.max(lastDataR, rr);
      }
      const endR = Math.min(b.r2, lastDataR);
      for (let r = b.r1 + 1; r <= endR; r++) {
        let ok = true;
        for (const [cStr, flt] of active) {
          const c = +cStr;
          const cell = sh.cells.get(`${r},${c}`);
          if (flt.numOp) {
            const rawV = cell ? cell.v : '';
            const numV = typeof rawV === 'number' ? rawV : (typeof rawV === 'string' && rawV.trim() !== '' && !isNaN(+rawV) ? +rawV : NaN);
            const v1 = parseFloat(flt.v1), v2 = parseFloat(flt.v2);
            if (isNaN(numV)) { ok = false; break; }
            if (flt.numOp === 'gt' && !(numV > v1)) { ok = false; break; }
            if (flt.numOp === 'lt' && !(numV < v1)) { ok = false; break; }
            if (flt.numOp === 'between' && !(numV >= Math.min(v1, v2) && numV <= Math.max(v1, v2))) { ok = false; break; }
          } else if (flt.values) {
            if (!flt.values.has(getCellDispText(cell))) { ok = false; break; }
          }
        }
        if (!ok) sh.hiddenRows.add(r);
      }
    };

    const toggleFilterRange = () => {
      const sh = curSheet();
      pushHist();
      if (sh.filterRange) {
        sh.filterRange = null;
        sh.colFilters = {};
        sh.hiddenRows.clear();
        renderGrid(true);
        if (window.toast) toast('Filter removed');
        return;
      }
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
      if (sr2 > sr1) {
        sh.filterRange = `${refStr(sr1, sc1)}:${refStr(sr2, sc2)}`;
      } else {
        let maxR = 1, maxC = 0;
        for (const rc of sh.cells.keys()) {
          const [rr, cc] = rc.split(',').map(Number);
          maxR = Math.max(maxR, rr);
          maxC = Math.max(maxC, cc);
        }
        sh.filterRange = `${refStr(0, 0)}:${refStr(maxR, maxC)}`;
      }
      sh.colFilters = sh.colFilters || {};
      renderGrid(true);
      if (window.toast) toast('AutoFilter enabled');
    };

    const clearSheetFilter = () => {
      const sh = curSheet();
      pushHist();
      sh.colFilters = {};
      sh.hiddenRows.clear();
      renderGrid(true);
      if (window.toast) toast('Filter cleared');
    };

    const openFilterSheet = (col) => {
      const sh = curSheet();
      const b = parseFilterBounds(sh) || { r1: 0, c1: 0, r2: sh.maxR, c2: sh.maxC };
      let lastDataR = b.r1;
      for (const rc of sh.cells.keys()) {
        const [rr, cc] = rc.split(',').map(Number);
        if (rr > b.r1 && rr <= Math.max(b.r2, sh.maxR) && cc >= b.c1 && cc <= b.c2) lastDataR = Math.max(lastDataR, rr);
      }
      const endR = Math.min(b.r2, lastDataR);
      const counts = new Map();
      let numCount = 0, strCount = 0;
      for (let r = b.r1 + 1; r <= endR; r++) {
        const cell = sh.cells.get(`${r},${col}`);
        const disp = getCellDispText(cell);
        counts.set(disp, (counts.get(disp) || 0) + 1);
        if (cell && cell.v !== '' && cell.v != null) {
          if (typeof cell.v === 'number' || (!isNaN(+cell.v) && String(cell.v).trim() !== '')) numCount++;
          else strCount++;
        }
      }
      const uniq = [...counts.keys()].sort((a, b2) => {
        if (a === '(Blank)') return 1;
        if (b2 === '(Blank)') return -1;
        const na = +a, nb = +b2;
        if (!isNaN(na) && !isNaN(nb)) return na - nb;
        return a.localeCompare(b2);
      });
      const existing = sh.colFilters?.[col];
      const selected = existing?.values ? new Set(existing.values) : new Set();
      const isNumCol = numCount > 0 && numCount >= strCount;
      const hdrTxt = sh.cells.get(`${b.r1},${col}`)?.v ?? colToName(col);

      shell.openSheet({
        title: `Filter: ${colToName(col)} (${String(hdrTxt)})`,
        tall: true,
        bodyHtml: `
          ${isNumCol ? `
            <div class="ox-fnum">
              <div style="font-size:11px;font-weight:700;color:#9ca3af;text-transform:uppercase">Number Filter</div>
              <select class="ox-fin" id="ox-fnum-op">
                <option value="" ${!existing?.numOp ? 'selected' : ''}>Use Value Checklist</option>
                <option value="gt" ${existing?.numOp === 'gt' ? 'selected' : ''}>Greater than (&gt;)</option>
                <option value="lt" ${existing?.numOp === 'lt' ? 'selected' : ''}>Less than (&lt;)</option>
                <option value="between" ${existing?.numOp === 'between' ? 'selected' : ''}>Between…</option>
              </select>
              <div id="ox-fnum-vals" style="display:${existing?.numOp ? 'flex' : 'none'};gap:6px">
                <input class="ox-fin" id="ox-fnum-v1" type="number" step="any" placeholder="Value" value="${esc(existing?.v1 || '')}">
                <input class="ox-fin" id="ox-fnum-v2" type="number" step="any" placeholder="Max" value="${esc(existing?.v2 || '')}" style="display:${existing?.numOp === 'between' ? 'block' : 'none'}">
              </div>
            </div>` : ''}
          <input class="ox-fin" id="ox-fsearch" placeholder="Search values…" style="margin-bottom:8px">
          <label class="ox-fitem" style="border-bottom:1px solid #2b2d36;margin-bottom:4px;font-weight:700;min-height:48px">
            <input type="checkbox" id="ox-fselall">
            <span>Select All</span><small id="ox-fsel-cnt">${selected.size} selected</small>
          </label>
          <div class="ox-flist" id="ox-flist"></div>
          <div id="ox-fhint" style="font-size:11.5px;color:#9ca3af;text-align:center;min-height:16px"></div>
          <div style="display:flex;gap:8px;margin-top:8px">
            <button id="ox-fclr" style="flex:1;min-height:48px;padding:11px;border-radius:10px;border:1px solid #353844;background:#26272b;color:#e5e7eb;font-weight:700;cursor:pointer">Clear Column</button>
            <button id="ox-fapply" style="flex:1.4;min-height:48px;padding:11px;border-radius:10px;border:0;background:#16a34a;color:#fff;font-weight:800;cursor:pointer">Apply Filter</button>
          </div>`,
        onMount: (bd) => {
          const listEl = bd.querySelector('#ox-flist');
          const searchEl = bd.querySelector('#ox-fsearch');
          const allEl = bd.querySelector('#ox-fselall');
          const cntEl = bd.querySelector('#ox-fsel-cnt');
          const hintEl = bd.querySelector('#ox-fhint');
          const applyBtn = bd.querySelector('#ox-fapply');
          const numOpEl = bd.querySelector('#ox-fnum-op');
          const numValsEl = bd.querySelector('#ox-fnum-vals');
          const numV1 = bd.querySelector('#ox-fnum-v1');
          const numV2 = bd.querySelector('#ox-fnum-v2');
          let vis = uniq;

          const syncMeta = () => {
            let visSel = 0;
            for (const u of vis) if (selected.has(u)) visSel++;
            allEl.checked = vis.length > 0 && visSel === vis.length;
            allEl.indeterminate = visSel > 0 && visSel < vis.length;
            if (cntEl) cntEl.textContent = `${selected.size} selected`;
            const hasNum = !!(numOpEl && numOpEl.value);
            const canApply = hasNum || selected.size > 0;
            applyBtn.disabled = !canApply;
            if (hintEl) hintEl.textContent = canApply ? '' : 'Select at least one value';
          };

          const drawList = () => {
            const q = searchEl.value.trim().toLowerCase();
            vis = uniq.filter((u) => !q || u.toLowerCase().includes(q));
            listEl.innerHTML = vis.map((u, idx) => `
              <label class="ox-fitem" style="min-height:48px">
                <input type="checkbox" data-ui="${idx}" data-fv="${esc(u)}" ${selected.has(u) ? 'checked' : ''}>
                <span>${esc(u)}</span><small>${counts.get(u)}</small>
              </label>`).join('');
            syncMeta();
          };
          drawList();

          searchEl.addEventListener('input', drawList);
          listEl.addEventListener('change', (ev2) => {
            const cb = ev2.target.closest('input[data-fv]');
            if (!cb) return;
            if (cb.checked) selected.add(cb.dataset.fv);
            else selected.delete(cb.dataset.fv);
            syncMeta();
          });
          allEl.addEventListener('change', () => {
            const allOn = vis.length > 0 && vis.every((u) => selected.has(u));
            for (const u of vis) {
              if (allOn) selected.delete(u);
              else selected.add(u);
            }
            drawList();
          });
          if (numOpEl) {
            numOpEl.addEventListener('change', () => {
              const op = numOpEl.value;
              numValsEl.style.display = op ? 'flex' : 'none';
              numV2.style.display = op === 'between' ? 'block' : 'none';
              syncMeta();
            });
          }
          bd.querySelector('#ox-fclr').addEventListener('click', () => {
            pushHist();
            if (sh.colFilters) delete sh.colFilters[col];
            applyColFilters(sh);
            shell.closeSheet();
            renderGrid(true);
          });
          bd.querySelector('#ox-fapply').addEventListener('click', () => {
            pushHist();
            sh.colFilters = sh.colFilters || {};
            const op = numOpEl ? numOpEl.value : '';
            if (op) {
              sh.colFilters[col] = { numOp: op, v1: numV1.value, v2: numV2.value };
            } else if (selected.size === uniq.length) {
              delete sh.colFilters[col];
            } else {
              sh.colFilters[col] = { values: new Set(selected) };
            }
            applyColFilters(sh);
            shell.closeSheet();
            renderGrid(true);
          });
        }
      });
    };

    const remapFormulaAfterSort = (formula, oldToNew, sameSheetName) => {
      if (!formula || !formula.startsWith('=')) return formula;
      const re = /"([^"]|"")*"|((?:'[^']+'|[A-Za-z0-9_]+)!)?(\$?)([A-Z]{1,3})(\$?)(\d+)(?::(\$?)([A-Z]{1,3})(\$?)(\d+))?/g;
      return formula.replace(re, (full, _s, shPfx, d1, c1s, d2, r1s, d3, c2s, d4, r2s) => {
        if (!c1s) return full; // string literal
        if (shPfx) {
          const cleanSh = shPfx.slice(0, -1).replace(/^'|'$/g, '');
          if (cleanSh.toLowerCase() !== sameSheetName.toLowerCase()) return full;
        }
        const r1 = parseInt(r1s, 10) - 1;
        if (c2s) {
          const r2 = parseInt(r2s, 10) - 1;
          if (r1 === r2 && !d2 && !d4 && oldToNew.has(r1)) {
            const nr = oldToNew.get(r1) + 1;
            return `${shPfx || ''}${d1}${c1s}${d2}${nr}:${d3}${c2s}${d4}${nr}`;
          }
          return full; // preserve multi-row ranges e.g. B2:B10
        }
        if (!d2 && oldToNew.has(r1)) {
          return `${shPfx || ''}${d1}${c1s}${d2}${oldToNew.get(r1) + 1}`;
        }
        return full;
      });
    };

    const sortColumn = (col, asc, hasHeader = true) => {
      pushHist();
      const sh = curSheet();
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      let minR = hasHeader ? 1 : 0, maxR = -1;
      if (sr2 > sr1) {
        minR = hasHeader ? sr1 + 1 : sr1;
        maxR = sr2;
      } else {
        for (const k of sh.cells.keys()) {
          const r = +k.split(',')[0];
          if (r >= minR) maxR = Math.max(maxR, r);
        }
        // Keep trailing summary row (with vertical range formula) anchored at bottom
        if (maxR > minR + 1) {
          let isTrailingSummary = false;
          for (let c = 0; c <= sh.maxC; c++) {
            const f = sh.cells.get(`${maxR},${c}`)?.f || '';
            if (/[A-Z]{1,3}\d+:[A-Z]{1,3}\d+/.test(f)) { isTrailingSummary = true; break; }
          }
          if (isTrailingSummary) maxR--;
        }
      }
      const rIdx = [];
      for (let r = minR; r <= maxR; r++) {
        let hasAny = false;
        for (let c = 0; c <= sh.maxC; c++) if (sh.cells.has(`${r},${c}`)) { hasAny = true; break; }
        if (hasAny) rIdx.push(r);
      }
      if (rIdx.length < 2) { renderGrid(); return; }
      const recs = rIdx.map((r) => {
        const rowMap = new Map();
        for (let c = 0; c <= sh.maxC; c++) if (sh.cells.has(`${r},${c}`)) rowMap.set(c, sh.cells.get(`${r},${c}`));
        const keyVal = rowMap.get(col)?.v ?? '';
        const ht = sh.rowHeights[r];
        const hid = sh.hiddenRows.has(r);
        return { r, keyVal, rowMap, ht, hid };
      });
      recs.sort((a, b) => {
        const va = a.keyVal, vb = b.keyVal;
        const ea = va === '' || va == null, eb = vb === '' || vb == null;
        if (ea && eb) return 0;
        if (ea) return 1;
        if (eb) return -1;
        const na = typeof va === 'number' ? va : (typeof va === 'string' && va.trim() !== '' && !isNaN(+va) ? +va : NaN);
        const nb = typeof vb === 'number' ? vb : (typeof vb === 'string' && vb.trim() !== '' && !isNaN(+vb) ? +vb : NaN);
        const cmp = (!isNaN(na) && !isNaN(nb)) ? (na - nb) : String(va).toLowerCase().localeCompare(String(vb).toLowerCase());
        return asc ? cmp : -cmp;
      });
      const oldToNew = new Map();
      recs.forEach((rec, idx) => oldToNew.set(rec.r, rIdx[idx]));
      for (const r of rIdx) {
        for (let c = 0; c <= sh.maxC; c++) sh.cells.delete(`${r},${c}`);
        delete sh.rowHeights[r];
        sh.hiddenRows.delete(r);
      }
      recs.forEach((rec, idx) => {
        const tr = rIdx[idx];
        if (rec.ht) sh.rowHeights[tr] = rec.ht;
        if (rec.hid) sh.hiddenRows.add(tr);
        for (const [c, cell] of rec.rowMap.entries()) {
          if (cell.f) cell.f = remapFormulaAfterSort(cell.f, oldToNew, sh.name);
          sh.cells.set(`${tr},${c}`, cell);
        }
      });
      for (const [rc, cell] of sh.cells.entries()) {
        const rr = +rc.split(',')[0];
        if (!oldToNew.has(rr) && cell.f) cell.f = remapFormulaAfterSort(cell.f, oldToNew, sh.name);
      }
      ev.rebuildGraph();
      ev.recalculateAll();
      renderGrid(true);
    };

    const openInsertChartSheet = (range) => {
      const sh = curSheet();
      const types = [
        { k: 'column', name: 'Column' },
        { k: 'bar', name: 'Bar' },
        { k: 'line', name: 'Line' },
        { k: 'pie', name: 'Pie' }
      ];
      const dummyBase = { range, title: '', showLegend: false, showLabels: false, themeIdx: 0 };
      const previewData = extractChartData(sh, dummyBase);
      shell.openSheet({
        title: `Insert Chart (${refStr(range.r1, range.c1)}:${refStr(range.r2, range.c2)})`,
        bodyHtml: `<div class="ox-ch-grid">${types.map((t) => `
          <button type="button" class="ox-ch-pick" data-chtype="${t.k}">
            <div style="width:100%;height:96px;border-radius:6px;overflow:hidden;background:#fff">${renderChartSvg({ ...dummyBase, type: t.k }, previewData, 150, 96)}</div>
            <b style="font-size:13px">${t.name}</b>
          </button>`).join('')}</div>`,
        onMount: (bd) => bd.addEventListener('click', (e) => {
          const tp = e.target.closest('[data-chtype]')?.dataset.chtype;
          if (!tp) return;
          shell.closeSheet();
          pushHist();
          sh.charts = sh.charts || [];
          const { colX, rowY } = getCellOffsets(sh);
          const baseX = sh.showHeaders ? ROW_HDR_W() : 0;
          const baseY = sh.showHeaders ? COL_HDR_H() : 0;
          const relX = Math.max(8, Math.round(((colX[range.c1] || baseX) - baseX) / (zoom || 1)));
          const relY = Math.max(8, Math.round(((rowY[range.r2 + 1] || baseY) - baseY) / (zoom || 1)) + 10);
          const chObj = {
            id: 'ch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
            type: tp,
            range: { ...range },
            x: relX,
            y: relY,
            w: 300,
            h: 210,
            title: '',
            showLegend: true,
            showLabels: false,
            themeIdx: 0
          };
          sh.charts.push(chObj);
          selectedChartId = chObj.id;
          renderGrid(true);
        })
      });
    };

    const openChartOptionsSheet = (chObj) => {
      if (!chObj) return;
      shell.openSheet({
        title: 'Chart Options',
        bodyHtml: `
          <div style="font-size:11.5px;font-weight:700;color:#9ca3af;margin-bottom:4px">Chart Title</div>
          <input class="ox-fin" id="ox-ch-title" placeholder="Optional title…" value="${esc(chObj.title || '')}" style="margin-bottom:10px">
          <div class="oe-card">
            <label class="ox-fitem"><input type="checkbox" id="ox-ch-leg" ${chObj.showLegend ? 'checked' : ''}><span>Show legend</span></label>
            <label class="ox-fitem"><input type="checkbox" id="ox-ch-lbl" ${chObj.showLabels ? 'checked' : ''}><span>Show data labels</span></label>
          </div>
          <div style="font-size:11.5px;font-weight:700;color:#9ca3af;margin:8px 0 4px">Color Theme</div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:12px">
            ${CHART_PALETTES.map((p, i) => `<button type="button" data-cht="${i}" style="padding:8px 4px;border-radius:8px;border:2px solid ${(chObj.themeIdx || 0) === i ? '#16a34a' : '#353844'};background:${p.bg};color:${p.fg};font-size:11px;font-weight:700;cursor:pointer">${p.name}</button>`).join('')}
          </div>
          <div style="display:flex;gap:8px">
            <button type="button" id="ox-ch-del" style="flex:1;padding:11px;border-radius:10px;border:1px solid #5b2626;background:#2a1919;color:#f87171;font-weight:700;cursor:pointer">Delete Chart</button>
            <button type="button" id="ox-ch-ok" style="flex:1.4;padding:11px;border-radius:10px;border:0;background:#16a34a;color:#fff;font-weight:800;cursor:pointer">Apply</button>
          </div>`,
        onMount: (bd) => {
          let themeIdx = chObj.themeIdx || 0;
          bd.querySelectorAll('[data-cht]').forEach((b) => b.addEventListener('click', () => {
            themeIdx = +b.dataset.cht;
            bd.querySelectorAll('[data-cht]').forEach((x) => { x.style.borderColor = +x.dataset.cht === themeIdx ? '#16a34a' : '#353844'; });
          }));
          bd.querySelector('#ox-ch-del').addEventListener('click', () => {
            pushHist();
            const sh = curSheet();
            sh.charts = (sh.charts || []).filter((c) => c.id !== chObj.id);
            if (selectedChartId === chObj.id) selectedChartId = null;
            shell.closeSheet();
            renderGrid(true);
          });
          bd.querySelector('#ox-ch-ok').addEventListener('click', () => {
            pushHist();
            chObj.title = bd.querySelector('#ox-ch-title').value;
            chObj.showLegend = bd.querySelector('#ox-ch-leg').checked;
            chObj.showLabels = bd.querySelector('#ox-ch-lbl').checked;
            chObj.themeIdx = themeIdx;
            shell.closeSheet();
            renderGrid(true);
          });
        }
      });
    };

    const openSortSheet = () => {
      const sh = curSheet();
      let maxC = sel.c1;
      for (const rc of sh.cells.keys()) maxC = Math.max(maxC, +rc.split(',')[1]);
      let asc = true;
      const colOpts = [...Array(maxC + 1)].map((_, c) => {
        const h = sh.cells.get(`0,${c}`)?.v;
        const lbl = h !== '' && h != null ? `Column ${colToName(c)} (${String(h).slice(0, 22)})` : `Column ${colToName(c)}`;
        return `<option value="${c}" ${c === sel.c1 ? 'selected' : ''}>${esc(lbl)}</option>`;
      }).join('');
      shell.openSheet({
        title: 'Sort Data',
        bodyHtml: `
          <div style="font-size:11.5px;font-weight:700;color:#9ca3af;margin-bottom:4px">Sort by</div>
          <select class="ox-fin" id="ox-sort-col" style="margin-bottom:8px">${colOpts}</select>
          <div class="ox-sort-dirs">
            <button type="button" class="ox-sort-dir on" data-sdir="asc">Ascending (A→Z / 1→9)</button>
            <button type="button" class="ox-sort-dir" data-sdir="desc">Descending (Z→A / 9→1)</button>
          </div>
          <label class="ox-fitem" style="margin:6px 0 10px">
            <input type="checkbox" id="ox-sort-hdr" checked>
            <span>My data has a header row</span>
          </label>
          <button id="ox-sort-go" style="width:100%;padding:12px;border-radius:10px;border:0;background:#16a34a;color:#fff;font-weight:800;font-size:14px;cursor:pointer">Sort</button>`,
        onMount: (bd) => {
          bd.querySelectorAll('[data-sdir]').forEach((btn) => {
            btn.addEventListener('click', () => {
              asc = btn.dataset.sdir === 'asc';
              bd.querySelectorAll('[data-sdir]').forEach((b2) => b2.classList.toggle('on', b2 === btn));
            });
          });
          bd.querySelector('#ox-sort-go').addEventListener('click', () => {
            const col = +bd.querySelector('#ox-sort-col').value;
            const hasHdr = bd.querySelector('#ox-sort-hdr').checked;
            shell.closeSheet();
            sortColumn(col, asc, hasHdr);
          });
        }
      });
    };

    const applyConditionalHighlightAboveAvg = () => {
      pushHist();
      const sh = curSheet();
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);
      const nums = [];
      for (let r = sr1; r <= sr2; r++) for (let c = sc1; c <= sc2; c++) {
        const v = sh.cells.get(`${r},${c}`)?.v;
        if (typeof v === 'number' && isFinite(v)) nums.push(v);
      }
      const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
      for (let r = sr1; r <= sr2; r++) for (let c = sc1; c <= sc2; c++) {
        const cell = sh.cells.get(`${r},${c}`);
        if (cell && typeof cell.v === 'number' && cell.v >= avg) {
          cell.style = { ...cell.style, fill: '#bbf7d0', bold: true };
        }
      }
      renderGrid(true);
    };

    const splitColumnByComma = (col) => {
      pushHist();
      const sh = curSheet();
      for (let r = 0; r <= sh.maxR; r++) {
        const cell = sh.cells.get(`${r},${col}`);
        if (cell && typeof cell.v === 'string' && cell.v.includes(',')) {
          cell.v.split(',').forEach((part, idx) => setCellValue(r, col + idx, part.trim()));
        }
      }
      renderGrid(true);
    };

    const removeDuplicateRows = (col) => {
      pushHist();
      const sh = curSheet();
      const seen = new Set();
      for (let r = 0; r <= sh.maxR; r++) {
        const cell = sh.cells.get(`${r},${col}`);
        const v = cell ? String(cell.v ?? '') : '';
        if (!v) continue;
        if (seen.has(v)) for (let c = 0; c <= sh.maxC; c++) sh.cells.delete(`${r},${c}`);
        else seen.add(v);
      }
      ev.recalculateAll(); renderGrid();
    };

    const openSheetManager = () => {
      shell.openSheet({
        title: 'Worksheets',
        bodyHtml: wb.sheets.map((s, i) => `
          <div class="oe-card">
            <button class="oe-row" data-si="${i}"><span class="oe-rlbl">${esc(s.name)}</span><span class="oe-rval">${i === curSheetIdx ? '✓ Active' : ''}</span></button>
          </div>`).join('') + `
          <div class="oe-card">
            <button class="oe-row" data-sa="add"><span class="oe-rlbl">+ Add New Sheet</span></button>
            <button class="oe-row" data-sa="ren"><span class="oe-rlbl">Rename Current Sheet</span></button>
            <button class="oe-row" data-sa="dup"><span class="oe-rlbl">Duplicate Current Sheet</span></button>
          </div>`,
        onMount: (bd) => {
          bd.addEventListener('click', (e) => {
            const si = e.target.closest('[data-si]');
            if (si) { curSheetIdx = +si.dataset.si; sel = { r1: 0, c1: 0, r2: 0, c2: 0 }; shell.closeSheet(); renderGrid(); return; }
            const sa = e.target.closest('[data-sa]');
            if (!sa) return;
            const act = sa.dataset.sa;
            if (act === 'add') {
              pushHist();
              wb.sheets.push({ name: 'Sheet' + (wb.sheets.length + 1), path: '', hidden: false, tabColor: '', cells: new Map(), colWidths: {}, rowHeights: {}, hiddenCols: new Set(), hiddenRows: new Set(), merges: [], freeze: { r: 0, c: 0 }, showGrid: true, showHeaders: true, filterRange: null, colFilters: {}, charts: [], protectedPw: '', condRules: [], maxR: 49, maxC: 15 });
              curSheetIdx = wb.sheets.length - 1;
            } else if (act === 'ren') {
              const nm = prompt('Sheet name:', curSheet().name);
              if (nm && nm.trim()) { pushHist(); curSheet().name = nm.trim().slice(0, 31); }
            } else if (act === 'dup') {
              pushHist();
              const s = curSheet();
              wb.sheets.push({ ...s, name: (s.name + ' (2)').slice(0, 31), cells: new Map([...s.cells.entries()].map(([k, v]) => [k, { ...v, style: { ...v.style } }])), colWidths: { ...s.colWidths }, rowHeights: { ...s.rowHeights }, hiddenCols: new Set(s.hiddenCols), hiddenRows: new Set(s.hiddenRows), colFilters: cloneFilters(s.colFilters), charts: cloneCharts(s.charts), merges: s.merges.map((m) => ({ ...m })) });
              curSheetIdx = wb.sheets.length - 1;
            }
            shell.closeSheet(); renderGrid();
          });
        }
      });
    };

    const jumpToCellRef = (refTxt) => {
      const p = parseRef(String(refTxt || '').trim());
      if (!p) return false;
      sel = { r1: p.r, c1: p.c, r2: p.r, c2: p.c };
      const { colX, rowY } = getCellOffsets(curSheet());
      gw.scrollTop = Math.max(0, (rowY[p.r] || 0) - COL_HDR_H() - 40);
      gw.scrollLeft = Math.max(0, (colX[p.c] || 0) - ROW_HDR_W() - 24);
      renderGrid(true);
      return true;
    };

    const openGotoCellSheet = () => {
      shell.openSheet({
        title: 'Go to cell',
        bodyHtml: `<div class="oe-card" style="padding:12px;display:flex;gap:8px">
          <input id="ox-goto-in" placeholder="e.g. C70" value="${esc(refStr(sel.r1, sel.c1))}" style="flex:1;height:38px;border-radius:10px;border:1px solid #3c3f49;background:#111216;color:#fff;padding:0 12px;font-size:15px">
          <button class="oe-save" id="ox-goto-ok" style="background:${shell.accent}">Go</button>
        </div>`,
        onMount: (bd) => {
          const inp = bd.querySelector('#ox-goto-in');
          const go = () => { if (jumpToCellRef(inp.value)) shell.closeSheet(); else window.toast && toast('Invalid cell reference'); };
          bd.querySelector('#ox-goto-ok').onclick = go;
          inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
          setTimeout(() => { inp.focus(); inp.select(); }, 30);
        }
      });
    };

    // ==================== F10 Docked Find & Replace ====================
    const buildExcelMatches = (st) => {
      findState.matches = [];
      if (!st.query) { findState.cur = -1; return; }
      const escQ = SH().escapeRegExp(st.query);
      const re = new RegExp(st.wholeWord ? `\\b${escQ}\\b` : escQ, st.matchCase ? 'i'.replace('i', '') : 'i');
      const idxs = st.allSheets ? wb.sheets.map((_, i) => i) : [curSheetIdx];
      for (const si of idxs) {
        const sh = wb.sheets[si];
        const entries = [...sh.cells.entries()].sort((a, b) => {
          const [r1, c1] = a[0].split(',').map(Number);
          const [r2, c2] = b[0].split(',').map(Number);
          return r1 !== r2 ? r1 - r2 : c1 - c2;
        });
        for (const [rc, cell] of entries) {
          const [r, c] = rc.split(',').map(Number);
          const hay = st.inFormulas ? String(cell.f || cell.raw || cell.v || '') : String(cell.v ?? '');
          if (!hay) continue;
          if (re.test(hay)) findState.matches.push({ sheetIdx: si, r, c });
        }
      }
      findState.cur = findState.matches.length ? 0 : -1;
    };

    const focusExcelMatch = () => {
      if (findState.bar) findState.bar.setCount(findState.cur + 1, findState.matches.length);
      if (findState.cur >= 0 && findState.matches[findState.cur]) {
        const m = findState.matches[findState.cur];
        curSheetIdx = m.sheetIdx;
        jumpToCellRef(refStr(m.r, m.c));
      } else {
        renderGrid(true);
      }
    };

    const openFindReplace = () => {
      findState.active = true;
      findState.bar = shell.openFindBar({
        initialQuery: findState.q,
        onQuery: (st) => {
          findState.q = st.query; findState.matchCase = st.matchCase; findState.wholeWord = st.wholeWord;
          findState.inFormulas = st.inFormulas; findState.allSheets = st.allSheets;
          buildExcelMatches(st);
          focusExcelMatch();
        },
        onStep: (dir) => {
          if (!findState.matches.length) return;
          findState.cur = (findState.cur + dir + findState.matches.length) % findState.matches.length;
          focusExcelMatch();
        },
        onReplace: (st) => {
          if (findState.cur < 0 || !findState.matches.length) return;
          const m = findState.matches[findState.cur];
          const sh = wb.sheets[m.sheetIdx];
          const cell = sh?.cells.get(`${m.r},${m.c}`);
          if (!cell) return;
          pushHist();
          const escQ = SH().escapeRegExp(st.query);
          const re = new RegExp(st.wholeWord ? `\\b${escQ}\\b` : escQ, st.matchCase ? 'g' : 'gi');
          curSheetIdx = m.sheetIdx;
          const srcTxt = st.inFormulas ? String(cell.f || cell.raw || cell.v || '') : String(cell.v ?? '');
          setCellValue(m.r, m.c, srcTxt.replace(re, st.replaceText));
          buildExcelMatches(st);
          if (findState.matches.length) findState.cur = Math.min(findState.cur, findState.matches.length - 1);
          focusExcelMatch();
        },
        onReplaceAll: (st) => {
          if (!findState.matches.length) return;
          pushHist();
          const escQ = SH().escapeRegExp(st.query);
          const re = new RegExp(st.wholeWord ? `\\b${escQ}\\b` : escQ, st.matchCase ? 'g' : 'gi');
          const count = findState.matches.length;
          const prevSheet = curSheetIdx;
          for (const m of findState.matches) {
            const sh = wb.sheets[m.sheetIdx];
            const cell = sh?.cells.get(`${m.r},${m.c}`);
            if (!cell) continue;
            curSheetIdx = m.sheetIdx;
            const srcTxt = st.inFormulas ? String(cell.f || cell.raw || cell.v || '') : String(cell.v ?? '');
            setCellValue(m.r, m.c, srcTxt.replace(re, st.replaceText));
          }
          curSheetIdx = prevSheet;
          buildExcelMatches(st);
          focusExcelMatch();
          if (window.toast) window.toast(`Replaced ${count}`);
        },
        onClose: () => {
          findState.active = false;
          findState.matches = [];
          findState.cur = -1;
          findState.bar = null;
          renderGrid(true);
        }
      });
    };

    const doSaveBytes = async () => serializeXlsxPackage(wb);

    let activeSave = null;
    const doSave = (asCopy) => {
      const p = (async () => {
        const outBytes = await doSaveBytes();
        viewerState.raw = outBytes;
        renamed = false;
        initialSig = JSON.stringify(snapSheet());
        dirty = false;
        if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.clearSession(recId);
        const outName = asCopy ? viewerState.name.replace(/\.xlsx?$/i, '') + '-copy.xlsx' : viewerState.name;
        if (window.HIST_MGR) await window.HIST_MGR.record({ name: outName, tool: 'Excel Editor', bytes: outBytes, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }).catch(() => { });
        if (window.saveBlob) await window.saveBlob(outName, new Blob([outBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        if (typeof window.xlsxPages === 'function') {
          viewerState.pages = await window.xlsxPages(outBytes).catch(() => viewerState.pages);
        }
        return outBytes;
      })();
      activeSave = p;
      p.finally(() => { if (activeSave === p) activeSave = null; });
      return p;
    };

    const doShare = async () => {
      const outBytes = await doSaveBytes();
      if (window.shareBlob) await window.shareBlob(viewerState.name, new Blob([outBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    };

    // Grid event wiring: canvas scroll, binary-search hit-test, row/col header drag selection, fill-arrow drag, handle extend
    gw.addEventListener('scroll', () => {
      hideCtx();
      hideFillPop();
      renderGrid();
    }, { passive: true });
    let skipNextClick = false;
    mainBox.addEventListener('click', (e) => {
      if (skipNextClick) { skipNextClick = false; return; }
      const chAct = e.target.closest('[data-chact]');
      if (chAct) {
        e.stopPropagation();
        const chEl = chAct.closest('.ox-chart-box');
        const chObj = curSheet().charts?.find((c) => c.id === chEl?.dataset.chid);
        if (!chObj) return;
        if (chAct.dataset.chact === 'opt') openChartOptionsSheet(chObj);
        else if (chAct.dataset.chact === 'del') {
          pushHist();
          curSheet().charts = (curSheet().charts || []).filter((c) => c.id !== chObj.id);
          selectedChartId = null;
          renderGrid(true);
        }
        return;
      }
      const chBox = e.target.closest('.ox-chart-box');
      if (chBox) {
        e.stopPropagation();
        if (selectedChartId !== chBox.dataset.chid) {
          selectedChartId = chBox.dataset.chid;
          renderGrid(true);
        }
        return;
      }
      if (selectedChartId) {
        selectedChartId = null;
        gs.querySelectorAll('.ox-chart-box.sel').forEach((n) => n.classList.remove('sel'));
      }
      const fltBtn = e.target.closest('.ox-flt-btn');
      if (fltBtn) { e.stopPropagation(); openFilterSheet(+fltBtn.dataset.fc); return; }
      if (e.target.closest('[data-fd],[data-hd]')) return;
      if (!e.target.closest('#ox-gw') && e.target !== mainBox) return;
      const hit = hitTestGrid(e.clientX, e.clientY);
      if (!hit || hit.zone !== 'cell') return;
      if (fillMode) { hideFillPop(); return; }
      const { r, c } = hit;
      // Feature 1: Tapping a cell while typing a formula inserts its cell reference (or Sheet!Ref)
      if (editing && finp.value.trim().startsWith('=')) {
        const refTxt = (formulaOrigin && formulaOrigin.sheetIdx !== curSheetIdx)
          ? ((/\s/.test(curSheet().name) ? `'${curSheet().name}'` : curSheet().name) + '!' + refStr(r, c))
          : refStr(r, c);
        const pos = finp.selectionStart != null ? finp.selectionStart : finp.value.length;
        const endPos = finp.selectionEnd != null ? finp.selectionEnd : pos;
        finp.value = finp.value.slice(0, pos) + refTxt + finp.value.slice(endPos);
        finp.focus();
        try { finp.setSelectionRange(pos + refTxt.length, pos + refTxt.length); } catch (_) { }
        updateFormulaAc();
        return;
      }
      if (editing) commitEditing();
      if (formatPainter) {
        pushHist();
        const cur = curSheet().cells.get(`${r},${c}`) || { raw: '', f: '', v: '', style: defaultStyle() };
        curSheet().cells.set(`${r},${c}`, { ...cur, style: { ...formatPainter } });
        formatPainter = null;
        renderGrid(true);
        return;
      }
      const same = sel.r1 === r && sel.c1 === c && sel.r2 === r && sel.c2 === c;
      sel = { r1: r, c1: c, r2: r, c2: c };
      renderGrid(true);
      if (same) openCellContextMenu();
      else hideCtx();
    });
    mainBox.addEventListener('dblclick', (e) => {
      if (e.target.closest('.ox-chart-box,.ox-flt-btn,[data-fd],[data-hd]')) return;
      const hit = hitTestGrid(e.clientX, e.clientY);
      if (hit && hit.zone === 'cell') {
        if (sel.r1 !== hit.r || sel.c1 !== hit.c) {
          sel = { r1: hit.r, c1: hit.c, r2: hit.r, c2: hit.c };
          renderGrid(true);
        }
        startEditing();
      }
    });

    // F6 Row/Column Header Drag Selection + F7 Fill-Mode Arrow Drag + Corner Handle Range Extend + Chart Move/Resize
    mainBox.addEventListener('pointerdown', (e) => {
      const chHd = e.target.closest('.ox-ch-hd');
      const chBox = e.target.closest('.ox-chart-box');
      if (chBox && !e.target.closest('[data-chact]')) {
        e.stopPropagation();
        e.preventDefault();
        const sh = curSheet();
        const chObj = (sh.charts || []).find((c) => c.id === chBox.dataset.chid);
        if (!chObj) return;
        const corner = chHd?.dataset.chd || '';
        const orig = { x: chObj.x || 20, y: chObj.y || 20, w: chObj.w || 300, h: chObj.h || 210 };
        const sx = e.clientX, sy = e.clientY;
        const baseX = sh.showHeaders ? ROW_HDR_W() : 0, baseY = sh.showHeaders ? COL_HDR_H() : 0;
        let moved = false, pushed = false;
        const onMv = (ev) => {
          const dx = (ev.clientX - sx) / (zoom || 1), dy = (ev.clientY - sy) / (zoom || 1);
          if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 4) moved = true;
          if (!moved) return;
          if (!pushed) { pushHist(); pushed = true; }
          if (corner) {
            let nx = orig.x, ny = orig.y, nw = orig.w, nh = orig.h;
            if (corner.includes('r')) nw = Math.max(160, Math.round(orig.w + dx));
            if (corner.includes('l')) { nw = Math.max(160, Math.round(orig.w - dx)); nx = Math.max(0, orig.x + (orig.w - nw)); }
            if (corner.includes('b')) nh = Math.max(120, Math.round(orig.h + dy));
            if (corner.includes('t')) { nh = Math.max(120, Math.round(orig.h - dy)); ny = Math.max(0, orig.y + (orig.h - nh)); }
            chObj.x = Math.round(nx); chObj.y = Math.round(ny); chObj.w = nw; chObj.h = nh;
          } else {
            chObj.x = Math.max(0, Math.round(orig.x + dx));
            chObj.y = Math.max(0, Math.round(orig.y + dy));
          }
          chBox.style.left = Math.round(baseX + chObj.x * zoom) + 'px';
          chBox.style.top = Math.round(baseY + chObj.y * zoom) + 'px';
          chBox.style.width = Math.round(chObj.w * zoom) + 'px';
          chBox.style.height = Math.round(chObj.h * zoom) + 'px';
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMv);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (moved) {
            skipNextClick = true;
            setTimeout(() => { skipNextClick = false; }, 60);
            selectedChartId = chObj.id;
            renderGrid(true);
          }
        };
        window.addEventListener('pointermove', onMv);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        return;
      }

      // 1) F7 Directional Fill Arrow Drag
      const fdEl = e.target.closest('[data-fd]');
      if (fdEl && fillMode) {
        e.preventDefault(); e.stopPropagation();
        hideFillPop();
        const dir = fdEl.dataset.fd;
        fillMode.direction = dir;
        const sh = curSheet();
        const src = { ...fillMode.source };
        fillTouch.style.display = 'block';
        fillTouch.style.left = e.clientX + 'px';
        fillTouch.style.top = e.clientY + 'px';

        const updateFromPtr = (clientX, clientY) => {
          fillTouch.style.left = clientX + 'px';
          fillTouch.style.top = clientY + 'px';
          const rc = gw.getBoundingClientRect();
          // Auto-scroll when finger is within 40px of grid edge (F7)
          if (clientY > rc.bottom - 40) gw.scrollTop += 22;
          else if (clientY < rc.top + COL_HDR_H() + 40) gw.scrollTop = Math.max(0, gw.scrollTop - 22);
          if (clientX > rc.right - 40) gw.scrollLeft += 22;
          else if (clientX < rc.left + ROW_HDR_W() + 40) gw.scrollLeft = Math.max(0, gw.scrollLeft - 22);

          const x = clientX - rc.left + gw.scrollLeft;
          const y = clientY - rc.top + gw.scrollTop;
          const { colX, rowY } = getCellOffsets(sh);
          let c = 0; while (c < sh.maxC && colX[c + 1] < x) c++;
          let r = 0; while (r < sh.maxR && rowY[r + 1] < y) r++;
          const tgt = { ...src };
          if (dir === 'down') tgt.r2 = Math.max(src.r2, r);
          else if (dir === 'up') tgt.r1 = Math.min(src.r1, r);
          else if (dir === 'right') tgt.c2 = Math.max(src.c2, c);
          else if (dir === 'left') tgt.c1 = Math.min(src.c1, c);
          fillMode.target = tgt;
          renderGrid(true);
        };
        const onMv = (ev) => updateFromPtr(ev.clientX, ev.clientY);
        const onUp = (ev) => {
          fillTouch.style.display = 'none';
          window.removeEventListener('pointermove', onMv);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          // Default Copy-fill on release + store pre-fill base snapshot once for Sequential / Smart Fill
          if (!fillMode) return;
          if (!fillMode.baseSnap) fillMode.baseSnap = snapSheet();
          applyDirectionalFill(fillMode.source, fillMode.target, dir, 'copy');
          showFillOptionsPopup(ev.clientX, ev.clientY);
        };
        window.addEventListener('pointermove', onMv);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        return;
      }

      // 2) F6 Row / Column Header Tap + Drag Selection
      if (!e.target.closest('.ox-chart-box,.ox-flt-btn,[data-fd],[data-hd]')) {
        const hdrHit = hitTestGrid(e.clientX, e.clientY);
        if (hdrHit && (hdrHit.zone === 'rowhdr' || hdrHit.zone === 'colhdr')) {
          if (fillMode) return;
          e.preventDefault(); e.stopPropagation();
          if (editing) commitEditing();
          hideCtx();
          const sh = curSheet();
          const isRow = hdrHit.zone === 'rowhdr';
          const startIdx = isRow ? hdrHit.r : hdrHit.c;
          const applySpan = (endIdx) => {
            if (isRow) sel = { r1: Math.min(startIdx, endIdx), c1: 0, r2: Math.max(startIdx, endIdx), c2: sh.maxC };
            else sel = { r1: 0, c1: Math.min(startIdx, endIdx), r2: sh.maxR, c2: Math.max(startIdx, endIdx) };
            renderGrid(true);
          };
          applySpan(startIdx);
          const onMv = (ev) => {
            const rc = gw.getBoundingClientRect();
            const { colX, rowY } = getCellOffsets(sh);
            if (isRow) {
              const y = ev.clientY - rc.top + gw.scrollTop;
              applySpan(findSlot(rowY, sh.maxR, y));
            } else {
              const x = ev.clientX - rc.left + gw.scrollLeft;
              applySpan(findSlot(colX, sh.maxC, x));
            }
          };
          const onUp = () => {
            skipNextClick = true;
            setTimeout(() => { skipNextClick = false; }, 60);
            window.removeEventListener('pointermove', onMv);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
            openCellContextMenu();
          };
          window.addEventListener('pointermove', onMv);
          window.addEventListener('pointerup', onUp);
          window.addEventListener('pointercancel', onUp);
          return;
        }
      }

      // 3) Corner selection handle extend
      const hd = e.target.closest('[data-hd]');
      if (!hd) return;
      e.preventDefault(); e.stopPropagation();
      const which = hd.dataset.hd;
      const sh = curSheet();
      const onMv = (ev) => {
        const rc = gw.getBoundingClientRect();
        const x = ev.clientX - rc.left + gw.scrollLeft;
        const y = ev.clientY - rc.top + gw.scrollTop;
        const { colX, rowY } = getCellOffsets(sh);
        let c = 0; while (c < sh.maxC && colX[c + 1] < x) c++;
        let r = 0; while (r < sh.maxR && rowY[r + 1] < y) r++;
        if (which === 'br') { sel.r2 = r; sel.c2 = c; } else { sel.r1 = r; sel.c1 = c; }
        renderGrid(true);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMv);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMv);
      window.addEventListener('pointerup', onUp);
    });

    shell.bodyEl.querySelector('#ox-stab').onclick = openSheetManager;
    shell.bodyEl.querySelector('#ox-fok').onclick = () => commitEditing('down');
    finp.addEventListener('focus', () => {
      if (!editing) startEditing();
      updateFormulaAc();
    });
    finp.addEventListener('input', updateFormulaAc);
    finp.addEventListener('keyup', updateFormulaAc);
    if (acBox) {
      acBox.addEventListener('pointerdown', (e) => {
        const b = e.target.closest('[data-ac]');
        if (!b) return;
        e.preventDefault();
        const fn = b.dataset.ac;
        const val = finp.value || '';
        const cPos = finp.selectionStart != null ? finp.selectionStart : val.length;
        const left = val.slice(0, cPos);
        const m = /([A-Za-z]{1,12})$/.exec(left);
        const start = m ? (cPos - m[1].length) : cPos;
        const ins = fn + '(';
        finp.value = val.slice(0, start) + ins + val.slice(cPos);
        finp.focus();
        try { finp.setSelectionRange(start + ins.length, start + ins.length); } catch (_) { }
        acBox.classList.remove('on');
        acBox.innerHTML = '';
      });
    }
    finp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commitEditing('down'); }
      else if (e.key === 'Tab') { e.preventDefault(); commitEditing('right'); }
    });
    shell.bodyEl.querySelector('#ox-fbar').addEventListener('click', (e) => {
      const k = e.target.closest('[data-fk]')?.dataset.fk;
      if (!k) return;
      if (k === 'enter') commitEditing('down');
      else if (k === 'tab') commitEditing('right');
      else if (k === 'eq') { finp.value = '=' + finp.value.replace(/^=/, ''); finp.focus(); }
      else if (k === 'num') { finp.inputMode = 'decimal'; finp.focus(); }
      else if (k === 'abc') { finp.inputMode = 'text'; finp.focus(); }
      else if (k === 'fx') {
        shell.openSheet({
          title: 'Functions',
          bodyHtml: ['SUM(A1:A5)', 'AVERAGE(A1:A5)', 'MIN(A1:A5)', 'MAX(A1:A5)', 'COUNT(A1:A5)', 'IF(A1>0,"Yes","No")', 'VLOOKUP(A1,B1:C5,2)', 'XLOOKUP(A1,A1:A5,B1:B5)', 'SUMIF(A1:A5,">0")', 'COUNTIF(A1:A5,">0")', 'CONCAT(A1,B1)', 'TODAY()'].map((f) =>
            `<div class="oe-card"><button class="oe-row" data-fn="${esc(f)}"><span class="oe-rlbl">=${esc(f)}</span></button></div>`).join(''),
          onMount: (bd) => bd.addEventListener('click', (ev) => {
            const fn = ev.target.closest('[data-fn]')?.dataset.fn;
            if (fn) { shell.closeSheet(); finp.value = '=' + fn; finp.focus(); }
          })
        });
      }
    });

    // Shell toolbar & pill actions
    shell.root.addEventListener('click', async (e) => {
      const oe = e.target.closest('[data-oe]')?.dataset.oe;
      if (oe) {
        const exitEditorToViewer = async () => {
          if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.stopSession(recId, !dirty);
          if (gwRzObs) gwRzObs.disconnect();
          if (renderRaf) cancelAnimationFrame(renderRaf);
          delete window.__OX_TEST_API;
          if (rowScrubber) rowScrubber.destroy();
          if (pz) pz.destroy();
          shell.destroy();
          if (opts && opts.onExit) await opts.onExit();
        };
        if (oe === 'back') {
          if (activeSave) await activeSave.catch(() => { });
          if (syncDirtyState()) {
            const ans = await shell.showConfirmDialog({
              title: 'Save changes?',
              message: 'Save your edits before returning to the viewer?',
              buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'discard', label: 'Discard', cls: 'dng' }, { id: 'save', label: 'Save', cls: 'pri' }],
              accent: shell.accent
            });
            if (ans === 'cancel') return;
            if (ans === 'save') await doSave(false);
            else if (window.RECOVERY_MGR && recId) window.RECOVERY_MGR.clearSession(recId);
          }
          await exitEditorToViewer();
          return;
        }
        if (oe === 'undo' && hist.canUndo()) { hist.redo.push(snapSheet()); restoreSnap(hist.undo.pop()); syncDirtyState(); renderGrid(); return; }
        if (oe === 'redo' && hist.canRedo()) { hist.undo.push(snapSheet()); restoreSnap(hist.redo.pop()); syncDirtyState(); renderGrid(); return; }
        if (oe === 'fit') { openSheetManager(); return; }
        if (oe === 'share') { await doShare(); return; }
        if (oe === 'save') {
          if (syncDirtyState()) { await doSave(false); window.toast && toast('Saved'); }
          await exitEditorToViewer();
          return;
        }
        if (oe === 'menu') {
          shell.openFileMenu({
            onSaveAs: () => doSave(true),
            onFind: () => openFindReplace(),
            onShare: () => doShare(),
            onPrint: () => window.print && window.print(),
            onRename: async () => { const n = prompt('File name:', viewerState.name); if (n && n.trim()) { viewerState.name = n.trim().endsWith('.xlsx') ? n.trim() : n.trim() + '.xlsx'; shell.setTitle(viewerState.name); renamed = true; syncDirtyState(); } },
            onExportPdf: async () => {
              const b = await doSaveBytes();
              if (typeof window.xlsxPages === 'function' && typeof window.pagesToPdf === 'function') {
                const pgs = await window.xlsxPages(b);
                const doc = await window.pagesToPdf(pgs, { K: 2.2 });
                const pBytes = await doc.save();
                await window.saveBlob(viewerState.name.replace(/\.xlsx?$/i, '.pdf'), new Blob([pBytes], { type: 'application/pdf' }));
              }
            },
            onGotoCell: openGotoCellSheet,
            onDocInfo: () => shell.showConfirmDialog({
              title: 'Document Information',
              message: `File: ${viewerState.name}\nSheets: ${wb.sheets.length}\nActive Sheet Cells: ${curSheet().cells.size}`,
              buttons: [{ id: 'ok', label: 'Close', cls: 'pri' }],
              accent: shell.accent
            })
          });
        }
      }

      const p = e.target.closest('[data-p]')?.dataset.p;
      if (p) {
        const st = getActiveCell().style || defaultStyle();
        if (p === 'bold') applyRangeStyle((s) => ({ ...s, bold: !st.bold }));
        else if (p === 'fcol') shell.openColorPicker({ title: 'Font Color', currentColor: st.color, onSelect: (c) => applyRangeStyle({ color: c }) });
        else if (p === 'fill') shell.openColorPicker({ title: 'Fill Color', currentColor: st.fill || '#ffffff', onSelect: (c) => applyRangeStyle({ fill: c }) });
        else if (p === 'merge') toggleMerge();
        else if (p === 'wrap') applyRangeStyle((s) => ({ ...s, wrap: !st.wrap }));
        else if (p === 'tools') openToolsSheet('Home');
        else if (p === 'kbd') { if (editing) commitEditing(); else startEditing(); }
      }
    });

    if (window.RECOVERY_MGR && recId) {
      window.RECOVERY_MGR.startSession(recId, { kind: 'xlsx', name: viewerState.name }, () => snapSheet(), () => dirty);
      window.RECOVERY_MGR.getDraft(recId).then(async (dr) => {
        if (!dr || !shell.root.isConnected) return;
        const ans = await shell.showConfirmDialog({
          title: 'Restore unsaved draft?',
          message: `Found an autosaved Excel draft from ${new Date(dr.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
          buttons: [{ id: 'discard', label: 'Discard' }, { id: 'restore', label: 'Restore', cls: 'pri' }],
          accent: shell.accent
        });
        if (ans === 'restore' && dr.payload) { restoreSnap(dr.payload); dirty = true; renderGrid(); }
        else window.RECOVERY_MGR.eraseDraft(recId);
      });
    }

    window.__OX_TEST_API = {
      getCellRect: (r, c) => {
        const sh = curSheet();
        const { colX, rowY } = getCellOffsets(sh);
        const rc = gw.getBoundingClientRect();
        const m = getMergeMaps(sh).cellToMerge.get(`${r},${c}`);
        const x1 = colX[m ? m.c1 : c], y1 = rowY[m ? m.r1 : r];
        const x2 = colX[(m ? m.c2 : c) + 1], y2 = rowY[(m ? m.r2 : r) + 1];
        const left = rc.left + x1 - gw.scrollLeft;
        const top = rc.top + y1 - gw.scrollTop;
        const width = x2 - x1, height = y2 - y1;
        return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
      },
      getHeaderRect: (kind, idx) => {
        const sh = curSheet();
        const { colX, rowY } = getCellOffsets(sh);
        const rc = gw.getBoundingClientRect();
        if (kind === 'col') {
          const left = rc.left + colX[idx] - gw.scrollLeft;
          const width = colX[idx + 1] - colX[idx];
          const height = COL_HDR_H();
          return { x: left, y: rc.top, left, top: rc.top, width, height, right: left + width, bottom: rc.top + height };
        }
        const top = rc.top + rowY[idx] - gw.scrollTop;
        const width = ROW_HDR_W();
        const height = rowY[idx + 1] - rowY[idx];
        return { x: rc.left, y: top, left: rc.left, top, width, height, right: rc.left + width, bottom: top + height };
      },
      getCellText: (r, c) => {
        const sh = curSheet();
        const cell = sh.cells.get(`${r},${c}`);
        return cell ? formatValue(cell.v, (cell.style || defaultStyle()).numFmt) : '';
      },
      getCellMeta: (r, c) => {
        const sh = curSheet();
        const cell = sh.cells.get(`${r},${c}`);
        return cell ? { raw: cell.raw, v: cell.v, f: cell.f, style: cell.style } : null;
      },
      isRowHidden: (r) => curSheet().hiddenRows.has(r),
      isColFiltered: (c) => !!(curSheet().colFilters && curSheet().colFilters[c]),
      getSelection: () => ({ ...sel }),
      getVisibleRange: () => renderedWin,
      scrollToCell: (r, c) => {
        const sh = curSheet();
        const { colX, rowY } = getCellOffsets(sh);
        const rw = sh.showHeaders ? ROW_HDR_W() : 0;
        const ch = sh.showHeaders ? COL_HDR_H() : 0;
        const vw = gw.clientWidth || 380, vh = gw.clientHeight || 560;
        const x1 = colX[c] || 0, x2 = colX[c + 1] || x1;
        const y1 = rowY[r] || 0, y2 = rowY[r + 1] || y1;
        if (y1 - ch < gw.scrollTop || y2 > gw.scrollTop + vh) {
          gw.scrollTop = Math.max(0, y1 - ch);
        }
        if (x1 - rw < gw.scrollLeft || x2 > gw.scrollLeft + vw) {
          gw.scrollLeft = Math.max(0, x1 - rw);
        }
        renderGrid(true);
      }
    };

    const gwRzObs = typeof ResizeObserver === 'function' ? new ResizeObserver(() => renderGrid(true)) : null;
    if (gwRzObs) gwRzObs.observe(gw);

    renderGrid(true);
    return {
      close: () => shell.root.querySelector('[data-oe="back"]')?.click(),
      getBytes: doSaveBytes,
      isDirty: () => dirty
    };
  }

  /* ==================== M1 Canvas Grid Viewer (Read-only + Interactive Filter/Sort/Freeze/Projection) ==================== */
  async function mountGridViewer(bodyEl, docState, hooks = {}) {
    ensureExcelCss();
    const ext = String((docState && docState.ext) || 'xlsx').toLowerCase();
    let wb;
    if (docState && docState._wbModel) {
      wb = docState._wbModel;
    } else if (ext === 'xlsx') {
      wb = await parseXlsxPackage(docState.raw);
    } else if (ext === 'xls' && window.OFFICE_CFB && OFFICE_CFB.parseLegacyXlsWorkbook) {
      const legacy = OFFICE_CFB.parseLegacyXlsWorkbook(docState.raw);
      wb = workbookFromRows(legacy && legacy.Sheets ? legacy.Sheets : {});
    } else if (docState && docState.workbook && docState.workbook.Sheets) {
      wb = workbookFromRows(docState.workbook.Sheets);
    } else {
      throw new Error('Unsupported spreadsheet format');
    }
    const ev = createEvaluator(wb);
    ev.recalculateAll();
    if (docState) docState._wbModel = wb;

    // Ensure viewer sheets have continuous empty grid while keeping exact used bounds
    for (const sh of wb.sheets) {
      applySheetViewerExtent(sh);
    }

    let curSheetIdx = Math.max(0, Math.min((docState && docState.curSheetIdx) || 0, wb.sheets.length - 1));
    let zoom = (docState && docState._gridZoom) || 1.0;
    let sel = { r1: 0, c1: 0, r2: 0, c2: 0 };
    let searchMatches = [];
    let searchIdx = -1;
    let searchQ = '';
    let renderRaf = 0;
    let projTimer = 0;
    let modalEl = null;

    const curSheet = () => wb.sheets[curSheetIdx] || wb.sheets[0];
    const ROW_HDR_W = () => Math.max(18, Math.round(40 * zoom));
    const COL_HDR_H = () => Math.max(14, Math.round(26 * zoom));
    const colW = (sh, c) => sh.hiddenCols.has(c) ? 0 : Math.max(12, Math.round((sh.colWidths[c] || 84) * zoom));
    const rowH = (sh, r) => sh.hiddenRows.has(r) ? 0 : Math.max(8, Math.round((sh.rowHeights[r] || 30) * zoom));

    let _offKey = '';
    let _offCache = null;
    const getCellOffsets = (sh, force = false) => {
      const k = `${curSheetIdx}|${zoom}|${sh.maxR}|${sh.maxC}|${sh.hiddenRows.size}|${sh.hiddenCols.size}|${sh.showHeaders ? 1 : 0}`;
      if (!force && _offCache && _offKey === k) return _offCache;
      const rw = sh.showHeaders ? ROW_HDR_W() : 0;
      const ch = sh.showHeaders ? COL_HDR_H() : 0;
      const colX = [rw];
      for (let c = 0; c <= sh.maxC; c++) colX.push(colX[c] + colW(sh, c));
      const rowY = [ch];
      for (let r = 0; r <= sh.maxR; r++) rowY.push(rowY[r] + rowH(sh, r));
      _offKey = k;
      _offCache = { colX, rowY, rw, ch };
      return _offCache;
    };

    const getHdrDataBounds = (sh) => {
      let maxDataC = 0, maxDataR = 0;
      for (const k of sh.cells.keys()) {
        const [r, c] = k.split(',').map(Number);
        if (r > maxDataR) maxDataR = r;
        if (c > maxDataC) maxDataC = c;
      }
      return { maxDataR, maxDataC };
    };

    const hasActiveFilter = (sh = curSheet()) => !!(sh && sh.colFilters && Object.values(sh.colFilters).some((f) => f && (f.numOp || f.values)));
    const isFrozen = (sh = curSheet()) => !!(sh && sh.freeze && (sh.freeze.r > 0 || sh.freeze.c > 0));

    bodyEl.innerHTML = `
      <div class="xlv-root" id="xlv-root">
        <div class="xlv-shtbar" id="xlv-shtbar">
          <button type="button" class="xlv-shbtn" id="xlv-shbtn"><span id="xlv-sname">${esc(curSheet().name)}</span></button>
          <button type="button" class="xlv-shdots" id="xlv-shdots" aria-label="Sheet options">⋯</button>
          <span id="xlv-cellref" style="margin-left:auto;font-size:11.5px;font-weight:700;color:#94a3b8">A1</span>
        </div>
        <div class="xlv-cv-box"><canvas class="xlv-cv" id="xlv-cv"></canvas></div>
        <div class="xlv-sel-ovl" id="xlv-sel"></div>
        <div class="xlv-hbar" id="xlv-hbar"><div class="xlv-hthumb" id="xlv-hthumb"></div></div>
        <div class="xlv-vp" id="xlv-vp">
          <div class="xlv-top-sp" id="xlv-top-sp"></div>
          <div class="xlv-sp" id="xlv-sp"></div>
        </div>
      </div>`;

    const rootEl = bodyEl.querySelector('#xlv-root');
    const shtBar = bodyEl.querySelector('#xlv-shtbar');
    const shBtn = bodyEl.querySelector('#xlv-shbtn');
    const shNameEl = bodyEl.querySelector('#xlv-sname');
    const shDots = bodyEl.querySelector('#xlv-shdots');
    const refEl = bodyEl.querySelector('#xlv-cellref');
    const topSp = bodyEl.querySelector('#xlv-top-sp');
    const vp = bodyEl.querySelector('#xlv-vp');
    const cv = bodyEl.querySelector('#xlv-cv');
    const ctx = cv ? cv.getContext('2d', { alpha: false }) : null;
    const sp = bodyEl.querySelector('#xlv-sp');
    const selOvl = bodyEl.querySelector('#xlv-sel');
    const hBar = bodyEl.querySelector('#xlv-hbar');
    const hThumb = bodyEl.querySelector('#xlv-hthumb');
    const docpvEl = document.getElementById('docpv') || rootEl;

    const closeModal = () => { if (modalEl) { modalEl.remove(); modalEl = null; } };
    const showModal = (html, onMount) => {
      closeModal();
      const bd = document.createElement('div');
      bd.className = 'xlv-modal-bd';
      bd.innerHTML = `<div class="xlv-modal">${html}</div>`;
      bd.addEventListener('click', (e) => { if (e.target === bd) closeModal(); });
      document.body.appendChild(bd);
      modalEl = bd;
      if (typeof onMount === 'function') onMount(bd);
      return bd;
    };

    const getSatPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
    let hdrTopY = getSatPx() + 92;
    let hdrTargetY = hdrTopY;
    let hdrStartY = hdrTopY;
    let hdrAnimT0 = 0;
    let hdrAnimRaf = 0;
    const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
    const stepHdrAnim = (now) => {
      hdrAnimRaf = 0;
      const p = Math.min(1, (now - hdrAnimT0) / 200);
      hdrTopY = hdrStartY + (hdrTargetY - hdrStartY) * easeOutCubic(p);
      schedulePaint(false);
      if (p < 1 && vp && vp.isConnected) {
        hdrAnimRaf = requestAnimationFrame(stepHdrAnim);
      } else {
        hdrTopY = hdrTargetY;
      }
    };
    let cachedVw = vp.clientWidth || 380, cachedVh = vp.clientHeight || 560;
    const tileCache = { meta: '', tiles: new Map(), prewarm: null };
    let dataVer = 1;
    let lodActive = false;
    let pinchingNow = false;
    let idleRefineTimer = 0;
    let prewarmTimer = 0;
    let scrollDirY = 1;
    let rowScrubber = null;

    const getTopPad = () => Math.max(0, Math.round(hdrTopY));
    const xlsModel = window.ScrollModel ? new window.ScrollModel({ mode: 'first_fully_visible' }) : null;
    let _xlsModelSig = '';
    const syncSpacerSize = () => {
      if (!vp || !sp) return null;
      const sh = curSheet();
      const { colX, rowY, ch } = getCellOffsets(sh);
      const totW = colX[colX.length - 1], totH = rowY[rowY.length - 1];
      const padT = Math.max(0, Math.round(hdrTargetY));
      const nextW = totW + 'px';
      const nextH = (totH + padT) + 'px';
      if (sp.style.width !== nextW) sp.style.width = nextW;
      if (sp.style.height !== nextH) sp.style.height = nextH;
      if (xlsModel) {
        const vhLive = vp.clientHeight || cachedVh || 560;
        const fzR = Math.max(0, Math.min(sh.maxR + 1, (sh.freeze && sh.freeze.r) || 0));
        const fzH = fzR > 0 ? Math.max(0, (rowY[fzR] || ch) - ch) : 0;
        const sig = `${curSheetIdx}|${zoom}|${sh.maxR}|${sh.hiddenRows.size}|${sh.showHeaders ? 1 : 0}|${padT}|${vhLive}|${fzR}`;
        if (sig !== _xlsModelSig) {
          _xlsModelSig = sig;
          const sizes = new Float64Array(sh.maxR + 1);
          for (let r = 0; r <= sh.maxR; r++) sizes[r] = rowY[r + 1] - rowY[r];
          xlsModel.rebuild({
            sizes,
            zoom: 1,
            gap: 0,
            fixedTop: padT + ch,
            startPadding: 0,
            endPadding: 0,
            stickyTop: padT + ch + fzH,
            viewportHeight: vhLive,
            minIndex: fzR,
            mode: 'first_fully_visible'
          });
        }
      }
      return { colX, rowY, totW, totH, padT };
    };
    const getMaxScrollX = () => {
      if (!vp) return 0;
      const sh = curSheet();
      const { colX } = getCellOffsets(sh);
      const totW = colX[colX.length - 1] || 0;
      const vwLive = vp.clientWidth || cachedVw || 380;
      return Math.max(0, totW - vwLive);
    };
    const syncRowHandle = () => {
      if (!rowScrubber || !vp || !vp.isConnected) return;
      if (rowScrubber.syncFromModel) rowScrubber.syncFromModel();
    };
    const syncHBar = () => {
      if (!hBar || !hThumb || !vp) return;
      const sh = curSheet();
      const { colX } = getCellOffsets(sh);
      const totW = colX[colX.length - 1] || 0;
      const vwLive = vp.clientWidth || cachedVw || 380;
      const maxX = Math.max(0, totW - vwLive);
      if (maxX <= 8) {
        hBar.classList.remove('vis');
        return;
      }
      hBar.classList.add('vis');
      const trackW = hBar.clientWidth || Math.max(120, vwLive - 34);
      const thumbW = Math.max(28, Math.min(trackW, Math.round((vwLive / Math.max(1, totW)) * trackW)));
      const ratioX = Math.max(0, Math.min(1, (vp.scrollLeft || 0) / maxX));
      const leftPx = Math.round(ratioX * Math.max(0, trackW - thumbW));
      hThumb.style.width = thumbW + 'px';
      hThumb.style.transform = `translate3d(${leftPx}px,0,0)`;
    };
    const schedulePrewarm = () => {
      if (prewarmTimer || pinchingNow || !tileCache.prewarm) return;
      prewarmTimer = setTimeout(() => {
        prewarmTimer = 0;
        if (!vp.isConnected || pinchingNow || !tileCache.prewarm) return;
        try {
          if (tileCache.prewarm(scrollDirY)) schedulePrewarm();
        } catch { }
      }, 24);
    };

    const layoutViewer = () => {
      if (!vp || !vp.isConnected) return;
      cachedVw = vp.clientWidth || cachedVw;
      cachedVh = vp.clientHeight || cachedVh;
      const docpv = document.getElementById('docpv');
      const sat = getSatPx();
      const dpvTop = docpv ? docpv.querySelector('#dpv-top') : null;
      const tabBar = docpv ? docpv.querySelector('#vtabs-ws') : null;
      const topH = dpvTop ? dpvTop.offsetHeight : (54 + sat);
      const tabH = (tabBar && getComputedStyle(tabBar).display !== 'none') ? tabBar.offsetHeight : 0;
      if (tabBar && dpvTop) tabBar.style.top = topH + 'px';
      if (shtBar) shtBar.style.top = (topH + tabH) + 'px';
      const barsH = topH + tabH + (shtBar ? shtBar.offsetHeight : 38);
      const barsHid = !!(docpv && docpv.classList.contains('bars-hid'));
      const rootTop = rootEl.getBoundingClientRect ? Math.max(0, rootEl.getBoundingClientRect().top) : 0;
      const targetTop = Math.max(0, (barsHid ? sat : barsH) - rootTop);
      if (docpv) docpv.style.setProperty('--xlv-top', targetTop + 'px');
      const reduceMotion = document.documentElement.classList.contains('reduce-motion') ||
        (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (Math.abs(targetTop - hdrTargetY) > 0.5) {
        const oldMaxS = xlsModel ? xlsModel.maxScroll() : 0;
        const wasAtBottom = oldMaxS > 8 && vp.scrollTop >= oldMaxS - 6;
        hdrStartY = hdrTopY;
        hdrTargetY = targetTop;
        syncSpacerSize();
        if (wasAtBottom && xlsModel) {
          vp.scrollTop = xlsModel.maxScroll();
        }
        if (reduceMotion) {
          if (hdrAnimRaf) { cancelAnimationFrame(hdrAnimRaf); hdrAnimRaf = 0; }
          hdrTopY = targetTop;
          schedulePaint(true);
        } else {
          hdrAnimT0 = performance.now();
          if (!hdrAnimRaf) hdrAnimRaf = requestAnimationFrame(stepHdrAnim);
        }
      } else {
        syncSpacerSize();
        schedulePaint(true);
      }
      if (rowScrubber && rowScrubber.syncMetrics) rowScrubber.syncMetrics();
      syncRowHandle();
      syncHBar();
    };
    const hitTest = (clientX, clientY) => {
      const sh = curSheet();
      const rc = (cv && cv.getBoundingClientRect()) || vp.getBoundingClientRect();
      const lx = clientX - rc.left;
      const ly = clientY - rc.top - getTopPad();
      if (lx < 0 || ly < 0 || lx > rc.width || clientY - rc.top > rc.height) return null;
      const stpBody = Math.max(0, vp.scrollTop);
      const { colX, rowY, rw, ch } = getCellOffsets(sh);
      const fzR = Math.max(0, Math.min(sh.maxR + 1, (sh.freeze && sh.freeze.r) || 0));
      const fzC = Math.max(0, Math.min(sh.maxC + 1, (sh.freeze && sh.freeze.c) || 0));
      const fzW = fzC > 0 ? Math.max(0, (colX[fzC] || rw) - rw) : 0;
      const fzH = fzR > 0 ? Math.max(0, (rowY[fzR] || ch) - ch) : 0;
      if (sh.showHeaders && lx < rw && ly < ch) return { zone: 'corner' };
      const gx = (lx - rw < fzW) ? lx : (lx + vp.scrollLeft);
      const gy = (ly - ch < fzH) ? ly : (ly + stpBody);
      if (sh.showHeaders && ly < ch) return { zone: 'colhdr', c: findSlotCore(colX, sh.maxC, gx) };
      if (sh.showHeaders && lx < rw) return { zone: 'rowhdr', r: findSlotCore(rowY, sh.maxR, gy) };
      let r = findSlotCore(rowY, sh.maxR, gy);
      let c = findSlotCore(colX, sh.maxC, gx);
      const mg = getMergeMapsCore(sh).cellToMerge.get(`${r},${c}`);
      if (mg) { r = mg.r1; c = mg.c1; }
      return { zone: 'cell', r, c };
    };

    const syncState = () => {
      const sh = curSheet();
      if (shNameEl) shNameEl.textContent = sh.name;
      if (refEl) refEl.textContent = refStr(sel.r1, sel.c1);
      if (docState) {
        docState.curSheetIdx = curSheetIdx;
        docState._gridZoom = zoom;
      }
      if (typeof hooks.onStateChange === 'function') {
        hooks.onStateChange({
          sheetName: sh.name,
          filtered: hasActiveFilter(sh),
          frozen: isFrozen(sh),
          zoom
        });
      }
    };

    const syncExternalProj = () => {
      if (!docState || !docState.projectionActive) return;
      if (window.Android && Android.getExternalDisplayCount && Android.getExternalDisplayCount() > 0 && Android.presentProjectionSlide) {
        clearTimeout(projTimer);
        projTimer = setTimeout(() => {
          try { Android.presentProjectionSlide(cv.toDataURL('image/jpeg', 0.92)); } catch { }
        }, 60);
      }
    };

    const paintNow = () => {
      renderRaf = 0;
      if (!vp.isConnected) return;
      const sh = curSheet();
      const { colX, rowY, rw, ch } = getCellOffsets(sh);
      const totW = colX[colX.length - 1], totH = rowY[rowY.length - 1];
      const topOff = getTopPad();
      const vw = cachedVw || vp.clientWidth || 380, vh = cachedVh || vp.clientHeight || 560;
      const sl = vp.scrollLeft, stp = Math.max(0, vp.scrollTop);
      const padT = Math.max(0, Math.round(hdrTargetY));
      const nextW = totW + 'px', nextH = (totH + padT) + 'px';
      if (sp.style.width !== nextW) sp.style.width = nextW;
      if (sp.style.height !== nextH) sp.style.height = nextH;
      const mergeMeta = getMergeMapsCore(sh);
      const findSet = new Set();
      let curFindKey = '';
      searchMatches.forEach((m, i) => {
        if (m.sheetIdx !== curSheetIdx) return;
        const k = `${m.r},${m.c}`;
        findSet.add(k);
        if (i === searchIdx) curFindKey = k;
      });
      const filterMetaGrid = parseFilterBoundsCore(sh);
      const sr1 = Math.min(sel.r1, sel.r2), sr2 = Math.max(sel.r1, sel.r2);
      const sc1 = Math.min(sel.c1, sel.c2), sc2 = Math.max(sel.c1, sel.c2);

      const info = drawSheetToCanvasCore(cv, ctx, sh, {
        colX, rowY, sl, stp, vw, vh, zoom, sr1, sr2, sc1, sc2,
        selR1: sel.r1, selC1: sel.c1, highlightCross: false,
        findSet, curFindKey, filterMetaGrid, mergeMeta, rw, ch, topOff,
        tileCache, lodActive, dataVer, skipTileCache: pinchingNow
      });

      // Selection box (green outline) + header Filter dropdown arrows
      const frag = document.createDocumentFragment();
      const fzR = info ? info.fzR : 0, fzC = info ? info.fzC : 0;
      const sx = sc1 < fzC ? colX[sc1] : (colX[sc1] - sl);
      const sy = topOff + (sr1 < fzR ? rowY[sr1] : (rowY[sr1] - stp));
      const sw = colX[sc2 + 1] - colX[sc1], shh = rowY[sr2 + 1] - rowY[sr1];
      if (sx + sw > rw && sx < vw && sy + shh > topOff + ch && sy < vh && sw > 0 && shh > 0) {
        const sbox = document.createElement('div');
        sbox.className = 'ox-selbox';
        sbox.style.cssText = `left:${sx}px;top:${sy}px;width:${sw}px;height:${shh}px;border:2.5px solid #16a34a;background:rgba(22,163,74,.08);z-index:6`;
        frag.appendChild(sbox);
      }

      if (filterMetaGrid && info) {
        const fr = filterMetaGrid.r;
        const fh = rowY[fr + 1] - rowY[fr];
        if (fh > 0 && (fr < fzR || (fr >= info.rBodyStart && fr <= info.rBodyEnd))) {
          const cMin = filterMetaGrid.c1, cMax = filterMetaGrid.c2;
          for (let c = cMin; c <= cMax; c++) {
            if (c >= fzC && (c < info.cBodyStart || c > info.cBodyEnd)) continue;
            const cw = colX[c + 1] - colX[c];
            if (cw < 18) continue;
            const btn = document.createElement('button');
            const isColFlt = !!(sh.colFilters && sh.colFilters[c]);
            btn.type = 'button';
            btn.className = 'ox-flt-btn' + (isColFlt ? ' on' : '');
            btn.dataset.xfcol = c;
            btn.textContent = '▾';
            const bx = (c < fzC ? colX[c + 1] : (colX[c + 1] - sl)) - 20;
            const by = topOff + (fr < fzR ? rowY[fr] : (rowY[fr] - stp)) + Math.max(1, (fh - 18) * 0.5);
            if (bx >= rw && by >= topOff + ch) {
              btn.style.cssText = `left:${bx}px;top:${by}px;${isColFlt ? 'background:#2f6bff;border-color:#2563eb;color:#fff' : ''}`;
              frag.appendChild(btn);
            }
          }
        }
      }
      for (const chObj of (sh.charts || [])) {
        const cx = rw + (chObj.x || 20) * zoom - sl;
        const cy = topOff + ch + (chObj.y || 20) * zoom - stp;
        const cw = Math.max(120, Math.round((chObj.w || 300) * zoom));
        const chh = Math.max(90, Math.round((chObj.h || 210) * zoom));
        if (cx + cw > rw && cx < vw && cy + chh > topOff + ch && cy < vh) {
          const box = document.createElement('div');
          box.className = 'ox-chart-box';
          box.style.cssText = `position:absolute;left:${Math.round(cx)}px;top:${Math.round(cy)}px;width:${cw}px;height:${chh}px;pointer-events:none;background:#fff;border:1px solid #cbd5e1;border-radius:6px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08);z-index:4`;
          const cData = extractChartData(sh, chObj);
          box.innerHTML = renderChartSvg(chObj, cData, chObj.w || 300, chObj.h || 210);
          const svgEl = box.querySelector('svg');
          if (svgEl) { svgEl.style.width = '100%'; svgEl.style.height = '100%'; }
          frag.appendChild(box);
        }
      }
      for (const imObj of (sh.images || [])) {
        const ix = rw + (imObj.x || 0) * zoom - sl;
        const iy = topOff + ch + (imObj.y || 0) * zoom - stp;
        const iw = Math.max(24, Math.round((imObj.w || 180) * zoom));
        const ih = Math.max(24, Math.round((imObj.h || 120) * zoom));
        if (ix + iw > rw && ix < vw && iy + ih > topOff + ch && iy < vh) {
          const imgEl = document.createElement('img');
          imgEl.src = imObj.src;
          imgEl.style.cssText = `position:absolute;left:${Math.round(ix)}px;top:${Math.round(iy)}px;width:${iw}px;height:${ih}px;object-fit:contain;pointer-events:none;z-index:3`;
          frag.appendChild(imgEl);
        }
      }
      selOvl.replaceChildren(frag);
      syncRowHandle();
      syncHBar();
      syncState();
      syncExternalProj();
      schedulePrewarm();
    };

    const schedulePaint = (immediate = false) => {
      if (immediate) {
        _offCache = null;
        dataVer++;
        if (renderRaf) { cancelAnimationFrame(renderRaf); renderRaf = 0; }
        paintNow();
      } else if (!renderRaf) {
        renderRaf = requestAnimationFrame(paintNow);
      }
    };

    const openColumnFilterModal = (colIdx) => {
      const sh = curSheet();
      const b = parseFilterBoundsCore(sh) || { r1: 0, c1: 0, r2: getHdrDataBounds(sh).maxDataR, c2: getHdrDataBounds(sh).maxDataC };
      const pendingRange = sh.filterRange || `${refStr(b.r1, b.c1)}:${refStr(Math.max(b.r2, sh.maxR), Math.max(b.c2, b.c1))}`;
      const col = Math.max(0, Math.min(b.c2, colIdx | 0));
      let lastDataR = b.r1;
      for (const rc of sh.cells.keys()) {
        const [rr] = rc.split(',').map(Number);
        if (rr > b.r1) lastDataR = Math.max(lastDataR, rr);
      }
      const counts = new Map();
      for (let r = b.r1 + 1; r <= lastDataR; r++) {
        const txt = getCellDispTextCore(sh.cells.get(`${r},${col}`));
        counts.set(txt, (counts.get(txt) || 0) + 1);
      }
      const uniq = [...counts.keys()].sort((a, b2) => {
        if (a === '(Blank)') return 1;
        if (b2 === '(Blank)') return -1;
        const na = +a, nb = +b2;
        if (!isNaN(na) && !isNaN(nb)) return na - nb;
        return a.localeCompare(b2);
      });
      const existing = sh.colFilters && sh.colFilters[col];
      const selected = existing && existing.values ? new Set(existing.values) : new Set();
      const hdrTxt = sh.cells.get(`${b.r1},${col}`)?.v || `Column ${colToName(col)}`;

      showModal(`
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <h3 style="text-align:left;margin:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(String(hdrTxt))}</h3>
          <span id="xlv-fcnt" style="font-size:12px;font-weight:700;color:#60a5fa">${selected.size} selected</span>
        </div>
        <input class="ox-fin" id="xlv-fsrch" placeholder="Enter content first" autocomplete="off">
        <div class="xlv-fchk-row sa" id="xlv-fsall" role="checkbox" aria-checked="false"><span>Select all</span><i class="xlv-circ" id="xlv-fsall-i"></i></div>
        <div style="overflow:auto;max-height:40vh;display:flex;flex-direction:column;gap:2px" id="xlv-flist"></div>
        <div id="xlv-fhint" style="font-size:11.5px;color:#94a3b8;text-align:center;min-height:15px"></div>
        <div class="xlv-fbtns">
          <button type="button" id="xlv-fcancel" style="background:#2b2e38;color:#e5e7eb">Cancel</button>
          <button type="button" id="xlv-fdone" style="background:#2f6bff;color:#fff">Done</button>
        </div>`, (bd) => {
        const srch = bd.querySelector('#xlv-fsrch');
        const listEl = bd.querySelector('#xlv-flist');
        const sallRow = bd.querySelector('#xlv-fsall');
        const sallIcon = bd.querySelector('#xlv-fsall-i');
        const cntEl = bd.querySelector('#xlv-fcnt');
        const hintEl = bd.querySelector('#xlv-fhint');
        const doneBtn = bd.querySelector('#xlv-fdone');
        let vis = uniq;

        const syncControls = () => {
          let visSel = 0;
          for (const u of vis) if (selected.has(u)) visSel++;
          const allVis = vis.length > 0 && visSel === vis.length;
          const someVis = visSel > 0 && visSel < vis.length;
          sallIcon.classList.toggle('on', allVis);
          sallIcon.classList.toggle('indet', someVis);
          sallRow.setAttribute('aria-checked', allVis ? 'true' : (someVis ? 'mixed' : 'false'));
          if (cntEl) cntEl.textContent = `${selected.size} selected`;
          doneBtn.disabled = selected.size === 0;
          if (hintEl) hintEl.textContent = selected.size === 0 ? 'Select at least one value' : '';
        };

        const drawItems = () => {
          const q = (srch.value || '').trim().toLowerCase();
          vis = uniq.filter((u) => !q || u.toLowerCase().includes(q));
          listEl.innerHTML = vis.map((u, idx) => `
            <div class="xlv-fchk-row" data-fi="${idx}" role="checkbox" aria-checked="${selected.has(u) ? 'true' : 'false'}">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">${esc(u)}</span>
              <i class="xlv-circ ${selected.has(u) ? 'on' : ''}"></i>
            </div>`).join('');
          syncControls();
        };
        drawItems();
        srch.addEventListener('input', drawItems);
        sallRow.addEventListener('click', () => {
          const allOn = vis.length > 0 && vis.every((u) => selected.has(u));
          for (const u of vis) { if (allOn) selected.delete(u); else selected.add(u); }
          drawItems();
        });
        listEl.addEventListener('click', (e) => {
          const row = e.target.closest('[data-fi]');
          if (!row) return;
          const u = vis[+row.dataset.fi];
          if (selected.has(u)) selected.delete(u); else selected.add(u);
          const icEl = row.querySelector('.xlv-circ');
          const on = selected.has(u);
          if (icEl) icEl.classList.toggle('on', on);
          row.setAttribute('aria-checked', on ? 'true' : 'false');
          syncControls();
        });
        bd.querySelector('#xlv-fcancel').onclick = closeModal;
        doneBtn.onclick = () => {
          if (selected.size === 0) return;
          sh.filterRange = pendingRange;
          sh.colFilters = sh.colFilters || {};
          if (selected.size === uniq.length) delete sh.colFilters[col];
          else sh.colFilters[col] = { values: new Set(selected) };
          applyColFiltersCore(sh);
          closeModal();
          schedulePaint(true);
        };
      });
    };

    const sortActiveColumn = (asc) => {
      const sh = curSheet();
      const col = sel.c1;
      const minR = 1;
      const { maxDataR } = getHdrDataBounds(sh);
      const rIdx = [];
      for (let r = minR; r <= maxDataR; r++) {
        let hasAny = false;
        for (let c = 0; c <= sh.maxC; c++) if (sh.cells.has(`${r},${c}`)) { hasAny = true; break; }
        if (hasAny) rIdx.push(r);
      }
      if (rIdx.length < 2) { schedulePaint(true); return; }
      if (!sh._origRowsBeforeSort) {
        sh._origRowsBeforeSort = {
          rIdx: rIdx.slice(),
          recs: rIdx.map((r) => {
            const rowMap = new Map();
            for (let c = 0; c <= sh.maxC; c++) if (sh.cells.has(`${r},${c}`)) rowMap.set(c, sh.cells.get(`${r},${c}`));
            return { rowMap, ht: sh.rowHeights[r], hid: sh.hiddenRows.has(r) };
          })
        };
      }
      const recs = rIdx.map((r) => {
        const rowMap = new Map();
        for (let c = 0; c <= sh.maxC; c++) if (sh.cells.has(`${r},${c}`)) rowMap.set(c, sh.cells.get(`${r},${c}`));
        const keyVal = rowMap.get(col)?.v ?? '';
        return { r, keyVal, rowMap, ht: sh.rowHeights[r], hid: sh.hiddenRows.has(r) };
      });
      recs.sort((a, b) => {
        const va = a.keyVal, vb = b.keyVal;
        const ea = va === '' || va == null, eb = vb === '' || vb == null;
        if (ea && eb) return 0;
        if (ea) return 1;
        if (eb) return -1;
        const na = typeof va === 'number' ? va : (typeof va === 'string' && va.trim() !== '' && !isNaN(+va) ? +va : NaN);
        const nb = typeof vb === 'number' ? vb : (typeof vb === 'string' && vb.trim() !== '' && !isNaN(+vb) ? +vb : NaN);
        const cmp = (!isNaN(na) && !isNaN(nb)) ? (na - nb) : String(va).toLowerCase().localeCompare(String(vb).toLowerCase());
        return asc ? cmp : -cmp;
      });
      for (const r of rIdx) {
        for (let c = 0; c <= sh.maxC; c++) sh.cells.delete(`${r},${c}`);
        delete sh.rowHeights[r];
        sh.hiddenRows.delete(r);
      }
      recs.forEach((rec, idx) => {
        const tr = rIdx[idx];
        if (rec.ht) sh.rowHeights[tr] = rec.ht;
        if (rec.hid) sh.hiddenRows.add(tr);
        for (const [c, cell] of rec.rowMap.entries()) sh.cells.set(`${tr},${c}`, cell);
      });
      if (hasActiveFilter(sh)) applyColFiltersCore(sh);
      schedulePaint(true);
    };

    const resetSort = () => {
      const sh = curSheet();
      const snap = sh._origRowsBeforeSort;
      if (!snap) {
        window.toast && toast('Already in original order');
        return;
      }
      const { rIdx, recs } = snap;
      for (const r of rIdx) {
        for (let c = 0; c <= sh.maxC; c++) sh.cells.delete(`${r},${c}`);
        delete sh.rowHeights[r];
        sh.hiddenRows.delete(r);
      }
      recs.forEach((rec, idx) => {
        const tr = rIdx[idx];
        if (rec.ht) sh.rowHeights[tr] = rec.ht;
        if (rec.hid) sh.hiddenRows.add(tr);
        for (const [c, cell] of rec.rowMap.entries()) sh.cells.set(`${tr},${c}`, cell);
      });
      sh._origRowsBeforeSort = null;
      if (hasActiveFilter(sh)) applyColFiltersCore(sh);
      schedulePaint(true);
      window.toast && toast('Sort reset');
    };

    syncSpacerSize();
    rowScrubber = (window.PP_UI && PP_UI.createScrollPill && xlsModel) ? PP_UI.createScrollPill(docpvEl, {
      scrollEl: vp,
      barEl: docpvEl,
      model: xlsModel,
      viewerName: 'XLS',
      checkTitle: false,
      showBubble: true,
      getZoom: () => zoom,
      initialLabel: 'Row 1',
      formatLabel: (idx) => `Row ${(idx + 1).toLocaleString()}`,
      onStep: (delta) => {
        const curIdx = xlsModel.indexAt(vp.scrollTop || 0);
        const nxtIdx = Math.max(xlsModel.startIndex(), Math.min(xlsModel.count() - 1, curIdx + delta * 15));
        const tgt = xlsModel.offsetForIndex(nxtIdx, 'top');
        if (rowScrubber && rowScrubber.verifyOffset) rowScrubber.verifyOffset(tgt);
        else vp.scrollTop = tgt;
      },
      onTap: () => {
        if (window.sheet) {
          const sh = curSheet();
          sheet(`<h3>Go to row</h3><input class="in" id="xlv-go-row" type="number" min="1" max="${sh.maxR + 1}" value="1"><div class="acts" style="margin-top:10px"><button class="btn g" data-a="sheetx">Cancel</button><button class="btn" id="xlv-go-btn">Jump</button></div>`);
          const inp = document.getElementById('xlv-go-row');
          const go = document.getElementById('xlv-go-btn');
          if (inp) { inp.focus(); inp.select(); }
          if (go) go.onclick = () => {
            const rIdx = Math.max(0, Math.min(sh.maxR, ((+inp?.value || 1) - 1)));
            const tgt = xlsModel.offsetForIndex(rIdx, 'top');
            if (rowScrubber && rowScrubber.verifyOffset) rowScrubber.verifyOffset(tgt);
            else vp.scrollTop = tgt;
            sheet();
          };
        }
      }
    }) : null;

    const barCtrl = (window.PP_UI && PP_UI.createBarHideController)
      ? PP_UI.createBarHideController(docpvEl, vp, {
        disableTapToggle: true,
        minHideTop: 180,
        isLocked: () => !!(modalEl || (docState && (docState.searchOpen || docState.projectionActive))),
        onChange: () => { layoutViewer(); if (rowScrubber && rowScrubber.syncMetrics) rowScrubber.syncMetrics(); syncRowHandle(); }
      })
      : null;

    // Scroll tracking (M3 hide bars) + LOD fast-scroll + idle sharp refine
    let lastStp = vp.scrollTop;
    vp.addEventListener('scroll', () => {
      const curStp = vp.scrollTop;
      const dy = curStp - lastStp;
      if (Math.abs(dy) > 0.5) scrollDirY = dy > 0 ? 1 : -1;
      lastStp = curStp;
      if (zoom < 0.42) {
        lodActive = true;
        clearTimeout(idleRefineTimer);
        idleRefineTimer = setTimeout(() => {
          lodActive = false;
          if (vp.isConnected) schedulePaint(false);
        }, 140);
      } else {
        lodActive = false;
      }
      syncRowHandle();
      syncHBar();
      schedulePaint(false);
      const maxS = xlsModel ? xlsModel.maxScroll() : 0;
      if (typeof hooks.onScrollDelta === 'function') hooks.onScrollDelta(dy, curStp, maxS);
    }, { passive: true });

    // Pinch zoom (25%-400%) + double tap fit-width <-> 100% (full-canvas anchored render, zero black voids)
    const getFitWidthZoom = () => {
      const sh = curSheet();
      let baseTot = 40;
      for (let c = 0; c <= Math.min(sh.maxC, 12); c++) {
        if (!sh.hiddenCols.has(c) && (sh.cells.size === 0 || [...sh.cells.keys()].some((k) => +k.split(',')[1] === c))) {
          baseTot += (sh.colWidths[c] || 84);
        }
      }
      const vw = vp.clientWidth || 360;
      return Math.max(0.25, Math.min(1.5, +(vw / Math.max(120, baseTot)).toFixed(2)));
    };
    let pinchDocX = 0, pinchDocY = 0;
    const pz = SH().createPinchZoom(vp, cv, {
      minScale: 0.25,
      maxScale: 4.0,
      fitScale: getFitWidthZoom(),
      initialScale: zoom,
      enableDoubleTap: true,
      getContentWidth: () => (getCellOffsets(curSheet()).colX.slice(-1)[0] || 600) / (zoom || 1),
      getContentHeight: () => (getCellOffsets(curSheet()).rowY.slice(-1)[0] || 800) / (zoom || 1),
      onToast: (pct) => SH().showZoomToast(rootEl, pct),
      onPinchStart: (fx, fy) => {
        pinchingNow = true;
        const z = zoom || 1;
        const fx0 = fx != null ? fx : (vp.clientWidth || 380) * 0.5;
        const fy0 = fy != null ? fy : (vp.clientHeight || 560) * 0.5;
        pinchDocX = Math.max(0, vp.scrollLeft + fx0) / z;
        pinchDocY = Math.max(0, vp.scrollTop + fy0 - getTopPad()) / z;
      },
      onZoomFrame: (newS, _tx, _ty, isPinch, fx, fy) => {
        cv.style.transform = '';
        selOvl.style.transform = '';
        if (isPinch) {
          pinchingNow = true;
          lodActive = newS < 0.72;
          zoom = newS;
          _offCache = null;
          const sz = syncSpacerSize();
          const vwL = vp.clientWidth || cachedVw || 380;
          const vhL = vp.clientHeight || cachedVh || 560;
          const maxX = Math.max(0, (sz ? sz.totW : 0) - vwL);
          const maxY = Math.max(0, (sz ? sz.totH + sz.padT : 0) - vhL);
          const fxNow = fx != null ? fx : vwL * 0.5;
          const fyNow = fy != null ? fy : vhL * 0.5;
          vp.scrollLeft = Math.max(0, Math.min(maxX, pinchDocX * newS - fxNow));
          vp.scrollTop = Math.max(0, Math.min(maxY, pinchDocY * newS + getTopPad() - fyNow));
          paintNow();
          if (rowScrubber && rowScrubber.syncMetrics) rowScrubber.syncMetrics();
          syncRowHandle();
          syncHBar();
        } else {
          pinchingNow = false;
          lodActive = false;
          zoom = newS;
          _offCache = null;
          _xlsModelSig = '';
          const sz = syncSpacerSize();
          if (sz) {
            const vwL = vp.clientWidth || cachedVw || 380;
            const vhL = vp.clientHeight || cachedVh || 560;
            const maxX = Math.max(0, sz.totW - vwL);
            const maxY = xlsModel ? xlsModel.maxScroll() : Math.max(0, sz.totH + sz.padT - vhL);
            if (vp.scrollLeft > maxX) vp.scrollLeft = maxX;
            if (vp.scrollTop > maxY) vp.scrollTop = maxY;
          }
          schedulePaint(true);
          if (rowScrubber && rowScrubber.syncMetrics) rowScrubber.syncMetrics();
          syncRowHandle();
          syncHBar();
        }
      },
      onZoomCommit: (newS) => {
        cv.style.transform = '';
        selOvl.style.transform = '';
        pinchingNow = false;
        zoom = newS;
        lodActive = false;
        _offCache = null;
        _xlsModelSig = '';
        vp.style.touchAction = 'pan-x pan-y';
        const sz = syncSpacerSize();
        if (sz) {
          const vwL = vp.clientWidth || cachedVw || 380;
          const vhL = vp.clientHeight || cachedVh || 560;
          const maxX = Math.max(0, sz.totW - vwL);
          const maxY = xlsModel ? xlsModel.maxScroll() : Math.max(0, sz.totH + sz.padT - vhL);
          if (vp.scrollLeft > maxX) vp.scrollLeft = maxX;
          if (vp.scrollTop > maxY) vp.scrollTop = maxY;
        }
        layoutViewer();
      }
    });
    vp.addEventListener('touchend', (e) => {
      if (e.touches && e.touches.length < 2 && pinchingNow) {
        pinchingNow = false;
        lodActive = false;
        vp.style.touchAction = 'pan-x pan-y';
        layoutViewer();
      }
    }, { passive: true });
    vp.addEventListener('touchcancel', () => {
      pinchingNow = false;
      lodActive = false;
      vp.style.touchAction = 'pan-x pan-y';
      layoutViewer();
    }, { passive: true });

    // Tap selection + double-tap + header filter arrow click + Long-press cell text selection & highlight
    let downPt = null, lastTap = 0, lpCellTimer = 0, suppressNextUp = false;
    const clearCellLp = () => { if (lpCellTimer) { clearTimeout(lpCellTimer); lpCellTimer = 0; } };
    const triggerCellInspector = (cx, cy) => {
      const hit = hitTest(cx, cy);
      if (!hit || hit.zone !== 'cell') return;
      const sh = curSheet();
      const mg = getMergeMapsCore(sh).cellToMerge.get(`${hit.r},${hit.c}`);
      const inCurSel = hit.r >= sel.r1 && hit.r <= sel.r2 && hit.c >= sel.c1 && hit.c <= sel.c2;
      if (!inCurSel) {
        sel = mg ? { r1: mg.r1, c1: mg.c1, r2: mg.r2, c2: mg.c2 } : { r1: hit.r, c1: hit.c, r2: hit.r, c2: hit.c };
        schedulePaint(true);
      }
      if (!window.DOC_SELECT || !DOC_SELECT.openExcelCellInspector) return;
      const cell = sh.cells.get(`${hit.r},${hit.c}`);
      const cellText = cell ? formatValue(cell.v, (cell.style || defaultStyle()).numFmt) : '';
      const hasMulti = sel.r2 > sel.r1 || sel.c2 > sel.c1;
      let rangeText = cellText;
      if (hasMulti) {
        const lines = [];
        for (let r = sel.r1; r <= Math.min(sel.r2, sel.r1 + 80); r++) {
          const cols = [];
          for (let c = sel.c1; c <= Math.min(sel.c2, sel.c1 + 30); c++) {
            const cObj = sh.cells.get(`${r},${c}`);
            cols.push(cObj ? formatValue(cObj.v, (cObj.style || defaultStyle()).numFmt) : '');
          }
          lines.push(cols.join('\t'));
        }
        rangeText = lines.join('\n');
      }
      const rc = (cv && cv.getBoundingClientRect()) || vp.getBoundingClientRect();
      const { colX, rowY } = getCellOffsets(sh);
      const topPad = getTopPad();
      const leftPx = rc.left + (colX[hit.c] || 0) - vp.scrollLeft;
      const topPx = rc.top + topPad + (rowY[hit.r] || 0) - vp.scrollTop;
      const wPx = Math.max(30, (colX[hit.c + 1] || colX[hit.c] + 84) - (colX[hit.c] || 0));
      const hPx = Math.max(20, (rowY[hit.r + 1] || rowY[hit.r] + 30) - (rowY[hit.r] || 0));
      const applyFill = (hexOrNull) => {
        for (let r = sel.r1; r <= sel.r2; r++) {
          for (let c = sel.c1; c <= sel.c2; c++) {
            const key = `${r},${c}`;
            const cur = sh.cells.get(key);
            if (cur) {
              cur.style = { ...(cur.style || defaultStyle()), fill: hexOrNull || '' };
            } else if (hexOrNull) {
              sh.cells.set(key, { v: '', raw: '', style: { ...defaultStyle(), fill: hexOrNull } });
            }
          }
        }
        if (docState) docState._xlHighlightDirty = true;
        dataVer++;
        tileCache.tiles.clear();
        schedulePaint(true);
      };
      DOC_SELECT.openExcelCellInspector({
        cellRef: refStr(hit.r, hit.c),
        cellText,
        rangeText,
        hasMultiCells: hasMulti,
        anchorRect: { left: leftPx, top: topPx, right: leftPx + wPx, bottom: topPx + hPx, width: wPx, height: hPx },
        onHighlight: (hex) => applyFill(hex),
        onClearHighlight: () => applyFill('')
      });
    };
    vp.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-xfcol]')) return;
      if (e.isPrimary === false) { downPt = null; clearCellLp(); return; }
      downPt = { x: e.clientX, y: e.clientY, t: Date.now() };
      clearCellLp();
      suppressNextUp = false;
      lpCellTimer = setTimeout(() => {
        if (!downPt) return;
        suppressNextUp = true;
        const p0 = downPt;
        downPt = null;
        triggerCellInspector(p0.x, p0.y);
      }, 420);
    }, { passive: true });
    vp.addEventListener('pointermove', (e) => {
      if (!downPt) return;
      if (Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) > 9) clearCellLp();
    }, { passive: true });
    vp.addEventListener('pointercancel', clearCellLp, { passive: true });
    vp.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearCellLp();
      if (!suppressNextUp) triggerCellInspector(e.clientX, e.clientY);
    });
    vp.addEventListener('pointerup', (e) => {
      clearCellLp();
      if (suppressNextUp) { suppressNextUp = false; return; }
      const fbtn = e.target.closest('[data-xfcol]');
      if (fbtn) {
        e.stopPropagation();
        openColumnFilterModal(+fbtn.dataset.xfcol);
        return;
      }
      if (!downPt) return;
      const d0 = downPt; downPt = null;
      if (Math.hypot(e.clientX - d0.x, e.clientY - d0.y) > 10 || Date.now() - d0.t > 380) return;
      const now = Date.now();
      if (now - lastTap < 280) {
        lastTap = 0;
        const fw = getFitWidthZoom();
        const targetS = Math.abs(zoom - 1.0) < 0.08 ? fw : 1.0;
        if (pz) pz.setScale(targetS);
        else { zoom = targetS; schedulePaint(true); }
        SH().showZoomToast(rootEl, targetS * 100);
        return;
      }
      lastTap = now;
      const hit = hitTest(e.clientX, e.clientY);
      const prevR = sel.r1, prevC = sel.c1;
      if (hit && hit.zone === 'cell') {
        const mg = getMergeMapsCore(curSheet()).cellToMerge.get(`${hit.r},${hit.c}`);
        sel = mg ? { r1: mg.r1, c1: mg.c1, r2: mg.r2, c2: mg.c2 } : { r1: hit.r, c1: hit.c, r2: hit.r, c2: hit.c };
        schedulePaint(true);
      } else if (hit && hit.zone === 'colhdr') {
        sel = { r1: 0, c1: hit.c, r2: curSheet().maxR, c2: hit.c };
        schedulePaint(true);
      } else if (hit && hit.zone === 'rowhdr') {
        sel = { r1: hit.r, c1: 0, r2: hit.r, c2: curSheet().maxC };
        schedulePaint(true);
      }
      if (barCtrl && (!hit || hit.zone !== 'cell' || (prevR === sel.r1 && prevC === sel.c1))) barCtrl.setHidden(!barCtrl.isHidden());
      if (typeof hooks.onTapContent === 'function') hooks.onTapContent();
    });

    const openSheetMenu = () => {
      const sh = curSheet();
      showModal(`
        <h3>Sheets</h3>
        <div style="display:flex;flex-direction:column;gap:6px;max-height:40vh;overflow:auto">
          ${wb.sheets.map((s, idx) => `<button type="button" class="xlv-mopt ${idx === curSheetIdx ? 'pri' : ''}" data-sidx="${idx}">${esc(s.name)}${idx === curSheetIdx ? ' ✓' : ''}</button>`).join('')}
        </div>
        <button type="button" class="xlv-mopt" id="xlv-shren">Rename "${esc(sh.name)}" (view only)</button>
        <button type="button" class="xlv-mopt dan" id="xlv-shcls">Cancel</button>`, (bd) => {
        bd.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-sidx]');
          if (btn) {
            curSheetIdx = +btn.dataset.sidx;
            sel = { r1: 0, c1: 0, r2: 0, c2: 0 };
            _offCache = null;
            _xlsModelSig = '';
            vp.scrollLeft = 0; vp.scrollTop = 0;
            closeModal();
            layoutViewer();
          }
        });
        bd.querySelector('#xlv-shren').onclick = () => {
          const n = prompt('Sheet label (view only):', curSheet().name);
          if (n && n.trim()) { curSheet().name = n.trim(); }
          closeModal();
          schedulePaint(true);
        };
        bd.querySelector('#xlv-shcls').onclick = closeModal;
      });
    };
    shBtn.onclick = openSheetMenu;
    shDots.onclick = openSheetMenu;

    const rzObs = typeof ResizeObserver === 'function' ? new ResizeObserver(() => layoutViewer()) : null;
    if (rzObs) rzObs.observe(vp);
    const onWinLayout = () => layoutViewer();
    window.addEventListener('resize', onWinLayout);
    window.addEventListener('pp:ime', onWinLayout);

    const api = {
      openFilter: (colIdx) => {
        const sh = curSheet();
        if (typeof colIdx === 'number') {
          openColumnFilterModal(colIdx);
          return;
        }
        if (hasActiveFilter(sh)) {
          sh.colFilters = {};
          sh.filterRange = null;
          sh.hiddenRows.clear();
          schedulePaint(true);
          window.toast && toast('Filter cleared');
          return;
        }
        const { maxDataR, maxDataC } = getHdrDataBounds(sh);
        sh.filterRange = `A1:${refStr(Math.max(1, maxDataR), Math.max(0, maxDataC))}`;
        schedulePaint(true);
        openColumnFilterModal(Math.min(sel.c1, maxDataC));
      },
      openSort: () => {
        const hdrName = curSheet().cells.get(`0,${sel.c1}`)?.v || colToName(sel.c1);
        showModal(`
          <h3>Sort by</h3>
          <div style="text-align:center;font-size:12px;color:#94a3b8;margin-top:-4px">Column: ${esc(String(hdrName))}</div>
          <button type="button" class="xlv-mopt" id="xlv-sa">Ascending</button>
          <button type="button" class="xlv-mopt" id="xlv-sd">Descending</button>
          <button type="button" class="xlv-mopt" id="xlv-sr">Reset</button>
          <button type="button" class="xlv-mopt dan" id="xlv-sx">Cancel</button>`, (bd) => {
          bd.querySelector('#xlv-sa').onclick = () => { closeModal(); sortActiveColumn(true); };
          bd.querySelector('#xlv-sd').onclick = () => { closeModal(); sortActiveColumn(false); };
          bd.querySelector('#xlv-sr').onclick = () => { closeModal(); resetSort(); };
          bd.querySelector('#xlv-sx').onclick = closeModal;
        });
      },
      openFreeze: () => {
        const sh = curSheet();
        const frozen = isFrozen(sh);
        showModal(`
          <h3>Freeze panes</h3>
          ${frozen ? `<button type="button" class="xlv-mopt pri" id="xlv-fun">Unfreeze</button>` : ''}
          <button type="button" class="xlv-mopt" id="xlv-fcur">Current cell (${refStr(sel.r1, sel.c1)})</button>
          <button type="button" class="xlv-mopt" id="xlv-ftop">Top row</button>
          <button type="button" class="xlv-mopt" id="xlv-fcol">First column</button>
          <button type="button" class="xlv-mopt" id="xlv-fboth">First row and first column</button>
          <button type="button" class="xlv-mopt dan" id="xlv-fc">Cancel</button>`, (bd) => {
          if (frozen) bd.querySelector('#xlv-fun').onclick = () => { sh.freeze = { r: 0, c: 0 }; closeModal(); schedulePaint(true); };
          bd.querySelector('#xlv-fcur').onclick = () => { sh.freeze = { r: sel.r1, c: sel.c1 }; closeModal(); schedulePaint(true); };
          bd.querySelector('#xlv-ftop').onclick = () => { sh.freeze = { r: 1, c: 0 }; closeModal(); schedulePaint(true); };
          bd.querySelector('#xlv-fcol').onclick = () => { sh.freeze = { r: 0, c: 1 }; closeModal(); schedulePaint(true); };
          bd.querySelector('#xlv-fboth').onclick = () => { sh.freeze = { r: 1, c: 1 }; closeModal(); schedulePaint(true); };
          bd.querySelector('#xlv-fc').onclick = closeModal;
        });
      },
      enterProjection: () => {
        if (!docState) return;
        docState.projectionActive = true;
        if (typeof hooks.onSetBarsHidden === 'function') hooks.onSetBarsHidden(true);
        const savedZoom = zoom;
        const projZoom = Math.min(2.2, Math.max(1.2, zoom * 1.25));
        if (pz) pz.setScale(projZoom);
        else { zoom = projZoom; schedulePaint(true); }
        let bar = document.getElementById('xlv-proj-bar');
        if (!bar) {
          bar = document.createElement('div');
          bar.id = 'xlv-proj-bar';
          bar.className = 'xlv-proj-bar';
          const hasExt = window.Android && Android.getExternalDisplayCount && Android.getExternalDisplayCount() > 0;
          bar.innerHTML = `<button type="button" id="xlv-proj-exit">Exit Projection</button><span style="background:rgba(15,23,42,.85);color:#fff;padding:6px 12px;border-radius:99px;font-size:12px;font-weight:700">${hasExt ? 'Casting External Display' : 'Present Mode'}</span>`;
          document.body.appendChild(bar);
          bar.querySelector('#xlv-proj-exit').onclick = () => {
            docState.projectionActive = false;
            bar.remove();
            if (window.Android && Android.dismissProjection) try { Android.dismissProjection(); } catch { }
            if (typeof hooks.onSetBarsHidden === 'function') hooks.onSetBarsHidden(false);
            if (pz) pz.setScale(savedZoom);
            else { zoom = savedZoom; schedulePaint(true); }
          };
        }
        syncExternalProj();
      },
      layoutViewer,
      getScrollModel: () => xlsModel,
      getScrubber: () => rowScrubber,
      setZoom: (z) => {
        const target = Math.max(0.25, Math.min(4.0, +z || 1));
        if (pz) pz.setScale(target, undefined, undefined, false);
        else { zoom = target; layoutViewer(); }
        return zoom;
      },
      setBarsHidden: (hid) => { if (shtBar) shtBar.classList.toggle('bars-hid', !!hid); layoutViewer(); },
      hasActiveFilter: () => hasActiveFilter(),
      isFrozen: () => isFrozen(),
      search: (q) => {
        searchQ = String(q || '').trim().toLowerCase();
        searchMatches = [];
        searchIdx = -1;
        if (searchQ) {
          wb.sheets.forEach((sh, sIdx) => {
            for (const [rc, cell] of sh.cells.entries()) {
              const txt = formatValue(cell.v, (cell.style || defaultStyle()).numFmt).toLowerCase();
              if (txt.includes(searchQ)) {
                const [r, c] = rc.split(',').map(Number);
                searchMatches.push({ sheetIdx: sIdx, r, c });
              }
            }
          });
          searchMatches.sort((a, b) => a.sheetIdx - b.sheetIdx || a.r - b.r || a.c - b.c);
          if (searchMatches.length) {
            searchIdx = 0;
            api.jumpMatch(0);
          } else schedulePaint(true);
        } else schedulePaint(true);
        return { count: searchMatches.length, cur: searchIdx + 1 };
      },
      jumpMatch: (delta) => {
        if (!searchMatches.length) return { count: 0, cur: 0 };
        if (delta) searchIdx = (searchIdx + delta + searchMatches.length) % searchMatches.length;
        const m = searchMatches[searchIdx];
        if (m) {
          if (m.sheetIdx !== curSheetIdx) curSheetIdx = m.sheetIdx;
          const sh = curSheet();
          sel = { r1: m.r, c1: m.c, r2: m.r, c2: m.c };
          const { colX, rowY, rw, ch } = getCellOffsets(sh);
          vp.scrollTop = Math.max(0, (rowY[m.r] || 0) - ch - 80);
          vp.scrollLeft = Math.max(0, (colX[m.c] || 0) - rw - 60);
          schedulePaint(true);
        }
        return { count: searchMatches.length, cur: searchIdx + 1 };
      },
      destroy: () => {
        if (renderRaf) { cancelAnimationFrame(renderRaf); renderRaf = 0; }
        if (hdrAnimRaf) { cancelAnimationFrame(hdrAnimRaf); hdrAnimRaf = 0; }
        clearTimeout(idleRefineTimer);
        clearTimeout(prewarmTimer);
        clearTimeout(projTimer);
        if (pz && pz.destroy) try { pz.destroy(); } catch { }
        if (tileCache && tileCache.tiles) tileCache.tiles.clear();
        window.removeEventListener('resize', onWinLayout);
        window.removeEventListener('pp:ime', onWinLayout);
        document.getElementById('xlv-proj-bar')?.remove();
        closeModal();
        if (barCtrl) try { barCtrl.destroy(); } catch { }
        if (rowScrubber && rowScrubber.destroy) try { rowScrubber.destroy(); } catch { }
        if (rzObs) try { rzObs.disconnect(); } catch { }
      }
    };

    layoutViewer();
    return api;
  }

  window.OFFICE_EXCEL_EDITOR = { enter: enterExcelEditor, mountGridViewer, workbookFromRows, parseXlsxPackage, serializeXlsxPackage, createEvaluator };
})();

