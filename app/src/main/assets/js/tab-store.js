/**
 * PixelPage Unified TabStore (`window.TabStore`)
 *
 * Single source of truth synchronizing:
 * - Bottom/top tab strip (`#vtabs` / `#vtabs-ws`)
 * - Full-screen Tab Switcher (`#tb-switcher`)
 * - Home "Open Tabs · N" pill (`#vtchip`)
 * - Settings tab toggle state (`cfg.mtabs`)
 * - Canvas eviction/blank-page recovery across tab switches, Android `onPause`/`onResume`,
 *   `onTrimMemory`, and Activity/WebView recreation.
 */
(function () {
  'use strict';

  const subscribers = new Set();

  function getTabs() {
    return (typeof window.TB !== 'undefined' && Array.isArray(window.TB.list)) ? window.TB.list : [];
  }

  function getActive() {
    const list = getTabs();
    return list.find((t) => t.active) || null;
  }

  function notify() {
    if (typeof window.tbChrome === 'function') {
      try { window.tbChrome(); } catch {}
    }
    if (document.getElementById('tb-switcher') && typeof window.tbRenderSwitcherCards === 'function') {
      try { window.tbRenderSwitcherCards(); } catch {}
    }
    const list = getTabs();
    const active = getActive();
    for (const fn of subscribers) {
      try { fn({ list, active }); } catch {}
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  function isCanvasBlankOrEvicted(cv) {
    if (!cv) return true;
    if (cv.dataset && cv.dataset.evicted === '1') return true;
    if (!cv.width || !cv.height || cv.width <= 1 || cv.height <= 1) return true;
    return false;
  }

  /**
   * Re-renders visible canvases [cur-2 .. cur+2] if missing, evicted, zero-sized,
   * or reclaimed by Android GPU surface disposal (`onTrimMemory` / background resume).
   */
  async function ensureRendered(tab) {
    const t = tab || getActive();
    if (!t || !t.active) return;

    if (t.kind === 'doc') {
      const root = document.getElementById('docpv');
      if (!root) return;
      if (window.SVG_ENGINE && typeof window.SVG_ENGINE.ensureRendered === 'function') {
        await window.SVG_ENGINE.ensureRendered(t.docSnap || window.SVG_ENGINE.getDocState());
      }
      return;
    }

    if (t.kind === 'pdf-view' && window.PV) {
      const box = document.getElementById('pvc');
      const inn = document.getElementById('pvi');
      if (!box || !inn || !inn.children.length) {
        if (typeof window.pvLayout === 'function') {
          try { await window.pvLayout(); } catch {}
        }
        return;
      }
      const cur = Math.max(1, window.PV.cur || 1);
      const lo = Math.max(1, cur - 2);
      const hi = Math.min(window.PV.n || inn.children.length, cur + 2);
      for (let p = lo; p <= hi; p++) {
        const w = inn.children[p - 1];
        if (!w || w._rendInFlight) continue;
        const cv = w.querySelector('canvas:not(.pan)');
        const needs = isCanvasBlankOrEvicted(cv) || (w._needsVerify && !(cv && cv.dataset && cv.dataset.rendered === '1'));
        if (needs) {
          w.style.background = '#14171d';
          w._done = 1;
          w._rend = 0;
          w._needsVerify = false;
          w.querySelectorAll('canvas').forEach((c) => { try { c.width = c.height = 0; } catch {} });
          w.querySelectorAll('canvas, .pv-tx, .pv-lnk, .pp-skel').forEach((el) => el.remove());
          if (!w.querySelector('.pp-pg-badge') && window.PP_UI && window.PP_UI.createPageBadge) {
            w.appendChild(window.PP_UI.createPageBadge(+w.dataset.p || p));
          }
          const sk = document.createElement('div');
          sk.className = 'pp-skel';
          sk.style.cssText = 'position:absolute;inset:0;border-radius:0;pointer-events:none';
          w.appendChild(sk);
          if (typeof window.pvRender === 'function') {
            window.pvRender(w).catch(() => {});
          }
        }
      }
      if (typeof window.pvScroll === 'function') {
        try { window.pvScroll(); } catch {}
      }
      return;
    }

    if (t.kind === 'img' && typeof window.shLayout === 'function') {
      try { window.shLayout(); } catch {}
    }
  }

  /**
   * Release off-screen / hidden tab canvas pixel buffers cleanly on backgrounding
   * or `onTrimMemory`, retaining parsed models & compressed thumbnails.
   */
  function releaseHiddenCanvases(evictActiveToo) {
    const list = getTabs();
    for (const t of list) {
      if (t.active && !evictActiveToo) continue;
      if (t.kind === 'doc' && t.el) {
        t.el.querySelectorAll('.dpv-card canvas').forEach((cv) => {
          try {
            cv.width = 1;
            cv.height = 1;
            cv.dataset.evicted = '1';
          } catch {}
        });
        t.el.querySelectorAll('.dpv-card').forEach((c) => {
          c._rendered = false;
          c._renderScale = 0;
        });
      } else if (t.kind === 'pdf-view' && t.el) {
        t.el.querySelectorAll('.pvp canvas:not(.pan)').forEach((cv) => {
          try {
            cv.width = 1;
            cv.height = 1;
            cv.dataset.evicted = '1';
          } catch {}
        });
        t.el.querySelectorAll('.pvp').forEach((w) => {
          w._done = 0;
          w._rend = 0;
        });
      }
    }
  }

  function onLifecycleHidden(trimLevel) {
    if (typeof window.tbSaveNow === 'function') {
      try { window.tbSaveNow(); } catch {}
    }
    if (typeof trimLevel === 'number' && trimLevel >= 40) {
      // TRIM_MEMORY_BACKGROUND or worse -> aggressively trim parked tab canvases + idle MT worker
      releaseHiddenCanvases(false);
      if (window.OfflineTranslator && window.OfflineTranslator.unload) {
        try { window.OfflineTranslator.unload(); } catch {}
      }
    }
  }

  function onLifecycleResume() {
    notify();
    const cur = getActive();
    if (cur) {
      requestAnimationFrame(() => {
        ensureRendered(cur);
      });
    }
  }

  async function refreshViewTabFromBytes(tabId, arrayBuf) {
    if (!tabId || !arrayBuf) return false;
    const t = getTabs().find((x) => String(x.id) === String(tabId) && x.mode === 'view');
    if (!t || t.kind !== 'pdf-view' || typeof window.pdfjsLib === 'undefined') return false;
    try {
      const copy = arrayBuf instanceof ArrayBuffer ? arrayBuf.slice(0) : new Uint8Array(arrayBuf).slice().buffer;
      const newDoc = await window.pdfjsLib.getDocument({ data: copy.slice(0) }).promise;
      if (t.PV) {
        try { t.PV.doc && t.PV.doc.destroy && t.PV.doc.destroy(); } catch {}
        t.PV.doc = newDoc;
        t.PV.file = { ...(t.PV.file || { name: t.name }), name: t.name, b: copy };
        t.PV.n = newDoc.numPages;
        t.PV.tx = {};
        t.PV.annots = {};
        t.ev = true; // forces clean pvLayout on activation
      }
      t.size = copy.byteLength;
      t.used = Date.now();
      if (typeof window.tbPut === 'function') {
        try { await window.tbPut('b' + t.id, copy); } catch {}
      }
      if (t.active && typeof window.pvLayout === 'function') {
        await window.pvLayout();
      }
      notify();
      return true;
    } catch {
      return false;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      onLifecycleHidden(0);
    } else {
      onLifecycleResume();
    }
  });

  window.addEventListener('pageshow', () => {
    onLifecycleResume();
  });

  window.TabStore = {
    getTabs,
    getActive,
    subscribe,
    notify,
    ensureRendered,
    releaseHiddenCanvases,
    onLifecycleHidden,
    onLifecycleResume,
    refreshViewTabFromBytes
  };
})();
