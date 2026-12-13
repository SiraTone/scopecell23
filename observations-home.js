/* CellScope Live Observations: Home dashboard.
   One saved location -> NWS 5-day forecast, hourly outlook, active warnings/watches for that point, the nearest station's
   current conditions, and optional browser notifications. All NWS calls go through our caching proxy (CSObs.NWS_API).
   Notifications only fire while this page is open in a browser tab; there is no server-side push. */
(function () {
  'use strict';
  const O = window.CSObs; if (!O) return;
  const { S, map, NWS_API, getJson, esc, title, conv, fT, fW, compassSvg, compass, ageMin } = O;
  const $ = (id) => document.getElementById(id);
  const KEY = 'cs_obs_home_v1';
  const DEF = { home: null, notify: { on: false, warning: true, watch: true, advisory: false, gust: true }, gustKt: 35, seen: {}, log: [] };
  let st = (() => { try { return Object.assign({}, DEF, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { return Object.assign({}, DEF); } })();
  st.notify = Object.assign({}, DEF.notify, st.notify);
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* storage full or blocked */ } };
  const D = { pt: null, fc: null, hr: null, al: null, err: {}, layer: null, picking: false, loadedAt: 0 };

  /* ---------------------------------------------------------------- helpers */
  const rad = Math.PI / 180;
  const km = (a, b, c, d) => { const x = (c - a) * rad, y = (d - b) * rad * Math.cos((a + c) / 2 * rad); return 6371 * Math.hypot(x, y); };
  const tz = () => (D.pt && D.pt.timeZone) || undefined;
  const fmt = (ts, o) => { try { return new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: tz() }, o)).format(ts); } catch (e) { return new Date(ts).toLocaleString(); } };
  const ptKey = (h) => h.lat.toFixed(3) + ',' + h.lon.toFixed(3);
  const SEV = [['Tornado Emergency', 0], ['Tornado Warning', 1], ['Severe Thunderstorm Warning', 2], ['Flash Flood Emergency', 1], ['Flash Flood Warning', 3]];
  function kind(ev) { return /Warning$|Emergency$/.test(ev) ? 'warning' : /Watch$/.test(ev) ? 'watch' : 'advisory'; }
  function rank(a) { const e = a.properties.event, h = SEV.find((x) => x[0] === e); return (h ? h[1] : kind(e) === 'warning' ? 5 : kind(e) === 'watch' ? 10 : 20); }
  const toU = (p) => conv.t(p.temperatureUnit === 'C' ? p.temperature * 1.8 + 32 : p.temperature, S.U);
  const KCOL = { warning: '#ff5a4f', watch: '#ffa94d', advisory: '#f4d35e' };

  /* ---------------------------------------------------------------- icons: flat, one colour family */
  function icon(text, day) {
    const t = (text || '').toLowerCase(), c = '#8ea1bb';
    const sun = '<circle cx="14" cy="14" r="5" fill="#ffd23f"/>' + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => '<line x1="14" y1="4" x2="14" y2="6.5" stroke="#ffd23f" stroke-width="1.6" transform="rotate(' + a + ' 14 14)"/>').join('');
    const moon = '<path d="M18 5a9 9 0 1 0 5 15 7 7 0 0 1-5-15z" fill="#c9d6ea"/>';
    const cloud = '<path d="M8 21h13a4.5 4.5 0 0 0 .5-9 6 6 0 0 0-11.5-1A5 5 0 0 0 8 21z" fill="' + c + '"/>';
    const drops = [10, 15, 20].map((x) => '<line x1="' + x + '" y1="23" x2="' + (x - 1.5) + '" y2="27" stroke="#4aa3ff" stroke-width="1.6" stroke-linecap="round"/>').join('');
    const flakes = [10, 15, 20].map((x) => '<circle cx="' + x + '" cy="25" r="1.5" fill="#dbe9ff"/>').join('');
    let g;
    if (/thunder|t-storm/.test(t)) g = cloud + '<path d="M15 20l-3 5h3l-1 4 5-6h-3l1-3z" fill="#ffd23f"/>';
    else if (/snow|flurr|blizzard|sleet|ice/.test(t)) g = cloud + flakes;
    else if (/rain|shower|drizzle/.test(t)) g = cloud + drops;
    else if (/fog|haze|smoke|mist/.test(t)) g = [10, 15, 20].map((y) => '<line x1="5" y1="' + y + '" x2="23" y2="' + y + '" stroke="' + c + '" stroke-width="2" stroke-linecap="round"/>').join('');
    else if (/mostly cloudy|overcast|cloudy/.test(t) && !/partly/.test(t)) g = cloud;
    else if (/partly|mostly sunny|mostly clear/.test(t)) g = '<g transform="translate(-3 -4) scale(.8)">' + (day ? sun : moon) + '</g>' + '<g transform="translate(4 4) scale(.8)">' + cloud + '</g>';
    else g = day ? sun : moon;
    return '<svg class="wi" viewBox="0 0 28 30" aria-hidden="true">' + g + '</svg>';
  }

  /* ---------------------------------------------------------------- data */
  async function load(force) {
    const h = st.home; if (!h) return;
    D.err = {};
    try {
      if (!D.pt || D.pt.key !== ptKey(h)) {
        const p = await getJson(NWS_API + '/points/' + h.lat.toFixed(3) + ',' + h.lon.toFixed(3));
        const q = p.properties; D.pt = { key: ptKey(h), wfo: q.gridId, x: q.gridX, y: q.gridY, timeZone: q.timeZone, place: q.relativeLocation && q.relativeLocation.properties ? q.relativeLocation.properties.city + ', ' + q.relativeLocation.properties.state : null, county: q.county };
        D.fc = D.hr = null;
        if (!h.name && D.pt.place) { h.name = D.pt.place; save(); }
      }
    } catch (e) { D.err.point = /404/.test(e.message) ? 'The National Weather Service has no forecast for this spot (outside US coverage).' : 'Could not reach the forecast service.'; render(); return; }
    const base = NWS_API + '/gridpoints/' + D.pt.wfo + '/' + D.pt.x + ',' + D.pt.y;
    const jobs = [];
    if (force || !D.fc || Date.now() - D.fc.t > 15 * 60e3) jobs.push(getJson(base + '/forecast').then((j) => { D.fc = { t: Date.now(), p: j.properties.periods, up: j.properties.updateTime }; }).catch(() => { D.err.fc = true; }));
    if (force || !D.hr || Date.now() - D.hr.t > 15 * 60e3) jobs.push(getJson(base + '/forecast/hourly').then((j) => { D.hr = { t: Date.now(), p: j.properties.periods.slice(0, 48) }; }).catch(() => { D.err.hr = true; }));
    jobs.push(loadAlerts());
    await Promise.all(jobs); D.loadedAt = Date.now(); render(); drawPolys();
  }
  async function loadAlerts() {
    const h = st.home; if (!h) return;
    try {
      const j = await getJson(NWS_API + '/alerts/active?point=' + h.lat.toFixed(3) + ',' + h.lon.toFixed(3));
      D.al = j.features.sort((a, b) => rank(a) - rank(b)); checkAlerts();
    } catch (e) { D.err.al = true; }
    badge();
  }

  /* ---------------------------------------------------------------- alerts, notifications */
  function note(title0, body, tag) {
    st.log.unshift({ t: Date.now(), title: title0, body }); st.log = st.log.slice(0, 30); save();
    toast(title0 + ': ' + body);
    if (st.notify.on && 'Notification' in window && Notification.permission === 'granted') { try { new Notification(title0, { body, tag, icon: 'cellscope-mark-small.svg' }); } catch (e) { /* some browsers need a service worker */ } }
  }
  function toast(t) { const el = document.createElement('div'); el.className = 'toast'; el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), 8000); }
  function checkAlerts() {
    if (!D.al) return;
    const first = !st.seen._init || st.seen._init !== ptKey(st.home), seen = st.seen;
    const live = new Set(D.al.map((a) => a.id));
    for (const a of D.al) {
      if (seen[a.id]) continue; seen[a.id] = Date.now();
      const p = a.properties, k = kind(p.event);
      if (!first && st.notify[k]) note(p.event, (p.headline || p.areaDesc || '').slice(0, 200), a.id);
    }
    seen._init = ptKey(st.home);
    for (const id of Object.keys(seen)) if (id !== '_init' && !live.has(id) && Date.now() - seen[id] > 86400e3) delete seen[id];
    save();
  }
  function nearby(n, maxKm) {
    const h = st.home; if (!h) return [];
    return (S.fresh || []).filter((s) => s.t != null).map((s) => ({ s, d: km(h.lat, h.lon, s.lat, s.lon) })).filter((x) => x.d <= (maxKm || 60)).sort((a, b) => a.d - b.d).slice(0, n || 6);
  }
  function checkGusts() {
    if (!st.home || !st.notify.gust) return;
    for (const { s, d } of nearby(40, 40)) {
      const g = s.gust != null ? s.gust : null; if (g == null || g < st.gustKt || ageMin(s) > 30) continue;
      const k = 'g:' + s.key + ':' + Math.floor(s.valid / 3600e3); if (st.seen[k]) continue; st.seen[k] = Date.now(); save();
      note('Strong gust near home', title(s.name) + ' (' + Math.round(d * 0.621) + ' mi away) reports a gust of ' + Math.round(g * 1.15078) + ' mph (' + Math.round(g) + ' kt).', k);
    }
  }
  function badge() {
    const n = D.al ? D.al.filter((a) => kind(a.properties.event) !== 'advisory').length : 0, b = $('homeBadge'), ban = $('homeBanner');
    b.textContent = n; b.classList.toggle('hidden', !n);
    const top = D.al && D.al.find((a) => kind(a.properties.event) === 'warning');
    if (top) { ban.innerHTML = '<b>' + esc(top.properties.event) + '</b> in effect at ' + esc(st.home.name || 'home') + (D.al.length > 1 ? ' and ' + (D.al.length - 1) + ' more' : '') + ' <button type="button" class="btn small" id="banGo">View</button>'; ban.classList.remove('hidden'); $('banGo').onclick = () => O.setTab('home'); }
    else ban.classList.add('hidden');
  }

  /* ---------------------------------------------------------------- map layer */
  function drawPolys() {
    if (D.layer) { map.removeLayer(D.layer); D.layer = null; }
    const h = st.home; if (!h) return;
    const feats = (D.al || []).filter((a) => a.geometry);
    D.layer = L.layerGroup().addTo(map);
    feats.forEach((a) => L.geoJSON(a.geometry, { style: { color: KCOL[kind(a.properties.event)], weight: 2, fillOpacity: 0.12, interactive: false } }).addTo(D.layer));
    L.circleMarker([h.lat, h.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#4aa3ff', fillOpacity: 1, interactive: false }).addTo(D.layer);
  }

  /* ---------------------------------------------------------------- hourly chart */
  function hourly(cv) {
    const p = D.hr && D.hr.p; if (!p || !p.length) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.scale(dpr, dpr); g.font = '10px JetBrains Mono, monospace';
    const T = p.map((x) => toU(x)), lo = Math.floor(Math.min.apply(null, T) - 2), hi = Math.ceil(Math.max.apply(null, T) + 2);
    const L0 = 30, R0 = 8, T0 = 8, B0 = 26, w = W - L0 - R0, h = H - T0 - B0, X = (i) => L0 + (i / (p.length - 1)) * w, Y = (v) => T0 + h - ((v - lo) / (hi - lo)) * h;
    g.strokeStyle = '#1b2b44'; g.fillStyle = '#6f84a3'; g.textAlign = 'right';
    for (let i = 0; i <= 3; i++) { const v = lo + (hi - lo) * i / 3, y = Y(v); g.beginPath(); g.moveTo(L0, y); g.lineTo(W - R0, y); g.stroke(); g.fillText(Math.round(v), L0 - 4, y + 3); }
    g.fillStyle = 'rgba(74,163,255,.35)'; p.forEach((x, i) => { const pp = (x.probabilityOfPrecipitation && x.probabilityOfPrecipitation.value) || 0; if (pp) g.fillRect(X(i) - w / p.length / 2, T0 + h - h * pp / 100 * 0.45, w / p.length - 1, h * pp / 100 * 0.45); });
    g.strokeStyle = '#ff7b4f'; g.lineWidth = 2; g.beginPath(); T.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke();
    g.fillStyle = '#6f84a3'; g.textAlign = 'center';
    p.forEach((x, i) => { if (i % 6 === 0) g.fillText(fmt(Date.parse(x.startTime), { hour: 'numeric' }).toLowerCase(), X(i), H - 8); });
  }

  /* ---------------------------------------------------------------- render */
  function setupCard() {
    const h = st.home, n = st.notify, perm = 'Notification' in window ? Notification.permission : 'unsupported';
    return '<div class="card"><h3>' + (h ? 'Home' : 'Set your home') + '</h3>'
      + (h ? '<p class="hm-name">' + esc(h.name || 'Home') + ' <span class="muted small">' + h.lat.toFixed(3) + ', ' + h.lon.toFixed(3) + '</span></p>' : '<p class="muted small">Pick a spot to get its 5-day forecast, active warnings and watches, and nearby conditions.</p>')
      + '<div class="hm-btns"><button class="btn small" id="hmGeo" type="button">Use my location</button><button class="btn small" id="hmPick" type="button">' + (D.picking ? 'Click the map...' : 'Pick on map') + '</button>'
      + '<button class="btn small" id="hmSt" type="button"' + (S.sel ? '' : ' disabled') + '>Use selected station</button>' + (h ? '<button class="btn small" id="hmClear" type="button">Remove</button>' : '') + '</div></div>'
      + (h ? '<div class="card"><h3>Notifications</h3>'
        + '<label class="sw"><input type="checkbox" id="nOn"' + (n.on ? ' checked' : '') + '><span></span>Notify me</label>'
        + '<div class="hm-opts' + (n.on ? '' : ' dim') + '">'
        + ['warning:Warnings', 'watch:Watches', 'advisory:Advisories and statements', 'gust:Strong gusts nearby'].map((x) => { const [k, l] = x.split(':'); return '<label class="sw"><input type="checkbox" data-n="' + k + '"' + (n[k] ? ' checked' : '') + '><span></span>' + l + '</label>'; }).join('')
        + '<label class="hm-g">Gust threshold <select id="nGust">' + [25, 30, 35, 40, 50, 60].map((v) => '<option value="' + v + '"' + (st.gustKt === v ? ' selected' : '') + '>' + v + ' kt (' + Math.round(v * 1.15078) + ' mph)</option>').join('') + '</select></label></div>'
        + '<p class="muted small">' + (perm === 'denied' ? 'Notifications are blocked in this browser. Allow them in site settings. ' : perm === 'unsupported' ? 'This browser does not support notifications; alerts will show on the page. ' : '')
        + 'Alerts only arrive while this page is open in a tab. This is not a replacement for Wireless Emergency Alerts or a NOAA Weather Radio.</p>'
        + (st.log.length ? '<h4>Recent alerts</h4><ul class="hm-log">' + st.log.slice(0, 6).map((l) => '<li><b>' + esc(l.title) + '</b> ' + esc(l.body) + '<em>' + esc(fmt(l.t, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + '</em></li>').join('') + '</ul>' : '') + '</div>' : '');
  }
  function alertsCard() {
    if (!st.home) return '';
    if (D.err.al && !D.al) return '<div class="card"><h3>Warnings and watches</h3><p class="muted small">Could not load alerts. Check weather.gov directly.</p></div>';
    if (!D.al) return '<div class="card"><h3>Warnings and watches</h3><p class="muted small">Loading...</p></div>';
    if (!D.al.length) return '<div class="card"><h3>Warnings and watches</h3><p class="hm-clear">No active alerts for this location.</p></div>';
    return '<div class="card"><h3>Warnings and watches</h3>' + D.al.map((a) => { const p = a.properties, k = kind(p.event);
      return '<details class="hm-al ' + k + '"' + (k === 'warning' ? ' open' : '') + '><summary><b>' + esc(p.event) + '</b><span>until ' + esc(fmt(Date.parse(p.expires || p.ends), { weekday: 'short', hour: 'numeric', minute: '2-digit' })) + '</span></summary>'
        + '<p class="hm-hl">' + esc(p.headline || '') + '</p><p class="hm-ds">' + esc((p.description || '').replace(/\n(?!\n)/g, ' ')) + '</p>' + (p.instruction ? '<p class="hm-in"><b>What to do:</b> ' + esc(p.instruction.replace(/\n(?!\n)/g, ' ')) + '</p>' : '')
        + '<p class="muted small">' + esc(p.senderName || '') + (p.severity ? ' &middot; ' + esc(p.severity) : '') + (p.certainty ? ' &middot; ' + esc(p.certainty) : '') + '</p></details>'; }).join('') + '</div>';
  }
  function nowCard() {
    const h = st.home; if (!h) return '';
    const near0 = nearby(40, 80), wi = near0.findIndex((x) => x.s.kt != null), near = wi > 0 ? [near0[wi]].concat(near0.filter((_, i) => i !== wi)).slice(0, 6) : near0.slice(0, 6), s = near.length ? near[0].s : null, U = S.U;
    if (!s) return '<div class="card"><h3>Now</h3><p class="muted small">No station within 50 miles has reported recently. Zoom the map out to load more networks.</p></div>';
    const d = near[0].d;
    return '<div class="card"><h3>Now at ' + esc(title(s.name)) + '</h3><p class="muted small">' + Math.round(d * 0.621) + ' mi from home &middot; ' + Math.round(ageMin(s)) + ' min ago</p>'
      + '<div class="hm-now"><div class="hm-temp">' + (s.t != null ? fT(s.t, U) : '--') + '</div><div>' + (s.feel != null && s.t != null && Math.abs(s.feel - s.t) >= 3 ? '<div>Feels like ' + fT(s.feel, U) + '</div>' : '') + (s.td != null ? '<div>Dew point ' + fT(s.td, U) + '</div>' : '') + (s.rh != null ? '<div>Humidity ' + Math.round(s.rh) + '%</div>' : '') + '</div></div>'
      + (s.kt != null ? '<div class="hm-wind">' + compassSvg(s.dir, s.kt, s.gust, U) + '<div>' + (s.kt != null ? '<div class="hm-big">' + (s.kt < 1 ? 'Calm' : (s.dir != null ? compass(s.dir) + ' ' : '') + fW(s.kt, U)) + '</div>' : '') + (s.gust != null ? '<div>Gusts ' + fW(s.gust, U) + '</div>' : '') + '</div></div>' : '')
      + (near.length > 1 ? '<h4>Nearby stations</h4><ul class="hm-nb">' + near.slice(1).map(({ s: x, d: dd }) => '<li data-k="' + esc(x.key) + '"><span>' + esc(title(x.name)) + '</span><em>' + Math.round(dd * 0.621) + ' mi</em><b>' + (x.t != null ? fT(x.t, U) : '--') + '</b><b>' + (x.kt != null ? fW(x.gust != null ? x.gust : x.kt, U) : '--') + '</b></li>').join('') + '</ul>' : '') + '</div>';
  }
  function forecastCard() {
    if (!st.home) return '';
    if (D.err.point) return '<div class="card"><h3>Forecast</h3><p class="muted small">' + esc(D.err.point) + '</p></div>';
    if (D.err.fc && !D.fc) return '<div class="card"><h3>5-day forecast</h3><p class="muted small">Could not load the forecast. Try weather.gov.</p></div>';
    if (!D.fc) return '<div class="card"><h3>5-day forecast</h3><p class="muted small">Loading...</p></div>';
    const P = D.fc.p, days = []; let i = 0;
    if (P.length && !P[0].isDaytime) { days.push({ n: P[0].name, night: P[0] }); i = 1; }
    for (; i < P.length && days.length < 5; i++) { const d = P[i]; if (d.isDaytime) { const nx = P[i + 1] && !P[i + 1].isDaytime ? P[i + 1] : null; days.push({ n: d.name, day: d, night: nx }); if (nx) i++; } }
    const U = S.U;
    return '<div class="card"><h3>5-day forecast</h3><div class="hm-fc">' + days.map((d) => { const m = d.day || d.night, tt = (p) => (p ? Math.round(toU(p)) : null), pp = Math.max((d.day && d.day.probabilityOfPrecipitation && d.day.probabilityOfPrecipitation.value) || 0, (d.night && d.night.probabilityOfPrecipitation && d.night.probabilityOfPrecipitation.value) || 0);
      return '<details class="hm-d"><summary>' + icon(m.shortForecast, m.isDaytime) + '<span class="hm-tx"><span class="hm-dn">' + esc(d.n) + '</span><span class="hm-sf">' + esc(m.shortForecast) + '</span></span><span class="hm-pp">' + (pp ? pp + '%' : '') + '</span><b>' + (d.day ? tt(d.day) : '') + '</b><i>' + (d.night ? tt(d.night) : '') + '</i></summary>'
        + (d.day ? '<p><b>' + esc(d.day.name) + '.</b> ' + esc(d.day.detailedForecast) + '</p>' : '') + (d.night ? '<p><b>' + esc(d.night.name) + '.</b> ' + esc(d.night.detailedForecast) + '</p>' : '') + '</details>'; }).join('') + '</div>'
      + '<p class="muted small">Forecast from the National Weather Service' + (D.fc.up ? ', updated ' + esc(fmt(Date.parse(D.fc.up), { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : '') + '. Temperatures in &deg;' + (U.t === 'C' ? 'C' : 'F') + '.</p></div>'
      + (D.hr ? '<div class="card"><h3>Next 48 hours</h3><canvas id="hmHr" class="hm-hr"></canvas><p class="muted small">Orange line is temperature; blue bars are chance of precipitation.</p></div>' : '');
  }
  function render() {
    const el = $('homePane'); if (!el) return;
    el.innerHTML = (st.home ? '' : '') + alertsCard() + nowCard() + forecastCard() + setupCard();
    const cv = $('hmHr'); if (cv) hourly(cv);
    wire(el);
  }
  function wire(el) {
    const on = (id, f) => { const x = $(id); if (x) x.addEventListener('click', f); };
    on('hmGeo', () => { if (!navigator.geolocation) return toast('This browser has no location support.'); navigator.geolocation.getCurrentPosition((p) => setHome(p.coords.latitude, p.coords.longitude, null, true), () => toast('Location was blocked. Pick a spot on the map instead.'), { timeout: 10000, maximumAge: 600000 }); });
    on('hmPick', () => { D.picking = true; render(); toast('Click the map where home is.'); map.once('click', (e) => { D.picking = false; setHome(e.latlng.lat, e.latlng.lng, null, true); }); });
    on('hmSt', () => { const s = S.all.get(S.sel); if (s) setHome(s.lat, s.lon, title(s.name), true); });
    on('hmClear', () => { st.home = null; D.pt = D.fc = D.hr = D.al = null; save(); drawPolys(); badge(); render(); });
    const no = $('nOn'); if (no) no.addEventListener('change', async () => { st.notify.on = no.checked; if (no.checked && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) { /* ignore */ } } save(); render(); });
    el.querySelectorAll('[data-n]').forEach((c) => c.addEventListener('change', () => { st.notify[c.dataset.n] = c.checked; save(); }));
    const gs = $('nGust'); if (gs) gs.addEventListener('change', () => { st.gustKt = +gs.value; save(); });
    el.querySelectorAll('.hm-nb li').forEach((li) => li.addEventListener('click', () => O.select(li.dataset.k, true)));
  }
  function setHome(lat, lon, name, fly) {
    st.home = { lat: Math.round(lat * 1000) / 1000, lon: Math.round(lon * 1000) / 1000, name: name || null }; st.seen = {}; D.pt = D.fc = D.hr = D.al = null; save();
    if (fly) map.setView([lat, lon], Math.max(map.getZoom(), 8), { animate: false });
    render(); load(true);
  }

  /* ---------------------------------------------------------------- lifecycle */
  O.home = { shown() { render(); if (st.home && Date.now() - D.loadedAt > 60e3) load(); }, set: setHome, state: () => ({ st, D }) };
  $('homeBtn').addEventListener('click', () => O.setTab('home'));
  setInterval(() => { if (!document.hidden && st.home) { loadAlerts(); checkGusts(); } }, 120e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st.home && Date.now() - D.loadedAt > 120e3) load(); });
  setInterval(() => { if (!document.hidden && st.home) { checkGusts(); if (!$('homePane').classList.contains('hidden')) render(); } }, 180e3);
  let sig = '';
  setInterval(() => { if (!st.home || $('homePane').classList.contains('hidden')) return; const n = nearby(6, 80), g = n.map((x) => x.s.key + x.s.valid).join('|'); if (g !== sig) { sig = g; render(); } }, 4000);
  render();
  if (st.home && !/#.*(s|st|x)=/.test(location.hash)) map.setView([st.home.lat, st.home.lon], 8, { animate: false });
  if (st.home) { load(); O.setTab('home'); } else if (!/#.*(s|st|x)=/.test(location.hash)) O.setTab('home');
})();
