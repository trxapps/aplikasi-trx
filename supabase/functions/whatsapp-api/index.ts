// Supabase Edge Function: whatsapp-api
// Hosts TRX Online Store WhatsApp Cloud API routes directly on Supabase:
//   GET  /status
//   GET  /catalog-feed (?format=csv)
//   GET  /events
//   POST /send-product
//   POST /send-bag
//   POST /send-order
//   POST /sync-catalog

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

interface ApiVariant {
  id: string;
  meta_product_id?: string | null;
  color?: string | null;
  image_link?: string | null;
  additional_image_link?: string[] | string | null;
  size?: string | null;
  price: number | string | null;
  sale_price?: number | string | null;
  quantity_to_sell_on_facebook?: number | null;
  availability?: string | null;
}

interface ApiProduct {
  item_group_id: string;
  title: string | null;
  description?: string | null;
  availability?: string | null;
  condition?: string | null;
  link?: string | null;
  brand?: string | null;
  product_type?: string | null;
  variants?: ApiVariant[];
}

interface ApiProductsResponse {
  data?: ApiProduct[];
  pagination?: {
    has_more?: boolean;
    cursors?: { before?: string; after?: string };
  };
}

interface CatalogFeedItem {
  id: string;
  item_group_id: string;
  title: string;
  description: string;
  availability: 'in stock' | 'out of stock';
  condition: 'new' | 'refurbished' | 'used';
  price: string;
  sale_price?: string;
  link: string;
  image_link: string;
  additional_image_link?: string[];
  brand: string;
  color?: string;
  size?: string;
  product_type?: string;
  inventory?: number;
}

const API_TIMEOUT_MS = 12_000;
const FREE_SHIPPING_THRESHOLD = 250;
const STANDARD_SHIPPING_FEE = 12;

const getEnv = (key: string): string => (Deno.env.get(key) || '').trim();

const getConfig = () => {
  const supabaseUrl = getEnv('SUPABASE_URL').replace(/\/+$/, '');
  const serviceRoleKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  const accessToken = getEnv('WHATSAPP_ACCESS_TOKEN');
  const phoneNumberId = getEnv('WHATSAPP_PHONE_NUMBER_ID');
  const catalogId = getEnv('WHATSAPP_CATALOG_ID');
  const flowId = getEnv('WHATSAPP_FLOW_ID');
  const verifyToken = getEnv('WHATSAPP_VERIFY_TOKEN');
  const appSecret = getEnv('WHATSAPP_APP_SECRET');
  const internalSecret = getEnv('WHATSAPP_INTERNAL_SECRET');
  const businessPhone = normalizePhone(getEnv('WHATSAPP_BUSINESS_PHONE'));
  const rawVersion = getEnv('WHATSAPP_API_VERSION') || 'v21.0';
  const apiVersion = /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : 'v21.0';
  const productsUrl =
    getEnv('TRX_PRODUCTS_API_URL') ||
    (supabaseUrl ? `${supabaseUrl}/functions/v1/get-meta-catalog-products` : '');

  return {
    supabaseUrl,
    serviceRoleKey,
    accessToken,
    phoneNumberId,
    catalogId,
    flowId,
    verifyToken,
    appSecret,
    internalSecret,
    businessPhone,
    apiVersion,
    productsUrl,
    dbConfigured: Boolean(supabaseUrl && serviceRoleKey),
    messagingConfigured: Boolean(accessToken && phoneNumberId),
    catalogConfigured: Boolean(accessToken && catalogId),
    flowConfigured: Boolean(accessToken && phoneNumberId && flowId),
    webhookConfigured: Boolean(verifyToken && appSecret),
  };
};

const generateRandomHex = (bytes: number): string => {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
};

const generateOrderId = (): string => `TRX-${generateRandomHex(4)}`;
const generateFlowToken = (): string => `ft_${generateRandomHex(16).toLowerCase()}`;

