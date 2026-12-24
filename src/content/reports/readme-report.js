/**
 * MegaSaverPilas — README.txt incluído nos ZIPs de exportação (spec §21)
 */
MSP.register('reports/readme-report', function (M) {
  'use strict';

  var protocol = M.require('shared/protocol');

  function render(ctx) {
    ctx = ctx || {};
    var chat = ctx.chat && ctx.chat.name ? ctx.chat.name : 'conversa';
    var lines = [
      'MegaSaverPilas ' + protocol.EXT_VERSION + ' — Exportação de mídias do WhatsApp Web',
      '='.repeat(72),
      '',
      'Conversa: ' + chat,
      'Gerado em: ' + (ctx.exportedAt || new Date().toISOString()),
      'Itens: ' + (ctx.total || 0) + ' (exportados: ' + (ctx.exported || 0) +
        ', com erro: ' + (ctx.failed || 0) + ')',
      '',
      'ESTRUTURA',
      '---------',
      'ORIGINAL/   arquivos originais, exatamente como baixados do WhatsApp',
      '            (áudio/OGG-Opus). NUNCA modificados. A conversão parte de',
      '            cópias — a regra central do MegaSaverPilas é:',
      '            "ORIGINAL É IMUTÁVEL".',
      'MP3/        conversões MP3 com metadados ID3v2.3 (UTF-16).',
      'COMBINADO/  áudio único concatenado com silêncio configurável.',
      'metadata/   manifest.json, index.csv e hashes.sha256.',
      '',
      'METADADOS ID3',
      '-------------',
      'Cada MP3 carrega TITLE, ARTIST, ALBUM, TRACK, DATE, COMMENT e campos',
      'personalizados (TXXX) iniciados em WHATSAPP_*: message_id, chat_id,',
      'chat_name, sender_id, sender_name, timestamp, datetime, type e mimetype.',
      'O campo TENC identifica o software: "MegaSaverPilas ' + protocol.EXT_VERSION + '".',
      '',
      'VERIFICANDO INTEGRIDADE',
      '-----------------------',
      'O arquivo metadata/hashes.sha256 lista o SHA-256 de cada arquivo.',
      'Verifique com:',
      '  Linux/macOS:  sha256sum -c metadata/hashes.sha256',
      '  Windows:      certutil -hashfile "MP3\\001_....mp3" SHA256',
      '                (compare manualmente com o valor listado)',
      '',
      'DATA E HORA',
      '-----------',
      'A data/hora registrada é a da MENSAGEM (quando foi enviada na conversa),',
      'não a do download. A data de criação do arquivo no sistema operacional',
      'pode ser posterior — essa diferença é deliberada (spec §19).',
      '',
      'PRIVACIDADE',
      '-----------',
      'Tudo foi processado 100% dentro do seu navegador. Nenhum áudio, nome',
      'ou metadado passou por servidor externo, nuvem ou telemetria.',
      '',
      'Ordem de exportação: ' + (ctx.order || 'cronológica') + '.',
      ''
    ];
    if (ctx.extra && ctx.extra.length) {
      lines.push('NOTAS');
      lines.push('-----');
      ctx.extra.forEach(function (n) { lines.push('- ' + n); });
      lines.push('');
    }
    return lines.join('\r\n');
  }

  return { render: render };
});
