import { addToCart, removeFromCart, inCart } from '../cart.js';
import { waUrl, receiptData, msgInformSeller, msgInformBuyer, downloadReceipt, prepareShareReceipt, canShareFiles, priceDiff, fmtDelta } from '../receipt.js';
import { soldSheet } from '../sold.js';
import { userMeta, starsHtml, tagsHtml, rateSheet, sb, state, esc, bnd, toast, guard, rpc, loadCatalog, refBnd, catImg, upImg, sharpen, listingImg, timerHtml, confirmSheet, promptSheet, signIn, enlarge, yuyuCard, yuyuFromImg, KINDS, SEALED_KINDS } from '../lib.js';

export async function viewListing($app, id, setUnsub) {
  const cat = await loadCatalog();
  const draw = async () => {
    const { data: l, error } = await sb.from('listings')
      .select('*, seller:profiles!listings_seller_id_fkey(display_name), buyer:profiles!listings_buyer_id_fkey(display_name), bidder:profiles!listings_current_bidder_fkey(display_name)').eq('id', id).maybeSingle();
    if (error || !l) { $app.innerHTML = `<div class="notice err">${esc(error?.message || 'Listing not found')}</div>`; return; }
    const { data: bids } = l.type === 'auction'
      ? await sb.from('bids').select('amount,created_at,bidder:profiles!bids_bidder_id_fkey(display_name)').eq('listing_id', id).order('amount', { ascending: false }).limit(20)
      : { data: [] };
    const c = cat.byRef.get(l.card_ref), ref = c ? refBnd(c) : 0;
    const sm = (await userMeta([l.seller_id])).get(l.seller_id) || { avg: 0, n: 0, tags: [] };
    // identical copies from the same seller (same card, condition, language and price) that are still free: the buyer can take several
    let sibs = [l.id], avail = 1;   // sibs = copies you can take now (up to 200 per purchase), avail = how many exist
    if (l.type === 'buy_now' && l.status === 'active' && state.user && state.user.id !== l.seller_id) {
      try {
        let sq = sb.from('listings').select('id', { count: 'exact' }).eq('seller_id', l.seller_id); sq = l.card_ref ? sq.eq('card_ref', l.card_ref) : sq.is('card_ref', null).eq('kind', l.kind).eq('card_name', l.card_name).eq('card_code', l.card_code); if (!l.card_ref) sq = l.rarity ? sq.eq('rarity', l.rarity) : sq.is('rarity', null);
        const { data: s, count } = await sq.eq('condition', l.condition).eq('language', l.language).eq('price', l.price).eq('type', 'buy_now').eq('status', 'active').order('created_at').limit(200);
        sibs = [l.id, ...(s || []).map((x) => x.id).filter((x) => x !== l.id)];
        avail = Math.max(count ?? 0, sibs.length);
      } catch { /* single copy */ }
    }
    let qty = 1;
    const uid = state.user?.id, isSeller = uid === l.seller_id, isBuyer = uid === l.buyer_id;
    const photos = l.photos?.length ? l.photos : [l.catalog_image].filter(Boolean);
    const small = (u) => upImg(u, '250_350'), sharp = (u) => upImg(u, 'front'), thumb = (u) => upImg(u, '100_140');
    const live = l.status === 'active' && (l.type === 'buy_now' || new Date(l.ends_at) > new Date());
    const held = l.status === 'reserved' && l.type === 'buy_now' && !isSeller && !isBuyer;
    const rd = receiptData(l, c?.name || l.card_name), pd = priceDiff(l);
    const minBid = l.current_bid == null ? Number(l.start_price) : Number(l.current_bid) + Number(l.bid_increment);
    const shown = l.type === 'auction' ? Number(l.current_bid ?? l.start_price) : Number(l.price);

    let actions = '';
    if (!uid && live) actions = `<p class="muted">Sign in to ${l.type === 'auction' ? 'bid' : 'buy'}.</p><button class="btn" id="login">Sign in with Google</button>`;
    else if (live && !isSeller && l.type === 'buy_now') actions = `${sibs.length > 1 ? `<div class="qtyrow"><b>${avail} available</b><span class="stepper"><button id="qdec" aria-label="Fewer">−</button><b id="qv">1</b><button id="qinc" aria-label="More">+</button></span></div>` : ''}<div class="row tight"><button class="btn" id="buy">Buy now · ${bnd(l.price)}</button><button class="btn sec" id="cart">${sibs.some(inCart) ? `✓ In cart${sibs.filter(inCart).length > 1 ? ' (' + sibs.filter(inCart).length + ')' : ''} · Remove` : '🛒 Add to cart'}</button></div>
      <p class="muted">Nothing is charged on this site. Buying puts the card on hold for you so nobody else can buy it. You and the seller then arrange payment and meet-up on WhatsApp.</p>`;
    else if (live && !isSeller) actions = l.current_bidder === uid
      ? `<div class="notice ok">You are the highest bidder.</div>`
      : `<div class="row tight"><input id="amt" type="number" step="0.5" min="${minBid}" value="${minBid}" style="width:140px"><button class="btn" id="bid">Place bid</button></div>
         <p class="muted">Minimum next bid ${bnd(minBid)}. A bid in the last 2 minutes extends the auction by 2 minutes. Winning bids are binding; no-shows get a strike (3 strikes = blocked).</p>`;
    else if (live && isSeller && l.bid_count === 0) actions = `<button class="btn bad" id="cancel">Cancel listing</button>`;
    else if (live && isSeller) actions = `<p class="muted">You cannot edit or cancel an auction that has bids.</p>`;

    if (l.status === 'reserved' && (isSeller || isBuyer)) {
      let ct = null; try { ct = (await rpc('get_contact', { p_listing: id }))?.[0]; } catch {}
      actions = `<div class="notice">${l.type === 'auction' ? 'Auction won' : isSeller ? 'On hold: a buyer clicked Buy now' : 'On hold for you'}. ${isSeller ? 'Contact the buyer on WhatsApp to settle. After the meet-up and payment, tap Sold.' : 'Contact the seller on WhatsApp to complete the purchase.'}</div>
        ${ct ? `<p><b>${esc(ct.display_name)}</b> · <a target="_blank" rel="noopener" href="https://wa.me/${esc(ct.whatsapp)}">WhatsApp +${esc(ct.whatsapp)}</a></p>` : ''}
        ${isSeller ? `<div class="row tight"><button class="btn ok" id="sold">Sold</button><button class="btn sec" id="release">Release</button><button class="btn bad" id="noshow">Release + strike buyer</button></div>`
          : `${ct ? `<p><a class="btn" target="_blank" rel="noopener" href="${waUrl(ct.whatsapp, msgInformSeller(rd))}">💬 Inform seller on WhatsApp</a></p>` : ''}${l.type === 'buy_now' ? `<button class="btn sec" id="unreserve">Cancel my reservation</button>` : ''}`}`;
    } else if (held) actions = `<button class="btn held-btn" disabled>Buy now · On hold</button>
      <div class="holdbox"><b>This card is on hold.</b><br>Another buyer is completing this purchase, so it cannot be bought right now. If the deal does not go ahead, it goes back on sale. Check back soon.</div>`;
    else if (l.status === 'reserved') actions = `<div class="notice">Reserved by another buyer.</div>`;
    else if (l.status === 'sold' && (isSeller || isBuyer)) {
      let ct = null; try { ct = (await rpc('get_contact', { p_listing: id }))?.[0]; } catch {}
      let rated = null; try { rated = (await sb.from('ratings').select('stars').eq('listing_id', id).eq('rater_id', state.user.id).maybeSingle()).data; } catch {}
      actions = `<div class="notice ok">Sold${pd.changed ? ` at ${bnd(pd.final)}: ${esc(fmtDelta(pd))} from the listing price of ${bnd(pd.listing)}` : ''}. This deal is complete.</div>
        <div class="row tight">${isSeller && ct ? `<a class="btn" target="_blank" rel="noopener" href="${waUrl(ct.whatsapp, msgInformBuyer(rd))}">💬 Inform buyer on WhatsApp</a>` : ''}<button class="btn sec" id="rcpt">📄 Receipt (PDF)</button>${canShareFiles() ? '<button class="btn sec" id="rshare">Share receipt</button>' : ''}${rated ? '' : `<button class="btn" id="rate">⭐ Rate the ${isSeller ? 'buyer' : 'seller'}</button>`}</div>${rated ? `<p class="muted">You rated the ${isSeller ? 'buyer' : 'seller'} ${'★'.repeat(rated.stars)}</p>` : ''}
        <p class="muted">Receipt no. ${esc(rd.no)}.${isSeller ? ' Tap Inform buyer to message them, then send the PDF receipt in the chat (Share receipt can send it straight from your phone).' : ''}</p>`;
    } else if (l.status === 'sold') actions = `<div class="notice">Sold.</div>`;
    else if (l.status === 'ended') actions = `<div class="notice">Auction ended without a sale.</div>`;
    else if (l.status === 'cancelled') actions = `<div class="notice">Listing cancelled.</div>`;

    const yy = yuyuFromImg(l.catalog_image) || (c ? yuyuCard(c.set, c.num) : null);
    const diff = ref > 0 ? Math.round(((shown - ref) / ref) * 100) : null;
    $app.innerHTML = `<p><a href="javascript:history.back()">← Back</a></p><div class="detail"><div>
      <img class="main${held ? ' held-img' : ''}" id="mainimg" src="${esc(small(photos[0] || ''))}" alt="${esc(l.card_code)}" onerror="this.style.visibility='hidden'">
      <div class="thumbs">${photos.length > 1 || l.photos?.length ? photos.map((p) => `<img src="${esc(thumb(p))}" data-src="${esc(p)}" alt="">`).join('') : ''}</div>
      ${l.photos?.length || !l.card_ref ? '' : '<p class="muted">Catalogue image only. Ask the seller for photos of the actual card.</p>'}${yy ? `<p class="muted"><a href="${esc(yy)}" target="_blank" rel="noopener">🔗 View this card on Yuyutei</a></p>` : ''}</div>
      <div><h1>${esc(c?.name || l.card_name)}</h1>
      <p class="muted">${l.card_ref ? `<a href="#/card/${esc(l.card_code)}">${esc(l.card_code)}</a> · ${esc(l.rarity || '')} · ${esc((l.set_id || '').toUpperCase())} · Condition ${esc(l.condition)} · ${esc(l.language)}` : `<b>${esc(KINDS[l.kind] || 'Item')}</b>${['BOX', 'PACK', 'CASE', 'SLAB', 'PROMO', 'ITEM'].includes(l.card_code) ? '' : ' · ' + esc(l.card_code)}${l.rarity ? ' · ' + esc(l.rarity) : ''}${SEALED_KINDS.has(l.kind) ? '' : ' · Condition ' + esc(l.condition)} · ${esc(l.language)}`}</p>
      <p><span class="badge ${l.type === 'auction' ? 'auc' : 'bn'}"${held ? ' style="background:#a3a8b0;border-color:#a3a8b0"' : ''}>${held ? 'On hold' : l.type === 'auction' ? 'Auction' : 'Buy now'}</span></p>
      <p class="price" style="font-size:1.5rem">${bnd(shown)}</p>
      ${ref > 0 ? `<p class="muted">Reference ${bnd(ref)} (${yy ? `<a href="${esc(yy)}" target="_blank" rel="noopener">Yuyutei JP shop price ↗</a>` : 'Yuyutei JP shop price'})${l.type === 'buy_now' && diff !== null ? ` · ${diff <= 0 ? Math.abs(diff) + '% below' : diff + '% above'} reference` : ''}. Condition and local demand affect the real value.</p>` : ''}
      ${l.type === 'auction' ? `<p>${l.bid_count} bids${l.bidder ? ` · leader ${esc(l.bidder.display_name)}` : ''}<br>${l.status === 'active' ? 'Ends in ' + timerHtml(l.ends_at, true) : 'Ended'}</p>` : ''}
      <p>Seller: <a href="#/user/${esc(l.seller_id)}"><b>${esc(l.seller?.display_name)}</b></a> ${tagsHtml(sm.tags)} ${starsHtml(sm.avg, sm.n)}</p>
      ${l.description ? `<p>${esc(l.description)}</p>` : ''}
      <div class="panel">${actions}</div>
      ${uid && !isSeller ? `<button class="btn sec" id="report">Report listing</button>` : ''}
      ${bids?.length ? `<h2 style="margin-top:1rem">Bid history</h2><table>${bids.map((b) => `<tr><td>${bnd(b.amount)}</td><td>${esc(b.bidder?.display_name)}</td><td class="muted">${new Date(b.created_at).toLocaleString()}</td></tr>`).join('')}</table>` : ''}
      </div></div>`;

    const mainImg = $app.querySelector('#mainimg');
    sharpen(mainImg, sharp(photos[0] || ''));
    $app.querySelectorAll('.thumbs img').forEach((i) => (i.onclick = () => { mainImg.src = small(i.dataset.src); sharpen(mainImg, sharp(i.dataset.src)); }));

    const on = (sel, fn) => { const el = $app.querySelector('#' + sel); if (el) el.onclick = guard(fn); };
    on('login', signIn);
    on('rate', async () => { if (await rateSheet(id, isSeller ? 'buyer' : 'seller')) draw(); });
    const setQty = (n) => { qty = Math.max(1, Math.min(sibs.length, n)); const v = $app.querySelector('#qv'); if (v) v.textContent = qty; const b = $app.querySelector('#buy'); if (b) b.textContent = `Buy ${qty > 1 ? qty + ' × ' : ''}now · ${bnd(Number(l.price) * qty)}`; };
    on('qdec', async () => setQty(qty - 1)); on('qinc', async () => setQty(qty + 1));
    on('cart', async () => { if (sibs.some(inCart)) { sibs.forEach(removeFromCart); toast('Removed from cart'); } else { sibs.slice(0, qty).forEach(addToCart); toast(qty > 1 ? `${qty} added to cart` : 'Added to cart'); } draw(); });
    on('buy', async () => {
      const n = qty;
      if (!(await confirmSheet(n > 1 ? `Buy ${n} cards?` : 'Buy this card?', `${n > 1 ? 'The cards are' : 'The card is'} put on hold for you, so nobody else can buy ${n > 1 ? 'them' : 'it'}. You then arrange payment and meet-up with the seller on WhatsApp.${n > 1 ? ' Total ' + bnd(Number(l.price) * n) + '.' : ''}`, n > 1 ? `Buy ${n}` : 'Buy now'))) return;
      let ok = 0, lastErr = null;
      for (const sid of sibs) { if (ok >= n) break; try { await rpc('buy_now', { p_listing: sid }); ok++; } catch (e) { lastErr = e; } }   // skips a copy someone else just took
      if (!ok) throw lastErr || new Error('Could not buy');
      toast(ok < n ? `${ok} of ${n} were still available and are now on hold for you. Contact the seller on WhatsApp.` : n > 1 ? `${n} cards are now on hold for you. Contact the seller on WhatsApp.` : 'This card is now on hold for you. Contact the seller on WhatsApp.');
      draw();
    });
    on('bid', async () => { await rpc('place_bid', { p_listing: id, p_amount: Number($app.querySelector('#amt').value) }); toast('Bid placed'); draw(); });
    on('cancel', async () => { if (!(await confirmSheet('Cancel listing?', 'The listing will be removed.', 'Cancel listing', true))) return; await rpc('cancel_listing', { p_listing: id }); draw(); });
    on('sold', async () => { const r = await soldSheet(l); if (!r) return; await rpc('mark_sold', { p_listing: id, p_agreed_price: r.price }); toast('Marked as sold. You can now inform the buyer and send the receipt.'); draw(); });
    on('release', async () => { await rpc('seller_release', { p_listing: id, p_no_show: false }); draw(); });
    on('noshow', async () => { if (!(await confirmSheet('Strike the buyer?', 'The buyer gets a strike for not completing the deal.', 'Release + strike', true))) return; await rpc('seller_release', { p_listing: id, p_no_show: true }); draw(); });
    on('unreserve', async () => { await rpc('cancel_reservation', { p_listing: id }); draw(); });
    on('rcpt', () => downloadReceipt(rd));
    const shareButton = $app.querySelector('#rshare');
    if (shareButton) {
      shareButton.disabled = true;
      prepareShareReceipt(rd).then((payload) => {
        shareButton.onclick = guard(async () => { try { await navigator.share(payload); } catch (e) { if (e?.name !== 'AbortError') throw e; } });
        shareButton.disabled = false;
      }).catch(() => { shareButton.hidden = true; });
    }
    on('report', async () => {
      const reason = await promptSheet('Report listing', 'Why? (fake card, wrong price, scam…)', { multiline: true, okLabel: 'Send report' });
      if (!reason) return;
      const { error } = await sb.from('reports').insert({ listing_id: id, reporter_id: uid, reason });
      if (error) throw error; toast('Report sent. Thank you.');
    });
  };
  await draw();
  const ch = sb.channel('l-' + id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'listings', filter: `id=eq.${id}` }, () => draw())
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bids', filter: `listing_id=eq.${id}` }, () => draw())
    .subscribe();
  setUnsub(() => sb.removeChannel(ch));
}
