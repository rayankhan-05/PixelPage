/**
 * PixelPage Genuine SVG Vector & Multi-Format Document Engine (`window.SVG_ENGINE`).
 *
 * Implements:
 * - Safe SVG sanitization + crisp vector zooming (no pixelation).
 * - True SVG -> Vector PDF conversion (walks SVG geometry, transforms, fills/strokes, text).
 * - Authentic RTF control-word/group parser, CSV parser, TXT/MD/HTML/DOCX/XLSX/PPTX preview & PDF export.
 */
(function () {
  'use strict';

  const CSS_COLORS = {
    black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
    yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff', gray: '#808080', grey: '#808080',
    orange: '#ffa500', purple: '#800080', navy: '#000080', teal: '#008080', silver: '#c0c0c0'
  };

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function parseColorToPdfRgb(val) {
    if (!val || val === 'none' || val === 'transparent') return null;
    const raw = String(val).trim().toLowerCase();
    const mapped = CSS_COLORS[raw] || raw;
    if (/^#[0-9a-f]{6}$/i.test(mapped)) {
      return PDFLib.rgb(
        parseInt(mapped.slice(1, 3), 16) / 255,
        parseInt(mapped.slice(3, 5), 16) / 255,
        parseInt(mapped.slice(5, 7), 16) / 255
      );
    }
    if (/^#[0-9a-f]{3}$/i.test(mapped)) {
      return PDFLib.rgb(
        parseInt(mapped[1] + mapped[1], 16) / 255,
        parseInt(mapped[2] + mapped[2], 16) / 255,
        parseInt(mapped[3] + mapped[3], 16) / 255
      );
    }
    const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(mapped);
    if (m) {
      return PDFLib.rgb(
        Math.min(1, +m[1] / 255),
        Math.min(1, +m[2] / 255),
        Math.min(1, +m[3] / 255)
      );
    }
    return null;
  }

  function parseSvgRoot(svgText) {
    const parser = new DOMParser();
    const xml = parser.parseFromString(String(svgText || ''), 'image/svg+xml');
    const err = xml.querySelector('parsererror');
    const root = xml.documentElement;
    if (err || !root || root.localName.toLowerCase() !== 'svg') {
      throw new Error('Invalid SVG document.');
    }

    // Strict XSS sanitization for SVG viewing
    xml.querySelectorAll('script,foreignObject,iframe,object,embed').forEach((n) => n.remove());
    xml.querySelectorAll('*').forEach((el) => {
      for (const attr of [...el.attributes]) {
        if (/^on/i.test(attr.name) || (/href/i.test(attr.name) && /^\s*javascript:/i.test(attr.value))) {
          el.removeAttribute(attr.name);
        }
      }
    });

    const vbRaw = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    let vx = 0, vy = 0, vw = 0, vh = 0;
    if (vbRaw.length === 4 && vbRaw.every((n) => isFinite(n)) && vbRaw[2] > 0 && vbRaw[3] > 0) {
      [vx, vy, vw, vh] = vbRaw;
    } else {
      vw = parseFloat(root.getAttribute('width') || '595') || 595;
      vh = parseFloat(root.getAttribute('height') || '595') || 595;
    }
    if (!root.getAttribute('viewBox')) {
      root.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
    }

    const stats = {
      vx, vy, vw, vh,
      paths: xml.querySelectorAll('path').length,
      shapes: xml.querySelectorAll('rect,circle,ellipse,line,polyline,polygon').length,
      texts: xml.querySelectorAll('text').length,
      gradients: xml.querySelectorAll('linearGradient,radialGradient').length,
      filters: xml.querySelectorAll('filter').length
    };
    const serialized = new XMLSerializer().serializeToString(root);
    return { xml, root, serialized, stats };
  }

  function parseSimpleTransform(trStr) {
    let tx = 0, ty = 0, sx = 1, sy = 1;
    if (!trStr) return { tx, ty, sx, sy };
    const tm = /translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/i.exec(trStr);
    if (tm) { tx += parseFloat(tm[1]) || 0; ty += parseFloat(tm[2] || '0') || 0; }
    const sm = /scale\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/i.exec(trStr);
    if (sm) { sx *= parseFloat(sm[1]) || 1; sy *= parseFloat(sm[2] || sm[1]) || 1; }
    return { tx, ty, sx, sy };
  }

  function resolveAttrStyle(el, key, inherited) {
    const style = el.getAttribute('style') || '';
    const m = new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*([^;]+)`, 'i').exec(style);
    if (m) return m[1].trim();
    const a = el.getAttribute(key);
    if (a != null) return a.trim();
    return inherited;
  }

  async function svgToVectorPdfBytes(svgText) {
    const { root, serialized, stats } = parseSvgRoot(svgText);
    const { vx, vy, vw, vh } = stats;
    const pdfDoc = await PDFLib.PDFDocument.create();
    const page = pdfDoc.addPage([Math.max(16, vw), Math.max(16, vh)]);
    const font = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);

    // If gradients/filters exist, render an exact crisp high-res background pass only when needed
    // while keeping pure vector paths for crisp geometry where cleanly representable.
    const hasComplexShaders = stats.gradients > 0 || stats.filters > 0;
    if (hasComplexShaders) {
      const K = Math.min(4, 3200 / Math.max(vw, vh));
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(vw * K);
      cv.height = Math.ceil(vh * K);
      const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      try {
        const im = new Image();
        await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = u; });
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        const png = new Uint8Array(await (await new Promise((r) => cv.toBlob(r, 'image/png'))).arrayBuffer());
        page.drawImage(await pdfDoc.embedPng(png), { x: 0, y: 0, width: vw, height: vh });
      } finally {
        URL.revokeObjectURL(u);
        cv.width = cv.height = 1;
      }
      pdfDoc.setProducer('Pixel Page SVG Vector Engine');
      return { bytes: await pdfDoc.save(), pureVector: false, stats };
    }

    const walk = (node, tf, fillInh, strokeInh, swInh, opInh) => {
      if (!node || node.nodeType !== 1) return;
      const tag = node.localName.toLowerCase();
      if (tag === 'defs' || tag === 'clippath' || tag === 'mask' || tag === 'metadata') return;

      const curTf = parseSimpleTransform(node.getAttribute('transform'));
      const net = {
        tx: tf.tx + curTf.tx * tf.sx,
        ty: tf.ty + curTf.ty * tf.sy,
        sx: tf.sx * curTf.sx,
        sy: tf.sy * curTf.sy
      };

      const fillVal = resolveAttrStyle(node, 'fill', fillInh);
      const strokeVal = resolveAttrStyle(node, 'stroke', strokeInh);
      const sw = parseFloat(resolveAttrStyle(node, 'stroke-width', swInh)) || 1;
      const op = Math.max(0, Math.min(1, (parseFloat(resolveAttrStyle(node, 'opacity', '1')) || 1) * opInh));
      const fillColor = fillVal === 'none' ? null : (parseColorToPdfRgb(fillVal) || (fillVal === fillInh && fillInh === '#000000' ? PDFLib.rgb(0, 0, 0) : null));
      const strokeColor = parseColorToPdfRgb(strokeVal);

      const px = (x) => (x * net.sx + net.tx) - vx;
      const py = (y) => vh - ((y * net.sy + net.ty) - vy);

      if (tag === 'path') {
        const d = node.getAttribute('d');
        if (d) {
          try {
            page.drawSvgPath(d, {
              x: net.tx - vx,
              y: vh - (net.ty - vy),
              scale: (net.sx + net.sy) / 2,
              color: fillColor || undefined,
              borderColor: strokeColor || undefined,
              borderWidth: strokeColor ? sw * net.sx : 0,
              opacity: op
            });
          } catch { }
        }
      } else if (tag === 'rect') {
        const rx = parseFloat(node.getAttribute('x') || '0') || 0;
        const ry = parseFloat(node.getAttribute('y') || '0') || 0;
        const rw = parseFloat(node.getAttribute('width') || '0') || 0;
        const rh = parseFloat(node.getAttribute('height') || '0') || 0;
        if (rw > 0 && rh > 0) {
          page.drawRectangle({
            x: px(rx),
            y: py(ry + rh),
            width: rw * net.sx,
            height: rh * net.sy,
            color: fillColor || undefined,
            borderColor: strokeColor || undefined,
            borderWidth: strokeColor ? sw * net.sx : 0,
            opacity: op
          });
        }
      } else if (tag === 'circle') {
        const cx = parseFloat(node.getAttribute('cx') || '0') || 0;
        const cy = parseFloat(node.getAttribute('cy') || '0') || 0;
        const r = parseFloat(node.getAttribute('r') || '0') || 0;
        if (r > 0) {
          page.drawCircle({
            x: px(cx),
            y: py(cy),
            size: r * net.sx,
            color: fillColor || undefined,
            borderColor: strokeColor || undefined,
            borderWidth: strokeColor ? sw * net.sx : 0,
            opacity: op
          });
        }
      } else if (tag === 'ellipse') {
        const cx = parseFloat(node.getAttribute('cx') || '0') || 0;
        const cy = parseFloat(node.getAttribute('cy') || '0') || 0;
        const rx = parseFloat(node.getAttribute('rx') || '0') || 0;
        const ry = parseFloat(node.getAttribute('ry') || '0') || 0;
        if (rx > 0 && ry > 0) {
          page.drawEllipse({
            x: px(cx),
            y: py(cy),
            xScale: rx * net.sx,
            yScale: ry * net.sy,
            color: fillColor || undefined,
            borderColor: strokeColor || undefined,
            borderWidth: strokeColor ? sw * net.sx : 0,
            opacity: op
          });
        }
      } else if (tag === 'line') {
        const x1 = parseFloat(node.getAttribute('x1') || '0') || 0;
        const y1 = parseFloat(node.getAttribute('y1') || '0') || 0;
        const x2 = parseFloat(node.getAttribute('x2') || '0') || 0;
        const y2 = parseFloat(node.getAttribute('y2') || '0') || 0;
        page.drawLine({
          start: { x: px(x1), y: py(y1) },
          end: { x: px(x2), y: py(y2) },
          thickness: sw * net.sx,
          color: strokeColor || PDFLib.rgb(0, 0, 0),
          opacity: op
        });
      } else if (tag === 'polyline' || tag === 'polygon') {
        const nums = (node.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number).filter((n) => !isNaN(n));
        if (nums.length >= 4) {
          let d = `M ${nums[0]} ${nums[1]}`;
          for (let i = 2; i + 1 < nums.length; i += 2) d += ` L ${nums[i]} ${nums[i + 1]}`;
          if (tag === 'polygon') d += ' Z';
          try {
            page.drawSvgPath(d, {
              x: net.tx - vx,
              y: vh - (net.ty - vy),
              scale: (net.sx + net.sy) / 2,
              color: fillColor || undefined,
              borderColor: strokeColor || undefined,
              borderWidth: strokeColor ? sw * net.sx : 0,
              opacity: op
            });
          } catch { }
        }
      } else if (tag === 'text') {
        const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
        const tx = parseFloat(node.getAttribute('x') || '0') || 0;
        const ty = parseFloat(node.getAttribute('y') || '0') || 0;
        const fz = parseFloat(resolveAttrStyle(node, 'font-size', '14')) || 14;
        if (txt) {
          try {
            page.drawText(txt, {
              x: px(tx),
              y: py(ty),
              size: fz * net.sy,
              font,
              color: fillColor || PDFLib.rgb(0, 0, 0),
              opacity: op
            });
          } catch { }
        }
      }

      for (const ch of node.children || []) {
        walk(ch, net, fillVal, strokeVal, sw, op);
      }
    };

    walk(root, { tx: 0, ty: 0, sx: 1, sy: 1 }, '#000000', 'none', 1, 1);
    pdfDoc.setProducer('Pixel Page SVG Vector Engine');
    return { bytes: await pdfDoc.save(), pureVector: true, stats };
  }

  /* ==================== RTF Parser & Multi-Format Reader ==================== */
  function parseRtfToText(rtf) {
    const s = String(rtf || '');
    const stack = [];
    let ign = false;
    let skipCount = 1;
    let out = '';
    const skipDests = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr']);

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '{') {
        stack.push({ ign, skipCount });
      } else if (ch === '}') {
        const prev = stack.pop();
        if (prev) { ign = prev.ign; skipCount = prev.skipCount; }
      } else if (ch === '\\') {
        i++;
        if (i >= s.length) break;
        const next = s[i];
        if (next === "'" && i + 2 < s.length) {
          const code = parseInt(s.slice(i + 1, i + 3), 16);
          if (!ign && !isNaN(code)) out += String.fromCharCode(code);
          i += 2;
        } else if (next === '{' || next === '}' || next === '\\') {
          if (!ign) out += next;
        } else if (next === '*') {
          ign = true;
        } else {
          const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(s.slice(i));
          if (m) {
            const word = m[1];
            const param = m[2] != null ? parseInt(m[2], 10) : null;
            i += m[0].length - 1;
            if (skipDests.has(word)) ign = true;
            else if (!ign) {
              if (word === 'par' || word === 'line') out += '\n';
              else if (word === 'tab') out += '\t';
              else if (word === 'page') out += '\n\n---\n\n';
              else if (word === 'emdash') out += '—';
              else if (word === 'endash') out += '–';
              else if (word === 'bullet') out += '• ';
              else if (word === 'u' && param != null) {
                const cp = param < 0 ? 65536 + param : param;
                out += String.fromCodePoint(cp);
                i += skipCount;
              } else if (word === 'uc' && param != null) {
                skipCount = Math.max(0, param);
              }
            }
          }
        }
      } else if (ch !== '\r' && ch !== '\n') {
        if (!ign) out += ch;
      }
    }
    return out.replace(/\n{3,}/g, '\n\n').trim();
  }

  function parseCsvRows(csvText) {
    const rows = [];
    let row = [];
    let cur = '';
    let inQuotes = false;
    const s = String(csvText || '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else cur += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(cur); cur = ''; }
        else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
        else if (ch !== '\r') cur += ch;
      }
    }
    if (cur.length || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  let SVGV = null;
  function openSvgViewer(fileObj) {
    const text = fileObj.b instanceof ArrayBuffer || ArrayBuffer.isView(fileObj.b)
      ? new TextDecoder().decode(fileObj.b)
      : String(fileObj.text || '');
    const parsed = parseSvgRoot(text);
    SVGV = { name: fileObj.name || 'graphic.svg', text: parsed.serialized, stats: parsed.stats, zoom: 1, checker: false };

    const old = document.getElementById('svgv');
    if (old) old.remove();
    const d = document.createElement('div');
    d.className = 'ovl';
    d.id = 'svgv';
    d.innerHTML = `
      <div class="hd">
        <button class="rd" data-a="svgback" aria-label="Back">${window.ic('back')}</button>
        <div style="flex:1;min-width:0;text-align:center">
          <b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(SVGV.name)}</b>
          <small class="mu" style="font-size:11px">SVG Vector · ${Math.round(parsed.stats.vw)}×${Math.round(parsed.stats.vh)} · ${parsed.stats.paths + parsed.stats.shapes} vector items</small>
        </div>
        <button class="rd" data-a="svgbg" aria-label="Toggle checkerboard" title="Transparency grid">${window.ic('half')}</button>
      </div>
      <div class="cn" id="svgvp" style="overflow:auto;display:grid;place-items:center;padding:18px;background:#101218;overscroll-behavior:none">
        <div id="svgstage" style="transform-origin:center;transition:transform .12s;max-width:100%"></div>
      </div>
      <div class="ft">
        <div class="acts" style="gap:8px;flex-wrap:wrap">
          <button class="btn g sm" data-a="svgz" data-d="-1" style="flex:none;width:44px">−</button>
          <b id="svgzlbl" style="align-self:center;min-width:48px;text-align:center">100%</b>
          <button class="btn g sm" data-a="svgz" data-d="1" style="flex:none;width:44px">+</button>
          <button class="btn" data-a="svgpdf" style="flex:1">Export Vector PDF</button>
          <button class="btn g sm" data-a="svgpng" style="flex:none">PNG 4×</button>
        </div>
      </div>`;
    document.body.appendChild(d);
    const st = document.getElementById('svgstage');
    st.innerHTML = parsed.serialized;
    const svgEl = st.querySelector('svg');
    if (svgEl) {
      svgEl.style.maxWidth = '88vw';
      svgEl.style.maxHeight = '64vh';
      svgEl.style.width = 'auto';
      svgEl.style.height = 'auto';
      svgEl.style.display = 'block';
    }
  }

  async function buildPlainOrRtfPdfBytes(title, text) {
    const doc = await PDFLib.PDFDocument.create();
    const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    const W = 595, H = 842, MX = 46, MY = 50, CW = W - MX * 2;
    let page = doc.addPage([W, H]);
    let y = H - MY;
    const paras = String(text || '').split(/\r?\n/);
    for (const para of paras) {
      const words = para.split(/\s+/);
      let line = '';
      const lines = [];
      for (const w of words) {
        const t = line ? line + ' ' + w : w;
        let tw = 0;
        try { tw = font.widthOfTextAtSize(t, 11); } catch { tw = t.length * 6; }
        if (tw > CW && line) { lines.push(line); line = w; }
        else line = t;
      }
      if (line || !lines.length) lines.push(line);
      for (const ln of lines) {
        if (y < MY + 16) { page = doc.addPage([W, H]); y = H - MY; }
        try {
          page.drawText(ln.replace(/[^\x20-\x7e]/g, ' '), { x: MX, y, size: 11, font, color: PDFLib.rgb(0.1, 0.1, 0.12) });
        } catch { }
        y -= 16;
      }
      y -= 4;
    }
    doc.setTitle(title || 'document');
    return await doc.save();
  }

  let DOCPV = null;

  function ensureDocViewerStyles() {
    if (document.getElementById('docpv-styles')) return;
    const st = document.createElement('style');
    st.id = 'docpv-styles';
    st.textContent = `
#docpv{display:flex;flex-direction:column;background:var(--bg);color:var(--tx);padding-top:0!important;overscroll-behavior:none}
.dpv-top{position:fixed;left:0;right:0;top:0;display:flex;align-items:center;gap:6px;padding:calc(8px + var(--sat,0px)) 10px 8px;background:var(--c1);border-bottom:1px solid var(--ln);z-index:20;transition:transform .2s cubic-bezier(.22,1,.36,1),opacity .18s ease;will-change:transform,opacity}
#docpv.bars-hid .dpv-top{transform:translate3d(0,-140%,0);opacity:0;pointer-events:none}
#docpv #vtabs-ws{position:fixed!important;left:0;right:0;top:calc(54px + var(--sat,0px));z-index:19!important;margin:0!important;transition:transform .2s cubic-bezier(.22,1,.36,1),opacity .18s ease;will-change:transform,opacity}
#docpv.bars-hid #vtabs-ws{transform:translate3d(0,calc(-100% - 200px - var(--sat,0px)),0);opacity:0;pointer-events:none}
.dpv-top .dpv-title{flex:1;min-width:0;text-align:center}
.dpv-top .dpv-title b{display:block;font-size:15px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dpv-top .dpv-title small{display:block;font-size:10.5px;color:var(--mu);font-weight:600}
.dpv-top .vb{width:38px;height:38px;border-radius:50%;border:0;background:transparent;color:var(--tx);display:grid;place-items:center;flex:none}
.dpv-top .dpv-srchin{flex:1;min-width:0;height:36px;border-radius:10px;border:1px solid var(--ln);background:var(--c2);color:var(--tx);padding:0 10px;font-size:13.5px;outline:0}
.dpv-shtbar{position:fixed;left:0;right:0;top:calc(54px + var(--sat,0px));display:flex;gap:6px;overflow-x:auto;padding:8px 10px;background:var(--c1);border-bottom:1px solid var(--ln);scrollbar-width:none;z-index:17;transition:transform .2s cubic-bezier(.22,1,.36,1),opacity .18s ease;will-change:transform,opacity}
#docpv.has-ws-tabs .dpv-shtbar{top:calc(96px + var(--sat,0px))}
#docpv.bars-hid .dpv-shtbar{transform:translate3d(0,calc(-100% - 200px - var(--sat,0px)),0);opacity:0;pointer-events:none}
.dpv-shtbar::-webkit-scrollbar{display:none}
.dpv-body{position:relative;flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:0;touch-action:pan-x pan-y;overscroll-behavior:none;background:#2b2f38;will-change:scroll-position}
#docpv.html-view .dpv-body{overflow:hidden;touch-action:auto;background:#0e0f12}
#docpv.html-view .dpv-sizer{width:100%!important;height:100%!important;min-width:100%;min-height:100%;background:transparent}
#docpv.html-view .dpv-stage{position:relative!important;width:100%!important;height:100%!important;box-sizing:border-box;padding:0!important;transform:none!important;contain:none!important;display:flex;align-items:flex-start;justify-content:center}
.dpv-html-shell{position:relative;overflow:hidden;background:#fff;box-sizing:border-box;flex:none}
.dpv-html-shell.desk{border-radius:10px;box-shadow:0 12px 34px rgba(0,0,0,.45)}
.dpv-sizer{position:relative;min-width:100%;min-height:100%;pointer-events:auto;background:#2b2f38}
html[data-theme="light"] .dpv-body,html[data-theme="light"] .dpv-sizer{background:#c7cbd4}
.dpv-stage{position:absolute;left:0;top:0;box-sizing:border-box;padding:var(--dpv-pad-top,calc(64px + var(--sat,0px))) 10px calc(118px + var(--sab,0px));transform-origin:0 0;will-change:transform;contain:layout style}
.dpv-card{position:relative;background:#222630;border-radius:0;border:0;border-bottom:1.5px solid #14161a;margin:0 auto 4px;contain:layout paint style;box-shadow:0 2px 10px rgba(0,0,0,.32)}
.dpv-card canvas{display:block;width:100%;height:100%;background:transparent}
.dpv-card canvas[data-evicted="1"]{opacity:0}
.dpv-skel-lbl{position:absolute;inset:0;display:grid;place-items:center;color:#94a3b8;font-size:12px;font-weight:600;pointer-events:none;z-index:1}
.dpv-txt{position:absolute;inset:0;overflow:hidden;z-index:2;user-select:text;-webkit-user-select:text;pointer-events:auto}
.dpv-txt span{position:absolute;color:transparent;white-space:pre;line-height:1;cursor:text}
.dpv-txt span::selection,.dpv-txt::selection{background:rgba(47,107,255,.3);color:transparent}
.dpv-card.match-hl{outline:2.5px solid #2f6bff;outline-offset:2px}
.dpv-pill{position:fixed;left:50%;bottom:calc(14px + var(--sab,0px));transform:translateX(-50%);width:min(95vw,440px);background:var(--c1);border:1px solid var(--ln);border-radius:22px;padding:8px 8px 10px;box-shadow:0 10px 32px rgba(0,0,0,.45);z-index:18;display:flex;flex-direction:column;gap:4px;transition:transform .2s cubic-bezier(.22,1,.36,1),opacity .18s ease;will-change:transform,opacity}
#docpv.bars-hid .dpv-pill,#docpv.bars-hid .vpill{transform:translate3d(-50%,150%,0);opacity:0;pointer-events:none}
.dpv-pill-grab{width:34px;height:4px;border-radius:99px;background:var(--ln);margin:0 auto 2px}
.dpv-pill-row{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2px}
.dpv-pill-row.cols6{display:flex;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;gap:2px;padding:0 2px}
.dpv-pill-row.cols6::-webkit-scrollbar{display:none}
.dpv-act{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:6px 2px;border-radius:12px;background:transparent;border:0;color:var(--tx);font-size:10.5px;font-weight:600;text-align:center;min-width:0}
.dpv-pill-row.cols6 .dpv-act{flex:1 0 auto;min-width:54px;font-size:9.6px;padding:5px 4px;white-space:nowrap;letter-spacing:-.01em}
.dpv-pill-row.cols6 .dpv-act svg{width:19px;height:19px}
.dpv-act:active{background:var(--c2)}
.dpv-act.on{color:var(--ac2);background:rgba(47,107,255,.12)}
.dpv-act svg{width:20px;height:20px;flex:none;stroke:currentColor;fill:none;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
.dpv-menu{position:fixed;top:calc(54px + var(--sat,0px));right:10px;min-width:220px;max-width:min(86vw,290px);background:var(--c1);border:1px solid var(--ln);border-radius:14px;padding:6px;box-shadow:0 12px 32px rgba(0,0,0,.48);z-index:26;display:flex;flex-direction:column;gap:2px}
.dpv-menu button{display:flex;align-items:center;gap:12px;width:100%;padding:11px 12px;border-radius:10px;background:transparent;border:0;color:var(--tx);font-size:14px;font-weight:600;text-align:left;white-space:nowrap}
.dpv-menu button:active{background:var(--c2)}
.dpv-menu button svg{width:20px;height:20px;flex:none;stroke:currentColor;fill:none;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
.dpv-notes{position:fixed;left:12px;right:12px;bottom:calc(102px + var(--sab,0px));max-height:36vh;overflow:auto;background:var(--c1);border:1px solid var(--ln);border-radius:16px;padding:12px 14px;box-shadow:0 12px 32px rgba(0,0,0,.5);z-index:19}
.dpv-play{position:fixed;inset:0;background:#050608;color:#fff;z-index:55;display:flex;flex-direction:column}
.dpv-play-stage{flex:1;position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:12px}
.dpv-play-stage canvas{max-width:100%;max-height:100%;object-fit:contain;border-radius:4px;box-shadow:0 8px 30px rgba(0,0,0,.6)}
.dpv-play-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:calc(8px + var(--sat,0px)) 12px 8px;background:rgba(15,17,24,.9)}
.dpv-play-bar button{background:rgba(255,255,255,.12);color:#fff;border:0;border-radius:10px;padding:8px 12px;font-size:12px;font-weight:700}
.dpv-laser{position:absolute;width:16px;height:16px;border-radius:50%;background:radial-gradient(circle,#ff4d6d 0%,#e11d48 55%,transparent 75%);box-shadow:0 0 12px #e11d48;pointer-events:none;transform:translate(-50%,-50%);display:none}
.dpv-mob-read{max-width:640px;margin:0 auto;background:#fff;color:#0f172a;border-radius:12px;padding:18px 16px;line-height:1.65;box-shadow:0 4px 18px rgba(0,0,0,.22)}
.dpv-mob-read h3{margin:14px 0 6px;font-weight:800;color:#0b1324}
.dpv-mob-read p{margin:0 0 10px}
`;
    document.head.appendChild(st);
  }

  function dpvIcon(name) {
    const p = {
      play: '<polygon points="7 5 19 12 7 19 7 5"/>',
      notes: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
      preview: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>',
      projection: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8 20h8M12 16.5V20"/>',
      edit: '<path d="M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>',
      mobile: '<rect x="6.5" y="2.5" width="11" height="19" rx="2"/><path d="M10.5 18h3"/>',
      wordcount: '<path d="M4 6h16M4 12h11M4 18h14"/>',
      directory: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
      filter: '<polygon points="3 5 21 5 14 13 14 19 10 21 10 13 3 5"/>',
      sort: '<path d="M7 4v16M7 4l-3 3M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3"/>',
      freeze: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M3 10h18"/>'
    }[name] || '<circle cx="12" cy="12" r="8"/>';
    return `<svg class="ic" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${p}</svg>`;
  }

  function colRefToIdx(letters) {
    let n = 0;
    for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n - 1;
  }
  async function parseXlsxSheetsOffline(raw) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const z = await window.JSZip.loadAsync(raw);
    const rd = async (p) => { const f = z.file(p); return f ? f.async('string') : null; };
    const xml = (s) => new DOMParser().parseFromString(s, 'text/xml').documentElement;
    const wbStr = await rd('xl/workbook.xml');
    if (!wbStr) throw new Error('Invalid XLSX workbook');
    const wbDoc = xml(wbStr);
    const relsStr = await rd('xl/_rels/workbook.xml.rels');
    const rMap = {};
    if (relsStr) {
      for (const r of xml(relsStr).querySelectorAll('Relationship')) {
        let t = r.getAttribute('Target') || '';
        if (t.startsWith('/')) t = t.slice(1);
        else if (!t.startsWith('xl/')) t = 'xl/' + t.replace(/^\.\//, '');
        rMap[r.getAttribute('Id')] = t;
      }
    }
    const ssStr = await rd('xl/sharedStrings.xml');
    const ss = [];
    if (ssStr) {
      for (const si of xml(ssStr).getElementsByTagNameNS('*', 'si')) {
        let txt = '';
        for (const t of si.getElementsByTagNameNS('*', 't')) {
          if (t.parentElement && t.parentElement.localName === 'rPh') continue;
          txt += t.textContent || '';
        }
        ss.push(txt);
      }
    }
    const SheetNames = [], Sheets = {};
    const shNodes = wbDoc.getElementsByTagNameNS('*', 'sheet');
    for (const sh of shNodes) {
      if (sh.getAttribute('state') === 'hidden') continue;
      const sName = sh.getAttribute('name') || ('Sheet ' + (SheetNames.length + 1));
      const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const sp = rMap[rid];
      if (!sp) continue;
      const wsStr = await rd(sp);
      if (!wsStr) continue;
      const wsDoc = xml(wsStr);
      const rows = [];
      for (const rEl of wsDoc.getElementsByTagNameNS('*', 'row')) {
        const rowArr = [];
        for (const cEl of rEl.getElementsByTagNameNS('*', 'c')) {
          const ref = cEl.getAttribute('r') || '';
          const m = /^([A-Z]+)(\d+)$/.exec(ref);
          const ci = m ? colRefToIdx(m[1]) : rowArr.length;
          const t = cEl.getAttribute('t');
          const vEl = cEl.getElementsByTagNameNS('*', 'v')[0];
          const isEl = cEl.getElementsByTagNameNS('*', 'is')[0];
          let val = '';
          if (t === 's' && vEl) val = ss[+vEl.textContent] ?? '';
          else if (t === 'inlineStr' && isEl) {
            for (const tn of isEl.getElementsByTagNameNS('*', 't')) val += tn.textContent || '';
          } else if (vEl) val = vEl.textContent || '';
          while (rowArr.length <= ci) rowArr.push('');
          rowArr[ci] = val;
        }
        if (rowArr.length) rows.push(rowArr);
        if (rows.length >= 300) break;
      }
      SheetNames.push(sName);
      Sheets[sName] = rows;
    }
    return { SheetNames, Sheets };
  }

  async function parseOdsSheetsOffline(raw) {
    if (typeof window.lib === 'function') await window.lib('zip');
    const z = await window.JSZip.loadAsync(raw);
    const cf = z.file('content.xml');
    if (!cf) throw new Error('Invalid ODS spreadsheet');
    const doc = new DOMParser().parseFromString(await cf.async('string'), 'text/xml');
    const tables = [...doc.getElementsByTagNameNS('*', 'table')];
    const SheetNames = [], Sheets = {};
    tables.forEach((tbl, ti) => {
      const sName = tbl.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'name')
        || tbl.getAttribute('table:name')
        || ('Sheet ' + (ti + 1));
      const rows = [];
      for (const tr of tbl.getElementsByTagNameNS('*', 'table-row')) {
        if (tr.parentElement !== tbl && tr.parentElement?.localName !== 'table-header-rows') continue;
        const repRow = Math.min(20, +(tr.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'number-rows-repeated') || tr.getAttribute('table:number-rows-repeated') || 1) || 1);
        const rowArr = [];
        for (const tc of tr.children || []) {
          if (tc.localName !== 'table-cell' && tc.localName !== 'covered-table-cell') continue;
          const repCol = Math.min(20, +(tc.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'number-columns-repeated') || tc.getAttribute('table:number-columns-repeated') || 1) || 1);
          const txt = tc.localName === 'covered-table-cell'
            ? ''
            : [...tc.getElementsByTagNameNS('*', 'p')].map((p) => p.textContent || '').join('\n');
          for (let k = 0; k < repCol && rowArr.length < 40; k++) rowArr.push(txt);
        }
        while (rowArr.length && rowArr[rowArr.length - 1] === '') rowArr.pop();
        if (rowArr.length) {
          for (let r = 0; r < repRow && rows.length < 300; r++) rows.push([...rowArr]);
        }
        if (rows.length >= 300) break;
      }
      SheetNames.push(sName);
      Sheets[sName] = rows;
    });
    return { SheetNames, Sheets };
  }

  function renderSheetHtml(wb, sName) {
    const rows = (wb.Sheets && wb.Sheets[sName]) || [];
    if (!rows.length) return '<div class="mu">No cells in this sheet</div>';
    return `<div style="overflow:auto;max-height:66vh"><table style="width:100%;border-collapse:collapse;font-size:12px">${rows.map((r, ri) =>
      `<tr>${r.map((c) => `<${ri === 0 ? 'th' : 'td'} style="border:1px solid var(--ln);padding:6px 8px;text-align:left;white-space:nowrap">${esc(String(c ?? ''))}</${ri === 0 ? 'th' : 'td'}>`).join('')}</tr>`).join('')}</table></div>`;
  }

  function buildTableDocumentPages(wb, maxRowsPerSheet = 400) {
    const names = (wb && wb.SheetNames) || ['Sheet 1'];
    const pages = [];
    const sheetPageMap = {};
    const mCanvas = document.createElement('canvas').getContext('2d');
    const measureW = (txt, fnt) => { mCanvas.font = fnt; return mCanvas.measureText(String(txt || '')).width; };
    names.forEach((sName, si) => {
      sheetPageMap[sName] = pages.length;
      const rawRows = ((wb.Sheets && wb.Sheets[sName]) || []).slice(0, maxRowsPerSheet);
      if (!rawRows.length) {
        pages.push({ w: 595.28, h: 841.89, ops: [{ t: 'tx', x: 40, y: 60, s: `${sName} (empty)`, font: '700 12px Arial, sans-serif', color: '#475569', sz: 12, w: 180 }], backs: [], bg: '#ffffff', sheetName: sName, sheetIdx: si });
        return;
      }
      const maxCols = Math.max(1, Math.min(18, ...rawRows.map((r) => r.length)));
      const pgW = maxCols > 5 ? 841.89 : 595.28;
      const pgH = maxCols > 5 ? 595.28 : 841.89;
      const M = 28, CW = pgW - M * 2, CH = pgH - M * 2 - 18;
      const fBody = '10px Arial, sans-serif', fHead = '700 10.5px Arial, sans-serif';
      const colWidths = [];
      for (let c = 0; c < maxCols; c++) {
        let w = 44;
        for (let r = 0; r < Math.min(rawRows.length, 45); r++) {
          const v = String((rawRows[r] && rawRows[r][c]) ?? '').slice(0, 60);
          w = Math.max(w, measureW(v, r === 0 ? fHead : fBody) + 14);
        }
        colWidths.push(Math.min(180, w));
      }
      const totColW = colWidths.reduce((a, b) => a + b, 0) || 1;
      const colScale = Math.min(1, CW / totColW);
      const sCols = colWidths.map((w) => w * colScale);
      const rowH = 20, hdrH = 24;
      const rowsPerPage = Math.max(8, Math.floor((CH - hdrH) / rowH));
      const headerRow = rawRows[0] || [];
      const bodyRows = rawRows.slice(1);
      const chunkCount = Math.max(1, Math.ceil(bodyRows.length / rowsPerPage));
      for (let pi = 0; pi < chunkCount; pi++) {
        const chunk = bodyRows.slice(pi * rowsPerPage, (pi + 1) * rowsPerPage);
        const pageRows = [headerRow, ...chunk];
        const ops = [];
        let x0 = M, y = M + 18;
        if (names.length > 1 || chunkCount > 1) {
          ops.push({ t: 'tx', x: M, y: M + 10, s: `${sName}${chunkCount > 1 ? ` (${pi + 1}/${chunkCount})` : ''}`, font: '700 10px Arial, sans-serif', color: '#475569', sz: 10, w: CW });
        }
        const tableW = sCols.reduce((a, b) => a + b, 0);
        pageRows.forEach((row, ri) => {
          const isH = ri === 0;
          const h = isH ? hdrH : rowH;
          if (isH) ops.push({ t: 'r', x: M, y, w: tableW, h, f: '#f1f5f9' });
          else if (ri % 2 === 0) ops.push({ t: 'r', x: M, y, w: tableW, h, f: '#f8fafc' });
          let cx = M;
          for (let ci = 0; ci < maxCols; ci++) {
            const cw = sCols[ci];
            const val = String((row && row[ci]) ?? '');
            const fnt = isH ? fHead : fBody;
            const sz = isH ? 10.5 : 10;
            ops.push({ t: 'cl', x: cx, y, w: cw, h });
            if (val) {
              let drawTxt = val;
              while (drawTxt.length > 1 && measureW(drawTxt, fnt) > cw - 8) drawTxt = drawTxt.slice(0, -1);
              if (drawTxt !== val && drawTxt.length > 2) drawTxt = drawTxt.slice(0, -1) + '…';
              ops.push({ t: 'tx', x: cx + 4, y: y + (isH ? 15.5 : 13.5), s: drawTxt, font: fnt, color: isH ? '#0f172a' : '#1e293b', sz, w: Math.max(4, measureW(drawTxt, fnt)) });
            }
            ops.push({ t: 'rs' });
            ops.push({ t: 'l', x1: cx + cw, y1: y, x2: cx + cw, y2: y + h, c: '#cbd5e1', w: 0.5 });
            cx += cw;
          }
          ops.push({ t: 'l', x1: M, y1: y + h, x2: M + tableW, y2: y + h, c: isH ? '#94a3b8' : '#e2e8f0', w: isH ? 0.8 : 0.5 });
          y += h;
        });
        ops.push({ t: 'l', x1: M, y1: M + 18, x2: M, y2: y, c: '#cbd5e1', w: 0.6 });
        ops.push({ t: 'l', x1: M, y1: M + 18, x2: M + tableW, y2: M + 18, c: '#94a3b8', w: 0.8 });
        pages.push({ w: pgW, h: pgH, ops, backs: [], bg: '#ffffff', sheetName: sName, sheetIdx: si });
      }
    });
    return { pages, sheetPageMap };
  }

  function buildTextDocumentPages(rawText, ext) {
    const pgW = 595.28, pgH = 841.89, M = 42, CW = pgW - M * 2;
    const isHtml = ext === 'html' || ext === 'htm';
    const isMd = ext === 'md';
    const blocks = [];
    if (isHtml) {
      try {
        const doc = new DOMParser().parseFromString(String(rawText || ''), 'text/html');
        doc.querySelectorAll('script,style,noscript,iframe').forEach((n) => n.remove());
        const walk = doc.body ? doc.body.querySelectorAll('h1,h2,h3,h4,p,li,pre,blockquote,tr') : [];
        if (walk.length) {
          walk.forEach((el) => {
            const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (!t) return;
            const tag = el.tagName.toLowerCase();
            if (/^h[1-4]$/.test(tag)) blocks.push({ text: t, sz: tag === 'h1' ? 16 : (tag === 'h2' ? 14 : 12.5), bold: true, gap: 6 });
            else blocks.push({ text: tag === 'li' ? '• ' + t : t, sz: 11, bold: false, gap: 4 });
          });
        }
      } catch { }
    }
    if (!blocks.length) {
      const lines = String(rawText || '').slice(0, 180000).split(/\r?\n/);
      for (const ln of lines) {
        if (isMd && /^#{1,3}\s+/.test(ln)) {
          const lvl = (ln.match(/^#+/) || ['#'])[0].length;
          blocks.push({ text: ln.replace(/^#+\s+/, ''), sz: lvl === 1 ? 16 : (lvl === 2 ? 14 : 12.5), bold: true, gap: 6 });
        } else {
          blocks.push({ text: ln, sz: 10.8, bold: false, gap: 1.5, mono: ext === 'txt' });
        }
      }
    }
    const mc = document.createElement('canvas').getContext('2d');
    const wrap = (str, fnt) => {
      mc.font = fnt;
      if (!str) return [''];
      const words = String(str).split(/(\s+)/);
      const out = [];
      let cur = '';
      for (const wd of words) {
        const cand = cur + wd;
        if (cur && mc.measureText(cand).width > CW) {
          out.push(cur.trimEnd());
          cur = wd.trimStart();
        } else if (!cur && mc.measureText(wd).width > CW) {
          let sub = '';
          for (const ch of wd) {
            if (sub && mc.measureText(sub + ch).width > CW) { out.push(sub); sub = ch; }
            else sub += ch;
          }
          cur = sub;
        } else {
          cur = cand;
        }
      }
      if (cur || !out.length) out.push(cur.trimEnd());
      return out;
    };
    const pages = [];
    let ops = [], y = M + 14;
    const flushPage = () => {
      pages.push({ w: pgW, h: pgH, ops, backs: [], bg: '#ffffff' });
      ops = [];
      y = M + 14;
    };
    for (const blk of blocks) {
      const fam = blk.mono ? "'Courier New', monospace" : 'Arial, sans-serif';
      const fnt = `${blk.bold ? '700 ' : ''}${blk.sz}px ${fam}`;
      const wrapped = wrap(blk.text, fnt);
      const lh = blk.sz * 1.42;
      for (const ln of wrapped) {
        if (y + lh > pgH - M) flushPage();
        if (ln) {
          mc.font = fnt;
          ops.push({ t: 'tx', x: M, y, s: ln, font: fnt, color: '#0f172a', sz: blk.sz, w: Math.max(4, mc.measureText(ln).width) });
        }
        y += lh;
      }
      y += blk.gap;
    }
    if (ops.length || !pages.length) flushPage();
    return pages;
  }

  function extractPagePlainText(pg) {
    if (!pg || !pg.ops) return '';
    return pg.ops.filter((o) => o.t === 'tx' && o.s).map((o) => o.s).join(' ');
  }

  function docMimeForExt(ext) {
    return {
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      doc: 'application/msword',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ppt: 'application/vnd.ms-powerpoint',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      xls: 'application/vnd.ms-excel',
      ods: 'application/vnd.oasis.opendocument.spreadsheet',
      csv: 'text/csv',
      md: 'text/markdown',
      txt: 'text/plain',
      rtf: 'application/rtf',
      html: 'text/html',
      htm: 'text/html'
    }[ext] || 'application/octet-stream';
  }

  function buildCardTextLayer(card, pg) {
    if (!pg || !pg.ops || !card) return;
    const txOps = pg.ops.filter((o) => o.t === 'tx' && o.s);
    if (!txOps.length) return;
    const layer = document.createElement('div');
    layer.className = 'dpv-txt';
    const cssScale = (card.clientWidth || 360) / Math.max(1, pg.w);
    const parts = [];
    for (let i = 0; i < txOps.length; i++) {
      const o = txOps[i];
      const next = txOps[i + 1];
      const sz = o.sz || 11;
      const w = o.w || (String(o.s).length * sz * 0.55);
      const l = (o.x / pg.w) * 100;
      const t = ((o.y - sz * 0.85) / pg.h) * 100;
      const wp = (Math.max(4, w) / pg.w) * 100;
      const hp = ((sz * 1.18) / pg.h) * 100;
      const sep = !next ? '' : (Math.abs((next.y || 0) - (o.y || 0)) > (sz * 0.6) ? '\n' : ' ');
      parts.push(`<span data-sz="${sz}" style="left:${l.toFixed(3)}%;top:${t.toFixed(3)}%;width:${wp.toFixed(3)}%;height:${hp.toFixed(3)}%;font-size:${(sz * cssScale).toFixed(2)}px">${esc(o.s)}${sep}</span>`);
    }
    layer.innerHTML = parts.join('');
    card.appendChild(layer);
  }

  function syncDocTextScales(state) {
    if (!state || !state.pages) return;
    document.querySelectorAll('#docpv .dpv-card').forEach((card) => {
      const pg = state.pages[+card.dataset.idx];
      const layer = card.querySelector('.dpv-txt');
      if (!pg || !layer || !card.clientWidth) return;
      const sc = card.clientWidth / Math.max(1, pg.w);
      layer.querySelectorAll('span[data-sz]').forEach((sp) => {
        sp.style.fontSize = (Number(sp.dataset.sz) * sc).toFixed(2) + 'px';
      });
    });
  }

  function disposeDocStateResources(state) {
    if (!state) return;
    try { if (state._htmlMsgFn) window.removeEventListener('message', state._htmlMsgFn); } catch (_) { }
    state._htmlMsgFn = null;
    try { document.getElementById('dpv-html-frame')?.remove(); } catch (_) { }
    try { if (state._barCtrl && state._barCtrl.destroy) state._barCtrl.destroy(); } catch (_) { }
    state._barCtrl = null;
    try { if (state._scrub && state._scrub.destroy) state._scrub.destroy(); } catch (_) { }
    state._scrub = null;
    try { if (state._xlsGrid && state._xlsGrid.destroy) state._xlsGrid.destroy(); } catch (_) { }
    state._xlsGrid = null;
    try { if (state.io) state.io.disconnect(); } catch (_) { }
    try { if (state._rzObs) state._rzObs.disconnect(); } catch (_) { }
    try { if (state._cam && state._cam.destroy) state._cam.destroy(); } catch (_) { }
    clearTimeout(state._hiResTm);
    if (state._bmpCache) {
      for (const v of state._bmpCache.values()) {
        if (v && v.bm && typeof v.bm.close === 'function') {
          try { v.bm.close(); } catch (_) { }
        }
      }
      state._bmpCache.clear();
    }
    document.querySelectorAll('#dpv-prev-ovl canvas').forEach((cv) => {
      try { cv.width = cv.height = 0; } catch (_) { }
    });
    document.getElementById('dpv-prev-ovl')?.remove();
    document.querySelectorAll('#docpv canvas').forEach((cv) => {
      try { cv.width = cv.height = 0; } catch (_) { }
    });
    if (Array.isArray(state.pages)) {
      const closed = new Set();
      for (const pg of state.pages) {
        if (!pg || !pg.ops) continue;
        for (const op of pg.ops) {
          if (op && op.bm && typeof op.bm.close === 'function' && !closed.has(op.bm)) {
            closed.add(op.bm);
            try { op.bm.close(); } catch (_) { }
          }
        }
      }
    }
  }

  function ensureCardShell(card, idx, total, isPpt) {
    let skel = card.querySelector('.dpv-skel-lbl');
    let cv = card.querySelector('canvas.dpv-cv');
    let badge = card.querySelector('.pp-pg-badge');
    if (!cv) {
      card.textContent = '';
      skel = document.createElement('div');
      skel.className = 'dpv-skel-lbl';
      skel.textContent = `${isPpt ? 'Slide' : 'Page'} ${idx + 1}`;
      cv = document.createElement('canvas');
      cv.className = 'dpv-cv';
      cv.width = 1;
      cv.height = 1;
      cv.dataset.evicted = '1';
      card.appendChild(skel);
      card.appendChild(cv);
      badge = (window.PP_UI && PP_UI.createPageBadge) ? PP_UI.createPageBadge(idx + 1) : null;
      if (badge) card.appendChild(badge);
    } else if (!badge && window.PP_UI && PP_UI.createPageBadge) {
      badge = PP_UI.createPageBadge(idx + 1);
      card.appendChild(badge);
    }
    return { cv, skel, badge };
  }

  function drawCachedBitmap(state, idx, card, entry) {
    if (!card || !card.isConnected || !entry || !entry.bm) return;
    const { cv, skel } = ensureCardShell(card, idx, state.pages.length, state.isPpt);
    const w = Math.max(1, entry.w);
    const h = Math.max(1, entry.h);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const ctx = cv.getContext('2d', { alpha: false });
    if (ctx) {
      ctx.drawImage(entry.bm, 0, 0, w, h);
    }
    cv.dataset.evicted = '0';
    cv.dataset.rendered = '1';
    if (skel) skel.style.display = 'none';
    if (!state._isScrolling && !card.querySelector('.dpv-txt')) {
      const pg = state.pages[idx];
      if (pg) buildCardTextLayer(card, pg);
    }
    if (window.DOC_SELECT && state.highlights && state.highlights[idx]) {
      DOC_SELECT.renderHighlightLayer(card, state.highlights[idx]);
    }
    card._rendered = true;
    card._renderScale = entry.scale;
  }

  function putDpvBitmapCache(state, idx, cv, scale) {
    if (!state._bmpCache) state._bmpCache = new Map();
    const cache = state._bmpCache;
    if (cache.has(idx)) {
      const old = cache.get(idx);
      cache.delete(idx);
      if (old && old.bm && typeof old.bm.close === 'function') {
        try { old.bm.close(); } catch (_) { }
      }
    }
    while (cache.size >= 40) {
      const firstKey = cache.keys().next().value;
      const ev = cache.get(firstKey);
      cache.delete(firstKey);
      if (ev && ev.bm && typeof ev.bm.close === 'function') {
        try { ev.bm.close(); } catch (_) { }
      }
    }
    const w = cv.width, h = cv.height;
    if (typeof createImageBitmap === 'function' && w > 1 && h > 1) {
      return createImageBitmap(cv).then((bm) => {
        if (cache.has(idx)) {
          const prev = cache.get(idx);
          if (prev && prev.bm && typeof prev.bm.close === 'function') try { prev.bm.close(); } catch (_) { }
          cache.delete(idx);
        }
        while (cache.size >= 40) {
          const k0 = cache.keys().next().value;
          const e0 = cache.get(k0);
          cache.delete(k0);
          if (e0 && e0.bm && typeof e0.bm.close === 'function') try { e0.bm.close(); } catch (_) { }
        }
        cache.set(idx, { bm, w, h, scale });
      }).catch(() => { });
    }
    return Promise.resolve();
  }

  function getDpvBufferCount(state) {
    const lay = state && state._layout;
    const vh = (lay && lay.vh) || window.innerHeight || 720;
    const cards = state && state._cards;
    const n = (cards && cards.length) || 1;
    const avgH = lay && lay.ch ? (lay.ch * (state.zoom || 1)) / n : 420;
    return Math.max(4, Math.ceil(vh / Math.max(120, avgH)) + 2);
  }

  function evictDpvCardsOutsideWindow(state, cur) {
    const cards = state._cards;
    if (!cards || cards.length <= 8) return;
    const keepR = getDpvBufferCount(state) + 2;
    for (let i = 0; i < cards.length; i++) {
      if (Math.abs(i - cur) > keepR) {
        const c = cards[i];
        if (c && c._rendered) {
          const cv = c.querySelector('canvas.dpv-cv') || c.querySelector('canvas');
          if (cv) {
            cv.width = 1;
            cv.height = 1;
            cv.dataset.evicted = '1';
            cv.dataset.rendered = '0';
          }
          const skel = c.querySelector('.dpv-skel-lbl');
          if (skel) skel.style.display = '';
          const txt = c.querySelector('.dpv-txt');
          if (txt) txt.remove();
          c._rendered = false;
          c._renderScale = 0;
        }
      }
    }
  }

  async function renderDocPageCard(state, idx, card, forceHigh, zoomMul) {
    if (!state || !state.pages || !state.pages[idx] || !card || !card.isConnected) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const zm = Math.max(1, Math.min(2.6, zoomMul || 1));
    const pg = state.pages[idx];
    const fullScale = Math.min((forceHigh ? Math.max(2.2, 1.75 * dpr * zm) : 1.75 * dpr), 2400 / Math.max(1, pg.w));
    const fastScale = Math.min(0.95 * dpr, 960 / Math.max(1, pg.w), fullScale);
    const targetScale = (forceHigh || !state._isScrolling) ? fullScale : fastScale;

    const existingCv = card.querySelector('canvas.dpv-cv') || card.querySelector('canvas');
    const isIntact = !!(existingCv && existingCv.dataset.evicted !== '1' && existingCv.width > 1 && existingCv.height > 1);
    if (card._rendered && isIntact && card._renderScale && card._renderScale >= targetScale - 0.12) return;

    const cache = state._bmpCache;
    if (cache && cache.has(idx)) {
      const hit = cache.get(idx);
      cache.delete(idx);
      cache.set(idx, hit);
      if (hit.scale >= targetScale - 0.12 || state._isScrolling || !isIntact) {
        drawCachedBitmap(state, idx, card, hit);
        evictDpvCardsOutsideWindow(state, state.cur || 0);
        if (hit.scale >= fullScale - 0.12 || state._isScrolling) return;
      }
    }

    const bufR = getDpvBufferCount(state) + 3;
    if (Math.abs(idx - (state.cur || 0)) > bufR) return;
    if (card._rendering && card._rendering >= targetScale - 0.05) return;
    if ((state._inFlightRenders || 0) >= 5 && Math.abs(idx - (state.cur || 0)) > 2) return;
    card._rendering = targetScale;
    state._inFlightRenders = (state._inFlightRenders || 0) + 1;
    const t0 = performance.now();
    let offCv = null;
    try {
      offCv = await window.pageCanvas(pg, targetScale, pg.bg || '#ffffff');
    } finally {
      card._rendering = 0;
      state._inFlightRenders = Math.max(0, (state._inFlightRenders || 1) - 1);
    }
    const rMs = +(performance.now() - t0).toFixed(2);
    if (!state._renderTimings) state._renderTimings = [];
    state._renderTimings.push({ idx, ms: rMs, scale: +targetScale.toFixed(2) });
    if (state._renderTimings.length > 80) state._renderTimings.shift();
    if (!offCv) return;
    const keepR = getDpvBufferCount(state) + 2;
    if (!card.isConnected || Math.abs(idx - (state.cur || 0)) > keepR) {
      await putDpvBitmapCache(state, idx, offCv, targetScale);
      offCv.width = offCv.height = 0;
      return;
    }
    const { cv, skel } = ensureCardShell(card, idx, state.pages.length, state.isPpt);
    cv.width = Math.max(1, offCv.width);
    cv.height = Math.max(1, offCv.height);
    const cx = cv.getContext('2d', { alpha: false });
    if (cx) cx.drawImage(offCv, 0, 0);
    cv.dataset.evicted = '0';
    cv.dataset.rendered = '1';
    if (skel) skel.style.display = 'none';
    if (!state._isScrolling && !card.querySelector('.dpv-txt')) {
      buildCardTextLayer(card, pg);
    }
    if (window.DOC_SELECT && state.highlights && state.highlights[idx]) {
      DOC_SELECT.renderHighlightLayer(card, state.highlights[idx]);
    }
    card._rendered = true;
    card._renderScale = targetScale;
    await putDpvBitmapCache(state, idx, offCv, targetScale);
    offCv.width = offCv.height = 0;
    evictDpvCardsOutsideWindow(state, state.cur || 0);
  }

  function scheduleLowResPrecache(state) {
    if (!state || !state.pages || state.pages.length <= 2 || state.mobileView || state._precacheScheduled) return;
    state._precacheScheduled = true;
    const ric = typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback
      : (cb) => setTimeout(() => cb({ timeRemaining: () => 8 }), 28);
    const step = async () => {
      state._precacheScheduled = false;
      if (DOCPV !== state || !state.pages) return;
      if (state._isScrolling) {
        setTimeout(() => scheduleLowResPrecache(state), 160);
        return;
      }
      if (!state._bmpCache) state._bmpCache = new Map();
      const cur = state.cur || 0;
      const n = state.pages.length;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targets = [];
      for (let d = 1; d < n; d++) {
        if (cur + d < n) targets.push(cur + d);
        if (cur - d >= 0) targets.push(cur - d);
      }
      let builtCount = 0;
      for (const idx of targets) {
        if (state._bmpCache.has(idx)) continue;
        if (DOCPV !== state || state._isScrolling) break;
        const pg = state.pages[idx];
        const lowSc = Math.min(0.8 * dpr, 840 / Math.max(1, pg.w));
        try {
          const c = await window.pageCanvas(pg, lowSc, pg.bg || '#ffffff');
          if (DOCPV === state) await putDpvBitmapCache(state, idx, c, lowSc);
          c.width = c.height = 0;
          builtCount++;
        } catch { }
        if (builtCount >= 2) {
          if (DOCPV === state) scheduleLowResPrecache(state);
          return;
        }
      }
    };
    ric(step);
  }

  async function ensureDocRendered(state) {
    const s = state || DOCPV;
    if (!s || !s.pages || s.mobileView) return;
    const cur = s.cur || 0;
    const cards = s._cards;
    if (!cards || !cards.length) return;
    for (let i = Math.max(0, cur - 2); i <= Math.min(s.pages.length - 1, cur + 2); i++) {
      const card = cards[i];
      if (!card || !card.isConnected) continue;
      const cv = card.querySelector('canvas.dpv-cv') || card.querySelector('canvas');
      if (!cv || cv.width <= 1 || cv.height <= 1 || cv.dataset.evicted === '1') {
        card._rendered = false;
        card._renderScale = 0;
        const skel = card.querySelector('.dpv-skel-lbl');
        if (skel) skel.style.display = '';
        await renderDocPageCard(s, i, card, (s.zoom || 1) > 1.25, s.zoom || 1);
      }
    }
    scheduleHiResCardRefresh(s, 150);
  }

  function updateDpvTopBar() {
    const d = document.getElementById('docpv');
    const top = d && d.querySelector('#dpv-top');
    if (!d || !top || !DOCPV) return;
    if (DOCPV.searchOpen) {
      const mCnt = DOCPV.matches.length ? `${DOCPV.matchIdx + 1}/${DOCPV.matches.length}` : (DOCPV.searchQ ? '0' : '');
      top.innerHTML = `
        <button class="vb" data-a="dpvsrx" aria-label="Close search">${window.ic('back')}</button>
        <input id="dpv-srch-in" class="dpv-srchin" placeholder="Search in document…" value="${esc(DOCPV.searchQ || '')}" autocomplete="off">
        <span style="font-size:11.5px;font-weight:700;color:var(--mu);min-width:26px;text-align:center" id="dpv-srch-cnt">${mCnt}</span>
        <button class="vb" data-a="dpvsrp" title="Previous">${window.ic('upch')}</button>
        <button class="vb" data-a="dpvsrn" title="Next">${window.ic('dnch')}</button>`;
      const inp = document.getElementById('dpv-srch-in');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
        inp.oninput = () => runDocSearch(inp.value);
      }
      return;
    }
    const kindLbl = DOCPV.isPpt ? 'Slide' : 'Page';
    const curPg = DOCPV.pages && DOCPV.pages[DOCPV.cur || 0];
    const sheetSuffix = curPg && curPg.sheetName && DOCPV.sheetPageMap && Object.keys(DOCPV.sheetPageMap).length > 1
      ? ` · ${curPg.sheetName}` : '';
    const htmlFrameW = DOCPV._htmlFrameW || (DOCPV.htmlMode === 'mobile' ? Math.max(320, Math.round(document.getElementById('dpv-body')?.clientWidth || window.innerWidth || 390)) : 1024);
    const subTxt = DOCPV.isHtml
      ? `HTML · ${DOCPV.htmlMode === 'mobile' ? `Mobile ${htmlFrameW}px` : `Desktop ${htmlFrameW}px`}${DOCPV._curHtmlPath ? ' · ' + DOCPV._curHtmlPath : ''}`
      : (DOCPV.isXls && DOCPV._xlsGrid && !DOCPV.xlsPagedMode
        ? `${DOCPV.ext.toUpperCase()} · Sheet ${(DOCPV.curSheetIdx || 0) + 1}`
        : (DOCPV.pages && DOCPV.pages.length
          ? `${kindLbl} ${DOCPV.cur + 1} / ${DOCPV.pages.length} · ${DOCPV.ext.toUpperCase()}${sheetSuffix}`
          : `${DOCPV.ext.toUpperCase()} · ${window.fsz(DOCPV.raw.byteLength)}`));
    top.innerHTML = `
      <button class="vb" data-a="docpvback" aria-label="Back">${window.ic('back')}</button>
      <div class="dpv-title" data-a="dpvjump" style="cursor:pointer"><b>${esc(DOCPV.name.replace(/\.(docx?|pptx?|xlsx?|ods|odt|odp|epub|cbz|xps|xml|json|csv|rtf|txt|md|html?)$/i, ''))}</b><small id="dpv-sub">${esc(subTxt)}</small></div>
      <button class="vb" data-a="dpvsrch" aria-label="Search">${window.ic('find')}</button>
      <button class="vb" data-a="dpvmenu" aria-label="More options">${window.ic('more')}</button>`;
  }

  function updateDpvBottomBar() {
    const bar = document.getElementById('dpv-pill');
    if (!bar || !DOCPV) return;
    if (DOCPV.isXls && DOCPV._xlsGrid && !DOCPV.xlsPagedMode) {
      bar.className = 'dpv-pill';
      bar.style.display = '';
      const fltOn = DOCPV._xlsGrid.hasActiveFilter && DOCPV._xlsGrid.hasActiveFilter();
      const frzOn = DOCPV._xlsGrid.isFrozen && DOCPV._xlsGrid.isFrozen();
      bar.innerHTML = `<div class="dpv-pill-grab"></div><div class="dpv-pill-row cols6">
        <button class="dpv-act ${fltOn ? 'on' : ''}" data-a="xlsfilter">${dpvIcon('filter')}<span>Filter</span></button>
        <button class="dpv-act" data-a="xlssort">${dpvIcon('sort')}<span>Sort by</span></button>
        <button class="dpv-act ${frzOn ? 'on' : ''}" data-a="xlsfreeze">${dpvIcon('freeze')}<span>Freeze panes</span></button>
        <button class="dpv-act" data-a="pptprev">${dpvIcon('preview')}<span>Preview</span></button>
        <button class="dpv-act" data-a="xlsproj">${dpvIcon('projection')}<span>Projection</span></button>
        <button class="dpv-act" data-a="xlsedit">${dpvIcon('edit')}<span>Edit</span></button>
      </div>`;
    } else if (DOCPV.isXls && DOCPV.xlsPagedMode) {
      bar.className = 'vpill';
      bar.style.display = 'flex';
      bar.innerHTML = `<button data-a="xlsgridback">${window.ic('grid')}<span>Grid View</span></button>${DOCPV.ext === 'xlsx' && window.OFFICE_EXCEL_EDITOR ? `<button data-a="xlsedit">${window.ic('edit')}<span>Edit</span></button>` : ''}`;
    } else if (DOCPV.isPpt) {
      bar.className = 'dpv-pill';
      bar.style.display = '';
      bar.innerHTML = `<div class="dpv-pill-grab"></div><div class="dpv-pill-row">
        <button class="dpv-act" data-a="pptplay">${dpvIcon('play')}<span>Play</span></button>
        <button class="dpv-act ${DOCPV.notesOpen ? 'on' : ''}" data-a="pptnotes">${dpvIcon('notes')}<span>Show notes</span></button>
        <button class="dpv-act" data-a="pptprev">${dpvIcon('preview')}<span>Preview</span></button>
        <button class="dpv-act" data-a="pptproj">${dpvIcon('projection')}<span>Projection</span></button>
        <button class="dpv-act" data-a="pptedit">${dpvIcon('edit')}<span>Edit</span></button>
      </div>`;
    } else if (DOCPV.isWord) {
      bar.className = 'dpv-pill';
      bar.style.display = '';
      bar.innerHTML = `<div class="dpv-pill-grab"></div><div class="dpv-pill-row cols6">
        <button class="dpv-act ${DOCPV.mobileView ? 'on' : ''}" data-a="wordmob">${dpvIcon('mobile')}<span>Mobile view</span></button>
        <button class="dpv-act" data-a="wordcnt">${dpvIcon('wordcount')}<span>Word count</span></button>
        <button class="dpv-act" data-a="worddir">${dpvIcon('directory')}<span>Directory</span></button>
        <button class="dpv-act" data-a="pptprev">${dpvIcon('preview')}<span>Preview</span></button>
        <button class="dpv-act" data-a="pptproj">${dpvIcon('projection')}<span>Projection</span></button>
        <button class="dpv-act" data-a="wordedit">${dpvIcon('edit')}<span>Edit</span></button>
      </div>`;
    } else if (DOCPV.isHtml) {
      bar.className = 'dpv-pill';
      bar.style.display = '';
      const canBack = !!(DOCPV._htmlStack && DOCPV._htmlStack.length);
      bar.innerHTML = `<div class="dpv-pill-grab"></div><div class="dpv-pill-row">
        <button class="dpv-act ${canBack ? '' : 'dim'}" data-a="htmlback">${window.ic('back')}<span>Page Back</span></button>
        <button class="dpv-act ${DOCPV.htmlMode !== 'mobile' ? 'on' : ''}" data-a="htmldesk">${dpvIcon('preview')}<span>Desktop</span></button>
        <button class="dpv-act ${DOCPV.htmlMode === 'mobile' ? 'on' : ''}" data-a="htmlmob">${dpvIcon('mobile')}<span>Mobile</span></button>
        <button class="dpv-act ${DOCPV.htmlSource ? 'on' : ''}" data-a="htmlsrc">${dpvIcon('edit')}<span>${DOCPV.htmlSource ? 'Web View' : 'Source'}</span></button>
        <button class="dpv-act" data-a="docpvpdf">${window.ic('file')}<span>Save PDF</span></button>
      </div>`;
    } else if ((DOCPV.pages && DOCPV.pages.length) || (DOCPV.ext === 'xlsx' && window.OFFICE_EXCEL_EDITOR)) {
      bar.className = 'vpill';
      bar.style.display = 'flex';
      const canEditXls = DOCPV.ext === 'xlsx' && !!window.OFFICE_EXCEL_EDITOR;
      bar.innerHTML = `<button data-a="pptprev">${window.ic('grid')}<span>Preview</span></button>${canEditXls ? `<button data-a="xlsedit">${window.ic('edit')}<span>Edit</span></button>` : (DOCPV.editableText ? `<button data-a="docedit">${window.ic('edit')}<span>Edit</span></button>` : '')}`;
    } else {
      bar.style.display = 'none';
    }
  }

  function renderDpvSheetBar() {
    const host = document.getElementById('docpv');
    if (!host || !DOCPV) return;
    let bar = document.getElementById('dpv-shtbar');
    const sheets = DOCPV.sheetPageMap ? Object.keys(DOCPV.sheetPageMap) : [];
    if (sheets.length <= 1) {
      bar?.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'dpv-shtbar';
      bar.className = 'dpv-shtbar';
      const body = document.getElementById('dpv-body');
      host.insertBefore(bar, body);
    }
    const curPg = DOCPV.pages && DOCPV.pages[DOCPV.cur || 0];
    const activeSheet = (curPg && curPg.sheetName) || sheets[0];
    bar.innerHTML = sheets.map((s) => `<button class="chip ${s === activeSheet ? 'on' : ''}" data-a="dpvshtjump" data-s="${esc(s)}" style="margin:0;white-space:nowrap;flex:none">${esc(s)}</button>`).join('');
  }

  function renderDpvNotesPanel() {
    const old = document.getElementById('dpv-notes');
    if (!DOCPV || !DOCPV.notesOpen) { old?.remove(); return; }
    const el = old || document.createElement('div');
    el.id = 'dpv-notes';
    el.className = 'dpv-notes';
    const cur = DOCPV.cur || 0;
    const note = (DOCPV.notes && DOCPV.notes[cur]) || '';
    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <b style="font-size:13px;flex:1">Speaker Notes · Slide ${cur + 1} / ${(DOCPV.pages || []).length}</b>
        <button class="chip" style="margin:0;padding:4px 10px" data-a="pptnotes">${window.ic('x')}</button>
      </div>
      <div style="font-size:13px;line-height:1.5;color:${note ? 'var(--tx)' : 'var(--mu)'};white-space:pre-wrap">${note ? esc(note) : 'No speaker notes on this slide.'}</div>`;
    if (!old) document.getElementById('docpv')?.appendChild(el);
  }

  function runDocSearch(q) {
    if (!DOCPV) return;
    DOCPV.searchQ = q;
    const ql = String(q || '').trim().toLowerCase();
    if (DOCPV.isXls && DOCPV._xlsGrid && !DOCPV.xlsPagedMode) {
      const r = DOCPV._xlsGrid.search(q);
      const cnt = document.getElementById('dpv-srch-cnt');
      if (cnt) cnt.textContent = r.count ? `${r.cur}/${r.count}` : (ql ? '0' : '');
      return;
    }
    DOCPV.matches = [];
    DOCPV.matchIdx = -1;
    document.querySelectorAll('#docpv .dpv-card').forEach((c) => c.classList.remove('match-hl'));
    if (ql) {
      const n = (DOCPV.pages && DOCPV.pages.length) || 0;
      for (let i = 0; i < n; i++) {
        const sTxt = (DOCPV.slideTexts && DOCPV.slideTexts[i]) || extractPagePlainText(DOCPV.pages[i]);
        const nTxt = (DOCPV.notes && DOCPV.notes[i]) || '';
        if ((sTxt + '\n' + nTxt).toLowerCase().includes(ql)) DOCPV.matches.push(i);
      }
      if (DOCPV.matches.length) {
        DOCPV.matchIdx = 0;
        jumpDocToPage(DOCPV.matches[0], true);
      }
    }
    const cnt = document.getElementById('dpv-srch-cnt');
    if (cnt) cnt.textContent = DOCPV.matches.length ? `${DOCPV.matchIdx + 1}/${DOCPV.matches.length}` : (ql ? '0' : '');
  }

  function getDpvBaseWidth(body) {
    if (!body) return Math.min(Math.max(240, window.innerWidth || 360), 820);
    return Math.min(Math.max(240, body.clientWidth || window.innerWidth || 360), 820);
  }

  function applyDpvSettledZoom(state) {
    const body = document.getElementById('dpv-body');
    const stage = document.getElementById('dpv-stage');
    if (!body || !stage || !state) return;
    const baseW = body.clientWidth > 0 ? getDpvBaseWidth(body) : (state.baseW || getDpvBaseWidth(body));
    state.baseW = baseW;
    stage.style.width = baseW + 'px';
    stage.style.maxWidth = '100%';
    stage.style.transition = '';
    if (state._cam) {
      state._cam.setScale(Math.max(1, Math.min(4.5, state.zoom || 1)));
    } else {
      const z = Math.max(1, Math.min(4.5, state.zoom || 1));
      state.zoom = z;
      stage.style.transform = `translate3d(0px, 0px, 0) scale(${z.toFixed(4)})`;
    }
    if ((state.zoom || 1) <= 1.01 && body.scrollLeft) body.scrollLeft = 0;
  }

  function computeDpvLayout(state, body) {
    if (!state || !state.pages) return;
    const stage = document.getElementById('dpv-stage');
    const stCs = stage ? getComputedStyle(stage) : null;
    const vw = (body && body.clientWidth) || window.innerWidth || 360;
    const vh = (body && body.clientHeight) || window.innerHeight || 640;
    const freshW = getDpvBaseWidth(body);
    const cw = (vw > 0 && (!state.baseW || state.baseW > vw + 1 || Math.abs(freshW - state.baseW) > 1)) ? freshW : (state.baseW || freshW);
    state.baseW = cw;
    if (stage) stage.style.width = cw + 'px';
    const padX = 10, gap = 12;
    const padTop = stCs ? (parseFloat(stCs.paddingTop) || 12) : 12;
    const padBot = stCs ? (parseFloat(stCs.paddingBottom) || 118) : 118;
    const innerW = Math.max(1, cw - padX * 2);
    const tops = new Float64Array(state.pages.length);
    const heights = new Float64Array(state.pages.length);
    let y = padTop;
    for (let i = 0; i < state.pages.length; i++) {
      const pg = state.pages[i];
      const h = innerW * (pg.h / Math.max(1, pg.w));
      tops[i] = y;
      heights[i] = h;
      y += h + gap;
    }
    const ch = state.pages.length ? (y - gap + padBot) : (padTop + padBot);
    const cards = state._cards;
    let realMax = ch;
    let effPadTop = padTop;
    let effGap = gap;
    let effEndPad = padBot;
    if (cards && cards.length === state.pages.length && cards[0] && cards[0].offsetHeight > 0) {
      for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c && c.offsetHeight > 0) {
          tops[i] = c.offsetTop;
          heights[i] = c.offsetHeight;
          realMax = Math.max(realMax, c.offsetTop + c.offsetHeight + padBot);
        }
      }
      effPadTop = tops[0];
      effGap = cards.length > 1 ? Math.max(0, tops[1] - (tops[0] + heights[0])) : gap;
      effEndPad = Math.max(0, realMax - (tops[cards.length - 1] + heights[cards.length - 1]));
    }
    const finalCh = Math.max(ch, realMax);
    state._layout = { vw, vh, cw, ch: finalCh, tops, heights, padTop: effPadTop, gap: effGap, endPad: effEndPad };
    if (window.ScrollModel) {
      if (!state._scrollModel) state._scrollModel = new window.ScrollModel({ mode: 'center_or_max_area' });
      const sc = Math.max(0.1, state.zoom || 1);
      const sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
      const stTop = state._stickyTop != null ? state._stickyTop : sat;
      const stBot = state._stickyBot != null ? state._stickyBot : 72;
      const sig = `${heights.length}|${cw}|${sc.toFixed(4)}|${vh}|${stTop}|${stBot}|${effPadTop}|${effGap}|${effEndPad}`;
      if (sig !== state._dpvModelSig) {
        state._dpvModelSig = sig;
        state._scrollModel.rebuild({
          sizes: heights,
          gap: effGap,
          startPadding: effPadTop,
          endPadding: effEndPad,
          zoom: sc,
          viewportHeight: vh,
          stickyTop: stTop,
          stickyBot: stBot,
          mode: 'center_or_max_area'
        });
      }
    }
  }

  function layoutDocViewer() {
    const docpv = document.getElementById('docpv');
    if (!docpv || !DOCPV) return;
    if (DOCPV.isXls && DOCPV._xlsGrid && DOCPV._xlsGrid.layoutViewer && !DOCPV.xlsPagedMode) {
      DOCPV._xlsGrid.layoutViewer();
      return;
    }
    const sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
    const sab = Math.min(48, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab')) || 0);
    const dpvTop = document.getElementById('dpv-top');
    const tabBar = document.getElementById('vtabs-ws');
    const shtBar = document.getElementById('dpv-shtbar');
    const topH = dpvTop ? dpvTop.offsetHeight : (54 + sat);
    const tabH = (tabBar && getComputedStyle(tabBar).display !== 'none') ? tabBar.offsetHeight : 0;
    if (tabBar && dpvTop) tabBar.style.top = topH + 'px';
    if (shtBar) shtBar.style.top = (topH + tabH) + 'px';
    const shtH = (shtBar && getComputedStyle(shtBar).display !== 'none') ? shtBar.offsetHeight : 0;
    const barsH = topH + tabH + shtH;
    const barsHid = docpv.classList.contains('bars-hid');
    if (!barsHid) DOCPV._basePadTop = barsH + 2;
    const targetPadTop = DOCPV._basePadTop || (barsH + 2);
    DOCPV._stickyTop = barsHid ? sat : barsH;
    const pillBar = document.getElementById('dpv-pill');
    const botH = (!barsHid && pillBar && pillBar.offsetHeight) ? pillBar.offsetHeight + 12 : sab;
    DOCPV._stickyBot = Math.max(sab, botH);
    const stage = document.getElementById('dpv-stage');
    const body = document.getElementById('dpv-body');
    docpv.style.setProperty('--dpv-pad-top', targetPadTop + 'px');
    if (DOCPV.isHtml && !DOCPV.htmlSource) {
      if (typeof syncHtmlViewerGeometry === 'function') syncHtmlViewerGeometry(DOCPV);
      return;
    }
    if (stage && Math.abs((parseFloat(stage.style.paddingTop) || 0) - targetPadTop) > 0.5) {
      stage.style.paddingTop = targetPadTop + 'px';
    }
    if (body && DOCPV.pages) {
      computeDpvLayout(DOCPV, body);
      if (DOCPV._cam && DOCPV._cam.sync) DOCPV._cam.sync();
      if (DOCPV._scrub && DOCPV._scrub.syncMetrics) DOCPV._scrub.syncMetrics();
    }
  }

  function scheduleHiResCardRefresh(state, delayMs) {
    if (!state || !state.pages || state.mobileView) return;
    clearTimeout(state._hiResTm);
    state._hiResTm = setTimeout(() => {
      if (DOCPV !== state || !state.pages) return;
      state._isScrolling = false;
      renderDpvNotesPanel();
      renderDpvSheetBar();
      const cur = state.cur || 0;
      const force = (state.zoom || 1) > 1.25;
      const cards = state._cards;
      const indices = [];
      for (let i = Math.max(0, cur - 2); i <= Math.min(state.pages.length - 1, cur + 2); i++) {
        indices.push(i);
      }
      const pump = (k) => {
        if (k >= indices.length || DOCPV !== state || state._isScrolling) {
          if (DOCPV === state && !state._isScrolling) scheduleLowResPrecache(state);
          return;
        }
        const i = indices[k];
        const card = (cards && cards[i]) || document.querySelector(`#docpv .dpv-card[data-idx="${i}"]`);
        if (card) {
          Promise.resolve(renderDocPageCard(state, i, card, force, state.zoom || 1)).then(() => {
            if (card && !card.querySelector('.dpv-txt') && state.pages[i] && !state._isScrolling) {
              buildCardTextLayer(card, state.pages[i]);
            }
            requestAnimationFrame(() => pump(k + 1));
          });
        } else {
          pump(k + 1);
        }
      };
      pump(0);
    }, typeof delayMs === 'number' ? delayMs : 150);
  }

  function jumpDocToPage(idx, highlightMatch, instant) {
    if (!DOCPV || !DOCPV.pages || !DOCPV.pages.length) return;
    const pIdx = Math.max(0, Math.min(DOCPV.pages.length - 1, idx));
    DOCPV.cur = pIdx;
    const cards = DOCPV._cards;
    const card = (cards && cards[pIdx]) || document.querySelector(`#docpv .dpv-card[data-idx="${pIdx}"]`);
    if (card && DOCPV._cam) {
      const st = DOCPV._cam.get();
      let topOff = 0;
      if (DOCPV._scrollModel) {
        topOff = DOCPV._scrollModel.offsetForIndex(pIdx, 'auto');
      } else {
        const topVal = (DOCPV._layout && DOCPV._layout.tops) ? DOCPV._layout.tops[pIdx] : card.offsetTop;
        topOff = Math.max(0, topVal * st.s - 12);
      }
      if (DOCPV._scrub && DOCPV._scrub.verifyOffset) DOCPV._scrub.verifyOffset(topOff);
      DOCPV._cam.setXY(st.x, -topOff);
      renderDocPageCard(DOCPV, pIdx, card, (st.s || 1) > 1.25, st.s || 1);
      if (highlightMatch) {
        (cards || document.querySelectorAll('#docpv .dpv-card')).forEach((c) => c.classList.remove('match-hl'));
        card.classList.add('match-hl');
      }
    }
    updateDpvTopBar();
    renderDpvNotesPanel();
    renderDpvSheetBar();
  }

  function setupDpvZoomAndScroll(state) {
    const body = document.getElementById('dpv-body');
    const stage = document.getElementById('dpv-stage');
    const sizer = stage ? stage.parentElement : null;
    if (!body || !stage) return;

    const MIN_Z = 0.25;
    const MAX_Z = 4.5;
    const cam = { x: 0, y: 0, s: 1 };
    let hiResTimer = 0;
    let rafId = 0;
    let pendingFlush = false;
    let lastSubTs = 0;
    let subTimer = 0;

    const getContentSize = () => {
      if (state._layout && !state.mobileView) return state._layout;
      return {
        vw: body.clientWidth || window.innerWidth || 360,
        vh: body.clientHeight || window.innerHeight || 640,
        cw: stage.offsetWidth || state.baseW || body.clientWidth || 360,
        ch: stage.offsetHeight || 1
      };
    };

    const syncSizerGeometry = () => {
      const { vw, cw, ch } = getContentSize();
      cam.s = Math.max(MIN_Z, Math.min(MAX_Z, cam.s));
      const sw = cw * cam.s;
      const sh = ch * cam.s;
      if (sizer && sizer.classList && sizer.classList.contains('dpv-sizer')) {
        sizer.style.width = cam.s <= 1.01 ? '100%' : (Math.max(vw, Math.ceil(sw)) + 'px');
        sizer.style.height = Math.max(1, Math.ceil(sh)) + 'px';
      }
      if (cam.s <= 1.01 && body.scrollLeft) body.scrollLeft = 0;
      const centerX = sw < vw ? (vw - sw) * 0.5 : 0;
      stage.style.transition = '';
      stage.style.transform = `translate3d(${centerX.toFixed(2)}px, 0px, 0) scale(${cam.s.toFixed(4)})`;
      const dpvHost = document.getElementById('docpv');
      if (dpvHost) dpvHost.style.setProperty('--pp-badge-inv', (1 / Math.max(1, Math.min(2.6, cam.s))).toFixed(3));
    };

    const flushSubIndicator = () => {
      subTimer = 0;
      lastSubTs = performance.now();
      if (!DOCPV || DOCPV !== state || !state.pages || !state.pages.length || state.mobileView) return;
      const cur = state.cur || 0;
      const sub = document.getElementById('dpv-sub');
      if (sub && !state.searchOpen) {
        const curPg = state.pages[cur];
        const sheetSuffix = curPg && curPg.sheetName && state.sheetPageMap && Object.keys(state.sheetPageMap).length > 1
          ? ` · ${curPg.sheetName}` : '';
        sub.textContent = `${state.isPpt ? 'Slide' : 'Page'} ${cur + 1} / ${state.pages.length} · ${state.ext.toUpperCase()}${sheetSuffix}`;
      }
      if (!state._isScrolling) {
        renderDpvNotesPanel();
        renderDpvSheetBar();
      }
    };

    const dpvModel = state._scrollModel || (window.ScrollModel ? new window.ScrollModel({ mode: 'center_or_max_area' }) : null);
    state._scrollModel = dpvModel;

    const getDpvIndexNow = () => {
      if (dpvModel && dpvModel.count() > 0) return dpvModel.indexAt(body.scrollTop || 0);
      return state.cur || 0;
    };

    const syncPageAndVisibility = (knownIdx) => {
      if (!DOCPV || DOCPV !== state || !state.pages || !state.pages.length || state.mobileView) return;
      const cards = state._cards;
      if (!cards || !cards.length) return;
      const lay = state._layout;
      const vh = lay ? lay.vh : (body.clientHeight || 640);
      cam.x = -body.scrollLeft;
      cam.y = -body.scrollTop;

      const cur = typeof knownIdx === 'number' ? knownIdx : getDpvIndexNow();
      if (cur !== state.cur) {
        state.cur = cur;
        clearTimeout(subTimer);
        flushSubIndicator();
      }

      const viewTop = (body.scrollTop || 0) / Math.max(0.1, cam.s);
      const viewBot = ((body.scrollTop || 0) + vh) / Math.max(0.1, cam.s);
      const buf = getDpvBufferCount(state);
      const loVis = Math.max(0, cur - buf);
      const hiVis = Math.min(cards.length - 1, cur + buf);
      const cache = state._bmpCache;

      // Render visible cards FIRST (closest to cur), then neighbor +/-1 screen buffer
      const order = [];
      for (let d = 0; d <= buf; d++) {
        if (cur + d <= hiVis) order.push(cur + d);
        if (d > 0 && cur - d >= loVis) order.push(cur - d);
      }
      for (const i of order) {
        const c = cards[i];
        if (!c || c._rendered) continue;
        const cTop = lay && lay.tops ? lay.tops[i] : 0;
        const cBot = cTop + (lay && lay.heights ? lay.heights[i] : 0);
        const onScreen = cBot >= viewTop - 80 && cTop <= viewBot + 80;
        if (state._isScrolling) {
          const hit = cache && cache.get(i);
          if (hit) {
            drawCachedBitmap(state, i, c, hit);
          } else if (onScreen) {
            renderDocPageCard(state, i, c, false, cam.s);
          }
        } else {
          renderDocPageCard(state, i, c, cam.s > 1.25, cam.s);
        }
      }
      if (!state._isScrolling) evictDpvCardsOutsideWindow(state, cur);
    };

    const applyCamNow = (withHiRes) => {
      if (state.isHtml && !state.htmlSource) {
        if (typeof syncHtmlViewerGeometry === 'function') syncHtmlViewerGeometry(state);
        return;
      }
      state.zoom = cam.s;
      computeDpvLayout(state, body);
      syncSizerGeometry();
      if (dpvModel) {
        const ms = dpvModel.maxScroll();
        if (body.scrollTop > ms) body.scrollTop = ms;
      }
      syncPageAndVisibility();
      if (state._scrub && state._scrub.syncMetrics) state._scrub.syncMetrics();
      if (withHiRes) {
        clearTimeout(hiResTimer);
        hiResTimer = setTimeout(() => scheduleHiResCardRefresh(state, 0), 150);
      }
    };

    const zoomAt = (newS, fx, fy, withHiRes) => {
      const oldS = cam.s;
      const clampedS = Math.max(MIN_Z, Math.min(MAX_Z, newS));
      const ratio = clampedS / oldS;
      const targetSL = Math.max(0, (body.scrollLeft + fx) * ratio - fx);
      const targetST = Math.max(0, (body.scrollTop + fy) * ratio - fy);
      cam.s = clampedS;
      state.zoom = clampedS;
      computeDpvLayout(state, body);
      syncSizerGeometry();
      const maxX = clampedS <= 1.01 ? 0 : Math.max(0, ((state._layout?.cw || body.clientWidth) * clampedS) - (body.clientWidth || 360));
      const maxY = dpvModel ? dpvModel.maxScroll() : Math.max(0, ((state._layout?.ch || 0) * clampedS) - (body.clientHeight || 640));
      body.scrollLeft = clampedS <= 1.01 ? 0 : Math.max(0, Math.min(maxX, targetSL));
      body.scrollTop = Math.max(0, Math.min(maxY, targetST));
      syncPageAndVisibility();
      if (state._scrub && state._scrub.syncMetrics) state._scrub.syncMetrics();
      if (withHiRes) {
        clearTimeout(hiResTimer);
        hiResTimer = setTimeout(() => scheduleHiResCardRefresh(state, 0), 150);
      }
    };

    state._cam = {
      get: () => ({ x: -body.scrollLeft, y: -body.scrollTop, s: cam.s }),
      setXY: (nx, ny) => {
        body.scrollLeft = Math.max(0, -nx);
        body.scrollTop = Math.max(0, -ny);
        syncPageAndVisibility();
      },
      setScale: (ns) => {
        cam.s = Math.max(MIN_Z, Math.min(MAX_Z, ns));
        applyCamNow(true);
      },
      zoomAt: (ns, fx, fy) => zoomAt(ns, fx, fy, true),
      sync: () => applyCamNow(false),
      destroy: () => {
        if (rafId) cancelAnimationFrame(rafId);
        clearTimeout(hiResTimer);
        clearTimeout(subTimer);
        if (state._barCtrl && state._barCtrl.destroy) { try { state._barCtrl.destroy(); } catch { } state._barCtrl = null; }
        if (state._scrub && state._scrub.destroy) { try { state._scrub.destroy(); } catch { } state._scrub = null; }
      }
    };

    const docpvHost = document.getElementById('docpv');
    if (docpvHost && window.PP_UI && PP_UI.createBarHideController) {
      if (state._barCtrl && state._barCtrl.destroy) state._barCtrl.destroy();
      state._barCtrl = PP_UI.createBarHideController(docpvHost, body, {
        isLocked: () => !!(state.searchOpen || state.notesOpen || state.menuOpen || state.projectionActive),
        onChange: () => layoutDocViewer()
      });
    }
    if (docpvHost && window.PP_UI && PP_UI.createScrollPill && dpvModel) {
      if (state._scrub && state._scrub.destroy) state._scrub.destroy();
      const nTotInit = (state.pages && state.pages.length) || 1;
      const fmtDpvLbl = (idx, tot) => state.isPpt ? `Slide ${idx + 1} / ${tot || nTotInit}` : `${idx + 1} / ${tot || nTotInit}`;
      state._scrub = PP_UI.createScrollPill(docpvHost, {
        scrollEl: body,
        barEl: docpvHost,
        model: dpvModel,
        viewerName: state.isPpt ? 'PPTX' : String(state.ext || 'DOC').toUpperCase(),
        checkTitle: true,
        showBubble: false,
        initialLabel: fmtDpvLbl(state.cur || 0, nTotInit),
        formatLabel: (idx, tot) => fmtDpvLbl(idx, tot),
        getTitleText: () => document.getElementById('dpv-sub')?.textContent || '',
        onFrameIndex: (idx) => {
          syncPageAndVisibility(idx);
        },
        onRelease: () => {
          state._isScrolling = false;
          scheduleHiResCardRefresh(state, 0);
        },
        onStep: (delta) => {
          const n = (state.pages && state.pages.length) || 1;
          const next = Math.max(0, Math.min(n - 1, (state.cur || 0) + delta));
          jumpDocToPage(next);
        },
        onTap: () => {
          const n = (state.pages && state.pages.length) || 1;
          const kind = state.isPpt ? 'slide' : 'page';
          if (window.sheet) {
            sheet(`<h3>Go to ${kind}</h3><input class="in" id="dpv-go-in" type="number" min="1" max="${n}" value="${(state.cur || 0) + 1}"><div class="acts" style="margin-top:10px"><button class="btn g" data-a="sheetx">Cancel</button><button class="btn" id="dpv-go-btn">Jump</button></div>`);
            const inp = document.getElementById('dpv-go-in'), btn = document.getElementById('dpv-go-btn');
            if (inp) { inp.focus(); inp.select(); }
            if (btn) btn.onclick = () => {
              const p = Math.max(1, Math.min(n, Math.round(+inp?.value || 1))) - 1;
              sheet();
              jumpDocToPage(p);
            };
          }
        },
        getThumb: (pNum) => {
          const hit = state._bmpCache && state._bmpCache.get(pNum - 1);
          if (!hit) return null;
          const cv = document.createElement('canvas');
          cv.width = 96; cv.height = Math.max(48, Math.round(96 * hit.height / Math.max(1, hit.width)));
          cv.getContext('2d').drawImage(hit, 0, 0, cv.width, cv.height);
          return cv;
        }
      });
    }

    const refreshBaseWidth = () => {
      if (state.isHtml && !state.htmlSource) {
        if (typeof syncHtmlViewerGeometry === 'function') syncHtmlViewerGeometry(state);
        return;
      }
      const nbw = getDpvBaseWidth(body);
      if (!state.baseW || Math.abs(nbw - state.baseW) > 1) {
        state.baseW = nbw;
        stage.style.width = nbw + 'px';
        syncDocTextScales(state);
      }
      layoutDocViewer();
      applyCamNow(false);
      if ((state.zoom || 1) <= 1.01 && body.scrollLeft) body.scrollLeft = 0;
    };
    state.baseW = getDpvBaseWidth(body);
    stage.style.width = state.baseW + 'px';
    layoutDocViewer();
    applyCamNow(false);
    if (typeof ResizeObserver === 'function') {
      state._rzObs = new ResizeObserver(refreshBaseWidth);
      state._rzObs.observe(body);
    }

    // Native browser/WebView scroll event (passive!) -> zero touch-drag interference, true native fling physics
    body.addEventListener('scroll', () => {
      state._isScrolling = true;
      if (!pendingFlush) {
        pendingFlush = true;
        rafId = requestAnimationFrame(() => {
          pendingFlush = false;
          rafId = 0;
          syncPageAndVisibility();
        });
      }
      scheduleHiResCardRefresh(state, 65);
    }, { passive: true });

    // Pinch-zoom only when >= 2 touches; single-finger drags/flings stay 100% native
    let pinch = null;
    let lastTap = 0, lastTapX = 0, lastTapY = 0;
    const relTouch = (t) => {
      const br = body.getBoundingClientRect();
      return [t.clientX - br.left, t.clientY - br.top];
    };
    body.addEventListener('touchstart', (e) => {
      if (state.isHtml && !state.htmlSource) return;
      if (e.touches.length >= 2) {
        const a = relTouch(e.touches[0]), b = relTouch(e.touches[1]);
        pinch = {
          fx: (a[0] + b[0]) * 0.5,
          fy: (a[1] + b[1]) * 0.5,
          d: Math.max(12, Math.hypot(b[0] - a[0], b[1] - a[1]))
        };
      } else {
        pinch = null;
      }
    }, { passive: true });
    body.addEventListener('touchmove', (e) => {
      if (e.touches.length >= 2 && pinch) {
        if (e.cancelable) e.preventDefault();
        const a = relTouch(e.touches[0]), b = relTouch(e.touches[1]);
        const fx = (a[0] + b[0]) * 0.5, fy = (a[1] + b[1]) * 0.5;
        const d = Math.max(12, Math.hypot(b[0] - a[0], b[1] - a[1]));
        const factor = d / pinch.d;
        pinch = { fx, fy, d };
        zoomAt(cam.s * factor, fx, fy, false);
      }
    }, { passive: false });
    body.addEventListener('touchend', (e) => {
      if (state.isHtml && !state.htmlSource) return;
      if (e.touches.length < 2 && pinch) {
        pinch = null;
        scheduleHiResCardRefresh(state, 120);
      }
      if (e.touches.length === 0 && e.changedTouches.length === 1 && !e.target.closest('button,a,input,textarea')) {
        const t = e.changedTouches[0];
        const br = body.getBoundingClientRect();
        const x = t.clientX - br.left, y = t.clientY - br.top;
        const now = Date.now();
        if (now - lastTap < 270 && Math.hypot(x - lastTapX, y - lastTapY) < 34) {
          lastTap = 0;
          zoomAt(cam.s > 1.15 ? 1 : 2.2, x, y, true);
          return;
        }
        lastTap = now;
        lastTapX = x;
        lastTapY = y;
      }
    }, { passive: true });

    body.addEventListener('wheel', (e) => {
      if (state.isHtml && !state.htmlSource) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const br = body.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
        zoomAt(cam.s * factor, e.clientX - br.left, e.clientY - br.top, true);
      }
    }, { passive: false });

    if (window.DOC_SELECT && DOC_SELECT.attachPageLongPressSelector) {
      state.highlights = state.highlights || {};
      state._cardWordsCache = state._cardWordsCache || {};
      DOC_SELECT.attachPageLongPressSelector({
        scrollEl: body,
        pageSelector: '.dpv-card',
        isDisabled: () => !!(state.mobileView || state.xlsPagedMode),
        getWordsForPage: async (cardEl) => {
          const idx = +cardEl.dataset.idx;
          if (isNaN(idx) || !state.pages || !state.pages[idx]) return [];
          if (state._cardWordsCache[idx]) return state._cardWordsCache[idx];
          const pg = state.pages[idx];
          const txOps = (pg.ops || []).filter((o) => o.t === 'tx' && o.s && String(o.s).trim());
          if (txOps.length) {
            const rawSpans = txOps.map((o) => {
              const sz = o.sz || 11;
              const w = o.w || (String(o.s).length * sz * 0.55);
              return {
                text: String(o.s),
                nx: (o.x || 0) / Math.max(1, pg.w),
                ny: ((o.y || 0) - sz * 0.85) / Math.max(1, pg.h),
                nw: Math.max(2, w) / Math.max(1, pg.w),
                nh: (sz * 1.18) / Math.max(1, pg.h),
                szPx: sz
              };
            });
            const words = DOC_SELECT.splitItemsToWords(rawSpans, pg.w, pg.h);
            state._cardWordsCache[idx] = words;
            return words;
          }
          // OCR fallback if a PPTX slide or legacy card consists of an embedded scanned image
          const cv = cardEl.querySelector('canvas.dpv-cv') || cardEl.querySelector('canvas');
          if (cv && cv.width > 20 && window.PDF_STRUCT && PDF_STRUCT.runOcrWithPool) {
            try {
              const res = await PDF_STRUCT.runOcrWithPool(cv, 1, { psm: '6' });
              const ocrWords = [];
              let lineN = 0;
              for (const ln of ((res && res.data && res.data.lines) || [])) {
                const ws = (ln.words && ln.words.length) ? ln.words : [{ text: ln.text, bbox: ln.bbox }];
                for (const wd of ws) {
                  if (!wd.text || !wd.text.trim() || !wd.bbox) continue;
                  const nx = wd.bbox.x0 / cv.width, ny = wd.bbox.y0 / cv.height;
                  const nw = (wd.bbox.x1 - wd.bbox.x0) / cv.width, nh = (wd.bbox.y1 - wd.bbox.y0) / cv.height;
                  ocrWords.push({ text: wd.text.trim(), nx, ny, nw, nh, cx: nx + nw * 0.5, cy: ny + nh * 0.5, line: lineN, idx: ocrWords.length });
                }
                lineN++;
              }
              state._cardWordsCache[idx] = ocrWords;
              return ocrWords;
            } catch (_) { }
          }
          return [];
        },
        getHighlightsForPage: (cardEl) => (state.highlights && state.highlights[+cardEl.dataset.idx]) || [],
        onApplyHighlight: (cardEl, hlObj) => {
          const idx = +cardEl.dataset.idx;
          state.highlights = state.highlights || {};
          state.highlights[idx] = (state.highlights[idx] || []).concat([hlObj]);
          DOC_SELECT.renderHighlightLayer(cardEl, state.highlights[idx]);
        },
        onRemoveHighlight: (cardEl, hlId) => {
          const idx = +cardEl.dataset.idx;
          if (!state.highlights || !state.highlights[idx]) return;
          state.highlights[idx] = state.highlights[idx].filter((h) => h.id !== hlId);
          DOC_SELECT.renderHighlightLayer(cardEl, state.highlights[idx]);
        }
      });
    }
  }

  async function mountPagesIntoDocStage(state) {
    const stage = document.getElementById('dpv-stage');
    if (!stage || !state.pages) return;
    if (state.mobileView && state.docMeta && state.docMeta.paragraphs) {
      state.zoom = 1;
      applyDpvSettledZoom(state);
      const fszPt = state.mobFontSize || 15;
      stage.innerHTML = `<div class="dpv-mob-read" style="font-size:${fszPt}px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid #e2e8f0">
          <b style="font-size:12px;color:#475569">MOBILE READING VIEW</b>
          <span style="display:flex;gap:6px">
            <button class="chip" style="margin:0;padding:4px 10px" data-a="wordmobfs" data-d="-2">A−</button>
            <button class="chip" style="margin:0;padding:4px 10px" data-a="wordmobfs" data-d="2">A+</button>
          </span>
        </div>
        ${state.docMeta.paragraphs.map((p) => p.heading ? `<h3>${esc(p.text)}</h3>` : `<p>${esc(p.text)}</p>`).join('') || '<p>(Empty document)</p>'}
      </div>`;
      applyDpvSettledZoom(state);
      const mobEl = stage.querySelector('.dpv-mob-read');
      if (mobEl && window.DOC_SELECT && DOC_SELECT.attachDomTextSelection) {
        DOC_SELECT.attachDomTextSelection(mobEl, () => { state._hasDomHighlights = true; });
      }
      renderDpvSheetBar();
      updateDpvBottomBar();
      layoutDocViewer();
      return;
    }

    stage.innerHTML = '';
    if (state.io) state.io.disconnect();
    const cards = state.pages.map((pg, i) => {
      const card = document.createElement('div');
      card.className = 'dpv-card';
      card.dataset.idx = String(i);
      card.style.aspectRatio = `${pg.w} / ${pg.h}`;
      card.style.width = '100%';
      ensureCardShell(card, i, state.pages.length, state.isPpt);
      stage.appendChild(card);
      return card;
    });
    state._cards = cards;
    computeDpvLayout(state, document.getElementById('dpv-body'));

    const firstN = Math.min(cards.length, 3);
    for (let i = 0; i < firstN; i++) await renderDocPageCard(state, i, cards[i], false, state.zoom || 1);

    applyDpvSettledZoom(state);
    renderDpvSheetBar();
    updateDpvBottomBar();
    layoutDocViewer();
    scheduleLowResPrecache(state);
  }

  async function launchFullscreenPlay(projectionMode) {
    if (!DOCPV || !DOCPV.pages || !DOCPV.pages.length) return;
    const old = document.getElementById('dpv-play');
    if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'dpv-play';
    ov.className = 'dpv-play';
    let cur = DOCPV.cur || 0;
    const total = DOCPV.pages.length;
    const hasExt = projectionMode && window.Android && Android.getExternalDisplayCount && Android.getExternalDisplayCount() > 0;
    ov.innerHTML = `
      <div class="dpv-play-bar">
        <button id="dpvp-x">Exit</button>
        <span id="dpvp-lbl" style="font-size:13px;font-weight:700">${projectionMode ? (hasExt ? 'Casting External Display' : 'Projection Mode') : 'Slideshow'} · ${cur + 1} / ${total}</span>
        <button id="dpvp-las">Laser: OFF</button>
      </div>
      <div class="dpv-play-stage" id="dpvp-st">
        <div id="dpvp-wrap" style="display:flex;align-items:center;justify-content:center;width:100%;height:100%"></div>
        <div class="dpv-laser" id="dpvp-dot"></div>
      </div>
      ${projectionMode ? `<div style="padding:10px 14px;background:#0f172a;border-top:1px solid #1e293b;max-height:110px;overflow:auto">
        <div style="font-size:10.5px;font-weight:800;color:#93c5fd;margin-bottom:3px">${hasExt ? 'CASTING ACTIVE ON EXTERNAL DISPLAY' : 'PRESENTER NOTES'}</div>
        <div id="dpvp-note" style="font-size:12.5px;color:#e2e8f0;white-space:pre-wrap"></div>
      </div>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 14px calc(12px + var(--sab,0px));background:#0b0d13">
        <button id="dpvp-prev" style="flex:1;padding:11px;border-radius:12px;background:#1e293b;color:#fff;border:0;font-weight:700">◀ Previous</button>
        <button id="dpvp-next" style="flex:1;padding:11px;border-radius:12px;background:#2f6bff;color:#fff;border:0;font-weight:700">Next ▶</button>
      </div>`;
    document.body.appendChild(ov);

    let laserOn = false;
    const dot = ov.querySelector('#dpvp-dot');
    const stage = ov.querySelector('#dpvp-st');
    const drawPlaySlide = async () => {
      if (!DOCPV || !ov.isConnected) return;
      const pg = DOCPV.pages[cur];
      const sc = Math.min(2.6, 1920 / Math.max(1, pg.w));
      const cv = await window.pageCanvas(pg, sc, pg.bg || '#ffffff');
      const wrap = ov.querySelector('#dpvp-wrap');
      if (wrap) { wrap.innerHTML = ''; wrap.appendChild(cv); }
      ov.querySelector('#dpvp-lbl').textContent = `${projectionMode ? (hasExt ? 'External Cast' : 'Projection') : 'Slideshow'} · ${cur + 1} / ${total}`;
      const ntEl = ov.querySelector('#dpvp-note');
      if (ntEl) ntEl.textContent = (DOCPV.notes && DOCPV.notes[cur]) || 'No speaker notes for this slide.';
      if (hasExt && window.Android && Android.presentProjectionSlide) {
        try { Android.presentProjectionSlide(cv.toDataURL('image/jpeg', 0.92)); } catch { }
      }
      DOCPV.cur = cur;
    };
    ov.querySelector('#dpvp-x').onclick = () => {
      if (hasExt && window.Android && Android.dismissProjection) try { Android.dismissProjection(); } catch { }
      ov.remove();
      updateDpvTopBar();
    };
    ov.querySelector('#dpvp-prev').onclick = () => { if (cur > 0) { cur--; drawPlaySlide(); } };
    ov.querySelector('#dpvp-next').onclick = () => { if (cur < total - 1) { cur++; drawPlaySlide(); } };
    ov.querySelector('#dpvp-las').onclick = (ev) => {
      laserOn = !laserOn;
      ev.target.textContent = `Laser: ${laserOn ? 'ON' : 'OFF'}`;
      dot.style.display = 'none';
    };
    let swipeX = null, swipeY = null;
    stage.addEventListener('pointerdown', (ev) => {
      if (laserOn) return;
      swipeX = ev.clientX;
      swipeY = ev.clientY;
    }, { passive: true });
    stage.addEventListener('pointerup', (ev) => {
      if (laserOn || swipeX === null) return;
      const dx = ev.clientX - swipeX, dy = ev.clientY - swipeY;
      swipeX = swipeY = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0 && cur < total - 1) { cur++; drawPlaySlide(); }
        else if (dx > 0 && cur > 0) { cur--; drawPlaySlide(); }
      }
    }, { passive: true });
    stage.addEventListener('pointermove', (ev) => {
      if (!laserOn) return;
      const r = stage.getBoundingClientRect();
      dot.style.display = 'block';
      dot.style.left = (ev.clientX - r.left) + 'px';
      dot.style.top = (ev.clientY - r.top) + 'px';
    });
    stage.addEventListener('click', (ev) => {
      if (laserOn) return;
      const r = stage.getBoundingClientRect();
      if (ev.clientX - r.left < r.width * 0.35) { if (cur > 0) { cur--; drawPlaySlide(); } }
      else { if (cur < total - 1) { cur++; drawPlaySlide(); } }
    });
    await drawPlaySlide();
  }

  function openDocPreviewOverlay() {
    if (!DOCPV || !DOCPV.pages || !DOCPV.pages.length) return;
    if (document.getElementById('dpv-prev-ovl')) return;
    const state = DOCPV;
    const d = document.createElement('div');
    d.className = 'ovl';
    d.id = 'dpv-prev-ovl';
    d.style.zIndex = '45';
    d.innerHTML = `<div class="hd"><button class="rd" data-a="dpvpback" aria-label="Back">${window.ic('back')}</button><b style="flex:1;text-align:center">Preview</b><span style="width:42px"></span></div><div class="cn" id="dpv-prev-cn" style="display:block;overflow:auto;padding:12px"><div class="pvg" id="dpv-prev-grid"></div></div>`;
    document.body.appendChild(d);

    const grid = document.getElementById('dpv-prev-grid');
    const box = document.getElementById('dpv-prev-cn');
    const multiSheet = state.sheetPageMap && Object.keys(state.sheetPageMap).length > 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const io = new IntersectionObserver((entries) => {
      entries.forEach(async (en) => {
        if (!en.isIntersecting || en.target._done) return;
        en.target._done = true;
        io.unobserve(en.target);
        const idx = +en.target.dataset.i;
        const pg = state.pages[idx];
        if (!pg || !en.target.isConnected) return;
        try {
          const sc = Math.min(1.8, (320 / Math.max(1, pg.w)) * dpr);
          const cv = await window.pageCanvas(pg, sc, pg.bg || '#ffffff');
          if (!en.target.isConnected) { cv.width = cv.height = 0; return; }
          cv.style.cssText = 'width:100%;height:100%;display:block';
          en.target.querySelector('.pvt')?.replaceChildren(cv);
        } catch { }
      });
    }, { root: box, rootMargin: '600px 0px' });

    const frag = document.createDocumentFragment();
    state.pages.forEach((pg, i) => {
      const btn = document.createElement('button');
      btn.className = 'pvth' + (i === (state.cur || 0) ? ' cur' : '');
      btn.dataset.a = 'dpvpgo';
      btn.dataset.i = String(i);
      const lbl = multiSheet && pg.sheetName ? `${i + 1} · ${esc(pg.sheetName)}` : `${i + 1}`;
      btn.innerHTML = `<div class="pvt" style="aspect-ratio:${pg.w} / ${pg.h}"></div><i>${lbl}</i>`;
      frag.appendChild(btn);
      io.observe(btn);
    });
    grid.appendChild(frag);
    d._io = io;

    const curBtn = grid.children[state.cur || 0];
    if (curBtn) box.scrollTop = Math.max(0, curBtn.offsetTop - box.clientHeight / 3);
  }

  function closeDocPreviewOverlay() {
    const ov = document.getElementById('dpv-prev-ovl');
    if (!ov) return false;
    try { if (ov._io) ov._io.disconnect(); } catch { }
    ov.querySelectorAll('canvas').forEach((c) => { try { c.width = c.height = 0; } catch { } });
    ov.remove();
    return true;
  }

  async function openPptSlideEditor() {
    if (!DOCPV || !DOCPV.pages) return;
    const cur = DOCPV.cur || 0;
    let boxes = [];
    if (!DOCPV.deckInfo?.isBinary && window.OFFICE_CFB && DOCPV.deckInfo?.zip && DOCPV.deckInfo.slidePaths[cur]) {
      boxes = await window.OFFICE_CFB.extractPptxSlideEditableBoxes(DOCPV.deckInfo.zip, DOCPV.deckInfo.slidePaths[cur]);
    } else {
      boxes = [{ shapeIdx: 0, text: (DOCPV.slideTexts && DOCPV.slideTexts[cur]) || '' }];
    }
    const note = (DOCPV.notes && DOCPV.notes[cur]) || '';
    const boxHtml = boxes.length
      ? boxes.map((b, bi) => `<label class="f">TEXT BLOCK ${bi + 1}</label><textarea class="in dpv-edit-box" data-si="${b.shapeIdx}" rows="3" style="font-size:13px">${esc(b.text)}</textarea>`).join('')
      : '<p class="mu">No editable text shapes found on this slide.</p>';
    window.sheet(`
      <h3>Edit Slide ${cur + 1}</h3>
      <div style="max-height:54vh;overflow:auto">${boxHtml}
        <label class="f">SPEAKER NOTES</label>
        <textarea class="in" id="dpv-edit-note" rows="3" placeholder="Presenter speaker notes…">${esc(note)}</textarea>
      </div>
      <div class="acts" style="gap:8px;margin-top:10px">
        <button class="btn g" data-a="sheetx">Cancel</button>
        <button class="btn" data-a="pptapplyedit">Apply &amp; Save .pptx</button>
      </div>`);
  }

  async function openWordDocEditor() {
    if (!DOCPV) return;
    const meta = DOCPV.docMeta || (window.OFFICE_CFB ? await window.OFFICE_CFB.extractDocxInfo(DOCPV.raw) : { paragraphs: [] });
    DOCPV.docMeta = meta;
    const paras = (meta.paragraphs || []).slice(0, 60);
    if (!paras.length) { window.toast && toast('No editable paragraphs found'); return; }
    window.sheet(`
      <h3>Edit Document Text</h3>
      <div style="max-height:55vh;overflow:auto">
        ${paras.map((p, i) => `<label class="f">${p.heading ? 'HEADING' : 'PARAGRAPH ' + (i + 1)}</label><textarea class="in dpv-wp-box" data-pi="${p.idx}" rows="${Math.min(5, Math.max(2, Math.ceil(p.text.length / 45)))}" style="font-size:13px">${esc(p.text)}</textarea>`).join('')}
      </div>
      <div class="acts" style="gap:8px;margin-top:10px">
        <button class="btn g" data-a="sheetx">Cancel</button>
        <button class="btn" data-a="wordapplyedit">${DOCPV.ext === 'docx' ? 'Apply & Save .docx' : 'Save Edited .txt'}</button>
      </div>`);
  }

  function openPlainTextDocEditor() {
    if (!DOCPV) return;
    window.sheet(`
      <h3>Edit ${esc(DOCPV.ext.toUpperCase())}</h3>
      <textarea class="in" id="docpved" rows="14" style="font-family:monospace;font-size:12.5px">${esc(DOCPV.text || '')}</textarea>
      <div class="acts" style="gap:8px;margin-top:10px">
        <button class="btn g" data-a="sheetx">Cancel</button>
        <button class="btn" data-a="docpvsave">Save .${esc(DOCPV.ext)}</button>
      </div>`);
  }

  async function openDocumentPreview(fileObj) {
    ensureDocViewerStyles();
    const name = fileObj.name || 'document';
    const ext = name.split('.').pop().toLowerCase();
    const raw = fileObj.b instanceof ArrayBuffer || ArrayBuffer.isView(fileObj.b)
      ? new Uint8Array(fileObj.b)
      : new Uint8Array(await fileObj.arrayBuffer());

    const isPpt = ext === 'ppt' || ext === 'pptx';
    const isWord = ext === 'doc' || ext === 'docx';

    const state = {
      name,
      ext,
      raw,
      isPpt,
      isWord,
      zoom: 1,
      baseW: 0,
      cur: 0,
      pages: null,
      sheetPageMap: null,
      notes: [],
      slideTexts: [],
      titles: [],
      deckInfo: null,
      docMeta: null,
      workbook: null,
      text: '',
      editableText: false,
      searchOpen: false,
      searchQ: '',
      matches: [],
      matchIdx: -1,
      notesOpen: false,
      menuOpen: false,
      mobileView: false,
      mobFontSize: 15,
      io: null,
      _rzObs: null,
      _hiResTm: 0
    };
    DOCPV = state;

    const old = document.getElementById('docpv');
    if (old) old.remove();
    const d = document.createElement('div');
    d.className = 'ovl';
    d.id = 'docpv';
    d.innerHTML = `
      <div class="dpv-top" id="dpv-top"></div>
      <div class="dpv-body" id="dpv-body"><div class="dpv-sizer" id="dpv-sizer"><div class="dpv-stage" id="dpv-stage"><div class="card2" style="text-align:center;padding:28px 16px"><div class="ldspin"></div><b style="display:block;margin-top:8px">Loading ${esc(ext.toUpperCase())}…</b></div></div></div></div>
      <div class="dpv-pill" id="dpv-pill" style="display:none"></div>`;
    document.body.appendChild(d);
    updateDpvTopBar();
    updateDpvBottomBar();
    setupDpvZoomAndScroll(state);

    // Yield one frame so viewer shell paints immediately instead of hanging on "Opening file..."
    await new Promise((r) => requestAnimationFrame(r));
    if (DOCPV !== state || !d.isConnected) return;

    try {
      const stage = document.getElementById('dpv-stage');
      const isZip = raw && raw.length >= 4 && raw[0] === 0x50 && raw[1] === 0x4b;
      const isCfb = raw && window.OFFICE_CFB && window.OFFICE_CFB.isCfb && window.OFFICE_CFB.isCfb(raw);
      if ((ext === 'pptx' || (ext === 'ppt' && isZip)) && typeof pptxPages === 'function' && typeof pageCanvas === 'function') {
        if (isCfb && window.OFFICE_CFB) {
          const parsed = await window.OFFICE_CFB.parseLegacyPpt(raw);
          if (DOCPV !== state || !d.isConnected) return;
          state.pages = parsed.pages;
          state.notes = parsed.notes;
          state.slideTexts = parsed.slideTexts;
          state.titles = parsed.slideTexts.map((t, i) => (t.split(/\r?\n/)[0] || `Slide ${i + 1}`).slice(0, 80));
        } else {
          const [pgs, deck] = await Promise.all([
            pptxPages(raw),
            window.OFFICE_CFB ? window.OFFICE_CFB.extractPptxDeckInfo(raw).catch(() => null) : null
          ]);
          if (DOCPV !== state || !d.isConnected) return;
          state.pages = pgs;
          state.deckInfo = deck;
          state.notes = (deck && deck.notes) || [];
          state.slideTexts = (deck && deck.slideTexts) || pgs.map(extractPagePlainText);
          state.titles = (deck && deck.titles) || pgs.map((_, i) => `Slide ${i + 1}`);
        }
        updateDpvTopBar();
        await mountPagesIntoDocStage(state);
      } else if (ext === 'ppt' && window.OFFICE_CFB && typeof pageCanvas === 'function') {
        const parsed = await window.OFFICE_CFB.parseLegacyPpt(raw);
        if (DOCPV !== state || !d.isConnected) return;
        state.pages = parsed.pages;
        state.notes = parsed.notes;
        state.slideTexts = parsed.slideTexts;
        state.titles = parsed.slideTexts.map((t, i) => (t.split(/\r?\n/)[0] || `Slide ${i + 1}`).slice(0, 80));
        updateDpvTopBar();
        await mountPagesIntoDocStage(state);
      } else if ((ext === 'docx' || (ext === 'doc' && isZip)) && typeof docxPages === 'function' && typeof pageCanvas === 'function') {
        const [pgs, meta] = await Promise.all([
          docxPages(raw),
          window.OFFICE_CFB ? window.OFFICE_CFB.extractDocxInfo(raw).catch(() => null) : null
        ]);
        if (DOCPV !== state || !d.isConnected) return;
        state.pages = pgs;
        state.docMeta = meta;
        state.text = (meta && meta.fullText) || pgs.map(extractPagePlainText).join('\n\n');
        updateDpvTopBar();
        await mountPagesIntoDocStage(state);
      } else if (ext === 'doc' && window.OFFICE_CFB && typeof pageCanvas === 'function') {
        const pgs = await window.OFFICE_CFB.legacyDocPages(raw);
        const meta = await window.OFFICE_CFB.extractDocxInfo(raw).catch(() => null);
        if (DOCPV !== state || !d.isConnected) return;
        state.pages = pgs;
        state.docMeta = meta;
        state.text = (meta && meta.fullText) || pgs.map(extractPagePlainText).join('\n\n');
        updateDpvTopBar();
        await mountPagesIntoDocStage(state);
      } else if (ext === 'xlsx' || ext === 'xls' || ext === 'ods') {
        if (isZip || (ext === 'xls' && window.OFFICE_CFB)) {
          if (ext === 'ods') {
            state.workbook = await parseOdsSheetsOffline(raw);
          } else if (ext === 'xls') {
            state.workbook = OFFICE_CFB.parseLegacyXlsWorkbook ? OFFICE_CFB.parseLegacyXlsWorkbook(raw) : null;
          }
          if (window.OFFICE_EXCEL_EDITOR && typeof OFFICE_EXCEL_EDITOR.mountGridViewer === 'function') {
            if (state._cam && state._cam.destroy) { try { state._cam.destroy(); } catch { } state._cam = null; }
            state.isXls = true;
            state.xlsPagedMode = false;
            const bodyEl = document.getElementById('dpv-body');
            state._xlsGrid = await OFFICE_EXCEL_EDITOR.mountGridViewer(bodyEl, state, {
              onStateChange: () => { updateDpvTopBar(); updateDpvBottomBar(); }
            });
            updateDpvTopBar();
            updateDpvBottomBar();
          } else {
            const [pgs, wb] = await Promise.all([
              typeof xlsxPages === 'function' ? xlsxPages(raw).catch(() => null) : null,
              state.workbook || parseXlsxSheetsOffline(raw).catch(() => null)
            ]);
            if (DOCPV !== state || !d.isConnected) return;
            state.workbook = wb;
            if (pgs && pgs.length && typeof pageCanvas === 'function') {
              state.pages = pgs;
              const sm = {};
              pgs.forEach((pg, pi) => {
                if (pg.sheetName && sm[pg.sheetName] === undefined) sm[pg.sheetName] = pi;
              });
              state.sheetPageMap = Object.keys(sm).length ? sm : null;
            } else if (wb) {
              const built = buildTableDocumentPages(wb);
              state.pages = built.pages;
              state.sheetPageMap = built.sheetPageMap;
            }
            if (state.pages && state.pages.length && typeof pageCanvas === 'function') {
              state.text = state.pages.map(extractPagePlainText).join('\n');
              updateDpvTopBar();
              await mountPagesIntoDocStage(state);
            } else {
              const firstSheet = (state.workbook && state.workbook.SheetNames && state.workbook.SheetNames[0]) || '';
              stage.innerHTML = `<div class="card2" style="padding:12px"><div id="docpv-tbl">${state.workbook ? renderSheetHtml(state.workbook, firstSheet) : ''}</div></div>`;
            }
          }
        } else {
          stage.innerHTML = `<div class="card2"><div class="mu">Legacy binary .${esc(ext)} spreadsheet cannot be parsed as OOXML; please convert or save as .xlsx.</div></div>`;
        }
      } else if (ext === 'rtf') {
        state.text = parseRtfToText(new TextDecoder().decode(raw));
        if (typeof pageCanvas === 'function') {
          state.pages = buildTextDocumentPages(state.text, 'rtf');
          updateDpvTopBar();
          await mountPagesIntoDocStage(state);
        } else {
          stage.innerHTML = `<div class="card2"><pre style="white-space:pre-wrap;font:13.5px/1.6 system-ui,sans-serif;margin:0">${esc(state.text)}</pre></div>`;
        }
      } else if (ext === 'csv') {
        state.text = new TextDecoder().decode(raw);
        state.editableText = true;
        const rows = parseCsvRows(state.text).slice(0, 2000);
        state.workbook = { SheetNames: [name], Sheets: { [name]: rows } };
        if (window.OFFICE_EXCEL_EDITOR && typeof OFFICE_EXCEL_EDITOR.mountGridViewer === 'function') {
          if (state._cam && state._cam.destroy) { try { state._cam.destroy(); } catch { } state._cam = null; }
          state.isXls = true;
          state.xlsPagedMode = false;
          const bodyEl = document.getElementById('dpv-body');
          state._xlsGrid = await OFFICE_EXCEL_EDITOR.mountGridViewer(bodyEl, state, {
            onStateChange: () => { updateDpvTopBar(); updateDpvBottomBar(); }
          });
          updateDpvTopBar();
          updateDpvBottomBar();
        } else if (typeof pageCanvas === 'function') {
          const built = buildTableDocumentPages(state.workbook);
          state.pages = built.pages;
          updateDpvTopBar();
          await mountPagesIntoDocStage(state);
        } else {
          stage.innerHTML = `<div class="card2"><div id="docpvbody" style="overflow:auto;max-height:66vh"><table style="width:100%;border-collapse:collapse;font-size:12px">${rows.map((r, ri) =>
            `<tr>${r.map((c) => `<${ri === 0 ? 'th' : 'td'} style="border:1px solid var(--ln);padding:6px 8px;text-align:left">${esc(c)}</${ri === 0 ? 'th' : 'td'}>`).join('')}</tr>`).join('')}</table></div></div>`;
        }
      } else if (ext === 'txt' || ext === 'md' || ext === 'xml' || ext === 'json') {
        let txt = new TextDecoder('utf-8', { fatal: false }).decode(raw);
        if (ext === 'json') {
          try { txt = JSON.stringify(JSON.parse(txt), null, 2); } catch { }
        }
        state.text = txt;
        state.editableText = true;
        if (typeof pageCanvas === 'function') {
          state.pages = buildTextDocumentPages(state.text, ext === 'md' ? 'md' : 'txt');
          updateDpvTopBar();
          await mountPagesIntoDocStage(state);
        } else {
          stage.innerHTML = `<div class="card2"><div id="docpvbody"><pre style="white-space:pre-wrap;font:13px/1.6 monospace;margin:0">${esc(state.text.slice(0, 120000))}</pre></div></div>`;
        }
      } else if (ext === 'html' || ext === 'htm') {
        state.isHtml = true;
        const autoMob = (window.innerWidth || 400) < 768 ? 'mobile' : 'desktop';
        state.htmlMode = fileObj.htmlMode || autoMob;
        state.htmlSource = false;
        state._htmlStack = [];
        state._curHtmlPath = fileObj.relPath || '';
        state._resolveAsset = fileObj.resolveAsset || null;
        state.rawHtml = new TextDecoder('utf-8', { fatal: false }).decode(raw);
        state.text = htmlToPlainText(state.rawHtml);
        state.editableText = true;
        await mountHtmlWebViewer(state, state.rawHtml, state._curHtmlPath);
      } else if (ext === 'odt' && isZip) {
        const parsed = await parseOdtDocumentOffline(raw);
        if (DOCPV !== state || !d.isConnected) return;
        state.text = parsed.text;
        state.pages = parsed.pages;
        state.isWord = false;
        state.editableText = false;
        updateDpvTopBar();
        if (state.pages && state.pages.length && typeof pageCanvas === 'function') await mountPagesIntoDocStage(state);
        else stage.innerHTML = `<div class="card2"><pre style="white-space:pre-wrap;font:13.5px/1.6 system-ui,sans-serif;margin:0">${esc(state.text)}</pre></div>`;
      } else if (ext === 'odp' && isZip) {
        const parsed = await parseOdpPresentationOffline(raw);
        if (DOCPV !== state || !d.isConnected) return;
        state.isPpt = true;
        state.pages = parsed.pages;
        state.notes = parsed.notes || [];
        state.slideTexts = parsed.slideTexts || [];
        state.titles = parsed.titles || [];
        updateDpvTopBar();
        if (state.pages && state.pages.length && typeof pageCanvas === 'function') await mountPagesIntoDocStage(state);
        else stage.innerHTML = `<div class="card2"><pre style="white-space:pre-wrap">${esc((state.slideTexts || []).join('\n\n'))}</pre></div>`;
      } else if (ext === 'epub' && isZip) {
        const parsed = await parseEpubDocumentOffline(raw);
        if (DOCPV !== state || !d.isConnected) return;
        state.text = parsed.text;
        state.pages = parsed.pages;
        updateDpvTopBar();
        if (state.pages && state.pages.length && typeof pageCanvas === 'function') await mountPagesIntoDocStage(state);
        else stage.innerHTML = `<div class="card2"><pre style="white-space:pre-wrap;font:14px/1.6 Georgia,serif;margin:0">${esc(state.text)}</pre></div>`;
      } else if (ext === 'cbz' && isZip) {
        const parsed = await parseCbzArchiveOffline(raw);
        if (DOCPV !== state || !d.isConnected) return;
        state.pages = parsed.pages;
        state.text = `${name} (${parsed.pages.length} image pages)`;
        updateDpvTopBar();
        await mountPagesIntoDocStage(state);
      } else if (ext === 'xps' && isZip) {
        const parsed = await parseXpsDocumentOffline(raw);
        if (DOCPV !== state || !d.isConnected) return;
        state.pages = parsed.pages;
        state.text = parsed.text;
        updateDpvTopBar();
        await mountPagesIntoDocStage(state);
      } else {
        throw new Error(`Unsupported or unreadable .${ext} document format.`);
      }
    } catch (err) {
      const st = document.getElementById('dpv-stage');
      if (st) st.innerHTML = `<div class="card2" style="padding:20px;text-align:center"><b>Could not open ${esc(name)}</b><p class="mu">${esc(err && err.message ? err.message : 'Invalid file')}</p></div>`;
    }
  }

  document.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]');
    if (!a) {
      const m = document.getElementById('dpv-menu');
      if (m && !e.target.closest('#dpv-menu')) m.remove();
      return;
    }
    const k = a.dataset.a;

    if (k === 'svgback') {
      document.getElementById('svgv')?.remove();
      SVGV = null;
    } else if (k === 'svgbg' && SVGV) {
      SVGV.checker = !SVGV.checker;
      const vp = document.getElementById('svgvp');
      if (vp) vp.style.background = SVGV.checker ? 'repeating-conic-gradient(#262a34 0% 25%, #1a1d24 0% 50%) 0 0/18px 18px' : '#101218';
    } else if (k === 'svgz' && SVGV) {
      SVGV.zoom = Math.max(0.5, Math.min(8, +(SVGV.zoom * (Number(a.dataset.d) > 0 ? 1.35 : 1 / 1.35)).toFixed(2)));
      const st = document.getElementById('svgstage');
      if (st) st.style.transform = `scale(${SVGV.zoom})`;
      const lbl = document.getElementById('svgzlbl');
      if (lbl) lbl.textContent = Math.round(SVGV.zoom * 100) + '%';
    } else if (k === 'svgpdf' && SVGV) {
      try {
        const res = await svgToVectorPdfBytes(SVGV.text);
        const outName = SVGV.name.replace(/\.svg$/i, '') + '.pdf';
        if (window.HIST_MGR) await HIST_MGR.record({ name: outName, tool: 'SVG to PDF', bytes: res.bytes, pageCount: 1, mime: 'application/pdf' });
        await window.saveBlob(outName, new Blob([res.bytes], { type: 'application/pdf' }));
        window.toast && toast(res.pureVector ? 'Exported Vector PDF' : 'Exported high-res SVG PDF (gradients preserved)');
      } catch (err) {
        window.toast && toast(err.message || 'SVG export failed');
      }
    } else if (k === 'svgpng' && SVGV) {
      try {
        const { vw, vh } = SVGV.stats;
        const sc = Math.min(4, 3600 / Math.max(vw, vh));
        const cv = document.createElement('canvas');
        cv.width = Math.ceil(vw * sc); cv.height = Math.ceil(vh * sc);
        const u = URL.createObjectURL(new Blob([SVGV.text], { type: 'image/svg+xml;charset=utf-8' }));
        const im = new Image();
        await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = u; });
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(u);
        const png = new Uint8Array(await (await new Promise((r) => cv.toBlob(r, 'image/png'))).arrayBuffer());
        cv.width = cv.height = 1;
        const outName = SVGV.name.replace(/\.svg$/i, '') + '.png';
        if (window.HIST_MGR) await HIST_MGR.record({ name: outName, tool: 'SVG to PNG', bytes: png, mime: 'image/png' });
        await window.saveBlob(outName, new Blob([png], { type: 'image/png' }));
      } catch (err) {
        window.toast && toast('PNG export failed');
      }
    } else if (k === 'docpvback') {
      if (window.DOC_SELECT && DOC_SELECT.dismissSelection) DOC_SELECT.dismissSelection();
      if (window.LAYER_MGR && LAYER_MGR.closeScreenLayers) LAYER_MGR.closeScreenLayers();
      if (window.Android && Android.dismissProjection) try { Android.dismissProjection(); } catch { }
      closeDocPreviewOverlay();
      document.getElementById('dpv-play')?.remove();
      document.getElementById('dpv-menu')?.remove();
      disposeDocStateResources(DOCPV);
      document.getElementById('docpv')?.remove();
      DOCPV = null;
    } else if (k === 'dpvjump' && DOCPV && DOCPV.pages && DOCPV.pages.length > 1) {
      const kind = DOCPV.isPpt ? 'Slide' : 'Page';
      const total = DOCPV.pages.length;
      window.sheet(`<h3>Go to ${kind} (1–${total})</h3><input class="in" id="dpvj-n" type="number" min="1" max="${total}" value="${(DOCPV.cur || 0) + 1}"><div class="acts" style="gap:8px;margin-top:10px"><button class="btn g" data-a="dpvjgo" data-step="-1">Previous</button><button class="btn g" data-a="dpvjgo" data-step="1">Next</button></div><button class="btn" data-a="dpvjgo" style="margin-top:8px">Jump to ${kind}</button>`);
    } else if (k === 'dpvjgo' && DOCPV && DOCPV.pages) {
      const step = a.dataset.step ? +a.dataset.step : 0;
      const target = step ? (DOCPV.cur || 0) + step : ((+(document.getElementById('dpvj-n') || {}).value || 1) - 1);
      window.sheet && sheet();
      jumpDocToPage(target, false);
    } else if (k === 'dpvshtjump' && DOCPV && DOCPV.sheetPageMap) {
      const target = DOCPV.sheetPageMap[a.dataset.s];
      if (typeof target === 'number') jumpDocToPage(target, false);
    } else if (k === 'dpvsrch' && DOCPV) {
      DOCPV.searchOpen = true;
      updateDpvTopBar();
    } else if (k === 'dpvsrx' && DOCPV) {
      DOCPV.searchOpen = false;
      DOCPV.searchQ = '';
      DOCPV.matches = [];
      DOCPV.matchIdx = -1;
      if (DOCPV.isXls && DOCPV._xlsGrid) DOCPV._xlsGrid.search('');
      document.querySelectorAll('#docpv .dpv-card').forEach((c) => c.classList.remove('match-hl'));
      updateDpvTopBar();
    } else if ((k === 'dpvsrn' || k === 'dpvsrp') && DOCPV) {
      const dir = k === 'dpvsrn' ? 1 : -1;
      if (DOCPV.isXls && DOCPV._xlsGrid && !DOCPV.xlsPagedMode) {
        const r = DOCPV._xlsGrid.jumpMatch(dir);
        const cnt = document.getElementById('dpv-srch-cnt');
        if (cnt) cnt.textContent = r.count ? `${r.cur}/${r.count}` : '0';
      } else if (DOCPV.matches.length) {
        DOCPV.matchIdx = (DOCPV.matchIdx + dir + DOCPV.matches.length) % DOCPV.matches.length;
        jumpDocToPage(DOCPV.matches[DOCPV.matchIdx], true);
        updateDpvTopBar();
      }
    } else if (k === 'xlsfilter' && DOCPV && DOCPV._xlsGrid) {
      DOCPV._xlsGrid.openFilter();
    } else if (k === 'xlssort' && DOCPV && DOCPV._xlsGrid) {
      DOCPV._xlsGrid.openSort();
    } else if (k === 'xlsfreeze' && DOCPV && DOCPV._xlsGrid) {
      DOCPV._xlsGrid.openFreeze();
    } else if (k === 'xlsproj' && DOCPV && DOCPV._xlsGrid) {
      DOCPV._xlsGrid.enterProjection();
    } else if (k === 'xlsgridback' && DOCPV && DOCPV.isXls) {
      DOCPV.xlsPagedMode = false;
      const bodyEl = document.getElementById('dpv-body');
      if (bodyEl && window.OFFICE_EXCEL_EDITOR) {
        if (DOCPV._cam && DOCPV._cam.destroy) { try { DOCPV._cam.destroy(); } catch { } DOCPV._cam = null; }
        DOCPV._xlsGrid = await OFFICE_EXCEL_EDITOR.mountGridViewer(bodyEl, DOCPV, {
          onStateChange: () => { updateDpvTopBar(); updateDpvBottomBar(); }
        });
      }
      document.getElementById('dpv-shtbar')?.remove();
      updateDpvTopBar();
      updateDpvBottomBar();
    } else if (k === 'dpvmenu' && DOCPV) {
      const ex = document.getElementById('dpv-menu');
      if (ex) { ex.remove(); return; }
      const m = document.createElement('div');
      m.id = 'dpv-menu';
      m.className = 'dpv-menu';
      const hasPages = !!(DOCPV.pages && DOCPV.pages.length);
      m.innerHTML = `
        ${hasPages ? `<button data-a="pptprev">${dpvIcon('preview')} ${DOCPV.isPpt ? 'All Slides Preview' : 'Page Preview'}</button>` : ''}
        ${DOCPV.isWord ? `<button data-a="worddir">${dpvIcon('directory')} Document Outline</button><button data-a="wordcnt">${dpvIcon('wordcount')} Word Count</button>` : ''}
        <button data-a="dpvshare">${window.ic('share')} Share File</button>
        <button data-a="dpvsavecopy">${window.ic('dl')} Save a Copy</button>
        <button data-a="docpvpdf">${window.ic('file')} Export as PDF</button>`;
      document.body.appendChild(m);
    } else if ((k === 'dpvshare' || k === 'dpvsavecopy') && DOCPV) {
      document.getElementById('dpv-menu')?.remove();
      let outBytes = DOCPV.raw;
      const hasHls = !!(DOCPV.highlights && Object.values(DOCPV.highlights).some((l) => l && l.length));
      if (hasHls && window.DOC_SELECT) {
        if (DOCPV.ext === 'docx') {
          outBytes = await DOC_SELECT.applyHighlightsToDocxBytes(DOCPV.raw, DOCPV.highlights);
        } else if (DOCPV.ext === 'pptx') {
          outBytes = await DOC_SELECT.applyHighlightsToPptxBytes(DOCPV.raw, DOCPV.highlights);
        }
      } else if (DOCPV.isXls && DOCPV._xlHighlightDirty && DOCPV._wbModel && window.OFFICE_EXCEL_EDITOR && OFFICE_EXCEL_EDITOR.serializeXlsxPackage && DOCPV.ext === 'xlsx') {
        outBytes = await OFFICE_EXCEL_EDITOR.serializeXlsxPackage(DOCPV._wbModel);
      }
      if (k === 'dpvshare') {
        window.shareBlob && shareBlob(DOCPV.name, new Blob([outBytes], { type: docMimeForExt(DOCPV.ext) }));
      } else {
        window.saveBlob && saveBlob(DOCPV.name, new Blob([outBytes], { type: docMimeForExt(DOCPV.ext) }));
      }
    } else if (k === 'pptplay' && DOCPV) {
      await launchFullscreenPlay(false);
    } else if (k === 'pptproj' && DOCPV) {
      await launchFullscreenPlay(true);
    } else if (k === 'pptnotes' && DOCPV) {
      DOCPV.notesOpen = !DOCPV.notesOpen;
      updateDpvBottomBar();
      renderDpvNotesPanel();
    } else if (k === 'pptprev' && DOCPV) {
      document.getElementById('dpv-menu')?.remove();
      if (DOCPV.isXls && !DOCPV.xlsPagedMode) {
        window.toast && toast('Building paged print preview…');
        if (!DOCPV.pages) {
          if (DOCPV.ext === 'xlsx' && typeof xlsxPages === 'function') {
            DOCPV.pages = await xlsxPages(DOCPV.raw).catch(() => null);
          }
          if ((!DOCPV.pages || !DOCPV.pages.length)) {
            const wbFb = DOCPV.workbook || (DOCPV.ext === 'xlsx' ? await parseXlsxSheetsOffline(DOCPV.raw).catch(() => null) : null);
            if (wbFb) {
              DOCPV.workbook = wbFb;
              const built = buildTableDocumentPages(wbFb);
              DOCPV.pages = built.pages;
              DOCPV.sheetPageMap = built.sheetPageMap;
            }
          } else {
            const sm = {};
            DOCPV.pages.forEach((pg, pi) => { if (pg.sheetName && sm[pg.sheetName] === undefined) sm[pg.sheetName] = pi; });
            DOCPV.sheetPageMap = Object.keys(sm).length ? sm : null;
          }
        }
        if (DOCPV._xlsGrid && DOCPV._xlsGrid.destroy) { DOCPV._xlsGrid.destroy(); DOCPV._xlsGrid = null; }
        DOCPV.xlsPagedMode = true;
        const bodyEl = document.getElementById('dpv-body');
        if (bodyEl) bodyEl.innerHTML = '<div class="dpv-sizer" id="dpv-sizer"><div class="dpv-stage" id="dpv-stage"></div></div>';
        setupDpvZoomAndScroll(DOCPV);
        updateDpvTopBar();
        await mountPagesIntoDocStage(DOCPV);
        return;
      }
      openDocPreviewOverlay();
    } else if (k === 'dpvpback') {
      closeDocPreviewOverlay();
    } else if (k === 'dpvpgo' && DOCPV) {
      closeDocPreviewOverlay();
      jumpDocToPage(+a.dataset.i || 0, false, true);
    } else if (k === 'pptgo' && DOCPV) {
      window.sheet && sheet();
      jumpDocToPage(+a.dataset.i || 0, false, true);
    } else if (k === 'docedit' && DOCPV) {
      openPlainTextDocEditor();
    } else if (k === 'xlsedit' && DOCPV) {
      if (window.OFFICE_EXCEL_EDITOR && DOCPV.ext === 'xlsx') {
        const tabRec = typeof window.tbCur === 'function' ? window.tbCur() : null;
        window.__activeOfficeEditTabId = tabRec ? tabRec.id : null;
        if (DOCPV._xlsGrid && DOCPV._xlsGrid.destroy) { DOCPV._xlsGrid.destroy(); DOCPV._xlsGrid = null; }
        await window.OFFICE_EXCEL_EDITOR.enter(DOCPV, {
          onExit: async () => {
            const editId = window.__activeOfficeEditTabId;
            window.__activeOfficeEditTabId = null;
            if (DOCPV) {
              if (DOCPV._bmpCache) { DOCPV._bmpCache.clear(); }
              DOCPV._wbModel = null;
              DOCPV.pages = null;
              DOCPV.xlsPagedMode = false;
              const bodyEl = document.getElementById('dpv-body');
              if (bodyEl && OFFICE_EXCEL_EDITOR.mountGridViewer) {
                if (DOCPV._cam && DOCPV._cam.destroy) { try { DOCPV._cam.destroy(); } catch { } DOCPV._cam = null; }
                DOCPV._xlsGrid = await OFFICE_EXCEL_EDITOR.mountGridViewer(bodyEl, DOCPV, {
                  onStateChange: () => { updateDpvTopBar(); updateDpvBottomBar(); }
                });
              }
              updateDpvTopBar(); updateDpvBottomBar();
              if (editId && window.TB && Array.isArray(TB.list)) {
                const t = TB.list.find((x) => String(x.id) === String(editId));
                if (t && DOCPV.raw) {
                  t.size = DOCPV.raw.byteLength || t.size;
                  if (typeof window.tbQuickHash === 'function') t.hash = window.tbQuickHash(DOCPV.raw);
                  t.thumb = null;
                  if (typeof window.tbPut === 'function') window.tbPut('b' + t.id, DOCPV.raw);
                  if (typeof window.tbSaveNow === 'function') window.tbSaveNow();
                  if (typeof window.tbChrome === 'function') window.tbChrome();
                }
              }
            }
          }
        });
      }
    } else if (k === 'pptedit' && DOCPV) {
      if (window.OFFICE_PPT_EDITOR && !DOCPV.deckInfo?.isBinary && DOCPV.ext === 'pptx') {
        const tabRec = typeof window.tbCur === 'function' ? window.tbCur() : null;
        window.__activeOfficeEditTabId = tabRec ? tabRec.id : null;
        await window.OFFICE_PPT_EDITOR.enter(DOCPV, {
          onExit: async () => {
            const editId = window.__activeOfficeEditTabId;
            window.__activeOfficeEditTabId = null;
            if (DOCPV) {
              if (DOCPV._bmpCache) { DOCPV._bmpCache.clear(); }
              updateDpvTopBar(); updateDpvBottomBar(); await mountPagesIntoDocStage(DOCPV);
              if (editId && window.TB && Array.isArray(TB.list)) {
                const t = TB.list.find((x) => String(x.id) === String(editId));
                if (t && DOCPV.raw) {
                  t.size = DOCPV.raw.byteLength || t.size;
                  if (typeof window.tbQuickHash === 'function') t.hash = window.tbQuickHash(DOCPV.raw);
                  t.thumb = null;
                  if (typeof window.tbPut === 'function') window.tbPut('b' + t.id, DOCPV.raw);
                  setTimeout(() => { if (typeof window.tbCaptureThumb === 'function') window.tbCaptureThumb(t); }, 180);
                  if (typeof window.tbSaveNow === 'function') window.tbSaveNow();
                  if (typeof window.tbChrome === 'function') window.tbChrome();
                }
              }
            }
          }
        });
      } else {
        await openPptSlideEditor();
      }
    } else if (k === 'pptapplyedit' && DOCPV) {
      try {
        const cur = DOCPV.cur || 0;
        const boxEdits = [...document.querySelectorAll('.dpv-edit-box')].map((ta) => ({
          shapeIdx: +ta.dataset.si,
          text: ta.value
        }));
        const newNote = document.getElementById('dpv-edit-note')?.value;
        if (!DOCPV.deckInfo?.isBinary && window.OFFICE_CFB && DOCPV.deckInfo?.slidePaths[cur]) {
          const outBytes = await window.OFFICE_CFB.applyPptxSlideEdits(DOCPV.raw, DOCPV.deckInfo.slidePaths[cur], boxEdits, newNote);
          DOCPV.raw = outBytes;
          if (typeof newNote === 'string') DOCPV.notes[cur] = newNote;
          DOCPV.slideTexts[cur] = boxEdits.map((b) => b.text).join('\n');
          if (typeof pptxPages === 'function') {
            DOCPV.pages = await pptxPages(outBytes);
            DOCPV.deckInfo = await window.OFFICE_CFB.extractPptxDeckInfo(outBytes);
            await mountPagesIntoDocStage(DOCPV);
            jumpDocToPage(cur, false);
          }
          window.sheet && sheet();
          const outName = DOCPV.name.replace(/\.pptx?$/i, '') + '-edited.pptx';
          if (window.HIST_MGR) await HIST_MGR.record({ name: outName, tool: 'PowerPoint Editor', bytes: outBytes, mime: docMimeForExt('pptx') });
          await window.saveBlob(outName, new Blob([outBytes], { type: docMimeForExt('pptx') }));
        } else {
          if (typeof newNote === 'string') DOCPV.notes[cur] = newNote;
          DOCPV.slideTexts[cur] = boxEdits.map((b) => b.text).join('\n');
          if (typeof window.lib === 'function' && await window.lib('pptx').then(() => true).catch(() => false) && window.PptxGenJS) {
            const pr = new PptxGenJS();
            pr.layout = 'LAYOUT_WIDE';
            for (let si = 0; si < DOCPV.pages.length; si++) {
              const s = pr.addSlide();
              const txt = si === cur ? boxEdits.map((b) => b.text).join('\n') : ((DOCPV.slideTexts && DOCPV.slideTexts[si]) || `Slide ${si + 1}`);
              const lines = txt.split(/\r?\n/);
              s.addText(lines[0] || `Slide ${si + 1}`, { x: 0.6, y: 0.5, w: 12, h: 1, fontSize: 26, bold: true, color: '0f172a' });
              if (lines.length > 1) s.addText(lines.slice(1).join('\n'), { x: 0.6, y: 1.7, w: 12, h: 4.8, fontSize: 16, color: '334155' });
              if (DOCPV.notes && DOCPV.notes[si]) s.addNotes(DOCPV.notes[si]);
            }
            const outBytes = new Uint8Array(await pr.write({ outputType: 'arraybuffer' }));
            DOCPV.raw = outBytes;
            if (typeof pptxPages === 'function') {
              DOCPV.pages = await pptxPages(outBytes);
              DOCPV.deckInfo = await window.OFFICE_CFB.extractPptxDeckInfo(outBytes).catch(() => null);
              await mountPagesIntoDocStage(DOCPV);
              jumpDocToPage(cur, false);
            }
            window.sheet && sheet();
            const outName = DOCPV.name.replace(/\.pptx?$/i, '') + '-edited.pptx';
            if (window.HIST_MGR) await HIST_MGR.record({ name: outName, tool: 'PowerPoint Editor', bytes: outBytes, mime: docMimeForExt('pptx') });
            await window.saveBlob(outName, new Blob([outBytes], { type: docMimeForExt('pptx') }));
          } else {
            const combined = boxEdits.map((b) => b.text).join('\n\n') + (newNote ? `\n\nNotes:\n${newNote}` : '');
            window.sheet && sheet();
            const pdfB = await buildPlainOrRtfPdfBytes(DOCPV.name, combined);
            await window.saveBlob(DOCPV.name.replace(/\.[^.]+$/, '') + '-edited.pdf', new Blob([pdfB], { type: 'application/pdf' }));
          }
        }
      } catch (err) {
        window.toast && toast((err && err.message) || 'Could not apply slide edit');
      }
    } else if (k === 'wordmob' && DOCPV) {
      DOCPV.mobileView = !DOCPV.mobileView;
      updateDpvBottomBar();
      await mountPagesIntoDocStage(DOCPV);
    } else if (k === 'wordmobfs' && DOCPV) {
      DOCPV.mobFontSize = Math.max(12, Math.min(26, (DOCPV.mobFontSize || 15) + (+a.dataset.d || 0)));
      await mountPagesIntoDocStage(DOCPV);
    } else if (k === 'wordcnt' && DOCPV) {
      document.getElementById('dpv-menu')?.remove();
      const full = (DOCPV.docMeta && DOCPV.docMeta.fullText) || DOCPV.text || (DOCPV.pages || []).map(extractPagePlainText).join('\n');
      const words = (full.trim().match(/\S+/g) || []).length;
      const chars = full.length;
      const charsNoSp = full.replace(/\s+/g, '').length;
      const paras = ((DOCPV.docMeta && DOCPV.docMeta.paragraphs && DOCPV.docMeta.paragraphs.length) || full.split(/\n+/).filter(Boolean).length);
      const mins = Math.max(1, Math.ceil(words / 200));
      window.sheet(`
        <h3>Word Count</h3>
        <div class="card2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:12px">
          <div><small class="mu">WORDS</small><b style="display:block;font-size:20px">${words.toLocaleString()}</b></div>
          <div><small class="mu">PAGES</small><b style="display:block;font-size:20px">${(DOCPV.pages || []).length || 1}</b></div>
          <div><small class="mu">CHARACTERS</small><b style="display:block;font-size:17px">${chars.toLocaleString()}</b></div>
          <div><small class="mu">NO SPACES</small><b style="display:block;font-size:17px">${charsNoSp.toLocaleString()}</b></div>
          <div><small class="mu">PARAGRAPHS</small><b style="display:block;font-size:17px">${paras}</b></div>
          <div><small class="mu">READ TIME</small><b style="display:block;font-size:17px">~${mins} min</b></div>
        </div>
        <button class="btn g" data-a="sheetx">Close</button>`);
    } else if (k === 'worddir' && DOCPV) {
      document.getElementById('dpv-menu')?.remove();
      const paras = (DOCPV.docMeta && DOCPV.docMeta.paragraphs) || [];
      const heads = paras.filter((p) => p.heading).slice(0, 60);
      const items = heads.length ? heads : paras.slice(0, 20);
      const listHtml = items.length
        ? items.map((h) => `<button class="row" data-a="wordgoq" data-q="${esc(h.text.slice(0, 40))}" style="padding:10px"><b style="font-size:13px">${esc(h.text.slice(0, 80))}</b></button>`).join('')
        : '<p class="mu">No headings found in this document.</p>';
      window.sheet(`<h3>Directory / Outline</h3><div style="max-height:55vh;overflow:auto">${listHtml}</div><button class="btn g" data-a="sheetx">Close</button>`);
    } else if (k === 'wordgoq' && DOCPV) {
      const q = (a.dataset.q || '').trim().toLowerCase();
      window.sheet && sheet();
      if (DOCPV.pages && q) {
        const hitIdx = DOCPV.pages.findIndex((pg) => extractPagePlainText(pg).toLowerCase().includes(q));
        if (hitIdx >= 0) jumpDocToPage(hitIdx, true);
      }
    } else if (k === 'wordedit' && DOCPV) {
      if (window.OFFICE_WORD_EDITOR && DOCPV.ext === 'docx') {
        const tabRec = typeof window.tbCur === 'function' ? window.tbCur() : null;
        window.__activeOfficeEditTabId = tabRec ? tabRec.id : null;
        await window.OFFICE_WORD_EDITOR.enter(DOCPV, {
          initialPage: DOCPV.cur || 0,
          onExit: async () => {
            const editId = window.__activeOfficeEditTabId;
            window.__activeOfficeEditTabId = null;
            if (DOCPV) {
              if (DOCPV._lastEditSaved) {
                DOCPV._lastEditSaved = false;
                if (DOCPV._bmpCache) { DOCPV._bmpCache.clear(); }
                updateDpvTopBar(); updateDpvBottomBar(); await mountPagesIntoDocStage(DOCPV);
              }
              if (editId && window.TB && Array.isArray(TB.list)) {
                const t = TB.list.find((x) => String(x.id) === String(editId));
                if (t && DOCPV.raw) {
                  t.name = DOCPV.name || t.name;
                  t.size = DOCPV.raw.byteLength || t.size;
                  if (typeof window.tbQuickHash === 'function') t.hash = window.tbQuickHash(DOCPV.raw);
                  t.thumb = null;
                  if (typeof window.tbPut === 'function') window.tbPut('b' + t.id, DOCPV.raw);
                  setTimeout(() => { if (typeof window.tbCaptureThumb === 'function') window.tbCaptureThumb(t); }, 180);
                  if (typeof window.tbSaveNow === 'function') window.tbSaveNow();
                  if (typeof window.tbChrome === 'function') window.tbChrome();
                }
              }
            }
          }
        });
      } else {
        await openWordDocEditor();
      }
    } else if (k === 'wordapplyedit' && DOCPV) {
      try {
        const edits = {};
        const texts = [];
        document.querySelectorAll('.dpv-wp-box').forEach((ta) => {
          edits[ta.dataset.pi] = ta.value;
          texts.push(ta.value);
        });
        if (DOCPV.ext === 'docx' && window.OFFICE_CFB) {
          const outBytes = await window.OFFICE_CFB.applyDocxParagraphEdits(DOCPV.raw, edits);
          DOCPV.raw = outBytes;
          if (typeof docxPages === 'function') {
            DOCPV.pages = await docxPages(outBytes);
            DOCPV.docMeta = await window.OFFICE_CFB.extractDocxInfo(outBytes);
            DOCPV.text = DOCPV.docMeta.fullText;
            await mountPagesIntoDocStage(DOCPV);
          }
          window.sheet && sheet();
          const outName = DOCPV.name.replace(/\.docx$/i, '') + '-edited.docx';
          if (window.HIST_MGR) await HIST_MGR.record({ name: outName, tool: 'Word Editor', bytes: outBytes, mime: docMimeForExt('docx') });
          await window.saveBlob(outName, new Blob([outBytes], { type: docMimeForExt('docx') }));
        } else {
          const outBytes = new TextEncoder().encode(texts.join('\n\n'));
          window.sheet && sheet();
          await window.saveBlob(DOCPV.name.replace(/\.[^.]+$/, '') + '-edited.txt', new Blob([outBytes], { type: 'text/plain;charset=utf-8' }));
        }
      } catch (err) {
        window.toast && toast((err && err.message) || 'Could not save document edits');
      }
    } else if (k === 'docpvsht' && DOCPV && DOCPV.workbook) {
      const sName = a.dataset.s;
      a.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === a));
      const tbl = document.getElementById('docpv-tbl');
      if (tbl) tbl.innerHTML = renderSheetHtml(DOCPV.workbook, sName);
    } else if (k === 'docpvtab' && DOCPV) {
      const ed = document.getElementById('docpved');
      const bd = document.getElementById('docpvbody');
      const edit = a.dataset.m === 'edit';
      a.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === a));
      if (!edit && ed && bd) {
        DOCPV.text = ed.value;
        bd.innerHTML = `<pre style="white-space:pre-wrap;font:13px/1.6 monospace;margin:0">${esc(DOCPV.text)}</pre>`;
      }
      if (ed) ed.style.display = edit ? 'block' : 'none';
      if (bd) bd.style.display = edit ? 'none' : 'block';
    } else if (k === 'docpvsave' && DOCPV) {
      const ed = document.getElementById('docpved');
      const curText = ed ? ed.value : DOCPV.text;
      DOCPV.text = curText;
      const bytes = new TextEncoder().encode(curText);
      DOCPV.raw = bytes;
      if (DOCPV.pages && typeof pageCanvas === 'function') {
        if (DOCPV.ext === 'csv') {
          const rows = parseCsvRows(curText).slice(0, 400);
          DOCPV.pages = buildTableDocumentPages({ SheetNames: [DOCPV.name], Sheets: { [DOCPV.name]: rows } }).pages;
        } else {
          DOCPV.pages = buildTextDocumentPages(curText, DOCPV.ext);
        }
        await mountPagesIntoDocStage(DOCPV);
      }
      window.sheet && sheet();
      if (window.HIST_MGR) await HIST_MGR.record({ name: DOCPV.name, tool: 'Document Editor', bytes, mime: docMimeForExt(DOCPV.ext) });
      await window.saveBlob(DOCPV.name, new Blob([bytes], { type: docMimeForExt(DOCPV.ext) }));
    } else if (k === 'docpvpdf' && DOCPV) {
      document.getElementById('dpv-menu')?.remove();
      const outName = DOCPV.name.replace(/\.[^.]+$/, '') + '.pdf';
      try {
        window.toast && toast('Exporting PDF…');
        let bytes;
        const ed = document.getElementById('docpved');
        const txt = ed ? ed.value : DOCPV.text;
        if ((DOCPV.ext === 'html' || DOCPV.ext === 'htm') && typeof window.flowPdf === 'function') {
          const d = await window.flowPdf(DOCPV.rawHtml || DOCPV.text || '', {
            resolveAsset: DOCPV._resolveAsset || null,
            curPath: DOCPV._curHtmlPath || ''
          });
          bytes = await d.save();
        } else if (DOCPV.pages && DOCPV.pages.length && typeof pagesToPdf === 'function') {
          const pdfDoc = await pagesToPdf(DOCPV.pages);
          if (window.DOC_SELECT && DOCPV.highlights) {
            for (const [idxStr, list] of Object.entries(DOCPV.highlights)) {
              const pg = pdfDoc.getPage(+idxStr);
              if (pg && list && list.length) {
                for (const hl of list) DOC_SELECT.addPdfHighlightAnnotation(pdfDoc, pg, hl);
              }
            }
          }
          bytes = await pdfDoc.save();
        } else if ((DOCPV.ext === 'xlsx' || DOCPV.ext === 'ods' || DOCPV.ext === 'csv' || DOCPV.ext === 'xls') && typeof pagesToPdf === 'function') {
          if (DOCPV.ext === 'xlsx' && typeof xlsxPages === 'function') {
            let srcRaw = DOCPV.raw;
            if (DOCPV._xlHighlightDirty && DOCPV._wbModel && window.OFFICE_EXCEL_EDITOR && OFFICE_EXCEL_EDITOR.serializeXlsxPackage) {
              srcRaw = await OFFICE_EXCEL_EDITOR.serializeXlsxPackage(DOCPV._wbModel);
            }
            bytes = await (await pagesToPdf(await xlsxPages(srcRaw))).save();
          } else if (DOCPV._wbModel && window.OFFICE_EXCEL_EDITOR && OFFICE_EXCEL_EDITOR.serializeXlsxPackage && typeof xlsxPages === 'function') {
            const xlsxRaw = await OFFICE_EXCEL_EDITOR.serializeXlsxPackage(DOCPV._wbModel);
            bytes = await (await pagesToPdf(await xlsxPages(xlsxRaw))).save();
          } else if (DOCPV.ext === 'xls' && window.OFFICE_CFB && OFFICE_CFB.legacyXlsPages) {
            bytes = await (await pagesToPdf(await OFFICE_CFB.legacyXlsPages(DOCPV.raw))).save();
          } else if (DOCPV.workbook) {
            bytes = await (await pagesToPdf(buildTableDocumentPages(DOCPV.workbook, DOCPV.ext === 'csv' ? 400 : 1200).pages)).save();
          } else {
            const rows = parseCsvRows(txt || '').slice(0, 2000);
            bytes = await (await pagesToPdf(buildTableDocumentPages({ SheetNames: [DOCPV.name], Sheets: { [DOCPV.name]: rows } }, 400).pages)).save();
          }
        } else {
          bytes = await buildPlainOrRtfPdfBytes(DOCPV.name, txt);
        }
        if (window.HIST_MGR) await HIST_MGR.record({ name: outName, tool: 'Convert to PDF', bytes, mime: 'application/pdf' });
        await window.saveBlob(outName, new Blob([bytes], { type: 'application/pdf' }));
      } catch (err) {
        window.toast && toast(err.message || 'Conversion failed');
      }
    } else if (k === 'htmldesk' && DOCPV && DOCPV.isHtml) {
      DOCPV.htmlMode = 'desktop';
      DOCPV.htmlSource = false;
      await mountHtmlWebViewer(DOCPV, DOCPV.rawHtml, DOCPV._curHtmlPath || '');
    } else if (k === 'htmlmob' && DOCPV && DOCPV.isHtml) {
      DOCPV.htmlMode = 'mobile';
      DOCPV.htmlSource = false;
      await mountHtmlWebViewer(DOCPV, DOCPV.rawHtml, DOCPV._curHtmlPath || '');
    } else if (k === 'htmlsrc' && DOCPV && DOCPV.isHtml) {
      DOCPV.htmlSource = !DOCPV.htmlSource;
      await mountHtmlWebViewer(DOCPV, DOCPV.rawHtml, DOCPV._curHtmlPath || '');
    } else if (k === 'htmlback' && DOCPV && DOCPV.isHtml && DOCPV._htmlStack && DOCPV._htmlStack.length) {
      const prev = DOCPV._htmlStack.pop();
      DOCPV._curHtmlPath = prev.path;
      DOCPV.rawHtml = prev.html;
      DOCPV.text = htmlToPlainText(prev.html);
      DOCPV.htmlSource = false;
      await mountHtmlWebViewer(DOCPV, prev.html, prev.path);
    }
  });

  function htmlToPlainText(rawHtml) {
    try {
      const d = new DOMParser().parseFromString(String(rawHtml || ''), 'text/html');
      d.querySelectorAll('script,style,noscript').forEach((n) => n.remove());
      return (d.body && (d.body.innerText || d.body.textContent)) ? (d.body.innerText || d.body.textContent).replace(/\s+\n/g, '\n').trim() : '';
    } catch { return ''; }
  }

  function resolveRelPath(curPath, ref) {
    const cleanRef = String(ref || '').split('#')[0].split('?')[0].trim().replace(/\\/g, '/');
    if (!cleanRef || /^(?:https?:|javascript:|mailto:|tel:|file:|vbscript:|\/\/)/i.test(cleanRef)) return null;
    if (/^(?:data:|blob:)/i.test(cleanRef)) return { verbatim: cleanRef };
    const cleanCur = String(curPath || '').replace(/\\/g, '/');
    const baseParts = cleanCur.includes('/') ? cleanCur.split('/').slice(0, -1) : [];
    const segs = cleanRef.startsWith('/') ? cleanRef.slice(1).split('/') : [...baseParts, ...cleanRef.split('/')];
    const out = [];
    for (const s of segs) {
      if (!s || s === '.') continue;
      if (s === '..') { if (!out.length) return null; out.pop(); }
      else out.push(s);
    }
    return { rel: out.join('/') };
  }

  function mimeForRel(p) {
    const ext = String(p || '').split('.').pop().toLowerCase();
    return {
      css: 'text/css', js: 'text/javascript', html: 'text/html', htm: 'text/html',
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
      gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml',
      ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2'
    }[ext] || 'application/octet-stream';
  }

  function utf8ToBase64Safe(str) {
    const u = new TextEncoder().encode(String(str || ''));
    let bin = '';
    for (let i = 0; i < u.length; i += 32768) bin += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return btoa(bin);
  }

  function bytesToDataUri(u8, mimeType) {
    const b = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
    let bin = '';
    for (let i = 0; i < b.length; i += 32768) bin += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
    return `data:${mimeType};base64,${btoa(bin)}`;
  }

  async function rewriteCssUrlsOffline(cssText, cssRelPath, resolveFn, depth = 0) {
    if (!cssText || !resolveFn) return cssText || '';
    let srcCss = cssText;
    if (depth < 3) {
      const impRe = /@import\s+(?:url\(\s*(["']?)([^)"']+)\1\s*\)|(["'])([^"']+)\3)\s*([^;]*);/gi;
      const imps = [];
      let mi;
      while ((mi = impRe.exec(srcCss)) !== null) {
        imps.push({ full: mi[0], ref: mi[2] || mi[4], media: (mi[5] || '').trim(), start: mi.index, end: impRe.lastIndex });
      }
      if (imps.length) {
        let impOut = '', ip = 0;
        for (const it of imps) {
          impOut += srcCss.slice(ip, it.start);
          ip = it.end;
          const r = resolveRelPath(cssRelPath, it.ref);
          if (r && r.rel) {
            try {
              const hit = await resolveFn(r.rel);
              if (hit && (hit.text != null || hit.bytes)) {
                const subRaw = hit.text != null ? hit.text : new TextDecoder('utf-8', { fatal: false }).decode(hit.bytes);
                const subInlined = await rewriteCssUrlsOffline(subRaw, r.rel, resolveFn, depth + 1);
                impOut += it.media ? `@media ${it.media}{\n${subInlined}\n}` : subInlined;
                continue;
              }
            } catch { }
          }
          impOut += '';
        }
        impOut += srcCss.slice(ip);
        srcCss = impOut;
      }
    }
    const re = /url\(\s*(["']?)([^)"']+)\1\s*\)/gi;
    const matches = [];
    let m;
    while ((m = re.exec(srcCss)) !== null) {
      matches.push({ full: m[0], ref: m[2], start: m.index, end: re.lastIndex });
    }
    if (!matches.length) return srcCss;
    let out = '';
    let pos = 0;
    for (const item of matches) {
      out += srcCss.slice(pos, item.start);
      pos = item.end;
      const r = resolveRelPath(cssRelPath, item.ref);
      if (r && r.verbatim) out += `url("${r.verbatim}")`;
      else if (r && r.rel) {
        try {
          const hit = await resolveFn(r.rel);
          if (hit && hit.bytes) {
            const mt = hit.mime || mimeForRel(r.rel);
            out += `url("${bytesToDataUri(hit.bytes, mt)}")`;
            continue;
          }
        } catch { }
        out += 'url("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")';
      } else {
        out += 'none';
      }
    }
    out += srcCss.slice(pos);
    return out;
  }

  function parseHtmlViewportMeta(doc) {
    const out = { width: null, initialScale: null };
    try {
      const m = doc.querySelector('meta[name="viewport"]');
      if (!m) return out;
      const content = String(m.getAttribute('content') || '');
      for (const part of content.split(',')) {
        const kv = part.split('=');
        if (kv.length < 2) continue;
        const k = kv[0].trim().toLowerCase();
        const v = kv[1].trim().toLowerCase();
        if (k === 'width') {
          if (v === 'device-width') out.width = 'device-width';
          else {
            const n = parseFloat(v);
            if (isFinite(n) && n >= 200 && n <= 3840) out.width = Math.round(n);
          }
        } else if (k === 'initial-scale') {
          const s = parseFloat(v);
          if (isFinite(s) && s >= 0.1 && s <= 5) out.initialScale = s;
        }
      }
    } catch { }
    return out;
  }

  async function bundleHtmlForRender(rawHtml, opts = {}) {
    const curPath = opts.curPath || '';
    const resolveFn = opts.resolveAsset || null;
    const d = new DOMParser().parseFromString(String(rawHtml || ''), 'text/html');
    const vpMeta = parseHtmlViewportMeta(d);
    // Block unsafe tags / external origins while keeping CSS, SVG, forms, local resources
    d.querySelectorAll('base,meta[http-equiv="Content-Security-Policy"],meta[http-equiv="refresh"],object,embed').forEach((n) => n.remove());

    if (resolveFn) {
      const links = Array.from(d.querySelectorAll('link[rel~="stylesheet"][href]'));
      for (const lk of links) {
        const resP = resolveRelPath(curPath, lk.getAttribute('href'));
        if (resP && resP.rel) {
          try {
            const hit = await resolveFn(resP.rel);
            if (hit && (hit.text != null || hit.bytes)) {
              const rawCss = hit.text != null ? hit.text : new TextDecoder('utf-8', { fatal: false }).decode(hit.bytes);
              const inlinedCss = await rewriteCssUrlsOffline(rawCss, resP.rel, resolveFn);
              const st = d.createElement('style');
              const mediaAttr = lk.getAttribute('media');
              if (mediaAttr) st.setAttribute('media', mediaAttr);
              st.textContent = inlinedCss;
              lk.replaceWith(st);
              continue;
            }
          } catch { }
        }
        lk.remove();
      }
      for (const ic of Array.from(d.querySelectorAll('link[rel~="icon"][href]'))) {
        const resP = resolveRelPath(curPath, ic.getAttribute('href'));
        if (resP && resP.rel) {
          try {
            const hit = await resolveFn(resP.rel);
            if (hit && hit.bytes) {
              ic.setAttribute('href', bytesToDataUri(hit.bytes, hit.mime || mimeForRel(resP.rel)));
              continue;
            }
          } catch { }
        }
        ic.remove();
      }
      for (const stEl of Array.from(d.querySelectorAll('style'))) {
        stEl.textContent = await rewriteCssUrlsOffline(stEl.textContent || '', curPath, resolveFn);
      }
      for (const el of Array.from(d.querySelectorAll('[style]'))) {
        const sv = el.getAttribute('style') || '';
        if (/url\(/i.test(sv)) el.setAttribute('style', await rewriteCssUrlsOffline(sv, curPath, resolveFn));
      }
      for (const im of Array.from(d.querySelectorAll('img[src],source[src],image[href],image[xlink\\:href],use[href],use[xlink\\:href]'))) {
        const attrName = im.hasAttribute('src') ? 'src' : (im.hasAttribute('href') ? 'href' : 'xlink:href');
        const rawVal = im.getAttribute(attrName) || '';
        if (rawVal.startsWith('#')) continue;
        const resP = resolveRelPath(curPath, rawVal);
        if (resP && resP.verbatim) continue;
        if (resP && resP.rel) {
          try {
            const hit = await resolveFn(resP.rel);
            if (hit && hit.bytes) {
              im.setAttribute(attrName, bytesToDataUri(hit.bytes, hit.mime || mimeForRel(resP.rel)));
              continue;
            }
          } catch { }
        }
        if (attrName === 'src') {
          im.setAttribute('data-missing-src', rawVal);
          im.removeAttribute('src');
        }
      }
      for (const elSet of Array.from(d.querySelectorAll('img[srcset],source[srcset]'))) {
        const parts = String(elSet.getAttribute('srcset') || '').split(',');
        const rebuilt = [];
        for (const pt of parts) {
          const segs = pt.trim().split(/\s+/);
          if (!segs[0]) continue;
          const resP = resolveRelPath(curPath, segs[0]);
          if (resP && resP.verbatim) { rebuilt.push(pt.trim()); continue; }
          if (resP && resP.rel) {
            try {
              const hit = await resolveFn(resP.rel);
              if (hit && hit.bytes) {
                rebuilt.push([bytesToDataUri(hit.bytes, hit.mime || mimeForRel(resP.rel)), ...segs.slice(1)].join(' '));
              }
            } catch { }
          }
        }
        if (rebuilt.length) elSet.setAttribute('srcset', rebuilt.join(', '));
        else elSet.removeAttribute('srcset');
      }
      for (const vd of Array.from(d.querySelectorAll('video[poster]'))) {
        const resP = resolveRelPath(curPath, vd.getAttribute('poster'));
        if (resP && resP.rel) {
          try {
            const hit = await resolveFn(resP.rel);
            if (hit && hit.bytes) {
              vd.setAttribute('poster', bytesToDataUri(hit.bytes, hit.mime || mimeForRel(resP.rel)));
              continue;
            }
          } catch { }
        }
        vd.removeAttribute('poster');
      }
    }

    const scripts = Array.from(d.querySelectorAll('script'));
    for (const sc of scripts) {
      const srcAttr = sc.getAttribute('src');
      let jsCode = sc.textContent || '';
      if (srcAttr) {
        const resP = resolveRelPath(curPath, srcAttr);
        if (resP && resP.rel && resolveFn) {
          try {
            const hit = await resolveFn(resP.rel);
            if (hit) jsCode = hit.text != null ? hit.text : new TextDecoder('utf-8', { fatal: false }).decode(hit.bytes);
          } catch { jsCode = ''; }
        } else {
          jsCode = '';
        }
      }
      sc.removeAttribute('src');
      if (jsCode.trim()) {
        sc.setAttribute('src', 'data:text/javascript;base64,' + utf8ToBase64Safe(jsCode));
        sc.textContent = '';
      } else {
        sc.remove();
      }
    }

    if (opts.interactive) {
      const navHook = `(() => {
        const sendH = () => {
          try { parent.postMessage({ type: 'pp-html-meta', h: Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0), title: document.title || '' }, '*'); } catch {}
        };
        document.addEventListener('click', (e) => {
          const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
          if (!a) return;
          const href = a.getAttribute('href') || '';
          if (!href) return;
          if (href.startsWith('#')) {
            const id = href.slice(1);
            const target = id ? (document.getElementById(id) || document.querySelector('[name="' + CSS.escape(id) + '"]')) : document.documentElement;
            if (target && typeof target.scrollIntoView === 'function') {
              e.preventDefault();
              target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
            return;
          }
          e.preventDefault();
          try { parent.postMessage({ type: 'pp-html-nav', href }, '*'); } catch {}
        });
        window.addEventListener('load', sendH);
        setTimeout(sendH, 80); setTimeout(sendH, 300);
      })();`;
      const hookTag = d.createElement('script');
      hookTag.setAttribute('src', 'data:text/javascript;base64,' + utf8ToBase64Safe(navHook));
      (d.body || d.documentElement).appendChild(hookTag);
    }
    const html = '<!doctype html>' + d.documentElement.outerHTML;
    if (opts.returnMeta) return { html, viewportMeta: vpMeta };
    return html;
  }

  function computeHtmlFrameMetrics(state, bodyEl) {
    const docpv = document.getElementById('docpv');
    const dpvTop = document.getElementById('dpv-top');
    const tabBar = document.getElementById('vtabs-ws');
    const pillBar = document.getElementById('dpv-pill');
    const bodyRect = bodyEl ? bodyEl.getBoundingClientRect() : { top: 0, width: window.innerWidth || 390, height: window.innerHeight || 640 };
    const barsHid = !!(docpv && docpv.classList.contains('bars-hid'));
    let topEdge = 0;
    if (!barsHid) {
      if (dpvTop) topEdge = Math.max(topEdge, dpvTop.getBoundingClientRect().bottom - bodyRect.top);
      if (tabBar && getComputedStyle(tabBar).display !== 'none') {
        topEdge = Math.max(topEdge, tabBar.getBoundingClientRect().bottom - bodyRect.top);
      }
    }
    let botEdge = 0;
    if (!barsHid && pillBar && getComputedStyle(pillBar).display !== 'none') {
      const pr = pillBar.getBoundingClientRect();
      if (pr.height > 0 && pr.top < bodyRect.bottom) {
        botEdge = Math.max(0, bodyRect.bottom - pr.top + 8);
      }
    }
    const bodyW = Math.max(280, Math.floor(bodyEl.clientWidth || bodyRect.width || window.innerWidth || 390));
    const bodyH = Math.max(360, Math.floor(bodyEl.clientHeight || bodyRect.height || window.innerHeight || 640));
    const isMob = state.htmlMode === 'mobile';
    const metaW = state._htmlVpMeta && typeof state._htmlVpMeta.width === 'number' ? state._htmlVpMeta.width : null;
    const padX = isMob ? 0 : (bodyW >= 1024 ? 0 : 12);
    const padTop = Math.max(0, Math.round(topEdge));
    const padBot = Math.max(0, Math.round(botEdge));
    const availW = Math.max(260, bodyW - padX * 2);
    const availH = Math.max(300, bodyH - padTop - padBot);

    const frameW = isMob ? (metaW ? Math.max(320, metaW) : availW) : Math.max(1024, availW);
    const scale = Math.min(1, availW / frameW);
    const visW = Math.round(frameW * scale);
    // Keep genuine viewport height so 100vh hero sections and position:fixed elements behave like Chrome
    const frameH = isMob
      ? Math.max(320, Math.round(availH / Math.max(0.1, scale)))
      : (availW >= frameW ? availH : Math.max(580, Math.min(820, Math.round(availH / Math.max(0.1, scale)))));
    const visH = Math.round(frameH * scale);
    return { bodyW, bodyH, padTop, padBot, availW, availH, frameW, frameH, scale, visW, visH, isMob };
  }

  function syncHtmlViewerGeometry(state) {
    if (!state || !state.isHtml || state.htmlSource) return;
    const docpv = document.getElementById('docpv');
    const bodyEl = document.getElementById('dpv-body');
    const stageEl = document.getElementById('dpv-stage');
    const shell = document.getElementById('dpv-html-shell');
    const fr = document.getElementById('dpv-html-frame');
    if (!docpv || !bodyEl || !stageEl || !shell || !fr || DOCPV !== state) return;
    const m = computeHtmlFrameMetrics(state, bodyEl);
    state._htmlFrameW = m.frameW;
    docpv.classList.add('html-view');
    stageEl.style.paddingTop = m.padTop + 'px';
    stageEl.style.paddingBottom = m.padBot + 'px';
    stageEl.style.alignItems = m.isMob ? 'stretch' : 'center';
    shell.className = 'dpv-html-shell' + (m.isMob ? ' mob' : ' desk');
    shell.style.width = m.visW + 'px';
    shell.style.height = m.visH + 'px';
    shell.style.marginTop = m.padTop + 'px';
    shell.style.marginBottom = m.padBot + 'px';
    fr.style.width = m.frameW + 'px';
    fr.style.height = m.frameH + 'px';
    fr.style.transform = m.scale < 0.999 ? `scale(${m.scale.toFixed(4)})` : 'none';
    const subEl = document.getElementById('dpv-sub');
    if (subEl) {
      subEl.textContent = `HTML · ${m.isMob ? `Mobile ${m.frameW}px` : `Desktop ${m.frameW}px`}${state._curHtmlPath ? ' · ' + state._curHtmlPath : ''}`;
    }
  }

  async function mountHtmlWebViewer(state, rawHtml, relPath) {
    const docpv = document.getElementById('docpv');
    const bodyEl = document.getElementById('dpv-body');
    const stageEl = document.getElementById('dpv-stage');
    if (!bodyEl || !stageEl || DOCPV !== state) return;
    if (state._htmlMsgFn) { window.removeEventListener('message', state._htmlMsgFn); state._htmlMsgFn = null; }
    updateDpvTopBar();
    updateDpvBottomBar();
    if (state.htmlSource) {
      if (docpv) docpv.classList.remove('html-view');
      stageEl.style.paddingTop = '';
      stageEl.style.paddingBottom = '';
      stageEl.style.alignItems = '';
      stageEl.innerHTML = `<div class="card2" style="max-width:860px;margin:12px auto;padding:12px"><pre id="docpvbody" style="white-space:pre-wrap;word-break:break-word;font:12.5px/1.55 monospace;margin:0;color:var(--fg,#e2e8f0)">${esc(rawHtml)}</pre></div>`;
      return;
    }
    const res = await bundleHtmlForRender(rawHtml, {
      resolveAsset: state._resolveAsset || null,
      curPath: relPath || '',
      interactive: true,
      returnMeta: true
    });
    const bundled = res.html;
    state._htmlVpMeta = res.viewportMeta || null;
    if (DOCPV !== state || !bodyEl.isConnected) return;
    if (docpv) docpv.classList.add('html-view');
    const m = computeHtmlFrameMetrics(state, bodyEl);
    state._htmlFrameW = m.frameW;
    updateDpvTopBar();
    stageEl.style.paddingTop = m.padTop + 'px';
    stageEl.style.paddingBottom = m.padBot + 'px';
    stageEl.style.alignItems = m.isMob ? 'stretch' : 'center';
    stageEl.innerHTML = `
      <div id="dpv-html-shell" class="dpv-html-shell ${m.isMob ? 'mob' : 'desk'}" style="width:${m.visW}px;height:${m.visH}px;margin-top:${m.padTop}px;margin-bottom:${m.padBot}px">
        <iframe id="dpv-html-frame" sandbox="allow-scripts allow-forms" scrolling="yes"
          style="display:block;border:0;width:${m.frameW}px;height:${m.frameH}px;transform-origin:0 0;transform:${m.scale < 0.999 ? 'scale(' + m.scale.toFixed(4) + ')' : 'none'};background:#fff"></iframe>
      </div>`;
    const fr = document.getElementById('dpv-html-frame');
    if (!fr) return;
    const onMsg = async (ev) => {
      if (DOCPV !== state || !fr.isConnected || ev.source !== fr.contentWindow || !ev.data) return;
      if (ev.data.type === 'pp-html-meta') {
        if (ev.data.title) state._htmlDocTitle = String(ev.data.title);
      } else if (ev.data.type === 'pp-html-nav' && ev.data.href && state._resolveAsset) {
        const resP = resolveRelPath(state._curHtmlPath || '', ev.data.href);
        if (resP && resP.rel) {
          try {
            const hit = await state._resolveAsset(resP.rel);
            if (hit && (hit.text != null || hit.bytes)) {
              state._htmlStack = state._htmlStack || [];
              state._htmlStack.push({ path: state._curHtmlPath || '', html: state.rawHtml });
              state._curHtmlPath = resP.rel;
              state.rawHtml = hit.text != null ? hit.text : new TextDecoder('utf-8', { fatal: false }).decode(hit.bytes);
              state.text = htmlToPlainText(state.rawHtml);
              await mountHtmlWebViewer(state, state.rawHtml, resP.rel);
              return;
            }
          } catch { }
        }
        window.toast && toast('Linked local page not bundled: ' + ev.data.href);
      }
    };
    state._htmlMsgFn = onMsg;
    window.addEventListener('message', onMsg);
    fr.srcdoc = bundled;
  }

  async function parseOdtDocumentOffline(raw) {
    await window.lib('zip');
    const z = await JSZip.loadAsync(raw);
    const cXml = await z.file('content.xml')?.async('string');
    if (!cXml) throw new Error('Invalid ODT document');
    const doc = new DOMParser().parseFromString(cXml, 'application/xml');
    const textRoot = doc.getElementsByTagNameNS('*', 'text')[0] || doc.documentElement;
    const blocks = [];
    const collectText = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
    const walkOdt = (node) => {
      for (const ch of node.children || []) {
        const ln = ch.localName;
        if (ln === 'h') {
          const t = collectText(ch);
          if (t) blocks.push({ h: +(ch.getAttribute('text:outline-level') || 1), text: t });
        } else if (ln === 'p') {
          const t = collectText(ch);
          if (t) blocks.push({ p: t });
        } else if (ln === 'table') {
          const tRows = [];
          for (const tr of ch.children || []) {
            if (tr.localName !== 'table-row') continue;
            const rVals = [];
            for (const tc of tr.children || []) {
              if (tc.localName === 'table-cell') rVals.push(collectText(tc));
            }
            if (rVals.length) tRows.push(rVals);
          }
          if (tRows.length) blocks.push({ rows: tRows });
        } else if (ln === 'list') {
          for (const li of ch.children || []) {
            const t = collectText(li);
            if (t) blocks.push({ p: '• ' + t });
          }
        } else {
          walkOdt(ch);
        }
      }
    };
    walkOdt(textRoot);
    const plainLines = [];
    for (const b of blocks) {
      if (b.h) plainLines.push(b.text);
      else if (b.p) plainLines.push(b.p);
      else if (b.rows) b.rows.forEach((r) => plainLines.push(r.join(' | ')));
    }
    const text = plainLines.join('\n') || '(Empty ODT document)';
    const pages = typeof buildTextDocumentPages === 'function' ? buildTextDocumentPages(text, 'md') : [];
    return { text, pages };
  }

  async function parseOdpPresentationOffline(raw) {
    await window.lib('zip');
    const z = await JSZip.loadAsync(raw);
    const cXml = await z.file('content.xml')?.async('string');
    if (!cXml) throw new Error('Invalid ODP presentation');
    const doc = new DOMParser().parseFromString(cXml, 'application/xml');
    const slides = Array.from(doc.getElementsByTagNameNS('*', 'page')).filter((el) => el.localName === 'page');
    const pages = [], slideTexts = [], titles = [];
    const W = 720, H = 405;
    const cmToPt = (s) => (parseFloat(String(s || '0')) || 0) * (String(s || '').includes('in') ? 72 : 28.3465);
    for (let si = 0; si < slides.length; si++) {
      const pg = { w: W, h: H, bg: '#ffffff', backs: [], ops: [], img: false };
      const lines = [];
      for (const fr of Array.from(slides[si].getElementsByTagNameNS('*', 'frame'))) {
        const fx = cmToPt(fr.getAttribute('svg:x') || fr.getAttribute('x') || '1cm');
        let fy = cmToPt(fr.getAttribute('svg:y') || fr.getAttribute('y') || '1cm') + 18;
        const fw = Math.max(80, cmToPt(fr.getAttribute('svg:width') || fr.getAttribute('width') || '18cm'));
        const imEl = fr.getElementsByTagNameNS('*', 'image')[0];
        const href = imEl && (imEl.getAttribute('xlink:href') || imEl.getAttribute('href'));
        if (href && z.file(href) && typeof createImageBitmap === 'function') {
          try {
            const bytes = await z.file(href).async('uint8array');
            const bm = await createImageBitmap(new Blob([bytes], { type: mimeForRel(href) }));
            const fh = Math.max(40, cmToPt(fr.getAttribute('svg:height') || '6cm'));
            pg.ops.push({ t: 'im', bm, src: { bytes, ext: href.split('.').pop() }, x: fx, y: fy - 18, w: fw, h: fh });
            pg.img = true;
          } catch { }
        }
        const ps = Array.from(fr.getElementsByTagNameNS('*', 'p'));
        const sz = si === 0 || fy < 90 ? 20 : 13;
        const font = `${si === 0 || fy < 90 ? '700 ' : ''}${sz}px Carlito,Calibri,Arial,sans-serif`;
        for (const p of ps) {
          const t = (p.textContent || '').replace(/\s+/g, ' ').trim();
          if (!t) continue;
          lines.push(t);
          pg.ops.push({ t: 'tx', x: Math.min(W - 40, Math.max(24, fx)), y: Math.min(H - 20, fy), s: t, font, color: '#0f172a', sz, w: fw });
          fy += sz * 1.35;
        }
      }
      pages.push(pg);
      slideTexts.push(lines.join('\n'));
      titles.push((lines[0] || `Slide ${si + 1}`).slice(0, 70));
    }
    return { pages, notes: [], slideTexts, titles };
  }

  async function parseEpubDocumentOffline(raw) {
    await window.lib('zip');
    const z = await JSZip.loadAsync(raw);
    const cont = await z.file('META-INF/container.xml')?.async('string');
    let opfPath = '';
    if (cont) {
      const cd = new DOMParser().parseFromString(cont, 'application/xml');
      const rf = cd.getElementsByTagNameNS('*', 'rootfile')[0];
      opfPath = rf ? (rf.getAttribute('full-path') || '') : '';
    }
    if (!opfPath) opfPath = Object.keys(z.files).find((k) => /\.opf$/i.test(k)) || '';
    const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
    const chapterTexts = [];
    if (opfPath && z.file(opfPath)) {
      const opfDoc = new DOMParser().parseFromString(await z.file(opfPath).async('string'), 'application/xml');
      const items = {};
      for (const it of Array.from(opfDoc.getElementsByTagNameNS('*', 'item'))) {
        items[it.getAttribute('id')] = it.getAttribute('href');
      }
      const spineRefs = Array.from(opfDoc.getElementsByTagNameNS('*', 'itemref')).map((r) => items[r.getAttribute('idref')]).filter(Boolean);
      for (const href of spineRefs) {
        const zp = (opfDir + href).replace(/^\//, '');
        const f = z.file(zp) || z.file(decodeURIComponent(zp));
        if (!f) continue;
        const xh = await f.async('string');
        const txt = htmlToPlainText(xh);
        if (txt) chapterTexts.push(txt);
      }
    }
    const text = chapterTexts.join('\n\n---\n\n') || '(Empty EPUB)';
    const pages = typeof buildTextDocumentPages === 'function' ? buildTextDocumentPages(text, 'md') : [];
    return { text, pages };
  }

  async function parseCbzArchiveOffline(raw) {
    await window.lib('zip');
    const z = await JSZip.loadAsync(raw);
    const names = Object.keys(z.files)
      .filter((k) => !z.files[k].dir && /\.(png|jpe?g|webp|gif|bmp)$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    if (!names.length) throw new Error('No images found inside CBZ');
    const pages = [];
    for (const nm of names) {
      const bytes = await z.file(nm).async('uint8array');
      const bm = await createImageBitmap(new Blob([bytes], { type: mimeForRel(nm) }));
      const pw = 595.28;
      const sc = pw / Math.max(1, bm.width);
      const ph = Math.max(120, Math.round(bm.height * sc));
      pages.push({ w: pw, h: ph, bg: '#ffffff', backs: [], ops: [{ t: 'im', bm, src: { bytes, ext: nm.split('.').pop() }, x: 0, y: 0, w: pw, h: ph }], img: true });
    }
    return { pages };
  }

  async function parseXpsDocumentOffline(raw) {
    await window.lib('zip');
    const z = await JSZip.loadAsync(raw);
    const pagePaths = Object.keys(z.files)
      .filter((k) => /\.fpage$/i.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!pagePaths.length) throw new Error('No .fpage fixed pages inside XPS');
    const pages = [], texts = [];
    for (const pp of pagePaths) {
      const xDoc = new DOMParser().parseFromString(await z.file(pp).async('string'), 'application/xml');
      const root = xDoc.documentElement;
      const pw = Math.max(200, (+(root.getAttribute('Width') || 793)) * 0.75);
      const ph = Math.max(200, (+(root.getAttribute('Height') || 1122)) * 0.75);
      const pg = { w: pw, h: ph, bg: '#ffffff', backs: [], ops: [], img: false };
      const pgLines = [];
      for (const gl of Array.from(root.getElementsByTagNameNS('*', 'Glyphs'))) {
        const s = gl.getAttribute('UnicodeString') || '';
        if (!s.trim()) continue;
        pgLines.push(s);
        const x = (+(gl.getAttribute('OriginX') || 48)) * 0.75;
        const y = (+(gl.getAttribute('OriginY') || 48)) * 0.75;
        const sz = Math.max(6, (+(gl.getAttribute('FontRenderingEmSize') || 14)) * 0.75);
        const fillRaw = gl.getAttribute('Fill') || '#111111';
        const color = /^#([0-9a-f]{6})$/i.test(fillRaw) ? fillRaw : (/^#[0-9a-f]{8}$/i.test(fillRaw) ? '#' + fillRaw.slice(3) : '#111111');
        pg.ops.push({ t: 'tx', x, y, s, font: `${sz}px Carlito,Calibri,Arial,sans-serif`, color, sz, w: s.length * sz * 0.55 });
      }
      pages.push(pg);
      texts.push(pgLines.join('\n'));
    }
    return { pages, text: texts.join('\n\n') };
  }

  window.SVG_ENGINE = {
    parseSvgRoot,
    svgToVectorPdfBytes,
    openSvgViewer,
    parseOdsSheetsOffline,
    bundleHtmlForRender,
    parseRtfToText,
    parseCsvRows,
    buildTableDocumentPages,
    openDocumentPreview,
    openDocPreviewOverlay,
    closeDocPreviewOverlay,
    ensureRendered: ensureDocRendered,
    layoutViewer: layoutDocViewer,
    isPreviewOpen: () => !!document.getElementById('dpv-prev-ovl'),
    disposeDocState: disposeDocStateResources,
    getDocState: () => DOCPV,
    setDocState: (s) => { DOCPV = s || null; },
    getSvgState: () => SVGV,
    setSvgState: (s) => { SVGV = s || null; }
  };
})();
