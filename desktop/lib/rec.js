// Radio aufnehmen und an den Titelgrenzen in einzelne Dateien aufteilen. Entspricht RadioRec.java.
// Dateien landen unter Musik\Fox Radio.
'use strict';
const fs = require('fs');
const path = require('path');
const radio = require('./radio');
const { syncOffset } = require('./sync');

const st = { running: false, stop: false, bytes: 0, started: 0, file: '', error: '', maxMinutes: 0, tracks: [] };
let dirFn = () => path.join(require('os').homedir(), 'Music', 'Fox Radio');
function setDir(fn) { dirFn = fn; }
function dir() { return dirFn(); }

const pad = (n) => String(n).padStart(2, '0');
function stamp(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + '-' + pad(d.getMinutes()); }
function cleanName(s) { return String(s || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim(); }
function freeFile(d, name, ext) {
  let f = path.join(d, name + '.' + ext);
  for (let k = 1; fs.existsSync(f); k++) f = path.join(d, name + ' (' + k + ').' + ext);
  return f;
}

function start(url, station, minutes) {
  if (st.running) return false;
  Object.assign(st, { running: true, stop: false, bytes: 0, error: '', tracks: [], started: Date.now(), file: '', maxMinutes: minutes || 0 });
  (async () => {
    let fd = null, full = '', stream = null;
    try {
      const r = await radio.open(url);
      stream = r.stream;
      if (!stream) throw new Error('Sender nicht erreichbar');
      const mime = r.type || 'audio/mpeg';
      if (mime.includes('mpegurl') || mime.startsWith('text/')) throw new Error('Dieser Sender sendet in einem Format, das sich nicht aufnehmen lässt');
      const ext = mime.includes('aac') || mime.includes('mp4') ? 'aac' : mime.includes('ogg') ? 'ogg' : 'mp3';
      const clean = cleanName(station) || 'Radio';
      const d = dir();
      fs.mkdirSync(d, { recursive: true });
      full = freeFile(d, clean + ' ' + stamp(new Date()), ext);
      st.file = path.basename(full);
      fd = fs.openSync(full, 'w');
      const maxEnd = Date.now() + Math.min(240, st.maxMinutes > 0 ? st.maxMinutes : 240) * 60000;
      let head = [], headLen = 0, headDone = false, lastT = null;
      for await (const chunk of stream) {
        if (st.stop || Date.now() >= maxEnd) break;
        if (!headDone) {
          // Anfang puffern und erst ab dem ersten vollständigen Ton-Paket schreiben
          head.push(chunk); headLen += chunk.length;
          if (headLen < 24000) continue;
          const hb = Buffer.concat(head);
          const off = ext === 'ogg' ? 0 : syncOffset(hb, hb.length, ext === 'aac');
          fs.writeSync(fd, hb, off, hb.length - off);
          st.bytes += hb.length - off;
          headDone = true; head = null;
          continue;
        }
        const t = radio.NOW.get(url);
        if (t && t !== lastT) { lastT = t; st.tracks.push({ b: st.tracks.length ? st.bytes : 0, t }); }
        fs.writeSync(fd, chunk);
        st.bytes += chunk.length;
      }
      if (!headDone && head && headLen) {
        const hb = Buffer.concat(head);
        const off = ext === 'ogg' ? 0 : syncOffset(hb, hb.length, ext === 'aac');
        fs.writeSync(fd, hb, off, hb.length - off);
        st.bytes += hb.length - off;
      }
    } catch (e) {
      st.error = String((e && e.message) || e);
    } finally {
      try { if (stream) stream.destroy(); } catch (e) { /* egal */ }
      try { if (fd !== null) fs.closeSync(fd); } catch (e) { /* egal */ }
      if (st.error && full && st.bytes < 20000) { try { fs.unlinkSync(full); } catch (e) { /* egal */ } }
      st.running = false;
    }
  })();
  return true;
}

function stop() { st.stop = true; }

function state() {
  return { running: st.running, bytes: st.bytes, seconds: st.started ? Math.floor((Date.now() - st.started) / 1000) : 0, file: st.file, error: st.error, tracks: st.tracks.slice() };
}

// Schnittstelle an Position p auf das nächste vollständige Ton-Paket schieben
function syncAt(fd, p, size, aac, ogg) {
  if (p <= 0) return 0;
  if (p >= size) return size;
  if (ogg) return p;
  const b = Buffer.alloc(16384);
  const n = fs.readSync(fd, b, 0, b.length, p);
  return Math.min(size, p + syncOffset(b, n, aac));
}

// Teil k umfasst die Bytes starts[k] bis ends[k] (ends fehlt = bis zum Ende). Was dazwischen liegt, fällt weg.
async function split(file, parts) {
  if (!parts || !parts.length) throw new Error('Nichts aufzuteilen');
  const src = path.join(dir(), path.basename(String(file || '')));
  if (!fs.existsSync(src)) throw new Error('Aufnahme nicht gefunden');
  const ext = (path.extname(src).slice(1) || 'mp3').toLowerCase();
  const aac = ext === 'aac', ogg = ext === 'ogg';
  const size = fs.statSync(src).size;
  const fd = fs.openSync(src, 'r');
  const out = [];
  try {
    for (let k = 0; k < parts.length; k++) {
      const p = parts[k];
      const a = syncAt(fd, Number(p.b) || 0, size, aac, ogg);
      const eRaw = p.e == null || p.e === '' ? size : Number(p.e);
      const e = syncAt(fd, Math.min(size, eRaw), size, aac, ogg);
      if (e <= a) continue;
      let nm = cleanName(p.name).slice(0, 90).trim();
      if (!nm) nm = 'Titel ' + (k + 1);
      const dst = freeFile(dir(), nm, ext);
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(src, { start: a, end: e - 1 });
        const ws = fs.createWriteStream(dst);
        rs.on('error', reject); ws.on('error', reject); ws.on('finish', resolve);
        rs.pipe(ws);
      });
      out.push({ file: path.basename(dst), bytes: e - a });
    }
  } finally {
    fs.closeSync(fd);
  }
  return out;
}

function remove(file) {
  try { fs.unlinkSync(path.join(dir(), path.basename(String(file || '')))); return true; } catch (e) { return false; }
}

module.exports = { start, stop, state, split, remove, setDir, dir, st };
