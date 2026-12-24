/**
 * MegaSaverPilas — ID3v2.3 Writer (spec §18, §46)
 * -----------------------------------------------
 * Escreve metadados ID3v2.3 com codificação UTF-16 (BOM LE) — compatível com
 * Windows Explorer, players tradicionais e leitores modernos.
 *
 * Além dos campos padrão (TITLE, ARTIST, ALBUM, TRACK, DATE, COMMENT),
 * grava campos personalizados TXXX:
 *
 *   WHATSAPP_MESSAGE_ID, WHATSAPP_CHAT_ID, WHATSAPP_CHAT_NAME,
 *   WHATSAPP_SENDER_ID, WHATSAPP_SENDER_NAME, WHATSAPP_TIMESTAMP,
 *   WHATSAPP_DATETIME, WHATSAPP_TYPE, WHATSAPP_MIMETYPE,
 *   MEGASAVERPILAS_VERSION
 *
 * O MP3 resultante identifica sua origem via TENC: "MegaSaverPilas <versão>".
 */
MSP.register('metadata/id3-writer', function (M) {
  'use strict';

  var protocol = M.require('shared/protocol');

  /* ---------------- utilidades binárias ---------------- */

  function utf16leBytes(text) {
    text = String(text == null ? '' : text);
    var units = [];
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      units.push(code & 0xff, (code >> 8) & 0xff);
    }
    // BOM LE
    return [0xff, 0xfe].concat(units);
  }

  function latin1Bytes(text) {
    text = String(text == null ? '' : text);
    var out = [];
    for (var i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 0xff);
    return out;
  }

  /** String terminada em NUL na codificação dada (0 = latin1, 1 = utf16). */
  function terminatedBytes(text, encoding) {
    return encoding === 1
      ? utf16leBytes(text).concat([0x00, 0x00])
      : latin1Bytes(text).concat([0x00]);
  }

  function frame(id, bodyBytes) {
    var size = bodyBytes.length;
    return latin1Bytes(id).concat([
      (size >> 24) & 0xff, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff,
      0x00, 0x00 // flags
    ], bodyBytes);
  }

  function textFrame(id, value) {
    // encoding 1 = UTF-16 com BOM
    return frame(id, [0x01].concat(utf16leBytes(value)));
  }

  function txxxFrame(description, value) {
    return frame('TXXX', [0x01]
      .concat(terminatedBytes(description, 1))
      .concat(utf16leBytes(value)));
  }

  function commFrame(language, description, value) {
    return frame('COMM', [0x01]
      .concat(latin1Bytes(String(language || 'POR').slice(0, 3)))
      .concat(terminatedBytes(description, 1))
      .concat(utf16leBytes(value)));
  }

  function syncsafe(size) {
    return [
      (size >>> 21) & 0x7f,
      (size >>> 14) & 0x7f,
      (size >>> 7) & 0x7f,
      size & 0x7f
    ];
  }

  /* ---------------- API ---------------- */

  /**
   * Constrói a tag ID3v2.3 completa.
   * @param {object} tags { title, artist, album, genre, track:{n,total},
   *                        year, date, comment, encoder, custom: {KEY:value} }
   * @returns {Uint8Array}
   */
  function buildTag(tags) {
    tags = tags || {};
    var frames = [];

    if (tags.title != null && tags.title !== '') frames.push(textFrame('TIT2', tags.title));
    if (tags.artist != null && tags.artist !== '') frames.push(textFrame('TPE1', tags.artist));
    if (tags.album != null && tags.album !== '') frames.push(textFrame('TALB', tags.album));
    if (tags.genre != null && tags.genre !== '') frames.push(textFrame('TCON', tags.genre));
    if (tags.track && tags.track.n != null) {
      var tr = String(tags.track.n) + (tags.track.total ? '/' + tags.track.total : '');
      frames.push(textFrame('TRCK', tr));
    }
    if (tags.year != null && String(tags.year)) frames.push(textFrame('TYER', String(tags.year)));
    if (tags.comment != null && tags.comment !== '') {
      frames.push(commFrame(tags.language || 'POR', tags.commentDescription || 'MegaSaverPilas', tags.comment));
    }
    if (tags.encoder != null && tags.encoder !== '') frames.push(textFrame('TENC', tags.encoder));

    if (tags.custom && typeof tags.custom === 'object') {
      Object.keys(tags.custom).forEach(function (key) {
        var value = tags.custom[key];
        if (value == null || value === '') return;
        frames.push(txxxFrame(key, String(value)));
      });
    }

    var body = [];
    for (var i = 0; i < frames.length; i++) body = body.concat(frames[i]);

    // padding de 256 bytes (permite edições futuras sem reescrever o arquivo)
    var padding = new Array(256).fill(0);
    body = body.concat(padding);

    var sizeBytes = syncsafe(body.length);
    var header = [0x49, 0x44, 0x33, 0x03, 0x00, 0x00].concat(sizeBytes);

    var out = header.concat(body);
    return new Uint8Array(out);
  }

  /**
   * Prependa a tag ID3 em um MP3 já codificado.
   * @param {Uint8Array} mp3Bytes
   * @param {object} tags
   * @returns {Uint8Array}
   */
  function writeTo(mp3Bytes, tags) {
    var tag = buildTag(tags);
    var out = new Uint8Array(tag.length + mp3Bytes.length);
    out.set(tag, 0);
    out.set(mp3Bytes, tag.length);
    return out;
  }

  /** Monta os tags a partir de um MegaMessage + settings (spec §18). */
  function tagsForMessage(msg, sequence, total, settings) {
    var meta = settings.metadata;
    var template = M.require('settings/filename-template');
    var fmt = template.formatTimestamp(msg.timestamp, settings);
    var d = new Date(msg.timestamp * 1000);

    var tags = {
      title: 'Áudio WhatsApp ' + template.pad(sequence, settings.files.digits),
      artist: meta.includeAuthor ? (msg.senderName || 'desconhecido') : null,
      album: meta.includeChat ? ('WhatsApp - ' + (msg.chatName || 'conversa')) : null,
      genre: 'WhatsApp',
      track: { n: sequence, total: total },
      year: meta.includeDatetime ? String(d.getFullYear()) : null,
      comment: 'Mensagem exportada pelo MegaSaverPilas',
      commentDescription: 'MegaSaverPilas',
      language: 'POR',
      encoder: 'MegaSaverPilas ' + protocol.EXT_VERSION,
      custom: {}
    };

    if (meta.includeDatetime) {
      tags.custom['DATE'] = fmt.date;
      tags.custom['WHATSAPP_DATETIME'] = msg.datetimeISO;
      tags.custom['WHATSAPP_TIMESTAMP'] = String(msg.timestamp);
    }
    if (meta.includeChat) {
      tags.custom['WHATSAPP_CHAT_ID'] = msg.chatId;
      tags.custom['WHATSAPP_CHAT_NAME'] = msg.chatName;
    }
    if (meta.includeContact || meta.includeAuthor) {
      tags.custom['WHATSAPP_SENDER_ID'] = msg.senderId;
      tags.custom['WHATSAPP_SENDER_NAME'] = msg.senderName;
    }
    if (meta.includeMessageId) {
      tags.custom['WHATSAPP_MESSAGE_ID'] = msg.messageId;
    }
    tags.custom['WHATSAPP_TYPE'] = msg.type || 'audio';
    tags.custom['WHATSAPP_MIMETYPE'] = msg.mimeType || '';
    tags.custom['MEGASAVERPILAS_VERSION'] = protocol.EXT_VERSION;

    return tags;
  }

  return {
    buildTag: buildTag,
    writeTo: writeTo,
    tagsForMessage: tagsForMessage
  };
});
