/* PixelPage Reusable Web Worker Pool + Parallel Task Scheduler (`window.PP_POOL`). */
(function () {
  'use strict';
  if (window.PP_POOL) return;

  const MAX_POOL = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
  const WORKER_URL = 'js/pp-worker.js';
  let seq = 0;

  class WorkerSlot {
    constructor(idx) {
      this.idx = idx;
      this.w = null;
      this.busy = false;
      this.warm = false;
      this.currentId = 0;
      this.currentResolve = null;
      this.currentReject = null;
    }
    ensure() {
      if (this.w) return this.w;
      this.w = new Worker(WORKER_URL);
      this.w.onmessage = (ev) => {
        const d = ev.data || {};
        if (d.id !== this.currentId) return;
        const res = this.currentResolve, rej = this.currentReject;
        this.currentResolve = this.currentReject = null;
        this.busy = false;
        poolDrain();
        if (d.ok) res && res(d.result);
        else rej && rej(new Error(d.error || 'Worker job failed'));
      };
      this.w.onerror = (err) => {
        const rej = this.currentReject;
        this.currentResolve = this.currentReject = null;
        this.terminate();
        poolDrain();
        if (rej) rej(new Error((err && err.message) || 'Worker crashed'));
      };
      return this.w;
    }
    terminate() {
      if (this.w) {
        try { this.w.terminate(); } catch {}
        this.w = null;
      }
      this.warm = false;
      this.busy = false;
      if (this.currentReject) {
        const rej = this.currentReject;
        this.currentResolve = this.currentReject = null;
        rej(new Error('Operation cancelled'));
      }
    }
    run(op, payload, transfers, signal) {
      if (signal && signal.aborted) return Promise.reject(new Error('Operation cancelled'));
      const w = this.ensure();
      this.busy = true;
      const id = ++seq;
      this.currentId = id;
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          this.terminate();
          poolDrain();
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        this.currentResolve = (v) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(v);
        };
        this.currentReject = (e) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(e);
        };
        try {
          w.postMessage({ id, op, payload }, transfers || []);
        } catch (e) {
          this.busy = false;
          this.currentResolve = this.currentReject = null;
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(e);
        }
      });
    }
  }

  const slots = Array.from({ length: MAX_POOL }, (_, i) => new WorkerSlot(i));
  const waitQueue = [];

  function poolDrain() {
    while (waitQueue.length) {
      const idle = slots.find((s) => !s.busy);
      if (!idle) break;
      const job = waitQueue.shift();
      if (job.signal && job.signal.aborted) {
        job.reject(new Error('Operation cancelled'));
        continue;
      }
      idle.run(job.op, job.payload, job.transfers, job.signal).then(job.resolve, job.reject);
    }
  }

  function exec(op, payload, transfers, signal) {
    if (signal && signal.aborted) return Promise.reject(new Error('Operation cancelled'));
    const idle = slots.find((s) => !s.busy);
    if (idle) return idle.run(op, payload, transfers, signal);
    return new Promise((resolve, reject) => {
      waitQueue.push({ op, payload, transfers, signal, resolve, reject });
    });
  }

  let warmPromise = null;
  function warmup() {
    if (warmPromise) return warmPromise;
    warmPromise = Promise.allSettled(
      slots.slice(0, Math.min(2, slots.length)).map((s) => s.run('warmup', {}, []))
    );
    return warmPromise;
  }

  function cancelAll() {
    while (waitQueue.length) {
      const j = waitQueue.shift();
      j.reject(new Error('Operation cancelled'));
    }
    slots.forEach((s) => { if (s.busy) s.terminate(); });
  }

  async function mapParallel(items, fn, concurrency = MAX_POOL, onProgress = null, signal = null) {
    const n = items.length;
    if (!n) return [];
    const results = new Array(n);
    let next = 0, done = 0;
    const workers = Array.from({ length: Math.min(concurrency, n) }, async () => {
      while (next < n) {
        if (signal && signal.aborted) throw new Error('Operation cancelled');
        const i = next++;
        results[i] = await fn(items[i], i);
        done++;
        if (onProgress) onProgress(done / n, done, n);
      }
    });
    await Promise.all(workers);
    return results;
  }

  async function imageToBitmap(src) {
    if (src instanceof ImageBitmap) return src;
    if (src instanceof HTMLCanvasElement) return await createImageBitmap(src);
    if (src instanceof Blob || src instanceof File) return await createImageBitmap(src);
    throw new Error('Unsupported image source');
  }

  async function convertImage(src, fmt, opts = {}, signal = null) {
    const bm = await imageToBitmap(src);
    try {
      const res = await exec('imgConvert', { bitmap: bm, fmt, opts }, [bm], signal);
      return new Blob([res.buf], { type: res.mime });
    } finally {
      try { bm.close && bm.close(); } catch {}
    }
  }

  async function compressImage(file, targetKb, fmt, signal = null) {
    const res = await exec('imgCompress', { file, targetKb, fmt }, [], signal);
    return {
      blob: new Blob([res.buf], { type: res.mime }),
      w: res.w,
      h: res.h,
      encodes: res.encodes,
      elapsedMs: res.elapsedMs,
      same: res.same
    };
  }

  async function renderPdfPagesParallel(pdfBytes, numPages, { scale = 150 / 72, mime = 'image/jpeg', quality = 0.9, onProgress = null, signal = null } = {}) {
    const wCount = Math.min(MAX_POOL, numPages);
    const chunks = Array.from({ length: wCount }, () => []);
    for (let p = 1; p <= numPages; p++) chunks[(p - 1) % wCount].push(p);
    let done = 0;
    const allPages = new Array(numPages);
    await Promise.all(chunks.map(async (pageNums) => {
      if (!pageNums.length) return;
      const copy = pdfBytes.slice(0);
      const res = await exec('pdfRenderSlice', { pdfBuf: copy, pageNums, scale, mime, quality }, [copy], signal);
      for (const item of res) {
        allPages[item.page - 1] = item;
        done++;
        if (onProgress) onProgress(done / numPages, done, numPages);
      }
    }));
    return allPages;
  }

  async function extractPdfTextParallel(pdfBytes, numPages, { onProgress = null, signal = null } = {}) {
    const wCount = Math.min(MAX_POOL, numPages);
    const chunks = Array.from({ length: wCount }, () => []);
    for (let p = 1; p <= numPages; p++) chunks[(p - 1) % wCount].push(p);
    let done = 0;
    const allPages = new Array(numPages);
    await Promise.all(chunks.map(async (pageNums) => {
      if (!pageNums.length) return;
      const copy = pdfBytes.slice(0);
      const res = await exec('pdfTextSlice', { pdfBuf: copy, pageNums }, [copy], signal);
      for (const item of res) {
        allPages[item.page - 1] = item;
        done++;
        if (onProgress) onProgress(done / numPages, done, numPages);
      }
    }));
    return allPages;
  }

  window.PP_POOL = {
    size: MAX_POOL,
    warmup,
    exec,
    cancelAll,
    mapParallel,
    convertImage,
    compressImage,
    renderPdfPagesParallel,
    extractPdfTextParallel
  };
})();
