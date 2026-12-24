/**
 * MegaSaverPilas — Test Runner (auto-teste do pipeline)
 * -----------------------------------------------------
 * Executado pela página src/ui/test-harness.html (extensão ou standalone).
 * Valida: decode → MP3 → ID3 → SHA-256 → ZIP → relatórios, sem WhatsApp.
 *
 * Expõe window.__MSP_RUN_TESTS__(callbacks) e window.__MSP_TEST_RESULT__.
 */

/* ---- utilidades de teste ---- */

var __MSP_TESTS__ = [];

/* Versão dinâmica (evita quebrar testes ao bumpar a versão) */
var VER = (typeof MSP !== 'undefined')
  ? MSP.require('shared/protocol').EXT_VERSION
  : '0.0.0';

function test(name, fn) {
  __MSP_TESTS__.push({ name: name, fn: fn });
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'asserção falhou');
}

function approx(a, b, tolerance, message) {
  if (Math.abs(a - b) > tolerance) {
    throw new Error((message || 'valores divergem') + ': ' + a + ' ≠ ' + b + ' (tol. ' + tolerance + ')');
  }
}

/* ---- síntese de WAV (para testar decode sem WhatsApp) ---- */

function synthWav(freq, durationSec, sampleRate) {
  sampleRate = sampleRate || 44100;
  var n = Math.floor(durationSec * sampleRate);
  var samples = new Float32Array(n);
  for (var i = 0; i < n; i++) {
    // onda com envelope para evitar clicks
    var env = Math.min(1, i / (sampleRate * 0.01), (n - i) / (sampleRate * 0.01));
    samples[i] = Math.sin(2 * Math.PI * freq * (i / sampleRate)) * 0.6 * env;
  }
  var bytesPerSample = 2;
  var dataSize = n * bytesPerSample;
  var buf = new ArrayBuffer(44 + dataSize);
  var v = new DataView(buf);
  function wstr(off, s) { for (var k = 0; k < s.length; k++) v.setUint8(off + k, s.charCodeAt(k)); }
  wstr(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); wstr(8, 'WAVE');
  wstr(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * bytesPerSample, true);
  v.setUint16(32, bytesPerSample, true); v.setUint16(34, 16, true);
  wstr(36, 'data'); v.setUint32(40, dataSize, true);
  for (var j = 0; j < n; j++) {
    var s = Math.max(-1, Math.min(1, samples[j]));
    v.setInt16(44 + j * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/* ---- parser ID3 mínimo (para verificação) ---- */

function parseId3(bytes) {
  var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!(u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33)) {
    throw new Error('sem tag ID3');
  }
  var size = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
  var pos = 10;
  var end = 10 + size;
  var frames = {};

  function readString(posOff, terminated, absEnd) {
    var i = posOff;
    var out = '';
    var limit = Math.min(absEnd == null ? u8.length : absEnd, u8.length);
    if (u8[i] === 0xff && u8[i + 1] === 0xfe) i += 2; // BOM LE
    while (i + 1 < limit) {
      if (terminated && u8[i] === 0 && u8[i + 1] === 0) return { text: out, next: i + 2 };
      var code = u8[i] | (u8[i + 1] << 8);
      out += String.fromCharCode(code);
      i += 2;
    }
    return { text: out, next: i };
  }

  while (pos + 10 <= end) {
    var id = String.fromCharCode(u8[pos], u8[pos + 1], u8[pos + 2], u8[pos + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    var frameSize = (u8[pos + 4] << 24) | (u8[pos + 5] << 16) | (u8[pos + 6] << 8) | u8[pos + 7];
    var bodyStart = pos + 10;
    var value = null;

    if (id === 'TXXX') {
      var rest = readString(bodyStart + 1, true, bodyStart + frameSize);
      var val = readString(rest.next, false, bodyStart + frameSize);
      frames['TXXX:' + rest.text] = val.text;
    } else if (id === 'COMM') {
      var lang = String.fromCharCode(u8[bodyStart + 1], u8[bodyStart + 2], u8[bodyStart + 3]);
      var rest2 = readString(bodyStart + 4, true, bodyStart + frameSize);
      var val2 = readString(rest2.next, false, bodyStart + frameSize);
      frames['COMM:' + lang] = val2.text;
    } else if (id[0] === 'T') {
      var v = readString(bodyStart + 1, false, bodyStart + frameSize);
      frames[id] = v.text;
    }
    pos = bodyStart + frameSize;
  }
  return { size: size, frames: frames };
}

/* ==================================================================== */

test('Sanidade dos módulos MSP', function () {
  var required = [
    'shared/protocol', 'diagnostics/logger', 'settings/defaults', 'settings/settings-store',
    'settings/filename-sanitizer', 'settings/filename-template', 'hashing/sha256',
    'metadata/metadata-normalizer', 'metadata/id3-writer', 'audio/audio-decoder',
    'audio/audio-encoder', 'audio/audio-joiner', 'media/media-store',
    'core/ordering-engine', 'core/selection-manager', 'core/message-resolver',
    'core/processing-queue', 'core/export-manager', 'exporters/zip-exporter',
    'exporters/combined-mp3-exporter', 'reports/manifest-report', 'reports/csv-report',
    'reports/hashes-report', 'reports/readme-report', 'whatsapp/adapter',
    'whatsapp/bridge-client', 'whatsapp/wa-js-adapter', 'whatsapp/dom-adapter',
    'whatsapp/compatibility', 'ui/selection-ui', 'ui/floating-toolbar',
    'ui/progress-panel', 'ui/notifications', 'test/samples'
  ];
  var missing = required.filter(function (name) {
    return MSP.list().indexOf(name) < 0;
  });
  assert(missing.length === 0, 'módulos ausentes: ' + missing.join(', '));
});

test('Sanitização de nomes (Windows, spec §13)', function () {
  var s = MSP.require('settings/filename-sanitizer');
  assert(s.sanitizeName('João / Escritório ⚖️') === 'João - Escritório ⚖️',
    'esperado "João - Escritório ⚖️", obtido: ' + s.sanitizeName('João / Escritório ⚖️'));
  assert(s.sanitizeName('a:b*c?d"e<f>g|h\\i') === 'a-b-c-d-e-f-g-h - i',
    'caracteres proibidos: ' + s.sanitizeName('a:b*c?d"e<f>g|h\\i'));
  assert(s.sanitizeName('CON') === '_CON', 'nome reservado Windows');
  assert(s.sanitizeName('  arquivo...  ') === 'arquivo', 'trim de pontos/fim');
  assert(s.sanitizeName('') === 'sem-nome', 'fallback vazio');
  var long = new Array(300).join('x');
  assert(s.lengthInCodePoints(s.sanitizeName(long)) <= 120, 'truncagem');
  var emoji = s.sanitizeName('áudio 🔊🎉 do Marcos');
  assert(emoji.indexOf('🔊') >= 0 && emoji.indexOf('🎉') >= 0, 'emojis preservados: ' + emoji);
});

test('Template de nomes (spec §12)', function () {
  var t = MSP.require('settings/filename-template');
  var settings = MSP.require('settings/defaults').resolveSettings(null, null);
  var msg = {
    timestamp: 1789180338, // 2026-09-12 14:32:18 UTC-3 (aprox. local pode variar)
    senderName: 'Marcos Patrick', chatName: 'Trabalho', type: 'ptt', messageId: '3EB0', duration: 47
  };
  var name = t.render(msg, settings, 1);
  assert(/^001_Marcos Patrick_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(name),
    'padrão {seq}_{sender}_{date}_{time}: ' + name);
  var alt = MSP.require('settings/defaults').applyOverlay(
    MSP.require('settings/defaults').deepClone(settings),
    { files: { template: 'audio_{sender}_{seq}', digits: 2 } });
  assert(t.render(msg, alt, 7) === 'audio_Marcos Patrick_07', 'template alternativo: ' + t.render(msg, alt, 7));
});

test('Ordenação cronológica (spec §11)', function () {
  var ordering = MSP.require('core/ordering-engine');
  var msgs = [
    { messageId: 'd', timestamp: 500 }, { messageId: 'b', timestamp: 100 },
    { messageId: 'c', timestamp: 300 }, { messageId: 'a', timestamp: 100 }
  ];
  var sorted = ordering.sort(msgs, 'chronological');
  assert(sorted.map(function (m) { return m.messageId; }).join(',') === 'a,b,c,d',
    'esperado a,b,c,d — obtido ' + sorted.map(function (m) { return m.messageId; }).join(','));
  assert(sorted[0].sequence === 1 && sorted[3].sequence === 4, 'sequências atribuídas');
});

test('SHA-256 (Web Crypto, vetores conhecidos)', async function () {
  var sha = MSP.require('hashing/sha256');
  var h1 = await sha.hashString('abc');
  assert(h1 === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    'vetor "abc": ' + h1);
  var h2 = await sha.hashString('');
  assert(h2 === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    'vetor vazio: ' + h2);
  var blob = new Blob([new Uint8Array([1, 2, 3, 4])]);
  var h3 = await sha.hashBlob(blob);
  assert(/^[0-9a-f]{64}$/.test(h3), 'hash de blob em hex: ' + h3);
});

test('MetadataNormalizer (modelo interno, spec §10)', function () {
  var n = MSP.require('metadata/metadata-normalizer');
  var msg = n.normalize({
    messageId: '3EB0', chatId: '5511@c.us', chatName: 'Marcos', senderName: 'Fábio',
    fromMe: false, type: 'ptt', timestamp: 1789180338, duration: 47.21,
    mimeType: 'audio/ogg; codecs=opus'
  });
  assert(msg.direction === 'incoming' && msg.type === 'ptt');
  assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(msg.datetimeISO),
    'datetimeISO: ' + msg.datetimeISO);
  assert(n.formatDuration(47.21) === '00:47', 'formatDuration: ' + n.formatDuration(47.21));
  assert(n.formatDuration(3671) === '01:01:11', 'formatDuration longo');
});

test('ID3v2.3 — escrita e leitura (spec §18)', function () {
  var id3 = MSP.require('metadata/id3-writer');
  var mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00].concat(new Array(400).fill(0)));
  var out = id3.writeTo(mp3, {
    title: 'Áudio WhatsApp 001',
    artist: 'Marcos Patrick',
    album: 'WhatsApp - Trabalho',
    genre: 'WhatsApp',
    track: { n: 1, total: 15 },
    year: '2026',
    comment: 'Mensagem exportada pelo MegaSaverPilas',
    commentDescription: 'MegaSaverPilas',
    language: 'POR',
    encoder: 'MegaSaverPilas ' + VER,
    custom: {
      WHATSAPP_MESSAGE_ID: '3EB0XYZ',
      WHATSAPP_CHAT_NAME: 'Trabalho',
      MEGASAVERPILAS_VERSION: VER
    }
  });
  var parsed = parseId3(out);
  assert(parsed.frames.TIT2 === 'Áudio WhatsApp 001', 'TIT2: ' + parsed.frames.TIT2);
  assert(parsed.frames.TPE1 === 'Marcos Patrick', 'TPE1: ' + parsed.frames.TPE1);
  assert(parsed.frames.TALB === 'WhatsApp - Trabalho', 'TALB');
  assert(parsed.frames.TRCK === '1/15', 'TRCK: ' + parsed.frames.TRCK);
  assert(parsed.frames.TYER === '2026', 'TYER');
  assert(parsed.frames['TXXX:WHATSAPP_MESSAGE_ID'] === '3EB0XYZ', 'TXXX custom');
  assert(parsed.frames['TXXX:MEGASAVERPILAS_VERSION'] === VER, 'TXXX versão');
  assert(parsed.frames.TENC === 'MegaSaverPilas ' + VER, 'TENC (spec §46)');
  assert(out.length === parsed.size + 10 + mp3.length, 'tamanho consistente');
  // MP3 original permanece após a tag
  assert(out[parsed.size + 10] === 0xff && out[parsed.size + 11] === 0xfb, 'mpeg frames intactos');
});

test('Decoder Web Audio — WAV sintético', async function () {
  var decoder = MSP.require('audio/audio-decoder');
  var wav = synthWav(440, 1.0, 44100);
  var decoded = await decoder.decode(wav);
  approx(decoded.duration, 1.0, 0.05, 'duração do WAV');
  assert(decoded.channels === 1 && decoded.sampleRate === 44100, 'canais/taxa');
});

test('Decoder Web Audio — OGG/Opus real (amostra ffmpeg)', async function () {
  var decoder = MSP.require('audio/audio-decoder');
  var samples = MSP.require('test/samples');
  var b64 = samples.sample1; // 1.0s @ 440Hz
  var bin = atob(b64);
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  assert(bytes[0] === 0x4f && bytes[1] === 0x67, 'assinatura OGG (OggS)');
  var blob = new Blob([bytes], { type: 'audio/ogg' });
  var decoded = await decoder.decode(blob);
  approx(decoded.duration, 1.0, 0.12, 'duração do OGG');
});

test('Encoder lamejs — WAV → MP3 → re-decode (loop completo)', async function () {
  var decoder = MSP.require('audio/audio-decoder');
  var encoder = MSP.require('audio/audio-encoder');
  var wav = synthWav(660, 0.8, 44100);
  var decoded = await decoder.decode(wav);
  var encoded = await encoder.encodeAudioBuffer(decoded.buffer, { bitrate: 192 });
  assert(encoded.bytes.length > 2000, 'MP3 tem conteúdo (' + encoded.bytes.length + ' bytes)');
  assert(encoded.bytes[0] === 0xff && (encoded.bytes[1] & 0xe0) === 0xe0,
    'header MPEG válido: ' + encoded.bytes[0].toString(16) + ' ' + encoded.bytes[1].toString(16));
  var redecoded = await decoder.decode(encoded.blob);
  approx(redecoded.duration, 0.8, 0.1, 'duração do MP3 re-decodificado');
});

test('Encoder lamejs — OGG/Opus → MP3 (caminho real do WhatsApp)', async function () {
  var decoder = MSP.require('audio/audio-decoder');
  var encoder = MSP.require('audio/audio-encoder');
  var samples = MSP.require('test/samples');
  var bin = atob(samples.sample3); // 1.3s @ 330Hz
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  var decoded = await decoder.decode(new Blob([bytes], { type: 'audio/ogg' }));
  var encoded = await encoder.encodeAudioBuffer(decoded.buffer, { bitrate: 192 });
  var redecoded = await decoder.decode(encoded.blob);
  approx(redecoded.duration, 1.3, 0.15, 'duração do MP3 (OGG→MP3)');
});

test('AudioJoiner — concatenação com silêncio (spec §17)', async function () {
  var decoder = MSP.require('audio/audio-decoder');
  var joiner = MSP.require('audio/audio-joiner');
  var b1 = (await decoder.decode(synthWav(440, 1.0, 44100))).buffer;
  var b2 = (await decoder.decode(synthWav(660, 0.7, 48000))).buffer; // taxa diferente!
  var joined = await joiner.join([b1, b2], 500);
  // 1.0 + 0.5 (silêncio) + 0.7 (resample não altera duração) = 2.2s
  approx(joined.pcm.length / joined.sampleRate, 2.2, 0.08, 'duração concatenada');
  assert(joined.indexes.length === 2, 'índices');
  approx(joined.indexes[0], 0, 0.01, 'início do 1º');
  approx(joined.indexes[1], 1.5, 0.05, 'início do 2º (após silêncio)');
  var mp3 = await joiner.encodeJoined(joined, 128);
  var redecoded = await decoder.decode(mp3);
  approx(redecoded.duration, 2.2, 0.12, 'duração do MP3 único');
});

test('CSV index.csv — BOM + separador ";" (spec §24)', function () {
  var csv = MSP.require('reports/csv-report');
  var settings = MSP.require('settings/defaults').resolveSettings(null, null);
  var n = MSP.require('metadata/metadata-normalizer');
  var msgs = [
    n.normalize({ messageId: 'A', chatName: 'C', senderName: 'Marcos', type: 'ptt', timestamp: 1789180338, duration: 47 }),
    n.normalize({ messageId: 'B', chatName: 'C', senderName: 'Fábio;Teste', type: 'audio', timestamp: 1789180541, duration: 73 })
  ];
  msgs[0].sequence = 1; msgs[1].sequence = 2;
  var job = { items: [
    { seq: 1, message: msgs[0], state: 'ready', hash: 'abc'.repeat(21) + 'a', durationDecoded: 47 },
    { seq: 2, message: msgs[1], state: 'failed', reason: 'media_unavailable', hash: null, durationDecoded: null }
  ]};
  var text = csv.renderIndex(job, { files: { 1: { mp3: 'MP3/001_Marcos.mp3' } }, digits: 3 });
  assert(text.charCodeAt(0) === 0xfeff, 'BOM UTF-8 presente');
  assert(text.indexOf('Sequência;Remetente;Conversa;Data;Hora;Duração') >= 0, 'cabeçalho');
  assert(text.indexOf('001;Marcos') >= 0, 'linha 1');
  assert(text.indexOf('"Fábio;Teste"') >= 0, 'escape de ponto-e-vírgula');
  assert(text.indexOf('erro: media_unavailable') >= 0, 'status de erro registrado');
});

test('manifest.json — estrutura (spec §22, §28)', function () {
  var manifest = MSP.require('reports/manifest-report');
  var settings = MSP.require('settings/defaults').resolveSettings(null, null);
  var n = MSP.require('metadata/metadata-normalizer');
  var msg = n.normalize({ messageId: '3EB0', chatId: '5511@c.us', chatName: 'Marcos',
    senderName: 'Fábio', type: 'ptt', timestamp: 1789180338, duration: 47.21,
    mimeType: 'audio/ogg; codecs=opus' });
  msg.sequence = 1;
  var job = { items: [
    { seq: 1, message: msg, state: 'ready', hash: 'deadbeef', originalSize: 3942,
      mp3Size: 20000, durationDecoded: 47.3, originalExt: '.ogg' }
  ]};
  var text = manifest.render(job, { settings: settings, files: {
    1: { mp3: 'MP3/001_Fabio.mp3', original: 'ORIGINAL/001_ptt_original.ogg' }
  }, chat: { id: '5511@c.us', name: 'Marcos' }, preset: 'preservation' });
  var parsed = JSON.parse(text);
  assert(parsed.application === 'MegaSaverPilas', 'application');
  assert(parsed.version === VER, 'version (esperado ' + VER + ')');
  assert(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(parsed.exported_at), 'exported_at ISO');
  assert(parsed.items[0].sha256 === 'deadbeef', 'sha256 do original');
  assert(parsed.items[0].mime === 'audio/ogg; codecs=opus', 'mime');
  assert(parsed.items[0].original_file === 'ORIGINAL/001_ptt_original.ogg', 'original_file');
});

test('hashes.sha256 — formato sha256sum (spec §23)', function () {
  var hashes = MSP.require('reports/hashes-report');
  var text = hashes.render([
    { hash: 'ABCDEF0123'.repeat(6) + 'abcd', path: 'ORIGINAL/001_ptt_original.ogg' },
    { hash: '1234567890'.repeat(6) + '1234', path: 'MP3/001_Marcos.mp3' }
  ]);
  var lines = text.trim().split('\n');
  assert(lines.length === 2, 'duas linhas');
  assert(lines[0].indexOf('  ORIGINAL/001_ptt_original.ogg') > 0, 'formato duplo-espaço');
  assert(lines[0].split('  ')[0] === lines[0].split('  ')[0].toLowerCase(), 'hash minúsculo');
});

test('MediaStore IndexedDB — round-trip de blobs', async function () {
  var store = MSP.require('media/media-store');
  var blob = new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'audio/ogg' });
  await store.put('test:key:1', blob, { hello: 'world' });
  var rec = await store.get('test:key:1');
  assert(rec && rec.blob instanceof Blob, 'blob recuperado');
  var bytes = new Uint8Array(await rec.blob.arrayBuffer());
  assert(bytes[0] === 9 && bytes[3] === 6, 'conteúdo intacto');
  await store.remove('test:key:1');
  var gone = await store.get('test:key:1');
  assert(gone === null, 'removido');
});

