/**
 * MegaSaverPilas — Offscreen document
 * -----------------------------------
 * Recria Blobs a partir dos blocos recebidos do service worker e devolve
 * um blob URL válido no contexto da extensão (o SW não possui
 * URL.createObjectURL).
 *
 * Recebe mensagens com { target: 'offscreen', type: 'OFFSCREEN_ASSEMBLE' ... }.
 */

const created = [];

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;

  if (msg.type === 'OFFSCREEN_ASSEMBLE') {
    try {
      const chunks = (msg.chunks || []).filter(Boolean);
      if (!chunks.length) throw new Error('nenhum bloco recebido');
      const blob = new Blob(chunks, { type: msg.mimeType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      created.push(url);
      if (created.length > 8) {
        const old = created.shift();
        URL.revokeObjectURL(old);
      }
      sendResponse({ ok: true, url, size: blob.size });
    } catch (e) {
      sendResponse({ ok: false, error: String((e && e.message) || e) });
    }
    return false;
  }

  if (msg.type === 'OFFSCREEN_REVOKE') {
    try {
      URL.revokeObjectURL(msg.url);
      const i = created.indexOf(msg.url);
      if (i >= 0) created.splice(i, 1);
      sendResponse({ ok: true });
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message) });
    }
    return false;
  }

  return false;
});
