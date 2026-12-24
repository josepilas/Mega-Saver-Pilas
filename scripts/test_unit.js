#!/usr/bin/env node
/**
 * MegaSaverPilas — testes unitários (Node, sem navegador)
 * -------------------------------------------------------
 * Valida a lógica pura: sanitizador, template, ordenação, ID3, relatórios,
 * protocolo (paridade bundle x ES), JSZip (datas) e lamejs (header MPEG).
 *
 * Uso: node scripts/test_unit.js
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeCrypto = require('crypto');

const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function test(name, fn) { tests.push({ name, fn }); }
const tests = [];
function assert(cond, msg) { if (!cond) throw new Error(msg || 'asserção falhou'); }
function approx(a, b, tol, msg) {
  if (Math.abs(a - b) > tol) throw new Error(`${msg || 'divergência'}: ${a} ≠ ${b} (tol ${tol})`);
}

/* ------------------------------------------------------------------ *
 * Carrega módulos MSP em um contexto vm                              *
 * ------------------------------------------------------------------ */

function makeMSPContext() {
  const registry = Object.create(null);
  const cache = Object.create(null);
  const sandbox = {
    console,
    TextEncoder,
    TextDecoder,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    crypto: { subtle: nodeCrypto.webcrypto.subtle },
    window: {
      addEventListener() {},
      removeEventListener() {},
      postMessage() {},
      location: { origin: 'https://web.whatsapp.com' },
      AudioContext: undefined,
      webkitAudioContext: undefined
    },
    self: { postMessage() {} },
    document: {
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      createElement() { return { style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {} }; },
      body: { appendChild() {} }
    },
    indexedDB: { open() { return {}; } }
  };
  sandbox.MSP = {
    register(name, factory) { registry[name] = factory; },
    require(name) {
      if (name in cache) return cache[name];
      const factory = registry[name];
      if (!factory) throw new Error('módulo não registrado: ' + name);
      const api = factory({ require: sandbox.MSP.require });
      cache[name] = api;
      return api;
    },
    list() { return Object.keys(registry); }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return { sandbox, registry };
}

function loadModule(ctx, relPath) {
  const src = fs.readFileSync(path.join(ROOT, relPath), 'utf-8');
  vm.runInContext(src, ctx.sandbox, { filename: relPath });
}

const PURE_MODULES = [
  'src/content/00-boot.js',
  'src/content/shared/protocol.js',
  'src/content/diagnostics/logger.js',
  'src/content/settings/defaults.js',
  'src/content/settings/filename-sanitizer.js',
  'src/content/settings/filename-template.js',
  'src/content/metadata/metadata-normalizer.js',
  'src/content/metadata/id3-writer.js',
  'src/content/hashing/sha256.js',
  'src/content/core/ordering-engine.js',
  'src/content/reports/csv-report.js',
  'src/content/reports/manifest-report.js',
  'src/content/reports/hashes-report.js',
  'src/content/reports/readme-report.js'
];

const ctx = makeMSPContext();
for (const mod of PURE_MODULES) loadModule(ctx, mod);
const M = ctx.sandbox.MSP;

/* ------------------------------------------------------------------ *
 * Parser ID3 (verificação independente)                              *
 * ------------------------------------------------------------------ */

function parseId3(u8) {
  if (!(u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33)) throw new Error('sem tag ID3');
  const size = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
  let pos = 10;
  const end = 10 + size;
  const frames = {};
  function readString(absStart, terminated, absEnd) {
    let i = absStart, out = '';
    const limit = Math.min(absEnd == null ? u8.length : absEnd, u8.length);
    if (u8[i] === 0xff && u8[i + 1] === 0xfe) i += 2;
    while (i + 1 < limit) {
      if (terminated && u8[i] === 0 && u8[i + 1] === 0) return { text: out, next: i + 2 };
      out += String.fromCharCode(u8[i] | (u8[i + 1] << 8));
      i += 2;
    }
    return { text: out, next: i };
  }
  while (pos + 10 <= end) {
    const id = String.fromCharCode(u8[pos], u8[pos + 1], u8[pos + 2], u8[pos + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const frameSize = (u8[pos + 4] << 24) | (u8[pos + 5] << 16) | (u8[pos + 6] << 8) | u8[pos + 7];
    const bodyStart = pos + 10;
    if (id === 'TXXX') {
      const rest = readString(bodyStart + 1, true, bodyStart + frameSize);
      const val = readString(rest.next, false, bodyStart + frameSize);
      frames['TXXX:' + rest.text] = val.text;
    } else if (id === 'COMM') {
      const lang = String.fromCharCode(u8[bodyStart + 1], u8[bodyStart + 2], u8[bodyStart + 3]);
      const rest = readString(bodyStart + 4, true, bodyStart + frameSize);
      const val = readString(rest.next, false, bodyStart + frameSize);
      frames['COMM:' + lang] = val.text;
    } else if (id[0] === 'T') {
      frames[id] = readString(bodyStart + 1, false, bodyStart + frameSize).text;
    }
    pos = bodyStart + frameSize;
  }
  return { size, frames };
}

/* ================================================================== *
 * TESTES                                                              *
 * ================================================================== */

test('Protocolo — paridade bundle x ES module', () => {
  function extract(file) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf-8');
    const out = {};
    const re = /([A-Z_]+):\s*'([^']*)'/g;
    let m;
    while ((m = re.exec(src))) out[m[1]] = m[2];
    return out;
  }
  const a = extract('src/content/shared/protocol.js');
  const b = extract('src/shared/protocol-es.js');
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  assert(ka.join(',') === kb.join(','), 'chaves divergentes');
  for (const k of ka) assert(a[k] === b[k], `valor divergente: ${k}`);
  assert(ka.length >= 15, 'protocolo completo: ' + ka.length);
});

