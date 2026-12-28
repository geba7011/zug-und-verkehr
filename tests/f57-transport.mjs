import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {createServer} from "node:http";
import {once} from "node:events";
import {execFileSync} from "node:child_process";
import {performance} from "node:perf_hooks";
const require=createRequire(new URL("../release-tools/package.json",import.meta.url));
const {Miniflare,convertV4MiniflareOptions}=require("miniflare");
const {MockAgent,fetch}=require("undici");
assert.equal(process.getuid()===0,false);
assert.deepEqual(Object.keys((await import("node:os")).networkInterfaces()).filter(x=>x!=="lo"),[]);

for(const [path,sha] of Object.entries({"worker/worker.js":"e40c2438ffdaf4389bf125f4f6fe95354177c6de","worker/wrangler.toml":"960430aa649dc05dfe00f847d49cea03424723b2","release-tools/package-lock.json":"390f90bce7cde9f799f99c7a29879c8ed32abd85"})) assert.equal(execFileSync("git",["hash-object",path],{encoding:"utf8"}).trim(),sha);
console.log("Source pins PASS");
const source=readFileSync("worker/worker.js","utf8");
const start=source.indexOf("async function upstream(");
const end=source.indexOf("\n}",start)+2;
assert.ok(start>=0&&end>start);
const helper=source.slice(start,end);
let hits=[];
const script=(target="https://transport.invalid/start")=>`const UPSTREAM_TIMEOUT_MS=6000;
${helper}
export default {async fetch(request){
 const mode=new URL(request.url).pathname.slice(1);
 const signal=AbortSignal.timeout(6000);
 let stage="FETCH",received=0,headerMs=null;const started=Date.now();
 try{
  if(mode==="default"){const r=await upstream(new URL("https://transport.invalid/start"),"departureBoard");return Response.json({status:r.status});}
  const r=await fetch(${JSON.stringify(target)},{signal,redirect:mode});
  received=1;headerMs=Date.now()-started;stage="JSON_PARSE";
  await r.json();return Response.json({status:r.status,received});
 }catch(e){return Response.json({rejected:true,stage,received,timeout:signal.aborted||e.name==="TimeoutError",errorClass:["TypeError","Error","AbortError","TimeoutError","DOMException"].includes(e.name)?e.name:"OTHER",redirectMention:/redirect/i.test(String(e.message)),headerMs,elapsedMs:Date.now()-started});}
}}`;
const options={modules:true,compatibilityDate:"2026-12-19"};
async function run(mf,mode){const r=await mf.dispatchFetch("https://test.invalid/"+mode);assert.equal(r.status,200);return r.json();}
async function mockCase(id,mode,status,check){
 const mock=new MockAgent();mock.disableNetConnect();
 const pool=mock.get("https://transport.invalid");
 hits=[];
 pool.intercept({path:"/start",method:"GET"}).reply(status,status===200?{}:"",{headers:status===302?{location:"https://transport.invalid/target"}:{}});
 if(id==="T04")pool.intercept({path:"/target",method:"GET"}).reply(200,{});
 const mf=new Miniflare(convertV4MiniflareOptions({...options,script:script(),outboundService:async request=>{
  const u=new URL(request.url);assert.equal(u.origin,"https://transport.invalid");hits.push(u.pathname);
  return fetch(request.url,{method:request.method,dispatcher:mock,redirect:"manual"});
 }}));
 try{
  const result=await run(mf,mode);check(result);
  if(hits.length===0)assert.equal(mock.pendingInterceptors().length,1);else mock.assertNoPendingInterceptors();
  console.log(id,JSON.stringify({result,hits:[...hits]}));
 }finally{await mf.dispose();await mock.close();}
}
await mockCase("T01","default",200,r=>{assert.equal(r.status,200);assert.deepEqual(hits,["/start"]);});
await mockCase("T03","error",200,r=>{
 assert.ok((r.status===200&&hits.length===1)||(r.rejected&&hits.length===0));
 if(r.rejected){assert.equal(r.stage,"FETCH");assert.equal(r.received,0);assert.equal(r.timeout,false);}
});
await mockCase("T04","default",302,r=>{assert.equal(r.status,200);assert.deepEqual(hits,["/start","/target"]);});
await mockCase("T06","error",302,r=>{
 assert.equal(r.rejected,true);assert.ok(hits.length<=1);assert.equal(r.stage,"FETCH");assert.equal(r.received,0);assert.equal(r.timeout,false);
});
let timer,headerAt=null,bodyAt=null,requestAt=null,closedAt=null,count=0;
const server=createServer((req,res)=>{
 count++;requestAt=performance.now();
 if(req.url!=="/start"||req.method!=="GET"){res.writeHead(400);res.end();return;}
 res.writeHead(200,{"content-type":"application/json","content-length":"2"});
 res.flushHeaders();headerAt=performance.now();
 // Send a partial JSON body immediately to force streaming framing.
 res.write("{");
 timer=setTimeout(()=>{bodyAt=performance.now();res.end("}");},7500);
 res.on("close",()=>{closedAt=performance.now();clearTimeout(timer);});
});
server.listen(0,"127.0.0.1");await once(server,"listening");
const target="http://127.0.0.1:"+server.address().port+"/start";
let mf;
try{
 // Native workerd outbound networking, not the buffering JS outbound bridge.
 mf=new Miniflare(convertV4MiniflareOptions({...options,script:script(target)}));
 const t09=await run(mf,"manual");
 console.log("T09 observation",JSON.stringify({result:t09,count,headerDelayMs:headerAt===null?null:headerAt-requestAt,bodySent:bodyAt!==null,closedAfterMs:closedAt===null?null:closedAt-requestAt}));
 assert.equal(count,1);assert.ok(headerAt!==null);assert.ok(headerAt-requestAt<1000);
 assert.equal(t09.received,1);assert.equal(t09.stage,"JSON_PARSE");assert.equal(t09.timeout,true);assert.equal(t09.rejected,true);
 assert.ok(t09.headerMs!==null&&t09.headerMs<6000);assert.equal(bodyAt,null);
 console.log("T09 PASS");
}finally{clearTimeout(timer);if(mf)await mf.dispose();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
