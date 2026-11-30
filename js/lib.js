/* TCS AI Lab - logica compartida (horarios, zonas horarias, utilidades, iconos) */
(function (root) {
  'use strict';

  var DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  var DAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  var DAY_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  var MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var DEFAULT_TZ = 'America/Guayaquil';
  var fmtCache = {};

  function safeTz(tz) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz;
    } catch (e) {
      return DEFAULT_TZ;
    }
  }

  /* Hora de pared de un instante en una zona: { date, time, dow, local } */
  function parts(date, tz) {
    tz = safeTz(tz || DEFAULT_TZ);
    var f = fmtCache[tz];
    if (!f) {
      f = fmtCache[tz] = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23'
      });
    }
    var p = {};
    f.formatToParts(date).forEach(function (x) { p[x.type] = x.value; });
    var hh = p.hour === '24' ? '00' : p.hour;
    return {
      date: p.year + '-' + p.month + '-' + p.day,
      time: hh + ':' + p.minute,
      dow: DOW[p.weekday],
      local: p.year + '-' + p.month + '-' + p.day + 'T' + hh + ':' + p.minute
    };
  }

  /* Convierte una hora de pared 'YYYY-MM-DDTHH:mm' en una zona a un instante (Date) */
  function zonedToDate(local, tz) {
    var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(local || '');
    if (!m) return null;
    var target = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    var guess = new Date(target);
    for (var i = 0; i < 3; i++) {
      var q = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(parts(guess, tz).local);
      var got = Date.UTC(+q[1], +q[2] - 1, +q[3], +q[4], +q[5]);
      guess = new Date(guess.getTime() + (target - got));
    }
    return guess;
  }

  function fmtLocal(local) {
    var m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(local || '');
    if (!m) return '';
    var s = (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1];
    if (m[4]) s += ', ' + m[4] + ':' + m[5];
    return s;
  }

  function daysLabel(days) {
    if (!days || !days.length || days.length === 7) return 'Todos los días';
    var d = days.slice().sort(function (a, b) { return ((a + 6) % 7) - ((b + 6) % 7); });
    var key = d.join(',');
    if (key === '1,2,3,4,5') return 'Lun a Vie';
    // rangos consecutivos (semana empieza en lunes)
    var out = [], i = 0;
    while (i < d.length) {
      var j = i;
      while (j + 1 < d.length && ((d[j] + 6) % 7) + 1 === ((d[j + 1] + 6) % 7)) j++;
      out.push(j - i >= 2 ? DAY_SHORT[d[i]] + ' a ' + DAY_SHORT[d[j]] : d.slice(i, j + 1).map(function (x) { return DAY_SHORT[x]; }).join(', '));
      i = j + 1;
    }
    return out.join(', ');
  }

  /*
   * Evalua si una clase es visible en el instante `now`.
   * Devuelve { state, visible, label, reason, note, tz, now }
   * state: visible | hidden | scheduled | expired | outside
   */
  function evaluate(cls, now, defaultTz) {
    now = now || new Date();
    var s = cls.schedule || { mode: 'always' };
    var tz = safeTz(s.timezone || defaultTz || DEFAULT_TZ);
    var p = parts(now, tz);
    var base = { tz: tz, now: p };
    function res(state, visible, label, reason, note) {
      base.state = state; base.visible = visible; base.label = label; base.reason = reason; base.note = note || '';
      return base;
    }
    if (!cls.visible) {
      return res('hidden', false, 'Oculta', 'Está desactivada manualmente: los estudiantes no la ven.');
    }
    if (s.mode === 'range') {
      if (s.start && p.local < s.start) {
        return res('scheduled', false, 'Programada', 'Se publicará el ' + fmtLocal(s.start) + ' (' + tz + ').');
      }
      if (s.end && p.local >= s.end) {
        return res('expired', false, 'Finalizada', 'Dejó de estar visible el ' + fmtLocal(s.end) + ' (' + tz + ').');
      }
      return res('visible', true, 'Visible',
        s.end ? 'Visible ahora, hasta el ' + fmtLocal(s.end) + ' (' + tz + ').' : 'Visible ahora, sin fecha de cierre.',
        s.end ? 'Disponible hasta el ' + fmtLocal(s.end) : '');
    }
    if (s.mode === 'recurring') {
      var start = s.start || '00:00';
      var end = s.end || '24:00';
      var days = (s.days && s.days.length) ? s.days : [0, 1, 2, 3, 4, 5, 6];
      var win = daysLabel(days) + ' · ' + start + ' a ' + (s.end || '24:00') + ' (' + tz + ')';
      if (s.dateFrom && p.date < s.dateFrom) {
        return res('scheduled', false, 'Programada', 'Empieza el ' + fmtLocal(s.dateFrom) + '. Horario: ' + win + '.');
      }
      if (s.dateTo && p.date > s.dateTo) {
        return res('expired', false, 'Finalizada', 'Terminó el ' + fmtLocal(s.dateTo) + '.');
      }
      var dayOk = days.indexOf(p.dow) >= 0;
      var prevOk = days.indexOf((p.dow + 6) % 7) >= 0;
      var inWin;
      if (start === end) inWin = dayOk;
      else if (start < end) inWin = dayOk && p.time >= start && p.time < end;
      else inWin = (dayOk && p.time >= start) || (prevOk && p.time < end);
      if (inWin) return res('visible', true, 'Visible', 'Visible ahora. Horario: ' + win + '.', 'Horario: ' + win);
      return res('outside', false, 'Fuera de horario', 'Ahora está fuera del horario: ' + win + '.');
    }
    return res('visible', true, 'Visible', 'Visible siempre (sin programación).');
  }

  function describeSchedule(cls) {
    var s = cls.schedule || {};
    var tz = s.timezone || DEFAULT_TZ;
    if (s.mode === 'range') {
      return 'Del ' + (fmtLocal(s.start) || 'inicio') + ' al ' + (fmtLocal(s.end) || 'sin fin') + ' (' + tz + ')';
    }
    if (s.mode === 'recurring') {
      return daysLabel(s.days) + ', ' + (s.start || '00:00') + ' a ' + (s.end || '24:00') + ' (' + tz + ')';
    }
    return 'Siempre visible';
  }

  /* ---------- utilidades ---------- */
  function uid(prefix) {
    return (prefix || 'x') + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
  }

  function slug(s) {
    return String(s || 'archivo')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'archivo';
  }

  function safeUrl(u) {
    u = String(u == null ? '' : u).trim();
    if (!u) return '';
    if (/^(https?:|mailto:)/i.test(u)) return u;
    if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return '';        // otros esquemas (javascript:, etc.)
    if (/^\/\//.test(u)) return '';
    return u;                                              // ruta relativa del sitio
  }

  function hostOf(u) {
    try { return new URL(u, 'https://x.invalid/').hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }

  function extOf(u) {
    var m = /\.([a-z0-9]{1,5})(?:[?#].*)?$/i.exec(String(u || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function cloneCmd(url) {
    url = String(url || '').trim().replace(/\/+$/, '');
    if (!url) return '';
    return 'git clone ' + (/\.git$/.test(url) ? url : url + '.git');
  }

  function defaultData() {
    return {
      site: {
        title: 'TCS AI Lab',
        subtitle: 'Material y recursos de las capacitaciones',
        timezone: DEFAULT_TZ,
        footer: 'Tata Consultancy Services',
        updated: ''
      },
      classes: []
    };
  }

  function newClass(tz) {
    return {
      id: uid('c'), title: 'Nueva clase', description: '', image: '', imageFile: null, visible: false,
      schedule: { mode: 'always', timezone: tz || DEFAULT_TZ, start: '', end: '', days: [1, 2, 3, 4, 5], dateFrom: '', dateTo: '' },
      resources: []
    };
  }

  function newResource(type) {
    return { id: uid('r'), type: type || 'link', title: '', description: '', url: '', file: null, code: '', lang: 'bash' };
  }

  /* ---------- iconos (trazo, 24x24) ---------- */
  var P = {
    link: '<path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    external: '<path d="M14 3h7v7"/><path d="M10 14L21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
    download: '<path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M5 21h14"/>',
    repo: '<circle cx="6" cy="5.5" r="2.5"/><circle cx="6" cy="18.5" r="2.5"/><circle cx="18" cy="8.5" r="2.5"/><path d="M6 8v8"/><path d="M18 11v.5a3 3 0 0 1-3 3H9a3 3 0 0 0-3 3"/>',
    code: '<path d="M8 8l-5 4 5 4"/><path d="M16 8l5 4-5 4"/><path d="M14 4l-4 16"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-9 9"/>',
    note: '<path d="M5 3h14v18H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    up: '<path d="M6 15l6-6 6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9"/><path d="M6.5 6.9A17 17 0 0 0 2 12s4 7 10 7a9.6 9.6 0 0 0 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    upload: '<path d="M12 16V4"/><path d="M7 8l5-5 5 5"/><path d="M5 21h14"/>',
    copy2: '<path d="M8 7h10a2 2 0 0 1 2 2v10"/><rect x="4" y="3" width="12" height="14" rx="2"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    save: '<path d="M5 3h11l4 4v14H5z"/><path d="M8 3v6h8V3"/><path d="M8 21v-7h8v7"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'
  };

  function icon(name, size) {
    size = size || 18;
    return '<svg class="ic" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || '') + '</svg>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function tzList() {
    var common = ['America/Guayaquil', 'America/Bogota', 'America/Lima', 'America/Mexico_City', 'America/Santiago',
      'America/Argentina/Buenos_Aires', 'America/Sao_Paulo', 'America/New_York', 'America/Chicago', 'America/Los_Angeles',
      'Europe/Madrid', 'Europe/London', 'Asia/Kolkata', 'UTC'];
    var all = [];
    try { all = Intl.supportedValuesOf('timeZone'); } catch (e) { all = []; }
    var rest = all.filter(function (z) { return common.indexOf(z) < 0; });
    return { common: common, rest: rest };
  }

  var TCS = {
    DEFAULT_TZ: DEFAULT_TZ, DAY_SHORT: DAY_SHORT, DAY_LONG: DAY_LONG,
    safeTz: safeTz, parts: parts, zonedToDate: zonedToDate, fmtLocal: fmtLocal, daysLabel: daysLabel,
    evaluate: evaluate, describeSchedule: describeSchedule,
    uid: uid, slug: slug, safeUrl: safeUrl, hostOf: hostOf, extOf: extOf, cloneCmd: cloneCmd,
    defaultData: defaultData, newClass: newClass, newResource: newResource,
    icon: icon, esc: esc, tzList: tzList
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TCS;
  else root.TCS = TCS;
})(typeof window !== 'undefined' ? window : globalThis);
