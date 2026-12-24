/**
 * MegaSaverPilas — MediaListPanel (v0.3.0 — evolução do AudioListPanel)
 * -----------------------------------------------------------------------
 * Painel "Lista de mídias da conversa": caminho de seleção GARANTIDO para
 * TODOS os tipos (áudios, vídeos, imagens, figurinhas e documentos).
 *
 *   ┌ Lista de mídias — Conversa ─────────────┐
 *   │ [Tudo] [Áudios] [Vídeos] [Imagens] [Docs]│
 *   │ ☑ ♪ 12/09 14:32 · 0:47 · Eu             │
 *   │ ▾ ▦ Lote · 3 mídias · 12/09 15:01       │
 *   │     ☐ ▶ vídeo 1 · 0:12                  │
 *   │     ☑ ▶ vídeo 2 · 0:08                  │
 *   │ ☐ ▣ relatorio.pdf · 2,3 MB              │
 *   │ [Atualizar] [Marcar todos] [Selecionar] │
 *   └──────────────────────────────────────────┘
 *
 * Lotes (álbuns): 2+ fotos/vídeos enviados juntos aparecem agrupados — o
 * checkbox do grupo marca TUDO; "▾" expande para escolher uma a uma.
 */
MSP.register('ui/media-list-panel', function (M) {
  'use strict';

  var selection = M.require('core/selection-manager');
  var mediaIndex = M.require('core/media-index');
  var logger = M.require('diagnostics/logger');

  var host = null;
  var shadow = null;
  var els = {};
  var filter = 'all';      // 'all' | 'audio' | 'video' | 'image' | 'document'
  var expanded = {};       // batchId -> true

  var ICONS = {
    audio: '<svg viewBox="0 0 16 16" width="14" height="14"><path fill="currentColor" d="M8 1a1 1 0 0 0-1 1v7.3A2.5 2.5 0 1 0 9 11.5V4.2c.5.2 1 .6 1.5 1.2a.7.7 0 1 0 1-.9C10.4 3.2 9.3 2.5 8 1Z"/></svg>',
    video: '<svg viewBox="0 0 16 16" width="14" height="14"><path fill="currentColor" d="M2.5 3A1.5 1.5 0 0 0 1 4.5v7A1.5 1.5 0 0 0 2.5 13h7a1.5 1.5 0 0 0 1.5-1.5v-2l3.2 2.4a.5.5 0 0 0 .8-.4V4.5a.5.5 0 0 0-.8-.4L11 6.5v-2A1.5 1.5 0 0 0 9.5 3h-7Z"/></svg>',
    image: '<svg viewBox="0 0 16 16" width="14" height="14"><path fill="currentColor" d="M2 3h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm1.2 8.6h9.6L10.4 8l-2 2.6-1.6-1.8-3.6 2.8ZM5.5 7.2a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z"/></svg>',
    document: '<svg viewBox="0 0 16 16" width="14" height="14"><path fill="currentColor" d="M4 1a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5L9.5 1H4Zm5 1.5L11.5 5H9V2.5ZM5.5 8h5v1h-5V8Zm0 2.5h5v1h-5v-1Z"/></svg>',
    batch: '<svg viewBox="0 0 16 16" width="14" height="14"><path fill="currentColor" d="M2 2h4.5v4.5H2V2Zm7.5 0H14v4.5H9.5V2ZM2 9.5h4.5V14H2V9.5Zm7.5 0H14V14H9.5V9.5Z"/></svg>'
  };

  var TYPE_LABELS = {
    ptt: 'áudio', audio: 'áudio', video: 'vídeo',
    image: 'imagem', sticker: 'figurinha', document: 'documento'
  };

  /* ---------------- formatação ---------------- */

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

  function fmtSize(bytes) {
    if (!bytes || !isFinite(bytes)) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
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

  function iconFor(item) {
    var cat = mediaIndex.categoryOf(item.type);
    if (item.batchId != null) return ICONS.batch;
    return ICONS[cat] || ICONS.document;
  }

  /* ---------------- construção ---------------- */

  function ensure() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'msp-medialist-host';
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: 'closed' });

    var style = document.createElement('style');
    style.textContent = css();
    shadow.appendChild(style);

    var root = document.createElement('div');
    root.className = 'panel';
    root.innerHTML = [
      '<div class="head">',
      '  <span class="title">Lista de mídias</span>',
      '  <span class="chat"></span>',
      '  <button class="iconbtn refresh" title="Atualizar lista">⟳</button>',
      '  <button class="iconbtn close" title="Fechar">×</button>',
      '</div>',
      '<div class="filters"></div>',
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
      filters: root.querySelector('.filters'),
      status: root.querySelector('.status'),
      list: root.querySelector('.list'),
      apply: root.querySelector('.apply'),
      refresh: root.querySelector('.refresh')
    };

    root.querySelector('.close').addEventListener('click', close);
    els.refresh.addEventListener('click', function () {
      els.refresh.classList.add('spin');
      mediaIndex.refresh().then(function () {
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

    buildFilters();
  }

  /* ---------------- filtros ---------------- */

  var FILTERS = [
    { id: 'all', label: 'Tudo' },
    { id: 'audio', label: 'Áudios' },
    { id: 'video', label: 'Vídeos' },
    { id: 'image', label: 'Imagens' },
    { id: 'document', label: 'Docs' }
  ];

  function buildFilters() {
    els.filters.innerHTML = '';
    FILTERS.forEach(function (f) {
      var b = document.createElement('button');
      b.className = 'chip' + (filter === f.id ? ' on' : '');
      b.textContent = f.label;
      b.setAttribute('data-filter', f.id);
      b.addEventListener('click', function () {
        filter = f.id;
        buildFilters();
        renderList();
        updateApply();
      });
      els.filters.appendChild(b);
    });
  }

  function itemPassesFilter(item) {
    if (filter === 'all') return true;
    return mediaIndex.categoryOf(item.type) === filter;
  }

  /* ---------------- dados ---------------- */

  /** Constrói a lista a exibir: índice do bridge, ou fallback DOM visível. */
  function buildItems() {
    var items = mediaIndex.getAll();
    if (items.length) {
      return { items: items, source: 'bridge' };
    }
    // fallback: mídias detectáveis no DOM (modo degradado — só áudios)
    var selectionUi = M.require('ui/selection-ui');
    var ids = selectionUi.visibleMediaIds().filter(function (id) {
      return !mediaIndex.isMedia(id);
    });
    var domItems = ids.map(function (id) {
      return {
        id: id,
        type: 'ptt',
        timestamp: null,
        duration: null,
        size: null,
        fromMe: String(id).indexOf('true_') === 0,
        participant: null,
        chatId: null,
        batchId: null
      };
    });
    return { items: domItems, source: domItems.length ? 'dom' : 'empty' };
  }

  /* ---------------- render ---------------- */

  function render() {
    ensure();
    var built = buildItems();
    var st = mediaIndex.getStatus();

    els.chat.textContent = mediaIndex.getChatName() || '';

    if (built.source === 'empty') {
      els.status.textContent = st.error === 'no_active_chat'
        ? 'Nenhuma conversa aberta. Abra uma conversa e clique em ⟳.'
        : (st.error
          ? 'wa-js indisponível (' + st.error + ') e nenhuma mídia detectada no DOM. Tente ⟳ ou envie os logs ao suporte.'
          : 'Nenhuma mídia encontrada ainda. Role a conversa até as mídias e clique em ⟳.');
      els.status.className = 'status warn';
    } else {
      var nAll = built.items.length;
      els.status.textContent = built.source === 'bridge'
        ? nAll + ' mídias na conversa (fonte: wa-js ✓)' +
          (st.batches ? ' · ' + st.batches + ' lote(s)' : '')
        : nAll + ' mídias visíveis no DOM (wa-js indisponível)';
      els.status.className = 'status ok';
    }

    renderList();
    updateApply();
    els.root.classList.add('visible');
  }

  function renderList() {
    var built = buildItems();
    els.list.innerHTML = '';

    // agrupa por lote preservando a ordem cronológica. Com filtro ativo,
    // um lote só aparece agrupado se 2+ itens passarem no filtro; senão o
    // item que passou aparece como linha individual.
    var seenBatch = {};
    var nodes = [];
    built.items.forEach(function (item) {
      if (item.batchId) {
        if (seenBatch[item.batchId]) return;
        seenBatch[item.batchId] = true;
        var batchItems = mediaIndex.getBatchItems(item.batchId).filter(itemPassesFilter);
        if (batchItems.length >= 2) {
          nodes.push({ kind: 'batch', batchId: item.batchId, first: item, items: batchItems });
        } else if (batchItems.length === 1) {
          nodes.push({ kind: 'item', item: batchItems[0] });
        }
        return;
      }
      if (!itemPassesFilter(item)) return;
      nodes.push({ kind: 'item', item: item });
    });

    nodes.forEach(function (node) {
      if (node.kind === 'batch') {
        els.list.appendChild(batchRow(node));
      } else {
        els.list.appendChild(itemRow(node.item));
      }
    });

    if (!els.list.children.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'Nada neste filtro.';
      els.list.appendChild(empty);
    }
  }

  /** Linha de lote (álbum): checkbox do grupo + expansor. */
  function batchRow(node) {
    var wrap = document.createElement('div');
    wrap.className = 'batch';
    wrap.setAttribute('data-batch', node.batchId);

    var head = document.createElement('div');
    head.className = 'batch-head';

    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.setAttribute('data-batch-check', node.batchId);
    cb.checked = node.items.every(function (it) { return selection.isSelected(it.id); });
    cb.addEventListener('change', function () {
      var items = mediaIndex.getBatchItems(node.batchId);
      var ids = items.map(function (it) { return it.id; });
      if (cb.checked) selection.addAll(ids);
      else ids.forEach(function (id) { selection.remove(id); });
      // atualiza os filhos renderizados
      wrap.querySelectorAll('input[type="checkbox"][data-id]').forEach(function (c) {
        c.checked = cb.checked;
      });
      updateApply();
    });
    head.appendChild(cb);

    var icon = document.createElement('span');
    icon.className = 'ic';
    icon.innerHTML = ICONS.batch;
    head.appendChild(icon);

    var label = document.createElement('span');
    label.className = 'info';
    label.textContent = 'Lote (álbum) · ' + node.items.length + ' mídias · ' +
      fmtTime(node.first.timestamp) + ' · ' + senderLabel(node.first);
    head.appendChild(label);

    var expander = document.createElement('button');
    expander.className = 'expander' + (expanded[node.batchId] ? ' open' : '');
    expander.textContent = expanded[node.batchId] ? '▾' : '▸';
    expander.title = 'Escolher uma a uma';
    expander.addEventListener('click', function () {
      expanded[node.batchId] = !expanded[node.batchId];
      renderList();
      updateApply();
    });
    head.appendChild(expander);

    wrap.appendChild(head);

    if (expanded[node.batchId]) {
      var kids = document.createElement('div');
      kids.className = 'batch-kids';
      node.items.forEach(function (it) {
        kids.appendChild(itemRow(it, true));
      });
      wrap.appendChild(kids);
    }
    return wrap;
  }

  /** Linha de mídia individual. */
  function itemRow(item, insideBatch) {
    var row = document.createElement('label');
    row.className = 'row' + (insideBatch ? ' child' : '');
    row.setAttribute('data-type', mediaIndex.categoryOf(item.type) || '');

    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.setAttribute('data-id', item.id);
    cb.checked = selection.isSelected(item.id);
    row.appendChild(cb);

    var icon = document.createElement('span');
    icon.className = 'ic t-' + (mediaIndex.categoryOf(item.type) || 'document');
    icon.innerHTML = iconFor(item);
    row.appendChild(icon);

    var info = document.createElement('span');
    info.className = 'info';
    var parts = [];
    if (!insideBatch) parts.push(fmtTime(item.timestamp));
    if (item.duration != null) parts.push(fmtDuration(item.duration));
    if (item.size) parts.push(fmtSize(item.size));
    if (!insideBatch) parts.push(senderLabel(item));
    if (item.filename) parts.push(item.filename);
    if (!parts.length) parts.push(TYPE_LABELS[item.type] || 'mídia');
    info.textContent = parts.join(' · ');
    info.title = (TYPE_LABELS[item.type] || item.type) + (item.filename ? ' · ' + item.filename : '');
    row.appendChild(info);

    cb.addEventListener('change', function () {
      // mudança individual dentro de lote: atualiza o check do grupo
      if (insideBatch) {
        var wrap = row.closest('.batch');
        if (wrap) {
          var ids = mediaIndex.getBatchItems(item.batchId).map(function (it) { return it.id; });
          var all = ids.every(function (id) { return selection.isSelected(id); });
          var bc = wrap.querySelector('input[data-batch-check]');
          var othersChecked = Array.prototype.slice.call(
            wrap.querySelectorAll('input[type="checkbox"][data-id]'))
            .filter(function (c) { return c.getAttribute('data-id') !== item.id; })
            .every(function (c) { return c.checked; });
          if (bc) bc.checked = cb.checked && othersChecked;
        }
      }
      updateApply();
    });

    row.addEventListener('click', function (e) {
      if (e.target === cb) return; // change já tratou
    });

    return row;
  }

  function applySelection() {
    var ids = [];
    els.list.querySelectorAll('input[type="checkbox"]').forEach(function (c) {
      if (c.checked) {
        var id = c.getAttribute('data-id');
        if (id) ids.push(id);
      }
    });
    if (!ids.length) {
      M.require('ui/notifications').warn('Marque pelo menos uma mídia na lista.');
      return;
    }
    selection.addAll(ids);
    M.require('ui/selection-ui').refresh();
    M.require('ui/floating-toolbar').update();
    M.require('ui/notifications').info(
      ids.length + (ids.length === 1 ? ' mídia selecionada' : ' mídias selecionadas') +
      ' — use a barra flutuante para exportar.');
    close();
  }

  function updateApply() {
    var n = 0;
    els.list.querySelectorAll('input[type="checkbox"]').forEach(function (c) {
      if (c.checked) n++;
    });
    els.apply.textContent = n
      ? 'Selecionar ' + n + (n === 1 ? ' item' : ' itens')
      : 'Selecionar';
    els.apply.classList.toggle('disabled', !n);
  }

  function open() {
    ensure();
    els.root.classList.add('visible');
    render();
    // atualiza o índice em paralelo (a render usa o que já existe)
    mediaIndex.refresh().then(function () {
      render();
    }).catch(function () { /* render já mostrou o estado */ });
    logger.info('media-list', 'painel de lista de mídias aberto');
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
      rows: els.list.querySelectorAll('.row').length,
      batches: els.list.querySelectorAll('.batch').length,
      checked: checked,
      source: built.source,
      filter: filter,
      applyLabel: els.apply ? els.apply.textContent : null
    };
  }

  /* ---------------- estilos ---------------- */

  function css() {
    return [
      ':host { all: initial; }',
      '.panel { position: fixed; right: 16px; top: 72px; bottom: 90px; width: 360px;',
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
      '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 110px; }',
      '.iconbtn { all: unset; cursor: pointer; color: #8696a0; font-size: 16px;',
      '  padding: 2px 6px; border-radius: 6px; }',
      '.iconbtn:hover { color: #e9edef; background: #202c33; }',
      '.iconbtn.close { margin-left: auto; }',
      '.iconbtn.refresh.spin { display: inline-block; animation: spin 1s linear infinite; }',
      '@keyframes spin { to { transform: rotate(360deg); } }',
      '.filters { display: flex; gap: 6px; padding: 8px 12px 6px; flex-wrap: wrap;',
      '  border-bottom: 1px solid rgba(255,255,255,.06); }',
      '.chip { all: unset; cursor: pointer; font-size: 11.5px; font-weight: 600;',
      '  padding: 3px 10px; border-radius: 999px; color: #8696a0;',
      '  background: #202c33; }',
      '.chip:hover { color: #e9edef; }',
      '.chip.on { background: rgba(37,211,102,.18); color: #25d366; }',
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
      '.row .ic { flex: none; display: inline-flex; width: 16px; height: 16px;',
      '  align-items: center; justify-content: center; }',
      '.row .ic.t-audio { color: #00a884; }',
      '.row .ic.t-video { color: #f0b132; }',
      '.row .ic.t-image { color: #53bdeb; }',
      '.row .ic.t-document { color: #ff8a80; }',
      '.row .info { color: #e9edef; overflow: hidden; text-overflow: ellipsis;',
      '  white-space: nowrap; }',
      '.batch { margin: 2px 0; }',
      '.batch-head { display: flex; align-items: center; gap: 10px; padding: 8px;',
      '  border-radius: 8px; background: rgba(37,211,102,.06); cursor: default;',
      '  border: 1px solid rgba(37,211,102,.14); }',
      '.batch-head:hover { background: rgba(37,211,102,.1); }',
      '.batch-head input[type="checkbox"] { accent-color: #25d366; width: 15px;',
      '  height: 15px; cursor: pointer; flex: none; }',
      '.batch-head .ic { color: #25d366; flex: none; display: inline-flex;',
      '  width: 16px; height: 16px; }',
      '.batch-head .info { color: #d1d7db; font-weight: 600; flex: 1;',
      '  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.expander { all: unset; cursor: pointer; color: #25d366; font-size: 13px;',
      '  padding: 0 6px; border-radius: 6px; flex: none; }',
      '.expander:hover { background: rgba(37,211,102,.15); }',
      '.batch-kids { margin: 2px 0 2px 22px; border-left: 2px solid rgba(37,211,102,.2);',
      '  padding-left: 4px; }',
      '.row.child { padding: 6px 8px; }',
      '.empty { color: #8696a0; text-align: center; padding: 20px 0; }',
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

  return {
    open: open,
    close: close,
    isOpen: isOpen,
    getRenderInfo: getRenderInfo,
    setFilter: function (f) {
      filter = f;
      if (isOpen()) { buildFilters(); renderList(); updateApply(); }
    },
    toggleBatch: function (batchId, force) {
      if (batchId == null) return;
      expanded[batchId] = force != null ? !!force : !expanded[batchId];
      if (isOpen()) { renderList(); updateApply(); }
    }
  };
});
