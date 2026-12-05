/* PixelPage Native UX, Instant Touch, Virtualization, Transitions, Shared ToolGrid & Error Polish */
(function () {
  'use strict';
  if (window.UX_CORE) return;

  /* ---- Part 1, 2, 3, 4, 7 Master CSS ---- */
  function injectStyles() {
    if (document.getElementById('ux-core-css')) return;
    const st = document.createElement('style');
    st.id = 'ux-core-css';
    st.textContent = `
      *, *::before, *::after {
        -webkit-user-select: none;
        user-select: none;
        -webkit-touch-callout: none;
        -webkit-tap-highlight-color: transparent;
      }
      input, textarea, [contenteditable="true"], [contenteditable=""],
      .selectable, .selectable *,
      .ow-vp, .ow-vp *, .dpv-txt, .dpv-txt *,
      #ox-finp, #mded {
        -webkit-user-select: text !important;
        user-select: text !important;
        -webkit-touch-callout: default !important;
      }
      img, svg, .ic {
        -webkit-user-drag: none;
        user-drag: none;
      }
      html, body {
        touch-action: manipulation;
        overscroll-behavior: none;
        -webkit-text-size-adjust: 100%;
      }
      main, #m, .ovl .cn, .dpv-body, .shb, .hb, #hl, #sl, #il, #tl {
        overscroll-behavior: none;
        -webkit-overflow-scrolling: touch;
      }
      :focus { outline: none; }
      :focus-visible {
        outline: 2px solid var(--ac, #4d7cff);
        outline-offset: 2px;
      }
      /* Instant physical press feedback (<= 1 frame via JS pointerdown .ux-press + :active) */
      .tile, .tcell, .more, .btn, .row, .scrow, .fcard, .hero, #nv button, .chip, .seg button, .rd, .circ, .gh, .pp-row, .sw {
        transition: transform 120ms cubic-bezier(0.2, 0.9, 0.3, 1.15), opacity 120ms ease;
        contain: layout paint style;
        touch-action: manipulation;
      }
      .ux-press,
      .tile:active, .tcell:active, .more:active, .btn:active, .row:active, .scrow:active, .fcard:active, .hero:active, #nv button:active, .chip:active, .seg button:active, .rd:active, .circ:active, .gh:active, .pp-row:active, .sw:active {
        transform: scale(0.97) !important;
        filter: brightness(0.91) !important;
        transition-duration: 0ms !important;
      }
      /* Compositor-only switch thumb (zero layout shift) */
      .sw {
        contain: layout paint style;
        touch-action: manipulation;
      }
      .sw:after {
        left: 3px !important;
        transform: translate3d(0, 0, 0);
        transition: transform 130ms cubic-bezier(0.2, 0, 0, 1) !important;
        will-change: transform;
      }
      .sw.on:after {
        left: 3px !important;
        transform: translate3d(20px, 0, 0) !important;
      }
      /* Enforce >= 48dp accessible touch targets without altering tight visual icons */
      .tcell, .row, .scrow, .set, .btn, .more { min-height: 48px; }
      .rd { min-width: 48px; min-height: 48px; }
      .circ { position: relative; }
      .circ::after { content: ''; position: absolute; inset: -6px; }
      /* Unified fixed-height 4-column ToolGrid matching All Tools & Images identically */
      .tgrid {
        display: grid !important;
        grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
        gap: 10px 6px !important;
      }
      @media (min-width: 600px) {
        .tgrid { grid-template-columns: repeat(5, minmax(0, 1fr)) !important; }
      }
      .tcell {
        height: 82px !important;
        min-height: 82px !important;
        max-height: 82px !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        justify-content: flex-start !important;
        gap: 7px !important;
        padding: 8px 4px !important;
        border-radius: 14px !important;
        text-align: center !important;
        contain: layout paint style;
      }
      .tcell span {
        font-size: 11px !important;
        font-weight: 600 !important;
        line-height: 1.22 !important;
        display: -webkit-box !important;
        -webkit-line-clamp: 2 !important;
        -webkit-box-orient: vertical !important;
        overflow: hidden !important;
        word-break: break-word !important;
      }
      /* Cached tab panes & tool slide transition */
      #m { animation: none !important; }
      .pp-pane { display: none; width: 100%; }
      .pp-pane.on { display: block; }
      /* In-place spinner for action triggers */
      @keyframes ppSpin { to { transform: rotate(360deg); } }
      .pp-spin {
        display: inline-block;
        width: 16px;
        height: 16px;
        border: 2.2px solid rgba(255, 255, 255, 0.32);
        border-top-color: #ffffff;
        border-radius: 50%;
        animation: ppSpin 650ms linear infinite;
        flex: none;
        will-change: transform;
      }
      .btn.g .pp-spin {
        border-color: rgba(140, 150, 170, 0.35);
        border-top-color: var(--tx, #fff);
      }
      /* GPU-only transform shimmer skeleton */
      @keyframes ppSkelMove {
        0% { transform: translate3d(-100%, 0, 0); }
        100% { transform: translate3d(100%, 0, 0); }
      }
      .pp-skel {
        position: relative;
        overflow: hidden;
        height: 68px;
        margin-bottom: 8px;
        border-radius: 16px;
        background: var(--c1, #14161d);
        border: 1px solid var(--ln, #252834);
        contain: strict;
      }
      .pp-skel::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.06), transparent);
        animation: ppSkelMove 1.1s linear infinite;
        will-change: transform;
      }
      /* Virtual scroll fixed-height container */
      .pp-vlist { position: relative; width: 100%; }
      .pp-vrow { position: absolute; left: 0; right: 0; will-change: transform; contain: layout paint style; }
      /* Strip heavy shadow/blur animations on scroll items */
      .card, .card2, .hist-row, .scrow, .fcard, .fcard2, .tile {
        box-shadow: none !important;
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }
  injectStyles();

  /* ---- Global helpers: Safe selectability & Android ActionMode bridge sync ---- */
  const SELECTABLE_SEL = 'input, textarea, [contenteditable="true"], [contenteditable=""], .selectable, .selectable *, .ow-vp, .ow-vp *, .dpv-txt, .dpv-txt *, .pv-tx, .pv-tx *, .dpv-mob-read, .dpv-mob-read *, .dsel-xl-box, .dsel-xl-box *, .dsel-bar, .dsel-bar *, #ox-finp, #mded';
  function isSelectableTarget(el) {
    return !!(el && el.closest && el.closest(SELECTABLE_SEL));
  }
  function syncAndroidSelectable(allow) {
    try {
      if (window.Android && typeof window.Android.setNativeSelectable === 'function') {
        window.Android.setNativeSelectable(!!allow);
      }
    } catch {}
  }

  document.addEventListener('pointerdown', (e) => {
    syncAndroidSelectable(isSelectableTarget(e.target));
  }, true);
  document.addEventListener('focusin', (e) => {
    const sel = isSelectableTarget(e.target);
    syncAndroidSelectable(sel);
    // Keep focused inputs above soft keyboard cleanly
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      setTimeout(() => {
        try { e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {}
      }, 140);
    }
  }, true);
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      syncAndroidSelectable(isSelectableTarget(document.activeElement));
    }, 30);
  }, true);
  document.addEventListener('contextmenu', (e) => {
    if (isSelectableTarget(e.target)) return;
    if (e.target && e.target.closest && e.target.closest('.hist-row, #oe-stats')) return; // app custom context actions
    e.preventDefault();
    e.stopPropagation();
  }, true);
  document.addEventListener('selectstart', (e) => {
    if (!isSelectableTarget(e.target)) {
      e.preventDefault();
    }
  }, true);
  document.addEventListener('dragstart', (e) => {
    if (e.target && (e.target.tagName === 'IMG' || e.target.tagName === 'SVG')) {
      e.preventDefault();
    }
  }, true);

  function stampDraggableFalse(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('img, svg').forEach((el) => {
      try {
        el.setAttribute('draggable', 'false');
        if (el.tagName === 'IMG') {
          if (!el.getAttribute('loading')) el.setAttribute('loading', 'lazy');
          if (!el.getAttribute('decoding')) el.setAttribute('decoding', 'async');
        }
      } catch {}
    });
  }

  /* ---- Part 2: Instant <= 16ms Pressed State via pointerdown ---- */
  const PRESS_SEL = '.tile, .tcell, .more, .btn, .row, .scrow, .fcard, .hero, #nv button, .chip, .seg button, .rd, .circ, .gh, .pp-row, .sw';
  let activePressEl = null, pressStartX = 0, pressStartY = 0;

  function clearPress() {
    if (!activePressEl) return;
    const el = activePressEl;
    activePressEl = null;
    el.classList.remove('ux-press');
    setTimeout(() => {
      if (el.style && el.style.willChange === 'transform') el.style.willChange = 'auto';
    }, 140);
  }

  document.addEventListener('pointerdown', (e) => {
    const t = e.target && e.target.closest && e.target.closest(PRESS_SEL);
    if (!t || t.disabled) return;
    clearPress();
    activePressEl = t;
    pressStartX = e.clientX || 0;
    pressStartY = e.clientY || 0;
    t.style.willChange = 'transform';
    t.classList.add('ux-press');
  }, { capture: true, passive: true });

  document.addEventListener('pointermove', (e) => {
    if (!activePressEl) return;
    if (Math.hypot((e.clientX || 0) - pressStartX, (e.clientY || 0) - pressStartY) > 10) {
      clearPress();
    }
  }, { capture: true, passive: true });
  document.addEventListener('pointerup', clearPress, { capture: true, passive: true });
  document.addEventListener('pointercancel', clearPress, { capture: true, passive: true });

  /* ---- Part 2: Range slider rAF throttle + haptic tick ---- */
  let rangeRaf = 0;
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el || el.type !== 'range') return;
    if (rangeRaf) return;
    rangeRaf = requestAnimationFrame(() => {
      rangeRaf = 0;
    });
  }, { passive: true });

  /* ---- Part 3 & 4: Unified Components (ToolTile, ToolGrid, Button, Toggle, Row, Sheet) ---- */
  const escH = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const iconHtml = (k, cls) => (typeof window.ic === 'function' ? window.ic(k, cls) : '');

  function ToolTile(t) {
    const act = t.act || 'tool';
    const attrs = [
      `class="tcell"`,
      `data-a="${escH(act)}"`,
      t.id && !t.act ? `data-id="${escH(t.id)}"` : (t.id ? `data-tid="${escH(t.id)}"` : ''),
      t.f ? `data-f="${escH(t.f)}"` : '',
      `aria-label="${escH(t.n)}"`
    ].filter(Boolean).join(' ');
    return `<button ${attrs}><span style="color:${t.c || '#1fc7a0'}">${iconHtml(t.i)}</span><span>${escH(t.n)}</span></button>`;
  }

  function ToolGrid(groups, query = '') {
    const q = String(query || '').toLowerCase().trim();
    let h = '', any = false;
    for (const g of groups) {
      const filtered = q
        ? g.items.filter((t) => ((t.n || '') + ' ' + (t.d || '') + ' ' + (g.label || '')).toLowerCase().includes(q))
        : g.items;
      if (!filtered.length) continue;
      any = true;
      h += `<div class="tcat" style="color:${g.color || 'var(--ac)'}">${escH(g.label)}</div><div class="tgrid">${filtered.map(ToolTile).join('')}</div>`;
    }
    return any ? h : `<div class="empty">${iconHtml('srch')}<b>No match</b><span>Try another keyword</span></div>`;
  }

  function CoreTile(t) {
    return `<button class="tile" data-a="${t.act || (t.tab ? 'tab' : 'tool')}" ${t.tab ? `data-t="${t.id}"` : `data-id="${t.id}"`} aria-label="${escH(t.n)}"><div class="sq" style="color:${t.c}">${iconHtml(t.i)}</div><div><b>${escH(t.n)}</b><small>${escH(t.s)}</small></div></button>`;
  }

  function Row({ a, icon, color, title, sub, attrs = '', chevron = true }) {
    return `<button class="row" data-a="${escH(a)}" ${attrs} aria-label="${escH(title)}"><div class="sq" style="color:${color || 'var(--ac)'}">${iconHtml(icon)}</div><div><b>${escH(title)}</b><span>${escH(sub)}</span></div>${chevron ? iconHtml('ch', 'ch') : ''}</button>`;
  }

  function Button({ a, label, cls = 'btn', id = '', disabled = false, attrs = '' }) {
    return `<button class="${cls}" ${id ? `id="${escH(id)}"` : ''} data-a="${escH(a)}" ${disabled ? 'disabled' : ''} ${attrs}>${escH(label)}</button>`;
  }

  function Toggle(k, t, s, ico, isOn) {
    return `<div class="set"><span class="mu" style="margin:0">${iconHtml(ico)}</span><div><b>${escH(t)}</b><small>${escH(s)}</small></div><button class="sw ${isOn ? 'on' : ''}" data-a="sw" data-k="${escH(k)}" role="switch" aria-checked="${!!isOn}" aria-label="${escH(t)}"></button></div>`;
  }

  /* ---- Part 4: Shared Image Tab Groups (exact 4-column match with All Tools) ---- */
  const IMG_COLOR = '#1fc7a0';
  const IMG_GROUPS = [
    {
      label: 'IMAGE EDIT',
      color: IMG_COLOR,
      items: [
        { id: 'img_edit_tile', n: 'Edit Image', d: 'draw crop blur text stickers annotate screenshot photo', i: 'photo', c: IMG_COLOR, act: 'imgedit' }
      ]
    },
    {
      label: 'CONVERT FORMAT',
      color: IMG_COLOR,
      items: [
        { id: 'img_png', n: 'PNG', d: 'lossless transparency png convert', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'png' },
        { id: 'img_jpg', n: 'JPG', d: 'jpeg jpg photo compress', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'jpg' },
        { id: 'img_webp', n: 'WEBP', d: 'webp small modern', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'webp' },
        { id: 'img_svg', n: 'SVG', d: 'svg wrapper image', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'svg' },
        { id: 'img_trace', n: 'Trace', d: 'vector trace svg paths', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'trace' },
        { id: 'img_line', n: 'Line Art', d: 'sketch outline black white edges', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'line' },
        { id: 'img_tiff', n: 'TIFF', d: 'tiff print lossless', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'tiff' },
        { id: 'img_bmp', n: 'BMP', d: 'bmp bitmap uncompressed', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'bmp' },
        { id: 'img_ico', n: 'ICO', d: 'ico favicon icon windows', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'ico' },
        { id: 'img_gif', n: 'GIF', d: 'gif 256 colours', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'gif' },
        { id: 'img_half', n: 'Half Size', d: '50% resize downscale shrink jpg', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'half' },
        { id: 'img_avif', n: 'AVIF', d: 'avif hdr nextgen compression', i: 'convimg', c: IMG_COLOR, act: 'imgconv', f: 'avif' }
      ]
    },
    {
      label: 'COMPRESS IMAGE',
      color: IMG_COLOR,
      items: [
        { id: 'img_cmp_tile', n: 'Compress Image', d: 'compress shrink mb kb target size', i: 'compimg', c: IMG_COLOR, act: 'imgcomp' }
      ]
    }
  ];

  function shotsList(q) {
    return ToolGrid(IMG_GROUPS, q);
  }

  function shotsViewUnified() {
    return `<h2 class="pg">Images</h2><div class="search">${iconHtml('srch')}<input id="iq" placeholder="Search for a tool..." aria-label="Search image tools"></div><div id="il">${shotsList('')}</div>`;
  }

  /* ---- Live search wiring for #iq (Images) & #q (All Tools) without full re-render ---- */
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'iq') {
      const box = document.getElementById('il');
      if (box) {
        box.innerHTML = shotsList(t.value);
        stampDraggableFalse(box);
      }
    }
  });

  /* ---- Image Edit tile trigger (works cleanly in Chromium & Android WebView) ---- */
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest && e.target.closest('[data-a="imgedit"]');
    if (!btn) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (typeof window.fileIn === 'function' && typeof window.openShot === 'function') {
      window.fileIn(false, 'image/*', (fs) => { if (fs && fs[0]) window.openShot(fs[0]); });
    } else if (typeof window.plusSheet === 'function') {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = () => { if (inp.files && inp.files[0] && window.openShot) window.openShot(inp.files[0]); inp.remove(); };
      document.body.appendChild(inp); inp.click();
    }
  }, true);

  /* ---- Part 3 & 7: IndexedDB <=256px Thumbnail Cache & Skeleton Helpers ---- */
  let thumbDbP = null;
  const thumbMem = new Map();
  function openThumbDb() {
    if (thumbDbP) return thumbDbP;
    thumbDbP = new Promise((res) => {
      try {
        const req = indexedDB.open('pp_thumbs_v1', 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('t')) req.result.createObjectStore('t'); };
        req.onsuccess = () => res(req.result);
        req.onerror = () => res(null);
      } catch { res(null); }
    });
    return thumbDbP;
  }

  async function getCachedThumb(key, makeFn) {
    if (thumbMem.has(key)) return thumbMem.get(key);
    const db = await openThumbDb();
    if (db) {
      const hit = await new Promise((res) => {
        try {
          const r = db.transaction('t', 'readonly').objectStore('t').get(key);
          r.onsuccess = () => res(r.result || null);
          r.onerror = () => res(null);
        } catch { res(null); }
      });
      if (hit) {
        thumbMem.set(key, hit);
        return hit;
      }
    }
    if (!makeFn) return null;
    const val = await makeFn();
    if (val && db) {
      thumbMem.set(key, val);
      requestIdle(() => {
        try { db.transaction('t', 'readwrite').objectStore('t').put(val, key); } catch {}
      });
    }
    return val;
  }

  function skeletonHtml(rows = 4) {
    let h = '';
    for (let i = 0; i < rows; i++) h += '<div class="pp-skel" aria-hidden="true"></div>';
    return h;
  }

  function requestIdle(fn) {
    if (typeof requestIdleCallback === 'function') return requestIdleCallback(fn, { timeout: 600 });
    return setTimeout(fn, 16);
  }

  /* ---- Part 3 & 6: Virtualized Fixed-Row DOM-Recycling List Renderer (0 innerHTML on scroll!) ---- */
  function mountVirtualList(host, items, rowHeight, renderItemFn, scrollEl, updatePoolRowFn) {
    if (!host || !scrollEl) return;
    if (!items || items.length < 24) {
      host.innerHTML = items.map(renderItemFn).join('');
      stampDraggableFalse(host);
      return;
    }
    const BUFFER = 5;
    const totalH = items.length * rowHeight;
    const wrap = document.createElement('div');
    wrap.className = 'pp-vlist';
    wrap.style.height = totalH + 'px';
    host.innerHTML = '';
    host.appendChild(wrap);

    const vhInit = scrollEl.clientHeight || 914;
    const poolSize = Math.min(items.length, Math.ceil(vhInit / rowHeight) + BUFFER * 2 + 2);
    const pool = [];
    for (let s = 0; s < poolSize; s++) {
      const slot = document.createElement('div');
      slot.className = 'pp-vrow';
      slot.style.height = rowHeight + 'px';
      slot.innerHTML = renderItemFn(items[s], s);
      stampDraggableFalse(slot);
      slot.dataset.vidx = String(s);
      slot.style.transform = `translate3d(0,${s * rowHeight}px,0)`;
      wrap.appendChild(slot);
      pool.push(slot);
    }

    let lastStart = 0, lastEnd = poolSize, rafId = 0;
    const hostTopOffset = host.offsetTop || 0;

    function bindSlot(slot, idx) {
      const item = items[idx];
      if (!item) { slot.style.display = 'none'; return; }
      slot.style.display = '';
      slot.style.transform = `translate3d(0,${idx * rowHeight}px,0)`;
      if (+slot.dataset.vidx === idx) return;
      slot.dataset.vidx = String(idx);
      if (typeof updatePoolRowFn === 'function') {
        updatePoolRowFn(slot, item, idx);
      } else {
        // Fast DOM update path for standard .hist-row / .scrow without innerHTML re-parse
        const rootBtn = slot.firstElementChild;
        if (rootBtn) {
          if (rootBtn.dataset.hid !== undefined) rootBtn.dataset.hid = item.id || '';
          if (rootBtn.dataset.id !== undefined) rootBtn.dataset.id = item.id || '';
          const moreBtn = rootBtn.querySelector('.hist-more');
          if (moreBtn && moreBtn.dataset.hid !== undefined) moreBtn.dataset.hid = item.id || '';
          const titleEl = rootBtn.querySelector('b');
          const subEl = rootBtn.querySelector('span');
          if (titleEl && subEl && item.n) {
            titleEl.textContent = item.n;
            const extP = item.p ? `${item.p}p · ` : '';
            const kb = item.s > 1e6 ? (item.s / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round((item.s || 0) / 1e3)) + ' KB';
            subEl.textContent = `${item.t || ''} · ${extP}${kb}`;
          } else {
            slot.innerHTML = renderItemFn(item, idx);
          }
        }
      }
    }

    function paintWindow() {
      rafId = 0;
      const st = Math.max(0, (scrollEl.scrollTop || 0) - hostTopOffset);
      const vh = scrollEl.clientHeight || 914;
      const start = Math.max(0, Math.floor(st / rowHeight) - BUFFER);
      const end = Math.min(items.length, start + poolSize);
      if (start === lastStart && end === lastEnd) return;
      lastStart = start; lastEnd = end;
      for (let k = 0; k < poolSize; k++) {
        const idx = start + k;
        bindSlot(pool[k], idx < end ? idx : -1);
      }
    }

    const onScroll = () => { if (!rafId) rafId = requestAnimationFrame(paintWindow); };
    if (host._uxVScroll && host._uxVScrollTarget) {
      host._uxVScrollTarget.removeEventListener('scroll', host._uxVScroll);
    }
    host._uxVScroll = onScroll;
    host._uxVScrollTarget = scrollEl;
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
  }

  /* ---- Part 7: Friendly Actionable Error Translator & Button Spinner Helper ---- */
  function friendlyError(err) {
    const raw = String((err && err.message) || err || '').trim();
    const low = raw.toLowerCase();
    if (/abort|cancel/.test(low) && !/download paused|download cancel/i.test(low)) return 'Cancelled.';
    if (/password/.test(low) || (err && err.name === 'PasswordException')) {
      return 'This PDF is password protected. Unlock it first with Unlock PDF.';
    }
    if (/invalid pdf|invalidpdf|no pdf header|corrupt/.test(low) && !/language pack|unavailable/i.test(low)) {
      return 'This file appears damaged or not a valid PDF. Try Repair PDF.';
    }
    if (/memory|allocation|oom|out of memory|rangeerror/.test(low)) {
      return 'Not enough memory for a file this size. Try Compress or Half Size first.';
    }
    if (/no selectable text/.test(low)) {
      return 'No selectable text found. Run OCR PDF first to recognise text.';
    }
    if (/model_not_installed|model_unsupported|requires downloading|download offline language pack|pair_not_bundled/i.test(raw)) {
      return raw.replace(/^MODEL_NOT_INSTALLED:\s*/i, '');
    }
    if (/pack (?:installed|already installed)|removed .* pack|connect to the internet|wi-fi required|download failed|network error/i.test(low)) {
      return raw;
    }
    if (/^(?:typeerror:\s*)?(?:failed to fetch|load failed|networkerror|net::)/i.test(low) || (/^(?:offline|network request failed)$/i.test(low))) {
      return 'This action requires a one-time download in Settings -> Translation.';
    }
    if (!raw || raw.length > 180) return 'Could not finish this operation. Please check your file and try again.';
    return raw;
  }

  function setBusyBtn(btn, busy, busyLabel) {
    if (!btn) return;
    if (busy) {
      if (!btn.dataset.uxOrigHtml) btn.dataset.uxOrigHtml = btn.innerHTML;
      btn.dataset.uxBusy = '1';
      btn.disabled = true;
      btn.innerHTML = `<span class="pp-spin" aria-hidden="true"></span><span>${escH(busyLabel || 'Working…')}</span>`;
    } else {
      btn.disabled = false;
      delete btn.dataset.uxBusy;
      if (btn.dataset.uxOrigHtml) {
        btn.innerHTML = btn.dataset.uxOrigHtml;
        delete btn.dataset.uxOrigHtml;
      } else if (busyLabel) {
        btn.textContent = busyLabel;
      }
    }
  }

  /* ---- Part 3 & 6: Persistent Cached Tabs, Smooth Cross-Fade / Slide Transitions & Debounce/Locks ---- */
  const UI_STATE_KEY = 'pk_ui_v1';
  const scrollMap = {};
  let uiState = { tab: 'home', scroll: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(UI_STATE_KEY) || 'null');
    if (saved && saved.tab) uiState = saved;
    Object.assign(scrollMap, uiState.scroll || {});
  } catch {}

  function saveUiState() {
    requestIdle(() => {
      try {
        localStorage.setItem(UI_STATE_KEY, JSON.stringify({ tab: window.S ? window.S.tab : 'home', scroll: scrollMap }));
      } catch {}
    });
  }

  let navBuilt = false;
  let lastPaneKey = '';
  let lastHomeSig = '';
  let lastSettingsSig = '';
  let navLockUntil = 0;
  const tileTapAt = new Map();

  // Tile 300ms debounce + nav 240ms lock + duplicate job trigger lock (Part 6)
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest && e.target.closest('[data-a]');
    if (!a) return;
    const act = a.dataset.a;
    // Debounce tool/nav tile taps within 300ms on identical trigger (excluding bottom nav tabs so rapid tab switching is never dropped)
    if (act === 'tool' || act === 'imgconv' || act === 'imgcomp' || act === 'imgedit' || act === 'pickshot') {
      const sig = act + ':' + (a.dataset.id || a.dataset.f || a.dataset.t || '');
      const now = performance.now();
      const prev = tileTapAt.get(sig) || 0;
      if (now - prev < 300) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      tileTapAt.set(sig, now);
    }
    // Block stacked overlays while open/close transition is locking (< 220ms)
    if (act === 'tool' || act === 'imgconv' || act === 'imgcomp' || act === 'scanopen') {
      const now = performance.now();
      if (now < navLockUntil) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      navLockUntil = now + 220;
    }
    // Single-job / double-tap guard on trigger buttons
    if (act === 'run' || act === 'x6run' || act === 'cvgo') {
      if (a.dataset.uxBusy === '1' || a.disabled) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
    }
  }, true);

  function ensureNavBuilt() {
    const nv = document.getElementById('nv');
    if (!nv || !window.NAV) return false;
    if (!navBuilt || !nv.querySelector('[data-a="tab"]')) {
      nv.innerHTML = window.NAV.map(([t, l, i], n) =>
        (n === 3 ? `<button class="fab" data-a="plus" aria-label="Add">${iconHtml('plus')}<span>Add</span></button>` : '') +
        `<button data-a="tab" data-t="${t}" aria-label="${escH(l)}">${iconHtml(i)}<span>${escH(l)}</span></button>`
      ).join('');
      navBuilt = true;
      stampDraggableFalse(nv);
    }
    return true;
  }

  function updateNavActive(activeTab, hidden) {
    const nv = document.getElementById('nv');
    if (!nv) return;
    nv.style.display = hidden ? 'none' : '';
    const btns = nv.querySelectorAll('button[data-a="tab"]');
    btns.forEach((b) => {
      const on = !hidden && b.dataset.t === activeTab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
  }

  function ensurePane(m, key) {
    let p = m.querySelector(`:scope > .pp-pane[data-pane="${key}"]`);
    if (!p) {
      p = document.createElement('div');
      p.id = 'pp-pane-' + key;
      p.className = 'pp-pane';
      p.dataset.pane = key;
      m.appendChild(p);
    }
    return p;
  }

  function animatePaneIn(el, kind) {
    if (!el || !el.animate) return;
    el.style.willChange = kind === 'slide' ? 'transform, opacity' : 'opacity';
    const anim = kind === 'slide'
      ? el.animate(
          [{ transform: 'translate3d(28px,0,0)', opacity: 0 }, { transform: 'translate3d(0,0,0)', opacity: 1 }],
          { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'both' }
        )
      : el.animate(
          [{ opacity: 0.4 }, { opacity: 1 }],
          { duration: 120, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'both' }
        );
    anim.onfinish = anim.oncancel = () => {
      el.style.willChange = 'auto';
      try { anim.cancel(); } catch {}
    };
  }

  function installCoreHooks() {
    // Global double-tap debounce on discrete action buttons (excluding repeat zoom/page steppers & form inputs)
    if (!window.__ppDebounceInstalled) {
      window.__ppDebounceInstalled = true;
      const STEPPER_ACTS = new Set(['zin', 'zout', 'szd', 'pp', 'np', 'vpg', 'dpvsrn', 'dpvsrp', 'vsn', 'vsp', 'sw', 'qtog', 'sgrid', 'sauto', 'sfl', 'undo', 'redo', 'vundo', 'vredo', 'aundo', 'aredo', 'back', 'pvback', 'docpvback', 'shback', 'rvback', 'upback', 'icback', 'cvtback', 'tbswback', 'tab', 'tbsw', 'tbswitcher', 'tbopen']);
      document.addEventListener('click', (e) => {
        if (!e.isTrusted) return;
        const btn = e.target.closest('button[data-a],button[data-wp],button[data-oe]');
        if (!btn || btn.disabled) return;
        if (btn.closest('[data-sh="back"]')) return;
        const key = btn.dataset.a || btn.dataset.wp || btn.dataset.oe || '';
        if (STEPPER_ACTS.has(key) || btn.closest('.ox-fchk-row, .ox-fitem')) return;
        const now = Date.now();
        const prev = +(btn.dataset._lastTap || 0);
        if (now - prev < 300) {
          e.stopImmediatePropagation();
          e.preventDefault();
          return;
        }
        btn.dataset._lastTap = String(now);
      }, true);
    }

    // Override shotsView, shotsList, coreTile, and toolList globally with shared PP_UI components (Part 4)
    window.shotsList = shotsList;
    window.shotsView = shotsViewUnified;
    if (typeof window.coreTile === 'function' || window.CORE) {
      window.coreTile = CoreTile;
    }
    if (Array.isArray(window.GR) && window.TM) {
      window.toolList = function (q) {
        const groups = window.GR.map(([g, label]) => ({
          label,
          color: (window.CAT_COL && window.CAT_COL[g]) || 'var(--ac)',
          items: Object.values(window.TM).filter((t) => t.g === g)
        }));
        return ToolGrid(groups, q);
      };
    }

    // Rebind Scans loader cleanly with skeleton -> lazy thumbs + virtualization
    if (typeof window.loadScans === 'function' && !window.loadScans._uxWrapped) {
      window.loadScans = async function () {
        const b = document.getElementById('sl');
        if (!b || typeof window.dbAll !== 'function') return;
        const l = (await window.dbAll()).sort((a, c) => c.date - a.date);
        if (!l.length) {
          b.innerHTML = `<div class="empty">${iconHtml('scan')}<b>No scans yet</b>Scanned PDFs you save appear here.<div style="margin-top:16px"><button class="btn" style="max-width:220px;margin:0 auto" data-a="scanopen">Start Scanning</button></div></div>`;
          return;
        }
        const rowHtml = (r) => `<button class="scrow" data-a="scopen" data-id="${r.id}"><img src="${r.thumb || ''}" loading="lazy" decoding="async" draggable="false"><div><b>${escH(r.title)}</b><span>${r.n} page${r.n > 1 ? 's' : ''} · ${window.fsz ? window.fsz(r.size) : ''} · ${new Date(r.date).toLocaleDateString()}</span></div>${iconHtml('ch', 'ch')}</button>`;
        const sc = document.getElementById('m');
        mountVirtualList(b, l, 74, rowHtml, sc || b);
      };
      window.loadScans._uxWrapped = true;
    }

    // Override finish & toast errors to trigger native haptic patterns (Part 2)
    if (typeof window.finish === 'function' && !window.finish._uxHapticWrapped) {
      const origFinish = window.finish;
      window.finish = async function () {
        const res = await origFinish.apply(this, arguments);
        if (window.vib) window.vib('ok');
        return res;
      };
      window.finish._uxHapticWrapped = true;
    }

    // Install persistent DOM-caching render() (Parts 3 & 6)
    if (typeof window.render === 'function' && !window.render._uxCached) {
      const origRender = window.render;
      const origTools = window.tools;
      const origHome = window.home;
      const origHistory = window.historyView;
      const origSettings = window.settings;
      const origScans = window.scansView;

      // Restore initial saved tab if on clean boot with no active tool
      if (window.S && !window.S.tool && window.S.tab === 'home' && uiState.tab && ['home', 'tools', 'shots', 'history', 'settings'].includes(uiState.tab)) {
        window.S.tab = uiState.tab;
      }

      const uxRender = function () {
        if (typeof window.theme === 'function') window.theme();
        const m = document.getElementById('m');
        if (!m || !window.S) return origRender.apply(this, arguments);

        // Remember WordEditor or legacy EditPDF path
        const ed = S.tool === 'edit' || S.tool === 'sign';
        ensureNavBuilt();
        updateNavActive(S.tool ? '' : S.tab, ed);
        if (S.tool !== 'edit' && S.tool !== 'sign') window.AN = null;

        if (S.tool === 'edit' && window.WORD_EDITOR && window.WORD_EDITOR.isActive()) {
          return;
        }
        // Clean up any stray non-pane DOM (e.g. unmounted #wp-root or loader markup) so Home/Tabs never render underneath an editor
        [...m.children].forEach((ch) => {
          if (!ch.classList || !ch.classList.contains('pp-pane')) ch.remove();
        });
        if (S.tool === 'sign' || (S.tool === 'edit' && window._ppE)) {
          m.className = 'edmode';
          const pane = ensurePane(m, 'tool');
          m.querySelectorAll(':scope > .pp-pane').forEach((el) => el.classList.toggle('on', el === pane));
          pane.innerHTML = window.editView();
          if (window.drawPage) window.drawPage();
          lastPaneKey = 'tool:edit';
          if (window.tbChip) window.tbChip();
          return;
        }
        if (S.tool === 'edit') { S.tool = null; }

        m.className = ed ? 'edmode' : '';
        updateNavActive(S.tool ? '' : S.tab, ed);

        const nextKey = S.tool ? ('tool:' + S.tool) : S.tab;
        if (lastPaneKey && lastPaneKey !== nextKey) {
          scrollMap[lastPaneKey] = m.scrollTop;
          saveUiState();
        }

        const isNewPane = lastPaneKey !== nextKey;

        if (S.tool) {
          const pane = ensurePane(m, 'tool');
          m.querySelectorAll(':scope > .pp-pane').forEach((el) => el.classList.toggle('on', el === pane));
          pane.innerHTML = window.toolView(S.tool);
          stampDraggableFalse(pane);
          if (window.VT && window.VT.includes(S.tool) && S.files.length && window.vtInit) window.vtInit();
          if (isNewPane) {
            m.scrollTop = 0;
            animatePaneIn(pane, 'slide');
            // Idle pre-warm worker pool & common helpers when user opens a tool screen (Part 5)
            requestIdle(() => {
              if (window.PP_POOL) window.PP_POOL.warmup();
              if (window.lib && ['word2pdf', 'ppt2pdf', 'xls2pdf', 'pdf2word', 'pdf2xls', 'pdf2ppt', 'merge'].includes(S.tool)) {
                window.lib('zip').catch(() => {});
              }
            });
          }
          lastPaneKey = nextKey;
          if (window.tbChip) window.tbChip();
          return;
        }

        // Non-tool persistent tab pane
        const tab = S.tab || 'home';
        const pane = ensurePane(m, tab);
        m.querySelectorAll(':scope > .pp-pane').forEach((el) => el.classList.toggle('on', el === pane));

        if (tab === 'tools') {
          if (!pane.dataset.built) {
            pane.innerHTML = origTools();
            pane.dataset.built = '1';
            stampDraggableFalse(pane);
          }
        } else if (tab === 'shots') {
          if (!pane.dataset.built) {
            pane.innerHTML = shotsViewUnified();
            pane.dataset.built = '1';
            stampDraggableFalse(pane);
          }
        } else if (tab === 'home') {
          const act = window.DOC_SESSION && window.DOC_SESSION.getActivePdf();
          const sig = (document.documentElement.dataset.theme || '') + '|' + (act ? (act.name + ':' + act.size) : '');
          if (!pane.dataset.built || lastHomeSig !== sig) {
            pane.innerHTML = origHome();
            pane.dataset.built = '1';
            lastHomeSig = sig;
            stampDraggableFalse(pane);
          }
        } else if (tab === 'settings') {
          const sig = JSON.stringify(window.cfg || {});
          if (!pane.dataset.built || lastSettingsSig !== sig) {
            const stBefore = m.scrollTop;
            pane.innerHTML = origSettings();
            pane.dataset.built = '1';
            lastSettingsSig = sig;
            stampDraggableFalse(pane);
            if (!isNewPane) m.scrollTop = stBefore;
          }
          if (typeof window.renderLangPacksCard === 'function') window.renderLangPacksCard();
        } else if (tab === 'history') {
          pane.innerHTML = origHistory();
          pane.dataset.built = '1';
          stampDraggableFalse(pane);
        } else if (tab === 'scans') {
          pane.innerHTML = origScans ? origScans() : '';
          const sl = pane.querySelector('#sl');
          if (sl) sl.innerHTML = skeletonHtml(3);
          if (window.loadScans) window.loadScans();
          pane.dataset.built = '1';
        }

        if (isNewPane) {
          m.scrollTop = scrollMap[tab] || 0;
          animatePaneIn(pane, 'fade');
        }
        lastPaneKey = nextKey;
        saveUiState();
        if (window.tbChip) window.tbChip();
      };
      uxRender._uxCached = true;
      window.render = uxRender;
    }

    // Wrap run & x6run with immediate spinner UI feedback + friendly errors (Parts 2, 6, 7)
    if (typeof window.run === 'function' && !window.run._uxWrapped) {
      const origRun = window.run;
      window.run = async function () {
        const b = document.getElementById('rb');
        if (b && b.dataset.uxBusy === '1') return;
        setBusyBtn(b, true, 'Working…');
        try {
          return await origRun.apply(this, arguments);
        } finally {
          const bAfter = document.getElementById('rb');
          if (bAfter && bAfter.dataset.uxBusy === '1') setBusyBtn(bAfter, false);
        }
      };
      window.run._uxWrapped = true;
    }

    // Smooth predictive back edge-swipe visual preview + cancel hooks
    function topBackTarget() {
      return document.querySelector('#sheet.on > div, #cvt, #docpv, #pv, #oe-root, #m > .pp-pane[data-pane="tool"].on');
    }
    window.uxBackProgress = function (progress, edgeSign) {
      const el = topBackTarget();
      if (!el) return;
      const dx = Math.round(progress * 44) * (edgeSign || 1);
      el.style.willChange = 'transform, opacity';
      el.style.transform = `translate3d(${dx}px, 0, 0)`;
      el.style.opacity = String(1 - progress * 0.25);
    };
    window.uxBackCancel = function () {
      const el = topBackTarget();
      if (!el) return;
      const a = el.animate(
        [{ transform: el.style.transform || 'none', opacity: el.style.opacity || 1 }, { transform: 'translate3d(0,0,0)', opacity: 1 }],
        { duration: 150, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
      );
      a.onfinish = a.oncancel = () => {
        el.style.transform = '';
        el.style.opacity = '';
        el.style.willChange = 'auto';
      };
    };

    // Reverse slide-out on closing active tool / overlay (Part 3 & 6)
    if (typeof window.appBack === 'function' && !window.appBack._uxWrapped) {
      const origAppBack = window.appBack;
      window.appBack = function () {
        const toolPane = document.querySelector('#m > .pp-pane[data-pane="tool"].on');
        const ovl = document.querySelector('#cvt');
        const sheetOn = document.querySelector('#sheet.on');
        if (ovl && !sheetOn && ovl.animate) {
          const clone = ovl.cloneNode(true);
          clone.id = '';
          clone.style.pointerEvents = 'none';
          const ok = origAppBack.apply(this, arguments);
          if (ok) {
            document.body.appendChild(clone);
            const an = clone.animate(
              [{ transform: 'translate3d(0,0,0)', opacity: 1 }, { transform: 'translate3d(32px,0,0)', opacity: 0 }],
              { duration: 160, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }
            );
            an.onfinish = an.oncancel = () => clone.remove();
          }
          return ok;
        }
        const res = origAppBack.apply(this, arguments);
        if (toolPane && !window.S.tool) {
          // Reverse slide transition handled smoothly cleanly by restoring cached tab pane
          const tabPane = document.querySelector(`#m > .pp-pane[data-pane="${window.S.tab}"].on`);
          if (tabPane) animatePaneIn(tabPane, 'fade');
        }
        return res;
      };
      window.appBack._uxWrapped = true;
    }

    // Track passive scroll position on #m cleanly with rAF throttle
    const m = document.getElementById('m');
    if (m && !m._uxScrollBound) {
      m._uxScrollBound = true;
      let scRaf = 0;
      m.addEventListener('scroll', () => {
        if (scRaf) return;
        scRaf = requestAnimationFrame(() => {
          scRaf = 0;
          if (!window.S) return;
          const k = window.S.tool ? ('tool:' + window.S.tool) : window.S.tab;
          scrollMap[k] = m.scrollTop;
        });
      }, { passive: true });
    }

    // Persist scroll position on background/hide
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && window.S) {
        const mEl = document.getElementById('m');
        if (mEl) scrollMap[window.S.tool ? ('tool:' + window.S.tool) : window.S.tab] = mEl.scrollTop;
        saveUiState();
      }
    });

    // Ensure initial DOM gets stamped & rendered cleanly with persistent panes
    stampDraggableFalse(document.body);

    // Pre-build heavy static tabs (All Tools, Images) in idle time after initial paint so 1st tap is instant
    requestIdle(() => {
      const mEl = document.getElementById('m');
      if (!mEl || !window.S) return;
      if (typeof origTools === 'function') {
        const pt = ensurePane(mEl, 'tools');
        if (!pt.dataset.built) { pt.innerHTML = origTools(); pt.dataset.built = '1'; stampDraggableFalse(pt); }
      }
      const ps = ensurePane(mEl, 'shots');
      if (!ps.dataset.built) { ps.innerHTML = shotsViewUnified(); ps.dataset.built = '1'; stampDraggableFalse(ps); }
    });
  }

  function createBarHideController(hostEl, scrollEl, opts = {}) {
    if (!hostEl || !scrollEl) return null;
    let hidden = false;
    let lastTop = scrollEl.scrollTop || 0;
    let downAcc = 0, upAcc = 0;
    let mutedUntil = 0;
    let pinching = false;
    let activePtrCount = 0;

    const isScrlDragging = () => !!(hostEl.dataset && hostEl.dataset.scrlDragging === '1');
    const hasModalOrLock = () => {
      if (pinching || activePtrCount > 1) return true;
      if (document.querySelector('#sheet.on, .xlv-modal-bd, .oe-dlg-bd, .oe-sheet-bd, #dpv-menu, #dpv-notes, #dpv-prev-ovl, #pvprev, #vt-zoom-ovl, #tb-switcher')) return true;
      if (window.WORD_EDITOR && WORD_EDITOR.isActive && WORD_EDITOR.isActive()) return true;
      if (window.visualViewport && window.visualViewport.height < window.innerHeight * 0.78) return true;
      if (typeof opts.isLocked === 'function' && opts.isLocked()) return true;
      return false;
    };

    const apply = (nextHidden) => {
      const target = !!nextHidden && !hasModalOrLock();
      if (target === hidden && hostEl.classList.contains('bars-hid') === target) return;
      hidden = target;
      hostEl.classList.toggle('bars-hid', hidden);
      if (typeof opts.onChange === 'function') opts.onChange(hidden);
    };

    const onScroll = () => {
      if (isScrlDragging() || performance.now() < mutedUntil) {
        lastTop = scrollEl.scrollTop || 0;
        downAcc = upAcc = 0;
        return;
      }
      const curTop = scrollEl.scrollTop || 0;
      const dy = curTop - lastTop;
      lastTop = curTop;
      if (hasModalOrLock()) { apply(false); downAcc = upAcc = 0; return; }
      const maxScroll = Math.max(0, (scrollEl.scrollHeight || 0) - (scrollEl.clientHeight || 0));
      if (curTop <= 16) {
        downAcc = 0; upAcc = 0;
        apply(false);
        return;
      }
      const minHideTop = opts.minHideTop != null ? opts.minHideTop : 48;
      if (dy > 0) {
        downAcc += dy;
        upAcc = 0;
        if (downAcc > 24 && curTop >= minHideTop && !hidden) { apply(true); setTimeout(syncBottomStack, 30); }
      } else if (dy < 0) {
        upAcc += -dy;
        downAcc = 0;
        if (upAcc > 12 && hidden) { apply(false); setTimeout(syncBottomStack, 30); }
      }
    };

    const ptrs = new Set();
    let tapPt = null;
    const onTouchStart = (e) => { if (e.touches) { activePtrCount = e.touches.length; if (activePtrCount > 1) pinching = true; } };
    const onTouchEnd = (e) => { if (e.touches) { activePtrCount = e.touches.length; if (activePtrCount === 0) setTimeout(() => { pinching = false; }, 120); } };
    const onPtrDown = (e) => {
      ptrs.add(e.pointerId);
      if (ptrs.size > 1) { pinching = true; tapPt = null; return; }
      if (e.target && e.target.closest && e.target.closest('button,a,input,textarea,select,[data-a],[data-xfcol],.pp-scrl-pill,.pp-scrl-handle')) { tapPt = null; return; }
      tapPt = { x: e.clientX, y: e.clientY, t: Date.now() };
    };
    const onPtrUp = (e) => {
      ptrs.delete(e.pointerId);
      if (ptrs.size === 0 && pinching) { setTimeout(() => { pinching = false; }, 120); tapPt = null; return; }
      if (!tapPt || opts.disableTapToggle || isScrlDragging()) { tapPt = null; return; }
      const d0 = tapPt; tapPt = null;
      if (Math.hypot(e.clientX - d0.x, e.clientY - d0.y) > 8 || Date.now() - d0.t > 320) return;
      if (hasModalOrLock()) { apply(false); return; }
      downAcc = upAcc = 0;
      apply(!hidden);
    };
    const onPtrCancel = (e) => { ptrs.delete(e.pointerId); tapPt = null; if (ptrs.size === 0) pinching = false; };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    scrollEl.addEventListener('touchstart', onTouchStart, { passive: true });
    scrollEl.addEventListener('touchend', onTouchEnd, { passive: true });
    scrollEl.addEventListener('pointerdown', onPtrDown, { passive: true });
    scrollEl.addEventListener('pointerup', onPtrUp, { passive: true });
    scrollEl.addEventListener('pointercancel', onPtrCancel, { passive: true });

    return {
      isHidden: () => hidden,
      setHidden: (v) => { downAcc = upAcc = 0; apply(v); },
      reset: () => { downAcc = upAcc = 0; lastTop = scrollEl.scrollTop || 0; apply(false); },
      resyncScroll: () => { mutedUntil = performance.now() + 90; lastTop = scrollEl.scrollTop || 0; downAcc = upAcc = 0; },
      onScrollStep: (dy, curTop, maxScroll) => {
        if (isScrlDragging()) { downAcc = upAcc = 0; return; }
        if (hasModalOrLock()) { apply(false); downAcc = upAcc = 0; return; }
        if (curTop <= 16) { downAcc = upAcc = 0; apply(false); return; }
        const minHideTop = opts.minHideTop != null ? opts.minHideTop : 48;
        if (dy > 0) { downAcc += dy; upAcc = 0; if (downAcc > 24 && curTop >= minHideTop && !hidden) apply(true); }
        else if (dy < 0) { upAcc += -dy; downAcc = 0; if (upAcc > 12 && hidden) apply(false); }
      },
      destroy: () => {
        scrollEl.removeEventListener('scroll', onScroll);
        scrollEl.removeEventListener('touchstart', onTouchStart);
        scrollEl.removeEventListener('touchend', onTouchEnd);
        scrollEl.removeEventListener('pointerdown', onPtrDown);
        scrollEl.removeEventListener('pointerup', onPtrUp);
        scrollEl.removeEventListener('pointercancel', onPtrCancel);
        hostEl.classList.remove('bars-hid');
      }
    };
  }

  /* ---- S1 & S2: Shared PageBadge + Right-Edge ScrollHandle across all viewers ---- */
  function ensureScrollPillStyles() {
    if (document.getElementById('pp-scrl-pill-css')) return;
    const st = document.createElement('style');
    st.id = 'pp-scrl-pill-css';
    st.textContent = `
      .pp-pg-badge{position:absolute;left:8px;bottom:8px;min-width:24px;height:24px;padding:0 6px;border-radius:6px;background:rgba(0,0,0,.70);color:#ffffff;border:1px solid rgba(255,255,255,.16);font-size:12px;font-weight:700;line-height:22px;text-align:center;font-variant-numeric:tabular-nums;pointer-events:none;user-select:none;-webkit-user-select:none;z-index:6;box-sizing:border-box;box-shadow:0 1px 3px rgba(0,0,0,.32);transform:scale(var(--pp-badge-inv,1));transform-origin:0 100%;opacity:0;transition:opacity 200ms ease-in;will-change:opacity}
      .scrl-active .pp-pg-badge{opacity:1;transition:opacity 120ms ease-out}
      @media (prefers-reduced-motion:reduce){.pp-pg-badge,.scrl-active .pp-pg-badge{transition:opacity 80ms linear}}
      html.reduce-motion .pp-pg-badge,html.reduce-motion .scrl-active .pp-pg-badge{transition:opacity 80ms linear}
      html.hide-pg-badges .pp-pg-badge{display:none !important}
      html.hide-scrl-handle .pp-scrl-pill,.pp-scrl-pill.scrl-none{display:none !important}
      .pp-scrl-pill{position:fixed;right:0;top:0;min-width:48px;min-height:48px;display:flex;align-items:center;justify-content:flex-end;padding-right:max(6px,env(safe-area-inset-right,0px));padding-left:14px;z-index:22;touch-action:none;user-select:none;-webkit-user-select:none;cursor:ns-resize;will-change:transform;pointer-events:none;background:transparent;border:0;outline:none;margin:0;box-sizing:border-box}
      .pp-scrl-pill.act,.pp-scrl-pill.drag{pointer-events:auto}
      .pp-scrl-handle{width:26px;height:34px;border-radius:8px;background:rgba(236,240,247,.94);color:#1e293b;border:1px solid rgba(15,23,42,.18);box-shadow:0 2px 10px rgba(0,0,0,.34);display:grid;place-items:center;transform:translate3d(42px,0,0);opacity:0;transition:transform 200ms cubic-bezier(.4,0,1,1),opacity 200ms cubic-bezier(.4,0,1,1),border-color 120ms ease,background 120ms ease;will-change:transform,opacity;pointer-events:none;flex:none}
      .pp-scrl-pill.act .pp-scrl-handle{transform:translate3d(0,0,0);opacity:1;transition:transform 180ms cubic-bezier(.22,1,.36,1),opacity 180ms cubic-bezier(.22,1,.36,1),border-color 120ms ease,background 120ms ease}
      .pp-scrl-pill.drag .pp-scrl-handle{transform:translate3d(0,0,0);opacity:1;border-color:#2f6bff;color:#2f6bff;background:#ffffff;box-shadow:0 4px 16px rgba(47,107,255,.42);transition:none}
      .pp-scrl-bubble{position:absolute;right:calc(100% + 2px);top:50%;transform:translate3d(8px,-50%,0) scale(.86);opacity:0;min-width:72px;height:34px;padding:0 13px;border-radius:17px;background:rgba(14,18,28,.95);border:1.5px solid rgba(47,107,255,.82);color:#f8fafc;font-size:13px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:6px;box-shadow:0 6px 22px rgba(0,0,0,.5);pointer-events:none;transition:transform 120ms cubic-bezier(.22,1,.36,1),opacity 120ms ease;will-change:transform,opacity}
      .pp-scrl-pill.bub .pp-scrl-bubble{transform:translate3d(0,-50%,0) scale(1);opacity:1}
      @media (prefers-reduced-motion:reduce){
        .pp-scrl-handle{transform:none !important;transition:opacity 150ms ease !important}
        .pp-scrl-bubble{transform:translate3d(0,-50%,0) !important;transition:opacity 120ms ease !important}
      }
      html.reduce-motion .pp-scrl-handle{transform:none !important;transition:opacity 150ms ease !important}
      html.reduce-motion .pp-scrl-bubble{transform:translate3d(0,-50%,0) !important;transition:opacity 120ms ease !important}
    `;
    document.head.appendChild(st);
  }

  function createPageBadge(num) {
    ensureScrollPillStyles();
    const b = document.createElement('span');
    b.className = 'pp-pg-badge';
    b.textContent = String(num);
    b.setAttribute('aria-hidden', 'true');
    return b;
  }

  function createScrollPill(hostEl, opts = {}) {
    if (!hostEl) return null;
    ensureScrollPillStyles();
    const {
      scrollEl = null,
      model = null,
      viewerName = 'VIEW',
      getOffset = null,
      setOffset = null,
      getZoom = null,
      formatLabel = null,
      getTitleText = null,
      checkTitle = true,
      showBubble = false,
      onFrameIndex = null,
      getRatio,
      getScrollable,
      onScrub,
      onRelease,
      onTap,
      onStep,
      getBounds,
      initialLabel = '1 / 1',
      min = 1,
      max = 1
    } = opts;

    const pill = document.createElement('div');
    pill.className = 'pp-scrl-pill';
    pill.setAttribute('role', 'slider');
    pill.setAttribute('tabindex', '0');
    pill.setAttribute('aria-label', 'Page scroller');
    pill.setAttribute('aria-orientation', 'vertical');
    pill.setAttribute('aria-valuemin', String(min));
    pill.setAttribute('aria-valuemax', String(Math.max(min, max)));
    pill.setAttribute('aria-valuenow', String(min));
    pill.setAttribute('aria-valuetext', initialLabel);
    const bubbleHtml = showBubble ? `<div class="pp-scrl-bubble" aria-hidden="true"><span class="pp-scrl-lbl">${escH(initialLabel)}</span></div>` : '';
    pill.innerHTML = `${bubbleHtml}<div class="pp-scrl-handle" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 4.5h10M3 8h10M3 11.5h7"/></svg></div>`;
    hostEl.appendChild(pill);

    const lblEl = showBubble ? pill.querySelector('.pp-scrl-lbl') : null;

    let idleTimer = 0;
    let bubbleTimer = 0;
    let barSyncTimer = 0;
    let dragging = false;
    let curRatio = 0;
    let curY = 76;
    let rafId = 0;
    let lastObsOff = -1;
    let lastObsMaxS = -1;
    let lastMovementTs = 0;
    let verifyTarget = null;
    let verifyAttempts = 0;
    let lastTickStep = null;
    let curLabel = initialLabel;
    let curMax = Math.max(min, max);
    let curModelIdx = min;

    let trackTop = 76;
    let trackH = 300;
    const PILL_H = 48;

    const readRealOffset = () => {
      if (typeof getOffset === 'function') {
        const v = +getOffset();
        return isFinite(v) ? Math.max(0, v) : 0;
      }
      if (scrollEl) return Math.max(0, scrollEl.scrollTop || 0);
      return 0;
    };

    const writeRealOffset = (off) => {
      const clamped = model ? model.clampOffset(off) : Math.max(0, off);
      if (typeof setOffset === 'function') setOffset(clamped);
      else if (scrollEl) scrollEl.scrollTop = clamped;
      return clamped;
    };

    const checkScrollable = () => {
      if (model) return model.maxScroll() > 4;
      if (typeof getScrollable === 'function') {
        try { return !!getScrollable(); } catch {}
      }
      if (scrollEl) return (scrollEl.scrollHeight || 0) > (scrollEl.clientHeight || 0) + 4;
      return curMax > 1;
    };

    const applyVisualPos = () => {
      const r = Math.max(0, Math.min(1, curRatio));
      curY = Math.round(trackTop + r * trackH);
      pill.style.transform = `translate3d(0,${curY}px,0)`;
      pill.dataset.trackTop = String(trackTop);
      pill.dataset.trackH = String(trackH);
      pill.dataset.ratio = r.toFixed(5);
    };

    const setLabelAndA11y = (lbl, nowVal, maxVal) => {
      if (lbl != null && lbl !== curLabel) {
        curLabel = String(lbl);
        if (lblEl) lblEl.textContent = curLabel;
        pill.setAttribute('aria-valuetext', curLabel);
      }
      if (nowVal != null) {
        curModelIdx = nowVal;
        pill.setAttribute('aria-valuenow', String(nowVal));
      }
      if (maxVal != null) {
        curMax = Math.max(1, maxVal);
        pill.setAttribute('aria-valuemax', String(curMax));
      }
    };

    const applyModelFrame = (forceNotify = false) => {
      if (!model) {
        if (!dragging && typeof getRatio === 'function') {
          try {
            const r = getRatio();
            if (r != null && isFinite(r)) curRatio = Math.max(0, Math.min(1, r));
          } catch {}
          applyVisualPos();
        }
        return;
      }

      // Verify any programmatic/release target offset within 1px (correct on next frame if scroller lagged or clamped)
      let realOff = readRealOffset();
      const maxS = model.maxScroll();
      if (verifyTarget != null && !dragging) {
        const want = Math.max(0, Math.min(maxS, verifyTarget));
        if (Math.abs(realOff - want) > 1.0 && verifyAttempts < 3) {
          verifyAttempts++;
          writeRealOffset(want);
          realOff = readRealOffset();
        } else {
          verifyTarget = null;
          verifyAttempts = 0;
        }
      }

      const offChanged = Math.abs(realOff - lastObsOff) > 0.25 || Math.abs(maxS - lastObsMaxS) > 0.5;
      if (offChanged) {
        lastObsOff = realOff;
        lastObsMaxS = maxS;
        lastMovementTs = performance.now();
      }

      if (!dragging) {
        curRatio = model.progress(realOff);
        applyVisualPos();
      }

      const idx = model.indexAt(realOff);
      const n = Math.max(1, model.count());
      const lbl = typeof formatLabel === 'function' ? formatLabel(idx, n, model) : `${idx + 1} / ${n}`;
      setLabelAndA11y(lbl, idx + 1, n);
      pill.classList.toggle('scrl-none', !checkScrollable());

      if ((offChanged || forceNotify) && typeof onFrameIndex === 'function') {
        onFrameIndex(idx, realOff, curRatio);
      }
    };

    const ensureLoop = () => {
      if (rafId || !pill.isConnected) return;
      rafId = requestAnimationFrame(tickFrame);
    };

    const tickFrame = (now) => {
      rafId = 0;
      if (!pill.isConnected) return;
      applyModelFrame(false);
      const dbgOn = !!(window.ScrollDebug && window.ScrollDebug.isEnabled && window.ScrollDebug.isEnabled());
      const movingRecently = (now - lastMovementTs) < 420;
      if (dragging || verifyTarget != null || movingRecently || dbgOn) {
        ensureLoop();
      }
    };

    const wake = () => {
      if (!pill.isConnected) return;
      if (!checkScrollable()) {
        pill.classList.add('scrl-none');
        pill.classList.remove('act');
        hostEl.classList.remove('scrl-active');
        return;
      }
      pill.classList.remove('scrl-none');
      if (!pill.classList.contains('act')) pill.classList.add('act');
      if (!hostEl.classList.contains('scrl-active')) hostEl.classList.add('scrl-active');
      lastMovementTs = performance.now();
      ensureLoop();
      clearTimeout(idleTimer);
      if (!dragging) {
        idleTimer = setTimeout(() => {
          if (!dragging && pill.isConnected) {
            pill.classList.remove('act');
            hostEl.classList.remove('scrl-active');
          }
        }, 1200);
      }
    };

    const syncMetrics = () => {
      if (!pill.isConnected) return;
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      const csRoot = getComputedStyle(document.documentElement);
      const sat = parseFloat(csRoot.getPropertyValue('--sat')) || 0;
      const sab = Math.min(48, parseFloat(csRoot.getPropertyValue('--sab')) || 0);
      const ime = Math.max(0, window.__imeHeight || 0);
      let minTop = sat + 6;
      let maxBot = vh - Math.max(sab, ime) - 6;
      if (typeof getBounds === 'function') {
        try {
          const b = getBounds();
          if (b && isFinite(b.top)) minTop = Math.max(sat + 6, b.top);
          if (b && isFinite(b.bottom)) maxBot = Math.min(vh - Math.max(sab, ime) - 6, b.bottom);
        } catch {}
      } else {
        const barHost = opts.barEl || hostEl;
        const hr = hostEl.getBoundingClientRect ? hostEl.getBoundingClientRect() : { top: 0, bottom: vh };
        const barsHid = hostEl.classList.contains('bars-hid') || barHost.classList.contains('bars-hid');
        const topBar = hostEl.querySelector('.vtop, .dpv-top, .oe-top') || barHost.querySelector('.vtop, .dpv-top, .oe-top');
        const botBar = hostEl.querySelector('#vtools, .dpv-pill, .vpill, #oe-pill-wrap') || barHost.querySelector('#vtools, .dpv-pill, .vpill, #oe-pill-wrap');
        const wsBar = hostEl.querySelector('#vtabs, #vtabs-ws, .dpv-shtbar, .xlv-shtbar') || barHost.querySelector('#vtabs, #vtabs-ws, .dpv-shtbar, .xlv-shtbar');
        let topFloor = hr.top + sat + 6;
        if (!barsHid) {
          if (topBar && topBar.offsetHeight) {
            topFloor = Math.max(topFloor, topBar.getBoundingClientRect().bottom + 6, hr.top + sat + topBar.offsetHeight + 6);
          }
          if (wsBar && getComputedStyle(wsBar).display !== 'none' && wsBar.offsetHeight) {
            topFloor = Math.max(topFloor, wsBar.getBoundingClientRect().bottom + 6);
          }
        }
        let botCeil = Math.min(hr.bottom, vh) - Math.max(sab, ime) - 6;
        if (!barsHid && botBar && getComputedStyle(botBar).display !== 'none' && botBar.offsetHeight) {
          const br = botBar.getBoundingClientRect();
          if (br.top > vh * 0.45) botCeil = Math.min(botCeil, br.top - 6);
        }
        minTop = Math.max(sat + 6, topFloor);
        maxBot = Math.max(minTop + 56, botCeil);
      }
      trackTop = Math.round(minTop);
      trackH = Math.max(48, Math.round(maxBot - minTop - PILL_H));
      pill.classList.toggle('scrl-none', !checkScrollable());
      applyModelFrame(true);
      if (!model) applyVisualPos();
    };

    const onScrollEvt = () => {
      wake();
      if (!dragging) {
        applyModelFrame(true);
      }
    };
    const onTouchActivity = () => { lastMovementTs = performance.now(); ensureLoop(); };
    if (scrollEl) {
      scrollEl.addEventListener('scroll', onScrollEvt, { passive: true });
      scrollEl.addEventListener('touchstart', onTouchActivity, { passive: true });
      scrollEl.addEventListener('touchmove', onTouchActivity, { passive: true });
      scrollEl.addEventListener('touchend', onTouchActivity, { passive: true });
    }
    window.addEventListener('resize', syncMetrics, { passive: true });

    const barWatchEl = opts.barEl || hostEl;
    let prevBarsHid = hostEl.classList.contains('bars-hid') || barWatchEl.classList.contains('bars-hid');
    const barObserver = (typeof MutationObserver !== 'undefined') ? new MutationObserver(() => {
      const nowHid = hostEl.classList.contains('bars-hid') || barWatchEl.classList.contains('bars-hid');
      if (nowHid === prevBarsHid) return;
      prevBarsHid = nowHid;
      syncMetrics();
      clearTimeout(barSyncTimer);
      barSyncTimer = setTimeout(syncMetrics, 220);
    }) : null;
    if (barObserver) {
      barObserver.observe(hostEl, { attributes: true, attributeFilter: ['class'] });
      if (barWatchEl !== hostEl) barObserver.observe(barWatchEl, { attributes: true, attributeFilter: ['class'] });
    }

    let activeDragKind = null; // 'pointer' | 'touch' | null
    const startHandleDrag = (kind, startX, startY, evForCapture) => {
      if (document.documentElement.classList.contains('hide-scrl-handle')) return;
      activeDragKind = kind;
      if (kind === 'pointer' && evForCapture && evForCapture.pointerId != null) {
        try { pill.setPointerCapture(evForCapture.pointerId); } catch {}
      }
      syncMetrics();
      clearTimeout(idleTimer);
      clearTimeout(bubbleTimer);
      dragging = true;
      verifyTarget = null;
      hostEl.dataset.scrlDragging = '1';
      hostEl.classList.add('scrl-active');
      if (showBubble) pill.classList.add('act', 'drag', 'bub');
      else pill.classList.add('act', 'drag');
      lastTickStep = curModelIdx;
      const thumbCenterY = trackTop + curRatio * trackH + PILL_H * 0.5;
      const grabOffset = startY - thumbCenterY;
      let moved = false;

      const applyClientY = (cy) => {
        const effCenter = cy - grabOffset;
        const r = Math.max(0, Math.min(1, (effCenter - trackTop - PILL_H * 0.5) / trackH));
        curRatio = r;
        applyVisualPos();

        if (model) {
          const targetOff = model.offsetForProgress(r);
          writeRealOffset(targetOff);
          const idx = model.indexAt(targetOff);
          const n = Math.max(1, model.count());
          const lbl = typeof formatLabel === 'function' ? formatLabel(idx, n, model) : `${idx + 1} / ${n}`;
          setLabelAndA11y(lbl, idx + 1, n);
          if (typeof onFrameIndex === 'function') onFrameIndex(idx, targetOff, r);
          if ((idx + 1) !== lastTickStep) {
            if (lastTickStep !== null && typeof window.vib === 'function') window.vib('tick');
            lastTickStep = idx + 1;
          }
        } else if (onScrub) {
          const res = onScrub(r);
          if (res && typeof res === 'object') {
            setLabelAndA11y(res.label, res.now, res.max);
            const stp = res.now != null ? res.now : res.label;
            if (stp !== undefined && stp !== lastTickStep) {
              if (lastTickStep !== null && typeof window.vib === 'function') window.vib('tick');
              lastTickStep = stp;
            }
          } else if (res != null) {
            const mNum = /\d+/.exec(String(res));
            const stp = mNum ? mNum[0] : String(res);
            setLabelAndA11y(res, mNum ? +mNum[0] : null, null);
            if (stp !== lastTickStep) {
              if (lastTickStep !== null && typeof window.vib === 'function') window.vib('tick');
              lastTickStep = stp;
            }
          }
        }
      };

      const onPtrMv = (ev) => {
        if (activeDragKind !== 'pointer') return;
        if (ev.cancelable) ev.preventDefault();
        if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
        moved = true;
        applyClientY(ev.clientY);
      };
      const onTouchMv = (ev) => {
        if (activeDragKind !== 'touch') return;
        const t = ev.touches && ev.touches[0];
        if (!t) return;
        if (ev.cancelable) ev.preventDefault();
        if (!moved && Math.hypot(t.clientX - startX, t.clientY - startY) < 4) return;
        moved = true;
        applyClientY(t.clientY);
      };
      const finish = (evType) => {
        window.removeEventListener('pointermove', onPtrMv, true);
        window.removeEventListener('pointerup', onPtrUp, true);
        window.removeEventListener('pointercancel', onPtrUp, true);
        window.removeEventListener('touchmove', onTouchMv, true);
        window.removeEventListener('touchend', onTouchEnd, true);
        window.removeEventListener('touchcancel', onTouchEnd, true);
        if (kind === 'pointer' && evForCapture && evForCapture.pointerId != null) {
          try { pill.releasePointerCapture && pill.releasePointerCapture(evForCapture.pointerId); } catch {}
        }
        activeDragKind = null;
        dragging = false;
        delete hostEl.dataset.scrlDragging;
        pill.classList.remove('drag');
        clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(() => {
          if (!dragging && pill.isConnected) pill.classList.remove('bub');
        }, 300);
        if (!moved && (evType === 'pointerup' || evType === 'touchend')) {
          pill.classList.remove('bub');
          if (typeof onTap === 'function') onTap();
        } else if (moved) {
          if (model) {
            const offNow = model.offsetForProgress(curRatio);
            const idx = model.indexAt(offNow);
            const aligned = curRatio >= 0.995 ? model.maxScroll() : model.offsetForIndex(idx, 'auto');
            writeRealOffset(aligned);
            verifyTarget = aligned;
            verifyAttempts = 0;
            curRatio = model.progress(aligned);
            applyVisualPos();
            if (typeof onFrameIndex === 'function') onFrameIndex(model.indexAt(aligned), aligned, curRatio);
            ensureLoop();
          }
          if (onRelease) onRelease(curRatio);
        }
        wake();
      };
      const onPtrUp = (ev) => finish(ev.type);
      const onTouchEnd = (ev) => {
        if (ev.touches && ev.touches.length > 0) return;
        finish(ev.type);
      };
      if (kind === 'pointer') {
        window.addEventListener('pointermove', onPtrMv, true);
        window.addEventListener('pointerup', onPtrUp, true);
        window.addEventListener('pointercancel', onPtrUp, true);
      } else {
        window.addEventListener('touchmove', onTouchMv, { capture: true, passive: false });
        window.addEventListener('touchend', onTouchEnd, true);
        window.addEventListener('touchcancel', onTouchEnd, true);
      }
    };

    pill.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      if (activeDragKind) return;
      e.preventDefault();
      e.stopPropagation();
      startHandleDrag('pointer', e.clientX, e.clientY, e);
    });
    pill.addEventListener('touchstart', (e) => {
      if (activeDragKind) return;
      const t = e.touches && e.touches[0];
      if (!t) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      startHandleDrag('touch', t.clientX, t.clientY, null);
    }, { passive: false });

    pill.addEventListener('keydown', (e) => {
      let delta = 0;
      if (e.key === 'ArrowUp' || e.key === 'PageUp') delta = -1;
      else if (e.key === 'ArrowDown' || e.key === 'PageDown') delta = 1;
      if (!delta) return;
      e.preventDefault();
      wake();
      if (showBubble) {
        pill.classList.add('bub');
        clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(() => { if (!dragging && pill.isConnected) pill.classList.remove('bub'); }, 900);
      }
      if (typeof onStep === 'function') {
        onStep(delta);
      } else if (model) {
        const curOff = readRealOffset();
        const curIdx = model.indexAt(curOff);
        const nxtIdx = Math.max(model.startIndex(), Math.min(model.count() - 1, curIdx + delta));
        const tgt = model.offsetForIndex(nxtIdx, 'auto');
        writeRealOffset(tgt);
        verifyTarget = tgt;
        verifyAttempts = 0;
        applyModelFrame(true);
      } else if (typeof onScrub === 'function') {
        const nextR = Math.max(0, Math.min(1, curRatio + delta * 0.08));
        curRatio = nextR;
        applyVisualPos();
        const res = onScrub(nextR);
        if (res && typeof res === 'object') setLabelAndA11y(res.label, res.now, res.max);
        else if (res != null) setLabelAndA11y(res, null, null);
      }
    });

    let unregDebug = null;
    if (model && window.ScrollDebug && typeof window.ScrollDebug.register === 'function') {
      unregDebug = window.ScrollDebug.register({
        read: () => {
          if (!dragging) applyModelFrame(false);
          const off = readRealOffset();
          const maxS = model.maxScroll();
          const idx = model.indexAt(off);
          const ttlTxt = typeof getTitleText === 'function' ? String(getTitleText() || '') : '';
          const bubVis = !!(showBubble && pill.classList.contains('bub'));
          const curZ = typeof getZoom === 'function' ? (+getZoom() || 1) : model.zoom();
          return {
            viewer: viewerName,
            scrollOffset: off,
            contentHeight: model.contentHeight(),
            viewportHeight: model.viewportHeight(),
            maxScroll: maxS,
            zoom: curZ,
            trackTop,
            trackH,
            handleY: curY,
            modelIdx: idx + 1,
            total: model.count(),
            titleText: ttlTxt,
            bubbleText: showBubble ? curLabel : '',
            bubbleVisible: bubVis,
            checkTitle,
            unreachableMaxScroll: verifyTarget != null && verifyAttempts >= 3 && Math.abs(off - verifyTarget) > 2
          };
        }
      });
    }

    syncMetrics();

    return {
      el: pill,
      model,
      verifyOffset: (targetOff) => {
        if (!model) return;
        verifyTarget = model.clampOffset(targetOff);
        verifyAttempts = 0;
        writeRealOffset(verifyTarget);
        applyModelFrame(true);
        ensureLoop();
      },
      syncFromModel: (forceNotify = true) => {
        applyModelFrame(forceNotify);
      },
      sync: (ratio, labelOrMeta, nowVal, maxVal) => {
        if (!pill.isConnected) return;
        const prevR = curRatio;
        if (model) {
          applyModelFrame(false);
        } else {
          if (!dragging && ratio != null && isFinite(ratio)) {
            curRatio = Math.max(0, Math.min(1, ratio));
            applyVisualPos();
          }
          if (labelOrMeta != null) {
            if (typeof labelOrMeta === 'object') setLabelAndA11y(labelOrMeta.label, labelOrMeta.now, labelOrMeta.max);
            else setLabelAndA11y(labelOrMeta, nowVal, maxVal);
          }
        }
        if (ratio != null && Math.abs(curRatio - prevR) > 0.0005) wake();
        else pill.classList.toggle('scrl-none', !checkScrollable());
      },
      syncMetrics,
      wake,
      destroy: () => {
        if (rafId) cancelAnimationFrame(rafId);
        clearTimeout(idleTimer);
        clearTimeout(bubbleTimer);
        clearTimeout(barSyncTimer);
        if (unregDebug) unregDebug();
        if (barObserver) barObserver.disconnect();
        delete hostEl.dataset.scrlDragging;
        hostEl.classList.remove('scrl-active');
        if (scrollEl) {
          scrollEl.removeEventListener('scroll', onScrollEvt);
          scrollEl.removeEventListener('touchstart', onTouchActivity);
          scrollEl.removeEventListener('touchmove', onTouchActivity);
          scrollEl.removeEventListener('touchend', onTouchActivity);
        }
        window.removeEventListener('resize', syncMetrics);
        pill.remove();
      }
    };
  }

  window.PP_UI = {
    ToolTile,
    ToolGrid,
    CoreTile,
    Row,
    Button,
    Toggle,
    IMG_GROUPS,
    shotsList,
    shotsViewUnified,
    createBarHideController,
    createPageBadge,
    ensureScrollPillStyles,
    createScrollHandle: createScrollPill,
    createScrollPill
  };

  /* ---- B2/B4 Central Layer, Back-Stack & Bottom-Stack Manager ---- */
  function isKeyboardOpenNow() {
    if ((window.__imeHeight || 0) > 40) return true;
    try {
      if (window.visualViewport && window.innerHeight && window.visualViewport.height < window.innerHeight * 0.78) return true;
    } catch {}
    if (document.querySelector('.oe-dlg-bd, .oe-bd, #sheet.on, #tb-switcher, #wp-crop-ovl, .xlv-modal-bd')) return false;
    const ae = document.activeElement;
    if (!ae) return false;
    const tag = ae.tagName;
    if ((tag === 'INPUT' || tag === 'TEXTAREA') && !ae.readOnly && !ae.disabled && !['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit'].includes((ae.type || '').toLowerCase())) {
      return true;
    }
    if (ae.isContentEditable) return true;
    return false;
  }

  function dismissKeyboardNow() {
    const ae = document.activeElement;
    if (ae && typeof ae.blur === 'function' && ae !== document.body && ae !== document.documentElement) {
      try { ae.blur(); } catch {}
    }
    if (window.Android && typeof Android.hideKeyboard === 'function') {
      try { Android.hideKeyboard(); } catch {}
    }
  }

  function closeScreenLayers() {
    const rm = (sel) => document.querySelectorAll(sel).forEach((el) => el.remove());
    if (typeof window.sheet === 'function' && document.querySelector('#sheet.on')) {
      try { window.sheet(); } catch {}
    }
    rm('.xlv-modal-bd, .oe-dlg-bd, .oe-bd, #dpv-menu, #dpv-prev-ovl, #dpv-notes, #pvprev, #vt-zoom-ovl, #tb-switcher, #svopts, #svprog, #dpv-play, .op-sorter-ov, #ox-ctx, .ox-ctx');
    const wpPop = document.getElementById('wp-pop');
    if (wpPop && wpPop.style.display !== 'none') {
      wpPop.style.display = 'none';
      wpPop.innerHTML = '';
      if (window.WORD_EDITOR) try { document.dispatchEvent(new CustomEvent('pp:close-wp-pop')); } catch {}
    }
    if (window.PV) {
      if (PV.menu) { PV.menu = false; try { typeof window.vMenu === 'function' && window.vMenu(); } catch {} }
      if (PV.search) { try { typeof window.pvSearchClose === 'function' && window.pvSearchClose(); } catch {} }
    }
    const oeFb = document.getElementById('oe-findbar');
    if (oeFb) {
      const fbX = oeFb.querySelector('#oe-fb-x');
      if (fbX) fbX.click(); else oeFb.remove();
    }
  }

  function clickIf(sel) {
    const el = document.querySelector(sel);
    if (el) { el.click(); return true; }
    return false;
  }

  function isAtRootScreen() {
    if (isKeyboardOpenNow()) return false;
    if (document.querySelector('#sheet.on, .xlv-modal-bd, .oe-dlg-bd, .oe-bd, #oe-findbar, #tb-switcher, #dpv-menu, #dpv-prev-ovl, #dpv-notes, #dpv-play, #pvprev, #vt-zoom-ovl, #svopts, #svprog, .op-sorter-ov, #oe-root, #docpv, #svgv, #scan, #rv, #rz, #ic, #qr, #sh, #shotv, #cvt, #pv')) return false;
    if (window.WORD_EDITOR && WORD_EDITOR.isActive && WORD_EDITOR.isActive()) return false;
    if (window.PV || window.SH || window.RV || window.E) return false;
    if (window.S && (S.tool || (S.tab && S.tab !== 'home'))) return false;
    if (window.HIST_MGR && HIST_MGR.isSelectionMode && HIST_MGR.isSelectionMode()) return false;
    return true;
  }

  function handleBackPress() {
    const q = (s) => document.querySelector(s);

    // 1. Keyboard / soft input closes first (without closing editor/viewer underneath)
    if (isKeyboardOpenNow()) {
      const ae = document.activeElement;
      const inInlinePdfInput = ae && ae.id === 'ie';
      dismissKeyboardNow();
      if (inInlinePdfInput && typeof window.inlDone === 'function' && window.E && window.E.inl) {
        window.inlDone();
      }
      return true;
    }

    // 2. Popups / dropdowns / floating menus / active document text selection
    if (window.DOC_SELECT && DOC_SELECT.isActive && DOC_SELECT.isActive()) {
      DOC_SELECT.dismissSelection();
      return true;
    }
    if (q('#dpv-menu')) { q('#dpv-menu').remove(); return true; }
    if (q('#dpv-notes')) { q('#dpv-notes').remove(); return true; }
    if (q('#ox-ctx, .ox-ctx')) { q('#ox-ctx, .ox-ctx').remove(); return true; }
    if (window.PV && PV.menu) { PV.menu = false; typeof window.vMenu === 'function' && window.vMenu(); return true; }
    const wpPop = q('#wp-pop');
    if (wpPop && wpPop.style.display !== 'none') {
      if (window.WORD_EDITOR && typeof WORD_EDITOR.popPopover === 'function') {
        WORD_EDITOR.popPopover();
      } else {
        wpPop.style.display = 'none';
        wpPop.innerHTML = '';
        document.dispatchEvent(new CustomEvent('pp:close-wp-pop'));
      }
      return true;
    }

    // 3. Modal dialogs (confirmation dialogs, crop/pages modals, Excel Filter/Sort/Freeze modals, #sheet dialogs)
    if (q('#wp-crop-ovl')) {
      if (!clickIf('#wp-crop-ovl #wpc-x')) q('#wp-crop-ovl')?.remove();
      return true;
    }
    if (q('.xlv-modal-bd')) {
      if (!clickIf('.xlv-modal-bd #xlv-fcancel, .xlv-modal-bd [data-xlc="cancel"]')) q('.xlv-modal-bd')?.remove();
      return true;
    }
    if (q('.oe-dlg-bd')) {
      if (!clickIf('.oe-dlg-bd [data-bi="0"]')) q('.oe-dlg-bd')?.remove();
      return true;
    }
    const sh = q('#sheet');
    if (sh && sh.classList.contains('on')) {
      if (window.TS && window.TS.o && window.TS.o._draft && typeof window.tsDiscard === 'function') window.tsDiscard();
      if (typeof window.sheet === 'function') window.sheet();
      return true;
    }

    // 4. Bottom sheets, stacked sub-tools, find bars, tab switcher, previews
    if (q('.oe-bd')) {
      if (!clickIf('.oe-bd [data-sh="back"], .oe-bd [data-sh="x"], .oe-bd [data-oe="shclose"]')) q('.oe-bd')?.remove();
      return true;
    }
    if (q('#oe-findbar')) {
      if (!clickIf('#oe-findbar #oe-fb-x')) q('#oe-findbar')?.remove();
      return true;
    }
    if (q('#tb-switcher') && typeof window.tbCloseSwitcher === 'function') {
      window.tbCloseSwitcher(true);
      if (window.TB && !TB.list.length && !q('#pv, #docpv, #svgv, #wp-root, #oe-root') && window.S && !S.tool && typeof window.render === 'function') window.render();
      return true;
    }
    if (q('#svprog')) { if (window.SVO_ABORT) try { SVO_ABORT.abort(); } catch {} q('#svprog').remove(); return true; }
    if (q('#svopts')) { q('#svopts').remove(); return true; }
    if (q('.op-sorter-ov')) { if (!clickIf('#op-srt-done')) q('.op-sorter-ov')?.remove(); return true; }
    if (q('#dpv-prev-ovl')) {
      if (window.SVG_ENGINE && SVG_ENGINE.closeDocPreviewOverlay) SVG_ENGINE.closeDocPreviewOverlay();
      else q('#dpv-prev-ovl')?.remove();
      return true;
    }
    if (q('#vt-zoom-ovl')) { q('#vt-zoom-ovl').remove(); return true; }
    if (q('#pvprev')) { q('#pvprev').remove(); return true; }
    if (q('#dpv-play')) {
      if (window.Android && Android.dismissProjection) try { Android.dismissProjection(); } catch {}
      q('#dpv-play').remove();
      return true;
    }
    if (q('#docpv .dpv-srch-row, #docpv [data-a="dpvsrx"]')) {
      if (clickIf('#docpv [data-a="dpvsrx"]')) return true;
    }
    if (window.PV && PV.search && typeof window.pvSearchClose === 'function') { window.pvSearchClose(); return true; }
    if (q('#crp')) { q('#crp').remove(); window.CR = null; return true; }
    if (window.RV) {
      if ((RV.tool === 'crop' || q('#crw')) && typeof window.cropExit === 'function') { window.cropExit('move'); return true; }
      if ((RV.tool === 'filter' || RV.tool === 'adjust') && typeof window.setRT === 'function') { window.setRT('move'); return true; }
    }
    if (window.SH && SH.tool === 'crop' && SH.crop) {
      SH.crop = null; if (SH.A) { SH.A.tmp = null; SH.A.draw(); }
      return true;
    }

    // 5. Selection mode (History multi-select, Scans multi-select)
    if (window.S && S.tab === 'history' && window.HIST_MGR && HIST_MGR.isSelectionMode && HIST_MGR.isSelectionMode()) {
      HIST_MGR.exitSelectionMode();
      return true;
    }
    if (window.SH2 && SH2.sel) {
      SH2.sel = null;
      if (typeof window.shDraw === 'function') window.shDraw();
      return true;
    }

    // 6. Leave Edit Mode (always goes back to parent viewer with Save / Discard / Cancel when dirty)
    if (q('#oe-root')) {
      if (!clickIf('#oe-root [data-oe="back"]')) q('#oe-root')?.remove();
      return true;
    }
    if (window.S && S.tool === 'edit' && window.WORD_EDITOR && WORD_EDITOR.isActive && WORD_EDITOR.isActive()) {
      if (typeof WORD_EDITOR.handleBack === 'function') WORD_EDITOR.handleBack();
      else WORD_EDITOR.close(false);
      return true;
    }
    if (window.E && E.inl && typeof window.inlDone === 'function') { window.inlDone(); return true; }
    if (window.S && (S.tool === 'edit' || S.tool === 'sign') && window.E && typeof window.pdfLeave === 'function') {
      window.pdfLeave();
      return true;
    }
    if (window.PV && PV.draw) {
      if (typeof window.pvHasInk === 'function' && window.pvHasInk()) {
        if (typeof window.sheet === 'function') window.sheet(`<h3>Save changes?</h3><p class="mu" style="margin-top:0">Your drawing is not saved yet.</p><div class="acts"><button class="btn g" data-a="sheetx">Cancel</button><button class="btn g" data-a="vdisc" style="color:#ff6b6b">Discard</button><button class="btn" data-a="vsavech">Save</button></div>`);
      } else if (typeof window.pvExit === 'function') {
        window.pvExit();
      }
      return true;
    }
    if (window.SH && q('#shotv')) {
      if (SH.tool === 'crop' && SH.crop) {
        SH.crop = null; if (SH.A) { SH.A.tmp = null; SH.A.draw(); } if (typeof window.shui === 'function') window.shui();
        return true;
      }
      if (SH.A && SH.A.hist && SH.A.hist.length) {
        if (typeof window.sheet === 'function') window.sheet(`<h3>Save changes?</h3><p class="mu" style="margin-top:0">Save your edited image before leaving?</p><div class="acts"><button class="btn g" data-a="sheetx">Cancel</button><button class="btn g" data-a="shdisc" style="color:#ff6b6b">Discard</button><button class="btn" data-a="shsaveclose">Save</button></div>`);
      } else {
        window.SH = null; q('#shotv').remove();
      }
      return true;
    }

    // Full-screen overlay tools & scanner screens
    if (q('#scan') && typeof window.closeScanner === 'function') {
      const sc = window.SC;
      const ret = !!(sc && (sc._openedForReview || sc._newCapturedInSession));
      const n = (sc && sc.pages) ? sc.pages.length : 0;
      const re = sc ? sc.re : -1;
      if (sc) { sc._openedForReview = false; sc._newCapturedInSession = false; sc.re = -1; }
      window.closeScanner();
      if (ret && n && typeof window.openReview === 'function') window.openReview(re >= 0 ? re : n - 1);
      return true;
    }
    if (q('#rz') && typeof window.rzClose === 'function') { window.rzClose(false); return true; }
    if (window.RV || q('#rv')) { if (!clickIf('#rv [data-a="rvback"]')) { if (typeof window.closeRV === 'function') window.closeRV(); else q('#rv')?.remove(); } return true; }
    if (q('#qr')) { q('#qr').remove(); return true; }
    if (q('#ic')) { if (typeof window.icTeardown === 'function') window.icTeardown(); else { q('#ic').remove(); window.IC = null; } return true; }
    if (q('#cvt')) {
      q('#cvt')?.remove();
      window.CVT = null;
      return true;
    }
    if (q('#sh')) { q('#sh').remove(); return true; }

    // 7. Leave Viewer (tear down any child layers first so nothing leaks over Home)
    if (q('#docpv') || q('#svgv') || q('#pv') || window.PV) {
      closeScreenLayers();
      if (typeof window.tabsOn === 'function' && window.tabsOn() && typeof window.tbCanPark === 'function' && window.tbCanPark() && typeof window.tbPark === 'function') {
        window.tbPark();
        return true;
      }
      if (q('#docpv')) {
        if (window.Android && Android.dismissProjection) try { Android.dismissProjection(); } catch {}
        if (window.SVG_ENGINE) {
          SVG_ENGINE.disposeDocState && SVG_ENGINE.disposeDocState(SVG_ENGINE.getDocState());
          SVG_ENGINE.setDocState && SVG_ENGINE.setDocState(null);
        }
        q('#docpv').remove();
        if (typeof window.tbChrome === 'function') window.tbChrome();
        return true;
      }
      if (q('#svgv')) {
        q('#svgv').remove();
        if (typeof window.tbChrome === 'function') window.tbChrome();
        return true;
      }
      if ((q('#pv') || window.PV) && typeof window.pvClose === 'function') { window.pvClose(); return true; }
      q('#pv')?.remove();
      if (typeof window.tbChrome === 'function') window.tbChrome();
      return true;
    }

    // 8. Leave tool view or secondary Home tab
    if (window.S && S.tool) {
      const pt = S.tool;
      if (pt && window.DOC_SESSION) DOC_SESSION.clearTool(pt);
      S.tool = null; window.E = null; S.files = []; S.res = null; S.out = ''; S.imgs = []; S.n = 0;
      if (typeof window.render === 'function') window.render();
      return true;
    }
    if (window.S && S.tab && S.tab !== 'home') {
      S.tab = 'home';
      if (typeof window.render === 'function') window.render();
      return true;
    }

    // 9. Root Home -> exit-twice handled by caller
    return false;
  }

  function auditScreens() {
    return [
      { screen: 'PDF Viewer (#pv)', layers: 'vmenu, pvprev, pvSearch, PV.draw, tb-switcher, #sheet', topCloses: 'keyboard -> menu -> search/preview -> draw confirm -> tbPark/Home' },
      { screen: 'DOCX/PPTX/XLSX Viewer (#docpv)', layers: 'xlv-modal-bd (Filter/Sort/Freeze), dpv-menu, dpv-notes, dpv-prev-ovl, dpv-play, dpv-srch, tb-switcher', topCloses: 'keyboard -> popup/menu -> Filter/Sort/Freeze -> sheet/search/preview -> tbPark/Home' },
      { screen: 'Excel Editor (#oe-root xlsx)', layers: 'keyboard (#ox-finp), formula ac, oe-dlg-bd, oe-bd (Tools/Color/Filter), oe-findbar, editor exit', topCloses: 'keyboard -> oe-dlg-bd -> oe-bd -> oe-findbar -> Save/Discard/Cancel -> Excel Viewer' },
      { screen: 'PPT Editor (#oe-root pptx)', layers: 'keyboard (slide text/notes), oe-dlg-bd, oe-bd, oe-findbar, op-sorter-ov, op-player', topCloses: 'keyboard -> oe-dlg-bd -> oe-bd -> findbar/sorter/player -> Save/Discard/Cancel -> PPT Viewer' },
      { screen: 'Word Editor (#oe-root docx)', layers: 'keyboard, oe-dlg-bd, oe-bd, oe-findbar, editor exit', topCloses: 'keyboard -> oe-dlg-bd -> oe-bd -> oe-findbar -> Save/Discard/Cancel -> DOCX Viewer' },
      { screen: 'Edit PDF (#wp-root)', layers: 'keyboard, wp-pop (color/hl/layout/insert/sticker/draw), #sheet, selection, editor exit', topCloses: 'keyboard -> wp-pop -> #sheet -> Save/Discard/Cancel -> PDF Viewer or Home' },
      { screen: 'Scanner / Review / Crop (#scan, #rv)', layers: 'Crop/Filter/Adjust panels, #sheet, camera overlay', topCloses: 'panel/sheet -> Review / Exit Camera' },
      { screen: 'Tools / Settings / History / Scans', layers: 'keyboard, #sheet, HIST_MGR.sel, SH2.sel, sub-tools (#qr/#ic/#sh/#rz/#cvt)', topCloses: 'keyboard -> #sheet -> selection -> sub-tool -> tab -> Home -> Exit' }
    ];
  }

  function getBottomStackBase() {
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const sab = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab')) || 0;
    let topEdge = vh - sab;
    const sels = ['#nv', '#docpv:not(.bars-hid) #dpv-pill', '#pv:not(.bars-hid) .vpill', '#pv:not(.bars-hid) #vtools', '#vtchip', '.edbot', '#oe-pill-wrap', '#wp-toolbar'];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 4 && r.width > 4 && r.top > vh * 0.45 && r.top < topEdge) {
        topEdge = r.top;
      }
    }
    return Math.max(16 + sab, Math.round(vh - topEdge + 10));
  }

  function syncBottomStack() {
    const base = getBottomStackBase();
    const undo = document.getElementById('tb-undo-bar');
    if (undo) undo.style.bottom = base + 'px';
    const tst = document.getElementById('toast');
    if (tst) {
      const undoH = undo ? (undo.offsetHeight + 8) : 0;
      tst.style.bottom = (base + undoH) + 'px';
    }
  }

  window.LAYER_MGR = {
    isKeyboardOpen: isKeyboardOpenNow,
    dismissKeyboard: dismissKeyboardNow,
    closeScreenLayers,
    handleBack: handleBackPress,
    isAtRoot: isAtRootScreen,
    getBottomStackBase,
    syncBottomStack,
    auditScreens
  };

  window.UX_CORE = {
    injectStyles,
    isSelectableTarget,
    friendlyError,
    setBusyBtn,
    mountVirtualList,
    skeletonHtml,
    getCachedThumb,
    requestIdle,
    stampDraggableFalse,
    installCoreHooks,
    syncSettingsSig: () => { try { lastSettingsSig = JSON.stringify(window.cfg || {}); } catch {} }
  };

  if (document.readyState !== 'loading') {
    installCoreHooks();
  } else {
    // Run immediately if body parsed inline script, fallback to DOMContentLoaded
    if (typeof window.render === 'function' && window.S) installCoreHooks();
    else document.addEventListener('DOMContentLoaded', installCoreHooks);
  }
})();
