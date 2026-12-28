import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(new URL("../release-tools/package.json",import.meta.url));
const {Miniflare,convertV4MiniflareOptions}=require("miniflare");
const {MockAgent,fetch}=require("undici");
assert.equal(process.getuid()===0,false);
assert.deepEqual(Object.keys((await import("node:os")).networkInterfaces()).filter(x=>x!=="lo"),[]);

const mock=new MockAgent();mock.disableNetConnect();
const pool=mock.get("https://transport.invalid");
const source=readFileSync("worker/worker.js","utf8");
const start=source.indexOf("async function upstream(");
const end=source.indexOf("\n}",start)+2;
assert.ok(start>=0&&end>start);
const helper=source.slice(start,end);
let hits=[],streamTimer;
const script=`const UPSTREAM_TIMEOUT_MS=6000;
${helper}
export default {async fetch(request){
 const mode=new URL(request.url).pathname.slice(1);
 const signal=AbortSignal.timeout(6000);
 let stage="FETCH",received=0;
 try{
  if(mode==="default"){const r=await upstream(new URL("https://transport.invalid/start"),"departureBoard");return Response.json({status:r.status});}
  const r=await fetch("https://transport.invalid/start",{signal,redirect:mode});
  received=1;stage="JSON_PARSE";
  await r.json();return Response.json({status:r.status,received});
 }catch(e){return Response.json({rejected:true,stage,received,timeout:signal.aborted||e.name==="TimeoutError"});}
}}`;
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script,compatibilityDate:"2026-12-19",outboundService:async request=>{
 const u=new URL(request.url);assert.equal(u.origin,"https://transport.invalid");hits.push(u.pathname);
 if(u.pathname==="/start"&&streamTimer===true){
  return new Response(new ReadableStream({start(controller){streamTimer=setTimeout(()=>{try{controller.enqueue(new TextEncoder().encode("{}"));controller.close();}catch{}},7500);}}),{headers:{"content-type":"application/json"}});
 }
 return fetch(request.url,{method:request.method,dispatcher:mock,redirect:"manual"});
}}));
const run=async mode=>{hits=[];const r=await mf.dispatchFetch("https://test.invalid/"+mode);assert.equal(r.status,200);return r.json();};
const reply=(status,body,headers={})=>pool.intercept({path:"/start",method:"GET"}).reply(status,body,{headers});
try{
 reply(200,{});assert.equal((await run("default")).status,200);assert.deepEqual(hits,["/start"]);console.log("T01 PASS");
 reply(200,{});const t03=await run("error");assert.ok((t03.status===200&&hits.length===1)||(t03.rejected&&hits.length===0));console.log("T03 observation",JSON.stringify({result:t03,hits:hits.length}));
 // Remove unused interceptor only when the runtime rejects before outbound.
 if(hits.length===0){assert.equal(mock.pendingInterceptors().length,1);await fetch("https://transport.invalid/start",{dispatcher:mock});}
 reply(302,"",{location:"https://transport.invalid/target"});pool.intercept({path:"/target",method:"GET"}).reply(200,{});
 assert.equal((await run("default")).status,200);assert.deepEqual(hits,["/start","/target"]);console.log("T04 PASS");
 reply(302,"",{location:"https://transport.invalid/target"});const t06=await run("error");assert.equal(t06.rejected,true);assert.ok(hits.length<=1);console.log("T06 observation",JSON.stringify({result:t06,hits:hits.length}));
 if(hits.length===0){assert.equal(mock.pendingInterceptors().length,1);await fetch("https://transport.invalid/start",{dispatcher:mock,redirect:"manual"});}
 streamTimer=true;const t09=await run("manual");assert.deepEqual(hits,["/start"]);assert.equal(t09.received,1);assert.equal(t09.stage,"JSON_PARSE");assert.equal(t09.timeout,true);assert.equal(t09.rejected,true);console.log("T09 PASS");
 mock.assertNoPendingInterceptors();
}finally{clearTimeout(streamTimer);await mf.dispose();await mock.close();}
