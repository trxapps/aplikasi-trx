import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Home,
  ShoppingBag,
  User,
  Bell,
  ChevronLeft,
  Search,
  Heart,
  Plus,
  Minus,
  Trash2,
  Check,
  Package,
  MapPin,
  CreditCard,
  Settings,
  HelpCircle,
  LogOut,
  SlidersHorizontal,
  X,
  ShieldCheck,
  Truck,
  Sparkles,
  Tag,
  CheckCircle2,
  ArrowRight,
  Flame,
  RefreshCw,
  Pencil,
  MessageCircle,
  Copy,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import { WhatsAppSheet } from './components/WhatsAppSheet';
import type { WhatsAppSheetPayload } from './components/WhatsAppSheet';
import { WhatsAppHub } from './components/WhatsAppHub';
import {
  createWhatsAppCheckoutOrder,
  fetchWhatsAppOrderStatus,
  fetchWhatsAppStatus,
  isSafeWaMeUrl,
} from './lib/whatsapp';
import type { WhatsAppOrderStatus, WhatsAppStatus } from './lib/whatsapp';

// ============================================================================
// TRX ONLINE STORE — Live Supabase Products API (Plus Jakarta Sans, RM)
// ============================================================================

// Sanitized server proxy for https://axednjikcambzbkxyqpp.supabase.co/functions/v1/get-meta-catalog-products
// Keeps upstream pagination tokens off the browser and returns grouped products with numeric MYR pricing.
const PRODUCTS_API_URL = '/api/products';

const LOGO_URL =
  'https://axednjikcambzbkxyqpp.supabase.co/storage/v1/object/public/images/logo.png';

const STORAGE_KEYS = {
  CART: 'trx_store_cart_v1',
  WISHLIST: 'trx_store_wishlist_v1',
  ORDERS: 'trx_store_orders_v1',
  NOTIFICATIONS: 'trx_store_notifications_v1',
  PROFILE: 'trx_store_profile_v1',
  ADDRESSES: 'trx_store_addresses_v1',
} as const;

// ── API Response Types ──────────────────────────────────────────────────────
interface ApiVariant {
  id: string;
  meta_product_id?: string | null;
  color?: string | null;
  image_link?: string | null;
  additional_image_link?: string[] | string | null;
  size?: string | null;
  price: number | null;
  sale_price?: number | null;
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
  custom_label_1?: string | null;
  custom_label_2?: string | null;
  custom_label_3?: string | null;
  custom_label_4?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  variants?: ApiVariant[];
}

interface ApiProductsResponse {
  data?: ApiProduct[];
  pagination?: {
    limit: number;
    offset: number;
    total: number;
    has_more: boolean;
  };
}

// ── Domain Types ────────────────────────────────────────────────────────────
interface ProductColor {
  name: string;
  hex: string;
}

interface Product {
  id: string;
  name: string;
  brand: string;
  rawType: string;
  category: string;
  customLabel: string | null;
  price: number;
  originalPrice: number;
  hasSale: boolean;
  isFlashSale: boolean;
  availability: string;
  condition: string;
  link: string;
  description: string;
  images: string[];
  colors: ProductColor[];
  sizes: string[];
  specs: string[];
  variants: ApiVariant[];
}

interface CartItem {
  key: string;
  productId: string;
  variantId?: string;
  name: string;
  image: string;
  color: string;
  size: string;
  qty: number;
  price: number;
}

interface OrderItem {
  productId: string;
  variantId?: string;
  name: string;
  image: string;
  color: string;
  size: string;
  qty: number;
  price: number;
}

interface Address {
  id: string;
  label: string;
  name: string;
  phone: string;
  street: string;
  city: string;
  isDefault: boolean;
}

interface Order {
  id: string;
  date: string;
  status: string;
  paymentMethod: string;
  deliveryMethod: string;
  address: Address;
  items: OrderItem[];
  subtotal: number;
  shipping: number;
  discount: number;
  total: number;
  whatsappStatus?: 'sent' | 'preview' | 'failed';
  whatsappMessageId?: string;
  orderStatus?: WhatsAppOrderStatus;
  deepLinkUrl?: string;
  prefilledMessage?: string;
}

interface NotificationItem {
  id: string;
  type: 'order' | 'promo' | 'payment';
  title: string;
  body: string;
  time: string;
  read: boolean;
}

interface Profile {
  name: string;
  email: string;
  phone: string;
  street: string;
  city: string;
  tier: string;
}

type RouteName =
  | 'home'
  | 'shop'
  | 'profile'
  | 'product'
  | 'cart'
  | 'checkout'
  | 'orders'
  | 'notifications'
  | 'wishlist'
  | 'whatsapp';

interface HistoryEntry {
  route: RouteName;
  params: { id?: string };
}

// ── Formatting & Storage Helpers ────────────────────────────────────────────
const formatAmountNumber = (amount: number): string =>
  Math.round(Number(amount || 0)).toLocaleString('en-MY', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });

const formatPrice = (amount: number): string => `RM ${formatAmountNumber(amount)}`;

function PriceText({
  amount,
  className = '',
  prefix = '',
  strikethrough = false,
}: {
  amount: number;
  className?: string;
  prefix?: string;
  strikethrough?: boolean;
}) {
  const strikeClass = strikethrough ? 'line-through' : '';
  return (
    <span className={`inline-flex items-baseline gap-[0.18em] tabular-nums ${className}`}>
      {prefix && <span>{prefix}</span>}
      <span className={`text-[0.68em] font-semibold leading-none ${strikeClass}`}>RM</span>
      <span className={strikeClass}>{formatAmountNumber(amount)}</span>
    </span>
  );
}

const formatCountdown = (totalSeconds: number): string => {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
};

function safeReadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T | null;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function safeWriteStorage<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or incognito errors
  }
}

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
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
};

// ── Product Category & Color Maps ───────────────────────────────────────────
const CATEGORY_LABEL_MAP: Record<string, string> = {
  mac: 'Mac',
  'apple mac': 'Mac',
  iphone: 'iPhone',
  'apple iphone': 'iPhone',
  ipad: 'iPad',
  'apple ipad': 'iPad',
  applewatch: 'Watch',
  'apple watch': 'Watch',
  music: 'Audio',
  'apple airpods': 'Audio',
  airpods: 'Audio',
};

const CATEGORY_ORDER = ['All', 'iPhone', 'Mac', 'iPad', 'Watch', 'Audio'];

const COLOR_SWATCH_MAP: Record<string, string> = {
  silver: '#E3E4E5',
  'silver aluminium': '#DADBDE',
  'space black': '#1D1D1F',
  midnight: '#1F242D',
  starlight: '#F0E6D2',
  'sky blue': '#A6C7E2',
  burgundy: '#6E2634',
  orange: '#F48C42',
  'cosmic orange': '#E06D3B',
  'electric orange': '#FF5E1A',
  yellow: '#F6E06D',
  blue: '#4D7EA8',
  'deep blue': '#1F3A5F',
  'night blue': '#22314A',
  'slate blue': '#5E728A',
  'mist blue': '#B8C9D9',
  'blue titanium': '#4D5C6E',
  'blue haze': '#6B8CAE',
  purple: '#9F8AC2',
  'hyper purple': '#6C3FC5',
  'stone purple': '#8A8091',
  'arctic purple': '#B5A8D5',
  lavender: '#D4C7E8',
  pink: '#F2B8C6',
  'soft pink': '#F5CCD4',
  'cloud pink': '#F2DCE0',
  blush: '#EBC2BC',
  'rose gold': '#E3B4A7',
  green: '#6CA88C',
  sage: '#AEBFA9',
  'sage grey': '#9AA398',
  teal: '#4B8E8D',
  citrus: '#D9DF6C',
  ultramarine: '#4B63C2',
  indigo: '#394370',
  white: '#F7F7F7',
  'star white': '#F4F3EE',
  'cloud white': '#F0F1F3',
  'pearl white': '#EFECE6',
  ivory: '#F5F0E1',
  'quick sand': '#D8CCB8',
  black: '#1A1A1A',
  'matt black': '#242424',
  'jet black': '#0B0B0D',
  'space grey': '#5C5E62',
  'space gray': '#5C5E62',
  'storm grey': '#6A6E73',
  slate: '#515760',
  'night sky': '#282E3B',
  'metallic pale': '#D8D9DD',
  'standard glass': '#D8D9DD',
  'nano-texture glass': '#AEAFB4',
  'dark bronze': '#5C4A3A',
  'light gold': '#E6D4B8',
  'radiant gold': '#D9B675',
  gold: '#D4AF6A',
  natural: '#C8C2B8',
  '(product)red': '#C82333',
  'transparent red': '#C22738',
  'airpods 5': '#F7F7F7',
};

const getSwatchHex = (colorName: string): string =>
  COLOR_SWATCH_MAP[colorName.trim().toLowerCase()] || '#86868B';

// ── Variant Helpers ─────────────────────────────────────────────────────────
const toAdditionalImages = (value?: string[] | string | null): string[] => {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  return [value].filter(Boolean);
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

const resolveVariant = (product: Product, color: string, size: string): ApiVariant | undefined => {
  if (!product.variants.length) return undefined;
  const matchColor = (v: ApiVariant) => !color || (v.color ?? 'Standard') === color;
  const matchSize = (v: ApiVariant) => !size || (v.size ?? 'One Size') === size;
  return (
    product.variants.find((v) => matchColor(v) && matchSize(v)) ||
    product.variants.find(matchColor) ||
    product.variants.find(matchSize) ||
    product.variants[0]
  );
};

const getImagesForVariant = (product: Product, variant?: ApiVariant): string[] => {
  if (!variant) return product.images;
  const list = [variant.image_link || '', ...toAdditionalImages(variant.additional_image_link)].filter(
    Boolean
  );
  if (list.length > 0) return Array.from(new Set(list));
  return product.images;
};

const normalizeApiProduct = (item: ApiProduct): Product => {
  const variants = Array.isArray(item.variants) ? item.variants : [];
  const rawType = (item.product_type || '').trim().toLowerCase();
  const category = CATEGORY_LABEL_MAP[rawType] || titleCase(item.product_type) || 'Other';

  const variantPrices = variants.map(getVariantPricing).filter((p) => p.effective > 0);
  const minEffective = variantPrices.length
    ? Math.min(...variantPrices.map((p) => p.effective))
    : 0;
  const matchingOriginal = variantPrices.find((p) => p.effective === minEffective)?.original ?? minEffective;
  const hasSale = variantPrices.some((p) => p.hasSale);

  const images = Array.from(
    new Set(
      variants
        .flatMap((v) => [v.image_link || '', ...toAdditionalImages(v.additional_image_link)])
        .filter(Boolean)
    )
  );

  const colors = Array.from(
    new Map(
      variants
        .filter((v): v is ApiVariant & { color: string } => Boolean(v.color && v.color.trim()))
        .map((v) => {
          const clean = v.color.trim();
          return [clean.toLowerCase(), { name: clean, hex: getSwatchHex(clean) }] as const;
        })
    ).values()
  );

  const sizes = Array.from(
    new Set(variants.map((v) => v.size?.trim() || '').filter(Boolean))
  );

  const labels = [
    item.custom_label_0,
    item.custom_label_1,
    item.custom_label_2,
    item.custom_label_3,
    item.custom_label_4,
  ].filter((l): l is string => Boolean(l));

  const isFlashSale =
    hasSale || labels.some((l) => l.toLowerCase().includes('flash'));

  const brand = titleCase(item.brand) || 'Apple';
  const condition = item.condition || 'new';
  const availability = item.availability || 'in stock';

  const specs: string[] = [
    `Brand: ${brand}`,
    `Category: ${item.custom_label_0 || category}`,
    `Condition: ${titleCase(condition)}`,
    `Availability: ${titleCase(availability)}`,
  ];
  if (colors.length > 0) {
    specs.push(`Colors: ${colors.length} official ${colors.length === 1 ? 'finish' : 'finishes'}`);
  }
  if (sizes.length > 0) {
    specs.push(`Options: ${sizes.join(', ')}`);
  }

  return {
    id: item.item_group_id,
    name: item.title,
    brand,
    rawType,
    category,
    customLabel: item.custom_label_0 || null,
    price: minEffective,
    originalPrice: matchingOriginal,
    hasSale,
    isFlashSale,
    availability,
    condition,
    link: item.link || '',
    description: stripHtml(item.description),
    images,
    colors,
    sizes,
    specs,
    variants,
  };
};

async function fetchAllTrxProducts(signal?: AbortSignal): Promise<Product[]> {
  const res = await fetch(PRODUCTS_API_URL, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = (await res.json()) as ApiProductsResponse;
  const rows = Array.isArray(json.data) ? json.data : [];
  return rows
    .map(normalizeApiProduct)
    .filter((p) => p.images.length > 0 && p.price > 0);
}

const INITIAL_NOTIFICATIONS: NotificationItem[] = [
  {
    id: 'n-promo',
    type: 'promo',
    title: 'Welcome to TRX Store',
    body: 'Use code TRX15 at checkout for 15% off your order.',
    time: 'Today',
    read: false,
  },
];

const DEFAULT_PROFILE: Profile = {
  name: 'Alex Morgan',
  email: 'alex.morgan@trxstore.my',
  phone: '+60 12-345 6789',
  street: '18 Jalan Bukit Bintang, Suite 12A',
  city: 'Kuala Lumpur, 55100',
  tier: 'TRX Black Member',
};

// ============================================================================
// REUSABLE UI COMPONENTS
// ============================================================================
function TrxLogo({ onClick }: { onClick: () => void }) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 min-h-[44px] px-1 active:opacity-75 transition-opacity cursor-pointer"
      aria-label="TRX Home"
    >
      {!imgFailed ? (
        <img
          src={LOGO_URL}
          alt="TRX"
          onError={() => setImgFailed(true)}
          className="h-7 w-auto object-contain"
        />
      ) : (
        <span className="inline-flex items-center gap-1.5 font-extrabold tracking-[-0.04em] text-[19px] text-[#1D1D1F]">
          <span className="w-2.5 h-2.5 rounded-full bg-[#0071E3]" />
          TRX
        </span>
      )}
    </button>
  );
}

