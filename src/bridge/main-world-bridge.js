/**
 * MegaSaverPilas — Main World Bridge
 * ----------------------------------
 * Executa no MAIN world (contexto da página do WhatsApp Web), junto ao wa-js.
 * Serve como ponte controlada entre o mundo da página e o content script (ISOLATED).
 *
 * Comunicação: window.postMessage com o flag __mspBridge.
 * O content script envia requisições; este bridge responde com o mesmo id.
 *
 * Segurança: o bridge expõe somente leitura de metadados e download de mídia.
 * Nenhum dado é enviado para fora do navegador.
 */
(function () {
  'use strict';

  var BRIDGE_FLAG = '__mspBridge';
  var REQUEST_TIMEOUT_MS = 60000;
  var MEDIA_TIMEOUT_MS = 180000;
  var READY_TIMEOUT_MS = 45000; // v0.2.2: 120s → 45s por comando + falha rápida
  // Override p/ testes/debug (não definido em produção):
  try {
    if (typeof window !== 'undefined' && typeof window.__MSP_READY_TIMEOUT_MS__ === 'number') {
      READY_TIMEOUT_MS = window.__MSP_READY_TIMEOUT_MS__;
    }
  } catch (eOver) { /* ignore */ }

  var log = [];
  function blog(msg) {
    var line = new Date().toISOString() + ' [bridge] ' + msg;
    log.push(line);
    if (log.length > 500) log.shift();
    try { console.debug('[MegaSaverPilas]', msg); } catch (e) { /* ignore */ }
  }

  function getLog() { return log.slice(); }

  /* ------------------------------------------------------------------ *
   * Espera o wa-js ficar pronto                                        *
   * ------------------------------------------------------------------ */

  function isWppDefined() {
    return typeof self.WPP !== 'undefined' && self.WPP !== null;
  }

  function wppReadyState() {
    if (!isWppDefined()) return 'absent';
    if (WPP.isFullReady) return 'full';
    if (WPP.isReady) return 'ready';
    return 'loading';
  }

  function waitForWpp(timeoutMs) {
    return new Promise(function (resolve) {
      var started = Date.now();
      var timer = setInterval(function () {
        var state = wppReadyState();
        if (state === 'full' || state === 'ready') {
          clearInterval(timer);
          resolve(true);
        } else if (Date.now() - started > timeoutMs) {
          clearInterval(timer);
          resolve(false);
        }
      }, 250);
    });
  }

  /* ------------------------------------------------------------------ *
   * Serialização defensiva dos modelos do WhatsApp                     *
   * ------------------------------------------------------------------ */

  function widToString(wid) {
    if (wid == null) return null;
    if (typeof wid === 'string') return wid;
    if (wid._serialized) return wid._serialized;
    try { return wid.toString(); } catch (e) { return null; }
  }

  function pickNumber(v, fallback) {
    return typeof v === 'number' && isFinite(v) ? v : fallback;
  }

  function serializeMsg(msg) {
    if (msg == null) return null;
    var id = msg.id || {};
    var mediaData = msg.mediaData || {};
    var mediaObject = msg.mediaObject || {};
    return {
      id: id._serialized || (typeof id === 'string' ? id : null),
      chatId: widToString(id.remote),
      fromMe: !!id.fromMe,
      participant: widToString(id.participant),
      type: msg.type || 'unknown',
      mimetype: msg.mimetype || mediaData.mimetype || null,
      filename: (typeof msg.filename === 'string' && msg.filename) || null,
      timestamp: pickNumber(msg.t, null),
      duration: pickNumber(mediaData.duration, pickNumber(mediaObject.duration, null)),
      size: pickNumber(mediaData.size, pickNumber(msg.filesize, null)),
      hasMedia: !!(msg.mediaData || msg.mediaObject),
      body: typeof msg.body === 'string' ? msg.body : null
    };
  }

  function serializeChat(chat) {
    if (chat == null) return null;
    var isGroup = !!(chat.isGroup || (chat.groupMetadata && chat.groupMetadata.id));
    return {
      id: widToString(chat.id),
      name: (typeof chat.name === 'string' && chat.name) ||
        (typeof chat.title === 'string' && chat.title) || null,
      isGroup: isGroup,
      participantCount: null
    };
  }

  function serializeContact(contact) {
    if (contact == null) return null;
    var id = contact.id || {};
    return {
      id: widToString(contact.id),
      name: (typeof contact.name === 'string' && contact.name) || null,
      pushname: (typeof contact.pushname === 'string' && contact.pushname) || null,
      number: (typeof contact.number === 'string' && contact.number) ||
        (typeof id.user === 'string' ? id.user : null),
      formattedName: (typeof contact.formattedName === 'string' && contact.formattedName) || null
    };
  }

  function resolvable(value) {
    return (value && typeof value.then === 'function') ? value : Promise.resolve(value);
  }

  function delay(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function activeChatId() {
    try {
      var chat = WPP.chat.getActiveChat();
      if (!chat) return null;
      return widToString(chat.id);
    } catch (e) {
      return null;
    }
  }

  /**
   * v0.2.2: o DOM pode entregar um data-id PARCIAL (ex.: "3EB0...@c.us",
   * sem o prefixo fromMe_chatId). O getMessageById do wa-js exige a chave
   * serializada completa — geramos variantes plausíveis e tentamos cada uma.
   */
  function candidateMessageIds(id) {
    var ids = [id];
    if (id && String(id).indexOf('_') < 0 && isWppDefined() && WPP.chat) {
      var chatId = activeChatId();
      if (chatId) {
        ids.push('false_' + chatId + '_' + id);
        ids.push('true_' + chatId + '_' + id);
      }
    }
    return ids;
  }

  /**
   * v0.3.1: o WhatsApp atual entrega data-id CURTO no DOM e as variantes
   * adivinhadas podem não bater com a chave real (formato LID/serialização
   * nova). Em vez de ADIVINHAR, VARRIAMOS as mensagens recentes da conversa
   * ativa (getMessages) e comparamos a parte curta (msg.id.id) — o objeto
   * devolvido tem a chave verdadeira, a mesma que o downloadMedia aceita.
   */
  function scanForShortId(shortId) {
    var chatId = activeChatId();
    if (!chatId || !WPP.chat || typeof WPP.chat.getMessages !== 'function') {
      return Promise.resolve(null);
    }
    blog('escaneando conversa ativa pelo id curto ' + shortId);
    return resolvable(WPP.chat.getMessages(chatId, { count: 100 }))
      .then(function (msgs) {
        var list = msgs || [];
        for (var i = 0; i < list.length; i++) {
          var m = list[i];
          var mid = m && m.id;
          if (mid && (mid.id === shortId ||
              (mid._serialized && mid._serialized.indexOf('_' + shortId) >= 0))) {
            blog('id curto encontrado por varredura: ' + mid._serialized);
            return m;
          }
        }
        return null;
      })
      .catch(function () { return null; });
  }

  /* ------------------------------------------------------------------ *
   * Comandos do bridge                                                  *
   * ------------------------------------------------------------------ */

  var commands = {

    PING: function () {
      var wpp = isWppDefined();
      return {
        pong: true,
        wppLoaded: wpp,
        wppReady: wpp ? WPP.isReady === true : false,
        wppFullReady: wpp ? WPP.isFullReady === true : false,
        wppVersion: wpp && WPP.version ? String(WPP.version) : null,
        waVersion: wpp && WPP.getWhatsAppVersion ? String(WPP.getWhatsAppVersion()) : null,
        log: getLog()
      };
    },

    GET_COMPAT: function () {
      var wpp = isWppDefined();
      var fns = {};
      if (wpp && WPP.chat) {
        fns.getMessageById = typeof WPP.chat.getMessageById === 'function';
        fns.getMessages = typeof WPP.chat.getMessages === 'function';
        fns.downloadMedia = typeof WPP.chat.downloadMedia === 'function';
        fns.getActiveChat = typeof WPP.chat.getActiveChat === 'function';
        fns.getChat = typeof WPP.chat.get === 'function';
      }
      if (wpp && WPP.contact) {
        fns.contactGet = typeof WPP.contact.get === 'function';
      }
      return {
        wppLoaded: wpp,
        readyState: wppReadyState(),
        functions: fns,
        waVersion: wpp && WPP.getWhatsAppVersion ? String(WPP.getWhatsAppVersion()) : null,
        wppVersion: wpp && WPP.version ? String(WPP.version) : null
      };
    },

    GET_ACTIVE_CHAT: function () {
      return resolvable(WPP.chat.getActiveChat()).then(function (chat) {
        return { chat: serializeChat(chat) };
      });
    },

    GET_CHAT: function (payload) {
      return resolvable(WPP.chat.get ? WPP.chat.get(payload.id) : null).then(function (chat) {
        return { chat: serializeChat(chat) };
      });
    },

    GET_MESSAGE: function (payload) {
      var rawId = String(payload.id || '');
      var ids = candidateMessageIds(rawId);
      function tryNext(i) {
        if (i >= ids.length) {
          // v0.3.1: todas as variantes falharam e o id é curto — varre as
          // mensagens recentes da conversa ativa pela parte curta REAL
          if (rawId && rawId.indexOf('_') < 0) {
            return scanForShortId(rawId).then(function (msg) {
              if (msg) return { message: serializeMsg(msg) };
              throw {
                code: 'message_not_found',
                message: 'Mensagem não encontrada (tentativas: ' + (ids.length + 1) + '): ' + payload.id
              };
            });
          }
          throw {
            code: 'message_not_found',
            message: 'Mensagem não encontrada (tentativas: ' + ids.length + '): ' + payload.id
          };
        }
        var p;
        try {
          p = resolvable(WPP.chat.getMessageById(ids[i]));
        } catch (e) {
          p = Promise.reject(e);
        }
        return p.then(function (msg) {
          if (Array.isArray(msg)) msg = msg[0];
          if (!msg) return tryNext(i + 1);
          return { message: serializeMsg(msg) };
        }, function () {
          return tryNext(i + 1);
        });
      }
      return tryNext(0);
    },

    GET_MESSAGES: function (payload) {
      var opts = { count: payload.count || 50 };
      // paginação para trás (varredura completa da conversa pelo AudioIndex)
      if (payload.id) {
        opts.id = payload.id;
        opts.direction = payload.direction || 'before';
      }
      return resolvable(WPP.chat.getMessages(payload.chatId, opts))
        .then(function (msgs) {
          return { messages: (msgs || []).map(serializeMsg) };
        });
    },

    GET_CONTACT: function (payload) {
      return resolvable(WPP.contact.get(payload.id)).then(function (contact) {
        return { contact: serializeContact(contact) };
      });
    },

    DOWNLOAD_MEDIA: function (payload) {
      // Recebe o id CANÔNICO serializado (resolvido pelo GET_MESSAGE, que
      // normaliza data-ids parciais em chaves completas).
      function attempt() {
        var p;
        try {
          p = resolvable(WPP.chat.downloadMedia(payload.id));
        } catch (e) {
          p = Promise.reject(e);
        }
        return p.then(function (result) {
          if (result instanceof ArrayBuffer) {
            result = new Blob([result]);
          }
          if (!result || (typeof Blob !== 'undefined' && !(result instanceof Blob))) {
            throw {
              code: 'bad_download_result',
              message: 'downloadMedia retornou resultado inesperado: ' + typeof result
            };
          }
          return { blob: result };
        });
      }
      // O pipeline de mídia do WhatsApp é transitório (rede/cache): UMA
      // retentativa curta resolve boa parte das falhas (v0.2.2).
      return attempt().catch(function (err) {
        var msg = (err && (err.message || (err.error && err.error.message))) || String(err);
        blog('DOWNLOAD_MEDIA falhou ("' + msg + '") — segunda tentativa em 1,5s');
        return delay(1500).then(attempt);
      });
    },

    /**
     * v0.2.2: fetch de URLs blob:/data: NO MAIN WORLD. O WhatsApp cria os
     * blob: URLs do player no mundo da página; buscar a partir do mundo
     * ISOLATED (content script) pode ser bloqueado. Restrito a blob:/data:
     * — nunca vira um proxy de fetch arbitrário.
     */
    FETCH_URL: function (payload) {
      var url = String(payload.url || '');
      if (!/^(blob:|data:)/i.test(url)) {
        throw { code: 'bad_url', message: 'FETCH_URL aceita apenas URLs blob: e data:' };
      }
      return fetch(url).then(function (resp) {
        if (!resp.ok) {
          throw { code: 'fetch_failed', message: 'HTTP ' + resp.status + ' ao buscar mídia do player' };
        }
        return resp.blob();
      }).then(function (blob) {
        if (!blob || !blob.size) {
          throw { code: 'fetch_empty', message: 'Player devolveu blob vazio' };
        }
        return { blob: blob };
      });
    }
  };

  /* ------------------------------------------------------------------ *
   * Servidor postMessage                                                *
   * ------------------------------------------------------------------ */

  function ensureReady() {
    var state = wppReadyState();
    if (state === 'ready' || state === 'full') return Promise.resolve(true);
    if (state === 'absent') return Promise.resolve(false);
    // 'loading' → espera até READY_TIMEOUT_MS (45s). v0.2.2: antes o gate
    // esperava 120s UMA vez e depois executava comandos num WPP morto —
    // o resultado era um hang de 2 minutos seguido de erros crípticos.
    return waitForWpp(READY_TIMEOUT_MS);
  }

  function safeRun(cmd, payload) {
    var timeout = cmd === 'DOWNLOAD_MEDIA' ? MEDIA_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (!settled) { settled = true; reject(new Error('Timeout do comando ' + cmd)); }
      }, timeout);
      try {
        var fn = commands[cmd];
        if (!fn) throw new Error('Comando desconhecido: ' + cmd);
        resolvable(fn(payload)).then(function (result) {
          if (!settled) { settled = true; clearTimeout(timer); resolve(result); }
        }, function (err) {
          if (!settled) { settled = true; clearTimeout(timer); reject(err); }
        });
      } catch (e) {
        settled = true; clearTimeout(timer); reject(e);
      }
    });
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    var data = event.data;
    if (!data || data[BRIDGE_FLAG] !== true || !data.id || !data.cmd) return;
    if (data.direction !== 'request') return;

    blog('Requisição: ' + data.cmd);

    // PING/GET_COMPAT são leituras de flags: respondem IMEDIATAMENTE, sem
    // esperar o wa-js ficar pronto (v0.2.1 — antes o primeiro GET_COMPAT
    // podia bloquear 120s dentro do ensureReady e a UI toda travava).
    var isProbe = data.cmd === 'PING' || data.cmd === 'GET_COMPAT';
    var gate = isProbe ? Promise.resolve(true) : ensureReady();

    gate.then(function (ready) {
      // v0.2.2: WPP não pronto → erro CLARO e rápido (código wpp_not_ready).
      // O adapter wa-js faz backoff automático ao receber este código.
      if (!ready) {
        blog('wa-js não pronto (' + wppReadyState() + ') — respondendo wpp_not_ready');
        respond(data.id, false, null, {
          message: 'wa-js ainda não inicializou nesta página do WhatsApp (estado: ' +
            wppReadyState() + '). Verifique a aba Diagnóstico.',
          code: 'wpp_not_ready'
        });
        return null;
      }
      return safeRun(data.cmd, data.payload || {});
    }).then(function (result) {
      if (result !== null) respond(data.id, true, result);
    }, function (err) {
      var message = (err && (err.message || (err.error && err.error.message))) ||
        (typeof err === 'string' ? err : JSON.stringify(err));
      var code = (err && (err.code || (err.error && err.error.code))) || null;
      blog('Erro em ' + data.cmd + ': ' + message);
      respond(data.id, false, null, { message: String(message), code: code ? String(code) : null });
    });
  });

  function respond(id, ok, data, error) {
    var msg = {};
    msg[BRIDGE_FLAG] = true;
    msg.id = id;
    msg.direction = 'response';
    msg.ok = ok;
    if (ok) msg.data = data;
    else msg.error = error || { message: 'erro desconhecido' };
    window.postMessage(msg, window.location.origin);
  }

  /* Anúncio de presença (o content script pode carregar depois) */
  function announce() {
    var msg = {};
    msg[BRIDGE_FLAG] = true;
    msg.id = 'announce-' + Date.now();
    msg.direction = 'announce';
    msg.data = { wppLoaded: isWppDefined(), readyState: wppReadyState() };
    window.postMessage(msg, window.location.origin);
  }

  function startAnnouncing() {
    announce();
    setTimeout(announce, 3000);
    setTimeout(announce, 10000);
    setInterval(announce, 30000);
  }

  // v0.2.2: o anúncio não depende mais do ensureReady (que agora pode
  // demorar 45s ou falhar) — anuncia desde o carregamento e segue em loop.
  startAnnouncing();

  blog('Main world bridge carregado');
})();
