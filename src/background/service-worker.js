/**
 * MegaSaverPilas — Service Worker (background — v0.3.0)
 * -------------------------------------------------------
 * Responsável por: menu de contexto, downloads (com diálogo "Salvar como"
 * e fallbacks), envio ao Gofile (fallback), abertura de páginas internas e
 * salvamento de logs.
 *
 * Estratégia de download:
 *   1) blob URL criado no content script (rápido, zero cópias);
 *   2) em caso de falha: transferência em blocos -> offscreen document
 *      recria o Blob no contexto da extensão e gera um blob URL próprio;
 *   3) último recurso: o content script usa um <a download> na página.
 *
 * Gofile (v0.3.0): fallback de envio quando o XHR do content script falha
 * (CORS/rede). O SW busca o blob: do content script (host permission da
 * origem cobre) e reenvia com fetch — host_permissions cobrem *.gofile.io.
 */

import { PROTOCOL } from '../shared/protocol-es.js';

const MENU_ROOT = 'msp-root';
const MENU_ITEMS = [
  { id: 'msp-list', title: 'Selecionar mídias (lista da conversa)', action: PROTOCOL.CTX_SHOW_LIST },
  { id: 'msp-zip', title: 'Salvar selecionados como ZIP', mode: PROTOCOL.MODE_COMPLETE },
  { id: 'msp-quick', title: 'Salvar arquivos (Rápido)', mode: PROTOCOL.MODE_QUICK },
  { id: 'msp-mp3s', title: 'Criar MP3 único (só áudios)', mode: PROTOCOL.MODE_COMBINED },
  { id: 'msp-video', title: 'Criar vídeo único (só vídeos)', mode: PROTOCOL.MODE_COMBINED_VIDEO },
  { id: 'msp-full', title: 'Exportação completa', mode: PROTOCOL.MODE_FULL }
];

/* ------------------------------------------------------------------ *
 * Context menu                                                        *
 * ------------------------------------------------------------------ */

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ROOT,
      title: 'MegaSaverPilas',
      contexts: ['all'],
      documentUrlPatterns: ['https://web.whatsapp.com/*']
    });
    for (const item of MENU_ITEMS) {
      chrome.contextMenus.create({
        id: item.id,
        parentId: MENU_ROOT,
        title: item.title,
        contexts: ['all'],
        documentUrlPatterns: ['https://web.whatsapp.com/*']
      });
    }
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const item = MENU_ITEMS.find((m) => m.id === info.menuItemId);
  if (!item || !tab || !tab.id) return;
  if (item.action) {
    sendToTab(tab.id, { type: item.action });
    return;
  }
  triggerExport(tab.id, item.mode);
});

async function sendToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch (e) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.bundle.js']
      });
      await chrome.tabs.sendMessage(tabId, message);
    } catch (e2) {
      console.warn('[MegaSaverPilas] falha ao enviar comando:', e2);
    }
  }
}

async function triggerExport(tabId, mode) {
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: PROTOCOL.CTX_TRIGGER_EXPORT,
      mode
    });
  } catch (e) {
    // Content script não respondeu (ex.: extensão acabou de ser recarregada).
    // Tenta reinjetar e reenviar.
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.bundle.js']
      });
      await chrome.tabs.sendMessage(tabId, {
        type: PROTOCOL.CTX_TRIGGER_EXPORT,
        mode
      });
    } catch (e2) {
      console.warn('[MegaSaverPilas] falha ao acionar exportação:', e2);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Offscreen document (fallback de Blob)                               *
 * ------------------------------------------------------------------ */

let creatingOffscreen = null;

async function ensureOffscreen() {
  const existing = await chrome.offscreen.hasDocument().catch(() => false);
  if (existing) return;
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }
  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: 'src/background/offscreen.html',
      reasons: ['BLOB'],
      justification: 'Recriar arquivos Blob no contexto da extensão para download com "Salvar como".'
    })
    .catch((e) => console.warn('[MegaSaverPilas] offscreen:', e));
  await creatingOffscreen;
  creatingOffscreen = null;
}

/* ------------------------------------------------------------------ *
 * Download manager                                                    *
 * ------------------------------------------------------------------ */

async function downloadViaChrome(url, filename, saveAs) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      { url, filename, saveAs: !!saveAs, conflictAction: 'uniquify' },
      (downloadId) => {
        const err = chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message));
        } else if (typeof downloadId !== 'number' || downloadId < 0) {
          reject(new Error('download rejeitado'));
        } else {
          resolve(downloadId);
        }
      }
    );
  });
}

/** Estratégia 1: blob URL do content script. */
async function saveFromBlobUrl({ url, filename, saveAs }) {
  return downloadViaChrome(url, filename, saveAs);
}

/** Estratégia 2: blocos -> offscreen -> blob URL da extensão. */
async function saveFromChunks({ filename, saveAs, chunks, mimeType }) {
  await ensureOffscreen();
  const parts = chunks.filter(Boolean);
  const response = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'OFFSCREEN_ASSEMBLE',
    filename,
    mimeType,
    chunks: parts
  });
  if (!response || !response.ok || !response.url) {
    throw new Error((response && response.error) || 'offscreen falhou ao montar o arquivo');
  }
  try {
    return await downloadViaChrome(response.url, filename, saveAs);
  } finally {
    chrome.runtime
      .sendMessage({ target: 'offscreen', type: 'OFFSCREEN_REVOKE', url: response.url })
      .catch(() => {});
  }
}

