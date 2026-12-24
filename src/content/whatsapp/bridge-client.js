/**
 * MegaSaverPilas — BridgeClient
 * -----------------------------
 * Cliente do protocolo postMessage entre o ISOLATED world (content script)
 * e o MAIN world (main-world-bridge.js + wa-js).
 */
MSP.register('whatsapp/bridge-client', function (M) {
  'use strict';

  var protocol = M.require('shared/protocol');
  var logger = M.require('diagnostics/logger');

  var seq = 0;
  var pending = Object.create(null);
  var announced = false;

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    var data = event.data;
    if (!data || data[protocol.BRIDGE_FLAG] !== true) return;

    if (data.direction === 'announce') {
      announced = true;
      logger.debug('bridge', 'announce recebido', data.data);
      return;
    }

    if (data.direction !== 'response') return;
    var entry = pending[data.id];
    if (!entry) return;
    delete pending[data.id];

    if (data.ok) {
      entry.resolve(data.data);
    } else {
      var err = new Error((data.error && data.error.message) || 'erro do bridge');
      err.code = (data.error && data.error.code) || null;
      entry.reject(err);
    }
  });

  /**
   * Envia um comando ao bridge MAIN world.
   * @param {string} cmd PING | GET_COMPAT | GET_ACTIVE_CHAT | GET_CHAT |
   *                     GET_MESSAGE | GET_MESSAGES | GET_CONTACT | DOWNLOAD_MEDIA
   */
  function request(cmd, payload, timeoutMs) {
    var id = 'req-' + (++seq) + '-' + Date.now();
    var msg = {};
    msg[protocol.BRIDGE_FLAG] = true;
    msg.id = id;
    msg.direction = protocol.BRIDGE_REQUEST;
    msg.cmd = cmd;
    msg.payload = payload || {};

    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        if (pending[id]) {
          delete pending[id];
          var e = new Error('Timeout aguardando bridge (' + cmd + ')');
          e.code = 'bridge_timeout';
          reject(e);
        }
      }, timeoutMs || 60000);

      pending[id] = {
        resolve: function (data) { clearTimeout(timer); resolve(data); },
        reject: function (err) { clearTimeout(timer); reject(err); }
      };

      try {
        window.postMessage(msg, window.location.origin);
      } catch (e) {
        clearTimeout(timer);
        delete pending[id];
        reject(e);
      }
    });
  }

  function isAnnounced() {
    return announced;
  }

  return { request: request, isAnnounced: isAnnounced };
});
