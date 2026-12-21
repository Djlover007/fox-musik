// Prüft die Radio-Bausteine der Windows-Version ohne Fenster: Titel aus ICY, alte SHOUTcast-Server,
// Weiterleitungen, Aufnahme mit Titelwechseln, Aufteilen an Ton-Paketen, Zurückspul-Puffer.
'use strict';
const http = require('http');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const radio = require('../lib/radio');
const rec = require('../lib/rec');
const ts = require('../lib/ts');
const { mp3Len } = require('../lib/sync');

const mp3 = fs.readFileSync(path.join(__dirname, '..', '..', 'tests', 'fixtures', 'radio-32k.mp3'));
const META = 4000;
const TITLES = ['Arvo Pärt - Spiegel im Spiegel', 'Max Richter - On the Nature of Daylight', 'Ludovico Einaudi - Nuvole Bianche'];
// ICY-Strom: alle META Bytes ein Metadaten-Block, Titel wechselt alle 60000 Bytes, Tempo 40 KB je 100 ms
function icyBody(write, end) {
  let pos = 0, timer;
  const tick = () => {
    for (let k = 0; k < 10; k++) {
      // Endlos-Sender: die Testdatei läuft immer wieder von vorn
      const blk = Buffer.alloc(META);
      for (let i = 0; i < META; i++) blk[i] = mp3[(pos + i) % mp3.length];
      write(blk);
      pos += META;
      const t = 'StreamTitle=\'' + TITLES[Math.floor(pos / 60000) % TITLES.length] + '\';';
      const len = Math.ceil(Buffer.byteLength(t) / 16);
      const m = Buffer.alloc(1 + len * 16); m[0] = len; m.write(t, 1);
      write(m);
    }
    timer = setTimeout(tick, 100);
  };
  tick();
  return () => clearTimeout(timer);
}
const srv = http.createServer((q, r) => {
  if (q.url === '/weiter') { r.writeHead(302, { Location: '/live' }); return r.end(); }
  r.writeHead(200, { 'content-type': 'audio/mpeg', 'icy-metaint': String(META) });
  const stop = icyBody((b) => r.write(b), () => r.end());
  q.on('close', stop);
});
const old = net.createServer((s) => {
  s.once('data', () => {
    s.write('ICY 200 OK\r\nicy-name: Alt\r\nicy-metaint: ' + META + '\r\ncontent-type: audio/mpeg\r\n\r\n');
    const stop = icyBody((b) => s.write(b), () => s.end());
    s.on('close', stop); s.on('error', stop);
  });
});
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Zählt Ton-Pakete ab Byte 0 (die Testdatei läuft im Kreis, an der Nahtstelle endet die Kette)
const frames = (b) => { let i = 0, n = 0; while (i < b.length) { const l = mp3Len(b, i, b.length); if (l <= 0) break; i += l; n++; } return { n, rest: b.length - i }; };

