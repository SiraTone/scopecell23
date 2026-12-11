/* CellScope Access & Account dashboard client. Diag: window.__accessDiag() */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  function on(id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); }
  var body = document.body;
  var initialView = body.getAttribute('data-initial-view') || 'access';
  var actionToken = body.getAttribute('data-action-token') || '';
  var routeMode = body.getAttribute('data-route-mode') || 'flask';
  var verifiedNotice = false;
  var labsVerifyNotice = false;
  var unsubNotice = false;

  var qp = new URLSearchParams(window.location.search || '');
  var apiParam = qp.get('api');
  var apiBase = (apiParam !== null ? apiParam : (body.getAttribute('data-api-base') || '')).replace(/\/+$/, '');
  if (!actionToken) {
    if (qp.get('verify')) {
      initialView = 'verify';
      actionToken = qp.get('verify');
    } else if (qp.get('verify_labs')) {
      initialView = 'verify-labs';
      actionToken = qp.get('verify_labs');
    } else if (qp.get('reset')) {
      initialView = 'reset';
      actionToken = qp.get('reset');
    } else if (qp.get('unsubscribe')) {
      initialView = 'unsubscribe';
      actionToken = qp.get('unsubscribe');
    }
  }

  var S = {
    ready: false,
    offline: false,
    apiBase: apiBase,
    authenticated: false,
    tier: 'guest',
    verified: false,
    labs_renewal_due: false,
    has_admin: false,
    user: null,
    delays_h: { guest: 72, member: 72, spotter: 24, labs: 2, admin: 0 },
    models: [],
    announcements: [],
    applications: [],
    spotter_cooldown_until: null,
    newsletters: [],
    datasets: [],
    flight_early_access: null,
    archive_token: null,
    errors: [],
  };

  function routeHref(flaskPath, siteSlug) {
    if (routeMode === 'site') {
      var q = apiParam !== null ? ('?api=' + encodeURIComponent(apiParam)) : '';
      return siteSlug + q;
    }
    return flaskPath;
  }

  function recordErr(msg) {
    if (msg) S.errors.push(String(msg));
  }

  function apiUrl(path) {
    return (apiBase ? apiBase : '') + path;
  }

  function api(method, path, payload) {
    var opts = {
      method: method,
      credentials: apiBase ? 'include' : 'same-origin',
      headers: { 'X-Requested-With': 'cellscope-access' },
    };
    if (payload !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(payload);
    }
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

  function setMsg(el, text, kind) {
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = '';
      el.className = 'acc-msg';
      return;
    }
    el.hidden = false;
    el.textContent = text;
    el.className = 'acc-msg ' + (kind || '');
  }

  var resetFlow = false;

  function showAuthTab(name) {
    if (!$('form-login')) return;
    var tabs = document.querySelectorAll('[data-auth-tab]');
    Array.prototype.forEach.call(tabs, function (btn) {
      btn.classList.toggle('on', btn.getAttribute('data-auth-tab') === name);
    });
    $('form-login').hidden = name !== 'login';
    $('form-signup').hidden = name !== 'signup';
    $('form-reset-req').hidden = name !== 'reset';
    $('form-reset-confirm').hidden = name !== 'reset-confirm';
    setMsg($('auth-msg'), '');
  }

  function renderDelays() {
    var host = $('delay-bars');
    if (!host) return;
    host.textContent = '';
    var order = ['labs', 'spotter', 'member', 'guest'];
    var maxH = Math.max(72, S.delays_h.guest || 72);
    order.forEach(function (t) {
      var h = Number(S.delays_h[t] != null ? S.delays_h[t] : 72);
      var tileVal = $('tile-delay-' + t);
      if (tileVal) tileVal.textContent = h + 'h';
      var pct = Math.max(4, Math.min(100, Math.round((h / maxH) * 100)));
      var row = document.createElement('div');
      row.className = 'acc-tl-row';
      var lbl = document.createElement('span');
      lbl.className = 'mono';
      lbl.textContent = t === 'labs' ? 'CELLSCOPE LABS' : t.toUpperCase();
      var track = document.createElement('div');
      track.className = 'acc-tl-track';
      var fill = document.createElement('div');
      fill.className = 'acc-tl-fill ' + t;
      fill.style.width = pct + '%';
      track.appendChild(fill);
      var val = document.createElement('span');
      val.className = 'mono';
      val.textContent = '+' + h + 'h';
      row.appendChild(lbl);
      row.appendChild(track);
      row.appendChild(val);
      host.appendChild(row);
    });
  }

  function renderHeroCtas() {
    var ctas = $('hero-ctas');
    if (!ctas) return;
    ctas.textContent = '';
    var p = document.createElement('a');
    p.className = 'btn solid';
    var s = document.createElement('a');
    s.className = 'btn';

    if (!S.authenticated) {
      if (initialView !== 'account') {
        p.href = routeHref('/account', 'account');
        p.textContent = 'Sign up or log in';
      } else {
        p = null;
      }
      if (initialView !== 'access') {
        s.href = routeHref('/access', 'access');
        s.textContent = 'View access tiers';
      } else {
        s = null;
      }
    } else if (!S.verified) {
      p.href = '#verify-banner';
      p.textContent = 'Verify email to unlock Member';
      if (initialView !== 'access') {
        s.href = routeHref('/access', 'access');
        s.textContent = 'View access tiers';
      } else {
        s = null;
      }
    } else if (S.tier === 'admin') {
      p.href = routeHref('/admin/access', 'admin-access');
      p.textContent = 'Open Admin Queue';
      s.href = routeHref('/employee', 'employee');
      s.textContent = 'Employee Dashboard';
    } else if (S.tier === 'employee') {
      p.href = routeHref('/employee', 'employee');
      p.textContent = 'Open Employee Dashboard';
      s.href = routeHref('/account', 'account');
      s.textContent = 'Account';
    } else if (S.tier === 'labs') {
      if (S.labs_renewal_due) {
        p.href = routeHref('/apply/labs', 'apply-labs');
        p.textContent = 'Renew Labs verification';
      } else {
        p.href = routeHref('/labs/docs', 'labs-docs');
        p.textContent = 'Open Labs Docs';
      }
      s.href = routeHref('/account', 'account');
      s.textContent = 'Dataset grants';
    } else if (S.tier === 'spotter') {
      p.href = routeHref('/account', 'account');
      p.textContent = 'Open Account';
      s.href = routeHref('/apply/labs', 'apply-labs');
      s.textContent = 'Apply for Labs';
    } else {
      p.href = routeHref('/apply/spotter', 'apply-spotter');
      p.textContent = 'Apply for Storm Spotter';
      s.href = routeHref('/apply/labs', 'apply-labs');
      s.textContent = 'Apply for Labs';
    }
    if (p) ctas.appendChild(p);
    if (s) ctas.appendChild(s);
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
    var navAcc = $('nav-account');
    if (navAcc) navAcc.href = routeHref('/account', 'account');
    if (typeof window.__updateNavAuth === 'function') {
      window.__updateNavAuth({
        authenticated: S.authenticated,
        tier: S.tier,
        user: S.user,
      });
    }
  }

  function addLinkBtn(host, href, label, primary) {
    var a = document.createElement('a');
    a.href = href;
    a.className = 'btn sm' + (primary ? ' solid' : '');
    a.textContent = label;
    host.appendChild(a);
  }

  function formatAccountAge(isoStr) {
    if (!isoStr) return '-';
    var created = new Date(isoStr);
    if (isNaN(created.getTime())) return isoStr;
    var diffMs = Math.max(0, Date.now() - created.getTime());
    var days = Math.floor(diffMs / 86400000);
    var joined = isoStr.slice(0, 10);
    if (days < 1) return 'Today (joined ' + joined + ')';
    if (days === 1) return '1 day (joined ' + joined + ')';
    if (days < 30) return days + ' days (joined ' + joined + ')';
    var months = Math.floor(days / 30);
    if (months < 12) return months + (months === 1 ? ' month' : ' months') + ' (joined ' + joined + ')';
    var years = Math.floor(days / 365);
    var remMonths = Math.floor((days % 365) / 30);
    var label = years + (years === 1 ? ' year' : ' years');
    if (remMonths > 0) label += ', ' + remMonths + (remMonths === 1 ? ' month' : ' months');
    return label + ' (joined ' + joined + ')';
  }

  function detectCurrentDevice() {
    var ua = (navigator.userAgent || '').toLowerCase();
    var browser = 'Web browser';
    if (ua.indexOf('edg/') !== -1) browser = 'Edge';
    else if (ua.indexOf('chrome/') !== -1 && ua.indexOf('chromium') === -1) browser = 'Chrome';
    else if (ua.indexOf('firefox/') !== -1) browser = 'Firefox';
    else if (ua.indexOf('safari/') !== -1 && ua.indexOf('chrome/') === -1) browser = 'Safari';

    var os = 'Unknown OS';
    if (ua.indexOf('windows') !== -1) os = 'Windows';
    else if (ua.indexOf('mac os x') !== -1 || ua.indexOf('macintosh') !== -1) os = 'macOS';
    else if (ua.indexOf('android') !== -1) os = 'Android';
    else if (ua.indexOf('iphone') !== -1 || ua.indexOf('ipad') !== -1) os = 'iOS';
    else if (ua.indexOf('linux') !== -1) os = 'Linux';
    return browser + ' on ' + os;
  }

  function renderAccount() {
    var loggedIn = S.authenticated && S.user;
    var resetOnly = !!loggedIn && resetFlow;
    if ($('auth-card') && $('account-card')) {
      $('auth-card').hidden = !!loggedIn && !resetFlow;
      $('auth-tabs').hidden = resetOnly;
      $('auth-title').textContent = resetOnly ? 'Reset password' : 'Sign in or create an account';
      $('account-card').hidden = !loggedIn || resetFlow;
    }
    if (loggedIn && $('acc-email')) {
      $('acc-email').textContent = S.user.email || '-';
      $('acc-tier').textContent = S.tier;
      $('acc-raw-tier').textContent = S.user.account_tier || '-';
      $('acc-verified').textContent = S.verified ? 'yes' : 'no (verify email)';
      if ($('acc-age')) $('acc-age').textContent = formatAccountAge(S.user.created_at);
      $('acc-labs-exp').textContent = S.user.labs_expires_at
        ? (S.user.labs_expires_at + (S.labs_renewal_due ? ' (renewal available)' : ''))
        : '-';
      $('acc-flight').textContent = S.flight_early_access === null
        ? 'Member+ only'
        : (S.flight_early_access ? 'enabled' : 'disabled');
      $('btn-mint-archive').disabled = S.tier === 'guest';

      var act = $('account-actions');
      act.textContent = '';
      if (S.verified && S.tier === 'member') {
        addLinkBtn(act, routeHref('/apply/spotter', 'apply-spotter'), 'Apply: Storm Spotter', false);
        addLinkBtn(act, routeHref('/apply/labs', 'apply-labs'), 'Apply: Labs', false);
      } else if (S.verified && S.tier === 'spotter') {
        addLinkBtn(act, routeHref('/apply/labs', 'apply-labs'), 'Apply: Labs', false);
      } else if (S.verified && S.tier === 'labs') {
        addLinkBtn(act, routeHref('/labs/docs', 'labs-docs'), 'Labs Training Docs', true);
        if (S.labs_renewal_due) {
          addLinkBtn(act, routeHref('/apply/labs', 'apply-labs'), 'Renew Labs Verification', false);
        }
      } else if (S.tier === 'admin') {
        addLinkBtn(act, routeHref('/admin/access', 'admin-access'), 'Admin Review Queue', true);
        addLinkBtn(act, routeHref('/employee', 'employee'), 'Employee Dashboard', false);
        addLinkBtn(act, routeHref('/labs/docs', 'labs-docs'), 'Labs Docs', false);
      } else if (S.verified && S.tier === 'employee') {
        addLinkBtn(act, routeHref('/employee', 'employee'), 'Employee Dashboard', true);
      }
    }

    var showVerifyBanner = verifiedNotice || (initialView === 'verify' && !loggedIn) || (loggedIn && !S.verified);
    $('verify-banner').hidden = !showVerifyBanner;
    if (loggedIn && !S.verified) {
      $('verify-badge').className = 'acc-badge warn';
      $('verify-badge').textContent = 'UNVERIFIED';
      $('verify-status-text').textContent = 'Your email is not verified yet. Active tier remains guest until verified.';
    }

    var hasPendingLabsLoop = S.applications.some(function (a) {
      return a.track === 'labs' && a.status === 'pending' && a.answers && a.answers.eligible_domain;
    });
    $('verify-labs-banner').hidden = !(labsVerifyNotice || initialView === 'verify-labs' || hasPendingLabsLoop);
    $('unsub-banner').hidden = !(unsubNotice || initialView === 'unsubscribe');
  }

  function renderDevices() {
    var card = $('devices-card');
    var list = $('devices-list');
    if (!card || !list) return;
    var show = S.authenticated && S.user;
    card.hidden = !show;
    if (!show) return;

    list.textContent = '';
    var row = document.createElement('div');
    row.className = 'acc-device-row';

    var info = document.createElement('div');
    var title = document.createElement('div');
    title.className = 'acc-device-title';
    title.textContent = detectCurrentDevice();
    var badge = document.createElement('span');
    badge.className = 'acc-badge ok';
    badge.textContent = 'CURRENT DEVICE';
    title.appendChild(document.createTextNode(' '));
    title.appendChild(badge);

    var meta = document.createElement('div');
    meta.className = 'acc-device-meta';
    meta.textContent = 'HttpOnly session cookie · Signed in as ' + (S.user.email || 'user');

    info.appendChild(title);
    info.appendChild(meta);

    var outBtn = document.createElement('button');
    outBtn.type = 'button';
    outBtn.className = 'btn sm';
    outBtn.textContent = 'Log out';
    outBtn.onclick = function () {
      var logoutBtn = $('btn-logout');
      if (logoutBtn) logoutBtn.click();
    };

    row.appendChild(info);
    row.appendChild(outBtn);
    list.appendChild(row);
  }

  function renderRankHistory() {
    var card = $('rank-history-card');
    var list = $('rank-history-list');
    if (!card || !list) return;
    var show = S.authenticated && S.user;
    card.hidden = !show;
    if (!show) return;

    list.textContent = '';
    var events = [];
    if (S.user.created_at) {
      events.push({
        tier: 'guest',
        title: 'Account created',
        badge: 'GUEST',
        date: S.user.created_at.slice(0, 10),
        note: 'Registered ' + (S.user.email || ''),
      });
    }
    if (S.verified) {
      events.push({
        tier: 'member',
        title: 'Email verified',
        badge: 'MEMBER',
        date: (S.user.created_at || '').slice(0, 10) || 'Verified',
        note: 'Member tier unlocked (72h CS-TOR routing + Flight early access).',
      });
    }
    S.applications.forEach(function (a) {
      var trackName = a.track === 'labs' ? 'CellScope for Labs' : 'Storm Spotter';
      var tierKey = a.track === 'labs' ? 'labs' : 'spotter';
      var note = a.reviewer_note ? ('Reviewer note: ' + a.reviewer_note) : '';
      events.push({
        tier: a.status === 'approved' ? tierKey : 'guest',
        title: trackName + ' application (' + a.status + ')',
        badge: a.status.toUpperCase(),
        date: (a.decided_at || a.created_at || '').slice(0, 10),
        note: note || ('Submitted #' + a.id),
      });
    });
    if (S.user.labs_verified_at) {
      events.push({
        tier: 'labs',
        title: 'Labs institutional verification',
        badge: 'LABS',
        date: S.user.labs_verified_at.slice(0, 10),
        note: S.user.labs_expires_at ? ('Valid until ' + S.user.labs_expires_at.slice(0, 10)) : '',
      });
    }
    events.push({
      tier: S.tier,
      title: 'Current effective rank',
      badge: S.tier.toUpperCase(),
      date: 'Active now',
      note: 'Server-enforced tier for CS-TOR routing and gated endpoints.',
    });

    events.forEach(function (ev) {
      var item = document.createElement('div');
      item.className = 'acc-rank-item';

      var dot = document.createElement('span');
      dot.className = 'acc-rank-dot tier-' + ev.tier;

      var body = document.createElement('div');
      body.className = 'acc-rank-body';

      var top = document.createElement('div');
      top.className = 'acc-rank-top';
      var ttl = document.createElement('strong');
      ttl.textContent = ev.title;
      var b = document.createElement('span');
      b.className = 'acc-badge tier-' + ev.tier;
      b.textContent = ev.badge;
      var dt = document.createElement('span');
      dt.className = 'mono';
      dt.textContent = ev.date;
      top.appendChild(ttl);
      top.appendChild(b);
      top.appendChild(dt);
      body.appendChild(top);

      if (ev.note) {
        var n = document.createElement('div');
        n.className = 'acc-dim';
        n.textContent = ev.note;
        body.appendChild(n);
      }

      item.appendChild(dot);
      item.appendChild(body);
      list.appendChild(item);
    });
  }

  function renderApplications() {
    var card = $('applications-card');
    if (!card) return;
    var show = S.authenticated && S.verified;
    card.hidden = !show;
    if (!show) return;

    var links = $('app-apply-links');
    links.textContent = '';
    if (S.tier === 'member') {
      addLinkBtn(links, routeHref('/apply/spotter', 'apply-spotter'), 'Apply Spotter', false);
      addLinkBtn(links, routeHref('/apply/labs', 'apply-labs'), 'Apply Labs', false);
    } else if (S.tier === 'spotter') {
      addLinkBtn(links, routeHref('/apply/labs', 'apply-labs'), 'Apply Labs', false);
    } else if (S.tier === 'labs' && S.labs_renewal_due) {
      addLinkBtn(links, routeHref('/apply/labs', 'apply-labs'), 'Renew Labs', false);
    }

    var cdNote = $('app-cooldown-note');
    if (S.spotter_cooldown_until) {
      setMsg(cdNote, 'Spotter re-application cooldown active until ' + S.spotter_cooldown_until, '');
    } else {
      setMsg(cdNote, '');
    }

    var tbody = $('app-body');
    tbody.textContent = '';
    if (!$('app-empty')) return; $('app-empty').hidden = S.applications.length > 0;
    $('app-tbl').hidden = S.applications.length === 0;
    S.applications.forEach(function (a) {
      var tr = document.createElement('tr');
      var c1 = document.createElement('td'); c1.className = 'nowrap'; c1.textContent = '#' + a.id;
      var c2 = document.createElement('td'); c2.className = 'hl'; c2.textContent = a.track.toUpperCase();
      var c3 = document.createElement('td');
      var b = document.createElement('span');
      b.className = 'acc-badge ' + (a.status === 'approved' ? 'ok' : (a.status === 'denied' ? 'tier-admin' : (a.status === 'pre_verified' ? 'tier-labs' : 'warn')));
      b.textContent = a.status;
      c3.appendChild(b);
      var c4 = document.createElement('td'); c4.className = 'nowrap'; c4.textContent = a.created_at;
      var c5 = document.createElement('td'); c5.textContent = a.reviewer_note || '-';
      tr.appendChild(c1); tr.appendChild(c2); tr.appendChild(c3); tr.appendChild(c4); tr.appendChild(c5);
      tbody.appendChild(tr);
    });
  }

  function renderNewsletters() {
    var card = $('newsletters-card');
    if (!card) return;
    var show = S.authenticated && S.verified;
    card.hidden = !show;
    if (!show) return;
    var byName = {};
    S.newsletters.forEach(function (item) { byName[item.list] = !!item.subscribed; });
    if (!$('nl-member')) return; $('nl-member').checked = !!byName.member;
    var showLab = S.tier === 'labs' || S.tier === 'admin';
    $('nl-lab-wrap').hidden = !showLab;
    $('nl-lab').checked = showLab ? !!byName.lab : false;
  }

  function downloadDataset(dsId) {
    setMsg($('ds-msg'), '');
    fetch(apiUrl('/api/labs/datasets/' + encodeURIComponent(dsId) + '/download'), {
      credentials: apiBase ? 'include' : 'same-origin',
    }).then(function (resp) {
      if (!resp.ok) {
        return resp.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(j.error || ('HTTP ' + resp.status));
        });
      }
      var cd = resp.headers.get('Content-Disposition') || '';
      var m = cd.match(/filename="([^"]+)"/);
      var fname = m ? m[1] : (dsId + '.json');
      return resp.blob().then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        setMsg($('ds-msg'), 'Downloaded ' + fname + ' (logged to dataset_downloads).', 'ok');
      });
    }).catch(function (e) {
      recordErr(e.message);
      setMsg($('ds-msg'), e.message, 'err');
    });
  }

  function renderDatasets() {
    var card = $('datasets-card');
    if (!card) return;
    var show = S.tier === 'labs' || S.tier === 'admin';
    card.hidden = !show;
    if (!show) return;

    var tbody = $('ds-body');
    var sel = $('ds-select');
    tbody.textContent = '';
    sel.textContent = '';

    S.datasets.forEach(function (ds) {
      var tr = document.createElement('tr');
      var c1 = document.createElement('td');
      var b = document.createElement('b'); b.textContent = ds.name;
      var sub = document.createElement('div'); sub.className = 'acc-dim'; sub.textContent = ds.description;
      c1.appendChild(b); c1.appendChild(sub);
      var c2 = document.createElement('td'); c2.className = 'nowrap'; c2.textContent = ds.size_hint;
      var c3 = document.createElement('td');
      if (ds.granted) {
        c3.className = 'y';
        c3.textContent = 'granted';
      } else if (ds.request) {
        c3.className = 'hl';
        c3.textContent = ds.request.status;
      } else {
        c3.className = 'n';
        c3.textContent = 'not requested';
      }
      var c4 = document.createElement('td');
      if (ds.granted) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn solid sm';
        btn.textContent = 'Download';
        btn.setAttribute('data-ds-download', ds.id);
        btn.onclick = function () { downloadDataset(ds.id); };
        c4.appendChild(btn);
      } else {
        c4.className = 'acc-dim';
        c4.textContent = '-';
      }
      tr.appendChild(c1); tr.appendChild(c2); tr.appendChild(c3); tr.appendChild(c4);
      tbody.appendChild(tr);

      if (!ds.granted && (!ds.request || ds.request.status !== 'pending')) {
        var opt = document.createElement('option');
        opt.value = ds.id;
        opt.textContent = ds.name + ' (' + ds.size_hint + ')';
        sel.appendChild(opt);
      }
    });
    if (!$('form-ds-req')) return; $('form-ds-req').hidden = sel.options.length === 0;
  }

  function loadModelDetail(modelId) {
    var box = $('model-detail');
    box.hidden = false;
    box.textContent = 'Loading ' + modelId + '...';
    return api('GET', '/api/cstor/models/' + encodeURIComponent(modelId)).then(function (j) {
      var runs = (j.runs || []).map(function (r) {
        return r.date + '/' + r.cycle + ' (' + (r.files || []).length + ' files)';
      });
      box.textContent = j.name + ' | routed ' + j.routed_at + ' | runs: ' + (runs.length ? runs.join(', ') : 'none on disk');
    }).catch(function (e) {
      box.textContent = 'Error: ' + e.message;
    });
  }

  function renderModels() {
    var tbody = $('models-body');
    tbody.textContent = '';
    if (!$('models-empty')) return; $('models-empty').hidden = S.models.length > 0;
    $('models-tbl').hidden = S.models.length === 0;
    S.models.forEach(function (m) {
      var tr = document.createElement('tr');
      var tdName = document.createElement('td');
      var b = document.createElement('b');
      b.textContent = m.name;
      tdName.appendChild(b);
      if (m.requires_archive_token) {
        var tag = document.createElement('div');
        tag.className = 'mono';
        tag.style.fontSize = '0.7rem';
        tag.textContent = 'Archive token required';
        tdName.appendChild(tag);
      }
      var tdRouted = document.createElement('td');
      tdRouted.className = 'nowrap';
      tdRouted.textContent = m.routed_at;
      var tdVis = document.createElement('td');
      tdVis.className = 'nowrap';
      tdVis.textContent = m.visible_at;
      var tdAct = document.createElement('td');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn sm';
      btn.textContent = 'Inspect';
      btn.onclick = function () { loadModelDetail(m.id); };
      tdAct.appendChild(btn);

      tr.appendChild(tdName);
      tr.appendChild(tdRouted);
      tr.appendChild(tdVis);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  }

  function renderAnnouncements() {
    var host = $('ann-list');
    host.textContent = '';
    if (!$('ann-empty')) return; $('ann-empty').hidden = S.announcements.length > 0;
    S.announcements.forEach(function (a) {
      var box = document.createElement('div');
      box.className = 'acc-msg';
      box.style.marginTop = '0';
      box.style.marginBottom = '10px';
      var title = document.createElement('b');
      title.textContent = a.title;
      var meta = document.createElement('div');
      meta.className = 'mono';
      meta.style.margin = '2px 0 4px';
      meta.textContent = 'Announced ' + a.announced_at;
      var bodyEl = document.createElement('div');
      bodyEl.textContent = a.body_md;
      box.appendChild(title);
      box.appendChild(meta);
      box.appendChild(bodyEl);
      host.appendChild(box);
    });
  }

  function turnstileToken() {
    if (window.__accessTurnstileToken) return String(window.__accessTurnstileToken);
    var inp = document.querySelector('input[name="cf-turnstile-response"]');
    return inp ? inp.value : '';
  }

  function refreshAll() {
    S.ready = false;
    return Promise.all([
      api('GET', '/api/access/me'),
      api('GET', '/api/cstor/models'),
      api('GET', '/api/cstor/announcements'),
    ]).then(function (res) {
      var me = res[0];
      var mod = res[1];
      var ann = res[2];
      S.offline = false;
      S.authenticated = !!me.authenticated;
      S.tier = me.tier || 'guest';
      S.verified = !!me.verified;
      S.labs_renewal_due = !!me.labs_renewal_due;
      S.has_admin = !!me.has_admin;
      S.user = me.user || null;
      S.delays_h = me.delays_h || S.delays_h;
      S.models = mod.models || [];
      S.announcements = ann.announcements || [];
      S.flight_early_access = (me.features && typeof me.features.flight_early_access === 'boolean')
        ? me.features.flight_early_access
        : null;

      var extras = [];
      if (S.authenticated && S.verified) {
        extras.push(api('GET', '/api/access/applications/me').then(function (j) {
          S.applications = j.applications || [];
          S.spotter_cooldown_until = j.spotter_cooldown_until || null;
        }));
        extras.push(api('GET', '/api/access/newsletters').then(function (j) {
          S.newsletters = j.lists || [];
        }));
        if (S.tier === 'labs' || S.tier === 'admin') {
          extras.push(api('GET', '/api/labs/datasets').then(function (j) {
            S.datasets = j.datasets || [];
          }));
        } else {
          S.datasets = [];
        }
      } else {
        S.applications = [];
        S.spotter_cooldown_until = null;
        S.newsletters = [];
        S.datasets = [];
      }

      return Promise.all(extras).then(function () {
        setMsg($('api-offline-note'), '');
        renderHeader();
        renderHeroCtas();
        renderAccount();
        renderDevices();
        renderRankHistory();
        renderApplications();
        renderNewsletters();
        renderDatasets();
        renderDelays();
        renderModels();
        renderAnnouncements();
        S.ready = true;
        return S;
      });
    }).catch(function (e) {
      S.offline = true;
      recordErr(e.message);
      setMsg(
        $('api-offline-note'),
        'Account backend is unreachable right now (' + e.message + '). Showing public tier documentation.',
        ''
      );
      renderHeader();
      renderHeroCtas();
      renderAccount();
      renderDevices();
      renderRankHistory();
      renderApplications();
      renderNewsletters();
      renderDatasets();
      renderDelays();
      renderModels();
      renderAnnouncements();
      S.ready = true;
    });
  }

  function verifyTokenSubmit(tok) {
    setMsg($('verify-msg'), '');
    return api('POST', '/api/access/verify-email', { token: tok }).then(function (j) {
      verifiedNotice = true;
      $('verify-badge').className = 'acc-badge ok';
      $('verify-badge').textContent = 'VERIFIED';
      $('verify-status-text').textContent = 'Email verified. Active tier is now ' + j.tier + '.';
      setMsg($('verify-msg'), 'Email verified. Active tier: ' + j.tier, 'ok');
      return refreshAll();
    }).catch(function (e) {
      verifiedNotice = true;
      recordErr(e.message);
      setMsg($('verify-msg'), e.message, 'err');
    });
  }

  function verifyLabsSubmit(tok) {
    setMsg($('verify-labs-msg'), '');
    return api('POST', '/api/access/labs/verify-email', { token: tok }).then(function (j) {
      labsVerifyNotice = true;
      $('verify-labs-badge').className = 'acc-badge tier-labs';
      $('verify-labs-badge').textContent = 'PRE-VERIFIED';
      $('verify-labs-text').textContent = 'Institutional domain confirmed. Labs application #' + j.application.id + ' moved to pre_verified queue.';
      setMsg($('verify-labs-msg'), 'Institutional email verified. Application status: ' + j.application.status, 'ok');
      return refreshAll();
    }).catch(function (e) {
      labsVerifyNotice = true;
      recordErr(e.message);
      setMsg($('verify-labs-msg'), e.message, 'err');
    });
  }

  function unsubscribeSubmit(tok) {
    return api('POST', '/api/access/newsletters/unsubscribe', { token: tok }).then(function (j) {
      unsubNotice = true;
      $('unsub-badge').className = 'acc-badge ok';
      $('unsub-badge').textContent = 'UNSUBSCRIBED';
      setMsg($('unsub-msg'), 'Unsubscribed from the ' + j.list + ' newsletter.', 'ok');
      return refreshAll();
    }).catch(function (e) {
      unsubNotice = true;
      recordErr(e.message);
      setMsg($('unsub-msg'), e.message, 'err');
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-auth-tab]'), function (btn) {
    btn.addEventListener('click', function () {
      showAuthTab(btn.getAttribute('data-auth-tab'));
    });
  });

  on('form-login', 'submit', function (e) {
    e.preventDefault();
    verifiedNotice = false;
    labsVerifyNotice = false;
    unsubNotice = false;
    initialView = 'access';
    setMsg($('auth-msg'), '');
    api('POST', '/api/access/login', {
      email: $('login-email').value,
      password: $('login-pw').value,
    }).then(function () {
      $('login-pw').value = '';
      return refreshAll();
    }).catch(function (err) {
      recordErr(err.message);
      setMsg($('auth-msg'), err.message, 'err');
    });
  });

  on('form-signup', 'submit', function (e) {
    e.preventDefault();
    setMsg($('auth-msg'), '');
    api('POST', '/api/access/signup', {
      email: $('signup-email').value,
      password: $('signup-pw').value,
      invite_code: $('signup-invite').value,
      turnstile_token: turnstileToken(),
    }).then(function (j) {
      $('signup-pw').value = '';
      setMsg($('auth-msg'), j.message || 'Account created.', 'ok');
      return refreshAll();
    }).catch(function (err) {
      recordErr(err.message);
      setMsg($('auth-msg'), err.message, 'err');
    });
  });

  on('form-reset-req', 'submit', function (e) {
    e.preventDefault();
    setMsg($('auth-msg'), '');
    api('POST', '/api/access/password-reset/request', {
      email: $('reset-req-email').value,
    }).then(function (j) {
      setMsg($('auth-msg'), j.message || 'Reset link sent.', 'ok');
      showAuthTab('reset-confirm');
    }).catch(function (err) {
      recordErr(err.message);
      setMsg($('auth-msg'), err.message, 'err');
    });
  });

  on('form-reset-confirm', 'submit', function (e) {
    e.preventDefault();
    setMsg($('auth-msg'), '');
    api('POST', '/api/access/password-reset/confirm', {
      token: $('reset-token').value,
      password: $('reset-pw').value,
    }).then(function (j) {
      $('reset-pw').value = '';
      var wasLoggedIn = S.authenticated && S.user;
      resetFlow = false;
      showAuthTab('login');
      setMsg($('auth-msg'), j.message || 'Password updated.', 'ok');
      if (wasLoggedIn) setMsg($('account-msg'), j.message || 'Password updated.', 'ok');
      return refreshAll();
    }).catch(function (err) {
      recordErr(err.message);
      setMsg($('auth-msg'), err.message, 'err');
    });
  });

  on('btn-reset-pw', 'click', function () {
    setMsg($('account-msg'), '');
    api('POST', '/api/access/password-reset/request', {
      email: S.user.email,
    }).then(function (j) {
      resetFlow = true;
      showAuthTab('reset-confirm');
      renderAccount();
      setMsg($('auth-msg'), j.message || 'Reset link sent. Paste the token from your email.', 'ok');
    }).catch(function (err) {
      recordErr(err.message);
      setMsg($('account-msg'), err.message, 'err');
    });
  });

  on('btn-logout', 'click', function () {
    resetFlow = false;
    verifiedNotice = false;
    labsVerifyNotice = false;
    unsubNotice = false;
    initialView = 'access';
    S.archive_token = null;
    $('archive-token-box').hidden = true;
    api('POST', '/api/access/logout').then(refreshAll).catch(function (err) {
      recordErr(err.message);
    });
  });

  on('btn-verify-submit', 'click', function () {
    verifyTokenSubmit($('manual-verify-token').value);
  });

  on('btn-resend-verify', 'click', function () {
    api('POST', '/api/access/resend-verification', {}).then(function (j) {
      setMsg($('verify-msg'), j.message || 'Verification email sent.', 'ok');
    }).catch(function (err) {
      recordErr(err.message);
      setMsg($('verify-msg'), err.message, 'err');
    });
  });

  on('btn-labs-verify-submit', 'click', function () {
    verifyLabsSubmit($('labs-verify-token').value);
  });

  on('btn-mint-archive', 'click', function () {
    var box = $('archive-token-box');
    api('POST', '/api/access/archive-token', {}).then(function (j) {
      S.archive_token = j.token;
      box.hidden = false;
      box.textContent = 'Tier: ' + j.tier + ' | Token: ' + j.token;
    }).catch(function (err) {
      recordErr(err.message);
      box.hidden = false;
      box.textContent = 'Error: ' + err.message;
    });
  });

  on('btn-nl-save', 'click', function () {
    var payload = { member: $('nl-member').checked };
    if (S.tier === 'labs' || S.tier === 'admin') {
      payload.lab = $('nl-lab').checked;
    }
    api('POST', '/api/access/newsletters', { lists: payload }).then(function (j) {
      S.newsletters = j.lists || [];
      setMsg($('nl-msg'), 'Newsletter preferences saved.', 'ok');
    }).catch(function (err) {
      recordErr(err.message);
      setMsg($('nl-msg'), err.message, 'err');
    });
  });

  on('form-ds-req', 'submit', function (e) {
    e.preventDefault();
    setMsg($('ds-msg'), '');
    api('POST', '/api/labs/datasets/request', {
      dataset: $('ds-select').value,
      reason: $('ds-reason').value,
    }).then(function () {
      $('ds-reason').value = '';
      setMsg($('ds-msg'), 'Dataset request submitted for admin approval.', 'ok');
      return refreshAll();
    }).catch(function (err) {
      recordErr(err.message);
      setMsg($('ds-msg'), err.message, 'err');
    });
  });

  on('btn-refresh', 'click', function () {
    refreshAll();
  });

  window.__accessDiag = function () {
    return {
      ready: S.ready,
      offline: S.offline,
      apiBase: S.apiBase,
      authenticated: S.authenticated,
      tier: S.tier,
      verified: S.verified,
      labs_renewal_due: S.labs_renewal_due,
      models: S.models.map(function (m) { return m.id; }),
      announcements: S.announcements.map(function (a) { return a.slug; }),
      applications: S.applications.map(function (a) { return { id: a.id, track: a.track, status: a.status }; }),
      newsletters: S.newsletters.slice(),
      datasets: S.datasets.map(function (d) { return { id: d.id, granted: d.granted }; }),
      flight_early_access: S.flight_early_access,
      archive_token: S.archive_token ? true : false,
      errors: S.errors.slice(),
    };
  };

  if (initialView === 'reset' && actionToken) {
    if ($('reset-token')) $('reset-token').value = actionToken;
    resetFlow = true;
    showAuthTab('reset-confirm');
  } else if (initialView === 'verify' && actionToken) {
    $('manual-verify-token').value = actionToken;
    refreshAll().then(function () {
      if (!S.offline) return verifyTokenSubmit(actionToken);
      return S;
    });
    return;
  } else if (initialView === 'verify-labs' && actionToken) {
    $('labs-verify-token').value = actionToken;
    refreshAll().then(function () {
      if (!S.offline) return verifyLabsSubmit(actionToken);
      return S;
    });
    return;
  } else if (initialView === 'unsubscribe' && actionToken) {
    refreshAll().then(function () {
      if (!S.offline) return unsubscribeSubmit(actionToken);
      return S;
    });
    return;
  }

  refreshAll();
})();
