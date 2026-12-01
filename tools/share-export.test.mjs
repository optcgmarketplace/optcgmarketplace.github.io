import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = name => fs.readFileSync(new URL(`../src/views/${name}.js`, import.meta.url), 'utf8');

// Browser-only APIs are faked; the complete real renderer runs in the VM.
async function snapshot(count, { failInk = false, failImage = false, title = 'NORIND LISTINGS' } = {}) {
  const ops = [], stack = [], requests = [];
  const state = { globalAlpha: 1, font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000', clipRegion: null };
  const g = new Proxy(state, { get(target, key) {
    if (key in target) return target[key];
    if (key === 'measureText') return text => ({ width: String(text).length * parseFloat(target.font.match(/([\d.]+)px/)?.[1] || 10) * 0.6 });
    return (...args) => {
      ops.push({ method: key, args, ...target });
      if (key === 'save') stack.push({ ...target });
      if (key === 'restore') { for (const k of Object.keys(target)) delete target[k]; Object.assign(target, stack.pop()); }
      if (key === 'beginPath') target.pendingRect = null;
      if (key === 'rect') target.pendingRect = args;
      if (key === 'clip') target.clipRegion = target.pendingRect;
      if (failInk && target.globalAlpha < 1 && key === 'stroke') throw new Error('ink failure');
    };
  }});
  const cv = { getContext: () => g, toBlob(cb, type, quality) { ops.push({ method: 'toBlob', type, quality }); cb({ type }); } };
  const ctx = {
    document: { createElement: () => cv, fonts: { add() {} } },
    fetch: async url => { requests.push(url); return { text: async () => '' }; },
    setTimeout: fn => { fn(); },
    Image: class { set src(value) { this.url = value; failImage ? this.onerror() : this.onload(); } },
  };
  vm.createContext(ctx);
  vm.runInContext(source('shared').replace(/^import .*;\r?\n/gm, '').replace(/\bexport /g, '') + '\nthis.snapshotImage = snapshotImage;', ctx);
  let error;
  try { await ctx.snapshotImage(title, 'Buy now · Norind · filtered', Array.from({ length: count }, () => ({ url: 'https://cards.invalid/200_280/card.jpg', qty: '×3', price: 'BND 0.50' }))); } catch (e) { error = e; }
  return { ops, stack, state, cv, requests, error };
}

function sliceBetween(name, start, end) {
  const s = source(name), a = s.indexOf(start), b = s.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `share builder boundaries exist in ${name}`);
  return s.slice(a, b);
}
const listing = { id: 'a', card_ref: 'OP01-001', card_code: 'OP01-001', card_name: 'Card', price: 0.5, _ids: ['a', 'b', 'c'] };
function marketShare(type, seller = true) {
  const ctx = { type, sel: new Set(seller ? ['seller'] : []), sellers: new Map([['seller', { name: 'Norind' }]]), location: { origin: 'https://market.invalid', pathname: '/' }, bnd: n => 'BND ' + n.toFixed(2), listingPrice: l => l.price, activeCount: () => 1, mf: {}, cat: { byRef: new Map() } };
  vm.createContext(ctx);
  vm.runInContext(sliceBetween('explore', '  const buildShare =', '  const openShare =') + '\nthis.build = buildShare;', ctx);
  return ctx.build([{ ...listing, catalog_image: 'card.jpg' }]);
}
test('buy-now Marketplace export uses the exact CTA with seller retained in subtitle', () => {
  for (const seller of [false, true]) {
    const r = marketShare('buy_now', seller);
    assert.equal(r.ttl, 'BUY NOW AT MARKETPLACE');
    assert.equal(r.sub, seller ? 'Buy now · Norind · filtered' : 'Buy now · filtered');
    assert.equal(r.pics[0].qty, '×3'); assert.equal(r.pics[0].price, 'BND 0.50');
  }
  for (const seller of [false, true]) {
    const r = marketShare('auction', seller);
    assert.ok(!r.ttl.includes('BUY NOW'));
    assert.ok(r.sub.startsWith('Auctions'));
  }
});

test('My listings export uses the CTA and keeps seller identity in its subtitle', async () => {
  for (const name of ['Norind', undefined]) {
    let choice;
    const button = {};
    const ctx = { $app: { querySelector: () => button }, location: { origin: 'https://market.invalid', pathname: '/' }, uid: 'seller', state: { me: { display_name: name }, cat: { byRef: new Map() } }, boxes: () => [{ checked: true, dataset: { sel: 'a,b,c' } }], LST: new Map([['a', { ...listing, catalog_image: 'card.jpg' }]]), shareChoice: value => { choice = value; } };
    vm.createContext(ctx);
    vm.runInContext(sliceBetween('orders', "      $app.querySelector('#unshare').onclick", "      $app.querySelector('#unpick').onclick"), ctx);
    button.onclick();
    for (const kind of ['all', 'selected']) {
      const r = await choice.build(kind);
      assert.equal(r.ttl, 'BUY NOW AT MARKETPLACE');
      assert.equal(r.sub, `${name || 'My'} · 1 card for sale`);
      assert.equal(r.pics[0].qty, '×3'); assert.equal(r.pics[0].price, 'BND 0.50');
      assert.equal(r.link, 'https://market.invalid/#/user/seller');
    }
  }
});

