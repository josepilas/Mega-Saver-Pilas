/**
 * MegaSaverPilas — popup de configurações (v0.3.0)
 * -------------------------------------------------
 * Lê/escreve chrome.storage.local (mesma chave do content script) e consulta
 * o status do content script na aba ativa.
 *
 * v0.3.0: novas opções — retângulo de seleção, tipos com caixinha, formato
 * de vídeo (original/MP4/WEBM), destino (computador/Gofile/ambos) e
 * download direto de item único.
 */

import { PROTOCOL } from '../shared/protocol-es.js';

const STORAGE_KEY = 'msp:settings';

const DEFAULTS = {
  preset: 'complete',
  order: 'chronological',
  files: {
    template: '{seq}_{sender}_{date}_{time}',
    digits: 3,
    dateFormat: 'YYYY-MM-DD',
    timeFormat: 'HH-mm-ss',
    singleDirect: true
  },
  audio: { bitrate: 192, silenceMs: 500, normalize: false },
  video: { format: 'original', combineInFull: false },
  selection: {
    types: { audio: true, video: true, image: true, document: true },
    marquee: false
  },
  export: { destination: 'local' },
  zip: { includeOriginal: false, includeCsv: true, includeJson: true, includeHashes: true, includeReadme: true },
  metadata: {
    author: 'Eu', includeAuthor: true, includeContact: true,
    includeChat: true, includeDatetime: true, includeMessageId: true
  }
};

let settings = null;

/* ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);

function deepMerge(base, overlay) {
  const out = JSON.parse(JSON.stringify(base));
  (function walk(target, patch) {
    Object.keys(patch || {}).forEach((key) => {
      const value = patch[key];
      if (value && typeof value === 'object' && !Array.isArray(value) &&
          target[key] && typeof target[key] === 'object') {
        walk(target[key], value);
      } else {
        target[key] = value;
      }
    });
  })(out, overlay || {});
  return out;
}

async function loadSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  settings = deepMerge(DEFAULTS, data && data[STORAGE_KEY]);
  render();
}

async function saveSettings(patch) {
  const stored = deepMerge(DEFAULTS, settings);
  (function walk(target, p) {
    Object.keys(p || {}).forEach((key) => {
      const value = p[key];
      if (value && typeof value === 'object' && !Array.isArray(value) &&
          target[key] && typeof target[key] === 'object') {
        walk(target[key], value);
      } else {
        target[key] = value;
      }
    });
  })(stored, patch);
  settings = stored;
  const obj = {};
  obj[STORAGE_KEY] = stored;
  await chrome.storage.local.set(obj);
  render();
}

/* ------------------------------------------------------------------ */

function render() {
  $('version').textContent = PROTOCOL.EXT_VERSION;
  $('preset').value = settings.preset;
  $('order').value = settings.order;
  $('destination').value = settings.export.destination;
  $('single-direct').checked = !!settings.files.singleDirect;
  $('marquee').checked = !!settings.selection.marquee;
  $('type-audio').checked = settings.selection.types.audio !== false;
  $('type-video').checked = settings.selection.types.video !== false;
  $('type-image').checked = settings.selection.types.image !== false;
  $('type-document').checked = settings.selection.types.document !== false;
  $('video-format').value = settings.video.format;
  $('video-combine-full').checked = !!settings.video.combineInFull;
  $('bitrate').value = String(settings.audio.bitrate);
  $('silence').value = String(settings.audio.silenceMs);
  $('normalize').checked = !!settings.audio.normalize;
  $('template').value = settings.files.template;
  $('digits').value = String(settings.files.digits);
  $('date-format').value = settings.files.dateFormat;
  $('time-format').value = settings.files.timeFormat;
  $('zip-original').checked = !!settings.zip.includeOriginal;
  $('zip-csv').checked = !!settings.zip.includeCsv;
  $('zip-json').checked = !!settings.zip.includeJson;
  $('zip-hashes').checked = !!settings.zip.includeHashes;
  $('zip-readme').checked = !!settings.zip.includeReadme;
  $('author').value = settings.metadata.author;
  $('meta-author').checked = !!settings.metadata.includeAuthor;
  $('meta-contact').checked = !!settings.metadata.includeContact;
  $('meta-chat').checked = !!settings.metadata.includeChat;
  $('meta-datetime').checked = !!settings.metadata.includeDatetime;
  $('meta-messageid').checked = !!settings.metadata.includeMessageId;
  renderPreview();
}

