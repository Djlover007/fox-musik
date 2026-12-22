// Test von Mixcloud: Suche, offizieller Player (hier nachgebaut, gleiches Nachrichten-Protokoll),
// Stelle merken, Zusammenspiel mit eigener Musik, Benachrichtigung und Sleep-Timer.
const path = require('path');
const { chromium } = require('playwright');
const W = 'https://player-widget.mixcloud.com';
const cast = (n, len) => ({ key: '/dj-fox/mix-' + n + '/', name: 'Mix Nummer ' + n, audio_length: len || 3600, created_time: new Date().toISOString(), user: { username: 'dj-fox', name: 'DJ Fox', key: '/dj-fox/' }, pictures: { large: 'https://img.test/' + n + '.jpg' } });
const widget = `<body>Player<script>
let pos=0,playing=false;const dur=3600;const up=(o)=>parent.postMessage(JSON.stringify(Object.assign({mixcloud:'playerWidget'},o)),'*');
const ev=(n,a)=>up({type:'event',data:{eventName:n,args:a||[]}});window.log=[];
addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='getApi')return up({type:'api',data:{}});
 const {methodName:n,methodId:id,args}=m.data;log.push(n+(args.length?':'+args[0]:''));let v;
 if(n==='play'){playing=true;ev('play');}if(n==='pause'){playing=false;ev('pause');}if(n==='seek'){v=true;pos=args[0];}
 up({type:'methodResponse',data:{methodId:id,value:v}});});
window.end=()=>{playing=false;ev('ended');};window.fail=()=>{playing=false;ev('error');};
setInterval(()=>{if(playing){pos++;ev('progress',[pos,dur]);}},200);up({type:'ready'});
</script></body>`;
const sr = 8000, n = sr * 30, wav = Buffer.alloc(44 + n * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
(async () => {
  const args = ['--autoplay-policy=no-user-gesture-required'];
  let b; try { b = await chromium.launch(process.env.FOX_SYSTEM_CHROME ? { channel: 'chrome', args } : { args }); } catch (e) { b = await chromium.launch({ args }); }
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route(/^https?:\/\//, (r) => {
    const u = r.request().url();
    if (u.startsWith(W)) return r.fulfill({ contentType: 'text/html', body: widget });
    if (u.includes('/song.wav')) return r.fulfill({ contentType: 'audio/wav', body: wav });
    return r.abort();
  });
  await p.addInitScript(() => {
    window.__dt = 0; const dn = Date.now.bind(Date); Date.now = () => dn() + window.__dt;
    window.__cbs = []; window.__upd = []; window.__urls = [];
    const _p = HTMLMediaElement.prototype.play; window.__els = []; HTMLMediaElement.prototype.play = function () { if (!window.__els.includes(this)) window.__els.push(this); return _p.call(this); };
    const cast = (n) => ({ key: '/dj-fox/mix-' + n + '/', name: 'Mix Nummer ' + n, audio_length: 3600, created_time: new Date().toISOString(), user: { username: 'dj-fox', name: 'DJ Fox' }, pictures: { large: 'https://img.test/' + n + '.jpg' } });
    const upd = { info: async () => ({ versionCode: 999 }), neowakeFetch: async ({ url }) => {
      window.__urls.push(url); let j = null;
      if (/api\.mixcloud\.com\/search\/.*type=user/.test(url)) j = { data: [{ username: 'dj-fox', name: 'DJ Fox', pictures: {} }] };
      else if (/\/dj-fox\/$/.test(url)) j = { username: 'dj-fox', name: 'DJ Fox', pictures: {} };
      else if (/\/dj-fox\/playlists\/\?/.test(url)) j = { data: window.__nopl ? [] : [{ key: '/dj-fox/playlists/abend/', name: 'Abendliste' }] };
      else if (/\/playlists\/abend\/cloudcasts\//.test(url)) j = { data: [cast(5), cast(6)] };
      else if (/offset=30/.test(url)) j = { data: [cast(2), cast(3)], paging: {} };
      else if (/api\.mixcloud\.com\/(search|popular|new|dj-fox\/cloudcasts)\//.test(url)) j = { data: [cast(1), cast(2)], paging: { next: 'https://api.mixcloud.com/x/?offset=30' } };
      else if (/api\.mixcloud\.com\/dj-fox\/mix-9\//.test(url)) j = cast(9);
      return j ? { status: 200, text: JSON.stringify(j) } : { status: 404, text: '' };
    }, imageB64: async () => ({ data: 'AAAA' }), mixcloudOpen: async (o) => { window.__page = o.url; return {}; } };
    const any = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : k === 'addListener' ? (nm, cb) => { window.__cbs.push(cb); return { remove() {} }; } : async () => ({})) });
    const pb = { update: async (o) => { window.__upd.push(o); } };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', convertFileSrc: () => 'https://x.test/song.wav', Plugins: { Updater: any(upd), Playback: any(pb), MediaScan: any({ scan: async () => ({ songs: [{ id: '1', title: 'Eigenes Lied', artist: 'Ich', album: 'A', duration: 60, path: '/storage/emulated/0/Music/a.wav' }] }) }) }, registerPlugin: () => any({}) };
  });
  let step = ''; const ok = (s) => console.log('  ok  ' + s), check = (c, m) => { if (!c) throw new Error(m); };
  const wait = (ms) => p.waitForTimeout(ms), last = () => p.evaluate(() => window.__upd[window.__upd.length - 1]);
  const fr = () => p.frames().find((f) => f.url().startsWith(W)), log = () => fr().evaluate(() => window.log.join(' '));
  const emit = (o) => p.evaluate((o) => window.__cbs.forEach((cb) => { try { cb(o); } catch (e) {} }), o);
  const open = async () => { await p.click('.nb[data-n="lib"]'); await wait(200); await p.click('[data-tab="mixcloud"]'); await wait(400); };
  try {
    await p.goto('file://' + path.resolve(__dirname, '..', 'index.html')); await wait(3000);
    step = 'Reiter Mixcloud zeigt angesagte Mixe, „Mehr laden“ ohne Doppelte';
    await open(); await p.click('[data-act="mcmore"]'); await wait(300);
    check(await p.locator('#main [data-act="mcplay"]').count() === 3, 'Anzahl ' + await p.locator('#main [data-act="mcplay"]').count()); ok(step);

    step = 'Eigene Musik stoppt, Mix spielt im sichtbaren Player';
    await p.click('[data-tab="tracks"]'); await wait(200); await p.click('#main [data-act="play"]'); await wait(1200);
    check(await p.evaluate(() => window.__els.some((a) => !a.paused)), 'Eigenes Lied spielt nicht');
    await open(); await p.click('#main [data-act="mcplay"][data-i="0"]'); await wait(1500);
    check(await p.evaluate(() => window.__els.every((a) => a.paused)), 'Eigenes Lied läuft weiter');
    const bb = await p.locator('#mcFrame iframe').boundingBox();
    check(bb && bb.height === 60 && bb.y + bb.height < 844, 'Player nicht sichtbar');
    check(!(await p.locator('#mini').isVisible()), 'Zwei Player-Leisten');
    check(/play/.test(await log()), 'Kein Start: ' + await log());
    let l = await last(); check(l.title === 'Mix Nummer 1' && l.playing === true, JSON.stringify(l)); ok(step);
    if (process.env.FOX_SHOT) await p.screenshot({ path: process.env.FOX_SHOT });

    step = 'Player bleibt beim Wechsel der Ansicht, Benachrichtigung steuert ihn';
    await p.click('.nb[data-n="radio"]'); await wait(300); check(fr(), 'Player weg');
    await emit({ action: 'pause' }); await wait(200); check((await last()).playing === false, 'Pause');
    await emit({ action: 'play' }); await wait(200); check((await last()).playing === true, 'Play');
    await emit({ action: 'seek', position: 600000 }); await wait(400); check(/seek:600/.test(await log()), await log()); ok(step);

    step = 'Merken, schließen und an der Stelle weiterhören';
    await p.click('#mcHeart'); await p.click('[data-act="mcclose"]'); await wait(200);
    check(!fr() && (await last()).title === 'Eigenes Lied', 'Nach dem Schließen: ' + JSON.stringify(await last()));
    await open(); check(/Gemerkte Mixe/.test(await p.innerText('#main')) && /weiter bei 10:/.test(await p.innerText('#main')), 'Liste');
    await p.click('#main [data-act="mcplay"][data-k="fav"]'); await wait(1000); check(/seek:60\d/.test(await log()), await log()); ok(step);

    step = 'Eigenes Lied schließt Mixcloud';
    await p.click('[data-tab="tracks"]'); await wait(200); await p.click('#main [data-act="play"]'); await wait(1000);
    check(!fr() && await p.evaluate(() => window.__els.some((a) => !a.paused)), 'Mixcloud noch offen'); check((await last()).title === 'Eigenes Lied', 'Benachrichtigung'); ok(step);

    step = 'Suche nach DJs, DJ merken, Link einfügen';
    await open(); await p.fill('#mcq', 'fox & co'); await p.press('#mcq', 'Enter'); await wait(300);
    check(await p.evaluate(() => window.__urls.some((u) => /q=fox%20%26%20co&type=cloudcast/.test(u))), 'Suchadresse');
    await p.click('[data-act="mckind"][data-l="user"]'); await wait(300); await p.click('[data-type="mcu"]'); await wait(300);
    await p.click('[data-act="mcfollow"]'); await wait(200); check(/Gemerkt/.test(await p.innerText('#main')), 'DJ nicht gemerkt');
    await open(); await p.click('[data-act="mcclear"]').catch(() => {}); await wait(300); check(/Neu von deinen DJs/.test(await p.innerText('#main')), 'Neuheiten fehlen');
    await p.fill('#mcq', 'https://www.mixcloud.com/dj-fox/mix-9/?utm=1'); await p.press('#mcq', 'Enter'); await wait(1200);
    check((await p.innerText('#mcT')) === 'Mix Nummer 9', 'Link'); ok(step);

    step = 'Nächster Mix nach dem Ende';
    await p.click('#main [data-act="mcplay"][data-k="top"][data-i="0"]'); await wait(1000); await fr().evaluate(() => window.end()); await wait(1200);
    check((await p.innerText('#mcT')) === 'Mix Nummer 2', await p.innerText('#mcT')); ok(step);

    step = 'Sleep-Timer: leiser, dann Pause';
    await p.click('[data-act="settings"]'); await wait(300); await p.click('[data-sa="sleepmenu"]'); await wait(300); await p.click('[data-sa="sleepset"][data-v="15"]'); await wait(200); await p.mouse.click(195, 20);
    await p.evaluate(() => { window.__dt = 15 * 60000 - 30000; }); await wait(2200); check(/setVolume:0\.\d/.test(await log()), await log());
    await p.evaluate(() => { window.__dt = 15 * 60000 + 1000; }); await wait(2200); check((await last()).playing === false && /setVolume:1$/.test(await log()), await log()); ok(step);

    step = 'Fehler wird gemeldet'; await fr().evaluate(() => window.fail()); await wait(200); check(/nicht abspielen/.test(await p.innerText('#toast')), 'Keine Meldung'); ok(step);
    step = 'Konto verbinden, Playlist hören, Ausweg ohne öffentliche Playlists';
    await open(); await p.click('[data-act="mclogin"]'); await wait(300); await p.click('[data-sa="mcpage"]'); await wait(200);
    check(await p.evaluate(() => window.__page) === '', 'Anmeldefenster');
    await p.fill('#mcName', 'gibtsnicht'); await p.click('[data-sa="mcsave"]'); await wait(300); check(/gibt es bei Mixcloud nicht/.test(await p.innerText('#toast')), 'Falscher Name');
    await p.fill('#mcName', 'https://www.mixcloud.com/dj-fox/'); await p.click('[data-sa="mcsave"]'); await wait(500);
    if (process.env.FOX_SHOT) await p.screenshot({ path: process.env.FOX_SHOT });
    await p.click('text=Abendliste'); await wait(400); await p.click('text=Alle abspielen'); await wait(1000);
    check((await p.innerText('#mcT')) === 'Mix Nummer 5', 'Playlist'); await fr().evaluate(() => window.end()); await wait(900); check((await p.innerText('#mcT')) === 'Mix Nummer 6', 'Playlist weiter');
    await open(); await p.evaluate(() => { window.__nopl = 1; }); await p.click('[data-type="mcme"]'); await wait(200); await p.click('[data-act="mcreload"]'); await wait(400);
    await p.click('[data-act="mcpage"]'); check(/www\.mixcloud\.com\/dj-fox\/playlists\/$/.test(await p.evaluate(() => window.__page)), 'Ausweg');
    await wait(300); await p.click('[data-act="mclogin"]'); await wait(200); await p.click('[data-sa="mclogout"]'); await wait(300); check(/Mein Mixcloud verbinden/.test(await p.innerText('#main')), 'Trennen'); ok(step);

    step = 'Keine Skriptfehler'; check(!errs.length, errs.join(' / ')); ok(step);
    console.log('Mixcloud: alle Tests bestanden.'); await b.close();
  } catch (e) { console.log('FEHLER bei: ' + step + '\n  ' + e.message + ' ' + errs.join('/')); await b.close(); process.exit(1); }
})();
