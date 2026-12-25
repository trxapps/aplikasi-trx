import React, { useEffect, useState, useCallback } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  Webhook,
  AlertCircle,
} from 'lucide-react';
import {
  fetchWhatsAppEvents,
  syncCatalogToWhatsApp,
} from '../lib/whatsapp';
import type {
  WhatsAppEventItem,
  WhatsAppStatus,
  WhatsAppSyncResponse,
} from '../lib/whatsapp';

interface HubProductSummary {
  id: string;
  name: string;
  category: string;
  price: number;
  variantCount: number;
  image?: string;
}

interface WhatsAppHubProps {
  status: WhatsAppStatus | null;
  products: HubProductSummary[];
  onRefreshStatus: () => Promise<void>;
  onTestProduct: (productId: string) => void;
  onToast: (msg: string) => void;
}

const ENV_LABELS: Array<{ key: string; label: string }> = [
  { key: 'WHATSAPP_ACCESS_TOKEN', label: 'Access Token' },
  { key: 'WHATSAPP_PHONE_NUMBER_ID', label: 'Phone Number ID' },
  { key: 'WHATSAPP_CATALOG_ID', label: 'Meta Catalog ID' },
  { key: 'WHATSAPP_FLOW_ID', label: 'Meta Flow ID' },
  { key: 'WHATSAPP_VERIFY_TOKEN', label: 'Webhook Verify Token' },
  { key: 'WHATSAPP_APP_SECRET', label: 'Webhook App Secret' },
  { key: 'WHATSAPP_BUSINESS_PHONE', label: 'Store Phone Number' },
];

