/**
 * MegaSaverPilas — Notificações (toasts discretos dentro do WhatsApp Web)
 */
MSP.register('ui/notifications', function (M) {
  'use strict';

  var host = null;
  var shadow = null;

  function ensure() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'msp-notify-host';
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent = [
      ':host { all: initial; }',
      '.wrap { position: fixed; top: 16px; left: 50%; transform: translateX(-50%);',
      '  z-index: 2147483000; display: flex; flex-direction: column; gap: 8px; align-items: center; }',
      '.toast { background: #0b141a; color: #e9edef; padding: 10px 16px; border-radius: 10px;',
      '  box-shadow: 0 6px 24px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.06);',
      '  font: 13px/1.4 system-ui, "Segoe UI", Roboto, sans-serif; max-width: 420px;',
      '  animation: pop .18s ease; }',
      '.toast.info { border-left: 3px solid #25d366; }',
      '.toast.warn { border-left: 3px solid #f0b132; }',
      '.toast.error { border-left: 3px solid #e54d42; }',
      '@keyframes pop { from { opacity: 0; transform: translateY(-6px); } }'
    ].join('\n');
    shadow.appendChild(style);
    var wrap = document.createElement('div');
    wrap.className = 'wrap';
    shadow.appendChild(wrap);
  }

  function toast(message, kind, ms) {
    ensure();
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || 'info');
    el.textContent = String(message);
    shadow.querySelector('.wrap').appendChild(el);
    setTimeout(function () {
      el.style.transition = 'opacity .3s';
      el.style.opacity = '0';
      setTimeout(function () { el.remove(); }, 320);
    }, ms || 3200);
  }

  return {
    info: function (msg) { toast(msg, 'info'); },
    warn: function (msg) { toast(msg, 'warn', 4200); },
    error: function (msg) { toast(msg, 'error', 5200); }
  };
});
