/**
 * MegaSaverPilas — Relatório manifest.json (spec §22, §28)
 */
MSP.register('reports/manifest-report', function (M) {
  'use strict';

  var protocol = M.require('shared/protocol');
  var normalizer = M.require('metadata/metadata-normalizer');
  var filenameTemplate = M.require('settings/filename-template');

  /**
   * @param {object} job job da ProcessingQueue (após processamento)
   * @param {object} ctx { settings, files: {seq: {mp3, original}}, chat }
   */
  function build(job, ctx) {
    var settings = ctx.settings;
    var exportedAt = new Date();

    var manifest = {
      application: 'MegaSaverPilas',
      version: protocol.EXT_VERSION,
      exported_at: normalizer.toLocalIso(Math.floor(exportedAt.getTime() / 1000)),
      exported_at_epoch_ms: exportedAt.getTime(),
      chat: {
        id: (ctx.chat && ctx.chat.id) || null,
        name: (ctx.chat && ctx.chat.name) || null
      },
      order: settings.order,
      preset: ctx.preset || settings.preset,
      settings: {
        filename_template: settings.files.template,
        digits: settings.files.digits,
        date_format: settings.files.dateFormat,
        time_format: settings.files.timeFormat,
        bitrate_kbps: settings.audio.bitrate,
        silence_ms: settings.audio.silenceMs,
        normalize: !!settings.audio.normalize,
        video_format: (settings.video && settings.video.format) || 'original',
        destination: (settings.export && settings.export.destination) || 'local'
      },
      summary: {
        total: job.items.length,
        exported: 0,
        failed: 0,
        unsupported: (ctx.unsupported || []).length,
        by_type: {}
      },
      items: []
    };

    job.items.forEach(function (item) {
      var msg = item.message;
      var files = (ctx.files && ctx.files[item.seq]) || {};
      var typeKey = msg.type || 'unknown';
      manifest.summary.by_type[typeKey] = (manifest.summary.by_type[typeKey] || 0) + 1;
      var entry = {
        sequence: item.seq,
        message_id: msg.messageId,
        chat_id: msg.chatId,
        chat_name: msg.chatName,
        sender_id: msg.senderId,
        sender_name: msg.senderName,
        direction: msg.direction,
        datetime: msg.datetimeISO,
        timestamp: msg.timestamp,
        type: msg.type,
        mime: msg.mimeType || null,
        original_filename: msg.filename || null,
        batch_id: msg.batchId || null,
        duration: item.durationDecoded != null ? round2(item.durationDecoded)
          : (msg.duration != null ? round2(msg.duration) : null),
        duration_reported: msg.duration != null ? round2(msg.duration) : null,
        status: item.state === 'ready' ? 'ok' : 'failed',
        reason: item.reason || null
      };

      if (item.state === 'ready') {
        manifest.summary.exported++;
        entry.original_file = files.original || null;
        entry.original_size = item.originalSize;
        entry.original_extension = item.originalExt;
        entry.exported_file = files.exported || files.mp3 || null;
        entry.mp3_file = files.mp3 || null;             // compat ≤0.2
        entry.mp3_size = item.mp3Size;
        entry.video_converted = !!item.converted;
        entry.video_extension = item.convertedExt || null;
        entry.video_size = item.videoSize != null ? item.videoSize : null;
        entry.sha256 = item.hash;
        entry.warning = item.warning || null;
      } else {
        manifest.summary.failed++;
        entry.error = item.error;
      }

      manifest.items.push(entry);
    });

    if (ctx.unsupported && ctx.unsupported.length) {
      manifest.unsupported = ctx.unsupported.map(function (u) {
        return { message_id: u.id, type: u.type };
      });
    }

    if (ctx.combined) {
      manifest.combined = {
        file: ctx.combined.file,
        silence_ms: settings.audio.silenceMs,
        track_indexes: ctx.combined.indexes.map(function (t) {
          return { sequence: t.sequence, start: t.start, sender: t.sender, datetime: t.datetime };
        })
      };
    }

    if (ctx.combinedVideo) {
      manifest.combined_video = {
        file: ctx.combinedVideo.file,
        track_indexes: ctx.combinedVideo.indexes.map(function (t) {
          return { sequence: t.sequence, start: t.start, sender: t.sender, datetime: t.datetime };
        })
      };
    }

    return manifest;
  }

  function render(job, ctx) {
    return JSON.stringify(build(job, ctx), null, 2);
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  return { build: build, render: render };
});
