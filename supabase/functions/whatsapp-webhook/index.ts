// Supabase Edge Function: whatsapp-webhook
// Receives Meta WhatsApp Cloud API webhooks directly on Supabase:
//   GET  -> Webhook verification handshake (hub.verify_token)
//   POST -> HMAC-SHA256 verified incoming messages & WhatsApp Catalog orders

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

interface ApiVariant {
  id: string;
  meta_product_id?: string | null;
  image_link?: string | null;
  price: number | string | null;
  sale_price?: number | string | null;
}

interface ApiProduct {
  item_group_id: string;
  title: string | null;
  description?: string | null;
  brand?: string | null;
  product_type?: string | null;
  availability?: string | null;
  link?: string | null;
  variants?: ApiVariant[];
}

const API_TIMEOUT_MS = 12_000;
const getEnv = (key: string): string => (Deno.env.get(key) || '').trim();

const normalizePhone = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 12) {
    digits = `60${digits.slice(1)}`;
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
};

const maskPhone = (digits?: string | null): string | null =>
  digits && digits.length >= 4 ? `•••${digits.slice(-4)}` : null;

const sanitizeText = (value: unknown, maxLen: number): string =>
  typeof value === 'string'
    ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen)
    : '';

const isSafeHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const p = new URL(value.trim());
    return p.protocol === 'https:' || p.protocol === 'http:';
  } catch {
    return false;
  }
};

