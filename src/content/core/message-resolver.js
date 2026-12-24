/**
 * MegaSaverPilas — MessageResolver (spec §10, v0.3.1)
 * -----------------------------------------------------
 * Converte MessageRefs selecionados em MegaMessages completos, resolvendo
 * metadados através do WhatsAppAdapter ativo. Falhas individuais NÃO abortam
 * o lote (spec §28): mensagens não resolvidas viram itens com status failed.
 *
 * v0.3.1: se o GET_MESSAGE do bridge falhar (message_not_found) mas o índice
 * de mídias conhecer o id (forma curta ou serializada), o registro bruto é
 * reconstruído LOCALMENTE a partir dos metadados do índice — o download
 * continua pelo id canônico, que é a chave real do wa-js.
 *
 * v0.3.0: todos os tipos de mídia são suportados (áudio/PTT, vídeo, imagem,
 * figurinha e documento) — não apenas áudio.
 */
MSP.register('core/message-resolver', function (M) {
  'use strict';

  var adapterRegistry = M.require('whatsapp/adapter');
  var normalizer = M.require('metadata/metadata-normalizer');
  var mediaIndex = M.require('core/media-index');
  var logger = M.require('diagnostics/logger');

  /**
   * Tipos suportados (v0.3.0): áudio/PTT + vídeo + imagem + figurinha +
   * documento. 'aud' e 'sticker~audio' são variantes internas do WhatsApp.
   */
  var SUPPORTED_TYPES = [
    'ptt', 'audio', 'aud', 'sticker~audio',
    'video',
    'image', 'sticker',
    'document', 'documentAudio'
  ];

  /**
   * v0.3.1: registro bruto reconstruído dos metadados do índice (mesma
   * forma que o serializeMsg do bridge produz). O id já é o CANÔNICO.
   */
  function rawFromIndex(id, chatInfo) {
    var meta = mediaIndex.getFor(id);
    if (!meta) return null;
    return {
      id: meta.id,
      chatId: meta.chatId || (chatInfo && chatInfo.id) || null,
      fromMe: meta.fromMe,
      participant: meta.participant,
      type: meta.type,
      mimetype: meta.mimetype,
      filename: meta.filename,
      timestamp: meta.timestamp,
      duration: meta.duration,
      size: meta.size,
      hasMedia: true,
      body: null
    };
  }

  /**
   * @param {string[]} ids
   * @returns {Promise<{messages: MegaMessage[], failed: {id,reason}[], unsupported: {id,type}[]}>}
   */
  async function resolveAll(ids, onProgress) {
    var adapter = adapterRegistry.get();
    var chatInfo = null;

    try {
      chatInfo = await adapter.getCurrentChat();
      logger.info('resolver', 'conversa detectada', chatInfo);
    } catch (e) {
      logger.warn('resolver', 'não foi possível detectar a conversa ativa', String(e && e.message));
    }

    var messages = [];
    var failed = [];
    var unsupported = [];
    var total = ids.length;

    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      if (onProgress) onProgress(i / total, 'resolvendo ' + (i + 1) + ' de ' + total);
      try {
        var raw;
        try {
          var res = await adapter.getMessage(id);
          raw = res && res.message ? res.message : res;
        } catch (getMessageErr) {
          // v0.3.1: fallback pelo índice (id canônico + metadados reais)
          raw = rawFromIndex(id, chatInfo);
          if (raw) {
            logger.info('resolver', 'metadados via índice (bridge não achou a chave)', {
              motivo: String(getMessageErr && getMessageErr.code || 'erro'),
              canonico: raw.id
            });
          } else {
            throw getMessageErr;
          }
        }

        if (SUPPORTED_TYPES.indexOf(raw.type) < 0) {
          unsupported.push({ id: id, type: raw.type });
          logger.info('resolver', 'tipo não suportado nesta versão', { id: id, type: raw.type });
          continue;
        }
        var complete = await adapter.resolveMessage(raw, chatInfo);
        var msg = normalizer.normalize(complete);
        // enriquecimento com o índice (lote/tamanho) quando disponível
        var meta = mediaIndex.getFor(raw.id != null ? raw.id : id);
        if (meta) {
          if (msg.duration == null && meta.duration != null) msg.duration = meta.duration;
          msg.batchId = meta.batchId || null;
        } else {
          msg.batchId = null;
        }
        messages.push(msg);
      } catch (e) {
        failed.push({ id: id, reason: (e && e.code) || 'resolve_failed', message: String(e && e.message) });
        logger.warn('resolver', 'falha ao resolver mensagem', { id: id, erro: String(e && e.message) });
      }
    }

    if (onProgress) onProgress(1, 'metadados resolvidos');
    logger.info('resolver', 'resolução concluída', {
      ok: messages.length,
      naoSuportados: unsupported.length,
      falhas: failed.length
    });

    return { messages: messages, failed: failed, unsupported: unsupported, chat: chatInfo };
  }

  return { resolveAll: resolveAll, SUPPORTED_TYPES: SUPPORTED_TYPES };
});
