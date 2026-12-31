import test from "node:test";import assert from "node:assert/strict";import {delayMs,validSubscription} from "../src/logic.js";
test("allowed delays",()=>{for(const n of [0,30,60,120,300])assert.equal(delayMs(n),Math.max(1000,n*1000));});
test("reject invalid delays",()=>{for(const n of [-1,31,"60",null,Infinity])assert.throws(()=>delayMs(n));});
const sub={endpoint:"https://web.push.apple.com/test",keys:{p256dh:"A".repeat(87),auth:"A".repeat(22)}};
test("Apple endpoint",()=>assert.equal(validSubscription(sub),true));
test("reject foreign endpoints",()=>{for(const endpoint of ["https://evil.example","http://web.push.apple.com","https://web.push.apple.com.evil.example","https://user@web.push.apple.com","https://web.push.apple.com:444"])assert.equal(validSubscription({...sub,endpoint}),false);});
test("reject missing keys",()=>assert.equal(validSubscription({endpoint:sub.endpoint}),false));
