/**
 * MegaSaverPilas — ProcessingQueue (spec §27, §26, §28 — v0.3.0)
 * -----------------------------------------------------
 * Fila sequencial com estados por arquivo:
 *
 *   WAITING -> DOWNLOADING -> HASHING -> CONVERTING -> METADATA -> READY
 *                                                          \-> FAILED(reason)
 *
 * Pipeline POR TIPO (v0.3.0):
 *   - áudio/PTT:      download -> hash -> decode WebAudio -> lamejs MP3 -> ID3
 *   - vídeo:          download -> hash -> [transcode MP4/WEBM se pedido] -> pronto
 *   - imagem/doc:     download -> hash -> pronto (originais não são alterados)
 *
 * - O Blob ORIGINAL é capturado ANTES de qualquer conversão (spec §14) e
 *   armazenado intacto no IndexedDB (regra central: ORIGINAL É IMUTÁVEL, §47).
 * - SHA-256 sempre sobre o original, pré-conversão (spec §23).
 * - Falhas individuais não abortam o lote (spec §28).
 * - Resultados (original + mp3/vídeo) vão para o MediaStore, não para a RAM (§26).
 */
MSP.register('core/processing-queue', function (M) {
  'use strict';

  var adapterRegistry = M.require('whatsapp/adapter');
  var mediaStore = M.require('media/media-store');
  var sha256 = M.require('hashing/sha256');
  var id3 = M.require('metadata/id3-writer');
  var audioDecoder = M.require('audio/audio-decoder');
  var audioEncoder = M.require('audio/audio-encoder');
  var videoPipeline = M.require('media/video-pipeline');
  var filenameTemplate = M.require('settings/filename-template');
  var logger = M.require('diagnostics/logger');

  var STATES = ['waiting', 'downloading', 'hashing', 'converting', 'metadata', 'ready', 'failed'];

  var current = null; // job em execução

  function newJob(chat, messages) {
    return {
      id: 'job-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      createdAt: new Date().toISOString(),
      chat: chat,
      items: messages.map(function (msg) {
        return {
          seq: msg.sequence,
          message: msg,
          state: 'waiting',
          error: null,
          reason: null,
          hash: null,
          originalSize: null,
          mp3Size: null,
          videoSize: null,
          durationDecoded: null,
          originalExt: null,
          convertedExt: null,   // v0.3.0: extensão final de vídeos
          warning: null,        // v0.3.0: aviso não-fatal (ex.: transcode indisponível)
          converted: false      // v0.3.0: houve transcodificação de vídeo?
        };
      })
    };
  }

  function isRunning() {
    return !!current && !current.finished;
  }

  function cancel() {
    if (current) {
      current.cancelled = true;
      logger.warn('queue', 'cancelamento solicitado pelo usuário');
    }
  }

  /**
   * Processa o job completo.
   * @param {object} opts { onItemState(item), onOverall(progress, label), onLog(text) }
   */
  async function run(job, settings, opts) {
    opts = opts || {};
    current = job;
    job.finished = false;
    job.cancelled = false;

    var done = 0;
    var pending = job.items.filter(function (it) { return it.state !== 'ready'; });
    var total = pending.length;
    logger.info('queue', 'processamento iniciado', { job: job.id, itens: total });

    for (var i = 0; i < job.items.length; i++) {
      var item = job.items[i];
      if (item.state === 'ready') continue; // retry: já processado (spec §28)
      if (job.cancelled) {
        item.state = 'waiting';
        continue;
      }
      try {
        await processItem(job, item, settings, opts);
        item.state = 'ready';
      } catch (e) {
        if (e && e.code === 'cancelled') {
          item.state = 'waiting';
          job.cancelled = true;
          continue;
        }
        item.state = 'failed';
        item.reason = (e && e.code) || 'processing_failed';
        item.error = String((e && e.message) || e);
        logger.warn('queue', 'item falhou (lote continua)', {
          seq: item.seq, motivo: item.reason, erro: item.error
        });
      }
      done++;
      if (opts.onOverall) {
        opts.onOverall(done / total, 'Processando ' + done + ' de ' + total);
      }
      if (opts.onItemState) opts.onItemState(item);
    }

    job.finished = true;
    var ok = job.items.filter(function (it) { return it.state === 'ready'; }).length;
    var fail = job.items.filter(function (it) { return it.state === 'failed'; }).length;
    logger.info('queue', 'processamento concluído', { ok: ok, erros: fail, cancelado: job.cancelled });
    if (opts.onOverall) opts.onOverall(1, job.cancelled ? 'Cancelado' : 'Concluído');
    return { ok: ok, failed: fail, cancelled: job.cancelled };
  }

  function categoryOfItem(msg) {
    var t = msg.type;
    if (t === 'ptt' || t === 'audio') return 'audio';
    if (t === 'video') return 'video';
    if (t === 'image' || t === 'sticker') return 'image';
    if (t === 'document') return 'document';
    return 'other';
  }

  async function processItem(job, item, settings, opts) {
    var msg = item.message;
    var adapter = adapterRegistry.get();
    var set = function (state) {
      item.state = state;
      if (opts.onItemState) opts.onItemState(item);
    };
    var label = function (text) {
      if (opts.onItemState) opts.onItemState(item, text);
    };

    var category = categoryOfItem(msg);

    /* ---- 1. DOWNLOAD: mídia original (intocada) ---- */
    set('downloading');
    label('Baixando ' + shortName(item, settings));
    var originalBlob = await adapter.downloadMedia(msg.messageId);

    if (job.cancelled) throw cancelError();

    /* ---- 2. HASH: SHA-256 do original, pré-conversão ---- */
    set('hashing');
    var hash = await sha256.hashBlob(originalBlob);

    // extensão real via assinatura (cabeçalho do arquivo)
    var headBuf = await originalBlob.slice(0, 16).arrayBuffer();
    var ext = filenameTemplate.extensionFromSignature(new Uint8Array(headBuf), msg.mimeType);
    if (category === 'document' && msg.filename && /\.(?:[a-z0-9]{1,8})$/i.test(msg.filename)) {
      var m = msg.filename.match(/\.([a-z0-9]{1,8})$/i);
      if (m) ext = '.' + m[1].toLowerCase(); // documentos preservam a extensão original
    }

    item.hash = hash;
    item.originalSize = originalBlob.size;
    item.originalExt = ext;
    item.convertedExt = ext;

    // guarda o ORIGINAL intacto no IndexedDB
    await mediaStore.put(jobKey(job, item.seq, 'original'), originalBlob, {
      messageId: msg.messageId, hash: hash
    });

    if (job.cancelled) throw cancelError();

    /* ---- 3. pipeline por tipo ---- */

    if (category === 'audio') {
      await processAudio(job, item, settings, opts, originalBlob, set, label);
      set('ready');
      return;
    }

    if (category === 'video') {
      await processVideo(job, item, settings, opts, originalBlob, set, label);
      set('ready');
      return;
    }

    /* imagem / figurinha / documento: sem conversão — o exportador usa o
       ORIGINAL diretamente (pasta por tipo). Metadados ficam no manifest. */
    set('metadata');
    label('Registrando ' + shortName(item, settings));
    item.mp3Size = null;
    item.videoSize = null;
    set('ready');
  }

  /* ---- áudio: decode -> lamejs -> ID3 (fluxo original 0.1/0.2) ---- */
  async function processAudio(job, item, settings, opts, originalBlob, set, label) {
    var msg = item.message;

    set('converting');
    label('Convertendo ' + shortName(item, settings));
    var decoded = await audioDecoder.decode(originalBlob);
    item.durationDecoded = decoded.duration;
    if (msg.duration == null) msg.duration = decoded.duration;

    var encoded = await audioEncoder.encodeAudioBuffer(decoded.buffer, {
      bitrate: settings.audio.bitrate,
      normalize: settings.audio.normalize,
      onProgress: function (p) { label('Convertendo ' + shortName(item, settings) + ' ' + Math.round(p * 100) + '%'); }
    });

    if (job.cancelled) throw cancelError();

    set('metadata');
    var tags = id3.tagsForMessage(msg, item.seq, job.items.length, settings);
    var mp3WithId3 = id3.writeTo(encoded.bytes, tags);
    var mp3Blob = new Blob([mp3WithId3], { type: 'audio/mpeg' });
    item.mp3Size = mp3Blob.size;

    await mediaStore.put(jobKey(job, item.seq, 'mp3'), mp3Blob, {
      messageId: msg.messageId, tags: tags.title
    });
  }

  /* ---- vídeo: transcode opcional (MP4/WEBM) ou passthrough ---- */
  async function processVideo(job, item, settings, opts, originalBlob, set, label) {
    var wantFormat = (settings.video && settings.video.format) || 'original';
    var targetExt = wantFormat === 'mp4' ? '.mp4' : wantFormat === 'webm' ? '.webm' : null;

    if (!targetExt || targetExt === item.originalExt) {
      // passthrough: mantém os bytes originais (mesmo container)
      item.converted = false;
      item.convertedExt = item.originalExt;
      set('metadata');
      label('Vídeo pronto (sem conversão)');
      return;
    }

    set('converting');
    label('Convertendo vídeo para ' + wantFormat.toUpperCase() +
      ' (tempo real) — ' + shortName(item, settings));

    try {
      var out = await videoPipeline.transcode(originalBlob, wantFormat, {
        onProgress: function (p) {
          label('Convertendo vídeo ' + Math.round(p * 100) + '% — ' + shortName(item, settings));
        },
        isCancelled: function () { return !!job.cancelled; },
        videoBitrate: 4000000
      });
      item.converted = true;
      item.convertedExt = targetExt;
      item.videoSize = out.blob.size;
      if (out.muted) {
        item.warning = 'Vídeo convertido SEM áUDIO (o navegador bloqueou a reprodução com som).';
      }
      await mediaStore.put(jobKey(job, item.seq, 'video'), out.blob, {
        messageId: item.message.messageId, mime: out.mime
      });
      set('metadata');
    } catch (e) {
      if (e && e.code === 'cancelled') throw e;
      // transcode falhou (formato sem suporte, vídeo protegido…) —
      // NÃO perde o item: entrega o original e registra o aviso
      item.converted = false;
      item.convertedExt = item.originalExt;
      item.warning = String((e && e.message) || e);
      logger.warn('queue', 'transcode de vídeo falhou — mantendo original', item.warning);
      set('metadata');
    }
  }

  function cancelError() {
    var e = new Error('cancelado pelo usuário');
    e.code = 'cancelled';
    return e;
  }

  function shortName(item, settings) {
    try {
      return filenameTemplate.render(item.message, settings, item.seq);
    } catch (e) {
      return '#' + item.seq;
    }
  }

  function jobKey(job, seq, kind) {
    return 'job:' + job.id + ':' + seq + ':' + kind;
  }

  /** Lê do MediaStore (para os exportadores). */
  async function getItemBlob(job, seq, kind) {
    var rec = await mediaStore.get(jobKey(job, seq, kind));
    return rec ? rec.blob : null;
  }

  function getJob() {
    return current;
  }

  return {
    STATES: STATES,
    newJob: newJob,
    run: run,
    cancel: cancel,
    isRunning: isRunning,
    getItemBlob: getItemBlob,
    jobKey: jobKey,
    getJob: getJob
  };
});
