// Probe mit dem echten Mixcloud (nur Hinweis, bricht den Build nicht ab): Liste laden, Mix abspielen, springen.
'use strict';
const path = require('path'), os = require('os'), fs = require('fs');
const { _electron } = require('playwright');
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fox-mc-'));
  const app = await _electron.launch({ executablePath: require('electron'), args: (process.platform === 'linux' ? ['--no-sandbox'] : []).concat([path.resolve(__dirname, '..')]), env: Object.assign({}, process.env, { FOX_USER_DATA: path.join(tmp, 'd'), FOX_MUSIC: tmp }) });
  const w = await app.firstWindow();
  w.on('console', (m) => { if (m.type() === 'error') console.log('  Konsole: ' + m.text().slice(0, 250)); });
  w.on('response', (r) => { if (/player-widget\.mixcloud\.com\/\?/.test(r.url())) console.log('  Player-Antwort ' + r.status() + ' CSP: ' + (r.headers()['content-security-policy'] || '-').slice(0, 300) + ' XFO: ' + (r.headers()['x-frame-options'] || '-')); });
  const main = () => w.innerText('#main');
  try {
    await w.waitForSelector('.nb[data-n="lib"]', { timeout: 20000 }); await w.waitForTimeout(2500);
    await w.click('.nb[data-n="lib"]'); await w.click('[data-tab="mixcloud"]');
    for (const l of ['House', 'Techno', 'Chillout']) { await w.click('[data-act="mclist"][data-l="' + l + '"]'); await w.waitForTimeout(5000); console.log('  Liste ' + l + ': ' + await w.locator('[data-k="top"][data-act="mcplay"]').count() + ' Mixe'); }
    await w.fill('#mcq', 'deep house'); await w.press('#mcq', 'Enter'); await w.waitForTimeout(5000);
    console.log('  Suche: ' + (await main()).replace(/\n+/g, ' | ').slice(0, 300));
    let good = false;
    for (let i = 0; i < 3 && !good; i++) {
      await w.click('#main [data-act="mcplay"][data-i="' + i + '"]');
      await w.waitForTimeout(20000);
      const at = () => w.evaluate(async () => { const m = document.querySelector('#mcT').textContent; const db = await new Promise((r) => { const q = indexedDB.open('songbox'); q.onsuccess = () => r(q.result); }); const st = await new Promise((r) => { const g = db.transaction('meta').objectStore('meta').get('state'); g.onsuccess = () => r(g.result); }); return { m, p: st.mcRec[0].p, state: navigator.mediaSession.playbackState }; });
      let s = await at(); console.log('  Mix ' + i + ': ' + JSON.stringify(s) + ' Meldung: ' + await w.innerText('#toast'));
      good = s.p > 3;
      if (good) { for (let k = 0; k < 4; k++) await w.click('[data-act="mcfwd"]'); await w.waitForTimeout(14000); console.log('  nach +15 s: ' + JSON.stringify(await at()) + ' Meldung: ' + await w.innerText('#toast')); }
    }
    await w.screenshot({ path: path.join(__dirname, 'mixcloud-live.png') });
    console.log(good ? 'Mixcloud echt: spielt.' : 'Mixcloud echt: spielt NICHT.');
  } catch (e) { console.log('Mixcloud echt: Fehler ' + e.message); try { await w.screenshot({ path: path.join(__dirname, 'mixcloud-live.png') }); } catch (x) { /* egal */ } }
  setTimeout(() => process.exit(0), 5000); try { app.process().kill(); } catch (e) { /* egal */ }
})();
