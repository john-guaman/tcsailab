/*
 * TCS AI Lab - cifrado de extremo a extremo para un sitio estatico.
 *
 * Modelo:
 *  - VK (clave de visualizacion, AES-256): cifra el contenido que ven los estudiantes.
 *  - AK (clave de administracion, AES-256): cifra la boveda de admin (usuarios, borradores, token).
 *  - Cada usuario tiene un par RSA-OAEP. Su clave privada se guarda cifrada con una clave derivada de
 *    su contrasena (PBKDF2-SHA256). VK (y AK si es admin) se guardan envueltas con su clave publica.
 *    Asi un admin puede dar o quitar acceso a otros sin conocer sus contrasenas.
 *  - Los archivos se cifran con una clave propia por archivo (la clave va dentro del contenido cifrado).
 *  - Un equipo "recordado" guarda solo la clave privada como CryptoKey NO extraible en IndexedDB.
 *
 * Todo usa WebCrypto, igual en navegador y en Node (para el script de inicializacion y pruebas).
 */
(function (root) {
  'use strict';

  var cr = root.crypto || (typeof require !== 'undefined' ? require('node:crypto').webcrypto : null);
  var subtle = cr.subtle;
  var enc = new TextEncoder();
  var dec = new TextDecoder();
  var ITERATIONS = 1000000;

  /* ---------- bytes / base64 ---------- */
  function b64e(u8) {
    var s = '';
    for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64d(str) {
    var bin = atob(str), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function hex(u8) { return Array.prototype.map.call(u8, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function rnd(n) { return cr.getRandomValues(new Uint8Array(n)); }
  function concat(a, b) { var o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; }

  /* ---------- identificadores ---------- */
  function norm(name) { return String(name || '').trim().toLowerCase().normalize('NFKC'); }
  async function userId(name) {
    var h = new Uint8Array(await subtle.digest('SHA-256', enc.encode('tcsailab:user:' + norm(name))));
    return hex(h).slice(0, 32);
  }

  /* ---------- AES-GCM ---------- */
  function aesKey(raw, usages) { return subtle.importKey('raw', raw, 'AES-GCM', false, usages || ['encrypt', 'decrypt']); }
  async function encBytes(key, data, aad) {
    var iv = rnd(12), p = { name: 'AES-GCM', iv: iv };
    if (aad) p.additionalData = aad;
    var ct = new Uint8Array(await subtle.encrypt(p, key, data));
    return { iv: b64e(iv), ct: b64e(ct) };
  }
  async function decBytes(key, obj, aad) {
    var p = { name: 'AES-GCM', iv: b64d(obj.iv) };
    if (aad) p.additionalData = aad;
    return new Uint8Array(await subtle.decrypt(p, key, b64d(obj.ct)));
  }
  async function encryptJson(rawKey, obj) { return encBytes(await aesKey(rawKey), enc.encode(JSON.stringify(obj))); }
  async function decryptJson(rawKey, obj) { return JSON.parse(dec.decode(await decBytes(await aesKey(rawKey), obj))); }

  /* ---------- derivacion desde contrasena ---------- */
  async function kek(password, salt, it) {
    var base = await subtle.importKey('raw', enc.encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: it || ITERATIONS, hash: 'SHA-256' }, base,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  /* ---------- RSA-OAEP ---------- */
  var RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
  function genKeyPair() {
    return subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  }
  async function wrapFor(spkiB64, raw) {
    var pub = await subtle.importKey('spki', b64d(spkiB64), RSA, false, ['encrypt']);
    return b64e(new Uint8Array(await subtle.encrypt({ name: 'RSA-OAEP' }, pub, raw)));
  }
  function importPriv(pkcs8) { return subtle.importKey('pkcs8', pkcs8, RSA, false, ['decrypt']); }
  async function unwrap(priv, wrappedB64) {
    return new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP' }, priv, b64d(wrappedB64)));
  }

  /* ---------- usuarios ---------- */
  /* Crea el registro publico de un usuario. role: 'viewer' | 'admin'. */
  async function createUser(o) {
    var id = await userId(o.username), it = o.it || ITERATIONS;
    var kp = await genKeyPair();
    var spki = new Uint8Array(await subtle.exportKey('spki', kp.publicKey));
    var pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', kp.privateKey));
    var salt = rnd(16), k = await kek(o.password, salt, it);
    var rec = {
      salt: b64e(salt), it: it, role: o.role, pub: b64e(spki),
      epriv: await encBytes(k, pkcs8, enc.encode(id)),
      vk: await wrapFor(b64e(spki), o.vk)
    };
    if (o.role === 'admin') rec.ak = await wrapFor(b64e(spki), o.ak);
    return { id: id, rec: rec };
  }

  /* Abre el registro con la contrasena. Lanza si es incorrecta. Devuelve la clave privada (no extraible). */
  async function openUser(rec, id, password) {
    var k = await kek(password, b64d(rec.salt), rec.it);
    var pkcs8 = await decBytes(k, rec.epriv, enc.encode(id));
    return importPriv(pkcs8);
  }

  async function unwrapKeys(rec, priv) {
    var out = { vk: await unwrap(priv, rec.vk) };
    if (rec.ak) out.ak = await unwrap(priv, rec.ak);
    return out;
  }

  /* Cambia la contrasena: devuelve el registro nuevo (misma clave privada). */
  async function changePassword(rec, id, oldPassword, newPassword) {
    var ko = await kek(oldPassword, b64d(rec.salt), rec.it);
    var pkcs8 = await decBytes(ko, rec.epriv, enc.encode(id));
    var salt = rnd(16), it = rec.it || ITERATIONS, kn = await kek(newPassword, salt, it);
    return Object.assign({}, rec, { salt: b64e(salt), it: it, epriv: await encBytes(kn, pkcs8, enc.encode(id)) });
  }

  /* Reenvuelve VK (y AK) para todos los usuarios (rotacion de claves). Devuelve un mapa nuevo. */
  async function rewrapAll(users, vk, ak) {
    var out = {}, ids = Object.keys(users);
    for (var i = 0; i < ids.length; i++) {
      var r = Object.assign({}, users[ids[i]]);
      if (vk) r.vk = await wrapFor(r.pub, vk);
      if (ak && r.role === 'admin') r.ak = await wrapFor(r.pub, ak);
      out[ids[i]] = r;
    }
    return out;
  }

  /* ---------- archivos ---------- */
  async function encryptFile(plain) {
    var key = rnd(32), iv = rnd(12);
    var ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: iv }, await aesKey(key), plain));
    return { key: b64e(key), data: concat(iv, ct) };
  }
  async function decryptFile(keyB64, data) {
    var iv = data.subarray(0, 12), ct = data.subarray(12);
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: iv }, await aesKey(b64d(keyB64)), ct));
  }

  /* ---------- contrasenas ---------- */
  var ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  function genPassword(groups, size) {
    groups = groups || 4; size = size || 4;
    var out = [], lim = 256 - (256 % ALPHA.length);
    for (var g = 0; g < groups; g++) {
      var s = '';
      while (s.length < size) {
        var b = rnd(1)[0];
        if (b < lim) s += ALPHA[b % ALPHA.length];
      }
      out.push(s);
    }
    return out.join('-');
  }
  function passwordProblem(pw) {
    pw = String(pw || '');
    if (pw.length < 12) return 'Usa al menos 12 caracteres (mejor una frase larga).';
    var classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(function (r) { return r.test(pw); }).length;
    if (pw.length < 16 && classes < 3) return 'Combina mayúsculas, minúsculas y números, o usa 16 caracteres o más.';
    if (/^(.)\1+$/.test(pw) || /(1234|abcd|qwer|password|contrase)/i.test(pw)) return 'Esa clave es demasiado predecible.';
    return '';
  }

  /* ---------- helpers de navegador (archivos cifrados) ---------- */
  var blobCache = {};
  function fileBlobUrl(f, assets) {
    if (assets && assets[f.f]) return Promise.resolve(assets[f.f]);
    if (blobCache[f.f]) return blobCache[f.f];
    blobCache[f.f] = fetch(f.f).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(function (buf) { return decryptFile(f.k, new Uint8Array(buf)); })
      .then(function (plain) { return URL.createObjectURL(new Blob([plain], { type: f.m || 'application/octet-stream' })); })
      .catch(function (e) { delete blobCache[f.f]; throw e; });
    return blobCache[f.f];
  }

  var C = {
    ITERATIONS: ITERATIONS, b64e: b64e, b64d: b64d, hex: hex, rnd: rnd, norm: norm, userId: userId,
    encryptJson: encryptJson, decryptJson: decryptJson, createUser: createUser, openUser: openUser,
    unwrapKeys: unwrapKeys, changePassword: changePassword, rewrapAll: rewrapAll,
    encryptFile: encryptFile, decryptFile: decryptFile, importPriv: importPriv,
    genPassword: genPassword, passwordProblem: passwordProblem, fileBlobUrl: fileBlobUrl, genKey: function () { return rnd(32); }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  else root.TCSC = C;
})(typeof window !== 'undefined' ? window : globalThis);