test('manga state is restored even if a drawing operation throws', async () => {
  const r = await snapshot(1, { failInk: true });
  assert.equal(r.error?.message, 'ink failure');
  assert.equal(r.stack.length, 0);
  assert.equal(r.state.globalAlpha, 1);
  assert.equal(r.state.clipRegion, null);
});

test('existing card geometry and failed-image labels remain intact', async () => {
  for (const [count, width, height, x] of [[1, 1100, 701, 173], [96, 2906, 3525, 48]]) {
    const r = await snapshot(count);
    assert.equal(r.cv.width, width); assert.equal(r.cv.height, height);
    assert.deepEqual(r.ops.find(o => o.method === 'drawImage').args.slice(1), [x, 264, 240, 336]);
  }
  const failed = await snapshot(1, { failImage: true });
  assert.ifError(failed.error);
  assert.ok(!failed.ops.some(o => o.method === 'drawImage'));
  assert.ok(failed.ops.some(o => o.method === 'fillText' && o.args[0] === 'BND 0.50'));
});

test('Collection keeps its inventory identity, not the buy-now CTA', async () => {
  let choice;
  const button = {};
  const ctx = { $: () => button, state: { me: { display_name: 'Norind' } }, sb: { rpc: async () => ({ data: 'token' }) }, shareUrl: t => '#/shared/' + t, sel: new Set(['OP01-001']), invStats: () => ({ rows: [{ c: { ref: 'OP01-001', code: 'OP01-001' }, q: 3 }] }), catImg: () => 'card.jpg', shareChoice: value => { choice = value; return { el: { querySelector: () => ({}) } }; } };
  vm.createContext(ctx);
  vm.runInContext(sliceBetween('inventory', "    $('#share').onclick", "    $('#vm').onclick"), ctx);
  button.onclick();
  for (const kind of ['all', 'selected']) {
    const r = await choice.build(kind);
    assert.equal(r.ttl, 'Norind Inventory');
    assert.equal(r.sub, '1 unique · 3 cards');
    assert.equal(r.pics[0].price, undefined);
  }
});

test('CTA font fits proportionately without horizontal maxWidth squashing on a one-card export', async () => {
  for (const count of [1, 96]) {
    const r = await snapshot(count, { title: 'BUY NOW AT MARKETPLACE' });
    const title = r.ops.find(o => o.method === 'fillText' && o.args[0] === 'BUY NOW AT MARKETPLACE');
    const fs = Number(title.font.match(/([\d.]+)px/)[1]);
    assert.ok(fs >= 28, 'CTA remains readable');
    assert.ok(title.args[0].length * fs * 0.6 <= title.args[3], 'natural glyph width fits the title region');
  }
});

test('manga ink stays faint, clipped to the card region, behind opaque cards, and constant-cost', async () => {
  let inkCount;
  for (const count of [1, 96, 1000, 1001]) {
    const r = await snapshot(count);
    assert.ifError(r.error);
    const ink = r.ops.filter(o => o.globalAlpha < 1);
    assert.ok(ink.length > 0, 'export needs procedural manga ink');
    const marks = ink.filter(o => ['stroke', 'fill'].includes(o.method));
    assert.ok(marks.some(o => o.method === 'stroke'), 'comic panel / speed-line strokes');
    assert.ok(marks.some(o => o.method === 'fill'), 'halftone dots');
    for (const o of marks) {
      assert.ok(o.globalAlpha >= 0.055 && o.globalAlpha <= 0.07);
      assert.ok(o.clipRegion, 'ink must be clipped');
      assert.ok(o.clipRegion[1] >= 190, 'header remains clear');
      assert.ok(o.clipRegion[1] + o.clipRegion[3] <= r.cv.height - 70, 'footer remains clear');
    }
    if (inkCount === undefined) inkCount = ink.length;
    assert.equal(ink.length, inkCount, 'ink work cannot grow with card count / canvas height');
    assert.ok(ink.length < 2500, 'bounded lightweight path work');
    const firstImage = r.ops.findIndex(o => o.method === 'drawImage');
    assert.ok(r.ops.lastIndexOf(ink.at(-1)) < firstImage);
    const images = r.ops.filter(o => o.method === 'drawImage');
    assert.equal(images.length, Math.min(count, 1000));
    for (const o of images) { assert.equal(o.globalAlpha, 1); assert.equal(o.clipRegion?.[1] === 216, false); }
    const labels = r.ops.filter(o => o.method === 'fillText');
    assert.ok(labels.some(o => o.args[0] === '×3' && o.globalAlpha === 1));
    assert.ok(labels.some(o => o.args[0] === 'BND 0.50' && o.globalAlpha === 1));
    assert.ok(labels.some(o => o.args[0] === String(count)));
    assert.deepEqual(r.ops.at(-1), { method: 'toBlob', type: 'image/jpeg', quality: 0.92 });
    assert.equal(r.stack.length, 0);
    assert.ok(r.requests.every(url => url.startsWith('https://fonts.googleapis.com/')), 'no background requests');
  }
});
