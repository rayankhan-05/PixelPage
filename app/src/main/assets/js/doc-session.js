/**
 * Persistent Selected-Document Session Manager for PixelPage.
 *
 * Ensures a file chosen from Home ("Select PDF"), "Open with", Viewer, or any tool
 * is read and validated ONCE, retained across screen navigation and tool switches,
 * and passed directly to every PDF tool without launching the file picker twice.
 */
(function () {
  'use strict';

  const IDB_NAME = 'pp_doc_session';
  const IDB_STORE = 'session';

  const PDF_SINGLE_TOOLS = new Set([
    'edit', 'sign', 'split', 'remove', 'extract', 'rearrange', 'compress',
    'repair', 'ocr', 'pdf2img', 'pdf2word', 'pdf2ppt', 'pdf2xls', 'rotate',
    'numbers', 'watermark', 'crop', 'forms', 'unlock', 'protect', 'redact',
    'meta', 'summ', 'translate', 'pdf2md'
  ]);
  const PDF_MULTI_TOOLS = new Set(['merge', 'compare']);
  const NON_PDF_TOOLS = new Set(['scan', 'img2pdf', 'word2pdf', 'ppt2pdf', 'xls2pdf', 'html2pdf']);

  let idbPromise = null;
  function getDb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } catch (e) {
        reject(e);
      }
    });
    return idbPromise;
  }

  async function idbPut(key, val) {
    try {
      const db = await getDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  async function idbGet(key) {
    try {
      const db = await getDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async function idbDel(key) {
    try {
      const db = await getDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  function hasPdfMagic(bytes) {
    if (!bytes || bytes.byteLength < 5) return false;
    const u = new Uint8Array(bytes, 0, Math.min(1024, bytes.byteLength));
    for (let i = 0; i <= u.length - 5; i++) {
      if (u[i] === 0x25 && u[i + 1] === 0x50 && u[i + 2] === 0x44 && u[i + 3] === 0x46 && u[i + 4] === 0x2d) {
        return true;
      }
    }
    return false;
  }

  function sniffImageMime(bytes, name, fallbackType) {
    if (bytes && bytes.byteLength >= 12) {
      const u = new Uint8Array(bytes, 0, 12);
      if (u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47) return 'image/png';
      if (u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff) return 'image/jpeg';
      if (u[0] === 0x47 && u[1] === 0x49 && u[2] === 0x46) return 'image/gif';
      if (u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46 && u[8] === 0x57 && u[9] === 0x45) return 'image/webp';
      if (u[0] === 0x42 && u[1] === 0x4d) return 'image/bmp';
    }
    if (fallbackType && fallbackType.startsWith('image/')) return fallbackType;
    const ext = String(name || '').split('.').pop().toLowerCase();
    return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' })[ext] || '';
  }

  function isPdfLike(file, bytes) {
    if (bytes && hasPdfMagic(bytes)) return true;
    const type = String((file && file.type) || '').toLowerCase();
    const name = String((file && file.name) || '').toLowerCase();
    return type.includes('pdf') || /\.pdf$/i.test(name);
  }

  async function validatePdfEntry(name, bytes, source) {
    const entry = {
      id: 'doc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      name: name || 'document.pdf',
      type: 'application/pdf',
      size: bytes.byteLength,
      b: bytes,
      isPdf: true,
      valid: false,
      corrupted: false,
      isEncrypted: false,
      pageCount: 0,
      hasText: false,
      isScanned: false,
      error: '',
      source: source || 'picker',
      ts: Date.now()
    };

    if (!bytes || bytes.byteLength === 0) {
      entry.corrupted = true;
      entry.error = 'The selected file is empty.';
      return entry;
    }

    if (!hasPdfMagic(bytes)) {
      // Still attempt pdf-lib/pdf.js in case of leading junk bytes; otherwise mark invalid
      try {
        const dd = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
        entry.pageCount = dd.getPageCount();
        entry.valid = entry.pageCount > 0;
      } catch (e) {
        entry.corrupted = true;
        entry.error = 'This file is not a valid PDF document.';
        return entry;
      }
    }

    try {
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
      entry.pageCount = doc.numPages;
      entry.valid = doc.numPages > 0;
      let textChars = 0;
      const probePages = Math.min(doc.numPages, 3);
      for (let p = 1; p <= probePages; p++) {
        try {
          const pg = await doc.getPage(p);
          const tc = await pg.getTextContent();
          for (const it of tc.items) {
            if (it && it.str) textChars += it.str.trim().length;
          }
        } catch {}
      }
      entry.hasText = textChars >= 8;
      entry.isScanned = !entry.hasText;
      try { doc.destroy(); } catch {}
      return entry;
    } catch (err) {
      if (err && (err.name === 'PasswordException' || /password/i.test(err.message || ''))) {
        entry.isEncrypted = true;
        entry.valid = true;
        entry.error = 'This PDF is password-protected.';
        return entry;
      }
      try {
        const dd = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
        if (dd.getPageCount() > 0) {
          entry.pageCount = dd.getPageCount();
          entry.valid = true;
          return entry;
        }
      } catch {}
      entry.corrupted = true;
      entry.error = 'Could not read this PDF. It may be corrupted.';
      return entry;
    }
  }

  async function validateFile(rawFile, source) {
    let bytes;
    try {
      bytes = rawFile.b ? (rawFile.b instanceof ArrayBuffer ? rawFile.b : rawFile.b.buffer.slice(0)) : await rawFile.arrayBuffer();
    } catch (e) {
      return { valid: false, name: (rawFile && rawFile.name) || 'file', error: 'Could not read the selected file (URI permission denied or unavailable).' };
    }
    const name = (rawFile && rawFile.name) || 'document.pdf';
    if (isPdfLike(rawFile, bytes)) {
      return await validatePdfEntry(name, bytes, source);
    }
    const imgMime = sniffImageMime(bytes, name, rawFile.type);
    if (imgMime) {
      try {
        const bm = await createImageBitmap(new Blob([bytes], { type: imgMime }));
        const w = bm.width, h = bm.height;
        bm.close && bm.close();
        return {
          id: 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          name,
          type: imgMime,
          size: bytes.byteLength,
          b: bytes,
          isPdf: false,
          isImage: true,
          width: w,
          height: h,
          valid: true,
          source: source || 'picker',
          ts: Date.now()
        };
      } catch {
        return { valid: false, name, error: 'Could not decode this image file.' };
      }
    }
    // Check SVG & office/text document formats (extension, MIME, or magic-byte sniffing)
    const lower = name.toLowerCase();
    const mimeLow = String(rawFile.type || '').toLowerCase();
    if (/\.svg$/i.test(lower) || mimeLow.includes('svg')) {
      return {
        id: 'svg_' + Date.now(),
        name,
        type: 'image/svg+xml',
        size: bytes.byteLength,
        b: bytes,
        isPdf: false,
        isSvg: true,
        valid: bytes.byteLength > 0,
        source: source || 'picker',
        ts: Date.now()
      };
    }
    let officeExt = (/\.(docx?|pptx?|xlsx?|ods|odt|odp|epub|cbz|xps|xml|json|csv|html?|txt|md|rtf)$/i.exec(lower) || [])[1] || '';
    if (!officeExt && mimeLow) {
      if (mimeLow.includes('wordprocessingml')) officeExt = 'docx';
      else if (mimeLow === 'application/msword' || mimeLow.includes('ms-word')) officeExt = 'doc';
      else if (mimeLow.includes('presentationml')) officeExt = 'pptx';
      else if (mimeLow.includes('powerpoint')) officeExt = 'ppt';
      else if (mimeLow.includes('spreadsheetml')) officeExt = 'xlsx';
      else if (mimeLow.includes('opendocument.spreadsheet')) officeExt = 'ods';
      else if (mimeLow.includes('opendocument.text')) officeExt = 'odt';
      else if (mimeLow.includes('opendocument.presentation')) officeExt = 'odp';
      else if (mimeLow.includes('epub+zip')) officeExt = 'epub';
      else if (mimeLow.includes('xpsdocument') || mimeLow.includes('oxps')) officeExt = 'xps';
      else if (mimeLow.includes('ms-excel')) officeExt = 'xls';
      else if (mimeLow.includes('rtf')) officeExt = 'rtf';
      else if (mimeLow.includes('csv')) officeExt = 'csv';
      else if (mimeLow.includes('markdown')) officeExt = 'md';
      else if (mimeLow === 'text/html') officeExt = 'html';
      else if (mimeLow.includes('json')) officeExt = 'json';
      else if (mimeLow.includes('xml')) officeExt = 'xml';
      else if (mimeLow.startsWith('text/')) officeExt = 'txt';
    }
    if (!officeExt && bytes && bytes.byteLength >= 8) {
      const u = new Uint8Array(bytes);
      const scanAscii = (needle, limit) => {
        const end = Math.min(u.length, limit || 65536);
        const nl = needle.length;
        for (let i = 0; i <= end - nl; i++) {
          let ok = true;
          for (let j = 0; j < nl; j++) if (u[i + j] !== needle.charCodeAt(j)) { ok = false; break; }
          if (ok) return true;
        }
        return false;
      };
      if (u[0] === 0x50 && u[1] === 0x4b) {
        if (scanAscii('ppt/presentation.xml')) officeExt = 'pptx';
        else if (scanAscii('word/document.xml')) officeExt = 'docx';
        else if (scanAscii('xl/workbook.xml')) officeExt = 'xlsx';
        else if (scanAscii('application/epub+zip')) officeExt = 'epub';
        else if (scanAscii('vnd.oasis.opendocument.spreadsheet')) officeExt = 'ods';
        else if (scanAscii('vnd.oasis.opendocument.presentation')) officeExt = 'odp';
        else if (scanAscii('vnd.oasis.opendocument.text')) officeExt = 'odt';
        else if (scanAscii('FixedDocument')) officeExt = 'xps';
      } else if (u[0] === 0xD0 && u[1] === 0xCF && u[2] === 0x11 && u[3] === 0xE0) {
        let utf16 = '';
        for (let i = 0; i + 1 < Math.min(u.length, 65536); i += 2) {
          const ch = u[i] | (u[i + 1] << 8);
          if (ch >= 32 && ch <= 126) utf16 += String.fromCharCode(ch);
        }
        if (utf16.includes('PowerPoint Document')) officeExt = 'ppt';
        else if (utf16.includes('WordDocument')) officeExt = 'doc';
        else if (utf16.includes('Workbook') || utf16.includes('Book')) officeExt = 'xls';
        else officeExt = 'doc';
      } else if (scanAscii('{\\rtf', 64)) {
        officeExt = 'rtf';
      }
    }
    if (officeExt) {
      const resolvedName = /\.(docx?|pptx?|xlsx?|ods|odt|odp|epub|cbz|xps|xml|json|csv|html?|txt|md|rtf)$/i.test(lower) ? name : `${name}.${officeExt}`;
      return {
        id: 'doc_' + Date.now(),
        name: resolvedName,
        type: rawFile.type || 'application/octet-stream',
        size: bytes.byteLength,
        b: bytes,
        isPdf: false,
        isOffice: true,
        valid: bytes.byteLength > 0,
        source: source || 'picker',
        ts: Date.now()
      };
    }
    return { valid: false, name, error: 'Unsupported or corrupted file.' };
  }

  async function imagesToPdfDoc(imgEntries) {
    const pdfDoc = await PDFLib.PDFDocument.create();
    for (const f of imgEntries) {
      let im;
      if (f.type === 'image/png') im = await pdfDoc.embedPng(f.b);
      else if (f.type === 'image/jpeg') im = await pdfDoc.embedJpg(f.b);
      else {
        const bm = await createImageBitmap(new Blob([f.b], { type: f.type }));
        const c = document.createElement('canvas');
        c.width = bm.width;
        c.height = bm.height;
        c.getContext('2d').drawImage(bm, 0, 0);
        bm.close && bm.close();
        const pngBuf = await new Promise((res) => c.toBlob(async (b) => res(await b.arrayBuffer()), 'image/png'));
        im = await pdfDoc.embedPng(pngBuf);
      }
      const k = Math.min(1, 595.28 / im.width, 841.89 / im.height);
      const w = im.width * k, h = im.height * k;
      pdfDoc.addPage([w, h]).drawImage(im, { x: 0, y: 0, width: w, height: h });
    }
    const bytes = (await pdfDoc.save()).buffer;
    const base = (imgEntries[0].name || 'image').replace(/\.[^.]+$/, '') + '.pdf';
    return await validatePdfEntry(base, bytes, 'image-wrap');
  }

  const DOC_SESSION = {
    current: null,     // Home-only selected PDF (never implicitly inherited across tools)
    pdfs: [],          // Home multi-selection (if any)
    images: [],        // Recent picked images
    other: [],         // Recent office/HTML files
    toolDocs: new Map(), // Strict per-tool document isolation: toolId -> Array<entry>
    hydrated: false,

    isPdfTool(id) {
      return PDF_SINGLE_TOOLS.has(id) || PDF_MULTI_TOOLS.has(id);
    },
    isMultiPdfTool(id) {
      return PDF_MULTI_TOOLS.has(id);
    },
    isNonPdfTool(id) {
      return NON_PDF_TOOLS.has(id);
    },

    async ingestPicked(fileList, source) {
      const arr = [...(fileList || [])];
      if (!arr.length) return { ok: false, cancelled: true, pdfs: [], images: [], other: [], errors: [] };
      const results = [];
      for (const f of arr) {
        results.push(await validateFile(f, source || 'picker'));
      }
      const validPdfs = results.filter((r) => r.isPdf && (r.valid || r.corrupted));
      const cleanPdfs = results.filter((r) => r.isPdf && r.valid);
      const corruptedPdfs = results.filter((r) => r.isPdf && r.corrupted);
      const imgs = results.filter((r) => r.isImage && r.valid);
      const other = results.filter((r) => r.isOffice && r.valid);
      const errors = results.filter((r) => !r.valid);

      const isHomeSource = source === 'home-pick' || source === 'incoming';
      if (isHomeSource && cleanPdfs.length) {
        this.current = cleanPdfs[0];
        this.pdfs = cleanPdfs;
        this.images = imgs;
        this.other = other;
      }

      return {
        ok: cleanPdfs.length > 0 || imgs.length > 0 || other.length > 0,
        pdfs: validPdfs,
        cleanPdfs,
        corruptedPdfs,
        images: imgs,
        other,
        errors
      };
    },

    async setCurrentPdf(fileObj, source) {
      if (!fileObj || !fileObj.b) return null;
      const b = fileObj.b instanceof ArrayBuffer ? fileObj.b : fileObj.b.buffer.slice(0);
      const entry = await validatePdfEntry(fileObj.name || 'document.pdf', b, source || 'direct');
      if (entry.valid && (source === 'home-pick' || source === 'incoming' || source === 'home')) {
        this.current = entry;
        this.pdfs = [entry];
      }
      return entry;
    },

    setToolFiles(toolId, files) {
      if (!toolId) return;
      if (!files || !files.length) this.toolDocs.delete(toolId);
      else this.toolDocs.set(toolId, files.slice());
    },

    getToolFiles(toolId) {
      return (toolId && this.toolDocs.get(toolId)) ? this.toolDocs.get(toolId).slice() : [];
    },

    clearTool(toolId) {
      if (toolId) this.toolDocs.delete(toolId);
    },

    clearAllTools() {
      this.toolDocs.clear();
      this.images = [];
      this.other = [];
    },

    getActivePdf() {
      if (this.current && this.current.valid && this.current.b && this.current.b.byteLength > 0) {
        return this.current;
      }
      return null;
    },

    getActiveFilesForTool(toolId) {
      // Tools never silently inherit Home or other-tool PDFs; return ONLY explicit tool-local files
      return this.getToolFiles(toolId);
    },

    async clear() {
      this.current = null;
      this.pdfs = [];
      this.images = [];
      this.other = [];
      this.toolDocs.clear();
      try { window.Android && Android.clearActiveUri && Android.clearActiveUri(); } catch {}
      await idbDel('current');
    },

    async clearHome() {
      this.current = null;
      this.pdfs = [];
      try { window.Android && Android.clearActiveUri && Android.clearActiveUri(); } catch {}
      await idbDel('current');
    },

    async persist() {
      // Intentionally no-op: never persist stale documents across cold restarts onto Home
    },

    async restore() {
      if (this.hydrated) return;
      this.hydrated = true;
      // Purge any legacy persisted session so Home always starts fresh on launch
      await idbDel('current');
    },

    async convertImagesToPdf(imgEntries) {
      return await imagesToPdfDoc(imgEntries);
    }
  };

  window.DOC_SESSION = DOC_SESSION;
  window.validatePdfEntry = validatePdfEntry;
})();
