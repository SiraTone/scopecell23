// cellscope.live/api/wx/<source>/<path>?<query>  ->  cached, allow-listed weather data.
//
// Every Live Observations page load goes through here instead of calling the Iowa State Mesonet or api.weather.gov
// directly, so upstream sees roughly one request per cache window no matter how many people are watching.
//
//   /api/wx/iem/api/1/currents.json?networkclass=ASOS&country=US     current obs (2 min)
//   /api/wx/iem/api/1/obhistory.json?station=LEX&network=KY_ASOS&date=2026-12-13&full=1
//   /api/wx/iem/api/1/daily.json?station=LEX&network=KY_ASOS&year=2026&month=12
//   /api/wx/nws/points/38.04,-84.6                                   grid lookup (7 days)
//   /api/wx/nws/gridpoints/LMK/91,71/forecast[/hourly]               forecast (15 min)
//   /api/wx/nws/alerts/active?point=38.04,-84.6                      alerts (60 s)
//
// How it protects upstream:
//   * allow-list of paths and query parameters, values validated, parameters sorted so equivalent requests share one entry
//   * coordinates rounded to 3 decimals (about 110 m) so nearby visitors share entries
//   * edge cache with a TTL per endpoint; past days of history are immutable and cached for a week
//   * stale-while-revalidate: after the TTL one visitor refreshes in the background while everyone else gets the cached copy
//   * concurrent misses inside one isolate share a single upstream request
//   * after an upstream error or 429 we stop calling that source for a while and serve the stale copy
const UA = 'CellScope/1.0 (+https://cellscope.live)';
const ORIGINS = { iem: 'https://mesonet.agron.iastate.edu/', nws: 'https://api.weather.gov/' };
const DAY = 86400;
const todayUTC = () => new Date().toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY * 1000).toISOString().slice(0, 10);

const V = {
  id: /^[A-Za-z0-9_.-]{1,24}$/,
  ids: /^[A-Za-z0-9_.,%20 -]{1,200}$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  flag: /^[01]$/,
  year: /^\d{4}$/,
  month: /^(1[0-2]|[1-9])$/,
  state: /^[A-Z]{2}$/,
  wfo: /^[A-Z]{3,4}$/,
  point: /^-?\d{1,3}(\.\d{1,6})?,-?\d{1,3}(\.\d{1,6})?$/,
  status: /^(actual|exercise|system|test|draft)$/,
};

// source -> [ { re (path), params: {name: validator}, ttl(query, path), fix?(query) } ]
const RULES = {
  iem: [
    { re: /^api\/1\/currents\.json$/, params: { network: V.id, networkclass: V.id, country: V.state, state: V.state, wfo: V.wfo }, need: ['network|networkclass|state|wfo'], ttl: (q) => (q.state ? 180 : 120) },
    { re: /^api\/1\/obhistory\.json$/, params: { station: V.id, network: V.id, date: V.date, full: V.flag }, need: ['station', 'network', 'date'], ttl: (q) => (q.date < addDays(todayUTC(), -2) ? 7 * DAY : 300) },
    { re: /^api\/1\/daily\.json$/, params: { station: V.id, network: V.id, year: V.year, month: V.month }, need: ['station', 'network', 'year', 'month'], ttl: (q) => (q.year + '-' + String(q.month).padStart(2, '0') >= todayUTC().slice(0, 7) ? 3600 : 7 * DAY) },
  ],
  nws: [
    { re: /^points\/-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/, params: {}, ttl: () => 7 * DAY, roundPath: true },
    { re: /^gridpoints\/[A-Z]{3}\/\d{1,3},\d{1,3}\/forecast(\/hourly)?$/, params: {}, ttl: () => 900 },
    { re: /^alerts\/active$/, params: { point: V.point, event: V.ids, status: V.status }, ttl: () => 60 },
  ],
};

const inflight = new Map();   // cache key -> Promise<Response> (one upstream call per isolate per key)
const coolDown = new Map();   // source -> epoch ms before which we do not call upstream