(async () => {
  await new Promise((r) => srv.listen(0, r));
  await new Promise((r) => old.listen(0, r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foxtest-'));
  rec.setDir(() => path.join(tmp, 'Fox Radio'));
  ts.setCache(tmp);

  // 1. Weiterleitung + Metadaten entfernen
  let r = await radio.open(base + '/weiter');
  const parts = [];
  let have = 0;
  for await (const c of r.stream) { parts.push(c); have += c.length; if (have >= 200000) break; }
  const got = Buffer.concat(parts).subarray(0, 200000);
  ok(r.final.endsWith('/live'), 'Weiterleitung gefolgt');
  ok(got.equals(mp3.subarray(0, 200000)), 'Ton ohne Metadaten unverändert (' + got.length + ' Bytes verglichen)');
  ok(TITLES.includes(radio.NOW.get(base + '/weiter')), 'Titel gelesen: ' + radio.NOW.get(base + '/weiter'));
  await wait(200);
  ok(!radio.isActive(base + '/weiter'), 'Verbindung danach nicht mehr aktiv');

  // 2. Alter Server mit "ICY 200 OK"
  const ou = 'http://127.0.0.1:' + old.address().port + '/';
  r = await radio.open(ou);
  let n = 0;
  for await (const c of r.stream) { n += c.length; if (n > 50000) break; }
  ok(n > 50000 && TITLES.includes(radio.NOW.get(ou)), 'Alter SHOUTcast-Server: Ton und Titel (' + radio.NOW.get(ou) + ')');

  // 3. Kurze Titelabfrage (wie „peek“)
  const pu = base + '/live?peek';
  radio.now(pu, true);
  await wait(800);
  const pn = radio.now(pu, false);
  ok(/Pärt/.test(pn.title) && pn.age >= 0 && pn.age < 3, 'Titelabfrage: ' + pn.title + ' (vor ' + pn.age + ' s)');
  ok(!radio.isActive(pu), 'Titelabfrage hält keine Verbindung offen');

  // 4. Aufnahme mit Titelwechseln
  const ru = base + '/live';
  ok(rec.start(ru, 'Test: Sender', 0), 'Aufnahme gestartet');
  ok(!rec.start(ru, 'X', 0), 'Zweite Aufnahme gleichzeitig abgelehnt');
  await wait(4200);
  rec.stop();
  await wait(400);
  const s = rec.state();
  ok(!s.running && s.file && !s.error, 'Aufnahme beendet: ' + s.file + ' ' + s.bytes + ' Bytes ' + (s.error || ''));
  ok(s.tracks.length >= 2 && s.tracks[0].b === 0, 'Titelwechsel gemerkt: ' + s.tracks.map((t) => t.b + ' ' + t.t).join(' | '));
  const file = path.join(rec.dir(), s.file);
  const fr = frames(fs.readFileSync(file));
  ok(fs.statSync(file).size === s.bytes && fr.n > 100, 'Datei vollständig, ' + fr.n + ' Ton-Pakete');

  // 5. Aufteilen mit Lücke und Ende
  const T = s.tracks;
  const sp = await rec.split(s.file, [{ b: 0, e: T[1].b, name: T[0].t + ' (Anfang fehlt)' }, { b: T[1].b + 3000, name: T[1].t + ' / Teil' }]);
  ok(sp.length === 2, 'Zwei Teile: ' + sp.map((x) => x.file + ' ' + x.bytes).join(' | '));
  sp.forEach((x) => { const b = fs.readFileSync(path.join(rec.dir(), x.file)); const f = frames(b); ok(b[0] === 0xff && f.n > 50, x.file + ': beginnt sauber, ' + f.n + ' Pakete am Stück'); });
  ok(!sp[1].file.includes('/'), 'Ungültige Zeichen im Namen ersetzt');
  ok(rec.remove(s.file) && !fs.existsSync(file), 'Original gelöscht');

  // 6. Zurückspul-Puffer
  ts.start(ru);
  await wait(1500);
  const a = ts.read(0, 20000, false), b = ts.read(5000, 20000, true);
  const bb = Buffer.from(b.data, 'base64');
  ok(a.total > 20000 && a.ext === 'mp3' && a.running, 'Puffer wächst: ' + a.total + ' Bytes, ' + a.ext);
  ok(b.from >= 5000 && bb[0] === 0xff && mp3Len(bb, 0, bb.length) > 0, 'Lesen ab Ton-Paket: ab ' + b.from);
  ts.stop();
  await wait(300);
  ok(!ts.read(0, 10, false).running, 'Puffer gestoppt');

  fs.rmSync(tmp, { recursive: true, force: true });
  srv.close(); old.close();
  if (fails) { console.log(fails + ' Fehler'); process.exit(1); }
  console.log('Windows-Radio: alle Tests bestanden.');
  process.exit(0);
})().catch((e) => { console.log('FEHLER ' + (e.stack || e)); process.exit(1); });
