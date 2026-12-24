/**
 * MegaSaverPilas — AudioEncoder (lamejs)
 * --------------------------------------
 * Codifica PCM (Int16) em MP3 com lamejs — port puro de JS do LAME,
 * empacotado localmente em vendor/lamejs/lame.min.js (sem código remoto).
 *
 * A arquitetura de áudio é plugável: este módulo implementa a interface
 * "AudioConverter" de forma que um motor FFmpeg WASM possa substituí-lo
 * em versões futuras sem tocar no restante do sistema (spec §16, §38).
 */
MSP.register('audio/audio-encoder', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');

  function getLame() {
    if (typeof lamejs === 'undefined' || !lamejs) {
      throw new Error('lamejs não carregado (vendor/lamejs/lame.min.js ausente no bundle)');
    }
    return lamejs;
  }

  /**
   * Codifica canais Float32/Int16 em MP3.
   *
   * @param {object} opts
   *   channels: Array<Float32Array> canais PCM (1 = mono, 2 = estéreo)
   *   sampleRate: number
   *   bitrate: number (kbps)
   *   onProgress?: function(0..1)
   */
  async function encodeMp3(channels, sampleRate, bitrate, onProgress) {
    var lame = getLame();
    var numChannels = channels.length;
    if (numChannels < 1 || numChannels > 2) {
      throw new Error('encodeMp3 suporta 1 ou 2 canais (recebido: ' + numChannels + ')');
    }

    var decoder = M.require('audio/audio-decoder');
    var left = channels[0] instanceof Int16Array ? channels[0] : decoder.floatToInt16(channels[0]);
    var right = numChannels === 2
      ? (channels[1] instanceof Int16Array ? channels[1] : decoder.floatToInt16(channels[1]))
      : null;

    var encoder = new lame.Mp3Encoder(numChannels, sampleRate, bitrate || 192);

    var CHUNK = 8192; // amostras por bloco (evita picos de memória)
    var chunks = [];
    var total = left.length;

    for (var offset = 0; offset < total; offset += CHUNK) {
      var l = left.subarray(offset, Math.min(offset + CHUNK, total));
      var r = right ? right.subarray(offset, Math.min(offset + CHUNK, total)) : null;
      var encoded = r
        ? encoder.encodeBuffer(l, r)
        : encoder.encodeBuffer(l);
      if (encoded && encoded.length > 0) {
        chunks.push(new Uint8Array(encoded)); // cópia (lamejs reutiliza buffer)
      }
      if (onProgress && (offset / CHUNK) % 16 === 0) {
        onProgress(Math.min(1, (offset + CHUNK) / total));
        await yieldToUi();
      }
    }

    var tail = encoder.flush();
    if (tail && tail.length > 0) chunks.push(new Uint8Array(tail));

    return concatenate(chunks);
  }

  function yieldToUi() {
    return new Promise(function (resolve) { setTimeout(resolve, 0); });
  }

  function concatenate(byteArrays) {
    var total = 0;
    for (var i = 0; i < byteArrays.length; i++) total += byteArrays[i].length;
    var out = new Uint8Array(total);
    var pos = 0;
    for (var j = 0; j < byteArrays.length; j++) {
      out.set(byteArrays[j], pos);
      pos += byteArrays[j].length;
    }
    return out;
  }

  /**
   * Interface de nível superior: AudioBuffer -> Blob MP3 (sem ID3).
   * (O ID3 é escrito depois, em metadata/id3-writer — spec §18.)
   */
  async function encodeAudioBuffer(audioBuffer, opts) {
    opts = opts || {};
    var decoder = M.require('audio/audio-decoder');
    var channels = decoder.extractChannels(audioBuffer, { normalize: !!opts.normalize, peakDb: -1 });
    var mp3Bytes = await encodeMp3(
      channels,
      audioBuffer.sampleRate,
      opts.bitrate || 192,
      opts.onProgress
    );
    return {
      blob: new Blob([mp3Bytes], { type: 'audio/mpeg' }),
      bytes: mp3Bytes,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels
    };
  }

  return {
    encodeMp3: encodeMp3,
    encodeAudioBuffer: encodeAudioBuffer,
    concatenate: concatenate
  };
});
