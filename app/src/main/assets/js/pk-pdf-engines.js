/**
 * PixelPage Upgraded PDF Processing Engines (Clean-Room Implementation)
 *
 * Provides structural JPEG stream compression preserving vector text,
 * RC4/AES-128 standard security handler decryption + verified password checks,
 * clean page-tree PDF encryption via MIT @pdfsmaller/pdf-encrypt-lite,
 * verified structural PDF repair, XMP + Info metadata inspection & deep cleaning,
 * DPI-configurable rendering, embedded image extraction, and canvas memory cleanup.
 */
(function () {
  'use strict';

  const copyBytes = (b) => {
    if (b instanceof ArrayBuffer) return new Uint8Array(b).slice();
    if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength).slice();
    return new Uint8Array(b).slice();
  };

  const zeroCanvas = (c) => {
    if (!c) return;
    try { c.width = 0; c.height = 0; } catch (_) {}
  };

  const safeCleanupPage = async (pg) => {
    try { if (pg && typeof pg.cleanup === 'function') await pg.cleanup(); } catch (_) {}
  };

  const safeDestroyDoc = async (doc) => {
    try { if (doc && typeof doc.destroy === 'function') await doc.destroy(); } catch (_) {}
  };

  const checkAborted = (signal) => {
    if (signal && signal.aborted) throw new Error('Operation cancelled');
  };

  async function openPdfJsDoc(bytes, opts = {}) {
    const data = copyBytes(bytes);
    const _pjsBase = (typeof location !== 'undefined' && location.href) ? new URL('libs/pdfjs/', location.href).href : 'libs/pdfjs/';
    const params = {
      data,
      password: opts.password,
      stopAtErrors: !!opts.stopAtErrors,
      disableAutoFetch: true,
      disableStream: true,
      cMapUrl: opts.cMapUrl || (_pjsBase + 'cmaps/'),
      cMapPacked: true,
      standardFontDataUrl: opts.standardFontDataUrl || (_pjsBase + 'standard_fonts/'),
      wasmUrl: opts.wasmUrl || (_pjsBase + 'wasm/')
    };
    try {
      return await pdfjsLib.getDocument(params).promise;
    } catch (err) {
      if (err && /password/i.test((err.name || '') + (err.message || ''))) throw err;
      if (!opts.stopAtErrors) {
        return await pdfjsLib.getDocument({ ...params, data: copyBytes(bytes), stopAtErrors: true }).promise;
      }
      throw err;
    }
  }

  async function renderCanvasToJpegBytes(canvas, quality) {
    const blob = await new Promise((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('Canvas JPEG encode failed'))), 'image/jpeg', quality)
    );
    return new Uint8Array(await blob.arrayBuffer());
  }

  async function renderCanvasToBlob(canvas, mime, quality) {
    const blob = await new Promise((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('Canvas encode failed'))), mime, quality)
    );
    return new Uint8Array(await blob.arrayBuffer());
  }

  function resolvePdfName(ctx, val) {
    if (!val) return null;
    try { return ctx.lookup(val); } catch (_) { return val; }
  }

  function isImageSupportedForRecompress(ctx, dict) {
    if (!dict || typeof dict.get !== 'function') return false;
    const { PDFName, PDFArray } = PDFLib;
    const subtype = resolvePdfName(ctx, dict.get(PDFName.of('Subtype')));
    if (!subtype || subtype.toString() !== '/Image') return false;
    if (dict.get(PDFName.of('ImageMask')) || dict.get(PDFName.of('SMask')) || dict.get(PDFName.of('Mask'))) {
      return false;
    }
    const filter = resolvePdfName(ctx, dict.get(PDFName.of('Filter')));
    if (!filter) return false;
    const filterName = filter instanceof PDFArray
      ? (filter.size() === 1 ? String(filter.get(0)) : '')
      : String(filter);
    if (filterName !== '/DCTDecode') return false;

    const cs = resolvePdfName(ctx, dict.get(PDFName.of('ColorSpace')));
    if (cs) {
      const s = String(cs);
      if (s === '/DeviceCMYK' || s === '/Pattern') return false;
      if (cs instanceof PDFArray && cs.size() >= 1) {
        const family = String(cs.get(0));
        if (family === '/Indexed' || family === '/Separation' || family === '/DeviceN') return false;
        if (family === '/ICCBased') {
          const iccStream = resolvePdfName(ctx, cs.get(1));
          const nVal = iccStream && iccStream.dict ? Number(String(iccStream.dict.get(PDFName.of('N')) || '0')) : 0;
          if (nVal !== 1 && nVal !== 3) return false;
        }
      }
    }
    return true;
  }

  async function downscaleJpegBytes(jpegBytes, maxDim, quality) {
    const blob = new Blob([jpegBytes], { type: 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    let img;
    try {
      img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode error'));
        el.src = url;
      });
      const nw = img.naturalWidth || img.width;
      const nh = img.naturalHeight || img.height;
      if (!nw || !nh) return null;
      const scale = Math.min(1, maxDim / Math.max(nw, nh));
      const tw = Math.max(1, Math.round(nw * scale));
      const th = Math.max(1, Math.round(nh * scale));
      const c = document.createElement('canvas');
      c.width = tw;
      c.height = th;
      const ctx = c.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, tw, th);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, tw, th);
      const out = await renderCanvasToJpegBytes(c, quality);
      zeroCanvas(c);
      return { bytes: out, width: tw, height: th };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * Structural PDF compression preserving vector text & layout:
   * - Recompresses/downscales embedded JPEG (/DCTDecode) XObjects in-place when smaller
   * - Uses object streams (`useObjectStreams: true`) to compact cross-references & objects
   * - For balanced/strong presets on scanned/Flate PDFs where structural gain < 15%,
   *   transparently runs memory-safe raster compression and picks the smaller result.
   */
  async function structuralCompressPdf(bytes, level, onProgress, signal) {
    const presets = {
      light: { maxDim: 1600, q: 0.80, rasterFallback: false, rScale: 1.6, rQual: 0.78 },
      balanced: { maxDim: 1100, q: 0.62, rasterFallback: true, rScale: 1.45, rQual: 0.65 },
      strong: { maxDim: 820, q: 0.42, rasterFallback: true, rScale: 1.1, rQual: 0.44 }
    };
    const cfg = presets[level] || presets.balanced;
    const orig = copyBytes(bytes);

    checkAborted(signal);
    if (onProgress) onProgress(0.05, 'Inspecting PDF streams…');

    let structuralBytes = null;
    let totalImgs = 0;
    let shrunkImgs = 0;

    try {
      const doc = await PDFLib.PDFDocument.load(orig, { ignoreEncryption: true, throwOnInvalidObject: false });
      const { PDFRawStream, PDFName, PDFNumber } = PDFLib;
      const candidates = [];
      for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFRawStream && isImageSupportedForRecompress(doc.context, obj.dict)) {
          const w = Number(String(obj.dict.get(PDFName.of('Width')) || '0'));
          const h = Number(String(obj.dict.get(PDFName.of('Height')) || '0'));
          if (w >= 96 && h >= 96 && obj.contents && obj.contents.byteLength > 4096) {
            candidates.push({ ref, obj, w, h });
          }
        }
      }
      totalImgs = candidates.length;
      for (let i = 0; i < candidates.length; i++) {
        checkAborted(signal);
        const { obj } = candidates[i];
        try {
          const res = await downscaleJpegBytes(obj.contents, cfg.maxDim, cfg.q);
          if (res && res.bytes.byteLength < obj.contents.byteLength * 0.96) {
            obj.contents = res.bytes;
            obj.dict.set(PDFName.of('Width'), PDFNumber.of(res.width));
            obj.dict.set(PDFName.of('Height'), PDFNumber.of(res.height));
            obj.dict.set(PDFName.of('Length'), PDFNumber.of(res.bytes.byteLength));
            obj.dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
            obj.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
            obj.dict.delete(PDFName.of('DecodeParms'));
            shrunkImgs++;
          }
        } catch (_) {
          // Keep original stream if decode fails for unusual JPEG marker
        }
        if (onProgress) onProgress(0.1 + 0.6 * ((i + 1) / Math.max(1, candidates.length)), `Optimizing image ${i + 1}/${candidates.length}…`);
      }

      if (onProgress) onProgress(0.75, 'Compacting PDF structure…');
      structuralBytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
    } catch (_) {
      structuralBytes = null;
    }

    checkAborted(signal);

    // Check if structural compression met our target, or if raster fallback applies for balanced/strong
    const structSavedRatio = structuralBytes ? (1 - structuralBytes.byteLength / orig.byteLength) : 0;
    const minAcceptRatio = level === 'light' ? 0 : 0.15;

    if (structuralBytes && (structSavedRatio >= minAcceptRatio || !cfg.rasterFallback)) {
      if (onProgress) onProgress(1, 'Compression complete');
      const finalBytes = structuralBytes.byteLength <= orig.byteLength ? structuralBytes : orig;
      return {
        bytes: finalBytes,
        vectorKept: true,
        shrunkImgs,
        totalImgs,
        noteExtra: shrunkImgs > 0 ? 'kept crisp selectable text' : 'structural stream compaction'
      };
    }

    // Balanced / Strong fallback for PDFs dominated by non-JPEG bitmaps or dense uncompressible streams
    if (cfg.rasterFallback) {
      if (onProgress) onProgress(0.3, 'Re-encoding complex page graphics…');
      const pdfDoc = await openPdfJsDoc(orig);
      const outDoc = await PDFLib.PDFDocument.create();
      try {
        const n = pdfDoc.numPages;
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d', { alpha: false });
        for (let p = 1; p <= n; p++) {
          checkAborted(signal);
          const pg = await pdfDoc.getPage(p);
          const vp = pg.getViewport({ scale: cfg.rScale });
          c.width = Math.max(1, Math.round(vp.width));
          c.height = Math.max(1, Math.round(vp.height));
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          await pg.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise;
          const jpg = await renderCanvasToJpegBytes(c, cfg.rQual);
          const im = await outDoc.embedJpg(jpg);
          const pw = vp.width / cfg.rScale;
          const ph = vp.height / cfg.rScale;
          outDoc.addPage([pw, ph]).drawImage(im, { x: 0, y: 0, width: pw, height: ph });
          await safeCleanupPage(pg);
          if (onProgress) onProgress(0.3 + 0.65 * (p / n), `Optimizing page ${p}/${n}…`);
        }
        zeroCanvas(c);
        const rasterBytes = await outDoc.save({ useObjectStreams: true });
        await safeDestroyDoc(pdfDoc);

        if (structuralBytes && structuralBytes.byteLength <= rasterBytes.byteLength) {
          return { bytes: structuralBytes, vectorKept: true, shrunkImgs, totalImgs, noteExtra: 'kept crisp selectable text' };
        }
        if (rasterBytes.byteLength < orig.byteLength) {
          return { bytes: rasterBytes, vectorKept: false, shrunkImgs, totalImgs, noteExtra: 'optimized page images' };
        }
      } catch (e) {
        await safeDestroyDoc(pdfDoc);
        throw e;
      }
    }

    return {
      bytes: structuralBytes && structuralBytes.byteLength < orig.byteLength ? structuralBytes : orig,
      vectorKept: true,
      shrunkImgs,
      totalImgs,
      noteExtra: 'already compact'
    };
  }

  /* ===== Standard Security Handler (ISO 32000-1 V=1/2/4 RC4 & AES-128) Clean-Room Decryptor ===== */

  const PDF_PADDING = new Uint8Array([
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41,
    0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
    0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80,
    0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A
  ]);

  function padPassword32(pw) {
    let raw;
    try {
      raw = window.PDFEncryptLite.encodePasswordLegacy(pw || '');
    } catch (_) {
      raw = new TextEncoder().encode(pw || '');
    }
    const out = new Uint8Array(32);
    const n = Math.min(32, raw.length);
    out.set(raw.subarray(0, n), 0);
    if (n < 32) out.set(PDF_PADDING.subarray(0, 32 - n), n);
    return out;
  }

  function concatU8(...parts) {
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
      out.set(p, off);
      off += p.length;
    }
    return out;
  }

  function int32ToLE(v) {
    const b = new Uint8Array(4);
    b[0] = v & 0xff;
    b[1] = (v >>> 8) & 0xff;
    b[2] = (v >>> 16) & 0xff;
    b[3] = (v >>> 24) & 0xff;
    return b;
  }

  function u8EqPrefix(a, b, len) {
    if (!a || !b || a.length < len || b.length < len) return false;
    let diff = 0;
    for (let i = 0; i < len; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }

  function computeOwnerKey(ownerPw, revision, keyLenBytes) {
    const { md5, RC4 } = window.PDFEncryptLite;
    const padded = padPassword32(ownerPw);
    let digest = md5(padded);
    if (revision >= 3) {
      for (let i = 0; i < 50; i++) digest = md5(digest);
    }
    return digest.subarray(0, keyLenBytes);
  }

  function computeFileEncryptionKey(pwBytes32, oBytes, pInt, id0Bytes, revision, keyLenBytes, encryptMetadata) {
    const { md5 } = window.PDFEncryptLite;
    const parts = [pwBytes32, oBytes, int32ToLE(pInt), id0Bytes];
    if (revision >= 4 && encryptMetadata === false) {
      parts.push(new Uint8Array([0xff, 0xff, 0xff, 0xff]));
    }
    let h = md5(concatU8(...parts));
    if (revision >= 3) {
      for (let i = 0; i < 50; i++) h = md5(h.subarray(0, keyLenBytes));
    }
    return h.subarray(0, keyLenBytes);
  }

  function verifyUserKey(fileKey, uBytes, id0Bytes, revision) {
    const { md5, RC4 } = window.PDFEncryptLite;
    if (revision === 2) {
      const enc = new RC4(fileKey).process(PDF_PADDING);
      return u8EqPrefix(enc, uBytes, 32);
    }
    if (revision >= 3) {
      let data = new RC4(fileKey).process(md5(concatU8(PDF_PADDING, id0Bytes)));
      for (let i = 1; i <= 19; i++) {
        const xorKey = new Uint8Array(fileKey.length);
        for (let k = 0; k < fileKey.length; k++) xorKey[k] = fileKey[k] ^ i;
        data = new RC4(xorKey).process(data);
      }
      return u8EqPrefix(data, uBytes, 16);
    }
    return false;
  }

  function deriveUserPasswordFromOwner(ownerPw, oBytes, revision, keyLenBytes) {
    const { md5, RC4 } = window.PDFEncryptLite;
    const ownerKey = computeOwnerKey(ownerPw, revision, keyLenBytes);
    if (revision === 2) {
      return new RC4(ownerKey).process(oBytes);
    }
    let cur = new Uint8Array(oBytes);
    for (let i = 19; i >= 0; i--) {
      const xorKey = new Uint8Array(keyLenBytes);
      for (let k = 0; k < keyLenBytes; k++) xorKey[k] = ownerKey[k] ^ i;
      cur = new RC4(xorKey).process(cur);
    }
    return cur;
  }

  function deriveObjectKey(fileKey, objNum, genNum, useAes) {
    const { md5 } = window.PDFEncryptLite;
    const suffix = new Uint8Array(useAes ? 9 : 5);
    suffix[0] = objNum & 0xff;
    suffix[1] = (objNum >>> 8) & 0xff;
    suffix[2] = (objNum >>> 16) & 0xff;
    suffix[3] = genNum & 0xff;
    suffix[4] = (genNum >>> 8) & 0xff;
    if (useAes) {
      suffix[5] = 0x73; // s
      suffix[6] = 0x41; // A
      suffix[7] = 0x6c; // l
      suffix[8] = 0x54; // T
    }
    const h = md5(concatU8(fileKey, suffix));
    return h.subarray(0, Math.min(fileKey.length + 5, 16));
  }

  async function aes128CbcDecrypt(objKey, ciphertext) {
    if (!ciphertext || ciphertext.length < 16) return ciphertext;
    const iv = ciphertext.subarray(0, 16);
    const body = ciphertext.subarray(16);
    if (body.length === 0) return new Uint8Array(0);
    const cryptoKey = await crypto.subtle.importKey('raw', objKey, { name: 'AES-CBC' }, false, ['decrypt']);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, cryptoKey, body);
    return new Uint8Array(plainBuf);
  }

  function decodeRawPdfString(rawStr) {
    const bytes = [];
    for (let i = 0; i < rawStr.length; i++) {
      const ch = rawStr[i];
      if (ch === '\\' && i + 1 < rawStr.length) {
        const nx = rawStr[++i];
        if (nx === 'n') bytes.push(10);
        else if (nx === 'r') bytes.push(13);
        else if (nx === 't') bytes.push(9);
        else if (nx === 'b') bytes.push(8);
        else if (nx === 'f') bytes.push(12);
        else if (nx >= '0' && nx <= '7') {
          let oct = nx;
          if (i + 1 < rawStr.length && rawStr[i + 1] >= '0' && rawStr[i + 1] <= '7') oct += rawStr[++i];
          if (i + 1 < rawStr.length && rawStr[i + 1] >= '0' && rawStr[i + 1] <= '7') oct += rawStr[++i];
          bytes.push(parseInt(oct, 8) & 0xff);
        } else {
          bytes.push(nx.charCodeAt(0) & 0xff);
        }
      } else {
        bytes.push(ch.charCodeAt(0) & 0xff);
      }
    }
    return new Uint8Array(bytes);
  }

  function getPdfTokenBytes(obj) {
    if (!obj) return new Uint8Array(0);
    const { PDFHexString, PDFString } = PDFLib;
    if (obj instanceof PDFHexString) {
      const hex = (obj.asString ? obj.asString() : String(obj.value || '')).replace(/\s+/g, '');
      const padded = hex.length % 2 ? hex + '0' : hex;
      const out = new Uint8Array(padded.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16) || 0;
      return out;
    }
    if (obj instanceof PDFString) {
      return decodeRawPdfString(obj.asString());
    }
    return new Uint8Array(0);
  }

  function escapePdfLiteralBytes(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 10) s += '\\n';
      else if (b === 13) s += '\\r';
      else if (b === 9) s += '\\t';
      else if (b === 8) s += '\\b';
      else if (b === 12) s += '\\f';
      else if (b === 40 || b === 41 || b === 92) s += '\\' + String.fromCharCode(b);
      else if (b < 32 || b > 126) s += '\\' + b.toString(8).padStart(3, '0');
      else s += String.fromCharCode(b);
    }
    return s;
  }

  async function decryptObjectStringsAndStreams(doc, fileKey, stmAes, strAes, encryptMetadata, encRef) {
    const { PDFDict, PDFArray, PDFString, PDFHexString, PDFRawStream, PDFName } = PDFLib;
    const { RC4 } = window.PDFEncryptLite;

    const decryptBytes = async (raw, objNum, genNum, isAes) => {
      if (!raw || raw.length === 0) return raw;
      const objKey = deriveObjectKey(fileKey, objNum, genNum, isAes);
      if (isAes) return await aes128CbcDecrypt(objKey, raw);
      return new RC4(objKey).process(raw);
    };

    const walkAndDecryptStrings = async (node, objNum, genNum, parentKeyName) => {
      if (!node) return node;
      if (node instanceof PDFString || node instanceof PDFHexString) {
        const cipher = getPdfTokenBytes(node);
        const plain = await decryptBytes(cipher, objNum, genNum, strAes);
        // Replace with hex string so arbitrary binary / UTF-16BE / Latin bytes never break parser
        return PDFHexString.fromText ? PDFHexString.of(window.PDFEncryptLite.bytesToHex(plain)) : node;
      }
      if (node instanceof PDFArray) {
        for (let i = 0; i < node.size(); i++) {
          const item = node.get(i);
          const rep = await walkAndDecryptStrings(item, objNum, genNum);
          if (rep && rep !== item) node.set(i, rep);
        }
        return node;
      }
      if (node instanceof PDFDict) {
        for (const [k, v] of node.entries()) {
          if (String(k) === '/Encrypt' || String(k) === '/ID') continue;
          const rep = await walkAndDecryptStrings(v, objNum, genNum, String(k));
          if (rep && rep !== v) node.set(k, rep);
        }
        return node;
      }
      return node;
    };

    for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
      if (encRef && ref === encRef) continue;
      const objNum = ref.objectNumber || 0;
      const genNum = ref.generationNumber || 0;
      if (obj instanceof PDFRawStream) {
        const typeStr = String(obj.dict.get(PDFName.of('Type')) || '');
        if (typeStr === '/XRef') continue;
        if (typeStr === '/Metadata' && encryptMetadata === false) continue;
        await walkAndDecryptStrings(obj.dict, objNum, genNum);
        const cf = String(obj.dict.get(PDFName.of('Filter')) || '');
        const dp = obj.dict.get(PDFName.of('DecodeParms'));
        const isIdentityCrypt = cf === '/Crypt' && (!dp || String(dp.get && dp.get(PDFName.of('Name'))) === '/Identity');
        if (!isIdentityCrypt && obj.contents && obj.contents.length) {
          const plainStream = await decryptBytes(obj.contents, objNum, genNum, stmAes);
          obj.contents = plainStream;
          obj.dict.set(PDFName.of('Length'), PDFLib.PDFNumber.of(plainStream.length));
        }
      } else if (obj instanceof PDFDict || obj instanceof PDFArray || obj instanceof PDFString || obj instanceof PDFHexString) {
        const rep = await walkAndDecryptStrings(obj, objNum, genNum);
        if (rep && rep !== obj) doc.context.assign(ref, rep);
      }
    }
  }

  async function tryDecryptVectorLossless(bytes, password) {
    if (!window.PDFEncryptLite) return null;
    const { PDFName, PDFArray, PDFNumber } = PDFLib;
    const src = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
    const encRef = src.context.trailerInfo.Encrypt;
    if (!encRef) {
      // No /Encrypt dictionary (already unencrypted or container-clean rebuild needed)
      const rebuilt = await PDFLib.PDFDocument.create();
      const copied = await rebuilt.copyPages(src, src.getPageIndices());
      copied.forEach((p) => rebuilt.addPage(p));
      return await rebuilt.save({ useObjectStreams: false });
    }

    const encDict = src.context.lookup(encRef);
    if (!encDict || typeof encDict.get !== 'function') return null;

    const vNum = Number(String(encDict.get(PDFName.of('V')) || '0'));
    const rNum = Number(String(encDict.get(PDFName.of('R')) || '0'));
    if (![1, 2, 4].includes(vNum) || rNum > 4) {
      // V=5 (AES-256) uses R=5/6 SHA-based KDF — handled cleanly by raster fallback after pdfjs verification
      return null;
    }

    const bitLen = encDict.get(PDFName.of('Length')) ? Number(String(encDict.get(PDFName.of('Length')))) : (vNum === 1 ? 40 : 128);
    const keyLenBytes = Math.max(5, Math.min(16, Math.round(bitLen / 8)));
    const pObj = encDict.get(PDFName.of('P'));
    const pInt = pObj instanceof PDFNumber ? pObj.asNumber() : Number(String(pObj || '0'));
    const oBytes = getPdfTokenBytes(src.context.lookup(encDict.get(PDFName.of('O'))));
    const uBytes = getPdfTokenBytes(src.context.lookup(encDict.get(PDFName.of('U'))));
    const idArr = src.context.lookup(src.context.trailerInfo.ID);
    const id0Bytes = idArr instanceof PDFArray && idArr.size() > 0 ? getPdfTokenBytes(idArr.get(0)) : new Uint8Array(0);
    const emObj = encDict.get(PDFName.of('EncryptMetadata'));
    const encryptMetadata = emObj ? String(emObj) !== 'false' : true;

    let stmAes = false;
    let strAes = false;
    if (vNum === 4) {
      const cfDict = src.context.lookup(encDict.get(PDFName.of('CF')));
      const stmF = String(encDict.get(PDFName.of('StmF')) || '/Identity');
      const strF = String(encDict.get(PDFName.of('StrF')) || '/Identity');
      const checkAes = (name) => {
        if (!cfDict || !cfDict.get || name === '/Identity') return false;
        const cfm = cfDict.get(PDFName.of(name.replace(/^\//, '')));
        return cfm && cfm.get && String(cfm.get(PDFName.of('CFM'))) === '/AESV2';
      };
      stmAes = checkAes(stmF);
      strAes = checkAes(strF);
    }

    const candidates = [password || ''];
    if (password !== '') candidates.push('');
    let matchedFileKey = null;

    for (const pwTry of candidates) {
      const fkUser = computeFileEncryptionKey(padPassword32(pwTry), oBytes, pInt, id0Bytes, rNum, keyLenBytes, encryptMetadata);
      if (verifyUserKey(fkUser, uBytes, id0Bytes, rNum)) {
        matchedFileKey = fkUser;
        break;
      }
      const derivedU = deriveUserPasswordFromOwner(pwTry, oBytes, rNum, keyLenBytes);
      const fkOwner = computeFileEncryptionKey(derivedU, oBytes, pInt, id0Bytes, rNum, keyLenBytes, encryptMetadata);
      if (verifyUserKey(fkOwner, uBytes, id0Bytes, rNum)) {
        matchedFileKey = fkOwner;
        break;
      }
    }

    if (!matchedFileKey) return null;

    await decryptObjectStringsAndStreams(src, matchedFileKey, stmAes, strAes, encryptMetadata, encRef);
    delete src.context.trailerInfo.Encrypt;
    const rawSaved = await src.save({ useObjectStreams: false });

    // Rebuild a clean page tree and verify it loads cleanly without password
    const clean = await PDFLib.PDFDocument.load(rawSaved, { throwOnInvalidObject: false });
    const out = await PDFLib.PDFDocument.create();
    const pages = await out.copyPages(clean, clean.getPageIndices());
    pages.forEach((p) => out.addPage(p));
    const finalBytes = await out.save({ useObjectStreams: false });

    // Verify with pdfjsLib without password and verify page count matches
    const checkDoc = await openPdfJsDoc(finalBytes);
    const nCheck = checkDoc.numPages;
    await safeDestroyDoc(checkDoc);
    if (nCheck !== clean.getPageCount()) return null;
    return finalBytes;
  }

  /**
   * Strict Password-Verified Unlock PDF:
   * - Validates password first with pdf.js (trying '' automatically for owner-lock-only PDFs)
   * - Rejects wrong passwords with explicit 'Incorrect password' instead of masking via rasterization
   * - Unlocks RC4-40/RC4-128/AES-128 losslessly keeping 100% vector text; falls back cleanly for AES-256
   */
  async function unlockPdfStrict(bytes, password, onProgress, signal) {
    checkAborted(signal);
    const raw = copyBytes(bytes);
    const pw = String(password || '');
    if (onProgress) onProgress(0.1, 'Verifying password…');

    let verifiedPw = pw;
    let verifiedDoc = null;
    try {
      verifiedDoc = await openPdfJsDoc(raw, { password: pw });
    } catch (err) {
      if (err && /password/i.test((err.name || '') + (err.message || ''))) {
        if (!pw) throw new Error('This PDF requires a password to unlock.');
        throw new Error('Incorrect password.');
      }
      throw err;
    }

    const expectedPages = verifiedDoc.numPages;
    await safeDestroyDoc(verifiedDoc);

    checkAborted(signal);
    if (onProgress) onProgress(0.35, 'Removing encryption…');

    // Attempt lossless vector decryption first (works for owner-lock, RC4-40, RC4-128, AES-128)
    try {
      const vecBytes = await tryDecryptVectorLossless(raw, verifiedPw);
      if (vecBytes) {
        if (onProgress) onProgress(1, 'Unlocked with text preserved');
        return { bytes: vecBytes, vectorKept: true, pages: expectedPages };
      }
    } catch (_) {
      // Fall through to high-res image reconstruction for AES-256 or exotic crypt filters
    }

    // Fallback: verified password on AES-256 or malformed encrypted container -> high-res raster rebuild
    if (onProgress) onProgress(0.45, 'Rebuilding AES-256 pages…');
    const doc = await openPdfJsDoc(raw, { password: verifiedPw });
    try {
      const out = await PDFLib.PDFDocument.create();
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d', { alpha: false });
      const scale = 2.0;
      for (let p = 1; p <= doc.numPages; p++) {
        checkAborted(signal);
        const pg = await doc.getPage(p);
        const vp = pg.getViewport({ scale });
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise;
        const jpg = await renderCanvasToJpegBytes(c, 0.92);
        const im = await out.embedJpg(jpg);
        out.addPage([vp.width / scale, vp.height / scale]).drawImage(im, {
          x: 0, y: 0, width: vp.width / scale, height: vp.height / scale
        });
        await safeCleanupPage(pg);
        if (onProgress) onProgress(0.45 + 0.5 * (p / doc.numPages), `Rebuilding page ${p}/${doc.numPages}…`);
      }
      zeroCanvas(c);
      const outBytes = await out.save({ useObjectStreams: false });
      await safeDestroyDoc(doc);
      return { bytes: outBytes, vectorKept: false, pages: expectedPages };
    } catch (e) {
      await safeDestroyDoc(doc);
      throw e;
    }
  }

  /**
   * Clean Page-Tree Rebuild + RC4-128 Encryption via @pdfsmaller/pdf-encrypt-lite
   */
  async function protectPdfClean(bytes, newPassword, ownerPassword, opts = {}) {
    if (!newPassword) throw new Error('Enter a password');
    if (!window.PDFEncryptLite || !window.PDFEncryptLite.encryptPDF) {
      throw new Error('Encryption library unavailable');
    }
    const raw = copyBytes(bytes);
    // Rebuild clean page structure first (useObjectStreams: false avoids corrupted xref streams during encryption)
    const src = await PDFLib.PDFDocument.load(raw, { ignoreEncryption: true, throwOnInvalidObject: false });
    const clean = await PDFLib.PDFDocument.create();
    const pages = await clean.copyPages(src, src.getPageIndices());
    pages.forEach((p) => clean.addPage(p));
    // Preserve standard metadata if present
    if (src.getTitle()) clean.setTitle(src.getTitle());
    if (src.getAuthor()) clean.setAuthor(src.getAuthor());
    if (src.getSubject()) clean.setSubject(src.getSubject());
    const cleanBytes = await clean.save({ useObjectStreams: false });

    const owner = ownerPassword || (newPassword + '_owner_' + Math.random().toString(36).slice(2, 8));
    const encrypted = await window.PDFEncryptLite.encryptPDF(cleanBytes, newPassword, {
      ownerPassword: owner,
      allowPrinting: opts.allowPrinting !== false,
      allowHighQualityPrint: opts.allowHighQualityPrint !== false,
      allowModifying: !!opts.allowModifying,
      allowCopying: opts.allowCopying !== false,
      allowAnnotating: !!opts.allowAnnotating,
      allowFillingForms: opts.allowFillingForms !== false,
      allowExtraction: opts.allowExtraction !== false,
      allowAssembly: !!opts.allowAssembly
    });
    return encrypted;
  }

  /**
   * Verified PDF Repair: tries clean copyPages rebuild first, verifies loadability via pdf.js,
   * falls back to tolerant pdf.js raster reconstruction only if structural rebuild is unreadable.
   */
  async function repairPdfVerified(bytes, onProgress, signal) {
    const raw = copyBytes(bytes);
    checkAborted(signal);
    if (onProgress) onProgress(0.15, 'Inspecting PDF cross-references…');
    try {
      const s0 = await PDFLib.PDFDocument.load(raw, { ignoreEncryption: true, throwOnInvalidObject: false });
      if (s0.getPageCount() > 0) {
        const out = await PDFLib.PDFDocument.create();
        const copied = await out.copyPages(s0, s0.getPageIndices());
        copied.forEach((p) => out.addPage(p));
        const rebuilt = await out.save({ useObjectStreams: false });
        // Verify rebuilt PDF opens cleanly in pdf.js
        const vDoc = await pdfjsLib.getDocument({ data: copyBytes(rebuilt), stopAtErrors: false }).promise;
        const okPages = vDoc.numPages;
        await safeDestroyDoc(vDoc);
        if (okPages === s0.getPageCount()) {
          if (onProgress) onProgress(1, 'Structure rebuilt');
          return { bytes: rebuilt, vectorKept: true, pages: okPages };
        }
      }
    } catch (_) {
      // Fall through to resilient page-by-page raster recovery
    }

    checkAborted(signal);
    if (onProgress) onProgress(0.35, 'Recovering damaged pages…');
    const doc = await openPdfJsDoc(raw, { stopAtErrors: true });
    try {
      const out = await PDFLib.PDFDocument.create();
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d', { alpha: false });
      const scale = 1.75;
      for (let p = 1; p <= doc.numPages; p++) {
        checkAborted(signal);
        const pg = await doc.getPage(p);
        const vp = pg.getViewport({ scale });
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise;
        const jpg = await renderCanvasToJpegBytes(c, 0.9);
        const im = await out.embedJpg(jpg);
        out.addPage([vp.width / scale, vp.height / scale]).drawImage(im, {
          x: 0, y: 0, width: vp.width / scale, height: vp.height / scale
        });
        await safeCleanupPage(pg);
        if (onProgress) onProgress(0.35 + 0.6 * (p / doc.numPages), `Recovering page ${p}/${doc.numPages}…`);
      }
      zeroCanvas(c);
      const outBytes = await out.save({ useObjectStreams: false });
      await safeDestroyDoc(doc);
      return { bytes: outBytes, vectorKept: false, pages: doc.numPages };
    } catch (e) {
      await safeDestroyDoc(doc);
      throw e;
    }
  }

  /**
   * Inspect & update or deep-clean Metadata (including XMP /Metadata catalog stream)
   */
  async function inspectMetadata(bytes) {
    const doc = await PDFLib.PDFDocument.load(copyBytes(bytes), { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
    const hasXmp = !!doc.catalog.get(PDFLib.PDFName.of('Metadata'));
    return {
      title: doc.getTitle() || '',
      author: doc.getAuthor() || '',
      subject: doc.getSubject() || '',
      keywords: doc.getKeywords() || '',
      creator: doc.getCreator() || '',
      producer: doc.getProducer() || '',
      hasXmp,
      pages: doc.getPageCount()
    };
  }

  async function applyMetadata(bytes, opts = {}) {
    const raw = copyBytes(bytes);
    const { PDFName } = PDFLib;
    if (opts.wipeAll) {
      // Rebuild fresh document via copyPages so no orphaned Info/XMP metadata streams persist
      const src = await PDFLib.PDFDocument.load(raw, { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
      const clean = await PDFLib.PDFDocument.create({ updateMetadata: false });
      const copied = await clean.copyPages(src, src.getPageIndices());
      copied.forEach((p) => clean.addPage(p));
      try {
        const info = clean.getInfoDict();
        ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate'].forEach((k) => {
          info.delete(PDFName.of(k));
        });
      } catch (_) {}
      clean.catalog.delete(PDFName.of('Metadata'));
      return await clean.save({ updateFieldAppearances: false, useObjectStreams: false });
    }

    const doc = await PDFLib.PDFDocument.load(raw, { ignoreEncryption: true, throwOnInvalidObject: false });
    doc.setTitle(opts.title || '');
    doc.setAuthor(opts.author || '');
    doc.setSubject(opts.subject || '');
    if (opts.keywords !== undefined) {
      const kws = String(opts.keywords).split(',').map((s) => s.trim()).filter(Boolean);
      doc.setKeywords(kws);
    }
    if (opts.creator !== undefined) doc.setCreator(opts.creator);
    if (opts.producer !== undefined) doc.setProducer(opts.producer);
    // Remove stale XMP stream when modifying metadata so readers don't display old XMP tags
    doc.catalog.delete(PDFName.of('Metadata'));
    return await doc.save();
  }

  /**
   * True geometric center-rotated watermark coordinates (matches PDF & Canvas 2D)
   */
  function calcWatermarkDrawCoords(font, text, size, pageW, pageH, cxFrac, cyFrac, rotDeg) {
    const tw = font.widthOfTextAtSize(text, size);
    const capH = typeof font.heightAtSize === 'function' ? font.heightAtSize(size) * 0.35 : size * 0.35;
    const rad = (rotDeg * Math.PI) / 180;
    const cx = pageW * cxFrac;
    const cy = pageH * (1 - cyFrac);
    return {
      x: cx - (tw / 2) * Math.cos(rad) + capH * Math.sin(rad),
      y: cy - (tw / 2) * Math.sin(rad) - capH * Math.cos(rad)
    };
  }

  /**
   * Signature auto-trim + reusable storage (max 5 saved signatures in localStorage)
   */
  const SIG_STORE_KEY = 'pk_saved_sigs_v1';
  const MAX_SAVED_SIGS = 5;

  function trimSignatureCanvas(srcCanvas, options = {}) {
    const pad = options.pad != null ? options.pad : 12;
    const stripWhite = !!options.stripWhite;
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    const ctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const a = d[i + 3];
        if (a <= 10) continue;
        const nearWhite = d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240;
        if (stripWhite && nearWhite) {
          d[i + 3] = 0;
          continue;
        }
        if (stripWhite || !nearWhite || a > 25) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < x0 || y1 < y0) return null;
    if (stripWhite) ctx.putImageData(imgData, 0, 0);
    const cw = Math.min(w, x1 - x0 + 1 + pad * 2);
    const ch = Math.min(h, y1 - y0 + 1 + pad * 2);
    const sx = Math.max(0, x0 - pad);
    const sy = Math.max(0, y0 - pad);
    const out = document.createElement('canvas');
    out.width = cw;
    out.height = ch;
    out.getContext('2d').drawImage(srcCanvas, sx, sy, cw, ch, 0, 0, cw, ch);
    const dataUrl = out.toDataURL('image/png');
    zeroCanvas(out);
    return { dataUrl, width: cw, height: ch, ratio: ch / cw };
  }

  function getSavedSignatures() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SIG_STORE_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((s) => s && typeof s.dataUrl === 'string') : [];
    } catch (_) {
      return [];
    }
  }

  function saveSignatureDataUrl(dataUrl) {
    if (!dataUrl) return getSavedSignatures();
    const cur = getSavedSignatures().filter((s) => s.dataUrl !== dataUrl);
    const next = [{ id: Math.random().toString(36).slice(2, 10), dataUrl, createdAt: Date.now() }, ...cur].slice(0, MAX_SAVED_SIGS);
    try { localStorage.setItem(SIG_STORE_KEY, JSON.stringify(next)); } catch (_) {}
    return next;
  }

  function deleteSavedSignature(id) {
    const next = getSavedSignatures().filter((s) => s.id !== id);
    try { localStorage.setItem(SIG_STORE_KEY, JSON.stringify(next)); } catch (_) {}
    return next;
  }

  /**
   * Extract embedded bitmap images across pages using pdf.js operator list + objs
   */
  async function extractEmbeddedImages(bytes, pageIndices, baseName, onProgress, signal) {
    const doc = await openPdfJsDoc(bytes);
    const pages = pageIndices && pageIndices.length
      ? pageIndices.map((i) => i + 1)
      : Array.from({ length: doc.numPages }, (_, i) => i + 1);
    const results = [];
    const seen = new Set();
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    let counter = 0;

    try {
      for (let idx = 0; idx < pages.length; idx++) {
        checkAborted(signal);
        const p = pages[idx];
        const pg = await doc.getPage(p);
        const opList = await pg.getOperatorList();
        const depNames = [];
        for (let j = 0; j < opList.argsArray.length; j++) {
          const arg0 = opList.argsArray[j] && opList.argsArray[j][0];
          if (typeof arg0 === 'string' && arg0.startsWith('img_') && !seen.has(arg0)) {
            seen.add(arg0);
            depNames.push(arg0);
          }
        }
        for (const depName of depNames) {
          checkAborted(signal);
          try {
            const imgObj = await new Promise((res) => {
              let settled = false;
              const tm = setTimeout(() => { if (!settled) { settled = true; res(null); } }, 1500);
              try {
                if (pg.objs.has(depName)) {
                  const val = pg.objs.get(depName);
                  clearTimeout(tm); settled = true; res(val);
                } else {
                  pg.objs.get(depName, (val) => {
                    if (!settled) { clearTimeout(tm); settled = true; res(val); }
                  });
                }
              } catch (_) {
                clearTimeout(tm); settled = true; res(null);
              }
            });
            if (!imgObj || !imgObj.width || !imgObj.height) continue;
            c.width = imgObj.width;
            c.height = imgObj.height;
            ctx.clearRect(0, 0, c.width, c.height);

            if (imgObj.bitmap) {
              ctx.drawImage(imgObj.bitmap, 0, 0);
            } else if (imgObj.data) {
              const idata = ctx.createImageData(imgObj.width, imgObj.height);
              const pxCount = imgObj.width * imgObj.height;
              if (imgObj.data.length === pxCount * 4) {
                idata.data.set(imgObj.data);
              } else if (imgObj.data.length === pxCount * 3) {
                for (let s = 0, d = 0; d < idata.data.length; s += 3, d += 4) {
                  idata.data[d] = imgObj.data[s];
                  idata.data[d + 1] = imgObj.data[s + 1];
                  idata.data[d + 2] = imgObj.data[s + 2];
                  idata.data[d + 3] = 255;
                }
              } else if (imgObj.data.length === pxCount) {
                for (let s = 0, d = 0; d < idata.data.length; s++, d += 4) {
                  const v = imgObj.data[s];
                  idata.data[d] = v; idata.data[d + 1] = v; idata.data[d + 2] = v; idata.data[d + 3] = 255;
                }
              } else continue;
              ctx.putImageData(idata, 0, 0);
            } else continue;

            counter++;
            const pngBytes = await renderCanvasToBlob(c, 'image/png', 1.0);
            results.push({
              name: `${baseName || 'image'}-p${p}-img-${String(counter).padStart(3, '0')}.png`,
              bytes: pngBytes,
              mime: 'image/png'
            });
          } catch (_) {}
        }
        await safeCleanupPage(pg);
        if (onProgress) onProgress((idx + 1) / pages.length, `Scanning images page ${idx + 1}/${pages.length}…`);
      }
    } finally {
      zeroCanvas(c);
      await safeDestroyDoc(doc);
    }
    return results;
  }

  /**
   * Configurable DPI rendering of PDF pages (72 / 150 / 300 DPI)
   */
  async function renderPagesToImages(pdfDoc, pageIndices, opts = {}, onProgress, signal) {
    const dpi = Number(opts.dpi) || 216;
    const scale = dpi / 72;
    const isPng = opts.fmt === 'png';
    const mime = isPng ? 'image/png' : 'image/jpeg';
    const ext = isPng ? 'png' : 'jpg';
    const baseName = opts.baseName || 'page';
    const total = pageIndices.length;
    const out = new Array(total);
    if (!total) return out;
    const workerCount = Math.min(3, total);
    const pool = Array.from({ length: workerCount }, () => {
      const c = document.createElement('canvas');
      return { c, ctx: c.getContext('2d', { alpha: false }) };
    });
    let nextIdx = 0;
    let done = 0;

    try {
      const runWorker = async (slot) => {
        const { c, ctx } = slot;
        while (nextIdx < total) {
          checkAborted(signal);
          const idx = nextIdx++;
          const pageIdx = pageIndices[idx];
          const pg = await pdfDoc.getPage(pageIdx + 1);
          try {
            const vp = pg.getViewport({ scale });
            c.width = Math.max(1, Math.round(vp.width));
            c.height = Math.max(1, Math.round(vp.height));
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, c.width, c.height);
            await pg.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise;
            const bytes = await renderCanvasToBlob(c, mime, isPng ? 1.0 : 0.92);
            out[idx] = {
              name: `${baseName}-page-${pageIdx + 1}.${ext}`,
              bytes,
              mime
            };
          } finally {
            await safeCleanupPage(pg);
          }
          done++;
          if (onProgress) onProgress(done / total, `Rendering ${done}/${total} (${dpi} DPI)…`);
        }
      };
      await Promise.all(pool.map(runWorker));
    } finally {
      pool.forEach(({ c }) => zeroCanvas(c));
    }
    return out;
  }

  window.PK_ENGINES = {
    copyBytes,
    zeroCanvas,
    safeCleanupPage,
    safeDestroyDoc,
    openPdfJsDoc,
    structuralCompressPdf,
    unlockPdfStrict,
    protectPdfClean,
    repairPdfVerified,
    inspectMetadata,
    applyMetadata,
    calcWatermarkDrawCoords,
    trimSignatureCanvas,
    getSavedSignatures,
    saveSignatureDataUrl,
    deleteSavedSignature,
    extractEmbeddedImages,
    renderPagesToImages
  };
})();
