-- ============================================================================
-- TRX Online Store — WhatsApp Cloud API Checkout Flow Migration
-- Supports 9-step Place Order -> Deep Link -> Webhook -> WhatsApp Flow -> DB Update
-- ============================================================================

alter table public.whatsapp_orders
  add column if not exists order_status text not null default 'pending_whatsapp',
  add column if not exists flow_token text,
  add column if not exists confirmed_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

-- Ensure unique order_ref for exact idempotent lookup by webhook
create unique index if not exists idx_whatsapp_orders_order_ref_unique
  on public.whatsapp_orders (order_ref);

-- Index flow_token for fast Flow reply verification
create index if not exists idx_whatsapp_orders_flow_token
  on public.whatsapp_orders (flow_token)
  where flow_token is not null;

-- Replace check constraint on order_status safely
alter table public.whatsapp_orders
  drop constraint if exists whatsapp_orders_order_status_check;

alter table public.whatsapp_orders
  add constraint whatsapp_orders_order_status_check
  check (order_status in ('pending_whatsapp', 'awaiting_confirmation', 'confirmed', 'cancelled'));

-- Extend wa_status constraint to cover flow & cancellation states
alter table public.whatsapp_orders
  drop constraint if exists whatsapp_orders_wa_status_check;

alter table public.whatsapp_orders
  add constraint whatsapp_orders_wa_status_check
  check (wa_status in ('pending', 'sent', 'preview', 'received', 'failed', 'confirmed', 'cancelled'));

-- Extend whatsapp_events kind check constraint for checkout & Flow reply events
alter table public.whatsapp_events
  drop constraint if exists whatsapp_events_kind_check;

alter table public.whatsapp_events
  add constraint whatsapp_events_kind_check
  check (
    kind in (
      'product',
      'bag',
      'order',
      'catalog_sync',
      'webhook_text',
      'webhook_order',
      'flow_sent',
      'flow_reply'
    )
  );
