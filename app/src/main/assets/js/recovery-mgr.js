/**
 * PixelPage Periodic Recovery & Draft Autosave Manager (IndexedDB)
 * Saves unsaved editor drafts every 30s and on pagehide/visibilitychange
 * without modifying original files until the user explicitly saves.
 */
(function () {
  'use strict';

  const DB_NAME = 'pp_recovery_v1';
  const STORE = 'drafts';
  const INTERVAL_MS = 30000;

  let _dbPromise = null;
  function openDb() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
          } catch {}
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return _dbPromise;
  }

  async function idbGet(id) {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function idbPut(rec) {
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(rec);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function idbDel(id) {
    const db = await openDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  const sessions = new Map();

  async function flushOne(id) {
    const s = sessions.get(id);
    if (!s || s.saving) return false;
    if (typeof s.isDirty === 'function' && !s.isDirty()) return false;
    if (s.dirtyTick === s.savedTick) return false;
    s.saving = true;
    try {
      const payload = await s.serialize();
      if (payload == null) return false;
      const tick = s.dirtyTick;
      const ok = await idbPut({
        id,
        kind: s.meta.kind || 'doc',
        name: s.meta.name || 'Document',
        updatedAt: Date.now(),
        payload
      });
      if (ok) s.savedTick = tick;
      return ok;
    } catch {
      return false;
    } finally {
      s.saving = false;
    }
  }

  function startSession(id, meta, serializeFn, isDirtyFn) {
    stopSession(id, false);
    const timer = setInterval(() => { flushOne(id); }, INTERVAL_MS);
    sessions.set(id, {
      meta: meta || {},
      serialize: serializeFn,
      isDirty: isDirtyFn,
      dirtyTick: 0,
      savedTick: 0,
      saving: false,
      timer
    });
    return id;
  }

  function markDirty(id) {
    const s = sessions.get(id);
    if (s) s.dirtyTick++;
  }

  async function clearSession(id) {
    stopSession(id, true);
  }

  function stopSession(id, eraseDraft) {
    const s = sessions.get(id);
    if (s) {
      clearInterval(s.timer);
      sessions.delete(id);
    }
    if (eraseDraft) idbDel(id);
  }

  async function getDraft(id) {
    return idbGet(id);
  }

  function makeKey(kind, name, byteLength) {
    const safeName = String(name || 'doc').replace(/[^\w.-]+/g, '_').slice(0, 64);
    return `${kind}:${safeName}:${byteLength || 0}`;
  }

  const flushAll = () => {
    for (const id of sessions.keys()) flushOne(id);
  };
  window.addEventListener('pagehide', flushAll);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAll();
  });

  window.RECOVERY_MGR = {
    INTERVAL_MS,
    makeKey,
    startSession,
    markDirty,
    flushOne,
    clearSession,
    stopSession,
    getDraft,
    eraseDraft: idbDel
  };
})();
