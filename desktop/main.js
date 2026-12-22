// Fox Musik für Windows: dieselbe App (index.html) in einem eigenen Fenster. Alles, was auf dem Handy
// der Android-Teil erledigt (Musik finden, Radio-Titel, Aufnahme, Zurückspulen, Neowake, Wecker, Updates),
// macht hier dieses Hauptprogramm. Die App spricht es über dieselben Namen an wie auf dem Handy.
'use strict';
const { app, BrowserWindow, protocol, ipcMain, session, shell, dialog, Notification, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const tls = require('tls');
const https = require('https');
const { Readable } = require('stream');
const { spawn } = require('child_process');

// Zertifikate aus Windows mitnutzen (z. B. wenn ein Virenscanner HTTPS prüft)
try { if (tls.getCACertificates) https.globalAgent.options.ca = [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]; } catch (e) { /* egal */ }

const radio = require('./lib/radio');
const rec = require('./lib/rec');
const ts = require('./lib/ts');
const scanLib = require('./lib/scan');
const id3 = require('./lib/id3');
const party = require('./lib/party');
const alarm = require('./lib/alarm');

const APP_DIR = path.join(__dirname, 'app');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const BUILD = readJson(path.join(APP_DIR, 'build.json')) || { versionCode: 0 };

if (process.env.FOX_USER_DATA) app.setPath('userData', process.env.FOX_USER_DATA);
if (process.env.FOX_HOST_RULES) app.commandLine.appendSwitch('host-resolver-rules', process.env.FOX_HOST_RULES);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }]);
app.setAppUserModelId('de.foxmusik.desktop');

let pendingCmd = '', pendingAlarm = null, quitting = false;
function takeArgs(argv) {
  for (const a of argv || []) {
    let m;
    if ((m = /^--cmd=(.*)$/.exec(a))) pendingCmd = m[1];
    if ((m = /^--alarm=(.*)$/.exec(a))) pendingAlarm = { id: m[1] };
  }
}
takeArgs(process.argv);

if (!app.requestSingleInstanceLock()) { app.quit(); return; }

/* ---------- Einstellungen des Programms (Fenster, Ordner, Sicherung) ---------- */
let cfg = {};
const cfgFile = () => path.join(app.getPath('userData'), 'fox-desktop.json');
function saveCfg() { try { fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 1)); } catch (e) { /* egal */ } }
const musicDir = () => cfg.musicDir || process.env.FOX_MUSIC || app.getPath('music');
const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch (e) { return false; } };
const folders = () => [musicDir()].concat(cfg.folders || []).filter(isDir);
const slash = (p) => String(p).split(path.sep).join('/');
function inside(p, root) { const r = path.resolve(root).toLowerCase() + path.sep, x = path.resolve(p).toLowerCase(); return x.startsWith(r) || x === path.resolve(root).toLowerCase(); }
const allowedFile = (p) => folders().some((f) => inside(p, f)) || inside(p, app.getPath('userData'));

/* ---------- Fenster ---------- */
let win = null;
function emit(plugin, name, data) { if (win && !win.isDestroyed()) win.webContents.send('fox:event', plugin, name, data); }
function domEvent(name) { if (win && !win.isDestroyed()) win.webContents.send('fox:dom', name); }
function showWin() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function createWindow() {
  const b = cfg.bounds || { width: 1180, height: 840 };
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, minWidth: 380, minHeight: 560, show: false,
    title: 'Fox Musik', backgroundColor: '#0e1014', autoHideMenuBar: true, icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', spellcheck: false },
  });
  win.setMenu(null);
  win.once('ready-to-show', () => { if (cfg.max) win.maximize(); if (!process.env.FOX_HIDDEN) win.show(); });
  win.on('close', () => { try { cfg.bounds = win.getNormalBounds(); cfg.max = win.isMaximized(); saveCfg(); } catch (e) { /* egal */ } quitting = true; });
  win.on('closed', () => { win = null; if (nwWin && !nwWin.isDestroyed()) nwWin.destroy(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https?|mailto|spotify):/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://fox/')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    if (i.key === 'F12' || (i.control && i.shift && i.key.toLowerCase() === 'i')) win.webContents.toggleDevTools();
  });
  // Hat die Aufgabenplanung die App zum Wecken gestartet, fragt die App nach dem Laden nach (wie auf dem Handy)
  win.webContents.on('did-finish-load', () => { if (pendingAlarm) setTimeout(() => domEvent('fox-alarm'), 1500); });
  win.loadURL('app://fox/index.html');
}