const dbSelectOrder = async (
  cfg: ReturnType<typeof getConfig>,
  orderRef: string
): Promise<Record<string, unknown> | null> => {
  if (!cfg.dbConfigured) return null;
  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/whatsapp_orders?order_ref=eq.${encodeURIComponent(orderRef)}&select=order_ref,order_status,wa_status,subtotal,discount,shipping,total,currency,payment_method,promo_code,delivery_summary,items,confirmed_at,cancelled_at,created_at,updated_at&limit=1`,
      {
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
        },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    return rows[0] || null;
  } catch {
    return null;
  }
};

const normalizePhone = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 12) {
    digits = `60${digits.slice(1)}`;
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
};

const maskPhone = (digits?: string | null): string | null => {
  if (!digits || digits.length < 4) return null;
  return `•••${digits.slice(-4)}`;
};

const isSafeHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const sanitizeText = (value: unknown, maxLen: number): string => {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen);
};

const stripHtml = (html?: string | null): string => {
  if (!html) return '';
  return String(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
};

const titleCase = (value?: string | null): string => {
  if (!value) return '';
  return value
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
};

const formatRm = (amount: number): string =>
  `RM ${Math.round(Number(amount || 0)).toLocaleString('en-MY', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;

const buildWaMeUrl = (phoneDigits: string | null, message: string): string => {
  const encoded = encodeURIComponent(message.slice(0, 1800));
  return phoneDigits && /^\d{8,15}$/.test(phoneDigits)
    ? `https://wa.me/${phoneDigits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
};

const escapeCsvCell = (value: unknown): string => {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
};

const timingSafeEqual = (a: string, b: string): boolean => {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i += 1) diff |= ba[i] ^ bb[i];
  return diff === 0;
};

const getCorsHeaders = (req: Request): Record<string, string> => {
  const allowed = getEnv('ALLOWED_ORIGINS')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = req.headers.get('origin') || '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-internal-secret',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'X-Content-Type-Options': 'nosniff',
  };
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
};

const jsonResponse = (req: Request, status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...getCorsHeaders(req),
    },
  });

const checkInternalAuth = (req: Request, internalSecret: string): boolean => {
  if (!internalSecret) return true;
  const provided = req.headers.get('x-internal-secret') || '';
  return Boolean(provided && timingSafeEqual(provided, internalSecret));
};

// ── Supabase PostgREST Helpers (service role only) ──────────────────────────
const dbInsert = async (
  cfg: ReturnType<typeof getConfig>,
  table: string,
  row: Record<string, unknown>
): Promise<void> => {
  if (!cfg.dbConfigured) return;
  try {
    await fetch(`${cfg.supabaseUrl}/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceRoleKey,
        Authorization: `Bearer ${cfg.serviceRoleKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(row),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  } catch {
    // Non-blocking audit persistence
  }
};

const dbSelectEvents = async (
  cfg: ReturnType<typeof getConfig>
): Promise<Array<Record<string, unknown>>> => {
  if (!cfg.dbConfigured) return [];
  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/whatsapp_events?select=id,direction,kind,summary,target_masked,message_id,status,created_at&order=created_at.desc&limit=25`,
      {
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
        },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      }
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id,
      direction: r.direction,
      kind: r.kind,
      summary: r.summary,
      targetMasked: r.target_masked || undefined,
      messageId: r.message_id || undefined,
      status: r.status,
      timestamp: r.created_at,
    }));
  } catch {
    return [];
  }
};

// ── Authoritative Meta Catalog Loader ───────────────────────────────────────
const parseMetaPrice = (raw?: number | string | null): number => {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw !== 'string') return 0;
  const cleaned = raw.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  const lc = cleaned.lastIndexOf(',');
  const ld = cleaned.lastIndexOf('.');
  let norm = cleaned;
  if (lc > -1 && ld > -1) {
    norm = lc > ld ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned.replace(/,/g, '');
  } else if (lc > -1) {
    norm = cleaned.length - lc - 1 === 2 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
  } else if (ld > -1 && cleaned.length - ld - 1 === 3) {
    norm = cleaned.replace(/\./g, '');
  }
  const n = Number.parseFloat(norm);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const deriveGroupSlug = (item: ApiProduct): string => {
  if (item.link) {
    try {
      const seg = new URL(item.link).pathname.split('/').filter(Boolean).pop();
      if (seg) return seg.toLowerCase();
    } catch {
      // Fallback
    }
  }
  return item.item_group_id || 'product';
};

