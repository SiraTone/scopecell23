// cellscope.live/data/<branch>/<path> -> data branches of the site repo.
// Serves model images and JSON from our own domain so no third-party
// storage URL ever appears in the page, the network tab, or a dragged image.
const ORIGIN = 'https://raw.githubusercontent.com/SiraTone/scopecell23/refs/heads/';
const BRANCHES = new Set(['cstor-data', 'cstor-archive', 'svr-data', 'svr-archive', 'kynet-data', 'kynow-data']);
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', json: 'application/json; charset=utf-8', geojson: 'application/json; charset=utf-8', gz: 'application/gzip', bin: 'application/octet-stream', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8' };

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/data\/([a-z0-9-]+)\/(.+)$/);
    if (!m || !BRANCHES.has(m[1]) || m[2].split('/').some((s) => s === '' || s === '.' || s === '..')) return new Response('Not found', { status: 404 });
    const ext = (m[2].split('.').pop() || '').toLowerCase();
    if (!TYPES[ext]) return new Response('Not found', { status: 404 });
    const isImage = /^(png|jpe?g|webp|gif)$/.test(ext);
    // JSON and live .gz frames change often; images are versioned by query string.
    const ttl = isImage ? 300 : 60;
    const cache = caches.default;
    const key = new Request(url.toString(), { method: 'GET' });
    let res = await cache.match(key);
    if (!res) {
      const up = await fetch(ORIGIN + m[1] + '/' + m[2], { cf: { cacheTtl: ttl, cacheEverything: true } });
      if (!up.ok) return new Response('Not found', { status: up.status === 404 ? 404 : 502, headers: { 'Cache-Control': 'no-store' } });
      res = new Response(up.body, {
        status: 200,
        headers: {
          'Content-Type': TYPES[ext],
          'Cache-Control': 'public, max-age=' + ttl,
          'Access-Control-Allow-Origin': '*',
          'X-Content-Type-Options': 'nosniff',
        },
      });
      ctx.waitUntil(cache.put(key, res.clone()));
    }
    return request.method === 'HEAD' ? new Response(null, { headers: res.headers }) : res;
  },
};
