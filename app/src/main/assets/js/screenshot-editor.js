/* ============================================================================
 * PixelPage Professional Screenshot & Image Editor (Offline)
 * Backed by Native Kotlin ScreenshotEngine (ML Kit Text Recognition,
 * OpenCV Android Photo.inpaint & warpPerspective, CanHub Image Cropper)
 * + Full-Resolution Canvas2D Rendering & Legacy Browser Fallbacks.
 * ============================================================================ */
(function () {
  'use strict';

  const AND = () => (typeof window.Android === 'object' && window.Android) ? window.Android : null;
  const qs = (sel, root) => (root || document).querySelector(sel);
  const qsa = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  // Bundled offline font families (from assets/fonts/*.ttf + system fallbacks)
  const PRO_FONTS = {
    Sans: "Roboto,'NotoSans','Segoe UI',Helvetica,Arial,sans-serif",
    Carlito: "'Carlito',Roboto,Arial,sans-serif",
    Arimo: "'Arimo',Arial,Helvetica,sans-serif",
    NotoSans: "'NotoSans',Roboto,sans-serif",
    Tinos: "'Tinos',Georgia,'Times New Roman',serif",
    Caladea: "'Caladea',Georgia,serif",
    Gelasio: "'Gelasio',Georgia,serif",
    Cousine: "'Cousine','Roboto Mono','Courier New',monospace",
    Rounded: "'Trebuchet MS',Verdana,sans-serif",
    Impact: "Impact,'Arial Black',sans-serif"
  };

  function resolveFontFam(fam) {
    if (!fam) return 'Sans';
    if (fam === 'Serif') return 'Tinos';
    if (fam === 'Mono') return 'Cousine';
    return PRO_FONTS[fam] ? fam : 'Sans';
  }

  // Merge into global FF so existing helpers (e.g. tsFit) work seamlessly
  if (typeof window.FF === 'object' && window.FF) {
    Object.assign(window.FF, PRO_FONTS);
  } else {
    window.FF = { ...PRO_FONTS };
  }

  const SH_FILTERS = {
    none: { label: 'Original' },
    gray: { label: 'Grayscale' },
    bw: { label: 'B&W' },
    vivid: { label: 'Vivid' },
    warm: { label: 'Warm' },
    cool: { label: 'Cool' },
    sepia: { label: 'Sepia' },
    contrast: { label: 'Punch' },
    fade: { label: 'Fade' },
    invert: { label: 'Invert' }
  };

  const PRO_STICKERS = [
    '⭐', '✅', '❌', '⚠️', '❤️', '👍', '🔥', '💡', '📌', '✔️', '❓', '❗',
    '➡️', '⬅️', '⬆️', '⬇️', '🔴', '🔵', '🟡', '🟢', '⭕', '🎯', '💯', '🎉',
    '🔒', '💬', '🏷️', '📎', '👀', '🚀', '✨', '📍'
  ];

  const PRO_COLS = [
    '#ff2d55', '#ffd60a', '#2f6bff', '#30d158',
    '#ffffff', '#111111', '#ff9f0a', '#bf5af2', '#5ac8fa'
  ];

  const DOCK_TOOLS = [
    ['crop', 'Crop', 'crop'],
    ['pen', 'Draw', 'edit'],
    ['shape', 'Shapes', 'layers'],
    ['text', 'Text', 'type'],
    ['st', 'Stickers', 'spark'],
    ['blur', 'Blur', 'half'],
    ['pixelate', 'Pixelate', 'gridi'],
    ['more', 'More', 'more']
  ];

  const DEFAULT_ADJ = () => ({
    b: 0, c: 0, s: 0, exp: 0, hi: 0, sh: 0, temp: 0, tint: 0, sharp: 0, f: 'none'
  });

  // ---- Inject Screenshot Editor scoped styles (PixelPage dark navy/blue reference palette) ----
  function ensureStyles() {
    if (document.getElementById('pp-shot-styles')) return;
    const st = document.createElement('style');
    st.id = 'pp-shot-styles';
    st.textContent = `
      #shotv {
        background: radial-gradient(560px 320px at 50% -20px, rgba(47, 107, 255, .28), transparent 62%), #040812;
        color: var(--tx);
      }
      :root[data-theme=light] #shotv {
        background: radial-gradient(560px 320px at 50% -20px, rgba(47, 107, 255, .14), transparent 62%), var(--bg);
      }
      .sh-hd {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 12px 8px;
        background: linear-gradient(180deg, rgba(10, 21, 48, .92), rgba(7, 14, 34, .75));
        border-bottom: 1px solid rgba(79, 141, 247, .22);
      }
      :root[data-theme=light] .sh-hd {
        background: var(--c1);
        border-bottom: 1px solid var(--ln);
      }
      .sh-hd .sh-title {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .sh-hd .sh-title b {
        font-size: 14.5px;
        font-weight: 800;
        letter-spacing: -.2px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .sh-hd .sh-title small {
        font-size: 10px;
        color: var(--ac2);
        font-weight: 700;
        letter-spacing: .3px;
      }
      .sh-save-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 9px 15px;
        border-radius: 14px;
        background: linear-gradient(135deg, #2f6bff, #1c4ed8);
        color: #fff;
        font-size: 13px;
        font-weight: 800;
        border: 1px solid rgba(127, 176, 255, .45);
        box-shadow: 0 6px 18px -6px rgba(47, 107, 255, .85);
      }
      .sh-save-btn:active { transform: scale(.96); }
      .sh-stage {
        position: relative;
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
      }
      .sh-stage #scn {
        padding: 6px 8px 6px 46px;
      }
      .sh-zpill {
        position: absolute;
        left: 6px;
        top: 50%;
        transform: translateY(-50%);
        z-index: 6;
        display: flex;
        flex-direction: column;
        align-items: center;
        width: 38px;
        padding: 3px 0;
        gap: 2px;
        background: rgba(11, 19, 42, .9);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(127, 176, 255, .28);
        border-radius: 12px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, .45);
      }
      :root[data-theme=light] .sh-zpill {
        background: rgba(255, 255, 255, .92);
        border-color: var(--ln);
      }
      .sh-zpill button {
        width: 38px;
        height: 32px;
        border-radius: 10px;
        font-size: 17px;
        font-weight: 800;
        color: var(--tx);
        display: grid;
        place-items: center;
      }
      .sh-zpill button:active { background: rgba(47, 107, 255, .25); }
      .sh-zpill b {
        font-size: 10.5px;
        font-weight: 800;
        color: var(--tx);
        padding: 4px 2px;
        cursor: pointer;
        user-select: none;
      }
      .sh-badge-prev {
        position: absolute;
        top: 10px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 7;
        background: rgba(10, 21, 48, .92);
        color: #fff;
        border: 1px solid rgba(127, 176, 255, .45);
        padding: 5px 12px;
        border-radius: 99px;
        font-size: 11px;
        font-weight: 800;
        pointer-events: none;
      }
      .sh-ft {
        padding: 6px 10px calc(10px + var(--sab, 0px));
        background: linear-gradient(180deg, rgba(6, 11, 24, .92), #03060f);
        border-top: 1px solid rgba(79, 141, 247, .22);
      }
      :root[data-theme=light] .sh-ft {
        background: var(--c1);
        border-top: 1px solid var(--ln);
      }
      #sopt {
        max-height: 185px;
        overflow-y: auto;
        margin-bottom: 4px;
      }
      .sh-dock {
        display: grid;
        grid-template-columns: repeat(8, 1fr);
        gap: 3px;
        padding: 3px 0 6px;
      }
      .sh-dock button {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 3px;
        padding: 7px 2px;
        border-radius: 12px;
        font-size: 10px;
        font-weight: 700;
        color: #b7c2da;
        border: 1px solid transparent;
        min-width: 0;
      }
      :root[data-theme=light] .sh-dock button { color: var(--mu); }
      .sh-dock button .ic { width: 19px; height: 19px; }
      .sh-dock button.on {
        background: linear-gradient(180deg, #3370ff, #1f54df);
        color: #fff;
        border-color: rgba(127, 176, 255, .5);
        box-shadow: 0 6px 18px -6px rgba(47, 107, 255, .95);
      }
      .sh-acts {
        display: flex;
        align-items: center;
        gap: 5px;
        padding-top: 2px;
      }
      .sh-act-pill {
        flex: 1;
        min-width: 0;
        height: 38px;
        border-radius: 99px;
        background: rgba(18, 28, 56, .88);
        border: 1px solid rgba(127, 176, 255, .2);
        color: #dce4f5;
        font-size: 10.5px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 3px;
        padding: 0 5px;
        white-space: nowrap;
      }
      :root[data-theme=light] .sh-act-pill {
        background: var(--c2);
        border-color: var(--ln);
        color: var(--tx);
      }
      .sh-act-pill .ic { width: 14px; height: 14px; }
      .sh-act-pill:disabled { opacity: .42; }
      .sh-act-pill.on {
        border-color: #2f6bff;
        background: rgba(47, 107, 255, .22);
        color: #fff;
      }
      .sh-apply-cta {
        flex: 1.42;
        min-width: 0;
        height: 38px;
        border-radius: 99px;
        background: linear-gradient(135deg, #2f6bff, #1c4fd9);
        color: #fff;
        font-size: 11px;
        font-weight: 800;
        border: 1px solid rgba(127, 176, 255, .5);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        padding: 0 8px;
        box-shadow: 0 6px 18px -6px rgba(47, 107, 255, .9);
        white-space: nowrap;
      }
      .sh-apply-cta .ic { width: 16px; height: 16px; }
      .sh-substrip {
        display: flex;
        gap: 5px;
        overflow-x: auto;
        padding: 2px 0 4px;
        scrollbar-width: none;
        align-items: center;
      }
      .sh-substrip::-webkit-scrollbar { display: none; }
      .sh-chip {
        flex: none;
        padding: 6px 11px;
        border-radius: 99px;
        background: rgba(20, 31, 61, .85);
        border: 1px solid rgba(127, 176, 255, .2);
        color: #d6e0f5;
        font-size: 11px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      :root[data-theme=light] .sh-chip {
        background: var(--c2);
        border-color: var(--ln);
        color: var(--tx);
      }
      .sh-chip.on {
        background: var(--ac);
        border-color: var(--ac2);
        color: #fff;
      }
      .sh-more-grid {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 6px;
        padding: 4px 0 2px;
      }
      .sh-more-card {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 4px;
        padding: 9px 4px;
        border-radius: 12px;
        background: rgba(17, 27, 54, .88);
        border: 1px solid rgba(127, 176, 255, .22);
        color: #e4ecff;
        font-size: 10.5px;
        font-weight: 700;
      }
      :root[data-theme=light] .sh-more-card {
        background: var(--c2);
        border-color: var(--ln);
        color: var(--tx);
      }
      .sh-more-card .ic { width: 18px; height: 18px; color: #7fb0ff; }
      .sh-sl-row {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 3px 2px;
      }
      .sh-sl-row span {
        font-size: 10.5px;
        font-weight: 800;
        color: var(--mu);
        min-width: 72px;
      }
      .sh-sl-row b {
        font-size: 11px;
        min-width: 34px;
        text-align: right;
        color: var(--ac2);
      }
      .sh-adj-list {
        max-height: 118px;
        overflow-y: auto;
        padding-right: 4px;
      }
      @media (max-width: 390px) {
        .sh-dock button { font-size: 9px; padding: 6px 1px; }
        .sh-act-pill { font-size: 10px; padding: 0 5px; }
        .sh-apply-cta { font-size: 11px; padding: 0 8px; }
      }
    `;
    document.head.appendChild(st);
  }

  // ---- Native Cache Transfer Helpers (avoids base64 WebView IPC bottlenecks) ----
  let _reqSeq = 1;
  const _ocrPend = new Map();
  const _inpPend = new Map();
  const _warpPend = new Map();
  let _cropperCb = null;

  window.__onShotOcrResult = function (reqId, ok, dataStr) {
    const h = _ocrPend.get(reqId);
    if (!h) return;
    _ocrPend.delete(reqId);
    clearTimeout(h.tm);
    if (!ok) { h.reject(new Error(dataStr || 'OCR failed')); return; }
    try { h.resolve(JSON.parse(dataStr)); } catch (e) { h.reject(e); }
  };
  window.__onShotInpaintDone = function (reqId, ok, urlOrErr) {
    const h = _inpPend.get(reqId);
    if (!h) return;
    _inpPend.delete(reqId);
    clearTimeout(h.tm);
    if (ok) h.resolve(urlOrErr);
    else h.reject(new Error(urlOrErr || 'Inpaint failed'));
  };
  window.__onShotTransformDone = function (reqId, ok, urlOrErr) {
    const h = _warpPend.get(reqId);
    if (!h) return;
    _warpPend.delete(reqId);
    clearTimeout(h.tm);
    if (ok) h.resolve(urlOrErr);
    else h.reject(new Error(urlOrErr || 'Perspective failed'));
  };
  window.__onShotCropperResult = function (ok, urlOrErr) {
    const cb = _cropperCb;
    _cropperCb = null;
    if (cb) cb(ok, urlOrErr);
  };

  async function pushCanvasToShotCache(cv, key, mime = 'image/png', q = 1.0) {
    const and = AND();
    if (!and || !and.shotCacheBegin) return null;
    const blob = await new Promise((res) => cv.toBlob(res, mime, q));
    if (!blob) return null;
    const buf = new Uint8Array(await blob.arrayBuffer());
    and.shotCacheBegin(key);
    const CHUNK = 48 * 1024;
    for (let i = 0; i < buf.length; i += CHUNK) {
      const sub = buf.subarray(i, Math.min(buf.length, i + CHUNK));
      let bin = '';
      for (let j = 0; j < sub.length; j += 8192) {
        bin += String.fromCharCode.apply(null, sub.subarray(j, Math.min(sub.length, j + 8192)));
      }
      and.shotCacheChunk(key, btoa(bin));
    }
    return and.shotCacheFinish(key);
  }

  async function loadImageUrlToCanvas(url) {
    const im = new Image();
    await new Promise((res, rej) => {
      im.onload = res;
      im.onerror = () => rej(new Error('Failed to load processed image'));
      im.src = url;
    });
    const c = document.createElement('canvas');
    c.width = im.naturalWidth || im.width;
    c.height = im.naturalHeight || im.height;
    c.getContext('2d').drawImage(im, 0, 0);
    return c;
  }

  // ---- Pure-Pixel Adjustment + Filter + Unsharp Mask Processor (60fps LUT + Sharpness) ----
  function hasNonTrivialAdj(adj) {
    if (!adj) return false;
    return !!(adj.b || adj.c || adj.s || adj.exp || adj.hi || adj.sh || adj.temp || adj.tint || adj.sharp || (adj.f && adj.f !== 'none'));
  }

  function renderAdjustedCanvas(src, adj, outCanvas) {
    const W = src.width, H = src.height;
    const dst = outCanvas || document.createElement('canvas');
    if (dst.width !== W || dst.height !== H) { dst.width = W; dst.height = H; }
    const ctx = dst.getContext('2d', { willReadFrequently: true });
    if (!hasNonTrivialAdj(adj)) {
      ctx.drawImage(src, 0, 0, W, H);
      return dst;
    }

    ctx.drawImage(src, 0, 0, W, H);
    const imgData = ctx.getImageData(0, 0, W, H);
    const d = imgData.data;
    const n = W * H;

    const filt = adj.f || 'none';
    const bShift = (adj.b || 0) * 2.55;
    const expMul = Math.pow(2, (adj.exp || 0) / 55);
    const cVal = ((adj.c || 0) * 1.25 + (filt === 'contrast' ? 35 : filt === 'fade' ? -18 : filt === 'vivid' ? 12 : 0)) / 100;
    const cFactor = cVal >= 0 ? (1 + cVal * 1.6) : (1 / (1 - cVal * 1.5));
    const satBoost = 1 + ((adj.s || 0) + (filt === 'vivid' ? 48 : filt === 'fade' ? -22 : filt === 'warm' ? 14 : filt === 'cool' ? 8 : 0)) / 100;
    const hiAdj = (adj.hi || 0) / 100;
    const shAdj = (adj.sh || 0) / 100;
    const temp = (adj.temp || 0) + (filt === 'warm' ? 28 : filt === 'cool' ? -28 : 0);
    const tint = adj.tint || 0;
    const rTemp = temp * 0.68 + tint * 0.22;
    const gTemp = -tint * 0.45;
    const bTemp = -temp * 0.68 + tint * 0.22;
    const fadeLift = filt === 'fade' ? 16 : 0;

    // Optional unsharp buffer copy before LUT if sharp > 0
    const sharpAmt = (adj.sharp || 0) / 100;
    let sharpSrc = null;
    if (sharpAmt > 0.01 && W >= 4 && H >= 4) {
      sharpSrc = new Uint8ClampedArray(d);
    }

    const clp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

    for (let i = 0; i < d.length; i += 4) {
      let r = d[i], g = d[i + 1], b = d[i + 2];

      // Exposure + Brightness
      if (expMul !== 1) { r *= expMul; g *= expMul; b *= expMul; }
      if (bShift !== 0) { r += bShift; g += bShift; b += bShift; }

      // Temperature & Tint
      if (temp || tint) { r += rTemp; g += gTemp; b += bTemp; }

      // Shadows & Highlights recovery
      if (hiAdj !== 0 || shAdj !== 0) {
        const lumN = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        if (shAdj !== 0 && lumN < 0.65) {
          const wS = (1 - lumN / 0.65);
          const add = shAdj * 85 * wS * wS;
          r += add; g += add; b += add;
        }
        if (hiAdj !== 0 && lumN > 0.35) {
          const wH = (lumN - 0.35) / 0.65;
          const add = hiAdj * 85 * wH * wH;
          r += add; g += add; b += add;
        }
      }

      // Contrast + Fade lift
      if (cFactor !== 1) {
        r = (r - 128) * cFactor + 128;
        g = (g - 128) * cFactor + 128;
        b = (b - 128) * cFactor + 128;
      }
      if (fadeLift) {
        r = r * 0.92 + fadeLift;
        g = g * 0.92 + fadeLift;
        b = b * 0.92 + fadeLift;
      }

      // Saturation
      if (satBoost !== 1 && filt !== 'gray' && filt !== 'bw') {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = gray + (r - gray) * satBoost;
        g = gray + (g - gray) * satBoost;
        b = gray + (b - gray) * satBoost;
      }

      // Color filter presets
      if (filt === 'gray') {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = g = b = lum;
      } else if (filt === 'bw') {
        let lum = 0.299 * r + 0.587 * g + 0.114 * b;
        // Clean monochrome high-contrast S-curve + crisp black/white threshold
        lum = (lum - 128) * 1.9 + 128;
        const bw = lum >= 132 ? 255 : lum <= 98 ? 0 : Math.round(((lum - 98) / 34) * 255);
        r = g = b = bw;
      } else if (filt === 'sepia') {
        const rr = r * 0.393 + g * 0.769 + b * 0.189;
        const gg = r * 0.349 + g * 0.686 + b * 0.168;
        const bb = r * 0.272 + g * 0.534 + b * 0.131;
        r = rr; g = gg; b = bb;
      } else if (filt === 'invert') {
        r = 255 - r; g = 255 - g; b = 255 - b;
      }

      d[i] = clp(r);
      d[i + 1] = clp(g);
      d[i + 2] = clp(b);
    }

    // 3x3 Unsharp Mask pass on RGB channels
    if (sharpSrc && sharpAmt > 0.01) {
      const copy = new Uint8ClampedArray(d);
      const gain = sharpAmt * 1.35;
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const i = (y * W + x) * 4;
          const up = i - W * 4, dn = i + W * 4, lf = i - 4, rt = i + 4;
          for (let c = 0; c < 3; c++) {
            const blur4 = (copy[up + c] + copy[dn + c] + copy[lf + c] + copy[rt + c]) * 0.25;
            d[i + c] = clp(copy[i + c] + (copy[i + c] - blur4) * gain);
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return dst;
  }

  // ---- Projective Warp Fallback in Pure JS (when OpenCV native not attached / desktop tests) ----
  function solveHomography(srcPts, dstPts) {
    // Compute 3x3 H mapping dst (u,v) -> src (x,y) using Gaussian elimination (8x8)
    const A = [];
    for (let i = 0; i < 4; i++) {
      const [sx, sy] = srcPts[i], [dx, dy] = dstPts[i];
      A.push([dx, dy, 1, 0, 0, 0, -dx * sx, -dy * sx, sx]);
      A.push([0, 0, 0, dx, dy, 1, -dx * sy, -dy * sy, sy]);
    }
    for (let i = 0; i < 8; i++) {
      let piv = i;
      for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
      const tmp = A[i]; A[i] = A[piv]; A[piv] = tmp;
      const div = A[i][i] || 1e-9;
      for (let c = i; c < 9; c++) A[i][c] /= div;
      for (let r = 0; r < 8; r++) {
        if (r === i) continue;
        const f = A[r][i];
        for (let c = i; c < 9; c++) A[r][c] -= f * A[i][c];
      }
    }
    return [A[0][8], A[1][8], A[2][8], A[3][8], A[4][8], A[5][8], A[6][8], A[7][8], 1];
  }

  function jsWarpPerspective(srcCanvas, cornersNorm, outW, outH) {
    const sw = srcCanvas.width, sh = srcCanvas.height;
    const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    const sData = sCtx.getImageData(0, 0, sw, sh).data;
    const dstCanvas = document.createElement('canvas');
    dstCanvas.width = outW; dstCanvas.height = outH;
    const dCtx = dstCanvas.getContext('2d');
    const dImg = dCtx.createImageData(outW, outH);
    const dd = dImg.data;
    const sPts = cornersNorm.map(([nx, ny]) => [nx * (sw - 1), ny * (sh - 1)]);
    const dPts = [[0, 0], [outW - 1, 0], [outW - 1, outH - 1], [0, outH - 1]];
    const H = solveHomography(sPts, dPts);
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const w = H[6] * x + H[7] * y + H[8] || 1e-9;
        const sx = (H[0] * x + H[1] * y + H[2]) / w;
        const sy = (H[3] * x + H[4] * y + H[5]) / w;
        const ix = Math.max(0, Math.min(sw - 1, Math.round(sx)));
        const iy = Math.max(0, Math.min(sh - 1, Math.round(sy)));
        const si = (iy * sw + ix) * 4, di = (y * outW + x) * 4;
        dd[di] = sData[si]; dd[di + 1] = sData[si + 1]; dd[di + 2] = sData[si + 2]; dd[di + 3] = sData[si + 3];
      }
    }
    dCtx.putImageData(dImg, 0, 0);
    return dstCanvas;
  }

  // ---- Geometry helpers for rotated object selection handles ----
  function rotPoint(px, py, cx, cy, rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [cx + (px - cx) * c - (py - cy) * s, cy + (px - cx) * s + (py - cy) * c];
  }

  let _pairSeq = 1;
  function cloneAnnotObjs(objs) {
    const byOrig = new Map();
    const out = (objs || []).map(x => {
      const c = { ...x };
      if (x._ref) c._ref = { ...x._ref };
      if (x._preEdit) c._preEdit = { ...x._preEdit };
      if (x.pts) c.pts = x.pts.map(p => [...p]);
      byOrig.set(x, c);
      return c;
    });
    const byPair = new Map();
    for (const c of out) {
      if (c.t === 'patch' && c._pairId) byPair.set(c._pairId, c);
    }
    for (const c of out) {
      if (c._patch) {
        c._patch = byOrig.get(c._patch) || (c._pairId && byPair.get(c._pairId)) || c._patch;
      }
    }
    return out;
  }

  // ---- Pro Canvas Annotator (handles shapes, blur, pixelate, arrows, stickers, rich text, repair, crop/perspective/lasso) ----
  function createProAnnot(cv, uw, uh, drawBg) {
    const A = {
      cv, uw, uh, bg: drawBg,
      objs: [], sel: null, tool: 'region',
      color: '#ff2d55', fillColor: '', sz: 8, lw: 8 * uw / 900, opacity: 1,
      fam: 'Sans', size: Math.max(16, Math.min(54, Math.round(Math.min(uw, uh) * 0.042))),
      ch: '⭐', hist: [], fut: [], active: true, tmp: null, ex: null,
      shape: 'rect', _dt: 'pen',
      blurStrength: 18, pixSize: 16, blurMode: 'box', pixMode: 'box',
      hideChrome: false, lassoPts: null, perspPts: null,
      cropAspect: 0, // 0 = free
      _selRegion: null
    };

    const g = () => cv.getContext('2d');
    A.k = () => cv.width / A.uw;
    A.snap = () => ({ o: cloneAnnotObjs(A.objs), e: A.ex && A.ex.get() });
    A.push = () => { A.hist.push(A.snap()); if (A.hist.length > 45) A.hist.shift(); A.fut = []; };
    const rs = (s) => {
      A.objs = cloneAnnotObjs(s.o || []);
      if (A.ex) A.ex.set(s.e);
      A.sel = null;
      A._selRegion = null;
      A._tapFlash = null;
      A.draw();
      A.on && A.on();
    };
    A.setSz = v => { A.sz = v; A.lw = v * A.uw / 900; };
    A.undo = () => { if (!A.hist.length) return; A.fut.push(A.snap()); rs(A.hist.pop()); };
    A.redo = () => { if (!A.fut.length) return; A.hist.push(A.snap()); rs(A.fut.pop()); };
    A.delSel = () => {
      if (!A.sel) return;
      A.push();
      const s0 = A.sel;
      const p0 = s0._patch;
      A.objs = A.objs.filter(o => o !== s0 && o !== p0 && (!s0._pairId || o._pairId !== s0._pairId));
      A.sel = null;
      A._selRegion = null;
      A.draw();
      A.on && A.on();
    };

    function measureTextObj(ctx, o, k) {
      const fs = o.size * k;
      const lh = o.lh || 1.22;
      const lsPx = (o.ls || 0) * k;
      const fw = o.wt || (o.b ? 700 : 400);
      ctx.font = `${o.i ? 'italic ' : ''}${fw} ${fs}px ${PRO_FONTS[o.fam] || PRO_FONTS.Sans}`;
      const lines = String(o.str || '').split('\n');
      let maxW = 0;
      for (const line of lines) {
        let lw = 0;
        if (!lsPx) lw = ctx.measureText(line).width;
        else {
          for (let i = 0; i < line.length; i++) {
            lw += ctx.measureText(line[i]).width + (i < line.length - 1 ? lsPx : 0);
          }
        }
        if (lw > maxW) maxW = lw;
      }
      o._w = Math.max(12, maxW / k);
      o._h = Math.max(o.size * 1.1, lines.length * o.size * lh);
      return { fs, lh, lsPx, fw, lines };
    }

    function bb(o) {
      switch (o.t) {
        case 'pen': {
          let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
          o.pts.forEach(p => { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); });
          const m = o.lw * (o.kind === 'marker' ? 1.6 : o.kind === 'brush' ? 1.2 : 0.7);
          return [a - m, b - m, c - a + 2 * m, d - b + 2 * m];
        }
        case 'arrow': case 'darrow': case 'line': case 'dline':
          return [Math.min(o.x, o.x2), Math.min(o.y, o.y2), Math.max(8, Math.abs(o.x2 - o.x)), Math.max(8, Math.abs(o.y2 - o.y))];
        case 'text': {
          const vw = o._w || o.size * 2.5;
          const vh = o._h || o.size * 1.25;
          const al = o.align || 'left';
          const refW = (o._ref && o._ref.w) ? o._ref.w : vw;
          let vx = o.x;
          if (al === 'center') vx = o.x + refW * 0.5 - vw * 0.5;
          else if (al === 'right') vx = o.x + refW - vw;
          return [vx, o.y, vw, vh];
        }
        case 'st':
          return [o.x, o.y, o.s * 1.15, o.s * 1.2];
        default:
          return [o.x, o.y, o.w || 20, o.h || 20];
      }
    }
    A.bb = bb;

    function hit(o, px, py, T) {
      if (o.t === 'pen') {
        const m = o.lw * (o.kind === 'marker' ? 1.5 : 0.7) + T;
        return o.pts.some(p => Math.hypot(p[0] - px, p[1] - py) < m);
      }
      if (o.t === 'arrow' || o.t === 'darrow' || o.t === 'line' || o.t === 'dline') {
        const dx = o.x2 - o.x, dy = o.y2 - o.y, len2 = dx * dx + dy * dy || 1;
        const u = Math.max(0, Math.min(1, ((px - o.x) * dx + (py - o.y) * dy) / len2));
        return Math.hypot(px - (o.x + u * dx), py - (o.y + u * dy)) <= T + o.lw * 0.7;
      }
      const [bx, by, bw, bh] = bb(o);
      let tx = px, ty = py;
      if (o.rot) {
        const cx = bx + bw / 2, cy = by + bh / 2;
        [tx, ty] = rotPoint(px, py, cx, cy, -o.rot * Math.PI / 180);
      }
      return tx >= bx - T && tx <= bx + bw + T && ty >= by - T && ty <= by + bh + T;
    }

    function paintArrowHead(x, tx, ty, angle, hs) {
      x.beginPath();
      x.moveTo(tx, ty);
      x.lineTo(tx - hs * Math.cos(angle - 0.45), ty - hs * Math.sin(angle - 0.45));
      x.lineTo(tx - hs * Math.cos(angle + 0.45), ty - hs * Math.sin(angle + 0.45));
      x.closePath();
      x.fill();
    }

    A.paintObj = (x, o, k) => {
      x.save();
      x.lineCap = 'round';
      x.lineJoin = 'round';
      if (o.op != null && o.op < 1) x.globalAlpha *= Math.max(0.05, o.op);

      if (o.rot && o.t !== 'pen' && o.t !== 'arrow' && o.t !== 'darrow' && o.t !== 'line' && o.t !== 'dline') {
        const [bx, by, bw, bh] = bb(o);
        const cx = (bx + bw / 2) * k, cy = (by + bh / 2) * k;
        x.translate(cx, cy);
        x.rotate(o.rot * Math.PI / 180);
        x.translate(-cx, -cy);
      }

      switch (o.t) {
        case 'pen': {
          const kd = o.kind || (o.hl ? 'marker' : 'pen');
          const p = o.pts;
          if (!p || !p.length) break;
          if (kd === 'blurbrush' || kd === 'pixbrush') {
            // Paint live mosaic / Gaussian blurred region along brush bounds using actual pixels already beneath
            let a = 1e9, b = 1e9, c2 = -1e9, d2 = -1e9;
            p.forEach(pt => { a = Math.min(a, pt[0]); b = Math.min(b, pt[1]); c2 = Math.max(c2, pt[0]); d2 = Math.max(d2, pt[1]); });
            const rad = (o.lw * 1.6);
            const X = Math.max(0, Math.floor((a - rad) * k)), Y = Math.max(0, Math.floor((b - rad) * k));
            const W = Math.min(x.canvas.width - X, Math.ceil((c2 - a + rad * 2) * k));
            const H = Math.min(x.canvas.height - Y, Math.ceil((d2 - b + rad * 2) * k));
            if (W > 2 && H > 2) {
              const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
              const tx = tmp.getContext('2d');
              if (kd === 'pixbrush') {
                const px = Math.max(4, (o.px || 14) * k);
                const sm = document.createElement('canvas');
                sm.width = Math.max(1, Math.round(W / px)); sm.height = Math.max(1, Math.round(H / px));
                sm.getContext('2d').drawImage(x.canvas, X, Y, W, H, 0, 0, sm.width, sm.height);
                tx.imageSmoothingEnabled = false;
                tx.drawImage(sm, 0, 0, sm.width, sm.height, 0, 0, W, H);
              } else {
                const radPx = Math.max(3, (o.px || 14) * k);
                tx.filter = `blur(${radPx}px)`;
                tx.drawImage(x.canvas, X, Y, W, H, 0, 0, W, H);
                tx.filter = 'none';
              }
              // Clip to stroke path so only brushed area blurs/pixelates!
              x.save();
              x.beginPath();
              const pat = x.createPattern(tmp, 'no-repeat');
              x.lineWidth = rad * 2 * k;
              x.lineCap = 'round'; x.lineJoin = 'round';
              x.translate(X, Y);
              x.strokeStyle = pat;
              x.moveTo(p[0][0] * k - X, p[0][1] * k - Y);
              for (let i = 1; i < p.length; i++) x.lineTo(p[i][0] * k - X, p[i][1] * k - Y);
              if (p.length === 1) x.lineTo(p[0][0] * k - X + 0.1, p[0][1] * k - Y);
              x.stroke();
              x.restore();
            }
            break;
          }
          x.strokeStyle = o.c;
          if (kd === 'brush' && p.length > 1) {
            for (let i = 1; i < p.length; i++) {
              x.lineWidth = (o.ws ? o.ws[i] : o.lw * 1.6) * k;
              x.beginPath();
              x.moveTo(p[i - 1][0] * k, p[i - 1][1] * k);
              x.lineTo(p[i][0] * k, p[i][1] * k);
              x.stroke();
            }
            break;
          }
          x.lineWidth = o.lw * k * (kd === 'marker' ? 3 : kd === 'pencil' ? 0.8 : 1);
          if (kd === 'marker') { x.globalAlpha *= 0.42; x.lineCap = 'butt'; }
          if (kd === 'pencil') { x.globalAlpha *= 0.65; }
          x.beginPath();
          x.moveTo(p[0][0] * k, p[0][1] * k);
          for (let i = 1; i < p.length - 1; i++) {
            x.quadraticCurveTo(p[i][0] * k, p[i][1] * k, (p[i][0] + p[i + 1][0]) / 2 * k, (p[i][1] + p[i + 1][1]) / 2 * k);
          }
          if (p.length > 1) x.lineTo(p[p.length - 1][0] * k, p[p.length - 1][1] * k);
          else x.lineTo(p[0][0] * k + 0.01, p[0][1] * k);
          x.stroke();
          break;
        }
        case 'rect': case 'frect': case 'rrect': {
          const rx = o.t === 'rrect' ? Math.min(Math.abs(o.w), Math.abs(o.h)) * 0.18 * k : 0;
          x.beginPath();
          if (rx > 1 && x.roundRect) x.roundRect(o.x * k, o.y * k, o.w * k, o.h * k, rx);
          else x.rect(o.x * k, o.y * k, o.w * k, o.h * k);
          if (o.f || o.t === 'frect') {
            x.fillStyle = o.f || o.c;
            if (o.t === 'frect' && !o.f) x.globalAlpha *= 0.25;
            x.fill();
            x.globalAlpha = o.op != null ? o.op : 1;
          }
          x.strokeStyle = o.c; x.lineWidth = o.lw * k;
          x.stroke();
          break;
        }
        case 'ell':
          x.strokeStyle = o.c; x.lineWidth = o.lw * k;
          x.beginPath();
          x.ellipse((o.x + o.w / 2) * k, (o.y + o.h / 2) * k, Math.abs(o.w / 2) * k, Math.abs(o.h / 2) * k, 0, 0, Math.PI * 2);
          if (o.f) { x.fillStyle = o.f; x.fill(); }
          x.stroke();
          break;
        case 'line': case 'dline': case 'arrow': case 'darrow': {
          x.strokeStyle = o.c; x.fillStyle = o.c; x.lineWidth = o.lw * k;
          if (o.t === 'dline') x.setLineDash([o.lw * 2.5 * k, o.lw * 1.8 * k]);
          x.beginPath(); x.moveTo(o.x * k, o.y * k); x.lineTo(o.x2 * k, o.y2 * k); x.stroke();
          x.setLineDash([]);
          if (o.t === 'arrow' || o.t === 'darrow') {
            const a = Math.atan2(o.y2 - o.y, o.x2 - o.x);
            const hs = Math.max(o.lw * 3.5, A.uw * 0.020) * k;
            paintArrowHead(x, o.x2 * k, o.y2 * k, a, hs);
            if (o.t === 'darrow') paintArrowHead(x, o.x * k, o.y * k, a + Math.PI, hs);
          }
          break;
        }
        case 'text': {
          const { fs, lh, lsPx, fw, lines } = measureTextObj(x, o, k);
          x.textBaseline = 'alphabetic';
          const al = o.align || 'left';
          const refW = (o._ref && o._ref.w) ? o._ref.w : o._w;
          const drawBaseX = al === 'right' ? (o.x + refW) : al === 'center' ? (o.x + refW / 2) : o.x;
          if (o.bg) {
            const bgX = al === 'right' ? (drawBaseX - o._w - o.size * 0.18) : al === 'center' ? (drawBaseX - o._w / 2 - o.size * 0.18) : (o.x - o.size * 0.18);
            x.save();
            if (o.bgOp != null) x.globalAlpha *= o.bgOp;
            x.fillStyle = o.bg;
            if (x.roundRect) {
              x.beginPath();
              x.roundRect(bgX * k, o.y * k, (o._w + o.size * 0.36) * k, o._h * k, Math.max(4, o.size * 0.18 * k));
              x.fill();
            } else {
              x.fillRect(bgX * k, o.y * k, (o._w + o.size * 0.36) * k, o._h * k);
            }
            x.restore();
          }
          x.fillStyle = o.c;
          x.strokeStyle = o.c;
          lines.forEach((line, li) => {
            const baseY = (o.y + o.size * (lh * li + 0.90)) * k;
            let lineW = 0;
            if (!lsPx) lineW = x.measureText(line).width;
            else for (let ci = 0; ci < line.length; ci++) lineW += x.measureText(line[ci]).width + (ci < line.length - 1 ? lsPx : 0);
            let startX = drawBaseX * k;
            if (al === 'center') startX -= lineW * 0.5;
            else if (al === 'right') startX -= lineW;
            if (!lsPx) {
              x.textAlign = 'left';
              x.fillText(line, startX, baseY);
            } else {
              x.textAlign = 'left';
              let cx = startX;
              for (let ci = 0; ci < line.length; ci++) {
                const ch = line[ci];
                x.fillText(ch, cx, baseY);
                cx += x.measureText(ch).width + lsPx;
              }
            }
            if (o.u && line.length) {
              x.lineWidth = Math.max(1, fs * (fw >= 600 ? 0.085 : 0.06));
              const uy = baseY + fs * 0.14;
              x.beginPath(); x.moveTo(startX, uy); x.lineTo(startX + lineW, uy); x.stroke();
            }
          });
          break;
        }
        case 'st':
          x.font = `${o.s * k}px "Noto Color Emoji","Apple Color Emoji","Segoe UI Emoji",sans-serif`;
          x.textBaseline = 'top';
          x.fillText(o.ch, o.x * k, o.y * k);
          break;
        case 'img':
          x.drawImage(o.img, o.x * k, o.y * k, o.w * k, o.h * k);
          break;
        case 'patch': {
          if (o._inpaintCv) { x.drawImage(o._inpaintCv, o.x * k, o.y * k, o.w * k, o.h * k); break; }
          const gr = x.createLinearGradient(0, o.y * k, 0, (o.y + o.h) * k);
          gr.addColorStop(0, o.c || '#ffffff'); gr.addColorStop(1, o.c2 || o.c || '#ffffff');
          x.fillStyle = gr; x.fillRect(o.x * k, o.y * k, o.w * k, o.h * k);
          break;
        }
        case 'blur': {
          // Real mosaic pixelation OR Gaussian Blur inside box
          const X = Math.max(0, o.x * k), Y = Math.max(0, o.y * k);
          const W = Math.min(x.canvas.width - X, o.w * k), H = Math.min(x.canvas.height - Y, o.h * k);
          if (W < 2 || H < 2) break;
          if (o.mode === 'gaussian') {
            const rad = Math.max(2, (o.px || 14) * k);
            const t = document.createElement('canvas'); t.width = Math.max(2, Math.round(W)); t.height = Math.max(2, Math.round(H));
            const tx = t.getContext('2d');
            tx.filter = `blur(${rad}px)`;
            tx.drawImage(x.canvas, X, Y, W, H, 0, 0, t.width, t.height);
            tx.filter = 'none';
            x.drawImage(t, 0, 0, t.width, t.height, X, Y, W, H);
          } else {
            const px = Math.max(4, (o.px || 14) * k), t = document.createElement('canvas');
            t.width = Math.max(1, Math.round(W / px)); t.height = Math.max(1, Math.round(H / px));
            t.getContext('2d').drawImage(x.canvas, X, Y, W, H, 0, 0, t.width, t.height);
            x.imageSmoothingEnabled = false;
            x.drawImage(t, 0, 0, t.width, t.height, X, Y, W, H);
          }
          break;
        }
      }
      x.restore();
    };

    A.paint = (x, k, list) => (list || A.objs).forEach(o => { if (!o._hide) A.paintObj(x, o, k); });

    let raf = 0;
    A.draw = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; A.render(); }); };

    function drawHandle(x, hx, hy, m, fill = '#2f6bff', ring = '#ffffff') {
      x.fillStyle = fill;
      x.beginPath(); x.arc(hx, hy, 6.5 * m, 0, Math.PI * 2); x.fill();
      x.strokeStyle = ring; x.lineWidth = 2 * m; x.stroke();
    }

    A.render = () => {
      const x = g(), k = A.k();
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.clearRect(0, 0, cv.width, cv.height);
      A.bg && A.bg(x, k);
      if (A.hideChrome) {
        if (!SH || !SH._previewBefore) A.paint(x, k);
        return;
      }
      A.paint(x, k);

      const m = (cv.width / Math.max(1, cv.getBoundingClientRect().width)) || 1;

      // Temporary marquee / crop box with 8 handles & thirds grid
      if (A.tmp && A.tmp.w > 2 && A.tmp.h > 2) {
        const t = A.tmp;
        x.save();
        if (A.tool === 'crop') {
          x.fillStyle = 'rgba(2, 6, 18, 0.56)';
          x.fillRect(0, 0, cv.width, t.y * k);
          x.fillRect(0, (t.y + t.h) * k, cv.width, cv.height - (t.y + t.h) * k);
          x.fillRect(0, t.y * k, t.x * k, t.h * k);
          x.fillRect((t.x + t.w) * k, t.y * k, cv.width - (t.x + t.w) * k, t.h * k);
          x.strokeStyle = 'rgba(255,255,255,0.28)';
          x.lineWidth = 1 * m;
          for (let g1 = 1; g1 <= 2; g1++) {
            x.beginPath(); x.moveTo((t.x + t.w * g1 / 3) * k, t.y * k); x.lineTo((t.x + t.w * g1 / 3) * k, (t.y + t.h) * k); x.stroke();
            x.beginPath(); x.moveTo(t.x * k, (t.y + t.h * g1 / 3) * k); x.lineTo((t.x + t.w) * k, (t.y + t.h * g1 / 3) * k); x.stroke();
          }
        } else {
          x.fillStyle = 'rgba(47, 107, 255, 0.16)';
          x.fillRect(t.x * k, t.y * k, t.w * k, t.h * k);
        }
        x.strokeStyle = '#3882ff';
        x.lineWidth = 2 * m;
        x.setLineDash([7 * m, 5 * m]);
        x.strokeRect(t.x * k, t.y * k, t.w * k, t.h * k);
        x.setLineDash([]);
        if (A.tool === 'crop') {
          const pts = [
            [t.x, t.y], [t.x + t.w / 2, t.y], [t.x + t.w, t.y],
            [t.x + t.w, t.y + t.h / 2], [t.x + t.w, t.y + t.h],
            [t.x + t.w / 2, t.y + t.h], [t.x, t.y + t.h], [t.x, t.y + t.h / 2]
          ];
          pts.forEach(([px2, py2]) => drawHandle(x, px2 * k, py2 * k, m));
        }
        x.restore();
      }

      // Straighten thirds grid preview
      if (SH && (SH.tool === 'straighten')) {
        x.save();
        x.strokeStyle = 'rgba(127, 176, 255, 0.35)';
        x.lineWidth = 1 * m;
        for (let i = 1; i <= 3; i++) {
          x.beginPath(); x.moveTo(cv.width * i / 4, 0); x.lineTo(cv.width * i / 4, cv.height); x.stroke();
          x.beginPath(); x.moveTo(0, cv.height * i / 4); x.lineTo(cv.width, cv.height * i / 4); x.stroke();
        }
        x.restore();
      }

      // Freeform lasso contour
      if (A.lassoPts && A.lassoPts.length > 1) {
        x.save();
        x.strokeStyle = '#3882ff';
        x.lineWidth = 2.2 * m;
        x.setLineDash([7 * m, 4 * m]);
        x.fillStyle = 'rgba(47, 107, 255, 0.16)';
        x.beginPath();
        x.moveTo(A.lassoPts[0][0] * k, A.lassoPts[0][1] * k);
        for (let i = 1; i < A.lassoPts.length; i++) x.lineTo(A.lassoPts[i][0] * k, A.lassoPts[i][1] * k);
        if (A.lassoClosed) x.closePath();
        x.fill(); x.stroke();
        x.restore();
      }

      // 4-Corner Perspective / Quad Freeform handles
      if (A.perspPts && A.perspPts.length === 4) {
        x.save();
        const ps = A.perspPts.map(([nx, ny]) => [nx * cv.width, ny * cv.height]);
        x.fillStyle = 'rgba(47, 107, 255, 0.14)';
        x.strokeStyle = '#3882ff';
        x.lineWidth = 2.2 * m;
        x.setLineDash([7 * m, 5 * m]);
        x.beginPath();
        x.moveTo(ps[0][0], ps[0][1]);
        ps.slice(1).forEach(p => x.lineTo(p[0], p[1]));
        x.closePath();
        x.fill(); x.stroke();
        x.setLineDash([]);
        ps.forEach(p => drawHandle(x, p[0], p[1], m * 1.25));
        x.restore();
      }

      // Highlight ONLY the active selected/editing OCR region or selected object
      if (A._tapFlash && A._tapFlash.w > 2 && A._tapFlash.h > 2) {
        const tf = A._tapFlash;
        x.save();
        x.strokeStyle = 'rgba(79, 134, 255, 0.92)';
        x.fillStyle = 'rgba(47, 107, 255, 0.14)';
        x.lineWidth = 1.8 * m;
        x.fillRect(tf.x * k, tf.y * k, tf.w * k, tf.h * k);
        x.strokeRect(tf.x * k, tf.y * k, tf.w * k, tf.h * k);
        x.restore();
      }

      // Reference-style glowing dashed blue selection box + handles (visible in both 'select' AND active 'region' text selection)
      if (A.sel && (A.tool === 'select' || (A.tool === 'region' && A.sel.t === 'text'))) {
        const s = A.sel;
        x.save();
        if (s.t === 'arrow' || s.t === 'darrow' || s.t === 'line' || s.t === 'dline') {
          x.strokeStyle = '#4f86ff'; x.lineWidth = 1.5 * m; x.setLineDash([5 * m, 4 * m]);
          x.beginPath(); x.moveTo(s.x * k, s.y * k); x.lineTo(s.x2 * k, s.y2 * k); x.stroke();
          x.setLineDash([]);
          drawHandle(x, s.x * k, s.y * k, m);
          drawHandle(x, s.x2 * k, s.y2 * k, m);
        } else {
          const [a, b, w, h] = bb(s);
          const cx = (a + w / 2) * k, cy = (b + h / 2) * k;
          if (s.rot) {
            x.translate(cx, cy); x.rotate(s.rot * Math.PI / 180); x.translate(-cx, -cy);
          }
          const pad = 4 * m;
          const x0 = a * k - pad, y0 = b * k - pad, ww = w * k + pad * 2, hh = h * k + pad * 2;
          x.strokeStyle = '#4f86ff'; x.lineWidth = 1.8 * m; x.setLineDash([6 * m, 5 * m]);
          x.strokeRect(x0, y0, ww, hh);
          x.setLineDash([]);
          if (A.tool === 'select') {
            // Rotation stalk + top handle + 8 resize handles
            const rotY = y0 - 24 * m;
            x.beginPath(); x.moveTo(x0 + ww / 2, y0); x.lineTo(x0 + ww / 2, rotY); x.stroke();
            drawHandle(x, x0 + ww / 2, rotY, m, '#30d158', '#ffffff');
            const hs = [
              [x0, y0], [x0 + ww / 2, y0], [x0 + ww, y0],
              [x0 + ww, y0 + hh / 2], [x0 + ww, y0 + hh],
              [x0 + ww / 2, y0 + hh], [x0, y0 + hh], [x0, y0 + hh / 2]
            ];
            hs.forEach(([hx, hy]) => drawHandle(x, hx, hy, m));
          } else {
            // In Edit Existing (OCR) mode, draw subtle corner markers so text remains crisp and unobstructed
            [[x0, y0], [x0 + ww, y0], [x0 + ww, y0 + hh], [x0, y0 + hh]].forEach(([hx, hy]) =>
              drawHandle(x, hx, hy, m * 0.72, '#2f6bff', '#ffffff')
            );
          }
        }
        x.restore();
      }
    };

    const TOUCH_SLOP_PX = 9;
    const LONG_PRESS_MS = 420;
    const capturePtr = id => { try { cv.setPointerCapture(id); } catch (_) { } };
    const pt = e => {
      const r = cv.getBoundingClientRect();
      return [(e.clientX - r.left) * A.uw / Math.max(1, r.width), (e.clientY - r.top) * A.uh / Math.max(1, r.height)];
    };
    const tol = () => 12 * A.uw / Math.max(1, cv.getBoundingClientRect().width);
    let dr = null;

    function cancelPendingDrag() {
      if (!dr) return;
      if (dr.lpTimer) { clearTimeout(dr.lpTimer); dr.lpTimer = null; }
      if (dr.m === 'pen' && dr.o && dr.o.kind !== 'repair') {
        A.objs = A.objs.filter(q => q !== dr.o);
        if (A.hist.length) A.hist.pop();
      }
      dr = null;
      A.tmp = null;
      A.tmpBrush = null;
      A.draw();
    }

    // Allows PanZoom to query at pointerdown whether Annot owns dragging a selected object/handle vs panning the image
    A.shouldOwnPointer = (e) => {
      if (!A.active || !e) return false;
      const t = A.tool;
      if (['pen', 'pencil', 'brush', 'marker', 'hl', 'repair', 'blurbrush', 'pixbrush', 'eraser', 'rect', 'frect', 'rrect', 'ell', 'arrow', 'darrow', 'line', 'dline', 'blur', 'pixelate', 'patch', 'crop', 'lasso', 'persp'].includes(t)) {
        return true;
      }
      const [px, py] = pt(e);
      const T = tol();
      if (t === 'select') {
        if (A.sel) {
          const s = A.sel;
          if (s.t === 'arrow' || s.t === 'darrow' || s.t === 'line' || s.t === 'dline') {
            if (Math.hypot(px - s.x, py - s.y) < T * 2.0 || Math.hypot(px - s.x2, py - s.y2) < T * 2.0) return true;
          } else {
            const [a, b, w, h] = bb(s);
            const cx = a + w / 2, cy = b + h / 2;
            const [lx, ly] = s.rot ? rotPoint(px, py, cx, cy, -s.rot * Math.PI / 180) : [px, py];
            const rotHandleY = b - (24 * A.uw / Math.max(1, cv.getBoundingClientRect().width));
            if (Math.hypot(lx - cx, ly - rotHandleY) < T * 2.0) return true;
            const cPts = [[a + w, b + h], [a + w, b], [a, b + h], [a, b], [a + w, cy], [a, cy], [cx, b + h], [cx, b]];
            if (cPts.some(([hx, hy]) => Math.hypot(lx - hx, ly - hy) < T * 2.0)) return true;
          }
        }
        return !!(A.sel && hit(A.sel, px, py, T));
      }
      if (t === 'region') {
        return !!(A.sel && A.sel.t === 'text' && hit(A.sel, px, py, T * 0.8));
      }
      return false;
    };

    cv.onpointerdown = e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (window.PTR && PTR.size > 1) { cancelPendingDrag(); return; }
      const [px, py] = pt(e), t = A.tool;
      dr = null;
      const T = tol();

      // In Pan mode (A.active === false), allow tap/long-press detection to enter text editing without owning drag/pan
      if (!A.active) {
        const lpTimer = setTimeout(() => {
          if (dr && dr.id === e.pointerId && !dr.moved && dr.maxScr <= TOUCH_SLOP_PX && !(window.PTR && PTR.size > 1)) {
            dr.lpFired = true;
            try { navigator.vibrate && navigator.vibrate(12); } catch (_) { }
            A.onlongpress && A.onlongpress(dr.sx, dr.sy);
          }
        }, LONG_PRESS_MS);
        dr = { m: 'passive', id: e.pointerId, sx: px, sy: py, cX0: e.clientX, cY0: e.clientY, maxScr: 0, moved: 0, lpFired: false, lpTimer };
        return;
      }

      if (t === 'persp' && A.perspPts) {
        capturePtr(e.pointerId);
        let best = -1, bestD = T * 2.5;
        A.perspPts.forEach(([nx, ny], idx) => {
          const d = Math.hypot(nx * A.uw - px, ny * A.uh - py);
          if (d < bestD) { bestD = d; best = idx; }
        });
        if (best >= 0) dr = { m: 'persp', id: e.pointerId, idx: best, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
        return;
      }

      if (t === 'lasso') {
        capturePtr(e.pointerId);
        A.lassoPts = [[px, py]];
        A.lassoClosed = false;
        dr = { m: 'lasso', id: e.pointerId, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
        A.draw();
        return;
      }

      if (t === 'crop') {
        capturePtr(e.pointerId);
        if (A.tmp && A.tmp.w > 4 && A.tmp.h > 4) {
          const r = A.tmp;
          const handles = [
            ['tl', r.x, r.y], ['tm', r.x + r.w / 2, r.y], ['tr', r.x + r.w, r.y],
            ['rm', r.x + r.w, r.y + r.h / 2], ['br', r.x + r.w, r.y + r.h],
            ['bm', r.x + r.w / 2, r.y + r.h], ['bl', r.x, r.y + r.h], ['lm', r.x, r.y + r.h / 2]
          ];
          const hitH = handles.find(([, hx, hy]) => Math.hypot(px - hx, py - hy) <= T * 2.0);
          if (hitH) {
            dr = { m: 'croph', id: e.pointerId, h: hitH[0], r0: { ...r }, sx: px, sy: py, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
            return;
          }
          if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) {
            dr = { m: 'cropmv', id: e.pointerId, r0: { ...r }, sx: px, sy: py, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
            return;
          }
        }
        A.tmp = { x: px, y: py, w: 0, h: 0 };
        dr = { m: 'cropnew', id: e.pointerId, sx: px, sy: py, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
        return;
      }

      if (t === 'select') {
        if (A.sel) {
          const s = A.sel;
          if (s.t === 'arrow' || s.t === 'darrow' || s.t === 'line' || s.t === 'dline') {
            if (Math.hypot(px - s.x, py - s.y) < T * 2.0) { capturePtr(e.pointerId); A.push(); dr = { m: 'end1', id: e.pointerId, o: s, cX0: e.clientX, cY0: e.clientY, maxScr: 0 }; return; }
            if (Math.hypot(px - s.x2, py - s.y2) < T * 2.0) { capturePtr(e.pointerId); A.push(); dr = { m: 'end2', id: e.pointerId, o: s, cX0: e.clientX, cY0: e.clientY, maxScr: 0 }; return; }
          } else {
            const [a, b, w, h] = bb(s);
            const cx = a + w / 2, cy = b + h / 2;
            const [lx, ly] = s.rot ? rotPoint(px, py, cx, cy, -s.rot * Math.PI / 180) : [px, py];
            const rotHandleY = b - (24 * A.uw / Math.max(1, cv.getBoundingClientRect().width));
            if (Math.hypot(lx - cx, ly - rotHandleY) < T * 2.0) {
              capturePtr(e.pointerId);
              A.push();
              dr = { m: 'rot', id: e.pointerId, o: s, cx, cy, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
              return;
            }
            const cPts = [
              ['br', a + w, b + h], ['tr', a + w, b], ['bl', a, b + h], ['tl', a, b],
              ['rm', a + w, cy], ['lm', a, cy], ['bm', cx, b + h], ['tm', cx, b]
            ];
            const hitC = cPts.find(([, hx, hy]) => Math.hypot(lx - hx, ly - hy) < T * 2.0);
            if (hitC) {
              capturePtr(e.pointerId);
              A.push();
              dr = { m: 'rs', id: e.pointerId, o: s, h: hitC[0], b0: [a, b, w, h], sz0: s.size || s.s, lx0: lx, ly0: ly, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
              return;
            }
          }
        }
        const o = [...A.objs].reverse().find(obj => obj.t !== 'patch' && hit(obj, px, py, T));
        const was = o && o === A.sel;
        if (o) {
          capturePtr(e.pointerId);
          A.sel = o;
          A.push();
          const lpTimer = setTimeout(() => {
            if (dr && dr.id === e.pointerId && !dr.moved && dr.maxScr <= TOUCH_SLOP_PX && o.t === 'text') {
              dr.lpFired = true;
              try { navigator.vibrate && navigator.vibrate(12); } catch (_) { }
              A.hist.pop();
              dr = null;
              A.onlongpress && A.onlongpress(px, py);
            }
          }, LONG_PRESS_MS);
          dr = { m: 'mv', id: e.pointerId, lx: px, ly: py, sx: px, sy: py, edit: was && o.t === 'text', moved: 0, cX0: e.clientX, cY0: e.clientY, maxScr: 0, lpTimer, lpFired: false };
          A.draw();
          A.on && A.on();
        } else {
          const hadSel = !!A.sel;
          A.sel = null;
          if (hadSel) { A.draw(); A.on && A.on(); }
          const lpTimer = setTimeout(() => {
            if (dr && dr.id === e.pointerId && !dr.moved && dr.maxScr <= TOUCH_SLOP_PX && !(window.PTR && PTR.size > 1)) {
              dr.lpFired = true;
              try { navigator.vibrate && navigator.vibrate(12); } catch (_) { }
              A.onlongpress && A.onlongpress(dr.sx, dr.sy);
            }
          }, LONG_PRESS_MS);
          dr = { m: 'passive', id: e.pointerId, sx: px, sy: py, cX0: e.clientX, cY0: e.clientY, maxScr: 0, moved: 0, lpTimer, lpFired: false };
        }
        return;
      }

      if (['pen', 'pencil', 'brush', 'marker', 'hl', 'repair', 'blurbrush', 'pixbrush'].includes(t)) {
        capturePtr(e.pointerId);
        const kd = t === 'hl' ? 'marker' : t;
        const o = {
          t: 'pen',
          pts: [[px, py]],
          c: kd === 'repair' ? '#2f6bff' : A.color,
          lw: kd === 'repair' || kd === 'blurbrush' || kd === 'pixbrush' ? Math.max(A.lw * 1.4, A.uw * 0.016) : A.lw,
          kind: kd,
          hl: kd === 'marker',
          op: A.opacity,
          px: kd === 'pixbrush' ? A.pixSize : A.blurStrength
        };
        if (kd === 'brush') o.ws = [A.lw * 1.6];
        if (kd !== 'repair') { A.push(); A.objs.push(o); }
        dr = { m: 'pen', id: e.pointerId, o, lt: performance.now(), lx: px, ly: py, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
        A.draw();
        return;
      }

      if (t === 'eraser') {
        capturePtr(e.pointerId);
        A.push();
        dr = { m: 'er', id: e.pointerId, n: 0, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
        eraseAt(px, py);
        return;
      }

      if (['rect', 'frect', 'rrect', 'ell', 'arrow', 'darrow', 'line', 'dline', 'blur', 'pixelate', 'patch'].includes(t)) {
        capturePtr(e.pointerId);
        A.push();
        let o;
        if (t === 'arrow' || t === 'darrow' || t === 'line' || t === 'dline') {
          o = { t, x: px, y: py, x2: px, y2: py, c: A.color, lw: A.lw, op: A.opacity };
        } else if (t === 'blur' || t === 'pixelate') {
          o = {
            t: 'blur',
            mode: t === 'blur' ? 'gaussian' : 'pixelate',
            x: px, y: py, w: 0, h: 0,
            px: t === 'blur' ? A.blurStrength : A.pixSize
          };
        } else if (t === 'patch') {
          o = { t, x: px, y: py, w: 0, h: 0, c: A.color };
        } else {
          o = { t, x: px, y: py, w: 0, h: 0, c: A.color, f: A.fillColor || '', lw: A.lw, op: A.opacity };
        }
        A.objs.push(o);
        dr = { m: 'shape', id: e.pointerId, o, sx: px, sy: py, cX0: e.clientX, cY0: e.clientY, maxScr: 0 };
        return;
      }

      if (t === 'region') {
        // Priority 1: If an edited/added text object is ALREADY selected and finger touches it -> drag moves it (after slop), tap edits it
        if (A.sel && A.sel.t === 'text' && hit(A.sel, px, py, T * 0.8)) {
          capturePtr(e.pointerId);
          A.push();
          const lpTimer = setTimeout(() => {
            if (dr && dr.id === e.pointerId && !dr.moved && dr.maxScr <= TOUCH_SLOP_PX && !(window.PTR && PTR.size > 1)) {
              dr.lpFired = true;
              try { navigator.vibrate && navigator.vibrate(12); } catch (_) { }
              A.hist.pop();
              dr = null;
              A.onedit && A.onedit(A.sel, false);
            }
          }, LONG_PRESS_MS);
          dr = { m: 'mv', id: e.pointerId, lx: px, ly: py, sx: px, sy: py, edit: true, moved: 0, cX0: e.clientX, cY0: e.clientY, maxScr: 0, lpTimer, lpFired: false };
          return;
        }
        // Otherwise: DO NOT capture pointer so PanZoom can freely handle 1-finger pan (when zoomed) or 2-finger pinch!
        const pz = window.SH && SH.pz;
        const panActive = !!(pz && pz.s > 1.02);
        const lpTimer = setTimeout(() => {
          if (dr && dr.id === e.pointerId && dr.maxScr <= TOUCH_SLOP_PX && !(window.PTR && PTR.size > 1) && !(pz && (pz._panning || pz._pinching))) {
            dr.lpFired = true;
            try { navigator.vibrate && navigator.vibrate(12); } catch (_) { }
            A.onlongpress ? A.onlongpress(dr.sx, dr.sy) : (A.ontap && A.ontap(dr.sx, dr.sy));
          }
        }, LONG_PRESS_MS);
        dr = { m: 'tmp', id: e.pointerId, sx: px, sy: py, cX0: e.clientX, cY0: e.clientY, maxScr: 0, panCapable: panActive, lpTimer, lpFired: false };
        return;
      }

      if (t === 'text') {
        A.push();
        const o = {
          t: 'text', x: px, y: py, str: 'Text',
          size: A.size, c: A.color, fam: A.fam,
          b: 0, wt: 400, i: 0, u: 0, align: 'left',
          lh: 1.22, ls: 0, op: 1, rot: 0
        };
        A.objs.push(o); A.sel = o; A.tool = 'select';
        A.ontool && A.ontool();
        A.draw();
        A.onedit && A.onedit(o, true);
        return;
      }

      if (t === 'st') {
        A.push();
        const s = A.uw * 0.11;
        const o = { t: 'st', x: px - s / 2, y: py - s / 2, s, ch: A.ch, rot: 0, op: 1 };
        A.objs.push(o); A.sel = o; A.tool = 'select';
        A.ontool && A.ontool();
        A.draw();
        A.on && A.on();
        return;
      }
    };

    let drawRaf = 0;
    const schedDraw = () => { if (drawRaf) return; drawRaf = requestAnimationFrame(() => { drawRaf = 0; A.draw(); }); };

    cv.onpointermove = e => {
      if (!dr || e.pointerId !== dr.id) return;
      if (window.PTR && PTR.size > 1) { cancelPendingDrag(); return; }
      const pz = window.SH && SH.pz;
      const scrDist = Math.hypot(e.clientX - dr.cX0, e.clientY - dr.cY0);
      if (scrDist > dr.maxScr) dr.maxScr = scrDist;
      if (dr.maxScr > TOUCH_SLOP_PX && dr.lpTimer) { clearTimeout(dr.lpTimer); dr.lpTimer = null; }

      if (dr.m === 'passive') {
        if (dr.maxScr > TOUCH_SLOP_PX) dr.moved = 1;
        return;
      }

      if (dr.m === 'tmp') {
        // When zoomed in and finger moves beyond slop, hand off to PanZoom cleanly and cancel region tap/box
        if ((pz && (pz._panning || pz._pinching)) || (dr.panCapable && dr.maxScr > TOUCH_SLOP_PX)) {
          cancelPendingDrag();
          return;
        }
        // Require deliberate marquee gesture (>=18 CSS px) at 100% zoom so sloppy taps never spawn boxes
        if (!dr.panCapable && dr.maxScr > 18) {
          const [px, py] = pt(e);
          A.tmp = { x: Math.min(dr.sx, px), y: Math.min(dr.sy, py), w: Math.abs(px - dr.sx), h: Math.abs(py - dr.sy) };
          schedDraw();
        }
        return;
      }

      const [px, py] = pt(e), o = dr.o;

      if (dr.m === 'persp') {
        A.perspPts[dr.idx] = [Math.max(0.01, Math.min(0.99, px / A.uw)), Math.max(0.01, Math.min(0.99, py / A.uh))];
      } else if (dr.m === 'lasso') {
        const lp = A.lassoPts[A.lassoPts.length - 1];
        if (Math.hypot(px - lp[0], py - lp[1]) > 4) A.lassoPts.push([px, py]);
      } else if (dr.m === 'cropnew') {
        let w = Math.abs(px - dr.sx), h = Math.abs(py - dr.sy);
        if (A.cropAspect > 0 && w > 4) h = w / A.cropAspect;
        const x = px < dr.sx ? dr.sx - w : dr.sx;
        const y = py < dr.sy ? dr.sy - h : dr.sy;
        A.tmp = {
          x: Math.max(0, x), y: Math.max(0, y),
          w: Math.min(A.uw - Math.max(0, x), w),
          h: Math.min(A.uh - Math.max(0, y), h)
        };
      } else if (dr.m === 'cropmv') {
        const dx = px - dr.sx, dy = py - dr.sy, r = dr.r0;
        const nx = Math.max(0, Math.min(A.uw - r.w, r.x + dx));
        const ny = Math.max(0, Math.min(A.uh - r.h, r.y + dy));
        A.tmp = { x: nx, y: ny, w: r.w, h: r.h };
      } else if (dr.m === 'croph') {
        const r = { ...dr.r0 }, minS = 24;
        const hnd = dr.h;
        if (hnd.includes('l')) { const nx = Math.max(0, Math.min(r.x + r.w - minS, px)); r.w += r.x - nx; r.x = nx; }
        if (hnd.includes('r')) { r.w = Math.max(minS, Math.min(A.uw - r.x, px - r.x)); }
        if (hnd.includes('t')) { const ny = Math.max(0, Math.min(r.y + r.h - minS, py)); r.h += r.y - ny; r.y = ny; }
        if (hnd.includes('b')) { r.h = Math.max(minS, Math.min(A.uh - r.y, py - r.y)); }
        if (A.cropAspect > 0) r.h = Math.max(minS, Math.min(A.uh - r.y, r.w / A.cropAspect));
        A.tmp = r;
      } else if (dr.m === 'er') {
        eraseAt(px, py);
        return;
      } else if (dr.m === 'pen') {
        o.pts.push([px, py]);
        if (o.ws) {
          const now = performance.now();
          const sp = Math.hypot(px - dr.lx, py - dr.ly) / Math.max(1, now - dr.lt) * (A.uw / 420);
          const f = Math.max(0.35, 1.7 - Math.min(1.4, sp * 1.4));
          const prev = o.ws[o.ws.length - 1];
          o.ws.push(prev * 0.6 + A.lw * f * 0.4);
          dr.lt = now; dr.lx = px; dr.ly = py;
        }
        if (o.kind === 'repair') {
          A.tmpBrush = o;
        }
      } else if (dr.m === 'shape') {
        if (o.t === 'arrow' || o.t === 'darrow' || o.t === 'line' || o.t === 'dline') {
          o.x2 = px; o.y2 = py;
        } else {
          o.x = Math.min(dr.sx, px); o.y = Math.min(dr.sy, py);
          o.w = Math.abs(px - dr.sx); o.h = Math.abs(py - dr.sy);
        }
      } else if (dr.m === 'mv') {
        // Respect screen-space touch slop before moving selected text/object
        if (!dr.moved && dr.maxScr <= TOUCH_SLOP_PX) return;
        const s = A.sel;
        if (!s) return;
        const dx = px - dr.lx, dy = py - dr.ly;
        dr.moved = 1;
        dr.lx = px; dr.ly = py;
        if (s.t === 'pen') s.pts.forEach(p => { p[0] += dx; p[1] += dy; });
        else { s.x += dx; s.y += dy; if (s.x2 != null) { s.x2 += dx; s.y2 += dy; } }
      } else if (dr.m === 'end1') {
        dr.o.x = px; dr.o.y = py;
      } else if (dr.m === 'end2') {
        dr.o.x2 = px; dr.o.y2 = py;
      } else if (dr.m === 'rot') {
        const deg = Math.round(Math.atan2(px - dr.cx, -(py - dr.cy)) * 180 / Math.PI);
        dr.o.rot = deg;
      } else if (dr.m === 'rs') {
        const [a, b, w0, h0] = dr.b0;
        const hnd = dr.h;
        if (o.t === 'text' || o.t === 'st') {
          const factor = Math.max(0.25, Math.hypot(px - a, py - b) / Math.max(12, Math.hypot(dr.lx0 - a, dr.ly0 - b)));
          if (o.t === 'text') o.size = Math.max(6, dr.sz0 * factor);
          else o.s = Math.max(14, dr.sz0 * factor);
        } else if (o.t === 'pen') {
          const f = Math.max(0.15, (px - a) / Math.max(1, w0));
          o.pts = o.pts.map(p => [a + (p[0] - a) * f, b + (p[1] - b) * f]);
        } else {
          if (hnd.includes('r')) o.w = Math.max(12, px - a);
          if (hnd.includes('b')) o.h = Math.max(12, py - b);
          if (hnd.includes('l')) { const nx = Math.min(a + w0 - 12, px); o.x = nx; o.w = (a + w0) - nx; }
          if (hnd.includes('t')) { const ny = Math.min(b + h0 - 12, py); o.y = ny; o.h = (b + h0) - ny; }
        }
      }
      schedDraw();
    };

    function eraseAt(px, py) {
      const r = Math.max(A.lw * 1.3, A.uw * 0.014);
      const n = A.objs.length;
      A.objs = A.objs.filter(o => {
        if (o.t === 'patch') return true;
        if (o.t === 'pen') {
          return !o.pts.some(p => Math.hypot(p[0] - px, p[1] - py) < r + o.lw * (o.kind === 'marker' ? 1.5 : 0.6));
        }
        return !hit(o, px, py, r * 0.5);
      });
      if (A.objs.length !== n && dr) dr.n++;
      A.draw();
    }

    cv.onpointercancel = () => cancelPendingDrag();

    cv.onpointerup = e => {
      if (!dr || e.pointerId !== dr.id) return;
      const d = dr; dr = null;
      if (d.lpTimer) { clearTimeout(d.lpTimer); d.lpTimer = null; }
      const pz = window.SH && SH.pz;
      const vp = cv.closest && cv.closest('.pzvp');
      const scrDist = Math.max(d.maxScr || 0, Math.hypot(e.clientX - d.cX0, e.clientY - d.cY0));
      const recentlyGestured = !!(vp && vp._nc) || !!(pz && (pz._panning || pz._pinching || (performance.now() - (pz._lastGestureEnd || 0) < 180)));

      if (d.m === 'passive') return;
      if (d.m === 'er' && !d.n) { A.hist.pop(); A.draw(); return; }
      if (d.m === 'lasso') {
        A.lassoClosed = true;
        A.onlasso && A.onlasso(A.lassoPts);
        A.draw();
        return;
      }
      if (d.m === 'cropnew' || d.m === 'cropmv' || d.m === 'croph') {
        if (A.tmp && A.tmp.w > 8 && A.tmp.h > 8) A.oncrop && A.oncrop(A.tmp);
        else { A.tmp = null; A.draw(); }
        return;
      }
      if (d.m === 'shape') {
        const o = d.o;
        const sm = (o.t === 'arrow' || o.t === 'darrow' || o.t === 'line' || o.t === 'dline')
          ? Math.hypot(o.x2 - o.x, o.y2 - o.y) < 5 : (o.w < 6 || o.h < 6);
        if (sm) { A.objs = A.objs.filter(q => q !== o); A.hist.pop(); }
        else {
          if (o.t === 'blur') {
            A.sel = o;
          } else {
            A.sel = o; A.tool = 'select'; A.ontool && A.ontool();
          }
        }
        A.draw(); A.on && A.on();
        return;
      }
      if (d.m === 'tmp') {
        const r = A.tmp; A.tmp = null; A.draw();
        if (d.lpFired || recentlyGestured) return;
        const boxW = Math.abs(e.clientX - d.cX0), boxH = Math.abs(e.clientY - d.cY0);
        if (r && !d.panCapable && boxW >= 22 && boxH >= 14 && r.w > 6 && r.h > 6) {
          A.onregion && A.onregion(r, { isManualBox: true });
        } else if (A.tool === 'region' && A.ontap && scrDist <= TOUCH_SLOP_PX) {
          A.ontap(d.sx, d.sy);
        }
        return;
      }
      if (d.m === 'mv') {
        if (d.lpFired) return;
        if (!d.moved) {
          A.hist.pop();
          if (d.edit && A.sel && A.sel.t === 'text' && scrDist <= TOUCH_SLOP_PX) {
            A.onedit && A.onedit(A.sel, false);
          }
        } else {
          A.on && A.on();
        }
      } else if (d.m === 'pen') {
        if (d.o.kind === 'repair' && A.onrepair) {
          A.tmpBrush = null;
          A.onrepair(d.o);
        } else {
          A.on && A.on();
        }
      } else if (d.m === 'rs' || d.m === 'rot' || d.m === 'end1' || d.m === 'end2') {
        A.on && A.on();
      }
      A.draw();
    };

    // Cancel active pointer gestures cleanly when a 2nd finger starts pinch-to-zoom
    const onGlobalDown = ev => {
      if (ev.pointerType === 'touch' && window.PTR && PTR.size > 1) cancelPendingDrag();
    };
    document.addEventListener('pointerdown', onGlobalDown, true);
    A._destroy = () => document.removeEventListener('pointerdown', onGlobalDown, true);

    return A;
  }

  // ---- ML Kit OCR Integration + Gradient Fallback ----
  async function runShotOcr(SH) {
    if (!SH || !SH.base) return;
    const rev = SH._baseRev || 1;
    const tok = ++SH._fullOcrSeq;
    const and = AND();
    const gran = SH.ocrGranularity || 'lines';

    const applyBoxes = (boxes, engine) => {
      if (!window.SH || window.SH !== SH || (SH._baseRev || 1) !== rev || SH._fullOcrSeq !== tok) return;
      SH._ocrResultEngine = engine;
      if (SH.A) {
        SH.A.boxes = boxes;
        if (SH.tool === 'region') SH.A.draw();
      }
      updateOcrStatusBanner(boxes.length, engine);
    };

    // Reuse cached ML Kit payload for the current base image revision
    if (SH._mlkitRes && SH._mlkitRev === rev) {
      const boxes = extractOcrBoxes(SH._mlkitRes, gran);
      applyBoxes(boxes, SH._mlkitRes.engine || 'ML Kit Multi-Pass + OpenCV');
      return;
    }

    if (and && and.shotRecognizeText && and.shotCacheBegin) {
      try {
        updateOcrStatusBanner(-1, 'Scanning text…');
        const key = 'ocr_' + rev + '.jpg';
        const baked = SH.base;
        await pushCanvasToShotCache(baked, key, 'image/jpeg', 0.95);
        const reqId = 'ocr_' + (_reqSeq++);
        const res = await new Promise((resolve, reject) => {
          const tm = setTimeout(() => {
            _ocrPend.delete(reqId);
            if (and.shotCancelOcr) and.shotCancelOcr(reqId);
            reject(new Error('OCR timeout'));
          }, 26000);
          _ocrPend.set(reqId, { resolve, reject, tm });
          and.shotRecognizeText(reqId, key);
        });
        SH._mlkitRes = res;
        SH._mlkitRev = rev;
        const boxes = extractOcrBoxes(res, gran);
        if (boxes.length) {
          applyBoxes(boxes, res.engine || 'ML Kit (Offline)');
          return;
        }
      } catch (_) { }
    }

    // Fallback: existing JS gradient text-line detector + Tesseract whole-page cache
    if (typeof window.detectText === 'function') {
      const baked = window.shGetBake ? window.shGetBake() : SH.base;
      const gBoxes = window.detectText(baked);
      applyBoxes(gBoxes, 'Offline Detector');
      if (typeof window.shWarmFullOcr === 'function') window.shWarmFullOcr(SH, baked, rev);
    }
  }

  function extractOcrBoxes(res, gran) {
    if (!res) return [];
    const list = gran === 'blocks' ? (res.blocks || []) : gran === 'elements' ? (res.elements || []) : (res.lines || []);
    return list
      .filter(it => it && it.text && it.w > 2 && it.h > 2)
      .map(it => ({
        x: it.x, y: it.y, w: it.w, h: it.h,
        text: it.text,
        angle: it.angle || 0,
        fromMlKit: true
      }));
  }

  function updateOcrStatusBanner(count, engine) {
    const el = qs('#sh-ocr-status');
    if (!el) return;
    if (count < 0) el.textContent = engine || 'Indexing screenshot text offline…';
    else if (count === 0) el.textContent = 'Tap text directly, drag a box around text, or tap + Add Text Box.';
    else el.textContent = `${count} text region${count === 1 ? '' : 's'} indexed (${engine}). Tap any text on image to edit.`;
  }

  // ---- OpenCV Background Reconstruction Patch Builder ----
  async function enhancePatchWithOpenCv(patchObj, srcCanvas, method = 'telea', manualMaskCanvas = null) {
    const and = AND();
    if (!and || !and.shotInpaintPatch || !and.shotCacheBegin || !patchObj) return;
    try {
      const x = Math.max(0, Math.floor(patchObj.x));
      const y = Math.max(0, Math.floor(patchObj.y));
      const w = Math.max(6, Math.min(srcCanvas.width - x, Math.ceil(patchObj.w)));
      const h = Math.max(6, Math.min(srcCanvas.height - y, Math.ceil(patchObj.h)));
      const crop = document.createElement('canvas');
      crop.width = w; crop.height = h;
      crop.getContext('2d').drawImage(srcCanvas, x, y, w, h, 0, 0, w, h);

      const id = _reqSeq++;
      const srcKey = `inp_s_${id}.png`;
      await pushCanvasToShotCache(crop, srcKey, 'image/png', 1.0);
      let maskKey = '';
      if (manualMaskCanvas) {
        maskKey = `inp_m_${id}.png`;
        await pushCanvasToShotCache(manualMaskCanvas, maskKey, 'image/png', 1.0);
      }

      const strokeEst = patchObj._strokePx || (h * 0.08);
      const radPx = Math.max(2.4, Math.min(6.2, +(strokeEst * 1.65).toFixed(1)));
      const reqId = 'inp_' + id;
      const url = await new Promise((resolve, reject) => {
        const tm = setTimeout(() => { _inpPend.delete(reqId); reject(new Error('Inpaint timeout')); }, 10000);
        _inpPend.set(reqId, { resolve, reject, tm });
        and.shotInpaintPatch(
          reqId, srcKey, maskKey, method || 'telea',
          radPx,
          patchObj._fgHex || '#111111',
          patchObj.c || '#ffffff',
          patchObj.c2 || patchObj.c || '#ffffff'
        );
      });
      const cvOut = await loadImageUrlToCanvas(url);
      patchObj._inpaintCv = cvOut;
      patchObj._inpaintMethod = method;
      if (window.SH && SH.A) SH.A.draw();
    } catch (_) { /* keep instant JS Jacobi patch fallback cleanly */ }
  }

  // ---- Rich Text Editing Sheet (Part 5, 6, 7) ----
  function openProTextSheet(A, o, isNew) {
    if (!o._draft) {
      o._preEdit = {
        x: o.x, y: o.y, str: o.str, fam: o.fam, size: o.size, wt: o.wt, b: o.b,
        i: o.i, u: o.u, c: o.c, bg: o.bg, op: o.op, lh: o.lh, ls: o.ls, align: o.align,
        patchHide: o._patch ? o._patch._hide : 0
      };
    }
    window.TS = { A, o };
    const ref = o._ref;
    const html = `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <h3 style="flex:1;margin:0">${ref ? 'Edit Existing Text' : 'Text Box'}</h3>
        <button class="rd" style="width:34px;height:34px" data-a="tscx">${window.ic('x')}</button>
      </div>
      ${ref ? '<p class="mu" style="margin:0 0 8px;font-size:11.5px" id="t_note">Matched font style, size &amp; colour. Background reconstructed offline.</p>' : ''}
      <textarea class="in" id="t_s" rows="2" placeholder="Enter replacement text...">${window.esc(o.str || '')}</textarea>
      <div class="r2" style="margin-top:6px">
        <div><label class="f">FONT FAMILY</label>
          <select class="in" id="t_f">${Object.keys(PRO_FONTS).map(f => `<option value="${f}" ${f === o.fam ? 'selected' : ''}>${f}</option>`).join('')}</select>
        </div>
        <div><label class="f">SIZE · ${ref ? '<button class="lnk" data-a="tfit" style="font-size:10px">Fit Width</button>' : ''}</label>
          <input class="in" id="t_z" type="number" step="0.5" min="6" max="300" value="${Math.round((o.size || 24) * 10) / 10}">
        </div>
      </div>
      <div class="r2" style="margin-top:4px">
        <div><label class="f">WEIGHT</label>
          <select class="in" id="t_wt">${[300, 400, 500, 600, 700, 800, 900].map(w => `<option value="${w}" ${(o.wt || (o.b ? 700 : 400)) === w ? 'selected' : ''}>${w === 400 ? '400 Regular' : w === 700 ? '700 Bold' : w}</option>`).join('')}</select>
        </div>
        <div><label class="f">ALIGN</label>
          <div class="chips" style="margin:0;gap:4px">
            <button type="button" class="chip ${(o.align || 'left') === 'left' ? 'on' : ''}" data-a="talign" data-v="left">L</button>
            <button type="button" class="chip ${o.align === 'center' ? 'on' : ''}" data-a="talign" data-v="center">C</button>
            <button type="button" class="chip ${o.align === 'right' ? 'on' : ''}" data-a="talign" data-v="right">R</button>
          </div>
        </div>
      </div>
      <div class="chips" style="margin-top:8px">
        <button type="button" class="chip ${o.b || (o.wt >= 600) ? 'on' : ''}" id="t_b"><b>B</b> Bold</button>
        <button type="button" class="chip ${o.i ? 'on' : ''}" id="t_i"><i>I</i> Italic</button>
        <button type="button" class="chip ${o.u ? 'on' : ''}" id="t_u"><u>U</u> Underline</button>
        <button type="button" class="chip ${o.bg ? 'on' : ''}" id="t_k">Fill Pill</button>
      </div>
      <div class="r2" style="margin-top:6px">
        <div><label class="f">TEXT COLOUR</label><input type="color" id="t_c" value="${o.c || '#ffffff'}"></div>
        <div><label class="f">TEXT BG</label><input type="color" id="t_g" value="${o.bg || '#111827'}"></div>
      </div>
      <div class="sh-sl-row" style="margin-top:6px">
        <span>OPACITY</span>
        <input class="rg" id="t_op" type="range" min="15" max="100" value="${Math.round((o.op != null ? o.op : 1) * 100)}">
        <b id="t_opv">${Math.round((o.op != null ? o.op : 1) * 100)}%</b>
      </div>
      <div class="sh-sl-row">
        <span>LINE GAP</span>
        <input class="rg" id="t_lh" type="range" min="0.8" max="2.2" step="0.05" value="${(o.lh || 1.22).toFixed(2)}">
        <b id="t_lhv">${(o.lh || 1.22).toFixed(2)}</b>
      </div>
      <div class="sh-sl-row">
        <span>CHAR GAP</span>
        <input class="rg" id="t_ls" type="range" min="-2" max="18" step="0.5" value="${o.ls || 0}">
        <b id="t_lsv">${o.ls || 0}px</b>
      </div>
      ${ref && o._patch ? `
      <div style="margin-top:6px">
        <label class="f">BACKGROUND RECONSTRUCTION</label>
        <div class="chips" style="margin:2px 0 0">
          <button type="button" class="chip ${(o._patch._inpaintMethod || 'telea') === 'telea' ? 'on' : ''}" data-a="tinpm" data-m="telea">Telea Inpaint</button>
          <button type="button" class="chip ${o._patch._inpaintMethod === 'ns' ? 'on' : ''}" data-a="tinpm" data-m="ns">Fluid NS</button>
          <button type="button" class="chip" data-a="tinpm" data-m="grad">Gradient</button>
          ${o._ocrArgs ? '<button type="button" class="chip" data-a="tsretry">Re-scan OCR</button>' : ''}
        </div>
      </div>` : ''}
      <div class="acts" style="margin-top:10px">
        <button class="btn g" data-a="tsdel" style="color:#ff6b6b">Delete</button>
        <button class="btn" data-a="tsok">Apply Text</button>
      </div>
    `;
    window.sheet(html);
    const shEl = qs('#sheet');
    if (shEl) shEl.classList.add('low');
  }

  function syncTextLive() {
    const T = window.TS; if (!T) return;
    const { A, o } = T;
    const elS = qs('#t_s'); if (!elS) return;
    o.str = elS.value;
    o.fam = qs('#t_f')?.value || o.fam;
    o.size = +(qs('#t_z')?.value) || o.size;
    o.wt = +(qs('#t_wt')?.value) || (o.b ? 700 : 400);
    o.b = (qs('#t_b')?.classList.contains('on') || o.wt >= 600) ? 1 : 0;
    o.i = qs('#t_i')?.classList.contains('on') ? 1 : 0;
    o.u = qs('#t_u')?.classList.contains('on') ? 1 : 0;
    o.c = qs('#t_c')?.value || o.c;
    o.bg = qs('#t_k')?.classList.contains('on') ? (qs('#t_g')?.value || '#111827') : null;
    o.op = (+(qs('#t_op')?.value || 100)) / 100;
    o.lh = +(qs('#t_lh')?.value || 1.22);
    o.ls = +(qs('#t_ls')?.value || 0);
    if (qs('#t_opv')) qs('#t_opv').textContent = Math.round(o.op * 100) + '%';
    if (qs('#t_lhv')) qs('#t_lhv').textContent = o.lh.toFixed(2);
    if (qs('#t_lsv')) qs('#t_lsv').textContent = o.ls + 'px';
    if (o._patch) o._patch._hide = o.str ? 0 : 1;
    A.draw();
  }

  // ---- Helper: Check neighbor OCR boxes in same column/row for short-text font hints ----
  function neighborSerifVote(A, box) {
    if (!A || !A.boxes || !A.boxes.length || !box) return false;
    const cx = box.x + box.w * 0.5, cy = box.y + box.h * 0.5;
    let votes = 0, n = 0;
    for (const q of A.boxes) {
      if (n >= 4) break;
      const qx = q.x + q.w * 0.5, qy = q.y + q.h * 0.5;
      if (Math.hypot(qx - cx, qy - cy) < 4) continue;
      const sameCol = Math.abs(qx - cx) <= Math.max(40, box.w * 1.8) && Math.abs(q.h - box.h) <= Math.max(8, box.h * 0.5);
      const sameRow = Math.abs(qy - cy) <= Math.max(10, box.h * 0.55) && Math.abs(q.h - box.h) <= Math.max(8, box.h * 0.5);
      if ((sameCol || sameRow) && q._sampledFam === 'Tinos') { votes++; n++; }
      else if (sameCol || sameRow) n++;
    }
    return votes >= 1;
  }

  // ---- Screenshot Region Edit (OCR + OpenCV Inpaint + Smart Style Match) ----
  async function proRegionEdit(A, r, src, k, retryObj) {
    let o, s;
    if (retryObj) {
      o = retryObj;
      s = {
        box: o._ref, bg: (o._patch && o._patch.c) || '#ffffff',
        bg2: (o._patch && o._patch.c2) || '#ffffff', fg: o.c || '#111111',
        ink: 0.25, lineH: o.size * 0.9, lineCount: 1, isBold: !!o.b, weight: o.wt || 400,
        baselineY: o._baselineY || (o._ref.y + o._ref.h * 0.92)
      };
    } else {
      const p = Math.max(2, Math.min(8, r.h * 0.10));
      const R = {
        x: Math.max(0, r.x - p),
        y: Math.max(0, r.y - p),
        w: Math.min(src.width - Math.max(0, r.x - p), r.w + 2 * p),
        h: Math.min(src.height - Math.max(0, r.y - p), r.h + 2 * p),
        _anchor: r.fromMlKit ? { x: r.x, y: r.y, w: r.w, h: r.h } : null
      };
      s = window.sampleRegion(src, k, R, { boxes: A.boxes || [] });
      // Reject manual marquee drags over empty background (no readable ink)
      if (r._requireInk && s.ink < 0.025) {
        window.toast('No text found inside selected box');
        return;
      }
      const lineCount = Math.max(1, s.lineCount || 1);
      const baseLineH = s.lineH || (s.box.h / lineCount);
      const capEst = Math.max(6, Math.min(s.box.h / lineCount, baseLineH) / 0.75);
      const wt = s.weight || (s.isBold ? 700 : 400);
      const bold = wt >= 600 ? 1 : 0;
      const italic = s.isItalic ? 1 : 0;
      const fam = resolveFontFam(s.fam);
      if (r) r._sampledFam = fam;
      const align = s.align || 'left';
      const pp = Math.max(3, Math.min(7, capEst * 0.16));
      const pBox = {
        x: Math.max(0, s.box.x - pp), y: Math.max(0, s.box.y - pp),
        w: Math.min(src.width - Math.max(0, s.box.x - pp), s.box.w + 2 * pp),
        h: Math.min(src.height - Math.max(0, s.box.y - pp), s.box.h + 2 * pp)
      };
      // Instant JS Jacobi patch while OpenCV inpainting completes asynchronously
      const quickPatch = window.buildInpaintPatchCanvas(src, k, pBox, { bg: s.bg, bg2: s.bg2, fg: s.fg });
      const pairId = 'pair_' + (_pairSeq++);
      const patch = {
        t: 'patch', _pairId: pairId, x: pBox.x, y: pBox.y, w: pBox.w, h: pBox.h,
        c: s.bg, c2: s.bg2, _fgHex: s.fg, _strokePx: s.medStrokePx || 2,
        _inpaintCv: quickPatch, _inpaintMethod: 'telea', _hide: 1
      };
      const lh = lineCount > 1 ? Math.max(1.02, Math.min(1.45, (s.box.h / lineCount) / Math.max(6, capEst))) : 1.2;
      const baseY = s.baselineY || (s.box.y + s.box.h * 0.88);
      A.push();
      o = {
        t: 'text', _pairId: pairId, x: s.box.x, y: baseY - capEst * 0.90,
        str: r.text || '', size: capEst, lh, ls: 0, op: 1, u: 0, rot: r.angle || 0,
        c: s.fg, fam, b: bold, wt, i: italic, align,
        _ref: { ...s.box }, _baselineY: baseY, _lineH: s.lineH,
        _src: { c: src, k }, _patch: patch, _draft: 1, _autoStyled: true
      };
      o._ocrArgs = { A, r: s.box, src, k, info: { bg: s.bg, fg: s.fg, size: capEst, bold } };
      A.objs.push(patch, o);
      if (r.text) patch._hide = 0;
      A.sel = o;
      A._tapFlash = { x: s.box.x, y: s.box.y, w: s.box.w, h: s.box.h };
      A.draw();
      openProTextSheet(A, o, false);
      enhancePatchWithOpenCv(patch, src, 'telea');
    }

    // If ML Kit already provided exact text on this box and this isn't a manual retry, fit size/baseline immediately
    if (r.text && !retryObj) {
      fitDetectedTextToRef(o, r.text);
      const ta = qs('#t_s'); if (ta) ta.value = r.text;
      const szEl = qs('#t_z'); if (szEl) szEl.value = Math.round(o.size * 10) / 10;
      syncTextLive();
      const sp = qs('#t_note');
      if (sp) sp.textContent = 'Matched original font, size, colour & alignment. Background reconstructed offline.';
      return;
    }

    const sp = qs('#t_note');
    if (sp) sp.textContent = retryObj ? 'Retrying offline HD OCR…' : 'Reading text offline…';
    const tok = window.SH ? (++SH._ocrTok) : Date.now();
    if (window.SH) SH._tapActive = true;
    const singleLine = (s.lineCount || 1) === 1 && (s.box.w / Math.max(1, s.box.h)) >= 1.6 && s.box.h < Math.max(120, src.height * 0.085);
    let r2 = null;
    try {
      const and = AND();
      if (and && and.shotRecognizeCrop && and.shotCacheBegin) {
        const px0 = Math.max(0, Math.floor(s.box.x * k - 8));
        const py0 = Math.max(0, Math.floor(s.box.y * k - 8));
        const pw = Math.max(8, Math.min(src.width - px0, Math.ceil(s.box.w * k + 16)));
        const ph = Math.max(8, Math.min(src.height - py0, Math.ceil(s.box.h * k + 16)));
        const cCv = document.createElement('canvas'); cCv.width = pw; cCv.height = ph;
        cCv.getContext('2d').drawImage(src, px0, py0, pw, ph, 0, 0, pw, ph);
        const ck = 'crop_ocr_' + _reqSeq + '.png';
        const cid = 'crop_' + (_reqSeq++);
        await pushCanvasToShotCache(cCv, ck, 'image/png', 1.0);
        const t0 = performance.now();
        const cres = await new Promise((resolve, reject) => {
          const tm = setTimeout(() => { _ocrPend.delete(cid); reject(new Error('Crop OCR timeout')); }, 8000);
          _ocrPend.set(cid, { resolve, reject, tm });
          and.shotRecognizeCrop(cid, ck);
        });
        if (cres && cres.text) r2 = { text: cres.text, ms: Math.round(performance.now() - t0) };
      }
    } catch (_) { r2 = null; }
    if (!r2 || !r2.text) {
      try {
        r2 = await window.readText(src, s.box, k, o._ocrArgs.info, {
          singleLine, bypassCache: !!retryObj, rev: SH ? SH._rev : 0, cache: SH && SH._ocrCache
        });
      } finally {
        if (window.SH && SH._ocrTok === tok) SH._tapActive = false;
      }
    } else if (window.SH && SH._ocrTok === tok) {
      SH._tapActive = false;
    }
    const ta = qs('#t_s');
    if (!ta || !window.TS || window.TS.o !== o || (window.SH && SH._ocrTok !== tok)) return;
    if (r2 && r2.text && (!ta.value || retryObj)) {
      fitDetectedTextToRef(o, r2.text);
      const szEl = qs('#t_z'); if (szEl) szEl.value = Math.round(o.size * 10) / 10;
      const lsEl = qs('#t_ls'); if (lsEl) lsEl.value = o.ls || 0;
      ta.value = r2.text;
      syncTextLive();
    }
    if (sp) {
      if (r2 && r2.text) sp.textContent = `Text loaded (${r2.ms ?? 0} ms). Edit, restyle, or delete original text.`;
      else sp.innerHTML = `No text detected here. <button class="lnk" data-a="tsretry">Retry OCR</button> or type replacement text.`;
    }
  }

  function fitDetectedTextToRef(o, text) {
    const lines = String(text).split('\n').filter(l => l.length > 0);
    if (!lines.length) return;
    if (o._autoStyled && o._ref && o._ref.h > 0) {
      const nLines = Math.max(1, lines.length);
      try {
        const mc = document.createElement('canvas').getContext('2d');
        const famKey = resolveFontFam(o.fam);
        o.fam = famKey;
        mc.font = `${o.i ? 'italic ' : ''}${o.wt || (o.b ? 700 : 400)} 100px ${PRO_FONTS[famKey] || PRO_FONTS.Sans}`;

        // Compute exact glyph pixel height & width from Canvas2D TextMetrics at 100px reference size
        const longestLine = lines.reduce((a, b) => (b.length >= a.length ? b : a), lines[0]);
        const refM = mc.measureText(longestLine);
        const refAsc = refM.actualBoundingBoxAscent || 72;
        const refDesc = refM.actualBoundingBoxDescent || 6;
        const refGlyphH = Math.max(40, refAsc + refDesc);
        const targetSingleH = nLines === 1 ? o._ref.h : (o._ref.h / (nLines * 1.18));
        const sizeByH = (targetSingleH / refGlyphH) * 100;

        const longestW = Math.max(...lines.map(l => mc.measureText(l).width), 1);
        const sizeByW = (o._ref.w / longestW) * 100;

        let matchedSize = sizeByH;
        if (sizeByW > 5 && sizeByW < sizeByH * 0.90) {
          // Constrain slightly so replacement starts inside original horizontal span
          matchedSize = Math.max(6, sizeByW * 0.55 + sizeByH * 0.45);
        }
        o.size = +(Math.max(6, Math.min(280, matchedSize))).toFixed(1);

        // Detect wide character tracking on single lines (e.g. spaced headings)
        mc.font = `${o.i ? 'italic ' : ''}${o.wt || (o.b ? 700 : 400)} ${o.size}px ${PRO_FONTS[famKey] || PRO_FONTS.Sans}`;
        const curM = mc.measureText(longestLine);
        const gapCount = Math.max(0, longestLine.length - 1);
        if (nLines === 1 && gapCount >= 2 && curM.width > 8 && o._ref.w > curM.width * 1.14 && o._ref.w < curM.width * 2.1) {
          o.ls = +(Math.min(12, Math.max(0, (o._ref.w - curM.width) / gapCount))).toFixed(1);
        }

        // Baseline-lock: paintObj places line 0 baseline at (o.y + o.size * 0.90); anchor to measured baseline or glyph ascent
        const finalAsc = curM.actualBoundingBoxAscent || (o.size * 0.72);
        o.lh = nLines > 1 ? Math.max(1.02, Math.min(1.42, (o._ref.h / nLines) / Math.max(6, o.size))) : 1.2;
        if (o._baselineY && nLines === 1) {
          const calcTop = o._baselineY - finalAsc;
          // Blend or lock directly to measured baseline if within sane tolerance of ref box top
          o.y = Math.abs(calcTop - o._ref.y) <= Math.max(4, o._ref.h * 0.35) ? (o._baselineY - o.size * 0.90) : (o._ref.y + (finalAsc - o.size * 0.90));
        } else {
          o.y = o._ref.y + (finalAsc - o.size * 0.90);
        }
      } catch (_) {
        const perLineH = o._ref.h / (nLines === 1 ? 0.75 : (nLines * 1.15));
        o.size = +(Math.max(6, perLineH)).toFixed(1);
        o.lh = nLines > 1 ? Math.max(1.02, Math.min(1.4, (o._ref.h / nLines) / Math.max(6, o.size))) : 1.2;
        o.y = o._ref.y - o.size * 0.18;
      }
    }
  }

  // ---- Transform Helpers: Crop, Freeform Lasso, Straighten, Resize, Perspective, Repair Brush ----
  function commitCropRect(r) {
    if (!SH || !r || r.w < 4 || r.h < 4) return;
    const A = SH.A;
    A.push();
    const baked = window.shBake();
    const X = Math.max(0, Math.round(r.x)), Y = Math.max(0, Math.round(r.y));
    const W = Math.max(4, Math.min(baked.width - X, Math.round(r.w)));
    const H = Math.max(4, Math.min(baked.height - Y, Math.round(r.h)));
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    out.getContext('2d').drawImage(baked, X, Y, W, H, 0, 0, W, H);
    applyNewBaseCanvas(out);
  }

  function commitFreeformLasso(pts) {
    if (!SH || !pts || pts.length < 3) { window.toast('Draw a closed shape around the area to keep'); return; }
    const A = SH.A; A.push();
    const baked = window.shBake();
    let x0 = baked.width, y0 = baked.height, x1 = 0, y1 = 0;
    pts.forEach(([x, y]) => {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y);
      x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    });
    const X = Math.max(0, Math.floor(x0)), Y = Math.max(0, Math.floor(y0));
    const W = Math.max(8, Math.min(baked.width - X, Math.ceil(x1 - X)));
    const H = Math.max(8, Math.min(baked.height - Y, Math.ceil(y1 - Y)));
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const ctx = out.getContext('2d');
    ctx.beginPath();
    ctx.moveTo(pts[0][0] - X, pts[0][1] - Y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] - X, pts[i][1] - Y);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(baked, X, Y, W, H, 0, 0, W, H);
    applyNewBaseCanvas(out);
    window.toast('Freeform cutout applied');
  }

  async function commitPerspectiveQuad(ptsNorm) {
    if (!SH || !ptsNorm || ptsNorm.length !== 4) return;
    const A = SH.A; A.push();
    const baked = window.shBake();
    const sw = baked.width, sh = baked.height;
    const p = ptsNorm.map(([nx, ny]) => [nx * sw, ny * sh]);
    const topW = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
    const botW = Math.hypot(p[2][0] - p[3][0], p[2][1] - p[3][1]);
    const lfH = Math.hypot(p[3][0] - p[0][0], p[3][1] - p[0][1]);
    const rtH = Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1]);
    const outW = Math.max(32, Math.min(4096, Math.round(Math.max(topW, botW))));
    const outH = Math.max(32, Math.min(4096, Math.round(Math.max(lfH, rtH))));

    const and = AND();
    let warped = null;
    if (and && and.shotWarpPerspective && and.shotCacheBegin) {
      try {
        const id = _reqSeq++;
        const srcKey = `persp_${id}.png`;
        await pushCanvasToShotCache(baked, srcKey, 'image/png', 1.0);
        const reqId = 'warp_' + id;
        const url = await new Promise((resolve, reject) => {
          const tm = setTimeout(() => { _warpPend.delete(reqId); reject(new Error('Warp timeout')); }, 12000);
          _warpPend.set(reqId, { resolve, reject, tm });
          and.shotWarpPerspective(reqId, srcKey, JSON.stringify(ptsNorm), outW, outH);
        });
        warped = await loadImageUrlToCanvas(url);
      } catch (_) { }
    }
    if (!warped) warped = jsWarpPerspective(baked, ptsNorm, outW, outH);
    applyNewBaseCanvas(warped);
    window.toast('Perspective applied');
  }

  function commitStraighten(deg, autoInscribe) {
    if (!SH) return;
    const A = SH.A; A.push();
    const baked = window.shBake();
    const rad = deg * Math.PI / 180;
    const w = baked.width, h = baked.height;
    let ow = w, oh = h;
    if (autoInscribe && Math.abs(rad) > 0.001) {
      const ca = Math.abs(Math.cos(rad)), sa = Math.abs(Math.sin(rad));
      // Largest axis-aligned inner rectangle sharing aspect ratio inside rotated w x h box
      const wr = w / Math.max(1, h);
      if (w * sa + h * ca > 0) {
        const sc = Math.min(w / (w * ca + h * sa), h / (w * sa + h * ca));
        ow = Math.max(16, Math.round(w * sc * 0.99));
        oh = Math.max(16, Math.round(ow / wr));
      }
    }
    const out = document.createElement('canvas'); out.width = ow; out.height = oh;
    const ctx = out.getContext('2d');
    ctx.translate(ow / 2, oh / 2);
    ctx.rotate(rad);
    ctx.drawImage(baked, -w / 2, -h / 2);
    SH.straightDeg = 0;
    applyNewBaseCanvas(out);
  }

  function commitRotateOrFlip(kind) {
    if (!SH) return;
    const A = SH.A; A.push();
    const c = window.shBake();
    const o = document.createElement('canvas'), x = o.getContext('2d');
    if (kind === 'rot90' || kind === 'rot-90') {
      o.width = c.height; o.height = c.width;
      x.translate(o.width / 2, o.height / 2);
      x.rotate(kind === 'rot90' ? Math.PI / 2 : -Math.PI / 2);
      x.drawImage(c, -c.width / 2, -c.height / 2);
    } else if (kind === 'rot180') {
      o.width = c.width; o.height = c.height;
      x.translate(o.width / 2, o.height / 2);
      x.rotate(Math.PI);
      x.drawImage(c, -c.width / 2, -c.height / 2);
    } else if (kind === 'fliph') {
      o.width = c.width; o.height = c.height;
      x.translate(o.width, 0); x.scale(-1, 1);
      x.drawImage(c, 0, 0);
    } else { // flipv
      o.width = c.width; o.height = c.height;
      x.translate(0, o.height); x.scale(1, -1);
      x.drawImage(c, 0, 0);
    }
    applyNewBaseCanvas(o);
  }

  function commitResize(newW, newH) {
    if (!SH) return;
    const w = Math.max(8, Math.min(6000, Math.round(newW)));
    const h = Math.max(8, Math.min(6000, Math.round(newH)));
    const A = SH.A; A.push();
    const src = window.shBake();
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    applyNewBaseCanvas(out);
    window.toast(`Resized to ${w}×${h}`);
  }

  async function applyRepairBrushStroke(strokeObj) {
    if (!SH || !strokeObj || !strokeObj.pts.length) return;
    const A = SH.A; A.push();
    const baked = window.shBake();
    let a = 1e9, b = 1e9, c2 = -1e9, d2 = -1e9;
    strokeObj.pts.forEach(([x, y]) => { a = Math.min(a, x); b = Math.min(b, y); c2 = Math.max(c2, x); d2 = Math.max(d2, y); });
    const rad = Math.max(12, strokeObj.lw * 1.4);
    const X = Math.max(0, Math.floor(a - rad));
    const Y = Math.max(0, Math.floor(b - rad));
    const W = Math.max(8, Math.min(baked.width - X, Math.ceil(c2 - a + rad * 2)));
    const H = Math.max(8, Math.min(baked.height - Y, Math.ceil(d2 - b + rad * 2)));

    const crop = document.createElement('canvas'); crop.width = W; crop.height = H;
    crop.getContext('2d').drawImage(baked, X, Y, W, H, 0, 0, W, H);
    const maskCv = document.createElement('canvas'); maskCv.width = W; maskCv.height = H;
    const mx = maskCv.getContext('2d');
    mx.strokeStyle = '#ffffff'; mx.fillStyle = '#ffffff';
    mx.lineCap = 'round'; mx.lineJoin = 'round';
    mx.lineWidth = Math.max(4, strokeObj.lw * 0.9);
    mx.beginPath();
    mx.moveTo(strokeObj.pts[0][0] - X, strokeObj.pts[0][1] - Y);
    for (let i = 1; i < strokeObj.pts.length; i++) mx.lineTo(strokeObj.pts[i][0] - X, strokeObj.pts[i][1] - Y);
    if (strokeObj.pts.length === 1) mx.lineTo(strokeObj.pts[0][0] - X + 0.5, strokeObj.pts[0][1] - Y);
    mx.stroke();

    const tmpPatch = { x: X, y: Y, w: W, h: H, c: '#808080', c2: '#808080', _fgHex: '#808080', _inpaintCv: null };
    const and = AND();
    if (and && and.shotInpaintPatch && and.shotCacheBegin) {
      await enhancePatchWithOpenCv(tmpPatch, baked, 'telea', maskCv);
    }
    if (!tmpPatch._inpaintCv) {
      // JS masked IDW fallback
      const sCtx = crop.getContext('2d', { willReadFrequently: true });
      const sImg = sCtx.getImageData(0, 0, W, H), d = sImg.data;
      const mData = mx.getImageData(0, 0, W, H).data;
      const mask = new Uint8Array(W * H), idxs = [];
      for (let i = 0; i < W * H; i++) if (mData[i * 4 + 3] > 64) { mask[i] = 1; idxs.push(i); }
      for (let it = 0; it < 16; it++) {
        for (const i of idxs) {
          const x = i % W, y = (i / W) | 0;
          if (x > 0 && x < W - 1 && y > 0 && y < H - 1) {
            d[i * 4] = (d[(i - 1) * 4] + d[(i + 1) * 4] + d[(i - W) * 4] + d[(i + W) * 4]) >> 2;
            d[i * 4 + 1] = (d[(i - 1) * 4 + 1] + d[(i + 1) * 4 + 1] + d[(i - W) * 4 + 1] + d[(i + W) * 4 + 1]) >> 2;
            d[i * 4 + 2] = (d[(i - 1) * 4 + 2] + d[(i + 1) * 4 + 2] + d[(i - W) * 4 + 2] + d[(i + W) * 4 + 2]) >> 2;
          }
        }
      }
      sCtx.putImageData(sImg, 0, 0);
      tmpPatch._inpaintCv = crop;
    }

    const out = document.createElement('canvas'); out.width = baked.width; out.height = baked.height;
    const oCtx = out.getContext('2d');
    oCtx.drawImage(baked, 0, 0);
    oCtx.drawImage(tmpPatch._inpaintCv, X, Y, W, H);
    applyNewBaseCanvas(out);
    window.toast('Area repaired cleanly');
  }

  function applyNewBaseCanvas(newBase) {
    if (!SH || !newBase) return;
    SH.base = newBase;
    SH.adj = DEFAULT_ADJ();
    SH.straightDeg = 0;
    SH._baseRev = (SH._baseRev || 1) + 1;
    SH._mlkitRev = 0;
    if (SH.A) {
      SH.A.objs = [];
      SH.A.sel = null;
      SH.A.tmp = null;
      SH.A.lassoPts = null;
      SH.A.perspPts = null;
      SH.crop = null;
    }
    window.shBumpRev();
    window.shLayout();
  }

  // ---- Core Upgraded UI + Lifecycle ----
  window.shBumpRev = function () {
    if (!SH) return;
    SH._rev = (SH._rev || 0) + 1;
    SH._bakedRev = 0;
    SH._adjPrevKey = '';
    if (SH._bakedCanvas && SH._bakedCanvas !== SH.base) {
      try { SH._bakedCanvas.width = SH._bakedCanvas.height = 0; } catch (_) { }
    }
    SH._bakedCanvas = null;
    SH._pageWordsRev = 0;
    const dim = qs('#sh-dims');
    if (dim && SH.base) dim.textContent = `${SH.base.width}×${SH.base.height} px`;
  };

  window.shBake = function () {
    if (!SH) return document.createElement('canvas');
    const A = SH.A, b = SH.base;
    const adjReady = renderAdjustedCanvas(b, SH.adj);
    if (SH.straightDeg) {
      const rotC = document.createElement('canvas');
      rotC.width = adjReady.width; rotC.height = adjReady.height;
      const rx = rotC.getContext('2d');
      rx.translate(rotC.width / 2, rotC.height / 2);
      rx.rotate(SH.straightDeg * Math.PI / 180);
      rx.drawImage(adjReady, -adjReady.width / 2, -adjReady.height / 2);
      adjReady.getContext('2d').clearRect(0, 0, adjReady.width, adjReady.height);
      adjReady.getContext('2d').drawImage(rotC, 0, 0);
    }
    if (A) A.paint(adjReady.getContext('2d'), 1);
    return adjReady;
  };

  window.shGetBake = function () {
    if (!SH) return document.createElement('canvas');
    const rev = SH._rev || 1;
    if (SH._bakedCanvas && SH._bakedRev === rev && SH._bakedCanvas.width) return SH._bakedCanvas;
    const c = window.shBake();
    SH._bakedCanvas = c;
    SH._bakedRev = rev;
    return c;
  };

  window.shExport = async function (fmt) {
    const c = window.shBake();
    const f = fmt || 'png';
    const mimeMap = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
    let expCan = c;
    if (f === 'jpg') {
      expCan = document.createElement('canvas');
      expCan.width = c.width; expCan.height = c.height;
      const x = expCan.getContext('2d');
      x.fillStyle = '#ffffff'; x.fillRect(0, 0, expCan.width, expCan.height);
      x.drawImage(c, 0, 0);
    }
    const blob = await window.blobOf(expCan, mimeMap[f] || 'image/png', f === 'png' ? 1 : 0.96);
    const name = `${SH.name}-edited-${window.stamp()}.${f}`;
    window.hrec(name, 'Screenshot Editor', blob.size);
    return [name, blob];
  };

  window.shLayout = function () {
    if (!SH) return;
    const cn = qs('#scn'), cv = qs('#shc'), b = SH.base;
    if (!cn || !cv || !b) return;
    const asp = b.width / b.height;
    const cw = Math.max(120, cn.clientWidth - 54 || (innerWidth - 58));
    const ch = Math.max(160, cn.clientHeight - 16 || (innerHeight - 280));
    const w = Math.min(cw, ch * asp);
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    const shw = qs('#shw');
    shw.style.width = w + 'px';
    shw.style.height = (w / asp) + 'px';
    cv.style.width = w + 'px';
    cv.style.height = (w / asp) + 'px';
    cv.width = Math.min(b.width, 4096, Math.round(w * dpr * (SH.q || 1)));
    cv.height = Math.round(cv.width / asp);

    const drawBg = (x) => {
      if (!SH) return;
      const src = SH._previewBefore ? SH.origBase : SH.base;
      let imgSrc = src;
      if (!SH._previewBefore && (hasNonTrivialAdj(SH.adj) || SH.straightDeg)) {
        const adjSig = JSON.stringify(SH.adj) + ':' + SH._rev;
        if (!SH._adjPrevCv || SH._adjPrevSig !== adjSig || SH._adjPrevCv.width !== cv.width) {
          const tmp = document.createElement('canvas');
          tmp.width = cv.width; tmp.height = cv.height;
          tmp.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
          SH._adjPrevCv = renderAdjustedCanvas(tmp, SH.adj);
          SH._adjPrevSig = adjSig;
        }
        imgSrc = SH._adjPrevCv;
      }
      x.save();
      if (!SH._previewBefore && SH.straightDeg) {
        x.translate(cv.width / 2, cv.height / 2);
        x.rotate(SH.straightDeg * Math.PI / 180);
        x.translate(-cv.width / 2, -cv.height / 2);
      }
      x.drawImage(imgSrc, 0, 0, cv.width, cv.height);
      x.restore();
    };

    if (!SH.A) {
      const A = createProAnnot(cv, b.width, b.height, drawBg);
      A.ex = {
        get: () => ({ base: SH.base, adj: { ...SH.adj }, straightDeg: SH.straightDeg || 0 }),
        set: s => {
          SH.base = s.base;
          SH.adj = { ...(s.adj || DEFAULT_ADJ()) };
          SH.straightDeg = s.straightDeg || 0;
          SH._baseRev = (SH._baseRev || 1) + 1;
          SH._mlkitRev = 0;
          window.shBumpRev();
          window.shLayout();
        }
      };
      A.onedit = (o, n) => openProTextSheet(A, o, n);
      A.onregion = (r, meta) => {
        if (meta && meta.isManualBox) r = { ...r, _requireInk: true };
        proRegionEdit(A, r, window.shGetBake(), 1);
      };
      A.onrepair = st => applyRepairBrushStroke(st);

      function isPointInRotRect(px, py, rx, ry, rw, rh, rotDeg, tolX, tolY) {
        let tx = px, ty = py;
        if (rotDeg) {
          const cx = rx + rw * 0.5, cy = ry + rh * 0.5;
          [tx, ty] = rotPoint(px, py, cx, cy, -rotDeg * Math.PI / 180);
        }
        return tx >= rx - tolX && tx <= rx + rw + tolX && ty >= ry - tolY && ty <= ry + rh + tolY;
      }

      function boxSupersededByPatch(q, objs) {
        const qa = Math.max(1, q.w * q.h);
        const qcx = q.x + q.w * 0.5, qcy = q.y + q.h * 0.5;
        for (const o of objs) {
          if (o._hide) continue;
          const ref = (o.t === 'text' && !o._draft && o._ref) ? o._ref : (o.t === 'patch' ? o : null);
          if (!ref) continue;
          const ix = Math.max(0, Math.min(q.x + q.w, ref.x + ref.w) - Math.max(q.x, ref.x));
          const iy = Math.max(0, Math.min(q.y + q.h, ref.y + ref.h) - Math.max(q.y, ref.y));
          const inter = ix * iy;
          if (inter <= 0) continue;
          const ra = Math.max(1, ref.w * ref.h);
          if (inter / Math.min(qa, ra) >= 0.52) return true;
          if (qcx >= ref.x && qcx <= ref.x + ref.w && qcy >= ref.y && qcy <= ref.y + ref.h && inter / qa >= 0.45) return true;
        }
        return false;
      }

      function findBestOcrHit(boxes, px, py) {
        const avail = (boxes || []).filter(q => !boxSupersededByPatch(q, A.objs));
        if (!avail.length) return null;
        // Tier 1: Strict interior hits (never pick adjacent row outside tap if point is strictly inside a box)
        const strict = avail.filter(q => isPointInRotRect(px, py, q.x, q.y, q.w, q.h, q.angle, 0, 0));
        if (strict.length) {
          strict.sort((a, b2) => {
            const ayDist = Math.abs(py - (a.y + a.h * 0.5)) / Math.max(4, a.h);
            const byDist = Math.abs(py - (b2.y + b2.h * 0.5)) / Math.max(4, b2.h);
            if (Math.abs(ayDist - byDist) > 0.14) return ayDist - byDist;
            const da = Math.hypot((a.x + a.w * 0.5) - px, (a.y + a.h * 0.5) - py);
            const db = Math.hypot((b2.x + b2.w * 0.5) - px, (b2.y + b2.h * 0.5) - py);
            if (Math.abs(da - db) > 8) return da - db;
            return (a.w * a.h) - (b2.w * b2.h);
          });
          return strict[0];
        }
        // Tier 2: Tight boundary margin (at most 5px vertically so adjacent table rows never cross-trigger)
        const near = avail.filter(q => {
          const tolX = Math.max(3, Math.min(8, q.h * 0.16));
          const tolY = Math.max(2, Math.min(5, q.h * 0.14));
          return isPointInRotRect(px, py, q.x, q.y, q.w, q.h, q.angle, tolX, tolY);
        });
        if (!near.length) return null;
        const rectDist = (q) => {
          const dx = Math.max(q.x - px, 0, px - (q.x + q.w));
          const dy = Math.max(q.y - py, 0, py - (q.y + q.h));
          return Math.hypot(dx, dy);
        };
        near.sort((a, b2) => {
          const dDiff = rectDist(a) - rectDist(b2);
          if (Math.abs(dDiff) > 1.5) return dDiff;
          return (a.w * a.h) - (b2.w * b2.h);
        });
        return near[0];
      }

      A.ontap = (px, py) => {
        // 1. Check existing editable text objects first (by accurate visual bounds, or original _ref span)
        const textObjs = [...A.objs].reverse().filter(o => o.t === 'text' && !o._draft && !o._hide);
        let ex = textObjs.find(o => {
          const [bx, by, bw, bh] = A.bb(o);
          const tolM = Math.min(8, Math.max(3, bh * 0.14));
          return isPointInRotRect(px, py, bx, by, bw, bh, o.rot, tolM, tolM);
        });
        if (!ex) {
          ex = textObjs.find(o => o._ref && isPointInRotRect(px, py, o._ref.x, o._ref.y, o._ref.w, o._ref.h, o.rot, 2, 2));
        }
        if (ex) {
          A.sel = ex;
          A._tapFlash = null;
          A.draw();
          window.shui();
          openProTextSheet(A, ex, false);
          return;
        }

        // 2. Match exact OCR region under tap
        const hitBox = findBestOcrHit(A.boxes, px, py);
        if (hitBox) {
          A._tapFlash = { x: hitBox.x, y: hitBox.y, w: hitBox.w, h: hitBox.h };
          A.draw();
          proRegionEdit(A, hitBox, window.shGetBake(), 1);
          return;
        }

        // 3. Empty space tap: cleanly clear any selection & never randomly select nearby text
        if (A.sel || A._tapFlash) {
          A.sel = null;
          A._tapFlash = null;
          A.draw();
          window.shui();
        }
      };

      A.onlongpress = async (px, py) => {
        if (!SH) return;
        if (SH.tool !== 'region' || SH.cat !== 'text') {
          SH.cat = 'text';
          SH.tool = 'region';
          A.tool = 'region';
          A.active = true;
          window.shui();
          await runShotOcr(SH);
        }
        A.ontap && A.ontap(px, py);
      };

      A.on = () => {
        if (!SH) return;
        window.shBumpRev();
        syncUndoRedoButtons();
        if (SH.tool === 'region') runShotOcr(SH);
      };
      A.oncrop = r => { SH.crop = r; window.shui(); };
      A.onlasso = () => { window.shui(); };
      A.ontool = () => { SH.cat = 'select'; SH.tool = 'move'; window.shui(); };
      SH.A = A;
    }
    SH.A.cv = cv; SH.A.uw = b.width; SH.A.uh = b.height;
    SH.A.bg = drawBg;
    if (SH.tool === 'region') runShotOcr(SH);

    if (!SH.pz) {
      SH.pz = window.PanZoom(cn, shw, {
        W: w, H: w / asp,
        panOne: e => {
          if (SH.tool === 'pan') return true;
          if (SH.tool === 'region') {
            if (SH.A && SH.A.shouldOwnPointer && SH.A.shouldOwnPointer(e)) return false;
            return !!(SH.pz && SH.pz.s > 1.02);
          }
          if (SH.tool === 'move' && SH.A && SH.A.tool === 'select') {
            if (SH.A.shouldOwnPointer && SH.A.shouldOwnPointer(e)) return false;
            return !!(SH.pz && SH.pz.s > 1.02);
          }
          return false;
        },
        dbl: () => SH.tool === 'pan',
        onChange: Z => { const z = qs('#zv'); if (z) z.textContent = Math.round(Z.s * 100) + '%'; },
        onSettle: s => {
          const q = Math.min(4, Math.max(1, s));
          if (SH && Math.abs(q - (SH.q || 1)) > 0.3) { SH.q = q; window.shLayout(); }
        }
      });
    } else {
      SH.pz.setSize(w, w / asp);
    }
    SH.A.draw();
    window.shui();
    syncUndoRedoButtons();
  };

  function syncUndoRedoButtons() {
    if (!SH || !SH.A) return;
    const canUndo = SH.A.hist.length > 0;
    const canRedo = SH.A.fut.length > 0;
    qsa('#shotv [data-a="aundo"]').forEach(el => { el.disabled = !canUndo; el.style.opacity = canUndo ? '1' : '.38'; });
    qsa('#shotv [data-a="aredo"]').forEach(el => { el.disabled = !canRedo; el.style.opacity = canRedo ? '1' : '.38'; });
    const dim = qs('#sh-dims');
    if (dim && SH.base) dim.textContent = `${SH.base.width}×${SH.base.height} px`;
  }

  window.shui = function () {
    if (!SH || !SH.A) return;
    const A = SH.A;
    const cat = SH.cat || 'text';
    const dock = qs('#stb');
    if (dock) {
      dock.innerHTML = DOCK_TOOLS.map(d =>
        `<button data-a="sht" data-t="${d[0]}" class="${cat === d[0] ? 'on' : ''}">${window.ic(d[2])}${d[1]}</button>`
      ).join('');
    }
    const opt = qs('#sopt');
    if (!opt) return;
    let h = '';
    const t = SH.tool;

    if (cat === 'crop') {
      const m = SH.cropMode || 'rect';
      const asp = A.cropAspect || 0;
      const aspPills = [
        [0, 'Free'], [-1, 'Orig'], [1, '1:1'], [4 / 3, '4:3'], [16 / 9, '16:9'], [3 / 4, '3:4'], [9 / 16, '9:16']
      ].map(([v, lbl]) => {
        const val = v < 0 ? +(SH.base.width / SH.base.height).toFixed(4) : v;
        const on = v === 0 ? asp === 0 : Math.abs(asp - val) < 0.01;
        return `<button class="sh-chip ${on ? 'on' : ''}" data-a="shasp" data-v="${val}">${lbl}</button>`;
      }).join('');
      h = `<div class="sh-substrip">
        <button class="sh-chip ${m === 'rect' ? 'on' : ''}" data-a="shcmode" data-m="rect">Rect Crop</button>
        <button class="sh-chip ${m === 'lasso' ? 'on' : ''}" data-a="shcmode" data-m="lasso">Freeform Lasso</button>
        <button class="sh-chip ${m === 'persp' ? 'on' : ''}" data-a="shcmode" data-m="persp">Quad Crop</button>
        <button class="sh-chip" data-a="shcropfull">Full Frame</button>
        ${AND() && AND().shotOpenCropper ? '<button class="sh-chip" data-a="shcanhub">Native Cropper</button>' : ''}
        <button class="sh-chip" data-a="shrot" data-r="rot90">↻ 90°</button>
        <button class="sh-chip" data-a="shrot" data-r="fliph">⇄ Flip H</button>
        <button class="sh-chip" data-a="shrot" data-r="flipv">⇅ Flip V</button>
      </div>`;
      if (m === 'rect') {
        h += `<div class="sh-substrip">${aspPills}</div>`;
      } else if (m === 'lasso') {
        h += `<p class="mu" style="margin:2px 4px;font-size:11px">Draw around any shape to extract it, then tap <b>Apply Changes</b>.</p>`;
      } else if (m === 'persp') {
        h += `<p class="mu" style="margin:2px 4px;font-size:11px">Drag the 4 corner handles to isolate &amp; flatten any angled area, then tap <b>Apply Changes</b>.</p>`;
      }
    } else if (cat === 'pen') {
      const dt = t;
      const dTools = [
        ['pen', 'Pen'], ['pencil', 'Pencil'], ['brush', 'Brush'],
        ['marker', 'Marker'], ['hl', 'Highlighter'], ['repair', 'Repair BG'], ['eraser', 'Eraser']
      ];
      h = `<div class="sh-substrip">${dTools.map(([id, lb]) =>
        `<button class="sh-chip ${dt === id ? 'on' : ''}" data-a="shdt" data-t="${id}">${lb}</button>`
      ).join('')}</div>`;
      if (dt === 'repair') {
        h += `<p class="mu" style="margin:2px 4px;font-size:11px">Brush over unwanted marks/text residue to rebuild background via OpenCV Inpaint.</p>`;
      } else if (dt === 'eraser') {
        h += `<p class="mu" style="margin:2px 4px;font-size:11px">Drag over any drawing stroke or annotation to erase it.</p>`;
      } else {
        h += `<div class="sw8">${PRO_COLS.map(c => `<i data-a="col" data-c="${c}" class="${A.color === c ? 'on' : ''}" style="background:${c}"></i>`).join('')}<input type="color" id="cc" value="${A.color}"></div>`;
      }
      h += `<div class="sh-sl-row"><span>BRUSH SIZE</span><input class="rg" id="aw" type="range" min="1" max="42" value="${A.sz}"><b id="dsv">${A.sz}</b></div>`;
    } else if (cat === 'shape') {
      const shps = [
        ['rect', 'Box'], ['frect', 'Filled'], ['rrect', 'Rounded'], ['ell', 'Circle'],
        ['arrow', 'Arrow'], ['darrow', '2-Arrow'], ['line', 'Line'], ['dline', 'Dashed']
      ];
      h = `<div class="sh-substrip">${shps.map(([id, lb]) =>
        `<button class="sh-chip ${A.shape === id ? 'on' : ''}" data-a="shp" data-s="${id}">${lb}</button>`
      ).join('')}</div>
      <div class="sw8">${PRO_COLS.map(c => `<i data-a="col" data-c="${c}" class="${A.color === c ? 'on' : ''}" style="background:${c}"></i>`).join('')}<input type="color" id="cc" value="${A.color}"></div>
      <div class="sh-sl-row"><span>STROKE</span><input class="rg" id="aw" type="range" min="1" max="36" value="${A.sz}"><b id="dsv">${A.sz}</b></div>`;
    } else if (cat === 'text') {
      const gran = SH.ocrGranularity || 'lines';
      h = `<div class="sh-substrip">
        <button class="sh-chip ${t === 'region' ? 'on' : ''}" data-a="shtxtmode" data-m="region">Edit Existing (OCR)</button>
        <button class="sh-chip ${t === 'text' ? 'on' : ''}" data-a="shtxtmode" data-m="add">+ Add Text Box</button>
        <button class="sh-chip ${gran === 'lines' ? 'on' : ''}" data-a="shocrg" data-g="lines">Lines</button>
        <button class="sh-chip ${gran === 'elements' ? 'on' : ''}" data-a="shocrg" data-g="elements">Words</button>
        <button class="sh-chip ${gran === 'blocks' ? 'on' : ''}" data-a="shocrg" data-g="blocks">Blocks</button>
        <button class="sh-chip" data-a="shocrrescan">Re-scan</button>
        ${A.sel && A.sel.t === 'text' ? '<button class="sh-chip on" data-a="shdesel">Done</button>' : ''}
      </div>
      <p class="mu" id="sh-ocr-status" style="margin:2px 4px;font-size:11px">${t === 'text' ? 'Tap anywhere on the image to place a new styled text box.' : (A.sel && A.sel.t === 'text' ? 'Text selected — drag to move, tap to edit, or tap Done / empty space.' : 'Detecting text regions…')}</p>`;
    } else if (cat === 'st') {
      h = `<div class="emo">${PRO_STICKERS.map(e => `<button data-a="stk" data-e="${e}" class="${e === A.ch ? 'on' : ''}">${e}</button>`).join('')}</div>
      <p class="mu" style="margin:2px 4px;font-size:11px">Tap sticker above, then tap image to place (drag handles to resize or rotate).</p>`;
    } else if (cat === 'blur' || cat === 'pixelate') {
      const isPix = cat === 'pixelate';
      const md = isPix ? (A.pixMode || 'box') : (A.blurMode || 'box');
      const val = isPix ? A.pixSize : A.blurStrength;
      h = `<div class="sh-substrip">
        <button class="sh-chip ${md === 'box' ? 'on' : ''}" data-a="shbmode" data-k="${cat}" data-m="box">Drag Area Box</button>
        <button class="sh-chip ${md === 'brush' ? 'on' : ''}" data-a="shbmode" data-k="${cat}" data-m="brush">${isPix ? 'Pixelate Brush' : 'Blur Brush'}</button>
      </div>
      <div class="sh-sl-row"><span>${isPix ? 'BLOCK SIZE' : 'BLUR'}</span><input class="rg" id="shbp_val" data-k="${cat}" type="range" min="4" max="44" value="${val}"><b id="shbp_v">${val}px</b></div>`;
    } else if (cat === 'more') {
      h = `<div class="sh-more-grid">
        <button class="sh-more-card" data-a="shmore" data-t="adj">${window.ic('gear')}Adjust Tone</button>
        <button class="sh-more-card" data-a="shmore" data-t="fx">${window.ic('img')}Filters</button>
        <button class="sh-more-card" data-a="shmore" data-t="straighten">${window.ic('rot')}Straighten</button>
        <button class="sh-more-card" data-a="shmore" data-t="persp">${window.ic('crop')}Perspective</button>
        <button class="sh-more-card" data-a="shmore" data-t="resize">${window.ic('compimg')}Resize</button>
        <button class="sh-more-card" data-a="shmore" data-t="rotflip">${window.ic('shuf')}Rotate/Flip</button>
        <button class="sh-more-card" data-a="shmore" data-t="pan">${window.ic('hand')}Pan Mode</button>
        <button class="sh-more-card" data-a="shmore" data-t="del">${window.ic('trash')}Delete Sel</button>
      </div>`;
    } else if (cat === 'adj') {
      const a = SH.adj;
      const rows = [
        ['b', 'BRIGHT', -100, 100], ['c', 'CONTRAST', -100, 100], ['s', 'SATURATE', -100, 100],
        ['exp', 'EXPOSURE', -100, 100], ['hi', 'HIGHLIGHT', -100, 100], ['sh', 'SHADOWS', -100, 100],
        ['temp', 'TEMP', -100, 100], ['tint', 'TINT', -100, 100], ['sharp', 'SHARP', 0, 100]
      ];
      h = `<div class="sh-substrip"><button class="sh-chip" data-a="shadjreset">Reset Tone</button><button class="sh-chip" data-a="shmore" data-t="fx">Color Filters →</button></div>` +
        `<div class="sh-adj-list">${rows.map(([k, lbl, mn, mx]) =>
          `<div class="sh-sl-row"><span>${lbl}</span><input class="rg" type="range" data-shadj="${k}" min="${mn}" max="${mx}" value="${a[k] || 0}"><b>${a[k] || 0}</b></div>`
        ).join('')}</div>`;
    } else if (cat === 'fx') {
      h = `<div class="sh-substrip">${Object.entries(SH_FILTERS).map(([k, v]) =>
        `<button class="sh-chip ${(SH.adj.f || 'none') === k ? 'on' : ''}" data-a="shf" data-f="${k}">${v.label}</button>`
      ).join('')}</div>`;
    } else if (cat === 'straighten') {
      h = `<div class="sh-sl-row"><span>ANGLE</span><input class="rg" id="sh_str" type="range" min="-45" max="45" step="0.5" value="${SH.straightDeg || 0}"><b id="sh_strv">${SH.straightDeg || 0}°</b></div>
      <div class="sh-substrip">
        <button class="sh-chip ${SH.autoInscribe !== false ? 'on' : ''}" data-a="shautoinscr">Auto-Fill Edges</button>
        <button class="sh-chip" data-a="shrot" data-r="rot-90">↺ -90°</button>
        <button class="sh-chip" data-a="shrot" data-r="rot90">↻ +90°</button>
        <button class="sh-chip" data-a="shrot" data-r="rot180">180°</button>
      </div>`;
    } else if (cat === 'persp') {
      h = `<p class="mu" style="margin:2px 4px;font-size:11px">Drag the 4 blue corner handles to fix perspective distortion, then tap <b>Apply Changes</b>.</p>`;
    } else if (cat === 'rotflip') {
      h = `<div class="sh-substrip">
        <button class="sh-chip" data-a="shrot" data-r="rot-90">↺ -90°</button>
        <button class="sh-chip" data-a="shrot" data-r="rot90">↻ +90°</button>
        <button class="sh-chip" data-a="shrot" data-r="rot180">180°</button>
        <button class="sh-chip" data-a="shrot" data-r="fliph">⇄ Flip H</button>
        <button class="sh-chip" data-a="shrot" data-r="flipv">⇅ Flip V</button>
      </div>`;
    } else if (cat === 'resize') {
      const rw = SH._rzW || SH.base.width, rh = SH._rzH || SH.base.height;
      h = `<div class="sh-substrip">
        <input class="in" id="sh_rzw" type="number" min="16" max="6000" value="${rw}" style="width:74px;padding:6px 8px;font-size:12px">
        <span style="font-weight:800;color:var(--mu)">×</span>
        <input class="in" id="sh_rzh" type="number" min="16" max="6000" value="${rh}" style="width:74px;padding:6px 8px;font-size:12px">
        <button class="sh-chip ${SH._rzLock !== false ? 'on' : ''}" data-a="shrzlock">Lock</button>
        <button class="sh-chip" data-a="shrzpct" data-p="50">50%</button>
        <button class="sh-chip" data-a="shrzpct" data-p="75">75%</button>
        <button class="sh-chip" data-a="shrzpct" data-p="150">150%</button>
      </div>`;
    } else if (cat === 'select') {
      h = `<div class="sh-substrip">
        <button class="sh-chip" data-a="adel">Delete Selected</button>
        <button class="sh-chip" data-a="shselsm">Smaller</button>
        <button class="sh-chip" data-a="shselbg">Larger</button>
        <button class="sh-chip" data-a="shselrot">Rotate +15°</button>
        ${A.sel && A.sel.t === 'text' ? '<button class="sh-chip on" data-a="shseledit">Edit Text Style</button>' : ''}
      </div>`;
    } else if (cat === 'pan') {
      h = `<p class="mu" style="margin:2px 4px;font-size:11px">Pan &amp; Pinch Zoom active. Tap any bottom tool icon to resume editing.</p>`;
    }

    opt.innerHTML = h;
    if (cat === 'text' && t === 'region' && A.boxes && !(A.sel && A.sel.t === 'text')) {
      updateOcrStatusBanner(A.boxes.length, SH._ocrResultEngine || 'Offline');
    }
  };

  window.shTool = function (t) {
    if (!SH || !SH.A) return;
    const A = SH.A;
    A.tmp = null; A.lassoPts = null; A.perspPts = null; SH.crop = null;
    if (t === 'crop') {
      SH.cat = 'crop'; SH.cropMode = SH.cropMode || 'rect';
      if (SH.cropMode === 'lasso') A.tool = 'lasso';
      else if (SH.cropMode === 'persp') {
        A.tool = 'persp';
        A.perspPts = [[0.06, 0.06], [0.94, 0.06], [0.94, 0.94], [0.06, 0.94]];
      } else {
        A.tool = 'crop';
        A.tmp = { x: A.uw * 0.08, y: A.uh * 0.08, w: A.uw * 0.84, h: A.uh * 0.84 };
        SH.crop = A.tmp;
      }
      SH.tool = A.tool;
    } else if (t === 'pen') {
      SH.cat = 'pen';
      const dt = ['pen', 'pencil', 'brush', 'marker', 'hl', 'repair', 'eraser'].includes(SH.tool) ? SH.tool : 'pen';
      SH.tool = dt; A.tool = dt;
    } else if (t === 'shape') {
      SH.cat = 'shape'; SH.tool = A.shape; A.tool = A.shape;
    } else if (t === 'text') {
      SH.cat = 'text';
      if (SH.tool !== 'text') { SH.tool = 'region'; A.tool = 'region'; runShotOcr(SH); }
      else A.tool = 'text';
    } else if (t === 'st') {
      SH.cat = 'st'; SH.tool = 'st'; A.tool = 'st';
    } else if (t === 'blur' || t === 'pixelate') {
      SH.cat = t;
      const md = t === 'pixelate' ? (A.pixMode || 'box') : (A.blurMode || 'box');
      A.tool = md === 'brush' ? (t === 'pixelate' ? 'pixbrush' : 'blurbrush') : t;
      SH.tool = A.tool;
    } else if (t === 'more') {
      SH.cat = SH.cat === 'more' ? 'select' : 'more';
      A.tool = 'select'; SH.tool = 'move';
    } else if (t === 'persp') {
      SH.cat = 'persp'; SH.tool = 'persp'; A.tool = 'persp';
      A.perspPts = [[0.08, 0.08], [0.92, 0.08], [0.92, 0.92], [0.08, 0.92]];
    } else if (t === 'straighten' || t === 'adj' || t === 'fx' || t === 'rotflip' || t === 'resize') {
      SH.cat = t; SH.tool = t; A.tool = 'select';
      if (t === 'resize') { SH._rzW = SH.base.width; SH._rzH = SH.base.height; }
    } else if (t === 'pan' || t === 'move') {
      SH.cat = t; SH.tool = t; A.tool = 'select';
    }
    if (SH.tool !== 'region') A.boxes = null;
    A.active = t !== 'pan';
    A.sel = null;
    A.draw();
    window.shui();
  };

  async function applyChangesAction() {
    if (!SH || !SH.A) return;
    const A = SH.A;
    if (SH.cat === 'crop') {
      if (SH.cropMode === 'lasso' && A.lassoPts && A.lassoPts.length >= 3) {
        commitFreeformLasso(A.lassoPts);
        window.shTool('move');
        return;
      }
      if (SH.cropMode === 'persp' && A.perspPts) {
        await commitPerspectiveQuad(A.perspPts);
        window.shTool('move');
        return;
      }
      if (A.tmp && A.tmp.w > 6 && A.tmp.h > 6) {
        commitCropRect(A.tmp);
        window.shTool('move');
        return;
      }
    }
    if (SH.cat === 'persp' && A.perspPts) {
      await commitPerspectiveQuad(A.perspPts);
      window.shTool('move');
      return;
    }
    if (SH.cat === 'straighten' && SH.straightDeg) {
      commitStraighten(SH.straightDeg, SH.autoInscribe !== false);
      window.shTool('move');
      return;
    }
    if (SH.cat === 'resize' && SH._rzW && SH._rzH) {
      commitResize(SH._rzW, SH._rzH);
      window.shTool('move');
      return;
    }
    // Otherwise bake any pending adjustments/annotations cleanly into history-backed base & return to Move/Select
    if (hasNonTrivialAdj(SH.adj) || A.objs.length) {
      A.push();
      const baked = window.shBake();
      applyNewBaseCanvas(baked);
      window.shTool('move');
      window.toast('Changes applied to image');
    } else {
      window.toast('No pending changes to apply');
    }
  }

  function resetAllEdits() {
    if (!SH || !SH.origBase) return;
    const A = SH.A;
    if (A) A.push();
    const copy = document.createElement('canvas');
    copy.width = SH.origBase.width; copy.height = SH.origBase.height;
    copy.getContext('2d').drawImage(SH.origBase, 0, 0);
    SH.straightDeg = 0;
    applyNewBaseCanvas(copy);
    window.toast('Reset to original image');
  }

  // ---- Overwrite window.openShot cleanly with Pro UI matching Reference ----
  window.openShot = async function (f) {
    if (!f) return;
    ensureStyles();
    if (window.LIBS && LIBS.tess && window.PDF_STRUCT && PDF_STRUCT.prewarmOcrWorker) {
      PDF_STRUCT.prewarmOcrWorker().catch(() => { });
    }
    let c = document.createElement('canvas');
    try {
      const bm = await createImageBitmap(f);
      // Cap extreme 12K+ photos gracefully to 4096 max edge to prevent OOM
      const maxEdge = 4096;
      const sc = Math.min(1, maxEdge / Math.max(bm.width, bm.height));
      c.width = Math.max(1, Math.round(bm.width * sc));
      c.height = Math.max(1, Math.round(bm.height * sc));
      c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
      bm.close && bm.close();
    } catch (_) {
      const u = URL.createObjectURL(f);
      try {
        const im = new Image();
        await new Promise((res, rej) => { im.onload = res; im.onerror = () => rej(new Error('Invalid image')); im.src = u; });
        const sc = Math.min(1, 4096 / Math.max(im.naturalWidth || im.width, im.naturalHeight || im.height));
        c.width = Math.max(1, Math.round((im.naturalWidth || im.width) * sc));
        c.height = Math.max(1, Math.round((im.naturalHeight || im.height) * sc));
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      } finally { URL.revokeObjectURL(u); }
    }
    if (!c.width || !c.height) { window.toast('Could not load image'); return; }

    const orig = document.createElement('canvas');
    orig.width = c.width; orig.height = c.height;
    orig.getContext('2d').drawImage(c, 0, 0);

    if (window.SH && SH.A && SH.A._destroy) SH.A._destroy();
    qs('#shotv')?.remove();
    const cleanName = (f.name || 'screenshot').replace(/\.[^.]+$/, '') || 'screenshot';
    window.SH = {
      base: c, origBase: orig, adj: DEFAULT_ADJ(), name: cleanName,
      cat: 'text', tool: 'region', ocrGranularity: 'lines',
      straightDeg: 0, autoInscribe: true, _previewBefore: false,
      _rev: 1, _baseRev: 1, _ocrCache: new Map(), _pageWordsRev: 0, _pageWords: null,
      _bakedRev: 0, _bakedCanvas: null, _ocrTok: 0, _fullOcrSeq: 0, _tapActive: false
    };

    const d = document.createElement('div');
    d.className = 'ovl';
    d.id = 'shotv';
    d.innerHTML = `
      <div class="sh-hd">
        <button class="rd" data-a="shback" aria-label="Back">${window.ic('back')}</button>
        <div class="sh-title">
          <b>Screenshot Editor</b>
          <small id="sh-dims">${c.width}×${c.height} px</small>
        </div>
        <button class="rd" data-a="aundo" aria-label="Undo">${window.ic('undo')}</button>
        <button class="rd" data-a="aredo" aria-label="Redo">${window.ic('redo')}</button>
        <button class="sh-save-btn" data-a="shsave">${window.ic('dl')}Save</button>
      </div>
      <div class="sh-stage">
        <div class="sh-zpill" role="group" aria-label="Zoom">
          <button data-a="zin" aria-label="Zoom in">+</button>
          <b id="zv" data-a="zfit" title="Tap to Fit">100%</b>
          <button data-a="zout" aria-label="Zoom out">−</button>
        </div>
        <div class="sh-badge-prev" id="sh-prev-badge" style="display:none">ORIGINAL PREVIEW</div>
        <div class="cn pzvp" id="scn">
          <div id="shw" style="position:absolute;left:0;top:0;line-height:0"><canvas class="pv" id="shc"></canvas></div>
        </div>
      </div>
      <div class="sh-ft">
        <div id="sopt"></div>
        <div class="sh-dock" id="stb"></div>
        <div class="sh-acts">
          <button class="sh-act-pill" data-a="aundo">${window.ic('undo')}Undo</button>
          <button class="sh-act-pill" data-a="aredo">${window.ic('redo')}Redo</button>
          <button class="sh-act-pill" data-a="shreset">${window.ic('rot')}Reset</button>
          <button class="sh-act-pill" data-a="shprev" id="sh-prev-btn">${window.ic('eye')}Preview</button>
          <button class="sh-apply-cta" data-a="shapply">${window.ic('check')}Apply Changes</button>
        </div>
      </div>
    `;
    document.body.appendChild(d);
    window.shLayout();
  };

  function cancelCurrentTextEdit() {
    if (!window.TS) return;
    const { A, o } = window.TS;
    if (SH) SH._ocrTok++;
    if (o._draft) {
      A.objs = A.objs.filter(q => q !== o && q !== o._patch && (!o._pairId || q._pairId !== o._pairId));
      if (A.hist.length) A.hist.pop();
      A.sel = null;
    } else if (o._preEdit) {
      const pe = o._preEdit;
      Object.assign(o, {
        x: pe.x, y: pe.y, str: pe.str, fam: pe.fam, size: pe.size, wt: pe.wt, b: pe.b,
        i: pe.i, u: pe.u, c: pe.c, bg: pe.bg, op: pe.op, lh: pe.lh, ls: pe.ls, align: pe.align
      });
      if (o._patch) o._patch._hide = pe.patchHide;
      delete o._preEdit;
      A.sel = o;
    }
    A._tapFlash = null;
    window.TS = null;
    window.sheet();
    A.draw();
    window.shui();
    syncUndoRedoButtons();
  }

  // ---- Scoped Event Handling inside #shotv & Text Sheet (capture-phase to avoid legacy double firing) ----
  document.addEventListener('click', async e => {
    // Handle tapping outside the modal card (#sheet backdrop) while editing screenshot text
    if (e.target && e.target.id === 'sheet' && SH && qs('#shotv') && window.TS) {
      e.stopImmediatePropagation();
      cancelCurrentTextEdit();
      return;
    }

    const a = e.target.closest && e.target.closest('[data-a]');
    if (!a) return;
    const k = a.dataset.a, d = a.dataset;

    // Text formatting sheet actions when Screenshot Editor is active
    if (SH && qs('#shotv') && window.TS && ['talign', 'tinpm', 'tsok', 'tsdel', 'tsretry', 'tfit', 'tscx'].includes(k)) {
      e.stopImmediatePropagation();
      const { A, o } = window.TS;
      if (k === 'talign') {
        o.align = d.v;
        qsa('#sheet [data-a="talign"]').forEach(b => b.classList.toggle('on', b === a));
        A.draw();
      } else if (k === 'tinpm') {
        if (o._patch && o._ocrArgs) {
          o._patch._inpaintMethod = d.m;
          qsa('#sheet [data-a="tinpm"]').forEach(b => b.classList.toggle('on', b === a));
          if (d.m === 'grad') {
            o._patch._inpaintCv = window.buildInpaintPatchCanvas(o._ocrArgs.src, o._ocrArgs.k, o._patch, { bg: o._patch.c, bg2: o._patch.c2, fg: o._patch._fgHex });
            A.draw();
          } else {
            await enhancePatchWithOpenCv(o._patch, o._ocrArgs.src, d.m);
          }
        }
      } else if (k === 'tfit') {
        if (o._ref) {
          const mc = document.createElement('canvas').getContext('2d');
          mc.font = `${qs('#t_i')?.classList.contains('on') ? 'italic ' : ''}${qs('#t_wt')?.value || 400} 100px ${PRO_FONTS[qs('#t_f')?.value] || PRO_FONTS.Sans}`;
          const lines = (qs('#t_s')?.value || 'Text').split('\n');
          const mw = Math.max(...lines.map(l => mc.measureText(l).width), 1);
          const fit = Math.max(6, +(o._ref.w / mw * 100).toFixed(1));
          const el = qs('#t_z'); if (el) el.value = fit;
          syncTextLive();
        }
      } else if (k === 'tsretry') {
        if (o._ocrArgs) proRegionEdit(o._ocrArgs.A, o._ocrArgs.r, o._ocrArgs.src, o._ocrArgs.k, o);
      } else if (k === 'tsok') {
        if (o._draft && !(qs('#t_s')?.value || '').trim()) {
          cancelCurrentTextEdit();
          return;
        }
        if (!o._draft) A.push();
        delete o._draft;
        delete o._preEdit;
        syncTextLive();
        A.sel = o;
        A._tapFlash = null;
        window.TS = null;
        window.sheet();
        A.draw();
        window.shBumpRev();
        syncUndoRedoButtons();
        window.shui();
      } else if (k === 'tsdel') {
        if (SH) SH._ocrTok++;
        // Delete text ONLY, keeping reconstructed background _patch visible!
        if (o._ref && o._patch) {
          A.push();
          delete o._draft;
          delete o._preEdit;
          o._patch._hide = 0;
          A.objs = A.objs.filter(q => q !== o);
          A.sel = null;
          A._tapFlash = null;
          window.TS = null; window.sheet();
          A.draw(); A.on && A.on();
          window.shui();
          window.toast('Original text removed');
        } else {
          A.sel = o; A.delSel(); A._tapFlash = null; window.TS = null; window.sheet(); window.shui();
        }
      } else if (k === 'tscx') {
        cancelCurrentTextEdit();
      }
      return;
    }

    if (!SH || !qs('#shotv')) return;
    if (!a.closest('#shotv') && !a.closest('#sheet')) return;

    const handled = new Set([
      'sht', 'shcmode', 'shcropfull', 'shasp', 'shcanhub', 'shrot', 'shdt', 'shp', 'shtxtmode',
      'shocrg', 'shocrrescan', 'shdesel', 'stk', 'shbmode', 'shmore', 'shf', 'shadjreset', 'shautoinscr',
      'shrzlock', 'shrzpct', 'shselsm', 'shselbg', 'shselrot', 'shseledit',
      'shreset', 'shprev', 'shapply', 'shsave', 'shfmt', 'shdo', 'shshare',
      'col', 'aundo', 'aredo', 'adel', 'zin', 'zout', 'zfit', 'shback', 'shdisc', 'shsaveclose'
    ]);
    if (!handled.has(k)) return;
    e.stopImmediatePropagation();

    const A = SH.A;
    if (k === 'sht') window.shTool(d.t);
    else if (k === 'shcmode') {
      SH.cropMode = d.m;
      window.shTool('crop');
    } else if (k === 'shcropfull') {
      SH.cropMode = 'rect'; A.cropAspect = 0; A.tool = 'crop'; SH.tool = 'crop';
      A.tmp = { x: 0, y: 0, w: A.uw, h: A.uh }; SH.crop = A.tmp;
      A.draw(); window.shui();
    } else if (k === 'shasp') {
      A.cropAspect = +d.v || 0;
      if (A.tmp && A.cropAspect > 0) {
        A.tmp.h = Math.min(A.uh - A.tmp.y, A.tmp.w / A.cropAspect);
        SH.crop = A.tmp; A.draw();
      }
      window.shui();
    } else if (k === 'shcanhub') {
      const baked = window.shBake();
      const key = 'canhub_src_' + Date.now() + '.png';
      const savedKey = await pushCanvasToShotCache(baked, key, 'image/png', 1.0);
      if (savedKey) {
        _cropperCb = async (ok, urlOrErr) => {
          if (!ok) { window.toast(urlOrErr || 'Cropper error'); return; }
          try {
            A.push();
            const cropped = await loadImageUrlToCanvas(urlOrErr);
            applyNewBaseCanvas(cropped);
            window.shTool('move');
          } catch (_) { window.toast('Could not load cropped result'); }
        };
        AND().shotOpenCropper(savedKey, 0, 0, false);
      }
    } else if (k === 'shrot') {
      commitRotateOrFlip(d.r);
    } else if (k === 'shdt') {
      SH.tool = d.t; A.tool = d.t;
      if (d.t === 'hl' && A.color === '#111111') A.color = '#ffd60a';
      A.draw(); window.shui();
    } else if (k === 'shp') {
      A.shape = d.s; A.tool = d.s; SH.tool = d.s; window.shui();
    } else if (k === 'shtxtmode') {
      if (d.m === 'add') {
        A.push();
        const o = {
          t: 'text', x: A.uw * 0.18, y: A.uh * 0.42, str: 'New Text',
          size: A.size, c: A.color === '#111111' ? '#ffffff' : A.color,
          fam: 'Sans', b: 1, wt: 700, i: 0, u: 0, align: 'left', lh: 1.22, ls: 0, op: 1, rot: 0
        };
        A.objs.push(o); A.sel = o; SH.cat = 'select'; SH.tool = 'move'; A.tool = 'select';
        A.boxes = null; A.draw(); window.shui(); openProTextSheet(A, o, true);
      } else {
        SH.tool = 'region'; A.tool = 'region'; runShotOcr(SH); window.shui();
      }
    } else if (k === 'shocrg') {
      SH.ocrGranularity = d.g;
      runShotOcr(SH);
      window.shui();
    } else if (k === 'shocrrescan') {
      SH._mlkitRev = 0;
      runShotOcr(SH);
    } else if (k === 'shdesel') {
      A.sel = null; A._tapFlash = null; A.draw(); window.shui();
    } else if (k === 'stk') {
      A.ch = d.e; A.tool = 'st'; SH.tool = 'st';
      window.shui();
    } else if (k === 'shbmode') {
      if (d.k === 'pixelate') A.pixMode = d.m; else A.blurMode = d.m;
      window.shTool(d.k);
    } else if (k === 'shmore') {
      if (d.t === 'del') { A.delSel(); window.shui(); syncUndoRedoButtons(); }
      else window.shTool(d.t);
    } else if (k === 'shf') {
      A.push();
      SH.adj.f = d.f;
      window.shBumpRev();
      A.draw(); window.shui(); syncUndoRedoButtons();
    } else if (k === 'shadjreset') {
      A.push();
      const keepF = SH.adj.f || 'none';
      SH.adj = DEFAULT_ADJ(); SH.adj.f = keepF;
      SH._adjPrevSig = '';
      A.draw(); window.shui(); syncUndoRedoButtons();
    } else if (k === 'shautoinscr') {
      SH.autoInscribe = SH.autoInscribe === false ? true : false;
      window.shui();
    } else if (k === 'shrzlock') {
      SH._rzLock = SH._rzLock === false ? true : false;
      window.shui();
    } else if (k === 'shrzpct') {
      const p = +d.p / 100;
      SH._rzW = Math.max(16, Math.round(SH.base.width * p));
      SH._rzH = Math.max(16, Math.round(SH.base.height * p));
      window.shui();
    } else if (k === 'col') {
      A.color = d.c;
      if (A.sel && A.tool === 'select') { A.push(); A.sel.c = d.c; A.draw(); }
      window.shui();
    } else if (k === 'aundo') { A.undo(); syncUndoRedoButtons(); }
    else if (k === 'aredo') { A.redo(); syncUndoRedoButtons(); }
    else if (k === 'adel') { A.delSel(); window.shui(); syncUndoRedoButtons(); }
    else if (k === 'shselsm') { if (A.sel) { A.push(); if (A.sel.t === 'text') A.sel.size = Math.max(6, A.sel.size * 0.85); else if (A.sel.t === 'st') A.sel.s = Math.max(12, A.sel.s * 0.85); else { A.sel.w *= 0.85; A.sel.h *= 0.85; } A.draw(); } }
    else if (k === 'shselbg') { if (A.sel) { A.push(); if (A.sel.t === 'text') A.sel.size *= 1.18; else if (A.sel.t === 'st') A.sel.s *= 1.18; else { A.sel.w *= 1.18; A.sel.h *= 1.18; } A.draw(); } }
    else if (k === 'shselrot') { if (A.sel) { A.push(); A.sel.rot = ((A.sel.rot || 0) + 15) % 360; A.draw(); } }
    else if (k === 'shseledit') { if (A.sel && A.sel.t === 'text') openProTextSheet(A, A.sel, false); }
    else if (k === 'zin' || k === 'zout' || k === 'zfit') {
      if (!SH.pz) return;
      const vp = qs('#scn');
      const cx = vp ? vp.clientWidth / 2 : 200, cy = vp ? vp.clientHeight / 2 : 300;
      if (k === 'zfit') SH.pz.fit();
      else SH.pz.zoomAt(SH.pz.s * (k === 'zin' ? 1.35 : 1 / 1.35), cx, cy);
    }
    else if (k === 'shreset') resetAllEdits();
    else if (k === 'shprev') {
      SH._previewBefore = !SH._previewBefore;
      A.hideChrome = SH._previewBefore;
      a.classList.toggle('on', SH._previewBefore);
      const b = qs('#sh-prev-badge'); if (b) b.style.display = SH._previewBefore ? 'block' : 'none';
      A.draw();
    } else if (k === 'shapply') {
      await applyChangesAction();
    } else if (k === 'shsave') {
      SH.fmt = SH.fmt || 'png';
      window.sheet(`<h3>Export Edited Image</h3>
        <p class="mu" style="margin-top:0">${SH.base.width}×${SH.base.height} px · Full offline quality</p>
        <div class="chips">
          <button class="chip ${SH.fmt === 'png' ? 'on' : ''}" data-a="shfmt" data-f="png">PNG · Lossless</button>
          <button class="chip ${SH.fmt === 'jpg' ? 'on' : ''}" data-a="shfmt" data-f="jpg">JPG · Compact</button>
          <button class="chip ${SH.fmt === 'webp' ? 'on' : ''}" data-a="shfmt" data-f="webp">WEBP</button>
        </div>
        <button class="btn" data-a="shdo">Save to Phone</button>
        <button class="btn g" data-a="shshare">Share</button>`);
    } else if (k === 'shfmt') {
      SH.fmt = d.f;
      qsa('[data-a=shfmt]').forEach(b => b.classList.toggle('on', b === a));
    } else if (k === 'shdo') {
      window.sheet();
      const [n, b] = await window.shExport(SH.fmt || 'png');
      await window.saveBlob(n, b);
    } else if (k === 'shshare') {
      window.sheet();
      const [n, b] = await window.shExport(SH.fmt || 'png');
      await window.shareBlob(n, b);
    } else if (k === 'shback') {
      if (SH.tool === 'crop' && SH.crop) {
        SH.crop = null; A.tmp = null; A.draw(); window.shui(); return;
      }
      if (A && A.hist.length) {
        window.sheet(`<h3>Save changes?</h3>
          <p class="mu" style="margin-top:0">Save your edited image before leaving?</p>
          <div class="acts">
            <button class="btn g" data-a="sheetx">Cancel</button>
            <button class="btn g" data-a="shdisc" style="color:#ff6b6b">Discard</button>
            <button class="btn" data-a="shsaveclose">Save</button>
          </div>`);
      } else {
        A && A._destroy && A._destroy();
        AND()?.shotClearCache?.();
        window.SH = null; qs('#shotv')?.remove();
      }
    } else if (k === 'shdisc') {
      A && A._destroy && A._destroy();
      window.sheet(); AND()?.shotClearCache?.(); window.SH = null; qs('#shotv')?.remove();
    } else if (k === 'shsaveclose') {
      window.sheet();
      const [n, b] = await window.shExport(SH.fmt || 'png');
      await window.saveBlob(n, b);
      A && A._destroy && A._destroy();
      AND()?.shotClearCache?.(); window.SH = null; qs('#shotv')?.remove();
    }
  }, true);

  // Scoped input handlers for live sliders & text sheet
  document.addEventListener('input', e => {
    const t = e.target;
    if (!SH || !qs('#shotv')) return;
    const A = SH.A;
    if (window.TS && ['t_s', 't_z', 't_c', 't_g', 't_f', 't_wt', 't_op', 't_lh', 't_ls'].includes(t.id)) {
      e.stopImmediatePropagation();
      syncTextLive();
      return;
    }
    if (t.id === 'aw' && A) {
      e.stopImmediatePropagation();
      A.setSz(+t.value);
      const sv = qs('#dsv'); if (sv) sv.textContent = t.value;
      if (A.sel && A.sel.lw != null && A.tool === 'select') { A.sel.lw = A.lw; A.draw(); }
      return;
    }
    if (t.id === 'shbp_val' && A) {
      const v = +t.value;
      if (t.dataset.k === 'pixelate') A.pixSize = v; else A.blurStrength = v;
      const sv = qs('#shbp_v'); if (sv) sv.textContent = v + 'px';
      if (A.sel && A.sel.t === 'blur') { A.sel.px = v; A.draw(); }
      return;
    }
    if (t.dataset.shadj !== undefined) {
      e.stopImmediatePropagation();
      if (!SH._adjPushTm) { A.push(); SH._adjPushTm = setTimeout(() => { SH._adjPushTm = 0; }, 600); }
      SH.adj[t.dataset.shadj] = +t.value;
      const bEl = t.parentElement?.querySelector('b'); if (bEl) bEl.textContent = t.value;
      SH._adjPrevSig = '';
      A.draw();
      return;
    }
    if (t.id === 'sh_str') {
      SH.straightDeg = +t.value;
      const bEl = qs('#sh_strv'); if (bEl) bEl.textContent = t.value + '°';
      A.draw();
      return;
    }
    if (t.id === 'sh_rzw') {
      const w = Math.max(1, +t.value || 1);
      SH._rzW = w;
      if (SH._rzLock !== false) {
        SH._rzH = Math.max(1, Math.round(w * SH.base.height / SH.base.width));
        const hEl = qs('#sh_rzh'); if (hEl) hEl.value = SH._rzH;
      }
      return;
    }
    if (t.id === 'sh_rzh') {
      const h = Math.max(1, +t.value || 1);
      SH._rzH = h;
      if (SH._rzLock !== false) {
        SH._rzW = Math.max(1, Math.round(h * SH.base.width / SH.base.height));
        const wEl = qs('#sh_rzw'); if (wEl) wEl.value = SH._rzW;
      }
      return;
    }
  }, true);

  document.addEventListener('click', e => {
    if (!window.TS || !SH || !qs('#shotv')) return;
    const btn = e.target.closest && e.target.closest('#t_b, #t_i, #t_k, #t_u');
    if (btn) {
      e.stopImmediatePropagation();
      btn.classList.toggle('on');
      if (btn.id === 't_b') {
        const wtEl = qs('#t_wt');
        if (wtEl) wtEl.value = btn.classList.contains('on') ? '700' : '400';
      }
      syncTextLive();
    }
  }, true);

  // Double-click/tap on adjustment or blur sliders resets them
  document.addEventListener('dblclick', e => {
    const t = e.target;
    if (t && t.dataset && t.dataset.shadj && SH && qs('#shotv')) {
      t.value = 0;
      SH.adj[t.dataset.shadj] = 0;
      const bEl = t.parentElement?.querySelector('b'); if (bEl) bEl.textContent = '0';
      SH._adjPrevSig = '';
      SH.A && SH.A.draw();
    }
  });
})();
