// Brücke zwischen der App (index.html) und dem Windows-Programm. Die App sieht hier dasselbe
// „Capacitor“-Objekt wie auf dem Handy und ruft dieselben Funktionen auf.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const remote = ipcRenderer.sendSync('fox:methods') || {};
const listeners = {};
function fire(plugin, name, data) { (listeners[plugin + ':' + name] || []).slice().forEach((cb) => { try { cb(data); } catch (e) { /* egal */ } }); }
ipcRenderer.on('fox:event', (e, plugin, name, data) => fire(plugin, name, data));
ipcRenderer.on('fox:dom', (e, name) => window.dispatchEvent(new Event(name)));

function call(plugin, method, args) {
  let a = {};
  try { a = args ? JSON.parse(JSON.stringify(args)) : {}; } catch (e) { a = {}; }
  return ipcRenderer.invoke('fox:call', plugin, method, a).then((r) => { if (r && r.ok) return r.value; throw new Error((r && r.error) || 'Fehler'); });
}
function addListener(plugin) {
  return (name, cb) => {
    const k = plugin + ':' + name;
    (listeners[k] = listeners[k] || []).push(cb);
    const handle = { remove: () => { listeners[k] = (listeners[k] || []).filter((x) => x !== cb); return Promise.resolve(); } };
    return { remove: handle.remove, then: (res) => res(handle) };
  };
}
function plugin(name, local) {
  const o = {};
  for (const m of remote[name] || []) o[m] = (a) => call(name, m, a);
  Object.assign(o, local || {});
  o.addListener = addListener(name);
  return o;
}

