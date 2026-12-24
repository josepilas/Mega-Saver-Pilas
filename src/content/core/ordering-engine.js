/**
 * MegaSaverPilas — OrderingEngine (spec §11)
 * ------------------------------------------
 * Padrão: ordem cronológica da conversa — NUNCA a ordem em que o usuário
 * clicou (exceto se configurado explicitamente).
 *
 * Critério de desempate: timestamp -> ID da mensagem.
 */
MSP.register('core/ordering-engine', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');

  /**
   * @param {MegaMessage[]} messages
   * @param {string} mode 'chronological' | 'selection'
   * @param {number[]} selectionOrder ids na ordem de clique (para modo selection)
   */
  function sort(messages, mode, selectionOrder) {
    var list = messages.slice();

    if (mode === 'selection' && selectionOrder && selectionOrder.length) {
      var rank = Object.create(null);
      selectionOrder.forEach(function (id, i) { rank[id] = i; });
      list.sort(function (a, b) {
        var ra = rank[a.messageId] != null ? rank[a.messageId] : Number.MAX_SAFE_INTEGER;
        var rb = rank[b.messageId] != null ? rank[b.messageId] : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
      logger.info('order', 'ordem de seleção aplicada', { total: list.length });
    } else {
      list.sort(function (a, b) {
        if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
        return String(a.messageId) < String(b.messageId) ? -1 : 1;
      });
      logger.info('order', 'ordem cronológica aplicada', { total: list.length });
    }

    list.forEach(function (msg, i) { msg.sequence = i + 1; });
    return list;
  }

  return { sort: sort };
});
