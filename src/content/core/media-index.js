/**
 * MegaSaverPilas — MediaIndex (v0.3.1 — evolução do AudioIndex)
 * -------------------------------------------------------------
 * Índice AUTORITATIVO de mensagens de MÍDIA da conversa ativa (áudios,
 * vídeos, imagens, figurinhas e documentos), obtido pelo bridge MAIN world
 * (wa-js lê os stores internos do WhatsApp — imune a mudanças de DOM).
 *
 * Novidades da v0.3.1 (CRÍTICAS — o WhatsApp mudou o formato do data-id):
 *   - O DOM agora entrega data-id CURTO (ex.: "3EB0A252C25...") sem o
 *     prefixo fromMe_chatId_. O índice mantém mapas por id SERIALZADO e
 *     por id CURTO — getFor()/canonicalId() aceitam QUALQUER forma e
 *     devolvem o id serializado canônico real (o mesmo que o wa-js usa);
 *   - refresh "light": funde apenas a 1ª página (mensagens novas que
 *     chegaram com a conversa aberta) sem revarrer tudo;
 *   - requestSync(): a UI pede sincronização quando vê data-ids curtos
 *     desconhecidos (debounce interno).
 *
 * v0.3.0: todos os tipos de mídia; lotes (álbuns) por remetente+timestamp
 * iguais consecutivos; estatísticas por tipo p/ barra e regras de fusão.
 */
