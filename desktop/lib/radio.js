// Radio-Streams öffnen (auch alte SHOUTcast-Server mit "ICY 200 OK") und dabei den Liedtitel aus den
// ICY-Metadaten lesen. Entspricht RadioProxy.java der Android-App.
'use strict';
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const { Transform, PassThrough } = require('stream');

const UA = 'FoxMusik/1.0';
const NOW = new Map();   // Sender-Adresse -> letzter Titel
const NOWT = new Map();  // wann der Titel zuletzt wirklich vom Sender kam
const FINAL = new Map(); // endgültige Adresse nach Weiterleitungen
const LAST = new Map();  // letzte eigene Titel-Abfrage
const ACTIVE = new Map(); // wie viele Verbindungen gerade Titel mitlesen

function active(key, d) {
  const n = (ACTIVE.get(key) || 0) + d;
  if (n <= 0) ACTIVE.delete(key); else ACTIVE.set(key, n);
}
const isActive = (key) => ACTIVE.has(key);

function parseTitle(buf) {
  let s = buf.toString('utf8');
  if (s.includes('\ufffd')) s = buf.toString('latin1');
  const a = s.indexOf("StreamTitle='");
  if (a < 0) return '';
  const b = s.indexOf("';", a + 13);
  return (b > a ? s.slice(a + 13, b) : s.slice(a + 13)).replace(/\0+$/, '').trim();
}

// Entfernt die Metadaten-Blöcke aus dem Audiostrom und merkt sich den Titel.
class IcyStrip extends Transform {
  constructor(metaint, key) {
    super();
    this.metaint = metaint;
    this.key = key;
    this.until = metaint;
    this.metaLen = -1;
    this.parts = [];
    this.titleSeen = false;
    this.seenMeta = false;
    this.counted = true;
    active(key, 1);
    const done = () => { if (this.counted) { this.counted = false; active(key, -1); } };
    this.once('close', done);
    this.once('end', done);
    this.once('error', done);
  }

  _transform(chunk, enc, cb) {
    let i = 0;
    while (i < chunk.length) {
      if (this.metaLen < 0) {
        if (this.until > 0) {
          const n = Math.min(this.until, chunk.length - i);
          this.push(chunk.subarray(i, i + n));
          i += n;
          this.until -= n;
        } else {
          this.metaLen = chunk[i++] * 16;
          this.parts = [];
          if (this.metaLen === 0) { this.metaLen = -1; this.until = this.metaint; this.seenMeta = true; }
        }
      } else {
        const n = Math.min(this.metaLen, chunk.length - i);
        this.parts.push(chunk.subarray(i, i + n));
        i += n;
        this.metaLen -= n;
        if (this.metaLen === 0) {
          this.metaLen = -1;
          const t = parseTitle(Buffer.concat(this.parts));
          if (t) { NOW.set(this.key, t); NOWT.set(this.key, Date.now()); this.titleSeen = true; this.emit('title', t); }
          this.until = this.metaint;
          this.seenMeta = true;
        }
      }
    }
    cb();
  }
}

function headerMap(raw) {
  const h = {};
  for (const [k, v] of Object.entries(raw || {})) h[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
  return h;
}

// Fragt eine Adresse an, ohne Weiterleitungen zu folgen. Liefert {status, headers, body}.
function getOnce(cur) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(cur); } catch (e) { reject(new Error('Ungültige Adresse')); return; }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, { headers: { 'User-Agent': UA, 'Icy-MetaData': '1', Accept: '*/*' }, timeout: 12000 }, (res) => {
      req.setTimeout(30000);
      resolve({ status: res.statusCode, headers: headerMap(res.headers), body: res, req });
    });
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
    req.on('error', reject);
  });
}

