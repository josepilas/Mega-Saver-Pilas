/**
 * MegaSaverPilas — DomSignals (v0.3.1)
 * ------------------------------------
 * Detecção robusta de "que tipo de mídia é esta mensagem do DOM?" sem
 * depender de um único seletor frágil. O WhatsApp Web renomeia
 * classes/ícones com frequência; este módulo combina vários sinais
 * independentes.
 *
 * Áudio (histórico, modo degradado):
 *   1. data-icon com valor conhecido de áudio (audio-play, ptt, …)
 *   2. data-icon contendo "audio" ou "ptt" (apanha renomeações futuras)
 *   3. data-icon play/pause + texto de duração + sem <video>
 *   4. elemento <audio> já criado pelo player do WhatsApp
 *   5. aria-label/role com "áudio" (localizado pt-BR/en)
 *
 * v0.3.1 — correções críticas de detecção:
 *   - VÍDEO: o <video> só existe DURANTE a reprodução. No estado normal
 *     o WhatsApp desenha um pôster (img/div blob:) + botão de play
 *     (data-icon "media-play"). Agora: <video> OU pôster+média-play => vídeo;
 *   - ÁLBUM (lote): linhas com 2+ thumbs recebem tipo (antes ficavam SEM
 *     caixinha — era a causa de "não dá para selecionar lotes");
 *   - DOCUMENTO: ícone doc OU texto com extensão de arquivo conhecida
 *     (PDF, XLSX, DOCX, BIN, APK, …) sem thumbs de mídia;
 *   - findAlbumTiles(): localiza os TILES da grade do álbum na linha —
 *     cada tile ganha sua própria caixinha (seleção uma a uma).
 *
 * Também expõe:
 *   - fromMe(dataId): mensagens enviadas por mim têm data-id "true_<chat>_<id>"
 *     (aceita também o formato curto novo via índice, quando disponível)
 *   - iconFingerprint(): inventário de data-icons presentes (p/ diagnóstico)
 */
