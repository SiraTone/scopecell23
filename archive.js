/* CellScope StormSim public archives: an interactive map (drag to pan, wheel / pinch / buttons to zoom, hover and click
   for details) over a period of simulated time. One script serves both pages; <body data-mode> picks which.
     warnings  - tornado and severe thunderstorm warning polygons, with a replay that shows the ones active at each moment
     tornadoes - tornado paths coloured by EF rating, drawn in the look of a classic tornado-track archive map
   Data: /api/wxsim/archive/{extent,warnings,tornadoes}. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const API = window.ARCHIVE_API || "";                     // the cellscope.live copy points this at the wxsim app
  const DATA = window.ARCHIVE_DATA || "/static";            // and serves the base-map files itself
  const MODE = document.body.dataset.mode === "tornadoes" ? "tornadoes" : "warnings";
  const TOR = MODE === "tornadoes";
  const HOUR = 3600e3, DAY = 24 * HOUR, MAX_WARN_SPAN = 60 * DAY;
  const D = Math.PI / 180;
  const EF_COL = ["#3b82ff", "#ffd21a", "#ff8c1a", "#ff3030", "#ff2bd6", "#b57bff"];
  const EFU_COL = "#19e0d0";
  const efCol = ef => ef < 0 ? EFU_COL : EF_COL[Math.min(5, ef)];
  const efName = ef => ef < 0 ? "EFU" : "EF" + ef;
  const EF_W = [3.5, 4.2, 5.2, 6.5, 8, 9.5];
  const THEME = TOR
    ? { sea: "#4b5961", land: "#727c7f", state: "rgba(255,255,255,0.6)", dash: [5, 4], county: "rgba(255,255,255,0.16)", road: "rgba(255,255,255,0.2)", label: "#fff", halo: "rgba(35,42,46,0.9)", dots: false }
    : { sea: "#0b141d", land: "#1d2833", state: "rgba(235,240,245,0.55)", dash: [], county: "rgba(190,205,215,0.13)", road: "rgba(190,205,215,0.18)", label: "#e8eef4", halo: "rgba(5,9,13,0.9)", dots: true };
  const WSTAT = { radar: "Radar indicated", observed: "Tornado observed", pds: "Particularly dangerous situation", emergency: "Tornado emergency" };

  /* ------------------------------------------------------------ small helpers */
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === "class") e.className = attrs[k]; else if (k === "style") e.style.cssText = attrs[k];
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }
  const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };
  const parse = s => Date.parse(s + "Z");
  const iso = ms => new Date(ms).toISOString().slice(0, 19);
  const two = n => String(n).padStart(2, "0");
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hhmm = ms => { const d = new Date(ms); return two(d.getUTCHours()) + two(d.getUTCMinutes()) + "Z"; };
  const dmy = (ms, yr) => { const d = new Date(ms); return MON[d.getUTCMonth()] + " " + d.getUTCDate() + (yr ? ", " + d.getUTCFullYear() : ""); };
  const stamp = (ms, yr) => hhmm(ms) + " " + dmy(ms, yr);
  const num = n => Math.round(n).toLocaleString("en-US");
  const plural = (n, a, b) => n + " " + (n === 1 ? a : b);
  const clampN = (x, a, b) => x < a ? a : x > b ? b : x;

  /* ------------------------------------------------------------ projection (Lambert conformal conic) */
  const tn = lat => Math.tan(Math.PI / 4 + lat * D / 2);
  const N = Math.log(Math.cos(33 * D) / Math.cos(45 * D)) / Math.log(tn(45) / tn(33));
  const F = Math.cos(33 * D) * Math.pow(tn(33), N) / N;
  const RHO0 = F / Math.pow(tn(39), N);
  const proj = (lat, lon) => {
    const rho = F / Math.pow(tn(lat), N), th = N * (lon + 96) * D;
    return [rho * Math.sin(th), RHO0 - rho * Math.cos(th)];
  };
  const US_BOX = [24.5, -124.5, 49.5, -67];                 // lat0, lon0, lat1, lon1

  /* ------------------------------------------------------------ base map, projected once */
  let base = null;
  function pack(lines, split) {                              // [[lon,lat],...] lines -> Float32Array [x,y,...]; long edges are split
    return lines.map(line => {
      const out = [];
      for (let i = 0; i < line.length; i++) {
        const b = line[i], a = line[i - 1];
        const n = a && split ? Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / 0.5)) : 1;
        for (let k = 1; k <= n; k++) {
          const lat = a && n > 1 ? a[1] + (b[1] - a[1]) * k / n : b[1], lon = a && n > 1 ? a[0] + (b[0] - a[0]) * k / n : b[0];
          out.push(...proj(lat, lon));
        }
      }
      return Float32Array.from(out);
    });
  }
  function loadBase() {
    const get = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); });
    return Promise.all(["/usawx/base.json", "/canada/base.json", "/world-land.json", "/places-us.json", "/places-ca.json"].map(u => get(DATA + u)))
      .then(([us, ca, world, pus, pca]) => {
        const places = pus.concat(pca).sort((a, b) => b.pop - a.pop);
        base = {
          land: pack(world.land || [], true), states: pack(us.states.concat(ca.states || []), true),
          counties: pack(us.counties, false), roads: pack(us.interstates || [], false),
          places: places.map(p => ({ city: p.city, st: p.st, pop: p.pop, p: proj(p.lat, p.lon) })),
        };
        draw();
      });
  }

  /* ------------------------------------------------------------ canvas and view */
  const cv = $("map"), g = cv.getContext("2d");
  let CW = 800, CH = 600, DPR = 1;
  const view = { cx: 0, cy: 0, s: 1000 };
  let sRef = 1000;                                            // scale that fits the whole country: zoom is measured against it
  function resize() {
    const r = cv.getBoundingClientRect();
    DPR = Math.min(2, window.devicePixelRatio || 1);
    CW = Math.max(200, r.width); CH = Math.max(200, r.height);
    cv.width = Math.round(CW * DPR); cv.height = Math.round(CH * DPR);
    const keep = view.s / sRef;
    sRef = fitScale(boxPoints(US_BOX), 0.04);
    if (!resize.once) { resize.once = true; fitView(false); } else view.s = clampScale(keep * sRef);
    draw();
  }
  function boxPoints(b) {
    const out = [];
    for (let k = 0; k <= 8; k++) {
      const lat = b[0] + (b[2] - b[0]) * k / 8, lon = b[1] + (b[3] - b[1]) * k / 8;
      out.push(proj(b[0], lon), proj(b[2], lon), proj(lat, b[1]), proj(lat, b[3]));
    }
    return out;
  }
  const bounds = pts => {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const q of pts) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    return [x0, y0, x1, y1];
  };
  function fitScale(pts, pad, minSpan) {
    const [x0, y0, x1, y1] = bounds(pts), ms = minSpan || 0.02;
    return Math.min(CW * (1 - 2 * pad) / Math.max(x1 - x0, ms), CH * (1 - 2 * pad) / Math.max(y1 - y0, ms * 0.7));
  }
  const clampScale = s => clampN(s, sRef * 0.55, sRef * 600);
  function target(pts, minSpan) {
    const [x0, y0, x1, y1] = bounds(pts);
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: clampScale(fitScale(pts, 0.08, minSpan)) };
  }
  let anim = 0;
  function flyTo(t, animate) {
    cancelAnimationFrame(anim);
    const from = { ...view };
    if (!animate || matchMedia("(prefers-reduced-motion: reduce)").matches) { Object.assign(view, t); draw(); return; }
    const t0 = performance.now();
    const step = now => {
      const k = Math.min(1, (now - t0) / 450), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const ls = Math.log(from.s) + (Math.log(t.s) - Math.log(from.s)) * e;
      view.s = Math.exp(ls); view.cx = from.cx + (t.cx - from.cx) * e; view.cy = from.cy + (t.cy - from.cy) * e;
      draw();
      if (k < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }
  function fitView(animate) {
    const pts = [];
    for (const it of shown()) for (let i = 0; i < it.pp.length; i += 2) pts.push([it.pp[i], it.pp[i + 1]]);
    flyTo(pts.length ? target(pts, 0.07) : target(boxPoints(US_BOX)), animate);
  }
  const toScreen = (px, py) => [CW / 2 + (px - view.cx) * view.s, CH / 2 - (py - view.cy) * view.s];
  const toProj = (sx, sy) => [view.cx + (sx - CW / 2) / view.s, view.cy - (sy - CH / 2) / view.s];
  function zoomAt(sx, sy, factor) {
    const [px, py] = toProj(sx, sy), s = clampScale(view.s * factor);
    view.s = s; view.cx = px - (sx - CW / 2) / s; view.cy = py + (sy - CH / 2) / s;
    draw();
  }

  /* ------------------------------------------------------------ data, filters, selection */
  let ext = null, sel = null, follow = 0, items = [], meta = null, T = null;     // follow: hours of a "last N" preset, "all", or 0
  const filt = { q: "", sel: "", on: TOR ? { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, "-1": 1 } : { TO: 1, SV: 1 } };
  let picked = null, hovered = null, sortKey = "new", listMax = 120;
  const loLim = () => Math.floor(parse(ext.first) / HOUR) * HOUR;
  const hiLim = () => Math.max(loLim() + HOUR, Math.ceil(parse(ext.now) / HOUR) * HOUR);

  const wTitle = w => w.phen === "TO" ? "Tornado Warning" : "Severe Thunderstorm Warning";
  function prep(it) {                                         // projected coordinates for drawing and hit tests
    const pts = TOR ? it.track : it.poly;
    it.pp = new Float64Array(pts.length * 2);
    pts.forEach((p, i) => { const q = proj(p[0], p[1]); it.pp[2 * i] = q[0]; it.pp[2 * i + 1] = q[1]; });
    if (TOR) { it.t0 = parse(it.start.t); it.key = String(it.ef); }
    else { it.t0 = parse(it.issued); it.t1 = parse(it.expires); it.key = it.phen; it.bb = bounds(Array.from({ length: it.pp.length / 2 }, (_, i) => [it.pp[2 * i], it.pp[2 * i + 1]])); }
    it.search = (TOR
      ? [it.id, it.name, it.start.short, it.start.county, it.start.st, it.end && it.end.short, it.states.join(" "), it.wfo_name]
      : [it.id, it.wfo, it.wfo_name, (it.counties || []).join(" "), it.locdesc]).join(" ").toLowerCase();
    return it;
  }
  const wfoOf = w => w.wfo_name || w.wfo || w.id.split("-")[0];     // older rows carry only the id, which starts with the office code
  function passes(it) {
    if (!filt.on[it.key]) return false;
    if (filt.sel) {
      if (TOR ? !it.states.includes(filt.sel) : wfoOf(it) !== filt.sel) return false;
    }
    return !filt.q || it.search.includes(filt.q);
  }
  const visible = () => items.filter(passes);
  /* what is drawn: the filtered ones, narrowed to a moment when the replay is on */
  function shown() {
    const v = visible();
    if (T == null) return v;
    return TOR ? v.filter(t => t.t0 <= T) : v.filter(w => w.t0 <= T && T < w.t1);
  }

  async function load() {
    const mine = ++load.seq, want = sel.slice();
    say("Loading...");
    try {
      const r = await fetch(API + "/api/wxsim/archive/" + MODE + "?start=" + iso(want[0]) + "&end=" + iso(want[1]), { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "server answered " + r.status);
      if (mine !== load.seq) return;
      meta = d;
      items = (TOR ? d.tornadoes : d.warnings).map(prep);
      if (picked && !items.find(i => i.id === picked.id)) picked = null; else if (picked) picked = items.find(i => i.id === picked.id);
      hovered = null; listMax = 120;
      buildFilters(); render(); showDetail();
      if (picked && load.first) pick(picked, true); else fitView(true);       // a linked id: open on it
      load.first = false;
      replayReset();
    } catch (e) { if (mine === load.seq) say("Could not load the archive: " + e.message, true); }
  }
  load.seq = 0; load.first = true;
  function say(t, bad) { const m = $("msg"); clear(m); m.append(el("span", { class: bad ? "warn" : "" }, t)); }

  /* ------------------------------------------------------------ drawing */
  let queued = 0;
  function draw() { if (!queued) queued = requestAnimationFrame(paint); }
  function strokeLines(list, color, width, dash) {
    g.beginPath();
    const s = view.s, ox = CW / 2 - view.cx * s, oy = CH / 2 + view.cy * s;
    for (const r of list) for (let i = 0; i < r.length; i += 2) { const x = r[i] * s + ox, y = oy - r[i + 1] * s; if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.setLineDash(dash || []); g.strokeStyle = color; g.lineWidth = width; g.stroke(); g.setLineDash([]);
  }
  function fillRings(list, color) {
    g.beginPath();
    const s = view.s, ox = CW / 2 - view.cx * s, oy = CH / 2 + view.cy * s;
    for (const r of list) { for (let i = 0; i < r.length; i += 2) { const x = r[i] * s + ox, y = oy - r[i + 1] * s; if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.closePath(); }
    g.fillStyle = color; g.fill();
  }
  function path(pp, close) {
    g.beginPath();
    for (let i = 0; i < pp.length; i += 2) { const q = toScreen(pp[i], pp[i + 1]); if (i) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); }
    if (pp.length === 2) { const q = toScreen(pp[0], pp[1]); g.lineTo(q[0] + 0.01, q[1]); }     // a one-point path is still a dot
    if (close) g.closePath();
  }
  const zrel = () => view.s / sRef;
  function labels() {
    const z = zrel(), minPop = Math.max(1000, 700000 / Math.pow(z, 2.2)), cap = Math.min(130, 38 + z * 10);
    g.font = "600 " + (TOR ? 14 : 12.5) + "px " + getComputedStyle(document.body).fontFamily;
    g.textBaseline = "middle"; g.lineJoin = "round";
    const taken = [];
    let n = 0;
    for (const p of base.places) {
      if (n >= cap || p.pop < minPop) break;
      const [x, y] = toScreen(p.p[0], p.p[1]);
      if (x < 6 || x > CW - 6 || y < 12 || y > CH - 12) continue;
      const w = g.measureText(p.city).width, bx = THEME.dots ? x + 6 : x - w / 2, box = [bx - 3, y - 9, bx + w + 3, y + 9];
      if (taken.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
      taken.push(box); n++;
      g.textAlign = "left";
      g.lineWidth = 3.5; g.strokeStyle = THEME.halo; g.fillStyle = THEME.label;
      if (THEME.dots) { g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fillStyle = THEME.label; g.fill(); g.fillStyle = THEME.label; }
      g.strokeText(p.city, bx, y); g.fillText(p.city, bx, y);
    }
  }
  function paint() {
    queued = 0;
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.fillStyle = THEME.sea; g.fillRect(0, 0, CW, CH);
    g.lineJoin = "round"; g.lineCap = "round";
    if (!base) return;
    const z = zrel();
    fillRings(base.land, THEME.land);
    fillRings(base.states, THEME.land);
    if (z > 2.2) strokeLines(base.counties, THEME.county, 0.7);
    if (z > 3.5) strokeLines(base.roads, THEME.road, 1);
    strokeLines(base.states, THEME.state, TOR ? 1.1 : 1.1, THEME.dash);
    const list = shown();
    if (TOR) paintTornadoes(list); else paintWarnings(list);
    labels();
    for (const it of [picked, hovered]) {
      if (it && list.includes(it)) paintAccent(it, it === picked);
    }
    $("empty").hidden = list.length > 0 || !meta;
    if (!list.length && meta) {
      $("empty").textContent = T != null && visible().length ? (TOR ? "No tornadoes yet at this moment." : "No warnings active at this moment.")
        : items.length ? "Nothing matches the filters in this period." : (TOR ? "No tornadoes in this period." : "No warnings are on file for this period.");
    }
  }
  const tw = it => (EF_W[Math.max(0, it.ef)] || 3.5) * clampN(Math.pow(zrel(), 0.22), 0.8, 2.2);
  function paintTornadoes(list) {
    const dim = new Set();
    if (picked) dim.add(picked);
    const order = list.slice().sort((a, b) => a.ef - b.ef || a.t0 - b.t0);      // strongest on top
    for (const [col, extra] of [["rgba(15,20,24,0.6)", 2.6], [null, 0]]) {
      for (const t of order) {
        path(t.pp);
        g.strokeStyle = col || efCol(t.ef); g.lineWidth = tw(t) + extra; g.stroke();
      }
    }
    for (const t of order) if (t.deaths > 0) {                                     // fatal: white disc with a red cross
      const q = toScreen(t.pp[0], t.pp[1]), r = 7;
      g.beginPath(); g.arc(q[0], q[1], r, 0, 7); g.fillStyle = "#fff"; g.fill(); g.strokeStyle = "#000"; g.lineWidth = 1; g.stroke();
      g.fillStyle = "#d4001a"; g.fillRect(q[0] - 1.5, q[1] - 4.5, 3, 9); g.fillRect(q[0] - 4.5, q[1] - 1.5, 9, 3);
    }
  }
  function paintWarnings(list) {
    const vw = [0, 0, CW, CH];
    for (const phen of ["SV", "TO"]) {
      for (const w of list) {
        if (w.phen !== phen) continue;
        const a = toScreen(w.bb[0], w.bb[3]), b = toScreen(w.bb[2], w.bb[1]);
        if (b[0] < vw[0] || a[0] > vw[2] || b[1] < vw[1] || a[1] > vw[3]) continue;
        path(w.pp, true);
        const tor = phen === "TO", live = T != null;
        g.fillStyle = tor ? (live ? "rgba(255,50,50,0.30)" : "rgba(255,50,50,0.2)") : (live ? "rgba(255,165,0,0.2)" : "rgba(255,165,0,0.1)");
        g.fill();
        g.strokeStyle = tor ? "rgba(255,90,90,0.95)" : "rgba(255,170,30,0.8)"; g.lineWidth = tor ? 1.6 : 1.1; g.stroke();
      }
    }
  }
  function paintAccent(it, strong) {
    g.save();
    path(it.pp, !TOR);
    if (TOR) {
      g.strokeStyle = "#fff"; g.lineWidth = tw(it) + 7; g.stroke();
      g.strokeStyle = efCol(it.ef); g.lineWidth = tw(it) + 1; g.stroke();
      for (const k of [0, it.pp.length - 2]) {
        const q = toScreen(it.pp[k], it.pp[k + 1]);
        g.beginPath(); g.arc(q[0], q[1], tw(it) / 2 + 4, 0, 7); g.fillStyle = k ? "#fff" : efCol(it.ef); g.fill(); g.strokeStyle = "#000"; g.lineWidth = 1.5; g.stroke();
      }
    } else {
      g.fillStyle = it.phen === "TO" ? "rgba(255,50,50,0.32)" : "rgba(255,165,0,0.26)"; g.fill();
      g.strokeStyle = "#fff"; g.lineWidth = strong ? 3 : 2; g.stroke();
    }
    g.restore();
  }

  /* ------------------------------------------------------------ hit testing, hover and click */
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? clampN(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function inside(x, y, pp) {
    let c = false;
    for (let i = 0, j = pp.length - 2; i < pp.length; j = i, i += 2) {
      if ((pp[i + 1] > y) !== (pp[j + 1] > y) && x < (pp[j] - pp[i]) * (y - pp[i + 1]) / (pp[j + 1] - pp[i + 1]) + pp[i]) c = !c;
    }
    return c;
  }
  function hit(sx, sy) {
    const list = shown();
    let best = null;
    if (TOR) {
      let bd = 1e9;
      for (const t of list) {
        const reach = tw(t) / 2 + 6;
        let d = 1e9, p = toScreen(t.pp[0], t.pp[1]);
        if (t.pp.length === 2) d = Math.hypot(sx - p[0], sy - p[1]);
        for (let i = 2; i < t.pp.length; i += 2) {
          const q = toScreen(t.pp[i], t.pp[i + 1]);
          d = Math.min(d, segDist(sx, sy, p[0], p[1], q[0], q[1])); p = q;
        }
        d -= reach - 6;
        if (d <= 6 && (d < bd - 0.5 || (Math.abs(d - bd) <= 0.5 && t.ef > best.ef))) { best = t; bd = d; }
      }
    } else {
      const [x, y] = toProj(sx, sy);
      let area = 1e9;
      for (const w of list) {                                   // the smallest polygon under the cursor, tornado warnings first
        if (x < w.bb[0] || x > w.bb[2] || y < w.bb[1] || y > w.bb[3] || !inside(x, y, w.pp)) continue;
        const a = (w.bb[2] - w.bb[0]) * (w.bb[3] - w.bb[1]) * (w.phen === "TO" ? 0.2 : 1);
        if (a < area) { area = a; best = w; }
      }
    }
    return best;
  }
  const tip = $("tip");
  function showTip(it, sx, sy) {
    clear(tip);
    if (TOR) {
      tip.append(el("b", {}, efName(it.ef) + (it.pending ? " (survey pending)" : "") + " tornado"), el("br"),
        it.start.short ? it.start.short + (it.start.st ? ", " + it.start.st : "") : "near " + it.start.lat.toFixed(2) + ", " + it.start.lon.toFixed(2), el("br"),
        stamp(parse(it.start.t)) + (it.length_mi ? " · " + it.length_mi + " mi" : "") + (it.deaths ? " · " + plural(it.deaths, "death", "deaths") : ""));
    } else {
      tip.append(el("b", {}, wTitle(it)), el("br"), wfoOf(it) || it.id, el("br"),
        stamp(it.t0) + " to " + hhmm(it.t1), (it.counties && it.counties.length) ? [el("br"), it.counties.slice(0, 3).join("; ") + (it.counties.length > 3 ? " +" + (it.counties.length - 3) : "")] : "");
    }
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = clampN(sx + 14, 4, CW - w - 4) + "px"; tip.style.top = clampN(sy + 16, 4, CH - h - 4) + "px";
  }
  let drag = null, pinch = null;
  const pts = new Map();
  cv.addEventListener("pointerdown", e => {
    cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.offsetX, e.offsetY]);
    cancelAnimationFrame(anim);
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) }; drag = null; }
    else drag = { x: e.offsetX, y: e.offsetY, moved: false };
  });
  cv.addEventListener("pointermove", e => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch.d); pinch.d = d; return;
    }
    if (drag) {
      const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) { drag.moved = true; cv.classList.add("drag"); tip.hidden = true; }
      view.cx -= dx / view.s; view.cy += dy / view.s; drag.x = e.offsetX; drag.y = e.offsetY; draw(); return;
    }
    if (e.pointerType === "touch") return;
    const h = base ? hit(e.offsetX, e.offsetY) : null;
    cv.classList.toggle("hit", !!h);
    if (h !== hovered) { hovered = h; draw(); markList(); }
    if (h) showTip(h, e.offsetX, e.offsetY); else tip.hidden = true;
  });
  const endPtr = e => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (drag && e.type === "pointerup" && !drag.moved) pick(base ? hit(e.offsetX, e.offsetY) : null, false);
    if (!pts.size) { drag = null; cv.classList.remove("drag"); }
  };
  cv.addEventListener("pointerup", endPtr); cv.addEventListener("pointercancel", endPtr);
  cv.addEventListener("pointerleave", () => { tip.hidden = true; if (hovered) { hovered = null; draw(); markList(); } });
  cv.addEventListener("wheel", e => { e.preventDefault(); cancelAnimationFrame(anim); zoomAt(e.offsetX, e.offsetY, Math.exp(-clampN(e.deltaY, -200, 200) * 0.0016)); }, { passive: false });
  cv.addEventListener("dblclick", e => zoomAt(e.offsetX, e.offsetY, 2));
  cv.tabIndex = 0;
  cv.addEventListener("keydown", e => {
    const k = e.key, step = 80 / view.s;
    if (k === "ArrowLeft") view.cx -= step; else if (k === "ArrowRight") view.cx += step;
    else if (k === "ArrowUp") view.cy += step; else if (k === "ArrowDown") view.cy -= step;
    else if (k === "+" || k === "=") zoomAt(CW / 2, CH / 2, 1.5); else if (k === "-") zoomAt(CW / 2, CH / 2, 1 / 1.5);
    else if (k === "Escape") pick(null); else return;
    e.preventDefault(); draw();
  });
  $("z-in").onclick = () => zoomAt(CW / 2, CH / 2, 1.6);
  $("z-out").onclick = () => zoomAt(CW / 2, CH / 2, 1 / 1.6);
  $("z-fit").onclick = () => fitView(true);

  /* ------------------------------------------------------------ selection and the detail card */
  function pick(it, fly) {
    picked = it;
    if (it && T != null && !shown().includes(it)) { playing = 0; T = null; replayReset(true); }     // show what was asked for
    if (it && fly) {
      const ps = []; for (let i = 0; i < it.pp.length; i += 2) ps.push([it.pp[i], it.pp[i + 1]]);
      flyTo(target(ps, TOR ? 0.012 : 0.03), true);
    }
    showDetail(); draw(); markList(true); writeHash();
  }
  function row(k, v) { return v ? [el("dt", {}, k), el("dd", {}, v)] : null; }
  function showDetail() {
    const c = $("c-detail");
    clear(c);
    if (!picked) { c.hidden = true; return; }
    c.hidden = false;
    const it = picked, close = el("button", { class: "x", "aria-label": "Close details", onclick: () => pick(null) }, "×");
    if (TOR) {
      const where = it.start.short ? it.start.short + (it.start.st ? ", " + it.start.st : "") : "near " + it.start.lat.toFixed(2) + ", " + it.start.lon.toFixed(2);
      const warn = it.pending ? "" : it.warned ? "Warned " + it.lead_min + " min ahead" : it.warn_state === "late" ? "Warning came after touchdown" : "No warning in effect";
      c.append(el("div", { class: "top" }, el("span", { class: "badge", style: "background:" + efCol(it.ef) }, efName(it.ef)),
        el("div", {}, el("h3", {}, it.name || where), el("span", { class: "dim" }, it.id + (it.pending ? " · damage survey in progress" : ""))), close),
        el("dl", {},
          row("Touched down", stamp(parse(it.start.t), true)),
          row("Lifted", it.end ? stamp(parse(it.end.t)) : "still being surveyed"),
          row("Start", where), row("End", it.end ? it.end.short + (it.end.st ? ", " + it.end.st : "") : ""),
          row("Path", it.length_mi ? it.length_mi + " mi" + (it.width_yd ? " long, up to " + num(it.width_yd) + " yd wide" : "") : ""),
          row("Peak wind", it.peak_wind ? it.peak_wind + " mph (estimated)" : ""),
          row("Deaths", it.deaths ? String(it.deaths) : (it.pending ? "" : "none")), row("Injuries", it.injuries ? String(it.injuries) : ""),
          row("Damage", it.damage ? "$" + num(it.damage) : ""), row("Warning", warn), row("Office", it.wfo_name),
          row("States", it.states.join(", "))),
        it.narrative ? el("p", {}, it.narrative) : null,
        el("button", { class: "go", onclick: () => pick(it, true) }, "Zoom to this tornado"));
    } else {
      const hail = it.hail ? "Hail " + it.hail + " in" : "", wind = it.wind ? "wind " + Math.round(it.wind) + " mph" : "";
      const status = it.phen === "TO" ? WSTAT[it.status] || "" : (it.tag ? String(it.tag).replace(/_/g, " ") : "");
      c.append(el("div", { class: "top" }, el("span", { class: "badge", style: "background:" + (it.phen === "TO" ? "#ff4646" : "#ffa500") }, it.phen === "TO" ? "TOR" : "SVR"),
        el("div", {}, el("h3", {}, wTitle(it)), el("span", { class: "dim" }, it.id)), close),
        el("dl", {},
          row("Issued", stamp(it.t0, true)), row("Expires", stamp(it.t1) + " (" + Math.round((it.t1 - it.t0) / 60000) + " min)"),
          row("Office", it.wfo_name), row("Threat", status), row("Hazards", [hail, wind].filter(Boolean).join(", ")),
          row("Moving", it.moving ? it.moving + (it.speed_kt ? " at " + Math.round(it.speed_kt * 1.15078) + " mph" : "") : ""),
          row("Near", it.locdesc), row("Counties", (it.counties || []).join("; "))),
        el("button", { class: "go", onclick: () => pick(it, true) }, "Zoom to this warning"));
    }
  }

  /* ------------------------------------------------------------ filters and the list */
  function buildFilters() {
    const t = $("f-types"), q = $("f-q"), s = $("f-sel");
    clear(t);
    const counts = {};
    for (const it of items) counts[it.key] = (counts[it.key] || 0) + 1;
    const defs = TOR ? [5, 4, 3, 2, 1, 0, -1].map(k => [String(k), efName(k), efCol(k)]) : [["TO", "Tornado", "#ff4646"], ["SV", "Severe", "#ffa500"]];
    for (const [k, name, col] of defs) {
      const b = el("button", { class: filt.on[k] ? "on" : "off", title: "Show or hide " + name, onclick: () => { filt.on[k] = filt.on[k] ? 0 : 1; buildFilters(); render(); fitView(true); replayReset(true); } },
        el("span", { class: "swatch", style: "background:" + col }), name + " ", el("span", { class: "dim" }, num(counts[k] || 0)));
      t.append(b);
    }
    q.placeholder = TOR ? "Search a town, county or state" : "Search a county or office";
    const vals = new Set();
    for (const it of items) { if (TOR) it.states.forEach(x => vals.add(x)); else if (wfoOf(it)) vals.add(wfoOf(it)); }
    clear(s);
    s.append(el("option", { value: "" }, TOR ? "All states" : "All offices"));
    [...vals].sort().forEach(v => s.append(el("option", { value: v }, v)));
    if (!vals.has(filt.sel)) filt.sel = "";
    s.value = filt.sel;
  }
  const SORTS = TOR
    ? { new: ["Newest first", (a, b) => b.t0 - a.t0], strong: ["Strongest first", (a, b) => b.ef - a.ef || b.length_mi - a.length_mi], long: ["Longest path", (a, b) => b.length_mi - a.length_mi], dead: ["Most deaths", (a, b) => b.deaths - a.deaths || b.ef - a.ef] }
    : { new: ["Newest first", (a, b) => b.t0 - a.t0], old: ["Oldest first", (a, b) => a.t0 - b.t0], tor: ["Tornado warnings first", (a, b) => (a.phen === "TO" ? 0 : 1) - (b.phen === "TO" ? 0 : 1) || b.t0 - a.t0] };
  function render() {
    const v = visible(), tors = v.filter(i => TOR || i.phen === "TO").length;
    const m = $("msg");
    clear(m);
    if (TOR) {
      const dead = v.reduce((a, t) => a + t.deaths, 0), mi = v.reduce((a, t) => a + (t.length_mi || 0), 0);
      m.append(el("b", {}, plural(v.length, "tornado", "tornadoes")), dead ? ", " + plural(dead, "death", "deaths") : "", mi ? ", " + num(mi) + " path miles" : "", ".");
    } else {
      m.append(el("b", {}, plural(v.length, "warning", "warnings")), " (" + tors + " tornado, " + (v.length - tors) + " severe thunderstorm).");
    }
    if (meta && meta.truncated) m.append(el("div", { class: "warn" }, "Only the newest " + num(items.length) + " are loaded; choose a shorter period to see the rest."));
    if (!TOR && meta && meta.coverage < 0.995 && meta.start < meta.now) m.append(el("div", { class: "warn" }, "Older warnings are no longer all on file: about " + Math.floor(meta.coverage * 100) + "% of this period is covered."));
    $("l-title").textContent = TOR ? "Tornadoes" : "Warnings";
    const sortSel = $("l-sort");
    if (!sortSel.options.length) {
      for (const k in SORTS) sortSel.append(el("option", { value: k }, SORTS[k][0]));
      sortSel.onchange = () => { sortKey = sortSel.value; listMax = 120; render(); };
    }
    sortSel.value = sortKey;
    const list = $("list");
    clear(list);
    const sorted = v.slice().sort(SORTS[sortKey][1]);
    if (!sorted.length) list.append(el("li", { class: "none" }, items.length ? "Nothing matches the filters." : "Nothing in this period."));
    for (const it of sorted.slice(0, listMax)) list.append(listRow(it));
    $("more").hidden = sorted.length <= listMax;
    $("more").textContent = "Show " + Math.min(120, sorted.length - listMax) + " more (" + num(sorted.length - listMax) + " left)";
    draw();
  }
  function listRow(it) {
    const li = el("li", { "data-id": it.id, tabindex: "0", onclick: () => pick(it, true), onmouseenter: () => { hovered = it; draw(); }, onmouseleave: () => { hovered = null; draw(); },
      onkeydown: e => { if (e.key === "Enter") pick(it, true); } });
    if (TOR) {
      li.append(el("span", { class: "badge", style: "background:" + efCol(it.ef) }, efName(it.ef)),
        el("div", { class: "t" }, el("b", {}, it.name || it.start.short || it.id), el("span", {}, it.pending ? "survey in progress" : [it.length_mi ? it.length_mi + " mi" : "", it.deaths ? plural(it.deaths, "death", "deaths") : "", it.wfo_name].filter(Boolean).join(" · "))),
        el("div", { class: "r" }, hhmm(it.t0), el("br"), dmy(it.t0)));
    } else {
      li.append(el("span", { class: "badge", style: "background:" + (it.phen === "TO" ? "#ff4646" : "#ffa500") }, it.phen === "TO" ? "TOR" : "SVR"),
        el("div", { class: "t" }, el("b", {}, (it.counties && it.counties.length) ? it.counties.slice(0, 2).join("; ") + (it.counties.length > 2 ? " +" + (it.counties.length - 2) : "") : it.id), el("span", {}, wfoOf(it) + " · until " + hhmm(it.t1))),
        el("div", { class: "r" }, hhmm(it.t0), el("br"), dmy(it.t0)));
    }
    if (picked && picked.id === it.id) li.classList.add("sel");
    return li;
  }
  function markList(scroll) {
    for (const li of $("list").children) {
      const id = li.dataset.id;
      li.classList.toggle("sel", !!picked && picked.id === id);
      li.classList.toggle("hover", !!hovered && hovered.id === id);
    }
    const s = $("list").querySelector(".sel");
    if (scroll && s) s.scrollIntoView({ block: "nearest" });
  }
  $("more").onclick = () => { listMax += 120; render(); };
  let fq = 0;
  $("f-q").oninput = () => { clearTimeout(fq); fq = setTimeout(() => { filt.q = $("f-q").value.trim().toLowerCase(); listMax = 120; render(); fitView(true); }, 200); };
  $("f-sel").onchange = () => { filt.sel = $("f-sel").value; listMax = 120; render(); fitView(true); };

  /* ------------------------------------------------------------ period slider */
  const steps = () => Math.round((hiLim() - loLim()) / HOUR);
  function clampSel(a, b) {
    a = Math.max(loLim(), Math.min(a, hiLim() - HOUR));
    b = Math.min(hiLim(), Math.max(b, a + HOUR));
    if (!TOR && b - a > MAX_WARN_SPAN) a = b - MAX_WARN_SPAN;
    return [a, b];
  }
  function select(a, b, keepFollow) {
    sel = clampSel(a, b);
    if (!keepFollow) follow = 0;
    showSlider(); schedule(220); writeHash();
  }
  let timer = 0;
  const schedule = ms => { clearTimeout(timer); timer = setTimeout(load, ms); };
  function showSlider() {
    const n = steps(), a = Math.round((sel[0] - loLim()) / HOUR), b = Math.round((sel[1] - loLim()) / HOUR);
    for (const [id, v] of [["r-a", a], ["r-b", b]]) { $(id).max = n; $(id).value = v; }
    $("selbar").style.left = (100 * a / n) + "%"; $("selbar").style.width = (100 * (b - a) / n) + "%";
    $("e-first").textContent = stamp(loLim(), true); $("e-now").textContent = stamp(hiLim(), true);
    $("w-from").textContent = stamp(sel[0], true); $("w-to").textContent = stamp(sel[1], true);
    const h = Math.round((sel[1] - sel[0]) / HOUR);
    $("w-len").textContent = h < 48 ? h + " h" : (h / 24).toFixed(1) + " days";
    for (const b2 of $("presets").children) b2.classList.toggle("on", follow !== 0 && String(follow) === b2.dataset.q);
    const c = $("act"), ac = c.getContext("2d"), w = c.width, ht = c.height;
    ac.clearRect(0, 0, w, ht);
    const lo = loLim(), span = hiLim() - lo;
    const bars = [];
    if (TOR) {
      const nb = Math.min(180, n), bw = span / nb, bins = new Array(nb).fill(0);
      for (const t of ext.tornado_times) bins[clampN(Math.floor((parse(t) - lo) / bw), 0, nb - 1)]++;
      bins.forEach((cnt, i) => { if (cnt) bars.push([lo + i * bw, bw, cnt]); });
    } else {
      for (const d in ext.warning_days || {}) { const t0 = Date.parse(d + "T00:00:00Z"); bars.push([t0, DAY, ext.warning_days[d]]); }
    }
    const top = Math.max(1, ...bars.map(x => x[2]));
    for (const [t0, len, cnt] of bars) {
      const x = (t0 - lo) / span * w, bw = Math.max(1.5, len / span * w - 1), bar = Math.max(3, cnt / top * (ht - 4));
      const mid = t0 + len / 2;
      ac.fillStyle = mid >= sel[0] && mid <= sel[1] ? (TOR ? "#ff6a4a" : "#ffa94a") : "#3d4f61";
      ac.fillRect(x, ht - bar, bw, bar);
    }
  }
  const noonStart = ms => Math.floor((ms - 12 * HOUR) / DAY) * DAY + 12 * HOUR;
  for (const b of document.querySelectorAll("[data-q]")) {
    b.onclick = () => {
      if (!ext) return;
      const q = b.dataset.q;
      if (q === "all") { follow = "all"; select(TOR ? loLim() : Math.max(loLim(), hiLim() - MAX_WARN_SPAN), hiLim(), true); }
      else if (q === "prev" || q === "next") {
        let a = noonStart(sel[0]) + (q === "next" ? DAY : sel[0] > noonStart(sel[0]) ? 0 : -DAY);
        a = clampN(a, noonStart(loLim()), noonStart(hiLim() - HOUR));
        select(a, a + DAY);
      } else { follow = +q; select(hiLim() - +q * HOUR, hiLim(), true); }
    };
  }
  $("r-a").addEventListener("input", () => { if (ext) { const a = loLim() + +$("r-a").value * HOUR; select(a, Math.max(sel[1], a + HOUR)); } });
  $("r-b").addEventListener("input", () => { if (ext) { const b = loLim() + +$("r-b").value * HOUR; select(Math.min(sel[0], b - HOUR), b); } });
  if (!TOR) $("q-all").textContent = "Last 60 days";

  /* ------------------------------------------------------------ replay */
  let playing = 0, last = 0;
  function replayReset(keep) {
    if (!keep) { playing = 0; T = null; }
    $("rp-t").value = T == null ? 1000 : Math.round((T - sel[0]) / (sel[1] - sel[0]) * 1000);
    $("rp-play").textContent = playing ? "❚❚" : "▶";
    replayLabel(); draw();
  }
  function replayLabel() {
    const o = $("rp-lbl");
    if (T == null) { o.textContent = "showing the whole period"; return; }
    const n = shown().length;
    o.textContent = stamp(T) + " · " + (TOR ? plural(n, "tornado", "tornadoes") + " so far" : plural(n, "warning", "warnings") + " active");
  }
  function setT(v) {
    T = v >= 1000 ? null : sel[0] + (sel[1] - sel[0]) * v / 1000;
    replayReset(true);
  }
  function tick(now) {
    if (!playing) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    const quiet = !TOR && !shown().length;                                                    // skip ahead through empty stretches
    let v = (T == null ? 0 : (T - sel[0]) / (sel[1] - sel[0]) * 1000) + dt * 1000 / 20 * (quiet ? 8 : 1);     // the whole period in 20 s
    if (v >= 1000) { playing = 0; setT(1000); return; }
    setT(v); requestAnimationFrame(tick);
  }
  $("rp-play").onclick = () => {
    if (playing) { playing = 0; replayReset(true); return; }
    if (T == null) T = sel[0];
    playing = 1; last = performance.now(); replayReset(true); requestAnimationFrame(tick);
  };
  $("rp-t").oninput = () => { playing = 0; setT(+$("rp-t").value); };
  $("rp-all").onclick = () => { playing = 0; T = null; replayReset(true); };

  /* ------------------------------------------------------------ address bar state, so a view can be linked */
  function writeHash() {
    if (!sel) return;
    const p = new URLSearchParams();
    if (follow) p.set("q", follow); else { p.set("a", iso(sel[0])); p.set("b", iso(sel[1])); }
    if (picked) p.set("id", picked.id);
    history.replaceState(null, "", "#" + p.toString());
  }
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    return { q: p.get("q"), a: p.get("a"), b: p.get("b"), id: p.get("id") };
  }

  /* ------------------------------------------------------------ extent, clock, legend and start-up */
  function legend() {
    const L = $("legend");
    clear(L);
    if (TOR) {
      L.append(el("h3", {}, "TORNADO RATING"));
      for (const k of [0, 1, 2, 3, 4, 5, -1]) L.append(el("div", { class: "row" }, el("span", { class: "sw", style: "border-color:" + efCol(k) }), efName(k) + (k < 0 ? " (not rated)" : "")));
      L.append(el("div", { class: "row" }, el("span", { class: "dot", style: "background:#fff" }), "Fatal"));
    } else {
      L.append(el("h3", {}, "WARNINGS"),
        el("div", { class: "row" }, el("span", { class: "box", style: "border-color:#ff5a5a;background:rgba(255,50,50,0.25)" }), "Tornado"),
        el("div", { class: "row" }, el("span", { class: "box", style: "border-color:#ffaa1e;background:rgba(255,165,0,0.15)" }), "Severe thunderstorm"));
    }
  }
  async function refreshExtent() {
    let first = !ext;
    try {
      const r = await fetch(API + "/api/wxsim/archive/extent", { cache: "no-store" });
      if (!r.ok) throw new Error("server answered " + r.status);
      const old = ext && hiLim();
      ext = await r.json();
      $("clock").textContent = stamp(parse(ext.now), true) + " UTC";
      if (first) {
        const h = readHash();
        if (h.a && h.b && !isNaN(parse(h.a)) && !isNaN(parse(h.b))) { sel = clampSel(parse(h.a), parse(h.b)); }
        else {
          const q = h.q === "all" ? "all" : (+h.q || (TOR ? 168 : 24));
          follow = q; sel = clampSel(q === "all" ? (TOR ? loLim() : hiLim() - MAX_WARN_SPAN) : hiLim() - q * HOUR, hiLim());
        }
        picked = h.id ? { id: h.id } : null;
        showSlider(); load();
      } else if (follow && hiLim() !== old) {
        const len = sel[1] - sel[0];
        follow === "all" ? select(TOR ? loLim() : hiLim() - MAX_WARN_SPAN, hiLim(), true) : select(hiLim() - len, hiLim(), true);
      } else { const c = clampSel(sel[0], sel[1]); if (c[0] !== sel[0] || c[1] !== sel[1]) select(c[0], c[1]); else showSlider(); }
    } catch (e) { if (first) say("The archive is not available: " + e.message, true); }
  }
  window.addEventListener("resize", resize);
  legend();
  if (window.ResizeObserver) new ResizeObserver(resize).observe($("stagewrap"));
  resize();
  loadBase().catch(e => say("Could not load the map: " + e.message, true));
  refreshExtent(); setInterval(refreshExtent, 30000);
})();
