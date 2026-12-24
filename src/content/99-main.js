/**
 * MegaSaverPilas — Content Script (entry point, v0.3.0)
 * -------------------------------------------------------
 * Orquestra a inicialização no ISOLATED world.
 *
 * Ordem (herdada da 0.2.1 — UI nunca bloqueia atrás do compat):
 *   1) selectionUi.start() + toolbar.show()  ← instantâneo
 *   2) settings load (rápido) + marquee-sync (retângulo de seleção)
 *   3) compat check rápido (12s) → notifica estado → atualiza barra
 *   4) se wa-js OK → media-index.refresh() + polling de conversa
 *      se não     → re-tentativas em background (nunca bloqueia a UI)
 */
(function () {
  'use strict';

  if (window.__MSP_MAIN_STARTED__) {
    console.info('[MegaSaverPilas] já inicializado nesta página.');
    return;
  }
  window.__MSP_MAIN_STARTED__ = true;

  var protocol = MSP.require('shared/protocol');
  var logger = MSP.require('diagnostics/logger');
  var settingsStore = MSP.require('settings/settings-store');
  var selection = MSP.require('core/selection-manager');
  var selectionUi = MSP.require('ui/selection-ui');
  var toolbar = MSP.require('ui/floating-toolbar');
  var notif = MSP.require('ui/notifications');

  logger.info('boot', 'MegaSaverPilas ' + protocol.EXT_VERSION + ' carregado no WhatsApp Web');

  function init() {
    // 1) UI imediatamente — nada de esperar bridge/compat/settings
    try {
      selectionUi.start();
    } catch (e) {
      logger.error('boot', 'falha ao iniciar selection-ui', String(e && e.message));
    }
    try {
      MSP.require('ui/media-viewer-select').start();
    } catch (e) {
      logger.error('boot', 'falha ao iniciar viewer-select', String(e && e.message));
    }
    try {
      toolbar.show();
    } catch (e) {
      logger.error('boot', 'falha ao mostrar barra', String(e && e.message));
    }

    selection.onSelectionChange(function () {
      MSP.require('ui/selection-ui').refresh();
      toolbar.update();
    });

    settingsStore
      .load()
      .then(function (settings) {
        // Jobs antigos não são retomáveis — limpa blobs órfãos do IDB
        var mediaStore = MSP.require('media/media-store');
        mediaStore.clearAll().catch(function (e) {
          logger.warn('boot', 'falha ao limpar MediaStore antigo', String(e && e.message));
        });
        toolbar.update(); // posição restaurada das configurações
        toolbar.reapplyPosition();

        // retângulo de seleção (v0.3.0): liga/desliga conforme configuração
        try {
          MSP.require('ui/marquee-select').sync(settings);
        } catch (e) {
          logger.warn('boot', 'marquee-select indisponível', String(e && e.message));
        }

        return runCompatCycle();
      })
      .catch(function (e) {
        logger.error('boot', 'falha na inicialização', String(e && e.message));
      });

    /* Reage a mudanças de configurações vindas do popup */
    settingsStore.onChange(function (settings) {
      logger.info('boot', 'configurações aplicadas em tempo real', {
        preset: settings.preset,
        bitrate: settings.audio.bitrate,
        videoFormat: settings.video && settings.video.format,
        destino: settings.export && settings.export.destination,
        marquee: settings.selection && settings.selection.marquee
      });
      // retângulo de seleção em tempo real
      try {
        MSP.require('ui/marquee-select').sync(settings);
      } catch (e) { /* ignore */ }
      // filtros de tipo podem esconder caixinhas — re-varre
      selectionUi.injectAll('configurações');
      toolbar.update();
    });

    /* Comandos vindos do service worker (menu de contexto) ou do popup */
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
        if (!msg || typeof msg !== 'object') return false;
        if (msg.type === protocol.CTX_TRIGGER_EXPORT) {
          handleTrigger(msg.mode);
          sendResponse({ ok: true });
          return false;
        }
        if (msg.type === protocol.CTX_SHOW_TOOLBAR) {
          toolbar.show();
          selectionUi.injectAll('menu de contexto');
          sendResponse({ ok: true });
          return false;
        }
        if (msg.type === protocol.CTX_SHOW_LIST) {
          MSP.require('ui/media-list-panel').open();
          sendResponse({ ok: true });
          return false;
        }
        if (msg.type === protocol.CTX_GET_STATUS) {
          var compatStatus = MSP.require('whatsapp/compatibility').getStatus();
          sendResponse({
            ok: true,
            version: protocol.EXT_VERSION,
            compat: {
              state: compatStatus.state,
              adapter: compatStatus.adapter,
              message: compatStatus.message,
              waVersion: compatStatus.waVersion,
              functions: compatStatus.functions
            },
            selection: selection.getSnapshot(),
            mediaIndex: MSP.require('core/media-index').getStatus(),
            selectionUi: selectionUi.getDiagnostics(),
            videoPipeline: MSP.require('media/video-pipeline').probeSupport(),
            modules: MSP.list().length
          });
          // resposta assíncrona não é necessária
          return false;
        }
        return false;
      });
    }

    /* Exporta diagnóstico p/ inspeção manual no console da página */
    try {
      Object.defineProperty(window, '__MSP_DEBUG__', {
        configurable: false,
        get: function () {
          return {
            MSP: MSP,
            modules: MSP.list(),
            settings: settingsStore.get(),
            compat: MSP.require('whatsapp/compatibility').getStatus(),
            selection: selection.getSnapshot(),
            mediaIndex: MSP.require('core/media-index').getStatus(),
            selectionUi: selectionUi.getDiagnostics(),
            videoPipeline: MSP.require('media/video-pipeline').probeSupport(),
            log: MSP.require('diagnostics/logger').exportText()
          };
        }
      });
    } catch (e) { /* ignore */ }
  }

  /**
   * Compat check com timeout CURTO (12s) — a UI já está de pé; isto só
   * decide qual adapter usar e se o índice de mídias (bridge) funciona.
   * Repete em background se o WhatsApp ainda estiver carregando.
   */
  function runCompatCycle() {
    var compat = MSP.require('whatsapp/compatibility');
    return compat
      .check({ quick: true })
      .then(onCompatResult)
      .catch(function (e) {
        logger.warn('boot', 'compat check falhou (será repetido)', String(e && e.message));
        scheduleRetry(15000);
      });
  }

  function onCompatResult(status) {
    toolbar.update();

    if (status.state === 'ok') {
      onWajsReady();
      return;
    }

    if (status.state === 'waiting') {
      // wa-js carregado, ainda inicializando — re-checa em 10s.
      logger.info('boot', 'wa-js inicializando — nova checagem em 10s');
      scheduleRetry(10000);
      return;
    }

    if (status.state === 'degraded') {
      notif.warn('MegaSaverPilas: modo de compatibilidade (wa-js indisponível neste WhatsApp). ' +
        'A seleção de áudios segue funcionando; para exportar, cada áudio precisa estar visível na tela. ' +
        'Se não funcionar, use “Salvar log” no painel de progresso.');
      // DOM adapter: sem bridge, sem índice — a detecção DOM cobre
      return;
    }

    // 'error' — WhatsApp ainda carregando? tenta de novo em 15s (máx. 12x)
    logger.warn('boot', 'ambiente não detectado; nova tentativa em 15s');
    scheduleRetry(15000);
  }

  /** wa-js pronto → índice de mídias + polling + injeção das caixinhas. */
  function onWajsReady() {
    notif.info('MegaSaverPilas pronto ✓ — marque as mídias ou abra a ≡ Mídias.');
    var mediaIndex = MSP.require('core/media-index');
    mediaIndex
      .refresh()
      .then(function (r) {
        if (r && r.ok) {
          mediaIndex.startPolling(5000);
          MSP.require('ui/selection-ui').injectAll('índice pronto');
          if (r.count) {
            toolbar.update();
          }
        }
      })
      .catch(function () { /* já logado */ });
  }

  // upgrade tardio DOM → wa-js (compat watcher) — sobe o índice
  // e avisa o usuário assim que o wa-js finalmente fica pronto.
  MSP.require('whatsapp/compatibility').onChange(function (status) {
    toolbar.update();
    if (status.state === 'ok') {
      onWajsReady();
    }
  });

  var compatRetries = 0;
  function scheduleRetry(ms) {
    compatRetries++;
    if (compatRetries > 12) {
      logger.warn('boot', 'compat: desistindo após ' + compatRetries + ' tentativas');
      return;
    }
    setTimeout(runCompatCycle, ms);
  }

  function handleTrigger(mode) {
    var exportManager = MSP.require('core/export-manager');
    var progressPanel = MSP.require('ui/progress-panel');
    if (exportManager.isRunning()) {
      notif.warn('Uma exportação já está em andamento.');
      return;
    }
    var snap = selection.getSnapshot();
    if (!snap.count) {
      notif.info('Selecione mídias primeiro — abrindo a lista da conversa.');
      MSP.require('ui/media-list-panel').open();
      return;
    }
    toolbar.hide();
    exportManager
      .start(mode, progressPanel.callbacks())
      .catch(function (err) {
        logger.error('export', 'exportação falhou', String(err && err.message));
        progressPanel.showFatal(err);
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
