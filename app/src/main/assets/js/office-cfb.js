/* Pixel Page Offline OLE2/CFB (.doc / .ppt) + OOXML Metadata & Safe Editing Engine */
(function () {
  'use strict';

  const CFB_MAGIC = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

  function isCfb(u8) {
    if (!u8 || u8.length < 512) return false;
    for (let i = 0; i < 8; i++) if (u8[i] !== CFB_MAGIC[i]) return false;
    return true;
  }

  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function i32(b, o) { return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24); }

  function decodeUtf16Le(u8, start, end) {
    let out = '';
    for (let i = start; i + 1 < end; i += 2) {
      out += String.fromCharCode(u8[i] | (u8[i + 1] << 8));
    }
    return out;
  }

  const CP1252_EXTRA = [
    0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021,
    0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F,
    0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
    0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178
  ];

  function decodeCp1252(u8, start, end) {
    let out = '';
    for (let i = start; i < end; i++) {
      const c = u8[i];
      if (c >= 0x80 && c <= 0x9F) out += String.fromCharCode(CP1252_EXTRA[c - 0x80]);
      else out += String.fromCharCode(c);
    }
    return out;
  }

  function parseCfb(u8) {
    if (!isCfb(u8)) throw new Error('Not a valid binary Office (OLE2) file');
    const secShift = u16(u8, 30);
    const secSize = 1 << (secShift >= 9 && secShift <= 16 ? secShift : 9);
    const miniSecShift = u16(u8, 32);
    const miniSecSize = 1 << (miniSecShift >= 4 && miniSecShift <= 12 ? miniSecShift : 6);
    const dirStartSec = u32(u8, 48);
    const miniCutoff = u32(u8, 56) || 4096;
    const miniFatStart = u32(u8, 60);
    const difatStart = u32(u8, 68);
    const ENDOFCHAIN = 0xFFFFFFFE;
    const FREESECT = 0xFFFFFFFF;

    const readSector = (sid) => {
      const off = (sid + 1) * secSize;
      if (off < 0 || off >= u8.length) return new Uint8Array(0);
      return u8.subarray(off, Math.min(u8.length, off + secSize));
    };

    const fatSectors = [];
    for (let i = 0; i < 109; i++) {
      const s = u32(u8, 76 + i * 4);
      if (s < 0xFFFFFFFA) fatSectors.push(s);
    }
    let curDifat = difatStart;
    let guard = 0;
    while (curDifat < 0xFFFFFFFA && guard++ < 256) {
      const ds = readSector(curDifat);
      if (ds.length < 4) break;
      const entries = (secSize >>> 2) - 1;
      for (let i = 0; i < entries; i++) {
        const s = u32(ds, i * 4);
        if (s < 0xFFFFFFFA) fatSectors.push(s);
      }
      curDifat = u32(ds, entries * 4);
    }

    const fat = new Uint32Array(fatSectors.length * (secSize >>> 2));
    for (let i = 0; i < fatSectors.length; i++) {
      const s = readSector(fatSectors[i]);
      const perSec = secSize >>> 2;
      for (let j = 0; j < perSec && j * 4 + 3 < s.length; j++) {
        fat[i * perSec + j] = u32(s, j * 4);
      }
    }

    const readChain = (startSec, maxBytes) => {
      if (startSec >= 0xFFFFFFFA) return new Uint8Array(0);
      const chunks = [];
      const seen = new Set();
      let s = startSec;
      let total = 0;
      while (s < 0xFFFFFFFA && !seen.has(s) && s !== ENDOFCHAIN && s !== FREESECT) {
        seen.add(s);
        const buf = readSector(s);
        if (!buf.length) break;
        chunks.push(buf);
        total += buf.length;
        if (maxBytes && total >= maxBytes) break;
        s = s < fat.length ? fat[s] : ENDOFCHAIN;
      }
      const out = new Uint8Array(maxBytes ? Math.min(total, maxBytes) : total);
      let off = 0;
      for (const c of chunks) {
        const take = Math.min(c.length, out.length - off);
        if (take <= 0) break;
        out.set(c.subarray(0, take), off);
        off += take;
      }
      return out;
    };

    const dirBytes = readChain(dirStartSec);
    const entries = [];
    for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
      const nameLen = u16(dirBytes, off + 64);
      const objType = dirBytes[off + 66];
      if (objType === 0 || nameLen < 2) continue;
      const endName = Math.min(off + 64, off + Math.max(0, nameLen - 2));
      const name = decodeUtf16Le(dirBytes, off, endName).replace(/\u0000+$/g, '');
      const startSec = u32(dirBytes, off + 116);
      const sizeLow = u32(dirBytes, off + 120);
      entries.push({ name, objType, startSec, size: sizeLow });
    }

    const root = entries[0];
    const miniStream = root && root.objType === 5 ? readChain(root.startSec, root.size || undefined) : new Uint8Array(0);
    const miniFatRaw = readChain(miniFatStart);
    const miniFat = new Uint32Array(miniFatRaw.length >>> 2);
    for (let i = 0; i < miniFat.length; i++) miniFat[i] = u32(miniFatRaw, i * 4);

    const readMini = (startSec, size) => {
      const out = new Uint8Array(size);
      const seen = new Set();
      let s = startSec;
      let off = 0;
      while (s < 0xFFFFFFFA && !seen.has(s) && off < size) {
        seen.add(s);
        const srcOff = s * miniSecSize;
        if (srcOff >= miniStream.length) break;
        const take = Math.min(miniSecSize, size - off, miniStream.length - srcOff);
        out.set(miniStream.subarray(srcOff, srcOff + take), off);
        off += take;
        s = s < miniFat.length ? miniFat[s] : ENDOFCHAIN;
      }
      return out;
    };

    const streams = {};
    for (const ent of entries) {
      if (ent.objType === 2 && ent.size > 0 && ent.name) {
        streams[ent.name] = ent.size < miniCutoff && miniStream.length
          ? readMini(ent.startSec, ent.size)
          : readChain(ent.startSec, ent.size);
      }
    }
    return { entries, streams };
  }

  /* ==================== Legacy Binary .PPT Parser (UserEdit + Escher Shapes/Images + Text) ==================== */
  function extractCfbPicturesImages(picBuf) {
    // Parse PowerPoint "Pictures" stream (OfficeArt BLIP records: 0xF018..0xF029) + JPEG/PNG scan fallback
    const imgs = [];
    if (!picBuf || picBuf.length < 16) return imgs;
    let off = 0;
    while (off + 8 <= picBuf.length) {
      const verInst = u16(picBuf, off);
      const recType = u16(picBuf, off + 2);
      const recLen = u32(picBuf, off + 4);
      const bodyOff = off + 8;
      if (recLen === 0 || bodyOff + recLen > picBuf.length) break;
      if (recType >= 0xF018 && recType <= 0xF029) {
        const inst = verInst >> 4;
        // BLIP header: 16B UID (+ optional 16B second UID if inst^sig == 1) + 1B tag
        let hdr = 17;
        if (recType === 0xF01D) hdr = (inst === 0x46B || inst === 0x6E3) ? 33 : 17; // JPEG
        else if (recType === 0xF01E) hdr = inst === 0x6E1 ? 33 : 17; // PNG
        else if (recType === 0xF01F) hdr = inst === 0x7A9 ? 33 : 17; // DIB
        else if (recType === 0xF01A || recType === 0xF01B) hdr = 50; // EMF/WMF
        const start = Math.min(bodyOff + recLen, bodyOff + hdr);
        const bytes = picBuf.slice(start, bodyOff + recLen);
        let mime = '';
        if (recType === 0xF01D || (bytes[0] === 0xFF && bytes[1] === 0xD8)) mime = 'image/jpeg';
        else if (recType === 0xF01E || (bytes[0] === 0x89 && bytes[1] === 0x50)) mime = 'image/png';
        if (mime && bytes.length > 32) {
          imgs.push({ bytes, mime, offset: off });
        } else {
          imgs.push(null);
        }
      }
      off = bodyOff + recLen;
    }
    if (!imgs.some(Boolean)) {
      // Raw PNG / JPEG signature scan inside stream
      for (let i = 0; i + 16 < picBuf.length; i++) {
        if (picBuf[i] === 0x89 && picBuf[i + 1] === 0x50 && picBuf[i + 2] === 0x4E && picBuf[i + 3] === 0x47) {
          let end = picBuf.length;
          for (let j = i + 8; j + 8 <= picBuf.length; j++) {
            if (picBuf[j] === 0x49 && picBuf[j + 1] === 0x45 && picBuf[j + 2] === 0x4E && picBuf[j + 3] === 0x44) {
              end = Math.min(picBuf.length, j + 8);
              break;
            }
          }
          imgs.push({ bytes: picBuf.slice(i, end), mime: 'image/png', offset: i });
          i = end;
        } else if (picBuf[i] === 0xFF && picBuf[i + 1] === 0xD8 && picBuf[i + 2] === 0xFF) {
          let end = picBuf.length;
          for (let j = i + 4; j + 1 < picBuf.length; j++) {
            if (picBuf[j] === 0xFF && picBuf[j + 1] === 0xD9) {
              end = j + 2;
              break;
            }
          }
          if (end - i > 64) imgs.push({ bytes: picBuf.slice(i, end), mime: 'image/jpeg', offset: i });
          i = end;
        }
      }
    }
    return imgs;
  }

  function decodeEscherRgb(val) {
    const flag = (val >>> 24) & 0xFF;
    if (flag === 0xFE || flag === 0x08) return null; // index / none
    const r = val & 0xFF;
    const g = (val >>> 8) & 0xFF;
    const b = (val >>> 16) & 0xFF;
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  async function parseLegacyPpt(bytes) {
    const cfb = parseCfb(bytes);
    const pptBuf = cfb.streams['PowerPoint Document'];
    if (!pptBuf || !pptBuf.length) {
      throw new Error('Could not locate PowerPoint Document stream');
    }
    const rawPics = extractCfbPicturesImages(cfb.streams['Pictures']);
    const bms = [];
    for (const im of rawPics) {
      if (!im) { bms.push(null); continue; }
      try {
        const bm = await createImageBitmap(new Blob([im.bytes], { type: im.mime }));
        bms.push({ bm, src: { bytes: im.bytes, ext: im.mime === 'image/png' ? 'png' : 'jpg' } });
      } catch (_) {
        bms.push(null);
      }
    }

    // Parse SlideSize & Text + Shapes across containers
    let slideW = 720, slideH = 405;
    const docListSlides = [];
    const docListNotes = [];
    const richSlides = []; // from RT_Slide (1006)
    const richNotes = [];  // from RT_Notes (1008)

    function parseFopt(buf, start, end, count) {
      const props = {};
      let p = start;
      for (let i = 0; i < count && p + 6 <= end; i++) {
        const pid = u16(buf, p);
        const val = u32(buf, p + 2);
        props[pid & 0x3FFF] = val;
        p += 6;
      }
      return props;
    }

    function parseSpContainer(buf, start, end, outShapes) {
      let off = start;
      let anchor = null;
      let fill = null;
      let line = null;
      let pib = null;
      const texts = [];
      let isGroup = false;
      while (off + 8 <= end) {
        const vi = u16(buf, off);
        const rt = u16(buf, off + 2);
        const rl = u32(buf, off + 4);
        const ps = off + 8;
        const pe = Math.min(end, ps + rl);
        if (rt === 0xF009) isGroup = true;
        else if (rt === 0xF00B || rt === 0xF122) { // OfficeArtFOPT
          const pr = parseFopt(buf, ps, pe, vi >> 4);
          if (pr[0x0181] !== undefined) fill = decodeEscherRgb(pr[0x0181]);
          if (pr[0x01C0] !== undefined) line = decodeEscherRgb(pr[0x01C0]);
          if (pr[0x01BF] !== undefined && !(pr[0x01BF] & 0x10)) fill = null;
          if (pr[0x01FF] !== undefined && !(pr[0x01FF] & 0x08)) line = null;
          if (pr[0x0104] !== undefined && pr[0x0104] > 0) pib = pr[0x0104] - 1;
        } else if (rt === 0xF010 && rl >= 8) { // ClientAnchor (top, left, right, bottom in master units 576/in = 8/pt)
          let top, left, right, bottom;
          if (rl >= 16) {
            top = i32(buf, ps) / 8; left = i32(buf, ps + 4) / 8;
            right = i32(buf, ps + 8) / 8; bottom = i32(buf, ps + 12) / 8;
          } else {
            top = u16(buf, ps) / 8; left = u16(buf, ps + 2) / 8;
            right = u16(buf, ps + 4) / 8; bottom = u16(buf, ps + 6) / 8;
          }
          anchor = { x: left, y: top, w: Math.max(4, right - left), h: Math.max(4, bottom - top) };
        } else if (rt === 0xF00D) { // OfficeArtClientTextbox
          let p2 = ps;
          while (p2 + 8 <= pe) {
            const vi2 = u16(buf, p2), rt2 = u16(buf, p2 + 2), rl2 = u32(buf, p2 + 4);
            const ps2 = p2 + 8, pe2 = Math.min(pe, ps2 + rl2);
            if (rt2 === 4000) {
              const s = decodeUtf16Le(buf, ps2, pe2).replace(/\r/g, '\n').replace(/[\x00-\x08\x0b-\x1f]/g, '').trim();
              if (s) texts.push(s);
            } else if (rt2 === 4008) {
              const s = decodeCp1252(buf, ps2, pe2).replace(/\r/g, '\n').replace(/[\x00-\x08\x0b-\x1f]/g, '').trim();
              if (s) texts.push(s);
            }
            p2 = pe2;
            if (rl2 === 0 && p2 === ps2) break;
          }
        }
        off = pe;
        if (rl === 0 && off === ps) break;
      }
      if (!isGroup && (anchor || texts.length || pib !== null || fill)) {
        outShapes.push({ anchor, fill, line, pib, texts });
      }
    }

    function walkEscherDg(buf, start, end, shapes) {
      let off = start;
      while (off + 8 <= end) {
        const vi = u16(buf, off), rt = u16(buf, off + 2), rl = u32(buf, off + 4);
        const ps = off + 8, pe = Math.min(end, ps + rl);
        if (rt === 0xF004) parseSpContainer(buf, ps, pe, shapes);
        else if ((vi & 0x0F) === 0x0F) walkEscherDg(buf, ps, pe, shapes);
        off = pe;
        if (rl === 0 && off === ps) break;
      }
    }

    let curKind = -1, curBucket = null, curTexts = [];
    function flushListBucket() {
      if (curBucket && curTexts.length) curBucket.texts.push(...curTexts);
      curTexts = [];
    }

    function walkRecords(buf, start, end, depth) {
      let off = start;
      while (off + 8 <= end && depth < 14) {
        const verInst = u16(buf, off);
        const recType = u16(buf, off + 2);
        const recLen = u32(buf, off + 4);
        const ver = verInst & 0x0F;
        const inst = verInst >> 4;
        const ps = off + 8;
        const pe = Math.min(end, ps + recLen);

        if (recType === 1001 && recLen >= 16) { // DocumentAtom slide size (master units = 576/in = 8/pt)
          const sw = i32(buf, ps) / 8, sh = i32(buf, ps + 4) / 8;
          if (sw > 100 && sw < 4000 && sh > 100 && sh < 4000) {
            slideW = sw;
            slideH = sh;
          }
        } else if (recType === 1000) { // Document container (resets when incremental saves appear -> latest Document wins!)
          docListSlides.length = 0;
          docListNotes.length = 0;
          walkRecords(buf, ps, pe, depth + 1);
        } else if (recType === 4080) { // RT_SlideListWithText
          flushListBucket();
          curKind = inst;
          if (curKind === 0 || curKind === 2) {
            curBucket = { texts: [] };
            if (curKind === 0) docListSlides.push(curBucket);
            else docListNotes.push(curBucket);
          } else curBucket = null;
          walkRecords(buf, ps, pe, depth + 1);
          flushListBucket();
          curKind = -1;
          curBucket = null;
        } else if (recType === 1011) {
          if (curKind === 0 || curKind === 2) {
            flushListBucket();
            if (!curBucket || curBucket.texts.length) {
              curBucket = { texts: [] };
              if (curKind === 0) docListSlides.push(curBucket);
              else docListNotes.push(curBucket);
            }
          }
        } else if (recType === 4000) {
          const txt = decodeUtf16Le(buf, ps, pe).replace(/\r/g, '\n').replace(/[\x00-\x08\x0b-\x1f]/g, '').trim();
          if (txt && (curKind === 0 || curKind === 2)) curTexts.push(txt);
        } else if (recType === 4008) {
          const txt = decodeCp1252(buf, ps, pe).replace(/\r/g, '\n').replace(/[\x00-\x08\x0b-\x1f]/g, '').trim();
          if (txt && (curKind === 0 || curKind === 2)) curTexts.push(txt);
        } else if (recType === 1006 || recType === 1008) { // RT_Slide or RT_Notes container
          const shapes = [];
          walkEscherDg(buf, ps, pe, shapes);
          const item = { shapes, texts: shapes.flatMap((s) => s.texts) };
          if (recType === 1006) richSlides.push(item);
          else richNotes.push(item);
        } else if (ver === 0x0F) {
          walkRecords(buf, ps, pe, depth + 1);
        }

        off = pe;
        if (recLen === 0 && off === ps) break;
      }
    }

    walkRecords(pptBuf, 0, pptBuf.length, 0);

    const W = slideW || 720;
    const H = slideH || 405;
    const mc = document.createElement('canvas').getContext('2d');
    const measureW = (font, s) => { mc.font = font; return mc.measureText(s).width; };
    const fontCss = (sz, b) => `${b ? '700 ' : ''}${sz}px 'Liberation Sans',Arial,sans-serif`;
    const wrap = (text, font, maxW) => {
      const lines = [];
      for (const p of String(text || '').split(/\r?\n/)) {
        const words = p.trim().split(/(\s+)/);
        let cur = '';
        for (const w of words) {
          const cand = cur + w;
          if (cur && measureW(font, cand) > maxW && !/^\s+$/.test(w)) {
            lines.push(cur.trimEnd());
            cur = w.trimStart();
          } else cur = cand;
        }
        if (cur.trim()) lines.push(cur.trimEnd());
      }
      return lines;
    };

    const cleanDocList = docListSlides.filter((s) => s.texts && s.texts.some((t) => t.trim()));
    const useRich = richSlides.filter((s) => s.shapes.some((sh) => sh.anchor || sh.texts.length || sh.pib !== null));
    const slideCount = Math.max(cleanDocList.length, useRich.length, 1);
    const pages = [];
    const slideTextsOut = [];
    const notesOut = [];

    for (let idx = 0; idx < slideCount; idx++) {
      const rich = useRich[idx] || null;
      const docS = cleanDocList[idx] || null;
      const ops = [{ t: 'r', x: 0, y: 0, w: W, h: H, f: '#ffffff' }];
      let hasPositioned = false;

      if (rich && rich.shapes.length) {
        for (const sh of rich.shapes) {
          const a = sh.anchor;
          if (!a) continue;
          hasPositioned = true;
          if (sh.fill || sh.line) {
            ops.push({
              t: 'shape', kind: 'rect', x: a.x, y: a.y, w: a.w, h: a.h,
              fill: sh.fill ? { t: 's', c: sh.fill, a: 1 } : null,
              line: sh.line ? { c: sh.line, a: 1, w: 1 } : null
            });
          }
          if (sh.pib !== null && bms[sh.pib]) {
            const bi = bms[sh.pib];
            ops.push({ t: 'im', bm: bi.bm, src: bi.src, x: a.x, y: a.y, w: a.w, h: a.h });
          }
          if (sh.texts.length) {
            const isFirst = ops.filter((o) => o.t === 'tx').length === 0;
            const sz = Math.max(10, Math.min(isFirst ? 26 : 16, a.h * 0.25));
            const font = fontCss(sz, isFirst);
            let ty = a.y + sz + 6;
            for (const tx of sh.texts) {
              for (const ln of wrap(tx, font, Math.max(40, a.w - 14))) {
                if (ty > a.y + a.h - 4) break;
                ops.push({ t: 'tx', x: a.x + 7, y: ty, s: ln, font, color: '#0f172a', sz, w: measureW(font, ln) });
                ty += sz * 1.32;
              }
            }
          }
        }
      }

      const texts = (docS && docS.texts.length ? docS.texts : (rich ? rich.texts : []));
      if (!hasPositioned || (texts.length && ops.filter((o) => o.t === 'tx').length === 0)) {
        ops.push({ t: 'r', x: 0, y: 0, w: W, h: 6, f: '#2f6bff' });
        let y = 52;
        const bodyTexts = texts.length ? texts : [`Slide ${idx + 1}`];
        for (let ti = 0; ti < bodyTexts.length; ti++) {
          const isTitle = ti === 0;
          const sz = isTitle ? 24 : 15;
          const font = fontCss(sz, isTitle);
          const color = isTitle ? '#0f172a' : '#334155';
          for (const ln of wrap(bodyTexts[ti], font, W - 88)) {
            if (y > H - 30) break;
            ops.push({ t: 'tx', x: 44, y, s: ln, font, color, sz, w: measureW(font, ln) });
            y += sz * 1.38;
          }
          y += isTitle ? 16 : 8;
          if (isTitle) {
            ops.push({ t: 'l', x1: 44, y1: y - 10, x2: W - 44, y2: y - 10, c: '#cbd5e1', w: 1 });
            y += 8;
          }
        }
      }

      ops.push({ t: 'tx', x: W - 48, y: H - 16, s: `${idx + 1}`, font: fontCss(10, false), color: '#64748b', sz: 10, w: 20 });
      const noteTxt = (docListNotes[idx] && docListNotes[idx].texts.join('\n')) || (richNotes[idx] && richNotes[idx].texts.join('\n')) || '';
      const slideTxt = texts.join('\n');
      slideTextsOut.push(slideTxt);
      notesOut.push(noteTxt);
      pages.push({ w: W, h: H, ops, backs: [], bg: '#ffffff', img: bms.some(Boolean), notes: noteTxt });
    }

    return { pages, notes: notesOut, slideTexts: slideTextsOut };
  }

  /* ==================== Legacy Binary .DOC Parser (Paragraphs, Tables, Page Breaks & Images) ==================== */
  function extractBinaryDocEmbeddedImages(cfb) {
    const imgs = [];
    const streams = [cfb.streams['Data'], cfb.streams['Pictures'], cfb.streams['WordDocument']].filter(Boolean);
    for (const buf of streams) {
      for (let i = 0; i + 32 < buf.length; i++) {
        if (buf[i] === 0x89 && buf[i + 1] === 0x50 && buf[i + 2] === 0x4E && buf[i + 3] === 0x47) {
          let end = Math.min(buf.length, i + 2 * 1024 * 1024);
          for (let j = i + 8; j + 8 <= end; j++) {
            if (buf[j] === 0x49 && buf[j + 1] === 0x45 && buf[j + 2] === 0x4E && buf[j + 3] === 0x44) {
              end = Math.min(buf.length, j + 8);
              break;
            }
          }
          if (end - i > 64) imgs.push({ bytes: buf.slice(i, end), mime: 'image/png', ext: 'png' });
          i = end;
        } else if (buf[i] === 0xFF && buf[i + 1] === 0xD8 && buf[i + 2] === 0xFF) {
          let end = Math.min(buf.length, i + 2 * 1024 * 1024);
          for (let j = i + 4; j + 1 < end; j++) {
            if (buf[j] === 0xFF && buf[j + 1] === 0xD9) {
              end = j + 2;
              break;
            }
          }
          if (end - i > 128) imgs.push({ bytes: buf.slice(i, end), mime: 'image/jpeg', ext: 'jpg' });
          i = end;
        }
        if (imgs.length >= 24) break;
      }
      if (imgs.length >= 24) break;
    }
    return imgs;
  }

  function extractRawDocStream(bytes) {
    const cfb = parseCfb(bytes);
    const wd = cfb.streams['WordDocument'];
    if (!wd || wd.length < 512) throw new Error('Invalid WordDocument binary stream');
    const flags = u16(wd, 0x000A);
    const tblName = (flags & 0x0200) ? '1Table' : '0Table';
    const tbl = cfb.streams[tblName] || cfb.streams['1Table'] || cfb.streams['0Table'];
    const ccpText = wd.length >= 0x50 ? i32(wd, 0x004C) : 0;

    let rawText = '';
    if (tbl && wd.length >= 0x1A8) {
      const fcClx = u32(wd, 0x01A2);
      const lcbClx = u32(wd, 0x01A6);
      if (lcbClx > 0 && fcClx + lcbClx <= tbl.length) {
        let p = fcClx;
        const endClx = fcClx + lcbClx;
        while (p < endClx && tbl[p] === 1) {
          const cbGrpprl = u16(tbl, p + 1);
          p += 3 + cbGrpprl;
        }
        if (p < endClx && tbl[p] === 2) {
          const lcb = u32(tbl, p + 1);
          const plStart = p + 5;
          const plEnd = Math.min(endClx, plStart + lcb);
          const n = Math.floor((plEnd - plStart - 4) / 12);
          const outParts = [];
          for (let i = 0; i < n; i++) {
            const cp0 = u32(tbl, plStart + i * 4);
            const cp1 = u32(tbl, plStart + (i + 1) * 4);
            const charCount = cp1 - cp0;
            if (charCount <= 0 || charCount > 5000000) continue;
            const pcdOff = plStart + (n + 1) * 4 + i * 8;
            if (pcdOff + 6 > plEnd) break;
            const fc = u32(tbl, pcdOff + 2);
            const compressed = (fc & 0x40000000) !== 0;
            const realOff = compressed ? ((fc & 0x3FFFFFFF) >>> 1) : (fc & 0x3FFFFFFF);
            if (realOff >= wd.length) continue;
            if (compressed) {
              const end = Math.min(wd.length, realOff + charCount);
              outParts.push(decodeCp1252(wd, realOff, end));
            } else {
              const end = Math.min(wd.length, realOff + charCount * 2);
              outParts.push(decodeUtf16Le(wd, realOff, end));
            }
          }
          rawText = outParts.join('');
          if (ccpText > 0 && rawText.length > ccpText) rawText = rawText.slice(0, ccpText);
        }
      }
    }
    if (!rawText) rawText = decodeCp1252(wd, 0x200, wd.length);
    rawText = rawText.replace(/\x13[^\x14\x15]*(\x14)?/g, '').replace(/\x15/g, '');
    return { cfb, rawText };
  }

  function parseLegacyDocText(bytes) {
    const { rawText } = extractRawDocStream(bytes);
    const normalized = rawText.replace(/\x07+/g, '  |  ').replace(/\x0b/g, '\n');
    const paras = normalized
      .split(/[\r\n\x0c]+/)
      .map((s) => s.replace(/[\x00-\x08\x0e-\x1f]/g, '').trim())
      .filter(Boolean);
    return paras.join('\n\n');
  }

  async function paginateStructuredDocBlocks(blocks, images, prog) {
    const W = 595, H = 842, ML = 54, MR = 54, MT = 56, MB = 56;
    const CW = W - ML - MR;
    const mc = document.createElement('canvas').getContext('2d');
    const measure = (f, s) => { mc.font = f; return mc.measureText(s).width; };
    const fontBody = "11.5px 'Liberation Serif','Times New Roman',serif";
    const fontBold = "700 11.5px 'Liberation Sans',Arial,sans-serif";
    const fontHead = "700 14.5px 'Liberation Sans',Arial,sans-serif";
    const fontTbl = "10px 'Liberation Sans',Arial,sans-serif";
    const fontTblHdr = "700 10px 'Liberation Sans',Arial,sans-serif";
    const pages = [];
    let ops = [], backs = [], hasImg = false, y = MT;
    const newPg = () => {
      pages.push({ w: W, h: H, ops, backs, bg: '#ffffff', img: hasImg });
      ops = []; backs = []; hasImg = false; y = MT;
    };
    const wrap = (txt, f, mw2) => {
      const words = String(txt || '').split(/(\s+)/);
      const lines = []; let cur = '';
      for (const wd of words) {
        const cand = cur + wd;
        if (cur && measure(f, cand) > mw2 && !/^\s+$/.test(wd)) {
          lines.push(cur.trimEnd());
          cur = wd.trimStart();
        } else cur = cand;
      }
      if (cur.trim()) lines.push(cur.trimEnd());
      return lines;
    };

    let imgPtr = 0;
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if (b.kind === 'pb') {
        if (ops.length || backs.length) newPg();
        continue;
      }
      if (b.kind === 'img' && imgPtr < images.length) {
        const im = images[imgPtr++];
        if (!im || !im.bm) continue;
        const iw0 = im.bm.width || 300, ih0 = im.bm.height || 200;
        const sc = Math.min(1, CW / iw0, 260 / ih0);
        const w = iw0 * sc, h = ih0 * sc;
        if (y + h > H - MB && ops.length) newPg();
        ops.push({ t: 'im', bm: im.bm, src: im.src, x: ML, y, w, h });
        hasImg = true;
        y += h + 10;
        continue;
      }
      if (b.kind === 'tbl') {
        const rows = b.rows;
        const ncols = Math.max(1, ...rows.map((r) => r.length));
        const colW = CW / ncols;
        for (let ri = 0; ri < rows.length; ri++) {
          const row = rows[ri];
          const isHdr = ri === 0;
          const tf = isHdr ? fontTblHdr : fontTbl;
          const wrappedCells = row.map((cell) => wrap(cell, tf, Math.max(20, colW - 10)));
          const maxL = Math.max(1, ...wrappedCells.map((l) => l.length));
          const rowH = maxL * 14 + 8;
          if (y + rowH > H - MB && (ops.length || backs.length)) newPg();
          if (isHdr) backs.push({ t: 'r', x: ML, y, w: CW, h: rowH, f: '#eef2ff' });
          else if (ri % 2 === 1) backs.push({ t: 'r', x: ML, y, w: CW, h: rowH, f: '#f8fafc' });
          for (let ci = 0; ci < ncols; ci++) {
            const cx = ML + ci * colW;
            ops.push({ t: 'l', x1: cx, y1: y, x2: cx, y2: y + rowH, c: '#cbd5e1', w: 0.7 });
            const lines = wrappedCells[ci] || [];
            lines.forEach((ln, li) => {
              ops.push({ t: 'tx', x: cx + 5, y: y + 14 + li * 14, s: ln, font: tf, color: '#0f172a', sz: 10, w: measure(tf, ln) });
            });
          }
          ops.push({ t: 'l', x1: ML + CW, y1: y, x2: ML + CW, y2: y + rowH, c: '#cbd5e1', w: 0.7 });
          ops.push({ t: 'l', x1: ML, y1: y, x2: ML + CW, y2: y, c: '#cbd5e1', w: 0.7 });
          ops.push({ t: 'l', x1: ML, y1: y + rowH, x2: ML + CW, y2: y + rowH, c: '#cbd5e1', w: 0.7 });
          y += rowH;
        }
        y += 10;
        continue;
      }
      const clean = b.text;
      const isHead = b.heading;
      const sz = isHead ? 14.5 : 11.5;
      const font = isHead ? fontHead : fontBody;
      const color = isHead ? '#0f172a' : '#1e293b';
      const lh = sz * 1.45;
      const indX = b.list ? ML + 14 : ML;
      const lines = wrap(clean, font, Math.max(80, CW - (indX - ML)));
      for (const ln of lines) {
        if (y + lh > H - MB) newPg();
        ops.push({ t: 'tx', x: indX, y: y + sz, s: ln, font, color, sz, w: measure(font, ln) });
        y += lh;
      }
      y += isHead ? 8 : 9;
      if (bi % 40 === 39) await new Promise((r) => setTimeout(r, 0));
    }

    // Append any remaining embedded images not anchored inline
    while (imgPtr < images.length) {
      const im = images[imgPtr++];
      if (!im || !im.bm) continue;
      const iw0 = im.bm.width || 300, ih0 = im.bm.height || 200;
      const sc = Math.min(1, CW / iw0, 240 / ih0);
      const w = iw0 * sc, h = ih0 * sc;
      if (y + h > H - MB && ops.length) newPg();
      ops.push({ t: 'im', bm: im.bm, src: im.src, x: ML, y, w, h });
      hasImg = true;
      y += h + 10;
    }

    if (ops.length || backs.length || !pages.length) newPg();
    if (prog) prog(1);
    return pages;
  }

  function paginatePlainParagraphs(text) {
    const lines = String(text || '').split(/\n{2,}/).filter((x) => x.trim()).map((t) => ({
      kind: 'p',
      text: t.trim(),
      heading: t.trim().length < 72 && !/[.!?]$/.test(t.trim()) && !/\n/.test(t.trim())
    }));
    if (!lines.length) lines.push({ kind: 'p', text: '(Empty document)', heading: false });
    const W = 595, H = 842, ML = 54, MR = 54, MT = 56, MB = 56;
    const CW = W - ML - MR;
    const mc = document.createElement('canvas').getContext('2d');
    const measure = (f, s) => { mc.font = f; return mc.measureText(s).width; };
    const fontBody = "11.5px 'Liberation Serif','Times New Roman',serif";
    const fontHead = "700 14px 'Liberation Sans',Arial,sans-serif";
    const pages = [];
    let ops = [], y = MT;
    const newPg = () => { pages.push({ w: W, h: H, ops, backs: [], bg: '#ffffff', img: false }); ops = []; y = MT; };
    for (const b of lines) {
      const sz = b.heading ? 14 : 11.5, font = b.heading ? fontHead : fontBody, color = b.heading ? '#0f172a' : '#1e293b', lh = sz * 1.45;
      const words = b.text.split(/(\s+)/); const ls = []; let cur = '';
      for (const wd of words) {
        const cand = cur + wd;
        if (cur && measure(font, cand) > CW && !/^\s+$/.test(wd)) { ls.push(cur.trimEnd()); cur = wd.trimStart(); } else cur = cand;
      }
      if (cur.trim()) ls.push(cur.trimEnd());
      for (const ln of ls) { if (y + lh > H - MB) newPg(); ops.push({ t: 'tx', x: ML, y: y + sz, s: ln, font, color, sz, w: measure(font, ln) }); y += lh; }
      y += b.heading ? 8 : 10;
    }
    if (ops.length || !pages.length) newPg();
    return pages;
  }

  async function legacyDocPages(buf, prog) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8[0] === 0x50 && u8[1] === 0x4B && typeof window.docxPages === 'function') {
      return window.docxPages(u8, prog);
    }
    const head = new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(0, 64));
    if (head.trimStart().startsWith('{\\rtf') && window.SVG_ENGINE && window.SVG_ENGINE.parseRtfToText) {
      const txt = window.SVG_ENGINE.parseRtfToText(new TextDecoder('utf-8', { fatal: false }).decode(u8));
      const pgs = paginatePlainParagraphs(txt);
      if (prog) prog(1);
      return pgs;
    }
    if (/^\s*</.test(head)) {
      const doc = new DOMParser().parseFromString(new TextDecoder('utf-8', { fatal: false }).decode(u8), 'text/html');
      const txt = (doc.body && doc.body.innerText) || '';
      const pgs = paginatePlainParagraphs(txt);
      if (prog) prog(1);
      return pgs;
    }

    const { cfb, rawText } = extractRawDocStream(u8);
    if (cfb.streams['PowerPoint Document'] && !cfb.streams['WordDocument']) {
      return (await parseLegacyPpt(u8)).pages;
    }
    const rawImgs = extractBinaryDocEmbeddedImages(cfb);
    const images = [];
    for (const im of rawImgs) {
      try {
        const bm = await createImageBitmap(new Blob([im.bytes], { type: im.mime }));
        images.push({ bm, src: { bytes: im.bytes, ext: im.ext } });
      } catch (_) {}
    }

    // Build structured blocks preserving tables (\x07), page breaks (\x0c), headings, lists, and inline pictures (\x01)
    const blocks = [];
    let pendingRow = null;
    let pendingTbl = [];
    const flushTbl = () => {
      if (pendingTbl.length) {
        blocks.push({ kind: 'tbl', rows: pendingTbl });
        pendingTbl = [];
      }
    };
    const segments = rawText.split(/\r/);
    for (const seg of segments) {
      if (seg.includes('\x0c')) {
        flushTbl();
        const cleaned = seg.replace(/\x0c/g, '').replace(/[\x00-\x08\x0e-\x1f]/g, '').trim();
        if (cleaned) blocks.push({ kind: 'p', text: cleaned, heading: cleaned.length < 72 });
        blocks.push({ kind: 'pb' });
        continue;
      }
      if (seg.includes('\x07')) {
        // Binary Word tables use \x07 for cell end and \x07\x07 for row end (often without \r between rows)
        const rawRows = seg.split(/\x07\x07+/);
        for (let ri = 0; ri < rawRows.length; ri++) {
          const rowRaw = rawRows[ri];
          if (!rowRaw.trim()) continue;
          const cells = rowRaw.split('\x07').map((c) => c.replace(/[\x00-\x08\x0e-\x1f]/g, '').trim());
          while (cells.length && cells[cells.length - 1] === '') cells.pop();
          if (cells.length) {
            if (rawRows.length > 1 || seg.endsWith('\x07\x07')) {
              if (pendingRow) {
                pendingRow.push(...cells);
                pendingTbl.push(pendingRow);
                pendingRow = null;
              } else {
                pendingTbl.push(cells);
              }
            } else {
              pendingRow = (pendingRow || []).concat(cells);
            }
          }
        }
        continue;
      }
      if (pendingRow) { pendingTbl.push(pendingRow); pendingRow = null; }
      flushTbl();
      if (seg.includes('\x01') && seg.replace(/[\x01\s]/g, '').length === 0) {
        blocks.push({ kind: 'img' });
        continue;
      }
      const hasInlinePic = seg.includes('\x01');
      const clean = seg.replace(/\x0b/g, ' ').replace(/[\x00-\x08\x0e-\x1f]/g, '').trim();
      if (clean) {
        const isHead = clean.length < 72 && !/[.!?]$/.test(clean);
        const isList = /^([•\-\*◦▪]|\d+[.)])\s+/.test(clean);
        blocks.push({ kind: 'p', text: clean, heading: isHead && !isList, list: isList });
      }
      if (hasInlinePic) blocks.push({ kind: 'img' });
    }
    if (pendingRow) pendingTbl.push(pendingRow);
    flushTbl();
    if (!blocks.length) blocks.push({ kind: 'p', text: '(Empty document)', heading: false });
    return await paginateStructuredDocBlocks(blocks, images, prog);
  }

  async function legacyPptPages(buf, prog) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8[0] === 0x50 && u8[1] === 0x4B && typeof window.pptxPages === 'function') {
      return window.pptxPages(u8, prog);
    }
    const parsed = await parseLegacyPpt(u8);
    if (prog) prog(1);
    return parsed.pages;
  }

  /* ==================== OOXML Metadata, Speaker Notes, Outline & Editing ==================== */
  async function extractPptxDeckInfo(raw) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    if (isCfb(u8)) {
      const parsed = await parseLegacyPpt(u8);
      return {
        isBinary: true,
        slidePaths: parsed.pages.map((_, i) => `slide_${i + 1}`),
        notes: parsed.notes,
        slideTexts: parsed.slideTexts,
        titles: parsed.slideTexts.map((t, i) => (t.split(/\r?\n/)[0] || `Slide ${i + 1}`).slice(0, 80)),
        zip: null
      };
    }
    const z = await window.JSZip.loadAsync(u8);
    const zGet = (p) => {
      if (!p) return null;
      const np = String(p).replace(/^\/+/, '');
      let f = z.file(np);
      if (f) return f;
      const low = np.toLowerCase();
      for (const k of Object.keys(z.files)) if (!z.files[k].dir && k.toLowerCase() === low) return z.files[k];
      return null;
    };
    const xmlParse = (s) => new DOMParser().parseFromString(String(s || '').replace(/^\uFEFF/, ''), 'application/xml');
    const presXml = await zGet('ppt/presentation.xml')?.async('string');
    if (!presXml) throw new Error('Invalid PPTX archive');
    const presRel = await zGet('ppt/_rels/presentation.xml.rels')?.async('string');
    const pMap = {};
    const slideFallback = [];
    if (presRel) {
      for (const r of xmlParse(presRel).getElementsByTagName('*')) {
        if (r.localName === 'Relationship' && r.getAttribute('TargetMode') !== 'External') {
          let t = (r.getAttribute('Target') || '').replace(/\\/g, '/');
          t = t.startsWith('/') ? t.slice(1) : 'ppt/' + t.replace(/^\.\//, '');
          const id = r.getAttribute('Id');
          pMap[id] = t;
          if (/\/slide$/i.test(r.getAttribute('Type') || '')) slideFallback.push(t);
        }
      }
    }
    const presDoc = xmlParse(presXml);
    let slidePaths = [];
    for (const s of presDoc.getElementsByTagName('*')) {
      if (s.localName === 'sldId') {
        let rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        if (!rid) for (const at of s.attributes) if (at.localName === 'id' && pMap[at.value]) { rid = at.value; break; }
        if (rid && pMap[rid]) slidePaths.push(pMap[rid]);
      }
    }
    if (!slidePaths.length) slidePaths = slideFallback.sort();

    const notes = [];
    const slideTexts = [];
    const titles = [];

    for (let i = 0; i < slidePaths.length; i++) {
      const sp = slidePaths[i];
      const sXml = await zGet(sp)?.async('string');
      let txt = '';
      let firstLine = '';
      if (sXml) {
        const sDoc = xmlParse(sXml);
        const paras = [];
        for (const p of sDoc.getElementsByTagName('*')) {
          if (p.localName !== 'p') continue;
          let line = '';
          for (const t of p.getElementsByTagName('*')) {
            if (t.localName === 't') line += t.textContent || '';
          }
          if (line.trim()) paras.push(line.trim());
        }
        txt = paras.join('\n');
        firstLine = paras[0] || `Slide ${i + 1}`;
      }
      slideTexts.push(txt);
      titles.push(firstLine.slice(0, 80));

      // Resolve speaker notes via slide rels
      const dir = sp.slice(0, sp.lastIndexOf('/') + 1);
      const base = sp.slice(sp.lastIndexOf('/') + 1);
      const relStr = await zGet(`${dir}_rels/${base}.rels`)?.async('string');
      let noteStr = '';
      if (relStr) {
        const rDoc = xmlParse(relStr);
        for (const r of rDoc.getElementsByTagName('*')) {
          if (r.localName === 'Relationship' && /notesSlide/i.test(r.getAttribute('Type') || '')) {
            let np = (r.getAttribute('Target') || '').replace(/\\/g, '/');
            let notePath;
            if (np.startsWith('/')) notePath = np.slice(1);
            else {
              const parts = (dir + np).split('/');
              const stack = [];
              for (const pt of parts) {
                if (pt === '..') stack.pop();
                else if (pt && pt !== '.') stack.push(pt);
              }
              notePath = stack.join('/');
            }
            const noteXml = await zGet(notePath)?.async('string');
            if (noteXml) {
              const nDoc = xmlParse(noteXml);
              const npa = [];
              for (const p of nDoc.getElementsByTagName('*')) {
                if (p.localName !== 'p') continue;
                let line = '';
                for (const t of p.getElementsByTagName('*')) {
                  if (t.localName === 't' && !(t.parentElement && t.parentElement.parentElement && t.parentElement.parentElement.localName === 'fld')) {
                    line += t.textContent || '';
                  }
                }
                if (line.trim()) npa.push(line.trim());
              }
              noteStr = npa.join('\n');
            }
            break;
          }
        }
      }
      notes.push(noteStr);
    }

    return { isBinary: false, zip: z, slidePaths, notes, slideTexts, titles };
  }

  async function extractPptxSlideEditableBoxes(zip, slidePath) {
    const sXml = await zip.file(slidePath)?.async('string');
    if (!sXml) return [];
    const doc = new DOMParser().parseFromString(sXml, 'application/xml');
    const shapes = [...doc.getElementsByTagName('*')].filter((el) => el.localName === 'sp');
    const boxes = [];
    shapes.forEach((sp, sIdx) => {
      const txBody = [...sp.children].find((c) => c.localName === 'txBody');
      if (!txBody) return;
      const lines = [];
      for (const p of [...txBody.children].filter((c) => c.localName === 'p')) {
        let ln = '';
        for (const t of p.getElementsByTagName('*')) {
          if (t.localName === 't') ln += t.textContent || '';
        }
        lines.push(ln);
      }
      boxes.push({ shapeIdx: sIdx, text: lines.join('\n') });
    });
    return boxes;
  }

  async function applyPptxSlideEdits(raw, slidePath, boxEdits, newNote) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const z = await window.JSZip.loadAsync(raw);
    const sXml = await z.file(slidePath)?.async('string');
    if (sXml) {
      const doc = new DOMParser().parseFromString(sXml, 'application/xml');
      const shapes = [...doc.getElementsByTagName('*')].filter((el) => el.localName === 'sp');
      const aNs = 'http://schemas.openxmlformats.org/drawingml/2006/main';
      for (const edit of boxEdits) {
        const sp = shapes[edit.shapeIdx];
        if (!sp) continue;
        const txBody = [...sp.children].find((c) => c.localName === 'txBody');
        if (!txBody) continue;
        const existingParas = [...txBody.children].filter((c) => c.localName === 'p');
        const templateP = existingParas[0] || null;
        const templateR = templateP ? [...templateP.children].find((c) => c.localName === 'r') : null;
        const pPrProto = templateP ? [...templateP.children].find((c) => c.localName === 'pPr')?.cloneNode(true) : null;
        const rPrProto = templateR ? [...templateR.children].find((c) => c.localName === 'rPr')?.cloneNode(true) : null;
        existingParas.forEach((p) => p.remove());
        const newLines = String(edit.text || '').split(/\r?\n/);
        for (const ln of newLines) {
          const p = doc.createElementNS(aNs, 'a:p');
          if (pPrProto) p.appendChild(pPrProto.cloneNode(true));
          const r = doc.createElementNS(aNs, 'a:r');
          if (rPrProto) r.appendChild(rPrProto.cloneNode(true));
          const t = doc.createElementNS(aNs, 'a:t');
          t.textContent = ln;
          r.appendChild(t);
          p.appendChild(r);
          txBody.appendChild(p);
        }
      }
      z.file(slidePath, new XMLSerializer().serializeToString(doc));
    }

    if (typeof newNote === 'string') {
      const dir = slidePath.slice(0, slidePath.lastIndexOf('/') + 1);
      const base = slidePath.slice(slidePath.lastIndexOf('/') + 1);
      const relStr = await z.file(`${dir}_rels/${base}.rels`)?.async('string');
      if (relStr) {
        const rDoc = new DOMParser().parseFromString(relStr, 'application/xml');
        for (const r of rDoc.getElementsByTagName('*')) {
          if (r.localName === 'Relationship' && /notesSlide/i.test(r.getAttribute('Type') || '')) {
            const parts = (dir + (r.getAttribute('Target') || '')).split('/');
            const stack = [];
            for (const pt of parts) {
              if (pt === '..') stack.pop();
              else if (pt && pt !== '.') stack.push(pt);
            }
            const notePath = stack.join('/');
            const nXml = await z.file(notePath)?.async('string');
            if (nXml) {
              const nDoc = new DOMParser().parseFromString(nXml, 'application/xml');
              const spList = [...nDoc.getElementsByTagName('*')].filter((el) => el.localName === 'sp');
              const bodySp = spList.find((sp) => {
                const ph = sp.getElementsByTagName('*');
                for (const x of ph) if (x.localName === 'ph' && x.getAttribute('type') === 'body') return true;
                return false;
              }) || spList[1] || spList[0];
              if (bodySp) {
                const txBody = [...bodySp.children].find((c) => c.localName === 'txBody');
                if (txBody) {
                  const aNs = 'http://schemas.openxmlformats.org/drawingml/2006/main';
                  [...txBody.children].filter((c) => c.localName === 'p').forEach((p) => p.remove());
                  for (const ln of newNote.split(/\r?\n/)) {
                    const p = nDoc.createElementNS(aNs, 'a:p');
                    const rEl = nDoc.createElementNS(aNs, 'a:r');
                    const t = nDoc.createElementNS(aNs, 'a:t');
                    t.textContent = ln;
                    rEl.appendChild(t);
                    p.appendChild(rEl);
                    txBody.appendChild(p);
                  }
                  z.file(notePath, new XMLSerializer().serializeToString(nDoc));
                }
              }
            }
            break;
          }
        }
      }
    }
    return z.generateAsync({ type: 'uint8array' });
  }

  async function extractDocxInfo(raw) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    if (isCfb(u8)) {
      const txt = parseLegacyDocText(u8);
      const paras = txt.split(/\n{2,}/).filter((x) => x.trim()).map((t, i) => ({
        idx: i,
        text: t,
        heading: t.length < 72 && !/[.!?]$/.test(t)
      }));
      return { isBinary: true, paragraphs: paras, fullText: txt };
    }
    const z = await window.JSZip.loadAsync(u8);
    let docFile = z.file('word/document.xml');
    if (!docFile) {
      for (const k of Object.keys(z.files)) {
        if (!z.files[k].dir && /^word\/document.*\.xml$/i.test(k)) { docFile = z.files[k]; break; }
      }
    }
    const xmlStr = await docFile?.async('string');
    if (!xmlStr) throw new Error('Invalid DOCX archive');
    const doc = new DOMParser().parseFromString(String(xmlStr).replace(/^\uFEFF/, ''), 'application/xml');
    const body = [...doc.documentElement.children].find((c) => c.localName === 'body');
    const paras = [];
    let idx = 0;
    const collectP = (p) => {
      let text = '';
      for (const n of p.getElementsByTagName('*')) {
        if (n.localName === 't' || n.localName === 'delText') text += n.textContent || '';
        else if (n.localName === 'tab') text += '\t';
        else if (n.localName === 'br') text += '\n';
      }
      const pPr = [...p.children].find((c) => c.localName === 'pPr');
      const pStyle = pPr ? [...pPr.children].find((c) => c.localName === 'pStyle')?.getAttribute('w:val') || '' : '';
      const heading = /^Heading|Title|Subtitle|H[1-6]/i.test(pStyle);
      const cleanTxt = text.trim();
      if (cleanTxt) paras.push({ idx, pIdx: idx, text: cleanTxt, heading, style: pStyle });
      idx++;
    };
    if (body) {
      for (const c of body.getElementsByTagName('*')) {
        if (c.localName === 'p') collectP(c);
      }
    }
    return { isBinary: false, zip: z, paragraphs: paras, fullText: paras.map((p) => p.text).join('\n\n') };
  }

  async function applyDocxParagraphEdits(raw, editedTextByParaIdx) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const z = await window.JSZip.loadAsync(raw);
    const xmlStr = await z.file('word/document.xml')?.async('string');
    if (!xmlStr) throw new Error('Invalid DOCX archive');
    const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    const wNs = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const allP = [...doc.getElementsByTagName('*')].filter((c) => c.localName === 'p');
    for (const [idxStr, newText] of Object.entries(editedTextByParaIdx)) {
      const p = allP[+idxStr];
      if (!p) continue;
      const firstR = [...p.children].find((c) => c.localName === 'r');
      const rPrProto = firstR ? [...firstR.children].find((c) => c.localName === 'rPr')?.cloneNode(true) : null;
      const pPr = [...p.children].find((c) => c.localName === 'pPr');
      while (p.firstChild) p.removeChild(p.firstChild);
      if (pPr) p.appendChild(pPr);
      const r = doc.createElementNS(wNs, 'w:r');
      if (rPrProto) r.appendChild(rPrProto);
      const t = doc.createElementNS(wNs, 'w:t');
      t.setAttribute('xml:space', 'preserve');
      t.textContent = newText;
      r.appendChild(t);
      p.appendChild(r);
    }
    z.file('word/document.xml', new XMLSerializer().serializeToString(doc));
    return z.generateAsync({ type: 'uint8array' });
  }

  /* ==================== Legacy Binary .XLS Parser (BIFF8 / BIFF5 Workbook Stream) ==================== */
  function readF64(b, o) {
    const dv = new DataView(b.buffer, b.byteOffset + o, 8);
    return dv.getFloat64(0, true);
  }

  function decodeRk(rk) {
    const isInt = (rk & 0x02) !== 0;
    const isDiv100 = (rk & 0x01) !== 0;
    let v;
    if (isInt) {
      v = rk >> 2;
    } else {
      const tmp = new Uint8Array(8);
      const u = rk & 0xFFFFFFFC;
      tmp[4] = u & 0xFF;
      tmp[5] = (u >>> 8) & 0xFF;
      tmp[6] = (u >>> 16) & 0xFF;
      tmp[7] = (u >>> 24) & 0xFF;
      v = new DataView(tmp.buffer).getFloat64(0, true);
    }
    return isDiv100 ? v / 100 : v;
  }

  function readBiff8ShortStr(b, off, isBiff5) {
    if (off >= b.length) return { str: '', next: off };
    const len = b[off++];
    if (!len) return { str: '', next: off };
    if (isBiff5) {
      const end = Math.min(b.length, off + len);
      return { str: decodeCp1252(b, off, end), next: end };
    }
    const flags = b[off++];
    const hi = (flags & 0x01) !== 0;
    const byteLen = Math.min(b.length - off, len * (hi ? 2 : 1));
    const str = hi ? decodeUtf16Le(b, off, off + byteLen) : decodeCp1252(b, off, off + byteLen);
    return { str, next: off + byteLen };
  }

  function readBiff8UnicodeStr(b, off, isBiff5) {
    if (off + 2 > b.length) return { str: '', next: off };
    const len = u16(b, off);
    off += 2;
    if (isBiff5) {
      const end = Math.min(b.length, off + len);
      return { str: decodeCp1252(b, off, end), next: end };
    }
    if (off >= b.length) return { str: '', next: off };
    const flags = b[off++];
    const hi = (flags & 0x01) !== 0;
    const ext = (flags & 0x04) !== 0;
    const rich = (flags & 0x08) !== 0;
    let cRun = 0, cbExt = 0;
    if (rich && off + 2 <= b.length) { cRun = u16(b, off); off += 2; }
    if (ext && off + 4 <= b.length) { cbExt = u32(b, off); off += 4; }
    const byteLen = Math.min(b.length - off, len * (hi ? 2 : 1));
    const str = hi ? decodeUtf16Le(b, off, off + byteLen) : decodeCp1252(b, off, off + byteLen);
    off = Math.min(b.length, off + byteLen + cRun * 4 + cbExt);
    return { str, next: off };
  }

  function parseSstChunks(chunks) {
    // Parse BIFF8 SST + trailing CONTINUE chunks accurately across continuation boundaries
    if (!chunks.length || chunks[0].length < 8) return [];
    let ci = 0, pos = 8;
    const total = chunks[0].length >= 8 ? u32(chunks[0], 4) : 0;
    const needChunk = () => {
      while (ci < chunks.length && pos >= chunks[ci].length) {
        ci++;
        pos = 0;
      }
      return ci < chunks.length;
    };
    const readU8 = () => {
      if (!needChunk()) return 0;
      return chunks[ci][pos++];
    };
    const readU16 = () => readU8() | (readU8() << 8);
    const readU32 = () => (readU16() | (readU16() << 16)) >>> 0;
    const skipBytes = (n) => {
      let rem = n;
      while (rem > 0 && needChunk()) {
        const take = Math.min(rem, chunks[ci].length - pos);
        pos += take;
        rem -= take;
      }
    };
    const out = [];
    for (let si = 0; si < total && si < 200000; si++) {
      if (!needChunk()) break;
      const cch = readU16();
      const flags = readU8();
      let hi = (flags & 0x01) !== 0;
      const ext = (flags & 0x04) !== 0;
      const rich = (flags & 0x08) !== 0;
      const cRun = rich ? readU16() : 0;
      const cbExt = ext ? readU32() : 0;
      let remChars = cch;
      let s = '';
      while (remChars > 0) {
        if (ci >= chunks.length) break;
        if (pos >= chunks[ci].length) {
          ci++;
          pos = 0;
          if (ci >= chunks.length) break;
          // At CONTINUE boundary mid-string, byte 0 holds fHighByte flag for resumed characters
          const contFlag = chunks[ci][pos++];
          hi = (contFlag & 0x01) !== 0;
        }
        const availBytes = chunks[ci].length - pos;
        const step = hi ? 2 : 1;
        const takeChars = Math.min(remChars, Math.floor(availBytes / step));
        if (takeChars <= 0) {
          if (hi && availBytes === 1) {
            const b0 = chunks[ci][pos++];
            ci++;
            pos = 0;
            if (ci >= chunks.length) break;
            const contFlag = chunks[ci][pos++];
            hi = (contFlag & 0x01) !== 0;
            if (pos < chunks[ci].length) {
              const b1 = chunks[ci][pos++];
              s += String.fromCharCode(b0 | (b1 << 8));
              remChars--;
            }
            continue;
          }
          break;
        }
        const end = pos + takeChars * step;
        s += hi ? decodeUtf16Le(chunks[ci], pos, end) : decodeCp1252(chunks[ci], pos, end);
        pos = end;
        remChars -= takeChars;
      }
      if (cRun) skipBytes(cRun * 4);
      if (cbExt) skipBytes(cbExt);
      out.push(s);
    }
    return out;
  }

  function formatXlsCellNumber(num, fmtCode, is1904) {
    if (!Number.isFinite(num)) return String(num);
    const code = String(fmtCode || 'General');
    const lc = code.toLowerCase();
    const looksDate = !lc.includes('$') && !lc.includes('€') && !lc.includes('£') && !lc.includes('₹') &&
      (/[ymd]/.test(lc.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '')));
    if (looksDate && num >= 0 && num < 2958466) {
      const baseMs = is1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
      const d = new Date(baseMs + Math.round(num * 86400000));
      if (!isNaN(d.getTime())) {
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        const da = String(d.getUTCDate()).padStart(2, '0');
        if (/h|s/.test(lc) && !/^@$/.test(lc)) {
          const hh = String(d.getUTCHours()).padStart(2, '0');
          const mm = String(d.getUTCMinutes()).padStart(2, '0');
          return (num < 1) ? `${hh}:${mm}` : `${y}-${m}-${da} ${hh}:${mm}`;
        }
        return `${y}-${m}-${da}`;
      }
    }
    const symMatch = /(\$|₹|€|£|¥)/.exec(code);
    const decMatch = /\.([0#]+)/.exec(code);
    const dec = decMatch ? Math.min(6, decMatch[1].length) : null;
    if (code.includes('%')) {
      const d = dec !== null ? dec : 1;
      return (num * 100).toFixed(d) + '%';
    }
    if (symMatch) {
      const d = dec !== null ? dec : 2;
      const abs = Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
      return (num < 0 ? '-' : '') + symMatch[1] + abs;
    }
    if (dec !== null) {
      const useGrp = /#,\s*##|0,\s*##|#,0/.test(code);
      return useGrp
        ? num.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })
        : num.toFixed(dec);
    }
    return Math.abs(num - Math.round(num)) < 1e-10 ? String(Math.round(num)) : String(Number(num.toPrecision(12)));
  }

  function parseLegacyXlsWorkbook(raw) {
    const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    const cfb = parseCfb(u8);
    const findStream = (re) => {
      const k = Object.keys(cfb.streams).find((nm) => re.test(nm));
      return k ? cfb.streams[k] : null;
    };
    const wbStream = findStream(/^workbook$/i) || findStream(/^book$/i);
    if (!wbStream || wbStream.length < 16) throw new Error('Invalid or empty legacy .xls file');

    const BUILTIN_FMTS = {
      0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
      5: '$#,##0', 6: '$#,##0', 7: '$#,##0.00', 8: '$#,##0.00',
      9: '0%', 10: '0.00%', 11: '0.00E+00', 14: 'yyyy-mm-dd',
      15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm', 19: 'h:mm:ss',
      20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 44: '$#,##0.00'
    };

    const fmts = { ...BUILTIN_FMTS };
    const xfs = [];
    const sheetsMeta = [];
    let sst = [];
    let is1904 = false;
    let isBiff5 = false;

    const readRec = (pos) => {
      if (pos + 4 > wbStream.length) return null;
      const type = u16(wbStream, pos);
      const len = u16(wbStream, pos + 2);
      const end = Math.min(wbStream.length, pos + 4 + len);
      return { type, len, data: wbStream.subarray(pos + 4, end), next: pos + 4 + len };
    };

    // Parse Globals substream
    let pos = 0;
    while (pos + 4 <= wbStream.length) {
      const r = readRec(pos);
      if (!r) break;
      pos = r.next;
      if (r.type === 0x0809 && r.data.length >= 2) {
        const ver = u16(r.data, 0);
        isBiff5 = ver < 0x0600;
      } else if (r.type === 0x0022 && r.data.length >= 2) {
        is1904 = u16(r.data, 0) === 1;
      } else if (r.type === 0x041E && r.data.length >= 5) {
        const fid = u16(r.data, 0);
        const fStr = readBiff8UnicodeStr(r.data, 2, isBiff5).str;
        if (fStr) fmts[fid] = fStr;
      } else if (r.type === 0x001E && r.data.length >= 2) {
        const fStr = decodeCp1252(r.data, 1, Math.min(r.data.length, 1 + r.data[0]));
        if (fStr) fmts[Object.keys(fmts).length] = fStr;
      } else if (r.type === 0x00E0 && r.data.length >= 4) {
        xfs.push(u16(r.data, 2));
      } else if (r.type === 0x0085 && r.data.length >= 8) {
        const offset = u32(r.data, 0);
        const hidden = r.data[4] !== 0;
        const stype = r.data[5];
        const name = readBiff8ShortStr(r.data, 6, isBiff5).str || ('Sheet ' + (sheetsMeta.length + 1));
        if (stype === 0) sheetsMeta.push({ offset, hidden, name });
      } else if (r.type === 0x00FC) {
        const chunks = [r.data];
        while (pos + 4 <= wbStream.length) {
          const nt = u16(wbStream, pos);
          if (nt !== 0x003C) break;
          const nr = readRec(pos);
          if (!nr) break;
          chunks.push(nr.data);
          pos = nr.next;
        }
        sst = parseSstChunks(chunks);
      } else if (r.type === 0x000A) {
        break;
      }
    }

    const visibleSheets = sheetsMeta.some((s) => !s.hidden) ? sheetsMeta.filter((s) => !s.hidden) : sheetsMeta;
    const SheetNames = [];
    const Sheets = {};

    const ERR_MAP = { 0x00: '#NULL!', 0x07: '#DIV/0!', 0x0F: '#VALUE!', 0x17: '#REF!', 0x1D: '#NAME?', 0x24: '#NUM!', 0x2A: '#N/A' };

    for (const sm of visibleSheets) {
      let sp = sm.offset;
      if (sp < 0 || sp + 4 > wbStream.length) continue;
      const cellMap = new Map();
      let maxRow = -1, maxCol = -1;
      let pendingFormula = null;
      const putCell = (r, c, val) => {
        if (val === undefined || val === null || val === '') return;
        let rowM = cellMap.get(r);
        if (!rowM) { rowM = new Map(); cellMap.set(r, rowM); }
        rowM.set(c, String(val));
        if (r > maxRow) maxRow = r;
        if (c > maxCol) maxCol = c;
      };
      const fmtCell = (ixfe, num) => formatXlsCellNumber(num, fmts[xfs[ixfe] ?? 0] || 'General', is1904);

      while (sp + 4 <= wbStream.length) {
        const r = readRec(sp);
        if (!r) break;
        sp = r.next;
        const d = r.data;
        if (r.type === 0x000A) break; // EOF
        if (r.type === 0x0207 && pendingFormula) {
          const s = readBiff8UnicodeStr(d, 0, isBiff5).str;
          putCell(pendingFormula.rw, pendingFormula.col, s);
          pendingFormula = null;
          continue;
        }
        pendingFormula = null;
        if (r.type === 0x00FD && d.length >= 10) {
          putCell(u16(d, 0), u16(d, 2), sst[u32(d, 6)] ?? '');
        } else if ((r.type === 0x0204 || r.type === 0x00D6) && d.length >= 8) {
          putCell(u16(d, 0), u16(d, 2), readBiff8UnicodeStr(d, 6, isBiff5).str);
        } else if (r.type === 0x0203 && d.length >= 14) {
          putCell(u16(d, 0), u16(d, 2), fmtCell(u16(d, 4), readF64(d, 6)));
        } else if (r.type === 0x027E && d.length >= 10) {
          putCell(u16(d, 0), u16(d, 2), fmtCell(u16(d, 4), decodeRk(u32(d, 6))));
        } else if (r.type === 0x00BD && d.length >= 12) {
          const rw = u16(d, 0), cFirst = u16(d, 2);
          const count = Math.floor((d.length - 6) / 6);
          for (let k = 0; k < count; k++) {
            const off = 4 + k * 6;
            putCell(rw, cFirst + k, fmtCell(u16(d, off), decodeRk(u32(d, off + 2))));
          }
        } else if (r.type === 0x0205 && d.length >= 8) {
          const rw = u16(d, 0), col = u16(d, 2), val = d[6], isErr = d[7];
          putCell(rw, col, isErr ? (ERR_MAP[val] || '#ERR') : (val ? 'TRUE' : 'FALSE'));
        } else if (r.type === 0x0006 && d.length >= 14) {
          const rw = u16(d, 0), col = u16(d, 2), ixfe = u16(d, 4);
          if (d[12] === 0xFF && d[13] === 0xFF) {
            const kind = d[6];
            if (kind === 0) pendingFormula = { rw, col };
            else if (kind === 1) putCell(rw, col, d[8] ? 'TRUE' : 'FALSE');
            else if (kind === 2) putCell(rw, col, ERR_MAP[d[8]] || '#ERR');
          } else {
            putCell(rw, col, fmtCell(ixfe, readF64(d, 6)));
          }
        }
      }
      if (maxRow < 0 || maxCol < 0) continue;
      const rows = [];
      const rowCap = Math.min(maxRow, 2000), colCap = Math.min(maxCol, 80);
      for (let ri = 0; ri <= rowCap; ri++) {
        const rm = cellMap.get(ri);
        if (!rm) {
          if (rows.length) rows.push([]);
          continue;
        }
        const arr = [];
        for (let ci = 0; ci <= colCap; ci++) arr.push(rm.get(ci) ?? '');
        while (arr.length && arr[arr.length - 1] === '') arr.pop();
        rows.push(arr);
      }
      while (rows.length && !rows[rows.length - 1].length) rows.pop();
      if (rows.length) {
        SheetNames.push(sm.name);
        Sheets[sm.name] = rows;
      }
    }
    if (!SheetNames.length) throw new Error('No readable worksheet data found in legacy .xls file');
    return { SheetNames, Sheets };
  }

  async function legacyXlsPages(raw, prog) {
    if (prog) prog(0.15);
    const wb = parseLegacyXlsWorkbook(raw);
    if (prog) prog(0.6);
    if (window.SVG_ENGINE && typeof window.SVG_ENGINE.buildTableDocumentPages === 'function') {
      const built = window.SVG_ENGINE.buildTableDocumentPages(wb, 400);
      if (prog) prog(1);
      return built.pages || [];
    }
    throw new Error('Spreadsheet table layout engine unavailable');
  }

  window.OFFICE_CFB = {
    isCfb,
    parseCfb,
    parseLegacyPpt,
    parseLegacyDocText,
    parseLegacyXlsWorkbook,
    legacyDocPages,
    legacyPptPages,
    legacyXlsPages,
    extractPptxDeckInfo,
    extractPptxSlideEditableBoxes,
    applyPptxSlideEdits,
    extractDocxInfo,
    applyDocxParagraphEdits
  };
})();
