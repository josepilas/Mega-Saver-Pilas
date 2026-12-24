/**
 * MegaSaverPilas — VideoPipeline (v0.3.0)
 * ----------------------------------------
 * Conversão e fusão de vídeos 100% no navegador, sem ffmpeg:
 *
 *   - transcode(blob, mime): re-codifica um vídeo para MP4 (H.264/AAC) ou
 *     WEBM (VP9/Opus) via canvas + captureStream + MediaRecorder;
 *   - combine(blobs, mime): toca os vídeos em sequência numa única
 *     gravação → um único arquivo de vídeo (fusão), com índice de início
 *     de cada item;
 *   - targetMime(formato): o melhor mime suportado pelo navegador para
 *     'mp4' ou 'webm' (ou null se o navegador não souber gravar naquele
 *     formato — aí o exportador mantém o original e avisa).
 *
 * IMPORTANTE — limitações honestas (documentadas na UI):
 *   - A gravação acontece em TEMPO REAL (1 min de vídeo = 1 min de
 *     conversão). A aba precisa permanecer visível (rAF pausa em fundo).
 *   - A resolução do canvas segue o PRIMEIRO vídeo; os demais são
 *     ajustados com barras (letterbox) quando têm proporção diferente.
 *   - Se o navegador bloquear a reprodução com áudio, o vídeo sai mudo
 *     (o item recebe um aviso).
 */
