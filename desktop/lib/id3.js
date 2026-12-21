// ID3v2.3-Tag mit Titel, Interpret, Album, Beschreibung (COMM) und Cover (APIC), wie UpdatePlugin.buildId3.
'use strict';
function frame(id, data) {
  const h = Buffer.alloc(10);
  h.write(id, 0, 'latin1');
  h.writeUInt32BE(data.length, 4);
  return Buffer.concat([h, data]);
}
function utf16(s) { return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]); }
function text(id, s) {
  s = String(s || '').trim();
  return s ? frame(id, Buffer.concat([Buffer.from([1]), utf16(s)])) : Buffer.alloc(0);
}
function build(title, artist, album, desc, cover) {
  const f = [text('TIT2', title), text('TPE1', artist), text('TALB', album)];
  if (desc && String(desc).trim()) {
    const d = String(desc).slice(0, 6000);
    f.push(frame('COMM', Buffer.concat([Buffer.from([1]), Buffer.from('deu', 'latin1'), Buffer.from([0xff, 0xfe, 0, 0]), utf16(d)])));
  }
  if (cover && cover.length) f.push(frame('APIC', Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg', 'latin1'), Buffer.from([0, 3, 0]), cover])));
  const frames = Buffer.concat(f);
  const size = frames.length + 512;
  const head = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f]);
  return Buffer.concat([head, frames, Buffer.alloc(512)]);
}
// Länge eines vorhandenen ID3v2-Tags am Dateianfang (0 = keiner)
function existing(head) {
  if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0;
  let n = 10 + (((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f));
  if (head[5] & 0x10) n += 10;
  return n;
}
module.exports = { build, existing };
