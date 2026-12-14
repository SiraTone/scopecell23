/* Single source of truth for CellScope site-wide navigation.
 * Reconciles both standard <header><div class="wrap"><nav> pages and
 * full-screen app <nav class="site-bar"> pages so tabs never drift,
 * disappear, or reorder when navigating across cellscope.live.
 */
(function () {
  // Resolve from the shared script so nested pages use the same background.
  const contours = document.createElement('script');
  contours.src = new URL('site-contours.js', document.currentScript.src).href;
  document.head.append(contours);

  var SITE_NAV_ITEMS = [
    { key: 'kycast', href: 'kycast', label: 'KyCast', badge: 'Discontinued', className: 'kc-disc' },
    { key: 'products', href: 'products', label: 'Products' },
    { key: 'forecasting-tools', href: 'forecasting-tools', label: 'Forecasting Tools' },
    { key: 'stormsim', href: 'https://wxsim.cellscope.live/', label: 'StormSim', external: true },
    { key: 'flight', href: 'flight', label: 'Flight' },
    { key: 'case-studies', href: 'case-studies', label: 'Case Studies' },
    { key: 'newsletter', href: 'newsletter', label: 'Newsletter' },
    { key: 'team', href: 'team', label: 'Meet The Team' },
    { key: 'access', href: 'access', label: 'Access', id: 'nav-access' }
  ];

  function getActiveKey(pathname) {
    var p = (pathname || '/').replace(/\.html$/i, '').replace(/\/+$/, '') || '/';
    if (p === '/kycast' || p === '/kycast-viewer' || p === '/kycast-nowcast') return 'kycast';
    if (p === '/products' || p === '/cstor' || p === '/cstor-viewer' || p === '/cstor-benchmarks') return 'products';
    if (p === '/forecasting-tools' || p === '/hodograph') return 'forecasting-tools';
    if (p === '/flight') return 'flight';
    if (p === '/case-studies' || p.indexOf('/case-studies/') === 0) return 'case-studies';
    if (p === '/newsletter' || p.indexOf('/newsletter/') === 0) return 'newsletter';
    if (p === '/team') return 'team';
    if (p === '/access' || p === '/account' || p === '/admin-access' || p === '/employee' ||
        p === '/apply-labs' || p === '/apply-spotter' || p === '/labs-docs') return 'access';
    return null;
  }

  function getPrefix(pathname) {
    var p = pathname || '/';
    return (p.indexOf('/case-studies/') !== -1 || p.indexOf('/newsletter/') !== -1) ? '../' : '';
  }

  function buildNavLinks(container, prefix, activeKey) {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < SITE_NAV_ITEMS.length; i++) {
      var item = SITE_NAV_ITEMS[i];
      var a = document.createElement('a');
      a.href = item.external ? item.href : (prefix + item.href);
      if (item.id) a.id = item.id;
      var cls = [];
      if (item.className) cls.push(item.className);
      if (activeKey && activeKey === item.key) {
        cls.push('on');
        a.setAttribute('aria-current', 'page');
      }
      if (cls.length) a.className = cls.join(' ');
      a.appendChild(document.createTextNode(item.label));
      if (item.badge) {
        a.appendChild(document.createTextNode(' '));
        var em = document.createElement('em');
        em.textContent = item.badge;
        a.appendChild(em);
      }
      frag.appendChild(a);
    }
    container.textContent = '';
    container.appendChild(frag);
  }

  function ensureAuthButton(host, prefix) {
    if (document.getElementById('nav-auth-btn')) return;

    var path = window.location.pathname || '/';
    var isAccountPage = /\/account(\.html)?\/?$/.test(path) ||
      (document.body && document.body.getAttribute('data-initial-view') === 'account');

    var btn = document.createElement('a');
    btn.id = 'nav-auth-btn';
    btn.className = 'nav-auth';
    btn.href = prefix + 'access';
    btn.title = 'Sign in or view access tiers';
    btn.textContent = 'Sign in';
    host.appendChild(btn);

    window.__updateNavAuth = function (me) {
      var el = document.getElementById('nav-auth-btn');
      if (!el) return;
      if (me && me.authenticated && me.user && me.user.email) {
        var tier = String(me.tier || 'guest').toLowerCase();
        el.href = prefix + 'account';
        el.title = me.user.email + ' (' + tier.toUpperCase() + ')';
        el.className = 'nav-auth is-signed-in tier-' + tier + (isAccountPage ? ' on' : '');
        el.textContent = '';
        var dot = document.createElement('span');
        dot.className = 'nav-auth-dot';
        var lbl = document.createElement('span');
        lbl.className = 'nav-auth-label';
        lbl.textContent = me.user.email;
        el.appendChild(dot);
        el.appendChild(lbl);
      } else {
        el.href = prefix + 'access';
        el.title = 'Sign in or view access tiers';
        el.className = 'nav-auth';
        el.textContent = 'Sign in';
      }
    };

    var qp = new URLSearchParams(window.location.search || '');
    var apiParam = qp.get('api');
    var bodyBase = document.body ? (document.body.getAttribute('data-api-base') || '') : '';
    var apiBase = (apiParam !== null ? apiParam : (bodyBase || 'https://access.cellscope.live')).replace(/\/+$/, '');

    fetch(apiBase + '/api/access/me', {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'cellscope-access' }
    })
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.json();
      })
      .then(function (data) {
        if (typeof window.__updateNavAuth === 'function') window.__updateNavAuth(data);
      })
      .catch(function () {});
  }

  function initSiteNav() {
    var path = window.location.pathname || '/';
    var prefix = getPrefix(path);
    var activeKey = getActiveKey(path);

    var headerWrap = document.querySelector('header .wrap');
    var headerNav = headerWrap ? headerWrap.querySelector('nav') : null;
    if (headerWrap && headerNav) {
      buildNavLinks(headerNav, prefix, activeKey);
      ensureAuthButton(headerWrap, prefix);
      return;
    }

    var siteBar = document.querySelector('nav.site-bar');
    if (siteBar) {
      var linksWrap = document.createDocumentFragment();
      var brand = document.createElement('a');
      brand.className = 'site-brand';
      brand.href = '/';
      brand.setAttribute('aria-label', 'CellScope Home');
      var img = document.createElement('img');
      img.src = prefix + 'cellscope-horizontal-ondark.svg?v=2';
      img.alt = 'CellScope';
      img.height = 20;
      brand.appendChild(img);
      linksWrap.appendChild(brand);

      var temp = document.createElement('div');
      buildNavLinks(temp, prefix, activeKey);
      while (temp.firstChild) linksWrap.appendChild(temp.firstChild);

      siteBar.textContent = '';
      siteBar.appendChild(linksWrap);
      ensureAuthButton(siteBar, prefix);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSiteNav);
  } else {
    initSiteNav();
  }
  // Privacy-friendly first-party pageview counter (no cookies, no IPs stored; see access backend).
  // Skipped for Do Not Track / Global Privacy Control, local dev, and internal pages.
  (function sendPageview() {
    try {
      var h = window.location.hostname;
      if (h !== 'cellscope.live' && h !== 'www.cellscope.live') return;
      if (navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl) return;
      var p = window.location.pathname || '/';
      if (/^\/(employee|admin-access|account)(\.html)?\/?$/.test(p)) return;
      fetch('https://access.cellscope.live/api/access/analytics/hit', {
        method: 'POST', keepalive: true, credentials: 'omit',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'cellscope-access' },
        body: JSON.stringify({ p: p, r: document.referrer || '' })
      }).catch(function () {});
    } catch (e) { /* never break the page */ }
  })();
})();
