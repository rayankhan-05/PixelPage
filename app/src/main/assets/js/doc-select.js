/**
 * Universal Document Text Selection & Multi-Color Highlight Engine for PixelPage.
 *
 * Supports:
 *  - PDF (#pv): native PDF.js text geometry + on-demand offline Tesseract OCR fallback for scanned PDFs.
 *  - DOCX / DOC / PPTX / PPT (#docpv): exact page/slide text-op word geometry + mobile reading view DOM selection.
 *  - XLSX / XLS / CSV (#xlv-vp): dedicated cell-text selection bar (separates text selection from grid cell selection).
 *
 * Features:
 *  - Long-press word selection + visible draggable start/end selection handles across lines/paragraphs.
 *  - Floating contextual toolbar with Copy (line-break preserving) + 6-color Highlight palette
 *    (Yellow, Green, Blue, Pink, Orange, Purple) + Remove Highlight.
 *  - Transparent non-obscuring highlight rendering (mix-blend-mode: multiply) + persistent OOXML / PDF / XLSX highlight export.
 */
(function () {
  'use strict';

  const HIGHLIGHT_PALETTE = [
    { id: 'yellow', name: 'Yellow', hex: '#fde047', ooxmlHex: 'FEF08A', ooxmlName: 'yellow', pdfRgb: [1, 0.88, 0.28], rgba: 'rgba(253, 224, 71, 0.44)' },
    { id: 'green', name: 'Green', hex: '#86efac', ooxmlHex: 'BBF7D0', ooxmlName: 'green', pdfRgb: [0.53, 0.94, 0.67], rgba: 'rgba(134, 239, 172, 0.44)' },
    { id: 'blue', name: 'Blue', hex: '#93c5fd', ooxmlHex: 'BAE6FD', ooxmlName: 'cyan', pdfRgb: [0.58, 0.77, 0.99], rgba: 'rgba(147, 197, 253, 0.44)' },
    { id: 'pink', name: 'Pink', hex: '#f9a8d4', ooxmlHex: 'FBCFE8', ooxmlName: 'magenta', pdfRgb: [0.98, 0.66, 0.83], rgba: 'rgba(249, 168, 212, 0.44)' },
    { id: 'orange', name: 'Orange', hex: '#fdba74', ooxmlHex: 'FED7AA', ooxmlName: 'darkYellow', pdfRgb: [0.99, 0.73, 0.45], rgba: 'rgba(253, 186, 116, 0.44)' },
    { id: 'purple', name: 'Purple', hex: '#d8b4fe', ooxmlHex: 'E9D5FF', ooxmlName: 'darkMagenta', pdfRgb: [0.85, 0.71, 1.0], rgba: 'rgba(216, 180, 254, 0.44)' }
  ];

  function colorMetaByIdOrHex(val) {
    if (!val) return HIGHLIGHT_PALETTE[0];
    const low = String(val).toLowerCase();
    return HIGHLIGHT_PALETTE.find((c) => c.id === low || c.hex.toLowerCase() === low || c.ooxmlHex.toLowerCase() === low.replace('#', '')) || HIGHLIGHT_PALETTE[0];
  }

  let _stylesInjected = false;
  function ensureStyles() {
    if (_stylesInjected) return;
    _stylesInjected = true;
    const st = document.createElement('style');
    st.id = 'dsel-styles';
    st.textContent = `
      .dsel-hl-layer{position:absolute;inset:0;pointer-events:none;z-index:2;overflow:hidden}
      .dsel-hl-rect{position:absolute;border-radius:2.5px;mix-blend-mode:multiply;pointer-events:auto;cursor:pointer;transition:opacity .12s ease}
      .dsel-sel-layer{position:absolute;inset:0;pointer-events:none;z-index:4;overflow:visible}
      .dsel-sel-rect{position:absolute;background:rgba(47,107,255,0.28);border-radius:2px;pointer-events:none}
      .dsel-hdl{position:absolute;width:2px;background:#2f6bff;pointer-events:auto;touch-action:none;z-index:8}
      .dsel-hdl-knob{position:absolute;width:20px;height:20px;background:#2f6bff;border:2.5px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.45);border-radius:50% 50% 50% 0;pointer-events:auto;touch-action:none}
      .dsel-hdl-start .dsel-hdl-knob{bottom:-18px;left:-10px;transform:rotate(135deg)}
      .dsel-hdl-end .dsel-hdl-knob{bottom:-18px;left:-10px;transform:rotate(-45deg)}
      .dsel-hdl::after{content:'';position:absolute;inset:-18px -20px -28px -20px}
      .dsel-bar{position:fixed;z-index:96;display:flex;flex-direction:column;gap:6px;background:rgba(20,24,33,0.97);border:1px solid rgba(255,255,255,0.14);border-radius:14px;padding:6px;box-shadow:0 12px 32px rgba(0,0,0,0.55);color:#f8fafc;max-width:min(94vw,360px);backdrop-filter:blur(10px);user-select:none;-webkit-user-select:none}
      html[data-theme="light"] .dsel-bar{background:rgba(255,255,255,0.98);color:#0f172a;border-color:rgba(15,23,42,0.12);box-shadow:0 10px 28px rgba(15,23,42,0.18)}
      .dsel-bar-row{display:flex;align-items:center;gap:4px;flex-wrap:nowrap}
      .dsel-btn{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 12px;border:0;border-radius:10px;background:transparent;color:inherit;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap;touch-action:manipulation}
      .dsel-btn:hover,.dsel-btn:active{background:rgba(47,107,255,0.18);color:#60a5fa}
      html[data-theme="light"] .dsel-btn:hover,html[data-theme="light"] .dsel-btn:active{color:#1d4ed8}
      .dsel-btn svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex:none}
      .dsel-sep{width:1px;height:20px;background:rgba(148,163,184,0.28);flex:none}
      .dsel-pal{display:flex;align-items:center;gap:7px;padding:4px 6px 2px;border-top:1px solid rgba(148,163,184,0.2);flex-wrap:wrap;justify-content:center}
      .dsel-sw{width:28px;height:28px;border-radius:50%;border:2px solid rgba(255,255,255,0.32);cursor:pointer;padding:0;position:relative;touch-action:manipulation;box-shadow:0 2px 5px rgba(0,0,0,0.25)}
      html[data-theme="light"] .dsel-sw{border-color:rgba(15,23,42,0.2)}
      .dsel-sw:active{transform:scale(0.92)}
      .dsel-sw.none{background:linear-gradient(135deg,transparent 44%,#ef4444 45%,#ef4444 55%,transparent 56%),rgba(148,163,184,0.18)}
      .dsel-xl-box{background:rgba(148,163,184,0.12);border:1px solid rgba(148,163,184,0.24);border-radius:10px;padding:8px 10px;max-height:110px;overflow:auto;font-size:13px;line-height:1.45;user-select:text;-webkit-user-select:text;word-break:break-word;color:inherit;cursor:text}
      .dsel-xl-box::selection,.dsel-xl-box *::selection{background:rgba(47,107,255,0.36)}
      .dsel-mob-hl{border-radius:2px;padding:0 1px}
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  let _measureCtx = null;
  function getMeasureCtx() {
    if (!_measureCtx) {
      const c = document.createElement('canvas');
      _measureCtx = c.getContext('2d');
    }
    return _measureCtx;
  }

  function hapticTick(kind = 'select') {
    try {
      if (window.Android && typeof Android.haptic === 'function') Android.haptic(kind);
    } catch (_) { }
  }

  async function copyPlainText(text) {
    const val = String(text || '');
    if (!val) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(val);
        hapticTick('ok');
        window.toast && toast('Copied to clipboard');
        return true;
      }
    } catch (_) { }
    try {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) {
        hapticTick('ok');
        window.toast && toast('Copied to clipboard');
      }
      return ok;
    } catch (_) {
      window.toast && toast('Copy failed');
      return false;
    }
  }

  /**
   * Splits a text run (text, nx, ny, nw, nh) into per-word normalized boxes [0..1]
   * and clusters words into top-to-bottom reading lines.
   */
  function splitItemsToWords(rawSpans, pageW, pageH) {
    const words = [];
    const ctx = getMeasureCtx();
    for (const sp of rawSpans) {
      const s = String(sp.text || '');
      if (!s.trim()) continue;
      const tokens = s.split(/(\s+)/);
      const totalChars = Math.max(1, s.length);
      let weights = null;
      let totalW = 0;
      if (ctx && tokens.length > 1) {
        ctx.font = `${sp.szPx || 12}px sans-serif`;
        weights = tokens.map((tk) => Math.max(0.2, ctx.measureText(tk).width));
        totalW = weights.reduce((a, b) => a + b, 0) || totalChars;
      }
      let curFrac = 0;
      for (let ti = 0; ti < tokens.length; ti++) {
        const tk = tokens[ti];
        const frac = weights ? (weights[ti] / totalW) : (tk.length / totalChars);
        if (tk.trim()) {
          const wx = sp.nx + sp.nw * curFrac;
          const ww = Math.max(0.002, sp.nw * frac);
          words.push({
            text: tk,
            nx: Math.max(0, Math.min(1, wx)),
            ny: Math.max(0, Math.min(1, sp.ny)),
            nw: Math.min(1 - Math.max(0, wx), ww),
            nh: Math.max(0.004, Math.min(0.25, sp.nh)),
            cx: wx + ww * 0.5,
            cy: sp.ny + sp.nh * 0.5
          });
        }
        curFrac += frac;
      }
    }
    words.sort((a, b) => {
      const tol = Math.max(a.nh, b.nh) * 0.48;
      if (Math.abs(a.cy - b.cy) <= tol) return a.nx - b.nx;
      return a.cy - b.cy;
    });
    let lineIdx = 0;
    for (let i = 0; i < words.length; i++) {
      if (i > 0) {
        const prev = words[i - 1];
        const tol = Math.max(prev.nh, words[i].nh) * 0.5;
        if (Math.abs(words[i].cy - prev.cy) > tol || words[i].nx + 0.01 < prev.nx) {
          lineIdx++;
        }
      }
      words[i].line = lineIdx;
      words[i].idx = i;
    }
    return words;
  }

  function hitWordIndex(words, nx, ny) {
    if (!words || !words.length) return -1;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const padX = Math.max(0.008, w.nh * 0.3);
      const padY = Math.max(0.006, w.nh * 0.35);
      if (nx >= w.nx - padX && nx <= w.nx + w.nw + padX && ny >= w.ny - padY && ny <= w.ny + w.nh + padY) {
        return i;
      }
    }
    let best = -1, bestD = Infinity;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const dx = nx < w.nx ? w.nx - nx : (nx > w.nx + w.nw ? nx - (w.nx + w.nw) : 0);
      const dy = ny < w.ny ? w.ny - ny : (ny > w.ny + w.nh ? ny - (w.ny + w.nh) : 0);
      const d = dx * dx + dy * dy * 4;
      if (d < bestD) { bestD = d; best = i; }
    }
    return bestD <= 0.025 ? best : -1;
  }

  function mergeLineRects(wordsSlice) {
    if (!wordsSlice || !wordsSlice.length) return [];
    const byLine = new Map();
    for (const w of wordsSlice) {
      if (!byLine.has(w.line)) byLine.set(w.line, []);
      byLine.get(w.line).push(w);
    }
    const rects = [];
    const sortedLines = [...byLine.keys()].sort((a, b) => a - b);
    for (const ln of sortedLines) {
      const ws = byLine.get(ln).slice().sort((a, b) => a.nx - b.nx);
      let cur = null;
      for (const w of ws) {
        if (!cur) {
          cur = { nx: w.nx, ny: w.ny, nx2: w.nx + w.nw, ny2: w.ny + w.nh };
        } else if (w.nx <= cur.nx2 + Math.max(0.025, (cur.ny2 - cur.ny) * 1.4)) {
          cur.nx2 = Math.max(cur.nx2, w.nx + w.nw);
          cur.ny = Math.min(cur.ny, w.ny);
          cur.ny2 = Math.max(cur.ny2, w.ny + w.nh);
        } else {
          rects.push({ nx: cur.nx, ny: cur.ny, nw: cur.nx2 - cur.nx, nh: cur.ny2 - cur.ny });
          cur = { nx: w.nx, ny: w.ny, nx2: w.nx + w.nw, ny2: w.ny + w.nh };
        }
      }
      if (cur) rects.push({ nx: cur.nx, ny: cur.ny, nw: cur.nx2 - cur.nx, nh: cur.ny2 - cur.ny });
    }
    return rects;
  }

  function joinSelectedWords(wordsSlice) {
    if (!wordsSlice || !wordsSlice.length) return '';
    let out = '';
    let prevLine = null;
    for (const w of wordsSlice) {
      if (prevLine === null) {
        out += w.text;
      } else if (w.line !== prevLine) {
        out += '\n' + w.text;
      } else {
        out += ' ' + w.text;
      }
      prevLine = w.line;
    }
    return out;
  }

  function clampBarPosition(bar, anchorRect) {
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 720;
    const sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
    const sab = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab')) || 0;
    const bw = bar.offsetWidth || 220;
    const bh = bar.offsetHeight || 48;
    const cx = anchorRect.left + anchorRect.width * 0.5;
    const left = Math.max(10, Math.min(vw - bw - 10, Math.round(cx - bw * 0.5)));
    let top = Math.round(anchorRect.top - bh - 12);
    if (top < sat + 56) {
      top = Math.round(anchorRect.bottom + 26);
    }
    if (top + bh > vh - sab - 76) {
      top = Math.max(sat + 60, vh - sab - bh - 82);
    }
    bar.style.left = left + 'px';
    bar.style.top = top + 'px';
  }

  // Global active selection state
  let activeSession = null;

  function dismissSelection() {
    if (!activeSession) return;
    const prev = activeSession;
    activeSession = null;
    try { prev.bar && prev.bar.remove(); } catch (_) { }
    try { prev.clearVisuals && prev.clearVisuals(); } catch (_) { }
    try { window.getSelection && window.getSelection().removeAllRanges(); } catch (_) { }
    if (typeof prev.onDismiss === 'function') prev.onDismiss();
  }

  function isActive() {
    return !!activeSession;
  }

  function iconCopy() {
    return `<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
  }
  function iconHl() {
    return `<svg viewBox="0 0 24 24"><path d="m9 11-6 6v3h3l6-6"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>`;
  }
  function iconSelAll() {
    return `<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>`;
  }
  function iconClose() {
    return `<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
  }

  function showContextualBar(opts) {
    ensureStyles();
    if (activeSession && activeSession.bar) {
      try { activeSession.bar.remove(); } catch (_) { }
    }
    const bar = document.createElement('div');
    bar.id = 'dsel-bar';
    bar.className = 'dsel-bar';

    let palOpen = !!opts.openPaletteInitially;
    const renderBar = () => {
      const extraHtml = opts.headerHtml ? opts.headerHtml : '';
      const hasSelectAll = typeof opts.onSelectAll === 'function';
      const hasRemove = typeof opts.onRemoveHighlight === 'function';
      bar.innerHTML = `
        ${extraHtml}
        <div class="dsel-bar-row">
          <button type="button" class="dsel-btn" data-ds="copy">${iconCopy()}<span>${opts.copyLabel || 'Copy'}</span></button>
          ${opts.secondaryCopyLabel ? `<button type="button" class="dsel-btn" data-ds="copy2">${iconCopy()}<span>${opts.secondaryCopyLabel}</span></button>` : ''}
          <span class="dsel-sep"></span>
          <button type="button" class="dsel-btn" data-ds="hl">${iconHl()}<span>Highlight</span></button>
          ${hasSelectAll ? `<span class="dsel-sep"></span><button type="button" class="dsel-btn" data-ds="all" title="Select paragraph / page">${iconSelAll()}</button>` : ''}
          <button type="button" class="dsel-btn" data-ds="x" aria-label="Close" style="padding:0 8px">${iconClose()}</button>
        </div>
        <div class="dsel-pal" style="display:${palOpen ? 'flex' : 'none'}">
          ${HIGHLIGHT_PALETTE.map((c) => `<button type="button" class="dsel-sw" data-dscol="${c.id}" title="${c.name}" aria-label="${c.name} highlight" style="background:${c.hex}"></button>`).join('')}
          ${hasRemove ? `<button type="button" class="dsel-sw none" data-dscol="__clear" title="Remove highlight" aria-label="Remove highlight"></button>` : ''}
        </div>
      `;
      if (opts.onAfterRenderBar) opts.onAfterRenderBar(bar);
      requestAnimationFrame(() => clampBarPosition(bar, opts.getAnchorRect()));
    };

    bar.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.dsel-xl-box')) e.stopPropagation();
    });
    bar.addEventListener('touchstart', (e) => {
      if (!e.target.closest('.dsel-xl-box')) e.stopPropagation();
    }, { passive: true });
    bar.addEventListener('click', async (e) => {
      e.stopPropagation();
      const btn = e.target.closest('[data-ds]');
      if (btn) {
        const act = btn.dataset.ds;
        if (act === 'copy') {
          const txt = typeof opts.getText === 'function' ? opts.getText(bar) : '';
          await copyPlainText(txt);
          if (opts.dismissOnCopy !== false) dismissSelection();
        } else if (act === 'copy2' && typeof opts.onSecondaryCopy === 'function') {
          await opts.onSecondaryCopy(bar);
          dismissSelection();
        } else if (act === 'hl') {
          palOpen = !palOpen;
          const pal = bar.querySelector('.dsel-pal');
          if (pal) pal.style.display = palOpen ? 'flex' : 'none';
          requestAnimationFrame(() => clampBarPosition(bar, opts.getAnchorRect()));
        } else if (act === 'all' && typeof opts.onSelectAll === 'function') {
          opts.onSelectAll();
          requestAnimationFrame(() => clampBarPosition(bar, opts.getAnchorRect()));
        } else if (act === 'x') {
          dismissSelection();
        }
        return;
      }
      const sw = e.target.closest('[data-dscol]');
      if (sw) {
        const cid = sw.dataset.dscol;
        if (cid === '__clear') {
          if (typeof opts.onRemoveHighlight === 'function') await opts.onRemoveHighlight();
        } else {
          const colMeta = colorMetaByIdOrHex(cid);
          if (typeof opts.onApplyHighlight === 'function') await opts.onApplyHighlight(colMeta);
        }
        hapticTick('select');
        dismissSelection();
      }
    });

    document.body.appendChild(bar);
    renderBar();
    return {
      bar,
      reposition: () => clampBarPosition(bar, opts.getAnchorRect())
    };
  }

  /**
   * Paints persisted highlights onto a page/card container.
   */
  function renderHighlightLayer(pageEl, highlightsList, onTapHighlight) {
    if (!pageEl) return;
    let layer = pageEl.querySelector('.dsel-hl-layer');
    if (!highlightsList || !highlightsList.length) {
      if (layer) layer.remove();
      return;
    }
    ensureStyles();
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'dsel-hl-layer';
      pageEl.appendChild(layer);
    }
    layer.innerHTML = '';
    for (const hl of highlightsList) {
      const col = colorMetaByIdOrHex(hl.colorId || hl.color);
      for (const r of (hl.rects || [])) {
        const div = document.createElement('div');
        div.className = 'dsel-hl-rect';
        div.dataset.hlid = hl.id;
        div.style.cssText = `left:${(r.nx * 100).toFixed(3)}%;top:${(r.ny * 100).toFixed(3)}%;width:${(r.nw * 100).toFixed(3)}%;height:${(r.nh * 100).toFixed(3)}%;background:${col.rgba};`;
        if (typeof onTapHighlight === 'function') {
          div.addEventListener('click', (ev) => {
            ev.stopPropagation();
            onTapHighlight(hl, div, ev);
          });
        }
        layer.appendChild(div);
      }
    }
  }

  /**
   * Attaches unified long-press word selection + draggable start/end handles
   * onto a paginated document surface (used by both PDF Viewer #pv and Document Viewer #docpv).
   */
  function attachPageLongPressSelector(cfg) {
    const {
      scrollEl,
      pageSelector,
      isDisabled,
      getWordsForPage,
      getHighlightsForPage,
      onApplyHighlight,
      onRemoveHighlight
    } = cfg;
    if (!scrollEl || scrollEl._dselBound) return;
    scrollEl._dselBound = true;
    ensureStyles();

    let lpTimer = 0;
    let startPt = null;
    let suppressClick = false;

    const clearLp = () => {
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
      startPt = null;
    };

    const startPageWordSelection = async (pageEl, clientX, clientY, isRightClick) => {
      if (isDisabled && isDisabled()) return;
      const words = await getWordsForPage(pageEl);
      if (!words || !words.length) return;
      const pr = pageEl.getBoundingClientRect();
      if (!pr.width || !pr.height) return;
      const nx = Math.max(0, Math.min(1, (clientX - pr.left) / pr.width));
      const ny = Math.max(0, Math.min(1, (clientY - pr.top) / pr.height));
      const hitIdx = hitWordIndex(words, nx, ny);
      if (hitIdx < 0) return;

      hapticTick('heavy');
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 350);
      if (activeSession) dismissSelection();

      let iStart = hitIdx;
      let iEnd = hitIdx;

      const selLayer = document.createElement('div');
      selLayer.className = 'dsel-sel-layer';
      pageEl.appendChild(selLayer);

      let barCtrl = null;
      const getSlice = () => {
        const a = Math.min(iStart, iEnd);
        const b = Math.max(iStart, iEnd);
        return words.slice(a, b + 1);
      };

      const drawHandlesAndBoxes = () => {
        const slice = getSlice();
        const rects = mergeLineRects(slice);
        const pw = pageEl.clientWidth || pr.width;
        const ph = pageEl.clientHeight || pr.height;
        selLayer.innerHTML = '';
        for (const r of rects) {
          const d = document.createElement('div');
          d.className = 'dsel-sel-rect';
          d.style.cssText = `left:${(r.nx * 100).toFixed(3)}%;top:${(r.ny * 100).toFixed(3)}%;width:${(r.nw * 100).toFixed(3)}%;height:${(r.nh * 100).toFixed(3)}%;`;
          selLayer.appendChild(d);
        }
        const firstR = rects[0];
        const lastR = rects[rects.length - 1];
        if (firstR && lastR) {
          const mkHandle = (which, rx, ry, rh) => {
            const h = document.createElement('div');
            h.className = `dsel-hdl dsel-hdl-${which}`;
            h.style.cssText = `left:${(rx * 100).toFixed(3)}%;top:${(ry * 100).toFixed(3)}%;height:${Math.max(12, Math.round(rh * ph))}px;`;
            const knob = document.createElement('div');
            knob.className = 'dsel-hdl-knob';
            h.appendChild(knob);

            const onDragStart = (ev) => {
              ev.stopPropagation();
              if (ev.cancelable) ev.preventDefault();
              try { h.setPointerCapture && ev.pointerId != null && h.setPointerCapture(ev.pointerId); } catch (_) { }
              const move = (mv) => {
                if (mv.cancelable) mv.preventDefault();
                mv.stopPropagation();
                const pt = mv.touches ? mv.touches[0] : mv;
                if (!pt) return;
                const boxR = pageEl.getBoundingClientRect();
                const mnx = Math.max(0, Math.min(1, (pt.clientX - boxR.left) / boxR.width));
                const mny = Math.max(0, Math.min(1, (pt.clientY - boxR.top) / boxR.height));
                const idx2 = hitWordIndex(words, mnx, mny);
                if (idx2 >= 0) {
                  if (which === 'start') iStart = idx2;
                  else iEnd = idx2;
                  if (iStart > iEnd) {
                    const tmp = iStart; iStart = iEnd; iEnd = tmp;
                  }
                  drawHandlesAndBoxes();
                  if (barCtrl) barCtrl.reposition();
                }
              };
              const up = () => {
                window.removeEventListener('pointermove', move, true);
                window.removeEventListener('pointerup', up, true);
                window.removeEventListener('pointercancel', up, true);
                window.removeEventListener('touchmove', move, true);
                window.removeEventListener('touchend', up, true);
              };
              window.addEventListener('pointermove', move, true);
              window.addEventListener('pointerup', up, true);
              window.addEventListener('pointercancel', up, true);
              window.addEventListener('touchmove', move, { passive: false, capture: true });
              window.addEventListener('touchend', up, true);
            };
            h.addEventListener('pointerdown', onDragStart);
            h.addEventListener('touchstart', onDragStart, { passive: false });
            selLayer.appendChild(h);
          };
          mkHandle('start', firstR.nx, firstR.ny, firstR.nh);
          mkHandle('end', lastR.nx + lastR.nw, lastR.ny, lastR.nh);
        }
      };

      const getAnchorRect = () => {
        const slice = getSlice();
        const rects = mergeLineRects(slice);
        const boxR = pageEl.getBoundingClientRect();
        if (!rects.length) return boxR;
        let minL = 1, maxR = 0, minT = 1, maxB = 0;
        for (const r of rects) {
          minL = Math.min(minL, r.nx);
          maxR = Math.max(maxR, r.nx + r.nw);
          minT = Math.min(minT, r.ny);
          maxB = Math.max(maxB, r.ny + r.nh);
        }
        return {
          left: boxR.left + minL * boxR.width,
          right: boxR.left + maxR * boxR.width,
          top: boxR.top + minT * boxR.height,
          bottom: boxR.top + maxB * boxR.height,
          width: (maxR - minL) * boxR.width,
          height: (maxB - minT) * boxR.height
        };
      };

      drawHandlesAndBoxes();

      const existingHls = getHighlightsForPage ? (getHighlightsForPage(pageEl) || []) : [];
      const hitWord = words[hitIdx];
      const overlappingHl = existingHls.find((hl) =>
        (hl.rects || []).some((r) =>
          hitWord.cx >= r.nx - 0.005 && hitWord.cx <= r.nx + r.nw + 0.005 &&
          hitWord.cy >= r.ny - 0.005 && hitWord.cy <= r.ny + r.nh + 0.005
        )
      );

      barCtrl = showContextualBar({
        getAnchorRect,
        getText: () => joinSelectedWords(getSlice()),
        onSelectAll: () => {
          // Extend to full paragraph around selection, or entire page if already extended
          const curSlice = getSlice();
          const curLen = curSlice.length;
          let s = Math.min(iStart, iEnd);
          let e = Math.max(iStart, iEnd);
          while (s > 0 && Math.abs(words[s].line - words[s - 1].line) <= 1 && Math.abs(words[s].cy - words[s - 1].cy) < Math.max(words[s].nh, words[s - 1].nh) * 2.1) s--;
          while (e < words.length - 1 && Math.abs(words[e + 1].line - words[e].line) <= 1 && Math.abs(words[e + 1].cy - words[e].cy) < Math.max(words[e].nh, words[e + 1].nh) * 2.1) e++;
          if (s === iStart && e === iEnd && curLen < words.length) {
            iStart = 0;
            iEnd = words.length - 1;
          } else {
            iStart = s;
            iEnd = e;
          }
          drawHandlesAndBoxes();
        },
        onApplyHighlight: async (colMeta) => {
          const slice = getSlice();
          const rects = mergeLineRects(slice);
          const text = joinSelectedWords(slice);
          if (rects.length && typeof onApplyHighlight === 'function') {
            await onApplyHighlight(pageEl, {
              id: 'hl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
              colorId: colMeta.id,
              color: colMeta.hex,
              rgba: colMeta.rgba,
              pdfRgb: colMeta.pdfRgb,
              text,
              rects
            });
          }
        },
        onRemoveHighlight: overlappingHl && typeof onRemoveHighlight === 'function'
          ? async () => { await onRemoveHighlight(pageEl, overlappingHl.id); }
          : null
      });

      activeSession = {
        bar: barCtrl.bar,
        clearVisuals: () => { try { selLayer.remove(); } catch (_) { } },
        onDismiss: () => { try { selLayer.remove(); } catch (_) { } }
      };
    };

    const onDown = (e) => {
      if (e.target.closest('.dsel-hdl, .dsel-bar')) return;
      if (isDisabled && isDisabled()) return;
      if (e.touches && e.touches.length > 1) { clearLp(); return; }
      const pt = e.touches ? e.touches[0] : e;
      if (!pt) return;
      const pageEl = e.target.closest(pageSelector);
      if (!pageEl) {
        if (activeSession) dismissSelection();
        return;
      }
      clearLp();
      startPt = { x: pt.clientX, y: pt.clientY, pageEl };
      lpTimer = setTimeout(() => {
        if (!startPt) return;
        const s = startPt;
        clearLp();
        startPageWordSelection(s.pageEl, s.x, s.y, false);
      }, 420);
    };

    const onMove = (e) => {
      if (!startPt) return;
      if (e.touches && e.touches.length > 1) { clearLp(); return; }
      const pt = e.touches ? e.touches[0] : e;
      if (!pt) return;
      if (Math.hypot(pt.clientX - startPt.x, pt.clientY - startPt.y) > 9) {
        clearLp();
      }
    };

    scrollEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      onDown(e);
    }, true);
    scrollEl.addEventListener('pointermove', onMove, true);
    scrollEl.addEventListener('pointerup', clearLp, true);
    scrollEl.addEventListener('pointercancel', clearLp, true);
    scrollEl.addEventListener('touchstart', (e) => { if (e.touches.length > 1) clearLp(); }, { passive: true, capture: true });
    scrollEl.addEventListener('touchmove', (e) => { if (e.touches.length > 1) clearLp(); }, { passive: true, capture: true });
    scrollEl.addEventListener('scroll', () => {
      if (activeSession) {
        try {
          const anchor = document.querySelector('.dsel-sel-rect');
          if (anchor) {
            const ar = anchor.getBoundingClientRect();
            clampBarPosition(activeSession.bar, ar);
          }
        } catch (_) { }
      }
    }, { passive: true });

    scrollEl.addEventListener('click', (e) => {
      if (suppressClick) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      if (activeSession && !e.target.closest('.dsel-bar, .dsel-hdl')) {
        dismissSelection();
      }
    }, true);

    scrollEl.addEventListener('contextmenu', (e) => {
      if (isDisabled && isDisabled()) return;
      const pageEl = e.target.closest(pageSelector);
      if (pageEl) {
        e.preventDefault();
        e.stopPropagation();
        if (!suppressClick) startPageWordSelection(pageEl, e.clientX, e.clientY, true);
      }
    });
  }

  /**
   * Attaches floating Copy + Highlight contextual bar for native DOM selection
   * inside DOCX Mobile Reading View (.dpv-mob-read) and similar readable containers.
   */
  function attachDomTextSelection(containerEl, onApplyDomHighlight) {
    if (!containerEl || containerEl._dselDomBound) return;
    containerEl._dselDomBound = true;
    ensureStyles();

    const showForSel = () => {
      const sel = window.getSelection && window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      if (!containerEl.contains(range.commonAncestorContainer)) return;
      const txt = sel.toString();
      if (!txt || !txt.trim()) return;
      const getAnchorRect = () => {
        try {
          const r = range.getBoundingClientRect();
          if (r && (r.width || r.height)) return r;
        } catch (_) { }
        return containerEl.getBoundingClientRect();
      };
      const barCtrl = showContextualBar({
        getAnchorRect,
        getText: () => sel.toString() || txt,
        onApplyHighlight: async (colMeta) => {
          try {
            const r2 = sel.rangeCount ? sel.getRangeAt(0) : range;
            const span = document.createElement('mark');
            span.className = 'dsel-mob-hl';
            span.style.background = colMeta.rgba;
            span.style.color = 'inherit';
            try {
              r2.surroundContents(span);
            } catch (_) {
              const frag = r2.extractContents();
              span.appendChild(frag);
              r2.insertNode(span);
            }
            if (typeof onApplyDomHighlight === 'function') onApplyDomHighlight(txt, colMeta);
          } catch (_) { }
        }
      });
      activeSession = {
        bar: barCtrl.bar,
        clearVisuals: () => { try { window.getSelection()?.removeAllRanges(); } catch (_) { } }
      };
    };

    containerEl.addEventListener('mouseup', () => setTimeout(showForSel, 30));
    containerEl.addEventListener('touchend', () => setTimeout(showForSel, 120), { passive: true });
  }

  /**
   * Opens dedicated Cell Text Selection + Highlight inspector on Excel / CSV long-press,
   * cleanly separating word/substring text selection inside a cell from spreadsheet grid selection.
   */
  function openExcelCellInspector(opts) {
    ensureStyles();
    if (activeSession) dismissSelection();
    hapticTick('heavy');

    const cellText = String(opts.cellText == null ? '' : opts.cellText);
    const rangeText = String(opts.rangeText == null ? cellText : opts.rangeText);
    const hasMultiCells = !!opts.hasMultiCells;
    const anchorRect = opts.anchorRect || { left: 40, top: 200, right: 200, bottom: 230, width: 160, height: 30 };

    const safeEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const barCtrl = showContextualBar({
      getAnchorRect: () => anchorRect,
      copyLabel: 'Copy Text',
      secondaryCopyLabel: hasMultiCells ? 'Copy Cells' : null,
      openPaletteInitially: false,
      headerHtml: `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 4px 0;font-size:10.5px;font-weight:800;letter-spacing:.4px;opacity:.75">
          <span>CELL ${safeEsc(opts.cellRef || '')} TEXT</span>
          <span style="font-weight:600;opacity:.85">Drag/tap text to select range</span>
        </div>
        <div class="dsel-xl-box selectable" contenteditable="false" data-ds-xlbox="1">${safeEsc(cellText || '(Empty cell)')}</div>
      `,
      getText: (barEl) => {
        try {
          const sel = window.getSelection();
          const box = barEl && barEl.querySelector('[data-ds-xlbox]');
          if (sel && !sel.isCollapsed && box && box.contains(sel.anchorNode)) {
            return sel.toString();
          }
        } catch (_) { }
        return cellText;
      },
      onSecondaryCopy: async () => {
        await copyPlainText(rangeText);
      },
      onAfterRenderBar: (barEl) => {
        const box = barEl.querySelector('[data-ds-xlbox]');
        if (box && cellText) {
          setTimeout(() => {
            try {
              const r = document.createRange();
              r.selectNodeContents(box);
              const s = window.getSelection();
              s.removeAllRanges();
              s.addRange(r);
            } catch (_) { }
          }, 20);
        }
      },
      onApplyHighlight: async (colMeta) => {
        if (typeof opts.onHighlight === 'function') await opts.onHighlight(colMeta.hex, colMeta);
      },
      onRemoveHighlight: typeof opts.onClearHighlight === 'function'
        ? async () => { await opts.onClearHighlight(); }
        : null
    });

    activeSession = {
      bar: barCtrl.bar,
      clearVisuals: () => { },
      onDismiss: opts.onDismiss
    };
  }

  /**
   * Builds a safe DOCX copy with matching text highlights embedded into word/document.xml (<w:shd>).
   */
  async function applyHighlightsToDocxBytes(rawBytes, highlightsMap) {
    if (!window.JSZip && typeof window.lib === 'function') await window.lib('zip');
    if (!window.JSZip) return rawBytes;
    const phrases = [];
    for (const list of Object.values(highlightsMap || {})) {
      for (const h of (list || [])) {
        if (h && h.text && h.text.trim()) {
          phrases.push({ text: h.text.replace(/\s+/g, ' ').trim(), meta: colorMetaByIdOrHex(h.colorId || h.color) });
        }
      }
    }
    if (!phrases.length) return rawBytes;
    const z = await JSZip.loadAsync(rawBytes);
    const docFile = z.file('word/document.xml');
    if (!docFile) return rawBytes;
    let xml = await docFile.async('string');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (!doc || doc.documentElement.localName === 'parsererror') return rawBytes;
    const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const paras = [...doc.getElementsByTagNameNS('*', 'p')];
    for (const p of paras) {
      const pTxt = [...p.getElementsByTagNameNS('*', 't')].map((t) => t.textContent || '').join('').replace(/\s+/g, ' ');
      if (!pTxt) continue;
      for (const ph of phrases) {
        const tokens = ph.text.split(' ').filter((w) => w.length >= 2);
        const matchExact = pTxt.includes(ph.text);
        if (!matchExact && (!tokens.length || !tokens.every((tk) => pTxt.includes(tk)))) continue;
        for (const r of [...p.getElementsByTagNameNS('*', 'r')]) {
          const rt = [...r.getElementsByTagNameNS('*', 't')].map((t) => t.textContent || '').join('');
          if (!rt.trim()) continue;
          if (matchExact ? (ph.text.includes(rt.trim()) || rt.includes(ph.text)) : tokens.some((tk) => rt.includes(tk))) {
            let rPr = [...r.children].find((c) => c.localName === 'rPr');
            if (!rPr) {
              rPr = doc.createElementNS(W_NS, 'w:rPr');
              r.insertBefore(rPr, r.firstChild);
            }
            for (const c of [...rPr.children]) {
              if (c.localName === 'shd' || c.localName === 'highlight') c.remove();
            }
            const shd = doc.createElementNS(W_NS, 'w:shd');
            shd.setAttribute('w:val', 'clear');
            shd.setAttribute('w:color', 'auto');
            shd.setAttribute('w:fill', ph.meta.ooxmlHex);
            rPr.appendChild(shd);
          }
        }
      }
    }
    const outXml = new XMLSerializer().serializeToString(doc);
    z.file('word/document.xml', outXml);
    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 3 } });
  }

  /**
   * Builds a safe PPTX copy with matching text highlights embedded into slide XMLs (<a:highlight>).
   */
  async function applyHighlightsToPptxBytes(rawBytes, highlightsMap) {
    if (!window.JSZip && typeof window.lib === 'function') await window.lib('zip');
    if (!window.JSZip) return rawBytes;
    const z = await JSZip.loadAsync(rawBytes);
    const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
    let modified = false;
    for (const [cardIdxStr, list] of Object.entries(highlightsMap || {})) {
      if (!list || !list.length) continue;
      const slidePath = `ppt/slides/slide${(+cardIdxStr) + 1}.xml`;
      const sf = z.file(slidePath);
      if (!sf) continue;
      const xml = await sf.async('string');
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (!doc || doc.documentElement.localName === 'parsererror') continue;
      const runs = [...doc.getElementsByTagNameNS('*', 'r')];
      for (const hl of list) {
        const phText = String(hl.text || '').replace(/\s+/g, ' ').trim();
        if (!phText) continue;
        const tokens = phText.split(' ').filter((w) => w.length >= 2);
        const meta = colorMetaByIdOrHex(hl.colorId || hl.color);
        for (const r of runs) {
          const rt = [...r.getElementsByTagNameNS('*', 't')].map((t) => t.textContent || '').join('').trim();
          if (!rt) continue;
          if (phText.includes(rt) || rt.includes(phText) || (tokens.length && tokens.some((tk) => rt.includes(tk)))) {
            let rPr = [...r.children].find((c) => c.localName === 'rPr');
            if (!rPr) {
              rPr = doc.createElementNS(A_NS, 'a:rPr');
              r.insertBefore(rPr, r.firstChild);
            }
            for (const c of [...rPr.children]) {
              if (c.localName === 'highlight') c.remove();
            }
            const hlEl = doc.createElementNS(A_NS, 'a:highlight');
            const clr = doc.createElementNS(A_NS, 'a:srgbClr');
            clr.setAttribute('val', meta.ooxmlHex);
            hlEl.appendChild(clr);
            rPr.appendChild(hlEl);
            modified = true;
          }
        }
      }
      if (modified) z.file(slidePath, new XMLSerializer().serializeToString(doc));
    }
    if (!modified) return rawBytes;
    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 3 } });
  }

  /**
   * Builds PDF Highlight annotation dictionaries (/Subtype /Highlight) cleanly via pdf-lib.
   */
  function addPdfHighlightAnnotation(pdfDoc, page, hlObj) {
    const libPdf = window.L || window.PDFLib;
    if (!libPdf || !page || !hlObj || !hlObj.rects || !hlObj.rects.length) return;
    const { width: W, height: H } = page.getSize();
    const meta = colorMetaByIdOrHex(hlObj.colorId || hlObj.color);
    const rgb = meta.pdfRgb || [1, 0.88, 0.28];
    const quads = [];
    let minX = W, minY = H, maxX = 0, maxY = 0;
    for (const r of hlObj.rects) {
      const x1 = +(r.nx * W).toFixed(2);
      const x2 = +((r.nx + r.nw) * W).toFixed(2);
      const yTop = +(H - r.ny * H).toFixed(2);
      const yBot = +(H - (r.ny + r.nh) * H).toFixed(2);
      minX = Math.min(minX, x1);
      maxX = Math.max(maxX, x2);
      minY = Math.min(minY, yBot);
      maxY = Math.max(maxY, yTop);
      // QuadPoints per PDF 1.7 spec: topLeft, topRight, bottomLeft, bottomRight
      quads.push(x1, yTop, x2, yTop, x1, yBot, x2, yBot);
    }
    const PDFName = libPdf.PDFName, PDFArray = libPdf.PDFArray, PDFString = libPdf.PDFString;
    const annotDict = pdfDoc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Highlight'),
      Rect: [minX, minY, maxX, maxY],
      QuadPoints: quads,
      C: rgb,
      CA: 0.45,
      F: 4,
      T: PDFString.of('PixelPage'),
      Contents: PDFString.of((hlObj.text || '').slice(0, 500))
    });
    const annotRef = pdfDoc.context.register(annotDict);
    let annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) {
      annots = pdfDoc.context.obj([]);
      page.node.set(PDFName.of('Annots'), annots);
    }
    annots.push(annotRef);
  }

  window.DOC_SELECT = {
    HIGHLIGHT_PALETTE,
    colorMetaByIdOrHex,
    splitItemsToWords,
    renderHighlightLayer,
    attachPageLongPressSelector,
    attachDomTextSelection,
    openExcelCellInspector,
    applyHighlightsToDocxBytes,
    applyHighlightsToPptxBytes,
    addPdfHighlightAnnotation,
    copyPlainText,
    dismissSelection,
    isActive
  };
})();
