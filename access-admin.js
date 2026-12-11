/* CellScope Access Admin review queue & operations client. Diag: window.__accessDiag() */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var body = document.body;
  var routeMode = body.getAttribute('data-route-mode') || 'flask';
  var qp = new URLSearchParams(window.location.search || '');
  var apiParam = qp.get('api');
  var apiBase = (apiParam !== null ? apiParam : (body.getAttribute('data-api-base') || '')).replace(/\/+$/, '');

  var S = {
    ready: false,
    apiBase: apiBase,
    authenticated: false,
    tier: 'guest',
    applications: [],
    users: [],
    invites: [],
    datasets: null,
    nlSummary: null,
    audit: [],
    flight_early_access: true,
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

  function renderHeader() {
    var badge = $('hdr-tier');
    if (badge) {
      badge.className = 'acc-badge tier-' + S.tier;
      badge.textContent = S.tier.toUpperCase();
    }
    var backAcc = $('back-account');
    if (backAcc) backAcc.href = routeHref('/account', 'account');
    var backDocs = $('back-docs');
    if (backDocs) backDocs.href = routeHref('/labs/docs', 'labs-docs');
  }

  function renderApplications() {
    var tbody = $('admin-apps-body');
    var tbl = $('admin-apps-tbl');
    var empty = $('admin-apps-empty');
    tbody.textContent = '';
    if (!S.applications.length) {
      tbl.hidden = true;
      empty.hidden = false;
      return;
    }
    tbl.hidden = false;
    empty.hidden = true;
    S.applications.forEach(function (a) {
      var tr = document.createElement('tr');
      var c0 = document.createElement('td');
      c0.className = 'nowrap';
      c0.textContent = '#' + a.id;

      var c1 = document.createElement('td');
      var em = document.createElement('div');
      em.textContent = a.email || ('user:' + a.user_id);
      var meta = document.createElement('div');
      meta.className = 'acc-dim';
      meta.textContent = 'track: ' + a.track + (a.user_tier ? (' / current: ' + a.user_tier) : '');
      c1.appendChild(em);
      c1.appendChild(meta);

      var c2 = document.createElement('td');
      var ans = a.answers || {};
      var detailParts = [];
      if (a.track === 'spotter') {
        detailParts.push('Region: ' + (ans.region || '-'));
        detailParts.push('Exp: ' + (ans.experience || '-'));
        detailParts.push('Why: ' + (ans.why || ''));
        if (ans.links_skywarn) detailParts.push('Links/SKYWARN: ' + ans.links_skywarn);
      } else {
        detailParts.push('Inst: ' + (ans.institution || '-'));
        detailParts.push('Role: ' + (ans.role || '-'));
        detailParts.push('VerEmail: ' + (ans.verification_email || '-'));
        detailParts.push('Advisor: ' + (ans.advisor_name || '-'));
        detailParts.push('Project: ' + (ans.project || ''));
      }
      c2.textContent = detailParts.join(' | ');

      var c3 = document.createElement('td');
      var sb = document.createElement('span');
      var cls = a.status === 'approved' ? 'ok' : (a.status === 'denied' ? 'tier-admin' : (a.status === 'pre_verified' ? 'tier-labs' : 'warn'));
      sb.className = 'acc-badge ' + cls;
      sb.textContent = a.status;
      c3.appendChild(sb);
      var dt = document.createElement('div');
      dt.className = 'acc-dim';
      dt.style.whiteSpace = 'nowrap';
      dt.textContent = a.created_at || '-';
      c3.appendChild(dt);

      var c4 = document.createElement('td');
      if (a.status === 'pending' || a.status === 'pre_verified') {
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.placeholder = 'Reviewer note';
        inp.style.cssText = 'width:100%;margin-bottom:6px;padding:5px 8px;background:var(--input);color:var(--ink);border:1px solid var(--rule);font:0.8rem var(--sans)';
        var rowBtns = document.createElement('div');
        rowBtns.className = 'acc-row';
        var btnApp = document.createElement('button');
        btnApp.type = 'button';
        btnApp.className = 'btn solid sm';
        btnApp.textContent = 'Approve';
        btnApp.setAttribute('data-app-approve', String(a.id));
        btnApp.addEventListener('click', function () { decideApplication(a.id, 'approved', inp.value); });
        var btnDen = document.createElement('button');
        btnDen.type = 'button';
        btnDen.className = 'btn sm';
        btnDen.textContent = 'Deny';
        btnDen.setAttribute('data-app-deny', String(a.id));
        btnDen.addEventListener('click', function () { decideApplication(a.id, 'denied', inp.value); });
        rowBtns.appendChild(btnApp);
        rowBtns.appendChild(btnDen);
        c4.appendChild(inp);
        c4.appendChild(rowBtns);
      } else {
        c4.className = 'nowrap';
        c4.textContent = a.reviewer_note || (a.decided_at ? ('decided ' + a.decided_at) : '-');
      }

      tr.appendChild(c0);
      tr.appendChild(c1);
      tr.appendChild(c2);
      tr.appendChild(c3);
      tr.appendChild(c4);
      tbody.appendChild(tr);
    });
  }

  function decideApplication(appId, decision, note) {
    setMsg($('admin-apps-msg'), 'Recording ' + decision + ' for #' + appId + '...', '');
    api('POST', '/api/access/admin/applications/' + appId + '/decide', {
      decision: decision,
      note: note || '',
    }).then(function () {
      setMsg($('admin-apps-msg'), 'Application #' + appId + ' ' + decision + '.', 'ok');
      return loadAll();
    }).catch(function (err) {
      setMsg($('admin-apps-msg'), err.message, 'err');
    });
  }

  function renderDatasets() {
    var ds = S.datasets;
    if (!ds) return;
    var uSel = $('grant-user-select');
    if (uSel) {
      var prevU = uSel.value;
      uSel.textContent = '';
      S.users.forEach(function (u) {
        var o = document.createElement('option');
        o.value = String(u.id);
        o.textContent = '#' + u.id + ' ' + u.email + ' (' + u.effective_tier + ')';
        uSel.appendChild(o);
      });
      if (prevU) uSel.value = prevU;
    }
    var dSel = $('grant-ds-select');
    if (dSel) {
      var prevD = dSel.value;
      dSel.textContent = '';
      (ds.catalog || []).forEach(function (c) {
        var o = document.createElement('option');
        o.value = c.id;
        o.textContent = c.id + ' - ' + c.name;
        dSel.appendChild(o);
      });
      if (prevD) dSel.value = prevD;
    }

    var reqBody = $('admin-ds-req-body');
    reqBody.textContent = '';
    var reqs = ds.requests || [];
    $('admin-ds-req-empty').hidden = reqs.length > 0;
    $('admin-ds-req-tbl').hidden = reqs.length === 0;
    reqs.forEach(function (r) {
      var tr = document.createElement('tr');
      var c0 = document.createElement('td');
      c0.className = 'nowrap';
      c0.textContent = '#' + r.id;
      var c1 = document.createElement('td');
      c1.textContent = r.email || ('user:' + r.user_id);
      var c2 = document.createElement('td');
      c2.textContent = r.dataset + ' - ' + (r.reason || '');
      var c3 = document.createElement('td');
      var b = document.createElement('span');
      b.className = 'acc-badge ' + (r.status === 'approved' ? 'ok' : (r.status === 'denied' ? 'tier-admin' : 'warn'));
      b.textContent = r.status;
      c3.appendChild(b);
      var c4 = document.createElement('td');
      if (r.status === 'pending') {
        var noteInp = document.createElement('input');
        noteInp.type = 'text';
        noteInp.placeholder = 'Note';
        noteInp.style.cssText = 'width:100%;margin-bottom:6px;padding:4px 7px;background:var(--input);color:var(--ink);border:1px solid var(--rule);font:0.8rem var(--sans)';
        var br = document.createElement('div');
        br.className = 'acc-row';
        var ba = document.createElement('button');
        ba.type = 'button';
        ba.className = 'btn solid sm';
        ba.textContent = 'Approve';
        ba.setAttribute('data-ds-approve', String(r.id));
        ba.addEventListener('click', function () { decideDsReq(r.id, 'approved', noteInp.value); });
        var bd = document.createElement('button');
        bd.type = 'button';
        bd.className = 'btn sm';
        bd.textContent = 'Deny';
        bd.setAttribute('data-ds-deny', String(r.id));
        bd.addEventListener('click', function () { decideDsReq(r.id, 'denied', noteInp.value); });
        br.appendChild(ba);
        br.appendChild(bd);
        c4.appendChild(noteInp);
        c4.appendChild(br);
      } else {
        c4.textContent = r.reviewer_note || '-';
      }
      tr.appendChild(c0);
      tr.appendChild(c1);
      tr.appendChild(c2);
      tr.appendChild(c3);
      tr.appendChild(c4);
      reqBody.appendChild(tr);
    });

    var gBody = $('admin-ds-grants-body');
    gBody.textContent = '';
    (ds.grants || []).forEach(function (g) {
      var tr = document.createElement('tr');
      var c0 = document.createElement('td');
      c0.textContent = g.email || ('user:' + g.user_id);
      var c1 = document.createElement('td');
      c1.textContent = g.dataset;
      var c2 = document.createElement('td');
      c2.className = 'nowrap';
      c2.textContent = g.granted_at;
      var c3 = document.createElement('td');
      var revBtn = document.createElement('button');
      revBtn.type = 'button';
      revBtn.className = 'btn sm';
      revBtn.textContent = 'Revoke';
      revBtn.addEventListener('click', function () { manualGrant(g.user_id, g.dataset, 'revoke'); });
      c3.appendChild(revBtn);
      tr.appendChild(c0);
      tr.appendChild(c1);
      tr.appendChild(c2);
      tr.appendChild(c3);
      gBody.appendChild(tr);
    });

    var dlBody = $('admin-ds-dl-body');
    dlBody.textContent = '';
    (ds.downloads || []).forEach(function (d) {
      var tr = document.createElement('tr');
      var c0 = document.createElement('td');
      c0.textContent = d.email || ('user:' + d.user_id);
      var c1 = document.createElement('td');
      c1.textContent = d.dataset;
      var c2 = document.createElement('td');
      c2.className = 'nowrap';
      c2.textContent = d.at;
      tr.appendChild(c0);
      tr.appendChild(c1);
      tr.appendChild(c2);
      dlBody.appendChild(tr);
    });
  }

  function decideDsReq(reqId, dec, note) {
    setMsg($('admin-ds-msg'), 'Updating dataset request #' + reqId + '...', '');
    api('POST', '/api/access/admin/dataset-requests/' + reqId + '/decide', {
      decision: dec,
      note: note || '',
    }).then(function () {
      setMsg($('admin-ds-msg'), 'Dataset request #' + reqId + ' ' + dec + '.', 'ok');
      return loadAll();
    }).catch(function (err) {
      setMsg($('admin-ds-msg'), err.message, 'err');
    });
  }

  function manualGrant(userId, dataset, action) {
    setMsg($('admin-ds-msg'), 'Applying ' + action + '...', '');
    api('POST', '/api/access/admin/dataset-grants', {
      user_id: Number(userId),
      dataset: dataset,
      action: action,
    }).then(function (res) {
      setMsg($('admin-ds-msg'), 'Dataset ' + res.dataset + ': granted=' + res.granted, 'ok');
      return loadAll();
    }).catch(function (err) {
      setMsg($('admin-ds-msg'), err.message, 'err');
    });
  }

  function renderUsers() {
    var tbody = $('admin-users-body');
    tbody.textContent = '';
    S.users.forEach(function (u) {
      var tr = document.createElement('tr');
      var c0 = document.createElement('td');
      c0.className = 'nowrap';
      c0.textContent = '#' + u.id;
      var c1 = document.createElement('td');
      c1.textContent = u.email;
      var cStatus = document.createElement('td');
      cStatus.className = 'nowrap';
      var stBadge = document.createElement('span');
      stBadge.className = u.disabled ? 'acc-badge warn' : 'acc-badge';
      stBadge.textContent = u.disabled ? 'BANNED' : 'ACTIVE';
      cStatus.appendChild(stBadge);
      var c2 = document.createElement('td');
      c2.className = 'nowrap';
      c2.textContent = u.effective_tier + ' (raw:' + u.tier + ')';
      var cSigned = document.createElement('td');
      cSigned.className = 'nowrap';
      cSigned.textContent = u.created_at || '-';
      var c3 = document.createElement('td');
      c3.className = 'nowrap';
      c3.textContent = u.labs_expires_at || '-';
      var c4 = document.createElement('td');
      var row = document.createElement('div');
      row.className = 'acc-row';
      var sel = document.createElement('select');
      ['member', 'spotter', 'labs', 'employee', 'admin'].forEach(function (t) {
        var o = document.createElement('option');
        o.value = t;
        o.textContent = t;
        sel.appendChild(o);
      });
      sel.value = u.tier;
      var verCb = document.createElement('input');
      verCb.type = 'checkbox';
      verCb.checked = !!u.verified;
      verCb.title = 'Verified';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn sm';
      btn.textContent = 'Save';
      btn.setAttribute('data-user-save', String(u.id));
      btn.addEventListener('click', function () {
        api('POST', '/api/access/admin/users/' + u.id + '/tier', {
          tier: sel.value,
          verified: !!verCb.checked,
          disabled: !!u.disabled,
          renew_labs: sel.value === 'labs',
        }).then(function () {
          setMsg($('admin-users-msg'), 'Updated user #' + u.id + ' tier=' + sel.value, 'ok');
          return loadAll();
        }).catch(function (err) {
          setMsg($('admin-users-msg'), err.message, 'err');
        });
      });
      var banBtn = document.createElement('button');
      banBtn.type = 'button';
      banBtn.className = 'btn sm';
      banBtn.textContent = u.disabled ? 'Unban' : 'Ban';
      banBtn.setAttribute('data-user-ban', String(u.id));
      banBtn.addEventListener('click', function () {
        var nextDisabled = !u.disabled;
        if (nextDisabled && !window.confirm('Ban ' + u.email + '? This will immediately revoke their sessions and block login.')) {
          return;
        }
        api('POST', '/api/access/admin/users/' + u.id + '/tier', {
          tier: u.tier,
          verified: !!u.verified,
          disabled: nextDisabled,
        }).then(function () {
          setMsg($('admin-users-msg'), (nextDisabled ? 'Banned ' : 'Unbanned ') + u.email + '.', 'ok');
          return loadAll();
        }).catch(function (err) {
          setMsg($('admin-users-msg'), err.message, 'err');
        });
      });
      row.appendChild(sel);
      row.appendChild(verCb);
      row.appendChild(btn);
      row.appendChild(banBtn);
      c4.appendChild(row);
      tr.appendChild(c0);
      tr.appendChild(c1);
      tr.appendChild(cStatus);
      tr.appendChild(c2);
      tr.appendChild(cSigned);
      tr.appendChild(c3);
      tr.appendChild(c4);
      tbody.appendChild(tr);
    });
  }

  function renderInvites() {
    var tbody = $('admin-inv-body');
    tbody.textContent = '';
    S.invites.forEach(function (inv) {
      var tr = document.createElement('tr');
      var c0 = document.createElement('td');
      c0.className = 'nowrap';
      c0.textContent = inv.code;
      var c1 = document.createElement('td');
      c1.textContent = inv.tier;
      var c2 = document.createElement('td');
      c2.className = 'nowrap';
      c2.textContent = String(inv.uses_left);
      var c3 = document.createElement('td');
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn sm';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', function () {
        api('DELETE', '/api/access/admin/invites/' + encodeURIComponent(inv.code)).then(function () {
          return loadAll();
        }).catch(function (err) {
          setMsg($('admin-flags-msg'), err.message, 'err');
        });
      });
      c3.appendChild(delBtn);
      tr.appendChild(c0);
      tr.appendChild(c1);
      tr.appendChild(c2);
      tr.appendChild(c3);
      tbody.appendChild(tr);
    });
  }

  function renderAudit() {
    var tbody = $('admin-audit-body');
    tbody.textContent = '';
    S.audit.forEach(function (ev) {
      var tr = document.createElement('tr');
      var c0 = document.createElement('td');
      c0.className = 'nowrap';
      c0.textContent = ev.at;
      var c1 = document.createElement('td');
      c1.className = 'nowrap';
      c1.textContent = ev.actor;
      var c2 = document.createElement('td');
      c2.className = 'nowrap';
      c2.textContent = ev.action;
      var c3 = document.createElement('td');
      c3.textContent = ev.target;
      tr.appendChild(c0);
      tr.appendChild(c1);
      tr.appendChild(c2);
      tr.appendChild(c3);
      tbody.appendChild(tr);
    });
  }

  function loadApplications() {
    var st = $('flt-app-status') ? $('flt-app-status').value : 'all';
    var trk = $('flt-app-track') ? $('flt-app-track').value : 'all';
    return api('GET', '/api/access/admin/applications?status=' + encodeURIComponent(st) + '&track=' + encodeURIComponent(trk))
      .then(function (d) {
        S.applications = d.applications || [];
        renderApplications();
      });
  }

  function loadAudit() {
    var act = $('flt-audit-action') ? $('flt-audit-action').value.trim() : '';
    var q = '/api/access/admin/audit?limit=100' + (act ? ('&action=' + encodeURIComponent(act)) : '');
    return api('GET', q).then(function (d) {
      S.audit = d.audit || [];
      renderAudit();
    });
  }

  function loadAll() {
    return api('GET', '/api/access/me').then(function (me) {
      S.authenticated = !!me.authenticated;
      S.tier = me.tier || 'guest';
      S.flight_early_access = me.features ? !!me.features.flight_early_access : true;
      renderHeader();
      if (!S.authenticated || S.tier !== 'admin') {
        $('admin-content').hidden = true;
        $('admin-gate-panel').hidden = false;
        setMsg($('admin-gate-msg'), 'Admin tier required to access the CellScope review queue (current tier: ' + S.tier + ').', 'err');
        return;
      }
      $('admin-gate-panel').hidden = true;
      $('admin-content').hidden = false;
      if ($('flag-flight')) $('flag-flight').checked = S.flight_early_access;
      return Promise.all([
        loadApplications(),
        api('GET', '/api/access/admin/users').then(function (d) { S.users = d.users || []; }),
        api('GET', '/api/access/admin/invites').then(function (d) { S.invites = d.invites || []; }),
        api('GET', '/api/access/admin/datasets').then(function (d) { S.datasets = d; }),
        api('GET', '/api/access/admin/newsletters/summary').then(function (d) { S.nlSummary = d; }),
        loadAudit(),
      ]).then(function () {
        renderUsers();
        renderInvites();
        renderDatasets();
        if (S.nlSummary && $('admin-nl-counts')) {
          $('admin-nl-counts').textContent = 'Member: ' + S.nlSummary.member_count + ' | Lab: ' + S.nlSummary.lab_count;
        }
      });
    }).catch(function (err) {
      recordErr('admin: ' + err.message);
      $('admin-content').hidden = true;
      $('admin-gate-panel').hidden = false;
      setMsg($('admin-gate-msg'), 'Admin queue error: ' + err.message, 'err');
    }).then(function () {
      S.ready = true;
    });
  }

  function runExport(listName, fmt) {
    var msg = $('admin-nl-msg');
    setMsg(msg, 'Exporting ' + listName + ' (' + fmt + ')...', '');
    fetch(apiUrl('/api/access/admin/newsletters/export?list=' + encodeURIComponent(listName) + '&format=' + encodeURIComponent(fmt)), {
      credentials: apiBase ? 'include' : 'same-origin',
      headers: { 'X-Requested-With': 'cellscope-access' },
    }).then(function (resp) {
      return resp.text().then(function (text) {
        if (!resp.ok) throw new Error('Export failed HTTP ' + resp.status);
        if ($('admin-nl-preview')) {
          $('admin-nl-preview').hidden = false;
          $('admin-nl-preview').textContent = text;
        }
        setMsg(msg, 'Exported ' + listName + ' as ' + fmt.toUpperCase() + '.', 'ok');
      });
    }).catch(function (err) {
      setMsg(msg, err.message, 'err');
    });
  }

  if ($('flt-app-status')) $('flt-app-status').addEventListener('change', loadApplications);
  if ($('flt-app-track')) $('flt-app-track').addEventListener('change', loadApplications);
  if ($('btn-apps-refresh')) $('btn-apps-refresh').addEventListener('click', loadApplications);
  if ($('btn-users-refresh')) $('btn-users-refresh').addEventListener('click', loadAll);
  if ($('btn-audit-refresh')) $('btn-audit-refresh').addEventListener('click', loadAudit);
  if ($('flt-audit-action')) $('flt-audit-action').addEventListener('change', loadAudit);

  if ($('form-admin-grant')) {
    $('form-admin-grant').addEventListener('submit', function (ev) {
      ev.preventDefault();
      manualGrant($('grant-user-select').value, $('grant-ds-select').value, $('grant-action').value);
    });
  }

  if ($('btn-save-flags')) {
    $('btn-save-flags').addEventListener('click', function () {
      api('POST', '/api/access/admin/settings', {
        flight_early_access: !!$('flag-flight').checked,
      }).then(function (res) {
        setMsg($('admin-flags-msg'), 'flight_early_access=' + res.flight_early_access, 'ok');
      }).catch(function (err) {
        setMsg($('admin-flags-msg'), err.message, 'err');
      });
    });
  }

  if ($('form-admin-invite')) {
    $('form-admin-invite').addEventListener('submit', function (ev) {
      ev.preventDefault();
      api('POST', '/api/access/admin/invites', {
        tier: $('inv-tier').value,
        uses_left: Number($('inv-uses').value || 1),
        code: $('inv-code').value.trim(),
      }).then(function (res) {
        setMsg($('admin-flags-msg'), 'Created invite ' + res.invite.code + ' (' + res.invite.tier + ', uses=' + res.invite.uses_left + ')', 'ok');
        $('inv-code').value = '';
        return loadAll();
      }).catch(function (err) {
        setMsg($('admin-flags-msg'), err.message, 'err');
      });
    });
  }

  if ($('btn-exp-member-csv')) $('btn-exp-member-csv').addEventListener('click', function () { runExport('member', 'csv'); });
  if ($('btn-exp-member-json')) $('btn-exp-member-json').addEventListener('click', function () { runExport('member', 'json'); });
  if ($('btn-exp-lab-csv')) $('btn-exp-lab-csv').addEventListener('click', function () { runExport('lab', 'csv'); });
  if ($('btn-exp-lab-json')) $('btn-exp-lab-json').addEventListener('click', function () { runExport('lab', 'json'); });

  if ($('form-admin-nl-send')) {
    $('form-admin-nl-send').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = $('admin-nl-msg');
      setMsg(msg, 'Sending newsletter...', '');
      api('POST', '/api/access/admin/newsletters/send', {
        list: $('nl-send-list').value,
        subject: $('nl-send-subject').value.trim(),
        body: $('nl-send-body').value.trim(),
      }).then(function (res) {
        setMsg(msg, 'Sent ' + res.list + ' newsletter to ' + res.sent + ' subscriber(s).', 'ok');
        return loadAudit();
      }).catch(function (err) {
        setMsg(msg, err.message, 'err');
      });
    });
  }

  if ($('form-admin-model')) {
    $('form-admin-model').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = $('admin-mod-msg');
      api('POST', '/api/access/admin/models', {
        id: $('mod-id').value.trim(),
        product: $('mod-product').value,
        name: $('mod-name').value.trim(),
        routed_at: $('mod-routed-at').value.trim(),
        description: $('mod-desc').value.trim(),
      }).then(function (res) {
        setMsg(msg, 'Routed model ' + res.model.id + ' at ' + res.model.routed_at, 'ok');
        return loadAudit();
      }).catch(function (err) {
        setMsg(msg, err.message, 'err');
      });
    });
  }

  if ($('form-admin-ann')) {
    $('form-admin-ann').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = $('admin-ann-msg');
      api('POST', '/api/access/admin/announcements', {
        slug: $('ann-slug').value.trim(),
        title: $('ann-title').value.trim(),
        model_id: $('ann-model-id').value.trim(),
        body_md: $('ann-body').value.trim(),
      }).then(function (res) {
        setMsg(msg, 'Posted announcement ' + res.announcement.slug, 'ok');
        return loadAudit();
      }).catch(function (err) {
        setMsg(msg, err.message, 'err');
      });
    });
  }

  window.__accessDiag = function () {
    return {
      ready: S.ready,
      apiBase: S.apiBase,
      authenticated: S.authenticated,
      tier: S.tier,
      appCount: S.applications.length,
      userCount: S.users.length,
      inviteCount: S.invites.length,
      auditCount: S.audit.length,
      errors: S.errors.slice(),
    };
  };

  loadAll();
})();