MSP.register('core/media-index', function (M) {
  'use strict';

  var bridge = M.require('whatsapp/bridge-client');
  var logger = M.require('diagnostics/logger');

  var PAGE = 200;          // mensagens por página (wa-js getMessages)
  var MAX_PAGES = 10;      // até 2000 mensagens varridas por atualização

  var byChat = Object.create(null);  // chatId -> { items, batches, byShort, fetchedAt }
  var shortGlobal = Object.create(null); // shortId -> chatId (todas as conversas)
  var currentChatId = null;
  var source = 'empty';    // 'bridge' | 'empty'
  var lastError = null;
  var refreshing = false;
  var listeners = [];
  var pollTimer = null;
  var lightTimer = null;
  var syncTimer = null;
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

  /* ---------------- tipos ---------------- */

  /** Tipos de mídia reconhecidos, mapeados no modelo interno. */
  var TYPE_MAP = {
    'ptt': 'ptt',
    'audio': 'audio',
    'aud': 'audio',
    'sticker~audio': 'audio',
    'video': 'video',
    'image': 'image',
    'sticker': 'sticker',
    'document': 'document',
    'documentAudio': 'document'
  };

  /** Normaliza o tipo cru do WhatsApp no tipo interno (ou null se não é mídia). */
  function mapType(rawType) {
    return TYPE_MAP[rawType] || null;
  }

  /** Categoria ampla p/ regras de UI: audio | video | image | document. */
  function categoryOf(type) {
    if (type === 'ptt' || type === 'audio') return 'audio';
    if (type === 'video') return 'video';
    if (type === 'image' || type === 'sticker') return 'image';
    if (type === 'document') return 'document';
    return null;
  }

  /* ---------------- lotes (álbuns) ---------------- */

  /**
   * Agrupa itens em lotes: mídias CONSECUTIVAS, do mesmo remetente, com o
   * MESMO timestamp (um álbum é enviado como uma única ação). Só imagens e
   * vídeos formam álbuns no WhatsApp.
   */
  function detectBatches(items) {
    var batches = {};  // batchId -> { id, count, firstTimestamp, types }
    var i = 0;
    while (i < items.length) {
      var a = items[i];
      var cat = categoryOf(a.type);
      if (cat !== 'image' && cat !== 'video') { i++; continue; }

      var j = i + 1;
      while (j < items.length) {
        var b = items[j];
        var bcat = categoryOf(b.type);
        if (bcat !== 'image' && bcat !== 'video') break;
        if (b.fromMe !== a.fromMe || b.participant !== a.participant) break;
        if ((b.timestamp || 0) !== (a.timestamp || 0)) break;
        j++;
      }

      if (j - i >= 2) {
        var batchId = 'batch-' + a.timestamp + '-' + i;
        batches[batchId] = {
          id: batchId,
          count: j - i,
          firstTimestamp: a.timestamp,
          fromMe: a.fromMe,
          participant: a.participant,
          types: {}
        };
        for (var k = i; k < j; k++) {
          items[k].batchId = batchId;
          items[k].batchIndex = k - i;
          batches[batchId].types[items[k].type] = true;
        }
      }
      i = j;
    }
    return batches;
  }

  /* ---------------- ids canônicos (v0.3.1) ---------------- */

  /**
   * Parte curta de um id serializado: "false_<chat>_3EB0..." -> "3EB0...".
   * JIDs não contêm "_", então o último segmento é sempre o id curto.
   */
  function shortIdOf(id) {
    var s = String(id || '');
    var i = s.lastIndexOf('_');
    return i >= 0 ? s.slice(i + 1) : s;
  }

  /** Reconstrói mapas shortId -> item de uma lista de itens. */
  function buildShortMap(items) {
    var map = Object.create(null);
    items.forEach(function (it) {
      var sh = shortIdOf(it.id);
      if (sh && !map[sh]) map[sh] = it;
    });
    return map;
  }

  /* ---------------- atualização ---------------- */

  /** Coleta itens de mídia de uma página de mensagens do bridge. */
  function collectPage(msgs, chatId, items) {
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i];
      var t = m && mapType(m.type);
      if (t) {
        items.push({
          id: m.id,
          type: t,
          timestamp: m.timestamp,
          duration: m.duration,
          size: m.size || null,
          fromMe: !!m.fromMe,
          participant: m.participant || null,
          chatId: m.chatId || chatId,
          mimetype: m.mimetype || null,
          filename: m.filename || null,
          batchId: null,
          batchIndex: null
        });
      }
    }
  }

  /** Deduplica por id preservando a ordem cronológica. */
  function dedupeAndSort(items) {
    var seen = Object.create(null);
    var out = [];
    items.forEach(function (it) {
      if (!seen[it.id]) { seen[it.id] = true; out.push(it); }
    });
    out.sort(function (a, b) { return (a.timestamp || 0) - (b.timestamp || 0); });
    return out;
  }

  /** Armazena o resultado completo e notifica ouvintes. */
  function commit(chat, items, pages, light) {
    var batches = detectBatches(items);
    byChat[chat.id] = {
      items: items,
      batches: batches,
      byShort: buildShortMap(items),
      fetchedAt: Date.now(),
      chatName: chat.name
    };
    // índice global de curtos (para achar mensagens de outras conversas)
    items.forEach(function (it) {
      var sh = shortIdOf(it.id);
      if (sh) shortGlobal[sh] = chat.id;
    });
    source = 'bridge';
    lastError = null;

    var batchCount = Object.keys(batches).length;
    logger.info('media-index', light ? 'índice sincronizado (leve)' : 'índice atualizado', {
      conversa: chat.name || chat.id,
      paginas: pages,
      midias: items.length,
      lotes: batchCount
    });
    notify({ chatId: chat.id, count: items.length, batches: batchCount, light: !!light });
    return { ok: true, count: items.length, batches: batchCount, chatId: chat.id };
  }

  /** Primeira página (mais recentes) — usada pelo refresh leve. */
  function fetchFirstPage(chatId) {
    return bridge.request('GET_MESSAGES', { chatId: chatId, count: PAGE }, 30000);
  }

  /**
   * Varre a conversa ativa página por página (mais recentes -> antigas)
   * e coleta todas as mensagens de mídia com metadados essenciais.
   *
   * opts.light=true: busca apenas a 1ª página e FUNDE com o índice
   * existente (captura mensagens novas sem revarrer o histórico).
   */
  async function refresh(opts) {
    if (refreshing) return { ok: true, skipped: true };
    refreshing = true;
    try {
      var light = !!(opts && opts.light);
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
        logger.info('media-index', 'conversa ativa mudou', {
          de: currentChatId, para: chat.id
        });
        currentChatId = chat.id;
      }

      var existing = byChat[chat.id];
      if (light && existing) {
        try {
          var res = await fetchFirstPage(chat.id);
          var fresh = (res && res.messages) || [];
          var merged = existing.items.concat([]);
          collectPage(fresh, chat.id, merged);
          return commit(chat, dedupeAndSort(merged), 1, true);
        } catch (e) {
          lastError = String(e && e.message);
          return { ok: false, error: lastError };
        }
      }

      var items = [];
      var cursor = null;
      var pages = 0;

      while (pages < MAX_PAGES) {
        var payload = { chatId: chat.id, count: PAGE };
        if (cursor) {
          payload.id = cursor;
          payload.direction = 'before';
        }
        var res2;
        try {
          res2 = await bridge.request('GET_MESSAGES', payload, 30000);
        } catch (e) {
          // primeira página falhou = bridge indisponível; páginas seguintes
          // falharem = termina com o que já coletamos
          if (!pages) {
            lastError = String(e && e.message);
            source = 'empty';
            logger.warn('media-index', 'GET_MESSAGES falhou', lastError);
            return { ok: false, error: lastError };
          }
          break;
        }
        var msgs = (res2 && res2.messages) || [];
        if (!msgs.length) break;

        collectPage(msgs, chat.id, items);

        pages++;
        cursor = msgs[msgs.length - 1].id;
        if (msgs.length < PAGE) break; // chegou ao início da conversa
      }

      // ordem cronológica (getMessages devolve mais recente primeiro)
      items = dedupeAndSort(items);

      return commit(chat, items, pages, false);
    } finally {
      refreshing = false;
    }
  }

  /**
   * v0.3.1: a UI chama quando vê data-ids curtos que o índice não cobre
   * (mensagem recém-chegada). Debounce de 2,5s; nada sem bridge.
   */
  function requestSync() {
    if (source !== 'bridge') return;
    if (syncTimer) return;
    syncTimer = setTimeout(function () {
      syncTimer = null;
      refresh({ light: true }).catch(function () { /* já logado */ });
    }, 2500);
  }

  /* ---------------- consultas ---------------- */

  function current() {
    if (!currentChatId || !byChat[currentChatId]) return null;
    return byChat[currentChatId];
  }

  /**
   * Metadados do índice para um id EM QUALQUER FORMA (serializado completo
   * ou curto — v0.3.1). Prioriza a conversa ativa; aceita de outras.
   */
  function getFor(id) {
    if (!id) return null;
    var c = current();
    if (c) {
      var list = c.items;
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) return list[i];
      }
      // forma curta (data-id do DOM atual do WhatsApp)
      var byShort = c.byShort;
      if (byShort) {
        var hit = byShort[String(id)];
        if (hit) return hit;
      }
    }
    // mensagem de outra conversa indexada
    var other = shortGlobal[String(id)];
    if (other && byChat[other]) {
      var list2 = byChat[other].items;
      for (var j = 0; j < list2.length; j++) {
        if (list2[j].id === id || shortIdOf(list2[j].id) === String(id)) return list2[j];
      }
    }
    return null;
  }

  /**
   * v0.3.1: id SERIALIZADO canônico de qualquer forma de entrada.
   * Devolve o próprio id quando o índice não o conhece (modo degradado).
   */
  function canonicalId(id) {
    var meta = getFor(id);
    return meta ? meta.id : id;
  }

  /** true se o id é conhecido como mídia pelo índice. */
  function isMedia(id) {
    return getFor(id) !== null;
  }

  /** Compat: ainda usado por chamadas antigas (alias de isMedia). */
  function isAudio(id) {
    var meta = getFor(id);
    return !!meta && categoryOf(meta.type) === 'audio';
  }

  /** Todas as mídias da conversa ativa (cronológico). */
  function getAll() {
    var c = current();
    return c ? c.items.slice() : [];
  }

  /** Lote de um id (ou null). */
  function getBatchFor(id) {
    var meta = getFor(id);
    if (!meta || !meta.batchId) return null;
    var c = current();
    return c ? (c.batches[meta.batchId] || null) : null;
  }

  /** Todos os lotes da conversa ativa. */
  function getBatches() {
    var c = current();
    if (!c) return {};
    var out = {};
    Object.keys(c.batches).forEach(function (k) { out[k] = c.batches[k]; });
    return out;
  }

  /** Mídias de um lote (cronológicas). */
  function getBatchItems(batchId) {
    var c = current();
    if (!c || !batchId) return [];
    return c.items.filter(function (it) { return it.batchId === batchId; });
  }

  function getChatName() {
    var c = current();
    return c ? (c.chatName || null) : null;
  }

  function getStatus() {
    return {
      source: source,
      chatId: currentChatId,
      count: getAll().length,
      batches: Object.keys(getBatches()).length,
      error: lastError
    };
  }

  /**
   * Estatísticas de uma lista de ids por categoria.
   * @returns {{total, audio, video, image, document, unknown}}
   */
  function statsFor(ids) {
    var out = { total: 0, audio: 0, video: 0, image: 0, document: 0, unknown: 0 };
    (ids || []).forEach(function (id) {
      out.total++;
      var meta = getFor(id);
      var cat = meta ? categoryOf(meta.type) : null;
      if (cat && out[cat] != null) out[cat]++;
      else out.unknown++;
    });
    return out;
  }

  /**
   * Valida a disponibilidade de um modo de fusão para uma lista de ids.
   * @returns {{ok: boolean, reason?: string}}
   */
  function fusionCheck(ids, requireType) {
    var stats = statsFor(ids);
    if (stats.unknown === stats.total && stats.total > 0) {
      // sem índice (modo degradado) — assume áudio (o modo degradado só
      // enxerga áudios mesmo)
      if (requireType === 'audio') return { ok: true };
      return { ok: false, reason: 'Sem índice de mídias (wa-js indisponível) — a fusão de vídeos precisa do índice.' };
    }
    if (requireType === 'audio' && (stats.video + stats.image + stats.document) > 0) {
      return { ok: false, reason: 'A seleção mistura outros tipos de mídia — a fusão em MP3 único só funciona apenas com áudios.' };
    }
    if (requireType === 'video' && (stats.audio + stats.image + stats.document) > 0) {
      return { ok: false, reason: 'A seleção mistura outros tipos de mídia — a fusão em vídeo único só funciona apenas com vídeos.' };
    }
    if (requireType === 'audio' && stats.audio === 0) return { ok: false, reason: 'Nenhum áudio na seleção.' };
    if (requireType === 'video' && stats.video === 0) return { ok: false, reason: 'Nenhum vídeo na seleção.' };
    return { ok: true };
  }

  /* ---------------- polling de conversa ---------------- */

  /**
   * Vigia mudanças de conversa ativa (SPA — sem eventos de navegação).
   * Barato: uma chamada GET_ACTIVE_CHAT a cada intervalo; só varre mensagens
   * quando o chat realmente mudou. A cada ~45s faz um refresh LEVE da
   * mesma conversa (captura mídias novas sem revarrer o histórico).
   */
  function startPolling(intervalMs) {
    if (pollTimer) return;
    var ms = intervalMs || 5000;
    var lastLightAt = Date.now();
    pollTimer = setInterval(function () {
      if (Date.now() - lastChatCheck < ms) return;
      lastChatCheck = Date.now();
      bridge.request('GET_ACTIVE_CHAT', {}, 8000).then(function (res) {
        var chat = res && res.chat;
        if (chat && chat.id && chat.id !== currentChatId) {
          refresh().catch(function () { /* já logado */ });
          lastLightAt = Date.now();
        } else if (chat && chat.id === currentChatId &&
                   Date.now() - lastLightAt > 45000) {
          lastLightAt = Date.now();
          refresh({ light: true }).catch(function () { /* silencioso */ });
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
    if (lightTimer) { clearTimeout(lightTimer); lightTimer = null; }
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
  }

  return {
    refresh: refresh,
    requestSync: requestSync,
    getFor: getFor,
    canonicalId: canonicalId,
    shortIdOf: shortIdOf,
    isMedia: isMedia,
    isAudio: isAudio,
    getAll: getAll,
    getBatches: getBatches,
    getBatchFor: getBatchFor,
    getBatchItems: getBatchItems,
    getChatName: getChatName,
    getStatus: getStatus,
    statsFor: statsFor,
    fusionCheck: fusionCheck,
    mapType: mapType,
    categoryOf: categoryOf,
    onChange: onChange,
    startPolling: startPolling,
    stopPolling: stopPolling
  };
});
