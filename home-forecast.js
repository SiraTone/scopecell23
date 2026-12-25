(() => {
  const stack = document.querySelector('.forecast-stack');
  const base = '/data/cstor-data/';
  const interval = 5 * 60 * 1000;
  let displayed, loading = false, checked = 0;

  async function refresh() {
    if (loading || document.hidden || Date.now() - checked < interval) return;
    loading = true;
    checked = Date.now();
    try {
      const response = await fetch(base + 'latest.json?t=' + Math.floor(checked / 60000),
        { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Forecast feed unavailable');
      const run = await response.json();
      const time = new Date(run.run_utc);
      const stamp = time.toISOString().slice(5, 13).replace('T', ' ') + 'Z';
      const daily = Boolean(run.valid_start_utc);
      const frames = run.frames.filter(name => (daily ? /^[\w.-]+_day\.png$/i : /^[\w.-]+_F\d+\.png$/i).test(name)).slice(0, daily ? 1 : 3);
      const key = JSON.stringify([run.run_utc, run.published, frames]);
      if (frames.length !== (daily ? 1 : 3) || key === displayed) return;

      // Swap only after all images decode so publication never mixes two runs.
      const maps = await Promise.all(frames.map(async (name, i) => {
        const link = document.createElement('a');
        link.className = 'forecast-map';
        link.style.setProperty('--level', i);
        link.href = base + name + '?v=' + encodeURIComponent(run.published || run.run_utc);
        const image = new Image();
        image.alt = daily ? 'CS-TOR ' + run.version + ' tornado map, ' + run.valid_start_utc.slice(0, 10) : '';
        image.src = link.href;
        const label = document.createElement('span');
        if (!daily) label.textContent = 'CS-TOR ' + stamp + ' +' + Number(name.match(/_F(\d+)/i)[1]) + 'h';
        const face = document.createElement('div');
        face.className = 'forecast-face';
        face.append(image);
        if (!daily) face.append(label);   // the daily map carries its own title
        link.append(face);
        await image.decode();
        return link;
      }));
      // Paint the upper maps last to expose the lower edge of every forecast.
      stack.classList.toggle('single', daily);
      stack.replaceChildren(...maps.reverse());
      displayed = key;
    } catch (error) {
      // Retain the last complete stack or the initial viewer link.
      console.warn('CS-TOR refresh failed', error);
    } finally {
      loading = false;
    }
  }
  refresh();
  setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', refresh);
})();
