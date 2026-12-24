/**
 * MegaSaverPilas — AudioDecoder (Web Audio API)
 * ---------------------------------------------
 * Decodifica OGG/Opus (e demais formatos suportados pelo Chrome) para PCM.
 * A decodificação usa aOpus nativa do navegador — sem FFmpeg, sem servidor.
 *
 * REGRA DE INTEGRIDADE (spec §47): o original nunca é alterado.
 * A conversão sempre parte de uma CÓPIA dos bytes do Blob original.
 */
MSP.register('audio/audio-decoder', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');

  var sharedCtx = null;

  function getContext() {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      var Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) throw new Error('Web Audio API indisponível neste navegador');
      sharedCtx = new Ctor();
    }
    if (sharedCtx.state === 'suspended') {
      sharedCtx.resume().catch(function () { /* decodeAudioData funciona mesmo suspenso */ });
    }
    return sharedCtx;
  }

  /**
   * Decodifica um Blob de áudio em AudioBuffer (PCM).
   * @returns {Promise<{buffer: AudioBuffer, duration: number, sampleRate: number, channels: number}>}
   */
  async function decode(blob) {
    var arrayBuffer = await blob.arrayBuffer();
    // Cópia defensiva: decodeAudioData "detacha" o ArrayBuffer recebido
    var copy = arrayBuffer.slice(0);
    var ctx = getContext();
    var audioBuffer = await ctx.decodeAudioData(copy);
    return {
      buffer: audioBuffer,
      duration: audioBuffer.duration,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels
    };
  }

  /**
   * Extrai canais como Float32Array normalizados para o alvo de pico.
   * @param {object} opts { normalize: boolean, peakDb: number }
   */
  function extractChannels(audioBuffer, opts) {
    opts = opts || {};
    var channels = [];
    for (var c = 0; c < audioBuffer.numberOfChannels; c++) {
      channels.push(audioBuffer.getChannelData(c).slice());
    }

    if (opts.normalize) {
      var peak = 0;
      for (var i = 0; i < channels.length; i++) {
        var data = channels[i];
        for (var j = 0; j < data.length; j++) {
          var v = Math.abs(data[j]);
          if (v > peak) peak = v;
        }
      }
      var targetDb = typeof opts.peakDb === 'number' ? opts.peakDb : -1;
      var target = Math.pow(10, targetDb / 20);
      if (peak > 0 && peak !== target) {
        var gain = target / peak;
        for (var k = 0; k < channels.length; k++) {
          var d = channels[k];
          for (var n = 0; n < d.length; n++) d[n] *= gain;
        }
        logger.debug('audio', 'normalização aplicada', { gain: gain.toFixed(4), peak: peak.toFixed(4) });
      }
    }

    return channels;
  }

  /**
   * Reamostra um AudioBuffer para uma taxa alvo via OfflineAudioContext
   * e opcionalmente mistura para mono (usado no MP3 único).
   */
  async function resample(audioBuffer, targetRate, toMono) {
    if (audioBuffer.sampleRate === targetRate &&
        (!toMono || audioBuffer.numberOfChannels === 1)) {
      return audioBuffer;
    }
    var channels = toMono ? 1 : audioBuffer.numberOfChannels;
    var length = Math.ceil(audioBuffer.duration * targetRate);
    var OfflineCtor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineCtor) throw new Error('OfflineAudioContext indisponível');
    var offline = new OfflineCtor(channels, Math.max(length, 1), targetRate);
    var source = offline.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offline.destination);
    source.start(0);
    var rendered = await offline.startRendering();
    return rendered;
  }

  /** Converte Float32 [-1..1] para Int16 PCM. */
  function floatToInt16(float32) {
    var out = new Int16Array(float32.length);
    for (var i = 0; i < float32.length; i++) {
      var s = float32[i];
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  return {
    decode: decode,
    extractChannels: extractChannels,
    resample: resample,
    floatToInt16: floatToInt16,
    getContext: getContext
  };
});
