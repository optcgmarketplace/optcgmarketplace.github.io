import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {receiptPdf,receiptData} from '../src/receipt.js';
const cat=JSON.parse(await readFile(new URL('../public/catalog.json',import.meta.url)));
test('refresh keeps known English metadata when upstream is missing',async()=>{
  const {catalogRows}=await import('./catalog-rows.mjs');
  const cards=cat.cards.filter(r=>['OP17-022','OP17-109','OP17-114','OP17-112'].includes(r[2])).map(r=>({id:`${r[1]}-${r[0]}`,set:r[1],code:r[2],name:r[3],rarity:r[4],price_jpy:123}));
  const rows=catalogRows(cards,new Map(),new Map(),cat.cards);
  for(const r of rows){assert.ok(r[6]); assert.equal(r[5],123);assert.equal(r[6],cat.cards.find(x=>x[1]===r[1]&&x[0]===r[0])[6]);}
});
test('untranslated manual receipt embeds a Unicode font',async()=>{
  const fetchOriginal=globalThis.fetch;
  globalThis.fetch=async(url,...args)=>String(url).startsWith('file:')?new Response(await readFile(new URL(url))):fetchOriginal(url,...args);
  try { const blob=await receiptPdf(receiptData({id:'abcdef',card_code:'BOX',card_name:'未開封ボックス',price:15,type:'buy_now'}));
    assert.match(Buffer.from(await blob.arrayBuffer()).toString('latin1'),/\/FontFile2/);
  }finally{globalThis.fetch=fetchOriginal;}
});
