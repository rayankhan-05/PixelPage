/**
 * Word-Style PDF Document Editor & Automatic Pagination Engine for PixelPage.
 *
 * - Renders a clean, readable paginated document (NO blue dotted boxes).
 * - Direct tap-to-place blinking cursor anywhere in text, tables, lists, columns.
 * - Live automatic style detection (font family, size, color, bold, italic,
 *   underline, strikethrough, highlight, alignment, spacing, indents, lists)
 *   including mixed-formatting state across multi-style selections.
 * - Automatic Microsoft Word-style page flow across Page 1 -> Page 2 -> Page 3...
 *   on typing, deleting, pasting, font size/spacing/margin changes, and images/tables.
 */
(function () {
  'use strict';

  const FAMILIES = [
    'Arial',
    'Times New Roman',
    'Courier New',
    'Calibri',
    'Cambria',
    'Georgia',
    'Noto Sans'
  ];

  const FONT_STACKS = (window.PDF_STRUCT && window.PDF_STRUCT.FONT_STACKS) || {
    'Arial': "'PP-Arimo', Arial, Helvetica, sans-serif",
    'Times New Roman': "'PP-Tinos', 'Times New Roman', Times, serif",
    'Courier New': "'PP-Cousine', 'Courier New', monospace",
    'Calibri': "'PP-Carlito', Calibri, 'PP-Arimo', sans-serif",
    'Cambria': "'PP-Caladea', Cambria, 'PP-Tinos', serif",
    'Georgia': "'PP-Gelasio', Georgia, 'PP-Tinos', serif",
    'Noto Sans': "'PP-NotoSans', 'PP-Arimo', sans-serif"
  };

  const QUICK_COLORS = ['#000000', '#333333', '#666666', '#2f6bff', '#1d4ed8', '#dc2626', '#16a34a', '#d97706', '#7c3aed', '#ffffff'];
  const HIGHLIGHT_COLORS = [null, '#fef08a', '#bbf7d0', '#bae6fd', '#fbcfe8', '#fed7aa', '#e9d5ff'];

  let fontsInjected = false;
  function ensureEditorStyles() {
    if (fontsInjected) return;
    fontsInjected = true;
    const st = document.createElement('style');
    st.id = 'wp-styles';
    const faceDefs = [
      ['PP-Arimo', 'Arimo_400Regular.ttf', 400, 'normal'],
      ['PP-Arimo', 'Arimo_700Bold.ttf', 700, 'normal'],
      ['PP-Arimo', 'Arimo_400Regular_Italic.ttf', 400, 'italic'],
      ['PP-Arimo', 'Arimo_700Bold_Italic.ttf', 700, 'italic'],
      ['PP-Tinos', 'Tinos_400Regular.ttf', 400, 'normal'],
      ['PP-Tinos', 'Tinos_700Bold.ttf', 700, 'normal'],
      ['PP-Tinos', 'Tinos_400Regular_Italic.ttf', 400, 'italic'],
      ['PP-Tinos', 'Tinos_700Bold_Italic.ttf', 700, 'italic'],
      ['PP-Cousine', 'Cousine_400Regular.ttf', 400, 'normal'],
      ['PP-Cousine', 'Cousine_700Bold.ttf', 700, 'normal'],
      ['PP-Cousine', 'Cousine_400Regular_Italic.ttf', 400, 'italic'],
      ['PP-Cousine', 'Cousine_700Bold_Italic.ttf', 700, 'italic'],
      ['PP-Carlito', 'Carlito_400Regular.ttf', 400, 'normal'],
      ['PP-Carlito', 'Carlito_700Bold.ttf', 700, 'normal'],
      ['PP-Carlito', 'Carlito_400Regular_Italic.ttf', 400, 'italic'],
      ['PP-Carlito', 'Carlito_700Bold_Italic.ttf', 700, 'italic'],
      ['PP-Caladea', 'Caladea_400Regular.ttf', 400, 'normal'],
      ['PP-Caladea', 'Caladea_700Bold.ttf', 700, 'normal'],
      ['PP-Caladea', 'Caladea_400Regular_Italic.ttf', 400, 'italic'],
      ['PP-Caladea', 'Caladea_700Bold_Italic.ttf', 700, 'italic'],
      ['PP-Gelasio', 'Gelasio_400Regular.ttf', 400, 'normal'],
      ['PP-Gelasio', 'Gelasio_700Bold.ttf', 700, 'normal'],
      ['PP-Gelasio', 'Gelasio_400Regular_Italic.ttf', 400, 'italic'],
      ['PP-Gelasio', 'Gelasio_700Bold_Italic.ttf', 700, 'italic'],
      ['PP-NotoSans', 'NotoSans_400Regular.ttf', 400, 'normal'],
      ['PP-NotoSans', 'NotoSans_700Bold.ttf', 700, 'normal'],
      ['PP-NotoSans', 'NotoSans_400Regular_Italic.ttf', 400, 'italic'],
      ['PP-NotoSans', 'NotoSans_700Bold_Italic.ttf', 700, 'italic']
    ];
    let css = faceDefs.map(([fam, file, wt, sty]) =>
      `@font-face{font-family:'${fam}';src:url('fonts/${file}') format('truetype');font-weight:${wt};font-style:${sty};font-display:swap;}`
    ).join('\n');

    css += `
.wp-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--bg);color:var(--tx);padding-bottom:var(--ime,0px);box-sizing:border-box}
.wp-top{display:flex;align-items:center;gap:6px;padding:4px 4px;flex:none;min-height:46px}
.wp-top .wp-title{flex:1;min-width:0}
.wp-top .wp-title b{display:block;font-size:14.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wp-top .wp-title span{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--mu);font-weight:700}
.wp-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:99px;font-size:9.5px;font-weight:800;letter-spacing:.4px}
.wp-badge.ocr{background:rgba(255,176,32,.16);color:#ffb020;border:1px solid rgba(255,176,32,.4)}
.wp-badge.pdf{background:rgba(47,107,255,.16);color:var(--ac2);border:1px solid rgba(47,107,255,.35)}
.wp-save-btn{background:linear-gradient(120deg,#2f6bff,#5b9dff);color:#fff;font-weight:800;font-size:12.5px;min-height:40px;padding:8px 14px;border-radius:12px;flex:none}
.wp-ocr-bar{display:flex;align-items:center;gap:8px;padding:6px 10px;margin:0 0 6px;border-radius:12px;background:rgba(255,176,32,.11);border:1px solid rgba(255,176,32,.32);font-size:11.5px;color:#ffd27d;flex:none}
.wp-subbar{display:flex;align-items:center;gap:8px;padding:2px 6px 6px;flex:none;overflow-x:auto;flex-wrap:nowrap;scrollbar-width:none;-webkit-overflow-scrolling:touch;mask-image:linear-gradient(90deg,transparent 0,#000 8px,#000 calc(100% - 14px),transparent 100%);-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 8px,#000 calc(100% - 14px),transparent 100%)}
.wp-subbar::-webkit-scrollbar{display:none}
.wp-pg-pill{flex:none;white-space:nowrap;font-size:11.5px;font-weight:800;color:var(--mu);background:var(--c2);border:1px solid var(--ln);padding:7px 11px;border-radius:99px}
.wp-zoom{flex:none;display:inline-flex;align-items:center;gap:2px;background:var(--c2);border:1px solid var(--ln);border-radius:99px;padding:2px}
.wp-zoom button{min-width:34px;min-height:34px;border-radius:99px;font-weight:800;font-size:13px;color:var(--tx);padding:0 9px;white-space:nowrap;touch-action:manipulation}
.wp-zoom button.on{background:var(--ac);color:#fff}
.wp-zoom b{font-size:11px;min-width:40px;text-align:center;color:var(--mu)}
.wp-vp{position:relative;flex:1;min-height:0;overflow:auto;background:#0d0d10;border-radius:14px;border:1px solid var(--ln);padding:12px 8px 32px;-webkit-overflow-scrolling:touch}
.wp-root.wp-kbd-open .wp-top{min-height:40px;padding:2px 4px}
.wp-root.wp-kbd-open .wp-subbar,.wp-root.wp-kbd-open .wp-ocr-bar{display:none !important}
.wp-root.wp-kbd-open .wp-vp{min-height:40vh;padding:8px 6px 18px}
.wp-root.wp-kbd-open .wp-bar-wrap{margin-top:4px;padding:4px 6px}
.wp-stack{display:flex;flex-direction:column;align-items:flex-start;gap:14px;min-width:100%;width:max-content;transform-origin:0 0;will-change:transform}
.wp-page-slot{position:relative;flex:none;margin:0 auto;box-shadow:0 8px 28px rgba(0,0,0,.55);border-radius:3px;overflow:hidden;background:#fff;contain:layout style}
.wp-page-slot:has(.sel){overflow:visible;z-index:8;contain:none}
.wp-page{position:absolute;left:0;top:0;background:#ffffff;color:#000000;transform-origin:top left;-webkit-text-size-adjust:none;text-size-adjust:none;box-sizing:border-box;overflow:hidden;contain:layout style}
.wp-page:has(.sel){overflow:visible;contain:none}
.wp-hdr,.wp-ftr{position:absolute;left:0;right:0;color:#666666;font-family:'PP-Arimo',Arial,sans-serif;font-size:9px;pointer-events:none;user-select:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wp-hdr{display:flex;align-items:center}
.wp-ftr{display:flex;align-items:center;justify-content:center}
.wp-body{position:relative;outline:none;caret-color:#2f6bff;cursor:text;word-wrap:break-word;overflow-wrap:break-word;user-select:text;-webkit-user-select:text}
.wp-body.sel-all{background:rgba(47,107,255,.07)}
.wp-p{margin:0;padding:0;position:relative;min-height:1em;white-space:pre-wrap;word-break:break-word}
.wp-p.has-list{position:relative}
.wp-marker{position:absolute;pointer-events:none;user-select:none}
.wp-rule{border:0;height:0;margin:0;padding:0}
.wp-img-wrap{position:relative;display:flex;margin:0;padding:0;user-select:none}
.wp-img-frame{position:relative;display:inline-block;line-height:0;touch-action:none}
.wp-img-frame img{display:block;max-width:100%;border-radius:2px;cursor:pointer}
.wp-img-wrap.sel .wp-img-frame{outline:2px solid #2f6bff;outline-offset:2px}
.wp-pres-img-cover{position:absolute;background:transparent;pointer-events:none;z-index:1}
.wp-pres-img{position:absolute;z-index:2;touch-action:pan-x pan-y;cursor:pointer;box-sizing:border-box}
.wp-pres-img img{width:100%;height:100%;display:block;pointer-events:none}
.wp-pres-img.sel{outline:2px solid #2f6bff;outline-offset:1px;background:rgba(47,107,255,.06);touch-action:none;z-index:45 !important}
.wp-float-layer{position:absolute;inset:0;pointer-events:none;z-index:4;overflow:visible}
.wp-float-obj{position:absolute;pointer-events:auto;box-sizing:border-box;touch-action:none}
.wp-float-obj.sel{outline:2px solid #2f6bff;outline-offset:1px}
.wp-tb-box{padding:5px 7px;border-radius:3px;cursor:move;display:flex;flex-direction:column}
.wp-tb-edit{width:100%;height:100%;outline:none;cursor:text;white-space:pre-wrap;word-break:break-word;overflow:hidden;touch-action:pan-y}
.wp-draw-cv{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5}
.wp-draw-cv.active{pointer-events:auto;touch-action:none;cursor:crosshair}
.wp-hdl{position:absolute;width:15px;height:15px;border-radius:50%;background:#2f6bff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45);z-index:20;touch-action:none}
.wp-hdl::after{content:'';position:absolute;inset:-14px;border-radius:50%}
.wp-hdl-nw{top:-7.5px;left:-7.5px;cursor:nwse-resize}
.wp-hdl-n{top:-7.5px;left:calc(50% - 7.5px);cursor:ns-resize}
.wp-hdl-ne{top:-7.5px;right:-7.5px;cursor:nesw-resize}
.wp-hdl-e{top:calc(50% - 7.5px);right:-7.5px;cursor:ew-resize}
.wp-hdl-se{bottom:-7.5px;right:-7.5px;cursor:nwse-resize}
.wp-hdl-s{bottom:-7.5px;left:calc(50% - 7.5px);cursor:ns-resize}
.wp-hdl-sw{bottom:-7.5px;left:-7.5px;cursor:nesw-resize}
.wp-hdl-w{top:calc(50% - 7.5px);left:-7.5px;cursor:ew-resize}
.wp-hdl-rot{position:absolute;top:-28px;left:calc(50% - 9px);width:18px;height:18px;border-radius:50%;background:#10b981;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45);cursor:grab;z-index:20;touch-action:none}
.wp-hdl-rot::before{content:'';position:absolute;inset:-14px;border-radius:50%}
.wp-hdl-rot::after{content:'';position:absolute;left:50%;top:100%;width:1.5px;height:10px;background:#10b981;transform:translateX(-50%)}
.wp-lock-badge{position:absolute;top:-11px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fbbf24;border:1px solid rgba(251,191,36,.5);border-radius:99px;font-size:8px;font-weight:900;letter-spacing:.5px;padding:1px 6px;pointer-events:none;z-index:20;white-space:nowrap}
.wp-img-ctx{position:fixed;z-index:65;min-width:228px;max-width:274px;background:var(--c1);border:1px solid var(--bd,rgba(255,255,255,.16));border-radius:16px;padding:8px;box-shadow:0 14px 36px rgba(0,0,0,.55);display:flex;flex-direction:column;gap:5px}
.wp-ctx-hd{display:flex;align-items:center;justify-content:space-between;padding:2px 4px 4px;font-size:10px;font-weight:800;letter-spacing:.6px;color:var(--mu)}
.wp-ctx-close{width:24px;height:24px;border-radius:8px;background:var(--c2);border:1px solid var(--ln);color:var(--tx);display:grid;place-items:center;cursor:pointer;padding:0}
.wp-ctx-close svg{width:13px;height:13px;stroke:currentColor;fill:none;stroke-width:2}
.wp-ctx-grid{display:grid;grid-template-columns:1fr 1fr;gap:5px}
.wp-ctx-btn{display:flex;align-items:center;gap:6px;padding:8px 10px;border-radius:10px;background:var(--c2);border:1px solid var(--ln);color:var(--tx);font-size:12px;font-weight:700;text-align:left;touch-action:manipulation;cursor:pointer}
.wp-ctx-btn svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.85;flex:none}
.wp-ctx-btn.on{background:rgba(47,107,255,.22);border-color:var(--ac);color:var(--ac2)}
.wp-ctx-btn:active{transform:scale(.97)}
.wp-ctx-btn.danger{color:#ff6b6b}
.wp-ctx-sub{padding:7px 4px 2px;border-top:1px solid var(--ln);margin-top:2px;display:flex;flex-direction:column;gap:7px}
.wp-ctx-swatches{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.wp-ctx-sw{width:22px;height:22px;border-radius:50%;border:2px solid var(--ln);cursor:pointer;padding:0}
.wp-ctx-sw.on{border-color:var(--tx);transform:scale(1.12)}
.wp-ctx-range-row{display:flex;align-items:center;gap:8px}
.wp-ctx-range-row input[type=range]{flex:1;accent-color:var(--ac)}
.wp-obj-bar{display:none;padding:6px 8px;background:var(--c2);border:1px solid var(--ln);border-radius:12px;margin-top:6px;gap:5px;align-items:center;flex:none;overflow-x:auto;scrollbar-width:none}
.wp-obj-bar::-webkit-scrollbar{display:none}
.wp-obj-num{width:46px;height:28px;border-radius:7px;background:var(--c1);border:1px solid var(--ln);color:var(--tx);font-size:11px;font-weight:700;padding:0 4px;text-align:center}
.wp-stk-grid{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;width:100%}
.wp-stk-btn{height:38px;border-radius:9px;background:var(--c2);border:1px solid var(--ln);display:grid;place-items:center;padding:4px}
.wp-stk-btn svg{width:24px;height:24px}
.wp-tbl{border-collapse:collapse;table-layout:fixed;margin:0}
.wp-tbl td{vertical-align:top;box-sizing:border-box}
.wp-cols{display:flex;align-items:flex-start}
.wp-col{min-width:0}
.wp-pb{border-top:1px dashed #cbd5e1;margin:4px 0;height:1px;position:relative}
.wp-pb:after{content:"Page Break";position:absolute;right:0;top:-7px;font-size:8px;color:#94a3b8;background:#fff;padding:0 4px}
.wp-p::selection,.wp-p span::selection{background:rgba(47,107,255,.28)}
.wp-p.sel-all-p{background:rgba(47,107,255,.22)}
.wp-measure{position:fixed;left:-99999px;top:0;visibility:hidden;pointer-events:none;background:#fff;color:#000;-webkit-text-size-adjust:none;text-size-adjust:none;z-index:-1;contain:layout style}

.wp-bar-wrap{flex:none;background:var(--c1);border:1px solid var(--ln);border-radius:16px;margin-top:6px;padding:5px 6px;display:flex;flex-direction:column;gap:6px}
.wp-bar{display:flex;align-items:center;gap:5px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;padding:0 6px;mask-image:linear-gradient(90deg,transparent 0,#000 10px,#000 calc(100% - 14px),transparent 100%);-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 10px,#000 calc(100% - 14px),transparent 100%)}
.wp-bar::-webkit-scrollbar{display:none}
.wp-btn{flex:none;min-width:44px;min-height:44px;height:44px;padding:0 10px;border-radius:11px;background:var(--c2);border:1px solid var(--ln);color:var(--tx);font-size:13.5px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;gap:4px;position:relative;touch-action:manipulation}
.wp-btn.on{background:var(--ac);border-color:var(--ac);color:#fff}
.wp-btn.mix{border-color:var(--ac);background:rgba(47,107,255,.22);color:var(--ac2)}
.wp-btn svg{width:17px;height:17px;stroke:currentColor;fill:none;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
.wp-mhdr-btn{display:inline-flex;align-items:center;gap:4px}
.wp-mhdr-btn svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
.wp-sel{flex:none;height:44px;border-radius:11px;background:var(--c2);border:1px solid var(--ln);color:var(--tx);font-size:12.5px;font-weight:700;padding:0 8px;outline:0}
.wp-sep{flex:none;width:1px;height:22px;background:var(--ln);margin:0 2px}
.wp-cswatch{width:16px;height:3px;border-radius:2px;position:absolute;bottom:4px;left:50%;transform:translateX(-50%)}
.wp-pop{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 4px;border-top:1px solid var(--ln)}
.wp-dot{width:28px;height:28px;border-radius:50%;border:2px solid var(--ln);cursor:pointer;display:inline-grid;place-items:center;font-size:10px;font-weight:800}
.wp-dot.on{border-color:var(--tx);transform:scale(1.12)}
.wp-chip-sm{flex:none;white-space:nowrap;min-height:36px;padding:7px 11px;border-radius:9px;background:var(--c2);border:1px solid var(--ln);color:var(--tx);font-size:12px;font-weight:700;touch-action:manipulation}
.wp-chip-sm.on{background:var(--ac);border-color:var(--ac);color:#fff}
.wp-scan-pend{position:relative;overflow:hidden;background:#fff;user-select:none}
.wp-preview-cv{display:block;width:100%;height:100%;background:#fff}
.wp-pres-wrap{position:relative;width:100%;height:100%;overflow:hidden;background:#0f172a;user-select:none;-webkit-touch-callout:none}
.wp-pres-wrap:not(.bg-ready) .wp-ov-wrap{opacity:0}
.wp-pres-wrap.bg-ready{background:#fff}
.wp-pres-wrap.bg-ready .wp-ov-wrap{opacity:1;transition:opacity .12s ease}
.wp-bg-cv{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:0}
.wp-ov-bg-patch{position:absolute;z-index:15;pointer-events:none;background-size:100% 100%;background-repeat:no-repeat}
.wp-ov-wrap{position:absolute;z-index:35;transform-origin:0 0;background:transparent}
.wp-ov-wrap:focus-within{z-index:42;outline:1.5px solid rgba(47,107,255,.85);outline-offset:1px;border-radius:2px;background:rgba(47,107,255,.04)}
.wp-ov-wrap .wp-p{margin:0;padding:0;outline:none;background:transparent !important;white-space:pre-wrap;word-break:normal;overflow-wrap:break-word;min-height:0}
.wp-ov-wrap .wp-p.ov-dirty{background:transparent !important}
.wp-ov-wrap.ocr-idle .wp-p{color:transparent !important;-webkit-text-fill-color:transparent !important;text-shadow:none !important;caret-color:#2f6bff}
.wp-scan-chip{position:absolute;top:10px;right:10px;background:rgba(15,23,42,.82);color:#e2e8f0;font-family:'PP-Arimo',Arial,sans-serif;font-size:10px;font-weight:700;padding:4px 9px;border-radius:99px;border:1px solid rgba(59,130,246,.45);pointer-events:none;z-index:2}
.wp-mode-hdr{display:none;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;margin:0 0 6px;border-radius:12px;background:#10182b;border:1px solid rgba(79,134,255,.35);flex:none}
.wp-mhdr-lbl{font-size:11px;font-weight:800;letter-spacing:.9px;color:#cbd5e1;text-align:center;flex:1}
.wp-mhdr-btn{padding:6px 13px;border-radius:9px;font-size:12px;font-weight:800;display:inline-flex;align-items:center;gap:5px;border:1px solid transparent;cursor:pointer}
.wp-mhdr-btn.apply{background:#2f6bff;color:#fff}
.wp-mhdr-btn.cancel{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.16);color:#f8fafc}
`;
    st.textContent = css;
    document.head.appendChild(st);
  }

  function resolveImageSrc(imgBlock) {
    if (!imgBlock) return '';
    if (imgBlock.objectUrl) return imgBlock.objectUrl;
    if (imgBlock.dataUrl) return imgBlock.dataUrl;
    if (imgBlock.bytes) {
      try {
        const blob = new Blob([imgBlock.bytes], { type: imgBlock.mime || 'image/png' });
        const url = URL.createObjectURL(blob);
        imgBlock.objectUrl = url;
        if (ED && ED._objectUrls) ED._objectUrls.push(url);
        return url;
      } catch { }
    }
    return '';
  }

  function bumpBlockVer(b) {
    if (!b || typeof b !== 'object') return;
    b._ver = (b._ver || 0) + 1;
    b._cachedVer = -1;
  }

  function bumpLocBlock(loc) {
    if (!loc || !loc.block) return;
    bumpBlockVer(loc.block);
    if (loc.preservedBlock) bumpBlockVer(loc.preservedBlock);
  }

  function cloneRuns(runs) {
    return (runs || []).map((r) => ({ ...r }));
  }

  function cloneBlock(b) {
    if (b.kind === 'paragraph') {
      return {
        ...b,
        list: b.list ? { ...b.list } : null,
        borderBottom: b.borderBottom ? { ...b.borderBottom } : null,
        runs: cloneRuns(b.runs)
      };
    }
    if (b.kind === 'table') {
      return {
        ...b,
        colWidths: b.colWidths.slice(),
        rows: b.rows.map((row) => ({
          cells: row.cells.map((cell) => ({
            ...cell,
            padding: { ...cell.padding },
            paragraphs: cell.paragraphs.map(cloneBlock)
          }))
        }))
      };
    }
    if (b.kind === 'columns') {
      return {
        ...b,
        colWidths: b.colWidths.slice(),
        columns: b.columns.map((col) => col.map(cloneBlock))
      };
    }
    if (b.kind === 'preserved-page') {
      return {
        ...b,
        overlays: (b.overlays || []).map(cloneBlock),
        images: (b.images || []).map((im) => ({ ...im, crop: im.crop ? { ...im.crop } : null }))
      };
    }
    // Images & placeholders share immutable binary Uint8Array references cleanly without copying buffers
    return { ...b, crop: b.crop ? { ...b.crop } : null };
  }

  function cloneDocBlocks(blocks) {
    return (blocks || []).map(cloneBlock);
  }

  function cloneFloatObjs(list) {
    return (list || []).map((f) => ({ ...f, crop: f.crop ? { ...f.crop } : null }));
  }

  function clonePageDrawings(map) {
    const out = {};
    if (!map) return out;
    for (const k of Object.keys(map)) {
      out[k] = (map[k] || []).map((s) => ({ ...s, pts: s.pts ? s.pts.map((p) => p.slice()) : undefined }));
    }
    return out;
  }

  function findSelectableObject(id) {
    if (!ED || !id) return null;
    for (const f of (ED.doc.floatObjs || [])) {
      if (f.id === id) return { kind: 'float', obj: f, list: ED.doc.floatObjs };
    }
    for (const b of (ED.doc.blocks || [])) {
      if (b.kind === 'image' && b.id === id) return { kind: 'flow-image', obj: b, list: ED.doc.blocks };
      if (b.kind === 'preserved-page' && b.images) {
        const im = b.images.find((x) => x.id === id);
        if (im) return { kind: 'pres-image', obj: im, parentBlock: b, list: b.images };
      }
    }
    return null;
  }

  function uid(prefix) {
    return (prefix || 'b') + '_' + Math.random().toString(36).slice(2, 9);
  }

  function runsText(runs) {
    return (runs || []).map((r) => r.text).join('');
  }

  function mergeRuns(runs) {
    const out = [];
    for (const r of runs || []) {
      if (!r || !r.text) continue;
      const prev = out[out.length - 1];
      if (
        prev &&
        prev.fontFamily === r.fontFamily &&
        (prev.origFontName || '') === (r.origFontName || '') &&
        !!prev.fontModified === !!r.fontModified &&
        Math.abs((prev.fontSize || 11) - (r.fontSize || 11)) < 0.05 &&
        (prev.color || '#000000') === (r.color || '#000000') &&
        !!prev.bold === !!r.bold &&
        (prev.fontWeight || (prev.bold ? 700 : 400)) === (r.fontWeight || (r.bold ? 700 : 400)) &&
        Math.abs((prev.horizontalScale || 1) - (r.horizontalScale || 1)) < 0.03 &&
        !!prev.italic === !!r.italic &&
        !!prev.underline === !!r.underline &&
        !!prev.strikethrough === !!r.strikethrough &&
        (prev.highlight || null) === (r.highlight || null) &&
        Math.abs((prev.letterSpacing || 0) - (r.letterSpacing || 0)) < 0.05
      ) {
        prev.text += r.text;
      } else {
        out.push({ ...r });
      }
    }
    return out;
  }

  function defaultRun(styleRef) {
    const r = styleRef || {};
    return {
      text: '',
      fontFamily: r.fontFamily || 'Arial',
      origFontName: r.origFontName || '',
      fontSize: r.fontSize || 11,
      fontWeight: r.fontWeight || (r.bold ? 700 : 400),
      horizontalScale: r.horizontalScale || 1,
      opacity: r.opacity != null ? r.opacity : 1,
      color: r.color || '#000000',
      highlight: r.highlight || null,
      bold: !!r.bold,
      italic: !!r.italic,
      underline: !!r.underline,
      strikethrough: !!r.strikethrough,
      letterSpacing: r.letterSpacing || 0
    };
  }

  function getRunAtOffset(runs, offset) {
    if (!runs || !runs.length) return defaultRun();
    let pos = 0;
    for (const r of runs) {
      const len = r.text.length;
      if (offset <= pos + len) return r;
      pos += len;
    }
    return runs[runs.length - 1];
  }

  function splitRunsAt(runs, offset) {
    const left = [], right = [];
    let pos = 0;
    for (const r of runs || []) {
      const len = r.text.length;
      const end = pos + len;
      if (end <= offset) {
        left.push({ ...r });
      } else if (pos >= offset) {
        right.push({ ...r });
      } else {
        const cut = offset - pos;
        if (cut > 0) left.push({ ...r, text: r.text.slice(0, cut) });
        if (cut < len) right.push({ ...r, text: r.text.slice(cut) });
      }
      pos = end;
    }
    return [mergeRuns(left), mergeRuns(right)];
  }

  function sliceRuns(runs, start, end) {
    const [, afterStart] = splitRunsAt(runs, start);
    const [mid] = splitRunsAt(afterStart, Math.max(0, end - start));
    return mid;
  }

  function replaceRunRange(runs, start, end, insertedRuns) {
    const [left] = splitRunsAt(runs, start);
    const [, right] = splitRunsAt(runs, end);
    const all = mergeRuns([...left, ...(insertedRuns || []), ...right]);
    if (!all.length) {
      const ref = getRunAtOffset(runs, start);
      return [defaultRun(ref)];
    }
    return all;
  }

  function applyStyleToRunRange(runs, start, end, patch) {
    if (start >= end) return runs;
    const [left, rest] = splitRunsAt(runs, start);
    const [mid, right] = splitRunsAt(rest, end - start);
    const styledMid = mid.map((r) => ({ ...r, ...patch }));
    return mergeRuns([...left, ...styledMid, ...right]);
  }

  function styleRunsSpanHtml(r) {
    const fam = FONT_STACKS[r.fontFamily] || FONT_STACKS['Arial'];
    const dec = [r.underline ? 'underline' : '', r.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || 'none';
    const ls = r.letterSpacing ? `letter-spacing:${r.letterSpacing}px;` : '';
    const bg = r.highlight ? `background-color:${r.highlight};` : '';
    const op = (r.opacity != null && r.opacity < 0.99) ? `opacity:${r.opacity};` : '';
    const fw = r.bold ? Math.max(600, r.fontWeight || 700) : (r.fontWeight && r.fontWeight >= 500 ? r.fontWeight : 400);
    return `font-family:${fam};font-size:${r.fontSize}px;color:${r.color || '#000000'};font-weight:${fw};font-style:${r.italic ? 'italic' : 'normal'};text-decoration:${dec};${bg}${ls}${op}`;
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderParaElementInner(para, subRuns, listMarkerText, boxWidth, isMeasure) {
    const runs = subRuns && subRuns.length ? subRuns : [defaultRun(para.runs[0])];
    let html = '';
    if (listMarkerText) {
      const r0 = runs[0];
      const mx = (para.indentFirst != null && para.indentFirst < 0) ? para.indentFirst : -14;
      html += `<span class="wp-marker" contenteditable="false" style="left:${mx}px;${styleRunsSpanHtml(r0)}">${escapeHtml(listMarkerText)}</span>`;
    }
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      const txt = r.text === '' && runs.length === 1 ? (isMeasure ? '\u00a0' : '<br>') : escapeHtml(r.text);
      html += `<span data-ri="${i}" style="${styleRunsSpanHtml(r)}">${txt}</span>`;
    }
    return html;
  }

  function buildParagraphElement(para, subRuns, opts) {
    opts = opts || {};
    const el = document.createElement('p');
    el.className = 'wp-p' + (para.list ? ' has-list' : '');
    el.dataset.bid = para.id;
    el.dataset.c0 = String(opts.c0 || 0);
    el.dataset.c1 = String(opts.c1 != null ? opts.c1 : runsText(para.runs).length);
    if (opts.tblId) {
      el.dataset.tbl = opts.tblId;
      el.dataset.r = String(opts.rowIdx);
      el.dataset.c = String(opts.colIdx);
    }

    const r0 = (subRuns && subRuns[0]) || (para.runs && para.runs[0]) || defaultRun();
    const spaceBefore = opts.isFirstFrag !== false ? (para.spaceBefore || 0) : 0;
    const spaceAfter = opts.isLastFrag !== false ? (para.spaceAfter || 0) : 0;
    const indentLeft = para.indentLeft || 0;
    const indentRight = para.indentRight || 0;
    const firstIndent = (opts.isFirstFrag !== false && !para.list) ? (para.indentFirst || 0) : 0;
    const borderCss = (opts.isLastFrag !== false && para.borderBottom)
      ? `border-bottom:${para.borderBottom.width || 1}px solid ${para.borderBottom.color || '#333'};padding-bottom:3px;`
      : '';

    const pFam = FONT_STACKS[r0.fontFamily] || FONT_STACKS['Arial'];
    const pFw = r0.bold ? Math.max(600, r0.fontWeight || 700) : (r0.fontWeight && r0.fontWeight >= 500 ? r0.fontWeight : 400);
    const pLs = r0.letterSpacing ? `letter-spacing:${r0.letterSpacing}px;` : '';
    el.style.cssText = `margin:${spaceBefore}px ${indentRight}px ${spaceAfter}px ${indentLeft}px;text-indent:${firstIndent}px;text-align:${para.align || 'left'};line-height:${para.lineSpacing || 1.2};font-family:${pFam};font-size:${r0.fontSize || 11}px;color:${r0.color || '#000000'};font-weight:${pFw};font-style:${r0.italic ? 'italic' : 'normal'};${pLs}${borderCss}`;
    el.innerHTML = renderParaElementInner(para, subRuns, opts.marker || '', opts.width, opts.isMeasure);
    return el;
  }

  /**
   * Computes exact line breaks and line Y offsets for a paragraph fragment using DOM Range rects.
   */
  function buildParaMeasureKey(para, c0, c1, boxWidth, markerText, isFirstFrag, isLastFrag) {
    let k = `${boxWidth}|${c0}:${c1}|${markerText || ''}|${isFirstFrag ? 1 : 0}${isLastFrag ? 1 : 0}|${para.align || 'left'}|${para.indentLeft || 0}|${para.indentFirst || 0}|${para.indentRight || 0}|${para.lineSpacing || 1.2}|${para.headingLevel || 0}|${para.spaceBefore || 0}|${para.spaceAfter ?? 6}|${para.borderBottom ? 1 : 0}`;
    const runs = para.runs || [];
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      k += `\x01${r.text}\x02${r.fontFamily || 'Arial'}|${r.fontSize || 11}|${r.bold ? 1 : 0}${r.italic ? 1 : 0}${r.underline ? 1 : 0}${r.strikethrough ? 1 : 0}|${r.letterSpacing || 0}`;
    }
    return k;
  }

  function assignListDisplayMarkers(blocks) {
    const listCounters = {};
    let prevWasList = false;
    for (const b of blocks || []) {
      if (b.kind === 'paragraph' && b.list) {
        const lvl = b.list.level || 0;
        if (b.list.type === 'number') {
          listCounters[lvl] = prevWasList ? (listCounters[lvl] || 0) + 1 : 1;
          b.list._displayMarker = listCounters[lvl] + '.';
        } else {
          b.list._displayMarker = b.list.marker || '•';
        }
        prevWasList = true;
      } else {
        prevWasList = false;
        for (const k in listCounters) delete listCounters[k];
      }
    }
  }

  function makeMeasureResult(measurerEl, para, subRuns, pEl, spaceBefore, contentHeight, spaceAfter, boxWidth, markerText, isFirstFrag, isLastFrag) {
    const totalHeight = spaceBefore + contentHeight + spaceAfter;
    let cachedLines = null;

    const computeLines = () => {
      const spans = [...pEl.querySelectorAll('span[data-ri]')];
      const fullStr = runsText(subRuns);
      if (!fullStr.length) {
        const r0 = subRuns[0] || defaultRun();
        const lh = contentHeight || r0.fontSize * (para.lineSpacing || 1.2);
        return [{
          charStart: 0, charEnd: 0,
          yTopOffset: 0, baselineOffset: r0.fontSize * 0.9, lineHeight: lh,
          isFirstParaLine: isFirstFrag, isLastParaLine: isLastFrag,
          marker: markerText || '',
          segments: [{ text: '', run: r0 }]
        }];
      }

      const charNodes = [];
      let globalPos = 0;
      for (const sp of spans) {
        const ri = +sp.dataset.ri;
        const run = subRuns[ri];
        const tn = sp.firstChild;
        if (!tn || tn.nodeType !== 3) continue;
        const len = tn.textContent.length;
        charNodes.push({ tn, len, start: globalPos, end: globalPos + len, run });
        globalPos += len;
      }

      if (!pEl.isConnected) {
        measurerEl.style.width = boxWidth + 'px';
        measurerEl.replaceChildren(pEl);
      }
      const curPRect = pEl.getBoundingClientRect();
      const range = document.createRange();
      const getCharTop = (idx) => {
        for (const cn of charNodes) {
          if (idx < cn.end) {
            const loc = Math.max(0, Math.min(cn.len - 1, idx - cn.start));
            range.setStart(cn.tn, loc);
            range.setEnd(cn.tn, loc + 1);
            const rects = range.getClientRects();
            if (rects.length) return rects[0].top - curPRect.top;
          }
        }
        return 0;
      };

      const lineBounds = [];
      let curStart = 0;
      const N = globalPos;
      while (curStart < N) {
        const lineTop = getCharTop(curStart);
        let lo = curStart, hi = N - 1, lineEnd = curStart;
        if (Math.abs(getCharTop(hi) - lineTop) < 3) {
          lineEnd = hi;
        } else {
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const mt = getCharTop(mid);
            if (mt <= lineTop + 3) {
              lineEnd = mid;
              lo = mid + 1;
            } else {
              hi = mid - 1;
            }
          }
        }

        let minTop = 1e9, maxBot = 0, maxSz = 10;
        for (const cn of charNodes) {
          const s0 = Math.max(curStart, cn.start);
          const s1 = Math.min(lineEnd + 1, cn.end);
          if (s1 > s0) {
            range.setStart(cn.tn, s0 - cn.start);
            range.setEnd(cn.tn, s1 - cn.start);
            const r = range.getBoundingClientRect();
            if (r.height > 0) {
              minTop = Math.min(minTop, r.top - curPRect.top);
              maxBot = Math.max(maxBot, r.bottom - curPRect.top);
            }
            maxSz = Math.max(maxSz, cn.run.fontSize || 11);
          }
        }
        if (minTop > 1e8) { minTop = 0; maxBot = contentHeight; }
        const lh = Math.max(maxSz, maxBot - minTop);
        lineBounds.push({
          charStart: curStart,
          charEnd: lineEnd + 1,
          yTopOffset: minTop,
          baselineOffset: minTop + lh * 0.78,
          lineHeight: lh,
          isFirstParaLine: isFirstFrag && lineBounds.length === 0,
          isLastParaLine: false,
          marker: (isFirstFrag && lineBounds.length === 0 && markerText) ? markerText : '',
          segments: sliceRuns(subRuns, curStart, lineEnd + 1).map((r) => ({ text: r.text, run: r }))
        });
        curStart = lineEnd + 1;
      }
      if (lineBounds.length && isLastFrag) {
        lineBounds[lineBounds.length - 1].isLastParaLine = true;
      }
      return lineBounds;
    };

    return {
      spaceBefore,
      contentHeight,
      spaceAfter,
      totalHeight,
      extractLines: () => {
        if (cachedLines) return cachedLines;
        cachedLines = computeLines();
        return cachedLines;
      }
    };
  }

  function recordMetricEntry(cacheKey, res) {
    if (!ED || !ED._diskMetricsMap || !cacheKey) return;
    if (ED._diskMetricsMap.size >= 3000) return;
    if (!ED._diskMetricsMap.has(cacheKey)) {
      ED._diskMetricsMap.set(cacheKey, [+res.spaceBefore.toFixed(2), +res.contentHeight.toFixed(2), +res.spaceAfter.toFixed(2), +res.totalHeight.toFixed(2)]);
      ED._metricsDirty = true;
    }
  }

  function flushDiskMetricsCache() {
    if (!ED || !ED._metricsDirty || !ED.doc || !ED.doc._fp || !ED._diskMetricsMap || !ED._diskMetricsMap.size) return;
    if (!window.PDF_STRUCT || !window.PDF_STRUCT.saveCachedMetrics) return;
    ED._metricsDirty = false;
    window.PDF_STRUCT.saveCachedMetrics(ED.doc._fp, Array.from(ED._diskMetricsMap.entries()));
  }

  function hydrateDiskMetrics(entries) {
    if (!ED || !ED._mCache || !Array.isArray(entries)) return;
    const mCache = ED._mCache;
    const diskMap = ED._diskMetricsMap;
    for (let i = 0; i < entries.length; i++) {
      const [k, v] = entries[i];
      if (!v || v.length < 4) continue;
      if (diskMap && diskMap.size < 3000) diskMap.set(k, v);
      mCache.set(k, {
        spaceBefore: v[0],
        contentHeight: v[1],
        spaceAfter: v[2],
        totalHeight: v[3],
        _fromDisk: true
      });
    }
  }

  function premeasureParagraphsBatch(measurerEl, docModel, blocksList) {
    if (!ED || !measurerEl || !docModel) return;
    const blocks = blocksList || docModel.blocks;
    assignListDisplayMarkers(docModel.blocks);
    const ps = docModel.pageSetup;
    const usableW = Math.max(120, ps.width - ps.margins.left - ps.margins.right);
    const cache = ED._mCache;
    if (!cache) return;

    const pending = [];
    for (let i = 0; i < blocks.length; i++) {
      const para = blocks[i];
      if (!para || para.kind !== 'paragraph') continue;
      const fullLen = runsText(para.runs).length;
      const marker = para.list ? (para.list._displayMarker || para.list.marker || '•') : '';
      const pVer = para._ver || 0;
      const runCount = para.runs ? para.runs.length : 0;
      if (
        para._cachedVer === pVer &&
        para._lastRunCnt === runCount &&
        para._lastLen === fullLen &&
        para._lastBoxW === usableW &&
        para._lastMarker === marker &&
        para._lastMeasure
      ) {
        continue;
      }
      const key = buildParaMeasureKey(para, 0, fullLen, usableW, marker, true, true);
      if (cache.has(key)) {
        const hit = cache.get(key);
        if (hit && hit._fromDisk && !hit.extractLines) {
          const wrapped = {
            spaceBefore: hit.spaceBefore,
            contentHeight: hit.contentHeight,
            spaceAfter: hit.spaceAfter,
            totalHeight: hit.totalHeight,
            extractLines: () => measureParagraphLines(measurerEl, para, 0, fullLen, usableW, marker, true, true, true).extractLines()
          };
          cache.set(key, wrapped);
        }
        const finalHit = cache.get(key);
        para._cachedVer = pVer;
        para._lastRunCnt = runCount;
        para._lastLen = fullLen;
        para._lastBoxW = usableW;
        para._lastMarker = marker;
        para._lastMeasure = finalHit;
        continue;
      }
      const pEl = buildParagraphElement(para, para.runs, {
        c0: 0, c1: fullLen,
        marker,
        isFirstFrag: true,
        isLastFrag: true,
        width: usableW,
        isMeasure: true
      });
      pending.push({ para, pEl, key, fullLen, marker, pVer, runCount });
    }

    if (!pending.length) return;
    measurerEl.style.width = usableW + 'px';
    const CHUNK = 36;
    for (let s = 0; s < pending.length; s += CHUNK) {
      const slice = pending.slice(s, s + CHUNK);
      measurerEl.replaceChildren(...slice.map((x) => x.pEl));
      // Single Blink layout calculation for the whole chunk of paragraphs
      const rects = slice.map((x) => x.pEl.getBoundingClientRect().height);
      for (let j = 0; j < slice.length; j++) {
        const item = slice[j];
        const sb = item.para.spaceBefore || 0;
        const sa = item.para.spaceAfter || 0;
        const res = makeMeasureResult(measurerEl, item.para, item.para.runs, item.pEl, sb, rects[j], sa, usableW, item.marker, true, true);
        if (cache.size >= 4000) cache.delete(cache.keys().next().value);
        cache.set(item.key, res);
        recordMetricEntry(item.key, res);
        item.para._cachedVer = item.pVer;
        item.para._lastRunCnt = item.runCount;
        item.para._lastLen = item.fullLen;
        item.para._lastBoxW = usableW;
        item.para._lastMarker = item.marker;
        item.para._lastMeasure = res;
      }
    }
    measurerEl.innerHTML = '';
  }

  function measureParagraphLines(measurerEl, para, c0, c1, boxWidth, markerText, isFirstFrag, isLastFrag, forceDom) {
    const fullLen = runsText(para.runs).length;
    const mStr = markerText || '';
    const pVer = para._ver || 0;
    const runCount = para.runs ? para.runs.length : 0;

    if (
      !forceDom &&
      c0 === 0 && c1 === fullLen && isFirstFrag && isLastFrag &&
      para._cachedVer === pVer &&
      para._lastRunCnt === runCount &&
      para._lastLen === fullLen &&
      para._lastBoxW === boxWidth &&
      para._lastMarker === mStr &&
      para._lastMeasure
    ) {
      return para._lastMeasure;
    }

    const cache = ED && ED._mCache;
    const cacheKey = cache ? buildParaMeasureKey(para, c0, c1, boxWidth, mStr, isFirstFrag, isLastFrag) : null;
    if (!forceDom && cache && cache.has(cacheKey)) {
      const hit = cache.get(cacheKey);
      let wrapped = hit;
      if (hit && hit._fromDisk && !hit.extractLines) {
        wrapped = {
          spaceBefore: hit.spaceBefore,
          contentHeight: hit.contentHeight,
          spaceAfter: hit.spaceAfter,
          totalHeight: hit.totalHeight,
          extractLines: () => {
            const exact = measureParagraphLines(measurerEl, para, c0, c1, boxWidth, markerText, isFirstFrag, isLastFrag, true);
            return exact.extractLines();
          }
        };
        cache.set(cacheKey, wrapped);
      }
      if (c0 === 0 && c1 === fullLen && isFirstFrag && isLastFrag) {
        para._cachedVer = pVer;
        para._lastRunCnt = runCount;
        para._lastLen = fullLen;
        para._lastBoxW = boxWidth;
        para._lastMarker = mStr;
        para._lastMeasure = wrapped;
      }
      return wrapped;
    }

    const subRuns = c0 === 0 && c1 === fullLen ? para.runs : sliceRuns(para.runs, c0, c1);
    const pEl = buildParagraphElement(para, subRuns, {
      c0, c1,
      marker: markerText,
      isFirstFrag,
      isLastFrag,
      width: boxWidth,
      isMeasure: true
    });
    measurerEl.style.width = boxWidth + 'px';
    measurerEl.replaceChildren(pEl);

    const pRect = pEl.getBoundingClientRect();
    const spaceBefore = isFirstFrag ? (para.spaceBefore || 0) : 0;
    const spaceAfter = isLastFrag ? (para.spaceAfter || 0) : 0;
    const result = makeMeasureResult(measurerEl, para, subRuns, pEl, spaceBefore, pRect.height, spaceAfter, boxWidth, markerText, isFirstFrag, isLastFrag);

    if (cache && cacheKey) {
      if (cache.size >= 4000) {
        cache.delete(cache.keys().next().value);
      }
      cache.set(cacheKey, result);
      recordMetricEntry(cacheKey, result);
      if (c0 === 0 && c1 === fullLen && isFirstFrag && isLastFrag) {
        para._cachedVer = pVer;
        para._lastRunCnt = runCount;
        para._lastLen = fullLen;
        para._lastBoxW = boxWidth;
        para._lastMarker = mStr;
        para._lastMeasure = result;
      }
    }

    return result;
  }

  /**
   * Paginates the entire DocModel into discrete printable pages.
   * Reuses per-block measurements when unchanged for fast repagination.
   */
  function paginateDocModel(docModel, measurerEl, wantAllLines) {
    const ps = docModel.pageSetup;
    const margins = ps.margins;
    const usableW = Math.max(120, ps.width - margins.left - margins.right);
    const usableH = Math.max(120, ps.height - margins.top - margins.bottom - (ps.headerHeight || 0) - (ps.footerHeight || 0));
    const startY = margins.top + (ps.headerHeight || 0);

    assignListDisplayMarkers(docModel.blocks);

    const pages = [];
    let curPage = null;
    let curY = 0;

    const newPage = () => {
      curPage = { pageIndex: pages.length, pageWidth: ps.width, pageHeight: ps.height, isPreserved: false, fragments: [] };
      pages.push(curPage);
      curY = 0;
    };
    newPage();

    const pushParagraphRecursive = (para, boxLeft, boxWidth, isInCol, colPageAcc) => {
      const fullLen = runsText(para.runs).length;
      const marker = para.list ? (para.list._displayMarker || para.list.marker || '•') : '';
      let c0 = 0;
      let isFirst = true;

      while (true) {
        const m = measureParagraphLines(measurerEl, para, c0, fullLen, boxWidth, isFirst ? marker : '', isFirst, true);
        const sb = isFirst ? (para.spaceBefore || 0) : 0;
        const avail = usableH - curY;

        if (sb + m.contentHeight <= avail + 0.5) {
          // Fits completely on current page!
          const lines = wantAllLines ? m.extractLines() : null;
          const frag = {
            kind: 'paragraph',
            block: para,
            c0,
            c1: fullLen,
            isFirst,
            isLast: true,
            marker: isFirst ? marker : '',
            xLeft: boxLeft,
            width: boxWidth,
            yTop: startY + curY + sb,
            spaceBefore: sb,
            contentHeight: m.contentHeight,
            spaceAfter: para.spaceAfter || 0,
            lines
          };
          curPage.fragments.push(frag);
          curY += sb + m.contentHeight + (para.spaceAfter || 0);
          break;
        }

        // Doesn't fit completely: inspect lines to see if we can split cleanly between lines
        const lines = m.extractLines();
        let fitLines = 0;
        for (let li = 0; li < lines.length; li++) {
          const lineBottom = sb + lines[li].yTopOffset + lines[li].lineHeight;
          if (lineBottom <= avail + 0.5) fitLines = li + 1;
          else break;
        }

        // Keep headings together with following line when possible, or if 0 lines fit -> push to next page
        if ((fitLines === 0 || (para.headingLevel > 0 && fitLines < lines.length)) && curY > 0.5) {
          newPage();
          continue;
        }

        if (fitLines === 0) fitLines = 1; // At top of empty page, at least 1 line must progress
        if (fitLines >= lines.length) {
          // Fits all lines (without spaceAfter)
          const lastLn = lines[lines.length - 1];
          const frag = {
            kind: 'paragraph',
            block: para,
            c0,
            c1: fullLen,
            isFirst,
            isLast: true,
            marker: isFirst ? marker : '',
            xLeft: boxLeft,
            width: boxWidth,
            yTop: startY + curY + sb,
            spaceBefore: sb,
            contentHeight: lastLn.yTopOffset + lastLn.lineHeight,
            spaceAfter: para.spaceAfter || 0,
            lines
          };
          curPage.fragments.push(frag);
          curY += sb + frag.contentHeight + (para.spaceAfter || 0);
          break;
        }

        // Split cleanly after line `fitLines - 1`
        const splitCharRel = lines[fitLines - 1].charEnd;
        const splitCharAbs = c0 + splitCharRel;
        const keptLines = lines.slice(0, fitLines);
        const lastKept = keptLines[keptLines.length - 1];
        const frag = {
          kind: 'paragraph',
          block: para,
          c0,
          c1: splitCharAbs,
          isFirst,
          isLast: false,
          marker: isFirst ? marker : '',
          xLeft: boxLeft,
          width: boxWidth,
          yTop: startY + curY + sb,
          spaceBefore: sb,
          contentHeight: lastKept.yTopOffset + lastKept.lineHeight,
          spaceAfter: 0,
          lines: keptLines
        };
        curPage.fragments.push(frag);
        c0 = splitCharAbs;
        isFirst = false;
        newPage();
        if (c0 >= fullLen) break;
      }
    };

    for (let bi = 0; bi < docModel.blocks.length; bi++) {
      const b = docModel.blocks[bi];

      if (b.kind === 'preserved-page') {
        if (curPage.fragments.length > 0) newPage();
        const pw = b.pageWidth || ps.width;
        const ph = b.pageHeight || ps.height;
        curPage.pageWidth = pw;
        curPage.pageHeight = ph;
        curPage.isPreserved = true;
        curPage.fragments.push({
          kind: 'preserved-page',
          block: b,
          sourcePage: b.sourcePage,
          pageWidth: pw,
          pageHeight: ph,
          yTop: 0,
          width: pw,
          height: ph
        });
        curY = usableH;
        continue;
      }

      if (curPage.isPreserved) newPage();

      if (b.kind === 'pending-page' || b.kind === 'scanned-pending') {
        if (curPage.fragments.length > 0) newPage();
        const pw = b.pageWidth || ps.width;
        const ph = b.pageHeight || ps.height;
        curPage.pageWidth = pw;
        curPage.pageHeight = ph;
        curPage.fragments.push({
          kind: b.kind,
          block: b,
          sourcePage: b.sourcePage,
          pageWidth: pw,
          pageHeight: ph,
          yTop: startY,
          width: usableW,
          height: usableH
        });
        curY = usableH;
        continue;
      }

      if (b.kind === 'page-break') {
        if (curPage.fragments.length > 0 || bi < docModel.blocks.length - 1) {
          curPage.fragments.push({ kind: 'page-break', block: b, yTop: startY + curY });
          newPage();
        }
        continue;
      }

      if (b.kind === 'paragraph') {
        pushParagraphRecursive(b, margins.left, usableW);
        continue;
      }

      if (b.kind === 'rule') {
        const h = (b.spaceBefore || 0) + (b.thickness || 1) + (b.spaceAfter || 0);
        if (curY + h > usableH && curY > 0.5) newPage();
        curPage.fragments.push({
          kind: 'rule',
          block: b,
          yTop: startY + curY,
          height: h
        });
        curY += h;
        continue;
      }

      if (b.kind === 'image') {
        const sb = b.spaceBefore || 0;
        const sa = b.spaceAfter || 0;
        let rw = b.width, rh = b.height;
        if (rw > usableW) {
          const s = usableW / rw;
          rw *= s; rh *= s;
        }
        if (rh > usableH - 12) {
          const s = (usableH - 12) / rh;
          rw *= s; rh *= s;
        }
        if (curY + sb + rh > usableH && curY > 0.5) newPage();
        curPage.fragments.push({
          kind: 'image',
          block: b,
          yTop: startY + curY + sb,
          renderWidth: rw,
          renderHeight: rh
        });
        curY += sb + rh + sa;
        continue;
      }

      if (b.kind === 'table') {
        const totalColW = b.colWidths.reduce((a, c) => a + c, 0) || usableW;
        const scaleW = totalColW > usableW ? usableW / totalColW : 1;
        const rowLayouts = [];

        for (let ri = 0; ri < b.rows.length; ri++) {
          const row = b.rows[ri];
          let maxRowH = 16;
          const cellLayouts = [];
          for (let ci = 0; ci < row.cells.length; ci++) {
            const cell = row.cells[ci];
            const cw = (b.colWidths[ci] || (usableW / row.cells.length)) * scaleW;
            const pad = cell.padding || { top: 3, right: 5, bottom: 3, left: 5 };
            const inW = Math.max(16, cw - (pad.left || 4) - (pad.right || 4));
            const paraLayouts = [];
            let cy = 0;
            for (const cp of cell.paragraphs) {
              const cpLen = runsText(cp.runs).length;
              const pm = measureParagraphLines(measurerEl, cp, 0, cpLen, inW, cp.list ? (cp.list.marker || '•') : '', true, true);
              paraLayouts.push({
                block: cp,
                spaceBefore: pm.spaceBefore,
                totalHeight: pm.totalHeight,
                lines: wantAllLines ? pm.extractLines() : null
              });
              cy += pm.totalHeight;
            }
            const ch = (pad.top || 3) + cy + (pad.bottom || 3);
            maxRowH = Math.max(maxRowH, ch);
            cellLayouts.push({ cell, paraLayouts, height: ch });
          }
          rowLayouts.push({ rowIdx: ri, height: maxRowH, cells: cellLayouts });
        }

        // Paginate table row-by-row so rows are never sliced mid-row!
        let r0 = 0;
        const sb = b.spaceBefore || 0;
        const sa = b.spaceAfter || 0;
        if (rowLayouts.length && curY + sb + rowLayouts[0].height > usableH && curY > 0.5) {
          newPage();
        }
        while (r0 < rowLayouts.length) {
          let r1 = r0;
          let accH = r0 === 0 ? sb : 0;
          while (r1 < rowLayouts.length && (curY + accH + rowLayouts[r1].height <= usableH + 0.5 || (r1 === r0 && curY === 0))) {
            accH += rowLayouts[r1].height;
            r1++;
          }
          if (r1 === r0) {
            newPage();
            continue;
          }
          const slice = rowLayouts.slice(r0, r1);
          const sliceH = slice.reduce((a, r) => a + r.height, 0);
          curPage.fragments.push({
            kind: 'table',
            block: b,
            rowStart: r0,
            rowEnd: r1,
            rowLayouts: slice,
            yTop: startY + curY + (r0 === 0 ? sb : 0),
            height: sliceH
          });
          curY += (r0 === 0 ? sb : 0) + sliceH;
          r0 = r1;
          if (r0 < rowLayouts.length) newPage();
        }
        curY += sa;
        continue;
      }

      if (b.kind === 'columns') {
        const gap = b.gap || 16;
        const colW = (usableW - gap * (b.columns.length - 1)) / b.columns.length;
        // Measure each column's height
        const colHeights = b.columns.map((colBlocks, ci) => {
          let h = 0;
          for (const cb of colBlocks) {
            if (cb.kind === 'paragraph') {
              const pm = measureParagraphLines(measurerEl, cb, 0, runsText(cb.runs).length, colW, cb.list ? (cb.list.marker || '•') : '', true, true);
              h += pm.totalHeight;
            } else if (cb.kind === 'rule') {
              h += (cb.spaceBefore || 0) + (cb.thickness || 1) + (cb.spaceAfter || 0);
            }
          }
          return h;
        });
        const totalH = Math.max(...colHeights, 20);
        if (curY + totalH > usableH && curY > 0.5) {
          newPage();
        }
        const colItems = b.columns.map((colBlocks, ci) => {
          const xLeft = margins.left + ci * (colW + gap);
          let yOff = startY + curY;
          const frags = [];
          for (const cb of colBlocks) {
            if (cb.kind === 'paragraph') {
              const len = runsText(cb.runs).length;
              const pm = measureParagraphLines(measurerEl, cb, 0, len, colW, cb.list ? (cb.list.marker || '•') : '', true, true);
              frags.push({
                kind: 'paragraph', block: cb, c0: 0, c1: len, isFirst: true, isLast: true,
                marker: cb.list ? (cb.list.marker || '•') : '',
                xLeft, width: colW, yTop: yOff + pm.spaceBefore,
                lines: wantAllLines ? pm.extractLines() : null
              });
              yOff += pm.totalHeight;
            } else if (cb.kind === 'rule') {
              frags.push({ kind: 'rule', block: cb, yTop: yOff });
              yOff += (cb.spaceBefore || 0) + (cb.thickness || 1) + (cb.spaceAfter || 0);
            }
          }
          return { colIndex: ci, xLeft, width: colW, blocks: colBlocks, fragments: frags };
        });
        curPage.fragments.push({
          kind: 'columns',
          block: b,
          yTop: startY + curY,
          height: totalH,
          colItems
        });
        curY += totalH + 4;
      }
    }

    // Ensure at least one editable paragraph exists on the last page if empty
    if (!pages.length) newPage();
    return pages;
  }

  /* ================= LIVE WORD EDITOR CONTROLLER ================= */

  let ED = null;

  function findBlockLocation(blocks, blockId) {
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.id === blockId) return { block: b, index: i, parentList: blocks, table: null };
      if (b.kind === 'table') {
        for (let r = 0; r < b.rows.length; r++) {
          for (let c = 0; c < b.rows[r].cells.length; c++) {
            const ps = b.rows[r].cells[c].paragraphs;
            for (let pi = 0; pi < ps.length; pi++) {
              if (ps[pi].id === blockId) {
                return { block: ps[pi], index: pi, parentList: ps, table: b, rowIdx: r, colIdx: c };
              }
            }
          }
        }
      }
      if (b.kind === 'columns') {
        for (let ci = 0; ci < b.columns.length; ci++) {
          for (let pi = 0; pi < b.columns[ci].length; pi++) {
            if (b.columns[ci][pi].id === blockId) {
              return { block: b.columns[ci][pi], index: pi, parentList: b.columns[ci], columnsBlock: b, colIdx: ci };
            }
          }
        }
      }
      if (b.kind === 'preserved-page') {
        const ovs = b.overlays || [];
        for (let oi = 0; oi < ovs.length; oi++) {
          if (ovs[oi].id === blockId) {
            return { block: ovs[oi], index: oi, parentList: ovs, preservedBlock: b, isOverlay: true };
          }
        }
      }
    }
    return null;
  }

  function getOffsetInParagraphElement(pEl, container, nodeOffset) {
    const c0 = +(pEl.dataset.c0 || 0);
    if (container === pEl) {
      let off = 0;
      const children = [...pEl.childNodes];
      for (let i = 0; i < Math.min(nodeOffset, children.length); i++) {
        const ch = children[i];
        if (ch.classList && ch.classList.contains('wp-marker')) continue;
        off += (ch.textContent || '').replace(/\u200b/g, '').length;
      }
      return c0 + off;
    }
    // If container is an element descendant (e.g. <span>, <b>, <i>), locate exact target boundary child/point
    if (container && container.nodeType === 1) {
      const targetChild = container.childNodes[nodeOffset] || null;
      let off = 0;
      let found = false;
      const walkEl = (el) => {
        if (found) return;
        for (const ch of el.childNodes) {
          if (found) return;
          if (el === container && ch === targetChild) {
            found = true;
            return;
          }
          if (ch.nodeType === 3) {
            off += ch.textContent.replace(/\u200b/g, '').length;
          } else if (ch.nodeType === 1) {
            if (ch.classList && ch.classList.contains('wp-marker')) continue;
            walkEl(ch);
          }
        }
        if (el === container && !targetChild) found = true;
      };
      walkEl(pEl);
      return c0 + off;
    }
    let off = 0;
    const walker = document.createTreeWalker(pEl, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) {
      if (n.parentElement && n.parentElement.classList.contains('wp-marker')) continue;
      if (n === container) {
        const before = n.textContent.slice(0, nodeOffset).replace(/\u200b/g, '').length;
        return c0 + off + before;
      }
      off += n.textContent.replace(/\u200b/g, '').length;
    }
    return c0 + off;
  }

  function captureAnchor() {
    if (!ED) return null;
    if (ED.wholeDocSelected) {
      const firstP = findAllEditableParas(ED.doc.blocks)[0];
      const allP = findAllEditableParas(ED.doc.blocks);
      const lastP = allP[allP.length - 1];
      if (firstP && lastP) {
        return {
          wholeDoc: true,
          startBid: firstP.id,
          startOff: 0,
          endBid: lastP.id,
          endOff: runsText(lastP.runs).length
        };
      }
    }
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return ED.lastAnchor || null;
    const r = sel.getRangeAt(0);
    const pStart = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest('.wp-p');
    const pEnd = (r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentElement)?.closest('.wp-p');
    if (!pStart || !pEnd) return ED.lastAnchor || null;
    const a = {
      wholeDoc: false,
      startBid: pStart.dataset.bid,
      startOff: getOffsetInParagraphElement(pStart, r.startContainer, r.startOffset),
      endBid: pEnd.dataset.bid,
      endOff: getOffsetInParagraphElement(pEnd, r.endContainer, r.endOffset)
    };
    ED.lastAnchor = a;
    if (a.startBid !== a.endBid || a.startOff !== a.endOff) {
      ED.lastNonCollapsedAnchor = a;
    }
    return a;
  }

  function findDomPosForOffset(bid, targetOff, preferStart) {
    const frags = [...document.querySelectorAll(`.wp-p[data-bid="${CSS.escape(bid)}"]`)];
    if (!frags.length) return null;
    let pEl = frags[frags.length - 1];
    for (const f of frags) {
      const c0 = +(f.dataset.c0 || 0), c1 = +(f.dataset.c1 || 0);
      if (targetOff > c0 && targetOff < c1) { pEl = f; break; }
      if (targetOff === c0 && (preferStart || f === frags[0])) { pEl = f; break; }
      if (targetOff === c1 && !preferStart) { pEl = f; break; }
      if (targetOff <= c1) { pEl = f; break; }
    }
    const c0 = +(pEl.dataset.c0 || 0);
    const relTarget = Math.max(0, targetOff - c0);
    const walker = document.createTreeWalker(pEl, NodeFilter.SHOW_TEXT, null);
    let n, acc = 0, lastText = null;
    while ((n = walker.nextNode())) {
      if (n.parentElement && n.parentElement.classList.contains('wp-marker')) continue;
      lastText = n;
      const len = n.textContent.length;
      if (relTarget <= acc + len) {
        return { node: n, offset: Math.max(0, Math.min(len, relTarget - acc)), pEl };
      }
      acc += len;
    }
    if (lastText) return { node: lastText, offset: lastText.textContent.length, pEl };
    return { node: pEl, offset: 0, pEl };
  }

  function findPageIndexForBlock(bid) {
    if (!ED || !ED.pages || !bid) return -1;
    for (let pi = 0; pi < ED.pages.length; pi++) {
      const frags = ED.pages[pi].fragments;
      for (let fi = 0; fi < frags.length; fi++) {
        const f = frags[fi];
        if (f.block && f.block.id === bid) return pi;
        if (f.kind === 'table' && f.block.rows) {
          for (const r of f.block.rows) {
            for (const c of r.cells) {
              if (c.paragraphs && c.paragraphs.some((p) => p.id === bid)) return pi;
            }
          }
        } else if (f.kind === 'columns' && f.colItems) {
          for (const ci of f.colItems) {
            if (ci.blocks && ci.blocks.some((cb) => cb.id === bid)) return pi;
          }
        } else if (f.kind === 'preserved-page' && f.block.overlays) {
          if (f.block.overlays.some((ov) => ov.id === bid)) return pi;
        }
      }
    }
    return -1;
  }

  function findSlotYIndex(idxArr, targetY) {
    if (!idxArr || !idxArr.length) return -1;
    let lo = 0, hi = idxArr.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (idxArr[mid].y0 <= targetY) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return idxArr[ans] ? idxArr[ans].bid : -1;
  }

  function ensureActiveCaretVisible(pad = 22) {
    if (!ED || ED._selDragging || ED._pinchActive || (ED._justTappedAt && performance.now() - ED._justTappedAt < 280)) return;
    const vp = $('#wp-vp');
    if (!vp) return;
    try {
      const sel = window.getSelection();
      let rect = null;
      if (sel && sel.rangeCount > 0 && vp.contains(sel.anchorNode)) {
        const rng = sel.getRangeAt(0).cloneRange();
        rng.collapse(false);
        const rects = rng.getClientRects();
        if (rects && rects.length && (rects[0].height > 0 || rects[0].top > 0)) rect = rects[0];
        if (!rect) {
          const br = rng.getBoundingClientRect();
          if (br && (br.height > 0 || br.top > 0)) rect = br;
        }
        if (!rect) {
          let nd = rng.endContainer;
          if (nd && nd.nodeType === 3) nd = nd.parentElement;
          if (nd && typeof nd.getBoundingClientRect === 'function') rect = nd.getBoundingClientRect();
        }
      }
      if (!rect || (rect.height === 0 && rect.top === 0)) {
        const ae = document.activeElement;
        if (ae && vp.contains(ae)) rect = ae.getBoundingClientRect();
      }
      if (!rect || (rect.height === 0 && rect.top === 0)) return;
      const vRect = vp.getBoundingClientRect();
      const topLimit = vRect.top + 14;
      const botLimit = vRect.bottom - Math.max(18, pad);
      if (rect.bottom > botLimit) {
        vp.scrollTop += (rect.bottom - botLimit);
      } else if (rect.top < topLimit) {
        vp.scrollTop += (rect.top - topLimit);
      }
    } catch { }
  }

  function restoreAnchor(anchor, shouldFocus) {
    if (!anchor || !ED) return;
    const vp = $('#wp-vp');
    const savedTop = vp ? vp.scrollTop : 0;
    const savedLeft = vp ? vp.scrollLeft : 0;

    if (anchor.wholeDoc) {
      ED.wholeDocSelected = true;
      document.querySelectorAll('.wp-body').forEach((b) => b.classList.add('sel-all'));
      document.querySelectorAll('.wp-p').forEach((p) => p.classList.add('sel-all-p'));
      return;
    }
    ED.wholeDocSelected = false;
    document.querySelectorAll('.wp-body.sel-all').forEach((b) => b.classList.remove('sel-all'));
    document.querySelectorAll('.wp-p.sel-all-p').forEach((p) => p.classList.remove('sel-all-p'));

    ED.lastAnchor = anchor;
    if (!shouldFocus) {
      const ae = document.activeElement;
      if (ae && ae.isContentEditable && ae.closest('#wp-vp')) {
        try { ae.blur(); } catch { }
      }
      const sel = window.getSelection();
      if (sel && sel.rangeCount) {
        try { sel.removeAllRanges(); } catch { }
      }
      if (vp) { vp.scrollTop = savedTop; vp.scrollLeft = savedLeft; }
      return;
    }

    if (typeof ensurePageHydrated === 'function') {
      const p1Idx = findPageIndexForBlock(anchor.startBid);
      if (p1Idx >= 0) ensurePageHydrated(p1Idx);
      const p2Idx = findPageIndexForBlock(anchor.endBid);
      if (p2Idx >= 0 && p2Idx !== p1Idx) ensurePageHydrated(p2Idx);
    }

    const p1 = findDomPosForOffset(anchor.startBid, anchor.startOff, true);
    const p2 = findDomPosForOffset(anchor.endBid, anchor.endOff, anchor.startBid === anchor.endBid && anchor.startOff === anchor.endOff);
    if (!p1 || !p2) {
      if (vp) { vp.scrollTop = savedTop; vp.scrollLeft = savedLeft; }
      return;
    }

    const body = p1.pEl.closest('.wp-body');
    const focusTarget = (body && body.isContentEditable) ? body : (p1.pEl.closest('[contenteditable="true"]') || p1.pEl);
    if (shouldFocus && focusTarget && document.activeElement !== focusTarget) {
      try { focusTarget.focus({ preventScroll: true }); } catch { }
    }

    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.setStart(p1.node, p1.offset);
      range.setEnd(p2.node, p2.offset);
      sel.removeAllRanges();
      sel.addRange(range);
      ED.lastAnchor = anchor;
      // Restore scrollTop if Android WebView focus caused an unwanted jump to page top
      if (vp && Math.abs(vp.scrollTop - savedTop) > 12) {
        vp.scrollTop = savedTop;
        vp.scrollLeft = savedLeft;
      }
      ED._lastRectBid = anchor.startBid;
      ED._lastRectOff = anchor.startOff || 0;
      if (shouldFocus) ensureActiveCaretVisible(22);
    } catch { }
  }

  function findAllEditableParas(blocks) {
    const out = [];
    for (const b of blocks) {
      if (b.kind === 'paragraph') out.push(b);
      else if (b.kind === 'table') {
        for (const r of b.rows) for (const c of r.cells) out.push(...c.paragraphs);
      } else if (b.kind === 'columns') {
        for (const col of b.columns) out.push(...findAllEditableParas(col));
      } else if (b.kind === 'preserved-page') {
        out.push(...(b.overlays || []));
      }
    }
    return out;
  }

  function orderedParagraphIdsBetween(startBid, endBid) {
    const all = findAllEditableParas(ED.doc.blocks);
    let i0 = all.findIndex((p) => p.id === startBid);
    let i1 = all.findIndex((p) => p.id === endBid);
    if (i0 < 0 || i1 < 0) return [];
    if (i0 > i1) [i0, i1] = [i1, i0];
    return all.slice(i0, i1 + 1);
  }

  /**
   * Computes current formatting state at cursor or across selection (including 'mixed'!).
   */
  function inspectSelectionFormatting() {
    const fallback = {
      fontFamily: 'Arial', fontSize: 11, color: '#000000', highlight: null,
      bold: false, italic: false, underline: false, strikethrough: false,
      align: 'left', listType: null, lineSpacing: 1.2, spaceAfter: 6
    };
    if (!ED || !ED.doc) return fallback;
    let a = captureAnchor();
    if ((!a || (!a.wholeDoc && a.startBid === a.endBid && a.startOff === a.endOff)) && ED._pendingBtnAnchor) {
      a = ED._pendingBtnAnchor;
    }
    if (!a) return ED.pendingStyle ? { ...fallback, ...ED.pendingStyle } : fallback;

    const isCollapsed = !a.wholeDoc && a.startBid === a.endBid && a.startOff === a.endOff;
    if (isCollapsed) {
      const loc = findBlockLocation(ED.doc.blocks, a.startBid);
      if (!loc) return fallback;
      const b = loc.block;
      const r = getRunAtOffset(b.runs, a.startOff);
      const base = {
        fontFamily: r.fontFamily || 'Arial',
        origFontName: r.origFontName || '',
        fontModified: !!r.fontModified,
        fontSize: r.fontSize || 11,
        color: r.color || '#000000',
        highlight: r.highlight || null,
        bold: !!r.bold,
        italic: !!r.italic,
        underline: !!r.underline,
        strikethrough: !!r.strikethrough,
        align: b.align || 'left',
        listType: b.list ? b.list.type : null,
        lineSpacing: b.lineSpacing || 1.2,
        spaceAfter: b.spaceAfter ?? 6
      };
      return ED.pendingStyle ? { ...base, ...ED.pendingStyle } : base;
    }

    const paras = a.wholeDoc
      ? findAllEditableParas(ED.doc.blocks)
      : orderedParagraphIdsBetween(a.startBid, a.endBid);

    if (!paras.length) return fallback;

    const runsCovered = [];
    for (let pi = 0; pi < paras.length; pi++) {
      const p = paras[pi];
      const len = runsText(p.runs).length;
      const s0 = p.id === a.startBid && !a.wholeDoc ? Math.min(a.startOff, a.endOff) : 0;
      const s1 = p.id === a.endBid && !a.wholeDoc ? Math.max(a.startOff, a.endOff) : len;
      const sliced = sliceRuns(p.runs, p.id === a.startBid && p.id === a.endBid && !a.wholeDoc ? Math.min(a.startOff, a.endOff) : (p.id === a.startBid && !a.wholeDoc ? a.startOff : 0), p.id === a.startBid && p.id === a.endBid && !a.wholeDoc ? Math.max(a.startOff, a.endOff) : (p.id === a.endBid && !a.wholeDoc ? a.endOff : len));
      if (sliced.length) runsCovered.push(...sliced);
      else if (p.runs.length) runsCovered.push(p.runs[0]);
    }
    if (!runsCovered.length) return fallback;

    const uniform = (arr, fn) => {
      const first = fn(arr[0]);
      return arr.every((x) => fn(x) === first) ? first : 'mixed';
    };

    return {
      fontFamily: uniform(runsCovered, (r) => r.fontFamily || 'Arial'),
      origFontName: uniform(runsCovered, (r) => r.origFontName || ''),
      fontModified: runsCovered.every((r) => !!r.fontModified),
      fontSize: uniform(runsCovered, (r) => +(r.fontSize || 11).toFixed(1)),
      color: uniform(runsCovered, (r) => (r.color || '#000000').toLowerCase()),
      highlight: uniform(runsCovered, (r) => r.highlight || null),
      bold: uniform(runsCovered, (r) => !!r.bold),
      italic: uniform(runsCovered, (r) => !!r.italic),
      underline: uniform(runsCovered, (r) => !!r.underline),
      strikethrough: uniform(runsCovered, (r) => !!r.strikethrough),
      align: uniform(paras, (p) => p.align || 'left'),
      listType: uniform(paras, (p) => (p.list ? p.list.type : null)),
      lineSpacing: uniform(paras, (p) => p.lineSpacing || 1.2),
      spaceAfter: uniform(paras, (p) => p.spaceAfter ?? 6)
    };
  }

  /**
   * Reads edited text & inline span formatting directly out of a DOM paragraph fragment.
   */
  function readRunsFromDomPara(pEl, fallbackRun) {
    const out = [];
    const base = defaultRun(fallbackRun);
    const guardIME = !!(ED && ED._activeInputRefRun);
    const baseIsDark = (() => {
      const hx = (base.color || '#000000').replace('#', '');
      if (hx.length < 6) return true;
      const r = parseInt(hx.slice(0, 2), 16) || 0, g = parseInt(hx.slice(2, 4), 16) || 0, b = parseInt(hx.slice(4, 6), 16) || 0;
      return (r * 0.299 + g * 0.587 + b * 0.114) < 200;
    })();
    const walk = (node, curStyle) => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 3) {
          const txt = ch.textContent.replace(/\u200b/g, '');
          if (txt) out.push({ ...curStyle, text: txt });
        } else if (ch.nodeType === 1) {
          if (ch.classList.contains('wp-marker')) continue;
          if (ch.tagName === 'BR') continue;
          const st = ch.style;
          const next = { ...curStyle };
          const isNativeRunSpan = ch.tagName === 'SPAN' && ch.dataset && ch.dataset.ri != null;
          if (st.fontFamily) {
            const matched = FAMILIES.find((f) => st.fontFamily.toLowerCase().includes(f.toLowerCase()) || (FONT_STACKS[f] && st.fontFamily.includes(FONT_STACKS[f].split(',')[0].replace(/'/g, ''))));
            if (matched) next.fontFamily = matched;
          }
          if (ch.tagName === 'FONT') {
            const fFace = ch.getAttribute('face');
            if (fFace) {
              const matched = FAMILIES.find((f) => fFace.toLowerCase().includes(f.toLowerCase()));
              if (matched) next.fontFamily = matched;
            }
            const fCol = ch.getAttribute('color');
            if (fCol) {
              const parsed = rgbCssToHex(fCol);
              if (parsed && !(guardIME && baseIsDark && (parsed === '#ffffff' || parsed === '#eef2ff' || parsed === '#f8fafc'))) {
                next.color = parsed;
              }
            }
          }
          if (st.fontSize && (isNativeRunSpan || !guardIME)) {
            next.fontSize = parseFloat(st.fontSize) || next.fontSize;
          }
          if (st.color && st.color !== 'transparent') {
            const parsedCol = rgbCssToHex(st.color);
            // Guard against Android WebView dark-theme / IME injecting white text over non-white original text
            const spuriousWhite = !isNativeRunSpan && guardIME && baseIsDark &&
              (parsedCol === '#ffffff' || parsedCol === '#eef2ff' || parsedCol === '#f1f5f9' || parsedCol === '#f8fafc');
            if (parsedCol && !spuriousWhite) next.color = parsedCol;
          }
          if (st.fontWeight) {
            const pw = parseInt(st.fontWeight, 10);
            if (st.fontWeight === 'bold') { next.fontWeight = Math.max(700, next.fontWeight || 700); next.bold = true; }
            else if (!isNaN(pw)) { next.fontWeight = pw; next.bold = pw >= 600; }
            else if (isNativeRunSpan) { next.bold = false; next.fontWeight = 400; }
          }
          if (st.fontStyle) next.italic = st.fontStyle === 'italic';
          if (st.textDecorationLine || st.textDecoration) {
            const td = (st.textDecorationLine || st.textDecoration || '').toLowerCase();
            if (td.includes('underline')) next.underline = true;
            if (td.includes('line-through')) next.strikethrough = true;
          }
          if (st.backgroundColor && st.backgroundColor !== 'transparent' && st.backgroundColor !== 'rgba(0, 0, 0, 0)') {
            next.highlight = rgbCssToHex(st.backgroundColor) || next.highlight;
          }
          if (st.opacity && parseFloat(st.opacity) < 0.99) {
            next.opacity = parseFloat(st.opacity);
          }
          if (ch.tagName === 'B' || ch.tagName === 'STRONG') next.bold = true;
          if (ch.tagName === 'I' || ch.tagName === 'EM') next.italic = true;
          if (ch.tagName === 'U') next.underline = true;
          if (ch.tagName === 'S' || ch.tagName === 'STRIKE' || ch.tagName === 'DEL') next.strikethrough = true;
          walk(ch, next);
        }
      }
    };
    walk(pEl, base);
    const merged = mergeRuns(out);
    return merged.length ? merged : [defaultRun(base)];
  }

  function rgbCssToHex(cssColor) {
    if (!cssColor) return null;
    if (/^#[0-9a-f]{6}$/i.test(cssColor)) return cssColor.toLowerCase();
    const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(cssColor);
    if (!m) return null;
    if (cssColor.startsWith('rgba') && /,\s*0(?:\.0+)?\s*\)$/.test(cssColor)) return null;
    return '#' + [m[1], m[2], m[3]].map((v) => Math.max(0, Math.min(255, Math.round(+v))).toString(16).padStart(2, '0')).join('');
  }

  const DRAFT_DB = 'pp_editor_draft';
  function openDraftDb() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(DRAFT_DB, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('drafts')) req.result.createObjectStore('drafts', { keyPath: 'key' }); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  function serializeBlocksForDraft(blocks) {
    const cleanJson = (obj) => JSON.parse(JSON.stringify(obj, (k, v) => {
      if (k.startsWith('_') || k === 'bgCanvas' || k === 'bgBitmap' || k === 'bitmap' || k === 'imageBytes' || k === 'bytes') return undefined;
      if (typeof v === 'function') return undefined;
      return v;
    }));
    return cleanJson(blocks || []);
  }
  async function saveEditorDraft() {
    if (!ED || !ED.doc || !ED._draftKey || !ED.dirty) return;
    try {
      const db = await openDraftDb();
      if (!db) return;
      const payload = {
        key: ED._draftKey,
        name: ED.doc.sourceName || 'document.pdf',
        ts: Date.now(),
        blocks: serializeBlocksForDraft(ED.doc.blocks),
        floatObjs: serializeBlocksForDraft(ED.doc.floatObjs || []),
        pageDrawings: ED.doc.pageDrawings || {},
        margins: { ...ED.doc.pageSetup.margins }
      };
      await new Promise((resolve) => {
        const tx = db.transaction('drafts', 'readwrite');
        tx.objectStore('drafts').put(payload);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch { }
  }
  async function loadEditorDraft(key) {
    try {
      const db = await openDraftDb();
      if (!db || !key) return null;
      return await new Promise((resolve) => {
        const tx = db.transaction('drafts', 'readonly');
        const q = tx.objectStore('drafts').get(key);
        q.onsuccess = () => {
          const r = q.result;
          resolve(r && Date.now() - r.ts < 7 * 86400 * 1000 ? r : null);
        };
        q.onerror = () => resolve(null);
      });
    } catch { return null; }
  }
  async function clearEditorDraft(key) {
    const k = key || (ED && ED._draftKey);
    if (!k) return;
    try {
      const db = await openDraftDb();
      if (!db) return;
      db.transaction('drafts', 'readwrite').objectStore('drafts').delete(k);
    } catch { }
  }
  let _draftTimer = 0;
  function scheduleDraftSave() {
    clearTimeout(_draftTimer);
    _draftTimer = setTimeout(() => { saveEditorDraft(); }, 600);
  }

  function computeDocSig(doc) {
    if (!doc) return '';
    try {
      const stripRuns = (runs) => (runs || []).map((r) => [
        r.text || '', r.fontFamily || '', +(r.fontSize || 11).toFixed(2),
        r.bold ? 1 : 0, r.italic ? 1 : 0, r.underline ? 1 : 0, r.strikethrough ? 1 : 0,
        r.color || '', r.highlight || ''
      ]);
      const blks = (doc.blocks || []).map((b) => {
        if (!b) return null;
        if (b.kind === 'preserved-page') {
          return ['pp', b.sourcePage, (b.overlays || []).map((o) => [o.id, stripRuns(o.runs), o.align || '', o.indentLeft || 0, o.lineSpacing || 0]), (b.images || []).map((i) => [i.id, i.x, i.y, i.top, i.width, i.height, i.angle || 0, i.borderColor || '', i.borderWidth || 0, i.locked ? 1 : 0, i.zIndex || 0, i.deleted ? 1 : 0])];
        }
        if (b.kind === 'table') {
          return ['tbl', b.id, (b.rows || []).map((r) => (r.cells || []).map((c) => (c.paragraphs || []).map((p) => [p.id, stripRuns(p.runs), p.align || ''])))];
        }
        if (b.kind === 'columns') {
          return ['cols', b.id, (b.columns || []).map((col) => (col || []).map((cb) => [cb.kind, cb.id, stripRuns(cb.runs)]))];
        }
        return [b.kind, b.id, stripRuns(b.runs), b.align || '', b.indentLeft || 0, b.spaceAfter ?? '', b.lineSpacing || 0, b.list ? `${b.list.type}:${b.list.marker}` : ''];
      });
      return JSON.stringify({
        blks,
        floats: (doc.floatObjs || []).map((o) => [o.id, o.kind, o.pageIndex, o.x, o.top, o.width, o.height, o.angle || 0, o.zIndex || 0, o.borderColor || '', o.borderWidth || 0, o.locked ? 1 : 0, o.flipH ? 1 : 0, o.flipV ? 1 : 0, o.opacity ?? 1, o.text || '', o.color || '', o.bold ? 1 : 0, o.italic ? 1 : 0]),
        draws: doc.pageDrawings || {},
        margins: doc.pageSetup ? doc.pageSetup.margins : null
      });
    } catch { return ''; }
  }

  function syncWordDirty() {
    if (!ED || !ED._cleanSig) return;
    let targetSig = ED._cleanSig;
    if (ED._cleanBaseDoc && !ED._savedSinceOpen) {
      targetSig = computeDocSig({
        ...ED.doc,
        blocks: upgradeBlocksFromResolved(ED._cleanBaseDoc.blocks),
        floatObjs: ED._cleanBaseDoc.floatObjs,
        pageDrawings: ED._cleanBaseDoc.pageDrawings,
        pageSetup: { ...ED.doc.pageSetup, margins: ED._cleanBaseDoc.margins }
      });
    }
    ED.dirty = computeDocSig(ED.doc) !== targetSig;
    if (typeof window.TB_SYNC_DIRTY === 'function') window.TB_SYNC_DIRTY();
    if (!ED.dirty) clearEditorDraft();
  }

  function pushUndo(coalesceKey) {
    if (!ED) return;
    if (ED.undo.length === 0 && !ED.bgDone && !ED._savedSinceOpen && !ED._cleanBaseDoc) {
      ED._cleanBaseDoc = {
        blocks: cloneDocBlocks(ED.doc.blocks),
        floatObjs: cloneFloatObjs(ED.doc.floatObjs),
        pageDrawings: clonePageDrawings(ED.doc.pageDrawings),
        margins: { ...ED.doc.pageSetup.margins }
      };
    }
    const now = Date.now();
    if (coalesceKey && ED.lastUndoKey === coalesceKey && now - ED.lastUndoTs < 650 && ED.undo.length) {
      ED.lastUndoTs = now;
      queueMicrotask(syncWordDirty);
      scheduleDraftSave();
      return;
    }
    ED.undo.push({
      blocks: cloneDocBlocks(ED.doc.blocks),
      floatObjs: cloneFloatObjs(ED.doc.floatObjs),
      pageDrawings: clonePageDrawings(ED.doc.pageDrawings),
      margins: { ...ED.doc.pageSetup.margins },
      anchor: captureAnchor()
    });
    if (ED.undo.length > 80) ED.undo.shift();
    ED.redo = [];
    ED.dirty = true;
    queueMicrotask(syncWordDirty);
    if (typeof window.TB_SYNC_DIRTY === 'function') window.TB_SYNC_DIRTY();
    ED.lastUndoKey = coalesceKey || null;
    ED.lastUndoTs = now;
    scheduleDraftSave();
  }

  function upgradeBlocksFromResolved(blocks) {
    if (!ED || !ED._resolvedPages || !ED._resolvedPages.size || !Array.isArray(blocks)) return blocks;
    const out = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if ((b.kind === 'pending-page' || b.kind === 'scanned-pending' || b.isPlaceholder) && ED._resolvedPages.has(b.sourcePage)) {
        out.push(...cloneDocBlocks(ED._resolvedPages.get(b.sourcePage)));
      } else {
        out.push(b);
      }
    }
    return out;
  }

  function undo() {
    if (!ED || !ED.undo.length) return typeof toast === 'function' && toast('Nothing to undo');
    closeImageContextMenu();
    const prev = ED.undo.pop();
    ED.redo.push({
      blocks: cloneDocBlocks(ED.doc.blocks),
      floatObjs: cloneFloatObjs(ED.doc.floatObjs),
      pageDrawings: clonePageDrawings(ED.doc.pageDrawings),
      margins: { ...ED.doc.pageSetup.margins },
      anchor: captureAnchor()
    });
    ED.doc.blocks = upgradeBlocksFromResolved(prev.blocks);
    ED.doc.floatObjs = cloneFloatObjs(prev.floatObjs);
    ED.doc.pageDrawings = clonePageDrawings(prev.pageDrawings);
    ED.doc.pageSetup.margins = prev.margins;
    ED.pendingStyle = null;
    ED.wholeDocSelected = false;
    if (ED.selectedObjectId && !findSelectableObject(ED.selectedObjectId)) {
      ED.selectedObjectId = null;
      ED.selectedImageId = null;
    }
    ED.renderEpoch = (ED.renderEpoch || 1) + 1;
    repaginateAndRender(prev.anchor, false);
    syncWordDirty();
    syncModeHeader();
    syncObjBar();
  }

  function redo() {
    if (!ED || !ED.redo.length) return typeof toast === 'function' && toast('Nothing to redo');
    closeImageContextMenu();
    const nxt = ED.redo.pop();
    ED.undo.push({
      blocks: cloneDocBlocks(ED.doc.blocks),
      floatObjs: cloneFloatObjs(ED.doc.floatObjs),
      pageDrawings: clonePageDrawings(ED.doc.pageDrawings),
      margins: { ...ED.doc.pageSetup.margins },
      anchor: captureAnchor()
    });
    ED.doc.blocks = upgradeBlocksFromResolved(nxt.blocks);
    ED.doc.floatObjs = cloneFloatObjs(nxt.floatObjs);
    ED.doc.pageDrawings = clonePageDrawings(nxt.pageDrawings);
    ED.doc.pageSetup.margins = nxt.margins;
    ED.pendingStyle = null;
    ED.wholeDocSelected = false;
    if (ED.selectedObjectId && !findSelectableObject(ED.selectedObjectId)) {
      ED.selectedObjectId = null;
      ED.selectedImageId = null;
    }
    ED.renderEpoch = (ED.renderEpoch || 1) + 1;
    repaginateAndRender(nxt.anchor, false);
    syncWordDirty();
    syncModeHeader();
    syncObjBar();
  }

  function computeFitScale() {
    const vp = $('#wp-vp');
    const vw = vp ? Math.max(260, vp.clientWidth - 20) : Math.min(innerWidth - 32, 520);
    const maxPageW = (ED && ED.pages && ED.pages.length)
      ? Math.max(...ED.pages.map((p) => p.pageWidth || ED.doc.pageSetup.width))
      : ED.doc.pageSetup.width;
    return Math.min(1.3, Math.max(0.22, +(vw / maxPageW).toFixed(3)));
  }

  function renderSlotPreviewCanvas(cv, sourcePage, isGraphicsOnly, altBytes) {
    if (!ED || !cv) return;
    if (!sourcePage || sourcePage < 1) {
      const w = parseInt(cv.style.width, 10) || 595;
      const h = parseInt(cv.style.height, 10) || 842;
      cv.width = Math.max(10, Math.round(w));
      cv.height = Math.max(10, Math.round(h));
      const x = cv.getContext('2d');
      if (x) { x.fillStyle = '#ffffff'; x.fillRect(0, 0, cv.width, cv.height); }
      if (cv.parentElement && cv.parentElement.classList.contains('wp-pres-wrap')) {
        cv.parentElement.classList.add('bg-ready');
      }
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetScale = Math.min(3.2, Math.max(0.55, +(ED.scale * dpr).toFixed(2)));
    const prevScale = +(cv.dataset.rscale || 0);
    const wantGfx = altBytes ? 'alt' : (isGraphicsOnly ? '1' : '0');
    if (prevScale > 0 && Math.abs(targetScale - prevScale) / prevScale < 0.14 && cv.dataset.renderedGfx === wantGfx) {
      if (cv.parentElement && cv.parentElement.classList.contains('wp-pres-wrap')) {
        cv.parentElement.classList.add('bg-ready');
      }
      return;
    }
    cv.dataset.rscale = String(targetScale);
    cv.dataset.renderedGfx = wantGfx;
    if (altBytes && window.pdfjsLib) {
      if (!ED._altPdfDocs) ED._altPdfDocs = new Map();
      let docP = ED._altPdfDocs.get(altBytes);
      if (!docP) {
        docP = pdfjsLib.getDocument({ data: altBytes.slice() }).promise;
        ED._altPdfDocs.set(altBytes, docP);
      }
      docP.then(async (doc) => {
        if (!cv.isConnected || sourcePage > doc.numPages) return;
        const pg = await doc.getPage(sourcePage);
        const vp = pg.getViewport({ scale: targetScale });
        cv.width = vp.width;
        cv.height = vp.height;
        const cx = cv.getContext('2d');
        cx.fillStyle = '#ffffff';
        cx.fillRect(0, 0, cv.width, cv.height);
        await pg.render({ canvasContext: cx, viewport: vp }).promise;
        if (cv.parentElement && cv.parentElement.classList.contains('wp-pres-wrap')) {
          cv.parentElement._cleanBgCanvas = cv;
          cv.parentElement.classList.add('bg-ready');
        }
      }).catch(() => { });
      return;
    }
    if (!ED.pdfCtrl) return;
    const p = (isGraphicsOnly && ED.pdfCtrl.renderGraphicsPageCanvas)
      ? ED.pdfCtrl.renderGraphicsPageCanvas(sourcePage, cv, targetScale)
      : ED.pdfCtrl.renderPageCanvas(sourcePage, cv, targetScale);
    if (p && typeof p.then === 'function') {
      p.then((ok) => {
        if (ok && cv.parentElement && cv.parentElement.classList.contains('wp-pres-wrap')) {
          cv.parentElement._cleanBgCanvas = cv;
          cv.parentElement.classList.add('bg-ready');
        }
      }).catch(() => { });
    }
  }

  function computePageStructSig(pLayout, totalPages, pi) {
    const ps = ED.doc.pageSetup;
    let s = `${ED.renderEpoch || 1}|${pi}/${totalPages}|${ED.wholeDocSelected ? 1 : 0}|${ED.selectedImageId || ''}|${ED.doc.headerText || ''}|${ED.doc.footerText || ''}|${ps.margins.left},${ps.margins.top}`;
    const frags = pLayout.fragments;
    for (let i = 0; i < frags.length; i++) {
      const f = frags[i];
      const b = f.block;
      s += `|${f.kind}:${b.id}@${f.c0 || 0}:${f.c1 || 0}:${f.rowStart || 0}-${f.rowEnd || 0}:${f.marker || ''}`;
    }
    return s;
  }

  function computePageFragSig(pLayout, totalPages, pi) {
    const ps = ED.doc.pageSetup;
    let s = `${ED.renderEpoch || 1}|${pi}/${totalPages}|${ED.wholeDocSelected ? 1 : 0}|${ED.selectedImageId || ''}|${ED.selectedObjectId || ''}|${ED.doc.headerText || ''}|${ED.doc.footerText || ''}|${ps.margins.left},${ps.margins.top}`;
    const frags = pLayout.fragments;
    for (let i = 0; i < frags.length; i++) {
      const f = frags[i];
      const b = f.block;
      s += `|${f.kind}:${b.id}@${f.c0 || 0}:${f.c1 || 0}:${f.rowStart || 0}-${f.rowEnd || 0}#${b._ver || 0}:${f.marker || ''}`;
      if (b.kind === 'paragraph') s += ':' + runsText(b.runs).length;
      else if (b.kind === 'image') s += ':' + b.width + 'x' + b.height + ':' + b.align + ':' + (b.angle || 0);
    }
    return s;
  }

  function buildTransformedImageInner(imObj) {
    const EO = window.EDITOR_OBJECTS;
    const im = document.createElement('img');
    im.decoding = 'async';
    im.draggable = false;
    im.src = resolveImageSrc(imObj);
    const tStr = EO ? EO.objectCssTransform({ ...imObj, angle: 0 }) : '';
    const op = imObj.opacity != null ? imObj.opacity : 1;
    if (imObj.crop) {
      const clip = document.createElement('div');
      clip.style.cssText = `width:100%;height:100%;overflow:hidden;position:relative;opacity:${op};${tStr ? 'transform:' + tStr + ';' : ''}`;
      const c = imObj.crop;
      im.style.cssText = `position:absolute;max-width:none;width:${(100 / Math.max(0.05, c.w)).toFixed(2)}%;height:${(100 / Math.max(0.05, c.h)).toFixed(2)}%;left:${-(c.x / Math.max(0.05, c.w) * 100).toFixed(2)}%;top:${-(c.y / Math.max(0.05, c.h) * 100).toFixed(2)}%;pointer-events:none;`;
      clip.appendChild(im);
      return clip;
    }
    im.style.cssText = `width:100%;height:100%;display:block;opacity:${op};${tStr ? 'transform:' + tStr + ';' : ''}pointer-events:none;`;
    return im;
  }

  function reflowPreservedWrap(presWrap, block) {
    if (!presWrap || !block || !block.overlays) return;
    const byId = new Map(block.overlays.map((o) => [o.id, o]));
    const horiz = [];
    for (const box of presWrap.querySelectorAll('.wp-ov-wrap')) {
      const ov = byId.get(box.dataset.ovId);
      if (!ov || Math.abs(ov.angle || 0) > 0.5) continue;
      const boxH = box.offsetHeight || ov.origH || 12;
      const boxW = Math.max(ov.boxWidth || 36, box.offsetWidth || 36);
      if (!ov._initDomH && !ov._dirty) ov._initDomH = boxH;
      const baseH = Math.max(ov.origH || 0, ov._initDomH || boxH);
      const baseTop = ov._baseTop != null ? ov._baseTop : parseFloat(box.style.top || '0');
      horiz.push({ ov, box, boxH, baseH, baseTop, left: ov.x || 0, right: (ov.x || 0) + boxW });
    }
    horiz.sort((a, b) => a.baseTop - b.baseTop);
    const placed = [];
    for (const cur of horiz) {
      let dy = 0;
      for (const prev of placed) {
        if (prev.baseTop >= cur.baseTop - 2) continue;
        const overlapX = Math.min(prev.right, cur.right) - Math.max(prev.left, cur.left);
        if (overlapX <= 4) continue;
        if (prev.grew || prev._dy > 0.5) {
          if (prev.effBottom + 2 > cur.baseTop + dy) {
            dy = Math.max(dy, prev.effBottom + 2 - cur.baseTop);
          }
        }
      }
      cur.ov._dy = +dy.toFixed(2);
      cur.box.style.top = (cur.baseTop + cur.ov._dy).toFixed(2) + 'px';
      const grew = !!(cur.ov._dirty || cur.boxH > cur.baseH + 1.5);
      placed.push({
        left: cur.left,
        right: cur.right,
        baseTop: cur.baseTop,
        effBottom: cur.baseTop + cur.ov._dy + cur.boxH,
        _dy: cur.ov._dy,
        grew
      });
    }
  }

  function buildFragNodesForPage(pLayout, pi, totalPages, usableW, usableH, reuseBgCanvas) {
    const ps = ED.doc.pageSetup;
    const pgW = pLayout.pageWidth || ps.width;
    const pgH = pLayout.pageHeight || ps.height;
    const EO = window.EDITOR_OBJECTS;
    const fragNodes = [];
    for (const frag of pLayout.fragments) {
      if (frag.kind === 'preserved-page') {
        const b = frag.block;
        const srcPage = b.sourcePage || (pi + 1);
        const presWrap = document.createElement('div');
        presWrap.className = 'wp-pres-wrap';
        presWrap.dataset.bid = b.id;
        presWrap.dataset.page = String(srcPage);
        presWrap.dataset.ocrPreserved = b.isOcrPreserved ? '1' : '0';
        presWrap.contentEditable = 'false';

        let cv = null;
        const wantGfx = b.isOcrPreserved ? '0' : '1';
        if (reuseBgCanvas && reuseBgCanvas.dataset.sourcePage === String(srcPage) && +(reuseBgCanvas.dataset.rscale || 0) > 0 && reuseBgCanvas.dataset.renderedGfx === wantGfx) {
          cv = reuseBgCanvas;
          presWrap.classList.add('bg-ready');
        } else {
          cv = document.createElement('canvas');
          cv.className = 'wp-preview-cv wp-bg-cv';
          cv.dataset.sourcePage = String(srcPage);
          cv.dataset.gfx = wantGfx;
        }
        presWrap.appendChild(cv);

        const presImgs = (b.images || []).slice().sort((x, y) => (x.zIndex || 0) - (y.zIndex || 0));
        for (const pim of presImgs) {
          if (pim.dirty || pim.deleted) {
            const cov = document.createElement('div');
            cov.className = 'wp-pres-img-cover';
            cov.style.cssText = `left:${pim.origX}px;top:${pim.origTop}px;width:${pim.origW}px;height:${pim.origH}px;`;
            presWrap.appendChild(cov);
          }
          if (pim.deleted) continue;
          const pBox = document.createElement('div');
          const isSel = ED.selectedObjectId === pim.id;
          pBox.className = 'wp-pres-img' + (isSel ? ' sel' : '');
          pBox.dataset.oid = pim.id;
          pBox.style.cssText = `left:${pim.x}px;top:${pim.top}px;width:${pim.width}px;height:${pim.height}px;z-index:${isSel ? 45 : Math.min(18, 2 + (pim.zIndex || 0))};box-sizing:border-box;${pim.borderColor && pim.borderColor !== 'transparent' && (pim.borderWidth || 0) > 0 ? `border:${pim.borderWidth}px solid ${pim.borderColor};` : ''}${pim.angle ? 'transform:rotate(' + pim.angle + 'deg);' : ''}`;
          if (pim.dirty) pBox.appendChild(buildTransformedImageInner(pim));
          if (EO) {
            let dragPushed = false;
            const livePresUpd = () => {
              pim.dirty = true;
              pBox.style.left = pim.x + 'px';
              pBox.style.top = pim.top + 'px';
              pBox.style.width = pim.width + 'px';
              pBox.style.height = pim.height + 'px';
              pBox.style.border = (pim.borderColor && pim.borderColor !== 'transparent' && (pim.borderWidth || 0) > 0) ? `${pim.borderWidth}px solid ${pim.borderColor}` : 'none';
              pBox.style.transform = pim.angle ? `rotate(${pim.angle}deg)` : '';
              if (!pBox.querySelector('img')) pBox.prepend(buildTransformedImageInner(pim));
              syncObjBarNums(pim);
            };
            const commitPresUpd = () => {
              bumpBlockVer(b);
              ED.dirty = true;
              if (!presWrap.querySelector(`.wp-pres-img-cover[data-for="${CSS.escape(pim.id)}"]`)) {
                const cov = document.createElement('div');
                cov.className = 'wp-pres-img-cover';
                cov.dataset.for = pim.id;
                cov.style.cssText = `left:${pim.origX}px;top:${pim.origTop}px;width:${pim.origW}px;height:${pim.origH}px;`;
                presWrap.insertBefore(cov, presWrap.querySelector('.wp-pres-img'));
              }
              syncObjBar();
            };
            pBox._hdlOpts = {
              getScale: () => ED ? ED.scale : 1,
              getBounds: () => ({ pgW, pgH }),
              onStartDrag: () => { if (!dragPushed) { pushUndo('obj'); dragPushed = true; } },
              onLiveUpdate: livePresUpd,
              onCommit: commitPresUpd
            };
            EO.wireObjectMoveGesture(pBox, pim, {
              canMove: () => !pim.locked,
              getScale: () => ED ? ED.scale : 1,
              getBounds: () => ({ pgW, pgH }),
              shouldDeferToText: (ev) => {
                if (ED && ED.selectedObjectId === pim.id) return false;
                const hitPad = Math.max(8, Math.min(26, 12 * Math.max(0.5, ED ? ED.scale : 1)));
                for (const p of presWrap.querySelectorAll('.wp-ov-wrap .wp-p')) {
                  const rc = p.getBoundingClientRect();
                  if (ev.clientX >= rc.left - hitPad && ev.clientX <= rc.right + hitPad && ev.clientY >= rc.top - hitPad && ev.clientY <= rc.bottom + hitPad) return true;
                }
                return false;
              },
              onSelect: () => selectEditorObject(pim.id),
              onLongPress: (obj, el, cx, cy) => openImageContextMenu(obj, el, cx, cy),
              onLockedAttempt: () => toast('Image is locked — long-press to unlock'),
              onStartDrag: () => { if (!dragPushed) { pushUndo('obj'); dragPushed = true; } },
              onLiveUpdate: livePresUpd,
              onCommit: commitPresUpd
            });
            if (isSel) EO.appendTransformHandles(pBox, pim, pBox._hdlOpts);
          }
          presWrap.appendChild(pBox);
        }

        for (const ov of (b.overlays || [])) {
          const r0 = (ov.runs && ov.runs[0]) || defaultRun();
          const sz = r0.fontSize || 11;
          const lineH = ov.lineSpacing || 1.15;
          const halfLead = Math.max(0, (lineH - 1) * sz * 0.5);
          const asc = ov.ascent || 0.88;
          const baseOff = +(sz * asc + halfLead).toFixed(2);
          const isRot = Math.abs(ov.angle || 0) > 0.5;
          const topPx = (ov.baselineY != null)
            ? +(pgH - ov.baselineY - baseOff).toFixed(2)
            : +((ov.yTop || 0) - halfLead).toFixed(2);
          ov._baseTop = topPx;
          if (ov._origBaseTop == null) ov._origBaseTop = topPx;
          if (ov.origX == null) ov.origX = ov.x || 0;
          if (ov.origBoxWidth == null) ov.origBoxWidth = ov.boxWidth || 40;
          const maxW = isRot
            ? Math.max((ov.origBoxWidth || ov.boxWidth || 80) + 40, pgH * 0.85)
            : (ov.maxColW ? Math.max(ov.origBoxWidth || ov.boxWidth || 24, ov.maxColW) : Math.max((ov.boxWidth || 40) + 24, pgW - (ov.x || 0) - 8));

          if ((b.isOcrPreserved || ov.isOcr) && ov._dirty && ov._patchDataUrl) {
            const pBg = document.createElement('div');
            pBg.className = 'wp-ov-bg-patch';
            pBg.dataset.ovBg = ov.id;
            const pw = Math.max(8, (ov.origBoxWidth || ov.boxWidth || 40) + 4);
            const ph2 = Math.max(8, (ov.origH || sz * 1.15) + 2);
            pBg.style.cssText = `left:${Math.max(0, (ov.origX || 0) - 2)}px;top:${Math.max(0, (ov._origBaseTop || 0) - 1)}px;width:${pw}px;height:${ph2}px;background-image:url(${ov._patchDataUrl});`;
            presWrap.appendChild(pBg);
          }

          const ovBox = document.createElement('div');
          ovBox.className = 'wp-ov-wrap' + ((b.isOcrPreserved || ov.isOcr) && !ov._dirty ? ' ocr-idle' : '');
          ovBox.dataset.ovId = ov.id;
          const useFullW = (ov.align === 'center' || ov.align === 'right' || ov.align === 'justify');
          let css = `left:${ov.x || 0}px;top:${(topPx + (ov._dy || 0)).toFixed(2)}px;width:${useFullW ? Math.round(maxW) + 'px' : 'max-content'};min-width:${Math.max(12, Math.min(ov.origBoxWidth || ov.boxWidth || 16, maxW))}px;max-width:${Math.round(maxW)}px;`;
          if (isRot) {
            css += `transform-origin:0 ${baseOff}px;transform:rotate(${ov.angle}deg);`;
          }
          ovBox.style.cssText = css;

          const pEl = buildParagraphElement(ov, ov.runs, {
            c0: 0,
            c1: runsText(ov.runs).length,
            marker: '',
            isFirstFrag: true,
            isLastFrag: true,
            width: maxW
          });
          if (ov._dirty) pEl.classList.add('ov-dirty');
          pEl.contentEditable = 'true';
          pEl.spellcheck = false;
          if (ED.wholeDocSelected) pEl.classList.add('sel-all-p');
          ovBox.appendChild(pEl);
          presWrap.appendChild(ovBox);
        }
        fragNodes.push(presWrap);
        renderSlotPreviewCanvas(cv, srcPage, !b.isOcrPreserved, b._altSourceBytes);
      } else if (frag.kind === 'pending-page' || frag.kind === 'scanned-pending') {
        const b = frag.block;
        const wrap = document.createElement('div');
        wrap.className = 'wp-scan-pend';
        wrap.dataset.bid = b.id;
        wrap.dataset.page = String(b.sourcePage || (pi + 1));
        wrap.contentEditable = 'false';
        wrap.style.cssText = `width:${pgW}px;height:${pgH}px;margin:-${ps.margins.top + (ps.headerHeight || 0)}px 0 0 -${ps.margins.left}px;`;
        const cv = document.createElement('canvas');
        cv.className = 'wp-preview-cv';
        cv.dataset.sourcePage = String(b.sourcePage || (pi + 1));
        const chip = document.createElement('div');
        chip.className = 'wp-scan-chip';
        chip.textContent = 'Preparing page…';
        wrap.appendChild(cv);
        wrap.appendChild(chip);
        fragNodes.push(wrap);
        renderSlotPreviewCanvas(cv, b.sourcePage || (pi + 1), false);
      } else if (frag.kind === 'paragraph') {
        const b = frag.block;
        const fullLen = runsText(b.runs).length;
        const subRuns = frag.c0 === 0 && frag.c1 === fullLen ? b.runs : sliceRuns(b.runs, frag.c0, frag.c1);
        const pEl = buildParagraphElement(b, subRuns, {
          c0: frag.c0,
          c1: frag.c1,
          marker: frag.marker,
          isFirstFrag: frag.isFirst,
          isLastFrag: frag.isLast,
          width: frag.width
        });
        if (ED.wholeDocSelected) pEl.classList.add('sel-all-p');
        fragNodes.push(pEl);
      } else if (frag.kind === 'rule') {
        const hr = document.createElement('hr');
        hr.className = 'wp-rule';
        hr.dataset.bid = frag.block.id;
        hr.contentEditable = 'false';
        hr.style.cssText = `margin:${frag.block.spaceBefore || 0}px 0 ${frag.block.spaceAfter || 0}px;border-top:${frag.block.thickness || 1}px solid ${frag.block.color || '#333'};width:${frag.block.widthPct || 100}%;`;
        fragNodes.push(hr);
      } else if (frag.kind === 'image') {
        const b = frag.block;
        const isSel = ED.selectedObjectId === b.id || ED.selectedImageId === b.id;
        const w = document.createElement('div');
        w.className = 'wp-img-wrap' + (isSel ? ' sel' : '');
        w.dataset.bid = b.id;
        w.dataset.oid = b.id;
        w.contentEditable = 'false';
        const jc = b.align === 'center' ? 'center' : (b.align === 'right' ? 'flex-end' : 'flex-start');
        w.style.cssText = `margin:${b.spaceBefore || 0}px 0 ${b.spaceAfter || 0}px;justify-content:${jc};`;
        const frame = document.createElement('div');
        frame.className = 'wp-img-frame';
        const rw = frag.renderWidth || b.width;
        const rh = frag.renderHeight || b.height;
        frame.style.cssText = `width:${rw}px;height:${rh}px;transform:translate(${b.offsetX || 0}px,${-(b.offsetY || 0)}px)${b.angle ? ' rotate(' + b.angle + 'deg)' : ''};`;
        frame.appendChild(buildTransformedImageInner(b));
        if (EO) {
          let dragPushed = false;
          const liveFlowUpd = () => {
            frame.style.width = b.width + 'px';
            frame.style.height = b.height + 'px';
            frame.style.transform = `translate(${b.offsetX || 0}px,${-(b.offsetY || 0)}px)${b.angle ? ' rotate(' + b.angle + 'deg)' : ''}`;
            syncObjBarNums(b);
          };
          const commitFlowUpd = () => { bumpBlockVer(b); ED.dirty = true; syncObjBar(); };
          frame._hdlOpts = {
            getScale: () => ED ? ED.scale : 1,
            onStartDrag: () => { if (!dragPushed) { pushUndo('obj'); dragPushed = true; } },
            onLiveUpdate: liveFlowUpd,
            onCommit: commitFlowUpd
          };
          EO.wireObjectMoveGesture(frame, b, {
            canMove: true,
            getScale: () => ED ? ED.scale : 1,
            onSelect: () => selectEditorObject(b.id),
            onStartDrag: () => { if (!dragPushed) { pushUndo('obj'); dragPushed = true; } },
            onLiveUpdate: liveFlowUpd,
            onCommit: commitFlowUpd
          });
          if (isSel) EO.appendTransformHandles(frame, b, frame._hdlOpts);
        }
        w.appendChild(frame);
        fragNodes.push(w);
      } else if (frag.kind === 'table') {
        const tbl = frag.block;
        const tEl = document.createElement('table');
        tEl.className = 'wp-tbl';
        tEl.dataset.bid = tbl.id;
        tEl.style.cssText = `margin:${frag.rowStart === 0 ? (tbl.spaceBefore || 0) : 0}px 0 ${frag.rowEnd === tbl.rows.length ? (tbl.spaceAfter || 0) : 0}px;width:${Math.min(usableW, tbl.colWidths.reduce((a, c) => a + c, 0) || usableW)}px;`;
        const totalColW = tbl.colWidths.reduce((a, c) => a + c, 0) || usableW;
        const scaleW = totalColW > usableW ? usableW / totalColW : 1;
        for (let ri = frag.rowStart; ri < frag.rowEnd; ri++) {
          const row = tbl.rows[ri];
          const tr = document.createElement('tr');
          for (let ci = 0; ci < row.cells.length; ci++) {
            const cell = row.cells[ci];
            const td = document.createElement('td');
            const cw = (tbl.colWidths[ci] || (usableW / row.cells.length)) * scaleW;
            const pad = cell.padding || { top: 3, right: 5, bottom: 3, left: 5 };
            const borderCss = !tbl.borderless && (tbl.borderWidth || 0.75) > 0
              ? `border:${tbl.borderWidth || 0.75}px solid ${tbl.borderColor || '#888'};`
              : 'border:0;';
            const bgCss = cell.bgColor ? `background-color:${cell.bgColor};` : '';
            td.style.cssText = `width:${cw}px;padding:${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px;${borderCss}${bgCss}`;
            for (const cp of cell.paragraphs) {
              const cpEl = buildParagraphElement(cp, cp.runs, {
                c0: 0,
                c1: runsText(cp.runs).length,
                marker: cp.list ? (cp.list.marker || '•') : '',
                isFirstFrag: true,
                isLastFrag: true,
                width: Math.max(16, cw - pad.left - pad.right),
                tblId: tbl.id,
                rowIdx: ri,
                colIdx: ci
              });
              td.appendChild(cpEl);
            }
            tr.appendChild(td);
          }
          tEl.appendChild(tr);
        }
        fragNodes.push(tEl);
      } else if (frag.kind === 'columns') {
        const b = frag.block;
        const colsEl = document.createElement('div');
        colsEl.className = 'wp-cols';
        colsEl.dataset.bid = b.id;
        colsEl.style.gap = (b.gap || 16) + 'px';
        for (const colItem of frag.colItems) {
          const colDiv = document.createElement('div');
          colDiv.className = 'wp-col';
          colDiv.style.width = colItem.width + 'px';
          for (const sub of colItem.fragments) {
            if (sub.kind === 'paragraph') {
              colDiv.appendChild(buildParagraphElement(sub.block, sub.block.runs, {
                c0: 0, c1: runsText(sub.block.runs).length,
                marker: sub.marker, isFirstFrag: true, isLastFrag: true, width: colItem.width
              }));
            } else if (sub.kind === 'rule') {
              const hr = document.createElement('hr');
              hr.className = 'wp-rule';
              hr.contentEditable = 'false';
              hr.style.cssText = `margin:${sub.block.spaceBefore || 0}px 0 ${sub.block.spaceAfter || 0}px;border-top:${sub.block.thickness || 1}px solid ${sub.block.color || '#333'};`;
              colDiv.appendChild(hr);
            }
          }
          colsEl.appendChild(colDiv);
        }
        fragNodes.push(colsEl);
      } else if (frag.kind === 'page-break') {
        const pb = document.createElement('div');
        pb.className = 'wp-pb';
        pb.dataset.bid = frag.block.id;
        pb.contentEditable = 'false';
        fragNodes.push(pb);
      }
    }

    if (!fragNodes.length && pi === totalPages - 1) {
      const lastPara = findAllEditableParas(ED.doc.blocks).slice(-1)[0];
      if (lastPara) {
        fragNodes.push(buildParagraphElement(lastPara, lastPara.runs, { width: usableW }));
      }
    }
    return fragNodes;
  }

  function hydrateSinglePageSlot(pi, slot) {
    if (!ED || !slot || pi < 0 || pi >= ED.pages.length) return;
    const pLayout = ED.pages[pi];
    const totalPages = ED.pages.length;
    const ps = ED.doc.pageSetup;
    const pgW = pLayout.pageWidth || ps.width;
    const pgH = pLayout.pageHeight || ps.height;
    const isPreserved = pLayout.fragments.length === 1 && pLayout.fragments[0].kind === 'preserved-page';
    const usableW = Math.max(120, ps.width - ps.margins.left - ps.margins.right);
    const usableH = Math.max(120, ps.height - ps.margins.top - ps.margins.bottom - (ps.headerHeight || 0) - (ps.footerHeight || 0));

    const hdrEl = slot.firstElementChild.children[0];
    const body = slot.firstElementChild.children[1];
    const ftrEl = slot.firstElementChild.children[2];

    hdrEl.style.display = isPreserved ? 'none' : '';
    ftrEl.style.display = isPreserved ? 'none' : '';
    const wantCe = isPreserved ? 'false' : 'true';
    if (body.contentEditable !== wantCe) body.contentEditable = wantCe;

    if (!isPreserved) {
      const wantHdr = ED.doc.headerText
        ? ED.doc.headerText.replace(/\{page\}/g, String(pi + 1)).replace(/\{total\}/g, String(totalPages))
        : '';
      if (hdrEl.textContent !== wantHdr) {
        hdrEl.style.top = Math.max(8, ps.margins.top * 0.35) + 'px';
        hdrEl.style.left = ps.margins.left + 'px';
        hdrEl.style.right = ps.margins.right + 'px';
        hdrEl.textContent = wantHdr;
      }

      const wantFtr = ED.doc.footerText
        ? ED.doc.footerText.replace(/\{page\}/g, String(pi + 1)).replace(/\{total\}/g, String(totalPages))
        : (totalPages > 1 ? `${pi + 1} / ${totalPages}` : '');
      if (ftrEl.textContent !== wantFtr) {
        ftrEl.style.bottom = Math.max(8, ps.margins.bottom * 0.35) + 'px';
        ftrEl.style.left = ps.margins.left + 'px';
        ftrEl.style.right = ps.margins.right + 'px';
        ftrEl.textContent = wantFtr;
      }
    }

    body.dataset.page = String(pi);
    body.classList.toggle('sel-all', !!ED.wholeDocSelected);

    const fragSig = computePageFragSig(pLayout, totalPages, pi);
    const structSig = computePageStructSig(pLayout, totalPages, pi);
    const pageEl = slot.firstElementChild;
    if (body.dataset.hydrated === '1' && body.dataset.fragSig === fragSig) {
      // Even when structure is unchanged, upgrade visible canvas sharpness if zoom changed!
      const cvs = body.querySelectorAll('.wp-preview-cv');
      for (const cv of cvs) renderSlotPreviewCanvas(cv, +cv.dataset.sourcePage, cv.dataset.gfx === '1');
      renderSlotOverlayLayers(pageEl, pi, pgW, pgH);
      return;
    }

    if (body.dataset.hydrated === '1' && body.dataset.structSig === structSig && ED._lastDirtyBid) {
      const matchDom = body.querySelectorAll(`.wp-p[data-bid="${CSS.escape(ED._lastDirtyBid)}"]`);
      if (matchDom.length === 1) {
        const matchFrags = pLayout.fragments.filter((f) => f.kind === 'paragraph' && f.block.id === ED._lastDirtyBid);
        const presFrag = isPreserved ? pLayout.fragments.find((f) => f.kind === 'preserved-page') : null;
        const presOv = presFrag && presFrag.block && (presFrag.block.overlays || []).find((o) => o && o.id === ED._lastDirtyBid);
        if (ED._inNativeInput && (matchFrags.length === 1 || presOv)) {
          // Preserve active DOM node & Android IME composition cleanly without tearing down page DOM on every keystroke!
          if (matchFrags.length === 1) {
            matchDom[0].dataset.c0 = String(matchFrags[0].c0);
            matchDom[0].dataset.c1 = String(matchFrags[0].c1);
          } else if (presOv) {
            matchDom[0].dataset.c0 = '0';
            matchDom[0].dataset.c1 = String(runsText(presOv.runs).length);
            matchDom[0].classList.add('ov-dirty');
            const ovW = matchDom[0].closest('.wp-ov-wrap');
            if (ovW) ovW.classList.remove('ocr-idle');
          }
          const pw = body.querySelector('.wp-pres-wrap');
          if (pw) {
            const pb = (ED.doc.blocks || []).find((x) => x.id === pw.dataset.bid);
            if (pb) reflowPreservedWrap(pw, pb);
          }
          body.dataset.fragSig = fragSig;
          return;
        }
        if (matchFrags.length === 1) {
          const frag = matchFrags[0];
          const b = frag.block;
          const fullLen = runsText(b.runs).length;
          const subRuns = frag.c0 === 0 && frag.c1 === fullLen ? b.runs : sliceRuns(b.runs, frag.c0, frag.c1);
          const newP = buildParagraphElement(b, subRuns, {
            c0: frag.c0,
            c1: frag.c1,
            marker: frag.marker,
            isFirstFrag: frag.isFirst,
            isLastFrag: frag.isLast,
            width: frag.width
          });
          if (ED.wholeDocSelected) newP.classList.add('sel-all-p');
          matchDom[0].replaceWith(newP);
          body.dataset.fragSig = fragSig;
          return;
        }
      }
    }

    if (ED._inNativeInput) ED._nativeStructChanged = true;

    const bodyX = isPreserved ? 0 : ps.margins.left;
    const bodyY = isPreserved ? 0 : (ps.margins.top + (ps.headerHeight || 0));
    const bodyW = isPreserved ? pgW : usableW;
    const bodyH = isPreserved ? pgH : usableH;

    if (
      body.dataset.bodyW !== String(bodyW) ||
      body.dataset.bodyH !== String(bodyH) ||
      body.dataset.bodyMt !== String(bodyY) ||
      body.dataset.bodyPres !== (isPreserved ? '1' : '0')
    ) {
      body.style.cssText = `position:absolute;left:${bodyX}px;top:${bodyY}px;width:${bodyW}px;height:${bodyH}px;outline:none;`;
      body.dataset.bodyW = String(bodyW);
      body.dataset.bodyH = String(bodyH);
      body.dataset.bodyMt = String(bodyY);
      body.dataset.bodyPres = isPreserved ? '1' : '0';
    }

    const reuseBg = isPreserved ? body.querySelector('.wp-bg-cv') : null;
    const fragNodes = buildFragNodesForPage(pLayout, pi, totalPages, usableW, usableH, reuseBg);
    body.replaceChildren(...fragNodes);
    if (isPreserved) {
      const pw = body.querySelector('.wp-pres-wrap');
      const pb = pLayout.fragments.find((f) => f.kind === 'preserved-page')?.block;
      if (pw && pb) reflowPreservedWrap(pw, pb);
    }
    renderSlotOverlayLayers(pageEl, pi, pgW, pgH);
    body.dataset.hydrated = '1';
    body.dataset.fragSig = fragSig;
    body.dataset.structSig = structSig;
    if (ED.hydratedPages) ED.hydratedPages.add(pi);
  }

  function repaintPageDrawCanvas(drawCv, pi, pgW, pgH) {
    if (!drawCv || !ED) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rw = Math.max(1, Math.round(pgW * dpr));
    const rh = Math.max(1, Math.round(pgH * dpr));
    if (drawCv.width !== rw || drawCv.height !== rh) {
      drawCv.width = rw;
      drawCv.height = rh;
    }
    const ctx = drawCv.getContext('2d');
    ctx.clearRect(0, 0, rw, rh);
    const strokes = ED.doc.pageDrawings && ED.doc.pageDrawings[pi];
    if (strokes && strokes.length && window.EDITOR_OBJECTS) {
      window.EDITOR_OBJECTS.paintEditorStrokes(ctx, strokes, dpr);
    }
  }

  function renderSlotOverlayLayers(pageEl, pi, pgW, pgH) {
    if (!pageEl || !ED) return;
    const EO = window.EDITOR_OBJECTS;
    let flLayer = pageEl.querySelector('.wp-float-layer');
    if (!flLayer) {
      flLayer = document.createElement('div');
      flLayer.className = 'wp-float-layer';
      flLayer.contentEditable = 'false';
      pageEl.appendChild(flLayer);
    }
    const items = (ED.doc.floatObjs || []).filter((f) => f && f.pageIndex === pi).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    flLayer.replaceChildren();
    items.forEach((fl, ordIdx) => {
      const isSel = ED.selectedObjectId === fl.id;
      const box = document.createElement('div');
      box.className = 'wp-float-obj' + (fl.kind === 'textbox' ? ' wp-tb-box' : '') + (isSel ? ' sel' : '');
      box.dataset.oid = fl.id;
      const op = fl.opacity != null ? fl.opacity : 1;
      const rotStr = EO ? EO.objectCssTransform(fl) : (fl.angle ? `rotate(${fl.angle}deg)` : '');
      let css = `left:${fl.x || 0}px;top:${fl.top || 0}px;width:${fl.width || 120}px;height:${fl.height || 40}px;z-index:${20 + ordIdx};opacity:${op};`;
      if (fl.kind === 'textbox') {
        css += `background:${fl.bgColor || 'rgba(255,255,255,0.92)'};border:${fl.borderWidth || 1}px solid ${fl.borderColor || '#2f6bff'};${fl.angle ? 'transform:rotate(' + fl.angle + 'deg);' : ''}`;
      } else {
        if (fl.borderColor && fl.borderColor !== 'transparent' && (fl.borderWidth || 0) > 0) {
          css += `border:${fl.borderWidth}px solid ${fl.borderColor};`;
        }
        if (fl.kind === 'sticker' && rotStr) css += `transform:${rotStr};`;
        else if (fl.angle) css += `transform:rotate(${fl.angle}deg);`;
      }
      box.style.cssText = css;

      if (fl.kind === 'sticker' && EO) {
        box.innerHTML = EO.getStickerSvg(fl.stickerId, fl.color);
        const svg = box.firstElementChild;
        if (svg) svg.style.cssText = 'width:100%;height:100%;display:block;pointer-events:none;';
      } else if (fl.kind === 'image') {
        box.appendChild(buildTransformedImageInner(fl));
      } else if (fl.kind === 'textbox') {
        const tbEdit = document.createElement('div');
        tbEdit.className = 'wp-tb-edit';
        tbEdit.contentEditable = 'true';
        tbEdit.spellcheck = false;
        tbEdit.style.cssText = `font-family:${FONT_STACKS[fl.fontFamily] || FONT_STACKS.Arial};font-size:${fl.fontSize || 12}px;font-weight:${fl.bold ? 700 : 400};font-style:${fl.italic ? 'italic' : 'normal'};color:${fl.color || '#000000'};text-align:${fl.align || 'left'};line-height:1.25;`;
        tbEdit.textContent = fl.text || '';
        tbEdit.addEventListener('pointerdown', (ev) => {
          ev.stopPropagation();
          if (ED.selectedObjectId !== fl.id) selectEditorObject(fl.id);
        });
        tbEdit.addEventListener('input', () => {
          pushUndo('tb_' + fl.id);
          fl.text = tbEdit.innerText.replace(/\r/g, '');
          ED.dirty = true;
        });
        box.appendChild(tbEdit);
      }

      if (EO) {
        let dragPushed = false;
        const liveFlUpd = () => {
          box.style.left = fl.x + 'px';
          box.style.top = fl.top + 'px';
          box.style.width = fl.width + 'px';
          box.style.height = fl.height + 'px';
          if (fl.kind !== 'textbox') {
            box.style.border = (fl.borderColor && fl.borderColor !== 'transparent' && (fl.borderWidth || 0) > 0) ? `${fl.borderWidth}px solid ${fl.borderColor}` : 'none';
          }
          box.style.transform = EO ? EO.objectCssTransform(fl) : (fl.angle ? `rotate(${fl.angle}deg)` : '');
          syncObjBarNums(fl);
        };
        const commitFlUpd = () => { ED.dirty = true; syncObjBarNums(fl); syncObjBar(); };
        box._hdlOpts = {
          getScale: () => ED ? ED.scale : 1,
          getBounds: () => ({ pgW, pgH }),
          onStartDrag: () => { if (!dragPushed) { pushUndo('obj'); dragPushed = true; } },
          onLiveUpdate: liveFlUpd,
          onCommit: commitFlUpd
        };
        EO.wireObjectMoveGesture(box, fl, {
          canMove: () => ED && !fl.locked && (ED.selectedObjectId === fl.id || fl.kind !== 'textbox'),
          getScale: () => ED ? ED.scale : 1,
          getBounds: () => ({ pgW, pgH }),
          onSelect: () => selectEditorObject(fl.id),
          onLongPress: fl.kind === 'image' ? (obj, el, cx, cy) => openImageContextMenu(obj, el, cx, cy) : null,
          onLockedAttempt: () => toast('Image is locked — long-press to unlock'),
          onStartDrag: () => { if (!dragPushed) { pushUndo('obj'); dragPushed = true; } },
          onLiveUpdate: liveFlUpd,
          onCommit: commitFlUpd
        });
        if (isSel) EO.appendTransformHandles(box, fl, box._hdlOpts);
      }
      flLayer.appendChild(box);
    });

    let drawCv = pageEl.querySelector('.wp-draw-cv');
    if (!drawCv) {
      drawCv = document.createElement('canvas');
      drawCv.className = 'wp-draw-cv';
      drawCv.dataset.pi = String(pi);
      wirePageDrawCanvas(drawCv, pi, pgW, pgH);
      pageEl.appendChild(drawCv);
    }
    drawCv.classList.toggle('active', !!ED.drawTool);
    repaintPageDrawCanvas(drawCv, pi, pgW, pgH);
  }

  function wirePageDrawCanvas(drawCv, pi, pgW, pgH) {
    let drawing = false;
    let curStroke = null;
    const getPt = (ev) => {
      const r = drawCv.getBoundingClientRect();
      return [
        Math.max(0, Math.min(pgW, ((ev.clientX - r.left) / Math.max(1, r.width)) * pgW)),
        Math.max(0, Math.min(pgH, ((ev.clientY - r.top) / Math.max(1, r.height)) * pgH))
      ];
    };
    drawCv.addEventListener('pointerdown', (e) => {
      if (!ED || !ED.drawTool || (window.WP_PTR && window.WP_PTR.size > 1)) return;
      e.preventDefault();
      e.stopPropagation();
      try { drawCv.setPointerCapture && drawCv.setPointerCapture(e.pointerId); } catch { }
      const pt = getPt(e);
      if (ED.drawTool === 'eraser') {
        const list = (ED.doc.pageDrawings && ED.doc.pageDrawings[pi]) || [];
        const hitIdx = list.findIndex((o) => {
          if (o.pts) return o.pts.some((p) => Math.hypot(p[0] - pt[0], p[1] - pt[1]) < 14);
          const x0 = Math.min(o.x || 0, o.x2 != null ? o.x2 : (o.x + (o.w || 0)));
          const x1 = Math.max(o.x || 0, o.x2 != null ? o.x2 : (o.x + (o.w || 0)));
          const y0 = Math.min(o.y || 0, o.y2 != null ? o.y2 : (o.y + (o.h || 0)));
          const y1 = Math.max(o.y || 0, o.y2 != null ? o.y2 : (o.y + (o.h || 0)));
          return pt[0] >= x0 - 10 && pt[0] <= x1 + 10 && pt[1] >= y0 - 10 && pt[1] <= y1 + 10;
        });
        if (hitIdx >= 0) {
          pushUndo();
          list.splice(hitIdx, 1);
          ED.dirty = true;
          repaintPageDrawCanvas(drawCv, pi, pgW, pgH);
        }
        return;
      }
      pushUndo();
      drawing = true;
      if (!ED.doc.pageDrawings) ED.doc.pageDrawings = {};
      if (!ED.doc.pageDrawings[pi]) ED.doc.pageDrawings[pi] = [];
      const col = ED.drawColor || '#e11d48';
      const lw = ED.drawSize || 3;
      const toolType = ED.drawTool === 'circle' ? 'ell' : ED.drawTool;
      if (toolType === 'pen' || toolType === 'hl') {
        curStroke = { t: toolType, c: col, lw, pts: [pt] };
      } else if (toolType === 'line' || toolType === 'arrow') {
        curStroke = { t: toolType, c: col, lw, x: pt[0], y: pt[1], x2: pt[0], y2: pt[1] };
      } else {
        curStroke = { t: toolType, c: col, lw, x: pt[0], y: pt[1], w: 0, h: 0, _ox: pt[0], _oy: pt[1] };
      }
      ED.doc.pageDrawings[pi].push(curStroke);
      ED.dirty = true;
      repaintPageDrawCanvas(drawCv, pi, pgW, pgH);
    });
    const onMove = (e) => {
      if (!drawing || !curStroke || (window.WP_PTR && window.WP_PTR.size > 1)) return;
      const pt = getPt(e);
      if (curStroke.pts) {
        const last = curStroke.pts[curStroke.pts.length - 1];
        if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= 1.5) curStroke.pts.push([+pt[0].toFixed(1), +pt[1].toFixed(1)]);
      } else if (curStroke.t === 'line' || curStroke.t === 'arrow') {
        curStroke.x2 = +pt[0].toFixed(1);
        curStroke.y2 = +pt[1].toFixed(1);
      } else {
        curStroke.x = +Math.min(curStroke._ox, pt[0]).toFixed(1);
        curStroke.y = +Math.min(curStroke._oy, pt[1]).toFixed(1);
        curStroke.w = +Math.abs(pt[0] - curStroke._ox).toFixed(1);
        curStroke.h = +Math.abs(pt[1] - curStroke._oy).toFixed(1);
      }
      repaintPageDrawCanvas(drawCv, pi, pgW, pgH);
    };
    const finish = () => {
      if (!drawing) return;
      drawing = false;
      if (curStroke) delete curStroke._ox, delete curStroke._oy;
      curStroke = null;
    };
    drawCv.addEventListener('pointermove', onMove);
    drawCv.addEventListener('pointerup', finish);
    drawCv.addEventListener('pointercancel', finish);
  }

  function evictSinglePageSlot(pi, slot) {
    if (!slot) return;
    const pageEl = slot.firstElementChild;
    const hdrEl = pageEl.children[0];
    const body = pageEl.children[1];
    const ftrEl = pageEl.children[2];
    if (body.dataset.hydrated !== '1') return;
    const cvs = body.querySelectorAll('.wp-preview-cv');
    for (const cv of cvs) {
      if (ED && ED.pdfCtrl) ED.pdfCtrl.cancelPageCanvas(cv);
      cv.width = cv.height = 1;
      delete cv.dataset.rscale;
    }
    const flLayer = pageEl.querySelector('.wp-float-layer');
    if (flLayer) flLayer.replaceChildren();
    const dCv = pageEl.querySelector('.wp-draw-cv');
    if (dCv) dCv.width = dCv.height = 1;
    body.replaceChildren();
    delete body.dataset.hydrated;
    delete body.dataset.fragSig;
    delete body.dataset.structSig;
    hdrEl.textContent = '';
    ftrEl.textContent = '';
    if (ED && ED.hydratedPages) ED.hydratedPages.delete(pi);
  }

  function ensurePageHydrated(pi) {
    if (!ED) return;
    const stack = $('#wp-stack');
    if (!stack || pi < 0 || pi >= stack.children.length) return;
    hydrateSinglePageSlot(pi, stack.children[pi]);
  }

  function syncWpScrollModel() {
    if (!ED || !window.ScrollModel) return null;
    const vp = $('#wp-vp');
    const stack = $('#wp-stack');
    if (!vp || !stack || !ED.pages || !ED.pages.length) return null;
    if (!ED._scrollModel) ED._scrollModel = new window.ScrollModel({ mode: 'center_or_max_area' });
    const n = ED.pages.length;
    const sizes = new Float64Array(n);
    let padTop = 10, gap = 12, endPad = 18;
    const sc = ED.scale || 1;
    const ps = ED.doc.pageSetup;
    if (stack.children.length === n && stack.children[0].offsetHeight > 0) {
      for (let i = 0; i < n; i++) sizes[i] = stack.children[i].offsetHeight;
      padTop = stack.children[0].offsetTop;
      gap = n > 1 ? Math.max(0, stack.children[1].offsetTop - (stack.children[0].offsetTop + sizes[0])) : 12;
      const totH = Math.max(stack.scrollHeight || 0, stack.children[n - 1].offsetTop + sizes[n - 1]);
      endPad = Math.max(0, totH - (stack.children[n - 1].offsetTop + sizes[n - 1]));
    } else {
      for (let i = 0; i < n; i++) {
        sizes[i] = Math.round((ED.pages[i].pageHeight || ps.height) * sc);
      }
    }
    const vh = vp.clientHeight || 560;
    const sig = `${n}|${sc.toFixed(4)}|${vh}|${padTop}|${gap}|${endPad}|${sizes[0]}|${sizes[n - 1]}`;
    if (sig !== ED._wpModelSig) {
      ED._wpModelSig = sig;
      ED._scrollModel.rebuild({
        sizes,
        gap,
        startPadding: padTop,
        endPadding: endPad,
        zoom: 1,
        viewportHeight: vh,
        mode: 'center_or_max_area'
      });
    }
    return ED._scrollModel;
  }

  function computeVisiblePageIndex() {
    if (!ED || !ED.pages.length) return 0;
    const vp = $('#wp-vp');
    if (!vp || !vp.clientHeight) {
      return Math.max(0, Math.min(ED.pages.length - 1, (ED.curPage || 1) - 1));
    }
    const stack = $('#wp-stack');
    const vpTop = vp.scrollTop;
    const vpBot = vpTop + vp.clientHeight;
    if (stack && stack.children.length === ED.pages.length) {
      // If an explicit jump pinned a target page and user has not scrolled away from it, honor it
      if (ED._pinnedJumpPi != null && ED._pinnedJumpPi >= 0 && ED._pinnedJumpPi < stack.children.length) {
        const pch = stack.children[ED._pinnedJumpPi];
        const overlap = Math.min(vpBot, pch.offsetTop + pch.offsetHeight) - Math.max(vpTop, pch.offsetTop);
        const scrollDrift = Math.abs(vpTop - (ED._pinnedJumpScrollTop || 0));
        if (scrollDrift < 120 && overlap > Math.min(80, pch.offsetHeight * 0.4)) return ED._pinnedJumpPi;
        ED._pinnedJumpPi = null;
      }
      const m = syncWpScrollModel();
      if (m && m.count() > 0) return m.indexAt(vpTop);
    }
    const m = syncWpScrollModel();
    if (m && m.count() > 0) return m.indexAt(vpTop);
    return 0;
  }

  function jumpToPageIndex(pi) {
    if (!ED || !ED.pages.length) return;
    const idx = Math.max(0, Math.min(ED.pages.length - 1, pi));
    const stack = $('#wp-stack');
    const vp = $('#wp-vp');
    ED._pinnedJumpPi = idx;
    ED.curPage = idx + 1;
    updatePageCounter(idx + 1);
    if (vp && stack && stack.children[idx]) {
      vp.scrollTop = Math.max(0, stack.children[idx].offsetTop - 8);
      ED._pinnedJumpScrollTop = vp.scrollTop;
    } else {
      ED._pinnedJumpScrollTop = 0;
    }
    syncVirtualizedPages();
  }

  function syncVirtualizedPages() {
    if (!ED) return;
    const stack = $('#wp-stack');
    if (!stack) return;
    const totalPages = ED.pages.length;
    const visIdx = computeVisiblePageIndex();

    const activeEl = document.activeElement;
    const activeBody = activeEl && activeEl.closest ? activeEl.closest('.wp-body') : null;
    const focusedPi = activeBody && activeBody.dataset.page != null ? +activeBody.dataset.page : -1;

    const hydStart = Math.max(0, visIdx - 2);
    const hydEnd = Math.min(totalPages - 1, visIdx + 2);

    // Evict distant hydrated slots first to release RAM/DOM quickly
    if (ED.hydratedPages && ED.hydratedPages.size) {
      for (const hpi of [...ED.hydratedPages]) {
        if (Math.abs(hpi - visIdx) > 4 && hpi !== focusedPi && hpi < stack.children.length) {
          evictSinglePageSlot(hpi, stack.children[hpi]);
        }
      }
    }

    for (let pi = hydStart; pi <= hydEnd; pi++) {
      hydrateSinglePageSlot(pi, stack.children[pi]);
    }
    if (focusedPi >= 0 && focusedPi < totalPages && (focusedPi < hydStart || focusedPi > hydEnd)) {
      hydrateSinglePageSlot(focusedPi, stack.children[focusedPi]);
    }

    if (ED.pdfCtrl) {
      ED.pdfCtrl.setPriorityPage(visIdx + 1);
    }
    updatePageCounter(visIdx + 1);
  }

  function renderDomPages() {
    if (!ED) return;
    const stack = $('#wp-stack');
    if (!stack) return;
    const ps = ED.doc.pageSetup;
    const scale = ED.scale;
    const totalPages = ED.pages.length;

    ED._slotW = Math.round(ps.width * scale);
    ED._slotH = Math.round(ps.height * scale);

    while (stack.children.length > totalPages) {
      const remIdx = stack.children.length - 1;
      if (ED.hydratedPages) ED.hydratedPages.delete(remIdx);
      stack.lastElementChild.remove();
    }

    let mixedSizes = false;
    for (let pi = 0; pi < totalPages; pi++) {
      const pLayout = ED.pages[pi];
      const pgW = pLayout.pageWidth || ps.width;
      const pgH = pLayout.pageHeight || ps.height;
      if (Math.abs(pgW - ps.width) > 1 || Math.abs(pgH - ps.height) > 1) mixedSizes = true;
      const slotW = Math.round(pgW * scale);
      const slotH = Math.round(pgH * scale);

      let slot = stack.children[pi];
      let isNew = false;
      if (!slot) {
        slot = document.createElement('div');
        slot.className = 'wp-page-slot';
        slot.innerHTML = `<div class="wp-page"><div class="wp-hdr"></div><div class="wp-body" contenteditable="true" spellcheck="false" autocapitalize="sentences"></div><div class="wp-ftr"></div></div>`;
        stack.appendChild(slot);
        isNew = true;
      }

      if (
        isNew ||
        slot.dataset.sw !== String(slotW) ||
        slot.dataset.sh !== String(slotH) ||
        slot.dataset.sc !== String(scale)
      ) {
        slot.style.width = slotW + 'px';
        slot.style.height = slotH + 'px';
        slot.dataset.sw = String(slotW);
        slot.dataset.sh = String(slotH);
        slot.dataset.sc = String(scale);
        const pageEl = slot.firstElementChild;
        pageEl.style.width = pgW + 'px';
        pageEl.style.height = pgH + 'px';
        pageEl.style.transform = `scale(${scale})`;
      }
    }

    ED._mixedSizes = mixedSizes;
    ED._lastScale = scale;
    ED._lastPw = ps.width;
    ED._lastPh = ps.height;

    const vpNow = $('#wp-vp');
    const stBeforeSync = vpNow ? vpNow.scrollTop : 0;
    const slBeforeSync = vpNow ? vpNow.scrollLeft : 0;
    syncVirtualizedPages();
    if (vpNow && stBeforeSync > 0 && vpNow.scrollTop === 0) {
      vpNow.scrollTop = stBeforeSync;
      vpNow.scrollLeft = slBeforeSync;
    }
    syncWpScrollModel();
    if (ED._scrub && ED._scrub.syncMetrics) ED._scrub.syncMetrics();
  }

  function repaginateAndRender(restoreToAnchor, shouldFocus) {
    if (!ED) return;
    const measurer = $('#wp-measure');
    if (!measurer) return;
    const vp = $('#wp-vp');
    const savedTop = vp ? vp.scrollTop : 0;
    const savedLeft = vp ? vp.scrollLeft : 0;
    ED._nativeStructChanged = false;
    ED.pages = paginateDocModel(ED.doc, measurer, false);
    renderDomPages();
    if (vp) { vp.scrollTop = savedTop; vp.scrollLeft = savedLeft; }
    if (restoreToAnchor) {
      if (ED._inNativeInput && !ED._nativeStructChanged) {
        ED.lastAnchor = restoreToAnchor;
        ensureActiveCaretVisible(22);
      } else {
        restoreAnchor(restoreToAnchor, shouldFocus);
      }
    }
    ED._lastDirtyBid = null;
    syncWordDirty();
    syncToolbarUI();
  }

  function updatePageCounter(knownCurPage) {
    if (!ED) return;
    const cur = knownCurPage || (computeVisiblePageIndex() + 1);
    ED.curPage = cur;
    const pill = $('#wp-pg-pill');
    const wantPill = `Page ${cur} / ${ED.pages.length}`;
    if (pill && pill.textContent !== wantPill) pill.textContent = wantPill;
    const sub = $('#wp-sub-pages');
    if (sub) {
      const base = `${ED.pages.length} page${ED.pages.length > 1 ? 's' : ''}`;
      const extra = (!ED.bgDone && ED.bgStatusText) ? ` · ${ED.bgStatusText}` : '';
      const wantSub = base + extra;
      if (sub.textContent !== wantSub) sub.textContent = wantSub;
    }
  }

  /**
   * Syncs edits from the currently modified DOM paragraph element back into DocModel.
   */
  function dataUrlToUint8ArraySync(dataUrl) {
    try {
      const b64 = String(dataUrl || '').split(',')[1];
      if (!b64) return null;
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch { return null; }
  }

  function computeSafePatchRect(ov, pEl, presWrap) {
    const ox = ov.origX != null ? ov.origX : (ov.x || 0);
    const oTop = ov.origYTop != null ? ov.origYTop : (ov._origBaseTop != null ? ov._origBaseTop : (ov._baseTop != null ? ov._baseTop : (ov.yTop || 0)));
    const owPt = ov.origBoxWidth != null ? ov.origBoxWidth : (ov.boxWidth || pEl.offsetWidth || 40);
    const ohPt = ov.origH || pEl.offsetHeight || 14;
    let x0 = Math.max(0, ox - 2);
    let y0 = Math.max(0, oTop - 1.5);
    let x1 = ox + Math.max(8, owPt) + 2;
    let y1 = oTop + Math.max(8, ohPt) + 2.0;
    // Clamp strictly away from adjacent unedited/sibling overlay boxes so neighbor text lines (e.g. "respon....ty") are never clipped
    const bid = presWrap && presWrap.dataset ? presWrap.dataset.bid : '';
    const pb = ED && ED.doc && (ED.doc.blocks || []).find((b) => b && b.id === bid);
    if (pb && pb.overlays) {
      for (const sib of pb.overlays) {
        if (!sib || sib === ov) continue;
        const sx0 = sib.origX != null ? sib.origX : (sib.x || 0);
        const sy0 = sib.origYTop != null ? sib.origYTop : (sib._origBaseTop != null ? sib._origBaseTop : (sib._baseTop != null ? sib._baseTop : (sib.yTop || 0)));
        const sx1 = sx0 + (sib.origBoxWidth || sib.boxWidth || 20);
        const sy1 = sy0 + (sib.origH || 12);
        const horizOverlap = Math.min(x1, sx1) - Math.max(x0, sx0);
        const vertOverlap = Math.min(y1, sy1) - Math.max(y0, sy0);
        if (horizOverlap > 2) {
          if (sy0 >= oTop + ohPt * 0.45 && sy0 < y1) y1 = Math.max(y0 + 6, sy0 - 0.5);
          if (sy1 <= oTop + ohPt * 0.55 && sy1 > y0) y0 = Math.min(y1 - 6, sy1 + 0.5);
        }
        if (vertOverlap > 2) {
          if (sx0 >= ox + owPt * 0.45 && sx0 < x1) x1 = Math.max(x0 + 6, sx0 - 0.5);
          if (sx1 <= ox + owPt * 0.55 && sx1 > x0) x0 = Math.min(x1 - 6, sx1 + 0.5);
        }
      }
    }
    return { x: +x0.toFixed(2), top: +y0.toFixed(2), w: +Math.max(8, x1 - x0).toFixed(2), h: +Math.max(8, y1 - y0).toFixed(2) };
  }

  function buildBgPatchFromCanvas(ov, cv, pgW, pgH, rect) {
    const sx = cv.width / Math.max(1, pgW);
    const sy = cv.height / Math.max(1, pgH);
    const bx = Math.max(0, Math.floor(rect.x * sx));
    const by = Math.max(0, Math.floor(rect.top * sy));
    const bw = Math.max(8, Math.min(cv.width - bx, Math.ceil(rect.w * sx)));
    const bh = Math.max(8, Math.min(cv.height - by, Math.ceil(rect.h * sy)));
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const srcImg = cx.getImageData(bx, by, bw, bh).data;

    const pxAt = (rx, ry) => {
      const cx2 = Math.max(0, Math.min(bw - 1, rx)), cy2 = Math.max(0, Math.min(bh - 1, ry));
      const off = (cy2 * bw + cx2) * 4;
      return [srcImg[off], srcImg[off + 1], srcImg[off + 2]];
    };

    // Foreground text color separates glyph strokes cleanly from background colors/stripes/gradients
    const fgHex = (ov.runs && ov.runs[0] && ov.runs[0].color) || '#111111';
    const fClean = fgHex.replace('#', '');
    const fRgb = fClean.length >= 6
      ? [parseInt(fClean.slice(0, 2), 16) || 0, parseInt(fClean.slice(2, 4), 16) || 0, parseInt(fClean.slice(4, 6), 16) || 0]
      : [17, 17, 17];

    // 1. Estimate background strictly from DOMINANT INTERIOR pixels (never pulling exterior white margin across tight banner borders!)
    const buckets = new Map();
    const step = Math.max(1, Math.floor((bw * bh) / 4000));
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x += step) {
        const p = pxAt(x, y);
        if (Math.hypot(p[0] - fRgb[0], p[1] - fRgb[1], p[2] - fRgb[2]) < 36) continue;
        const key = ((p[0] >> 4) << 8) | ((p[1] >> 4) << 4) | (p[2] >> 4);
        let bk = buckets.get(key);
        if (!bk) { bk = { cnt: 0, sr: 0, sg: 0, sb: 0 }; buckets.set(key, bk); }
        bk.cnt++; bk.sr += p[0]; bk.sg += p[1]; bk.sb += p[2];
      }
    }
    let bestMode = null;
    for (const bk of buckets.values()) {
      if (!bestMode || bk.cnt > bestMode.cnt) bestMode = bk;
    }
    const bgMode = bestMode
      ? [Math.round(bestMode.sr / bestMode.cnt), Math.round(bestMode.sg / bestMode.cnt), Math.round(bestMode.sb / bestMode.cnt)]
      : pxAt(0, 0);
    ov._sampledBg = `rgb(${bgMode[0]},${bgMode[1]},${bgMode[2]})`;

    const fgBgDist = Math.hypot(fRgb[0] - bgMode[0], fRgb[1] - bgMode[1], fRgb[2] - bgMode[2]);
    // Check background color complexity (variance among non-glyph pixels in interior box)
    let bgVarSum = 0, bgVarCnt = 0;
    for (let y = 0; y < bh; y += 2) {
      for (let x = 0; x < bw; x += 2) {
        const p = pxAt(x, y);
        if (Math.hypot(p[0] - fRgb[0], p[1] - fRgb[1], p[2] - fRgb[2]) >= Math.max(32, fgBgDist * 0.35)) {
          bgVarSum += Math.hypot(p[0] - bgMode[0], p[1] - bgMode[1], p[2] - bgMode[2]);
          bgVarCnt++;
        }
      }
    }
    const avgBgDev = bgVarCnt ? (bgVarSum / bgVarCnt) : 0;
    ov._complexBgWarning = avgBgDev > 34;

    // 2. Surgical stroke detection + 1px anti-aliasing dilation (leaves clean gradients, stripes & banners untouched pixel-for-pixel)
    const isFgLike = (rgb) => {
      const dF = Math.hypot(rgb[0] - fRgb[0], rgb[1] - fRgb[1], rgb[2] - fRgb[2]);
      const dM = Math.hypot(rgb[0] - bgMode[0], rgb[1] - bgMode[1], rgb[2] - bgMode[2]);
      if (fgBgDist > 38) {
        return dF <= Math.max(46, fgBgDist * 0.56) && dM >= Math.max(16, fgBgDist * 0.16);
      }
      return dF < 42 && dM > 28;
    };

    const N = bw * bh;
    const rawMask = new Uint8Array(N);
    const bufR = new Float32Array(N), bufG = new Float32Array(N), bufB = new Float32Array(N);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const p = pxAt(x, y);
        const idx = y * bw + x;
        bufR[idx] = p[0]; bufG[idx] = p[1]; bufB[idx] = p[2];
        if (isFgLike(p)) rawMask[idx] = 1;
      }
    }
    const mask = new Uint8Array(N);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        let hit = 0;
        for (let ky = -2; ky <= 2 && !hit; ky++) {
          const yy = y + ky; if (yy < 0 || yy >= bh) continue;
          for (let kx = -2; kx <= 2; kx++) {
            const xx = x + kx; if (xx < 0 || xx >= bw) continue;
            if (rawMask[yy * bw + xx]) { hit = 1; break; }
          }
        }
        mask[y * bw + x] = hit;
      }
    }

    // 3. Zero-blur directional clean-neighbor fill: for each glyph pixel, measure horizontal clean flank coherence vs vertical clean flank coherence
    const origR = bufR.slice(), origG = bufG.slice(), origB = bufB.slice();
    const rowClean = new Array(bh);
    for (let y = 0; y < bh; y++) {
      const xs = [];
      for (let x = 0; x < bw; x++) if (!mask[y * bw + x]) xs.push(x);
      rowClean[y] = xs;
    }
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const idx = y * bw + x;
        if (!mask[idx]) continue;
        // Find closest clean pixels left & right on same scanline
        let lx = -1, rx = -1;
        for (let dx = x - 1; dx >= 0; dx--) if (!mask[y * bw + dx]) { lx = dx; break; }
        for (let dx = x + 1; dx < bw; dx++) if (!mask[y * bw + dx]) { rx = dx; break; }
        // Find closest clean pixels top & bottom in same column
        let ty = -1, by2 = -1;
        for (let dy = y - 1; dy >= 0; dy--) if (!mask[dy * bw + x]) { ty = dy; break; }
        for (let dy = y + 1; dy < bh; dy++) if (!mask[dy * bw + x]) { by2 = dy; break; }

        let hSample = null, hErr = 1e9;
        if (lx >= 0 && rx >= 0) {
          const iL = y * bw + lx, iR = y * bw + rx;
          const t = (x - lx) / Math.max(1, rx - lx);
          hErr = Math.hypot(origR[iL] - origR[iR], origG[iL] - origG[iR], origB[iL] - origB[iR]);
          hSample = [origR[iL] * (1 - t) + origR[iR] * t, origG[iL] * (1 - t) + origG[iR] * t, origB[iL] * (1 - t) + origB[iR] * t];
        } else if (lx >= 0 || rx >= 0) {
          const cx2 = lx >= 0 ? lx : rx;
          const iC = y * bw + cx2;
          hErr = Math.hypot(origR[iC] - bgMode[0], origG[iC] - bgMode[1], origB[iC] - bgMode[2]) * 1.4;
          hSample = [origR[iC], origG[iC], origB[iC]];
        }

        let vSample = null, vErr = 1e9;
        if (ty >= 0 && by2 >= 0) {
          const iT = ty * bw + x, iB = by2 * bw + x;
          const t = (y - ty) / Math.max(1, by2 - ty);
          vErr = Math.hypot(origR[iT] - origR[iB], origG[iT] - origG[iB], origB[iT] - origB[iB]);
          vSample = [origR[iT] * (1 - t) + origR[iB] * t, origG[iT] * (1 - t) + origG[iB] * t, origB[iT] * (1 - t) + origB[iB] * t];
        } else if (ty >= 0 || by2 >= 0) {
          const cy2 = ty >= 0 ? ty : by2;
          const iC = cy2 * bw + x;
          vErr = Math.hypot(origR[iC] - bgMode[0], origG[iC] - bgMode[1], origB[iC] - bgMode[2]) * 1.4;
          vSample = [origR[iC], origG[iC], origB[iC]];
        }

        let chosen = bgMode;
        if (hSample && vSample) {
          if (hErr <= vErr * 0.9 && hErr < 42) chosen = hSample;
          else if (vErr < hErr * 0.9 && vErr < 42) chosen = vSample;
          else if (hErr <= vErr) chosen = hSample;
          else chosen = vSample;
        } else if (hSample) chosen = hSample;
        else if (vSample) chosen = vSample;

        bufR[idx] = chosen[0]; bufG[idx] = chosen[1]; bufB[idx] = chosen[2];
      }
    }

    const patchCv = document.createElement('canvas');
    patchCv.width = bw;
    patchCv.height = bh;
    const px = patchCv.getContext('2d');
    const out = px.createImageData(bw, bh);
    const od = out.data;
    for (let i = 0; i < N; i++) {
      const o = i * 4;
      od[o] = Math.max(0, Math.min(255, Math.round(bufR[i])));
      od[o + 1] = Math.max(0, Math.min(255, Math.round(bufG[i])));
      od[o + 2] = Math.max(0, Math.min(255, Math.round(bufB[i])));
      od[o + 3] = 255;
    }
    px.putImageData(out, 0, 0);
    const dataUrl = patchCv.toDataURL('image/png');
    patchCv.width = patchCv.height = 0;
    return { dataUrl, bytes: dataUrlToUint8ArraySync(dataUrl), complexWarning: ov._complexBgWarning };
  }

  function applyPatchToDom(ov, presWrap, ovWrap, rect, dataUrl) {
    let pBg = presWrap.querySelector(`.wp-ov-bg-patch[data-ov-bg="${CSS.escape(ov.id)}"]`);
    if (!pBg) {
      pBg = document.createElement('div');
      pBg.className = 'wp-ov-bg-patch';
      pBg.dataset.ovBg = ov.id;
      presWrap.insertBefore(pBg, presWrap.querySelector('.wp-ov-wrap') || ovWrap);
    }
    pBg.style.cssText = `left:${rect.x}px;top:${rect.top}px;width:${rect.w}px;height:${rect.h}px;background-image:url(${dataUrl});`;
  }

  function reconstructLocalBgPatch(ov, pEl) {
    try {
      const ovWrap = pEl && pEl.closest && pEl.closest('.wp-ov-wrap');
      const presWrap = ovWrap && ovWrap.closest('.wp-pres-wrap');
      if (!presWrap || !ovWrap) return;
      ovWrap.classList.remove('ocr-idle');
      if (presWrap.dataset.ocrPreserved !== '1' && !ov.isOcr) return;

      const rect = computeSafePatchRect(ov, pEl, presWrap);
      ov._patchRect = rect;
      if (ov._patchDataUrl) {
        applyPatchToDom(ov, presWrap, ovWrap, rect, ov._patchDataUrl);
        return;
      }

      const pgW = parseFloat(presWrap.closest('.wp-page')?.style.width) || 595;
      const pgH = parseFloat(presWrap.closest('.wp-page')?.style.height) || 842;
      const hiCv = (ov.sourcePage && ED && ED._hiResBgCache && ED._hiResBgCache.get(ov.sourcePage)) || null;
      const cv = hiCv || presWrap._cleanBgCanvas || presWrap.querySelector('.wp-bg-cv');
      if (!cv || cv.width < 10 || cv.height < 10) return;

      const built = buildBgPatchFromCanvas(ov, cv, pgW, pgH, rect);
      ov._patchDataUrl = built.dataUrl;
      ov._patchBytes = built.bytes;
      applyPatchToDom(ov, presWrap, ovWrap, rect, ov._patchDataUrl);

      // Upgrade low-DPI screen patches asynchronously to >= 2.6x resolution so zoomed/exported backgrounds stay razor-sharp
      const curScale = cv.width / Math.max(1, pgW);
      if (curScale < 2.25 && ov.sourcePage && ED && ED.pdfCtrl && ED.pdfCtrl.renderPageCanvas && !ov._hiResUpgradeStarted) {
        ov._hiResUpgradeStarted = true;
        const myEd = ED;
        const targetHiScale = Math.min(3.2, Math.max(2.6, 1750 / Math.max(pgW, pgH)));
        (async () => {
          try {
            if (!myEd._hiResBgCache) myEd._hiResBgCache = new Map();
            let cachedCv = myEd._hiResBgCache.get(ov.sourcePage);
            if (!cachedCv) {
              if (!myEd._hiResBgPending) myEd._hiResBgPending = new Map();
              let p = myEd._hiResBgPending.get(ov.sourcePage);
              if (!p) {
                const offCv = document.createElement('canvas');
                p = myEd.pdfCtrl.renderPageCanvas(ov.sourcePage, offCv, targetHiScale).then((ok) => {
                  if (ok && offCv.width > 20) { myEd._hiResBgCache.set(ov.sourcePage, offCv); return offCv; }
                  offCv.width = offCv.height = 0;
                  return null;
                }).catch(() => null);
                myEd._hiResBgPending.set(ov.sourcePage, p);
              }
              cachedCv = await p;
            }
            if (!cachedCv || ED !== myEd) return;
            const hiBuilt = buildBgPatchFromCanvas(ov, cachedCv, pgW, pgH, rect);
            ov._patchDataUrl = hiBuilt.dataUrl;
            ov._patchBytes = hiBuilt.bytes;
            if (presWrap.isConnected) applyPatchToDom(ov, presWrap, ovWrap, rect, ov._patchDataUrl);
          } catch { }
        })();
      }
    } catch (_) { }
  }

  function syncSingleParagraphFromDom(pEl, refOverride) {
    const bid = pEl.dataset.bid;
    const loc = findBlockLocation(ED.doc.blocks, bid);
    if (!loc || loc.block.kind !== 'paragraph') return null;
    const block = loc.block;
    const c0 = +(pEl.dataset.c0 || 0);
    const c1 = +(pEl.dataset.c1 || 0);
    const fallbackRun = refOverride || (ED && ED._activeInputRefRun) || getRunAtOffset(block.runs, c0);
    const newFragRuns = readRunsFromDomPara(pEl, fallbackRun);
    const oldFragLen = c1 - c0;
    const newFragLen = runsText(newFragRuns).length;
    const delta = newFragLen - oldFragLen;

    block.runs = replaceRunRange(block.runs, c0, c1, newFragRuns);
    pEl.dataset.c1 = String(c0 + newFragLen);
    if (delta !== 0) {
      document.querySelectorAll(`.wp-p[data-bid="${CSS.escape(bid)}"]`).forEach((sib) => {
        if (sib === pEl) return;
        const sc0 = +(sib.dataset.c0 || 0);
        const sc1 = +(sib.dataset.c1 || 0);
        if (sc0 >= c1) {
          sib.dataset.c0 = String(sc0 + delta);
          sib.dataset.c1 = String(sc1 + delta);
        }
      });
    }
    if (loc.isOverlay) {
      block._dirty = true;
      reconstructLocalBgPatch(block, pEl);
    }
    bumpLocBlock(loc);
    if (ED) ED._lastDirtyBid = bid;
    return { bid, delta, c0, newFragLen };
  }

  function syncBodyDomToDoc(bodyEl) {
    // Sync each DOM paragraph at most once per (bid, original c0) in descending offset order so length deltas never shift earlier ranges
    const seenKeys = new Set();
    const pEls = [...bodyEl.querySelectorAll('.wp-p')].filter((el) => {
      if (!el.dataset.bid) return false;
      const key = el.dataset.bid + ':' + (el.dataset.c0 || '0');
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });
    pEls.sort((a, b) => +(b.dataset.c0 || 0) - +(a.dataset.c0 || 0));
    for (const pEl of pEls) {
      syncSingleParagraphFromDom(pEl);
    }
  }

  function makeShiftedOverlayPara(p, stepPt, runs) {
    const rad = ((p.angle || 0) * Math.PI) / 180;
    const dx = -stepPt * Math.sin(rad);
    const dyDown = stepPt * Math.cos(rad);
    return {
      ...cloneBlock(p),
      id: uid('ov'),
      _fromOvId: p.id,
      x: +((p.x || 0) + dx).toFixed(2),
      yTop: +((p.yTop || 0) + dyDown).toFixed(2),
      baselineY: p.baselineY != null ? +(p.baselineY - dyDown).toFixed(2) : null,
      runs
    };
  }

  function handleSelectionDeleteOrReplace(anchor, insertedRuns) {
    const sBid = anchor.startBid, eBid = anchor.endBid;
    const all = findAllEditableParas(ED.doc.blocks);
    let i0 = all.findIndex((p) => p.id === sBid);
    let i1 = all.findIndex((p) => p.id === eBid);
    if (i0 < 0 || i1 < 0) return null;
    let sOff = anchor.startOff, eOff = anchor.endOff;
    if (i0 > i1 || (i0 === i1 && sOff > eOff)) {
      [i0, i1] = [i1, i0];
      [sOff, eOff] = [eOff, sOff];
    }
    const pFirst = all[i0], pLast = all[i1];
    if (i0 === i1) {
      pFirst.runs = replaceRunRange(pFirst.runs, sOff, eOff, insertedRuns);
      if (pFirst.isOverlay) pFirst._dirty = true;
      bumpLocBlock(findBlockLocation(ED.doc.blocks, pFirst.id));
      const insLen = runsText(insertedRuns).length;
      return { startBid: pFirst.id, startOff: sOff + insLen, endBid: pFirst.id, endOff: sOff + insLen };
    }
    if (pFirst.isOverlay || pLast.isOverlay) {
      pFirst.runs = replaceRunRange(pFirst.runs, sOff, runsText(pFirst.runs).length, insertedRuns);
      if (pFirst.isOverlay) pFirst._dirty = true;
      bumpLocBlock(findBlockLocation(ED.doc.blocks, pFirst.id));
      for (let k = i0 + 1; k < i1; k++) {
        all[k].runs = [defaultRun(all[k].runs && all[k].runs[0])];
        if (all[k].isOverlay) all[k]._dirty = true;
        bumpLocBlock(findBlockLocation(ED.doc.blocks, all[k].id));
      }
      pLast.runs = replaceRunRange(pLast.runs, 0, eOff, []);
      if (pLast.isOverlay) pLast._dirty = true;
      bumpLocBlock(findBlockLocation(ED.doc.blocks, pLast.id));
      const insLen = runsText(insertedRuns).length;
      return { startBid: pFirst.id, startOff: sOff + insLen, endBid: pFirst.id, endOff: sOff + insLen };
    }
    // Multi-paragraph selection: keep prefix of pFirst + inserted + suffix of pLast, remove intermediate paragraphs
    const [prefix] = splitRunsAt(pFirst.runs, sOff);
    const [, suffix] = splitRunsAt(pLast.runs, eOff);
    pFirst.runs = mergeRuns([...prefix, ...(insertedRuns || []), ...suffix]);
    if (!pFirst.runs.length) pFirst.runs = [defaultRun(prefix[0] || suffix[0])];
    bumpLocBlock(findBlockLocation(ED.doc.blocks, pFirst.id));

    const toRemoveIds = new Set(all.slice(i0 + 1, i1 + 1).map((p) => p.id));
    const prune = (list) => {
      for (let i = list.length - 1; i >= 0; i--) {
        const b = list[i];
        if (b.kind === 'paragraph' && toRemoveIds.has(b.id)) {
          list.splice(i, 1);
        } else if (b.kind === 'columns') {
          b.columns.forEach(prune);
        }
      }
    };
    prune(ED.doc.blocks);
    const insLen = runsText(insertedRuns).length;
    return { startBid: pFirst.id, startOff: sOff + insLen, endBid: pFirst.id, endOff: sOff + insLen };
  }

  function handleEnterKey() {
    const a = captureAnchor();
    if (!a) return;
    pushUndo();
    let curA = a;
    if (a.wholeDoc || a.startBid !== a.endBid || a.startOff !== a.endOff) {
      curA = handleSelectionDeleteOrReplace(a, []) || a;
    }
    const loc = findBlockLocation(ED.doc.blocks, curA.startBid);
    if (!loc || loc.block.kind !== 'paragraph') return;
    const p = loc.block;
    const fullText = runsText(p.runs);

    // Exiting empty list item on Enter
    if (p.list && !fullText.trim()) {
      p.list = null;
      p.indentLeft = 0;
      p.indentFirst = 0;
      bumpLocBlock(loc);
      repaginateAndRender({ startBid: p.id, startOff: 0, endBid: p.id, endOff: 0 }, true);
      return;
    }

    const [left, right] = splitRunsAt(p.runs, curA.startOff);
    const refRun = getRunAtOffset(p.runs, curA.startOff);
    p.runs = left.length ? left : [defaultRun(refRun)];
    bumpLocBlock(loc);
    const nextRuns = right.length ? right : [defaultRun(ED.pendingStyle ? { ...refRun, ...ED.pendingStyle } : refRun)];
    const newPara = loc.isOverlay
      ? makeShiftedOverlayPara(p, (refRun.fontSize || 11) * (p.lineSpacing || 1.15), nextRuns)
      : {
        id: uid('p'),
        kind: 'paragraph',
        headingLevel: 0,
        align: p.align || 'left',
        indentLeft: p.indentLeft || 0,
        indentFirst: p.indentFirst || 0,
        indentRight: p.indentRight || 0,
        spaceBefore: p.list ? 2 : 0,
        spaceAfter: p.spaceAfter ?? 6,
        lineSpacing: p.lineSpacing || 1.2,
        list: p.list ? { ...p.list } : null,
        isOcr: p.isOcr,
        borderBottom: null,
        runs: nextRuns
      };
    loc.parentList.splice(loc.index + 1, 0, newPara);
    ED.pendingStyle = null;
    ED.wholeDocSelected = false;
    repaginateAndRender({ startBid: newPara.id, startOff: 0, endBid: newPara.id, endOff: 0 }, true);
  }

  function handleBackspaceOrDelete(isForward) {
    const a = captureAnchor();
    if (!a) return false;

    if (a.wholeDoc || a.startBid !== a.endBid || a.startOff !== a.endOff) {
      pushUndo();
      if (a.wholeDoc) {
        const ref = findAllEditableParas(ED.doc.blocks)[0]?.runs[0];
        const fresh = {
          id: uid('p'), kind: 'paragraph', headingLevel: 0, align: 'left',
          indentLeft: 0, indentFirst: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 6, lineSpacing: 1.2,
          list: null, isOcr: false, runs: [defaultRun(ref)]
        };
        ED.doc.blocks = [fresh];
        ED.wholeDocSelected = false;
        repaginateAndRender({ startBid: fresh.id, startOff: 0, endBid: fresh.id, endOff: 0 }, true);
        return true;
      }
      const nextA = handleSelectionDeleteOrReplace(a, []);
      repaginateAndRender(nextA, true);
      return true;
    }

    const loc = findBlockLocation(ED.doc.blocks, a.startBid);
    if (!loc) return false;
    const p = loc.block;
    const len = runsText(p.runs).length;

    if (!isForward && a.startOff === 0) {
      if (p.list) {
        pushUndo();
        p.list = null;
        p.indentLeft = 0;
        p.indentFirst = 0;
        bumpLocBlock(loc);
        repaginateAndRender(a, true);
        return true;
      }
      if (loc.isOverlay) {
        if (len === 0 && p._fromOvId && loc.index > 0) {
          const prevOv = loc.parentList[loc.index - 1];
          if (prevOv) {
            pushUndo();
            const joinOff = runsText(prevOv.runs).length;
            loc.parentList.splice(loc.index, 1);
            bumpBlockVer(loc.preservedBlock);
            repaginateAndRender({ startBid: prevOv.id, startOff: joinOff, endBid: prevOv.id, endOff: joinOff }, true);
            return true;
          }
        }
        return true;
      }
      // Merge with previous paragraph (possibly across page or after page break)
      let prevIdx = loc.index - 1;
      while (prevIdx >= 0 && loc.parentList[prevIdx].kind === 'page-break') {
        // Delete explicit page break on Backspace
        pushUndo();
        loc.parentList.splice(prevIdx, 1);
        repaginateAndRender(a, true);
        return true;
      }
      if (prevIdx >= 0 && loc.parentList[prevIdx].kind === 'paragraph') {
        pushUndo();
        const prev = loc.parentList[prevIdx];
        const joinOff = runsText(prev.runs).length;
        prev.runs = mergeRuns([...prev.runs, ...p.runs]);
        if (!prev.runs.length) prev.runs = [defaultRun(p.runs[0])];
        bumpBlockVer(prev);
        loc.parentList.splice(loc.index, 1);
        repaginateAndRender({ startBid: prev.id, startOff: joinOff, endBid: prev.id, endOff: joinOff }, true);
        return true;
      }
      return true;
    }

    if (isForward && a.startOff === len) {
      if (loc.isOverlay) return true;
      const nxt = loc.parentList[loc.index + 1];
      if (nxt && nxt.kind === 'paragraph') {
        pushUndo();
        p.runs = mergeRuns([...p.runs, ...nxt.runs]);
        if (!p.runs.length) p.runs = [defaultRun(nxt.runs[0])];
        bumpBlockVer(p);
        loc.parentList.splice(loc.index + 1, 1);
        repaginateAndRender({ startBid: p.id, startOff: len, endBid: p.id, endOff: len }, true);
        return true;
      }
      return true;
    }

    return false;
  }

  function cloneObjSnap(o, isNewInsert) {
    if (!o) return null;
    return {
      id: o.id,
      _isNew: !!isNewInsert,
      pageIndex: o.pageIndex,
      x: o.x, top: o.top, offsetX: o.offsetX, offsetY: o.offsetY,
      width: o.width, height: o.height, aspect: o.aspect, lockAspect: o.lockAspect,
      angle: o.angle || 0, skewX: o.skewX || 0, flipH: !!o.flipH, flipV: !!o.flipV,
      opacity: o.opacity != null ? o.opacity : 1,
      crop: o.crop ? { ...o.crop } : null,
      borderColor: o.borderColor, borderWidth: o.borderWidth, locked: !!o.locked,
      bytes: o.bytes, mime: o.mime, objectUrl: o.objectUrl, dataUrl: o.dataUrl,
      color: o.color, zIndex: o.zIndex, deleted: !!o.deleted
    };
  }

  function getObjPageIndex(hit) {
    if (!hit || !hit.obj || !ED) return Math.max(0, (ED && ED.curPage ? ED.curPage : 1) - 1);
    const o = hit.obj;
    if (o.pageIndex != null) return Math.max(0, Math.min((ED.pages.length || 1) - 1, o.pageIndex));
    if (hit.parentBlock && hit.parentBlock.sourcePage != null) {
      return Math.max(0, Math.min((ED.pages.length || 1) - 1, (hit.parentBlock.sourcePage || 1) - 1));
    }
    return Math.max(0, (ED.curPage || 1) - 1);
  }

  function getPageBounds(pi) {
    const ps = ED && ED.doc && ED.doc.pageSetup ? ED.doc.pageSetup : { width: 595, height: 842 };
    const pg = ED && ED.pages && ED.pages[pi];
    return {
      pgW: (pg && pg.pageWidth) || ps.width || 595,
      pgH: (pg && pg.pageHeight) || ps.height || 842
    };
  }

  function getPageZOrderList(pi) {
    if (!ED || !ED.doc) return [];
    const items = [];
    for (const f of (ED.doc.floatObjs || [])) {
      if (f && !f.deleted && f.pageIndex === pi) items.push({ obj: f, kind: 'float', parentBlock: null });
    }
    const pLayout = ED.pages && ED.pages[pi];
    if (pLayout && pLayout.fragments) {
      for (const fr of pLayout.fragments) {
        if (fr.kind === 'preserved-page' && fr.block && fr.block.images) {
          for (const im of fr.block.images) {
            if (im && !im.deleted) items.push({ obj: im, kind: 'pres-image', parentBlock: fr.block });
          }
        }
      }
    }
    items.sort((a, b) => (a.obj.zIndex || 0) - (b.obj.zIndex || 0));
    return items;
  }

  function applyObjectReorder(hit, toFront) {
    if (!hit || !ED) return;
    const pi = getObjPageIndex(hit);
    const list = getPageZOrderList(pi);
    list.forEach((item, idx) => { item.obj.zIndex = idx + 1; });
    if (toFront) {
      hit.obj.zIndex = list.length + 1;
    } else {
      const others = list.filter((it) => it.obj !== hit.obj);
      others.forEach((item, idx) => { item.obj.zIndex = idx + 2; });
      hit.obj.zIndex = 1;
    }
    if (hit.parentBlock) bumpBlockVer(hit.parentBlock);
    list.forEach((it) => { if (it.parentBlock && it.parentBlock !== hit.parentBlock) bumpBlockVer(it.parentBlock); });
  }

  function refreshObjectSlotUi(hit) {
    if (!hit || !ED) return;
    const o = hit.obj;
    if (hit.kind === 'flow-image') {
      ED.renderEpoch = (ED.renderEpoch || 1) + 1;
      repaginateAndRender(null, false);
    } else {
      const pi = getObjPageIndex(hit);
      const stack = $('#wp-stack');
      const slot = stack && stack.children[pi];
      if (slot && slot.firstElementChild) {
        const { pgW, pgH } = getPageBounds(pi);
        if (hit.kind === 'pres-image') hydrateSinglePageSlot(pi, slot);
        else renderSlotOverlayLayers(slot.firstElementChild, pi, pgW, pgH);
      }
    }
    syncModeHeader();
    syncObjBar();
    if (ED.selectedObjectId) selectEditorObject(ED.selectedObjectId, true);
  }

  function closeImageContextMenu() {
    const old = document.getElementById('wp-img-ctx');
    if (old) old.remove();
    if (ED && ED._ctxOutsideCleanup) {
      ED._ctxOutsideCleanup();
      ED._ctxOutsideCleanup = null;
    }
  }

  function openImageContextMenu(obj, anchorEl, clientX, clientY) {
    if (!ED || !obj || obj.deleted) return;
    const hit = findSelectableObject(obj.id);
    if (!hit) return;
    if (ED.selectedObjectId !== obj.id) selectEditorObject(obj.id);
    closeImageContextMenu();

    const root = $('#wp-root') || document.body;
    const pi = getObjPageIndex(hit);
    const { pgW, pgH } = getPageBounds(pi);
    const hasBorder = !!(obj.borderColor && obj.borderColor !== 'transparent' && (obj.borderWidth || 0) > 0);
    const curBCol = hasBorder ? obj.borderColor : '#2f6bff';
    const curBW = hasBorder ? Math.max(1, Math.min(12, Math.round(obj.borderWidth || 2))) : 2;
    const borderSwatches = ['#111827', '#2f6bff', '#dc2626', '#16a34a', '#f59e0b', '#7c3aed', '#ffffff'];

    const ctx = document.createElement('div');
    ctx.id = 'wp-img-ctx';
    ctx.className = 'wp-img-ctx';
    ctx.innerHTML = `
      <div class="wp-ctx-hd">
        <span>IMAGE OPTIONS · PAGE ${pi + 1}</span>
        <button type="button" class="wp-ctx-close" data-ctx="close" aria-label="Close menu">${ic('x')}</button>
      </div>
      <div class="wp-ctx-grid">
        <button type="button" class="wp-ctx-btn" data-ctx="replace">${ic('image') || ''}<span>Replace</span></button>
        <button type="button" class="wp-ctx-btn" data-ctx="dup"><span>Duplicate</span></button>
        <button type="button" class="wp-ctx-btn ${hasBorder ? 'on' : ''}" data-ctx="border-tab"><span>Border${hasBorder ? ` (${curBW}px)` : ''}</span></button>
        <button type="button" class="wp-ctx-btn ${obj.locked ? 'on' : ''}" data-ctx="lock"><span>${obj.locked ? 'Unlock' : 'Lock'}</span></button>
        <button type="button" class="wp-ctx-btn" data-ctx="front"><span>Bring to Front</span></button>
        <button type="button" class="wp-ctx-btn" data-ctx="back"><span>Send to Back</span></button>
        <button type="button" class="wp-ctx-btn" data-ctx="props"><span>Properties</span></button>
        <button type="button" class="wp-ctx-btn danger" data-ctx="del"><span>Delete</span></button>
      </div>
      <div class="wp-ctx-sub" id="wp-ctx-border-sub" style="display:none">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">
          <span style="font-size:11px;font-weight:700;color:var(--mu)">Image Border / Outline</span>
          <button type="button" class="wp-chip-sm ${hasBorder ? 'on' : ''}" id="wp-ctx-btog" data-ctx="border-toggle">${hasBorder ? 'Enabled' : 'Disabled'}</button>
        </div>
        <div class="wp-ctx-swatches">
          ${borderSwatches.map((c) => `<button type="button" class="wp-ctx-sw ${curBCol === c && hasBorder ? 'on' : ''}" data-ctx="bcol" data-v="${c}" style="background:${c}" title="${c}"></button>`).join('')}
          <input type="color" id="wp-ctx-bcol-custom" value="${/^#[0-9a-f]{6}$/i.test(curBCol) ? curBCol : '#2f6bff'}" style="width:26px;height:24px;border:0;padding:0;background:transparent;cursor:pointer" title="Custom color">
        </div>
        <div class="wp-ctx-range-row">
          <span style="font-size:11px;color:var(--mu);font-weight:700">Width</span>
          <input type="range" id="wp-ctx-bw" min="1" max="12" step="1" value="${curBW}">
          <span id="wp-ctx-bw-val" style="font-size:11px;font-weight:700;min-width:30px;text-align:right">${hasBorder ? curBW + 'px' : 'Off'}</span>
        </div>
      </div>
      <div class="wp-ctx-sub" id="wp-ctx-props-sub" style="display:none">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;font-size:11px">
          <div><span style="color:var(--mu)">Page:</span> <b>${pi + 1} / ${ED.pages.length || 1}</b></div>
          <div><span style="color:var(--mu)">Rotation:</span> <b>${Math.round(obj.angle || 0)}°</b></div>
          <div><span style="color:var(--mu)">Size:</span> <b>${Math.round(obj.width || 0)} × ${Math.round(obj.height || 0)}</b></div>
          <div><span style="color:var(--mu)">Page %:</span> <b>${Math.round(((obj.width || 0) / pgW) * 100)}% × ${Math.round(((obj.height || 0) / pgH) * 100)}%</b></div>
          <div><span style="color:var(--mu)">Pos:</span> <b>X ${Math.round(obj.x || 0)}, Y ${Math.round(obj.top || 0)}</b></div>
          <div><span style="color:var(--mu)">Status:</span> <b>${obj.locked ? 'Locked' : 'Unlocked'}</b></div>
        </div>
      </div>
    `;
    root.appendChild(ctx);

    const positionCtx = () => {
      const rootRc = root.getBoundingClientRect();
      const targetRc = anchorEl ? anchorEl.getBoundingClientRect() : null;
      const mw = ctx.offsetWidth || 268;
      const mh = ctx.offsetHeight || 190;
      let left = targetRc ? (targetRc.left + targetRc.width / 2 - mw / 2) : ((clientX || (rootRc.left + rootRc.width / 2)) - mw / 2);
      left = Math.max(rootRc.left + 8, Math.min(rootRc.right - mw - 8, left));
      let top = targetRc ? (targetRc.bottom + 10) : ((clientY || (rootRc.top + rootRc.height / 2)) + 12);
      if (top + mh > rootRc.bottom - 56) {
        const above = targetRc ? (targetRc.top - mh - 10) : (rootRc.top + 96);
        if (above >= rootRc.top + 64) top = above;
        else top = Math.max(rootRc.top + 64, rootRc.bottom - mh - 56);
      }
      ctx.style.left = Math.round(left - rootRc.left) + 'px';
      ctx.style.top = Math.round(top - rootRc.top) + 'px';
    };
    positionCtx();

    const syncCtxVisuals = () => {
      const bSub = ctx.querySelector('#wp-ctx-border-sub');
      const pSub = ctx.querySelector('#wp-ctx-props-sub');
      const bOn = !!(obj.borderColor && obj.borderColor !== 'transparent' && (obj.borderWidth || 0) > 0);
      const bw = bOn ? Math.max(1, Math.round(obj.borderWidth || 2)) : 0;
      const bBtn = ctx.querySelector('[data-ctx="border-tab"]');
      if (bBtn) {
        bBtn.classList.toggle('on', bOn || (bSub && bSub.style.display !== 'none'));
        const sp = bBtn.querySelector('span');
        if (sp) sp.textContent = bOn ? `Border (${bw}px)` : 'Border';
      }
      const bTog = ctx.querySelector('#wp-ctx-btog');
      if (bTog) {
        bTog.classList.toggle('on', bOn);
        bTog.textContent = bOn ? 'Enabled' : 'Disabled';
      }
      const bwVal = ctx.querySelector('#wp-ctx-bw-val');
      if (bwVal) bwVal.textContent = bOn ? bw + 'px' : 'Off';
      const lBtn = ctx.querySelector('[data-ctx="lock"]');
      if (lBtn) {
        lBtn.classList.toggle('on', !!obj.locked);
        const sp = lBtn.querySelector('span');
        if (sp) sp.textContent = obj.locked ? 'Unlock' : 'Lock';
      }
      ctx.querySelectorAll('.wp-ctx-sw').forEach((sw) => {
        sw.classList.toggle('on', bOn && sw.dataset.v === obj.borderColor);
      });
      if (pSub && pSub.style.display !== 'none') {
        const curPi = getObjPageIndex(hit);
        const bds = getPageBounds(curPi);
        pSub.innerHTML = `
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;font-size:11px">
            <div><span style="color:var(--mu)">Page:</span> <b>${curPi + 1} / ${ED.pages.length || 1}</b></div>
            <div><span style="color:var(--mu)">Rotation:</span> <b>${Math.round(obj.angle || 0)}°</b></div>
            <div><span style="color:var(--mu)">Size:</span> <b>${Math.round(obj.width || 0)} × ${Math.round(obj.height || 0)}</b></div>
            <div><span style="color:var(--mu)">Page %:</span> <b>${Math.round(((obj.width || 0) / bds.pgW) * 100)}% × ${Math.round(((obj.height || 0) / bds.pgH) * 100)}%</b></div>
            <div><span style="color:var(--mu)">Pos:</span> <b>X ${Math.round(obj.x || 0)}, Y ${Math.round(obj.top || 0)}</b></div>
            <div><span style="color:var(--mu)">Status:</span> <b>${obj.locked ? 'Locked' : 'Unlocked'}</b></div>
          </div>`;
      }
    };

    const runAction = (act, el) => {
      if (!ED) { closeImageContextMenu(); return; }
      if (act === 'close') { closeImageContextMenu(); return; }
      if (act === 'border-tab') {
        const bSub = ctx.querySelector('#wp-ctx-border-sub');
        const pSub = ctx.querySelector('#wp-ctx-props-sub');
        if (pSub) pSub.style.display = 'none';
        if (bSub) bSub.style.display = bSub.style.display === 'none' ? '' : 'none';
        syncCtxVisuals();
        positionCtx();
        return;
      }
      if (act === 'props') {
        const bSub = ctx.querySelector('#wp-ctx-border-sub');
        const pSub = ctx.querySelector('#wp-ctx-props-sub');
        if (bSub) bSub.style.display = 'none';
        if (pSub) pSub.style.display = pSub.style.display === 'none' ? '' : 'none';
        syncCtxVisuals();
        positionCtx();
        return;
      }
      if (act === 'border-toggle') {
        pushUndo('border');
        const bOn = !!(obj.borderColor && obj.borderColor !== 'transparent' && (obj.borderWidth || 0) > 0);
        if (bOn) {
          obj._lastBorderColor = obj.borderColor;
          obj._lastBorderWidth = obj.borderWidth;
          obj.borderColor = 'transparent';
          obj.borderWidth = 0;
        } else {
          const bwSlider = ctx.querySelector('#wp-ctx-bw');
          const cPick = ctx.querySelector('#wp-ctx-bcol-custom');
          obj.borderColor = (obj._lastBorderColor && obj._lastBorderColor !== 'transparent') ? obj._lastBorderColor : ((cPick && cPick.value) || '#2f6bff');
          obj.borderWidth = obj._lastBorderWidth || (bwSlider ? (+bwSlider.value || 2) : 2);
        }
        obj.dirty = true;
        ED.dirty = true;
        refreshObjectSlotUi(hit);
        syncCtxVisuals();
        return;
      }
      if (act === 'bcol') {
        pushUndo('border');
        const bwSlider = ctx.querySelector('#wp-ctx-bw');
        obj.borderColor = el.dataset.v;
        if (!obj.borderWidth || obj.borderWidth <= 0) obj.borderWidth = bwSlider ? (+bwSlider.value || 2) : 2;
        obj.dirty = true;
        ED.dirty = true;
        refreshObjectSlotUi(hit);
        syncCtxVisuals();
        return;
      }
      if (act === 'del') {
        closeImageContextMenu();
        triggerObjectAction('obj-del', hit);
        return;
      }
      if (act === 'replace') {
        closeImageContextMenu();
        triggerObjectAction('obj-replace', hit);
        return;
      }
      if (act === 'dup') {
        closeImageContextMenu();
        triggerObjectAction('obj-dup', hit);
        return;
      }
      if (act === 'front') {
        triggerObjectAction('obj-front', hit);
        syncCtxVisuals();
        return;
      }
      if (act === 'back') {
        triggerObjectAction('obj-back', hit);
        syncCtxVisuals();
        return;
      }
      if (act === 'lock') {
        triggerObjectAction('obj-lock-move', hit);
        syncCtxVisuals();
      }
    };

    ctx.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    ctx.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const b = ev.target.closest('[data-ctx]');
      if (b) runAction(b.dataset.ctx, b);
    });
    const bwIn = ctx.querySelector('#wp-ctx-bw');
    if (bwIn) {
      bwIn.addEventListener('input', () => {
        pushUndo('border');
        const bw = Math.max(1, Math.min(12, +bwIn.value || 2));
        if (!obj.borderColor || obj.borderColor === 'transparent') {
          const cPick = ctx.querySelector('#wp-ctx-bcol-custom');
          obj.borderColor = (obj._lastBorderColor && obj._lastBorderColor !== 'transparent') ? obj._lastBorderColor : ((cPick && cPick.value) || '#2f6bff');
        }
        obj.borderWidth = bw;
        obj.dirty = true;
        ED.dirty = true;
        refreshObjectSlotUi(hit);
        syncCtxVisuals();
      });
    }
    const bcIn = ctx.querySelector('#wp-ctx-bcol-custom');
    if (bcIn) {
      bcIn.addEventListener('input', () => {
        pushUndo('border');
        obj.borderColor = bcIn.value;
        if (!obj.borderWidth || obj.borderWidth <= 0) obj.borderWidth = +(bwIn ? bwIn.value : 2) || 2;
        obj.dirty = true;
        ED.dirty = true;
        refreshObjectSlotUi(hit);
        syncCtxVisuals();
      });
    }

    const onOutside = (ev) => {
      if (!ctx.isConnected) { closeImageContextMenu(); return; }
      if (ctx.contains(ev.target)) return;
      closeImageContextMenu();
    };
    const cleanupTm = setTimeout(() => {
      if (!ctx.isConnected) return;
      document.addEventListener('pointerdown', onOutside, true);
    }, 30);
    ED._ctxOutsideCleanup = () => {
      clearTimeout(cleanupTm);
      document.removeEventListener('pointerdown', onOutside, true);
    };
  }

  function triggerObjectAction(act, hitOverride, btnEl) {
    const hit = hitOverride || findSelectableObject(ED && ED.selectedObjectId);
    if (!hit || !ED) return;
    const o = hit.obj;
    if (act === 'obj-crop' && window.EDITOR_OBJECTS) {
      window.EDITOR_OBJECTS.openObjectCropSheet(o, () => {
        pushUndo();
        o.dirty = true;
        if (hit.parentBlock) bumpBlockVer(hit.parentBlock);
        ED.dirty = true;
        refreshObjectSlotUi(hit);
      });
      return;
    }
    if (act === 'obj-ctx-border' || act === 'obj-ctx-props') {
      const domEl = document.querySelector(`[data-oid="${CSS.escape(o.id)}"]`);
      openImageContextMenu(o, domEl);
      const subSel = act === 'obj-ctx-border' ? '#wp-ctx-border-sub' : '#wp-ctx-props-sub';
      const sub = document.querySelector(subSel);
      if (sub) {
        sub.style.display = '';
        const bBtn = document.querySelector(`#wp-img-ctx [data-ctx="${act === 'obj-ctx-border' ? 'border-tab' : 'props'}"]`);
        if (bBtn) bBtn.classList.add('on');
      }
      return;
    }
    if (act === 'obj-replace') {
      const keepPi = getObjPageIndex(hit);
      fileIn(false, 'image/*', async (fs) => {
        if (!fs[0] || !ED) return;
        const cv = document.createElement('canvas');
        try {
          const rawBuf = await fs[0].arrayBuffer();
          const bm = await createImageBitmap(new Blob([rawBuf], { type: fs[0].type || 'image/png' }), { imageOrientation: 'from-image' })
            .catch(() => createImageBitmap(new Blob([rawBuf], { type: fs[0].type || 'image/png' })));
          cv.width = bm.width; cv.height = bm.height;
          cv.getContext('2d').drawImage(bm, 0, 0);
          bm.close && bm.close();
          const useJpeg = cv.width * cv.height >= 200000 && /jpe?g/i.test(fs[0].type || '');
          const mime = useJpeg ? 'image/jpeg' : 'image/png';
          const blob = await new Promise((r) => cv.toBlob(r, mime, useJpeg ? 0.9 : undefined));
          const buf = blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array(rawBuf);
          const objUrl = URL.createObjectURL(blob || new Blob([rawBuf], { type: mime }));
          if (ED && ED._objectUrls) ED._objectUrls.push(objUrl);
          pushUndo();
          o.bytes = buf;
          o.mime = mime;
          o.objectUrl = objUrl;
          o.dataUrl = null;
          o.crop = null;
          if (o.pageIndex == null && hit.kind === 'float') o.pageIndex = keepPi;
          if (cv.width > 0 && cv.height > 0) o.aspect = cv.width / cv.height;
          o.dirty = true;
          if (hit.parentBlock) bumpBlockVer(hit.parentBlock);
          ED.dirty = true;
          jumpToPageIndex(keepPi);
          refreshObjectSlotUi(hit);
        } catch { toast('Could not replace image'); }
        finally { cv.width = cv.height = 1; }
      });
      return;
    }
    if (act === 'obj-rot' && o.locked) {
      toast('Image is locked — unlock to rotate');
      return;
    }
    pushUndo();
    if (act === 'obj-del') {
      closeImageContextMenu();
      if (hit.kind === 'pres-image') o.deleted = true;
      else hit.list.splice(hit.list.indexOf(o), 1);
      ED.selectedObjectId = null;
      ED.selectedImageId = null;
      ED._objEditSnap = null;
    } else if (act === 'obj-lock-move') {
      o.locked = !o.locked;
      toast(o.locked ? 'Image locked' : 'Image unlocked');
    } else if (act === 'obj-lock') {
      o.lockAspect = o.lockAspect === false;
    } else if (act === 'obj-rot') {
      o.angle = ((o.angle || 0) + (+(btnEl && btnEl.dataset.v) || 90) + 360) % 360;
    } else if (act === 'obj-skew') {
      const seq = [0, 8, -8, 15, -15];
      const cur = o.skewX || 0;
      o.skewX = seq[(seq.indexOf(cur) + 1) % seq.length];
    } else if (act === 'obj-fliph') {
      o.flipH = !o.flipH;
    } else if (act === 'obj-flipv') {
      o.flipV = !o.flipV;
    } else if (act === 'obj-op') {
      const seq = [1, 0.75, 0.5, 0.25];
      const cur = o.opacity != null ? o.opacity : 1;
      const idx = seq.findIndex((v) => Math.abs(v - cur) < 0.1);
      o.opacity = seq[(idx + 1) % seq.length];
    } else if (act === 'obj-front') {
      applyObjectReorder(hit, true);
    } else if (act === 'obj-back') {
      applyObjectReorder(hit, false);
    } else if (act === 'obj-col') {
      const cols = ['#2f6bff', '#16a34a', '#dc2626', '#f59e0b', '#7c3aed', '#111827'];
      o.color = cols[(cols.indexOf(o.color) + 1) % cols.length];
    } else if (act === 'obj-fill') {
      const fills = ['#ffffff', '#fef08a', '#dcfce7', '#dbeafe', 'transparent'];
      o.bgColor = fills[(fills.indexOf(o.bgColor) + 1) % fills.length];
    } else if (act === 'obj-border') {
      const bcs = ['#2f6bff', '#111827', '#dc2626', 'transparent'];
      const nxt = bcs[(bcs.indexOf(o.borderColor) + 1) % bcs.length];
      o.borderColor = nxt;
      o.borderWidth = nxt === 'transparent' ? 0 : 1.5;
    } else if (act === 'obj-dup') {
      const pi = getObjPageIndex(hit);
      const { pgW, pgH } = getPageBounds(pi);
      const list = getPageZOrderList(pi);
      const topZ = list.length ? Math.max(...list.map((it) => it.obj.zIndex || 0)) : (o.zIndex || 1);
      const copyW = o.width || 80;
      const copyH = o.height || 80;
      const offX = Math.max(0, Math.min(Math.max(0, pgW - copyW), (o.x || 0) + 18));
      const offY = Math.max(0, Math.min(Math.max(0, pgH - copyH), (o.top || 0) + 18));
      const copy = {
        ...o,
        id: uid(o.kind === 'textbox' ? 'tb' : (o.kind === 'sticker' ? 'stk' : 'im')),
        crop: o.crop ? { ...o.crop } : null,
        locked: false,
        zIndex: topZ + 1,
        dirty: true
      };
      if (hit.kind === 'pres-image') {
        if (!ED.doc.floatObjs) ED.doc.floatObjs = [];
        copy.kind = 'image';
        copy.floating = true;
        copy.pageIndex = pi;
        copy.x = offX;
        copy.top = offY;
        ED.doc.floatObjs.push(copy);
      } else if (hit.kind === 'flow-image') {
        ED.doc.blocks.splice(ED.doc.blocks.indexOf(o) + 1, 0, copy);
      } else {
        copy.pageIndex = pi;
        copy.x = offX;
        copy.top = offY;
        ED.doc.floatObjs.push(copy);
      }
      ED.selectedObjectId = copy.id;
      ED.selectedImageId = copy.id;
      ED._objEditSnap = cloneObjSnap(copy, true);
    }
    o.dirty = true;
    if (hit.parentBlock) bumpBlockVer(hit.parentBlock);
    ED.dirty = true;
    syncWordDirty();
    refreshObjectSlotUi(hit);
  }

  function syncModeHeader() {
    const hdr = $('#wp-mode-hdr');
    if (!hdr || !ED) return;
    if (ED.drawTool) {
      hdr.style.display = 'flex';
      hdr.innerHTML = `
        <button class="wp-mhdr-btn cancel" data-wp="draw-cancel" aria-label="Discard drawing">${ic('x')} Discard</button>
        <span class="wp-mhdr-lbl">DRAW · ${escapeHtml((ED.drawTool || 'pen').toUpperCase())}</span>
        <button class="wp-mhdr-btn apply" data-wp="draw-apply" aria-label="Apply and save drawing">${ic('check')} Apply</button>
      `;
      return;
    }
    const hit = ED.selectedObjectId ? findSelectableObject(ED.selectedObjectId) : null;
    if (hit && !hit.obj.deleted && hit.obj.kind !== 'textbox') {
      const lbl = hit.obj.kind === 'sticker' ? 'TRANSFORM STICKER' : 'TRANSFORM IMAGE';
      hdr.style.display = 'flex';
      hdr.innerHTML = `
        <button class="wp-mhdr-btn apply" data-wp="obj-apply">${ic('check')} Apply</button>
        <span class="wp-mhdr-lbl">${lbl}</span>
        <button class="wp-mhdr-btn cancel" data-wp="obj-cancel">${ic('x')} Cancel</button>
      `;
      return;
    }
    hdr.style.display = 'none';
    hdr.innerHTML = '';
  }

  function syncObjBarNums(o) {
    if (!o) return;
    const wIn = document.getElementById('wp-obj-w');
    const hIn = document.getElementById('wp-obj-h');
    if (wIn && document.activeElement !== wIn) wIn.value = Math.round(o.width || 80);
    if (hIn && document.activeElement !== hIn) hIn.value = Math.round(o.height || 80);
  }

  function repaintAllDrawCanvases() {
    const stack = $('#wp-stack');
    if (!stack || !ED) return;
    const ps = ED.doc.pageSetup;
    ED.pages.forEach((pLayout, pi) => {
      const slot = stack.children[pi];
      if (!slot) return;
      const drawCv = slot.querySelector('.wp-draw-cv');
      if (!drawCv) return;
      drawCv.classList.toggle('active', !!ED.drawTool);
      drawCv.style.pointerEvents = ED.drawTool ? 'auto' : 'none';
      drawCv.style.touchAction = ED.drawTool ? 'none' : 'auto';
      repaintPageDrawCanvas(drawCv, pi, pLayout.pageWidth || ps.width, pLayout.pageHeight || ps.height);
    });
  }

  function exitDrawMode(commit) {
    if (!ED) return;
    if (!commit && ED._drawSnap !== undefined) {
      ED.doc.pageDrawings = JSON.parse(JSON.stringify(ED._drawSnap || {}));
      ED.dirty = !!ED._drawDirtySnap;
    }
    ED._drawSnap = null;
    ED.drawTool = null;
    openPopover(null);
    syncModeHeader();
    repaintAllDrawCanvases();
    $('#wp-draw-btn')?.classList.remove('on');
  }

  function selectEditorObject(id, isNewInsert) {
    if (!ED) return;
    const prevId = ED.selectedObjectId;
    if (!id || (prevId && prevId !== id)) closeImageContextMenu();
    ED.selectedObjectId = id || null;
    ED.selectedImageId = id || null;
    let targetHit = null;
    if (id) {
      targetHit = findSelectableObject(id);
      if (targetHit && targetHit.obj && targetHit.obj.kind !== 'textbox') {
        if (!ED._objEditSnap || ED._objEditSnap.id !== id) {
          ED._objEditSnap = cloneObjSnap(targetHit.obj, !!isNewInsert);
        }
      } else {
        ED._objEditSnap = null;
      }
      const ae = document.activeElement;
      if (ae && ae.isContentEditable && !ae.classList.contains('wp-tb-edit')) {
        try { ae.blur(); } catch { }
      }
    } else {
      ED._objEditSnap = null;
    }
    syncModeHeader();
    syncObjBar();
    if (prevId === id && id && !isNewInsert) {
      const curDom = document.querySelector(`[data-oid="${CSS.escape(id)}"]`);
      const frame = curDom && (curDom.classList.contains('wp-img-wrap') ? curDom.querySelector('.wp-img-frame') : curDom);
      if (frame && (frame.querySelector('.wp-hdl') || (targetHit && targetHit.obj.locked && frame.querySelector('.wp-lock-badge')))) return;
    }
    // Lightweight in-place selection + handle mounting without tearing down page canvases
    document.querySelectorAll('.wp-hdl, .wp-hdl-rot, .wp-hdl-stem, .wp-lock-badge').forEach((n) => n.remove());
    let matchedInDom = false;
    document.querySelectorAll('.wp-img-wrap, .wp-pres-img, .wp-float-obj').forEach((el) => {
      const match = !!id && (el.dataset.oid === id || el.dataset.bid === id);
      el.classList.toggle('sel', match);
      if (match && targetHit && window.EDITOR_OBJECTS) {
        matchedInDom = true;
        const frame = el.classList.contains('wp-img-wrap') ? el.querySelector('.wp-img-frame') : el;
        if (frame && frame._hdlOpts) {
          window.EDITOR_OBJECTS.appendTransformHandles(frame, targetHit.obj, frame._hdlOpts);
        }
      }
    });
    if (id && !matchedInDom && targetHit) {
      const pi = getObjPageIndex(targetHit);
      const stack = $('#wp-stack');
      const slot = stack && stack.children[pi];
      if (slot && slot.firstElementChild) {
        hydrateSinglePageSlot(pi, slot);
      }
    }
  }

  function syncObjBar() {
    const bar = $('#wp-obj-bar');
    if (!bar || !ED) return;
    const hit = findSelectableObject(ED.selectedObjectId);
    if (!hit || hit.obj.deleted) {
      bar.style.display = 'none';
      bar.innerHTML = '';
      return;
    }
    const o = hit.obj;
    const isImg = hit.kind === 'pres-image' || hit.kind === 'flow-image' || o.kind === 'image';
    const isTb = o.kind === 'textbox';
    const isStk = o.kind === 'sticker';
    const lbl = isTb ? 'TEXT BOX' : (isStk ? 'STICKER' : (o.locked ? 'LOCKED' : 'IMAGE'));
    const lock = o.lockAspect !== false;
    const hasBorder = !!(o.borderColor && o.borderColor !== 'transparent' && (o.borderWidth || 0) > 0);
    const pi = getObjPageIndex(hit);
    const { pgW, pgH } = getPageBounds(pi);
    const opPct = Math.round((o.opacity != null ? o.opacity : 1) * 100);
    bar.style.display = 'flex';
    bar.innerHTML = `
      <span style="font-size:10.5px;font-weight:800;color:${o.locked ? '#f59e0b' : 'var(--ac2)'};flex:none">${lbl}</span>
      <label style="display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;color:var(--mu);flex:none">W<input class="wp-obj-num" id="wp-obj-w" type="number" min="16" max="${Math.round(pgW)}" ${o.locked ? 'disabled' : ''} value="${Math.round(o.width || 80)}"></label>
      <label style="display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;color:var(--mu);flex:none">H<input class="wp-obj-num" id="wp-obj-h" type="number" min="16" max="${Math.round(pgH)}" ${o.locked ? 'disabled' : ''} value="${Math.round(o.height || 80)}"></label>
      <button class="wp-chip-sm ${o.locked ? 'on' : ''}" data-wp="obj-lock-move" title="Lock or unlock position &amp; size">${o.locked ? 'Unlock' : 'Lock'}</button>
      <button class="wp-chip-sm ${lock ? 'on' : ''}" data-wp="obj-lock" title="Lock aspect ratio">${lock ? 'Lock Ratio' : 'Free Size'}</button>
      <button class="wp-chip-sm" data-wp="obj-rot" data-v="-90" ${o.locked ? 'disabled' : ''}>−90°</button>
      <button class="wp-chip-sm" data-wp="obj-rot" data-v="90" ${o.locked ? 'disabled' : ''}>+90°</button>
      ${isImg ? `<button class="wp-chip-sm ${hasBorder ? 'on' : ''}" data-wp="obj-ctx-border">Border</button><button class="wp-chip-sm" data-wp="obj-crop">Crop</button><button class="wp-chip-sm" data-wp="obj-fliph">Flip H</button><button class="wp-chip-sm" data-wp="obj-flipv">Flip V</button><button class="wp-chip-sm" data-wp="obj-replace">Replace</button><button class="wp-chip-sm" data-wp="obj-ctx-props">Props</button>` : ''}
      ${isStk ? `<button class="wp-chip-sm" data-wp="obj-fliph">Flip H</button><button class="wp-chip-sm" data-wp="obj-flipv">Flip V</button><button class="wp-chip-sm" data-wp="obj-col">Color</button><button class="wp-chip-sm" data-wp="obj-skew">Tilt${o.skewX ? ' (' + o.skewX + '°)' : ''}</button>` : ''}
      ${isTb ? `<button class="wp-chip-sm" data-wp="obj-fill">Fill</button><button class="wp-chip-sm" data-wp="obj-border">Border</button>` : ''}
      <button class="wp-chip-sm" data-wp="obj-op">Op ${opPct}%</button>
      <button class="wp-chip-sm" data-wp="obj-front">Front</button>
      <button class="wp-chip-sm" data-wp="obj-back">Back</button>
      <button class="wp-chip-sm" data-wp="obj-dup">Duplicate</button>
      <button class="wp-chip-sm" data-wp="obj-del" style="color:#ff6b6b">Delete</button>
    `;
  }

  function applyFormatting(patch, blockPatch, shouldFocus) {
    if (!ED) return;
    const focusAfter = shouldFocus !== false;

    // Also allow formatting selected Text Box or Sticker color directly!
    if (ED.selectedObjectId) {
      const hit = findSelectableObject(ED.selectedObjectId);
      if (hit && hit.obj.kind === 'textbox') {
        const tb = hit.obj;
        pushUndo();
        if (patch) {
          if (patch.fontFamily) tb.fontFamily = patch.fontFamily;
          if (patch.fontSize) tb.fontSize = patch.fontSize;
          if (patch.bold !== undefined) tb.bold = patch.bold;
          if (patch.italic !== undefined) tb.italic = patch.italic;
          if (patch.color) tb.color = patch.color;
        }
        if (blockPatch && blockPatch.align) tb.align = blockPatch.align;
        ED.dirty = true;
        renderDomPages();
        return;
      }
    }

    let a = captureAnchor();
    let isCollapsed = !a || (!a.wholeDoc && a.startBid === a.endBid && a.startOff === a.endOff);
    if (isCollapsed && ED._pendingBtnAnchor) {
      const pa = ED._pendingBtnAnchor;
      if (pa.wholeDoc || pa.startBid !== pa.endBid || pa.startOff !== pa.endOff) {
        a = pa;
        isCollapsed = false;
      }
    } else if (isCollapsed && ED._pendingToolbarAction && ED.lastNonCollapsedAnchor) {
      a = ED.lastNonCollapsedAnchor;
      isCollapsed = false;
    }
    ED._pendingBtnAnchor = null;
    ED._pendingToolbarAction = false;
    if (!a) return;

    isCollapsed = !a.wholeDoc && a.startBid === a.endBid && a.startOff === a.endOff;

    if (patch && isCollapsed && !blockPatch) {
      ED.pendingStyle = { ...(ED.pendingStyle || {}), ...patch };
      const loc = findBlockLocation(ED.doc.blocks, a.startBid);
      if (loc && runsText(loc.block.runs).length === 0) {
        pushUndo();
        loc.block.runs[0] = { ...loc.block.runs[0], ...patch };
        bumpLocBlock(loc);
        repaginateAndRender(a, focusAfter);
      } else {
        syncToolbarUI();
      }
      return;
    }

    pushUndo();
    const paras = a.wholeDoc
      ? findAllEditableParas(ED.doc.blocks)
      : orderedParagraphIdsBetween(a.startBid, a.endBid);

    for (const p of paras) {
      let modified = false;
      if (blockPatch) {
        modified = true;
        if (blockPatch.align !== undefined) p.align = blockPatch.align;
        if (blockPatch.lineSpacing !== undefined) p.lineSpacing = blockPatch.lineSpacing;
        if (blockPatch.spaceAfter !== undefined) p.spaceAfter = blockPatch.spaceAfter;
        if (blockPatch.indentDelta !== undefined) {
          p.indentLeft = Math.max(0, Math.min(180, (p.indentLeft || 0) + blockPatch.indentDelta));
        }
        if (blockPatch.toggleList) {
          const want = blockPatch.toggleList;
          if (p.list && p.list.type === want) {
            p.list = null;
            p.indentLeft = Math.max(0, (p.indentLeft || 0) - 18);
            p.indentFirst = 0;
          } else {
            if (!p.list) p.indentLeft = (p.indentLeft || 0) + 18;
            p.indentFirst = -14;
            p.list = { type: want, marker: want === 'bullet' ? '•' : '1.', level: 0, index: 1 };
          }
        }
      }
      if (patch && !isCollapsed) {
        const len = runsText(p.runs).length;
        const s0 = p.id === a.startBid && !a.wholeDoc
          ? (a.startBid === a.endBid ? Math.min(a.startOff, a.endOff) : a.startOff)
          : 0;
        const s1 = p.id === a.endBid && !a.wholeDoc
          ? (a.startBid === a.endBid ? Math.max(a.startOff, a.endOff) : a.endOff)
          : len;
        if (s1 > s0) {
          p.runs = applyStyleToRunRange(p.runs, s0, s1, patch);
          modified = true;
        }
      }
      if (modified) {
        const mLoc = findBlockLocation(ED.doc.blocks, p.id);
        if (mLoc) bumpLocBlock(mLoc);
        else bumpBlockVer(p);
        if (!ED._lastDirtyBid) ED._lastDirtyBid = p.id;
        if (p._dirty !== undefined || findBlockLocation(ED.doc.blocks, p.id)?.isOverlay) p._dirty = true;
      }
    }

    repaginateAndRender(a, focusAfter);
    for (const p of paras) {
      if (p && p.isOcr && p._dirty && !p._patchDataUrl) {
        const el = document.querySelector(`.wp-p[data-bid="${CSS.escape(p.id)}"]`);
        if (el) reconstructLocalBgPatch(p, el);
      }
    }
  }

  function insertTextAtCursor(text, styleOverride) {
    if (!ED) return;
    let a = captureAnchor();
    let pushed = false;
    if (!a) {
      let first = findAllEditableParas(ED.doc.blocks)[0];
      if (!first) {
        pushUndo('type');
        pushed = true;
        const pp = ED.doc.blocks.find((b) => b && b.kind === 'preserved-page');
        if (pp) {
          if (!Array.isArray(pp.overlays)) pp.overlays = [];
          first = {
            id: uid('ov'), kind: 'paragraph', headingLevel: 0, isOverlay: true, _dirty: true,
            x: 54, yTop: 64, boxWidth: Math.max(140, (pp.pageWidth || 595) - 108),
            align: 'left', indentLeft: 0, indentFirst: 0, indentRight: 0,
            spaceBefore: 0, spaceAfter: 0, lineSpacing: 1.15, list: null,
            runs: [defaultRun({ fontSize: 12 })]
          };
          pp.overlays.push(first);
          pp._ver = (pp._ver || 0) + 1;
        } else {
          first = {
            id: uid('p'), kind: 'paragraph', headingLevel: 0,
            align: 'left', indentLeft: 0, indentFirst: 0, indentRight: 0,
            spaceBefore: 0, spaceAfter: 6, lineSpacing: 1.2, list: null,
            runs: [defaultRun({ fontSize: 12 })]
          };
          ED.doc.blocks.push(first);
        }
      }
      a = { wholeDoc: false, startBid: first.id, startOff: 0, endBid: first.id, endOff: 0 };
    }
    if (!pushed) pushUndo('type');
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    const baseLoc = findBlockLocation(ED.doc.blocks, a.startBid);
    const refRun = baseLoc ? getRunAtOffset(baseLoc.block.runs, a.startOff) : defaultRun();
    const runStyle = { ...refRun, ...(ED.pendingStyle || {}), ...(styleOverride || {}) };

    if (lines.length === 1) {
      const ins = [{ ...runStyle, text: lines[0] }];
      const nextA = handleSelectionDeleteOrReplace(a, ins);
      ED.pendingStyle = null;
      ED.wholeDocSelected = false;
      ED._lastDirtyBid = nextA ? nextA.startBid : null;
      repaginateAndRender(nextA, true);
      return;
    }

    // Multi-line paste -> split into paragraphs cleanly
    let curA = handleSelectionDeleteOrReplace(a, [{ ...runStyle, text: lines[0] }]);
    let loc = findBlockLocation(ED.doc.blocks, curA.startBid);
    if (!loc) return;
    const [left, right] = splitRunsAt(loc.block.runs, curA.startOff);
    loc.block.runs = left.length ? left : [defaultRun(runStyle)];
    bumpLocBlock(loc);
    let lastPara = loc.block;
    const stepPt = (runStyle.fontSize || 11) * (loc.block.lineSpacing || 1.15);
    for (let li = 1; li < lines.length; li++) {
      const isLast = li === lines.length - 1;
      const runs = isLast ? mergeRuns([{ ...runStyle, text: lines[li] }, ...right]) : [{ ...runStyle, text: lines[li] }];
      const nextRuns = runs.length ? runs : [defaultRun(runStyle)];
      const np = loc.isOverlay
        ? makeShiftedOverlayPara(loc.block, stepPt * li, nextRuns)
        : {
          id: uid('p'), kind: 'paragraph', headingLevel: 0,
          align: loc.block.align || 'left', indentLeft: loc.block.indentLeft || 0,
          indentFirst: loc.block.indentFirst || 0, indentRight: loc.block.indentRight || 0,
          spaceBefore: 0, spaceAfter: loc.block.spaceAfter ?? 6, lineSpacing: loc.block.lineSpacing || 1.2,
          list: null, isOcr: loc.block.isOcr,
          runs: nextRuns
        };
      loc.parentList.splice(loc.index + li, 0, np);
      lastPara = np;
    }
    const endOff = lines[lines.length - 1].length;
    ED.pendingStyle = null;
    ED.wholeDocSelected = false;
    repaginateAndRender({ startBid: lastPara.id, startOff: endOff, endBid: lastPara.id, endOff }, true);
  }

  function syncToolbarUI() {
    if (!ED) return;
    const st = inspectSelectionFormatting();
    const famSel = $('#wp-fam');
    if (famSel) {
      famSel.querySelectorAll('option[data-dyn="1"]').forEach((o) => o.remove());
      const origClean = (st.origFontName && st.origFontName !== 'mixed')
        ? String(st.origFontName).replace(/^[A-Z]{6}\+/, '').trim()
        : '';
      const subName = st.fontFamily === 'mixed' ? 'mixed' : st.fontFamily;
      if (origClean && !st.fontModified && subName !== 'mixed' && origClean.toLowerCase() !== subName.toLowerCase()) {
        const dyn = document.createElement('option');
        dyn.dataset.dyn = '1';
        dyn.value = subName;
        dyn.textContent = `${origClean.slice(0, 16)} → ${subName}`;
        dyn.title = `Detected PDF font: ${origClean} (preview/substitute: ${subName})`;
        famSel.insertBefore(dyn, famSel.firstElementChild?.nextSibling || null);
        famSel.value = subName;
        famSel.selectedIndex = [...famSel.options].indexOf(dyn);
        famSel.title = dyn.title;
      } else {
        famSel.value = st.fontFamily === 'mixed' ? '__mixed__' : st.fontFamily;
        famSel.title = subName === 'mixed' ? 'Mixed fonts' : subName;
      }
    }
    const szSel = $('#wp-sz');
    if (szSel) {
      if (st.fontSize === 'mixed') szSel.value = '__mixed__';
      else {
        const val = String(Math.round(st.fontSize * 10) / 10);
        if (![...szSel.options].some((o) => o.value === val)) {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = val;
          szSel.appendChild(opt);
        }
        szSel.value = val;
      }
    }

    const setState = (id, v) => {
      const btn = $(id);
      if (!btn) return;
      btn.classList.toggle('on', v === true);
      btn.classList.toggle('mix', v === 'mixed');
    };
    setState('#wp-b', st.bold);
    setState('#wp-i', st.italic);
    setState('#wp-u', st.underline);
    setState('#wp-s', st.strikethrough);

    const colBar = $('#wp-col-bar');
    if (colBar) colBar.style.background = st.color === 'mixed' ? 'linear-gradient(90deg,#f00,#0f0,#00f)' : st.color;
    const hlBar = $('#wp-hl-bar');
    if (hlBar) hlBar.style.background = st.highlight === 'mixed' ? 'linear-gradient(90deg,#fef08a,#bae6fd)' : (st.highlight || 'transparent');

    for (const al of ['left', 'center', 'right', 'justify']) {
      setState('#wp-al-' + al, st.align === al);
    }
    setState('#wp-ul', st.listType === 'bullet');
    setState('#wp-ol', st.listType === 'number');
  }

  function openPopover(mode, keepOpen) {
    if (!ED) return;
    if (!mode) {
      ED._popStack = [];
      ED.popover = null;
    } else if (keepOpen) {
      ED.popover = mode;
    } else if (ED.popover === mode) {
      ED._popStack = [];
      ED.popover = null;
    } else {
      if (ED.popover === 'insert' && (mode === 'sticker' || mode === 'draw')) {
        ED._popStack = ED._popStack || [];
        ED._popStack.push('insert');
      } else if (!ED._popStack) {
        ED._popStack = [];
      }
      ED.popover = mode;
    }
    const pop = $('#wp-pop');
    if (!pop) return;
    if (!ED.popover) { pop.style.display = 'none'; pop.innerHTML = ''; return; }
    const st = inspectSelectionFormatting();
    pop.style.display = 'flex';
    if (ED.popover === 'color') {
      pop.innerHTML = `<span style="font-size:11px;font-weight:800;color:var(--mu);margin-right:4px">TEXT</span>` +
        QUICK_COLORS.map((c) => `<span class="wp-dot ${st.color === c ? 'on' : ''}" data-wp="setcol" data-v="${c}" style="background:${c}"></span>`).join('') +
        `<input type="color" id="wp-col-pick" value="${st.color === 'mixed' ? '#000000' : st.color}" style="width:32px;height:28px;padding:0;border-radius:8px">`;
    } else if (ED.popover === 'hl') {
      pop.innerHTML = `<span style="font-size:11px;font-weight:800;color:var(--mu);margin-right:4px">HIGHLIGHT</span>` +
        HIGHLIGHT_COLORS.map((c) => `<span class="wp-dot ${st.highlight === c ? 'on' : ''}" data-wp="sethl" data-v="${c || ''}" style="background:${c || 'transparent'}">${c ? '' : '✕'}</span>`).join('');
    } else if (ED.popover === 'layout') {
      const ps = ED.doc.pageSetup;
      const curLS = st.lineSpacing === 'mixed' ? 1.2 : st.lineSpacing;
      pop.innerHTML = `
        <span style="font-size:10.5px;font-weight:800;color:var(--mu)">LINE</span>
        ${[1.0, 1.15, 1.3, 1.5, 2.0].map((v) => `<button class="wp-chip-sm ${Math.abs(curLS - v) < 0.05 ? 'on' : ''}" data-wp="linesp" data-v="${v}">${v}×</button>`).join('')}
        <span class="wp-sep"></span>
        <button class="wp-chip-sm" data-wp="ind" data-v="-16">← Indent</button>
        <button class="wp-chip-sm" data-wp="ind" data-v="16">Indent →</button>
        <span class="wp-sep"></span>
        <span style="font-size:10.5px;font-weight:800;color:var(--mu)">MARGINS</span>
        ${[['Narrow', 28], ['Normal', 54], ['Wide', 78]].map(([lbl, m]) => `<button class="wp-chip-sm ${Math.abs(ps.margins.left - m) < 6 ? 'on' : ''}" data-wp="margin" data-v="${m}">${lbl}</button>`).join('')}
      `;
    } else if (ED.popover === 'insert') {
      pop.innerHTML = `
        <button class="wp-chip-sm" data-wp="ins-tb">Text Box</button>
        <button class="wp-chip-sm" data-wp="pop" data-m="sticker">Stickers</button>
        <button class="wp-chip-sm" data-wp="pop" data-m="draw">Draw</button>
        <button class="wp-chip-sm" data-wp="ins-img">Image</button>
        <button class="wp-chip-sm" data-wp="pages-mgr">Pages</button>
        <button class="wp-chip-sm" data-wp="ins-tbl">Table (3×3)</button>
        <button class="wp-chip-sm" data-wp="ins-pb">Page Break</button>
        <button class="wp-chip-sm" data-wp="ins-hr">Divider Line</button>
        <span class="wp-sep"></span>
        <button class="wp-chip-sm" data-wp="sel-all">Select All</button>
        <button class="wp-chip-sm" data-wp="copy">Copy</button>
        <button class="wp-chip-sm" data-wp="cut">Cut</button>
        <button class="wp-chip-sm" data-wp="paste">Paste</button>
      `;
    } else if (ED.popover === 'sticker') {
      const list = (window.EDITOR_OBJECTS && window.EDITOR_OBJECTS.STICKERS) || [];
      const curCol = ED.stickerColor || '#2f6bff';
      pop.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;width:100%;margin-bottom:4px">
          <span style="font-size:10.5px;font-weight:800;color:var(--mu);margin-right:auto">STICKERS &amp; SHAPES</span>
          ${['#2f6bff', '#16a34a', '#dc2626', '#f59e0b', '#7c3aed', '#111827'].map((c) => `<span class="wp-dot ${curCol === c ? 'on' : ''}" data-wp="stk-col" data-v="${c}" style="background:${c}"></span>`).join('')}
        </div>
        <div class="wp-stk-grid">
          ${list.map((s) => `<button class="wp-stk-btn" data-wp="ins-stk" data-v="${s.id}" title="${escapeHtml(s.label)}">${s.svg(curCol)}</button>`).join('')}
        </div>
      `;
    } else if (ED.popover === 'draw') {
      const enteringDraw = !ED.drawTool;
      if (enteringDraw) {
        ED._drawSnap = JSON.parse(JSON.stringify(ED.doc.pageDrawings || {}));
        ED._drawDirtySnap = !!ED.dirty;
        ED.drawTool = 'pen';
      }
      const dt = ED.drawTool || 'pen';
      const dc = ED.drawColor || '#e11d48';
      const ds = ED.drawSize || 3;
      const tools = [['pen', 'Pen'], ['hl', 'Highlight'], ['eraser', 'Eraser'], ['line', 'Line'], ['arrow', 'Arrow'], ['rect', 'Box'], ['circle', 'Circle']];
      pop.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;width:100%">
          ${tools.map(([id, lbl]) => `<button class="wp-chip-sm ${dt === id ? 'on' : ''}" data-wp="dtool" data-v="${id}">${lbl}</button>`).join('')}
          <span class="wp-sep"></span>
          ${['#e11d48', '#2f6bff', '#16a34a', '#f59e0b', '#111827', '#ffffff'].map((c) => `<span class="wp-dot ${dc === c ? 'on' : ''}" data-wp="dcol" data-v="${c}" style="background:${c}"></span>`).join('')}
          <span class="wp-sep"></span>
          ${[2, 4, 8].map((sz) => `<button class="wp-chip-sm ${ds === sz ? 'on' : ''}" data-wp="dsz" data-v="${sz}">${sz}px</button>`).join('')}
          <button class="wp-chip-sm" data-wp="dclear">Clear Page</button>
        </div>
      `;
      syncModeHeader();
      if (enteringDraw) repaintAllDrawCanvases();
    }
  }

  function renderEditorShell(container) {
    ensureEditorStyles();
    const d = ED.doc;
    const sizes = [8, 9, 10, 10.5, 11, 12, 13, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48, 64];

    container.innerHTML = `
      <div class="wp-root" id="wp-root">
        <div class="wp-top">
          <button class="rd" data-a="back" title="Back">${ic('back')}</button>
          <div class="wp-title">
            <b>${escapeHtml(d.sourceName)}</b>
            <span>
              <span id="wp-sub-pages">${d.originalPageCount || 1} page</span>
            </span>
          </div>
          <button class="rd" data-wp="undo" title="Undo">${ic('undo')}</button>
          <button class="rd" data-wp="redo" title="Redo">${ic('redo')}</button>
          <button class="wp-save-btn" data-wp="save">Save</button>
        </div>
        <div class="wp-subbar" id="wp-subbar">
          <button type="button" class="wp-pg-pill" id="wp-pg-pill" data-wp="goto-page" title="Jump to page">Page 1 / 1</button>
          <button class="wp-chip-sm" data-wp="pages-mgr" title="Add or delete pages">Pages</button>
          <button class="wp-chip-sm" data-wp="switchpdf" title="Open another PDF">Open PDF</button>
          <div class="wp-zoom">
            <button data-wp="zout" title="Zoom out">−</button>
            <b id="wp-zv">100%</b>
            <button data-wp="zin" title="Zoom in">+</button>
            <button class="on" id="wp-zfit" data-wp="zfit" title="Fit width">Fit</button>
            <button id="wp-zpage" data-wp="zpage" title="Fit page">Page</button>
            <button id="wp-z100" data-wp="z100" title="Actual size 100%">1:1</button>
          </div>
        </div>
        <div id="wp-mode-hdr" class="wp-mode-hdr"></div>
        <div class="wp-vp" id="wp-vp">
          <div class="wp-stack" id="wp-stack"></div>
        </div>
        <div id="wp-obj-bar" class="wp-obj-bar"></div>
        <div class="wp-bar-wrap" id="wp-toolbar">
          <div class="wp-pop" id="wp-pop" style="display:none"></div>
          <div class="wp-bar">
            <select class="wp-sel" id="wp-fam" title="Font family" style="max-width:116px">
              <option value="__mixed__" hidden>Mixed</option>
              ${FAMILIES.map((f) => `<option value="${f}">${f}</option>`).join('')}
            </select>
            <button class="wp-btn" data-wp="szd" data-d="-1" title="Decrease font size">A−</button>
            <select class="wp-sel" id="wp-sz" title="Font size" style="min-width:54px">
              <option value="__mixed__" hidden>—</option>
              ${sizes.map((s) => `<option value="${s}">${s}</option>`).join('')}
            </select>
            <button class="wp-btn" data-wp="szd" data-d="1" title="Increase font size">A+</button>
            <span class="wp-sep"></span>
            <button class="wp-btn" id="wp-b" data-wp="fmt" data-k="bold" title="Bold"><b>B</b></button>
            <button class="wp-btn" id="wp-i" data-wp="fmt" data-k="italic" title="Italic"><i style="font-family:serif">I</i></button>
            <button class="wp-btn" id="wp-u" data-wp="fmt" data-k="underline" title="Underline"><u>U</u></button>
            <button class="wp-btn" id="wp-s" data-wp="fmt" data-k="strikethrough" title="Strikethrough"><s>S</s></button>
            <span class="wp-sep"></span>
            <button class="wp-btn" data-wp="pop" data-m="color" title="Text color"><span style="font-weight:800">A</span><i class="wp-cswatch" id="wp-col-bar" style="background:#000"></i></button>
            <button class="wp-btn" data-wp="pop" data-m="hl" title="Text highlight"><span style="font-size:12px">HL</span><i class="wp-cswatch" id="wp-hl-bar" style="background:transparent"></i></button>
            <span class="wp-sep"></span>
            <button class="wp-btn" id="wp-al-left" data-wp="align" data-v="left" title="Align left">${ic('alignL')}</button>
            <button class="wp-btn" id="wp-al-center" data-wp="align" data-v="center" title="Align center">${ic('alignC')}</button>
            <button class="wp-btn" id="wp-al-right" data-wp="align" data-v="right" title="Align right">${ic('alignR')}</button>
            <button class="wp-btn" id="wp-al-justify" data-wp="align" data-v="justify" title="Justify">${ic('alignJ')}</button>
            <span class="wp-sep"></span>
            <button class="wp-btn" id="wp-ul" data-wp="list" data-v="bullet" title="Bullets">${ic('bullets')}</button>
            <button class="wp-btn" id="wp-ol" data-wp="list" data-v="number" title="Numbering">${ic('numlist')}</button>
            <span class="wp-sep"></span>
            <button class="wp-btn" id="wp-draw-btn" data-wp="pop" data-m="draw" title="Draw &amp; Annotate">${ic('drawPen')}</button>
            <button class="wp-btn" data-wp="pop" data-m="layout" title="Spacing & Margins">${ic('spacing')}</button>
            <button class="wp-btn" data-wp="pop" data-m="insert" title="Insert Text Box, Stickers, Image">${ic('plus')}</button>
          </div>
        </div>
      </div>
      <div class="wp-measure" id="wp-measure"></div>
    `;
  }

  function wireEditorEvents() {
    const vp = $('#wp-vp');
    if (!vp || vp.dataset.wpWired === '1') return;
    vp.dataset.wpWired = '1';

    let scrollRaf = 0;
    let lastCtxScrollTop = vp.scrollTop || 0;
    const onVpScroll = () => {
      if (!ED) return;
      if (Math.abs((vp.scrollTop || 0) - lastCtxScrollTop) > 4) {
        lastCtxScrollTop = vp.scrollTop || 0;
        if (document.getElementById('wp-img-ctx')) closeImageContextMenu();
      }
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        if (ED) syncVirtualizedPages();
      });
    };
    vp.addEventListener('scroll', onVpScroll, { passive: true });
    ED._cleanups.push(() => { if (scrollRaf) cancelAnimationFrame(scrollRaf); });

    const rootEl = $('#wp-root') || vp.parentElement;
    const wpModel = syncWpScrollModel();
    if (rootEl && wpModel && window.PP_UI && PP_UI.createScrollPill) {
      if (ED._scrub && ED._scrub.destroy) try { ED._scrub.destroy(); } catch {}
      ED._scrub = PP_UI.createScrollPill(rootEl, {
        scrollEl: vp,
        barEl: rootEl,
        model: wpModel,
        viewerName: 'PDF-EDIT',
        checkTitle: true,
        showBubble: false,
        getZoom: () => ED ? (ED.scale || 1) : 1,
        initialLabel: `1 / ${Math.max(1, ED.pages.length)}`,
        formatLabel: (idx, tot) => `${idx + 1} / ${tot}`,
        getTitleText: () => $('#wp-pg-pill')?.textContent || '',
        onFrameIndex: (idx) => {
          if (!ED) return;
          if (ED._pinnedJumpPi == null) updatePageCounter(idx + 1);
          syncVirtualizedPages();
        },
        onStep: (delta) => {
          if (!ED) return;
          jumpToPageIndex((ED.curPage || 1) - 1 + delta);
        }
      });
      ED._cleanups.push(() => {
        if (ED && ED._scrub && ED._scrub.destroy) try { ED._scrub.destroy(); } catch {}
        if (ED) ED._scrub = null;
      });
    }

    // Keep caret / selection alive when pressing toolbar buttons (mouse + touch Android WebView)
    const tb = $('#wp-toolbar');
    const preserveSelDown = (e) => {
      ED._pendingBtnAnchor = captureAnchor();
      ED._pendingToolbarAction = true;
      if (!e.target.closest('select,input')) {
        e.preventDefault();
      } else {
        ED.savedAnchorBeforeSelect = ED._pendingBtnAnchor;
      }
    };
    tb.addEventListener('pointerdown', preserveSelDown, true);
    tb.addEventListener('mousedown', (e) => {
      if (!e.target.closest('select,input')) e.preventDefault();
      else if (!ED.savedAnchorBeforeSelect) ED.savedAnchorBeforeSelect = captureAnchor();
    });

    // Live input inside any page
    const captureInputRefRun = (targetEl) => {
      try {
        const a = captureAnchor();
        if (a && a.startBid) {
          const loc = findBlockLocation(ED.doc.blocks, a.startBid);
          if (loc) {
            ED._activeInputRefRun = getRunAtOffset(loc.block.runs, a.startOff);
            const pEl = targetEl && targetEl.closest ? targetEl.closest('.wp-p') : null;
            if (pEl) {
              const ovW = pEl.closest('.wp-ov-wrap');
              if (ovW) ovW.classList.remove('ocr-idle');
            }
            return;
          }
        }
      } catch { }
      ED._activeInputRefRun = null;
    };
    vp.addEventListener('compositionstart', (e) => {
      if (!ED) return;
      ED.composing = true;
      captureInputRefRun(e.target);
    });
    vp.addEventListener('compositionend', (e) => {
      if (!ED) return;
      ED.composing = false;
      const pEl = (window.getSelection()?.anchorNode?.parentElement)?.closest('.wp-p') || (e.target && e.target.closest && e.target.closest('.wp-p'));
      if (pEl && pEl.dataset.bid) {
        pushUndo('type');
        const anchor = captureAnchor();
        ED._inNativeInput = true;
        try {
          syncSingleParagraphFromDom(pEl, ED._activeInputRefRun);
          repaginateAndRender(anchor, true);
        } finally {
          ED._inNativeInput = false;
          ED._activeInputRefRun = null;
        }
      } else {
        ED._activeInputRefRun = null;
      }
    });

    vp.addEventListener('beforeinput', (e) => {
      if (!ED || ED.composing || e.isComposing || e.inputType === 'insertCompositionText') return;
      captureInputRefRun(e.target);
      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
        e.preventDefault();
        handleEnterKey();
        return;
      }
      if (e.inputType === 'insertText' && ED.pendingStyle && e.data != null) {
        e.preventDefault();
        insertTextAtCursor(e.data, ED.pendingStyle);
        return;
      }
      if (e.inputType === 'deleteContentBackward') {
        if (handleBackspaceOrDelete(false)) e.preventDefault();
        return;
      }
      if (e.inputType === 'deleteContentForward') {
        if (handleBackspaceOrDelete(true)) e.preventDefault();
        return;
      }
    });

    vp.addEventListener('input', (e) => {
      if (!ED || ED.composing || e.isComposing || e.inputType === 'insertCompositionText') return;
      const body = e.target.closest('.wp-body');
      if (!body) return;
      pushUndo('type');
      const anchor = captureAnchor();
      const selNode = window.getSelection()?.anchorNode;
      const selEl = selNode && (selNode.nodeType === 3 ? selNode.parentElement : selNode);
      const pEl = (selEl && selEl.closest && selEl.closest('.wp-p')) || (anchor && anchor.startBid ? body.querySelector(`.wp-p[data-bid="${CSS.escape(anchor.startBid)}"]`) : null);
      ED._inNativeInput = true;
      try {
        if (pEl && pEl.dataset.bid) {
          syncSingleParagraphFromDom(pEl, ED._activeInputRefRun);
        } else {
          syncBodyDomToDoc(body);
        }
        repaginateAndRender(anchor, true);
      } finally {
        ED._inNativeInput = false;
        ED._activeInputRefRun = null;
      }
    });

    vp.addEventListener('keydown', (e) => {
      if (!ED) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAllDocument();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleEnterKey();
      } else if (e.key === 'Backspace') {
        if (handleBackspaceOrDelete(false)) e.preventDefault();
      } else if (e.key === 'Delete') {
        if (handleBackspaceOrDelete(true)) e.preventDefault();
      }
    });

    vp.addEventListener('paste', (e) => {
      if (!ED) return;
      e.preventDefault();
      const txt = (e.clipboardData && e.clipboardData.getData('text/plain')) || '';
      if (txt) insertTextAtCursor(txt);
    });

    vp.addEventListener('copy', (e) => {
      if (!ED || !ED.wholeDocSelected) return;
      e.preventDefault();
      const fullText = findAllEditableParas(ED.doc.blocks).map((p) => runsText(p.runs)).join('\n');
      e.clipboardData && e.clipboardData.setData('text/plain', fullText);
    });

    vp.addEventListener('cut', (e) => {
      if (!ED || !ED.wholeDocSelected) return;
      e.preventDefault();
      const fullText = findAllEditableParas(ED.doc.blocks).map((p) => runsText(p.runs)).join('\n');
      e.clipboardData && e.clipboardData.setData('text/plain', fullText);
      handleBackspaceOrDelete(false);
    });

    // Clear whole-doc highlight and object selection when tapping text; track 2-finger GPU pinch-zoom & accurate tap-to-caret
    window.WP_PTR = window.WP_PTR || new Map();
    const PTR = window.WP_PTR;
    let pinchBaseDist = 0, pinchBaseScale = 1, pinchActive = false, touchPinching = false;
    let pinchAnchorX = 0, pinchAnchorY = 0, pinchBaseStackLeft = 0, pinchBaseStackTop = 0, pinchCurFx = 0, pinchCurFy = 0;
    let lastTapTs = 0, lastTapX = 0, lastTapY = 0;
    let downSingle = null, longPressTm = 0, longPressFired = false;

    const getMaxScale = () => Math.max(4.0, +(computeFitScale() * 4.2).toFixed(3));
    let zoomRaf = 0, pendingZoomScale = null, zoomCommitTimer = 0;
    const applyZoomLive = (nextScale, fx, fy) => {
      const fit = computeFitScale();
      pendingZoomScale = Math.min(getMaxScale(), Math.max(0.22, +nextScale.toFixed(3)));
      if (fx != null) pinchCurFx = fx;
      if (fy != null) pinchCurFy = fy;
      if (zoomRaf) return;
      zoomRaf = requestAnimationFrame(() => {
        zoomRaf = 0;
        if (!ED || pendingZoomScale == null) return;
        const sc = pendingZoomScale;
        pendingZoomScale = null;
        ED.scale = sc;
        const zv = $('#wp-zv');
        if (zv) zv.textContent = Math.round((sc / fit) * 100) + '%';
        const stack = $('#wp-stack');
        if (stack) {
          if (pinchActive && pinchBaseScale > 0) {
            const relS = sc / pinchBaseScale;
            const tx = (pinchCurFx - pinchAnchorX * relS) - pinchBaseStackLeft;
            const ty = (pinchCurFy - pinchAnchorY * relS) - pinchBaseStackTop;
            stack.style.transformOrigin = '0 0';
            stack.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${relS.toFixed(4)})`;
          } else {
            stack.style.transform = '';
          }
        }
      });
    };

    const commitPinchZoom = () => {
      if (!ED || pinchActive) return;
      const stack = $('#wp-stack');
      const relS = pinchBaseScale > 0 ? (ED.scale / pinchBaseScale) : 1;
      const wantedLeft = pinchAnchorX * relS - (pinchCurFx - (vp.getBoundingClientRect().left + 8));
      const wantedTop = pinchAnchorY * relS - (pinchCurFy - (vp.getBoundingClientRect().top + 12));
      if (stack) stack.style.transform = '';
      renderDomPages();
      if (vp) {
        const maxX = Math.max(0, (vp.scrollWidth || 0) - (vp.clientWidth || 0));
        const maxY = Math.max(0, (vp.scrollHeight || 0) - (vp.clientHeight || 0));
        if (isFinite(wantedLeft)) vp.scrollLeft = Math.max(0, Math.min(maxX, wantedLeft));
        if (isFinite(wantedTop)) vp.scrollTop = Math.max(0, Math.min(maxY, wantedTop));
      }
      if (ED.lastAnchor) restoreAnchor(ED.lastAnchor, false);
    };

    const findNearestCaretInPara = (pEl, clientX, clientY) => {
      const walker = document.createTreeWalker(pEl, NodeFilter.SHOW_TEXT, null);
      const tNodes = [];
      let tn;
      while ((tn = walker.nextNode())) {
        if (tn.parentElement && tn.parentElement.classList.contains('wp-marker')) continue;
        if (tn.textContent && tn.textContent.length) tNodes.push(tn);
      }
      if (!tNodes.length) return { node: pEl, offset: 0 };
      const rng = document.createRange();
      // Score each candidate position quickly using per-node bounds then binary search inside matching text node
      let bestNode = tNodes[tNodes.length - 1];
      let bestDist = Infinity;
      for (const n of tNodes) {
        rng.selectNodeContents(n);
        const rects = rng.getClientRects();
        for (const r of rects) {
          const dx = clientX < r.left ? (r.left - clientX) : (clientX > r.right ? (clientX - r.right) : 0);
          const dy = clientY < r.top ? (r.top - clientY) : (clientY > r.bottom ? (clientY - r.bottom) : 0);
          const d = dx * dx + dy * dy * 9;
          if (d < bestDist) { bestDist = d; bestNode = n; }
        }
      }
      const len = bestNode.textContent.length;
      // Find character range whose rect center is closest to clientX along the matching line
      let lo = 0, hi = len;
      let bestOff = 0, bestCharScore = Infinity;
      // Binary search X when single line, or scan small step then refine for wrapped multi-line node
      for (let i = 0; i <= len; i++) {
        if (len > 48 && i > 0 && i < len && (i % 4 !== 0)) continue;
        try {
          rng.setStart(bestNode, i);
          rng.setEnd(bestNode, Math.min(len, i + (i < len ? 1 : 0)));
          if (i === len && len > 0) rng.setStart(bestNode, len - 1);
          const rr = rng.getBoundingClientRect();
          const cx = i === len ? rr.right : rr.left;
          const cy = (rr.top + rr.bottom) * 0.5;
          const sc = Math.hypot(clientX - cx, (clientY - cy) * 3);
          if (sc < bestCharScore) { bestCharScore = sc; bestOff = i; }
        } catch { }
      }
      if (len > 48) {
        const w0 = Math.max(0, bestOff - 5), w1 = Math.min(len, bestOff + 5);
        for (let i = w0; i <= w1; i++) {
          try {
            rng.setStart(bestNode, i);
            rng.setEnd(bestNode, Math.min(len, i + (i < len ? 1 : 0)));
            if (i === len && len > 0) rng.setStart(bestNode, len - 1);
            const rr = rng.getBoundingClientRect();
            const cx = i === len ? rr.right : rr.left;
            const cy = (rr.top + rr.bottom) * 0.5;
            const sc = Math.hypot(clientX - cx, (clientY - cy) * 3);
            if (sc < bestCharScore) { bestCharScore = sc; bestOff = i; }
          } catch { }
        }
      }
      return { node: bestNode, offset: bestOff };
    };

    const placeCaretAtPoint = (clientX, clientY, selectWord = false) => {
      if (!ED) return false;
      const sc = Math.max(0.25, ED.scale || 1);
      let hitEl = null;
      try { hitEl = document.elementFromPoint(clientX, clientY); } catch { }
      let pEl = hitEl && hitEl.closest ? hitEl.closest('.wp-p') : null;
      let body = (hitEl && hitEl.closest ? hitEl.closest('.wp-body') : null) || (pEl && pEl.closest('.wp-body'));
      if (!body) {
        const bodies = [...vp.querySelectorAll('.wp-body')];
        const bodyPad = Math.max(18, Math.round(16 * sc));
        for (const b of bodies) {
          const rc = b.getBoundingClientRect();
          if (clientX >= rc.left - bodyPad && clientX <= rc.right + bodyPad && clientY >= rc.top - bodyPad && clientY <= rc.bottom + bodyPad) {
            body = b; break;
          }
        }
      }
      if (!body) return false;
      const isPresBody = body.dataset.bodyPres === '1';
      // Prefer paragraph inside tapped table cell when tapping cell padding
      const hitCell = !pEl && hitEl && hitEl.closest ? hitEl.closest('td,th') : null;
      const searchScope = (hitCell && body.contains(hitCell) && hitCell.querySelector('.wp-p')) ? hitCell : body;
      if (!pEl || isPresBody || hitCell) {
        // Screen-space containment-first + line-rect hit test accurate at ANY zoom & scroll position
        const ps = [...searchScope.querySelectorAll('.wp-p')];
        let bestP = pEl || null;
        let bestContains = false;
        let bestScore = Infinity;
        let bestArea = Infinity;
        const maxHitDist = isPresBody ? Math.max(30, Math.min(90, 18 * sc)) : Math.max(52, Math.min(110, 28 * sc));
        const prePad = maxHitDist + 18;
        const tmpRng = document.createRange();
        for (const p of ps) {
          const rc = p.getBoundingClientRect();
          if (!rc || (rc.width < 1 && rc.height < 1)) continue;
          const bdx = clientX < rc.left ? (rc.left - clientX) : (clientX > rc.right ? (clientX - rc.right) : 0);
          const bdy = clientY < rc.top ? (rc.top - clientY) : (clientY > rc.bottom ? (clientY - rc.bottom) : 0);
          if (bdx > prePad || bdy > prePad) continue;
          let minLineD = Math.hypot(bdx, bdy * 1.35);
          let containsExact = false;
          try {
            tmpRng.selectNodeContents(p);
            const cRects = tmpRng.getClientRects();
            if (cRects && cRects.length) {
              for (const cr of cRects) {
                const dx = clientX < cr.left ? (cr.left - clientX) : (clientX > cr.right ? (clientX - cr.right) : 0);
                const dy = clientY < cr.top ? (cr.top - clientY) : (clientY > cr.bottom ? (clientY - cr.bottom) : 0);
                if (dx === 0 && dy === 0) {
                  containsExact = true;
                  minLineD = 0;
                  break;
                }
                const d = Math.hypot(dx, dy * 1.35);
                if (d < minLineD) minLineD = d;
              }
            } else if (bdx === 0 && bdy === 0) {
              containsExact = true;
            }
          } catch {
            if (bdx === 0 && bdy === 0) containsExact = true;
          }
          const area = Math.max(1, rc.width * rc.height);
          const betterHit =
            (containsExact && !bestContains) ||
            (containsExact === bestContains && (minLineD < bestScore - 0.5 || (Math.abs(minLineD - bestScore) <= 0.5 && area < bestArea)));
          if (betterHit) {
            bestContains = containsExact;
            bestScore = minLineD;
            bestArea = area;
            bestP = p;
          }
        }
        if (bestP && (bestScore <= maxHitDist || !isPresBody)) {
          pEl = bestP;
        }
      }
      if (!pEl || !body.contains(pEl)) return false;

      let node = null, off = 0;
      const pRc = pEl.getBoundingClientRect();
      const insideDirect = clientX >= pRc.left && clientX <= pRc.right && clientY >= pRc.top && clientY <= pRc.bottom;
      if (insideDirect) {
        try {
          if (document.caretPositionFromPoint) {
            const cp = document.caretPositionFromPoint(clientX, clientY);
            if (cp && cp.offsetNode && cp.offsetNode.nodeType === 3 && pEl.contains(cp.offsetNode)) {
              node = cp.offsetNode;
              off = cp.offset || 0;
            }
          } else if (document.caretRangeFromPoint) {
            const cr = document.caretRangeFromPoint(clientX, clientY);
            if (cr && cr.startContainer && cr.startContainer.nodeType === 3 && pEl.contains(cr.startContainer)) {
              node = cr.startContainer;
              off = cr.startOffset || 0;
            }
          }
        } catch { }
      }
      // Sanity-check native caret hit against zoomed transform coordinate drift
      if (node && node.nodeType === 3 && pEl.contains(node)) {
        try {
          const chk = document.createRange();
          const len = node.textContent.length;
          const o0 = Math.max(0, Math.min(len, off));
          chk.setStart(node, o0 > 0 && o0 === len ? len - 1 : o0);
          chk.setEnd(node, Math.min(len, o0 + (o0 < len ? 1 : 0)));
          const rr = chk.getBoundingClientRect();
          const maxDriftX = Math.max(36, 18 * sc);
          const maxDriftY = Math.max(22, rr.height * 1.2 + 8);
          if (rr && rr.height > 0 && (
            clientX < rr.left - maxDriftX || clientX > rr.right + maxDriftX ||
            clientY < rr.top - maxDriftY || clientY > rr.bottom + maxDriftY
          )) {
            node = null;
          }
        } catch { }
      }
      if (!node || node.nodeType !== 3 || !pEl.contains(node)) {
        const found = findNearestCaretInPara(pEl, clientX, clientY);
        node = found.node;
        off = found.offset;
      }

      const editHost = pEl.isContentEditable ? pEl : body;
      if (document.activeElement !== editHost) {
        try { editHost.focus({ preventScroll: true }); } catch { try { editHost.focus(); } catch { } }
      }
      const sel = window.getSelection();
      if (!sel) return false;
      const rng = document.createRange();
      if (selectWord && node.nodeType === 3) {
        ED._longPressGuardUntil = performance.now() + 360;
        const txt = node.textContent || '';
        let s0 = Math.max(0, Math.min(txt.length, off));
        let s1 = s0;
        let isW;
        try { const reW = new RegExp('[\\p{L}\\p{N}_\'’\\-]', 'u'); isW = (ch) => reW.test(ch); } catch { isW = (ch) => /[A-Za-z0-9_'’-]/.test(ch); }
        while (s0 > 0 && isW(txt[s0 - 1])) s0--;
        while (s1 < txt.length && isW(txt[s1])) s1++;
        if (s1 > s0) {
          rng.setStart(node, s0);
          rng.setEnd(node, s1);
        } else {
          rng.setStart(node, off);
          rng.collapse(true);
        }
      } else {
        rng.setStart(node, off);
        rng.collapse(true);
      }
      sel.removeAllRanges();
      sel.addRange(rng);
      ED._justTappedAt = performance.now();
      ED.lastNonCollapsedAnchor = null;
      ED.lastAnchor = captureAnchor();
      syncToolbarUI();
      return true;
    };

    const startPinch = (fx, fy, dist) => {
      const stack = $('#wp-stack');
      const sRc = stack ? stack.getBoundingClientRect() : vp.getBoundingClientRect();
      pinchBaseDist = Math.max(12, dist);
      pinchBaseScale = ED.scale;
      pinchBaseStackLeft = sRc.left;
      pinchBaseStackTop = sRc.top;
      pinchAnchorX = fx - sRc.left;
      pinchAnchorY = fy - sRc.top;
      pinchCurFx = fx;
      pinchCurFy = fy;
      pinchActive = true;
      ED._pinchActive = true;
      downSingle = null;
      clearTimeout(longPressTm);
      clearTimeout(zoomCommitTimer);
    };

    const onVpTouchStart = (e) => {
      if (!ED) return;
      if (e.touches && e.touches.length >= 2) {
        clearTimeout(longPressTm);
        if (e.cancelable) e.preventDefault();
        touchPinching = true;
        const t0 = e.touches[0], t1 = e.touches[1];
        const fx = (t0.clientX + t1.clientX) * 0.5;
        const fy = (t0.clientY + t1.clientY) * 0.5;
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        if (!pinchActive) startPinch(fx, fy, dist);
      }
    };
    const onVpTouchMove = (e) => {
      if (!ED) return;
      if (e.touches && e.touches.length === 1 && downSingle) {
        const t0 = e.touches[0];
        if (Math.hypot(t0.clientX - downSingle.x, t0.clientY - downSingle.y) >= 15) clearTimeout(longPressTm);
      }
      if (!e.touches || e.touches.length < 2) return;
      if (e.cancelable) e.preventDefault();
      touchPinching = true;
      const t0 = e.touches[0], t1 = e.touches[1];
      const fx = (t0.clientX + t1.clientX) * 0.5;
      const fy = (t0.clientY + t1.clientY) * 0.5;
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      if (!pinchActive) startPinch(fx, fy, dist);
      else if (pinchBaseDist > 10) applyZoomLive(pinchBaseScale * (dist / pinchBaseDist), fx, fy);
    };
    const onVpTouchEnd = (e) => {
      if (!e.touches || e.touches.length === 0) clearTimeout(longPressTm);
      if (touchPinching && (!e.touches || e.touches.length < 2)) {
        touchPinching = false;
        PTR.clear();
        if (pinchActive) {
          pinchActive = false;
          if (ED) {
            ED._pinchActive = false;
            ED._userZoomed = true;
            clearTimeout(zoomCommitTimer);
            zoomCommitTimer = setTimeout(commitPinchZoom, 140);
          }
        }
        return;
      }
      // Recover single-tap when Android WebView cancels pointerup inside zoomed overflow container before any scroll occurred
      if (ED && lastCanceledTap && (!e.touches || e.touches.length === 0) && e.changedTouches && e.changedTouches.length === 1 && !pinchActive && !longPressFired) {
        const ct = e.changedTouches[0];
        const dist = Math.hypot(ct.clientX - lastCanceledTap.x, ct.clientY - lastCanceledTap.y);
        const sDelta = Math.hypot(vp.scrollLeft - lastCanceledTap.scrollL, vp.scrollTop - lastCanceledTap.scrollT);
        const dt = Date.now() - lastCanceledTap.t;
        const cand = lastCanceledTap;
        lastCanceledTap = null;
        if (dist <= 20 && sDelta <= 8 && dt < 550 && !cand.moved) {
          ED._touchHandledAt = performance.now();
          placeCaretAtPoint(ct.clientX, ct.clientY, false);
          setTimeout(() => { if (ED && PTR.size === 0) syncKbdLayout(); }, 30);
        }
      }
    };

    let lastCanceledTap = null;
    const onVpPointerDown = (e) => {
      if (!ED || touchPinching) return;
      lastCanceledTap = null;
      PTR.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (PTR.size === 2) {
        const pts = [...PTR.values()];
        const fx = (pts[0].x + pts[1].x) * 0.5;
        const fy = (pts[0].y + pts[1].y) * 0.5;
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        startPinch(fx, fy, dist);
        return;
      }
      const inBody = !!(e.target && e.target.closest && e.target.closest('.wp-body,.wp-page'));
      const hitImgOnly = !!(e.target && e.target.closest && e.target.closest('.wp-pres-img') && !e.target.closest('.wp-hdl,.wp-hdl-rot'));
      let textUnderTap = false;
      if (hitImgOnly) {
        const pgBody = e.target.closest('.wp-body');
        if (pgBody) {
          const hitPad = Math.max(8, Math.min(28, 10 * Math.max(0.5, ED.scale || 1)));
          for (const p of pgBody.querySelectorAll('.wp-ov-wrap .wp-p')) {
            const rc = p.getBoundingClientRect();
            if (e.clientX >= rc.left - hitPad && e.clientX <= rc.right + hitPad && e.clientY >= rc.top - hitPad && e.clientY <= rc.bottom + hitPad) {
              textUnderTap = true; break;
            }
          }
        }
      }
      const isBlockTap = !!(e.target && e.target.closest && e.target.closest('.wp-hdl,.wp-hdl-rot,.wp-img-frame,.wp-float-obj,.wp-draw-cv.active,button,input,select'));
      if (inBody) ED._ptrDownInBody = true;
      longPressFired = false;
      clearTimeout(longPressTm);
      const inEditFocus = !!(document.activeElement && vp.contains(document.activeElement) && document.activeElement.isContentEditable);
      if (PTR.size === 1 && !isBlockTap && (!hitImgOnly || textUnderTap) && inBody) {
        downSingle = { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now(), pointerType: e.pointerType, moved: false, panGesture: false, hadEditFocus: inEditFocus, scrollL: vp.scrollLeft, scrollT: vp.scrollTop };
        const capturedDown = downSingle;
        longPressTm = setTimeout(() => {
          if (!ED || !downSingle || downSingle.id !== capturedDown.id || capturedDown.moved || pinchActive || ED._selDragging) return;
          const sDelta = Math.hypot(vp.scrollLeft - capturedDown.scrollL, vp.scrollTop - capturedDown.scrollT);
          if (sDelta >= 5) { capturedDown.moved = true; return; }
          longPressFired = true;
          ED._longPressGuardUntil = performance.now() + 500;
          placeCaretAtPoint(capturedDown.x, capturedDown.y, true);
        }, 380);
      } else {
        downSingle = null;
      }
      if (e.pointerType === 'touch' && !e.target.closest('.wp-p,.wp-tb-edit,.wp-img-wrap,.wp-pres-img,.wp-float-obj')) {
        const now = Date.now();
        if (now - lastTapTs < 300 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 40) {
          lastTapTs = 0;
          const fit = computeFitScale();
          const target = Math.abs(ED.scale - fit) < 0.08 ? Math.min(getMaxScale(), fit * 1.75) : fit;
          ED.scale = target;
          const zv = $('#wp-zv');
          if (zv) zv.textContent = Math.round((target / fit) * 100) + '%';
          renderDomPages();
          restoreAnchor(ED.lastAnchor, false);
          return;
        }
        lastTapTs = now; lastTapX = e.clientX; lastTapY = e.clientY;
      }
      if (!e.target.closest('.wp-img-frame,.wp-pres-img,.wp-float-obj')) {
        if (ED.selectedObjectId || ED.selectedImageId) selectEditorObject(null);
      }
      if (ED.wholeDocSelected) {
        ED.wholeDocSelected = false;
        document.querySelectorAll('.wp-p.sel-all-p, .wp-body.sel-all').forEach((el) => el.classList.remove('sel-all-p', 'sel-all'));
      }
      ED.pendingStyle = null;
    };
    const onVpPointerMove = (e) => {
      if (!ED || touchPinching || !PTR.has(e.pointerId)) return;
      PTR.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinchActive && PTR.size >= 2 && pinchBaseDist > 10) {
        if (e.cancelable) e.preventDefault();
        const pts = [...PTR.values()];
        const fx = (pts[0].x + pts[1].x) * 0.5;
        const fy = (pts[0].y + pts[1].y) * 0.5;
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        applyZoomLive(pinchBaseScale * (dist / pinchBaseDist), fx, fy);
      } else if (downSingle && downSingle.id === e.pointerId) {
        const mv = Math.hypot(e.clientX - downSingle.x, e.clientY - downSingle.y);
        const sDelta = Math.hypot(vp.scrollLeft - downSingle.scrollL, vp.scrollTop - downSingle.scrollT);
        const moveThresh = downSingle.hadEditFocus ? 16 : 12;
        if (mv >= moveThresh || sDelta >= 6) {
          downSingle.moved = true;
          clearTimeout(longPressTm);
          if (!downSingle.hadEditFocus && (e.pointerType === 'touch' || sDelta >= 6 || !e.target?.closest?.('.wp-p'))) {
            downSingle.panGesture = true;
          } else if (e.pointerType !== 'touch' && mv >= 16 && !downSingle.hadEditFocus) {
            // Unfocused drag across viewport acts as pan/scroll unless selection already active
            downSingle.panGesture = true;
          } else if (ED._ptrDownInBody && !pinchActive && mv >= 18) {
            ED._selDragging = true;
          }
        }
      }
    };
    const onVpPointerEnd = (e) => {
      PTR.delete(e.pointerId);
      try { if (e.target && e.target.hasPointerCapture && e.target.hasPointerCapture(e.pointerId)) e.target.releasePointerCapture(e.pointerId); } catch { }
      if (e.type !== 'pointercancel' || pinchActive || PTR.size >= 1) clearTimeout(longPressTm);
      if (touchPinching) return;
      const wasDrag = !!(ED && ED._selDragging);
      const isLongCancel = (e.type === 'pointercancel' && !pinchActive && !wasDrag);
      const tapRec = (downSingle && downSingle.id === e.pointerId) ? downSingle : null;
      if (tapRec && e.type === 'pointercancel' && !wasDrag && !tapRec.moved) {
        lastCanceledTap = tapRec;
      }
      if (tapRec && !isLongCancel) downSingle = null;
      if (ED && PTR.size === 0) {
        ED._ptrDownInBody = false;
        if (ED._selDragging) {
          ED._selDragging = false;
          requestAnimationFrame(() => { if (ED && !ED._selDragging) syncToolbarUI(); });
        }
      }
      if (pinchActive && PTR.size < 2) {
        pinchActive = false;
        if (ED) {
          ED._pinchActive = false;
          ED._userZoomed = true;
          clearTimeout(zoomCommitTimer);
          zoomCommitTimer = setTimeout(commitPinchZoom, 140);
        }
        return;
      }
      if (tapRec && tapRec.panGesture && !pinchActive) {
        try {
          const sel = window.getSelection();
          if (sel && sel.rangeCount && vp.contains(sel.anchorNode)) sel.removeAllRanges();
          if (document.activeElement && vp.contains(document.activeElement)) document.activeElement.blur();
        } catch { }
      }
      if (ED && tapRec && e.type === 'pointerup' && !pinchActive && !wasDrag && !longPressFired && !tapRec.moved) {
        const dist = Math.hypot(e.clientX - tapRec.x, e.clientY - tapRec.y);
        const sDelta = Math.hypot(vp.scrollLeft - tapRec.scrollL, vp.scrollTop - tapRec.scrollT);
        const dt = Date.now() - tapRec.t;
        if (dist <= 20 && sDelta <= 8 && dt < 650) {
          lastCanceledTap = null;
          if (e.pointerType === 'touch') ED._touchHandledAt = performance.now();
          placeCaretAtPoint(e.clientX, e.clientY, false);
        }
      }
      if (ED && PTR.size === 0) {
        setTimeout(() => { if (ED && PTR.size === 0) syncKbdLayout(); }, 30);
      }
    };
    const onVpContextMenu = (e) => {
      if (!ED || pinchActive) return;
      if (e.target && e.target.closest && e.target.closest('.wp-p')) {
        e.preventDefault();
        longPressFired = true;
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.toString().trim()) {
          placeCaretAtPoint(e.clientX, e.clientY, true);
        }
      }
    };
    const onVpMouseBlock = (e) => {
      if (!ED) return;
      if (
        longPressFired ||
        (ED._longPressGuardUntil && performance.now() < ED._longPressGuardUntil) ||
        (ED._touchHandledAt && performance.now() - ED._touchHandledAt < 450 && !(e.target && e.target.closest && e.target.closest('button,input,select')))
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    vp.addEventListener('mousedown', onVpMouseBlock, true);
    vp.addEventListener('click', onVpMouseBlock, true);
    vp.addEventListener('contextmenu', onVpContextMenu);
    vp.addEventListener('touchstart', onVpTouchStart, { passive: false });
    vp.addEventListener('touchmove', onVpTouchMove, { passive: false });
    vp.addEventListener('touchend', onVpTouchEnd, { passive: true });
    vp.addEventListener('touchcancel', onVpTouchEnd, { passive: true });
    vp.addEventListener('pointerdown', onVpPointerDown);
    window.addEventListener('pointermove', onVpPointerMove, { passive: false });
    window.addEventListener('pointerup', onVpPointerEnd, { passive: true });
    window.addEventListener('pointercancel', onVpPointerEnd, { passive: true });
    ED._cleanups.push(() => {
      PTR.clear();
      clearTimeout(longPressTm);
      if (zoomRaf) { cancelAnimationFrame(zoomRaf); zoomRaf = 0; }
      vp.removeEventListener('mousedown', onVpMouseBlock, true);
      vp.removeEventListener('click', onVpMouseBlock, true);
      vp.removeEventListener('contextmenu', onVpContextMenu);
      vp.removeEventListener('touchstart', onVpTouchStart);
      vp.removeEventListener('touchmove', onVpTouchMove);
      vp.removeEventListener('touchend', onVpTouchEnd);
      vp.removeEventListener('touchcancel', onVpTouchEnd);
      vp.removeEventListener('pointerdown', onVpPointerDown);
      window.removeEventListener('pointermove', onVpPointerMove);
      window.removeEventListener('pointerup', onVpPointerEnd);
      window.removeEventListener('pointercancel', onVpPointerEnd);
    });

    // Keyboard & visualViewport compact-mode + active-line visibility coordinator (B5)
    let kbdOpen = false;
    const syncKbdLayout = () => {
      if (!ED) return;
      const rootEl = $('#wp-root');
      if (!rootEl) return;
      const ae = document.activeElement;
      const focusedText = !!(ae && vp.contains(ae) && (ae.isContentEditable || ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT'));
      const vvShrink = !!(window.visualViewport && window.innerHeight && window.visualViewport.height < window.innerHeight * 0.78);
      const imeNative = (window.__imeHeight || 0) > 60 || (window.__imeTotal || 0) > 80;
      // Never collapse subbars while a finger/mouse press is still down, or pointerup lands 52px off target!
      if (PTR.size > 0 && !imeNative && !vvShrink) return;
      const nextKbd = imeNative || vvShrink || focusedText;
      if (nextKbd !== kbdOpen) {
        kbdOpen = nextKbd;
        rootEl.classList.toggle('wp-kbd-open', kbdOpen);
        if (typeof window.tbChip === 'function') window.tbChip();
      }
      if (kbdOpen) {
        requestAnimationFrame(() => ensureActiveCaretVisible(24));
      }
    };
    const onVpFocusIn = () => {
      if (ED && ED._justTappedAt && performance.now() - ED._justTappedAt < 180) {
        setTimeout(() => { if (ED) syncKbdLayout(); }, 60);
      } else {
        syncKbdLayout();
      }
    };
    const onVpFocusOut = () => { setTimeout(() => { if (ED) syncKbdLayout(); }, 120); };
    const onImeEvt = () => syncKbdLayout();
    const onPopCloseEvt = () => {
      if (!ED) return;
      if (ED.drawTool) { exitDrawMode(false); return; }
      if (ED.popover) openPopover(null);
    };
    vp.addEventListener('focusin', onVpFocusIn);
    vp.addEventListener('focusout', onVpFocusOut);
    window.addEventListener('pp:ime', onImeEvt);
    document.addEventListener('pp:close-wp-pop', onPopCloseEvt);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', onImeEvt);
    ED._cleanups.push(() => {
      vp.removeEventListener('focusin', onVpFocusIn);
      vp.removeEventListener('focusout', onVpFocusOut);
      window.removeEventListener('pp:ime', onImeEvt);
      document.removeEventListener('pp:close-wp-pop', onPopCloseEvt);
      if (window.visualViewport) window.visualViewport.removeEventListener('resize', onImeEvt);
    });

    // Selection change updates dynamic toolbar (rAF-coalesced + layout-read/scroll-free during active handle drag)
    let selRaf = 0, lastSelEvtTs = 0, selDragIdleTimer = 0, lastUiSyncDuringDrag = 0;
    const flushSelChange = () => {
      selRaf = 0;
      if (!ED || ED.composing) return;
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const n = sel.anchorNode;
      if (!n || !vp.contains(n)) return;
      const a = captureAnchor();
      if (sel.isCollapsed) {
        ED.lastNonCollapsedAnchor = null;
      }
      if (a && (!ED.lastSyncAnchor || a.startBid !== ED.lastSyncAnchor.startBid || a.startOff !== ED.lastSyncAnchor.startOff || a.endOff !== ED.lastSyncAnchor.endOff)) {
        ED.pendingStyle = null;
        ED.lastSyncAnchor = a;
      }
      const now = performance.now();
      if (ED._selDragging || PTR.size > 0) {
        if (now - lastUiSyncDuringDrag >= 120) {
          lastUiSyncDuringDrag = now;
          syncToolbarUI();
        }
      } else {
        syncToolbarUI();
        ensureActiveCaretVisible(22);
      }
    };
    const onSelChange = () => {
      if (!ED || ED.composing) return;
      if (!selRaf) selRaf = requestAnimationFrame(flushSelChange);
    };
    const onFocusIn = (e) => {
      if (!ED || ED.composing) return;
      if (e.target && e.target.closest && e.target.closest('.wp-p')) syncToolbarUI();
    };
    vp.addEventListener('focusin', onFocusIn);
    document.addEventListener('selectionchange', onSelChange);
    ED._cleanups.push(() => {
      clearTimeout(selDragIdleTimer);
      clearTimeout(zoomCommitTimer);
      if (selRaf) { cancelAnimationFrame(selRaf); selRaf = 0; }
      vp.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('selectionchange', onSelChange);
    });

    // Toolbar select/color inputs & object W/H inputs
    $('#wp-fam').addEventListener('change', (e) => {
      if (e.target.value === '__mixed__') return;
      if (ED.savedAnchorBeforeSelect) restoreAnchor(ED.savedAnchorBeforeSelect, true);
      applyFormatting({ fontFamily: e.target.value, fontModified: true });
    });

    $('#wp-sz').addEventListener('change', (e) => {
      if (e.target.value === '__mixed__') return;
      if (ED.savedAnchorBeforeSelect) restoreAnchor(ED.savedAnchorBeforeSelect, true);
      const sz = Math.max(6, Math.min(96, parseFloat(e.target.value) || 11));
      applyFormatting({ fontSize: sz });
    });

    $('#wp-root').addEventListener('input', (e) => {
      if (e.target.id === 'wp-col-pick') {
        if (ED.savedAnchorBeforeSelect) restoreAnchor(ED.savedAnchorBeforeSelect, true);
        applyFormatting({ color: e.target.value });
      } else if (e.target.id === 'wp-obj-w' || e.target.id === 'wp-obj-h') {
        const hit = findSelectableObject(ED.selectedObjectId);
        if (!hit) return;
        const o = hit.obj;
        if (o.locked) {
          syncObjBarNums(o);
          toast('Image is locked — unlock to resize');
          return;
        }
        const pi = getObjPageIndex(hit);
        const { pgW, pgH } = getPageBounds(pi);
        const rawVal = parseFloat(e.target.value) || 0;
        if (!rawVal) return;
        pushUndo('obj');
        const ar = o.aspect || ((o.width || 80) / Math.max(1, o.height || 80));
        if (e.target.id === 'wp-obj-w') {
          let w = Math.max(16, Math.min(pgW, rawVal));
          let h = o.lockAspect !== false ? Math.round(w / ar) : (o.height || 80);
          if (o.lockAspect !== false && h > pgH) {
            h = pgH;
            w = Math.max(16, Math.round(h * ar));
          }
          o.width = w;
          if (o.lockAspect !== false) o.height = Math.max(16, Math.min(pgH, h));
        } else {
          let h = Math.max(16, Math.min(pgH, rawVal));
          let w = o.lockAspect !== false ? Math.round(h * ar) : (o.width || 80);
          if (o.lockAspect !== false && w > pgW) {
            w = pgW;
            h = Math.max(16, Math.round(w / ar));
          }
          o.height = h;
          if (o.lockAspect !== false) o.width = Math.max(16, Math.min(pgW, w));
        }
        if (o.x != null) o.x = Math.max(0, Math.min(Math.max(0, pgW - o.width), o.x));
        if (o.top != null) o.top = Math.max(0, Math.min(Math.max(0, pgH - o.height), o.top));
        o.dirty = true;
        if (hit.parentBlock) bumpBlockVer(hit.parentBlock);
        ED.dirty = true;
        if (hit.kind === 'flow-image') {
          ED.renderEpoch = (ED.renderEpoch || 1) + 1;
          repaginateAndRender(null, false);
        } else {
          const domEl = document.querySelector(`[data-oid="${CSS.escape(o.id)}"]`);
          if (domEl && o.x != null) {
            domEl.style.left = o.x + 'px';
            domEl.style.top = o.top + 'px';
            domEl.style.width = o.width + 'px';
            domEl.style.height = o.height + 'px';
          } else {
            refreshObjectSlotUi(hit);
          }
          syncWordDirty();
        }
      }
    });

    // Toolbar buttons & root click delegation
    const onRootClick = async (e) => {
      const btn = e.target.closest('[data-wp]');
      if (!btn || !ED) return;
      const act = btn.dataset.wp;
      if (act === 'goto-page') {
        const total = Math.max(1, ED.pages.length || 1);
        const cur = ED.curPage || 1;
        sheet(`
          <h3>Jump to Page</h3>
          <p class="mu" style="margin-top:0">Enter a page number between 1 and ${total}.</p>
          <input id="wp-goto-in" type="number" min="1" max="${total}" value="${cur}" style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--bd);background:var(--bg2);color:var(--tx);font-size:15px;font-weight:700;margin:6px 0 12px">
          <div class="acts" style="gap:8px">
            <button class="btn g" data-a="sheetx">Cancel</button>
            <button class="btn" id="wp-goto-go">Go to Page</button>
          </div>
        `);
        const inp = document.getElementById('wp-goto-in');
        const go = document.getElementById('wp-goto-go');
        const submit = () => {
          const pNum = Math.max(1, Math.min(total, parseInt(inp && inp.value, 10) || cur));
          if (typeof window.sheet === 'function') window.sheet();
          else { const sh = document.getElementById('sheet'); if (sh) sh.classList.remove('on'); }
          jumpToPageIndex(pNum - 1);
        };
        if (go) go.onclick = submit;
        if (inp) {
          inp.onkeydown = (ke) => { if (ke.key === 'Enter') submit(); };
          setTimeout(() => { try { inp.focus(); inp.select(); } catch { } }, 10);
        }
        return;
      }
      if (act === 'undo') undo();
      else if (act === 'redo') redo();
      else if (act === 'save') openSaveSheet();
      else if (act === 'switchpdf') {
        fileIn(false, 'application/pdf', async (fs) => {
          if (!fs[0]) return;
          const res = await DOC_SESSION.ingestPicked([fs[0]], 'editor');
          if (res.cleanPdfs && res.cleanPdfs[0]) openWordEditor(res.cleanPdfs[0]);
          else toast('Could not open that PDF');
        });
      }
      else if (act === 'zin' || act === 'zout' || act === 'zfit' || act === 'zpage' || act === 'z100') {
        const fit = computeFitScale();
        const prevFrac = vp && vp.scrollHeight > 0 ? (vp.scrollTop / vp.scrollHeight) : 0;
        if (act === 'zfit') { ED.scale = fit; ED._userZoomed = false; }
        else if (act === 'z100') { ED.scale = 1; ED._userZoomed = true; }
        else if (act === 'zpage') {
          const vpH = vp ? Math.max(240, vp.clientHeight - 24) : 600;
          const curP = ED.pages[(ED.curPage || 1) - 1];
          const pgH = (curP && curP.pageHeight) || ED.doc.pageSetup.height;
          ED.scale = Math.min(fit, +(vpH / Math.max(200, pgH)).toFixed(3));
          ED._userZoomed = false;
        }
        else if (act === 'zin') { ED.scale = Math.min(Math.max(4.0, +(fit * 4.2).toFixed(3)), +(ED.scale * 1.2).toFixed(3)); ED._userZoomed = true; }
        else { ED.scale = Math.max(0.22, +(ED.scale / 1.2).toFixed(3)); ED._userZoomed = true; }
        $('#wp-zfit')?.classList.toggle('on', act === 'zfit');
        $('#wp-zpage')?.classList.toggle('on', act === 'zpage');
        $('#wp-z100')?.classList.toggle('on', act === 'z100');
        const zv = $('#wp-zv');
        if (zv) zv.textContent = Math.round((ED.scale / fit) * 100) + '%';
        renderDomPages();
        if (vp && prevFrac > 0) vp.scrollTop = Math.round(prevFrac * vp.scrollHeight);
        try { btn.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch { }
      }
      else if (act === 'szd') {
        const st = inspectSelectionFormatting();
        const cur = st.fontSize === 'mixed' ? 11 : st.fontSize;
        const next = Math.max(6, Math.min(96, +(cur + (+btn.dataset.d)).toFixed(1)));
        applyFormatting({ fontSize: next });
        try { btn.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch { }
      }
      else if (act === 'fmt') {
        const k = btn.dataset.k;
        const st = inspectSelectionFormatting();
        const nextVal = st[k] === true ? false : true;
        const patch = { [k]: nextVal };
        if (k === 'bold' || k === 'italic') patch.fontModified = true;
        applyFormatting(patch);
        try { btn.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch { }
      }
      else if (act === 'align') {
        // Alignment adjusts block layout without opening/bouncing soft keyboard
        applyFormatting(null, { align: btn.dataset.v }, false);
      }
      else if (act === 'list') {
        applyFormatting(null, { toggleList: btn.dataset.v }, false);
      }
      else if (act === 'pop') {
        openPopover(btn.dataset.m);
      }
      else if (act === 'setcol') {
        applyFormatting({ color: btn.dataset.v }, null, false);
        openPopover(null);
      }
      else if (act === 'sethl') {
        applyFormatting({ highlight: btn.dataset.v || null }, null, false);
        openPopover(null);
      }
      else if (act === 'linesp') {
        applyFormatting(null, { lineSpacing: parseFloat(btn.dataset.v) }, false);
        openPopover('layout', true);
      }
      else if (act === 'ind') {
        applyFormatting(null, { indentDelta: +btn.dataset.v }, false);
      }
      else if (act === 'margin') {
        const m = +btn.dataset.v;
        pushUndo();
        ED.doc.pageSetup.margins = { top: m, right: m, bottom: m, left: m };
        ED.renderEpoch = (ED.renderEpoch || 1) + 1;
        repaginateAndRender(captureAnchor(), false);
        openPopover('layout', true);
      }
      else if (act === 'ins-tb') {
        pushUndo();
        const pi = Math.max(0, (ED.curPage || 1) - 1);
        const pg = ED.pages[pi] || { pageWidth: 595, pageHeight: 842 };
        const pw = pg.pageWidth || 595, ph = pg.pageHeight || 842;
        if (!ED.doc.floatObjs) ED.doc.floatObjs = [];
        const tbId = uid('tb');
        ED.doc.floatObjs.push({
          id: tbId, kind: 'textbox', pageIndex: pi,
          x: Math.round(pw * 0.2), top: Math.round(ph * 0.2), width: 180, height: 64,
          text: 'Text Box', fontFamily: 'Arial', fontSize: 13, bold: false, italic: false,
          color: '#111827', bgColor: '#ffffff', borderColor: '#2f6bff', borderWidth: 1.5,
          align: 'left', opacity: 1, lockAspect: false, zIndex: ED.doc.floatObjs.length + 1
        });
        ED.dirty = true;
        openPopover(null);
        selectEditorObject(tbId);
      }
      else if (act === 'stk-col') {
        ED.stickerColor = btn.dataset.v;
        openPopover('sticker', true);
      }
      else if (act === 'ins-stk') {
        pushUndo();
        const pi = Math.max(0, (ED.curPage || 1) - 1);
        const pg = ED.pages[pi] || { pageWidth: 595, pageHeight: 842 };
        const pw = pg.pageWidth || 595, ph = pg.pageHeight || 842;
        if (!ED.doc.floatObjs) ED.doc.floatObjs = [];
        const sid = uid('stk');
        const isWide = btn.dataset.v === 'stamp-ok';
        ED.doc.floatObjs.push({
          id: sid, kind: 'sticker', stickerId: btn.dataset.v, color: ED.stickerColor || '#2f6bff',
          pageIndex: pi, x: Math.round(pw * 0.4), top: Math.round(ph * 0.35),
          width: isWide ? 140 : 76, height: isWide ? 56 : 76,
          angle: 0, skewX: 0, flipH: false, flipV: false, opacity: 1, lockAspect: true,
          zIndex: ED.doc.floatObjs.length + 1
        });
        ED.dirty = true;
        openPopover(null);
        selectEditorObject(sid, true);
      }
      else if (act === 'draw-cancel') {
        exitDrawMode(false);
      }
      else if (act === 'draw-apply' || act === 'ddone') {
        exitDrawMode(true);
      }
      else if (act === 'dtool' || act === 'dcol' || act === 'dsz' || act === 'dclear') {
        if (act === 'dtool') ED.drawTool = btn.dataset.v;
        else if (act === 'dcol') ED.drawColor = btn.dataset.v;
        else if (act === 'dsz') ED.drawSize = +btn.dataset.v;
        else if (act === 'dclear') {
          const pi = Math.max(0, (ED.curPage || 1) - 1);
          if (ED.doc.pageDrawings && ED.doc.pageDrawings[pi] && ED.doc.pageDrawings[pi].length) {
            pushUndo();
            ED.doc.pageDrawings[pi] = [];
            ED.dirty = true;
          }
        }
        $('#wp-draw-btn')?.classList.toggle('on', !!ED.drawTool);
        openPopover('draw', true);
        syncModeHeader();
        repaintAllDrawCanvases();
      }
      else if (act === 'pages-mgr') {
        openPopover(null);
        if (ED.pdfCtrl && !ED.bgDone && ED.pdfCtrl.ensureAll) {
          toast('Finalizing pages…');
          await ED.pdfCtrl.ensureAll();
        }
        openPagesManagerSheet();
      }
      else if (act === 'sel-all') {
        selectAllDocument();
        openPopover(null);
      }
      else if (act === 'copy') {
        const sel = window.getSelection();
        const txt = ED.wholeDocSelected
          ? findAllEditableParas(ED.doc.blocks).map((p) => runsText(p.runs)).join('\n')
          : (sel ? sel.toString() : '');
        if (txt) {
          try { await navigator.clipboard.writeText(txt); toast('Copied'); } catch { toast('Copy failed'); }
        }
        openPopover(null);
      }
      else if (act === 'cut') {
        const sel = window.getSelection();
        const txt = ED.wholeDocSelected
          ? findAllEditableParas(ED.doc.blocks).map((p) => runsText(p.runs)).join('\n')
          : (sel ? sel.toString() : '');
        if (txt) {
          try { await navigator.clipboard.writeText(txt); } catch { }
          handleBackspaceOrDelete(false);
        }
        openPopover(null);
      }
      else if (act === 'paste') {
        try {
          const txt = await navigator.clipboard.readText();
          if (txt) insertTextAtCursor(txt);
        } catch {
          toast('Use your keyboard Paste button');
        }
        openPopover(null);
      }
      else if (act === 'ins-pb') {
        insertBlockAtCursor({ id: uid('pb'), kind: 'page-break', explicit: true });
        openPopover(null);
      }
      else if (act === 'ins-hr') {
        insertBlockAtCursor({ id: uid('rule'), kind: 'rule', color: '#333333', thickness: 1, widthPct: 100, spaceBefore: 6, spaceAfter: 6 });
        openPopover(null);
      }
      else if (act === 'ins-tbl') {
        const usableW = ED.doc.pageSetup.width - ED.doc.pageSetup.margins.left - ED.doc.pageSetup.margins.right;
        const cw = Math.round(usableW / 3);
        const mkCell = () => ({
          bgColor: null, valign: 'top', padding: { top: 4, right: 6, bottom: 4, left: 6 },
          paragraphs: [{
            id: uid('cp'), kind: 'paragraph', headingLevel: 0, align: 'left',
            indentLeft: 0, indentFirst: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: 1.15,
            list: null, isOcr: false, runs: [defaultRun()]
          }]
        });
        insertBlockAtCursor({
          id: uid('tbl'), kind: 'table', borderColor: '#666666', borderWidth: 0.75, borderless: false,
          colWidths: [cw, cw, cw], spaceBefore: 6, spaceAfter: 6,
          rows: [{ cells: [mkCell(), mkCell(), mkCell()] }, { cells: [mkCell(), mkCell(), mkCell()] }, { cells: [mkCell(), mkCell(), mkCell()] }]
        });
        openPopover(null);
      }
      else if (act === 'ins-img') {
        openPopover(null);
        closeImageContextMenu();
        // Capture the exact currently viewed page SYNCHRONOUSLY before opening the system picker
        const vpNow = $('#wp-vp');
        const targetPi = (vpNow && vpNow.clientHeight > 0)
          ? computeVisiblePageIndex()
          : Math.max(0, Math.min((ED.pages.length || 1) - 1, (ED.curPage || 1) - 1));
        ED.curPage = targetPi + 1;
        ED._pendingInsertPi = targetPi;
        fileIn(false, 'image/*', async (fs) => {
          if (!ED) return;
          const lockedPi = Math.max(0, Math.min((ED.pages.length || 1) - 1, ED._pendingInsertPi != null ? ED._pendingInsertPi : targetPi));
          ED._pendingInsertPi = null;
          if (!fs[0]) return;
          const c = document.createElement('canvas');
          try {
            const buf = await fs[0].arrayBuffer();
            const rawBlob = new Blob([buf], { type: fs[0].type || 'image/png' });
            const bm = await createImageBitmap(rawBlob, { imageOrientation: 'from-image' })
              .catch(() => createImageBitmap(rawBlob));
            c.width = bm.width; c.height = bm.height;
            c.getContext('2d').drawImage(bm, 0, 0);
            bm.close && bm.close();
            const useJpeg = c.width * c.height >= 200000 && /jpe?g/i.test(fs[0].type || '');
            const mime = useJpeg ? 'image/jpeg' : 'image/png';
            const blob = await new Promise((r) => c.toBlob(r, mime, useJpeg ? 0.9 : undefined));
            const imgBytes = blob ? new Uint8Array(await blob.arrayBuffer()) : null;
            const objUrl = blob ? URL.createObjectURL(blob) : null;
            if (objUrl && ED && ED._objectUrls) ED._objectUrls.push(objUrl);
            const pi = lockedPi;
            const { pgW: pw, pgH: ph } = getPageBounds(pi);
            const sc = Math.min(1, Math.min((pw * 0.55) / c.width, (ph * 0.45) / c.height));
            const w = Math.max(36, Math.min(pw, Math.round(c.width * sc)));
            const h = Math.max(36, Math.min(ph, Math.round(c.height * sc)));
            const list = getPageZOrderList(pi);
            const topZ = list.length ? Math.max(...list.map((it) => it.obj.zIndex || 0)) : 0;
            pushUndo();
            if (!ED.doc.floatObjs) ED.doc.floatObjs = [];
            const imId = uid('img');
            ED.doc.floatObjs.push({
              id: imId, kind: 'image', floating: true, pageIndex: pi,
              x: Math.max(0, Math.round((pw - w) / 2)),
              top: Math.max(0, Math.round((ph - h) / 2)),
              width: w, height: h,
              objectUrl: objUrl, dataUrl: null, bytes: imgBytes, mime, aspect: c.width / Math.max(1, c.height),
              lockAspect: true, angle: 0, skewX: 0, flipH: false, flipV: false, opacity: 1, crop: null,
              borderColor: 'transparent', borderWidth: 0, locked: false,
              zIndex: topZ + 1
            });
            ED.dirty = true;
            syncWordDirty();
            jumpToPageIndex(pi);
            const stack = $('#wp-stack');
            const slot = stack && stack.children[pi];
            if (slot && slot.firstElementChild) {
              renderSlotOverlayLayers(slot.firstElementChild, pi, pw, ph);
            }
            selectEditorObject(imId, true);
          } catch {
            toast('Could not insert image');
          } finally {
            c.width = c.height = 1;
          }
        });
      }
      else if (act === 'obj-apply') {
        closeImageContextMenu();
        ED._objEditSnap = null;
        ED.dirty = true;
        syncWordDirty();
        selectEditorObject(null);
      }
      else if (act === 'obj-cancel') {
        closeImageContextMenu();
        const snap = ED._objEditSnap;
        const hit = findSelectableObject(ED.selectedObjectId);
        if (hit && snap) {
          const o = hit.obj;
          if (snap._isNew && hit.list) {
            const idx = hit.list.indexOf(o);
            if (idx >= 0) hit.list.splice(idx, 1);
          } else {
            Object.assign(o, {
              pageIndex: snap.pageIndex,
              x: snap.x, top: snap.top, offsetX: snap.offsetX, offsetY: snap.offsetY,
              width: snap.width, height: snap.height, aspect: snap.aspect, lockAspect: snap.lockAspect,
              angle: snap.angle, skewX: snap.skewX, flipH: snap.flipH, flipV: snap.flipV,
              opacity: snap.opacity, crop: snap.crop ? { ...snap.crop } : null,
              borderColor: snap.borderColor, borderWidth: snap.borderWidth, locked: !!snap.locked,
              bytes: snap.bytes, mime: snap.mime, objectUrl: snap.objectUrl, dataUrl: snap.dataUrl,
              color: snap.color, zIndex: snap.zIndex, deleted: snap.deleted
            });
            o.dirty = true;
            if (hit.parentBlock) bumpBlockVer(hit.parentBlock);
          }
          ED.renderEpoch = (ED.renderEpoch || 1) + 1;
          repaginateAndRender(null, false);
        }
        ED._objEditSnap = null;
        selectEditorObject(null);
      }
      else if (act.startsWith('obj-')) {
        triggerObjectAction(act, null, btn);
      }
    };

    $('#wp-root').addEventListener('click', onRootClick);
  }

  function shiftFloatAndDrawings(afterPi, delta) {
    if (!ED || !ED.doc || !delta) return;
    if (ED.doc.floatObjs) {
      for (const fl of ED.doc.floatObjs) {
        if (fl && fl.pageIndex > afterPi) fl.pageIndex += delta;
      }
    }
    if (ED.doc.pageDrawings) {
      const next = {};
      for (const [k, v] of Object.entries(ED.doc.pageDrawings)) {
        const pi = +k;
        next[pi > afterPi ? pi + delta : pi] = v;
      }
      ED.doc.pageDrawings = next;
    }
  }

  function findPageBlockInsertIdx(pi) {
    const pg = ED.pages[pi];
    if (!pg || !pg.fragments || !pg.fragments.length) return ED.doc.blocks.length;
    const lastBlk = pg.fragments[pg.fragments.length - 1].block;
    const idx = ED.doc.blocks.indexOf(lastBlk);
    return idx >= 0 ? idx + 1 : ED.doc.blocks.length;
  }

  function isPreservedDoc() {
    return ED && ED.doc && ED.doc.blocks.some((b) => b.kind === 'preserved-page' || b.kind === 'pending-page' || b.kind === 'scanned-pending');
  }

  function openPagesManagerSheet() {
    if (!ED || typeof sheet !== 'function') return;
    const pi = Math.max(0, (ED.curPage || 1) - 1);
    const total = ED.pages.length;
    sheet(`
      <h3>Manage Pages</h3>
      <p class="mu" style="margin-top:0">Active page: ${pi + 1} of ${total}</p>
      <button class="btn" id="wp-pg-blank">+ Add Blank Page (after p.${pi + 1})</button>
      <button class="btn g" id="wp-pg-img">+ Add Page from Image</button>
      <button class="btn g" id="wp-pg-pdf">+ Add Page from PDF</button>
      <button class="btn g" id="wp-pg-del" style="color:#ff6b6b" ${total <= 1 ? 'disabled' : ''}>Delete Current Page (Page ${pi + 1})</button>
      <button class="btn g" data-a="sheetx">Cancel</button>
    `);
    const ps = ED.doc.pageSetup;
    const curPg = ED.pages[pi] || { pageWidth: ps.width, pageHeight: ps.height };
    const pw = curPg.pageWidth || ps.width, ph = curPg.pageHeight || ps.height;

    const btnBlank = $('#wp-pg-blank');
    if (btnBlank) btnBlank.onclick = () => {
      sheet();
      pushUndo();
      const idx = findPageBlockInsertIdx(pi);
      if (isPreservedDoc()) {
        const m = ps.margins;
        ED.doc.blocks.splice(idx, 0, {
          id: uid('pp'), kind: 'preserved-page', sourcePage: -1, pageWidth: pw, pageHeight: ph,
          overlays: [{
            id: uid('ov'), kind: 'paragraph', x: m.left, yTop: m.top,
            boxWidth: Math.max(120, pw - m.left - m.right), lineSpacing: 1.2, align: 'left',
            runs: [defaultRun({ text: '' })]
          }],
          images: []
        });
      } else {
        ED.doc.blocks.splice(idx, 0,
          { id: uid('pb'), kind: 'page-break', explicit: true },
          { id: uid('p'), kind: 'paragraph', headingLevel: 0, align: 'left', indentLeft: 0, indentFirst: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 6, lineSpacing: 1.2, list: null, isOcr: false, runs: [defaultRun()] }
        );
      }
      shiftFloatAndDrawings(pi, 1);
      ED.dirty = true;
      ED.renderEpoch = (ED.renderEpoch || 1) + 1;
      ED.curPage = pi + 2;
      repaginateAndRender(null, false);
      toast('Blank page added');
    };

    const btnImg = $('#wp-pg-img');
    if (btnImg) btnImg.onclick = () => {
      sheet();
      fileIn(false, 'image/*', async (fs) => {
        if (!fs[0] || !ED) return;
        const c = document.createElement('canvas');
        try {
          const buf = await fs[0].arrayBuffer();
          const bm = await createImageBitmap(new Blob([buf], { type: fs[0].type || 'image/png' }));
          c.width = bm.width; c.height = bm.height;
          c.getContext('2d').drawImage(bm, 0, 0);
          bm.close && bm.close();
          const mime = /jpe?g/i.test(fs[0].type || '') ? 'image/jpeg' : 'image/png';
          const blob = await new Promise((r) => c.toBlob(r, mime, mime === 'image/jpeg' ? 0.92 : undefined));
          const imgBytes = blob ? new Uint8Array(await blob.arrayBuffer()) : null;
          const objUrl = blob ? URL.createObjectURL(blob) : null;
          if (objUrl && ED._objectUrls) ED._objectUrls.push(objUrl);
          const sc = Math.min((pw * 0.85) / c.width, (ph * 0.85) / c.height);
          const w = Math.max(40, Math.round(c.width * sc)), h = Math.max(40, Math.round(c.height * sc));
          pushUndo();
          const idx = findPageBlockInsertIdx(pi);
          if (isPreservedDoc()) {
            ED.doc.blocks.splice(idx, 0, {
              id: uid('pp'), kind: 'preserved-page', sourcePage: -1, pageWidth: pw, pageHeight: ph,
              overlays: [], images: []
            });
          } else {
            ED.doc.blocks.splice(idx, 0, { id: uid('pb'), kind: 'page-break', explicit: true });
          }
          shiftFloatAndDrawings(pi, 1);
          if (!ED.doc.floatObjs) ED.doc.floatObjs = [];
          const imId = uid('img');
          ED.doc.floatObjs.push({
            id: imId, kind: 'image', floating: true, pageIndex: pi + 1,
            x: Math.round((pw - w) / 2), top: Math.round((ph - h) / 2), width: w, height: h,
            objectUrl: objUrl, dataUrl: null, bytes: imgBytes, mime, aspect: c.width / c.height,
            lockAspect: true, angle: 0, skewX: 0, flipH: false, flipV: false, opacity: 1, crop: null,
            zIndex: ED.doc.floatObjs.length + 1
          });
          ED.dirty = true;
          ED.renderEpoch = (ED.renderEpoch || 1) + 1;
          ED.curPage = pi + 2;
          repaginateAndRender(null, false);
          toast('Image page added');
        } catch { toast('Could not add image page'); } finally { c.width = c.height = 1; }
      });
    };

    const btnPdf = $('#wp-pg-pdf');
    if (btnPdf) btnPdf.onclick = () => {
      sheet();
      fileIn(false, 'application/pdf', async (fs) => {
        if (!fs[0] || !ED) return;
        try {
          const bytes = new Uint8Array(await fs[0].arrayBuffer());
          const pdfDoc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
          const cnt = pdfDoc.numPages;
          const added = [];
          for (let p = 1; p <= cnt; p++) {
            const vp = (await pdfDoc.getPage(p)).getViewport({ scale: 1 });
            added.push({
              id: uid('pp'), kind: 'preserved-page', sourcePage: p, _altSourceBytes: bytes,
              pageWidth: vp.width, pageHeight: vp.height, overlays: [], images: []
            });
          }
          pushUndo();
          const idx = findPageBlockInsertIdx(pi);
          ED.doc.blocks.splice(idx, 0, ...added);
          shiftFloatAndDrawings(pi, cnt);
          ED.dirty = true;
          ED.renderEpoch = (ED.renderEpoch || 1) + 1;
          ED.curPage = pi + 2;
          repaginateAndRender(null, false);
          toast(`${cnt} page${cnt > 1 ? 's' : ''} added`);
        } catch { toast('Could not import PDF pages'); }
      });
    };

    const btnDel = $('#wp-pg-del');
    if (btnDel && total > 1) btnDel.onclick = () => {
      sheet(`
        <h3>Delete Page ${pi + 1}?</h3>
        <p class="mu" style="margin-top:0">You can restore this page with Undo if needed.</p>
        <button class="btn" id="wp-pg-del-yes" style="background:#ff453a">Delete Page ${pi + 1}</button>
        <button class="btn g" data-a="sheetx">Cancel</button>
      `);
      const yes = $('#wp-pg-del-yes');
      if (yes) yes.onclick = () => {
        sheet();
        pushUndo();
        const pgToRemove = ED.pages[pi];
        const delSet = new Set((pgToRemove.fragments || []).map((f) => f.block));
        ED.doc.blocks = ED.doc.blocks.filter((b) => !delSet.has(b));
        if (!ED.doc.blocks.length) {
          ED.doc.blocks.push({ id: uid('p'), kind: 'paragraph', headingLevel: 0, align: 'left', indentLeft: 0, indentFirst: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 6, lineSpacing: 1.2, list: null, isOcr: false, runs: [defaultRun()] });
        }
        if (ED.doc.floatObjs) {
          ED.doc.floatObjs = ED.doc.floatObjs.filter((fl) => fl && fl.pageIndex !== pi);
          for (const fl of ED.doc.floatObjs) if (fl.pageIndex > pi) fl.pageIndex -= 1;
        }
        if (ED.doc.pageDrawings) {
          const next = {};
          for (const [k, v] of Object.entries(ED.doc.pageDrawings)) {
            const ki = +k;
            if (ki === pi) continue;
            next[ki > pi ? ki - 1 : ki] = v;
          }
          ED.doc.pageDrawings = next;
        }
        ED.dirty = true;
        ED.renderEpoch = (ED.renderEpoch || 1) + 1;
        ED.curPage = Math.max(1, Math.min(pi + 1, total - 1));
        repaginateAndRender(null, false);
        toast('Page deleted');
      };
    };
  }

  function insertBlockAtCursor(newBlock) {
    if (!ED) return;
    pushUndo();
    const a = captureAnchor();
    let idx = ED.doc.blocks.length;
    if (a) {
      const loc = findBlockLocation(ED.doc.blocks, a.startBid);
      if (loc && loc.parentList === ED.doc.blocks) {
        idx = loc.index + 1;
      }
    }
    ED.doc.blocks.splice(idx, 0, newBlock);
    if (newBlock.kind !== 'paragraph') {
      // Ensure an editable paragraph follows if inserted at end
      if (idx === ED.doc.blocks.length - 1 || ED.doc.blocks[idx + 1]?.kind !== 'paragraph') {
        const tail = {
          id: uid('p'), kind: 'paragraph', headingLevel: 0, align: 'left',
          indentLeft: 0, indentFirst: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 6, lineSpacing: 1.2,
          list: null, isOcr: false, runs: [defaultRun()]
        };
        ED.doc.blocks.splice(idx + 1, 0, tail);
      }
    }
    repaginateAndRender(a, true);
  }

  function selectAllDocument() {
    if (!ED) return;
    ED.wholeDocSelected = true;
    ED.renderEpoch = (ED.renderEpoch || 1) + 1;
    document.querySelectorAll('.wp-body').forEach((b) => b.classList.add('sel-all'));
    document.querySelectorAll('.wp-p').forEach((p) => p.classList.add('sel-all-p'));
    syncToolbarUI();
    toast('All document text selected');
  }

  async function buildExportedBytes(exportCtrl) {
    if (!ED) throw new Error('No document open');
    if (exportCtrl && exportCtrl.cancelled) throw new Error('EXPORT_CANCELLED');
    if (ED.pdfCtrl && !ED.bgDone) {
      toast('Finalizing remaining pages for export…');
      await ED.pdfCtrl.ensureAll();
    }
    if (exportCtrl && exportCtrl.cancelled) throw new Error('EXPORT_CANCELLED');
    if (ED.pdfCtrl && ED.pdfCtrl.getGraphicsPdfBytes && !ED.doc._graphicsPdfBytes) {
      ED.doc._graphicsPdfBytes = await ED.pdfCtrl.getGraphicsPdfBytes();
    }
    const measurer = $('#wp-measure');
    const fullPages = paginateDocModel(ED.doc, measurer, true);
    ED.pages = fullPages;
    return await window.PDF_EXPORT.exportWordDocToPdf(ED.doc, fullPages, null, exportCtrl);
  }

  function openSaveSheet() {
    if (!ED) return;
    const base = (ED.doc.sourceName || 'document').replace(/\.pdf$/i, '');
    const defaultName = base + '-edited.pdf';
    let canOverwrite = false;
    try { canOverwrite = !!(window.Android && Android.canOverwriteActive && Android.canOverwriteActive()); } catch { }

    sheet(`
      <h3>Save PDF</h3>
      <p class="mu" style="margin-top:0">${ED.pages.length} page${ED.pages.length > 1 ? 's' : ''} · Original file remains unchanged unless you choose Overwrite.</p>
      <label class="f">FILE NAME</label>
      <input class="in" id="wp-save-name" value="${escapeHtml(defaultName)}">
      <button class="btn" data-a="wpsave-copy">Save copy (Downloads)</button>
      <button class="btn g" data-a="wpsave-as">Save As…</button>
      ${canOverwrite ? `<button class="btn g" data-a="wpsave-over" style="color:#ffb020">Overwrite original (${escapeHtml(ED.doc.sourceName)})</button>` : ''}
      <button class="btn g" data-a="wpsave-share">Share PDF</button>
      <button class="btn g" data-a="wpsave-preview">Preview exported PDF</button>
    `);
  }

  async function runBridgeSave(mode, name, bytes) {
    const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const AND = window.Android;
    if (mode === 'saveas' && AND && AND.saveAsBegin) {
      AND.saveAsBegin(name, 'application/pdf');
      const CH = 393216;
      for (let i = 0; i < buf.length; i += CH) {
        const sl = buf.subarray(i, i + CH);
        let bin = '';
        for (let j = 0; j < sl.length; j += 32768) bin += String.fromCharCode.apply(null, sl.subarray(j, j + 32768));
        AND.saveAsChunk(btoa(bin));
      }
      AND.saveAsEnd();
      return true;
    }
    if (mode === 'overwrite' && AND && AND.saveOverwriteBegin) {
      AND.saveOverwriteBegin();
      const CH = 393216;
      for (let i = 0; i < buf.length; i += CH) {
        const sl = buf.subarray(i, i + CH);
        let bin = '';
        for (let j = 0; j < sl.length; j += 32768) bin += String.fromCharCode.apply(null, sl.subarray(j, j + 32768));
        AND.saveOverwriteChunk(btoa(bin));
      }
      AND.saveOverwriteEnd();
      return true;
    }
    if (mode === 'share' && typeof shareBlob === 'function') {
      await shareBlob(name, new Blob([buf], { type: 'application/pdf' }));
      return true;
    }
    if (typeof saveBlob === 'function') {
      return await saveBlob(name, new Blob([buf], { type: 'application/pdf' }));
    }
    return false;
  }

  document.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]');
    if (!a || !ED) return;
    const k = a.dataset.a;
    if (!k.startsWith('wpsave-')) return;
    e.stopImmediatePropagation();
    const rawName = ($('#wp-save-name') && $('#wp-save-name').value.trim()) || ((ED.doc.sourceName || 'document').replace(/\.pdf$/i, '') + '-edited.pdf');
    const name = rawName.replace(/[\\/:*?"<>|]+/g, '_').replace(/\.pdf$/i, '') + '.pdf';
    a.disabled = true;
    const origTxt = a.textContent;
    a.textContent = 'Exporting…';
    const shBody = $('#shb');
    let cancelBtn = null;
    const exportCtrl = {
      cancelled: false,
      onProgress(done, total) {
        if (total >= 8) a.textContent = `Exporting ${done}/${total}…`;
      }
    };
    if (shBody && ED.pages && ED.pages.length >= 8) {
      cancelBtn = document.createElement('button');
      cancelBtn.className = 'btn g';
      cancelBtn.id = 'wp-export-cancel';
      cancelBtn.textContent = 'Cancel Export';
      cancelBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        exportCtrl.cancelled = true;
        cancelBtn.disabled = true;
        cancelBtn.textContent = 'Cancelling…';
      });
      shBody.appendChild(cancelBtn);
    }
    try {
      const bytes = await buildExportedBytes(exportCtrl);
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      if (window.HIST_MGR && window.HIST_MGR.record) {
        await window.HIST_MGR.record({ name, tool: 'Edit PDF', bytes, pageCount: (ED.pages ? ED.pages.length : 0), mime: 'application/pdf' });
      } else if (typeof hrec === 'function') {
        hrec(name, 'Edit PDF', bytes.byteLength);
      }
      sheet();
      const markSavedClean = () => {
        ED._savedSinceOpen = true;
        ED._cleanBaseDoc = null;
        ED._cleanSig = computeDocSig(ED.doc);
        ED.dirty = false;
        clearEditorDraft();
      };
      if (k === 'wpsave-copy') {
        await runBridgeSave('copy', name, bytes);
        markSavedClean();
        if (window.__editingViewTabId && window.TabStore && TabStore.refreshViewTabFromBytes) {
          await TabStore.refreshViewTabFromBytes(window.__editingViewTabId, ab);
        }
      } else if (k === 'wpsave-as') {
        if (window.Android && Android.saveAsBegin) {
          await runBridgeSave('saveas', name, bytes);
          markSavedClean();
        } else {
          // Browser fallback download
          const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
          const lnk = document.createElement('a');
          lnk.href = url; lnk.download = name; lnk.click();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          toast('Saved ' + name);
          markSavedClean();
        }
      } else if (k === 'wpsave-over') {
        await runBridgeSave('overwrite', name, bytes);
        markSavedClean();
        if (window.DOC_SESSION) await DOC_SESSION.setCurrentPdf({ name: ED.doc.sourceName, b: ab }, 'overwrite');
        if (window.__editingViewTabId && window.TabStore && TabStore.refreshViewTabFromBytes) {
          await TabStore.refreshViewTabFromBytes(window.__editingViewTabId, ab);
        }
      } else if (k === 'wpsave-share') {
        await runBridgeSave('share', name, bytes);
      } else if (k === 'wpsave-preview') {
        if (typeof openViewer === 'function') {
          await openViewer({ name, b: ab, type: 'application/pdf' });
        }
      }
    } catch (err) {
      if (err && err.message === 'EXPORT_CANCELLED') {
        toast('Export cancelled');
      } else {
        toast('Export error: ' + (err.message || err));
      }
    }
    if (cancelBtn && cancelBtn.parentNode) cancelBtn.remove();
    a.disabled = false;
    a.textContent = origTxt;
  }, true);

  function revokeAllEditorMedia(ed) {
    if (!ed) return;
    const urls = new Set(ed._objectUrls || []);
    const collect = (blocks) => {
      for (const b of blocks || []) {
        if (b && b.kind === 'image' && b.objectUrl) urls.add(b.objectUrl);
      }
    };
    if (ed.doc) collect(ed.doc.blocks);
    if (ed._resolvedPages) {
      for (const blks of ed._resolvedPages.values()) collect(blks);
    }
    if (ed.undo) for (const s of ed.undo) collect(s.blocks);
    if (ed.redo) for (const s of ed.redo) collect(s.blocks);
    for (const u of urls) {
      try { URL.revokeObjectURL(u); } catch { }
    }
    if (ed._objectUrls) ed._objectUrls.length = 0;
    if (ed._mCache) ed._mCache.clear();
    if (ed._hiResBgCache) {
      for (const c of ed._hiResBgCache.values()) { try { c.width = c.height = 0; } catch { } }
      ed._hiResBgCache.clear();
    }
    if (ed._hiResBgPending) ed._hiResBgPending.clear();
    if (ed._resolvedPages) ed._resolvedPages.clear();
    if (ed.hydratedPages) ed.hydratedPages.clear();
    if (ed.pdfCtrl) {
      try { ed.pdfCtrl.destroy(); } catch { }
      ed.pdfCtrl = null;
    }
    document.querySelectorAll('#wp-root .wp-preview-cv').forEach((cv) => { cv.width = cv.height = 1; });
  }

  function syncOcrBannerUi() {
    if (!ED) return;
    const root = $('#wp-root');
    if (!root) return;
    // Per UI cleanup: remove any legacy OCR badges/banners during normal editing
    const badge = root.querySelector('.wp-badge');
    if (badge) badge.remove();
    const ocrBar = root.querySelector('.wp-ocr-bar');
    if (ocrBar) ocrBar.remove();
  }

  async function openWordEditor(fileObj) {
    if (!fileObj || !fileObj.b) return toast('No PDF selected');
    if (ED) {
      if (ED._cleanups) ED._cleanups.forEach((fn) => { try { fn(); } catch { } });
      if (ED._altPdfDocs) {
        ED._altPdfDocs.forEach((p) => { try { p.then((d) => d && d.destroy && d.destroy()); } catch { } });
        ED._altPdfDocs.clear();
      }
      revokeAllEditorMedia(ED);
    }
    ED = null;
    S.tool = 'edit';
    S.res = null;

    const m = $('#m');
    const nv = $('#nv');
    if (nv) nv.style.display = 'none';
    m.className = 'edmode';
    if (typeof window.tbChip === 'function') window.tbChip();
    m.innerHTML = `<div class="bar"><button class="rd" data-a="back">${ic('back')}</button><h2 style="flex:1">Edit PDF</h2></div><div class="card2" style="text-align:center;padding:34px 16px"><div class="ldspin"></div><b style="display:block;margin-top:14px" id="wp-ld-msg">Opening Word-style editor…</b><span class="mu" style="font-size:12px">${escapeHtml(fileObj.name || 'document.pdf')}</span></div>`;

    try {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 75))]);
    } catch { }

    let myEd = null;
    try {
      const ctrl = await window.PDF_STRUCT.openPdfProgressive(fileObj.b, fileObj.name || 'document.pdf', {
        onBatchReady(patches, stats) {
          if (!ED || ED !== myEd || S.tool !== 'edit') return;
          const newlyResolved = [];
          for (const pt of patches) {
            if (!pt.isPendingOcr) {
              ED._resolvedPages.set(pt.sourcePage, pt.blocks);
              newlyResolved.push(...pt.blocks);
            }
            const blocks = ED.doc.blocks;
            for (let i = blocks.length - 1; i >= 0; i--) {
              const b = blocks[i];
              if (b.sourcePage === pt.sourcePage && (b.kind === 'pending-page' || b.kind === 'scanned-pending' || b.isPlaceholder)) {
                blocks.splice(i, 1, ...pt.blocks);
              }
            }
            if (pt.isOcr && !pt.isPendingOcr) ED.doc.sourceKind = ED.doc.nativePages > 0 ? 'mixed' : 'ocr';
          }
          if (stats.pendingOcr > 0) ED.bgStatusText = `Preparing ${stats.ocrCompleted}/${stats.ocrTotal}`;
          else if (stats.pendingExtract > 0) ED.bgStatusText = `Loading ${stats.extractedPages}/${stats.totalPages}`;
          else ED.bgStatusText = '';

          syncOcrBannerUi();
          if (newlyResolved.length) {
            premeasureParagraphsBatch($('#wp-measure'), ED.doc, newlyResolved);
          }
          const wasDirty = ED.dirty;
          if (!wasDirty && !ED.undo.length && !ED._savedSinceOpen) {
            ED._cleanSig = computeDocSig(ED.doc);
          }
          const sel = window.getSelection();
          const vp = $('#wp-vp');
          const selInVp = !!(sel && sel.rangeCount && vp && vp.contains(sel.anchorNode));
          const anchor = selInVp ? captureAnchor() : null;
          ED.renderEpoch = (ED.renderEpoch || 1) + 1;
          repaginateAndRender(anchor, selInVp);
          if (!wasDirty && !ED.undo.length && !ED._savedSinceOpen) {
            ED.dirty = false;
            if (typeof window.TB_SYNC_DIRTY === 'function') window.TB_SYNC_DIRTY();
          }
          if (!ED.lastAnchor) {
            const firstPara = findAllEditableParas(ED.doc.blocks)[0];
            if (firstPara) {
              ED.lastAnchor = { wholeDoc: false, startBid: firstPara.id, startOff: 0, endBid: firstPara.id, endOff: 0 };
              syncToolbarUI();
            }
          }
        },
        onAllDone(finalDoc) {
          if (!ED || ED !== myEd || S.tool !== 'edit') return;
          ED.bgDone = true;
          ED.bgStatusText = '';
          const hdrChanged = ED.doc.headerText !== finalDoc.headerText || ED.doc.footerText !== finalDoc.footerText;
          ED.doc.sourceKind = finalDoc.sourceKind;
          ED.doc.ocrPages = finalDoc.ocrPages;
          ED.doc.nativePages = finalDoc.nativePages;
          ED.doc.headerText = finalDoc.headerText;
          ED.doc.footerText = finalDoc.footerText;
          ED.doc.diagnostics = finalDoc.diagnostics || ED.doc.diagnostics;
          if (ED.doc.diagnostics) window.__WP_LAST_DIAGNOSTICS = ED.doc.diagnostics;
          syncOcrBannerUi();
          if (hdrChanged) {
            ED.renderEpoch = (ED.renderEpoch || 1) + 1;
            const sel = window.getSelection();
            const vp = $('#wp-vp');
            const selInVp = !!(sel && sel.rangeCount && vp && vp.contains(sel.anchorNode));
            repaginateAndRender(selInVp ? captureAnchor() : null, selInVp);
          } else {
            updatePageCounter();
          }
          setTimeout(() => { if (ED === myEd) flushDiskMetricsCache(); }, 60);
          if (ED && !ED._savedSinceOpen) {
            if (!ED.undo.length) {
              ED._cleanSig = computeDocSig(ED.doc);
              ED.dirty = false;
              ED._cleanBaseDoc = null;
            } else if (ED._cleanBaseDoc) {
              ED._cleanSig = computeDocSig({
                ...ED.doc,
                blocks: upgradeBlocksFromResolved(ED._cleanBaseDoc.blocks),
                floatObjs: ED._cleanBaseDoc.floatObjs,
                pageDrawings: ED._cleanBaseDoc.pageDrawings,
                pageSetup: { ...ED.doc.pageSetup, margins: ED._cleanBaseDoc.margins }
              });
              ED._cleanBaseDoc = null;
            }
          }
        }
      });

      if (S.tool !== 'edit') {
        ctrl.destroy();
        return; // User navigated back while loading
      }

      const initPending = !ctrl.allDoneSync && !ctrl.fromCache && (ctrl.docModel.originalPageCount > 1 || ctrl.docModel.sourceKind === 'ocr');
      if (!ctrl.docModel.floatObjs) ctrl.docModel.floatObjs = [];
      if (!ctrl.docModel.pageDrawings) ctrl.docModel.pageDrawings = {};
      myEd = {
        doc: ctrl.docModel,
        pages: [],
        scale: 1,
        curPage: 1,
        dirty: false,
        composing: false,
        pendingStyle: null,
        wholeDocSelected: false,
        selectedImageId: null,
        selectedObjectId: null,
        drawTool: null,
        drawColor: '#e11d48',
        drawSize: 3,
        stickerColor: '#2f6bff',
        lastAnchor: null,
        lastSyncAnchor: null,
        savedAnchorBeforeSelect: null,
        popover: null,
        undo: [],
        redo: [],
        pdfCtrl: ctrl,
        bgPromise: ctrl.bgPromise,
        bgDone: !!(ctrl.allDoneSync || ctrl.fromCache),
        bgStatusText: initPending ? 'Loading…' : '',
        _objectUrls: [],
        _mCache: new Map(),
        _diskMetricsMap: new Map(),
        _metricsDirty: false,
        _resolvedPages: new Map(),
        hydratedPages: new Set(),
        renderEpoch: 1,
        _cleanups: []
      };
      ED = myEd;

      if (ctrl.cachedMetrics) hydrateDiskMetrics(ctrl.cachedMetrics);

      renderEditorShell(m);
      ED.scale = computeFitScale();
      const fit = ED.scale;
      const zv = $('#wp-zv');
      if (zv) zv.textContent = '100%';

      const measurer = $('#wp-measure');
      premeasureParagraphsBatch(measurer, ED.doc, ED.doc.blocks);
      ED.pages = paginateDocModel(ED.doc, measurer, false);
      renderDomPages();
      wireEditorEvents();
      ED._cleanSig = computeDocSig(ED.doc);
      ED.dirty = false;
      ED._draftKey = `${fileObj.name || 'document.pdf'}|${fileObj.b.byteLength || 0}`;
      loadEditorDraft(ED._draftKey).then((draft) => {
        if (!draft || !ED || ED !== myEd || S.tool !== 'edit') return;
        window.__wpPendingDraft = draft;
        const when = new Date(draft.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        sheet(`<h3>Restore unsaved draft?</h3><p class="mu" style="margin-top:0">Found an unsaved editing draft from ${escapeHtml(when)} for ${escapeHtml(fileObj.name || 'this PDF')}.</p><button class="btn" data-a="wp-draft-restore">Restore Draft</button><button class="btn g" data-a="wp-draft-discard">Discard Draft</button>`);
      });
      if (ED._metricsDirty && ctrl.allDoneSync) {
        setTimeout(() => { if (ED === myEd) flushDiskMetricsCache(); }, 60);
      }

      const firstPara = findAllEditableParas(ED.doc.blocks)[0];
      if (firstPara) {
        ED.lastAnchor = { wholeDoc: false, startBid: firstPara.id, startOff: 0, endBid: firstPara.id, endOff: 0 };
        syncToolbarUI();
      }
      // Preserve user zoom & scroll across soft-keyboard height changes; only refit on width/orientation change
      let prevResizeW = window.innerWidth || 0;
      const onResize = () => {
        if (!ED) return;
        const curW = window.innerWidth || 0;
        const vpEl = $('#wp-vp');
        const savedScroll = vpEl ? vpEl.scrollTop : 0;
        if (Math.abs(curW - prevResizeW) > 12) {
          prevResizeW = curW;
          const nextFit = computeFitScale();
          if (!ED._userZoomed) {
            ED.scale = nextFit;
            const zv2 = $('#wp-zv');
            if (zv2) zv2.textContent = '100%';
            renderDomPages();
          }
        }
        if (ED._pendingInsertPi != null && vpEl && vpEl.clientHeight > 0) {
          jumpToPageIndex(ED._pendingInsertPi);
          return;
        }
        if (vpEl && savedScroll > 0 && Math.abs(vpEl.scrollTop - savedScroll) > 12) {
          vpEl.scrollTop = savedScroll;
        }
        ensureActiveCaretVisible(24);
      };
      addEventListener('resize', onResize);
      ED._cleanups.push(() => removeEventListener('resize', onResize));
      const onHideSave = () => { if (ED && ED === myEd && ED.dirty) saveEditorDraft(); };
      document.addEventListener('visibilitychange', onHideSave);
      addEventListener('pagehide', onHideSave);
      ED._cleanups.push(() => { document.removeEventListener('visibilitychange', onHideSave); removeEventListener('pagehide', onHideSave); });
    } catch (err) {
      if (err && /password/i.test(err.message || err.name || '')) {
        sheet(`
          <h3>Password required</h3>
          <p class="mu" style="margin-top:0">This PDF is encrypted. Unlock it first before editing.</p>
          <button class="btn" data-a="wp-unlock">Unlock PDF</button>
          <button class="btn g" data-a="sheetx">Cancel</button>
        `);
      } else {
        toast('Could not open PDF for editing: ' + (err.message || 'Invalid file'));
      }
      S.tool = null;
      render();
    }
  }

  function closeWordEditor(force) {
    if (!ED) return true;
    closeImageContextMenu();
    ED._pendingInsertPi = null;
    syncWordDirty();
    if (!force && ED.dirty) {
      sheet(`
        <h3>Save changes?</h3>
        <p class="mu" style="margin-top:0">Save your edits to this PDF before leaving?</p>
        <div class="acts" style="gap:8px;margin-top:10px">
          <button class="btn g" data-a="sheetx">Cancel</button>
          <button class="btn g" data-a="wp-disc-leave" style="color:#ff6b6b">Discard</button>
          <button class="btn" data-a="wp-save-leave">Save</button>
        </div>
      `);
      return false;
    }
    if (ED._cleanups) ED._cleanups.forEach((fn) => { try { fn(); } catch { } });
    clearTimeout(_draftTimer);
    if (force) clearEditorDraft();
    flushDiskMetricsCache();
    if (ED._altPdfDocs) {
      ED._altPdfDocs.forEach((p) => { try { p.then((d) => d && d.destroy && d.destroy()); } catch { } });
      ED._altPdfDocs.clear();
    }
    revokeAllEditorMedia(ED);
    ED = null;
    window.__wpPendingDraft = null;
    S.tool = null;
    S.res = null;
    const rootEl = document.getElementById('wp-root');
    if (rootEl) rootEl.remove();
    const mEl = document.getElementById('m');
    if (mEl) {
      mEl.className = '';
      [...mEl.children].forEach((ch) => {
        if (!ch.classList || !ch.classList.contains('pp-pane')) ch.remove();
      });
      mEl.scrollTop = 0;
    }
    const nvEl = document.getElementById('nv');
    if (nvEl) nvEl.style.display = '';
    if (typeof window.TB_ON_WE_CLOSE === 'function') window.TB_ON_WE_CLOSE();
    if (typeof render === 'function') render();
    if (typeof window.tbChip === 'function') window.tbChip();
    return true;
  }

  function suspendTabSnapshot() {
    if (!ED) return null;
    const vp = $('#wp-vp');
    const snap = {
      doc: ED.doc,
      scale: ED.scale,
      curPage: ED.curPage,
      scrollTop: vp ? vp.scrollTop : 0,
      dirty: ED.dirty,
      undo: ED.undo,
      redo: ED.redo,
      pdfCtrl: ED.pdfCtrl,
      bgPromise: ED.bgPromise,
      bgDone: ED.bgDone,
      bgStatusText: ED.bgStatusText,
      _objectUrls: ED._objectUrls,
      _mCache: ED._mCache,
      _diskMetricsMap: ED._diskMetricsMap,
      _resolvedPages: ED._resolvedPages,
      _draftKey: ED._draftKey
    };
    if (ED._cleanups) ED._cleanups.forEach((fn) => { try { fn(); } catch { } });
    ED = null;
    return snap;
  }

  function restoreTabSnapshot(snap) {
    if (!snap || !snap.doc) return false;
    if (ED) {
      if (ED._cleanups) ED._cleanups.forEach((fn) => { try { fn(); } catch { } });
    }
    S.tool = 'edit';
    S.res = null;
    const m = $('#m');
    const nv = $('#nv');
    if (nv) nv.style.display = 'none';
    m.className = 'edmode';
    if (typeof window.tbChip === 'function') window.tbChip();
    ED = {
      ...snap,
      pages: [],
      composing: false,
      pendingStyle: null,
      wholeDocSelected: false,
      selectedImageId: null,
      selectedObjectId: null,
      drawTool: null,
      drawColor: '#e11d48',
      drawSize: 3,
      stickerColor: '#2f6bff',
      lastAnchor: null,
      lastSyncAnchor: null,
      savedAnchorBeforeSelect: null,
      popover: null,
      hydratedPages: new Set(),
      renderEpoch: 1,
      _cleanups: []
    };
    renderEditorShell(m);
    const measurer = $('#wp-measure');
    ED.pages = paginateDocModel(ED.doc, measurer, false);
    const fit = computeFitScale();
    const zv = $('#wp-zv');
    if (zv) zv.textContent = Math.round(((ED.scale || fit) / fit) * 100) + '%';
    renderDomPages();
    wireEditorEvents();
    const vp = $('#wp-vp');
    if (vp && snap.scrollTop) vp.scrollTop = snap.scrollTop;
    syncToolbarUI();
    updatePageCounter(ED.curPage || 1);
    return true;
  }

  document.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]');
    if (!a) return;
    const k = a.dataset.a;
    if (k === 'wp-draft-restore' && ED && window.__wpPendingDraft) {
      const dr = window.__wpPendingDraft;
      window.__wpPendingDraft = null;
      sheet();
      pushUndo();
      const origById = new Map((ED.doc.blocks || []).map((b) => [b.id, b]));
      ED.doc.blocks = cloneDocBlocks((dr.blocks || []).map((b) => {
        const orig = origById.get(b.id);
        if (orig && b.kind === 'preserved-page') {
          const imById = new Map((orig.images || []).map((im) => [im.id, im]));
          const restoredImgs = (b.images || []).map((im) => {
            const oIm = imById.get(im.id);
            return oIm ? { ...oIm, ...im, bytes: oIm.bytes } : im;
          });
          return { ...orig, overlays: b.overlays || orig.overlays, images: restoredImgs.length ? restoredImgs : orig.images };
        }
        if (orig && b.kind === 'image') return { ...orig, ...b, bytes: orig.bytes, imageBytes: orig.imageBytes };
        return b;
      }));
      if (Array.isArray(dr.floatObjs)) ED.doc.floatObjs = dr.floatObjs;
      if (dr.pageDrawings) ED.doc.pageDrawings = dr.pageDrawings;
      if (dr.margins) ED.doc.pageSetup.margins = { ...dr.margins };
      repaginateAndRender(null, false);
      toast('Restored unsaved draft');
    } else if (k === 'wp-draft-discard') {
      window.__wpPendingDraft = null;
      sheet();
      clearEditorDraft();
    } else if (k === 'wp-disc-leave') {
      sheet();
      closeWordEditor(true);
    } else if (k === 'wp-save-leave') {
      sheet();
      a.disabled = true;
      try {
        const bytes = await buildExportedBytes();
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const name = (ED.doc.sourceName || 'document.pdf').replace(/[\\/:*?"<>|]+/g, '_');
        await runBridgeSave(window.__editingViewTabId ? 'overwrite' : 'copy', name, bytes);
        if (window.HIST_MGR && window.HIST_MGR.record) {
          await window.HIST_MGR.record({ name, tool: 'Edit PDF', bytes, pageCount: (ED.pages ? ED.pages.length : 0), mime: 'application/pdf' }).catch(() => { });
        }
        if (window.__editingViewTabId && window.TabStore && TabStore.refreshViewTabFromBytes) {
          await TabStore.refreshViewTabFromBytes(window.__editingViewTabId, ab);
        }
        ED._cleanSig = computeDocSig(ED.doc);
        ED.dirty = false;
        clearEditorDraft();
        closeWordEditor(true);
      } catch (err) {
        toast('Could not save PDF: ' + (err.message || err));
      } finally {
        a.disabled = false;
      }
    } else if (k === 'wp-unlock') {
      sheet();
      const cur = window.DOC_SESSION && window.DOC_SESSION.getActivePdf();
      if (typeof openTool === 'function') openTool('unlock', cur ? [cur] : []);
    }
  });

  function popPopover() {
    if (!ED) return false;
    if (ED.drawTool) {
      exitDrawMode(false);
      return true;
    }
    const stack = ED._popStack;
    if (stack && stack.length > 0) {
      const prev = stack.pop();
      openPopover(prev, true);
      return true;
    }
    if (ED.popover) {
      openPopover(null);
      return true;
    }
    return false;
  }

  function handleWordEditorBack() {
    if (!ED) return false;
    const vp = $('#wp-vp');
    const ae = document.activeElement;
    if (ae && vp && vp.contains(ae) && (ae.isContentEditable || ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT')) {
      try { ae.blur(); } catch { }
      if (window.Android && typeof Android.hideKeyboard === 'function') { try { Android.hideKeyboard(); } catch { } }
      return true;
    }
    const cropOvl = $('#wp-crop-ovl');
    if (cropOvl) {
      const x = cropOvl.querySelector('#wpc-x');
      if (x) x.click(); else cropOvl.remove();
      return true;
    }
    const sh = $('#sheet');
    if (sh && sh.classList.contains('on')) {
      if (typeof window.sheet === 'function') window.sheet();
      return true;
    }
    if (document.getElementById('wp-img-ctx')) {
      closeImageContextMenu();
      return true;
    }
    if (popPopover()) return true;
    if (ED.selectedObjectId || ED.selectedImageId) {
      selectEditorObject(null);
      return true;
    }
    closeWordEditor(false);
    return true;
  }

  window.WORD_EDITOR = {
    open: openWordEditor,
    close: closeWordEditor,
    handleBack: handleWordEditorBack,
    popPopover,
    hasSelectedObject: () => !!(ED && (ED.selectedObjectId || ED.selectedImageId)),
    clearSelection: () => { if (ED) selectEditorObject(null); },
    isActive: () => !!ED,
    isDirty: () => !!(ED && ED.dirty),
    getState: () => ED,
    suspendTabSnapshot,
    restoreTabSnapshot,
    undo,
    redo,
    applyFormatting,
    insertTextAtCursor,
    selectObject: selectEditorObject,
    selectAllDocument,
    inspectSelectionFormatting,
    buildExportedBytes,
    repaginate: () => repaginateAndRender(captureAnchor(), false),
    restoreAnchor,
    captureAnchor
  };
})();
