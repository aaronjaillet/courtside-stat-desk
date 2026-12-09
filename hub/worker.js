// The Cloudflare Worker "rebel-live" for 1rebelathleticsstats.com.
//
// 1rebelathleticsstats.com: the games home page (hub/index.html from this GitHub repository, so changing the
// game list is just a commit; fans see it within about a minute).
//
// basketball.* and football.* (Worker routes in front of the tunnels): every request goes straight through to
// the Courtside / StatWoman computer. Once a game is final, the Worker saves a copy of the fan page (box score,
// logos, fonts) in Workers KV (binding SNAP). If the computer is then shut off, fans get that saved copy until
// 24 hours after the final; after that, "No game right now". The apps themselves also clear after 24 hours.
//
// The dashboard editor gets the one-line version of this file (npx esbuild hub/worker.js --minify).

const HUB = 'https://raw.githubusercontent.com/aaronjaillet/courtside-stat-desk/main/hub/index.html';
const DAY = 86400000;
const PAGES = ['/', '/fans'];
const CHECK_EVERY = 60000; // how often (per Cloudflare server) to look for a final or a corrected box score
const lastCheck = new Map();

const noGame = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>No game right now</title><style>html,body{margin:0;height:100%;background:#0b0f17;color:#eef2f8;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}main{min-height:100%;display:grid;place-items:center;text-align:center;padding:24px;box-sizing:border-box}h1{font-size:24px;margin:0 0 8px}p{color:#8b97ab;margin:0}a{color:#ff8a1f}</style></head><body><main><div><h1>No game right now</h1><p>Check back at game time.</p><p style="margin-top:14px"><a href="https://1rebelathleticsstats.com">All games</a></p></div></main></body></html>';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const host = url.hostname;
    if (!/^(basketball|football)\./.test(host)) return hub();
    if (request.method !== 'GET' && request.method !== 'HEAD') return fetch(request);

    let res = null;
    try { res = await fetch(request); } catch (e) { res = null; }
    const up = res && res.status < 500;
    if (up) {
      if (env.SNAP && res.status !== 410 && shouldCheck(host)) ctx.waitUntil(snapshot(env, url.origin, host).catch(() => {}));
      return res;
    }
    // the computer isn't answering: the saved copy, if the game ended less than 24 hours ago
    const saved = env.SNAP ? await fromSnapshot(env, host, url, request) : null;
    if (saved) return saved;
    return gone(url.pathname);
  },
};

async function hub() {
  const r = await fetch(HUB, { cf: { cacheTtl: 60, cacheEverything: true } });
  return new Response(await r.text(), { status: r.ok ? 200 : 502, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
}

function shouldCheck(host) {
  const now = Date.now();
  if (now - (lastCheck.get(host) || 0) < CHECK_EVERY) return false;
  lastCheck.set(host, now);
  return true;
}

function gone(path) {
  if (path.endsWith('.json')) return new Response('{"gone":true}', { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });
  return new Response(noGame, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
}

// Save the fan page once the game is final, and again whenever the box score changes after that (stat fixes).
async function snapshot(env, origin, host) {
  const sr = await fetch(origin + '/summary.json', { headers: { 'cache-control': 'no-cache' } });
  if (sr.status !== 200) return;
  const sum = await sr.json();
  if (!sum.final || !sum.finalAt) return;
  const until = sum.finalAt + DAY;
  if (until - Date.now() < 120000) return; // already past (or about to pass) the 24 hours
  const expiration = Math.floor(until / 1000);
  const meta = (await env.SNAP.get(host + '|meta', 'json')) || {};
  const fr = await fetch(origin + '/fans.json', { headers: { 'cache-control': 'no-cache' } });
  if (fr.status !== 200) return;
  const etag = fr.headers.get('etag') || '';
  const fresh = meta.finalAt !== sum.finalAt;
  if (!fresh && meta.etag === etag && etag) return; // nothing new since the last save

  const put = (path, body, type, extra) => env.SNAP.put(host + '|' + path, body, { expiration, metadata: Object.assign({ type }, extra || {}) });
  await put('/fans.json', await fr.arrayBuffer(), 'application/json', { etag });
  await put('/summary.json', JSON.stringify(sum), 'application/json');
  if (fresh) {
    // the page itself, its fonts and the two logos only change between games
    const paths = PAGES.slice(0, 1).concat(['/fonts/fonts.css']);
    for (const side of ['away', 'home']) if (sum[side] && sum[side].logo) paths.push(sum[side].logo);
    const css = await fetch(origin + '/fonts/fonts.css');
    if (css.ok) for (const m of (await css.clone().text()).matchAll(/url\(\s*['"]?([^'")]+\.woff2)['"]?\s*\)/g)) paths.push(new URL(m[1], origin + '/fonts/fonts.css').pathname);
    for (const p of paths) {
      const r = p === '/fonts/fonts.css' ? css : await fetch(origin + p);
      if (r.ok) await put(p, await r.arrayBuffer(), r.headers.get('content-type') || 'application/octet-stream');
    }
  }
  await env.SNAP.put(host + '|meta', JSON.stringify({ finalAt: sum.finalAt, etag }), { expiration });
}

async function fromSnapshot(env, host, url, request) {
  const meta = await env.SNAP.get(host + '|meta', 'json');
  if (!meta || !meta.finalAt || Date.now() - meta.finalAt > DAY) return null;
  let key = url.pathname + (url.pathname.startsWith('/logo/') ? url.search : '');
  if (key === '/fans') key = '/';
  const hit = await env.SNAP.getWithMetadata(host + '|' + key, 'arrayBuffer');
  if (!hit || !hit.value) return null;
  const md = hit.metadata || {};
  const headers = { 'content-type': md.type || 'application/octet-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*', 'x-saved-copy': '1' };
  if (md.etag) {
    headers.etag = md.etag;
    if (request.headers.get('if-none-match') === md.etag) return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === 'HEAD' ? null : hit.value, { status: 200, headers });
}
