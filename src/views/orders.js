import { sb, state, esc, bnd, toast, guard, rpc, loadCatalog, listingImg, listingPrice, timerHtml, needLogin, bindLogin, confirmSheet, sheet, rateSheet, condSfx, itemKey } from '../lib.js';
import { cardFilter } from './exploreSets.js';
import { shareChoice } from './shared.js';
import { fetchAll, catImg } from '../lib.js';
import { waUrl, receiptData, msgInformSeller, msgInformSellerMany, msgMeetBuyerMany, listPrice, msgInformBuyer, cleanName, receiptDataMany, msgInformBuyerMany, downloadReceiptMany, downloadReceipt, priceDiff, finalPrice, fmtDelta, reportModel, reportCsv, reportPdf, downloadBlob, downloadText } from '../receipt.js';
import { soldSheet } from '../sold.js';

// One Sold / Release / Release + strike action for every held card of one buyer.
// Resolves the chosen cards [{l, price}] (price null = listing price) or null if cancelled.
function groupSheet(kind, arr) {
  return new Promise((res) => {
    const T = {
      sold: ['Mark cards as sold?', 'Confirm you have met the buyer and been paid for the ticked cards. This completes the deals and takes one copy of each off your inventory if you track it.', 'Sold', 'ok'],
      release: ['Release cards?', 'The ticked cards go back on the Marketplace. The buyer gets no strike.', 'Release', 'sec'],
      cancelres: ['Cancel reservations?', 'The ticked cards go back on the Marketplace for other buyers.', 'Cancel reservation', 'sec'],
      noshow: ['Release + strike buyer?', 'The ticked cards go back on the Marketplace. The buyer gets ONE strike for not completing the deal, however many cards you release. At 3 strikes they are blocked.', 'Release + strike', 'bad'],
    }[kind];
    const rows = arr.map((l, i) => {
      const lp = listPrice(l), pr = kind === 'sold' && l.type === 'buy_now';
      return `<div class="row tight" style="margin:.35rem 0;align-items:center"><label style="flex:1;display:flex;gap:.4rem;align-items:center"><input type="checkbox" data-i="${i}" checked><span>${esc(l.card_code)} ${esc(l.card_name || '')} · ${esc(l.condition)} · ${bnd(lp)}</span></label>${pr ? `<input type="number" inputmode="decimal" step="0.01" min="0.01" data-p="${i}" placeholder="${esc(lp.toFixed(2))}" style="width:5.5rem">` : ''}</div>`;
    }).join('');
    const s = sheet(`<h2>${T[0]}</h2><p>${T[1]}</p>${kind === 'sold' ? '<p class="muted">Agreed price per card (BND) is optional: leave it empty to use the listing price.</p>' : ''}${rows}
      <div class="notice err" id="gs-err" style="display:none"></div>
      <div class="row tight"><button class="btn ${T[3]}" id="gs-ok">${T[2]}</button><button class="btn sec" id="gs-no">Cancel</button></div>`, { onClose: () => res(null) });
    const err = s.el.querySelector('#gs-err');
    s.el.querySelector('#gs-ok').onclick = () => {
      const out = [];
      for (const cb of s.el.querySelectorAll('input[data-i]')) {
        if (!cb.checked) continue;
        const i = Number(cb.dataset.i), pin = s.el.querySelector(`input[data-p="${i}"]`), v = (pin?.value || '').trim();
        let price = null;
        if (v !== '') { price = Math.round(Number(v) * 100) / 100; if (!(price > 0 && price <= 99999999)) { err.textContent = 'Enter an agreed price above 0, or leave it empty.'; err.style.display = ''; return; } }
        out.push({ l: arr[i], price });
      }
      if (!out.length) { err.textContent = 'Tick at least one card.'; err.style.display = ''; return; }
      res(out); s.close();
    };
    s.el.querySelector('#gs-no').onclick = () => s.close();
  });
}

const stChip = (l, uid, role) => {
  const m = {
    active: l.type !== 'auction' ? ['Active', ''] : role === 'sell' ? [l.bid_count ? 'Active · bids' : 'Active', ''] : (l.current_bidder === uid ? ['Leading', 'ok'] : ['Outbid', 'bad']),
    reserved: ['Reserved: settle on WhatsApp', 'warn'], sold: ['Sold', 'ok'], ended: ['Ended', ''], cancelled: ['Cancelled', ''],
  };
  const [t, c] = m[l.status] || [l.status, ''];
  return `<span class="chip ${c}">${esc(t)}</span>`;
};

async function contactOf(l) {
  try { return (await rpc('get_contact', { p_listing: l.id }))?.[0] || null; } catch { return null; }
}

