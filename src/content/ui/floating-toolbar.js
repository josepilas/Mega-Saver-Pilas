/**
 * MegaSaverPilas — FloatingToolbar (v0.3.0)
 * -------------------------------------------
 *  ┌───────────────────────────────────────────────────┐
 *  │ ⬢ MegaSaverPilas · 3 áudios · 2 vídeos · 5 imagens│
 *  │                              ✓ · [≡ Mídias] [×]   │
 *  │ [⬇ Exportar ZIP] [MP3 único] [Vídeo único] [Mais ▾] [Limpar] │
 *  └───────────────────────────────────────────────────┘
 *
 * v0.3.0:
 *   - Contagem por tipo de mídia (áudios/vídeos/imagens/documentos);
 *   - Botões de FUSÃO aparecem só quando a seleção permite (MP3 único =
 *     só áudios; Vídeo único = só vídeos) — desabilitados com explicação;
 *   - Botão [Limpar] para zerar a seleção (sempre visível com seleção);
 *   - Indicador do destino (computador / Gofile / ambos);
 *   - Visual mais profissional: logo SVG, ícones, densidade calibrada.
 *
 * Shadow DOM (sem colisão com o CSS do WhatsApp). Arrastável.
 */
MSP.register('ui/floating-toolbar', function (M) {
  'use strict';

  var protocol = M.require('shared/protocol');
  var defaults = M.require('settings/defaults');
  var selection = M.require('core/selection-manager');
  var mediaIndex = M.require('core/media-index');
  var compat = M.require('whatsapp/compatibility');
  var logger = M.require('diagnostics/logger');

  var host = null;
  var shadow = null;
  var els = {};
  var forcedVisible = false;   // boot chama show() — permanece visível

  var SVG_LOGO = '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M12 2a2.5 2.5 0 0 0-2.5 2.5V12a4 4 0 1 0 3 3.87V7.1c1.3.5 2.4 1.4 3.4 2.7a1 1 0 0 0 1.6-1.2C16 6.2 14.2 5 12 2Z"/><path fill="currentColor" opacity=".55" d="M6 20.5h12a1 1 0 0 1 0 2H6a1 1 0 0 1 0-2Z"/></svg>';
  var SVG_DOWNLOAD = '<svg viewBox="0 0 16 16" width="13" height="13"><path fill="currentColor" d="M8 1a1 1 0 0 1 1 1v6.6l2.3-2.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L7 8.6V2a1 1 0 0 1 1-1Zm-6 12a1 1 0 0 1 1 1v1h12v-1a1 1 0 0 1 2 0v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2v-1a1 1 0 0 1 1-1Z"/></svg>';
  var SVG_MUSIC = '<svg viewBox="0 0 16 16" width="13" height="13"><path fill="currentColor" d="M8 1a1 1 0 0 0-1 1v7.3A2.5 2.5 0 1 0 9 11.5V4.2c.5.2 1 .6 1.5 1.2a.7.7 0 1 0 1-.9C10.4 3.2 9.3 2.5 8 1Z"/></svg>';
  var SVG_FILM = '<svg viewBox="0 0 16 16" width="13" height="13"><path fill="currentColor" d="M2.5 3A1.5 1.5 0 0 0 1 4.5v7A1.5 1.5 0 0 0 2.5 13h7a1.5 1.5 0 0 0 1.5-1.5v-2l3.2 2.4a.5.5 0 0 0 .8-.4V4.5a.5.5 0 0 0-.8-.4L11 6.5v-2A1.5 1.5 0 0 0 9.5 3h-7Z"/></svg>';
  var SVG_CLEAR = '<svg viewBox="0 0 16 16" width="13" height="13"><path fill="currentColor" d="M8 1.5A6.5 6.5 0 0 0 1.5 8 6.5 6.5 0 0 0 8 14.5 6.5 6.5 0 0 0 14.5 8 6.5 6.5 0 0 0 8 1.5ZM5.2 4.8 8 7.6l2.8-2.8.7.7L8.7 8.3l2.8 2.8-.7.7L8 9 5.2 11.8l-.7-.7L7.3 8.3 4.5 5.5l.7-.7Z"/></svg>';
  var SVG_CLOUD = '<svg viewBox="0 0 16 16" width="12" height="12"><path fill="currentColor" d="M4.5 12a3 3 0 0 1-.4-5.96 4 4 0 0 1 7.72-1.1A3.4 3.4 0 0 1 11.5 12h-7Z"/></svg>';

  function ensure() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'msp-toolbar-host';
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: 'closed' });

    var style = document.createElement('style');
    style.textContent = css();
    shadow.appendChild(style);

    var root = document.createElement('div');
    root.className = 'toolbar';
    root.innerHTML = [
      '<div class="head">',
      '  <span class="logo">' + SVG_LOGO + '</span>',
      '  <span class="title">MegaSaverPilas</span>',
      '  <span class="compat" title=""></span>',
      '  <span class="dest" title="Destino da exportação (configurável)"></span>',
      '  <button class="listbtn" title="Lista de mídias da conversa (seleção garantida — funciona mesmo sem caixinhas, com lotes/álbuns)">≡ Mídias</button>',
      '  <button class="close" title="Ocultar barra">×</button>',
      '</div>',
      '<div class="counts"></div>',
      '<div class="actions">',
      '  <button class="btn primary" data-mode="preset-zip">' + SVG_DOWNLOAD + ' Exportar ZIP</button>',
      '  <button class="btn fusion-audio" data-mode="' + protocol.MODE_COMBINED + '">' + SVG_MUSIC + ' MP3 único</button>',
      '  <button class="btn fusion-video" data-mode="' + protocol.MODE_COMBINED_VIDEO + '">' + SVG_FILM + ' Vídeo único</button>',
      '  <button class="btn clearbtn" data-action="clear">' + SVG_CLEAR + ' Limpar</button>',
      '  <button class="btn more">Mais ▾</button>',
      '</div>',
      '<div class="menu hidden"></div>'
    ].join('');
    shadow.appendChild(root);

    els = {
      root: root,
      counts: root.querySelector('.counts'),
      compat: root.querySelector('.compat'),
      dest: root.querySelector('.dest'),
      menu: root.querySelector('.menu'),
      listbtn: root.querySelector('.listbtn'),
      fusionAudio: root.querySelector('.fusion-audio'),
      fusionVideo: root.querySelector('.fusion-video'),
      clearbtn: root.querySelector('.clearbtn')
    };

    root.querySelector('.close').addEventListener('click', function () {
      forcedVisible = false;
      hide();
    });

    els.listbtn.addEventListener('click', function (e) {
      e.stopPropagation();
      closeMenu();
      M.require('ui/media-list-panel').open();
    });

    root.querySelectorAll('.btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var mode = btn.getAttribute('data-mode');
        var action = btn.getAttribute('data-action');
        if (action === 'clear') {
          selection.clear();
          closeMenu();
          M.require('ui/notifications').info('Seleção limpa.');
          return;
        }
        if (mode === 'preset-zip') {
          mode = M.require('settings/settings-store').get().preset || protocol.MODE_COMPLETE;
        }
        closeMenu();
        trigger(mode);
      });
    });

    root.querySelector('.more').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleMenu();
    });

    document.addEventListener('click', function () { closeMenu(); }, true);

    makeDraggable(root);
    restorePosition(root);
  }

  function trigger(mode) {
    var exportManager = M.require('core/export-manager');
    if (exportManager.isRunning()) {
      M.require('ui/notifications').warn('Uma exportação já está em andamento.');
      return;
    }
    var snap = selection.getSnapshot();
    if (!snap.count) {
      // sem seleção → abre a lista em vez de apenas avisar
      M.require('ui/notifications').info('Selecione mídias primeiro — abrindo a lista da conversa.');
      M.require('ui/media-list-panel').open();
      return;
    }

    // validação antecipada das fusões (feedback imediato, sem iniciar job)
    if (mode === protocol.MODE_COMBINED || mode === protocol.MODE_COMBINED_VIDEO) {
      var requireType = mode === protocol.MODE_COMBINED ? 'audio' : 'video';
      var check = mediaIndex.fusionCheck(snap.ids, requireType);
      if (!check.ok) {
        M.require('ui/notifications').warn(check.reason);
        return;
      }
    }

    closeMenu();
    hide();
    // .catch() obrigatório — todo erro chega ao painel de progresso
    var progressPanel = M.require('ui/progress-panel');
    Promise.resolve()
      .then(function () { return exportManager.start(mode, progressPanel.callbacks()); })
      .catch(function (err) {
        logger.error('toolbar', 'exportação falhou', String((err && err.message) || err));
        try { progressPanel.showFatal(err); } catch (e) { /* ignore */ }
      });
  }

  function buildMenu() {
    var settings = M.require('settings/settings-store').get();
    var presets = defaults.PRESETS;
    var items = [];

    [protocol.MODE_QUICK, protocol.MODE_COMPLETE, protocol.MODE_PRESERVATION, protocol.MODE_FULL].forEach(function (mode) {
      var p = presets[mode];
      if (!p) return;
      var star = settings.preset === mode ? ' ●' : '';
      items.push('<button data-mode="' + mode + '"><b>' + p.label + star + '</b><small>' + p.description + '</small></button>');
    });

    items.push('<hr>');
    var snap = selection.getSnapshot();
    var fa = snap.count ? mediaIndex.fusionCheck(snap.ids, 'audio') : { ok: false };
    var fv = snap.count ? mediaIndex.fusionCheck(snap.ids, 'video') : { ok: false };
    items.push('<button data-mode="' + protocol.MODE_COMBINED + '"' + (fa.ok ? '' : ' disabled') + '><b>' +
      presets.combined.label + '</b><small>' +
      (fa.ok ? presets.combined.description : (fa.reason || 'Selecione apenas áudios para usar a fusão.')) + '</small></button>');
    items.push('<button data-mode="' + protocol.MODE_COMBINED_VIDEO + '"' + (fv.ok ? '' : ' disabled') + '><b>' +
      presets.combined_video.label + '</b><small>' +
      (fv.ok ? presets.combined_video.description : (fv.reason || 'Selecione apenas vídeos para usar a fusão.')) + '</small></button>');

    items.push('<hr>');
    items.push('<button data-action="media-list"><b>Lista de mídias da conversa</b><small>Selecione tudo pelo índice do wa-js — inclusive mídias fora da tela e lotes</small></button>');
    items.push('<button data-action="select-visible"><b>Selecionar todas as mídias visíveis</b></button>');
    items.push('<button data-action="import-native"><b>Importar seleção nativa</b></button>');
    items.push('<button data-action="clear"><b>Limpar seleção</b></button>');
    items.push('<hr>');
    items.push('<button data-action="settings"><b>Configurações…</b></button>');
    items.push('<button data-action="diag"><b>Diagnóstico e auto-teste…</b></button>');

    els.menu.innerHTML = items.join('');

    els.menu.querySelectorAll('button').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (btn.disabled) return;
        var mode = btn.getAttribute('data-mode');
        var action = btn.getAttribute('data-action');
        closeMenu();

        if (mode) {
          trigger(mode);
          return;
        }
        if (action === 'media-list') {
          M.require('ui/media-list-panel').open();
        } else if (action === 'clear') {
          selection.clear();
        } else if (action === 'select-visible') {
          var ids = M.require('ui/selection-ui').visibleMediaIds();
          selection.addAll(ids);
          M.require('ui/notifications').info(ids.length + ' mídias selecionadas.');
        } else if (action === 'import-native') {
          var result = selection.importNativeSelection();
          if (result.imported) {
            M.require('ui/notifications').info(result.imported + ' mensagens importadas da seleção nativa.');
          } else {
            M.require('ui/notifications').warn('Não foi possível detectar a seleção nativa — use a Lista de mídias.');
          }
        } else if (action === 'settings') {
          openPage('src/ui/popup.html');
        } else if (action === 'diag') {
          openPage('src/ui/test-harness.html');
        }
      });
    });
  }

  function openPage(path) {
    try {
      chrome.runtime.sendMessage({ type: protocol.SW_OPEN_PAGE, path: path }, function () {
        if (chrome.runtime.lastError) { /* ignore */ }
      });
    } catch (e) {
      logger.warn('toolbar', 'não foi possível abrir página', String(e && e.message));
    }
  }

  function toggleMenu() {
    if (els.menu.classList.contains('hidden')) {
      buildMenu();
      els.menu.classList.remove('hidden');
    } else {
      closeMenu();
    }
  }

  function closeMenu() {
    if (els.menu) els.menu.classList.add('hidden');
  }

  function show() {
    ensure();
    forcedVisible = true;
    els.root.classList.add('visible');
    update();
  }

  function hide() {
    if (els.root) els.root.classList.remove('visible');
  }

  /** Contagem por tipo no formato "3 áudios · 2 vídeos · 5 imagens". */
  function countsLabel(stats) {
    var parts = [];
    if (stats.audio) parts.push(stats.audio + (stats.audio === 1 ? ' áudio' : ' áudios'));
    if (stats.video) parts.push(stats.video + (stats.video === 1 ? ' vídeo' : ' vídeos'));
    if (stats.image) parts.push(stats.image + (stats.image === 1 ? ' imagem' : ' imagens'));
    if (stats.document) parts.push(stats.document + (stats.document === 1 ? ' documento' : ' documentos'));
    if (stats.unknown) parts.push(stats.unknown + ' outro(s)');
    return parts.join(' · ');
  }

  function update() {
    if (!els.root) return;
    var snap = selection.getSnapshot();
    var stats = snap.count ? mediaIndex.statsFor(snap.ids) : null;

    if (!snap.count && !forcedVisible) {
      hide();
      return;
    }

    ensure();
    els.root.classList.add('visible');

    if (snap.count && stats) {
      els.counts.textContent = countsLabel(stats) + ' selecionado(s)';
      els.counts.className = 'counts has';
      els.root.classList.remove('compact');
    } else {
      els.counts.textContent = 'sem seleção — clique nas caixinhas, arraste o retângulo (se ativo) ou abra ≡ Mídias';
      els.counts.className = 'counts';
      els.root.classList.add('compact');
    }

    // botões de fusão: habilitados apenas quando a seleção permite
    if (els.fusionAudio && els.fusionVideo && snap.count) {
      var fa = mediaIndex.fusionCheck(snap.ids, 'audio');
      var fv = mediaIndex.fusionCheck(snap.ids, 'video');
      els.fusionAudio.disabled = !fa.ok;
      els.fusionAudio.title = fa.ok
        ? 'Funde todos os áudios selecionados em um único MP3'
        : (fa.reason || 'Disponível apenas com áudios selecionados');
      els.fusionVideo.disabled = !fv.ok;
      els.fusionVideo.title = fv.ok
        ? 'Funde todos os vídeos selecionados em um único vídeo'
        : (fv.reason || 'Disponível apenas com vídeos selecionados');
    } else if (els.fusionAudio && els.fusionVideo) {
      els.fusionAudio.disabled = true;
      els.fusionVideo.disabled = true;
      els.fusionAudio.title = 'Selecione apenas áudios para usar a fusão';
      els.fusionVideo.title = 'Selecione apenas vídeos para usar a fusão';
    }

    // botão limpar
    if (els.clearbtn) {
      els.clearbtn.style.display = snap.count ? '' : 'none';
    }

    // indicador de destino
    if (els.dest) {
      var dest = 'local';
      try { dest = M.require('settings/settings-store').get().export.destination; } catch (e) { /* ignore */ }
      var destInfo = {
        local: { icon: '', title: 'Destino: computador (download direto)' },
        gofile: { icon: SVG_CLOUD, title: 'Destino: Gofile — o ZIP será enviado e você recebe um link' },
        both: { icon: SVG_CLOUD, title: 'Destino: computador + Gofile (link)' }
      }[dest] || { icon: '', title: '' };
      els.dest.innerHTML = destInfo.icon || '';
      els.dest.title = destInfo.title;
      els.dest.style.display = destInfo.icon ? '' : 'none';
    }

    var status = compat.getStatus();
    var label = { ok: '✓', degraded: '⚠', error: '✗' }[status.state] || '…';
    els.compat.textContent = label;
    els.compat.title = status.message ||
      (status.state === 'unknown' ? 'verificando compatibilidade…' : status.state);
    els.compat.className = 'compat ' + (status.state || 'unknown');
  }

  /* ---------------- drag ---------------- */

  function makeDraggable(root) {
    var head = root.querySelector('.head');
    var drag = null;

    head.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.close') || e.target.closest('.listbtn')) return;
      var rect = root.getBoundingClientRect();
      drag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
      head.setPointerCapture(e.pointerId);
    });

    head.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var x = Math.max(8, Math.min(window.innerWidth - 120, e.clientX - drag.dx));
      var y = Math.max(8, Math.min(window.innerHeight - 60, e.clientY - drag.dy));
      root.style.left = x + 'px';
      root.style.top = y + 'px';
      root.style.right = 'auto';
      root.style.bottom = 'auto';
    });

    head.addEventListener('pointerup', function (e) {
      if (!drag) return;
      drag = null;
      try { head.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      var rect = root.getBoundingClientRect();
      var pos = { x: rect.left, y: rect.top };
      M.require('settings/settings-store').save({ ui: { toolbarPosition: pos } });
    });
  }

  function restorePosition(root) {
    var pos = M.require('settings/settings-store').get().ui.toolbarPosition;
    if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
      root.style.left = Math.max(8, pos.x) + 'px';
      root.style.top = Math.max(8, pos.y) + 'px';
      root.style.right = 'auto';
      root.style.bottom = 'auto';
    }
  }

  /** Reaplica a posição salva — a barra é criada ANTES das configurações. */
  function reapplyPosition() {
    if (els.root) restorePosition(els.root);
  }

  /* ---------------- estilos ---------------- */

  function css() {
    return [
      ':host { all: initial; }',
      '.toolbar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%);',
      '  z-index: 2147483000; display: none; flex-direction: column; min-width: 320px; max-width: 520px;',
      '  background: #0b141a; color: #e9edef; border-radius: 14px; padding: 10px 12px;',
      '  box-shadow: 0 8px 32px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.06);',
      '  font: 13px/1.45 system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;',
      '  user-select: none; }',
      '.toolbar.visible { display: flex; }',
      '.toolbar.compact { opacity: .92; }',
      '.head { display: flex; align-items: center; gap: 7px; cursor: grab; padding: 2px 4px 6px; }',
      '.head:active { cursor: grabbing; }',
      '.logo { width: 22px; height: 22px; border-radius: 6px; background: #25d366;',
      '  display: inline-flex; align-items: center; justify-content: center; color: #06281c;',
      '  flex: none; }',
      '.title { font-weight: 700; letter-spacing: .2px; white-space: nowrap; font-size: 13px; }',
      '.compat { margin-left: 8px; font-size: 13px; cursor: help; flex: none; }',
      '.compat.ok { color: #25d366; }',
      '.compat.degraded { color: #f0b132; }',
      '.compat.error, .compat.unknown { color: #e54d42; }',
      '.dest { color: #53bdeb; cursor: help; flex: none; display: inline-flex;',
      '  align-items: center; margin-left: 2px; }',
      '.listbtn { all: unset; cursor: pointer; color: #25d366; font-weight: 700; font-size: 12px;',
      '  padding: 4px 8px; border-radius: 8px; background: rgba(37,211,102,.12); flex: none;',
      '  margin-left: auto; }',
      '.listbtn:hover { background: rgba(37,211,102,.25); }',
      '.close { all: unset; cursor: pointer; color: #8696a0; font-size: 18px; line-height: 1;',
      '  padding: 0 4px; flex: none; }',
      '.close:hover { color: #e9edef; }',
      '.counts { color: #25d366; font-weight: 600; margin: 0 4px 7px; font-size: 12.5px; }',
      '.counts.has { color: #25d366; }',
      '.counts:not(.has) { color: #8696a0; font-weight: 500; font-size: 12px;',
      '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.actions { display: flex; gap: 7px; flex-wrap: wrap; }',
      '.btn { all: unset; cursor: pointer; text-align: center; padding: 7px 10px;',
      '  border-radius: 8px; background: #202c33; color: #e9edef; font-weight: 600; font-size: 12.5px;',
      '  border: 1px solid rgba(255,255,255,.05); display: inline-flex; align-items: center;',
      '  gap: 6px; justify-content: center; }',
      '.btn:hover { background: #2a3942; }',
      '.btn:disabled { opacity: .38; cursor: not-allowed; }',
      '.btn.primary { background: #00a884; color: #06281c; border-color: transparent; flex: 1; }',
      '.btn.primary:hover { background: #25d366; }',
      '.btn.clearbtn { background: rgba(229,77,66,.12); color: #ff8a80;',
      '  border-color: rgba(229,77,66,.25); }',
      '.btn.clearbtn:hover { background: rgba(229,77,66,.22); }',
      '.menu { position: absolute; right: 12px; bottom: calc(100% + 8px); background: #0b141a;',
      '  border-radius: 12px; padding: 6px; min-width: 330px; max-width: 420px;',
      '  box-shadow: 0 8px 32px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.06); }',
      '.menu.hidden { display: none; }',
      '.menu button { all: unset; display: block; width: 100%; box-sizing: border-box;',
      '  cursor: pointer; padding: 8px 10px; border-radius: 8px; color: #e9edef; }',
      '.menu button:hover:not([disabled]) { background: #202c33; }',
      '.menu button[disabled] { opacity: .45; cursor: not-allowed; }',
      '.menu button[disabled] small { color: #8696a0; }',
      '.menu button small { display: block; color: #8696a0; font-size: 11px; margin-top: 2px; }',
      '.menu hr { border: none; border-top: 1px solid rgba(255,255,255,.08); margin: 6px 4px; }'
    ].join('\n');
  }

  return { show: show, hide: hide, update: update, reapplyPosition: reapplyPosition };
});
