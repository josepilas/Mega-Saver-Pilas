/**
 * MegaSaverPilas — SelectionUI (v0.3.1)
 * ---------------------------------------
 * Injeta caixinhas de seleção em cada mensagem de MÍDIA visível: áudios,
 * vídeos, imagens, figurinhas e documentos.
 *
 * v0.3.1 (correções críticas de "não dá para selecionar lotes/vídeos"):
 *   - IDs CANÔNICOS: o WhatsApp mudou o data-id para a forma CURTA
 *     ("3EB0..."); toda operação de seleção agora usa o id serializado
 *     real do índice do bridge (a exportação volta a funcionar);
 *   - ÁLBUNS (lotes): a linha ganha a caixinha de LOTE (marca todas) e
 *     CADA TILE da grade ganha sua própria caixinha — dá para escolher
 *     uma a uma direto no chat (ou dentro do visualizador, ver
 *     ui/media-viewer-select);
 *   - O tile final com "+N" marca as mídias restantes do álbum;
 *   - Linhas com data-id desconhecido pedem sincronização do índice
 *     (mensagens que acabaram de chegar);
 *   - Retângulo de seleção cobre qualquer tipo habilitado.
 *
 * Herdado da 0.2.1 (robustez no WhatsApp real):
 *   1. NÃO depende de #main — varre div[data-id] no documento inteiro;
 *   2. Observador no <body> com subtree:true;
 *   3. Caixinha DENTRO dos limites da linha;
 *   4. Re-scan periódico + listener de scroll (virtualização);
 *   5. Diagnóstico detalhado.
 */
