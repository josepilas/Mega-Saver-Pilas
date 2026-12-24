/**
 * MegaSaverPilas — MediaViewerSelect (v0.3.1)
 * ------------------------------------------------
 * Caixinha de seleção DENTRO do visualizador de mídia do WhatsApp.
 *
 * Por quê: os álbuns (lotes) são renderizados como uma grade única no
 * chat — o tile só mostra as primeiras mídias (com "+N"). Quando o usuário
 * ABRE o lote, o WhatsApp apresenta o visualizador em tela cheia com
 * navegação (setas) e um contador "n / m". Este módulo injeta uma caixinha
 * verde no visualizador para marcar/desmarcar A MÍDIA SENDO VISTA.
 *
 * Estratégia (multi-sinal, sem depender de classes obfuscadas):
 *   1. Detecta o visualizador: atributo [data-animate-media-viewer] OU
 *      overlay fixo de tela quase cheia contendo img/video grande;
 *   2. Contexto de entrada: o último pointerdown numa mídia do chat
 *      (linha + tile do álbum) nos últimos 4s;
 *   3. Mídia atual: pelo CONTADOR "n / m" do visualizador (sinal
 *      primário); sem contador, pelo tile de entrada + navegação por
 *      setas (cliques nos botões ou teclado);
 *   4. A caixinha aparece no canto superior esquerdo (abaixo do × do
 *      WhatsApp) e acompanha a navegação.
 *
 * O corpo recebe [data-msp-viewer-open] enquanto o visualizador está
 * aberto (o retângulo de seleção se desativa nesse estado).
 */
