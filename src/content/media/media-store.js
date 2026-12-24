/**
 * MegaSaverPilas — MediaStore (IndexedDB) (spec §26)
 * --------------------------------------------------
 * Armazenamento local dos Blobs processados para não manter tudo na RAM
 * quando o usuário seleciona centenas de áudios.
 *
 * Arquitetura de memória:
 *   WhatsApp -> Download Queue -> IndexedDB -> Processamento por lotes -> Exportação
 */
MSP.register('media/media-store', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');

  var DB_NAME = 'MegaSaverPilas';
  var DB_VERSION = 1;
  var STORE = 'media';
  var db = null;
  var opening = null;

  function open() {
    if (db) return Promise.resolve(db);
    if (opening) return opening;
    opening = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var odb = req.result;
        if (!odb.objectStoreNames.contains(STORE)) {
          odb.createObjectStore(STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = function () {
        db = req.result;
        resolve(db);
      };
      req.onerror = function () {
        reject(req.error || new Error('IndexedDB indisponível'));
      };
    }).catch(function (e) {
      opening = null;
      throw e;
    });
    return opening;
  }

  function tx(mode) {
    return open().then(function (odb) {
      return odb.transaction(STORE, mode).objectStore(STORE);
    });
  }

  function put(key, blob, meta) {
    return tx('readwrite').then(function (store) {
      return new Promise(function (resolve, reject) {
        var req = store.put({
          key: key,
          blob: blob,
          meta: meta || {},
          storedAt: Date.now()
        });
        req.onsuccess = function () { resolve(key); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function get(key) {
    return tx('readonly').then(function (store) {
      return new Promise(function (resolve, reject) {
        var req = store.get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function remove(key) {
    return tx('readwrite').then(function (store) {
      return new Promise(function (resolve, reject) {
        var req = store['delete'](key);
        req.onsuccess = function () { resolve(true); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function clearJob(jobId) {
    return tx('readwrite').then(function (store) {
      return new Promise(function (resolve, reject) {
        var req = store.openCursor();
        var doomed = [];
        req.onsuccess = function () {
          var cursor = req.result;
          if (!cursor) {
            Promise.all(doomed.map(function (k) { return remove(k); }))
              .then(function () { resolve(doomed.length); })
              .catch(reject);
            return;
          }
          if (String(cursor.value.key).indexOf('job:' + jobId + ':') === 0) {
            doomed.push(cursor.value.key);
            cursor['delete']();
          }
          cursor['continue']();
        };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function clearAll() {
    return tx('readwrite').then(function (store) {
      return new Promise(function (resolve, reject) {
        var req = store.clear();
        req.onsuccess = function () { resolve(true); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function keys() {
    return tx('readonly').then(function (store) {
      return new Promise(function (resolve, reject) {
        var req = store.getAllKeys();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  return {
    put: put,
    get: get,
    remove: remove,
    keys: keys,
    clearJob: clearJob,
    clearAll: clearAll
  };
});
