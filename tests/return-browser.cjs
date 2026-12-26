const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
(async()=>{
 const browser=await chromium.launch({headless:true});
 try {
 const page=await browser.newPage({viewport:{width:768,height:1024}});
 await page.clock.setFixedTime(new Date("2026-12-26T19:00:00Z"));
 const html=fs.readFileSync("index.html","utf8");
 const day="2026-12-26", release="0.7.7",version="0.7.4";
 const rows=["20:20","20:50"].map((time,i)=>({ProductAtStop:{name:"S1"},stopExtId:"3007010",JourneyDetailRef:{ref:"ref"+i},date:day,time:time+":00",journeyToken:"token"+i}));
 const calls=[];
 await page.route("**/*",async route=>{
 const u=new URL(route.request().url()),p=u.searchParams;
 if(u.hostname==="test.invalid")return route.fulfill({contentType:"text/html",body:html});
 if(u.hostname!=="zug-verkehr-api.77versichert-drehung.workers.dev")return route.abort();
 calls.push(u.pathname+"?"+p.toString());
 let data;
 if(u.pathname==="/rmv-departures"){const selected=p.get("station")==="3007010"&&p.get("time")==="20:10"?[rows[0]]:p.get("station")==="3007010"&&p.get("time")==="20:40"?[rows[1]]:[];data={rawCount:selected.length,limitReached:false,result:{Departure:selected}};}
 else if(u.pathname==="/rmv-journey"){const i=Number(p.get("journeyToken").slice(-1)),event=time=>({actual:time,scheduled:time,actualDate:day,scheduledDate:day,platform:"1",delayMinutes:0});data={status:"success",journey:{line:"S1",routeValidation:{hochheimFoundAfterFrankfurt:true},departure:event(i?"20:50":"20:20"),arrival:event(i?"21:20":"20:50")}};}
 else if(u.pathname==="/tomtom-route"){const start=p.get("departAt"),ms=Date.parse(start),seconds=start.includes("20:25")?1199:1201;data={direction:"return",routingMode:"departAt",requestedDeparture:start,route:{departureTime:start,arrivalTime:new Date(ms+seconds*1000).toISOString(),travelTimeSeconds:seconds,distanceMeters:22100,points:[{lat:50.01,lon:8.35},{lat:49.88,lon:8.26}]}};}
 else throw Error("Unexpected request "+u.pathname);
 return route.fulfill({contentType:"application/json",headers:{"access-control-allow-origin":"*"},body:JSON.stringify({...data,version,backendRelease:release})});
 });
 await page.goto("https://test.invalid/");
 await page.locator("#returnTab").click();
 await page.locator("#accessBuffer").fill("10");
 await page.locator("#returnBuffer").fill("5");
 await page.locator("#returnBuffer").blur();
 await page.locator("#returnCheck").click();
 const buttons=page.locator("[data-return-index]");
 try { await buttons.nth(1).waitFor({state:"attached",timeout:10000}); await page.locator("summary").filter({hasText:"Alternative Zugverbindungen"}).click(); await buttons.nth(1).waitFor({state:"visible"}); } catch(e) { console.error("F49 status:",await page.locator("#status").innerText(),"API calls:",JSON.stringify(calls)); throw e; }
 assert.equal(await buttons.count(),2);
 const before=calls.length;
 for(const [i,minutes,home] of [[0,21,"21:16"],[1,20,"21:45"],[0,21,"21:16"]]){
 await buttons.nth(i).click();
 assert.equal(await buttons.nth(i).getAttribute("aria-pressed"),"true");
 assert.match(await page.locator("#returnHome").innerText(),new RegExp(home));
 assert.match(await page.locator("#returnRecommendation").innerText(),new RegExp("Autofahrt ca. "+minutes+" Min"));
 assert.match(await page.locator("#route-map-summary").textContent(),new RegExp(minutes+" Min"));
 assert.equal(await buttons.nth(1-i).getAttribute("aria-pressed"),"false");
 }
 for(const width of [320,375,430,768]){await page.setViewportSize({width,height:900});assert.equal(await page.locator(".return-clock").count(),2);assert.equal(await page.locator(".return-platform").count(),2);assert.equal(await page.locator(".return-alternative").count(),2);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"horizontal overflow at "+width);}
 assert.equal(calls.length,before);
 await page.locator("#route-map-panel summary").click();
 assert.equal(await page.locator("#route-map-panel").getAttribute("open"),"");
 assert.match(await page.locator("#route-map-summary").innerText(),/21 Min/);
 console.log("F49 browser DOM selection and map summary PASS");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
