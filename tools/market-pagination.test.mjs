import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const explore=fs.readFileSync(new URL('../src/views/explore.js',import.meta.url),'utf8');
const lib=fs.readFileSync(new URL('../src/lib.js',import.meta.url),'utf8');
const row=(id,seller,ref)=>({id,seller_id:seller,card_ref:ref,card_code:ref,card_name:ref,type:'buy_now',status:'active',condition:'NM',language:'JP',price:.5,created_at:'2026-12-01T00:00:00Z'});
function userFixture(){
  return [...Array.from({length:982},(_,i)=>row('norind-'+i,'norind','ref-'+i)),...Array.from({length:4018},(_,i)=>row('other-'+i,'other','other-ref')),...Array.from({length:102},(_,i)=>row('older-'+i,'norind','ref-'+(982+i)))];
}
async function loadMarket(rows,{errorAt=-1,query='',type='buy_now'}={}){
  const calls=[],nodes={'#q':{value:query},'#sort':{value:'new'},'#list':{innerHTML:''}};
  const req={select(v){calls.push(['select',v]);return req},or(v){calls.push(['or',v]);return req},eq(k,v){calls.push(['eq',k,v]);return req},order(k,v){calls.push(['order',k,v]);return req},async range(a,b){calls.push(['range',a,b]);return a===errorAt?{data:null,error:{message:'page unavailable'}}:{data:rows.slice(a,b+1),error:null}}};
  const ctx={pool:[],paintCalls:0,grouped:[],type,cat:{cards:[]},sessionStorage:{setItem(){}},$app:{querySelector:s=>nodes[s]||null},sb:{from(name){assert.equal(name,'listings');return req}},esc:v=>String(v),primeMeta:async()=>{},fillSellers(){},ensureData:async()=>{},paint(){ctx.paintCalls++;ctx.grouped=ctx.groupBuyNow(ctx.pool.filter(l=>l.seller_id==='norind'))}};
  vm.createContext(ctx);
  const a=lib.indexOf('export const itemKey ='),b=lib.indexOf('// compact row for the List view',a);assert.ok(a>=0&&b>a);
  vm.runInContext(lib.slice(a,b).replace(/\bexport /g,'')+'\nthis.groupBuyNow=groupBuyNow;',ctx);
  const start=explore.indexOf('  const load = async () => {'),end=explore.indexOf('\n  let t;',start);assert.ok(start>=0&&end>start);
  vm.runInContext(explore.slice(start,end)+'\nthis.runLoad=load;',ctx);
  await ctx.runLoad();return{ctx,calls,html:nodes['#list'].innerHTML};
}
test('Marketplace loads all pages before seller grouping: 1084 unique offers, not the truncated 982',async()=>{
  const data=userFixture();assert.equal(data.length,5102);
  const {ctx,calls}=await loadMarket(data);
  assert.equal(ctx.grouped.length,1084,'seller cards beyond the first 5000 global listing copies must not disappear');
  assert.equal(ctx.pool.length,5102);assert.equal(ctx.paintCalls,1);
  assert.deepEqual(calls.filter(c=>c[0]==='range').map(c=>c.slice(1)),[[0,999],[1000,1999],[2000,2999],[3000,3999],[4000,4999],[5000,5999]]);
});
test('pagination stops on an empty/short page and does not silently cap at 20000',async()=>{
  for(const count of [0,1000,6000,21001]){
    const data=Array.from({length:count},(_,i)=>row('row-'+i,'norind','ref-'+i));
    const {ctx,calls}=await loadMarket(data);
    assert.equal(ctx.pool.length,count);assert.equal(ctx.grouped.length,count);
    assert.equal(calls.filter(c=>c[0]==='range').length,Math.floor(count/1000)+1);
    assert.deepEqual(calls.filter(c=>c[0]==='order').map(c=>c[1]),['created_at','id']);
  }
});
test('a later-page error is shown instead of painting a misleading partial count',async()=>{
  const {ctx,html,calls}=await loadMarket(userFixture(),{errorAt:5000,query:'Zoro'});
  assert.equal(ctx.paintCalls,0);assert.equal(ctx.pool.length,0);assert.ok(html.includes('page unavailable'));
  assert.ok(calls.some(c=>c[0]==='eq'&&c[1]==='type'&&c[2]==='buy_now'));
  assert.ok(calls.some(c=>c[0]==='or'&&c[1]==='status.eq.active,and(status.eq.reserved,type.eq.buy_now)'));
  assert.ok(calls.some(c=>c[0]==='or'&&c[1].includes('card_name.ilike.%Zoro%')));
});

