/* CellScope employee dashboard. The server enforces all access; this is presentation only.
 * Security notes: API base is fixed (no ?api= override); all dynamic content is inserted with
 * textContent (never innerHTML); links are re-validated before becoming anchors. */
(function () {
  'use strict';
  if (window.top !== window.self) { document.documentElement.hidden = true; return; } // anti-clickjacking

  var API = 'https://access.cellscope.live';
  var EP = '/api/access/employee';
  var $ = function (id) { return document.getElementById(id); };
  var S = { tier: 'guest', admin: false, days: 30, employees: [], openId: null, perms: [], name: null, thread: null, lastSeq: 0, poll: null, catalog: {}, blobs: [] };

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function show(el, on) { if (el) el.hidden = !on; }
  function msg(el, text, kind) {
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
    el.className = 'acc-msg ' + (kind || '');
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function utc(ts) { return ts ? ts.replace('T', ' ').replace('Z', ' UTC') : ''; }
  function bytes(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function safeUrl(u) {
    try { var p = new URL(u); return (p.protocol === 'https:' || p.protocol === 'http:') && !p.username && !p.password ? p.href : null; }
    catch (e) { return null; }
  }

  function api(method, path, payload, raw) {
    var opts = { method: method, credentials: 'include', headers: { 'X-Requested-With': 'cellscope-access' } };
    if (payload instanceof FormData) opts.body = payload;
    else if (payload !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(payload); }
    return fetch(API + path, opts).then(function (r) {
      if (raw && r.ok) return r;
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.error || ('HTTP ' + r.status)); e.status = r.status; throw e; }
        return d;
      });
    });
  }

  /* ---------- gate ---------- */
  function gate(title, text) {
    $('emp-gate-title').textContent = title;
    $('emp-gate-msg').textContent = text;
    show($('emp-gate'), true);
    show($('emp-content'), false);
  }

  function boot() {
    show($('emp-root'), true);
    api('GET', '/api/access/me').then(function (me) {
      S.tier = me.tier || 'guest';
      $('emp-tier').className = 'acc-badge tier-' + S.tier;
      $('emp-tier').textContent = S.tier.toUpperCase();
      $('emp-who').textContent = me.user ? me.user.email : '-';
      if (!me.authenticated) return gate('Sign in required', 'Sign in with your employee account to continue.');
      if (!(me.features && me.features.employee_dashboard)) {
        return gate('Employees only', 'This area is restricted to CellScope staff. Ask an admin to grant the employee role.');
      }
      S.admin = S.tier === 'admin';
      show($('emp-content'), true);
      show($('admin-share-panel'), S.admin);
      show($('tab-team'), S.admin);
      api('GET', EP + '/me').then(function (m) {
        S.perms = m.perms || []; S.name = m.display_name;
        show($('tab-analytics'), S.perms.length > 0);
        show($('name-panel'), !S.name);
      }).catch(function () {});
      loadShares(); loadPeople(); loadThreads();
      if (S.admin) { loadDirectory(); loadTeam(); }
    }).catch(function (e) {
      gate('Unavailable', 'Could not reach the account service (' + e.message + ').');
    });
  }

  /* ---------- tabs ---------- */
  var TABS = ['messages', 'shares', 'analytics', 'team'];
  function setTab(name) {
    TABS.forEach(function (t) {
      $('tab-' + t).classList.toggle('on', t === name);
      $('tab-' + t).setAttribute('aria-selected', String(t === name));
      show($('pane-' + t), t === name);
    });
    if (name === 'analytics') loadAnalytics();
    if (name === 'team') loadTeam();
    if (name === 'messages') { loadThreads(); startPoll(); } else stopPoll();
  }

  /* ---------- shares ---------- */
  function loadShares() {
    msg($('shares-msg'), '');
    api('GET', EP + '/shares').then(function (d) {
      var list = $('shares-list');
      clear(list);
      show($('shares-empty'), !d.shares.length);
      d.shares.forEach(function (s) { list.appendChild(shareRow(s)); });
    }).catch(function (e) { msg($('shares-msg'), e.message, 'err'); });
  }

  function shareRow(s) {
    var row = h('div', 'emp-item');
    row.appendChild(h('span', 'emp-kind ' + s.kind, s.kind));
    var g = h('div', 'grow');
    g.appendChild(h('div', 't', s.title));
    var sub = utc(s.created_at);
    if (s.kind === 'file') sub += ' · ' + (s.filename || 'file') + ' · ' + bytes(s.size);
    if (s.expires_at) sub += ' · expires ' + utc(s.expires_at);
    if (S.admin) sub += ' · ' + (s.audience === 'all' ? 'all employees' : (s.recipients || []).length + ' selected');
    g.appendChild(h('div', 'mono acc-dim', sub));
    row.appendChild(g);
    var open = h('button', 'btn sm', 'Open'); open.type = 'button';
    open.addEventListener('click', function () { openShare(s.id); });
    row.appendChild(open);
    if (S.admin) {
      var del = h('button', 'btn sm', 'Delete'); del.type = 'button';
      del.addEventListener('click', function () {
        if (!window.confirm('Permanently delete "' + s.title + '"? This cannot be undone.')) return;
        api('DELETE', EP + '/shares/' + encodeURIComponent(s.id), undefined).then(function () {
          if (S.openId === s.id) show($('share-detail'), false);
          loadShares();
        }).catch(function (e) { msg($('shares-msg'), e.message, 'err'); });
      });
      row.appendChild(del);
    }
    return row;
  }

  function download(id, name) {
    api('GET', EP + '/shares/' + encodeURIComponent(id) + '/file', undefined, true).then(function (r) {
      return r.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name || 'file';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }).catch(function (e) { msg($('shares-msg'), e.message, 'err'); });
  }

  function openShare(id) {
    api('GET', EP + '/shares/' + encodeURIComponent(id)).then(function (d) {
      var s = d.share; S.openId = s.id;
      $('sd-title').textContent = s.title;
      $('sd-meta').textContent = s.kind.toUpperCase() + ' · shared ' + utc(s.created_at) + (s.expires_at ? ' · expires ' + utc(s.expires_at) : '');
      var body = $('sd-body'); clear(body);
      if (s.kind === 'note') body.appendChild(h('pre', '', s.body));
      else if (s.kind === 'link') {
        var href = safeUrl(s.url);
        body.appendChild(h('pre', '', s.url));
        if (href) {
          var a = h('a', 'btn solid sm', 'Open link in new tab');
          a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
          body.appendChild(a);
        } else body.appendChild(h('p', 'acc-msg err', 'This link is not a safe http(s) URL and was not made clickable.'));
      } else {
        body.appendChild(h('p', '', (s.filename || 'file') + ' (' + bytes(s.size) + ')'));
        var b = h('button', 'btn solid sm', 'Download'); b.type = 'button';
        b.addEventListener('click', function () { download(s.id, s.filename); });
        body.appendChild(b);
      }
      var reads = $('sd-reads'); clear(reads); show(reads, false);
      if (S.admin) {
        var rb = h('button', 'btn sm', 'Who opened this?'); rb.type = 'button';
        rb.addEventListener('click', function () { loadReads(s.id); });
        body.appendChild(document.createTextNode(' ')); body.appendChild(rb);
      }
      show($('share-detail'), true);
      $('share-detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }).catch(function (e) { msg($('shares-msg'), e.message, 'err'); });
  }

  function loadReads(id) {
    api('GET', EP + '/shares/' + encodeURIComponent(id) + '/reads').then(function (d) {
      var box = $('sd-reads'); clear(box); show(box, true);
      box.appendChild(h('div', 'mono', 'Access log'));
      if (!d.reads.length) box.appendChild(h('div', 'acc-dim', 'Not opened yet.'));
      d.reads.forEach(function (r) { box.appendChild(h('div', '', utc(r.at) + ' · ' + (r.email || 'deleted user') + ' · ' + r.action.replace('share_', ''))); });
    }).catch(function (e) { msg($('shares-msg'), e.message, 'err'); });
  }

  /* ---------- admin: create share ---------- */
  function loadDirectory() {
    api('GET', EP + '/directory').then(function (d) {
      S.employees = d.employees;
      var box = $('sf-rcpt'); clear(box);
      d.employees.forEach(function (u) {
        var l = h('label'); var c = document.createElement('input');
        c.type = 'checkbox'; c.value = String(u.id);
        l.appendChild(c); l.appendChild(document.createTextNode(' ' + u.email + (u.tier === 'admin' ? ' (admin)' : '')));
        box.appendChild(l);
      });
    }).catch(function () {});
  }

  function syncForm() {
    var k = $('sf-kind').value;
    show($('sf-note-wrap'), k === 'note'); show($('sf-link-wrap'), k === 'link'); show($('sf-file-wrap'), k === 'file');
    show($('sf-rcpt-wrap'), $('sf-audience').value === 'selected');
  }

  function submitShare(ev) {
    ev.preventDefault();
    var kind = $('sf-kind').value, aud = $('sf-audience').value;
    var rc = Array.prototype.map.call($('sf-rcpt').querySelectorAll('input:checked'), function (c) { return parseInt(c.value, 10); });
    if (aud === 'selected' && !rc.length) return msg($('sf-msg'), 'Choose at least one recipient.', 'err');
    var exp = $('sf-expires').value.trim();
    var payload;
    if (kind === 'file') {
      var f = $('sf-file').files[0];
      if (!f) return msg($('sf-msg'), 'Choose a file.', 'err');
      if (f.size > 8 * 1024 * 1024) return msg($('sf-msg'), 'File exceeds 8 MB.', 'err');
      payload = new FormData();
      payload.append('title', $('sf-title').value); payload.append('audience', aud);
      payload.append('recipients', rc.join(',')); if (exp) payload.append('expires_in_days', exp);
      payload.append('file', f);
    } else {
      payload = { kind: kind, title: $('sf-title').value, audience: aud, recipients: rc, expires_in_days: exp || null };
      if (kind === 'note') payload.body = $('sf-body').value; else payload.url = $('sf-url').value.trim();
    }
    $('sf-submit').disabled = true;
    api('POST', EP + '/shares', payload).then(function () {
      msg($('sf-msg'), 'Encrypted and shared.', 'ok');
      $('share-form').reset(); syncForm(); loadShares();
    }).catch(function (e) { msg($('sf-msg'), e.message, 'err'); })
      .then(function () { $('sf-submit').disabled = false; });
  }

  /* ---------- analytics ---------- */
  var NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) {
    var el = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }

  function barChart(host, rows, cls, label) {
    clear(host);
    var W = 720, H = 190, L = 38, B = 22, T = 8, n = rows.length;
    var max = Math.max(1, Math.max.apply(null, rows.map(function (r) { return r.v; })));
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': label });
    [0, 0.5, 1].forEach(function (f) {
      var y = T + (H - T - B) * (1 - f);
      s.appendChild(svg('line', { x1: L, x2: W, y1: y, y2: y, class: 'grid' }));
      var t = svg('text', { x: L - 6, y: y + 4, 'text-anchor': 'end', class: 'axis' }); t.textContent = fmt(Math.round(max * f)); s.appendChild(t);
    });
    var bw = (W - L) / n;
    var tip = h('div', 'emp-tip'); tip.hidden = true;
    rows.forEach(function (r, i) {
      var bh = (H - T - B) * (r.v / max), x = L + i * bw;
      if (r.v) s.appendChild(svg('rect', { x: x + 1, y: H - B - bh, width: Math.max(1, bw - 2), height: bh, class: 'bar ' + (cls || '') }));
      var hit = svg('rect', { x: x, y: T, width: bw, height: H - T - B, class: 'hit' });
      hit.addEventListener('mouseenter', function () {
        tip.textContent = r.day + ' · ' + r.tip; tip.hidden = false;
        tip.style.left = Math.min(Math.max(0, (x / W) * host.clientWidth - 40), host.clientWidth - 150) + 'px'; tip.style.top = '0px';
      });
      hit.addEventListener('mouseleave', function () { tip.hidden = true; });
      s.appendChild(hit);
    });
    [0, Math.floor((n - 1) / 2), n - 1].forEach(function (i, j) {
      var t = svg('text', { x: L + i * bw + bw / 2, y: H - 6, 'text-anchor': j === 0 ? 'start' : j === 2 ? 'end' : 'middle', class: 'axis' });
      t.textContent = rows[i].day.slice(5); s.appendChild(t);
    });
    host.appendChild(s); host.appendChild(tip);
  }

  function rank(host, items, unit) {
    clear(host);
    if (!items.length) return host.appendChild(h('div', 'acc-dim', 'No data yet.'));
    var max = items[0].views || 1;
    items.forEach(function (it) {
      var r = h('div', 'emp-rank');
      r.appendChild(h('span', 'k', it.k)); r.appendChild(h('span', 'v', fmt(it.views)));
      var tr = h('div', 'track'), f = h('div', 'fill');
      f.style.width = Math.max(2, Math.round(100 * it.views / max)) + '%';
      tr.appendChild(f); r.appendChild(tr); host.appendChild(r);
    });
  }

  function loadAnalytics() {
    msg($('an-msg'), '');
    api('GET', EP + '/analytics?days=' + S.days).then(function (d) {
      var site = d.site, acc = d.accounts;
      var k = $('an-kpis'); clear(k);
      show($('an-site'), !!site); show($('an-site2'), !!site); show($('an-acc'), !!acc);
      var kp = [];
      if (site) { var top = site.pages[0]; kp.push(['Page views', fmt(site.total_views)], ['Visitors (daily unique)', fmt(site.total_visitors)], ['Top page', top ? top.k : '-']); }
      if (acc) kp.push(['New signups', fmt(acc.signups_total)], ['Pending applications', fmt(acc.pending_applications)]);
      kp.forEach(function (p) {
        var c = h('div', 'emp-kpi'); c.appendChild(h('span', 'n', p[1])); c.appendChild(h('span', 'l', p[0])); k.appendChild(c);
      });
      if (site) {
      barChart($('chart-views'), site.series.map(function (s) {
        return { day: s.day, v: s.views, tip: fmt(s.views) + ' views, ' + fmt(s.visitors) + ' visitors' };
      }), '', 'Page views per day');
      var t = document.createElement('table'); t.className = 'sk';
      var hd = t.createTHead().insertRow(); ['Day', 'Views', 'Visitors'].forEach(function (x) { hd.appendChild(h('th', '', x)); });
      var tb = t.createTBody();
      site.series.forEach(function (s) { var r = tb.insertRow(); [s.day, s.views, s.visitors].forEach(function (v) { r.insertCell().textContent = v; }); });
      clear($('tbl-views')); $('tbl-views').appendChild(t);
      rank($('rank-pages'), site.pages); rank($('rank-refs'), site.referrers);
      rank($('rank-countries'), site.countries); rank($('rank-devices'), site.devices);
      }
      if (acc) {
      barChart($('chart-signups'), acc.series.map(function (s) {
        return { day: s.day, v: s.signups, tip: fmt(s.signups) + ' signups, ' + fmt(s.active_users) + ' active users' };
      }), 'alt', 'Signups per day');
      $('acct-sum').textContent = fmt(acc.total) + ' verified accounts';
      rank($('rank-tiers'), Object.keys(acc.by_tier).map(function (t2) { return { k: t2, views: acc.by_tier[t2] }; })
        .sort(function (a, b) { return b.views - a.views; }));
      }
      $('an-note').textContent = d.note;
    }).catch(function (e) {
      if (e.status === 403) { show($('an-locked'), true); $('an-locked').textContent = 'Analytics access has not been granted to your account. Ask an admin.'; }
      else msg($('an-msg'), e.message, 'err');
    });
  }


  /* ---------- profile + direct messages ---------- */
  function loadPeople() {
    api('GET', EP + '/people').then(function (d) {
      var sel = $('dm-people');
      while (sel.options.length > 1) sel.remove(1);
      d.people.forEach(function (p) {
        var o = document.createElement('option'); o.value = String(p.id);
        o.textContent = p.name + (p.admin ? ' (admin)' : ''); sel.appendChild(o);
      });
    }).catch(function () {});
  }

  function loadThreads() {
    api('GET', EP + '/dm/threads').then(function (d) {
      var box = $('dm-threads'); clear(box);
      show($('dm-empty'), !d.threads.length);
      var unread = 0;
      d.threads.forEach(function (t) {
        unread += t.unread;
        var r = h('div', 'emp-item emp-thread' + (S.thread && S.thread.id === t.id ? ' on' : ''));
        var g = h('div', 'grow'); g.appendChild(h('div', 't', t.peer.name));
        g.appendChild(h('div', 'mono acc-dim', utc(t.last_at)));
        r.appendChild(g);
        if (t.unread) r.appendChild(h('span', 'mono', String(t.unread)));
        r.addEventListener('click', function () { openThread(t.id, t.peer.name); });
        box.appendChild(r);
      });
      $('dm-badge').textContent = unread ? '(' + unread + ')' : '';
      show($('dm-badge'), unread > 0);
    }).catch(function () {});
  }

  function openThread(id, name) {
    S.thread = { id: id, name: name }; S.lastSeq = 0;
    S.blobs.forEach(function (u) { URL.revokeObjectURL(u); }); S.blobs = [];
    clear($('dm-msgs')); msg($('dm-msg'), '');
    $('dm-title').textContent = name; show($('dm-form'), true);
    pullMessages(true); startPoll();
  }

  function pullMessages(scroll) {
    var t = S.thread; if (!t) return;
    api('GET', EP + '/dm/threads/' + encodeURIComponent(t.id) + '/messages?after=' + S.lastSeq).then(function (d) {
      if (!S.thread || S.thread.id !== t.id) return;
      var box = $('dm-msgs');
      d.messages.forEach(function (m) { box.appendChild(bubble(t.id, m)); S.lastSeq = Math.max(S.lastSeq, m.seq); });
      if (d.messages.length && scroll !== false) box.scrollTop = box.scrollHeight;
      if (d.more) pullMessages(true);
      if (d.messages.length) loadThreads();
    }).catch(function (e) { msg($('dm-msg'), e.message, 'err'); });
  }

  function bubble(tid, m) {
    var b = h('div', 'emp-bubble' + (m.mine ? ' mine' : ''));
    b.setAttribute('data-id', m.id);
    var who = h('div', 'who', (m.mine ? 'You' : m.from) + ' · ' + utc(m.at));
    if (m.mine) {
      var x = h('button', 'x', 'delete'); x.type = 'button';
      x.addEventListener('click', function () {
        if (!window.confirm('Delete this message for everyone?')) return;
        api('DELETE', EP + '/dm/threads/' + encodeURIComponent(tid) + '/messages/' + encodeURIComponent(m.id)).then(function () { b.remove(); })
          .catch(function (e) { msg($('dm-msg'), e.message, 'err'); });
      });
      who.appendChild(x);
    }
    b.appendChild(who);
    if (m.text) b.appendChild(h('div', 'txt', m.text));
    if (m.attachment) {
      var path = EP + '/dm/threads/' + encodeURIComponent(tid) + '/messages/' + encodeURIComponent(m.id) + '/file';
      var fetchBlob = function () { return api('GET', path + (m.attachment.image ? '?inline=1' : ''), undefined, true).then(function (r) { return r.blob(); }); };
      var saveBlob = function (blob) {
        var u = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = u; a.download = m.attachment.filename; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
      };
      if (m.attachment.image) {
        fetchBlob().then(function (blob) {
          var u = URL.createObjectURL(blob); S.blobs.push(u);
          var im = document.createElement('img'); im.className = 'emb'; im.src = u; im.alt = m.attachment.filename; im.tabIndex = 0;
          var open = function () { openLightbox(u, m.attachment.filename, blob); };
          im.addEventListener('click', open);
          im.addEventListener('keydown', function (e) { if (e.key === 'Enter') open(); });
          b.appendChild(im);
        }).catch(function () { b.appendChild(h('div', 'acc-dim', '[image unavailable]')); });
      } else {
        var dl = h('button', 'btn sm', 'Download ' + m.attachment.filename + ' (' + bytes(m.attachment.size) + ')'); dl.type = 'button';
        dl.addEventListener('click', function () { fetchBlob().then(saveBlob).catch(function (e) { msg($('dm-msg'), e.message, 'err'); }); });
        b.appendChild(dl);
      }
    }
    return b;
  }

  var LB = { blob: null, name: '' };
  function openLightbox(url, name, blob) {
    LB.blob = blob; LB.name = name;
    $('lb-img').src = url; $('lb-name').textContent = name; show($('dm-lightbox'), true); $('lb-close').focus();
  }
  function closeLightbox() { show($('dm-lightbox'), false); $('lb-img').removeAttribute('src'); }

  /* pending attachment */
  var pendingUrl = null;
  function setAttachment(f) {
    if (pendingUrl) { URL.revokeObjectURL(pendingUrl); pendingUrl = null; }
    var img = $('dm-attach-img');
    if (!f) { $('dm-file').value = ''; show($('dm-attach'), false); return; }
    if (f.size > 5 * 1024 * 1024) { $('dm-file').value = ''; return msg($('dm-msg'), 'Attachment exceeds 5 MB.', 'err'); }
    msg($('dm-msg'), '');
    $('dm-attach-name').textContent = f.name + ' (' + bytes(f.size) + ')';
    var isImg = /^image\/(png|jpeg|gif|webp)$/.test(f.type);
    if (isImg) { pendingUrl = URL.createObjectURL(f); img.src = pendingUrl; }
    show(img, isImg); show($('dm-attach'), true);
  }
  function takeFile(f) {
    if (!f) return;
    var dt = new DataTransfer(); dt.items.add(f); $('dm-file').files = dt.files; setAttachment(f);
  }

  function startPoll() {
    stopPoll();
    S.poll = setInterval(function () { if (!document.hidden) { pullMessages(true); loadThreads(); } }, 6000);
  }
  function stopPoll() { if (S.poll) { clearInterval(S.poll); S.poll = null; } }

  function sendMessage(ev) {
    ev.preventDefault();
    if (!S.thread) return;
    var text = $('dm-text').value, f = $('dm-file').files[0], payload;
    if (!text.trim() && !f) return;
    if (f) {
      if (f.size > 5 * 1024 * 1024) return msg($('dm-msg'), 'Attachment exceeds 5 MB.', 'err');
      payload = new FormData(); payload.append('text', text); payload.append('file', f);
    } else payload = { text: text };
    $('dm-send').disabled = true;
    api('POST', EP + '/dm/threads/' + encodeURIComponent(S.thread.id) + '/messages', payload).then(function () {
      $('dm-text').value = ''; $('dm-text').style.height = ''; setAttachment(null); msg($('dm-msg'), ''); pullMessages(true);
    }).catch(function (e) { msg($('dm-msg'), e.message, 'err'); })
      .then(function () { $('dm-send').disabled = false; });
  }

  function saveName(ev) {
    ev.preventDefault();
    api('POST', EP + '/profile', { display_name: $('name-input').value }).then(function (d) {
      S.name = d.display_name; show($('name-panel'), false); msg($('name-msg'), '');
    }).catch(function (e) { msg($('name-msg'), e.message, 'err'); });
  }

  /* ---------- admin: team roles ---------- */
  function loadTeam() {
    if (!S.admin) return;
    api('GET', EP + '/directory').then(function (d) {
      S.catalog = d.perm_catalog || {};
      var box = $('team-list'); clear(box);
      d.employees.forEach(function (u) {
        var r = h('div', 'emp-item');
        var g = h('div', 'grow');
        g.appendChild(h('div', 't', (u.display_name ? u.display_name + ' · ' : '') + u.email + (u.tier === 'admin' ? ' (admin: full access)' : '')));
        if (u.tier === 'employee') {
          var p = h('div', 'emp-perms');
          Object.keys(S.catalog).forEach(function (k) {
            var l = h('label'), c = document.createElement('input');
            c.type = 'checkbox'; c.value = k; c.checked = u.perms.indexOf(k) >= 0;
            c.addEventListener('change', function () {
              var want = Array.prototype.map.call(p.querySelectorAll('input:checked'), function (x) { return x.value; });
              api('POST', EP + '/users/' + u.id + '/perms', { perms: want }).then(function () { msg($('team-msg'), 'Saved.', 'ok'); })
                .catch(function (e) { c.checked = !c.checked; msg($('team-msg'), e.message, 'err'); });
            });
            l.appendChild(c); l.appendChild(document.createTextNode(' ' + S.catalog[k])); p.appendChild(l);
          });
          g.appendChild(p);
        }
        r.appendChild(g); box.appendChild(r);
      });
    }).catch(function (e) { msg($('team-msg'), e.message, 'err'); });
  }

  /* ---------- wiring ---------- */
  document.addEventListener('DOMContentLoaded', function () {
    TABS.forEach(function (t) { $('tab-' + t).addEventListener('click', function () { setTab(t); }); });
    Array.prototype.forEach.call(document.querySelectorAll('.emp-range'), function (b) {
      b.addEventListener('click', function () {
        S.days = parseInt(b.getAttribute('data-days'), 10);
        Array.prototype.forEach.call(document.querySelectorAll('.emp-range'), function (x) { x.classList.toggle('on', x === b); });
        loadAnalytics();
      });
    });
    $('btn-shares-refresh').addEventListener('click', loadShares);
    $('sd-close').addEventListener('click', function () { show($('share-detail'), false); });
    $('sf-kind').addEventListener('change', syncForm);
    $('sf-audience').addEventListener('change', syncForm);
    $('share-form').addEventListener('submit', submitShare);
    $('dm-form').addEventListener('submit', sendMessage);
    $('dm-file').addEventListener('change', function () { setAttachment($('dm-file').files[0]); });
    $('dm-attach-x').addEventListener('click', function () { setAttachment(null); });
    $('dm-text').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('dm-form').requestSubmit(); }
    });
    $('dm-text').addEventListener('input', function () { this.style.height = 'auto'; this.style.height = Math.min(140, this.scrollHeight) + 'px'; });
    $('dm-text').addEventListener('paste', function (e) {
      var f = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0];
      if (f) { e.preventDefault(); takeFile(f); }
    });
    var dz = $('dm-msgs');
    ['dragenter', 'dragover'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); dz.classList.add('drop'); }); });
    ['dragleave', 'drop'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); dz.classList.remove('drop'); }); });
    dz.addEventListener('drop', function (e) { if (S.thread && e.dataTransfer.files[0]) takeFile(e.dataTransfer.files[0]); });
    $('lb-close').addEventListener('click', closeLightbox);
    $('dm-lightbox').addEventListener('click', function (e) { if (e.target === this) closeLightbox(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeLightbox(); });
    $('lb-dl').addEventListener('click', function () {
      if (!LB.blob) return;
      var u = URL.createObjectURL(LB.blob), a = document.createElement('a');
      a.href = u; a.download = LB.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
    });
    $('name-form').addEventListener('submit', saveName);
    $('dm-people').addEventListener('change', function () {
      var sel = $('dm-people'), id = parseInt(sel.value, 10); if (!id) return;
      var nm = sel.options[sel.selectedIndex].textContent; sel.value = '';
      api('POST', EP + '/dm/threads', { peer_id: id }).then(function (d) { openThread(d.thread.id, d.thread.peer.name || nm); loadThreads(); })
        .catch(function (e) { msg($('dm-msg'), e.message, 'err'); });
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && S.thread) pullMessages(true); });
    syncForm();
    boot();
  });
}());
