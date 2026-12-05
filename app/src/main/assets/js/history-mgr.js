/**
 * History File Manager for PixelPage.
 *
 * Persists real physical files on Android (filesDir/history/<id>/<name> via Android bridge)
 * AND IndexedDB blobs (pp_history_files), powering per-item actions (Open, Share, Rename,
 * Delete, File Info) plus long-press multi-selection with bulk Share/Delete/Select All.
 */
(function () {
  'use strict';

  const IDB_NAME = 'pp_history_files';
  const IDB_STORE = 'files';
  let dbProm = null;

  function getDb() {
    if (dbProm) return dbProm;
    dbProm = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } catch (e) {
        reject(e);
      }
    });
    return dbProm;
  }

  async function idbPutFile(rec) {
    try {
      const db = await getDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  async function idbGetFile(id) {
    try {
      const db = await getDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async function idbDelFiles(ids) {
    try {
      const db = await getDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const st = tx.objectStore(IDB_STORE);
        for (const id of ids) st.delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  async function idbClearAll() {
    try {
      const db = await getDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  function safeFilename(name, fallback = 'document.pdf') {
    const clean = String(name || '').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim();
    return clean || fallback;
  }

  function inferMime(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    return ({
      pdf: 'application/pdf',
      md: 'text/markdown',
      txt: 'text/plain',
      zip: 'application/zip',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    })[ext] || 'application/octet-stream';
  }

  function formatSize(b) {
    if (!b && b !== 0) return '0 KB';
    return b >= 1e6 ? (b / 1e6).toFixed(2).replace(/\.00$/, '') + ' MB' : Math.max(1, Math.round(b / 1000)) + ' KB';
  }

  function formatDate(ts) {
    if (!ts) return 'Unknown';
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return String(ts);
    }
  }

  function escapeH(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  async function writeAndroidHistoryFile(id, name, u8) {
    const AND = window.Android;
    if (!AND || !AND.histWriteBegin) return null;
    try {
      AND.histWriteBegin(id, name);
      const CH = 393216;
      for (let i = 0; i < u8.length; i += CH) {
        const sl = u8.subarray(i, i + CH);
        let bin = '';
        for (let j = 0; j < sl.length; j += 32768) {
          bin += String.fromCharCode.apply(null, sl.subarray(j, j + 32768));
        }
        AND.histWriteChunk(btoa(bin));
      }
      return JSON.parse(AND.histWriteEnd() || '{}');
    } catch {
      return null;
    }
  }

  async function readStoredBytes(entry) {
    if (!entry || !entry.id) return null;
    // Prefer real physical file on Android /history/<id>/<name> when available
    if (window.Android && window.Android.histGetInfo) {
      try {
        const url = `/history/${encodeURIComponent(entry.id)}/${encodeURIComponent(entry.n)}`;
        const resp = await fetch(url);
        if (resp.ok) {
          const buf = await resp.arrayBuffer();
          if (buf && buf.byteLength > 0) return new Uint8Array(buf);
        }
      } catch {}
    }
    const rec = await idbGetFile(entry.id);
    if (rec && rec.bytes) {
      return rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes);
    }
    return null;
  }

  async function detectPdfPageCount(bytes, name) {
    if (!bytes || !bytes.byteLength || !/\.pdf$/i.test(name || '')) return null;
    try {
      if (window.PDFLib && PDFLib.PDFDocument) {
        const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
        return doc.getPageCount();
      }
    } catch {}
    try {
      if (window.pdfjsLib) {
        const doc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
        const n = doc.numPages;
        doc.destroy && doc.destroy();
        return n;
      }
    } catch {}
    return null;
  }

  const STATE = {
    selMode: false,
    selected: new Set(),
    query: '',
    lpTimer: null,
    lpMoved: false,
    lpHandled: false
  };

  function getHistArray() {
    if (typeof window.hist !== 'undefined' && Array.isArray(window.hist)) return window.hist;
    try {
      const raw = localStorage.getItem('pk_hist');
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        window.hist = parsed;
        return parsed;
      }
    } catch {}
    window.hist = [];
    return window.hist;
  }

  function saveHistArray(arr) {
    if (typeof window.hist !== 'undefined') window.hist = arr;
    try {
      localStorage.setItem('pk_hist', JSON.stringify(arr));
    } catch {}
  }

  function ensureIdsMigrated() {
    const arr = getHistArray();
    let changed = false;
    for (let i = 0; i < arr.length; i++) {
      if (!arr[i].id) {
        arr[i].id = 'h_' + (arr[i].d || Date.now()) + '_' + i;
        changed = true;
      }
      if (!arr[i].m) {
        arr[i].m = arr[i].d || Date.now();
        changed = true;
      }
    }
    if (changed) saveHistArray(arr);
  }

  function findById(id) {
    return getHistArray().find((h) => h.id === id) || null;
  }

  function filteredItems() {
    ensureIdsMigrated();
    const q = (STATE.query || '').trim().toLowerCase();
    const arr = getHistArray();
    return q ? arr.filter((h) => (h.n || '').toLowerCase().includes(q) || (h.t || '').toLowerCase().includes(q)) : arr;
  }

  function refreshHistoryDom() {
    const hl = document.getElementById('hl');
    if (hl) {
      hl.innerHTML = renderListHtml(STATE.query);
    }
    const bar = document.getElementById('h-selbar');
    if (bar) {
      bar.outerHTML = renderSelectionBarHtml();
    }
  }

  function enterSelectionMode(initialId) {
    STATE.selMode = true;
    STATE.selected.clear();
    if (initialId) STATE.selected.add(initialId);
    try { window.vib && vib('heavy'); } catch {}
    refreshHistoryDom();
  }

  function exitSelectionMode() {
    STATE.selMode = false;
    STATE.selected.clear();
    refreshHistoryDom();
  }

  function toggleSelect(id) {
    if (!STATE.selMode) return;
    if (STATE.selected.has(id)) STATE.selected.delete(id);
    else STATE.selected.add(id);
    try { window.vib && vib('select'); } catch {}
    refreshHistoryDom();
  }

  function toggleSelectAll() {
    if (!STATE.selMode) STATE.selMode = true;
    const vis = filteredItems();
    const allSel = vis.length > 0 && vis.every((h) => STATE.selected.has(h.id));
    if (allSel) {
      for (const h of vis) STATE.selected.delete(h.id);
    } else {
      for (const h of vis) STATE.selected.add(h.id);
    }
    refreshHistoryDom();
  }

  function renderSelectionBarHtml() {
    if (!STATE.selMode) return '<div id="h-selbar" style="display:none"></div>';
    const vis = filteredItems();
    const allSel = vis.length > 0 && vis.every((h) => STATE.selected.has(h.id));
    const cnt = STATE.selected.size;
    return `<div id="h-selbar" class="h-selbar">
      <div class="h-sel-top">
        <b>${cnt} selected</b>
        <div class="h-sel-btns">
          <button class="h-tb" data-a="hselall">${allSel ? 'Deselect All' : 'Select All'}</button>
          <button class="h-tb" data-a="hshsel" ${cnt === 0 ? 'disabled' : ''}>Share</button>
          <button class="h-tb dz" data-a="hdelsel" ${cnt === 0 ? 'disabled' : ''}>Delete</button>
          <button class="h-tb" data-a="hcancel">Cancel</button>
        </div>
      </div>
    </div>`;
  }

  function renderViewHtml() {
    ensureIdsMigrated();
    const q = STATE.query || '';
    return `<h2 class="pg">Activity</h2>
      <div class="search">${window.ic('srch')}<input id="hq" placeholder="Search documents..." value="${escapeH(q)}"></div>
      ${renderSelectionBarHtml()}
      <div id="hl">${renderListHtml(q)}</div>`;
  }

  function renderListHtml(q) {
    STATE.query = q || '';
    const l = filteredItems();
    if (!l.length) {
      return `<div class="empty">${window.ic('clock')}<b>Everything Clear</b>Documents you process will appear here.<div style="margin-top:16px"><button class="btn" style="max-width:220px;margin:0 auto" data-a="tab" data-t="tools">Open Tools</button></div></div>`;
    }
    const rowHtml = (h) => {
      const sel = STATE.selMode && STATE.selected.has(h.id);
      const extLabel = h.p ? `${h.p}p · ` : '';
      return `<div class="row hist-row${sel ? ' sel' : ''}" data-hid="${escapeH(h.id)}" data-a="${STATE.selMode ? 'htoggle' : 'hopen'}">
        ${STATE.selMode ? `<span class="hist-ck${sel ? ' on' : ''}" aria-hidden="true">${sel ? window.ic('chk') : ''}</span>` : ''}
        <div class="sq" style="color:#4d7cff">${window.ic('file')}</div>
        <div class="hist-meta">
          <b>${escapeH(h.n)}</b>
          <span>${escapeH(h.t)} · ${extLabel}${formatSize(h.s)} · ${formatDate(h.m || h.d)}</span>
        </div>
        ${STATE.selMode ? '' : `<button class="hist-more" data-a="hmenu" data-hid="${escapeH(h.id)}" aria-label="More options" title="More options">${window.ic('more')}</button>`}
      </div>`;
    };
    if (l.length >= 24 && window.UX_CORE && window.UX_CORE.mountVirtualList) {
      queueMicrotask(() => {
        const hl = document.getElementById('hl');
        const sc = document.getElementById('m');
        if (hl && sc) window.UX_CORE.mountVirtualList(hl, l, 74, rowHtml, sc);
      });
      return window.UX_CORE.skeletonHtml(4);
    }
    return l.map(rowHtml).join('');
  }

  async function openHistoryItem(id) {
    const h = findById(id);
    if (!h) return;
    const bytes = await readStoredBytes(h);
    if (!bytes || !bytes.byteLength) {
      window.toast && toast('File content is unavailable on this device');
      return;
    }
    const name = h.n || 'document.pdf';
    if (/\.pdf$/i.test(name)) {
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      if (typeof window.openViewer === 'function') {
        await window.openViewer({ name, b: buf, type: 'application/pdf', fromHistory: true });
      }
      return;
    }
    if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(name)) {
      const blob = new Blob([bytes], { type: h.mime || inferMime(name) });
      const file = new File([blob], name, { type: blob.type });
      if (typeof window.openShot === 'function') {
        await window.openShot(file);
        return;
      }
    }
    if (/\.(docx?|pptx?|xlsx?|xls|rtf|csv|html?|txt|md)$/i.test(name) && window.SVG_ENGINE && SVG_ENGINE.openDocumentPreview) {
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await SVG_ENGINE.openDocumentPreview({ name, b: buf, type: h.mime || inferMime(name) });
      return;
    }
    if (/\.svg$/i.test(name) && window.SVG_ENGINE && SVG_ENGINE.openSvgViewer) {
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      SVG_ENGINE.openSvgViewer({ name, b: buf, type: 'image/svg+xml' });
      return;
    }
    if (/\.(md|txt|csv|json|html?)$/i.test(name)) {
      const txt = new TextDecoder().decode(bytes);
      window.sheet && sheet(`
        <h3 style="word-break:break-word">${escapeH(name)}</h3>
        <div class="card2 selectable" style="max-height:55vh;overflow:auto;white-space:pre-wrap;font-size:13px;line-height:1.5;margin-top:10px">${escapeH(txt)}</div>
        <div class="acts" style="margin-top:12px">
          <button class="btn" data-a="hshare1" data-hid="${escapeH(id)}">Share</button>
          <button class="btn g" data-a="sheetx">Close</button>
        </div>
      `);
      return;
    }
    await shareHistoryItems([id]);
  }

  async function shareHistoryItems(ids) {
    const targets = ids.map(findById).filter(Boolean);
    if (!targets.length) return;

    // On Android, verify physical files exist (backfilling from IDB if needed) and share via FileProvider URIs
    if (window.Android && window.Android.histShare) {
      const manifest = [];
      for (const h of targets) {
        const infoStr = window.Android.histGetInfo ? window.Android.histGetInfo(h.id, h.n) : '{"exists":false}';
        let info = { exists: false };
        try { info = JSON.parse(infoStr); } catch {}
        if (!info.exists) {
          const rec = await idbGetFile(h.id);
          if (rec && rec.bytes) {
            const u8 = rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes);
            await writeAndroidHistoryFile(h.id, h.n, u8);
            info.exists = true;
          }
        }
        if (info.exists) {
          manifest.push({ id: h.id, name: h.n, mime: h.mime || inferMime(h.n) });
        }
      }
      if (!manifest.length) {
        window.toast && toast('Selected file(s) not found on storage');
        return;
      }
      const ok = window.Android.histShare(JSON.stringify(manifest));
      if (!ok) window.toast && toast('Could not open native share sheet');
      return;
    }

    // Web / Desktop Chromium fallback
    const files = [];
    for (const h of targets) {
      const bytes = await readStoredBytes(h);
      if (bytes) {
        files.push(new File([bytes], h.n, { type: h.mime || inferMime(h.n) }));
      }
    }
    if (!files.length) {
      window.toast && toast('File data unavailable to share');
      return;
    }
    try {
      if (navigator.canShare && navigator.canShare({ files })) {
        await navigator.share({ files, title: files.length === 1 ? files[0].name : `${files.length} files` });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    // Single/multi download fallback on desktop browsers without Web Share files
    for (const f of files) {
      const u = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = u;
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 1500);
    }
    window.toast && toast(`Prepared ${files.length} file${files.length > 1 ? 's' : ''}`);
  }

  function openRenamePrompt(id) {
    const h = findById(id);
    if (!h) return;
    window.sheet && sheet(`
      <h3>Rename document</h3>
      <p class="mu" style="margin-top:0">Updates both the stored filename and Activity record.</p>
      <label class="f">NEW FILENAME</label>
      <input class="in" id="hren-in" value="${escapeH(h.n)}">
      <div class="acts" style="margin-top:14px">
        <button class="btn g" data-a="sheetx">Cancel</button>
        <button class="btn" data-a="hrenok" data-hid="${escapeH(id)}">Rename</button>
      </div>
    `);
    setTimeout(() => {
      const inp = document.getElementById('hren-in');
      if (inp) {
        inp.focus();
        const dot = inp.value.lastIndexOf('.');
        inp.setSelectionRange(0, dot > 0 ? dot : inp.value.length);
      }
    }, 40);
  }

  async function performRename(id, rawNewName) {
    const h = findById(id);
    if (!h) return false;
    let next = safeFilename(rawNewName, '');
    if (!next) {
      window.toast && toast('Enter a valid filename');
      return false;
    }
    const oldExt = (h.n.match(/(\.[a-z0-9]{1,8})$/i) || [])[1] || '';
    if (oldExt && !/\.[a-z0-9]{1,8}$/i.test(next)) {
      next += oldExt;
    }
    if (window.Android && window.Android.histRename) {
      try {
        const res = JSON.parse(window.Android.histRename(h.id, h.n, next) || '{}');
        if (res.ok) {
          next = res.name || next;
          if (res.size) h.s = res.size;
          if (res.modified) h.m = res.modified;
        } else if (res.error) {
          // If file hadn't been synced to disk yet, check IDB and write under new name
          const rec = await idbGetFile(h.id);
          if (rec && rec.bytes) {
            await writeAndroidHistoryFile(h.id, next, rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes));
          }
        }
      } catch {}
    }
    const rec = await idbGetFile(h.id);
    if (rec) {
      rec.name = next;
      rec.mime = inferMime(next);
      rec.modified = Date.now();
      await idbPutFile(rec);
    }
    h.n = next;
    h.mime = inferMime(next);
    h.m = h.m || Date.now();
    saveHistArray(getHistArray());
    window.sheet && sheet();
    refreshHistoryDom();
    window.toast && toast('Renamed to ' + next);
    return true;
  }

  async function performDeleteIds(ids) {
    if (!ids || !ids.length) return 0;
    const idSet = new Set(ids);
    if (window.Android && window.Android.histDelete) {
      try { window.Android.histDelete(JSON.stringify(ids)); } catch {}
    }
    await idbDelFiles(ids);
    const next = getHistArray().filter((h) => !idSet.has(h.id));
    saveHistArray(next);
    for (const id of ids) STATE.selected.delete(id);
    if (STATE.selMode && next.length === 0) STATE.selMode = false;
    refreshHistoryDom();
    return ids.length;
  }

  async function showFileInfo(id) {
    const h = findById(id);
    if (!h) return;
    let physSize = h.s;
    let modifiedTs = h.m || h.d;
    let pageCount = h.p || null;
    if (window.Android && window.Android.histGetInfo) {
      try {
        const info = JSON.parse(window.Android.histGetInfo(h.id, h.n) || '{}');
        if (info.exists) {
          physSize = info.size || physSize;
          modifiedTs = info.modified || modifiedTs;
        }
      } catch {}
    }
    if (pageCount == null && /\.pdf$/i.test(h.n || '')) {
      const bytes = await readStoredBytes(h);
      if (bytes) {
        pageCount = await detectPdfPageCount(bytes, h.n);
        if (pageCount != null) {
          h.p = pageCount;
          saveHistArray(getHistArray());
        }
      }
    }
    const ftype = h.mime || inferMime(h.n);
    const row = (k, v) => `<div class="set"><div><small>${k}</small><b class="selectable" style="word-break:break-word;margin-top:2px">${escapeH(v)}</b></div></div>`;
    window.sheet && sheet(`
      <h3>File Info</h3>
      <div class="card" style="margin-top:10px">
        ${row('FILENAME', h.n)}
        ${row('FILE TYPE', ftype)}
        ${row('FILE SIZE', `${formatSize(physSize)} (${(physSize || 0).toLocaleString()} bytes)`)}
        ${pageCount != null ? row('PAGE COUNT', `${pageCount} page${pageCount === 1 ? '' : 's'}`) : ''}
        ${row('TOOL', h.t || 'Pixel Page')}
        ${row('CREATED', formatDate(h.d))}
        ${row('MODIFIED', formatDate(modifiedTs))}
      </div>
      <div class="acts" style="margin-top:12px">
        <button class="btn" data-a="hopen1" data-hid="${escapeH(id)}">Open</button>
        <button class="btn g" data-a="sheetx">Close</button>
      </div>
    `);
  }

  function openItemMenu(id) {
    const h = findById(id);
    if (!h) return;
    window.sheet && sheet(`
      <h3 style="word-break:break-word">${escapeH(h.n)}</h3>
      <p class="mu" style="margin-top:0">${escapeH(h.t)} · ${h.p ? h.p + 'p · ' : ''}${formatSize(h.s)}</p>
      <button class="row" data-a="hopen1" data-hid="${escapeH(id)}"><div class="sq" style="color:#4d7cff">${window.ic('file')}</div><div><b>Open</b><span>View document</span></div></button>
      <button class="row" data-a="hshare1" data-hid="${escapeH(id)}"><div class="sq" style="color:#2ec47a">${window.ic('share')}</div><div><b>Share</b><span>Send via Android share</span></div></button>
      <button class="row" data-a="hren1" data-hid="${escapeH(id)}"><div class="sq" style="color:#efb034">${window.ic('rename')}</div><div><b>Rename</b><span>Rename stored file</span></div></button>
      <button class="row" data-a="hinfo1" data-hid="${escapeH(id)}"><div class="sq" style="color:#3bb7e8">${window.ic('info')}</div><div><b>File Info</b><span>Size, type, dates &amp; pages</span></div></button>
      <button class="row" data-a="hdel1" data-hid="${escapeH(id)}"><div class="sq" style="color:#f0704a">${window.ic('delbin')}</div><div><b style="color:#f0704a">Delete</b><span>Remove stored file</span></div></button>
    `);
  }

  async function record({ name, tool, bytes, pageCount, mime }) {
    const cfgObj = (typeof window.cfg !== 'undefined' && window.cfg) || { wipe: false, limit: 10 };
    if (cfgObj.wipe) return null;
    ensureIdsMigrated();
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    const cleanName = safeFilename(name, 'document.pdf');
    const id = 'h_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const now = Date.now();
    const pCount = pageCount != null ? pageCount : await detectPdfPageCount(u8, cleanName);
    const rec = {
      id,
      n: cleanName,
      t: tool || 'Pixel Page',
      mime: mime || inferMime(cleanName),
      s: u8.byteLength,
      p: pCount,
      d: now,
      m: now,
      hasLocal: u8.byteLength > 0
    };

    if (u8.byteLength > 0) {
      await idbPutFile({
        id,
        name: cleanName,
        mime: rec.mime,
        bytes: u8.slice(0),
        created: now,
        modified: now,
        pageCount: pCount
      });
      await writeAndroidHistoryFile(id, cleanName, u8);
    }

    const arr = getHistArray();
    arr.unshift(rec);
    const limit = Math.max(1, Number(cfgObj.limit) || 10);
    if (arr.length > limit) {
      const removed = arr.splice(limit);
      const dropIds = removed.map((r) => r && r.id).filter(Boolean);
      if (dropIds.length) {
        if (window.Android && window.Android.histDelete) {
          try { window.Android.histDelete(JSON.stringify(dropIds)); } catch {}
        }
        idbDelFiles(dropIds);
      }
    }
    saveHistArray(arr);
    return rec;
  }

  async function clearAll() {
    const ids = getHistArray().map((h) => h.id).filter(Boolean);
    if (ids.length && window.Android && window.Android.histDelete) {
      try { window.Android.histDelete(JSON.stringify(ids)); } catch {}
    }
    await idbClearAll();
    saveHistArray([]);
    STATE.selMode = false;
    STATE.selected.clear();
  }

  // Pointer long-press handling on History cards (triggers cleanly without conflicting with scroll)
  document.addEventListener('pointerdown', (e) => {
    const row = e.target.closest && e.target.closest('.hist-row');
    if (!row || e.target.closest('.hist-more') || STATE.selMode) return;
    if (e.button && e.button !== 0) return;
    clearTimeout(STATE.lpTimer);
    STATE.lpMoved = false;
    STATE.lpHandled = false;
    const sx = e.clientX, sy = e.clientY;
    const hid = row.dataset.hid;
    STATE.lpTimer = setTimeout(() => {
      STATE.lpTimer = null;
      if (!STATE.lpMoved && hid) {
        STATE.lpHandled = true;
        setTimeout(() => { STATE.lpHandled = false; }, 220);
        enterSelectionMode(hid);
      }
    }, 460);
    const onMove = (ev) => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 10) {
        STATE.lpMoved = true;
        clearTimeout(STATE.lpTimer);
        STATE.lpTimer = null;
      }
    };
    const cleanup = () => {
      clearTimeout(STATE.lpTimer);
      STATE.lpTimer = null;
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', cleanup, true);
      document.removeEventListener('pointercancel', cleanup, true);
    };
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', cleanup, true);
    document.addEventListener('pointercancel', cleanup, true);
  }, true);

  // Also support native contextmenu (long-press / right-click on desktop/Android)
  document.addEventListener('contextmenu', (e) => {
    const row = e.target.closest && e.target.closest('.hist-row');
    if (!row) return;
    e.preventDefault();
    if (!STATE.selMode && row.dataset.hid) {
      STATE.lpHandled = true;
      setTimeout(() => { STATE.lpHandled = false; }, 220);
      enterSelectionMode(row.dataset.hid);
    }
  });

  // Action delegation
  document.addEventListener('click', async (e) => {
    if (STATE.lpHandled) {
      STATE.lpHandled = false;
      if (e.target.closest && e.target.closest('.hist-row')) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
    }
    const a = e.target.closest && e.target.closest('[data-a]');
    if (!a) return;
    const k = a.dataset.a;
    const hid = a.dataset.hid;
    if (!k) return;

    if (k === 'hmenu' && hid) {
      e.stopImmediatePropagation();
      e.preventDefault();
      openItemMenu(hid);
    } else if (k === 'hopen' && hid) {
      e.stopImmediatePropagation();
      openHistoryItem(hid);
    } else if (k === 'htoggle' && hid) {
      e.stopImmediatePropagation();
      toggleSelect(hid);
    } else if (k === 'hselall') {
      e.stopImmediatePropagation();
      toggleSelectAll();
    } else if (k === 'hcancel') {
      e.stopImmediatePropagation();
      exitSelectionMode();
    } else if (k === 'hshsel') {
      e.stopImmediatePropagation();
      await shareHistoryItems([...STATE.selected]);
    } else if (k === 'hdelsel') {
      e.stopImmediatePropagation();
      const cnt = STATE.selected.size;
      if (!cnt) return;
      window.sheet && sheet(`
        <h3>Delete ${cnt} selected file${cnt > 1 ? 's' : ''}?</h3>
        <p class="mu" style="margin-top:0">Only the selected stored file${cnt > 1 ? 's' : ''} will be deleted. This cannot be undone.</p>
        <div class="acts">
          <button class="btn g" data-a="sheetx">Cancel</button>
          <button class="btn" data-a="hdelok" style="background:#ff453a">Delete ${cnt}</button>
        </div>
      `);
    } else if (k === 'hdelok') {
      e.stopImmediatePropagation();
      const ids = [...STATE.selected];
      window.sheet && sheet();
      await performDeleteIds(ids);
      exitSelectionMode();
      window.toast && toast(`Deleted ${ids.length} file${ids.length > 1 ? 's' : ''}`);
    } else if (k === 'hopen1' && hid) {
      e.stopImmediatePropagation();
      window.sheet && sheet();
      openHistoryItem(hid);
    } else if (k === 'hshare1' && hid) {
      e.stopImmediatePropagation();
      window.sheet && sheet();
      await shareHistoryItems([hid]);
    } else if (k === 'hren1' && hid) {
      e.stopImmediatePropagation();
      openRenamePrompt(hid);
    } else if (k === 'hrenok' && hid) {
      e.stopImmediatePropagation();
      const inp = document.getElementById('hren-in');
      await performRename(hid, inp ? inp.value : '');
    } else if (k === 'hinfo1' && hid) {
      e.stopImmediatePropagation();
      await showFileInfo(hid);
    } else if (k === 'hdel1' && hid) {
      e.stopImmediatePropagation();
      const h = findById(hid);
      window.sheet && sheet(`
        <h3>Delete "${escapeH(h ? h.n : 'file')}"?</h3>
        <p class="mu" style="margin-top:0">This removes the stored file from Activity. This cannot be undone.</p>
        <div class="acts">
          <button class="btn g" data-a="sheetx">Cancel</button>
          <button class="btn" data-a="hdel1ok" data-hid="${escapeH(hid)}" style="background:#ff453a">Delete</button>
        </div>
      `);
    } else if (k === 'hdel1ok' && hid) {
      e.stopImmediatePropagation();
      window.sheet && sheet();
      await performDeleteIds([hid]);
      window.toast && toast('Deleted');
    }
  }, true);

  window.HIST_MGR = {
    renderViewHtml,
    renderListHtml,
    record,
    clearAll,
    isSelectionMode: () => STATE.selMode,
    exitSelectionMode,
    enterSelectionMode,
    toggleSelect,
    toggleSelectAll,
    performRename,
    performDeleteIds,
    shareHistoryItems,
    openHistoryItem,
    showFileInfo,
    readStoredBytes,
    getSelectedIds: () => [...STATE.selected]
  };
})();
