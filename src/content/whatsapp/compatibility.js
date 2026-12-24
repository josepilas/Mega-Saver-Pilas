/**
 * MegaSaverPilas — CompatibilityManager (spec §34, §35) — v0.2.2
 * ---------------------------------------------------------------
 * Verifica: WhatsApp carregado? wa-js carregado E INICIALIZADO? funções
 * necessárias disponíveis? DOM esperado presente?
 *
 * Resultado:
 *   ✓ compatível          (wa-js operando E pronto — WPP.isReady)
 *   ⏳ aguardando          (wa-js carregado, ainda inicializando)
 *   ⚠ modo compatibilidade (DOM adapter — o WhatsApp mudou ou o wa-js falhou)
 *   ✗ incompatível
 *
 * v0.2.2 — duas correções críticas:
 *   1) 'ok' exige readyState ready/full. Na 0.2.1 bastava as funções
 *      EXISTIREM no objeto WPP (elas existem assim que o script avalia,
 *      antes de inicializar) — resultava em "ok" com wa-js morto, e a
 *      exportação inteira falhava com timeouts.
 *   2) watcher de upgrade: se caiu no modo DOM porque o wa-js estava
 *      inicializando, segue verificando em background e FAZ UPGRADE para
 *      o adapter wa-js assim que ele fica pronto (sem recarregar a página).
 */
