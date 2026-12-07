(function () {
  if (
    typeof window === 'undefined' ||
    !('IntersectionObserver' in window) ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return;
  }

  // Containers whose direct children should stagger in individually
  var STAGGER_CONTAINERS = [
    '.h-band .wrap',
    '.h-list',
    '.cards',
    '.grid',
    '.tiles',
    '.studies',
    '.issues',
    '.soongrid',
    '.facts',
    '.sched',
    '.timeline',
    '.limits',
    '.lock .cd'
  ].join(',');

  // Tags that should never be animated as reveal targets
  var SKIP_TAGS = {
    SCRIPT: 1,
    STYLE: 1,
    TEMPLATE: 1,
    LINK: 1,
    META: 1,
    NOSCRIPT: 1
  };

  function isSkippable(el) {
    if (!el || el.nodeType !== 1) return true;
    if (SKIP_TAGS[el.tagName]) return true;
    if (el.hasAttribute('data-no-reveal')) return true;
    if (el.classList.contains('contours')) return true;
    return false;
  }

  function collectTargets() {
    var targets = [];
    var seen = new Set();

    function add(el, delayMs) {
      if (isSkippable(el) || seen.has(el)) return;
      seen.add(el);
      if (delayMs > 0) {
        el.style.transitionDelay = delayMs + 'ms';
      }
      targets.push(el);
    }

    // 1. Staggered grids & lists: animate each child with a subtle cascade
    var staggerGroups = document.querySelectorAll(STAGGER_CONTAINERS);
    var staggerGroupSet = new Set();
    staggerGroups.forEach(function (group) {
      staggerGroupSet.add(group);
      var idx = 0;
      Array.prototype.forEach.call(group.children, function (child) {
        if (isSkippable(child)) return;
        add(child, Math.min(idx * 70, 350));
        idx++;
      });
    });

    // 2. Content blocks inside <main>
    var main = document.querySelector('main');
    if (main) {
      var blocks = main.querySelectorAll(
        'section, article, .h-band'
      );
      if (blocks.length === 0) {
        blocks = [main];
      }
      blocks.forEach(function (block) {
        // If block has a single .wrap child, step inside it so children animate individually
        var container = block;
        if (
          block.children.length === 1 &&
          block.firstElementChild &&
          block.firstElementChild.classList.contains('wrap')
        ) {
          container = block.firstElementChild;
        } else {
          var directWrap = block.querySelector(':scope > .wrap');
          if (directWrap) container = directWrap;
        }

        if (staggerGroupSet.has(container)) return;

        var idx = 0;
        Array.prototype.forEach.call(container.children, function (child) {
          if (isSkippable(child)) return;
          // If this child is itself a stagger container, its children are already queued
          if (staggerGroupSet.has(child)) return;
          // If this child contains a stagger container (e.g. wrapper div), still animate non-stagger siblings
          if (child.querySelector && child.querySelector(STAGGER_CONTAINERS)) {
            Array.prototype.forEach.call(child.children, function (grand) {
              if (isSkippable(grand) || staggerGroupSet.has(grand)) return;
              add(grand, 0);
            });
            return;
          }
          // Subtle stagger for consecutive feature cards or hero elements
          var delay = child.classList.contains('h-feature')
            ? Math.min(idx * 80, 320)
            : 0;
          add(child, delay);
          idx++;
        });
      });
    }

    // 3. Footer
    var footerWrap = document.querySelector('footer .wrap');
    if (footerWrap) add(footerWrap, 0);

    // 4. Any explicit [data-reveal] elements not yet collected
    document.querySelectorAll('[data-reveal]').forEach(function (el) {
      add(el, Number(el.getAttribute('data-reveal-delay') || 0));
    });

    return targets;
  }

  function init() {
    var targets = collectTargets();
    if (!targets.length) return;

    var vh = window.innerHeight || document.documentElement.clientHeight;

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      {
        threshold: 0.05,
        rootMargin: '0px 0px -36px 0px'
      }
    );

    var aboveFoldIdx = 0;

    targets.forEach(function (el) {
      el.classList.add('sr');
      var rect = el.getBoundingClientRect();
      // Elements already in the initial viewport cascade in smoothly on page/tab load
      if (rect.top < vh * 0.96 && rect.bottom > 0 && !el.hidden) {
        if (!el.style.transitionDelay) {
          el.style.transitionDelay = Math.min(aboveFoldIdx * 65, 390) + 'ms';
        }
        aboveFoldIdx++;
        void el.offsetWidth;
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            el.classList.add('is-visible');
          });
        });
      } else {
        observer.observe(el);
      }
    });

    // Also animate in-page tab panels / sections when they are unhidden
    var main = document.querySelector('main');
    if (main && 'MutationObserver' in window) {
      var mo = new MutationObserver(function (mutations) {
        mutations.forEach(function (m) {
          if (m.type === 'attributes' && m.attributeName === 'hidden') {
            var node = m.target;
            if (node.nodeType === 1 && !node.hidden) {
              node.classList.add('sr');
              node.classList.remove('is-visible');
              void node.offsetWidth;
              requestAnimationFrame(function () {
                node.classList.add('is-visible');
              });
            }
          }
        });
      });
      mo.observe(main, { attributes: true, subtree: true, attributeFilter: ['hidden'] });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

(function () {
  /* CHRISTMAS THEME: set to false (or delete this IIFE) to revert */
  var CHRISTMAS_THEME = true;
  if (!CHRISTMAS_THEME || typeof window === 'undefined' || typeof document === 'undefined') return;

  function initChristmasDecor() {
    var header = document.querySelector('header');
    if (header && !header.querySelector('.xmas-lights')) {
      var lights = document.createElement('div');
      lights.className = 'xmas-lights';
      lights.setAttribute('aria-hidden', 'true');
      lights.setAttribute('data-no-reveal', '');
      for (var i = 0; i < 24; i++) {
        lights.appendChild(document.createElement('span'));
      }
      header.insertBefore(lights, header.firstChild);
    }

    var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var stored = null;
    try {
      stored = window.localStorage.getItem('cellscope_snow');
    } catch (e) {}
    var snowOn = stored !== null ? stored === '1' : !prefersReduced;

    var canvas = document.createElement('canvas');
    canvas.className = 'xmas-snow';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.setAttribute('data-no-reveal', '');
    document.body.appendChild(canvas);

    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'xmas-toggle';
    toggle.setAttribute('data-no-reveal', '');
    toggle.textContent = snowOn ? 'Snow: On' : 'Snow: Off';
    toggle.setAttribute('aria-pressed', snowOn ? 'true' : 'false');
    document.body.appendChild(toggle);

    var ctx = canvas.getContext('2d');
    var flakes = [];
    var rafId = 0;
    var w = 0;
    var h = 0;

    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    }

    function seedFlakes() {
      flakes = [];
      for (var i = 0; i < 55; i++) {
        flakes.push({
          x: Math.random() * w,
          y: Math.random() * h,
          r: 1 + Math.random() * 2.2,
          vy: 0.4 + Math.random() * 0.9,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.35 + Math.random() * 0.45
        });
      }
    }

    function tick(ms) {
      if (!snowOn || document.hidden) {
        rafId = 0;
        return;
      }
      ctx.clearRect(0, 0, w, h);
      var t = ms / 1000;
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.vy;
        f.x += Math.sin(t + f.phase) * 0.35;
        if (f.y > h + 4) {
          f.y = -4;
          f.x = Math.random() * w;
        }
        if (f.x > w + 4) f.x = -4;
        if (f.x < -4) f.x = w + 4;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(244,247,245,' + f.alpha.toFixed(2) + ')';
        ctx.fill();
      }
      rafId = requestAnimationFrame(tick);
    }

    function updateSnow() {
      toggle.textContent = snowOn ? 'Snow: On' : 'Snow: Off';
      toggle.setAttribute('aria-pressed', snowOn ? 'true' : 'false');
      canvas.style.display = snowOn ? 'block' : 'none';
      if (snowOn && !rafId && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      } else if (!snowOn && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        ctx.clearRect(0, 0, w, h);
      }
    }

    toggle.addEventListener('click', function () {
      snowOn = !snowOn;
      try {
        window.localStorage.setItem('cellscope_snow', snowOn ? '1' : '0');
      } catch (e) {}
      updateSnow();
    });

    document.addEventListener('visibilitychange', function () {
      if (snowOn && !document.hidden && !rafId) {
        rafId = requestAnimationFrame(tick);
      }
    });

    window.addEventListener('resize', resize);
    resize();
    seedFlakes();
    updateSnow();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initChristmasDecor);
  } else {
    initChristmasDecor();
  }
})();
