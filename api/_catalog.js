const parsePrice = (raw) => {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[^\\d.,]/g, '').trim();
  if (!cleaned) return null;
  const comma = cleaned.lastIndexOf(',');
  const dot = cleaned.lastIndexOf('.');
  let normalized = cleaned;
  if (comma > -1 && dot > -1) {
    normalized = comma > dot
      ? cleaned.replace(/\\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (comma > -1) {
    normalized = cleaned.length - comma - 1 === 2
      ? cleaned.replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (dot > -1 && cleaned.length - dot - 1 === 3) {
    normalized = cleaned.replace(/\\./g, '');
  }
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) && value > 0 ? value : null;
};

const safeUrl = (value) => {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
};

const groupKeyFor = (row) => {
  const link = safeUrl(row.link);
  if (link) {
    const slug = new URL(link).pathname.split('/').filter(Boolean).pop();
    if (slug) return slug.toLowerCase();
  }
  return String(row.item_group_id || row.id || 'product');
};

const normalizeImages = (value) => {
  if (Array.isArray(value)) return value.map(safeUrl).filter(Boolean);
  if (typeof value === 'string') return value.split(',').map((item) => safeUrl(item.trim())).filter(Boolean);
  return [];
};

export const groupCatalogRows = (rows) => {
  const groups = new Map();
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const key = groupKeyFor(row);
    let product = groups.get(key);
    if (!product) {
      product = {
        item_group_id: key,
        title: String(row.title || row.name || key),
        description: row.description || '',
        availability: row.availability || 'in stock',
        condition: row.condition || 'new',
        link: safeUrl(row.link) || '',
        brand: row.brand || 'Apple',
        product_type: row.product_type || '',
        google_product_category: row.google_product_category || null,
        fb_product_category: row.fb_product_category || null,
        custom_label_0: row.custom_label_0 || null,
        variants: [],
      };
      groups.set(key, product);
    }
    const variants = Array.isArray(row.variants) ? row.variants : [row];
    for (const variant of variants) {
      const id = variant?.id || variant?.retailer_id;
      if (!id || seen.has(String(id))) continue;
      seen.add(String(id));
      product.variants.push({
        id: String(id),
        meta_product_id: variant.meta_product_id || null,
        color: variant.color || null,
        image_link: safeUrl(variant.image_link),
        additional_image_link: normalizeImages(variant.additional_image_link ?? variant.additional_image_links),
        size: variant.size || null,
        price: parsePrice(variant.price),
        sale_price: parsePrice(variant.sale_price),
        sale_price_effective_date: variant.sale_price_effective_date || null,
        quantity_to_sell_on_facebook: Number.isFinite(variant.quantity_to_sell_on_facebook)
          ? variant.quantity_to_sell_on_facebook : null,
        availability: variant.availability || row.availability || 'in stock',
      });
    }
  }
  return [...groups.values()].filter((product) => product.variants.length > 0);
};