function renderPreview() {
  const fake = {
    timestamp: Math.floor(Date.now() / 1000),
    senderName: 'Marcos Patrick',
    chatName: 'Conversa',
    type: 'ptt',
    messageId: '3EB0A1B2',
    duration: 47
  };
  let name = settings.files.template
    .replace('{seq}', String(1).padStart(parseInt(settings.files.digits, 10) || 3, '0'))
    .replace('{sender}', fake.senderName)
    .replace('{chat}', fake.chatName)
    .replace('{date}', '2026-09-12')
    .replace('{time}', '14-32-18')
    .replace('{datetime}', '2026-09-12_14-32-18')
    .replace('{type}', fake.type)
    .replace('{message_id}', fake.messageId)
    .replace('{duration}', '00-47');
  name = name.replace(/_{2,}/g, '_').replace(/^_+|_+$/g, '');
  $('name-preview').textContent = name + '.mp3';
}

/* ------------------------------------------------------------------ */

async function refreshStatus() {
  const badge = $('compat-badge');
  const detail = $('compat-detail');
  badge.className = 'badge unknown';
  badge.textContent = '…';
  detail.textContent = 'Consultando o WhatsApp Web…';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || !tab.url || !tab.url.startsWith('https://web.whatsapp.com/')) {
      badge.className = 'badge error';
      badge.textContent = 'off';
      detail.textContent = 'Abra o WhatsApp Web (web.whatsapp.com) para usar o MegaSaverPilas.';
      return;
    }
    const status = await chrome.tabs.sendMessage(tab.id, { type: PROTOCOL.CTX_GET_STATUS });
    if (!status || !status.ok) throw new Error('sem resposta');

    const c = status.compat || {};
    if (c.state === 'ok') {
      badge.className = 'badge ok';
      badge.textContent = '✓ compatível';
      const vp = status.videoPipeline || {};
          const idx = status.mediaIndex || {};
      detail.textContent = 'Adapter: ' + (c.adapter || '?') +
        (c.waVersion ? ' · WhatsApp ' + c.waVersion : '') +
        ' · ' + (status.selection ? status.selection.count : 0) + ' selecionado(s)' +
        (idx.count ? ' · ' + idx.count + ' mídias indexadas' : '') +
        (vp.mp4 ? ' · vídeo: MP4+WEBM' : (vp.webm ? ' · vídeo: WEBM' : ''));
    } else if (c.state === 'degraded') {
      badge.className = 'badge degraded';
      badge.textContent = '⚠ compat.';
      detail.textContent = c.message || 'O WhatsApp Web mudou — modo de compatibilidade ativado.';
    } else {
      badge.className = 'badge error';
      badge.textContent = '✗';
      detail.textContent = c.message || 'WhatsApp não detectado. Recarregue a página do WhatsApp Web.';
    }
  } catch (e) {
    badge.className = 'badge error';
    badge.textContent = '✗';
    detail.textContent = 'Content script não respondeu — recarregue a página do WhatsApp Web (F5).';
  }
}

/* ------------------------------------------------------------------ */

