import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as receipt from '../src/receipt.js';
const source = fs.readFileSync(new URL('../src/views/orders.js', import.meta.url), 'utf8');
const seller = 'seller', buyerA = 'buyer-a', buyerB = 'buyer-b';
const make = (id, buyer, code, price) => ({id, seller_id:seller, buyer_id:buyer, buyer:{display_name:buyer},seller:{display_name:'Seller'},status:'reserved',type:'buy_now',card_ref:code,card_code:code,card_name:'Test card '+id,condition:'NM',language:'JP',price,rarity:'SR',bid_count:0,created_at:'2026-12-01T00:00:00Z',photos:[]});
async function render(rows, contacts, opts = {only:'selling'}, userId = seller) {
  const nodes = new Map(); let waNodes=[];
  const node = () => ({innerHTML:'',style:{},dataset:{},classList:{toggle(){}},remove(){},prepend(){},querySelectorAll(){return []},querySelector(){return null}});
  const body=node();
  Object.defineProperty(body,'innerHTML',{get(){return this.html||''},set(value){
    this.html=value; waNodes=[];
    const panels=[...value.matchAll(/<div class="notice" data-gb="([^"]+)">([\s\S]*?)<\/div><\/div>/g)];
    for(const [,buyer,html]of panels)for(const m of html.matchAll(/<(a|button)\b([^>]*data-wab="1"[^>]*)>([\s\S]*?)<\/(?:a|button)>/g)){
      const href=/href="([^"]*)"/.exec(m[2])?.[1]?.replaceAll('&amp;','&');
      waNodes.push({tag:m[1],href,onclick:null,closest(){return {dataset:{gb:buyer}}},buyer,text:m[3]});
    }
  }});
  body.querySelectorAll=sel=>sel==='[data-wab]'?waNodes:[];
  const app=node(); app.querySelector=sel=>{if(sel==='#body')return body;if(!nodes.has(sel))nodes.set(sel,node());return nodes.get(sel)};
  function query(table){let data=table==='listings'?[...rows]:[];const q={select(){return q},eq(k,v){data=data.filter(x=>x[k]===v);return q},in(k,vs){data=data.filter(x=>vs.includes(x[k]));return q},order(){return q},limit(){return q},then(resolve){return Promise.resolve({data}).then(resolve)}};return q}
  const ctx={...receipt,Map,Set,Date,Intl,Promise,console,sessionStorage:{getItem(){return null},setItem(){}},localStorage:{getItem(){return 'list'},setItem(){}},state:{user:{id:userId},me:{},cat:{byRef:new Map()}},sb:{from:query},loadCatalog:async()=>{},fetchAll:async fn=>(await fn()).data,rpc:async(fn,{p_listing})=>{assert.equal(fn,'get_contact');const l=rows.find(x=>x.id===p_listing);const other=l.buyer_id===userId?l.seller_id:l.buyer_id;return contacts[other]?[contacts[other]]:[]},esc:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),bnd:n=>'BND '+Number(n).toFixed(2),guard:fn=>fn,toast(){},listingPrice:receipt.listPrice,listingImg:()=>'',itemKey:l=>l.card_ref,condSfx:l=>' · '+l.condition,cardFilter:()=>({on:()=>false,label:()=>'Filters',ensure:async()=>{}}),shareComposer(){throw Error('Intermediate composer must not open')},document:{createElement:node}};
  vm.createContext(ctx); vm.runInContext(source.replace(/^import .*;\r?\n/gm,'').replace('export async function viewOrders','async function viewOrders')+'\nthis.renderOrders=viewOrders;',ctx);
  await ctx.renderOrders(app,opts);
  return {html:body.innerHTML,links:waNodes};
}
test('WhatsApp buyer directly targets each buyer, with all their reserved cards in one prefilled message',async()=>{
  const rows=[make('a1',buyerA,'OP01-001',2),make('a2',buyerA,'OP01-002',3),make('b1',buyerB,'OP02-001',4)];
  const {links}=await render(rows,{[buyerA]:{display_name:'Buyer A',whatsapp:'6730000001'},[buyerB]:{display_name:'Buyer B',whatsapp:'6730000002'}});
  assert.equal(links.length,2,'one contact control per buyer');
  for(const [i,number]of ['6730000001','6730000002'].entries()){
    const a=links[i];assert.equal(a.tag,'a','buyer contact must be a direct link, not a preview button');assert.equal(a.onclick,null,'no async preview handler may intercept the direct link');
    const u=new URL(a.href);assert.equal(u.origin,'https://wa.me');assert.equal(u.pathname,'/'+number);
    const message=u.searchParams.get('text');assert.ok(message.includes(i?'OP02-001':'OP01-001'));
    if(!i){assert.ok(message.includes('OP01-002'));assert.ok(!message.includes('OP02-001'));assert.ok(message.includes('BND 5.00'))}
  }
});
test('missing buyer contact does not expose an empty or misdirected WhatsApp link',async()=>{
  const {links}=await render([make('a1',buyerA,'OP01-001',2)],{});
  assert.equal(links.length,0);
});
function groupHtml(html, attribute, id) {
  const at=html.indexOf(`${attribute}="${id}"`); assert.ok(at>=0,'group must exist');
  const start=html.lastIndexOf('<div',at), tags=/<div\b[^>]*>|<\/div>/g;tags.lastIndex=start;
  let depth=0;
  for(let m;(m=tags.exec(html));){depth+=m[0].startsWith('</')?-1:1;if(!depth)return html.slice(start,tags.lastIndex)}
  assert.fail('unclosed group');
}
test('seller settlement panels contain only their own compact card rows, including a single card',async()=>{
  const rows=[make('a1',buyerA,'OP01-001',2),make('a2',buyerA,'OP01-002',3),make('b1',buyerB,'OP02-001',4),{...make('free',null,'OP03-001',6),status:'active'}];
  const {html}=await render(rows,{[buyerA]:{display_name:'A',whatsapp:'6730000001'},[buyerB]:{display_name:'B',whatsapp:'6730000002'}});
  const a=groupHtml(html,'data-gb',buyerA),b=groupHtml(html,'data-gb',buyerB);
  assert.ok(a.includes('class="held-items"'),'card list must be INSIDE the yellow panel');
  assert.ok(b.includes('class="held-items"'),'single-card groups must include a list too');
  assert.equal((a.match(/data-id=/g)||[]).length,2);assert.equal((b.match(/data-id=/g)||[]).length,1);
  assert.ok(a.includes('data-id="a1"'));assert.ok(a.includes('data-id="a2"'));assert.ok(!a.includes('data-id="b1"'));
  assert.ok(b.includes('data-id="b1"'));assert.ok(b.includes('held-thumb'));
  for(const id of ['a1','a2','b1'])assert.equal(html.split(`data-id="${id}"`).length-1,1,'reserved cards must not be repeated below their panels');
  assert.ok(!a.includes('data-id="free"'));assert.ok(html.includes('data-id="free"'),'active listings remain available');
});
test('buyer reserved cards stay inside their seller panels without repeated rows',async()=>{
  const rows=[make('a1',buyerA,'OP01-001',2),make('a2',buyerA,'OP01-002',3),{...make('b1',buyerA,'OP02-001',4),seller_id:'seller-b',seller:{display_name:'Seller B'}}];
  const {html}=await render(rows,{[seller]:{display_name:'Seller',whatsapp:'6730000001'},'seller-b':{display_name:'Seller B',whatsapp:'6730000002'}},{},buyerA);
  const a=groupHtml(html,'data-bk',seller),b=groupHtml(html,'data-bk','seller-b');
  assert.ok(a.includes('class="held-items"'));assert.ok(b.includes('class="held-items"'));
  assert.equal((a.match(/data-id=/g)||[]).length,2);assert.equal((b.match(/data-id=/g)||[]).length,1);
  for(const id of ['a1','a2','b1'])assert.equal(html.split(`data-id="${id}"`).length-1,1);
});

