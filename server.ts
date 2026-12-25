import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

// ============================================================================
// TRX ONLINE STORE — Full-Stack Server + WhatsApp Cloud API Integration
// Compatible with both `tsx server.ts` and Node 22+ `node server.ts`
// ============================================================================

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PRODUCTS_API_URL =
  'https://axednjikcambzbkxyqpp.supabase.co/functions/v1/get-meta-catalog-products';
const DEFAULT_STORE_ORIGIN = process.env.APP_URL?.trim() || `http://localhost:${PORT}`;
const API_TIMEOUT_MS = 12_000;
const CATALOG_CACHE_TTL_MS = 60_000;
const MAX_EVENTS = 25;
const FREE_SHIPPING_THRESHOLD = 250;
const STANDARD_SHIPPING_FEE = 12;

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

interface ApiVariant {
  id: string;
  meta_product_id?: string | null;
  color?: string | null;
  image_link?: string | null;
  additional_image_link?: string[] | string | null;
  size?: string | null;
  price: number | null;
  sale_price?: number | null;
  sale_price_effective_date?: string | null;
  quantity_to_sell_on_facebook?: number | null;
  availability?: string | null;
}

interface ApiProduct {
  item_group_id: string;
  title: string;
  description?: string | null;
  availability?: string | null;
  condition?: string | null;
  link?: string | null;
  brand?: string | null;
  product_type?: string | null;
  google_product_category?: string | null;
  fb_product_category?: string | null;
  custom_label_0?: string | null;
  variants?: ApiVariant[];
}

interface MetaCatalogRawVariant {
  id: string;
  meta_product_id?: string | null;
  color?: string | null;
  image_link?: string | null;
  additional_image_link?: string[] | string | null;
  size?: string | null;
  price?: number | string | null;
  sale_price?: number | string | null;
  sale_price_effective_date?: string | null;
  quantity_to_sell_on_facebook?: number | null;
  availability?: string | null;
}

interface MetaCatalogRawProduct {
  item_group_id: string;
  title?: string | null;
  description?: string | null;
  availability?: string | null;
  condition?: string | null;
  link?: string | null;
  brand?: string | null;
  product_type?: string | null;
  google_product_category?: string | null;
  fb_product_category?: string | null;
  custom_label_0?: string | null;
  variants?: MetaCatalogRawVariant[];
}