const deriveTitle = (item: ApiProduct, slug: string): string => {
  const t = sanitizeText(item.title, 120);
  if (t) return t;
  const d = stripHtml(item.description);
  if (d) {
    const m = d.match(
      /^(.+?)\s+(?:ialah|is|menghadirkan|merupakan|generasi\s+\d{4}|dengan\s+chip|dalam\s+rangkaian|menyajikan)\b/i
    );
    if (m && m[1].trim().length >= 4 && m[1].trim().length <= 60) return m[1].trim();
    const first = d.split(/[.,;–—]/)[0].trim();
    if (first.length >= 4 && first.length <= 55) return first;
  }
  return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

const fetchCatalogProducts = async (productsUrl: string): Promise<ApiProduct[]> => {
  if (!isSafeHttpUrl(productsUrl)) {
    throw new Error('TRX_PRODUCTS_API_URL is not configured.');
  }
  const rawCollected: ApiProduct[] = [];
  const limit = 100;
  let after: string | null = null;
  let hasMore = true;
  let pages = 0;

  while (hasMore && pages < 15) {
    pages += 1;
    const params = new URLSearchParams({ limit: String(limit) });
    if (after) params.set('after', after);
    const res = await fetch(`${productsUrl}?${params.toString()}`, {
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Product catalog API returned HTTP ${res.status}`);
    const json = (await res.json()) as ApiProductsResponse;
    const rows = Array.isArray(json.data) ? json.data : [];
    if (!rows.length) break;
    rawCollected.push(...rows);
    const nextCursor = json.pagination?.cursors?.after || null;
    if (json.pagination?.has_more && nextCursor && nextCursor !== after) {
      after = nextCursor;
    } else {
      hasMore = false;
    }
  }

  const groupMap = new Map<string, ApiProduct>();
  const seenIds = new Set<string>();
  for (const row of rawCollected) {
    const key = deriveGroupSlug(row);
    let group = groupMap.get(key);
    if (!group) {
      group = {
        ...row,
        item_group_id: key,
        title: deriveTitle(row, key),
        description: stripHtml(row.description) || '',
        variants: [],
      };
      groupMap.set(key, group);
    }
    for (const v of row.variants || []) {
      if (!v.id || seenIds.has(v.id)) continue;
      seenIds.add(v.id);
      group.variants!.push({
        ...v,
        price: parseMetaPrice(v.price) || null,
        sale_price: v.sale_price ? parseMetaPrice(v.sale_price) || null : null,
      });
    }
  }
  return Array.from(groupMap.values()).filter((p) => (p.variants?.length || 0) > 0);
};

const getVariantPricing = (variant?: ApiVariant | null) => {
  const basePrice = parseMetaPrice(variant?.price);
  const rawSale = variant?.sale_price !== null && variant?.sale_price !== undefined
    ? parseMetaPrice(variant.sale_price)
    : 0;
  if (rawSale > 0 && (basePrice <= 0 || rawSale < basePrice)) {
    return {
      effective: rawSale,
      original: basePrice > rawSale ? basePrice : rawSale,
      hasSale: basePrice > rawSale,
    };
  }
  return { effective: basePrice, original: basePrice, hasSale: false };
};

const findProductAndVariant = (
  products: ApiProduct[],
  productId: string,
  variantId?: string,
  color?: string,
  size?: string
) => {
  const product = products.find((p) => p.item_group_id === productId);
  if (!product) return null;
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (!variants.length) return { product, variant: undefined };

  if (variantId) {
    const exact = variants.find((v) => v.id === variantId);
    if (exact) return { product, variant: exact };
  }

  const nc = sanitizeText(color, 80).toLowerCase();
  const ns = sanitizeText(size, 80).toLowerCase();
  const mc = (v: ApiVariant) => !nc || (v.color || '').trim().toLowerCase() === nc;
  const ms = (v: ApiVariant) => !ns || (v.size || '').trim().toLowerCase() === ns;

  const variant =
    variants.find((v) => mc(v) && ms(v)) ||
    variants.find(mc) ||
    variants.find(ms) ||
    variants[0];
  return { product, variant };
};

const mapToMetaCatalogItems = (products: ApiProduct[], fallbackLink: string): CatalogFeedItem[] => {
  const items: CatalogFeedItem[] = [];
  for (const product of products) {
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const availability: 'in stock' | 'out of stock' = (product.availability || '')
      .toLowerCase()
      .includes('out')
      ? 'out of stock'
      : 'in stock';
    const rawCond = (product.condition || '').toLowerCase();
    const condition: 'new' | 'refurbished' | 'used' = rawCond.includes('refurb')
      ? 'refurbished'
      : rawCond.includes('used')
        ? 'used'
        : 'new';
    const desc = stripHtml(product.description) || `${product.title || 'TRX Product'} available at TRX Online Store.`;
    const brand = titleCase(product.brand) || 'Apple';
    const link = isSafeHttpUrl(product.link) ? product.link : fallbackLink;

    for (const v of variants) {
      const imageLink = isSafeHttpUrl(v.image_link) ? v.image_link : '';
      const basePrice = parseMetaPrice(v.price);
      const rawSale = v.sale_price !== null && v.sale_price !== undefined ? parseMetaPrice(v.sale_price) : 0;
      const effectiveBase = basePrice > 0 ? basePrice : rawSale;
      if (!imageLink || effectiveBase <= 0) continue;

      const extras = (
        Array.isArray(v.additional_image_link)
          ? v.additional_image_link
          : v.additional_image_link
            ? [v.additional_image_link]
            : []
      )
        .filter((u) => isSafeHttpUrl(u))
        .slice(0, 10);

      const entry: CatalogFeedItem = {
        id: v.id,
        item_group_id: product.item_group_id,
        title: product.title || product.item_group_id,
        description: desc.slice(0, 5000),
        availability,
        condition,
        price: `${effectiveBase.toFixed(2)} MYR`,
        link,
        image_link: imageLink,
        brand,
      };
      if (extras.length > 0) entry.additional_image_link = extras;
      if (rawSale > 0 && basePrice > 0 && rawSale < basePrice) {
        entry.sale_price = `${rawSale.toFixed(2)} MYR`;
      }
      if (v.color?.trim()) entry.color = v.color.trim();
      if (v.size?.trim()) entry.size = v.size.trim();
      if (product.product_type?.trim()) entry.product_type = product.product_type.trim();
      if (typeof v.quantity_to_sell_on_facebook === 'number' && Number.isFinite(v.quantity_to_sell_on_facebook)) {
        entry.inventory = Math.max(0, Math.floor(v.quantity_to_sell_on_facebook));
      }
      items.push(entry);
    }
  }
  return items;
};

// ── Meta WhatsApp Cloud API Sender ──────────────────────────────────────────
const sendMetaMessage = async (
  cfg: ReturnType<typeof getConfig>,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; configured: boolean; messageId?: string; error?: string }> => {
  if (!cfg.messagingConfigured) {
    return { ok: false, configured: false, error: 'WhatsApp Cloud API secrets not configured.' };
  }
  const url = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...payload,
      }),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      return { ok: false, configured: true, error: data.error?.message || `HTTP ${res.status}` };
    }
    return { ok: true, configured: true, messageId: data.messages?.[0]?.id };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Unable to reach Meta Graph API.',
    };
  }
};

// ── Edge Function Router ────────────────────────────────────────────────────
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 204, headers: getCorsHeaders(req) });
  }

  const cfg = getConfig();
  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^.*\/whatsapp-api/, '') || '/';

  // 1. GET /status
  if (req.method === 'GET' && (subPath === '/' || subPath === '/status')) {
    return jsonResponse(req, 200, {
      ok: true,
      messagingConfigured: cfg.messagingConfigured,
      catalogConfigured: cfg.catalogConfigured,
      flowConfigured: cfg.flowConfigured,
      webhookConfigured: cfg.webhookConfigured,
      hasBusinessPhone: Boolean(cfg.businessPhone),
      businessPhoneMasked: maskPhone(cfg.businessPhone),
      apiVersion: cfg.apiVersion,
      webhookPath: '/functions/v1/whatsapp-webhook',
      catalogFeedPath: '/functions/v1/whatsapp-api/catalog-feed',
      envStatus: {
        WHATSAPP_ACCESS_TOKEN: Boolean(cfg.accessToken),
        WHATSAPP_PHONE_NUMBER_ID: Boolean(cfg.phoneNumberId),
        WHATSAPP_CATALOG_ID: Boolean(cfg.catalogId),
        WHATSAPP_FLOW_ID: Boolean(cfg.flowId),
        WHATSAPP_VERIFY_TOKEN: Boolean(cfg.verifyToken),
        WHATSAPP_APP_SECRET: Boolean(cfg.appSecret),
        WHATSAPP_BUSINESS_PHONE: Boolean(cfg.businessPhone),
      },
      backend: {
        mode: 'supabase',
        supabaseConfigured: Boolean(cfg.supabaseUrl),
        edgeFunctionDeployed: true,
        dbPersistenceConfigured: cfg.dbConfigured,
        supabaseApiUrl: cfg.supabaseUrl ? `${cfg.supabaseUrl}/functions/v1/whatsapp-api` : null,
        supabaseWebhookUrl: cfg.supabaseUrl
          ? `${cfg.supabaseUrl}/functions/v1/whatsapp-webhook`
          : null,
      },
    });
  }

  // 2. GET /catalog-feed
  if (req.method === 'GET' && subPath === '/catalog-feed') {
    try {
      const products = await fetchCatalogProducts(cfg.productsUrl);
      const items = mapToMetaCatalogItems(products, cfg.supabaseUrl || 'https://trxstore.my');
      if (url.searchParams.get('format') === 'csv') {
        const headers = [
          'id', 'item_group_id', 'title', 'description', 'availability', 'condition',
          'price', 'sale_price', 'link', 'image_link', 'brand', 'color', 'size',
          'product_type', 'inventory',
        ];
        const rows = [headers.join(',')];
        for (const item of items) {
          rows.push(
            [
              item.id, item.item_group_id, item.title, item.description, item.availability,
              item.condition, item.price, item.sale_price || '', item.link, item.image_link,
              item.brand, item.color || '', item.size || '', item.product_type || '',
              item.inventory ?? '',
            ].map(escapeCsvCell).join(',')
          );
        }
        return new Response(rows.join('\n'), {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="trx-whatsapp-catalog.csv"',
            ...getCorsHeaders(req),
          },
        });
      }
      return jsonResponse(req, 200, {
        ok: true,
        currency: 'MYR',
        totalProducts: products.length,
        totalVariants: items.length,
        generatedAt: new Date().toISOString(),
        items,
      });
    } catch (err) {
      return jsonResponse(req, 502, {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to generate catalog feed.',
      });
    }
  }

  // Require shared internal secret for privileged/mutating routes if configured
  if (!checkInternalAuth(req, cfg.internalSecret)) {
    return jsonResponse(req, 401, { ok: false, message: 'Unauthorized request.' });
  }

  // 3. GET /events
  if (req.method === 'GET' && subPath === '/events') {
    const events = await dbSelectEvents(cfg);
    return jsonResponse(req, 200, { ok: true, events });
  }

  // 3b. GET /orders/:orderId (sanitized order status lookup)
  if (req.method === 'GET' && subPath.startsWith('/orders/')) {
    const orderId = sanitizeText(subPath.replace('/orders/', ''), 32).toUpperCase();
    if (!/^TRX-[A-Z0-9]{4,16}$/.test(orderId)) {
      return jsonResponse(req, 400, { ok: false, message: 'Invalid order ID format.' });
    }
    const row = await dbSelectOrder(cfg, orderId);
    if (!row) {
      return jsonResponse(req, 404, { ok: false, message: 'Order not found.' });
    }
    return jsonResponse(req, 200, {
      ok: true,
      order: {
        orderId: row.order_ref,
        orderStatus: row.order_status || 'pending_whatsapp',
        waStatus: row.wa_status || 'pending',
        subtotal: Number(row.subtotal || 0),
        discount: Number(row.discount || 0),
        shipping: Number(row.shipping || 0),
        total: Number(row.total || 0),
        currency: row.currency || 'MYR',
        paymentMethod: row.payment_method || null,
        promoCode: row.promo_code || null,
        deliverySummary: row.delivery_summary || null,
        items: Array.isArray(row.items) ? row.items : [],
        confirmedAt: row.confirmed_at || null,
        cancelledAt: row.cancelled_at || null,
        createdAt: row.created_at || null,
        updatedAt: row.updated_at || null,
      },
    });
  }

  // 3c. POST /create-order (Step 1-3: authoritative server pricing + DB save + WA deep link)
  if (req.method === 'POST' && subPath === '/create-order') {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (!rawItems.length || rawItems.length > 30) {
      return jsonResponse(req, 400, { ok: false, message: 'Provide between 1 and 30 items.' });
    }

    const promoCode = sanitizeText(body.promoCode, 24).toUpperCase();
    const paymentMethod = sanitizeText(body.paymentMethod, 60) || 'WhatsApp Checkout';
    const customer =
      body.customer && typeof body.customer === 'object'
        ? (body.customer as Record<string, unknown>)
        : {};
    const customerName = sanitizeText(customer.name, 80);
    const customerPhone = normalizePhone(customer.phone);
    const customerStreet = sanitizeText(customer.street, 140);
    const customerCity = sanitizeText(customer.city, 80);
    const deliverySummary = [customerStreet, customerCity].filter(Boolean).join(', ');

    if (!customerName || !customerPhone || !deliverySummary) {
      return jsonResponse(req, 400, {
        ok: false,
        message: 'Customer name, valid phone number, and delivery address are required.',
      });
    }

    let products: ApiProduct[];
    try {
      products = await fetchCatalogProducts(cfg.productsUrl);
    } catch (err) {
      return jsonResponse(req, 502, {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to fetch catalog.',
      });
    }

    const verifiedItems: Array<Record<string, unknown>> = [];
    let subtotal = 0;
    let totalQty = 0;

    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as Record<string, unknown>;
      const pid = sanitizeText(entry.productId, 120);
      const vid = sanitizeText(entry.variantId, 120) || undefined;
      const color = sanitizeText(entry.color, 80) || undefined;
      const size = sanitizeText(entry.size, 80) || undefined;
      const qtyRaw = Number(entry.qty ?? 1);
      const qty = Number.isFinite(qtyRaw) ? Math.min(99, Math.max(1, Math.floor(qtyRaw))) : 1;

      const match = findProductAndVariant(products, pid, vid, color, size);
      if (!match) continue;
      const unitPrice = getVariantPricing(match.variant).effective;
      if (unitPrice <= 0) continue;

      const lineTotal = unitPrice * qty;
      subtotal += lineTotal;
      totalQty += qty;

      verifiedItems.push({
        productId: match.product.item_group_id,
        variantId: match.variant?.id || null,
        name: match.product.title || match.product.item_group_id,
        color: match.variant?.color || color || '',
        size: match.variant?.size || size || '',
        image: isSafeHttpUrl(match.variant?.image_link) ? match.variant.image_link : '',
        qty,
        price: unitPrice,
        lineTotal,
      });
    }

    if (!verifiedItems.length) {
      return jsonResponse(req, 400, { ok: false, message: 'No items matched the live catalog.' });
    }

    const discount = promoCode === 'TRX15' ? Math.round(subtotal * 0.15) : 0;
    const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_SHIPPING_FEE;
    const total = Math.max(0, subtotal - discount + shipping);
    const orderId = generateOrderId();
    const flowToken = generateFlowToken();
    const prefilledMessage = `Hi TRX Online Store, I would like to review and confirm my order ${orderId}.`;
    const deepLinkUrl = buildWaMeUrl(cfg.businessPhone, prefilledMessage);

    await dbInsert(cfg, 'whatsapp_orders', {
      order_ref: orderId,
      source: 'checkout',
      order_status: 'pending_whatsapp',
      flow_token: flowToken,
      customer_name: customerName,
      customer_phone_masked: maskPhone(customerPhone),
      delivery_summary: deliverySummary,
      payment_method: paymentMethod,
      promo_code: promoCode || null,
      subtotal,
      discount,
      shipping,
      total,
      currency: 'MYR',
      items: verifiedItems,
      wa_status: 'pending',
    });

    await dbInsert(cfg, 'whatsapp_events', {
      direction: 'outbound',
      kind: 'order',
      summary: `Order ${orderId} created (${totalQty} items · ${formatRm(total)}) — awaiting WhatsApp`,
      target_masked: maskPhone(customerPhone),
      status: 'preview',
    });

    return jsonResponse(req, 201, {
      ok: true,
      orderId,
      orderStatus: 'pending_whatsapp',
      subtotal,
      discount,
      shipping,
      total,
      currency: 'MYR',
      items: verifiedItems,
      prefilledMessage,
      deepLinkUrl,
      businessPhoneConfigured: Boolean(cfg.businessPhone),
      dbSaved: cfg.dbConfigured,
    });
  }

  // 4. POST /send-product
  if (req.method === 'POST' && subPath === '/send-product') {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const productId = sanitizeText(body.productId, 120);
    const variantId = sanitizeText(body.variantId, 120) || undefined;
    const color = sanitizeText(body.color, 80) || undefined;
    const size = sanitizeText(body.size, 80) || undefined;
    const note = sanitizeText(body.note, 300);
    const target = body.target === 'store' ? 'store' : 'customer';
    const qtyRaw = Number(body.qty ?? 1);
    const qty = Number.isFinite(qtyRaw) ? Math.min(99, Math.max(1, Math.floor(qtyRaw))) : 1;

    if (!productId) {
      return jsonResponse(req, 400, { ok: false, message: 'Product ID is required.' });
    }

    const recipientDigits =
      target === 'store'
        ? cfg.businessPhone || normalizePhone(body.to)
        : normalizePhone(body.to);

    let products: ApiProduct[];
    try {
      products = await fetchCatalogProducts(cfg.productsUrl);
    } catch (err) {
      return jsonResponse(req, 502, {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to fetch catalog.',
      });
    }

    const match = findProductAndVariant(products, productId, variantId, color, size);
    if (!match) {
      return jsonResponse(req, 404, { ok: false, message: 'Product not found in TRX catalog.' });
    }

    const { product, variant } = match;
    const pricing = getVariantPricing(variant);
    const variantLabel = [variant?.color, variant?.size].filter(Boolean).join(' · ') || 'Standard';
    const imageUrl = isSafeHttpUrl(variant?.image_link) ? variant?.image_link : undefined;
    const productLink = isSafeHttpUrl(product.link) ? product.link : undefined;

    const text = [
      `*${product.title}*`,
      `Brand: ${titleCase(product.brand) || 'Apple'}`,
      `Variant: ${variantLabel}`,
      `Qty: ${qty}`,
      pricing.hasSale
        ? `Price: ${formatRm(pricing.effective)} (was ${formatRm(pricing.original)})`
        : `Price: ${formatRm(pricing.effective)}`,
      qty > 1 ? `Total: *${formatRm(pricing.effective * qty)}*` : '',
      `Availability: ${titleCase(product.availability || 'in stock')}`,
      note ? `\nNote: ${note}` : '',
      productLink ? `\nView product: ${productLink}` : '',
      '\n— TRX Online Store',
    ]
      .filter(Boolean)
      .join('\n');

    const waMeUrl = buildWaMeUrl(recipientDigits, text);
    const summary = `${product.title} (${variantLabel}) ×${qty}`;

    if (!cfg.messagingConfigured || !recipientDigits) {
      await dbInsert(cfg, 'whatsapp_events', {
        direction: 'outbound',
        kind: 'product',
        summary,
        target_masked: maskPhone(recipientDigits),
        status: 'preview',
      });
      return jsonResponse(req, 200, {
        ok: false,
        configured: cfg.messagingConfigured,
        mode: 'preview',
        message: !cfg.messagingConfigured
          ? 'WhatsApp Cloud API secrets are not set on Supabase yet. Preview ready below.'
          : 'Please provide a valid WhatsApp phone number.',
        previewMessage: text,
        waMeUrl,
      });
    }

    const sendRes = imageUrl
      ? await sendMetaMessage(cfg, {
          to: recipientDigits,
          type: 'image',
          image: { link: imageUrl, caption: text.slice(0, 1024) },
        })
      : await sendMetaMessage(cfg, {
          to: recipientDigits,
          type: 'text',
          text: { preview_url: true, body: text.slice(0, 4096) },
        });

    await dbInsert(cfg, 'whatsapp_events', {
      direction: 'outbound',
      kind: 'product',
      summary,
      target_masked: maskPhone(recipientDigits),
      message_id: sendRes.messageId || null,
      status: sendRes.ok ? 'sent' : 'failed',
    });

    if (!sendRes.ok) {
      return jsonResponse(req, 502, {
        ok: false,
        configured: true,
        mode: 'error',
        message: sendRes.error || 'Failed to send WhatsApp message.',
        previewMessage: text,
        waMeUrl,
      });
    }

    return jsonResponse(req, 200, {
      ok: true,
      configured: true,
      mode: 'sent',
      messageId: sendRes.messageId,
      previewMessage: text,
      waMeUrl,
    });
  }

  // 5. POST /send-bag or /send-order
  if (req.method === 'POST' && (subPath === '/send-bag' || subPath === '/send-order')) {
    const kind = subPath === '/send-order' ? 'order' : 'bag';
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (!rawItems.length || rawItems.length > 30) {
      return jsonResponse(req, 400, { ok: false, message: 'Provide between 1 and 30 items.' });
    }

    const orderId = sanitizeText(body.orderId, 40) || `TRX-${Date.now().toString().slice(-6)}`;
    const promoCode = sanitizeText(body.promoCode, 24).toUpperCase();
    const paymentMethod = sanitizeText(body.paymentMethod, 60);
    const customer =
      body.customer && typeof body.customer === 'object'
        ? (body.customer as Record<string, unknown>)
        : {};
    const customerName = sanitizeText(customer.name, 80);
    const customerStreet = sanitizeText(customer.street, 140);
    const customerCity = sanitizeText(customer.city, 80);

    const target = body.target === 'store' ? 'store' : 'customer';
    const recipientDigits =
      target === 'store'
        ? cfg.businessPhone || normalizePhone(body.to)
        : normalizePhone(body.to);

    let products: ApiProduct[];
    try {
      products = await fetchCatalogProducts(cfg.productsUrl);
    } catch (err) {
      return jsonResponse(req, 502, {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to fetch catalog.',
      });
    }

    const lines: string[] = [];
    const verifiedItems: Array<Record<string, unknown>> = [];
    let subtotal = 0;
    let totalQty = 0;

    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as Record<string, unknown>;
      const pid = sanitizeText(entry.productId, 120);
      const vid = sanitizeText(entry.variantId, 120) || undefined;
      const color = sanitizeText(entry.color, 80) || undefined;
      const size = sanitizeText(entry.size, 80) || undefined;
      const qtyRaw = Number(entry.qty ?? 1);
      const qty = Number.isFinite(qtyRaw) ? Math.min(99, Math.max(1, Math.floor(qtyRaw))) : 1;

      const match = findProductAndVariant(products, pid, vid, color, size);
      if (!match) continue;
      const unitPrice = getVariantPricing(match.variant).effective;
      const lineTotal = unitPrice * qty;
      subtotal += lineTotal;
      totalQty += qty;

      const opts = [match.variant?.color || color, match.variant?.size || size].filter(Boolean).join(' · ');
      lines.push(`• ${qty}× ${match.product.title}${opts ? ` (${opts})` : ''} — ${formatRm(lineTotal)}`);
      verifiedItems.push({
        productId: match.product.item_group_id,
        variantId: match.variant?.id || null,
        title: match.product.title,
        qty,
        unitPrice,
        lineTotal,
      });
    }

    if (!lines.length) {
      return jsonResponse(req, 400, { ok: false, message: 'No items matched the TRX catalog.' });
    }

    const discount = promoCode === 'TRX15' ? subtotal * 0.15 : 0;
    const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_SHIPPING_FEE;
    const total = Math.max(0, subtotal - discount + shipping);
    const deliverySummary = [customerStreet, customerCity].filter(Boolean).join(', ');

    const messageText = [
      kind === 'order' ? `*Order Confirmed — #${orderId}*` : '*TRX Online Store — Shopping Bag*',
      customerName ? `Customer: ${customerName}` : '',
      '',
      ...lines,
      '',
      `Subtotal: ${formatRm(subtotal)}`,
      discount > 0 ? `Discount (TRX15): -${formatRm(discount)}` : '',
      `Shipping: ${shipping === 0 ? 'Free' : formatRm(shipping)}`,
      `*Total: ${formatRm(total)}*`,
      paymentMethod ? `Payment: ${paymentMethod}` : '',
      deliverySummary ? `Delivery: ${deliverySummary}` : '',
      '\n— TRX Online Store',
    ]
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const waMeUrl = buildWaMeUrl(recipientDigits, messageText);
    const summary =
      kind === 'order'
        ? `Order #${orderId} (${totalQty} items · ${formatRm(total)})`
        : `Bag (${totalQty} items · ${formatRm(total)})`;

    if (!cfg.messagingConfigured || !recipientDigits) {
      await dbInsert(cfg, 'whatsapp_events', {
        direction: 'outbound',
        kind,
        summary,
        target_masked: maskPhone(recipientDigits),
        status: 'preview',
      });
      if (kind === 'order') {
        await dbInsert(cfg, 'whatsapp_orders', {
          order_ref: orderId,
          source: 'checkout',
          customer_name: customerName || null,
          customer_phone_masked: maskPhone(recipientDigits),
          delivery_summary: deliverySummary || null,
          payment_method: paymentMethod || null,
          promo_code: promoCode || null,
          subtotal,
          discount,
          shipping,
          total,
          currency: 'MYR',
          items: verifiedItems,
          wa_status: 'preview',
        });
      }
      return jsonResponse(req, 200, {
        ok: false,
        configured: cfg.messagingConfigured,
        mode: 'preview',
        message: 'WhatsApp Cloud API secrets are not set on Supabase yet. Preview ready below.',
        previewMessage: messageText,
        waMeUrl,
        verifiedTotal: total,
      });
    }

    const sendRes = await sendMetaMessage(cfg, {
      to: recipientDigits,
      type: 'text',
      text: { preview_url: false, body: messageText.slice(0, 4096) },
    });

    await dbInsert(cfg, 'whatsapp_events', {
      direction: 'outbound',
      kind,
      summary,
      target_masked: maskPhone(recipientDigits),
      message_id: sendRes.messageId || null,
      status: sendRes.ok ? 'sent' : 'failed',
    });

    if (kind === 'order') {
      await dbInsert(cfg, 'whatsapp_orders', {
        order_ref: orderId,
        source: 'checkout',
        customer_name: customerName || null,
        customer_phone_masked: maskPhone(recipientDigits),
        delivery_summary: deliverySummary || null,
        payment_method: paymentMethod || null,
        promo_code: promoCode || null,
        subtotal,
        discount,
        shipping,
        total,
        currency: 'MYR',
        items: verifiedItems,
        wa_message_id: sendRes.messageId || null,
        wa_status: sendRes.ok ? 'sent' : 'failed',
      });
    }

    if (!sendRes.ok) {
      return jsonResponse(req, 502, {
        ok: false,
        configured: true,
        mode: 'error',
        message: sendRes.error || 'Failed to send WhatsApp message.',
        previewMessage: messageText,
        waMeUrl,
      });
    }

    return jsonResponse(req, 200, {
      ok: true,
      configured: true,
      mode: 'sent',
      messageId: sendRes.messageId,
      previewMessage: messageText,
      waMeUrl,
      verifiedTotal: total,
    });
  }

  // 6. POST /sync-catalog
  if (req.method === 'POST' && subPath === '/sync-catalog') {
    let products: ApiProduct[];
    try {
      products = await fetchCatalogProducts(cfg.productsUrl);
    } catch (err) {
      return jsonResponse(req, 502, {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to fetch TRX products.',
      });
    }

    const catalogItems = mapToMetaCatalogItems(products, cfg.supabaseUrl || 'https://trxstore.my');
    if (!cfg.catalogConfigured) {
      await dbInsert(cfg, 'whatsapp_catalog_syncs', {
        total_products: products.length,
        total_variants: catalogItems.length,
        synced_count: 0,
        status: 'preview',
      });
      await dbInsert(cfg, 'whatsapp_events', {
        direction: 'sync',
        kind: 'catalog_sync',
        summary: `Preview ready: ${catalogItems.length} variants from ${products.length} products`,
        status: 'preview',
      });
      return jsonResponse(req, 200, {
        ok: false,
        configured: false,
        mode: 'preview',
        message: 'WHATSAPP_ACCESS_TOKEN and WHATSAPP_CATALOG_ID are not set on Supabase yet.',
        totalProducts: products.length,
        totalVariants: catalogItems.length,
      });
    }

    const batchUrl = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.catalogId)}/items_batch`;
    let syncedCount = 0;
    const handles: string[] = [];

    try {
      for (let i = 0; i < catalogItems.length; i += 500) {
        const chunk = catalogItems.slice(i, i + 500);
        const requests = chunk.map((item) => ({
          method: 'UPDATE',
          retailer_id: item.id,
          data: {
            name: item.title,
            description: item.description,
            availability: item.availability,
            condition: item.condition,
            price: item.price,
            ...(item.sale_price ? { sale_price: item.sale_price } : {}),
            link: item.link,
            image_link: item.image_link,
            ...(item.additional_image_link
              ? { additional_image_link: item.additional_image_link }
              : {}),
            brand: item.brand,
            item_group_id: item.item_group_id,
            ...(item.color ? { color: item.color } : {}),
            ...(item.size ? { size: item.size } : {}),
            ...(item.product_type ? { product_type: item.product_type } : {}),
            ...(item.inventory !== undefined ? { inventory: item.inventory } : {}),
          },
        }));

        const res = await fetch(batchUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ item_type: 'PRODUCT_ITEM', requests }),
          signal: AbortSignal.timeout(API_TIMEOUT_MS * 2),
        });
        const data = (await res.json().catch(() => ({}))) as {
          handles?: string[];
          error?: { message?: string };
        };
        if (!res.ok) {
          const msg = data.error?.message || `HTTP ${res.status}`;
          await dbInsert(cfg, 'whatsapp_catalog_syncs', {
            total_products: products.length,
            total_variants: catalogItems.length,
            synced_count: syncedCount,
            status: 'failed',
            error_message: msg,
          });
          await dbInsert(cfg, 'whatsapp_events', {
            direction: 'sync',
            kind: 'catalog_sync',
            summary: `Sync failed after ${syncedCount}/${catalogItems.length} variants`,
            status: 'failed',
          });
          return jsonResponse(req, 502, {
            ok: false,
            configured: true,
            mode: 'error',
            message: msg,
            totalProducts: products.length,
            totalVariants: catalogItems.length,
            syncedCount,
          });
        }
        syncedCount += chunk.length;
        if (Array.isArray(data.handles)) handles.push(...data.handles);
      }

      await dbInsert(cfg, 'whatsapp_catalog_syncs', {
        total_products: products.length,
        total_variants: catalogItems.length,
        synced_count: syncedCount,
        status: 'synced',
        handles,
      });
      await dbInsert(cfg, 'whatsapp_events', {
        direction: 'sync',
        kind: 'catalog_sync',
        summary: `Synced ${syncedCount} variants (${products.length} products) to Meta Catalog`,
        status: 'synced',
      });

      return jsonResponse(req, 200, {
        ok: true,
        configured: true,
        mode: 'synced',
        totalProducts: products.length,
        totalVariants: catalogItems.length,
        syncedCount,
        handles,
      });
    } catch (err) {
      return jsonResponse(req, 502, {
        ok: false,
        configured: true,
        mode: 'error',
        message: err instanceof Error ? err.message : 'Unable to reach Meta Catalog API.',
      });
    }
  }

  return jsonResponse(req, 404, { ok: false, message: 'Route not found.' });
});
