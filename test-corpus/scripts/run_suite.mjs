#!/usr/bin/env node
import http from 'http';
import fs from 'fs';
import path from 'path';
import { chromium } from 'file:///C:/Users/rayan/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const ASSETS_DIR = path.join(ROOT, 'app/src/main/assets');
const CORPUS_DIR = path.join(ROOT, 'test-corpus');
const SOURCES_DIR = path.join(CORPUS_DIR, 'sources');
const MANIFEST_PATH = path.join(CORPUS_DIR, 'manifests/corpus_manifest.json');

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? 'true'];
}));
const PHASE = args.phase || 'baseline';
const ONLY = args.only ? new Set(args.only.split(',')) : null;
const SKIP_VIEWERS = args.skipViewers === 'true';
const SKIP_CONVERSIONS = args.skipConversions === 'true';

const OUT_DIR = path.join(CORPUS_DIR, 'outputs', PHASE);
const SHOT_DIR = path.join(CORPUS_DIR, 'screenshots', PHASE);
const REPORT_PATH = path.join(CORPUS_DIR, 'manifests', `${PHASE}_report.json`);
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.ttf': 'font/ttf', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm',
  '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.traineddata': 'application/octet-stream'
};

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
      let filePath = null;
      if (cleanUrl.startsWith('/assets/')) {
        filePath = path.join(ASSETS_DIR, cleanUrl.slice('/assets/'.length));
      } else if (cleanUrl.startsWith('/corpus/')) {
        filePath = path.join(SOURCES_DIR, cleanUrl.slice('/corpus/'.length));
      } else if (cleanUrl === '/' || cleanUrl === '/index.html') {
        filePath = path.join(ASSETS_DIR, 'index.html');
      } else {
        // Fallback for relative worker/wasm/lib requests under root
        filePath = path.join(ASSETS_DIR, cleanUrl.replace(/^\/+/, ''));
      }
      if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'));
const byCat = {};
for (const item of manifest.items) {
  (byCat[item.category] ||= []).push(item);
}

let report = { phase: PHASE, startedAt: new Date().toISOString(), viewers: {}, conversions: {}, consoleErrors: [] };
if (fs.existsSync(REPORT_PATH) && args.resume === 'true') {
  try { report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf-8')); } catch {}
}
const saveReport = () => fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf-8');

const { srv, port } = await startServer();
const chromePath = fs.existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : undefined;

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-webgl', '--ignore-gpu-blocklist']
});

const context = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
const page = await context.newPage();
page.on('pageerror', (e) => report.consoleErrors.push({ type: 'pageerror', msg: String(e) }));
page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push({ type: 'console.error', msg: m.text() }); });

// Stub Android downloads bridge cleanly in Playwright so UI actions don't fail waiting on Android
await page.addInitScript(() => {
  window.__savedOutputs = [];
});

await page.goto(`http://127.0.0.1:${port}/assets/index.html`, { waitUntil: 'networkidle', timeout: 30000 });
await page.evaluate(() => { window.cfg.mtabs = false; window.cfg.wipe = true; });

// Preload ZIP & PDF libs once
await page.evaluate(async () => {
  await Promise.all([lib('zip'), lib('pptx')]);
});

async function fetchCorpusB64(relFromSources) {
  const full = path.join(SOURCES_DIR, relFromSources);
  return fs.readFileSync(full).toString('base64');
}

function saveOut(dirName, fileName, b64) {
  const d = path.join(OUT_DIR, dirName);
  fs.mkdirSync(d, { recursive: true });
  const p = path.join(d, fileName);
  fs.writeFileSync(p, Buffer.from(b64, 'base64'));
  return p;
}

