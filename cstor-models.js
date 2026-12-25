/* Shared CS-TOR archive helpers: one place that knows which model produced a run and who may open it.
   Used by the interactive viewer's archive panel (cstor-archive.js) and the Past runs picker (products.js). */
(() => {
  'use strict';
  const LEGACY = 'Nadocast HRRR (legacy)';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const SINCE = '2026-11-12T00';

  // Runs written before the archive recorded a model have no `model` field: they came from the legacy job.
  const labelOf = (r) => r.model || LEGACY;
  const shortOf = (label) => { const m = /v\d+(\.\d+)*/i.exec(label); return m ? m[0].toLowerCase() : (label === LEGACY ? 'legacy' : label); };

  // Public for everyone: v2.2 and later runs. Everything earlier needs a free CellScope sign-in.
  const isFree = (r) => Boolean(
    (r.version && /^v?2\.2/i.test(r.version)) ||
    (r.model && /v2\.2/i.test(r.model)) ||
    (r.id && /v22/i.test(r.id)) ||
    (r.run_utc && r.run_utc >= '2026-12-07T13:00:00Z')
  );

  // [{label, count, latest}] with the most recent model first.
  function modelsOf(idx) {
    const by = {};
    idx.forEach((r) => {
      const k = labelOf(r);
      const e = by[k] || (by[k] = { label: k, count: 0, latest: '' });
      e.count++; if (r.run_utc > e.latest) e.latest = r.run_utc;
    });
    return Object.values(by).sort((a, b) => (a.latest < b.latest ? 1 : -1));
  }

  async function loadIndex(branch) {
    const base = '/data/' + branch;
    try {
      const r = await fetch(base + '/index.json?t=' + Math.floor(Date.now() / 60000));
      if (r.ok) return { base, idx: (await r.json()).filter((x) => x.run_utc >= SINCE) };
    } catch (e) { /* fall through */ }
    return { base: null, idx: [] };
  }

  async function checkAuth() {
    try {
      const r = await fetch('https://access.cellscope.live/api/access/me', {
        credentials: 'include', headers: { 'X-Requested-With': 'cellscope-access' },
      });
      if (!r.ok) return false;
      const d = await r.json();
      return Boolean(d && d.authenticated);
    } catch (e) { return false; }
  }

  const z2 = (n) => String(n).padStart(2, '0');
  const fmtDay = (iso) => { const d = new Date(iso); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
  const fmtDayZ = (iso) => { const d = new Date(iso); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ', ' + z2(d.getUTCHours()) + 'Z'; };

  window.CSModels = { LEGACY, MON, labelOf, shortOf, isFree, modelsOf, loadIndex, checkAuth, fmtDay, fmtDayZ, z2 };
})();