export function WhatsAppHub({
  status,
  products,
  onRefreshStatus,
  onTestProduct,
  onToast,
}: WhatsAppHubProps) {
  const [events, setEvents] = useState<WhatsAppEventItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<WhatsAppSyncResponse | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const totalVariants = products.reduce((sum, p) => sum + p.variantCount, 0);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const backend = status?.backend;
  const supabaseWebhookUrl =
    backend?.supabaseWebhookUrl ||
    'https://axednjikcambzbkxyqpp.supabase.co/functions/v1/whatsapp-webhook';
  const supabaseApiUrl =
    backend?.supabaseApiUrl ||
    'https://axednjikcambzbkxyqpp.supabase.co/functions/v1/whatsapp-api';
  const webhookUrl =
    backend?.edgeFunctionDeployed
      ? supabaseWebhookUrl
      : `${origin}${status?.webhookPath || '/api/whatsapp/webhook'}`;
  const feedUrl =
    backend?.edgeFunctionDeployed
      ? `${supabaseApiUrl}/catalog-feed`
      : `${origin}${status?.catalogFeedPath || '/api/whatsapp/catalog-feed'}`;

  const loadEvents = useCallback(async () => {
    try {
      const list = await fetchWhatsAppEvents();
      setEvents(list);
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([onRefreshStatus(), loadEvents()]);
      onToast('Status refreshed');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSyncCatalog = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await syncCatalogToWhatsApp();
      setSyncResult(res);
      await loadEvents();
      if (res.ok) {
        onToast(`Synced ${res.syncedCount} variants`);
      } else if (res.mode === 'preview') {
        onToast(`Prepared ${res.totalVariants} variants (preview)`);
      } else {
        onToast(res.message || 'Catalog sync failed');
      }
    } catch {
      onToast('Network error during catalog sync');
    } finally {
      setSyncing(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} copied`);
    } catch {
      onToast(`Unable to copy ${label}`);
    }
  };

  return (
    <div className="px-4 pt-4 pb-8 space-y-4 animate-page">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-[14px] bg-[#25D366]/14 text-[#169C46] flex items-center justify-center shrink-0">
            <MessageCircle className="w-5 h-5" />
          </span>
          <div>
            <h1 className="text-[19px] font-extrabold tracking-[-0.02em] text-[#1D1D1F]">
              WhatsApp Cloud API
            </h1>
            <p className="text-[12px] text-[#6E6E73]">
              Meta Graph {status?.apiVersion || 'v21.0'} · Catalog &amp; Orders
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          aria-label="Refresh status"
          className="w-9 h-9 rounded-full bg-white border border-[#D2D2D7]/80 flex items-center justify-center text-[#1D1D1F] active:scale-90 transition-transform cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Supabase Backend Card */}
      <section className="p-4 rounded-[20px] bg-white border border-[#D2D2D7]/60 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[14px] font-bold text-[#1D1D1F]">
            <Database className="w-4 h-4 text-[#0071E3]" />
            Supabase Backend
          </div>
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
              backend?.mode === 'supabase'
                ? 'bg-[#34C759]/14 text-[#1E8E3E]'
                : 'bg-[#0071E3]/12 text-[#0071E3]'
            }`}
          >
            {backend?.mode === 'supabase' ? 'Edge Function Active' : 'Local Fallback'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[12px]">
          <div className="p-2.5 rounded-[12px] bg-[#F5F5F7]">
            <p className="text-[10.5px] font-semibold text-[#86868B]">Edge Functions</p>
            <p className="font-bold text-[#1D1D1F] mt-0.5">
              {backend?.edgeFunctionDeployed ? 'Deployed' : 'Not Deployed'}
            </p>
          </div>
          <div className="p-2.5 rounded-[12px] bg-[#F5F5F7]">
            <p className="text-[10.5px] font-semibold text-[#86868B]">Postgres Logging</p>
            <p className="font-bold text-[#1D1D1F] mt-0.5">
              {backend?.dbPersistenceConfigured ? 'Connected' : 'Optional'}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-bold text-[#6E6E73]">Supabase Webhook URL</p>
          <div className="flex items-center gap-2 p-2.5 rounded-[12px] bg-[#F5F5F7]">
            <span className="flex-1 text-[10.5px] font-mono text-[#1D1D1F] truncate">
              {supabaseWebhookUrl}
            </span>
            <button
              type="button"
              onClick={() => void copyText(supabaseWebhookUrl, 'Supabase Webhook URL')}
              className="shrink-0 px-2.5 py-1 rounded-[8px] bg-white border border-[#D2D2D7] text-[11px] font-bold text-[#1D1D1F] cursor-pointer"
            >
              Copy
            </button>
          </div>
        </div>

        {!backend?.edgeFunctionDeployed && (
          <p className="text-[11.5px] leading-relaxed text-[#6E6E73] bg-[#F5F5F7] p-3 rounded-[12px]">
            Deploy files inside <strong>supabase/</strong> to project{' '}
            <span className="font-mono text-[10.5px]">axednjikcambzbkxyqpp</span> (migration +{' '}
            <span className="font-mono text-[10.5px]">whatsapp-api</span> &amp;{' '}
            <span className="font-mono text-[10.5px]">whatsapp-webhook</span>). Requests switch to
            Supabase automatically once deployed.
          </p>
        )}
      </section>

      {/* Supabase Secrets Checklist (read-only booleans, no key inputs in UI) */}
      <section className="p-4 rounded-[20px] bg-white border border-[#D2D2D7]/60 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-bold text-[#1D1D1F]">Supabase Secrets Status</h2>
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
              status?.messagingConfigured
                ? 'bg-[#34C759]/14 text-[#1E8E3E]'
                : 'bg-[#F5F5F7] text-[#6E6E73]'
            }`}
          >
            {status?.messagingConfigured ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                Live
              </>
            ) : (
              <>
                <AlertCircle className="w-3.5 h-3.5" />
                Setup in Supabase
              </>
            )}
          </span>
        </div>

        <div className="divide-y divide-[#F5F5F7]">
          {ENV_LABELS.map((row) => {
            const ok = Boolean(status?.envStatus?.[row.key]);
            return (
              <div key={row.key} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-[#1D1D1F]">{row.label}</p>
                  <p className="text-[10.5px] font-mono text-[#86868B] truncate">{row.key}</p>
                </div>
                <span
                  className={`shrink-0 inline-flex items-center gap-1 text-[11.5px] font-bold ${
                    ok ? 'text-[#1E8E3E]' : 'text-[#86868B]'
                  }`}
                >
                  {ok ? <Check className="w-3.5 h-3.5" /> : 'Not set'}
                </span>
              </div>
            );
          })}
        </div>

        {!status?.messagingConfigured && (
          <p className="text-[11.5px] leading-relaxed text-[#6E6E73] bg-[#F5F5F7] p-3 rounded-[12px]">
            All credentials live exclusively in <strong>Supabase Secrets</strong> (Edge
            Functions) — never in the frontend or browser. Configure them via{' '}
            <span className="font-mono text-[10.5px]">supabase secrets set</span> on project{' '}
            <span className="font-mono text-[10.5px]">axednjikcambzbkxyqpp</span>.
          </p>
        )}
      </section>

      {/* Catalog Sync & Export */}
      <section className="p-4 rounded-[20px] bg-white border border-[#D2D2D7]/60 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[14px] font-bold text-[#1D1D1F]">Meta Product Catalog</h2>
            <p className="text-[12px] text-[#6E6E73]">
              {products.length} products · {totalVariants} variants ready
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSyncCatalog}
          disabled={syncing || products.length === 0}
          className="w-full min-h-[46px] rounded-[14px] bg-[#0071E3] text-white font-semibold text-[13.5px] flex items-center justify-center gap-2 active:scale-[0.985] transition-all disabled:opacity-50 cursor-pointer"
        >
          {syncing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Syncing…
            </>
          ) : (
            <>
              <RefreshCw className="w-4 h-4" />
              Sync Products to Meta Catalog
            </>
          )}
        </button>

        <div className="grid grid-cols-2 gap-2">
          <a
            href="/api/whatsapp/catalog-feed?format=csv"
            download="trx-whatsapp-catalog.csv"
            className="h-10 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[12px] font-semibold text-[#1D1D1F] flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV
          </a>
          <button
            type="button"
            onClick={() => void copyText(feedUrl, 'JSON Feed URL')}
            className="h-10 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[12px] font-semibold text-[#1D1D1F] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Feed URL
          </button>
        </div>

        {syncResult && (
          <div
            className={`p-3 rounded-[12px] text-[12px] border ${
              syncResult.ok
                ? 'bg-[#34C759]/10 border-[#34C759]/30 text-[#1E8E3E]'
                : 'bg-[#F5F5F7] border-[#D2D2D7]/80 text-[#1D1D1F]'
            }`}
          >
            {syncResult.ok
              ? `Synced ${syncResult.syncedCount} variants across ${syncResult.totalProducts} products to Meta Commerce Manager.`
              : syncResult.message || 'Sync finished in preview mode.'}
          </div>
        )}
      </section>

      {/* Webhook Endpoint */}
      <section className="p-4 rounded-[20px] bg-white border border-[#D2D2D7]/60 space-y-2.5">
        <div className="flex items-center gap-2 text-[14px] font-bold text-[#1D1D1F]">
          <Webhook className="w-4 h-4 text-[#0071E3]" />
          Incoming Webhook
        </div>
        <div className="flex items-center gap-2 p-2.5 rounded-[12px] bg-[#F5F5F7]">
          <span className="flex-1 text-[11px] font-mono text-[#1D1D1F] truncate">
            {webhookUrl}
          </span>
          <button
            type="button"
            onClick={() => void copyText(webhookUrl, 'Webhook URL')}
            className="shrink-0 px-2.5 py-1 rounded-[8px] bg-white border border-[#D2D2D7] text-[11px] font-bold text-[#1D1D1F] cursor-pointer"
          >
            Copy
          </button>
        </div>
        <p className="text-[11.5px] text-[#6E6E73] leading-relaxed">
          Replies automatically to incoming WhatsApp queries like <strong>katalog</strong>,
          product keywords, and native WhatsApp catalog orders (verified with HMAC-SHA256).
        </p>
      </section>

      {/* Quick Product Send Test */}
      {products.length > 0 && (
        <section className="p-4 rounded-[20px] bg-white border border-[#D2D2D7]/60 space-y-2.5">
          <h2 className="text-[14px] font-bold text-[#1D1D1F]">Quick Product Test</h2>
          <div className="space-y-2">
            {products.slice(0, 3).map((p) => (
              <div
                key={p.id}
                className="flex items-center gap-3 p-2.5 rounded-[14px] bg-[#F5F5F7]"
              >
                {p.image && (
                  <img
                    src={p.image}
                    alt={p.name}
                    className="w-10 h-10 rounded-[10px] bg-white object-contain p-1 shrink-0"
                  />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-[12.5px] font-semibold text-[#1D1D1F] truncate">{p.name}</p>
                  <p className="text-[11px] text-[#6E6E73]">
                    RM {Math.round(p.price).toLocaleString('en-MY')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onTestProduct(p.id)}
                  className="shrink-0 h-8 px-3 rounded-full bg-[#169C46] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  Send
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent Activity */}
      <section className="p-4 rounded-[20px] bg-white border border-[#D2D2D7]/60 space-y-2.5">
        <h2 className="text-[14px] font-bold text-[#1D1D1F]">Recent Activity</h2>
        {events.length === 0 ? (
          <p className="text-[12px] text-[#86868B] py-2">
            No WhatsApp activity yet in this session.
          </p>
        ) : (
          <div className="divide-y divide-[#F5F5F7]">
            {events.slice(0, 8).map((ev) => (
              <div key={ev.id} className="py-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[12px] font-semibold text-[#1D1D1F] truncate">
                    {ev.summary}
                  </p>
                  <p className="text-[10.5px] text-[#86868B]">
                    {ev.direction}
                    {ev.targetMasked ? ` · ${ev.targetMasked}` : ''} ·{' '}
                    {new Date(ev.timestamp).toLocaleTimeString('en-MY', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    ev.status === 'sent' || ev.status === 'synced' || ev.status === 'received'
                      ? 'bg-[#34C759]/14 text-[#1E8E3E]'
                      : ev.status === 'failed'
                        ? 'bg-[#FF3B30]/12 text-[#FF3B30]'
                        : 'bg-[#F5F5F7] text-[#6E6E73]'
                  }`}
                >
                  {ev.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