const formatRm = (amount: number): string =>
  `RM ${Math.round(Number(amount || 0)).toLocaleString('en-MY', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;

const titleCase = (v?: string | null): string =>
  v
    ? v
        .trim()
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')
    : '';

const timingSafeEqual = (a: string, b: string): boolean => {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i += 1) diff |= ba[i] ^ bb[i];
  return diff === 0;
};

const verifyHmacSha256 = async (secret: string, rawBody: ArrayBuffer, header: string): Promise<boolean> => {
  if (!header.startsWith('sha256=')) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, rawBody);
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return timingSafeEqual(header, `sha256=${hex}`);
};

const dbInsert = async (
  supabaseUrl: string,
  serviceRoleKey: string,
  table: string,
  row: Record<string, unknown>
): Promise<void> => {
  if (!supabaseUrl || !serviceRoleKey) return;
  try {
    await fetch(`${supabaseUrl}/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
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
  const d = (item.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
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

const fetchCatalog = async (productsUrl: string): Promise<ApiProduct[]> => {
  if (!isSafeHttpUrl(productsUrl)) return [];
  const rawCollected: ApiProduct[] = [];
  let after: string | null = null;
  let pages = 0;

  while (pages < 10) {
    pages += 1;
    const params = new URLSearchParams({ limit: '100' });
    if (after) params.set('after', after);
    const res = await fetch(`${productsUrl}?${params.toString()}`, {
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) break;
    const json = (await res.json()) as {
      data?: ApiProduct[];
      pagination?: { has_more?: boolean; cursors?: { after?: string } };
    };
    const rows = Array.isArray(json.data) ? json.data : [];
    if (!rows.length) break;
    rawCollected.push(...rows);
    const nextCursor = json.pagination?.cursors?.after || null;
    if (json.pagination?.has_more && nextCursor && nextCursor !== after) {
      after = nextCursor;
    } else {
      break;
    }
  }

  const map = new Map<string, ApiProduct>();
  const seen = new Set<string>();
  for (const row of rawCollected) {
    const key = deriveGroupSlug(row);
    let g = map.get(key);
    if (!g) {
      g = { ...row, item_group_id: key, title: deriveTitle(row, key), variants: [] };
      map.set(key, g);
    }
    for (const v of row.variants || []) {
      if (!v.id || seen.has(v.id)) continue;
      seen.add(v.id);
      g.variants!.push(v);
    }
  }
  return Array.from(map.values()).filter((p) => (p.variants?.length || 0) > 0);
};

const getEffectivePrice = (v?: ApiVariant | null): number => {
  const base = parseMetaPrice(v?.price);
  const sale = v?.sale_price !== null && v?.sale_price !== undefined ? parseMetaPrice(v.sale_price) : 0;
  return sale > 0 && (base <= 0 || sale < base) ? sale : base;
};

const sendMetaReply = async (
  apiVersion: string,
  phoneNumberId: string,
  accessToken: string,
  payload: Record<string, unknown>
): Promise<void> => {
  if (!phoneNumberId || !accessToken) return;
  try {
    await fetch(
      `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...payload,
        }),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      }
    );
  } catch {
    // Keep webhook responses resilient
  }
};

interface StoredOrder {
  order_ref: string;
  order_status?: string | null;
  wa_status?: string | null;
  flow_token?: string | null;
  customer_name?: string | null;
  delivery_summary?: string | null;
  payment_method?: string | null;
  subtotal?: number | string | null;
  discount?: number | string | null;
  shipping?: number | string | null;
  total?: number | string | null;
  items?: Array<{
    name?: string;
    title?: string;
    color?: string;
    size?: string;
    qty?: number;
    price?: number;
    lineTotal?: number;
  }>;
}

const dbSelectOrderByRef = async (
  supabaseUrl: string,
  serviceRoleKey: string,
  orderRef: string
): Promise<StoredOrder | null> => {
  if (!supabaseUrl || !serviceRoleKey) return null;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/whatsapp_orders?order_ref=eq.${encodeURIComponent(orderRef)}&select=order_ref,order_status,wa_status,flow_token,customer_name,delivery_summary,payment_method,subtotal,discount,shipping,total,items&limit=1`,
      {
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as StoredOrder[];
    return rows[0] || null;
  } catch {
    return null;
  }
};

const dbUpdateOrderByRef = async (
  supabaseUrl: string,
  serviceRoleKey: string,
  orderRef: string,
  patch: Record<string, unknown>
): Promise<boolean> => {
  if (!supabaseUrl || !serviceRoleKey) return false;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/whatsapp_orders?order_ref=eq.${encodeURIComponent(orderRef)}`,
      {
        method: 'PATCH',
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          ...patch,
          updated_at: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
};

const formatOrderItemsSummary = (order: StoredOrder): string => {
  const items = Array.isArray(order.items) ? order.items : [];
  if (!items.length) return 'Order items';
  return items
    .map((item) => {
      const name = item.name || item.title || 'Item';
      const opts = [item.color, item.size].filter(Boolean).join(' · ');
      const qty = Math.max(1, Number(item.qty || 1));
      const amt = Number(item.lineTotal ?? Number(item.price || 0) * qty);
      return `${qty}x ${name}${opts ? ` (${opts})` : ''} - ${formatRm(amt)}`;
    })
    .join('\n')
    .slice(0, 900);
};

Deno.serve(async (req: Request) => {
  const supabaseUrl = getEnv('SUPABASE_URL').replace(/\/+$/, '');
  const serviceRoleKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  const verifyToken = getEnv('WHATSAPP_VERIFY_TOKEN');
  const appSecret = getEnv('WHATSAPP_APP_SECRET');
  const accessToken = getEnv('WHATSAPP_ACCESS_TOKEN');
  const phoneNumberId = getEnv('WHATSAPP_PHONE_NUMBER_ID');
  const flowId = getEnv('WHATSAPP_FLOW_ID');
  const rawVersion = getEnv('WHATSAPP_API_VERSION') || 'v21.0';
  const apiVersion = /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : 'v21.0';
  const productsUrl =
    getEnv('TRX_PRODUCTS_API_URL') ||
    (supabaseUrl ? `${supabaseUrl}/functions/v1/get-meta-catalog-products` : '');

  // 1. Meta Webhook Verification (GET)
  if (req.method === 'GET') {
    if (!verifyToken) {
      return new Response('Webhook verify token not configured', { status: 503 });
    }
    const url = new URL(req.url);
    const mode = url.searchParams.get('hub.mode') || '';
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';

    if (mode === 'subscribe' && token && timingSafeEqual(token, verifyToken)) {
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      });
    }
    return new Response('Forbidden', { status: 403 });
  }

  // 2. Incoming Meta Webhook Event (POST)
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  if (!appSecret) {
    return new Response(JSON.stringify({ ok: false, message: 'App secret not configured.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rawBody = await req.arrayBuffer();
  const signatureHeader = req.headers.get('X-Hub-Signature-256') || '';
  const valid = await verifyHmacSha256(appSecret, rawBody, signatureHeader);
  if (!valid) {
    return new Response(JSON.stringify({ ok: false, message: 'Invalid webhook signature.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const textBody = new TextDecoder().decode(rawBody);
    const payload = JSON.parse(textBody) as {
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
                product_items?: Array<{
                  product_retailer_id?: string;
                  quantity?: number;
                  item_price?: number;
                }>;
              };
            }>;
          };
        }>;
      }>;
    };

    if (payload.object !== 'whatsapp_business_account') {
      return new Response('OK', { status: 200 });
    }

    const messages =
      payload.entry?.flatMap((e) => (e.changes || []).flatMap((c) => c.value?.messages || [])) ||
      [];

    if (messages.length > 0) {
      const products = await fetchCatalog(productsUrl);

      for (const msg of messages) {
        const fromDigits = normalizePhone(msg.from);
        if (!fromDigits) continue;

        if (msg.type === 'order' && msg.order?.product_items?.length) {
          const lines: string[] = [];
          const items: Array<Record<string, unknown>> = [];
          let total = 0;

          for (const item of msg.order.product_items) {
            const retailerId = sanitizeText(item.product_retailer_id, 120);
            const qty = Math.max(1, Math.floor(Number(item.quantity ?? 1)));
            const parent = products.find((p) =>
              (p.variants || []).some((v) => v.id === retailerId)
            );
            const variant = parent?.variants?.find((v) => v.id === retailerId);
            const unitPrice = variant
              ? getEffectivePrice(variant)
              : Number(item.item_price || 0);
            const lineTotal = unitPrice * qty;
            total += lineTotal;
            lines.push(`• ${qty}× ${parent?.title || retailerId} — ${formatRm(lineTotal)}`);
            items.push({
              productId: parent?.item_group_id || null,
              variantId: retailerId,
              title: parent?.title || retailerId,
              qty,
              unitPrice,
              lineTotal,
            });
          }

          const orderRef = `WA-${Date.now().toString().slice(-6)}`;
          await dbInsert(supabaseUrl, serviceRoleKey, 'whatsapp_orders', {
            order_ref: orderRef,
            source: 'whatsapp_catalog',
            customer_phone_masked: maskPhone(fromDigits),
            subtotal: total,
            discount: 0,
            shipping: 0,
            total,
            currency: 'MYR',
            items,
            wa_status: 'received',
          });
          await dbInsert(supabaseUrl, serviceRoleKey, 'whatsapp_events', {
            direction: 'inbound',
            kind: 'webhook_order',
            summary: `WhatsApp Catalog Order #${orderRef} (${items.length} items · ${formatRm(total)})`,
            target_masked: maskPhone(fromDigits),
            status: 'received',
          });

          await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
            to: fromDigits,
            type: 'text',
            text: {
              body: [
                `*Order Received — #${orderRef}*`,
                '',
                ...lines,
                '',
                `*Estimated Total: ${formatRm(total)}*`,
                'Our team will confirm stock & delivery shortly.',
              ].join('\n'),
            },
          });
          continue;
        }

        // Step 8 & 9: Handle WhatsApp Flow submission (nfm_reply) or interactive button reply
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
              const rawDecision = sanitizeText(
                parsed.decision ?? parsed.action,
                20
              ).toLowerCase();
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
            const order = await dbSelectOrderByRef(supabaseUrl, serviceRoleKey, targetOrderId);
            if (!order) {
              await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                to: fromDigits,
                type: 'text',
                text: { body: `Sorry, we could not find order *${targetOrderId}*.` },
              });
              continue;
            }

            // Strictly validate flow_token for WhatsApp Flow submissions
            if (isFlowReply && order.flow_token) {
              if (!submittedFlowToken || !timingSafeEqual(submittedFlowToken, order.flow_token)) {
                await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                  to: fromDigits,
                  type: 'text',
                  text: {
                    body: `Verification failed for order *${targetOrderId}*. Please re-open the order message from TRX Online Store.`,
                  },
                });
                continue;
              }
            }

            if (order.order_status === 'confirmed' || order.order_status === 'cancelled') {
              await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                to: fromDigits,
                type: 'text',
                text: {
                  body: `Order *${targetOrderId}* has already been *${order.order_status}*.`,
                },
              });
              continue;
            }

            const nextStatus = decision === 'confirm' ? 'confirmed' : 'cancelled';
            const nowIso = new Date().toISOString();
            await dbUpdateOrderByRef(supabaseUrl, serviceRoleKey, targetOrderId, {
              order_status: nextStatus,
              wa_status: nextStatus,
              ...(nextStatus === 'confirmed'
                ? { confirmed_at: nowIso }
                : { cancelled_at: nowIso }),
            });

            await dbInsert(supabaseUrl, serviceRoleKey, 'whatsapp_events', {
              direction: 'inbound',
              kind: 'flow_reply',
              summary: `Order ${targetOrderId} ${nextStatus} via ${isFlowReply ? 'WhatsApp Flow' : 'button reply'}`,
              target_masked: maskPhone(fromDigits),
              status: 'received',
            });

            await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
              to: fromDigits,
              type: 'text',
              text: {
                body:
                  nextStatus === 'confirmed'
                    ? `*Order Confirmed — ${targetOrderId}*\nTotal: *${formatRm(Number(order.total || 0))}*\nThank you! Our team will prepare your order shortly.`
                    : `*Order Cancelled — ${targetOrderId}*\nYour order has been cancelled. Reply *katalog* anytime to continue shopping.`,
              },
            });
            continue;
          }
        }

        if (msg.type === 'text' && msg.text?.body) {
          const incoming = sanitizeText(msg.text.body, 200);
          const q = incoming.toLowerCase();

          // Step 5, 6, 7: Detect order_id, load from DB, send WhatsApp Flow summary
          const orderMatch = incoming.match(/\b(TRX-[A-Z0-9]{4,16})\b/i);
          if (orderMatch) {
            const orderId = orderMatch[1].toUpperCase();
            const order = await dbSelectOrderByRef(supabaseUrl, serviceRoleKey, orderId);

            await dbInsert(supabaseUrl, serviceRoleKey, 'whatsapp_events', {
              direction: 'inbound',
              kind: 'webhook_text',
              summary: `Order lookup: ${orderId}`,
              target_masked: maskPhone(fromDigits),
              status: 'received',
            });

            if (!order) {
              await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                to: fromDigits,
                type: 'text',
                text: {
                  body: `We could not find order *${orderId}*. Please double-check your Order ID from checkout.`,
                },
              });
              continue;
            }

            if (order.order_status === 'confirmed' || order.order_status === 'cancelled') {
              await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                to: fromDigits,
                type: 'text',
                text: {
                  body: `Order *${orderId}* is already *${order.order_status}*.\nTotal: *${formatRm(Number(order.total || 0))}*`,
                },
              });
              continue;
            }

            const tokenBytes = new Uint8Array(16);
            crypto.getRandomValues(tokenBytes);
            const flowToken =
              order.flow_token ||
              `ft_${Array.from(tokenBytes)
                .map((b) => b.toString(16).padStart(2, '0'))
                .join('')}`;

            await dbUpdateOrderByRef(supabaseUrl, serviceRoleKey, orderId, {
              order_status: 'awaiting_confirmation',
              flow_token: flowToken,
              wa_status: 'sent',
            });

            const itemsSummary = formatOrderItemsSummary(order);
            const subtotalStr = formatRm(Number(order.subtotal || 0));
            const discountNum = Number(order.discount || 0);
            const discountStr = discountNum > 0 ? `-${formatRm(discountNum)}` : 'RM 0';
            const shippingNum = Number(order.shipping || 0);
            const shippingStr = shippingNum === 0 ? 'Free' : formatRm(shippingNum);
            const totalStr = formatRm(Number(order.total || 0));

            if (flowId) {
              await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                to: fromDigits,
                type: 'interactive',
                interactive: {
                  type: 'flow',
                  header: { type: 'text', text: `Order ${orderId}` },
                  body: {
                    text: `Please review your order summary (${totalStr}) and confirm or cancel inside the flow.`,
                  },
                  footer: { text: 'TRX Online Store' },
                  action: {
                    name: 'flow',
                    parameters: {
                      flow_message_version: '3',
                      flow_token: flowToken,
                      flow_id: flowId,
                      flow_cta: 'Review Order',
                      flow_action: 'navigate',
                      flow_action_payload: {
                        screen: 'ORDER_SUMMARY',
                        data: {
                          order_id: orderId,
                          flow_token: flowToken,
                          customer_name: sanitizeText(order.customer_name || 'Customer', 60),
                          items_summary: itemsSummary,
                          subtotal: subtotalStr,
                          discount: discountStr,
                          shipping: shippingStr,
                          total: totalStr,
                          payment_method: sanitizeText(
                            order.payment_method || 'WhatsApp Checkout',
                            60
                          ),
                          delivery_address: sanitizeText(order.delivery_summary || '-', 140),
                        },
                      },
                    },
                  },
                },
              });
            } else {
              // Fallback interactive buttons when WHATSAPP_FLOW_ID is not yet set in Supabase Secrets
              await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                to: fromDigits,
                type: 'interactive',
                interactive: {
                  type: 'button',
                  body: {
                    text: [
                      `*Order Summary — ${orderId}*`,
                      '',
                      itemsSummary,
                      '',
                      `Subtotal: ${subtotalStr}`,
                      discountNum > 0 ? `Discount: ${discountStr}` : '',
                      `Shipping: ${shippingStr}`,
                      `*Total: ${totalStr}*`,
                      order.delivery_summary ? `Delivery: ${order.delivery_summary}` : '',
                    ]
                      .filter(Boolean)
                      .join('\n')
                      .slice(0, 1024),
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

            await dbInsert(supabaseUrl, serviceRoleKey, 'whatsapp_events', {
              direction: 'outbound',
              kind: 'flow_sent',
              summary: `Sent ${flowId ? 'WhatsApp Flow' : 'confirmation buttons'} for ${orderId}`,
              target_masked: maskPhone(fromDigits),
              status: 'sent',
            });
            continue;
          }

          await dbInsert(supabaseUrl, serviceRoleKey, 'whatsapp_events', {
            direction: 'inbound',
            kind: 'webhook_text',
            summary: `Incoming query: "${incoming.slice(0, 60)}"`,
            target_masked: maskPhone(fromDigits),
            status: 'received',
          });

          const isCatalog = ['katalog', 'catalog', 'produk', 'products', 'list', 'halo', 'hi'].some(
            (kw) => q === kw || q.includes('katalog') || q.includes('catalog')
          );

          const matches = isCatalog
            ? products.slice(0, 5)
            : products
                .filter(
                  (p) =>
                    (p.title || '').toLowerCase().includes(q) ||
                    (p.brand || '').toLowerCase().includes(q) ||
                    (p.product_type || '').toLowerCase().includes(q)
                )
                .slice(0, 3);

          const firstVariant = matches.length === 1 ? matches[0].variants?.[0] : undefined;
          if (firstVariant) {
            const prod = matches[0];
            const caption = [
              `*${prod.title}*`,
              `Price: ${formatRm(getEffectivePrice(firstVariant))}`,
              `Status: ${titleCase(prod.availability || 'in stock')}`,
              prod.link ? `Link: ${prod.link}` : '',
            ]
              .filter(Boolean)
              .join('\n');

            if (isSafeHttpUrl(firstVariant.image_link)) {
              await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                to: fromDigits,
                type: 'image',
                image: { link: firstVariant.image_link, caption: caption.slice(0, 1024) },
              });
            } else {
              await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
                to: fromDigits,
                type: 'text',
                text: { preview_url: true, body: caption },
              });
            }
          } else if (matches.length > 0) {
            const lines = matches.map(
              (p) => `• *${p.title}* — ${formatRm(getEffectivePrice(p.variants?.[0]))}`
            );
            await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
              to: fromDigits,
              type: 'text',
              text: {
                body: [
                  isCatalog
                    ? '*TRX Featured Catalog*'
                    : `*Search results for "${incoming.slice(0, 40)}"*`,
                  '',
                  ...lines,
                  '',
                  'Reply with a product name for details & photos.',
                ].join('\n'),
              },
            });
          } else {
            await sendMetaReply(apiVersion, phoneNumberId, accessToken, {
              to: fromDigits,
              type: 'text',
              text: {
                body: 'Hi from TRX Online Store! Reply *katalog* to browse featured products, or type a product name (e.g. *iPhone*, *MacBook*, *AirPods*).',
              },
            });
          }
        }
      }
    }
  } catch {
    // Acknowledge 200 to prevent Meta webhook retry storms
  }

  return new Response('OK', { status: 200 });
});
