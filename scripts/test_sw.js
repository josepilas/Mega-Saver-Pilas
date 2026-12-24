#!/usr/bin/env node
/**
 * MegaSaverPilas — smoke test do service worker (Node + stubs da API chrome).
 * Valida: registro de menus (v0.3.0: vídeo único), roteamento de mensagens,
 * estratégias de download (blob URL -> offscreen), fluxo de blocos e o
 * fallback de envio ao Gofile (SW_UPLOAD_GOFILE).
 */

'use strict';

const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'asserção falhou'); };

/* ---------- stubs chrome ---------- */

const listeners = { installed: [], message: [], menuClicked: [] };
const calls = { downloads: [], tabsCreate: [], tabMessages: [], menus: [], offscreen: [], sendMessage: [], gofile: [] };

const chromeStub = {
  runtime: {
    onInstalled: { addListener: (fn) => listeners.installed.push(fn) },
    onMessage: { addListener: (fn) => listeners.message.push(fn) },
    getURL: (p) => 'chrome-extension://fake-id/' + p,
    get lastError() { return this._lastError || null; },
    set _err(e) { this._lastError = e; },
    sendMessage: async (msg) => {
      calls.sendMessage.push(msg);
      if (msg.target === 'offscreen' && msg.type === 'OFFSCREEN_ASSEMBLE') {
        assert(msg.chunks.length === 2, 'offscreen recebeu 2 blocos');
        return { ok: true, url: 'blob:chrome-extension://fake/' + Math.random(), size: 6 };
      }
      if (msg.target === 'offscreen' && msg.type === 'OFFSCREEN_REVOKE') {
        return { ok: true };
      }
      return undefined;
    }
  },
  contextMenus: {
    removeAll: (cb) => cb && cb(),
    create: (opts) => { calls.menus.push(opts); },
    onClicked: { addListener: (fn) => listeners.menuClicked.push(fn) }
  },
  offscreen: {
    hasDocument: async () => false,
    createDocument: async (opts) => { calls.offscreen.push(opts); }
  },
  downloads: {
    download: (opts, cb) => {
      calls.downloads.push(opts);
      if (chromeStub.downloads._failNext) {
        chromeStub.downloads._failNext = false;
        chromeStub.runtime._lastError = { message: 'blob url rejeitado (teste)' };
        cb(undefined);
        chromeStub.runtime._lastError = null;
        return;
      }
      cb(calls.downloads.length); // downloadId
    },
    _failNext: false
  },
  tabs: {
    create: (opts, cb) => { calls.tabsCreate.push(opts); cb && cb({ id: 1 }); },
    sendMessage: async (tabId, msg) => { calls.tabMessages.push({ tabId, msg }); return { ok: true }; }
  },
  scripting: {
    executeScript: async () => ({})
  }
};

globalThis.chrome = chromeStub;
globalThis.console.info = () => {};

/* ---------- stub fetch (fallback do Gofile no SW, v0.3.0) ---------- */

globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.startsWith('blob:')) {
    return { ok: true, status: 200, blob: async () => new Blob(['ZIPDATA-TEST']) };
  }
  if (u === 'https://upload.gofile.io/uploadfile') {
    calls.gofile.push(opts);
    if (globalThis.fetch._failNext) {
      globalThis.fetch._failNext = false;
      return { ok: false, status: 507, json: async () => ({ status: 'error', data: 'quota excedida' }) };
    }
    return { ok: true, status: 200, json: async () => ({ status: 'ok', data: { downloadPage: 'https://gofile.io/d/TEST123' } }) };
  }
  return { ok: false, status: 404 };
};

/* ---------- importa o SW (registra listeners) ---------- */

const path = require('path');
const SW_PATH = path.join(__dirname, '..', 'src/background/service-worker.js');

function send(msg) {
  return new Promise((resolve) => {
    let responded = false;
    const cb = (resp) => { if (!responded) { responded = true; resolve(resp); } };
    let async = false;
    for (const fn of listeners.message) {
      const r = fn(msg, { tab: { id: 42 } }, cb);
      if (r === true) async = true;
    }
    if (!async) {
      // resposta síncrona já teria acontecido; garante resolução
      setTimeout(() => { if (!responded) { responded = true; resolve(null); } }, 10);
    }
  });
}

