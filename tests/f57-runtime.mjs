import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(new URL("../release-tools/package.json",import.meta.url));
const {Miniflare,convertV4MiniflareOptions}=require("miniflare");
const {MockAgent}=require("undici");
const mock=new MockAgent();mock.disableNetConnect();
const pool=mock.get("https://www.rmv.de");
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:"worker/worker.js",compatibilityDate:"2026-12-19",bindings:{RMV_ACCESS_ID:"offline-secret",PREVIEW_AUTH_USER:"test",PREVIEW_AUTH_PASSWORD:"test-password-at-least-24-chars"},outboundService:async request=>{const {fetch}=require("undici");return fetch(request.url,{method:request.method,dispatcher:mock,redirect:"manual"});}}));
const origin="https://preview.example.com",path="/rmv-subway-diagnostics?date=2026-12-29&time=07:30";
const headers={Authorization:"Basic "+Buffer.from("test:test-password-at-least-24-chars").toString("base64"),Origin:origin,"X-RMV-Diagnostic":"session-v1"};
const intercept=()=>pool.intercept({method:"GET",path:/^\/hapi\/departureBoard\?/});
const run=async()=>{const r=await mf.dispatchFetch(origin+path,{method:"POST",headers});assert.equal(r.status,200);const raw=await r.text();assert.ok(!raw.includes("offline-secret"));assert.ok(!raw.includes("blocked.invalid"));const d=JSON.parse(raw);assert.equal(d.diagnosticVersion,"F57.10-v3");assert.equal(d.validationComplete,false);return d;};
try{
 assert.equal((await mf.dispatchFetch(origin+path,{method:"POST"})).status,401);
 for(const status of [301,302,303,307,308]){
  intercept().reply(status,"",{headers:{location:"https://blocked.invalid/offline-secret"}});
  const d=await run();assert.equal(d.stopped,"REDIRECT_BLOCKED");assert.equal(d.failure.httpStatus,status);assert.equal(d.requests,1);assert.equal(d.responsesReceived,1);
 }
 for(const status of [403,429,500]){intercept().reply(status,"");const d=await run();assert.equal(d.stopped,"HTTP_"+status);assert.equal(d.requests,1);}
 // The Miniflare outbound bridge translates a rejected Node fetch into HTTP 500.
 intercept().replyWithError(new Error("offline-secret"));const bridge=await run();assert.equal(bridge.stopped,"HTTP_500");assert.equal(bridge.requests,1);assert.equal(bridge.responsesReceived,1);
 console.log("R05 bridge rejection mapped to HTTP 500; direct rejection covered by Node test");
 intercept().reply(200,"invalid offline-secret");assert.equal((await run()).stopped,"INVALID_JSON");
 intercept().reply(200,{});assert.equal((await run()).stopped,"INVALID_BOARD");
 intercept().reply(200,{Departure:Array.from({length:50},()=>({}))});const cap=await run();assert.equal(cap.stopped,"BOARD_CAP");assert.equal(cap.requests,1);
 intercept().reply(200,{Departure:[]}).times(4);const ok=await run();assert.equal(ok.complete,true);assert.equal(ok.requests,4);assert.equal(ok.responsesReceived,4);assert.equal(ok.windows.length,4);
 const row={ProductAtStop:{name:"U4"},date:"2026-12-29",time:"07:35:00",JourneyDetailRef:{ref:"offline-reference"}};
 intercept().reply(200,{Departure:[row]}).times(4);
 pool.intercept({method:"GET",path:/^\/hapi\/journeyDetail\?/}).reply(200,{});
 const detail=await run();assert.equal(detail.stopped,"INVALID_STOPS");assert.equal(detail.requests,5);
 intercept().reply(200,{Departure:[]}).delay(7000);
 const timeout=await run();assert.equal(timeout.stopped,"UPSTREAM_TIMEOUT");assert.equal(timeout.requests,1);assert.equal(timeout.responsesReceived,0);assert.equal(timeout.failure.stage,"FETCH");assert.equal(timeout.failure.operation,"departureBoard");
 intercept().reply(200,{Departure:[row,{...row,JourneyDetailRef:{ref:"offline-reference-2"}}]}).delay(5100).times(4);
 pool.intercept({method:"GET",path:/^\/hapi\/journeyDetail\?/}).reply(200,{Stops:{Stop:[]}}).delay(5100);
 const deadline=await run();assert.equal(deadline.stopped,"BUDGET_OR_DEADLINE");assert.equal(deadline.requests,5);
 mock.assertNoPendingInterceptors();
 console.log("F57 workerd offline regression PASS");
}finally{await mf.dispose();}
