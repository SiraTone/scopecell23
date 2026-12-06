/* CellScope for Labs gated technical documentation client. Diag: window.__accessDiag() */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var body = document.body;
  var initialSlug = body.getAttribute('data-initial-slug') || '';
  var routeMode = body.getAttribute('data-route-mode') || 'flask';
  var qp = new URLSearchParams(window.location.search || '');
  var apiParam = qp.get('api');
  if (!initialSlug && qp.get('slug')) initialSlug = qp.get('slug');
  var apiBase = (apiParam !== null ? apiParam : (body.getAttribute('data-api-base') || '')).replace(/\/+$/, '');

  var S = {
    ready: false,
    apiBase: apiBase,
    authenticated: false,
    tier: 'guest',
    verified: false,
    docs: [],
    activeSlug: '',
    errors: [],
  };

  function recordErr(msg) {
    if (msg) S.errors.push(String(msg));
  }

  function routeHref(flaskPath, siteSlug) {
    if (routeMode === 'site') {
      var q = apiParam !== null ? ('?api=' + encodeURIComponent(apiParam)) : '';
      return siteSlug + q;
    }
    return flaskPath;
  }

  function apiUrl(path) {
    return (apiBase ? apiBase : '') + path;
  }

  function api(method, path) {
    var opts = {
      method: method,
      credentials: apiBase ? 'include' : 'same-origin',
      headers: { 'X-Requested-With': 'cellscope-access' },
    };
    return fetch(apiUrl(path), opts).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (data) {
        if (!resp.ok) {
          var err = new Error(data.error || ('HTTP ' + resp.status));
          err.status = resp.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function appendInlineNodes(parent, text) {
    var s = String(text || '');
    var i = 0;
    while (i < s.length) {
      if (s.charAt(i) === '`') {
        var endCode = s.indexOf('`', i + 1);
        if (endCode > i + 1) {
          var codeEl = document.createElement('code');
          codeEl.textContent = s.slice(i + 1, endCode);
          parent.appendChild(codeEl);
          i = endCode + 1;
          continue;
        }
      }
      if (s.slice(i, i + 2) === '**') {
        var endBold = s.indexOf('**', i + 2);
        if (endBold > i + 2) {
          var strongEl = document.createElement('strong');
          strongEl.textContent = s.slice(i + 2, endBold);
          parent.appendChild(strongEl);
          i = endBold + 2;
          continue;
        }
      }
      var nextSpecial = s.length;
      var nc = s.indexOf('`', i + 1);
      var nb = s.indexOf('**', i + 1);
      if (nc !== -1 && nc < nextSpecial) nextSpecial = nc;
      if (nb !== -1 && nb < nextSpecial) nextSpecial = nb;
      parent.appendChild(document.createTextNode(s.slice(i, nextSpecial)));
      i = nextSpecial;
    }
  }

  function renderMarkdownDom(mdText, host) {
    host.textContent = '';
    var lines = String(mdText || '').split(/\r?\n/);
    var inCode = false;
    var codeLines = [];
    var ul = null;
    var para = [];

    function flushPara() {
      if (!para.length) return;
      var p = document.createElement('p');
      appendInlineNodes(p, para.join(' '));
      host.appendChild(p);
      para = [];
    }
    function flushList() {
      if (ul) {
        host.appendChild(ul);
        ul = null;
      }
    }

    lines.forEach(function (raw) {
      var trimmed = raw.trim();
      if (inCode) {
        if (trimmed.indexOf('```') === 0) {
          var pre = document.createElement('pre');
          var code = document.createElement('code');
          code.textContent = codeLines.join('\n');
          pre.appendChild(code);
          host.appendChild(pre);
          codeLines = [];
          inCode = false;
        } else {
          codeLines.push(raw);
        }
        return;
      }
      if (trimmed.indexOf('```') === 0) {
        flushPara();
        flushList();
        inCode = true;
        return;
      }
      if (!trimmed) {
        flushPara();
        flushList();
        return;
      }
      if (trimmed.indexOf('### ') === 0) {
        flushPara();
        flushList();
        var h3 = document.createElement('h3');
        appendInlineNodes(h3, trimmed.slice(4));
        host.appendChild(h3);
      } else if (trimmed.indexOf('## ') === 0) {
        flushPara();
        flushList();
        var h2 = document.createElement('h2');
        appendInlineNodes(h2, trimmed.slice(3));
        host.appendChild(h2);
      } else if (trimmed.indexOf('# ') === 0) {
        flushPara();
        flushList();
        var h1 = document.createElement('h1');
        appendInlineNodes(h1, trimmed.slice(2));
        host.appendChild(h1);
      } else if (trimmed.indexOf('- ') === 0) {
        flushPara();
        if (!ul) ul = document.createElement('ul');
        var li = document.createElement('li');
        appendInlineNodes(li, trimmed.slice(2));
        ul.appendChild(li);
      } else {
        flushList();
        para.push(trimmed);
      }
    });

    if (inCode && codeLines.length) {
      var preTail = document.createElement('pre');
      var codeTail = document.createElement('code');
      codeTail.textContent = codeLines.join('\n');
      preTail.appendChild(codeTail);
      host.appendChild(preTail);
    }
    flushPara();
    flushList();
  }

  function renderHeader() {
    var badge = $('hdr-tier');
    if (badge) {
      badge.className = 'acc-badge tier-' + S.tier;
      badge.textContent = S.tier.toUpperCase();
    }
    var ver = $('hdr-ver');
    if (ver) {
      if (S.authenticated && !S.verified) {
        ver.hidden = false;
        ver.className = 'acc-badge warn';
        ver.textContent = 'UNVERIFIED';
      } else if (S.authenticated && S.verified) {
        ver.hidden = false;
        ver.className = 'acc-badge ok';
        ver.textContent = 'VERIFIED';
      } else {
        ver.hidden = true;
      }
    }
    var backAcc = $('back-account');
    if (backAcc) backAcc.href = routeHref('/account', 'account');
    var backApply = $('back-apply-labs');
    if (backApply) backApply.href = routeHref('/apply/labs', 'apply-labs');
  }

  function loadDoc(slug) {
    if (!slug) return Promise.resolve();
    S.activeSlug = slug;
    Array.prototype.forEach.call(document.querySelectorAll('.acc-list-btn'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-slug') === slug);
    });
    return api('GET', '/api/labs/docs/' + encodeURIComponent(slug)).then(function (doc) {
      if ($('doc-slug-badge')) $('doc-slug-badge').textContent = doc.slug;
      renderMarkdownDom(doc.body_md || '', $('doc-body'));
    }).catch(function (err) {
      recordErr('doc(' + slug + '): ' + err.message);
      $('doc-body').textContent = 'Failed to load document: ' + err.message;
    });
  }

  function renderDocList() {
    var host = $('doc-list');
    host.textContent = '';
    S.docs.forEach(function (d) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'acc-list-btn' + (d.slug === S.activeSlug ? ' on' : '');
      btn.setAttribute('data-slug', d.slug);
      var b = document.createElement('b');
      b.textContent = d.title;
      var s = document.createElement('span');
      s.textContent = d.summary || d.slug;
      btn.appendChild(b);
      btn.appendChild(s);
      btn.addEventListener('click', function () { loadDoc(d.slug); });
      host.appendChild(btn);
    });
  }

  function init() {
    return api('GET', '/api/access/me').then(function (me) {
      S.authenticated = !!me.authenticated;
      S.tier = me.tier || 'guest';
      S.verified = !!me.verified;
      renderHeader();
      return api('GET', '/api/labs/docs');
    }).then(function (data) {
      S.docs = data.docs || [];
      if ($('docs-terms') && data.terms) $('docs-terms').textContent = data.terms;
      $('docs-gate-panel').hidden = true;
      $('docs-layout').hidden = false;
      var targetSlug = initialSlug;
      if (!targetSlug && S.docs.length) targetSlug = S.docs[0].slug;
      S.activeSlug = targetSlug;
      renderDocList();
      if (targetSlug) return loadDoc(targetSlug);
    }).catch(function (err) {
      recordErr('docs: ' + err.message);
      renderHeader();
      $('docs-layout').hidden = true;
      $('docs-gate-panel').hidden = false;
      if ($('docs-gate-msg')) {
        $('docs-gate-msg').hidden = false;
        $('docs-gate-msg').className = 'acc-msg err';
        $('docs-gate-msg').textContent = 'CellScope for Labs documentation is gated (tier required: labs): ' + err.message;
      }
    }).then(function () {
      S.ready = true;
    });
  }

  window.__accessDiag = function () {
    return {
      ready: S.ready,
      apiBase: S.apiBase,
      authenticated: S.authenticated,
      tier: S.tier,
      verified: S.verified,
      docCount: S.docs.length,
      activeSlug: S.activeSlug,
      errors: S.errors.slice(),
    };
  };

  init();
})();