/* Acúmulo de blocos por token (fallback) */
const chunkJobs = new Map();

function handleChunkMessage(msg) {
  switch (msg.type) {
    case PROTOCOL.SW_SAVE_FILE_BEGIN: {
      const token = 'job-' + Math.random().toString(36).slice(2);
      chunkJobs.set(token, {
        filename: msg.filename,
        saveAs: msg.saveAs !== false,
        mimeType: msg.mimeType || 'application/octet-stream',
        expected: msg.totalChunks || 0,
        chunks: []
      });
      return { ok: true, token };
    }
    case PROTOCOL.SW_SAVE_FILE_CHUNK: {
      const job = chunkJobs.get(msg.token);
      if (!job) return { ok: false, error: 'token desconhecido' };
      job.chunks[msg.index] = msg.data;
      return { ok: true, received: job.chunks.filter(Boolean).length };
    }
    case PROTOCOL.SW_SAVE_FILE_END: {
      const job = chunkJobs.get(msg.token);
      if (!job) return Promise.resolve({ ok: false, error: 'token desconhecido' });
      chunkJobs.delete(msg.token);
      return saveFromChunks(job).then(
        (id) => ({ ok: true, downloadId: id, method: 'offscreen' }),
        (e) => ({ ok: false, error: String(e && e.message) })
      );
    }
    default:
      return undefined;
  }
}

/* ------------------------------------------------------------------ *
 * Gofile (fallback de envio)                                          *
 * ------------------------------------------------------------------ */

const GOFILE_ENDPOINT = 'https://upload.gofile.io/uploadfile';

async function uploadToGofile({ url, filename }) {
  // 1) busca os bytes do blob: criado pelo content script
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error('não foi possível ler o arquivo local (HTTP ' + resp.status + ')');
  }
  const blob = await resp.blob();
  if (!blob.size) throw new Error('arquivo vazio');

  // 2) envia ao Gofile (host_permissions cobrem *.gofile.io — sem CORS)
  const fd = new FormData();
  fd.append('file', blob, filename || 'MegaSaverPilas.zip');
  const up = await fetch(GOFILE_ENDPOINT, { method: 'POST', body: fd });
  let json = null;
  try { json = await up.json(); } catch (e) { /* resposta não-JSON */ }
  if (!up.ok || !json || json.status !== 'ok' || !json.data) {
    const serverMsg = json && json.status === 'error'
      ? (typeof json.data === 'string' ? json.data : (json.data && json.data.message))
      : null;
    throw new Error('Gofile respondeu erro (HTTP ' + up.status + ')' +
      (serverMsg ? ': ' + String(serverMsg).slice(0, 140) : ''));
  }
  const link = json.data.downloadPage || json.data.downloadLink || json.data.url;
  if (!link) throw new Error('Gofile não devolveu o link do arquivo');
  return link;
}

/* ------------------------------------------------------------------ *
 * Router de mensagens                                                 *
 * ------------------------------------------------------------------ */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  // Mensagens destinadas ao offscreen document são ignoradas aqui.
  if (msg.target === 'offscreen') return false;

  switch (msg.type) {
    case PROTOCOL.SW_PING:
      sendResponse({ ok: true, pong: true, version: PROTOCOL.EXT_VERSION });
      return false;

    case PROTOCOL.SW_SAVE_FILE: {
      saveFromBlobUrl(msg)
        .then((id) => sendResponse({ ok: true, downloadId: id, method: 'blob-url' }))
        .catch(async (e) => {
          // Estratégia 2 exige que o remetente reenvie em blocos — informa isso.
          sendResponse({
            ok: false,
            error: String((e && e.message) || e),
            retryWithChunks: true
          });
        });
      return true; // resposta assíncrona
    }

    case PROTOCOL.SW_SAVE_FILE_BEGIN:
    case PROTOCOL.SW_SAVE_FILE_CHUNK:
    case PROTOCOL.SW_SAVE_FILE_END: {
      const result = handleChunkMessage(msg);
      if (result && typeof result.then === 'function') {
        result.then(sendResponse);
        return true;
      }
      sendResponse(result || { ok: false, error: 'mensagem não tratada' });
      return false;
    }

    case PROTOCOL.SW_UPLOAD_GOFILE: {
      uploadToGofile(msg)
        .then((url) => sendResponse({ ok: true, url }))
        .catch((e) => sendResponse({
          ok: false,
          error: String((e && e.message) || e)
        }));
      return true; // resposta assíncrona
    }

    case PROTOCOL.SW_OPEN_PAGE: {
      const path = String(msg.path || 'src/ui/popup.html');
      chrome.tabs.create({ url: chrome.runtime.getURL(path) }, () => {
        sendResponse({ ok: true });
      });
      return true;
    }

    case PROTOCOL.SW_SAVE_LOG: {
      const text = String(msg.text || '');
      const filename = sanitizeDownloadName(String(msg.filename || 'MegaSaverPilas_log.txt'));
      const url = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
      downloadViaChrome(url, filename, false)
        .then((id) => sendResponse({ ok: true, downloadId: id }))
        .catch((e) => sendResponse({ ok: false, error: String(e && e.message) }));
      return true;
    }

    default:
      return false;
  }
});

function sanitizeDownloadName(name) {
  return name
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/[\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 150) || 'MegaSaverPilas.txt';
}

console.info('[MegaSaverPilas] service worker iniciado');
