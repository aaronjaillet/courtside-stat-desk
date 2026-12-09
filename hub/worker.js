// The Cloudflare Worker "rebel-live" for 1rebelathleticsstats.com.
//
// 1rebelathleticsstats.com: the games home page (hub/index.html from this GitHub repository, so changing the
// game list is just a commit; fans see it within about 5 minutes).
//
// The saved box score (24 hours after the final, even with the stats computer off):
// - Every minute (Cron Trigger) the Worker checks basketball.* and football.*. Once a game is final it saves a
//   copy of the fan page (box score, logos, fonts) in Workers KV (binding SNAP), and saves it again if the box
//   score changes after that (stat fixes). The copy expires 24 hours after the final.
// - basketball-saved.* and football-saved.* (Worker custom domains) serve that copy, then "No game right now".
// - Routes on just the page itself (basketball.*/ and /fans, not the stats it checks every few seconds, so the
//   free plan's 100,000 requests a day is plenty): if the computer doesn't answer, fans are sent to the copy.
//
// The dashboard editor gets this file as one line (comments and line breaks removed).

const ZONE = '1rebelathleticsstats.com';
const HUB = 'https://raw.githubusercontent.com/aaronjaillet/courtside-stat-desk/main/hub/index.html';
const DAY = 86400000;
const SPORTS = ['basketball', 'football'];

const noGame = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>No game right now</title><style>html,body{margin:0;height:100%;background:#0b0f17;color:#eef2f8;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}main{min-height:100%;display:grid;place-items:center;text-align:center;padding:24px;box-sizing:border-box}h1{font-size:24px;margin:0 0 8px}p{color:#8b97ab;margin:0}a{color:#ff8a1f}</style></head><body><main><div><h1>No game right now</h1><p>Check back at game time.</p><p style="margin-top:14px"><a href="https://1rebelathleticsstats.com">All games</a></p></div></main></body></html>';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const sub = url.hostname.split('.')[0];
    const saved = sub.match(/^(basketball|football)-saved$/);
    if (saved) return (await fromSnapshot(env, saved[1], url, request)) || gone(url.pathname);
    if (SPORTS.includes(sub)) {
      let res = null;
      try { res = await fetch(request); } catch (e) { res = null; }
      if (res && res.status < 500) return res;
      if (await liveMeta(env, sub)) return Response.redirect('https://' + sub + '-saved.' + ZONE + '/', 302);
      return gone(url.pathname);
    }
    return hub();
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all(SPORTS.map(s => snapshot(env, 'https://' + s + '.' + ZONE, s).catch(() => {}))));
  },
};

async function hub() {
  const r = await fetch(HUB, { cf: { cacheTtl: 60, cacheEverything: true } });
  return new Response(await r.text(), { status: r.ok ? 200 : 502, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
}

function gone(path) {
  if (path.endsWith('.json')) return new Response('{"gone":true}', { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });
  return new Response(noGame, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
}

async function liveMeta(env, sport) {
  if (!env.SNAP) return null;
  const meta = await env.SNAP.get(sport + '|meta', 'json');
  return meta && meta.finalAt && Date.now() - meta.finalAt < DAY ? meta : null;
}

async function snapshot(env, origin, sport) {
  if (!env.SNAP) return;
  const sr = await fetch(origin + '/summary.json', { headers: { 'cache-control': 'no-cache' } });
  if (sr.status !== 200) return;
  const sum = await sr.json();
  if (!sum.final || !sum.finalAt) return;
  const until = sum.finalAt + DAY;
  if (until - Date.now() < 120000) return;
  const expiration = Math.floor(until / 1000);
  const meta = (await env.SNAP.get(sport + '|meta', 'json')) || {};
  const fr = await fetch(origin + '/fans.json', { headers: { 'cache-control': 'no-cache' } });
  if (fr.status !== 200) return;
  const etag = fr.headers.get('etag') || '';
  const fresh = meta.finalAt !== sum.finalAt;
  if (!fresh && meta.etag === etag && etag) return;
  const put = (path, body, type, extra) => env.SNAP.put(sport + '|' + path, body, { expiration, metadata: Object.assign({ type }, extra || {}) });
  await put('/fans.json', await fr.arrayBuffer(), 'application/json', { etag });
  await put('/summary.json', JSON.stringify(sum), 'application/json');
  if (fresh) {
    const paths = ['/', '/fonts/fonts.css'];
    for (const side of ['away', 'home']) if (sum[side] && sum[side].logo) paths.push(sum[side].logo);
    const css = await fetch(origin + '/fonts/fonts.css');
    if (css.ok) for (const m of (await css.clone().text()).matchAll(/url\(([^)]+\.woff2)\)/g)) paths.push(new URL(m[1], origin + '/fonts/fonts.css').pathname);
    for (const p of paths) {
      const r = p === '/fonts/fonts.css' ? css : await fetch(origin + p);
      if (r.ok) await put(p, await r.arrayBuffer(), r.headers.get('content-type') || 'application/octet-stream');
    }
  }
  await env.SNAP.put(sport + '|meta', JSON.stringify({ finalAt: sum.finalAt, etag }), { expiration });
}

async function fromSnapshot(env, sport, url, request) {
  if (!(await liveMeta(env, sport))) return null;
  let key = url.pathname + (url.pathname.startsWith('/logo/') ? url.search : '');
  if (key === '/fans') key = '/';
  const hit = await env.SNAP.getWithMetadata(sport + '|' + key, 'arrayBuffer');
  if (!hit || !hit.value) return null;
  const md = hit.metadata || {};
  const headers = { 'content-type': md.type || 'application/octet-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*', 'x-saved-copy': '1' };
  if (md.etag) {
    headers.etag = md.etag;
    if (request.headers.get('if-none-match') === md.etag) return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === 'HEAD' ? null : hit.value, { status: 200, headers });
}
