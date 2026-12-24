/**
 * MegaSaverPilas — Relatório index.csv (spec §24, §25)
 * ----------------------------------------------------
 * CSV com separador ";" + BOM UTF-8 — abre diretamente no Excel pt-BR.
 */
MSP.register('reports/csv-report', function (M) {
  'use strict';

  var normalizer = M.require('metadata/metadata-normalizer');
  var filenameTemplate = M.require('settings/filename-template');

  function csvEscape(value) {
    var s = String(value == null ? '' : value);
    if (/[";\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function fmtDate(timestampSec) {
    var d = new Date(timestampSec * 1000);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  function fmtTime(timestampSec) {
    var d = new Date(timestampSec * 1000);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  /**
   * CSV principal dos itens exportados (spec §24 + v0.3.0 multi-tipo).
   * @param {object} job
   * @param {object} ctx { files: {seq:{exported, original}} }
   */
  function renderIndex(job, ctx) {
    var rows = [
      ['Sequência', 'Remetente', 'Conversa', 'Data', 'Hora', 'Duração', 'Tipo',
       'ID da mensagem', 'Arquivo exportado', 'Arquivo original', 'SHA-256', 'Status']
    ];

    job.items.forEach(function (item) {
      var msg = item.message;
      var files = (ctx.files && ctx.files[item.seq]) || {};
      rows.push([
        filenameTemplate.pad(item.seq, ctx.digits || 3),
        msg.senderName || '',
        msg.chatName || '',
        fmtDate(msg.timestamp),
        fmtTime(msg.timestamp),
        normalizer.formatDuration(item.durationDecoded != null ? item.durationDecoded : msg.duration),
        msg.type || '',
        msg.messageId || '',
        files.exported || files.mp3 || '',
        files.original || '',
        item.hash || '',
        item.state === 'ready' ? (item.warning ? 'ok (aviso)' : 'ok') : 'erro: ' + (item.reason || 'falha')
      ]);
    });

    return toCsv(rows);
  }

  /**
   * CSV índice do MP3 único (spec §25):
   *   00:00:00;Marcos;14:32:18;...
   */
  function renderCombinedIndex(entries) {
    var rows = [['Sequência', 'Início no áudio', 'Remetente', 'Data', 'Hora', 'Duração', 'ID da mensagem']];
    entries.forEach(function (e) {
      rows.push([
        filenameTemplate.pad(e.sequence, 3),
        normalizer.formatDuration(e.start),
        e.sender || '',
        fmtDate(e.timestamp),
        fmtTime(e.timestamp),
        normalizer.formatDuration(e.duration || null),
        e.messageId || ''
      ]);
    });
    return toCsv(rows);
  }

  function toCsv(rows) {
    var body = rows.map(function (row) {
      return row.map(csvEscape).join(';');
    }).join('\r\n');
    // BOM UTF-8 para Excel reconhecer acentuação
    return '\ufeff' + body + '\r\n';
  }

  return {
    renderIndex: renderIndex,
    renderCombinedIndex: renderCombinedIndex,
    toCsv: toCsv,
    csvEscape: csvEscape
  };
});
