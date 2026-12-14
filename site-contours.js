(() => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 1200 700');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('data-no-reveal', '');
  svg.classList.add('contours');
  svg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:-1';
  if (!document.body.classList.contains('home')) svg.style.opacity = '.65';
  document.body.style.isolation = 'isolate';
  document.body.append(svg);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const lines = Array.from({ length: 14 }, () => {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#66e7bf');
    path.setAttribute('vector-effect', 'non-scaling-stroke');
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
  function update() {
    clearInterval(timer);
    draw(reduced.matches ? 0 : performance.now() / 4000);
    if (!document.hidden && !reduced.matches) {
      timer = setInterval(() => draw(performance.now() / 4000), 40);
    }
  }
  document.addEventListener('visibilitychange', update);
  reduced.addEventListener('change', update);
  update();
})();