// Alte SHOUTcast-Server antworten mit "ICY 200 OK" statt HTTP: von Hand lesen.
function getRaw(cur) {
  return new Promise((resolve, reject) => {
    const u = new URL(cur);
    const secure = u.protocol === 'https:';
    const port = +u.port || (secure ? 443 : 80);
    const sock = secure ? tls.connect({ host: u.hostname, port, servername: u.hostname }) : net.connect({ host: u.hostname, port });
    let headDone = false, buf = Buffer.alloc(0);
    const body = new PassThrough();
    const fail = (e) => { if (!headDone) reject(e); else body.destroy(e); };
    sock.setTimeout(12000, () => sock.destroy(new Error('Zeitüberschreitung')));
    sock.on('error', fail);
    sock.on(secure ? 'secureConnect' : 'connect', () => {
      sock.write('GET ' + (u.pathname || '/') + u.search + ' HTTP/1.0\r\nHost: ' + u.hostname + '\r\nUser-Agent: ' + UA + '\r\nIcy-MetaData: 1\r\nAccept: */*\r\n\r\n');
    });
    sock.on('data', (d) => {
      if (headDone) return;
      buf = Buffer.concat([buf, d]);
      let end = buf.indexOf('\r\n\r\n'), sep = 4;
      if (end < 0) { end = buf.indexOf('\n\n'); sep = 2; }
      if (end < 0) { if (buf.length > 16384) fail(new Error('Antwort unlesbar')); return; }
      headDone = true;
      sock.setTimeout(30000);
      const lines = buf.subarray(0, end).toString('latin1').split(/\r?\n/);
      const st = (lines.shift() || '').match(/\s(\d{3})/);
      const headers = {};
      for (const l of lines) { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); }
      const rest = buf.subarray(end + sep);
      sock.removeAllListeners('data');
      if (rest.length) body.write(rest);
      sock.pipe(body);
      body.on('close', () => sock.destroy());
      resolve({ status: st ? +st[1] : 200, headers, body, req: { destroy: () => sock.destroy() } });
    });
  });
}

// Öffnet einen Sender. Ergebnis: {status, type, stream (Audio ohne Metadaten), final, metaint}
async function open(url) {
  if (!/^https?:\/\//i.test(url || '')) return { status: 400, type: 'text/plain', stream: null };
  let cur = url;
  for (let hop = 0; hop < 6; hop++) {
    let r;
    try {
      r = await getOnce(cur);
    } catch (e) {
      const m = String((e && (e.code || e.message)) || '');
      if (/HPE_|ICY|status line|Parse Error|Unexpected/i.test(m)) r = await getRaw(cur);
      else throw e;
    }
    const loc = r.headers.location;
    if (r.status >= 300 && r.status < 400 && loc) {
      r.body.resume(); r.req.destroy();
      cur = new URL(loc, cur).toString();
      continue;
    }
    if (r.status >= 400) { r.body.resume(); r.req.destroy(); return { status: r.status, type: 'text/plain', stream: null }; }
    const type = String(r.headers['content-type'] || 'audio/mpeg').split(';')[0].trim().toLowerCase();
    if (type.startsWith('text/html')) { r.body.resume(); r.req.destroy(); return { status: 415, type: 'text/plain', stream: null }; }
    FINAL.set(url, cur);
    const metaint = parseInt(r.headers['icy-metaint'], 10) || 0;
    let stream = r.body;
    if (metaint > 0 && !type.startsWith('image/')) {
      const strip = new IcyStrip(metaint, url);
      r.body.on('error', (e) => strip.destroy(e));
      strip.on('close', () => r.req.destroy());
      stream = r.body.pipe(strip);
    } else {
      stream.on('close', () => r.req.destroy());
    }
    return { status: 200, type, stream, final: cur, metaint, length: r.headers['content-length'] };
  }
  return { status: 508, type: 'text/plain', stream: null };
}

// Holt höchstens alle 15 Sekunden kurz den aktuellen Titel (liest nur bis zum ersten Metadaten-Block).
function refresh(url) {
  if (!url || isActive(url)) return;
  const last = LAST.get(url) || 0;
  if (Date.now() - last < 15000) return;
  LAST.set(url, Date.now());
  open(url).then((r) => {
    const s = r.stream;
    if (!s) return;
    if (!(s instanceof IcyStrip)) { s.destroy(); return; }
    let read = 0;
    const stop = () => { clearTimeout(t); s.destroy(); };
    const t = setTimeout(stop, 12000);
    s.on('data', (d) => { read += d.length; if (s.titleSeen || read > 200000) stop(); });
    s.on('error', stop);
  }).catch(() => {});
}

function now(url, peek) {
  if (peek !== false) refresh(url);
  const at = NOWT.get(url);
  return { title: NOW.get(url) || '', final: FINAL.get(url) || '', age: at ? Math.floor((Date.now() - at) / 1000) : -1 };
}

module.exports = { open, refresh, now, NOW, NOWT, FINAL, isActive, IcyStrip, parseTitle };
