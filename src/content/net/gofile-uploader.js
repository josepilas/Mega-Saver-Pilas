/**
 * MegaSaverPilas — GofileUploader (v0.3.0)
 * ------------------------------------------
 * Envio OPCIONAL do ZIP final para o Gofile (https://gofile.io) e retorno
 * do link público de download.
 *
 * Estratégias:
 *   1) XHR multipart direto do content script (com barra de progresso —
 *      o Gofile aceita CORS de origem cruzada);
 *   2) fallback: service worker (o SW busca o blob: do content script e
 *      envia com fetch — host_permissions cobrem *.gofile.io, sem CORS).
 *
 * Privacidade: NADA é enviado a menos que o usuário escolha Gofile como
 * destino nas configurações (padrão: computador).
 */
MSP.register('net/gofile-uploader', function (M) {
  'use strict';

  var protocol = M.require('shared/protocol');
  var logger = M.require('diagnostics/logger');

  var UPLOAD_ENDPOINT = 'https://upload.gofile.io/uploadfile';
  var MAX_TRIES = 2;

  function extractLink(json) {
    if (!json || json.status !== 'ok' || !json.data) return null;
    var d = json.data;
    return d.downloadPage || d.downloadLink || d.url || null;
  }

  function parseError(json) {
    if (json && json.status === 'error') {
      var d = json.data;
      if (typeof d === 'string') return d;
      if (d && d.message) return String(d.message);
    }
    return null;
  }

  /**
   * Estratégia 1: XHR com progresso.
   * @returns {Promise<{url: string, method: 'xhr'}>}
   */
  function uploadViaXhr(blob, filename, opts) {
    return new Promise(function (resolve, reject) {
      try {
        var xhr = new XMLHttpRequest();
        xhr.open('POST', UPLOAD_ENDPOINT, true);
        xhr.timeout = 0; // uploads grandes: sem timeout global
        xhr.responseType = 'text';

        var cancelled = false;
        var abort = function () {
          cancelled = true;
          try { xhr.abort(); } catch (e) { /* ignore */ }
        };
        if (opts && opts.onAbortRegister) opts.onAbortRegister(abort);

        xhr.upload.onprogress = function (ev) {
          if (opts && opts.onProgress && ev.lengthComputable && ev.total) {
            opts.onProgress(ev.loaded / ev.total);
          }
        };
        xhr.onload = function () {
          if (cancelled) return reject(cancelError());
          var json = null;
          try { json = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
          if (xhr.status >= 200 && xhr.status < 300) {
            var link = extractLink(json);
            if (link) return resolve({ url: link, method: 'xhr' });
            return reject(serverError(parseError(json), xhr.status));
          }
          reject(serverError(parseError(json), xhr.status));
        };
        xhr.onerror = function () {
          if (cancelled) return reject(cancelError());
          var e = new Error('falha de rede ao contatar o Gofile (CORS/conexão)');
          e.code = 'gofile_network';
          reject(e);
        };
        xhr.ontimeout = function () {
          reject(new Error('tempo esgotado no envio para o Gofile'));
        };

        var fd = new FormData();
        fd.append('file', blob, filename || 'MegaSaverPilas.zip');
        xhr.send(fd);
      } catch (e) {
        reject(e);
      }
    });
  }

  /**
   * Estratégia 2: service worker (sem progresso).
   * O SW busca o blob: URL (host permission do WhatsApp cobre a origem) e
   * reenvia com fetch — imune a CORS.
   */
  async function uploadViaSw(blob, filename) {
    var url = URL.createObjectURL(blob);
    try {
      var res = await sendToSw({
        type: protocol.SW_UPLOAD_GOFILE,
        url: url,
        filename: filename || 'MegaSaverPilas.zip'
      });
      if (res && res.ok && res.url) {
        return { url: res.url, method: 'sw' };
      }
      var e = new Error((res && res.error) || 'envio via service worker falhou');
      e.code = 'gofile_sw_failed';
      throw e;
    } finally {
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }
  }

  function sendToSw(msg) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(msg, function (response) {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: 'sem resposta do SW' });
          }
        });
      } catch (e) {
        resolve({ ok: false, error: String(e && e.message) });
      }
    });
  }

  /**
   * Envia o arquivo com todas as estratégias e retentativas.
   * @param {Blob} blob
   * @param {string} filename
   * @param {object} opts { onProgress(p), isCancelled(), onAbortRegister(fn) }
   * @returns {Promise<{url: string, method: string}>}
   */
  async function upload(blob, filename, opts) {
    opts = opts || {};
    if (!blob || !blob.size) {
      var e0 = new Error('nada para enviar (arquivo vazio)');
      e0.code = 'gofile_empty';
      throw e0;
    }

    var lastError = null;
    for (var attempt = 0; attempt < MAX_TRIES; attempt++) {
      if (opts.isCancelled && opts.isCancelled()) throw cancelError();
      try {
        if (opts.onProgress) opts.onProgress(0);
        var out = await uploadViaXhr(blob, filename, opts);
        if (opts.onProgress) opts.onProgress(1);
        logger.info('gofile', 'upload concluído', {
          metodo: out.method, tamanho: blob.size, tentativa: attempt + 1
        });
        return out;
      } catch (e) {
        if (e.code === 'cancelled') throw e;
        lastError = e;
        logger.warn('gofile', 'tentativa XHR falhou', String(e && e.message));
        if (attempt + 1 < MAX_TRIES) {
          await sleep(1500);
        }
      }
    }

    // fallback: service worker
    if (opts.isCancelled && opts.isCancelled()) throw cancelError();
    try {
      logger.warn('gofile', 'usando fallback via service worker');
      var out2 = await uploadViaSw(blob, filename);
      logger.info('gofile', 'upload concluído via SW', { tamanho: blob.size });
      return out2;
    } catch (e) {
      if (e.code === 'cancelled') throw e;
      var msg = 'Não foi possível enviar para o Gofile (' +
        (String((e && e.message) || e)).slice(0, 140) +
        '). O arquivo NÃO foi perdido — salve no computador e tente de novo.';
      var err = new Error(msg);
      err.code = 'gofile_failed';
      err.cause = lastError;
      throw err;
    }
  }

  function serverError(serverMessage, status) {
    var e = new Error('Gofile respondeu erro' +
      (status ? ' (HTTP ' + status + ')' : '') +
      (serverMessage ? ': ' + String(serverMessage).slice(0, 140) : ''));
    e.code = 'gofile_server';
    return e;
  }

  function cancelError() {
    var e = new Error('envio cancelado pelo usuário');
    e.code = 'cancelled';
    return e;
  }

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  return { upload: upload };
});
