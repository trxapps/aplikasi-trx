const DEFAULT_WHATSAPP_API_URL =
  'https://axednjikcambzbkxyqpp.supabase.co/functions/v1/whatsapp-api';
const REQUEST_TIMEOUT_MS = 25_000;

const GET_ROUTES = new Set(['/status', '/catalog-feed', '/events']);
const POST_ROUTES = new Set([
  '/send-product',
  '/send-bag',
  '/send-order',
  '/create-order',
  '/sync-catalog',
]);

const json = (res, status, body) => {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.send(JSON.stringify(body));
};

const isAllowedRoute = (method, path) => {
  if (method === 'GET' && GET_ROUTES.has(path)) return true;
  if (method === 'GET' && /^\/orders\/TRX-[A-Z0-9]{4,16}$/i.test(path)) return true;
  return method === 'POST' && POST_ROUTES.has(path);
};

const resolveBaseUrl = (value) => {
  const parsed = new URL(value || DEFAULT_WHATSAPP_API_URL);
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.supabase.co')) {
    throw new Error('TRX_WHATSAPP_API_URL must be an HTTPS Supabase project function URL.');
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, '');
};

export function createWhatsAppProxyHandler({
  baseUrl = process.env.TRX_WHATSAPP_API_URL || DEFAULT_WHATSAPP_API_URL,
  internalSecret = process.env.WHATSAPP_INTERNAL_SECRET || '',
  fetchImpl = globalThis.fetch,
} = {}) {
  return async function whatsappProxyHandler(req, res) {
    const method = String(req.method || 'GET').toUpperCase();
    const requestUrl = new URL(req.url || '/', 'https://vercel.local');
    const prefix = '/api/whatsapp';
    if (requestUrl.pathname !== prefix) {
      return json(res, 404, { ok: false, message: 'WhatsApp API route not found.' });
    }

    const routeParam = req.query?.__whatsapp_path
      ?? requestUrl.searchParams.get('__whatsapp_path')
      ?? '';
    const routeValue = Array.isArray(routeParam) ? routeParam.join('/') : String(routeParam);
    const subPath = routeValue ? (routeValue.startsWith('/') ? routeValue : `/${routeValue}`) : '';
    if (!isAllowedRoute(method, subPath)) {
      if (GET_ROUTES.has(subPath) || POST_ROUTES.has(subPath) || subPath.startsWith('/orders/')) {
        res.setHeader('Allow', 'GET, POST');
        return json(res, 405, { ok: false, message: 'Method not allowed.' });
      }
      return json(res, 404, { ok: false, message: 'WhatsApp API route not found.' });
    }

    let target;
    try {
      target = new URL(resolveBaseUrl(baseUrl) + subPath);
      const forwardedParams = new URLSearchParams(requestUrl.searchParams);
      forwardedParams.delete('__whatsapp_path');
      target.search = forwardedParams.toString();
    } catch {
      return json(res, 500, { ok: false, message: 'WhatsApp API proxy configuration is invalid.' });
    }

    const headers = { Accept: req.headers?.accept || 'application/json' };
    if (internalSecret) headers['x-internal-secret'] = internalSecret;

    const init = {
      method,
      headers,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    };
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      const body = req.body === undefined ? {} : req.body;
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }

    try {
      const upstream = await fetchImpl(target, init);
      const contentType = upstream.headers.get('content-type');
      const disposition = upstream.headers.get('content-disposition');
      const body = await upstream.text();

      res.status(upstream.status);
      if (contentType) res.setHeader('Content-Type', contentType);
      if (disposition) res.setHeader('Content-Disposition', disposition);
      res.setHeader('Cache-Control', 'no-store');
      return res.send(body);
    } catch {
      return json(res, 502, {
        ok: false,
        message: 'Unable to reach Supabase Edge Function whatsapp-api.',
      });
    }
  };
}
