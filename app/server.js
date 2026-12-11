'use strict';
/*
 * Courtside Stat Desk — local basketball stats server for live broadcasts.
 *   node server.js            (default port 8788, so it can run next to StatWoman on 8787)
 * - Stats entry app:      http://<this-computer>:8788/
 * - Announcer booth:      http://<this-computer>:8788/booth
 * - Graphics:             http://<this-computer>:8788/gfx
 * - Stream Deck buttons:  http://<this-computer>:8788/sd/...   (see /deck)
 * - OBS:                  add /gfx as a Browser Source (1920x1080, transparent)
 * - UNO Overlays:         live values pushed into your overlays.uno fields (set up at /uno)
 * - CSV / JSON / TXT files in ./output for any other graphics tool, rewritten on every play
 * No internet and no npm install required.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');
const E = require('./engine');

const APP = 'Courtside Stat Desk';
const REPO = 'aaronjaillet/courtside-stat-desk';
const ROOT = __dirname;
// The launcher sets COURTSIDE_DATA to Desktop/Courtside Stat Desk; run directly it is this program folder.
const DATA = process.env.COURTSIDE_DATA ? path.resolve(process.env.COURTSIDE_DATA.replace(/^~(?=$|[\\/])/, os.homedir())) : ROOT;
const LAUNCHER = !!process.env.COURTSIDE_DATA;
fs.mkdirSync(DATA, { recursive: true });
function copyMissing(from, to) {
  try {
    const st = fs.statSync(from);
    if (st.isDirectory()) { fs.mkdirSync(to, { recursive: true }); for (const f of fs.readdirSync(from)) copyMissing(path.join(from, f), path.join(to, f)); }
    else if (!fs.existsSync(to)) fs.copyFileSync(from, to);
  } catch {}
}
if (DATA !== ROOT) for (const f of ['settings.json', 'assets']) copyMissing(path.join(ROOT, f), path.join(DATA, f));
const SETTINGS_FILE = path.join(DATA, 'settings.json');
function readJSON(f, dflt) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } }

// ---------------------------------------------------------------- version
const VERSION = String((readJSON(path.join(ROOT, 'version.json'), {}) || {}).version || '');
let latestVersion = null, updatedFrom = null, checkLatestNow = async () => {}, lastAsk = 0;
try { const lv = path.join(DATA, 'last_version.txt'), prev = fs.existsSync(lv) ? fs.readFileSync(lv, 'utf8').trim() : ''; if (VERSION && prev && prev !== VERSION) updatedFrom = prev; if (VERSION) fs.writeFileSync(lv, VERSION); } catch {}
const settings = Object.assign({ port: 8788, outputDir: 'output', gamesDir: 'games' }, readJSON(SETTINGS_FILE, {}));
const PORT = Number(process.env.PORT || settings.port);
const OUT = path.resolve(DATA, process.env.OUTPUT_DIR || settings.outputDir);
const GAMES = path.resolve(DATA, settings.gamesDir);
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(GAMES, { recursive: true });

// ---------------------------------------------------------------- game file
const CURRENT = path.join(GAMES, 'current.json');
const DEFAULT_CONFIG = { bugHide: 'any', l3Style: 'stack', level: 'hs', arc: 'hs', plen: 8, otlen: 4, periods: 4, foulRule: 'quarter', toTotal: 5, foulOut: 5, autoStop: true, ourTeam: 'home' };
const DEFAULT_UI = () => ({ featured: { mode: 'clear' }, rotation: 0, board: 'off', requests: [], notes: { game: '', home: '', away: '' }, clock: { running: false, left: 8 * 60, at: Date.now() }, info: '' });
let game = readJSON(CURRENT, null) || defaultGame();
function defaultGame() {
  const seed = readJSON(path.join(ROOT, 'sample-rosters.json'), null);
  const g = {
    id: 'game-' + Date.now(), created: new Date().toISOString(),
    config: Object.assign({}, DEFAULT_CONFIG),
    teams: seed ? seed.teams : {
      home: { name: 'Home', abbr: 'HOME', color: '#7a0019', color2: '#ffffff', roster: [] },
      away: { name: 'Away', abbr: 'AWAY', color: '#003a70', color2: '#ffffff', roster: [] },
    },
    plays: [], ui: DEFAULT_UI(),
  };
  g.ui.clock.left = g.config.plen * 60;
  return g;
}
game.config = Object.assign({}, DEFAULT_CONFIG, game.config || {});
game.ui = Object.assign(DEFAULT_UI(), game.ui || {});
for (const side of ['home', 'away']) E.assignIds(game.teams[side]);
let nextId = game.plays.reduce((m, p) => Math.max(m, Number(String(p.id).replace(/\D/g, '')) || 0), 0) + 1;

// ---------------------------------------------------------------- game clock
// The stats person runs a copy of the game clock (Space bar, the clock button or a Stream Deck key).
// Every play is stamped with it, which gives minutes played, plus/minus and time of possession.
function clockLeft() { const c = game.ui.clock; return c.running ? Math.max(0, c.left - (Date.now() - c.at) / 1000) : c.left; }
let clockEpoch = 0;
function clockSet(left, running) {
  clockEpoch++;
  game.ui.clock = { running: !!running && left > 0, left: Math.max(0, Math.round(left * 10) / 10), at: Date.now() };
  fanCache = null;
}
function clockInfo() { return { running: game.ui.clock.running, left: clockLeft(), serverNow: Date.now() }; }
let clockTimer = null;
function clockTick() {
  // runs while the clock is running: stops it at 0:00 and keeps scorebug.csv / clock.txt live and the UNO clock text current
  if (!game.ui.clock.running) return;
  const left = clockLeft();
  if (left <= 0) { clockSet(0, false); changed('clock reached 0:00'); return; }
  writeClockFiles();
  if (Date.now() - lastUnoTick > 1000) { lastUnoTick = Date.now(); uno.sync(); }
}
let lastUnoTick = 0;
function ensureClockTimer() { if (!clockTimer) { clockTimer = setInterval(clockTick, 250); clockTimer.unref(); } }

let R = E.replay(game, { now: clockLeft() });
// a game that was already final before this version (no final time saved): count the 24 hours from now
if (R.state.final && game.ui && !game.ui.finalAt) { game.ui.finalAt = Date.now(); setTimeout(() => save(), 1000); }
let saveTimer = null;
function changed(reason) {
  R = E.replay(game, { now: clockLeft() });
  if (R.state.final) { if (!game.ui.finalAt) game.ui.finalAt = Date.now(); } else if (game.ui.finalAt) delete game.ui.finalAt;
  fanCache = null;
  broadcast('state', payload());
  uno.sync();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { save(); writeOutputs(); }, 60);
  if (reason) console.log(new Date().toLocaleTimeString(), reason);
}
function save() { const tmp = CURRENT + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(game, null, 1)); fs.renameSync(tmp, CURRENT); }

// ---------------------------------------------------------------- photos & logos
const ASSETS = path.join(DATA, 'assets');
const IMG_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'];
let assetIndex = { logos: {}, heads: {} };
function scanAssets() {
  const idx = { logos: {}, heads: {} };
  try { for (const f of fs.readdirSync(path.join(ASSETS, 'logos'))) if (IMG_EXT.includes(path.extname(f).toLowerCase())) idx.logos[path.basename(f, path.extname(f)).toUpperCase()] = f; } catch {}
  try {
    for (const dir of fs.readdirSync(path.join(ASSETS, 'headshots'))) {
      const full = path.join(ASSETS, 'headshots', dir);
      if (!fs.statSync(full).isDirectory()) continue;
      const m = (idx.heads[dir.toUpperCase()] = {});
      for (const f of fs.readdirSync(full)) if (IMG_EXT.includes(path.extname(f).toLowerCase())) m[path.basename(f, path.extname(f)).replace(/^0+(?=\d)/, '').toLowerCase()] = dir + '/' + f;
    }
  } catch {}
  assetIndex = idx;
}
scanAssets();
setInterval(scanAssets, 15000).unref();
const cap = s => String(s || '').toUpperCase();
function logoFor(side) {
  const t = game.teams[side];
  const f = assetIndex.logos[cap(t.abbr)] || assetIndex.logos[side.toUpperCase()];
  return f ? { file: path.join(ASSETS, 'logos', f), url: '/assets/logos/' + encodeURIComponent(f) } : { file: '', url: '' };
}
function photoFor(side, id) {
  const m = assetIndex.heads[cap(game.teams[side].abbr)] || assetIndex.heads[side.toUpperCase()] || {};
  const key = String(id).toLowerCase();
  const r = (game.teams[side].roster || []).find(x => E.pidOf(x) === String(id));
  const last = r && r.name ? r.name.trim().split(/\s+/).pop().toLowerCase() : '';
  const f = m[key.replace('~', '-')] || (!key.includes('~') && m[key]) || (last && m[last]);
  return f ? { file: path.join(ASSETS, 'headshots', f), url: '/assets/headshots/' + f.split('/').map(encodeURIComponent).join('/') } : { file: '', url: '' };
}
function allIds(side) { return new Set([...(game.teams[side].roster || []).map(E.pidOf), ...Object.keys((R && R.players[side]) || {})]); }
function photosMap() { const out = { home: {}, away: {} }; for (const s of ['home', 'away']) for (const id of allIds(s)) { const u = photoFor(s, id).url; if (u) out[s][id] = u; } return out; }

// ---------------------------------------------------------------- team library & logos
// Saved teams (name, colors, logo address, roster) live in <data>/teams.json so a team is set up once and loaded from a list.
const LIB_FILE = path.join(DATA, 'teams.json');
function readLib() { const l = readJSON(LIB_FILE, null); return l && Array.isArray(l.teams) ? l : { teams: [] }; }
function writeLib(l) { fs.writeFileSync(LIB_FILE, JSON.stringify(l, null, 1)); }
const libKey = t => String(t.key || `${t.abbr || t.name}-${t.label || ''}`).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function cleanTeam(t) {
  const roster = (t.roster || []).filter(r => r && /^\d+$/.test(String(r.num ?? '').trim())).map(r => ({ num: String(r.num).trim(), name: String(r.name || '').trim(), pos: r.pos || '', yr: r.yr || '', ht: r.ht || '', note: r.note || '' }));
  return { key: libKey(t), label: String(t.label || t.name || t.abbr || 'Team'), name: String(t.name || ''), abbr: String(t.abbr || '').toUpperCase().slice(0, 6), short: String(t.short || '').toUpperCase().slice(0, 12), color: t.color || '#444444', color2: t.color2 || '#d3202f', logoUrl: t.logoUrl || '', roster, squad: ['girls', 'boys'].includes(t.squad) ? t.squad : '', source: t.source || '', saved: new Date().toISOString() };
}
async function fetchLogo(abbr, url) {
  // download a logo from a web address into assets/logos/<ABBR>.<ext>
  if (!abbr) throw new Error('Set the team abbreviation first');
  // a web address, or a logo carried inside a saved team (data:image/...;base64,...) so it works on any computer, offline
  if (!/^https?:\/\//i.test(url || '') && !/^data:image\/(png|webp|jpeg|gif|svg\+xml);base64,/i.test(url || '')) throw new Error('That isn\'t a web address');
  const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: /^data:/i.test(url) ? {} : { 'User-Agent': 'Mozilla/5.0 CourtsideStatDesk' } });
  if (!r.ok) throw new Error('The site answered ' + r.status);
  const type = (r.headers.get('content-type') || '').toLowerCase();
  const ext = type.includes('png') ? '.png' : type.includes('svg') ? '.svg' : type.includes('webp') ? '.webp' : type.includes('jpeg') || type.includes('jpg') ? '.jpg' : type.includes('gif') ? '.gif' : '';
  if (!ext) throw new Error('That address isn\'t an image (' + (type || 'unknown type') + ')');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 8 * 1024 * 1024) throw new Error('That image is too big');
  const dir = path.join(ASSETS, 'logos'); fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (path.basename(f, path.extname(f)).toUpperCase() === abbr.toUpperCase()) { try { fs.renameSync(path.join(dir, f), path.join(dir, f + '.old')); } catch {} }
  const file = path.join(dir, abbr.toUpperCase() + ext);
  fs.writeFileSync(file, buf);
  scanAssets();
  return path.basename(file);
}

// ---------------------------------------------------------------- helpers
const other = E.other;
function sideOf(t) {
  if (t === 'home' || t === 'away') return t;
  if (t === 'offense' || t === 'off' || t === 'ball') return R.state.poss || 'home';
  if (t === 'defense' || t === 'def') return other(R.state.poss || 'away');
  if (t && t.toUpperCase() === cap(game.teams.home.abbr)) return 'home';
  if (t && t.toUpperCase() === cap(game.teams.away.abbr)) return 'away';
  return 'home';
}
function rosterEntry(side, id) { return R.roster[side][String(id)] || { num: E.dn(id), name: '', pos: '' }; }
function resolveNum(side, n) { const r = (game.teams[side].roster || []).find(x => String(x.num) === String(n)); return r ? E.pidOf(r) : String(n); }
const lastName = n => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? p[p.length - 1] : p[0] || ''; };
const pctTxt = (m, a) => (a ? Math.round((100 * m) / a) + '%' : '—');

function featuredData() {
  const f = game.ui.featured || { mode: 'clear' };
  const base = { show: 0, mode: f.mode, team: '', team_name: '', team_abbr: '', color: '', color2: '', number: '', player_id: '', name: '', first: '', last: '', pos: '', year: '', height: '', bio: '', title: '', headline: '', line: '', line2: '', photo: '', photo_url: '', logo: '', logo_url: '', seq: game.ui.featuredSeq || 0 };
  for (let i = 1; i <= 4; i++) { base['label' + i] = ''; base['value' + i] = ''; }
  const T = game.teams;
  if (f.mode === 'player') {
    const side = f.side, id = String(f.num);
    const p = R.players[side][id] || E.blankPlayer();
    const L = E.lines(p);
    const cat = ['line', 'shoot', 'def', 'season', 'last'].includes(f.cat) ? f.cat : 'line';
    const r = rosterEntry(side, id);
    const parts = (r.name || '').trim().split(/\s+/);
    Object.assign(base, {
      show: 1, team: side, team_name: T[side].name, team_abbr: T[side].abbr, color: T[side].color || '', color2: T[side].color2 || '#ffffff',
      number: E.dn(id), player_id: id, name: r.name || `#${E.dn(id)}`, first: parts.length > 1 ? parts.slice(0, -1).join(' ') : '', last: parts.length > 1 ? parts[parts.length - 1] : parts[0] || '',
      pos: r.pos || '', year: r.yr || '', height: r.ht || '', bio: [r.pos, r.yr, r.ht].filter(Boolean).join(' · '),
      photo: photoFor(side, id).file, photo_url: photoFor(side, id).url, logo: logoFor(side).file, logo_url: logoFor(side).url,
      title: `#${E.dn(id)} ${cap(r.name)}`.trim(), headline: E.CAT_LABEL[cat], line: cat === 'shoot' ? L.shoot : cat === 'def' ? L.def : L.full,
      line2: `${E.fmtMin(p.secs)} MIN · ${p.pf} PF · ${p.pm > 0 ? '+' : ''}${p.pm}`,
    });
    if (cat === 'season' || cat === 'last') {
      // season / last game: the same lower third, other numbers (from the archived games, not tonight)
      const S = seasonBoth()[side], x = S.players[id], y = S.lastLines[id], lg = S.last;
      let boxes;
      if (cat === 'season') {
        Object.assign(base, { headline: x ? `ON THE SEASON · ${x.gp} GAME${x.gp === 1 ? '' : 'S'}` : 'ON THE SEASON', line: x ? `${x.ppg} PPG · ${x.rpg} RPG · ${x.apg} APG` : 'First game of the season', line2: x ? `${x.fg} FG · ${x.p3} 3PT · ${x.ft} FT` : '' });
        boxes = x ? [['PPG', x.ppg], ['RPG', x.rpg], ['APG', x.apg], ['FG%', x.fg.replace('%', '')]] : [];
      } else {
        const vs = lg ? `${lg.home ? 'VS' : 'AT'} ${cap(lg.opp)}` : '';
        Object.assign(base, { headline: lg ? `LAST GAME ${vs}` : 'LAST GAME', line: !lg ? 'First game of the season' : y ? `${y.pts} PTS · ${y.reb} REB · ${y.ast} AST` : 'Did not play', line2: lg ? `${lg.result} ${lg.us}-${lg.them}${y ? ` · ${y.fg} FG · ${y.p3} 3PT` : ''}` : '' });
        boxes = y ? [['PTS', y.pts], ['REB', y.reb], ['AST', y.ast], ['FG', y.fg]] : [];
      }
      for (let i = 1; i <= 4; i++) { base['label' + i] = boxes[i - 1] ? boxes[i - 1][0] : ''; base['value' + i] = boxes[i - 1] ? String(boxes[i - 1][1]) : ''; }
      return base;
    }
    E.boxes(p, cat).forEach((b, i) => { base['label' + (i + 1)] = b[0]; base['value' + (i + 1)] = String(b[1]); });
  } else if (f.mode === 'teamseason') {
    const side = f.side === 'away' ? 'away' : 'home', S = seasonBoth()[side];
    Object.assign(base, { show: 1, team: side, team_name: T[side].name, team_abbr: T[side].abbr, color: T[side].color || '', color2: T[side].color2 || '#ffffff', logo: logoFor(side).file, logo_url: logoFor(side).url, title: cap(T[side].name),
      headline: S.gp ? `ON THE SEASON · ${S.record}` : 'ON THE SEASON', line: S.gp ? `${S.ppg} PPG · ${S.oppg} OPP PPG · ${S.rpg} RPG` : 'First game of the season', line2: S.gp ? `${S.fg} FG · ${S.p3} 3PT · ${S.topg} TO PER GAME` : '' });
    (S.gp ? [['RECORD', S.record], ['PPG', S.ppg], ['OPP', S.oppg], ['FG%', S.fg.replace('%', '')]] : []).forEach((b, i) => { base['label' + (i + 1)] = b[0]; base['value' + (i + 1)] = String(b[1]); });
  } else if (f.mode === 'team') {
    const h = R.team.home, a = R.team.away;
    Object.assign(base, { show: 1, title: 'TEAM STATS', headline: `${cap(T.away.abbr)} vs ${cap(T.home.abbr)}`, line: `FG ${pctTxt(a.fgm, a.fga)} - ${pctTxt(h.fgm, h.fga)} | REB ${a.reb}-${h.reb} | TO ${a.to}-${h.to}`, line2: `3PT ${a.p3m}-${a.p3a} vs ${h.p3m}-${h.p3a} | FT ${a.ftm}-${a.fta} vs ${h.ftm}-${h.fta}` });
    [['FG%', `${pctTxt(a.fgm, a.fga)}-${pctTxt(h.fgm, h.fga)}`.replace(/%/g, '')], ['3PT', `${a.p3m}-${h.p3m}`], ['REB', `${a.reb}-${h.reb}`], ['TO', `${a.to}-${h.to}`]].forEach((b, i) => { base['label' + (i + 1)] = b[0]; base['value' + (i + 1)] = String(b[1]); });
  } else if (f.mode === 'teamline') {
    const side = f.side, t = R.team[side];
    Object.assign(base, { show: 1, team: side, team_name: T[side].name, team_abbr: T[side].abbr, color: T[side].color || '', logo: logoFor(side).file, logo_url: logoFor(side).url, title: cap(T[side].name), headline: 'TEAM TONIGHT', line: `${t.fgm}-${t.fga} FG (${pctTxt(t.fgm, t.fga)}), ${t.p3m}-${t.p3a} 3PT, ${t.ftm}-${t.fta} FT`, line2: `${t.reb} REB · ${t.ast} AST · ${t.to} TO · ${t.offTO} PTS OFF TO` });
    [['FG%', pctTxt(t.fgm, t.fga)], ['3PT', `${t.p3m}-${t.p3a}`], ['REB', t.reb], ['TO', t.to]].forEach((b, i) => { base['label' + (i + 1)] = b[0]; base['value' + (i + 1)] = String(b[1]); });
  } else if (f.mode === 'text') {
    Object.assign(base, { show: 1, title: f.title || '', headline: f.headline || '', line: f.line || '', line2: f.line2 || '' });
  }
  return base;
}

function infoText() {
  // short text for the scorebug's info tab
  const s = R.state, last = R.log[R.log.length - 1];
  if (game.ui.info) return game.ui.info;
  if (s.final) return 'FINAL';
  if (last && last.type === 'endp') return /HALFTIME/.test(last.desc) ? 'HALFTIME' : `END ${s.per - 1 <= 4 ? ['', '1ST', '2ND', '3RD', '4TH'][s.per - 1] : 'OT'}`;
  if (!game.ui.clock.running && last && last.type === 'timeout') return `TIMEOUT ${cap(game.teams[last.side].abbr)}`;
  if (!game.ui.clock.running && last && last.type === 'media') return 'MEDIA TIMEOUT';
  return '';
}
// true while a graphic the scorebug should step aside for is on (Setup › Scorebug during graphics, Lower thirds)
function graphicOn() {
  const mode = game.config.bugHide || 'any', boardOn = (game.ui.board || 'off') !== 'off', lowerOn = game.config.l3Style !== 'pop' && !!(game.ui.featured && game.ui.featured.mode && game.ui.featured.mode !== 'clear'); // a lower third that pops out of the scorebug keeps it on; the UNO scoreboard can't stack, so it steps aside
  return mode === 'never' ? false : mode === 'board' ? boardOn : (boardOn || lowerOn);
}
function scorebug() {
  const s = R.state, T = game.teams, left = clockLeft();
  const sb = {
    period: s.final ? 'FINAL' : s.perText, period_num: s.per, clock: s.final ? '' : E.fmtClock(left), clock_running: game.ui.clock.running ? 1 : 0,
    info: infoText(), last_play: (R.log[R.log.length - 1] || {}).desc || '',
    show: graphicOn() ? 0 : 1, arrow: s.arrow ? cap(T[s.arrow].abbr) : '', run: s.run && s.run.pts >= 6 ? `${cap(T[s.run.side].abbr)} ${s.run.text} RUN` : '',
  };
  for (const side of ['home', 'away']) Object.assign(sb, {
    [side + '_name']: T[side].name, [side + '_abbr']: T[side].abbr, [side + '_short']: T[side].short || T[side].abbr, [side + '_score']: s.score[side],
    [side + '_fouls']: R.team[side].foulsNow, [side + '_bonus']: s.bonus[side], [side + '_to']: s.to[side],
    [side + '_to_dots']: '●'.repeat(s.to[side]) + '○'.repeat(Math.max(0, game.config.toTotal - s.to[side])),
    [side + '_poss']: !s.final && s.poss === side ? '●' : '', [side + '_arrow']: !s.final && s.arrow === side ? (side === 'home' ? '▶' : '◀') : '',
    [side + '_color']: T[side].color || '', [side + '_color2']: T[side].color2 || '#ffffff', [side + '_logo']: logoFor(side).file, [side + '_logo_url']: logoFor(side).url,
  });
  return sb;
}

const TEAM_ROWS = [
  ['Field Goals', t => `${t.fgm}-${t.fga}`], ['FG %', t => pctTxt(t.fgm, t.fga)], ['3-Pointers', t => `${t.p3m}-${t.p3a}`], ['3PT %', t => pctTxt(t.p3m, t.p3a)],
  ['Free Throws', t => `${t.ftm}-${t.fta}`], ['FT %', t => pctTxt(t.ftm, t.fta)], ['Rebounds', t => t.reb], ['Offensive Reb', t => t.oreb], ['Defensive Reb', t => t.dreb],
  ['Assists', t => t.ast], ['Steals', t => t.stl], ['Blocks', t => t.blk], ['Turnovers', t => t.to], ['Fouls', t => t.pf],
  ['Points off Turnovers', t => t.offTO], ['Second-Chance Points', t => t.second], ['Points in the Paint', t => t.paint], ['Fast-Break Points', t => t.fb], ['Bench Points', t => t.bench],
  ['Largest Lead', t => t.largestLead], ['Longest Run', t => t.longestRun], ['Possessions', t => t.poss], ['Points per Possession', t => pppTxt(t)], ['Time of Possession', t => E.fmtMin(t.top)],
];
const TEAM_KEYS = ['fg', 'fg_pct', 'p3', 'p3_pct', 'ft', 'ft_pct', 'reb', 'oreb', 'dreb', 'ast', 'stl', 'blk', 'to', 'pf', 'pts_off_to', 'second_chance', 'paint', 'fast_break', 'bench', 'largest_lead', 'longest_run', 'possessions', 'ppp', 'top'];
function pppTxt(t) { return t.poss ? (t.pts / t.poss).toFixed(2) : '—'; }
// team stats for each quarter (and overtime): the game replayed to the end of each period, minus the period before
let perMemo = null;
function teamByPeriod() {
  if (perMemo && perMemo.R === R) return perMemo.data;
  const np = game.config.periods || 4, ends = [];
  game.plays.forEach((p, i) => { if (p.type === 'endp') ends.push(i); });
  const snap = k => k === 0 ? null : (k <= ends.length ? E.replay(Object.assign({}, game, { plays: game.plays.slice(0, ends[k - 1] + 1) })).team : R.team);
  const nPer = Math.min(R.state.per, ends.length + 1), data = [];
  let prev = snap(0);
  for (let k = 1; k <= nPer; k++) {
    const cur = snap(k); if (!cur) break;
    const team = {};
    for (const side of ['home', 'away']) {
      const d = {};
      for (const key of Object.keys(cur[side])) if (typeof cur[side][key] === 'number') d[key] = cur[side][key] - (prev ? prev[side][key] || 0 : 0);
      d.poss = Math.round(d.fga - d.oreb + d.to + 0.44 * d.fta);
      team[side] = d;
    }
    // largest lead and longest run inside the period, from the scoring log
    const sc = R.scoring.filter(x => x.per === k), startDiff = prev ? (prev.home.pts - prev.away.pts) : 0;
    let mh = Math.max(0, startDiff), ma = Math.max(0, -startDiff), run = { side: null, pts: 0 }, lr = { home: 0, away: 0 };
    for (const x of sc) { const df = x.home - x.away; mh = Math.max(mh, df); ma = Math.max(ma, -df); run = run.side === x.side ? { side: x.side, pts: run.pts + x.pts } : { side: x.side, pts: x.pts }; lr[x.side] = Math.max(lr[x.side], run.pts); }
    team.home.largestLead = mh; team.away.largestLead = ma; team.home.longestRun = lr.home; team.away.longestRun = lr.away;
    const label = k <= np ? (np === 2 ? ['1st half', '2nd half'][k - 1] : ['1st', '2nd', '3rd', '4th'][k - 1] || k + 'th') : (k === np + 1 ? 'OT' : 'OT' + (k - np));
    data.push({ per: k, label, current: k > ends.length && !R.state.final, team, rows: TEAM_ROWS.map(([lb, f]) => ({ stat: lb, home: f(team.home), away: f(team.away) })) });
    prev = cur;
  }
  perMemo = { R, data };
  return data;
}

function playerRows(side) {
  const rows = [];
  const ids = [...allIds(side)].sort((a, b) => Number(E.dn(a)) - Number(E.dn(b)) || a.localeCompare(b));
  for (const id of ids) {
    const p = R.players[side][id] || E.blankPlayer();
    const r = rosterEntry(side, id), L = E.lines(p);
    rows.push({
      number: E.dn(id), player_id: id, name: r.name || '', last: lastName(r.name), pos: r.pos || '', year: r.yr || '', height: r.ht || '', team: game.teams[side].abbr,
      on_court: R.state.onCourt[side].includes(id) ? 1 : 0, starter: p.starter ? 1 : 0, min: E.fmtMin(p.secs),
      pts: p.pts, fgm: p.fgm, fga: p.fga, fg: `${p.fgm}-${p.fga}`, fg_pct: pctTxt(p.fgm, p.fga), p3m: p.p3m, p3a: p.p3a, p3: `${p.p3m}-${p.p3a}`, ftm: p.ftm, fta: p.fta, ft: `${p.ftm}-${p.fta}`,
      oreb: p.oreb, dreb: p.dreb, reb: p.reb, ast: p.ast, stl: p.stl, blk: p.blk, to: p.to, pf: p.pf, tech: p.tech, plus_minus: p.pm,
      line: L.line, shooting_line: L.shoot, full_line: L.full, photo: photoFor(side, id).file,
    });
  }
  return rows;
}
const LEAD_CATS = ['pts', 'reb', 'ast', 'stl', 'blk', 'p3m'];
function leadersRow() {
  const row = {};
  for (const side of ['home', 'away']) {
    const L = E.leaders(R, side);
    for (const cat of LEAD_CATS) {
      const x = L[cat], r = x ? rosterEntry(side, x.num) : null;
      row[`${side}_${cat}_number`] = x ? E.dn(x.num) : '';
      row[`${side}_${cat}_id`] = x ? x.num : '';
      row[`${side}_${cat}_name`] = x ? (r.name || `#${E.dn(x.num)}`) : '';
      row[`${side}_${cat}_value`] = x ? x.v : '';
      row[`${side}_${cat}_line`] = x ? E.lines(x.p).line : '';
      row[`${side}_${cat}_photo`] = x ? photoFor(side, x.num).file : '';
    }
  }
  return row;
}
function onCourtRows() {
  const rows = [];
  for (const side of ['away', 'home']) {
    const oc = R.state.onCourt[side];
    for (let i = 0; i < 5; i++) {
      const id = oc[i]; const p = id ? R.players[side][id] || E.blankPlayer() : null; const r = id ? rosterEntry(side, id) : {};
      rows.push({ team: game.teams[side].abbr, side, slot: i + 1, number: id ? E.dn(id) : '', name: r.name || '', last: lastName(r.name), pos: r.pos || '', pts: p ? p.pts : '', reb: p ? p.reb : '', ast: p ? p.ast : '', pf: p ? p.pf : '', line: p ? E.lines(p).line : '', photo: id ? photoFor(side, id).file : '' });
    }
  }
  return rows;
}
function linescoreRow() {
  const row = {}, np = Math.max(game.config.periods || 4, R.state.per);
  for (const side of ['home', 'away']) {
    row[side + '_abbr'] = game.teams[side].abbr;
    for (let k = 0; k < np; k++) row[`${side}_p${k + 1}`] = R.team[side].per[k] ?? '';
    row[side + '_total'] = R.state.score[side];
  }
  return row;
}

// ---------------------------------------------------------------- UNO Overlays
const UNO_SOURCES = [
  ['Scoreboard', [['period', 'Period (1ST, 2ND… OT, FINAL)'], ['period_num', 'Period number'], ['clock', 'Clock text (7:42)'], ['clock_tenths', 'Clock text with tenths under a minute'], ['clock_minutes', 'Clock minutes (for UNO\'s own running clock)'], ['clock_seconds', 'Clock seconds (for UNO\'s own running clock)'], ['clock_control', 'Clock start/pause button (UNO\'s own clock)'], ['clock_running', 'Clock running (true/false)'], ['info', 'Info text (TIMEOUT, HALFTIME, FINAL, runs, your text)'], ['info_on', 'Info text showing (true/false)'], ['run', 'Run text (VHHS 8-0 RUN)'], ['scorebug_show', 'Scorebug showing (true/false; false while a graphic is on)'], ['last_play', 'Last play']]],
  ...['home', 'away'].map(side => [side === 'home' ? 'Home team' : 'Away team', [['_name', 'Name'], ['_short', 'Scorebug name'], ['_abbr', 'Abbreviation'], ['_score', 'Score'], ['_fouls', 'Team fouls'], ['_bonus', 'Bonus text (BONUS / DOUBLE BONUS)'], ['_bonus_on', 'In the bonus (true/false)'], ['_to', 'Timeouts left'], ['_poss', 'Has the ball (true/false)'], ['_arrow', 'Has the arrow (true/false)'], ['_color', 'Color'], ['_logo_url', 'Logo (image URL)'], ['_fg', 'Field goals (made-att)'], ['_fg_pct', 'FG %'], ['_p3', '3PT (made-att)'], ['_reb', 'Rebounds'], ['_to_count', 'Turnovers'], ['_ppp', 'Points per possession'], ['_top_scorer', 'Top scorer (#2 HAYES 14)']].map(([k, l]) => [side + k, `${side === 'home' ? 'Home' : 'Away'}: ${l}`])]),
  ['Lower third (featured player)', [['lt_show', 'Lower third on (true/false)'], ['lt_name', 'Full name'], ['lt_first', 'First name'], ['lt_last', 'Last name'], ['lt_number', 'Number'], ['lt_title', 'Title (#2 CARTER HAYES)'], ['lt_headline', 'Headline (TONIGHT / SHOOTING / DEFENSE)'], ['lt_line', 'Stat line'], ['lt_line2', 'Second line (min, fouls, +/-)'], ['lt_bio', 'Bio (G · Sr. · 6-2)'], ['lt_team', 'Team abbreviation'], ['lt_color', 'Team color'], ['lt_photo_url', 'Headshot (image URL)'], ['lt_logo_url', 'Team logo (image URL)'], ...[1, 2, 3, 4].flatMap(i => [['lt_label' + i, `Stat box ${i} label`], ['lt_value' + i, `Stat box ${i} value`]])]],
];
// Logos and headshots go to UNO as full web addresses. The overlay is drawn by OBS, which may be on another computer,
// so the default is this computer's network address (localhost only works when OBS runs here). Chosen on the /uno page.
function lanAddresses() {
  const list = [];
  for (const [name, ifs] of Object.entries(os.networkInterfaces())) for (const i of ifs || []) {
    if (i.family !== 'IPv4' || i.internal || /^169\.254\./.test(i.address)) continue;
    // virtual adapters (VPN, VirtualBox, Docker, WSL) go last: they are rarely the gym network
    const virt = /vbox|virtual|vmnet|docker|wsl|vethernet|utun|tun|tap|zt|tailscale|hyper-v|bridge/i.test(name);
    list.push({ url: `http://${i.address}:${PORT}`, virt });
  }
  return list.sort((a, b) => a.virt - b.virt).map(x => x.url);
}
function imageBase() {
  const pick = uno && uno.config && uno.config.imageBase;
  if (pick && pick !== 'auto') return pick.replace(/\/$/, '');
  return lanAddresses()[0] || `http://localhost:${PORT}`;
}
const absUrl = u => (u ? `${imageBase()}${u}` : '');
function unoValues() {
  const sb = scorebug(), fe = featuredData(), left = clockLeft(), s = R.state;
  const whole = Math.ceil(left - 1e-6);
  const v = {
    period: sb.period, period_num: sb.period_num, clock: s.final ? '0:00' : `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`, clock_tenths: sb.clock,
    clock_minutes: Math.floor(whole / 60), clock_seconds: whole % 60, clock_running: game.ui.clock.running, info: sb.info || sb.run, info_on: !!(sb.info || sb.run), run: sb.run, last_play: sb.last_play,
    lt_show: !!fe.show, lt_name: fe.name, lt_first: fe.first, lt_last: fe.last, lt_number: fe.number, lt_title: fe.title, lt_headline: fe.headline, lt_line: fe.line, lt_line2: fe.line2, lt_bio: fe.bio, lt_team: fe.team_abbr, lt_color: fe.color, lt_photo_url: absUrl(fe.photo_url), lt_logo_url: absUrl(fe.logo_url),
    _clockEpoch: clockEpoch, _board: game.ui.board || 'off', _graphicOn: graphicOn(),
    scorebug_show: !graphicOn(),
  };
  for (let i = 1; i <= 4; i++) { v['lt_label' + i] = fe['label' + i]; v['lt_value' + i] = fe['value' + i]; }
  for (const side of ['home', 'away']) {
    const t = R.team[side], L = E.leaders(R, side).pts;
    Object.assign(v, { [side + '_name']: sb[side + '_name'], [side + '_short']: sb[side + '_short'], [side + '_abbr']: sb[side + '_abbr'], [side + '_score']: sb[side + '_score'], [side + '_fouls']: sb[side + '_fouls'], [side + '_bonus']: sb[side + '_bonus'], [side + '_bonus_on']: !!sb[side + '_bonus'], [side + '_to']: sb[side + '_to'], [side + '_poss']: !!sb[side + '_poss'], [side + '_arrow']: !!sb[side + '_arrow'], [side + '_color']: sb[side + '_color'], [side + '_logo_url']: absUrl(sb[side + '_logo_url']), [side + '_fg']: `${t.fgm}-${t.fga}`, [side + '_fg_pct']: pctTxt(t.fgm, t.fga), [side + '_p3']: `${t.p3m}-${t.p3a}`, [side + '_reb']: t.reb, [side + '_to_count']: t.to, [side + '_ppp']: pppTxt(t), [side + '_top_scorer']: L ? `#${E.dn(L.num)} ${cap(lastName(rosterEntry(side, L.num).name))} ${L.v}`.replace(/\s+/g, ' ') : '' });
  }
  return v;
}
var uno = require('./uno')({ dataDir: DATA, values: () => unoValues(), log: m => console.log(new Date().toLocaleTimeString(), m) });

// ---------------------------------------------------------------- outputs
function csvCell(v) { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function toCSV(rows, headers) { headers = headers || (rows[0] ? Object.keys(rows[0]) : []); return [headers.map(csvCell).join(','), ...rows.map(r => headers.map(h => csvCell(r[h])).join(','))].join('\r\n') + '\r\n'; }
function writeOut(name, content) {
  const f = path.join(OUT, name), tmp = f + '.tmp';
  try { fs.writeFileSync(tmp, content); fs.renameSync(tmp, f); }
  catch { try { fs.writeFileSync(f, content); } catch (e) { console.error('Could not write', name, e.message); } try { fs.unlinkSync(tmp); } catch {} }
}
function writeClockFiles() { const sb = scorebug(); writeOut('scorebug.csv', toCSV([sb])); writeOut('clock.txt', sb.clock + '\r\n'); }
function writeOutputs() {
  const sb = scorebug(), fe = featuredData();
  writeOut('scorebug.csv', toCSV([sb]));
  writeOut('clock.txt', sb.clock + '\r\n');
  writeOut('featured.csv', toCSV([fe]));
  const h = R.team.home, a = R.team.away;
  writeOut('team_stats.csv', toCSV(TEAM_ROWS.map(([label, f]) => ({ stat: label, home: f(h), away: f(a) })), ['stat', 'home', 'away']));
  const wide = { home_abbr: game.teams.home.abbr, away_abbr: game.teams.away.abbr };
  TEAM_ROWS.forEach(([, f], i) => { wide['home_' + TEAM_KEYS[i]] = f(h); wide['away_' + TEAM_KEYS[i]] = f(a); });
  writeOut('team_stats_wide.csv', toCSV([wide]));
  writeOut('home_players.csv', toCSV(playerRows('home')));
  writeOut('away_players.csv', toCSV(playerRows('away')));
  writeOut('leaders.csv', toCSV([leadersRow()]));
  writeOut('oncourt.csv', toCSV(onCourtRows()));
  writeOut('linescore.csv', toCSV([linescoreRow()]));
  writeOut('scoring.csv', toCSV(R.scoring.map(x => ({ period: x.per, clock: x.clock, team: game.teams[x.side].abbr, points: x.pts, player: x.who, home_score: x.home, away_score: x.away })), ['period', 'clock', 'team', 'points', 'player', 'home_score', 'away_score']));
  writeOut('plays.csv', toCSV(R.log.map(l => ({ n: l.i + 1, period: l.per, clock: l.clock, team: game.teams[l.side] ? game.teams[l.side].abbr : '', description: l.desc, home: l.home, away: l.away })), ['n', 'period', 'clock', 'team', 'description', 'home', 'away']));
  writeOut('last_play.txt', sb.last_play + '\r\n');
  writeOut('game.json', JSON.stringify({ scorebug: sb, featured: fe, team: R.team, leaders: leadersRow(), linescore: linescoreRow(), oncourt: onCourtRows(), scoring: R.scoring, home_players: playerRows('home'), away_players: playerRows('away') }, null, 1));
  writeOut('boxscore.csv', boxScoreCSV());
}

// ---------------------------------------------------------------- box score (text + CSV for MaxPreps / the coach)
function boxScoreCSV() {
  const rows = [];
  for (const side of ['away', 'home']) {
    for (const r of playerRows(side)) if (r.min !== '0:00' || r.pts || r.fga || r.reb || r.pf) rows.push({ team: r.team, number: r.number, name: r.name, starter: r.starter ? 'Y' : '', min: r.min, fgm: r.fgm, fga: r.fga, p3m: r.p3m, p3a: r.p3a, ftm: r.ftm, fta: r.fta, oreb: r.oreb, dreb: r.dreb, reb: r.reb, ast: r.ast, stl: r.stl, blk: r.blk, to: r.to, pf: r.pf, pts: r.pts, plus_minus: r.plus_minus });
    const t = R.team[side];
    rows.push({ team: game.teams[side].abbr, number: '', name: 'TEAM TOTALS', starter: '', min: '', fgm: t.fgm, fga: t.fga, p3m: t.p3m, p3a: t.p3a, ftm: t.ftm, fta: t.fta, oreb: t.oreb, dreb: t.dreb, reb: t.reb, ast: t.ast, stl: t.stl, blk: t.blk, to: t.to, pf: t.pf, pts: t.pts, plus_minus: '' });
  }
  return toCSV(rows, ['team', 'number', 'name', 'starter', 'min', 'fgm', 'fga', 'p3m', 'p3a', 'ftm', 'fta', 'oreb', 'dreb', 'reb', 'ast', 'stl', 'blk', 'to', 'pf', 'pts', 'plus_minus']);
}
function boxScore() {
  const T = game.teams, s = R.state, np = Math.max(game.config.periods || 4, s.per);
  const L = [];
  L.push(`${T.away.name} ${s.score.away} at ${T.home.name} ${s.score.home}${s.final ? ' (FINAL)' : ` (${s.perText} ${E.fmtClock(clockLeft())})`}`, '');
  L.push('Score by period  ' + Array.from({ length: np }, (_, k) => String(k < (game.config.periods || 4) ? k + 1 : 'O' + (k + 1 - (game.config.periods || 4))).padStart(4)).join('') + '     T');
  for (const side of ['away', 'home']) L.push(`${(T[side].abbr + '               ').slice(0, 16)} ${R.team[side].per.slice(0, np).map(v => String(v).padStart(4)).join('')}  ${String(s.score[side]).padStart(4)}`);
  for (const side of ['away', 'home']) {
    L.push('', `${cap(T[side].name)}`);
    L.push(`${'#  Player'.padEnd(24)}${'MIN'.padStart(6)}${'FG'.padStart(7)}${'3PT'.padStart(7)}${'FT'.padStart(7)}${'OR'.padStart(4)}${'DR'.padStart(4)}${'REB'.padStart(5)}${'AST'.padStart(5)}${'STL'.padStart(5)}${'BLK'.padStart(5)}${'TO'.padStart(4)}${'PF'.padStart(4)}${'PTS'.padStart(5)}${'+/-'.padStart(5)}`);
    for (const r of playerRows(side)) {
      if (r.min === '0:00' && !r.pts && !r.fga && !r.reb && !r.pf) continue;
      L.push(`${(r.number + (r.starter ? '*' : ' ') + ' ' + r.name).padEnd(24).slice(0, 24)}${r.min.padStart(6)}${r.fg.padStart(7)}${r.p3.padStart(7)}${r.ft.padStart(7)}${String(r.oreb).padStart(4)}${String(r.dreb).padStart(4)}${String(r.reb).padStart(5)}${String(r.ast).padStart(5)}${String(r.stl).padStart(5)}${String(r.blk).padStart(5)}${String(r.to).padStart(4)}${String(r.pf).padStart(4)}${String(r.pts).padStart(5)}${((r.plus_minus > 0 ? '+' : '') + r.plus_minus).padStart(5)}`);
    }
    const t = R.team[side];
    L.push(`${'TEAM (' + t.treb + ' team reb)'.padEnd(24)}${''.padStart(6)}${`${t.fgm}-${t.fga}`.padStart(7)}${`${t.p3m}-${t.p3a}`.padStart(7)}${`${t.ftm}-${t.fta}`.padStart(7)}${String(t.oreb).padStart(4)}${String(t.dreb).padStart(4)}${String(t.reb).padStart(5)}${String(t.ast).padStart(5)}${String(t.stl).padStart(5)}${String(t.blk).padStart(5)}${String(t.to).padStart(4)}${String(t.pf).padStart(4)}${String(t.pts).padStart(5)}`);
    L.push(`FG ${pctTxt(t.fgm, t.fga)} · 3PT ${pctTxt(t.p3m, t.p3a)} · FT ${pctTxt(t.ftm, t.fta)}   (* starter)`);
  }
  L.push('', `${''.padEnd(24)}${T.away.abbr.padStart(10)}${T.home.abbr.padStart(10)}`);
  for (const [label, f] of TEAM_ROWS) L.push(`${label.padEnd(24)}${String(f(R.team.away)).padStart(10)}${String(f(R.team.home)).padStart(10)}`);
  L.push('', `Lead changes: ${R.summary.leadChanges} · Ties: ${R.summary.ties}`);
  return L.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- talking points (booth)
function talkingPoints() {
  const out = [], T = game.teams, s = R.state, A = side => cap(T[side].abbr);
  const mmss = sec => E.fmtMin(sec);
  if (s.run && s.run.pts >= 6) out.push({ k: 'run', t: `${A(s.run.side)} is on a ${s.run.pts}-0 run.` });
  for (const side of ['home', 'away']) {
    const d = s.drought[side];
    if (s.started && d.fg >= 150) out.push({ k: 'drought', t: `${A(side)} ${d.anyFG ? 'has gone' : 'has gone'} ${mmss(d.fg)} without a field goal.` });
  }
  const diff = s.score.home - s.score.away;
  for (const side of ['home', 'away']) if (R.team[side].largestLead >= 5) out.push({ k: 'lead', t: `${A(side)}'s largest lead: ${R.team[side].largestLead}.` });
  if (R.summary.leadChanges || R.summary.ties) out.push({ k: 'lc', t: `${R.summary.leadChanges} lead change${R.summary.leadChanges === 1 ? '' : 's'} and ${R.summary.ties} tie${R.summary.ties === 1 ? '' : 's'} so far.` });
  for (const side of ['home', 'away']) {
    const L = E.leaders(R, side);
    if (L.pts && L.pts.v >= 8) { const r = rosterEntry(side, L.pts.num); out.push({ k: 'lead', side, num: L.pts.num, t: `${r.name || '#' + E.dn(L.pts.num)} leads ${A(side)} with ${L.pts.v} points (${E.lines(L.pts.p).shoot}).` }); }
    for (const [id, p] of Object.entries(R.players[side])) {
      const r = rosterEntry(side, id), who = r.name || '#' + E.dn(id);
      if (p.p3m >= 3 && p.p3m === p.p3a) out.push({ k: 'hot', side, num: id, t: `${who} is a perfect ${p.p3m}-for-${p.p3a} from three.` });
      else if (p.p3m >= 3) out.push({ k: 'hot', side, num: id, t: `${who} has ${p.p3m} three-pointers (${p.p3m}-${p.p3a}).` });
      if (p.reb >= 8 && p.pts >= 8) out.push({ k: 'dd', side, num: id, t: `${who} is ${p.pts >= 10 && p.reb >= 10 ? 'already in double figures in points and rebounds' : 'closing in on a double-double'} (${p.pts} pts, ${p.reb} reb).` });
      const half1 = s.per <= (game.config.periods || 4) / 2, mx = game.config.foulOut || 5;
      const trouble = (half1 && p.pf >= mx - 2) || p.pf >= mx - 1;
      if (p.pf >= game.config.foulOut) out.push({ k: 'foul', side, num: id, t: `${who} has fouled out.` });
      else if (trouble) out.push({ k: 'foul', side, num: id, t: `${who} is in foul trouble with ${p.pf} fouls${R.state.onCourt[side].includes(id) ? ' and is still on the floor' : ''}.` });
    }
  }
  for (const side of ['home', 'away']) if (s.bonus[side]) out.push({ k: 'bonus', t: `${A(side)} is in the ${s.bonus[side].toLowerCase()} (${A(other(side))} has ${R.team[other(side)].foulsNow} team fouls).` });
  const h = R.team.home, a = R.team.away;
  if (Math.abs(h.reb - a.reb) >= 5) { const w = h.reb > a.reb ? 'home' : 'away'; out.push({ k: 'reb', t: `${A(w)} owns the boards ${R.team[w].reb}-${R.team[other(w)].reb} (${R.team[w].oreb} offensive).` }); }
  for (const side of ['home', 'away']) { const t = R.team[side]; if (t.offTO >= 6) out.push({ k: 'to', t: `${A(side)} has ${t.offTO} points off ${R.team[other(side)].to} ${A(other(side))} turnovers.` }); if (t.second >= 6) out.push({ k: 'sc', t: `${A(side)} has ${t.second} second-chance points.` }); if (t.bench >= 8) out.push({ k: 'bench', t: `${A(side)}'s bench has scored ${t.bench}.` }); }
  for (const side of ['home', 'away']) { const t = R.team[side]; if (t.fga >= 10) out.push({ k: 'fg', t: `${A(side)} is shooting ${pctTxt(t.fgm, t.fga)} (${t.fgm}-${t.fga})${t.p3a >= 4 ? `, ${t.p3m}-${t.p3a} from three` : ''}.` }); }
  if (diff === 0 && s.started) out.unshift({ k: 'tie', t: `Tied at ${s.score.home}.` });
  return out.slice(0, 14);
}

// ---------------------------------------------------------------- live updates (SSE)
const clients = new Set();
function broadcast(event, data) { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const res of clients) { try { res.write(msg); } catch {} } }
function payload() {
  return {
    app: APP, game: { id: game.id, config: game.config, teams: game.teams, plays: game.plays, ui: game.ui },
    state: R.state, team: R.team, players: R.players, log: R.log, scoring: R.scoring, shots: R.shots, summary: R.summary,
    featured: featuredData(), scorebug: scorebug(), leaders: leadersRow(), lastTouch: R.lastTouch, lastFeatured: R.lastFeatured, clock: clockInfo(),
    talking: talkingPoints(), outputDir: OUT, launcher: LAUNCHER, version: { current: VERSION, latest: latestVersion, updatedFrom }, addresses: addresses(),
    arcs: E.ARCS, photos: photosMap(), logos: { home: logoFor('home').url, away: logoFor('away').url }, logoFiles: assetIndex.logos,
    schedule: readSched().map(g => ({ id: g.id, when: schedText(g), startAt: g.startAt, squad: g.squad, away: g.away.name, home: g.home.name, awayAbbr: g.away.abbr, homeAbbr: g.home.abbr })),
    fanLink: Object.assign({}, fan.status, { port: FAN_PORT }), season: seasonBoth(), teamRows: TEAM_ROWS.map(([label, f]) => ({ stat: label, home: f(R.team.home), away: f(R.team.away) })), teamRowsPer: teamByPeriod(),
  };
}
// ---------------------------------------------------------------- fan page (public, read-only)
// What fans see: score, clock, box scores, team stats and play-by-play. Never the booth notes, player notes,
// announcer requests, rosters' private fields, settings or anything that can change the game.
let fanCache = null;
const FAN_PLAY_TYPES = new Set(['shot', 'ft', 'reb', 'to', 'foul', 'sub', 'timeout', 'tip', 'held', 'endp', 'adjust', 'media']);
function fanData() {
  if (fanCache) return fanCache;
  const s = R.state, T = game.teams, c = game.ui.clock;
  const team = side => {
    const t = R.team[side], rows = playerRows(side);
    return {
      name: T[side].name, abbr: T[side].abbr, short: T[side].short || T[side].abbr, color: T[side].color || '#333', color2: T[side].color2 || '#fff',
      logo: fanLogo(side),
      score: s.score[side], fouls: t.foulsNow, bonus: s.bonus[side] || '', to: s.to[side], poss: !s.final && s.poss === side,
      per: Array.from({ length: Math.max(game.config.periods || 4, s.per) }, (_, k) => t.per[k] ?? ''),
      players: rows.filter(r => r.min !== '0:00' || r.pts || r.reb || r.pf || r.on_court || r.starter).map(r => ({
        n: r.number, name: r.name, pos: r.pos, on: r.on_court, st: r.starter, min: r.min, pts: r.pts, fg: r.fg, p3: r.p3, ft: r.ft,
        reb: r.reb, oreb: r.oreb, ast: r.ast, stl: r.stl, blk: r.blk, to: r.to, pf: r.pf,
      })),
      tot: { pts: t.pts, fg: `${t.fgm}-${t.fga}`, p3: `${t.p3m}-${t.p3a}`, ft: `${t.ftm}-${t.fta}`, reb: t.reb, oreb: t.oreb, ast: t.ast, stl: t.stl, blk: t.blk, to: t.to, pf: t.pf },
    };
  };
  const plays = R.log.filter(l => FAN_PLAY_TYPES.has(l.type)).slice(-150).reverse()
    .map(l => ({ per: l.per, clock: l.clock, side: l.side || '', desc: l.desc, home: l.home, away: l.away, sc: l.scored ? 1 : 0 }));
  const data = {
    home: team('home'), away: team('away'),
    started: game.plays.length > 0, startAt: Number(game.config.startAt) || null, startDay: startText(true).split(' · ')[0] || '', startTime: startText(false),
    period: s.final ? 'FINAL' : s.perText, perNum: s.per, final: !!s.final, info: infoText(), periods: Math.max(game.config.periods || 4, s.per),
    perNames: Array.from({ length: Math.max(game.config.periods || 4, s.per) }, (_, k) => k < (game.config.periods || 4) ? String(k + 1) : (k === (game.config.periods || 4) ? 'OT' : 'OT' + (k - (game.config.periods || 4) + 1))),
    toTotal: game.config.toTotal,
    // the clock: while running, the moment it reaches 0:00 (server time); the page ticks it down itself
    clock: c.running ? { running: true, endsAt: Math.round(c.at + c.left * 1000) } : { running: false, left: c.left },
    teamStats: TEAM_ROWS.map(([label, f]) => [label, f(R.team.away), f(R.team.home)]),
    teamStatsPer: teamByPeriod().map(q => ({ per: q.per, label: q.label, current: q.current, rows: q.rows.map(r => [r.stat, r.away, r.home]) })),
    plays,
  };
  if (fanData.og) Object.assign(data, fanData.og);
  const body = JSON.stringify(data);
  fanCache = { body, etag: '"' + crypto.createHash('sha1').update(body).digest('base64').slice(0, 20) + '"' };
  return fanCache;
}
// ---------- past games (archived in games/ by Start new game)
// Run fn with an archived game swapped in for the current one (synchronous, so nothing else runs in between).
function withGame(g, fn) {
  const sg = game, sR = R;
  try {
    game = Object.assign(defaultGame(), g);
    game.config = Object.assign({}, DEFAULT_CONFIG, game.config || {});
    game.ui = Object.assign(DEFAULT_UI(), game.ui || {}); game.ui.clock.running = false;
    for (const side of ['home', 'away']) E.assignIds(game.teams[side]);
    R = E.replay(game);
    return fn();
  } finally { game = sg; R = sR; }
}
// ---------- where finished games are kept: this computer's games folder, plus an optional shared folder
// (Setup › Shared games folder: a Google Drive / OneDrive / iCloud / Dropbox folder every computer syncs).
// Start new game saves the finished game to the shared folder; the game in progress always stays on this computer.
const SHARED_FILE = path.join(DATA, 'shared.json');
let sharedCfg = Object.assign({ dir: '' }, readJSON(SHARED_FILE, {}));
const APP_TAG = 'courtside';
function sharedDir() { const d = sharedCfg.dir; if (!d) return ''; try { return fs.statSync(d).isDirectory() ? d : ''; } catch { return ''; } }
const NOT_GAMES = new Set(['current.json', 'courtside-season.json', 'season.json']);
// every archived game file by name (the shared folder wins over a local copy with the same name)
function archiveFiles() {
  const out = new Map();
  for (const dir of [sharedDir(), GAMES].filter(Boolean)) {
    let list = []; try { list = fs.readdirSync(dir); } catch {}
    for (const f of list) if (/\.json$/i.test(f) && !NOT_GAMES.has(f) && !f.startsWith('.') && !out.has(f)) out.set(f, path.join(dir, f));
  }
  return out;
}
function pastGameFile(name) {
  const f = path.basename(String(name || ''));
  if (!/\.json$/i.test(f) || NOT_GAMES.has(f)) return null;
  const fp = archiveFiles().get(f);
  return fp && fs.existsSync(fp) ? fp : null;
}
// cloud folders found on this computer, to suggest in Setup
function cloudFolders() {
  const home = os.homedir(), out = [], add = (label, dir) => { try { if (dir && fs.statSync(dir).isDirectory() && !out.some(x => x.path === dir)) out.push({ label, path: dir }); } catch {} };
  if (process.platform === 'win32') {
    add('OneDrive', process.env.OneDrive); add('OneDrive', process.env.OneDriveConsumer); add('OneDrive (work or school)', process.env.OneDriveCommercial);
    for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') add('Google Drive', `${L}:\\My Drive`);
    add('iCloud Drive', path.join(home, 'iCloudDrive')); add('Dropbox', path.join(home, 'Dropbox'));
  } else {
    const cs = path.join(home, 'Library', 'CloudStorage');
    let list = []; try { list = fs.readdirSync(cs); } catch {}
    for (const d of list) {
      if (/^GoogleDrive/i.test(d)) { add('Google Drive', path.join(cs, d, 'My Drive')); add('Google Drive', path.join(cs, d, 'Mon Drive')); }
      else if (/^OneDrive/i.test(d)) add('OneDrive', path.join(cs, d));
      else if (/^Dropbox/i.test(d)) add('Dropbox', path.join(cs, d));
    }
    add('iCloud Drive', path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')); add('Dropbox', path.join(home, 'Dropbox'));
  }
  return out;
}
function setSharedDir(dir) {
  // accept a path pasted from Explorer's "Copy as path" (in quotes) or with a trailing slash
  dir = String(dir || '').trim().replace(/^["']+|["']+$/g, '').trim().replace(/^~(?=$|[\\/])/, os.homedir()).replace(/(.)[\\/]+$/, '$1');
  if (!dir) { sharedCfg.dir = ''; fs.writeFileSync(SHARED_FILE, JSON.stringify(sharedCfg, null, 1)); return { ok: true }; }
  if (!path.isAbsolute(dir)) return { error: 'Use the full folder path (for example G:\\My Drive\\Courtside Stat Desk games)' };
  if (path.resolve(dir) === path.resolve(GAMES)) return { error: "That's this computer's own games folder" };
  try { fs.mkdirSync(dir, { recursive: true }); const t = path.join(dir, '.courtside-test-' + process.pid); fs.writeFileSync(t, 'ok'); fs.rmSync(t, { force: true }); }
  catch (e) { return { error: 'Courtside can’t save to that folder (' + e.code + ')' }; }
  sharedCfg.dir = dir; fs.writeFileSync(SHARED_FILE, JSON.stringify(sharedCfg, null, 1));
  return { ok: true };
}
function localArchives() { try { return fs.readdirSync(GAMES).filter(f => /\.json$/i.test(f) && !NOT_GAMES.has(f)); } catch { return []; } }
const pastCache = new Map(); // file -> { mtime, info }
function pastGames() {
  const out = [];
  let files = [];
  refreshSeason();
  const all = archiveFiles(); files = [...all.keys()];
  for (const f of files) {
    const fp = all.get(f);
    try {
      const mtime = fs.statSync(fp).mtimeMs, c = pastCache.get(f);
      if (c && c.mtime === mtime) { out.push(c.info); continue; }
      const g = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (!g || !g.teams || !Array.isArray(g.plays) || (g.app && g.app !== APP_TAG)) continue;
      const info = withGame(g, () => ({
        where: fp.startsWith(GAMES) ? 'this computer' : 'shared', file: f, date: g.created || new Date(mtime).toISOString(), plays: g.plays.length,
        away: game.teams.away.name, awayAbbr: game.teams.away.abbr, home: game.teams.home.name, homeAbbr: game.teams.home.abbr,
        awayScore: R.state.score.away, homeScore: R.state.score.home, final: !!R.state.final, status: R.state.final ? 'Final' : R.state.perText,
      }));
      pastCache.set(f, { mtime, info }); out.push(info);
    } catch {}
  }
  return out.map(x => { const sm = gameSummary(x.file); return Object.assign({}, x, { season: seasonOf(x.date), counts: !seasonCfg.excluded.includes(x.file), squad: (seasonCfg.squad || {})[x.file] || (sm && sm.squad) || '', squadSet: !!(seasonCfg.squad || {})[x.file] || !!(sm && sm.squad) }); }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
// ---------- season and last-game stats, built from the games archived by Start new game
// A season is a school year (Aug 1 - Jul 31). Every archived game counts unless it's unticked in Setup › Past games
// (season.json). The game being played now is never included: "on the season" means coming into tonight.
// with a shared games folder, the ticks live there too (courtside-season.json) so every computer agrees
const seasonFile = () => sharedDir() ? path.join(sharedDir(), 'courtside-season.json') : path.join(DATA, 'season.json');
let seasonCfg = { excluded: [] };
function refreshSeason() { seasonCfg = Object.assign({ excluded: [] }, readJSON(seasonFile(), {})); }
refreshSeason();
const saveSeason = () => { try { fs.writeFileSync(seasonFile(), JSON.stringify(seasonCfg, null, 1)); } catch {} };
function seasonOf(d) { const t = new Date(d); if (isNaN(t)) return ''; const y = t.getFullYear(), start = t.getMonth() >= 7 ? y : y - 1; return `${start}-${String((start + 1) % 100).padStart(2, '0')}`; }
const abKey = a => String(a || '').trim().toUpperCase();
// girls / boys: Setup › "Teams are" (config.squad), a tag from Setup › Past games (season.json), or a guess from the team names
function guessSquad(names) { const t = names.join(' '); return /\b(girls?|lady|ladies|women|womens|women's)\b/i.test(t) ? 'girls' : /\b(boys?|men|mens|men's)\b/i.test(t) ? 'boys' : ''; }
const squadOfGame = g => (g.config && ['girls', 'boys'].includes(g.config.squad) ? g.config.squad : '') || guessSquad([g.teams.home.name, g.teams.away.name, g.teams.home.label, g.teams.away.label].filter(Boolean));
const currentSquad = () => squadOfGame(game);
const nmKey = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
const SUM_KEYS = ['pts', 'fgm', 'fga', 'p3m', 'p3a', 'ftm', 'fta', 'oreb', 'dreb', 'reb', 'ast', 'stl', 'blk', 'to', 'pf', 'secs'];
// one archived game boiled down to what season stats need (cached by file and modified time)
const sumCache = new Map();
function gameSummary(f) {
  const fp = pastGameFile(f); if (!fp) return null;
  let mtime; try { mtime = fs.statSync(fp).mtimeMs; } catch { return null; }
  const c = sumCache.get(f); if (c && c.mtime === mtime) return c.sum;
  const g = readPastGame(f); if (!g) return null;
  const sum = withGame(g, () => {
    const side = s => {
      const t = R.team[s], players = [];
      for (const id of Object.keys(R.players[s])) {
        const p = R.players[s][id], r = rosterEntry(s, id);
        const played = p.secs > 0 || p.fga || p.fta || p.reb || p.ast || p.stl || p.blk || p.to || p.pf;
        if (!played) continue;
        const row = { num: E.dn(id), name: r.name || '' }; for (const k of SUM_KEYS) row[k] = p[k] || 0;
        players.push(row);
      }
      const tot = {}; for (const k of SUM_KEYS) tot[k] = t[k] || 0; tot.pts = R.state.score[s];
      return { abbr: abKey(game.teams[s].abbr), name: game.teams[s].name, score: R.state.score[s], tot, players };
    };
    return { file: f, date: g.created || new Date(mtime).toISOString(), final: !!R.state.final, squad: squadOfGame(g), home: side('home'), away: side('away') };
  });
  sumCache.set(f, { mtime, sum });
  return sum;
}
// the games one team played this season, oldest first (each with that team's side as "us")
function seasonGames(abbr, season) {
  const A = abKey(abbr); if (!A) return [];
  season = season || seasonOf(game.created || Date.now());
  const files = [...archiveFiles().keys()], want = currentSquad();
  const out = [];
  for (const f of files) {
    if (seasonCfg.excluded.includes(f)) continue;
    const g = gameSummary(f); if (!g || seasonOf(g.date) !== season) continue;
    // girls and boys stay apart: with tonight's game set to one, only games tagged the same count
    if (want && ((seasonCfg.squad || {})[f] || g.squad) !== want) continue;
    const us = g.home.abbr === A ? 'home' : g.away.abbr === A ? 'away' : null; if (!us) continue;
    const them = us === 'home' ? 'away' : 'home';
    out.push({ file: f, date: g.date, home: us === 'home', us: g[us], them: g[them], result: g[us].score > g[them].score ? 'W' : g[us].score < g[them].score ? 'L' : 'T' });
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
const per = (v, gp) => gp ? (Math.round(v / gp * 10) / 10).toFixed(1) : '0.0';
// season totals and averages for one team: record, team per-game, and every player (matched by number + name)
function seasonFor(abbr) {
  const games = seasonGames(abbr);
  const P = new Map(); // key num|name
  const team = { gp: games.length, w: 0, l: 0, t: 0, ptsFor: 0, ptsAgainst: 0 }; for (const k of SUM_KEYS) team[k] = 0; // (pf in SUM_KEYS is personal fouls)
  for (const g of games) {
    team[g.result.toLowerCase()]++; team.ptsFor += g.us.score; team.ptsAgainst += g.them.score;
    for (const k of SUM_KEYS) team[k] += g.us.tot[k] || 0;
    for (const r of g.us.players) {
      const key = r.num + '|' + nmKey(r.name);
      const x = P.get(key) || { num: r.num, name: r.name, gp: 0 }; x.gp++;
      for (const k of SUM_KEYS) x[k] = (x[k] || 0) + r[k];
      P.set(key, x);
    }
  }
  team.record = `${team.w}-${team.l}${team.t ? '-' + team.t : ''}`;
  return { abbr: abKey(abbr), games, team, players: [...P.values()], last: games[games.length - 1] || null };
}
// find a current roster player in season data: same number and name (or number alone if either has no name)
function seasonPlayer(S, num, name) {
  const n = E.dn(num), k = nmKey(name);
  return S.players.find(x => x.num === n && nmKey(x.name) === k) || S.players.find(x => x.num === n && (!k || !x.name)) || (S.players.filter(x => x.num === n).length === 1 ? S.players.find(x => x.num === n) : null);
}
function seasonLine(x) {
  if (!x) return null;
  return { gp: x.gp, ppg: per(x.pts, x.gp), rpg: per(x.reb, x.gp), apg: per(x.ast, x.gp), spg: per(x.stl, x.gp), bpg: per(x.blk, x.gp), p3pg: per(x.p3m, x.gp), mpg: per(x.secs / 60, x.gp),
    fg: pctTxt(x.fgm, x.fga), p3: pctTxt(x.p3m, x.p3a), ft: pctTxt(x.ftm, x.fta), pts: x.pts, reb: x.reb, ast: x.ast, p3m: x.p3m };
}
// season numbers for both teams in tonight's game (for graphics, the booth and the payload); cached until the archive changes
let seasonMemo = null;
function seasonBoth() {
  refreshSeason();
  let stamp = ''; try { stamp = [...archiveFiles()].map(([f, fp]) => f + fs.statSync(fp).mtimeMs).join() + JSON.stringify(seasonCfg.excluded) + JSON.stringify(seasonCfg.squad || {}) + currentSquad() + game.teams.home.abbr + game.teams.away.abbr + seasonOf(game.created) + JSON.stringify([game.teams.home.roster, game.teams.away.roster]); } catch {}
  if (seasonMemo && seasonMemo.stamp === stamp) return seasonMemo.data;
  const data = {};
  for (const side of ['home', 'away']) {
    const S = seasonFor(game.teams[side].abbr);
    const lg = S.last;
    const leaders = cat => S.players.filter(x => x.gp && x[cat]).map(x => ({ num: x.num, name: x.name, gp: x.gp, total: x[cat], avg: per(x[cat], x.gp) })).sort((a, b) => b.avg - a.avg || b.total - a.total).slice(0, 3);
    data[side] = {
      season: seasonOf(game.created), gp: S.team.gp, record: S.team.record, ppg: per(S.team.ptsFor, S.team.gp), oppg: per(S.team.ptsAgainst, S.team.gp),
      // per-game team numbers for the season team stats board
      avg: Object.fromEntries(['fgm', 'fga', 'p3m', 'p3a', 'ftm', 'fta', 'oreb', 'reb', 'ast', 'stl', 'blk', 'to', 'pf'].map(k => [k, per(S.team[k], S.team.gp)])),
      fg: pctTxt(S.team.fgm, S.team.fga), p3: pctTxt(S.team.p3m, S.team.p3a), ft: pctTxt(S.team.ftm, S.team.fta), rpg: per(S.team.reb, S.team.gp), apg: per(S.team.ast, S.team.gp), topg: per(S.team.to, S.team.gp),
      last: lg ? { opp: lg.them.name, oppAbbr: lg.them.abbr, home: lg.home, result: lg.result, us: lg.us.score, them: lg.them.score, date: lg.date } : null,
      leaders: { pts: leaders('pts'), reb: leaders('reb'), ast: leaders('ast'), p3m: leaders('p3m'), stl: leaders('stl') },
      players: {}, lastLines: {},
    };
    // tonight's roster: season line and last-game line per player id
    for (const id of allIds(side)) {
      const r = rosterEntry(side, id);
      const x = seasonPlayer(S, id, r.name); if (x) data[side].players[id] = seasonLine(x);
      if (lg) { const y = seasonPlayer({ players: lg.us.players.map(p => Object.assign({ gp: 1 }, p)) }, id, r.name); data[side].lastLines[id] = y ? { pts: y.pts, reb: y.reb, ast: y.ast, stl: y.stl, blk: y.blk, fg: `${y.fgm}-${y.fga}`, p3: `${y.p3m}-${y.p3a}`, ft: `${y.ftm}-${y.fta}`, min: E.fmtMin(y.secs) } : null; }
    }
  }
  seasonMemo = { stamp, data };
  return data;
}
function readPastGame(name) { const fp = pastGameFile(name); if (!fp) return null; try { const g = JSON.parse(fs.readFileSync(fp, 'utf8')); return g && g.teams && Array.isArray(g.plays) && (!g.app || g.app === APP_TAG) ? g : null; } catch { return null; } }

// printable box score for coaches (/print)
function printData() {
  const T = game.teams, s = R.state, np = game.config.periods || 4, n = Math.max(np, s.per);
  const team = side => {
    const t = R.team[side];
    return {
      name: T[side].name, abbr: T[side].abbr, color: T[side].color || '#333', logo: logoFor(side).url, score: s.score[side],
      per: Array.from({ length: n }, (_, k) => t.per[k] ?? 0),
      players: playerRows(side).filter(r => !(r.min === '0:00' && !r.pts && !r.fga && !r.fta && !r.reb && !r.pf && !r.ast && !r.to && !r.starter)),
      tot: { fg: `${t.fgm}-${t.fga}`, p3: `${t.p3m}-${t.p3a}`, ft: `${t.ftm}-${t.fta}`, fgp: pctTxt(t.fgm, t.fga), p3p: pctTxt(t.p3m, t.p3a), ftp: pctTxt(t.ftm, t.fta),
        oreb: t.oreb, dreb: t.dreb, reb: t.reb, treb: t.treb, ast: t.ast, stl: t.stl, blk: t.blk, to: t.to, pf: t.pf, pts: t.pts },
    };
  };
  return {
    away: team('away'), home: team('home'), final: !!s.final, status: s.final ? 'Final' : `${s.perText} · ${E.fmtClock(clockLeft())}`,
    perNames: Array.from({ length: n }, (_, k) => k < np ? String(k + 1) : (k === np ? 'OT' : 'OT' + (k - np + 1))),
    date: game.created || '', printed: new Date().toISOString(),
    teamRows: TEAM_ROWS.map(([label, f]) => [label, f(R.team.away), f(R.team.home)]),
    teamRowsPer: teamByPeriod().map(q => ({ per: q.per, label: q.label, current: q.current, rows: q.rows.map(r => [r.stat, r.away, r.home]) })),
    leadChanges: R.summary.leadChanges, ties: R.summary.ties,
  };
}
// After Start new game the fan link keeps showing the game that just ended (final box score) until the new game's
// first play, for up to 24 hours after that final. Found from the archived games (shared folder included), same
// boys/girls as the new game when that's set. Checked at most every 30 seconds.
let prevFinalCache = { at: 0, val: null };
function prevFinal() {
  if (game.plays.length) return null;
  const now = Date.now();
  if (now - prevFinalCache.at < 30000) {
    if (prevFinalCache.val && now - prevFinalCache.val.finalAt >= FAN_KEEP_MS) { prevFinalCache.val = null; fanCache = null; }
    return prevFinalCache.val;
  }
  let best = null;
  const squad = currentSquad();
  for (const [f, fp] of archiveFiles()) {
    try {
      if (now - fs.statSync(fp).mtimeMs > FAN_KEEP_MS + 3600e3) continue; // archived more than a day ago
      const g = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (!g || !g.teams || !Array.isArray(g.plays) || (g.app && g.app !== APP_TAG)) continue;
      const fa = g.ui && g.ui.finalAt; // only set while a game is final
      if (!fa || now - fa > FAN_KEEP_MS) continue;
      if (squad && squadOfGame(g) && squadOfGame(g) !== squad) continue;
      if (!best || fa > best.finalAt) best = { file: f, finalAt: fa, g };
    } catch {}
  }
  if (best && (!prevFinalCache.val || prevFinalCache.val.file !== best.file)) fanCache = null;
  if (!best && prevFinalCache.val) fanCache = null;
  prevFinalCache = { at: now, val: best };
  return best;
}
// Which game the fan link shows:
//   live    the current game (it has started, or its pregame window has opened: 4 hours before its date & time)
//   prev    the game that just ended (final within 24 hours), until the next game's pregame window opens
//   upcoming  nothing to show yet: a "No game right now · Next game …" page
// With no date & time set for the next game, the last final stays until the first play (then live).
const PREGAME_MS = 4 * 3600 * 1000;
let lastFanMode = '';
function fanModeNow() {
  if (game.plays.length) return 'live';
  const st = Number(game.config.startAt) || 0;
  if (st && Date.now() >= st - PREGAME_MS) return 'live';
  if (prevFinal()) return 'prev';
  return st ? 'upcoming' : 'live';
}
function fanMode() { const m = fanModeNow(); if (m !== lastFanMode) { lastFanMode = m; fanCache = null; } return m; }
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function startText(withDay) {
  const st = Number(game.config.startAt) || 0; if (!st) return '';
  const o = { timeZone: game.config.startTz || undefined };
  try {
    const day = new Date(st).toLocaleDateString('en-US', Object.assign({ weekday: 'short', month: 'short', day: 'numeric' }, o));
    const time = new Date(st).toLocaleTimeString('en-US', Object.assign({ hour: 'numeric', minute: '2-digit' }, o));
    return withDay ? day + ' · ' + time : time;
  } catch { return new Date(st).toString(); }
}
// run fn as the game fans should see: the current game, or the one that just ended (see prevFinal)
function asFanGame(fn) { const pf = fanMode() === 'prev' ? prevFinal() : null; return pf ? withGame(Object.assign({}, pf.g, { ui: Object.assign({}, pf.g.ui) }), () => { game.ui.finalAt = pf.finalAt; return fn(); }) : fn(); }
function sendFanData(req, res) {
  const og = otherGames();
  const f = asFanGame(() => { fanData.og = og; try { return fanData(); } finally { fanData.og = null; } });
  const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', ETag: f.etag, 'X-Now': String(Date.now()), 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Now, ETag' };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
  res.writeHead(200, h); res.end(f.body);
}
// a small summary for the games home page (one link that lists every game): who's playing, score, period, clock
function sendFanSummary(res) {
  if (fanMode() === 'upcoming') {
    const T = game.teams, side = k => ({ name: T[k].name, abbr: T[k].abbr, color: T[k].color || '#333', score: 0, logo: fanLogo(k) });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ app: 'courtside', sport: 'basketball', squad: currentSquad(), upcoming: true, started: false, final: false, startAt: Number(game.config.startAt), startText: startText(true), away: side('away'), home: side('home'), ...otherGames() }));
  }
  const og = otherGames();
  return asFanGame(() => sendFanSummaryNow(res, og));
}
function sendFanSummaryNow(res, og) {
  const s = R.state, T = game.teams, c = game.ui.clock;
  const side = k => ({ name: T[k].name, abbr: T[k].abbr, color: T[k].color || '#333', score: s.score[k], logo: fanLogo(k) });
  const left = c.running ? Math.max(0, (c.at + c.left * 1000 - Date.now()) / 1000) : c.left;
  const out = { app: 'courtside', sport: 'basketball', squad: currentSquad(), startAt: Number(game.config.startAt) || null, startText: startText(true), started: game.plays.length > 0, final: !!s.final, finalAt: s.final ? game.ui.finalAt || null : null, period: s.final ? 'Final' : s.perText,
    clock: { left: Math.round(left * 10) / 10, running: !!c.running && !s.final }, away: side('away'), home: side('home') };
  Object.assign(out, og || {});
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(out));
}
function sendFanLogo(res, side) { return asFanGame(() => sendFanLogoNow(res, side)); }
function sendFanLogoNow(res, side) {
  const l = (side === 'home' || side === 'away') ? logoFor(side) : null;
  if (!l || !l.file || !fs.existsSync(l.file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(l.file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
  res.end(fs.readFileSync(l.file));
}
// ---------- the schedule: games set up ahead of time (a doubleheader: girls at 5:30, boys at 7:00)
// Each entry carries copies of both saved teams, boys/girls and the date & time. "Start" archives the game on
// (like Start new game) and loads the entry. The fan link and the games home page show the first one as Up next.
const SCHED_FILE = path.join(DATA, 'schedule.json');
function readSched() {
  const l = readJSON(SCHED_FILE, null), list = l && Array.isArray(l.games) ? l.games : [];
  // an entry more than 12 hours past its time was never started: drop it
  return list.filter(g => g && g.home && g.away && (!g.startAt || Date.now() - g.startAt < 12 * 3600e3)).sort((a, b) => (a.startAt || 9e15) - (b.startAt || 9e15));
}
function writeSched(list) { fs.writeFileSync(SCHED_FILE, JSON.stringify({ games: list }, null, 1)); fanCache = null; }
const schedTeam = t => { const c = cleanTeam(t || {}); return { label: c.label, name: c.name || c.label, abbr: c.abbr, short: c.short, color: c.color, color2: c.color2, logoUrl: c.logoUrl, roster: c.roster }; };
function schedText(g) {
  if (!g.startAt) return '';
  const o = { timeZone: g.startTz || undefined };
  try {
    const sameDay = new Date(g.startAt).toDateString() === new Date().toDateString();
    const time = new Date(g.startAt).toLocaleTimeString('en-US', Object.assign({ hour: 'numeric', minute: '2-digit' }, o));
    return sameDay ? time : new Date(g.startAt).toLocaleDateString('en-US', Object.assign({ weekday: 'short', month: 'short', day: 'numeric' }, o)) + ' · ' + time;
  } catch { return ''; }
}
const squadName = q => q === 'girls' ? 'Girls' : q === 'boys' ? 'Boys' : '';
// a logo on the fan link by team abbreviation, so a past or upcoming game's logos work too
function fanLogoAbbr(abbr) { const f = assetIndex.logos[cap(abbr)]; return f ? '/logo/t/' + encodeURIComponent(cap(abbr)) + '?v=' + encodeURIComponent(f) : ''; }
function fanLogo(side) { return fanLogoAbbr(game.teams[side].abbr) || (logoFor(side).url ? '/logo/' + side + '?v=' + encodeURIComponent(path.basename(logoFor(side).file)) : ''); }
// archive the game on (if anything was entered) to the games folder, or the shared folder when set
function archiveCurrent() {
  if (!game.plays.length) return '';
  const fname = (new Date().toISOString().slice(0, 10) + '_' + game.teams.away.abbr + '_at_' + game.teams.home.abbr + '_' + Date.now()).replace(/[^A-Za-z0-9_-]/g, '_') + '.json';
  const out = JSON.stringify(Object.assign({ app: APP_TAG }, game), null, 1);
  let saved = false;
  if (sharedDir()) { try { fs.writeFileSync(path.join(sharedDir(), fname), out); saved = true; } catch (e) { console.error('Shared games folder: ' + e.message + ' (saved on this computer instead)'); } }
  if (!saved) fs.writeFileSync(path.join(GAMES, fname), out);
  prevFinalCache.at = 0; earlierCache.at = 0;
  return fname;
}
// What fans see about other games tonight:
//   next     the first scheduled game (Up next), with its time
//   earlier  games that ended in the last 24 hours (archived), newest first, each with its own box score link (?g=)
const gameToken = f => crypto.createHash('sha1').update('courtside-fan|' + f).digest('hex').slice(0, 12);
let earlierCache = { at: 0, list: [] };
function earlierGames() {
  const now = Date.now();
  if (now - earlierCache.at < 30000) return earlierCache.list;
  const list = [];
  for (const [f, fp] of archiveFiles()) {
    try {
      if (now - fs.statSync(fp).mtimeMs > FAN_KEEP_MS + 3600e3) continue;
      const g = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (!g || !g.teams || !Array.isArray(g.plays) || (g.app && g.app !== APP_TAG)) continue;
      const fa = g.ui && g.ui.finalAt; if (!fa || now - fa > FAN_KEEP_MS) continue;
      list.push({ token: gameToken(f), file: f, finalAt: fa, g });
    } catch {}
  }
  list.sort((a, b) => b.finalAt - a.finalAt);
  if (JSON.stringify(list.map(x => x.token)) !== JSON.stringify(earlierCache.list.map(x => x.token))) fanCache = null;
  earlierCache = { at: now, list };
  return list;
}
function otherGames() {
  const showing = fanMode() === 'prev' && prevFinal() ? prevFinal().file : '';
  const earlier = earlierGames().filter(x => x.file !== showing).slice(0, 4).map(x => withGame(x.g, () => {
    const s = R.state, T = game.teams, side = k => ({ name: T[k].name, abbr: T[k].abbr, color: T[k].color || '#333', score: s.score[k], logo: fanLogoAbbr(T[k].abbr) });
    return { g: x.token, squad: squadOfGame(game), label: squadName(squadOfGame(game)), final: true, away: side('away'), home: side('home') };
  }));
  // while the last final is still up, the game loaded next (not started yet) is the one coming up
  const n = showing && game.config.startAt ? { squad: currentSquad(), startAt: Number(game.config.startAt), startTz: game.config.startTz, home: game.teams.home, away: game.teams.away } : readSched()[0];
  const side = t => ({ name: t.name, abbr: t.abbr, color: t.color || '#333', logo: fanLogoAbbr(t.abbr) });
  const next = n ? { squad: n.squad || '', label: squadName(n.squad), startAt: n.startAt || null, startText: schedText(n), away: side(n.away), home: side(n.home) } : null;
  return { next, earlier };
}
// The fan-only server: listens on this computer only (127.0.0.1); cloudflared connects to it and gives it a public address.
const FAN_HOME = PORT + 1; // the permanent address's Cloudflare route points here
let FAN_PORT = FAN_HOME; // moves to a free port if something else already uses it
// The fan link keeps the final box score up for a day after the game, then clears until the next game.
const FAN_KEEP_MS = 24 * 3600 * 1000;
function fanExpired() { return !!(R.state.final && game.ui.finalAt && Date.now() - game.ui.finalAt > FAN_KEEP_MS); }
const NO_GAME_PAGE = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>No game right now</title><style>html,body{margin:0;height:100%;background:#0b0f17;color:#eef2f8;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}main{min-height:100%;display:grid;place-items:center;text-align:center;padding:24px;box-sizing:border-box}h1{font-size:24px;margin:0 0 8px;letter-spacing:.02em}p{color:#8b97ab;margin:0}</style></head><body><main><div><h1>No game right now</h1><p>Check back at game time.</p></div></main></body></html>';
const FAN_FILES = { '/': 'fans.html', '/fans': 'fans.html', '/fonts/fonts.css': 'fonts/fonts.css', '/icons/fans-192.png': 'icons/booth-192.png', '/icons/fans-180.png': 'icons/booth-180.png' };
const fanServer = http.createServer((req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const qg = new URL(req.url, 'http://x').searchParams.get('g');
    if (p === '/fans.json' && qg) {
      // one of tonight's earlier games (final): its own box score, on the same page
      const x = earlierGames().find(e => e.token === qg);
      if (!x) { res.writeHead(410, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); return res.end('{"gone":true}'); }
      const sc = fanCache; fanCache = null;
      let f; try { f = withGame(Object.assign({}, x.g, { ui: Object.assign({}, x.g.ui) }), () => { game.ui.finalAt = x.finalAt; return fanData(); }); } finally { fanCache = sc; }
      const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', ETag: f.etag, 'X-Now': String(Date.now()), 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Now, ETag' };
      if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
      res.writeHead(200, h); return res.end(f.body);
    }
    if (p.startsWith('/logo/t/')) {
      const f = assetIndex.logos[cap(p.slice(8))], fp = f && path.join(ASSETS, 'logos', f);
      if (!fp || !fs.existsSync(fp)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
      return res.end(fs.readFileSync(fp));
    }
    if (fanMode() === 'upcoming') {
      if (p === '/fans.json') { res.writeHead(410, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); return res.end('{"gone":true}'); }
      if ((p === '/' || p === '/fans') && !qg) {
        const T = game.teams, next = `<p class="next">Next game: <b>${escHtml(T.away.name)} at ${escHtml(T.home.name)}</b><br>${escHtml(startText(true))}</p>`;
        const fin = otherGames().earlier.map(e => `<p class="next"><a href="./?g=${encodeURIComponent(e.g)}">Final${e.label ? ' · ' + escHtml(e.label) : ''}: ${escHtml(e.away.abbr)} ${e.away.score}, ${escHtml(e.home.abbr)} ${e.home.score} · Box score ›</a></p>`).join('');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' });
        return res.end(NO_GAME_PAGE.replace('<p>Check back at game time.</p>', '<p>Check back at game time.</p>' + next + fin).replace('</style>', '.next{margin-top:16px;color:#eef2f8;line-height:1.5}.next b{color:#fff}.next a{color:#ffb35c;text-decoration:none}</style>'));
      }
    }
    if (fanExpired()) {
      // the game ended more than a day ago: the box score comes down until the next game starts
      if (p === '/fans.json' || p === '/summary.json') { res.writeHead(410, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); return res.end('{"gone":true}'); }
      if ((p === '/' || p === '/fans') && !qg) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' }); return res.end(NO_GAME_PAGE); }
    }
    if (p === '/fans.json') return sendFanData(req, res);
    if (p === '/summary.json') return sendFanSummary(res);
    if (p.startsWith('/logo/')) return sendFanLogo(res, p.slice(6));
    let file = FAN_FILES[p];
    if (!file && /^\/fonts\/[a-z0-9-]+\.woff2$/.test(p)) file = p.slice(1);
    if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const fp = path.join(ROOT, 'public', file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=86400', 'X-Robots-Tag': 'noindex' });
    res.end(fs.readFileSync(fp));
  } catch (e) { res.writeHead(500); res.end(); }
});
const fan = require('./fanlink')({ dataDir: DATA, port: () => FAN_PORT, fixedPort: FAN_HOME, log: m => console.log(new Date().toLocaleTimeString(), m) });
fan.onChange(() => broadcast('state', payload()));

function addresses() {
  const list = [];
  for (const ifs of Object.values(os.networkInterfaces())) for (const i of ifs || []) if (i.family === 'IPv4' && !i.internal) list.push(`http://${i.address}:${PORT}`);
  return [`http://localhost:${PORT}`, ...list];
}

// ---------------------------------------------------------------- plays & clock actions
const STOPS = ['foul', 'timeout', 'media', 'held', 'endp'];
function addPlay(p) {
  if (p.cid) { const dup = game.plays.find(x => x.cid === p.cid); if (dup) return dup; }
  p.id = p.id || 'p' + nextId++;
  if (p.clock === undefined || p.clock === null || p.clock === '') p.clock = Math.round(clockLeft() * 10) / 10;
  game.plays.push(p);
  if (p.type === 'endp') { const tmp = E.replay(game); clockSet(E.periodLen(tmp.state.per, game.config), false); game.ui.info = ''; }
  else if (game.config.autoStop && game.ui.clock.running && (STOPS.includes(p.type) || (p.type === 'to' && !p.stl && p.kind !== 'bad' && p.kind !== 'lost'))) clockSet(clockLeft(), false);
  changed(`play: ${p.type}`);
  return p;
}
function clockAction(action, value) {
  const left = clockLeft();
  if (action === 'start') { if (!game.ui.clock.running && left > 0) clockSet(left, true); }
  else if (action === 'stop') clockSet(left, false);
  else if (action === 'toggle') clockSet(left, !game.ui.clock.running);
  else if (action === 'set') { const v = E.parseClock(value); if (v !== null) clockSet(v, false); }
  else if (action === 'adjust') clockSet(Math.max(0, left + Number(value || 0)), game.ui.clock.running);
  else if (action === 'reset') clockSet(E.periodLen(R.state.per, game.config), false);
  ensureClockTimer();
  changed(null);
  return `${E.fmtClock(clockLeft())} ${game.ui.clock.running ? '▶ running' : '■ stopped'}`;
}

// ---------------------------------------------------------------- featured / Stream Deck actions
function setFeatured(f, why) { if (f.mode !== 'clear') game.ui.lastFeatured = f; game.ui.featured = f; game.ui.featuredSeq = (game.ui.featuredSeq || 0) + 1; changed(why || 'featured'); return describeFeatured(); }
const BOARDS = ['off', 'team', 'season-team', 'leaders', 'linescore', 'lineups', 'shotchart', 'box-home', 'box-away', 'season-home', 'season-away'];
function setBoard(b) { game.ui.board = BOARDS.includes(b) ? b : 'off'; game.ui.boardSeq = (game.ui.boardSeq || 0) + 1; changed('board ' + game.ui.board); return game.ui.board === 'off' ? 'Board cleared' : 'Board: ' + game.ui.board; }
function describeFeatured() { const f = featuredData(); if (!f.show) return 'Graphic cleared'; return `${f.title || f.headline}: ${f.line}`.slice(0, 120); }
function featureLeader(side, cat) { const L = E.leaders(R, side)[cat]; if (!L) return null; return setFeatured({ mode: 'player', side, num: L.num, cat: cat === 'stl' || cat === 'blk' || cat === 'def' ? 'def' : cat === 'p3m' ? 'shoot' : 'line' }, `feature ${side} ${cat} leader`); }
// ---------------------------------------------------------------- booth requests
// The booth can ask for any graphic; it waits on the stats screen (or /sd/request) until someone loads it.
const LEADER_CAT = { pts: 'top scorer', reb: 'top rebounder', ast: 'assist leader', p3m: '3-point leader', def: 'steals + blocks leader' };
const BOARD_NAME = { 'season-home': 'Home season leaders board', 'season-away': 'Away season leaders board', team: 'Team stats board', 'season-team': 'Season team stats board', leaders: 'Game leaders board', linescore: 'Score by period board', lineups: 'On the floor board', shotchart: 'Shot chart board', 'box-home': 'Home box score board', 'box-away': 'Away box score board' };
const CAT_NAME = { line: 'tonight', shoot: 'shooting', def: 'defense', season: 'on the season', last: 'last game' };
function makeRequest(b) {
  const A = s => cap(game.teams[s].abbr);
  const side = b.side === 'away' ? 'away' : 'home';
  const type = b.type || (b.num !== undefined ? 'player' : '');
  const base = { id: 'r' + Date.now() + Math.random().toString(36).slice(2, 5), type, from: String(b.from || 'Booth').slice(0, 30), at: Date.now() };
  if (type === 'player') {
    if (b.num === undefined || b.num === '') return null;
    const r = rosterEntry(side, b.num), cat = CAT_NAME[b.cat] ? b.cat : 'line';
    return Object.assign(base, { side, num: String(b.num), cat, key: `p|${side}|${b.num}`, label: `${A(side)} #${E.dn(b.num)} ${r.name || ''}`.trim() + ` · ${CAT_NAME[cat]}` });
  }
  if (type === 'leader') { const cat = LEADER_CAT[b.cat] ? b.cat : 'pts'; return Object.assign(base, { side, cat, key: `l|${side}|${cat}`, label: `${A(side)} ${LEADER_CAT[cat]}` }); }
  if (type === 'team') return Object.assign(base, { key: 't', label: 'Team comparison lower third' });
  if (type === 'teamline') return Object.assign(base, { side, key: `tl|${side}`, label: `${A(side)} team line` });
  if (type === 'teamseason') return Object.assign(base, { side, key: `ts|${side}`, label: `${A(side)} season (team)` });
  if (type === 'board') { if (!BOARD_NAME[b.board]) return null; const label = /^(box|season)-(home|away)$/.test(b.board) ? `${A(b.board.split('-')[1])} ${b.board.startsWith('box') ? 'box score' : 'season leaders'} board` : BOARD_NAME[b.board]; return Object.assign(base, { board: b.board, key: `b|${b.board}`, label }); }
  if (type === 'text') {
    const title = String(b.title || '').slice(0, 60), line = String(b.line || '').slice(0, 120), headline = String(b.headline || '').slice(0, 40);
    if (!title && !line) return null;
    return Object.assign(base, { title, line, headline, key: 'x|' + title + '|' + line, label: `Text: ${title || line}`.slice(0, 70) });
  }
  return null;
}
function loadRequest(r) {
  const t = r.type || 'player';
  if (t === 'player') return setFeatured({ mode: 'player', side: r.side, num: r.num, cat: r.cat || 'line' }, 'load request');
  if (t === 'leader') return featureLeader(r.side, r.cat) || `No ${LEADER_CAT[r.cat] || 'leader'} yet`;
  if (t === 'team') return setFeatured({ mode: 'team' }, 'load request');
  if (t === 'teamline') return setFeatured({ mode: 'teamline', side: r.side }, 'load request');
  if (t === 'teamseason') return setFeatured({ mode: 'teamseason', side: r.side }, 'load request');
  if (t === 'board') return setBoard(r.board);
  if (t === 'text') return setFeatured({ mode: 'text', title: r.title, headline: r.headline || '', line: r.line, line2: '' }, 'load request');
  return 'Unknown request';
}
function rotationList() {
  const out = [];
  for (const side of [sideOf('offense'), sideOf('defense')]) { const L = E.leaders(R, side); for (const cat of ['pts', 'reb', 'ast']) if (L[cat] && !out.some(x => x.side === side && x.num === L[cat].num)) out.push({ mode: 'player', side, num: L[cat].num, cat: 'line' }); }
  out.push({ mode: 'team' });
  return out;
}
function streamDeck(cmd, q) {
  const [a, b] = cmd.split('/').filter(Boolean);
  const team = q.get('team');
  switch (a) {
    case 'status': return `${game.teams.away.abbr} ${R.state.score.away} - ${game.teams.home.abbr} ${R.state.score.home} | ${R.state.perText} ${E.fmtClock(clockLeft())}`;
    case 'clock': return clockAction(b || q.get('do') || 'toggle', q.get('value') || q.get('to') || q.get('by'));
    case 'feature': {
      switch (b) {
        case 'last': { const lf = R.lastFeatured; if (!lf) return 'No player yet'; return setFeatured({ mode: 'player', side: lf.side, num: lf.num, cat: q.get('cat') || 'line' }, 'feature last'); }
        case 'scorer': return featureLeader(sideOf(team || 'home'), 'pts') || 'No points yet';
        case 'rebounder': return featureLeader(sideOf(team || 'home'), 'reb') || 'No rebounds yet';
        case 'assists': return featureLeader(sideOf(team || 'home'), 'ast') || 'No assists yet';
        case 'shooter': return featureLeader(sideOf(team || 'home'), 'p3m') || 'No threes yet';
        case 'defender': return featureLeader(sideOf(team || 'home'), 'def') || 'No steals or blocks yet';
        case 'leader': return featureLeader(sideOf(team || 'home'), q.get('cat') || 'pts') || 'No leader yet';
        case 'player': {
          const n = q.get('num') || q.get('number'); if (!n) return 'num= required';
          const sd = sideOf(team || 'home');
          return setFeatured({ mode: 'player', side: sd, num: String(n).includes('~') ? String(n) : resolveNum(sd, n), cat: q.get('cat') || 'line' }, 'feature player');
        }
        case 'team': return team ? setFeatured({ mode: 'teamline', side: sideOf(team) }, 'feature team line') : setFeatured({ mode: 'team' }, 'feature team');
        case 'teamseason': case 'season': return setFeatured({ mode: 'teamseason', side: sideOf(team || 'home') }, 'feature team season');
        case 'text': return setFeatured({ mode: 'text', title: q.get('title') || '', headline: q.get('headline') || '', line: q.get('line') || '', line2: q.get('line2') || '' }, 'feature text');
        case 'next': { const list = rotationList(); game.ui.rotation = ((game.ui.rotation || 0) + 1) % list.length; return setFeatured(list[game.ui.rotation], 'feature next'); }
        case 'clear': case 'off': return setFeatured({ mode: 'clear' }, 'feature clear');
        default: return 'Unknown feature';
      }
    }
    case 'board': return setBoard(b || q.get('type') || 'off');
    case 'lower': {
      if (b === 'out' || b === 'off') return setFeatured({ mode: 'clear' }, 'lower out');
      if (b === 'in' || b === 'retake') { const f = game.ui.lastFeatured; return f ? setFeatured(f, 'lower retake') : 'Nothing to retake'; }
      return 'Use /sd/lower/out or /sd/lower/in';
    }
    case 'request': { const r = (game.ui.requests || [])[0]; if (!r) return 'No announcer requests'; game.ui.requests.shift(); return loadRequest(r); }
    case 'undo': { const last = R.log[R.log.length - 1]; const p = game.plays.pop(); changed('undo'); return p ? `Undid: ${last ? last.desc : p.type}` : 'Nothing to undo'; }
    case 'timeout': { addPlay({ type: 'timeout', side: sideOf(team || 'home'), kind: q.get('kind') === '30' ? '30' : 'full' }); return R.log[R.log.length - 1].desc; }
    case 'endp': case 'period': { addPlay({ type: 'endp' }); return R.log[R.log.length - 1].desc; }
    case 'media': { addPlay({ type: 'media' }); return 'Media timeout (clock stopped)'; }
    case 'held': case 'jump': { addPlay({ type: 'held' }); return R.log[R.log.length - 1].desc; }
    case 'info': { game.ui.info = (q.get('text') || '').toUpperCase().slice(0, 24); changed('info'); return game.ui.info ? 'Info: ' + game.ui.info : 'Info cleared'; }
    case 'uno': {
      if (b === 'show' || b === 'hide') { uno.showHide(q.get('overlay') || q.get('name') || '', b === 'show'); return `UNO ${b}: ${q.get('overlay') || 'first overlay'}`; }
      uno.sync(true); return 'UNO: sending everything again';
    }
    case 'export': { writeOutputs(); fs.writeFileSync(path.join(OUT, 'boxscore.txt'), boxScore()); return 'Exported to output folder'; }
    default: return 'Unknown command';
  }
}

// ---------------------------------------------------------------- HTTP
const MIME = { '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.webmanifest': 'application/manifest+json' };
function send(res, code, body, type = 'application/json') { res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); }
function body(req) { return new Promise(resolve => { let d = ''; req.on('data', c => (d += c)); req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } }); }); }
const isLocal = req => /^(::1|127\.|::ffff:127\.)/.test(String(req.socket.remoteAddress || ''));

// ---------- access PIN (Setup › Access PIN). The Courtside computer itself is always trusted; other devices
// (the iPads, another computer) unlock once with the PIN and are remembered by a cookie. Stored hashed in security.json.
const crypto = require('crypto');
const SEC_FILE = path.join(DATA, 'security.json');
let sec = (() => { try { return JSON.parse(fs.readFileSync(SEC_FILE, 'utf8')); } catch { return {}; } })();
sec.sessions = Array.isArray(sec.sessions) ? sec.sessions : [];
const saveSec = () => { try { fs.writeFileSync(SEC_FILE, JSON.stringify(sec, null, 1), { mode: 0o600 }); } catch (e) { console.error('could not save security.json:', e.message); } };
const pinOn = () => !!sec.pinHash;
const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');
const sessionOf = req => { const m = String(req.headers.cookie || '').match(/(?:^|;\s*)cs_auth=([a-f0-9]{64})/); return m ? m[1] : ''; };
const authed = req => { const t = sessionOf(req); return !!t && sec.sessions.includes(t); };
const trusted = req => !pinOn() || isLocal(req) || authed(req);
const tries = new Map(); // ip -> { n, until }: five wrong PINs and that device waits a minute
function newSession(res) {
  const t = crypto.randomBytes(32).toString('hex');
  sec.sessions = [...sec.sessions.slice(-49), t]; saveSec();
  res.setHeader('Set-Cookie', `cs_auth=${t}; Path=/; Max-Age=31536000; SameSite=Strict; HttpOnly`);
}
// a request another website made the browser send (not typed in the address bar, not from a Courtside page, not a Stream Deck)
const crossSite = req => {
  const sfs = req.headers['sec-fetch-site'];
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return true;
  const o = req.headers.origin;
  if (o && o !== 'null') { try { return new URL(o).host !== req.headers.host; } catch { return true; } }
  return false;
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = decodeURIComponent(u.pathname);
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE', 'Access-Control-Allow-Headers': 'Content-Type' }); return res.end(); }
    const writes = p.startsWith('/sd/') || (p.startsWith('/api/') && req.method !== 'GET' && req.method !== 'HEAD');
    if (writes && crossSite(req)) return send(res, 403, { error: 'Blocked: that request came from another website' });
    if (p === '/api/auth') return send(res, 200, { required: pinOn(), ok: trusted(req), local: isLocal(req), deckKey: pinOn() && trusted(req) ? sec.deckKey : undefined });
    if (p === '/api/unlock' && req.method === 'POST') {
      const ip = String(req.socket.remoteAddress || ''), t = tries.get(ip) || { n: 0, until: 0 };
      if (Date.now() < t.until) return send(res, 429, { ok: false, error: `Too many tries. Wait ${Math.ceil((t.until - Date.now()) / 1000)} seconds.` });
      const b = await body(req);
      if (!pinOn()) return send(res, 200, { ok: true });
      const good = crypto.timingSafeEqual(Buffer.from(hashPin(String(b.pin || ''), sec.salt), 'hex'), Buffer.from(sec.pinHash, 'hex'));
      if (!good) { t.n++; if (t.n >= 5) { t.n = 0; t.until = Date.now() + 60000; } tries.set(ip, t); return send(res, 401, { ok: false, error: 'Wrong PIN' }); }
      tries.delete(ip); newSession(res); return send(res, 200, { ok: true });
    }
    if (p === '/api/pin' && req.method === 'POST') {
      if (!trusted(req)) return send(res, 401, { locked: true, error: 'Enter the Courtside PIN' });
      const b = await body(req), pin = String(b.pin ?? '').trim();
      if (!pin) { sec = { sessions: [] }; saveSec(); return send(res, 200, { ok: true, required: false }); }
      if (!/^\d{4,8}$/.test(pin)) return send(res, 200, { ok: false, error: 'Use 4 to 8 digits' });
      sec.salt = crypto.randomBytes(16).toString('hex'); sec.pinHash = hashPin(pin, sec.salt);
      sec.deckKey = crypto.randomBytes(12).toString('hex'); sec.sessions = []; // every other device enters the new PIN
      if (!isLocal(req)) newSession(res); else saveSec();
      return send(res, 200, { ok: true, required: true });
    }
    if (writes && !trusted(req) && !(p.startsWith('/sd/') && u.searchParams.get('key') === sec.deckKey)) {
      return p.startsWith('/sd/') ? send(res, 401, 'Locked: this Stream Deck button needs the key from the Stream Deck page (Courtside › Stream Deck)', 'text/plain; charset=utf-8')
        : send(res, 401, { locked: true, error: 'Enter the Courtside PIN' });
    }
    if (p === '/api/uno' && req.method === 'GET' && !trusted(req)) return send(res, 401, { locked: true, error: 'Enter the Courtside PIN' }); // holds the UNO control link
    if (p.startsWith('/sd/')) return send(res, 200, streamDeck(p.slice(4), u.searchParams), 'text/plain; charset=utf-8');
    if (p === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
      res.write(`event: state\ndata: ${JSON.stringify(payload())}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (p === '/api/state') return send(res, 200, payload());
    if (p === '/api/print') {
      if (!u.searchParams.get('game')) return send(res, 200, printData());
      const g = readPastGame(u.searchParams.get('game'));
      return g ? send(res, 200, withGame(g, printData)) : send(res, 404, { error: 'That game file was not found' });
    }
    if (p === '/api/pastgames') return send(res, 200, pastGames());
    if (p === '/api/season/squad' && req.method === 'POST') {
      const b = await body(req), f = pastGameFile(b.file) ? path.basename(b.file) : null;
      if (!f) return send(res, 404, { error: 'That game file was not found' });
      refreshSeason(); seasonCfg.squad = Object.assign({}, seasonCfg.squad); if (['girls', 'boys'].includes(b.squad)) seasonCfg.squad[f] = b.squad; else delete seasonCfg.squad[f];
      saveSeason(); changed('season girls/boys'); return send(res, 200, { ok: true });
    }
    if (p === '/api/season/count' && req.method === 'POST') {
      // tick / untick a past game for season stats (a scrimmage, say)
      const b = await body(req), f = pastGameFile(b.file) ? path.basename(b.file) : null;
      if (!f) return send(res, 404, { error: 'That game file was not found' });
      refreshSeason(); seasonCfg.excluded = seasonCfg.excluded.filter(x => x !== f); if (!b.counts) seasonCfg.excluded.push(f);
      saveSeason(); changed('season games'); return send(res, 200, { ok: true });
    }
    if (p === '/export/pastgame') {
      const fp = pastGameFile(u.searchParams.get('game'));
      if (!fp) return send(res, 404, 'not found', 'text/plain');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${path.basename(fp).replace(/"/g, '')}"` }); return res.end(fs.readFileSync(fp));
    }
    if (p === '/export/pastgame.csv') {
      const g = readPastGame(u.searchParams.get('game'));
      if (!g) return send(res, 404, 'not found', 'text/plain');
      const csv = withGame(g, () => ({ name: `${game.teams.away.abbr}_at_${game.teams.home.abbr}_boxscore.csv`, body: boxScoreCSV() }));
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${csv.name.replace(/"/g, '')}"` }); return res.end(csv.body);
    }
    if (p === '/fans.json') return sendFanData(req, res);
    if (p.startsWith('/logo/')) return sendFanLogo(res, p.slice(6));
    if (p === '/api/fanlink' && req.method === 'GET') return send(res, 200, fan.status);
    if (p === '/api/fanlink' && req.method === 'POST') { const b = await body(req); return send(res, 200, fan.turn(!!b.on)); }
    if (p === '/api/fanlink/permanent' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'Set the permanent address on the Courtside computer itself' });
      const b = await body(req), r = fan.setPermanent(b.token, b.address); return send(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/uno' && req.method === 'GET') return send(res, 200, { config: uno.config, status: uno.status, sources: UNO_SOURCES, values: unoValues(), imageBase: imageBase(), imageBases: [...lanAddresses(), `http://localhost:${PORT}`] });
    if (p === '/api/uno/connect' && req.method === 'POST') { const b = await body(req); try { return send(res, 200, { ok: true, config: await uno.connect(b.url, b.team1) }); } catch (e) { return send(res, 200, { ok: false, error: e.message }); } }
    if (p === '/api/uno/save' && req.method === 'POST') { const b = await body(req); uno.setConfig(b); return send(res, 200, { ok: true }); }
    if (p === '/api/uno/sync' && req.method === 'POST') { await uno.sync(true); return send(res, 200, { ok: uno.status.ok, status: uno.status }); }
    if (p === '/api/clock' && req.method === 'POST') { const b = await body(req); return send(res, 200, { ok: true, text: clockAction(b.action, b.value) }); }
    if (p === '/api/play' && req.method === 'POST') { const b = await body(req); const pl = addPlay(b.play || b); return send(res, 200, { ok: true, id: pl.id, desc: (R.log.find(l => l.id === pl.id) || {}).desc }); }
    if (p.startsWith('/api/play/')) {
      const id = p.split('/')[3];
      let idx = game.plays.findIndex(x => String(x.id) === id || (x.cid && x.cid === id));
      if (idx < 0) return send(res, 404, { error: 'not found' });
      if (req.method === 'PUT') {
        const b = await body(req), oldClock = game.plays[idx].clock;
        game.plays[idx] = Object.assign(b.play || b, { id: game.plays[idx].id });
        // a new time on a play moves it to its place in that period (a sub entered late, say), so the play-by-play
        // reads in order and minutes / plus-minus count from the right moment
        const nc = game.plays[idx].clock;
        if (typeof nc === 'number' && nc !== oldClock && game.plays[idx].type !== 'endp') {
          const pl = game.plays[idx];
          let start = idx; while (start > 0 && game.plays[start - 1].type !== 'endp') start--;
          let end = idx; while (end < game.plays.length - 1 && game.plays[end + 1].type !== 'endp') end++;
          game.plays.splice(idx, 1); end--;
          let at = start;
          while (at <= end && !(typeof game.plays[at].clock === 'number' && game.plays[at].clock < nc)) at++;
          game.plays.splice(at, 0, pl); idx = at;
        }
        // the play editor can also set the rebound that follows a missed shot or free throw (the next play, when it's a rebound)
        if (b.rebound !== undefined && ['shot', 'ft'].includes(game.plays[idx].type)) {
          const nx = game.plays[idx + 1], has = nx && nx.type === 'reb', rb = b.rebound;
          if (!rb || game.plays[idx].made) { if (has && !rb) game.plays.splice(idx + 1, 1); }
          else if (has) Object.assign(nx, { side: rb.side, p: rb.p || '', kind: '' });
          else game.plays.splice(idx + 1, 0, { type: 'reb', side: rb.side, p: rb.p || '', clock: game.plays[idx].clock, id: 'p' + nextId++ });
        }
        changed('edit play'); return send(res, 200, { ok: true });
      }
      if (req.method === 'PATCH' || (req.method === 'POST' && u.searchParams.get('merge'))) { const b = await body(req); Object.assign(game.plays[idx], b.play || b, { id: game.plays[idx].id }); changed('update play'); return send(res, 200, { ok: true }); }
      if (req.method === 'DELETE') { game.plays.splice(idx, 1); changed('delete play'); return send(res, 200, { ok: true }); }
      if (req.method === 'POST') { const b = await body(req); const pl = Object.assign(b.play || b, { id: 'p' + nextId++ }); game.plays.splice(idx, 0, pl); changed('insert play'); return send(res, 200, { ok: true, id: pl.id }); }
    }
    if (p === '/api/checkupdate') { if (Date.now() - lastAsk > 60000) { lastAsk = Date.now(); await checkLatestNow(); } return send(res, 200, { current: VERSION, latest: latestVersion }); }
    if (p === '/api/update-now' && req.method === 'POST') {
      if (!LAUNCHER || !isLocal(req)) return send(res, 403, { error: 'Only the broadcast computer can update ' + APP });
      const cp = require('child_process');
      const userApp = process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Courtside Stat Desk', 'app') : path.join(os.homedir(), 'Library', 'Application Support', 'Courtside Stat Desk', 'app');
      const resFile = path.join(DATA, 'update_result.txt');
      try { fs.rmSync(resFile, { force: true }); } catch {}
      cp.execFile(process.execPath, [path.join(ROOT, 'update.js'), ROOT, userApp, resFile], { timeout: 90000 }, (err, stdout, stderr) => {
        let dir = ''; try { dir = fs.readFileSync(resFile, 'utf8').trim(); } catch {}
        if (!dir || !fs.existsSync(path.join(dir, 'server.js'))) return send(res, 500, { error: 'Update failed: ' + String(stderr || err || '').slice(-300) });
        const newV = String((readJSON(path.join(dir, 'version.json'), {}) || {}).version || '');
        if (!newV || newV === VERSION) return send(res, 200, { ok: false, message: 'Already on the newest version (' + VERSION + ')' });
        send(res, 200, { ok: true, version: newV });
        try { save(); } catch {}
        let started = false;
        const start = () => { if (started) return; started = true; const child = cp.spawn(process.execPath, ['server.js'], { cwd: dir, env: process.env, detached: true, stdio: 'ignore', windowsHide: true }); child.unref(); setTimeout(() => process.exit(0), 300); };
        setTimeout(() => { for (const c of clients) { try { c.end(); } catch {} } clients.clear(); server.close(start); if (server.closeAllConnections) server.closeAllConnections(); try { fanServer.close(); if (fanServer.closeAllConnections) fanServer.closeAllConnections(); } catch {} setTimeout(start, 2000); }, 300);
      });
      return;
    }
    if (p === '/api/quit' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'Only the broadcast computer can quit ' + APP });
      send(res, 200, { ok: true }); try { save(); } catch {} console.log('Quit from the app'); setTimeout(() => process.exit(0), 300); return;
    }
    if (p === '/api/undo' && req.method === 'POST') {
      // with an id: undo exactly the play the person saw, even if another device added one since
      const b = await body(req).catch(() => ({}));
      if (b && b.id) { const idx = game.plays.findIndex(x => String(x.id) === String(b.id)); if (idx < 0) return send(res, 409, { error: 'That play was already removed' }); game.plays.splice(idx, 1); }
      else game.plays.pop();
      changed('undo'); return send(res, 200, { ok: true });
    }
    if (p === '/api/feature' && req.method === 'POST') { const b = await body(req); return send(res, 200, { ok: true, text: setFeatured(b, 'feature (app)') }); }
    if (p === '/api/board' && req.method === 'POST') { const b = await body(req); return send(res, 200, { ok: true, text: setBoard(b.board) }); }
    if (p === '/api/info' && req.method === 'POST') { const b = await body(req); game.ui.info = String(b.text || '').toUpperCase().slice(0, 24); changed('info'); return send(res, 200, { ok: true }); }
    if (p === '/api/request' && req.method === 'POST') {
      const b = await body(req);
      const r = makeRequest(b);
      if (!r) return send(res, 400, { error: 'Unknown graphic' });
      game.ui.requests = (game.ui.requests || []).filter(x => x.key !== r.key);
      game.ui.requests.push(r);
      game.ui.requests = game.ui.requests.slice(-12);
      changed('announcer request');
      return send(res, 200, { ok: true, label: r.label });
    }
    if (p.startsWith('/api/request/') && (req.method === 'DELETE' || req.method === 'POST')) {
      const id = p.split('/')[3];
      const r = (game.ui.requests || []).find(x => x.id === id);
      game.ui.requests = (game.ui.requests || []).filter(x => x.id !== id);
      if (r && req.method === 'POST') return send(res, 200, { ok: true, text: loadRequest(r) });
      changed('dismiss request');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/playernote' && req.method === 'POST') {
      const b = await body(req);
      const side = b.side === 'away' ? 'away' : 'home';
      const ros = game.teams[side].roster || (game.teams[side].roster = []);
      let r = ros.find(x => E.pidOf(x) === String(b.num));
      if (!r) { r = { num: E.dn(b.num), id: String(b.num), name: '', pos: '' }; ros.push(r); }
      r.note = String(b.note || '');
      changed('player note');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/notes' && req.method === 'POST') { const b = await body(req); game.ui.notes = Object.assign(game.ui.notes || {}, b); changed('notes'); return send(res, 200, { ok: true }); }
    if (p === '/api/library' && req.method === 'GET') return send(res, 200, readLib());
    if (p === '/api/library/import' && req.method === 'POST') {
      const b = await body(req); const list = Array.isArray(b.teams) ? b.teams : Array.isArray(b) ? b : [];
      if (!list.length) return send(res, 400, { error: 'No teams in that file' });
      const lib = readLib(); let added = 0, updated = 0;
      for (const t of list.map(cleanTeam)) { const i = lib.teams.findIndex(x => x.key === t.key); if (i >= 0) { lib.teams[i] = t; updated++; } else { lib.teams.push(t); added++; } }
      writeLib(lib); return send(res, 200, { ok: true, added, updated, teams: lib.teams });
    }
    if (p === '/api/library/save' && req.method === 'POST') { const b = await body(req); const t = cleanTeam(b.team || {}); const lib = readLib(); const i = lib.teams.findIndex(x => x.key === t.key); if (i >= 0) lib.teams[i] = t; else lib.teams.push(t); writeLib(lib); return send(res, 200, { ok: true, key: t.key, teams: lib.teams }); }
    if (p === '/api/library/delete' && req.method === 'POST') { const b = await body(req); const lib = readLib(); lib.teams = lib.teams.filter(x => x.key !== b.key); writeLib(lib); return send(res, 200, { ok: true, teams: lib.teams }); }
    if (p === '/export/teams.json') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="courtside-teams.json"' }); return res.end(JSON.stringify(readLib(), null, 1)); }
    if (p === '/api/logo/fetch' && req.method === 'POST') { const b = await body(req); try { const f = await fetchLogo(b.abbr, b.url); changed('logo'); return send(res, 200, { ok: true, file: f }); } catch (e) { return send(res, 200, { ok: false, error: e.message }); } }
    if (p === '/api/setup' && req.method === 'POST') {
      const b = await body(req);
      if (b.teams) for (const side of ['home', 'away']) { const old = JSON.parse(JSON.stringify(game.teams[side])); game.teams[side] = Object.assign(game.teams[side], b.teams[side] || {}); E.assignIds(game.teams[side], old); }
      if (b.config) {
        const oldLen = game.config.plen;
        game.config = Object.assign(game.config, b.config);
        // a fresh game with the clock untouched follows a new period length
        if (!game.plays.length && !game.ui.clock.running && Math.abs(game.ui.clock.left - oldLen * 60) < 0.5) clockSet(game.config.plen * 60, false);
      }
      scanAssets();
      const logoMsgs = [];
      for (const side of ['home', 'away']) { const t = game.teams[side]; if (t.logoUrl && !assetIndex.logos[cap(t.abbr)]) { try { await fetchLogo(t.abbr, t.logoUrl); logoMsgs.push(`${t.abbr} logo downloaded`); } catch (e) { logoMsgs.push(`${t.abbr} logo: ${e.message}`); } } }
      changed('setup');
      return send(res, 200, { ok: true, logos: logoMsgs });
    }
    if (p === '/api/newgame' && req.method === 'POST') {
      const b = await body(req);
      archiveCurrent();
      const keepTeams = b.keepTeams !== false ? JSON.parse(JSON.stringify(game.teams)) : null;
      const keepCfg = Object.assign({}, game.config);
      game = defaultGame();
      if (keepTeams) game.teams = keepTeams;
      game.config = Object.assign(game.config, keepCfg, b.config || {});
      if (!(b.config && 'startAt' in b.config)) game.config.startAt = null; // the date and time belong to one game
      clockSet(game.config.plen * 60, false);
      nextId = 1;
      changed('new game');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/schedule' && req.method === 'GET') return send(res, 200, { games: readSched().map(g => Object.assign({}, g, { when: schedText(g) })) });
    if (p === '/api/schedule/add' && req.method === 'POST') {
      const b = await body(req);
      if (!b.home || !b.away || !(b.home.name || b.home.abbr) || !(b.away.name || b.away.abbr)) return send(res, 400, { error: 'Pick both teams' });
      const list = readSched();
      list.push({ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), startAt: Number(b.startAt) || null, startTz: b.startTz || '', squad: ['girls', 'boys'].includes(b.squad) ? b.squad : '', ourTeam: b.ourTeam === 'away' ? 'away' : 'home', home: schedTeam(b.home), away: schedTeam(b.away) });
      writeSched(list.sort((x, y) => (x.startAt || 9e15) - (y.startAt || 9e15))); changed('schedule');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/schedule/delete' && req.method === 'POST') { const b = await body(req); writeSched(readSched().filter(g => g.id !== b.id)); changed('schedule'); return send(res, 200, { ok: true }); }
    if (p === '/api/schedule/start' && req.method === 'POST') {
      // archive the game on and load a scheduled one: its teams, boys/girls and date & time; the rules stay
      const b = await body(req), list = readSched(), g = list.find(x => x.id === b.id);
      if (!g) return send(res, 404, { error: 'That game is no longer on the schedule' });
      archiveCurrent();
      const keepCfg = Object.assign({}, game.config);
      game = defaultGame();
      game.config = Object.assign(game.config, keepCfg, { squad: g.squad || '', startAt: g.startAt || null, startTz: g.startTz || '', ourTeam: g.ourTeam || keepCfg.ourTeam || 'home' });
      for (const side of ['home', 'away']) { game.teams[side] = Object.assign(game.teams[side], JSON.parse(JSON.stringify(g[side]))); E.assignIds(game.teams[side]); }
      clockSet(game.config.plen * 60, false);
      nextId = 1;
      writeSched(list.filter(x => x.id !== g.id));
      scanAssets();
      const logoMsgs = [];
      for (const side of ['home', 'away']) { const t = game.teams[side]; if (t.logoUrl && !assetIndex.logos[cap(t.abbr)]) { try { await fetchLogo(t.abbr, t.logoUrl); } catch (e) { logoMsgs.push(`${t.abbr} logo: ${e.message}`); } } }
      changed('scheduled game');
      return send(res, 200, { ok: true, logos: logoMsgs });
    }
    if (p === '/api/import' && req.method === 'POST') { const b = await body(req); if (b.plays && b.teams) { game = Object.assign(defaultGame(), b); game.config = Object.assign({}, DEFAULT_CONFIG, game.config || {}); game.ui = Object.assign(DEFAULT_UI(), game.ui || {}); game.ui.clock.running = false; for (const side of ['home', 'away']) E.assignIds(game.teams[side]); nextId = game.plays.length + 1000; changed('import'); return send(res, 200, { ok: true }); } return send(res, 400, { error: 'not a Courtside game file' }); }
    if (p === '/api/games') return send(res, 200, [...archiveFiles().keys()]);
    if (p === '/api/shared' && req.method === 'GET') return send(res, 200, { dir: sharedCfg.dir, ok: !!sharedDir(), missing: !!sharedCfg.dir && !sharedDir(), suggestions: isLocal(req) ? cloudFolders() : [], local: localArchives().filter(f => !sharedDir() || !fs.existsSync(path.join(sharedDir(), f))).length, here: isLocal(req) });
    if (p === '/api/shared' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'Set the shared folder on the Courtside computer itself' });
      const local = readJSON(path.join(DATA, 'season.json'), {}).excluded || [];
      const r = setSharedDir((await body(req)).dir);
      if (r.ok) { refreshSeason(); if (sharedDir() && local.length) { seasonCfg.excluded = [...new Set([...seasonCfg.excluded, ...local])]; saveSeason(); } changed('shared games folder'); } // keep this computer's unticked games unticked
      return send(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/shared/copy' && req.method === 'POST') {
      if (!isLocal(req) || !sharedDir()) return send(res, 400, { error: 'No shared folder set' });
      let n = 0; for (const f of localArchives()) { const to = path.join(sharedDir(), f); if (!fs.existsSync(to)) { try { fs.copyFileSync(path.join(GAMES, f), to); n++; } catch {} } }
      changed('copied games to shared folder'); return send(res, 200, { ok: true, copied: n });
    }
    if (p === '/export/boxscore.txt') return send(res, 200, boxScore(), 'text/plain; charset=utf-8');
    if (p === '/export/boxscore.csv') { res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${game.teams.away.abbr}_at_${game.teams.home.abbr}_boxscore.csv"` }); return res.end(boxScoreCSV()); }
    if (p === '/export/game.json') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${game.teams.away.abbr}_at_${game.teams.home.abbr}.courtside.json"` }); return res.end(JSON.stringify(game, null, 1)); }
    if (p.startsWith('/data/')) {
      const f = path.join(OUT, path.basename(p));
      if (!fs.existsSync(f)) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'application/octet-stream');
    }
    if (p.startsWith('/assets/')) {
      const fp = path.join(ASSETS, path.normalize(p.slice(8)).replace(/^(\.\.[/\\])+/, ''));
      if (fp.startsWith(ASSETS) && fs.existsSync(fp) && fs.statSync(fp).isFile()) return send(res, 200, fs.readFileSync(fp), MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream');
      return send(res, 404, 'not found', 'text/plain');
    }
    const PAGES = { '/': '/index.html', '/uno': '/uno.html', '/deck': '/deck.html', '/announcer': '/announcer.html', '/booth': '/announcer.html', '/gfx': '/gfx.html', '/fans': '/fans.html', '/print': '/print.html' };
    const file = PAGES[p] || p;
    const fp = path.join(ROOT, 'public', path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
    if (fp.startsWith(path.join(ROOT, 'public')) && fs.existsSync(fp) && fs.statSync(fp).isFile()) return send(res, 200, fs.readFileSync(fp), MIME[path.extname(fp)] || 'application/octet-stream');
    send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    console.error(e);
    send(res, 500, { error: e.message });
  }
});

if (require.main === module) {
  checkLatestNow = async () => {
    for (const [url, headers] of [[`https://api.github.com/repos/${REPO}/contents/app/version.json?ref=main`, { Accept: 'application/vnd.github.raw', 'User-Agent': 'CourtsideStatDesk' }],
                                  [`https://raw.githubusercontent.com/${REPO}/main/app/version.json`, { 'Cache-Control': 'no-cache' }]]) {
      try { const r = await fetch(url, { signal: AbortSignal.timeout(5000), headers }); if (!r.ok) continue; const v = String((await r.json()).version || ''); if (v) { if (v !== latestVersion) { latestVersion = v; broadcast('state', payload()); } return; } } catch {}
    }
  };
  setTimeout(checkLatestNow, 1500).unref(); setInterval(checkLatestNow, 5 * 60 * 1000).unref();
  game.ui.clock.running = false; // never resume a running clock after a restart
  game.ui.clock.left = Math.max(0, game.ui.clock.left);
  ensureClockTimer();
  let listenTries = 0;
  server.on('error', e => { if (e.code === 'EADDRINUSE' && listenTries++ < 40) setTimeout(() => server.listen(PORT, '0.0.0.0'), 250); else { console.error(e.message); process.exit(1); } });
  // The fan page server. Right after an in-app update the old copy may still hold the port for a moment, so retry,
  // and if the port stays busy (another program), use any free port: the tunnel follows FAN_PORT.
  let fanTries = 0;
  fanServer.on('error', e => {
    if (e.code === 'EADDRINUSE' && fanTries++ < 40) return setTimeout(() => fanServer.listen(FAN_PORT, '127.0.0.1'), 250);
    if (e.code === 'EADDRINUSE' && FAN_PORT !== 0) { console.error('Fan page server: port ' + FAN_PORT + ' is busy, using another one'); FAN_PORT = 0; fanTries = 0; return fanServer.listen(0, '127.0.0.1'); }
    console.error('Fan page server: ' + e.message);
  });
  // On another port, the permanent fan address (wired to FAN_HOME in Cloudflare) gives fans "Bad gateway",
  // so every 5 seconds check whether our own port is free again and move back to it.
  let backTimer = null;
  const tryBack = () => {
    const probe = require('net').createServer();
    probe.once('error', () => {});
    probe.listen(FAN_HOME, '127.0.0.1', () => probe.close(() => {
      if (FAN_PORT === FAN_HOME) return;
      console.log('   Fan page server: port ' + FAN_HOME + ' is free again, moving back');
      fanServer.close(); if (fanServer.closeAllConnections) fanServer.closeAllConnections();
      FAN_PORT = FAN_HOME; fanTries = 0; fanServer.listen(FAN_HOME, '127.0.0.1');
    }));
  };
  fanServer.on('listening', () => {
    FAN_PORT = fanServer.address().port; console.log('   Fan page server on 127.0.0.1:' + FAN_PORT);
    clearInterval(backTimer); if (FAN_PORT !== FAN_HOME) { backTimer = setInterval(tryBack, 5000); backTimer.unref(); }
    fan.resume();
  });
  fanServer.listen(FAN_PORT, '127.0.0.1');
  server.listen(PORT, '0.0.0.0', () => {
    writeOutputs();
    if (VERSION) console.log('\n  ' + APP + ' ' + VERSION + (updatedFrom ? ' (updated from ' + updatedFrom + ')' : ''));
    console.log('\n  ' + APP + ' is running.');
    const lan = addresses().filter(a => !/localhost/.test(a));
    console.log(`   On this computer:  ${addresses()[0]}/   (press Share for QR codes)`);
    for (const a of lan) console.log(`   iPad stats entry:  ${a}/\n   Announcer booth:   ${a}/booth`);
    if (!lan.length) console.log('   (Not on a network yet: join the gym Wi-Fi so the iPad and announcers can connect.)');
    console.log(`   Stream Deck: ${addresses()[0]}/deck   (button URLs)`);
    console.log(`   OBS: add ${addresses()[0]}/gfx as a Browser Source · UNO Overlays: ${addresses()[0]}/uno`);
    console.log(`   Data files: ${OUT}\n`);
  });
}

module.exports = { server, streamDeck, addPlay, clockAction, boxScore, boxScoreCSV, featuredData, scorebug, payload, writeOutputs, talkingPoints, _game: () => game, _R: () => R };
