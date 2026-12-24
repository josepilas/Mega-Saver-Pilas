/**
 * MegaSaverPilas — Relatório hashes.sha256 (spec §23)
 * ---------------------------------------------------
 * Formato compatível com `sha256sum -c`:
 *   <hash minúsculo><2 espaços><caminho relativo>
 */
MSP.register('reports/hashes-report', function (M) {
  'use strict';

  var sha256 = M.require('hashing/sha256');

  /**
   * @param {Array<{hash: string, path: string}>} entries
   */
  function render(entries) {
    return entries
      .filter(function (e) { return e && e.hash && e.path; })
      .map(function (e) {
        return e.hash.toLowerCase() + '  ' + e.path;
      })
      .join('\n') + '\n';
  }

  /** Calcula hash de um Blob e devolve entrada pronta. */
  async function entryForBlob(blob, path) {
    var hash = await sha256.hashBlob(blob);
    return { hash: hash, path: path };
  }

  return { render: render, entryForBlob: entryForBlob };
});
