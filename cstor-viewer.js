/* CS-TOR v3.0 Interactive Viewer (cellscope.live). Experimental, not an official forecast. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const DATA_BASE = '/data/cstor-data';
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
  L.control.attribution({ prefix: false }).addAttribution('CS-TOR v3.0 | NWS/SPC | Esri').addTo(map);

  const savedBase = store.get('base', 'dark');
  $('#baseSel').value = savedBase;
  setBase(savedBase);
  $('#baseSel').onchange = () => setBase($('#baseSel').value);

  // The page is the interactive map. The static image view is only used to show an archived run.
  function setView(mode) {
    const st = mode === 'static';
    document.body.classList.toggle('static', st);
    if (!st) setTimeout(() => map.invalidateSize(), 50);
  }
  let activeLead = null;
  const arch = {
    on: false,
    show(src, title, sub) {
      this.on = true;
      document.body.classList.add('arch-mode');
      setView('static');
      $('#stageMsg').classList.remove('show');
      $('#staticImg').onerror = () => { const m = $('#stageMsg'); m.textContent = 'This archived map could not be loaded.'; m.classList.add('show'); };
      $('#staticImg').src = src;
      $('#fullLink').href = src; $('#dockFull').href = src;
      $('#archTitle').textContent = title; $('#archSub').textContent = sub;
    },
    back() {
      if (!this.on) return;
      this.on = false;
      document.body.classList.remove('arch-mode');
      setView('live');
      if (activeLead) activeLead.click();
      document.dispatchEvent(new CustomEvent('cstor:archive-closed'));
    },
  };
  window.csView = arch;
  $('#archBack').onclick = () => arch.back();

  // City labels in the same style as the contour maps
  const CITIES = [['Seattle',47.61,-122.33],['Portland',45.52,-122.68],['Salt Lake City',40.76,-111.89],['Denver',39.74,-104.99],['Minneapolis',44.98,-93.27],['Omaha',41.26,-95.93],['Kansas City',39.10,-94.58],['Des Moines',41.59,-93.62],['Chicago',41.88,-87.63],['Milwaukee',43.04,-87.91],['Detroit',42.33,-83.05],['Indianapolis',39.77,-86.16],['St. Louis',38.63,-90.20],['Louisville',38.25,-85.76],['Cincinnati',39.10,-84.51],['Columbus',39.96,-82.99],['Cleveland',41.50,-81.69],['Pittsburgh',40.44,-79.99],['Buffalo',42.89,-78.88],['Albany',42.65,-73.76],['Boston',42.36,-71.06],['New York',40.71,-74.01],['Philadelphia',39.95,-75.17],['Washington',38.91,-77.04],['Richmond',37.54,-77.44],['Raleigh',35.78,-78.64],['Charlotte',35.23,-80.84],['Atlanta',33.75,-84.39],['Nashville',36.16,-86.78],['Memphis',35.15,-90.05],['Birmingham',33.52,-86.80],['Dallas',32.78,-96.80],['Oklahoma City',35.47,-97.52],['Wichita',37.69,-97.34],['Fargo',46.88,-96.79],['Rapid City',44.08,-103.23],['Billings',45.78,-108.50],['Boise',43.62,-116.21],['Knoxville',35.96,-83.92],['Houston',29.76,-95.37],['New Orleans',29.95,-90.07],['Phoenix',33.45,-112.07],['Los Angeles',34.05,-118.24],['Miami',25.76,-80.19]];
  map.createPane('cities').style.zIndex = 450;
  map.getPane('cities').style.pointerEvents = 'none';
  CITIES.forEach(([n, la, lo]) => L.circleMarker([la, lo], { pane: 'cities', radius: 2.2, color: '#e2e8f0', weight: 0, fillColor: '#e2e8f0', fillOpacity: .8, interactive: false })
    .bindTooltip(n, { permanent: true, direction: 'right', offset: [3, 0], className: 'cs-city', pane: 'cities' }).addTo(map));

  // CS-TOR v3.0 layer: native vector contours (GeoJSON) drawn by Leaflet
  map.createPane('torlabels').style.zIndex = 436;
  map.getPane('torlabels').style.pointerEvents = 'none';
  const torRenderer = L.svg({ pane: 'tor', padding: 0.5 });
  let torLayer = null;
  let current = { gj: null }, runNote = '';
  let torSeq = 0;
  const GJ_COLORS = {};
  function clearTor() { if (torLayer) { map.removeLayer(torLayer); torLayer = null; } }
  function drawVector(d) {
    const bands = [], lines = [], labels = [];
    (d.features || []).forEach((f) => {
      const k = f.properties && f.properties.kind;
      (k === 'band' ? bands : k === 'line' ? lines : labels).push(f);
    });
    const grp = L.layerGroup();
    L.geoJSON({ type: 'FeatureCollection', features: bands }, {
      renderer: torRenderer, interactive: false, smoothFactor: 0,
      style: (f) => ({ stroke: false, fillColor: f.properties.color, fillOpacity: 0.9, fillRule: 'evenodd' }),
    }).addTo(grp);
    L.geoJSON({ type: 'FeatureCollection', features: lines }, {
      renderer: torRenderer, interactive: false, smoothFactor: 0,
      style: (f) => ({ color: '#0f172a', weight: 1.4, opacity: 0.95, lineJoin: 'round', lineCap: 'round', fill: false }),
    }).addTo(grp);
    labels.forEach((f) => {
      const c = f.geometry.coordinates;
      L.marker([c[1], c[0]], { pane: 'torlabels', interactive: false, keyboard: false,
        icon: L.divIcon({ className: 'cs-clabel', html: '<span style="transform:translate(-50%,-50%) rotate(' + (f.properties.angle || 0) + 'deg)">' + f.properties.text + '</span>', iconSize: [0, 0] }) }).addTo(grp);
    });
    return grp;
  }
  async function showTor(gj) {
    current = { gj };
    const mine = ++torSeq;
    clearTor();
    const note = $('#torNote');
    note.textContent = runNote;
    if (!$('#lyTor').checked) return;
    if (!gj) { note.textContent = 'Contour data for this frame is not published yet.'; return; }
    try {
      const r = await fetch(gj);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (mine !== torSeq) return;
      torLayer = drawVector(d).addTo(map);
    } catch (e) {
      if (mine === torSeq) note.textContent = 'Contours could not be loaded. Reload the page in a minute.';
    }
  }
  const setTorOpacity = () => { const g = map.getPane('tor'); if (g) g.style.opacity = $('#opTor').value / 100; };
  setTorOpacity();
  $('#lyTor').onchange = () => showTor(current.gj);
  $('#opTor').oninput = setTorOpacity;

  // Load latest.json
  const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  (async function () {
    try {
      const r = await fetch(DATA_BASE + '/latest.json?t=' + Math.floor(Date.now() / 60000));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const m = await r.json();
      const d = new Date(m.run_utc);
      const z2 = (n) => String(n).padStart(2, '0');
      $('#runInfo').textContent = 'Model run ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ', ' + z2(d.getUTCHours()) + 'Z';
      if (m.valid_start_utc) {
        const pk = m.peak * 100, day = (s) => { const x = new Date(s); return x.getUTCDate() + ' ' + MON[x.getUTCMonth()] + ', ' + z2(x.getUTCHours()) + 'Z'; };
        m.window = day(m.valid_start_utc) + ' to ' + day(m.valid_end_utc);
        runNote = (new Date(m.valid_end_utc) < new Date() ? 'This forecast period has ended. The next map comes out about 08:30Z. ' : '') +
          (pk >= 2 ? 'Highest chance anywhere: ' + Math.round(pk) + '%.' : 'No area reaches 2% in this forecast.');
      }
      const msg = $('#stageMsg');
      const btns = $('#leadBtns');
      (m.frames || []).forEach((f, i) => {
        const match = f.match(/f(\d+)/i);
        const h = match ? parseInt(match[1], 10) : null;
        const gjName = m.contours && m.contours[f];
        const btn = document.createElement('button');
        if (m.window) btn.innerHTML = '<b>Tornado</b><span>Valid ' + m.window + '</span>';
        else if (h != null) {
          const v = new Date(d.getTime() + h * 3600000);
          btn.innerHTML = '<b>+' + h + ' h</b><span>Valid ' + v.getUTCDate() + ' ' + MON[v.getUTCMonth()] + ', ' + z2(v.getUTCHours()) + 'Z</span>';
        } else btn.textContent = f;
        btn.onclick = () => {
          activeLead = btn;
          [...btns.children].forEach((b) => b.classList.toggle('on', b === btn));
          const src = DATA_BASE + '/' + f + '?v=' + (m.published || '');
          msg.classList.remove('show');
          $('#staticImg').onerror = () => { msg.textContent = 'This frame could not be loaded. Try another forecast hour or reload the page.'; msg.classList.add('show'); };
          $('#staticImg').src = src;
          $('#fullLink').href = src; $('#dockFull').href = src;
          showTor(gjName ? DATA_BASE + '/' + gjName + '?v=' + (m.published || '') : null);
        };
        btns.appendChild(btn);
        if (i === 0) btn.click();
      });
    } catch (e) {
      $('#runInfo').textContent = 'Latest run unavailable';
      const mm = $('#stageMsg'); mm.textContent = 'The latest CS-TOR run could not be loaded. Reload the page in a minute.'; mm.classList.add('show');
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
