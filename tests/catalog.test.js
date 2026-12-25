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
