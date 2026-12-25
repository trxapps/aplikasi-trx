import test from 'node:test';
import assert from 'node:assert/strict';
import { groupCatalogRows } from '../server/catalog.js';

test('groups variants by product URL and preserves the storefront product contract', () => {
  const products = groupCatalogRows([
    {
      id: 'sku-blue', item_group_id: 'group-1', title: 'iPhone', link: 'https://store.example/products/iphone',
      variants: [{ id: 'sku-blue', color: 'Blue', price: 'MYR 4,999.00', image_link: 'https://cdn.example/blue.jpg' }],
    },
    {
      id: 'sku-black', item_group_id: 'group-1', title: 'iPhone', link: 'https://store.example/products/iphone',
      variants: [{ id: 'sku-black', color: 'Black', price: 'MYR4.799,00', sale_price: 'MYR4.599,00' }],
    },
  ]);

  assert.equal(products.length, 1);
  assert.equal(products[0].item_group_id, 'iphone');
  assert.equal(products[0].title, 'iPhone');
  assert.equal(products[0].variants.length, 2);
  assert.equal(products[0].variants[0].price, 4999);
  assert.equal(products[0].variants[1].price, 4799);
  assert.equal(products[0].variants[1].sale_price, 4599);
});

test('ignores duplicate variants and unsafe image URLs', () => {
  const products = groupCatalogRows([
    { id: 'same', item_group_id: 'g', title: 'Product', image_link: 'javascript:alert(1)', price: 10 },
    { id: 'same', item_group_id: 'g', title: 'Product', image_link: 'https://cdn.example/ok.jpg', price: 10 },
  ]);
  assert.equal(products.length, 1);
  assert.equal(products[0].variants.length, 1);
  assert.equal(products[0].variants[0].image_link, null);
});

test('returns no products for malformed or empty rows', () => {
  assert.deepEqual(groupCatalogRows([null, {}, { title: 'missing sku' }]), []);
});

process.env.TRX_PRODUCTS_API_URL = 'https://catalog.example/products';
const { default: productsHandler } = await import('../api/products.js');

test('GET /api/products returns grouped catalog data without upstream pagination tokens', async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    requestedUrls.push(url);
    const page = url.searchParams.get('after');
    return {
      ok: true,
      async json() {
        return page
          ? { data: [{ id: 'sku-2', item_group_id: 'g', title: 'iPhone', link: 'https://store.example/iphone', price: 'MYR 2,000.00' }] }
          : {
              source: 'meta_catalog_api',
              catalog_id: 'catalog-1',
              graph_api_version: 'vXX.X',
              data: [{ id: 'sku-1', item_group_id: 'g', title: 'iPhone', link: 'https://store.example/iphone', price: 'MYR 1,000.00' }],
              pagination: { has_more: true, cursors: { after: 'private-cursor' }, next: 'https://upstream.example/?access_token=secret' },
            };
      },
    };
  };

  const response = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  try {
    await productsHandler({ method: 'GET', query: { refresh: '1' } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.data.length, 1);
    assert.equal(response.body.data[0].variants.length, 2);
    assert.equal(response.body.pagination.total_variants, 2);
    assert.equal('next' in response.body, false);
    assert.equal(requestedUrls.length, 2);
    assert.equal(requestedUrls[1].searchParams.get('after'), 'private-cursor');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects non-GET requests to the products endpoint', async () => {
  const response = {
    statusCode: 200,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await productsHandler({ method: 'POST', query: {} }, response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.Allow, 'GET');
});
