# Integrasi WhatsApp Cloud API → Supabase Backend

Backend WhatsApp Cloud API untuk TRX Online Store sudah disiapkan agar dapat langsung di-deploy ke proyek Supabase `axednjikcambzbkxyqpp`.

## Struktur File
- `migrations/20261222000001_whatsapp_integration.sql` — Tabel `whatsapp_events`, `whatsapp_orders`, dan `whatsapp_catalog_syncs` dengan RLS ketat (khusus `service_role`).
- `functions/whatsapp-api/index.ts` — Edge Function untuk status, catalog feed (JSON/CSV), kirim produk, keranjang, pesanan, dan sinkronisasi Meta Commerce Catalog.
- `functions/whatsapp-webhook/index.ts` — Edge Function webhook Meta dengan verifikasi `X-Hub-Signature-256` (HMAC-SHA256), auto-reply katalog, dan penyimpanan order WhatsApp Catalog.

## Langkah Deploy ke Supabase

```bash
# 1. Login & hubungkan ke proyek Supabase
supabase login
supabase link --project-ref axednjikcambzbkxyqpp

# 2. Jalankan migrasi tabel WhatsApp
supabase db push

# 3. Simpan secrets Meta Cloud API di Supabase
supabase secrets set \
  WHATSAPP_ACCESS_TOKEN="EAAG..." \
  WHATSAPP_PHONE_NUMBER_ID="1234567890" \
  WHATSAPP_CATALOG_ID="1234567890" \
  WHATSAPP_FLOW_ID="123456789012345" \
  WHATSAPP_VERIFY_TOKEN="trx-verify-token-acak" \
  WHATSAPP_APP_SECRET="app-secret-meta" \
  WHATSAPP_BUSINESS_PHONE="60123456789" \
  WHATSAPP_INTERNAL_SECRET="secret-internal-acak"

# 4. Deploy kedua Edge Functions
supabase functions deploy whatsapp-api
supabase functions deploy whatsapp-webhook --no-verify-jwt
```

## Alur Checkout WhatsApp Flow (9 Langkah)
1. Pembeli menekan **Place Order** di halaman Checkout.
2. Frontend memanggil `POST /api/whatsapp/create-order` → diteruskan ke `whatsapp-api/create-order` yang menghitung harga resmi dari Meta Catalog, membuat `order_id` unik (`TRX-XXXXXXXX`) serta `flow_token`, lalu menyimpan ke tabel `public.whatsapp_orders` dengan status `pending_whatsapp`.
3. Sistem mengembalikan deep link `https://wa.me/<WHATSAPP_BUSINESS_PHONE>?text=...` berisi `order_id` dan menampilkannya untuk dibuka pembeli.
4. Pembeli mengirim pesan berisi `order_id` tersebut ke nomor WhatsApp bisnis.
5. `whatsapp-webhook` menerima pesan dan mengekstrak `order_id`.
6. Webhook mengambil detail pesanan dari `public.whatsapp_orders`.
7. Webhook mengirim **WhatsApp Flow** (`ORDER_SUMMARY` dari `supabase/whatsapp-flow.json`) dan memperbarui status ke `awaiting_confirmation`. (Jika `WHATSAPP_FLOW_ID` belum diatur di Supabase Secrets, otomatis fallback ke tombol interaktif **Confirm Order / Cancel Order**.)
8. Pembeli memilih **Confirm Order** atau **Cancel Order** di WhatsApp Flow.
9. Webhook memvalidasi `flow_token` (constant-time), memperbarui status di database ke `confirmed` atau `cancelled`, dan mengirim pesan konfirmasi akhir ke pembeli.

## Upload WhatsApp Flow di Meta
1. Buka **Meta WhatsApp Manager → Account tools → Flows → Create Flow**.
2. Unggah/salin isi file `supabase/whatsapp-flow.json`.
3. Publikasikan Flow dan salin **Flow ID** ke Supabase Secret `WHATSAPP_FLOW_ID`.

## Konfigurasi Webhook di Meta Developer Console
- **Callback URL**: `https://axednjikcambzbkxyqpp.supabase.co/functions/v1/whatsapp-webhook`
- **Verify Token**: sama dengan `WHATSAPP_VERIFY_TOKEN`
- **Subscribed Fields**: `messages`

## Koneksi dari Aplikasi Frontend
Semua kredensial WhatsApp Cloud API (**tidak perlu** diisi di frontend maupun panel Secrets aplikasi ini) cukup disimpan di **Supabase Secrets** di atas. Aplikasi cukup memanggil Edge Functions Supabase:
- `SUPABASE_URL` = `https://axednjikcambzbkxyqpp.supabase.co`
- `SUPABASE_FUNCTIONS_BASE_URL` = `https://axednjikcambzbkxyqpp.supabase.co/functions/v1`
- `WHATSAPP_BACKEND_MODE` = `auto` (otomatis mengarah ke `whatsapp-api` setelah di-deploy)
- `WHATSAPP_INTERNAL_SECRET` = opsional, sama dengan secret di Supabase jika ingin mengunci endpoint kirim/sync agar hanya bisa dipanggil oleh server proxy aplikasi ini.
