/* CellScope Access Spotter & Labs Application client. Diag: window.__accessDiag() */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var body = document.body;
  var track = body.getAttribute('data-apply-track') || 'spotter';
  var routeMode = body.getAttribute('data-route-mode') || 'flask';
  var qp = new URLSearchParams(window.location.search || '');
  var apiParam = qp.get('api');
  var apiBase = (apiParam !== null ? apiParam : (body.getAttribute('data-api-base') || '')).replace(/\/+$/, '');

  var EXP_LABELS = {
    beginner: 'Beginner (learning radar & storm structure)',
    '1_3y': '1-3 years active spotting / chasing',
    '3_5y': '3-5 years active spotting / chasing',
    '5plus': '5+ years experienced spotter / chaser',
    nws_skywarn: 'Certified NWS SKYWARN / EM coordinator',
  };

  var ROLE_LABELS = {
    faculty: 'Faculty / Principal Investigator',
    postdoc: 'Postdoctoral Researcher',
    grad_student: 'Graduate Student (MS / PhD)',
    research_staff: 'Research Scientist / Staff',
    gov_scientist: 'Government / NWS / Lab Scientist',
    independent: 'Independent / Verified Researcher',
  };

  var VOL_LABELS = {
    low: 'Low (< 5 GB / case studies)',
    medium: 'Medium (5-25 GB / multi-event benchmarks)',
    high: 'High (25-100 GB / seasonal evaluation)',
    bulk: 'Bulk (> 100 GB / training runs)',
  };

  var S = {
    ready: false,
    track: track,
    apiBase: apiBase,
    authenticated: false,
    tier: 'guest',
    verified: false,
    user: null,
    applications: [],
    cooldown_until: null,
    labs_renewal_due: false,
    labs_expires_at: null,
    terms: '',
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

  function getTurnstileToken() {
    if (typeof window.__accessTurnstileToken === 'string' && window.__accessTurnstileToken) {
      return window.__accessTurnstileToken;
    }
    var inp = document.querySelector('[name="cf-turnstile-response"]');
    return inp ? inp.value : '';
  }

  function fillSelect(sel, values, labels) {
    if (!sel) return;
    sel.textContent = '';
    values.forEach(function (v) {
      var opt = document.createElement('option');
      opt.value = v;
      opt.textContent = labels[v] || v;
      sel.appendChild(opt);
    });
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
    var backTier = $('back-access');
    if (backTier) backTier.href = routeHref('/access', 'access');
    var authLink = $('apply-auth-link');
    if (authLink) authLink.href = routeHref('/account', 'account');
  }

  function renderExistingApps() {
    var host = $('apply-existing');
    if (!host) return;
    var matching = S.applications.filter(function (a) { return a.track === track; });
    if (!matching.length) {
      host.hidden = true;
      host.textContent = '';
      return;
    }
    host.hidden = false;
    host.textContent = '';
    var tbl = document.createElement('table');
    tbl.className = 'sk';
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    ['ID', 'Status', 'Submitted UTC', 'Note'].forEach(function (h) {
      var th = document.createElement('th');
      th.textContent = h;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    tbl.appendChild(thead);
    var tbody = document.createElement('tbody');
    matching.forEach(function (a) {
      var tr = document.createElement('tr');
      var c0 = document.createElement('td');
      c0.className = 'nowrap';
      c0.textContent = '#' + a.id;
      var c1 = document.createElement('td');
      var b = document.createElement('span');
      var cls = a.status === 'approved' ? 'ok' : (a.status === 'denied' ? 'tier-admin' : 'warn');
      b.className = 'acc-badge ' + cls;
      b.textContent = a.status;
      c1.appendChild(b);
      var c2 = document.createElement('td');
      c2.className = 'nowrap';
      c2.textContent = a.created_at || '-';
      var c3 = document.createElement('td');
      c3.textContent = a.reviewer_note || '-';
      tr.appendChild(c0);
      tr.appendChild(c1);
      tr.appendChild(c2);
      tr.appendChild(c3);
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    host.appendChild(tbl);
  }

  function evaluateEligibility() {
    var warnPanel = $('apply-auth-warn');
    var warnMsg = $('apply-auth-msg');
    var card = $('apply-card');
    var blockReason = '';

    if (!S.authenticated || !S.verified) {
      blockReason = 'You must sign in and verify your email address before applying.';
    } else if (S.tier === 'admin') {
      blockReason = 'Your account has Admin tier, which already includes all access tiers.';
    } else if (track === 'spotter') {
      if (S.tier === 'spotter') {
        blockReason = 'Your account already has Storm Spotter tier active.';
      } else if (S.cooldown_until) {
        blockReason = 'Storm Spotter re-application cooldown active until ' + S.cooldown_until + '.';
      }
    } else if (track === 'labs') {
      if (S.tier === 'labs' && !S.labs_renewal_due) {
        blockReason = 'Your CellScope for Labs verification is active through ' + (S.labs_expires_at || '-') + ' and is not yet within the renewal window.';
      }
    }

    var openApp = S.applications.find(function (a) {
      return a.track === track && (a.status === 'pending' || a.status === 'pre_verified');
    });
    if (!blockReason && openApp) {
      blockReason = 'You already have an open ' + track + ' application (#' + openApp.id + ', status: ' + openApp.status + ').';
    }

    if (blockReason) {
      if (warnPanel) warnPanel.hidden = false;
      if (warnMsg) warnMsg.textContent = blockReason;
      if (card) card.hidden = true;
    } else {
      if (warnPanel) warnPanel.hidden = true;
      if (card) card.hidden = false;
      if (track === 'labs' && $('lb-ver-email') && !$('lb-ver-email').value && S.user) {
        $('lb-ver-email').value = S.user.email || '';
      }
    }
  }

  function refreshAll() {
    return api('GET', '/api/access/me').then(function (me) {
      S.authenticated = !!me.authenticated;
      S.tier = me.tier || 'guest';
      S.verified = !!me.verified;
      S.user = me.user || null;
      S.labs_renewal_due = !!me.labs_renewal_due;
      if (me.user) S.labs_expires_at = me.user.labs_expires_at || null;
      renderHeader();
      if (!S.authenticated || !S.verified) {
        S.applications = [];
        renderExistingApps();
        evaluateEligibility();
        return;
      }
      return api('GET', '/api/access/applications/me').then(function (summary) {
        S.applications = summary.applications || [];
        S.cooldown_until = summary.spotter_cooldown_until || null;
        S.labs_renewal_due = !!summary.labs_renewal_due;
        S.labs_expires_at = summary.labs_expires_at || S.labs_expires_at;
        S.terms = summary.confidentiality_terms || '';
        if (summary.experience_options && $('sp-exp')) {
          fillSelect($('sp-exp'), summary.experience_options, EXP_LABELS);
        }
        if (summary.role_options && $('lb-role')) {
          fillSelect($('lb-role'), summary.role_options, ROLE_LABELS);
        }
        if (summary.volume_options && $('lb-vol')) {
          fillSelect($('lb-vol'), summary.volume_options, VOL_LABELS);
        }
        if ($('lb-terms-box') && S.terms) {
          $('lb-terms-box').textContent = S.terms;
        }
        renderExistingApps();
        evaluateEligibility();
      });
    }).catch(function (err) {
      recordErr('refresh: ' + err.message);
      renderHeader();
      if ($('apply-auth-warn')) $('apply-auth-warn').hidden = false;
      if ($('apply-auth-msg')) $('apply-auth-msg').textContent = 'Access API error: ' + err.message;
      if ($('apply-card')) $('apply-card').hidden = true;
    }).then(function () {
      S.ready = true;
    });
  }

  var spotterForm = $('form-apply-spotter');
  if (spotterForm) {
    spotterForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = $('apply-msg');
      setMsg(msg, 'Submitting Storm Spotter application...', '');
      $('btn-apply-spotter').disabled = true;
      api('POST', '/api/access/applications/spotter', {
        why: $('sp-why').value.trim(),
        experience: $('sp-exp').value,
        region: $('sp-region').value.trim(),
        intended_use: $('sp-use').value.trim(),
        links_skywarn: $('sp-links').value.trim(),
        terms_agreed: !!$('sp-terms').checked,
        turnstile_token: getTurnstileToken(),
      }).then(function (res) {
        setMsg(msg, 'Application #' + res.application.id + ' submitted (status: ' + res.application.status + '). Redirecting status view...', 'ok');
        return refreshAll();
      }).catch(function (err) {
        setMsg(msg, err.message, 'err');
      }).then(function () {
        $('btn-apply-spotter').disabled = false;
      });
    });
  }

  var labsForm = $('form-apply-labs');
  if (labsForm) {
    labsForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = $('apply-msg');
      setMsg(msg, 'Submitting CellScope for Labs application...', '');
      $('btn-apply-labs').disabled = true;
      api('POST', '/api/access/applications/labs', {
        institution: $('lb-inst').value.trim(),
        role: $('lb-role').value,
        advisor_name: $('lb-adv-name').value.trim(),
        advisor_email: $('lb-adv-email').value.trim(),
        project: $('lb-project').value.trim(),
        expected_volume: $('lb-vol').value,
        public_link: $('lb-link').value.trim(),
        verification_email: $('lb-ver-email').value.trim(),
        terms_agreed: !!$('lb-terms').checked,
        turnstile_token: getTurnstileToken(),
      }).then(function (res) {
        var a = res.application || {};
        var note = a.email_loop_sent
          ? 'Labs application #' + a.id + ' submitted. Check your institutional inbox for the email verification link.'
          : 'Labs application #' + a.id + ' submitted to manual review queue.';
        setMsg(msg, note, 'ok');
        return refreshAll();
      }).catch(function (err) {
        setMsg(msg, err.message, 'err');
      }).then(function () {
        $('btn-apply-labs').disabled = false;
      });
    });
  }

  window.__accessDiag = function () {
    return {
      ready: S.ready,
      track: S.track,
      apiBase: S.apiBase,
      authenticated: S.authenticated,
      tier: S.tier,
      verified: S.verified,
      applications: S.applications.slice(),
      cooldown_until: S.cooldown_until,
      labs_renewal_due: S.labs_renewal_due,
      errors: S.errors.slice(),
    };
  };

  refreshAll();
})();
