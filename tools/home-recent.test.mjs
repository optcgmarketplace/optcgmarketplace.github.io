import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {renderHomeStats,renderHomeFeeds,fmtBrunei} from '../src/home-content.js';
const libSource=readFileSync(new URL('../src/lib.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'').replace(/\bexport /g,'').replace(/import\.meta\.env/g,'({})');
const homeSource=readFileSync(new URL('../src/views/home.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'').replace(/\bexport /g,'').replace(/import\.meta\.env\.BASE_URL/g,"'/'");
function loadLib(){return vm.runInNewContext(libSource+'\n({state,tile,groupBuyNow,esc})',{Date,Intl,fmtBrunei,console,localStorage:{getItem:()=>null}})}
const listing=(id,ref,date,price)=>({id,seller_id:'seller-1',seller:{display_name:'Norind'},card_ref:ref,card_code:ref,card_name:ref,status:'active',type:'buy_now',condition:'NM',language:'JP',rarity:'R',price,created_at:date,photos:[]});
async function renderHome(rows){
 const lib=loadLib(),queries=[],rendered=[];
 const sb={rpc:async()=>({data:{n:0,seven:0},error:null}),from(table){assert.equal(table,'listings');const q={filters:[],orders:[],opts:{},limit:Infinity};queries.push(q);const chain={select(fields,opts={}){q.fields=fields;q.opts=opts;return chain},eq(k,v){q.filters.push([k,v]);return chain},gt(k,v){q.filters.push([k,'gt',v]);return chain},order(k,opts={}){q.orders.push([k,opts]);return chain},limit(n){q.limit=n;return chain},then(resolve,reject){let data=rows.filter(l=>q.filters.every(([k,v])=>l[k]===v));const count=data.length;data=[...data].sort((a,b)=>{for(const[k,o]of q.orders){const x=k==='created_at'?Date.parse(a[k])-Date.parse(b[k]):String(a[k]).localeCompare(String(b[k]));if(x)return o.ascending===false?-x:x}return 0}).slice(0,q.limit);return Promise.resolve({data:q.opts.head?null:data,error:null,count}).then(resolve,reject)}};return chain}};
 const cat={sets:[],byRef:new Map()},state=lib.state;state.cat=cat;
 const app={innerHTML:'',isConnected:true,querySelectorAll:()=>[],querySelector:()=>null};
 const ctx={sb,state,loadCatalog:async()=>cat,loadInv:async()=>new Map(),invStats:()=>({count:0}),rpc:async()=>0,bindLogin:()=>{},setCard:()=>'',esc:lib.esc,bnd:String,bndShort:String,isMember:()=>true,tile:(l,opts)=>{rendered.push({id:l.id,created_at:l.created_at,opts});return lib.tile(l,opts)},groupBuyNow:lib.groupBuyNow,primeMeta:async()=>{},renderHomeStats,renderHomeFeeds,fmtBrunei,fetch:async()=>({ok:true,json:async()=>({})}),setTimeout:()=>0,Date,AbortSignal,console};
 await vm.runInNewContext(homeSource+'\nviewHome',ctx)(app);return{app,queries,rendered};
}
test('Home Live listing shows recently added offers before expensive older ones',async()=>{
 const rows=[listing('old-expensive','OP01-001','2026-11-20T01:00:00Z',100),listing('middle','OP02-002','2026-11-30T01:00:00Z',20),listing('old-copy','OP03-003','2026-11-01T01:00:00Z',1),listing('new-cheap','OP03-003','2026-12-01T13:53:00Z',1)];
 const {app,queries,rendered}=await renderHome(rows);
 assert.deepEqual(rendered.map(l=>l.id),['new-cheap','middle','old-expensive'],'newest offer must win grouping and order; price must not reorder it');
 const q=queries.find(q=>!q.opts.head&&q.filters.some(([k,v])=>k==='type'&&v==='buy_now'));
 assert.match(q.fields,/seller:profiles!listings_seller_id_fkey\(display_name\)/,'fetch public seller names with the listing');
 assert.deepEqual(JSON.parse(JSON.stringify(q.orders)),[['created_at',{ascending:false}],['id',{ascending:true}]]);
 assert.match(app.innerHTML,/Recently added/);
});
test('Listing tiles keep the real escaped seller name bold even when ratings are unavailable',()=>{
 const lib=loadLib(),l=listing('one','OP01-001','2026-12-01T13:53:00Z',5);l.seller.display_name='Norind <Admin>';
 const html=lib.tile(l);
 assert.match(html,/<strong class="sn">Norind &lt;Admin&gt;<\/strong>/);
 assert.doesNotMatch(html,/<Admin>/);
 assert.doesNotMatch(html,/<span class="muted">New<\/span>/,'unknown ratings are not a new-seller claim');
 lib.state.umeta.set(l.seller_id,{tags:['verified'],n:2,avg:4.5});
 const rated=lib.tile(l);assert.match(rated,/✔/);assert.match(rated,/★ 4\.5/);assert.match(rated,/\(2\)/);
});
test('Home Live listing prints the actual added timestamp in Brunei time',async()=>{
 const l=listing('latest','OP01-001','2026-12-01T16:05:00Z',5),{app}=await renderHome([l]);
 assert.match(app.innerHTML,/<time class="listing-added" datetime="2026-12-01T16:05:00Z">Added 02 Dec 2026, 00:05 GMT\+8<\/time>/);
 assert.match(app.innerHTML,/<strong class="sn">Norind<\/strong>/);
});
test('Added dates stay opt-in and invalid timestamps are not invented',()=>{
 const lib=loadLib(),l=listing('date','OP01-001','2026-12-01T16:05:00Z',5);
 for(const html of [lib.tile(l),...[l,l,l].map(lib.tile)])assert.doesNotMatch(html,/listing-added/);
 for(const created_at of [null,'','not-a-date','<script>alert(1)<\/script>'])assert.doesNotMatch(lib.tile({...l,created_at},{showAdded:true}),/listing-added|<script>/);
 lib.state.umeta.set(l.seller_id,{tags:[],n:0,avg:0});assert.match(lib.tile(l),/<strong class="sn">Norind<\/strong>/);assert.match(lib.tile(l),/<span class="muted">New<\/span>/);
});
