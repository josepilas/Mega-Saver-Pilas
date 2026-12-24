/**
 * MegaSaverPilas — WaJsAdapter
 * ----------------------------
 * Implementação primária do WhatsAppAdapter usando o wa-js (via bridge MAIN).
 *
 * Todas as chamadas são defensivas: qualquer formato inesperado vira um erro
 * claro com código, que o CompatibilityManager e a fila de processamento
 * tratam sem abortar a exportação inteira (spec §28).
 */
MSP.register('whatsapp/wa-js-adapter', function (M) {
  'use strict';

  var bridge = M.require('whatsapp/bridge-client');
  var normalizer = M.require('metadata/metadata-normalizer');
  var logger = M.require('diagnostics/logger');

  var contactCache = Object.create(null);

  var READY_WAIT_BUDGET_MS = 90000; // orçamento total de espera pelo wa-js
  var wppDeadUntil = 0;            // v0.2.2: janela de falha rápida após sonda exaustiva

  function markWppDead() {
    wppDeadUntil = Date.now() + 60000;
  }

  function isWppMarkedDead() {
    return Date.now() < wppDeadUntil;
  }

  /* ---------------- espera do wa-js (v0.2.2) ---------------- */

  /**
   * Sonda barata (GET_COMPAT responde na hora, sem gate) até o wa-js ficar
   * pronto ou estourar o orçamento.
   * @returns {Promise<boolean>} true se ficou pronto
   */
  async function probeReady(budgetMs) {
    var stopAt = Date.now() + budgetMs;
    while (Date.now() < stopAt) {
      try {
        var compat = await bridge.request('GET_COMPAT', {}, 8000);
        if (compat && (compat.readyState === 'ready' || compat.readyState === 'full')) {
          return true;
        }
      } catch (e) { /* bridge sumiu — segue sondando */ }
      await sleep(2000);
    }
    return false;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  /**
   * request com backoff p/ wpp_not_ready: a primeira tentativa já espera o
   * gate do bridge (45s); se vier wpp_not_ready, sondamos com GET_COMPAT
   * (barato) e repetimos assim que ficar pronto — no máximo uma vez, dentro
   * do orçamento total.
   *
   * v0.2.2: após UMA sonda exaustiva sem sucesso (ou timeout do bridge em
   * comando leve), marcamos o wa-js como "morto" por 60s: os próximos itens
   * falham NA HORA em vez de esperar 45–135s cada — o compat manager degrada
   * para o modo DOM nesse intervalo e o lote segue por lá.
   */
  async function requestReady(cmd, payload, timeoutMs) {
    if (cmd !== 'DOWNLOAD_MEDIA' && isWppMarkedDead()) {
      var dead = new Error('wa-js indisponível nesta página (verificando novamente em instantes) — ' +
        'o modo de compatibilidade assume em seguida');
      dead.code = 'wpp_not_ready';
      throw dead;
    }
    try {
      return await bridge.request(cmd, payload, timeoutMs);
    } catch (e) {
      if (e.code !== 'wpp_not_ready' && e.code !== 'bridge_timeout') throw e;
      if (cmd === 'DOWNLOAD_MEDIA' && e.code === 'bridge_timeout') throw e;
      logger.warn('adapter', 'wa-js não pronto (' + cmd + ') — aguardando inicialização…');
      var ready = await probeReady(READY_WAIT_BUDGET_MS);
      if (!ready) {
        markWppDead();
        e.message = 'wa-js não inicializou nesta página do WhatsApp ' +
          '(aguardou ' + Math.round(READY_WAIT_BUDGET_MS / 1000) + 's). ' +
          'Use “Salvar log” no painel de progresso para diagnóstico.';
        throw e;
      }
      return bridge.request(cmd, payload, timeoutMs);
    }
  }

  /* ---------------- contatos ---------------- */

  function contactDisplayName(contact, fallback) {
    if (!contact) return fallback || 'desconhecido';
    var name = contact.name || contact.pushname || contact.formattedName || contact.number;
    return name || fallback || 'desconhecido';
  }

  async function getContact(id) {
    if (!id) return null;
    if (contactCache[id]) return contactCache[id];
    try {
      var res = await bridge.request('GET_CONTACT', { id: id });
      contactCache[id] = res.contact || null;
      return contactCache[id];
    } catch (e) {
      logger.warn('adapter', 'getContact falhou para ' + id, String(e && e.message));
      return null;
    }
  }

  /* ---------------- interface WhatsAppAdapter ---------------- */

  async function getCurrentChat() {
    var res = await requestReady('GET_ACTIVE_CHAT', {}, 60000);
    if (!res.chat) {
      var e = new Error('Nenhuma conversa ativa detectada');
      e.code = 'no_active_chat';
      throw e;
    }
    return res.chat;
  }

  async function getChat(id) {
    var res = await bridge.request('GET_CHAT', { id: id });
    return res.chat;
  }

  async function getSelectedMessages() {
    // A seleção é responsabilidade do SelectionManager (UI própria + DOM).
    var selection = M.require('core/selection-manager');
    return selection.getRefs();
  }

  /**
   * @returns {Promise<object>} registro bruto normalizável (metadados, sem blob)
   */
  async function getMessage(id) {
    var res;
    try {
      res = await requestReady('GET_MESSAGE', { id: id }, 60000);
    } catch (e) {
      e.code = e.code || 'get_message_failed';
      throw e;
    }
    if (!res.message) {
      var err = new Error('Mensagem não encontrada: ' + id);
      err.code = 'message_not_found';
      throw err;
    }
    return res.message;
  }

  async function downloadMedia(id) {
    var res = await requestReady('DOWNLOAD_MEDIA', { id: id }, 185000);
    if (!res.blob || !(res.blob instanceof Blob)) {
      var e = new Error('Mídia indisponível para: ' + id);
      e.code = 'media_unavailable';
      throw e;
    }
    return res.blob;
  }

  /**
   * Resolve o registro bruto de uma mensagem em dados completos para
   * normalização (inclui remetente via contato e nome da conversa).
   */
  async function resolveMessage(raw, chatInfo) {
    raw = raw || {};
    var chat = chatInfo || null;
    if (!chat && raw.chatId) {
      chat = await getChat(raw.chatId).catch(function () { return null; });
    }

    var senderName = null;
    var senderId = null;
    var authorSetting = M.require('settings/settings-store').get().metadata.author;

    if (raw.fromMe) {
      senderId = null;
      senderName = authorSetting || 'Eu';
    } else if (raw.participant) {
      senderId = raw.participant;
      var pc = await getContact(raw.participant);
      senderName = contactDisplayName(pc, phoneFromJid(raw.participant));
    } else if (raw.chatId) {
      senderId = raw.chatId;
      var cc = await getContact(raw.chatId);
      senderName = contactDisplayName(cc, phoneFromJid(raw.chatId));
    }

    return {
      messageId: raw.id,
      chatId: raw.chatId || (chat && chat.id),
      chatName: (chat && chat.name) || (chat && chat.id ? phoneFromJid(chat.id) : 'conversa'),
      senderId: senderId,
      senderName: senderName || 'desconhecido',
      fromMe: !!raw.fromMe,
      type: raw.type,
      timestamp: raw.timestamp,
      duration: raw.duration,
      mimeType: raw.mimetype,
      filename: raw.filename
    };
  }

  function phoneFromJid(jid) {
    if (!jid) return null;
    var m = String(jid).match(/^(\d+)@/);
    return m ? m[1] : String(jid);
  }

  /** Compatibilidade com o dom-adapter (mesma assinatura). */
  function probe() {
    return bridge.request('GET_COMPAT', {}, 15000).catch(function () { return null; });
  }

  return {
    name: 'wa-js',
    getCurrentChat: getCurrentChat,
    getChat: getChat,
    getSelectedMessages: getSelectedMessages,
    getMessage: getMessage,
    resolveMessage: resolveMessage,
    downloadMedia: downloadMedia,
    getContact: getContact,
    probe: probe
  };
});