function Badge({
  children,
  variant = 'default',
}: {
  children: React.ReactNode;
  variant?: 'default' | 'accent' | 'danger' | 'success';
}) {
  const styles =
    variant === 'accent'
      ? 'bg-[#0071E3] text-white'
      : variant === 'danger'
        ? 'bg-[#FF3B30]/12 text-[#FF3B30]'
        : variant === 'success'
          ? 'bg-[#34C759]/14 text-[#1E8E3E]'
          : 'bg-[#F5F5F7] text-[#1D1D1F]';

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-bold tracking-tight ${styles}`}
    >
      {children}
    </span>
  );
}

function PrimaryButton({
  children,
  onClick,
  disabled,
  className = '',
  type = 'button',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  type?: 'button' | 'submit' | 'reset';
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`w-full min-h-[52px] rounded-[16px] bg-[#0071E3] text-white font-semibold text-[15px] flex items-center justify-center gap-2 active:bg-[#0077ED] active:scale-[0.985] transition-all disabled:opacity-45 disabled:active:scale-100 cursor-pointer ${className}`}
    >
      {children}
    </button>
  );
}

function SecondaryButton({
  children,
  onClick,
  className = '',
  type = 'button',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
  type?: 'button' | 'submit' | 'reset';
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      className={`w-full min-h-[48px] rounded-[16px] bg-white text-[#1D1D1F] border border-[#D2D2D7]/80 font-semibold text-[14px] flex items-center justify-center gap-2 active:scale-[0.985] transition-all cursor-pointer ${className}`}
    >
      {children}
    </button>
  );
}

function SectionHeader({
  title,
  actionLabel,
  onAction,
  rightSlot,
  dark = false,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  rightSlot?: React.ReactNode;
  dark?: boolean;
}) {
  return (
    <div className="flex items-center justify-between mb-3">
      <h2
        className={`text-[17px] font-bold tracking-[-0.02em] ${
          dark ? 'text-white' : 'text-[#1D1D1F]'
        }`}
      >
        {title}
      </h2>
      {rightSlot ||
        (actionLabel && (
          <button
            type="button"
            onClick={onAction}
            className="text-[13px] font-semibold text-[#0071E3] hover:opacity-80 transition-opacity cursor-pointer"
          >
            {actionLabel}
          </button>
        ))}
    </div>
  );
}

