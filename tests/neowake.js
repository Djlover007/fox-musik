// Neowake-Teil mit nachgebauten Neowake-Seiten prüfen (Strukturen aus echten Diagnosen von app.neowake.de).
// Läuft bei jedem Build. Schlägt ein Schritt fehl, wird keine APK veröffentlicht.
const path = require('path');
const { chromium } = require('playwright');
(async () => {
  const args = ['--autoplay-policy=no-user-gesture-required'];
  let b;
  if (process.env.FOX_SYSTEM_CHROME) { try { b = await chromium.launch({ channel: 'chrome', args }); } catch (e) { b = await chromium.launch({ args }); } }
  else b = await chromium.launch({ args });
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const e = []; p.on('pageerror', (x) => e.push(x.message));
  await p.route(/^https?:\/\//, (r) => r.abort());
  let step = '';
  const ok = (n) => console.log('  ok  ' + n);
  const check = (c, m) => { if (!c) throw new Error(m); };
  const main = async () => (await p.locator('#main').innerText()).replace(/\n+/g, ' | ');
  try {
 await p.addInitScript(()=>{
    window.__cbs=[];window.__dl=[];window.__req=[];
    const _pl=HTMLMediaElement.prototype.play;window.__els=[];HTMLMediaElement.prototype.play=function(){if(!window.__els.includes(this))window.__els.push(this);return _pl.call(this);};
    const U='https://app.neowake.de';
    const cat='<html><body><header class="elementor"><a href="/kategorie-schlaf/">Schlaf</a></header><div class="esg-grid"><ul>'+
     '<li class="filterall eg-item" data-id="1001" data-title="deep-sleep-delta"><a href="/playlist/deep-sleep-delta/"><img data-lazysrc="'+U+'/wp-content/uploads/delta.jpg" alt="Deep Sleep Delta"></a><div class="esg-content eg-element-3">Deep Sleep Delta</div><div class="esg-content eg-element-5">Play</div></li>'+
     '<li class="filterall eg-item" data-id="1002" data-title="theta-traum"><a href="/playlist/theta-traum/"><img src="'+U+'/wp-content/uploads/theta.jpg"></a><div class="esg-content eg-element-3">Theta Traumreise</div></li>'+
     '</ul></div><script>var x={ndTxt:"No More Items for the Selected Filter",loadMoreItems:[            [2003,[-1,"plist_96","playlist-category_58"]],[2004,[-1,"plist_85"]]]};</script></body></html>';
    const pages={
     '/kategorie-schlaf/':{status:200,type:'text/html',text:cat},
     '/favoriten/':{status:200,type:'text/html',text:'<html><script>var CCC_MY_FAVORITE_LIST = {"api":"'+U+'/wp-admin/admin-ajax.php","action":"ccc_my_favorite-list-action","nonce":"n0nce"};</script></html>'},
    };
    const json=(o)=>({status:200,type:'application/json; charset=UTF-8',text:JSON.stringify(o)});
    const upd={info:async()=>({versionCode:86}),audioDevice:async()=>({name:'Handy-Lautsprecher'}),netInfo:async()=>({metered:false}),neowakeStatus:async()=>({hasSession:true}),neowakeState:async()=>({open:false}),
     neowakeDownload:async(o)=>{window.__dl.push(o);return {ok:true};},
     neowakeFetch:async(o)=>{const u=o.url.replace(U,'');window.__req.push((o.method||'GET')+' '+u.split('&nonce')[0].slice(0,70));
       if(pages[u])return pages[u];
       if(u.startsWith('/wp-json/wp/v2/album?'))return json([{id:2003,title:{rendered:'Alpha &amp; Omega'},link:U+'/playlist/alpha-omega/',_embedded:{'wp:featuredmedia':[{source_url:U+'/a.jpg',media_details:{sizes:{medium:{source_url:U+'/a-m.jpg'}}}}]}},{id:2004,title:{rendered:'Gamma Fokus'},link:U+'/playlist/gamma/'}]);
       if(/^\/wp-json\/wp\/v2\/album\/1001/.test(u))return json({content:{rendered:'<p>Tiefe Delta-Wellen für erholsamen Schlaf.</p><p>Am besten mit Kopfhörern.</p>'}});
       if(u.startsWith('/?load=playlist.json')&&/albums=1001/.test(u))return json({tracks:[{mp3:U+'/wp-content/uploads/t1.mp3',track_title:'Delta 1 Hz',lenght:'30:00',poster:U+'/delta.jpg',description:'Sanfter Einstieg'},{mp3:U+'/wp-content/uploads/t2.mp3',track_title:'Delta 2 Hz',lenght:'1:00:00'}]});
       if(u.startsWith('/wp-admin/admin-ajax.php')&&o.method==='POST')return {status:200,type:'text/html',text:'<div class="list-ccc_favorite"><span data-post_id-ccc_favorite="1001"></span><div class="title-post"><a href="/playlist/deep-sleep-delta/">Deep Sleep Delta</a></div><img src="'+U+'/delta.jpg"></div>'};
       if(u.startsWith('/wp-json/wp/v2/search'))return json([{id:1002,title:'Theta Traumreise',url:U+'/playlist/theta-traum/'}]);
       return {status:404,type:'text/html',text:'nicht gefunden'};}};
    const any=(base)=>new Proxy(base,{get:(t,k)=>k in t?t[k]:(k==='addListener'?((nm,cb)=>{window.__cbs.push(cb);return {remove(){}};}):(async()=>({})))});
    window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'android',convertFileSrc:x=>x,Plugins:{Updater:any(upd),Playback:any({}),MediaScan:any({scan:async()=>({songs:[]})})},registerPlugin:(n)=>any(n==='Updater'?upd:{})};
   });
  
    step = 'Neowake-Reiter';
    await p.goto('file://' + path.resolve(__dirname, '..', 'index.html')); await p.waitForTimeout(3000);
    await p.click('.nb[data-n="neowake"]'); await p.waitForTimeout(1200);
    check((await main()).includes('Anmeldung gespeichert'), 'Anmeldestatus fehlt');
    ok(step);
    step = 'Kategorie mit nachgeladenen Kacheln';
    await p.click('.nw-chip[data-key="/kategorie-schlaf/"]'); await p.waitForTimeout(1500);
    const cat = await main();
    check(cat.includes('Deep Sleep Delta') && cat.includes('Theta Traumreise') && cat.includes('Alpha & Omega') && cat.includes('Gamma Fokus'), 'Kacheln fehlen: ' + cat.slice(0, 160));
    ok(step);
    step = 'Album mit Beschreibung und Titeln';
    await p.click('[data-type="nwa"][data-key="1001"]'); await p.waitForTimeout(1800);
    const al = await main();
    check(al.includes('2 Titel') && al.includes('Delta 1 Hz') && al.includes('30:00') && al.includes('Tiefe Delta-Wellen'), 'Album unvollständig: ' + al.slice(0, 200));
    ok(step);
    step = 'Abspielen';
    await p.click('#main [data-act="play"][data-i="0"]'); await p.waitForTimeout(2500);
    check((await p.locator('#miniT').innerText()) === 'Delta 1 Hz', 'Titel startet nicht');
    ok(step);
    step = 'Herunterladen in den Ordner Neowake';
    await p.click('#main [data-act="nwdl"] >> nth=1'); await p.waitForTimeout(800);
    const dl = await p.evaluate(() => window.__dl[0] || null);
    check(dl && dl.folder === 'Neowake' && dl.name === 'Delta 2 Hz' && dl.album === 'Deep Sleep Delta', 'Download falsch: ' + JSON.stringify(dl));
    ok(step);
    step = 'Favoriten';
    await p.click('.nb[data-n="home"]'); await p.waitForTimeout(400);
    await p.click('.nb[data-n="neowake"]'); await p.waitForTimeout(600);
    await p.click('.nw-chip[data-key="/favoriten/"]'); await p.waitForTimeout(1500);
    check((await main()).includes('Deep Sleep Delta'), 'Favoriten fehlen');
    ok(step);
    step = 'Suche findet Neowake-Sessions';
    await p.click('[data-n="search"] >> nth=0'); await p.waitForTimeout(400);
    await p.fill('#q', 'Theta'); await p.waitForTimeout(2500);
    check((await main()).includes('Theta Traumreise'), 'Neowake-Suche liefert nichts');
    ok(step);
    step = 'Keine Skriptfehler';
    check(e.length === 0, e.join(' | '));
    ok(step);
    console.log('Neowake: alle Tests bestanden.');
    await b.close();
  } catch (x) {
    console.error('FEHLER bei „' + step + '“: ' + x.message);
    await b.close(); process.exit(1);
  }
})();
