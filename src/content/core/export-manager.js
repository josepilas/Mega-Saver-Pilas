/**
 * MegaSaverPilas — ExportManager (spec §41 — v0.3.0)
 * -----------------------------------------------------
 * Fluxo completo de uma exportação:
 *
 *   Seleção -> MessageResolver -> OrderingEngine -> ProcessingQueue ->
 *   Exportadores -> destino (computador e/ou Gofile)
 *
 * v0.3.0:
 *   - Seleção MISTA de tipos (áudios, vídeos, imagens, documentos);
 *   - Fusões exigem seleção homogênea: MP3 único = só áudios;
 *     Vídeo único = só vídeos (validado ANTES de processar);
 *   - 1 item + modo Rápido -> download direto do arquivo (sem ZIP);
 *   - Destino: 'local' (download) | 'gofile' (link) | 'both';
 *   - Vídeos convertidos MP4/WEBM quando configurado (tempo real).
 *
 * Estratégias de salvamento:
 *   1) blob URL (content) -> SW -> chrome.downloads com diálogo;
 *   2) falhando: blocos -> SW -> offscreen -> chrome.downloads;
 *   3) último recurso: <a download> na própria página.
 */
MSP.register('core/export-manager', function (M) {
  'use strict';

  var protocol = M.require('shared/protocol');
  var defaults = M.require('settings/defaults');
  var selection = M.require('core/selection-manager');
  var resolver = M.require('core/message-resolver');
  var ordering = M.require('core/ordering-engine');
  var queue = M.require('core/processing-queue');
  var mediaStore = M.require('media/media-store');
  var mediaIndex = M.require('core/media-index');
  var zipExporter = M.require('exporters/zip-exporter');
  var combinedExporter = M.require('exporters/combined-mp3-exporter');
  var combinedVideoExporter = M.require('exporters/combined-video-exporter');
  var gofile = M.require('net/gofile-uploader');
  var filenameTemplate = M.require('settings/filename-template');
  var logger = M.require('diagnostics/logger');

  var running = false;

  function isRunning() { return running; }

  /**
   * Validação de fusão ANTES de processar (feedback imediato).
   * @returns {null|Error} erro se o modo não se aplica à seleção
   */
  function validateMode(mode, messages) {
    if (mode !== protocol.MODE_COMBINED && mode !== protocol.MODE_COMBINED_VIDEO) {
      return null;
    }
    var requireType = mode === protocol.MODE_COMBINED ? 'audio' : 'video';
    var fusion = defaults.FUSION_PRESETS[mode === protocol.MODE_COMBINED ? 'combined' : 'combined-video'];

    var bad = messages.filter(function (msg) {
      var cat = mediaIndex.categoryOf(msg.type);
      if (cat == null) {
        // tipo cru não categorizável pelo índice — decide pelo tipo direto
        var t = msg.type;
        cat = (t === 'ptt' || t === 'audio' || t === 'aud' || t === 'sticker~audio') ? 'audio'
          : t === 'video' ? 'video'
            : (t === 'image' || t === 'sticker') ? 'image'
              : t === 'document' ? 'document' : 'other';
      }
      return cat !== requireType;
    });
    if (bad.length) {
      var e = new Error(fusion ? fusion.error : 'A fusão exige seleção de um único tipo de mídia.');
      e.code = 'fusion_type_mismatch';
      e.detail = { exigido: requireType, foraDoTipo: bad.length };
      return e;
    }
    return null;
  }

  /**
   * @param {string} mode quick|complete|preservation|combined|combined-video|full
   * @param {object} ui callbacks { onPhase(phase), onProgress(label,pct),
   *                                onItem(item), onSummary(result), onFatal(err) }
   */
  async function start(mode, ui) {
    ui = ui || {};
    if (running) {
      logger.warn('export', 'exportação já em andamento');
      return null;
    }
    running = true;

    var settings = M.require('settings/settings-store').get();

    try {
      return await startInner(mode, ui, settings);
    } catch (err) {
      // todo erro fatal é roteado ao painel AQUI também — o usuário nunca
      // fica sem feedback.
      fatal(ui, err);
      throw err;
    } finally {
      running = false;
    }
  }

  async function startInner(mode, ui, settings) {
      /* ---------- 1. seleção ---------- */
      phase(ui, 'coletando');
      var snapshot = selection.getSnapshot();
      if (!snapshot.count) {
        var noSel = new Error('Nenhuma mensagem selecionada');
        noSel.code = 'empty_selection';
        throw noSel;
      }
      logger.info('export', 'exportação iniciada', { modo: mode, itens: snapshot.count });

      /* ---------- 2. metadados ---------- */
      phase(ui, 'resolvendo');
      var resolved = await resolver.resolveAll(snapshot.ids, function (pct, label) {
        if (ui.onProgress) ui.onProgress(label, pct * 0.15);
      });

      if (!resolved.messages.length) {
        var none = new Error('Nenhuma mídia pôde ser resolvida (' +
          resolved.failed.length + ' falharam, ' + resolved.unsupported.length +
          ' não suportadas). Motivo mais comum: ' + firstReason(resolved.failed));
        none.code = 'nothing_supported';
        none.detail = { failed: resolved.failed, unsupported: resolved.unsupported };
        throw none;
      }

      /* ---------- 2b. validação de fusão ---------- */
      var fusionError = validateMode(mode, resolved.messages);
      if (fusionError) throw fusionError;

      /* ---------- 3. ordem ---------- */
      var messages = ordering.sort(resolved.messages, settings.order, snapshot.ids);

      /* ---------- 4. fila ---------- */
      phase(ui, 'processando');
      var job = queue.newJob(resolved.chat, messages);
      job.retryMode = mode; // usado pelo "tentar novamente" (spec §28)
      var processed = await queue.run(job, settings, {
        onItemState: function (item, label) {
          if (ui.onItem) ui.onItem(item, label);
        },
        onOverall: function (pct, label) {
          if (ui.onProgress) ui.onProgress(label, 0.15 + pct * 0.7);
        }
      });

      if (job.cancelled) {
        await cleanup(job);
        if (ui.onSummary) ui.onSummary({ cancelled: true });
        return null;
      }

      var ready = job.items.filter(function (it) { return it.state === 'ready'; }).length;
      if (!ready) {
        var allFailed = new Error('Todos os itens falharam no processamento — ' +
          firstItemReason(job));
        allFailed.code = 'all_failed';
        allFailed.detail = { failed: processed.failed };
        await cleanup(job);
        throw allFailed;
      }

      /* ---------- 5. exportação ---------- */
      phase(ui, 'exportando');
      var result;
      if (mode === protocol.MODE_COMBINED) {
        result = await exportCombined(job, resolved, settings, ui);
      } else if (mode === protocol.MODE_COMBINED_VIDEO) {
        result = await exportCombinedVideo(job, resolved, settings, ui);
      } else if (isSingleDirect(mode, job, settings)) {
        result = await exportSingleDirect(job, settings, ui);
      } else {
        result = await exportZip(job, resolved, settings, mode, ui);
      }

      /* ---------- 6. destino (computador / Gofile / ambos) ---------- */
      var destination = (settings.export && settings.export.destination) || 'local';
      var gofileUrl = null;
      var gofileError = null;

      if (destination === 'gofile' || destination === 'both') {
        try {
          phase(ui, 'enviando');
          if (ui.onProgress) ui.onProgress('Enviando para o Gofile…', 0.96);
          var upload = await gofile.upload(result.blob, result.filename, {
            onProgress: function (p) {
              if (ui.onProgress) {
                ui.onProgress('Enviando para o Gofile… ' + Math.round(p * 100) + '%', 0.96 + p * 0.03);
              }
            },
            isCancelled: function () { return !!job.cancelled; }
          });
          gofileUrl = upload.url;
          logger.info('export', 'enviado ao Gofile', { url: gofileUrl });
        } catch (e) {
          if (e && e.code === 'cancelled') throw e;
          gofileError = e;
          // destino 'gofile' puro: salva localmente como rede de segurança
          if (destination === 'gofile') {
            logger.warn('export', 'Gofile falhou — salvando no computador como fallback');
            await saveBlob(result.blob, result.filename);
          }
        }
      }

      if (destination === 'local' || destination === 'both' ||
          (destination === 'gofile' && gofileError)) {
        // quando o Gofile puro falhou, o catch acima já salvou o principal
        var alreadySavedLocally = (destination === 'gofile' && !!gofileError);
        if (!alreadySavedLocally) {
          await saveBlob(result.blob, result.filename);
        }
        if (result.extraBlob) {
          await saveBlob(result.extraBlob, result.extraFilename);
        }
      }

      /* ---------- 7. limpeza (se houve erros, mantém p/ retry) ---------- */
      if (processed.failed === 0) {
        await cleanup(job);
      } else {
        logger.info('export', 'job mantido no MediaStore p/ tentativa de correção', {
          job: job.id, erros: processed.failed
        });
      }

      logger.info('export', 'exportação concluída', {
        modo: mode,
        arquivo: result.filename,
        ok: ready,
        erros: processed.failed,
        naoSuportados: resolved.unsupported.length,
        destino: destination,
        gofile: gofileUrl ? 'ok' : (gofileError ? 'falhou' : 'n/a')
      });

      if (ui.onSummary) ui.onSummary({
        cancelled: false,
        filename: result.filename,
        ok: ready,
        failed: processed.failed,
        unsupported: resolved.unsupported.length,
        extraFile: result.extraFilename || null,
        gofileUrl: gofileUrl,
        gofileError: gofileError ? String((gofileError && gofileError.message) || gofileError) : null,
        destination: destination,
        warnings: collectWarnings(job)
      });

      return result;
  }

  /** Download direto (sem ZIP): 1 item pronto + modo rápido + opção ligada. */
  function isSingleDirect(mode, job, settings) {
    if (mode !== protocol.MODE_QUICK) return false;
    if (!(settings.files && settings.files.singleDirect)) return false;
    var readyItems = job.items.filter(function (it) { return it.state === 'ready'; });
    return readyItems.length === 1;
  }

  async function exportSingleDirect(job, settings, ui) {
    var item = job.items.filter(function (it) { return it.state === 'ready'; })[0];
    var msg = item.message;
    var filename;
    var blob;

    if (msg.type === 'ptt' || msg.type === 'audio' || msg.type === 'aud' || msg.type === 'sticker~audio') {
      filename = filenameTemplate.render(msg, settings, item.seq) + '.mp3';
      blob = await queue.getItemBlob(job, item.seq, 'mp3');
    } else {
      var ext = item.convertedExt || item.originalExt;
      filename = filenameTemplate.renderMediaName(msg, settings, item.seq, ext);
      blob = item.converted
        ? await queue.getItemBlob(job, item.seq, 'video')
        : await queue.getItemBlob(job, item.seq, 'original');
    }

    if (!blob) {
      var e = new Error('arquivo pronto não encontrado no armazenamento');
      e.code = 'blob_missing';
      throw e;
    }

    logger.info('export', 'download direto (item único)', { arquivo: filename });
    return { filename: filename, blob: blob };
  }

  function fatal(ui, err) {
    logger.error('export', 'erro fatal na exportação', {
      codigo: (err && err.code) || null,
      mensagem: String((err && err.message) || err),
      detalhe: (err && err.detail) || null
    });
    if (ui && typeof ui.onFatal === 'function') {
      try { ui.onFatal(err); } catch (e) { /* ignore */ }
    }
  }

  /** Primeiro motivo de falha (p/ mensagem de erro humana). */
  function firstReason(failed) {
    if (failed && failed.length && failed[0].message) {
      return String(failed[0].message).slice(0, 120);
    }
    return 'motivo desconhecido — veja o log';
  }

  function firstItemReason(job) {
    var bad = job.items.filter(function (it) { return it.state === 'failed'; })[0];
    if (bad && bad.error) return String(bad.error).slice(0, 120);
    return 'motivo desconhecido — veja o log';
  }

  function collectWarnings(job) {
    var out = [];
    (job.items || []).forEach(function (it) {
      if (it.warning) out.push('#' + it.seq + ': ' + it.warning);
    });
    return out;
  }

  /**
   * Reprocessa somente os itens com erro de um job já executado e reexporta
   * (spec §28: "tentar novamente" sem refazer o que deu certo).
   */
  async function retryJob(job, ui) {
    if (running) return null;
    running = true;
    var settings = M.require('settings/settings-store').get();
    try {
      return await retryJobInner(job, ui, settings);
    } catch (err) {
      fatal(ui, err);
      throw err;
    } finally {
      running = false;
    }
  }

  async function retryJobInner(job, ui, settings) {
    try {
      phase(ui, 'processando');
      var processed = await queue.run(job, settings, {
        onItemState: function (item, label) {
          if (ui.onItem) ui.onItem(item, label);
        },
        onOverall: function (pct, label) {
          if (ui.onProgress) ui.onProgress(label, 0.15 + pct * 0.7);
        }
      });

      var ready = job.items.filter(function (it) { return it.state === 'ready'; }).length;
      if (!ready) {
        var e = new Error('Itens com erro continuaram falhando');
        e.code = 'retry_failed';
        await cleanup(job);
        throw e;
      }

      phase(ui, 'exportando');
      var chat = job.chat || null;
      var result;
      if (job.retryMode === protocol.MODE_COMBINED) {
        result = await exportCombined(job, { chat: chat }, settings, ui);
      } else if (job.retryMode === protocol.MODE_COMBINED_VIDEO) {
        result = await exportCombinedVideo(job, { chat: chat }, settings, ui);
      } else {
        result = await exportZip(job, { chat: chat, unsupported: [] }, settings,
          job.retryMode || protocol.MODE_COMPLETE, ui);
      }

      /* destino */
      var destination = (settings.export && settings.export.destination) || 'local';
      var gofileUrl = null;
      var gofileError = null;
      if (destination === 'gofile' || destination === 'both') {
        try {
          phase(ui, 'enviando');
          var upload = await gofile.upload(result.blob, result.filename, {
            isCancelled: function () { return !!job.cancelled; }
          });
          gofileUrl = upload.url;
        } catch (e) {
          if (e && e.code === 'cancelled') throw e;
          gofileError = e;
          if (destination === 'gofile') await saveBlob(result.blob, result.filename);
        }
      }
      if (destination === 'local' || destination === 'both' ||
          (destination === 'gofile' && gofileError)) {
        var alreadySavedLocally2 = (destination === 'gofile' && !!gofileError);
        if (!alreadySavedLocally2) {
          await saveBlob(result.blob, result.filename);
        }
        if (result.extraBlob) await saveBlob(result.extraBlob, result.extraFilename);
      }

      if (processed.failed === 0) await cleanup(job);

      if (ui.onSummary) {
        ui.onSummary({
          cancelled: false,
          filename: result.filename,
          ok: ready,
          failed: processed.failed,
          unsupported: 0,
          extraFile: result.extraFilename || null,
          gofileUrl: gofileUrl,
          gofileError: gofileError ? String((gofileError && gofileError.message) || gofileError) : null,
          destination: destination,
          warnings: collectWarnings(job)
        });
      }
      return result;
    } finally {
      running = false;
    }
  }

  function phase(ui, name) {
    if (ui.onPhase) ui.onPhase(name);
  }

  async function exportZip(job, resolved, settings, mode, ui) {
    var combinedBlob = null;
    var combinedIndexes = null;
    var combinedVideoOut = null;

    if (mode === 'full') {
      var readyItems = job.items.filter(function (it) { return it.state === 'ready'; });

      // COMBINADO/MP3 dentro do ZIP (spec §48) — quando há 2+ áudios
      var audioItems = readyItems.filter(function (it) {
        var t = it.message.type;
        return t === 'ptt' || t === 'audio' || t === 'aud' || t === 'sticker~audio';
      });
      if (audioItems.length >= 2) {
        try {
          var combined = await combinedExporter.build(job, {
            settings: settings,
            chat: resolved.chat
          }, {
            onProgress: function (label, pct) { if (ui.onProgress) ui.onProgress(label, 0.85 + pct * 0.05); }
          });
          combinedBlob = combined.blob;
          combinedIndexes = combined.indexes;
        } catch (e) {
          logger.warn('export', 'MP3 combinado falhou dentro do modo full', String(e && e.message));
        }
      }

      // COMBINADO/VÍDEOS (v0.3.0, opt-in — conversão em tempo real)
      var videoItems = readyItems.filter(function (it) { return it.message.type === 'video'; });
      if (settings.video && settings.video.combineInFull && videoItems.length >= 2) {
        try {
          var cv = await combinedVideoExporter.build(job, {
            settings: settings,
            chat: resolved.chat
          }, {
            onProgress: function (label, pct) { if (ui.onProgress) ui.onProgress(label, 0.85 + pct * 0.05); },
            isCancelled: function () { return !!job.cancelled; }
          });
          combinedVideoOut = { blob: cv.blob, indexes: cv.indexes, ext: cv.ext };
        } catch (e) {
          logger.warn('export', 'vídeo combinado falhou dentro do modo full', String(e && e.message));
        }
      }
    }

    var zip = await zipExporter.build(job, {
      mode: mode,
      settings: settings,
      chat: resolved.chat,
      unsupported: resolved.unsupported,
      combined: combinedBlob ? { blob: combinedBlob, indexes: combinedIndexes } : null,
      combinedVideo: combinedVideoOut
    }, {
      onProgress: function (label, pct) { if (ui.onProgress) ui.onProgress(label, 0.9 + pct * 0.05); }
    });

    return { filename: zip.filename, blob: zip.blob };
  }

  async function exportCombined(job, resolved, settings, ui) {
    var combined = await combinedExporter.build(job, {
      settings: settings,
      chat: resolved.chat
    }, {
      onProgress: function (label, pct) { if (ui.onProgress) ui.onProgress(label, 0.85 + pct * 0.1); }
    });

    var csvBlob = new Blob([combined.csv], { type: 'text/csv;charset=utf-8' });

    return {
      filename: combined.filename,
      blob: combined.blob,
      extraBlob: csvBlob,
      extraFilename: combined.csvFilename,
      indexes: combined.indexes
    };
  }

  async function exportCombinedVideo(job, resolved, settings, ui) {
    var combined = await combinedVideoExporter.build(job, {
      settings: settings,
      chat: resolved.chat
    }, {
      onProgress: function (label, pct) { if (ui.onProgress) ui.onProgress(label, 0.85 + pct * 0.1); },
      isCancelled: function () { return !!job.cancelled; }
    });

    var csvBlob = new Blob([combined.csv], { type: 'text/csv;charset=utf-8' });

    return {
      filename: combined.filename,
      blob: combined.blob,
      extraBlob: csvBlob,
      extraFilename: combined.csvFilename,
      indexes: combined.indexes
    };
  }

  async function cleanup(job) {
    try {
      await mediaStore.clearJob(job.id);
      logger.info('export', 'MediaStore do job limpo', { job: job.id });
    } catch (e) {
      logger.warn('export', 'falha ao limpar MediaStore', String(e && e.message));
    }
  }

  /* ---------------- salvamento com fallbacks ---------------- */

  var keepAlive = []; // evita GC do blob durante o download

  async function saveBlob(blob, filename, saveAs) {
    saveAs = saveAs !== false; // padrão: diálogo "Salvar como" (spec §42)
    var url = URL.createObjectURL(blob);
    keepAlive.push({ url: url, blob: blob });
    if (keepAlive.length > 6) {
      var old = keepAlive.shift();
      URL.revokeObjectURL(old.url);
    }

    // Estratégia 1: blob URL direto via service worker
    try {
      var res = await sendToSw({
        type: protocol.SW_SAVE_FILE,
        url: url,
        filename: sanitizeForDownload(filename),
        saveAs: saveAs
      });
      if (res && res.ok) {
        logger.info('download', 'salvo via blob URL', { arquivo: filename, id: res.downloadId });
        return true;
      }
      if (res && res.retryWithChunks) {
        logger.warn('download', 'blob URL rejeitado — tentando transferência em blocos');
      } else {
        logger.warn('download', 'resposta inesperada do SW', res);
      }
    } catch (e) {
      logger.warn('download', 'SW indisponível para blob URL', String(e && e.message));
    }

    // Estratégia 2: transferência em blocos -> offscreen
    try {
      var ok = await saveViaChunks(blob, filename, saveAs);
      if (ok) {
        logger.info('download', 'salvo via offscreen (blocos)', { arquivo: filename });
        return true;
      }
    } catch (e) {
      logger.warn('download', 'transferência em blocos falhou', String(e && e.message));
    }

    // Estratégia 3: <a download> na página (sem diálogo, última instância)
    try {
      anchorDownload(url, filename);
      logger.warn('download', 'salvo via <a download> (sem diálogo Salvar como)', { arquivo: filename });
      return true;
    } catch (e) {
      logger.error('download', 'todas as estratégias falharam', String(e && e.message));
      var err = new Error('Não foi possível salvar o arquivo');
      err.code = 'save_failed';
      throw err;
    }
  }

  async function saveViaChunks(blob, filename, saveAs) {
    var CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB por mensagem
    var total = Math.ceil(blob.size / CHUNK_SIZE);

    var begin = await sendToSw({
      type: protocol.SW_SAVE_FILE_BEGIN,
      filename: sanitizeForDownload(filename),
      saveAs: saveAs,
      mimeType: blob.type || 'application/octet-stream',
      totalChunks: total
    });
    if (!begin || !begin.ok || !begin.token) return false;

    for (var i = 0; i < total; i++) {
      var slice = blob.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
      var buf = await slice.arrayBuffer();
      var ack = await sendToSw({
        type: protocol.SW_SAVE_FILE_CHUNK,
        token: begin.token,
        index: i,
        data: buf
      });
      if (!ack || !ack.ok) {
        logger.warn('download', 'bloco rejeitado', { index: i, ack: ack });
        return false;
      }
    }

    var end = await sendToSw({ type: protocol.SW_SAVE_FILE_END, token: begin.token });
    return !!(end && end.ok);
  }

  function sendToSw(msg) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(msg, function (response) {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response);
          }
        });
      } catch (e) {
        resolve({ ok: false, error: String(e && e.message) });
      }
    });
  }

  function anchorDownload(url, filename) {
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'MegaSaverPilas';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); }, 5000);
  }

  function sanitizeForDownload(name) {
    return String(name || 'MegaSaverPilas')
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/[\x00-\x1f]/g, '')
      .replace(/^\//, '')
      .replace(/\.\.+\//g, '')
      .slice(0, 180) || 'MegaSaverPilas';
  }

  return {
    start: start,
    retryJob: retryJob,
    isRunning: isRunning,
    saveBlob: saveBlob
  };
});
