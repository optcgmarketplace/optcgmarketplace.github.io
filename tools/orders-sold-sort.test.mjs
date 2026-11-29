import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../src/views/orders.js', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace('export async function viewOrders', 'async function viewOrders');

const sale = (id, sold_at, created_at, overrides = {}) => ({
  id, sold_at, created_at, seller_id: 'test-seller', status: 'sold',
  type: 'buy_now', price: 1, card_code: 'TEST-001', card_name: 'Test card', ...overrides,
});

async function renderSold(rows) {
  const body = { querySelector: (selector) => selector === '#sq' ? {} : null, querySelectorAll: () => [] };
  const app = {
    querySelector: (selector) => selector === '#body' ? body : selector === '#unl' ? null : {},
    querySelectorAll: () => [],
  };
  const sb = {
    from(table) {
      assert.equal(table, 'listings');
      const filters = [], sort = [];
      let limit;
      return {
        select() { return this; },
        eq(key, value) { filters.push((row) => row[key] === value); return this; },
        order(key, options = {}) { sort.push([key, options]); return this; },
        limit(count) { limit = count; return this; },
        then(resolve) {
          const data = rows.filter((row) => filters.every((accept) => accept(row))).sort((a, b) => {
            for (const [key, { ascending = true, nullsFirst = !ascending }] of sort) {
              const x = a[key], y = b[key];
              if (x === y) continue;
              if (x == null) return nullsFirst ? -1 : 1;
              if (y == null) return nullsFirst ? 1 : -1;
              return (x < y ? -1 : 1) * (ascending ? 1 : -1);
            }
            return 0;
          }).slice(0, limit);
          resolve({ data });
        },
      };
    },
  };
  const price = (row) => row.price;
  const groups = [];
  const viewOrders = runInNewContext(`${source}\nviewOrders`, {
    sb, state: { user: { id: 'test-seller' }, cat: { byRef: new Map() } },
    sessionStorage: { getItem: (key) => key === 'otab' ? 'sold' : null },
    localStorage: { getItem: () => null },
    loadCatalog: async () => {}, fetchAll: async () => [], rpc: async () => [],
    esc: (value) => String(value ?? ''), bnd: String, guard: (fn) => fn,
    listingPrice: price, finalPrice: price, priceDiff: () => null,
    listingImg: () => '', cleanName: (name) => name, condSfx: () => '',
    receiptData: (row) => row,
    receiptDataMany: (items) => { groups.push(Array.from(items, (row) => row.id)); return { total: items.length }; },
    cardFilter: () => ({ on: () => false, label: () => 'Filters', ensure: async () => {} }),
  });
  await viewOrders(app);
  return { ids: [...body.innerHTML.matchAll(/class="order" data-id="([^"]+)"/g)].map((match) => match[1]), groups };
}

test('seller Sold history orders by sale time, creation time, then ID, with undated sales last', async () => {
  const recent = '2026-11-29T08:00:00Z', prior = '2026-11-28T08:00:00Z';
  const { ids } = await renderSold([
    sale('legacy-newer', null, '2026-11-29T07:00:00Z'),
    sale('older-sale', prior, '2026-11-28T07:00:00Z'),
    sale('tie-b', recent, '2026-11-01T00:00:00Z'),
    sale('tie-a', recent, '2026-11-01T00:00:00Z'),
    sale('created-later', recent, '2026-11-02T00:00:00Z'),
    sale('legacy-older', null, '2026-11-26T00:00:00Z'),
  ]);
  assert.deepEqual(ids, ['created-later', 'tie-a', 'tie-b', 'older-sale', 'legacy-newer', 'legacy-older']);
});

test('seller Sold history keeps the newest 200 sales even when the newest sale was listed first', async () => {
  const rows = Array.from({ length: 200 }, (_, i) => sale(`older-${i}`, '2026-11-28T08:00:00Z', '2026-11-27T00:00:00Z'));
  rows.push(sale('latest-sale', '2026-11-29T08:00:00Z', '2026-10-01T00:00:00Z'));
  const { ids } = await renderSold(rows);
  assert.equal(ids.length, 200);
  assert.equal(ids[0], 'latest-sale');
});

test('sales to one buyer still group only on the same Brunei calendar day', async () => {
  const created = '2026-11-01T00:00:00Z';
  const { groups } = await renderSold([
    sale('previous-day', '2026-11-28T15:59:00Z', created, { buyer_id: 'buyer-a' }),
    sale('same-day-early', '2026-11-28T16:01:00Z', created, { buyer_id: 'buyer-a' }),
    sale('same-day-late', '2026-11-29T08:00:00Z', created, { buyer_id: 'buyer-a' }),
    sale('other-buyer', '2026-11-29T07:00:00Z', created, { buyer_id: 'buyer-b' }),
  ]);
  assert.deepEqual(groups.map((ids) => ids.toSorted()), [['same-day-early', 'same-day-late']]);
});
