// Builds basemap.json, the self-hosted basemap drawn by basemap.js.
// Sources (public domain): Natural Earth 10m land, lakes, boundary lines; US Census counties via us-atlas.
// Usage: node scripts/build-basemap.mjs <dir with land.json lakes.json countries.json prov.json counties.json> <out basemap.json>
// Needs: npm i topojson-client
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const req = createRequire(path.resolve(process.argv[2], 'x.js'));
const tj = req('topojson-client');

const [dir, out] = [process.argv[2], process.argv[3]];
const rd = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const BB = [-172, 5, -45, 76];                     // west, south, east, north: everything outside is clamped to the edge
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r2 = (v) => Math.round(v * 100) / 100;
const inBB = (c) => c[0] >= BB[0] && c[0] <= BB[2] && c[1] >= BB[1] && c[1] <= BB[3];

// Douglas-Peucker; keeps the first and last point
function rdp(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, L = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const TOL = 0.003;                                 // about 300 m: land and lakes
const area = (r) => { let a = 0; for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return Math.abs(a / 2); };
function ring(r) {
  const o = []; let px = null, py = null;
  for (const c of r) {
    const x = r2(clamp(c[0], BB[0], BB[2])), y = r2(clamp(c[1], BB[1], BB[3]));
    if (x === px && y === py) continue;
    o.push([x, y]); px = x; py = y;
  }
  const m = o.length >> 1;                        // closed ring: simplify the two halves so the chord is never zero length
  const q = o.length < 8 ? o : rdp(o.slice(0, m + 1), TOL).concat(rdp(o.slice(m), TOL).slice(1));
  return q.length >= 4 && area(q) > 0.00002 ? q : null;
}
function polys(fc) {
  const res = [];
  for (const f of fc.features) {
    const g = f.geometry; if (!g) continue;
    for (const p of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      if (!p[0].some(inBB)) continue;
      const rs = p.map(ring).filter(Boolean); if (rs.length) res.push(rs);
    }
  }
  return res;
}
function lines(fc, keep) {
  const res = [];
  for (const f of fc.features) {
    if (keep && !keep(f.properties)) continue;
    const g = f.geometry; if (!g) continue;
    for (const l of g.type === 'LineString' ? [g.coordinates] : g.coordinates) {
      if (!l.some(inBB)) continue;
      const o = []; let px = null, py = null;
      for (const c of l) { const x = r2(c[0]), y = r2(c[1]); if (x === px && y === py) continue; o.push([x, y]); px = x; py = y; }
      if (o.length >= 2) res.push(o);
    }
  }
  return res;
}
const meshLines = (topo, obj, filter) => lines({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: tj.mesh(topo, topo.objects[obj], filter) }] });

const us = rd('counties.json');
const basemap = {
  land: polys(rd('land.json')),
  lakes: polys(rd('lakes.json')),
  borders: lines(rd('countries.json')),
  prov: lines(rd('prov.json'), (p) => ['CAN', 'MEX'].includes(p.ADM0_A3)),
  states: lines(rd('prov.json'), (p) => p.ADM0_A3 === 'USA'),   // same generalisation as the coast, so state lines meet it exactly
  counties: meshLines(us, 'counties', (a, b) => a !== b && String(a.id).slice(0, 2) === String(b.id).slice(0, 2)),
};
fs.writeFileSync(out, JSON.stringify(basemap));
for (const k of Object.keys(basemap)) console.log(k, basemap[k].length);
console.log('bytes', fs.statSync(out).size);
