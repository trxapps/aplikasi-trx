// Client-side helper types and API wrappers for WhatsApp Cloud API routes.
// No tokens or credentials ever touch the browser.

export interface WhatsAppBackendInfo {
  mode: 'supabase' | 'local';
  configuredMode?: 'auto' | 'supabase' | 'local';
  supabaseConfigured: boolean;
  edgeFunctionDeployed: boolean;
  dbPersistenceConfigured: boolean;
  supabaseApiUrl: string | null;
  supabaseWebhookUrl: string | null;
}

export interface WhatsAppStatus {
  ok: boolean;
  messagingConfigured: boolean;
  catalogConfigured: boolean;
  flowConfigured?: boolean;
  webhookConfigured: boolean;
  hasBusinessPhone: boolean;
  businessPhoneMasked: string | null;
  apiVersion: string;
  webhookPath: string;
  catalogFeedPath: string;
  envStatus: Record<string, boolean>;
  backend?: WhatsAppBackendInfo;
}

export type WhatsAppOrderStatus =
  | 'pending_whatsapp'
  | 'awaiting_confirmation'
  | 'confirmed'
  | 'cancelled';

export interface CreateWhatsAppOrderPayload {
  promoCode?: string;
  paymentMethod?: string;
  customer: {
    name: string;
    phone: string;
    street: string;
    city: string;
  };
  items: Array<{
    productId: string;
    variantId?: string;
    color?: string;
    size?: string;
    qty: number;
  }>;
}

export interface CreateWhatsAppOrderResponse {
  ok: boolean;
  message?: string;
  orderId?: string;
  orderStatus?: WhatsAppOrderStatus;
  subtotal?: number;
  discount?: number;
  shipping?: number;
  total?: number;
  currency?: string;
  items?: Array<{
    productId: string;
    variantId?: string;
    title: string;
    color?: string;
    size?: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  prefilledMessage?: string;
  deepLinkUrl?: string;
  businessPhoneConfigured?: boolean;
  dbSaved?: boolean;
}

export interface WhatsAppOrderLookupResponse {
  ok: boolean;
  message?: string;
  order?: {
    orderId: string;
    orderStatus: WhatsAppOrderStatus;
    waStatus: string;
    subtotal: number;
    discount: number;
    shipping: number;
    total: number;
    currency: string;
    paymentMethod?: string | null;
    promoCode?: string | null;
    deliverySummary?: string | null;
    confirmedAt?: string | null;
    cancelledAt?: string | null;
    createdAt?: string | null;
    updatedAt?: string | null;
  };
}

export interface WhatsAppSendResponse {
  ok: boolean;
  configured: boolean;
  mode: 'sent' | 'preview' | 'error';
  message?: string;
  messageId?: string;
  previewMessage?: string;
  waMeUrl?: string;
  verifiedTotal?: number;
}

export interface WhatsAppSyncResponse {
  ok: boolean;
  configured: boolean;
  mode: 'synced' | 'preview' | 'error';
  message?: string;
  totalProducts?: number;
  totalVariants?: number;
  syncedCount?: number;
  handles?: string[];
}

export interface WhatsAppEventItem {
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

export const isSafeWaMeUrl = (url?: string): boolean => {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'wa.me';
  } catch {
    return false;
  }
};

export async function fetchWhatsAppStatus(): Promise<WhatsAppStatus> {
  const res = await fetch('/api/whatsapp/status');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as WhatsAppStatus;
}

export async function fetchWhatsAppEvents(): Promise<WhatsAppEventItem[]> {
  const res = await fetch('/api/whatsapp/events');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { events?: WhatsAppEventItem[] };
  return Array.isArray(data.events) ? data.events : [];
}

export async function createWhatsAppCheckoutOrder(
  payload: CreateWhatsAppOrderPayload
): Promise<CreateWhatsAppOrderResponse> {
  const res = await fetch('/api/whatsapp/create-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as CreateWhatsAppOrderResponse;
  if (!res.ok && data.ok !== false) {
    return { ok: false, message: `Order request failed (HTTP ${res.status})` };
  }
  return data;
}

export async function fetchWhatsAppOrderStatus(
  orderId: string
): Promise<WhatsAppOrderLookupResponse> {
  const res = await fetch(`/api/whatsapp/orders/${encodeURIComponent(orderId)}`);
  const data = (await res.json().catch(() => ({}))) as WhatsAppOrderLookupResponse;
  if (!res.ok && data.ok !== false) {
    return { ok: false, message: `Unable to fetch order status (HTTP ${res.status})` };
  }
  return data;
}

export async function sendProductViaWhatsApp(payload: {
  productId: string;
  variantId?: string;
  color?: string;
  size?: string;
  qty: number;
  target: 'customer' | 'store';
  to?: string;
  note?: string;
}): Promise<WhatsAppSendResponse> {
  const res = await fetch('/api/whatsapp/send-product', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as WhatsAppSendResponse;
}

export async function sendBagOrOrderViaWhatsApp(
  kind: 'bag' | 'order',
  payload: {
    orderId?: string;
    target: 'customer' | 'store';
    to?: string;
    promoCode?: string;
    paymentMethod?: string;
    customer?: { name: string; street: string; city: string };
    items: Array<{
      productId: string;
      variantId?: string;
      color?: string;
      size?: string;
      qty: number;
    }>;
  }
): Promise<WhatsAppSendResponse> {
  const endpoint = kind === 'order' ? '/api/whatsapp/send-order' : '/api/whatsapp/send-bag';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as WhatsAppSendResponse;
}

export async function syncCatalogToWhatsApp(): Promise<WhatsAppSyncResponse> {
  const res = await fetch('/api/whatsapp/sync-catalog', { method: 'POST' });
  return (await res.json()) as WhatsAppSyncResponse;
}