MSP.register('whatsapp/dom-signals', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');

  /* Ícones que historicamente marcam players de áudio/PTT no WhatsApp Web */
  var KNOWN_AUDIO_ICONS = [
    'audio-play', 'audio-pause', 'audio-file', 'audio-file-play',
    'ptt', 'ptt-incoming', 'ptt-outgoing', 'voice-note'
  ];

  /* Ícones genéricos de play/pause: só contam como áudio com duração e sem vídeo */
  var GENERIC_PLAY_ICONS = ['play', 'pause'];

  /* Ícones do botão de play SOBRE pôster de vídeo */
  var VIDEO_PLAY_ICONS = ['media-play', 'media-play-large', 'video-play'];

  /* Ícones de documento (linhas de arquivo anexado) */
  var DOC_ICONS = ['doc', 'document', 'download', 'file', 'files',
    'document-file', 'doc-file', 'generic-file'];

  var DURATION_RE = /^\d{1,2}:\d{2}$/;

  /* Extensões típicas de arquivo enviado como documento */
  var DOC_EXT_RE = /\b[^\\/:*?"<>|\s]+\.(pdf|docx?|xlsx?|pptx?|csv|txt|rtf|odt|ods|odp|zip|rar|7z|tar|gz|bz2|apk|bin|iso|dmg|exe|msi|epub|json|xml|html?|css|js|py|java|jar|eml|vcf|svg|ai|psd|fig|sketch|dwg|mp3|wav|ogg|flac|aac|m4a|opus|mp4|avi|mkv|mov|webm|3gp)\b/i;

  /* ---------------- helpers ---------------- */

  function iconValues(el) {
    if (!el || !el.querySelectorAll) return [];
    var spans = el.querySelectorAll('[data-icon]');
    var out = [];
    for (var i = 0; i < spans.length; i++) {
      var v = spans[i].getAttribute('data-icon');
      if (v) out.push(v);
    }
    return out;
  }

  function hasDurationText(el) {
    if (!el || !el.querySelectorAll) return false;
    var spans = el.querySelectorAll('span, div');
    for (var i = 0; i < spans.length; i++) {
      var t = (spans[i].childElementCount === 0 && spans[i].textContent || '').trim();
      if (DURATION_RE.test(t)) {
        var p = t.split(':');
        if (parseInt(p[0], 10) < 60 && parseInt(p[1], 10) < 60) return true;
      }
    }
    return false;
  }

  function hasAudioLabel(el) {
    if (!el || !el.querySelectorAll) return false;
    var labelled = el.querySelectorAll('[aria-label]');
    for (var i = 0; i < labelled.length; i++) {
      var a = (labelled[i].getAttribute('aria-label') || '').toLowerCase();
      if (a.indexOf('áudio') >= 0 || a.indexOf('audio') >= 0 ||
          a.indexOf('nota de voz') >= 0 || a.indexOf('voice note') >= 0) {
        return true;
      }
    }
    return false;
  }

  /** Thumbs de mídia (imagens) — blob:/data: apenas (avatares são http). */
  function mediaThumbCount(el) {
    if (!el || !el.querySelectorAll) return 0;
    var imgs = el.querySelectorAll('img');
    var n = 0;
    for (var i = 0; i < imgs.length; i++) {
      var src = imgs[i].getAttribute('src') || '';
      if (/^(blob:|data:)/i.test(src)) n++;
    }
    // divs com background blob: (algumas versões usam em vez de <img>)
    var divs = el.querySelectorAll('div[style*="blob:"]');
    n += divs.length;
    return n;
  }

  /** Elementos de mídia (img blob:/data:, video, div com background blob:). */
  function mediaElements(el) {
    if (!el || !el.querySelectorAll) return [];
    var out = [];
    var imgs = el.querySelectorAll('img[src^="blob:"], img[src^="data:"]');
    for (var i = 0; i < imgs.length; i++) out.push(imgs[i]);
    var vids = el.querySelectorAll('video');
    for (var j = 0; j < vids.length; j++) out.push(vids[j]);
    var divs = el.querySelectorAll('div[style*="blob:"]');
    for (var k = 0; k < divs.length; k++) out.push(divs[k]);
    return out;
  }

  function hasVideoElement(el) {
    return !!(el && el.querySelector && el.querySelector('video'));
  }

  /** Botão de play de vídeo (pôster + media-play) na linha? */
  function hasVideoPlayIcon(icons) {
    for (var i = 0; i < icons.length; i++) {
      var v = icons[i].toLowerCase();
      if (VIDEO_PLAY_ICONS.indexOf(v) >= 0) return true;
      if (v.indexOf('media-play') >= 0 || v.indexOf('video-play') >= 0) return true;
    }
    return false;
  }

  function hasDocIcon(icons) {
    for (var i = 0; i < icons.length; i++) {
      var v = icons[i].toLowerCase();
      if (DOC_ICONS.indexOf(v) >= 0) return true;
      if (v.indexOf('doc') >= 0 || v.indexOf('document') >= 0) return true;
    }
    return false;
  }

  /** Texto com cara de nome de arquivo (documento)? */
  function hasFilenameText(el) {
    if (!el || !el.querySelectorAll) return false;
    var nodes = el.querySelectorAll('span, div');
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.childElementCount !== 0) continue;
      var t = (n.textContent || '').trim();
      if (t && t.length <= 260 && DOC_EXT_RE.test(t)) return true;
    }
    return false;
  }

  /* ---------------- API ---------------- */

  /**
   * Detecta se uma linha de mensagem (div[data-id] ou descendente) é de áudio.
   * @returns {null|'ptt'|'audio'} tipo estimado
   */
  function detectAudioType(el) {
    if (!el || !el.querySelector) return null;

    // 1+2) data-icon conhecido ou contendo audio/ptt
    var icons = iconValues(el);
    for (var i = 0; i < icons.length; i++) {
      var v = icons[i].toLowerCase();
      if (KNOWN_AUDIO_ICONS.indexOf(v) >= 0) {
        return v.indexOf('file') >= 0 ? 'audio' : 'ptt';
      }
      if (v.indexOf('audio') >= 0 || v.indexOf('ptt') >= 0) {
        return v.indexOf('file') >= 0 ? 'audio' : 'ptt';
      }
    }

    // 4) player já criou um <audio>
    if (el.querySelector('audio')) return 'ptt';

    // 3) play/pause genérico + duração + sem vídeo (distingue de vídeo/preview)
    var hasGenericPlay = false;
    for (var j = 0; j < icons.length; j++) {
      if (GENERIC_PLAY_ICONS.indexOf(icons[j].toLowerCase()) >= 0) hasGenericPlay = true;
    }
    if (hasGenericPlay && hasDurationText(el) && !hasVideoElement(el)) {
      return 'ptt';
    }

    // 5) aria-label localizado citando áudio (último recurso, pode dar falso
    //    positivo em "encaminhar áudio"? — só aplica com duração presente)
    if (hasAudioLabel(el) && hasDurationText(el)) {
      return 'ptt';
    }

    return null;
  }

  /**
   * v0.3.1: detecta o tipo de mídia de uma linha por sinais do DOM.
   * Usado como fonte SECUNDÁRIA (o índice do bridge é a fonte primária).
   * @returns {null|'ptt'|'audio'|'video'|'image'|'document'}
   */
  function detectMediaType(el) {
    if (!el || !el.querySelector) return null;

    var audio = detectAudioType(el);
    if (audio) return audio;

    var icons = iconValues(el);
    var videoPlay = hasVideoPlayIcon(icons);

    // vídeo: <video> na linha (reproduzindo) OU pôster com botão media-play
    if (hasVideoElement(el)) return 'video';
    if (videoPlay) return 'video';

    var thumbs = mediaThumbCount(el);

    // documento: ícone/estilo de arquivo sem thumb de mídia
    if (!thumbs && (hasDocIcon(icons) || hasFilenameText(el))) return 'document';

    // imagem (1 thumb) OU ÁLBUN (2+ thumbs — v0.3.1: também selecionável)
    if (thumbs >= 1) return 'image';

    return null;
  }

  /**
   * v0.3.1: a linha contém um ÁLBUM (grade com 2+ mídias)?
   * O WhatsApp renderiza álbuns como uma grade numa única linha.
   */
  function isAlbumRow(el) {
    if (!el || !el.querySelectorAll) return false;
    if (hasVideoElement(el) && mediaThumbCount(el) + 1 >= 2) return true;
    return mediaThumbCount(el) >= 2;
  }

  /**
   * v0.3.1: tiles da grade do álbum numa linha de mensagem.
   *
   * O álbum é renderizado como um container (a "grade") cujos filhos
   * diretos são os tiles; cada tile contém/é um elemento de mídia. A ordem
   * dos tiles na grade segue a ordem cronológica das mensagens do lote.
   *
   * @returns {HTMLElement[]} tiles em ordem (vazio se não é álbum)
   */
  function findAlbumTiles(el) {
    if (!el || !el.querySelectorAll) return [];
    var medias = mediaElements(el);
    if (medias.length < 2) return [];

    // container comum das mídias = a grade; tiles = filhos diretos dela
    var grid = commonAncestor(medias[0], medias[1]);
    if (!grid || grid === el || !el.contains(grid)) return [];

    var tiles = [];
    var kids = grid.children;
    for (var i = 0; i < kids.length; i++) {
      var kid = kids[i];
      if (kid.getAttribute && kid.getAttribute('data-msp-tile') != null) continue;
      if (containsAny(kid, medias) || medias.indexOf(kid) >= 0) tiles.push(kid);
    }
    return tiles.length >= 2 ? tiles : [];
  }

  /** Ancestral comum mais próximo de dois elementos (ou null). */
  function commonAncestor(a, b) {
    if (!a || !b) return null;
    var chain = Object.create(null);
    var p = a;
    while (p && p !== document.body) {
      chain[pmspId(p)] = p;
      p = p.parentElement;
    }
    var q = b;
    while (q && q !== document.body) {
      if (chain[pmspId(q)]) return chain[pmspId(q)];
      q = q.parentElement;
    }
    return null;
  }

  var pmspSeq = 0;
  function pmspId(el) {
    if (!el.__mspDomId) el.__mspDomId = 'n' + (++pmspSeq);
    return el.__mspDomId;
  }

  function containsAny(container, els) {
    for (var i = 0; i < els.length; i++) {
      if (container === els[i] || container.contains(els[i])) return true;
    }
    return false;
  }

  /** Mensagem enviada por mim? data-id "true_..." (formato antigo). */
  function fromMe(dataId) {
    return String(dataId || '').indexOf('true_') === 0;
  }

  /**
   * Inventário de todos os data-icon presentes no painel de mensagens —
   * vai para o log/diagnóstico e permite corrigir seletores remotamente.
   */
  function iconFingerprint(scope) {
    var root = scope || document;
    var counts = Object.create(null);
    var spans;
    try {
      spans = root.querySelectorAll('[data-icon]');
    } catch (e) {
      return counts;
    }
    for (var i = 0; i < spans.length; i++) {
      var v = spans[i].getAttribute('data-icon') || '(vazio)';
      counts[v] = (counts[v] || 0) + 1;
    }
    return counts;
  }

  /** Log único do fingerprint (uma vez por sessão ou quando muda). */
  var lastFp = null;
  function logFingerprintOnce() {
    var fp = iconFingerprint();
    var json = '';
    try { json = JSON.stringify(fp); } catch (e) { /* ignore */ }
    if (json && json !== lastFp) {
      lastFp = json;
      logger.info('dom-signals', 'fingerprint de data-icons no DOM', fp);
    }
  }

  return {
    detectAudioType: detectAudioType,
    detectMediaType: detectMediaType,
    isAlbumRow: isAlbumRow,
    findAlbumTiles: findAlbumTiles,
    fromMe: fromMe,
    iconFingerprint: iconFingerprint,
    logFingerprintOnce: logFingerprintOnce
  };
});
