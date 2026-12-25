import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  MessageCircle,
  Send,
  X,
} from 'lucide-react';
import {
  isSafeWaMeUrl,
  sendBagOrOrderViaWhatsApp,
  sendProductViaWhatsApp,
} from '../lib/whatsapp';
import type { WhatsAppSendResponse, WhatsAppStatus } from '../lib/whatsapp';

export type WhatsAppSheetPayload =
  | {
      mode: 'product';
      productId: string;
      variantId?: string;
      title: string;
      subtitle: string;
      image?: string;
      color?: string;
      size?: string;
      qty: number;
      priceLabel: string;
    }
  | {
      mode: 'bag';
      title: string;
      subtitle: string;
      promoCode?: string;
      items: Array<{
        productId: string;
        variantId?: string;
        color?: string;
        size?: string;
        qty: number;
      }>;
    }
  | {
      mode: 'order';
      orderId: string;
      title: string;
      subtitle: string;
      paymentMethod?: string;
      customer?: { name: string; street: string; city: string };
      items: Array<{
        productId: string;
        variantId?: string;
        color?: string;
        size?: string;
        qty: number;
      }>;
    };

interface WhatsAppSheetProps {
  open: boolean;
  payload: WhatsAppSheetPayload | null;
  defaultPhone: string;
  status: WhatsAppStatus | null;
  onClose: () => void;
  onToast: (msg: string) => void;
  onSent?: (res: WhatsAppSendResponse) => void;
}

