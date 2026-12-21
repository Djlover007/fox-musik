// Wecker: läuft die App, weckt ein Zeitgeber. Ist sie zu, startet die Windows-Aufgabenplanung die App
// zur Weckzeit (auch aus dem Energiesparmodus, wenn Windows Weck-Zeitgeber erlaubt).
'use strict';
const { execFile } = require('child_process');
const TASK = 'Fox Musik Wecker';
let timer = null, fireCb = null, lastFire = 0;

function ps(cmd) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { windowsHide: true, timeout: 20000 }, (err, out, errOut) => resolve({ ok: !err, out: String(out || ''), err: String(errOut || (err && err.message) || '') }));
  });
}
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

function local(at) {
  const d = new Date(at), p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

async function schedule(at, id, exe, pre) {
  clearTimeout(timer); timer = null;
  if (!at || at <= Date.now()) {
    if (process.platform === 'win32') await ps('Unregister-ScheduledTask -TaskName ' + q(TASK) + ' -Confirm:$false -ErrorAction SilentlyContinue');
    return 'off';
  }
  const ms = at - Date.now();
  timer = setTimeout(function tick() { const left = at - Date.now(); if (left > 1000) { timer = setTimeout(tick, Math.min(left, 60000)); return; } fire(id, at); }, Math.min(ms, 60000));
  if (process.platform !== 'win32') return 'exact';
  const cmd = '$a=New-ScheduledTaskAction -Execute ' + q(exe) + ' -Argument ' + q((pre || '') + '--alarm=' + (id || '') + ' --alarm-at=' + at) + ';' +
    '$t=New-ScheduledTaskTrigger -Once -At ([datetime]::ParseExact(' + q(local(at)) + ",'yyyy-MM-ddTHH:mm:ss',$null));" +
    '$s=New-ScheduledTaskSettingsSet -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable;' +
    'Register-ScheduledTask -TaskName ' + q(TASK) + ' -Action $a -Trigger $t -Settings $s -Force | Out-Null';
  const r = await ps(cmd);
  return r.ok ? 'exact' : 'inapp';
}

// Doppeltes Klingeln vermeiden (Zeitgeber und Aufgabenplanung gleichzeitig)
function fire(id, at) {
  if (Date.now() - lastFire < 120000) return false;
  lastFire = Date.now();
  if (fireCb) fireCb(id || '', at);
  return true;
}
function onFire(cb) { fireCb = cb; }
module.exports = { schedule, fire, onFire, TASK };