/* ---------- Dateien und Streams für die App ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav' };
const mimeOf = (f) => MIME[path.extname(f).toLowerCase()] || 'application/octet-stream';

function fileResponse(full, req, extra) {
  let st;
  try { st = fs.statSync(full); } catch (e) { return new Response('Nicht gefunden', { status: 404 }); }
  const h = Object.assign({ 'Content-Type': mimeOf(full), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' }, extra || {});
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (m && st.size) {
    let a = m[1] === '' ? st.size - Number(m[2]) : Number(m[1]);
    let z = m[1] !== '' && m[2] !== '' ? Number(m[2]) : st.size - 1;
    a = Math.max(0, a); z = Math.min(st.size - 1, z);
    if (a > z) return new Response('', { status: 416, headers: { 'Content-Range': 'bytes */' + st.size } });
    h['Content-Range'] = 'bytes ' + a + '-' + z + '/' + st.size;
    h['Content-Length'] = String(z - a + 1);
    return new Response(Readable.toWeb(fs.createReadStream(full, { start: a, end: z })), { status: 206, headers: h });
  }
  h['Content-Length'] = String(st.size);
  return new Response(Readable.toWeb(fs.createReadStream(full)), { status: 200, headers: h });
}

async function radioResponse(u) {
  try {
    const r = await radio.open(u);
    if (!r.stream) return new Response('', { status: r.status || 502, headers: { 'Access-Control-Allow-Origin': '*' } });
    return new Response(Readable.toWeb(r.stream), { status: 200, headers: { 'Content-Type': r.type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
  } catch (e) { return new Response('', { status: 502, headers: { 'Access-Control-Allow-Origin': '*' } }); }
}

const isNeowake = (u) => { try { const h = new URL(u).hostname; return h === 'neowake.de' || h.endsWith('.neowake.de'); } catch (e) { return false; } };
const nwAllowed = (u) => { try { const x = new URL(u), h = x.hostname; return x.protocol === 'https:' && (isNeowake(u) || h === 'brain-plus.de' || h.endsWith('.brain-plus.de')); } catch (e) { return false; } };
const nwSes = () => session.fromPartition('persist:neowake');
const netSes = () => session.fromPartition('fox-net');
const spSes = () => session.fromPartition('persist:spotify');
let UA = 'Mozilla/5.0';

// Neowake-Audio durchreichen: so gilt es als eigene Quelle, und Equalizer & Co. wirken auch dort (wie NwProxy.java)
async function nwResponse(u, req) {
  if (!nwAllowed(u)) return new Response('', { status: 403 });
  try {
    const headers = { 'User-Agent': UA };
    const rg = req.headers.get('range');
    if (rg) headers.Range = rg;
    const r = await nwSes().fetch(u, { headers, credentials: 'include' });
    const out = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Accept-Ranges': r.headers.get('accept-ranges') || 'bytes', 'Content-Type': (r.headers.get('content-type') || 'audio/mpeg').split(';')[0] };
    for (const k of ['content-length', 'content-range', 'last-modified', 'etag']) { const v = r.headers.get(k); if (v) out[k] = v; }
    return new Response(r.body, { status: r.status, headers: out });
  } catch (e) { return new Response('', { status: 502, headers: { 'Access-Control-Allow-Origin': '*' } }); }
}

function registerProtocol() {
  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    if (u.host !== 'fox') return new Response('', { status: 404 });
    const p = decodeURIComponent(u.pathname);
    if (p === '/_file') {
      const f = u.searchParams.get('p') || '';
      const full = path.resolve(f);
      if (!allowedFile(full)) return new Response('Nicht erlaubt', { status: 403 });
      return fileResponse(full, req);
    }
    if (p === '/_radio') return radioResponse(u.searchParams.get('u') || '');
    if (p === '/_nwproxy') return nwResponse(u.searchParams.get('u') || '', req);
    const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    const full = path.join(APP_DIR, rel);
    if (!full.startsWith(APP_DIR + path.sep)) return new Response('', { status: 404 });
    return fileResponse(full, req);
  });
}

/* ---------- Abrufe aus dem Netz (über Chromium: System-Proxy und Windows-Zertifikate gelten) ---------- */
async function readText(r, limit) {
  if (!r.body) return '';
  const reader = r.body.getReader(), parts = [];
  let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(Buffer.from(value)); n += value.length; if (n > limit) { reader.cancel().catch(() => {}); break; } }
  return Buffer.concat(parts).toString('utf8');
}

