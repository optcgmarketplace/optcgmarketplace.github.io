import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as receipt from '../src/receipt.js';
const source = fs.readFileSync(new URL('../src/views/orders.js', import.meta.url), 'utf8');
const seller = 'seller', buyerA = 'buyer-a', buyerB = 'buyer-b';
const make = (id, buyer, code, price) => ({id, seller_id:seller, buyer_id:buyer, buyer:{display_name:buyer},seller:{display_name:'Seller'},status:'reserved',type:'buy_now',card_ref:code,card_code:code,card_name:'Test card '+id,condition:'NM',language:'JP',price,rarity:'SR',bid_count:0,created_at:'2026-12-01T00:00:00Z',photos:[]});
async function render(rows, contacts, opts = {only:'selling'}, userId = seller, tab = null, allowedRefs = null) {
  const nodes = new Map(); let waNodes=[],orderNodes=[],soldNodes=[];
  const node = () => { const classes=new Set();return {innerHTML:'',style:{display:''},dataset:{},classList:{toggle(k,on){on?classes.add(k):classes.delete(k)},contains(k){return classes.has(k)}},remove(){},prepend(){},querySelectorAll(){return []},querySelector(){return null}} };
  const body=node(), search=node();
  body.querySelector=sel=>sel==='#sq'?search:null;
  Object.defineProperty(body,'innerHTML',{get(){return this.html||''},set(value){
    this.html=value; waNodes=[];
    const panels=[...value.matchAll(/<div class="notice" data-gb="([^"]+)">([\s\S]*?)<\/div><\/div>/g)];
    for(const [,buyer,html]of panels)for(const m of html.matchAll(/<(a|button)\b([^>]*data-wab="1"[^>]*)>([\s\S]*?)<\/(?:a|button)>/g)){
      const href=/href="([^"]*)"/.exec(m[2])?.[1]?.replaceAll('&amp;','&');
      waNodes.push({tag:m[1],href,onclick:null,closest(){return {dataset:{gb:buyer}}},buyer,text:m[3]});
    }
    orderNodes=[...value.matchAll(/<div class="order(?: held-row)?" data-id="([^"]+)"/g)].map(([,id])=>Object.assign(node(),{dataset:{id},textContent:groupHtml(value,'data-id',id).replace(/<[^>]+>/g,' ')}));
    soldNodes=[...value.matchAll(/data-sg="([^"]+)"/g)].map(([,key])=>{const g=node(),html=groupHtml(value,'data-sg',key);g.dataset.sg=key;g.querySelectorAll=()=>orderNodes.filter(o=>html.includes(`data-id="${o.dataset.id}"`));return g});
  }});
  body.querySelectorAll=sel=>sel==='[data-wab]'?waNodes:sel==='.order'?orderNodes:sel==='.order:not(.fhide)'?orderNodes.filter(o=>!o.classList.contains('fhide')):sel.includes('.ogrp')?soldNodes:[];
  const app=node(); app.querySelector=sel=>{if(sel==='#body')return body;if(!nodes.has(sel))nodes.set(sel,node());return nodes.get(sel)};
  function query(table){let data=table==='listings'?[...rows]:[];const q={select(){return q},eq(k,v){data=data.filter(x=>x[k]===v);return q},in(k,vs){data=data.filter(x=>vs.includes(x[k]));return q},order(){return q},limit(){return q},then(resolve){return Promise.resolve({data}).then(resolve)}};return q}
  const ctx={...receipt,Map,Set,Date,Intl,Promise,console,sessionStorage:{getItem(key){return key==='otab'?tab:null},setItem(){}},localStorage:{getItem(){return 'list'},setItem(){}},state:{user:{id:userId},me:{},cat:{byRef:new Map()}},sb:{from:query},loadCatalog:async()=>{},fetchAll:async fn=>(await fn()).data,rpc:async(fn,{p_listing})=>{assert.equal(fn,'get_contact');const l=rows.find(x=>x.id===p_listing);const other=l.buyer_id===userId?l.seller_id:l.buyer_id;return contacts[other]?[contacts[other]]:[]},esc:s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),bnd:n=>'BND '+Number(n).toFixed(2),guard:fn=>fn,toast(){},listingPrice:receipt.listPrice,listingImg:()=>'',itemKey:l=>l.card_ref,condSfx:l=>' · '+l.condition,cardFilter:()=>({on:()=>allowedRefs!==null,pass:()=>new Set(allowedRefs||[]),label:()=>'Filters',ensure:async()=>{}}),shareComposer(){throw Error('Intermediate composer must not open')},document:{createElement:node}};
  vm.createContext(ctx); vm.runInContext(source.replace(/^import .*;\r?\n/gm,'').replace('export async function viewOrders','async function viewOrders')+'\nthis.renderOrders=viewOrders;',ctx);
  await ctx.renderOrders(app,opts);
  return {html:body.innerHTML,links:waNodes,search,orderNodes,soldNodes};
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
const sold = (id,buyer,code,price,extra={}) => ({...make(id,buyer,code,price),status:'sold',sold_at:'2026-12-01T08:00:00Z',...extra});
test('sold history combines summary/actions and compact rows for multi-card and one-card sales',async()=>{
  const rows=[sold('a1',buyerA,'OP01-001',2,{agreed_price:1.5}),sold('a2',buyerA,'OP01-002',3),sold('next',buyerA,'OP03-001',4,{sold_at:'2026-12-02T08:00:00Z'}),sold('b1',buyerB,'OP02-001',5)];
  const {html}=await render(rows,{[buyerA]:{display_name:'A',whatsapp:'6730000001'},[buyerB]:{display_name:'B',whatsapp:'6730000002'}},{},seller,'sold');
  const a=groupHtml(html,'data-sg',buyerA+'|2026-12-01'),next=groupHtml(html,'data-sg',buyerA+'|2026-12-02'),b=groupHtml(html,'data-sg',buyerB+'|2026-12-01');
  for(const group of [a,next,b]){assert.ok(group.includes('class="held-items"'),'card list must be inside the yellow sold summary');assert.ok(group.includes('data-sgact="receipt"'));assert.ok(group.includes('data-sgact="rate"'))}
  assert.equal((a.match(/data-id=/g)||[]).length,2);assert.equal((next.match(/data-id=/g)||[]).length,1);assert.equal((b.match(/data-id=/g)||[]).length,1);
  assert.ok(a.includes('BND 4.50'),'group total uses final agreed price');assert.ok(a.includes('BND 1.50'),'compact row uses final agreed price');assert.ok(a.includes('Listing BND 2.00'),'retain listing-price comparison');
  for(const id of ['a1','a2','next','b1'])assert.equal(html.split(`data-id="${id}"`).length-1,1);
});
test('sold-history search still matches buyer names and restores groups when cleared',async()=>{
  const rows=[sold('a1',buyerA,'OP01-001',2,{buyer:{display_name:'Alpha Buyer'}}),sold('a2',buyerA,'OP01-002',3,{buyer:{display_name:'Alpha Buyer'}}),sold('b1',buyerB,'OP02-001',5,{buyer:{display_name:'Other Buyer'}})];
  const {search,orderNodes,soldNodes}=await render(rows,{}, {},seller,'sold');
  search.oninput({target:{value:'alpha buyer'}});
  assert.equal(orderNodes.filter(o=>o.style.display!=='none').length,2,'buyer name is available even though it is not repeated in each compact row');
  search.oninput({target:{value:'no-such-card'}});
  assert.ok(soldNodes.every(g=>g.classList.contains('fhide')||g.style.display==='none'));
  search.oninput({target:{value:''}});
  assert.ok(orderNodes.every(o=>o.style.display!=='none'));assert.ok(soldNodes.every(g=>!g.classList.contains('fhide')&&g.style.display!=='none'));
});
test('buyer Orders combines completed single-card receipts without duplicating reserved purchases',async()=>{
  const rows=[make('held',buyerA,'OP01-001',2),sold('paid',buyerA,'OP01-002',3,{agreed_price:2.5}),{...sold('other',buyerA,'OP02-001',4),seller_id:'seller-b',seller:{display_name:'Seller B'}}];
  const {html}=await render(rows,{[seller]:{display_name:'Seller',whatsapp:'6730000001'}},{},buyerA);
  const a=groupHtml(html,'data-sg',seller+'|2026-12-01'),b=groupHtml(html,'data-sg','seller-b|2026-12-01');
  assert.ok(a.includes('class="held-items"'));assert.ok(b.includes('class="held-items"'));assert.ok(a.includes('BND 2.50'));assert.ok(a.includes('data-sgact="receipt"'));
  for(const id of ['held','paid','other'])assert.equal(html.split(`data-id="${id}"`).length-1,1);
});
test('search does not restore sold groups excluded by card filters',async()=>{
  const rows=[sold('a1',buyerA,'OP01-001',2),sold('b1',buyerB,'OP02-001',3)];
  const {search,orderNodes,soldNodes}=await render(rows,{}, {},seller,'sold',['OP02-001']);
  assert.equal(soldNodes.filter(g=>!g.classList.contains('fhide')).length,1);
  search.oninput({target:{value:'OP01-001'}});assert.ok(soldNodes.every(g=>g.classList.contains('fhide')));
  search.oninput({target:{value:''}});assert.equal(soldNodes.filter(g=>!g.classList.contains('fhide')).length,1);
  assert.ok(orderNodes.find(o=>o.dataset.id==='a1').classList.contains('fhide'));
});
test('seller sees each authorised buyer number in My listings and Sold history',async()=>{
  for(const completed of [false,true]){
    const rows=[make('a1',buyerA,'OP01-001',2),make('b1',buyerB,'OP02-001',3)].map(l=>completed?{...l,status:'sold',sold_at:'2026-12-01T08:00:00Z'}:l);
    const {html}=await render(rows,{[buyerA]:{display_name:'Buyer A',whatsapp:'6730000001'},[buyerB]:{display_name:'Buyer B',whatsapp:'+6730000002'}},completed?{}:{only:'selling'},seller,completed?'sold':null);
    for(const [id,number]of [[buyerA,'6730000001'],[buyerB,'6730000002']]){
      const group=groupHtml(html,completed?'data-sg':'data-gb',id+(completed?'|2026-12-01':''));
      const phone=/<a class="buyer-phone"[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/.exec(group);
      assert.ok(phone,'authorised buyer number must be visible as a direct link');
      assert.equal(phone[2],'+'+number);const u=new URL(phone[1].replaceAll('&amp;','&'));assert.equal(u.pathname,'/'+number);assert.ok(u.searchParams.get('text').includes(id===buyerA?'OP01-001':'OP02-001'));
      assert.ok(!group.includes(id===buyerA?'6730000002':'6730000001'),'never show another buyer number in this panel');
    }
  }
});
test('missing or blank authorised phone numbers do not create empty contact labels',async()=>{
  for(const completed of [false,true])for(const contact of [null,{display_name:'Buyer',whatsapp:'   '}]){
    const rows=[completed?sold('a1',buyerA,'OP01-001',2):make('a1',buyerA,'OP01-001',2)];
    const {html}=await render(rows,contact?{[buyerA]:contact}:{},completed?{}:{only:'selling'},seller,completed?'sold':null);
    assert.ok(!html.includes('class="buyer-phone"'));
  }
});





