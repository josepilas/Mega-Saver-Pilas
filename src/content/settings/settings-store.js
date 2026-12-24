/**
 * MegaSaverPilas — Settings Store
 * --------------------------------
 * Persistência em chrome.storage.local + reação a mudanças (storage.onChanged)
 * para que o popup aplique configurações em tempo real no content script.
 *
 * Em ambientes sem chrome.storage (auto-teste standalone), usa memória.
 */
MSP.register('settings/settings-store', function (M) {
  'use strict';

  var defaults = M.require('settings/defaults');
  var logger = M.require('diagnostics/logger');

  var STORAGE_KEY = 'msp:settings';
  var hasChromeStorage = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  var memory = null;
  var current = null;
  var changeListeners = [];

  function load() {
    if (!hasChromeStorage) {
      current = defaults.resolveSettings(memory, memory && memory.preset);
      return Promise.resolve(current);
    }
    return new Promise(function (resolve) {
      chrome.storage.local.get(STORAGE_KEY, function (data) {
        var stored = data && data[STORAGE_KEY];
        current = defaults.resolveSettings(stored, stored && stored.preset);
        logger.info('settings', 'configurações carregadas', {
          preset: current.preset,
          bitrate: current.audio.bitrate,
          order: current.order
        });
        resolve(current);
      });
    });
  }

  function get() {
    if (!current) current = defaults.resolveSettings(null, null);
    return current;
  }

  function save(patch) {
    var stored = defaults.deepClone(get());
    defaults.applyOverlay(stored, patch);
    stored.version = defaults.DEFAULTS.version;
    current = defaults.resolveSettings(stored, stored.preset);
    var listeners = changeListeners.slice();
    setTimeout(function () {
      listeners.forEach(function (fn) {
        try { fn(current); } catch (e) { logger.warn('settings', 'listener falhou', String(e)); }
      });
    }, 0);
    if (!hasChromeStorage) {
      memory = stored;
      return Promise.resolve(current);
    }
    return new Promise(function (resolve) {
      var obj = {};
      obj[STORAGE_KEY] = stored;
      chrome.storage.local.set(obj, function () {
        if (chrome.runtime.lastError) {
          logger.error('settings', 'falha ao salvar', chrome.runtime.lastError.message);
        }
        resolve(current);
      });
    });
  }

  function reset() {
    memory = null;
    if (!hasChromeStorage) {
      current = defaults.resolveSettings(null, null);
      return Promise.resolve(current);
    }
    return new Promise(function (resolve) {
      chrome.storage.local.remove(STORAGE_KEY, function () {
        current = defaults.resolveSettings(null, null);
        resolve(current);
      });
    });
  }

  function onChange(fn) {
    changeListeners.push(fn);
    return function () {
      var i = changeListeners.indexOf(fn);
      if (i >= 0) changeListeners.splice(i, 1);
    };
  }

  // Mudanças feitas no popup refletem aqui automaticamente
  if (hasChromeStorage) {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local' || !changes[STORAGE_KEY]) return;
      var stored = changes[STORAGE_KEY].newValue;
      current = defaults.resolveSettings(stored, stored && stored.preset);
      logger.info('settings', 'configurações atualizadas externamente', {
        preset: current.preset
      });
      changeListeners.slice().forEach(function (fn) {
        try { fn(current); } catch (e) { /* ignore */ }
      });
    });
  }

  return {
    load: load,
    get: get,
    save: save,
    reset: reset,
    onChange: onChange
  };
});
