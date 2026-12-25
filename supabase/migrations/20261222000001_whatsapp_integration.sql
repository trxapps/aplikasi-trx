-- ============================================================================
-- TRX Online Store — WhatsApp Cloud API Integration Tables
-- Run via `supabase db push` or Supabase SQL Editor on project axednjikcambzbkxyqpp
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Non-sensitive event log (outbound sends, inbound webhook queries, catalog syncs)
create table if not exists public.whatsapp_events (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('outbound', 'inbound', 'sync')),
  kind text not null check (kind in ('product', 'bag', 'order', 'catalog_sync', 'webhook_text', 'webhook_order')),
  summary text not null,
  target_masked text,
  message_id text,
  status text not null check (status in ('sent', 'preview', 'received', 'failed', 'synced')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_whatsapp_events_created_at
  on public.whatsapp_events (created_at desc);

-- 2. WhatsApp order confirmations & native WhatsApp catalog orders
create table if not exists public.whatsapp_orders (
  id uuid primary key default gen_random_uuid(),
  order_ref text not null,
  source text not null default 'checkout' check (source in ('checkout', 'whatsapp_catalog')),
  customer_name text,
  customer_phone_masked text,
  delivery_summary text,
  payment_method text,
  promo_code text,
  subtotal numeric(12, 2) not null default 0,
  discount numeric(12, 2) not null default 0,
  shipping numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  currency text not null default 'MYR',
  items jsonb not null default '[]'::jsonb,
  wa_message_id text,
  wa_status text not null default 'preview' check (wa_status in ('sent', 'preview', 'received', 'failed')),
  created_at timestamptz not null default now()
);

create index if not exists idx_whatsapp_orders_created_at
  on public.whatsapp_orders (created_at desc);

create index if not exists idx_whatsapp_orders_order_ref
  on public.whatsapp_orders (order_ref);

-- 3. Meta Commerce Catalog sync history
create table if not exists public.whatsapp_catalog_syncs (
  id uuid primary key default gen_random_uuid(),
  total_products integer not null default 0,
  total_variants integer not null default 0,
  synced_count integer not null default 0,
  status text not null check (status in ('synced', 'preview', 'failed')),
  handles jsonb not null default '[]'::jsonb,
  error_message text,
  created_at timestamptz not null default now()
);

create index if not exists idx_whatsapp_catalog_syncs_created_at
  on public.whatsapp_catalog_syncs (created_at desc);

-- Enable Row Level Security (strict service-role-only access by default)
alter table public.whatsapp_events enable row level security;
alter table public.whatsapp_orders enable row level security;
alter table public.whatsapp_catalog_syncs enable row level security;

-- Drop any accidental anon policies
drop policy if exists "service_role_whatsapp_events" on public.whatsapp_events;
create policy "service_role_whatsapp_events"
  on public.whatsapp_events
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "service_role_whatsapp_orders" on public.whatsapp_orders;
create policy "service_role_whatsapp_orders"
  on public.whatsapp_orders
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "service_role_whatsapp_catalog_syncs" on public.whatsapp_catalog_syncs;
create policy "service_role_whatsapp_catalog_syncs"
  on public.whatsapp_catalog_syncs
  for all
  to service_role
  using (true)
  with check (true);