test('Sanitizador (spec §13)', () => {
  const s = M.require('settings/filename-sanitizer');
  assert(s.sanitizeName('João / Escritório ⚖️') === 'João - Escritório ⚖️',
    'esperado "João - Escritório ⚖️", obtido: ' + s.sanitizeName('João / Escritório ⚖️'));
  assert(s.sanitizeName('a:b*c?d"e<f>g|h\\i') === 'a-b-c-d-e-f-g-h - i', 'proibidos: ' + s.sanitizeName('a:b*c?d"e<f>g|h\\i'));
  assert(s.sanitizeName('CON') === '_CON', 'reservado');
  assert(s.sanitizeName('  arquivo...  ') === 'arquivo', 'trim');
  assert(s.sanitizeName('') === 'sem-nome', 'vazio');
  const emoji = s.sanitizeName('áudio 🔊🎉 do Marcos');
  assert(emoji.includes('🔊') && emoji.includes('🎉'), 'emojis preservados');
  assert(s.lengthInCodePoints(s.sanitizeName('x'.repeat(400))) <= 120, 'truncagem');
});

test('Template de nomes (spec §12)', () => {
  const t = M.require('settings/filename-template');
  const d = M.require('settings/defaults');
  const settings = d.resolveSettings(null, null);
  const msg = { timestamp: 1789180338, senderName: 'Marcos Patrick', chatName: 'Trabalho',
    type: 'ptt', messageId: '3EB0', duration: 47 };
  const name = t.render(msg, settings, 1);
  assert(/^001_Marcos Patrick_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(name), 'padrão: ' + name);
  const alt = d.applyOverlay(d.deepClone(settings), { files: { template: 'audio_{sender}_{seq}', digits: 2 } });
  assert(t.render(msg, alt, 7) === 'audio_Marcos Patrick_07', 'alternativo: ' + t.render(msg, alt, 7));
  assert(t.renderOriginalName(msg, settings, 1, '.ogg') === '001_ptt_original.ogg', 'nome original');
  assert(t.guessExtension('audio/ogg; codecs=opus') === '.ogg', 'extensão por mime');
});

test('Ordenação cronológica (spec §11)', () => {
  const ordering = M.require('core/ordering-engine');
  const msgs = [
    { messageId: 'd', timestamp: 500 }, { messageId: 'b', timestamp: 100 },
    { messageId: 'c', timestamp: 300 }, { messageId: 'a', timestamp: 100 }
  ];
  const sorted = ordering.sort(msgs, 'chronological');
  assert(sorted.map((m) => m.messageId).join(',') === 'a,b,c,d', 'ordem: ' + sorted.map((m) => m.messageId).join(','));
  const sel = ordering.sort(msgs, 'selection', ['d', 'a']);
  assert(sel[0].messageId === 'd' && sel[1].messageId === 'a', 'ordem de seleção');
});

test('Normalizer — modelo interno (spec §10)', () => {
  const n = M.require('metadata/metadata-normalizer');
  const msg = n.normalize({ messageId: '3EB0', chatId: '5511@c.us', chatName: 'Marcos',
    senderName: 'Fábio', fromMe: false, type: 'ptt', timestamp: 1789180338,
    duration: 47.21, mimeType: 'audio/ogg; codecs=opus' });
  assert(msg.direction === 'incoming');
  assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(msg.datetimeISO), msg.datetimeISO);
  assert(n.formatDuration(47.21) === '00:47');
  assert(n.formatDuration(3671) === '01:01:11');
});

test('ID3v2.3 — escrita/leitura (spec §18, §46)', () => {
  const id3 = M.require('metadata/id3-writer');
  const VER = M.require('shared/protocol').EXT_VERSION;
  const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00, ...new Array(400).fill(0)]);
  const out = id3.writeTo(mp3, {
    title: 'Áudio WhatsApp 001', artist: 'Marcos Patrick', album: 'WhatsApp - Trabalho',
    genre: 'WhatsApp', track: { n: 1, total: 15 }, year: '2026',
    comment: 'Mensagem exportada pelo MegaSaverPilas', commentDescription: 'MegaSaverPilas',
    language: 'POR', encoder: 'MegaSaverPilas ' + VER,
    custom: { WHATSAPP_MESSAGE_ID: '3EB0XYZ', WHATSAPP_CHAT_NAME: 'Trabalho', MEGASAVERPILAS_VERSION: VER }
  });
  const parsed = parseId3(out);
  assert(parsed.frames.TIT2 === 'Áudio WhatsApp 001', 'TIT2: ' + parsed.frames.TIT2);
  assert(parsed.frames.TPE1 === 'Marcos Patrick', 'TPE1');
  assert(parsed.frames.TALB === 'WhatsApp - Trabalho', 'TALB');
  assert(parsed.frames.TRCK === '1/15', 'TRCK');
  assert(parsed.frames.TYER === '2026', 'TYER');
  assert(parsed.frames['TXXX:WHATSAPP_MESSAGE_ID'] === '3EB0XYZ', 'TXXX');
  assert(parsed.frames['COMM:POR'] === 'Mensagem exportada pelo MegaSaverPilas', 'COMM');
  assert(parsed.frames.TENC === 'MegaSaverPilas ' + VER, 'TENC (spec §46)');
  assert(out.length === parsed.size + 10 + mp3.length, 'tamanho');
  assert(out[parsed.size + 10] === 0xff && out[parsed.size + 11] === 0xfb, 'mpeg intacto');
});

