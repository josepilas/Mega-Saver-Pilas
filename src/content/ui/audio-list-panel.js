/**
 * MegaSaverPilas — AudioListPanel (v0.2.1)
 * ------------------------------------------
 * Painel "Lista de áudios da conversa": caminho de seleção GARANTIDO.
 *
 * Motivação: se o WhatsApp Web mudar o DOM a ponto de as caixinhas não
 * aparecerem, o usuário ainda consegue selecionar áudios por aqui — a lista
 * vem do índice do bridge (wa-js lê os stores internos), não do DOM. Bônus:
 * permite selecionar áudios que não estão renderizados (virtualização da
 * lista de mensagens).
 *
 *   ┌ Lista de áudios — Conversa ────────┐
 *   │ ☑ 12/09 14:32 · 0:47 · Eu          │
 *   │ ☐ 12/09 15:01 · 1:12 · +55 11 9…   │
 *   │ …                                  │
 *   │ [Atualizar] [Marcar todos]         │
 *   │ [Selecionar 12 áudios]  [Fechar]   │
 *   └────────────────────────────────────┘
 */
MSP.register('ui/audio-list-panel', function (M) {
  'use strict';

  var selection = M.require('core/selection-manager');
  var audioIndex = M.require('core/audio-index');
  var logger = M.require('diagnostics/logger');

  var host = null;
  var shadow = null;
  var els = {};

  function fmtTime(ts) {
    if (!ts) return '--:--';
    try {
      var d = new Date(ts * 1000);
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' +
        p(d.getHours()) + ':' + p(d.getMinutes());
    } catch (e) {
      return '--:--';
    }
  }

  function fmtDuration(sec) {
    if (sec == null || !isFinite(sec)) return '';
    var s = Math.round(sec);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function senderLabel(item) {
    if (item.fromMe) return 'Eu';
    if (item.participant) {
      var m = String(item.participant).match(/^(\d+)@/);
      if (m) return '+' + m[1];
    }
    var c = item.chatId && String(item.chatId).match(/^(\d+)@/);
    return c ? '+' + c[1] : 'contato';
  }

  function ensure() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'msp-audiolist-host';
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: 'closed' });

    var style = document.createElement('style');
    style.textContent = css();
    shadow.appendChild(style);

    var root = document.createElement('div');
    root.className = 'panel';
    root.innerHTML = [
      '<div class="head">',
      '  <span class="title">Lista de áudios</span>',
      '  <span class="chat"></span>',
      '  <button class="iconbtn refresh" title="Atualizar lista">⟳</button>',
      '  <button class="iconbtn close" title="Fechar">×</button>',
      '</div>',
      '<div class="status"></div>',
      '<div class="list"></div>',
      '<div class="foot">',
      '  <button class="btn ghost checkall">Marcar todos</button>',
      '  <button class="btn ghost uncheckall">Limpar marcas</button>',
      '  <button class="btn primary apply">Selecionar</button>',
      '</div>'
    ].join('');
    shadow.appendChild(root);

    els = {
      root: root,
      chat: root.querySelector('.chat'),
      status: root.querySelector('.status'),
      list: root.querySelector('.list'),
      apply: root.querySelector('.apply'),
      refresh: root.querySelector('.refresh')
    };

    root.querySelector('.close').addEventListener('click', close);
    els.refresh.addEventListener('click', function () {
      els.refresh.classList.add('spin');
      audioIndex.refresh().then(function () {
        els.refresh.classList.remove('spin');
        render();
      }).catch(function () {
        els.refresh.classList.remove('spin');
        render();
      });
    });
    root.querySelector('.checkall').addEventListener('click', function () {
      els.list.querySelectorAll('input[type="checkbox"]').forEach(function (c) { c.checked = true; });
      updateApply();
    });
    root.querySelector('.uncheckall').addEventListener('click', function () {
      els.list.querySelectorAll('input[type="checkbox"]').forEach(function (c) { c.checked = false; });
      updateApply();
    });
    els.apply.addEventListener('click', applySelection);
  }

  function applySelection() {
    var ids = [];
    els.list.querySelectorAll('input[type="checkbox"]').forEach(function (c) {
      if (c.checked && c.getAttribute('data-id')) ids.push(c.getAttribute('data-id'));
    });
    if (!ids.length) {
      M.require('ui/notifications').warn('Marque pelo menos um áudio na lista.');
      return;
    }
    selection.addAll(ids);
    M.require('ui/selection-ui').refresh();
    M.require('ui/floating-toolbar').update();
    M.require('ui/notifications').info(
      ids.length + (ids.length === 1 ? ' áudio selecionado' : ' áudios selecionados') +
      ' — use a barra flutuante para exportar.');
    close();
  }

  function updateApply() {
    var n = 0;
    els.list.querySelectorAll('input[type="checkbox"]').forEach(function (c) {
      if (c.checked) n++;
    });
    els.apply.textContent = n
      ? 'Selecionar ' + n + (n === 1 ? ' áudio' : ' áudios')
      : 'Selecionar';
    els.apply.classList.toggle('disabled', !n);
  }

  /** Constrói a lista a exibir: índice do bridge, ou fallback DOM visível. */
  function buildItems() {
    var items = audioIndex.getAll();
    if (items.length) {
      return { items: items, source: 'bridge' };
    }
    // fallback: áudios detectáveis no DOM (caixinhas podem estar funcionando)
    var selectionUi = M.require('ui/selection-ui');
    var ids = selectionUi.visibleAudioIds().filter(function (id) {
      return !audioIndex.isAudio(id);
    });
    var domItems = ids.map(function (id) {
      var meta = audioIndex.getFor(id); // null aqui
      return {
        id: id,
        type: 'ptt',
        timestamp: null,
        duration: null,
        fromMe: String(id).indexOf('true_') === 0,
        participant: null,
        chatId: null
      };
    });
    return { items: domItems, source: domItems.length ? 'dom' : 'empty' };
  }

  function render() {
    ensure();
    var built = buildItems();
    var st = audioIndex.getStatus();

    els.chat.textContent = audioIndex.getChatName() || '';

    if (built.source === 'empty') {
      els.status.textContent = st.error === 'no_active_chat'
        ? 'Nenhuma conversa aberta. Abra uma conversa e clique em ⟳.'
        : (st.error
          ? 'wa-js indisponível (' + st.error + ') e nenhum áudio detectado no DOM. Tente ⟳ ou envie os logs ao suporte.'
          : 'Nenhum áudio encontrado ainda. Role a conversa até os áudios e clique em ⟳.');
      els.status.className = 'status warn';
    } else {
      els.status.textContent = built.source === 'bridge'
        ? built.items.length + ' áudios na conversa (fonte: wa-js ✓)'
        : built.items.length + ' áudios visíveis no DOM (wa-js indisponível)';
      els.status.className = 'status ok';
    }

    els.list.innerHTML = '';
    built.items.forEach(function (item) {
      var row = document.createElement('label');
      row.className = 'row';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.setAttribute('data-id', item.id);
      cb.checked = selection.isSelected(item.id);
      row.appendChild(cb);

      var info = document.createElement('span');
      info.className = 'info';
      info.textContent =
        fmtTime(item.timestamp) +
        (item.duration != null ? ' · ' + fmtDuration(item.duration) : '') +
        ' · ' + senderLabel(item) +
        (item.filename ? ' · ' + item.filename : '');
      row.appendChild(info);

      cb.addEventListener('change', updateApply);
      els.list.appendChild(row);
    });

    updateApply();
    els.root.classList.add('visible');
  }

  function open() {
    ensure();
    els.root.classList.add('visible');
    render();
    // atualiza o índice em paralelo (a render usa o que já existe)
    audioIndex.refresh().then(function () {
      render();
    }).catch(function () { /* render já mostrou o estado */ });
    logger.info('audio-list', 'painel de lista de áudios aberto');
  }

  function close() {
    if (els.root) els.root.classList.remove('visible');
  }

  function isOpen() {
    return !!(els.root && els.root.classList.contains('visible'));
  }

  /** Diagnóstico/testes: estado da renderização sem expor o shadow DOM. */
  function getRenderInfo() {
    if (!els.list) return { open: false, rows: 0, checked: 0 };
    var checked = 0;
    var boxes = els.list.querySelectorAll('input[type="checkbox"]');
    boxes.forEach(function (c) { if (c.checked) checked++; });
    var built = buildItems();
    return {
      open: isOpen(),
      rows: boxes.length,
      checked: checked,
      source: built.source,
      applyLabel: els.apply ? els.apply.textContent : null
    };
  }

  /* ---------------- estilos ---------------- */

  function css() {
    return [
      ':host { all: initial; }',
      '.panel { position: fixed; right: 16px; top: 72px; bottom: 90px; width: 340px;',
      '  z-index: 2147483100; display: none; flex-direction: column;',
      '  background: #0b141a; color: #e9edef; border-radius: 14px;',
      '  box-shadow: 0 12px 40px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.07);',
      '  font: 13px/1.45 system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;',
      '  overflow: hidden; }',
      '.panel.visible { display: flex; }',
      '.head { display: flex; align-items: center; gap: 8px; padding: 12px 14px 8px;',
      '  border-bottom: 1px solid rgba(255,255,255,.08); }',
      '.title { font-weight: 700; }',
      '.chat { color: #8696a0; font-size: 12px; margin-left: 2px;',
      '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 120px; }',
      '.iconbtn { all: unset; cursor: pointer; color: #8696a0; font-size: 16px;',
      '  padding: 2px 6px; border-radius: 6px; }',
      '.iconbtn:hover { color: #e9edef; background: #202c33; }',
      '.iconbtn.close { margin-left: auto; }',
      '.iconbtn.refresh.spin { display: inline-block; animation: spin 1s linear infinite; }',
      '@keyframes spin { to { transform: rotate(360deg); } }',
      '.status { padding: 8px 14px; font-size: 12px; color: #8696a0;',
      '  border-bottom: 1px solid rgba(255,255,255,.06); }',
      '.status.ok { color: #25d366; }',
      '.status.warn { color: #f0b132; }',
      '.list { flex: 1; overflow-y: auto; padding: 6px 8px; }',
      '.row { display: flex; align-items: center; gap: 10px; padding: 8px 8px;',
      '  border-radius: 8px; cursor: pointer; }',
      '.row:hover { background: #202c33; }',
      '.row input[type="checkbox"] { accent-color: #25d366; width: 15px; height: 15px;',
      '  cursor: pointer; flex: none; }',
      '.row .info { color: #e9edef; }',
      '.foot { display: flex; gap: 8px; padding: 10px 12px;',
      '  border-top: 1px solid rgba(255,255,255,.08); }',
      '.btn { all: unset; cursor: pointer; text-align: center; padding: 8px 10px;',
      '  border-radius: 8px; font-weight: 600; font-size: 12.5px; }',
      '.btn.primary { flex: 1.4; background: #00a884; color: #06281c; }',
      '.btn.primary:hover { background: #25d366; }',
      '.btn.primary.disabled { opacity: .45; }',
      '.btn.ghost { background: #202c33; color: #e9edef; flex: 1; font-weight: 500; }',
      '.btn.ghost:hover { background: #2a3942; }'
    ].join('\n');
  }

  return { open: open, close: close, isOpen: isOpen, getRenderInfo: getRenderInfo };
});