// Only display the buyer contact already authorised for this seller's deal.
function buyerContactLine(ct, message) {
  const number = String(ct?.whatsapp || '').trim();
  if (!number) return '';
  const label = number.startsWith('+') ? number : '+' + number;
  return `<div class="muted" style="margin:.3rem 0">WhatsApp: <a class="buyer-phone" target="_blank" rel="noopener" href="${esc(waUrl(number, message))}">${esc(label)}</a></div>`;
}

export async function viewOrders($app, opts = {}) {
  if (!state.user) { $app.innerHTML = `<h1>Orders</h1>${needLogin('see your orders')}`; return bindLogin($app); }
  await loadCatalog();
  const uid = state.user.id;
  const only = opts.only || null;                       // 'selling' = the My listings page
  const tab = only || (sessionStorage.getItem('otab') === 'sold' ? 'sold' : 'buying');
  $app.innerHTML = `<div class="head"><h1>${only ? 'My listings' : 'Orders'}</h1><div class="row tight"><div class="vsw" id="ovw"><button data-v="list" aria-label="List">☰</button><button data-v="grid" aria-label="Grid">▦</button><button data-v="tiles" aria-label="Tiles">▪▪▪</button></div><button class="btn sec" id="ofb">⚙ Filters</button><button class="btn sec" id="rf">↻</button></div></div>
    ${state.me?.strikes ? `<div class="notice err">You have ${state.me.strikes} strike(s). At 3 you are blocked from bidding, buying and listing.</div>` : ''}
 ${only ? '<p><a class="btn" href="#/sell">+ New listing</a></p>' : ''}
    <div class="seg" ${only ? 'style="display:none"' : ''}><a data-t="buying" class="${tab === 'buying' ? 'on' : ''}">Buying</a><a data-t="sold" class="${tab === 'sold' ? 'on' : ''}">Sold history</a></div>
    <div id="body"><div class="loading">Loading…</div></div>`;
  $app.querySelectorAll('.seg a').forEach((a) => (a.onclick = () => { sessionStorage.setItem('otab', a.dataset.t); viewOrders($app); }));
  $app.querySelector('#rf').onclick = () => viewOrders($app, opts);
  const body = $app.querySelector('#body');
  let ov = localStorage.getItem('view_ord') || 'list';
  const setOv = () => { body.className = 'ov-' + ov; $app.querySelectorAll('#ovw button').forEach((b) => b.classList.toggle('on', b.dataset.v === ov)); };
  $app.querySelectorAll('#ovw button').forEach((b) => (b.onclick = () => { ov = b.dataset.v; localStorage.setItem('view_ord', ov); setOv(); }));
  setOv();
  const sel = '*, seller:profiles!listings_seller_id_fkey(display_name), buyer:profiles!listings_buyer_id_fkey(display_name)';

  const LST = new Map();
  const syncOrderGroups = () => body.querySelectorAll('[data-gb], [data-bk], .ogrp').forEach((g) => g.classList.toggle('fhide', ![...g.querySelectorAll('.order')].some((o) => !o.classList.contains('fhide') && o.style.display !== 'none')));
  let HELDB = new Map();  // seller id -> held cards (buyer view)
  let HELD = new Map();   // buyer id -> held cards (seller view)
  let myRated = new Set();   // sold deals I already rated
  try { myRated = new Set((await fetchAll(() => sb.from('ratings').select('listing_id').eq('rater_id', uid).order('id'))).map((r) => r.listing_id)); } catch {}
  const PER = { all: 'All time', month: 'This month', last: 'Last month', ytd: 'This year' };
  const inPeriod = (l, per) => {
    const d = new Date(l.sold_at || l.created_at), now = new Date(), y = now.getFullYear(), m = now.getMonth(), lm = new Date(y, m - 1, 1);
    if (per === 'month') return d.getFullYear() === y && d.getMonth() === m;
    if (per === 'last') return d.getFullYear() === lm.getFullYear() && d.getMonth() === lm.getMonth();
    if (per === 'ytd') return d.getFullYear() === y;
    return true;
  };
  const reportPanel = (role) => `<div class="panel rpt"><b>Order history report</b>
    <div class="row tight" style="margin:.4rem 0"><select id="rp-per">${Object.entries(PER).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <button class="btn sec" data-rp="pdf" data-role="${role}">📄 Report (PDF)</button><button class="btn sec" data-rp="csv" data-role="${role}">📊 Excel (CSV)</button></div>
    <p class="muted">${role === 'sell' ? 'Completed sales' : 'Completed purchases'} for the period, with listing price, final price and the difference (BND and %). Orders still on hold are not included.</p></div>`;
  // Sold deals with the same other person on the same day share one panel (Inform / Receipt / Rate)
  const SG = new Map();
  const dayOf = (l) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Brunei' }).format(new Date(l.sold_at || l.created_at));
  const soldList = async (rows, role) => {
    const who = (l) => (role === 'sell' ? l.buyer_id : l.seller_id);
    const groups = new Map();
    for (const l of rows) if (l.status === 'sold' && who(l)) { const k = `${who(l)}|${dayOf(l)}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
    const out = [], done = new Set();
    for (const l of rows) {
      const k = l.status === 'sold' && who(l) ? `${who(l)}|${dayOf(l)}` : null, arr = k ? groups.get(k) : null;
      if (!arr) { out.push(card(l, role)); continue; }
      if (done.has(k)) continue;
      done.add(k); SG.set(k, arr);
      out.push((async () => {
        const items = arr.map((x) => receiptData(x, state.cat.byRef.get(x.card_ref)?.name || x.card_name));
        const g = receiptDataMany(items);
        const ct = role === 'sell' ? await contactOf(arr[0]) : null;
        const todo = arr.filter((x) => !myRated.has(x.id));
        const other = role === 'sell' ? 'buyer' : 'seller';
        const nm = esc(role === 'sell' ? (arr[0].buyer?.display_name || '') : (arr[0].seller?.display_name || ''));
        const cards = heldRows(arr, true);
        return `<div class="ogrp"><div class="notice" data-sg="${esc(k)}"><b>${role === 'sell' ? 'Sold to' : 'Bought from'} ${nm}</b> · ${esc(new Date(arr[0].sold_at || arr[0].created_at).toLocaleDateString())} · ${arr.length} card${arr.length === 1 ? '' : 's'} · ${bnd(g.total)}${buyerContactLine(ct, msgInformBuyerMany(g))}
          <div class="row tight" style="margin-top:.5rem">${ct ? `<a class="btn sm-btn" target="_blank" rel="noopener" href="${waUrl(ct.whatsapp, msgInformBuyerMany(g))}">💬 Inform buyer on WhatsApp</a>` : ''}<button class="btn sm-btn sec" data-sgact="receipt">📄 Receipt (PDF)</button>${todo.length ? `<button class="btn sm-btn" data-sgact="rate">⭐ Rate ${other}${todo.length < arr.length ? ` (${todo.length})` : ''}</button>` : '<button class="btn sm-btn sec" disabled>✔ Rated</button>'}</div>${cards}</div></div>`;
      })());
    }
    return (await Promise.all(out)).join('');
  };
  const card = async (l, role, grp = false) => {
    LST.set(l.id, l);
    const c = state.cat.byRef.get(l.card_ref);
    const price = listingPrice(l);
    let extra = '', ct = null;
    if (l.status === 'sold' && role === 'sell' && !grp) {
      const ct = await contactOf(l);
      if (ct) extra += `<a class="btn sm-btn" target="_blank" rel="noopener" href="${waUrl(ct.whatsapp, msgInformBuyer(receiptData(l, c?.name || l.card_name)))}">💬 Inform buyer on WhatsApp</a> `;
    }
    const pd = l.status === 'sold' ? priceDiff(l) : null;
    const dcls = pd?.changed ? (role === 'buy' ? (pd.delta < 0 ? 'ok' : 'bad') : (pd.delta < 0 ? 'warn' : 'ok')) : '';
    const acts = [];
    if (role === 'sell' && l.status === 'active' && l.bid_count === 0) { if (l._ids?.length > 1) acts.push(['unlistqty', 'Unlist', 'bad']); else acts.push(['cancel', 'Cancel listing', 'bad']); }
    if (l.status === 'sold' && !grp) acts.push(['receipt', '📄 Receipt (PDF)', 'sec']);
    if (l.status === 'sold' && l.buyer_id && !grp) acts.push(myRated.has(l.id) ? ['rated', '✔ Rated', 'sec'] : ['rate', `⭐ Rate ${role === 'sell' ? 'buyer' : 'seller'}`, '']);
    return `<div class="order" data-id="${l.id}"><a href="#/listing/${l.id}" class="oimg"><img src="${esc(listingImg(l))}" alt="" onerror="this.style.visibility='hidden'"></a>
      <div class="grow"><div class="row tight between"><b>${esc(l.card_code)} ${esc(l.rarity || '')}</b>${l._ids?.length > 1 ? ` <span class="qtag s">×${l._ids.length}</span>` : ''}${stChip(l, uid, role)}</div>
        <div class="muted nm">${esc(cleanName(c?.name || l.card_name, l.card_code))}${esc(condSfx(l))}</div>
        <div><span class="price">${bnd(pd ? pd.final : price)}</span> <span class="badge ${l.type === 'auction' ? 'auc' : 'bn'}">${l.type === 'auction' ? 'Auction' : 'Buy now'}</span>
          ${l.type === 'auction' && l.status === 'active' ? ` · ${l.bid_count} bids · ${timerHtml(l.ends_at)}` : ''}</div>
        ${pd ? (pd.changed ? `<div class="row tight" style="margin:.2rem 0"><span class="chip ${dcls}">${esc(fmtDelta(pd))} from listing price</span><span class="muted">Listing price ${bnd(pd.listing)}</span></div>` : '<div class="muted">Sold at the listing price</div>') : ''}
        <div class="muted">${role === 'sell' ? (l.buyer ? 'Buyer: ' + esc(l.buyer.display_name) : '') : 'Seller: ' + esc(l.seller?.display_name)} · ${l.status === 'sold' && l.sold_at ? 'Sold ' : ''}${new Date((l.status === 'sold' && l.sold_at) || l.created_at).toLocaleDateString()}</div>
        ${extra}<div class="ubar">${role === 'sell' && l.status === 'active' && l.type === 'buy_now' ? `<label class="usel"><input type="checkbox" data-sel="${(l._ids || [l.id]).join(',')}"> Select</label>` : ''}${l._ids?.length > 1 && l.status === 'active' ? `<input class="uqty" type="number" inputmode="numeric" min="1" max="${l._ids.length}" placeholder="Qty" title="Quantity to unlist (max ${l._ids.length}). Leave empty to unlist all ${l._ids.length}." aria-label="Quantity to unlist, max ${l._ids.length}" data-uq="${l.id}">` : ''}${acts.map(([k, t, cls]) => `<button class="btn sm-btn ${cls}" data-act="${k}">${t}</button>`).join('')}</div></div></div>`;
  };
  // Held and completed cards share compact rows inside their counterparty panel.
  const heldRows = (arr, sold = false) => `<div class="held-items">${arr.map((l) => {
    LST.set(l.id, l);
    const c = state.cat.byRef.get(l.card_ref), href = '#/listing/' + esc(l.id), pd = sold ? priceDiff(l) : null;
    return `<div class="order held-row" data-id="${esc(l.id)}"><a class="held-thumb" href="${href}"><img src="${esc(listingImg(l))}" alt="${esc(l.card_code || l.card_name || 'Card')}" loading="lazy" onerror="this.style.visibility='hidden'"></a><div class="held-copy"><a class="held-title" href="${href}"><b>${esc(l.card_code)}</b> ${esc(l.rarity || '')}</a><div class="held-name">${esc(cleanName(c?.name || l.card_name, l.card_code))}${esc(condSfx(l))}${l.language ? ' · ' + esc(l.language) : ''}</div><div class="held-price">${bnd(pd ? pd.final : listingPrice(l))} <span>${l.type === 'auction' ? 'Auction' : 'Buy now'}</span></div>${pd ? `<div class="held-name">${pd.changed ? esc(fmtDelta(pd)) + ' · Listing ' + bnd(pd.listing) : 'Sold at listing price'}</div>` : ''}</div></div>`;
  }).join('')}</div>`;
  const wire = (reload) => body.querySelectorAll('.order').forEach((el) => {
    const id = el.dataset.id;
    el.querySelectorAll('[data-act]').forEach((b) => (b.onclick = guard(async () => {
      const a = b.dataset.act;
      if (a === 'sold') { const r = await soldSheet(LST.get(id)); if (!r) return; await rpc('mark_sold', { p_listing: id, p_agreed_price: r.price }); }
      if (a === 'rated') return;
      if (a === 'rate') { if (await rateSheet(id, LST.get(id).seller_id === uid ? 'buyer' : 'seller')) { myRated.add(id); reload(); } return; }
      if (a === 'receipt') { const { data: row, error } = await sb.from('listings').select(sel).eq('id', id).single(); if (error) throw error; await downloadReceipt(receiptData(row, state.cat.byRef.get(row.card_ref)?.name || row.card_name)); return; }
      if (a === 'release') await rpc('seller_release', { p_listing: id, p_no_show: false });
      if (a === 'noshow') { if (!(await confirmSheet('Strike the buyer?', 'The buyer gets a strike for not completing the deal. At 3 strikes they are blocked.', 'Release + strike', true))) return; await rpc('seller_release', { p_listing: id, p_no_show: true }); }
      if (a === 'unlistqty') { const all = LST.get(id)._ids || [id]; const inp = $app.querySelector(`input[data-uq="${id}"]`); const raw = (inp?.value || '').trim(); let q = raw === '' ? all.length : Math.floor(Number(raw)); if (!(q >= 1)) { toast('Enter a quantity of 1 or more'); return; } if (q > all.length) { toast(`Only ${all.length} listed`); return; } if (!(await confirmSheet(`Unlist ${q}?`, q === all.length ? `All ${q} identical listings will be removed from the Marketplace.` : `${q} of ${all.length} identical listings will be removed; ${all.length - q} stay on sale. Your collection is not changed.`, `Unlist ${q}`, true))) return; const n = await rpc('cancel_my_listings', { p_ids: all.slice(0, q) }); toast(`${n} unlisted`); reload(); return; }
      if (a === 'cancel') { if (!(await confirmSheet('Cancel listing?', 'The listing will be removed.', 'Cancel listing', true))) return; await rpc('cancel_listing', { p_listing: id }); }
      if (a === 'unreserve') await rpc('cancel_reservation', { p_listing: id });
      toast('Done'); reload();
    })));
  });

  if (tab === 'buying') {
    const [won, bids] = await Promise.all([
      sb.from('listings').select(sel).eq('buyer_id', uid).order('created_at', { ascending: false }).limit(60),
      sb.from('bids').select('listing_id, listings!inner(' + sel + ')').eq('bidder_id', uid).eq('listings.status', 'active').order('created_at', { ascending: false }).limit(60),
    ]);
    const seen = new Set(), bidding = [];
    for (const b of bids.data || []) if (!seen.has(b.listing_id)) { seen.add(b.listing_id); bidding.push(b.listings); }
    const wonRows = won.data || [];
    // held cards under the same seller share ONE 'Inform seller on WhatsApp' button
    const held = new Map();
    for (const l of wonRows) if (l.status === 'reserved') { const k = l.seller_id; if (!held.has(k)) held.set(k, []); held.get(k).push(l); }
    HELDB = held;
    const heldHtml = (await Promise.all([...held.entries()].map(async ([sk, arr]) => {
      const ct = await contactOf(arr[0]);
      const items = arr.map((l) => receiptData(l, state.cat.byRef.get(l.card_ref)?.name || l.card_name));
      const total = items.reduce((a, d) => a + Number(d.price || 0), 0);
      const sname = esc(arr[0].seller?.display_name || 'Seller');
      return `<div class="notice" data-bk="${esc(String(sk))}"><b>On hold for you · Seller: ${sname}</b> · ${arr.length} card${arr.length > 1 ? 's' : ''} · ${bnd(total)}<br>Tell the seller you want to buy ${arr.length > 1 ? 'them' : 'it'}.
        ${ct ? `<br><a class=\"btn sm-btn\" target=\"_blank\" rel=\"noopener\" href=\"${waUrl(ct.whatsapp, msgInformSellerMany(items))}\">💬 Inform seller on WhatsApp</a>` : ''}${arr.some((x) => x.type === 'buy_now') ? '<div class="row tight" style="margin-top:.5rem"><button class="btn sm-btn sec" data-bgact="cancelres">Cancel reservation</button></div>' : ''}${heldRows(arr)}</div>`;
    }))).join('');
    body.innerHTML = `<h2>Active bids</h2>${bidding.length ? (await Promise.all(bidding.map((l) => card(l, 'buy')))).join('') : '<p class="muted">No active bids. <a href="#/market?type=auction">Browse auctions</a></p>'}
      <h2 style="margin-top:1.2rem">Purchases and won auctions</h2>${heldHtml}${reportPanel('buy')}${wonRows.length ? await soldList(wonRows.filter((l) => l.status !== 'reserved'), 'buy') : '<p class="muted">Nothing yet. <a href="#/market">Browse listings</a></p>'}`;
  } else if (tab === 'selling') {
    const [live, past] = await Promise.all([
      fetchAll(() => sb.from('listings').select(sel).eq('seller_id', uid).in('status', ['active', 'reserved']).order('created_at', { ascending: false }).order('id')),
      sb.from('listings').select(sel).eq('seller_id', uid).in('status', ['ended', 'cancelled']).order('created_at', { ascending: false }).limit(15),
    ]);
    const data = [...live, ...(past.data || []).filter((l) => l.status === 'ended' || l.status === 'cancelled')];
    const g = (s) => (data || []).filter((l) => s.includes(l.status));
    // identical active Buy now listings (same card, condition, language, price) become one card with a quantity
    const combine = (arr) => { const m = new Map(), out = []; for (const l of arr) { if (l.type !== 'buy_now' || l.status !== 'active') { out.push(l); continue; } const k = [itemKey(l), l.condition, l.language, l.price].join('|'); const g = m.get(k); if (g) g._ids.push(l.id); else { const r = { ...l, _ids: [l.id] }; m.set(k, r); out.push(r); } } return out; };
    // held cards from the same buyer share ONE 'WhatsApp buyer' button
    const heldBy = new Map();
    for (const l of g(['reserved'])) { const k = l.buyer_id; if (!heldBy.has(k)) heldBy.set(k, []); heldBy.get(k).push(l); }
    HELD = heldBy;
    const heldPanels = (await Promise.all([...heldBy.entries()].map(async ([bk, arr]) => {
      const ct = await contactOf(arr[0]);
      const items = arr.map((l) => receiptData(l, state.cat.byRef.get(l.card_ref)?.name || l.card_name));
      const total = items.reduce((a, d) => a + Number(d.price || 0), 0);
      return `<div class="notice" data-gb="${esc(String(bk))}"><b>On hold: Buyer ${esc(arr[0].buyer?.display_name || '')}</b> · ${arr.length} card${arr.length > 1 ? 's' : ''} · ${bnd(total)}${buyerContactLine(ct, msgMeetBuyerMany(items, ct?.display_name))}<div>Contact the buyer on WhatsApp. After the meet-up and payment, tap Sold.</div>
        ${ct ? `<br><a class="btn sm-btn" data-wab="1" target="_blank" rel="noopener" href="${esc(waUrl(ct.whatsapp, msgMeetBuyerMany(items, ct.display_name)))}">💬 WhatsApp buyer</a>` : ''}<div class="row tight" style="margin-top:.5rem"><button class="btn ok" data-gact="sold">Sold</button><button class="btn sec" data-gact="release">Release</button><button class="btn bad" data-gact="noshow">Release + strike buyer</button></div>${heldRows(arr)}</div>`;
    }))).join('');
    const sect = async (t, arr, empty) => `<h2>${t}</h2>${arr.length ? (await Promise.all(combine(arr).map((l) => card(l, 'sell')))).join('') : `<p class="muted">${empty}</p>`}`;
    body.innerHTML = `${only ? '' : '<p><a class="btn" href="#/sell">+ New listing</a></p>'}<h2>Needs settlement</h2>${heldPanels || '<p class="muted">None.</p>'}<div style="height:.8rem"></div>${g(['active']).some((l) => l.type === 'buy_now') ? '<div class="unl" id="unl"><button class="btn sec sm-btn" id="unsel" disabled>Unlist selected (0)</button><button class="btn sec sm-btn" id="unpick">Select all</button><button class="btn bad sm-btn" id="unall">Unlist all</button><button class="btn sm-btn" id="unshare">Share</button></div>' : ''}${await sect('Active listings', g(['active']), 'No active listings.')}<div style="height:.8rem"></div>${await sect('Ended and cancelled', g(['ended', 'cancelled']).slice(0, 15), 'None.')}`;
  } else {
    const { data } = await sb.from('listings').select(sel).eq('seller_id', uid).eq('status', 'sold')
      .order('sold_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).order('id').limit(200);
    const rows = data || [], total = rows.reduce((a, l) => a + finalPrice(l), 0), listed = rows.reduce((a, l) => a + listingPrice(l), 0), net = Math.round((total - listed) * 100) / 100;
    const month = new Date().toISOString().slice(0, 7);
    const thisM = rows.filter((l) => (l.sold_at || l.created_at).startsWith(month)).reduce((a, l) => a + finalPrice(l), 0);
    body.innerHTML = `<div class="stats"><div class="stat"><b>${rows.length}</b><span>Sold</span></div><div class="stat"><b>${bnd(total)}</b><span>Total sales</span></div><div class="stat"><b>${bnd(thisM)}</b><span>This month</span></div><div class="stat"><b>${net === 0 ? 'At listing' : (net < 0 ? '- ' : '+ ') + bnd(Math.abs(net)) + ' (' + (net < 0 ? '-' : '+') + Math.abs(listed ? (net / listed) * 100 : 0).toFixed(1) + '%)'}</b><span>vs listing prices</span></div></div>
      ${reportPanel('sell')}
      <input id="sq" placeholder="Search sold cards or buyer" style="margin:.6rem 0">
      <div id="sl">${(await soldList(rows, 'sell')) || '<p class="muted">Nothing sold yet. Sales appear here after you tap "Sold".</p>'}</div>`;
    body.querySelector('#sq').oninput = (e) => { const t = e.target.value.toLowerCase(); body.querySelectorAll('.order').forEach((o) => (o.style.display = (o.textContent + ' ' + (LST.get(o.dataset.id)?.buyer?.display_name || '')).toLowerCase().includes(t) ? '' : 'none')); syncOrderGroups(); };
  }
  wire(() => viewOrders($app, opts));
  body.querySelectorAll('[data-sgact]').forEach((b) => (b.onclick = guard(async () => {
    const arr = SG.get(b.closest('[data-sg]').dataset.sg) || [];
    if (b.dataset.sgact === 'receipt') { await downloadReceiptMany(receiptDataMany(arr.map((x) => receiptData(x, state.cat.byRef.get(x.card_ref)?.name || x.card_name)))); return; }
    const todo = arr.filter((x) => !myRated.has(x.id)).map((x) => x.id);
    if (!todo.length) return;
    const first = arr[0];
    if (await rateSheet(todo, first.seller_id === uid ? 'buyer' : 'seller')) { todo.forEach((id) => myRated.add(id)); viewOrders($app, opts); }
  })));
  body.querySelectorAll('[data-bgact]').forEach((b) => (b.onclick = guard(async () => {
    const arr = (HELDB.get(b.closest('[data-bk]').dataset.bk) || []).filter((x) => x.type === 'buy_now');
    const pick = await groupSheet('cancelres', arr);
    if (!pick) return;
    let n = 0;
    try { for (const { l } of pick) { await rpc('cancel_reservation', { p_listing: l.id }); n++; } }
    catch (e) { toast(`${n} of ${pick.length} cancelled, then: ${e.message || e}`, true); viewOrders($app, opts); return; }
    toast(`Done: ${n} reservation${n > 1 ? 's' : ''} cancelled`); viewOrders($app, opts);
  })));

  body.querySelectorAll('[data-gact]').forEach((b) => (b.onclick = guard(async () => {
    const a = b.dataset.gact, arr = HELD.get(b.closest('[data-gb]').dataset.gb) || [];
    const pick = await groupSheet(a, arr);
    if (!pick) return;
    let n = 0;
    try {
      for (const { l, price } of pick) {
        if (a === 'sold') await rpc('mark_sold', { p_listing: l.id, p_agreed_price: l.type === 'buy_now' ? price : null });
        else await rpc('seller_release', { p_listing: l.id, p_no_show: a === 'noshow' && n === 0 });   // one strike per group
        n++;
      }
    } catch (e) { toast(`${n} of ${pick.length} done, then: ${e.message || e}`, true); viewOrders($app, opts); return; }
    toast(`Done: ${n} card${n > 1 ? 's' : ''}`); viewOrders($app, opts);
  })));
  {
    const boxes = () => [...body.querySelectorAll('input[data-sel]')];
    const qtyOf = (b) => { const ids = b.dataset.sel.split(','); const inp = $app.querySelector(`input[data-uq="${ids[0]}"]`); const v = Math.floor(Number(inp?.value)); return v >= 1 ? Math.min(v, ids.length) : 1; };
    const picked = () => boxes().filter((b) => b.checked).flatMap((b) => b.dataset.sel.split(',').slice(0, qtyOf(b)));
    const upd = () => { const s = $app.querySelector('#unsel'); if (!s) return; const n = picked().length; s.textContent = `Unlist selected (${n})`; s.disabled = !n; s.className = 'btn sm-btn ' + (n ? 'bad' : 'sec'); const p = $app.querySelector('#unpick'); p.textContent = boxes().length && boxes().every((b) => b.checked) ? 'Clear' : 'Select all'; };
    boxes().forEach((b) => (b.onchange = upd));
    $app.querySelectorAll('input[data-uq]').forEach((i) => (i.oninput = upd));
    const run = guard(async (ids, label) => { const n = await rpc('cancel_my_listings', { p_ids: ids }); toast(`${n} listing${n === 1 ? '' : 's'} unlisted`); viewOrders($app, opts); });
    const un = $app.querySelector('#unl');
    if (un) {
      $app.querySelector('#unshare').onclick = () => {
        const base = `${location.origin}${location.pathname}#/`;
        const grp = (b) => { const ids = b.dataset.sel.split(','); return { ids, l: LST.get(ids[0]) }; };
        shareChoice({ title: 'Share my listings', selCount: boxes().filter((b) => b.checked).length, build: async (kind) => {
          const gs = boxes().filter((b) => kind === 'all' || b.checked).map(grp);
          const lines = gs.slice(0, 15).map(({ ids, l }) => `• ${l.card_code} ${l.rarity || ''} ${l.card_name || ''} ×${ids.length} · BND ${Number(l.price).toFixed(2)}\n  ${base}listing/${ids[0]}`);
          const cat = state.cat; const pics = gs.map(({ ids, l }) => { const c = cat?.byRef.get(l.card_ref); return { url: c ? catImg(c, '200_280') : (l.catalog_image || ''), qty: ids.length > 1 ? `×${ids.length}` : '', price: 'BND ' + Number(l.price).toFixed(2) }; }).filter((p) => p.url);
          return { text: `My One Piece cards for sale on Brunei One Piece TCG (${gs.length} card${gs.length === 1 ? '' : 's'}):\n${lines.join('\n')}${gs.length > 15 ? `\n…and ${gs.length - 15} more` : ''}\n\nAll my listings: ${base}user/${uid}`, pics, sub: `${state.me?.display_name || 'My'} · ${gs.length} card${gs.length === 1 ? '' : 's'} for sale`, link: `${base}user/${uid}`, ttl: 'BUY NOW AT MARKETPLACE' };
        } });
      };
      $app.querySelector('#unpick').onclick = () => { const all = boxes().every((b) => b.checked); boxes().forEach((b) => (b.checked = !all)); upd(); };
      $app.querySelector('#unsel').onclick = guard(async () => { const ids = picked(); if (!ids.length) return; if (!(await confirmSheet(`Unlist ${ids.length}?`, `${ids.length} listing${ids.length === 1 ? '' : 's'} will be removed from the Marketplace. Your collection is not changed.`, `Unlist ${ids.length}`, true))) return; await run(ids); });
      $app.querySelector('#unall').onclick = guard(async () => { const n = boxes().flatMap((b) => b.dataset.sel.split(',')).length; if (!(await confirmSheet('Unlist everything?', `All ${n} of your active Buy now listings will be removed from the Marketplace. Your collection is not changed. Auctions with bids are not affected.`, 'Unlist all', true))) return; await run(null); });
    }
  }
  // Filters: hide the cards whose listing does not match (same sheet as Explore)
  const cf = cardFilter('ofx', state.cat, () => applyF());
  const refsOnPage = () => new Set([...body.querySelectorAll('.order')].map((o) => LST.get(o.dataset.id)?.card_ref).filter(Boolean));
  const applyF = () => {
    const ok = cf.on() ? cf.pass(refsOnPage()) : null;
    body.querySelectorAll('.order').forEach((o) => o.classList.toggle('fhide', !!ok && !ok.has(LST.get(o.dataset.id)?.card_ref)));
    syncOrderGroups();
    const b = $app.querySelector('#ofb'); b.textContent = cf.label(); b.className = 'btn ' + (cf.on() ? '' : 'sec');
    let n = body.querySelector('.fnone'); const shown = body.querySelectorAll('.order:not(.fhide)').length;
    if (ok && !shown) { if (!n) { n = document.createElement('p'); n.className = 'muted fnone'; n.textContent = 'Nothing matches these filters.'; body.prepend(n); } } else n?.remove();
  };
  $app.querySelector('#ofb').onclick = () => cf.open(() => { const ok = cf.pass(refsOnPage()); return [...body.querySelectorAll('.order')].filter((o) => !cf.on() || ok.has(LST.get(o.dataset.id)?.card_ref)).length; });
  await cf.ensure(); applyF();
  body.querySelectorAll('[data-rp]').forEach((b) => (b.onclick = guard(async () => {
    const role = b.dataset.role, per = body.querySelector('#rp-per').value;
    const data = await fetchAll(() => sb.from('listings').select(sel).eq(role === 'sell' ? 'seller_id' : 'buyer_id', uid).eq('status', 'sold').order('id'));
    const rows = (data || []).filter((l) => inPeriod(l, per));
    if (!rows.length) { toast('No completed orders in this period', true); return; }
    const m = reportModel(rows, role, (l) => state.cat.byRef.get(l.card_ref)?.name || l.card_name);
    const meta = { title: role === 'sell' ? 'Sales history report' : 'Purchase history report', period: PER[per], who: state.me?.display_name || '' };
    const file = `${role === 'sell' ? 'Sales' : 'Purchases'}-${per}-${new Date().toISOString().slice(0, 10)}`;
    if (b.dataset.rp === 'csv') downloadText(`${file}.csv`, reportCsv(m)); else downloadBlob(`${file}.pdf`, reportPdf(m, meta));
    toast(`Report ready: ${m.sum.n} order${m.sum.n > 1 ? 's' : ''}`);
  })));
}