MSP.register('ui/media-viewer-select', function (M) {
  'use strict';

  var selection = M.require('core/selection-manager');
  var mediaIndex = M.require('core/media-index');
  var signals = M.require('whatsapp/dom-signals');
  var selectionUi = M.require('ui/selection-ui');
  var logger = M.require('diagnostics/logger');

  var CHECK_ID = 'msp-viewer-check';
  var ENTRY_WINDOW_MS = 4000;
  var COUNTER_RE = /^(\d+)\s*\/\s*(\d+)$/;

  var observer = null;
  var checkEl = null;
  var viewerRoot = null;
  var viewerObserver = null;
  var lastEntry = null;      // { dataId, tileIndex, at }
  var navDelta = 0;          // navegação por setas (sem contador)
  var currentIds = [];       // ids possíveis p/ a mídia atual (ordem: 1º = melhor)
  var active = false;

  /* ---------------- contexto de entrada ---------------- */

  /** Registra pointerdown em mídia do chat (linha/tile) p/ contexto. */
  function onPointerDownCapture(e) {
    try {
      var row = e.target && e.target.closest && e.target.closest('div[data-id]');
      if (!row) return;
      var dataId = row.getAttribute('data-id');
      if (!dataId) return;

      // em qual tile do álbum o clique aconteceu (-1 = fora dos tiles)
      var tileIndex = -1;
      var tiles = signals.findAlbumTiles(row);
      for (var k = 0; k < tiles.length; k++) {
        if (tiles[k] === e.target || tiles[k].contains(e.target)) {
          tileIndex = k;
          break;
        }
      }
      lastEntry = { dataId: dataId, tileIndex: tileIndex, at: Date.now() };
    } catch (err) { /* ignore */ }
  }

  /* ---------------- detecção do visualizador ---------------- */

  /** O visualizador de mídia está aberto? Retorna o elemento raiz. */
  function findViewer() {
    // sinal forte: atributo dedicado do WhatsApp
    var el = document.querySelector('[data-animate-media-viewer]');
    if (el && isVisibleOverlay(el)) return el;

    // fallback: overlay fixo quase-tela-cheia com mídia grande
    var candidates = document.querySelectorAll('body > div, #app > div');
    for (var i = candidates.length - 1; i >= 0; i--) {
      var c = candidates[i];
      if (!isVisibleOverlay(c)) continue;
      if (c.querySelector('div[data-id]')) continue; // painel do chat
      var media = c.querySelector('img, video');
      if (!media) continue;
      var r = media.getBoundingClientRect();
      var vw = window.innerWidth, vh = window.innerHeight;
      if (r.width >= vw * 0.4 || r.height >= vh * 0.4) return c;
    }
    return null;
  }

  function isVisibleOverlay(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var st = getComputedStyle(el);
    if (st.position !== 'fixed' && st.position !== 'absolute') return false;
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    var r = el.getBoundingClientRect();
    return r.width >= window.innerWidth * 0.85 && r.height >= window.innerHeight * 0.85;
  }

  /* ---------------- contador e item atual ---------------- */

  /** Contador "n / m" do visualizador (ou null). */
  function readCounter(root) {
    var nodes = root.querySelectorAll('span, div');
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.childElementCount !== 0) continue;
      var m = COUNTER_RE.exec((n.textContent || '').trim());
      if (m) {
        return { index: parseInt(m[1], 10) - 1, total: parseInt(m[2], 10) };
      }
    }
    return null;
  }

  /**
   * Determina os ids candidatos para a mídia atual.
   * @returns {string[]} na forma canônica (vazio = indeterminável)
   */
  function resolveCurrentIds() {
    if (!viewerRoot) return [];

    var counter = readCounter(viewerRoot);
    var entry = (lastEntry && Date.now() - lastEntry.at < ENTRY_WINDOW_MS)
      ? lastEntry : null;

    // contexto do álbum: pela entrada (linha clicada) ou pelo total
    var batchItems = null;
    if (entry) {
      var canonical = selectionUi.selId(entry.dataId);
      var batch = mediaIndex.getBatchFor(canonical);
      if (batch && batch.count > 1) {
        var items = mediaIndex.getBatchItems(batch.id);
        if (counter && counter.total === batch.count) {
          batchItems = items;
        } else if (!counter) {
          batchItems = items;
        } else if (counter.total !== batch.count) {
          // total diverge — tenta outro álbum visível com esse total
          batchItems = matchVisibleAlbum(counter.total) || items;
        }
      } else {
        // mídia avulsa (não-álbum)
        if (!counter || counter.total === 1) return [canonical];
        return matchVisibleAlbum(counter.total) ? [canonical] : [canonical];
      }
    } else if (counter) {
      batchItems = matchVisibleAlbum(counter.total);
    }

    if (batchItems && batchItems.length) {
      var idx = counter ? counter.index : -1;
      if (idx < 0 && entry && entry.tileIndex >= 0) {
        idx = entry.tileIndex + navDelta;
      }
      if (idx < 0) idx = 0;
      if (idx > batchItems.length - 1) idx = batchItems.length - 1;
      return [batchItems[idx].id];
    }

    return [];
  }

  /** Álbum visível no chat cujo total de mídias = total do contador. */
  function matchVisibleAlbum(total) {
    var rows = document.querySelectorAll('div[data-id]');
    var found = null;
    var foundCount = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var dataId = row.getAttribute('data-id');
      if (!dataId || !signals.isAlbumRow(row)) continue;
      var batch = mediaIndex.getBatchFor(selectionUi.selId(dataId));
      if (batch && batch.count === total) {
        found = mediaIndex.getBatchItems(batch.id);
        foundCount++;
        if (lastEntry && lastEntry.dataId === dataId) return found; // prioriza a entrada
      }
    }
    return foundCount === 1 ? found : null;
  }

  /* ---------------- caixinha ---------------- */

  function ensureCheck() {
    if (checkEl && document.getElementById(CHECK_ID)) return;
    checkEl = document.createElement('div');
    checkEl.id = CHECK_ID;
    checkEl.className = 'msp-viewer-check';
    checkEl.setAttribute('role', 'checkbox');
    checkEl.setAttribute('tabindex', '0');

    checkEl.addEventListener('click', function (e) {
      e.stopPropagation();
      e.preventDefault();
      toggleCurrent();
    }, true);

    checkEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        toggleCurrent();
      }
    }, true);

    checkEl.addEventListener('pointerdown', function (e) {
      e.stopPropagation();
    }, true);

    document.body.appendChild(checkEl);
  }

  function toggleCurrent() {
    var ids = resolveCurrentIds();
    if (!ids.length) {
      M.require('ui/notifications').info(
        'Não dá para saber qual mídia está aberta — navegue pelo álbum aberto no chat.');
      return;
    }
    selection.toggle(ids[0]);
    updateCheckState();
    M.require('ui/selection-ui').refresh();
  }

  function updateCheckState() {
    if (!checkEl) return;
    var ids = resolveCurrentIds();
    if (!ids.length) {
      checkEl.classList.remove('msp-checked');
      checkEl.setAttribute('aria-checked', 'false');
      checkEl.classList.add('msp-unknown');
      checkEl.title = 'MegaSaverPilas — abra a mídia pelo chat (ou aguarde o contador) para marcá-la aqui.';
      return;
    }
    checkEl.classList.remove('msp-unknown');
    var on = selection.isSelected(ids[0]);
    checkEl.classList.toggle('msp-checked', on);
    checkEl.setAttribute('aria-checked', on ? 'true' : 'false');
    checkEl.title = on
      ? 'MegaSaverPilas — desmarcar esta mídia'
      : 'MegaSaverPilas — marcar esta mídia';
  }

  function removeCheck() {
    if (checkEl) {
      checkEl.remove();
      checkEl = null;
    }
  }

  /* ---------------- ciclo de vida ---------------- */

  function onBodyMutation() {
    setTimeout(pollViewer, 60);
  }

  function pollViewer() {
    if (!active) return;
    var root = findViewer();

    if (root && !viewerRoot) {
      onViewerOpen(root);
    } else if (!root && viewerRoot) {
      onViewerClose();
    } else if (root && viewerRoot) {
      updateCheckState();
    }
  }

  function onViewerOpen(root) {
    viewerRoot = root;
    navDelta = 0;
    document.body.setAttribute('data-msp-viewer-open', '1');
    ensureCheck();
    updateCheckState();
    logger.debug('viewer', 'visualizador de mídia aberto — caixinha injetada');

    // observa mudanças dentro do viewer (contador/navegação)
    try {
      viewerObserver = new MutationObserver(function () { updateCheckState(); });
      viewerObserver.observe(root, { childList: true, subtree: true, characterData: true });
    } catch (e) { /* ignore */ }
  }

  function onViewerClose() {
    if (viewerObserver) {
      viewerObserver.disconnect();
      viewerObserver = null;
    }
    viewerRoot = null;
    document.body.removeAttribute('data-msp-viewer-open');
    removeCheck();
  }

  /** Navegação por setas dentro do viewer (sem contador visível). */
  function onKeyDown(e) {
    if (!viewerRoot) return;
    if (e.key === 'ArrowLeft') { navDelta = Math.max(-50, navDelta - 1); updateCheckState(); }
    if (e.key === 'ArrowRight') { navDelta = Math.min(50, navDelta + 1); updateCheckState(); }
  }

  /* ---------------- API ---------------- */

  function start() {
    if (active) return;
    active = true;
    document.addEventListener('pointerdown', onPointerDownCapture, true);
    document.addEventListener('keydown', onKeyDown, true);
    observer = new MutationObserver(onBodyMutation);
    observer.observe(document.body, { childList: true, subtree: true });
    // verificação inicial (viewer já aberto quando a extensão carrega)
    setTimeout(pollViewer, 500);
    logger.info('viewer', 'seleção no visualizador de mídia ativada');
  }

  function stop() {
    active = false;
    document.removeEventListener('pointerdown', onPointerDownCapture, true);
    document.removeEventListener('keydown', onKeyDown, true);
    if (observer) { observer.disconnect(); observer = null; }
    onViewerClose();
  }

  return {
    start: start,
    stop: stop,
    isViewerOpen: function () { return !!viewerRoot; }
  };
});
