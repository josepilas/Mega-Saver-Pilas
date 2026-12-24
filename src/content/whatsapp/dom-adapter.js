/**
 * MegaSaverPilas — DomAdapter (modo de compatibilidade, spec §34)
 * ---------------------------------------------------------------
 * Fallback estrutural quando o wa-js não consegue inicializar. Extrai o que
 * for possível diretamente do DOM do WhatsApp Web:
 *
 *   - IDs de mensagem via div[data-id] (estável há anos)
 *   - tipo de mídia via data-icon="audio-play"/"audio-pause" (PTT)
 *   - data/hora via rodapé da bolha + separadores de data
 *   - mídia via elemento <audio> que o WhatsApp cria ao reproduzir
 *     (clique no play -> captura do blob: URL -> fetch -> pause)
 *
 * Este modo é deliberadamente conservador e registra tudo no diagnóstico.
 */
MSP.register('whatsapp/dom-adapter', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');
  var signals = M.require('whatsapp/dom-signals');

  var DATE_DIVIDER_RE = /^(hoje|ontem|segunda[- ]feira|ter[çc]a[- ]feira|quarta[- ]feira|quinta[- ]feira|sexta[- ]feira|s[áa]bado|domingo|\d{1,2}\/\d{1,2}\/\d{2,4})$/i;
  var TIME_RE = /^\d{1,2}:\d{2}(?:\s?(?:am|pm))?$/i;

  /* v0.2.1: #main é opcional — as linhas de mensagem são div[data-id] em
     qualquer ponto do documento (o WhatsApp pode não ter #main). */
  function chatPanel() {
    return document.querySelector('#main') || document.querySelector('main') || document.body;
  }

  function messageElements() {
    var root = chatPanel();
    if (!root) return [];
    return Array.prototype.slice.call(root.querySelectorAll('div[data-id]'));
  }

  function findByDataId(id) {
    var root = chatPanel();
    if (!root) return null;
    return root.querySelector('div[data-id="' + cssEscape(id) + '"]');
  }

  function cssEscape(s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return String(s).replace(/["\\]/g, '\\$&');
  }

  /* ---------------- chat atual ---------------- */

  function chatIdFromDataId(dataId) {
    // formatos: "<chat>_<id>" | "true_<chat>_<id>"
    var parts = String(dataId).split('_');
    if (parts[0] === 'true' && parts.length >= 3) return parts[1];
    if (parts.length >= 2) return parts[0];
    return null;
  }

  function headerTitle() {
    var main = chatPanel();
    if (!main) return null;
    // cabeçalho: primeiro header do painel; título = texto do elemento com dir=auto
    var headers = main.querySelectorAll('header');
    for (var i = 0; i < headers.length; i++) {
      var spans = headers[i].querySelectorAll('[dir="auto"]');
      for (var j = 0; j < spans.length; j++) {
        var t = (spans[j].textContent || '').trim();
        if (t && t.length < 80 && !TIME_RE.test(t)) return t;
      }
    }
    return null;
  }

  async function getCurrentChat() {
    var msgs = messageElements();
    if (!msgs.length) {
      var e = new Error('Nenhuma mensagem visível para detectar a conversa');
      e.code = 'no_active_chat';
      throw e;
    }
    var chatId = chatIdFromDataId(msgs[msgs.length - 1].getAttribute('data-id'));
    var name = headerTitle() || chatId || 'conversa';
    return { id: chatId, name: name, isGroup: null, participantCount: null };
  }

  /* ---------------- metadados de mensagem ---------------- */

  function detectDateBefore(el) {
    var node = el;
    var steps = 0;
    while (node && steps < 400) {
      node = node.previousElementSibling || (node.parentElement ? previousMsgSibling(node.parentElement, el) : null);
      steps++;
      if (!node) break;
      var text = shortText(node);
      if (text && DATE_DIVIDER_RE.test(text)) return text;
      if (node.querySelector && node.matches && node.matches('div[data-id]')) break;
    }
    return null;
  }

  function previousMsgSibling(scope, stopEl) {
    // sobe até achar irmão anterior no container de mensagens
    var parent = scope.parentElement;
    while (parent && !parent.querySelector('div[data-id]')) parent = parent.parentElement;
    if (!parent) return null;
    var prev = scope.previousElementSibling;
    return prev || null;
  }

  function shortText(el) {
    if (!el) return null;
    var t = (el.textContent || '').trim();
    return t.length <= 40 ? t : null;
  }

  function detectTimeInMessage(el) {
    var spans = el.querySelectorAll('span');
    var found = [];
    for (var i = 0; i < spans.length; i++) {
      var t = (spans[i].textContent || '').trim();
      if (TIME_RE.test(t)) found.push(t);
    }
    return found.length ? found[found.length - 1] : null;
  }

  function detectDurationInMessage(el) {
    // bolhas de PTT exibem "0:47" (não é hora do dia: sem dois pontos de HH)
    var spans = el.querySelectorAll('span');
    for (var i = 0; i < spans.length; i++) {
      var t = (spans[i].textContent || '').trim();
      var m = t.match(/^(\d{1,2}):(\d{2})$/);
      if (m) {
        var mm = parseInt(m[1], 10);
        var ss = parseInt(m[2], 10);
        if (mm < 60 && ss < 60) {
          var secs = mm * 60 + ss;
          // distingue de "14:32" do rodapé? rodapé também casa...
          // PTT normalmente exibe no corpo; guardamos o menor valor plausível
          if (secs <= 3600) return secs;
        }
      }
    }
    return null;
  }

  function detectType(el) {
    var t = signals.detectAudioType(el);
    if (t === 'ptt') return 'ptt';
    if (t === 'audio') return 'audio';
    if (el.querySelector('img')) return 'image';
    if (el.querySelector('video')) return 'video';
    return 'chat';
  }

  function detectSenderInGroup(el, incoming) {
    if (!incoming) return null;
    // heurística: primeiro span dir=auto antes do conteúdo, curto, com cor própria
    var spans = el.querySelectorAll('span[dir="auto"]');
    for (var i = 0; i < spans.length; i++) {
      var t = (spans[i].textContent || '').trim();
      if (t && t.length >= 2 && t.length <= 48 && !TIME_RE.test(t) && !DATE_DIVIDER_RE.test(t)) {
        return t;
      }
    }
    return null;
  }

  async function getMessage(id) {
    var el = findByDataId(id);
    if (!el) {
      var e = new Error('Mensagem não encontrada no DOM: ' + id);
      e.code = 'message_not_found';
      throw e;
    }
    var dataId = el.getAttribute('data-id');
    var incoming = !signals.fromMe(dataId);
    var timeText = detectTimeInMessage(el);
    var dateText = detectDateBefore(el);

    return {
      id: dataId,
      chatId: chatIdFromDataId(dataId),
      fromMe: !incoming,
      participant: null,
      type: detectType(el),
      mimetype: null,
      filename: null,
      timestamp: estimateTimestamp(dateText, timeText),
      duration: detectDurationInMessage(el),
      hasMedia: detectType(el) === 'ptt' || detectType(el) === 'audio',
      body: null,
      senderGuess: detectSenderInGroup(el, incoming)
    };
  }

  function estimateTimestamp(dateText, timeText) {
    var now = new Date();
    var d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (dateText && /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(dateText)) {
      var p = dateText.split('/');
      var year = parseInt(p[2], 10);
      if (year < 100) year += 2000;
      d = new Date(year, parseInt(p[1], 10) - 1, parseInt(p[0], 10));
    } else if (dateText && /^ontem$/i.test(dateText)) {
      d = new Date(d.getTime() - 86400000);
    } // "hoje"/semana: mantém hoje (estimativa)
    if (timeText) {
      var m = timeText.match(/^(\d{1,2}):(\d{2})/);
      if (m) d.setHours(parseInt(m[1], 10), parseInt(m[2], 10), 0, 0);
    }
    return Math.floor(d.getTime() / 1000);
  }

  /* ---------------- mídia via elemento <audio> ---------------- */
  /*
   * v0.2.2 — captura reescrita. Estratégia:
   *   1) fotografa os <audio> existentes e seus src ANTES do clique;
   *   2) clica no play da mensagem;
   *   3) espera um <audio> NOVO ou com src TROCADO (blob:/data:) — via
   *      MutationObserver + polling (o WhatsApp às vezes demora a atribuir
   *      o src, e reutiliza um único elemento global);
   *   4) busca os bytes NO MAIN WORLD (comando FETCH_URL do bridge) — buscar
   *      blob: da página a partir do mundo ISOLATED pode ser bloqueado;
   *      cai para fetch() direto se o bridge não responder;
   *   5) pausa a reprodução imediatamente.
   */

  function audioSrc(el) {
    var s = el && (el.src || (el.getAttribute && el.getAttribute('src')));
    return s ? String(s) : '';
  }

  function usableSrc(src) {
    return /^(blob:|data:)/i.test(src);
  }

  function snapshotAudios() {
    var map = [];
    var audios = document.querySelectorAll('audio');
    for (var i = 0; i < audios.length; i++) {
      map.push({ el: audios[i], src: audioSrc(audios[i]) });
    }
    return map;
  }

  /**
   * Espera um <audio> utilizável aparecer/trocar de src após o clique.
   * @param {Array} before  fotografia (snapshotAudios) tirada antes do clique
   * @param {number} timeoutMs
   * @returns {Promise<{el: Element, src: string}|null>}
   */
  function waitForFreshAudio(before, timeoutMs) {
    return new Promise(function (resolve) {
      var started = Date.now();

      function changed() {
        // 1) áudio DENTRO da linha da mensagem (preferencial)
        var scope = (waitForFreshAudio._scope && waitForFreshAudio._scope.querySelectorAll('audio')) || [];
        var i;
        for (i = 0; i < scope.length; i++) {
          var sIn = audioSrc(scope[i]);
          if (usableSrc(sIn)) return { el: scope[i], src: sIn };
        }
        // 2) áudio novo no documento (não existia antes)
        var audios = document.querySelectorAll('audio');
        for (i = 0; i < audios.length; i++) {
          var el = audios[i];
          var existed = false;
          for (var j = 0; j < before.length; j++) {
            if (before[j].el === el) { existed = true; break; }
          }
          if (!existed) {
            var sNew = audioSrc(el);
            if (usableSrc(sNew)) return { el: el, src: sNew };
          }
        }
        // 3) áudio existente cujo src TROCOU após o clique
        for (i = 0; i < audios.length; i++) {
          var el2 = audios[i];
          for (var k = 0; k < before.length; k++) {
            if (before[k].el === el2 && audioSrc(el2) !== before[k].src) {
              var sCh = audioSrc(el2);
              if (usableSrc(sCh)) return { el: el2, src: sCh };
            }
          }
        }
        // 4) áudio existente que JÁ TINHA blob:/data: (mesmo sem troca —
        //    o WhatsApp às vezes pré-carrega o PTT exibido)
        for (i = 0; i < audios.length; i++) {
          var sOld = audioSrc(audios[i]);
          if (usableSrc(sOld)) {
            for (var m = 0; m < before.length; m++) {
              if (before[m].el === audios[i] && usableSrc(before[m].src)) {
                return { el: audios[i], src: sOld };
              }
            }
          }
        }
        return null;
      }

      var observer = null;
      try {
        observer = new MutationObserver(function () {
          var hit = changed();
          if (hit) finish(hit);
        });
        observer.observe(document.documentElement, {
          childList: true, subtree: true, attributes: true, attributeFilter: ['src']
        });
      } catch (e) { /* observer indisponível — só polling */ }

      var timer = setInterval(function () {
        var hit = changed();
        if (hit) { finish(hit); return; }
        if (Date.now() - started > timeoutMs) finish(null);
      }, 200);

      function finish(hit) {
        clearInterval(timer);
        if (observer) { try { observer.disconnect(); } catch (e) { /* */ } }
        resolve(hit);
      }
    });
  }

  /** Busca os bytes de uma URL blob:/data: — MAIN world primeiro. */
  async function fetchViaBridgeOrDirect(url) {
    var bridge = M.require('whatsapp/bridge-client');
    // 1) MAIN world (onde o blob: nasceu) — caminho confiável
    try {
      var res = await bridge.request('FETCH_URL', { url: url }, 20000);
      if (res && res.blob && res.blob.size) return res.blob;
    } catch (e) {
      logger.warn('adapter', 'FETCH_URL no MAIN world falhou — tentando fetch direto', {
        url: url.slice(0, 40), erro: String(e && e.message)
      });
    }
    // 2) fetch direto no mundo ISOLATED (funciona em boa parte dos casos)
    var resp = await fetch(url);
    var blob = await resp.blob();
    if (!blob || !blob.size) {
      var err4 = new Error('Blob vazio ao capturar áudio do player');
      err4.code = 'dom_media_empty';
      throw err4;
    }
    return blob;
  }

  async function downloadMedia(id) {
    var el = findByDataId(id);
    if (!el) {
      var e = new Error('Mensagem não encontrada no DOM: ' + id);
      e.code = 'message_not_found';
      throw e;
    }
    var play = el.querySelector(
      '[data-icon="audio-play"], [data-icon="audio-pause"], ' +
      '[data-icon="play"], [data-icon="ptt"], button[aria-label*="roduz" i], button[aria-label*="lay" i]');
    if (!play) {
      var err = new Error('Nenhum botão de reprodução nesta mensagem (modo compatibilidade) — ' +
        'role a conversa até o áudio ficar visível e tente de novo');
      err.code = 'dom_media_unavailable';
      throw err;
    }

    logger.warn('adapter', 'modo compatibilidade: capturando áudio via player do WhatsApp', { id: id });

    // 1) fotografia dos <audio> atuais (o WhatsApp reutiliza UM elemento)
    var before = snapshotAudios();
    var wasPaused = play.getAttribute('data-icon') === 'audio-play';

    // 2) clique no play
    click(play);

    // 3) aguarda <audio> novo / src trocado (blob: ou data:)
    waitForFreshAudio._scope = el;
    var hit = await waitForFreshAudio(before, 25000);
    waitForFreshAudio._scope = null;

    if (!hit) {
      var err2 = new Error('O WhatsApp não criou o áudio ao reproduzir (timeout 25s). ' +
        'O player deste WhatsApp pode ser incompatível com a captura — use “Salvar log” para reportar.');
      err2.code = 'dom_media_timeout';
      // tenta parar a reprodução disparada
      try { pauseAll(); } catch (errP) { /* ignore */ }
      throw err2;
    }

    // 4) pausa imediatamente
    try {
      if (hit.el.pause) hit.el.pause();
      var pauseBtn = el.querySelector('[data-icon="audio-pause"]');
      if (pauseBtn) click(pauseBtn);
    } catch (err3) { /* ignore */ }

    // 5) busca os bytes (MAIN world primeiro)
    var blob = await fetchViaBridgeOrDirect(hit.src);
    if (wasPaused) {
      logger.info('adapter', 'áudio capturado do player', {
        id: id, bytes: blob.size, url: hit.src.slice(0, 40)
      });
    }
    return blob;
  }

  function pauseAll() {
    var audios = document.querySelectorAll('audio');
    for (var i = 0; i < audios.length; i++) {
      try { if (audios[i].pause) audios[i].pause(); } catch (e) { /* */ }
    }
  }

  function click(el) {
    try {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    } catch (e) {
      try { el.click(); } catch (e2) { /* ignore */ }
    }
  }

  /* ---------------- interface comum ---------------- */

  async function getSelectedMessages() {
    var selection = M.require('core/selection-manager');
    return selection.getRefs();
  }

  async function getChat(id) {
    return getCurrentChat();
  }

  async function getContact() {
    return null; // não disponível no modo compatibilidade
  }

  async function resolveMessage(raw, chatInfo) {
    var chat = chatInfo || await getCurrentChat().catch(function () { return null; });
    var settings = M.require('settings/settings-store').get();
    var senderName = raw.fromMe
      ? (settings.metadata.author || 'Eu')
      : (raw.senderGuess || (chat && chat.name) || 'desconhecido');
    return {
      messageId: raw.id,
      chatId: raw.chatId || (chat && chat.id),
      chatName: (chat && chat.name) || 'conversa',
      senderId: raw.fromMe ? null : (raw.chatId || null),
      senderName: senderName,
      fromMe: !!raw.fromMe,
      type: raw.type,
      timestamp: raw.timestamp,
      duration: raw.duration,
      mimeType: raw.mimeType || null,
      filename: raw.filename || null
    };
  }

  function probe() {
    var panel = document.querySelector('#main') || document.querySelector('main');
    var count = messageElements().length;
    return Promise.resolve({
      domMode: true,
      hasMain: !!panel,
      hasDataIds: count > 0,
      messageCount: count,
      iconFingerprint: signals.iconFingerprint()
    });
  }

  return {
    name: 'dom',
    degraded: true,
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
