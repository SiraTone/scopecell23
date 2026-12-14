(() => {
  const svg = document.querySelector('.h-hero .contours');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const lines = Array.from({ length: 14 }, () => {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.append(path);
    return path;
  });
  // Project a twisting bundle of open curves. Each depth sample stays in
  // the SVG plane, so the entire background can never flip edge-on.
  function draw(t) {
    lines.forEach((line, i) => {
      const phase = i * 2 * Math.PI / lines.length + t * .19;
      let d = '';
      for (let x = -12; x <= 1212; x += 12) {
        const angle = phase + x * .0038 + .45 * Math.sin(x * .005 - t * .3);
        const radius = 148 + 47 * Math.sin(x * .006 + t * .21);
        const center = 485 - x * .21 + 54 * Math.sin(x * .009 - t * .28);
        const y = center + radius * Math.sin(angle) / (1 - .22 * Math.cos(angle));
        d += (x < 0 ? 'M' : 'L') + x + ' ' + y.toFixed(1);
      }
      line.setAttribute('d', d);
      line.setAttribute('stroke-opacity', .15 + .075 * Math.cos(phase + 2));
    });
  }
  let timer;
  function update(visible) {
    clearInterval(timer);
    draw(0);
    if (visible && !reduced.matches) {
      timer = setInterval(() => draw(performance.now() / 4000), 40);
    }
  }
  let visible = true;
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update(visible);
  }).observe(svg);
  reduced.addEventListener('change', () => update(visible));
})();