test('ZIP completo — estrutura do modo preservação (spec §21, §48)', async function () {
  var decoder = MSP.require('audio/audio-decoder');
  var encoder = MSP.require('audio/audio-encoder');
  var id3 = MSP.require('metadata/id3-writer');
  var zipExporter = MSP.require('exporters/zip-exporter');
  var queue = MSP.require('core/processing-queue');
  var mediaStore = MSP.require('media/media-store');
  var defaults = MSP.require('settings/defaults');
  var n = MSP.require('metadata/metadata-normalizer');
  var samples = MSP.require('test/samples');

  var settings = defaults.resolveSettings(null, null);
  settings.zip.includeOriginal = true; // modo preservação

  var msgs = [];
  var job = queue.newJob({ id: '5511@c.us', name: 'Marcos' }, []);
  var sampleKeys = ['sample1', 'sample2', 'sample3'];
  var durations = [1.0, 0.7, 1.3];

  for (var i = 0; i < sampleKeys.length; i++) {
    var bin = atob(samples[sampleKeys[i]]);
    var bytes = new Uint8Array(bin.length);
    for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
    var original = new Blob([bytes], { type: 'audio/ogg' });

    var msg = n.normalize({
      messageId: '3EB0' + i, chatId: '5511@c.us', chatName: 'Marcos',
      senderName: i % 2 ? 'Fábio' : 'Marcos Patrick', fromMe: i % 2 === 0 ? false : false,
      type: 'ptt', timestamp: 1789180338 + i * 140, duration: durations[i],
      mimeType: 'audio/ogg; codecs=opus'
    });
    msg.sequence = i + 1;

    // processa manualmente (sem WhatsApp): download->hash->convert->id3->store
    var sha = MSP.require('hashing/sha256');
    var hash = await sha.hashBlob(original);
    var decoded = await decoder.decode(original);
    var encoded = await encoder.encodeAudioBuffer(decoded.buffer, { bitrate: 128 });
    var tags = id3.tagsForMessage(msg, i + 1, 3, settings);
    var mp3Bytes = id3.writeTo(encoded.bytes, tags);
    var mp3Blob = new Blob([mp3Bytes], { type: 'audio/mpeg' });

    await mediaStore.put(queue.jobKey(job, i + 1, 'original'), original, {});
    await mediaStore.put(queue.jobKey(job, i + 1, 'mp3'), mp3Blob, {});

    job.items.push({
      seq: i + 1, message: msg, state: 'ready', error: null, reason: null,
      hash: hash, originalSize: original.size, mp3Size: mp3Blob.size,
      durationDecoded: decoded.duration, originalExt: '.ogg'
    });
  }

  var result = await zipExporter.build(job, {
    mode: 'preservation',
    settings: settings,
    chat: { id: '5511@c.us', name: 'Marcos' },
    unsupported: []
  }, {});

  assert(/\.zip$/.test(result.filename), 'nome do zip: ' + result.filename);
  assert(result.blob.size > 5000, 'zip com conteúdo (' + result.blob.size + ' bytes)');

  // Verificação do conteúdo via JSZip
  var JSZipLib = JSZip;
  var zip = await JSZipLib.loadAsync(result.blob);
  var names = Object.keys(zip.files).sort();
  var hasFolder = function (prefix) {
    return names.some(function (nm) { return nm.indexOf(prefix) === 0; });
  };
  assert(hasFolder('ORIGINAL/'), 'pasta ORIGINAL/');
  assert(hasFolder('MP3/'), 'pasta MP3/');
  assert(hasFolder('metadata/manifest.json'), 'metadata/manifest.json');
  assert(hasFolder('metadata/index.csv'), 'metadata/index.csv');
  assert(hasFolder('metadata/hashes.sha256'), 'metadata/hashes.sha256');
  assert(names.indexOf('README.txt') >= 0, 'README.txt');

  // data da entrada = timestamp da mensagem (spec §20)
  // v0.2.2: filtra ARQUIVOS (a entrada de pasta "MP3/" tem date=now por
  // design e, ordenada antes dos arquivos, fazia o teste falhar ~2 dias
  // depois da data fixa das mensagens — falso negativo por deriva temporal)
  var mp3Files = names.filter(function (nm) {
    return nm.indexOf('MP3/') === 0 && !zip.files[nm].dir;
  });
  var first = zip.files[mp3Files[0]];
  var entryDate = first.date;
  assert(Math.abs(entryDate.getTime() - 1789180338000) < 60000,
    'data da entrada = timestamp da mensagem: ' + entryDate.toISOString());

  var manifestText = await zip.files['metadata/manifest.json'].async('string');
  var manifest = JSON.parse(manifestText);
  assert(manifest.items.length === 3, 'manifest com 3 itens');
  assert(manifest.items[0].sha256 && /^[0-9a-f]{64}$/.test(manifest.items[0].sha256), 'hash no manifest');

  var hashesText = await zip.files['metadata/hashes.sha256'].async('string');
  assert(hashesText.split('\n').filter(function (l) { return l.trim(); }).length === 6,
    'hashes: 3 originais + 3 mp3');

  // limpeza
  await mediaStore.clearJob(job.id);
});

