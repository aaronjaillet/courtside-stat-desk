'use strict';
// Courtside Stat Desk fan link: a public web address for the fan page (scores, box scores, play-by-play),
// so parents and fans can follow from their phones anywhere: in the stands, at home, without the gym Wi-Fi.
//
// How it works: a small second web server on this computer (127.0.0.1 only) serves ONLY the fan page and
// its read-only data. Cloudflare's free "quick tunnel" (the cloudflared program, no account needed) gives that
// server a public https://….trycloudflare.com address. Nothing else in Courtside (stats entry, the booth,
// Setup, Stream Deck, UNO) can be reached through it.
//
// cloudflared is downloaded from Cloudflare's GitHub releases the first time the fan link is turned on, into
// the user's application folder (not the Desktop folder). The address changes each time the link is turned on.
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');

module.exports = function fanLink({ dataDir, port, fixedPort, log }) {
  const CFG_FILE = path.join(dataDir, 'fanlink.json');
  const BIN_DIR = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Courtside Stat Desk', 'bin')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'Courtside Stat Desk', 'bin')
    : path.join(dataDir, 'bin');
  const EXE = path.join(BIN_DIR, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
  let cfg = (() => { try { return JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch { return {}; } })();
  // permanent address (optional): a Cloudflare tunnel token + the public address it serves (Share › Fan link › Permanent address)
  const status = { on: !!cfg.on, state: 'off', url: '', error: '', since: 0, permanent: !!cfg.token, address: cfg.address || '' };
  let child = null, retryTimer = null, fails = 0, onChange = () => {};
  const saveCfg = () => { try { fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 1)); } catch {} };
  const set = (o) => { Object.assign(status, o); onChange(status); };

  function findInstalled() {
    if (fs.existsSync(EXE)) return EXE;
    for (const c of ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared']) if (fs.existsSync(c)) return c;
    try {
      const out = cp.execFileSync(process.platform === 'win32' ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).split(/\r?\n/)[0].trim();
      if (out && fs.existsSync(out)) return out;
    } catch {}
    return '';
  }

  async function download() {
    const base = 'https://github.com/cloudflare/cloudflared/releases/latest/download/';
    const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
    const file = process.platform === 'win32' ? 'cloudflared-windows-amd64.exe' // runs on ARM Windows too
      : process.platform === 'darwin' ? `cloudflared-darwin-${arch}.tgz` : `cloudflared-linux-${arch}`;
    log('Fan link: downloading cloudflared from Cloudflare (' + file + ')');
    const r = await fetch(base + file, { signal: AbortSignal.timeout(120000), headers: { 'User-Agent': 'CourtsideStatDesk' } });
    if (!r.ok) throw new Error('Could not download cloudflared (HTTP ' + r.status + ')');
    const buf = Buffer.from(await r.arrayBuffer());
    fs.mkdirSync(BIN_DIR, { recursive: true });
    if (file.endsWith('.tgz')) {
      const tgz = path.join(BIN_DIR, file);
      fs.writeFileSync(tgz, buf);
      cp.execFileSync('tar', ['-xzf', tgz, '-C', BIN_DIR], { stdio: 'ignore' });
      fs.rmSync(tgz, { force: true });
      if (!fs.existsSync(EXE)) throw new Error('cloudflared was not in the download');
    } else {
      fs.writeFileSync(EXE + '.part', buf);
      fs.renameSync(EXE + '.part', EXE);
    }
    try { fs.chmodSync(EXE, 0o755); } catch {}
    return EXE;
  }

  async function start() {
    if (child) return;
    clearTimeout(retryTimer);
    set({ state: 'starting', url: '', error: '' });
    let exe = findInstalled();
    if (!exe) {
      set({ state: 'downloading' });
      try { exe = await download(); } catch (e) { fail('Could not download cloudflared: ' + e.message + '. Check the internet connection.'); return; }
    }
    if (!status.on) { set({ state: 'off' }); return; } // turned off while downloading
    // a permanent address is wired to one port in Cloudflare (the route's Service URL), so it can't follow
    // the fan page if it had to move to another port (the old copy still held it after an update, or another
    // program uses it). Wait until it's back on its own port; the server keeps trying to move back.
    if (cfg.token && fixedPort && port() !== fixedPort) { fail(`The fan page is on port ${port()} instead of ${fixedPort} (something else was using it), so the permanent address can't reach it yet. Trying again`); return; }
    // the fan page server must answer here first, or Cloudflare shows fans "Bad gateway"
    if (!(await localOK())) { fail('The fan page server on this computer is not answering yet'); return; }
    if (!status.on || child) return;
    const named = !!cfg.token;
    log(named ? 'Fan link: connecting the permanent address ' + cfg.address : 'Fan link: starting a Cloudflare quick tunnel');
    // the token goes in the environment (TUNNEL_TOKEN), not the command line, so it doesn't show in process lists
    const c = named
      ? cp.spawn(exe, ['tunnel', '--no-autoupdate', 'run'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { TUNNEL_TOKEN: cfg.token }) })
      : cp.spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port()}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child = c;
    let tail = '';
    const read = d => {
      const s = String(d); tail = (tail + s).slice(-2000);
      if (named) {
        if (/Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(s) && status.state !== 'live') { fails = 0; set({ state: 'live', url: cfg.address, error: '', since: Date.now() }); log('Fan link is live: ' + cfg.address); watch(c); }
        return;
      }
      const m = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && status.url !== m[0]) { fails = 0; set({ state: 'live', url: m[0], error: '', since: Date.now() }); log('Fan link is live: ' + m[0]); watch(c); }
    };
    c.stdout.on('data', read); c.stderr.on('data', read);
    c.on('error', e => { if (child === c) child = null; fail('cloudflared could not start: ' + e.message); });
    c.on('exit', code => {
      if (child !== c) return;
      child = null;
      if (!status.on) { set({ state: 'off', url: '' }); return; }
      const why = (tail.match(/ERR[^\n]*/g) || []).pop() || `cloudflared stopped (code ${code})`;
      fail(why.replace(/^.*?ERR\s*/, '').slice(0, 200));
    });
    // no address after 45 seconds: try again
    setTimeout(() => { if (child === c && status.state !== 'live') { try { c.kill(); } catch {} } }, 45000).unref();
  }

  async function localOK() {
    try { const r = await fetch(`http://127.0.0.1:${port()}/fans.json`, { signal: AbortSignal.timeout(3000) }); return r.ok; } catch { return false; }
  }
  // While live, check the page the way fans reach it. If Cloudflare can't reach this computer's fan page
  // (Bad gateway) or the local server stopped answering, say so and start a fresh tunnel.
  let watchTimer = null;
  function watch(c) {
    clearInterval(watchTimer);
    let misses = 0;
    watchTimer = setInterval(async () => {
      if (child !== c || status.state !== 'live') { clearInterval(watchTimer); return; }
      let ok = await localOK(), why = 'the fan page server on this computer stopped answering';
      if (ok) {
        try { const r = await fetch(status.url + '/fans.json', { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'CourtsideStatDesk-check' } }); ok = r.ok || r.status === 304; if (!ok) why = `fans get an error (${r.status}${r.status === 502 ? ' Bad gateway' : ''})`; }
        catch { ok = true; } // this computer can't check its own public address (some networks): not a reason to restart
      }
      misses = ok ? 0 : misses + 1;
      if (misses >= 2) { clearInterval(watchTimer); log('Fan link: ' + why + ', restarting the tunnel'); set({ error: why }); try { c.kill(); } catch {} }
    }, 20000);
    watchTimer.unref();
  }
  function fail(msg) {
    fails++;
    log('Fan link: ' + msg);
    set({ state: 'error', url: '', error: msg });
    if (status.on) { clearTimeout(retryTimer); retryTimer = setTimeout(() => { if (status.on) start(); }, Math.min(60000, 5000 * fails)); retryTimer.unref(); }
  }

  function stop() {
    clearTimeout(retryTimer); clearInterval(watchTimer);
    const c = child; child = null;
    if (c) { try { c.kill(); } catch {} }
    set({ state: 'off', url: '', error: '' });
  }

  function turn(on) {
    cfg.on = !!on; saveCfg(); status.on = !!on;
    if (on) { fails = 0; start(); } else stop();
    return status;
  }

  for (const sig of ['exit', 'SIGINT', 'SIGTERM']) process.on(sig, () => { if (child) { try { child.kill(); } catch {} } if (sig !== 'exit') process.exit(0); });

  // save / remove the permanent address. Accepts the token alone or the whole "cloudflared service install <token>" line.
  function setPermanent(token, address) {
    if (!token) { delete cfg.token; delete cfg.address; }
    else if (token === '__keep__' && cfg.token) { let a = String(address || '').trim(); if (!/^https?:\/\//i.test(a)) a = 'https://' + a; try { cfg.address = new URL(a).origin; } catch { return { error: 'That public address isn\'t valid' }; } }
    else {
      const t = (String(token).match(/eyJ[A-Za-z0-9_\-=.+/]{40,}/) || [])[0];
      if (!t) return { error: 'That doesn\'t look like a Cloudflare tunnel token (it starts with eyJ)' };
      let a = String(address || '').trim(); if (!a) return { error: 'Enter the public address too (e.g. live.yourschool.com)' };
      if (!/^https?:\/\//i.test(a)) a = 'https://' + a;
      try { a = new URL(a).origin; } catch { return { error: 'That public address isn\'t valid' }; }
      cfg.token = t; cfg.address = a;
    }
    saveCfg();
    Object.assign(status, { permanent: !!cfg.token, address: cfg.address || '' });
    if (status.on) { stop(); status.on = true; fails = 0; start(); } else onChange(status);
    return { ok: true };
  }

  return {
    status, turn, setPermanent,
    resume() { if (cfg.on) start(); }, // Courtside reopened with the fan link left on
    onChange(f) { onChange = f; },
  };
};
