/**
 * MegaSaverPilas — SHA-256 Engine (spec §23)
 * ------------------------------------------
 * Web Crypto API — nenhum servidor envolvido.
 * O hash é sempre calculado sobre o Blob ORIGINAL, antes de qualquer conversão.
 */
MSP.register('hashing/sha256', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');

  function hex(buffer) {
    var view = new Uint8Array(buffer);
    var out = '';
    for (var i = 0; i < view.length; i++) {
      out += view[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  async function hashArrayBuffer(arrayBuffer) {
    var digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
    return hex(digest);
  }

  async function hashBlob(blob) {
    var buf = await blob.arrayBuffer();
    return hashArrayBuffer(buf);
  }

  async function hashString(text) {
    var enc = new TextEncoder();
    return hashArrayBuffer(enc.encode(String(text)));
  }

  return {
    hashArrayBuffer: hashArrayBuffer,
    hashBlob: hashBlob,
    hashString: hashString,
    hex: hex
  };
});
