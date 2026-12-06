/* HotSeat warning decision simulator.
   Scenario data: hotseat/scenarios.json and hotseat/s/<id>/meta.json, built by tools/hotseat_build.py.
   Map coordinates are pixels of the 800x800 radar image (azimuthal equidistant, centred on the radar). */
(function () {
  "use strict";
  var BASE = "hotseat/";
  var $ = function (id) { return document.getElementById(id); };
  var COLORS = ["#04e9e7", "#019ff4", "#0300f4", "#02fd02", "#01c501", "#008e00", "#fdf802", "#e5bc00",
    "#fd9500", "#fd0000", "#d40000", "#bc0000", "#f800fd", "#9854c6", "#fdfdfd"];
  var RULES = {   // from the original HotSeat scoring table
    SVR: { issue: 2000, perMin: 50, H: [10000, 100], W: [10000, 100], T: [20000, 50] },
    TOR: { issue: 4000, perMin: 50, H: [10000, 100], W: [10000, 100], T: [20000, 200] },
    miss: { H: 10000, W: 10000, T: 20000 }
  };
  var KIND = { T: "Tornado", W: "Wind", H: "Hail" };
  var RCOL = { T: "#ff2020", W: "#3d8bff", H: "#2fdc2f" };

  var scenarios = [], S = null, imgs = [], G = null;
  var view = { z: 1, cx: 400, cy: 400 };
  var cv = $("g-map"), ctx = cv.getContext("2d");
  var draw = { type: null, pts: [], hover: null };
  var raf = 0;

  // ---------- helpers ----------
  function fmtInt(n) { n = Math.round(n); return (n < 0 ? "−" : "") + Math.abs(n).toLocaleString("en-US"); }
  function evDate(min) { return new Date(Date.parse(S.start + ":00Z") + min * 60000); }
  function localStr(min, secs) {
    var d = new Date(evDate(min).getTime() + S.tz * 3600000);
    var h = d.getUTCHours(), m = d.getUTCMinutes(), ap = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    var s = h + ":" + (m < 10 ? "0" : "") + m;
    if (secs) { var sc = d.getUTCSeconds(); s += ":" + (sc < 10 ? "0" : "") + sc; }
    return s + " " + ap + " " + S.tzname;
  }
  function utcStr(min) { var d = evDate(min); return pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + "Z"; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function inPoly(x, y, p) {
    var c = false;
    for (var i = 0, j = p.length - 1; i < p.length; j = i++) {
      if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
    }
    return c;
  }
  function show(id, on) { $(id).classList.toggle("on", on); }

  // ---------- landing ----------
  fetch(BASE + "scenarios.json").then(function (r) { return r.json(); }).then(function (list) {
    scenarios = list;
    $("scen-rows").innerHTML = list.map(function (s, i) {
      var d = new Date(Date.parse(s.start + ":00Z") + s.tz * 3600000);
      var date = d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
      var n = s.reports;
      return "<tr><td class='t'><b>" + esc(s.title) + "</b><span>" + esc(s.blurb) + " Reports: " +
        n.T + " tornado, " + n.W + " wind, " + n.H + " hail.</span></td>" +
        "<td class='n'>" + esc(s.radar) + "<br>" + esc(s.office) + "</td><td class='n hide'>" + date + "</td>" +
        "<td class='n'>" + s.play + " min</td><td><span class='lvl " + esc(s.level) + "'>" + esc(s.level) + "</span></td>" +
        "<td><button class='hs-btn' data-i='" + i + "'>Begin</button></td></tr>";
    }).join("");
    if (location.hash.indexOf("#play=") === 0) {
      var id = location.hash.slice(6), k = list.findIndex(function (s) { return s.id === id; });
      if (k >= 0) brief(k);
    }
  }).catch(function () {
    $("scen-rows").innerHTML = "<tr><td colspan='6'>Scenarios could not be loaded. Refresh to try again.</td></tr>";
  });
  $("scen-rows").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-i]");
    if (b) brief(+b.dataset.i);
  });

  // ---------- briefing and loading ----------
  var loadToken = 0;
  function brief(i) {
    var s = scenarios[i], tok = ++loadToken;
    history.replaceState(null, "", "#play=" + s.id);
    $("b-title").textContent = s.title;
    $("b-blurb").textContent = s.blurb;
    var d = new Date(Date.parse(s.start + ":00Z") + s.tz * 3600000);
    $("b-facts").innerHTML = "<b>Radar</b><span>" + esc(s.radar) + " (" + esc(s.office) + "), 0.5&deg; base reflectivity</span>" +
      "<b>Date</b><span>" + d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }) + "</span>" +
      "<b>Play time</b><span>" + s.play + " minutes</span><b>Level</b><span>" + esc(s.level) + "</span>";
    $("b-go").disabled = true;
    $("b-bar").style.width = "0";
    $("b-load").textContent = "Loading scenario…";
    show("o-brief", true);
    fetch(BASE + "s/" + s.id + "/meta.json").then(function (r) { return r.json(); }).then(function (m) {
      if (tok !== loadToken) return;
      S = m;
      var done = 0, n = m.scans.length;
      imgs = m.scans.map(function (sc) {
        var im = new Image();
        im.onload = im.onerror = function () {
          if (tok !== loadToken) return;
          done++;
          $("b-bar").style.width = (100 * done / n) + "%";
          $("b-load").textContent = "Loading radar scans " + done + " / " + n;
          if (done === n) { $("b-load").textContent = n + " radar scans ready."; $("b-go").disabled = false; $("b-go").focus(); }
        };
        im.src = BASE + "s/" + m.id + "/r/" + sc.f;
        return im;
      });
    }).catch(function () { $("b-load").textContent = "This scenario could not be loaded. Try again."; });
  }
  $("b-back").onclick = function () { loadToken++; show("o-brief", false); history.replaceState(null, "", location.pathname); };
  $("b-go").onclick = function () { show("o-brief", false); start(); };

  // ---------- game state ----------
  function start() {
    G = {
      t0: performance.now(), rate: S.minutes / (S.play * 60),  // event minutes per real second
      now: 0, over: false, review: false,
      warnings: [], nextId: 1, nextRep: 0, seen: [], latest: 0, viewIdx: 0, follow: true,
      bonus: { H: 0, W: 0, T: 0 }, verified: { H: 0, W: 0, T: 0 }, missPts: 0, missed: { H: 0, W: 0, T: 0 }
    };
    S.reports.forEach(function (r) { r.res = null; });
    view = { z: 1, cx: 400, cy: 400 };
    setTool(null);
    document.body.classList.add("playing");
    $("g-title").textContent = S.title;
    $("g-office").textContent = S.radar + " · " + S.office;
    $("p-tools").style.display = "";
    show("g-timeline", false);
    legend();
    $("r-list").innerHTML = "<li class='empty'>No reports yet.</li>";
    window.scrollTo(0, document.querySelector(".hs-main").offsetTop - 8);
    resize();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  function latestIdx(t) {
    var k = 0;
    for (var i = 0; i < S.scans.length; i++) if (S.scans[i].t <= t + 1e-6) k = i;
    return k;
  }

  function tick() {
    if (!G || G.review) return;
    G.now = Math.min(S.minutes, (performance.now() - G.t0) / 1000 * G.rate);
    // reports that have now happened
    while (G.nextRep < S.reports.length && S.reports[G.nextRep].t <= G.now) verify(S.reports[G.nextRep++]);
    var li = latestIdx(G.now);
    if (li !== G.latest) { G.latest = li; if (G.follow) G.viewIdx = li; }
    hud();
    render();
    if (G.now >= S.minutes) return finish();
    raf = requestAnimationFrame(tick);
  }

  function active(w, t) { return w.issued <= t && (w.cancelled == null || w.cancelled > t); }
  function minutesOn(w) { return Math.floor(((w.cancelled == null ? G.now : w.cancelled) - w.issued) + 1e-9); }

  function verify(r) {
    var best = null;
    G.warnings.forEach(function (w) {
      if (active(w, r.t) && inPoly(r.x, r.y, w.pts) && (!best || w.issued < best.issued)) best = w;
    });
    if (best) {
      var lead = Math.max(0, Math.floor(r.t - best.issued + 1e-9)), rule = RULES[best.type][r.k];
      var pts = rule[0] + rule[1] * lead;
      r.res = { w: best.id, type: best.type, lead: lead, pts: pts };
      best.hits.push(r);
      G.bonus[r.k] += pts; G.verified[r.k]++;
    } else {
      r.res = { miss: true, pts: -RULES.miss[r.k] };
      G.missPts += RULES.miss[r.k]; G.missed[r.k]++;
    }
    G.seen.unshift(r);
    reportList(r);
  }

  function totals() {
    var fees = 0, perMin = 0;
    G.warnings.forEach(function (w) { fees += RULES[w.type].issue; perMin += RULES[w.type].perMin * minutesOn(w); });
    var bonus = G.bonus.H + G.bonus.W + G.bonus.T;
    return { fees: fees, perMin: perMin, bonus: bonus, miss: G.missPts, score: bonus - fees - perMin - G.missPts };
  }

  // ---------- warnings ----------
  function setTool(type) {
    draw.type = type; draw.pts = []; draw.hover = null;
    $("t-svr").classList.toggle("on", type === "SVR");
    $("t-tor").classList.toggle("on", type === "TOR");
    toolButtons();
  }
  function toolButtons() {
    var n = draw.pts.length;
    $("d-undo").disabled = !n; $("d-clear").disabled = !n; $("d-issue").disabled = n < 3;
    var h = $("g-hint");
    if (draw.type && G && !G.over) {
      h.className = "g-hint on" + (draw.type === "TOR" ? " tor" : "");
      h.textContent = draw.type === "TOR" ?
        (n < 3 ? "Tornado warning: click points around the area to warn (" + n + " placed)." : "Click the first point or press Enter to issue the tornado warning.") :
        (n < 3 ? "Severe thunderstorm warning: click points around the area to warn (" + n + " placed)." : "Click the first point or press Enter to issue the severe thunderstorm warning.");
    } else h.className = "g-hint";
  }
  function issue() {
    if (!G || G.over || !draw.type || draw.pts.length < 3) return;
    G.warnings.push({ id: G.nextId++, type: draw.type, pts: draw.pts.slice(), issued: G.now, cancelled: null, hits: [] });
    setTool(null);
    warnList();
  }
  function cancelWarning(id) {
    var w = G.warnings.find(function (x) { return x.id === id; });
    if (w && w.cancelled == null && !G.over) { w.cancelled = G.now; warnList(); }
  }
  $("t-svr").onclick = function () { if (G && !G.over) setTool(draw.type === "SVR" ? null : "SVR"); };
  $("t-tor").onclick = function () { if (G && !G.over) setTool(draw.type === "TOR" ? null : "TOR"); };
  $("d-undo").onclick = function () { draw.pts.pop(); toolButtons(); };
  $("d-clear").onclick = function () { draw.pts = []; toolButtons(); };
  $("d-issue").onclick = issue;
  $("w-list").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-w]");
    if (b) cancelWarning(+b.dataset.w);
  });

  // ---------- side panels ----------
  var lastHud = "";
  function hud() {
    var T = totals();
    $("g-clock").textContent = localStr(G.now);
    var left = Math.max(0, S.play * 60 - (performance.now() - G.t0) / 1000);
    $("g-left").textContent = G.over ? "0:00" : Math.floor(left / 60) + ":" + pad(Math.floor(left % 60));
    var sc = $("g-score");
    sc.textContent = fmtInt(T.score);
    sc.classList.toggle("neg", T.score < 0);
    var key = [T.fees, T.perMin, T.bonus, T.miss].join();
    if (key !== lastHud) {
      lastHud = key;
      $("tally").innerHTML = tallyRows(T);
      warnList();
    }
    scanLabel();
  }
  function tallyRows(T) {
    var v = G.verified, m = G.missed;
    return "<tr><td>Warning costs</td><td>" + fmtInt(-T.fees) + "</td></tr>" +
      "<tr><td>Minutes in effect</td><td>" + fmtInt(-T.perMin) + "</td></tr>" +
      "<tr><td>Verified (" + (v.T + v.W + v.H) + " reports)</td><td>" + fmtInt(T.bonus) + "</td></tr>" +
      "<tr><td>Missed (" + (m.T + m.W + m.H) + " reports)</td><td>" + fmtInt(-T.miss) + "</td></tr>" +
      "<tr class='tot'><td>Score</td><td>" + fmtInt(T.score) + "</td></tr>";
  }
  function warnList() {
    var on = G.warnings.filter(function (w) { return w.cancelled == null; });
    $("w-count").textContent = on.length;
    $("w-list").innerHTML = on.length ? on.slice().reverse().map(function (w) {
      return "<li class='wrow'><span class='wtag " + w.type + "'>" + w.type + " #" + w.id + "</span>" +
        "<span class='meta'>Issued " + localStr(w.issued) + "<br>" + minutesOn(w) + " min · " + w.hits.length + " verified</span>" +
        "<button data-w='" + w.id + "'>Cancel</button></li>";
    }).join("") : "<li class='empty'>No warnings in effect.</li>";
  }
  function icon(k, size) {
    size = size || 12;
    var c = RCOL[k], h = size / 2;
    var shape = k === "T" ? "<path d='M1 1H" + (size - 1) + "L" + h + " " + (size - 1) + "Z' fill='" + c + "' stroke='#000'/>" :
      k === "W" ? "<rect x='1' y='1' width='" + (size - 2) + "' height='" + (size - 2) + "' fill='" + c + "' stroke='#000'/>" :
        "<circle cx='" + h + "' cy='" + h + "' r='" + (h - 1) + "' fill='" + c + "' stroke='#000'/>";
    return "<svg width='" + size + "' height='" + size + "' viewBox='0 0 " + size + " " + size + "' aria-hidden='true'>" + shape + "</svg>";
  }
  function reportHTML(r) {
    var res = r.res ? (r.res.miss ? "<span class='res miss'>MISSED " + fmtInt(r.res.pts) + "</span>" :
      "<span class='res ok'>Verified " + r.res.type + " #" + r.res.w + " · " + r.res.lead + " min lead · +" + fmtInt(r.res.pts) + "</span>") : "";
    return icon(r.k) + "<span><b>" + localStr(r.t) + "</b> " + esc(r.mag) + "<br>" + esc(r.loc) + ", " + esc(r.county) + " Co., " + esc(r.st) + res + "</span>";
  }
  function reportList(r) {
    var ul = $("r-list");
    if (ul.firstElementChild && ul.firstElementChild.classList.contains("empty")) ul.innerHTML = "";
    var li = document.createElement("li");
    li.className = "rrow fresh";
    li.title = r.txt || "";
    li.innerHTML = reportHTML(r);
    ul.insertBefore(li, ul.firstChild);
    setTimeout(function () { li.classList.remove("fresh"); }, 4000);
    $("r-count").textContent = G.seen.length;
  }
  function legend() {
    var h = "<span>dBZ</span>";
    COLORS.forEach(function (c, i) { h += "<i style='background:" + c + "' title='" + (5 + i * 5) + " dBZ'></i>"; });
    h += "<span>75</span><span style='margin-left:10px'>" + icon("T", 10) + " Tor " + icon("W", 10) + " Wind " + icon("H", 10) + " Hail</span>";
    $("g-legend").innerHTML = h;
  }
  function scanLabel() {
    var sc = S.scans[G.viewIdx];
    $("s-time").innerHTML = localStr(sc.t, true) + " <small>" + utcStr(sc.t) + " · scan " + (G.viewIdx + 1) + "/" + (G.review ? S.scans.length : G.latest + 1) + "</small>";
    var older = !G.review && G.viewIdx < G.latest;
    $("g-flag").classList.toggle("on", older);
    $("s-prev").disabled = G.viewIdx <= 0;
    $("s-next").disabled = G.viewIdx >= (G.review ? S.scans.length - 1 : G.latest);
    $("s-last").disabled = !G.review && !older;
    $("s-last").textContent = G.review ? "End" : "Latest";
  }
  function step(d) {
    if (!G) return;
    var max = G.review ? S.scans.length - 1 : G.latest;
    G.viewIdx = Math.max(0, Math.min(max, G.viewIdx + d));
    G.follow = G.viewIdx === max;
    if (G.review) refreshReview();
  }
  $("s-prev").onclick = function () { step(-1); };
  $("s-next").onclick = function () { step(1); };
  $("s-last").onclick = function () { if (!G) return; G.viewIdx = G.review ? S.scans.length - 1 : G.latest; G.follow = true; if (G.review) refreshReview(); };

  // ---------- end and review ----------
  function finish() {
    G.now = S.minutes; G.over = true;
    while (G.nextRep < S.reports.length) verify(S.reports[G.nextRep++]);
    G.warnings.forEach(function (w) { if (w.cancelled == null) w.endOpen = true; });
    setTool(null);
    hud();
    var T = totals();
    var es = $("e-score");
    es.innerHTML = "<small>FINAL SCORE</small>" + fmtInt(T.score);
    es.classList.toggle("neg", T.score < 0);
    var v = G.verified, m = G.missed;
    $("e-tally").innerHTML =
      "<tr><td>SVR issued / TOR issued</td><td>" + G.warnings.filter(function (w) { return w.type === "SVR"; }).length + " / " + G.warnings.filter(function (w) { return w.type === "TOR"; }).length + "</td></tr>" +
      "<tr><td>Reports verified (tor / wind / hail)</td><td>" + v.T + " / " + v.W + " / " + v.H + "</td></tr>" +
      "<tr><td>Reports missed (tor / wind / hail)</td><td>" + m.T + " / " + m.W + " / " + m.H + "</td></tr>" +
      "<tr><td>Warnings with no reports</td><td>" + G.warnings.filter(function (w) { return !w.hits.length; }).length + "</td></tr>" +
      tallyRows(T);
    $("e-warn").innerHTML = G.warnings.length ? "<table class='wtable'><tr><th>Warning</th><th>Issued</th><th>Ended</th><th>Reports</th><th>Best lead</th></tr>" +
      G.warnings.map(function (w) {
        var best = w.hits.reduce(function (a, r) { return Math.max(a, r.res.lead); }, -1);
        return "<tr><td>" + w.type + " #" + w.id + "</td><td>" + localStr(w.issued) + "</td><td>" + (w.endOpen ? "in effect" : localStr(w.cancelled)) + "</td>" +
          "<td class='" + (w.hits.length ? "ok" : "fa") + "'>" + (w.hits.length || "none") + "</td><td>" + (best >= 0 ? best + " min" : "—") + "</td></tr>";
      }).join("") + "</table>" : "<p>No warnings were issued.</p>";
    show("o-end", true);
  }
  $("e-review").onclick = function () {
    show("o-end", false);
    G.review = true; G.viewIdx = 0;
    $("p-tools").style.display = "none";
    show("g-timeline", true);
    buildTimeline();
    refreshReview();
  };
  $("e-again").onclick = function () { show("o-end", false); start(); };
  $("e-menu").onclick = function () { show("o-end", false); toMenu(); };
  $("g-quit").onclick = function () { if (G && (G.over || G.review)) toMenu(); else show("o-quit", true); };
  $("q-no").onclick = function () { show("o-quit", false); };
  $("q-yes").onclick = function () { show("o-quit", false); toMenu(); };
  function toMenu() {
    cancelAnimationFrame(raf);
    G = null; setTool(null);
    document.body.classList.remove("playing");
    history.replaceState(null, "", location.pathname);
    window.scrollTo(0, 0);
  }

  // review: everything that had happened by the viewed scan
  function refreshReview() {
    var t = S.scans[G.viewIdx].t;
    var shown = S.reports.filter(function (r) { return r.t <= t + 3; });
    $("r-count").textContent = shown.length + " / " + S.reports.length;
    $("r-list").innerHTML = shown.length ? shown.slice().reverse().map(function (r) {
      return "<li class='rrow' title='" + esc(r.txt || "") + "'>" + reportHTML(r) + "</li>";
    }).join("") : "<li class='empty'>No reports by this scan.</li>";
    var on = G.warnings.filter(function (w) { return active(w, t) || (w.endOpen && w.issued <= t); });
    $("w-count").textContent = on.length;
    $("w-list").innerHTML = on.length ? on.map(function (w) {
      return "<li class='wrow'><span class='wtag " + w.type + "'>" + w.type + " #" + w.id + "</span><span class='meta'>Issued " + localStr(w.issued) +
        "<br>" + w.hits.length + " verified</span><span></span></li>";
    }).join("") : "<li class='empty'>No warnings in effect at this scan.</li>";
    scanLabel();
    timelineKnob();
    render();
  }
  function buildTimeline() {
    var tl = $("g-timeline"), h = "";
    S.scans.forEach(function (s) { h += "<span class='tick' style='left:" + (100 * s.t / S.minutes) + "%'></span>"; });
    S.reports.forEach(function (r) { h += "<span class='rep' style='left:" + (100 * r.t / S.minutes) + "%;background:" + RCOL[r.k] + "'></span>"; });
    tl.innerHTML = h + "<span class='knob' id='tl-knob'></span>";
  }
  function timelineKnob() { var k = $("tl-knob"); if (k) k.style.left = (100 * S.scans[G.viewIdx].t / S.minutes) + "%"; }
  (function () {
    var tl = $("g-timeline"), dragging = false;
    function pick(e) {
      var b = tl.getBoundingClientRect(), t = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * S.minutes, best = 0;
      S.scans.forEach(function (s, i) { if (Math.abs(s.t - t) < Math.abs(S.scans[best].t - t)) best = i; });
      if (best !== G.viewIdx) { G.viewIdx = best; refreshReview(); }
    }
    tl.addEventListener("pointerdown", function (e) { if (!G || !G.review) return; dragging = true; tl.setPointerCapture(e.pointerId); pick(e); });
    tl.addEventListener("pointermove", function (e) { if (dragging) pick(e); });
    tl.addEventListener("pointerup", function () { dragging = false; });
    tl.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { step(-1); e.preventDefault(); } else if (e.key === "ArrowRight") { step(1); e.preventDefault(); }
    });
  })();

  // ---------- map ----------
  var dpr = 1, cssSize = 800;
  function resize() {
    var r = cv.getBoundingClientRect();
    cssSize = r.width || 800;
    dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(cssSize * dpr); cv.height = Math.round(cssSize * dpr);
    if (G) render();
  }
  window.addEventListener("resize", resize);
  function scale() { return cssSize / 800 * view.z; }
  function clampView() {
    var half = 400 / view.z;
    view.cx = Math.max(half, Math.min(800 - half, view.cx));
    view.cy = Math.max(half, Math.min(800 - half, view.cy));
  }
  function toMap(ex, ey) {
    var b = cv.getBoundingClientRect(), k = scale();
    return [(ex - b.left - cssSize / 2) / k + view.cx, (ey - b.top - cssSize / 2) / k + view.cy];
  }
  function zoomAt(f, mx, my) {
    var z = Math.max(1, Math.min(6, view.z * f));
    if (mx == null) { mx = view.cx; my = view.cy; }
    view.cx = mx - (mx - view.cx) * view.z / z;
    view.cy = my - (my - view.cy) * view.z / z;
    view.z = z; clampView(); if (G) render();
  }

  function poly(pts, close) {
    ctx.beginPath();
    pts.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
    if (close) ctx.closePath();
  }
  function lines(arr) {
    ctx.beginPath();
    arr.forEach(function (l) { ctx.moveTo(l[0], l[1]); for (var i = 2; i < l.length; i += 2) ctx.lineTo(l[i], l[i + 1]); });
    ctx.stroke();
  }
  function marker(r, k, big) {
    var s = (big ? 7 : 5) / k;
    ctx.fillStyle = RCOL[r.k];
    ctx.strokeStyle = "#000"; ctx.lineWidth = 1.5 / k;
    ctx.beginPath();
    if (r.k === "T") { ctx.moveTo(r.x - s, r.y - s); ctx.lineTo(r.x + s, r.y - s); ctx.lineTo(r.x, r.y + s); ctx.closePath(); }
    else if (r.k === "W") ctx.rect(r.x - s * .85, r.y - s * .85, s * 1.7, s * 1.7);
    else ctx.arc(r.x, r.y, s * .9, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    if (r.res && r.res.miss && G.review) {
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5 / k;
      ctx.beginPath(); ctx.moveTo(r.x - s * 1.6, r.y - s * 1.6); ctx.lineTo(r.x + s * 1.6, r.y + s * 1.6);
      ctx.moveTo(r.x + s * 1.6, r.y - s * 1.6); ctx.lineTo(r.x - s * 1.6, r.y + s * 1.6); ctx.stroke();
    }
  }

  function render() {
    if (!S || !G) return;
    var k = scale();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (cssSize / 2 - view.cx * k), dpr * (cssSize / 2 - view.cy * k));
    ctx.imageSmoothingEnabled = false;
    var im = imgs[G.viewIdx];
    if (im && im.complete && im.naturalWidth) ctx.drawImage(im, 0, 0, 800, 800);
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#5a5a5a"; ctx.lineWidth = 1 / k; lines(S.counties);
    ctx.strokeStyle = "#d8d8d8"; ctx.lineWidth = 2 / k; lines(S.states);
    // radar site
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5 / k;
    ctx.beginPath(); ctx.moveTo(400 - 6 / k, 400); ctx.lineTo(400 + 6 / k, 400); ctx.moveTo(400, 400 - 6 / k); ctx.lineTo(400, 400 + 6 / k); ctx.stroke();
    // reports only count inside this range
    if (S.score_km) {
      var rr = S.score_km / S.km * 400;
      ctx.strokeStyle = "#8a8a8a"; ctx.lineWidth = 1 / k; ctx.setLineDash([6 / k, 5 / k]);
      ctx.beginPath(); ctx.arc(400, 400, rr, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = "600 " + (10 / k) + "px Inter, system-ui, sans-serif"; ctx.textBaseline = "bottom";
      ctx.fillStyle = "#8a8a8a"; ctx.fillText(S.score_km + " km", 400 + 4 / k, 400 - rr - 2 / k);
    }
    // cities
    ctx.font = "600 " + (11 / k) + "px Inter, system-ui, sans-serif";
    ctx.textBaseline = "middle";
    S.cities.forEach(function (c) {
      ctx.fillStyle = "#fff"; ctx.fillRect(c[1] - 1.5 / k, c[2] - 1.5 / k, 3 / k, 3 / k);
      ctx.lineWidth = 3 / k; ctx.strokeStyle = "#000"; ctx.strokeText(c[0], c[1] + 5 / k, c[2]);
      ctx.fillStyle = "#e8e8e8"; ctx.fillText(c[0], c[1] + 5 / k, c[2]);
    });
    var t = G.review ? S.scans[G.viewIdx].t : G.now;
    // warnings
    G.warnings.forEach(function (w) {
      var on = G.review ? (active(w, t) || (w.endOpen && w.issued <= t)) : w.cancelled == null;
      if (!on) return;
      ctx.strokeStyle = w.type === "TOR" ? "#ff2020" : "#ffd400";
      ctx.lineWidth = 2.5 / k;
      poly(w.pts, true); ctx.stroke();
      var cx = 0, cy = 0; w.pts.forEach(function (p) { cx += p[0]; cy += p[1]; }); cx /= w.pts.length; cy /= w.pts.length;
      ctx.font = "700 " + (11 / k) + "px 'JetBrains Mono', monospace";
      ctx.lineWidth = 3 / k; ctx.strokeStyle = "#000"; ctx.strokeText(w.type + " " + w.id, cx - 14 / k, cy);
      ctx.fillStyle = w.type === "TOR" ? "#ff5a5a" : "#ffd400"; ctx.fillText(w.type + " " + w.id, cx - 14 / k, cy);
    });
    // reports
    S.reports.forEach(function (r) {
      if (G.review) { if (r.t <= t + 3) marker(r, k, r.t > t - 10); }
      else if (r.t <= G.now) marker(r, k, G.now - r.t < 6);
    });
    // polygon being drawn
    if (draw.type && draw.pts.length) {
      ctx.strokeStyle = draw.type === "TOR" ? "#ff2020" : "#ffd400";
      ctx.lineWidth = 2 / k; ctx.setLineDash([6 / k, 4 / k]);
      poly(draw.hover ? draw.pts.concat([draw.hover]) : draw.pts, false); ctx.stroke();
      ctx.setLineDash([]);
      draw.pts.forEach(function (p, i) {
        ctx.fillStyle = i === 0 ? "#fff" : ctx.strokeStyle;
        ctx.fillRect(p[0] - 3 / k, p[1] - 3 / k, 6 / k, 6 / k);
      });
    }
  }

  // pointer: click places points, drag pans
  var ptr = null;
  cv.addEventListener("pointerdown", function (e) {
    if (!G) return;
    ptr = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false, id: e.pointerId };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener("pointermove", function (e) {
    if (!G) return;
    if (ptr && ptr.id === e.pointerId) {
      var dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
      if (!ptr.moved && dx * dx + dy * dy > 25) { ptr.moved = true; cv.classList.add("pan"); }
      if (ptr.moved) {
        var k = scale(); view.cx = ptr.cx - dx / k; view.cy = ptr.cy - dy / k; clampView();
        if (G.review || G.over) render();
      }
    } else if (draw.type) {
      draw.hover = toMap(e.clientX, e.clientY);
    }
  });
  cv.addEventListener("pointerup", function (e) {
    if (!G || !ptr) return;
    var p = ptr; ptr = null; cv.classList.remove("pan");
    if (p.moved || !draw.type || G.over) return;
    var m = toMap(e.clientX, e.clientY), k = scale();
    if (draw.pts.length >= 3) {
      var f = draw.pts[0];
      if (Math.hypot((m[0] - f[0]) * k, (m[1] - f[1]) * k) < 10) return issue();
    }
    m[0] = Math.max(0, Math.min(800, m[0])); m[1] = Math.max(0, Math.min(800, m[1]));
    if (draw.pts.length < 20) draw.pts.push(m);
    toolButtons();
  });
  cv.addEventListener("pointerleave", function () { draw.hover = null; });
  cv.addEventListener("wheel", function (e) {
    if (!G) return;
    e.preventDefault();
    var m = toMap(e.clientX, e.clientY);
    zoomAt(e.deltaY < 0 ? 1.25 : 0.8, m[0], m[1]);
  }, { passive: false });
  $("z-in").onclick = function () { zoomAt(1.5); };
  $("z-out").onclick = function () { zoomAt(1 / 1.5); };
  $("z-home").onclick = function () { view = { z: 1, cx: 400, cy: 400 }; if (G) render(); };

  document.addEventListener("keydown", function (e) {
    if (!G || document.querySelector(".g-over.on")) return;
    if (e.target.closest && e.target.closest("input,textarea")) return;
    if (e.key === "Enter" && draw.type) { issue(); e.preventDefault(); }
    else if (e.key === "Escape") setTool(null);
    else if (e.key === "Backspace" && draw.pts.length) { draw.pts.pop(); toolButtons(); e.preventDefault(); }
    else if (e.key === "ArrowLeft" && e.target !== $("g-timeline")) { step(-1); e.preventDefault(); }
    else if (e.key === "ArrowRight" && e.target !== $("g-timeline")) { step(1); e.preventDefault(); }
    else if (e.key === "End") { $("s-last").click(); e.preventDefault(); }
    else if (e.key === "+" || e.key === "=") zoomAt(1.5);
    else if (e.key === "-") zoomAt(1 / 1.5);
    else if (e.key === "0") $("z-home").click();
  });
})();