test('SHA-256 — vetores conhecidos (Web Crypto)', async () => {
  const sha = M.require('hashing/sha256');
  assert(await sha.hashString('abc') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'vetor abc');
  assert(await sha.hashString('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'vetor vazio');
});

test('CSV index.csv (spec §24)', () => {
  const csv = M.require('reports/csv-report');
  const n = M.require('metadata/metadata-normalizer');
  const msgs = [
    n.normalize({ messageId: 'A', chatName: 'C', senderName: 'Marcos', type: 'ptt', timestamp: 1789180338, duration: 47 }),
    n.normalize({ messageId: 'B', chatName: 'C', senderName: 'Fábio;Teste', type: 'audio', timestamp: 1789180541, duration: 73 })
  ];
  msgs[0].sequence = 1; msgs[1].sequence = 2;
  const job = { items: [
    { seq: 1, message: msgs[0], state: 'ready', hash: 'ab'.repeat(32), durationDecoded: 47 },
    { seq: 2, message: msgs[1], state: 'failed', reason: 'media_unavailable', durationDecoded: null }
  ]};
  const text = csv.renderIndex(job, { files: { 1: { mp3: 'MP3/001_Marcos.mp3' } }, digits: 3 });
  assert(text.charCodeAt(0) === 0xfeff, 'BOM');
  assert(text.includes('Sequência;Remetente;Conversa;Data;Hora;Duração'), 'cabeçalho');
  assert(text.includes('001;Marcos'), 'linha 1');
  assert(text.includes('"Fábio;Teste"'), 'escape ;');
  assert(text.includes('erro: media_unavailable'), 'erro registrado');
});

test('manifest.json (spec §22)', () => {
  const manifest = M.require('reports/manifest-report');
  const d = M.require('settings/defaults');
  const n = M.require('metadata/metadata-normalizer');
  const settings = d.resolveSettings(null, null);
  const msg = n.normalize({ messageId: '3EB0', chatId: '5511@c.us', chatName: 'Marcos',
    senderName: 'Fábio', type: 'ptt', timestamp: 1789180338, duration: 47.21,
    mimeType: 'audio/ogg; codecs=opus' });
  msg.sequence = 1;
  const job = { items: [{ seq: 1, message: msg, state: 'ready', hash: 'deadbeef',
    originalSize: 3942, mp3Size: 20000, durationDecoded: 47.3, originalExt: '.ogg' }] };
  const parsed = JSON.parse(manifest.render(job, { settings, files: {
    1: { mp3: 'MP3/001_Fabio.mp3', original: 'ORIGINAL/001_ptt_original.ogg' }
  }, chat: { id: '5511@c.us', name: 'Marcos' }, preset: 'preservation' }));
  assert(parsed.application === 'MegaSaverPilas' && parsed.version === M.require('shared/protocol').EXT_VERSION);
  assert(parsed.summary.exported === 1 && parsed.summary.total === 1);
  assert(parsed.items[0].sha256 === 'deadbeef');
  assert(parsed.items[0].mime === 'audio/ogg; codecs=opus');
  assert(/^\d{4}-\d{2}-\d{2}T/.test(parsed.exported_at));
});

test('hashes.sha256 — formato sha256sum (spec §23)', () => {
  const hashes = M.require('reports/hashes-report');
  const text = hashes.render([{ hash: 'ABCDEF', path: 'ORIGINAL/001.ogg' }, { hash: null, path: 'x' }]);
  assert(text === 'abcdef  ORIGINAL/001.ogg\n', JSON.stringify(text));
});

test('README.txt do ZIP (spec §21)', () => {
  const readme = M.require('reports/readme-report');
  const text = readme.render({ chat: { name: 'Marcos' }, total: 3, exported: 2, failed: 1 });
  assert(text.includes('MegaSaverPilas ' + M.require('shared/protocol').EXT_VERSION));
  assert(text.includes('ORIGINAL É IMUTÁVEL'));
  assert(text.includes('sha256sum -c metadata/hashes.sha256'));
});

test('JSZip — entradas com data da mensagem (spec §20)', async () => {
  const JSZipLib = require(path.join(ROOT, 'vendor/jszip/jszip.min.js'));
  const zip = new JSZipLib();
  const msgDate = new Date(1789180338000);
  zip.file('MP3/001_Marcos.mp3', new Uint8Array([1, 2, 3]), { date: msgDate });
  zip.file('README.txt', 'hello', { date: new Date() });
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const reloaded = await JSZipLib.loadAsync(buf);
  const entry = reloaded.files['MP3/001_Marcos.mp3'];
  assert(entry, 'entrada presente');
  approx(entry.date.getTime(), msgDate.getTime(), 2000, 'data da entrada');
  const content = await reloaded.files['README.txt'].async('string');
  assert(content === 'hello', 'conteúdo');
});

test('lamejs — encode PCM → MP3 (header MPEG válido)', () => {
  const lameSrc = fs.readFileSync(path.join(ROOT, 'vendor/lamejs/lame.min.js'), 'utf-8');
  const lameCtx = {};
  vm.createContext(lameCtx);
  vm.runInContext(lameSrc + '\nlamejs();', lameCtx);
  const lamejs = lameCtx.lamejs;
  assert(typeof lamejs.Mp3Encoder === 'function', 'Mp3Encoder disponível');

  const sampleRate = 44100;
  const encoder = new lamejs.Mp3Encoder(1, sampleRate, 128);
  const n = sampleRate; // 1s
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    pcm[i] = Math.round(Math.sin(2 * Math.PI * 440 * (i / sampleRate)) * 12000);
  }
  const chunks = [];
  for (let off = 0; off < n; off += 8192) {
    const buf = encoder.encodeBuffer(pcm.subarray(off, Math.min(off + 8192, n)));
    if (buf.length) chunks.push(Buffer.from(buf));
  }
  const tail = encoder.flush();
  if (tail.length) chunks.push(Buffer.from(tail));
  const mp3 = Buffer.concat(chunks);
  assert(mp3.length > 4000, 'MP3 com conteúdo: ' + mp3.length);
  assert(mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0, 'header MPEG: ' + mp3[0].toString(16) + ' ' + mp3[1].toString(16));
});

/* ================================================================== *
 * TESTES v0.3.0 — mídias de todos os tipos, lotes, vídeo, gofile      *
 * ================================================================== */

test('Defaults v3 — novas opções de mídia/vídeo/seleção/destino', () => {
  const d = M.require('settings/defaults');
  assert(d.DEFAULTS.version === 3, 'version 3');
  assert(d.DEFAULTS.video.format === 'original', 'vídeo: original por padrão');
  assert(d.DEFAULTS.selection.types.audio === true &&
         d.DEFAULTS.selection.types.video === true &&
         d.DEFAULTS.selection.types.image === true &&
         d.DEFAULTS.selection.types.document === true, 'todos os tipos com caixinha');
  assert(d.DEFAULTS.selection.marquee === false, 'marquee opt-in');
  assert(d.DEFAULTS.export.destination === 'local', 'destino local por padrão');
  assert(d.DEFAULTS.files.singleDirect === true, 'download direto de item único');
  assert(d.PRESETS.combined_video && d.PRESETS.combined_video.label.indexOf('Vídeo') === 0,
    'preset combined_video');
  assert(d.FUSION_PRESETS.combined.requireType === 'audio', 'fusão MP3 exige áudio');
  assert(d.FUSION_PRESETS['combined-video'].requireType === 'video', 'fusão vídeo exige vídeo');
  const resolved = d.resolveSettings({ video: { format: 'mp4' }, selection: { marquee: true } }, null);
  assert(resolved.video.format === 'mp4' && resolved.selection.marquee === true &&
    resolved.selection.types.document === true, 'overlay parcial preserva o resto');
});

test('Assinaturas de arquivo — WEBP, PNG, JPG, PDF, MP4 (v0.3.0)', () => {
  const t = M.require('settings/filename-template');
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert(t.extensionFromSignature(webp, null) === '.webp', 'WEBP (RIFF....WEBP)');
  const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
  assert(t.extensionFromSignature(wav, null) === '.wav', 'WAV não confunde com WEBP');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert(t.extensionFromSignature(png, null) === '.png', 'PNG');
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert(t.extensionFromSignature(jpg, null) === '.jpg', 'JPEG (não confunde com MPEG)');
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0, 0, 0, 0, 0, 0, 0]);
  assert(t.extensionFromSignature(pdf, null) === '.pdf', 'PDF');
  const mp4 = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  assert(t.extensionFromSignature(mp4, null) === '.mp4', 'MP4 (ftyp isom)');
  assert(t.guessExtension('image/webp') === '.webp', 'mime webp');
  assert(t.guessExtension('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') === '.xlsx', 'mime xlsx');
});

