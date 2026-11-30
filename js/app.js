/* TCS AI Lab - sitio para participantes (contenido cifrado, login) */
(function () {
  'use strict';
  var T = window.TCS, C = window.TCSC, Store = window.TCSStore;
  var PREVIEW = new URLSearchParams(location.search).has('preview');

  var state = {
    data: null, showAll: false, simNow: null, assets: {}, query: '', signature: '',
    priv: null, userId: null, username: '', vaultStamp: ''
  };

  var $ = function (id) { return document.getElementById(id); };

  /* ---------- helpers DOM ---------- */
  function h(tag, props) {
    var el = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }

  function toast(msg, kind) {
    var t = h('div', { class: 'toast ' + (kind || ''), text: msg });
    $('toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, 2600);
  }

  function copy(text) {
    function fallback() {
      var ta = h('textarea', { style: 'position:fixed;opacity:0' });
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('Copiado', 'ok'); } catch (e) { toast('No se pudo copiar', 'bad'); }
      ta.remove();
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast('Copiado', 'ok'); }, fallback);
    } else fallback();
  }

  /* ---------- archivos cifrados ---------- */
  function fileUrl(f) { return C.fileBlobUrl(f, state.assets); }
  function downloadFile(f, btn) {
    var label = btn.innerHTML;
    btn.disabled = true; btn.textContent = 'Descifrando...';
    fileUrl(f).then(function (url) {
      var a = document.createElement('a');
      a.href = url; a.download = f.n || 'archivo';
      document.body.appendChild(a); a.click(); a.remove();
    }).catch(function () { toast('No se pudo abrir el archivo', 'bad'); })
      .then(function () { btn.disabled = false; btn.innerHTML = label; });
  }
  function fmtSize(n) {
    if (!n) return '';
    return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  /* ---------- tarjetas de recurso ---------- */
  function btnLink(href, labelHtml, cls) {
    return h('a', { class: 'btn ' + (cls || ''), href: href, target: '_blank', rel: 'noopener noreferrer', html: labelHtml });
  }

  function renderResource(r) {
    var url = T.safeUrl(r.url);
    var title = r.title || '';
    var desc = r.description || '';
    var card = h('article', { class: 'res' });
    var type = r.type || 'link';

    function top(tileCls, tileHtml, sub) {
      return h('div', { class: 'top' },
        h('div', { class: 'tile ' + tileCls, html: tileHtml }),
        h('div', null,
          h('h3', { text: title || '(sin título)' }),
          sub ? h('div', { class: 'sub', text: sub }) : null));
    }

    if (type === 'link') {
      if (!url) return null;
      card.appendChild(top('', T.icon('link', 20), T.hostOf(url)));
      if (desc) card.appendChild(h('p', { class: 'd', text: desc }));
      card.appendChild(h('div', { class: 'actions' },
        btnLink(url, T.icon('external', 16) + 'Abrir', 'primary'),
        h('button', { class: 'btn', type: 'button', html: T.icon('copy', 16) + 'Copiar enlace', onclick: function () { copy(url); } })));
    } else if (type === 'doc') {
      if (!r.file && !url) return null;
      var f = r.file;
      var ext = T.extOf(f ? f.n : url);
      var tile = ext ? '<span>' + T.esc(ext.toUpperCase().slice(0, 4)) + '</span>' : T.icon('doc', 20);
      card.appendChild(top('doc', tile, f ? (f.n || '') + (f.s ? ' · ' + fmtSize(f.s) : '') : T.hostOf(url)));
      if (desc) card.appendChild(h('p', { class: 'd', text: desc }));
      var actions = h('div', { class: 'actions' });
      if (f) {
        var b = h('button', { class: 'btn primary', type: 'button', html: T.icon('download', 16) + 'Descargar' });
        b.addEventListener('click', function () { downloadFile(f, b); });
        actions.appendChild(b);
      } else {
        actions.appendChild(btnLink(url, T.icon('external', 16) + 'Abrir', 'primary'));
        actions.appendChild(h('button', { class: 'btn', type: 'button', html: T.icon('copy', 16) + 'Copiar enlace', onclick: function () { copy(url); } }));
      }
      card.appendChild(actions);
    } else if (type === 'repo') {
      if (!url) return null;
      card.appendChild(top('repo', T.icon('repo', 20), T.hostOf(url) + ' · ' + url.replace(/^https?:\/\/[^/]+\//, '').replace(/\/$/, '')));
      if (desc) card.appendChild(h('p', { class: 'd', text: desc }));
      var cmd = T.cloneCmd(url);
      card.appendChild(h('div', { class: 'cmd' },
        h('code', { text: cmd }),
        h('button', { class: 'btn sm', type: 'button', html: T.icon('copy', 15) + 'Copiar', onclick: function () { copy(cmd); } })));
      card.appendChild(h('div', { class: 'actions' }, btnLink(url, T.icon('external', 16) + 'Abrir repositorio', 'primary')));
    } else if (type === 'code') {
      card.classList.add('wide');
      card.appendChild(top('code', T.icon('code', 20), ''));
      if (desc) card.appendChild(h('p', { class: 'd', text: desc }));
      var code = r.code || '';
      card.appendChild(h('div', { class: 'codeblock' },
        h('div', { class: 'bar' }, h('span', { text: r.lang || 'texto' }),
          h('button', { class: 'btn sm', type: 'button', html: T.icon('copy', 15) + 'Copiar', onclick: function () { copy(code); } })),
        h('pre', null, h('code', { text: code }))));
    } else if (type === 'image') {
      if (!r.file && !url) return null;
      var img = h('img', { alt: title || 'Imagen', loading: 'lazy' });
      img.addEventListener('click', function () { if (img.src) lightbox(img.src); });
      if (r.file) fileUrl(r.file).then(function (u) { img.src = u; }).catch(function () { img.alt = 'No se pudo cargar la imagen'; });
      else img.src = url;
      return h('article', { class: 'res wide' },
        h('figure', { class: 'figure', style: 'margin:0' }, img,
          (title || desc) ? h('figcaption', { text: [title, desc].filter(Boolean).join(' — ') }) : null));
    } else if (type === 'note') {
      card.classList.add('wide');
      card.appendChild(top('note', T.icon('note', 20), ''));
      if (desc) card.appendChild(h('p', { class: 'd', text: desc }));
    } else return null;
    return card;
  }

  function lightbox(src) {
    var lb = h('div', { class: 'lightbox', onclick: function () { lb.remove(); } }, h('img', { src: src, alt: '' }));
    document.body.appendChild(lb);
  }

  /* ---------- clase ---------- */
  function renderClass(cls, st, query) {
    var sec = h('section', { class: 'class' + (st.visible ? '' : ' is-hidden'), id: 'c-' + cls.id });
    if (cls.imageFile || T.safeUrl(cls.image)) {
      var cover = h('img', { class: 'cover', alt: '', loading: 'lazy' });
      if (cls.imageFile) fileUrl(cls.imageFile).then(function (u) { cover.src = u; }).catch(function () { cover.remove(); });
      else cover.src = T.safeUrl(cls.image);
      sec.appendChild(cover);
    }

    var meta = h('div', { class: 'meta' });
    if (st.note) meta.appendChild(h('span', { class: 'badge info plain', html: T.icon('clock', 14) + T.esc(st.note) }));
    if (PREVIEW && state.showAll) {
      var cls2 = st.state === 'visible' ? 'ok' : (st.state === 'hidden' || st.state === 'expired' ? '' : 'warn');
      meta.appendChild(h('span', { class: 'badge ' + cls2, text: st.label + (st.visible ? '' : ' - los estudiantes no la ven ahora') }));
    }
    sec.appendChild(h('div', { class: 'head' },
      h('h2', { text: cls.title || '(sin título)' }),
      cls.description ? h('p', { class: 'desc', text: cls.description }) : null,
      meta.childNodes.length ? meta : null));

    var q = (query || '').toLowerCase().trim();
    var grid = h('div', { class: 'resources' });
    var count = 0;
    (cls.resources || []).forEach(function (r) {
      if (q) {
        var hay = [r.title, r.description, r.url, r.code, r.file && r.file.n].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return;
      }
      var node = renderResource(r);
      if (node) { grid.appendChild(node); count++; }
    });
    if (count) sec.appendChild(grid);
    else if (q) sec.appendChild(h('div', { class: 'resources' }, h('p', { class: 'd', style: 'color:var(--muted)', text: 'Sin resultados en esta clase.' })));
    return { node: sec, count: count };
  }

  /* ---------- pagina ---------- */
  function currentNow() { return state.simNow || new Date(); }

  function visibleList() {
    var d = state.data, tz = (d.site && d.site.timezone) || T.DEFAULT_TZ, now = currentNow(), out = [];
    (d.classes || []).forEach(function (c) {
      var st = T.evaluate(c, now, tz);
      if (st.visible || (PREVIEW && state.showAll)) out.push({ cls: c, st: st });
    });
    return out;
  }

  function signature() {
    var list = visibleList();
    return JSON.stringify([state.data, list.map(function (x) { return x.cls.id + ':' + x.st.state; }), state.showAll, state.query]);
  }

  function render() {
    var d = state.data;
    if (!d) return;
    var site = d.site || {}, title = site.title || 'TCS AI Lab';
    document.title = title;
    var h1 = $('siteTitle');
    h1.textContent = '';
    if (/^TCS\s+/i.test(title)) { h1.appendChild(document.createTextNode('TCS ')); h1.appendChild(h('span', { text: title.replace(/^TCS\s+/i, '') })); }
    else h1.textContent = title;
    $('siteSubtitle').textContent = site.subtitle || '';
    $('footerText').textContent = site.footer || 'Tata Consultancy Services';
    $('updated').textContent = (site.updated ? 'Actualizado: ' + T.fmtLocal(T.parts(new Date(site.updated), site.timezone || T.DEFAULT_TZ).local) : '') +
      (state.username && !PREVIEW ? ' · Sesión: ' + state.username : '');

    var list = visibleList(), content = $('content');
    content.textContent = '';
    var tb = $('toolbar');
    if (!list.length) {
      tb.hidden = true;
      content.appendChild(h('div', { class: 'empty', html: T.icon('layers', 48) + '<h2>No hay clases disponibles ahora</h2><p>Cuando el facilitador publique el material de la sesión aparecerá aquí automáticamente.</p>' }));
      return;
    }

    var totalRes = list.reduce(function (n, x) { return n + (x.cls.resources || []).length; }, 0);
    tb.hidden = false;
    var sb = $('searchBox');
    if (!sb.firstChild) {
      sb.innerHTML = T.icon('search', 18);
      var inp = h('input', { type: 'search', placeholder: 'Buscar en los recursos...', 'aria-label': 'Buscar', value: state.query });
      inp.addEventListener('input', function () { state.query = inp.value; render(); inp.focus(); });
      sb.appendChild(inp);
    }
    sb.style.display = totalRes > 4 ? '' : 'none';
    var chips = $('chips'); chips.textContent = '';
    if (list.length > 1) list.forEach(function (x) { chips.appendChild(h('a', { class: 'chip', href: '#c-' + x.cls.id, text: x.cls.title || '(sin título)' })); });
    if (totalRes <= 4 && list.length <= 1) tb.hidden = true;
    list.forEach(function (x) { content.appendChild(renderClass(x.cls, x.st, state.query).node); });
  }

  function tick() {
    var d = state.data;
    if (!d) return;
    var tz = (d.site && d.site.timezone) || T.DEFAULT_TZ, p = T.parts(currentNow(), tz);
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(p.date);
    var ck = $('clock'); ck.hidden = false;
    ck.innerHTML = T.icon('clock', 16) + '<span>' + T.DAY_SHORT[p.dow] + ' ' + (+m[3]) + '/' + m[2] + ' · ' + p.time + ' <small>' + T.esc(tz) + '</small></span>';
    var s = signature();
    if (s !== state.signature) { state.signature = s; render(); }
  }

  /* ---------- acceso ---------- */
  function showLogin(msg) {
    state.data = null; state.priv = null;
    $('boot').hidden = true; $('app').hidden = true; $('login').hidden = false;
    $('clock').hidden = true;
    $('siteSubtitle').textContent = 'Acceso restringido a participantes';
    var e = $('lErr'); e.hidden = !msg; e.textContent = msg || '';
    $('updated').textContent = '';
  }
  function showApp() {
    $('boot').hidden = true; $('login').hidden = true; $('app').hidden = false;
  }

  function fetchVault() {
    return fetch('data/vault.json?v=' + Math.floor(Date.now() / 60000), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  /* Descifra el contenido con la clave privada ya abierta. Lanza si el usuario ya no existe. */
  function openWith(vault, id, priv) {
    var rec = vault.users && vault.users[id];
    if (!rec) throw new Error('nouser');
    return C.unwrapKeys(rec, priv).then(function (keys) { return C.decryptJson(keys.vk, vault.content); });
  }

  function applyContent(content, vault) {
    state.data = content; state.vaultStamp = vault.updated || ''; state.signature = '';
    showApp(); tick();
  }

  function boot() {
    if (/(^|[?&])salir(=|&|$)/.test(location.search)) {
      Store.clear('viewer').then(function () { history.replaceState(null, '', location.pathname); }).then(start);
    } else start();
  }

  function start() {
    var vault;
    fetchVault().then(function (v) { vault = v; return Store.get('viewer'); }).then(function (dev) {
      if (!dev) return showLogin();
      return Promise.resolve().then(function () { return openWith(vault, dev.id, dev.priv); }).then(function (content) {
        state.priv = dev.priv; state.userId = dev.id; state.username = dev.username || '';
        applyContent(content, vault);
      }, function () {
        // credencial del equipo ya no es valida (usuario eliminado): se descarta solo en este caso
        return Store.clear('viewer').then(function () { showLogin('Tu sesión en este equipo ya no es válida. Inicia sesión de nuevo.'); });
      });
    }).catch(function (e) {
      $('boot').hidden = false; $('login').hidden = true;
      $('boot').innerHTML = '';
      $('boot').appendChild(h('h2', { text: 'No se pudo cargar el contenido' }));
      $('boot').appendChild(h('p', { text: 'Verifica la conexión e inténtalo de nuevo. (' + e.message + ')' }));
      $('boot').appendChild(h('button', { class: 'btn primary', type: 'button', text: 'Reintentar', onclick: function () { location.reload(); } }));
    });
  }

  function onLogin(ev) {
    ev.preventDefault();
    var user = $('lUser').value, pass = $('lPass').value, remember = $('lRem').checked, btn = $('lBtn');
    var err = $('lErr'); err.hidden = true;
    btn.disabled = true; btn.textContent = 'Verificando...';
    var vault, id;
    fetchVault().then(function (v) { vault = v; return C.userId(user); }).then(function (i) {
      id = i;
      var rec = vault.users[id];
      if (!rec) throw new Error('bad');
      return C.openUser(rec, id, pass);
    }).then(function (priv) {
      return openWith(vault, id, priv).then(function (content) {
        state.priv = priv; state.userId = id; state.username = C.norm(user);
        var p = remember ? Store.set('viewer', { id: id, username: state.username, priv: priv }) : Store.clear('viewer');
        return p.catch(function () { toast('No se pudo recordar la sesión en este equipo', 'bad'); }).then(function () {
          $('lPass').value = '';
          applyContent(content, vault);
        });
      });
    }).catch(function (e) {
      err.hidden = false;
      err.textContent = (e && e.message && e.message.indexOf('HTTP') === 0) ? 'No se pudo contactar el sitio. Intenta de nuevo.' : 'Usuario o clave incorrectos.';
    }).then(function () { btn.disabled = false; btn.textContent = 'Entrar'; });
  }

  /* refresco periodico: nuevo contenido o acceso revocado */
  function refresh() {
    if (!state.priv) return;
    var vault;
    fetchVault().then(function (v) {
      vault = v;
      if ((v.updated || '') === state.vaultStamp) return null;
      return openWith(v, state.userId, state.priv);
    }).then(function (content) { if (content) applyContent(content, vault); })
      .catch(function (e) {
        if ((e && e.message === 'nouser') || (e && e.name === 'OperationError')) {
          Store.clear('viewer').then(function () { showLogin('Tu acceso fue revocado.'); });
        }
      });
  }

  /* ---------- vista previa (iframe del panel de administracion) ---------- */
  function initPreview() {
    $('boot').hidden = true; $('app').hidden = false;
    $('previewBanner').hidden = false;
    window.addEventListener('message', function (ev) {
      if (ev.origin !== location.origin) return;
      var m = ev.data;
      if (!m || m.type !== 'tcs-preview') return;
      state.data = m.data; state.showAll = !!m.showAll;
      state.simNow = m.now ? new Date(m.now) : null; state.assets = m.assets || {}; state.signature = '';
      $('previewBanner').textContent = state.showAll
        ? 'Vista previa de borrador: se muestran también las clases ocultas o fuera de horario (marcadas).'
        : 'Vista previa: exactamente lo que verán los estudiantes' + (state.simNow ? ' en la fecha y hora simuladas.' : ' ahora mismo.');
      tick();
    });
    if (window.parent !== window) window.parent.postMessage({ type: 'tcs-preview-ready' }, location.origin);
  }

  $('loginForm').addEventListener('submit', onLogin);
  if (PREVIEW) initPreview(); else boot();
  setInterval(tick, 15000);
  if (!PREVIEW) setInterval(refresh, 5 * 60000);
})();