MSP.register('ui/selection-ui', function (M) {
  'use strict';

  var selection = M.require('core/selection-manager');
  var mediaIndex = M.require('core/media-index');
  var signals = M.require('whatsapp/dom-signals');
  var logger = M.require('diagnostics/logger');

  var CHECK_CLASS = 'msp-select-check';
  var TILE_CLASS = 'msp-tile-check';
  var observer = null;
  var scanTimer = null;
  var intervalTimer = null;
  var active = false;
  var lastStats = '';

  /* ---------------- configuração ---------------- */

  /** Tipos habilitados nas configurações (selection.types). */
  function enabledCategories() {
    try {
      var t = M.require('settings/settings-store').get().selection.types;
      return {
        audio: t.audio !== false,
        video: t.video !== false,
        image: t.image !== false,
        document: t.document !== false
      };
    } catch (e) {
      return { audio: true, video: true, image: true, document: true };
    }
  }

  /* ---------------- ids canônicos (v0.3.1) ---------------- */

  /**
   * Id SERIALZADO canônico de um data-id do DOM (curto ou completo).
   * Sem índice, devolve o próprio data-id (modo degradado — só áudios).
   */
  function selId(dataId) {
    return mediaIndex.canonicalId(dataId);
  }

  /** O índice conhece este data-id (qualquer forma)? */
  function knownToIndex(dataId) {
    return mediaIndex.getFor(dataId) !== null;
  }

  /* ---------------- varredura ---------------- */

  /** Todas as linhas de mensagem do documento (data-id é exclusivo delas). */
  function messageRows() {
    return Array.prototype.slice.call(document.querySelectorAll('div[data-id]'));
  }

  /**
   * Uma linha é mídia selecionável?
   * Fonte 1: índice do bridge (autoritativo — id exato, aceita forma curta)
   * Fonte 2: heurísticas DOM. Para tipos NÃO-áudio, as heurísticas DOM só
   *          valem quando o bridge está vivo (o modo degradado só sabe
   *          baixar áudios — caixinhas de vídeo/imagem/doc seriam
   *          promessas falsas).
   * @returns {null|{type, how, category}} tipo detectado
   */
  function detectMedia(el, dataId) {
    var meta = mediaIndex.getFor(dataId);
    if (meta) {
      return { type: meta.type, how: 'bridge', category: mediaIndex.categoryOf(meta.type) };
    }
    // DOM: áudio sempre (modo degradado depende disso)
    var t = signals.detectAudioType(el);
    if (t) return { type: t, how: 'dom', category: 'audio' };
    // DOM: outros tipos só com bridge vivo (a linha pode ser antiga demais
    // para o índice, mas o download por id continua funcionando)
    if (mediaIndex.getStatus().source === 'bridge') {
      var mt = signals.detectMediaType(el);
      if (mt && mt !== 'ptt' && mt !== 'audio') {
        return { type: mt, how: 'dom', category: mediaIndex.categoryOf(mt) };
      }
    }
    return null;
  }

  /** Tipo é habilitado nas configurações? */
  function categoryEnabled(hit) {
    var en = enabledCategories();
    if (!hit.category) return false;
    if (hit.category === 'sticker') return en.image;
    return en[hit.category] !== false;
  }

  function injectAll(reason) {
    if (!active) return;

    var rows = messageRows();
    var mediaRows = 0;
    var byBridge = 0;
    var byDom = 0;
    var injected = 0;
    var filteredOut = 0;
    var unknownShorts = 0;
    var tileCount = 0;

    for (var i = 0; i < rows.length; i++) {
      var el = rows[i];
      var dataId = el.getAttribute('data-id');
      if (!dataId) continue;

      var known = knownToIndex(dataId);
      if (!known && dataId.indexOf('_') < 0) unknownShorts++;

      var existing = el.querySelector(':scope > .' + CHECK_CLASS);
      var hit = detectMedia(el, dataId);

      if (!hit || !categoryEnabled(hit)) {
        if (hit) filteredOut++;
        if (existing) existing.remove();
        removeTileChecks(el);
        continue;
      }

      mediaRows++;
      if (hit.how === 'bridge') byBridge++;
      else byDom++;

      if (!existing) {
        injectCheck(el, dataId, hit);
        injected++;
      } else {
        // atualiza o badge de lote caso o índice tenha chegado depois
        updateCheck(existing, el, dataId, hit);
      }

      // tiles do álbum: caixinha individual por tile (v0.3.1)
      tileCount += syncTiles(el, dataId);
    }

    // mensagem nova que o índice ainda não cobre? pede sincronização
    if (unknownShorts > 0 && mediaIndex.getStatus().source === 'bridge') {
      mediaIndex.requestSync();
    }

    // Diagnóstico: registra quando o cenário muda (essencial p/ suporte)
    var stats = rows.length + ' linhas, ' + mediaRows + ' mídias (' +
      byBridge + ' bridge, ' + byDom + ' dom), +' + injected + ', t' + tileCount +
      ', ?' + unknownShorts;
    if (stats !== lastStats) {
      lastStats = stats;
      logger.info('selection-ui', 'varredura (' + (reason || 'mutação') + ')', {
        linhas: rows.length,
        midias: mediaRows,
        viaBridge: byBridge,
        viaDom: byDom,
        novasCaixinhas: injected,
        tilesAlbum: tileCount,
        idsDesconhecidos: unknownShorts,
        tiposDesativados: filteredOut
      });
    }

    if (!rows.length) {
      signals.logFingerprintOnce();
    }
  }

  /* ---------------- caixinha da linha ---------------- */

  function injectCheck(messageEl, dataId, hit) {
    // A caixinha fica DENTRO dos limites da linha — nunca cortada pelo
    // overflow do container de rolagem:
    //   - mensagem ENVIADA por mim (data-id "true_..."): bolha à direita
    //     → caixinha no canto superior ESQUERDO da linha (área vazia)
    //   - mensagem RECEBIDA: bolha à esquerda → caixinha no canto
    //     superior DIREITO da linha (área vazia)
    if (getComputedStyle(messageEl).position === 'static') {
      messageEl.style.position = 'relative';
    }

    var check = document.createElement('div');
    check.className = CHECK_CLASS;
    check.setAttribute('role', 'checkbox');
    check.setAttribute('tabindex', '0');
    updateCheck(check, messageEl, dataId, hit);

    check.addEventListener('click', function (e) {
      e.stopPropagation();
      e.preventDefault();
      toggleVisual(check, messageEl, dataId);
    }, true);

    check.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        toggleVisual(check, messageEl, dataId);
      }
    }, true);

    check.addEventListener('pointerdown', function (e) {
      e.stopPropagation();
    }, true);

    messageEl.appendChild(check);
  }

  /** (Re)aplica classes/aria/título da caixinha da linha. */
  function updateCheck(check, messageEl, dataId, hit) {
    var canonical = selId(dataId);
    var meta = mediaIndex.getFor(dataId);
    var fromMe = meta ? meta.fromMe : signals.fromMe(dataId);

    // álbum? a linha representa 2+ mídias — a caixinha marca o LOTE inteiro
    var albumRow = signals.isAlbumRow(messageEl);
    var batch = albumRow ? mediaIndex.getBatchFor(canonical) : null;
    var isBatch = !!batch && batch.count > 1;

    check.setAttribute('data-msp-for', canonical);
    if (isBatch) check.setAttribute('data-msp-batch', batch.id);
    else check.removeAttribute('data-msp-batch');

    check.classList.toggle('msp-check-left', !!fromMe);
    check.classList.toggle('msp-check-right', !fromMe);
    check.classList.toggle('msp-check-batch', isBatch);

    var typeLabel = { ptt: 'áudio', audio: 'áudio', video: 'vídeo', image: 'imagem', sticker: 'figurinha', document: 'documento' };
    var label = typeLabel[hit.type] || 'mídia';

    var fully = isBatch && batchFullySelected(batch);
    var partial = isBatch && !fully && batchPartiallySelected(batch);
    check.setAttribute('aria-checked', (selection.isSelected(canonical) || fully) ? 'true' : 'false');
    check.setAttribute('aria-label', isBatch
      ? 'Selecionar o lote inteiro (' + batch.count + ' mídias)'
      : 'Selecionar esta mídia (' + label + ')');
    check.classList.toggle('msp-checked', selection.isSelected(canonical) || fully);
    check.classList.toggle('msp-partial', partial);
    check.title = isBatch
      ? 'Lote (álbum) com ' + batch.count + ' mídias — o clique marca todas. Para escolher uma a uma, use as caixinhas nos tiles (ou abra o álbum).'
      : 'MegaSaverPilas — selecionar este ' + label;
  }

  /** Todas as mídias do lote estão selecionadas? */
  function batchFullySelected(batch) {
    var items = mediaIndex.getBatchItems(batch.id);
    if (!items.length) return false;
    return items.every(function (it) { return selection.isSelected(it.id); });
  }

  /** Alguma (mas não todas) as mídias do lote estão selecionadas? */
  function batchPartiallySelected(batch) {
    var items = mediaIndex.getBatchItems(batch.id);
    if (!items.length) return false;
    return items.some(function (it) { return selection.isSelected(it.id); });
  }

  function toggleVisual(check, messageEl, dataId) {
    // LOTE (álbum): alterna o lote inteiro
    if (messageEl && signals.isAlbumRow(messageEl)) {
      var batch = mediaIndex.getBatchFor(selId(dataId));
      if (batch && batch.count > 1) {
        var ids = mediaIndex.getBatchItems(batch.id).map(function (it) { return it.id; });
        selection.setMany(ids);
        refresh();
        return;
      }
    }
    selection.toggle(selId(dataId));
    refresh();
  }

  /* ---------------- tiles do álbum (v0.3.1) ---------------- */

  /**
   * Sincroniza as caixinhas individuais dos tiles da grade do álbum.
   * @returns {number} quantidade de tiles com caixinha
   */
  function syncTiles(rowEl, dataId) {
    var canonical = selId(dataId);
    var batch = mediaIndex.getBatchFor(canonical);
    var tiles = signals.findAlbumTiles(rowEl);

    if (!batch || batch.count < 2 || tiles.length < 2) {
      removeTileChecks(rowEl);
      return 0;
    }

    var items = mediaIndex.getBatchItems(batch.id);
    var n = 0;
    var hasRest = batch.count > tiles.length; // último tile "+N"

    for (var k = 0; k < tiles.length; k++) {
      if (!items[k] && !(k === tiles.length - 1 && hasRest && items.length)) break;
      n += ensureTileCheck(rowEl, tiles[k], batch, k, tiles.length, items);
    }
    return n;
  }

  /**
   * Garante a caixinha de um tile do álbum.
   * tile k: item do lote com batchIndex k; quando o lote tem mais itens
   * que tiles, o ÚLTIMO tile ("+N") representa os itens restantes.
   */
  function ensureTileCheck(rowEl, tileEl, batch, k, tileCount, items) {
    var rest = (k === tileCount - 1 && batch.count > tileCount);
    var check = tileEl.querySelector(':scope > .' + TILE_CLASS);
    if (!check) {
      if (getComputedStyle(tileEl).position === 'static') {
        tileEl.style.position = 'relative';
      }
      check = document.createElement('div');
      check.className = TILE_CLASS;
      check.setAttribute('role', 'checkbox');
      check.setAttribute('tabindex', '0');

      check.addEventListener('click', function (e) {
        e.stopPropagation();
        e.preventDefault();
        toggleTile(check);
      }, true);

      check.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          toggleTile(check);
        }
      }, true);

      check.addEventListener('pointerdown', function (e) {
        e.stopPropagation();
      }, true);

      tileEl.appendChild(check);
    }

    var ids = rest ? restIds(items, tileCount) : [items[k].id];
    check.setAttribute('data-msp-for', ids[0]);
    check.setAttribute('data-msp-batch', batch.id);
    check.setAttribute('data-msp-idx', String(k));
    if (rest) check.setAttribute('data-msp-rest', '1');
    else check.removeAttribute('data-msp-rest');

    var all = ids.every(function (id) { return selection.isSelected(id); });
    var some = !all && ids.some(function (id) { return selection.isSelected(id); });
    check.classList.toggle('msp-checked', all);
    check.classList.toggle('msp-partial', some);
    check.setAttribute('aria-checked', all ? 'true' : 'false');
    check.title = rest
      ? 'Marcar as ' + ids.length + ' mídias restantes do álbum (tile “+' + ids.length + '”)'
      : 'Marcar a mídia ' + (k + 1) + ' de ' + batch.count + ' do álbum';
    return 1;
  }

  /** Itens representados pelo tile "+N" (a partir do índice tileCount-1). */
  function restIds(items, tileCount) {
    var out = [];
    for (var i = tileCount - 1; i < items.length; i++) out.push(items[i].id);
    return out;
  }

  function toggleTile(check) {
    var batchId = check.getAttribute('data-msp-batch');
    var k = parseInt(check.getAttribute('data-msp-idx') || '0', 10);
    var rest = check.getAttribute('data-msp-rest') === '1';
    var items = mediaIndex.getBatchItems(batchId);
    if (!items.length) return;

    var tileCount = rowTileCount(check);
    if (rest) {
      var ids = restIds(items, tileCount || (k + 1));
      if (ids.length) selection.setMany(ids);
    } else if (items[k]) {
      selection.toggle(items[k].id);
    }
    refresh();
  }

  /** Quantos tiles a linha do check exibe (para o tile "+N"). */
  function rowTileCount(check) {
    var row = check.closest && check.closest('div[data-id]');
    if (!row) return 0;
    return row.querySelectorAll(':scope .' + TILE_CLASS).length ||
      row.querySelectorAll('.' + TILE_CLASS).length;
  }

  function removeTileChecks(rowEl) {
    var checks = rowEl.querySelectorAll('.' + TILE_CLASS);
    for (var i = 0; i < checks.length; i++) checks[i].remove();
  }

  /* ---------------- observação do DOM ---------------- */

  function scheduleScan(reason, delayMs) {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(function () {
      scanTimer = null;
      injectAll(reason);
    }, delayMs == null ? 300 : delayMs);
  }

  function start() {
    if (active) return;
    active = true;

    // 1) varredura imediata
    injectAll('início');

    // 2) mutações em toda a árvore (subtree — o WhatsApp monta tudo dentro
    //    de divs aninhadas; observar só filhos diretos não funciona)
    observer = new MutationObserver(function () {
      scheduleScan('mutação');
    });
    observer.observe(document.body, { childList: true, subtree: true });

    // 3) virtualização: WhatsApp recicla nós ao rolar
    window.addEventListener('scroll', onScroll, true);

    // 4) rede de segurança: re-scan leve a cada 1,5 s nos primeiros 60 s
    //    (chat pode demorar a montar após o load da extensão)
    var started = Date.now();
    intervalTimer = setInterval(function () {
      if (!active) return;
      scheduleScan('poll');
      if (Date.now() - started > 60000) {
        clearInterval(intervalTimer);
        intervalTimer = null;
      }
    }, 1500);

    // 5) quando o índice do bridge chegar (wa-js pronto), re-varre
    mediaIndex.onChange(function () {
      scheduleScan('índice bridge', 50);
    });

    logger.info('selection-ui', 'caixinhas de seleção ativadas (v0.3.1: mídias, lotes e tiles)');
  }

  var scrollTick = false;
  function onScroll() {
    if (scrollTick) return;
    scrollTick = true;
    setTimeout(function () {
      scrollTick = false;
      scheduleScan('scroll');
    }, 250);
  }

  function stop() {
    active = false;
    if (observer) { observer.disconnect(); observer = null; }
    if (intervalTimer) { clearInterval(intervalTimer); intervalTimer = null; }
    if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
    window.removeEventListener('scroll', onScroll, true);
    document.querySelectorAll('.' + CHECK_CLASS).forEach(function (el) { el.remove(); });
    document.querySelectorAll('.' + TILE_CLASS).forEach(function (el) { el.remove(); });
    lastStats = '';
  }

  /* ---------------- API ---------------- */

  /** Atualiza o visual de todas as caixinhas (após seleção/limpeza externa). */
  function refresh() {
    // caixinhas de linha (unitárias ou de lote)
    document.querySelectorAll('.' + CHECK_CLASS).forEach(function (el) {
      var dataId = el.getAttribute('data-msp-for');
      if (!dataId) return;
      var on = selection.isSelected(dataId);

      // caixinha de lote: marcada se TODAS as mídias do lote estão marcadas
      var batchId = el.getAttribute('data-msp-batch');
      if (!on && batchId) {
        var items = mediaIndex.getBatchItems(batchId);
        if (items.length) {
          var fully = items.every(function (it) { return selection.isSelected(it.id); });
          var some = items.some(function (it) { return selection.isSelected(it.id); });
          on = fully;
          el.classList.toggle('msp-partial', !fully && some);
        }
      } else {
        el.classList.remove('msp-partial');
      }

      el.classList.toggle('msp-checked', !!on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
    });

    // caixinhas de tile do álbum (unitárias ou "+N")
    document.querySelectorAll('.' + TILE_CLASS).forEach(function (el) {
      var batchId = el.getAttribute('data-msp-batch');
      var k = parseInt(el.getAttribute('data-msp-idx') || '0', 10);
      var rest = el.getAttribute('data-msp-rest') === '1';
      var items = mediaIndex.getBatchItems(batchId);
      if (!items.length) return;

      var ids;
      if (rest) {
        var tileCount = rowTileCount(el) || (k + 1);
        ids = restIds(items, tileCount);
      } else {
        ids = items[k] ? [items[k].id] : [];
      }
      if (!ids.length) return;

      var all = ids.every(function (id) { return selection.isSelected(id); });
      var some = !all && ids.some(function (id) { return selection.isSelected(id); });
      el.classList.toggle('msp-checked', all);
      el.classList.toggle('msp-partial', some);
      el.setAttribute('aria-checked', all ? 'true' : 'false');
    });
  }

  /**
   * IDs de todas as mídias atualmente selecionáveis (respeitando o filtro
   * de tipos): visíveis no DOM (união bridge+DOM) ∪ índice da conversa.
   * Sempre na forma CANÔNICA (serializada) quando o índice conhece.
   */
  function visibleMediaIds() {
    var seen = Object.create(null);
    var out = [];
    var rows = messageRows();
    for (var i = 0; i < rows.length; i++) {
      var el = rows[i];
      var id = el.getAttribute('data-id');
      if (id && !seen[id]) {
        var hit = detectMedia(el, id);
        if (hit && categoryEnabled(hit)) {
          seen[id] = true;
          var canonical = selId(id);
          if (out.indexOf(canonical) < 0) out.push(canonical);
        }
      }
    }
    // mídias que o bridge conhece mas que não estão renderizadas
    mediaIndex.getAll().forEach(function (m) {
      if (!seen[m.id] && categoryEnabled({ category: mediaIndex.categoryOf(m.type) })) {
        seen[m.id] = true;
        out.push(m.id);
      }
    });
    return out;
  }

  /** Compat 0.2.x: antigo visibleAudioIds(). */
  function visibleAudioIds() {
    return visibleMediaIds().filter(function (id) {
      var meta = mediaIndex.getFor(id);
      return !meta || mediaIndex.categoryOf(meta.type) === 'audio';
    });
  }

  /**
   * v0.3.1: IDs das mídias DENTRO de um retângulo da tela (seleção por
   * arrasto). Usada pelo marquee-select. Álbuns são avaliados TILE a TILE
   * (preciso); sem tiles reconhecíveis, o lote inteiro entra.
   * @param {{left,top,right,bottom}} rect coordenadas de viewport
   */
  function idsInRect(rect) {
    var out = [];
    var rows = messageRows();
    for (var i = 0; i < rows.length; i++) {
      var el = rows[i];
      var id = el.getAttribute('data-id');
      if (!id) continue;
      var hit = detectMedia(el, id);
      if (!hit || !categoryEnabled(hit)) continue;

      // lote (álbum): interseção por tile; fallback = linha inteira
      if (signals.isAlbumRow(el)) {
        var canonical = selId(id);
        var batch = mediaIndex.getBatchFor(canonical);
        if (batch && batch.count > 1) {
          var items = mediaIndex.getBatchItems(batch.id);
          var tiles = signals.findAlbumTiles(el);
          var picked = 0;

          if (tiles.length >= 2) {
            for (var k = 0; k < tiles.length; k++) {
              if (rectIntersects(tiles[k].getBoundingClientRect(), rect)) {
                if (k === tiles.length - 1 && batch.count > tiles.length) {
                  // tile "+N": todas as restantes
                  for (var r = tiles.length - 1; r < items.length; r++) pushUnique(out, items[r].id);
                } else if (items[k]) {
                  pushUnique(out, items[k].id);
                }
                picked++;
              }
            }
          }

          if (!picked && rectIntersects(el.getBoundingClientRect(), rect)) {
            // grade não reconhecida — lote inteiro (comportamento 0.3.0)
            items.forEach(function (it) { pushUnique(out, it.id); });
          }
          continue;
        }
      }

      if (rectIntersects(el.getBoundingClientRect(), rect)) {
        pushUnique(out, selId(id));
      }
    }
    return out;
  }

  function rectIntersects(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function pushUnique(arr, id) {
    if (arr.indexOf(id) < 0) arr.push(id);
  }

  /** Diagnóstico da UI de seleção (vai no export de logs). */
  function getDiagnostics() {
    var rows = messageRows();
    var mediaCount = 0;
    var byDom = 0;
    var tiles = 0;
    rows.forEach(function (el) {
      var id = el.getAttribute('data-id');
      if (id && detectMedia(el, id)) {
        mediaCount++;
        if (!mediaIndex.isMedia(id)) byDom++;
        tiles += el.querySelectorAll('.' + TILE_CLASS).length;
      }
    });
    return {
      totalLinhas: rows.length,
      midiasVisiveis: mediaCount,
      viaBridge: mediaCount - byDom,
      viaDom: byDom,
      tilesAlbum: tiles,
      tiposAtivados: enabledCategories(),
      indiceBridge: mediaIndex.getStatus(),
      fingerprintIcones: signals.iconFingerprint()
    };
  }

  return {
    start: start,
    stop: stop,
    refresh: refresh,
    injectAll: injectAll,
    visibleMediaIds: visibleMediaIds,
    visibleAudioIds: visibleAudioIds,
    idsInRect: idsInRect,
    selId: selId,
    getDiagnostics: getDiagnostics
  };
});