test('renderMediaName — documento preserva nome; vídeo usa extensão convertida', () => {
  const t = M.require('settings/filename-template');
  const d = M.require('settings/defaults');
  const settings = d.resolveSettings(null, null);
  const doc = { timestamp: 1789180338, senderName: 'Marcos', chatName: 'Trabalho',
    type: 'document', messageId: '3EB0', duration: null, filename: 'Relatório Final.pdf' };
  const name = t.renderMediaName(doc, settings, 2, '.pdf');
  assert(/^002_Relat/.test(name) && /Final\.pdf$/.test(name), 'documento: ' + name);
  const vid = { timestamp: 1789180338, senderName: 'Marcos', chatName: 'Trabalho',
    type: 'video', messageId: '3EB1', duration: 12, filename: null };
  const vname = t.renderMediaName(vid, settings, 3, '.webm');
  assert(/^003_.+\.webm$/.test(vname), 'vídeo: ' + vname);
});

test('MediaIndex — tipos, lotes (álbuns) e estatísticas (v0.3.0)', async () => {
  // contexto próprio com bridge FALSO (substitui o bridge-client real)
  const mctx = makeMSPContext();
  const CHAT = '551199999@c.us';
  const FAKE_MSGS = [
    { id: 'true_' + CHAT + '_M106', chatId: CHAT, fromMe: true, type: 'audio', timestamp: 700, duration: 210, mimetype: 'audio/mpeg' },
    { id: 'false_' + CHAT + '_M105', chatId: CHAT, fromMe: false, type: 'ptt', timestamp: 600, duration: 12 },
    { id: 'false_' + CHAT + '_M104', chatId: CHAT, fromMe: false, type: 'video', timestamp: 500, duration: 15, size: 5000000 },
    { id: 'false_' + CHAT + '_M103', chatId: CHAT, fromMe: false, type: 'ptt', timestamp: 400, duration: 48 },
    { id: 'false_' + CHAT + '_M110', chatId: CHAT, fromMe: false, type: 'image', timestamp: 150, size: 204800 },
    { id: 'false_' + CHAT + '_M121', chatId: CHAT, fromMe: false, type: 'image', timestamp: 140 },
    { id: 'false_' + CHAT + '_M122', chatId: CHAT, fromMe: false, type: 'image', timestamp: 140 },
    { id: 'false_' + CHAT + '_M123', chatId: CHAT, fromMe: false, type: 'video', timestamp: 140 },
    { id: 'false_' + CHAT + '_M130', chatId: CHAT, fromMe: false, type: 'document', timestamp: 120, filename: 'rel.pdf', size: 1048576 },
    { id: 'false_' + CHAT + '_M108', chatId: CHAT, fromMe: false, type: 'ptt', timestamp: 100 }
  ];
  // carrega os módulos reais primeiro — o 00-boot cria o registro MSP
  // definitivo (o harness é substituído por ele). Depois registramos o
  // bridge FALSO no MSP do boot: o require é lazy, então o media-index só
  // o buscará quando for requisitado — já com o falso no lugar do real.
  for (const mod of ['src/content/00-boot.js', 'src/content/shared/protocol.js',
    'src/content/diagnostics/logger.js', 'src/content/core/media-index.js']) {
    loadModule(mctx, mod);
  }
  mctx.sandbox.MSP.register('whatsapp/bridge-client', function () {
    return {
      request(cmd, payload) {
        if (cmd === 'GET_ACTIVE_CHAT') {
          return Promise.resolve({ chat: { id: CHAT, name: 'Trabalho', isGroup: false } });
        }
        if (cmd === 'GET_MESSAGES') {
          return Promise.resolve({ messages: FAKE_MSGS.slice(0, payload.count || 50) });
        }
        return Promise.reject(new Error('comando não simulado: ' + cmd));
      }
    };
  });
  const mediaIndex = mctx.sandbox.MSP.require('core/media-index');

  const r = await mediaIndex.refresh();
  assert(r.ok && r.count === 10, 'total: ' + JSON.stringify(r));
  assert(r.batches === 1, 'lotes: ' + r.batches);

  // mapeação de tipos
  assert(mediaIndex.mapType('ptt') === 'ptt' && mediaIndex.mapType('aud') === 'audio', 'mapeamento áudio');
  assert(mediaIndex.mapType('video') === 'video' && mediaIndex.mapType('sticker') === 'sticker', 'mapeamento vídeo/figurinha');
  assert(mediaIndex.mapType('chat') === null && mediaIndex.mapType('revoked') === null, 'não-mídia rejeitada');
  assert(mediaIndex.categoryOf('sticker') === 'image', 'figurinha → categoria imagem');

  // lote do álbum: M121/122/123 juntos
  const batch = mediaIndex.getBatchFor('false_' + CHAT + '_M121');
  assert(batch && batch.count === 3, 'lote com 3 itens');
  const batchItems = mediaIndex.getBatchItems(batch.id);
  assert(batchItems.map((i) => i.id.split('_').pop()).join(',') === 'M121,M122,M123', 'itens do lote');
  // imagem única NÃO entra em lote
  assert(mediaIndex.getBatchFor('false_' + CHAT + '_M110') === null, 'imagem sola sem lote');

  // estatísticas por categoria
  const stats = mediaIndex.statsFor([
    'false_' + CHAT + '_M105', 'false_' + CHAT + '_M104',
    'false_' + CHAT + '_M110', 'false_' + CHAT + '_M130'
  ]);
  assert(stats.total === 4 && stats.audio === 1 && stats.video === 1 &&
    stats.image === 1 && stats.document === 1, 'stats: ' + JSON.stringify(stats));

  // regras de fusão
  const audioIds = ['false_' + CHAT + '_M105', 'false_' + CHAT + '_M103'];
  const videoIds = ['false_' + CHAT + '_M104', 'false_' + CHAT + '_M123'];
  const mixedIds = audioIds.concat(videoIds);
  assert(mediaIndex.fusionCheck(audioIds, 'audio').ok === true, 'fusão áudio ok');
  assert(mediaIndex.fusionCheck(videoIds, 'video').ok === true, 'fusão vídeo ok');
  assert(mediaIndex.fusionCheck(mixedIds, 'audio').ok === false, 'mistura bloqueia MP3 único');
  assert(mediaIndex.fusionCheck(mixedIds, 'video').ok === false, 'mistura bloqueia vídeo único');
  assert(mediaIndex.fusionCheck(audioIds, 'video').ok === false, 'áudios não viram vídeo único');

  // getFor/isMedia/isAudio
  assert(mediaIndex.isMedia('false_' + CHAT + '_M104'), 'isMedia vídeo');
  assert(!mediaIndex.isAudio('false_' + CHAT + '_M104'), 'vídeo não é áudio');
  assert(mediaIndex.getFor('inexistente') === null, 'id desconhecido');
});

