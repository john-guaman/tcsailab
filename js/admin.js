/* TCS AI Lab - panel de facultad (login, boveda cifrada, usuarios, CRUD y publicacion en GitHub) */
(function () {
  'use strict';
  var T = window.TCS, C = window.TCSC, Store = window.TCSStore;
  var esc = T.esc, icon = T.icon;
  var $ = function (id) { return document.getElementById(id); };
  var ADMIN_DOMAIN = /^[^\s@]+@tcs\.com$/i;

  var TYPES = [
    ['link', 'Enlace'], ['doc', 'Documento / archivo'], ['repo', 'Repositorio Git'],
    ['code', 'Código / comandos'], ['image', 'Imagen'], ['note', 'Nota de texto']
  ];
  var TYPE_ICON = { link: 'link', doc: 'doc', repo: 'repo', code: 'code', image: 'image', note: 'note' };
  var LANGS = ['bash', 'powershell', 'python', 'javascript', 'json', 'yaml', 'sql', 'text'];
  var MAX_UPLOAD = 25 * 1024 * 1024;
  var enc8 = new TextEncoder(), dec8 = new TextDecoder();

  var S = {
    vault: null, loadedStamp: '', data: null, adm: null, keys: null, me: null, priv: null, loginPw: null,
    selected: null, pending: {}, assetUrls: {}, dirty: false, busy: false, uploadTarget: null,
    cfg: { owner: '', repo: '', branch: 'main' }
  };

  /* ---------- configuracion local (solo repo/rama; el token vive cifrado en la boveda) ---------- */
  function detectRepo() {
    var m = /^([^.]+)\.github\.io$/i.exec(location.hostname);
    if (!m) return { owner: '', repo: '' };
    var seg = location.pathname.split('/').filter(Boolean)[0];
    return { owner: m[1], repo: (seg && !/\.html$/i.test(seg)) ? seg : m[1] + '.github.io' };
  }
  function loadCfg() {
    var d = detectRepo(), saved = {};
    try { saved = JSON.parse(localStorage.getItem('tcsailab:cfg') || '{}'); } catch (e) { saved = {}; }
    S.cfg.owner = saved.owner || d.owner; S.cfg.repo = saved.repo || d.repo; S.cfg.branch = saved.branch || 'main';
  }
  function saveCfg() { try { localStorage.setItem('tcsailab:cfg', JSON.stringify(S.cfg)); } catch (e) { /* ignorar */ } }

  /* ---------- utilidades ---------- */
  function toast(msg, kind, ms) {
    var t = document.createElement('div');
    t.className = 'toast ' + (kind || ''); t.textContent = msg;
    $('toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 3200);
  }
  function setPath(obj, path, val) {
    var k = path.split('.'), o = obj;
    for (var i = 0; i < k.length - 1; i++) { if (!o[k[i]]) o[k[i]] = {}; o = o[k[i]]; }
    o[k[k.length - 1]] = val;
  }
  function normalize(d) {
    var def = T.defaultData();
    d = d && typeof d === 'object' ? d : def;
    d.site = Object.assign({}, def.site, d.site || {});
    d.classes = Array.isArray(d.classes) ? d.classes : [];
    d.classes.forEach(function (c) {
      c.id = c.id || T.uid('c');
      c.title = c.title || ''; c.description = c.description || ''; c.image = c.image || ''; c.imageFile = c.imageFile || null;
      c.visible = !!c.visible;
      c.schedule = Object.assign({ mode: 'always', timezone: d.site.timezone, start: '', end: '', days: [1, 2, 3, 4, 5], dateFrom: '', dateTo: '' }, c.schedule || {});
      c.resources = Array.isArray(c.resources) ? c.resources : [];
      c.resources.forEach(function (r) {
        r.id = r.id || T.uid('r'); r.type = r.type || 'link';
        r.title = r.title || ''; r.description = r.description || ''; r.url = r.url || ''; r.file = r.file || null; r.code = r.code || ''; r.lang = r.lang || 'bash';
      });
    });
    return d;
  }
  function cur() { return S.data.classes.filter(function (c) { return c.id === S.selected; })[0] || null; }
  function idxOf(id) { for (var i = 0; i < S.data.classes.length; i++) if (S.data.classes[i].id === id) return i; return -1; }
  function siteTz() { return S.data.site.timezone || T.DEFAULT_TZ; }
  function dirty() { S.dirty = true; renderTop(); }
  function fmtSize(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function fetchVault() {
    return fetch('data/vault.json?v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  /* ---------- API de GitHub ---------- */
  async function api(path, opts) {
    opts = opts || {};
    var headers = { 'Accept': opts.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (S.adm && S.adm.token) headers.Authorization = 'Bearer ' + S.adm.token;
    if (opts.body) headers['Content-Type'] = 'application/json';
    var r = await fetch('https://api.github.com' + path, { method: opts.method || 'GET', headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
    var txt = await r.text(), j = null;
    if (!r.ok) {
      try { j = JSON.parse(txt); } catch (e) { j = null; }
      var err = new Error((j && j.message) || ('HTTP ' + r.status)); err.status = r.status; throw err;
    }
    if (opts.raw) return txt;
    try { return JSON.parse(txt); } catch (e) { return null; }
  }
  function repoPath() { return '/repos/' + encodeURIComponent(S.cfg.owner) + '/' + encodeURIComponent(S.cfg.repo); }
  function filePath(p) { return repoPath() + '/contents/' + p.split('/').map(encodeURIComponent).join('/'); }

  /* ---------- modales ---------- */
  function modal(opts) {
    return new Promise(function (resolve) {
      var ov = document.createElement('div');
      ov.className = 'overlay';
      ov.innerHTML = '<div class="modal ' + (opts.wide ? 'wide' : '') + '" role="dialog" aria-modal="true"><div class="mh"><h3>' + esc(opts.title) + '</h3>' +
        (opts.locked ? '' : '<button class="btn ghost icon" data-x type="button" aria-label="Cerrar">' + icon('x') + '</button>') + '</div>' +
        '<div class="mb">' + opts.body + '</div><div class="mf"></div></div>';
      var mf = ov.querySelector('.mf'), errBox = null;
      function showErr(m) {
        if (!errBox) { errBox = document.createElement('p'); errBox.className = 'auth-err'; errBox.style.margin = '0 22px 0'; ov.querySelector('.mb').appendChild(errBox); }
        errBox.textContent = m;
      }
      (opts.buttons || [{ label: 'Cerrar', value: null }]).forEach(function (b) {
        var el = document.createElement('button');
        el.type = 'button'; el.className = 'btn ' + (b.cls || ''); el.textContent = b.label;
        el.addEventListener('click', async function () {
          var val = b.value;
          if (b.collect) {
            el.disabled = true;
            try { val = await b.collect(ov, showErr); } catch (e) { showErr(e.message || String(e)); el.disabled = false; return; }
            el.disabled = false;
            if (val === false) return;
          }
          ov.remove(); resolve(val);
        });
        mf.appendChild(el);
      });
      var x = ov.querySelector('[data-x]');
      if (x) x.addEventListener('click', function () { ov.remove(); resolve(null); });
      if (!opts.locked) ov.addEventListener('mousedown', function (e) { if (e.target === ov) { ov.remove(); resolve(null); } });
      $('modalRoot').appendChild(ov);
      if (opts.onOpen) opts.onOpen(ov);
    });
  }
  function confirmDlg(title, msg, okLabel, danger) {
    return modal({
      title: title, body: '<p style="margin:6px 0 4px;color:var(--ink-2)">' + esc(msg) + '</p>',
      buttons: [{ label: 'Cancelar', value: false }, { label: okLabel || 'Aceptar', value: true, cls: danger ? 'danger' : 'primary' }]
    }).then(function (v) { return !!v; });
  }

  /* ---------- acceso (login de administrador) ---------- */
  function brandHeader() {
    return '<header class="topbar"><a class="brand" href="./"><img class="tcs" src="assets/tcs-logo.svg" alt="Tata Consultancy Services"></a>' +
      '<strong style="font-size:15px;color:var(--ink-2)">Panel de facultad</strong><div class="spacer"></div><img class="tata" src="assets/tata-logo.svg" alt="Tata"></header>';
  }
  function showGate(msg) {
    var old = $('gate'); if (old) old.remove();
    var g = document.createElement('div'); g.className = 'gate'; g.id = 'gate';
    g.innerHTML = brandHeader() + '<div class="gate-body"><section class="auth-card" style="margin:0;width:min(430px,100%)">' +
      '<h2>Acceso de facilitadores</h2><p class="hint" style="margin:0 0 16px">Solo cuentas de administrador autorizadas. Todo el contenido se descifra en tu navegador.</p>' +
      '<form id="gForm"><div class="row"><label class="f">Correo<input type="text" id="gUser" autocomplete="username" autocapitalize="none" spellcheck="false" required></label></div>' +
      '<div class="row"><label class="f">Clave<input type="password" id="gPass" autocomplete="current-password" required></label></div>' +
      '<label class="switch" style="margin:2px 0 14px"><input type="checkbox" id="gRem"><span class="track"></span><span style="font-size:14px">Recordar en este equipo <small style="color:var(--muted)">(no en equipos compartidos)</small></span></label>' +
      '<p id="gErr" class="auth-err" role="alert"' + (msg ? '' : ' hidden') + '>' + esc(msg || '') + '</p>' +
      '<button class="btn primary" id="gBtn" type="submit" style="width:100%;justify-content:center">Entrar</button></form>' +
      '<p class="hint" style="margin:14px 0 0;text-align:center"><a href="./">Volver al sitio</a></p></section></div>';
    document.body.appendChild(g);
    $('gForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = $('gBtn'), err = $('gErr');
      err.hidden = true; btn.disabled = true; btn.textContent = 'Verificando...';
      try {
        var user = $('gUser').value, pass = $('gPass').value;
        var vault = await fetchVault(), id = await C.userId(user), rec = vault.users[id];
        if (!rec || rec.role !== 'admin') throw new Error('bad');
        var priv = await C.openUser(rec, id, pass);
        await finishUnlock(vault, id, priv, C.norm(user), pass, $('gRem').checked);
      } catch (ex) {
        err.hidden = false;
        err.textContent = (ex && ex.message && ex.message.indexOf('HTTP') === 0) ? 'No se pudo contactar el sitio.' : 'Correo o clave incorrectos, o no es una cuenta de administrador.';
        btn.disabled = false; btn.textContent = 'Entrar';
      }
    });
    $('gUser').focus();
  }

  async function finishUnlock(vault, id, priv, username, password, remember) {
    var rec = vault.users[id];
    var keys = await C.unwrapKeys(rec, priv);
    if (!keys.ak) throw new Error('bad');
    var content = await C.decryptJson(keys.vk, vault.content);
    var adm = await C.decryptJson(keys.ak, vault.admin);
    adm.users = adm.users || []; adm.drafts = adm.drafts || []; adm.order = adm.order || []; adm.token = adm.token || '';
    var all = (content.classes || []).concat(adm.drafts), pos = {};
    adm.order.forEach(function (cid, i) { pos[cid] = i; });
    all.sort(function (a, b) { return (pos[a.id] == null ? 9999 : pos[a.id]) - (pos[b.id] == null ? 9999 : pos[b.id]); });
    S.vault = vault; S.loadedStamp = vault.updated || ''; S.keys = keys; S.adm = adm; S.priv = priv; S.loginPw = password || null;
    S.me = { id: id, username: username };
    S.data = normalize({ site: content.site, classes: all });
    S.selected = S.data.classes[0] ? S.data.classes[0].id : null;
    S.dirty = false;
    if (remember) { try { await Store.set('admin', { id: id, username: username, priv: priv }); } catch (e) { toast('No se pudo recordar la sesión', 'bad'); } }
    var g = $('gate'); if (g) g.remove();
    renderAll();
    var mine = adm.users.filter(function (u) { return u.id === id; })[0];
    if (mine && mine.mustChange) firstRun();
  }

  /* ---------- primer ingreso: clave propia + token ---------- */
  function strengthHint(pw) { return C.passwordProblem(pw); }

  async function firstRun() {
    var needsTok = !S.adm.token, needsOld = !S.loginPw;
    var res = await modal({
      title: 'Configuración inicial', locked: true,
      body: '<p style="color:var(--ink-2);font-size:14px;margin-top:2px">Estás usando una clave temporal. Define tu propia clave para continuar.</p>' +
        (needsOld ? '<div class="row"><label class="f">Clave temporal actual<input type="password" id="f_old" autocomplete="off"></label></div>' : '') +
        '<div class="row two"><label class="f">Nueva clave<input type="password" id="f_new" autocomplete="new-password"></label>' +
        '<label class="f">Repite la nueva clave<input type="password" id="f_new2" autocomplete="new-password"></label></div>' +
        '<p class="hint" style="margin-top:-6px">Mínimo 12 caracteres. Mejor una frase larga: es lo único que protege el contenido si alguien descarga el sitio.</p>' +
        (needsTok ? '<div class="row"><label class="f">Token de GitHub para publicar <small>Fine-grained, solo este repositorio, permiso Contents: Read and write. Se guarda cifrado en la bóveda y solo lo ven los administradores.</small>' +
          '<input type="password" id="f_tok" autocomplete="off" placeholder="github_pat_..."></label></div>' : ''),
      buttons: [{
        label: 'Guardar y continuar', cls: 'primary',
        collect: async function (ov, showErr) {
          var np = ov.querySelector('#f_new').value, np2 = ov.querySelector('#f_new2').value;
          var old = needsOld ? ov.querySelector('#f_old').value : S.loginPw;
          if (np !== np2) { showErr('Las claves nuevas no coinciden.'); return false; }
          var pr = strengthHint(np); if (pr) { showErr(pr); return false; }
          if (np === old) { showErr('La nueva clave debe ser distinta de la temporal.'); return false; }
          var tok = needsTok ? ov.querySelector('#f_tok').value.trim() : S.adm.token;
          if (!tok) { showErr('Pega el token de GitHub para poder publicar.'); return false; }
          var rec2;
          try { rec2 = await C.changePassword(S.vault.users[S.me.id], S.me.id, old, np); }
          catch (e) { showErr('La clave temporal no es correcta.'); return false; }
          var prev = S.adm.token; S.adm.token = tok;
          try { var info = await api(repoPath()); if (!(info.permissions && info.permissions.push)) throw new Error('El token no tiene permiso de escritura en ' + S.cfg.owner + '/' + S.cfg.repo + '.'); }
          catch (e) { S.adm.token = prev; showErr(e.status === 401 ? 'GitHub rechazó el token (inválido o vencido).' : (e.status === 404 ? 'El token no tiene acceso a ' + S.cfg.owner + '/' + S.cfg.repo + '.' : e.message)); return false; }
          return { rec: rec2 };
        }
      }]
    });
    S.vault.users[S.me.id] = res.rec;
    var mine = S.adm.users.filter(function (u) { return u.id === S.me.id; })[0];
    if (mine) { mine.mustChange = false; delete mine.temp; }
    S.loginPw = null; dirty();
    await publish(true);
  }

  /* ---------- usuarios y accesos ---------- */
  function nextViewerName() {
    var n = 1, names = S.adm.users.map(function (u) { return u.username; });
    while (names.indexOf('ailab-' + ('0' + n).slice(-2)) >= 0) n++;
    return 'ailab-' + ('0' + n).slice(-2);
  }
  async function addUser(username, role) {
    username = C.norm(username);
    if (!username) throw new Error('Escribe un usuario.');
    if (role === 'admin' && !ADMIN_DOMAIN.test(username)) throw new Error('Los administradores deben usar un correo @tcs.com.');
    var id = await C.userId(username);
    if (S.vault.users[id]) throw new Error('Ese usuario ya existe.');
    var pw = role === 'admin' ? C.genPassword(5, 4) : C.genPassword(4, 4);
    var r = await C.createUser({ username: username, password: pw, role: role, vk: S.keys.vk, ak: S.keys.ak });
    S.vault.users[r.id] = r.rec;
    var entry = { id: r.id, username: username, role: role, created: new Date().toISOString() };
    if (role === 'viewer') entry.password = pw; else { entry.mustChange = true; entry.temp = pw; }
    S.adm.users.push(entry);
    dirty();
    return entry;
  }
  async function removeUser(id) {
    var u = S.adm.users.filter(function (x) { return x.id === id; })[0];
    if (!u) return;
    delete S.vault.users[id];
    S.adm.users = S.adm.users.filter(function (x) { return x.id !== id; });
    var newVk = C.genKey(), newAk = u.role === 'admin' ? C.genKey() : null;
    S.vault.users = await C.rewrapAll(S.vault.users, newVk, newAk);
    S.keys.vk = newVk; if (newAk) S.keys.ak = newAk;
    dirty();
  }
  async function resetViewer(id) {
    var u = S.adm.users.filter(function (x) { return x.id === id; })[0];
    var pw = C.genPassword(4, 4);
    S.vault.users[id] = await C.changePassword(S.vault.users[id], id, u.password, pw);
    u.password = pw; dirty();
  }

  function csvOf() {
    var rows = [['usuario', 'clave', 'rol']];
    S.adm.users.forEach(function (u) { rows.push([u.username, u.role === 'viewer' ? u.password : (u.mustChange ? u.temp : '(definida por la persona)'), u.role === 'viewer' ? 'visualizador' : 'administrador']); });
    return rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
  }

  function usersDialog() {
    var ov = document.createElement('div'); ov.className = 'overlay';
    var note = '';
    function draw() {
      var rows = S.adm.users.map(function (u) {
        var isMe = u.id === S.me.id, pw;
        if (u.role === 'viewer') pw = '<code>' + esc(u.password) + '</code> <button class="btn ghost sm" data-cp="' + esc(u.id) + '" type="button" title="Copiar">' + icon('copy', 14) + '</button>';
        else pw = u.mustChange ? '<code>' + esc(u.temp || '') + '</code> <small>(temporal)</small>' : '<small style="color:var(--muted)">definida por la persona</small>';
        var acts = '';
        if (u.role === 'viewer') acts += '<button class="btn sm" data-reset="' + esc(u.id) + '" type="button">Nueva clave</button> ';
        acts += isMe ? '<small style="color:var(--muted)">tú</small>' : '<button class="btn sm danger" data-del="' + esc(u.id) + '" type="button">Eliminar</button>';
        return '<tr><td><b>' + esc(u.username) + '</b></td><td>' + (u.role === 'admin' ? '<span class="badge info">Administrador</span>' : '<span class="badge">Visualizador</span>') + '</td><td>' + pw + '</td><td style="text-align:right;white-space:nowrap">' + acts + '</td></tr>';
      }).join('');
      ov.innerHTML = '<div class="modal wide" role="dialog"><div class="mh"><h3>Usuarios y accesos</h3><button class="btn ghost icon" data-close type="button">' + icon('x') + '</button></div><div class="mb">' +
        (S.dirty ? '<div class="notice warn">Hay cambios sin publicar. Los accesos nuevos o eliminados solo toman efecto cuando pulses <b>Publicar</b>.</div>' : '') +
        (note ? '<div class="notice">' + note + '</div>' : '') +
        '<table class="utable"><thead><tr><th>Usuario</th><th>Rol</th><th>Clave</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<div class="row two" style="margin-top:18px"><div><label class="f">Nuevo visualizador<div class="upl"><input type="text" id="u_v" value="' + esc(nextViewerName()) + '" autocomplete="off"><button class="btn primary" data-addv type="button">Crear</button></div></label></div>' +
        '<div><label class="f">Nuevo administrador (correo @tcs.com)<div class="upl"><input type="text" id="u_a" placeholder="nombre@tcs.com" autocomplete="off"><button class="btn primary" data-adda type="button">Crear</button></div></label></div></div>' +
        '<p class="hint">Los visualizadores ven el material. Los administradores además editan, publican y gestionan accesos. Al eliminar a alguien se rotan las claves de cifrado.</p>' +
        '</div><div class="mf"><button class="btn" data-csv type="button">' + icon('download', 16) + 'Descargar credenciales (CSV)</button><button class="btn primary" data-close type="button">Listo</button></div></div>';
    }
    ov.addEventListener('click', async function (e) {
      var b = e.target.closest('button'); if (!b) return;
      try {
        if (b.hasAttribute('data-close')) { ov.remove(); renderTop(); return; }
        if (b.dataset.cp) { var u = S.adm.users.filter(function (x) { return x.id === b.dataset.cp; })[0]; await navigator.clipboard.writeText(u.password); toast('Clave copiada', 'ok'); return; }
        if (b.hasAttribute('data-csv')) {
          var blob = new Blob(['﻿' + csvOf() + '\r\n'], { type: 'text/csv' });
          var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'credenciales-tcsailab.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500); return;
        }
        b.disabled = true;
        if (b.hasAttribute('data-addv')) { var e1 = await addUser(ov.querySelector('#u_v').value, 'viewer'); note = 'Visualizador <b>' + esc(e1.username) + '</b> creado.'; }
        else if (b.hasAttribute('data-adda')) { var e2 = await addUser(ov.querySelector('#u_a').value, 'admin'); note = 'Administrador <b>' + esc(e2.username) + '</b> creado. Clave temporal: <code>' + esc(e2.temp) + '</code> (deberá cambiarla en su primer ingreso).'; }
        else if (b.dataset.reset) { await resetViewer(b.dataset.reset); note = 'Clave regenerada. Actualiza el equipo donde se usaba esa cuenta.'; }
        else if (b.dataset.del) {
          var du = S.adm.users.filter(function (x) { return x.id === b.dataset.del; })[0];
          if (!(await confirmDlg('Eliminar acceso', 'Se eliminará el acceso de "' + du.username + '" y se rotarán las claves de cifrado. Toma efecto al publicar.', 'Eliminar', true))) { b.disabled = false; return; }
          await removeUser(b.dataset.del); note = 'Acceso de <b>' + esc(du.username) + '</b> eliminado.';
        }
        draw();
      } catch (ex) { note = '<b style="color:var(--bad)">' + esc(ex.message || String(ex)) + '</b>'; draw(); }
    });
    draw(); $('modalRoot').appendChild(ov);
  }

  async function changeMyPassword() {
    var res = await modal({
      title: 'Cambiar mi clave',
      body: '<div class="row"><label class="f">Clave actual<input type="password" id="c_old" autocomplete="current-password"></label></div>' +
        '<div class="row two"><label class="f">Nueva clave<input type="password" id="c_new" autocomplete="new-password"></label><label class="f">Repite la nueva clave<input type="password" id="c_new2" autocomplete="new-password"></label></div>',
      buttons: [{ label: 'Cancelar', value: null }, {
        label: 'Cambiar clave', cls: 'primary',
        collect: async function (ov, showErr) {
          var o = ov.querySelector('#c_old').value, n = ov.querySelector('#c_new').value, n2 = ov.querySelector('#c_new2').value;
          if (n !== n2) { showErr('Las claves nuevas no coinciden.'); return false; }
          var pr = strengthHint(n); if (pr) { showErr(pr); return false; }
          try { return await C.changePassword(S.vault.users[S.me.id], S.me.id, o, n); } catch (e) { showErr('La clave actual no es correcta.'); return false; }
        }
      }]
    });
    if (!res) return;
    S.vault.users[S.me.id] = res; dirty();
    toast('Clave cambiada. Pulsa Publicar para guardarla.', 'ok', 5000);
  }

  /* ---------- ajustes: GitHub y sitio ---------- */
  async function ghSettings(msg) {
    var c = S.cfg;
    var res = await modal({
      title: 'Conexión con GitHub',
      body: (msg ? '<div class="notice warn">' + esc(msg) + '</div>' : '') +
        '<p style="color:var(--ink-2);font-size:14px;margin-top:4px">El token se guarda <b>cifrado</b> dentro de la bóveda de administradores: ningún visualizador ni visitante puede leerlo.</p>' +
        '<div class="row two"><label class="f">Usuario u organización<input type="text" id="g_owner" value="' + esc(c.owner) + '" autocomplete="off"></label>' +
        '<label class="f">Repositorio<input type="text" id="g_repo" value="' + esc(c.repo) + '" autocomplete="off"></label></div>' +
        '<div class="row two"><label class="f">Rama<input type="text" id="g_branch" value="' + esc(c.branch) + '" autocomplete="off"></label>' +
        '<label class="f">Token de acceso<input type="password" id="g_token" value="' + esc(S.adm.token) + '" autocomplete="off" placeholder="github_pat_..."></label></div>' +
        '<details><summary style="cursor:pointer;font-weight:600;font-size:14px">Cómo crear el token</summary><ol>' +
        '<li>Entra a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a> con la cuenta dueña del repositorio.</li>' +
        '<li>Nombre: <code>tcsailab-admin</code>. Elige la expiración que prefieras.</li>' +
        '<li>En <b>Repository access</b> elige <b>Only select repositories</b> y marca este repositorio.</li>' +
        '<li>En <b>Repository permissions</b> pon <b>Contents: Read and write</b> (y, opcional, <b>Pages: Read</b>).</li></ol></details>',
      buttons: [{ label: 'Cancelar', value: null }, {
        label: 'Guardar', cls: 'primary',
        collect: async function (ov, showErr) {
          var v = { owner: ov.querySelector('#g_owner').value.trim(), repo: ov.querySelector('#g_repo').value.trim(), branch: ov.querySelector('#g_branch').value.trim() || 'main', token: ov.querySelector('#g_token').value.trim() };
          if (!v.owner || !v.repo) { showErr('Indica usuario y repositorio.'); return false; }
          if (v.token) {
            var prev = S.adm.token, po = S.cfg.owner, pr = S.cfg.repo; S.adm.token = v.token; S.cfg.owner = v.owner; S.cfg.repo = v.repo;
            try { var info = await api(repoPath()); if (!(info.permissions && info.permissions.push)) throw new Error('El token no tiene permiso de escritura en ese repositorio.'); }
            catch (e) { S.adm.token = prev; S.cfg.owner = po; S.cfg.repo = pr; showErr(e.status === 401 ? 'GitHub rechazó el token.' : (e.status === 404 ? 'Repositorio no encontrado o sin acceso para ese token.' : e.message)); return false; }
            S.adm.token = prev; S.cfg.owner = po; S.cfg.repo = pr;
          }
          return v;
        }
      }]
    });
    if (!res) return;
    S.cfg.owner = res.owner; S.cfg.repo = res.repo; S.cfg.branch = res.branch; saveCfg();
    if (res.token !== S.adm.token) { S.adm.token = res.token; dirty(); toast('Token verificado. Se guardará cifrado al publicar.', 'ok', 4500); }
    renderTop();
  }

  async function siteSettings() {
    var s = S.data.site, tzs = T.tzList();
    function opts(sel) {
      var h = '<optgroup label="Frecuentes">' + tzs.common.map(function (z) { return '<option' + (z === sel ? ' selected' : '') + '>' + esc(z) + '</option>'; }).join('') + '</optgroup>';
      if (tzs.rest.length) h += '<optgroup label="Todas">' + tzs.rest.map(function (z) { return '<option' + (z === sel ? ' selected' : '') + '>' + esc(z) + '</option>'; }).join('') + '</optgroup>';
      return h;
    }
    var res = await modal({
      title: 'Configuración del sitio',
      body: '<div class="row"><label class="f">Título del sitio<input type="text" id="s_title" value="' + esc(s.title) + '"></label></div>' +
        '<div class="row"><label class="f">Subtítulo<input type="text" id="s_sub" value="' + esc(s.subtitle) + '"></label></div>' +
        '<div class="row two"><label class="f">Zona horaria de referencia<select id="s_tz">' + opts(siteTz()) + '</select></label>' +
        '<label class="f">Texto del pie<input type="text" id="s_foot" value="' + esc(s.footer) + '"></label></div>' +
        '<p class="hint">El título, subtítulo y pie también van cifrados: antes del login solo se ve la marca.</p>',
      buttons: [{ label: 'Cancelar', value: null }, {
        label: 'Guardar', cls: 'primary',
        collect: function (ov) {
          return { title: ov.querySelector('#s_title').value.trim() || 'TCS AI Lab', subtitle: ov.querySelector('#s_sub').value.trim(), timezone: ov.querySelector('#s_tz').value, footer: ov.querySelector('#s_foot').value.trim() };
        }
      }]
    });
    if (!res) return;
    Object.assign(S.data.site, res); dirty(); renderAll();
  }

  /* ---------- render: barra superior y lista ---------- */
  function renderTop() {
    var pill = $('statusPill');
    if (S.busy) { pill.className = 'pill'; pill.textContent = 'Trabajando...'; }
    else if (!S.adm) { pill.className = 'pill'; pill.textContent = 'Sin sesión'; }
    else if (S.dirty) { pill.className = 'pill dirty'; pill.innerHTML = icon('save', 14) + 'Cambios sin publicar'; }
    else if (!S.adm.token) { pill.className = 'pill ro'; pill.innerHTML = icon('settings', 14) + 'Falta el token de GitHub'; }
    else { pill.className = 'pill ok'; pill.innerHTML = icon('check', 14) + 'Todo publicado'; }
    var b = $('topBtns');
    if (!b.firstChild) {
      b.innerHTML =
        '<span class="lock" title="El contenido se cifra en tu navegador antes de publicarse">' + icon('check', 14) + 'Cifrado</span>' +
        '<button class="btn" data-top="preview" type="button">' + icon('eye', 16) + 'Vista previa</button>' +
        '<button class="btn accent" data-top="publish" type="button">' + icon('globe', 16) + 'Publicar</button>';
    }
    b.querySelector('[data-top=publish]').disabled = S.busy || !S.adm;
  }

  function renderList() {
    var ul = $('classList');
    ul.innerHTML = '';
    if (!S.data.classes.length) { ul.innerHTML = '<li style="padding:6px 10px;color:var(--muted);font-size:13.5px">Aún no hay clases.</li>'; return; }
    S.data.classes.forEach(function (c) {
      var st = T.evaluate(c, new Date(), siteTz());
      var li = document.createElement('li');
      li.className = 'citem' + (c.id === S.selected ? ' active' : '');
      li.dataset.id = c.id;
      li.innerHTML = '<span class="dot ' + st.state + '"></span><div class="t"><b>' + esc(c.title || '(sin título)') + '</b><span class="badge ' +
        (st.state === 'visible' ? 'ok' : (st.state === 'scheduled' || st.state === 'outside' ? 'warn' : '')) + '">' + esc(st.label) + '</span></div>' +
        '<button class="btn ghost icon sm" data-eye="' + esc(c.id) + '" type="button" title="' + (c.visible ? 'Ocultar' : 'Mostrar') + '">' + icon(c.visible ? 'eye' : 'eyeoff', 17) + '</button>';
      ul.appendChild(li);
    });
  }

  /* ---------- render: editor ---------- */
  function tzSelect(sel, field) {
    var tzs = T.tzList(), all = tzs.common.concat(tzs.rest);
    var h = '<select data-f="' + field + '">';
    if (all.indexOf(sel) < 0) h += '<option selected>' + esc(sel) + '</option>';
    h += '<optgroup label="Frecuentes">' + tzs.common.map(function (z) { return '<option' + (z === sel ? ' selected' : '') + '>' + esc(z) + '</option>'; }).join('') + '</optgroup>';
    if (tzs.rest.length) h += '<optgroup label="Todas">' + tzs.rest.map(function (z) { return '<option' + (z === sel ? ' selected' : '') + '>' + esc(z) + '</option>'; }).join('') + '</optgroup>';
    return h + '</select>';
  }

  function statusHtml(c) {
    var st = T.evaluate(c, new Date(), siteTz()), p = st.now, s = c.schedule, warn = '';
    if (c.visible && s.mode === 'range' && s.start && s.end && s.start >= s.end) warn = '<br><b style="color:var(--bad)">La fecha final debe ser posterior a la inicial.</b>';
    if (c.visible && s.mode === 'recurring' && s.start && s.end && s.start === s.end) warn += '<br><small>Inicio y fin iguales: se considera todo el día.</small>';
    var priv = c.visible ? '' : '<br><small>Las clases ocultas se guardan solo en la bóveda de administradores: ni siquiera los visualizadores pueden descifrarlas.</small>';
    return '<div class="statusbox ' + st.state + '">' + icon('clock', 20) + '<div><b>Ahora mismo: ' + esc(st.label) + '</b>' + esc(st.reason) + warn + priv +
      '<br><small>Hora actual en ' + esc(st.tz) + ': ' + esc(T.DAY_LONG[p.dow]) + ' ' + esc(T.fmtLocal(p.local)) + '</small></div></div>';
  }

  function schedHtml(c) {
    var s = c.schedule, h = '';
    h += '<div class="row"><div class="seg" role="group" aria-label="Modo de programación">' +
      [['always', 'Siempre'], ['range', 'Rango de fechas y horas'], ['recurring', 'Horario recurrente']].map(function (m) {
        return '<button type="button" data-act="mode" data-mode="' + m[0] + '" class="' + (s.mode === m[0] ? 'on' : '') + '">' + m[1] + '</button>';
      }).join('') + '</div></div>';
    if (s.mode !== 'always') h += '<div class="row"><label class="f">Zona horaria del horario<small>Las horas de abajo se interpretan en esta zona.</small>' + tzSelect(s.timezone, 'schedule.timezone') + '</label></div>';
    if (s.mode === 'range') {
      h += '<div class="row two"><label class="f">Visible desde<input type="datetime-local" data-f="schedule.start" value="' + esc(s.start) + '"></label>' +
        '<label class="f">Visible hasta<input type="datetime-local" data-f="schedule.end" value="' + esc(s.end) + '"></label></div>' +
        '<p class="hint">Deja una de las dos vacía si no quieres límite en ese extremo.</p>';
    }
    if (s.mode === 'recurring') {
      var order = [1, 2, 3, 4, 5, 6, 0];
      h += '<div class="row"><div class="f">Días de la semana<div class="days">' + order.map(function (d) {
        return '<button type="button" data-act="day" data-day="' + d + '" class="' + (s.days.indexOf(d) >= 0 ? 'on' : '') + '" title="' + T.DAY_LONG[d] + '">' + T.DAY_SHORT[d] + '</button>';
      }).join('') + '</div></div></div>' +
        '<div class="row two"><label class="f">Desde la hora<input type="time" data-f="schedule.start" value="' + esc(s.start) + '"></label>' +
        '<label class="f">Hasta la hora<input type="time" data-f="schedule.end" value="' + esc(s.end) + '"></label></div>' +
        '<div class="row two"><label class="f">Válido desde el día <small>(opcional)</small><input type="date" data-f="schedule.dateFrom" value="' + esc(s.dateFrom) + '"></label>' +
        '<label class="f">Válido hasta el día <small>(opcional)</small><input type="date" data-f="schedule.dateTo" value="' + esc(s.dateTo) + '"></label></div>' +
        '<p class="hint">Si la hora final es menor que la inicial, el horario cruza la medianoche (por ejemplo 22:00 a 02:00).</p>';
    }
    h += '<div id="statusBox">' + statusHtml(c) + '</div>';
    return h;
  }

  function inp(r, f, label, ph) {
    return '<label class="f">' + label + '<input type="text" data-r="' + esc(r.id) + '" data-f="' + f + '" value="' + esc(r[f]) + '" placeholder="' + esc(ph || '') + '"></label>';
  }
  function thumbImg(file) {
    return '<div class="thumb"><img alt="" data-fpath="' + esc(file.f) + '" data-fkey="' + esc(file.k) + '" data-fmime="' + esc(file.m || '') + '"></div>';
  }
  function fileChip(file, clearAct, rid) {
    return '<div class="filechip">' + icon('doc', 18) + '<span>' + esc(file.n) + ' · ' + fmtSize(file.s || 0) + ' · cifrado</span>' +
      '<button class="btn danger sm" type="button" data-act="' + clearAct + '"' + (rid ? ' data-rid="' + esc(rid) + '"' : '') + '>' + icon('x', 14) + 'Quitar</button></div>';
  }
  function uploadRow(r, label, ph) {
    if (r.file) return '<div class="f">' + label + '</div>' + fileChip(r.file, 'clear-file', r.id) + (S.pending[r.file.f] ? '<p class="hint">Se subirá cifrado al publicar.</p>' : '');
    return '<label class="f">' + label + '</label><div class="upl"><input type="text" data-r="' + esc(r.id) + '" data-f="url" value="' + esc(r.url) + '" placeholder="' + esc(ph) + '">' +
      '<button class="btn" type="button" data-act="upload-res" data-rid="' + esc(r.id) + '">' + icon('upload', 16) + 'Subir archivo</button></div>';
  }

  function resHtml(r, i, total) {
    var h = '<div class="rcard" data-rid="' + esc(r.id) + '"><div class="rhead"><span class="ty">' + icon(TYPE_ICON[r.type] || 'link', 18) +
      '<select data-r="' + esc(r.id) + '" data-f="type" data-rerender="1">' + TYPES.map(function (t) { return '<option value="' + t[0] + '"' + (r.type === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></span>' +
      '<button class="btn ghost icon sm" type="button" data-act="res-up" data-rid="' + esc(r.id) + '"' + (i === 0 ? ' disabled' : '') + ' title="Subir">' + icon('up', 16) + '</button>' +
      '<button class="btn ghost icon sm" type="button" data-act="res-down" data-rid="' + esc(r.id) + '"' + (i === total - 1 ? ' disabled' : '') + ' title="Bajar">' + icon('down', 16) + '</button>' +
      '<button class="btn danger icon sm" type="button" data-act="res-del" data-rid="' + esc(r.id) + '" title="Eliminar">' + icon('trash', 16) + '</button></div>';
    var desc = '<label class="f">Descripción <small>(opcional)</small><textarea data-r="' + esc(r.id) + '" data-f="description" rows="2">' + esc(r.description) + '</textarea></label>';
    if (r.type === 'link') h += '<div class="row">' + inp(r, 'title', 'Título', 'Ej. Cuaderno de la práctica 1') + inp(r, 'url', 'Enlace (URL)', 'https://...') + desc + '</div>';
    else if (r.type === 'repo') h += '<div class="row">' + inp(r, 'title', 'Título', 'Ej. Repositorio de la práctica') + inp(r, 'url', 'URL del repositorio', 'https://github.com/usuario/repo') + desc + '<p class="hint" style="margin:0">Los estudiantes verán el comando <code>git clone</code> listo para copiar.</p></div>';
    else if (r.type === 'doc') h += '<div class="row">' + inp(r, 'title', 'Título', 'Ej. Guía en PDF') + uploadRow(r, 'Archivo (se cifra) o enlace', 'https://...') + desc + '</div>';
    else if (r.type === 'image') {
      h += '<div class="row">' + inp(r, 'title', 'Pie de imagen', 'Ej. Diagrama de la arquitectura') + uploadRow(r, 'Imagen (se cifra) o enlace', 'https://...') +
        (r.file ? thumbImg(r.file) : '') + desc + '</div>';
    } else if (r.type === 'code') {
      h += '<div class="row">' + inp(r, 'title', 'Título', 'Ej. Comandos de instalación') +
        '<label class="f">Lenguaje<select data-r="' + esc(r.id) + '" data-f="lang">' + LANGS.map(function (l) { return '<option' + (r.lang === l ? ' selected' : '') + '>' + l + '</option>'; }).join('') + '</select></label>' +
        '<label class="f">Código o comandos<textarea class="mono" data-r="' + esc(r.id) + '" data-f="code" spellcheck="false">' + esc(r.code) + '</textarea></label>' + desc + '</div>';
    } else h += '<div class="row">' + inp(r, 'title', 'Título', 'Ej. Antes de empezar') +
      '<label class="f">Texto<textarea data-r="' + esc(r.id) + '" data-f="description" rows="4">' + esc(r.description) + '</textarea></label></div>';
    return h + '</div>';
  }

  function renderEditor() {
    var root = $('editor'), c = cur();
    if (!c) {
      root.innerHTML = '<div class="empty">' + icon('layers', 48) + '<h2>Crea tu primera clase</h2><p>Cada clase agrupa los enlaces, documentos, imágenes y código de una sesión.</p><button class="btn primary" data-act="new" type="button">' + icon('plus', 16) + 'Nueva clase</button></div>';
      return;
    }
    root.innerHTML =
      '<div class="ed-head"><div class="grow"><input class="title-input" type="text" data-f="title" value="' + esc(c.title) + '" placeholder="Título de la clase" aria-label="Título"></div>' +
      '<div class="btns" style="display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn sm" type="button" data-act="cls-up" title="Subir en la lista">' + icon('up', 15) + '</button>' +
      '<button class="btn sm" type="button" data-act="cls-down" title="Bajar en la lista">' + icon('down', 15) + '</button>' +
      '<button class="btn sm" type="button" data-act="cls-dup">' + icon('copy', 15) + 'Duplicar</button>' +
      '<button class="btn sm danger" type="button" data-act="cls-del">' + icon('trash', 15) + 'Eliminar</button></div></div>' +

      '<section class="card"><h3>' + icon('globe', 18) + 'Publicación <small>quién la ve y cuándo</small></h3>' +
      '<div class="row"><label class="switch"><input type="checkbox" data-f="visible"' + (c.visible ? ' checked' : '') + '><span class="track"></span><b>Visible para los estudiantes</b></label>' +
      '<p class="hint" style="margin:-4px 0 0">Desactívala para mantenerla como borrador. La programación solo aplica cuando está activada.</p></div>' +
      '<div id="schedWrap">' + schedHtml(c) + '</div></section>' +

      '<section class="card"><h3>' + icon('note', 18) + 'Información de la clase</h3>' +
      '<div class="row"><label class="f">Descripción <small>(opcional)</small><textarea data-f="description" rows="3" placeholder="De qué trata la sesión, requisitos, pasos a seguir...">' + esc(c.description) + '</textarea></label></div>' +
      '<div class="row"><div class="f">Imagen de portada <small>(opcional)</small></div>' +
      (c.imageFile ? fileChip(c.imageFile, 'clear-cover') + thumbImg(c.imageFile) :
        '<div class="upl"><input type="text" data-f="image" value="' + esc(c.image) + '" placeholder="https://... (o sube un archivo)">' +
        '<button class="btn" type="button" data-act="upload-cover">' + icon('upload', 16) + 'Subir imagen</button></div>') + '</div></section>' +

      '<section class="card"><h3>' + icon('layers', 18) + 'Recursos <small>' + c.resources.length + ' en esta clase</small></h3>' +
      (c.resources.length ? c.resources.map(function (r, i) { return resHtml(r, i, c.resources.length); }).join('') : '<p class="hint" style="margin:0 0 10px">Todavía no hay recursos. Agrega enlaces, archivos, repositorios, código o imágenes.</p>') +
      '<div class="addbar">' + TYPES.map(function (t) {
        return '<button class="btn sm" type="button" data-act="add-res" data-type="' + t[0] + '">' + icon('plus', 14) + t[1] + '</button>';
      }).join('') + '</div></section>';
    hydrate();
  }

  function hydrate() {
    Array.prototype.forEach.call(document.querySelectorAll('#editor img[data-fpath]'), function (img) {
      var f = { f: img.dataset.fpath, k: img.dataset.fkey, m: img.dataset.fmime };
      C.fileBlobUrl(f, S.assetUrls).then(function (u) { img.src = u; }).catch(function () { img.alt = 'No se pudo descifrar la imagen'; });
    });
  }

  function renderAll() {
    renderTop(); renderList(); renderEditor();
    $('btnNew').innerHTML = icon('plus', 16) + 'Nueva clase';
    $('btnSite').innerHTML = icon('settings', 16) + 'Configuración del sitio';
    $('btnGh').innerHTML = icon('globe', 16) + 'Conexión con GitHub';
    $('btnUsers').innerHTML = icon('layers', 16) + 'Usuarios y accesos';
    $('btnPass').innerHTML = icon('settings', 16) + 'Cambiar mi clave';
    $('btnOut').innerHTML = icon('x', 16) + 'Cerrar sesión (' + esc((S.me && S.me.username) || '') + ')';
  }

  function updateLive() {
    renderList();
    var c = cur(), sb = $('statusBox');
    if (c && sb) sb.innerHTML = statusHtml(c);
  }

  /* ---------- edicion de campos ---------- */
  function onField(e) {
    var t = e.target;
    if (!t.dataset || !t.dataset.f) return;
    var c = cur(); if (!c) return;
    var val = t.type === 'checkbox' ? t.checked : t.value, isChange = e.type === 'change';
    if (t.dataset.r) {
      var r = c.resources.filter(function (x) { return x.id === t.dataset.r; })[0];
      if (!r) return;
      r[t.dataset.f] = val;
      if (isChange) { if (t.dataset.rerender) { dirty(); renderEditor(); } return; }
    } else {
      setPath(c, t.dataset.f, val);
      if (isChange) return;
      if (t.dataset.f === 'title') renderList();
    }
    dirty(); updateLive();
  }

  function setMode(c, mode) {
    var s = c.schedule; s.mode = mode;
    if (mode === 'range' && !s.start) {
      var st = T.parts(new Date(), s.timezone).local.slice(0, 13) + ':00';
      s.start = st;
      var d = T.zonedToDate(st, s.timezone);
      s.end = T.parts(new Date(d.getTime() + 3 * 3600000), s.timezone).local;
    }
    if (mode === 'recurring') {
      if (!s.start) s.start = '08:00';
      if (!s.end) s.end = '18:00';
      if (!s.days || !s.days.length) s.days = [1, 2, 3, 4, 5];
    }
  }
  function moveItem(arr, i, dir) {
    var j = i + dir; if (j < 0 || j >= arr.length) return false;
    var x = arr.splice(i, 1)[0]; arr.splice(j, 0, x); return true;
  }

  async function onClick(e) {
    var b = e.target.closest('[data-act],[data-top],[data-eye]');
    var li = e.target.closest('.citem');
    if (b && b.dataset.eye) {
      var cc = S.data.classes[idxOf(b.dataset.eye)];
      cc.visible = !cc.visible; dirty();
      if (cc.id === S.selected) renderEditor(); else renderList();
      e.stopPropagation(); return;
    }
    if (li && !b) { S.selected = li.dataset.id; renderList(); renderEditor(); window.scrollTo(0, 0); return; }
    if (!b) return;
    if (b.dataset.top) return topAction(b.dataset.top);
    var act = b.dataset.act, c = cur();
    if (act === 'new') return newClass();
    if (!c) return;
    var i = idxOf(c.id);
    if (act === 'mode') { setMode(c, b.dataset.mode); dirty(); $('schedWrap').innerHTML = schedHtml(c); renderList(); }
    else if (act === 'day') {
      var d = +b.dataset.day, k = c.schedule.days.indexOf(d);
      if (k >= 0) c.schedule.days.splice(k, 1); else c.schedule.days.push(d);
      dirty(); $('schedWrap').innerHTML = schedHtml(c); renderList();
    }
    else if (act === 'cls-up') { if (moveItem(S.data.classes, i, -1)) { dirty(); renderList(); } }
    else if (act === 'cls-down') { if (moveItem(S.data.classes, i, 1)) { dirty(); renderList(); } }
    else if (act === 'cls-dup') {
      var copy = JSON.parse(JSON.stringify(c)); copy.id = T.uid('c'); copy.title = (c.title || 'Clase') + ' (copia)'; copy.visible = false;
      copy.resources.forEach(function (r) { r.id = T.uid('r'); });
      S.data.classes.splice(i + 1, 0, copy); S.selected = copy.id; dirty(); renderAll(); toast('Clase duplicada como borrador.');
    }
    else if (act === 'cls-del') {
      if (!(await confirmDlg('Eliminar clase', 'Se eliminará "' + (c.title || 'sin título') + '" con todos sus recursos. Se aplicará al publicar.', 'Eliminar', true))) return;
      S.data.classes.splice(i, 1);
      var nx = S.data.classes[Math.min(i, S.data.classes.length - 1)];
      S.selected = nx ? nx.id : null; dirty(); renderAll();
    }
    else if (act === 'add-res') {
      var r = T.newResource(b.dataset.type); c.resources.push(r); dirty(); renderEditor();
      var card = document.querySelector('[data-rid="' + r.id + '"]');
      if (card) { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); var f = card.querySelector('input[type=text],textarea'); if (f) f.focus(); }
    }
    else if (act === 'res-up' || act === 'res-down') {
      var ri = c.resources.map(function (x) { return x.id; }).indexOf(b.dataset.rid);
      if (moveItem(c.resources, ri, act === 'res-up' ? -1 : 1)) { dirty(); renderEditor(); }
    }
    else if (act === 'res-del') { c.resources = c.resources.filter(function (x) { return x.id !== b.dataset.rid; }); dirty(); renderEditor(); }
    else if (act === 'upload-cover') { S.uploadTarget = { kind: 'cover' }; var fi = $('fileIn'); fi.accept = 'image/*'; fi.value = ''; fi.click(); }
    else if (act === 'upload-res') {
      var rr = c.resources.filter(function (x) { return x.id === b.dataset.rid; })[0];
      S.uploadTarget = { kind: 'res', rid: rr.id }; var fi2 = $('fileIn'); fi2.accept = rr.type === 'image' ? 'image/*' : '*/*'; fi2.value = ''; fi2.click();
    }
    else if (act === 'clear-cover') { c.imageFile = null; dirty(); renderEditor(); }
    else if (act === 'clear-file') {
      var r2 = c.resources.filter(function (x) { return x.id === b.dataset.rid; })[0]; if (r2) { r2.file = null; dirty(); renderEditor(); }
    }
  }

  function newClass() {
    var c = T.newClass(siteTz());
    S.data.classes.push(c); S.selected = c.id; dirty(); renderAll();
    var t = document.querySelector('.title-input'); if (t) { t.focus(); t.select(); }
  }

  /* ---------- subida de archivos (se cifran en el navegador) ---------- */
  function loadImage(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(url); res(im); };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('No se pudo leer la imagen')); };
      im.src = url;
    });
  }
  async function shrinkImage(file, maxDim) {
    var im = await loadImage(file), w = im.naturalWidth, h = im.naturalHeight, k = Math.min(1, maxDim / Math.max(w, h));
    var cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    var ctx = cv.getContext('2d'), png = file.type === 'image/png';
    if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); }
    ctx.drawImage(im, 0, 0, cv.width, cv.height);
    var url = png ? cv.toDataURL('image/png') : cv.toDataURL('image/jpeg', 0.86);
    if (png && url.length > 2000000) { ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); url = cv.toDataURL('image/jpeg', 0.86); png = false; }
    return { bytes: C.b64d(url.split(',')[1]), ext: png ? 'png' : 'jpg', mime: png ? 'image/png' : 'image/jpeg' };
  }

  async function onFile(e) {
    var file = e.target.files && e.target.files[0], tg = S.uploadTarget;
    if (!file || !tg) return;
    var c = cur(); if (!c) return;
    if (file.size > MAX_UPLOAD) { toast('El archivo supera 25 MB. Usa un enlace externo para archivos grandes.', 'bad', 5000); return; }
    try {
      var base = file.name.replace(/\.[^.]+$/, ''), ext = (/\.([a-z0-9]+)$/i.exec(file.name) || [, ''])[1].toLowerCase();
      var plain, mime = file.type || 'application/octet-stream', name = file.name;
      if (/^image\//.test(file.type) && file.type !== 'image/svg+xml' && file.type !== 'image/gif') {
        var out = await shrinkImage(file, 1600); plain = out.bytes; mime = out.mime; name = base + '.' + out.ext;
      } else plain = new Uint8Array(await file.arrayBuffer());
      var enc = await C.encryptFile(plain);
      var path = 'uploads/' + C.hex(C.rnd(16)) + '.bin';
      S.pending[path] = { data: enc.data };
      S.assetUrls[path] = URL.createObjectURL(new Blob([plain], { type: mime }));
      var ref = { f: path, k: enc.key, n: name, m: mime, s: plain.length };
      if (tg.kind === 'cover') c.imageFile = ref;
      else {
        var r = c.resources.filter(function (x) { return x.id === tg.rid; })[0];
        if (r) { r.file = ref; r.url = ''; if (!r.title) r.title = name; }
      }
      dirty(); renderEditor();
      toast('Archivo cifrado. Se subirá cuando publiques.', 'ok');
    } catch (err) { toast('No se pudo procesar el archivo: ' + err.message, 'bad', 5000); }
  }

  /* ---------- vista previa ---------- */
  function openPreview() {
    var root = $('modalRoot'), st = { showAll: false, device: 'desktop', sim: '' };
    var pv = document.createElement('div'); pv.className = 'pv';
    pv.innerHTML = '<div class="pv-bar"><strong>Vista previa</strong>' +
      '<div class="seg" data-g="mode"><button type="button" data-v="student" class="on">Como estudiante</button><button type="button" data-v="all">Borrador (mostrar todo)</button></div>' +
      '<div class="seg" data-g="dev"><button type="button" data-v="desktop" class="on">' + icon('monitor', 15) + 'Escritorio</button><button type="button" data-v="mobile">' + icon('phone', 15) + 'Móvil</button></div>' +
      '<label>Simular fecha y hora <input type="datetime-local" id="pvSim"></label>' +
      '<button class="btn sm" type="button" id="pvNow">Ahora real</button>' +
      '<span style="flex:1"></span><button class="btn sm" type="button" id="pvClose">' + icon('x', 15) + 'Cerrar</button></div>' +
      '<div class="pv-stage"><iframe title="Vista previa" src="index.html?preview=1"></iframe></div>';
    root.appendChild(pv);
    var iframe = pv.querySelector('iframe'), stage = pv.querySelector('.pv-stage');
    function send() {
      var now = null;
      if (st.sim) { var d = T.zonedToDate(st.sim, siteTz()); now = d ? d.toISOString() : null; }
      iframe.contentWindow.postMessage({ type: 'tcs-preview', data: S.data, showAll: st.showAll, now: now, assets: S.assetUrls }, location.origin);
    }
    function onMsg(ev) { if (ev.origin === location.origin && ev.data && ev.data.type === 'tcs-preview-ready') send(); }
    window.addEventListener('message', onMsg);
    function close() { window.removeEventListener('message', onMsg); document.removeEventListener('keydown', onKey); pv.remove(); }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    pv.querySelector('#pvClose').addEventListener('click', close);
    pv.addEventListener('click', function (e) {
      var b = e.target.closest('.seg button'); if (!b) return;
      var g = b.parentNode.dataset.g;
      Array.prototype.forEach.call(b.parentNode.children, function (x) { x.classList.toggle('on', x === b); });
      if (g === 'mode') st.showAll = b.dataset.v === 'all';
      if (g === 'dev') { st.device = b.dataset.v; stage.classList.toggle('mobile', st.device === 'mobile'); }
      send();
    });
    pv.querySelector('#pvSim').addEventListener('input', function (e) { st.sim = e.target.value; send(); });
    pv.querySelector('#pvNow').addEventListener('click', function () { st.sim = ''; pv.querySelector('#pvSim').value = ''; send(); });
  }

  /* ---------- publicar (cifra y sube a GitHub) ---------- */
  function usedPaths() {
    var used = {};
    S.data.classes.forEach(function (c) {
      if (c.imageFile) used[c.imageFile.f] = 1;
      c.resources.forEach(function (r) { if (r.file) used[r.file.f] = 1; });
    });
    return used;
  }
  function validateAll() {
    var problems = [];
    S.data.classes.forEach(function (c) {
      var s = c.schedule;
      if (!c.title.trim()) problems.push('Hay una clase sin título.');
      if (c.visible && s.mode === 'range' && s.start && s.end && s.start >= s.end) problems.push('"' + (c.title || 'Sin título') + '": la fecha final debe ser posterior a la inicial.');
    });
    return problems;
  }

  async function getRemoteVault() {
    var meta = await api(filePath('data/vault.json') + '?ref=' + encodeURIComponent(S.cfg.branch));
    var text = meta.content ? dec8.decode(C.b64d(meta.content.replace(/\s/g, ''))) : await api(filePath('data/vault.json') + '?ref=' + encodeURIComponent(S.cfg.branch), { raw: true });
    return { sha: meta.sha, json: JSON.parse(text) };
  }

  async function publish(silentIntro) {
    if (!S.adm.token) { await ghSettings('Pega el token de GitHub para poder publicar.'); if (!S.adm.token) return; }
    var problems = validateAll();
    if (problems.length) { await modal({ title: 'Revisa antes de publicar', body: '<ul style="color:var(--ink-2)">' + problems.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>' }); return; }
    S.busy = true; renderTop();
    try {
      var remote = await getRemoteVault();
      if ((remote.json.updated || '') !== S.loadedStamp) {
        S.busy = false; renderTop();
        var ok = await confirmDlg('El contenido cambió en GitHub', 'Otra persona publicó cambios después de que abriste el panel. ¿Quieres sobrescribirlos con tu versión?', 'Sobrescribir', true);
        if (!ok) return;
        S.busy = true; renderTop();
      }
      var used = usedPaths(), uploaded = [];
      var paths = Object.keys(S.pending).filter(function (p) { return used[p]; });
      for (var i = 0; i < paths.length; i++) {
        toast('Subiendo archivo cifrado ' + (i + 1) + ' de ' + paths.length);
        await api(filePath(paths[i]), { method: 'PUT', body: { message: 'Subir archivo cifrado', content: C.b64e(S.pending[paths[i]].data), branch: S.cfg.branch } });
        uploaded.push(paths[i]);
      }
      var now = new Date().toISOString();
      S.data.site.updated = now;
      var copy = JSON.parse(JSON.stringify(S.data));
      var pubContent = { site: copy.site, classes: copy.classes.filter(function (c) { return c.visible; }) };
      var adminBlob = { users: S.adm.users, token: S.adm.token, order: copy.classes.map(function (c) { return c.id; }), drafts: copy.classes.filter(function (c) { return !c.visible; }) };
      var vault = {
        v: 1, users: S.vault.users,
        content: await C.encryptJson(S.keys.vk, pubContent),
        admin: await C.encryptJson(S.keys.ak, adminBlob),
        updated: now
      };
      var res = await api(filePath('data/vault.json'), { method: 'PUT', body: { message: 'Actualizar contenido cifrado', content: C.b64e(enc8.encode(JSON.stringify(vault))), branch: S.cfg.branch, sha: remote.sha } });
      S.vault = vault; S.loadedStamp = now;
      uploaded.forEach(function (p) { delete S.pending[p]; });
      S.dirty = false; S.busy = false; renderAll();
      toast('Publicado (cifrado). El sitio se actualiza en ~1 minuto.', 'ok', 5000);
      watchPages(res && res.commit && res.commit.sha);
    } catch (err) {
      S.busy = false; renderTop();
      if (err.status === 401 || err.status === 403) toast('GitHub rechazó la publicación (' + err.message + '). Revisa el token y sus permisos.', 'bad', 7000);
      else if (err.status === 409 || err.status === 422) toast('Conflicto al guardar en GitHub. Vuelve a intentar.', 'bad', 7000);
      else toast('No se pudo publicar: ' + err.message, 'bad', 7000);
    }
  }

  async function watchPages(sha) {
    for (var i = 0; i < 24; i++) {
      await new Promise(function (r) { setTimeout(r, 5000); });
      try {
        var b = await api(repoPath() + '/pages/builds/latest');
        if (b.status === 'errored') { toast('GitHub Pages reportó un error al construir el sitio.', 'bad', 6000); return; }
        if (b.status === 'built' && (!sha || b.commit === sha)) { toast('Sitio actualizado en línea.', 'ok', 4000); return; }
      } catch (e) { return; }
    }
  }

  async function topAction(a) {
    if (a === 'preview') openPreview();
    else if (a === 'publish') publish();
  }

  async function logout() {
    if (S.dirty && !(await confirmDlg('Cerrar sesión', 'Hay cambios sin publicar que se perderán.', 'Cerrar sesión', true))) return;
    S.dirty = false;
    await Store.clear('admin');
    location.reload();
  }

  /* ---------- arranque ---------- */
  async function boot() {
    loadCfg(); renderTop();
    var vault;
    try { vault = await fetchVault(); }
    catch (e) { showGate('No se pudo cargar el sitio (' + e.message + ').'); return; }
    var dev = await Store.get('admin');
    if (dev) {
      try { await finishUnlock(vault, dev.id, dev.priv, dev.username, null, false); return; }
      catch (e) { await Store.clear('admin'); }
    }
    showGate();
  }

  document.addEventListener('click', onClick);
  $('editor').addEventListener('input', onField);
  $('editor').addEventListener('change', onField);
  $('fileIn').addEventListener('change', onFile);
  $('btnNew').addEventListener('click', newClass);
  $('btnSite').addEventListener('click', siteSettings);
  $('btnGh').addEventListener('click', function () { ghSettings(); });
  $('btnUsers').addEventListener('click', usersDialog);
  $('btnPass').addEventListener('click', changeMyPassword);
  $('btnOut').addEventListener('click', logout);
  window.addEventListener('beforeunload', function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  setInterval(function () { if (S.data && cur()) updateLive(); }, 30000);

  boot();
})();