function SearchBar({
  value,
  onChange,
  placeholder = 'Search TRX catalog...',
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="relative flex items-center">
      <Search className="w-4 h-4 text-[#6E6E73] absolute left-3.5 pointer-events-none" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-11 pl-10 pr-9 rounded-[14px] bg-white border border-[#D2D2D7]/80 text-[14px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] transition-colors"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2.5 w-7 h-7 flex items-center justify-center text-[#6E6E73] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

function QuantitySelector({
  value,
  onChange,
  min = 1,
  max = 99,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <div className="inline-flex items-center rounded-[12px] border border-[#D2D2D7]/80 bg-white h-9">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
        aria-label="Decrease quantity"
        className="w-8 h-full flex items-center justify-center text-[#1D1D1F] disabled:opacity-35 active:scale-90 cursor-pointer"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <span className="min-w-[28px] text-center text-[13px] font-bold tabular-nums">{value}</span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        aria-label="Increase quantity"
        className="w-8 h-full flex items-center justify-center text-[#1D1D1F] disabled:opacity-35 active:scale-90 cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function ProductCardSkeleton({ dark = false }: { dark?: boolean }) {
  const pulseBg = dark ? 'bg-white/10' : 'bg-[#E2E2E7]';
  return (
    <div className="flex flex-col min-w-0 animate-pulse">
      <div className={`aspect-square w-full rounded-[18px] ${pulseBg}`} />
      <div className="mt-2 space-y-1.5">
        <div className={`h-3.5 w-4/5 rounded ${pulseBg}`} />
        <div className={`h-3.5 w-1/2 rounded ${pulseBg}`} />
      </div>
    </div>
  );
}

function ProductCard({
  product,
  isWishlisted,
  onToggleWishlist,
  onOpen,
  compact = false,
  dark = false,
}: {
  product: Product;
  isWishlisted: boolean;
  onToggleWishlist: (productId: string) => void;
  onOpen: (productId: string) => void;
  compact?: boolean;
  dark?: boolean;
}) {
  const discountPct =
    product.originalPrice > product.price
      ? Math.round(((product.originalPrice - product.price) / product.originalPrice) * 100)
      : 0;

  return (
    <div className="flex flex-col min-w-0 group">
      <div
        onClick={() => onOpen(product.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onOpen(product.id);
        }}
        className={`relative aspect-square w-full rounded-[18px] overflow-hidden cursor-pointer border ${
          dark
            ? 'bg-white border-white/15 shadow-[0_6px_18px_rgba(0,0,0,0.28)]'
            : 'bg-white border-[#D2D2D7]/60'
        }`}
      >
        <img
          src={product.images[0]}
          alt={product.name}
          loading="lazy"
          className="w-full h-full object-contain p-2 group-hover:scale-[1.04] transition-transform duration-300"
        />
        {discountPct > 0 && (
          <div className="absolute top-2 left-2">
            <Badge variant="accent">-{discountPct}%</Badge>
          </div>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleWishlist(product.id);
          }}
          aria-label="Toggle wishlist"
          className={`absolute top-1.5 right-1.5 rounded-full bg-white/90 border border-black/5 backdrop-blur-sm flex items-center justify-center active:scale-90 transition-transform cursor-pointer ${
            compact ? 'w-7 h-7' : 'w-8 h-8'
          }`}
        >
          <Heart
            className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} ${
              isWishlisted ? 'fill-[#FF3B30] text-[#FF3B30]' : 'text-[#1D1D1F]'
            }`}
          />
        </button>
      </div>

      {/* Footer: zero padding, zero background */}
      <div
        onClick={() => onOpen(product.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onOpen(product.id);
        }}
        className="mt-2 cursor-pointer min-w-0"
      >
        <h3
          className={`font-medium truncate ${compact ? 'text-[12.5px]' : 'text-[13.5px]'} ${
            dark ? 'text-white' : 'text-[#1D1D1F]'
          }`}
        >
          {product.name}
        </h3>
        <div className="flex items-baseline gap-1.5 mt-0.5 flex-wrap">
          <PriceText
            amount={product.price}
            className={`font-bold ${compact ? 'text-[12.5px]' : 'text-[13.5px]'} ${
              dark ? 'text-white' : 'text-[#1D1D1F]'
            }`}
          />
          {product.originalPrice > product.price && (
            <PriceText
              amount={product.originalPrice}
              className={`text-[11px] ${dark ? 'text-white/50' : 'text-[#86868B]'}`}
              strikethrough
            />
          )}
        </div>

        {/* Real variant color swatches */}
        {product.colors.length > 0 && (
          <div className="flex items-center gap-1 mt-1.5">
            {product.colors.slice(0, 5).map((c) => (
              <span
                key={c.name}
                title={c.name}
                className={`w-2.5 h-2.5 rounded-full border shrink-0 ${
                  dark ? 'border-white/30' : 'border-black/15'
                }`}
                style={{ backgroundColor: c.hex }}
              />
            ))}
            {product.colors.length > 5 && (
              <span
                className={`text-[10px] font-medium ${
                  dark ? 'text-white/60' : 'text-[#86868B]'
                }`}
              >
                +{product.colors.length - 5}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// HEADERS, BOTTOM NAVIGATION & BOTTOM ACTION
// ============================================================================
function MainHeader({
  unreadCount,
  cartCount,
  onLogoClick,
  onOpenNotifications,
  onOpenCart,
}: {
  unreadCount: number;
  cartCount: number;
  onLogoClick: () => void;
  onOpenNotifications: () => void;
  onOpenCart: () => void;
}) {
  return (
    <header className="shrink-0 h-[62px] px-4 bg-[#F5F5F7]/90 backdrop-blur-md border-b border-[#D2D2D7]/70 flex items-center justify-between z-20">
      <TrxLogo onClick={onLogoClick} />
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenNotifications}
          aria-label="Notifications"
          className="relative w-11 h-11 rounded-full flex items-center justify-center text-[#1D1D1F] active:bg-black/5 transition-colors cursor-pointer"
        >
          <Bell className="w-[21px] h-[21px]" />
          {unreadCount > 0 && (
            <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#FF3B30] ring-2 ring-[#F5F5F7]" />
          )}
        </button>
        <button
          type="button"
          onClick={onOpenCart}
          aria-label="Cart"
          className="relative w-11 h-11 rounded-full flex items-center justify-center text-[#1D1D1F] active:bg-black/5 transition-colors cursor-pointer"
        >
          <ShoppingBag className="w-[21px] h-[21px]" />
          {cartCount > 0 && (
            <span className="absolute top-1.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#0071E3] text-white text-[10px] font-extrabold flex items-center justify-center tabular-nums">
              {cartCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}

function StandaloneHeader({
  cartCount,
  onBack,
  onLogoClick,
  onOpenCart,
}: {
  cartCount: number;
  onBack: () => void;
  onLogoClick: () => void;
  onOpenCart: () => void;
}) {
  return (
    <header className="shrink-0 h-[62px] px-3 bg-white/90 backdrop-blur-md border-b border-[#D2D2D7]/70 grid grid-cols-3 items-center z-20">
      <div className="flex justify-start">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back"
          className="w-11 h-11 rounded-full flex items-center justify-center text-[#0071E3] active:bg-black/5 transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      </div>
      <div className="flex justify-center">
        <TrxLogo onClick={onLogoClick} />
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onOpenCart}
          aria-label="Cart"
          className="relative w-11 h-11 rounded-full flex items-center justify-center text-[#1D1D1F] active:bg-black/5 transition-colors cursor-pointer"
        >
          <ShoppingBag className="w-[21px] h-[21px]" />
          {cartCount > 0 && (
            <span className="absolute top-1.5 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#0071E3] text-white text-[10px] font-extrabold flex items-center justify-center tabular-nums">
              {cartCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}

function BottomNavigation({
  currentRoute,
  onNavigate,
}: {
  currentRoute: RouteName;
  onNavigate: (route: RouteName) => void;
}) {
  const items: Array<{ id: RouteName; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'shop', label: 'Shop', icon: ShoppingBag },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  return (
    <nav
      aria-label="Bottom Navigation"
      className="shrink-0 bg-white/90 backdrop-blur-md border-t border-[#D2D2D7]/70 px-2 pt-1.5 pb-[max(env(safe-area-inset-bottom),10px)] grid grid-cols-3 z-20"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = currentRoute === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate(item.id)}
            className={`min-h-[46px] flex flex-col items-center justify-center gap-0.5 rounded-[14px] transition-colors cursor-pointer ${
              active ? 'text-[#0071E3]' : 'text-[#86868B]'
            }`}
          >
            <div
              className={`px-3 py-0.5 rounded-full transition-colors ${
                active ? 'bg-[#0071E3]/12' : ''
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.9} />
            </div>
            <span className={`text-[11px] ${active ? 'font-bold' : 'font-medium'}`}>
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

function BottomAction({ children }: { children: React.ReactNode }) {
  return (
    <div className="shrink-0 bg-white/95 backdrop-blur-md border-t border-[#D2D2D7]/70 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),14px)] z-20">
      {children}
    </div>
  );
}

// ============================================================================
// MAIN APPLICATION
// ============================================================================
export default function App() {
  const [history, setHistory] = useState<HistoryEntry[]>([{ route: 'home', params: {} }]);
  const current = history[history.length - 1];
  const scrollRef = useRef<HTMLElement | null>(null);
  const shopSearchRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const focusShopSearchRef = useRef(false);

  // Live API catalog state
  const [products, setProducts] = useState<Product[]>([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);

  const [cart, setCart] = useState<CartItem[]>(() =>
    safeReadStorage<CartItem[]>(STORAGE_KEYS.CART, [])
  );
  const [wishlist, setWishlist] = useState<string[]>(() =>
    safeReadStorage<string[]>(STORAGE_KEYS.WISHLIST, [])
  );
  const [orders, setOrders] = useState<Order[]>(() =>
    safeReadStorage<Order[]>(STORAGE_KEYS.ORDERS, [])
  );
  const [notifications, setNotifications] = useState<NotificationItem[]>(() =>
    safeReadStorage<NotificationItem[]>(STORAGE_KEYS.NOTIFICATIONS, INITIAL_NOTIFICATIONS)
  );
  const [profile, setProfile] = useState<Profile>(() => {
    const saved = safeReadStorage<Partial<Profile>>(STORAGE_KEYS.PROFILE, DEFAULT_PROFILE);
    return {
      ...DEFAULT_PROFILE,
      ...saved,
    };
  });
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState<Profile>(DEFAULT_PROFILE);

  // UI state
  const [heroIndex, setHeroIndex] = useState(0);
  const [flashSecondsLeft, setFlashSecondsLeft] = useState(4 * 3600 + 18 * 60 + 22);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [sortBy, setSortBy] = useState<'featured' | 'price-asc' | 'price-desc' | 'name'>(
    'featured'
  );
  const [showFilters, setShowFilters] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [promoApplied, setPromoApplied] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('Apple Pay •••• 4242');
  const [toast, setToast] = useState<string | null>(null);

  // Product detail selections
  const [selectedColor, setSelectedColor] = useState('');
  const [selectedSize, setSelectedSize] = useState('');
  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [detailQty, setDetailQty] = useState(1);
  const [showVariantSheet, setShowVariantSheet] = useState(false);

  // WhatsApp Cloud API state
  const [whatsappStatus, setWhatsappStatus] = useState<WhatsAppStatus | null>(null);
  const [waSheetPayload, setWaSheetPayload] = useState<WhatsAppSheetPayload | null>(null);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [checkoutDeepLinkOrder, setCheckoutDeepLinkOrder] = useState<Order | null>(null);
  const [refreshingOrderId, setRefreshingOrderId] = useState<string | null>(null);

  const refreshWhatsAppStatus = useCallback(async () => {
    try {
      const next = await fetchWhatsAppStatus();
      setWhatsappStatus(next);
    } catch {
      setWhatsappStatus(null);
    }
  }, []);

  useEffect(() => {
    void refreshWhatsAppStatus();
  }, [refreshWhatsAppStatus]);

  const loadProducts = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingProducts(true);
    setProductsError(null);
    try {
      const list = await fetchAllTrxProducts(signal);
      if (!signal?.aborted) {
        setProducts(list);
      }
    } catch (err) {
      if (!signal?.aborted) {
        setProductsError(
          err instanceof Error ? err.message : 'Unable to load products from server.'
        );
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoadingProducts(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadProducts(controller.signal);
    return () => controller.abort();
  }, [loadProducts]);

  // Persist to localStorage
  useEffect(() => safeWriteStorage(STORAGE_KEYS.CART, cart), [cart]);
  useEffect(() => safeWriteStorage(STORAGE_KEYS.WISHLIST, wishlist), [wishlist]);
  useEffect(() => safeWriteStorage(STORAGE_KEYS.ORDERS, orders), [orders]);
  useEffect(() => safeWriteStorage(STORAGE_KEYS.NOTIFICATIONS, notifications), [notifications]);
  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.PROFILE, profile);
    safeWriteStorage(STORAGE_KEYS.ADDRESSES, [
      {
        id: 'addr-profile',
        label: 'Default',
        name: profile.name,
        phone: profile.phone,
        street: profile.street,
        city: profile.city,
        isDefault: true,
      },
    ]);
  }, [profile]);

  // Dynamic categories from real API products
  const categories = useMemo(() => {
    const found = new Set(products.map((p) => p.category));
    const ordered = CATEGORY_ORDER.filter((c) => c === 'All' || found.has(c));
    for (const c of found) {
      if (!ordered.includes(c)) ordered.push(c);
    }
    return ordered.length > 1 ? ordered : ['All'];
  }, [products]);

  // Hero slides built from real loaded products
  const heroSlides = useMemo(() => {
    if (!products.length) return [];
    const pick = (cat: string) => products.find((p) => p.category === cat);
    const chosen = [
      pick('Mac'),
      pick('iPhone'),
      pick('iPad'),
      pick('Audio'),
    ].filter((p): p is Product => Boolean(p));

    const list = chosen.length ? chosen : products.slice(0, 3);
    return list.slice(0, 4).map((p) => ({
      productId: p.id,
      tag: (p.customLabel || p.category).toUpperCase(),
      title: p.name,
      subtitle: p.description.slice(0, 72) + (p.description.length > 72 ? '…' : ''),
      cta: `Shop ${p.category}`,
      category: p.category,
      image: p.images[0],
      price: p.price,
    }));
  }, [products]);

  // Auto-advance hero banner
  useEffect(() => {
    if (heroSlides.length <= 1) return;
    const id = window.setInterval(() => {
      setHeroIndex((i) => (i + 1) % heroSlides.length);
    }, 4500);
    return () => window.clearInterval(id);
  }, [heroSlides.length]);

  useEffect(() => {
    if (heroIndex >= heroSlides.length) setHeroIndex(0);
  }, [heroIndex, heroSlides.length]);

  // Flash sale countdown timer
  useEffect(() => {
    const id = window.setInterval(() => {
      setFlashSecondsLeft((prev) => (prev > 0 ? prev - 1 : 4 * 3600 + 18 * 60 + 22));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Focus Shop search bar after transitioning from Home search
  useEffect(() => {
    if (current.route === 'shop' && focusShopSearchRef.current) {
      focusShopSearchRef.current = false;
      shopSearchRef.current?.focus();
    }
  }, [current.route]);

  // Cleanup toast timer on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2200);
  };

  const navigate = (route: RouteName, params: { id?: string } = {}, replace = false) => {
    setShowVariantSheet(false);
    setShowEditProfile(false);
    setHistory((prev) =>
      replace ? [...prev.slice(0, -1), { route, params }] : [...prev, { route, params }]
    );
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };

  const goBack = () => {
    setShowVariantSheet(false);
    setShowEditProfile(false);
    setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };

  const openProduct = (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;
    setSelectedColor(prod.colors[0]?.name || '');
    setSelectedSize(prod.sizes[0] || '');
    setSelectedImageIdx(0);
    setDetailQty(1);
    setShowVariantSheet(false);
    navigate('product', { id: productId });
  };

  const toggleWishlist = (productId: string) => {
    setWishlist((prev) => {
      const exists = prev.includes(productId);
      showToast(exists ? 'Removed from wishlist' : 'Saved to wishlist');
      return exists ? prev.filter((id) => id !== productId) : [...prev, productId];
    });
  };

  const addToCart = (product: Product, color: string, size: string, qty = 1) => {
    const variant = resolveVariant(product, color, size);
    const pricing = getVariantPricing(variant);
    const unitPrice = pricing.effective || product.price;
    const displayColor = color || variant?.color || '';
    const displaySize = size || variant?.size || '';
    const image = variant?.image_link || product.images[0] || '';
    const key = `${product.id}__${displayColor}__${displaySize}`;

    setCart((prev) => {
      const existing = prev.find((item) => item.key === key);
      if (existing) {
        return prev.map((item) =>
          item.key === key ? { ...item, qty: item.qty + qty } : item
        );
      }
      return [
        ...prev,
        {
          key,
          productId: product.id,
          variantId: variant?.id,
          name: product.name,
          image,
          color: displayColor,
          size: displaySize,
          qty,
          price: unitPrice,
        },
      ];
    });
    showToast(`Added ${qty} × ${product.name}`);
  };

  const updateCartQty = (key: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((item) => item.key !== key));
      return;
    }
    setCart((prev) => prev.map((item) => (item.key === key ? { ...item, qty } : item)));
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const cartCount = cart.reduce((sum, item) => sum + item.qty, 0);
  const cartSubtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  const discountAmount = promoApplied ? cartSubtotal * 0.15 : 0;
  const shippingFee = cartSubtotal === 0 || cartSubtotal >= 250 ? 0 : 12;
  const orderTotal = Math.max(0, cartSubtotal - discountAmount + shippingFee);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = products.filter((p) => {
      const matchCat = selectedCategory === 'All' || p.category === selectedCategory;
      const matchQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.customLabel || '').toLowerCase().includes(q);
      return matchCat && matchQ;
    });
    if (sortBy === 'price-asc') list = [...list].sort((a, b) => a.price - b.price);
    if (sortBy === 'price-desc') list = [...list].sort((a, b) => b.price - a.price);
    if (sortBy === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [products, searchQuery, selectedCategory, sortBy]);

  // Prioritize real sale / flash-labeled products; otherwise feature a diverse slice of real catalog items
  const flashSaleProducts = useMemo(() => {
    const tagged = products.filter((p) => p.isFlashSale);
    if (tagged.length > 0) return tagged;
    const byCategory = new Map<string, Product[]>();
    for (const p of products) {
      const group = byCategory.get(p.category) || [];
      group.push(p);
      byCategory.set(p.category, group);
    }
    const featured: Product[] = [];
    for (const group of byCategory.values()) {
      featured.push(...group.slice(0, 2));
    }
    return featured.slice(0, 8);
  }, [products]);

  const wishlistProducts = useMemo(
    () => products.filter((p) => wishlist.includes(p.id)),
    [products, wishlist]
  );

  const activeProduct =
    current.route === 'product'
      ? products.find((p) => p.id === current.params?.id) || null
      : null;

  const activeVariant = activeProduct
    ? resolveVariant(activeProduct, selectedColor, selectedSize)
    : undefined;

  const activePricing = activeProduct
    ? getVariantPricing(activeVariant)
    : { effective: 0, original: 0, hasSale: false };

  const activeImages = activeProduct ? getImagesForVariant(activeProduct, activeVariant) : [];

  const activeUnitPrice = activePricing.effective || activeProduct?.price || 0;
  const activeOriginalPrice = activePricing.original || activeProduct?.originalPrice || 0;

  const isMainTab = ['home', 'shop', 'profile'].includes(current.route);

  const defaultDeliveryAddress: Address = useMemo(
    () => ({
      id: 'addr-profile',
      label: 'Default',
      name: profile.name,
      phone: profile.phone,
      street: profile.street,
      city: profile.city,
      isDefault: true,
    }),
    [profile]
  );

  const openEditProfile = () => {
    setProfileDraft(profile);
    setShowEditProfile(true);
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: Profile = {
      ...profile,
      name: profileDraft.name.trim(),
      email: profileDraft.email.trim(),
      phone: profileDraft.phone.trim(),
      street: profileDraft.street.trim(),
      city: profileDraft.city.trim(),
    };
    if (!cleaned.name) {
      showToast('Please enter your name');
      return;
    }
    if (!cleaned.phone) {
      showToast('Please enter your phone number');
      return;
    }
    if (!cleaned.street || !cleaned.city) {
      showToast('Please complete your delivery address');
      return;
    }
    setProfile(cleaned);
    setShowEditProfile(false);
    showToast('Profile saved');
  };

  const mapOrderStatusDisplay = (
    status?: WhatsAppOrderStatus,
    fallback = 'Pending WhatsApp'
  ): { label: string; variant: 'default' | 'accent' | 'danger' | 'success' } => {
    switch (status) {
      case 'pending_whatsapp':
        return { label: 'Pending WhatsApp', variant: 'default' };
      case 'awaiting_confirmation':
        return { label: 'Awaiting Confirmation', variant: 'accent' };
      case 'confirmed':
        return { label: 'Confirmed', variant: 'success' };
      case 'cancelled':
        return { label: 'Cancelled', variant: 'danger' };
      default:
        return { label: fallback, variant: 'accent' };
    }
  };

  const refreshOrderStatus = useCallback(
    async (orderId: string, silent = false) => {
      if (!silent) setRefreshingOrderId(orderId);
      try {
        const res = await fetchWhatsAppOrderStatus(orderId);
        if (res.ok && res.order) {
          const nextOrderStatus = res.order.orderStatus;
          const display = mapOrderStatusDisplay(nextOrderStatus);
          setOrders((prev) =>
            prev.map((o) =>
              o.id === orderId
                ? {
                    ...o,
                    orderStatus: nextOrderStatus,
                    status: display.label,
                    subtotal: res.order?.subtotal ?? o.subtotal,
                    discount: res.order?.discount ?? o.discount,
                    shipping: res.order?.shipping ?? o.shipping,
                    total: res.order?.total ?? o.total,
                  }
                : o
            )
          );
          if (!silent) {
            showToast(`Order #${orderId}: ${display.label}`);
          }
        } else if (!silent) {
          showToast(res.message || 'Unable to refresh order status');
        }
      } catch {
        if (!silent) {
          showToast('Network error while refreshing status');
        }
      } finally {
        if (!silent) setRefreshingOrderId(null);
      }
    },
    []
  );

  // Poll live order status while on Orders route with any pending/awaiting orders
  useEffect(() => {
    if (current.route !== 'orders') return;
    const pendingIds = orders
      .filter(
        (o) =>
          o.orderStatus === 'pending_whatsapp' || o.orderStatus === 'awaiting_confirmation'
      )
      .map((o) => o.id);
    if (pendingIds.length === 0) return;

    const interval = window.setInterval(() => {
      pendingIds.forEach((id) => {
        void refreshOrderStatus(id, true);
      });
    }, 8000);
    return () => window.clearInterval(interval);
  }, [current.route, orders, refreshOrderStatus]);

  const handlePlaceOrder = async () => {
    if (cart.length === 0 || isPlacingOrder) return;
    if (!profile.name.trim() || !profile.phone.trim() || !profile.street.trim() || !profile.city.trim()) {
      showToast('Please complete your profile address first');
      openEditProfile();
      return;
    }

    const orderItems: OrderItem[] = cart.map(({ key: _key, ...rest }) => rest);
    const appliedPromo = promoApplied ? promoCode.trim().toUpperCase() : undefined;

    setIsPlacingOrder(true);
    try {
      const res = await createWhatsAppCheckoutOrder({
        promoCode: appliedPromo,
        paymentMethod,
        customer: {
          name: profile.name.trim(),
          phone: profile.phone.trim(),
          street: profile.street.trim(),
          city: profile.city.trim(),
        },
        items: orderItems.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          color: item.color,
          size: item.size,
          qty: item.qty,
        })),
      });

      if (!res.ok || !res.orderId) {
        showToast(res.message || 'Unable to create order. Please try again.');
        return;
      }

      const verifiedSubtotal = typeof res.subtotal === 'number' ? res.subtotal : cartSubtotal;
      const verifiedDiscount = typeof res.discount === 'number' ? res.discount : discountAmount;
      const verifiedShipping = typeof res.shipping === 'number' ? res.shipping : shippingFee;
      const verifiedTotal = typeof res.total === 'number' ? res.total : orderTotal;
      const nextOrderStatus: WhatsAppOrderStatus = res.orderStatus || 'pending_whatsapp';
      const display = mapOrderStatusDisplay(nextOrderStatus);
      const safeDeepLink = isSafeWaMeUrl(res.deepLinkUrl) ? res.deepLinkUrl : undefined;

      const newOrder: Order = {
        id: res.orderId,
        date: new Date().toLocaleDateString('en-MY', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }),
        status: display.label,
        orderStatus: nextOrderStatus,
        deepLinkUrl: safeDeepLink,
        prefilledMessage: res.prefilledMessage,
        paymentMethod,
        deliveryMethod: 'Express Courier (1–2 days)',
        address: defaultDeliveryAddress,
        items: orderItems,
        subtotal: verifiedSubtotal,
        shipping: verifiedShipping,
        discount: verifiedDiscount,
        total: verifiedTotal,
      };

      setOrders((prev) => [newOrder, ...prev]);
      setNotifications((prev) => [
        {
          id: `n-${Date.now()}`,
          type: 'order',
          title: `Order #${res.orderId} Created`,
          body: `Open WhatsApp and send ${res.orderId} to confirm your ${formatPrice(verifiedTotal)} order.`,
          time: 'Just now',
          read: false,
        },
        ...prev,
      ]);
      setCart([]);
      setPromoApplied(false);
      setPromoCode('');
      setCheckoutDeepLinkOrder(newOrder);
      showToast(`Order #${res.orderId} saved! Continue on WhatsApp.`);
      navigate('orders', {}, true);
    } catch {
      showToast('Network error while placing order. Please try again.');
    } finally {
      setIsPlacingOrder(false);
    }
  };

  const openProductWhatsAppSheet = (product: Product, color = '', size = '', qty = 1) => {
    const v = resolveVariant(product, color, size);
    const pricing = getVariantPricing(v);
    const unitPrice = pricing.effective || product.price;
    const displayColor = color || v?.color || '';
    const displaySize = size || v?.size || '';
    setWaSheetPayload({
      mode: 'product',
      productId: product.id,
      variantId: v?.id,
      title: product.name,
      subtitle: `${[displayColor, displaySize].filter(Boolean).join(' · ') || 'Standard'} · Qty ${qty}`,
      image: v?.image_link || product.images[0],
      color: displayColor,
      size: displaySize,
      qty,
      priceLabel: formatPrice(unitPrice * qty),
    });
  };

  return (
    <div className="w-full h-full flex items-center justify-center bg-[#E8E8ED]">
      {/* Mobile-first App Shell */}
      <div className="relative w-full max-w-[430px] h-full max-h-[932px] bg-[#F5F5F7] flex flex-col overflow-hidden sm:rounded-[36px] sm:shadow-[0_24px_80px_rgba(0,0,0,0.16)] sm:border sm:border-black/5">
        {isMainTab ? (
          <MainHeader
            unreadCount={unreadCount}
            cartCount={cartCount}
            onLogoClick={() => navigate('home')}
            onOpenNotifications={() => navigate('notifications')}
            onOpenCart={() => navigate('cart')}
          />
        ) : (
          <StandaloneHeader
            cartCount={cartCount}
            onBack={goBack}
            onLogoClick={() => navigate('home')}
            onOpenCart={() => navigate('cart')}
          />
        )}

        {/* Scrollable Viewport */}
        <main ref={scrollRef} className="flex-1 overflow-y-auto no-scrollbar">
          {/* ── HOME ── */}
          {current.route === 'home' && (
            <div className="px-4 pt-3 pb-8 space-y-6 animate-page">
              <SearchBar
                value={searchQuery}
                onChange={(v) => {
                  setSearchQuery(v);
                  if (v.trim()) {
                    focusShopSearchRef.current = true;
                    navigate('shop');
                  }
                }}
              />

              {/* Error Banner */}
              {productsError && (
                <div className="p-4 rounded-[18px] bg-white border border-[#FF3B30]/30 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[13.5px] font-bold text-[#1D1D1F]">
                      Couldn&apos;t load products
                    </p>
                    <p className="text-[12px] text-[#6E6E73] mt-0.5">{productsError}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadProducts()}
                    className="shrink-0 px-3 py-2 rounded-full bg-[#1D1D1F] text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry
                  </button>
                </div>
              )}

              {/* Hero Carousel */}
              {isLoadingProducts ? (
                <div className="rounded-[24px] aspect-[16/10] bg-[#E2E2E7] animate-pulse" />
              ) : heroSlides.length > 0 ? (
                <div
                  onClick={() => openProduct(heroSlides[heroIndex].productId)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ')
                      openProduct(heroSlides[heroIndex].productId);
                  }}
                  className="relative rounded-[24px] overflow-hidden bg-white border border-[#D2D2D7]/60 aspect-[16/10] shadow-sm cursor-pointer"
                >
                  <img
                    src={heroSlides[heroIndex].image}
                    alt={heroSlides[heroIndex].title}
                    className="w-full h-full object-contain object-right pr-3 py-3"
                  />
                  <div className="absolute inset-0 bg-gradient-to-r from-[#1D1D1F]/95 via-[#1D1D1F]/70 to-transparent p-5 flex flex-col justify-between">
                    <div>
                      <span className="text-[10.5px] font-bold tracking-[0.12em] text-white/75">
                        {heroSlides[heroIndex].tag}
                      </span>
                      <h1 className="text-[20px] font-extrabold text-white leading-tight tracking-[-0.02em] mt-1 max-w-[68%]">
                        {heroSlides[heroIndex].title}
                      </h1>
                      <div className="mt-1.5 text-white">
                        <PriceText
                          amount={heroSlides[heroIndex].price}
                          className="text-[15px] font-bold text-white"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCategory(heroSlides[heroIndex].category);
                          navigate('shop');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-[#1D1D1F] text-[12.5px] font-bold active:scale-95 transition-transform cursor-pointer"
                      >
                        {heroSlides[heroIndex].cta}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <div className="flex items-center gap-1.5">
                        {heroSlides.map((_, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setHeroIndex(idx);
                            }}
                            aria-label={`Slide ${idx + 1}`}
                            className={`h-1.5 rounded-full transition-all cursor-pointer ${
                              idx === heroIndex ? 'w-5 bg-white' : 'w-1.5 bg-white/45'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Category Pills */}
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
                {categories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(cat);
                        navigate('shop');
                      }}
                      className={`shrink-0 px-4 h-9 rounded-full text-[13px] font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                          : 'bg-white text-[#1D1D1F] border-[#D2D2D7]/80'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              {/* Flash Sale — dark container, 2.5 cards horizontal scroll, strictly contained */}
              <section className="rounded-[24px] bg-[#141416] border border-white/10 p-4 overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.16)]">
                <SectionHeader
                  title="Flash Sale"
                  dark
                  rightSlot={
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FF453A]/20 text-[#FF6961] border border-[#FF453A]/30 text-[11.5px] font-bold tabular-nums">
                      <Flame className="w-3.5 h-3.5" />
                      Ends in {formatCountdown(flashSecondsLeft)}
                    </span>
                  }
                />
                <div className="flex gap-3 w-full overflow-x-auto overflow-y-hidden no-scrollbar snap-x snap-mandatory pb-0.5">
                  {isLoadingProducts
                    ? [0, 1, 2].map((i) => (
                        <div
                          key={i}
                          className="w-[calc((100%-24px)/2.5)] shrink-0 snap-start"
                        >
                          <ProductCardSkeleton dark />
                        </div>
                      ))
                    : flashSaleProducts.map((product) => (
                        <div
                          key={product.id}
                          className="w-[calc((100%-24px)/2.5)] shrink-0 snap-start"
                        >
                          <ProductCard
                            product={product}
                            isWishlisted={wishlist.includes(product.id)}
                            onToggleWishlist={toggleWishlist}
                            onOpen={openProduct}
                            compact
                            dark
                          />
                        </div>
                      ))}
                </div>
              </section>

              {/* Curated Grid */}
              <section>
                <SectionHeader
                  title="Curated for You"
                  actionLabel={products.length > 0 ? `View All (${products.length})` : undefined}
                  onAction={() => {
                    setSelectedCategory('All');
                    navigate('shop');
                  }}
                />
                <div className="grid grid-cols-2 gap-3.5">
                  {isLoadingProducts
                    ? [0, 1, 2, 3].map((i) => <ProductCardSkeleton key={i} />)
                    : products.slice(0, 8).map((product) => (
                        <ProductCard
                          key={product.id}
                          product={product}
                          isWishlisted={wishlist.includes(product.id)}
                          onToggleWishlist={toggleWishlist}
                          onOpen={openProduct}
                        />
                      ))}
                </div>
              </section>
            </div>
          )}

          {/* ── SHOP ── */}
          {current.route === 'shop' && (
            <div className="px-4 pt-3 pb-8 space-y-4 animate-page">
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <SearchBar
                    value={searchQuery}
                    onChange={setSearchQuery}
                    inputRef={shopSearchRef}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowFilters((s) => !s)}
                  aria-label="Sort and filter"
                  className={`w-11 h-11 rounded-[14px] border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                    showFilters
                      ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                      : 'bg-white text-[#1D1D1F] border-[#D2D2D7]/80'
                  }`}
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>
              </div>

              {showFilters && (
                <div className="p-3 rounded-[16px] bg-white border border-[#D2D2D7]/70 flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'featured', label: 'Featured' },
                      { id: 'price-asc', label: 'Price: Low → High' },
                      { id: 'price-desc', label: 'Price: High → Low' },
                      { id: 'name', label: 'Name: A–Z' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSortBy(opt.id)}
                      className={`px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                        sortBy === opt.id
                          ? 'bg-[#0071E3] text-white'
                          : 'bg-[#F5F5F7] text-[#1D1D1F]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
                {categories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`shrink-0 px-4 h-9 rounded-full text-[13px] font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                          : 'bg-white text-[#1D1D1F] border-[#D2D2D7]/80'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              <p className="text-[12.5px] font-medium text-[#6E6E73]">
                {isLoadingProducts
                  ? 'Loading catalog…'
                  : `${filteredProducts.length} ${filteredProducts.length === 1 ? 'item' : 'items'}`}
              </p>

              {isLoadingProducts ? (
                <div className="grid grid-cols-2 gap-3.5">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <ProductCardSkeleton key={i} />
                  ))}
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="py-16 text-center">
                  <p className="text-[15px] font-bold text-[#1D1D1F]">No matching products</p>
                  <p className="text-[13px] text-[#6E6E73] mt-1">
                    Try clearing your search or choosing another category.
                  </p>
                  <div className="mt-4 max-w-[180px] mx-auto">
                    <SecondaryButton
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCategory('All');
                      }}
                    >
                      Reset Filters
                    </SecondaryButton>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5">
                  {filteredProducts.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      isWishlisted={wishlist.includes(product.id)}
                      onToggleWishlist={toggleWishlist}
                      onOpen={openProduct}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── WISHLIST ── */}
          {current.route === 'wishlist' && (
            <div className="px-4 pt-4 pb-8 space-y-4 animate-page">
              <div className="flex items-baseline justify-between">
                <h1 className="text-[20px] font-extrabold tracking-[-0.02em]">Wishlist</h1>
                <span className="text-[12.5px] font-medium text-[#6E6E73]">
                  {wishlistProducts.length} saved
                </span>
              </div>
              {wishlistProducts.length === 0 ? (
                <div className="py-16 text-center bg-white rounded-[22px] border border-[#D2D2D7]/60 px-6">
                  <Heart className="w-10 h-10 text-[#86868B] mx-auto mb-3" />
                  <p className="text-[16px] font-bold text-[#1D1D1F]">No saved items yet</p>
                  <p className="text-[13px] text-[#6E6E73] mt-1">
                    Tap the heart on any item to save it here.
                  </p>
                  <div className="mt-5 max-w-[200px] mx-auto">
                    <PrimaryButton onClick={() => navigate('shop')}>Explore Catalog</PrimaryButton>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5">
                  {wishlistProducts.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      isWishlisted={wishlist.includes(product.id)}
                      onToggleWishlist={toggleWishlist}
                      onOpen={openProduct}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── PRODUCT DETAIL ── */}
          {current.route === 'product' && activeProduct && (
            <div className="pb-8 animate-page bg-white">
              <div className="relative aspect-square bg-white border-b border-[#F5F5F7] overflow-hidden">
                <img
                  src={activeImages[selectedImageIdx] || activeImages[0] || activeProduct.images[0]}
                  alt={activeProduct.name}
                  className="w-full h-full object-contain p-4"
                />
                <button
                  type="button"
                  onClick={() => toggleWishlist(activeProduct.id)}
                  aria-label="Wishlist"
                  className="absolute bottom-4 right-4 w-11 h-11 rounded-full bg-white/95 border border-black/5 shadow-sm flex items-center justify-center active:scale-90 transition-transform cursor-pointer"
                >
                  <Heart
                    className={`w-5 h-5 ${
                      wishlist.includes(activeProduct.id)
                        ? 'fill-[#FF3B30] text-[#FF3B30]'
                        : 'text-[#1D1D1F]'
                    }`}
                  />
                </button>
              </div>

              {activeImages.length > 1 && (
                <div className="flex gap-2 px-4 pt-3 overflow-x-auto no-scrollbar">
                  {activeImages.map((img, i) => (
                    <button
                      key={`${img}-${i}`}
                      type="button"
                      onClick={() => setSelectedImageIdx(i)}
                      className={`shrink-0 w-14 h-14 rounded-[12px] overflow-hidden border-2 bg-white transition-colors cursor-pointer ${
                        i === selectedImageIdx ? 'border-[#0071E3]' : 'border-[#E8E8ED]'
                      }`}
                    >
                      <img src={img} alt="" className="w-full h-full object-contain p-1" />
                    </button>
                  ))}
                </div>
              )}

              <div className="px-4 pt-4 space-y-5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold uppercase tracking-wider text-[#0071E3]">
                      {activeProduct.brand} · {activeProduct.customLabel || activeProduct.category}
                    </span>
                    <Badge variant="success">{titleCase(activeProduct.availability)}</Badge>
                  </div>
                  <h1 className="text-[21px] font-extrabold tracking-[-0.02em] text-[#1D1D1F] mt-1">
                    {activeProduct.name}
                  </h1>
                  <div className="flex items-baseline gap-2 mt-1.5">
                    <PriceText
                      amount={activeUnitPrice}
                      className="text-[22px] font-extrabold text-[#1D1D1F]"
                    />
                    {activeOriginalPrice > activeUnitPrice && (
                      <PriceText
                        amount={activeOriginalPrice}
                        className="text-[14px] text-[#86868B]"
                        strikethrough
                      />
                    )}
                  </div>
                </div>

                {/* Color Selection */}
                {activeProduct.colors.length > 0 && (
                  <div>
                    <p className="text-[12.5px] font-bold text-[#1D1D1F] mb-2">
                      Color:{' '}
                      <span className="font-medium text-[#6E6E73]">
                        {selectedColor || activeProduct.colors[0].name}
                      </span>
                    </p>
                    <div className="flex flex-nowrap gap-2 overflow-x-auto no-scrollbar pb-1">
                      {activeProduct.colors.map((c) => {
                        const active = selectedColor === c.name;
                        return (
                          <button
                            key={c.name}
                            type="button"
                            onClick={() => {
                              setSelectedColor(c.name);
                              setSelectedImageIdx(0);
                            }}
                            className={`shrink-0 whitespace-nowrap flex items-center gap-2 px-3 py-1.5 rounded-full border text-[12.5px] font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'border-[#0071E3] bg-[#0071E3]/8 text-[#0071E3]'
                                : 'border-[#D2D2D7] text-[#1D1D1F]'
                            }`}
                          >
                            <span
                              className="w-4 h-4 rounded-full border border-black/15 shrink-0"
                              style={{ backgroundColor: c.hex }}
                            />
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Size / Screen Selection */}
                {activeProduct.sizes.length > 0 && (
                  <div>
                    <p className="text-[12.5px] font-bold text-[#1D1D1F] mb-2">Option</p>
                    <div className="flex flex-nowrap gap-2 overflow-x-auto no-scrollbar pb-1">
                      {activeProduct.sizes.map((sz) => {
                        const active = selectedSize === sz;
                        return (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => {
                              setSelectedSize(sz);
                              setSelectedImageIdx(0);
                            }}
                            className={`shrink-0 whitespace-nowrap px-4 h-10 rounded-[12px] border text-[13px] font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                                : 'bg-white text-[#1D1D1F] border-[#D2D2D7]'
                            }`}
                          >
                            {sz}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between py-2 border-y border-[#F5F5F7]">
                  <span className="text-[13px] font-bold text-[#1D1D1F]">Quantity</span>
                  <QuantitySelector value={detailQty} onChange={setDetailQty} />
                </div>

                {activeProduct.description && (
                  <div>
                    <h3 className="text-[14px] font-bold text-[#1D1D1F] mb-1.5">Overview</h3>
                    <p className="text-[13.5px] leading-relaxed text-[#6E6E73]">
                      {activeProduct.description}
                    </p>
                  </div>
                )}

                {activeProduct.specs.length > 0 && (
                  <div className="p-4 rounded-[16px] bg-[#F5F5F7] space-y-2">
                    <h3 className="text-[13px] font-bold text-[#1D1D1F]">Details</h3>
                    {activeProduct.specs.map((spec, idx) => (
                      <div key={idx} className="flex items-start gap-2 text-[12.5px] text-[#6E6E73]">
                        <Check className="w-4 h-4 text-[#34C759] shrink-0 mt-0.5" />
                        <span>{spec}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="flex items-center gap-2.5 p-3 rounded-[14px] bg-[#F5F5F7]">
                    <Truck className="w-4 h-4 text-[#0071E3] shrink-0" />
                    <span className="text-[11.5px] font-semibold text-[#1D1D1F]">
                      Free Shipping RM 250+
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 p-3 rounded-[14px] bg-[#F5F5F7]">
                    <ShieldCheck className="w-4 h-4 text-[#34C759] shrink-0" />
                    <span className="text-[11.5px] font-semibold text-[#1D1D1F]">
                      1-Year Warranty
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    openProductWhatsAppSheet(
                      activeProduct,
                      selectedColor,
                      selectedSize,
                      detailQty
                    )
                  }
                  className="w-full min-h-[46px] rounded-[14px] bg-[#25D366]/10 border border-[#25D366]/35 text-[#169C46] font-semibold text-[13.5px] flex items-center justify-center gap-2 active:scale-[0.985] transition-all cursor-pointer"
                >
                  <MessageCircle className="w-4.5 h-4.5" />
                  Send Product via WhatsApp
                </button>
              </div>
            </div>
          )}

          {/* ── CART ── */}
          {current.route === 'cart' && (
            <div className="px-4 pt-4 pb-8 space-y-4 animate-page">
              <h1 className="text-[20px] font-extrabold tracking-[-0.02em]">Shopping Bag</h1>
              {cart.length === 0 ? (
                <div className="py-16 text-center bg-white rounded-[22px] border border-[#D2D2D7]/60 px-6">
                  <ShoppingBag className="w-10 h-10 text-[#86868B] mx-auto mb-3" />
                  <p className="text-[16px] font-bold text-[#1D1D1F]">Your bag is empty</p>
                  <p className="text-[13px] text-[#6E6E73] mt-1">
                    Explore the TRX catalog to add your favorites.
                  </p>
                  <div className="mt-5 max-w-[200px] mx-auto">
                    <PrimaryButton onClick={() => navigate('shop')}>Start Shopping</PrimaryButton>
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    {cart.map((item) => (
                      <div
                        key={item.key}
                        className="flex gap-3 p-3 rounded-[18px] bg-white border border-[#D2D2D7]/60"
                      >
                        <img
                          src={item.image}
                          alt={item.name}
                          className="w-20 h-20 rounded-[14px] object-contain p-1 bg-white border border-[#F5F5F7] shrink-0"
                        />
                        <div className="flex-1 min-w-0 flex flex-col justify-between">
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-[13.5px] font-semibold text-[#1D1D1F] truncate">
                                {item.name}
                              </h3>
                              <button
                                type="button"
                                onClick={() => updateCartQty(item.key, 0)}
                                aria-label="Remove item"
                                className="text-[#86868B] hover:text-[#FF3B30] p-0.5 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                            <p className="text-[11.5px] text-[#6E6E73] mt-0.5">
                              {[item.color, item.size].filter(Boolean).join(' · ') || 'Standard'}
                            </p>
                          </div>
                          <div className="flex items-center justify-between mt-2">
                            <PriceText
                              amount={item.price * item.qty}
                              className="text-[14px] font-bold text-[#1D1D1F]"
                            />
                            <QuantitySelector
                              value={item.qty}
                              onChange={(q) => updateCartQty(item.key, q)}
                              min={0}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Promo Code */}
                  <div className="p-3.5 rounded-[18px] bg-white border border-[#D2D2D7]/60">
                    <div className="flex items-center gap-2">
                      <Tag className="w-4 h-4 text-[#0071E3] shrink-0" />
                      <input
                        type="text"
                        value={promoCode}
                        onChange={(e) => setPromoCode(e.target.value)}
                        placeholder="Promo code (try TRX15)"
                        className="flex-1 bg-transparent text-[14px] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (promoCode.trim().toUpperCase() === 'TRX15') {
                            setPromoApplied(true);
                            showToast('15% discount applied!');
                          } else {
                            setPromoApplied(false);
                            showToast('Try code TRX15 for 15% off');
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-full bg-[#1D1D1F] text-white text-[12px] font-bold cursor-pointer"
                      >
                        Apply
                      </button>
                    </div>
                  </div>

                  {/* Summary */}
                  <div className="p-4 rounded-[18px] bg-white border border-[#D2D2D7]/60 space-y-2 text-[13.5px]">
                    <div className="flex justify-between text-[#6E6E73]">
                      <span>Subtotal</span>
                      <PriceText
                        amount={cartSubtotal}
                        className="font-semibold text-[#1D1D1F]"
                      />
                    </div>
                    {promoApplied && (
                      <div className="flex justify-between text-[#34C759]">
                        <span>Discount (TRX15)</span>
                        <PriceText
                          amount={discountAmount}
                          prefix="-"
                          className="font-semibold"
                        />
                      </div>
                    )}
                    <div className="flex justify-between text-[#6E6E73]">
                      <span>Shipping</span>
                      {shippingFee === 0 ? (
                        <span className="font-semibold text-[#1D1D1F]">Free</span>
                      ) : (
                        <PriceText
                          amount={shippingFee}
                          className="font-semibold text-[#1D1D1F]"
                        />
                      )}
                    </div>
                    <div className="pt-2 border-t border-[#F5F5F7] flex justify-between text-[15px] font-extrabold text-[#1D1D1F]">
                      <span>Total</span>
                      <PriceText amount={orderTotal} />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setWaSheetPayload({
                        mode: 'bag',
                        title: `Shopping Bag (${cartCount} items)`,
                        subtitle: `Estimated total ${formatPrice(orderTotal)}`,
                        promoCode: promoApplied ? promoCode.trim().toUpperCase() : undefined,
                        items: cart.map((item) => ({
                          productId: item.productId,
                          variantId: item.variantId,
                          color: item.color,
                          size: item.size,
                          qty: item.qty,
                        })),
                      })
                    }
                    className="w-full min-h-[46px] rounded-[16px] bg-white border border-[#25D366]/45 text-[#169C46] font-semibold text-[13.5px] flex items-center justify-center gap-2 active:scale-[0.985] transition-all cursor-pointer"
                  >
                    <MessageCircle className="w-4.5 h-4.5" />
                    Share Bag via WhatsApp
                  </button>
                </>
              )}
            </div>
          )}

          {/* ── CHECKOUT ── */}
          {current.route === 'checkout' && (
            <div className="px-4 pt-4 pb-8 space-y-4 animate-page">
              <h1 className="text-[20px] font-extrabold tracking-[-0.02em]">Checkout</h1>

              <div className="p-4 rounded-[18px] bg-white border border-[#D2D2D7]/60 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-bold text-[#1D1D1F]">
                    <MapPin className="w-4 h-4 text-[#0071E3]" />
                    Delivery Address
                  </div>
                  <button
                    type="button"
                    onClick={openEditProfile}
                    className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#0071E3] cursor-pointer hover:opacity-80"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit
                  </button>
                </div>
                <p className="text-[13.5px] font-semibold text-[#1D1D1F]">
                  {defaultDeliveryAddress.name} · {defaultDeliveryAddress.phone}
                </p>
                {profile.email && (
                  <p className="text-[12px] text-[#86868B]">{profile.email}</p>
                )}
                <p className="text-[12.5px] text-[#6E6E73]">
                  {defaultDeliveryAddress.street}, {defaultDeliveryAddress.city}
                </p>
              </div>

              <div className="p-4 rounded-[18px] bg-white border border-[#D2D2D7]/60 space-y-2.5">
                <div className="flex items-center gap-2 text-[13px] font-bold text-[#1D1D1F]">
                  <CreditCard className="w-4 h-4 text-[#0071E3]" />
                  Payment Method
                </div>
                {['Apple Pay •••• 4242', 'Visa •••• 8819', 'FPX Online Banking'].map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentMethod(method)}
                    className={`w-full flex items-center justify-between px-3.5 py-3 rounded-[14px] border text-[13.5px] font-semibold transition-colors cursor-pointer ${
                      paymentMethod === method
                        ? 'border-[#0071E3] bg-[#0071E3]/6 text-[#0071E3]'
                        : 'border-[#D2D2D7]/80 text-[#1D1D1F]'
                    }`}
                  >
                    <span>{method}</span>
                    {paymentMethod === method && <CheckCircle2 className="w-4 h-4" />}
                  </button>
                ))}
              </div>

              <div className="p-4 rounded-[18px] bg-white border border-[#D2D2D7]/60 space-y-2 text-[13.5px]">
                <div className="flex justify-between text-[#6E6E73]">
                  <span>Items ({cartCount})</span>
                  <PriceText
                    amount={cartSubtotal}
                    className="font-semibold text-[#1D1D1F]"
                  />
                </div>
                {promoApplied && (
                  <div className="flex justify-between text-[#34C759]">
                    <span>Discount (TRX15)</span>
                    <PriceText
                      amount={discountAmount}
                      prefix="-"
                      className="font-semibold"
                    />
                  </div>
                )}
                <div className="flex justify-between text-[#6E6E73]">
                  <span>Shipping</span>
                  {shippingFee === 0 ? (
                    <span className="font-semibold text-[#1D1D1F]">Free</span>
                  ) : (
                    <PriceText
                      amount={shippingFee}
                      className="font-semibold text-[#1D1D1F]"
                    />
                  )}
                </div>
                <div className="pt-2 border-t border-[#F5F5F7] flex justify-between text-[16px] font-extrabold text-[#1D1D1F]">
                  <span>Total Due</span>
                  <PriceText amount={orderTotal} />
                </div>
              </div>

              <div className="w-full p-3.5 rounded-[18px] bg-[#25D366]/10 border border-[#25D366]/35 flex items-start gap-3">
                <span className="w-9 h-9 rounded-full bg-[#25D366]/18 text-[#169C46] flex items-center justify-center shrink-0 mt-0.5">
                  <MessageCircle className="w-4.5 h-4.5" />
                </span>
                <div className="min-w-0 space-y-1">
                  <p className="text-[13px] font-bold text-[#1D1D1F]">
                    Confirm Order via WhatsApp Flow
                  </p>
                  <p className="text-[11.5px] leading-relaxed text-[#6E6E73]">
                    Placing your order creates a unique Order ID and opens WhatsApp so you can
                    review the summary and tap Confirm or Cancel inside WhatsApp.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ── ORDERS ── */}
          {current.route === 'orders' && (
            <div className="px-4 pt-4 pb-8 space-y-4 animate-page">
              <h1 className="text-[20px] font-extrabold tracking-[-0.02em]">My Orders</h1>
              {orders.length === 0 ? (
                <div className="py-16 text-center bg-white rounded-[22px] border border-[#D2D2D7]/60 px-6">
                  <Package className="w-10 h-10 text-[#86868B] mx-auto mb-3" />
                  <p className="text-[16px] font-bold text-[#1D1D1F]">No orders yet</p>
                  <p className="text-[13px] text-[#6E6E73] mt-1">
                    Your placed orders will appear here.
                  </p>
                  <div className="mt-5 max-w-[200px] mx-auto">
                    <PrimaryButton onClick={() => navigate('shop')}>Start Shopping</PrimaryButton>
                  </div>
                </div>
              ) : (
                orders.map((order) => {
                  const statusMeta = mapOrderStatusDisplay(order.orderStatus, order.status);
                  const isPendingWa =
                    order.orderStatus === 'pending_whatsapp' ||
                    order.orderStatus === 'awaiting_confirmation';
                  const hasSafeDeepLink = isSafeWaMeUrl(order.deepLinkUrl);

                  return (
                    <div
                      key={order.id}
                      className="p-4 rounded-[18px] bg-white border border-[#D2D2D7]/60 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[14px] font-bold text-[#1D1D1F]">#{order.id}</p>
                          <p className="text-[11.5px] text-[#6E6E73]">{order.date}</p>
                        </div>
                        <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                      </div>
                      <div className="space-y-2">
                        {order.items.map((item, idx) => (
                          <div key={idx} className="flex items-center gap-3">
                            <img
                              src={item.image}
                              alt={item.name}
                              className="w-12 h-12 rounded-[10px] object-contain p-1 bg-white border border-[#F5F5F7]"
                            />
                            <div className="flex-1 min-w-0">
                              <p className="text-[13px] font-semibold text-[#1D1D1F] truncate">
                                {item.name}
                              </p>
                              <p className="text-[11.5px] text-[#6E6E73]">
                                {item.qty} × <PriceText amount={item.price} />
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="pt-2 border-t border-[#F5F5F7] flex justify-between items-center gap-2">
                        <span className="text-[12px] text-[#6E6E73] truncate">
                          {order.paymentMethod}
                        </span>
                        <PriceText
                          amount={order.total}
                          className="text-[14px] font-extrabold text-[#1D1D1F]"
                        />
                      </div>

                      {isPendingWa && hasSafeDeepLink && (
                        <a
                          href={order.deepLinkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full h-10 rounded-[12px] bg-[#169C46] text-white text-[12.5px] font-bold flex items-center justify-center gap-1.5 active:scale-[0.985] transition-transform"
                        >
                          <MessageCircle className="w-4 h-4" />
                          Open WhatsApp &amp; Send Order ID
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        {order.orderStatus ? (
                          <button
                            type="button"
                            onClick={() => void refreshOrderStatus(order.id)}
                            disabled={refreshingOrderId === order.id}
                            className="h-9 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[#1D1D1F] text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                refreshingOrderId === order.id ? 'animate-spin' : ''
                              }`}
                            />
                            Refresh Status
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() =>
                            setWaSheetPayload({
                              mode: 'order',
                              orderId: order.id,
                              title: `Order #${order.id}`,
                              subtitle: `${order.items.reduce((s, i) => s + i.qty, 0)} items · ${formatPrice(order.total)}`,
                              paymentMethod: order.paymentMethod,
                              customer: {
                                name: order.address.name,
                                street: order.address.street,
                                city: order.address.city,
                              },
                              items: order.items.map((item) => ({
                                productId: item.productId,
                                variantId: item.variantId,
                                color: item.color,
                                size: item.size,
                                qty: item.qty,
                              })),
                            })
                          }
                          className={`${
                            order.orderStatus ? '' : 'col-span-2'
                          } h-9 rounded-[12px] bg-[#25D366]/10 border border-[#25D366]/30 text-[#169C46] text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer`}
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          {order.whatsappStatus === 'sent' ? 'Resend Receipt' : 'Order Receipt'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* ── NOTIFICATIONS ── */}
          {current.route === 'notifications' && (
            <div className="px-4 pt-4 pb-8 space-y-3 animate-page">
              <div className="flex items-center justify-between">
                <h1 className="text-[20px] font-extrabold tracking-[-0.02em]">Notifications</h1>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
                    }
                    className="text-[12.5px] font-semibold text-[#0071E3] cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
              </div>
              {notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() =>
                    setNotifications((prev) =>
                      prev.map((item) => (item.id === n.id ? { ...item, read: true } : item))
                    )
                  }
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      setNotifications((prev) =>
                        prev.map((item) => (item.id === n.id ? { ...item, read: true } : item))
                      );
                    }
                  }}
                  className={`p-4 rounded-[18px] border transition-colors cursor-pointer ${
                    n.read
                      ? 'bg-white border-[#D2D2D7]/60'
                      : 'bg-[#0071E3]/5 border-[#0071E3]/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13.5px] font-bold text-[#1D1D1F]">{n.title}</p>
                    <span className="text-[11px] text-[#86868B] shrink-0">{n.time}</span>
                  </div>
                  <p className="text-[12.5px] text-[#6E6E73] mt-1">{n.body}</p>
                </div>
              ))}
            </div>
          )}

          {/* ── PROFILE ── */}
          {current.route === 'profile' && (
            <div className="px-4 pt-4 pb-8 space-y-5 animate-page">
              <div className="p-5 rounded-[22px] bg-white border border-[#D2D2D7]/60 space-y-3.5">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-full bg-[#1D1D1F] text-white font-extrabold text-[18px] flex items-center justify-center shrink-0">
                    {(profile.name || 'TRX')
                      .trim()
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((s) => s[0]?.toUpperCase() || '')
                      .join('')}
                  </div>
                  <div className="flex-1 min-w-0">
                    <h1 className="text-[17px] font-extrabold text-[#1D1D1F] truncate">
                      {profile.name}
                    </h1>
                    <p className="text-[12.5px] text-[#6E6E73] truncate">{profile.email}</p>
                    <div className="mt-1">
                      <Badge variant="accent">
                        <Sparkles className="w-3 h-3 mr-1" />
                        {profile.tier}
                      </Badge>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={openEditProfile}
                    aria-label="Edit profile"
                    className="w-9 h-9 rounded-full bg-[#F5F5F7] text-[#1D1D1F] flex items-center justify-center shrink-0 active:scale-90 transition-transform cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </div>
                <div className="pt-3 border-t border-[#F5F5F7] space-y-1 text-[12.5px] text-[#6E6E73]">
                  <p className="font-semibold text-[#1D1D1F]">{profile.phone}</p>
                  <p>
                    {profile.street}, {profile.city}
                  </p>
                </div>
                <SecondaryButton onClick={openEditProfile} className="min-h-[42px] text-[13px]">
                  <Pencil className="w-3.5 h-3.5" />
                  Edit Profile &amp; Default Address
                </SecondaryButton>
              </div>

              <div className="rounded-[20px] bg-white border border-[#D2D2D7]/60 divide-y divide-[#F5F5F7] overflow-hidden">
                {[
                  {
                    icon: Package,
                    label: 'My Orders',
                    meta: `${orders.length}`,
                    action: () => navigate('orders'),
                  },
                  {
                    icon: Heart,
                    label: 'Wishlist',
                    meta: `${wishlist.length}`,
                    action: () => navigate('wishlist'),
                  },
                  {
                    icon: MapPin,
                    label: 'Default Checkout Address',
                    meta: 'Edit',
                    action: openEditProfile,
                  },
                  {
                    icon: MessageCircle,
                    label: 'WhatsApp Cloud API',
                    meta: whatsappStatus?.messagingConfigured ? 'Live' : 'Setup',
                    action: () => navigate('whatsapp'),
                  },
                  {
                    icon: Bell,
                    label: 'Notifications',
                    meta: unreadCount > 0 ? `${unreadCount} new` : '',
                    action: () => navigate('notifications'),
                  },
                  {
                    icon: Settings,
                    label: 'App Preferences',
                    meta: '',
                    action: () => showToast('Preferences up to date'),
                  },
                  {
                    icon: HelpCircle,
                    label: 'Help & Support',
                    meta: '',
                    action: () => showToast('Support: help@trxstore.my'),
                  },
                ].map((row) => {
                  const Icon = row.icon;
                  return (
                    <button
                      key={row.label}
                      type="button"
                      onClick={row.action}
                      className="w-full px-4 py-3.5 flex items-center justify-between active:bg-[#F5F5F7] transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-3 text-[14px] font-semibold text-[#1D1D1F]">
                        <Icon className="w-4.5 h-4.5 text-[#0071E3]" />
                        {row.label}
                      </span>
                      <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#86868B]">
                        {row.meta}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })}
              </div>

              <SecondaryButton onClick={() => showToast('Signed out (demo mode)')}>
                <LogOut className="w-4 h-4" />
                Sign Out
              </SecondaryButton>
            </div>
          )}

          {/* ── WHATSAPP CLOUD API HUB ── */}
          {current.route === 'whatsapp' && (
            <WhatsAppHub
              status={whatsappStatus}
              products={products.map((p) => ({
                id: p.id,
                name: p.name,
                category: p.category,
                price: p.price,
                variantCount: p.variants.length || 1,
                image: p.images[0],
              }))}
              onRefreshStatus={refreshWhatsAppStatus}
              onTestProduct={(productId) => {
                const prod = products.find((p) => p.id === productId);
                if (prod) {
                  openProductWhatsAppSheet(
                    prod,
                    prod.colors[0]?.name || '',
                    prod.sizes[0] || '',
                    1
                  );
                }
              }}
              onToast={showToast}
            />
          )}
        </main>

        {/* Bottom Navigation / Contextual Action Bar */}
        {isMainTab && (
          <BottomNavigation currentRoute={current.route} onNavigate={(r) => navigate(r)} />
        )}

        {current.route === 'product' && activeProduct && (
          <BottomAction>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  openProductWhatsAppSheet(activeProduct, selectedColor, selectedSize, detailQty)
                }
                aria-label="Send product via WhatsApp"
                className="w-[52px] h-[52px] shrink-0 rounded-[16px] bg-[#25D366]/14 border border-[#25D366]/35 text-[#169C46] flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
              >
                <MessageCircle className="w-5 h-5" />
              </button>
              <PrimaryButton onClick={() => setShowVariantSheet(true)}>
                <ShoppingBag className="w-4.5 h-4.5" />
                <span>Add to Bag ·</span>
                <PriceText amount={activeUnitPrice * detailQty} />
              </PrimaryButton>
            </div>
          </BottomAction>
        )}

        {current.route === 'cart' && cart.length > 0 && (
          <BottomAction>
            <PrimaryButton onClick={() => navigate('checkout')}>
              <span>Checkout ·</span>
              <PriceText amount={orderTotal} />
            </PrimaryButton>
          </BottomAction>
        )}

        {current.route === 'checkout' && cart.length > 0 && (
          <BottomAction>
            <PrimaryButton onClick={() => void handlePlaceOrder()} disabled={isPlacingOrder}>
              {isPlacingOrder ? (
                <>
                  <Loader2 className="w-4.5 h-4.5 animate-spin" />
                  <span>Creating Order…</span>
                </>
              ) : (
                <>
                  <Check className="w-4.5 h-4.5" />
                  <span>Place Order ·</span>
                  <PriceText amount={orderTotal} />
                </>
              )}
            </PrimaryButton>
          </BottomAction>
        )}

        {/* Variant Picker BottomSheet */}
        {showVariantSheet && activeProduct && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end">
            <button
              type="button"
              aria-label="Close variant selector"
              onClick={() => setShowVariantSheet(false)}
              className="flex-1 w-full bg-black/40 backdrop-blur-[2px] animate-backdrop cursor-pointer"
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Select Variant"
              className="relative w-full max-h-[82%] bg-white rounded-t-[28px] shadow-[0_-12px_40px_rgba(0,0,0,0.16)] flex flex-col overflow-hidden animate-sheet-up"
            >
              {/* Grab handle */}
              <div className="shrink-0 pt-2.5 pb-1 flex justify-center">
                <span className="w-10 h-1 rounded-full bg-[#D2D2D7]" />
              </div>

              {/* Header preview */}
              <div className="shrink-0 px-4 pt-2 pb-3 border-b border-[#F5F5F7] flex items-center gap-3">
                <div className="w-16 h-16 rounded-[14px] bg-white border border-[#E8E8ED] overflow-hidden shrink-0">
                  <img
                    src={activeImages[0] || activeProduct.images[0]}
                    alt={activeProduct.name}
                    className="w-full h-full object-contain p-1.5"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-[14.5px] font-bold text-[#1D1D1F] truncate">
                    {activeProduct.name}
                  </h3>
                  <div className="flex items-baseline gap-2 mt-0.5">
                    <PriceText
                      amount={activeUnitPrice}
                      className="text-[17px] font-extrabold text-[#1D1D1F]"
                    />
                    {activeOriginalPrice > activeUnitPrice && (
                      <PriceText
                        amount={activeOriginalPrice}
                        className="text-[12px] text-[#86868B]"
                        strikethrough
                      />
                    )}
                  </div>
                  <p className="text-[11.5px] text-[#6E6E73] truncate mt-0.5">
                    {[selectedColor, selectedSize].filter(Boolean).join(' · ') || 'Standard'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowVariantSheet(false)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-[#F5F5F7] flex items-center justify-center text-[#6E6E73] active:scale-90 transition-transform shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable variant options */}
              <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 space-y-5">
                {activeProduct.colors.length > 0 && (
                  <div>
                    <p className="text-[12.5px] font-bold text-[#1D1D1F] mb-2.5">
                      Color:{' '}
                      <span className="font-medium text-[#6E6E73]">
                        {selectedColor || activeProduct.colors[0].name}
                      </span>
                    </p>
                    <div className="flex flex-nowrap gap-2 overflow-x-auto no-scrollbar pb-1">
                      {activeProduct.colors.map((c) => {
                        const active = selectedColor === c.name;
                        return (
                          <button
                            key={c.name}
                            type="button"
                            onClick={() => {
                              setSelectedColor(c.name);
                              setSelectedImageIdx(0);
                            }}
                            className={`shrink-0 whitespace-nowrap flex items-center gap-2 px-3 py-2 rounded-full border text-[12.5px] font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'border-[#0071E3] bg-[#0071E3]/8 text-[#0071E3]'
                                : 'border-[#D2D2D7] text-[#1D1D1F]'
                            }`}
                          >
                            <span
                              className="w-4 h-4 rounded-full border border-black/15 shrink-0"
                              style={{ backgroundColor: c.hex }}
                            />
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeProduct.sizes.length > 0 && (
                  <div>
                    <p className="text-[12.5px] font-bold text-[#1D1D1F] mb-2.5">Option</p>
                    <div className="flex flex-nowrap gap-2 overflow-x-auto no-scrollbar pb-1">
                      {activeProduct.sizes.map((sz) => {
                        const active = selectedSize === sz;
                        return (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => {
                              setSelectedSize(sz);
                              setSelectedImageIdx(0);
                            }}
                            className={`shrink-0 whitespace-nowrap px-4 h-10 rounded-[12px] border text-[13px] font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                                : 'bg-white text-[#1D1D1F] border-[#D2D2D7]'
                            }`}
                          >
                            {sz}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[13px] font-bold text-[#1D1D1F]">Quantity</span>
                  <QuantitySelector value={detailQty} onChange={setDetailQty} />
                </div>
              </div>

              {/* Sticky confirm action */}
              <div className="shrink-0 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)] border-t border-[#F5F5F7] bg-white">
                <PrimaryButton
                  onClick={() => {
                    addToCart(activeProduct, selectedColor, selectedSize, detailQty);
                    setShowVariantSheet(false);
                    navigate('cart');
                  }}
                >
                  <ShoppingBag className="w-4.5 h-4.5" />
                  <span>Add &amp; View Bag ·</span>
                  <PriceText amount={activeUnitPrice * detailQty} />
                </PrimaryButton>
              </div>
            </div>
          </div>
        )}

        {/* Edit Profile & Default Checkout Address BottomSheet */}
        {showEditProfile && (
          <div className="absolute inset-0 z-40 flex flex-col justify-end">
            <button
              type="button"
              aria-label="Close edit profile"
              onClick={() => setShowEditProfile(false)}
              className="flex-1 w-full bg-black/40 backdrop-blur-[2px] animate-backdrop cursor-pointer"
            />
            <form
              onSubmit={handleSaveProfile}
              role="dialog"
              aria-modal="true"
              aria-label="Edit Profile"
              className="relative w-full max-h-[86%] bg-white rounded-t-[28px] shadow-[0_-12px_40px_rgba(0,0,0,0.16)] flex flex-col overflow-hidden animate-sheet-up"
            >
              <div className="shrink-0 pt-2.5 pb-1 flex justify-center">
                <span className="w-10 h-1 rounded-full bg-[#D2D2D7]" />
              </div>

              <div className="shrink-0 px-4 pt-1.5 pb-3 border-b border-[#F5F5F7] flex items-center justify-between">
                <div>
                  <h3 className="text-[16px] font-extrabold text-[#1D1D1F]">Edit Profile</h3>
                  <p className="text-[11.5px] text-[#6E6E73]">
                    Saved locally &amp; used as default at checkout
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEditProfile(false)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-[#F5F5F7] flex items-center justify-center text-[#6E6E73] active:scale-90 transition-transform cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 space-y-3.5">
                <div>
                  <label className="block text-[12px] font-bold text-[#1D1D1F] mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={profileDraft.name}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Your full name"
                    className="w-full h-11 px-3.5 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[14px] text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#1D1D1F] mb-1.5">
                    Email
                  </label>
                  <input
                    type="email"
                    value={profileDraft.email}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, email: e.target.value }))}
                    placeholder="you@example.com"
                    className="w-full h-11 px-3.5 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[14px] text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#1D1D1F] mb-1.5">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    value={profileDraft.phone}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, phone: e.target.value }))}
                    placeholder="+60 12-345 6789"
                    className="w-full h-11 px-3.5 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[14px] text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#1D1D1F] mb-1.5">
                    Street Address
                  </label>
                  <input
                    type="text"
                    value={profileDraft.street}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, street: e.target.value }))}
                    placeholder="Street, building, suite"
                    className="w-full h-11 px-3.5 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[14px] text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#1D1D1F] mb-1.5">
                    City &amp; Postcode
                  </label>
                  <input
                    type="text"
                    value={profileDraft.city}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, city: e.target.value }))}
                    placeholder="Kuala Lumpur, 55100"
                    className="w-full h-11 px-3.5 rounded-[12px] bg-[#F5F5F7] border border-[#D2D2D7]/70 text-[14px] text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] transition-colors"
                  />
                </div>
              </div>

              <div className="shrink-0 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)] border-t border-[#F5F5F7] bg-white">
                <PrimaryButton type="submit">
                  <Check className="w-4.5 h-4.5" />
                  Save Profile
                </PrimaryButton>
              </div>
            </form>
          </div>
        )}

        {/* WhatsApp Checkout Deep Link Sheet (Steps 2-4) */}
        {checkoutDeepLinkOrder && (
          <div className="absolute inset-0 z-50 flex flex-col justify-end">
            <button
              type="button"
              aria-label="Close WhatsApp checkout sheet"
              onClick={() => setCheckoutDeepLinkOrder(null)}
              className="flex-1 w-full bg-black/45 backdrop-blur-[2px] animate-backdrop cursor-pointer"
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Confirm Order via WhatsApp"
              className="relative w-full bg-white rounded-t-[28px] shadow-[0_-12px_40px_rgba(0,0,0,0.18)] px-5 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] space-y-4 animate-sheet-up"
            >
              <div className="flex justify-center">
                <span className="w-10 h-1 rounded-full bg-[#D2D2D7]" />
              </div>

              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-11 h-11 rounded-[14px] bg-[#25D366]/14 text-[#169C46] flex items-center justify-center shrink-0">
                    <MessageCircle className="w-5.5 h-5.5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-[17px] font-extrabold text-[#1D1D1F] tracking-[-0.02em]">
                      Continue on WhatsApp
                    </h3>
                    <p className="text-[12.5px] text-[#6E6E73]">
                      Order <strong className="text-[#1D1D1F]">#{checkoutDeepLinkOrder.id}</strong>{' '}
                      · <PriceText amount={checkoutDeepLinkOrder.total} className="font-bold text-[#1D1D1F]" />
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCheckoutDeepLinkOrder(null)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-[#F5F5F7] flex items-center justify-center text-[#6E6E73] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 rounded-[16px] bg-[#F5F5F7] space-y-2 text-[12px] text-[#1D1D1F]">
                <p className="font-bold text-[#1D1D1F]">Next steps:</p>
                <p className="text-[#6E6E73]">
                  1. Tap <strong className="text-[#1D1D1F]">Open WhatsApp</strong> below.
                </p>
                <p className="text-[#6E6E73]">
                  2. Send the pre-filled message containing{' '}
                  <strong className="text-[#1D1D1F] font-mono">{checkoutDeepLinkOrder.id}</strong>.
                </p>
                <p className="text-[#6E6E73]">
                  3. Review your order summary and tap <strong className="text-[#1D1D1F]">Confirm</strong> or{' '}
                  <strong className="text-[#1D1D1F]">Cancel</strong> inside WhatsApp.
                </p>
              </div>

              <div className="space-y-2">
                {isSafeWaMeUrl(checkoutDeepLinkOrder.deepLinkUrl) ? (
                  <a
                    href={checkoutDeepLinkOrder.deepLinkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[52px] rounded-[16px] bg-[#169C46] text-white font-semibold text-[15px] flex items-center justify-center gap-2 active:scale-[0.985] transition-transform"
                  >
                    <MessageCircle className="w-4.5 h-4.5" />
                    <span>Open WhatsApp &amp; Send Order</span>
                    <ExternalLink className="w-4 h-4" />
                  </a>
                ) : (
                  <div className="p-3 rounded-[14px] bg-[#FF3B30]/10 text-[#FF3B30] text-[12px] font-medium">
                    Store WhatsApp number is not configured yet. Configure{' '}
                    <span className="font-mono">WHATSAPP_BUSINESS_PHONE</span> in Supabase Secrets.
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const msg =
                        checkoutDeepLinkOrder.prefilledMessage ||
                        `Hi TRX Online Store, I would like to review and confirm my order ${checkoutDeepLinkOrder.id}.`;
                      void navigator.clipboard
                        .writeText(msg)
                        .then(() => showToast('Order message copied'))
                        .catch(() => showToast('Unable to copy message'));
                    }}
                    className="h-11 rounded-[14px] bg-[#F5F5F7] border border-[#D2D2D7]/80 text-[13px] font-semibold text-[#1D1D1F] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Message
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckoutDeepLinkOrder(null)}
                    className="h-11 rounded-[14px] bg-white border border-[#D2D2D7] text-[13px] font-semibold text-[#1D1D1F] flex items-center justify-center cursor-pointer"
                  >
                    View My Orders
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* WhatsApp Cloud API Sheet */}
        <WhatsAppSheet
          open={waSheetPayload !== null}
          payload={waSheetPayload}
          defaultPhone={profile.phone}
          status={whatsappStatus}
          onClose={() => setWaSheetPayload(null)}
          onToast={showToast}
          onSent={(res) => {
            if (waSheetPayload?.mode === 'order' && res.ok) {
              setOrders((prev) =>
                prev.map((o) =>
                  o.id === waSheetPayload.orderId
                    ? { ...o, whatsappStatus: 'sent', whatsappMessageId: res.messageId }
                    : o
                )
              );
            }
          }}
        />

        {/* Toast Notification */}
        {toast && (
          <div className="absolute bottom-24 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full bg-[#1D1D1F] text-white text-[12.5px] font-semibold shadow-lg whitespace-nowrap z-50 animate-pop">
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}