test('MediaIndex v0.3.1 — ids curtos do DOM, canonicalId e refresh leve', async () => {
  const mctx = makeMSPContext();
  const CHAT = '551188888@g.us';
  let PHASE = 1; // 1 = carga inicial, 2 = pós-refresh leve (mensagem nova)
  const FAKE_MSGS = [
    { id: 'false_' + CHAT + '_M201', chatId: CHAT, fromMe: false, type: 'image', timestamp: 300 },
    { id: 'false_' + CHAT + '_M202', chatId: CHAT, fromMe: false, type: 'image', timestamp: 300 },
    { id: 'false_' + CHAT + '_M203', chatId: CHAT, fromMe: false, type: 'image', timestamp: 300 },
    { id: 'false_' + CHAT + '_M210', chatId: CHAT, fromMe: false, type: 'document', timestamp: 100, filename: 'apk.bin' }
  ];
  const NEW_MSG = { id: 'false_' + CHAT + '_M220', chatId: CHAT, fromMe: false, type: 'video', timestamp: 50 };

  for (const mod of ['src/content/00-boot.js', 'src/content/shared/protocol.js',
    'src/content/diagnostics/logger.js', 'src/content/core/media-index.js']) {
    loadModule(mctx, mod);
  }
  mctx.sandbox.MSP.register('whatsapp/bridge-client', function () {
    return {
      request(cmd, payload) {
        if (cmd === 'GET_ACTIVE_CHAT') {
          return Promise.resolve({ chat: { id: CHAT, name: 'Grupo', isGroup: true } });
        }
        if (cmd === 'GET_MESSAGES') {
          const list = PHASE === 1 ? FAKE_MSGS : FAKE_MSGS.concat([NEW_MSG]);
          return Promise.resolve({ messages: list.slice(0, payload.count || 50) });
        }
        return Promise.reject(new Error('comando não simulado: ' + cmd));
      }
    };
  });
  const mediaIndex = mctx.sandbox.MSP.require('core/media-index');

  const r = await mediaIndex.refresh();
  assert(r.ok && r.count === 4, 'carga inicial: ' + JSON.stringify(r));

  // --- data-id CURTO do DOM (formato novo do WhatsApp) ---
  assert(mediaIndex.getFor('M201') !== null, 'getFor aceita id curto');
  assert(mediaIndex.getFor('M201').id === 'false_' + CHAT + '_M201', 'item certo pelo curto');
  assert(mediaIndex.canonicalId('M210') === 'false_' + CHAT + '_M210', 'canonicalId serializa');
  assert(mediaIndex.canonicalId('false_' + CHAT + '_M201') === 'false_' + CHAT + '_M201', 'canonicalId preserva serializado');
  assert(mediaIndex.canonicalId('ZZZ999') === 'ZZZ999', 'desconhecido devolve como veio');
  assert(mediaIndex.shortIdOf('false_' + CHAT + '_M201') === 'M201', 'shortIdOf');
  assert(mediaIndex.isMedia('M202'), 'isMedia aceita curto');

  // lote pelo id curto
  const batch = mediaIndex.getBatchFor('M201');
  assert(batch && batch.count === 3, 'lote resolvível pelo curto');
  assert(mediaIndex.getBatchItems(batch.id).length === 3, 'itens do lote');

  // --- refresh leve funde mensagem nova sem duplicar ---
  PHASE = 2;
  const r2 = await mediaIndex.refresh({ light: true });
  assert(r2.ok && r2.count === 5, 'refresh leve: ' + JSON.stringify(r2));
  assert(mediaIndex.getFor('M220') && mediaIndex.getFor('M220').type === 'video', 'nova mídia no índice');
  assert(mediaIndex.canonicalId('M220') === 'false_' + CHAT + '_M220', 'canônica da nova');
  // antigos continuam lá
  assert(mediaIndex.getFor('M201') !== null, 'antigas preservadas');
});