MSP.register('media/video-pipeline', function (M) {
  'use strict';

  var logger = M.require('diagnostics/logger');

  var MP4_CANDIDATES = [
    'video/mp4;codecs=avc1.64001f,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=h264,aac',
    'video/mp4'
  ];
  var WEBM_CANDIDATES = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];

  function hasMediaRecorder() {
    return typeof MediaRecorder === 'function' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof document.createElement('canvas').captureStream === 'function';
  }

  /** Melhor mime suportado para o formato pedido ('mp4'|'webm') ou null. */
  function targetMime(format) {
    if (!hasMediaRecorder()) return null;
    var candidates = format === 'mp4' ? MP4_CANDIDATES
      : format === 'webm' ? WEBM_CANDIDATES : [];
    for (var i = 0; i < candidates.length; i++) {
      try {
        if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      } catch (e) { /* ignore */ }
    }
    return null;
  }

  /** Mapa de capacidades (para UI/diagnóstico). */
  function probeSupport() {
    return {
      available: hasMediaRecorder(),
      mp4: !!targetMime('mp4'),
      webm: !!targetMime('webm')
    };
  }

  /* ---------------- infraestrutura de reprodução ---------------- */

  function makeHiddenVideo(url) {
    var v = document.createElement('video');
    v.src = url;
    v.preload = 'auto';
    v.playsInline = true;
    v.crossOrigin = 'anonymous';
    v.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;' +
      'opacity:.01;pointer-events:none;z-index:-1;';
    document.body.appendChild(v);
    return v;
  }

  /** Corrige duration = Infinity (bug clássico de WEBM gravado). */
  async function normalizeDuration(v) {
    if (isFinite(v.duration) && v.duration > 0) return;
    return new Promise(function (resolve) {
      var done = false;
      var finish = function () {
        if (done) return;
        done = true;
        v.removeEventListener('seeked', finish);
        try { v.currentTime = 0; } catch (e) { /* ignore */ }
        setTimeout(resolve, 60);
      };
      v.addEventListener('seeked', finish);
      try { v.currentTime = 1e7; } catch (e) { finish(); }
      setTimeout(finish, 2000);
    });
  }

  function waitMetadata(v) {
    return new Promise(function (resolve, reject) {
      if (v.readyState >= 1 && v.videoWidth) return resolve();
      var to = setTimeout(function () {
        cleanup();
        reject(new Error('metadados do vídeo não carregaram'));
      }, 30000);
      var cleanup = function () {
        clearTimeout(to);
        v.removeEventListener('loadedmetadata', ok);
        v.removeEventListener('error', fail);
      };
      var ok = function () { cleanup(); resolve(); };
      var fail = function () {
        cleanup();
        var e = new Error('vídeo não pôde ser carregado para conversão');
        e.code = 'video_load_failed';
        reject(e);
      };
      v.addEventListener('loadedmetadata', ok);
      v.addEventListener('error', fail);
    });
  }

  /** Desenha com "contain" (letterbox preto) no canvas. */
  function drawContain(ctx, v, cw, ch) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cw, ch);
    var vw = v.videoWidth || 1;
    var vh = v.videoHeight || 1;
    var scale = Math.min(cw / vw, ch / vh);
    var w = vw * scale;
    var h = vh * scale;
    ctx.drawImage(v, (cw - w) / 2, (ch - h) / 2, w, h);
  }

  /**
   * Núcleo: toca a playlist em sequência e grava em um único arquivo.
   *
   * @param {Blob[]} blobs vídeos (ordem da fusão)
   * @param {string} mime mime do MediaRecorder
   * @param {object} opts { onProgress(p), isCancelled(), videoBitrate }
   * @returns {Promise<{blob: Blob, indexes: number[], muted: boolean}>}
   */
  async function recordPlaylist(blobs, mime, opts) {
    opts = opts || {};
    if (!blobs || !blobs.length) {
      var e0 = new Error('nenhum vídeo para gravar');
      e0.code = 'nothing_to_record';
      throw e0;
    }
    if (!hasMediaRecorder()) {
      var e1 = new Error('este navegador não suporta gravação de vídeo (MediaRecorder)');
      e1.code = 'recorder_unavailable';
      throw e1;
    }

    var urls = [];
    var videos = [];
    var audioCtx = null;
    var audioDest = null;
    var sources = [];
    var canvas = null;
    var rafId = 0;
    var recorder = null;
    var destroyed = false;
    var muted = false;

    function cleanup() {
      if (destroyed) return;
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (e) { /* ignore */ }
      videos.forEach(function (v) {
        try { v.pause(); } catch (e) { /* ignore */ }
        try { v.remove(); } catch (e) { /* ignore */ }
      });
      urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
      try { if (audioCtx && audioCtx.state !== 'closed') audioCtx.close(); } catch (e) { /* ignore */ }
      if (canvas && canvas.parentNode) {
        try { canvas.remove(); } catch (e) { /* ignore */ }
      }
    }

    try {
      /* 1) elementos de vídeo (escondidos, mas renderizando) */
      for (var i = 0; i < blobs.length; i++) {
        var url = URL.createObjectURL(blobs[i]);
        urls.push(url);
        var v = makeHiddenVideo(url);
        videos.push(v);
        await waitMetadata(v);
        await normalizeDuration(v);
        if (opts.isCancelled && opts.isCancelled()) throw cancelledError();
      }

      /* 2) canvas do tamanho do primeiro vídeo */
      var first = videos[0];
      var cw = Math.max(2, first.videoWidth || 640);
      var ch = Math.max(2, first.videoHeight || 360);
      canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      canvas.style.cssText = 'position:fixed;left:-9999px;top:-9999px;';
      document.body.appendChild(canvas);
      var ctx = canvas.getContext('2d');

      /* 3) áudio: cada vídeo -> MediaElementSource -> destino da gravação
            (não conecta ao alto-falante: fica inaudível) */
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AC();
        if (audioCtx.state === 'suspended') {
          try { await audioCtx.resume(); } catch (e) { /* ignore */ }
        }
        audioDest = audioCtx.createMediaStreamDestination();
        videos.forEach(function (v) {
          var src = audioCtx.createMediaElementSource(v);
          src.connect(audioDest);
          sources.push(src);
        });
      } catch (e) {
        logger.warn('video-pipeline', 'áudio indisponível para a gravação', String(e && e.message));
      }

      /* 4) stream + recorder */
      var canvasStream = canvas.captureStream(30);
      var tracks = [canvasStream.getVideoTracks()[0]];
      if (audioDest) {
        tracks = tracks.concat(audioDest.stream.getAudioTracks());
      }
      var stream = new MediaStream(tracks);

      var recorderOptions = {
        mimeType: mime,
        videoBitsPerSecond: opts.videoBitrate || 4000000,
        audioBitsPerSecond: 128000
      };
      var chunks = [];
      recorder = new MediaRecorder(stream, recorderOptions);
      recorder.ondataavailable = function (ev) {
        if (ev.data && ev.data.size) chunks.push(ev.data);
      };

      var totalDuration = videos.reduce(function (acc, v) {
        return acc + (isFinite(v.duration) ? v.duration : 0);
      }, 0) || 1;

      /* 5) loop de desenho + progresso + cancelamento */
      var playedBefore = 0;
      var currentIndex = 0;
      var draw = function () {
        if (destroyed) return;
        var v = videos[Math.min(currentIndex, videos.length - 1)];
        try { drawContain(ctx, v, cw, ch); } catch (e) { /* frame perdido */ }
        if (opts.onProgress && !v.paused) {
          var p = (playedBefore + (v.currentTime || 0)) / totalDuration;
          opts.onProgress(Math.max(0, Math.min(0.999, p)));
        }
        if (opts.isCancelled && opts.isCancelled()) {
          try { recorder.stop(); } catch (e) { /* ignore */ }
          return;
        }
        rafId = requestAnimationFrame(draw);
      };

      var finished = new Promise(function (resolve, reject) {
        recorder.onerror = function () {
          reject(new Error('falha do MediaRecorder durante a gravação'));
        };
        recorder.onstop = function () {
          resolve(new Blob(chunks, { type: mime }));
        };

        var playNext = function (idx) {
          if (destroyed) return;
          if (opts.isCancelled && opts.isCancelled()) {
            try { recorder.stop(); } catch (e) { /* ignore */ }
            return;
          }
          if (idx >= videos.length) {
            // fim da playlist: para a gravação (pequena folga p/ flush)
            setTimeout(function () {
              try { recorder.stop(); } catch (e) { /* ignore */ }
            }, 350);
            return;
          }
          currentIndex = idx;
          var v = videos[idx];
          v.onended = function () {
            playedBefore += isFinite(v.duration) ? v.duration : 0;
            playNext(idx + 1);
          };
          var attempt = v.play();
          if (attempt && attempt.then) {
            attempt.then(function () {
              if (idx === 0) recorder.start(500);
            }).catch(function () {
              // autoplay bloqueado com áudio -> mudo (gravação segue)
              muted = true;
              v.muted = true;
              v.play().then(function () {
                if (idx === 0) recorder.start(500);
              }).catch(function () {
                reject(new Error('o navegador bloqueou a reprodução do vídeo (clique na página e tente de novo)'));
              });
            });
          } else {
            if (idx === 0) recorder.start(500);
          }
        };
        playNext(0);
      });

      rafId = requestAnimationFrame(draw);
      var blob = await finished;

      if (opts.isCancelled && opts.isCancelled()) throw cancelledError();
      if (!blob.size) {
        var e2 = new Error('a gravação do vídeo ficou vazia');
        e2.code = 'empty_recording';
        throw e2;
      }

      /* 6) índices de início (fusão) */
      var indexes = [];
      var acc = 0;
      videos.forEach(function (v) {
        indexes.push(acc);
        acc += isFinite(v.duration) ? v.duration : 0;
      });

      return { blob: blob, indexes: indexes, muted: muted };
    } finally {
      cleanup();
    }
  }

  function cancelledError() {
    var e = new Error('cancelado pelo usuário');
    e.code = 'cancelled';
    return e;
  }

  /* ---------------- API pública ---------------- */

  /** Re-codifica UM vídeo para o formato pedido. */
  async function transcode(blob, format, opts) {
    var mime = targetMime(format);
    if (!mime) {
      var e = new Error('conversão para ' + format.toUpperCase() +
        ' não suportada neste navegador — mantendo o arquivo original');
      e.code = 'format_unsupported';
      throw e;
    }
    var out = await recordPlaylist([blob], mime, opts);
    return { blob: out.blob, mime: mime, muted: out.muted };
  }

  /** Fusão: vários vídeos -> um único arquivo no formato pedido. */
  async function combine(blobs, format, opts) {
    var mime = targetMime(format);
    if (!mime) {
      var e = new Error('fusão em ' + format.toUpperCase() +
        ' não suportada neste navegador');
      e.code = 'format_unsupported';
      throw e;
    }
    var out = await recordPlaylist(blobs, mime, opts);
    return { blob: out.blob, mime: mime, indexes: out.indexes, muted: out.muted };
  }

  return {
    transcode: transcode,
    combine: combine,
    recordPlaylist: recordPlaylist,
    targetMime: targetMime,
    probeSupport: probeSupport,
    hasMediaRecorder: hasMediaRecorder
  };
});