function bindEvents() {
  $('preset').addEventListener('change', (e) => saveSettings({ preset: e.target.value }));
  $('order').addEventListener('change', (e) => saveSettings({ order: e.target.value }));
  $('destination').addEventListener('change', (e) => saveSettings({ export: { destination: e.target.value } }));
  $('single-direct').addEventListener('change', (e) => saveSettings({ files: { singleDirect: e.target.checked } }));
  $('marquee').addEventListener('change', (e) => saveSettings({ selection: { marquee: e.target.checked } }));
  $('type-audio').addEventListener('change', (e) => saveSettings({ selection: { types: { audio: e.target.checked } } }));
  $('type-video').addEventListener('change', (e) => saveSettings({ selection: { types: { video: e.target.checked } } }));
  $('type-image').addEventListener('change', (e) => saveSettings({ selection: { types: { image: e.target.checked } } }));
  $('type-document').addEventListener('change', (e) => saveSettings({ selection: { types: { document: e.target.checked } } }));
  $('video-format').addEventListener('change', (e) => saveSettings({ video: { format: e.target.value } }));
  $('video-combine-full').addEventListener('change', (e) => saveSettings({ video: { combineInFull: e.target.checked } }));
  $('bitrate').addEventListener('change', (e) => saveSettings({ audio: { bitrate: parseInt(e.target.value, 10) } }));
  $('silence').addEventListener('change', (e) => saveSettings({ audio: { silenceMs: parseInt(e.target.value, 10) } }));
  $('normalize').addEventListener('change', (e) => saveSettings({ audio: { normalize: e.target.checked } }));
  $('template').addEventListener('change', (e) => saveSettings({ files: { template: e.target.value || '{seq}_{sender}_{date}_{time}' } }));
  $('digits').addEventListener('change', (e) => saveSettings({ files: { digits: parseInt(e.target.value, 10) } }));
  $('date-format').addEventListener('change', (e) => saveSettings({ files: { dateFormat: e.target.value } }));
  $('time-format').addEventListener('change', (e) => saveSettings({ files: { timeFormat: e.target.value } }));
  $('zip-original').addEventListener('change', (e) => saveSettings({ zip: { includeOriginal: e.target.checked } }));
  $('zip-csv').addEventListener('change', (e) => saveSettings({ zip: { includeCsv: e.target.checked } }));
  $('zip-json').addEventListener('change', (e) => saveSettings({ zip: { includeJson: e.target.checked } }));
  $('zip-hashes').addEventListener('change', (e) => saveSettings({ zip: { includeHashes: e.target.checked } }));
  $('zip-readme').addEventListener('change', (e) => saveSettings({ zip: { includeReadme: e.target.checked } }));
  $('author').addEventListener('change', (e) => saveSettings({ metadata: { author: e.target.value || 'Eu' } }));
  $('meta-author').addEventListener('change', (e) => saveSettings({ metadata: { includeAuthor: e.target.checked } }));
  $('meta-contact').addEventListener('change', (e) => saveSettings({ metadata: { includeContact: e.target.checked } }));
  $('meta-chat').addEventListener('change', (e) => saveSettings({ metadata: { includeChat: e.target.checked } }));
  $('meta-datetime').addEventListener('change', (e) => saveSettings({ metadata: { includeDatetime: e.target.checked } }));
  $('meta-messageid').addEventListener('change', (e) => saveSettings({ metadata: { includeMessageId: e.target.checked } }));

  $('btn-refresh').addEventListener('click', refreshStatus);
  $('btn-test').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: PROTOCOL.SW_OPEN_PAGE, path: 'src/ui/test-harness.html' });
  });
  $('btn-log').addEventListener('click', exportLog);
  $('btn-reset').addEventListener('click', async () => {
    await chrome.storage.local.remove(STORAGE_KEY);
    settings = JSON.parse(JSON.stringify(DEFAULTS));
    render();
  });
}

async function exportLog() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) throw new Error('aba inválida');
    const status = await chrome.tabs.sendMessage(tab.id, { type: PROTOCOL.CTX_GET_STATUS });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const text = status && status.ok
      ? buildReport(status)
      : 'MegaSaverPilas Diagnostics\n\nContent script não respondeu na aba ativa.\n';
    await chrome.runtime.sendMessage({
      type: PROTOCOL.SW_SAVE_LOG,
      text,
      filename: 'MegaSaverPilas_log_' + stamp + '.txt'
    });
  } catch (e) {
    console.warn('[MegaSaverPilas] export log falhou', e);
  }
}

function buildReport(status) {
  const c = status.compat || {};
  return [
    'MegaSaverPilas Diagnostics — ' + new Date().toISOString(),
    '='.repeat(60),
    'versão da extensão: ' + (status.version || '?'),
    'estado de compatibilidade: ' + (c.state || '?') + ' (adapter: ' + (c.adapter || '?') + ')',
    'mensagem: ' + (c.message || ''),
    'versão do WhatsApp detectada: ' + (c.waVersion || '?'),
    'funções wa-js: ' + JSON.stringify(c.functions || {}),
    'índice de mídias: ' + JSON.stringify(status.mediaIndex || {}),
    'pipeline de vídeo: ' + JSON.stringify(status.videoPipeline || {}),
    'seleção atual: ' + JSON.stringify(status.selection || {}),
    'módulos carregados: ' + (status.modules || 0),
    '='.repeat(60),
    '(Logs detalhados por categoria ficam no console da página do WhatsApp Web:',
    ' execute window.__MSP_DEBUG__.log no console para o log completo.)',
    ''
  ].join('\n');
}

/* ------------------------------------------------------------------ */

loadSettings().then(() => {
  bindEvents();
  refreshStatus();
});
