// The Cloudflare Worker "rebel-live" that serves 1rebelathleticsstats.com.
// It shows hub/index.html from this GitHub repository, so changing the game list is just a commit
// (fans see it within about a minute). Paste this into the Worker's code editor only if it's ever recreated.
export default {
  async fetch() {
    const r = await fetch('https://raw.githubusercontent.com/aaronjaillet/courtside-stat-desk/main/hub/index.html', { cf: { cacheTtl: 60, cacheEverything: true } });
    return new Response(await r.text(), { status: r.ok ? 200 : 502, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
  },
};