MSP.register('whatsapp/compatibility', function (M) {
  'use strict';

  var adapterRegistry = M.require('whatsapp/adapter');
  var bridge = M.require('whatsapp/bridge-client');
  var logger = M.require('diagnostics/logger');

  var status = {
    state: 'unknown', // 'ok' | 'waiting' | 'degraded' | 'error' | 'unknown'
    adapter: null,
    waVersion: null,
    wppVersion: null,
    functions: null,
    domInfo: null,
    checkedAt: null,
    message: null
  };

  var listeners = [];

  var upgradeTimer = null;   // poll p/ wa-js ficar pronto depois de degradar
  var upgradeStopAt = 0;
  var firstWaitingAt = 0;    // v0.2.2: orçamento cumulativo do estado 'waiting'

  function notify() {
    listeners.slice().forEach(function (fn) {
      try { fn(status); } catch (e) { /* ignore */ }
    });
  }

  function onChange(fn) {
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function isReadyState(s) {
    return s === 'ready' || s === 'full';
  }

  function functionsOk(compat) {
    return !!(compat && compat.wppLoaded && compat.functions &&
      compat.functions.getMessageById && compat.functions.downloadMedia);
  }

  /** Registra o adapter wa-js e marca status ok. */
  function applyWajs(compat) {
    adapterRegistry.set(M.require('whatsapp/wa-js-adapter'));
    stopUpgradeWatcher();
    status.state = 'ok';
    status.adapter = 'wa-js';
    status.waVersion = compat.waVersion;
    status.wppVersion = compat.wppVersion;
    status.functions = compat.functions;
    status.message = 'Compatível — wa-js operando.';
    logger.info('compat', '✓ compatível (wa-js pronto)', {
      waVersion: compat.waVersion,
      funcoes: compat.functions
    });
    notify();
  }

  /**
   * Executa a checagem e registra o adapter vencedor.
   * @param {object} opts { quick: boolean } pula a espera longa do bridge.
   */
  async function check(opts) {
    opts = opts || {};
    status.checkedAt = new Date().toISOString();
    logger.info('compat', 'verificação de compatibilidade iniciada');

    // 1) bridge MAIN world (wa-js)
    var compat = null;
    try {
      compat = await bridge.request('GET_COMPAT', {}, opts.quick ? 12000 : 30000);
    } catch (e) {
      logger.warn('compat', 'bridge não respondeu', String(e && e.message));
    }

    // v0.2.2: 'ok' somente com WPP PRONTO — funções existentes não bastam.
    if (functionsOk(compat) && isReadyState(compat.readyState)) {
      firstWaitingAt = 0;
      applyWajs(compat);
      return status;
    }

    // wa-js carregado, funções existem, mas AINDA inicializando → 'waiting'.
    // O boot agenda a re-checagem; NÃO degradamos à toa para o modo DOM.
    // v0.2.2: registra o adapter wa-js TENTATIVAMENTE — se o usuário mandar
    // exportar nesta janela, as chamadas fazem backoff (código
    // wpp_not_ready) em vez de explodir com "nenhum adapter registrado".
    if (functionsOk(compat) && compat.readyState === 'loading') {
      if (!firstWaitingAt) firstWaitingAt = Date.now();
      if (Date.now() - firstWaitingAt < 90000) {
        adapterRegistry.set(M.require('whatsapp/wa-js-adapter'));
        status.state = 'waiting';
        status.adapter = 'wa-js';
        status.waVersion = compat.waVersion;
        status.wppVersion = compat.wppVersion;
        status.functions = compat.functions;
        status.message = 'wa-js carregado — aguardando inicialização…';
        logger.info('compat', 'wa-js ainda inicializando — nova checagem agendada', {
          aguardandoHaMs: Date.now() - firstWaitingAt
        });
        notify();
        return status;
      }
      // esperamos 90s cumulativos e o wa-js não subiu → cai para o DOM
      logger.warn('compat', 'wa-js não inicializou em 90s — caindo para o modo DOM');
    } else {
      firstWaitingAt = 0;
    }

    if (compat && compat.wppLoaded) {
      logger.warn('compat', 'wa-js presente mas não utilizável', {
        readyState: compat.readyState,
        funcoes: compat.functions
      });
    }

    // 2) fallback DOM
    var dom = M.require('whatsapp/dom-adapter');
    var domProbe = await dom.probe().catch(function () { return null; });
    status.domInfo = domProbe;

    // v0.2.1: #main deixou de ser requisito (o WhatsApp pode não tê-lo);
    // o que importa é haver linhas de mensagem (div[data-id]) no documento
    if (domProbe && domProbe.hasDataIds) {
      adapterRegistry.set(dom);
      status.state = 'degraded';
      status.adapter = 'dom';
      status.message = 'Modo de compatibilidade (DOM): wa-js não pôde inicializar neste WhatsApp. ' +
        'A exportação usa a captura do player — cada áudio precisa estar na tela.';
      logger.warn('compat', '⚠ modo de compatibilidade (DOM)', domProbe);

      // v0.2.2: se o wa-js estava apenas LENTO, vigiamos por até 15 min e
      // fazemos upgrade assim que ele fica pronto.
      if (compat && compat.wppLoaded) {
        startUpgradeWatcher();
      }
    } else {
      status.state = 'error';
      status.adapter = null;
      status.message = 'Incompatível: WhatsApp não detectado nesta página.';
      logger.error('compat', '✗ incompatível', domProbe);
    }

    notify();
    return status;
  }

  /**
   * v0.2.2: poll leve (PING) — quando o wa-js finalmente fica pronto,
   * troca para o adapter wa-js e notifica (a UI e o índice reagem via
   * onChange / getStatus).
   */
  function startUpgradeWatcher() {
    if (upgradeTimer) return;
    upgradeStopAt = Date.now() + 15 * 60 * 1000; // 15 min
    upgradeTimer = setInterval(function () {
      if (Date.now() > upgradeStopAt) {
        stopUpgradeWatcher();
        return;
      }
      bridge.request('GET_COMPAT', {}, 8000).then(function (compat) {
        if (functionsOk(compat) && isReadyState(compat.readyState)) {
          logger.info('compat', 'wa-js ficou pronto — upgrade do modo DOM para wa-js');
          applyWajs(compat);
        }
      }).catch(function () { /* bridge fora do ar — segue no modo DOM */ });
    }, 10000);
  }

  function stopUpgradeWatcher() {
    if (upgradeTimer) {
      clearInterval(upgradeTimer);
      upgradeTimer = null;
    }
  }

  function getStatus() {
    return status;
  }

  return {
    check: check,
    getStatus: getStatus,
    onChange: onChange
  };
});