// =========================================================================
// PART A: DOCUMENT VIEWER TESTS
// =========================================================================
async function testViewers() {
  const viewerCategories = [
    ['word', [0, 10, 11, 12, 13, 14, 15, 20, 47, 48]], // covers simple, images, VML watermark, behindDoc, wrapSquare, shapes, DWLR reproducer, legacy .doc!
    ['excel', [0, 2, 3, 4, 8, 9, 10, 13, 14, 42, 46]], // simple, formulas, cond fmt, merge, chart, image, freeze, large, financial, ODS, legacy .xls!
    ['ppt', [0, 2, 3, 4, 5, 8, 9, 10, 13, 45]],          // simple, images, shapes, table, chart, gradient, alpha, text over image, custom dims, legacy .ppt!
    ['pdf', [0, 2, 3, 4, 7, 8, 11, 12, 13, 14]],         // simple, TTF unicode, images, table, layered, 2col, rotated, mixed size, scanned, complex!
    ['html', [0, 1, 3, 6, 7, 8, 9, 10, 13, 14]],         // basic, ext CSS, JS, bg-img, rel-img, local font, SVG, table, linked subpage, full nested!
    ['txt', [0, 10, 25]],
    ['rtf', [0, 10, 25]],
    ['md', [0, 10, 25]],
    ['csv', [0, 10, 25]],
    ['svg', [0, 10, 25]],
    ['other', manifest.items.filter(x => x.category === 'other').map((_, i) => i)] // all 24 ODT/ODP/EPUB/CBZ/XPS/XML/JSON!
  ];

  for (const [cat, indices] of viewerCategories) {
    if (ONLY && !ONLY.has(`view_${cat}`) && !ONLY.has('viewers')) continue;
    const list = byCat[cat] || [];
    const results = [];
    for (const idx of indices) {
      const item = list[idx];
      if (!item) continue;
      const rel = item.path.replace(/^test-corpus\/sources\//, '');
      const name = path.basename(rel);
      const ext = item.format;
      const t0 = Date.now();
      let res;
      try {
        if (ext === 'pdf') {
          const b64 = await fetchCorpusB64(rel);
          res = await page.evaluate(async ({ name, b64 }) => {
            const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const tStart = performance.now();
            await openViewer({ name, b: raw });
            await new Promise(r => setTimeout(r, 350));
            const n = PV ? PV.n : 0;
            const cnv = document.querySelector('#pvi canvas');
            const errTxt = document.querySelector('#pvi')?.textContent || '';
            const info = { ok: n > 0 && !!(cnv && cnv.width > 10), pages: n, canvasW: cnv?.width || 0, canvasH: cnv?.height || 0, ms: Math.round(performance.now() - tStart), err: errTxt.includes('Could not') ? errTxt.slice(0, 120) : '' };
            pvClose();
            return info;
          }, { name, b64 });
        } else if (ext === 'svg') {
          const b64 = await fetchCorpusB64(rel);
          res = await page.evaluate(async ({ name, b64 }) => {
            const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const tStart = performance.now();
            SVG_ENGINE.openSvgViewer({ name, b: raw });
            await new Promise(r => setTimeout(r, 150));
            const el = document.getElementById('svgv');
            const hasSvg = !!(el && el.querySelector('svg'));
            const ok = hasSvg;
            el?.remove();
            return { ok, hasSvg, ms: Math.round(performance.now() - tStart) };
          }, { name, b64 });
        } else {
          const b64 = await fetchCorpusB64(rel);
          // For HTML nested project URL testing, also pass sourceUrl if available
          res = await page.evaluate(async ({ name, b64, url }) => {
            const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const tStart = performance.now();
            const isHtml = /\.(html?|htm)$/i.test(name);
            const htmlRel = url.split('/corpus/html/')[1] || '';
            const resolveAsset = isHtml ? async (relP) => {
              const r2 = await fetch('/corpus/html/' + String(relP).replace(/^\/+/, ''));
              if (!r2.ok) return null;
              const ab = await r2.arrayBuffer();
              return { bytes: new Uint8Array(ab), mime: r2.headers.get('content-type') || '' };
            } : null;
            await SVG_ENGINE.openDocumentPreview({ name, b: raw, sourceUrl: url, relPath: htmlRel, resolveAsset });
            await new Promise(r => setTimeout(r, isHtml ? 650 : 350));
            const docpv = document.getElementById('docpv');
            const st = SVG_ENGINE.getDocState ? SVG_ENGINE.getDocState() : null;
            const stageTxt = (document.getElementById('dpv-stage')?.innerText || '').trim();
            const hasErr = /could not open|cannot be parsed|unsupported or unreadable/i.test(stageTxt);
            const isGrid = !!document.querySelector('#dpv-body .xlv-root, #dpv-body .xlv-cv, #dpv-body table');
            const isWebView = !!document.querySelector('#dpv-body iframe, #dpv-body #dpv-html-frame');
            const card = document.querySelector('#dpv-stage .dpv-card');
            const cv = card && card.querySelector('canvas');
            const pageCount = (st && st.pages && st.pages.length) || 0;
            // Inspect VML/image oversized overlap diagnostic on rendered ops!
            let maxImgRatio = 0, fgWatermarkCount = 0;
            if (st && st.pages) {
              for (const pg of st.pages) {
                for (const op of (pg.ops || [])) {
                  if (op.t === 'im') {
                    const r = Math.max(op.w / Math.max(1, pg.w), op.h / Math.max(1, pg.h));
                    if (r > maxImgRatio) maxImgRatio = r;
                    if (r > 0.55) fgWatermarkCount++;
                  }
                }
              }
            }
            const out = {
              ok: !!docpv && !hasErr && (pageCount > 0 || isGrid || isWebView || stageTxt.length > 5),
              hasErr,
              err: hasErr ? stageTxt.slice(0, 160) : '',
              pages: pageCount,
              isGrid,
              isWebView,
              canvasW: cv?.width || 0,
              canvasH: cv?.height || 0,
              maxImgRatio: +maxImgRatio.toFixed(2),
              fgHugeImgCount: fgWatermarkCount,
              sampleText: stageTxt.slice(0, 120),
              ms: Math.round(performance.now() - tStart)
            };
            return out;
          }, { name, b64, url: `http://127.0.0.1:${port}/corpus/${rel}` });

          // Capture screenshot for visual & HTML comparison before closing!
          if (idx === 8 || idx === 9 || idx === 11 || idx === 20 || idx === 0 || idx === 14 || cat === 'html' || cat === 'other') {
            await page.screenshot({ path: path.join(SHOT_DIR, `view_${cat}_${idx + 1}_${ext}.png`) });
          }
          await page.evaluate(() => {
            document.querySelector('[data-a="docpvback"]')?.click();
            document.getElementById('docpv')?.remove();
          });
        }
      } catch (e) {
        res = { ok: false, error: String(e), ms: Date.now() - t0 };
      }
      results.push({ id: item.id, name, ext, complexity: item.complexity, feature: item.feature, ...res });
    }
    report.viewers[cat] = {
      total: results.length,
      passed: results.filter(r => r.ok).length,
      failed: results.filter(r => !r.ok).length,
      results
    };
    console.log(`[VIEW ${cat}] ${report.viewers[cat].passed}/${report.viewers[cat].total} passed`);
    saveReport();
  }
}

// =========================================================================
// PART B: ALL CONVERSION DIRECTIONS (50 TESTS EACH)
// =========================================================================
async function runDirection(dirName, items, fnInBrowser) {
  if (ONLY && !ONLY.has(dirName) && !ONLY.has('conversions')) return;
  const results = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const rel = item.path.replace(/^test-corpus\/sources\//, '');
    const b64 = await fetchCorpusB64(rel);
    const t0 = Date.now();
    try {
      const out = await fnInBrowser(item, b64);
      let savedPath = '';
      if (out.ok && out.outB64) {
        savedPath = saveOut(dirName, out.outName, out.outB64);
      } else if (out.ok && out.files) {
        for (const f of out.files) savedPath = saveOut(dirName, f.name, f.b64);
      }
      results.push({
        id: item.id,
        source: rel,
        complexity: item.complexity,
        ok: !!out.ok,
        outFile: savedPath ? path.relative(ROOT, savedPath).replace(/\\/g, '/') : '',
        outBytes: out.bytes || 0,
        pages: out.pages || 0,
        error: out.error || '',
        ms: out.ms || (Date.now() - t0)
      });
    } catch (e) {
      results.push({ id: item.id, source: rel, complexity: item.complexity, ok: false, error: String(e), ms: Date.now() - t0 });
    }
    if ((i + 1) % 10 === 0) {
      const okN = results.filter(r => r.ok).length;
      console.log(`  [${dirName}] ${i + 1}/${items.length} (${okN} ok)`);
    }
  }
  report.conversions[dirName] = {
    total: results.length,
    passed: results.filter(r => r.ok).length,
    failed: results.filter(r => !r.ok).length,
    avgMs: Math.round(results.reduce((s, r) => s + (r.ms || 0), 0) / Math.max(1, results.length)),
    results
  };
  console.log(`[CONV ${dirName}] ${report.conversions[dirName].passed}/${report.conversions[dirName].total} passed (avg ${report.conversions[dirName].avgMs} ms)`);
  saveReport();
}

const b64EvalHelper = () => {
  // Runs once? Better inline small b64 helper per call
};

if (!SKIP_VIEWERS) await testViewers();

if (!SKIP_CONVERSIONS) {
  const u8ToB64Str = `(u8) => { let bin=''; for (let i=0; i<u8.length; i+=32768) bin += String.fromCharCode.apply(null, u8.subarray(i, i+32768)); return btoa(bin); }`;

  // 1. WORD -> PDF (50)
  await runDirection('word2pdf', byCat.word || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const t0 = performance.now();
    try {
      const nm = name.toLowerCase();
      const pgs = (/\.doc$/.test(nm) && window.OFFICE_CFB) ? await OFFICE_CFB.legacyDocPages(raw) : await docxPages(raw);
      const doc = await pagesToPdf(pgs, { K: 2.0, releaseBitmaps: true });
      const out = await doc.save();
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out.byteLength > 200 && pgs.length > 0, outName: name.replace(/\.[^.]+$/, '.pdf'), outB64: btoa(bin), bytes: out.byteLength, pages: pgs.length, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 2. PDF -> WORD (50)
  await runDirection('pdf2word', byCat.pdf || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const t0 = performance.now();
    try {
      const out = await pdfToDocx(raw, 'edit');
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out && out.byteLength > 500, outName: name.replace(/\.pdf$/i, '.docx'), outB64: btoa(bin), bytes: out.byteLength, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 3. EXCEL -> PDF (50)
  await runDirection('xls2pdf', byCat.excel || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const t0 = performance.now();
    try {
      const nm = name.toLowerCase();
      let pgs;
      if (/\.xls$/.test(nm) && window.OFFICE_CFB && OFFICE_CFB.isCfb(raw)) pgs = await OFFICE_CFB.legacyXlsPages(raw);
      else if (/\.ods$/.test(nm) && (!SVG_ENGINE || !SVG_ENGINE.parseOdsSheetsOffline)) throw new Error('ODS->PDF not wired in xls2pdf engine');
      else if (/\.ods$/.test(nm)) pgs = SVG_ENGINE.buildTableDocumentPages(await SVG_ENGINE.parseOdsSheetsOffline(raw), 400).pages;
      else pgs = await xlsxPages(raw);
      const doc = await pagesToPdf(pgs, { K: 2.0, releaseBitmaps: true });
      const out = await doc.save();
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out.byteLength > 200 && pgs.length > 0, outName: name.replace(/\.[^.]+$/, '.pdf'), outB64: btoa(bin), bytes: out.byteLength, pages: pgs.length, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 4. PDF -> EXCEL (50)
  await runDirection('pdf2xls', byCat.pdf || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const t0 = performance.now();
    try {
      const out = await PDF_CONVERTERS.convertPdfToXlsx(raw, 'per');
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out && out.byteLength > 500, outName: name.replace(/\.pdf$/i, '.xlsx'), outB64: btoa(bin), bytes: out.byteLength, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 5. POWERPOINT -> PDF (50)
  await runDirection('ppt2pdf', byCat.ppt || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const t0 = performance.now();
    try {
      const nm = name.toLowerCase();
      const pgs = (/\.ppt$/.test(nm) && window.OFFICE_CFB && OFFICE_CFB.isCfb(raw)) ? await OFFICE_CFB.legacyPptPages(raw) : await pptxPages(raw);
      const doc = await pagesToPdf(pgs, { K: 2.0, releaseBitmaps: true });
      const out = await doc.save();
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out.byteLength > 200 && pgs.length > 0, outName: name.replace(/\.[^.]+$/, '.pdf'), outB64: btoa(bin), bytes: out.byteLength, pages: pgs.length, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 6. PDF -> POWERPOINT (50)
  await runDirection('pdf2ppt', byCat.pdf || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const t0 = performance.now();
    try {
      const out = await PDF_CONVERTERS.convertPdfToPptx(raw, 'txt');
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out && out.byteLength > 500, outName: name.replace(/\.pdf$/i, '.pptx'), outB64: btoa(bin), bytes: out.byteLength, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 7. HTML -> PDF (50)
  await runDirection('html2pdf', byCat.html || [], async (item, b64) => page.evaluate(async ({ name, b64, htmlRel }) => {
    const htmlStr = new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
    const t0 = performance.now();
    try {
      const resolveAsset = async (relP) => {
        const r2 = await fetch('/corpus/html/' + String(relP).replace(/^\/+/, ''));
        if (!r2.ok) return null;
        const ab = await r2.arrayBuffer();
        return { bytes: new Uint8Array(ab), mime: r2.headers.get('content-type') || '' };
      };
      const pdfDoc = await flowPdf(htmlStr, { curPath: htmlRel, resolveAsset });
      const out = await pdfDoc.save();
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out.byteLength > 200, outName: name.replace(/\.html?$/i, '.pdf'), outB64: btoa(bin), bytes: out.byteLength, pages: pdfDoc.getPageCount(), ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64, htmlRel: item.path.replace(/^test-corpus\/sources\/html\//, '') }));

  // 8. IMAGE -> PDF (50)
  await runDirection('img2pdf', byCat.images || [], async (item, b64) => page.evaluate(async ({ name, fmt, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif' }[fmt] || 'image/png';
    const t0 = performance.now();
    try {
      const L = window.PDFLib || PDFLib;
      const doc = await L.PDFDocument.create();
      let im;
      if (mime === 'image/png') im = await doc.embedPng(raw);
      else if (mime === 'image/jpeg') im = await doc.embedJpg(raw);
      else {
        const bm = await createImageBitmap(new Blob([raw], { type: mime }));
        const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height;
        c.getContext('2d').drawImage(bm, 0, 0); bm.close && bm.close();
        const pb = await new Promise(r => c.toBlob(async b => r(new Uint8Array(await b.arrayBuffer())), 'image/png'));
        c.width = c.height = 0; im = await doc.embedPng(pb);
      }
      const k = Math.min(1, 595 / im.width, 842 / im.height), w = im.width * k, h = im.height * k;
      doc.addPage([w, h]).drawImage(im, { x: 0, y: 0, width: w, height: h });
      const out = await doc.save();
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out.byteLength > 200, outName: name.replace(/\.[^.]+$/, '.pdf'), outB64: btoa(bin), bytes: out.byteLength, pages: 1, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), fmt: item.format, b64 }));

  // 9. PDF -> IMAGE (50)
  await runDirection('pdf2img', byCat.pdf || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const t0 = performance.now();
    try {
      const doc = await pdocs(raw);
      const pg = await doc.getPage(1);
      const vp = pg.getViewport({ scale: 150 / 72 });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
      const cx = c.getContext('2d', { alpha: false }); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: cx, viewport: vp }).promise;
      const bl = await new Promise(r => c.toBlob(r, 'image/png'));
      const out = new Uint8Array(await bl.arrayBuffer());
      const pages = doc.numPages;
      c.width = c.height = 0; pg.cleanup && pg.cleanup(); doc.destroy && doc.destroy();
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out.byteLength > 200, outName: name.replace(/\.pdf$/i, '_p1.png'), outB64: btoa(bin), bytes: out.byteLength, pages, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 10. PDF -> MARKDOWN (50)
  await runDirection('pdf2md', byCat.pdf || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const t0 = performance.now();
    try {
      const r = await PDF_INTEL.convertPdfToMarkdown(raw, { name });
      const out = new TextEncoder().encode(r.markdown || '');
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out.byteLength > 5, outName: name.replace(/\.pdf$/i, '.md'), outB64: btoa(bin), bytes: out.byteLength, pages: r.stats?.pages || 0, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 11. SVG -> PDF (50)
  await runDirection('svg2pdf', byCat.svg || [], async (item, b64) => page.evaluate(async ({ name, b64 }) => {
    const txt = new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
    const t0 = performance.now();
    try {
      const r = await SVG_ENGINE.svgToVectorPdfBytes(txt);
      const out = r.bytes;
      let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
      return { ok: out && out.byteLength > 200, outName: name.replace(/\.svg$/i, '.pdf'), outB64: btoa(bin), bytes: out.byteLength, pages: 1, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
  }, { name: path.basename(item.path), b64 }));

  // 12..15. TXT / RTF / MD / CSV -> PDF via docpvpdf viewer pipeline (50 each!)
  for (const [dirName, list] of [['txt2pdf', byCat.txt || []], ['rtf2pdf', byCat.rtf || []], ['md2pdf', byCat.md || []], ['csv2pdf', byCat.csv || []]]) {
    await runDirection(dirName, list, async (item, b64) => page.evaluate(async ({ name, ext, b64 }) => {
      const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const t0 = performance.now();
      try {
        await SVG_ENGINE.openDocumentPreview({ name, b: raw });
        const st = SVG_ENGINE.getDocState();
        let out;
        if (st && st.pages && st.pages.length) {
          out = await (await pagesToPdf(st.pages, { K: 2.0, releaseBitmaps: true })).save();
        } else if (st && st._wbModel && window.OFFICE_EXCEL_EDITOR?.serializeXlsxPackage && typeof xlsxPages === 'function') {
          const xlsxRaw = await OFFICE_EXCEL_EDITOR.serializeXlsxPackage(st._wbModel);
          out = await (await pagesToPdf(await xlsxPages(xlsxRaw), { K: 2.0, releaseBitmaps: true })).save();
        } else if (SVG_ENGINE.buildTableDocumentPages && ext === 'csv') {
          const rows = SVG_ENGINE.parseCsvRows(new TextDecoder().decode(raw)).slice(0, 2000);
          const pgs = SVG_ENGINE.buildTableDocumentPages({ SheetNames: [name], Sheets: { [name]: rows } }, 400).pages;
          out = await (await pagesToPdf(pgs, { K: 2.0 })).save();
        }
        const pgCnt = (st && st.pages && st.pages.length) || 0;
        SVG_ENGINE.disposeDocState(st);
        document.getElementById('docpv')?.remove();
        let bin = ''; if (out) for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
        return { ok: !!(out && out.byteLength > 200), outName: name.replace(/\.[^.]+$/, '.pdf'), outB64: out ? btoa(bin) : '', bytes: out ? out.byteLength : 0, pages: pgCnt, ms: Math.round(performance.now() - t0) };
      } catch (e) {
        document.getElementById('docpv')?.remove();
        return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) };
      }
    }, { name: path.basename(item.path), ext: item.format, b64 }));
  }

  // 16. IMAGE CONVERT (50: cycles through jpg, png, webp, svg, bmp, gif, ico, tiff)
  const imgTargets = ['jpg', 'png', 'webp', 'svg', 'bmp', 'gif', 'ico', 'tiff'];
  await runDirection('img_cvt', byCat.images || [], async (item, b64) => {
    const idx = parseInt(item.id.split('_')[1], 10) || 1;
    const tgt = imgTargets[(idx - 1) % imgTargets.length];
    return page.evaluate(async ({ name, fmt, tgt, b64 }) => {
      const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif' }[fmt] || 'image/png';
      const t0 = performance.now();
      try {
        const cv = await imLoad(new Blob([raw], { type: mime }));
        const blob = await imEncode(tgt, cv, { q: 0.92 });
        const out = new Uint8Array(await blob.arrayBuffer());
        cv.width = cv.height = 0;
        let bin = ''; for (let i = 0; i < out.length; i += 32768) bin += String.fromCharCode.apply(null, out.subarray(i, i + 32768));
        return { ok: out.byteLength > 64, outName: name.replace(/\.[^.]+$/, `_to_${tgt}.${tgt === 'tiff' ? 'tif' : tgt}`), outB64: btoa(bin), bytes: out.byteLength, ms: Math.round(performance.now() - t0) };
      } catch (e) { return { ok: false, error: e.message || String(e), ms: Math.round(performance.now() - t0) }; }
    }, { name: path.basename(item.path), fmt: item.format, tgt, b64 });
  });
}

saveReport();
await browser.close();
srv.close();
console.log(`ALL DONE for phase=${PHASE}! Console errors: ${report.consoleErrors.length}. Report saved at ${REPORT_PATH}`);
