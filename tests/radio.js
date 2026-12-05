// Test der Radio-Titelanzeige über Radioplayer (Angaben der Sender). Die App läuft wie auf dem Handy,
// alle Antworten von außen sind nachgebaut. Schlägt ein Schritt fehl, bricht der Build ab.
const path = require('path');
const fs = require('fs');
const mp3 = fs.readFileSync(path.join(__dirname, 'fixtures', 'radio-32k.mp3'));
const { chromium } = require('playwright');

// 40 Sekunden leiser Ton als WAV: genug, damit das "Radio" läuft
const sr = 8000, n = sr * 40, wav = Buffer.alloc(44 + n * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(800 * Math.sin(i / 5)), 44 + i * 2);

(async () => {
  const args = ['--autoplay-policy=no-user-gesture-required'];
  let browser;
  if (process.env.FOX_SYSTEM_CHROME) {
    try { browser = await chromium.launch({ channel: 'chrome', args }); }
    catch (e) { browser = await chromium.launch({ args }); }
  } else browser = await chromium.launch({ args });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  // Die Sender-Streams kommen als WAV aus dem Test, alles andere aus dem Netz wird abgewiesen
  await p.route(/^https?:\/\//, (r) => {
    const u = r.request().url();
    if (/fixture\.mp3/.test(u)) return r.fulfill({ status: 200, contentType: 'audio/mpeg', body: mp3, headers: { 'access-control-allow-origin': '*' } });
    if (/(\.radio\.test|live-sm\.absolutradio\.de)\//.test(u)) return r.fulfill({ status: 200, contentType: 'audio/wav', body: wav });
    return r.abort();
  });
  let step = '';
  const ok = (name) => console.log('  ok  ' + name);
  const check = (cond, msg) => { if (!cond) throw new Error(msg); };
  try {
    await p.addInitScript(() => {
      window.__cbs = []; window.__rn = []; window.__fx = []; window.__ts = {};
      // Zurückspul-Puffer wie auf dem Handy: wächst mit 4000 Byte pro Sekunde (32 kbit/s)
      const mp3p = fetch('https://edge12.radio.test/fixture.mp3').then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b));
      const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
      const now = () => Math.floor(Date.now() / 1000);
      const ev = (id) => {
        const t0 = now();
        if (id === '229') return { results: { now: { type: 'PE_E', song: true, name: 'One Of Us', artistName: 'Joan Osborne', imageUrl: 'https://assets.radioplayer.org/coverArt/abc.jpg', startTime: String(t0 - 60), stopTime: String(t0 + 180) },
          previous: { 1: { song: true, name: 'Easy', artistName: 'Commodores', startTime: String(t0 - 400), stopTime: String(t0 - 61) }, 2: { type: 'SI', name: '' }, 3: { song: true, name: 'Easy On Me', artistName: 'Adele', startTime: String(t0 - 200), stopTime: String(t0 - 61) } } }, pollNext: 6000 };
        if (id === '300') return { results: { now: { song: true, name: 'Hey Ya!', artistName: 'Outkast', startTime: String(t0 - 30), stopTime: String(t0 + 200) } }, pollNext: 15000 };
        return { results: { now: { type: 'SI', name: '' } }, pollNext: 6000 };
      };
      const search = (q) => {
        q = decodeURIComponent(q); const g = [];
        if (/absolut relax/i.test(q)) g.push({ type: 'SI', rpId: '229', serviceName: 'Absolut relax' }, { type: 'OD', rpId: '229', name: 'Podcast' });
        if (/absolut top/i.test(q)) g.push({ type: 'SI', rpId: '301', serviceName: 'Absolut TOP Weihnachten' }, { type: 'SI', rpId: '300', serviceName: 'Absolut TOP 2000er' });
        if (/klassik/i.test(q)) g.push({ type: 'SI', rpId: '50', serviceName: 'Klassik Radio' });
        return 'callback(' + JSON.stringify({ responseStatus: 'SUCCESS', results: { 1: { groupID: 'A', results: Object.assign({}, g) } } }) + ')';
      };
      const svc = { 300: 'https://absolut-top.live-sm.absolutradio.de/absolut-top?aggregator=rp', 301: 'https://absolut-xmas.live-sm.absolutradio.de/absolut-xmas', 50: 'https://stream.klassikradio.de/live/mp3-192' };
      const upd = {
        info: async () => ({ versionCode: 999 }), audioDevice: async () => ({ name: 'Handy' }), netInfo: async () => ({ metered: false }),
        tsStart: async (o) => { window.__ts = { url: o.url, t0: Date.now() - 20000 }; return { ok: true }; },
        tsStop: async () => ({}),
        tsRead: async (o) => {
          const u = await mp3p, T = window.__ts, secs = (Date.now() - T.t0) / 1000, total = Math.min(u.length, Math.floor(secs * 4000));
          let from = o.from; if (o.align) { while (from + 1 < total && !(u[from] === 0xff && (u[from + 1] & 0xe0) === 0xe0)) from++; }
          const end = Math.min(total, from + (o.max || 131072));
          return { from, data: end > from ? b64(u.subarray(from, end)) : '', total, secs, running: true, ext: total > 0 ? 'mp3' : '', error: '' };
        },
        radioNow: async (o) => { window.__rn.push({ peek: o.peek, url: o.url }); return { title: '', age: -1, final: '' }; },
        neowakeFetch: async (o) => {
          const u = o.url; window.__fx.push(u);
          if (u.includes('qp/v4/search')) return { status: 200, text: search(u.split('query=')[1]) };
          if (u.includes('qp/v4/events')) return { status: 200, text: JSON.stringify(ev(u.split('rpId=')[1])) };
          const m = u.match(/public\/service\/(\d+)/);
          if (m && svc[m[1]]) return { status: 200, text: JSON.stringify({ streams: [{ url: svc[m[1]] }] }) };
          return { status: 404, text: '' };
        },
      };
      const any = (base) => new Proxy(base, { get: (t, k) => (k in t ? t[k] : k === 'addListener' ? (nm, cb) => { window.__cbs.push(cb); return { remove() {} }; } : async () => ({})) });
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', convertFileSrc: (x) => x, Plugins: { Updater: any(upd), Playback: any({}), MediaScan: any({ scan: async () => ({ songs: [] }) }) }, registerPlugin: (n) => any(n === 'Updater' ? upd : {}) };
    });
    await p.goto('file://' + path.resolve(__dirname, '..', 'index.html'));
    await p.waitForTimeout(2000);
    await p.evaluate(async () => {
      const db = await new Promise((r) => { const q = indexedDB.open('songbox'); q.onsuccess = () => r(q.result); });
      await new Promise((r) => {
        const tx = db.transaction('meta', 'readwrite');
        tx.objectStore('meta').put({ playlists: [], favs: [], stats: {}, fx2: true, radioFav: [
          { uuid: 'a1', name: 'Absolut Relax', url: 'https://edge12.radio.test/absolut-relax', bitrate: 64 },
          { uuid: 'a2', name: 'Absolut TOP', url: 'https://edge12.live-sm.absolutradio.de/absolut-top', bitrate: 64 },
          { uuid: 'a3', name: 'Klassik Radio Healing', url: 'https://stream.radio.test/healing/mp3', bitrate: 128 }] }, 'state');
        tx.oncomplete = r;
      });
    });
    await p.reload();
    await p.waitForTimeout(2500);
    const emit = (a, d) => p.evaluate(([a, d]) => window.__cbs.forEach((cb) => { try { cb({ action: a, data: d }); } catch (e) {} }), [a, d]);
    const mini = () => p.evaluate(() => ((document.querySelector('#mini') || document.body).innerText || '').replace(/\n+/g, ' | '));
    const waitMini = (re, ms) => p.waitForFunction((src) => new RegExp(src).test((document.querySelector('#mini') || document.body).innerText || ''), re.source, { timeout: ms }).then(() => true, () => false);

    step = 'Absolut Relax: Titel vom Sender wird angezeigt';
    await emit('search', 'Absolut Relax');
    check(await waitMini(/One Of Us/, 15000), 'Kein Titel im Mini-Player: ' + (await mini()));
    ok(step);

    step = 'Absolut Relax: Cover vom Sender, keine Dauer-Verbindung zum Stream';
    await p.waitForTimeout(13000);
    check(await p.evaluate(() => [...document.querySelectorAll('[style]')].some((el) => /coverArt\/abc\.jpg/.test(el.getAttribute('style')))), 'Cover fehlt');
    const rn = await p.evaluate(() => window.__rn.splice(0));
    check(rn.filter((x) => x.peek).length <= 1, 'Zu viele eigene Senderverbindungen: ' + rn.filter((x) => x.peek).length);
    const fx = await p.evaluate(() => window.__fx.splice(0));
    check(fx.filter((u) => /qp\/v4\/search/.test(u)).length === 1, 'Sender mehrfach gesucht');
    ok(step);

    step = 'Verlauf zeigt die Playlist des Senders';
    await p.click('[data-act="openplayer"]').catch(() => {});
    await p.waitForTimeout(400);
    await p.click('#pHist');
    await p.waitForTimeout(600);
    const sh = await p.locator('#sheet').innerText();
    check(/Playlist des Senders/.test(sh) && /Easy On Me/.test(sh) && /Commodores/.test(sh), 'Verlauf: ' + sh.slice(0, 200));
    await p.mouse.click(195, 20); await p.waitForTimeout(300);
    await p.evaluate(() => { const pl = document.querySelector('#player'); if (pl) pl.classList.remove('open'); });
    ok(step);

    step = 'Ähnlicher Name (Absolut TOP / TOP 2000er) wird über den Stream erkannt';
    await emit('search', 'Absolut TOP');
    check(await waitMini(/Hey Ya!/, 15000), 'Kein Titel: ' + (await mini()));
    ok(step);

    step = 'Zurückspulen: −30 s, Titel passend zur Stelle, Live-Knopf';
    await p.click('[data-act="openplayer"]').catch(() => {});
    await p.waitForTimeout(500);
    check(!(await p.locator('#pTs').isHidden()), 'Zurückspul-Leiste fehlt (Puffer nicht aktiv)');
    await p.click('[data-act="tsjump"][data-v="-30"]');
    await p.waitForTimeout(2500);
    const lv = await p.locator('#pTsLive').innerText();
    check(/−/.test(lv), 'Nach −30 s keine Verzögerung angezeigt: ' + lv);
    await p.click('#pTsLive');
    await p.waitForTimeout(2500);
    check(/^Live$/.test((await p.locator('#pTsLive').innerText()).trim()), 'Live-Knopf springt nicht zurück: ' + (await p.locator('#pTsLive').innerText()));
    await p.click('#pHist');
    await p.waitForTimeout(600);
    const dg = await p.locator('#sheet').innerText();
    check(!/Fehler:/.test(dg) && /Quelle gerade: Radioplayer/.test(dg.replace(/\n/g, ' ')), 'Diagnose: ' + dg.slice(dg.indexOf('Diagnose')).replace(/\n+/g, ' | '));
    await p.mouse.click(195, 20); await p.waitForTimeout(300);
    await p.evaluate(() => { const pl = document.querySelector('#player'); if (pl) pl.classList.remove('open'); });
    ok(step);

    step = 'Klassik Radio Healing bekommt nicht die Titel von Klassik Radio';
    await p.evaluate(() => window.__fx.splice(0));
    await emit('search', 'Klassik Radio Healing');
    await p.waitForTimeout(9000);
    const fx2 = await p.evaluate(() => window.__fx.splice(0));
    check(!fx2.some((u) => /events\?rpId=50/.test(u)), 'Falscher Sender zugeordnet');
    ok(step);

    step = 'Keine Skriptfehler';
    check(!errs.length, errs.join(' / '));
    ok(step);
    console.log('Radio: alle Tests bestanden.');
    await browser.close();
  } catch (e) {
    console.log('FEHLER bei: ' + step + '\n  ' + e.message);
    await browser.close();
    process.exit(1);
  }
})();
