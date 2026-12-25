import test from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsAppProxyHandler } from '../server/whatsapp-proxy.js';

const makeResponse = () => ({
  statusCode: 200,
  headers: {},
  body: undefined,
  setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
  status(code) { this.statusCode = code; return this; },
  send(body) { this.body = body; return this; },
  json(body) { this.body = body; return this; },
});

test('proxies an allowed POST route, query string and JSON body to Supabase', async () => {
  let captured;
  const handler = createWhatsAppProxyHandler({
    baseUrl: 'https://project.supabase.co/functions/v1/whatsapp-api',
    internalSecret: 'preview-shared-secret',
    fetchImpl: async (url, init) => {
      captured = { url: String(url), init };
      return new Response(JSON.stringify({ ok: true, mode: 'sent' }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    },
  });
  const response = makeResponse();
  const payload = { productId: 'iphone-17', qty: 1, target: 'store' };

  await handler({
    method: 'POST',
    url: '/api/whatsapp?__whatsapp_path=send-product&source=storefront',
    body: payload,
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, JSON.stringify({ ok: true, mode: 'sent' }));
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(captured.url, 'https://project.supabase.co/functions/v1/whatsapp-api/send-product?source=storefront');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers['x-internal-secret'], 'preview-shared-secret');
  assert.deepEqual(JSON.parse(captured.init.body), payload);
});

test('proxies GET order lookups and preserves encoded path segments', async () => {
  let target;
  const handler = createWhatsAppProxyHandler({
    baseUrl: 'https://project.supabase.co/functions/v1/whatsapp-api',
    fetchImpl: async (url) => {
      target = String(url);
      return new Response('{"ok":true}', { status: 200 });
    },
  });
  const response = makeResponse();

  await handler({ method: 'GET', url: '/api/whatsapp?__whatsapp_path=orders%2FTRX-AB12&details=1' }, response);

  assert.equal(target, 'https://project.supabase.co/functions/v1/whatsapp-api/orders/TRX-AB12?details=1');
  assert.equal(response.statusCode, 200);
});

test('rejects unknown paths and unsupported methods without contacting Supabase', async () => {
  let fetchCount = 0;
  const handler = createWhatsAppProxyHandler({
    baseUrl: 'https://project.supabase.co/functions/v1/whatsapp-api',
    fetchImpl: async () => { fetchCount += 1; return new Response('{}'); },
  });

  const unknown = makeResponse();
  await handler({ method: 'POST', url: '/api/whatsapp?__whatsapp_path=webhook' }, unknown);
  assert.equal(unknown.statusCode, 404);

  const method = makeResponse();
  await handler({ method: 'DELETE', url: '/api/whatsapp?__whatsapp_path=send-product' }, method);
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.allow, 'GET, POST');
  assert.equal(fetchCount, 0);
});

test('returns a structured 502 when Supabase cannot be reached', async () => {
  const handler = createWhatsAppProxyHandler({
    baseUrl: 'https://project.supabase.co/functions/v1/whatsapp-api',
    fetchImpl: async () => { throw new Error('socket hang up'); },
  });
  const response = makeResponse();

  await handler({ method: 'POST', url: '/api/whatsapp?__whatsapp_path=send-product', body: {} }, response);

  assert.equal(response.statusCode, 502);
  assert.equal(JSON.parse(response.body).ok, false);
  assert.match(JSON.parse(response.body).message, /Supabase Edge Function/);
});
