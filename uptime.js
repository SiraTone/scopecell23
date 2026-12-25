(function () {
  // Uptime for the CS-TOR products, derived from the published-run archive (no pings needed).
  // A scheduled model cycle with no published run, once its grace period has passed, counts as downtime
  // equal to the cycle's length. Uptime per UTC day = 100 - downtime / 1440 * 100.
  const GRACE_H = 6;
  const MAXDAYS = 90;
  const DAY = 864e5;
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const pct = (n) => (Math.round(n * 100) / 100).toFixed(n === 100 ? 0 : 2) + '%';
  const WORD = { up: 'Operational', degraded: 'Degraded performance', down: 'Outage', none: 'No data' };
  const mins = (m) => (m >= 60 ? (m / 60) + ' h' : m + ' min');

  async function getIndex(branch) {
    try {
      const r = await fetch('/data/' + branch + '/index.json?t=' + Math.floor(Date.now() / 60000));
      if (r.ok) return await r.json();
    } catch (e) {}
    return null;
  }

  async function getLatest(branch) {
    try {
      const r = await fetch('/data/' + branch + '/latest.json?t=' + Math.floor(Date.now() / 60000));
      if (r.ok) return await r.json();
    } catch (e) {}
    return null;
  }

  function buildDays(runs, allCycles, startIso, now, daily) {
    const runTimes = runs.map((r) => Date.parse(r.run_utc)).filter(Number.isFinite);
    const today = iso(now), days = [];
    for (let d = Date.parse(startIso); iso(d) <= today; d += DAY) {
      const date = iso(d), cycles = daily && date >= daily.from ? [daily.cycle] : allCycles;
      const cycMin = 1440 / cycles.length, halfCyc = (cycMin / 2) * 60e3; let down = 0; const incidents = [];
      cycles.forEach((c) => {
        const t = d + c * 3600e3;
        if (t + GRACE_H * 3600e3 > now) return;            // not due yet
        if (!runTimes.some((rt) => rt >= t - halfCyc && rt < t + halfCyc)) {
          down += cycMin;
          incidents.push({ title: String(c).padStart(2, '0') + 'Z run not published', minutes: cycMin });
        }
      });
      days.push({ date, down, incidents });
    }
    return days.slice(-MAXDAYS);
  }

  function render(host, label, days, note) {
    const status = (d) => (d.down > 0 ? 'down' : 'up');
    const upt = (d) => 100 - (d.down / 1440) * 100;
    const avg = days.reduce((s, d) => s + upt(d), 0) / days.length;
    const cur = status(days[days.length - 1]);
    host.className = 'sbars'; host.dataset.status = cur;
    host.innerHTML =
      '<div class="sbars-head"><span class="sbars-name"></span><span class="sbars-state"><span class="sbars-dot"></span><span class="sbars-word"></span></span></div>' +
      '<div class="sbars-grid" role="grid" tabindex="0" aria-label="Daily status for ' + label + '"></div>' +
      '<div class="sbars-foot"><span class="sbars-first"></span><i></i><span class="sbars-avg"></span><i></i><span>Today</span></div>' +
      '<div class="sbars-tip" role="status"></div><p class="sbars-note"></p>';
    host.querySelector('.sbars-name').textContent = label;
    host.querySelector('.sbars-word').textContent = WORD[cur];
    host.querySelector('.sbars-first').textContent = new Date(days[0].date + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    host.querySelector('.sbars-avg').textContent = pct(avg) + ' uptime';
    host.querySelector('.sbars-note').textContent = note;
    const grid = host.querySelector('.sbars-grid'), tip = host.querySelector('.sbars-tip');
    for (let k = days.length; k < 60; k++) { const e = document.createElement('div'); e.className = 'sbars-bar'; e.dataset.s = 'none'; grid.appendChild(e); }
    const bars = days.map((d, i) => {
      const b = document.createElement('div');
      b.className = 'sbars-bar'; b.dataset.s = status(d); b.setAttribute('role', 'gridcell');
      b.setAttribute('aria-label', d.date + ', ' + WORD[status(d)] + ', ' + pct(upt(d)) + (d.incidents.length ? ', ' + d.incidents.map((x) => x.title).join(', ') : ''));
      grid.appendChild(b); return b;
    });
    let cur_i = -1;
    const show = (i) => {
      i = Math.max(0, Math.min(days.length - 1, i));
      if (cur_i >= 0) bars[cur_i].classList.remove('on');
      cur_i = i; bars[i].classList.add('on');
      const d = days[i];
      const long = new Date(d.date + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
      tip.textContent = '';
      const h = document.createElement('b'); h.textContent = long; tip.appendChild(h);
      const s = document.createElement('span');
      s.textContent = pct(upt(d)) + ' uptime, ' + WORD[status(d)].toLowerCase() + (d.down ? ', ' + mins(d.down) + ' down' : '');
      tip.appendChild(s);
      d.incidents.forEach((x) => { const l = document.createElement('div'); l.textContent = x.title + ' (' + mins(x.minutes) + ')'; tip.appendChild(l); });
      const hr = host.getBoundingClientRect(), br = bars[i].getBoundingClientRect();
      const w = tip.offsetWidth || 220;
      tip.style.left = Math.max(0, Math.min(hr.width - w, br.left - hr.left + br.width / 2 - w / 2)) + 'px';
      tip.classList.add('on');
    };
    const hide = () => { tip.classList.remove('on'); if (cur_i >= 0) bars[cur_i].classList.remove('on'); cur_i = -1; };
    bars.forEach((b, i) => { b.addEventListener('mouseenter', () => show(i)); b.addEventListener('click', (e) => { e.stopPropagation(); show(i); }); });
    grid.addEventListener('mouseleave', hide);
    document.addEventListener('click', (e) => { if (!grid.contains(e.target)) hide(); });
    grid.addEventListener('blur', hide);
    grid.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7 }[e.key];
      if (step) { e.preventDefault(); show((cur_i < 0 ? days.length - 1 : cur_i) + step); }
      else if (e.key === 'Home') { e.preventDefault(); show(0); }
      else if (e.key === 'End') { e.preventDefault(); show(days.length - 1); }
      else if (e.key === 'Escape') hide();
    });
  }

  document.querySelectorAll('[data-uptime]').forEach(async (host) => {
    const label = host.dataset.label, cycles = host.dataset.cycles.split(',').map(Number);
    host.className = 'sbars loading';
    host.innerHTML = '<div class="sbars-head"><span class="sbars-name">' + label + '</span><span class="sbars-state">Loading</span></div><div class="sbars-grid">' + '<div class="sbars-bar"></div>'.repeat(60) + '</div>';
    const [idx, latest] = await Promise.all([
      getIndex(host.dataset.uptime),
      host.dataset.latest ? getLatest(host.dataset.latest) : Promise.resolve(null),
    ]);
    const combined = (Array.isArray(idx) ? idx.slice() : []);
    if (latest && latest.run_utc) combined.push({ run_utc: latest.run_utc, model: latest.model });
    if (!combined.length) { host.className = 'sbars'; host.innerHTML = '<div class="sbars-head"><span class="sbars-name">' + label + '</span><span class="sbars-state">Uptime history unavailable</span></div>'; return; }
    const runs = host.dataset.since ? combined.filter((r) => r.run_utc >= host.dataset.since) : combined;
    if (!runs.length) { host.className = 'sbars'; host.innerHTML = '<div class="sbars-head"><span class="sbars-name">' + label + '</span><span class="sbars-state">Uptime history unavailable</span></div>'; return; }
    const start = runs.map((r) => r.run_utc).sort()[0].slice(0, 10);
    // Models that run once a day (data-daily-model) are held to their one cycle from the first day they appear.
    const first = host.dataset.dailyModel && runs.filter((r) => (r.model || '').includes(host.dataset.dailyModel)).map((r) => r.run_utc.slice(0, 10)).sort()[0];
    const daily = first ? { from: first, cycle: +host.dataset.dailyCycle } : null;
    render(host, label, buildDays(runs, cycles, start, Date.now(), daily), 'A day counts as down for each scheduled run that was not published within ' + GRACE_H + ' hours. Times are UTC.');
  });
})();
