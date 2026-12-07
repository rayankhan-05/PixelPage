/**
 * PixelPage On-Device PDF Intelligence Engine (`window.PDF_INTEL`).
 *
 * Performs 100% local, offline document indexing, LexRank/BM25 summarization,
 * section/chapter analysis, key-point & entity extraction, grounded PDF Q&A
 * with exact page citations, and structured PDF-to-Markdown conversion.
 *
 * Privacy & truthfulness guarantees:
 * - Zero network calls, zero telemetry, zero content logging.
 * - Strict grounding: cites actual page numbers and states explicitly when
 *   information is not found in the document.
 */
(function () {
  'use strict';

  const STOP = new Set((
    'the a an and or but if then of to in on for with as at by from is are was were be been being ' +
    'it its this that these those which who whom what when where why how not no yes can could may might ' +
    'will would shall should do does did have has had i you he she we they them his her our your their ' +
    'also more most other some such than too very just about into over after before between through during ' +
    'without within above below all any each few many much both either neither only own same so such'
  ).split(' '));

  const DB_NAME = 'pp_intel_cache';
  const STORE_NAME = 'docs';
  const _memCache = new Map();
  let dbProm = null;

  function openDb() {
    if (dbProm) return dbProm;
    dbProm = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'fp' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbProm;
  }

  async function cacheGet(fp) {
    if (!fp) return null;
    if (_memCache.has(fp)) return _memCache.get(fp);
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const q = tx.objectStore(STORE_NAME).get(fp);
        q.onsuccess = () => {
          const res = q.result || null;
          if (res) {
            if (_memCache.size > 12) _memCache.clear();
            _memCache.set(fp, res);
          }
          resolve(res);
        };
        q.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function cachePut(entry) {
    if (entry && entry.fp) {
      if (_memCache.size > 12) _memCache.clear();
      _memCache.set(entry.fp, entry);
    }
    const db = await openDb();
    if (!db || !entry || !entry.fp) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(entry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  function fingerprintBytes(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf || 0);
    let h = 2166136261 >>> 0;
    const step = Math.max(1, Math.floor(u8.length / 4096));
    for (let i = 0; i < u8.length; i += step) {
      h ^= u8[i];
      h = Math.imul(h, 16777619) >>> 0;
    }
    return `${u8.byteLength}_${h.toString(36)}`;
  }

  function tokenize(text) {
    return (String(text || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [])
      .filter((w) => !STOP.has(w) && !/^\d+$/.test(w) || /^\d{4}$/.test(w));
  }

  function stemWord(w) {
    if (w.length <= 4) return w;
    return w.replace(/(ings?|ed|ly|ment|tion|ness|ities|ity|ies|es|s)$/i, '') || w;
  }

  function splitSentences(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const raw = clean.match(/[^.!?।\n]+(?:[.!?।]+(?=\s|$)|$)/g) || [clean];
    return raw.map((s) => s.trim()).filter((s) => s.length >= 16);
  }

  function checkAbort(signal) {
    if (signal && signal.aborted) {
      throw new Error('CANCELLED:Operation cancelled.');
    }
  }

  /* ==================== Document Extraction & Indexing ==================== */
  async function extractDocumentIndex(pdfBytes, opts, onProgress, signal) {
    const u8 = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
    const fp = fingerprintBytes(u8);
    const cached = await cacheGet(fp);
    if (cached && Array.isArray(cached.pages) && cached.pages.length) {
      if (onProgress) onProgress(1, 'Loaded document index from cache');
      return cached;
    }

    if (onProgress) onProgress(0.05, 'Indexing document pages locally…');
    const doc = await pdfjsLib.getDocument({ data: u8.slice(0) }).promise;
    const totalPages = doc.numPages;
    const pages = [];
    let currentSection = 'Overview';
    let ocrPages = 0;

    // First pass sample median body font size from page 1
    let bodySize = 11;
    try {
      const p1 = await doc.getPage(1);
      const tc1 = await p1.getTextContent();
      const szs = tc1.items.filter((i) => i.str && i.str.trim()).map((i) => Math.hypot(i.transform[0], i.transform[1])).filter((n) => n > 5).sort((a, b) => a - b);
      if (szs.length) bodySize = szs[Math.floor(szs.length * 0.5)];
    } catch { }

    for (let p = 1; p <= totalPages; p++) {
      checkAbort(signal);
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const items = (tc.items || []).filter((it) => it && it.str && it.str.trim());
      const visChars = items.reduce((a, it) => a + it.str.trim().length, 0);

      // Extract external URLs & internal links from annotations
      const links = [];
      try {
        const ann = await page.getAnnotations();
        for (const a of ann || []) {
          if (a.subtype === 'Link' && a.url) {
            links.push({ url: a.url, rect: a.rect || null });
          }
        }
      } catch { }

      let pageLines = [];
      let isOcr = false;

      if (visChars >= 10) {
        // Group native runs into sorted lines with font/bold signals
        const rows = [];
        for (const it of items) {
          const y = it.transform[5];
          const sz = Math.hypot(it.transform[0], it.transform[1]) || 11;
          let row = rows.find((r) => Math.abs(r.y - y) <= Math.max(sz, r.sz) * 0.42);
          if (!row) {
            row = { y, sz, its: [] };
            rows.push(row);
          }
          row.its.push(it);
          row.sz = Math.max(row.sz, sz);
        }
        rows.sort((a, b) => b.y - a.y);

        for (const row of rows) {
          row.its.sort((a, b) => a.transform[4] - b.transform[4]);
          let txt = '';
          let prevEnd = null;
          let isMono = false;
          let isBold = false;
          for (const it of row.its) {
            const x = it.transform[4];
            if (prevEnd !== null && x - prevEnd > Math.max(row.sz * 0.18, 1.2) && !/\s$/.test(txt) && !/^\s/.test(it.str)) {
              txt += ' ';
            }
            txt += it.str;
            prevEnd = x + (it.width || 0);
            let fn = '';
            try { fn = (page.commonObjs.has(it.fontName) ? page.commonObjs.get(it.fontName).name : '') || ''; } catch { }
            const st = ((tc.styles && tc.styles[it.fontName] && tc.styles[it.fontName].fontFamily) || '') + ' ' + fn;
            if (/bold|black|heavy|semibold|demi/i.test(st)) isBold = true;
            if (/mono|courier|consol/i.test(st)) isMono = true;
          }
          txt = txt.replace(/^[\ue000-\uf8ff]\s*/, '• ').replace(/[\ue000-\uf8ff]/g, '').replace(/[ \u00a0]+/g, ' ').trim();
          if (!txt) continue;
          const looksHeading = (row.sz >= bodySize * 1.22 || (isBold && txt.length <= 90 && !/[.!?]$/.test(txt))) && txt.length >= 3 && txt.length <= 120;
          if (looksHeading) currentSection = txt;
          pageLines.push({
            text: txt,
            sz: +row.sz.toFixed(1),
            bold: isBold,
            mono: isMono,
            isHeading: looksHeading,
            section: currentSection
          });
        }
      } else {
        // Scanned page -> offline Tesseract OCR fallback
        isOcr = true;
        ocrPages++;
        if (onProgress) onProgress(0.08 + 0.72 * (p / totalPages), `Offline OCR reading page ${p}/${totalPages}…`);
        try {
          const vp = page.getViewport({ scale: 1.8 });
          const c = document.createElement('canvas');
          c.width = Math.ceil(vp.width);
          c.height = Math.ceil(vp.height);
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const ocrRes = window.PDF_STRUCT.runOcrWithPool
            ? await window.PDF_STRUCT.runOcrWithPool(c, 1)
            : await (await window.PDF_STRUCT.getTesseractWorker()).recognize(c);
          c.width = c.height = 1;
          for (const ln of (ocrRes.data && ocrRes.data.lines) || []) {
            const t = (ln.text || '').replace(/\s+/g, ' ').trim();
            if (!t) continue;
            const bh = ln.bbox ? (ln.bbox.y1 - ln.bbox.y0) : 14;
            const looksH = t.length <= 80 && !/[.!?]$/.test(t) && (/^[A-Z0-9\s\-:]+$/.test(t) || bh > 28);
            if (looksH) currentSection = t;
            pageLines.push({ text: t, sz: Math.round(bh * 0.55), bold: looksH, mono: false, isHeading: looksH, section: currentSection });
          }
        } catch { }
      }

      // Assemble paragraph chunks per page preserving section lineage
      const chunks = [];
      let curChunk = null;
      for (const ln of pageLines) {
        if (ln.isHeading) {
          if (curChunk) chunks.push(curChunk);
          curChunk = null;
          chunks.push({ page: p, section: ln.text, text: ln.text, isHeading: true });
        } else if (!curChunk || curChunk.section !== ln.section || curChunk.text.length > 550 || /^([•\-\*]|\d+[.)])\s+/.test(ln.text)) {
          if (curChunk) chunks.push(curChunk);
          curChunk = { page: p, section: ln.section, text: ln.text, isHeading: false };
        } else {
          curChunk.text += ' ' + ln.text;
        }
      }
      if (curChunk) chunks.push(curChunk);

      pages.push({
        page: p,
        isOcr,
        links,
        lines: pageLines,
        chunks,
        text: pageLines.map((l) => l.text).join('\n')
      });

      if (onProgress) onProgress(0.08 + 0.72 * (p / totalPages), `Indexed page ${p}/${totalPages}`);
    }

    try { doc.destroy(); } catch { }

    const result = {
      fp,
      name: (opts && opts.name) || 'document.pdf',
      totalPages,
      ocrPages,
      bodySize,
      pages,
      indexedAt: Date.now()
    };
    await cachePut(result);
    return result;
  }

  /* ==================== LexRank + MMR Offline Summarizer ==================== */
  function scoreSentencesLexRank(sentObjs) {
    const n = sentObjs.length;
    if (!n) return [];
    const docFreq = new Map();
    const sentVecs = sentObjs.map((obj) => {
      const tf = new Map();
      for (const tok of tokenize(obj.text)) {
        const st = stemWord(tok);
        tf.set(st, (tf.get(st) || 0) + 1);
      }
      for (const st of tf.keys()) docFreq.set(st, (docFreq.get(st) || 0) + 1);
      return tf;
    });

    const idf = new Map();
    for (const [term, df] of docFreq.entries()) {
      idf.set(term, Math.log((n + 1) / (df + 0.5)) + 1);
    }

    const tfidf = sentVecs.map((tf) => {
      const vec = new Map();
      let norm = 0;
      for (const [t, c] of tf.entries()) {
        const w = (1 + Math.log(c)) * (idf.get(t) || 1);
        vec.set(t, w);
        norm += w * w;
      }
      norm = Math.sqrt(norm) || 1;
      for (const [t, w] of vec.entries()) vec.set(t, w / norm);
      return vec;
    });

    const sim = (a, b) => {
      let s = 0;
      for (const [k, v] of a.entries()) {
        const bv = b.get(k);
        if (bv) s += v * bv;
      }
      return s;
    };

    // Power iteration over sentence similarity matrix (bounded for speed on long docs)
    const cap = Math.min(n, 260);
    const scores = new Float64Array(n);
    const centrality = new Float64Array(cap).fill(1 / cap);
    const rowSum = new Float64Array(cap);

    for (let i = 0; i < cap; i++) {
      let sum = 0;
      for (let j = 0; j < cap; j++) {
        if (i !== j) sum += sim(tfidf[i], tfidf[j]);
      }
      rowSum[i] = sum || 1;
    }

    for (let iter = 0; iter < 8; iter++) {
      const next = new Float64Array(cap);
      for (let i = 0; i < cap; i++) {
        let acc = 0.15 / cap;
        for (let j = 0; j < cap; j++) {
          if (i !== j) acc += 0.85 * (sim(tfidf[i], tfidf[j]) / rowSum[j]) * centrality[j];
        }
        next[i] = acc;
      }
      for (let i = 0; i < cap; i++) centrality[i] = next[i];
    }

    for (let i = 0; i < n; i++) {
      let base = i < cap ? centrality[i] * 10 : 0;
      if (i >= cap) {
        let sum = 0;
        for (const [t, w] of tfidf[i].entries()) sum += w * (idf.get(t) || 1);
        base = sum * 0.25;
      }
      const txt = sentObjs[i].text;
      // Positional + semantic importance priors
      const posBoost = sentObjs[i].page <= 2 ? 1.18 : 1.0;
      const cueBoost = /\b(conclu|result|finding|summary|recommend|significant|total|percent|increase|decrease|key|critical|must|important|therefore)\b/i.test(txt) ? 1.25 : 1.0;
      const numBoost = /\d+(?:\.\d+)?%|\$\d+|₹\d+|€\d+|\b20\d{2}\b/.test(txt) ? 1.12 : 1.0;
      const lenPenalty = txt.length > 360 ? 0.8 : txt.length < 32 ? 0.65 : 1.0;
      scores[i] = base * posBoost * cueBoost * numBoost * lenPenalty;
    }

    // MMR selection for diversity (avoid near-duplicate bullets)
    return sentObjs.map((o, i) => ({ ...o, vec: tfidf[i], score: scores[i], idx: i }));
  }

  function pickDiverseTop(scored, count) {
    const pool = [...scored].sort((a, b) => b.score - a.score);
    const chosen = [];
    const cos = (v1, v2) => {
      let s = 0;
      for (const [k, v] of v1.entries()) {
        const b = v2.get(k);
        if (b) s += v * b;
      }
      return s;
    };
    while (chosen.length < count && pool.length) {
      let bestIdx = 0;
      let bestMmr = -1e9;
      for (let i = 0; i < Math.min(pool.length, 60); i++) {
        const cand = pool[i];
        let maxSim = 0;
        for (const c of chosen) maxSim = Math.max(maxSim, cos(cand.vec, c.vec));
        const mmr = cand.score - maxSim * 0.85 * (pool[0].score || 1);
        if (mmr > bestMmr) {
          bestMmr = mmr;
          bestIdx = i;
        }
      }
      chosen.push(pool.splice(bestIdx, 1)[0]);
    }
    return chosen.sort((a, b) => a.page - b.page || a.idx - b.idx);
  }

  function extractEntitiesAndFacts(index) {
    const dates = new Map();
    const figures = new Map();
    const conclusions = [];
    const actions = [];
    const entities = new Map();

    const dateRe = /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{2,4}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b|\bQ[1-4]\s+\d{4}\b/gi;
    const figRe = /(?:₹|\$|€|£)\s?\d[\d,]*(?:\.\d+)?(?:\s?[MBKmk]b?)?|\b\d+(?:\.\d+)?%|\b\d[\d,]*(?:\.\d+)?\s?(?:million|billion|thousand|pages?|days?|months?|years?|MB|KB|GB|mg|kg|km|m|px)\b/g;
    const entityRe = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3})\b/g;

    for (const pg of index.pages) {
      for (const ch of pg.chunks) {
        if (ch.isHeading) continue;
        const sents = splitSentences(ch.text);
        for (const s of sents) {
          const dm = s.match(dateRe);
          if (dm) dm.forEach((d) => { if (!dates.has(d)) dates.set(d, pg.page); });
          const fm = s.match(figRe);
          if (fm) fm.forEach((f) => { if (!figures.has(f)) figures.set(f, pg.page); });

          let em;
          while ((em = entityRe.exec(s)) !== null) {
            const name = em[1].trim();
            if (name.length > 4 && !/^(The |This |That |Page |Figure |Table |Section )/i.test(name)) {
              const cur = entities.get(name) || { count: 0, page: pg.page };
              cur.count++;
              entities.set(name, cur);
            }
          }
          if (/\b(conclu|overall|in summary|summary|therefore|as a result|demonstrates that|shows that|recommend)\b/i.test(s) || /conclu|summary/i.test(ch.section || '')) {
            if (conclusions.length < 6) conclusions.push({ text: s, page: pg.page });
          }
          if (/\b(must|should|required to|action item|deadline|ensure|verify|submit|complete|schedule)\b/i.test(s)) {
            if (actions.length < 6) actions.push({ text: s, page: pg.page });
          }
        }
      }
    }

    return {
      dates: [...dates.entries()].slice(0, 10).map(([v, p]) => `${v} (p. ${p})`),
      figures: [...figures.entries()].slice(0, 12).map(([v, p]) => `${v} (p. ${p})`),
      entities: [...entities.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 8).map(([v, d]) => `${v} (p. ${d.page})`),
      conclusions,
      actions
    };
  }

  function summarizeDocument(index, opts) {
    const style = (opts && opts.style) || 'bullets';
    const customLen = Math.max(3, Math.min(20, Number((opts && opts.length) || 0) || (style === 'para' ? 5 : style === 'bullets' ? 7 : 12)));

    const sentObjs = [];
    for (const pg of index.pages) {
      for (const ch of pg.chunks) {
        if (ch.isHeading) continue;
        for (const s of splitSentences(ch.text)) {
          sentObjs.push({ text: s, page: pg.page, section: ch.section || 'Overview' });
        }
      }
    }

    if (!sentObjs.length) {
      return {
        md: 'No readable text was found in this document (all pages appear blank or unreadable).',
        points: [],
        facts: { dates: [], figures: [], entities: [], conclusions: [], actions: [] }
      };
    }

    const scored = scoreSentencesLexRank(sentObjs);
    const top = pickDiverseTop(scored, customLen);
    const facts = extractEntitiesAndFacts(index);
    const topics = [...new Set(top.flatMap((t) => tokenize(t.text)))].slice(0, 8);

    let md = '';
    if (style === 'para') {
      md = `### Summary (${index.totalPages} page${index.totalPages > 1 ? 's' : ''})\n\n` +
        top.map((t) => `${t.text} [p. ${t.page}]`).join(' ');
    } else if (style === 'chapters') {
      const bySec = new Map();
      for (const s of scored) {
        const sec = s.section || 'Document Overview';
        if (!bySec.has(sec)) bySec.set(sec, []);
        bySec.get(sec).push(s);
      }
      md = `### Section-wise Summary (${bySec.size} sections)\n`;
      for (const [sec, list] of bySec.entries()) {
        const best = pickDiverseTop(list, Math.min(3, Math.max(1, Math.round(customLen / Math.max(1, bySec.size)))));
        const pMin = Math.min(...list.map((x) => x.page));
        const pMax = Math.max(...list.map((x) => x.page));
        md += `\n#### ${sec} (p. ${pMin}${pMax > pMin ? '–' + pMax : ''})\n` +
          best.map((b) => `- ${b.text} [p. ${b.page}]`).join('\n') + '\n';
      }
    } else if (style === 'detail') {
      const overview = top.slice(0, Math.min(4, top.length));
      const keyPts = top;
      md = `### Detailed Analysis (${index.totalPages} page${index.totalPages > 1 ? 's' : ''})\n\n` +
        `**Overview**\n` + overview.map((o) => `${o.text} [p. ${o.page}]`).join(' ') + '\n\n' +
        `**Key Findings & Important Points**\n` + keyPts.map((k) => `- ${k.text} [p. ${k.page}]`).join('\n');

      md += `\n\n**Conclusions**\n` + (facts.conclusions.length
        ? facts.conclusions.slice(0, 4).map((c) => `- ${c.text} [p. ${c.page}]`).join('\n')
        : `- No explicit conclusion statements were found in the document.`);

      md += `\n\n**Dates & Key Figures**\n` +
        `- Dates: ${facts.dates.length ? facts.dates.join(', ') : 'None found in document'}\n` +
        `- Figures: ${facts.figures.length ? facts.figures.join(', ') : 'None found in document'}\n` +
        `- Entities: ${facts.entities.length ? facts.entities.join(', ') : 'None found in document'}`;

      if (facts.actions.length) {
        md += `\n\n**Action Items / Requirements**\n` + facts.actions.slice(0, 4).map((a) => `- ${a.text} [p. ${a.page}]`).join('\n');
      }
    } else {
      // 'bullets' (Key Points)
      md = `### Key Points (${index.totalPages} page${index.totalPages > 1 ? 's' : ''})\n\n` +
        top.map((t) => `- ${t.text} [p. ${t.page}]`).join('\n');
      if (facts.dates.length || facts.figures.length) {
        md += `\n\n**Extracted Dates & Numbers**\n` +
          (facts.dates.length ? `- Dates: ${facts.dates.join(', ')}\n` : '') +
          (facts.figures.length ? `- Key metrics: ${facts.figures.join(', ')}` : '');
      }
    }

    if (topics.length) {
      md += `\n\n**Key Topics:** ${topics.join(', ')}`;
    }
    if (index.ocrPages > 0) {
      md += `\n\n*Processed ${index.ocrPages} scanned page${index.ocrPages > 1 ? 's' : ''} using on-device offline OCR.*`;
    }

    return { md, points: top, facts };
  }

  /* ==================== Grounded Offline BM25 PDF Q&A ==================== */
  function answerQuestion(index, question) {
    const qRaw = String(question || '').trim();
    if (!qRaw) return 'Enter a question about this PDF.';

    const qTokens = tokenize(qRaw).map(stemWord);
    const qLower = qRaw.toLowerCase();
    const wantsDate = /\b(when|date|year|month|day|deadline|timeline)\b/i.test(qLower);
    const wantsNum = /\b(how many|how much|percent|rate|price|cost|total|number|count|figure|score|size)\b/i.test(qLower);
    const wantsAction = /\b(action|should|must|requirement|step|todo|next)\b/i.test(qLower);

    // Flatten sentence-level candidates across every page for precise retrieval
    const candidates = [];
    const df = new Map();
    for (const pg of index.pages) {
      for (const ch of pg.chunks) {
        for (const s of splitSentences(ch.text)) {
          const toks = tokenize(s).map(stemWord);
          const unique = new Set(toks);
          for (const t of unique) df.set(t, (df.get(t) || 0) + 1);
          candidates.push({ text: s, page: pg.page, section: ch.section || '', toks, unique, len: toks.length });
        }
      }
    }

    if (!candidates.length) {
      return 'Not found: This PDF contains no searchable or OCR-recognized text to answer questions from.';
    }

    const N = candidates.length;
    const avgLen = candidates.reduce((a, c) => a + c.len, 0) / N || 10;
    const k1 = 1.4;
    const b = 0.75;

    const ranked = candidates.map((c) => {
      let bm25 = 0;
      let matchedTerms = 0;
      for (const qt of qTokens) {
        const tf = c.toks.filter((t) => t === qt).length;
        if (!tf) continue;
        matchedTerms++;
        const nqi = df.get(qt) || 0.5;
        const idf = Math.max(0.1, Math.log((N - nqi + 0.5) / (nqi + 0.5) + 1));
        bm25 += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (c.len / avgLen))));
      }
      // Phrase bonus
      if (qTokens.length >= 2 && c.text.toLowerCase().includes(qLower.replace(/[?.,!]/g, ''))) {
        bm25 += 3.5;
      }
      // Question type alignment bonus
      if (wantsDate && /\d{4}|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/i.test(c.text)) bm25 *= 1.3;
      if (wantsNum && /\d+(?:\.\d+)?%|\$\d+|₹\d+|\b\d+\b/.test(c.text)) bm25 *= 1.3;
      if (wantsAction && /\b(must|should|require|need to|action|ensure|submit)\b/i.test(c.text)) bm25 *= 1.25;
      if (qTokens.some((t) => stemWord(c.section.toLowerCase()).includes(t))) bm25 += 0.6;
      return { ...c, score: bm25, matchedTerms };
    }).sort((a, b2) => b2.score - a.score);

    const best = ranked[0];
    if (!best || (qTokens.length > 0 && best.matchedTerms === 0) || best.score < 0.35) {
      const availableSecs = [...new Set(index.pages.flatMap((p) => p.chunks.filter((c) => c.isHeading).map((c) => c.text)))].slice(0, 5);
      return `**Not found in the document.**\n\nNo passage matched *"${qRaw}"* reliably.` +
        (availableSecs.length ? `\n\n**Sections present in PDF:** ${availableSecs.join(' · ')}` : '');
    }

    const topPassages = [];
    for (const r of ranked) {
      if (r.score < best.score * 0.42 || r.matchedTerms === 0) break;
      if (!topPassages.some((p) => p.text === r.text)) topPassages.push(r);
      if (topPassages.length >= 3) break;
    }

    return `**Document Facts**\n` +
      topPassages.map((p) => `- ${p.text} **[Page ${p.page}]**`).join('\n') +
      `\n\n**Grounded Note**\nAnswer is directly extracted offline from ${topPassages.map((p) => `Page ${p.page}`).join(', ')} of *${index.name}*.`;
  }

  /* ==================== Rich Offline PDF-to-Markdown Converter ==================== */
  async function convertPdfToMarkdown(pdfBytes, opts, onProgress, signal) {
    const includePageBreaks = !(opts && opts.noPageBreaks);
    const report = (v, m) => { if (onProgress) onProgress(Math.max(0, Math.min(1, v)), m); };
    report(0.05, 'Analyzing PDF structure…');

    const index = await extractDocumentIndex(pdfBytes, opts, (v, m) => report(0.05 + v * 0.45, m), signal);
    checkAbort(signal);

    // Use rich PDF_STRUCT model when available for exact bordered/borderless tables, lists & inline runs
    let mdParts = [];
    let headings = 0, tables = 0, lists = 0, codeBlocks = 0, linkCount = 0;

    if (window.PDF_STRUCT && window.PDF_STRUCT.extractPdfToDocModel) {
      report(0.55, 'Extracting headings, lists & tables…');
      const model = await window.PDF_STRUCT.extractPdfToDocModel(pdfBytes, (opts && opts.name) || 'document.pdf', (done, total, msg) => {
        report(0.55 + 0.38 * (done / Math.max(1, total)), msg);
      });
      checkAbort(signal);

      let lastPage = 0;
      const formatRun = (r) => {
        let t = String(r.text || '').replace(/\r?\n/g, ' ');
        if (!t) return '';
        if (r.fontFamily === 'Courier New' && t.trim().length > 1) return '`' + t.trim() + '`';
        if (r.bold && r.italic) t = `***${t.trim()}***`;
        else if (r.bold) t = `**${t.trim()}**`;
        else if (r.italic) t = `*${t.trim()}*`;
        if (r.strikethrough) t = `~~${t.trim()}~~`;
        return t;
      };

      const pageLinksMap = new Map();
      for (const pg of index.pages) {
        if (pg.links && pg.links.length) pageLinksMap.set(pg.page, pg.links);
      }

      let codeBuf = [];
      const flushCode = () => {
        if (!codeBuf.length) return;
        codeBlocks++;
        mdParts.push('```\n' + codeBuf.join('\n') + '\n```');
        codeBuf = [];
      };
      const emittedPages = new Set();

      const emitMdTable = (tblBlk, pgNum) => {
        if (!tblBlk || !Array.isArray(tblBlk.rows) || !tblBlk.rows.length) return;
        flushCode();
        tables++;
        emittedPages.add(pgNum);
        const colCount = Math.max(...tblBlk.rows.map((r) => r.length), 1);
        const rowText = (r) => Array.from({ length: colCount }, (_, ci) => {
          const cell = r[ci];
          const txt = cell && cell.runs ? cell.runs.map((x) => x.text).join('').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() : '';
          return txt || ' ';
        }).join(' | ');
        mdParts.push(`| ${rowText(tblBlk.rows[0])} |`);
        mdParts.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`);
        for (let ri = 1; ri < tblBlk.rows.length; ri++) {
          mdParts.push(`| ${rowText(tblBlk.rows[ri])} |`);
        }
      };

      const emitMdParagraph = (pBlk, pgNum) => {
        const rawPlain = (pBlk.runs || []).map((r) => r.text).join('').replace(/\s+/g, ' ').trim();
        if (!rawPlain) return;
        emittedPages.add(pgNum);
        const allMono = (pBlk.runs || []).length > 0 && pBlk.runs.every((r) => r.fontFamily === 'Courier New' || !r.text.trim());
        if (allMono) {
          codeBuf.push(rawPlain);
          return;
        }
        flushCode();
        const styled = (pBlk.runs || []).map(formatRun).join(' ').replace(/\s+/g, ' ').trim() || rawPlain;
        const firstSz = (pBlk.runs && pBlk.runs[0] && pBlk.runs[0].fontSize) || 0;
        const hLvl = (pBlk.headingLevel && pBlk.headingLevel >= 1)
          ? pBlk.headingLevel
          : ((firstSz >= 18 && rawPlain.length < 120) ? 1 : ((firstSz >= 14.5 && pBlk.runs[0].bold && rawPlain.length < 120) ? 2 : 0));
        if (hLvl >= 1) {
          headings++;
          const prefix = '#'.repeat(Math.min(4, Math.max(1, hLvl)));
          mdParts.push(`${prefix} ${rawPlain}`);
        } else if (pBlk.list) {
          lists++;
          if (pBlk.list.type === 'ol') {
            mdParts.push(`${pBlk.list.num || 1}. ${styled.replace(/^\d+[.)]\s*/, '')}`);
          } else {
            mdParts.push(`- ${styled.replace(/^[•\-\*▪◦]\s*/, '')}`);
          }
        } else {
          mdParts.push(styled);
        }
      };

      for (const blk of model.blocks || []) {
        const pgNum = blk.sourcePage || 1;
        if (includePageBreaks && pgNum > lastPage) {
          flushCode();
          if (lastPage > 0) mdParts.push('---');
          mdParts.push(`<!-- Page ${pgNum} -->`);
          lastPage = pgNum;
        }

        if (blk.kind === 'hr') {
          flushCode();
          mdParts.push('---');
        } else if (blk.kind === 'table') {
          emitMdTable(blk, pgNum);
        } else if (blk.kind === 'paragraph') {
          emitMdParagraph(blk, pgNum);
        } else if (blk.kind === 'columns' && Array.isArray(blk.columns)) {
          for (const col of blk.columns) {
            for (const sub of (col || [])) {
              if (sub.kind === 'table') emitMdTable(sub, pgNum);
              else if (sub.kind === 'paragraph') emitMdParagraph(sub, pgNum);
            }
          }
        } else if (blk.kind === 'preserved-page') {
          const ovs = (blk.overlays || []).slice().sort((a, b2) => (a.top || 0) - (b2.top || 0));
          for (const ov of ovs) {
            if (!ov) continue;
            if (ov.kind === 'table') emitMdTable(ov, pgNum);
            else emitMdParagraph(ov, pgNum);
          }
          if (!emittedPages.has(pgNum)) {
            const idxPg = index.pages.find((p) => p.page === pgNum);
            if (idxPg && idxPg.chunks && idxPg.chunks.length) {
              emittedPages.add(pgNum);
              for (const ch of idxPg.chunks) {
                if (ch.isHeading) { headings++; mdParts.push(`## ${ch.text}`); }
                else mdParts.push(ch.text);
              }
            }
          }
        }
      }
      flushCode();

      // Guarantee no non-empty page from index.pages is omitted
      for (const pg of index.pages) {
        if (!emittedPages.has(pg.page) && pg.chunks && pg.chunks.length) {
          if (includePageBreaks && pg.page > lastPage) {
            if (lastPage > 0) mdParts.push('---');
            mdParts.push(`<!-- Page ${pg.page} -->`);
            lastPage = pg.page;
          }
          for (const ch of pg.chunks) {
            if (ch.isHeading) { headings++; mdParts.push(`## ${ch.text}`); }
            else mdParts.push(ch.text);
          }
        }
      }

      // Append extracted PDF hyperlinks per page cleanly if present
      for (const [pgNum, links] of pageLinksMap.entries()) {
        const uniq = [...new Set(links.map((l) => l.url))];
        if (uniq.length) {
          linkCount += uniq.length;
          mdParts.push(`\n**Links on Page ${pgNum}:** ` + uniq.map((u) => `[${u}](${u})`).join(' · '));
        }
      }
    } else {
      for (const pg of index.pages) {
        if (pg.page > 1 && includePageBreaks) mdParts.push('---');
        if (includePageBreaks) mdParts.push(`<!-- Page ${pg.page} -->`);
        for (const ch of pg.chunks) {
          if (ch.isHeading) { headings++; mdParts.push(`## ${ch.text}`); }
          else mdParts.push(ch.text);
        }
      }
    }

    const markdown = mdParts.join('\n\n').trim() || '*No extractable text was found in this PDF.*';
    const limitations = [];
    if (index.ocrPages > 0) limitations.push(`${index.ocrPages} scanned page(s) converted via offline OCR`);
    limitations.push('Complex vector charts, embedded equations as paths, or overlapping multi-layer graphics are not represented as Markdown syntax');

    report(1, 'Markdown ready');
    return {
      markdown,
      index,
      stats: {
        pages: index.totalPages,
        headings,
        tables,
        lists,
        codeBlocks,
        links: linkCount,
        ocrPages: index.ocrPages
      },
      limitations
    };
  }

  window.PDF_INTEL = {
    extractDocumentIndex,
    summarizeDocument,
    answerQuestion,
    convertPdfToMarkdown
  };
})();
