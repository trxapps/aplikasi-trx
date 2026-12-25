import { groupCatalogRows } from '../server/catalog.js';

const PRODUCTS_API_URL = process.env.TRX_PRODUCTS_API_URL
  || 'https://axednjikcambzbkxyqpp.supabase.co/functions/v1/get-meta-catalog-products';
const CACHE_TTL_MS = 60_000;
const API_TIMEOUT_MS = 12_000;
let cache = null;

async function loadCatalog(forceRefresh = false) {
  if (!forceRefresh && cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.payload;
  }

  const rows = [];
  let after = null;
  let source = 'meta_catalog_api';
  let catalogId = null;
  let graphApiVersion = null;

  for (let page = 0; page < 15; page += 1) {
    const url = new URL(PRODUCTS_API_URL);
    url.searchParams.set('limit', '100');
    if (after) url.searchParams.set('after', after);
    const response = await fetch(url, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    if (!response.ok) {
      throw new Error(`Product catalog service returned HTTP ${response.status}`);
    }
    const json = await response.json();
    if (!json || typeof json !== 'object' || !Array.isArray(json.data)) {
      throw new Error('Product catalog service returned an invalid response.');
    }
    source = json.source || source;
    catalogId = json.catalog_id || catalogId;
    graphApiVersion = json.graph_api_version || graphApiVersion;
    rows.push(...json.data);

    const next = json.pagination?.cursors?.after || null;
    if (!json.pagination?.has_more || !next || next === after) break;
    after = next;
  }

  const products = groupCatalogRows(rows);
  const payload = {
    success: true,
    source,
    catalog_id: catalogId,
    graph_api_version: graphApiVersion,
    data: products,
    pagination: {
      total_products: products.length,
      total_variants: products.reduce((sum, product) => sum + product.variants.length, 0),
      has_more: false,
    },
  };
  cache = { fetchedAt: Date.now(), payload };
  return payload;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ success: false, message: 'Method not allowed.' });
  }
  try {
    const payload = await loadCatalog(req.query?.refresh === '1');
    return res.status(200).json(payload);
  } catch (error) {
    return res.status(502).json({
      success: false,
      message: error instanceof Error ? error.message : 'Unable to fetch product catalog.',
    });
  }
}
