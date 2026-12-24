/**
 * MegaSaverPilas — MarqueeSelect (v0.3.1)
 * ------------------------------------------
 * Retângulo de seleção translúcido esverdeado: clique, segure e arraste em
 * QUALQUER ponto da página para marcar várias mídias de uma vez (como
 * selecionar arquivos no desktop).
 *
 * v0.3.1 (o retângulo agora funciona na página INTEIRA):
 *   - Antes: arrasto só começava fora de imgs/ícones/botões — na prática
 *     só funcionava a partir dos painéis do MegaSaverPilas ("clunky");
 *   - Agora: começa em qualquer lugar. O limiar de 8px preserva cliques
 *     normais; após o limiar, o clique final é SUPRIMIDO (o WhatsApp não
 *     abre o visualizador de mídia por engano após um arrasto);
 *   - Auto-scroll nas bordas superior/inferior durante o arrasto;
 *   - Apenas controles realmente críticos continuam excluídos do início
 *     (links, botões, campos de texto e a UI do próprio MSP).
 *
 * Comportamento preservado:
 *   - Ativado/desativado nas configurações (popup → Seleção), padrão OFF;
 *   - Só botão esquerdo, sem modificadores;
 *   - Ao soltar: marca as mídias cujos tiles/linhas intersectam o
 *     retângulo. Se todas já estiverem marcadas, DESMARCA (alternância
 *     tipo Explorer);
 *   - Esc cancela o arraste.
 */
