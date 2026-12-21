// Bereitet die Windows-Version vor dem Bauen vor: App-Datei kopieren, Neowake-Brücke aus dem
// Android-Code übernehmen (eine Quelle für beide), Versionsnummer setzen.
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const out = path.join(__dirname, 'app');
fs.mkdirSync(out, { recursive: true });

const repo = process.env.GITHUB_REPOSITORY || 'Djlover007/fox-musik';
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/__REPO__/g, repo);

// Texte für den PC: wo die App vom Handy spricht, ist hier der PC gemeint
const TEXT = [
  [' (oben rechts, am Handy evtl. „Desktop-Website“ im Browser-Menü einschalten)', ' (oben rechts)'],
  ['oder deine Gäste verbinden sich mit deinem Handy-Hotspot', 'oder deine Gäste verbinden sich mit dem WLAN-Hotspot des PCs'],
  ['Wie das Handy</b>', 'Wie Windows</b>'],
  ['Folgt gerade dem Handy', 'Folgt gerade Windows'],
  ["'Handy-Lautsprecher'", "'Lautsprecher'"],
  ['Keine Verbindung zum Handy.', 'Keine Verbindung zum PC.'],
  ['Handy-Modell', 'PC-Modell'],
  ['Handy-Speicher', 'PC-Speicher'],
  ['den Ton am Handy an', 'den Ton am PC an'],
  ['auf deinem Handy', 'auf deinem PC'],
  ['deines Handys', 'deines PCs'],
  ['auf dem Handy', 'auf dem PC'],
];
let changed = 0;
for (const [a, b] of TEXT) { const n = html.split(a).length - 1; changed += n; html = html.split(a).join(b); }
// Schmale, dunkle Bildlaufleisten wie in Windows-Apps üblich
html = html.replace('</head>', '<style>::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-track{background:transparent}::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:6px;border:2px solid transparent;background-clip:padding-box}::-webkit-scrollbar-thumb:hover{background-color:rgba(128,128,128,.55)}::-webkit-scrollbar-button{display:none}</style></head>');
fs.writeFileSync(path.join(out, 'index.html'), html);

// BRIDGE_JS aus NeowakeActivity.java: alle Java-Textstücke bis zum Ende der Anweisung zusammensetzen
const java = fs.readFileSync(path.join(root, 'NeowakeActivity.java'), 'utf8');
const at = java.indexOf('BRIDGE_JS =');
if (at < 0) throw new Error('BRIDGE_JS nicht gefunden');
let i = at + 11, js = '', inStr = false, cur = '';
for (; i < java.length; i++) {
  const c = java[i];
  if (inStr) {
    if (c === '\\') { cur += c + java[i + 1]; i++; continue; }
    if (c === '"') { inStr = false; js += JSON.parse('"' + cur.replace(/\\'/g, "'") + '"'); cur = ''; continue; }
    cur += c;
  } else if (c === '"') inStr = true;
  else if (c === ';') break;
}
if (js.length < 500 || !/__foxnwCtl/.test(js)) throw new Error('Neowake-Brücke unvollständig');
fs.writeFileSync(path.join(out, 'nw-bridge.js'), js);

const n = Number(process.env.BUILD_NUMBER) || 0;
fs.writeFileSync(path.join(out, 'build.json'), JSON.stringify({ versionCode: n, repo }));
if (n) {
  const pf = path.join(__dirname, 'package.json');
  const p = JSON.parse(fs.readFileSync(pf, 'utf8'));
  p.version = '1.0.' + n;
  fs.writeFileSync(pf, JSON.stringify(p, null, 2) + '\n');
}
console.log('Windows-Version vorbereitet: Version ' + (n || 'Test') + ', ' + changed + ' Texte für den PC angepasst, Neowake-Brücke ' + js.length + ' Zeichen');