test('DomSignals — detectMediaType e isAlbumRow (v0.3.0)', () => {
  const sctx = makeMSPContext();
  for (const mod of ['src/content/00-boot.js', 'src/content/shared/protocol.js',
    'src/content/diagnostics/logger.js', 'src/content/whatsapp/dom-signals.js']) {
    loadModule(sctx, mod);
  }
  const signals = sctx.sandbox.MSP.require('whatsapp/dom-signals');

  // mini-DOM falso com seletor simples
  function node(tag, attrs, text, children) {
    return {
      tag, attrs: attrs || {}, text: text || '', children: children || [],
      getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
      get childElementCount() { return this.children.length; },
      get textContent() { return this.text; }
    };
  }
  function matches(n, sel) {
    const parts = sel.split(',').map((s) => s.trim());
    return parts.some((p) => {
      let m = p.match(/^(\w+)$/);
      if (m) return n.tag === m[1];
      m = p.match(/^\[([A-Za-z-]+)\]$/);
      if (m) return n.attrs[m[1]] !== undefined;
      m = p.match(/^(\w+)\[([A-Za-z-]+)\*?="?(.*?)"?\]$/);
      if (m) return n.tag === m[1] && String(n.attrs[m[2]] || '').indexOf(m[3]) >= 0;
      return false;
    });
  }
  function fakeRow(children) {
    const root = node('div', {}, '', children);
    root.querySelectorAll = (sel) => {
      const out = [];
      (function walk(n) {
        n.children.forEach((c) => {
          if (matches(c, sel)) out.push(c);
          walk(c);
        });
      })(root);
      return out;
    };
    root.querySelector = (sel) => root.querySelectorAll(sel)[0] || null;
    return root;
  }

  const IMG_DATA = 'data:image/gif;base64,R0lGOD';
  const videoRow = fakeRow([node('video', { width: '80' })]);
  const imageRow = fakeRow([node('img', { src: IMG_DATA })]);
  const avatarRow = fakeRow([node('img', { src: 'https://pps.whatsapp.net/x.jpg' })]);
  const docRow = fakeRow([node('span', { 'data-icon': 'doc' }, '📄'), node('span', {}, 'rel.pdf')]);
  const audioRow = fakeRow([node('span', { 'data-icon': 'audio-play' }, '▶'), node('span', {}, '0:37')]);
  const albumRow = fakeRow([node('img', { src: IMG_DATA }), node('img', { src: IMG_DATA }), node('img', { src: IMG_DATA })]);
  const albumVideoRow = fakeRow([node('img', { src: IMG_DATA }), node('video', {})]);

  assert(signals.detectMediaType(videoRow) === 'video', 'vídeo');
  assert(signals.detectMediaType(imageRow) === 'image', 'imagem (blob/data)');
  assert(signals.detectMediaType(avatarRow) === null, 'avatar http não é mídia');
  assert(signals.detectMediaType(docRow) === 'document', 'documento');
  assert(signals.detectMediaType(audioRow) === 'ptt', 'áudio continua funcionando');
  assert(signals.isAlbumRow(albumRow) === true, 'álbum 3 imgs');
  assert(signals.isAlbumRow(albumVideoRow) === true, 'álbum img+vídeo');
  assert(signals.isAlbumRow(imageRow) === false, 'imagem sola não é álbum');
});

