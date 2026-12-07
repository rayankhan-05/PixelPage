/**
 * PixelPage PDF Editor Interactive Objects, Image Transforms, Stickers & Drawing Engine.
 * Supports:
 * - 8-handle interactive resize (corners + sides), aspect-ratio lock/unlock, rotate handle, skew/tilt
 * - Image crop sheet, flip H/V, opacity, layer z-order, duplicate, delete, replace image
 * - Floating editable Text Boxes (resize, move, font/size/style/align/fill/opacity)
 * - Vector SVG Stickers (arrows, checks, crosses, shapes, stars, bubbles, badges)
 * - Vector/Stroke Drawing Tools (pen, highlighter, eraser, line, arrow, rect, circle)
 */
(function () {
  'use strict';

  const STICKERS = [
    { id: 'check', label: 'Checkmark', color: '#16a34a', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="${c}" fill-opacity="0.16" stroke="${c}" stroke-width="5"/><path d="M18 33l10 10 19-20" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>` },
    { id: 'cross', label: 'Cross', color: '#dc2626', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="${c}" fill-opacity="0.16" stroke="${c}" stroke-width="5"/><path d="M21 21l22 22M43 21L21 43" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round"/></svg>` },
    { id: 'arrow-r', label: 'Arrow', color: '#2f6bff', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M8 32h40M36 16l18 16-18 16" fill="none" stroke="${c}" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/></svg>` },
    { id: 'arrow-d', label: 'Down Arrow', color: '#2f6bff', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 8v40M16 36l16 18 16-18" fill="none" stroke="${c}" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/></svg>` },
    { id: 'star', label: 'Star', color: '#f59e0b', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 6l7.9 16 17.6 2.6-12.7 12.4 3 17.5L32 46.2 16.2 54.5l3-17.5L6.5 24.6 24.1 22z" fill="${c}" fill-opacity="0.24" stroke="${c}" stroke-width="4" stroke-linejoin="round"/></svg>` },
    { id: 'circle', label: 'Circle', color: '#2f6bff', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="${c}" fill-opacity="0.14" stroke="${c}" stroke-width="5"/></svg>` },
    { id: 'rect', label: 'Box', color: '#7c3aed', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="7" y="11" width="50" height="42" rx="7" fill="${c}" fill-opacity="0.14" stroke="${c}" stroke-width="5"/></svg>` },
    { id: 'bubble', label: 'Speech Bubble', color: '#0ea5e9', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M10 12h44a4 4 0 0 1 4 4v26a4 4 0 0 1-4 4H26l-11 9v-9h-5a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4z" fill="${c}" fill-opacity="0.18" stroke="${c}" stroke-width="4.5" stroke-linejoin="round"/></svg>` },
    { id: 'warn', label: 'Highlight / Flag', color: '#ea580c', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 7L58 54H6z" fill="${c}" fill-opacity="0.2" stroke="${c}" stroke-width="4.5" stroke-linejoin="round"/><path d="M32 24v14M32 45v2" stroke="${c}" stroke-width="5" stroke-linecap="round"/></svg>` },
    { id: 'heart', label: 'Heart', color: '#e11d48', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 54S8 38 8 21a13 13 0 0 1 24-7 13 13 0 0 1 24 7c0 17-24 33-24 33z" fill="${c}" fill-opacity="0.25" stroke="${c}" stroke-width="4.5" stroke-linejoin="round"/></svg>` },
    { id: 'stamp-ok', label: 'Approved', color: '#16a34a', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 48"><rect x="3" y="3" width="114" height="42" rx="8" fill="${c}" fill-opacity="0.12" stroke="${c}" stroke-width="4"/><text x="60" y="31" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800" font-size="18" fill="${c}">APPROVED</text></svg>` },
    { id: 'pin', label: 'Pin / Note', color: '#eab308', svg: (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="22" r="14" fill="${c}" fill-opacity="0.3" stroke="${c}" stroke-width="4.5"/><path d="M32 36v22" stroke="${c}" stroke-width="5" stroke-linecap="round"/></svg>` }
  ];

  function getStickerSvg(stickerId, color) {
    const item = STICKERS.find((s) => s.id === stickerId) || STICKERS[0];
    return item.svg(color || item.color || '#2f6bff');
  }

  async function renderTransformedImageToPngBytes(obj, targetW, targetH) {
    const srcUrl = obj.objectUrl || obj.dataUrl || (obj.bytes ? URL.createObjectURL(new Blob([obj.bytes], { type: obj.mime || 'image/png' })) : '');
    if (!srcUrl) return null;
    const rev = !obj.objectUrl && !obj.dataUrl;
    try {
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = srcUrl;
      });
      const sw = img.naturalWidth || img.width || 100;
      const sh = img.naturalHeight || img.height || 100;
      const crop = obj.crop || { x: 0, y: 0, w: 1, h: 1 };
      const sx = Math.max(0, Math.round(crop.x * sw));
      const sy = Math.max(0, Math.round(crop.y * sh));
      const cw = Math.max(4, Math.round(crop.w * sw));
      const ch = Math.max(4, Math.round(crop.h * sh));
      const pxScale = Math.min(3, 1800 / Math.max(targetW || 200, targetH || 200));
      const baseW = Math.max(8, Math.round((targetW || cw) * pxScale));
      const baseH = Math.max(8, Math.round((targetH || ch) * pxScale));
      const sk = obj.skewX ? Math.tan((obj.skewX * Math.PI) / 180) : 0;
      const padX = sk ? Math.ceil(Math.abs(sk) * baseH * 0.52) : 0;
      const cv = document.createElement('canvas');
      cv.width = baseW + padX * 2;
      cv.height = baseH;
      const ctx = cv.getContext('2d');
      ctx.save();
      ctx.translate(cv.width / 2, cv.height / 2);
      if (sk) ctx.transform(1, 0, sk, 1, 0, 0);
      if (obj.flipH || obj.flipV) ctx.scale(obj.flipH ? -1 : 1, obj.flipV ? -1 : 1);
      ctx.drawImage(img, sx, sy, cw, ch, -baseW / 2, -baseH / 2, baseW, baseH);
      ctx.restore();
      const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
      cv.width = cv.height = 1;
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
    } finally {
      if (rev && srcUrl) URL.revokeObjectURL(srcUrl);
    }
  }

  async function renderStickerToPngBytes(stickerId, color, w, h, opts) {
    const svg = getStickerSvg(stickerId, color);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const im = await new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = url;
      });
      const o = opts || {};
      const sc = Math.min(4, 1200 / Math.max(w || 80, h || 80));
      const baseW = Math.max(16, Math.round((w || 80) * sc));
      const baseH = Math.max(16, Math.round((h || 80) * sc));
      const sk = o.skewX ? Math.tan((o.skewX * Math.PI) / 180) : 0;
      const padX = sk ? Math.ceil(Math.abs(sk) * baseH * 0.52) : 0;
      const cv = document.createElement('canvas');
      cv.width = baseW + padX * 2;
      cv.height = baseH;
      const ctx = cv.getContext('2d');
      ctx.save();
      ctx.translate(cv.width / 2, cv.height / 2);
      if (sk) ctx.transform(1, 0, sk, 1, 0, 0);
      if (o.flipH || o.flipV) ctx.scale(o.flipH ? -1 : 1, o.flipV ? -1 : 1);
      ctx.drawImage(im, -baseW / 2, -baseH / 2, baseW, baseH);
      ctx.restore();
      const outBlob = await new Promise((r) => cv.toBlob(r, 'image/png'));
      cv.width = cv.height = 1;
      return outBlob ? new Uint8Array(await outBlob.arrayBuffer()) : null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function objectCssTransform(obj) {
    const parts = [];
    if (obj.angle) parts.push(`rotate(${obj.angle}deg)`);
    if (obj.skewX) parts.push(`skewX(${obj.skewX}deg)`);
    if (obj.flipH || obj.flipV) parts.push(`scale(${obj.flipH ? -1 : 1},${obj.flipV ? -1 : 1})`);
    return parts.join(' ');
  }

  function appendTransformHandles(frameEl, obj, opts) {
    // opts: { getScale, getBounds, onCommit, onLiveUpdate, accentColor, onRotate, onRotateEnd, onLongPress }
    frameEl.querySelectorAll(':scope > .wp-hdl, :scope > .wp-hdl-rot, :scope > .wp-hdl-stem, :scope > .wp-lock-badge').forEach((n) => n.remove());
    if (opts && opts.accentColor) {
      frameEl.style.setProperty('--wp-acc', opts.accentColor);
    }
    if (obj && obj.locked) {
      const badge = document.createElement('div');
      badge.className = 'wp-lock-badge';
      badge.title = 'Locked (long-press to unlock)';
      badge.textContent = 'LOCKED';
      frameEl.appendChild(badge);
      frameEl._hdlMeta = { obj, opts };
      return;
    }
    const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    for (const d of dirs) {
      const h = document.createElement('div');
      h.className = 'wp-hdl wp-hdl-' + d;
      h.dataset.hdl = d;
      if (opts && opts.accentColor) {
        h.style.borderColor = opts.accentColor;
      }
      frameEl.appendChild(h);
    }
    const stem = document.createElement('div');
    stem.className = 'wp-hdl-stem';
    if (opts && opts.accentColor) stem.style.background = opts.accentColor;
    frameEl.appendChild(stem);
    const rot = document.createElement('div');
    rot.className = 'wp-hdl-rot';
    rot.dataset.hdl = 'rot';
    rot.title = 'Rotate';
    if (opts && opts.accentColor) {
      rot.style.borderColor = opts.accentColor;
    }
    frameEl.appendChild(rot);

    frameEl._hdlMeta = { obj, opts };
    if (frameEl._hdlBound) return;
    frameEl._hdlBound = true;

    // Prevent WebView scrolling / touch-slop cancellation on handles near screen edges
    frameEl.addEventListener('touchstart', (e) => {
      if (e.target.closest('[data-hdl]') && (!e.touches || e.touches.length <= 1)) {
        e.stopPropagation();
      }
    }, { passive: true });

    frameEl.addEventListener('pointerdown', (e) => {
      if (window.WP_PTR && window.WP_PTR.size > 1) return;
      const hEl = e.target.closest('[data-hdl]');
      if (!hEl) return;
      const meta = frameEl._hdlMeta;
      if (!meta || !meta.obj || meta.obj.locked) return;
      const curObj = meta.obj;
      const curOpts = meta.opts || {};
      e.preventDefault();
      e.stopPropagation();
      const dir = hEl.dataset.hdl;
      const scale = Math.max(0.15, (curOpts.getScale && curOpts.getScale()) || 1);
      const bounds = (curOpts.getBounds && curOpts.getBounds(curObj)) || { pgW: 2000, pgH: 2000 };
      const pgW = Math.max(120, bounds.pgW || 2000);
      const pgH = Math.max(120, bounds.pgH || 2000);
      const rect = frameEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const startAng = Math.atan2(e.clientY - cy, e.clientX - cx);
      const snap = {
        x: curObj.x || 0,
        top: curObj.top != null ? curObj.top : (curObj.y || 0),
        w: curObj.width || 80,
        h: curObj.height || 80,
        ox: curObj.offsetX || 0,
        oy: curObj.offsetY || 0,
        angle: curObj.angle || 0,
        sx: e.clientX,
        sy: e.clientY,
        aspect: (curObj.aspect && curObj.aspect > 0.05) ? curObj.aspect : ((curObj.width || 80) / Math.max(1, curObj.height || 80))
      };
      if (curOpts.onStartDrag) curOpts.onStartDrag();
      try { hEl.setPointerCapture && hEl.setPointerCapture(e.pointerId); } catch {}

      let rafLive = 0;
      const scheduleLive = () => {
        if (rafLive) return;
        rafLive = requestAnimationFrame(() => {
          rafLive = 0;
          if (curOpts.onLiveUpdate) curOpts.onLiveUpdate();
        });
      };

      const onMove = (ev) => {
        if (window.WP_PTR && window.WP_PTR.size > 1) { finish(); return; }
        ev.preventDefault && ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        if (dir === 'rot') {
          const curAng = Math.atan2(ev.clientY - cy, ev.clientX - cx);
          let deg = snap.angle + ((curAng - startAng) * 180) / Math.PI;
          const norm = ((deg % 360) + 360) % 360;
          for (let sAng = 0; sAng < 360; sAng += 45) {
            if (Math.abs(norm - sAng) <= 3) { deg += (sAng - norm); break; }
            if (sAng === 0 && Math.abs(norm - 360) <= 3) { deg += (360 - norm); break; }
          }
          curObj.angle = Math.round(((deg % 360) + 360) % 360);
          if (curOpts.onRotate) curOpts.onRotate(curObj.angle);
          scheduleLive();
          return;
        }
        const gdx = (ev.clientX - snap.sx) / scale;
        const gdy = (ev.clientY - snap.sy) / scale;
        const rad = ((snap.angle || 0) * Math.PI) / 180;
        const cosA = Math.cos(rad), sinA = Math.sin(rad);
        const dx = gdx * cosA + gdy * sinA;
        const dy = -gdx * sinA + gdy * cosA;

        const minW = 24, minH = 24;
        const maxW = pgW, maxH = pgH;
        const isCorner = dir === 'nw' || dir === 'ne' || dir === 'sw' || dir === 'se';
        const lock = curObj.lockAspect !== false && isCorner;
        let nw = snap.w, nh = snap.h, nx = snap.x, ntop = snap.top;

        if (lock) {
          const sx = dir.includes('e') ? 1 : -1;
          const sy = dir.includes('s') ? 1 : -1;
          const rawW = snap.w + sx * dx;
          const rawH = snap.h + sy * dy;
          const ar = Math.max(0.05, snap.w / Math.max(1, snap.h));
          const diag = snap.w * snap.w + snap.h * snap.h;
          const kProj = (rawW * snap.w + rawH * snap.h) / Math.max(1, diag);
          const minK = Math.max(minW / snap.w, minH / snap.h);
          const maxK = Math.min(maxW / snap.w, maxH / snap.h);
          const k = Math.max(minK, Math.min(maxK, kProj));
          nw = snap.w * k;
          nh = snap.h * k;
          if (Math.abs(nw / Math.max(1, nh) - ar) > 0.02) nh = nw / ar;
          if (dir.includes('w')) nx = snap.x + (snap.w - nw);
          if (dir.includes('n')) ntop = snap.top + (snap.h - nh);
        } else {
          if (dir.includes('e')) nw = Math.max(minW, Math.min(maxW, snap.w + dx));
          if (dir.includes('w')) { nw = Math.max(minW, Math.min(maxW, snap.w - dx)); nx = snap.x + (snap.w - nw); }
          if (dir.includes('s')) nh = Math.max(minH, Math.min(maxH, snap.h + dy));
          if (dir.includes('n')) { nh = Math.max(minH, Math.min(maxH, snap.h - dy)); ntop = snap.top + (snap.h - nh); }
        }

        // Keep resized object gracefully inside page bounds without blocking enlargement up to full page
        if (curObj.kind !== 'image' || curObj.floating) {
          if (nx < 0) nx = 0;
          if (ntop < 0) ntop = 0;
          if (nx + nw > pgW) nx = Math.max(0, pgW - nw);
          if (ntop + nh > pgH) ntop = Math.max(0, pgH - nh);
        }

        curObj.width = +nw.toFixed(1);
        curObj.height = +nh.toFixed(1);
        if (curObj.kind === 'image' && !curObj.floating) {
          // inline flow image skips x/top shift
        } else {
          curObj.x = +nx.toFixed(1);
          if (curObj.top != null) curObj.top = +ntop.toFixed(1);
          else curObj.y = +ntop.toFixed(1);
        }
        curObj.dirty = true;
        scheduleLive();
      };

      const finish = () => {
        if (rafLive) { cancelAnimationFrame(rafLive); rafLive = 0; if (curOpts.onLiveUpdate) curOpts.onLiveUpdate(); }
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', finish, true);
        window.removeEventListener('pointercancel', finish, true);
        if (dir === 'rot' && curOpts.onRotateEnd) curOpts.onRotateEnd();
        if (curOpts.onCommit) curOpts.onCommit();
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', finish, true);
      window.addEventListener('pointercancel', finish, true);
    });
  }

  function wireObjectMoveGesture(el, obj, opts) {
    el._mvMeta = { obj, opts };
    if (el._mvBound) return;
    el._mvBound = true;
    let lpSuppressUntil = 0;
    el.addEventListener('contextmenu', (e) => {
      const meta = el._mvMeta;
      if (!meta || !meta.opts || !meta.opts.onLongPress) return;
      e.preventDefault();
      e.stopPropagation();
      if (meta.opts.onSelect) meta.opts.onSelect();
      meta.opts.onLongPress(meta.obj, el, e.clientX, e.clientY);
    });
    el.addEventListener('click', (e) => {
      if (performance.now() < lpSuppressUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
    el.addEventListener('pointerdown', (e) => {
      if (window.WP_PTR && window.WP_PTR.size > 1) return;
      if (e.target.closest('[data-hdl]') || e.target.isContentEditable) return;
      if (e.button === 2) return;
      const meta = el._mvMeta;
      if (!meta) return;
      const curObj = meta.obj;
      const curOpts = meta.opts || {};
      if (typeof curOpts.shouldDeferToText === 'function' && curOpts.shouldDeferToText(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (curOpts.onSelect) curOpts.onSelect();
      const canMv = !curObj.locked && (typeof curOpts.canMove === 'function' ? curOpts.canMove() : (curOpts.canMove !== false));
      const scale = Math.max(0.15, (curOpts.getScale && curOpts.getScale()) || 1);
      const bounds = (curOpts.getBounds && curOpts.getBounds(curObj)) || { pgW: 2000, pgH: 2000 };
      const sx = e.clientX, sy = e.clientY;
      const x0 = curObj.kind === 'image' && !curObj.floating ? (curObj.offsetX || 0) : (curObj.x || 0);
      const y0 = curObj.kind === 'image' && !curObj.floating ? (curObj.offsetY || 0) : (curObj.top != null ? curObj.top : (curObj.y || 0));
      let moved = false, rafMv = 0, lpFired = false, lockedToastShown = false;
      try { el.setPointerCapture && el.setPointerCapture(e.pointerId); } catch {}

      let lpTimer = 0;
      if (curOpts.onLongPress && e.pointerType !== 'mouse') {
        lpTimer = setTimeout(() => {
          if (moved || (window.WP_PTR && window.WP_PTR.size > 1)) return;
          lpFired = true;
          lpSuppressUntil = performance.now() + 450;
          cleanup();
          try { if (window.vib) window.vib('tap'); } catch {}
          curOpts.onLongPress(curObj, el, sx, sy);
        }, 420);
      } else if (curOpts.onLongPress) {
        lpTimer = setTimeout(() => {
          if (moved || (window.WP_PTR && window.WP_PTR.size > 1)) return;
          lpFired = true;
          lpSuppressUntil = performance.now() + 450;
          cleanup();
          curOpts.onLongPress(curObj, el, sx, sy);
        }, 460);
      }

      const schedMv = () => {
        if (rafMv) return;
        rafMv = requestAnimationFrame(() => {
          rafMv = 0;
          if (curOpts.onLiveUpdate) curOpts.onLiveUpdate();
        });
      };

      const onMove = (ev) => {
        if (lpFired) return;
        if (window.WP_PTR && window.WP_PTR.size > 1) { finish(); return; }
        const distPx = Math.hypot(ev.clientX - sx, ev.clientY - sy);
        if (distPx > 6 && lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
        if (!canMv) {
          if (curObj.locked && distPx > 10 && !lockedToastShown) {
            lockedToastShown = true;
            if (curOpts.onLockedAttempt) curOpts.onLockedAttempt();
          }
          return;
        }
        ev.preventDefault && ev.preventDefault();
        const dx = (ev.clientX - sx) / scale;
        const dy = (ev.clientY - sy) / scale;
        if (distPx > 5) {
          if (!moved && curOpts.onStartDrag) curOpts.onStartDrag();
          moved = true;
        }
        if (!moved) return;
        if (curObj.kind === 'image' && !curObj.floating) {
          curObj.offsetX = +(x0 + dx).toFixed(1);
          curObj.offsetY = +(y0 + dy).toFixed(1);
        } else {
          let nx = +(x0 + dx).toFixed(1);
          let ny = +(y0 + dy).toFixed(1);
          if (curOpts.snapMove) {
            const snapped = curOpts.snapMove(nx, ny, curObj);
            if (snapped) {
              if (snapped.x != null) nx = snapped.x;
              if (snapped.y != null) ny = snapped.y;
            }
          }
          // Predictably keep image within its assigned PDF page bounds (never silently transfer pages)
          const ow = curObj.width || 40, oh = curObj.height || 40;
          const minX = Math.min(0, bounds.pgW - ow);
          const maxX = Math.max(0, bounds.pgW - ow);
          const minY = Math.min(0, bounds.pgH - oh);
          const maxY = Math.max(0, bounds.pgH - oh);
          nx = +Math.max(minX, Math.min(maxX, nx)).toFixed(1);
          ny = +Math.max(minY, Math.min(maxY, ny)).toFixed(1);
          curObj.x = nx;
          if (curObj.top != null) curObj.top = ny;
          else curObj.y = ny;
        }
        curObj.dirty = true;
        schedMv();
      };
      const cleanup = () => {
        if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
        if (rafMv) { cancelAnimationFrame(rafMv); rafMv = 0; }
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', finish, true);
        window.removeEventListener('pointercancel', finish, true);
      };
      const finish = () => {
        cleanup();
        if (lpFired) return;
        if (moved && curOpts.onLiveUpdate) curOpts.onLiveUpdate();
        if (curOpts.onDragEnd) curOpts.onDragEnd(moved);
        if (moved && curOpts.onCommit) curOpts.onCommit();
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', finish, true);
      window.addEventListener('pointercancel', finish, true);
    });
  }

  function openObjectCropSheet(obj, onApply) {
    const src = obj.objectUrl || obj.dataUrl || (obj.bytes ? URL.createObjectURL(new Blob([obj.bytes], { type: obj.mime || 'image/png' })) : '');
    if (!src) return;
    const rev = !obj.objectUrl && !obj.dataUrl;
    const cur = obj.crop ? { ...obj.crop } : { x: 0, y: 0, w: 1, h: 1 };
    const overlay = document.createElement('div');
    overlay.className = 'ovl';
    overlay.id = 'wp-crop-ovl';
    overlay.style.zIndex = 60;
    overlay.innerHTML = `
      <div class="hd"><button class="rd" id="wpc-x">${window.ic('back')}</button><b style="flex:1;text-align:center">Crop Image</b><button class="btn sm" id="wpc-ok">Apply</button></div>
      <div class="cn" style="padding:14px"><div id="wpc-stage" style="position:relative;line-height:0;touch-action:none"><img id="wpc-im" style="max-width:100%;max-height:66vh;display:block;border-radius:4px"><div id="wpc-box" style="position:absolute;border:2px solid #2f6bff;box-shadow:0 0 0 9999px rgba(0,0,0,.55);box-sizing:border-box"></div></div></div>
      <div class="ft"><button class="btn g" id="wpc-reset">Reset to full image</button></div>`;
    document.body.appendChild(overlay);
    const im = overlay.querySelector('#wpc-im');
    const box = overlay.querySelector('#wpc-box');
    const syncBox = () => {
      box.style.left = (cur.x * 100) + '%';
      box.style.top = (cur.y * 100) + '%';
      box.style.width = (cur.w * 100) + '%';
      box.style.height = (cur.h * 100) + '%';
    };
    const dirs = ['nw', 'ne', 'sw', 'se'];
    for (const d of dirs) {
      const h = document.createElement('div');
      h.dataset.cd = d;
      h.style.cssText = `position:absolute;width:22px;height:22px;border-radius:50%;background:#2f6bff;border:2px solid #fff;${d[0] === 'n' ? 'top:-11px;' : 'bottom:-11px;'}${d[1] === 'w' ? 'left:-11px;' : 'right:-11px;'}`;
      box.appendChild(h);
    }
    im.onload = syncBox;
    im.src = src;

    box.addEventListener('pointerdown', (e) => {
      const hd = e.target.closest('[data-cd]');
      if (!hd) return;
      e.preventDefault();
      const d = hd.dataset.cd;
      const r = im.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY;
      const c0 = { ...cur };
      const mv = (ev) => {
        const dx = (ev.clientX - sx) / Math.max(20, r.width);
        const dy = (ev.clientY - sy) / Math.max(20, r.height);
        if (d.includes('w')) {
          const nx = Math.max(0, Math.min(c0.x + c0.w - 0.1, c0.x + dx));
          cur.w = c0.x + c0.w - nx; cur.x = nx;
        }
        if (d.includes('e')) cur.w = Math.max(0.1, Math.min(1 - c0.x, c0.w + dx));
        if (d.includes('n')) {
          const ny = Math.max(0, Math.min(c0.y + c0.h - 0.1, c0.y + dy));
          cur.h = c0.y + c0.h - ny; cur.y = ny;
        }
        if (d.includes('s')) cur.h = Math.max(0.1, Math.min(1 - c0.y, c0.h + dy));
        syncBox();
      };
      const up = () => { window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); };
      window.addEventListener('pointermove', mv, true);
      window.addEventListener('pointerup', up, true);
    });

    const close = () => { overlay.remove(); if (rev) URL.revokeObjectURL(src); };
    overlay.querySelector('#wpc-x').onclick = close;
    overlay.querySelector('#wpc-reset').onclick = () => { cur.x = 0; cur.y = 0; cur.w = 1; cur.h = 1; syncBox(); };
    overlay.querySelector('#wpc-ok').onclick = () => {
      const arOrig = obj.aspect || (obj.width / Math.max(1, obj.height));
      const newAr = arOrig * (cur.w / Math.max(0.05, cur.h));
      obj.crop = (cur.x < 0.01 && cur.y < 0.01 && cur.w > 0.99 && cur.h > 0.99) ? null : { ...cur };
      obj.height = +(obj.width / Math.max(0.1, newAr)).toFixed(1);
      obj.dirty = true;
      close();
      onApply && onApply();
    };
  }

  function paintEditorStrokes(ctx, strokes, scale) {
    if (!strokes || !strokes.length) return;
    for (const o of strokes) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = o.c || '#ff2d55';
      ctx.fillStyle = o.c || '#ff2d55';
      if (o.t === 'pen' || o.t === 'hl') {
        const pts = o.pts || [];
        if (!pts.length) { ctx.restore(); continue; }
        if (o.t === 'hl') { ctx.globalAlpha = 0.35; ctx.lineCap = 'butt'; }
        ctx.lineWidth = (o.lw || 3) * (o.t === 'hl' ? 3.2 : 1) * scale;
        ctx.beginPath();
        ctx.moveTo(pts[0][0] * scale, pts[0][1] * scale);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * scale, pts[i][1] * scale);
        ctx.stroke();
      } else if (o.t === 'rect') {
        ctx.lineWidth = (o.lw || 2.5) * scale;
        ctx.strokeRect(o.x * scale, o.y * scale, o.w * scale, o.h * scale);
      } else if (o.t === 'ell') {
        ctx.lineWidth = (o.lw || 2.5) * scale;
        ctx.beginPath();
        ctx.ellipse((o.x + o.w / 2) * scale, (o.y + o.h / 2) * scale, Math.abs(o.w / 2) * scale, Math.abs(o.h / 2) * scale, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (o.t === 'line' || o.t === 'arrow') {
        ctx.lineWidth = (o.lw || 2.5) * scale;
        ctx.beginPath();
        ctx.moveTo(o.x * scale, o.y * scale);
        ctx.lineTo(o.x2 * scale, o.y2 * scale);
        ctx.stroke();
        if (o.t === 'arrow') {
          const ang = Math.atan2(o.y2 - o.y, o.x2 - o.x);
          const hs = Math.max((o.lw || 2.5) * 4, 12) * scale;
          ctx.beginPath();
          ctx.moveTo(o.x2 * scale, o.y2 * scale);
          ctx.lineTo(o.x2 * scale - hs * Math.cos(ang - 0.45), o.y2 * scale - hs * Math.sin(ang - 0.45));
          ctx.lineTo(o.x2 * scale - hs * Math.cos(ang + 0.45), o.y2 * scale - hs * Math.sin(ang + 0.45));
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  window.EDITOR_OBJECTS = {
    STICKERS,
    getStickerSvg,
    renderTransformedImageToPngBytes,
    renderStickerToPngBytes,
    objectCssTransform,
    appendTransformHandles,
    wireObjectMoveGesture,
    openObjectCropSheet,
    paintEditorStrokes
  };
})();