export function WhatsAppSheet({
  open,
  payload,
  defaultPhone,
  status,
  onClose,
  onToast,
  onSent,
}: WhatsAppSheetProps) {
  const [target, setTarget] = useState<'customer' | 'store'>('customer');
  const [phone, setPhone] = useState(defaultPhone);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<WhatsAppSendResponse | null>(null);

  useEffect(() => {
    if (open) {
      setPhone(defaultPhone);
      setNote('');
      setResult(null);
      setTarget('customer');
    }
  }, [open, defaultPhone, payload]);

  if (!open || !payload) return null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (target === 'customer' && !phone.trim()) {
      onToast('Enter a WhatsApp phone number');
      return;
    }
    setSending(true);
    setResult(null);
    try {
      let res: WhatsAppSendResponse;
      if (payload.mode === 'product') {
        res = await sendProductViaWhatsApp({
          productId: payload.productId,
          variantId: payload.variantId,
          color: payload.color,
          size: payload.size,
          qty: payload.qty,
          target,
          to: phone.trim(),
          note: note.trim(),
        });
      } else {
        res = await sendBagOrOrderViaWhatsApp(payload.mode, {
          orderId: payload.mode === 'order' ? payload.orderId : undefined,
          target,
          to: phone.trim(),
          promoCode: payload.mode === 'bag' ? payload.promoCode : undefined,
          paymentMethod: payload.mode === 'order' ? payload.paymentMethod : undefined,
          customer: payload.mode === 'order' ? payload.customer : undefined,
          items: payload.items,
        });
      }
      setResult(res);
      if (res.ok) {
        onToast('Sent via WhatsApp Cloud API');
        onSent?.(res);
      } else if (res.mode === 'preview') {
        onToast('Message preview ready');
      } else {
        onToast(res.message || 'Unable to send message');
      }
    } catch {
      setResult({
        ok: false,
        configured: Boolean(status?.messagingConfigured),
        mode: 'error',
        message: 'Network error while reaching WhatsApp API.',
      });
    } finally {
      setSending(false);
    }
  };

  const handleCopyPreview = async () => {
    if (!result?.previewMessage) return;
    try {
      await navigator.clipboard.writeText(result.previewMessage);
      onToast('Message copied');
    } catch {
      onToast('Could not copy message');
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <button
        type="button"
        aria-label="Close WhatsApp sheet"
        onClick={onClose}
        className="flex-1 w-full bg-black/40 backdrop-blur-[2px] animate-backdrop cursor-pointer"
      />
      <form
        onSubmit={handleSend}
        role="dialog"
        aria-modal="true"
        aria-label="Send via WhatsApp"
        className="relative w-full max-h-[88%] bg-white rounded-t-[28px] shadow-[0_-12px_40px_rgba(0,0,0,0.16)] flex flex-col overflow-hidden animate-sheet-up"
      >
        <div className="shrink-0 pt-2.5 pb-1 flex justify-center">
          <span className="w-10 h-1 rounded-full bg-[#D2D2D7]" />
        </div>

        {/* Header */}
        <div className="shrink-0 px-4 pt-1.5 pb-3 border-b border-[#F5F5F7] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-full bg-[#25D366]/14 text-[#169C46] flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-[15.5px] font-extrabold text-[#1D1D1F]">
                WhatsApp Cloud API
              </h3>
              <p className="text-[11.5px] text-[#6E6E73]">
                {status?.messagingConfigured
                  ? 'Connected · Ready to send'
                  : 'Preview mode · Direct WhatsApp available'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full bg-[#F5F5F7] flex items-center justify-center text-[#6E6E73] active:scale-90 transition-transform cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 space-y-4">
          {/* Item Preview Card */}
          <div className="flex items-center gap-3 p-3 rounded-[16px] bg-[#F5F5F7]">
            {payload.mode === 'product' && payload.image && (
              <img
                src={payload.image}
                alt={payload.title}
                className="w-14 h-14 rounded-[12px] bg-white object-contain p-1 border border-black/5 shrink-0"
              />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-[13.5px] font-bold text-[#1D1D1F] truncate">{payload.title}</p>
              <p className="text-[12px] text-[#6E6E73] truncate">{payload.subtitle}</p>
            </div>
            {payload.mode === 'product' && (
              <span className="text-[13px] font-extrabold text-[#1D1D1F] shrink-0">
                {payload.priceLabel}
              </span>
            )}
          </div>

          {/* Recipient Mode */}
          <div>
            <p className="text-[12px] font-bold text-[#1D1D1F] mb-2">Recipient</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTarget('customer')}
                className={`h-10 rounded-[12px] border text-[12.5px] font-semibold transition-colors cursor-pointer ${
                  target === 'customer'
                    ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                    : 'bg-white text-[#1D1D1F] border-[#D2D2D7]'
                }`}
              >
                My WhatsApp
              </button>
              <button
                type="button"
                onClick={() => setTarget('store')}
                className={`h-10 rounded-[12px] border text-[12.5px] font-semibold transition-colors cursor-pointer ${
                  target === 'store'
                    ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                    : 'bg-white text-[#1D1D1F] border-[#D2D2D7]'
                }`}
              >
                TRX Store{status?.businessPhoneMasked ? ` (${status.businessPhoneMasked})` : ''}
              </button>
            </div>
          </div>

          {/* Phone input */}
          {(target === 'customer' || !status?.hasBusinessPhone) && (
            <div>
              <label className="block text-[12px] font-bold text-[#1D1D1F] mb-1.5">
                {target === 'store' ? 'Store WhatsApp Number' : 'WhatsApp Number'}
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+60 12-345 6789"
                className="w-full h-11 px-3.5 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[14px] text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3]"
              />
            </div>
          )}

          {/* Optional note for product inquiry */}
          {payload.mode === 'product' && (
            <div>
              <label className="block text-[12px] font-bold text-[#1D1D1F] mb-1.5">
                Note (Optional)
              </label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                maxLength={300}
                placeholder="Ask about stock, warranty, or same-day delivery..."
                className="w-full px-3.5 py-2.5 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[13.5px] text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] resize-none"
              />
            </div>
          )}

          {/* Result Feedback */}
          {result && (
            <div
              className={`p-3.5 rounded-[16px] border space-y-2.5 ${
                result.ok
                  ? 'bg-[#34C759]/8 border-[#34C759]/30'
                  : result.mode === 'preview'
                    ? 'bg-[#F5F5F7] border-[#D2D2D7]/80'
                    : 'bg-[#FF3B30]/8 border-[#FF3B30]/30'
              }`}
            >
              <div className="flex items-start gap-2">
                {result.ok && (
                  <CheckCircle2 className="w-4.5 h-4.5 text-[#1E8E3E] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-bold text-[#1D1D1F]">
                    {result.ok
                      ? 'Delivered to WhatsApp'
                      : result.mode === 'preview'
                        ? 'Preview Ready'
                        : 'Send Failed'}
                  </p>
                  {result.message && (
                    <p className="text-[12px] text-[#6E6E73] mt-0.5">{result.message}</p>
                  )}
                  {result.messageId && (
                    <p className="text-[11px] font-mono text-[#6E6E73] mt-1 truncate">
                      ID: {result.messageId}
                    </p>
                  )}
                </div>
              </div>

              {result.previewMessage && (
                <pre className="p-2.5 rounded-[10px] bg-white border border-black/5 text-[11.5px] leading-relaxed text-[#1D1D1F] whitespace-pre-wrap font-sans max-h-40 overflow-y-auto no-scrollbar">
                  {result.previewMessage}
                </pre>
              )}

              {(result.previewMessage || isSafeWaMeUrl(result.waMeUrl)) && (
                <div className="flex items-center gap-2">
                  {result.previewMessage && (
                    <button
                      type="button"
                      onClick={handleCopyPreview}
                      className="flex-1 h-9 rounded-[10px] bg-white border border-[#D2D2D7] text-[12px] font-semibold text-[#1D1D1F] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </button>
                  )}
                  {isSafeWaMeUrl(result.waMeUrl) && (
                    <a
                      href={result.waMeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 h-9 rounded-[10px] bg-[#25D366] text-white text-[12px] font-bold flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open WhatsApp
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)] border-t border-[#F5F5F7] bg-white">
          <button
            type="submit"
            disabled={sending}
            className="w-full min-h-[50px] rounded-[16px] bg-[#169C46] text-white font-semibold text-[15px] flex items-center justify-center gap-2 active:scale-[0.985] transition-all disabled:opacity-55 cursor-pointer"
          >
            {sending ? (
              <>
                <Loader2 className="w-4.5 h-4.5 animate-spin" />
                Sending…
              </>
            ) : (
              <>
                <Send className="w-4.5 h-4.5" />
                {status?.messagingConfigured ? 'Send via Cloud API' : 'Generate & Send'}
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
