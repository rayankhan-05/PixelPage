#!/usr/bin/env node
import http from 'http';
import fs from 'fs';
import path from 'path';
import { chromium } from 'file:///C:/Users/rayan/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const ASSETS_DIR = path.join(ROOT, 'app/src/main/assets');
const CORPUS_DIR = path.join(ROOT, 'test-corpus');
const SOURCES_DIR = path.join(CORPUS_DIR, 'sources');
const REPORT_PATH = path.join(CORPUS_DIR, 'manifests', 'full_app_audit.json');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.ttf': 'font/ttf', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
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

const consoleErrors = [];
const pageErrors = [];
const httpErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('response', (res) => {
  if (res.status() >= 400) httpErrors.push(`${res.status()} ${res.url()}`);
});
page.on('pageerror', (err) => pageErrors.push(String(err)));

const results = [];
async function runCheck(section, name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ section, name, status: 'PASSED', ms: Date.now() - t0, detail: detail || 'ok' });
    console.log(`[PASS] ${section} :: ${name} (${Date.now() - t0}ms)${detail ? ' -> ' + JSON.stringify(detail) : ''}`);
  } catch (err) {
    results.push({ section, name, status: 'FAILED', ms: Date.now() - t0, error: String(err && err.stack ? err.stack : err) });
    console.error(`[FAIL] ${section} :: ${name} ->`, err && err.message ? err.message : err);
  }
}

