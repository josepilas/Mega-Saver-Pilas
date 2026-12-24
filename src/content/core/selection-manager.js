/**
 * MegaSaverPilas — SelectionManager (spec §8)
 * --------------------------------------------
 * Dois modos de seleção:
 *   - Seleção nativa: identifica mensagens marcadas pelo próprio WhatsApp
 *     (detecção melhor-esforço do estado de seleção nativa);
 *   - Seleção MegaSaverPilas: caixinhas próprias sobre cada áudio (fallback
 *     confiável, independente de mudanças internas do WhatsApp).
 *
 * O usuário pode usar ambos; o modo nativo importa para as caixinhas próprias.
 */
MSP.register('core/selection-manager', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');

  var selected = [];   // ids na ordem de clique
  var listeners = [];

  function notify() {
    listeners.slice().forEach(function (fn) {
      try { fn(getSnapshot()); } catch (e) { /* ignore */ }
    });
  }

  function getSnapshot() {
    return {
      count: selected.length,
      ids: selected.slice()
    };
  }

  function toggle(id) {
    var i = selected.indexOf(id);
    if (i >= 0) selected.splice(i, 1);
    else selected.push(id);
    logger.debug('selection', 'toggle', { id: id, total: selected.length });
    notify();
  }

  function addAll(ids) {
    ids.forEach(function (id) {
      if (selected.indexOf(id) < 0) selected.push(id);
    });
    logger.info('selection', 'adicionados ' + ids.length, { total: selected.length });
    notify();
  }

  /**
   * v0.3.0: define um lote de ids de uma vez (retângulo de seleção, lote
   * de álbum, "marcar todos"). Se todos já estiverem selecionados,
   * REMOVE-os (comportamento de alternância tipo Explorer).
   */
  function setMany(ids) {
    if (!ids || !ids.length) return { added: 0, removed: 0 };
    var allSelected = ids.every(function (id) {
      return selected.indexOf(id) >= 0;
    });
    var added = 0;
    var removed = 0;
    if (allSelected) {
      ids.forEach(function (id) {
        var i = selected.indexOf(id);
        if (i >= 0) { selected.splice(i, 1); removed++; }
      });
    } else {
      ids.forEach(function (id) {
        if (selected.indexOf(id) < 0) { selected.push(id); added++; }
      });
    }
    logger.info('selection', 'setMany', { adicionados: added, removidos: removed, total: selected.length });
    notify();
    return { added: added, removed: removed };
  }

  function remove(id) {
    var i = selected.indexOf(id);
    if (i >= 0) selected.splice(i, 1);
    notify();
  }

  function clear() {
    if (selected.length) logger.info('selection', 'seleção limpa', { total: selected.length });
    selected = [];
    notify();
  }

  function isSelected(id) {
    return selected.indexOf(id) >= 0;
  }

  function onSelectionChange(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  /** MessageRef[] para o WhatsAppAdapter (spec §7). */
  function getRefs() {
    return selected.map(function (id) {
      return { id: id };
    });
  }

  /**
   * Importa a seleção NATIVA do WhatsApp (melhor-esforço).
   * No modo nativo de multi-seleção o WhatsApp marca as mensagens; tentamos
   * detectar via heurística de DOM e logamos o que encontramos para diagnóstico.
   */
  function importNativeSelection() {
    var main = document.querySelector('#main');
    if (!main) return { imported: 0, detected: false };

    var candidates = [];
    var messages = main.querySelectorAll('div[data-id]');
    for (var i = 0; i < messages.length; i++) {
      var el = messages[i];
      var marked =
        el.getAttribute('aria-checked') === 'true' ||
        (el.querySelector && el.querySelector('[aria-checked="true"]'));
      // Heurística adicional: elemento de check do WhatsApp dentro da linha
      if (!marked && el.querySelector) {
        var checks = el.querySelectorAll('[data-icon="check"], [data-icon="check-chat"]');
        marked = checks.length > 0;
      }
      if (marked) candidates.push(el.getAttribute('data-id'));
    }

    if (candidates.length) {
      addAll(candidates);
      logger.info('selection', 'seleção nativa importada', { total: candidates.length });
      return { imported: candidates.length, detected: true };
    }

    logger.warn('selection', 'seleção nativa não detectada — use as caixinhas MegaSaverPilas');
    return { imported: 0, detected: false };
  }

  return {
    toggle: toggle,
    addAll: addAll,
    setMany: setMany,
    remove: remove,
    clear: clear,
    isSelected: isSelected,
    getRefs: getRefs,
    getSnapshot: getSnapshot,
    onSelectionChange: onSelectionChange,
    importNativeSelection: importNativeSelection
  };
});
