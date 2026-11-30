/*
 * Sesion persistente por equipo: guarda en IndexedDB la clave privada del usuario como CryptoKey NO extraible.
 * No se guarda la contrasena y la clave no se puede exportar ni copiar a otro equipo desde JavaScript.
 */
(function (root) {
  'use strict';
  var DB = 'tcsailab-device', STORE = 'kv';

  function open() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(STORE, mode), out = fn(t.objectStore(STORE));
        t.oncomplete = function () { db.close(); res(out && out.result); };
        t.onerror = function () { db.close(); rej(t.error); };
        t.onabort = function () { db.close(); rej(t.error); };
      });
    });
  }
  var Store = {
    get: function (k) { return tx('readonly', function (s) { return s.get(k); }).catch(function () { return null; }); },
    set: function (k, v) {
      if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist(); } catch (e) { /* ignorar */ } }
      return tx('readwrite', function (s) { return s.put(v, k); });
    },
    clear: function (k) { return tx('readwrite', function (s) { return s.delete(k); }).catch(function () { return null; }); }
  };
  root.TCSStore = Store;
})(window);