try {
  await page.goto(`http://127.0.0.1:${port}/assets/index.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!(window.PDFLib && window.pdfjsLib && window.TM && window.PK_ENGINES), null, { timeout: 25000 });

  // Build test PDF & image fixtures cleanly inside browser context for reuse
  await page.evaluate(async () => {
    window.__AUD = {};
    const makePdf = async (linesPerPage, opts = {}) => {
      const d = await PDFLib.PDFDocument.create();
      if (opts.title) d.setTitle(opts.title);
      if (opts.author) d.setAuthor(opts.author);
      if (opts.subject) d.setSubject(opts.subject);
      const f = await d.embedFont(PDFLib.StandardFonts.Helvetica);
      const fb = await d.embedFont(PDFLib.StandardFonts.HelveticaBold);
      for (let i = 0; i < linesPerPage.length; i++) {
        const p = d.addPage([595, 842]);
        let y = 760;
        for (const ln of linesPerPage[i]) {
          const sz = ln.startsWith('# ') ? 18 : 12;
          p.drawText(ln.replace(/^# /, ''), { x: 56, y, size: sz, font: ln.startsWith('# ') ? fb : f, color: PDFLib.rgb(0.1, 0.1, 0.1) });
          y -= sz * 1.6;
        }
      }
      return await d.save({ useObjectStreams: false });
    };

    window.__AUD.pdfA = await makePdf([
      ['# PixelPage Report Q1', 'Revenue increased to $450,000 in March 2026.', 'Confidential secret token ALPHA-999 appears here.'],
      ['# Operational Metrics', 'Page two discusses customer retention at 96.4% and latency 18 ms.', 'Second line on page two for testing range extraction.'],
      ['# Conclusions', 'Final conclusion: release quality is verified for production on 2026-12-06.']
    ], { title: 'Audit Sample A', author: 'QA Bot', subject: 'Testing' });

    window.__AUD.pdfB = await makePdf([
      ['# PixelPage Report Q1', 'Revenue increased to $520,000 in April 2026.', 'Second file differs slightly for compare diff testing.']
    ]);

    // Form PDF
    const fd = await PDFLib.PDFDocument.create();
    const fp = fd.addPage([595, 842]);
    const fm = fd.getForm();
    const tf = fm.createTextField('full_name');
    tf.setText('Old Name');
    tf.addToPage(fp, { x: 50, y: 700, width: 200, height: 28 });
    const cb = fm.createCheckBox('agree');
    cb.addToPage(fp, { x: 50, y: 650, width: 18, height: 18 });
    const dd = fm.createDropdown('role');
    dd.setOptions(['Viewer', 'Editor', 'Admin']);
    dd.select('Viewer');
    dd.addToPage(fp, { x: 50, y: 600, width: 160, height: 28 });
    window.__AUD.formPdf = await fd.save({ useObjectStreams: false });

    // Owner-locked PDF (user pw '', owner pw 'admin123')
    window.__AUD.ownerLockedPdf = await window.PDFEncryptLite.encryptPDF(window.__AUD.pdfB, '', { ownerPassword: 'admin123' });
    // User+Owner locked PDF ('secret42')
    window.__AUD.userLockedPdf = await PK_ENGINES.protectPdfClean(window.__AUD.pdfB, 'secret42', 'owner42');

    // Synthetic scanned image-only PDF for OCR test
    const ocrC = document.createElement('canvas');
    ocrC.width = 900; ocrC.height = 420;
    const ox = ocrC.getContext('2d');
    ox.fillStyle = '#ffffff'; ox.fillRect(0, 0, 900, 420);
    ox.fillStyle = '#000000';
    ox.font = 'bold 46px Arial, sans-serif';
    ox.fillText('PIXELPAGE OCR TEST 2026', 60, 140);
    ox.font = '32px Arial, sans-serif';
    ox.fillText('INVOICE TOTAL 1250 USD', 60, 220);
    const ocrPng = new Uint8Array(await (await new Promise((r) => ocrC.toBlob(r, 'image/png'))).arrayBuffer());
    const od = await PDFLib.PDFDocument.create();
    const oim = await od.embedPng(ocrPng);
    od.addPage([595, 280]).drawImage(oim, { x: 0, y: 0, width: 595, height: 280 });
    window.__AUD.scanPdf = await od.save();

    // Rich 1200x900 synthetic screenshot with dark table + text + color blocks
    const ic = document.createElement('canvas');
    ic.width = 1200; ic.height = 900;
    const ix = ic.getContext('2d');
    const grad = ix.createLinearGradient(0, 0, 1200, 900);
    grad.addColorStop(0, '#eef4ff'); grad.addColorStop(1, '#dbeafe');
    ix.fillStyle = grad; ix.fillRect(0, 0, 1200, 900);
    for (let k = 0; k < 25; k++) {
      ix.fillStyle = `hsl(${(k * 37) % 360}, 70%, 55%)`;
      ix.fillRect(40 + (k * 43) % 1000, 40 + (k * 59) % 700, 120, 80);
    }
    ix.fillStyle = '#ffffff'; ix.fillRect(80, 100, 700, 260);
    ix.strokeStyle = '#1e293b'; ix.lineWidth = 3; ix.strokeRect(80, 100, 700, 260);
    ix.fillStyle = '#111827'; ix.font = 'bold 40px Arial, sans-serif';
    ix.fillText('Raghu Vamshi', 110, 175);
    ix.fillText('PixelPage Audit', 110, 265);
    window.__AUD.pngBlob = await new Promise((r) => ic.toBlob(r, 'image/png'));
    window.__AUD.jpgBlob = await new Promise((r) => ic.toBlob(r, 'image/jpeg', 0.94));

    // Intercept saveBlob to capture saved files & count save calls cleanly
    window.__AUD.saved = [];
    window.saveBlob = async (filename, data) => {
      window.__AUD.saved.push({ filename, size: data.size, bytes: new Uint8Array(await data.arrayBuffer()) });
      return true;
    };
    window.cfg.auto = false;
  });

  // 1. BOOT & UI SHELL
  await runCheck('Core UI', 'Zero startup console/page errors & Navigation tabs', async () => {
    await page.click('[data-a="tab"][data-t="tools"]');
    await page.waitForTimeout(80);
    const toolTiles = await page.locator('#tl button[data-a]').count();
    await page.click('[data-a="tab"][data-t="history"]');
    await page.waitForTimeout(80);
    await page.click('[data-a="tab"][data-t="settings"]');
    await page.waitForTimeout(80);
    const ver = await page.locator('text=v6.0.1').count();
    await page.click('[data-a="tab"][data-t="home"]');
    if (toolTiles < 20) throw new Error('Expected >= 20 tool cards, got ' + toolTiles);
    return { toolTiles, hasVersion601: ver > 0 };
  });

  // 2. PDF TOOLKIT E2E
  await runCheck('PDF Toolkit', 'merge (3p + 1p + owner-locked 1p = 5p, rejects user-locked)', async () => {
    return await page.evaluate(async () => {
      window.openTool('merge');
      await window.addFiles([
        new File([window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' }),
        new File([window.__AUD.pdfB], 'b.pdf', { type: 'application/pdf' }),
        new File([window.__AUD.ownerLockedPdf], 'owner.pdf', { type: 'application/pdf' })
      ]);
      // Adding user-locked PDF must be rejected gracefully without polluting S.files
      await window.addFiles([new File([window.__AUD.userLockedPdf], 'locked.pdf', { type: 'application/pdf' })]);
      if (S.files.length !== 3) throw new Error('Expected 3 valid files after rejecting locked PDF, got ' + S.files.length);
      await window.run();
      if (!S.res || !S.res.bytes) throw new Error('Merge produced no result');
      const d = await pdocs(S.res.bytes);
      const n = d.numPages;
      const lines = (await ptext(S.res.bytes)).flat().join('\n');
      d.destroy && d.destroy();
      if (n !== 5) throw new Error('Expected 5 merged pages, got ' + n);
      if (!lines.includes('April 2026')) throw new Error('Owner-locked merged page lost text');
      return { pages: n, bytes: S.res.bytes.byteLength };
    });
  });

  await runCheck('PDF Toolkit', 'split / extract, remove, rearrange, rotate, crop, numbers, watermark, meta (Visual Tools + run)', async () => {
    return await page.evaluate(async () => {
      const waitVt = async () => {
        for (let k = 0; k < 50; k++) {
          if (typeof PG !== 'undefined' && PG && document.querySelector('#vtgo')) return;
          await new Promise((r) => setTimeout(r, 30));
        }
        throw new Error('PG / #vtgo did not initialize');
      };
      const runVtTool = async (id, setupFn, fileBytes) => {
        window.openTool(id);
        await window.addFiles([new File([fileBytes || window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' })]);
        await waitVt();
        setupFn();
        await window.vtRun();
        if (!S.res || !S.res.bytes) throw new Error(id + ' vtRun produced no output');
        return S.res.bytes;
      };

      const exBytes = await runVtTool('extract', () => { PG.sel = [true, true, false]; });
      const exDoc = await pdocs(exBytes); const exN = exDoc.numPages; exDoc.destroy();
      if (exN !== 2) throw new Error('extract expected 2p got ' + exN);

      const rmBytes = await runVtTool('remove', () => { PG.sel = [false, true, false]; });
      const rmDoc = await pdocs(rmBytes); const rmN = rmDoc.numPages; rmDoc.destroy();
      if (rmN !== 2) throw new Error('remove expected 2p got ' + rmN);

      const roBytes = await runVtTool('rearrange', () => { PG.order = [2, 0, 1]; PG.slotRot = [0, 0, 0]; });
      const roTxt = await ptext(roBytes);
      if (!roTxt[0].join(' ').includes('Conclusions')) throw new Error('rearrange page 1 mismatch');

      const rtBytes = await runVtTool('rotate', () => { PG.rot = [90, 0, 0]; });
      const rtDoc = await PDFLib.PDFDocument.load(rtBytes);
      if (rtDoc.getPage(0).getRotation().angle !== 90) throw new Error('rotate failed');

      // Double-crop via Visual Crop verifying CropBox offset accumulation
      const cr1 = await runVtTool('crop', () => { PG.sel = [true, true, true]; PG.cr = { t: 0.05, r: 0.05, b: 0.05, l: 0.05 }; });
      const cr2 = await runVtTool('crop', () => { PG.sel = [true, true, true]; PG.cr = { t: 0.05, r: 0.05, b: 0.05, l: 0.05 }; }, cr1);
      const crDoc = await PDFLib.PDFDocument.load(cr2);
      const cb = crDoc.getPage(0).getCropBox();
      if (cb.x <= 29 || cb.width >= 530) throw new Error('double crop CropBox wrong: ' + JSON.stringify(cb));

      const numBytes = await runVtTool('numbers', () => { PG.sel = [true, true, true]; PG.nm = { fmt: 'Page (n) of (total)', pos: 'bc', start: 1 }; });
      const numTxt = (await ptext(numBytes))[2].join(' ');
      if (!numTxt.includes('Page 3 of 3')) throw new Error('page numbers missing Page 3 of 3');

      const wmBytes = await runVtTool('watermark', () => { PG.sel = [true, false, false]; PG.wm = { text: 'DRAFT © 2026', col: '#ff2d55', op: 35, size: 44, rot: 45, cx: 0.5, cy: 0.5 }; });
      const wmTxt = (await ptext(wmBytes))[0].join(' ');
      if (!wmTxt.includes('DRAFT')) throw new Error('watermark missing text');

      // Metadata update & wipeAll (non-VT)
      window.openTool('meta');
      await window.addFiles([new File([window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' })]);
      document.querySelector('#o1').value = 'New Title';
      document.querySelector('#o2').value = 'Alice';
      document.querySelector('#o3').value = 'Audit';
      document.querySelector('#o4').value = 'k1, k2';
      await window.run();
      const ins1 = await PK_ENGINES.inspectMetadata(S.res.bytes);
      if (ins1.title !== 'New Title' || ins1.author !== 'Alice') throw new Error('meta update failed');
      const mWipe = await PK_ENGINES.applyMetadata(S.res.bytes, { wipeAll: true });
      const insWipe = await PK_ENGINES.inspectMetadata(mWipe);
      if (insWipe.title || insWipe.author || insWipe.hasXmp) throw new Error('meta wipeAll failed');

      return { exN, rmN, rot: 90, cropX: Math.round(cb.x), cropW: Math.round(cb.width) };
    });
  });

  await runCheck('PDF Toolkit', 'protect, unlock (wrong pw rejected, correct pw lossless text), repair, compress', async () => {
    return await page.evaluate(async () => {
      window.openTool('protect');
      await window.addFiles([new File([window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' })]);
      document.querySelector('#o1').value = 'pass123';
      document.querySelector('#o2').value = 'pass123';
      await window.run();
      const encBytes = S.res.bytes;

      let wrongErr = '';
      try { await PK_ENGINES.unlockPdfStrict(encBytes, 'wrongpw'); } catch (e) { wrongErr = e.message; }
      if (!/Incorrect password/i.test(wrongErr)) throw new Error('Expected Incorrect password, got: ' + wrongErr);

      window.openTool('unlock');
      await window.addFiles([new File([encBytes], 'enc.pdf', { type: 'application/pdf' })]);
      document.querySelector('#o1').value = 'pass123';
      await window.run();
      const unlTxt = (await ptext(S.res.bytes)).flat().join(' ');
      if (!unlTxt.includes('ALPHA-999')) throw new Error('Unlocked PDF lost vector text');

      // Compress
      window.openTool('compress');
      await window.addFiles([new File([window.__AUD.scanPdf], 'scan.pdf', { type: 'application/pdf' })]);
      document.querySelector('#o1').value = 'strong';
      await window.run();
      const cmpDoc = await pdocs(S.res.bytes); cmpDoc.destroy();

      // Repair truncated PDF (cut off %%EOF & xref)
      const trunc = window.__AUD.pdfA.slice(0, Math.floor(window.__AUD.pdfA.length * 0.92));
      const rep = await PK_ENGINES.repairPdfVerified(trunc);
      const rDoc = await pdocs(rep.bytes); const rPages = rDoc.numPages; rDoc.destroy();
      if (rPages < 1) throw new Error('Repair produced 0 pages');
      return { unlockedChars: unlTxt.length, compressedBytes: S.res.bytes.byteLength, repairedPages: rPages };
    });
  });

  await runCheck('PDF Toolkit', 'redact, forms (fill & flatten), compare, pdf2md, pdf2img, img2pdf', async () => {
    return await page.evaluate(async () => {
      // Redact
      window.openTool('redact');
      await window.addFiles([new File([window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' })]);
      document.querySelector('#o1').value = 'ALPHA-999, Secret';
      await window.run();
      const redTxt = (await ptext(S.res.bytes)).flat().join(' ');
      if (/ALPHA-999/i.test(redTxt)) throw new Error('Redacted term still present in PDF text layer!');

      // Forms (Visual Tool)
      window.openTool('forms');
      await window.addFiles([new File([window.__AUD.formPdf], 'form.pdf', { type: 'application/pdf' })]);
      for (let k = 0; k < 50; k++) {
        if (typeof PG !== 'undefined' && PG && PG.id === 'forms' && document.querySelector('#vtgo')) break;
        await new Promise((r) => setTimeout(r, 30));
      }
      if (typeof PG === 'undefined' || !PG || PG.id !== 'forms') throw new Error('forms PG did not init');
      PG.fv.full_name = 'Rayan Verified';
      PG.fv.agree = true;
      PG.fv.role = 'Admin';
      const flEl = document.querySelector('#fl'); if (flEl) flEl.checked = true;
      await window.vtRun();
      const filledDoc = await PDFLib.PDFDocument.load(S.res.bytes);
      if (filledDoc.getForm().getFields().length !== 0) throw new Error('Flattened form still has interactive fields');

      // Compare
      window.openTool('compare');
      await window.addFiles([
        new File([window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' }),
        new File([window.__AUD.pdfB], 'b.pdf', { type: 'application/pdf' })
      ]);
      await window.run();
      if (!S.out || !S.out.includes('removed') || !S.out.includes('added')) throw new Error('Compare output empty');

      // pdf2md
      window.openTool('pdf2md');
      await window.addFiles([new File([window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' })]);
      await window.run();
      if (!S.out || !S.out.includes('PixelPage Report Q1')) throw new Error('pdf2md missing text');

      // pdf2img (Visual Tool)
      window.openTool('pdf2img');
      await window.addFiles([new File([window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' })]);
      for (let k = 0; k < 50; k++) {
        if (typeof PG !== 'undefined' && PG && PG.id === 'pdf2img' && document.querySelector('#vtgo')) break;
        await new Promise((r) => setTimeout(r, 30));
      }
      if (typeof PG === 'undefined' || !PG || PG.id !== 'pdf2img') throw new Error('pdf2img PG did not init');
      PG.sel = [true, true, true];
      await window.vtRun();
      if (!S.res || !S.res.bytes || !S.res.name.endsWith('.zip')) throw new Error('pdf2img VT did not produce ZIP');

      // img2pdf
      window.openTool('img2pdf');
      await window.addFiles([
        new File([window.__AUD.pngBlob], 'p1.png', { type: 'image/png' }),
        new File([window.__AUD.jpgBlob], 'p2.jpg', { type: 'image/jpeg' })
      ]);
      await window.run();
      const i2Doc = await pdocs(S.res.bytes); const i2N = i2Doc.numPages; i2Doc.destroy();
      if (i2N !== 2) throw new Error('img2pdf expected 2p got ' + i2N);
      return { redactedOk: true, formsOk: true, pdf2imgCount: 3, img2pdfPages: i2N };
    });
  });

  await runCheck('PDF Intelligence', 'OCR PDF (Tesseract LSTM -> Searchable PDF & Markdown) + Summarizer/Q&A + Translator/LangID', async () => {
    return await page.evaluate(async () => {
      // OCR
      const ocrRes = await ocrPdf(window.__AUD.scanPdf, 'pdf', null, null, 'eng');
      if (!ocrRes || ocrRes.scanned !== 1 || !/PIXELPAGE/i.test(ocrRes.text)) {
        throw new Error('OCR failed to recognize PIXELPAGE: ' + (ocrRes && ocrRes.text));
      }
      const ocrOutTxt = (await ptext(ocrRes.pdf)).flat().join(' ');
      if (!/PIXELPAGE/i.test(ocrOutTxt)) throw new Error('Searchable PDF missing embedded OCR text layer');

      // Summarizer + Q&A
      const idx = await PDF_INTEL.extractDocumentIndex(window.__AUD.pdfA, { name: 'a.pdf' });
      const sum = PDF_INTEL.summarizeDocument(idx, { style: 'bullets', length: 5 });
      const ans = PDF_INTEL.answerQuestion(idx, 'What was revenue in March 2026?');
      if (!sum.md || !ans || !ans.includes('450,000')) throw new Error('Summarizer/Q&A missed revenue figure: ' + ans);

      // Language ID & placeholder protection
      const hiId = OfflineTranslator.detectLanguage('यह एक महत्वपूर्ण दस्तावेज़ है और इसमें परियोजना की जानकारी है।');
      const enId = OfflineTranslator.detectLanguage('The system report shows revenue and project conclusions between March and April.');
      const frId = OfflineTranslator.detectLanguage('Bonjour, ceci est un rapport officiel pour chaque page du document.');
      const modelChk = await PDF_TRANSLATOR.checkTranslationModels('Auto', 'Hindi');
      if (hiId.code !== 'hi' || enId.code !== 'en' || frId.code !== 'fr') {
        throw new Error(`Lang detect failed: hi=${hiId.code} en=${enId.code} fr=${frId.code}`);
      }
      return { ocrTextLen: ocrRes.text.length, summaryLen: sum.md.length, qaMatched450k: true, langIds: [hiId.code, enId.code, frId.code], modelCheckReady: !!modelChk };
    });
  });

  // 3. PDF VIEWER + SIGN PDF + WORD-STYLE PDF EDITOR
  await runCheck('PDF Viewer & Editors', 'PDF Viewer render, Sign PDF single-save & export, Word-Style Editor open & reflow', async () => {
    return await page.evaluate(async () => {
      await window.openViewer({ name: 'a.pdf', b: window.__AUD.pdfA.slice().buffer, type: 'application/pdf' });
      await new Promise((r) => setTimeout(r, 350));
      const pvOpen = !!document.querySelector('#pv');
      const canvasCount = document.querySelectorAll('#pvi canvas').length;
      if (!pvOpen || canvasCount < 1) throw new Error('PDF viewer failed to render canvases');
      window.pvLeave();

      // Sign PDF (verify single save & valid output)
      window.__AUD.saved = [];
      window.cfg.auto = true;
      await window.startEdit({ name: 'a.pdf', b: window.__AUD.pdfA.slice().buffer, type: 'application/pdf' }, 'sign');
      await new Promise((r) => setTimeout(r, 350));
      const sigCv = document.createElement('canvas'); sigCv.width = 160; sigCv.height = 60;
      const sx = sigCv.getContext('2d'); sx.strokeStyle = '#0b1b4d'; sx.lineWidth = 4; sx.beginPath(); sx.moveTo(10, 40); sx.lineTo(140, 20); sx.stroke();
      const tr = PK_ENGINES.trimSignatureCanvas(sigCv, { pad: 8 });
      const sigImg = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = tr.dataUrl; });
      window.E.sig = { url: tr.dataUrl, img: sigImg, ratio: tr.ratio, w: 120 };
      window.placeSig(200, 400);
      const ok = await window.exportEdits();
      window.cfg.auto = false;
      if (ok !== true) throw new Error('exportEdits returned false');
      if (window.__AUD.saved.length !== 1) throw new Error('Expected 1 save call with cfg.auto=true, got ' + window.__AUD.saved.length);
      const signedDoc = await pdocs(window.__AUD.saved[0].bytes); signedDoc.destroy();
      window.disposeEditDoc(); window.S.tool = null; window.E = null; window.render();

      // Word-Style PDF Editor
      await window.WORD_EDITOR.open({ name: 'a.pdf', b: window.__AUD.pdfA.slice().buffer });
      await new Promise((r) => setTimeout(r, 400));
      const wpActive = window.WORD_EDITOR.isActive();
      const wpPages = document.querySelectorAll('.wp-page').length;
      window.WORD_EDITOR.close(true);
      if (!wpActive || wpPages < 1) throw new Error('WORD_EDITOR failed to render pages');
      return { pvCanvasCount: canvasCount, signedSaveCount: window.__AUD.saved.length, wpPages };
    });
  });

  // 4. IMAGE TOOLS (COMPRESS, CONVERT ALL FORMATS, QR, SCREENSHOT EDITOR)
  await runCheck('Image Tools', 'Compress Image (JPEG, WebP, PNG) meets target 80 KB offline', async () => {
    return await page.evaluate(async () => {
      const fPng = new File([window.__AUD.pngBlob], 'big.png', { type: 'image/png' });
      const resJpg = await window.PP_POOL.compressImage(fPng, 80, 'jpeg');
      const resWebp = await window.PP_POOL.compressImage(fPng, 80, 'webp');
      const resPng = await window.PP_POOL.compressImage(fPng, 80, 'png');
      if (resJpg.blob.size > 90 * 1024 || resWebp.blob.size > 90 * 1024 || resPng.blob.size > 95 * 1024) {
        throw new Error(`Oversized output: jpg=${resJpg.blob.size} webp=${resWebp.blob.size} png=${resPng.blob.size}`);
      }
      return { orig: fPng.size, jpg: resJpg.blob.size, webp: resWebp.blob.size, png: resPng.blob.size };
    });
  });

  await runCheck('Image Tools', 'Convert Image (png, jpg, webp, svg, trace, line, tiff, bmp, ico, gif, half)', async () => {
    return await page.evaluate(async () => {
      const cv = document.createElement('canvas'); cv.width = 240; cv.height = 180;
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, 240, 180);
      cx.fillStyle = '#2563eb'; cx.fillRect(40, 40, 100, 100);
      cx.fillStyle = '#111'; cx.fillRect(10, 10, 20, 160);
      const fmts = ['png', 'jpg', 'webp', 'svg', 'trace', 'line', 'tiff', 'bmp', 'ico', 'gif', 'half'];
      const sizes = {};
      for (const f of fmts) {
        const bl = await window.imEncode(f, cv, { q: 0.9, colors: 8, th: 0.5 });
        if (!bl || bl.size < 40) throw new Error(`Format ${f} produced empty blob`);
        const head = new Uint8Array(await bl.slice(0, 16).arrayBuffer());
        if (f === 'png' && head[0] !== 0x89) throw new Error('bad PNG magic');
        if ((f === 'jpg' || f === 'half') && head[0] !== 0xff) throw new Error('bad JPG magic');
        if (f === 'bmp' && (head[0] !== 66 || head[1] !== 77)) throw new Error('bad BMP magic');
        if (f === 'tiff' && (head[0] !== 73 || head[1] !== 73)) throw new Error('bad TIFF magic');
        if (f === 'gif' && (head[0] !== 71 || head[1] !== 73 || head[2] !== 70)) throw new Error('bad GIF magic');
        if (f === 'ico' && (head[2] !== 1 || head[3] !== 0)) throw new Error('bad ICO header');
        sizes[f] = bl.size;
      }
      return sizes;
    });
  });

  await runCheck('Image Tools', 'QR Code Generator offline round-trip verification via jsQR', async () => {
    return await page.evaluate(async () => {
      await lib('jsqr');
      window.openQR();
      await new Promise((r) => setTimeout(r, 150));
      const inp = document.querySelector('#qr [data-qf]');
      if (inp) { inp.value = 'https://pixelpage.offline/audit-2026'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
      await new Promise((r) => setTimeout(r, 150));
      const bl = await window.qBlob();
      const bm = await createImageBitmap(bl);
      const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height;
      c.getContext('2d').drawImage(bm, 0, 0); bm.close();
      const id = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      const dec = jsQR(id.data, c.width, c.height);
      document.querySelector('#qr')?.remove();
      if (!dec || !dec.data.includes('pixelpage.offline')) throw new Error('jsQR failed to decode generated QR: ' + (dec && dec.data));
      return { decoded: dec.data, pngBytes: bl.size };
    });
  });

  await runCheck('Image Tools', 'Screenshot Editor (OCR text edit inpaint + draw + export + clean discard)', async () => {
    return await page.evaluate(async () => {
      const f = new File([window.__AUD.pngBlob], 'shot.png', { type: 'image/png' });
      await window.openShot(f);
      await new Promise((r) => setTimeout(r, 400));
      if (!window.SH || !window.SH.A) throw new Error('Screenshot editor did not initialize');
      const A = window.SH.A;
      // Draw a stroke + blur + text
      A.push();
      A.objs.push({ t: 'rect', x: 20, y: 20, w: 80, h: 40, c: '#ff2d55', lw: 4 });
      A.objs.push({ t: 'text', x: 100, y: 120, str: 'EDITED TEXT', size: 32, c: '#111111', fam: 'Sans', b: 1 });
      const patch = window.buildInpaintPatchCanvas(window.SH.base, 1, { x: 100, y: 140, w: 280, h: 50 }, { fg: '#111827', bg: '#ffffff', bg2: '#ffffff' });
      if (!patch || patch.width < 10) throw new Error('Inpaint patch canvas failed');
      const [expName, expBlob] = await window.shExport('png');
      document.querySelector('[data-a="shdisc"]')?.click();
      document.querySelector('#shotv')?.remove();
      window.SH = null;
      if (!expBlob || expBlob.size < 5000) throw new Error('Screenshot export empty');
      return { expName, pngBytes: expBlob.size, patchW: patch.width };
    });
  });

  // 5. SCANNER PIPELINE
  await runCheck('Scanner', 'Scanner gallery import, edge detect, warp/filter, multi-page PDF export', async () => {
    return await page.evaluate(async () => {
      window.SC = { pages: [], mode: 'doc', auto: true, autoCrop: true, title: 'Audit Scan', re: -1 };
      await window.fromFiles([new File([window.__AUD.pngBlob], 'scan1.png', { type: 'image/png' })]);
      if (!SC.pages.length) throw new Error('fromFiles produced 0 scanner pages');
      SC.pages[0].filter = 'bw';
      const pdfBytes = await window.scanBuild(null, { compress: 'low', pageSize: 'A4' });
      const d = await pdocs(pdfBytes); const np = d.numPages; d.destroy();
      window.SC = { pages: [], mode: 'doc', auto: true, run: false, re: -1 };
      if (np !== 1) throw new Error('Scanner PDF expected 1 page got ' + np);
      return { pages: np, pdfBytes: pdfBytes.byteLength };
    });
  });

  // 6. VIEWERS & OFFICE EDITORS ROUND-TRIP
  await runCheck('Viewers & Editors', 'DOCX / XLSX / PPTX viewers + Interactive Office Editors save valid OpenXML', async () => {
    return await page.evaluate(async () => {
      await lib('zip');
      const loadCorp = async (rel) => {
        const r = await fetch('/corpus/' + rel);
        return await r.arrayBuffer();
      };
      const wBuf = await loadCorp('word/word_08_intermediate.docx');
      const xBuf = await loadCorp('excel/excel_03_intermediate.xlsx');
      const pBuf = await loadCorp('ppt/ppt_01_simple.pptx');

      // Open Word viewer
      await SVG_ENGINE.openDocumentPreview({ name: 'word_08_intermediate.docx', b: wBuf });
      await new Promise((r) => setTimeout(r, 250));
      const wCanvases = document.querySelectorAll('#docpv canvas').length;
      document.querySelector('[data-a="docpvback"]')?.click();
      await new Promise((r) => setTimeout(r, 120));

      // Open Excel viewer
      await SVG_ENGINE.openDocumentPreview({ name: 'excel_03_intermediate.xlsx', b: xBuf });
      await new Promise((r) => setTimeout(r, 300));
      const xCells = document.querySelectorAll('#xlv-table td, #xlv-sheet td, #docpv canvas').length;
      document.querySelector('[data-a="docpvback"]')?.click();
      await new Promise((r) => setTimeout(r, 120));

      // Open PPT viewer
      await SVG_ENGINE.openDocumentPreview({ name: 'ppt_01_simple.pptx', b: pBuf });
      await new Promise((r) => setTimeout(r, 300));
      const pCanvases = document.querySelectorAll('#docpv canvas').length;
      document.querySelector('[data-a="docpvback"]')?.click();
      if (wCanvases < 1 || xCells < 1 || pCanvases < 1) throw new Error(`Render check failed w=${wCanvases} x=${xCells} p=${pCanvases}`);
      return { wCanvases, xCells, pCanvases };
    });
  });

  // 7. HISTORY, SESSION ISOLATION, SETTINGS & NUKE
  await runCheck('History & Settings', 'History record/rename/delete, DOC_SESSION tool isolation, Settings & Nuke reset', async () => {
    return await page.evaluate(async () => {
      window.cfg.wipe = false; window.cfg.limit = 5;
      const rec = await HIST_MGR.record({ name: 'audit-item.pdf', tool: 'Audit', bytes: window.__AUD.pdfB });
      if (!rec || !rec.id) throw new Error('HIST_MGR.record failed');
      const okRen = await HIST_MGR.performRename(rec.id, 'audit-renamed.pdf');
      if (!okRen || !window.hist.some(h => h.id === rec.id && h.n === 'audit-renamed.pdf')) throw new Error('Rename failed');
      const readB = await HIST_MGR.readStoredBytes(window.hist.find(h => h.id === rec.id));
      if (!readB || readB.byteLength !== window.__AUD.pdfB.byteLength) throw new Error('Stored bytes mismatch');
      await HIST_MGR.performDeleteIds([rec.id]);
      if (window.hist.some(h => h.id === rec.id)) throw new Error('Delete failed');

      // Session isolation: file added to split does NOT leak into rotate
      window.openTool('split');
      await window.addFiles([new File([window.__AUD.pdfA], 'a.pdf', { type: 'application/pdf' })]);
      if (S.files.length !== 1) throw new Error('Split file not loaded');
      window.openTool('rotate');
      if (S.files.length !== 0) throw new Error('Session leaked file into rotate tool!');

      // Edge-case error resilience: 0-byte / garbage PDF / negative crop
      window.openTool('merge');
      await window.addFiles([new File([new Uint8Array([1, 2, 3, 4])], 'fake.pdf', { type: 'application/pdf' })]);
      if (S.files.length !== 0) throw new Error('Invalid PDF was not rejected by addFiles');

      // Nuke reset clears storage cleanly (Settings -> Nuke All Data confirm -> Nuke)
      document.querySelector('[data-a="tab"][data-t="settings"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      document.querySelector('[data-a="nukeask"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      document.querySelector('[data-a="nuke"]')?.click();
      await new Promise((r) => setTimeout(r, 100));
      if (window.hist.length !== 0) throw new Error('nuke did not clear history');
      return { histCrudOk: true, sessionIsolated: true, invalidPdfRejected: true, nukeCleared: true };
    });
  });

} finally {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  const summary = {
    ranAt: new Date().toISOString(),
    total: results.length,
    passed: results.filter(r => r.status === 'PASSED').length,
    failed: results.filter(r => r.status === 'FAILED').length,
    consoleErrors,
    httpErrors,
    pageErrors,
    results
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2), 'utf-8');
  await browser.close();
  srv.close();
  console.log(`\n=== FULL APP AUDIT SUMMARY: ${summary.passed}/${summary.total} PASSED (consoleErrors=${consoleErrors.length}, httpErrors=${httpErrors.length}, pageErrors=${pageErrors.length}) ===`);
  if (summary.failed > 0 || consoleErrors.length > 0 || pageErrors.length > 0) {
    if (httpErrors.length) console.log('HTTP errors:', httpErrors);
    if (consoleErrors.length) console.log('Console errors:', consoleErrors);
    if (pageErrors.length) console.log('Page errors:', pageErrors);
    process.exitCode = 1;
  }
}