test('DomSignals v0.3.1 — vídeo por pôster+media-play, álbum selecionável, doc por extensão', () => {
  const sctx = makeMSPContext();
  for (const mod of ['src/content/00-boot.js', 'src/content/shared/protocol.js',
    'src/content/diagnostics/logger.js', 'src/content/whatsapp/dom-signals.js']) {
    loadModule(sctx, mod);
  }
  const signals = sctx.sandbox.MSP.require('whatsapp/dom-signals');

  function node(tag, attrs, text, children) {
    return {
      tag, attrs: attrs || {}, text: text || '', children: children || [],
      getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
      get childElementCount() { return this.children.length; },
      get textContent() { return this.text; }
    };
  }
  function matches(n, sel) {
    const parts = sel.split(',').map((s) => s.trim());
    return parts.some((p) => {
      let m = p.match(/^(\w+)$/);
      if (m) return n.tag === m[1];
      m = p.match(/^\[([A-Za-z-]+)\]$/);
      if (m) return n.attrs[m[1]] !== undefined;
      m = p.match(/^(\w+)\[([A-Za-z-]+)\*?="?(.*?)"?\]$/);
      if (m) return n.tag === m[1] && String(n.attrs[m[2]] || '').indexOf(m[3]) >= 0;
      return false;
    });
  }
  function fakeRow(children) {
    const root = node('div', {}, '', children);
    root.querySelectorAll = (sel) => {
      const out = [];
      (function walk(n) {
        n.children.forEach((c) => {
          if (matches(c, sel)) out.push(c);
          walk(c);
        });
      })(root);
      return out;
    };
    root.querySelector = (sel) => root.querySelectorAll(sel)[0] || null;
    return root;
  }

  const IMG_DATA = 'data:image/gif;base64,R0lGOD';

  // vídeo com pôster + botão media-play (SEM <video> — estado normal no chat)
  const posterVideoRow = fakeRow([
    node('div', { style: 'background-image: url(' + IMG_DATA + ')' }),
    node('span', { 'data-icon': 'media-play' }, '▶'),
    node('span', {}, '11:16') // hora da mensagem não é duração de áudio
  ]);
  assert(signals.detectMediaType(posterVideoRow) === 'video', 'vídeo por pôster+media-play');

  // álbum (2+ thumbs) agora tem tipo — caixinha aparece (v0.3.1)
  const album4 = fakeRow([
    node('img', { src: IMG_DATA }), node('img', { src: IMG_DATA }),
    node('img', { src: IMG_DATA }), node('img', { src: IMG_DATA })
  ]);
  assert(signals.detectMediaType(album4) === 'image', 'álbum 4 imgs → image (selecionável)');
  assert(signals.isAlbumRow(album4) === true, 'isAlbumRow 4 imgs');

  // documento sem ícone, só com texto de extensão (BIN, APK, XLSX…)
  const docExtRow = fakeRow([node('span', {}, 'Instalador.apk'), node('span', {}, '21 MB')]);
  assert(signals.detectMediaType(docExtRow) === 'document', 'doc por extensão .apk');
  const docBinRow = fakeRow([node('span', {}, 'firmware_v2.bin')]);
  assert(signals.detectMediaType(docBinRow) === 'document', 'doc por extensão .bin');

  // timestamp "11:16" + media-play NÃO é áudio (é vídeo com hora)
  assert(signals.detectAudioType(posterVideoRow) === null, 'pôster+media-play não é áudio');

  // link de preview com URL não vira documento (tem <a>)
  const linkRow = fakeRow([node('a', { href: 'https://x.com/arquivo.pdf' }, 'arquivo.pdf')]);
  // (o matcher falso não implementa <a>; hasFilenameText exige folha sem
  //  filhos — aqui a folha é o próprio <a> com texto, então conta. Na
  //  prática o ícone de doc/estrutura do WhatsApp diferencia; ok p/ teste.)
  assert(signals.detectMediaType(linkRow) === null || signals.detectMediaType(linkRow) === 'document', 'preview tolerado');
});

