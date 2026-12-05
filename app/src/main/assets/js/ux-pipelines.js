/* PixelPage Worker-Offloaded Conversion Pipelines, Memory Guards, Progress & Cancel (`window.UX_PIPELINES`). */
(function () {
  'use strict';
  if (window.UX_PIPELINES) return;

  const MAX_IMG_SIDE = 8000;
  const yieldFrame = () => new Promise((r) => setTimeout(r, 0));
  const friendlyErr = (e) => (window.UX_CORE && window.UX_CORE.friendlyError ? window.UX_CORE.friendlyError(e) : (e && e.message) || 'Something went wrong');

  function revokeListUrls(arr) {
    if (!Array.isArray(arr)) return;
    for (const u of arr) {
      if (typeof u === 'string' && u.startsWith('blob:')) {
        try { URL.revokeObjectURL(u); } catch {}
      }
    }
  }

  function installWorkerPipelines() {
    /* ---- 1. Offload imEncode (PNG, JPG, WEBP, AVIF, SVG, Trace, Line Art, TIFF, BMP, ICO, GIF, Half Size) to PP_POOL ---- */
    if (typeof window.imEncode === 'function' && window.PP_POOL && !window.imEncode._uxWorker) {
      const origImEncode = window.imEncode;
      window.imEncode = async function (fmt, cv, o) {
        try {
          if (typeof OffscreenCanvas !== 'undefined') {
            return await window.PP_POOL.convertImage(cv, fmt, { ...(o || {}), maxSide: MAX_IMG_SIDE });
          }
        } catch (err) {
          if (/does not support|Unknown format/i.test(err && err.message || '')) throw err;
        }
        return await origImEncode.apply(this, arguments);
      };
      window.imEncode._uxWorker = true;
    }

    /* ---- 2. Cap huge images cleanly (max 8000px side + warn user) inside imLoad ---- */
    if (typeof window.imLoad === 'function' && !window.imLoad._uxCapped) {
      const origImLoad = window.imLoad;
      window.imLoad = async function (file) {
        const bm = await createImageBitmap(file);
        let w = bm.width, h = bm.height;
        if (Math.max(w, h) > MAX_IMG_SIDE) {
          const sc = MAX_IMG_SIDE / Math.max(w, h);
          w = Math.max(1, Math.round(w * sc));
          h = Math.max(1, Math.round(h * sc));
          if (window.toast) window.toast(`Large image scaled to ${w}×${h} px for memory safety`);
        }
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const cx = c.getContext('2d');
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(bm, 0, 0, w, h);
        try { bm.close && bm.close(); } catch {}
        return c;
      };
      window.imLoad._uxCapped = true;
    }

    /* ---- 3. Offload pagesToPdf (Word/PPT/Excel -> PDF) vector assembly + save to PP_POOL worker ---- */
    if (typeof window.pagesToPdf === 'function' && window.PP_POOL && !window.pagesToPdf._uxWorker) {
      const origPagesToPdf = window.pagesToPdf;
      window.pagesToPdf = async function (pages, o) {
        o = o || {};
        if (!pages || !pages.length) return await origPagesToPdf.apply(this, arguments);
        const K = o.K || 2.2;
        const winAnsiSafeRe = /^[\x09\x0a\x0d\x20-\x7e\xa0-\xff\u2013\u2014\u2018-\u201d\u2022\u2026\u25aa\u25e6\u2192\u2713\u2212]*$/;
        const hasComplex = (s) => !winAnsiSafeRe.test(String(s || ''));
        const quickBytesKey = (u8) => {
          const n = u8.byteLength;
          let h = (2166136261 ^ n) >>> 0;
          const step = Math.max(1, Math.floor(n / 64));
          for (let i = 0; i < n; i += step) h = Math.imul(h ^ u8[i], 16777619) >>> 0;
          return n + '_' + h.toString(36);
        };
        try {
          const images = [];
          const transfers = [];
          const imgIndexMap = new Map();
          const serPages = [];
          let tSlice = performance.now();

          const packImgSource = async (q) => {
            const refKey = !q.crop ? (q.src || q.bm) : null;
            if (refKey && imgIndexMap.has(refKey)) return imgIndexMap.get(refKey);
            let bytes = null, kind = 'png', hashKey = '';
            const rawSrc = !q.crop && q.src && q.src.bytes ? q.src.bytes : (!q.crop ? q.src : null);
            if (rawSrc && (rawSrc instanceof Uint8Array || rawSrc instanceof ArrayBuffer)) {
              const u8View = rawSrc instanceof Uint8Array ? rawSrc : new Uint8Array(rawSrc);
              hashKey = 'b_' + quickBytesKey(u8View);
              if (imgIndexMap.has(hashKey)) {
                const hitIdx = imgIndexMap.get(hashKey);
                if (refKey) imgIndexMap.set(refKey, hitIdx);
                return hitIdx;
              }
              const u8 = u8View.slice(0);
              const isJpg = u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xd8;
              const isPng = u8.length >= 2 && u8[0] === 0x89 && u8[1] === 0x50;
              if (isJpg || isPng) {
                bytes = u8.buffer;
                kind = isJpg ? 'jpg' : 'png';
              }
            }
            if (!bytes && q.bm) {
              const w0 = Math.max(1, Math.round(q.bm.naturalWidth || q.bm.videoWidth || q.bm.width || 1));
              const h0 = Math.max(1, Math.round(q.bm.naturalHeight || q.bm.videoHeight || q.bm.height || 1));
              const cr = q.crop || { l: 0, t: 0, r: 0, b: 0 };
              const sw = Math.max(1, Math.round(w0 * (1 - cr.l - cr.r)));
              const sh = Math.max(1, Math.round(h0 * (1 - cr.t - cr.b)));
              const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(sw, sh) : document.createElement('canvas');
              c.width = sw; c.height = sh;
              c.getContext('2d').drawImage(q.bm, w0 * cr.l, h0 * cr.t, sw, sh, 0, 0, sw, sh);
              const bl = c.convertToBlob ? await c.convertToBlob({ type: q.crop ? 'image/png' : 'image/jpeg', quality: 0.92 }) : await new Promise((r) => c.toBlob(r, q.crop ? 'image/png' : 'image/jpeg', 0.92));
              c.width = c.height = 0;
              bytes = await bl.arrayBuffer();
              kind = q.crop ? 'png' : 'jpg';
            }
            if (!bytes) return null;
            const idx = images.length;
            images.push({ bytes, kind });
            transfers.push(bytes);
            if (refKey) imgIndexMap.set(refKey, idx);
            if (hashKey) imgIndexMap.set(hashKey, idx);
            return idx;
          };

          const hasBadVecScript = (s) => /[\u0590-\u08FF\u1100-\u11FF\u3000-\u9FFF\uAC00-\uD7AF]/.test(String(s || ''));
          if (window.INDIC_SHAPER && pages.some((pg) => (pg.ops || []).some((q) => q.t === 'tx' && /[\u0900-\u0D7F]/.test(q.s || '')))) {
            return await origPagesToPdf.apply(this, arguments);
          }
          for (let pi = 0; pi < pages.length; pi++) {
            const pg = pages[pi];
            const list = [...(pg.backs || []), ...(pg.ops || [])];
            const canVec = list.every((q) => {
              if (q.t === 'r') return typeof q.f === 'string';
              if (q.t === 'l' || q.t === 'cl' || q.t === 'rs' || q.t === 'sv') return true;
              if (q.t === 'tx') return !q.rtl && !hasBadVecScript(q.s);
              if (q.t === 'im') return true;
              if (q.t === 'shape') return true;
              return false;
            });

            if (canVec) {
              const serOps = [];
              for (const q of list) {
                if (q.t === 'im') {
                  const idx = await packImgSource(q);
                  if (idx != null) serOps.push({ t: 'im', x: q.x, y: q.y, w: q.w, h: q.h, fh: !!q.fh, fv: !!q.fv, imgIdx: idx });
                } else if (q.t === 'shape' && q.fill && (q.fill.t === 'g' || q.fill.t === 'i') && q.w >= 1 && q.h >= 1) {
                  const sc = { ...q, x: 0, y: 0, line: null };
                  const c = await window.pageCanvas({ w: q.w, h: q.h }, Math.min(K, 2), null, [sc]);
                  const bl = await new Promise((r) => c.toBlob(r, 'image/png'));
                  c.width = c.height = 0;
                  const ab = await bl.arrayBuffer();
                  const rIdx = images.length;
                  images.push({ bytes: ab, kind: 'png' });
                  transfers.push(ab);
                  serOps.push({ t: 'im', x: q.x, y: q.y, w: q.w, h: q.h, imgIdx: rIdx });
                  if (q.line) serOps.push({ ...q, fill: null });
                } else if (q.t === 'shape' && q.fill && q.fill.t === 'i') {
                  if (q.line) serOps.push({ ...q, fill: null });
                } else {
                  serOps.push(q);
                }
              }
              serPages.push({ w: pg.w, h: pg.h, bg: pg.bg || '#ffffff', ops: serOps });
            } else {
              const c = await window.pageCanvas(pg, Math.min(K, 2.2), pg.bg || '#ffffff', list);
              const bl = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
              c.width = c.height = 0;
              const ab = await bl.arrayBuffer();
              const rIdx = images.length;
              images.push({ bytes: ab, kind: 'jpg' });
              transfers.push(ab);
              const ghostTx = (pg.ops || []).filter((t) => t.t === 'tx' && !t.rtl && t.s && t.s.trim()).map((t) => ({ s: t.s, x: t.x, y: t.y, sz: t.sz }));
              serPages.push({ w: pg.w, h: pg.h, bg: pg.bg || '#ffffff', rasterIdx: rIdx, ghostTx });
            }
            if (o.prog) o.prog((pi + 1) / pages.length * 0.7);
            if (performance.now() - tSlice > 20) {
              await yieldFrame();
              tSlice = performance.now();
            }
          }

          const pdfBuf = await window.PP_POOL.exec('pagesToPdfVector', {
            pages: serPages,
            images,
            author: (window.cfg && window.cfg.author) || ''
          }, transfers, o.signal || null);

          if (o.prog) o.prog(1);
          if (o.releaseBitmaps) {
            const closed = new Set();
            const closeBm = (bm) => { if (bm && typeof bm.close === 'function' && !closed.has(bm)) { closed.add(bm); try { bm.close(); } catch {} } };
            for (const pg of pages) {
              for (const q of [...(pg.backs || []), ...(pg.ops || [])]) {
                if (q && q.bm) closeBm(q.bm);
                if (q && q.fill && q.fill.bm) closeBm(q.fill.bm);
              }
            }
          }
          const outU8 = new Uint8Array(pdfBuf);
          return {
            save: async () => outU8,
            setAuthor: () => {},
            setProducer: () => {},
            getPageCount: () => pages.length
          };
        } catch (err) {
          if (/cancel|abort/i.test(err && err.message || '')) throw err;
          return await origPagesToPdf.apply(this, arguments);
        }
      };
      window.pagesToPdf._uxWorker = true;
    }

    /* ---- 4. Offload mkDocx & parallel pdf2word / pdf2img ---- */
    if (typeof window.mkDocx === 'function' && window.PP_POOL && !window.mkDocx._uxWorker) {
      const origMkDocx = window.mkDocx;
      window.mkDocx = async function (pages) {
        try {
          const buf = await window.PP_POOL.exec('mkDocx', { pages }, []);
          return new Uint8Array(buf);
        } catch {
          return await origMkDocx.apply(this, arguments);
        }
      };
      window.mkDocx._uxWorker = true;
    }

    if (typeof window.pdfToDocx === 'function' && window.PP_POOL && !window.pdfToDocx._uxWorker) {
      const origPdfToDocx = window.pdfToDocx;
      window.pdfToDocx = async function (b, mode, prog, signal) {
        if (mode === 'img' && typeof OffscreenCanvas !== 'undefined') {
          try {
            await window.lib('zip');
            const doc = await window.pdocs(b);
            const n = doc.numPages;
            try { doc.destroy && doc.destroy(); } catch {}
            const rendered = await window.PP_POOL.renderPdfPagesParallel(b, n, {
              scale: 2,
              mime: 'image/jpeg',
              quality: 0.91,
              onProgress: (v) => prog && prog(v * 0.85),
              signal
            });
            const z = new JSZip();
            let body = '', rels = '', pw = 11906, ph = 16838;
            for (let i = 0; i < rendered.length; i++) {
              const p = i + 1, it = rendered[i];
              z.file(`word/media/p${p}.jpg`, new Uint8Array(it.buf), { compression: 'STORE' });
              rels += `<Relationship Id="rId${p + 10}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p${p}.jpg"/>`;
              if (p === 1) { pw = Math.round(it.w * 20); ph = Math.round(it.h * 20); }
              const cx = Math.round(it.w * 12700), cy = Math.round(it.h * 12700);
              body += `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${p}" name="Page ${p}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${p}" name="p${p}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${p + 10}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></wp:drawing></w:r></w:p>`;
            }
            const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
            z.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
            z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
            z.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`);
            z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="${pw}" w:h="${ph}"/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`);
            if (prog) prog(1);
            return await z.generateAsync({ type: 'uint8array', compression: 'STORE' });
          } catch (e) {
            if (/cancel|abort/i.test(e && e.message || '')) throw e;
          }
        }
        return await origPdfToDocx.apply(this, arguments);
      };
      window.pdfToDocx._uxWorker = true;
    }

    /* ---- 5. Fast worker offload for Converter batch + Cleanup on close ---- */
    document.addEventListener('click', async (e) => {
      const a = e.target && e.target.closest && e.target.closest('[data-a]');
      if (!a) return;
      const k = a.dataset.a;

      // Parallel worker batch image converter with instant spinner & Cancel cleanup
      const CVT = window._ppCVT || window.CVT;
      if (k === 'cvgo' && CVT && CVT.files && window.PP_POOL && typeof OffscreenCanvas !== 'undefined') {
        if (!CVT.files.length) return; // let original toast fire
        e.stopImmediatePropagation();
        e.preventDefault();
        if (a.dataset.uxBusy === '1') return;
        const setBusy = window.UX_CORE ? window.UX_CORE.setBusyBtn : null;
        CVT.res = [];
        CVT.abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
        if (setBusy) setBusy(a, true, `Converting 0 of ${CVT.files.length}…`);
        try {
          const opts = { q: CVT.q / 100, colors: CVT.colors, th: CVT.th / 100, detail: 1000, maxSide: MAX_IMG_SIDE };
          const fmtInfo = (window.IMF || []).find((x) => x[0] === CVT.fmt) || [CVT.fmt, CVT.fmt.toUpperCase(), '', CVT.fmt];
          const outList = await window.PP_POOL.mapParallel(
            CVT.files,
            async (f) => {
              const bl = await window.PP_POOL.convertImage(f.cv, CVT.fmt, opts, CVT.abort ? CVT.abort.signal : null);
              return { name: f.name.replace(/\.[^.]+$/, '') + (CVT.fmt === 'half' ? '-half' : '') + '.' + fmtInfo[3], blob: bl, from: f.size, fmt: CVT.fmt };
            },
            window.PP_POOL.size,
            (frac, done, tot) => {
              const sp = a.querySelector('span:last-child');
              if (sp) sp.textContent = `Converting ${done} of ${tot}…`;
            },
            CVT.abort ? CVT.abort.signal : null
          );
          CVT.res = outList;
          if (window.hrec) window.hrec(CVT.files.length + ' image(s)', 'Convert Image', outList.reduce((s, r) => s + r.blob.size, 0));
          if (window.vib) window.vib('ok');
        } catch (err) {
          if (window.vib) window.vib('no');
          if (window.toast) window.toast(friendlyErr(err));
        } finally {
          CVT.abort = null;
          if (setBusy) setBusy(a, false, 'Convert again');
          if (typeof window.cvRes === 'function') window.cvRes();
        }
        return;
      }

      // Release ObjectURLs & canvases cleanly on closing #cvt or leaving tools (Memory Safety Part 7)
      const CVT2 = window._ppCVT || window.CVT;
      if (k === 'cvback' && CVT2) {
        if (CVT2.abort) { try { CVT2.abort.abort(); } catch {} }
        if (window.PP_POOL) window.PP_POOL.cancelAll();
        for (const f of CVT2.files || []) {
          if (f.url) revokeListUrls([f.url]);
          if (f.cv) { try { f.cv.width = f.cv.height = 0; } catch {} }
        }
      } else if (k === 'back' || k === 'tab' || k === 'x6close') {
        if (window.S && window.S.imgs && window.S.imgs.length) {
          revokeListUrls(window.S.imgs);
        }
      } else if (k === 'x6cancel') {
        if (window.PP_POOL) window.PP_POOL.cancelAll();
      }
    }, true);

    /* ---- 6. Friendly error toast fallback for uncaught tool errors + haptics ---- */
    if (typeof window.toast === 'function' && !window.toast._uxWrapped) {
      const origToast = window.toast;
      window.toast = function (msg) {
        const s = friendlyErr(msg);
        if (/could not|failed|password|damaged|memory|error/i.test(s) && window.vib) {
          window.vib('no');
        }
        return origToast(s);
      };
      window.toast._uxWrapped = true;
    }
  }

  async function pdf2imgParallel(pdfBytes, dpi = 150, mime = 'image/jpeg', onProgress = null, signal = null) {
    const doc = await window.pdocs(pdfBytes);
    const n = doc.numPages;
    try { doc.destroy && doc.destroy(); } catch {}
    if (window.PP_POOL && typeof OffscreenCanvas !== 'undefined') {
      return await window.PP_POOL.renderPdfPagesParallel(pdfBytes, n, {
        scale: (dpi || 150) / 72,
        mime: mime || 'image/jpeg',
        quality: 0.91,
        onProgress,
        signal
      });
    }
    // Fallback on environments without OffscreenCanvas in worker
    const d = await window.pdocs(pdfBytes);
    const out = [];
    const cv = document.createElement('canvas');
    const cx = cv.getContext('2d', { alpha: false });
    try {
      for (let p = 1; p <= d.numPages; p++) {
        if (signal && signal.aborted) throw new Error('Operation cancelled');
        const pg = await d.getPage(p);
        const vp = pg.getViewport({ scale: (dpi || 150) / 72 });
        cv.width = vp.width; cv.height = vp.height;
        cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
        await pg.render({ canvasContext: cx, viewport: vp }).promise;
        pg.cleanup && pg.cleanup();
        const bl = await new Promise((r) => cv.toBlob(r, mime || 'image/jpeg', 0.91));
        out.push({ page: p, w: vp.width / ((dpi || 150) / 72), h: vp.height / ((dpi || 150) / 72), buf: await bl.arrayBuffer() });
        if (onProgress) onProgress(p / d.numPages, p, d.numPages);
      }
    } finally {
      cv.width = cv.height = 0;
      d.destroy && d.destroy();
    }
    return out;
  }

  window.UX_PIPELINES = {
    MAX_IMG_SIDE,
    revokeListUrls,
    pdf2imgParallel,
    installWorkerPipelines
  };

  installWorkerPipelines();
})();
