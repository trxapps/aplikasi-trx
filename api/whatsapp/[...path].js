import { createWhatsAppProxyHandler } from '../../server/whatsapp-proxy.js';

const handler = createWhatsAppProxyHandler();

export default async function whatsappHandler(req, res) {
  return handler(req, res);
}
