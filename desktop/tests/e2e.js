// Startet die Windows-Version wirklich (Electron) und bedient sie wie ein Nutzer: Musik im Ordner finden,
// abspielen, Lautheit messen, Radio mit Titel aus dem Stream, Zurückspulen, Aufnahme, Party, Wecker.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { _electron } = require('playwright');
const id3 = require('../lib/id3');

const fixture = fs.readFileSync(path.join(__dirname, '..', '..', 'tests', 'fixtures', 'radio-32k.mp3'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fox-e2e-'));
const music = path.join(tmp, 'Musik'), ud = path.join(tmp, 'Daten');
fs.mkdirSync(path.join(music, 'Album'), { recursive: true });
fs.writeFileSync(path.join(music, 'Album', 'Testlied.mp3'), Buffer.concat([id3.build('Testlied', 'Fox Band', 'Testalbum', '', null), fixture.subarray(id3.existing(fixture))]));

// Test-Sender mit ICY-Titeln, viermal so schnell wie echt (16 KB/s), Titel wechselt alle 120 KB
const META = 8000, TITLES = ['Arvo Pärt - Spiegel im Spiegel', 'Max Richter - On the Nature of Daylight'];
const srv = http.createServer((q, r) => {
  r.writeHead(200, { 'content-type': 'audio/mpeg', 'icy-metaint': String(META), 'icy-name': 'Testradio' });
  let pos = 0;
  const t = setInterval(() => {
    const blk = Buffer.alloc(META);
    for (let i = 0; i < META; i++) blk[i] = fixture[(pos + i) % fixture.length];
    pos += META;
    const s = "StreamTitle='" + TITLES[Math.floor(pos / 120000) % 2] + "';", len = Math.ceil(Buffer.byteLength(s) / 16);
    const m = Buffer.alloc(1 + len * 16); m[0] = len; m.write(s, 1);
    r.write(Buffer.concat([blk, m]));
  }, 500);
  q.on('close', () => clearInterval(t));
});

// Programm beenden; hängt es, Fensterliste ausgeben und hart beenden
async function closeApp(app) {
  const r = await Promise.race([app.close().then(() => 'ok', () => 'ok'), new Promise((res) => setTimeout(() => res('hängt'), 15000))]);
  if (r === 'hängt' && app.process().exitCode === null) {
    console.log('  Hinweis: Beenden hängt, Fenster: ' + (await Promise.race([app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((x) => x.getTitle() + (x.isVisible() ? '' : ' (versteckt)')).join(', ')).catch((e) => e.message), new Promise((res) => setTimeout(() => res('keine Antwort'), 3000))])));
    let ql = ''; try { ql = fs.readFileSync(path.join(ud, 'quit.log'), 'utf8').replace(/\n/g, ' | '); } catch (e) { ql = 'kein Protokoll'; }
    console.log('  Ablauf: ' + ql + ' · Prozess noch da: ' + (app.process().exitCode === null));
    try { app.process().kill(); } catch (e) { /* egal */ }
  }
}
let step = '';
const ok = (n) => console.log('  ok  ' + n);
const check = (c, m) => { if (!c) throw new Error(m); };

(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const radioUrl = 'http://127.0.0.1:' + srv.address().port + '/live';
  const electron = require('electron');
  const app = await _electron.launch({
    executablePath: typeof electron === 'string' ? electron : undefined,
    args: (process.platform === 'linux' ? ['--no-sandbox'] : []).concat([path.resolve(__dirname, '..')]),
    env: Object.assign({}, process.env, { FOX_USER_DATA: ud, FOX_MUSIC: music, FOX_TEST: '1' }),
  });
  const w = await app.firstWindow();
  const errs = [];
  w.on('pageerror', (e) => errs.push(e.message));
  const P = (m, a) => w.evaluate(([m, a]) => window.Capacitor.Plugins.Updater[m](a), [m, a]);
  try {
    step = 'App startet als Windows-Version';
    await w.waitForSelector('.nb[data-n="lib"]', { timeout: 20000 });
    check(await w.evaluate(() => window.Capacitor.isDesktop === true && window.Capacitor.isNativePlatform()), 'Brücke fehlt');
    ok(step);

    step = 'Musik im Ordner gefunden (mit Titel aus den Tags)';
    await w.waitForFunction(() => /Testlied/.test(document.body.innerText), null, { timeout: 20000 });
    ok(step);

    step = 'Lokales Lied spielt, Springen klappt, Windows-Medienanzeige gesetzt';
    await w.evaluate(() => { const p = HTMLMediaElement.prototype.play; window.__els = []; HTMLMediaElement.prototype.play = function () { if (!window.__els.includes(this)) window.__els.push(this); return p.apply(this, arguments); }; });
    await w.click('.nb[data-n="lib"]'); await w.waitForTimeout(400);
    await w.click('[data-tab="tracks"]'); await w.waitForTimeout(400);
    await w.click('#main [data-act="play"][data-i="0"]');
    await w.waitForFunction(() => { const a = (window.__els || []).filter((x) => !x.paused).pop(); return a && a.currentTime > 1; }, null, { timeout: 15000 });
    const src = await w.evaluate(() => (window.__els || []).filter((x) => !x.paused).pop().src);
    check(/^app:\/\/fox\/_file\?p=/.test(src), 'Quelle: ' + src);
    await w.evaluate(() => { const a = window.__els.filter((x) => !x.paused).pop(); a.currentTime = 40; });
    await w.waitForTimeout(1500);
    const t2 = await w.evaluate(() => window.__els.filter((x) => !x.paused).pop().currentTime);
    check(t2 > 40, 'Springen ging nicht: ' + t2);
    check(await w.evaluate(() => navigator.mediaSession.metadata && navigator.mediaSession.metadata.title === 'Testlied'), 'Medienanzeige: ' + (await w.evaluate(() => navigator.mediaSession.metadata && navigator.mediaSession.metadata.title)));
    const wt = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((x) => x.getTitle()).join(' / '));
    check(/Testlied – Fox Band/.test(wt), 'Fenstertitel: ' + wt);
    ok(step);

    step = 'Lautheit messen (für gleich laute Titel)';
    const lp = path.join(music, 'Album', 'Testlied.mp3').split(path.sep).join('/');
    const ld = await P('loudness', { path: lp });
    check(ld && ld.lufs < -5 && ld.lufs > -40, 'Ergebnis: ' + JSON.stringify(ld));
    ok(step + ': ' + ld.lufs.toFixed(1) + ' LUFS');

    step = 'Fremde Dateien sind gesperrt';
    check(await w.evaluate(async () => (await fetch('app://fox/_file?p=' + encodeURIComponent('/etc/hosts'))).status) === 403, 'Datei außerhalb lesbar');
    ok(step);

    step = 'Radio über die Taskleisten-Verknüpfung starten, Titel aus dem Stream';
    await w.evaluate(async (u) => {
      const db = await new Promise((r) => { const q = indexedDB.open('songbox'); q.onsuccess = () => r(q.result); });
      const st = await new Promise((r) => { const g = db.transaction('meta').objectStore('meta').get('state'); g.onsuccess = () => r(g.result || {}); });
      st.radioFav = [{ uuid: 't1', name: 'Testradio', url: u, bitrate: 32 }];
      await new Promise((r) => { const tx = db.transaction('meta', 'readwrite'); tx.objectStore('meta').put(st, 'state'); tx.oncomplete = r; });
    }, radioUrl);
    await w.reload();
    await w.waitForSelector('.nb[data-n="lib"]', { timeout: 20000 });
    await w.waitForTimeout(2500);
    await app.evaluate(() => global.foxTest.cmd('rd:t1'));
    await w.waitForFunction((ts) => ts.some((t) => document.body.innerText.includes(t.split(' - ')[1])), TITLES, { timeout: 25000 });
    ok(step);

    step = 'Zurückspulen: −30 s und zurück zu Live';
    await w.waitForFunction(() => true);
    for (let i = 0; i < 40; i++) { const r = await P('tsRead', { from: 0, max: 1 }); if (r.total > 36 * 4000) break; await w.waitForTimeout(500); }
    await w.click('[data-act="openplayer"]').catch(() => {});
    await w.waitForTimeout(600);
    check(!(await w.locator('#pTs').isHidden()), 'Zurückspul-Leiste fehlt');
    await w.click('[data-act="tsjump"][data-v="-30"]');
    await w.waitForTimeout(2500);
    const lv = (await w.locator('#pTsLive').innerText()).trim();
    check(/−/.test(lv), 'Keine Verzögerung angezeigt: ' + lv);
    await w.click('#pTsLive');
    await w.waitForTimeout(2500);
    check(/^Live$/.test((await w.locator('#pTsLive').innerText()).trim()), 'Live-Knopf: ' + (await w.locator('#pTsLive').innerText()));
    ok(step + ' (' + lv + ')');

    step = 'Aufnahme landet in Musik\\Fox Radio und in der Bibliothek';
    await w.click('#pRec');
    await w.waitForTimeout(4000);
    await w.click('#pRec');
    await w.waitForTimeout(5000);
    const recDir = path.join(music, 'Fox Radio');
    const files = fs.existsSync(recDir) ? fs.readdirSync(recDir) : [];
    check(files.some((f) => /^Testradio .*\.mp3$/.test(f)), 'Dateien: ' + files.join(', '));
    const sz = fs.statSync(path.join(recDir, files.find((f) => /^Testradio/.test(f)))).size;
    check(sz > 20000, 'Aufnahme zu klein: ' + sz);
    ok(step + ': ' + files.join(', ') + ' (' + Math.round(sz / 1024) + ' KB)');
    await w.mouse.click(300, 20).catch(() => {});
    await w.evaluate(() => { const pl = document.querySelector('#player'); if (pl) pl.classList.remove('open'); });

    step = 'Party-Server im WLAN';
    const pr = await P('partyStart', { html: '<h1>Party</h1>', songs: '[{"id":"1","t":"Testlied"}]', pin: '' });
    const body = await new Promise((res) => http.get('http://127.0.0.1:8642/songs', (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(d)); }).on('error', (e) => res('Fehler ' + e.message)));
    check(/Testlied/.test(body), 'Antwort: ' + body);
    await P('partyStop', {});
    ok(step + (pr.url ? ': ' + pr.url + ', QR ' + (pr.qr ? 'da' : 'fehlt') : ' (kein WLAN im Test)'));

    step = 'Wecker klingelt';
    await w.evaluate(() => { window.__alarm = 0; });
    const am = await P('setAlarm', { at: Date.now() + 2500, id: 'test' });
    check(am.mode !== 'off', 'Modus ' + am.mode);
    const fired = await w.waitForFunction(() => /Wecker|Guten Morgen|Schlummern/i.test(document.body.innerText), null, { timeout: 12000 }).then(() => true, () => false);
    check(fired, 'Kein Wecker sichtbar');
    await P('setAlarm', { at: 0, id: '' });
    ok(step + ' (' + am.mode + ')');

    step = 'Sicherung in Downloads speichern';
    const sv = await P('saveText', { name: 'fox-test-sicherung.json', text: '{"ok":1}' });
    check(sv.path && fs.readFileSync(sv.path, 'utf8') === '{"ok":1}', 'Gespeichert: ' + JSON.stringify(sv));
    fs.unlinkSync(sv.path);
    ok(step);

    step = 'Musik-Ordner abfragen';
    const fo = await P('folders', {});
    check(fo.music && fo.recordings && /Fox Radio$/.test(fo.recordings), JSON.stringify(fo));
    ok(step);

    step = 'Keine Skriptfehler';
    check(!errs.length, errs.join(' / '));
    ok(step);
    console.log('Windows-Version: alle Tests bestanden.');
    await closeApp(app);
    srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(0);
  } catch (e) {
    console.log('FEHLER bei: ' + step + '\n  ' + e.message);
    try { await w.screenshot({ path: path.join(__dirname, 'e2e-fehler.png') }); } catch (x) { /* egal */ }
    await closeApp(app);
    srv.close();
    process.exit(1);
  }
})();
