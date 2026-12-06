'use strict';
/*
 * UNO Overlays (overlays.uno) sync.
 * Courtside pushes live values into the fields of your UNO overlays through UNO's REST API:
 *   PUT https://app.overlays.uno/apiv2/controlapps/<token>/api
 *   {"command":"GetOverlays"} · {"command":"GetOverlayContent","id":…}
 *   {"command":"SetOverlayContentField","id":…,"fieldId":…,"value":…}
 *   {"command":"ExecuteOverlayContentField","id":…,"fieldId":…,"value":"start"|"pause"}
 *   {"command":"ShowOverlay"|"HideOverlay","id":…}
 * Only fields whose value changed are sent, one request at a time, so UNO is never flooded.
 * Settings live in <data>/uno.json and carry over from game to game.
 */
const fs = require('fs');
const path = require('path');

module.exports = function makeUno({ dataDir, values, log }) {
  const FILE = path.join(dataDir, 'uno.json');
  let cfg = { url: '', enabled: false, overlays: [] };
  try { cfg = Object.assign(cfg, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch {}
  const status = { ok: null, last: '', error: '', sent: 0, at: 0 };
  const sentVals = {};          // overlayId|fieldId -> last value sent
  const visible = {};           // overlayId -> last show/hide we sent
  let lastClockEpoch = null, busy = false, again = false;

  const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(cfg, null, 1)); } catch (e) { log('uno.json: ' + e.message); } };
  const apiUrl = u => {
    // accept the API URL, the control URL, or just the token
    const s = String(u || '').trim();
    const m = /controlapps\/([^/?#\s]+)/.exec(s) || /\/control\/([^/?#\s]+)/.exec(s) || /^([A-Za-z0-9_-]{10,})$/.exec(s);
    return m ? `${process.env.UNO_API_BASE || 'https://app.overlays.uno'}/apiv2/controlapps/${m[1]}/api` : '';
  };
  async function call(body, url) {
    const target = apiUrl(url || cfg.url);
    if (!target) throw new Error('No UNO API URL yet');
    const r = await fetch(target, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) });
    const txt = await r.text();
    if (!r.ok) throw new Error(`UNO answered ${r.status}${txt ? ': ' + txt.slice(0, 160) : ''}`);
    try { return txt ? JSON.parse(txt) : {}; } catch { return txt; }
  }

  // ------------------------------------------------------------ discovery
  function overlayList(res) {
    const arr = Array.isArray(res) ? res : Array.isArray(res && res.payload) ? res.payload : Array.isArray(res && res.overlays) ? res.overlays : res && typeof res === 'object' ? Object.values(res).find(Array.isArray) || [] : [];
    return arr.map(o => ({ id: String(o.id || o.overlayId || o.uuid || ''), name: String(o.name || o.title || o.id || 'Overlay') })).filter(o => o.id);
  }
  function fieldList(res) {
    let c = res && typeof res === 'object' ? (res.payload && typeof res.payload === 'object' ? res.payload : res.content && typeof res.content === 'object' ? res.content : res) : {};
    if (Array.isArray(c)) c = Object.fromEntries(c.filter(x => x && (x.id || x.fieldId)).map(x => [x.id || x.fieldId, x.value !== undefined ? x.value : x.defaultValue]));
    return Object.entries(c).map(([id, v]) => ({ id, type: typeOf(v), sample: typeof v === 'object' && v !== null ? JSON.stringify(v).slice(0, 40) : String(v).slice(0, 40) }));
  }
  const typeOf = v => typeof v === 'boolean' || v === 'true' || v === 'false' ? 'bool' : typeof v === 'number' ? 'number' : v && typeof v === 'object' && 'r' in v && 'g' in v && 'b' in v ? 'color' : v && typeof v === 'object' ? 'object' : /^#?[0-9a-f]{6}$/i.test(String(v)) ? 'hex' : /^https?:\/\/.*\.(png|jpe?g|webp|svg|gif)/i.test(String(v)) ? 'image' : 'text';

  // a first guess at which Courtside value goes in each UNO field (all changeable on the /uno page)
  function guess(fieldId, team1) {
    const f = fieldId.toLowerCase().replace(/[_-]+/g, ' ');
    const t2 = team1 === 'home' ? 'away' : 'home';
    const side = /\b(team ?1|t1|home|left)\b/.test(f) ? team1 : /\b(team ?2|t2|away|guest|visitor|right)\b/.test(f) ? t2 : null;
    if (/clock ?control|timer ?control/.test(f)) return 'clock_control';
    if (/minute/.test(f)) return 'clock_minutes';
    if (/second/.test(f) && !/half/.test(f)) return 'clock_seconds';
    if (/^(game )?(clock|time)( text)?$/.test(f)) return 'clock';
    if (/period|quarter|\bqtr\b|\bhalf\b/.test(f)) return 'period';
    if (side) {
      if (/\bppp\b|per ?poss/.test(f)) return side + '_ppp';
      if (/score|goals?|points?|pts/.test(f)) return side + '_score';
      if (/foul/.test(f)) return side + '_fouls';
      if (/bonus/.test(f)) return side + '_bonus_on';
      if (/time ?outs?|\bto\b/.test(f)) return side + '_to';
      if (/poss/.test(f)) return side + '_poss';
      if (/arrow/.test(f)) return side + '_arrow';
      if (/logo|image/.test(f)) return side + '_logo_url';
      if (/colou?r/.test(f)) return side + '_color';
      if (/abbr|short|code/.test(f)) return side + '_abbr';
      if (/name|^team ?[12]$|^home$|^away$/.test(f)) return side + '_short';
    }
    if (/alert text|info|message|banner text/.test(f)) return 'info';
    if (/^alert$|banner on|info on/.test(f)) return 'info_on';
    if (/(player )?first ?name/.test(f)) return 'lt_first';
    if (/(player )?last ?name|surname/.test(f)) return 'lt_last';
    if (/^(player )?name$|^title$/.test(f)) return 'lt_name';
    if (/number|jersey/.test(f)) return 'lt_number';
    if (/headline|subtitle|^line 1$/.test(f)) return 'lt_headline';
    if (/stat ?line|^line 2$|description|^stats?$/.test(f)) return 'lt_line';
    if (/photo|headshot/.test(f)) return 'lt_photo_url';
    const m = /(label|stat) ?([1-4])\b/.exec(f); if (m) return 'lt_label' + m[2];
    const v = /value ?([1-4])\b/.exec(f); if (v) return 'lt_value' + v[1];
    return '';
  }
  async function connect(url, team1) {
    const target = apiUrl(url);
    if (!target) throw new Error('That doesn\'t look like a UNO API URL. In UNO, open the overlay\'s Share menu and copy the API URL.');
    const ovs = overlayList(await call({ command: 'GetOverlays' }, target));
    const out = [];
    for (const o of ovs) {
      let fields = [];
      try { fields = fieldList(await call({ command: 'GetOverlayContent', id: o.id }, target)); } catch (e) { log('UNO fields ' + o.name + ': ' + e.message); }
      const old = cfg.overlays.find(x => x.id === o.id) || {};
      const map = {};
      for (const f of fields) map[f.id] = old.map && f.id in old.map ? old.map[f.id] : guess(f.id, team1 || 'home');
      out.push({ id: o.id, name: o.name, fields, map, showWith: old.showWith || 'manual' });
    }
    cfg.url = url; cfg.team1 = team1 || cfg.team1 || 'home'; cfg.overlays = out;
    if (!out.length) cfg.enabled = false;
    save();
    return cfg;
  }

  // ------------------------------------------------------------ sync
  function convert(v, type) {
    if (type === 'bool') return v === true || v === 1 || v === '1' || v === 'true' || (typeof v === 'string' && v !== '' && v !== '0' && v !== 'false') ? true : false;
    if (type === 'color') { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(v)); return m ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16), a: 1 } : v; }
    if (type === 'number') { const n = Number(v); return isNaN(n) ? 0 : n; }
    return v === null || v === undefined ? '' : String(v);
  }
  async function run(force) {
    if (busy) { again = true; return; }
    if (!cfg.enabled || !apiUrl(cfg.url)) return;
    busy = true;
    try {
      const V = values();
      for (const o of cfg.overlays) {
        const types = Object.fromEntries((o.fields || []).map(f => [f.id, f.type]));
        // clock: set minutes/seconds and start/pause only when the clock is started, stopped or set
        const clockFields = Object.entries(o.map || {}).filter(([, k]) => k === 'clock_minutes' || k === 'clock_seconds' || k === 'clock_control');
        const clockEdge = force || V._clockEpoch !== lastClockEpoch;
        for (const [fid, key] of Object.entries(o.map || {})) {
          if (!key || key === 'clock_control') continue;
          if (key.startsWith('lt_') && key !== 'lt_show' && !V.lt_show) continue; // keep the text while it animates out
          if ((key === 'clock_minutes' || key === 'clock_seconds') && !clockEdge) continue;
          const val = convert(V[key], types[fid]);
          const k = o.id + '|' + fid, js = JSON.stringify(val);
          if (!force && sentVals[k] === js && key !== 'clock_minutes' && key !== 'clock_seconds') continue;
          await call({ command: 'SetOverlayContentField', id: o.id, fieldId: fid, value: val });
          sentVals[k] = js; status.sent++;
        }
        if (clockEdge) for (const [fid, key] of clockFields) if (key === 'clock_control') { await call({ command: 'ExecuteOverlayContentField', id: o.id, fieldId: fid, value: V.clock_running ? 'start' : 'pause' }); status.sent++; }
        // visibility tied to the lower third / a full-screen board
        if (o.showWith && o.showWith !== 'manual') {
          const want = o.showWith === 'lower' ? !!V.lt_show : o.showWith === 'board' ? V._board !== 'off' : o.showWith === 'always' ? true : o.showWith === 'scorebug' ? !V._graphicOn : null;
          if (want !== null && (force || visible[o.id] !== want)) { await call({ command: want ? 'ShowOverlay' : 'HideOverlay', id: o.id }); visible[o.id] = want; status.sent++; }
        }
      }
      lastClockEpoch = V._clockEpoch;
      Object.assign(status, { ok: true, error: '', at: Date.now(), last: 'Synced' });
    } catch (e) {
      const msg = /fetch failed|ENOTFOUND|ECONNREFUSED|abort|timeout/i.test(e.message) ? 'Can\'t reach UNO (is the broadcast computer online?). Stats entry keeps working; UNO catches up when it\'s back.' : e.message;
      Object.assign(status, { ok: false, error: msg, at: Date.now() });
      for (const k of Object.keys(sentVals)) delete sentVals[k]; // re-send everything once UNO is reachable again
      log('UNO: ' + e.message);
    } finally {
      busy = false;
      if (again) { again = false; setTimeout(() => run(false), 50); }
    }
  }
  async function showHide(name, show) {
    const o = cfg.overlays.find(x => !name || x.name.toLowerCase() === String(name).toLowerCase() || x.id === name);
    if (!o) return `No UNO overlay named ${name}`;
    try { await call({ command: show ? 'ShowOverlay' : 'HideOverlay', id: o.id }); visible[o.id] = show; return `${o.name}: ${show ? 'shown' : 'hidden'}`; } catch (e) { return 'UNO: ' + e.message; }
  }
  return {
    get config() { return cfg; }, status,
    sync: run, connect, showHide,
    setConfig(c) {
      if ('url' in c) cfg.url = String(c.url || '');
      if ('enabled' in c) cfg.enabled = !!c.enabled;
      if ('team1' in c) cfg.team1 = c.team1 === 'away' ? 'away' : 'home';
      if ('imageBase' in c) cfg.imageBase = /^https?:\/\/[^\s]+$/.test(String(c.imageBase)) ? String(c.imageBase) : 'auto';
      if (Array.isArray(c.overlays)) for (const u of c.overlays) { const o = cfg.overlays.find(x => x.id === u.id); if (o) { if (u.map) o.map = u.map; if (u.showWith) o.showWith = u.showWith; } }
      for (const k of Object.keys(sentVals)) delete sentVals[k];
      save(); run(true);
    },
  };
};