async function webFetch(a) {
  const url = String(a.url || '');
  if (!/^https:\/\//.test(url)) throw new Error('Ungueltige Adresse');
  const cookies = a.cookies !== false && isNeowake(url);
  const headers = { 'User-Agent': UA, 'Accept-Language': 'de-DE,de;q=0.9' };
  if (a.probe) headers.Range = 'bytes=0-1';
  const init = { method: 'GET', headers, credentials: cookies ? 'include' : 'omit', redirect: 'follow' };
  if (String(a.method || '').toUpperCase() === 'POST') {
    init.method = 'POST';
    init.body = String(a.body || '');
    headers['Content-Type'] = a.contentType || 'application/x-www-form-urlencoded; charset=UTF-8';
    headers['X-Requested-With'] = 'XMLHttpRequest';
    headers.Origin = 'https://app.neowake.de';
    headers.Referer = 'https://app.neowake.de/favoriten/';
  }
  const r = await (cookies ? nwSes() : netSes()).fetch(url, init);
  let text = '';
  if (a.probe) { try { await r.body?.cancel(); } catch (e) { /* egal */ } } else text = await readText(r, 6 * 1024 * 1024);
  return { status: r.status, type: r.headers.get('content-type') || '', url: r.url || url, text };
}

async function fetchBuf(url, ses, headers) {
  const r = await (ses || netSes()).fetch(url, { headers: Object.assign({ 'User-Agent': UA }, headers || {}), credentials: ses ? 'include' : 'omit' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}

function toJpeg(buf, max) {
  try {
    let img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return null;
    const s = img.getSize();
    if (max && Math.max(s.width, s.height) > max) img = img.resize(s.width >= s.height ? { width: max } : { height: max });
    return img.toJPEG(86);
  } catch (e) { return null; }
}

const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Neowake';
function freeFile(dir, base, ext) { let f = path.join(dir, base + '.' + ext); for (let k = 1; fs.existsSync(f); k++) f = path.join(dir, base + ' (' + k + ').' + ext); return f; }

async function neowakeDownload(a) {
  const url = String(a.url || '');
  if (!/^https:\/\//.test(url)) throw new Error('Ungueltige Adresse');
  const ses = isNeowake(url) ? nwSes() : netSes();
  const r = await ses.fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://app.neowake.de/' }, credentials: 'include' });
  if (r.status !== 200) { try { await r.body?.cancel(); } catch (e) { /* egal */ } throw new Error('Neowake antwortet mit ' + r.status); }
  const type = String(r.headers.get('content-type') || '').toLowerCase();
  if (type.includes('text/html')) { try { await r.body?.cancel(); } catch (e) { /* egal */ } throw new Error('Neowake hat statt der Datei eine Webseite geschickt (angemeldet?)'); }
  const p = (() => { try { return new URL(r.url || url).pathname.toLowerCase(); } catch (e) { return ''; } })();
  const ext = /\.m4a$/.test(p) ? 'm4a' : /\.wav$/.test(p) ? 'wav' : /\.ogg$/.test(p) ? 'ogg' : /\.flac$/.test(p) ? 'flac' : 'mp3';
  const dir = path.join(musicDir(), clean(a.folder || 'Neowake'), clean(a.album || 'Neowake'));
  fs.mkdirSync(dir, { recursive: true });
  const name = clean(a.name || 'Neowake');
  const target = path.join(dir, name + '.' + ext);
  const tmp = target + '.part';
  const total = Number(r.headers.get('content-length')) || 0;
  const fd = fs.openSync(tmp, 'w');
  let got = 0, last = -1;
  try {
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      fs.writeSync(fd, Buffer.from(value));
      got += value.length;
      if (total > 0) { const pct = Math.floor((got * 100) / total); if (pct !== last && pct % 5 === 0) { last = pct; emit('Updater', 'nwDownload', { id: a.id || '', percent: pct }); } }
    }
  } finally { fs.closeSync(fd); }
  if (ext === 'mp3') {
    let cover = null;
    if (a.cover) { try { cover = toJpeg(await fetchBuf(String(a.cover)), 600); } catch (e) { cover = null; } }
    const head = Buffer.alloc(10);
    const rfd = fs.openSync(tmp, 'r');
    fs.readSync(rfd, head, 0, 10, 0);
    fs.closeSync(rfd);
    const skip = id3.existing(head);
    const tag = id3.build(a.name || '', a.artist || 'Neowake', a.album || '', a.desc || '', cover);
    const ws = fs.createWriteStream(target);
    ws.write(tag);
    await new Promise((resolve, reject) => { const rs = fs.createReadStream(tmp, { start: skip }); rs.on('error', reject); ws.on('error', reject); ws.on('finish', resolve); rs.pipe(ws); });
    fs.unlinkSync(tmp);
  } else {
    try { fs.unlinkSync(target); } catch (e) { /* egal */ }
    fs.renameSync(tmp, target);
  }
  return { size: got, file: path.basename(target) };
}

/* ---------- Neowake-Fenster (Anmeldung, Wiedergabe in der Neowake-Seite) ---------- */
const NW_START = 'https://app.neowake.de/dashboard/';
let nwWin = null, nwState = '', nwResult = '';
const BRIDGE = (() => { try { return fs.readFileSync(path.join(APP_DIR, 'nw-bridge.js'), 'utf8'); } catch (e) { return ''; } })();
function nwInject() { if (nwWin && !nwWin.isDestroyed() && BRIDGE) nwWin.webContents.executeJavaScript(BRIDGE).catch(() => {}); }
function openNeowake(url) {
  const want = url && isNeowake(url) ? url : '';
  if (!nwWin || nwWin.isDestroyed()) {
    nwWin = new BrowserWindow({ width: 1150, height: 820, title: 'Neowake · Fox Musik', autoHideMenuBar: true, icon: path.join(__dirname, 'build', 'icon.png'),
      webPreferences: { partition: 'persist:neowake', preload: path.join(__dirname, 'nw-preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
    nwWin.setMenu(null);
    nwWin.webContents.setUserAgent(UA);
    // Schließen versteckt nur (wie „Zurück“ auf dem Handy): die Anmeldung und laufende Wiedergabe bleiben
    nwWin.on('close', (e) => { if (!quitting) { e.preventDefault(); nwWin.hide(); if (win) showWin(); } });
    nwWin.on('closed', () => { nwWin = null; nwState = ''; });
    nwWin.webContents.on('did-finish-load', nwInject);
    nwWin.webContents.on('did-navigate-in-page', nwInject);
    nwWin.webContents.setWindowOpenHandler(({ url: u }) => { if (isNeowake(u)) nwWin.loadURL(u); else if (/^https?:/i.test(u)) shell.openExternal(u); return { action: 'deny' }; });
    nwWin.webContents.on('will-navigate', (e, u) => { if (!isNeowake(u) && !/^(about|blob|data):/i.test(u)) { e.preventDefault(); if (/^https?:/i.test(u)) shell.openExternal(u); } });
    nwWin.loadURL(want || NW_START);
  } else if (want) nwWin.loadURL(want);
  nwWin.show(); nwWin.focus();
}

/* ---------- Spotify-Anmeldung ---------- */
async function spLoggedIn() { try { return (await spSes().cookies.get({ url: 'https://open.spotify.com', name: 'sp_dc' })).length > 0; } catch (e) { return false; } }
function spWindow(url) {
  const w = new BrowserWindow({ width: 520, height: 760, title: 'Bei Spotify anmelden', autoHideMenuBar: true, parent: win || undefined, webPreferences: { partition: 'persist:spotify', contextIsolation: true, sandbox: true } });
  w.setMenu(null);
  w.webContents.setUserAgent(UA);
  w.loadURL(url);
  return w;
}
function spotifyLogin() {
  return new Promise((resolve) => {
    const w = spWindow('https://accounts.spotify.com/de/login?continue=https%3A%2F%2Fopen.spotify.com%2F');
    const check = async () => { if (await spLoggedIn()) { if (!w.isDestroyed()) w.close(); } };
    w.webContents.on('did-navigate', check);
    w.webContents.on('did-navigate-in-page', check);
    w.on('closed', async () => resolve({ loggedIn: await spLoggedIn() }));
  });
}
// Mixcloud-Seite zum Anmelden: gleiche Sitzung wie der eingebettete Player, aber ohne Zugriff auf Fox Musik
const isMixcloud = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)mixcloud\.com$/.test(x.hostname); } catch (e) { return false; } };
function mixcloudOpen(a) {
  return new Promise((resolve) => {
    const w = new BrowserWindow({ width: 1100, height: 800, title: 'Mixcloud · Fenster schließen, um zu Fox Musik zurückzukehren', autoHideMenuBar: true, parent: win || undefined, webPreferences: { contextIsolation: true, sandbox: true } });
    w.setMenu(null);
    w.on('page-title-updated', (e) => e.preventDefault());
    w.webContents.setUserAgent(UA);
    w.loadURL(isMixcloud(String(a.url || '')) ? String(a.url) : 'https://www.mixcloud.com/').catch(() => {});
    w.on('closed', () => resolve({}));
  });
}
async function mixcloudLogout() {
  const c = session.defaultSession.cookies;
  for (const k of await c.get({ domain: 'mixcloud.com' })) await c.remove('https://' + k.domain.replace(/^\./, '') + k.path, k.name).catch(() => {});
  return {};
}
function spotifyAuth(a) {
  return new Promise((resolve, reject) => {
    const redirect = String(a.redirect || '');
    const w = spWindow(String(a.url || ''));
    let done = false;
    const hit = (e, u) => { if (!done && redirect && String(u).startsWith(redirect)) { done = true; if (e && e.preventDefault) e.preventDefault(); resolve({ url: String(u) }); setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 50); } };
    w.webContents.on('will-redirect', hit);
    w.webContents.on('will-navigate', hit);
    w.webContents.on('did-navigate', (e, u) => hit(null, u));
    w.on('closed', () => { if (!done) reject(new Error('abgebrochen')); });
  });
}

/* ---------- Update auf eine neue Setup.exe ---------- */
let dlFile = '';
async function downloadUpdate(a) {
  const url = String(a.url || '');
  if (!/^https:\/\//.test(url)) throw new Error('Ungueltige Adresse');
  const r = await netSes().fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const total = Number(r.headers.get('content-length')) || 0;
  const f = path.join(app.getPath('temp'), 'Fox-Musik-Setup-neu.exe');
  const fd = fs.openSync(f, 'w');
  let got = 0, last = -1, head = null;
  try {
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!head) head = Buffer.from(value.subarray(0, 2));
      fs.writeSync(fd, Buffer.from(value));
      got += value.length;
      if (total) { const pct = Math.floor((got * 100) / total); if (pct !== last) { last = pct; emit('Updater', 'progress', { percent: pct }); } }
    }
  } finally { fs.closeSync(fd); }
  if (total && got < total) throw new Error('Download unvollstaendig (' + got + ' von ' + total + ' Bytes)');
  if (got < 1000000 || !head || head.toString('latin1') !== 'MZ') throw new Error('Download zu klein (' + got + ' Bytes), das ist kein Windows-Setup');
  dlFile = f;
  return { size: got };
}
function installUpdate() {
  if (!dlFile || !fs.existsSync(dlFile)) throw new Error('Keine Update-Datei');
  // Still installieren und danach Fox Musik wieder starten
  spawn(dlFile, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => { quitting = true; app.quit(); }, 400);
  return {};
}

/* ---------- Alles, was die App aufrufen kann ---------- */
const downloadsFile = (name) => {
  const d = app.getPath('downloads');
  const ext = path.extname(name) || '.json', base = path.basename(name, ext);
  return freeFile(d, clean(base), ext.slice(1));
};

const H = {
  Updater: {
    info: () => ({ versionCode: BUILD.versionCode || 0, versionName: app.getVersion(), platform: 'windows' }),
    download: downloadUpdate,
    install: installUpdate,
    saveText: (a) => { const f = downloadsFile(String(a.name || 'fox-musik-sicherung.json')); fs.writeFileSync(f, String(a.text || ''), 'utf8'); shell.showItemInFolder(f); return { where: 'Downloads', path: f }; },
    openUrl: async (a) => {
      const u = String(a.url || ''), fb = String(a.fallback || '');
      try { if (!/^(https?|mailto|spotify|ms-settings):/i.test(u)) throw new Error('x'); await shell.openExternal(u); return {}; } catch (e) {
        if (fb && /^https?:/i.test(fb)) { await shell.openExternal(fb); return {}; }
        throw new Error('Keine App gefunden');
      }
    },
    spotifyWake: async () => {
      const installed = !!app.getApplicationNameForProtocol('spotify://');
      if (installed) { try { await shell.openExternal('spotify:'); } catch (e) { /* egal */ } }
      return { installed };
    },
    spotifyLogin,
    spotifyAuth,
    mixcloudOpen,
    mixcloudLogout,
    spotifyStatus: async () => ({ loggedIn: await spLoggedIn() }),
    spotifyLogout: async () => { await spSes().clearStorageData(); return {}; },
    openNeowake: (a) => { openNeowake(String(a.url || '')); return {}; },
    neowakeFetch: webFetch,
    neowakeDownload,
    neowakeState: () => ({ open: !!(nwWin && !nwWin.isDestroyed()), state: nwState }),
    neowakeControl: (a) => { if (nwWin && !nwWin.isDestroyed()) nwWin.webContents.executeJavaScript('window.__foxnwCtl&&window.__foxnwCtl(' + JSON.stringify(String(a.cmd || 'toggle')) + ')').catch(() => {}); return {}; },
    neowakeRun: async (a) => {
      if (!nwWin || nwWin.isDestroyed()) throw new Error('Neowake ist nicht offen');
      nwResult = '';
      nwWin.webContents.executeJavaScript(String(a.code || '')).catch(() => {});
      const end = Date.now() + (Number(a.timeout) || 30000);
      while (!nwResult && Date.now() < end) await new Promise((r) => setTimeout(r, 250));
      return { result: nwResult };
    },
    neowakeDiag: async () => {
      if (!nwWin || nwWin.isDestroyed()) throw new Error('Neowake ist nicht offen');
      const v = await nwWin.webContents.executeJavaScript("window.__foxnwDiag?window.__foxnwDiag():''").catch(() => '');
      return { diag: JSON.stringify(v == null ? '' : v) };
    },
    neowakeStatus: async () => { const c = await nwSes().cookies.get({ domain: 'neowake.de' }).catch(() => []); return { hasSession: c.length > 0 }; },
    neowakeLogout: async () => { await nwSes().clearStorageData(); if (nwWin && !nwWin.isDestroyed()) nwWin.destroy(); return {}; },
    imageB64: async (a) => {
      let b;
      try { b = await fetchBuf(String(a.url || '')); } catch (e) { throw new Error('Bild nicht ladbar'); }
      const j = toJpeg(b, 512);
      return { data: (j || b).toString('base64') };
    },
    setAlarm: async (a) => ({ mode: await alarm.schedule(Number(a.at) || 0, String(a.id || ''), process.execPath, appArg()) }),
    alarmPending: () => { const p = pendingAlarm; pendingAlarm = null; return p ? { pending: true, id: p.id } : { pending: false, id: '' }; },
    shareText: (a) => { clipboard.writeText(String(a.text || '')); note('In die Zwischenablage kopiert', 'Mit Strg+V einfügen, z. B. in WhatsApp oder eine E-Mail.'); return {}; },
    shareImage: (a) => {
      const buf = Buffer.from(String(a.b64 || ''), 'base64');
      const d = path.join(app.getPath('pictures'), 'Fox Musik');
      fs.mkdirSync(d, { recursive: true });
      const f = freeFile(d, clean(path.basename(String(a.name || 'fox-rueckblick.png'), '.png')), 'png');
      fs.writeFileSync(f, buf);
      try { clipboard.writeImage(nativeImage.createFromBuffer(buf)); } catch (e) { /* egal */ }
      shell.showItemInFolder(f);
      return { path: f };
    },
    backupPick: async () => {
      const r = await dialog.showSaveDialog(win, { title: 'Sicherung speichern unter', defaultPath: cfg.backupPath || path.join(app.getPath('documents'), 'Fox Musik Sicherung.json'), filters: [{ name: 'Sicherung', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) throw new Error('abgebrochen');
      cfg.backupPath = r.filePath; saveCfg();
      return { uri: r.filePath };
    },
    backupWrite: (a) => { if (!cfg.backupPath) throw new Error('kein Speicherort'); fs.writeFileSync(cfg.backupPath, String(a.text || ''), 'utf8'); return {}; },
    backupInfo: () => ({ uri: cfg.backupPath || '' }),
    backupClear: () => { delete cfg.backupPath; saveCfg(); return {}; },
    radioNow: (a) => radio.now(String(a.url || ''), a.peek),
    recStart: (a) => ({ ok: rec.start(String(a.url || ''), String(a.name || 'Radio'), Number(a.minutes) || 0) }),
    recStop: () => { rec.stop(); return {}; },
    recState: () => rec.state(),
    recSplit: async (a) => ({ files: await rec.split(String(a.file || ''), a.parts || []) }),
    recDelete: (a) => ({ ok: rec.remove(String(a.file || '')) }),
    tsStart: (a) => { ts.start(String(a.url || '')); return { ok: true }; },
    tsStop: () => { ts.stop(); return {}; },
    tsRead: (a) => ts.read(Number(a.from) || 0, Number(a.max) || 131072, !!a.align),
    partyStart: (a) => party.start(a, (d) => emit('Playback', 'action', { action: 'party', data: d })),
    partyData: (a) => { party.data(a); return {}; },
    partyStop: () => { party.stop(); return {}; },
    openSoundFx: async () => { await shell.openExternal('ms-settings:sound'); return {}; },
    pickImage: async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Bild auswählen', properties: ['openFile'], filters: [{ name: 'Bilder', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }] });
      if (r.canceled || !r.filePaths[0]) throw new Error('abgebrochen');
      const b = fs.readFileSync(r.filePaths[0]);
      const j = toJpeg(b, 1200);
      if (!j && !/\.(webp|gif)$/i.test(r.filePaths[0])) throw new Error('Bild nicht lesbar');
      return { data: (j || b).toString('base64') };
    },
    pickText: async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Sicherung öffnen', properties: ['openFile'], filters: [{ name: 'Sicherung', extensions: ['json', 'txt'] }, { name: 'Alle Dateien', extensions: ['*'] }] });
      if (r.canceled || !r.filePaths[0]) throw new Error('abgebrochen');
      return { text: fs.readFileSync(r.filePaths[0], 'utf8') };
    },
    notify: (a) => { note(String(a.title || 'Fox Musik'), String(a.text || '')); return {}; },
    cmdPending: () => { const c = pendingCmd; pendingCmd = ''; return { cmd: c }; },
    setShortcuts: (a) => {
      if (process.platform !== 'win32') return {};
      const args = appArg();
      const task = (title, cmd) => ({ program: process.execPath, arguments: args + '--cmd=' + cmd, iconPath: process.execPath, iconIndex: 0, title: String(title).slice(0, 60), description: String(title).slice(0, 120) });
      const list = (a.items || []).map((i) => task(i.label, i.cmd)).concat((a.stations || []).map((s) => task('Radio: ' + s.name, 'rd:' + s.uuid)));
      app.setUserTasks(list);
      return {};
    },
    // Nur am PC: Musik-Ordner verwalten
    folders: () => ({ music: slash(musicDir()), extra: (cfg.folders || []).map(slash), recordings: slash(rec.dir()) }),
    addFolder: async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Ordner mit Musik hinzufügen', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths[0]) throw new Error('abgebrochen');
      cfg.folders = Array.from(new Set((cfg.folders || []).concat(r.filePaths[0]))); saveCfg();
      return { added: slash(r.filePaths[0]) };
    },
    removeFolder: (a) => { const p = path.resolve(String(a.path || '')).toLowerCase(); cfg.folders = (cfg.folders || []).filter((f) => path.resolve(f).toLowerCase() !== p); saveCfg(); return {}; },
    openFolder: async (a) => { const p = String(a.path || ''); if (isDir(p) && allowedFile(path.join(p, 'x'))) await shell.openPath(p); return {}; },
  },
  Playback: {
    setLibrary: () => ({}),
    update: (a) => { if (win && !win.isDestroyed()) win.setTitle(a.stop || !a.title ? 'Fox Musik' : String(a.title) + (a.artist ? ' – ' + a.artist : '') + ' · Fox Musik'); return {}; },
    setCover: () => ({}),
  },
  MediaScan: {
    requestAccess: () => ({ granted: true }),
    scan: async () => ({ songs: await scanLib.scan(folders(), path.join(app.getPath('userData'), 'scan-cache.json')) }),
  },
};

// Beim Start aus dem Entwicklungsordner muss der App-Ordner mitgegeben werden, im fertigen Programm nicht
function appArg() { return app.isPackaged ? '' : '"' + app.getAppPath() + '" '; }
function note(title, body) { try { if (Notification.isSupported()) new Notification({ title, body, icon: path.join(__dirname, 'build', 'icon.png') }).show(); } catch (e) { /* egal */ } }

ipcMain.on('fox:methods', (e) => { const o = {}; for (const k of Object.keys(H)) o[k] = Object.keys(H[k]); e.returnValue = o; });
ipcMain.handle('fox:call', async (e, plugin, method, args) => {
  const from = String((e.senderFrame && e.senderFrame.url) || '');
  if (!from.startsWith('app://fox/')) return { ok: false, error: 'Nicht erlaubt' };
  const fn = H[plugin] && H[plugin][method];
  if (!fn) return { ok: false, error: 'Nicht verfügbar: ' + method };
  try { return { ok: true, value: (await fn(args || {}, e)) || {} }; } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
});
ipcMain.on('nw:report', (e, j) => { nwState = String(j || ''); });
ipcMain.on('nw:result', (e, j) => { nwResult = String(j || ''); });

/* ---------- Start ---------- */
app.on('second-instance', (e, argv) => {
  const before = { cmd: pendingCmd };
  takeArgs(argv);
  showWin();
  if (pendingAlarm) { const id = pendingAlarm.id; pendingAlarm = null; alarm.fire(id); }
  if (pendingCmd && pendingCmd !== before.cmd) domEvent('fox-cmd');
});
alarm.onFire((id) => { showWin(); emit('Playback', 'action', { action: 'alarm', data: id }); });
// Nur für automatische Tests: Befehle wie aus der Taskleiste (Sprungliste) auslösen
if (process.env.FOX_TEST) global.foxTest = { cmd: (c) => { pendingCmd = c; domEvent('fox-cmd'); }, folders, H };

app.whenReady().then(() => {
  cfg = readJson(cfgFile()) || {};
  rec.setDir(() => path.join(musicDir(), 'Fox Radio'));
  const cache = path.join(app.getPath('userData'), 'cache');
  fs.mkdirSync(cache, { recursive: true });
  ts.setCache(cache);
  UA = session.defaultSession.getUserAgent().replace(/\s?Electron\/\S+/, '').replace(/\s?fox-musik\/\S+/i, '');
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => (perm === 'media' || perm === 'speaker-selection') && String(origin).startsWith('app://fox'));
  // Mixcloud erlaubt seinen Player auf allen Seiten ("frame-ancestors *"). Der Stern gilt aber nur für http-Seiten,
  // nicht für app://. Nur diese allgemeine Freigabe wird auf die App ausgeweitet, ein echtes Verbot bleibt bestehen.
  session.defaultSession.webRequest.onHeadersReceived({ urls: ['https://player-widget.mixcloud.com/*'] }, (d, cb) => {
    const rh = Object.assign({}, d.responseHeaders);
    for (const k of Object.keys(rh)) if (/^content-security-policy$/i.test(k)) rh[k] = rh[k].map((v) => v.replace(/frame-ancestors([^;]*\s)\*(?=\s|;|$)/i, 'frame-ancestors$1* app:'));
    cb({ responseHeaders: rh });
  });
  registerProtocol();
  createWindow();
});
app.on('before-quit', () => { quitting = true; try { rec.stop(); ts.stop(); party.stop(); } catch (e) { /* egal */ } });
app.on('window-all-closed', () => app.quit());
if (process.env.FOX_TEST) for (const ev of ['window-all-closed', 'before-quit', 'will-quit', 'quit']) app.on(ev, () => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'quit.log'), ev + ' ' + Date.now() + '\n'); } catch (e) { /* egal */ } });
