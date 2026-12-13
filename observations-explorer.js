/* CellScope Live Observations: Station Explorer.
   Full-screen charts (hover crosshair, drag-to-zoom, legend toggles, PNG export), data tables, a daily-summary archive
   and CSV / JSON export for one station or for every station on the map. Uses the Iowa State Mesonet obhistory and
   daily APIs (open CORS). Loaded after observations.js, which exposes window.CSObs. */
(() => {
  'use strict';
  const O = window.CSObs; if (!O) return;
  const { S, map, API, getJson, num, esc, title, CLASSES, conv, fT, fW, fVis, fRain, fPres, compass, beaufort, ramp, WIND_STOPS, ageMin, clamp, median, select, decodeWx } = O;
  const $ = (id) => document.getElementById(id);

  const X = {
    mode: null, s: null, tab: 'charts', range: '24h', from: '', to: '', obs: [], rng: [0, 0], daily: [], dFrom: '', dTo: '', tok: 0, dtok: 0,
    hide: new Set(), zoom: null, charts: [], page: 0, sortK: 'ts', sortDir: -1, onlyFull: true, showRaw: false, csvUnits: 'raw', prog: '', errs: 0,
    dPage: 0, dSortK: 'date', dSortDir: -1, st: { scope: 'view', q: '', sortK: 'name', sortDir: 1, page: 0 }, loadedDaily: false,
  };
  const RANGES = { '24h': 1, '3d': 3, '7d': 7, '14d': 14, '31d': 31 };

  /* ------------------------------------------------------------ time (station local) */
  const OFF = () => (X.s && X.s.off) || 0;
  const dtf = (o) => new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: 'UTC' }, o));
  const F = { h: dtf({ hour: 'numeric' }), full: dtf({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), md: dtf({ month: 'short', day: 'numeric' }), mdy: dtf({ year: 'numeric', month: 'short', day: 'numeric' }), t: dtf({ hour: 'numeric', minute: '2-digit' }), wmd: dtf({ weekday: 'short', month: 'short', day: 'numeric' }) };
  const loc = (ts, f) => F[f].format(new Date(ts + OFF()));
  const isoLocal = (ts) => new Date(ts + OFF()).toISOString().slice(0, 16).replace('T', ' ');
  const dayOf = (ts) => new Date(ts + OFF()).toISOString().slice(0, 10);
  const dayStart = (d) => Date.parse(d + 'T00:00:00Z') - OFF();
  const tzLabel = () => { const m = OFF() / 3600e3; return 'UTC' + (m >= 0 ? '+' : '-') + Math.abs(m).toString().replace(/\.5$/, ':30'); };
  const rangeTs = () => {
    const now = Date.now();
    if (X.range === 'custom') return [dayStart(X.from), Math.min(dayStart(X.to) + 864e5, now)];
    return [now - RANGES[X.range] * 864e5, now];
  };
  const daysIn = ([a, b]) => { const o = []; for (let t = dayStart(dayOf(a)); t <= b; t += 864e5) o.push(dayOf(t + 432e5)); return [...new Set(o)]; };
  const rangeText = () => (X.range === 'custom' ? X.from + ' to ' + X.to : X.range === '24h' ? 'last 24 hours' : 'last ' + RANGES[X.range] + ' days');

  /* ------------------------------------------------------------ data */
  const bound = (v, lo, hi) => (v == null || v < lo || v > hi ? null : v);
  function normRow(r) {
    const ts = Date.parse(r.utc_valid); if (!Number.isFinite(ts)) return null;
    const sky = [1, 2, 3, 4].map((i) => [r['skyc' + i], num(r['skyl' + i])]);
    let ceil = null; for (const [c, h] of sky) if ((c === 'BKN' || c === 'OVC' || c === 'VV') && h != null) ceil = ceil == null ? h : Math.min(ceil, h);
    const o = {
      ts, t: bound(num(r.tmpf), -90, 140), td: bound(num(r.dwpf), -100, 100), rh: bound(num(r.relh), 0, 105), feel: bound(num(r.feel), -120, 170),
      dir: bound(num(r.drct), 0, 360), kt: bound(num(r.sknt), 0, 250), gust: bound(num(r.gust), 0, 250), vis: bound(num(r.vsby), 0, 100),
      mslp: bound(num(r.mslp), 850, 1090), alti: bound(num(r.alti), 25, 32), p1: bound(num(r.p01i != null ? r.p01i : r.phour), 0, 20), srad: bound(num(r.srad), 0, 1500), ceil,
      soilT: [2, 4, 8, 20, 40].map((d) => bound(num(r['soilt' + d]), -40, 160)), soilM: [2, 4, 8, 20, 40].map((d) => bound(num(r['soilm' + d]), 0, 100)),
      wx: r.wxcodes || '', raw: r.raw || '',
    };
    if (o.rh == null && o.t != null && o.td != null) { const a = (x) => Math.exp(17.625 * x / (243.04 + x)); o.rh = clamp(100 * a((o.td - 32) / 1.8) / a((o.t - 32) / 1.8), 0, 100); }
    return o;
  }
  const cache = new Map();
  async function fetchDay(s, day) {
    const key = s.net + ':' + s.id + ':' + day, c = cache.get(key), settled = day < dayOf(Date.now() - 48 * 3600e3);
    if (c && (settled || Date.now() - c.t < 10 * 60e3)) return c.rows;
    try {
      const d = await getJson(API + '/obhistory.json?station=' + encodeURIComponent(s.id) + '&network=' + encodeURIComponent(s.net) + '&date=' + day + '&full=1');
      const rows = d.data.map(normRow).filter(Boolean); cache.set(key, { t: Date.now(), rows }); return rows;
    } catch (e) { if (c) return c.rows; throw e; }
  }
  async function pool(items, n, fn) { const q = items.slice(); await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }
  async function loadObs() {
    const tok = ++X.tok, s = X.s, rng = rangeTs(), days = daysIn(rng), out = []; let done = 0, errs = 0;
    X.prog = 'Loading ' + days.length + ' day' + (days.length > 1 ? 's' : '') + '...'; paintProg();
    await pool(days, 6, async (d) => { try { out.push(...await fetchDay(s, d)); } catch (e) { errs++; } done++; if (tok === X.tok) { X.prog = done < days.length ? 'Loading ' + done + '/' + days.length + ' days...' : ''; paintProg(); } });
    if (tok !== X.tok) return;
    const seen = new Set();
    X.obs = out.filter((r) => r.ts >= rng[0] && r.ts <= rng[1] && !seen.has(r.ts) && seen.add(r.ts)).sort((a, b) => a.ts - b.ts);
    X.rng = rng; X.errs = errs; X.zoom = null; X.page = 0; X.prog = ''; renderBody(); paintProg();
  }
  const mkey = (d) => d.slice(0, 7);
  async function loadDaily() {
    const tok = ++X.dtok, s = X.s;
    const [fy, fm] = X.dFrom.split('-').map(Number), [ty, tm] = X.dTo.split('-').map(Number), months = [];
    for (let y = fy, m = fm; y < ty || (y === ty && m <= tm); m++) { if (m > 12) { m = 1; y++; if (y > ty) break; } months.push([y, m]); if (months.length >= 24) break; }
    const out = []; let done = 0, errs = 0; X.prog = 'Loading ' + months.length + ' months...'; paintProg();
    await pool(months, 4, async ([y, m]) => {
      try { const d = await getJson(API + '/daily.json?station=' + encodeURIComponent(s.id) + '&network=' + encodeURIComponent(s.net) + '&year=' + y + '&month=' + m); out.push(...d.data); } catch (e) { errs++; }
      done++; if (tok === X.dtok) { X.prog = done < months.length ? 'Loading ' + done + '/' + months.length + ' months...' : ''; paintProg(); }
    });
    if (tok !== X.dtok) return;
    X.daily = out.filter((r) => r.date && ['max_tmpf', 'min_tmpf', 'precip', 'max_gust', 'avg_sknt'].some((k) => num(r[k]) != null)).map((r) => ({
      date: r.date, hi: num(r.max_tmpf), lo: num(r.min_tmpf), precip: num(r.precip), snow: num(r.snow), snowd: num(r.snowd), gust: num(r.max_gust), avgw: num(r.avg_sknt), vdir: num(r.vector_avg_drct),
      minrh: num(r.min_rh), maxrh: num(r.max_rh), maxdw: num(r.max_dwpf), mindw: num(r.min_dwpf), minfeel: num(r.min_feel), maxfeel: num(r.max_feel), est: !!(r.precip_est || r.tmpf_est),
    })).sort((a, b) => (a.date < b.date ? -1 : 1));
    X.loadedDaily = true; X.dErrs = errs; X.zoom = null; X.dPage = 0; X.prog = ''; renderBody(); paintProg();
  }

  /* ------------------------------------------------------------ chart engine */
  const bs = (arr, t) => { let lo = 0, hi = arr.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m][0] < t) lo = m + 1; else hi = m; } return lo; };
  function niceTicks(lo, hi, n) {
    const span = hi - lo || 1, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), nr = raw / mag, step = (nr < 1.5 ? 1 : nr < 3 ? 2 : nr < 7 ? 5 : 10) * mag, t = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) t.push(+v.toFixed(10));
    return t;
  }
  function timeTicks(t0, t1, w) {
    const H = 3600e3, D = 864e5, steps = [H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 3 * D, 7 * D, 14 * D], target = Math.max(3, Math.floor(w / 95)), span = t1 - t0, off = OFF();
    const step = steps.find((s) => span / s <= target) || steps[steps.length - 1], out = [];
    for (let t = Math.ceil((t0 + off) / step) * step - off; t <= t1; t += step) out.push([t, step, (t + off) % D === 0]);
    return out;
  }
  function domain(c, ax, x0, x1) {
    const A = c.axes[ax]; if (!A) return null;
    let lo = Infinity, hi = -Infinity;
    for (const sr of c.series) {
      if (sr.axis !== ax || X.hide.has(c.id + ':' + sr.id)) continue;
      for (const p of sr.data) { if (p[0] < x0 || p[0] > x1) continue; for (let i = 1; i < p.length; i++) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; } }
      if (sr.type === 'bars' || sr.type === 'area') { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    }
    if (!Number.isFinite(lo)) { lo = A.min != null ? A.min : 0; hi = A.max != null ? A.max : 1; }
    if (A.min != null) lo = A.min; if (A.max != null) hi = A.max;
    const ms = A.minSpan || 1e-6;
    if (hi - lo < ms) { const m = (hi + lo) / 2; lo = A.min != null ? A.min : m - ms / 2; hi = A.max != null ? A.max : lo + ms; }
    const pad = (hi - lo) * 0.07; if (A.min == null) lo -= pad; if (A.max == null) hi += pad;
    return [lo, hi];
  }
  const dom = (c) => X.zoom || [c.t0, c.t1];
  const median1 = (arr) => { if (arr.length < 2) return 3600e3; const d = []; for (let i = 1; i < Math.min(arr.length, 400); i++) d.push(arr[i][0] - arr[i - 1][0]); return median(d.filter((x) => x > 0)) || 3600e3; };

  function mkChart(cfg) {
    cfg.series = cfg.series.filter((s) => s.data.length);
    if (!cfg.series.length) return null;
    cfg.series.forEach((s) => { s.med = median1(s.data); s.gap = Math.max(2.5 * 3600e3, 3 * s.med); });
    const el = document.createElement('div'); el.className = 'xc';
    el.innerHTML = '<div class="xc-head"><b>' + esc(cfg.title) + '</b><span class="legend"></span><span class="grow"></span><button class="btn small png" type="button">PNG</button></div><div class="xc-body"><canvas></canvas><div class="xc-tip hidden"></div></div>' + (cfg.hint ? '<p class="hint">' + esc(cfg.hint) + '</p>' : '');
    const cv = el.querySelector('canvas'), tip = el.querySelector('.xc-tip'), legend = el.querySelector('.legend');
    legend.innerHTML = cfg.series.filter((s) => s.legend !== false).map((s) => '<button type="button" class="lg" data-s="' + esc(s.id) + '"><i style="background:' + s.color + '"></i>' + esc(s.name) + '</button>').join('');
    const c = { cfg, el, cv, tip, bc: document.createElement('canvas'), w: 0, h: cfg.h || 250, pl: 58, pr: cfg.axes.r ? 58 : 14, pt: 10, pb: 26, geo: null };
    const sync = () => legend.querySelectorAll('.lg').forEach((b) => b.classList.toggle('off', X.hide.has(cfg.id + ':' + b.dataset.s)));
    legend.addEventListener('click', (e) => { const b = e.target.closest('.lg'); if (!b) return; const k = cfg.id + ':' + b.dataset.s; if (X.hide.has(k)) X.hide.delete(k); else X.hide.add(k); sync(); c.draw(); });
    el.querySelector('.png').addEventListener('click', () => pngOf(c));
    c.draw = () => drawChart(c);
    c.sync = sync;
    attach(c);
    return c;
  }

  function drawChart(c) {
    const cfg = c.cfg, dpr = window.devicePixelRatio || 1, w = Math.max(280, c.cv.parentNode.clientWidth || 600), h = c.h; c.w = w;
    c.cv.width = w * dpr; c.cv.height = h * dpr; c.cv.style.height = h + 'px'; c.bc.width = w * dpr; c.bc.height = h * dpr;
    const g = c.bc.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const [x0, x1] = dom(c), pl = c.pl, pr = c.pr, pt = c.pt, pb = c.pb, pw = w - pl - pr, ph = h - pt - pb;
    const X_ = (t) => pl + (t - x0) / (x1 - x0) * pw, dl = domain(c, 'l', x0, x1), dr = domain(c, 'r', x0, x1);
    const Yl = dl ? (v) => pt + (1 - (v - dl[0]) / (dl[1] - dl[0])) * ph : null, Yr = dr ? (v) => pt + (1 - (v - dr[0]) / (dr[1] - dr[0])) * ph : null;
    c.geo = { x0, x1, pl, pw, pt, ph, dl, dr };
    g.font = '11px "JetBrains Mono", monospace'; g.textBaseline = 'middle';
    // y grid and labels
    const gridAx = dl ? 'l' : 'r', gd = dl || dr, gY = dl ? Yl : Yr, gA = cfg.axes[gridAx];
    const lt = gA.ticks || niceTicks(gd[0], gd[1], Math.max(3, Math.floor(ph / 42)));
    g.strokeStyle = '#1a2840'; g.lineWidth = 1; g.fillStyle = '#8ea1bb'; g.textAlign = 'right';
    for (const v of lt) { const y = Math.round(gY(v)) + 0.5; if (y < pt - 1 || y > pt + ph + 1) continue; g.beginPath(); g.moveTo(pl, y); g.lineTo(pl + pw, y); g.stroke(); if (dl) g.fillText(gA.tickLabel ? gA.tickLabel(v) : gA.fmt(v), pl - 7, y); }
    if (dr) { const A = cfg.axes.r, rt = A.ticks || niceTicks(dr[0], dr[1], Math.max(3, Math.floor(ph / 42))); g.textAlign = 'left'; for (const v of rt) { const y = Yr(v); if (y < pt - 1 || y > pt + ph + 1) continue; g.fillText(A.fmt(v), pl + pw + 7, y); } if (!dl) { g.textAlign = 'right'; } }
    // axis titles
    g.save(); g.fillStyle = '#6f84a3'; g.font = '11px Inter, sans-serif'; g.textAlign = 'center';
    if (dl && cfg.axes.l.label) { g.translate(12, pt + ph / 2); g.rotate(-Math.PI / 2); g.fillText(cfg.axes.l.label, 0, 0); }
    g.restore();
    if (dr && cfg.axes.r.label) { g.save(); g.fillStyle = '#6f84a3'; g.font = '11px Inter, sans-serif'; g.textAlign = 'center'; g.translate(w - 11, pt + ph / 2); g.rotate(Math.PI / 2); g.fillText(cfg.axes.r.label, 0, 0); g.restore(); }
    // x grid
    g.textBaseline = 'alphabetic'; g.textAlign = 'center';
    for (const [t, step, mid] of timeTicks(x0, x1, pw)) {
      const x = Math.round(X_(t)) + 0.5; if (x < pl - 1 || x > pl + pw + 1) continue;
      g.strokeStyle = mid ? '#2a3d5c' : '#16233a'; g.beginPath(); g.moveTo(x, pt); g.lineTo(x, pt + ph); g.stroke();
      const lab = step >= 864e5 || mid ? loc(t + 36e5 * 0, 'md') : loc(t, 'h');
      g.fillStyle = mid || step >= 864e5 ? '#cfe0f5' : '#8ea1bb'; g.font = (mid || step >= 864e5 ? '600 ' : '') + '11px "JetBrains Mono", monospace'; g.fillText(lab, clamp(x, pl + 16, pl + pw - 16), h - 7);
    }
    g.strokeStyle = '#2a3d5c'; g.strokeRect(pl + 0.5, pt + 0.5, pw, ph);
    // series
    g.save(); g.beginPath(); g.rect(pl, pt - 2, pw, ph + 4); g.clip();
    const order = { band: 0, bars: 1, area: 2, line: 3, step: 3, dots: 4 };
    for (const sr of cfg.series.slice().sort((a, b) => order[a.type] - order[b.type])) {
      if (X.hide.has(cfg.id + ':' + sr.id)) continue;
      const Y = sr.axis === 'r' ? Yr : Yl; if (!Y) continue;
      const i0 = Math.max(0, bs(sr.data, x0) - 1), d = sr.data, base = Y(Math.max(sr.axis === 'r' ? dr[0] : dl[0], Math.min(0, sr.axis === 'r' ? dr[1] : dl[1])));
      g.fillStyle = sr.color; g.strokeStyle = sr.color; g.lineJoin = 'round';
      if (sr.type === 'band') {
        g.globalAlpha = 0.22; g.beginPath(); let started = false;
        for (let i = i0; i < d.length && d[i][0] <= x1 + sr.med; i++) { const x = X_(d[i][0]), y = Y(d[i][2]); if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y); }
        for (let i = Math.min(d.length - 1, bs(d, x1 + sr.med)); i >= i0; i--) g.lineTo(X_(d[i][0]), Y(d[i][1]));
        g.closePath(); g.fill(); g.globalAlpha = 1;
      } else if (sr.type === 'bars') {
        const bw = Math.max(1.5, Math.min(40, (sr.bw || sr.med) / (x1 - x0) * pw * 0.78));
        for (let i = i0; i < d.length && d[i][0] <= x1 + sr.med; i++) { const x = X_(d[i][0]), y = Y(d[i][1]); g.fillRect(x - bw / 2, Math.min(y, base), bw, Math.max(1, Math.abs(base - y))); }
      } else if (sr.type === 'dots') {
        const r = sr.r || 2.1; for (let i = i0; i < d.length && d[i][0] <= x1 + sr.med; i++) { g.beginPath(); g.arc(X_(d[i][0]), Y(d[i][1]), r, 0, 6.2832); g.fill(); }
      } else {   // line, step, area
        const path = new Path2D(); let pen = false, last = 0, firstX = 0, lastX = 0, lastY = 0;
        for (let i = i0; i < d.length; i++) {
          const t = d[i][0], x = X_(t), y = Y(d[i][1]);
          if (pen && t - last > sr.gap) { if (sr.type === 'area') { path.lineTo(lastX, base); path.lineTo(firstX, base); path.closePath(); } pen = false; }
          if (!pen) { path.moveTo(x, y); firstX = x; pen = true; } else if (sr.type === 'step') { path.lineTo(x, lastY); path.lineTo(x, y); } else path.lineTo(x, y);
          last = t; lastX = x; lastY = y; if (t > x1 + sr.med) break;
        }
        if (sr.type === 'area' && pen) { path.lineTo(lastX, base); path.lineTo(firstX, base); path.closePath(); g.globalAlpha = 0.2; g.fill(path); g.globalAlpha = 1; g.stroke(path); }
        else { g.lineWidth = sr.width || (d.length > 1500 ? 1.4 : 1.9); g.stroke(path); }
        if (d.length < 40 && sr.type !== 'area') for (const p of d) { g.beginPath(); g.arc(X_(p[0]), Y(p[1]), 2.4, 0, 6.2832); g.fill(); }
      }
    }
    g.restore();
    c.show(null);
  }

  // hover / zoom handling
  function attach(c) {
    const cv = c.cv; let drag = null;
    const xOf = (e) => e.clientX - cv.getBoundingClientRect().left;
    c.show = (ts, selA, selB) => {
      const dpr = window.devicePixelRatio || 1, g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.drawImage(c.bc, 0, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const G = c.geo; if (!G) return;
      if (selA != null) { g.fillStyle = 'rgba(59,130,246,.22)'; g.strokeStyle = 'rgba(59,130,246,.9)'; g.fillRect(Math.min(selA, selB), G.pt, Math.abs(selB - selA), G.ph); g.strokeRect(Math.min(selA, selB) + 0.5, G.pt + 0.5, Math.abs(selB - selA), G.ph); }
      if (ts == null || ts < G.x0 || ts > G.x1) return;
      const x = Math.round(G.pl + (ts - G.x0) / (G.x1 - G.x0) * G.pw) + 0.5;
      g.strokeStyle = 'rgba(231,238,248,.55)'; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x, G.pt); g.lineTo(x, G.pt + G.ph); g.stroke(); g.setLineDash([]);
      for (const sr of c.cfg.series) {
        if (X.hide.has(c.cfg.id + ':' + sr.id) || sr.legend === false) continue;
        const A = sr.axis === 'r' ? G.dr : G.dl; if (!A) continue; const i = bs(sr.data, ts), p = sr.data[i]; if (!p || Math.abs(p[0] - ts) > Math.max(45 * 60e3, sr.med * 1.5)) continue;
        const v = p[p.length - 1], y = G.pt + (1 - (v - A[0]) / (A[1] - A[0])) * G.ph; g.fillStyle = sr.color; g.strokeStyle = '#0b121c'; g.lineWidth = 2; g.beginPath(); g.arc(x - 0.5, y, 4, 0, 6.2832); g.fill(); g.stroke();
      }
    };
    c.tipAt = (ts, mx, my) => {
      let rows = '';
      for (const sr of c.cfg.series) {
        if (X.hide.has(c.cfg.id + ':' + sr.id) || sr.legend === false) continue;
        const i = bs(sr.data, ts), p = sr.data[i]; if (!p || Math.abs(p[0] - ts) > Math.max(45 * 60e3, sr.med * 1.5)) continue;
        rows += '<div class="tr"><i style="background:' + sr.color + '"></i>' + esc(sr.name) + '<b>' + esc(sr.tfmt ? sr.tfmt(p) : sr.fmt(p[p.length - 1])) + '</b></div>';
      }
      if (!rows) { c.tip.classList.add('hidden'); return; }
      c.tip.innerHTML = '<div class="th">' + esc(c.cfg.daily ? loc(ts, 'wmd') : loc(ts, 'full')) + '</div>' + rows;
      c.tip.classList.remove('hidden');
      const tw = c.tip.offsetWidth; c.tip.style.left = (mx + 16 + tw > c.w ? mx - tw - 16 : mx + 16) + 'px'; c.tip.style.top = Math.max(0, Math.min(my - 20, c.h - c.tip.offsetHeight)) + 'px';
    };
    const snap = (mx) => {
      const G = c.geo; if (!G) return null; const t = G.x0 + (mx - G.pl) / G.pw * (G.x1 - G.x0); let best = null, bd = Infinity;
      for (const sr of c.cfg.series) { if (X.hide.has(c.cfg.id + ':' + sr.id) || !sr.data.length) continue; const i = bs(sr.data, t); for (const k of [i - 1, i]) { const p = sr.data[k]; if (p && Math.abs(p[0] - t) < bd) { bd = Math.abs(p[0] - t); best = p[0]; } } }
      return best;
    };
    cv.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button === 0) { drag = { a: xOf(e), b: xOf(e) }; try { cv.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } } });
    cv.addEventListener('pointermove', (e) => {
      const mx = xOf(e), my = e.clientY - cv.getBoundingClientRect().top, G = c.geo; if (!G) return;
      if (drag) { drag.b = mx; if (Math.abs(drag.b - drag.a) > 4) { c.show(null, drag.a, drag.b); c.tip.classList.add('hidden'); return; } }
      if (mx < G.pl || mx > G.pl + G.pw) { c.tip.classList.add('hidden'); X.charts.forEach((o) => o.show(null)); return; }
      const ts = snap(mx); if (ts == null) return;
      X.charts.forEach((o) => o.show(ts)); c.tipAt(ts, mx, my);
    });
    const end = (e) => {
      if (!drag) return; const G = c.geo, d = drag; drag = null;
      if (Math.abs(d.b - d.a) > 12 && G) { const ta = G.x0 + (Math.min(d.a, d.b) - G.pl) / G.pw * (G.x1 - G.x0), tb = G.x0 + (Math.max(d.a, d.b) - G.pl) / G.pw * (G.x1 - G.x0); if (tb - ta > 20 * 60e3) { X.zoom = [clamp(ta, c.cfg.t0, c.cfg.t1), clamp(tb, c.cfg.t0, c.cfg.t1)]; drawAll(); paintZoom(); return; } }
      c.show(null);
    };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => { if (!drag) { c.tip.classList.add('hidden'); X.charts.forEach((o) => o.show(null)); } });
    cv.addEventListener('dblclick', () => { X.zoom = null; drawAll(); paintZoom(); });
  }
  function drawAll() { X.charts.forEach((c) => c.draw()); }
  function paintZoom() { const b = $('xpZoom'); if (b) b.classList.toggle('hidden', !X.zoom); }

  function pngOf(c) {
    const dpr = window.devicePixelRatio || 1, head = 62, w = c.bc.width, h = c.bc.height + head * dpr, o = document.createElement('canvas'); o.width = w; o.height = h + 22 * dpr;
    const g = o.getContext('2d'); g.fillStyle = '#0b121c'; g.fillRect(0, 0, o.width, o.height); g.scale(dpr, dpr);
    g.fillStyle = '#e7eef8'; g.font = '700 17px Inter, sans-serif'; g.textBaseline = 'alphabetic'; g.fillText(c.cfg.title, 16, 26);
    g.fillStyle = '#8ea1bb'; g.font = '12px Inter, sans-serif'; g.fillText(c.cfg.daily ? X.s.name + ' (' + X.s.id + ') - daily summaries' : title(X.s.name) + ' (' + X.s.id + ', ' + X.s.state + ') - ' + rangeText() + ' - times in station local time (' + tzLabel() + ')', 16, 44);
    let lx = 16; g.font = '12px Inter, sans-serif'; for (const s of c.cfg.series) { if (s.legend === false || X.hide.has(c.cfg.id + ':' + s.id)) continue; g.fillStyle = s.color; g.beginPath(); g.arc(lx + 5, 56, 5, 0, 6.2832); g.fill(); g.fillStyle = '#cfe0f5'; g.fillText(s.name, lx + 15, 60); lx += g.measureText(s.name).width + 36; }
    g.drawImage(c.bc, 0, head, c.bc.width / dpr, c.bc.height / dpr);
    g.fillStyle = '#5d7599'; g.font = '11px Inter, sans-serif'; g.fillText('CellScope Live Observations - data: Iowa State Mesonet, raw and unverified. Not an official product.', 16, head + c.bc.height / dpr + 15);
    o.toBlob((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'cellscope_' + X.s.id + '_' + c.cfg.id + '.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }, 'image/png');
  }

  /* ------------------------------------------------------------ wind rose */
  function windRose(cv, obs) {
    const U = S.U, dpr = window.devicePixelRatio || 1, size = Math.min(330, cv.parentNode.clientWidth || 330), BINS = [[1, 5], [5, 10], [10, 15], [15, 20], [20, 999]];
    cv.width = size * dpr; cv.height = size * dpr; cv.style.width = size + 'px'; cv.style.height = size + 'px';
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, size, size);
    const rows = obs.filter((r) => r.kt != null), N = rows.length; if (!N) return false;
    const sec = Array.from({ length: 16 }, () => new Array(BINS.length).fill(0)); let calm = 0, withDir = 0;
    for (const r of rows) { if (r.kt < 1 || r.dir == null) { calm++; continue; } withDir++; const bi = BINS.findIndex((b) => r.kt >= b[0] && r.kt < b[1]); sec[Math.round(r.dir / 22.5) % 16][bi]++; }
    const totals = sec.map((s) => s.reduce((a, b) => a + b, 0)), mx = Math.max(...totals) / N * 100 || 1, C = size / 2, R = size / 2 - 26, rmax = niceTicks(0, mx, 3).slice(-1)[0] || mx, scale = R / Math.max(rmax, mx);
    g.strokeStyle = '#1d2d47'; g.fillStyle = '#6f84a3'; g.font = '10px "JetBrains Mono", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const v of niceTicks(0, Math.max(rmax, mx), 3).filter((v) => v > 0)) { g.beginPath(); g.arc(C, C, v * scale, 0, 6.2832); g.stroke(); g.fillText(v + '%', C + 2, C - v * scale - 6); }
    for (let a = 0; a < 360; a += 45) { g.beginPath(); g.moveTo(C, C); g.lineTo(C + Math.sin(a * Math.PI / 180) * R, C - Math.cos(a * Math.PI / 180) * R); g.stroke(); }
    const w = (Math.PI * 2 / 16) * 0.82;
    for (let i = 0; i < 16; i++) {
      let acc = 0; const a0 = i * Math.PI / 8 - Math.PI / 2;
      BINS.forEach((b, bi) => {
        const cnt = sec[i][bi]; if (!cnt) return; const r0 = acc / N * 100 * scale; acc += cnt; const r1 = acc / N * 100 * scale, col = ramp(WIND_STOPS, Math.min(b[0] + 3, 40));
        g.fillStyle = 'rgb(' + col.map(Math.round).join(',') + ')'; g.strokeStyle = '#0b121c'; g.lineWidth = 0.8; g.beginPath(); g.arc(C, C, r1, a0 - w / 2, a0 + w / 2); g.arc(C, C, r0, a0 + w / 2, a0 - w / 2, true); g.closePath(); g.fill(); g.stroke();
      });
    }
    g.font = '700 13px Inter, sans-serif'; [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([t, a]) => { g.fillStyle = a === 0 ? '#ff6b5e' : '#e7eef8'; g.fillText(t, C + Math.sin(a * Math.PI / 180) * (R + 15), C - Math.cos(a * Math.PI / 180) * (R + 15)); });
    g.fillStyle = '#0b121c'; g.beginPath(); g.arc(C, C, 17, 0, 6.2832); g.fill(); g.fillStyle = '#8ea1bb'; g.font = '600 10px Inter, sans-serif'; g.fillText('calm', C, C - 4); g.fillStyle = '#fff'; g.font = '600 11px "JetBrains Mono", monospace'; g.fillText((calm / N * 100).toFixed(0) + '%', C, C + 8);
    cv.parentNode.querySelector('.rlg').innerHTML = BINS.map((b, i) => { const col = ramp(WIND_STOPS, Math.min(b[0] + 3, 40)); const lo = conv.w(b[0], U), hi = b[1] > 900 ? null : conv.w(b[1], U); return '<span class="lg" style="cursor:default"><i style="background:rgb(' + col.map(Math.round).join(',') + ')"></i>' + (hi == null ? Math.round(lo) + '+' : Math.round(lo) + '-' + Math.round(hi)) + '</span>'; }).join('') + '<span class="muted small" style="display:block;text-align:center;width:100%">' + (U.w === 'kmh' ? 'km/h' : U.w) + ' - direction the wind blows from</span>';
    return true;
  }

  /* ------------------------------------------------------------ chart builders */
  function obsCharts() {
    const U = S.U, o = X.obs, tu = '°' + U.t, wu = U.w === 'kmh' ? 'km/h' : U.w, du = U.t === 'C' ? 'mm' : 'in', t0 = X.rng[0], t1 = X.rng[1];
    const pts = (k, f) => o.filter((r) => r[k] != null).map((r) => [r.ts, f ? f(r[k]) : r[k]]);
    const T = (v) => conv.t(v, U), W = (v) => conv.w(v, U), base = { t0, t1 };
    const L = (id, name, color, axis, type, data, fmt, extra) => Object.assign({ id, name, color, axis, type, data, fmt }, extra || {});
    const f1 = (u) => (v) => v.toFixed(1) + u, f0 = (u) => (v) => v.toFixed(0) + u;
    const out = [];
    const add = (c) => { const m = mkChart(Object.assign({}, base, c)); if (m) out.push(m); return m; };
    add({ id: 'temp', title: 'Air temperature, dew point & relative humidity', h: 280, axes: { l: { label: 'Temperature, dew point (' + tu + ')', fmt: f0('') }, r: { label: 'Relative humidity (%)', min: 0, max: 100, fmt: f0('') } },
      series: [L('t', 'Air temperature', '#ff7b4f', 'l', 'line', pts('t', T), f1(tu)), L('td', 'Dew point', '#4fd8c8', 'l', 'line', pts('td', T), f1(tu)), L('rh', 'Relative humidity', '#7aa2ff', 'r', 'line', pts('rh'), f0('%'), { width: 1.4 })] });
    if (o.filter((r) => r.feel != null).length > 2) add({ id: 'feel', title: 'Feels like (wind chill / heat index)', h: 240, axes: { l: { label: 'Temperature (' + tu + ')', fmt: f0('') } }, series: [L('t', 'Air temperature', '#ff7b4f', 'l', 'line', pts('t', T), f1(tu), { width: 1.3 }), L('feel', 'Feels like', '#ffd23f', 'l', 'line', pts('feel', T), f1(tu))] });
    add({ id: 'wind', title: 'Wind speed & gusts', h: 260, axes: { l: { label: 'Wind (' + wu + ')', min: 0, minSpan: 8, fmt: f0('') } }, series: [L('kt', 'Wind speed', '#3b82f6', 'l', 'line', pts('kt', W), f1(' ' + wu), { width: 1.5 }), L('gust', 'Gust', '#ff6b5e', 'l', 'dots', pts('gust', W), f0(' ' + wu), { r: 2.4 })] });
    const dirPts = o.filter((r) => r.dir != null && r.kt != null && r.kt >= 1).map((r) => [r.ts, r.dir]);
    const dirC = mkChart(Object.assign({}, base, { id: 'dir', title: 'Wind direction', h: 240, axes: { l: { label: 'Direction (deg)', min: 0, max: 360, ticks: [0, 90, 180, 270, 360], fmt: f0('°'), tickLabel: (v) => ({ 0: 'N', 90: 'E', 180: 'S', 270: 'W', 360: 'N' })[v] } },
      series: [L('d', 'Wind from', '#4fd8c8', 'l', 'dots', dirPts, (v) => compass(v) + ' ' + Math.round(v) + '°', { r: 2.1 })], hint: 'Each dot is the direction the wind was blowing from. Calm winds are left out.' }));
    const roseOk = o.some((r) => r.kt != null);
    if (dirC || roseOk) out.push({ group: 'two', dir: dirC, rose: roseOk });
    add({ id: 'pres', title: 'Pressure', h: 250, axes: { l: { label: 'Pressure (hPa)', minSpan: 4, fmt: f0('') } }, series: [L('slp', 'Sea-level pressure', '#ffd23f', 'l', 'line', pts('mslp'), f1(' hPa')), L('alt', 'Altimeter setting (as hPa)', '#b78bff', 'l', 'line', pts('alti', (v) => v * 33.8639), f1(' hPa'), { width: 1.4 })], hint: 'Altimeter setting is the airport pressure reading corrected to sea level for pilots. It runs close to, but not exactly, sea-level pressure.' });
    if (o.some((r) => r.p1 != null)) {
      let cum = 0; const cumPts = o.filter((r) => r.p1 != null).map((r) => { cum += r.p1; return [r.ts, conv.rain(cum, U)]; });
      add({ id: 'precip', title: 'Precipitation', h: 250, axes: { l: { label: 'Per report (' + du + ')', min: 0, minSpan: U.t === 'C' ? 1 : 0.05, fmt: (v) => v.toFixed(U.t === 'C' ? 1 : 2) }, r: { label: 'Running total (' + du + ')', min: 0, minSpan: U.t === 'C' ? 1 : 0.05, fmt: (v) => v.toFixed(U.t === 'C' ? 1 : 2) } },
        series: [L('p', 'Precip per report', '#6fd3ff', 'l', 'bars', pts('p1', (v) => conv.rain(v, U)), (v) => v.toFixed(U.t === 'C' ? 2 : 3) + ' ' + du, { bw: 3600e3 }), L('c', 'Running total', '#3b82f6', 'r', 'line', cumPts, (v) => v.toFixed(U.t === 'C' ? 1 : 2) + ' ' + du, { width: 1.8 })], hint: 'Adds up the precipitation values the station reported. If hourly reports are missing, the total will read low.' });
    }
    if (o.some((r) => r.vis != null) || o.some((r) => r.ceil != null)) {
      add({ id: 'vis', title: 'Visibility & cloud ceiling', h: 250, axes: { l: { label: 'Visibility (' + (U.t === 'C' ? 'km' : 'mi') + ')', min: 0, minSpan: 4, fmt: f0('') }, r: { label: 'Ceiling (' + (U.t === 'C' ? 'm' : 'ft') + ')', min: 0, minSpan: 1000, fmt: (v) => Math.round(v).toLocaleString() } },
        series: [L('v', 'Visibility', '#b78bff', 'l', 'line', pts('vis', (v) => conv.vis(v, U)), f1(U.t === 'C' ? ' km' : ' mi'), { width: 1.6 }), L('c', 'Cloud ceiling', '#4fd8c8', 'r', 'step', pts('ceil', (v) => (U.t === 'C' ? v * 0.3048 : v)), (v) => Math.round(v).toLocaleString() + (U.t === 'C' ? ' m' : ' ft'), { width: 1.4 })], hint: 'Ceiling is the height of the lowest broken or overcast cloud layer. No line means no ceiling was reported.' });
    }
    add({ id: 'solar', title: 'Solar radiation', h: 220, axes: { l: { label: 'W/m²', min: 0, minSpan: 100, fmt: f0('') } }, series: [L('s', 'Solar radiation', '#ffd23f', 'l', 'area', pts('srad'), f0(' W/m²'))] });
    const DEP = ['2 in', '4 in', '8 in', '20 in', '40 in'], COL = ['#ffd23f', '#ff9a3c', '#4fd8c8', '#4f8bff', '#b78bff'];
    const soil = (key, conv2) => DEP.map((d, i) => L('s' + i, d, COL[i], 'l', 'line', o.filter((r) => r[key][i] != null).map((r) => [r.ts, conv2(r[key][i])]), (v) => v.toFixed(1), { width: 1.5 }));
    add({ id: 'soilT', title: 'Soil temperature by depth', h: 240, axes: { l: { label: 'Soil temperature (' + tu + ')', fmt: f0('') } }, series: soil('soilT', T).map((s) => Object.assign(s, { fmt: (v) => v.toFixed(1) + tu })) });
    add({ id: 'soilM', title: 'Soil moisture by depth', h: 240, axes: { l: { label: 'Volumetric water content (%)', min: 0, minSpan: 10, fmt: f0('') } }, series: soil('soilM', (v) => v).map((s) => Object.assign(s, { fmt: (v) => v.toFixed(1) + '%' })) });
    return out;
  }

  function dailyCharts() {
    const U = S.U, d = X.daily, tu = '°' + U.t, du = U.t === 'C' ? 'mm' : 'in', wu = U.w === 'kmh' ? 'km/h' : U.w;
    if (!d.length) return [];
    const t0 = dayStart(d[0].date), t1 = dayStart(d[d.length - 1].date) + 864e5, base = { t0, t1, daily: true }, noon = (r) => dayStart(r.date) + 432e5;
    const pts = (k, f) => d.filter((r) => r[k] != null).map((r) => [noon(r), f ? f(r[k]) : r[k]]);
    const T = (v) => conv.t(v, U), L = (id, name, color, axis, type, data, fmt, ex) => Object.assign({ id, name, color, axis, type, data, fmt }, ex || {});
    const f1 = (u) => (v) => v.toFixed(1) + u, out = [], add = (c) => { const m = mkChart(Object.assign({}, base, c)); if (m) out.push(m); };
    const bandData = d.filter((r) => r.hi != null && r.lo != null).map((r) => [noon(r), T(r.lo), T(r.hi)]);
    add({ id: 'dtemp', title: 'Daily high & low temperature', h: 280, axes: { l: { label: 'Temperature (' + tu + ')', fmt: (v) => v.toFixed(0) } },
      series: [L('b', 'Daily range', '#ff9a3c', 'l', 'band', bandData, () => '', { legend: false, bw: 864e5 }), L('hi', 'High', '#ff6b4f', 'l', 'line', pts('hi', T), f1(tu), { gap: 4 * 864e5 }), L('lo', 'Low', '#4f8bff', 'l', 'line', pts('lo', T), f1(tu), { gap: 4 * 864e5 })] });
    add({ id: 'ddew', title: 'Daily dew point & humidity range', h: 250, axes: { l: { label: 'Dew point (' + tu + ')', fmt: (v) => v.toFixed(0) }, r: { label: 'Relative humidity (%)', min: 0, max: 100, fmt: (v) => v.toFixed(0) } },
      series: [L('mx', 'Max dew point', '#4fd8c8', 'l', 'line', pts('maxdw', T), f1(tu)), L('mn', 'Min dew point', '#7be3a0', 'l', 'line', pts('mindw', T), f1(tu)), L('rx', 'Max RH', '#7aa2ff', 'r', 'line', pts('maxrh'), f1('%'), { width: 1.2 }), L('rn', 'Min RH', '#b78bff', 'r', 'line', pts('minrh'), f1('%'), { width: 1.2 })] });
    let cum = 0; const cp = d.filter((r) => r.precip != null).map((r) => { cum += r.precip; return [noon(r), conv.rain(cum, U)]; });
    add({ id: 'dprecip', title: 'Daily precipitation', h: 260, axes: { l: { label: 'Per day (' + du + ')', min: 0, minSpan: U.t === 'C' ? 2 : 0.1, fmt: (v) => v.toFixed(U.t === 'C' ? 0 : 2) }, r: { label: 'Running total (' + du + ')', min: 0, minSpan: U.t === 'C' ? 2 : 0.1, fmt: (v) => v.toFixed(U.t === 'C' ? 0 : 1) } },
      series: [L('p', 'Daily precip', '#6fd3ff', 'l', 'bars', pts('precip', (v) => conv.rain(v, U)), (v) => v.toFixed(U.t === 'C' ? 1 : 2) + ' ' + du, { bw: 864e5 }), L('c', 'Running total', '#3b82f6', 'r', 'line', cp, (v) => v.toFixed(U.t === 'C' ? 1 : 2) + ' ' + du, { gap: 4 * 864e5 })] });
    add({ id: 'dwind', title: 'Daily peak gust & average wind', h: 250, axes: { l: { label: 'Wind (' + wu + ')', min: 0, minSpan: 10, fmt: (v) => v.toFixed(0) } },
      series: [L('g', 'Peak gust', '#ff6b5e', 'l', 'bars', pts('gust', (v) => conv.w(v, U)), (v) => v.toFixed(0) + ' ' + wu, { bw: 864e5 }), L('a', 'Average wind', '#3b82f6', 'l', 'line', pts('avgw', (v) => conv.w(v, U)), (v) => v.toFixed(1) + ' ' + wu, { gap: 4 * 864e5 })] });
    if (d.some((r) => r.snow > 0 || r.snowd > 0)) add({ id: 'dsnow', title: 'Snowfall & snow depth', h: 220, axes: { l: { label: 'Inches', min: 0, minSpan: 2, fmt: (v) => v.toFixed(0) } }, series: [L('s', 'Snowfall', '#cfe6ff', 'l', 'bars', pts('snow'), (v) => v.toFixed(1) + ' in', { bw: 864e5 }), L('d', 'Snow depth', '#8ea1bb', 'l', 'line', pts('snowd'), (v) => v.toFixed(0) + ' in')] });
    return out;
  }

  /* ------------------------------------------------------------ stats tiles */
  const tile = (l, v, sub) => '<div><span>' + esc(l) + '</span><strong>' + v + '</strong>' + (sub ? '<em>' + sub + '</em>' : '') + '</div>';
  function obsStats() {
    const U = S.U, o = X.obs, ext = (k, max) => { let b = null; for (const r of o) if (r[k] != null && (b == null || (max ? r[k] > b[k] : r[k] < b[k]))) b = r; return b; };
    const hi = ext('t', true), lo = ext('t', false), gu = ext('gust', true) || ext('kt', true), kts = o.filter((r) => r.kt != null).map((r) => r.kt);
    const pr = o.map((r) => (r.mslp != null ? r.mslp : r.alti != null ? r.alti * 33.8639 : null)).filter((x) => x != null), p1 = o.filter((r) => r.p1 != null).reduce((a, r) => a + r.p1, 0), hasP = o.some((r) => r.p1 != null);
    return '<div class="stats">' + tile('Reports', o.length.toLocaleString(), esc(rangeText()))
      + (hi ? tile('High', fT(hi.t, U), loc(hi.ts, 'full')) : '') + (lo ? tile('Low', fT(lo.t, U), loc(lo.ts, 'full')) : '')
      + (gu ? tile('Peak ' + (gu.gust != null ? 'gust' : 'wind'), fW(gu.gust != null ? gu.gust : gu.kt, U), (gu.dir != null ? compass(gu.dir) + ' - ' : '') + loc(gu.ts, 'full')) : '')
      + (kts.length ? tile('Average wind', fW(kts.reduce((a, b) => a + b, 0) / kts.length, U), beaufort(kts.reduce((a, b) => a + b, 0) / kts.length)) : '')
      + (pr.length ? tile('Pressure range', Math.min(...pr).toFixed(0) + '-' + Math.max(...pr).toFixed(0), 'hPa') : '')
      + (hasP ? tile('Reported precip', fRain(p1, U), 'sum of reports') : '') + '</div>';
  }
  function dailyStats() {
    const U = S.U, d = X.daily; if (!d.length) return '';
    const best = (k, max) => d.filter((r) => r[k] != null).sort((a, b) => (max ? b[k] - a[k] : a[k] - b[k]))[0], avg = (k) => { const a = d.filter((r) => r[k] != null).map((r) => r[k]); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; };
    const wh = best('hi', true), cl = best('lo', false), gu = best('gust', true), pr = d.filter((r) => r.precip != null), tot = pr.reduce((a, r) => a + r.precip, 0), rainy = pr.filter((r) => r.precip >= 0.01).length, sn = d.reduce((a, r) => a + (r.snow || 0), 0), wet = best('precip', true);
    return '<div class="stats">' + tile('Days', d.length, d[0].date + ' to ' + d[d.length - 1].date) + (wh ? tile('Warmest high', fT(wh.hi, U), wh.date) : '') + (cl ? tile('Coldest low', fT(cl.lo, U), cl.date) : '')
      + (avg('hi') != null ? tile('Average high', fT(avg('hi'), U, 1)) : '') + (avg('lo') != null ? tile('Average low', fT(avg('lo'), U, 1)) : '')
      + (pr.length ? tile('Total precip', fRain(tot, U), rainy + ' day' + (rainy === 1 ? '' : 's') + ' with rain') : '') + (wet && wet.precip > 0 ? tile('Wettest day', fRain(wet.precip, U), wet.date) : '') + (sn > 0 ? tile('Snowfall', sn.toFixed(1) + ' in') : '')
      + (gu ? tile('Peak gust', fW(gu.gust, U), gu.date) : '') + '</div>';
  }

  /* ------------------------------------------------------------ tables */
  const OC = [
    { k: 'ts', h: 'Time', l: 1 },
    { k: 't', h: 'Temp', u: (U) => '°' + U.t, f: (v, U) => conv.t(v, U), d: 1, rk: 'temp_f' },
    { k: 'td', h: 'Dew point', u: (U) => '°' + U.t, f: (v, U) => conv.t(v, U), d: 1, rk: 'dewpoint_f' },
    { k: 'rh', h: 'RH', u: () => '%', d: 0, rk: 'rh_pct' },
    { k: 'feel', h: 'Feels like', u: (U) => '°' + U.t, f: (v, U) => conv.t(v, U), d: 1, rk: 'feels_like_f' },
    { k: 'dir', h: 'Wind from', u: () => '°', d: 0, rk: 'wind_dir_deg' },
    { k: 'kt', h: 'Wind', u: (U) => (U.w === 'kmh' ? 'km/h' : U.w), f: (v, U) => conv.w(v, U), d: 0, rk: 'wind_speed_kt' },
    { k: 'gust', h: 'Gust', u: (U) => (U.w === 'kmh' ? 'km/h' : U.w), f: (v, U) => conv.w(v, U), d: 0, rk: 'gust_kt' },
    { k: 'vis', h: 'Visibility', u: (U) => (U.t === 'C' ? 'km' : 'mi'), f: (v, U) => conv.vis(v, U), d: 1, rk: 'visibility_mi' },
    { k: 'ceil', h: 'Ceiling', u: (U) => (U.t === 'C' ? 'm' : 'ft'), f: (v, U) => (U.t === 'C' ? v * 0.3048 : v), d: 0, rk: 'ceiling_ft' },
    { k: 'mslp', h: 'Sea-level pres.', u: () => 'hPa', d: 1, rk: 'slp_hpa' },
    { k: 'alti', h: 'Altimeter', u: () => 'inHg', d: 2, rk: 'altimeter_inhg' },
    { k: 'p1', h: 'Precip', u: (U) => (U.t === 'C' ? 'mm' : 'in'), f: (v, U) => conv.rain(v, U), d: 2, rk: 'precip_in' },
    { k: 'srad', h: 'Solar', u: () => 'W/m²', d: 0, rk: 'solar_wm2' },
  ].concat([0, 1, 2, 3, 4].map((i) => ({ k: 'sT' + i, h: 'Soil T ' + ['2', '4', '8', '20', '40'][i] + ' in', u: (U) => '°' + U.t, f: (v, U) => conv.t(v, U), d: 1, rk: 'soil_temp_' + ['2', '4', '8', '20', '40'][i] + 'in_f', get: (r) => r.soilT[i] })))
    .concat([0, 1, 2, 3, 4].map((i) => ({ k: 'sM' + i, h: 'Soil moist. ' + ['2', '4', '8', '20', '40'][i] + ' in', u: () => '%', d: 1, rk: 'soil_moist_' + ['2', '4', '8', '20', '40'][i] + 'in_pct', get: (r) => r.soilM[i] })))
    .concat([{ k: 'wx', h: 'Weather', l: 1, txt: 1, rk: 'weather_codes' }, { k: 'raw', h: 'Raw report', l: 1, txt: 1, raw: 1, rk: 'raw_report' }]);
  const gv = (c, r) => (c.get ? c.get(r) : r[c.k]);
  const activeCols = () => OC.filter((c) => c.k === 'ts' || (c.raw ? X.showRaw && X.obs.some((r) => r.raw) : X.obs.some((r) => { const v = gv(c, r); return v != null && v !== ''; })));
  const fmtv = (v, c, U) => (v == null ? '' : c.f ? c.f(v, U).toFixed(c.d) : c.d != null ? v.toFixed(c.d) : v);

  function pager(total, per, page, id) {
    const pages = Math.max(1, Math.ceil(total / per));
    return '<div class="pager"><button class="btn small" data-pg="' + id + ':-1"' + (page <= 0 ? ' disabled' : '') + '>Prev</button><span>Page ' + (page + 1) + ' of ' + pages + ' (' + total.toLocaleString() + ' rows)</span><button class="btn small" data-pg="' + id + ':1"' + (page >= pages - 1 ? ' disabled' : '') + '>Next</button></div>';
  }
  function obsTable() {
    const U = S.U, cols = activeCols(), per = 100;
    let rows = X.obs; if (X.onlyFull && rows.some((r) => r.t != null)) rows = rows.filter((r) => r.t != null);
    const col = OC.find((c) => c.k === X.sortK) || OC[0]; rows = rows.slice().sort((a, b) => { const x = gv(col, a), y = gv(col, b); return (x == null) - (y == null) || (x > y ? 1 : x < y ? -1 : 0) * X.sortDir; });
    X.page = Math.min(X.page, Math.max(0, Math.ceil(rows.length / per) - 1));
    const page = rows.slice(X.page * per, X.page * per + per);
    const head = cols.map((c) => '<th data-sk="' + c.k + '" class="' + (c.l ? 'l ' : '') + (X.sortK === c.k ? 'sorted' + (X.sortDir > 0 ? ' asc' : '') : '') + '">' + esc(c.h) + (c.u ? '<small>' + esc(c.u(U)) + '</small>' : '<small>' + (c.k === 'ts' ? 'station local' : '') + '</small>') + '</th>').join('');
    const body = page.map((r) => '<tr>' + cols.map((c) => c.k === 'ts' ? '<td>' + esc(loc(r.ts, 'full')) + '</td>' : c.txt ? '<td class="wxc" title="' + esc(c.raw ? r.raw : r.wx) + '">' + esc(c.raw ? r.raw : decodeWx(r.wx).text.join(', ') || r.wx) + '</td>' : '<td>' + esc(fmtv(gv(c, r), c, U)) + '</td>').join('') + '</tr>').join('');
    return '<div class="xp-bar" style="padding:0 0 10px;border:0;background:none"><label class="sw"><input type="checkbox" id="tbFull"' + (X.onlyFull ? ' checked' : '') + '><span></span>Hourly-style reports only (rows with a temperature)</label><label class="sw"><input type="checkbox" id="tbRaw"' + (X.showRaw ? ' checked' : '') + '><span></span>Show raw report text</label><span class="sp"></span><button class="btn small" id="cpTbl" type="button">Copy table</button></div>'
      + '<div class="dtable-wrap"><table class="dt"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' + pager(rows.length, per, X.page, 'o');
  }
  const DC = [
    { k: 'date', h: 'Date', l: 1 }, { k: 'hi', h: 'High', t: 1 }, { k: 'lo', h: 'Low', t: 1 }, { k: 'precip', h: 'Precip', p: 1 }, { k: 'snow', h: 'Snow', raw: 'in', d: 1 }, { k: 'snowd', h: 'Snow depth', raw: 'in', d: 0 },
    { k: 'gust', h: 'Peak gust', w: 1 }, { k: 'avgw', h: 'Avg wind', w: 1 }, { k: 'maxdw', h: 'Max dew pt', t: 1 }, { k: 'mindw', h: 'Min dew pt', t: 1 }, { k: 'maxrh', h: 'Max RH', raw: '%', d: 0 }, { k: 'minrh', h: 'Min RH', raw: '%', d: 0 }, { k: 'maxfeel', h: 'Max feels', t: 1 }, { k: 'minfeel', h: 'Min feels', t: 1 },
  ];
  const dunit = (c, U) => (c.t ? '°' + U.t : c.p ? (U.t === 'C' ? 'mm' : 'in') : c.w ? (U.w === 'kmh' ? 'km/h' : U.w) : c.raw || '');
  const dval = (c, r, U) => { const v = r[c.k]; if (v == null) return ''; if (c.t) return conv.t(v, U).toFixed(0); if (c.p) return conv.rain(v, U).toFixed(U.t === 'C' ? 1 : 2); if (c.w) return conv.w(v, U).toFixed(0); return c.d != null ? v.toFixed(c.d) : v; };
  function dailyTable() {
    const U = S.U, per = 100, col = DC.find((c) => c.k === X.dSortK) || DC[0], cols = DC.filter((c) => c.k === 'date' || X.daily.some((r) => r[c.k] != null));
    const rows = X.daily.slice().sort((a, b) => { const x = a[col.k], y = b[col.k]; return (x == null) - (y == null) || (x > y ? 1 : x < y ? -1 : 0) * X.dSortDir; });
    X.dPage = Math.min(X.dPage, Math.max(0, Math.ceil(rows.length / per) - 1));
    const head = cols.map((c) => '<th data-dk="' + c.k + '" class="' + (c.l ? 'l ' : '') + (X.dSortK === c.k ? 'sorted' + (X.dSortDir > 0 ? ' asc' : '') : '') + '">' + esc(c.h) + '<small>' + esc(dunit(c, U)) + '</small></th>').join('');
    return '<div class="dtable-wrap" style="max-height:420px"><table class="dt"><thead><tr>' + head + '</tr></thead><tbody>' + rows.slice(X.dPage * per, X.dPage * per + per).map((r) => '<tr>' + cols.map((c) => '<td>' + esc(c.k === 'date' ? r.date : dval(c, r, U)) + (c.k !== 'date' && (c.k === 'precip' || c.k === 'hi' || c.k === 'lo') && r.est ? '*' : '') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' + pager(rows.length, per, X.dPage, 'd') + '<p class="hint">* estimated from incomplete observations.</p>';
  }

  /* stations table */
  const SC = [
    { k: 'name', h: 'Station', l: 1, get: (s) => title(s.name), rk: 'name' }, { k: 'id', h: 'ID', l: 1, get: (s) => s.id, rk: 'station_id' }, { k: 'state', h: 'State', l: 1, get: (s) => s.state, rk: 'state' },
    { k: 'cls', h: 'Network', l: 1, get: (s) => CLASSES[s.cls].label.split(' (')[0], rk: 'network_type' },
    { k: 'age', h: 'Age', u: () => 'min', get: (s) => Math.round(ageMin(s)), d: 0, rk: 'age_min' },
    { k: 't', h: 'Temp', u: (U) => '°' + U.t, f: (v, U) => conv.t(v, U), d: 1, rk: 'temp_f' }, { k: 'td', h: 'Dew point', u: (U) => '°' + U.t, f: (v, U) => conv.t(v, U), d: 1, rk: 'dewpoint_f' }, { k: 'rh', h: 'RH', u: () => '%', d: 0, rk: 'rh_pct' },
    { k: 'feel', h: 'Feels like', u: (U) => '°' + U.t, f: (v, U) => conv.t(v, U), d: 1, rk: 'feels_like_f' }, { k: 'dir', h: 'Wind from', u: () => '°', d: 0, rk: 'wind_dir_deg' },
    { k: 'kt', h: 'Wind', u: (U) => (U.w === 'kmh' ? 'km/h' : U.w), f: (v, U) => conv.w(v, U), d: 0, rk: 'wind_speed_kt' }, { k: 'gust', h: 'Gust', u: (U) => (U.w === 'kmh' ? 'km/h' : U.w), f: (v, U) => conv.w(v, U), d: 0, rk: 'gust_kt' },
    { k: 'mslp', h: 'Sea-level pres.', u: () => 'hPa', d: 1, rk: 'slp_hpa' }, { k: 'vis', h: 'Visibility', u: (U) => (U.t === 'C' ? 'km' : 'mi'), f: (v, U) => conv.vis(v, U), d: 1, rk: 'visibility_mi' },
    { k: 'pday', h: 'Rain today', u: (U) => (U.t === 'C' ? 'mm' : 'in'), f: (v, U) => conv.rain(v, U), d: 2, rk: 'precip_today_in' }, { k: 'wx', h: 'Weather', l: 1, txt: 1, get: (s) => decodeWx(s.wx).text.join(', '), rk: 'weather' },
  ];
  const sget = (c, s) => (c.get ? c.get(s) : s[c.k]);
  function stationRows() {
    const st = X.st; let rows;
    if (st.scope === 'view') { const b = map.getBounds(); rows = (S.fresh || []).filter((s) => b.contains([s.lat, s.lon])); } else rows = S.fresh || [];
    const q = st.q.trim().toLowerCase(); if (q) rows = rows.filter((s) => (s.id + ' ' + s.name + ' ' + s.county + ' ' + s.state).toLowerCase().includes(q));
    const col = SC.find((c) => c.k === st.sortK) || SC[0];
    return rows.slice().sort((a, b) => { const x = sget(col, a), y = sget(col, b); return (x == null || x === '') - (y == null || y === '') || (x > y ? 1 : x < y ? -1 : 0) * st.sortDir; });
  }
  function stationsView() {
    const U = S.U, st = X.st, rows = stationRows(), per = 150; st.page = Math.min(st.page, Math.max(0, Math.ceil(rows.length / per) - 1));
    const head = SC.map((c) => '<th data-ck="' + c.k + '" class="' + (c.l ? 'l ' : '') + (st.sortK === c.k ? 'sorted' + (st.sortDir > 0 ? ' asc' : '') : '') + '">' + esc(c.h) + '<small>' + (c.u ? esc(c.u(U)) : '') + '</small></th>').join('');
    const body = rows.slice(st.page * per, st.page * per + per).map((s) => '<tr class="click" data-k="' + esc(s.key) + '">' + SC.map((c) => '<td' + (c.txt ? ' class="wxc"' : c.l ? ' class="l"' : '') + '>' + esc(c.get && !c.f && c.d == null ? c.get(s) : fmtv(sget(c, s), c, U)) + '</td>').join('') + '</tr>').join('');
    return '<div class="xp-ex" style="margin-bottom:14px"><div class="card"><h3>Export these ' + rows.length.toLocaleString() + ' stations</h3><p>Current observations, one row per station. Includes latitude and longitude.</p><div class="btnrow"><button class="btn" data-ex="stcsv" type="button">Download CSV</button><button class="btn" data-ex="stjson" type="button">Download JSON</button><button class="btn" data-ex="stcopy" type="button">Copy table</button></div></div></div>'
      + '<div class="dtable-wrap"><table class="dt"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' + pager(rows.length, per, st.page, 's') + '<p class="hint">Click a row to open that station\'s charts, tables and archive.</p>';
  }

  /* ------------------------------------------------------------ export */
  const csvCell = (v) => { if (v == null) return ''; const s = String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const toCsv = (head, rows) => head.map(csvCell).join(',') + '\n' + rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
  function download(name, text, mime) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
  function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2600); }
  const stamp = () => new Date().toISOString().slice(0, 10);
  const fname = (kind, ext) => 'cellscope_' + X.s.id + '_' + kind + '_' + (kind === 'daily' ? X.dFrom + '_to_' + X.dTo : X.range === 'custom' ? X.from + '_to_' + X.to : X.range) + '.' + ext;
  function obsExport(kind) {
    const raw = X.csvUnits === 'raw', U = S.U, cols = OC.filter((c) => c.k !== 'ts' && (c.raw ? X.obs.some((r) => r.raw) : X.obs.some((r) => { const v = gv(c, r); return v != null && v !== ''; })));
    const nm = (c) => (raw ? c.rk : c.rk.replace(/_(f|kt|mi|ft|in|inhg|hpa|pct|deg|wm2)$/, '') + (c.u ? '_' + c.u(U).replace('°', '').replace('/', 'per').replace('²', '2') : '')), val = (c, r) => { const v = gv(c, r); if (v == null || v === '') return null; return c.txt ? v : raw ? v : +(c.f ? c.f(v, U) : v).toFixed(c.d != null ? c.d : 2); };
    const head = ['station_id', 'network', 'time_utc', 'time_local'].concat(cols.map(nm));
    const rows = X.obs.map((r) => [X.s.id, X.s.net, new Date(r.ts).toISOString(), isoLocal(r.ts)].concat(cols.map((c) => val(c, r))));
    if (kind === 'csv') download(fname('obs', 'csv'), toCsv(head, rows), 'text/csv'); else if (kind === 'tsv') return head.join('\t') + '\n' + rows.map((r) => r.map((x) => (x == null ? '' : x)).join('\t')).join('\n');
    else download(fname('obs', 'json'), JSON.stringify({ station: { id: X.s.id, network: X.s.net, name: X.s.name, state: X.s.state, lat: X.s.lat, lon: X.s.lon, utc_offset_minutes: OFF() / 60000 }, range: rangeText(), units: raw ? 'original (F, kt, mi, ft, hPa, inHg, in)' : 'display', source: 'Iowa State Mesonet (raw, unverified)', exported: new Date().toISOString(), columns: head, rows }, null, 1), 'application/json');
    return '';
  }
  function dailyExport(kind) {
    const raw = X.csvUnits === 'raw', U = S.U, head = ['station_id', 'network', 'date'].concat(DC.filter((c) => c.k !== 'date').map((c) => c.k + '_' + (raw ? ({ hi: 'f', lo: 'f', precip: 'in', gust: 'kt', avgw: 'kt', maxdw: 'f', mindw: 'f', maxfeel: 'f', minfeel: 'f', snow: 'in', snowd: 'in', maxrh: 'pct', minrh: 'pct' })[c.k] : dunit(c, U).replace('°', '').replace('/', 'per'))));
    const rows = X.daily.map((r) => [X.s.id, X.s.net, r.date].concat(DC.filter((c) => c.k !== 'date').map((c) => (raw ? r[c.k] : dval(c, r, U) === '' ? null : +dval(c, r, U)))));
    if (kind === 'csv') download(fname('daily', 'csv'), toCsv(head, rows), 'text/csv'); else download(fname('daily', 'json'), JSON.stringify({ station: { id: X.s.id, network: X.s.net, name: X.s.name }, range: X.dFrom + ' to ' + X.dTo, exported: new Date().toISOString(), columns: head, rows }, null, 1), 'application/json');
  }
  function stExport(kind) {
    const U = S.U, rows = stationRows(), cols = SC.filter((c) => c.k !== 'age' || true);
    const head = ['station_id', 'name', 'network', 'state', 'lat', 'lon', 'obs_time_utc'].concat(cols.filter((c) => !['name', 'id', 'state', 'cls'].includes(c.k)).map((c) => c.rk + (kind === 'stcsv' || kind === 'stjson' ? '' : '')));
    const data = rows.map((s) => [s.id, s.name, s.net, s.state, s.lat, s.lon, new Date(s.valid).toISOString()].concat(cols.filter((c) => !['name', 'id', 'state', 'cls'].includes(c.k)).map((c) => { const v = sget(c, s); return v == null || v === '' ? null : v; })));
    if (kind === 'stcsv') download('cellscope_stations_' + stamp() + '.csv', toCsv(head, data), 'text/csv');
    else if (kind === 'stjson') download('cellscope_stations_' + stamp() + '.json', JSON.stringify({ exported: new Date().toISOString(), note: 'Original units: F, knots, miles, hPa, inches. Raw and unverified; source Iowa State Mesonet.', columns: head, rows: data }, null, 1), 'application/json');
    else { navigator.clipboard.writeText(head.join('\t') + '\n' + data.map((r) => r.map((x) => (x == null ? '' : x)).join('\t')).join('\n')).then(() => toast('Copied ' + data.length + ' rows'), () => toast('Copy was blocked by the browser')); }
    if (kind !== 'stcopy') toast('Downloaded ' + data.length + ' stations');
  }

  function exportTab() {
    const n = X.obs.length;
    return '<div class="xp-ex"><div class="card"><h3>Observations</h3><p>Every report in the selected range (' + esc(rangeText()) + '): ' + n.toLocaleString() + ' rows with UTC and station-local timestamps.</p>'
      + '<div class="seg" style="margin-bottom:10px"><button type="button" data-cu="raw" class="' + (X.csvUnits === 'raw' ? 'on' : '') + '">Original units</button><button type="button" data-cu="disp" class="' + (X.csvUnits === 'disp' ? 'on' : '') + '">As displayed</button></div>'
      + '<div class="btnrow"><button class="btn" data-ex="ocsv" type="button"' + (n ? '' : ' disabled') + '>Download CSV</button><button class="btn" data-ex="ojson" type="button"' + (n ? '' : ' disabled') + '>Download JSON</button><button class="btn" data-ex="ocopy" type="button"' + (n ? '' : ' disabled') + '>Copy for Excel</button></div><p class="hint" style="margin-top:10px">Original units are °F, knots, miles, feet, hPa, inHg and inches, whatever the page is set to.</p></div>'
      + '<div class="card"><h3>Daily summaries (archive)</h3><p>One row per day: high, low, precipitation, snow, peak gust, average wind, humidity and dew point. Set the month range on the Daily archive tab first.</p><div class="btnrow"><button class="btn" data-ex="dcsv" type="button">Download CSV</button><button class="btn" data-ex="djson" type="button">Download JSON</button></div><p class="hint" style="margin-top:10px">' + (X.loadedDaily ? X.daily.length + ' days loaded (' + esc(X.dFrom + ' to ' + X.dTo) + ').' : 'Not loaded yet. Opening this downloads the last 3 months.') + '</p></div>'
      + '<div class="card"><h3>Charts</h3><p>Every chart on the Charts tab has a PNG button. The picture includes the title, station, time range and legend, and is ready to post or share.</p><p class="hint">Tip: drag across any chart to zoom in. Double-click to reset.</p></div>'
      + '<div class="card"><h3>About this data</h3><p>Collected by the Iowa State Mesonet from NWS, FAA, state and federal networks. Values are raw and unverified; sensors can be wrong, iced over or poorly sited. Obvious impossible values are blanked. Not an official product.</p></div></div>';
  }

  /* ------------------------------------------------------------ shell */
  let root;
  function build() {
    root = document.createElement('div'); root.id = 'xp'; root.className = 'xp hidden'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Station explorer');
    root.innerHTML = '<div class="xp-win"><div class="xp-head"><div class="grow" id="xpTitle"></div><button class="xp-x" id="xpClose" type="button" aria-label="Close">&times;</button></div><div class="xp-bar" id="xpBar"></div><div class="xp-body" id="xpBody"></div></div>';
    document.body.appendChild(root);
    $('xpClose').addEventListener('click', close);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !root.classList.contains('hidden')) close(); });
    root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('input', (e) => { if (e.target.id === 'stQ') { X.st.q = e.target.value; X.st.page = 0; clearTimeout(build.t); build.t = setTimeout(() => { renderBody(); const q = $('stQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 200); } });
    if (window.ResizeObserver) { let t; new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => { if (X.charts.length && root.offsetParent !== null) drawAll(); }, 120); }).observe($('xpBody')); }
  }
  function close() { root.classList.add('hidden'); document.body.classList.remove('xp-open'); X.tok++; X.dtok++; X.charts = []; if (X.opener && X.opener.focus) try { X.opener.focus(); } catch (e) { /* ignore */ } }
  function show() { if (!root) build(); X.opener = document.activeElement; root.classList.remove('hidden'); document.body.classList.add('xp-open'); X.zoom = null; $('xpBody').scrollTop = 0; }

  function open(key) {
    const s = S.all.get(key); if (!s) return;
    show(); X.mode = 'station'; X.s = s; X.tab = 'charts'; X.range = '24h'; X.obs = []; X.daily = []; X.loadedDaily = false; X.page = 0; X.hide.clear(); X.showRaw = false;
    const today = dayOf(Date.now()); X.to = today; X.from = dayOf(Date.now() - 6 * 864e5); X.dTo = today.slice(0, 7); X.dFrom = dayOf(Date.now() - 90 * 864e5).slice(0, 7);
    renderHead(); renderBar(); $('xpBody').innerHTML = '<p class="note big">Loading observations...</p>'; loadObs();
  }
  function openStations() { show(); X.mode = 'stations'; X.s = null; X.charts = []; renderHead(); renderBar(); renderBody(); }

  function renderHead() {
    const s = X.s;
    $('xpTitle').innerHTML = X.mode === 'stations' ? '<h2>Station table</h2><div class="sub">Current observations from every station on the map. Sort, search, export.</div>'
      : '<h2>' + esc(title(s.name)) + '</h2><div class="sub">' + esc(s.id + ' - ' + (s.county ? s.county + ' Co., ' : '') + s.state + ' - ' + CLASSES[s.cls].label.split(' (')[0] + ' - ' + s.lat.toFixed(3) + ', ' + s.lon.toFixed(3) + ' - times in station local time (' + tzLabel() + ')') + '</div>';
  }
  const unitSel = () => '<label>Temp <select id="xuT"><option value="F"' + (S.U.t === 'F' ? ' selected' : '') + '>°F, in, mi</option><option value="C"' + (S.U.t === 'C' ? ' selected' : '') + '>°C, mm, km</option></select></label><label>Wind <select id="xuW">' + ['kt', 'mph', 'kmh'].map((u) => '<option value="' + u + '"' + (S.U.w === u ? ' selected' : '') + '>' + (u === 'kmh' ? 'km/h' : u) + '</option>').join('') + '</select></label>';
  function renderBar() {
    const bar = $('xpBar');
    if (X.mode === 'stations') { bar.innerHTML = '<div class="seg"><button type="button" data-scope="view" class="' + (X.st.scope === 'view' ? 'on' : '') + '">In map view</button><button type="button" data-scope="all" class="' + (X.st.scope === 'all' ? 'on' : '') + '">All loaded</button></div><label>Search <input type="text" id="stQ" placeholder="Name, ID, county" value="' + esc(X.st.q) + '"></label><span class="sp"></span>' + unitSel(); return; }
    const tabs = [['charts', 'Charts'], ['table', 'Data table'], ['daily', 'Daily archive'], ['export', 'Export']];
    let h = '<div class="seg">' + tabs.map(([k, l]) => '<button type="button" data-tab="' + k + '" class="' + (X.tab === k ? 'on' : '') + '">' + l + '</button>').join('') + '</div>';
    if (X.tab === 'daily') h += '<label>From <input type="month" id="dFrom" value="' + X.dFrom + '"></label><label>To <input type="month" id="dTo" value="' + X.dTo + '"></label><button class="btn small" id="dGo" type="button">Load</button>';
    else h += '<div class="seg">' + [['24h', '24 h'], ['3d', '3 days'], ['7d', '7 days'], ['14d', '14 days'], ['31d', '31 days'], ['custom', 'Custom']].map(([k, l]) => '<button type="button" data-range="' + k + '" class="' + (X.range === k ? 'on' : '') + '">' + l + '</button>').join('') + '</div>'
      + (X.range === 'custom' ? '<label>From <input type="date" id="cFrom" value="' + X.from + '" max="' + dayOf(Date.now()) + '"></label><label>To <input type="date" id="cTo" value="' + X.to + '" max="' + dayOf(Date.now()) + '"></label><button class="btn small" id="cGo" type="button">Load</button>' : '');
    h += '<span class="sp"></span><button class="btn small hidden" id="xpZoom" type="button">Reset zoom</button><span class="xp-prog" id="xpProg"></span>' + unitSel();
    bar.innerHTML = h; paintProg(); paintZoom();
  }
  function paintProg() { const p = $('xpProg'); if (p) p.textContent = X.prog; }

  function renderBody() {
    const body = $('xpBody'); if (!body) return; X.charts = [];
    if (X.mode === 'stations') { body.innerHTML = stationsView(); return; }
    if (X.tab === 'charts') {
      if (X.prog && !X.obs.length) { body.innerHTML = '<p class="note big">' + esc(X.prog) + '</p>'; return; }
      if (!X.obs.length) { body.innerHTML = '<p class="note big">' + (X.errs ? 'Could not load observations for this range. Try again in a minute.' : 'This station has no observations in this range. Try a longer range, or the Daily archive tab.') + '</p>'; return; }
      const list = obsCharts(); body.innerHTML = obsStats() + '<div class="cgrid" id="cg"></div>' + (X.errs ? '<p class="hint">' + X.errs + ' day(s) failed to load, so the range may have gaps.</p>' : '');
      const grid = $('cg');
      for (const c of list) {
        if (c.group === 'two') {
          const wrap = document.createElement('div'); wrap.className = 'two'; if (c.dir) { wrap.appendChild(c.dir.el); X.charts.push(c.dir); }
          if (c.rose) { const r = document.createElement('div'); r.className = 'xc'; r.innerHTML = '<div class="xc-head"><b>Wind rose</b></div><div class="roseBox"><canvas></canvas><div class="rlg" style="display:flex;flex-wrap:wrap;justify-content:center;gap:2px 6px;margin-top:6px"></div></div><p class="hint">Longer petals = the wind blew from that direction more often. Colors show speed.</p>'; wrap.appendChild(r); grid.appendChild(wrap); windRose(r.querySelector('canvas'), X.obs); X.roseEl = r; continue; }
          grid.appendChild(wrap); continue;
        }
        grid.appendChild(c.el); X.charts.push(c);
      }
      drawAll(); X.charts.forEach((c) => c.sync());
    } else if (X.tab === 'table') body.innerHTML = X.prog && !X.obs.length ? '<p class="note big">' + esc(X.prog) + '</p>' : X.obs.length ? obsTable() : '<p class="note big">No observations in this range.</p>';
    else if (X.tab === 'daily') {
      if (!X.loadedDaily) { body.innerHTML = '<p class="note big">' + esc(X.prog || 'Loading daily summaries...') + '</p>'; return; }
      if (!X.daily.length) { body.innerHTML = '<p class="note big">No daily summaries for this station in that range.</p>'; return; }
      body.innerHTML = dailyStats() + '<div class="cgrid" id="cg"></div><h3 style="margin:18px 0 8px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)">Daily table</h3>' + dailyTable() + (X.dErrs ? '<p class="hint">' + X.dErrs + ' month(s) failed to load.</p>' : '');
      for (const c of dailyCharts()) { $('cg').appendChild(c.el); X.charts.push(c); }
      drawAll(); X.charts.forEach((c) => c.sync());
    } else body.innerHTML = exportTab();
    paintZoom();
  }

  function ensureDaily() { if (!X.loadedDaily && !X.dtok_started) { X.dtok_started = true; loadDaily().finally(() => { X.dtok_started = false; }); } }
  function onClick(e) {
    const t = e.target, q = (sel) => t.closest(sel);
    let b;
    if ((b = q('[data-tab]'))) { X.tab = b.dataset.tab; X.zoom = null; X.page = 0; renderBar(); if (X.tab === 'daily' || (X.tab === 'export' && false)) { renderBody(); ensureDaily(); } else renderBody(); }
    else if ((b = q('[data-range]'))) { X.range = b.dataset.range; X.zoom = null; renderBar(); if (X.range !== 'custom') { $('xpBody').innerHTML = '<p class="note big">Loading observations...</p>'; loadObs(); } }
    else if (q('#cGo')) { const f = $('cFrom').value, to = $('cTo').value; if (!f || !to || f > to) { toast('Pick a valid start and end date'); return; } let ff = f; if ((Date.parse(to) - Date.parse(f)) / 864e5 > 30) { ff = new Date(Date.parse(to) - 30 * 864e5).toISOString().slice(0, 10); toast('Limited to 31 days, starting ' + ff); } X.from = ff; X.to = to; renderBar(); $('xpBody').innerHTML = '<p class="note big">Loading observations...</p>'; loadObs(); }
    else if (q('#dGo')) { const f = $('dFrom').value, to = $('dTo').value; if (!f || !to || f > to) { toast('Pick a valid month range'); return; } X.dFrom = f; X.dTo = to; X.loadedDaily = false; renderBody(); loadDaily(); }
    else if (q('#xpZoom')) { X.zoom = null; drawAll(); paintZoom(); }
    else if ((b = q('[data-scope]'))) { X.st.scope = b.dataset.scope; X.st.page = 0; renderBar(); renderBody(); }
    else if ((b = q('[data-cu]'))) { X.csvUnits = b.dataset.cu; renderBody(); }
    else if ((b = q('[data-pg]'))) { const [id, d] = b.dataset.pg.split(':'); if (id === 'o') X.page = Math.max(0, X.page + +d); else if (id === 'd') X.dPage = Math.max(0, X.dPage + +d); else X.st.page = Math.max(0, X.st.page + +d); renderBody(); }
    else if ((b = q('th[data-sk]'))) { const k = b.dataset.sk; if (X.sortK === k) X.sortDir *= -1; else { X.sortK = k; X.sortDir = k === 'ts' ? -1 : -1; } X.page = 0; renderBody(); }
    else if ((b = q('th[data-dk]'))) { const k = b.dataset.dk; if (X.dSortK === k) X.dSortDir *= -1; else { X.dSortK = k; X.dSortDir = -1; } renderBody(); }
    else if ((b = q('th[data-ck]'))) { const k = b.dataset.ck; if (X.st.sortK === k) X.st.sortDir *= -1; else { X.st.sortK = k; X.st.sortDir = ['name', 'id', 'state', 'cls', 'wx'].includes(k) ? 1 : -1; } renderBody(); }
    else if ((b = q('tr[data-k]'))) { const k = b.dataset.k; select(k, true); open(k); }
    else if (q('#cpTbl')) { navigator.clipboard.writeText(obsExport('tsv')).then(() => toast('Copied ' + X.obs.length + ' rows'), () => toast('Copy was blocked by the browser')); }
    else if ((b = q('[data-ex]'))) {
      const k = b.dataset.ex;
      if (k === 'ocsv') obsExport('csv'); else if (k === 'ojson') obsExport('json'); else if (k === 'ocopy') navigator.clipboard.writeText(obsExport('tsv')).then(() => toast('Copied ' + X.obs.length + ' rows'), () => toast('Copy was blocked by the browser'));
      else if (k === 'dcsv' || k === 'djson') { const go = () => { if (!X.daily.length) { toast('No daily data for that range'); return; } dailyExport(k === 'dcsv' ? 'csv' : 'json'); }; if (X.loadedDaily) go(); else { toast('Loading daily summaries...'); loadDaily().then(go); } }
      else stExport(k);
    }
  }
  function onChange(e) {
    const t = e.target;
    if (t.id === 'xuT' || t.id === 'xuW') {
      if (t.id === 'xuT') $('uT').value = t.value; else $('uW').value = t.value; $('uT').dispatchEvent(new Event('change', { bubbles: true }));
      renderBar(); renderBody();
    } else if (t.id === 'tbFull') { X.onlyFull = t.checked; X.page = 0; renderBody(); } else if (t.id === 'tbRaw') { X.showRaw = t.checked; renderBody(); }
  }

  O.explorer = { open, openStations, close };
  (function deepLink() {   // #x=charts|table|daily|export|stations opens the explorer once the station has loaded
    const want = new URLSearchParams(location.hash.slice(1)).get('x'); if (!want) return; let n = 0;
    const iv = setInterval(() => {
      if (++n > 120) { clearInterval(iv); return; }
      if (want === 'stations') { if (S.fresh && S.fresh.length) { clearInterval(iv); openStations(); } return; }
      if (!S.sel || !S.all.has(S.sel)) return; clearInterval(iv); open(S.sel);
      if (['table', 'daily', 'export'].includes(want)) { X.tab = want; renderBar(); renderBody(); if (want === 'daily') ensureDaily(); }
    }, 500);
  })();
  window.__xpDiag = () => ({ mode: X.mode, tab: X.tab, obs: X.obs.length, daily: X.daily.length, charts: X.charts.length, errs: X.errs });
})();
