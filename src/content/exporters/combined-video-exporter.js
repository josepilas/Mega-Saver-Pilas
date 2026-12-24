/**
 * MegaSaverPilas — CombinedVideoExporter (v0.3.0)
 * --------------------------------------------------
 * Produz o vídeo único (fusão): todos os vídeos selecionados tocados em
 * sequência numa única gravação, no formato escolhido (MP4 ou WEBM).
 *
 *   v1 + v2 + v3 (sequência, letterbox quando proporções diferem)
 *     -> Videos_{chat}_{data}.{ext}
 *     + índice cronológico CSV (início de cada vídeo)
 *
 * Conversão em TEMPO REAL (MediaRecorder): a aba precisa ficar visível.
 */
MSP.register('exporters/combined-video-exporter', function (M) {
  'use strict';

  var queue = M.require('core/processing-queue');
  var videoPipeline = M.require('media/video-pipeline');
  var csvReport = M.require('reports/csv-report');
  var filenameTemplate = M.require('settings/filename-template');
  var logger = M.require('diagnostics/logger');

  function isVideo(item) {
    return item.state === 'ready' && item.message.type === 'video';
  }

  /**
   * @param {object} job job processado
   * @param {object} ctx { settings, chat }
   * @param {object} opts { onProgress(label, pct), isCancelled() }
   * @returns {Promise<{blob, filename, csv, csvFilename, indexes, ext, mime}>}
   */
  async function build(job, ctx, opts) {
    opts = opts || {};
    var settings = ctx.settings;
    var readyItems = job.items.filter(isVideo);
    if (!readyItems.length) {
      var e = new Error('nenhum vídeo pronto para combinar');
      e.code = 'nothing_to_combine_video';
      throw e;
    }

    var wantFormat = (settings.video && settings.video.format) || 'webm';
    if (wantFormat === 'original') {
      // fusão exige um formato de gravação: segue o container do primeiro
      // vídeo quando o navegador souber gravar nele; senão WEBM
      var firstItem = readyItems[0];
      var firstExt = (firstItem && (firstItem.convertedExt || firstItem.originalExt)) || '.webm';
      wantFormat = (firstExt === '.mp4' && videoPipeline.targetMime('mp4')) ? 'mp4' : 'webm';
    }

    /* 1) blobs originais do MediaStore (mesmo os convertidos: a fusão
          re-grava de qualquer forma — usar o original evia perda dupla) */
    var entries = [];
    for (var i = 0; i < readyItems.length; i++) {
      var item = readyItems[i];
      if (opts.onProgress) {
        opts.onProgress('Preparando vídeo ' + (i + 1) + ' de ' + readyItems.length,
          (i / readyItems.length) * 0.1);
      }
      var blob = await queue.getItemBlob(job, item.seq, 'original');
      if (blob) entries.push({ item: item, blob: blob });
    }

    if (!entries.length) {
      var e2 = new Error('nenhum vídeo pôde ser lido do armazenamento');
      e2.code = 'read_failed';
      throw e2;
    }

    /* 2) gravação sequencial (tempo real) */
    var out = await videoPipeline.combine(
      entries.map(function (en) { return en.blob; }),
      wantFormat,
      {
        onProgress: function (p) {
          if (opts.onProgress) {
            opts.onProgress('Gravando vídeo combinado (tempo real) ' +
              Math.round(p * 100) + '%', 0.1 + p * 0.8);
          }
        },
        isCancelled: opts.isCancelled || function () { return false; }
      }
    );

    /* 3) índice cronológico (início de cada vídeo no arquivo final) */
    var indexes = entries.map(function (en, idx) {
      return {
        sequence: en.item.seq,
        start: out.indexes[idx],
        sender: en.item.message.senderName,
        timestamp: en.item.message.timestamp,
        datetime: en.item.message.datetimeISO,
        duration: en.item.durationDecoded != null ? en.item.durationDecoded : en.item.message.duration,
        messageId: en.item.message.messageId
      };
    });

    /* 4) nomes: Videos_{chat}_{data}.{ext} */
    var chatName = (ctx.chat && ctx.chat.name) || 'conversa';
    var safeChat = filenameTemplate.render(
      { timestamp: Math.floor(Date.now() / 1000), senderName: chatName, chatName: chatName,
        type: 'chat', messageId: '' },
      { files: { template: '{chat}', digits: 3, dateFormat: 'YYYY-MM-DD', timeFormat: 'HH-mm-ss' } },
      1
    );
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    var dateStr = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    var ext = wantFormat === 'mp4' ? '.mp4' : '.webm';
    var baseName = 'Videos_' + safeChat + '_' + dateStr;

    logger.info('export', 'vídeo combinado gerado', {
      arquivo: baseName + ext,
      itens: entries.length,
      tamanho: out.blob.size,
      formato: wantFormat
    });

    return {
      blob: out.blob,
      filename: baseName + ext,
      csv: csvReport.renderCombinedIndex(indexes),
      csvFilename: baseName + '.csv',
      indexes: indexes,
      ext: ext,
      mime: out.mime,
      muted: out.muted
    };
  }

  return { build: build };
});
