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
