/* CellScope Live Observations.
   Current observations come from the Iowa State Mesonet currents API (open CORS), which collects NWS/FAA airports
   plus state, federal and road-weather networks. Core = every US airport station, loaded at once. Everything else
   (mesonets, road weather, soil, co-op) is loaded one state at a time, for the states in view.
   Observations are raw and unverified. Diag: window.__obsDiag(). */
(() => {
  'use strict';
  // All upstream data goes through our caching proxy (worker/wx-proxy.js) so IEM and NWS see about one request per cache window,
  // not one per visitor. "?direct=1" is a local-development escape hatch only; it calls the upstream hosts straight from the browser.
  const DIRECT = /[?&]direct=1/.test(location.search);
  const WX = DIRECT ? null : (/(^|\.)cellscope\.live$/.test(location.hostname) ? '' : 'https://cellscope.live') + '/api/wx';
  const IEM_API = DIRECT ? 'https://mesonet.agron.iastate.edu/api/1' : WX + '/iem/api/1';
  const NWS_API = DIRECT ? 'https://api.weather.gov' : WX + '/nws';
  const API = IEM_API;

  /* ------------------------------------------------------------------ pure helpers */
  const num = (x) => { if (x === null || x === undefined || x === '') return null; const n = +x; return Number.isFinite(n) ? n : null; };
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const title = (t) => String(t || '').toLowerCase().replace(/(^|[\s/\-(])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(Ap|Arpt)\b/g, 'Airport');

  const CLASSES = {
    air: { label: 'Airports (ASOS / AWOS)', shape: 'c', def: true },
    meso: { label: 'Mesonets & hydromet', shape: 's', def: true },
    road: { label: 'Road weather (RWIS)', shape: 's', def: true },
    clim: { label: 'Soil & climate networks', shape: 's', def: true },
    coop: { label: 'Co-op observers', shape: 's', def: false },
  };
  function classify(net) {
    const suf = net.slice(net.lastIndexOf('_') + 1);
    if (suf === 'ASOS' || suf === 'AWOS') return 'air';
    if (suf === 'DCP') return 'meso';
    if (suf === 'RWIS') return 'road';
    if (suf === 'COOP') return 'coop';
    return 'clim';
  }

  const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compass = (d) => DIRS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];

  function normalize(r) {
    const lat = num(r.lat), lon = num(r.lon);
    if (lat === null || lon === null || !r.station || !r.network) return null;
    const s = {
      id: r.station, net: r.network, key: r.network + ':' + r.station, name: r.name || r.station, county: r.county || '', state: r.state || '',
      lat, lon, cls: classify(r.network), valid: Date.parse(r.utc_valid), ld: r.local_date || '',
      t: num(r.tmpf), td: num(r.dwpf), rh: num(r.relh), kt: num(r.sknt), dir: num(r.drct), gust: num(r.gust), maxg: num(r.max_gust),
      maxgT: r.utc_max_gust_ts || null, hi: num(r.max_tmpf), lo: num(r.min_tmpf), mslp: num(r.mslp), alti: num(r.alti), vis: num(r.vsby),
      feel: num(r.feel), p1: num(r.phour), pday: num(r.pday != null ? r.pday : r.ob_pday), pmon: num(r.ob_pmonth), snowd: num(r.snowd), snow: num(r.snow),
      srad: num(r.srad), wx: r.wxcodes || '', raw: r.raw || '',
      sky: [1, 2, 3, 4].map((i) => [r['skyc' + i], num(r['skyl' + i])]).filter((x) => x[0]),
      soilM: [1, 2, 3, 4, 5].map((i) => num(r['c' + i + 'smv'])), soilT: [1, 2, 3, 4, 5].map((i) => num(r['c' + i + 'tmpf'])),
    };
    if (!Number.isFinite(s.valid)) return null;
    const lv = Date.parse((r.local_valid || '') + 'Z'); s.off = Number.isFinite(lv) ? Math.round((lv - s.valid) / 60000) * 60000 : 0;
    if (s.rh === null && s.t !== null && s.td !== null) {          // Magnus
      const a = (x) => Math.exp(17.625 * x / (243.04 + x)), tc = (s.t - 32) / 1.8, dc = (s.td - 32) / 1.8;
      s.rh = clamp(100 * a(dc) / a(tc), 0, 100);
    }
    // Drop stations that report nothing we can show (river gauges and similar).
    if (s.t === null && s.kt === null && s.mslp === null && s.alti === null && s.pday === null && s.p1 === null && s.rh === null) return null;
    s.mx = (lon + 180) / 360;
    s.my = 0.5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / (2 * Math.PI);
    return s;
  }

  const wetBulbF = (tf, rh) => {   // Stull (2011)
    const t = (tf - 32) / 1.8, tw = t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331) + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
    return tw * 1.8 + 32;
  };
  const CLOUD = { FEW: 'Few', SCT: 'Scattered', BKN: 'Broken', OVC: 'Overcast', VV: 'Sky obscured (vertical vis.)', CLR: 'Clear', SKC: 'Clear', NSC: 'No significant cloud', NCD: 'No cloud detected' };
  function ceilingFt(s) {
    let c = null;
    for (const [cv, h] of s.sky) if ((cv === 'BKN' || cv === 'OVC' || cv === 'VV') && h !== null) c = c === null ? h : Math.min(c, h);
    return c;
  }
  function flightCat(s) {
    if (s.cls !== 'air' || (s.vis === null && !s.sky.length)) return null;
    const c = ceilingFt(s), v = s.vis;
    if ((c !== null && c < 500) || (v !== null && v < 1)) return 'LIFR';
    if ((c !== null && c < 1000) || (v !== null && v < 3)) return 'IFR';
    if ((c !== null && c <= 3000) || (v !== null && v <= 5)) return 'MVFR';
    return 'VFR';
  }
  const BEAUFORT = [[1, 'Calm'], [4, 'Light air'], [7, 'Light breeze'], [11, 'Gentle breeze'], [17, 'Moderate breeze'], [22, 'Fresh breeze'], [28, 'Strong breeze'], [34, 'Near gale'], [41, 'Gale'], [48, 'Strong gale'], [56, 'Storm'], [64, 'Violent storm'], [999, 'Hurricane force']];
  const beaufort = (kt) => BEAUFORT.find((b) => kt < b[0])[1];
  const tempWord = (f) => (f < 0 ? 'bitterly cold' : f < 20 ? 'very cold' : f < 32 ? 'cold' : f < 45 ? 'chilly' : f < 60 ? 'cool' : f < 72 ? 'mild' : f < 82 ? 'warm' : f < 92 ? 'hot' : 'dangerously hot');
  const dewWord = (d) => (d < 20 ? 'very dry air' : d < 35 ? 'dry air' : d < 50 ? 'comfortable humidity' : d < 60 ? 'slightly humid air' : d < 65 ? 'humid air' : d < 70 ? 'muggy air' : d < 75 ? 'oppressive humidity' : 'tropical humidity');

  const WX_PHEN = { DZ: 'drizzle', RA: 'rain', SN: 'snow', SG: 'snow grains', IC: 'ice crystals', PL: 'ice pellets', GR: 'hail', GS: 'small hail', UP: 'unknown precipitation', BR: 'mist', FG: 'fog', FU: 'smoke', VA: 'volcanic ash', DU: 'dust', SA: 'sand', HZ: 'haze', PY: 'spray', PO: 'dust whirls', SQ: 'squalls', FC: 'funnel cloud / tornado', SS: 'sandstorm', DS: 'duststorm' };
  const WX_DESC = { MI: 'shallow', BC: 'patchy', PR: 'partial', DR: 'drifting', BL: 'blowing', SH: 'showers of', TS: 'thunderstorm with', FZ: 'freezing' };
  function decodeWx(str) {
    const out = [], cats = new Set();
    for (const tok of String(str || '').split(/[\s]+/)) {
      const m = /^([+-]|VC)?(MI|BC|PR|DR|BL|SH|TS|FZ)?((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP)+|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)?$/.exec(tok);
      if (!m || (!m[2] && !m[3])) continue;
      const ph = m[3] ? (m[3].match(/../g) || []).map((p) => WX_PHEN[p]).join(' and ') : '';
      const t = [m[1] === '+' ? 'heavy' : m[1] === '-' ? 'light' : m[1] === 'VC' ? 'nearby' : '', m[2] === 'TS' && !m[3] ? 'thunderstorm' : m[2] ? WX_DESC[m[2]] : '', ph].filter(Boolean).join(' ');
      out.push(t.charAt(0).toUpperCase() + t.slice(1));
      const g = m[3] || '';
      if (m[2] === 'TS') cats.add('Thunderstorm');
      if (m[2] === 'FZ' && /RA|DZ/.test(g)) cats.add('Freezing rain / drizzle');
      if (/RA|DZ/.test(g) && m[2] !== 'FZ') cats.add('Rain');
      if (/SN|SG/.test(g)) cats.add('Snow');
      if (/PL/.test(g)) cats.add('Ice pellets');
      if (/GR|GS/.test(g)) cats.add('Hail');
      if (g === 'FG') cats.add('Fog');
      if (g === 'BR') cats.add('Mist');
      if (g === 'HZ' || g === 'FU') cats.add('Haze / smoke');
      if (g === 'DU' || g === 'SA' || g === 'DS' || g === 'SS') cats.add('Dust / sand');
      if (g === 'FC') cats.add('Funnel cloud / tornado');
    }
    return { text: out, cats: [...cats] };
  }

  const lerp = (a, b, t) => a + (b - a) * t;
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  function ramp(stops, v) {
    if (v <= stops[0][0]) return stops[0][2];
    for (let i = 1; i < stops.length; i++) if (v <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i], t = (v - a[0]) / (b[0] - a[0]);
      return [lerp(a[2][0], b[2][0], t), lerp(a[2][1], b[2][1], t), lerp(a[2][2], b[2][2], t)];
    }
    return stops[stops.length - 1][2];
  }
  const S_ = (arr) => arr.map(([v, c]) => [v, c, hex(c)]);
  const TEMP_STOPS = S_([[-20, '#7a3fd1'], [0, '#4f6df5'], [20, '#38b6ff'], [32, '#4fe0d0'], [45, '#5fd37a'], [60, '#d7e34a'], [75, '#ffb23c'], [90, '#ff6b3c'], [105, '#e0243f'], [118, '#a0106e']]);
  const WIND_STOPS = S_([[0, '#3a4a63'], [5, '#4fa8d8'], [12, '#4fd8c8'], [20, '#ffd23f'], [30, '#ff9a3c'], [40, '#ff4d4d'], [60, '#e040fb']]);

  // Units: temperature F/C also switches distance, rain depth. Wind has its own choice.
  const conv = {
    t: (f, U) => (U.t === 'C' ? (f - 32) / 1.8 : f),
    dt: (f, U) => (U.t === 'C' ? f / 1.8 : f),   // a temperature difference
    w: (kt, U) => (U.w === 'mph' ? kt * 1.15078 : U.w === 'kmh' ? kt * 1.852 : kt),
    vis: (mi, U) => (U.t === 'C' ? mi * 1.609344 : mi),
    rain: (inch, U) => (U.t === 'C' ? inch * 25.4 : inch),
    ft: (ft, U) => (U.t === 'C' ? ft * 0.3048 : ft),
  };
  const fT = (f, U, d = 0) => (f == null ? '-' : conv.t(f, U).toFixed(d) + '°' + U.t);
  const fW = (kt, U) => (kt == null ? '-' : conv.w(kt, U).toFixed(0) + ' ' + (U.w === 'kmh' ? 'km/h' : U.w));
  const fVis = (mi, U) => (mi == null ? '-' : (U.t === 'C' ? (mi * 1.609344).toFixed(mi < 3 ? 1 : 0) + ' km' : (mi < 3 ? mi.toFixed(1).replace(/\.0$/, '') : mi.toFixed(0)) + ' mi'));
  const fRain = (inch, U) => (inch == null ? '-' : U.t === 'C' ? conv.rain(inch, U).toFixed(inch < 0.4 ? 1 : 0) + ' mm' : inch.toFixed(2) + ' in');
  const fPres = (mb) => (mb == null ? '-' : mb.toFixed(1) + ' hPa');
  const fFt = (ft, U) => (ft == null ? '-' : U.t === 'C' ? Math.round(ft * 0.3048 / 10) * 10 + ' m' : Math.round(ft).toLocaleString() + ' ft');

  const VARS = [
    { k: 't', label: 'Temperature', get: (s) => s.t, stops: TEMP_STOPS, ticks: [-20, 0, 32, 60, 90, 115], fmt: fT, lab: (v, U) => conv.t(v, U).toFixed(0), bins: [-30, 120, 5] },
    { k: 'feel', label: 'Feels like', get: (s) => (s.feel != null ? s.feel : s.t), stops: TEMP_STOPS, ticks: [-20, 0, 32, 60, 90, 115], fmt: fT, lab: (v, U) => conv.t(v, U).toFixed(0), bins: [-30, 120, 5] },
    { k: 'td', label: 'Dew point', get: (s) => s.td, stops: S_([[0, '#b98a4a'], [25, '#d6c36a'], [40, '#9fd68a'], [55, '#3fcf8e'], [65, '#2bb3d6'], [72, '#3b82f6'], [80, '#7a5af8']]), ticks: [0, 25, 40, 55, 65, 75], fmt: fT, lab: (v, U) => conv.t(v, U).toFixed(0), bins: [-20, 85, 5] },
    { k: 'rh', label: 'Humidity', get: (s) => s.rh, stops: S_([[0, '#c9873a'], [25, '#d7c25a'], [45, '#8ed07a'], [70, '#3fcf9e'], [90, '#3b82f6'], [100, '#6a5af8']]), ticks: [0, 25, 50, 75, 100], fmt: (v) => (v == null ? '-' : v.toFixed(0) + '%'), lab: (v) => v.toFixed(0), bins: [0, 100, 5] },
    { k: 'kt', label: 'Wind speed', get: (s) => s.kt, stops: WIND_STOPS, ticks: [0, 10, 20, 30, 40, 55], fmt: fW, lab: (v, U) => conv.w(v, U).toFixed(0), bins: [0, 60, 3] },
    { k: 'gust', label: 'Wind gust', get: (s) => s.gust, stops: WIND_STOPS, ticks: [10, 20, 30, 40, 50, 60], fmt: fW, lab: (v, U) => conv.w(v, U).toFixed(0), bins: [0, 70, 5] },
    { k: 'mslp', label: 'Sea-level pressure', get: (s) => s.mslp, stops: S_([[975, '#7a3fd1'], [995, '#3b82f6'], [1010, '#4fd8c8'], [1020, '#ffd23f'], [1030, '#ff9a3c'], [1045, '#ff4d4d']]), ticks: [980, 1000, 1013, 1025, 1040], fmt: (v) => fPres(v), lab: (v) => v.toFixed(0), bins: [970, 1050, 4] },
    { k: 'vis', label: 'Visibility', get: (s) => s.vis, stops: S_([[0, '#e040fb'], [1, '#ff4d4d'], [3, '#ff9a3c'], [5, '#ffd23f'], [8, '#4fd8c8'], [10, '#4a6a8a']]), ticks: [0, 1, 3, 5, 10], fmt: fVis, lab: (v, U) => (U.t === 'C' ? (v * 1.609).toFixed(v < 3 ? 1 : 0) : (v < 3 ? v.toFixed(1) : v.toFixed(0))), bins: [0, 10, 1] },
    { k: 'pday', label: 'Rain today', get: (s) => s.pday, stops: S_([[0, '#3a4a63'], [0.01, '#6fd3ff'], [0.1, '#3b82f6'], [0.5, '#2f5fe0'], [1, '#7a5af8'], [2, '#e040fb']]), ticks: [0, 0.1, 0.5, 1, 2], fmt: fRain, lab: (v, U) => (U.t === 'C' ? conv.rain(v, U).toFixed(v < 0.4 ? 1 : 0) : v.toFixed(2)), bins: [0, 3, 0.25] },
    { k: 'spread', label: 'Temp minus dew point', get: (s) => (s.t != null && s.td != null ? s.t - s.td : null), stops: S_([[0, '#7a5af8'], [3, '#3b82f6'], [8, '#4fd8c8'], [15, '#9fd68a'], [25, '#ffd23f'], [40, '#ff9a3c'], [55, '#c9873a']]), ticks: [0, 3, 8, 15, 25, 40], fmt: (v, U) => (v == null ? '-' : conv.dt(v, U).toFixed(1) + '°' + U.t), lab: (v, U) => conv.dt(v, U).toFixed(0), bins: [0, 60, 3] },
    { k: 'wb', label: 'Wet-bulb', get: (s) => (s.t != null && s.rh != null ? wetBulbF(s.t, s.rh) : null), stops: TEMP_STOPS, ticks: [-20, 0, 32, 60, 80, 90], fmt: fT, lab: (v, U) => conv.t(v, U).toFixed(0), bins: [-30, 95, 5] },
    { k: 'hi', label: 'Today\'s high', get: (s) => s.hi, stops: TEMP_STOPS, ticks: [-20, 0, 32, 60, 90, 115], fmt: fT, lab: (v, U) => conv.t(v, U).toFixed(0), bins: [-30, 120, 5] },
    { k: 'lo', label: 'Today\'s low', get: (s) => s.lo, stops: TEMP_STOPS, ticks: [-20, 0, 32, 60, 90, 115], fmt: fT, lab: (v, U) => conv.t(v, U).toFixed(0), bins: [-30, 120, 5] },
    { k: 'ceil', label: 'Ceiling', get: (s) => ceilingFt(s), stops: S_([[0, '#e040fb'], [500, '#ff4d4d'], [1000, '#ff9a3c'], [3000, '#4a90ff'], [6000, '#4fd8c8'], [12000, '#4a6a8a']]), ticks: [0, 500, 1000, 3000, 6000, 12000], fmt: fFt, lab: (v, U) => (U.t === 'C' ? String(Math.round(v * 0.3048 / 10) * 10) : v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + 'k' : String(Math.round(v))), bins: [0, 12000, 500] },
    { k: 'p1', label: 'Rain last hour', get: (s) => s.p1, stops: S_([[0, '#3a4a63'], [0.01, '#6fd3ff'], [0.1, '#3b82f6'], [0.25, '#2f5fe0'], [0.5, '#7a5af8'], [1, '#e040fb']]), ticks: [0, 0.05, 0.1, 0.25, 0.5, 1], fmt: fRain, lab: (v, U) => (U.t === 'C' ? conv.rain(v, U).toFixed(v < 0.4 ? 1 : 0) : v.toFixed(2)), bins: [0, 1, 0.05] },
    { k: 'snowd', label: 'Snow depth', get: (s) => s.snowd, stops: S_([[0, '#3a4a63'], [1, '#9fd0ff'], [6, '#6fa8ff'], [12, '#a98bff'], [24, '#e040fb'], [48, '#ffffff']]), ticks: [0, 1, 6, 12, 24, 48], fmt: (v) => (v == null ? '-' : v.toFixed(0) + ' in'), lab: (v) => v.toFixed(0), bins: [0, 48, 2] },
    { k: 'soilT', label: 'Soil temperature (top sensor)', get: (s) => s.soilT[0], stops: TEMP_STOPS, ticks: [-20, 0, 32, 60, 90, 115], fmt: fT, lab: (v, U) => conv.t(v, U).toFixed(0), bins: [-30, 120, 5] },
    { k: 'soilM', label: 'Soil moisture (top sensor)', get: (s) => s.soilM[0], stops: S_([[0, '#c9873a'], [10, '#d7c25a'], [25, '#8ed07a'], [40, '#3fcf9e'], [60, '#3b82f6']]), ticks: [0, 10, 25, 40, 60], fmt: (v) => (v == null ? '-' : v.toFixed(0) + '%'), lab: (v) => v.toFixed(0), bins: [0, 60, 3] },
    { k: 'srad', label: 'Solar radiation', get: (s) => s.srad, stops: S_([[0, '#1c2a3f'], [100, '#4a6a8a'], [400, '#ffd23f'], [800, '#ff9a3c'], [1100, '#ff4d4d']]), ticks: [0, 100, 400, 800, 1100], fmt: (v) => (v == null ? '-' : v.toFixed(0) + ' W/m²'), lab: (v) => v.toFixed(0), bins: [0, 1200, 50] },
  ];
  // Per-product group, unit string and the text color used when the value is printed on the map.
  const degU = (U) => '°' + U.t, windU = (U) => (U.w === 'kmh' ? 'km/h' : U.w), rainU = (U) => (U.t === 'C' ? 'mm' : 'in');
  const META = {
    t: ['Temperature and moisture', degU, '#ff9a6a'], feel: ['Temperature and moisture', degU, '#ffc15c'], td: ['Temperature and moisture', degU, '#4fd8c8'],
    spread: ['Temperature and moisture', degU, '#b5e08a'], rh: ['Temperature and moisture', () => '%', '#8ec5ff'], wb: ['Temperature and moisture', degU, '#7ee0ff'],
    hi: ['Temperature and moisture', degU, '#ff7a7a'], lo: ['Temperature and moisture', degU, '#7a9cff'],
    kt: ['Wind and pressure', windU, '#e7eef8'], gust: ['Wind and pressure', windU, '#ff6b5e'], mslp: ['Wind and pressure', () => 'hPa', '#ffd23f'],
    vis: ['Sky and precipitation', (U) => (U.t === 'C' ? 'km' : 'mi'), '#c9a8ff'], ceil: ['Sky and precipitation', (U) => (U.t === 'C' ? 'm' : 'ft'), '#ff9fd0'],
    pday: ['Sky and precipitation', rainU, '#6fd3ff'], p1: ['Sky and precipitation', rainU, '#5fb0ff'], snowd: ['Sky and precipitation', () => 'in', '#d6ecff'],
    soilT: ['Ground and sun', degU, '#d9a066'], soilM: ['Ground and sun', () => '%', '#7fd6a0'], srad: ['Ground and sun', () => 'W/m²', '#ffe08a'],
  };
  VARS.forEach((v) => { const m = META[v.k]; v.g = m[0]; v.unit = m[1]; v.tc = m[2]; });
  const GROUPS = ['Temperature and moisture', 'Wind and pressure', 'Sky and precipitation', 'Ground and sun'];
  const MAX_TEXT = 6;

  const P = { num, normalize, classify, decodeWx, flightCat, ceilingFt, wetBulbF, beaufort, compass, ramp, VARS, median, conv, fT, fW, tempWord, dewWord, title };
  if (typeof document === 'undefined') { if (typeof module !== 'undefined') module.exports = P; return; }

  /* ------------------------------------------------------------------ app */
  const $ = (id) => document.getElementById(id);
  const S = {
    all: new Map(), air: [], oth: [], states: new Map(), bbox: new Map(), loading: 0, var: 't', sel: null, view: [], drawn: null,
    U: { t: 'F', w: 'kt' }, on: Object.fromEntries(Object.entries(CLASSES).map(([k, v]) => [k, v.def])), maxAge: 120, dots: true, barbs: true, text: ['t'],
    coreAt: 0, lastErr: '', histTok: 0, hist: null,
  };
  try { const u = JSON.parse(localStorage.getItem('cs-obs-units') || 'null'); if (u && (u.t === 'F' || u.t === 'C')) S.U.t = u.t; if (u && ['kt', 'mph', 'kmh'].includes(u.w)) S.U.w = u.w; } catch (e) { /* ignore */ }
  const cleanText = (a) => VARS.map((v) => v.k).filter((k) => a.includes(k)).slice(0, MAX_TEXT);   // keeps product order, caps the count
  try {
    const d = JSON.parse(localStorage.getItem('cs-obs-display') || 'null');
    if (d) { S.dots = d.dots !== false; S.barbs = d.barbs !== false; if (Array.isArray(d.text)) S.text = cleanText(d.text); }
  } catch (e) { /* ignore */ }
  const saveDisplay = () => { try { localStorage.setItem('cs-obs-display', JSON.stringify({ dots: S.dots, barbs: S.barbs, text: S.text })); } catch (e) { /* ignore */ } };
  const txtFields = () => S.text.map((k) => VARS.find((v) => v.k === k)).filter(Boolean);

  const map = L.map('map', { zoomSnap: 0.25, zoomAnimation: false, fadeAnimation: false, minZoom: 3, maxZoom: 12, attributionControl: false, zoomControl: true }).setView([38.6, -96.5], 4.25);
  map.createPane('obs').style.zIndex = 460; map.getPane('obs').style.pointerEvents = 'none';
  CSBasemap.add(map, { cities: true });
  L.control.attribution({ prefix: false }).addAttribution('Observations: Iowa State Mesonet | map data: Natural Earth, US Census').addTo(map);

  const cv = document.createElement('canvas'); cv.style.position = 'absolute'; map.getPane('obs').appendChild(cv);
  const ctx = cv.getContext('2d');

  const curVar = () => VARS.find((v) => v.k === S.var);
  const ageMin = (s) => (Date.now() - s.valid) / 60000;
  const NEUTRAL = [150, 168, 192];
  const rgb = (c, a) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')';

  function applyFilters() {
    const v = curVar(), keep = (s) => S.on[s.cls] && ageMin(s) <= S.maxAge && (!S.dots || v.get(s) != null);
    S.vAir = S.air.filter(keep); S.vOth = S.oth.filter(keep);
    S.fresh = S.air.concat(S.oth).filter((s) => S.on[s.cls] && ageMin(s) <= S.maxAge);
  }

  function draw() {
    const size = map.getSize(), dpr = window.devicePixelRatio || 1, z = map.getZoom();
    cv.width = size.x * dpr; cv.height = size.y * dpr; cv.style.width = size.x + 'px'; cv.style.height = size.y + 'px';
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    if (!S.vAir) return;
    const W = 256 * Math.pow(2, z), tl = map.project(map.getBounds().getNorthWest(), z), v = curVar();
    const rad = z < 5 ? 3 : z < 6 ? 3.8 : z < 7 ? 4.6 : z < 8 ? 5.6 : 6.6;
    const xs = [], ys = [], st = [];
    const pass = (list, big) => {
      for (const s of list) {
        const x = s.mx * W - tl.x, y = s.my * W - tl.y;
        if (x < -12 || y < -12 || x > size.x + 12 || y > size.y + 12) continue;
        const a = clamp(1 - Math.max(0, ageMin(s) - 60) / Math.max(60, S.maxAge) * 0.55, 0.4, 1);
        const c = S.dots ? ramp(v.stops, v.get(s)) : NEUTRAL, r = (big ? rad : rad * 0.85) * (S.dots ? 1 : 0.72);
        ctx.fillStyle = rgb(c, a); ctx.strokeStyle = 'rgba(8,14,22,.9)'; ctx.lineWidth = 1;
        ctx.beginPath();
        if (s.cls === 'air') ctx.arc(x, y, r, 0, 6.2832); else ctx.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
        ctx.fill(); ctx.stroke();
        xs.push(x); ys.push(y); st.push(s);
      }
    };
    pass(S.vOth, false); pass(S.vAir, true);
    S.drawn = { xs, ys, st };

    // barbs and labels, thinned so the map stays readable
    const fields = z >= 5 ? txtFields() : [], nT = fields.length, half = Math.ceil(nT / 2), LH = 11.5;
    const base = z < 5 ? 38 : z < 7 ? 34 : 30, used = new Set();
    const cw = base + (nT ? 24 * (nT > 1 ? 2 : 1) : 0), ch = base + (nT > 2 ? LH * (half - 1) : 0);
    ctx.font = '600 10.5px "JetBrains Mono", monospace'; ctx.textBaseline = 'middle';
    const order = st.slice().sort((a, b) => (a.cls === 'air' ? 0 : 1) - (b.cls === 'air' ? 0 : 1));
    const idx = new Map(st.map((s, i) => [s, i]));
    for (const s of order) {
      const i = idx.get(s), x = xs[i], y = ys[i];
      if (x < 0 || y < 0 || x > size.x || y > size.y) continue;
      const k = Math.floor(x / cw) + ',' + Math.floor(y / ch);
      if (used.has(k)) continue; used.add(k);
      if (S.barbs && s.kt != null && s.dir != null && z >= 4) barb(x, y, s.kt, s.dir, rad);
      // Text sits in fixed slots around the dot (first half left, rest right), like a station model.
      const pad = rad + (S.barbs ? 5 : 3);
      fields.forEach((f, j) => {
        const val = f.get(s); if (val == null) return;
        const side = nT === 1 || j >= half ? 1 : -1, row = side < 0 ? j : j - (nT === 1 ? 0 : half), cnt = nT === 1 ? 1 : side < 0 ? half : nT - half;
        const t = f.lab(val, S.U), tx = x + side * pad, ty = y + (row - (cnt - 1) / 2) * LH;
        ctx.textAlign = side < 0 ? 'right' : 'left'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(8,14,22,.92)'; ctx.fillStyle = f.tc;
        ctx.strokeText(t, tx, ty); ctx.fillText(t, tx, ty);
      });
      ctx.textAlign = 'left';
    }
    if (S.sel) {
      const i = st.findIndex((s) => s.key === S.sel);
      if (i >= 0) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(xs[i], ys[i], rad + 4, 0, 6.2832); ctx.stroke(); }
    }
  }

  function barb(x, y, kt, dir, rad) {
    if (kt < 3) { ctx.strokeStyle = 'rgba(231,238,248,.8)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, rad + 3, 0, 6.2832); ctx.stroke(); return; }
    const a = dir * Math.PI / 180, ux = Math.sin(a), uy = -Math.cos(a), L0 = 24, sx = x + ux * rad, sy = y + uy * rad;
    const ex = x + ux * L0, ey = y + uy * L0, ca = Math.cos(Math.PI / 3), sa = Math.sin(Math.PI / 3);
    const bx = ux * ca - uy * sa, by = ux * sa + uy * ca;   // barb direction: staff rotated 60 degrees clockwise on screen
    let rem = Math.round(kt / 5) * 5, pos = 0; const path = new Path2D();
    path.moveTo(sx, sy); path.lineTo(ex, ey);
    const at = (p) => [ex - ux * p, ey - uy * p];
    while (rem >= 50) { const [px, py] = at(pos); const [qx, qy] = at(pos + 5); path.moveTo(px, py); path.lineTo(px + bx * 9, py + by * 9); path.lineTo(qx, qy); pos += 6; rem -= 50; }
    while (rem >= 10) { const [px, py] = at(pos); path.moveTo(px, py); path.lineTo(px + bx * 9, py + by * 9); pos += 3.2; rem -= 10; }
    if (rem >= 5) { if (pos === 0) pos = 3.2; const [px, py] = at(pos); path.moveTo(px, py); path.lineTo(px + bx * 4.5, py + by * 4.5); }
    ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(8,14,22,.85)'; ctx.lineWidth = 3.2; ctx.stroke(path);
    ctx.strokeStyle = '#e7eef8'; ctx.lineWidth = 1.3; ctx.stroke(path);
  }

  /* ------------------------------------------------------------------ data */
  const msg = (t, err) => { const m = $('msg'); m.textContent = t || ''; m.classList.toggle('hidden', !t); m.classList.toggle('err', !!err); };
  async function getJson(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(url.split('?')[0].split('/').pop() + ' ' + r.status);
    return r.json();
  }
  function ingest(rows) {
    let n = 0;
    for (const r of rows) { const s = normalize(r); if (s) { S.all.set(s.key, s); n++; } }
    return n;
  }
  function rebuild() {
    const list = [...S.all.values()];
    S.air = list.filter((s) => s.cls === 'air'); S.oth = list.filter((s) => s.cls !== 'air');
    const bb = new Map();
    for (const s of S.air) {
      if (!s.state) continue;
      const b = bb.get(s.state) || { la0: 90, la1: -90, lo0: 180, lo1: -180 };
      b.la0 = Math.min(b.la0, s.lat); b.la1 = Math.max(b.la1, s.lat); b.lo0 = Math.min(b.lo0, s.lon); b.lo1 = Math.max(b.lo1, s.lon); bb.set(s.state, b);
    }
    S.bbox = bb;
    renderNets(); refresh();
  }
  function refresh() { applyFilters(); draw(); updateChips(); scheduleArea(); }

  async function loadCore() {
    msg('Loading airport observations...');
    try {
      const d = await getJson(API + '/currents.json?networkclass=ASOS&country=US');
      ingest(d.data); S.coreAt = Date.now(); S.lastErr = ''; msg('');
    } catch (e) { S.lastErr = e.message; msg('Could not load observations (' + e.message + '). Try Refresh in a minute.', true); }
    rebuild();
    if (S.pendingSel && S.all.has(S.pendingSel)) { const k = S.pendingSel; S.pendingSel = null; select(k, false); }
    loadView();
  }

  const STATE_TTL = 5 * 60 * 1000;
  async function loadState(st, force) {
    const cur = S.states.get(st);
    if (cur && (cur.busy || (!force && Date.now() - cur.t < STATE_TTL))) return;
    S.states.set(st, { t: cur ? cur.t : 0, n: cur ? cur.n : 0, busy: true });
    S.loading++; updateChips();
    try {
      const d = await getJson(API + '/currents.json?state=' + encodeURIComponent(st));
      S.states.set(st, { t: Date.now(), n: ingest(d.data), busy: false });
    } catch (e) { S.states.set(st, { t: cur ? cur.t : 0, n: cur ? cur.n : 0, busy: false, err: e.message }); }
    S.loading--;
  }
  async function loadMany(states, force) {
    const q = states.slice();
    await Promise.all([0, 1, 2].map(async () => { while (q.length) { await loadState(q.shift(), force); rebuild(); } }));
  }
  function statesInView() {
    const b = map.getBounds().pad(0.05), c = map.getCenter(), out = [];
    for (const [st, bb] of S.bbox) {
      const inC = c.lat >= bb.la0 - 0.6 && c.lat <= bb.la1 + 0.6 && c.lng >= bb.lo0 - 0.6 && c.lng <= bb.lo1 + 0.6;
      const any = S.air.some((s) => s.state === st && b.contains([s.lat, s.lon]));
      if (inC || any) out.push(st);
    }
    return out.slice(0, 8);
  }
  function loadView(force) {
    if (map.getZoom() < 6 || !['meso', 'road', 'clim', 'coop'].some((k) => S.on[k])) return;
    const want = statesInView().filter((st) => { const c = S.states.get(st); return force || !c || (!c.busy && Date.now() - c.t >= STATE_TTL); });
    if (want.length) loadMany(want, force);
  }
  async function loadEverything() {
    const all = [...S.bbox.keys()].filter((st) => !S.states.has(st) || Date.now() - S.states.get(st).t >= STATE_TTL);
    $('loadAll').disabled = true; $('loadAll').textContent = 'Loading all states...';
    await loadMany(all, false);
    $('loadAll').disabled = false; renderNets();
  }

  /* ------------------------------------------------------------------ controls */
  // Product table: one row per product with a "Color" radio (what the gradient shows) and a "Text" checkbox (print the value on the map).
  function renderVars() {
    let h = '<div class="phead"><span></span><span>Color</span><span>Text</span></div>';
    for (const g of GROUPS) {
      h += '<div class="pgrp">' + esc(g) + '</div>';
      for (const v of VARS.filter((x) => x.g === g)) {
        h += '<div class="prow" data-k="' + v.k + '"><span class="pn">' + esc(v.label) + '</span>'
          + '<label class="hit"><input type="radio" name="var" value="' + v.k + '" aria-label="Color the map by ' + esc(v.label) + '"></label>'
          + '<label class="hit"><input type="checkbox" data-tx="' + v.k + '" aria-label="Show ' + esc(v.label) + ' as text on the map"></label></div>';
      }
    }
    $('varList').innerHTML = h; syncDisplay();
  }
  // Updates checked/disabled state in place, so keyboard focus is never lost while clicking.
  function syncDisplay() {
    $('varList').querySelectorAll('.prow').forEach((r) => {
      const k = r.dataset.k, rd = r.querySelector('input[type=radio]'), cb = r.querySelector('input[type=checkbox]');
      rd.checked = k === S.var; cb.checked = S.text.includes(k); cb.disabled = !cb.checked && S.text.length >= MAX_TEXT;
      r.classList.toggle('on', rd.checked && S.dots); r.classList.toggle('tx', cb.checked);
    });
    $('tgDots').checked = S.dots; $('tgBarb').checked = S.barbs; $('varList').classList.toggle('nodots', !S.dots);
    $('txHint').textContent = (S.text.length ? S.text.length + ' of ' + MAX_TEXT + ' text values shown on the map.' : 'No text on the map.') + (S.text.length >= MAX_TEXT ? ' Untick one to add another.' : '');
    $('clrTx').classList.toggle('hidden', !S.text.length);
  }
  function renderNets() {
    const cnt = {}; for (const s of S.all.values()) cnt[s.cls] = (cnt[s.cls] || 0) + 1;
    const nl = $('netList');
    if (!nl.firstChild) nl.innerHTML = Object.entries(CLASSES).map(([k, c]) => '<label class="opt"><input type="checkbox" data-c="' + k + '"><i class="sh ' + c.shape + '"></i>' + esc(c.label) + '<span class="n" data-n="' + k + '"></span></label>').join('');
    nl.querySelectorAll('input[data-c]').forEach((i) => { i.checked = !!S.on[i.dataset.c]; i.parentNode.classList.toggle('on', i.checked); });
    nl.querySelectorAll('[data-n]').forEach((n) => { n.textContent = (cnt[n.dataset.n] || 0).toLocaleString(); });
    const z = map.getZoom(), loaded = [...S.states.values()].filter((x) => x.n > 0).length;
    $('netHint').textContent = z < 6 ? 'Zoom in past state level and the mesonet, road-weather and soil stations for the states in view load automatically. ' + (loaded ? loaded + ' state' + (loaded > 1 ? 's' : '') + ' loaded.' : '') : 'Loaded ' + loaded + ' state' + (loaded === 1 ? '' : 's') + ' so far. New states load as you pan.';
    $('loadAll').classList.toggle('hidden', !S.bbox.size);
    if (!$('loadAll').disabled) $('loadAll').textContent = 'Load every state (large download)';
  }
  function updateChips() {
    const n = S.vAir ? S.vAir.length + S.vOth.length : 0;
    $('chipN').textContent = S.loading ? 'loading ' + S.loading + ' state' + (S.loading > 1 ? 's' : '') + '...' : n.toLocaleString() + ' stations shown';
    $('chipN').className = 'chip' + (S.loading ? ' warn' : n ? ' ok' : '');
    $('chipT').textContent = S.coreAt ? 'updated ' + new Date(S.coreAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  }
  function legend() {
    const v = curVar(), st = v.stops, lo = st[0][0], hi = st[st.length - 1][0], tf = txtFields();
    const grad = st.map((s) => s[1] + ' ' + ((s[0] - lo) / (hi - lo) * 100).toFixed(1) + '%').join(',');
    let h = '';
    if (S.dots) h += '<b>' + esc(v.label) + ' (' + esc(v.unit(S.U)) + ')</b><div class="bar" style="background:linear-gradient(90deg,' + grad + ')"></div><div class="tk">' + v.ticks.map((t) => '<span>' + esc(v.lab(t, S.U)) + '</span>').join('') + '</div>';
    if (tf.length) h += '<div class="lgt">' + tf.map((f) => '<span><i style="background:' + f.tc + '"></i>' + esc(f.label) + ' (' + esc(f.unit(S.U)) + ')</span>').join('') + '</div>';
    if (S.barbs) h += '<div class="lgb">Wind barbs in knots: flag 50, full barb 10, half barb 5. Circle = calm.</div>';
    $('legend').innerHTML = h; $('legend').classList.toggle('hidden', !h);
  }
  function displayChanged() { saveDisplay(); syncDisplay(); applyFilters(); legend(); draw(); updateChips(); scheduleArea(); hash(); }

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.name === 'var' && t.type === 'radio') { S.var = t.value; S.dots = true; displayChanged(); }   // picking a color product also turns the gradient on
    else if (t.id === 'clrTx') { S.text = []; displayChanged(); }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'tgDots') { S.dots = t.checked; displayChanged(); }
    else if (t.id === 'tgBarb') { S.barbs = t.checked; displayChanged(); }
    else if (t.dataset && t.dataset.tx) { const set = new Set(S.text); if (t.checked) set.add(t.dataset.tx); else set.delete(t.dataset.tx); S.text = cleanText([...set]); displayChanged(); }
    else if (t.dataset && t.dataset.c) { S.on[t.dataset.c] = t.checked; t.parentNode.classList.toggle('on', t.checked); if (t.checked) loadView(); refresh(); }
    else if (t.id === 'uT' || t.id === 'uW') { S.U.t = $('uT').value; S.U.w = $('uW').value; try { localStorage.setItem('cs-obs-units', JSON.stringify(S.U)); } catch (x) { /* ignore */ } legend(); draw(); renderArea(); if (S.sel) renderStation(); }
    else if (t.id === 'maxAge') { S.maxAge = +t.value; refresh(); }
  });
  $('uT').value = S.U.t; $('uW').value = S.U.w;
  $('loadAll').addEventListener('click', loadEverything);
  $('refresh').addEventListener('click', async () => { $('refresh').disabled = true; await loadCore(); loadView(true); setTimeout(() => { $('refresh').disabled = false; }, 4000); });

  // search
  let qt;
  $('q').addEventListener('input', () => { clearTimeout(qt); qt = setTimeout(doSearch, 120); });
  function doSearch() {
    const q = $('q').value.trim().toLowerCase(), box = $('qres');
    if (q.length < 2) { box.classList.add('hidden'); return; }
    const hits = [];
    for (const s of S.all.values()) {
      const hay = (s.id + ' ' + s.name + ' ' + s.county + ' ' + s.state).toLowerCase(), i = hay.indexOf(q);
      if (i < 0) continue;
      hits.push([(s.id.toLowerCase() === q ? -2 : 0) + (i === 0 ? -1 : 0) + (s.cls === 'air' ? -0.5 : 0), s]);
    }
    hits.sort((a, b) => a[0] - b[0]);
    box.innerHTML = hits.slice(0, 8).map(([, s]) => '<button type="button" data-k="' + esc(s.key) + '"><b>' + esc(title(s.name)) + '</b> <i>' + esc(s.id + ', ' + s.state + ' - ' + CLASSES[s.cls].label.split(' (')[0]) + '</i></button>').join('') || '<button type="button" disabled><i>No loaded station matches. Zoom in on the area to load its mesonets.</i></button>';
    box.classList.remove('hidden');
  }
  $('qres').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (b) { select(b.dataset.k, true); $('qres').classList.add('hidden'); $('q').value = ''; } });

  /* ------------------------------------------------------------------ hover and click */
  function nearest(px, py, maxd) {
    const d = S.drawn; if (!d) return null;
    let bi = -1, bd = maxd * maxd;
    for (let i = 0; i < d.xs.length; i++) { const dx = d.xs[i] - px, dy = d.ys[i] - py, dd = dx * dx + dy * dy; if (dd <= bd) { bd = dd; bi = i; } }
    return bi < 0 ? null : d.st[bi];
  }
  const ago = (s) => { const m = Math.round(ageMin(s)); return m < 1 ? 'just now' : m < 90 ? m + ' min ago' : (m / 60).toFixed(1) + ' h ago'; };
  const hov = $('hover');
  map.on('mousemove', (e) => {
    const s = nearest(e.containerPoint.x, e.containerPoint.y, 10);
    map.getContainer().style.cursor = s ? 'pointer' : '';
    if (!s) { hov.classList.add('hidden'); return; }
    const U = S.U, shown = (S.dots ? [curVar()] : []).concat(txtFields().filter((f) => !S.dots || f.k !== S.var));
    hov.innerHTML = '<b>' + esc(title(s.name)) + ', ' + esc(s.state) + '</b>' + shown.map((v) => '<div class="mono">' + esc(v.label) + ': ' + esc(v.fmt(v.get(s), U)) + '</div>').join('') + '<div class="mono">' + fT(s.t, U) + ' / Td ' + fT(s.td, U) + (s.kt != null ? ' | ' + (s.dir != null ? compass(s.dir) + ' ' : '') + fW(s.kt, U) : '') + '</div><div class="dim">' + esc(s.id) + ' - ' + ago(s) + '</div>';
    hov.classList.remove('hidden');
    const w = map.getSize(); hov.style.left = Math.min(w.x - 270, e.containerPoint.x + 14) + 'px'; hov.style.top = Math.max(6, e.containerPoint.y - 12) + 'px';
  });
  map.on('mouseout', () => hov.classList.add('hidden'));
  map.on('click', (e) => { const s = nearest(e.containerPoint.x, e.containerPoint.y, 13); if (s) select(s.key, false); });

  /* ------------------------------------------------------------------ area breakdown */
  let areaT;
  function scheduleArea() { clearTimeout(areaT); areaT = setTimeout(renderArea, 160); }
  const rows = (list, f, fmt, n, desc) => {
    const a = list.filter((s) => f(s) != null).sort((x, y) => (desc ? f(y) - f(x) : f(x) - f(y))).slice(0, n);
    return a.map((s) => '<button type="button" data-k="' + esc(s.key) + '"><span class="nm">' + esc(title(s.name)) + ' <i>' + esc(s.state) + '</i></span><span class="v">' + esc(fmt(f(s))) + '</span></button>').join('');
  };
  function renderArea() {
    const b = map.getBounds(), U = S.U, list = (S.fresh || []).filter((s) => b.contains([s.lat, s.lon]));
    const pane = $('areaPane');
    if (!S.air.length) { pane.innerHTML = '<p class="note">Waiting for observations...</p>'; return; }
    if (!list.length) { pane.innerHTML = '<p class="note">No stations with fresh observations in view. Zoom out, pan, or raise the age limit on the left.</p>'; return; }
    const v = curVar(), vals = (f) => list.map(f).filter((x) => x != null);
    const T = vals((s) => s.t), D = vals((s) => s.td), G = vals((s) => s.gust != null ? s.gust : null), K = vals((s) => s.kt), Pm = vals((s) => s.mslp);
    const byCls = {}; for (const s of list) byCls[s.cls] = (byCls[s.cls] || 0) + 1;
    const wxCount = {}; let wxN = 0;
    for (const s of list) if (s.wx) { const d = decodeWx(s.wx); if (d.cats.length) wxN++; for (const c of d.cats) wxCount[c] = (wxCount[c] || 0) + 1; }
    const fcs = { VFR: 0, MVFR: 0, IFR: 0, LIFR: 0 }; for (const s of list) { const f = flightCat(s); if (f) fcs[f]++; }
    const fcN = fcs.VFR + fcs.MVFR + fcs.IFR + fcs.LIFR;
    const lowVis = list.filter((s) => s.vis != null && s.vis < 3).length, strong = list.filter((s) => (s.gust != null ? s.gust : s.kt || 0) >= 35).length;

    let lead = '<b>' + list.length.toLocaleString() + '</b> stations in view';
    if (T.length) lead += '. Temperatures run <b>' + fT(Math.min(...T), U) + '</b> to <b>' + fT(Math.max(...T), U) + '</b> (median ' + fT(median(T), U) + ')';
    if (D.length) lead += ', dew points around ' + fT(median(D), U) + ' (' + dewWord(median(D)) + ')';
    if (G.length || K.length) lead += '. Wind: median ' + fW(median(K), U) + ', peak gust ' + fW(Math.max(...G, ...K), U);
    lead += '.';
    const flags = [];
    if (strong) flags.push(strong + ' station' + (strong > 1 ? 's' : '') + ' with wind or gusts of 35 kt (40 mph) or more');
    if (lowVis) flags.push(lowVis + ' with visibility under 3 miles');
    if (wxCount['Thunderstorm']) flags.push(wxCount['Thunderstorm'] + ' reporting thunderstorms');
    if (wxCount['Freezing rain / drizzle']) flags.push(wxCount['Freezing rain / drizzle'] + ' reporting freezing rain');
    if (wxCount['Funnel cloud / tornado']) flags.push(wxCount['Funnel cloud / tornado'] + ' reporting a funnel cloud or tornado (verify with NWS)');

    let h = '<div class="card"><h3>This view<span class="tag">live</span></h3><p class="lead">' + lead + '</p>' + (flags.length ? '<p class="note" style="margin-top:8px;color:#ffd23f">' + flags.map(esc).join('. ') + '.</p>' : '') + '</div>';

    h += '<div class="card"><h3>Distribution of ' + esc(v.label.toLowerCase()) + '</h3><canvas class="chart" id="hist" height="110"></canvas><p class="note">Each bar is a group of stations in view, colored like the map. ' + esc(Object.entries(byCls).map(([k, n]) => n + ' ' + CLASSES[k].label.split(' (')[0].toLowerCase()).join(', ')) + '.</p></div>';

    h += '<div class="card"><h3>Extremes in view</h3><div class="rank">'
      + '<h4>Hottest</h4>' + rows(list, (s) => s.t, (x) => fT(x, U), 3, true)
      + '<h4>Coldest</h4>' + rows(list, (s) => s.t, (x) => fT(x, U), 3, false)
      + '<h4>Strongest gusts</h4>' + rows(list, (s) => (s.gust != null ? s.gust : s.kt), (x) => fW(x, U), 3, true)
      + '<h4>Most humid (dew point)</h4>' + rows(list, (s) => s.td, (x) => fT(x, U), 3, true)
      + '<h4>Driest air (humidity)</h4>' + rows(list, (s) => s.rh, (x) => x.toFixed(0) + '%', 3, false)
      + '<h4>Lowest visibility</h4>' + rows(list.filter((s) => s.vis != null && s.vis < 10), (s) => s.vis, (x) => fVis(x, U), 3, false)
      + '<h4>Lowest sea-level pressure</h4>' + rows(list, (s) => s.mslp, (x) => fPres(x), 3, false)
      + '<h4>Most rain today</h4>' + rows(list.filter((s) => s.pday > 0), (s) => s.pday, (x) => fRain(x, U), 3, true)
      + '</div></div>';

    if (Pm.length > 3 || fcN) {
      h += '<div class="card"><h3>Pressure and flying conditions</h3>';
      if (Pm.length > 3) h += '<div class="kv k3"><div><span>Lowest</span><strong>' + Math.min(...Pm).toFixed(0) + '</strong><em>hPa</em></div><div><span>Median</span><strong>' + median(Pm).toFixed(0) + '</strong><em>hPa</em></div><div><span>Highest</span><strong>' + Math.max(...Pm).toFixed(0) + '</strong><em>hPa</em></div></div>';
      if (fcN) h += '<h4 class="note" style="margin:12px 0 6px">Airport flight categories (' + fcN + ')</h4><div class="bars">' + ['VFR', 'MVFR', 'IFR', 'LIFR'].map((k) => '<div class="b"><span><span class="fc ' + k + '">' + k + '</span></span><i style="width:' + Math.max(2, fcs[k] / fcN * 100) + '%;background:' + ({ VFR: '#3fcf6a', MVFR: '#4a90ff', IFR: '#ff5a4f', LIFR: '#e040fb' })[k] + '"></i><em>' + fcs[k] + '</em></div>').join('') + '</div>';
      h += '</div>';
    }
    if (wxN) {
      const top = Object.entries(wxCount).sort((a, b) => b[1] - a[1]);
      h += '<div class="card"><h3>Weather being reported</h3><div class="bars">' + top.map(([k, n]) => '<div class="b" style="grid-template-columns:130px 1fr 38px"><span>' + esc(k) + '</span><i style="width:' + Math.max(2, n / top[0][1] * 100) + '%;background:#3b82f6"></i><em>' + n + '</em></div>').join('') + '</div><p class="note" style="margin-top:8px">Present-weather codes come from staffed and automated airport stations only.</p></div>';
    }
    h = h.replace('</p></div>', '</p><button class="btn big" id="openTbl" type="button">Station table &amp; export (' + list.length.toLocaleString() + ')</button></div>');
    pane.innerHTML = h;
    drawHist($('hist'), list, v);
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('#openX, #openX2') && S.sel && CSObs.explorer) CSObs.explorer.open(S.sel);
    if (e.target.closest('#openTbl') && CSObs.explorer) CSObs.explorer.openStations();
  });
  $('areaPane').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (b) select(b.dataset.k, true); });

  function prep(c, h) { const dpr = window.devicePixelRatio || 1, w = c.clientWidth || 340; c.width = w * dpr; c.height = h * dpr; const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h }; }
  function drawHist(c, list, v) {
    if (!c) return;
    const { g, w, h } = prep(c, 110), [b0, b1, step] = v.bins, n = Math.ceil((b1 - b0) / step), cnt = new Array(n).fill(0);
    for (const s of list) { const x = v.get(s); if (x == null) continue; cnt[clamp(Math.floor((x - b0) / step), 0, n - 1)]++; }
    const mx = Math.max(1, ...cnt), bw = (w - 8) / n;
    cnt.forEach((k, i) => { if (!k) return; const bh = k / mx * (h - 30); g.fillStyle = rgb(ramp(v.stops, b0 + (i + 0.5) * step), 1); g.fillRect(4 + i * bw + 0.5, h - 18 - bh, Math.max(1, bw - 1), bh); });
    g.fillStyle = '#8ea1bb'; g.font = '10.5px "JetBrains Mono", monospace'; g.textBaseline = 'alphabetic';
    const first = cnt.findIndex((k) => k), last = n - 1 - [...cnt].reverse().findIndex((k) => k);
    if (first >= 0) { g.textAlign = 'left'; g.fillText(v.lab(b0 + first * step, S.U), 4, h - 4); g.textAlign = 'right'; g.fillText(v.lab(b0 + (last + 1) * step, S.U), w - 4, h - 4); g.textAlign = 'center'; g.fillText(mx + ' max', w / 2, h - 4); }
  }

  /* ------------------------------------------------------------------ station breakdown */
  function select(key, fly) {
    const s = S.all.get(key); if (!s) return;
    S.sel = key; S.hist = null;
    $('tabSt').disabled = false; setTab('st');
    if (fly) map.setView([s.lat, s.lon], Math.max(map.getZoom(), 8), { animate: false });
    renderStation(); draw(); hash(); loadHistory(s);
    loadView();
  }
  function setTab(t) {
    $('tabHome').classList.toggle('on', t === 'home'); $('tabArea').classList.toggle('on', t === 'area'); $('tabSt').classList.toggle('on', t === 'st');
    $('homePane').classList.toggle('hidden', t !== 'home'); $('areaPane').classList.toggle('hidden', t !== 'area'); $('stPane').classList.toggle('hidden', t !== 'st');
    if (t === 'home' && CSObs.home) CSObs.home.shown();
  }
  $('tabHome').addEventListener('click', () => setTab('home'));
  $('tabArea').addEventListener('click', () => setTab('area'));
  $('tabSt').addEventListener('click', () => setTab('st'));

  const kv = (l, v, sub) => '<div><span>' + esc(l) + '</span><strong>' + v + '</strong>' + (sub ? '<em>' + sub + '</em>' : '') + '</div>';
  function compassSvg(dir, kt, gust, U) {
    const C = 100, R = 88, calm = kt == null || kt < 1 || dir == null;
    const col = kt == null ? [142, 161, 187] : ramp(WIND_STOPS, Math.max(kt, 6)), cs = 'rgb(' + col.map(Math.round).join(',') + ')';
    const pt = (a, r) => [C + Math.sin(a * Math.PI / 180) * r, C - Math.cos(a * Math.PI / 180) * r], f1 = (n) => n.toFixed(1);
    let g = '<circle cx="' + C + '" cy="' + C + '" r="' + R + '" fill="none" stroke="#2a3d5c" stroke-width="1.5"/>';
    for (let a = 0; a < 360; a += 30) { const p1 = pt(a, R), p2 = pt(a, R - (a % 90 ? 6 : 10)); g += '<line x1="' + f1(p1[0]) + '" y1="' + f1(p1[1]) + '" x2="' + f1(p2[0]) + '" y2="' + f1(p2[1]) + '" stroke="#5d7599" stroke-width="' + (a % 90 ? 1 : 2) + '"/>'; }
    [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([t, a]) => { const p = pt(a, R - 24); g += '<text x="' + f1(p[0]) + '" y="' + f1(p[1] + 4.5) + '" font-size="13" font-weight="600" fill="' + (a === 0 ? '#ff6b5e' : '#9fb3cf') + '" text-anchor="middle" font-family="Inter,sans-serif">' + t + '</text>'; });
    if (!calm) g += '<g transform="rotate(' + ((dir + 180) % 360) + ' ' + C + ' ' + C + ')"><path d="M' + C + ' ' + (C - 58) + ' L' + (C + 9) + ' ' + (C - 36) + ' L' + (C - 9) + ' ' + (C - 36) + ' Z" fill="' + cs + '"/><line x1="' + C + '" y1="' + (C - 36) + '" x2="' + C + '" y2="' + (C + 40) + '" stroke="' + cs + '" stroke-width="3" stroke-linecap="round"/></g>';
    g += calm ? '<text x="' + C + '" y="' + (C + 4) + '" font-size="12" fill="#8ea1bb" text-anchor="middle" font-family="Inter,sans-serif" font-weight="600">CALM</text>'
      : '<circle cx="' + C + '" cy="' + C + '" r="20" fill="#0b131e"/><text x="' + C + '" y="' + (C + 3) + '" font-size="16" font-weight="700" fill="#e7eef8" text-anchor="middle" font-family="JetBrains Mono,monospace">' + conv.w(kt, U).toFixed(0) + '</text><text x="' + C + '" y="' + (C + 13) + '" font-size="7" fill="#8ea1bb" text-anchor="middle" font-family="JetBrains Mono,monospace">' + (U.w === 'kmh' ? 'km/h' : U.w) + '</text>';
    return '<svg class="compass" viewBox="0 0 200 200" role="img" aria-label="Wind compass">' + g + '</svg>';
  }
  function renderStation() {
    const s = S.all.get(S.sel), pane = $('stPane'); if (!s) return;
    const U = S.U, age = ageMin(s), ac = age <= 75 ? 'ok' : age <= 240 ? 'old' : 'stale', fc = flightCat(s), ceil = ceilingFt(s), wx = decodeWx(s.wx);
    const feel = s.feel != null ? s.feel : s.t, spread = s.t != null && s.td != null ? s.t - s.td : null;
    // plain English
    const bits = [];
    if (feel != null) bits.push('It is <b>' + tempWord(feel) + '</b> at ' + esc(title(s.name)) + ' (' + fT(s.t, U) + (s.feel != null && Math.abs(s.feel - s.t) >= 3 ? ', feels like ' + fT(s.feel, U) : '') + ')');
    if (s.td != null) bits.push('with ' + dewWord(s.td));
    let lead = bits.join(' ') + (bits.length ? '. ' : '');
    if (s.kt != null) lead += s.kt < 1 ? 'Winds are calm. ' : 'Wind is a <b>' + beaufort(s.kt).toLowerCase() + '</b> from the ' + (s.dir != null ? compass(s.dir) : 'variable direction') + ' at ' + fW(s.kt, U) + (s.gust != null && s.gust > s.kt + 4 ? ', gusting ' + fW(s.gust, U) : '') + '. ';
    if (wx.text.length) lead += wx.text.join(', ') + ' reported. ';
    else if (s.vis != null && s.vis < 5) lead += 'Visibility is reduced to ' + fVis(s.vis, U) + '. ';
    if (spread != null && spread <= 3 && s.t > 33) lead += 'Air is near saturation (spread ' + conv.dt(spread, U).toFixed(0) + '°), so fog, mist or low cloud is likely. ';
    if (spread != null && spread <= 3 && s.t <= 33 && s.t > 28) lead += 'Near-saturated air close to freezing: watch for ice and frost. ';

    let h = '<div class="card"><div style="display:flex;gap:8px;align-items:flex-start"><div style="flex:1;min-width:0"><h2 style="margin:0;font-size:17px">' + esc(title(s.name)) + '</h2><div class="muted small">' + esc(s.id + ' - ' + (s.county ? s.county + ' Co., ' : '') + s.state + ' - ' + CLASSES[s.cls].label.split(' (')[0]) + '</div></div>' + (fc ? '<span class="fc ' + fc + '" title="Aviation flight category from ceiling and visibility">' + fc + '</span>' : '') + '</div>'
      + '<div class="small" style="margin:6px 0 10px">Observed <b class="age ' + ac + '">' + ago(s) + '</b> <span class="muted">(' + new Date(s.valid).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' your time)</span>' + (ac === 'stale' ? ' <span style="color:var(--warn)">- this station may have stopped reporting</span>' : '') + '</div>'
      + '<p class="lead">' + lead + '</p><button class="btn big" id="openX" type="button">Open charts, data tables &amp; export</button></div>';

    h += '<div class="card"><h3>Temperature and moisture</h3><div class="kv">' + kv('Temperature', fT(s.t, U)) + kv('Feels like', fT(feel, U), s.feel == null ? 'same as air temp' : (s.feel < s.t - 1 ? 'wind chill' : s.feel > s.t + 1 ? 'heat index' : '')) + kv('Dew point', fT(s.td, U)) + kv('Humidity', s.rh == null ? '-' : s.rh.toFixed(0) + '%')
      + (s.hi != null || s.lo != null ? kv('Today\'s high', fT(s.hi, U)) + kv('Today\'s low', fT(s.lo, U)) : '')
      + (spread != null ? kv('Dew point spread', conv.dt(spread, U).toFixed(1) + '°' + U.t, spread <= 3 ? 'near saturation' : spread > 25 ? 'very dry' : '') : '')
      + (s.t != null && s.rh != null ? kv('Wet-bulb', fT(wetBulbF(s.t, s.rh), U), 'lowest temp by evaporation') : '') + '</div></div>';

    const calmW = s.kt == null || s.kt < 1 || s.dir == null;
    h += '<div class="card"><h3>Wind<span class="tag">' + (s.kt != null ? beaufort(s.kt) : 'no wind data') + '</span></h3><div id="compassBox">' + compassSvg(s.dir, s.kt, s.gust, U, null, 'cA') + '</div><div class="wcap">' + (calmW ? (s.kt != null ? 'Calm' : 'No wind reported') : 'Blowing <b>from the ' + compass(s.dir) + '</b> <span>' + Math.round(s.dir) + '\u00b0</span>') + '</div><div class="kv k3">' + kv('Speed', fW(s.kt, U)) + kv('Gust', fW(s.gust, U)) + kv('Peak today', fW(s.maxg, U), s.maxgT ? 'at ' + new Date(s.maxgT).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '') + '</div><p class="note" style="margin-top:8px">Dots inside the dial are the last 24 hours of wind directions (newest brightest). The colored arc shows where it is coming from.</p></div>';

    const lay = s.sky.map(([c, ht]) => '<div>' + esc(CLOUD[c] || c) + (ht != null ? ' at ' + fFt(ht, U) : '') + '</div>').join('');
    h += '<div class="card"><h3>Air, sky and visibility</h3><div class="kv">' + kv('Sea-level pressure', s.mslp != null ? s.mslp.toFixed(1) + ' <em>hPa</em>' : '-', s.alti != null ? 'altimeter ' + s.alti.toFixed(2) + ' inHg' : '') + kv('Visibility', fVis(s.vis, U), s.vis != null && s.vis >= 10 ? 'unrestricted' : '')
      + kv('Ceiling', ceil != null ? fFt(ceil, U) : (s.sky.length ? 'none' : '-'), ceil != null ? 'lowest broken/overcast layer' : '')
      + (spread != null && s.cls !== 'air' ? kv('Est. cloud base', fFt(Math.max(0, spread) * 228, U), 'from T minus Td') : '') + '</div>'
      + (lay ? '<div class="layers" style="margin-top:8px"><span class="muted small">Cloud layers</span>' + lay + '</div>' : '') + '</div>';

    if (wx.text.length) h += '<div class="card"><h3>Weather right now</h3><div class="layers">' + wx.text.map((t) => '<div>' + esc(t) + '</div>').join('') + '</div><p class="note" style="margin-top:6px">Decoded from the station\'s present-weather code (' + esc(s.wx) + ').</p></div>';

    if (s.p1 != null || s.pday != null || s.pmon != null || s.snowd != null || s.snow != null) {
      h += '<div class="card"><h3>Precipitation</h3><div class="kv">' + (s.p1 != null ? kv('Last hour', fRain(s.p1, U)) : '') + kv('Today', fRain(s.pday, U)) + (s.pmon != null ? kv('This month', fRain(s.pmon, U)) : '') + (s.snow != null ? kv('Snowfall today', s.snow.toFixed(1) + ' in') : '') + (s.snowd != null ? kv('Snow depth', s.snowd.toFixed(0) + ' in') : '') + '</div></div>';
    }
    const sm = s.soilM.some((x) => x != null), stp = s.soilT.some((x) => x != null);
    if (sm || stp || s.srad != null) {
      const dep = ['2 in', '4 in', '8 in', '20 in', '40 in'];
      h += '<div class="card"><h3>Ground and sun</h3>' + (s.srad != null ? '<div class="kv" style="margin-bottom:8px">' + kv('Solar radiation', s.srad.toFixed(0) + ' <em>W/m²</em>', s.srad < 5 ? 'night or heavy overcast' : '') + '</div>' : '')
        + (sm || stp ? '<div class="layers"><span class="muted small">Soil by depth (nominal)</span>' + dep.map((d, i) => (s.soilM[i] != null || s.soilT[i] != null) ? '<div>' + d + ': ' + (s.soilT[i] != null ? fT(s.soilT[i], U) : '-') + (s.soilM[i] != null ? ' | moisture ' + s.soilM[i].toFixed(0) + '%' : '') + '</div>' : '').join('') + '</div>' : '') + '</div>';
    }

    h += '<div class="card" id="histCard"><h3>Last 24 hours<span class="tag">your local time</span></h3><button class="btn small" id="openX2" type="button" style="margin-bottom:10px">Open full charts &amp; archive</button><div id="histBody"><p class="note">Loading history...</p></div></div>';
    if (s.raw && s.cls === 'air') h += '<div class="card"><h3>Raw METAR</h3><div class="raw">' + esc(s.raw) + '</div></div>';
    h += '<p class="note">Raw data from an unverified station. Mesonet and road-weather sensors can be wrong, iced over or poorly sited.</p>';
    pane.innerHTML = h;
    if (S.hist && S.hist.key === s.key) paintHist();
  }

  async function loadHistory(s) {
    const tok = ++S.histTok;
    const d0 = /^\d{4}-\d{2}-\d{2}$/.test(s.ld) ? s.ld : new Date(s.valid).toISOString().slice(0, 10);
    const t = Date.parse(d0 + 'T00:00:00Z') - 864e5, d1 = new Date(t).toISOString().slice(0, 10);
    try {
      const url = (d) => API + '/obhistory.json?station=' + encodeURIComponent(s.id) + '&network=' + encodeURIComponent(s.net) + '&date=' + d + '&full=1';
      const [a, b] = await Promise.all([getJson(url(d1)).catch(() => ({ data: [] })), getJson(url(d0)).catch(() => ({ data: [] }))]);
      if (tok !== S.histTok) return;
      const cut = Date.now() - 25 * 3600e3, seen = new Set(), pts = [];
      for (const r of a.data.concat(b.data)) { const ts = Date.parse(r.utc_valid); if (!(ts >= cut) || seen.has(ts)) continue; seen.add(ts); pts.push({ ts, dir: num(r.drct), t: num(r.tmpf), td: num(r.dwpf), kt: num(r.sknt), gust: num(r.gust), p: num(r.mslp) != null ? num(r.mslp) : (num(r.alti) != null ? num(r.alti) * 33.8639 : null), r1: num(r.p01i), vis: num(r.vsby) }); }
      pts.sort((x, y) => x.ts - y.ts);
      S.hist = { key: s.key, pts };
    } catch (e) { if (tok !== S.histTok) return; S.hist = { key: s.key, pts: [], err: true }; }
    paintHist();
  }

  function lineChart(c, series, o) {
    const { g, w, h } = prep(c, 118), padL = 38, padR = 8, padT = 8, padB = 18, now = Date.now(), t0 = now - 24 * 3600e3;
    const all = series.flatMap((s) => s.d.map((p) => p.v)); if (!all.length) return false;
    let lo = Math.min(...all), hi = Math.max(...all); if (o.min != null) lo = Math.min(lo, o.min); if (hi - lo < (o.minSpan || 1)) { const m = (hi + lo) / 2; lo = m - (o.minSpan || 1) / 2; hi = m + (o.minSpan || 1) / 2; }
    const pad = (hi - lo) * 0.1; lo -= o.min != null ? 0 : pad; hi += pad;
    const X = (t) => padL + (t - t0) / (now - t0) * (w - padL - padR), Y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
    g.font = '10px "JetBrains Mono", monospace'; g.fillStyle = '#8ea1bb'; g.strokeStyle = '#1d2b40'; g.lineWidth = 1; g.textBaseline = 'middle'; g.textAlign = 'right';
    for (let i = 0; i < 3; i++) { const v = lo + (hi - lo) * i / 2, y = Y(v); g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke(); g.fillText(o.fmt(v), padL - 5, y); }
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    for (let k = 0; k <= 4; k++) { const t = t0 + k * 6 * 3600e3; g.fillText(new Date(t).toLocaleTimeString([], { hour: 'numeric' }).replace(' ', '').toLowerCase(), clamp(X(t), padL + 10, w - 14), h - 4); }
    for (const s of series) {
      if (o.bars) { const bw = Math.max(2, (w - padL - padR) / 60); g.fillStyle = s.c; for (const p of s.d) g.fillRect(X(p.t) - bw / 2, Y(p.v), bw, Y(lo) - Y(p.v)); continue; }
      g.strokeStyle = s.c; g.lineWidth = s.w || 1.8; g.beginPath(); let pen = false, last = 0;
      for (const p of s.d) { if (pen && p.t - last > 3 * 3600e3) pen = false; if (pen) g.lineTo(X(p.t), Y(p.v)); else { g.moveTo(X(p.t), Y(p.v)); pen = true; } last = p.t; }
      g.stroke();
      if (s.d.length < 3) { g.fillStyle = s.c; for (const p of s.d) { g.beginPath(); g.arc(X(p.t), Y(p.v), 2.5, 0, 6.2832); g.fill(); } }
    }
    return true;
  }
  function paintHist() {
    const body = $('histBody'); if (!body || !S.hist || S.hist.key !== S.sel) return;
    const U = S.U, pts = S.hist.pts, pick = (f, cv) => pts.filter((p) => f(p) != null).map((p) => ({ t: p.ts, v: cv(f(p)) }));
    const charts = [
      ['Temperature (orange) and dew point (teal)', [{ d: pick((p) => p.t, (x) => conv.t(x, U)), c: '#ff9a3c' }, { d: pick((p) => p.td, (x) => conv.t(x, U)), c: '#4fd8c8' }], { fmt: (v) => v.toFixed(0) + '°', minSpan: 6 }],
      ['Wind speed (blue) and gusts (red), ' + (U.w === 'kmh' ? 'km/h' : U.w), [{ d: pick((p) => p.gust, (x) => conv.w(x, U)), c: '#ff6b5e', w: 1.2 }, { d: pick((p) => p.kt, (x) => conv.w(x, U)), c: '#3b82f6' }], { fmt: (v) => v.toFixed(0), min: 0, minSpan: 8 }],
      ['Sea-level pressure, hPa (falling fast = weather change)', [{ d: pick((p) => p.p, (x) => x), c: '#ffd23f' }], { fmt: (v) => v.toFixed(0), minSpan: 4 }],
      ['Visibility, ' + (U.t === 'C' ? 'km' : 'miles'), [{ d: pick((p) => p.vis, (x) => conv.vis(x, U)), c: '#b78bff' }], { fmt: (v) => v.toFixed(0), min: 0, minSpan: 4 }],
      ['Precipitation reported each observation, ' + (U.t === 'C' ? 'mm' : 'in'), [{ d: pick((p) => (p.r1 > 0 ? p.r1 : null), (x) => conv.rain(x, U)), c: '#6fd3ff' }], { fmt: (v) => v.toFixed(U.t === 'C' ? 1 : 2), min: 0, minSpan: 0.05, bars: true }],
    ];
    const live = charts.filter((c) => c[1].some((s) => s.d.length));
    if (!live.length) { body.innerHTML = '<p class="note">' + (S.hist.err ? 'History could not be loaded.' : 'This network does not report a time series we can chart.') + '</p>'; return; }
    const cb = $('compassBox'), cs0 = S.all.get(S.sel);
    if (cb && cs0) cb.innerHTML = compassSvg(cs0.dir, cs0.kt, cs0.gust, U, pts.filter((p) => p.dir != null).slice(-40).map((p) => p.dir), 'cB');
    body.innerHTML = live.map((c, i) => '<h4 class="note" style="margin:' + (i ? 12 : 0) + 'px 0 4px">' + esc(c[0]) + '</h4><canvas class="chart" data-i="' + i + '"></canvas>').join('');
    body.querySelectorAll('canvas').forEach((cn) => { const c = live[+cn.dataset.i]; lineChart(cn, c[1].filter((s) => s.d.length), c[2]); });
  }
  window.addEventListener('resize', () => { scheduleArea(); paintHist(); });

  /* ------------------------------------------------------------------ boot */
  function hash() {
    const c = map.getCenter(), s = S.sel ? S.all.get(S.sel) : null;
    const h = '#v=' + S.var + '&d=' + (S.dots ? 1 : 0) + '&b=' + (S.barbs ? 1 : 0) + '&x=' + S.text.join(',') + '&c=' + c.lat.toFixed(3) + ',' + c.lng.toFixed(3) + '&z=' + map.getZoom() + (s ? '&s=' + encodeURIComponent(s.net + ':' + s.id) + '&st=' + encodeURIComponent(s.state) : '');
    try { history.replaceState(null, '', h); } catch (e) { /* ignore */ }
  }
  map.on('moveend zoomend resize', () => { draw(); hash(); renderNets(); loadView(); scheduleArea(); });

  (function fromHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    if (VARS.some((v) => v.k === p.get('v'))) S.var = p.get('v');
    if (p.has('d')) S.dots = p.get('d') !== '0';
    if (p.has('b')) S.barbs = p.get('b') !== '0';
    if (p.has('x')) S.text = cleanText(p.get('x').split(','));
    const c = (p.get('c') || '').split(',').map(Number), z = +p.get('z');
    if (c.length === 2 && c.every(Number.isFinite) && Number.isFinite(z)) map.setView(c, clamp(z, 3, 12), { animate: false });
    if (p.get('s')) { S.pendingSel = p.get('s'); if (p.get('st')) S.pendingState = p.get('st'); }
  })();

  renderVars(); renderNets(); legend(); updateChips();
  $('tabSt').disabled = true;
  loadCore().then(async () => { if (S.pendingState) { await loadState(S.pendingState, false); rebuild(); const k = S.pendingSel; if (k && S.all.has(k)) select(k, false); } });
  setInterval(() => { if (!document.hidden) { loadCore(); } }, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.coreAt > 4 * 60 * 1000) loadCore(); });
  const CSObs = window.CSObs = { S, map, API, NWS_API, getJson, num, esc, title, CLASSES, conv, fT, fW, fVis, fRain, fPres, fFt, compass, beaufort, compassSvg, ramp, VARS, WIND_STOPS, TEMP_STOPS, select, ageMin, flightCat, ceilingFt, wetBulbF, dewWord, tempWord, median, clamp, decodeWx, explorer: null, home: null, setTab };
  window.__obsDiag = () => ({ stations: S.all.size, air: S.air.length, other: S.oth.length, shown: S.vAir ? S.vAir.length + S.vOth.length : 0, states: [...S.states.entries()], zoom: map.getZoom(), sel: S.sel, err: S.lastErr });
})();
