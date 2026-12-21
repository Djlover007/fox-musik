// Sucht Musik auf dem PC (Musik-Ordner und selbst hinzugefügte Ordner) und liest Titel, Interpret,
// Album und Dauer aus den Dateien. Ergebnis wie MediaScanPlugin.java auf dem Handy.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EXT = new Set(['.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wav']);
const SKIP = /^(\.|\$|node_modules$|AppData$|System Volume Information$)/i;
let mm = null;
async function meta() { if (!mm) mm = await import('music-metadata'); return mm; }

function idOf(p) { return crypto.createHash('sha1').update(p.toLowerCase()).digest('hex').slice(0, 16); }
function slash(p) { return p.split(path.sep).join('/'); }

async function walk(dir, out, depth) {
  if (depth > 12) return;
  let list;
  try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const d of list) {
    if (SKIP.test(d.name)) continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) await walk(p, out, depth + 1);
    else if (d.isFile() && EXT.has(path.extname(d.name).toLowerCase())) out.push(p);
  }
}

function clean(s) { s = String(s || '').trim(); return /^<?unknown>?$/i.test(s) ? '' : s; }

// cacheFile: gemerkte Tags (Pfad + Größe + Änderungszeit), damit spätere Suchen schnell sind
async function scan(folders, cacheFile) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (e) { cache = {}; }
  const files = [];
  const seenDir = new Set();
  for (const f of folders) {
    const k = path.resolve(f).toLowerCase();
    if (seenDir.has(k)) continue;
    seenDir.add(k);
    await walk(f, files, 0);
  }
  const songs = [], next = {};
  const { parseFile } = await meta();
  for (const p of files) {
    let stt;
    try { stt = await fs.promises.stat(p); } catch (e) { continue; }
    const sig = stt.size + ':' + Math.floor(stt.mtimeMs);
    let c = cache[p];
    if (!c || c.sig !== sig) {
      c = { sig, title: '', artist: '', album: '', duration: 0 };
      try {
        const m = await parseFile(p, { duration: false, skipCovers: true });
        c.title = clean(m.common.title);
        c.artist = clean(m.common.artist || (m.common.artists || [])[0]);
        c.album = clean(m.common.album);
        c.duration = m.format.duration || 0;
        if (!c.duration && m.format.bitrate) c.duration = (stt.size * 8) / m.format.bitrate;
      } catch (e) { /* ohne Tags: Dateiname */ }
    }
    next[p] = c;
    // Wie auf dem Handy: sehr kurze Schnipsel (unter 30 Sekunden) nicht anzeigen
    if (c.duration && c.duration <= 30) continue;
    songs.push({
      id: idOf(p), title: c.title || path.basename(p, path.extname(p)), artist: c.artist, album: c.album,
      duration: c.duration || 0, path: slash(p), added: Math.floor(stt.birthtimeMs || stt.mtimeMs),
    });
  }
  try { fs.writeFileSync(cacheFile, JSON.stringify(next)); } catch (e) { /* egal */ }
  return songs;
}

module.exports = { scan, idOf, slash };
