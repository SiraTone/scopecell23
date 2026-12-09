/* CS-TOR v2.2 Interactive Viewer (cellscope.live). Experimental, not an official forecast. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const DATA_BASE = '/data/cstor-data';
  const CONUS_BOUNDS = [[24.25, -125.00], [48.00, -65.25]];
  const store = {
    get(k, d) { try { const v = localStorage.getItem('cstor.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('cstor.' + k, JSON.stringify(v)); } catch (e) {} },
  };

  // Mobile drawer
  const sideBtn = $('#sideBtn');
  if (sideBtn) {
    sideBtn.onclick = () => {
      const o = document.body.classList.toggle('sideopen');
      sideBtn.setAttribute('aria-expanded', o);
      setTimeout(() => map.invalidateSize(), 200);
    };
  }

  // Map setup
  const BASES = {
    dark: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    light: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    street: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
  };
  const map = L.map('map', { zoomSnap: 0.25, minZoom: 3, maxZoom: 11, zoomControl: true, attributionControl: false }).setView([38.5, -96.0], 4.5);
  map.on('click', () => document.body.classList.remove('sideopen'));
  let baseLayer = null;
  function setBase(k) {
    if (baseLayer) map.removeLayer(baseLayer);
    baseLayer = L.tileLayer(BASES[k] || BASES.dark, { maxNativeZoom: 10, maxZoom: 11, crossOrigin: true }).addTo(map);
    baseLayer.setZIndex(1);
    store.set('base', k);
  }
  const PANES = { spc: 420, tor: 430, warn: 440 };
  Object.entries(PANES).forEach(([n, z]) => { map.createPane(n).style.zIndex = z; });
  L.control.attribution({ prefix: false }).addAttribution('CS-TOR v2.2 | NWS/SPC | Esri').addTo(map);

  const savedBase = store.get('base', 'dark');
  $('#baseSel').value = savedBase;
  setBase(savedBase);
  $('#baseSel').onchange = () => setBase($('#baseSel').value);

  // View mode: static CS-SNOW-style contour map (default) or interactive Leaflet map
  function setView(mode) {
    const st = mode !== 'live';
    document.body.classList.toggle('static', st);
    $('#vwStatic').classList.toggle('on', st);
    $('#vwLive').classList.toggle('on', !st);
    store.set('view', st ? 'static' : 'live');
    if (!st) setTimeout(() => map.invalidateSize(), 50);
  }
  $('#vwStatic').onclick = () => setView('static');
  $('#vwLive').onclick = () => setView('live');
  setView(store.get('view', 'static'));

  // CS-TOR v2.2 overlay
  let torOverlay = null;
  let currentOverlayUrl = null;
  function showOverlay(url) {
    currentOverlayUrl = url;
    if (torOverlay) { map.removeLayer(torOverlay); torOverlay = null; }
    if (!url || !$('#lyTor').checked) return;
    torOverlay = L.imageOverlay(url, CONUS_BOUNDS, {
      pane: 'tor',
      opacity: $('#opTor').value / 100,
      interactive: false,
    }).addTo(map);
  }
  $('#lyTor').onchange = () => showOverlay(currentOverlayUrl);
  $('#opTor').oninput = () => { if (torOverlay) torOverlay.setOpacity($('#opTor').value / 100); };

  // Load latest.json
  const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  (async function () {
    try {
      const r = await fetch(DATA_BASE + '/latest.json?t=' + Math.floor(Date.now() / 60000));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const m = await r.json();
      const d = new Date(m.run_utc);
      $('#runInfo').textContent = 'Run: ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + String(d.getUTCHours()).padStart(2, '0') + 'Z';
      const btns = $('#leadBtns');
      (m.frames || []).forEach((f, i) => {
        const match = f.match(/f(\d+)/i);
        const h = match ? parseInt(match[1], 10) : null;
        const ovName = (m.overlays && m.overlays[f]) || f.replace(/\.png$/i, '_overlay.png');
        const btn = document.createElement('button');
        btn.textContent = h != null ? ('F' + String(h).padStart(2, '0') + ' (+' + h + 'h)') : f;
        btn.onclick = () => {
          [...btns.children].forEach((b) => b.classList.toggle('on', b === btn));
          $('#staticImg').src = DATA_BASE + '/' + f + '?v=' + (m.published || '');
          showOverlay(DATA_BASE + '/' + ovName + '?v=' + (m.published || ''));
        };
        btns.appendChild(btn);
        if (i === 0) btn.click();
      });
    } catch (e) {
      $('#runInfo').textContent = 'Latest run unavailable right now.';
    }
  })();

  // SPC outlooks (public NWS GeoJSON)
  const SPC_URL = 'https://www.spc.noaa.gov/products/outlook/';
  const SPC = { layer: null, cache: {}, seq: 0 };
  const spcTime = (v) => {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(v || ''); if (!m) return '';
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
    return d.toUTCString().slice(8, 11) + ' ' + (+m[3]) + ' ' + m[4] + m[5] + 'Z';
  };
  async function spcLoad(key) {
    const hit = SPC.cache[key];
    if (hit && Date.now() - hit.t < 600000) return hit.d;
    const r = await fetch(SPC_URL + key + '.nolyr.geojson', { cache: 'no-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json(); SPC.cache[key] = { t: Date.now(), d }; return d;
  }
  async function showSpc() {
    const key = $('#spcSel').value, mine = ++SPC.seq;
    store.set('spc', key);
    if (SPC.layer) { map.removeLayer(SPC.layer); SPC.layer = null; }
    $('#spcKey').innerHTML = ''; $('#spcInfo').textContent = key ? 'Loading...' : 'Choose an outlook to draw it on the map.';
    if (!key) return;
    let d;
    try { d = await spcLoad(key); } catch (e) { if (mine === SPC.seq) $('#spcInfo').textContent = 'SPC outlook unavailable right now.'; return; }
    if (mine !== SPC.seq) return;
    const fs = (d.features || []).filter((f) => f.properties && f.properties.fill && f.geometry);
    const p0 = (d.features && d.features[0] && d.features[0].properties) || {};
    if (!fs.length) { $('#spcInfo').textContent = 'No areas outlined: nothing above the lowest risk level.'; return; }
    SPC.layer = L.geoJSON({ type: 'FeatureCollection', features: fs }, {
      pane: 'spc', interactive: false,
      style: (f) => ({ color: f.properties.stroke || f.properties.fill, weight: 1.6, fillColor: f.properties.fill, fillOpacity: 0.55, opacity: 0.95 }),
    }).addTo(map);
    $('#spcInfo').textContent = 'Valid ' + spcTime(p0.VALID) + ' to ' + spcTime(p0.EXPIRE) + ' (issued ' + spcTime(p0.ISSUE) + ')';
    $('#spcKey').innerHTML = fs.map((f) => '<i style="background:' + f.properties.fill + '" title="' + (f.properties.LABEL2 || '') + '">' + (f.properties.LABEL || '') + '</i>').join('');
  }
  function stepSpc(dir) {
    const sel = $('#spcSel'), n = sel.options.length;
    sel.selectedIndex = (sel.selectedIndex + dir + n) % n; showSpc();
  }
  $('#spcSel').onchange = showSpc;
  $('#spcPrev').onclick = () => stepSpc(-1);
  $('#spcNext').onclick = () => stepSpc(1);
  $('#opSpc').oninput = () => { const g = map.getPane('spc'); if (g) g.style.opacity = $('#opSpc').value / 100; };
  { const g = map.getPane('spc'); if (g) g.style.opacity = 0.6; }
  { const k = store.get('spc'); if (k && [...$('#spcSel').options].some((o) => o.value === k)) $('#spcSel').value = k; }
  showSpc();

  // NWS Warnings & Watches (public api.weather.gov)
  const WARN_COLORS = {
    'Tornado Warning': '#ff2a2a',
    'Severe Thunderstorm Warning': '#f59a1c',
    'Tornado Watch': '#e6c229',
    'Severe Thunderstorm Watch': '#5ca0ff',
  };
  let warnLayer = null;
  async function loadWarnings() {
    if (warnLayer) { map.removeLayer(warnLayer); warnLayer = null; }
    if (!$('#lyWarn').checked) { $('#warnInfo').textContent = 'Off'; return; }
    $('#warnInfo').textContent = 'Loading active NWS alerts...';
    try {
      const url = 'https://api.weather.gov/alerts/active?status=actual&event=Tornado%20Warning,Severe%20Thunderstorm%20Warning,Tornado%20Watch,Severe%20Thunderstorm%20Watch';
      const r = await fetch(url, { headers: { Accept: 'application/geo+json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      const fs = (d.features || []).filter((f) => f.geometry);
      warnLayer = L.geoJSON({ type: 'FeatureCollection', features: fs }, {
        pane: 'warn',
        style: (f) => {
          const ev = f.properties && f.properties.event;
          const col = WARN_COLORS[ev] || '#94a3b8';
          return { color: col, weight: 2, fillColor: col, fillOpacity: 0.22, opacity: 0.9 };
        },
        onEachFeature: (f, layer) => {
          const p = f.properties || {};
          layer.bindPopup('<b>' + (p.event || 'Alert') + '</b><br>' + (p.areaDesc || '') + '<br><small>Expires: ' + (p.expires || '') + '</small>');
        },
      }).addTo(map);
      $('#warnInfo').textContent = fs.length ? (fs.length + ' active alert' + (fs.length === 1 ? '' : 's')) : 'No active tornado/severe alerts';
    } catch (e) {
      $('#warnInfo').textContent = 'NWS alerts unavailable right now.';
    }
  }
  $('#lyWarn').onchange = loadWarnings;
  $('#opWarn').oninput = () => { const g = map.getPane('warn'); if (g) g.style.opacity = $('#opWarn').value / 100; };
  { const g = map.getPane('warn'); if (g) g.style.opacity = 0.8; }
  loadWarnings();
})();
