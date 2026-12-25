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
});

test('catch-all path proxies an allowed POST route, query string and JSON body', async () => {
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
    url: '/api/whatsapp/send-product?source=storefront',
    body: payload,
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body, JSON.stringify({ ok: true, mode: 'sent' }));
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(captured.url, 'https://project.supabase.co/functions/v1/whatsapp-api/send-product?source=storefront');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers['x-internal-secret'], 'preview-shared-secret');
  assert.deepEqual(JSON.parse(captured.init.body), payload);
});

test('catch-all path proxies GET order lookups with path segments intact', async () => {
  let target;
  const handler = createWhatsAppProxyHandler({
    baseUrl: 'https://project.supabase.co/functions/v1/whatsapp-api',
    fetchImpl: async (url) => {
      target = String(url);
      return new Response('{"ok":true}', { status: 200 });
    },
  });
  const response = makeResponse();

  await handler({ method: 'GET', url: '/api/whatsapp/orders/TRX-AB12?details=1' }, response);

  assert.equal(target, 'https://project.supabase.co/functions/v1/whatsapp-api/orders/TRX-AB12?details=1');
  assert.equal(response.statusCode, 200);
});

test('supports every frontend GET and POST route through the catch-all path', async () => {
  const calls = [];
  const handler = createWhatsAppProxyHandler({
    baseUrl: 'https://project.supabase.co/functions/v1/whatsapp-api',
    fetchImpl: async (url, init) => {
      calls.push({ path: new URL(url).pathname, method: init.method });
      return new Response('{}', { status: 200 });
    },
  });
  const routes = [
    ['/status', 'GET'],
    ['/catalog-feed', 'GET'],
    ['/events', 'GET'],
    ['/orders/TRX-AB12', 'GET'],
    ['/send-product', 'POST'],
    ['/send-bag', 'POST'],
    ['/send-order', 'POST'],
    ['/create-order', 'POST'],
    ['/sync-catalog', 'POST'],
  ];

  for (const [path, method] of routes) {
    const response = makeResponse();
    await handler({ method, url: `/api/whatsapp${path}`, body: {} }, response);
    assert.equal(response.statusCode, 200, `${method} ${path}`);
  }
  assert.equal(calls.length, routes.length);
});

test('rejects unknown, malformed and traversal paths without contacting Supabase', async () => {
  let fetchCount = 0;
  const handler = createWhatsAppProxyHandler({
    baseUrl: 'https://project.supabase.co/functions/v1/whatsapp-api',
    fetchImpl: async () => { fetchCount += 1; return new Response('{}'); },
  });

  for (const url of [
    '/api/whatsapp/webhook',
    '/api/whatsapp/orders/TRX-AB12/extra',
    '/api/whatsapp/%2e%2e/status',
    '/api/whatsapp/%2Fstatus',
    '/api/whatsapp/',
  ]) {
    const response = makeResponse();
    await handler({ method: 'GET', url }, response);
    assert.equal(response.statusCode, 404, url);
  }

  const method = makeResponse();
  await handler({ method: 'DELETE', url: '/api/whatsapp/send-product' }, method);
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

  await handler({ method: 'POST', url: '/api/whatsapp/send-product', body: {} }, response);

  assert.equal(response.statusCode, 502);
  assert.equal(JSON.parse(response.body).ok, false);
  assert.match(JSON.parse(response.body).message, /Supabase Edge Function/);
});