MSP.register('ui/marquee-select', function (M) {
  'use strict';

  var selectionUi = M.require('ui/selection-ui');
  var selection = M.require('core/selection-manager');
  var logger = M.require('diagnostics/logger');

  var DRAG_THRESHOLD_PX = 8;
  var RECT_ID = 'msp-marquee-rect';
  var CLICK_SUPPRESS_MS = 350;
  var EDGE_SCROLL_PX = 56;     // zona de auto-scroll nas bordas
  var EDGE_SCROLL_STEP = 14;   // px por tick de auto-scroll

  var active = false;
  var drag = null;       // { startX, startY, moved, rectEl, pointerId }
  var userSelectSaved = null;
  var suppressClickUntil = 0;
  var scrollTimer = null;
  var lastPointer = null;

  /* ---------------- ativação ---------------- */

  function isEnabled() {
    try {
      return !!M.require('settings/settings-store').get().selection.marquee;
    } catch (e) {
      return false;
    }
  }

  function start() {
    if (active) return;
    active = true;
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('keydown', onKeyDown, true);
    // supressão do clique pós-arrasto (o visualizador de mídia do
    // WhatsApp não pode abrir depois de um arrasto de seleção)
    document.addEventListener('click', suppressClick, true);
    logger.info('marquee', 'retângulo de seleção ativado (página inteira)');
  }

  function stop() {
    if (!active) return;
    active = false;
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerCancel, true);
    window.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('click', suppressClick, true);
    stopAutoScroll();
    abortDrag();
  }

  /** Reage a mudanças de configuração (ligar/desligar em tempo real). */
  function sync(settings) {
    if (settings && settings.selection && settings.selection.marquee) {
      start();
    } else {
      stop();
    }
  }

  /* ---------------- eventos ---------------- */

  /**
   * v0.3.1: o arrasto pode começar em QUALQUER elemento da página —
   * inclusive imagens, tiles de álbum e o fundo do chat. Apenas controles
   * de formulário/links e a UI do MegaSaverPilas ficam de fora.
   */
  function isInteractiveTarget(el) {
    if (!el || !el.closest) return false;
    return !!el.closest([
      'a', 'input', 'textarea', 'select', 'label',
      '[contenteditable="true"]',
      '.msp-select-check', '.msp-tile-check',
      '#msp-toolbar-host', '#msp-progress-host', '#msp-medialist-host',
      '#msp-notify-host', '#msp-viewer-check', '#msp-marquee-rect',
      '[id^="msp-"]'
    ].join(', '));
  }

  function onPointerDown(e) {
    if (!active || !isEnabled()) return;
    if (e.button !== 0) return;                 // só botão esquerdo
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (isInteractiveTarget(e.target)) return;
    // visualizador de mídia aberto: o retângulo não faz sentido lá
    if (document.body.hasAttribute('data-msp-viewer-open')) return;

    drag = {
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      rectEl: null,
      pointerId: e.pointerId
    };
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    var dx = e.clientX - drag.startX;
    var dy = e.clientY - drag.startY;

    if (!drag.moved) {
      if (Math.abs(dx) < DRAG_THRESHOLD_PX && Math.abs(dy) < DRAG_THRESHOLD_PX) {
        return; // ainda é um clique
      }
      drag.moved = true;
      beginVisual();
    }

    lastPointer = { x: e.clientX, y: e.clientY };
    updateVisual(e.clientX, e.clientY);
    startAutoScroll();
    e.preventDefault();
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    var d = drag;
    drag = null;
    stopAutoScroll();
    lastPointer = null;

    if (!d.moved) return; // foi um clique comum — nada a fazer

    // suprime o clique que o navegador dispara em seguida (evita abrir
    // o visualizador de mídia do WhatsApp após o arrasto)
    suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS;

    var rect = rectFrom(d.startX, d.startY, e.clientX, e.clientY);
    endVisual(d);

    try {
      var ids = selectionUi.idsInRect(rect);
      if (ids.length) {
        var result = selection.setMany(ids);
        logger.info('marquee', 'seleção por retângulo', {
          midias: ids.length, adicionados: result.added, removidos: result.removed
        });
        M.require('ui/notifications').info(result.removed
          ? result.removed + ' mídias desmarcadas pelo retângulo.'
          : result.added + ' mídias marcadas pelo retângulo.');
      }
    } catch (err) {
      logger.warn('marquee', 'falha na seleção por retângulo', String(err && err.message));
    }
  }

  function onPointerCancel() {
    if (!drag) return;
    stopAutoScroll();
    lastPointer = null;
    abortDrag();
  }

  function onKeyDown(e) {
    if (e.key === 'Escape' && drag && drag.moved) {
      stopAutoScroll();
      abortDrag();
    }
  }

  /** Engole o clique logo após um arrasto (fase de captura). */
  function suppressClick(e) {
    if (Date.now() < suppressClickUntil) {
      e.stopPropagation();
      e.preventDefault();
    }
  }

  /* ---------------- auto-scroll (bordas) ---------------- */

  function scrollContainerFor() {
    // container de rolagem do chat: ancestral rolável de qualquer linha
    var row = document.querySelector('div[data-id]');
    var el = row;
    while (el && el !== document.body) {
      var st = getComputedStyle(el);
      if (/(auto|scroll)/.test(st.overflowY)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function startAutoScroll() {
    if (scrollTimer) return;
    scrollTimer = setInterval(function () {
      if (!drag || !drag.moved || !lastPointer) { stopAutoScroll(); return; }
      var cont = scrollContainerFor();
      if (!cont) return;
      var r = cont.getBoundingClientRect();
      if (lastPointer.y < r.top + EDGE_SCROLL_PX) {
        cont.scrollTop -= EDGE_SCROLL_STEP;
      } else if (lastPointer.y > r.bottom - EDGE_SCROLL_PX) {
        cont.scrollTop += EDGE_SCROLL_STEP;
      }
    }, 40);
  }

  function stopAutoScroll() {
    if (scrollTimer) {
      clearInterval(scrollTimer);
      scrollTimer = null;
    }
  }

  /* ---------------- visual ---------------- */

  function rectFrom(x1, y1, x2, y2) {
    return {
      left: Math.min(x1, x2),
      top: Math.min(y1, y2),
      right: Math.max(x1, x2),
      bottom: Math.max(y1, y2)
    };
  }

  function beginVisual() {
    // trava a seleção de texto durante o arrasto
    userSelectSaved = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    try {
      var sel = window.getSelection();
      if (sel && sel.removeAllRanges && sel.rangeCount) sel.removeAllRanges();
    } catch (e) { /* ignore */ }

    var el = document.createElement('div');
    el.id = RECT_ID;
    el.style.cssText = [
      'position: fixed;',
      'z-index: 2147483600;',
      'pointer-events: none;',
      'background: rgba(37, 211, 102, 0.18);',
      'border: 1.5px solid rgba(37, 211, 102, 0.85);',
      'border-radius: 4px;',
      'box-sizing: border-box;',
      'box-shadow: 0 0 0 1px rgba(6, 40, 28, 0.25);',
      'left: 0; top: 0; width: 0; height: 0;'
    ].join('');
    document.documentElement.appendChild(el);
    drag.rectEl = el;
  }

  function updateVisual(cx, cy) {
    if (!drag || !drag.rectEl) return;
    var r = rectFrom(drag.startX, drag.startY, cx, cy);
    var el = drag.rectEl;
    el.style.left = r.left + 'px';
    el.style.top = r.top + 'px';
    el.style.width = (r.right - r.left) + 'px';
    el.style.height = (r.bottom - r.top) + 'px';
  }

  /** Remove o retângulo e devolve a seleção de texto. */
  function endVisual(state) {
    var d = state || drag;
    if (d && d.rectEl) {
      d.rectEl.remove();
      d.rectEl = null;
    }
    if (userSelectSaved !== null) {
      document.body.style.userSelect = userSelectSaved;
      userSelectSaved = null;
    }
  }

  function abortDrag() {
    if (drag) {
      endVisual();
      drag = null;
    }
  }

  /* ---------------- API ---------------- */

  return {
    start: start,
    stop: stop,
    sync: sync,
    isEnabled: isEnabled,
    isDragging: function () { return !!(drag && drag.moved); }
  };
});
