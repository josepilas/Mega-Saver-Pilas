/**
 * MegaSaverPilas — Diagnostics / Logger
 * -------------------------------------
 * Buffer circular em memória com níveis e espelho no console.
 * Nunca registra conteúdo de áudio — apenas eventos técnicos (spec §33).
 */
MSP.register('diagnostics/logger', function () {
  'use strict';

  var MAX_ENTRIES = 2000;
  var entries = [];
  var listeners = [];

  var LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
  var minLevel = 'debug';

  function ts() {
    var d = new Date();
    function p(n, l) { return String(n).padStart(l || 2, '0'); }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + p(d.getMilliseconds(), 3);
  }

  function push(level, category, message, data) {
    if (LEVELS[level] < LEVELS[minLevel]) return;
    var entry = {
      ts: ts(),
      iso: new Date().toISOString(),
      level: level,
      category: category || 'geral',
      message: String(message),
      data: data === undefined ? null : data
    };
    entries.push(entry);
    if (entries.length > MAX_ENTRIES) entries.shift();
    notify(entry);
    return entry;
  }

  function notify(entry) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](entry); } catch (e) { /* ignore */ }
    }
  }

  function fmtEntry(e) {
    var line = e.ts + ' [' + e.level.toUpperCase() + '] [' + e.category + '] ' + e.message;
    if (e.data !== null && e.data !== undefined) {
      try {
        var s = typeof e.data === 'string' ? e.data : JSON.stringify(e.data);
        if (s && s.length < 400) line += ' :: ' + s;
      } catch (err) { /* ignore */ }
    }
    return line;
  }

  var api = {
    debug: function (cat, msg, data) { push('debug', cat, msg, data); },
    info: function (cat, msg, data) { push('info', cat, msg, data); },
    warn: function (cat, msg, data) { push('warn', cat, msg, data); },
    error: function (cat, msg, data) { push('error', cat, msg, data); },

    onEntry: function (fn) {
      listeners.push(fn);
      return function () {
        var i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    },

    getEntries: function () { return entries.slice(); },

    exportText: function () {
      var header = 'MegaSaverPilas Diagnostics — ' + new Date().toISOString() +
        '\nentradas: ' + entries.length + '\n' + '-'.repeat(60) + '\n';
      return header + entries.map(fmtEntry).join('\n') + '\n';
    },

    setLevel: function (level) {
      if (LEVELS[level]) minLevel = level;
    },

    fmtEntry: fmtEntry
  };

  // Espelho no console com prefixo identificável
  ['debug', 'info', 'warn', 'error'].forEach(function (level) {
    var original = api[level];
    api[level] = function (cat, msg, data) {
      var entry = original(cat, msg, data);
      var fn = console[level] || console.log;
      try { fn.call(console, '%c[MegaSaverPilas]%c ' + cat + ': ' + msg, 'color:#128C7E;font-weight:bold', 'color:inherit', data === undefined ? '' : data); } catch (e) { /* ignore */ }
      return entry;
    };
  });

  return api;
});
