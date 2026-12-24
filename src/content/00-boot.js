/**
 * MegaSaverPilas — Boot do namespace MSP
 * --------------------------------------
 * Sistema mínimo de módulos (register/require) que permite concatenar os
 * arquivos-fonte de src/content/ em um único bundle clássico, sem etapa de
 * build e sem poluir o contexto da página (mundo ISOLATED).
 */
var MSP = (function () {
  'use strict';

  var registry = Object.create(null);
  var cache = Object.create(null);
  var loading = [];

  function register(name, factory) {
    if (name in registry) {
      throw new Error('[MSP] módulo duplicado: ' + name);
    }
    registry[name] = factory;
  }

  function require(name) {
    if (name in cache) return cache[name];
    var factory = registry[name];
    if (!factory) {
      throw new Error('[MSP] módulo não registrado: ' + name);
    }
    loading.push(name);
    var api;
    try {
      api = factory({ require: require });
    } finally {
      loading.pop();
    }
    if (loading.length && api && typeof api.then === 'function') {
      console.warn('[MSP] módulo retornou promise durante carga: ' + name);
    }
    cache[name] = api;
    return api;
  }

  function list() {
    return Object.keys(registry).sort();
  }

  return { register: register, require: require, list: list };
})();

/* Detecta injeção dupla (ex.: context menu reinjeta o bundle). */
if (typeof window.__MSP_CONTENT_LOADED__ !== 'undefined') {
  console.info('[MegaSaverPilas] bundle já carregado nesta página — ignorando reinjeção.');
  /* Os módulos abaixo ainda serão registrados apenas se ainda não existirem;
     o 99-main.js interrompe a inicialização dupla. */
}
window.__MSP_CONTENT_LOADED__ = true;
