/**
 * Shared Pure ScrollModel + Scroll Debug Telemetry / Overlay (Round 14)
 * - ScrollModel is 100% pure (zero DOM access), powered by Float64Array prefix sums + binary search.
 * - Supports variable/uniform item sizes, gap, zoom, start/end padding, and sticky header/footer offsets.
 * - Modes:
 *   - 'first_fully_visible' (Excel / CSV): first item >= visible top line (below sticky headers).
 *   - 'center_or_max_area'  (PDF / DOCX / PPTX / TXT): item covering viewport center line, or max visible overlap in gaps.
 */
(function (root, factory) {
  const exported = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.ScrollModel = exported.ScrollModel;
    root.createScrollModel = exported.createScrollModel;
    root.ScrollDebug = exported.ScrollDebug;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));

  class ScrollModel {
    constructor(opts = {}) {
      this._n = 0;
      this._uniformSize = 0;
      this._isUniform = false;
      this._tops = new Float64Array(0);
      this._bots = new Float64Array(0);
      this._sizes = new Float64Array(0);
      this._gap = 0;
      this._zoom = 1;
      this._vpH = 0;
      this._startPad = 0;
      this._endPad = 0;
      this._fixedTop = 0;
      this._fixedBot = 0;
      this._stickyTop = 0;
      this._stickyBot = 0;
      this._minIndex = 0;
      this._mode = 'center_or_max_area';
      this._contentH = 0;
      this.rebuild(opts);
    }

    rebuild(opts = {}) {
      const z = opts.zoom != null ? Math.max(0.05, +opts.zoom || 1) : this._zoom;
      const gap = opts.gap != null ? Math.max(0, +opts.gap || 0) : this._gap;
      const vpH = opts.viewportHeight != null ? Math.max(0, +opts.viewportHeight || 0) : this._vpH;
      const startPad = opts.startPadding != null ? Math.max(0, +opts.startPadding || 0) : this._startPad;
      const endPad = opts.endPadding != null ? Math.max(0, +opts.endPadding || 0) : this._endPad;
      const fixedTop = opts.fixedTop != null ? Math.max(0, +opts.fixedTop || 0) : this._fixedTop;
      const fixedBot = opts.fixedBot != null ? Math.max(0, +opts.fixedBot || 0) : this._fixedBot;
      const stickyTop = opts.stickyTop != null ? Math.max(0, +opts.stickyTop || 0) : this._stickyTop;
      const stickyBot = opts.stickyBot != null ? Math.max(0, +opts.stickyBot || 0) : this._stickyBot;
      const mode = opts.mode || this._mode || 'center_or_max_area';

      this._zoom = z;
      this._gap = gap;
      this._vpH = vpH;
      this._startPad = startPad;
      this._endPad = endPad;
      this._fixedTop = fixedTop;
      this._fixedBot = fixedBot;
      this._stickyTop = stickyTop;
      this._stickyBot = stickyBot;
      this._mode = mode;

      if (opts.count != null && opts.uniformSize != null && !opts.sizes) {
        const n = Math.max(0, opts.count | 0);
        const u = Math.max(0, +opts.uniformSize || 0);
        this._n = n;
        this._isUniform = true;
        this._uniformSize = u;
        this._tops = new Float64Array(0);
        this._bots = new Float64Array(0);
        this._sizes = new Float64Array(0);
        this._minIndex = clamp(opts.minIndex != null ? (opts.minIndex | 0) : 0, 0, Math.max(0, n - 1));
        const bodyH = n > 0 ? (n * u * z + (n - 1) * gap * z) : 0;
        this._contentH = fixedTop + startPad * z + bodyH + endPad * z + fixedBot;
        return this;
      }

      if (opts.sizes != null) {
        const src = opts.sizes;
        const n = src.length | 0;
        this._n = n;
        this._isUniform = false;
        this._sizes = new Float64Array(n);
        this._tops = new Float64Array(n);
        this._bots = new Float64Array(n);
        this._minIndex = clamp(opts.minIndex != null ? (opts.minIndex | 0) : 0, 0, Math.max(0, n - 1));
        for (let i = 0; i < n; i++) {
          this._sizes[i] = Math.max(0, +src[i] || 0);
        }
      } else if (opts.minIndex != null) {
        this._minIndex = clamp(opts.minIndex | 0, 0, Math.max(0, this._n - 1));
      }

      if (this._isUniform) {
        const n = this._n;
        const bodyH = n > 0 ? (n * this._uniformSize * z + (n - 1) * gap * z) : 0;
        this._contentH = fixedTop + startPad * z + bodyH + endPad * z + fixedBot;
        return this;
      }

      const n = this._n;
      let y = fixedTop + startPad * z;
      const gScaled = gap * z;
      for (let i = 0; i < n; i++) {
        const sz = this._sizes[i] * z;
        this._tops[i] = y;
        y += sz;
        this._bots[i] = y;
        if (i + 1 < n) y += gScaled;
      }
      this._contentH = y + endPad * z + fixedBot;
      return this;
    }

    count() { return this._n; }
    startIndex() { return this._minIndex; }
    zoom() { return this._zoom; }
    viewportHeight() { return this._vpH; }
    contentHeight() { return this._contentH; }
    maxScroll() { return Math.max(0, this._contentH - this._vpH); }
    clampOffset(offset) { return clamp(+offset || 0, 0, this.maxScroll()); }

    itemBounds(i) {
      if (this._n <= 0) return { top: 0, bottom: 0, size: 0 };
      const idx = clamp(i | 0, 0, this._n - 1);
      if (this._isUniform) {
        const sz = this._uniformSize * this._zoom;
        const step = sz + this._gap * this._zoom;
        const top = this._fixedTop + this._startPad * this._zoom + idx * step;
        return { top, bottom: top + sz, size: sz };
      }
      return {
        top: this._tops[idx],
        bottom: this._bots[idx],
        size: this._bots[idx] - this._tops[idx]
      };
    }

    progress(offset) {
      const ms = this.maxScroll();
      if (ms <= 0) return 0;
      return clamp((+offset || 0) / ms, 0, 1);
    }

    offsetForProgress(p) {
      return clamp(+p || 0, 0, 1) * this.maxScroll();
    }

    /**
     * Returns item index at scroll offset using the configured model mode.
     * Always returns an integer in [startIndex(), count() - 1], or 0 when empty.
     */
    indexAt(offset) {
      const n = this._n;
      if (n <= 0) return 0;
      const minI = this._minIndex;
      if (n - 1 <= minI) return minI;
      const off = this.clampOffset(offset);

      if (this._mode === 'first_fully_visible') {
        const topLine = off + this._stickyTop;
        const tol = 0.5;
        if (this._isUniform) {
          const sz = this._uniformSize * this._zoom;
          const step = sz + this._gap * this._zoom;
          if (step <= 0) return minI;
          const rel = topLine - (this._fixedTop + this._startPad * this._zoom);
          const raw = Math.ceil((rel - tol) / step);
          return clamp(raw, minI, n - 1);
        }
        // Binary search for first i >= minI where item top >= topLine - tol
        let lo = minI, hi = n - 1, ans = n - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (this._tops[mid] >= topLine - tol) {
            ans = mid;
            hi = mid - 1;
          } else {
            lo = mid + 1;
          }
        }
        return clamp(ans, minI, n - 1);
      }

      // Mode: 'center_or_max_area' (PDF / DOCX / PPTX / TXT)
      const visTop = off + this._stickyTop;
      const visBot = Math.max(visTop + 1, off + this._vpH - this._stickyBot);
      const visH = visBot - visTop;
      const focalY = this._computeFocalY(off, visTop, visH);

      if (this._isUniform) {
        const sz = this._uniformSize * this._zoom;
        const gScaled = this._gap * this._zoom;
        const step = sz + gScaled;
        const origin = this._fixedTop + this._startPad * this._zoom;
        if (step <= 0) return minI;
        if (focalY <= origin) return minI;
        const k = Math.floor((focalY - origin) / step);
        const cand = clamp(k, minI, n - 1);
        const cTop = origin + cand * step;
        const cBot = cTop + sz;
        if (focalY >= cTop - 0.5 && focalY <= cBot + 0.5) return cand;
        let best = cand, bestArea = -1;
        for (let i = Math.max(minI, cand - 1); i <= Math.min(n - 1, cand + 1); i++) {
          const itTop = origin + i * step;
          const itBot = itTop + sz;
          const area = Math.max(0, Math.min(itBot, visBot) - Math.max(itTop, visTop));
          if (area > bestArea) {
            bestArea = area;
            best = i;
          }
        }
        return best;
      }

      // Non-uniform binary search: largest i with _tops[i] <= focalY
      let lo = minI, hi = n - 1, cand = minI;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (this._tops[mid] <= focalY) {
          cand = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (focalY >= this._tops[cand] - 0.5 && focalY <= this._bots[cand] + 0.5) {
        return cand;
      }
      // In gap (or beyond last item bottom): pick neighbor with max visible area in [visTop, visBot]
      let best = cand, bestArea = -1;
      for (let i = Math.max(minI, cand - 1); i <= Math.min(n - 1, cand + 1); i++) {
        const area = Math.max(0, Math.min(this._bots[i], visBot) - Math.max(this._tops[i], visTop));
        if (area > bestArea) {
          bestArea = area;
          best = i;
        }
      }
      return best;
    }

    _computeFocalY(off, visTop, visH) {
      const ms = this.maxScroll();
      const firstB = this.itemBounds(this._minIndex);
      const midFrac0 = clamp(((firstB.top + firstB.size * 0.5) - this._stickyTop) / Math.max(1, visH), 0.05, 0.5);
      // If item 0 already reaches the center line at offset=0, keep f0=0.5 (exact viewport center)
      const f0 = (firstB.top <= this._stickyTop + visH * 0.5 && firstB.bottom >= this._stickyTop + visH * 0.5)
        ? 0.5 : midFrac0;

      const lastB = this.itemBounds(this._n - 1);
      const lastRelMidAtEnd = ((lastB.top + lastB.size * 0.5) - (ms + this._stickyTop)) / Math.max(1, visH);
      const lastCoversCenterAtEnd = (lastB.top <= ms + this._stickyTop + visH * 0.5 && lastB.bottom >= ms + this._stickyTop + visH * 0.5);
      const f1 = lastCoversCenterAtEnd ? 0.5 : clamp(lastRelMidAtEnd, 0.5, 0.96);

      if (ms <= 0 || (f0 === 0.5 && f1 === 0.5)) {
        return visTop + visH * 0.5;
      }
      const leadZone = Math.min(ms * 0.45, Math.max(1, visH * 0.65));
      const tailZone = Math.min(ms * 0.45, Math.max(1, visH * 0.65));
      let frac = 0.5;
      if (f0 < 0.5 && off < leadZone) {
        frac = f0 + (0.5 - f0) * (off / leadZone);
      } else if (f1 > 0.5 && off > ms - tailZone) {
        frac = 0.5 + (f1 - 0.5) * ((off - (ms - tailZone)) / tailZone);
      }
      return visTop + visH * frac;
    }

    /**
     * Exact scroll offset that brings item i into primary view (and satisfies indexAt(offsetForIndex(i)) === i
     * whenever reachable within [0, maxScroll]).
     * align: 'auto' (default), 'top', 'center'
     */
    offsetForIndex(i, align = 'auto') {
      const n = this._n;
      if (n <= 0) return 0;
      const idx = clamp(i | 0, this._minIndex, n - 1);
      const b = this.itemBounds(idx);

      if (this._mode === 'first_fully_visible' || align === 'top') {
        return this.clampOffset(b.top - this._stickyTop);
      }
      if (idx === this._minIndex) return 0;
      const ms = this.maxScroll();
      if (idx === n - 1 && ms > 0) {
        const lastIdx = this.indexAt(ms);
        if (lastIdx === n - 1 && b.size < this._vpH * 0.65) {
          // For short trailing slides/pages, top-align if it still lands indexAt=idx, else end at maxScroll
          const topOff = this.clampOffset(b.top - this._stickyTop);
          if (this.indexAt(topOff) === idx) return topOff;
          return ms;
        }
      }

      const topAlignOff = this.clampOffset(b.top - this._stickyTop);
      if (align === 'auto' && this.indexAt(topAlignOff) === idx) {
        return topAlignOff;
      }

      // Binary search monotonic focalY(off) to find the exact offset where focalY == item center
      const targetCenter = b.top + b.size * 0.5;
      let lo = 0, hi = ms;
      const visH = Math.max(1, this._vpH - this._stickyTop - this._stickyBot);
      for (let step = 0; step < 26; step++) {
        const mid = (lo + hi) * 0.5;
        const fy = this._computeFocalY(mid, mid + this._stickyTop, visH);
        if (fy < targetCenter) lo = mid;
        else hi = mid;
      }
      return this.clampOffset((lo + hi) * 0.5);
    }
  }

  function createScrollModel(opts) {
    return new ScrollModel(opts);
  }

  /**
   * T0: Shared Non-Blocking On-Phone Scroll Debug Overlay + Optional CSV Telemetry Logger
   * Activated ONLY when Settings > Developer > "Scroll debug overlay" is enabled.
   */
  const ScrollDebug = (() => {
    const hasDom = typeof document !== 'undefined' && typeof window !== 'undefined';
    let enabled = false;
    let csvEnabled = false;
    let hudEl = null;
    let rafId = 0;
    let activeCtx = null; // current viewer telemetry provider
    let lastFrameTs = 0;
    let emaFps = 60;
    let lastCsvTs = 0;
    let csvRows = [];
    let csvSessionStart = 0;
    let lastErrReason = '';
    const CSV_HEADER = 'ts_ms,viewer,scrollOffset,contentHeight,viewportHeight,maxScroll,zoom,progress,handleY,expectedHandleY,handleErrPct,modelIdx,total,titleIdx,bubbleIdx,fps,status,errReason';

    const ensureHud = () => {
      if (!hasDom || !enabled) return null;
      if (hudEl && hudEl.isConnected) return hudEl;
      hudEl = document.createElement('div');
      hudEl.id = 'pp-scrl-dbg';
      hudEl.setAttribute('aria-hidden', 'true');
      hudEl.style.cssText = [
        'position:fixed',
        'left:8px',
        'bottom:calc(var(--sab,0px) + 74px)',
        'z-index:99999',
        'pointer-events:none',
        'user-select:none',
        'font-family:ui-monospace,Consolas,monospace',
        'font-size:10px',
        'line-height:1.3',
        'padding:6px 8px',
        'border-radius:10px',
        'background:rgba(10,14,23,0.78)',
        'border:1px solid rgba(96,165,250,0.45)',
        'color:#e2e8f0',
        'max-width:250px',
        'backdrop-filter:blur(4px)',
        'box-shadow:0 4px 14px rgba(0,0,0,0.4)'
      ].join(';');
      document.body.appendChild(hudEl);
      return hudEl;
    };

    const removeHud = () => {
      if (rafId && hasDom) { cancelAnimationFrame(rafId); rafId = 0; }
      if (hudEl) { try { hudEl.remove(); } catch {} hudEl = null; }
    };

    const parseFirstInt = (txt) => {
      const s = String(txt || '').trim();
      if (!s) return null;
      const m = /(?:Page|Slide|Row)\s*(\d[\d,]*)/i.exec(s)
        || /(\d[\d,]*)\s*\/\s*\d[\d,]*/.exec(s)
        || /^(\d[\d,]*)$/.exec(s);
      return m ? parseInt(m[1].replace(/,/g, ''), 10) : null;
    };

    const flushCsvToDownloads = (reason = 'manual') => {
      if (!hasDom || csvRows.length === 0) return null;
      const content = CSV_HEADER + '\n' + csvRows.join('\n') + '\n';
      const bytes = new TextEncoder().encode(content);
      const stamp = new Date(csvSessionStart || Date.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const name = `PixelPage_scroll_debug_${stamp}.csv`;
      try {
        if (window.Android && typeof Android.save === 'function') {
          let bin = '';
          const CH = 32768;
          for (let i = 0; i < bytes.length; i += CH) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
          }
          Android.save(name, 'text/csv', btoa(bin));
        } else if (typeof window.saveBlob === 'function') {
          window.saveBlob(name, new Blob([bytes], { type: 'text/csv' }));
        }
      } catch {}
      csvRows = [];
      csvSessionStart = Date.now();
      return { name, rowsSaved: content.split('\n').length - 2, reason };
    };

    const step = (now) => {
      rafId = 0;
      if (!hasDom || !enabled || !activeCtx) return;
      if (lastFrameTs > 0) {
        const dt = now - lastFrameTs;
        if (dt > 1 && dt < 500) {
          const instFps = 1000 / dt;
          emaFps = emaFps * 0.85 + instFps * 0.15;
        }
      }
      lastFrameTs = now;

      let snap = null;
      try {
        snap = typeof activeCtx.read === 'function' ? activeCtx.read() : null;
      } catch {
        snap = null;
      }

      if (snap) {
        const trackH = Math.max(1, snap.trackH || 1);
        const trackTop = snap.trackTop || 0;
        const maxS = Math.max(0, snap.maxScroll || 0);
        const offset = Math.max(0, snap.scrollOffset || 0);
        const prog = maxS > 0 ? clamp(offset / maxS, 0, 1) : 0;
        const expectedHandleY = Math.round(trackTop + prog * trackH);
        const handleY = snap.handleY != null ? Math.round(snap.handleY) : expectedHandleY;
        const handleErrPx = maxS > 8 ? Math.abs(handleY - expectedHandleY) : 0;
        const handleErrPct = maxS > 8 ? (handleErrPx / trackH) * 100 : 0;

        const modelIdx = snap.modelIdx != null ? snap.modelIdx : 1;
        const total = snap.total != null ? snap.total : 1;
        const titleTxt = snap.titleText != null ? String(snap.titleText) : '';
        const bubbleTxt = snap.bubbleText != null ? String(snap.bubbleText) : '';
        const titleIdx = snap.titleIdx != null ? snap.titleIdx : parseFirstInt(titleTxt);
        const bubbleIdx = snap.bubbleIdx != null ? snap.bubbleIdx : parseFirstInt(bubbleTxt);

        const errs = [];
        if (maxS > 8 && handleErrPct > 1.0) errs.push(`HDL ${handleErrPct.toFixed(1)}%`);
        if (snap.checkTitle !== false && titleIdx != null && titleIdx !== modelIdx) errs.push(`TTL(${titleIdx}!=${modelIdx})`);
        if (snap.bubbleVisible && bubbleIdx != null && bubbleIdx !== modelIdx) errs.push(`BUB(${bubbleIdx}!=${modelIdx})`);
        if (snap.unreachableMaxScroll) errs.push('STUCK_MAX');
        const isErr = errs.length > 0;
        lastErrReason = errs.join(',');

        const hud = ensureHud();
        if (hud) {
          hud.style.background = isErr ? 'rgba(153,27,27,0.88)' : 'rgba(10,14,23,0.78)';
          hud.style.borderColor = isErr ? '#f87171' : 'rgba(96,165,250,0.45)';
          const fpsRound = Math.round(emaFps);
          hud.innerHTML =
            `<div style="display:flex;justify-content:space-between;font-weight:800;color:${isErr ? '#fecaca' : '#93c5fd'}">` +
            `<span>${snap.viewer || 'VIEW'}${isErr ? ' · ERR ' + lastErrReason : ' · OK'}</span>` +
            `<span>${fpsRound} fps</span></div>` +
            `<div>off:${offset.toFixed(0)}/${maxS.toFixed(0)} h:${Math.round(snap.contentHeight || 0)} vh:${Math.round(snap.viewportHeight || 0)}</div>` +
            `<div>z:${Math.round((snap.zoom || 1) * 100)}% p:${(prog * 100).toFixed(1)}% hy:${handleY}/exp:${expectedHandleY} (${handleErrPct.toFixed(2)}%)</div>` +
            `<div>idx:${modelIdx}/${total} ttl:"${titleTxt.slice(0, 14)}" bub:"${bubbleTxt.slice(0, 12)}"</div>`;
          hud._lastSnap = {
            viewer: snap.viewer, offset, maxS, contentH: snap.contentHeight, viewportH: snap.viewportHeight,
            zoom: snap.zoom, prog, handleY, expectedHandleY, handleErrPct,
            modelIdx, total, titleIdx, bubbleIdx, fps: fpsRound, isErr, errs
          };
        }

        if (csvEnabled && (!lastCsvTs || now - lastCsvTs >= 100)) {
          lastCsvTs = now;
          if (!csvSessionStart) csvSessionStart = Date.now();
          csvRows.push([
            Math.round(now),
            snap.viewer || 'VIEW',
            offset.toFixed(1),
            Math.round(snap.contentHeight || 0),
            Math.round(snap.viewportHeight || 0),
            maxS.toFixed(1),
            (snap.zoom || 1).toFixed(3),
            prog.toFixed(4),
            handleY,
            expectedHandleY,
            handleErrPct.toFixed(2),
            modelIdx,
            total,
            titleIdx != null ? titleIdx : '',
            bubbleIdx != null ? bubbleIdx : '',
            Math.round(emaFps),
            isErr ? 'ERR' : 'OK',
            `"${lastErrReason}"`
          ].join(','));
          if (csvRows.length >= 200) flushCsvToDownloads('auto20s');
        }
      }

      if (enabled && activeCtx) {
        rafId = requestAnimationFrame(step);
      }
    };

    return {
      setEnabled: (on, csvOn) => {
        enabled = !!on;
        if (csvOn !== undefined) csvEnabled = !!csvOn;
        if (!enabled) {
          if (csvRows.length) flushCsvToDownloads('off');
          removeHud();
        } else if (activeCtx && !rafId && hasDom) {
          lastFrameTs = 0;
          ensureHud();
          rafId = requestAnimationFrame(step);
        }
      },
      setCsvEnabled: (on) => {
        const next = !!on;
        if (csvEnabled && !next && csvRows.length) flushCsvToDownloads('csv_off');
        csvEnabled = next;
      },
      isEnabled: () => enabled,
      isCsvEnabled: () => csvEnabled,
      register: (provider) => {
        activeCtx = provider || null;
        lastFrameTs = 0;
        if (enabled && activeCtx && hasDom) {
          ensureHud();
          if (!rafId) rafId = requestAnimationFrame(step);
        } else if (!activeCtx) {
          if (csvRows.length) flushCsvToDownloads('close');
          removeHud();
        }
        return () => {
          if (activeCtx === provider) {
            activeCtx = null;
            if (csvRows.length) flushCsvToDownloads('unmount');
            removeHud();
          }
        };
      },
      getLastSnapshot: () => (hudEl && hudEl._lastSnap) || null,
      flushCsv: () => flushCsvToDownloads('manual')
    };
  })();

  return {
    ScrollModel,
    createScrollModel,
    ScrollDebug
  };
});
