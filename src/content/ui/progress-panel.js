/**
 * MegaSaverPilas — ProgressPanel (spec §27, §28 — v0.3.0)
 * ---------------------------------------------------------
 *   Processando 37 de 184
 *   ██████████████░░░░░░  62%
 *   Convertendo: 037_Marcos_2026-09-12_15-42-11
 *
 * Estados por item (WAITING→DOWNLOADING→HASHING→CONVERTING→METADATA→READY),
 * falhas não abortam o lote e oferecem [tentar novamente] ao final.
 *
 * v0.3.0:
 *   - Fase "enviando" (Gofile) + LINK do Gofile com botão [Copiar];
 *   - Avisos não-fatais (ex.: vídeo sem transcode possível) no resumo;
 *   - Salvamento do log aprimorado (índice de mídias + compat).
 */
MSP.register('ui/progress-panel', function (M) {
  'use strict';

  var queue = M.require('core/processing-queue');
  var logger = M.require('diagnostics/logger');

  var host = null;
  var shadow = null;
  var els = {};

  var PHASE_LABELS = {
    coletando: 'Coletando seleção…',
    resolvendo: 'Resolvendo metadados das mensagens…',
    processando: 'Processando mídias…',
    exportando: 'Gerando arquivos finais…',
    enviando: 'Enviando para o Gofile…'
  };

  var STATE_LABELS = {
    waiting: 'aguardando',
    downloading: 'baixando',
    hashing: 'hash',
    converting: 'convertendo',
    metadata: 'metadados',
    ready: 'pronto',
    failed: 'erro'
  };

  function ensure() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'msp-progress-host';
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: 'closed' });

    var style = document.createElement('style');
    style.textContent = css();
    shadow.appendChild(style);

    var root = document.createElement('div');
    root.className = 'panel';
    root.innerHTML = [
      '<div class="head">',
      '  <span class="title">MegaSaverPilas — Exportando</span>',
      '  <button class="cancel" title="Cancelar">✕</button>',
      '</div>',
      '<div class="overall"></div>',
      '<div class="bar"><div class="fill"></div></div>',
      '<div class="current"></div>',
      '<div class="items"></div>',
      '<div class="gofile hidden">',
      '  <span class="gf-label">Link do Gofile:</span>',
      '  <a class="gf-link" target="_blank" rel="noopener"></a>',
      '  <button class="gf-copy" title="Copiar link">Copiar</button>',
      '</div>',
      '<div class="warnings hidden"></div>',
      '<div class="footer hidden">',
      '  <span class="summary"></span>',
      '  <span class="spacer"></span>',
      '  <button class="savelog hidden" title="Baixar arquivo de diagnóstico para reportar o problema">Salvar log</button>',
      '  <button class="retry hidden">Tentar novamente</button>',
      '  <button class="close2">Fechar</button>',
      '</div>'
    ].join('');
    shadow.appendChild(root);

    els = {
      root: root,
      overall: root.querySelector('.overall'),
      fill: root.querySelector('.fill'),
      current: root.querySelector('.current'),
      items: root.querySelector('.items'),
      footer: root.querySelector('.footer'),
      summary: root.querySelector('.summary'),
      retry: root.querySelector('.retry'),
      savelog: root.querySelector('.savelog'),
      cancel: root.querySelector('.cancel'),
      gofile: root.querySelector('.gofile'),
      gofileLink: root.querySelector('.gf-link'),
      gofileCopy: root.querySelector('.gf-copy'),
      warnings: root.querySelector('.warnings')
    };

    els.cancel.addEventListener('click', function () {
      queue.cancel();
      els.cancel.textContent = '…';
    });

    els.retry.addEventListener('click', function () {
      retryFailed();
    });

    els.savelog.addEventListener('click', function () {
      saveDiagnosticLog();
    });

    els.gofileCopy.addEventListener('click', function () {
      var url = els.gofileLink.getAttribute('href') || els.gofileLink.textContent;
      copyToClipboard(url).then(function (ok) {
        els.gofileCopy.textContent = ok ? 'Copiado!' : 'Selecione e copie';
        setTimeout(function () { els.gofileCopy.textContent = 'Copiar'; }, 2000);
      });
    });

    root.querySelector('.close2').addEventListener('click', hide);
  }

  function copyToClipboard(text) {
    return new Promise(function (resolve) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { resolve(true); },
            function () { resolve(fallbackCopy(text)); });
        } else {
          resolve(fallbackCopy(text));
        }
      } catch (e) {
        resolve(fallbackCopy(text));
      }
    });
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  function show() {
    ensure();
    els.root.classList.add('visible');
    els.footer.classList.add('hidden');
    els.retry.classList.add('hidden');
    els.gofile.classList.add('hidden');
    els.warnings.classList.add('hidden');
    els.cancel.style.display = '';
    els.cancel.textContent = '✕';
    els.items.innerHTML = '';
    els.overall.textContent = '';
    els.current.textContent = '';
    setProgress(0);
  }

  function hide() {
    if (els.root) els.root.classList.remove('visible');
  }

  function setProgress(pct) {
    els.fill.style.width = Math.round(Math.max(0, Math.min(1, pct)) * 100) + '%';
  }

  /** Callbacks que o ExportManager consome. */
  function callbacks() {
    return {
      onPhase: function (phase) {
        show();
        els.overall.textContent = PHASE_LABELS[phase] || phase;
      },
      onProgress: function (label, pct) {
        show();
        els.overall.textContent = label;
        setProgress(pct);
      },
      onItem: function (item, label) {
        show();
        if (label) els.current.textContent = label;
        renderItems();
      },
      onFatal: function (err) {
        showFatal(err);
      },
      onSummary: function (result) {
        if (result.cancelled) {
          els.overall.textContent = 'Exportação cancelada';
          setProgress(0);
          finish(result);
          return;
        }
        els.overall.textContent = 'Concluído';
        els.current.textContent = 'Arquivo: ' + (result.filename || '') +
          (result.extraFilename ? ' (+ ' + result.extraFilename + ')' : '');
        setProgress(1);
        finish(result);
      }
    };
  }

  function finish(result) {
    els.cancel.style.display = 'none';
    els.footer.classList.remove('hidden');
    els.retry.classList.add('hidden');
    els.savelog.classList.add('hidden');
    if (result && result.failed > 0) {
      els.summary.textContent = result.ok + ' exportados · ' + result.failed + ' com erro' +
        (result.unsupported ? ' · ' + result.unsupported + ' não suportados' : '');
      els.retry.classList.remove('hidden');
      els.savelog.classList.remove('hidden');
    } else if (result && !result.cancelled) {
      els.summary.textContent = result.ok + ' exportados' +
        (result.unsupported ? ' · ' + result.unsupported + ' não suportados' : '');
    } else {
      els.summary.textContent = 'Cancelado.';
    }

    // link do Gofile (destino gofile/both)
    if (result && result.gofileUrl) {
      els.gofileLink.textContent = result.gofileUrl;
      els.gofileLink.setAttribute('href', result.gofileUrl);
      els.gofile.classList.remove('hidden');
    } else {
      els.gofile.classList.add('hidden');
    }
    if (result && result.gofileError) {
      els.savelog.classList.remove('hidden');
    }

    // avisos não-fatais
    if (result && result.warnings && result.warnings.length) {
      els.warnings.innerHTML = '';
      result.warnings.slice(0, 6).forEach(function (w) {
        var div = document.createElement('div');
        div.className = 'warn-item';
        div.textContent = '⚠ ' + w;
        els.warnings.appendChild(div);
      });
      if (result.warnings.length > 6) {
        var more = document.createElement('div');
        more.className = 'warn-item';
        more.textContent = '⚠ (+' + (result.warnings.length - 6) + ' avisos — veja o log)';
        els.warnings.appendChild(more);
      }
      els.warnings.classList.remove('hidden');
    } else {
      els.warnings.classList.add('hidden');
    }
  }

  function renderItems() {
    var job = queue.getJob();
    if (!job) return;
    var html = [];
    job.items.forEach(function (item) {
      var cls = item.state === 'ready' ? 'ok' : (item.state === 'failed' ? 'bad' : 'run');
      var label = STATE_LABELS[item.state] || item.state;
      var tip = item.state === 'failed' ? ' title="' + escapeHtml(item.reason + ': ' + item.error) + '"'
        : (item.warning ? ' title="' + escapeHtml(item.warning) + '"' : '');
      html.push('<div class="item ' + cls + '"' + tip + '><span class="seq">#' + item.seq + '</span>' +
        '<span class="state">' + label + '</span></div>');
    });
    els.items.innerHTML = html.join('');
    // rola para o fim (item corrente)
    els.items.scrollTop = els.items.scrollHeight;
  }

  function retryFailed() {
    var exportManager = M.require('core/export-manager');
    if (exportManager.isRunning()) return;
    // reprocessa somente os itens que falharam, mantendo os prontos
    var job = queue.getJob();
    if (!job) return;
    var failedItems = job.items.filter(function (it) { return it.state === 'failed'; });
    if (!failedItems.length) return;

    logger.info('export', 'reprocessando itens com erro', { total: failedItems.length });
    failedItems.forEach(function (it) { it.state = 'waiting'; it.error = null; it.reason = null; });
    els.footer.classList.add('hidden');
    els.retry.classList.add('hidden');
    els.cancel.style.display = '';

    // Reuso do job: apenas itens com estado waiting serão reprocessados
    exportManager.retryJob(job, callbacks());
  }

  function showFatal(err) {
    show();
    els.overall.textContent = 'Erro: ' + (err && err.message ? err.message : String(err));
    els.current.textContent = err && err.code ? '(' + err.code + ')' : '';
    els.cancel.style.display = 'none';
    els.footer.classList.remove('hidden');
    els.retry.classList.add('hidden');
    els.savelog.classList.remove('hidden');
    els.summary.textContent = 'A exportação falhou antes de concluir. Clique em “Salvar log” para o diagnóstico.';
    setProgress(0);
  }

  /** Baixa um TXT com logs + estado dos módulos (reporte de bugs). */
  function saveDiagnosticLog() {
    try {
      var protocol = MSP.require('shared/protocol');
      var parts = [
        'MegaSaverPilas ' + protocol.EXT_VERSION + ' — log de diagnóstico',
        'data: ' + new Date().toISOString(),
        'url: ' + window.location.href,
        ''
      ];
      try {
        parts.push('--- compat ---');
        parts.push(JSON.stringify(MSP.require('whatsapp/compatibility').getStatus(), null, 2));
      } catch (e) { parts.push('compat: indisponível'); }
      try {
        parts.push('--- media-index ---');
        parts.push(JSON.stringify(MSP.require('core/media-index').getStatus(), null, 2));
      } catch (e) { parts.push('media-index: indisponível'); }
      try {
        parts.push('--- video-pipeline ---');
        parts.push(JSON.stringify(MSP.require('media/video-pipeline').probeSupport()));
      } catch (e) { parts.push('video-pipeline: indisponível'); }
      try {
        parts.push('--- selection ---');
        parts.push(JSON.stringify(MSP.require('core/selection-manager').getSnapshot()));
      } catch (e) { parts.push('selection: indisponível'); }
      try {
        var job = queue.getJob();
        if (job) {
          parts.push('--- job ' + job.id + ' ---');
          job.items.forEach(function (it) {
            parts.push('#' + it.seq + ' ' + it.state +
              (it.reason ? ' (' + it.reason + ')' : '') +
              (it.warning ? ' [aviso: ' + it.warning + ']' : '') +
              (it.error ? ' — ' + it.error : ''));
          });
        }
      } catch (e) { /* ignore */ }
      try {
        parts.push('--- log ---');
        parts.push(MSP.require('diagnostics/logger').exportText());
      } catch (e) { parts.push('log: indisponível'); }

      var text = parts.join('\n');
      chrome.runtime.sendMessage({
        type: protocol.SW_SAVE_LOG,
        text: text,
        filename: 'MegaSaverPilas_log_' + Date.now() + '.txt'
      }, function () {
        if (chrome.runtime.lastError) { /* SW fora do ar */ }
        els.savelog.textContent = 'Salvar log';
      });
      els.savelog.textContent = 'Salvando…';
    } catch (e) {
      logger.warn('progress', 'falha ao salvar log', String(e && e.message));
      els.savelog.textContent = 'Salvar log';
    }
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function css() {
    return [
      ':host { all: initial; }',
      '.panel { position: fixed; right: 18px; bottom: 18px; z-index: 2147483000;',
      '  display: none; flex-direction: column; width: 360px; max-height: 72vh;',
      '  background: #0b141a; color: #e9edef; border-radius: 14px; padding: 12px 14px;',
      '  box-shadow: 0 8px 32px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.06);',
      '  font: 13px/1.5 system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }',
      '.panel.visible { display: flex; }',
      '.head { display: flex; align-items: center; margin-bottom: 8px; }',
      '.title { font-weight: 700; }',
      '.cancel { all: unset; cursor: pointer; margin-left: auto; color: #8696a0; padding: 0 4px; }',
      '.cancel:hover { color: #e54d42; }',
      '.overall { color: #d1d7db; margin-bottom: 8px; font-weight: 600; }',
      '.bar { height: 8px; border-radius: 4px; background: #202c33; overflow: hidden; margin-bottom: 8px; }',
      '.fill { height: 100%; width: 0; background: linear-gradient(90deg, #00a884, #25d366);',
      '  transition: width .25s ease; }',
      '.current { color: #8696a0; font-size: 12px; white-space: nowrap; overflow: hidden;',
      '  text-overflow: ellipsis; margin-bottom: 6px; }',
      '.items { display: flex; flex-wrap: wrap; gap: 4px; overflow-y: auto; max-height: 180px;',
      '  padding: 2px; }',
      '.item { display: inline-flex; gap: 5px; align-items: center; font-size: 11px;',
      '  padding: 2px 7px; border-radius: 10px; background: #202c33; color: #8696a0; }',
      '.item .seq { color: #d1d7db; font-weight: 600; }',
      '.item.run { color: #f0b132; }',
      '.item.ok { color: #25d366; }',
      '.item.bad { color: #e54d42; cursor: help; }',
      '.gofile { display: flex; align-items: center; gap: 8px; margin-top: 8px; padding: 8px 10px;',
      '  background: rgba(83,189,235,.08); border: 1px solid rgba(83,189,235,.25);',
      '  border-radius: 8px; }',
      '.gofile.hidden { display: none; }',
      '.gf-label { color: #53bdeb; font-size: 11.5px; font-weight: 700; flex: none; }',
      '.gf-link { color: #53bdeb; font-size: 12px; text-decoration: none; flex: 1;',
      '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.gf-link:hover { text-decoration: underline; }',
      '.gf-copy { all: unset; cursor: pointer; flex: none; font-size: 11.5px; font-weight: 700;',
      '  padding: 3px 9px; border-radius: 6px; background: rgba(83,189,235,.15); color: #53bdeb; }',
      '.gf-copy:hover { background: rgba(83,189,235,.28); }',
      '.warnings { margin-top: 8px; max-height: 110px; overflow-y: auto; }',
      '.warnings.hidden { display: none; }',
      '.warn-item { color: #f0b132; font-size: 11.5px; padding: 2px 0; }',
      '.footer { display: flex; align-items: center; gap: 8px; margin-top: 8px; }',
      '.footer.hidden { display: none; }',
      '.summary { color: #d1d7db; font-size: 12px; }',
      '.spacer { flex: 1; }',
      '.footer button { all: unset; cursor: pointer; padding: 5px 10px; border-radius: 8px;',
      '  background: #202c33; font-size: 12px; font-weight: 600; color: #e9edef; }',
      '.footer button:hover { background: #2a3942; }',
      '.footer button.retry { background: #00a884; color: #06281c; }',
      '.footer button.retry.hidden { display: none; }',
      '.footer button.savelog { background: #2a3942; color: #f0b132; font-size: 12px; }',
      '.footer button.savelog.hidden { display: none; }'
    ].join('\n');
  }

  return {
    show: show,
    hide: hide,
    callbacks: callbacks,
    showFatal: showFatal
  };
});
