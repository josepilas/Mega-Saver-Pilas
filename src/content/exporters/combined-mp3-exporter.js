/**
 * MegaSaverPilas — CombinedMp3Exporter (spec §17, §25)
 * ----------------------------------------------------
 * Produz o MP3 único concatenado:
 *
 *   001 + silêncio + 002 + silêncio + ... -> Conversa_{chat}_{data}.mp3
 *   + índice cronológico CSV (00:00:00;Marcos;14:32:18;…)
 */
MSP.register('exporters/combined-mp3-exporter', function (M) {
  'use strict';

  var queue = M.require('core/processing-queue');
  var joiner = M.require('audio/audio-joiner');
  var audioDecoder = M.require('audio/audio-decoder');
  var id3 = M.require('metadata/id3-writer');
  var csvReport = M.require('reports/csv-report');
  var filenameTemplate = M.require('settings/filename-template');
  var normalizer = M.require('metadata/metadata-normalizer');
  var logger = M.require('diagnostics/logger');

  /**
   * @param {object} job job processado
   * @param {object} ctx { settings, chat }
   * @param {object} opts { onProgress(label, pct) }
   * @returns {Promise<{blob: Blob, filename: string, csv: string, csvFilename: string,
   *                     indexes: Array}>}
   */
  async function build(job, ctx, opts) {
    opts = opts || {};
    var settings = ctx.settings;
    // v0.3.0: fusão MP3 usa apenas os ÁUDIOS prontos (se houver outros tipos
    // no job — modo full com seleção mista — eles são ignorados aqui)
    var readyItems = job.items.filter(function (it) {
      return it.state === 'ready' &&
        (it.message.type === 'ptt' || it.message.type === 'audio' ||
         it.message.type === 'aud' || it.message.type === 'sticker~audio');
    });
    if (!readyItems.length) {
      var e = new Error('nenhum áudio pronto para combinar');
      e.code = 'nothing_to_combine';
      throw e;
    }

    /* 1) decodifica os originais (cópias do MediaStore) */
    var buffers = [];
    for (var i = 0; i < readyItems.length; i++) {
      var item = readyItems[i];
      if (opts.onProgress) {
        opts.onProgress('Decodificando ' + (i + 1) + ' de ' + readyItems.length, (i / readyItems.length) * 0.4);
      }
      var blob = await queue.getItemBlob(job, item.seq, 'original');
      if (!blob) continue;
      var decoded = await audioDecoder.decode(blob);
      buffers.push({ item: item, buffer: decoded.buffer });
    }

    if (!buffers.length) {
      var e2 = new Error('nenhum áudio pôde ser decodificado');
      e2.code = 'decode_failed';
      throw e2;
    }

    /* 2) concatena com silêncio (spec §17) */
    if (opts.onProgress) opts.onProgress('Concatenando áudios…', 0.45);
    var joined = await joiner.join(
      buffers.map(function (b) { return b.buffer; }),
      settings.audio.silenceMs,
      function (p) { if (opts.onProgress) opts.onProgress('Concatenando…', 0.45 + p * 0.1); }
    );

    /* 3) codifica MP3 */
    if (opts.onProgress) opts.onProgress('Codificando MP3 único…', 0.6);
    var mp3Blob = await joiner.encodeJoined(joined, settings.audio.bitrate, function (p) {
      if (opts.onProgress) opts.onProgress('Codificando MP3 único… ' + Math.round(p * 100) + '%', 0.6 + p * 0.3);
    });

    /* 4) índice cronológico (spec §25) */
    var indexes = buffers.map(function (b, i) {
      return {
        sequence: b.item.seq,
        start: joined.indexes[i],
        sender: b.item.message.senderName,
        timestamp: b.item.message.timestamp,
        datetime: b.item.message.datetimeISO,
        duration: b.item.durationDecoded != null ? b.item.durationDecoded : b.item.message.duration,
        messageId: b.item.message.messageId
      };
    });

    /* 5) ID3 do MP3 único */
    var chatName = (ctx.chat && ctx.chat.name) || 'conversa';
    var d = new Date();
    var p2 = function (n) { return String(n).padStart(2, '0'); };
    var dateStr = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    var fmt = filenameTemplate.formatTimestamp(Math.floor(Date.now() / 1000), settings);

    var tags = {
      title: 'Conversa ' + chatName + ' ' + fmt.date,
      artist: 'WhatsApp - ' + chatName,
      album: 'WhatsApp - ' + chatName,
      genre: 'WhatsApp',
      track: { n: 1, total: 1 },
      year: String(d.getFullYear()),
      comment: 'Áudio combinado de ' + readyItems.length + ' mensagens — exportado pelo MegaSaverPilas',
      commentDescription: 'MegaSaverPilas',
      language: 'POR',
      encoder: 'MegaSaverPilas ' + M.require('shared/protocol').EXT_VERSION,
      custom: {
        WHATSAPP_CHAT_ID: ctx.chat && ctx.chat.id,
        WHATSAPP_CHAT_NAME: chatName,
        MEGASAVERPILAS_VERSION: M.require('shared/protocol').EXT_VERSION,
        MEGASAVERPILAS_COMBINED: '1'
      }
    };

    var mp3Bytes = new Uint8Array(await mp3Blob.arrayBuffer());
    var withId3 = id3.writeTo(mp3Bytes, tags);
    var finalBlob = new Blob([withId3], { type: 'audio/mpeg' });

    /* 6) nomes (spec §25: Conversa_Marcos_2026-09-12.mp3) */
    var safeChat = filenameTemplate.render(
      { timestamp: Math.floor(Date.now() / 1000), senderName: chatName, chatName: chatName,
        type: 'chat', messageId: '' },
      { files: { template: '{chat}', digits: 3, dateFormat: 'YYYY-MM-DD', timeFormat: 'HH-mm-ss' } },
      1
    );
    var baseName = 'Conversa_' + safeChat + '_' + dateStr;

    logger.info('export', 'MP3 único gerado', {
      arquivo: baseName + '.mp3',
      itens: buffers.length,
      duracao: (joined.pcm.length / joined.sampleRate).toFixed(1) + 's'
    });

    return {
      blob: finalBlob,
      filename: baseName + '.mp3',
      csv: csvReport.renderCombinedIndex(indexes),
      csvFilename: baseName + '.csv',
      indexes: indexes
    };
  }

  return { build: build };
});