test('Protocolo — paridade bundle x ES module', async function () {
  var bundled = MSP.require('shared/protocol');
  // import() em script clássico resolve relativo ao bundle (raiz da extensão)
  var es = await import('./src/shared/protocol-es.js');
  var a = JSON.parse(JSON.stringify(bundled));
  var b = JSON.parse(JSON.stringify(es.PROTOCOL));
  var ka = Object.keys(a).sort();
  var kb = Object.keys(b).sort();
  assert(ka.join(',') === kb.join(','), 'chaves divergentes: ' +
    ka.filter(function (k) { return kb.indexOf(k) < 0; }).concat(
      kb.filter(function (k) { return ka.indexOf(k) < 0; })).join(','));
  ka.forEach(function (k) {
    assert(a[k] === b[k], 'valor divergente para ' + k + ': ' + a[k] + ' ≠ ' + b[k]);
  });
});

/* ==================================================================== */

window.__MSP_RUN_TESTS__ = async function (callbacks) {
  var passed = 0, failed = 0, total = __MSP_TESTS__.length;

  for (var i = 0; i < __MSP_TESTS__.length; i++) {
    var t = __MSP_TESTS__[i];
    var entry = { name: t.name, pass: false, detail: '' };
    try {
      var result = t.fn();
      if (result && typeof result.then === 'function') await result;
      entry.pass = true;
      passed++;
    } catch (e) {
      entry.detail = String((e && e.message) || e);
      failed++;
      console.error('[teste] ' + t.name, e);
    }
    if (callbacks && callbacks.log) callbacks.log(entry);
  }

  var summary = { passed: passed, failed: failed, total: total };
  if (callbacks && callbacks.summary) callbacks.summary(summary);
  window.__MSP_TEST_RESULT__ = summary;
  return summary;
};
