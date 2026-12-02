// Courtside Stat Desk updater: run by the Mac and Windows launchers before Courtside Stat Desk starts.
// Checks GitHub for a newer version, downloads it into the user's own app folder, and prints
// the folder Courtside Stat Desk should run from. Never touches the game, logos, UNO settings or data files
// (those live in Documents/Courtside Stat Desk). If anything fails, the current version simply runs.
//   node update.js <bundledAppDir> <userAppDir> [resultFile]
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const REPO = 'aaronjaillet/courtside-stat-desk';
const BRANCH = 'main';
const VERSION_URLS = [
  [`https://api.github.com/repos/${REPO}/contents/app/version.json?ref=${BRANCH}`, { Accept: 'application/vnd.github.raw' }], // newest right away
  [`https://raw.githubusercontent.com/${REPO}/${BRANCH}/app/version.json`, {}],                                            // fallback (can lag 5 min)
];
const TARBALL_URL = `https://codeload.github.com/${REPO}/tar.gz/refs/heads/${BRANCH}`;

const [bundled, userApp, resultFile] = process.argv.slice(2);
const log = (...a) => console.error(new Date().toISOString(), '[update]', ...a);
const readVer = dir => { try { return String(JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')).version || '0'); } catch { return '0'; } };
const newer = (a, b) => { // is version a newer than b?
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
};
const usable = dir => dir && fs.existsSync(path.join(dir, 'server.js'));

function pick() {
  const u = usable(userApp) ? readVer(userApp) : null, b = readVer(bundled);
  return u !== null && !newer(b, u) ? userApp : bundled;
}

function finish(dir) {
  if (resultFile) { try { fs.writeFileSync(resultFile, dir); } catch {} }
  process.stdout.write(dir + '\n');
}

async function get(url, ms, extra = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: Object.assign({ 'User-Agent': 'CourtsideStatDesk-updater', 'Cache-Control': 'no-cache' }, extra) });
  if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}

// minimal tar reader (GitHub tarballs: ustar + pax headers)
function* untar(buf) {
  let off = 0, paxPath = null;
  const str = (o, n) => buf.toString('utf8', o, o + n).replace(/\0.*$/s, '');
  while (off + 512 <= buf.length) {
    const name = str(off, 100);
    if (!name) break;
    const size = parseInt(str(off + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(buf[off + 156] || 48);
    const prefix = str(off + 345, 155);
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(data.toString('utf8')); paxPath = m ? m[1] : null; continue; }
    if (type === 'g') continue;
    const full = paxPath || (prefix ? prefix + '/' + name : name);
    paxPath = null;
    yield { name: full, type, data };
  }
}

async function main() {
  if (!bundled || !userApp) throw new Error('usage: node update.js <bundledAppDir> <userAppDir> [resultFile]');
  const current = readVer(pick());
  let remote;
  for (const [url, h] of VERSION_URLS) {
    try { remote = JSON.parse((await get(url, 4000, h)).toString('utf8')).version; if (remote) break; }
    catch (e) { log('version check failed:', e.message); }
  }
  if (!remote) { log('no update check (offline?)'); return finish(pick()); }
  if (!newer(remote, current)) { log('up to date', current); return finish(pick()); }

  log('updating', current, '->', remote);
  const tar = zlib.gunzipSync(await get(TARBALL_URL, 60000));
  const tmp = userApp + '.new';
  fs.rmSync(tmp, { recursive: true, force: true });
  let files = 0;
  for (const e of untar(tar)) {
    const parts = e.name.split('/');          // courtside-stat-desk-main/app/...
    if (parts[1] !== 'app' || parts.length < 3) continue;
    const rel = parts.slice(2).join('/');
    if (!rel || rel.split('/').includes('..')) continue;
    const dest = path.join(tmp, rel);
    if (e.type === '5') fs.mkdirSync(dest, { recursive: true });
    else if (e.type === '0' || e.type === '\0') { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, e.data); files++; }
  }
  if (!usable(tmp) || readVer(tmp) !== String(remote)) throw new Error('download incomplete (' + files + ' files)');
  const old = userApp + '.old';
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(userApp)) fs.renameSync(userApp, old);
  fs.renameSync(tmp, userApp);
  fs.rmSync(old, { recursive: true, force: true });
  log('updated to', remote, '(' + files + ' files)');
  finish(pick());
}

main().catch(e => { log('update failed, keeping the current version:', e.message); finish(pick()); });
