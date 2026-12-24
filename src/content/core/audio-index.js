/**
 * MegaSaverPilas — AudioIndex (v0.2.1)
 * -------------------------------------
 * Índice AUTORITATIVO de mensagens de áudio da conversa ativa, obtido pelo
 * bridge MAIN world (wa-js lê os stores internos do WhatsApp — imune a
 * mudanças de DOM/classes/ícones).
 *
 * Por que existe: as caixinhas de seleção dependem de detectar áudio no DOM;
 * se o WhatsApp mudar os ícones, a detecção DOM falha. Com este índice a UI
 * sabe EXATAMENTE quais data-ids são áudio, e o painel "Lista de áudios"
 * permite selecionar mensagens que nem estão renderizadas (virtualização).
 *
 * Complementa (não substitui) a detecção DOM: união das duas fontes.
 */
MSP.register('core/audio-index', function (M) {
  'use strict';

  var bridge = M.require('whatsapp/bridge-client');
  var logger = M.require('diagnostics/logger');

  var PAGE = 200;          // mensagens por página (wa-js getMessages)
  var MAX_PAGES = 10;      // até 2000 mensagens varridas por atualização

  var byChat = Object.create(null);  // chatId -> { audios: [], fetchedAt }
  var currentChatId = null;
  var source = 'empty';    // 'bridge' | 'empty'
  var lastError = null;
  var refreshing = false;
  var listeners = [];
  var pollTimer = null;
  var lastChatCheck = 0;

  function notify(evt) {
    listeners.slice().forEach(function (fn) {
      try { fn(evt); } catch (e) { /* ignore */ }
    });
  }

  function onChange(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function isAudioType(t) {
    return t === 'ptt' || t === 'audio' || t === 'aud' || t === 'sticker~audio';
  }

  /**
   * Varre a conversa ativa página por página (mais recentes -> antigas)
   * e coleta todas as mensagens de áudio com metadados essenciais.
   */
  async function refresh() {
    if (refreshing) return { ok: true, skipped: true };
    refreshing = true;
    try {
      var chatRes;
      try {
        chatRes = await bridge.request('GET_ACTIVE_CHAT', {}, 20000);
      } catch (e) {
        lastError = String(e && e.message);
        source = 'empty';
        return { ok: false, error: lastError };
      }
      var chat = chatRes && chatRes.chat;
      if (!chat || !chat.id) {
        source = 'empty';
        return { ok: false, error: 'no_active_chat' };
      }

      if (chat.id !== currentChatId) {
        logger.info('audio-index', 'conversa ativa mudou', {
          de: currentChatId, para: chat.id
        });
        currentChatId = chat.id;
      }

      var audios = [];
      var cursor = null;
      var pages = 0;

      while (pages < MAX_PAGES) {
        var payload = { chatId: chat.id, count: PAGE };
        if (cursor) {
          payload.id = cursor;
          payload.direction = 'before';
        }
        var res;
        try {
          res = await bridge.request('GET_MESSAGES', payload, 30000);
        } catch (e) {
          // primeira página falhou = bridge indisponível; páginas seguintes
          // falharem = termina com o que já coletamos
          if (!pages) {
            lastError = String(e && e.message);
            source = 'empty';
            logger.warn('audio-index', 'GET_MESSAGES falhou', lastError);
            return { ok: false, error: lastError };
          }
          break;
        }
        var msgs = (res && res.messages) || [];
        if (!msgs.length) break;

        for (var i = 0; i < msgs.length; i++) {
          var m = msgs[i];
          if (m && isAudioType(m.type)) {
            audios.push({
              id: m.id,
              type: m.type === 'audio' ? 'audio' : 'ptt',
              timestamp: m.timestamp,
              duration: m.duration,
              fromMe: !!m.fromMe,
              participant: m.participant || null,
              chatId: m.chatId || chat.id,
              mimetype: m.mimetype || null,
              filename: m.filename || null
            });
          }
        }

        pages++;
        cursor = msgs[msgs.length - 1].id;
        if (msgs.length < PAGE) break; // chegou ao início da conversa
      }

      // ordem cronológica (getMessages devolve mais recente primeiro)
      audios.sort(function (a, b) {
        return (a.timestamp || 0) - (b.timestamp || 0);
      });

      byChat[chat.id] = { audios: audios, fetchedAt: Date.now(), chatName: chat.name };
      source = 'bridge';
      lastError = null;

      logger.info('audio-index', 'índice atualizado', {
        conversa: chat.name || chat.id,
        paginas: pages,
        audios: audios.length
      });
      notify({ chatId: chat.id, count: audios.length });
      return { ok: true, count: audios.length, chatId: chat.id };
    } finally {
      refreshing = false;
    }
  }

  /** Metadados do índice para um id serializado (ou null). */
  function getFor(id) {
    if (!currentChatId || !byChat[currentChatId]) return null;
    var list = byChat[currentChatId].audios;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  /** true se o id é conhecido como áudio pelo índice. */
  function isAudio(id) {
    return getFor(id) !== null;
  }

  /** Todos os áudios da conversa ativa (cronológico). */
  function getAll() {
    if (!currentChatId || !byChat[currentChatId]) return [];
    return byChat[currentChatId].audios.slice();
  }

  function getChatName() {
    if (!currentChatId || !byChat[currentChatId]) return null;
    return byChat[currentChatId].chatName || null;
  }

  function getStatus() {
    return {
      source: source,
      chatId: currentChatId,
      count: getAll().length,
      error: lastError
    };
  }

  /**
   * Vigia mudanças de conversa ativa (SPA — sem eventos de navegação).
   * Barato: uma chamada GET_ACTIVE_CHAT a cada intervalo; só varre mensagens
   * quando o chat realmente mudou.
   */
  function startPolling(intervalMs) {
    if (pollTimer) return;
    var ms = intervalMs || 5000;
    pollTimer = setInterval(function () {
      if (Date.now() - lastChatCheck < ms) return;
      lastChatCheck = Date.now();
      bridge.request('GET_ACTIVE_CHAT', {}, 8000).then(function (res) {
        var chat = res && res.chat;
        if (chat && chat.id && chat.id !== currentChatId) {
          refresh().catch(function () { /* já logado */ });
        }
      }).catch(function () {
        /* bridge fora do ar — silencioso; o compat manager reporta */
      });
    }, ms);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  return {
    refresh: refresh,
    getFor: getFor,
    isAudio: isAudio,
    getAll: getAll,
    getChatName: getChatName,
    getStatus: getStatus,
    onChange: onChange,
    startPolling: startPolling,
    stopPolling: stopPolling
  };
});
