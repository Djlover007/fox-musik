// Findet den Anfang des ersten vollständigen Ton-Pakets (MP3 oder AAC/ADTS), damit eine Datei
// oder ein Schnitt nicht mitten in einem Paket beginnt (das knackt). Gleiche Logik wie RadioRec.java.
'use strict';

function adtsLen(d, i, len) {
  if (i + 6 >= len || d[i] !== 0xff || (d[i + 1] & 0xf6) !== 0xf0) return -1;
  const l = ((d[i + 3] & 3) << 11) | (d[i + 4] << 3) | (d[i + 5] >> 5);
  return l > 7 ? l : -1;
}

const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR1 = [44100, 48000, 32000];

function mp3Len(d, i, len) {
  if (i + 4 >= len || d[i] !== 0xff || (d[i + 1] & 0xe0) !== 0xe0) return -1;
  const ver = (d[i + 1] >> 3) & 3, layer = (d[i + 1] >> 1) & 3;
  const bi = (d[i + 2] >> 4) & 0xf, si = (d[i + 2] >> 2) & 3, pad = (d[i + 2] >> 1) & 1;
  if (ver === 1 || layer !== 1 || bi === 0 || bi === 15 || si === 3) return -1;
  const br = (ver === 3 ? BR1[bi] : BR2[bi]) * 1000;
  const sr = SR1[si] >> (ver === 3 ? 0 : ver === 2 ? 1 : 2);
  return Math.floor(((ver === 3 ? 144 : 72) * br) / sr) + pad;
}

function syncOffset(d, len, aac) {
  const f = aac ? adtsLen : mp3Len;
  for (let i = 0; i + 8 < len; i++) {
    const a = f(d, i, len);
    if (a > 0 && i + a + 8 < len) {
      const b = f(d, i + a, len);
      if (b > 0 && i + a + b + 8 < len && f(d, i + a + b, len) > 0) return i;
    }
  }
  return 0;
}

module.exports = { syncOffset, mp3Len, adtsLen };
