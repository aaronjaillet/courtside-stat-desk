'use strict';
/*
 * Courtside Stat Desk basketball engine.
 * The game is stored as an ordered list of plays (events). The score, every box-score stat,
 * minutes, plus/minus, team fouls, bonus, timeouts, possession and the play-by-play are all
 * rebuilt by replaying that list, so undo / edit / delete of ANY play is always exact.
 *
 * Clock values are seconds left in the period (decimals allowed, e.g. 42.3).
 *
 * Event types
 *   shot    {side, p, v:2|3, made, ast, blk, loc:{x,y}, paint, fb}
 *   ft      {side, p, made}
 *   reb     {side, p ('' = team rebound), kind? 'off'|'def' (normally worked out)}
 *   to      {side, p ('' = team), kind, stl}
 *   foul    {side, p ('' = bench/coach), kind 'p'|'s'|'o'|'t'|'f'|'i', on}
 *   sub     {side, in:[ids], out:[ids]}
 *   timeout {side, kind 'full'|'30'}
 *   tip     {side}            opening tip won by side (arrow goes to the other team)
 *   held    {side?}           held ball: possession by the arrow, arrow flips
 *   endp    {}                end of period
 *   adjust  {side, pts}       score fix
 *   tfoul   {side, n}         team fouls fix: +n / -n this period (or half), never below 0
 *   toadj   {side, n}         timeouts-left fix: +n gives timeouts back, -n takes them away
 *   arrow   {side}            possession arrow fix: the arrow now points to side
 *   poss    {side}            possession fix: side has the ball now
 *   note    {text}
 */

const other = t => (t === 'home' ? 'away' : 'home');
const has = v => v !== '' && v !== null && v !== undefined;
const num = v => (has(v) && !isNaN(Number(v)) ? Number(v) : 0);
const r1 = v => Math.round(v * 10) / 10;
const dn = id => String(id ?? '').split('~')[0];
const pidOf = r => String(r.id || r.num);

function assignIds(team, oldTeam) {
  const ros = team.roster || [];
  const old = (oldTeam && oldTeam.roster) || [];
  for (const r of ros) {
    r.num = String(r.num).trim();
    if (!r.id) { const o = old.find(x => String(x.num) === r.num && (x.name || '').trim().toLowerCase() === (r.name || '').trim().toLowerCase() && x.id); if (o) r.id = o.id; }
  }
  const used = new Set();
  for (const r of ros) {
    if (r.id && dn(r.id) === r.num && !used.has(r.id)) { used.add(r.id); continue; }
    let id = used.has(r.num) ? '' : r.num;
    for (let k = 2; !id; k++) if (!used.has(r.num + '~' + k)) id = r.num + '~' + k;
    r.id = id; used.add(id);
  }
  return team;
}

