const clean = (s) => { let t = s; for (;;) { const n = t.replace(/\s*\([^)]*\)\s*$/, ''); if (n === t || !n) return t; t = n; } };
// Prices and Japanese names always come from the fresh rows. A partial English
// service response must not erase metadata already shipped with the catalogue.
export function catalogRows(cards, en, info, previous) {
  const known = new Map(previous.filter(r => r[6]).map(r => [r[2],r]));
  return cards.map(c => {
    const old = known.get(c.code) || [], [col, typ] = info.get(c.code) || [];
    return [c.id.split('-').pop(), c.set, c.code, c.name, c.rarity, c.price_jpy || 0,
      clean(en.get(c.code) || '') || old[6] || '', col || old[7] || '', typ || old[8] || ''];
  });
}