/* ---------- Lautheit eines Titels (ITU-R BS.1770, wie Loudness.java) ---------- */
function kFilter(sr) {
  let f0 = 1681.974450955533, g = 3.999843853973347, q = 0.7071752369554196;
  let k = Math.tan((Math.PI * f0) / sr);
  const vh = Math.pow(10, g / 20), vb = Math.pow(vh, 0.4996667741545416), a0 = 1 + k / q + k * k;
  const s1 = [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  f0 = 38.13547087602444; q = 0.5003270373238773; k = Math.tan((Math.PI * f0) / sr);
  const d = 1 + k / q + k * k;
  const s2 = [1, -2, 1, (2 * (k * k - 1)) / d, (1 - k / q + k * k) / d];
  return [s1, s2];
}
const lufsOf = (m) => -0.691 + 10 * Math.log10(Math.max(m, 1e-12));
async function loudness(a) {
  const r = await fetch('app://fox/_file?p=' + encodeURIComponent(String(a.path || '')));
  if (!r.ok) throw new Error('Datei nicht lesbar');
  const ab = await r.arrayBuffer();
  const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(ab);
  if (buf.duration > 40 * 60) throw new Error('Titel zu lang');
  const sr = buf.sampleRate, block = Math.max(1, Math.floor(sr / 10)), ch = Math.min(2, buf.numberOfChannels);
  const [s1, s2] = kFilter(sr), nb = Math.floor(buf.length / block), e100 = new Float64Array(nb);
  let peak = 0;
  for (let c = 0; c < ch; c++) {
    const x = buf.getChannelData(c);
    let z0 = 0, z1 = 0, z2 = 0, z3 = 0, z4 = 0, z5 = 0, z6 = 0, z7 = 0, sum = 0, n = 0, bi = 0;
    for (let i = 0; i < nb * block; i++) {
      const v = x[i], av = v < 0 ? -v : v;
      if (av > peak) peak = av;
      const y = s1[0] * v + s1[1] * z0 + s1[2] * z1 - s1[3] * z2 - s1[4] * z3;
      z1 = z0; z0 = v; z3 = z2; z2 = y;
      const w = y - 2 * z4 + z5 - s2[3] * z6 - s2[4] * z7;
      z5 = z4; z4 = y; z7 = z6; z6 = w;
      sum += w * w;
      if (++n >= block) { e100[bi++] += sum / n; sum = 0; n = 0; }
    }
  }
  const wn = nb - 3;
  if (wn <= 0) return { lufs: -70, peak: 20 * Math.log10(Math.max(peak, 1e-9)) };
  const win = new Float64Array(wn);
  for (let i = 0; i < wn; i++) win[i] = (e100[i] + e100[i + 1] + e100[i + 2] + e100[i + 3]) / 4;
  let s = 0, c = 0;
  for (const v of win) if (lufsOf(v) > -70) { s += v; c++; }
  if (!c) return { lufs: -70, peak: 20 * Math.log10(Math.max(peak, 1e-9)) };
  const rel = lufsOf(s / c) - 10;
  s = 0; c = 0;
  for (const v of win) { const l = lufsOf(v); if (l > -70 && l > rel) { s += v; c++; } }
  return { lufs: c ? lufsOf(s / c) : -70, peak: 20 * Math.log10(Math.max(peak, 1e-9)) };
}

/* ---------- Ausgabegerät (für Klang je Kopfhörer/Lautsprecher) ---------- */
let lastDev = null;
async function audioDevice() {
  try {
    const outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput');
    const d = outs.find((x) => x.deviceId === 'default') || outs[0];
    const n = String((d && d.label) || '').replace(/^(Standard|Default|Kommunikation|Communications)\s*-\s*/i, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();
    return { name: n };
  } catch (e) { return { name: '' }; }
}
try {
  navigator.mediaDevices.addEventListener('devicechange', async () => {
    const r = await audioDevice();
    if (lastDev !== null && r.name !== lastDev) fire('Playback', 'action', { action: 'audiodev', data: r.name });
    lastDev = r.name;
  });
  audioDevice().then((r) => { lastDev = r.name; });
} catch (e) { /* egal */ }

/* ---------- Windows-Medienanzeige (Lautstärke-Fenster, Medientasten) ---------- */
let cover = '';
function mediaUpdate(o) {
  try {
    const ms = navigator.mediaSession;
    if (!ms || typeof MediaMetadata === 'undefined') return;
    if (o.stop || !o.title) { ms.playbackState = 'none'; return; }
    if (o.newTrack) cover = '';
    const old = ms.metadata && ms.metadata.artwork ? Array.from(ms.metadata.artwork).map((x) => ({ src: x.src, sizes: x.sizes, type: x.type })) : [];
    const art = cover ? [{ src: cover, sizes: '320x320', type: 'image/jpeg' }] : old;
    ms.metadata = new MediaMetadata({ title: String(o.title || ''), artist: String(o.artist || ''), album: String(o.album || ''), artwork: art });
    ms.playbackState = o.playing ? 'playing' : 'paused';
    const d = Number(o.duration) / 1000, p = Number(o.position) / 1000;
    if (ms.setPositionState && d > 0 && isFinite(d)) ms.setPositionState({ duration: d, position: Math.max(0, Math.min(d, p || 0)), playbackRate: Number(o.speed) || 1 });
  } catch (e) { /* egal */ }
}
let lastTitle = '';
const Playback = plugin('Playback', {
  update: (o) => {
    o = o || {};
    mediaUpdate(o);
    const t = o.stop ? '' : String(o.title || '') + '|' + String(o.artist || '');
    if (t !== lastTitle) { lastTitle = t; call('Playback', 'update', { title: o.stop ? '' : o.title, artist: o.artist, stop: !!o.stop }).catch(() => {}); }
    return Promise.resolve({});
  },
  setCover: (o) => {
    const d = String((o && o.data) || '');
    if (d) {
      cover = 'data:image/jpeg;base64,' + d;
      try { const ms = navigator.mediaSession, m = ms && ms.metadata; if (m) ms.metadata = new MediaMetadata({ title: m.title, artist: m.artist, album: m.album, artwork: [{ src: cover, sizes: '320x320', type: 'image/jpeg' }] }); } catch (e) { /* egal */ }
    }
    return Promise.resolve({});
  },
  setLibrary: () => Promise.resolve({}),
});

const Updater = plugin('Updater', {
  loudness,
  audioDevice,
  netInfo: () => Promise.resolve({ metered: false, online: navigator.onLine }),
});
const MediaScan = plugin('MediaScan');
const plugins = { Updater, Playback, MediaScan };

function convertFileSrc(u) {
  u = String(u || '');
  if (!/^file:/i.test(u)) return u;
  let p = u.replace(/^file:\/\//i, '');
  try { p = decodeURIComponent(p); } catch (e) { /* so lassen */ }
  if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
  return 'app://fox/_file?p=' + encodeURIComponent(p);
}

contextBridge.exposeInMainWorld('Capacitor', {
  isNativePlatform: () => true,
  getPlatform: () => 'windows',
  isDesktop: true,
  convertFileSrc,
  Plugins: plugins,
  registerPlugin: (n) => plugins[n] || {},
});