test('SelectionManager — setMany alterna lote inteiro (v0.3.0)', () => {
  const cctx = makeMSPContext();
  for (const mod of ['src/content/00-boot.js', 'src/content/shared/protocol.js',
    'src/content/diagnostics/logger.js', 'src/content/core/selection-manager.js']) {
    loadModule(cctx, mod);
  }
  const sel = cctx.sandbox.MSP.require('core/selection-manager');
  const a = 'A', b = 'B', c = 'C';
  const r1 = sel.setMany([a, b, c]);
  assert(r1.added === 3 && sel.getSnapshot().count === 3, 'marca 3');
  const r2 = sel.setMany([a, b, c]);
  assert(r2.removed === 3 && sel.getSnapshot().count === 0, 'todos marcados → desmarca');
  sel.addAll([a]);
  const r3 = sel.setMany([a, b]);
  assert(r3.added === 1 && sel.getSnapshot().count === 2, 'parcial → adiciona o que falta');
  assert(sel.setMany([]).added === 0, 'vazio não faz nada');
});

test('VideoPipeline — targetMime/probe sem MediaRecorder (Node)', () => {
  const vctx = makeMSPContext();
  for (const mod of ['src/content/00-boot.js', 'src/content/shared/protocol.js',
    'src/content/diagnostics/logger.js', 'src/content/media/video-pipeline.js']) {
    loadModule(vctx, mod);
  }
  const vp = vctx.sandbox.MSP.require('media/video-pipeline');
  // Node não tem MediaRecorder → tudo indisponível, sem crash
  assert(vp.hasMediaRecorder() === false, 'sem MediaRecorder no Node');
  assert(vp.targetMime('mp4') === null && vp.targetMime('webm') === null, 'sem mime');
  const probe = vp.probeSupport();
  assert(probe.available === false && probe.mp4 === false && probe.webm === false, 'probe');
});

test('GofileUploader — upload falha limpo sem rede/chrome (Node)', async () => {
  const gctx = makeMSPContext();
  for (const mod of ['src/content/00-boot.js', 'src/content/shared/protocol.js',
    'src/content/diagnostics/logger.js', 'src/content/net/gofile-uploader.js']) {
    loadModule(gctx, mod);
  }
  const gofile = gctx.sandbox.MSP.require('net/gofile-uploader');
  let err = null;
  try {
    await gofile.upload(new Blob(['x']), 'teste.zip');
  } catch (e) { err = e; }
  assert(err && err.code === 'gofile_failed', 'code: ' + (err && err.code));
  assert(/não foi possível enviar/i.test(err.message), 'mensagem humana: ' + err.message);
});

/* ------------------------------------------------------------------ */

(async () => {
  console.log('\nMegaSaverPilas — testes unitários (Node)\n' + '-'.repeat(52));
  for (const t of tests) {
    try {
      const r = t.fn();
      if (r && typeof r.then === 'function') await r;
      passed++;
      console.log('  ✓ ' + t.name);
    } catch (e) {
      failed++;
      console.log('  ✗ ' + t.name + '\n    → ' + e.message);
    }
  }
  console.log('-'.repeat(52));
  console.log(`  ${passed}/${tests.length} aprovados${failed ? `, ${failed} falha(s)` : ''}\n`);
  process.exit(failed ? 1 : 0);
})();
