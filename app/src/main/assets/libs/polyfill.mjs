// ES/Web polyfills used by pdf.js 5.x on Android System WebViews (Chromium < 140+).
for (const C of [Map, WeakMap]) {
  if (!C.prototype.getOrInsert) {
    C.prototype.getOrInsert = function (k, v) {
      if (!this.has(k)) this.set(k, v);
      return this.get(k);
    };
  }
  if (!C.prototype.getOrInsertComputed) {
    C.prototype.getOrInsertComputed = function (k, f) {
      if (!this.has(k)) this.set(k, f(k));
      return this.get(k);
    };
  }
}

if (typeof Uint8Array !== 'undefined') {
  if (!Uint8Array.prototype.toHex) {
    const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
    Uint8Array.prototype.toHex = function () {
      let out = '';
      for (let i = 0; i < this.length; i++) out += HEX[this[i]];
      return out;
    };
  }

  if (!Uint8Array.fromHex) {
    Uint8Array.fromHex = function (str) {
      if (typeof str !== 'string') throw new TypeError('Expected string');
      if (str.length % 2 !== 0) throw new SyntaxError('Hex string length must be even');
      const out = new Uint8Array(str.length >> 1);
      for (let i = 0; i < str.length; i += 2) {
        const b = parseInt(str.slice(i, i + 2), 16);
        if (Number.isNaN(b) || !/^[0-9a-fA-F]{2}$/.test(str.slice(i, i + 2))) {
          throw new SyntaxError('Invalid hex character');
        }
        out[i >> 1] = b;
      }
      return out;
    };
  }

  if (!Uint8Array.prototype.toBase64) {
    Uint8Array.prototype.toBase64 = function (opts) {
      const alphabet = opts && opts.alphabet === 'base64url' ? 'base64url' : 'base64';
      const omitPadding = !!(opts && opts.omitPadding);
      let bin = '';
      const CHUNK = 0x8000;
      for (let i = 0; i < this.length; i += CHUNK) {
        bin += String.fromCharCode.apply(null, this.subarray(i, Math.min(i + CHUNK, this.length)));
      }
      let b64 = btoa(bin);
      if (alphabet === 'base64url') b64 = b64.replace(/\+/g, '-').replace(/\//g, '_');
      if (omitPadding) b64 = b64.replace(/=+$/, '');
      return b64;
    };
  }

  if (!Uint8Array.fromBase64) {
    Uint8Array.fromBase64 = function (str, opts) {
      if (typeof str !== 'string') throw new TypeError('Expected string');
      let clean = str.replace(/\s+/g, '');
      if (opts && opts.alphabet === 'base64url') {
        clean = clean.replace(/-/g, '+').replace(/_/g, '/');
      }
      const pad = clean.length % 4;
      if (pad === 1) throw new SyntaxError('Invalid base64 length');
      if (pad) clean += '='.repeat(4 - pad);
      const bin = atob(clean);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    };
  }
}

if (typeof Response !== 'undefined' && Response.prototype && !Response.prototype.bytes) {
  Response.prototype.bytes = async function () {
    return new Uint8Array(await this.arrayBuffer());
  };
}

if (typeof Blob !== 'undefined' && Blob.prototype && !Blob.prototype.bytes) {
  Blob.prototype.bytes = async function () {
    return new Uint8Array(await this.arrayBuffer());
  };
}

if (typeof Promise !== 'undefined') {
  if (!Promise.withResolvers) {
    Promise.withResolvers = function () {
      let resolve, reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
  }
  if (!Promise.try) {
    Promise.try = function (fn, ...args) {
      return new Promise((resolve) => resolve(fn(...args)));
    };
  }
}
