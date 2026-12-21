// Party-Modus: kleiner Webserver im WLAN. Gäste öffnen die Seite per QR-Code und wünschen sich Titel.
// Entspricht PartyServer.java (gleicher Port, gleiche Adressen).
'use strict';
const http = require('http');
const os = require('os');
const QRCode = require('qrcode');

const PORT = 8642;
const S = { html: '', songs: '[]', now: '{}', pin: '', srv: null, last: new Map(), onWish: null };

function ip() {
  let best = null;
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (/^(wlan|wi-?fi|wlan)/i.test(name)) return a.address;
      if (!best && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address) && !/vethernet|virtual|vmware|vbox|hyper-v|wsl/i.test(name)) best = a.address;
    }
  }
  return best;
}

function send(res, code, type, body) {
  const b = Buffer.from(body, 'utf8');
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store', Connection: 'close' });
  res.end(b);
}

function handle(req, res) {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname, q = u.searchParams;
  if (p === '/' || p === '/index.html') return send(res, 200, 'text/html', S.html);
  if (p === '/now') return send(res, 200, 'application/json', S.now);
  if (S.pin && S.pin !== q.get('p')) return setTimeout(() => send(res, 403, 'application/json', '{"ok":false,"pin":true}'), 400);
  if (p === '/songs') return send(res, 200, 'application/json', S.songs);
  if (p === '/wish') {
    const id = q.get('id') || '', name = q.get('n') || '';
    const who = req.socket.remoteAddress || '?', t = Date.now(), prev = S.last.get(who);
    if (!prev || t - prev > 8000) S.last.set(who, t);
    if (prev && t - prev <= 8000) return send(res, 200, 'application/json', '{"ok":false,"wait":true}');
    if (!id || id.length > 200) return send(res, 400, 'application/json', '{"ok":false}');
    if (S.onWish) S.onWish(id + '\n' + name.replace(/\n/g, ' ').slice(0, 30));
    return send(res, 200, 'application/json', '{"ok":true}');
  }
  send(res, 404, 'text/plain', 'Nicht gefunden');
}

async function start(o, onWish) {
  S.html = o.html || ''; S.songs = o.songs || '[]'; S.pin = o.pin || ''; S.onWish = onWish;
  if (!S.srv) {
    S.srv = http.createServer(handle);
    await new Promise((resolve, reject) => { S.srv.once('error', reject); S.srv.listen(PORT, '0.0.0.0', resolve); }).catch((e) => { S.srv = null; throw e; });
  }
  const a = ip();
  if (!a) return { url: '', qr: '' };
  const url = 'http://' + a + ':' + PORT;
  const png = await QRCode.toBuffer(S.pin ? url + '?p=' + S.pin : url, { margin: 1, width: 512 });
  return { url, qr: png.toString('base64') };
}
function data(o) { if (o.songs != null) S.songs = o.songs; if (o.now != null) S.now = o.now; }
function stop() { if (S.srv) { S.srv.close(); S.srv = null; } }
module.exports = { start, data, stop, PORT };
