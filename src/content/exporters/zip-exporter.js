/**
 * MegaSaverPilas — ZipExporter (spec §20, §21, §48 — v0.3.0)
 * -------------------------------------------------------------
 * Monta o ZIP final a partir dos itens processados, com:
 *   - datas das entradas = timestamp da MENSAGEM (spec §20);
 *   - estrutura por TIPO (v0.3.0):
 *       MP3/        (áudios convertidos + ID3)
 *       VIDEOS/     (vídeos — originais ou convertidos MP4/WEBM)
 *       IMAGENS/    (fotos e figurinhas)
 *       DOCUMENTOS/ (arquivos anexados)
 *       ORIGINAL/   (bytes intactos, quando incluída)
 *       COMBINADO/  (fusões — modo full)
 *       metadata/   (manifest.json, index.csv, hashes.sha256)
 *       README.txt
 *
 * Requer JSZip (vendor, empacotado no bundle).
 */
MSP.register('exporters/zip-exporter', function (M) {
  'use strict';

  var queue = M.require('core/processing-queue');
  var filenameTemplate = M.require('settings/filename-template');
  var manifestReport = M.require('reports/manifest-report');
  var csvReport = M.require('reports/csv-report');
  var hashesReport = M.require('reports/hashes-report');
  var readmeReport = M.require('reports/readme-report');
  var normalizer = M.require('metadata/metadata-normalizer');
  var logger = M.require('diagnostics/logger');

  /** Pasta do item exportado conforme o tipo. */
  function folderFor(msg) {
    switch (msg.type) {
      case 'ptt':
      case 'audio':
      case 'aud':
      case 'sticker~audio': return 'MP3';
      case 'video': return 'VIDEOS';
      case 'image':
      case 'sticker': return 'IMAGENS';
      case 'document':
      case 'documentAudio': return 'DOCUMENTOS';
      default: return 'OUTROS';
    }
  }

  function getJSZip() {
    if (typeof JSZip === 'undefined') {
      throw new Error('JSZip não carregado (vendor/jszip ausente no bundle)');
    }
    return JSZip;
  }

  /**
   * Nomes-base por preset (spec §20, §21, §48).
   */
  function zipNameFor(mode, chat, settings) {
    var today = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    var dateStr = today.getFullYear() + '-' + p(today.getMonth() + 1) + '-' + p(today.getDate());
    var chatName = filenameTemplate.render(
      { timestamp: Math.floor(Date.now() / 1000), senderName: chat, chatName: chat,
        type: 'chat', messageId: '' },
      { files: { template: '{chat}', digits: 3, dateFormat: 'YYYY-MM-DD', timeFormat: 'HH-mm-ss' } },
      1
    );
    switch (mode) {
      case 'preservation': return 'MegaSaverPilas_Export_' + dateStr + '.zip'; // spec §21
      case 'full': return 'MegaSaverPilas_' + chatName + '_' + dateStr + '.zip'; // spec §48
      default: return 'WhatsApp_' + chatName + '_' + dateStr + '.zip'; // spec §20
    }
  }

  /**
   * Monta o ZIP completo.
   *
   * @param {object} job job processado (itens ready)
   * @param {object} ctx { mode, settings, chat, unsupported,
   *                       combined?, combinedVideo? }
   *   combined?: { blob, indexes } (fusão MP3, modo full)
   *   combinedVideo?: { blob, indexes, ext } (fusão vídeo, modo full)
   * @param {object} opts { onProgress(label, pct) }
   * @returns {Promise<{blob: Blob, filename: string}>}
   */
  async function build(job, ctx, opts) {
    opts = opts || {};
    var settings = ctx.settings;
    var mode = ctx.mode;
    var JSZipLib = getJSZip();
    var zip = new JSZipLib();

    var includeOriginal = mode === 'preservation' || mode === 'full' || settings.zip.includeOriginal;
    var includeCsv = settings.zip.includeCsv && mode !== 'quick';
    var includeJson = settings.zip.includeJson && mode !== 'quick';
    var includeHashes = settings.zip.includeHashes && mode !== 'quick';
    var includeReadme = settings.zip.includeReadme && mode !== 'preservation' && mode !== 'full'
      ? settings.zip.includeReadme : (mode === 'preservation' || mode === 'full' || settings.zip.includeReadme);

    var files = {}; // seq -> {exported, original, exportedName, mp3 (compat), mp3Name}
    var hashEntries = [];
    var readyItems = job.items.filter(function (it) { return it.state === 'ready'; });
    var processed = 0;

    for (var i = 0; i < readyItems.length; i++) {
      var item = readyItems[i];
      var msg = item.message;
      var folder = folderFor(msg);

      // Nome do arquivo exportado — a data da entrada = timestamp da mensagem (spec §20)
      var exportedName;
      var exportedBlob = null;
      var kind = null;

      if (folder === 'MP3') {
        exportedName = filenameTemplate.render(msg, settings, item.seq) + '.mp3';
        kind = 'mp3';
      } else if (folder === 'VIDEOS') {
        exportedName = filenameTemplate.renderMediaName(msg, settings, item.seq, item.convertedExt || item.originalExt);
        kind = item.converted ? 'video' : null; // passthrough usa o original
      } else {
        exportedName = filenameTemplate.renderMediaName(msg, settings, item.seq, item.originalExt);
        kind = null; // imagens/documentos: o original É o exportado
      }

      var entryDate = new Date(msg.timestamp * 1000);

      if (opts.onProgress) opts.onProgress('Empacotando ' + exportedName, processed / Math.max(readyItems.length, 1));

      if (kind) {
        exportedBlob = await queue.getItemBlob(job, item.seq, kind);
      }
      if (!exportedBlob) {
        // passthrough (vídeo não convertido, imagem, documento): usa o original
        exportedBlob = await queue.getItemBlob(job, item.seq, 'original');
      }

      if (exportedBlob) {
        zip.file(folder + '/' + exportedName, exportedBlob, { date: entryDate });
        files[item.seq] = files[item.seq] || {};
        files[item.seq].exported = folder + '/' + exportedName;
        files[item.seq].exportedName = exportedName;
        // compat com relatórios antigos (MP3)
        files[item.seq].mp3 = folder + '/' + exportedName;
        files[item.seq].mp3Name = exportedName;
        if (includeHashes) {
          hashEntries.push(await hashesReport.entryForBlob(exportedBlob, folder + '/' + exportedName));
        }
      }

      if (includeOriginal) {
        var originalName = filenameTemplate.renderOriginalName(msg, settings, item.seq, item.originalExt);
        var originalBlob = await queue.getItemBlob(job, item.seq, 'original');
        if (originalBlob) {
          zip.file('ORIGINAL/' + originalName, originalBlob, { date: entryDate });
          files[item.seq] = files[item.seq] || {};
          files[item.seq].original = 'ORIGINAL/' + originalName;
          if (includeHashes) {
            hashEntries.push(await hashesReport.entryForBlob(originalBlob, 'ORIGINAL/' + originalName));
          }
        }
      }

      processed++;
    }

    /* ---- COMBINADO/ (modo full, spec §48) ---- */
    if (mode === 'full' && ctx.combined && ctx.combined.blob) {
      zip.file('COMBINADO/Conversa_completa.mp3', ctx.combined.blob, {
        date: new Date() // data da exportação
      });
      if (includeHashes) {
        hashEntries.push(await hashesReport.entryForBlob(ctx.combined.blob, 'COMBINADO/Conversa_completa.mp3'));
      }
    }
    if (mode === 'full' && ctx.combinedVideo && ctx.combinedVideo.blob) {
      var cvName = 'COMBINADO/Videos_combinados' + (ctx.combinedVideo.ext || '.webm');
      zip.file(cvName, ctx.combinedVideo.blob, { date: new Date() });
      if (includeHashes) {
        hashEntries.push(await hashesReport.entryForBlob(ctx.combinedVideo.blob, cvName));
      }
    }

    /* ---- metadata/ ---- */
    if (includeCsv || includeJson || includeHashes) {
      var metaFolder = zip.folder('metadata');
      if (includeJson) {
        var manifest = manifestReport.build(job, {
          settings: settings,
          files: files,
          chat: ctx.chat,
          preset: mode,
          unsupported: ctx.unsupported || [],
          combined: ctx.combined ? {
            file: 'COMBINADO/Conversa_completa.mp3',
            indexes: ctx.combined.indexes
          } : null,
          combinedVideo: ctx.combinedVideo ? {
            file: 'COMBINADO/Videos_combinados' + (ctx.combinedVideo.ext || '.webm'),
            indexes: ctx.combinedVideo.indexes
          } : null
        });
        metaFolder.file('manifest.json', JSON.stringify(manifest, null, 2), {
          date: new Date()
        });
      }
      if (includeCsv) {
        metaFolder.file('index.csv', csvReport.renderIndex(job, {
          files: files,
          digits: settings.files.digits
        }), { date: new Date() });
      }
      if (includeHashes) {
        metaFolder.file('hashes.sha256', hashesReport.render(hashEntries), { date: new Date() });
      }
    }

    /* ---- README ---- */
    var ready = job.items.filter(function (it) { return it.state === 'ready'; }).length;
    if (includeReadme) {
      zip.file('README.txt', readmeReport.render({
        chat: ctx.chat,
        exportedAt: new Date().toISOString(),
        total: job.items.length,
        exported: ready,
        failed: job.items.length - ready,
        order: settings.order === 'selection' ? 'de seleção' : 'cronológica',
        extra: [
          includeOriginal ? 'Pasta ORIGINAL incluída (bytes intactos de cada mídia).' : 'Originais não incluídos neste preset.',
          'Pastas por tipo: MP3/ (áudios), VIDEOS/, IMAGENS/ e DOCUMENTOS/.',
          (settings.video && settings.video.format !== 'original')
            ? 'Vídeos convertidos para ' + String(settings.video.format).toUpperCase() + ' quando necessário.'
            : 'Vídeos mantidos no formato original.',
          'Verifique os hashes em metadata/hashes.sha256.'
        ]
      }), { date: new Date() });
    }

    /* ---- geração do ZIP ---- */
    if (opts.onProgress) opts.onProgress('Gerando arquivo ZIP…', 0.95);

    var blob = await zip.generateAsync(
      { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } },
      function (metadata) {
        if (opts.onProgress) {
          opts.onProgress('Gerando ZIP… ' + Math.round(metadata.percent) + '%', 0.95 + metadata.percent / 2000);
        }
      }
    );

    var filename = zipNameFor(mode, (ctx.chat && ctx.chat.name) || 'conversa', settings);

    logger.info('export', 'ZIP gerado', { arquivo: filename, tamanho: blob.size, itens: ready });

    return { blob: blob, filename: filename };
  }

  return { build: build, zipNameFor: zipNameFor, folderFor: folderFor };
});
