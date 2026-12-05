// Prüft den nativen Code auf bekannte Fallen, bevor die APK gebaut wird.
// Capacitors call.getLong/getInt/getDouble/getFloat liefern stillschweigend den Standardwert, wenn die Zahl
// intern einen anderen Typ hat. Das hat "Radio zurückspulen" (immer wieder von vorn) und den Wecker kaputt gemacht.
// Zahlen deshalb nur über num(call, ...) lesen.
const fs = require('fs');
const path = require('path');
const dir = path.resolve(__dirname, '..');
let bad = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.java'))) {
  fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
    if (/\bcall\.get(Long|Int|Double|Float)\s*\(/.test(line)) {
      console.error(f + ':' + (i + 1) + ': Zahl bitte mit num(call, ...) lesen: ' + line.trim());
      bad++;
    }
  });
}
// App-Code: Zwei Funktionen mit gleichem Namen überschreiben sich still. So hat „tsLive“ (Live-Knopf) die
// gleichnamige Puffer-Rechnung ersetzt und das Radio mit „Maximum call stack size exceeded“ lahmgelegt.
const seen = {};
fs.readFileSync(path.join(dir, 'index.html'), 'utf8').split('\n').forEach((line, i) => {
  const m = line.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
  if (!m) return;
  if (seen[m[1]]) { console.error('index.html:' + (i + 1) + ': Funktion „' + m[1] + '“ gibt es schon in Zeile ' + seen[m[1]]); bad++; }
  else seen[m[1]] = i + 1;
});
if (bad) { console.error(bad + ' Stelle(n) gefunden.'); process.exit(1); }
console.log('Code: keine Zahlen-Fallen und keine doppelten Funktionsnamen gefunden.');
