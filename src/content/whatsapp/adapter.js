/**
 * MegaSaverPilas — WhatsAppAdapter (spec §7)
 * ------------------------------------------
 * Interface conceitual que isola TODA a integração com o WhatsApp Web.
 *
 *   INTEGRAÇÃO COM WHATSAPP -> MODELO INTERNO MEGASAVERPILAS -> EXPORTADORES
 *
 * Se o WhatsApp mudar sua estrutura interna, apenas o adapter muda;
 * ZIP, MP3, metadados, hashes, configurações, nomes e interface permanecem.
 *
 * Implementações:
 *   - whatsapp/wa-js-adapter.js  (primária, via wa-js / MAIN world)
 *   - whatsapp/dom-adapter.js    (fallback estrutural via DOM)
 */
MSP.register('whatsapp/adapter', function (M) {
  'use strict';

  /**
   * Interface (spec §7):
   *   getCurrentChat():        Promise<ChatInfo>
   *   getSelectedMessages():  Promise<MessageRef[]>
   *   getMessage(id):          Promise<MessageInfo>
   *   downloadMedia(id):       Promise<Blob>
   *   getContact(id):          Promise<ContactInfo>
   *   getChat(id):             Promise<ChatInfo>
   */

  var registry = { current: null };

  function set(adapter) {
    registry.current = adapter;
  }

  function get() {
    if (!registry.current) throw new Error('nenhum WhatsAppAdapter registrado');
    return registry.current;
  }

  return { set: set, get: get };
});
