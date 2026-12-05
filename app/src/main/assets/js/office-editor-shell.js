/**
 * Shared Dark-Theme Office Editor Shell
 * Implements: Top Bar + Optional Find Bar + Flex Body + Flex Bottom Pill Toolbar,
 * Keyboard-Aware visualViewport Layout & Slim Keyboard Pill Mode, Shared PinchZoom Controller,
 * Vertical Scrubber Helper, Docked Find & Replace Bar, Undo/Redo Stack, Color Picker,
 * Trimmed File Menu (F11), Unsaved Changes Dialog, and Zoom Toast.
 * Zero AI features by design.
 */
(function () {
  if (window.OFFICE_EDITOR_SHELL) return;

  const ACCENTS = {
    docx: '#2f6bff',
    doc: '#2f6bff',
    pptx: '#ea580c',
    ppt: '#ea580c',
    xlsx: '#16a34a',
    xls: '#16a34a'
  };

  const THEME_ROWS = [
    ['#ffffff', '#000000', '#e7e6e6', '#44546a', '#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'],
    ['#f2f2f2', '#7f7f7f', '#d0cece', '#d6dce4', '#d9e2f3', '#fbe5d6', '#ededed', '#fff2cc', '#deebf7', '#e2efda'],
    ['#d9d9d9', '#595959', '#aeaaaa', '#acb9ca', '#b4c6e7', '#f8cbad', '#dbdbdb', '#ffe699', '#bdd7ee', '#c6e0b4'],
    ['#bfbfbf', '#3f3f3f', '#757171', '#8497b0', '#8ea9db', '#f4b084', '#c9c9c9', '#ffd966', '#9bc2e6', '#a9d08e'],
    ['#a6a6a6', '#262626', '#3a3838', '#333f4f', '#2f5597', '#c65911', '#7b7b7b', '#bf8f00', '#2e75b6', '#548235'],
    ['#7f7f7f', '#0d0d0d', '#161616', '#222b35', '#1f3864', '#833c0c', '#525252', '#806000', '#1f4e78', '#375623']
  ];

  const STANDARD_COLORS = ['#c00000', '#ff0000', '#ffc000', '#ffff00', '#92d050', '#00b050', '#00b0f0', '#0070c0', '#002060', '#7030a0'];

  function ensureStyles() {
    if (document.getElementById('oe-shell-css')) return;
    const st = document.createElement('style');
    st.id = 'oe-shell-css';
    st.textContent = `
      .oe-root,.oe-root *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
      .oe-root{position:fixed;inset:0;width:100%;height:100vh;z-index:26;display:flex;flex-direction:column;background:#111216;color:#f5f5f7;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;overscroll-behavior:none}
      .oe-top{flex:none;display:flex;align-items:center;gap:4px;padding:calc(6px + var(--sat,0px)) 8px 6px;background:#1c1d20;border-bottom:1px solid #2b2d33;z-index:18;min-height:46px}
      .oe-ib{width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:#e5e7eb;display:grid;place-items:center;cursor:pointer;flex:none;font-size:17px}
      .oe-ib:active{background:rgba(255,255,255,.1)}
      .oe-ib.dim{opacity:.35;pointer-events:none}
      .oe-title{flex:1;min-width:0;padding:0 4px}
      .oe-title b{display:block;font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#f9fafb}
      .oe-title small{display:block;font-size:11px;color:#9ca3af;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .oe-stats{flex:1;min-width:0;padding:4px 8px;border-radius:8px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);color:#f3f4f6;font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;user-select:none}
      .oe-stats:active{background:rgba(255,255,255,.12)}
      .oe-fill-banner{flex:1;min-width:0;font-size:13px;font-weight:700;color:#e2e8f0;padding:0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .oe-save{border:0;border-radius:10px;padding:7px 12px;font-size:12.5px;font-weight:800;color:#fff;cursor:pointer;flex:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:32px}
      .oe-save svg{width:15px;height:15px;flex:none}
      .oe-save.chk{border-radius:18px;padding:6px 12px}
      .oe-save.chk.dimmed{opacity:.48;padding:6px 9px}
      .oe-spacer{flex:1;min-width:4px}
      .oe-cntbox{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 4px;border:1.8px solid currentColor;border-radius:5px;font-size:11px;font-weight:800;line-height:1}
      .oe-findbar{flex:none;background:#18191e;border-bottom:1px solid #2d3038;padding:6px 8px;display:flex;flex-direction:column;gap:5px;z-index:17}
      .oe-fb-row{display:flex;align-items:center;gap:5px}
      .oe-fb-inp{flex:1;min-width:0;height:32px;border-radius:8px;border:1px solid #353842;background:#101115;color:#f3f4f6;padding:0 9px;font-size:12.5px;outline:none}
      .oe-fb-inp:focus{border-color:#60a5fa}
      .oe-fb-cnt{font-size:11px;font-weight:700;color:#9ca3af;min-width:52px;text-align:center;white-space:nowrap}
      .oe-fb-btn{height:30px;min-width:30px;padding:0 8px;border-radius:7px;border:1px solid #353842;background:#24262e;color:#e5e7eb;font-size:12px;font-weight:700;cursor:pointer;display:grid;place-items:center;flex:none}
      .oe-fb-btn.on{border-color:#60a5fa;background:rgba(47,107,255,.22);color:#93c5fd}
      .oe-fb-btn.pri{border:0;color:#fff}
      .oe-fb-chk{display:flex;align-items:center;gap:3px;font-size:11px;color:#cbd5e1;white-space:nowrap;cursor:pointer}
      .oe-body{position:relative;flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
      .oe-pill-wrap{flex:none;display:flex;justify-content:center;padding:5px 8px calc(8px + var(--oe-nav-sab,0px));background:#111216;border-top:1px solid rgba(255,255,255,.06);z-index:18;transition:opacity .15s ease}
      .oe-pill-wrap.kbd{padding:4px 8px 6px}
      .oe-pill-wrap.dim{opacity:.38;pointer-events:none}
      .oe-pill{max-width:calc(100vw - 16px);background:rgba(28,29,32,.97);border:1px solid rgba(255,255,255,.11);border-radius:20px;box-shadow:0 6px 20px rgba(0,0,0,.45);padding:4px 12px;display:flex;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;-webkit-overflow-scrolling:touch;mask-image:linear-gradient(90deg,transparent 0,#000 10px,#000 calc(100% - 10px),transparent 100%);-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 10px,#000 calc(100% - 10px),transparent 100%)}
      .oe-pill::-webkit-scrollbar{display:none}
      .oe-pdiv{width:1px;height:26px;background:rgba(255,255,255,.16);margin:0 4px;flex:none}
      .oe-pbtn{border:0;background:transparent;color:#d1d5db;min-width:48px;min-height:48px;padding:5px 6px;border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:10px;font-weight:600;cursor:pointer;position:relative;flex:none;white-space:nowrap}
      .oe-pbtn.slim{flex-direction:row;min-width:38px;padding:6px 10px;font-size:12px;gap:5px}
      .oe-pbtn.on{background:rgba(255,255,255,.14);color:#fff}
      .oe-pbtn.dim{opacity:.38}
      .oe-pbtn:active{background:rgba(255,255,255,.18)}
      .oe-pbtn svg{width:19px;height:19px}
      .oe-pbtn .oe-cbar{position:absolute;bottom:2px;left:12px;right:12px;height:3px;border-radius:2px}
      .oe-pbtn.slim .oe-cbar{bottom:2px;left:8px;right:8px}
      .oe-pbtn-done{border:0;border-radius:13px;padding:7px 14px;font-size:12.5px;font-weight:800;color:#fff;cursor:pointer;flex:none;margin-left:4px}
      .oe-bd{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:42;display:flex;flex-direction:column;justify-content:flex-end}
      .oe-sh{background:#1f2024;color:#f3f4f6;border-radius:20px 20px 0 0;border-top:1px solid #33353e;max-height:84vh;display:flex;flex-direction:column;box-shadow:0 -12px 36px rgba(0,0,0,.6);padding-bottom:calc(10px + var(--oe-nav-sab,0px))}
      .oe-sh.tall{max-height:88vh}
      .oe-grab{width:38px;height:4px;border-radius:2px;background:#4b5563;margin:8px auto 4px;flex:none}
      .oe-sh-hd{display:flex;align-items:center;padding:4px 12px 8px;border-bottom:1px solid #2e3038;gap:8px}
      .oe-sh-hd b{flex:1;font-size:15.5px;font-weight:800}
      .oe-sh-body{overflow-y:auto;padding:10px 14px 14px;flex:1}
      .oe-tabs{display:flex;gap:14px;overflow-x:auto;scrollbar-width:none;border-bottom:1px solid #2e3038;padding-bottom:6px;margin-bottom:10px}
      .oe-tabs::-webkit-scrollbar{display:none}
      .oe-tab{border:0;background:none;color:#9ca3af;font-size:13.5px;font-weight:700;padding:4px 2px;cursor:pointer;white-space:nowrap;border-bottom:2px solid transparent}
      .oe-tab.on{color:#fff;border-bottom-color:var(--oe-acc,#2f6bff)}
      .oe-sec,.oe-cap{font-size:11.5px;font-weight:700;color:#9ca3af;margin:10px 0 6px;text-transform:uppercase;letter-spacing:.04em}
      .oe-fmt-row{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;padding:4px}
      .oe-fmt-btn{flex:1;min-width:44px;height:36px;border:1px solid #3c3e48;border-radius:10px;background:#202227;color:#f3f4f6;font-size:13px;font-weight:700;cursor:pointer}
      .oe-fmt-btn.on{border-color:var(--oe-acc,#2f6bff);background:rgba(47,107,255,.22);color:#fff}
      .oe-step{display:flex;align-items:center;gap:8px}
      .oe-step button{width:30px;height:28px;border-radius:8px;border:1px solid #3c3e48;background:#202227;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
      .oe-card{background:#292b30;border-radius:14px;padding:6px;margin-bottom:10px}
      .oe-row{width:100%;border:0;background:transparent;color:#f3f4f6;display:flex;align-items:center;justify-content:space-between;padding:11px 10px;border-radius:10px;font-size:14px;cursor:pointer;text-align:left;gap:10px}
      .oe-row:active{background:rgba(255,255,255,.07)}
      .oe-rlbl{flex:1;font-weight:600}
      .oe-rval{color:#9ca3af;font-size:13px;display:flex;align-items:center;gap:4px}
      .oe-sw{width:42px;height:24px;border-radius:12px;background:#4b5563;position:relative;border:0;cursor:pointer;flex:none;transition:background .15s}
      .oe-sw::after{content:'';position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .15s}
      .oe-sw.on{background:var(--oe-acc,#2f6bff)}
      .oe-sw.on::after{transform:translateX(18px)}
      .oe-grid10{display:grid;grid-template-columns:repeat(10,1fr);gap:5px}
      .oe-swch{width:100%;aspect-ratio:1/1;border-radius:6px;border:1px solid rgba(255,255,255,.15);cursor:pointer;display:grid;place-items:center;font-size:12px;font-weight:900}
      .oe-swch.on{outline:2px solid #fff;outline-offset:1px}
      .oe-qrow{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px}
      .oe-qbtn{border:0;background:#2b2d34;color:#f3f4f6;border-radius:14px;padding:12px 6px;display:flex;flex-direction:column;align-items:center;gap:6px;font-size:12px;font-weight:700;cursor:pointer}
      .oe-qbtn:active{background:#383b44}
      .oe-ztoast{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);padding:8px 16px;border-radius:18px;background:rgba(15,17,23,.9);border:1px solid rgba(255,255,255,.14);color:#fff;font-size:14px;font-weight:800;z-index:55;pointer-events:none;opacity:0;transition:opacity .15s;box-shadow:0 6px 20px rgba(0,0,0,.45)}
      .oe-ztoast.on{opacity:1}
      .oe-dlg-bd{position:fixed;inset:0;background:rgba(0,0,0,.58);z-index:60;display:grid;place-items:center;padding:20px}
      .oe-dlg{width:min(90vw,340px);background:#26272b;border:1px solid #3a3c45;border-radius:18px;padding:18px;color:#fff;box-shadow:0 16px 40px rgba(0,0,0,.6)}
      .oe-dlg h3{margin:0 0 8px;font-size:17px}
      .oe-dlg p{margin:0 0 16px;font-size:13.5px;color:#cbd5e1;line-height:1.45}
      .oe-dlg-acts{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
      .oe-dlg-btn{border:0;border-radius:10px;padding:9px 14px;font-size:13px;font-weight:700;cursor:pointer;background:#373941;color:#f3f4f6}
      .oe-dlg-btn.pri{background:var(--oe-acc,#2f6bff);color:#fff}
      .oe-dlg-btn.dan{background:#dc2626;color:#fff}
    `;
    document.head.appendChild(st);
  }

  function svgIcon(name) {
    const P = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
    switch (name) {
      case 'back': return P('<path d="M15 18l-6-6 6-6"/>');
      case 'undo': return P('<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>');
      case 'redo': return P('<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/>');
      case 'fit': return P('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>');
      case 'share': return P('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>');
      case 'menu': return P('<path d="M4 6h16M4 12h16M4 18h16"/>');
      case 'check': return P('<path d="M20 6L9 17l-5-5"/>');
      case 'x': return P('<path d="M18 6L6 18M6 6l12 12"/>');
      case 'chevD': return P('<path d="M6 9l6 6 6-6"/>');
      case 'chevR': return P('<path d="M9 6l6 6-6 6"/>');
      case 'chevL': return P('<path d="M15 18l-6-6 6-6"/>');
      case 'tools': return P('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>');
      case 'kbd': return P('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M7 16h10"/>');
      case 'bold': return P('<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>');
      case 'italic': return P('<line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/>');
      case 'underline': return P('<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" y1="20" x2="20" y2="20"/>');
      case 'fontc': return P('<path d="M5 17L12 4l7 13M8 12h8"/>');
      case 'fillc': return P('<path d="M19 11l-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2a2 2 0 0 0 2.8 0z"/><path d="M5 2l5 5"/><path d="M20 17s-2 2.4-2 3.5a2 2 0 0 0 4 0c0-1.1-2-3.5-2-3.5z"/>');
      case 'merge': return P('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16M8 12h8M10 10l-2 2 2 2M14 10l2 2-2 2"/>');
      case 'wrap': return P('<path d="M3 6h18M3 12h14a3 3 0 1 1 0 6h-4M15 16l-2 2 2 2M3 18h6"/>');
      case 'format': return P('<path d="M4 7V4h16v3M9 20h6M12 4v16"/>');
      case 'para': return P('<path d="M3 6h18M3 12h14M3 18h18"/>');
      case 'image': return P('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="M21 15l-5-5L5 20"/>');
      case 'plus': return P('<path d="M12 5v14M5 12h14"/>');
      case 'palette': return P('<circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1"/><circle cx="12" cy="8" r="1"/><circle cx="15" cy="10" r="1"/><circle cx="9" cy="14" r="1"/>');
      case 'find': return P('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/>');
      case 'print': return P('<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>');
      case 'save': return P('<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>');
      case 'pdf': return P('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/>');
      case 'info': return P('<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>');
      case 'lock': return P('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>');
      case 'slide': return P('<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M12 18v4M8 22h8"/>');
      case 'shape': return P('<rect x="3" y="3" width="9" height="9" rx="1"/><circle cx="16.5" cy="16.5" r="4.5"/>');
      case 'anim': return P('<polygon points="5 3 19 12 5 21 5 3"/>');
      case 'copy': return P('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>');
      case 'cut': return P('<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12"/>');
      case 'paste': return P('<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>');
      case 'filter': return P('<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>');
      case 'clear': return P('<path d="M20 5H9l-7 7 7 7h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/><line x1="18" y1="9" x2="12" y2="15"/><line x1="12" y1="9" x2="18" y2="15"/>');
      case 'fill': return P('<rect x="3" y="3" width="12" height="12" rx="1.5"/><path d="M15 9h5M18 6l3 3-3 3M9 15v5M6 18l3 3 3-3"/>');
      case 'rowIns': return P('<rect x="3" y="4" width="18" height="6" rx="1"/><path d="M12 13v7M8.5 16.5h7"/>');
      case 'rowDel': return P('<rect x="3" y="4" width="18" height="6" rx="1"/><path d="M9 17h6"/>');
      case 'more': return P('<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>');
      case 'goto': return P('<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>');
      case 'sparkles': return P('<path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8L12 3z"/><path d="M5 17l.9 2.1L8 20l-2.1.9L5 23l-.9-2.1L2 20l2.1-.9L5 17z"/><path d="M19 14l.8 1.7L21.5 16.5l-1.7.8L19 19l-.8-1.7-1.7-.8 1.7-.8L19 14z"/>');
      case 'wand': return P('<path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 6.2l1.4-1.4M17.8 11.8l1.4 1.4M12.2 6.2L10.8 4.8"/><path d="M3 21l9-9 3 3-9 9H3v-3z"/>');
      case 'newSlide': return P('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M12 8v8M8 12h8"/>');
      case 'textbox': return P('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 9h8M12 9v7"/>');
      case 'decFont': return P('<path d="M3 17l4.5-10L12 17M4.5 13.5h6"/><path d="M15 12h6"/>');
      case 'incFont': return P('<path d="M3 17l4.5-10L12 17M4.5 13.5h6"/><path d="M18 9v6M15 12h6"/>');
      case 'crop': return P('<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>');
      case 'saveImg': return P('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>');
      case 'layer': return P('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/>');
      case 'align': return P('<path d="M3 6h18M3 12h12M3 18h16"/>');
      case 'table': return P('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/>');
      case 'styleA': return P('<path d="M6 16L12 4l6 12M8.5 12h7"/><line x1="5" y1="20" x2="19" y2="20"/>');
      case 'selectCur': return P('<path d="M5 3l14 9-6 1.5L10.5 19z"/>');
      case 'edit': return P('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>');
      case 'comment': return P('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>');
      case 'layout': return P('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>');
      case 'play': return P('<polygon points="6 4 20 12 6 20 6 4"/>');
      case 'eyeOff': return P('<path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M1 1l22 22"/>');
      case 'camera': return P('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>');
      case 'trash': return P('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>');
      default: return P('<circle cx="12" cy="12" r="8"/>');
    }
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function escapeRegExp(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function isLightHex(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return false;
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 165;
  }

  class HistoryStack {
    constructor(limit = 60) {
      this.undo = [];
      this.redo = [];
      this.limit = limit;
    }
    push(snap) {
      if (snap == null) return;
      this.undo.push(snap);
      if (this.undo.length > this.limit) this.undo.shift();
      this.redo.length = 0;
    }
    canUndo() { return this.undo.length > 0; }
    canRedo() { return this.redo.length > 0; }
    stepUndo(curSnap) {
      if (!this.undo.length) return null;
      this.redo.push(curSnap);
      return this.undo.pop();
    }
    stepRedo(curSnap) {
      if (!this.redo.length) return null;
      this.undo.push(curSnap);
      return this.redo.pop();
    }
  }

  function showConfirmDialog({ title, message, buttons, accent }) {
    return new Promise((resolve) => {
      ensureStyles();
      const bd = document.createElement('div');
      bd.className = 'oe-dlg-bd';
      bd.style.setProperty('--oe-acc', accent || '#2f6bff');
      bd.innerHTML = `
        <div class="oe-dlg" role="dialog" aria-modal="true">
          <h3>${esc(title)}</h3>
          <p>${esc(message)}</p>
          <div class="oe-dlg-acts">
            ${buttons.map((b, i) => `<button class="oe-dlg-btn ${b.cls || ''}" data-bi="${i}">${esc(b.label)}</button>`).join('')}
          </div>
        </div>`;
      bd.addEventListener('click', (e) => {
        if (e.target === bd) { bd.remove(); resolve('cancel'); return; }
        const btn = e.target.closest('[data-bi]');
        if (btn) {
          const b = buttons[+btn.dataset.bi];
          const val = b ? (b.value !== undefined ? b.value : b.id) : undefined;
          bd.remove();
          resolve(val);
        }
      });
      document.body.appendChild(bd);
    });
  }

  function showZoomToast(root, pct) {
    let t = root.querySelector('.oe-ztoast');
    if (!t) {
      t = document.createElement('div');
      t.className = 'oe-ztoast';
      root.appendChild(t);
    }
    t.textContent = Math.round(pct) + '%';
    t.classList.add('on');
    clearTimeout(t._tm);
    t._tm = setTimeout(() => t.classList.remove('on'), 700);
  }

  /**
   * Shared PinchZoom Controller (F4 / F5)
   * Tracks Pointer Events with CSS touch-action: pan-x pan-y:
   * - 1 pointer = native tap, caret, or scroll (NEVER preventDefault on single-finger touch)
   * - 2 pointers = cancels in-progress tap/drag/selection & performs midpoint-anchored zoom clamped to [min, max]
   * - Double-tap = toggles fit-width (minFit or 1.0) <-> 200% (2.0) anchored at tap
   * - rAF-throttled transforms + centered % toast fading after 700ms
   */
  function createPinchZoom(container, targetEl, opts = {}) {
    if (!container || !targetEl) return null;
    const minScale = opts.minScale ?? 0.25;
    const maxScale = opts.maxScale ?? 4.0;
    const fitScale = opts.fitScale ?? 1.0;
    const sizerEl = opts.sizerEl || null;
    const customRender = typeof opts.onZoomFrame === 'function';
    const showPctToast = opts.onToast || (() => {});

    container.style.touchAction = 'pan-x pan-y';
    container.style.webkitTapHighlightColor = 'transparent';
    targetEl.style.transformOrigin = '0 0';

    const st = {
      s: opts.initialScale ?? 1.0,
      tx: 0,
      ty: 0,
      pinching: false,
      startS: 1,
      startDist: 1,
      startTx: 0,
      startTy: 0,
      raf: 0,
      lastTapT: 0,
      lastTapX: 0,
      lastTapY: 0,
      downPt: null
    };

    const ptrs = new Map();

    const getMetrics = () => {
      const vw = container.clientWidth || window.innerWidth || 360;
      const vh = container.clientHeight || window.innerHeight || 640;
      const cw = typeof opts.getContentWidth === 'function' ? opts.getContentWidth(st.s) : (targetEl.offsetWidth || vw);
      const ch = typeof opts.getContentHeight === 'function' ? opts.getContentHeight(st.s) : (targetEl.offsetHeight || vh);
      return { vw, vh, cw: Math.max(1, cw), ch: Math.max(1, ch) };
    };

    const clampXY = (tx, ty, s) => {
      const { vw, vh, cw, ch } = getMetrics();
      const sw = cw * s, sh = ch * s;
      const nx = sw <= vw ? (vw - sw) * 0.5 : Math.max(vw - sw, Math.min(0, tx));
      const ny = sh <= vh ? (opts.centerY && sh < vh ? (vh - sh) * 0.5 : 0) : Math.max(vh - sh, Math.min(0, ty));
      return { x: nx, y: ny };
    };

    const syncSizerAndScroll = (s, tx, ty) => {
      if (customRender) return;
      const { vw, vh, cw, ch } = getMetrics();
      const sw = cw * s, sh = ch * s;
      const padX = sw < vw ? (vw - sw) * 0.5 : 0;
      const padY = opts.centerY && sh < vh ? (vh - sh) * 0.5 : 0;
      if (sizerEl) {
        sizerEl.style.width = Math.max(vw, Math.ceil(sw)) + 'px';
        sizerEl.style.height = Math.max(vh, Math.ceil(sh)) + 'px';
      }
      targetEl.style.transformOrigin = '0 0';
      targetEl.style.transform = `translate3d(${padX.toFixed(1)}px, ${padY.toFixed(1)}px, 0) scale(${s.toFixed(4)})`;
      if (sw > vw) container.scrollLeft = Math.max(0, Math.min(sw - vw, -tx));
      else container.scrollLeft = 0;
      if (sh > vh) container.scrollTop = Math.max(0, Math.min(sh - vh, -ty));
      else container.scrollTop = 0;
      st.tx = sw <= vw ? padX : -container.scrollLeft;
      st.ty = sh <= vh ? padY : -container.scrollTop;
    };

    const applyLiveFrame = () => {
      st.raf = 0;
      if (customRender) {
        opts.onZoomFrame(st.s, st.tx, st.ty, st.pinching, st.fx, st.fy);
        return;
      }
      const { vw, vh, cw, ch } = getMetrics();
      const sw = cw * st.s, sh = ch * st.s;
      if (sizerEl) {
        sizerEl.style.width = Math.ceil(sw) + 'px';
        sizerEl.style.height = Math.ceil(sh) + 'px';
      }
      const cl = clampXY(st.tx, st.ty, st.s);
      st.tx = cl.x; st.ty = cl.y;
      if (st.pinching) {
        container.scrollLeft = 0;
        container.scrollTop = 0;
        targetEl.style.transform = `translate3d(${st.tx.toFixed(1)}px, ${st.ty.toFixed(1)}px, 0) scale(${st.s.toFixed(4)})`;
      } else {
        syncSizerAndScroll(st.s, st.tx, st.ty);
      }
    };

    const scheduleFrame = () => {
      if (!st.raf) st.raf = requestAnimationFrame(applyLiveFrame);
    };

    const setScale = (nextScale, fx, fy, showBadge = true) => {
      const { vw, vh, cw, ch } = getMetrics();
      const oldS = st.s;
      const newS = Math.max(minScale, Math.min(maxScale, nextScale));
      const ax = fx != null ? fx : vw * 0.5;
      const ay = fy != null ? fy : vh * 0.35;
      const curTx = customRender ? st.tx : (cw * oldS <= vw ? (vw - cw * oldS) * 0.5 : -container.scrollLeft);
      const curTy = customRender ? st.ty : (ch * oldS <= vh ? (opts.centerY ? (vh - ch * oldS) * 0.5 : 0) : -container.scrollTop);
      const r = newS / oldS;
      const rawX = ax - (ax - curTx) * r;
      const rawY = ay - (ay - curTy) * r;
      const cl = clampXY(rawX, rawY, newS);
      st.s = newS;
      st.tx = cl.x;
      st.ty = cl.y;
      if (customRender) {
        opts.onZoomFrame(st.s, st.tx, st.ty, false);
        if (opts.onZoomCommit) opts.onZoomCommit(st.s, st.tx, st.ty);
      } else {
        syncSizerAndScroll(st.s, st.tx, st.ty);
        if (opts.onZoomCommit) opts.onZoomCommit(st.s, st.tx, st.ty);
      }
      if (showBadge) showPctToast(newS * 100);
    };

    const beginPinchAt = (fx0, fy0, dist0) => {
      try { window.getSelection()?.removeAllRanges?.(); } catch (_) {}
      if (opts.onPinchStart) opts.onPinchStart(fx0, fy0);
      st.pinching = true;
      st.downPt = null;
      st.fx = fx0;
      st.fy = fy0;
      st.startDist = Math.max(12, dist0);
      st.startS = st.s;
      if (customRender) {
        st.startTx = st.tx;
        st.startTy = st.ty;
      } else {
        const { vw, vh, cw, ch } = getMetrics();
        const sw = cw * st.s, sh = ch * st.s;
        st.startTx = sw <= vw ? (vw - sw) * 0.5 : -container.scrollLeft;
        st.startTy = sh <= vh ? (opts.centerY ? (vh - sh) * 0.5 : 0) : -container.scrollTop;
        container.scrollLeft = 0;
        container.scrollTop = 0;
      }
      st.tx = st.startTx;
      st.ty = st.startTy;
    };

    const updatePinchAt = (fx, fy, dist) => {
      const d = Math.max(12, dist);
      const newS = Math.max(minScale, Math.min(maxScale, st.startS * (d / st.startDist)));
      const ratio = newS / st.startS;
      const cl = clampXY(
        fx - (fx - st.startTx) * ratio,
        fy - (fy - st.startTy) * ratio,
        newS
      );
      st.s = newS;
      st.tx = cl.x;
      st.ty = cl.y;
      st.fx = fx;
      st.fy = fy;
      scheduleFrame();
      showPctToast(st.s * 100);
    };

    const finishPinch = () => {
      st.touchPinch = false;
      container.style.touchAction = 'pan-x pan-y';
      if (!st.pinching) return;
      st.pinching = false;
      if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
      if (customRender) {
        opts.onZoomFrame(st.s, st.tx, st.ty, false, st.fx, st.fy);
      } else {
        syncSizerAndScroll(st.s, st.tx, st.ty);
      }
      if (opts.onZoomCommit) opts.onZoomCommit(st.s, st.tx, st.ty);
    };

    const onTouchStart = (e) => {
      if (!e.touches || e.touches.length < 2) {
        if (!st.pinching && container.style.touchAction !== 'pan-x pan-y') {
          container.style.touchAction = 'pan-x pan-y';
        }
        return;
      }
      if (e.cancelable) e.preventDefault();
      st.touchPinch = true;
      container.style.touchAction = 'none';
      const rc = container.getBoundingClientRect();
      const t0 = e.touches[0], t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const fx = ((t0.clientX + t1.clientX) * 0.5) - rc.left;
      const fy = ((t0.clientY + t1.clientY) * 0.5) - rc.top;
      if (!st.pinching) beginPinchAt(fx, fy, dist);
    };
    const onTouchMove = (e) => {
      if (!e.touches || e.touches.length < 2) return;
      if (e.cancelable) e.preventDefault();
      st.touchPinch = true;
      const rc = container.getBoundingClientRect();
      const t0 = e.touches[0], t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const fx = ((t0.clientX + t1.clientX) * 0.5) - rc.left;
      const fy = ((t0.clientY + t1.clientY) * 0.5) - rc.top;
      if (!st.pinching) beginPinchAt(fx, fy, dist);
      else updatePinchAt(fx, fy, dist);
    };
    const onTouchEnd = (e) => {
      if (!e.touches || e.touches.length < 2) {
        ptrs.clear();
        container.style.touchAction = 'pan-x pan-y';
        if (st.pinching || st.touchPinch) finishPinch();
      }
    };
    const onForceResetTouch = () => {
      ptrs.clear();
      st.downPt = null;
      container.style.touchAction = 'pan-x pan-y';
      if (st.pinching || st.touchPinch) finishPinch();
    };

    const onDown = (e) => {
      if (e.pointerType === 'touch') {
        if (!st.pinching && e.isPrimary !== false) {
          st.downPt = { x: e.clientX, y: e.clientY, t: Date.now() };
        } else {
          st.downPt = null;
        }
        return;
      }
      if (st.touchPinch) return;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) {
        st.downPt = { x: e.clientX, y: e.clientY, t: Date.now() };
      } else if (ptrs.size === 2) {
        const rc = container.getBoundingClientRect();
        const pts = [...ptrs.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const fx = ((pts[0].x + pts[1].x) * 0.5) - rc.left;
        const fy = ((pts[0].y + pts[1].y) * 0.5) - rc.top;
        container.style.touchAction = 'none';
        beginPinchAt(fx, fy, dist);
      }
    };

    const onMove = (e) => {
      if (e.pointerType === 'touch') {
        if (st.downPt && Math.hypot(e.clientX - st.downPt.x, e.clientY - st.downPt.y) > 12) st.downPt = null;
        return;
      }
      if (st.touchPinch || !ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (st.downPt && Math.hypot(e.clientX - st.downPt.x, e.clientY - st.downPt.y) > 12) {
        st.downPt = null;
      }
      if (!st.pinching || ptrs.size < 2) return;
      e.preventDefault();
      const rc = container.getBoundingClientRect();
      const pts = [...ptrs.values()];
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const fx = ((pts[0].x + pts[1].x) * 0.5) - rc.left;
      const fy = ((pts[0].y + pts[1].y) * 0.5) - rc.top;
      updatePinchAt(fx, fy, dist);
    };

    const endPtr = (e) => {
      if (e.pointerType !== 'touch') ptrs.delete(e.pointerId);
      if (st.touchPinch) return;
      if (e.pointerType !== 'touch' && st.pinching && ptrs.size < 2) {
        finishPinch();
        return;
      }
      // Double-tap to toggle fit-width <-> 200% (skip inside active form inputs or contenteditable edits)
      if (!st.pinching && ptrs.size === 0 && st.downPt && opts.enableDoubleTap !== false) {
        const now = Date.now();
        const dt = now - st.lastTapT;
        const dd = Math.hypot(e.clientX - st.lastTapX, e.clientY - st.lastTapY);
        const tag = (e.target && e.target.tagName) || '';
        const isForm = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SELECT';
        const isEditing = !!(e.target && (e.target.isContentEditable && document.activeElement === e.target));
        if (!isForm && !isEditing && dt > 40 && dt < 290 && dd < 30 && (!opts.canDoubleTap || opts.canDoubleTap(e))) {
          st.lastTapT = 0;
          const rc = container.getBoundingClientRect();
          const targetS = Math.abs(st.s - fitScale) < 0.12 ? 2.0 : fitScale;
          setScale(targetS, e.clientX - rc.left, e.clientY - rc.top, true);
        } else {
          st.lastTapT = now;
          st.lastTapX = e.clientX;
          st.lastTapY = e.clientY;
        }
        st.downPt = null;
      }
    };

    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rc = container.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.0025);
      setScale(st.s * factor, e.clientX - rc.left, e.clientY - rc.top, true);
    };

    container.addEventListener('touchstart', onTouchStart, { passive: false });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: true });
    container.addEventListener('touchcancel', onTouchEnd, { passive: true });
    container.addEventListener('pointerdown', onDown, { passive: true });
    container.addEventListener('pointermove', onMove, { passive: false });
    container.addEventListener('pointerup', endPtr, { passive: true });
    container.addEventListener('pointercancel', endPtr, { passive: true });
    container.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('blur', onForceResetTouch);

    return {
      getScale: () => st.s,
      getState: () => ({ s: st.s, tx: st.tx, ty: st.ty }),
      setScale: (s, fx, fy, toast = true) => setScale(s, fx, fy, toast),
      resetTouchState: onForceResetTouch,
      refreshLayout: () => {
        if (!customRender && !st.pinching) syncSizerAndScroll(st.s, st.tx, st.ty);
      },
      destroy: () => {
        if (st.raf) cancelAnimationFrame(st.raf);
        container.style.touchAction = 'pan-x pan-y';
        window.removeEventListener('blur', onForceResetTouch);
        container.removeEventListener('touchstart', onTouchStart);
        container.removeEventListener('touchmove', onTouchMove);
        container.removeEventListener('touchend', onTouchEnd);
        container.removeEventListener('touchcancel', onTouchEnd);
        container.removeEventListener('pointerdown', onDown);
        container.removeEventListener('pointermove', onMove);
        container.removeEventListener('pointerup', endPtr);
        container.removeEventListener('pointercancel', endPtr);
        container.removeEventListener('wheel', onWheel);
      }
    };
  }

  function createShell(opts) {
    ensureStyles();
    const acc = ACCENTS[opts.format] || ACCENTS.docx;
    const root = document.createElement('div');
    root.id = 'oe-root';
    root.className = 'oe-root';
    root.style.setProperty('--oe-acc', acc);
    let navSab = Math.min(48, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab')) || 0);
    root.style.setProperty('--oe-nav-sab', navSab + 'px');

    const fitBtnHtml = opts.countBadge != null
      ? `<span class="oe-cntbox">${esc(opts.countBadge)}</span>`
      : svgIcon('fit');
    const titleBlock = opts.hideTitle
      ? `<div class="oe-spacer" id="oe-spacer"></div><div class="oe-title" id="oe-title" style="display:none"><b id="oe-fname">${esc(opts.fileName || 'Document')}</b><small id="oe-fsub">${esc(opts.subTitle || opts.subtitle || '')}</small></div>`
      : `<div class="oe-title" id="oe-title"><b id="oe-fname">${esc(opts.fileName || 'Document')}</b><small id="oe-fsub">${esc(opts.subTitle || opts.subtitle || '')}</small></div>`;
    const saveInitialHtml = opts.saveMode === 'checkPill'
      ? svgIcon('check')
      : esc(opts.saveLabel || 'Done');
    const saveInitialCls = opts.saveMode === 'checkPill' ? 'oe-save chk dimmed' : 'oe-save';

    root.innerHTML = `
      <div class="oe-top" id="oe-top">
        <button class="oe-ib" data-oe="back" aria-label="Back">${svgIcon('back')}</button>
        ${titleBlock}
        <button class="oe-ib dim" data-oe="undo" id="oe-undo" aria-label="Undo">${svgIcon('undo')}</button>
        <button class="oe-ib dim" data-oe="redo" id="oe-redo" aria-label="Redo">${svgIcon('redo')}</button>
        <button class="oe-ib" data-oe="fit" id="oe-fit-btn" aria-label="${esc(opts.countBadge != null ? 'Pages' : 'Fit view')}">${fitBtnHtml}</button>
        <button class="oe-ib" data-oe="share" aria-label="Share">${svgIcon('share')}</button>
        <button class="oe-ib" data-oe="menu" aria-label="Menu">${svgIcon('menu')}</button>
        <button class="${saveInitialCls}" data-oe="save" id="oe-save" style="background:${acc}">${saveInitialHtml}</button>
      </div>
      <div id="oe-findhost"></div>
      <div class="oe-body" id="oe-body"></div>
      <div class="oe-pill-wrap" id="oe-pill-wrap"><div class="oe-pill" id="oe-pill"></div></div>
    `;

    const topEl = root.querySelector('#oe-top');
    const findHostEl = root.querySelector('#oe-findhost');
    const bodyEl = root.querySelector('#oe-body');
    const pillWrap = root.querySelector('#oe-pill-wrap');
    const pillEl = root.querySelector('#oe-pill');

    let curSheet = null;
    let curSheetOpts = null;
    const sheetStack = [];
    let lastPillItems = [];
    let kbdBarOpts = null;
    let findState = null;

    const closeSheet = (clearStack = true) => {
      if (clearStack) sheetStack.length = 0;
      if (curSheet) { curSheet.remove(); curSheet = null; }
      curSheetOpts = null;
    };

    const popSheet = () => {
      if (sheetStack.length > 0) {
        const reopenFn = sheetStack.pop();
        if (curSheet) { curSheet.remove(); curSheet = null; }
        curSheetOpts = null;
        if (typeof reopenFn === 'function') reopenFn({ keepStack: true });
        return true;
      }
      if (curSheet) {
        closeSheet(true);
        return true;
      }
      return false;
    };

    const openSheet = ({ title, bodyHtml, tall, push, keepStack, reopen, onMount }) => {
      if (push && curSheet && curSheetOpts && typeof curSheetOpts.reopen === 'function') {
        sheetStack.push(curSheetOpts.reopen);
      } else if (!keepStack) {
        sheetStack.length = 0;
      }
      if (curSheet) { curSheet.remove(); curSheet = null; }
      const bd = document.createElement('div');
      bd.className = 'oe-bd';
      bd.style.setProperty('--oe-acc', acc);
      const backHtml = sheetStack.length > 0
        ? `<button class="oe-ib" data-sh="back" aria-label="Back">${svgIcon('back')}</button>`
        : '';
      bd.innerHTML = `
        <div class="oe-sh oe-sheet ${tall ? 'tall' : ''}">
          <div class="oe-grab"></div>
          <div class="oe-sh-hd">
            ${backHtml}
            <b>${esc(title)}</b>
            <button class="oe-ib" data-sh="x" data-oe="shclose" aria-label="Close">${svgIcon('x')}</button>
          </div>
          <div class="oe-sh-body">${bodyHtml}</div>
        </div>`;
      bd.addEventListener('click', (e) => {
        if (e.target.closest('[data-sh="back"]')) { popSheet(); return; }
        if (e.target === bd || e.target.closest('[data-sh="x"]')) closeSheet(true);
      });
      root.appendChild(bd);
      curSheet = bd;
      curSheetOpts = { reopen: reopen || null };
      if (onMount) onMount(bd, bd.querySelector('.oe-sh-body'));
      return bd;
    };

    const openColorPicker = ({ title, currentColor, showNoColor, push, onSelect }) => {
      let mode = 'palette';
      let cur = String(currentColor || '#000000').toLowerCase();
      if (cur.length === 4) cur = '#' + cur[1] + cur[1] + cur[2] + cur[2] + cur[3] + cur[3];

      const renderPalette = () => {
        const swatch = (hex) => {
          const on = cur === hex.toLowerCase();
          const chkCol = isLightHex(hex) ? '#111111' : '#ffffff';
          return `<button class="oe-swch ${on ? 'on' : ''}" data-c="${hex}" style="background:${hex};color:${chkCol}">${on ? '✓' : ''}</button>`;
        };
        return `
          ${showNoColor ? `<button class="oe-row" data-c="" style="background:#2b2d34;margin-bottom:8px;border-radius:10px"><span class="oe-rlbl">No Color / Clear</span><span class="oe-rval">${!currentColor ? '✓' : ''}</span></button>` : ''}
          <div class="oe-sec">Theme Colors</div>
          <div class="oe-grid10" style="gap:4px 5px">${THEME_ROWS.map((row) => row.map(swatch).join('')).join('')}</div>
          <div class="oe-sec" style="margin-top:14px">Standard Colors</div>
          <div class="oe-grid10">${STANDARD_COLORS.map(swatch).join('')}</div>`;
      };

      const bd = openSheet({
        title: title || 'Color',
        push: push !== undefined ? !!push : !!curSheet,
        bodyHtml: `<div id="oe-cp-body">${renderPalette()}</div>`,
        onMount: (sheetBd) => {
          const hdr = sheetBd.querySelector('.oe-sh-hd');
          const rightBtn = hdr.querySelector('[data-sh="x"]');
          const customBtn = document.createElement('button');
          customBtn.className = 'oe-ib';
          customBtn.title = 'Custom Color';
          customBtn.innerHTML = svgIcon('palette');
          hdr.insertBefore(customBtn, rightBtn);

          const cpBody = sheetBd.querySelector('#oe-cp-body');
          const bindPalette = () => {
            cpBody.querySelectorAll('[data-c]').forEach((b) => {
              b.onclick = () => {
                cur = b.dataset.c.toLowerCase();
                cpBody.innerHTML = renderPalette();
                bindPalette();
                if (onSelect) onSelect(cur);
              };
            });
          };
          const renderCustom = () => {
            cpBody.innerHTML = `
              <div style="display:flex;flex-direction:column;gap:12px;padding:6px 0">
                <div style="display:flex;align-items:center;gap:10px">
                  <input id="oe-cp-nat" type="color" value="${/^#[0-9a-f]{6}$/i.test(cur) ? cur : '#2f6bff'}" style="width:54px;height:42px;border:0;border-radius:10px;background:none;cursor:pointer">
                  <input id="oe-cp-hex" value="${esc(cur.toUpperCase())}" maxlength="7" style="flex:1;height:40px;border-radius:10px;border:1px solid #3c3e48;background:#111216;color:#fff;padding:0 12px;font-family:monospace;font-size:15px">
                  <button class="oe-save" id="oe-cp-ok" style="background:${acc}">Apply</button>
                </div>
                <small style="color:#9ca3af">Enter a 6-digit hex color or pick from the spectrum above.</small>
              </div>`;
            const nat = cpBody.querySelector('#oe-cp-nat');
            const hex = cpBody.querySelector('#oe-cp-hex');
            nat.oninput = () => { cur = nat.value.toLowerCase(); hex.value = cur.toUpperCase(); };
            cpBody.querySelector('#oe-cp-ok').onclick = () => {
              const v = hex.value.trim();
              if (/^#[0-9a-f]{6}$/i.test(v)) cur = v.toLowerCase();
              if (onSelect) onSelect(cur);
              if (sheetStack.length > 0) popSheet();
              else closeSheet(true);
            };
          };
          customBtn.onclick = () => {
            mode = mode === 'palette' ? 'custom' : 'palette';
            if (mode === 'custom') renderCustom();
            else { cpBody.innerHTML = renderPalette(); bindPalette(); }
          };
          bindPalette();
        }
      });
      return bd;
    };

    /**
     * F11 Trimmed File Menu:
     * Header card (icon, file name, size)
     * 4-up row: Save As, Find & Replace, Share, Print
     * List: Rename, Export as PDF, Export as Image (Word & PPT only), Go to cell (Excel only), Document Information
     */
    const openFileMenu = (handlers) => {
      const sizeStr = opts.fileSizeBytes ? (window.fsz ? window.fsz(opts.fileSizeBytes) : `${Math.round(opts.fileSizeBytes / 1024)} KB`) : 'Local';
      const fmt = String(opts.format || 'docx').toLowerCase();
      const badgeTxt = fmt.toUpperCase();
      const isExcel = fmt === 'xlsx' || fmt === 'xls';
      const hasTabs = !!(window.tabsOn && window.tabsOn() && window.TB && Array.isArray(window.TB.list) && window.TB.list.length > 0 && typeof window.tbOpenSwitcher === 'function');
      openSheet({
        title: 'File Menu',
        tall: false,
        bodyHtml: `
          <div class="oe-card" style="display:flex;align-items:center;gap:12px;padding:12px">
            <div style="width:42px;height:42px;border-radius:12px;background:${acc};color:#fff;display:grid;place-items:center;font-weight:900;font-size:12px;flex:none">${badgeTxt}</div>
            <div style="min-width:0;flex:1">
              <b style="display:block;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(root.querySelector('#oe-fname')?.textContent || opts.fileName || 'Document')}</b>
              <small style="color:#9ca3af;font-size:12px">Size: ${esc(sizeStr)}</small>
            </div>
          </div>
          <div class="oe-qrow">
            <button class="oe-qbtn" data-fm="saveas">${svgIcon('save')}<span>Save As</span></button>
            <button class="oe-qbtn" data-fm="find">${svgIcon('find')}<span>Find &amp; Replace</span></button>
            <button class="oe-qbtn" data-fm="share">${svgIcon('share')}<span>Share</span></button>
            <button class="oe-qbtn" data-fm="print">${svgIcon('print')}<span>Print</span></button>
          </div>
          <div class="oe-card">
            ${hasTabs ? `<button class="oe-row" data-fm="tabs"><span class="oe-rlbl">Switch Document Tabs (${window.TB.list.length})</span><span class="oe-rval">${svgIcon('chevR')}</span></button>` : ''}
            <button class="oe-row" data-fm="rename"><span class="oe-rlbl">Rename</span><span class="oe-rval">${svgIcon('chevR')}</span></button>
            <button class="oe-row" data-fm="pdf"><span class="oe-rlbl">Export as PDF</span><span class="oe-rval">${svgIcon('chevR')}</span></button>
            ${!isExcel ? `<button class="oe-row" data-fm="img"><span class="oe-rlbl">Export as Image</span><span class="oe-rval">${svgIcon('chevR')}</span></button>` : ''}
            ${isExcel ? `<button class="oe-row" data-fm="gotocell"><span class="oe-rlbl">Go to cell</span><span class="oe-rval">${svgIcon('chevR')}</span></button>` : ''}
            <button class="oe-row" data-fm="info"><span class="oe-rlbl">Document Information</span><span class="oe-rval">${svgIcon('chevR')}</span></button>
          </div>`,
        onMount: (bd) => {
          bd.addEventListener('click', (e) => {
            const fm = e.target.closest('[data-fm]')?.dataset.fm;
            if (!fm) return;
            closeSheet();
            if (fm === 'tabs') { if (typeof window.tbOpenSwitcher === 'function') window.tbOpenSwitcher(); return; }
            const fn = {
              saveas: handlers.onSaveAs || handlers.saveas,
              find: handlers.onFind || handlers.find,
              share: handlers.onShare || handlers.share,
              print: handlers.onPrint || handlers.print,
              rename: handlers.onRename || handlers.rename,
              pdf: handlers.onExportPdf || handlers.exportpdf,
              img: handlers.onExportImage || handlers.exportimage,
              gotocell: handlers.onGotoCell || handlers.gotocell,
              info: handlers.onDocInfo || handlers.docinfo
            }[fm];
            if (fn) fn();
          });
        }
      });
    };

    const syncUndoRedo = (canUndo, canRedo) => {
      const u = root.querySelector('#oe-undo'), r = root.querySelector('#oe-redo');
      if (u) u.classList.toggle('dim', !canUndo);
      if (r) r.classList.toggle('dim', !canRedo);
    };

    const setCountBadge = (val) => {
      const fb = root.querySelector('#oe-fit-btn');
      if (!fb) return;
      if (val == null || val === '') {
        fb.innerHTML = svgIcon('fit');
      } else {
        fb.innerHTML = `<span class="oe-cntbox">${esc(val)}</span>`;
      }
    };

    const setSaveState = (isDirty, label) => {
      const sb = root.querySelector('#oe-save');
      if (!sb) return;
      if (opts.saveMode === 'checkPill') {
        if (isDirty) {
          sb.className = 'oe-save chk';
          sb.innerHTML = `${svgIcon('check')}<span>${esc(label || opts.saveLabel || 'Save')}</span>`;
        } else {
          sb.className = 'oe-save chk dimmed';
          sb.innerHTML = svgIcon('check');
        }
      } else {
        sb.textContent = label || (isDirty ? (opts.saveDirtyLabel || opts.saveLabel || 'Save') : (opts.saveLabel || 'Done'));
        sb.classList.toggle('dimmed', !isDirty && opts.dimCleanSave);
      }
    };

    const renderPillDom = (items, isSlim) => {
      if (isSlim && kbdBarOpts) {
        const kb = kbdBarOpts;
        pillWrap.classList.add('kbd');
        if (Array.isArray(kb.items) && kb.items.length) {
          pillEl.innerHTML = kb.items.map((it) => {
            if (it.type === 'divider') return '<span class="oe-pdiv"></span>';
            if (it.isDone) return `<button class="oe-pbtn-done" data-kb="${esc(it.id || 'done')}" style="background:${acc}">${esc(it.label || 'Done')}</button>`;
            return `<button class="oe-pbtn slim ${it.on ? 'on' : ''} ${it.dim ? 'dim' : ''}" data-kb="${esc(it.id)}" aria-label="${esc(it.ariaLabel || it.label || it.id)}">${svgIcon(it.icon)}${it.colorBar ? `<span class="oe-cbar" style="background:${esc(it.colorBar)}"></span>` : ''}${it.showLabel ? `<span>${esc(it.label)}</span>` : ''}</button>`;
          }).join('');
          return;
        }
        pillEl.innerHTML = `
          <button class="oe-pbtn slim ${kb.bold ? 'on' : ''}" data-kb="bold" aria-label="Bold">${svgIcon('bold')}</button>
          <button class="oe-pbtn slim ${kb.italic ? 'on' : ''}" data-kb="italic" aria-label="Italic">${svgIcon('italic')}</button>
          <button class="oe-pbtn slim ${kb.underline ? 'on' : ''}" data-kb="underline" aria-label="Underline">${svgIcon('underline')}</button>
          <button class="oe-pbtn slim" data-kb="color" aria-label="Color">${svgIcon('fontc')}<span class="oe-cbar" style="background:${esc(kb.color || '#ffffff')}"></span></button>
          <button class="oe-pbtn-done" data-kb="done" style="background:${acc}">Done</button>`;
        return;
      }
      pillWrap.classList.remove('kbd');
      pillEl.innerHTML = items.map((it) => {
        if (it.type === 'divider') return '<span class="oe-pdiv"></span>';
        return `
        <button class="oe-pbtn ${it.on ? 'on' : ''} ${it.dim ? 'dim' : ''}" data-p="${esc(it.id)}" ${it.ariaLabel ? `aria-label="${esc(it.ariaLabel)}"` : ''}>
          ${svgIcon(it.icon)}
          ${it.colorBar ? `<span class="oe-cbar" style="background:${esc(it.colorBar)}"></span>` : ''}
          <span>${esc(it.label)}</span>
        </button>`;
      }).join('');
    };

    const setPillItems = (items) => {
      lastPillItems = Array.isArray(items) ? items : [];
      if (!kbdBarOpts) renderPillDom(lastPillItems, false);
    };

    pillEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-kb]') && !e.target.closest('[data-kb="done"]')) {
        e.preventDefault();
      }
    });

    pillEl.addEventListener('click', (e) => {
      const kbBtn = e.target.closest('[data-kb]');
      if (kbBtn && kbdBarOpts) {
        const cmd = kbBtn.dataset.kb;
        if (cmd === 'done') {
          const fn = kbdBarOpts.onDone;
          setKeyboardBar(false);
          if (fn) fn();
        } else if (kbdBarOpts.onAction) {
          kbdBarOpts.onAction(cmd);
        }
        return;
      }
      const btn = e.target.closest('[data-p]');
      if (!btn) return;
      if (opts.onPillAction) opts.onPillAction(btn.dataset.p, btn);
    });

    const setKeyboardBar = (active, kbOpts) => {
      if (active) {
        kbdBarOpts = Object.assign({}, kbOpts || {});
        renderPillDom([], true);
      } else {
        kbdBarOpts = null;
        renderPillDom(lastPillItems, false);
      }
    };

    const updateKeyboardBarState = (patch) => {
      if (!kbdBarOpts) return;
      Object.assign(kbdBarOpts, patch || {});
      renderPillDom([], true);
    };

    // F6 Top-bar stats replacement & F7 Fill banner
    const restoreNormalTopButtons = () => {
      topEl.querySelectorAll('[data-oe="undo"],[data-oe="redo"],[data-oe="fit"],[data-oe="share"],[data-oe="menu"],[data-oe="save"]').forEach((el) => {
        el.style.display = '';
      });
      topEl.querySelector('#oe-stats')?.remove();
      topEl.querySelector('#oe-fill-txt')?.remove();
      topEl.querySelector('#oe-fill-done')?.remove();
      const t = topEl.querySelector('#oe-title');
      if (t) t.style.display = opts.hideTitle ? 'none' : '';
      const sp = topEl.querySelector('#oe-spacer');
      if (sp) sp.style.display = '';
    };

    let statsLongPressTimer = 0;
    const setTopStats = (text, onLongPress) => {
      restoreNormalTopButtons();
      if (!text) return;
      const t = topEl.querySelector('#oe-title');
      if (t) t.style.display = 'none';
      const sp = topEl.querySelector('#oe-spacer');
      if (sp) sp.style.display = 'none';
      // Compact phone header: hide fit/share so stats string reads clearly while Undo & Menu remain reachable
      topEl.querySelectorAll('[data-oe="fit"],[data-oe="share"]').forEach((el) => { el.style.display = 'none'; });
      const stEl = document.createElement('div');
      stEl.id = 'oe-stats';
      stEl.className = 'oe-stats';
      stEl.textContent = text;
      stEl.addEventListener('pointerdown', () => {
        clearTimeout(statsLongPressTimer);
        statsLongPressTimer = setTimeout(() => { if (onLongPress) onLongPress(); }, 460);
      });
      const cancelLp = () => clearTimeout(statsLongPressTimer);
      stEl.addEventListener('pointerup', cancelLp);
      stEl.addEventListener('pointercancel', cancelLp);
      stEl.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(statsLongPressTimer); if (onLongPress) onLongPress(); });
      topEl.insertBefore(stEl, topEl.querySelector('[data-oe="share"]'));
    };

    const setTopFillMode = (active, onDone) => {
      restoreNormalTopButtons();
      pillWrap.classList.toggle('dim', !!active);
      if (!active) return;
      const t = topEl.querySelector('#oe-title');
      if (t) t.style.display = 'none';
      topEl.querySelectorAll('[data-oe="undo"],[data-oe="redo"],[data-oe="fit"],[data-oe="share"],[data-oe="menu"],[data-oe="save"]').forEach((el) => { el.style.display = 'none'; });
      const lbl = document.createElement('div');
      lbl.id = 'oe-fill-txt';
      lbl.className = 'oe-fill-banner';
      lbl.textContent = 'Drag the arrow to fill cells';
      const doneBtn = document.createElement('button');
      doneBtn.id = 'oe-fill-done';
      doneBtn.className = 'oe-save';
      doneBtn.style.background = acc;
      doneBtn.textContent = 'Done';
      doneBtn.onclick = () => { if (onDone) onDone(); };
      topEl.appendChild(lbl);
      topEl.appendChild(doneBtn);
    };

    // F10 Docked Find & Replace bar
    const closeFindBar = () => {
      if (!findState) return;
      const cb = findState.onClose;
      findHostEl.innerHTML = '';
      findState = null;
      if (cb) cb();
    };

    const openFindBar = (fOpts = {}) => {
      if (findState) closeFindBar();
      const bar = document.createElement('div');
      bar.className = 'oe-findbar';
      bar.id = 'oe-findbar';
      const isExcel = opts.format === 'xlsx' || opts.format === 'xls';
      bar.innerHTML = `
        <div class="oe-fb-row">
          <input class="oe-fb-inp" id="oe-fb-q" placeholder="Find..." autocomplete="off">
          <span class="oe-fb-cnt" id="oe-fb-cnt"></span>
          <button class="oe-fb-btn" id="oe-fb-prev" aria-label="Previous match">${svgIcon('chevL')}</button>
          <button class="oe-fb-btn" id="oe-fb-next" aria-label="Next match">${svgIcon('chevR')}</button>
          <button class="oe-fb-btn" id="oe-fb-x" aria-label="Close find">${svgIcon('x')}</button>
        </div>
        <div class="oe-fb-row">
          <input class="oe-fb-inp" id="oe-fb-r" placeholder="Replace with..." autocomplete="off">
          <button class="oe-fb-btn" id="oe-fb-case" title="Match case">Aa</button>
          <button class="oe-fb-btn" id="oe-fb-word" title="Whole word">W</button>
          <button class="oe-fb-btn" id="oe-fb-rep">Replace</button>
          <button class="oe-fb-btn pri" id="oe-fb-repall" style="background:${acc}">All</button>
        </div>
        ${isExcel ? `<div class="oe-fb-row" style="gap:14px;padding:0 2px">
          <label class="oe-fb-chk"><input type="checkbox" id="oe-fb-fml"> Search in formulas</label>
          <label class="oe-fb-chk"><input type="checkbox" id="oe-fb-allsht"> All sheets</label>
        </div>` : ''}`;
      findHostEl.innerHTML = '';
      findHostEl.appendChild(bar);

      const qInp = bar.querySelector('#oe-fb-q');
      const rInp = bar.querySelector('#oe-fb-r');
      const cntEl = bar.querySelector('#oe-fb-cnt');
      const cBtn = bar.querySelector('#oe-fb-case');
      const wBtn = bar.querySelector('#oe-fb-word');
      const fmlEl = bar.querySelector('#oe-fb-fml');
      const allEl = bar.querySelector('#oe-fb-allsht');

      const st = {
        query: fOpts.initialQuery || '',
        replaceText: '',
        matchCase: false,
        wholeWord: false,
        inFormulas: false,
        allSheets: false,
        onClose: fOpts.onClose
      };
      qInp.value = st.query;

      const triggerSearch = () => {
        st.query = qInp.value;
        st.replaceText = rInp.value;
        if (fOpts.onQuery) fOpts.onQuery({ ...st });
      };

      const setCount = (cur1, total) => {
        if (!st.query) { cntEl.textContent = ''; return; }
        cntEl.textContent = total > 0 ? `${cur1} of ${total}` : 'No results';
      };

      qInp.addEventListener('input', triggerSearch);
      rInp.addEventListener('input', () => { st.replaceText = rInp.value; });
      qInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (fOpts.onStep) fOpts.onStep(e.shiftKey ? -1 : 1, { ...st }); }
      });
      cBtn.onclick = () => { st.matchCase = !st.matchCase; cBtn.classList.toggle('on', st.matchCase); triggerSearch(); };
      wBtn.onclick = () => { st.wholeWord = !st.wholeWord; wBtn.classList.toggle('on', st.wholeWord); triggerSearch(); };
      if (fmlEl) fmlEl.onchange = () => { st.inFormulas = fmlEl.checked; triggerSearch(); };
      if (allEl) allEl.onchange = () => { st.allSheets = allEl.checked; triggerSearch(); };
      bar.querySelector('#oe-fb-prev').onclick = () => { if (fOpts.onStep) fOpts.onStep(-1, { ...st }); };
      bar.querySelector('#oe-fb-next').onclick = () => { if (fOpts.onStep) fOpts.onStep(1, { ...st }); };
      bar.querySelector('#oe-fb-rep').onclick = () => { st.replaceText = rInp.value; if (fOpts.onReplace) fOpts.onReplace({ ...st }); };
      bar.querySelector('#oe-fb-repall').onclick = () => { st.replaceText = rInp.value; if (fOpts.onReplaceAll) fOpts.onReplaceAll({ ...st }); };
      bar.querySelector('#oe-fb-x').onclick = closeFindBar;

      findState = st;
      setTimeout(() => qInp.focus(), 40);
      if (st.query) triggerSearch();
      return {
        setCount,
        getState: () => ({ ...st, replaceText: rInp.value }),
        focus: () => qInp.focus(),
        close: closeFindBar
      };
    };

    // F2 Viewport resize + IME detection
    let kbdOpenNow = false;
    const onVvResize = () => {
      const vv = window.visualViewport;
      const sabCss = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sab')) || 0;
      const vvH = vv ? vv.height : window.innerHeight;
      const vvTop = vv ? vv.offsetTop : 0;
      const vvDiff = vv ? Math.max(0, window.innerHeight - vvH - vvTop) : 0;
      let targetH = vvH;
      let nextKbd = false;
      if (vvDiff > 80) {
        nextKbd = true;
      } else if (sabCss > 80) {
        // adjustResize on EdgeToEdge where --sab holds ime.bottom while innerHeight was unresized
        targetH = Math.max(200, vvH - sabCss);
        nextKbd = true;
      } else {
        navSab = Math.min(48, sabCss);
        root.style.setProperty('--oe-nav-sab', navSab + 'px');
      }
      root.style.top = vvTop + 'px';
      root.style.height = Math.round(targetH) + 'px';
      kbdOpenNow = nextKbd || !!kbdBarOpts;
      if (opts.onViewportResize) opts.onViewportResize({ height: targetH, kbdOpen: kbdOpenNow });
    };

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onVvResize);
      window.visualViewport.addEventListener('scroll', onVvResize);
    }
    window.addEventListener('resize', onVvResize);
    const mo = new MutationObserver(onVvResize);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    onVvResize();

    topEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-oe]');
      if (!b) return;
      if (opts.onTopAction) opts.onTopAction(b.dataset.oe, b);
    });

    const getCaretRect = (fallbackEl) => {
      try {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const rng = sel.getRangeAt(0).cloneRange();
          rng.collapse(false);
          const rects = rng.getClientRects();
          if (rects && rects.length && (rects[0].height > 0 || rects[0].top > 0)) return rects[0];
          const br = rng.getBoundingClientRect();
          if (br && (br.height > 0 || br.top > 0)) return br;
          // Collapsed caret on an empty line or start of element: probe node rect
          let nd = rng.endContainer;
          if (nd && nd.nodeType === 3) nd = nd.parentElement;
          if (nd && typeof nd.getBoundingClientRect === 'function') {
            const nr = nd.getBoundingClientRect();
            if (nr.height > 0 || nr.width > 0) return nr;
          }
        }
      } catch (_) {}
      return fallbackEl && typeof fallbackEl.getBoundingClientRect === 'function' ? fallbackEl.getBoundingClientRect() : null;
    };

    const ensureElementVisible = (targetElOrRect, scrollHost, setScrollFn) => {
      if (!targetElOrRect) return;
      const rect = typeof targetElOrRect.getBoundingClientRect === 'function'
        ? targetElOrRect.getBoundingClientRect()
        : targetElOrRect;
      if (!rect) return;
      const topBarBot = (findHostEl.offsetHeight ? findHostEl.getBoundingClientRect().bottom : topEl.getBoundingClientRect().bottom) + 8;
      const pillTop = pillWrap.getBoundingClientRect().top - 8;
      const bandH = Math.max(40, pillTop - topBarBot);
      const desiredY = topBarBot + bandH * 0.35;
      const tgtMid = rect.top;
      let deltaY = 0;
      if (rect.top < topBarBot || rect.bottom > pillTop) {
        deltaY = tgtMid - desiredY;
      }
      const hostRect = scrollHost && typeof scrollHost.getBoundingClientRect === 'function'
        ? scrollHost.getBoundingClientRect()
        : { left: 0, right: window.innerWidth || 360 };
      const padX = 24;
      let deltaX = 0;
      if (rect.right > hostRect.right - padX) {
        deltaX = rect.right - (hostRect.right - padX);
      } else if (rect.left < hostRect.left + padX) {
        deltaX = rect.left - (hostRect.left + padX);
      }
      if (Math.abs(deltaY) > 1 || Math.abs(deltaX) > 1) {
        if (typeof setScrollFn === 'function') {
          setScrollFn(deltaY, rect, deltaX);
        } else if (scrollHost) {
          scrollHost.scrollTo({
            top: Math.max(0, scrollHost.scrollTop + deltaY),
            left: Math.max(0, scrollHost.scrollLeft + deltaX),
            behavior: 'smooth'
          });
        }
      }
    };

    const mount = (parent) => (parent || document.body).appendChild(root);
    const destroy = () => {
      clearTimeout(statsLongPressTimer);
      mo.disconnect();
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', onVvResize);
        window.visualViewport.removeEventListener('scroll', onVvResize);
      }
      window.removeEventListener('resize', onVvResize);
      closeSheet();
      root.remove();
    };

    return {
      root,
      topEl,
      findHostEl,
      bodyEl,
      pillWrapEl: pillWrap,
      pillEl,
      accent: acc,
      mount,
      destroy,
      setPillItems,
      setPillDim: (d) => pillWrap.classList.toggle('dim', !!d),
      setKeyboardBar,
      updateKeyboardBarState,
      setTopStats,
      setTopFillMode,
      openFindBar,
      closeFindBar,
      isFindOpen: () => !!findState,
      getCaretRect,
      ensureElementVisible,
      triggerResize: onVvResize,
      isKeyboardOpen: () => kbdOpenNow,
      syncUndoRedo,
      setCountBadge,
      setSaveState,
      openSheet,
      closeSheet,
      popSheet,
      hasSheet: () => !!curSheet,
      hasSheetStack: () => sheetStack.length > 0,
      openColorPicker,
      openFileMenu,
      showConfirmDialog,
      showZoomToast: (pct) => showZoomToast(root, pct),
      setTitle: (name, sub) => {
        const fn = root.querySelector('#oe-fname');
        const fs = root.querySelector('#oe-fsub');
        if (fn && name != null) fn.textContent = name;
        if (fs && sub != null) fs.textContent = sub;
      }
    };
  }

  window.OFFICE_EDITOR_SHELL = {
    createShell,
    createPinchZoom,
    HistoryStack,
    svgIcon,
    esc,
    escapeRegExp,
    THEME_ROWS,
    ACCENTS,
    isLightHex,
    showConfirmDialog,
    showZoomToast
  };
})();