interface MetaCatalogResponse {
  success?: boolean;
  source?: string;
  catalog_id?: string;
  graph_api_version?: string;
  data?: MetaCatalogRawProduct[];
  pagination?: {
    limit?: number;
    returned_items?: number;
    returned_products?: number;
    has_more?: boolean;
    cursors?: {
      before?: string;
      after?: string;
    };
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

interface WhatsAppEvent {
  id: string;
  direction: 'outbound' | 'inbound' | 'sync';
  kind:
    | 'product'
    | 'bag'
    | 'order'
    | 'catalog_sync'
    | 'webhook_text'
    | 'webhook_order'
    | 'flow_sent'
    | 'flow_reply';
  summary: string;
  targetMasked?: string;
  messageId?: string;
  status: 'sent' | 'preview' | 'received' | 'failed' | 'synced';
  timestamp: string;
}

interface StoredCheckoutOrder {
  orderId: string;
  orderStatus: 'pending_whatsapp' | 'awaiting_confirmation' | 'confirmed' | 'cancelled';
  waStatus: string;
  flowToken: string;
  customerName: string;
  customerPhoneMasked?: string;
  deliverySummary: string;
  paymentMethod: string;
  promoCode?: string;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  currency: 'MYR';
  items: Array<{
    productId: string;
    variantId: string | null;
    name: string;
    color: string;
    size: string;
    image: string;
    qty: number;
    price: number;
    lineTotal: number;
  }>;
  confirmedAt?: string | null;
  cancelledAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

const checkoutOrders = new Map<string, StoredCheckoutOrder>();

const generateOrderId = (): string =>
  `TRX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
const generateFlowToken = (): string =>
  `ft_${crypto.randomBytes(16).toString('hex')}`;

const DEFAULT_SUPABASE_URL = 'https://axednjikcambzbkxyqpp.supabase.co';

const normalizeSupabaseBaseUrl = (raw: string): string => {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocalhost)) {
      return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
    }
    return '';
  } catch {
    return '';
  }
};

// ── Env Accessors (read at request time, never exposed to client) ───────────
const getWhatsAppConfig = () => {
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const businessAccountId = (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim();
  const catalogId = (process.env.WHATSAPP_CATALOG_ID || '').trim();
  const flowId = (process.env.WHATSAPP_FLOW_ID || '').trim();
  const verifyToken = (process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
  const appSecret = (process.env.WHATSAPP_APP_SECRET || '').trim();
  const businessPhone = normalizePhoneNumber(process.env.WHATSAPP_BUSINESS_PHONE || '');
  const rawVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
  const apiVersion = /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : 'v21.0';

  const supabaseUrl = normalizeSupabaseBaseUrl(process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL);
  const supabaseFunctionsBaseUrl = normalizeSupabaseBaseUrl(
    process.env.SUPABASE_FUNCTIONS_BASE_URL || (supabaseUrl ? `${supabaseUrl}/functions/v1` : '')
  );
  const supabaseServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const internalSecret = (process.env.WHATSAPP_INTERNAL_SECRET || '').trim();
  const rawMode = (process.env.WHATSAPP_BACKEND_MODE || 'auto').trim().toLowerCase();
  const backendMode: 'auto' | 'supabase' | 'local' =
    rawMode === 'supabase' || rawMode === 'local' ? rawMode : 'auto';

  const supabaseApiUrl = supabaseFunctionsBaseUrl
    ? `${supabaseFunctionsBaseUrl}/whatsapp-api`
    : '';
  const supabaseWebhookUrl = supabaseFunctionsBaseUrl
    ? `${supabaseFunctionsBaseUrl}/whatsapp-webhook`
    : '';

  return {
    accessToken,
    phoneNumberId,
    businessAccountId,
    catalogId,
    flowId,
    verifyToken,
    appSecret,
    businessPhone,
    apiVersion,
    supabaseUrl,
    supabaseFunctionsBaseUrl,
    supabaseServiceRoleKey,
    internalSecret,
    backendMode,
    supabaseApiUrl,
    supabaseWebhookUrl,
    dbPersistenceConfigured: Boolean(supabaseUrl && supabaseServiceRoleKey),
    messagingConfigured: Boolean(accessToken && phoneNumberId),
    catalogConfigured: Boolean(accessToken && catalogId),
    flowConfigured: Boolean(accessToken && phoneNumberId && flowId),
    webhookConfigured: Boolean(verifyToken && appSecret),
  };
};

// ── Sanitizers & Validators ─────────────────────────────────────────────────
const normalizePhoneNumber = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  // Convert Malaysian local mobile format (e.g. 012-3456789) to E.164 (60123456789)
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 12) {
    digits = `60${digits.slice(1)}`;
  }
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
};

const maskPhone = (digits?: string | null): string | undefined => {
  if (!digits || digits.length < 4) return undefined;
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
  if (phoneDigits && /^\d{8,15}$/.test(phoneDigits)) {
    return `https://wa.me/${phoneDigits}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
};

const timingSafeEqualString = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

const escapeCsvCell = (value: unknown): string => {
  let str = String(value ?? '');
  // Guard against spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

// ── Simple In-Memory Rate Limiter & Event Log ───────────────────────────────
const rateBuckets = new Map<string, number[]>();
const eventLog: WhatsAppEvent[] = [];

const persistSupabaseEvent = (entry: WhatsAppEvent): void => {
  const cfg = getWhatsAppConfig();
  if (!cfg.dbPersistenceConfigured) return;
  void fetch(`${cfg.supabaseUrl}/rest/v1/whatsapp_events`, {
    method: 'POST',
    headers: {
      apikey: cfg.supabaseServiceRoleKey,
      Authorization: `Bearer ${cfg.supabaseServiceRoleKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      direction: entry.direction,
      kind: entry.kind,
      summary: entry.summary,
      target_masked: entry.targetMasked || null,
      message_id: entry.messageId || null,
      status: entry.status,
    }),
    signal: AbortSignal.timeout(8_000),
  }).catch(() => {
    // Non-blocking audit persistence
  });
};

const fetchSupabaseEvents = async (): Promise<WhatsAppEvent[] | null> => {
  const cfg = getWhatsAppConfig();
  if (!cfg.dbPersistenceConfigured) return null;
  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/whatsapp_events?select=id,direction,kind,summary,target_masked,message_id,status,created_at&order=created_at.desc&limit=25`,
      {
        headers: {
          apikey: cfg.supabaseServiceRoleKey,
          Authorization: `Bearer ${cfg.supabaseServiceRoleKey}`,
        },
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{
      id: string;
      direction: WhatsAppEvent['direction'];
      kind: WhatsAppEvent['kind'];
      summary: string;
      target_masked?: string | null;
      message_id?: string | null;
      status: WhatsAppEvent['status'];
      created_at: string;
    }>;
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
    return null;
  }
};

let edgeProbeCache: { checkedAt: number; deployed: boolean } | null = null;
const EDGE_PROBE_TTL_MS = 30_000;

const buildEdgeHeaders = (cfg: ReturnType<typeof getWhatsAppConfig>): Record<string, string> => {
  const headers: Record<string, string> = {};
  if (cfg.internalSecret) {
    headers['x-internal-secret'] = cfg.internalSecret;
  }
  if (cfg.supabaseServiceRoleKey) {
    headers['Authorization'] = `Bearer ${cfg.supabaseServiceRoleKey}`;
  }
  return headers;
};

const probeSupabaseEdge = async (
  cfg: ReturnType<typeof getWhatsAppConfig>,
  force = false
): Promise<boolean> => {
  if (!cfg.supabaseApiUrl) return false;
  const now = Date.now();
  if (!force && edgeProbeCache && now - edgeProbeCache.checkedAt < EDGE_PROBE_TTL_MS) {
    return edgeProbeCache.deployed;
  }
  try {
    const res = await fetch(`${cfg.supabaseApiUrl}/status`, {
      headers: buildEdgeHeaders(cfg),
      signal: AbortSignal.timeout(5_000),
    });
    const deployed = res.ok;
    edgeProbeCache = { checkedAt: now, deployed };
    return deployed;
  } catch {
    edgeProbeCache = { checkedAt: now, deployed: false };
    return false;
  }
};

const pushEvent = (event: Omit<WhatsAppEvent, 'id' | 'timestamp'>): WhatsAppEvent => {
  const entry: WhatsAppEvent = {
    ...event,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  };
  eventLog.unshift(entry);
  if (eventLog.length > MAX_EVENTS) {
    eventLog.length = MAX_EVENTS;
  }
  persistSupabaseEvent(entry);
  return entry;
};

const createRateLimiter = (maxRequests: number, windowMs: number) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${req.path}:${req.ip || 'unknown'}`;
    const existing = rateBuckets.get(key) || [];
    const active = existing.filter((ts) => now - ts < windowMs);
    if (active.length >= maxRequests) {
      res.status(429).json({
        ok: false,
        message: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }
    active.push(now);
    rateBuckets.set(key, active);
    next();
  };
};

// ── Authoritative Meta Catalog Cache (fixed Supabase Edge Function) ─────────
interface CatalogCacheEntry {
  fetchedAt: number;
  items: ApiProduct[];
  meta: {
    source: string;
    catalogId: string | null;
    graphApiVersion: string | null;
    totalSkus: number;
  };
}

let catalogCache: CatalogCacheEntry | null = null;

// Parses localized Meta Catalog price strings such as "MYR1.799,00" or "MYR 1,799.00"
const parseMetaPrice = (raw?: number | string | null): number => {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw !== 'string') return 0;
  const cleaned = raw.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let normalized = cleaned;

  if (lastComma > -1 && lastDot > -1) {
    // Whichever appears last is the decimal separator (e.g. "1.799,00" vs "1,799.00")
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    const decimals = cleaned.length - lastComma - 1;
    normalized = decimals === 2 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
  } else if (lastDot > -1) {
    const decimals = cleaned.length - lastDot - 1;
    if (decimals === 3 && cleaned.split('.').length >= 2) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const deriveGroupSlug = (item: MetaCatalogRawProduct): string => {
  if (item.link) {
    try {
      const parsed = new URL(item.link);
      const seg = parsed.pathname.split('/').filter(Boolean).pop();
      if (seg) return seg.toLowerCase();
    } catch {
      // Fallback to item_group_id
    }
  }
  return item.item_group_id || 'product';
};

const deriveProductTitle = (
  title?: string | null,
  description?: string | null,
  link?: string | null,
  fallbackId?: string
): string => {
  const cleanTitle = sanitizeText(title, 120);
  if (cleanTitle) return cleanTitle;

  const cleanDesc = stripHtml(description);
  if (cleanDesc) {
    const match = cleanDesc.match(
      /^(.+?)\s+(?:ialah|is|menghadirkan|merupakan|generasi\s+\d{4}|dengan\s+chip|dalam\s+rangkaian|menyajikan)\b/i
    );
    if (match && match[1].trim().length >= 4 && match[1].trim().length <= 60) {
      return match[1].trim();
    }
    const first = cleanDesc.split(/[.,;–—]/)[0].trim();
    if (first.length >= 4 && first.length <= 55) return first;
  }

  if (link) {
    try {
      const slug = new URL(link).pathname.split('/').filter(Boolean).pop();
      if (slug) {
        return slug
          .replace(/[-_]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());
      }
    } catch {
      // Ignore invalid URL
    }
  }

  return fallbackId || 'TRX Product';
};

const groupMetaCatalogProducts = (rawRows: MetaCatalogRawProduct[]): ApiProduct[] => {
  const groupMap = new Map<string, ApiProduct>();
  const seenVariantIds = new Set<string>();

  for (const row of rawRows) {
    const groupKey = deriveGroupSlug(row);
    const derivedTitle = deriveProductTitle(row.title, row.description, row.link, groupKey);
    const cleanLink = isSafeHttpUrl(row.link) ? row.link : '';

    let group = groupMap.get(groupKey);
    if (!group) {
      group = {
        item_group_id: groupKey,
        title: derivedTitle,
        description: stripHtml(row.description) || '',
        availability: row.availability || 'in stock',
        condition: row.condition || 'new',
        link: cleanLink,
        brand: row.brand || 'Apple',
        product_type: row.product_type || '',
        google_product_category: row.google_product_category || null,
        fb_product_category: row.fb_product_category || null,
        custom_label_0: row.custom_label_0 || null,
        variants: [],
      };
      groupMap.set(groupKey, group);
    }

    const rawVariants = Array.isArray(row.variants) ? row.variants : [];
    for (const rv of rawVariants) {
      if (!rv.id || seenVariantIds.has(rv.id)) continue;
      seenVariantIds.add(rv.id);

      const price = parseMetaPrice(rv.price);
      const salePrice = rv.sale_price !== null && rv.sale_price !== undefined
        ? parseMetaPrice(rv.sale_price)
        : null;

      group.variants?.push({
        id: rv.id,
        meta_product_id: rv.meta_product_id || null,
        color: rv.color || null,
        image_link: isSafeHttpUrl(rv.image_link) ? rv.image_link : null,
        additional_image_link: toAdditionalImages(rv.additional_image_link),
        size: rv.size || null,
        price: price > 0 ? price : null,
        sale_price: salePrice && salePrice > 0 ? salePrice : null,
        sale_price_effective_date: rv.sale_price_effective_date || null,
        quantity_to_sell_on_facebook:
          typeof rv.quantity_to_sell_on_facebook === 'number'
            ? rv.quantity_to_sell_on_facebook
            : null,
        availability: rv.availability || row.availability || 'in stock',
      });
    }
  }

  return Array.from(groupMap.values()).filter((p) => (p.variants?.length || 0) > 0);
};

const fetchCatalogWithMeta = async (forceRefresh = false): Promise<CatalogCacheEntry> => {
  const now = Date.now();
  if (!forceRefresh && catalogCache && now - catalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return catalogCache;
  }

  const collected: MetaCatalogRawProduct[] = [];
  const limit = 100;
  let after: string | null = null;
  let hasMore = true;
  let pages = 0;
  let source = 'meta_catalog_api';
  let catalogId: string | null = null;
  let graphApiVersion: string | null = null;

  while (hasMore && pages < 15) {
    pages += 1;
    const params = new URLSearchParams({ limit: String(limit) });
    if (after) params.set('after', after);
    const url = `${PRODUCTS_API_URL}?${params.toString()}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    if (!response.ok) {
      throw new Error(`Meta Catalog Edge Function returned HTTP ${response.status}`);
    }
    const json = (await response.json()) as MetaCatalogResponse;
    if (json.source) source = json.source;
    if (json.catalog_id) catalogId = json.catalog_id;
    if (json.graph_api_version) graphApiVersion = json.graph_api_version;

    const rows = Array.isArray(json.data) ? json.data : [];
    if (rows.length === 0) break;
    collected.push(...rows);

    const nextCursor = json.pagination?.cursors?.after || null;
    if (json.pagination?.has_more && nextCursor && nextCursor !== after) {
      after = nextCursor;
    } else {
      hasMore = false;
    }
  }

  const grouped = groupMetaCatalogProducts(collected);
  const totalSkus = grouped.reduce((sum, p) => sum + (p.variants?.length || 0), 0);

  catalogCache = {
    fetchedAt: now,
    items: grouped,
    meta: {
      source,
      catalogId,
      graphApiVersion,
      totalSkus,
    },
  };
  return catalogCache;
};

const fetchCatalogProducts = async (forceRefresh = false): Promise<ApiProduct[]> => {
  const entry = await fetchCatalogWithMeta(forceRefresh);
  return entry.items;
};

const getVariantPricing = (
  variant?: ApiVariant | null
): { effective: number; original: number; hasSale: boolean } => {
  const basePrice = Number(variant?.price ?? 0);
  const rawSale =
    variant?.sale_price !== null && variant?.sale_price !== undefined
      ? Number(variant.sale_price)
      : 0;
  if (rawSale > 0 && (basePrice <= 0 || rawSale < basePrice)) {
    return {
      effective: rawSale,
      original: basePrice > rawSale ? basePrice : rawSale,
      hasSale: basePrice > rawSale,
    };
  }
  return {
    effective: basePrice,
    original: basePrice,
    hasSale: false,
  };
};

const findProductAndVariant = (
  products: ApiProduct[],
  productId: string,
  variantId?: string,
  color?: string,
  size?: string
): { product: ApiProduct; variant?: ApiVariant } | null => {
  const product = products.find((p) => p.item_group_id === productId);
  if (!product) return null;

  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (!variants.length) return { product, variant: undefined };

  if (variantId) {
    const exact = variants.find((v) => v.id === variantId);
    if (exact) return { product, variant: exact };
  }

  const normColor = sanitizeText(color, 80).toLowerCase();
  const normSize = sanitizeText(size, 80).toLowerCase();

  const matchColor = (v: ApiVariant) => !normColor || (v.color || '').trim().toLowerCase() === normColor;
  const matchSize = (v: ApiVariant) => !normSize || (v.size || '').trim().toLowerCase() === normSize;

  const variant =
    variants.find((v) => matchColor(v) && matchSize(v)) ||
    variants.find(matchColor) ||
    variants.find(matchSize) ||
    variants[0];

  return { product, variant };
};

const toAdditionalImages = (value?: string[] | string | null): string[] => {
  if (!value) return [];
  const arr = Array.isArray(value) ? value : [value];
  return arr.filter((url) => isSafeHttpUrl(url));
};

const mapToMetaCatalogItems = (products: ApiProduct[]): CatalogFeedItem[] => {
  const items: CatalogFeedItem[] = [];

  for (const product of products) {
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const rawAvailability = (product.availability || '').toLowerCase();
    const availability: 'in stock' | 'out of stock' = rawAvailability.includes('out')
      ? 'out of stock'
      : 'in stock';

    const rawCondition = (product.condition || '').toLowerCase();
    const condition: 'new' | 'refurbished' | 'used' = rawCondition.includes('refurb')
      ? 'refurbished'
      : rawCondition.includes('used')
        ? 'used'
        : 'new';

    const baseDescription =
      stripHtml(product.description) || `${product.title} available at TRX Online Store.`;
    const brand = titleCase(product.brand) || 'Apple';
    const fallbackLink = isSafeHttpUrl(product.link)
      ? product.link
      : DEFAULT_STORE_ORIGIN;

    for (const variant of variants) {
      const imageLink = isSafeHttpUrl(variant.image_link) ? variant.image_link : '';
      const basePrice = Number(variant.price ?? 0);
      const rawSale =
        variant.sale_price !== null && variant.sale_price !== undefined
          ? Number(variant.sale_price)
          : 0;
      const effectiveBase = basePrice > 0 ? basePrice : rawSale;
      if (!imageLink || effectiveBase <= 0) continue;

      const entry: CatalogFeedItem = {
        id: variant.id,
        item_group_id: product.item_group_id,
        title: product.title,
        description: baseDescription.slice(0, 5000),
        availability,
        condition,
        price: `${effectiveBase.toFixed(2)} MYR`,
        link: fallbackLink,
        image_link: imageLink,
        brand,
      };

      const extras = toAdditionalImages(variant.additional_image_link).slice(0, 10);
      if (extras.length > 0) entry.additional_image_link = extras;
      if (rawSale > 0 && basePrice > 0 && rawSale < basePrice) {
        entry.sale_price = `${rawSale.toFixed(2)} MYR`;
      }
      if (variant.color?.trim()) entry.color = variant.color.trim();
      if (variant.size?.trim()) entry.size = variant.size.trim();
      if (product.product_type?.trim()) entry.product_type = product.product_type.trim();
      if (
        typeof variant.quantity_to_sell_on_facebook === 'number' &&
        Number.isFinite(variant.quantity_to_sell_on_facebook)
      ) {
        entry.inventory = Math.max(0, Math.floor(variant.quantity_to_sell_on_facebook));
      }

      items.push(entry);
    }
  }

  return items;
};

// ── Meta WhatsApp Cloud API Client ──────────────────────────────────────────
interface SendWhatsAppResult {
  ok: boolean;
  configured: boolean;
  messageId?: string;
  error?: string;
}

const sendWhatsAppPayload = async (
  payload: Record<string, unknown>
): Promise<SendWhatsAppResult> => {
  const cfg = getWhatsAppConfig();
  if (!cfg.messagingConfigured) {
    return {
      ok: false,
      configured: false,
      error: 'WhatsApp Cloud API credentials are not configured on the server.',
    };
  }

  const endpoint = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
  try {
    const response = await fetch(endpoint, {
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

    const data = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string; code?: number };
    };

    if (!response.ok) {
      return {
        ok: false,
        configured: true,
        error: data.error?.message || `Meta API error (HTTP ${response.status})`,
      };
    }

    return {
      ok: true,
      configured: true,
      messageId: data.messages?.[0]?.id,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Unable to reach WhatsApp Cloud API.',
    };
  }
};

const sendWhatsAppProductMessage = async (
  toDigits: string,
  textBody: string,
  imageUrl?: string
): Promise<SendWhatsAppResult> => {
  if (imageUrl && isSafeHttpUrl(imageUrl)) {
    const imageResult = await sendWhatsAppPayload({
      to: toDigits,
      type: 'image',
      image: {
        link: imageUrl,
        caption: textBody.slice(0, 1024),
      },
    });
    if (imageResult.ok || !imageResult.configured) return imageResult;
  }

  return sendWhatsAppPayload({
    to: toDigits,
    type: 'text',
    text: {
      preview_url: true,
      body: textBody.slice(0, 4096),
    },
  });
};

// ── Express Application ─────────────────────────────────────────────────────
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(
  express.json({
    limit: '1mb',
    verify: (req: RawBodyRequest, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

const sendLimiter = createRateLimiter(20, 60_000);
const syncLimiter = createRateLimiter(6, 60_000);

// Sanitized Products Proxy (strips upstream pagination.next containing access tokens)
app.get('/api/products', async (req, res) => {
  try {
    const force = req.query.refresh === '1';
    const entry = await fetchCatalogWithMeta(force);
    res.json({
      success: true,
      source: entry.meta.source,
      catalog_id: entry.meta.catalogId,
      graph_api_version: entry.meta.graphApiVersion,
      data: entry.items,
      pagination: {
        total_products: entry.items.length,
        total_variants: entry.meta.totalSkus,
        has_more: false,
      },
    });
  } catch (err) {
    res.status(502).json({
      success: false,
      message: err instanceof Error ? err.message : 'Unable to fetch Meta Catalog products.',
    });
  }
});

// Proxy non-webhook WhatsApp API routes to Supabase Edge Function when active
const PROXIED_SUBPATHS = new Set([
  '/catalog-feed',
  '/send-product',
  '/send-bag',
  '/send-order',
  '/create-order',
  '/sync-catalog',
  '/events',
]);

app.use('/api/whatsapp', async (req, res, next) => {
  const subPath = req.path;
  if (!PROXIED_SUBPATHS.has(subPath) && !subPath.startsWith('/orders/')) {
    next();
    return;
  }

  const cfg = getWhatsAppConfig();
  if (cfg.backendMode === 'local' || !cfg.supabaseApiUrl) {
    next();
    return;
  }

  if (cfg.backendMode === 'auto') {
    const deployed = await probeSupabaseEdge(cfg);
    if (!deployed) {
      next();
      return;
    }
  }

  const search = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  const targetUrl = `${cfg.supabaseApiUrl}${subPath}${search}`;
  try {
    const headers: Record<string, string> = buildEdgeHeaders(cfg);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      headers['Content-Type'] = 'application/json';
    }
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body:
        req.method !== 'GET' && req.method !== 'HEAD' ? JSON.stringify(req.body ?? {}) : undefined,
      signal: AbortSignal.timeout(API_TIMEOUT_MS * 2),
    });

    if (upstream.status === 404 && cfg.backendMode === 'auto') {
      edgeProbeCache = { checkedAt: Date.now(), deployed: false };
      next();
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'application/json';
    const disposition = upstream.headers.get('content-disposition');
    res.status(upstream.status).setHeader('Content-Type', contentType);
    if (disposition) res.setHeader('Content-Disposition', disposition);
    const bodyText = await upstream.text();
    res.send(bodyText);
  } catch {
    if (cfg.backendMode === 'auto') {
      edgeProbeCache = { checkedAt: Date.now(), deployed: false };
      next();
      return;
    }
    res.status(502).json({
      ok: false,
      message: 'Unable to reach Supabase Edge Function whatsapp-api.',
    });
  }
});

// 1. Configuration Status (booleans only — never exposes secrets or IDs)
app.get('/api/whatsapp/status', async (_req, res) => {
  const cfg = getWhatsAppConfig();
  const forceProbe = cfg.backendMode !== 'local';
  let remoteStatus: Record<string, unknown> | null = null;

  if (forceProbe && cfg.supabaseApiUrl) {
    try {
      const upstream = await fetch(`${cfg.supabaseApiUrl}/status`, {
        headers: buildEdgeHeaders(cfg),
        signal: AbortSignal.timeout(5_000),
      });
      if (upstream.ok) {
        const parsed = (await upstream.json()) as Record<string, unknown>;
        if (parsed && parsed.ok === true) {
          remoteStatus = parsed;
          edgeProbeCache = { checkedAt: Date.now(), deployed: true };
        }
      } else {
        edgeProbeCache = { checkedAt: Date.now(), deployed: false };
      }
    } catch {
      edgeProbeCache = { checkedAt: Date.now(), deployed: false };
    }
  }

  if (remoteStatus) {
    const remoteBackend =
      remoteStatus.backend && typeof remoteStatus.backend === 'object'
        ? (remoteStatus.backend as Record<string, unknown>)
        : {};
    res.json({
      ...remoteStatus,
      backend: {
        ...remoteBackend,
        mode: 'supabase',
        configuredMode: cfg.backendMode,
        supabaseConfigured: Boolean(cfg.supabaseApiUrl),
        edgeFunctionDeployed: true,
        dbPersistenceConfigured: Boolean(
          remoteBackend.dbPersistenceConfigured || cfg.dbPersistenceConfigured
        ),
        supabaseApiUrl: cfg.supabaseApiUrl || null,
        supabaseWebhookUrl: cfg.supabaseWebhookUrl || null,
      },
    });
    return;
  }

  res.json({
    ok: true,
    messagingConfigured: cfg.messagingConfigured,
    catalogConfigured: cfg.catalogConfigured,
    flowConfigured: cfg.flowConfigured,
    webhookConfigured: cfg.webhookConfigured,
    hasBusinessPhone: Boolean(cfg.businessPhone),
    businessPhoneMasked: maskPhone(cfg.businessPhone) || null,
    apiVersion: cfg.apiVersion,
    webhookPath: '/api/whatsapp/webhook',
    catalogFeedPath: '/api/whatsapp/catalog-feed',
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
      mode: 'local',
      configuredMode: cfg.backendMode,
      supabaseConfigured: Boolean(cfg.supabaseApiUrl),
      edgeFunctionDeployed: false,
      dbPersistenceConfigured: cfg.dbPersistenceConfigured,
      supabaseApiUrl: cfg.supabaseApiUrl || null,
      supabaseWebhookUrl: cfg.supabaseWebhookUrl || null,
    },
  });
});

// 2. Live Meta / WhatsApp Commerce Catalog Feed (JSON or CSV)
app.get('/api/whatsapp/catalog-feed', async (req, res) => {
  try {
    const products = await fetchCatalogProducts();
    const items = mapToMetaCatalogItems(products);

    if (req.query.format === 'csv') {
      const headers = [
        'id',
        'item_group_id',
        'title',
        'description',
        'availability',
        'condition',
        'price',
        'sale_price',
        'link',
        'image_link',
        'brand',
        'color',
        'size',
        'product_type',
        'inventory',
      ];
      const rows = [headers.join(',')];
      for (const item of items) {
        rows.push(
          [
            item.id,
            item.item_group_id,
            item.title,
            item.description,
            item.availability,
            item.condition,
            item.price,
            item.sale_price || '',
            item.link,
            item.image_link,
            item.brand,
            item.color || '',
            item.size || '',
            item.product_type || '',
            item.inventory ?? '',
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="trx-whatsapp-catalog.csv"');
      res.send(rows.join('\n'));
      return;
    }

    res.json({
      ok: true,
      currency: 'MYR',
      totalProducts: products.length,
      totalVariants: items.length,
      generatedAt: new Date().toISOString(),
      items,
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to generate catalog feed.',
    });
  }
});

// 2b. Get sanitized order status by order_id
app.get('/api/whatsapp/orders/:orderId', (req, res) => {
  const orderId = sanitizeText(req.params.orderId, 32).toUpperCase();
  if (!/^TRX-[A-Z0-9]{4,16}$/.test(orderId)) {
    res.status(400).json({ ok: false, message: 'Invalid order ID format.' });
    return;
  }
  const order = checkoutOrders.get(orderId);
  if (!order) {
    res.status(404).json({ ok: false, message: 'Order not found.' });
    return;
  }
  res.json({
    ok: true,
    order: {
      orderId: order.orderId,
      orderStatus: order.orderStatus,
      waStatus: order.waStatus,
      subtotal: order.subtotal,
      discount: order.discount,
      shipping: order.shipping,
      total: order.total,
      currency: order.currency,
      paymentMethod: order.paymentMethod,
      promoCode: order.promoCode || null,
      deliverySummary: order.deliverySummary,
      items: order.items,
      confirmedAt: order.confirmedAt || null,
      cancelledAt: order.cancelledAt || null,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    },
  });
});

// 2c. Create order (Steps 1-3: authoritative server pricing, unique order_id, WA deep link)
app.post('/api/whatsapp/create-order', sendLimiter, async (req, res) => {
  const body = req.body as Record<string, unknown>;
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length || rawItems.length > 30) {
    res.status(400).json({ ok: false, message: 'Provide between 1 and 30 items.' });
    return;
  }

  const promoCode = sanitizeText(body.promoCode, 24).toUpperCase();
  const paymentMethod = sanitizeText(body.paymentMethod, 60) || 'WhatsApp Checkout';
  const customer =
    body.customer && typeof body.customer === 'object'
      ? (body.customer as Record<string, unknown>)
      : {};
  const customerName = sanitizeText(customer.name, 80);
  const customerPhone = normalizePhoneNumber(customer.phone);
  const customerStreet = sanitizeText(customer.street, 140);
  const customerCity = sanitizeText(customer.city, 80);
  const deliverySummary = [customerStreet, customerCity].filter(Boolean).join(', ');

  if (!customerName || !customerPhone || !deliverySummary) {
    res.status(400).json({
      ok: false,
      message: 'Customer name, valid phone number, and delivery address are required.',
    });
    return;
  }

  let products: ApiProduct[];
  try {
    products = await fetchCatalogProducts();
  } catch (err) {
    res.status(502).json({
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to load product catalog.',
    });
    return;
  }

  const verifiedItems: StoredCheckoutOrder['items'] = [];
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
      name: match.product.title,
      color: match.variant?.color || color || '',
      size: match.variant?.size || size || '',
      image: isSafeHttpUrl(match.variant?.image_link) ? match.variant.image_link : '',
      qty,
      price: unitPrice,
      lineTotal,
    });
  }

  if (!verifiedItems.length) {
    res.status(400).json({
      ok: false,
      message: 'None of the requested items matched the live Meta Catalog.',
    });
    return;
  }

  const cfg = getWhatsAppConfig();
  const discount = promoCode === 'TRX15' ? Math.round(subtotal * 0.15) : 0;
  const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_SHIPPING_FEE;
  const total = Math.max(0, subtotal - discount + shipping);
  const orderId = generateOrderId();
  const flowToken = generateFlowToken();
  const nowIso = new Date().toISOString();

  checkoutOrders.set(orderId, {
    orderId,
    orderStatus: 'pending_whatsapp',
    waStatus: 'pending',
    flowToken,
    customerName,
    customerPhoneMasked: maskPhone(customerPhone),
    deliverySummary,
    paymentMethod,
    promoCode: promoCode || undefined,
    subtotal,
    discount,
    shipping,
    total,
    currency: 'MYR',
    items: verifiedItems,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  const prefilledMessage = `Hi TRX Online Store, I would like to review and confirm my order ${orderId}.`;
  const deepLinkUrl = buildWaMeUrl(cfg.businessPhone, prefilledMessage);

  pushEvent({
    direction: 'outbound',
    kind: 'order',
    summary: `Order ${orderId} created (${totalQty} items · ${formatRm(total)}) — awaiting WhatsApp`,
    targetMasked: maskPhone(customerPhone),
    status: 'preview',
  });

  res.status(201).json({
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
    dbSaved: cfg.dbPersistenceConfigured,
  });
});

// 3. Send Single Product Card via WhatsApp Cloud API
app.post('/api/whatsapp/send-product', sendLimiter, async (req, res) => {
  const body = req.body as Record<string, unknown>;
  const productId = sanitizeText(body.productId, 120);
  const variantId = sanitizeText(body.variantId, 120) || undefined;
  const color = sanitizeText(body.color, 80) || undefined;
  const size = sanitizeText(body.size, 80) || undefined;
  const note = sanitizeText(body.note, 300);
  const target = body.target === 'store' ? 'store' : 'customer';
  const rawQty = Number(body.qty ?? 1);
  const qty = Number.isFinite(rawQty) ? Math.min(99, Math.max(1, Math.floor(rawQty))) : 1;

  if (!productId) {
    res.status(400).json({ ok: false, message: 'Product ID is required.' });
    return;
  }

  const cfg = getWhatsAppConfig();
  const recipientDigits =
    target === 'store'
      ? cfg.businessPhone || normalizePhoneNumber(body.to)
      : normalizePhoneNumber(body.to);

  let products: ApiProduct[];
  try {
    products = await fetchCatalogProducts();
  } catch (err) {
    res.status(502).json({
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to load product catalog.',
    });
    return;
  }

  const match = findProductAndVariant(products, productId, variantId, color, size);
  if (!match) {
    res.status(404).json({ ok: false, message: 'Product not found in TRX catalog.' });
    return;
  }

  const { product, variant } = match;
  const pricing = getVariantPricing(variant);
  const unitPrice = pricing.effective;
  const variantLabel = [variant?.color, variant?.size].filter(Boolean).join(' · ') || 'Standard';
  const imageUrl = isSafeHttpUrl(variant?.image_link) ? variant?.image_link : undefined;
  const productLink = isSafeHttpUrl(product.link) ? product.link : undefined;

  const lines = [
    `*${product.title}*`,
    `Brand: ${titleCase(product.brand) || 'Apple'}`,
    `Variant: ${variantLabel}`,
    `Qty: ${qty}`,
    pricing.hasSale
      ? `Price: ${formatRm(unitPrice)} (was ${formatRm(pricing.original)})`
      : `Price: ${formatRm(unitPrice)}`,
    qty > 1 ? `Total: *${formatRm(unitPrice * qty)}*` : '',
    `Availability: ${titleCase(product.availability || 'in stock')}`,
    note ? `\nNote: ${note}` : '',
    productLink ? `\nView product: ${productLink}` : '',
    '\n— TRX Online Store',
  ].filter(Boolean);

  const messageText = lines.join('\n');
  const waMeUrl = buildWaMeUrl(recipientDigits, messageText);

  if (!cfg.messagingConfigured || !recipientDigits) {
    pushEvent({
      direction: 'outbound',
      kind: 'product',
      summary: `${product.title} (${variantLabel}) ×${qty}`,
      targetMasked: maskPhone(recipientDigits),
      status: 'preview',
    });

    res.json({
      ok: false,
      configured: cfg.messagingConfigured,
      mode: 'preview',
      message: !cfg.messagingConfigured
        ? 'WhatsApp Cloud API is not configured yet. Use preview copy or open WhatsApp directly.'
        : 'Please provide a valid WhatsApp phone number (e.g. +60123456789).',
      previewMessage: messageText,
      waMeUrl,
      verifiedProduct: {
        id: product.item_group_id,
        title: product.title,
        variant: variantLabel,
        unitPrice,
        totalPrice: unitPrice * qty,
        qty,
      },
    });
    return;
  }

  const sendResult = await sendWhatsAppProductMessage(recipientDigits, messageText, imageUrl);
  pushEvent({
    direction: 'outbound',
    kind: 'product',
    summary: `${product.title} (${variantLabel}) ×${qty}`,
    targetMasked: maskPhone(recipientDigits),
    messageId: sendResult.messageId,
    status: sendResult.ok ? 'sent' : 'failed',
  });

  if (!sendResult.ok) {
    res.status(502).json({
      ok: false,
      configured: true,
      mode: 'error',
      message: sendResult.error || 'Failed to send WhatsApp message.',
      previewMessage: messageText,
      waMeUrl,
    });
    return;
  }

  res.json({
    ok: true,
    configured: true,
    mode: 'sent',
    messageId: sendResult.messageId,
    previewMessage: messageText,
    waMeUrl,
    verifiedProduct: {
      id: product.item_group_id,
      title: product.title,
      variant: variantLabel,
      unitPrice,
      totalPrice: unitPrice * qty,
      qty,
    },
  });
});

// 4. Share Shopping Bag or Order Confirmation via WhatsApp Cloud API (server-priced)
const handleCartOrOrderSend = (kind: 'bag' | 'order') => {
  return async (req: Request, res: Response): Promise<void> => {
    const body = req.body as Record<string, unknown>;
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (!rawItems.length || rawItems.length > 30) {
      res.status(400).json({ ok: false, message: 'Provide between 1 and 30 items.' });
      return;
    }

    const orderId = sanitizeText(body.orderId, 40) || undefined;
    const promoCode = sanitizeText(body.promoCode, 24).toUpperCase();
    const paymentMethod = sanitizeText(body.paymentMethod, 60);
    const customer =
      body.customer && typeof body.customer === 'object'
        ? (body.customer as Record<string, unknown>)
        : {};
    const customerName = sanitizeText(customer.name, 80);
    const customerStreet = sanitizeText(customer.street, 140);
    const customerCity = sanitizeText(customer.city, 80);

    const cfg = getWhatsAppConfig();
    const target = body.target === 'store' ? 'store' : 'customer';
    const recipientDigits =
      target === 'store'
        ? cfg.businessPhone || normalizePhoneNumber(body.to)
        : normalizePhoneNumber(body.to);

    let products: ApiProduct[];
    try {
      products = await fetchCatalogProducts();
    } catch (err) {
      res.status(502).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to load product catalog.',
      });
      return;
    }

    const resolvedLines: string[] = [];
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

      const opts = [match.variant?.color || color, match.variant?.size || size]
        .filter(Boolean)
        .join(' · ');
      resolvedLines.push(
        `• ${qty}× ${match.product.title}${opts ? ` (${opts})` : ''} — ${formatRm(lineTotal)}`
      );
    }

    if (!resolvedLines.length) {
      res.status(400).json({
        ok: false,
        message: 'None of the requested items matched the live TRX catalog.',
      });
      return;
    }

    const discount = promoCode === 'TRX15' ? subtotal * 0.15 : 0;
    const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_SHIPPING_FEE;
    const total = Math.max(0, subtotal - discount + shipping);

    const header =
      kind === 'order' && orderId
        ? `*Order Confirmed — #${orderId}*`
        : '*TRX Online Store — Shopping Bag*';

    const messageParts = [
      header,
      customerName ? `Customer: ${customerName}` : '',
      '',
      ...resolvedLines,
      '',
      `Subtotal: ${formatRm(subtotal)}`,
      discount > 0 ? `Discount (TRX15): -${formatRm(discount)}` : '',
      `Shipping: ${shipping === 0 ? 'Free' : formatRm(shipping)}`,
      `*Total: ${formatRm(total)}*`,
      paymentMethod ? `Payment: ${paymentMethod}` : '',
      customerStreet || customerCity
        ? `Delivery: ${[customerStreet, customerCity].filter(Boolean).join(', ')}`
        : '',
      '\n— TRX Online Store',
    ].filter((line) => line !== undefined);

    const messageText = messageParts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const waMeUrl = buildWaMeUrl(recipientDigits, messageText);

    if (!cfg.messagingConfigured || !recipientDigits) {
      pushEvent({
        direction: 'outbound',
        kind,
        summary:
          kind === 'order' && orderId
            ? `Order #${orderId} (${totalQty} items · ${formatRm(total)})`
            : `Bag (${totalQty} items · ${formatRm(total)})`,
        targetMasked: maskPhone(recipientDigits),
        status: 'preview',
      });

      res.json({
        ok: false,
        configured: cfg.messagingConfigured,
        mode: 'preview',
        message: !cfg.messagingConfigured
          ? 'WhatsApp Cloud API is not configured yet. Preview ready below.'
          : 'Please provide a valid WhatsApp phone number.',
        previewMessage: messageText,
        waMeUrl,
        verifiedTotal: total,
      });
      return;
    }

    const sendResult = await sendWhatsAppPayload({
      to: recipientDigits,
      type: 'text',
      text: { preview_url: false, body: messageText.slice(0, 4096) },
    });

    pushEvent({
      direction: 'outbound',
      kind,
      summary:
        kind === 'order' && orderId
          ? `Order #${orderId} (${totalQty} items · ${formatRm(total)})`
          : `Bag (${totalQty} items · ${formatRm(total)})`,
      targetMasked: maskPhone(recipientDigits),
      messageId: sendResult.messageId,
      status: sendResult.ok ? 'sent' : 'failed',
    });

    if (!sendResult.ok) {
      res.status(502).json({
        ok: false,
        configured: true,
        mode: 'error',
        message: sendResult.error || 'Failed to send WhatsApp message.',
        previewMessage: messageText,
        waMeUrl,
      });
      return;
    }

    res.json({
      ok: true,
      configured: true,
      mode: 'sent',
      messageId: sendResult.messageId,
      previewMessage: messageText,
      waMeUrl,
      verifiedTotal: total,
    });
  };
};

app.post('/api/whatsapp/send-bag', sendLimiter, handleCartOrOrderSend('bag'));
app.post('/api/whatsapp/send-order', sendLimiter, handleCartOrOrderSend('order'));

// 5. Sync Live TRX Products to Meta WhatsApp Commerce Catalog
app.post('/api/whatsapp/sync-catalog', syncLimiter, async (_req, res) => {
  const cfg = getWhatsAppConfig();

  let products: ApiProduct[];
  try {
    products = await fetchCatalogProducts(true);
  } catch (err) {
    res.status(502).json({
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to fetch TRX product catalog.',
    });
    return;
  }

  const catalogItems = mapToMetaCatalogItems(products);

  if (!cfg.catalogConfigured) {
    pushEvent({
      direction: 'sync',
      kind: 'catalog_sync',
      summary: `Preview ready: ${catalogItems.length} variants from ${products.length} products`,
      status: 'preview',
    });

    res.json({
      ok: false,
      configured: false,
      mode: 'preview',
      message:
        'WHATSAPP_ACCESS_TOKEN and WHATSAPP_CATALOG_ID are not set in Supabase Secrets yet. Deploy supabase/functions/whatsapp-api or download the CSV feed below.',
      totalProducts: products.length,
      totalVariants: catalogItems.length,
      sampleItem: catalogItems[0] || null,
    });
    return;
  }

  const batchEndpoint = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.catalogId)}/items_batch`;
  const chunkSize = 500;
  let syncedCount = 0;
  const handles: string[] = [];

  try {
    for (let i = 0; i < catalogItems.length; i += chunkSize) {
      const chunk = catalogItems.slice(i, i + chunkSize);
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

      const response = await fetch(batchEndpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          item_type: 'PRODUCT_ITEM',
          requests,
        }),
        signal: AbortSignal.timeout(API_TIMEOUT_MS * 2),
      });

      const data = (await response.json().catch(() => ({}))) as {
        handles?: string[];
        error?: { message?: string };
      };

      if (!response.ok) {
        pushEvent({
          direction: 'sync',
          kind: 'catalog_sync',
          summary: `Sync failed after ${syncedCount}/${catalogItems.length} variants`,
          status: 'failed',
        });
        res.status(502).json({
          ok: false,
          configured: true,
          mode: 'error',
          message: data.error?.message || `Meta Catalog API returned HTTP ${response.status}`,
          totalProducts: products.length,
          totalVariants: catalogItems.length,
          syncedCount,
        });
        return;
      }

      syncedCount += chunk.length;
      if (Array.isArray(data.handles)) handles.push(...data.handles);
    }

    pushEvent({
      direction: 'sync',
      kind: 'catalog_sync',
      summary: `Synced ${syncedCount} variants (${products.length} products) to Meta Catalog`,
      status: 'synced',
    });

    res.json({
      ok: true,
      configured: true,
      mode: 'synced',
      totalProducts: products.length,
      totalVariants: catalogItems.length,
      syncedCount,
      handles,
    });
  } catch (err) {
    pushEvent({
      direction: 'sync',
      kind: 'catalog_sync',
      summary: 'Catalog sync request failed',
      status: 'failed',
    });
    res.status(502).json({
      ok: false,
      configured: true,
      mode: 'error',
      message: err instanceof Error ? err.message : 'Unable to reach Meta Catalog API.',
    });
  }
});

// 6. Meta WhatsApp Cloud API Webhook Verification
app.get('/api/whatsapp/webhook', (req, res) => {
  const cfg = getWhatsAppConfig();
  if (!cfg.verifyToken) {
    res.status(503).send('Webhook verify token not configured');
    return;
  }

  const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : '';
  const token =
    typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : '';
  const challenge =
    typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : '';

  if (mode === 'subscribe' && token && timingSafeEqualString(token, cfg.verifyToken)) {
    res.status(200).type('text/plain').send(challenge);
    return;
  }

  res.status(403).send('Forbidden');
});

// 7. Meta WhatsApp Cloud API Incoming Webhook Handler (HMAC-SHA256 verified)
app.post('/api/whatsapp/webhook', async (req: RawBodyRequest, res) => {
  const cfg = getWhatsAppConfig();
  if (!cfg.appSecret) {
    res.status(503).json({ ok: false, message: 'Webhook app secret not configured.' });
    return;
  }

  const signatureHeader = req.get('X-Hub-Signature-256') || '';
  const rawBody = req.rawBody;
  if (!rawBody || !signatureHeader.startsWith('sha256=')) {
    res.status(401).json({ ok: false, message: 'Missing webhook signature.' });
    return;
  }

  const expected =
    'sha256=' + crypto.createHmac('sha256', cfg.appSecret).update(rawBody).digest('hex');
  if (!timingSafeEqualString(signatureHeader, expected)) {
    res.status(401).json({ ok: false, message: 'Invalid webhook signature.' });
    return;
  }

  // Acknowledge immediately to satisfy Meta webhook delivery requirements
  res.sendStatus(200);

  try {
    const payload = req.body as {
      object?: string;
      entry?: Array<{
        changes?: Array<{
          value?: {
            messages?: Array<{
              from?: string;
              type?: string;
              text?: { body?: string };
              interactive?: {
                type?: string;
                button_reply?: { id?: string; title?: string };
                nfm_reply?: { name?: string; response_json?: string; body?: string };
              };
              order?: {
                catalog_id?: string;
                product_items?: Array<{
                  product_retailer_id?: string;
                  quantity?: number;
                  item_price?: number;
                  currency?: string;
                }>;
              };
            }>;
          };
        }>;
      }>;
    };

    if (payload.object !== 'whatsapp_business_account') return;

    const messages =
      payload.entry?.flatMap((e) =>
        (e.changes || []).flatMap((c) => c.value?.messages || [])
      ) || [];

    if (!messages.length) return;

    const products = await fetchCatalogProducts();

    for (const msg of messages) {
      const fromDigits = normalizePhoneNumber(msg.from);
      if (!fromDigits) continue;

      if (msg.type === 'order' && msg.order?.product_items?.length) {
        const orderLines: string[] = [];
        let orderTotal = 0;

        for (const item of msg.order.product_items) {
          const retailerId = sanitizeText(item.product_retailer_id, 120);
          const qty = Math.max(1, Math.floor(Number(item.quantity ?? 1)));
          const parent = products.find((p) =>
            (p.variants || []).some((v) => v.id === retailerId)
          );
          const variant = parent?.variants?.find((v) => v.id === retailerId);
          const unitPrice = variant
            ? getVariantPricing(variant).effective
            : Number(item.item_price || 0);
          orderTotal += unitPrice * qty;
          orderLines.push(
            `• ${qty}× ${parent?.title || retailerId} — ${formatRm(unitPrice * qty)}`
          );
        }

        pushEvent({
          direction: 'inbound',
          kind: 'webhook_order',
          summary: `WhatsApp Catalog Order (${msg.order.product_items.length} items · ${formatRm(orderTotal)})`,
          targetMasked: maskPhone(fromDigits),
          status: 'received',
        });

        await sendWhatsAppPayload({
          to: fromDigits,
          type: 'text',
          text: {
            body: [
              '*Thank you for your order!*',
              'We received your TRX catalog order:',
              '',
              ...orderLines,
              '',
              `*Estimated Total: ${formatRm(orderTotal)}*`,
              'Our team will confirm stock & delivery shortly.',
            ].join('\n'),
          },
        });
        continue;
      }

      if (msg.type === 'interactive' && msg.interactive) {
        let decision: 'confirm' | 'cancel' | null = null;
        let targetOrderId = '';
        let submittedFlowToken = '';
        let isFlowReply = false;

        if (msg.interactive.type === 'nfm_reply' && msg.interactive.nfm_reply?.response_json) {
          isFlowReply = true;
          try {
            const parsed = JSON.parse(msg.interactive.nfm_reply.response_json) as Record<
              string,
              unknown
            >;
            const rawDecision = sanitizeText(parsed.decision ?? parsed.action, 20).toLowerCase();
            if (rawDecision === 'confirm' || rawDecision === 'cancel') {
              decision = rawDecision;
            }
            targetOrderId = sanitizeText(parsed.order_id, 32).toUpperCase();
            submittedFlowToken = sanitizeText(parsed.flow_token, 128);
          } catch {
            // Ignore malformed JSON
          }
        } else if (
          msg.interactive.type === 'button_reply' &&
          msg.interactive.button_reply?.id
        ) {
          const btnId = sanitizeText(msg.interactive.button_reply.id, 64);
          const match = btnId.match(/^(confirm|cancel)_order:(TRX-[A-Z0-9]{4,16})$/i);
          if (match) {
            decision = match[1].toLowerCase() === 'confirm' ? 'confirm' : 'cancel';
            targetOrderId = match[2].toUpperCase();
          }
        }

        if (decision && /^TRX-[A-Z0-9]{4,16}$/.test(targetOrderId)) {
          const order = checkoutOrders.get(targetOrderId);
          if (!order) {
            await sendWhatsAppPayload({
              to: fromDigits,
              type: 'text',
              text: { body: `Sorry, we could not find order *${targetOrderId}*.` },
            });
            continue;
          }

          if (
            isFlowReply &&
            (!submittedFlowToken || !timingSafeEqualString(submittedFlowToken, order.flowToken))
          ) {
            await sendWhatsAppPayload({
              to: fromDigits,
              type: 'text',
              text: { body: `Verification failed for order *${targetOrderId}*.` },
            });
            continue;
          }

          if (order.orderStatus === 'confirmed' || order.orderStatus === 'cancelled') {
            await sendWhatsAppPayload({
              to: fromDigits,
              type: 'text',
              text: {
                body: `Order *${targetOrderId}* has already been *${order.orderStatus}*.`,
              },
            });
            continue;
          }

          const nextStatus = decision === 'confirm' ? 'confirmed' : 'cancelled';
          const nowIso = new Date().toISOString();
          order.orderStatus = nextStatus;
          order.waStatus = nextStatus;
          order.updatedAt = nowIso;
          if (nextStatus === 'confirmed') order.confirmedAt = nowIso;
          else order.cancelledAt = nowIso;

          pushEvent({
            direction: 'inbound',
            kind: 'flow_reply',
            summary: `Order ${targetOrderId} ${nextStatus} via ${isFlowReply ? 'WhatsApp Flow' : 'button reply'}`,
            targetMasked: maskPhone(fromDigits),
            status: 'received',
          });

          await sendWhatsAppPayload({
            to: fromDigits,
            type: 'text',
            text: {
              body:
                nextStatus === 'confirmed'
                  ? `*Order Confirmed — ${targetOrderId}*\nTotal: *${formatRm(order.total)}*\nThank you! Our team will prepare your order shortly.`
                  : `*Order Cancelled — ${targetOrderId}*\nYour order has been cancelled. Reply *katalog* anytime to continue shopping.`,
            },
          });
          continue;
        }
      }

      if (msg.type === 'text' && msg.text?.body) {
        const incoming = sanitizeText(msg.text.body, 200);
        const q = incoming.toLowerCase();

        const orderMatch = incoming.match(/\b(TRX-[A-Z0-9]{4,16})\b/i);
        if (orderMatch) {
          const orderId = orderMatch[1].toUpperCase();
          const order = checkoutOrders.get(orderId);
          pushEvent({
            direction: 'inbound',
            kind: 'webhook_text',
            summary: `Order lookup: ${orderId}`,
            targetMasked: maskPhone(fromDigits),
            status: 'received',
          });

          if (!order) {
            await sendWhatsAppPayload({
              to: fromDigits,
              type: 'text',
              text: { body: `We could not find order *${orderId}*.` },
            });
            continue;
          }

          if (order.orderStatus === 'confirmed' || order.orderStatus === 'cancelled') {
            await sendWhatsAppPayload({
              to: fromDigits,
              type: 'text',
              text: {
                body: `Order *${orderId}* is already *${order.orderStatus}*.\nTotal: *${formatRm(order.total)}*`,
              },
            });
            continue;
          }

          order.orderStatus = 'awaiting_confirmation';
          order.waStatus = 'sent';
          order.updatedAt = new Date().toISOString();

          const itemsSummary = order.items
            .map(
              (item) =>
                `${item.qty}x ${item.name}${[item.color, item.size].filter(Boolean).length ? ` (${[item.color, item.size].filter(Boolean).join(' · ')})` : ''} - ${formatRm(item.lineTotal)}`
            )
            .join('\n')
            .slice(0, 900);

          if (cfg.flowId) {
            await sendWhatsAppPayload({
              to: fromDigits,
              type: 'interactive',
              interactive: {
                type: 'flow',
                header: { type: 'text', text: `Order ${orderId}` },
                body: {
                  text: `Please review your order summary (${formatRm(order.total)}) and confirm or cancel inside the flow.`,
                },
                footer: { text: 'TRX Online Store' },
                action: {
                  name: 'flow',
                  parameters: {
                    flow_message_version: '3',
                    flow_token: order.flowToken,
                    flow_id: cfg.flowId,
                    flow_cta: 'Review Order',
                    flow_action: 'navigate',
                    flow_action_payload: {
                      screen: 'ORDER_SUMMARY',
                      data: {
                        order_id: orderId,
                        flow_token: order.flowToken,
                        customer_name: order.customerName,
                        items_summary: itemsSummary,
                        subtotal: formatRm(order.subtotal),
                        discount: order.discount > 0 ? `-${formatRm(order.discount)}` : 'RM 0',
                        shipping: order.shipping === 0 ? 'Free' : formatRm(order.shipping),
                        total: formatRm(order.total),
                        payment_method: order.paymentMethod,
                        delivery_address: order.deliverySummary,
                      },
                    },
                  },
                },
              },
            });
          } else {
            await sendWhatsAppPayload({
              to: fromDigits,
              type: 'interactive',
              interactive: {
                type: 'button',
                body: {
                  text: `*Order Summary — ${orderId}*\n\n${itemsSummary}\n\n*Total: ${formatRm(order.total)}*`.slice(
                    0,
                    1024
                  ),
                },
                action: {
                  buttons: [
                    {
                      type: 'reply',
                      reply: { id: `confirm_order:${orderId}`, title: 'Confirm Order' },
                    },
                    {
                      type: 'reply',
                      reply: { id: `cancel_order:${orderId}`, title: 'Cancel Order' },
                    },
                  ],
                },
              },
            });
          }

          pushEvent({
            direction: 'outbound',
            kind: 'flow_sent',
            summary: `Sent ${cfg.flowId ? 'WhatsApp Flow' : 'confirmation buttons'} for ${orderId}`,
            targetMasked: maskPhone(fromDigits),
            status: 'sent',
          });
          continue;
        }

        pushEvent({
          direction: 'inbound',
          kind: 'webhook_text',
          summary: `Incoming query: "${incoming.slice(0, 60)}"`,
          targetMasked: maskPhone(fromDigits),
          status: 'received',
        });

        const isCatalogQuery = ['katalog', 'catalog', 'produk', 'products', 'list', 'halo', 'hi'].some(
          (kw) => q === kw || q.includes('katalog') || q.includes('catalog')
        );

        const matches = isCatalogQuery
          ? products.slice(0, 5)
          : products
              .filter(
                (p) =>
                  p.title.toLowerCase().includes(q) ||
                  (p.brand || '').toLowerCase().includes(q) ||
                  (p.product_type || '').toLowerCase().includes(q)
              )
              .slice(0, 3);

        const firstVariant = matches.length === 1 ? matches[0].variants?.[0] : undefined;
        if (firstVariant) {
          const prod = matches[0];
          const v = firstVariant;
          const pricing = getVariantPricing(v);
          const reply = [
            `*${prod.title}*`,
            `Price: ${formatRm(pricing.effective)}`,
            `Status: ${titleCase(prod.availability || 'in stock')}`,
            prod.link ? `Link: ${prod.link}` : '',
          ]
            .filter(Boolean)
            .join('\n');
          await sendWhatsAppProductMessage(
            fromDigits,
            reply,
            isSafeHttpUrl(v.image_link) ? v.image_link : undefined
          );
        } else if (matches.length > 0) {
          const replyLines = matches.map((p) => {
            const firstPrice = p.variants?.length ? getVariantPricing(p.variants[0]).effective : 0;
            return `• *${p.title}* — ${formatRm(firstPrice)}`;
          });
          await sendWhatsAppPayload({
            to: fromDigits,
            type: 'text',
            text: {
              body: [
                isCatalogQuery ? '*TRX Featured Catalog*' : `*Search results for "${incoming.slice(0, 40)}"*`,
                '',
                ...replyLines,
                '',
                'Reply with a product name for details & photos.',
              ].join('\n'),
            },
          });
        } else {
          await sendWhatsAppPayload({
            to: fromDigits,
            type: 'text',
            text: {
              body: 'Hi from TRX Online Store! Reply *katalog* to see our featured products, or type a product name (e.g. *iPhone*, *MacBook*, *AirPods*).',
            },
          });
        }
      }
    }
  } catch {
    // Already acknowledged 200 to Meta; keep errors silent to avoid exposing internals
  }
});

// 8. Recent Activity Events (non-sensitive summaries only)
app.get('/api/whatsapp/events', async (_req, res) => {
  const remoteEvents = await fetchSupabaseEvents();
  res.json({ ok: true, events: remoteEvents ?? eventLog });
});

// ── Vite Dev Middleware / Production Static Serving ─────────────────────────
const startServer = async () => {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ ok: false, message: 'API route not found.' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TRX Online Store server listening on http://localhost:${PORT}`);
  });
};

void startServer();
