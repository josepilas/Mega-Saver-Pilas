/**
 * MegaSaverPilas — Protocolo (versão MSP bundle)
 *
 * ⚠ Manter sincronizado com src/shared/protocol-es.js (versão ES module).
 * O teste scripts/test_unit.js verifica a paridade entre os dois arquivos.
 */
MSP.register('shared/protocol', function () {
  'use strict';

  return Object.freeze({
    BRIDGE_FLAG: '__mspBridge',

    // Mensagens runtime (content script / popup -> service worker)
    SW_PING: 'SW_PING',
    SW_SAVE_FILE: 'SW_SAVE_FILE',
    SW_SAVE_FILE_BEGIN: 'SW_SAVE_FILE_BEGIN',
    SW_SAVE_FILE_CHUNK: 'SW_SAVE_FILE_CHUNK',
    SW_SAVE_FILE_END: 'SW_SAVE_FILE_END',
    SW_OPEN_PAGE: 'SW_OPEN_PAGE',
    SW_SAVE_LOG: 'SW_SAVE_LOG',
    SW_UPLOAD_GOFILE: 'SW_UPLOAD_GOFILE',

    // Mensagens runtime (service worker -> content script)
    CTX_TRIGGER_EXPORT: 'CTX_TRIGGER_EXPORT',
    CTX_GET_STATUS: 'CTX_GET_STATUS',
    CTX_SHOW_TOOLBAR: 'CTX_SHOW_TOOLBAR',
    CTX_SHOW_LIST: 'CTX_SHOW_LIST',

    // Modos de exportação / presets
    MODE_QUICK: 'quick',
    MODE_COMPLETE: 'complete',
    MODE_PRESERVATION: 'preservation',
    MODE_COMBINED: 'combined',
    MODE_COMBINED_VIDEO: 'combined-video',
    MODE_FULL: 'full',

    // Direção das mensagens do bridge
    BRIDGE_REQUEST: 'request',
    BRIDGE_RESPONSE: 'response',

    EXT_VERSION: '0.3.1'
  });
});