(async () => {
  await import(SW_PATH);

  assert(listeners.installed.length === 1, 'onInstalled registrado');
  assert(listeners.message.length === 1, 'onMessage registrado');
  assert(listeners.menuClicked.length === 1, 'menu onClicked registrado');

  // instala menus
  listeners.installed[0]();
  await new Promise((r) => setTimeout(r, 20));
  assert(calls.menus.length === 7, 'menu raiz + 6 itens: ' + calls.menus.length);
  assert(calls.menus[0].title === 'MegaSaverPilas', 'menu raiz');
  assert(calls.menus.some((m) => m.title === 'Criar MP3 único (só áudios)'), 'submenu MP3 único');
  assert(calls.menus.some((m) => m.title === 'Criar vídeo único (só vídeos)'), 'submenu vídeo único (v0.3.0)');
  assert(calls.menus.some((m) => m.title === 'Selecionar mídias (lista da conversa)'), 'submenu lista de mídias (v0.3.0)');
  assert(calls.menus.some((m) => m.title === 'Salvar arquivos (Rápido)'), 'submenu rápido (v0.3.0)');

  // menu clicado (ação CTX_SHOW_LIST) -> mensagem para a aba
  listeners.menuClicked[0]({ menuItemId: 'msp-list' }, { id: 42 });
  await new Promise((r) => setTimeout(r, 20));
  assert(calls.tabMessages.some((t) => t.msg.type === 'CTX_SHOW_LIST'), 'CTX_SHOW_LIST enviado');

  // menu clicado -> mensagem para a aba (MP3 único = modo combined)
  listeners.menuClicked[0]({ menuItemId: 'msp-mp3s' }, { id: 42 });
  await new Promise((r) => setTimeout(r, 20));
  assert(calls.tabMessages.length === 2, 'mensagens enviadas à aba: ' + calls.tabMessages.length);
  assert(calls.tabMessages[1].msg.mode === 'combined', 'modo combined');

  // menu de vídeo único (v0.3.0)
  listeners.menuClicked[0]({ menuItemId: 'msp-video' }, { id: 42 });
  await new Promise((r) => setTimeout(r, 20));
  assert(calls.tabMessages.length === 3, 'mensagens enviadas à aba: ' + calls.tabMessages.length);
  assert(calls.tabMessages[2].msg.mode === 'combined-video', 'modo combined-video (v0.3.0)');

  // PING
  const pong = await send({ type: 'SW_PING' });
  assert(pong && pong.ok && pong.pong === true, 'SW_PING');
  assert(pong.version === '0.3.1', 'versão no PING: ' + pong.version);

  // SAVE_FILE via blob URL (sucesso direto)
  const r1 = await send({ type: 'SW_SAVE_FILE', url: 'blob:https://web.whatsapp.com/xyz', filename: 'WhatsApp_X.zip', saveAs: true });
  assert(r1 && r1.ok && r1.method === 'blob-url', 'estratégia 1 blob URL');
  assert(calls.downloads[0].saveAs === true, 'saveAs ativo');
  assert(calls.downloads[0].filename === 'WhatsApp_X.zip', 'filename sugerido');

  // SAVE_FILE com blob URL rejeitado -> retryWithChunks
  chromeStub.downloads._failNext = true;
  const r2 = await send({ type: 'SW_SAVE_FILE', url: 'blob:https://web.whatsapp.com/abc', filename: 'a.zip', saveAs: true });
  assert(r2 && r2.ok === false && r2.retryWithChunks === true, 'fallback indicado: ' + JSON.stringify(r2));

  // fluxo por blocos -> offscreen
  const begin = await send({ type: 'SW_SAVE_FILE_BEGIN', filename: 'b.zip', saveAs: true, mimeType: 'application/zip', totalChunks: 2 });
  assert(begin && begin.ok && begin.token, 'begin devolve token');
  const c1 = await send({ type: 'SW_SAVE_FILE_CHUNK', token: begin.token, index: 0, data: new ArrayBuffer(2) });
  const c2 = await send({ type: 'SW_SAVE_FILE_CHUNK', token: begin.token, index: 1, data: new ArrayBuffer(4) });
  assert(c1 && c2 && c1.ok && c2.ok, 'blocos aceitos');
  const end = await send({ type: 'SW_SAVE_FILE_END', token: begin.token });
  assert(end && end.ok && end.method === 'offscreen', 'offscreen montou e baixou: ' + JSON.stringify(end));
  assert(calls.offscreen.length === 1, 'offscreen document criado');
  assert(calls.downloads.length === 3, 'downloads: blob + offscreen + (falha não contou)');

  // UPLOAD_GOFILE (v0.3.0): SW busca blob: e envia ao Gofile
  const up = await send({ type: 'SW_UPLOAD_GOFILE', url: 'blob:https://web.whatsapp.com/xyz', filename: 'MegaSaverPilas_X.zip' });
  assert(up && up.ok === true && up.url === 'https://gofile.io/d/TEST123',
    'upload gofile ok: ' + JSON.stringify(up));
  assert(calls.gofile.length === 1 && calls.gofile[0].method === 'POST', 'fetch POST ao Gofile');
  assert(calls.gofile[0].body instanceof FormData, 'corpo é FormData');

  // UPLOAD_GOFILE com erro do servidor -> mensagem clara
  globalThis.fetch._failNext = true;
  const upErr = await send({ type: 'SW_UPLOAD_GOFILE', url: 'blob:https://web.whatsapp.com/xyz', filename: 'x.zip' });
  assert(upErr && upErr.ok === false && /quota excedida/.test(upErr.error),
    'erro do servidor propagado: ' + JSON.stringify(upErr));

  // OPEN_PAGE
  const page = await send({ type: 'SW_OPEN_PAGE', path: 'src/ui/test-harness.html' });
  assert(page && page.ok, 'OPEN_PAGE');
  assert(calls.tabsCreate.length === 1 && calls.tabsCreate[0].url.includes('test-harness'), 'aba criada');

  // SAVE_LOG (data URL)
  const log = await send({ type: 'SW_SAVE_LOG', text: 'log de teste', filename: 'MegaSaverPilas_log.txt' });
  assert(log && log.ok, 'SAVE_LOG');
  assert(calls.downloads[calls.downloads.length - 1].url.startsWith('data:text/plain'), 'data URL do log');

  console.log('\n✓ service worker: smoke test aprovado (menus v0.3.0, router, blob URL, offscreen, gofile, log)\n');
})().catch((e) => {
  console.error('\n✗ smoke test falhou:', e.message, '\n');
  process.exit(1);
});
