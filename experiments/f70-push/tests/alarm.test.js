import test from "node:test";
import assert from "node:assert/strict";
import webpush from "web-push";
import {Reminder} from "../src/worker.js";
const subscription={endpoint:"https://web.push.apple.com/test",keys:{p256dh:"A".repeat(87),auth:"A".repeat(22)}};
function fixture(){
 const map=new Map();let alarm=null;
 const storage={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v),delete:async k=>map.delete(k),setAlarm:async v=>{alarm=v},deleteAlarm:async()=>{alarm=null},transaction:async fn=>fn(storage)};
 const reminder=new Reminder({storage},{});
 const plan=delay=>reminder.fetch(new Request("https://test/api/reminder",{method:"POST",body:JSON.stringify({subscription,delay})}));
 return {storage,reminder,plan,alarm:()=>alarm};
}
test("schedule and replace",async()=>{const f=fixture();assert.equal((await f.plan(30)).status,200);const first=f.alarm();assert.equal((await f.plan(120)).status,200);assert.ok(f.alarm()>first);assert.equal((await f.storage.get("pending")).at,f.alarm());});
test("cancel pending",async()=>{const f=fixture();await f.plan(60);await f.reminder.fetch(new Request("https://test/api/reminder",{method:"DELETE"}));assert.equal(f.alarm(),null);assert.equal(await f.storage.get("pending"),undefined);});
test("invalid delay preserves existing reminder",async()=>{const f=fixture();await f.plan(60);const at=f.alarm();assert.equal((await f.plan(31)).status,400);assert.equal(f.alarm(),at);});
test("early alarm re-arms",async()=>{const f=fixture();await f.plan(300);const at=f.alarm();await f.reminder.alarm();assert.equal(f.alarm(),at);assert.ok(await f.storage.get("pending"));});
test("due alarm sends once; repeated alarm does not send",async()=>{const f=fixture();let calls=0;const original=webpush.sendNotification;webpush.sendNotification=async()=>{calls++};try{await f.storage.put("pending",{subscription,at:Date.now()-1});await f.reminder.alarm();await f.reminder.alarm();assert.equal(calls,1);assert.equal(await f.storage.get("pending"),undefined);}finally{webpush.sendNotification=original;}});
test("failed send consumes job without retry",async()=>{const f=fixture();let calls=0;const original=webpush.sendNotification;webpush.sendNotification=async()=>{calls++;throw Error("mock")};try{await f.storage.put("pending",{subscription,at:Date.now()-1});await f.reminder.alarm();await f.reminder.alarm();assert.equal(calls,1);}finally{webpush.sendNotification=original;}});
