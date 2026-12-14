/* Self-hosted basemap for the Leaflet maps: land, lakes, borders, state and county lines drawn from basemap.json
 * (Natural Earth + US Census, built by scripts/build-basemap.mjs). No third-party tile server.
 * CSBasemap.add(map, { cities: true, theme }) returns { ready: Promise }. */
(function () {
  const THEMES = {
    dark: { sea: '#0a1017', land: '#141d2b', lake: '#0a1017', border: '#3b4d68', state: '#2a3a52', county: '#1b2738', prov: '#27364d' },
    light: { sea: '#cfd8e3', land: '#eef1f4', lake: '#cfd8e3', border: '#6f7e93', state: '#8d9bb0', county: '#d3dae2', prov: '#b4bdc9' },
  };
  let C = THEMES.dark;
  let data = null;
  const load = () => data || (data = fetch('basemap.json?v=20261216').then((r) => { if (!r.ok) throw new Error('basemap ' + r.status); return r.json(); }));

  function add(map, opt) {
    opt = opt || {};
    const T = (k) => THEMES[k] || THEMES.dark;
    C = T(opt.theme);
    map.getContainer().style.background = C.sea;
    if (!map.getPane('basemap')) { map.createPane('basemap').style.zIndex = 200; map.getPane('basemap').style.pointerEvents = 'none'; }
    const rend = L.canvas({ pane: 'basemap', padding: 0.4 });
    const flip = (r) => r.map((c) => [c[1], c[0]]);
    const base = { renderer: rend, interactive: false, smoothFactor: 0.6 };
    const fill = (polys, color) => L.polygon(polys.map((p) => p.map(flip)), Object.assign({ stroke: false, fillColor: color, fillOpacity: 1, fillRule: 'evenodd' }, base));
    const line = (ls, color, w, op) => L.polyline(ls.map(flip), Object.assign({ color, weight: w, opacity: op == null ? 1 : op, lineCap: 'round', lineJoin: 'round' }, base));

    const L_ = {};
    const out = {
      setTheme(k) {
        const t = T(k); map.getContainer().style.background = t.sea;
        if (!L_.land) { C = t; return; }
        L_.land.setStyle({ fillColor: t.land }); L_.lake.setStyle({ fillColor: t.lake });
        L_.counties.setStyle({ color: t.county }); L_.prov.setStyle({ color: t.prov }); L_.states.setStyle({ color: t.state }); L_.borders.setStyle({ color: t.border });
        C = t;
      },
      ready: load().then((d) => {
        // land and lakes are one fill each so evenodd paints a lake as a hole-free overlay in the sea colour
        L_.land = fill(d.land, C.land).addTo(map);
        L_.lake = fill(d.lakes, C.lake).addTo(map);
        const counties = L_.counties = line(d.counties, C.county, 0.6);
        const sync = () => { const z = map.getZoom(); if (z >= 6 && !map.hasLayer(counties)) counties.addTo(map); else if (z < 6 && map.hasLayer(counties)) map.removeLayer(counties); };
        L_.prov = line(d.prov, C.prov, 0.7).addTo(map);
        L_.states = line(d.states, C.state, 0.9).addTo(map);
        L_.borders = line(d.borders, C.border, 1.2).addTo(map);
        map.on('zoomend', sync); sync();
        if (opt.cities && window.HodoCities) cityLabels(map, window.HodoCities.cities);
        return d;
      }),
    };
    out.ready.catch((e) => { console.error(e); });
    return out;
  }

  function cityLabels(map, cities) {
    if (!map.getPane('place')) { map.createPane('place').style.zIndex = 450; map.getPane('place').style.pointerEvents = 'none'; }
    const minZ = { 1: 3, 2: 5, 3: 6 };
    const g = L.layerGroup().addTo(map);
    const marks = cities.map((c) => ({ z: minZ[c[3]] || 6, m: L.marker([c[1], c[2]], { pane: 'place', interactive: false, keyboard: false, icon: L.divIcon({ className: 'cs-place', html: '<span>' + c[0].replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</span>', iconSize: [0, 0] }) }) }));
    const sync = () => { const z = map.getZoom(); marks.forEach((k) => { const on = z >= k.z; if (on && !g.hasLayer(k.m)) g.addLayer(k.m); else if (!on && g.hasLayer(k.m)) g.removeLayer(k.m); }); };
    map.on('zoomend', sync); sync();
  }

  window.CSBasemap = { add };
})();
