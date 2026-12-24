/**
 * MegaSaverPilas — MetadataNormalizer (spec §10)
 * ---------------------------------------------
 * Converte dados brutos de qualquer adapter (wa-js ou DOM) para o modelo
 * interno MegaMessage. Assim, o restante do sistema nunca depende dos nomes
 * internos do WhatsApp (spec §2 — princípio fundamental).
 *
 * Data/hora: distingue deliberadamente a data da MENSAGEM da data do download
 * (spec §19). datetimeISO usa o fuso local do usuário com offset explícito.
 */
MSP.register('metadata/metadata-normalizer', function (M) {
  'use strict';

  /** Offset ISO-8601 do fuso local (ex.: -03:00). */
  function localOffsetString(date) {
    var offsetMin = -date.getTimezoneOffset();
    var sign = offsetMin >= 0 ? '+' : '-';
    var abs = Math.abs(offsetMin);
    var hh = String(Math.floor(abs / 60)).padStart(2, '0');
    var mm = String(abs % 60).padStart(2, '0');
    return sign + hh + ':' + mm;
  }

  /** ISO local com offset: 2026-09-12T14:32:18-03:00 */
  function toLocalIso(timestampSec) {
    var d = new Date(timestampSec * 1000);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) +
      localOffsetString(d);
  }

  /**
   * Normaliza um registro bruto em MegaMessage.
   * @param {object} raw {messageId, chatId, chatName, senderId, senderName,
   *                      fromMe, type, timestamp, duration, mimeType, filename}
   */
  function normalize(raw) {
    raw = raw || {};
    var timestamp = typeof raw.timestamp === 'number' && isFinite(raw.timestamp)
      ? raw.timestamp
      : Math.floor(Date.now() / 1000);

    var msg = {
      sequence: 0, // atribuído pelo OrderingEngine
      messageId: raw.messageId || raw.id || null,
      chatId: raw.chatId || null,
      chatName: raw.chatName || null,
      senderId: raw.senderId || null,
      senderName: raw.senderName || null,
      direction: raw.fromMe ? 'outgoing' : 'incoming',
      type: raw.type || 'unknown',
      timestamp: timestamp,
      datetimeISO: toLocalIso(timestamp),
      duration: typeof raw.duration === 'number' && isFinite(raw.duration) ? raw.duration : null,
      mimeType: raw.mimeType || raw.mimetype || null,
      filename: raw.filename || null
    };

    if (msg.messageId == null) {
      throw new Error('mensagem sem id não pode ser normalizada');
    }
    return msg;
  }

  /** Formata duração em segundos como mm:ss (00:47) — usado no CSV. */
  function formatDuration(seconds) {
    if (seconds == null || !isFinite(seconds)) return '';
    var s = Math.round(seconds);
    var mm = Math.floor(s / 60);
    var ss = s % 60;
    if (mm >= 60) {
      var hh = Math.floor(mm / 60);
      return String(hh).padStart(2, '0') + ':' + String(mm % 60).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
    }
    return String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
  }

  return {
    normalize: normalize,
    toLocalIso: toLocalIso,
    localOffsetString: localOffsetString,
    formatDuration: formatDuration
  };
});
