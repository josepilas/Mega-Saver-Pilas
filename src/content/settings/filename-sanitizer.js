/**
 * MegaSaverPilas — FilenameSanitizer (spec §13)
 * ---------------------------------------------
 * Normaliza nomes de arquivo para compatibilidade com Windows/macOS/Linux.
 *
 * Exemplo: "João / Escritório ⚖️" -> "João - Escritório ⚖️"
 * (os dois-pontos são proibidos no Windows; emojis são preservados).
 */
MSP.register('settings/filename-sanitizer', function () {
  'use strict';

  // Caracteres proibidos no Windows + controles + separadores triviais
  var FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/g;
  var RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
  var MAX_LEN = 120;

  function sanitizeName(input, options) {
    options = options || {};
    var maxLen = options.maxLength || MAX_LEN;

    var name = String(input == null ? '' : input);

    // 1) Remove zero-width e controles "invisíveis" (exceto os do FORBIDDEN)
    name = name.replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '');

    // 2) Substitui proibidos: separadores triviais viram " - "; resto vira "-"
    name = name.replace(/[/\\]+/g, ' - ');
    name = name.replace(FORBIDDEN, '-');

    // 3) Colapsa espaços e sequências " - " repetidas (não mexe em "2026-09-12")
    name = name.replace(/\s+/g, ' ');
    name = name.replace(/(?:\s-\s)+/g, ' - ');

    // 4) Trim
    name = name.trim();

    // 5) Windows: sem pontos/espaços no fim; sem nome reservado
    name = name.replace(/[.\s]+$/, '');
    if (RESERVED_NAMES.test(name)) name = '_' + name;

    // 6) Truncagem por pontos de código (não quebra surrogate pairs)
    if (lengthInCodePoints(name) > maxLen) {
      name = truncateByCodePoints(name, maxLen);
      name = name.replace(/[\s-]+$/, '').replace(/[.\s]+$/, '');
    }

    // 7) Nome vazio -> fallback
    if (!name) name = 'sem-nome';

    return name;
  }

  function lengthInCodePoints(str) {
    var n = 0;
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      // skip low surrogate of a pair
      if (code >= 0xdc00 && code <= 0xdfff) continue;
      n++;
    }
    return n;
  }

  function truncateByCodePoints(str, max) {
    var out = '';
    var n = 0;
    var i = 0;
    while (i < str.length && n < max) {
      var code = str.charCodeAt(i);
      var isHighSurrogate = code >= 0xd800 && code <= 0xdbff;
      var pair = isHighSurrogate && i + 1 < str.length ? str.slice(i, i + 2) : null;
      // Evita cortar no meio de emoji ZWJ (mantém sequência junto do anterior)
      if (pair) {
        out += pair;
        i += 2;
      } else {
        out += str[i];
        i += 1;
      }
      n++;
      // Consome modificadores/ZWJ seguintes sem contar como novo "char visual"
      while (i < str.length && /[\u200d\ufe0f]/.test(str[i])) {
        out += str[i];
        i++;
      }
    }
    return out;
  }

  /** Sanitiza um caminho relativo de ZIP (mantém barras normais). */
  function sanitizePath(path) {
    return String(path || '')
      .split('/')
      .map(function (part) { return sanitizeName(part, { maxLength: 150 }); })
      .filter(function (part) { return part && part !== '.' && part !== '..'; })
      .join('/');
  }

  return {
    sanitizeName: sanitizeName,
    sanitizePath: sanitizePath,
    truncateByCodePoints: truncateByCodePoints,
    lengthInCodePoints: lengthInCodePoints
  };
});