const json = (status, body, extra) => new Response(JSON.stringify(body), { status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }, extra || {}) });
const round3 = (n) => (Math.round(parseFloat(n) * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');

function resolve(url) {
  const m = url.pathname.match(/^\/api\/wx\/(iem|nws)\/(.+)$/);
  if (!m) return null;
  const source = m[1]; let path = m[2];
  if (path.split('/').some((s) => s === '' || s === '.' || s === '..')) return { error: 'bad path' };
  const rule = RULES[source].find((r) => r.re.test(path));
  if (!rule) return { error: 'endpoint not allowed' };
  const q = {};
  for (const [k, v] of url.searchParams) {
    if (!rule.params[k]) return { error: 'parameter not allowed: ' + k };
    if (!rule.params[k].test(v)) return { error: 'bad value for ' + k };
    q[k] = v;
  }
  for (const need of rule.need || []) if (!need.split('|').some((k) => q[k] != null)) return { error: 'missing ' + need };
  if (q.point) q.point = q.point.split(',').map(round3).join(',');
  if (rule.roundPath) path = path.replace(/^points\/(.+),(.+)$/, (_, a, b) => 'points/' + round3(a) + ',' + round3(b));
  const qs = Object.keys(q).sort().map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(q[k]).replace(/%2C/gi, ',')).join('&');
  return { source, path, qs, q, rule, ttl: rule.ttl(q) };
}

async function fetchUpstream(r, env) {
  const until = coolDown.get(r.source) || 0;
  if (Date.now() < until) throw Object.assign(new Error('cooling down'), { cool: true });
  const up = ORIGINS[r.source] + r.path + (r.qs ? '?' + r.qs : '');
  const res = await fetch(up, { headers: { 'User-Agent': (env && env.UA) || UA, Accept: r.source === 'nws' ? 'application/geo+json' : 'application/json' }, cf: { cacheTtl: 0 } });
  if (res.status === 429 || res.status >= 500) {
    const ra = parseInt(res.headers.get('Retry-After') || '', 10);
    coolDown.set(r.source, Date.now() + (Number.isFinite(ra) ? Math.min(ra, 300) : 30) * 1000);
    throw Object.assign(new Error('upstream ' + res.status), { status: res.status });
  }
  return res;
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Max-Age': '86400' } });
    if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'method not allowed' });
    const url = new URL(request.url);
    if (url.pathname === '/api/wx/health') return json(200, { ok: true, sources: Object.keys(ORIGINS), cooldown: [...coolDown.entries()] });
    const r = resolve(url);
    if (!r) return json(404, { error: 'not found' });
    if (r.error) return json(400, { error: r.error });

    const cache = caches.default, swr = r.ttl >= DAY ? DAY : Math.min(3600, Math.max(120, r.ttl * 2));
    const key = new Request('https://cellscope.live/__wx/' + r.source + '/' + r.path + (r.qs ? '?' + r.qs : ''), { method: 'GET' });
    const hit = await cache.match(key);
    const out = (res, state) => {
      const h = new Headers(res.headers);
      for (const k of ['x-cs-fetched', 'x-cs-ttl', 'set-cookie']) h.delete(k);
      h.set('Cache-Control', 'public, max-age=' + Math.min(r.ttl, 3600)); h.set('Access-Control-Allow-Origin', '*'); h.set('X-Content-Type-Options', 'nosniff'); h.set('X-CS-Cache', state);
      return new Response(request.method === 'HEAD' ? null : res.body, { status: res.status, headers: h });
    };
    const refresh = () => {
      let p = inflight.get(key.url);
      if (!p) {
        p = (async () => {
          const up = await fetchUpstream(r, env);
          const body = await up.arrayBuffer();
          const ok = up.ok, lifetime = ok ? r.ttl + swr : 300;   // negative answers (404 outside NWS coverage etc.) are kept briefly
          const res = new Response(body, { status: up.status, headers: { 'Content-Type': up.headers.get('Content-Type') || 'application/json', 'Cache-Control': 'public, max-age=' + lifetime, 'x-cs-fetched': String(Date.now()), 'x-cs-ttl': String(ok ? r.ttl : 300) } });
          ctx.waitUntil(cache.put(key, res.clone()));
          return res;
        })().finally(() => inflight.delete(key.url));
        inflight.set(key.url, p);
      }
      return p.then((res) => res.clone());
    };

    if (hit) {
      const age = (Date.now() - Number(hit.headers.get('x-cs-fetched'))) / 1000, ttl = Number(hit.headers.get('x-cs-ttl')) || r.ttl;
      if (age <= ttl) return out(hit, 'HIT');
      if (age <= ttl + swr) { ctx.waitUntil(refresh().catch(() => {})); return out(hit, 'STALE'); }
    }
    try { return out(await refresh(), hit ? 'REFRESH' : 'MISS'); }
    catch (e) {
      if (hit) return out(hit, 'STALE-ERROR');
      return json(e.cool ? 503 : 502, { error: 'upstream unavailable' }, { 'Retry-After': '30' });
    }
  },
};
