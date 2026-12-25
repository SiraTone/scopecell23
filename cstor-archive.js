/* CS-TOR viewer: run archive panel (calendar, list by model, model filter). */
(() => {
  'use strict';
  const M = window.CSModels, V = window.csView;
  if (!M || !V) return;
  const $ = (s) => document.querySelector(s);
  const panel = $('#arch'), btn = $('#archBtn');
  const CYCLES = [0, 6, 12, 18];
  const st = { model: 'all', sort: 'new', tab: 'cal', month: null, day: null, runId: null };
  let all = [], base = null, signedIn = false, ready = false;

  const visible = () => all.filter((r) => st.model === 'all' || M.labelOf(r) === st.model);
  const dayOf = (r) => r.run_utc.slice(0, 10);
  const byDay = () => { const o = {}; visible().forEach((r) => (o[dayOf(r)] = o[dayOf(r)] || []).push(r)); Object.values(o).forEach((a) => a.sort((x, y) => (x.run_utc < y.run_utc ? -1 : 1))); return o; };
  const locked = (r) => !signedIn && !M.isFree(r);

  function setOpen(open) {
    panel.hidden = !open;
    document.body.classList.toggle('archopen', open);
    btn.setAttribute('aria-expanded', open);
    btn.classList.toggle('on', open);
    if (open && ready) render();
  }
  btn.onclick = () => setOpen(panel.hidden);
  $('#archClose').onclick = () => setOpen(false);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { setOpen(false); btn.focus(); } });

  function loadRun(r) {
    if (locked(r)) return;
    st.runId = r.id;
    const label = M.labelOf(r);
    V.show(base + '/runs/' + r.id + '.png',
      'Archived run: ' + M.fmtDayZ(r.run_utc) + ' ' + r.run_utc.slice(0, 4),
      label + (/v3/.test(label) ? '' : ', +12 h map') + (r.valid_start_utc ? ', valid ' + M.fmtDayZ(r.valid_start_utc) + ' to ' + M.fmtDayZ(r.valid_end_utc) : ''));
    render();
    if (matchMedia('(max-width: 800px)').matches) setOpen(false);
  }
  document.addEventListener('cstor:archive-closed', () => { st.runId = null; if (!panel.hidden) render(); });

  function runChip(r, withDate) {
    const b = document.createElement('button');
    b.type = 'button';
    const lock = locked(r);
    b.className = 'ar-run' + (st.runId === r.id ? ' on' : '') + (lock ? ' locked' : '');
    b.innerHTML = '<b>' + (withDate ? M.fmtDay(r.run_utc) + ', ' : '') + M.z2(+r.run_utc.slice(11, 13)) + 'Z</b><span>' + (lock ? 'Sign in to view' : M.shortOf(M.labelOf(r))) + '</span>';
    b.onclick = () => (lock ? showLock() : loadRun(r));
    return b;
  }
  function showLock() {
    $('#arNote').innerHTML = 'Earlier CS-TOR archives need a free CellScope account. <a href="account">Sign in or create one</a>.';
  }

  // ---- calendar
  function renderCal() {
    const days = byDay(), keys = Object.keys(days).sort();
    const grid = $('#arGrid'); grid.innerHTML = '';
    $('#arRuns').innerHTML = '';
    if (!keys.length) { $('#arMonth').textContent = ''; grid.innerHTML = '<p class="ar-empty">No archived runs for this model yet.</p>'; $('#arPrev').disabled = $('#arNext').disabled = true; return; }
    const first = keys[0].slice(0, 7), last = keys[keys.length - 1].slice(0, 7);
    if (!st.month || st.month < first || st.month > last) st.month = last;
    const [y, mo] = st.month.split('-').map(Number);
    $('#arMonth').textContent = M.MON[mo - 1] + ' ' + y;
    $('#arPrev').disabled = st.month <= first; $('#arNext').disabled = st.month >= last;
    ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach((w) => { const s = document.createElement('span'); s.className = 'ar-dow'; s.textContent = w; grid.appendChild(s); });
    const lead = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay(), n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    for (let i = 0; i < lead; i++) grid.appendChild(document.createElement('span'));
    for (let d = 1; d <= n; d++) {
      const key = st.month + '-' + M.z2(d), runs = days[key];
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'ar-day' + (runs ? ' has' : '') + (st.day === key ? ' on' : '');
      c.disabled = !runs;
      let pips = '';
      CYCLES.forEach((h) => {
        const r = runs && runs.find((x) => +x.run_utc.slice(11, 13) === h);
        pips += '<i class="' + (r ? (locked(r) ? 'lk' : 'ok') : '') + '"></i>';
      });
      c.innerHTML = '<span>' + d + '</span><em>' + pips + '</em>';
      if (runs) c.setAttribute('aria-label', d + ' ' + M.MON[mo - 1] + ', ' + runs.length + ' runs');
      c.onclick = () => { st.day = key; $('#arNote').textContent = 'Archived runs are saved as images.'; renderCal(); };
      grid.appendChild(c);
    }
    const sel = days[st.day];
    if (sel && st.day.slice(0, 7) === st.month) {
      const h = document.createElement('div'); h.className = 'ar-runs-h'; h.textContent = M.fmtDay(st.day + 'T00:00:00Z') + ': choose a run';
      $('#arRuns').appendChild(h);
      const row = document.createElement('div'); row.className = 'ar-runrow';
      sel.forEach((r) => row.appendChild(runChip(r, false)));
      $('#arRuns').appendChild(row);
    } else if (keys.length) {
      $('#arRuns').innerHTML = '<p class="ar-empty">Days with a dot have archived runs. Pick one.</p>';
    }
  }

  // ---- list grouped by model
  function renderList() {
    const el = $('#arList'); el.innerHTML = '';
    const vis = visible();
    if (!vis.length) { el.innerHTML = '<p class="ar-empty">No archived runs for this model yet.</p>'; return; }
    M.modelsOf(vis).forEach((m) => {
      const runs = vis.filter((r) => M.labelOf(r) === m.label).sort((a, b) => (a.run_utc < b.run_utc ? 1 : -1) * (st.sort === 'new' ? 1 : -1));
      const h = document.createElement('div'); h.className = 'ar-group'; h.innerHTML = '<b></b><span>' + runs.length + ' run' + (runs.length === 1 ? '' : 's') + '</span>';
      h.firstChild.textContent = m.label;
      el.appendChild(h);
      const wrap = document.createElement('div'); wrap.className = 'ar-runrow list';
      runs.forEach((r) => wrap.appendChild(runChip(r, true)));
      el.appendChild(wrap);
    });
  }

  function render() {
    $('#arCal').hidden = st.tab !== 'cal'; $('#arList').hidden = st.tab !== 'list';
    $('#arTabCal').classList.toggle('on', st.tab === 'cal'); $('#arTabList').classList.toggle('on', st.tab === 'list');
    $('#arTabCal').setAttribute('aria-selected', st.tab === 'cal'); $('#arTabList').setAttribute('aria-selected', st.tab === 'list');
    if (st.tab === 'cal') renderCal(); else renderList();
  }

  $('#arTabCal').onclick = () => { st.tab = 'cal'; render(); };
  $('#arTabList').onclick = () => { st.tab = 'list'; render(); };
  $('#arPrev').onclick = () => { const [y, m] = st.month.split('-').map(Number); st.month = m === 1 ? (y - 1) + '-12' : y + '-' + M.z2(m - 1); renderCal(); };
  $('#arNext').onclick = () => { const [y, m] = st.month.split('-').map(Number); st.month = m === 12 ? (y + 1) + '-01' : y + '-' + M.z2(m + 1); renderCal(); };
  $('#arSort').onchange = () => { st.sort = $('#arSort').value; render(); };
  $('#arModel').onchange = () => { st.model = $('#arModel').value; st.day = null; render(); };

  (async function () {
    const [A, auth] = await Promise.all([M.loadIndex('cstor-archive'), M.checkAuth()]);
    all = A.idx; base = A.base; signedIn = auth;
    const sel = $('#arModel');
    if (!all.length) { $('#arCal').hidden = true; $('#arNote').textContent = 'The archive could not be loaded. Reload the page in a minute.'; ready = false; btn.disabled = false; return; }
    sel.innerHTML = '<option value="all">All models (' + all.length + ')</option>' +
      M.modelsOf(all).map((m) => '<option value="' + m.label.replace(/"/g, '&quot;') + '">' + m.label + ' (' + m.count + ')</option>').join('');
    st.day = all.map(dayOf).sort().pop();
    st.month = st.day.slice(0, 7);
    ready = true;
    if (!panel.hidden) render();
  })();
})();
