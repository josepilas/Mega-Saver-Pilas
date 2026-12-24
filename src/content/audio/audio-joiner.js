/**
 * MegaSaverPilas — AudioJoiner (spec §17, §25)
 * --------------------------------------------
 * Concatena áudios em um único MP3 com silêncio configurável entre eles:
 *
 *   001 + silêncio + 002 + silêncio + 003 -> Conversa_completa.mp3
 *
 * Também produz o índice cronológico (00:00:00 Marcos 14:32:18 ...) para o CSV.
 */
MSP.register('audio/audio-joiner', function (M) {
  'use strict';

  var decoder = M.require('audio/audio-decoder');
  var encoder = M.require('audio/audio-encoder');
  var logger = M.require('diagnostics/logger');

  var TARGET_RATE = 44100;

  /**
   * Concatena AudioBuffers (reamostrados p/ 44.1 kHz mono) com gaps de silêncio.
   * @param {AudioBuffer[]} buffers
   * @param {number} silenceMs silêncio entre áudios
   * @returns {{pcm: Float32Array, sampleRate: number, indexes: number[]}} início (s) de cada áudio
   */
  async function join(buffers, silenceMs, onProgress) {
    var prepared = [];
    for (var i = 0; i < buffers.length; i++) {
      var mono = await decoder.resample(buffers[i], TARGET_RATE, true);
      prepared.push(mono);
      if (onProgress) onProgress((i + 1) / (buffers.length + 1) * 0.5);
    }

    var silenceSamples = Math.round((silenceMs / 1000) * TARGET_RATE);
    var totalSamples = 0;
    for (var j = 0; j < prepared.length; j++) totalSamples += prepared[j].length;
    if (prepared.length > 1) totalSamples += silenceSamples * (prepared.length - 1);

    var pcm = new Float32Array(Math.max(totalSamples, 1));
    var indexes = [];
    var pos = 0;

    for (var k = 0; k < prepared.length; k++) {
      indexes.push(pos / TARGET_RATE);
      var data = prepared[k].getChannelData(0);
      pcm.set(data, pos);
      pos += data.length;
      if (k < prepared.length - 1) pos += silenceSamples;
    }

    logger.info('audio', 'join concluído', {
      itens: prepared.length,
      duracao: (pcm.length / TARGET_RATE).toFixed(2) + 's',
      silencioMs: silenceMs
    });

    return { pcm: pcm, sampleRate: TARGET_RATE, indexes: indexes };
  }

  /** Codifica o PCM concatenado em MP3. */
  async function encodeJoined(joined, bitrate, onProgress) {
    var mp3Bytes = await encoder.encodeMp3([joined.pcm], joined.sampleRate, bitrate, onProgress);
    return new Blob([mp3Bytes], { type: 'audio/mpeg' });
  }

  return {
    join: join,
    encodeJoined: encodeJoined,
    TARGET_RATE: TARGET_RATE
  };
});
