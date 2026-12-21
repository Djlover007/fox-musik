// Radio zurückspulen: schreibt den laufenden Sender in eine Datei im Zwischenspeicher mit.
// Die App liest daraus Stück für Stück und speist es selbst in den Player ein. Entspricht TsBuf.java.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const radio = require('./radio');
const { syncOffset } = require('./sync');

const MAX = 160 * 1024 * 1024;
const st = { gen: 0, running: false, bytes: 0, started: 0, ext: '', error: '', file: null, stream: null };
let cacheDir = os.tmpdir();
function setCache(d) { cacheDir = d; }

function stopNow() {
  st.gen++;
  st.running = false;
  const s = st.stream;
  st.stream = null;
  if (s) { try { s.destroy(); } catch (e) { /* egal */ } }
}

function start(url) {
  stopNow();
  const my = ++st.gen;
  try {
    for (const f of fs.readdirSync(cacheDir)) if (f.startsWith('fox-zeitversetzt-')) { try { fs.unlinkSync(path.join(cacheDir, f)); } catch (e) { /* egal */ } }
  } catch (e) { /* egal */ }
  const file = path.join(cacheDir, 'fox-zeitversetzt-' + my + '-' + process.pid + '.bin');
  Object.assign(st, { file, bytes: 0, ext: '', error: '', started: Date.now(), running: true });
  (async () => {
    let fd = null, stream = null;
    try {
      const r = await radio.open(url);
      stream = r.stream;
      if (!stream) throw new Error('Sender nicht erreichbar');
      if (st.gen !== my) { stream.destroy(); return; }
      st.stream = stream;
      const mime = String(r.type || 'audio/mpeg').toLowerCase();
      if (mime.includes('mpegurl') || mime.startsWith('text/')) throw new Error('Sender sendet eine Playlist statt eines Streams');
      if (mime.includes('ogg') || mime.includes('opus') || mime.includes('flac')) throw new Error('Format wird nicht unterstützt (' + mime + ')');
      const e = mime.includes('aac') || mime.includes('mp4') ? 'aac' : 'mp3';
      fd = fs.openSync(file, 'w');
      let head = [], headLen = 0, pos = 0;
      for await (const chunk of stream) {
        if (st.gen !== my) break;
        if (head) {
          head.push(chunk); headLen += chunk.length;
          if (headLen < 16000) continue;
          const hb = Buffer.concat(head);
          head = null;
          const off = syncOffset(hb, hb.length, e === 'aac');
          fs.writeSync(fd, hb, off, hb.length - off);
          pos = hb.length - off;
          st.bytes = pos;
          st.ext = e;
          continue;
        }
        if (pos >= MAX) break;
        fs.writeSync(fd, chunk);
        pos += chunk.length;
        if (st.gen === my) st.bytes = pos;
      }
      if (st.gen === my) st.error = pos >= MAX ? 'Puffer voll' : 'Verbindung zum Sender beendet';
    } catch (ex) {
      if (st.gen === my) st.error = String((ex && ex.message) || ex);
    } finally {
      try { if (stream) stream.destroy(); } catch (e) { /* egal */ }
      try { if (fd !== null) fs.closeSync(fd); } catch (e) { /* egal */ }
      if (st.gen === my) st.running = false;
    }
  })();
}

// Liest ab Byte "from" höchstens "max" Bytes. Mit align ab dem nächsten vollständigen Ton-Paket.
function read(from, max, align) {
  const f = st.file, b = st.bytes;
  const base = { total: st.bytes, secs: (Date.now() - st.started) / 1000, running: st.running, ext: st.ext, error: st.error };
  if (!f || from >= b || max <= 0) return Object.assign({ from, data: '' }, base);
  const len = Math.min(max, b - from);
  const d = Buffer.alloc(len);
  const fd = fs.openSync(f, 'r');
  let n = 0;
  try { n = fs.readSync(fd, d, 0, len, from); } finally { fs.closeSync(fd); }
  let out = d.subarray(0, n), at = from;
  if (align) {
    const off = syncOffset(out, out.length, st.ext === 'aac');
    if (off > 0) { out = out.subarray(off); at = from + off; }
  }
  return Object.assign({ from: at, data: out.length ? out.toString('base64') : '' }, base);
}

module.exports = { start, stop: stopNow, read, setCache, st };
