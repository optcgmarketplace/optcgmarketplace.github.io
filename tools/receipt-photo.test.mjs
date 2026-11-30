import assert from 'node:assert/strict';
import test from 'node:test';
import { receiptData, receiptDataMany, receiptPdf, receiptPdfMany } from '../src/receipt.js';

const row = (n) => ({ id: `${n}abcd`, type: 'buy_now', price: 12, card_code: 'OP18-001', card_name: 'Test Card', condition: 'NM', sold_at: '2026-11-29T13:50:00Z', photos: ['https://example.test/seller.jpg'], catalog_image: 'https://example.test/card.jpg' });
// JPEG marker bytes are sufficient to test the binary PDF writer; a real JPEG is used in the visual smoke test.
const photo = { width: 120, height: 168, jpeg: '\xff\xd8\x00\x80\xff\xd9' };
const asLatin1 = async (blob) => Buffer.from(await (await blob).arrayBuffer()).toString('latin1');

function verifyXref(pdf) {
  const offset = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(offset, offset + 4), 'xref');
  const entries = pdf.slice(offset).split('\n').slice(3, -1).filter((s) => / n $/.test(s));
  entries.forEach((line, i) => {
    const start = Number(line.slice(0, 10));
    assert.ok(pdf.slice(start).startsWith(`${i + 1} 0 obj\n`));
  });
}

test('single receipt embeds the card JPEG and keeps sale text', async () => {
  const pdf = await asLatin1(receiptPdf(receiptData(row(1)), photo));
  assert.match(pdf, /\/Subtype \/Image \/Width 120 \/Height 168/);
  assert.match(pdf, /\/Filter \/DCTDecode \/Length 6 >>/);
  assert.ok(pdf.includes(photo.jpeg));
  assert.match(pdf, /\/Im1 Do/);
  assert.match(pdf, /\(BND 12\.00\)/);
  verifyXref(pdf);
});

test('grouped receipt embeds every available photo across pages', async () => {
  const items = Array.from({ length: 18 }, (_, i) => receiptData(row(i + 1)));
  const pdf = await asLatin1(receiptPdfMany(receiptDataMany(items), items.map((_, i) => i === 1 ? null : photo)));
  assert.equal([...pdf.matchAll(/\/Im\d+ Do/g)].length, 17);
  assert.match(pdf, /\/Count [2-9]\b/);
  assert.match(pdf, /\(BND 216\.00\)/);
  verifyXref(pdf);
});

test('receipt without an image remains a one-page PDF', async () => {
  const pdf = await asLatin1(receiptPdf(receiptData(row(1))));
  assert.match(pdf, /\/Count 1\b/);
  assert.doesNotMatch(pdf, /\/Subtype \/Image/);
});

test('receipt photo candidates prefer the seller photo, then catalogue art', () => {
  assert.deepEqual(receiptData(row(1)).photoUrls, ['https://example.test/seller.jpg', 'https://example.test/card.jpg']);
});

test('group receipt number keeps the newest-listing anchor regardless of display order', () => {
  const a = receiptData({ ...row(1), created_at: '2026-11-27T13:00:00Z' });
  const b = receiptData({ ...row(2), created_at: '2026-11-28T13:00:00Z' });
  assert.equal(receiptDataMany([a, b]).no, `${b.no}-x2`);
  assert.equal(receiptDataMany([b, a]).no, `${b.no}-x2`);
});