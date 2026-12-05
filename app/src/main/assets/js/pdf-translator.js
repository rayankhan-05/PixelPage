/**
 * PixelPage PDF Translator Engine (`window.PDF_TRANSLATOR`).
 *
 * Features:
 * - Supports 28+ languages with Auto language detection & language swap.
 * - KEEP LAYOUT mode: preserves original PDF backgrounds, images, charts, graphs,
 *   vector shapes, borders, gradients, colors, and page dimensions using hidden-text
 *   content stream cloning (3 Tr) + automatic formatting detection + intelligent text fitting.
 * - ONLY TEXT mode: builds a clean, readable paginated translated PDF.
 * - Scanned PDF support via offline Tesseract OCR + background-matched patch masking.
 * - Native Android HTTPS translation bridge (`Android.translateBatch`) with configurable
 *   endpoint/API key from Settings and IndexedDB translation cache (`pp_translate_cache`).
 * - Unicode selectable vector text via bundled TTFs (`subset: false`) with glyph verification,
 *   plus 4x Chromium HarfBuzz Canvas2D shaping for Arabic/Urdu RTL & Indic/CJK scripts.
 */
(function () {
  'use strict';

  const LANG_META = {
    'Auto': { code: 'auto', rtl: false, complex: false },
    'English': { code: 'en', rtl: false, complex: false },
    'Hindi': { code: 'hi', rtl: false, complex: true },
    'Kannada': { code: 'kn', rtl: false, complex: true },
    'Tamil': { code: 'ta', rtl: false, complex: true },
    'Telugu': { code: 'te', rtl: false, complex: true },
    'Malayalam': { code: 'ml', rtl: false, complex: true },
    'Marathi': { code: 'mr', rtl: false, complex: true },
    'Bengali': { code: 'bn', rtl: false, complex: true },
    'Gujarati': { code: 'gu', rtl: false, complex: true },
    'Punjabi': { code: 'pa', rtl: false, complex: true },
    'Urdu': { code: 'ur', rtl: true, complex: true },
    'Arabic': { code: 'ar', rtl: true, complex: true },
    'Spanish': { code: 'es', rtl: false, complex: false },
    'French': { code: 'fr', rtl: false, complex: false },
    'German': { code: 'de', rtl: false, complex: false },
    'Portuguese': { code: 'pt', rtl: false, complex: false },
    'Italian': { code: 'it', rtl: false, complex: false },
    'Chinese': { code: 'zh-CN', rtl: false, complex: true },
    'Japanese': { code: 'ja', rtl: false, complex: true },
    'Korean': { code: 'ko', rtl: false, complex: true },
    'Russian': { code: 'ru', rtl: false, complex: false },
    'Turkish': { code: 'tr', rtl: false, complex: false },
    'Indonesian': { code: 'id', rtl: false, complex: false },
    'Vietnamese': { code: 'vi', rtl: false, complex: true },
    'Thai': { code: 'th', rtl: false, complex: true },
    'Dutch': { code: 'nl', rtl: false, complex: false },
    'Polish': { code: 'pl', rtl: false, complex: false },
    'Swedish': { code: 'sv', rtl: false, complex: false }
  };

  const CODE_TO_NAME = {};
  for (const [k, v] of Object.entries(LANG_META)) {
    if (v.code !== 'auto') {
      CODE_TO_NAME[v.code.toLowerCase()] = k;
      const base = v.code.split('-')[0].toLowerCase();
      if (!CODE_TO_NAME[base]) CODE_TO_NAME[base] = k;
    }
  }

  function langInfo(name) {
    if (LANG_META[name]) return LANG_META[name];
    const clean = String(name || 'en').trim().toLowerCase().replace(/_/g, '-');
    if (clean === 'auto') return LANG_META['Auto'];
    const disp = CODE_TO_NAME[clean] || CODE_TO_NAME[clean.split('-')[0]];
    if (disp && LANG_META[disp]) return LANG_META[disp];
    return { code: clean, rtl: false, complex: false };
  }

  function toModelCode(raw) {
    if (!raw) return 'en';
    const s = String(raw).trim();
    if (LANG_META[s]) {
      const c = LANG_META[s].code.toLowerCase();
      return c === 'zh-cn' ? 'zh' : c;
    }
    const low = s.toLowerCase().replace(/_/g, '-');
    if (low === 'auto' || low === 'und') return low;
    if (low === 'zh-cn' || low === 'zh-tw' || low === 'zh-hans' || low === 'zh-hant') return 'zh';
    const disp = CODE_TO_NAME[low] || CODE_TO_NAME[low.split('-')[0]];
    if (disp && LANG_META[disp]) {
      const c = LANG_META[disp].code.toLowerCase();
      return c === 'zh-cn' ? 'zh' : c;
    }
    return low.split('-')[0];
  }

  function codeToDisplayName(code) {
    if (!code) return '';
    const c = String(code).trim().toLowerCase().replace(/_/g, '-');
    return CODE_TO_NAME[c] || CODE_TO_NAME[c.split('-')[0]] || code;
  }

  /* ==================== IndexedDB Translation Cache ==================== */
  const CACHE_DB_NAME = 'pp_translate_cache';
  const CACHE_STORE = 'tr';
  let cacheDbPromise = null;

  function openCacheDb() {
    if (cacheDbPromise) return cacheDbPromise;
    cacheDbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(CACHE_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(CACHE_STORE)) {
            db.createObjectStore(CACHE_STORE, { keyPath: 'k' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return cacheDbPromise;
  }

  function fnvHash(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(36);
  }

  function cacheKey(srcCode, dstCode, text) {
    return `${srcCode}|${dstCode}|${text.length}|${fnvHash(text)}`;
  }

  async function cacheGetMany(keys) {
    const db = await openCacheDb();
    const out = new Map();
    if (!db || !keys.length) return out;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(CACHE_STORE, 'readonly');
        const st = tx.objectStore(CACHE_STORE);
        for (const k of keys) {
          const q = st.get(k);
          q.onsuccess = () => {
            if (q.result && typeof q.result.v === 'string') {
              out.set(k, { v: q.result.v, src: q.result.src || '' });
            }
          };
        }
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => resolve(out);
      } catch {
        resolve(out);
      }
    });
  }

  async function cachePutMany(entries) {
    const db = await openCacheDb();
    if (!db || !entries.length) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(CACHE_STORE, 'readwrite');
        const st = tx.objectStore(CACHE_STORE);
        const now = Date.now();
        for (const e of entries) {
          st.put({ k: e.k, v: e.v, src: e.src || '', t: now });
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  /* ==================== Native & HTTPS Translation Transport ==================== */
  const pendingNativeReqs = new Map();

  window.__onTranslateBatchResult = function (reqId, okOrObj, maybePayload) {
    const h = pendingNativeReqs.get(reqId);
    if (!h) return;
    pendingNativeReqs.delete(reqId);
    clearTimeout(h.timer);
    let ok = false;
    let payload = null;
    let errMsg = '';
    if (typeof okOrObj === 'boolean') {
      ok = okOrObj;
      if (ok) {
        try { payload = typeof maybePayload === 'string' ? JSON.parse(maybePayload) : maybePayload; } catch { payload = null; }
      } else {
        errMsg = typeof maybePayload === 'string' ? maybePayload : 'Translation request failed.';
      }
    } else if (okOrObj && typeof okOrObj === 'object') {
      ok = !!okOrObj.ok;
      payload = okOrObj;
      errMsg = okOrObj.error || 'Translation request failed.';
    }
    if (!ok || !payload) {
      const msg = String(errMsg || 'Translation request failed.');
      const err = new Error(msg.replace(/^MODEL_(NOT_INSTALLED|UNSUPPORTED):[^:]*:/, '').replace(/^CANCELLED:/, ''));
      if (msg.startsWith('MODEL_NOT_INSTALLED:')) {
        const parts = msg.split(':');
        err.code = 'MODEL_NOT_INSTALLED';
        err.missingCodes = (parts[1] || '').split(',').filter(Boolean);
        err.message = parts.slice(2).join(':') || 'Download required offline language pack(s) first.';
      } else if (msg.startsWith('MODEL_UNSUPPORTED:')) {
        err.code = 'MODEL_UNSUPPORTED';
        err.message = msg.slice('MODEL_UNSUPPORTED:'.length);
      } else if (msg.startsWith('CANCELLED:')) {
        err.code = 'CANCELLED';
      }
      h.reject(err);
    } else {
      h.resolve({
        translations: Array.isArray(payload.translations) ? payload.translations : [],
        detectedSource: payload.detectedSource || ''
      });
    }
  };

  const pendingListReqs = new Map();
  const pendingPairReqs = new Map();
  const modelListeners = new Set();

  window.__onMlkitList = function (reqId, rawJson) {
    const h = pendingListReqs.get(reqId);
    if (!h) return;
    pendingListReqs.delete(reqId);
    clearTimeout(h.timer);
    try { h.resolve(JSON.parse(rawJson || '{}')); } catch { h.resolve({ models: [], installedCount: 0, totalInstalledMb: 0 }); }
  };

  window.__onMlkitPairCheck = function (reqId, rawJson) {
    const h = pendingPairReqs.get(reqId);
    if (!h) return;
    pendingPairReqs.delete(reqId);
    clearTimeout(h.timer);
    try { h.resolve(JSON.parse(rawJson || '{}')); } catch { h.resolve({ ok: false, allReady: false, missing: [], downloading: [], unsupported: [] }); }
  };

  window.__onOfflineModelEvent = function (rawJson) {
    let ev = {};
    try { ev = JSON.parse(rawJson || '{}'); } catch { }
    if (ev && !ev.state) {
      if (ev.event === 'download') ev.state = ev.ok ? 'ready' : 'error';
      else if (ev.event === 'progress') ev.state = 'progress';
      else if (ev.event === 'cancelled') ev.state = 'cancelled';
      else if (ev.event === 'delete' && ev.ok) ev.state = 'deleted';
    }
    for (const cb of modelListeners) {
      try { cb(ev); } catch { }
    }
  };

  function getDeviceCapabilities() {
    if (window.Android && typeof window.Android.getDeviceAiCapabilities === 'function') {
      try { return JSON.parse(window.Android.getDeviceAiCapabilities() || '{}'); } catch { }
    }
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    const memGb = (typeof navigator !== 'undefined' && navigator.deviceMemory) || 4;
    return {
      totalRamMb: Math.round(memGb * 1024),
      availRamMb: Math.round(memGb * 512),
      lowMemory: false,
      freeStorageMb: 2048,
      cpuCores: cores,
      mlkitSupported: false,
      compatibleForOfflineModels: true,
      ocrEngine: 'On-Device Tesseract LSTM',
      summarizerEngine: 'On-Device LexRank + BM25 Grounded NLP'
    };
  }

  function listLanguagePacks() {
    if (window.Android && typeof window.Android.mlkitListModels === 'function') {
      const reqId = 'ml_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
      return new Promise((resolve) => {
        const timer = setTimeout(() => { pendingListReqs.delete(reqId); resolve({ models: [], installedCount: 0, totalInstalledMb: 0 }); }, 6000);
        pendingListReqs.set(reqId, {
          resolve: (res) => {
            if (res && Array.isArray(res.models)) {
              res.models = res.models.map((m) => ({
                ...m,
                bundled: false
              }));
            }
            resolve(res);
          },
          timer
        });
        try { window.Android.mlkitListModels(reqId); } catch { clearTimeout(timer); pendingListReqs.delete(reqId); resolve({ models: [], installedCount: 0, totalInstalledMb: 0 }); }
      });
    }
    const bundledCheck = (code) => String(code || '').toLowerCase() === 'en';
    const models = Object.entries(LANG_META)
      .filter(([n]) => n !== 'Auto')
      .map(([name, m]) => {
        const code = toModelCode(m.code);
        const bundled = bundledCheck(code);
        return {
          code,
          name,
          offlineSupported: m.code !== 'ml' && m.code !== 'pa',
          bundled,
          approxMb: bundled ? 0 : ((m.code === 'ml' || m.code === 'pa') ? 0 : 30),
          rtl: m.rtl,
          installed: bundled,
          downloading: false,
          status: (m.code === 'ml' || m.code === 'pa') ? 'unsupported' : (bundled ? 'installed' : 'missing')
        };
      });
    const inst = models.filter((m) => m.installed && !m.bundled).length;
    return Promise.resolve({ models, installedCount: inst, totalInstalledMb: inst * 30 });
  }

  /**
   * Always queries live model availability (never trusts stale cached booleans).
   * Distinguishes installed, downloading, missing, and unsupported.
   */
  function checkTranslationModels(fromLang, toLang) {
    const srcCode = toModelCode(fromLang || 'Auto');
    const dstCode = toModelCode(toLang || 'Spanish');
    if (window.Android && typeof window.Android.mlkitCheckPairAvailability === 'function') {
      const reqId = 'pr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingPairReqs.delete(reqId);
          resolve({ ok: false, allReady: false, srcCode, dstCode, required: [], missing: [], downloading: [], unsupported: [], message: 'Timed out checking offline models.' });
        }, 6000);
        pendingPairReqs.set(reqId, { resolve, timer });
        try {
          window.Android.mlkitCheckPairAvailability(reqId, srcCode, dstCode);
        } catch {
          clearTimeout(timer);
          pendingPairReqs.delete(reqId);
          resolve({ ok: false, allReady: false, srcCode, dstCode, required: [], missing: [], downloading: [], unsupported: [] });
        }
      });
    }
    const unsupported = [];
    const checkUnsupported = (c) => (c === 'ml' || c === 'pa');
    if (srcCode !== 'auto' && srcCode !== 'und' && checkUnsupported(srcCode)) {
      unsupported.push({ code: srcCode, name: codeToDisplayName(srcCode) });
    }
    if (checkUnsupported(dstCode)) {
      unsupported.push({ code: dstCode, name: codeToDisplayName(dstCode) });
    }
    if (unsupported.length) {
      return Promise.resolve({
        ok: false, allReady: false, srcCode, dstCode, required: [], missing: [], downloading: [], unsupported,
        message: `${unsupported[0].name} offline pack is not supported by on-device ML Kit.`
      });
    }
    if (srcCode !== 'auto' && srcCode !== 'und' && srcCode === dstCode) {
      return Promise.resolve({ ok: true, allReady: true, sameLanguage: true, srcCode, dstCode, required: [], missing: [], downloading: [], unsupported: [] });
    }
    const neededCodes = [];
    if (srcCode !== 'auto' && srcCode !== 'und' && srcCode !== 'en') neededCodes.push(srcCode);
    if (dstCode && dstCode !== 'en' && !neededCodes.includes(dstCode)) neededCodes.push(dstCode);
    const missing = neededCodes.map((c) => ({ code: c, name: codeToDisplayName(c), approxMb: 31, installed: false, downloading: false, status: 'missing' }));
    const required = [
      ...missing,
      { code: 'en', name: 'English', approxMb: 30, installed: true, downloading: false, status: 'installed' }
    ];
    return Promise.resolve({
      ok: true,
      allReady: missing.length === 0,
      sameLanguage: false,
      srcCode,
      dstCode,
      required,
      missing,
      downloading: [],
      unsupported: []
    });
  }

  function downloadLanguagePack(code, requireWifi = false) {
    const norm = toModelCode(code);
    if (window.Android && typeof window.Android.mlkitDownloadModel === 'function') {
      window.Android.mlkitDownloadModel(norm, !!requireWifi);
      return true;
    }
    return false;
  }

  function cancelLanguagePackDownload(code) {
    const norm = toModelCode(code);
    if (window.Android && typeof window.Android.mlkitCancelDownload === 'function') {
      window.Android.mlkitCancelDownload(norm);
      return true;
    }
    return false;
  }

  function deleteLanguagePack(code) {
    const norm = toModelCode(code);
    if (window.Android && typeof window.Android.mlkitDeleteModel === 'function') {
      window.Android.mlkitDeleteModel(norm);
      return true;
    }
    return false;
  }

  /* ==================== M9 Indic Quality Controls: Glossary, Placeholders, Segmentation, Post-Validation ==================== */
  const INDIC_CODES = new Set(['hi', 'kn', 'te', 'ta', 'ml', 'mr', 'bn', 'gu', 'pa']);

  const GLOSSARY_MAP = {
    hi: {
      'project guide': 'परियोजना मार्गदर्शक',
      'department of cse': 'सीएसई विभाग',
      'computer science and engineering': 'कंप्यूटर विज्ञान और अभियांत्रिकी',
      'literature survey': 'साहित्य समीक्षा',
      'problem statement': 'समस्या विवरण',
      'methodology': 'कार्यप्रणाली',
      'abstract': 'सारांश',
      'conclusion': 'निष्कर्ष',
      'references': 'संदर्भ',
      'acknowledgement': 'आभार',
      'bachelor of engineering': 'बैचलर ऑफ इंजीनियरिंग',
      'submitted by': 'प्रस्तुतकर्ता',
      'guided by': 'मार्गदर्शक'
    },
    kn: {
      'project guide': 'ಪ್ರಾಜೆಕ್ಟ್ ಮಾರ್ಗದರ್ಶಕರು',
      'department of cse': 'ಸಿಎಸ್‌ಇ ವಿಭಾಗ',
      'computer science and engineering': 'ಕಂಪ್ಯೂಟರ್ ಸೈನ್ಸ್ ಮತ್ತು ಎಂಜಿನಿಯರಿಂಗ್',
      'literature survey': 'ಸಾಹಿತ್ಯ ಸಮೀಕ್ಷೆ',
      'problem statement': 'ಸಮಸ್ಯೆಯ ನಿರೂಪಣೆ',
      'methodology': 'ಕಾರ್ಯವಿಧಾನ',
      'abstract': 'ಸಾರಾಂಶ',
      'conclusion': 'ಉಪಸಂಹಾರ',
      'references': 'ಉಲ್ಲೇಖಗಳು',
      'acknowledgement': 'ಕೃತಜ್ಞತೆಗಳು',
      'bachelor of engineering': 'ಬ್ಯಾಚುಲರ್ ಆಫ್ ಎಂಜಿನಿಯರಿಂಗ್',
      'submitted by': 'ಸಲ್ಲಿಸಿದವರು',
      'guided by': 'ಮಾರ್ಗದರ್ಶನ'
    },
    te: {
      'project guide': 'ప్రాజెక్ట్ గైడ్',
      'department of cse': 'సిఎస్‌ఇ విభాగం',
      'computer science and engineering': 'కంప్యూటర్ సైన్స్ మరియు ఇంజనీరింగ్',
      'literature survey': 'సాహిత్య సమీక్ష',
      'problem statement': 'సమస్య వివరణ',
      'methodology': 'పద్ధతి',
      'abstract': 'సారాంశం',
      'conclusion': 'ముగింపు',
      'references': 'సూచనలు',
      'acknowledgement': 'కృతజ్ఞతలు',
      'bachelor of engineering': 'బ్యాచిలర్ ఆఫ్ ఇంజనీరింగ్',
      'submitted by': 'సమర్పించినవారు',
      'guided by': 'మార్గదర్శకత్వం'
    },
    ta: {
      'project guide': 'திட்ட வழிகாட்டி',
      'department of cse': 'கணினி அறிவியல் துறை (CSE)',
      'computer science and engineering': 'கணினி அறிவியல் மற்றும் பொறியியல்',
      'literature survey': 'இலக்கிய ஆய்வு',
      'problem statement': 'பிரச்சனை அறிக்கை',
      'methodology': 'செயல்முறை',
      'abstract': 'சுருக்கம்',
      'conclusion': 'முடிவுரை',
      'references': 'மேற்கோள்கள்',
      'acknowledgement': 'நன்றியுரை',
      'bachelor of engineering': 'இளங்கலை பொறியியல்',
      'submitted by': 'சமர்ப்பித்தவர்',
      'guided by': 'வழிகாட்டியவர்'
    },
    ml: {
      'project guide': 'പ്രോജക്ട് ഗൈഡ്',
      'department of cse': 'സി.എസ്.ഇ വിഭാഗം',
      'computer science and engineering': 'കമ്പ്യൂട്ടർ സയൻസ് ആൻഡ് എഞ്ചിനീയറിംഗ്',
      'literature survey': 'സാഹിത്യ അവലോകനം',
      'problem statement': 'പ്രശ്ന വിവരണം',
      'methodology': 'രീതിശാസ്ത്രം',
      'abstract': 'സംഗ്രഹം',
      'conclusion': 'ഉപസംഹാരം',
      'references': 'റഫറൻസുകൾ',
      'acknowledgement': 'നന്ദി',
      'bachelor of engineering': 'ബാച്ചിലർ ഓഫ് എഞ്ചിനീയറിംഗ്',
      'submitted by': 'സമർപ്പിച്ചത്',
      'guided by': 'മാർഗ്ഗനിർദ്ദേശം'
    },
    mr: {
      'project guide': 'प्रकल्प मार्गदर्शक',
      'department of cse': 'सीएसई विभाग',
      'computer science and engineering': 'संगणक विज्ञान आणि अभियांत्रिकी',
      'abstract': 'सारांश',
      'conclusion': 'निष्कर्ष',
      'references': 'संदर्भ'
    }
  };

  function matchGlossaryExact(text, dstCode) {
    const gMap = GLOSSARY_MAP[dstCode];
    if (!gMap) return null;
    const norm = String(text || '').trim().toLowerCase().replace(/[:.\s]+$/g, '');
    return gMap[norm] || null;
  }

  function protectPlaceholders(text) {
    const saved = [];
    const s = String(text || '').normalize('NFC');
    const tokRe = /(https?:\/\/[^\s]+|www\.[^\s]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b|\b\d+[A-Z]{2,}\d+[A-Z0-9]*\b|\b[A-Z]{2,5}\d{3,}[A-Z0-9]*\b|`[^`]+`|\b\d+(?:\.\d+)?\s*(?:%|Hz|MB|GB|KB|ms|px|km|kg|cm|mm|V|A|W|°C|°F)\b)/g;
    const masked = s.replace(tokRe, (m) => {
      const idx = saved.length;
      saved.push(m);
      return `⟦${9100 + idx}⟧`;
    });
    return { masked, saved };
  }

  function restorePlaceholders(text, saved) {
    let out = String(text || '').normalize('NFC');
    let missingCount = 0;
    for (let i = 0; i < saved.length; i++) {
      const idNum = String(9100 + i);
      const markerRe = new RegExp(`(?:⟦\\s*${idNum}\\s*⟧|\\[\\s*${idNum}\\s*\\]|\\b${idNum}\\b)`, 'g');
      if (markerRe.test(out)) {
        out = out.replace(markerRe, saved[i]);
      } else {
        missingCount++;
        if (!out.includes(saved[i])) out += ' ' + saved[i];
      }
    }
    return { text: out.replace(/\s+/g, ' ').trim(), missingCount };
  }

  function segmentSentences(text) {
    const s = String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim();
    if (s.length < 95) return [s];
    const parts = s.split(/(?<=[.!?।])\s+(?=[A-Z0-9\u0900-\u0D7F])/);
    return parts.filter(Boolean).length > 1 ? parts.filter(Boolean) : [s];
  }

  // Post-check for malformed Indic sequences (dependent vowel matra without consonant base, double virama, stray ZWJ/ZWNJ)
  const INDIC_MATRAS_RE = '(?:[\\u093E-\\u094C\\u0962-\\u0963]|[\\u09BE-\\u09CC\\u09D7]|[\\u0A3E-\\u0A4C]|[\\u0ABE-\\u0ACC]|[\\u0B3E-\\u0B4C]|[\\u0BBE-\\u0BCC\\u0BD7]|[\\u0C3E-\\u0C4C\\u0C55-\\u0C56]|[\\u0CBE-\\u0CCC\\u0CD5-\\u0CD6]|[\\u0D3E-\\u0D4C\\u0D57])';
  const INDIC_VIRAMA_RE = '[\\u094D\\u09CD\\u0A4D\\u0ACD\\u0B4D\\u0BCD\\u0C4D\\u0CCD\\u0D4D]';
  const INDIC_INDEP_VOWEL_RE = '[\\u0904-\\u0914\\u0985-\\u0994\\u0A05-\\u0A14\\u0A85-\\u0A94\\u0B05-\\u0B14\\u0B85-\\u0B94\\u0C05-\\u0C14\\u0C85-\\u0C94\\u0D05-\\u0D14]';

  function validateIndicSegment(str, dstCode) {
    const s = String(str || '').normalize('NFC');
    if (!s.trim()) return { ok: false, reasons: ['empty'] };
    if (!INDIC_CODES.has(dstCode)) return { ok: true, reasons: [] };
    const reasons = [];
    if (new RegExp(`(?:^|[\\s.,;:!?()\\[\\]])${INDIC_MATRAS_RE}`).test(s)) {
      reasons.push('leading_matra_without_base');
    }
    if (new RegExp(`${INDIC_VIRAMA_RE}${INDIC_VIRAMA_RE}`).test(s)) {
      reasons.push('double_virama');
    }
    if (new RegExp(`${INDIC_VIRAMA_RE}${INDIC_INDEP_VOWEL_RE}`).test(s)) {
      reasons.push('virama_before_vowel');
    }
    if (new RegExp(`${INDIC_INDEP_VOWEL_RE}${INDIC_MATRAS_RE}`).test(s)) {
      reasons.push('matra_after_vowel');
    }
    if (/^\u200D|\u200D\s|\s\u200D|\s\u200C/.test(s)) {
      reasons.push('stray_zwj');
    }
    if (/⟦\d+⟧/.test(s)) {
      reasons.push('unresolved_placeholder');
    }
    return { ok: reasons.length === 0, reasons };
  }

  function repairIndicUnicode(str) {
    let s = String(str || '').normalize('NFC');
    s = s.replace(new RegExp(`(${INDIC_VIRAMA_RE})+`, 'g'), '$1');
    s = s.replace(new RegExp(`(^|[\\s.,;:!?()\\[\\]])${INDIC_MATRAS_RE}+`, 'g'), '$1');
    s = s.replace(/\s+([\u200C\u200D])/g, '$1').replace(/([\u200C\u200D])\s+/g, '$1 ');
    return s.replace(/\s+/g, ' ').trim();
  }

  function prewarm(fromLang, toLang) {
    if (window.PP_POOL && typeof window.PP_POOL.warmup === 'function') {
      try { window.PP_POOL.warmup(); } catch {}
    }
    const s = toModelCode(fromLang || 'English');
    const d = toModelCode(toLang || 'Spanish');
    if (window.INDIC_SHAPER && typeof window.INDIC_SHAPER.prewarmIndic === 'function') {
      const hint = { hi: ['deva', 'latn'], mr: ['deva', 'latn'], kn: ['knda', 'latn'], te: ['telu', 'latn'], ta: ['taml', 'latn'], ml: ['mlym', 'latn'], bn: ['beng', 'latn'], gu: ['gujr', 'latn'], pa: ['guru', 'latn'] }[d];
      window.INDIC_SHAPER.prewarmIndic(hint);
    }
    if (window.Android && typeof window.Android.mlkitPrewarm === 'function') {
      try { window.Android.mlkitPrewarm(s === 'auto' ? 'en' : s, d); } catch {}
    }
  }

  function translateViaAndroidBridge(srcCode, dstCode, texts) {
    const reqId = 'tr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingNativeReqs.delete(reqId);
        reject(new Error('Translation timed out.'));
      }, 60000);
      pendingNativeReqs.set(reqId, { resolve, reject, timer });
      try {
        window.Android.mlkitTranslateOfflineBatch(reqId, srcCode, dstCode, JSON.stringify(texts));
      } catch (err) {
        clearTimeout(timer);
        pendingNativeReqs.delete(reqId);
        reject(err);
      }
    });
  }

  const LATIN_CODES = new Set(['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'tr', 'pl', 'sv', 'id', 'vi']);

  async function translateTexts(texts, fromLang, toLang, onProgress, signal, trOpts = {}) {
    const srcCode = toModelCode(fromLang);
    const dstCode = toModelCode(toLang);
    const cleaned = texts.map((t) => String(t || '').normalize('NFC').replace(/\s+/g, ' ').trim());
    const out = cleaned.slice();
    const stats = { glossaryHits: 0, placeholdersProtected: 0, sentencesSegmented: 0, validationIssues: 0, retranslatedCount: 0, repairedCount: 0, keptSameLangCount: 0 };

    // Sentence segmentation + glossary match + placeholder masking per unique text block
    const uniqueByKey = new Map();
    const blockPlans = cleaned.map((blockStr, bi) => {
      if (!blockStr || /^[\d\s.,:%$€£¥₹+\-–—/()[\]#@*•▪◦]+$/.test(blockStr)) return null;
      const gExact = srcCode !== dstCode ? matchGlossaryExact(blockStr, dstCode) : null;
      if (gExact) {
        stats.glossaryHits++;
        out[bi] = gExact.normalize('NFC');
        return null;
      }
      const sents = segmentSentences(blockStr);
      if (sents.length > 1) stats.sentencesSegmented += sents.length;
      return sents.map((sent) => {
        const gSent = srcCode !== dstCode ? matchGlossaryExact(sent, dstCode) : null;
        if (gSent) { stats.glossaryHits++; return { direct: gSent.normalize('NFC') }; }
        const prot = protectPlaceholders(sent);
        if (prot.saved.length) stats.placeholdersProtected += prot.saved.length;
        const k = cacheKey(srcCode, dstCode, prot.masked);
        let entry = uniqueByKey.get(k);
        if (!entry) {
          entry = { key: k, text: prot.masked, origSent: sent, saved: prot.saved, translated: '' };
          uniqueByKey.set(k, entry);
        }
        return { entry, saved: prot.saved };
      });
    });

    if (!uniqueByKey.size) {
      if (onProgress) onProgress(1);
      if (srcCode === 'auto' && !trOpts.confirmedAuto) {
        const err = new Error('Could not detect any translatable language (only numbers, URLs, or symbols found). Choose the source language manually or confirm.');
        err.code = 'LOW_CONFIDENCE_LANG';
        err.detectedCode = 'und';
        err.confidence = 0.1;
        throw err;
      }
      return { translations: out, detectedSource: 'und', detectedConfidence: 0.1, langBreakdown: {}, validationStats: stats };
    }

    const needKeys = [...uniqueByKey.keys()];
    const cached = await cacheGetMany(needKeys);
    const missingItems = [];
    let detectedSource = '';
    let detectedConfidence = srcCode === 'auto' ? 0 : 1.0;

    for (const entry of uniqueByKey.values()) {
      const hit = cached.get(entry.key);
      if (hit && srcCode !== dstCode) {
        entry.translated = hit.v.normalize('NFC');
        if (!detectedSource && hit.src) detectedSource = hit.src;
      } else if (srcCode === dstCode && fromLang !== 'Auto') {
        entry.translated = entry.origSent;
      } else {
        missingItems.push(entry);
      }
    }

    const finalizeOutputs = () => {
      for (let bi = 0; bi < blockPlans.length; bi++) {
        const plan = blockPlans[bi];
        if (!plan) continue;
        const joined = plan.map((seg) => {
          if (seg.direct) return seg.direct;
          const rawTr = (seg.entry && seg.entry.translated) || seg.entry.origSent;
          const rest = restorePlaceholders(rawTr, seg.saved);
          return rest.text;
        }).join(' ').replace(/\s+/g, ' ').trim().normalize('NFC');
        out[bi] = joined || cleaned[bi];
      }
    };

    if (!missingItems.length) {
      finalizeOutputs();
      if (onProgress) onProgress(1);
      return { translations: out, detectedSource: detectedSource || (srcCode === 'auto' ? 'en' : srcCode), detectedConfidence: detectedConfidence || 0.9, langBreakdown: {}, validationStats: stats };
    }

    const useAndroidOffline = !!(window.Android && typeof window.Android.mlkitTranslateOfflineBatch === 'function');
    const offlineMt = window.OfflineTranslator;

    // Document-level language detection when source is Auto.
    // Prevents stray Latin citations/loanwords (e.g. "et al.", "de", "la") inside an English PDF
    // from splitting off a bogus "fr" batch that triggers a French download when target is Kannada.
    let effectiveInitSrc = srcCode;
    const langWeights = {};
    if (effectiveInitSrc === 'auto' && offlineMt && offlineMt.detectLanguage) {
      const sampleStrings = missingItems.slice(0, 48).map((x) => x.origSent || x.text);
      const detInfo = offlineMt.detectLanguage(sampleStrings);
      effectiveInitSrc = toModelCode((detInfo && detInfo.code) || 'und');
      detectedConfidence = (detInfo && typeof detInfo.confidence === 'number') ? detInfo.confidence : 0.5;
      if ((effectiveInitSrc === 'und' || detectedConfidence < 0.60) && trOpts.resolvedSourceCode && trOpts.resolvedSourceCode !== 'auto' && trOpts.resolvedSourceCode !== 'und') {
        effectiveInitSrc = toModelCode(trOpts.resolvedSourceCode);
        if (detectedConfidence < 0.72) detectedConfidence = 0.85;
      }
      detectedSource = effectiveInitSrc;

      for (const item of missingItems) {
        const rawSeg = item.origSent || item.text || '';
        const segDet = offlineMt.detectLanguage(rawSeg);
        const segCode = segDet && segDet.code ? toModelCode(segDet.code) : 'und';
        const isNonLatinSeg = /[\u0900-\u0cff\u0600-\u06ff\u0400-\u04ff\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0e00-\u0e7f]/.test(rawSeg);
        if (segCode !== 'und' && (segDet.confidence >= 0.72 || isNonLatinSeg)) {
          item._candSrc = segCode;
          item._candConf = segDet.confidence || 0.8;
          item._candLen = rawSeg.length;
          item._isNonLatin = isNonLatinSeg;
          langWeights[segCode] = (langWeights[segCode] || 0) + rawSeg.length;
        }
      }
      const ranked = Object.entries(langWeights).sort((a, b) => b[1] - a[1]);
      if (ranked.length && (effectiveInitSrc === 'und' || ranked[0][1] > 20)) {
        effectiveInitSrc = ranked[0][0];
        detectedSource = effectiveInitSrc;
        if (detectedConfidence < 0.72 && ranked[0][1] >= 40) detectedConfidence = 0.88;
      }

      if (!trOpts.confirmedAuto && (effectiveInitSrc === 'und' || detectedConfidence < 0.60)) {
        const err = new Error(
          effectiveInitSrc === 'und'
            ? 'Could not detect a clear language in this PDF. Choose the source language manually.'
            : `Detected ${codeToDisplayName(effectiveInitSrc)} with low confidence (${Math.round(detectedConfidence * 100)}%). Confirm or change source language.`
        );
        err.code = 'LOW_CONFIDENCE_LANG';
        err.detectedCode = effectiveInitSrc;
        err.confidence = detectedConfidence;
        throw err;
      }
      if (effectiveInitSrc === 'und') effectiveInitSrc = 'en';

      const totalLangChars = Object.values(langWeights).reduce((a, b) => a + b, 0) || 1;
      const docIsLatin = LATIN_CODES.has(effectiveInitSrc);
      for (const item of missingItems) {
        const cand = item._candSrc;
        if (!cand || cand === 'und') continue;
        if (item._isNonLatin || !LATIN_CODES.has(cand)) {
          // Distinct non-Latin script (e.g. Hindi/Kannada/Arabic/Chinese blocks) always preserved accurately
          item._srcCode = cand;
        } else if (!docIsLatin) {
          // Non-Latin document with a full Latin block
          if ((item._candLen >= 24 && item._candConf >= 0.78) || cand === dstCode) item._srcCode = cand;
        } else if (cand === effectiveInitSrc) {
          item._srcCode = cand;
        } else if (cand === dstCode && item._candConf >= 0.88 && item._candLen >= 28) {
          // Mixed En+Fr document targeting Fr: keep real target-language paragraphs untouched
          item._srcCode = cand;
        } else if (item._candLen >= 220 && item._candConf >= 0.92 && ((langWeights[cand] || 0) / totalLangChars) >= 0.25) {
          // Only split out another foreign Latin language when it is a substantial section of the PDF
          item._srcCode = cand;
        }
        // Otherwise leave item._srcCode unset so it inherits dominant doc source effectiveInitSrc
      }
    }

    // Preserve blocks already written in target language (handles mixed-language En+Hi -> En cleanly)
    const workItems = [];
    for (const item of missingItems) {
      const segSrc = item._srcCode || (effectiveInitSrc === 'auto' ? 'en' : effectiveInitSrc);
      item._srcCode = segSrc;
      if (srcCode === 'auto' && segSrc === dstCode) {
        item.translated = item.origSent;
        stats.keptSameLangCount++;
      } else {
        workItems.push(item);
      }
    }

    if (!workItems.length) {
      finalizeOutputs();
      if (onProgress) onProgress(1);
      return { translations: out, detectedSource: detectedSource || effectiveInitSrc, detectedConfidence: detectedConfidence || 0.9, langBreakdown: langWeights, validationStats: stats };
    }

    const groupsBySrc = new Map();
    for (const item of workItems) {
      const sc = item._srcCode || 'en';
      if (!groupsBySrc.has(sc)) groupsBySrc.set(sc, []);
      groupsBySrc.get(sc).push(item);
    }

    if (!useAndroidOffline) {
      const firstSrc = [...groupsBySrc.keys()][0] || 'en';
      const sameEn = firstSrc === 'en' && dstCode === 'en' && groupsBySrc.size === 1;
      if (!sameEn) {
        const targetName = toLang || codeToDisplayName(dstCode) || dstCode.toUpperCase();
        const pairErr = new Error(`Download ${targetName} pack (~32 MB) to translate offline.`);
        pairErr.code = 'MODEL_NOT_INSTALLED';
        pairErr.missingCodes = [...new Set([...groupsBySrc.keys(), dstCode])].filter((c) => c && c !== 'en' && c !== 'auto' && c !== 'und');
        throw pairErr;
      }
    }

    const batches = [];
    for (const [bSrc, list] of groupsBySrc.entries()) {
      list.sort((a, b) => b.text.length - a.text.length);
      let curBatch = [], curChars = 0;
      for (const item of list) {
        if (curBatch.length >= 32 || (curBatch.length > 0 && curChars + item.text.length > 4500)) {
          batches.push({ src: bSrc, items: curBatch });
          curBatch = []; curChars = 0;
        }
        curBatch.push(item); curChars += item.text.length;
      }
      if (curBatch.length) batches.push({ src: bSrc, items: curBatch });
    }

    const newCacheEntries = [];
    let doneBatches = 0;
    const processBatch = async (bi) => {
      const { src: batchSrc, items: batch } = batches[bi];
      const batchTexts = batch.map((x) => x.text);
      let res = null, lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (signal && signal.aborted) throw new Error('Translation cancelled.');
        try {
          if (batchSrc === dstCode) {
            res = { translations: batch.map((x) => x.origSent), detectedSource: batchSrc };
          } else if (useAndroidOffline) {
            res = await translateViaAndroidBridge(batchSrc, dstCode, batchTexts);
          } else {
            const targetName = toLang || codeToDisplayName(dstCode) || dstCode.toUpperCase();
            const err = new Error(`Download ${targetName} pack (~32 MB) to translate offline.`);
            err.code = 'MODEL_NOT_INSTALLED';
            err.missingCodes = [batchSrc, dstCode].filter((c) => c && c !== 'en' && c !== 'auto' && c !== 'und');
            throw err;
          }
          break;
        } catch (err) {
          lastErr = err;
          if (err && (err.code === 'MODEL_NOT_INSTALLED' || /model_not_installed|model_unsupported/i.test(String(err.message || '')))) {
            throw err;
          }
          if (attempt < 1) await new Promise((r) => setTimeout(r, 200));
        }
      }
      if (!res) throw lastErr || new Error('Translation failed.');
      if (!detectedSource && res.detectedSource) detectedSource = res.detectedSource;

      const retryQueue = [];
      for (let j = 0; j < batch.length; j++) {
        const entry = batch[j];
        let tr = (res.translations[j] != null && String(res.translations[j]).trim())
          ? String(res.translations[j]).normalize('NFC').trim()
          : entry.text;
        const vCheck = validateIndicSegment(tr, dstCode);
        if (!vCheck.ok) {
          stats.validationIssues++;
          retryQueue.push({ entry, prevTr: tr });
        } else {
          entry.translated = tr;
          newCacheEntries.push({ k: entry.key, v: tr, src: batchSrc });
        }
      }
      if (retryQueue.length && useAndroidOffline && batchSrc !== dstCode) {
        try {
          const cleanRetryInputs = retryQueue.map((q) => (q.entry.origSent || q.entry.text).replace(/[•▪◦]/g, '').trim());
          const retryRes = await translateViaAndroidBridge(batchSrc, dstCode, cleanRetryInputs);
          for (let ri = 0; ri < retryQueue.length; ri++) {
            stats.retranslatedCount++;
            let candidate = (retryRes.translations && retryRes.translations[ri])
              ? String(retryRes.translations[ri]).normalize('NFC').trim()
              : retryQueue[ri].prevTr;
            const rc = validateIndicSegment(candidate, dstCode);
            if (!rc.ok) {
              candidate = repairIndicUnicode(candidate);
              stats.repairedCount++;
            }
            retryQueue[ri].entry.translated = candidate;
            newCacheEntries.push({ k: retryQueue[ri].entry.key, v: candidate, src: batchSrc });
          }
        } catch {
          for (const q of retryQueue) {
            q.entry.translated = repairIndicUnicode(q.prevTr);
            stats.repairedCount++;
          }
        }
      } else {
        for (const q of retryQueue) {
          q.entry.translated = repairIndicUnicode(q.prevTr);
          stats.repairedCount++;
        }
      }

      doneBatches++;
      if (onProgress) onProgress(doneBatches / batches.length);
    };

    const workers = Math.min(4, batches.length);
    let nextIdx = 0;
    const runWorker = async () => {
      while (nextIdx < batches.length) {
        if (signal && signal.aborted) throw new Error('Translation cancelled.');
        const bi = nextIdx++;
        await processBatch(bi);
      }
    };
    await Promise.all(Array.from({ length: workers }, runWorker));

    finalizeOutputs();
    if (newCacheEntries.length) {
      await cachePutMany(newCacheEntries);
    }

    return {
      translations: out,
      detectedSource: detectedSource || effectiveInitSrc || 'en',
      detectedConfidence: detectedConfidence || 0.88,
      langBreakdown: langWeights,
      validationStats: stats
    };
  }

  /* ==================== Page Extraction & Layout Analysis ==================== */
  function sampleEdgeBackgroundHex(ctx, pageH, x, y, w, h, scale) {
    try {
      const px = Math.max(0, Math.floor(x * scale));
      const py = Math.max(0, Math.floor((pageH - (y + h)) * scale));
      const pw = Math.max(4, Math.min(ctx.canvas.width - px, Math.ceil(w * scale)));
      const ph = Math.max(4, Math.min(ctx.canvas.height - py, Math.ceil(h * scale)));
      const data = ctx.getImageData(px, py, pw, ph).data;
      const bins = new Map();
      const step = Math.max(1, Math.floor((pw + ph) / 30));
      const addPx = (ix, iy) => {
        const p = (iy * pw + ix) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const cur = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 };
        cur.n++; cur.r += r; cur.g += g; cur.b += b;
        bins.set(k, cur);
      };
      for (let xx = 0; xx < pw; xx += step) {
        addPx(xx, 0);
        addPx(xx, ph - 1);
      }
      for (let yy = 0; yy < ph; yy += step) {
        addPx(0, yy);
        addPx(pw - 1, yy);
      }
      let best = { n: 1, r: 255, g: 255, b: 255 };
      for (const e of bins.values()) {
        if (e.n > best.n) best = e;
      }
      const r = Math.round(best.r / best.n);
      const g = Math.round(best.g / best.n);
      const b = Math.round(best.b / best.n);
      return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    } catch {
      return '#ffffff';
    }
  }

  function joinLineRunsText(runs) {
    let s = '';
    let prevEnd = null;
    for (const r of runs) {
      if (prevEnd !== null) {
        const gap = r.x - prevEnd;
        if (gap > Math.max(r.sz * 0.16, 1.2) && !/\s$/.test(s) && !/^\s/.test(r.str)) {
          s += ' ';
        }
      }
      s += r.str;
      prevEnd = r.x + r.w;
    }
    return s.replace(/^[\ue000-\uf8ff]\s*/, '• ')
      .replace(/[\ue000-\uf8ff]/g, '')
      .replace(/[ \u00a0]+/g, ' ')
      .trim();
  }

  function isSameClusterStyle(a, b) {
    if (Math.abs(a.fontSize - b.fontSize) > 1.3) return false;
    if (a.bold !== b.bold) return false;
    if (a.color !== b.color) return false;
    return true;
  }

  async function extractPageBlocks(pdfJsPage, pageIndex, totalPages, onStatus, trOpts = {}) {
    const vp = pdfJsPage.getViewport({ scale: 1 });
    const pageW = vp.width;
    const pageH = vp.height;

    const ops = window.PDF_STRUCT && window.PDF_STRUCT.extractOpSignals
      ? await window.PDF_STRUCT.extractOpSignals(pdfJsPage, pageW, pageH)
      : { textEvents: [], hLines: [], fillRects: [], images: [] };

    const tc = await pdfJsPage.getTextContent();
    const rawItems = (tc.items || []).filter((it) => it && it.str && it.str.trim());

    // Render page canvas if scanned OR needed for fallback color sampling (>= 300 DPI in Maximum quality mode)
    let rastCanvas = null, rastCtx = null;
    const isSmallQ = trOpts && trOpts.quality === 'small';
    const rastScale = isSmallQ
      ? Math.min(3.0, 2400 / Math.max(pageW, pageH))
      : Math.max(4.17, Math.min(5.56, 3000 / Math.max(pageW, pageH)));

    const ensureRaster = async () => {
      if (rastCtx) return rastCtx;
      const rvp = pdfJsPage.getViewport({ scale: rastScale });
      rastCanvas = document.createElement('canvas');
      rastCanvas.width = Math.ceil(rvp.width);
      rastCanvas.height = Math.ceil(rvp.height);
      rastCtx = rastCanvas.getContext('2d', { willReadFrequently: true });
      rastCtx.fillStyle = '#ffffff';
      rastCtx.fillRect(0, 0, rastCanvas.width, rastCanvas.height);
      await pdfJsPage.render({ canvasContext: rastCtx, viewport: rvp }).promise;
      return rastCtx;
    };

    // Run OCR only when a page has zero embedded text (never misclassify native/XObject text pages)
    const visibleCharCount = rawItems.reduce((a, it) => a + it.str.trim().length, 0);
    if (visibleCharCount === 0 && rawItems.length === 0) {
      if (onStatus) onStatus(`Scanning page ${pageIndex + 1}/${totalPages}…`);
      await ensureRaster();
      let ocrLines = [];
      try {
        const srcC = trOpts && trOpts.from && trOpts.from !== 'Auto' ? langInfo(trOpts.from).code : 'auto';
        const ocrLang = (trOpts && trOpts.ocrLang) || (
          (srcC === 'hi' || srcC === 'mr') ? 'hin' :
          srcC === 'kn' ? 'kan' :
          srcC === 'auto' ? 'eng+hin+kan' : 'eng'
        );
        const w = await window.PDF_STRUCT.getTesseractWorker(ocrLang);
        const res = await w.recognize(rastCanvas);
        const k = pageW / rastCanvas.width;
        for (const l of (res.data && res.data.lines) || []) {
          const txt = (l.text || '').trim();
          if (!txt) continue;
          const bx0 = l.bbox.x0 * k;
          const bw = Math.max(12, (l.bbox.x1 - l.bbox.x0) * k);
          const bh = Math.max(7, (l.bbox.y1 - l.bbox.y0) * k);
          const baseY = pageH - l.bbox.y0 * k - bh * 0.84;
          const sz = Math.max(7, +(bh * 0.78).toFixed(1));
          const bg = sampleEdgeBackgroundHex(rastCtx, pageH, bx0, baseY - sz * 0.25, bw, bh, rastScale);
          const fg = window.PDF_STRUCT.sampleCanvasTextColor
            ? window.PDF_STRUCT.sampleCanvasTextColor(rastCtx, pageH, bx0, baseY, bw, sz, rastScale)
            : '#111111';
          ocrLines.push({
            id: `p${pageIndex}_o${ocrLines.length}`,
            pageIndex,
            isOcr: true,
            text: txt,
            x: bx0,
            y: baseY,
            w: bw,
            h: bh,
            maxW: Math.min(bw * 1.15, Math.max(bw, pageW - bx0 - 18)),
            maxH: bh * 1.45,
            fontSize: sz,
            fontFamily: 'Arial',
            bold: false,
            italic: false,
            underline: false,
            strikethrough: false,
            color: fg === bg ? '#111111' : fg,
            alpha: 1,
            bgColor: bg,
            highlight: null,
            align: 'left',
            lineSpacing: 1.22,
            angleDeg: 0,
            linesCount: 1
          });
        }
      } catch (err) {
        // Ignore OCR error on blank decorative pages
      }
      if (rastCanvas) { rastCanvas.width = rastCanvas.height = 1; }
      return { pageW, pageH, isScanned: true, blocks: ocrLines };
    }

    // Prepare fallback context lazily only if some text event has no op color
    const hasUncolored = ops.textEvents.some((ev) => !ev.color);
    if (hasUncolored) await ensureRaster();

    const runs = [];
    const rotatedBlocks = [];

    for (const it of rawItems) {
      const m = it.transform;
      const sx = m[0], sy = m[1];
      const sz = Math.max(4, Math.hypot(sx, sy) || Math.hypot(m[2], m[3]) || 11);
      const angleRad = Math.atan2(sy, sx);
      const angleDeg = (angleRad * 180) / Math.PI;
      const fontMeta = window.PDF_STRUCT && window.PDF_STRUCT.resolveFontMeta
        ? window.PDF_STRUCT.resolveFontMeta(pdfJsPage, tc.styles, it.fontName, m)
        : { fontFamily: 'Arial', fontSize: sz, bold: false, italic: false };
      const sig = window.PDF_STRUCT && window.PDF_STRUCT.matchItemToEvents
        ? window.PDF_STRUCT.matchItemToEvents(it, ops, rastCtx, pageH, rastScale)
        : { color: '#000000', alpha: 1, bold: false, underline: false, strikethrough: false, highlight: null };

      // Ignore invisible OCR layer text (renderMode === 3) so only visible or scanned text is processed
      if (sig.hiddenOcr) continue;

      const x = m[4];
      const y = m[5];
      const w = Math.max(4, it.width || (it.str.length * sz * 0.5));
      const run = {
        str: it.str,
        x,
        y,
        w,
        sz: fontMeta.fontSize,
        fontFamily: fontMeta.fontFamily,
        bold: !!(fontMeta.bold || sig.bold),
        italic: !!fontMeta.italic,
        underline: !!sig.underline,
        strikethrough: !!sig.strikethrough,
        color: sig.color || '#000000',
        alpha: typeof sig.alpha === 'number' ? sig.alpha : 1,
        highlight: sig.highlight || null,
        angleDeg
      };

      if (Math.abs(angleDeg) > 4) {
        const cleanRot = run.str.replace(/[\ue000-\uf8ff]/g, '').trim();
        if (cleanRot && !/^[\d.,:%$€£¥₹+\-–—/()]+$/.test(cleanRot)) {
          rotatedBlocks.push({
            id: `p${pageIndex}_r${rotatedBlocks.length}`,
            pageIndex,
            isOcr: false,
            text: cleanRot,
            x: run.x,
            y: run.y,
            w: run.w,
            h: run.sz * 1.2,
            maxW: Math.max(run.w * 1.35, 90),
            maxH: run.sz * 1.6,
            fontSize: run.sz,
            fontFamily: run.fontFamily,
            bold: run.bold,
            italic: run.italic,
            underline: run.underline,
            strikethrough: run.strikethrough,
            color: run.color,
            alpha: run.alpha,
            bgColor: null,
            highlight: run.highlight,
            align: 'left',
            lineSpacing: 1.2,
            angleDeg: run.angleDeg,
            linesCount: 1
          });
        }
      } else {
        runs.push(run);
      }
    }

    // Group horizontal runs into baseline rows, then split by wide horizontal gaps (columns / labels / cells)
    const rowBuckets = [];
    runs.sort((a, b) => b.y - a.y || a.x - b.x);
    for (const r of runs) {
      let row = rowBuckets.find((b) => Math.abs(b.y - r.y) <= Math.max(r.sz, b.sz) * 0.42);
      if (!row) {
        row = { y: r.y, sz: r.sz, runs: [] };
        rowBuckets.push(row);
      }
      row.runs.push(r);
      row.sz = Math.max(row.sz, r.sz);
    }

    const segments = [];
    for (const row of rowBuckets) {
      row.runs.sort((a, b) => a.x - b.x);
      let seg = [row.runs[0]];
      for (let i = 1; i < row.runs.length; i++) {
        const prev = row.runs[i - 1];
        const cur = row.runs[i];
        const gap = cur.x - (prev.x + prev.w);
        const splitThresh = Math.max(14, Math.max(prev.sz, cur.sz) * 1.35);
        const bigStyleChange = Math.abs(cur.sz - prev.sz) > 2.2;
        if (gap > splitThresh || bigStyleChange) {
          segments.push(seg);
          seg = [cur];
        } else {
          seg.push(cur);
        }
      }
      if (seg.length) segments.push(seg);
    }

    const lineObjs = [];
    for (const seg of segments) {
      const txt = joinLineRunsText(seg);
      if (!txt) continue;
      // Pick dominant style (longest non-whitespace run)
      let dom = seg[0], maxLen = -1;
      for (const s of seg) {
        const l = s.str.trim().length;
        if (l > maxLen) { maxLen = l; dom = s; }
      }
      const x0 = seg[0].x;
      const last = seg[seg.length - 1];
      const x1 = last.x + last.w;
      const y = seg.reduce((a, b) => a + b.y, 0) / seg.length;
      const maxSz = Math.max(...seg.map((s) => s.sz));
      lineObjs.push({
        text: txt,
        x0,
        x1,
        w: Math.max(8, x1 - x0),
        y,
        fontSize: maxSz,
        fontFamily: dom.fontFamily,
        bold: dom.bold,
        italic: dom.italic,
        underline: seg.every((s) => s.underline),
        strikethrough: seg.every((s) => s.strikethrough),
        color: dom.color,
        alpha: dom.alpha,
        highlight: dom.highlight
      });
    }

    // Merge consecutive lines into coherent paragraphs unless they are separate columns/labels/bullets
    const clusters = [];
    for (const ln of lineObjs) {
      const isBullet = /^([•\u2022\-\u2013▪◦]|\d+[.)]|[A-Za-z][.)])\s+/.test(ln.text);
      let target = null;
      if (!isBullet) {
        for (let i = clusters.length - 1; i >= 0; i--) {
          const cl = clusters[i];
          const last = cl.lines[cl.lines.length - 1];
          const dy = last.y - ln.y;
          if (dy <= 0) continue;
          if (dy > Math.max(last.fontSize, ln.fontSize) * 1.65) break;
          if (!isSameClusterStyle(last, ln)) continue;

          // Check left edge alignment or center alignment + horizontal overlap
          const leftAligned = Math.abs(cl.x0 - ln.x0) <= Math.max(10, ln.fontSize * 0.9);
          const centerAligned = Math.abs((cl.x0 + cl.x1) / 2 - (ln.x0 + ln.x1) / 2) <= 10;
          const overlap = Math.min(cl.x1, ln.x1) - Math.max(cl.x0, ln.x0);
          if ((leftAligned || centerAligned) && overlap > Math.min(cl.x1 - cl.x0, ln.w) * 0.35) {
            // Avoid merging if previous line ended significantly shorter than paragraph width (end of paragraph)
            const curMaxW = Math.max(...cl.lines.map((q) => q.w));
            if (cl.lines.length >= 2 && last.w < curMaxW * 0.62 && leftAligned) continue;
            // Check no horizontal separator rule strictly between last.y and ln.y across this x span
            const hasRuleBetween = ops.hLines.some((hl) =>
              hl.y < last.y - 1 && hl.y > ln.y + ln.fontSize * 0.7 &&
              hl.x0 < cl.x1 && hl.x1 > cl.x0
            );
            if (!hasRuleBetween) {
              target = cl;
              break;
            }
          }
        }
      }

      if (target) {
        target.lines.push(ln);
        target.x0 = Math.min(target.x0, ln.x0);
        target.x1 = Math.max(target.x1, ln.x1);
      } else {
        clusters.push({ lines: [ln], x0: ln.x0, x1: ln.x1 });
      }
    }

    // Build final blocks with neighbor-aware bounding boxes so translations never collide
    const blocks = clusters.map((cl, idx) => {
      const first = cl.lines[0];
      const last = cl.lines[cl.lines.length - 1];
      const cx0 = cl.x0;
      const cx1 = cl.x1;
      const bw = Math.max(10, cx1 - cx0);
      let lineSpacing = 1.24;
      if (cl.lines.length > 1) {
        let sumDy = 0;
        for (let i = 1; i < cl.lines.length; i++) sumDy += (cl.lines[i - 1].y - cl.lines[i].y);
        const avgDy = sumDy / (cl.lines.length - 1);
        lineSpacing = Math.max(1.05, Math.min(1.65, +(avgDy / first.fontSize).toFixed(2)));
      }
      // Infer alignment inside multi-line cluster or across page
      let align = 'left';
      if (cl.lines.length > 1) {
        const leftSpread = Math.max(...cl.lines.map((l) => Math.abs(l.x0 - cx0)));
        const rightSpread = Math.max(...cl.lines.map((l) => Math.abs(l.x1 - cx1)));
        const mid = (cx0 + cx1) / 2;
        const centerSpread = Math.max(...cl.lines.map((l) => Math.abs((l.x0 + l.x1) / 2 - mid)));
        if (centerSpread < leftSpread * 0.65 && centerSpread < rightSpread * 0.65 && centerSpread < 6) align = 'center';
        else if (rightSpread < leftSpread * 0.5 && rightSpread < 4) align = 'right';
      } else {
        const mid = (cx0 + cx1) / 2;
        if (Math.abs(mid - pageW / 2) < 12 && cx0 > 45 && pageW - cx1 > 45) align = 'center';
        else if (cx0 > pageW * 0.55 && pageW - cx1 < 55) align = 'right';
      }

      const fullText = cl.lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
      const topY = first.y + first.fontSize * 0.9;
      const botY = last.y - first.fontSize * 0.25;
      return {
        id: `p${pageIndex}_b${idx}`,
        pageIndex,
        isOcr: false,
        text: fullText,
        x: cx0,
        y: first.y,
        x1: cx1,
        topY,
        botY,
        w: bw,
        h: Math.max(first.fontSize * 1.2, topY - botY),
        fontSize: first.fontSize,
        fontFamily: first.fontFamily,
        bold: first.bold,
        italic: first.italic,
        underline: cl.lines.every((l) => l.underline),
        strikethrough: cl.lines.every((l) => l.strikethrough),
        color: first.color,
        alpha: first.alpha,
        bgColor: null,
        highlight: first.highlight,
        align,
        lineSpacing,
        angleDeg: 0,
        linesCount: cl.lines.length
      };
    });

    // Compute neighbor-bounded maxW & maxH for each block
    for (const blk of blocks) {
      let rightLimit = pageW - 14;
      let bottomLimit = 12;
      for (const other of blocks) {
        if (other === blk) continue;
        // Horizontally overlapping in y-band
        const yOverlap = Math.min(blk.topY, other.topY) - Math.max(blk.botY, other.botY);
        if (yOverlap > 2 && other.x > blk.x1 - 2) {
          rightLimit = Math.min(rightLimit, other.x - 5);
        }
        // Vertically overlapping in x-band below blk
        const xOverlap = Math.min(blk.x1 + 20, other.x1) - Math.max(blk.x, other.x);
        if (xOverlap > 4 && other.topY < blk.botY + 2) {
          bottomLimit = Math.max(bottomLimit, other.topY + 3);
        }
      }
      // Check if block sits inside a compact colored pill / table cell box (or header badge row)
      const isHeaderBadge = blk.linesCount === 1 && blk.topY > pageH * 0.88 && blk.w < pageW * 0.25;
      const pill = ops.fillRects.find((r) =>
        r.h > blk.fontSize * 0.9 && r.h < blk.fontSize * 3.6 &&
        r.w < pageW * 0.6 &&
        r.x <= blk.x + 2 && r.x + r.w >= blk.x1 - 2 &&
        r.y <= blk.botY + 3 && r.y + r.h >= blk.topY - 3
      );
      if (pill) {
        rightLimit = Math.min(rightLimit, pill.x + pill.w - 3);
        bottomLimit = Math.max(bottomLimit, pill.y + 2);
      }
      // Allow modest free expansion for short single lines when right space is genuinely clear,
      // without overflowing across columns/margins/pills.
      const freeW = Math.max(blk.w, rightLimit - blk.x);
      blk.maxW = pill
        ? Math.max(blk.w, freeW)
        : blk.linesCount === 1
          ? Math.min(freeW, Math.max(blk.w * 1.28, blk.w + 24))
          : Math.max(blk.w, Math.min(freeW, blk.w * 1.05));
      const freeH = Math.max(blk.h, blk.topY - bottomLimit);
      blk.maxH = (pill || isHeaderBadge)
        ? Math.max(blk.h, Math.min(freeH, pill ? pill.h - 2 : blk.h * 1.15))
        : blk.linesCount === 1
          ? Math.min(freeH, Math.max(blk.h * 2.1, blk.fontSize * 2.7))
          : Math.min(freeH, blk.h * 1.18 + 6);
    }

    if (rastCanvas) { rastCanvas.width = rastCanvas.height = 1; }
    return { pageW, pageH, isScanned: false, blocks: [...blocks, ...rotatedBlocks] };
  }

  /* ==================== Measurement, Wrapping & Rendering ==================== */
  const COMPLEX_CHAR_RE = /[\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\u0900-\u097f\u0980-\u09ff\u0a00-\u0a7f\u0a80-\u0aff\u0b00-\u0b7f\u0b80-\u0bff\u0c00-\u0c7f\u0c80-\u0cff\u0d00-\u0d7f\u0e00-\u0e7f\u1e00-\u1eff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

  const _fontGlyphCache = new WeakMap();
  function canEmbedFontEncode(font, text) {
    try {
      if (!font) return false;
      const fk = font.embedder && font.embedder.font;
      if (fk && typeof fk.glyphForCodePoint === 'function') {
        let cmap = _fontGlyphCache.get(fk);
        if (!cmap) { cmap = new Map(); _fontGlyphCache.set(fk, cmap); }
        for (const ch of text) {
          if (ch === '\n' || ch === '\r' || ch === ' ' || ch === '\t') continue;
          let ok = cmap.get(ch);
          if (ok === undefined) {
            const gl = fk.glyphForCodePoint(ch.codePointAt(0));
            ok = !!(gl && gl.id !== 0);
            if (cmap.size < 4096) cmap.set(ch, ok);
          }
          if (!ok) return false;
        }
        return true;
      }
      for (const ch of text) {
        if (ch === '\n' || ch === '\r' || ch === ' ' || ch === '\t') continue;
        if (!font.encodeText(ch)) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  function hexToPdfRgb(hex) {
    const h = String(hex || '#000000').replace('#', '');
    const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h.padEnd(6, '0');
    const r = parseInt(full.slice(0, 2), 16) / 255 || 0;
    const g = parseInt(full.slice(2, 4), 16) / 255 || 0;
    const b = parseInt(full.slice(4, 6), 16) / 255 || 0;
    return PDFLib.rgb(Math.min(1, Math.max(0, r)), Math.min(1, Math.max(0, g)), Math.min(1, Math.max(0, b)));
  }

  function cssFontStr(family, sizePx, bold, italic) {
    const stack = (window.PDF_STRUCT && window.PDF_STRUCT.FONT_STACKS && window.PDF_STRUCT.FONT_STACKS[family])
      || "system-ui, 'Noto Sans', Arial, sans-serif";
    return `${italic ? 'italic ' : ''}${bold ? '700 ' : ''}${sizePx}px ${stack}, system-ui, sans-serif`;
  }

  let _measureCanvas = null;
  function getMeasureCtx() {
    if (!_measureCanvas) _measureCanvas = document.createElement('canvas');
    return _measureCanvas.getContext('2d');
  }

  function wrapLinesWithWidth(text, measureFn, maxW) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [''];
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (measureFn(test) <= maxW || !cur) {
        cur = test;
      } else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function fitTextToBox(text, blk, targetInfo, pdfFontOrNull) {
    const minSz = Math.max(4.5, blk.fontSize * 0.52);
    const step = 0.4;
    const isRtl = !!(targetInfo && targetInfo.rtl);
    const hasNonAsciiComplex = COMPLEX_CHAR_RE.test(text || '');
    const useHarfBuzz = !!(
      isRtl ||
      hasNonAsciiComplex ||
      (pdfFontOrNull === null && !!(targetInfo && targetInfo.complex)) ||
      (pdfFontOrNull && !canEmbedFontEncode(pdfFontOrNull, text))
    );

    const ctx = getMeasureCtx();
    const measureAt = (str, sz) => {
      if (!useHarfBuzz && pdfFontOrNull) {
        try { return pdfFontOrNull.widthOfTextAtSize(str, sz); } catch { }
      }
      ctx.font = cssFontStr(blk.fontFamily, sz, blk.bold, blk.italic);
      return ctx.measureText(str).width;
    };

    const testFit = (sz) => {
      const curSz = +sz.toFixed(2);
      const lines = Math.abs(blk.angleDeg) > 4
        ? [text]
        : wrapLinesWithWidth(text, (s) => measureAt(s, curSz), blk.maxW);
      let maxLineW = 0;
      for (let i = 0; i < lines.length; i++) {
        const lw = measureAt(lines[i], curSz);
        if (lw > maxLineW) maxLineW = lw;
      }
      const totalH = curSz * 1.1 + Math.max(0, lines.length - 1) * curSz * blk.lineSpacing;
      return {
        sz: curSz,
        lines,
        fits: maxLineW <= blk.maxW + 0.5 && (blk.maxH <= 0 || totalH <= blk.maxH + 0.8)
      };
    };

    // Fast path: full size fits on first try; otherwise 5-step binary search instead of linear scan
    let best = testFit(blk.fontSize);
    if (!best.fits && blk.fontSize > minSz) {
      let lo = minSz, hi = blk.fontSize;
      best = testFit(minSz);
      if (best.fits) {
        for (let iter = 0; iter < 5 && hi - lo > 0.35; iter++) {
          const mid = (lo + hi) * 0.5;
          const cand = testFit(mid);
          if (cand.fits) {
            best = cand;
            lo = mid;
          } else {
            hi = mid;
          }
        }
      }
    }
    const bestSz = best.sz;
    const bestLines = best.lines;

    // Also compute final line widths for alignment
    const lineWidths = bestLines.map((l) => measureAt(l, bestSz));
    return { sz: bestSz, lines: bestLines, lineWidths, useHarfBuzz };
  }

  async function renderComplexBlockPng(blk, fit, rtl, quality) {
    const SCALE = quality === 'small' ? 4 : 6; // >= 432 DPI lossless PNG in Maximum quality mode
    const padX = Math.ceil(fit.sz * 0.25);
    const padTop = Math.ceil(fit.sz * 0.35);
    const padBot = Math.ceil(fit.sz * 0.35);
    const boxW = Math.max(blk.w, Math.min(blk.maxW, Math.max(...fit.lineWidths, 8)));
    const lh = fit.sz * blk.lineSpacing;
    const totalTextH = fit.sz * 1.05 + Math.max(0, fit.lines.length - 1) * lh;
    const logicalW = Math.max(12, boxW + padX * 2);
    const logicalH = Math.max(12, totalTextH + padTop + padBot);

    const c = document.createElement('canvas');
    c.width = Math.ceil(logicalW * SCALE);
    c.height = Math.ceil(logicalH * SCALE);
    const ctx = c.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.font = cssFontStr(blk.fontFamily, fit.sz, blk.bold, blk.italic);
    ctx.fillStyle = blk.color || '#000000';
    ctx.globalAlpha = typeof blk.alpha === 'number' ? blk.alpha : 1;
    ctx.textBaseline = 'alphabetic';

    let align = blk.align || 'left';
    if (rtl && align === 'left') align = 'right';
    ctx.textAlign = align;

    for (let i = 0; i < fit.lines.length; i++) {
      const baselineY = padTop + fit.sz * 0.85 + i * lh;
      let drawX = padX;
      if (align === 'center') drawX = padX + boxW / 2;
      else if (align === 'right') drawX = padX + boxW;
      ctx.fillText(fit.lines[i], drawX, baselineY);

      if (blk.underline || blk.strikethrough) {
        const lw = fit.lineWidths[i] || 0;
        const ux0 = align === 'right' ? drawX - lw : align === 'center' ? drawX - lw / 2 : drawX;
        ctx.strokeStyle = blk.color || '#000000';
        ctx.lineWidth = Math.max(0.7, fit.sz * 0.06);
        ctx.beginPath();
        if (blk.underline) {
          ctx.moveTo(ux0, baselineY + fit.sz * 0.14);
          ctx.lineTo(ux0 + lw, baselineY + fit.sz * 0.14);
        }
        if (blk.strikethrough) {
          ctx.moveTo(ux0, baselineY - fit.sz * 0.3);
          ctx.lineTo(ux0 + lw, baselineY - fit.sz * 0.3);
        }
        ctx.stroke();
      }
    }

    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    c.width = c.height = 1;
    return { bytes, logicalW, logicalH, padX, padTop, padBot, boxW };
  }

  /* ==================== PDF Assembly (KEEP LAYOUT & ONLY TEXT) ==================== */
  async function loadPdfFont(pdfDoc, embeddedMap, family, bold, italic) {
    const key = `${family}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
    if (embeddedMap.has(key)) return embeddedMap.get(key);
    try {
      const loader = window.PDF_EXPORT && window.PDF_EXPORT.loadFontBytes;
      if (loader) {
        const fontBytes = await loader(family, bold, italic);
        let font;
        try {
          font = await pdfDoc.embedFont(fontBytes, { subset: true });
        } catch {
          font = await pdfDoc.embedFont(fontBytes, { subset: false });
        }
        embeddedMap.set(key, font);
        return font;
      }
    } catch { }
    const std = PDFLib.StandardFonts[
      family === 'Times New Roman' || family === 'Cambria' || family === 'Georgia'
        ? (bold && italic ? 'TimesRomanBoldItalic' : bold ? 'TimesRomanBold' : italic ? 'TimesRomanItalic' : 'TimesRoman')
        : family === 'Courier New'
          ? (bold && italic ? 'CourierBoldOblique' : bold ? 'CourierBold' : italic ? 'CourierOblique' : 'Courier')
          : (bold && italic ? 'HelveticaBoldOblique' : bold ? 'HelveticaBold' : italic ? 'HelveticaOblique' : 'Helvetica')
    ];
    const fallback = await pdfDoc.embedFont(std);
    embeddedMap.set(key, fallback);
    return fallback;
  }

  async function buildKeepLayoutPdf(origBytes, pagesMeta, translations, targetInfo, onProgress, prof, quality) {
    const complexRe = /[\u0600-\u06FF\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;
    const indicRe = /[\u0900-\u0D7F]/;
    const hasIndic = INDIC_CODES.has(targetInfo && targetInfo.code) || translations.some((t) => indicRe.test(t || ''));
    const needsComplexRaster = !!(targetInfo && (targetInfo.rtl || targetInfo.useCanvas)) || translations.some((t) => complexRe.test(t || ''));

    // Vector Latin / Standard worker path when zero Indic / complex raster
    if (!hasIndic && !needsComplexRaster && window.PP_POOL && typeof window.PP_POOL.exec === 'function') {
      try {
        const tB0 = performance.now();
        const copy = (origBytes instanceof ArrayBuffer ? origBytes.slice(0) : new Uint8Array(origBytes).slice().buffer);
        const author = (typeof window.cfg !== 'undefined' && window.cfg && window.cfg.author) || '';
        const resBuf = await window.PP_POOL.exec('translateKeepLayoutWorker', {
          origBuf: copy,
          pagesMeta,
          translations,
          targetInfo: { code: targetInfo.code, rtl: !!targetInfo.rtl },
          author
        }, [copy]);
        if (prof) { prof.pdfBuildMs = Math.round(performance.now() - tB0); prof.workerUsed = true; }
        if (onProgress) onProgress(1);
        return new Uint8Array(resBuf);
      } catch {}
    }

    const tBuild0 = performance.now();
    let shapeMsAcc = 0, indicVectorBlocks = 0, rasterFallbackBlocks = 0;

    // Preserve original vector clarity, outlines/bookmarks, links, forms & metadata by mutating loaded doc in-place
    const hasNativePages = pagesMeta.some((p) => !p.isScanned);
    const baseBytes = hasNativePages && window.PDF_STRUCT && window.PDF_STRUCT.buildGraphicsOnlyPdfBytes
      ? await window.PDF_STRUCT.buildGraphicsOnlyPdfBytes(origBytes)
      : origBytes;

    const outDoc = await PDFLib.PDFDocument.load(baseBytes, { ignoreEncryption: true });
    if (typeof fontkit !== 'undefined') outDoc.registerFontkit(fontkit);

    const embeddedFonts = new Map();
    const indicFontStateMap = new Map();
    const fallbackArial = await loadPdfFont(outDoc, embeddedFonts, 'Arial', false, false);
    const uniqueFontSpecs = new Map();
    for (const pm of pagesMeta) {
      for (const blk of pm.blocks) {
        const fk = `${blk.fontFamily}|${blk.bold ? 1 : 0}|${blk.italic ? 1 : 0}`;
        if (!uniqueFontSpecs.has(fk)) uniqueFontSpecs.set(fk, [blk.fontFamily, blk.bold, blk.italic]);
      }
    }
    for (const [fam, bld, itl] of uniqueFontSpecs.values()) {
      await loadPdfFont(outDoc, embeddedFonts, fam, bld, itl);
    }

    let trIdx = 0;
    let tSlice = typeof performance !== 'undefined' ? performance.now() : 0;
    const yieldFrame = () => new Promise((r) => setTimeout(r, 0));
    await yieldFrame();
    const useVectorIndic = !!(window.INDIC_SHAPER && !targetInfo.rtl);

    for (let pi = 0; pi < pagesMeta.length; pi++) {
      await yieldFrame();
      tSlice = performance.now();
      const pm = pagesMeta[pi];
      const page = outDoc.getPage(pi);
      const rtl = !!targetInfo.rtl;

      for (const blk of pm.blocks) {
        if (typeof performance !== 'undefined' && performance.now() - tSlice > 3) {
          await yieldFrame();
          tSlice = performance.now();
        }
        const translated = (translations[trIdx++] || blk.text).normalize('NFC');
        const fk = `${blk.fontFamily}|${blk.bold ? 1 : 0}|${blk.italic ? 1 : 0}`;
        const primaryFont = embeddedFonts.get(fk) || await loadPdfFont(outDoc, embeddedFonts, blk.fontFamily, blk.bold, blk.italic);
        const isIndicTxt = useVectorIndic && window.INDIC_SHAPER.hasIndicScript(translated);
        const fit = fitTextToBox(translated, blk, targetInfo, isIndicTxt ? null : (primaryFont || fallbackArial));

        // Measure more tightly for Indic vector glyphs when HarfBuzz is active
        if (isIndicTxt && fit.lines.length > 0) {
          const ts0 = performance.now();
          let szNow = fit.sz;
          for (let iter = 0; iter < 4; iter++) {
            const ws = await Promise.all(fit.lines.map((ln) => window.INDIC_SHAPER.measureTextWidth(ln, szNow)));
            const maxW = Math.max(...ws, 1);
            if (maxW <= blk.maxW + 0.5 || szNow <= Math.max(4.5, blk.fontSize * 0.52)) {
              fit.lineWidths = ws;
              fit.sz = szNow;
              break;
            }
            szNow = Math.max(4.5, szNow * Math.min(0.95, blk.maxW / maxW));
            fit.lineWidths = await Promise.all(fit.lines.map((ln) => window.INDIC_SHAPER.measureTextWidth(ln, szNow)));
            fit.sz = szNow;
          }
          shapeMsAcc += performance.now() - ts0;
        }

        // On scanned pages, mask old raster text with sampled background color
        if (pm.isScanned && blk.bgColor) {
          page.drawRectangle({
            x: Math.max(0, blk.x - 1.5),
            y: Math.max(0, blk.y - blk.fontSize * 0.35),
            width: Math.min(pm.pageW - Math.max(0, blk.x - 1.5), Math.max(blk.w, blk.maxW) + 3),
            height: blk.fontSize * 1.25 + 2,
            color: hexToPdfRgb(blk.bgColor)
          });
        }

        // Preserve highlight behind native text if present
        if (blk.highlight && !pm.isScanned) {
          page.drawRectangle({
            x: blk.x - 1,
            y: blk.y - fit.sz * 0.25,
            width: Math.max(...fit.lineWidths, blk.w) + 2,
            height: fit.sz * 1.15,
            color: hexToPdfRgb(blk.highlight),
            opacity: 0.45
          });
        }

        if (isIndicTxt) {
          // 100% crisp vector HarfBuzz Indic glyph drawing + Identity-H subset TTF + ToUnicode CMap
          const ts0 = performance.now();
          const pdfColor = hexToPdfRgb(blk.color);
          const lh = fit.sz * blk.lineSpacing;
          const align = blk.align || 'left';
          for (let li = 0; li < fit.lines.length; li++) {
            const lineText = fit.lines[li];
            const lw = fit.lineWidths[li] || 0;
            const baselineY = blk.y - li * lh;
            let drawX = blk.x;
            if (align === 'center') drawX = blk.x + (blk.w - lw) / 2;
            else if (align === 'right') drawX = blk.x + Math.max(blk.w, blk.x1 ? blk.x1 - blk.x : blk.w) - lw;

            await window.INDIC_SHAPER.drawShapedLine(outDoc, page, indicFontStateMap, lineText, {
              x: Math.max(4, drawX),
              y: Math.max(4, baselineY),
              size: fit.sz,
              rgb: pdfColor,
              angleDeg: blk.angleDeg
            });

            if (blk.underline && Math.abs(blk.angleDeg) <= 4) {
              page.drawLine({ start: { x: Math.max(4, drawX), y: baselineY - fit.sz * 0.14 }, end: { x: Math.max(4, drawX) + lw, y: baselineY - fit.sz * 0.14 }, thickness: Math.max(0.6, fit.sz * 0.06), color: pdfColor });
            }
            if (blk.strikethrough && Math.abs(blk.angleDeg) <= 4) {
              page.drawLine({ start: { x: Math.max(4, drawX), y: baselineY + fit.sz * 0.3 }, end: { x: Math.max(4, drawX) + lw, y: baselineY + fit.sz * 0.3 }, thickness: Math.max(0.6, fit.sz * 0.06), color: pdfColor });
            }
          }
          shapeMsAcc += performance.now() - ts0;
          indicVectorBlocks++;
        } else if (fit.useHarfBuzz) {
          rasterFallbackBlocks++;
          const png = await renderComplexBlockPng(blk, fit, rtl, quality);
          const im = await outDoc.embedPng(png.bytes);
          const imgX = (blk.align === 'right' || (rtl && blk.align !== 'center'))
            ? (blk.x + (blk.x1 ? (blk.x1 - blk.x) : blk.w) - png.boxW - png.padX)
            : blk.align === 'center'
              ? (blk.x + ((blk.w - png.boxW) / 2) - png.padX)
              : (blk.x - png.padX);
          const firstBaselineFromTop = png.padTop + fit.sz * 0.85;
          const topPdfY = blk.y + firstBaselineFromTop;
          const imgY = topPdfY - png.logicalH;
          page.drawImage(im, {
            x: imgX,
            y: imgY,
            width: png.logicalW,
            height: png.logicalH,
            rotate: Math.abs(blk.angleDeg) > 4 ? PDFLib.degrees(blk.angleDeg) : undefined
          });
        } else {
          const pdfColor = hexToPdfRgb(blk.color);
          const lh = fit.sz * blk.lineSpacing;
          let align = blk.align || 'left';
          if (rtl && align === 'left') align = 'right';

          for (let li = 0; li < fit.lines.length; li++) {
            const lineText = fit.lines[li];
            const lw = fit.lineWidths[li] || 0;
            const baselineY = blk.y - li * lh;
            let drawX = blk.x;
            if (align === 'center') drawX = blk.x + (blk.w - lw) / 2;
            else if (align === 'right') drawX = blk.x + Math.max(blk.w, blk.x1 ? blk.x1 - blk.x : blk.w) - lw;

            page.drawText(lineText, {
              x: Math.max(4, drawX),
              y: Math.max(4, baselineY),
              size: fit.sz,
              font: primaryFont || fallbackArial,
              color: pdfColor,
              opacity: typeof blk.alpha === 'number' ? blk.alpha : 1,
              rotate: Math.abs(blk.angleDeg) > 4 ? PDFLib.degrees(blk.angleDeg) : undefined
            });

            if (blk.underline && Math.abs(blk.angleDeg) <= 4) {
              page.drawLine({
                start: { x: Math.max(4, drawX), y: baselineY - fit.sz * 0.14 },
                end: { x: Math.max(4, drawX) + lw, y: baselineY - fit.sz * 0.14 },
                thickness: Math.max(0.6, fit.sz * 0.06),
                color: pdfColor
              });
            }
            if (blk.strikethrough && Math.abs(blk.angleDeg) <= 4) {
              page.drawLine({
                start: { x: Math.max(4, drawX), y: baselineY + fit.sz * 0.3 },
                end: { x: Math.max(4, drawX) + lw, y: baselineY + fit.sz * 0.3 },
                thickness: Math.max(0.6, fit.sz * 0.06),
                color: pdfColor
              });
            }
          }
        }
      }
      if (onProgress) onProgress(0.75 + 0.25 * (pi + 1) / pagesMeta.length);
    }

    if (typeof window.cfg !== 'undefined' && window.cfg.author) {
      outDoc.setAuthor(window.cfg.author);
    }
    outDoc.setProducer('Pixel Page PDF Translator');
    const tSave0 = performance.now();
    const savedBytes = await outDoc.save({ useObjectStreams: true });
    if (prof) {
      prof.fontShapeMs = Math.round(shapeMsAcc);
      prof.saveMs = Math.round(performance.now() - tSave0);
      prof.pdfBuildMs = Math.round(tSave0 - tBuild0 - shapeMsAcc);
      prof.indicVectorBlocks = indicVectorBlocks;
      prof.rasterFallbackBlocks = rasterFallbackBlocks;
    }
    return savedBytes;
  }

  async function buildOnlyTextPdf(pagesMeta, translations, targetInfo, onProgress, prof) {
    const tBuild0 = performance.now();
    let shapeMsAcc = 0, indicVectorBlocks = 0, rasterFallbackBlocks = 0;
    const outDoc = await PDFLib.PDFDocument.create();
    if (typeof fontkit !== 'undefined') outDoc.registerFontkit(fontkit);
    const embeddedFonts = new Map();
    const indicFontStateMap = new Map();
    const PAGE_W = 595;
    const PAGE_H = 842;
    const MARGIN_X = 46;
    const MARGIN_Y = 50;
    const CONTENT_W = PAGE_W - MARGIN_X * 2;
    const rtl = !!targetInfo.rtl;
    const useVectorIndic = !!(window.INDIC_SHAPER && !rtl);

    let page = outDoc.addPage([PAGE_W, PAGE_H]);
    let curY = PAGE_H - MARGIN_Y;
    let trIdx = 0;

    for (let pi = 0; pi < pagesMeta.length; pi++) {
      const pm = pagesMeta[pi];
      if (pi > 0 && curY < PAGE_H - MARGIN_Y - 10) {
        page = outDoc.addPage([PAGE_W, PAGE_H]);
        curY = PAGE_H - MARGIN_Y;
      }

      for (const blk of pm.blocks) {
        const translated = (translations[trIdx++] || blk.text).normalize('NFC');
        const size = Math.max(9.5, Math.min(20, blk.fontSize));
        const font = await loadPdfFont(outDoc, embeddedFonts, blk.fontFamily, blk.bold, blk.italic);
        const isIndicTxt = useVectorIndic && window.INDIC_SHAPER.hasIndicScript(translated);
        const fit = fitTextToBox(translated, {
          ...blk,
          fontSize: size,
          maxW: CONTENT_W,
          maxH: 0,
          w: CONTENT_W,
          x: MARGIN_X,
          align: rtl ? 'right' : (blk.bold && size > 13 && blk.align === 'center' ? 'center' : 'left'),
          lineSpacing: 1.38,
          angleDeg: 0
        }, targetInfo, isIndicTxt ? null : font);

        if (isIndicTxt && fit.lines.length > 0) {
          const ts0 = performance.now();
          fit.lineWidths = await Promise.all(fit.lines.map((ln) => window.INDIC_SHAPER.measureTextWidth(ln, fit.sz)));
          shapeMsAcc += performance.now() - ts0;
        }

        const lh = fit.sz * 1.38;
        const blockH = fit.lines.length * lh + 8;

        if (curY - blockH < MARGIN_Y) {
          page = outDoc.addPage([PAGE_W, PAGE_H]);
          curY = PAGE_H - MARGIN_Y;
        }

        if (isIndicTxt) {
          const ts0 = performance.now();
          const darkRgb = PDFLib.rgb(0.07, 0.08, 0.1);
          for (let i = 0; i < fit.lines.length; i++) {
            const lw = fit.lineWidths[i] || 0;
            const xPos = (blk.align === 'center' && size > 13 ? MARGIN_X + (CONTENT_W - lw) / 2 : MARGIN_X);
            await window.INDIC_SHAPER.drawShapedLine(outDoc, page, indicFontStateMap, fit.lines[i], {
              x: xPos,
              y: curY - fit.sz - i * lh,
              size: fit.sz,
              rgb: darkRgb
            });
          }
          shapeMsAcc += performance.now() - ts0;
          indicVectorBlocks++;
        } else if (fit.useHarfBuzz) {
          rasterFallbackBlocks++;
          const fakeBlk = {
            ...blk,
            x: MARGIN_X,
            y: curY - fit.sz,
            w: CONTENT_W,
            maxW: CONTENT_W,
            align: rtl ? 'right' : (blk.align === 'center' ? 'center' : 'left'),
            color: '#111111',
            lineSpacing: 1.38,
            angleDeg: 0
          };
          const png = await renderComplexBlockPng(fakeBlk, fit, rtl);
          const im = await outDoc.embedPng(png.bytes);
          page.drawImage(im, {
            x: MARGIN_X - png.padX,
            y: curY - png.logicalH + png.padTop,
            width: png.logicalW,
            height: png.logicalH
          });
        } else {
          for (let i = 0; i < fit.lines.length; i++) {
            const lw = fit.lineWidths[i] || 0;
            const xPos = rtl
              ? PAGE_W - MARGIN_X - lw
              : (blk.align === 'center' && size > 13 ? MARGIN_X + (CONTENT_W - lw) / 2 : MARGIN_X);
            page.drawText(fit.lines[i], {
              x: xPos,
              y: curY - fit.sz - i * lh,
              size: fit.sz,
              font,
              color: PDFLib.rgb(0.07, 0.08, 0.1)
            });
          }
        }
        curY -= blockH;
      }
      if (onProgress) onProgress(0.75 + 0.25 * (pi + 1) / pagesMeta.length);
    }

    if (typeof window.cfg !== 'undefined' && window.cfg.author) {
      outDoc.setAuthor(window.cfg.author);
    }
    outDoc.setProducer('Pixel Page PDF Translator');
    const tSave0 = performance.now();
    const out = await outDoc.save({ useObjectStreams: true });
    if (prof) {
      prof.fontShapeMs = Math.round(shapeMsAcc);
      prof.saveMs = Math.round(performance.now() - tSave0);
      prof.pdfBuildMs = Math.round(tSave0 - tBuild0 - shapeMsAcc);
      prof.indicVectorBlocks = indicVectorBlocks;
      prof.rasterFallbackBlocks = rasterFallbackBlocks;
    }
    return out;
  }

  async function quickDetectPdfLanguage(pdfBytes) {
    try {
      const srcCopy = pdfBytes instanceof ArrayBuffer ? pdfBytes.slice(0) : new Uint8Array(pdfBytes).slice().buffer;
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(srcCopy) }).promise;
      const samples = [];
      const n = Math.min(3, doc.numPages);
      for (let p = 1; p <= n; p++) {
        const pg = await doc.getPage(p);
        try {
          const tc = await pg.getTextContent();
          const txt = (tc.items || []).map((i) => i.str).join(' ').trim();
          if (txt) samples.push(txt);
        } finally {
          pg.cleanup && pg.cleanup();
        }
      }
      try { doc.destroy(); } catch { }
      const joined = samples.join(' ');
      if (!joined.trim()) return { code: 'und', name: 'Scanned / No text', confidence: 0.2, isScanned: true };
      const det = window.OfflineTranslator && window.OfflineTranslator.detectLanguage
        ? window.OfflineTranslator.detectLanguage(joined)
        : { code: 'en', confidence: 0.6 };
      return {
        code: det.code || 'und',
        name: det.code === 'und' ? 'Unknown' : codeToDisplayName(det.code),
        confidence: det.confidence || 0.5,
        mixed: !!det.mixed,
        isScanned: false
      };
    } catch {
      return { code: 'und', name: 'Unknown', confidence: 0, isScanned: false };
    }
  }

  /* ==================== Public Entry Point ==================== */
  async function translatePdf(pdfBytes, opts, onProgress) {
    const tTotal0 = performance.now();
    const prof = { pageCount: 0, blockCount: 0, parseMs: 0, extractMs: 0, prewarmMs: 0, translateMs: 0, fontShapeMs: 0, pdfBuildMs: 0, saveMs: 0, totalMs: 0, indicVectorBlocks: 0, rasterFallbackBlocks: 0 };
    const fromLang = (opts && opts.from) || 'Auto';
    const toLang = (opts && opts.to) || 'Spanish';
    const layout = (opts && opts.layout) === 'text' ? 'text' : 'keep';
    const quality = (opts && opts.quality) === 'small' ? 'small' : 'max';
    const confirmedAuto = !!(opts && opts.confirmedAuto);
    const ocrLang = (opts && opts.ocrLang) || '';
    const signal = (opts && opts.signal) || null;
    const report = (pct, msg) => {
      if (typeof onProgress === 'function') onProgress(Math.max(0, Math.min(1, pct)), msg || '');
    };

    report(0.04, 'Reading PDF layout…');
    const tParse0 = performance.now();
    const srcCopy = pdfBytes instanceof ArrayBuffer ? pdfBytes.slice(0) : new Uint8Array(pdfBytes).slice().buffer;
    const pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(srcCopy) }).promise;
    const totalPages = pdfDoc.numPages;
    prof.pageCount = totalPages;
    prof.parseMs = Math.round(performance.now() - tParse0);

    const tPre0 = performance.now();
    prewarm(fromLang, toLang);
    prof.prewarmMs = Math.round(performance.now() - tPre0);

    const tExt0 = performance.now();
    const pagesMeta = new Array(totalPages);
    let ocrPages = 0;
    let extractedDone = 0;

    const extractConcurrency = Math.min(4, totalPages);
    let nextPage = 0;
    let extractSlice = performance.now();
    const extractWorker = async () => {
      while (nextPage < totalPages) {
        if (signal && signal.aborted) throw new Error('Translation cancelled.');
        const p = nextPage++;
        const page = await pdfDoc.getPage(p + 1);
        try {
          const pm = await extractPageBlocks(page, p, totalPages, (m) => {
            report(0.06 + 0.24 * (extractedDone / totalPages), m);
          }, { from: fromLang, quality, ocrLang });
          if (pm.isScanned) ocrPages++;
          pagesMeta[p] = pm;
        } finally {
          try { page.cleanup && page.cleanup(); } catch { }
        }
        extractedDone++;
        report(0.06 + 0.24 * (extractedDone / totalPages), `Extracting page ${extractedDone}/${totalPages}…`);
        if (performance.now() - extractSlice > 8) {
          await new Promise((r) => setTimeout(r, 0));
          extractSlice = performance.now();
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: extractConcurrency }, extractWorker));
    } finally {
      try { pdfDoc.destroy(); } catch { }
    }
    prof.extractMs = Math.round(performance.now() - tExt0);

    const allTexts = [];
    for (const pm of pagesMeta) {
      for (const b of pm.blocks) allTexts.push(b.text);
    }
    if (!allTexts.length) {
      throw new Error('No text or OCR-recognizable text found in this PDF.');
    }
    prof.blockCount = allTexts.length;

    const resolvedSourceCode = (opts && opts.resolvedSourceCode) || '';
    const startTrMs = performance.now();
    report(0.32, `Translating ${allTexts.length} text block${allTexts.length > 1 ? 's' : ''}…`);
    const trRes = await translateTexts(allTexts, fromLang, toLang, (p) => {
      let eta = '';
      if (p > 0.08 && p < 0.99) {
        const sec = Math.max(1, Math.round(((performance.now() - startTrMs) / 1000) * ((1 - p) / p)));
        eta = ` · ~${sec}s left`;
      }
      report(0.32 + p * 0.42, `Translating into ${toLang}… ${Math.round(p * 100)}%${eta}`);
    }, signal, { confirmedAuto, resolvedSourceCode });
    prof.translateMs = Math.round(performance.now() - startTrMs);

    const targetInfo = langInfo(toLang);
    report(0.76, layout === 'keep' ? 'Preserving graphics and fitting text…' : 'Building clean translated PDF…');

    const outBytes = layout === 'text'
      ? await buildOnlyTextPdf(pagesMeta, trRes.translations, targetInfo, (p) => report(p, 'Formatting pages…'), prof)
      : await buildKeepLayoutPdf(pdfBytes, pagesMeta, trRes.translations, targetInfo, (p) => report(p, 'Building translated PDF…'), prof, quality);

    prof.totalMs = Math.round(performance.now() - tTotal0);
    window.__TR_LAST_PROFILE = prof;

    const detCode = trRes.detectedSource || 'en';
    const detectedName = fromLang === 'Auto' ? (detCode === 'und' ? 'Unknown' : codeToDisplayName(detCode)) : fromLang;
    report(1, 'Done');
    return {
      bytes: outBytes,
      pageCount: totalPages,
      detectedSource: detectedName,
      detectedCode: detCode,
      detectedConfidence: trRes.detectedConfidence || 0.9,
      translatedBlockCount: allTexts.length,
      ocrPages,
      validationStats: trRes.validationStats,
      profile: prof,
      summaryText: trRes.translations.join('\n\n')
    };
  }

  function cancelTranslation() {
    if (window.Android && typeof window.Android.mlkitCancelTranslation === 'function') {
      try { window.Android.mlkitCancelTranslation(); } catch { }
    }
  }

  window.PDF_TRANSLATOR = {
    LANG_META,
    GLOSSARY_MAP,
    translatePdf,
    translateTexts,
    quickDetectPdfLanguage,
    checkTranslationModels,
    toModelCode,
    protectPlaceholders,
    restorePlaceholders,
    validateIndicSegment,
    repairIndicUnicode,
    codeToDisplayName,
    listLanguagePacks,
    downloadLanguagePack,
    cancelLanguagePackDownload,
    deleteLanguagePack,
    prewarm,
    getDeviceCapabilities,
    cancelTranslation,
    onModelEvent: (cb) => { modelListeners.add(cb); return () => modelListeners.delete(cb); }
  };
})();
