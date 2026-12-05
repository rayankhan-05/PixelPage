/**
 * PixelPage Offline Language Detection & Bundled Status (`window.OfflineTranslator`)
 *
 * Per Round 6 (L4): ONLY English ('en') is bundled offline inside the APK.
 * All other languages (including Spanish, French, German, Hindi, etc.) are
 * explicit user-triggered offline language pack downloads in Settings or prompt.
 * Zero network requests, zero bundled third-party MT weights.
 */
(function () {
  'use strict';

  const BUNDLED_PAIRS = {};
  const BUNDLED_LANG_CODES = new Set(['en']);

  const SCRIPT_RULES = [
    { re: /[\u0c80-\u0cff]/g, code: 'kn', script: 'kannada' },
    { re: /[\u0900-\u097f]/g, code: 'hi', script: 'devanagari' },
    { re: /[\u0b80-\u0bff]/g, code: 'ta', script: 'tamil' },
    { re: /[\u0c00-\u0c7f]/g, code: 'te', script: 'telugu' },
    { re: /[\u0d00-\u0d7f]/g, code: 'ml', script: 'malayalam' },
    { re: /[\u0a80-\u0aff]/g, code: 'gu', script: 'gujarati' },
    { re: /[\u0980-\u09ff]/g, code: 'bn', script: 'bengali' },
    { re: /[\u0a00-\u0a7f]/g, code: 'pa', script: 'gurmukhi' },
    { re: /[\u0600-\u06ff]/g, code: 'ar', script: 'arabic' },
    { re: /[\u0400-\u04ff]/g, code: 'ru', script: 'cyrillic' },
    { re: /[\u0e00-\u0e7f]/g, code: 'th', script: 'thai' },
    { re: /[\u3040-\u30ff]/g, code: 'ja', script: 'japanese' },
    { re: /[\uac00-\ud7af]/g, code: 'ko', script: 'korean' },
    { re: /[\u4e00-\u9fff]/g, code: 'zh', script: 'han' }
  ];

  // Marathi vs Hindi (both share Devanagari \u0900-\u097f)
  const MR_WORDS = /(?:^|\s)(?:आहे|आहेत|नाही|नाहीत|आणि|किंवा|म्हणून|परंतु|येथे|तेथे|करून|साठी|मध्ये|वर|पर्यंत|कडे|यांनी|त्यांनी|होते|होता|होती|असते|असतात|केले|केला|केली|झाले|झाला|झाली|गेले|प्रकल्प|दस्तऐवज|सारांश|माहिती|पृष्ठ|अहवाल|नमस्कार|कृपया|आपण|आम्ही|तुम्ही|त्याचे|त्याची|त्यांच्या|ह्या|या|माझे|तुमचे|काय|कसे|किती|कोण|कुठे|जेव्हा)(?=$|[\s.,!?।])/g;
  const MR_SUFFIX = /[\u0900-\u097f]{2,}(?:ां|ीं|ून|ला|ना|ने|नी|चा|ची|चे|च्या|मध्ये|साठी|पासून|पर्यंत)(?=$|[\s.,!?।])/g;
  const HI_WORDS = /(?:^|\s)(?:है|हैं|नहीं|और|या|इसलिए|लेकिन|यहाँ|वहाँ|करके|लिए|में|पर|तक|का|की|के|को|से|था|थी|थे|गया|गई|गये|हुआ|हुई|हुए|किया|किये|होता|होती|दस्तावेज़|पृष्ठ|रिपोर्ट|सारांश|नमस्ते|कृपया|हम|आप|तुम|मैं|यह|वह|ये|वे|अपना|अपने|अपनी|क्या|कैसे|कहाँ|कब|कौन|क्यों|सभी|बहुत|अधिक)(?=$|[\s.,!?।])/g;

  const LATIN_PROFILES = {
    en: {
      words: /\b(the|and|for|that|with|this|from|are|was|were|have|has|had|not|but|you|all|will|can|been|their|they|which|when|what|there|about|would|could|should|into|more|other|than|then|these|some|page|report|summary|chapter|section|figure|table|between|during|without|under|after|before|is|in|on|of|to|it|by|as|at|or|an|be|we|our|if|do|each|such|also|used|using|system|systems|project|results|study|paper|data|model|models|work|based)\b/gi,
      accents: null,
      accentWeight: 0
    },
    fr: {
      words: /\b(le|la|les|des|du|une|un|et|est|sont|dans|pour|par|sur|avec|pas|plus|ce|cette|ces|qui|que|quoi|nous|vous|ils|elles|aux|ou|où|mais|donc|car|comme|être|avoir|fait|faire|tout|tous|bien|très|bonjour|merci|comment|allez|aujourd|hui|être|été|était|sous|entre|rapport|page|résumé|chaque|selon)\b/gi,
      accents: /[œçàâêîôûéèùëïüÿ]/gi,
      accentWeight: 2.2
    },
    es: {
      words: /\b(el|la|los|las|de|del|que|para|con|por|una|uno|unos|unas|como|este|esta|estos|estas|es|son|más|menos|pero|sin|sobre|entre|hasta|desde|también|muy|todo|todos|hola|gracias|buenos|días|según|página|informe|resumen|capítulo|cuando|donde|porque|puede|tienen|hacer)\b/gi,
      accents: /[¿¡ñáéíóúü]/gi,
      accentWeight: 2.4
    },
    de: {
      words: /\b(der|die|das|und|den|dem|des|ein|eine|einer|eines|einem|einen|für|mit|auf|ist|sind|war|nicht|von|zu|zur|zum|als|auch|wird|werden|wurde|haben|hat|bei|nach|aus|über|unter|durch|oder|aber|wenn|weil|sehr|noch|alle|diese|dieser|dieses|seite|bericht|zusammenfassung|bitte|danke)\b/gi,
      accents: /[äöüß]/gi,
      accentWeight: 2.6
    },
    pt: {
      words: /\b(o|os|a|as|um|uma|uns|umas|do|da|dos|das|em|no|na|nos|nas|para|com|por|pelo|pela|não|mais|menos|como|são|foi|ser|ter|está|estão|este|esta|isto|esse|essa|isso|também|muito|tudo|todos|obrigado|olá|bom|dia|página|relatório|resumo|você|vocês|entre|sobre|até|sem)\b/gi,
      accents: /[ãõçáéíóúâêôà]/gi,
      accentWeight: 2.3
    },
    it: {
      words: /\b(il|lo|la|i|gli|le|un|uno|una|di|del|dello|della|dei|degli|delle|che|per|con|su|non|sono|è|era|come|più|anche|questo|questa|questi|queste|quello|quella|nel|nella|nello|sul|sulla|ciao|grazie|buongiorno|pagina|rapporto|riassunto|molto|tutto|tutti|tra|fra|dopo|prima)\b/gi,
      accents: /[àèéìíîòóùú]/gi,
      accentWeight: 1.8
    },
    nl: {
      words: /\b(de|het|een|van|en|in|is|dat|op|te|voor|met|zijn|niet|aan|ook|als|maar|wordt|werden|door|over|uit|bij|naar|om|dan|nog|wel|hebben|heeft|deze|dit|die|veel|meer|alle|pagina|rapport|samenvatting)\b/gi,
      accents: null,
      accentWeight: 0
    },
    tr: {
      words: /\b(ve|bir|bu|için|ile|olan|olarak|daha|çok|gibi|kadar|sonra|önce|ama|fakat|ancak|veya|değil|var|yok|ben|sen|biz|siz|onlar|merhaba|teşekkür|sayfa|rapor|özet)\b/gi,
      accents: /[ğşçıİöü]/gi,
      accentWeight: 2.6
    },
    pl: {
      words: /\b(i|w|na|z|do|się|nie|to|jest|że|o|za|od|po|jak|ale|co|ten|ta|te|tym|przez|oraz|dla|lub|czy|bardzo|wszystko|strona|raport|podsumowanie|dziękuję)\b/gi,
      accents: /[ąćęłńóśźż]/gi,
      accentWeight: 2.8
    },
    sv: {
      words: /\b(och|i|att|det|som|en|ett|av|på|är|för|med|till|den|har|de|inte|om|men|var|jag|vi|ni|han|hon|från|eller|kan|alla|mycket|tack|sida|rapport|sammanfattning)\b/gi,
      accents: /[åäö]/gi,
      accentWeight: 2.4
    },
    id: {
      words: /\b(yang|dan|di|ke|dari|untuk|dengan|pada|adalah|ini|itu|tidak|dalam|juga|akan|atau|sudah|bisa|dapat|oleh|karena|sebagai|lebih|sangat|semua|halaman|laporan|ringkasan|terima|kasih)\b/gi,
      accents: null,
      accentWeight: 0
    },
    vi: {
      words: /\b(và|của|là|có|trong|được|cho|không|một|những|các|người|này|khi|với|về|để|từ|trên|như|cũng|hay|hoặc|tại|trang|báo|cáo|tóm|tắt)\b/gi,
      accents: /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỷỹỵ]/gi,
      accentWeight: 3.0
    }
  };

  function normCode(c) {
    const low = String(c || '').trim().toLowerCase();
    if (!low || low === 'auto') return 'auto';
    if (low === 'zh-cn' || low === 'zh-tw' || low === 'zh-hans') return 'zh';
    if (low === 'und') return 'und';
    return low.split('-')[0];
  }

  function stripNonLinguistic(raw) {
    return String(raw || '')
      .replace(/https?:\/\/[^\s]+/gi, ' ')
      .replace(/\bwww\.[^\s]+/gi, ' ')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ')
      .replace(/\b(?:[A-Za-z]:\\|\/)[^\s]+/g, ' ')
      .replace(/\b[0-9a-fA-F]{8,}\b/g, ' ')
      .replace(/[0-9]+(?:[.,:/%\-][0-9]+)*/g, ' ')
      .replace(/[\u2022•▪◦\-–—_+|\\/=<>@#$^*()[\]{}"'.,:;!?~`]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Pure offline Unicode script & lexical language detector (no network).
   */
  function detectLanguage(texts) {
    const rawSample = (Array.isArray(texts) ? texts.join(' ') : String(texts || '')).slice(0, 12000);
    const sample = stripNonLinguistic(rawSample);
    if (!sample) return { code: 'und', confidence: 0.1, script: 'undetermined', reason: 'empty_or_nonlexical' };

    const lettersOnly = sample.replace(/[\s]/g, '');
    if (lettersOnly.length < 4) {
      return { code: 'und', confidence: 0.12, script: 'undetermined', reason: 'too_short' };
    }

    // 1. Score non-Latin Unicode scripts directly
    const scriptHits = [];
    for (const rule of SCRIPT_RULES) {
      const m = sample.match(rule.re);
      const cnt = m ? m.length : 0;
      if (cnt >= 2) {
        let code = rule.code;
        let conf = cnt >= 6 ? 0.96 : 0.88;
        if (code === 'ar' && /[\u0679\u0688\u0691\u06ba\u06be\u06c1\u06d2]/.test(sample)) {
          code = 'ur'; conf = 0.94;
        } else if (code === 'hi') {
          const hasMarathiLla = /\u0933/.test(sample);
          const mrW = (sample.match(MR_WORDS) || []).length * 3 + (sample.match(MR_SUFFIX) || []).length * 1.4 + (hasMarathiLla ? 5 : 0);
          const hiW = (sample.match(HI_WORDS) || []).length * 2.5;
          if (mrW > hiW && (mrW >= 2 || hasMarathiLla)) {
            code = 'mr';
            conf = Math.min(0.98, 0.84 + Math.min(0.14, (mrW - hiW) * 0.03));
          } else {
            code = 'hi';
            conf = Math.min(0.98, 0.84 + Math.min(0.14, Math.max(0, hiW - mrW) * 0.03));
          }
        }
        scriptHits.push({ code, cnt, conf, script: rule.script });
      }
    }
    if (scriptHits.length) {
      scriptHits.sort((a, b) => b.cnt - a.cnt);
      const top = scriptHits[0];
      const latinLetters = (sample.match(/[A-Za-z]/g) || []).length;
      const mixed = (scriptHits.length > 1 && scriptHits[1].cnt >= 4) || (latinLetters > top.cnt * 1.15 && latinLetters >= 12);
      if (top.cnt >= latinLetters * 0.65 || top.cnt >= 8) {
        return {
          code: top.code,
          confidence: mixed ? Math.min(top.conf, 0.86) : top.conf,
          script: top.script,
          mixed
        };
      }
    }

    // 2. Check Latin lexical density (guard against random non-word symbols/hex)
    const latinWords = sample.match(/[A-Za-z\u00c0-\u024f\u1e00-\u1eff]{2,}/g) || [];
    const totalLatinChars = latinWords.reduce((a, w) => a + w.length, 0);
    if (latinWords.length === 0 || totalLatinChars < 6) {
      return { code: 'und', confidence: 0.15, script: 'undetermined', reason: 'insufficient_words' };
    }

    // Score each Latin profile
    const scores = [];
    for (const [code, prof] of Object.entries(LATIN_PROFILES)) {
      const wm = sample.match(prof.words);
      const am = prof.accents ? sample.match(prof.accents) : null;
      const wHits = wm ? wm.length : 0;
      const aHits = am ? am.length : 0;
      const score = wHits * 2.0 + aHits * (prof.accentWeight || 0);
      scores.push({ code, score, wHits, aHits });
    }
    scores.sort((a, b) => b.score - a.score);
    const best = scores[0];
    const second = scores[1] || { score: 0, code: 'und', wHits: 0, aHits: 0 };
    const enEntry = scores.find((s) => s.code === 'en') || { score: 0, wHits: 0 };

    if (best.score <= 0) {
      // No known Latin stopword/accent hit: try Android ML Kit offline LanguageID only on substantial passages (>= 4 words)
      if (latinWords.length >= 4 && typeof window !== 'undefined' && window.Android && typeof window.Android.mlkitIdentifyLanguage === 'function') {
        try {
          const ml = JSON.parse(window.Android.mlkitIdentifyLanguage(sample.slice(0, 600)) || '{}');
          if (ml && ml.code && ml.code !== 'und') {
            return { code: normCode(ml.code), confidence: Math.max(0.45, Math.min(0.95, +ml.confidence || 0.7)), script: 'latin' };
          }
        } catch { }
      }
      // Ambiguous bare proper nouns / short fragment -> low confidence (<0.60 triggers confirm prompt)
      const conf = latinWords.length >= 6 ? 0.52 : 0.35;
      return { code: latinWords.length >= 3 ? 'en' : 'und', confidence: conf, script: 'latin', uncertain: true };
    }

    // Prevent 1-2 isolated stopwords/loanwords (e.g. "de", "la", "et", "résumé") in a short snippet from asserting non-English Latin confidently
    if (best.code !== 'en' && (best.wHits + best.aHits < 2 || (latinWords.length <= 6 && best.aHits === 0 && best.wHits < 2) || (enEntry.score > 0 && best.score <= enEntry.score * 1.35))) {
      return {
        code: best.code,
        confidence: 0.50,
        script: 'latin',
        uncertain: true
      };
    }

    const margin = best.score - second.score;
    const rawConf = 0.52 + Math.min(0.45, best.score * 0.045 + margin * 0.035);
    const conf = +Math.min(0.98, Math.max(0.42, rawConf)).toFixed(2);
    return {
      code: best.code,
      confidence: conf,
      script: 'latin'
    };
  }

  function hasBundledPair(srcCode, dstCode, texts) {
    let s = normCode(srcCode);
    const d = normCode(dstCode);
    if (s === 'auto') s = detectLanguage(texts).code;
    return s === d && BUNDLED_LANG_CODES.has(d);
  }

  function isLanguageBundled(code) {
    return BUNDLED_LANG_CODES.has(normCode(code));
  }

  function unload() {}

  window.OfflineTranslator = {
    BUNDLED_PAIRS,
    isLanguageBundled,
    hasBundledPair,
    detectLanguage,
    stripNonLinguistic,
    unload
  };
})();
