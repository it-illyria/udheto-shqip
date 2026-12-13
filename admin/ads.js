/* Ads admin. No framework, no inline scripts (CSP: script-src 'self').
 * Talks to Supabase over plain fetch with the PUBLIC anon key plus the admin's
 * own session; what the admin may do is decided by RLS (is_ads_admin()).
 * Never put the service_role key here. All text is inserted via textContent. */
(function () {
  'use strict';

  var BASE = 'https://fzoeojfnwxjvoaxqmika.supabase.co';
  var BUCKET = 'ad-creatives';
  var MAX_IMAGE = 512 * 1024;
  var IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  var LINK_RE = /^(https:\/\/[^ ]+|tel:\+?[0-9]{6,15})$/;
  var STOP_RE = /^[A-Za-z0-9_.:-]{1,40}$/;
  var ANON_KEY = 'ads_admin_anon';
  var SESSION_KEY = 'ads_admin_session';

  var $ = function (id) { return document.getElementById(id); };
  var ads = [];
  var stats = {};
  var editing = null;      // ad row being edited, or null for a new one
  var pendingImage = null; // { file, dataUrl }

  function el(tag, props, children) {
    var n = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      if (k === 'text') n.textContent = props[k];
      else if (k === 'class') n.className = props[k];
      else n.setAttribute(k, props[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  function setMsg(id, text, kind) {
    var m = $(id);
    m.textContent = text || '';
    m.className = 'msg' + (kind ? ' ' + kind : '');
  }

  // ---------- session ----------
  function getAnon() { return localStorage.getItem(ANON_KEY) || ''; }
  function getSession() {
    try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { return null; }
  }
  function saveSession(tok, email) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({
      access_token: tok.access_token,
      refresh_token: tok.refresh_token,
      email: email || (tok.user && tok.user.email) || ''
    }));
  }

  function authRequest(grant, body) {
    return fetch(BASE + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST',
      headers: { apikey: getAnon(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  function refresh() {
    var s = getSession();
    if (!s || !s.refresh_token) return Promise.resolve(false);
    return authRequest('refresh_token', { refresh_token: s.refresh_token }).then(function (r) {
      if (!r.ok) return false;
      return r.json().then(function (tok) { saveSession(tok, s.email); return true; });
    }).catch(function () { return false; });
  }

  function api(path, opts, retried) {
    opts = opts || {};
    var s = getSession();
    var headers = Object.assign({ apikey: getAnon(), Authorization: 'Bearer ' + (s ? s.access_token : '') },
      opts.headers || {});
    return fetch(BASE + path, { method: opts.method || 'GET', headers: headers, body: opts.body })
      .then(function (r) {
        if (r.status === 401 && !retried) {
          return refresh().then(function (ok) {
            if (!ok) { logout(); throw new Error('Sesioni skadoi. Hyr përsëri.'); }
            return api(path, opts, true);
          });
        }
        return r;
      });
  }

  function jsonOrThrow(r) {
    if (r.ok) return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    return r.text().then(function (t) {
      var msg = t;
      try { var j = JSON.parse(t); msg = j.message || j.msg || j.error_description || j.error || t; } catch (e) { /* plain */ }
      throw new Error(msg || ('Gabim ' + r.status));
    });
  }

  function fetchAll(path) {
    var out = [];
    function page(from) {
      return api(path, { headers: { Range: from + '-' + (from + 999), 'Range-Unit': 'items' } })
        .then(jsonOrThrow).then(function (rows) {
          out = out.concat(rows || []);
          return rows && rows.length === 1000 ? page(from + 1000) : out;
        });
    }
    return page(0);
  }

  // ---------- views ----------
  function show(view) {
    ['login', 'list-view', 'edit-view'].forEach(function (id) { $(id).hidden = id !== view; });
    $('logout').hidden = view === 'login';
    $('who').textContent = view === 'login' ? '' : ((getSession() || {}).email || '');
  }

  function showLogin(msg) {
    $('anon-wrap').hidden = !!getAnon();
    $('anon').value = '';
    setMsg('login-msg', msg || '', msg ? 'err' : '');
    show('login');
  }

  function logout() {
    sessionStorage.removeItem(SESSION_KEY);
    showLogin();
  }

  $('logout').addEventListener('click', logout);

  $('login-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var anon = $('anon').value.trim();
    if (anon) localStorage.setItem(ANON_KEY, anon);
    if (!getAnon()) { setMsg('login-msg', 'Vendos çelësin publik (anon).', 'err'); return; }
    var email = $('email').value.trim();
    setMsg('login-msg', 'Duke hyrë…');
    authRequest('password', { email: email, password: $('password').value })
      .then(function (r) {
        if (!r.ok) throw new Error('Email ose fjalëkalim i gabuar.');
        return r.json();
      })
      .then(function (tok) {
        saveSession(tok, email);
        return api('/rest/v1/rpc/is_ads_admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
          .then(jsonOrThrow);
      })
      .then(function (isAdmin) {
        $('password').value = '';
        if (isAdmin !== true) {
          sessionStorage.removeItem(SESSION_KEY);
          throw new Error('Ky përdorues nuk është admin i reklamave.');
        }
        return loadList();
      })
      .catch(function (e) {
        sessionStorage.removeItem(SESSION_KEY);
        $('anon-wrap').hidden = !!getAnon();
        setMsg('login-msg', e.message, 'err');
      });
  });

  // ---------- list ----------
  function statusOf(ad) {
    if (ad.status === 'active' && new Date(ad.ends_at) < new Date()) return 'expired';
    return ad.status;
  }

  function targetText(ad) {
    if (ad.placement === 'home') return 'globale';
    if (ad.stop_ids && ad.stop_ids.length) return 'stacione: ' + ad.stop_ids.join(', ');
    if (ad.lat != null) return 'zonë ' + ad.radius_m + ' m';
    return 'globale';
  }

  function fmtDate(iso) {
    var d = new Date(iso);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function loadList() {
    show('list-view');
    setMsg('list-msg', 'Duke ngarkuar…');
    return Promise.all([
      fetchAll('/rest/v1/ads?select=*&order=created_at.desc'),
      fetchAll('/rest/v1/ad_stats?select=ad_id,impressions,clicks,directions')
    ]).then(function (res) {
      ads = res[0];
      stats = {};
      res[1].forEach(function (s) {
        var t = stats[s.ad_id] || (stats[s.ad_id] = { i: 0, c: 0, d: 0 });
        t.i += s.impressions; t.c += s.clicks; t.d += s.directions || 0;
      });
      renderList();
      setMsg('list-msg', ads.length ? '' : 'Nuk ka reklama ende.');
    }).catch(function (e) { setMsg('list-msg', e.message, 'err'); });
  }

  function renderList() {
    var body = $('ads-body');
    body.textContent = '';
    ads.forEach(function (ad) {
      var st = statusOf(ad);
      var t = stats[ad.id] || { i: 0, c: 0, d: 0 };
      var toggle = el('button', { type: 'button', text: ad.status === 'active' ? 'Ndalo' : 'Aktivizo' });
      toggle.addEventListener('click', function () {
        setStatus(ad, ad.status === 'active' ? 'paused' : 'active');
      });
      var edit = el('button', { type: 'button', text: 'Ndrysho' });
      edit.addEventListener('click', function () { openEditor(ad); });
      var del = el('button', { type: 'button', text: 'Fshij' });
      del.addEventListener('click', function () { removeAd(ad); });
      body.appendChild(el('tr', null, [
        el('td', { text: ad.advertiser }),
        el('td', { text: ad.title }),
        el('td', { text: ad.placement === 'home' ? 'home' : 'stacion' }),
        el('td', { text: targetText(ad) }),
        el('td', { text: fmtDate(ad.starts_at) + ' → ' + fmtDate(ad.ends_at) }),
        el('td', null, [el('span', { class: 'tag ' + st, text: st === 'expired' ? 'skaduar' : st })]),
        el('td', { class: 'num', text: String(t.i) }),
        el('td', { class: 'num', text: String(t.c) }),
        el('td', { class: 'num', text: String(t.d) }),
        el('td', { class: 'actions' }, [edit, toggle, del])
      ]));
    });
    var sel = $('report-advertiser');
    sel.textContent = '';
    Array.from(new Set(ads.map(function (a) { return a.advertiser; }))).sort().forEach(function (name) {
      sel.appendChild(el('option', { value: name, text: name }));
    });
  }

  function setStatus(ad, status) {
    api('/rest/v1/ads?id=eq.' + encodeURIComponent(ad.id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ status: status })
    }).then(jsonOrThrow).then(loadList).catch(function (e) { setMsg('list-msg', e.message, 'err'); });
  }

  function removeAd(ad) {
    if (!window.confirm('Të fshihet reklama "' + ad.title + '" dhe statistikat e saj? Kjo nuk kthehet.')) return;
    api('/rest/v1/ads?id=eq.' + encodeURIComponent(ad.id), {
      method: 'DELETE', headers: { Prefer: 'return=minimal' }
    }).then(jsonOrThrow).then(loadList).catch(function (e) { setMsg('list-msg', e.message, 'err'); });
  }

  // ---------- CSV report ----------
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    var s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula guard
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  $('report-csv').addEventListener('click', function () {
    var name = $('report-advertiser').value;
    if (!name) return;
    var cols = ['advertiser', 'title', 'day', 'impressions', 'clicks', 'directions', 'ctr_percent'];
    fetchAll('/rest/v1/ad_report?select=' + cols.join(',') + '&advertiser=eq.' + encodeURIComponent(name) + '&order=day.asc')
      .then(function (rows) {
        var lines = [cols.join(',')].concat(rows.map(function (r) {
          return cols.map(function (c) { return csvCell(r[c]); }).join(',');
        }));
        var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        var a = el('a', { download: 'raport-' + name.replace(/[^A-Za-z0-9._-]+/g, '_') + '.csv' });
        a.href = URL.createObjectURL(blob);
        document.body.appendChild(a);
        a.click();
        a.remove();
        setMsg('list-msg', rows.length ? '' : 'Ky biznes nuk ka ende statistika.');
      }).catch(function (e) { setMsg('list-msg', e.message, 'err'); });
  });

  // ---------- editor ----------
  function parsePair(text) {
    var m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text || '');
    if (!m) return null;
    var a = parseFloat(m[1]), b = parseFloat(m[2]);
    return Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : null;
  }

  function targetMode() {
    return document.querySelector('input[name=target]:checked').value;
  }

  function syncTargetUi() {
    var home = $('f-placement').value === 'home';
    $('target-set').disabled = home;
    var mode = home ? 'global' : targetMode();
    $('t-stops').hidden = mode !== 'stops';
    $('t-zone').hidden = mode !== 'zone';
  }

  function imageUrl(path) {
    return path ? BASE + '/storage/v1/object/public/' + BUCKET + '/' + encodeURI(path) : '';
  }

  function renderPreview() {
    var box = $('preview');
    box.textContent = '';
    var src = pendingImage ? pendingImage.dataUrl : (editing && editing.image_path ? imageUrl(editing.image_path) : '');
    var title = $('f-title').value || 'Titulli i reklamës';
    var btns = [];
    if ($('f-cta').value) btns.push(el('span', { class: 'pill', text: $('f-cta').value }));
    if (parsePair($('f-place').value)) btns.push(el('span', { class: 'pill alt', text: 'Udhëzime' }));
    var textCol = el('div', null, [
      el('div', { class: 't', text: title }),
      $('f-body').value ? el('div', { class: 'b', text: $('f-body').value }) : null,
      $('f-address').value ? el('div', { class: 'a', text: $('f-address').value }) : null,
      btns.length ? el('div', { class: 'btns' }, btns) : null
    ]);
    var img = el('img', { alt: '' });
    if (src) img.src = src;
    box.appendChild(el('div', { class: 'ad-card' }, [img, textCol, el('span', { class: 'label', text: 'Reklamë' })]));
  }

  function openEditor(ad) {
    editing = ad || null;
    pendingImage = null;
    $('ad-form').reset();
    $('f-image').value = '';
    setMsg('edit-msg', '');
    $('edit-title').textContent = ad ? 'Ndrysho reklamën' : 'Reklamë e re';
    var today = new Date();
    var inMonth = new Date(today.getTime() + 30 * 86400000);
    $('f-start').value = fmtDate(today);
    $('f-end').value = fmtDate(inMonth);
    document.querySelector('input[name=target][value=global]').checked = true;
    if (ad) {
      $('f-advertiser').value = ad.advertiser;
      $('f-status').value = ad.status;
      $('f-title').value = ad.title;
      $('f-cta').value = ad.cta || '';
      $('f-body').value = ad.body || '';
      $('f-link').value = ad.link_url;
      $('f-address').value = ad.address || '';
      $('f-place').value = ad.place_lat != null ? ad.place_lat + ', ' + ad.place_lon : '';
      $('f-start').value = fmtDate(ad.starts_at);
      $('f-end').value = fmtDate(ad.ends_at);
      $('f-placement').value = ad.placement;
      $('f-weight').value = ad.weight;
      if (ad.stop_ids && ad.stop_ids.length) {
        document.querySelector('input[name=target][value=stops]').checked = true;
        $('f-stops').value = ad.stop_ids.join(', ');
      } else if (ad.lat != null) {
        document.querySelector('input[name=target][value=zone]').checked = true;
        $('f-zone').value = ad.lat + ', ' + ad.lon;
        $('f-radius').value = ad.radius_m;
      }
      document.querySelectorAll('input[name=lang]').forEach(function (c) {
        c.checked = !!(ad.lang && ad.lang.indexOf(c.value) !== -1);
      });
    }
    $('image-state').textContent = ad && ad.image_path ? 'Imazhi aktual: ' + ad.image_path + ' (zgjidh skedar tjetër për ta zëvendësuar)' : 'Pa imazh.';
    syncTargetUi();
    renderPreview();
    show('edit-view');
  }

  $('new-ad').addEventListener('click', function () { openEditor(null); });
  $('cancel').addEventListener('click', function () { show('list-view'); });
  $('f-placement').addEventListener('change', function () { syncTargetUi(); renderPreview(); });
  document.querySelectorAll('input[name=target]').forEach(function (r) { r.addEventListener('change', syncTargetUi); });
  ['f-title', 'f-cta', 'f-body', 'f-address', 'f-place'].forEach(function (id) {
    $(id).addEventListener('input', renderPreview);
  });

  $('f-image').addEventListener('change', function () {
    var f = $('f-image').files[0];
    pendingImage = null;
    if (!f) { $('image-state').textContent = ''; renderPreview(); return; }
    if (!IMAGE_TYPES[f.type]) { $('image-state').textContent = 'Lejohen vetëm JPEG, PNG ose WebP.'; $('f-image').value = ''; return; }
    if (f.size > MAX_IMAGE) {
      $('image-state').textContent = 'Imazhi është ' + Math.round(f.size / 1024) + ' KB; maksimumi është 512 KB.';
      $('f-image').value = '';
      return;
    }
    var rd = new FileReader();
    rd.onload = function () {
      pendingImage = { file: f, dataUrl: rd.result };
      $('image-state').textContent = f.name + ' (' + Math.round(f.size / 1024) + ' KB)';
      renderPreview();
    };
    rd.readAsDataURL(f);
  });

  function buildPayload() {
    var p = {};
    p.advertiser = $('f-advertiser').value.trim();
    p.title = $('f-title').value.trim();
    p.cta = $('f-cta').value.trim() || null;
    p.body = $('f-body').value.trim() || null;
    p.link_url = $('f-link').value.trim();
    p.address = $('f-address').value.trim() || null;
    p.status = $('f-status').value;
    p.placement = $('f-placement').value;
    p.weight = parseInt($('f-weight').value, 10);

    if (!p.advertiser) throw new Error('Shkruaj biznesin.');
    if (!p.title) throw new Error('Shkruaj titullin.');
    if (!LINK_RE.test(p.link_url)) throw new Error('Lidhja duhet të jetë https://… ose tel:+355… (pa hapësira).');
    if (!(p.weight >= 1 && p.weight <= 100)) throw new Error('Pesha duhet të jetë 1–100.');

    var place = $('f-place').value.trim();
    if (place) {
      var pp = parsePair(place);
      if (!pp) throw new Error('Koordinatat e biznesit duhet të jenë "lat, lon", p.sh. 41.3275, 19.8187.');
      p.place_lat = pp[0]; p.place_lon = pp[1];
    } else { p.place_lat = null; p.place_lon = null; }

    var s = $('f-start').value, e = $('f-end').value;
    if (!s || !e) throw new Error('Zgjidh datat.');
    var sd = new Date(s + 'T00:00:00'), ed = new Date(e + 'T23:59:59');
    if (!(ed > sd)) throw new Error('Data e fundit duhet të jetë pas fillimit.');
    p.starts_at = sd.toISOString();
    p.ends_at = ed.toISOString();

    p.stop_ids = null; p.lat = null; p.lon = null; p.radius_m = null;
    var mode = p.placement === 'home' ? 'global' : targetMode();
    if (mode === 'stops') {
      var ids = $('f-stops').value.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      if (!ids.length) throw new Error('Shkruaj të paktën një ID stacioni.');
      ids.forEach(function (id) { if (!STOP_RE.test(id)) throw new Error('ID stacioni e pavlefshme: ' + id); });
      p.stop_ids = ids;
    } else if (mode === 'zone') {
      var z = parsePair($('f-zone').value);
      var r = parseInt($('f-radius').value, 10);
      if (!z) throw new Error('Qendra e zonës duhet të jetë "lat, lon".');
      if (!(r >= 50 && r <= 20000)) throw new Error('Rrezja duhet të jetë 50–20000 m.');
      p.lat = z[0]; p.lon = z[1]; p.radius_m = r;
    }

    var langs = Array.from(document.querySelectorAll('input[name=lang]:checked')).map(function (c) { return c.value; });
    p.lang = langs.length ? langs : null;
    return p;
  }

  function uploadImage() {
    if (!pendingImage) return Promise.resolve(editing ? editing.image_path : null);
    var f = pendingImage.file;
    var name = (window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now())) + '.' + IMAGE_TYPES[f.type];
    return api('/storage/v1/object/' + BUCKET + '/' + name, {
      method: 'POST', headers: { 'Content-Type': f.type, 'x-upsert': 'false' }, body: f
    }).then(jsonOrThrow).then(function () { return name; });
  }

  $('ad-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var payload;
    try { payload = buildPayload(); } catch (e) { setMsg('edit-msg', e.message, 'err'); return; }
    $('save').disabled = true;
    setMsg('edit-msg', 'Duke ruajtur…');
    uploadImage().then(function (path) {
      payload.image_path = path || null;
      var url = '/rest/v1/ads' + (editing ? '?id=eq.' + encodeURIComponent(editing.id) : '');
      return api(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(payload)
      }).then(jsonOrThrow);
    }).then(function () {
      return loadList();
    }).catch(function (e) {
      setMsg('edit-msg', e.message, 'err');
    }).then(function () { $('save').disabled = false; });
  });

  // ---------- start ----------
  if (getSession() && getAnon()) {
    loadList().catch(function () { showLogin(); });
  } else {
    showLogin();
  }
})();
