/**
 * MegaSaverPilas — Configurações: valores padrão e presets (spec §29, §30)
 *
 * v0.3.0 (version 3): mídias de todos os tipos (áudio, vídeo, imagem,
 * documento), formato de vídeo (original/MP4/WEBM), retângulo de seleção,
 * filtros de tipo por caixinha e destino da exportação (computador/Gofile).
 */
MSP.register('settings/defaults', function (M) {
  'use strict';

  var protocol = M.require('shared/protocol');

  var DEFAULTS = Object.freeze({
    version: 3,
    preset: protocol.MODE_COMPLETE, // preset padrão do botão [Exportar ZIP]
    order: 'chronological',         // 'chronological' | 'selection' (spec §11)

    files: {
      template: '{seq}_{sender}_{date}_{time}', // spec §12
      digits: 3,
      dateFormat: 'YYYY-MM-DD',     // 'YYYY-MM-DD' | 'DD-MM-YYYY' | 'DD.MM.YYYY'
      timeFormat: 'HH-mm-ss',       // 'HH-mm-ss' | 'HHmmss'
      singleDirect: true            // 1 item selecionado -> download direto (sem ZIP)
    },

    audio: {
      format: 'mp3',
      bitrate: 192,        // 128 | 192 | 256 | 320 (spec §16)
      silenceMs: 500,      // 0 | 250 | 500 | 1000 | custom (spec §17)
      normalize: false     // normalização de pico (off por padrão — preserva)
    },

    video: {
      format: 'original',  // 'original' | 'mp4' | 'webm' (conversão em tempo real)
      combineInFull: false // incluir VIDEOS/Combinado no modo full (lento)
    },

    selection: {
      types: {             // quais tipos de mídia recebem caixinha de seleção
        audio: true,
        video: true,
        image: true,
        document: true
      },
      marquee: false       // retângulo translúcido (arrastar p/ selecionar)
    },

    export: {
      destination: 'local' // 'local' | 'gofile' | 'both'
    },

    zip: {
      includeOriginal: false, // ORIGINAL/ no ZIP (modo preservação liga)
      includeCsv: true,
      includeJson: true,
      includeHashes: true,
      includeReadme: true
    },

    metadata: {
      author: 'Eu',             // nome usado para mensagens enviadas por você (spec §29 "Autor")
      includeAuthor: true,
      includeContact: true,
      includeChat: true,
      includeDatetime: true,
      includeMessageId: true
    },

    ui: {
      toolbarPosition: null   // {x,y} da barra flutuante (drag)
    }
  });

  /**
   * Presets (spec §30 + v0.3.0):
   *  - quick:           arquivos prontos (MP3 dos áudios; demais no formato escolhido)
   *  - complete:        arquivos + metadata/ (manifest.json, index.csv, hashes)
   *  - preservation:    ORIGINAL/ + arquivos + SHA-256 + JSON + CSV + README
   *  - combined:        MP3 único (fusão — só quando TODA a seleção é de áudios)
   *  - combined-video:  vídeo único (fusão — só quando TODA a seleção é de vídeos)
   *  - full:            preservação + COMBINADO/ (spec §48)
   */
  var PRESETS = Object.freeze({
    quick: {
      label: 'Rápido',
      description: 'Só os arquivos prontos dentro do ZIP (MP3/vídeo/imagem/documento).',
      overlay: { zip: { includeOriginal: false, includeCsv: false, includeJson: false, includeHashes: false, includeReadme: false } }
    },
    complete: {
      label: 'Completo',
      description: 'Arquivos + metadata/ (manifest.json, index.csv, hashes.sha256).',
      overlay: { zip: { includeOriginal: false, includeCsv: true, includeJson: true, includeHashes: true, includeReadme: true } }
    },
    preservation: {
      label: 'Preservação',
      description: 'ORIGINAL/ + arquivos + SHA-256 + manifest + CSV + README.',
      overlay: { zip: { includeOriginal: true, includeCsv: true, includeJson: true, includeHashes: true, includeReadme: true } }
    },
    combined: {
      label: 'MP3 único (fusão)',
      description: 'Um único MP3 concatenado + índice cronológico CSV. Só com áudios.',
      overlay: {}
    },
    combined_video: {
      label: 'Vídeo único (fusão)',
      description: 'Um único vídeo com os selecionados em sequência + índice CSV. Só com vídeos.',
      overlay: {}
    },
    full: {
      label: 'Exportação completa',
      description: 'Preservação + pasta COMBINADO/ (spec §48).',
      overlay: { zip: { includeOriginal: true, includeCsv: true, includeJson: true, includeHashes: true, includeReadme: true } }
    }
  });

  /** true se o preset exige seleção 100% de um tipo (fusões). */
  var FUSION_PRESETS = Object.freeze({
    combined: { requireType: 'audio', error: 'A fusão em MP3 único só funciona quando TODA a seleção é de áudios. Deselect vídeos, imagens e documentos, ou use o modo ZIP.' },
    'combined-video': { requireType: 'video', error: 'A fusão em vídeo único só funciona quando TODA a seleção é de vídeos. Selecione apenas vídeos, ou use o modo ZIP.' }
  });

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  /** Combina defaults + overlay de preset + overrides persistidos. */
  function resolveSettings(stored, presetId) {
    var result = deepClone(DEFAULTS);
    var preset = PRESETS[presetId || (stored && stored.preset) || DEFAULTS.preset];
    if (preset) applyOverlay(result, preset.overlay);
    if (stored) applyOverlay(result, stored);
    return result;
  }

  function applyOverlay(base, overlay) {
    if (!overlay) return base;
    Object.keys(overlay).forEach(function (key) {
      var value = overlay[key];
      if (value && typeof value === 'object' && !Array.isArray(value) &&
          base[key] && typeof base[key] === 'object' && !Array.isArray(base[key])) {
        applyOverlay(base[key], value);
      } else {
        base[key] = value;
      }
    });
    return base;
  }

  return {
    DEFAULTS: DEFAULTS,
    PRESETS: PRESETS,
    FUSION_PRESETS: FUSION_PRESETS,
    resolveSettings: resolveSettings,
    deepClone: deepClone,
    applyOverlay: applyOverlay
  };
});
