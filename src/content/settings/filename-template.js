/**
 * MegaSaverPilas — FilenameTemplate (spec §12)
 * --------------------------------------------
 * Sistema de templates para nomes de arquivo com as variáveis:
 *   {seq} {sender} {chat} {date} {time} {datetime} {type} {message_id} {duration}
 *
 * Padrão: {seq}_{sender}_{date}_{time}
 * Resultado: 001_Marcos Patrick_2026-09-12_14-32-18.mp3
 */
MSP.register('settings/filename-template', function (M) {
  'use strict';

  var sanitizer = M.require('settings/filename-sanitizer');

  function pad(seq, digits) {
    var n = parseInt(seq, 10);
    if (!isFinite(n)) n = 0;
    return String(Math.max(0, n)).padStart(digits || 3, '0');
  }

  function formatTime(seconds, timeFormat) {
    if (timeFormat === 'HHmmss') {
      var h = Math.floor(seconds / 3600);
      var m = Math.floor((seconds % 3600) / 60);
      var s = Math.floor(seconds % 60);
      return String(h).padStart(2, '0') + String(m).padStart(2, '0') + String(s).padStart(2, '0');
    }
    // HH-mm-ss
    var hh = Math.floor(seconds / 3600);
    var mm = Math.floor((seconds % 3600) / 60);
    var ss = Math.floor(seconds % 60);
    return String(hh).padStart(2, '0') + '-' + String(mm).padStart(2, '0') + '-' + String(ss).padStart(2, '0');
  }

  function formatTimestamp(timestampSec, settings) {
    var d = new Date(timestampSec * 1000);
    var f = settings.files;
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');

    var date;
    switch (f.dateFormat) {
      case 'DD-MM-YYYY': date = dd + '-' + mm + '-' + yyyy; break;
      case 'DD.MM.YYYY': date = dd + '.' + mm + '.' + yyyy; break;
      default: date = yyyy + '-' + mm + '-' + dd;
    }
    var time = formatTime(d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(), f.timeFormat);
    return { date: date, time: time, datetime: date + '_' + time };
  }

  /**
   * Renderiza o template para uma mensagem.
   * @param {MegaMessage} message
   * @param {object} settings settings resolvidos
   * @param {number} sequence número de ordem (1-based)
   */
  function render(message, settings, sequence) {
    var f = settings.files;
    var template = f.template || '{seq}_{sender}_{date}_{time}';
    var fmt = formatTimestamp(message.timestamp, settings);

    var vars = {
      seq: pad(sequence, f.digits),
      sender: message.senderName || 'desconhecido',
      chat: message.chatName || 'conversa',
      date: fmt.date,
      time: fmt.time,
      datetime: fmt.datetime,
      type: message.type || 'audio',
      message_id: message.messageId || '',
      duration: message.duration != null ? formatTime(Math.round(message.duration), 'HH-mm-ss') : ''
    };

    var out = template.replace(/\{(seq|sender|chat|date|time|datetime|type|message_id|duration)\}/g, function (_, key) {
      return vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : '';
    });

    // Colapsa separadores vazios duplicados (ex.: quando {duration} é vazio)
    out = out.replace(/_{2,}/g, '_').replace(/^_+|_+$/g, '').replace(/\s+/g, ' ').trim();

    return sanitizer.sanitizeName(out, { maxLength: 150 });
  }

  /** Nome do arquivo original (pasta ORIGINAL/): 001_audio_original.ogg */
  function renderOriginalName(message, settings, sequence, ext) {
    var seq = pad(sequence, settings.files.digits);
    var type = message.type === 'ptt' ? 'ptt' : (message.type || 'audio');
    var base = sanitizer.sanitizeName(seq + '_' + type + '_original', { maxLength: 150 });
    return base + (ext || guessExtension(message.mimeType));
  }

  /**
   * v0.3.0: nome do arquivo EXPORTADO por tipo de mídia.
   *  - documento com nome original: 001_nome-original.ext (preserva o nome)
   *  - demais: template + extensão
   */
  function renderMediaName(message, settings, sequence, ext) {
    if (message.type === 'document' && message.filename) {
      var seq = pad(sequence, settings.files.digits);
      var clean = sanitizer.sanitizeName(message.filename, { maxLength: 140 });
      if (!/\.[a-z0-9]{1,8}$/i.test(clean) && ext) clean += ext;
      return seq + '_' + clean;
    }
    return render(message, settings, sequence) + (ext || guessExtension(message.mimeType));
  }

  var EXT_BY_MIME = {
    'audio/ogg': '.ogg',
    'audio/opus': '.opus',
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/mp4': '.m4a',
    'audio/m4a': '.m4a',
    'audio/aac': '.aac',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/amr': '.amr',
    'audio/3gpp': '.3gp',
    'audio/webm': '.webm',
    'video/ogg': '.ogv',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/3gpp': '.3gp',
    'video/quicktime': '.mov',
    'video/x-matroska': '.mkv',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/bmp': '.bmp',
    'application/pdf': '.pdf',
    'application/zip': '.zip',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'application/vnd.ms-powerpoint': '.ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
    'text/plain': '.txt',
    'text/csv': '.csv',
    'application/json': '.json',
    'application/octet-stream': '.bin'
  };

  function guessExtension(mimeType) {
    if (!mimeType) return '.bin';
    var base = String(mimeType).split(';')[0].trim().toLowerCase();
    return EXT_BY_MIME[base] || '.bin';
  }

  /** Detecta extensão pela assinatura do Blob (síncrono via header Uint8Array). */
  function extensionFromSignature(headerBytes, mimeType) {
    if (!headerBytes || headerBytes.length < 12) return guessExtension(mimeType);
    var b = headerBytes;
    // áudio
    if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return '.ogg';
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return '.mp3';
    if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return '.mp3';
    // RIFF: WAV ou WEBP (diferença nos bytes 8-11)
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) {
      if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return '.webp';
      return '.wav';
    }
    // imagens
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return '.png';
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return '.gif';
    if (b[0] === 0x42 && b[1] === 0x4d) return '.bmp';
    // PDF
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return '.pdf';
    // MP4 family
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
      var brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
      if (brand === 'M4A ') return '.m4a';
      if (brand === 'isom' || brand === 'mp42' || brand === 'avc1') return '.mp4';
      return '.m4a';
    }
    // EBML (WebM/MKV)
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return '.webm';
    return guessExtension(mimeType);
  }

  return {
    render: render,
    renderOriginalName: renderOriginalName,
    renderMediaName: renderMediaName,
    formatTimestamp: formatTimestamp,
    formatTime: formatTime,
    guessExtension: guessExtension,
    extensionFromSignature: extensionFromSignature,
    pad: pad
  };
});
