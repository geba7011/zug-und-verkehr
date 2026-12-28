import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(new URL("../release-tools/package.json",import.meta.url));
const {Miniflare}=require("miniflare");
let calls=0;
const mf=new Miniflare({modules:true,scriptPath:"worker/worker.js",compatibilityDate:"2026-12-19",bindings:{RMV_ACCESS_ID:"offline-secret",PREVIEW_AUTH_USER:"test",PREVIEW_AUTH_PASSWORD:"test-password-at-least-24-chars"},outboundService:async request=>{
 calls++;
 assert.equal(new URL(request.url).hostname,"www.rmv.de");
 return new Response(null,{status:302,headers:{Location:"https://blocked.invalid/offline-secret"}});
}});
try{
 const origin="https://preview.example.com";
 const response=await mf.dispatchFetch(origin+"/rmv-subway-diagnostics?date=2026-12-29&time=07:30",{method:"POST",headers:{Authorization:"Basic "+Buffer.from("test:test-password-at-least-24-chars").toString("base64"),Origin:origin,"X-RMV-Diagnostic":"session-v1"}});
 assert.equal(response.status,200);
 const raw=await response.text(),d=JSON.parse(raw);
 assert.equal(d.diagnosticVersion,"F57.10-v3");
 assert.equal(d.stopped,"REDIRECT_BLOCKED");
 assert.equal(d.requests,1);assert.equal(d.responsesReceived,1);assert.equal(calls,1);
 assert.ok(!raw.includes("offline-secret"));assert.ok(!raw.includes("blocked.invalid"));
 console.log("F57 workerd manual redirect regression PASS");
}finally{await mf.dispose();}
