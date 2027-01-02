import webpush from "web-push";
import {authorized,login,loginPage} from "./auth.js";
import {delayMs,validSubscription} from "./logic.js";
const json=(v,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"no-store"}});
export default {async fetch(req,env){
 const u=new URL(req.url);
 if(!env.TEST_USER || !env.TEST_PASSWORD || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return json({error:"Not configured"},503);
 if(u.pathname==="/login"&&req.method==="POST")return login(req,env);
 if(u.pathname==="/login"&&req.method==="GET")return loginPage();
 if(!authorized(req,env)){
 if(u.pathname.startsWith("/api/"))return json({error:"Authentication required"},401);
 if(req.method==="GET"&&["/","/index.html"].includes(u.pathname))return loginPage();
 return new Response("Authentication required",{status:401,headers:{"Cache-Control":"no-store"}});
 }
 if(u.pathname==="/api/key" && req.method==="GET") return json({key:env.VAPID_PUBLIC_KEY});
 if(u.pathname==="/api/reminder"){
 if(req.method!=="POST" && req.method!=="DELETE") return json({error:"Method"},405);
 if(req.headers.get("Origin")!==u.origin || req.headers.get("X-F70")!=="1") return json({error:"Origin"},403);
 return env.REMINDERS.get(env.REMINDERS.idFromName("single-test-device")).fetch(req);
 }
 return env.ASSETS.fetch(req);
}};
export class Reminder {
 constructor(ctx,env){this.ctx=ctx;this.env=env;}
 async fetch(req){
 const storage=this.ctx.storage;
 if(req.method==="DELETE"){await storage.deleteAlarm();await storage.delete("pending");return json({cancelled:true});}
 try {
 const body=await req.json();
 if(!validSubscription(body.subscription)) return json({error:"Apple subscription required"},400);
 const at=Date.now()+delayMs(body.delay);
 await storage.transaction(async tx=>{await tx.put("pending",{subscription:body.subscription,at});await tx.setAlarm(at);});
 return json({at});
 }catch{return json({error:"Invalid request or storage failure"},400);}
 }
 async alarm(){
 const storage=this.ctx.storage;
 const job=await storage.get("pending");
 if(!job)return;
 if(job.at>Date.now()){await storage.setAlarm(job.at);return;}
 // Consume before sending: at-most-once attempt, not guaranteed delivery.
 await storage.delete("pending");
 try {
 await webpush.sendNotification(job.subscription,JSON.stringify({title:"Zug & Verkehr – F70",body:"Test-Erinnerung: Jetzt aufbrechen!"}),{TTL:60,timeout:10000,vapidDetails:{subject:this.env.VAPID_SUBJECT,publicKey:this.env.VAPID_PUBLIC_KEY,privateKey:this.env.VAPID_PRIVATE_KEY}});
 console.log("F70 push accepted");
 }catch(e){console.log("F70 push failed",e.statusCode||"unknown");}
 }
}