function parseClock(c) {
  // "1119" -> 11:19, "11:19" -> 679, "42.3" -> 42.3, numbers are seconds
  if (c === null || c === undefined || c === '') return null;
  if (typeof c === 'number') return isNaN(c) ? null : Math.max(0, c);
  const s = String(c).trim();
  if (/^\d+(\.\d+)?$/.test(s) && s.includes('.')) return Number(s);
  let m = /^(\d{1,2}):(\d{1,2})(\.\d)?$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) : 0);
  m = /^(\d{1,4})$/.exec(s);
  if (m) { const v = s.padStart(3, '0'); return Number(v.slice(0, -2)) * 60 + Number(v.slice(-2)); }
  return null;
}
function fmtClock(sec) {
  if (sec === null || sec === undefined || isNaN(sec)) return '';
  if (sec < 60 && sec > 0 && Math.round(sec * 10) % 10 !== 0) return (Math.floor(sec * 10) / 10).toFixed(1);
  const s = Math.ceil(sec - 1e-6);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
// minutes played: 14:05 -> "14:05"
const fmtMin = sec => { const s = Math.round(sec || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

const ORD = ['', '1st', '2nd', '3rd', '4th'];
function periodName(per, cfg) {
  const np = (cfg && cfg.periods) || 4;
  if (per <= np) return np === 2 ? ['', '1ST HALF', '2ND HALF'][per] : (ORD[per] || per + 'th').toUpperCase();
  return per - np === 1 ? 'OT' : `${per - np}OT`;
}
function periodLen(per, cfg) { const np = cfg.periods || 4; return Math.round(((per <= np ? cfg.plen : cfg.otlen) || 8) * 60); }

function blankPlayer() {
  return { pts: 0, fgm: 0, fga: 0, p2m: 0, p2a: 0, p3m: 0, p3a: 0, ftm: 0, fta: 0, oreb: 0, dreb: 0, reb: 0, ast: 0, stl: 0, blk: 0, to: 0, pf: 0, tech: 0, secs: 0, pm: 0, starter: false, shots: [] };
}
function blankTeam() {
  return {
    pts: 0, fgm: 0, fga: 0, p2m: 0, p2a: 0, p3m: 0, p3a: 0, ftm: 0, fta: 0, oreb: 0, dreb: 0, reb: 0, treb: 0, ast: 0, stl: 0, blk: 0, to: 0, tto: 0, pf: 0, tech: 0,
    offTO: 0, second: 0, paint: 0, fb: 0, bench: 0, top: 0, largestLead: 0, longestRun: 0, per: [], fouls: [], tol: 0,
  };
}

const FOUL_KIND = { p: 'personal', s: 'shooting', o: 'offensive', t: 'technical', f: 'flagrant', i: 'intentional' };
const TO_KIND = { bad: 'bad pass', lost: 'lost ball', travel: 'traveling', dbl: 'double dribble', oob: 'out of bounds', '3s': '3 seconds', '5s': '5 seconds', '10s': '10 seconds', bc: 'backcourt', sc: 'shot clock', lane: 'lane violation', other: 'violation' };

function replay(game, opts = {}) {
  const cfg = Object.assign({ plen: 8, otlen: 4, periods: 4, foulRule: 'quarter', toTotal: 5, foulOut: 5 }, game.config || {});
  const T = game.teams;
  const roster = { home: {}, away: {} };
  for (const s of ['home', 'away']) for (const r of T[s].roster || []) roster[s][pidOf(r)] = r;
  const nm = (s, id) => { if (!has(id)) return `${(T[s].abbr || s).toUpperCase()} team`; const r = roster[s][String(id)]; const last = r && r.name ? r.name.trim().split(/\s+/).pop() : ''; return `#${dn(id)}${last ? ' ' + last : ''}`; };

  const team = { home: blankTeam(), away: blankTeam() };
  const players = { home: {}, away: {} };
  const P = (s, id) => (players[s][id] = players[s][id] || blankPlayer());
  const st = {
    per: 1, clock: periodLen(1, cfg), score: { home: 0, away: 0 }, poss: null, arrow: null, final: false,
    to: { home: cfg.toTotal, away: cfg.toTotal }, onCourt: { home: [], away: [] }, started: false, ft: null,
  };
  const log = [], scoring = [], shots = [];
  const lastTouch = { home: null, away: null };
  let lastFeatured = null;
  let lastC = st.clock;              // clock at the previous event (minutes, time of possession)
  let lastMiss = null;               // side of the last missed shot / FT (for off/def rebounds)
  let pendingFlip = null;            // {side, origin} after a made basket: and-1 / next FT gives the ball back
  const origin = { home: {}, away: {} }; // how the current possession started: {to, second}
  let run = { side: null, pts: 0, start: null };
  const runs = [];
  let leadChanges = 0, ties = 0, leader = null;
  const lastFG = { home: null, away: null }, lastPts = { home: null, away: null };
  const gameSec = (per, clock) => { let t = 0; for (let k = 1; k < per; k++) t += periodLen(k, cfg); return t + periodLen(per, cfg) - clock; };

  const bucket = per => cfg.foulRule === 'half' ? (per <= (cfg.periods || 4) / 2 ? 1 : 2) : Math.min(per, cfg.periods || 4);
  const foulCount = (s, per) => team[s].fouls[bucket(per)] || 0;

  function advance(c) {
    if (c === null || c === undefined) return;
    // a clock that goes back up (typo, edited play) is ignored so minutes never double-count
    const dt = lastC - c;
    if (dt <= 0) return;
    for (const s of ['home', 'away']) for (const id of st.onCourt[s]) P(s, id).secs += dt;
    if (st.poss) team[st.poss].top += dt;
    lastC = c; st.clock = c;
  }
  function setPoss(s, why) {
    if (!s || st.poss === s) return;
    st.poss = s;
    origin[s] = { to: why === 'to', second: false };
  }
  function addPts(s, pts, id, flags = {}) {
    if (!pts) return;
    const before = st.score.home - st.score.away;
    st.score[s] += pts;
    team[s].pts += pts;
    team[s].per[st.per - 1] = (team[s].per[st.per - 1] || 0) + pts;
    if (has(id)) { const p = P(s, id); p.pts += pts; if (!p.starter) team[s].bench += pts; }
    for (const side of ['home', 'away']) for (const pid of st.onCourt[side]) P(side, pid).pm += side === s ? pts : -pts;
    if (flags.poss === s) { if (origin[s].to) team[s].offTO += pts; if (origin[s].second) team[s].second += pts; }
    if (flags.paint) team[s].paint += pts;
    if (flags.fb) team[s].fb += pts;
    // runs, lead changes, ties
    if (run.side === s) run.pts += pts; else { if (run.side && run.pts >= 6) runs.push(Object.assign({}, run)); run = { side: s, pts, start: { per: st.per, clock: st.clock }, opp: 0 }; }
    team[s].longestRun = Math.max(team[s].longestRun, run.pts);
    const diff = st.score.home - st.score.away;
    const now = diff > 0 ? 'home' : diff < 0 ? 'away' : 'tie';
    if (now === 'tie' && before !== 0) ties++;
    if (now !== 'tie') { if (leader && leader !== now) leadChanges++; leader = now; }
    team.home.largestLead = Math.max(team.home.largestLead, diff);
    team.away.largestLead = Math.max(team.away.largestLead, -diff);
    lastPts[s] = { per: st.per, clock: st.clock };
    scoring.push({ per: st.per, clock: fmtClock(st.clock), side: s, pts, who: has(id) ? nm(s, id) : '', home: st.score.home, away: st.score.away });
  }

  for (let i = 0; i < (game.plays || []).length; i++) {
    const p = game.plays[i];
    const s = p.side === 'away' ? 'away' : 'home', o = other(s);
    const c = parseClock(p.clock);
    if (st.final && p.type !== 'note' && p.type !== 'adjust') { /* plays after the final still count */ }
    if (c !== null && p.type !== 'endp') advance(c);
    const id = has(p.p) ? String(p.p) : '';
    if (st.ft && ['shot', 'reb', 'to', 'endp', 'tip', 'held'].includes(p.type)) st.ft = null; // play moved on
    let desc = '', scored = 0;
    if (!['sub', 'timeout', 'media', 'note', 'endp', 'adjust', 'tfoul', 'toadj', 'arrow', 'poss', 'tip', 'held', 'foul'].includes(p.type) && !(p.type === 'ft' && pendingFlip && pendingFlip.side === s)) pendingFlip = null;
    if (['shot', 'ft', 'reb', 'to', 'foul', 'tip', 'held'].includes(p.type)) st.started = true;

    switch (p.type) {
      case 'shot': {
        const v = Number(p.v) === 3 ? 3 : 2;
        const tm = team[s];
        if (st.poss !== s) setPoss(s, 'shot');
        const possAt = st.poss;
        tm.fga++; tm['p' + v + 'a']++;
        if (id) { const pl = P(s, id); pl.fga++; pl['p' + v + 'a']++; lastTouch[s] = id; lastFeatured = { side: s, num: id }; }
        if (p.loc && has(p.loc.x)) { const sh = { side: s, p: id, x: num(p.loc.x), y: num(p.loc.y), v, made: !!p.made, per: st.per }; shots.push(sh); if (id) P(s, id).shots.push(sh); }
        if (p.made) {
          tm.fgm++; tm['p' + v + 'm']++;
          if (id) { const pl = P(s, id); pl.fgm++; pl['p' + v + 'm']++; }
          if (has(p.ast)) { tm.ast++; P(s, String(p.ast)).ast++; }
          addPts(s, v, id, { poss: possAt, paint: p.paint, fb: p.fb });
          scored = v;
          lastFG[s] = { per: st.per, clock: st.clock };
          pendingFlip = { side: s, origin: Object.assign({}, origin[s]) };
          setPoss(o, 'score');
          lastMiss = null;
          desc = `${nm(s, id)} makes ${v === 3 ? '3-pointer' : '2-pt shot'}${p.paint ? ' in the paint' : ''}${p.fb ? ' on the fast break' : ''}${has(p.ast) ? ` (assist ${nm(s, p.ast)})` : ''}`;
        } else {
          lastMiss = s;
          if (has(p.blk)) { team[o].blk++; P(o, String(p.blk)).blk++; lastTouch[o] = String(p.blk); }
          desc = `${nm(s, id)} misses ${v === 3 ? '3-pointer' : '2-pt shot'}${has(p.blk) ? ` (blocked by ${nm(o, p.blk)})` : ''}`;
        }
        break;
      }
      case 'ft': {
        const tm = team[s];
        if (st.poss !== s) {
          if (pendingFlip && pendingFlip.side === s) { st.poss = s; origin[s] = pendingFlip.origin; }
          else setPoss(s, 'ft');
        }
        pendingFlip = null;
        const possAt = st.poss;
        if (st.ft && st.ft.side === s) {
          if (st.ft.oneAndOne) { st.ft = p.made ? Object.assign(st.ft, { oneAndOne: false, left: 1 }) : null; }
          else { st.ft.left--; if (st.ft.left <= 0) st.ft = null; }
        }
        tm.fta++;
        if (id) { P(s, id).fta++; lastTouch[s] = id; lastFeatured = { side: s, num: id }; }
        if (p.made) {
          tm.ftm++; if (id) P(s, id).ftm++;
          addPts(s, 1, id, { poss: possAt }); scored = 1;
          pendingFlip = { side: s, origin: Object.assign({}, origin[s]) };
          setPoss(o, 'score'); lastMiss = null;
          desc = `${nm(s, id)} makes free throw`;
        } else { lastMiss = s; desc = `${nm(s, id)} misses free throw`; }
        break;
      }
      case 'reb': {
        const kind = p.kind === 'off' || p.kind === 'def' ? p.kind : lastMiss ? (lastMiss === s ? 'off' : 'def') : (st.poss === s ? 'off' : 'def');
        const tm = team[s];
        tm.reb++; tm[kind === 'off' ? 'oreb' : 'dreb']++;
        if (id) { const pl = P(s, id); pl.reb++; pl[kind === 'off' ? 'oreb' : 'dreb']++; lastTouch[s] = id; lastFeatured = { side: s, num: id }; } else tm.treb++;
        if (kind === 'off') { if (st.poss !== s) setPoss(s, 'reb'); origin[s].second = true; } else setPoss(s, 'reb');
        lastMiss = null;
        desc = id ? `${nm(s, id)} ${kind === 'off' ? 'offensive' : 'defensive'} rebound` : `${(T[s].abbr || s).toUpperCase()} team ${kind === 'off' ? 'offensive' : 'defensive'} rebound`;
        break;
      }
      case 'to': {
        team[s].to++; if (!id) team[s].tto++;
        if (id) { P(s, id).to++; lastTouch[s] = id; }
        if (has(p.stl)) { team[o].stl++; P(o, String(p.stl)).stl++; lastTouch[o] = String(p.stl); lastFeatured = { side: o, num: String(p.stl) }; }
        st.poss = s; setPoss(o, 'to'); lastMiss = null;
        desc = `${id ? nm(s, id) : (T[s].abbr || s).toUpperCase() + ' team'} turnover${p.kind && TO_KIND[p.kind] ? ` (${TO_KIND[p.kind]})` : ''}${has(p.stl) ? `, stolen by ${nm(o, p.stl)}` : ''}`;
        break;
      }
      case 'foul': {
        const k = FOUL_KIND[p.kind] ? p.kind : 'p';
        const tm = team[s];
        const countsTeam = k !== 't' || !!id;           // bench/coach technicals are not team fouls
        tm.pf++;
        if (k === 't') tm.tech++;
        if (countsTeam) { const b = bucket(st.per); tm.fouls[b] = (tm.fouls[b] || 0) + 1; }
        let extra = '';
        if (id) {
          const pl = P(s, id); pl.pf++; if (k === 't') pl.tech++;
          lastFeatured = { side: s, num: id };
          if (pl.pf >= cfg.foulOut) extra = ` — FOULED OUT (${pl.pf})`;
          else if (pl.tech >= 2) extra = ' — EJECTED (2 technicals)';
          else extra = ` (${pl.pf}${['', 'st', 'nd', 'rd'][pl.pf] || 'th'} foul)`;
        }
        if (k === 'o') { tm.to++; if (id) P(s, id).to++; st.poss = s; setPoss(o, 'to'); lastMiss = null; }
        // any other foul gives the ball to the team that was fouled (free throws or a throw-in), e.g. a loose-ball
        // foul on a rebound by the team that just shot; a foul by the defense leaves it where it is
        else if (k !== 't' && st.poss !== o) { setPoss(o, 'foul'); lastMiss = null; }
        // free throws owed to the other team (st.ft), so the app knows which free throw is the last one
        if (k !== 'o') {
          const f = foulCount(s, st.per);
          let n = 0, oneAndOne = false;
          const prev = game.plays[i - 1] || {};
          if (has(p.shots)) n = Math.max(0, Math.min(3, num(p.shots)));
          else if (k === 't' || k === 'i' || k === 'f') n = 2;
          else if (k === 's') n = prev.type === 'shot' && prev.made && prev.side === o && (!has(p.on) || String(prev.p) === String(p.on)) ? 1 : 2;
          else if (cfg.foulRule === 'half') { if (f >= 10) n = 2; else if (f >= 7) { n = 1; oneAndOne = true; } }
          else if (f >= 5) n = 2;
          // after technical / intentional / flagrant free throws the shooting team gets the ball: the ball isn't live on a miss
          st.ft = n ? { side: o, left: n, oneAndOne, dead: k === 't' || k === 'i' || k === 'f' } : st.ft;
        }
        if (has(p.on)) lastTouch[o] = String(p.on);
        desc = `${k === 't' && !id ? 'Technical foul on the ' + (T[s].abbr || s).toUpperCase() + ' bench' : 'Foul on ' + nm(s, id)}${k !== 'p' && !(k === 't' && !id) ? ` (${FOUL_KIND[k]})` : ''}${extra}${has(p.on) ? `, fouled ${nm(o, p.on)}` : ''} · team fouls ${foulCount(s, st.per)}`;
        break;
      }
      case 'sub': {
        const ins = (p.in || []).map(String).filter(Boolean), outs = (p.out || []).map(String).filter(Boolean);
        const oc = st.onCourt[s].filter(x => !outs.includes(x));
        for (const x of ins) if (!oc.includes(x)) oc.push(x);
        st.onCourt[s] = oc;
        if (!st.started && st.per === 1) for (const x of ins) P(s, x).starter = true;
        for (const x of outs) if (!st.started && st.per === 1) P(s, x).starter = false;
        for (const x of ins) P(s, x);
        desc = !st.started && st.per === 1 && !outs.length ? `${(T[s].abbr || s).toUpperCase()} starter${ins.length > 1 ? 's' : ''}: ${ins.map(x => nm(s, x)).join(', ')}` : `${(T[s].abbr || s).toUpperCase()} sub: ${ins.length ? 'in ' + ins.map(x => nm(s, x)).join(', ') : ''}${ins.length && outs.length ? '; ' : ''}${outs.length ? 'out ' + outs.map(x => nm(s, x)).join(', ') : ''}`;
        break;
      }
      case 'timeout': { st.to[s] = Math.max(0, st.to[s] - 1); team[s].tol++; desc = `Timeout ${(T[s].abbr || s).toUpperCase()}${p.kind === '30' ? ' (30 sec)' : ''} · ${st.to[s]} left`; break; }
      case 'tip': { st.poss = null; setPoss(s, 'tip'); st.arrow = o; desc = `${(T[s].abbr || s).toUpperCase()} wins the tip · arrow to ${(T[o].abbr || o).toUpperCase()}`; break; }
      case 'held': {
        const to = p.side === 'home' || p.side === 'away' ? (p.byArrow === false ? s : (st.arrow || s)) : (st.arrow || st.poss || 'home');
        // a held ball on a rebound: the team that gets the ball is credited with a team rebound (stat rule)
        let rb = '';
        if (lastMiss) { const kind = lastMiss === to ? 'off' : 'def', tm = team[to]; tm.reb++; tm.treb++; tm[kind === 'off' ? 'oreb' : 'dreb']++; rb = ` · ${(T[to].abbr || to).toUpperCase()} team ${kind === 'off' ? 'offensive' : 'defensive'} rebound`; }
        setPoss(to, 'jump'); if (rb && lastMiss === to) origin[to].second = true; st.arrow = other(to); lastMiss = null;
        desc = `Held ball · ${(T[to].abbr || to).toUpperCase()} ball by the arrow · arrow to ${(T[st.arrow].abbr || st.arrow).toUpperCase()}${rb}`;
        break;
      }
      case 'endp': {
        advance(0);
        const np = cfg.periods || 4;
        const ended = st.per;
        if (ended >= np && st.score.home !== st.score.away) { st.final = true; desc = `End of ${periodName(ended, cfg).toLowerCase().replace(/^ot$/, 'overtime')} · FINAL`; }
        else {
          st.per++;
          lastC = periodLen(st.per, cfg); st.clock = lastC;
          if (st.per > np) { st.to.home++; st.to.away++; st.poss = null; }
          else if (st.arrow) { setPoss(st.arrow, 'per'); st.arrow = other(st.arrow); }
          if (np === 4 && st.per === 3 && cfg.halfTO) { /* timeouts carry over in NFHS */ }
          desc = `End of ${periodName(ended, cfg).toLowerCase()}${ended === Math.floor(np / 2) ? ' · HALFTIME' : ''}`;
        }
        lastMiss = null; pendingFlip = null;
        break;
      }
      case 'adjust': { const v = num(p.pts); st.score[s] += v; team[s].pts += v; team[s].per[st.per - 1] = (team[s].per[st.per - 1] || 0) + v; desc = `Score adjustment: ${(T[s].abbr || s).toUpperCase()} ${v >= 0 ? '+' : ''}${v}`; break; }
      case 'tfoul': {
        const v = num(p.n), b = bucket(st.per), tm = team[s];
        tm.fouls[b] = Math.max(0, (tm.fouls[b] || 0) + v);
        desc = `Team fouls correction: ${(T[s].abbr || s).toUpperCase()} ${v >= 0 ? '+' : ''}${v} · team fouls ${tm.fouls[b]}`;
        break;
      }
      case 'toadj': {
        const v = num(p.n);
        st.to[s] = Math.max(0, st.to[s] + v);
        desc = `Timeouts correction: ${(T[s].abbr || s).toUpperCase()} ${v >= 0 ? '+' : ''}${v} · ${st.to[s]} left`;
        break;
      }
      case 'arrow': { st.arrow = s; desc = `Possession arrow set to ${(T[s].abbr || s).toUpperCase()}`; break; }
      case 'poss': { setPoss(s, 'fix'); desc = `Possession correction: ${(T[s].abbr || s).toUpperCase()} ball`; break; }
      case 'media': desc = 'Media timeout'; break;
      case 'note': desc = p.text || 'Note'; break;
      default: desc = p.type;
    }
    log.push({ id: p.id, i, type: p.type, side: s, per: st.per - (p.type === 'endp' && !st.final ? 1 : 0), clock: p.type === 'endp' ? '0:00' : fmtClock(st.clock), desc, home: st.score.home, away: st.score.away, scored });
  }
  // live: count minutes and possession time up to the clock that is running now
  if (!st.final && opts.now !== undefined && opts.now !== null && opts.now <= lastC) advance(opts.now);
  if (run.side && run.pts >= 6) runs.push(Object.assign({ open: true }, run));

  const np = cfg.periods || 4;
  st.perText = st.final ? 'FINAL' : periodName(st.per, cfg);
  st.clockText = fmtClock(st.clock);
  st.half = st.per > np / 2 ? 2 : 1;
  for (const s of ['home', 'away']) {
    team[s].foulsNow = foulCount(s, st.per);
    team[s].fgPct = team[s].fga ? Math.round((100 * team[s].fgm) / team[s].fga) : 0;
    team[s].p3Pct = team[s].p3a ? Math.round((100 * team[s].p3m) / team[s].p3a) : 0;
    team[s].ftPct = team[s].fta ? Math.round((100 * team[s].ftm) / team[s].fta) : 0;
    team[s].poss = Math.round(team[s].fga - team[s].oreb + team[s].to + 0.44 * team[s].fta);
    while (team[s].per.length < Math.max(np, st.per)) team[s].per.push(0);
    for (let k = 0; k < team[s].per.length; k++) team[s].per[k] = team[s].per[k] || 0;
  }
  // bonus: the team that will shoot free throws on the opponent's next common foul
  const bonus = { home: '', away: '' };
  for (const s of ['home', 'away']) {
    const f = team[other(s)].foulsNow;
    if (cfg.foulRule === 'half') bonus[s] = f >= 10 ? 'DOUBLE BONUS' : f >= 7 ? 'BONUS' : '';
    else bonus[s] = f >= 5 ? 'BONUS' : '';
  }
  st.bonus = bonus;
  st.run = run.side ? { side: run.side, pts: run.pts, text: `${run.pts}-0` } : null;
  const nowSec = gameSec(st.per, st.clock);
  st.drought = {};
  for (const s of ['home', 'away']) {
    st.drought[s] = { fg: lastFG[s] ? nowSec - gameSec(lastFG[s].per, lastFG[s].clock) : nowSec, pts: lastPts[s] ? nowSec - gameSec(lastPts[s].per, lastPts[s].clock) : nowSec, anyFG: !!lastFG[s] };
  }
  st.gameSec = nowSec;
  for (const s of ['home', 'away']) for (const id of st.onCourt[s]) P(s, id).on = true;
  const summary = { leadChanges, ties, runs };
  return { state: st, team, players, log, scoring, shots, roster, lastTouch, lastFeatured, summary, cfg };
}

// ---------------------------------------------------------------- lines & leaders
const pct = (m, a) => (a ? Math.round((100 * m) / a) + '%' : '—');
function lines(p) {
  const L = {};
  const parts = [`${p.pts} PTS`];
  if (p.reb) parts.push(`${p.reb} REB`);
  if (p.ast) parts.push(`${p.ast} AST`);
  if (p.stl) parts.push(`${p.stl} STL`);
  if (p.blk) parts.push(`${p.blk} BLK`);
  L.line = parts.join(', ');
  L.shoot = `${p.fgm}-${p.fga} FG${p.p3a ? `, ${p.p3m}-${p.p3a} 3PT` : ''}${p.fta ? `, ${p.ftm}-${p.fta} FT` : ''}`;
  L.full = `${L.line} (${L.shoot})`;
  L.def = [`${p.reb} REB`, `${p.stl} STL`, `${p.blk} BLK`, `${p.pf} PF`].join(', ');
  return L;
}
const CAT_LABEL = { line: 'TONIGHT', shoot: 'SHOOTING', def: 'DEFENSE', pts: 'POINTS', reb: 'REBOUNDS', ast: 'ASSISTS', stl: 'STEALS', blk: 'BLOCKS', p3m: '3-POINTERS' };
function boxes(p, cat) {
  switch (cat) {
    case 'shoot': return [['FG', `${p.fgm}-${p.fga}`], ['3PT', `${p.p3m}-${p.p3a}`], ['FT', `${p.ftm}-${p.fta}`], ['PTS', p.pts]];
    case 'def': return [['REB', p.reb], ['STL', p.stl], ['BLK', p.blk], ['PF', p.pf]];
    default: return [['PTS', p.pts], ['REB', p.reb], ['AST', p.ast], ['FG', `${p.fgm}-${p.fga}`]];
  }
}
function leaders(R, side) {
  const out = {};
  const ents = Object.entries(R.players[side]);
  const best = (f, tie) => { let b = null; for (const [id, p] of ents) { const v = f(p); if (v > 0 && (!b || v > b.v || (v === b.v && tie && tie(p) > tie(b.p)))) b = { num: id, p, v }; } return b; };
  out.pts = best(p => p.pts, p => -p.fga);
  out.reb = best(p => p.reb, p => p.oreb);
  out.ast = best(p => p.ast, p => -p.to);
  out.stl = best(p => p.stl);
  out.blk = best(p => p.blk);
  out.p3m = best(p => p.p3m, p => -p.p3a);
  out.def = best(p => p.stl + p.blk, p => p.reb);
  return out;
}

// 3-point line on the half-court drawing (units: 0.1 ft; basket at x 250, y 52)
//   hs: NFHS 19'9"; college: NCAA 22'1.75" arc with 21'7.875" corners
const ARCS = { hs: { r: 197.5, c: 197, y: 141 }, college: { r: 221.5, c: 216.6, y: 98 } };
module.exports = { ARCS, dn, pidOf, assignIds, replay, lines, boxes, leaders, CAT_LABEL, FOUL_KIND, TO_KIND, parseClock, fmtClock, fmtMin, periodName, periodLen, other, blankPlayer, pct };
