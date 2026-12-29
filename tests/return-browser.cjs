const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
async function f55(){
 const browser=await chromium.launch({headless:true});
 try{
 const page=await browser.newPage({viewport:{width:768,height:1024}});
 await page.clock.setFixedTime(new Date("2026-12-28T16:00:00Z"));
 const html=fs.readFileSync("index.html","utf8");
 const day="2026-12-28",t=m=>Date.parse(day+"T16:00:00Z")+m*60000;
 const u=(line,dep,arr)=>({line,departure:{scheduledMs:t(dep),actualMs:t(dep),source:"schedule"},arrival:{actualMs:t(arr),source:"schedule"}});
 const rows=[{ProductAtStop:{name:"S1"},stopExtId:"3007010",JourneyDetailRef:{ref:"ref0"},date:day,time:"17:30:00",journeyToken:"token0"},{ProductAtStop:{name:"RE4"},stopExtId:"3000010",JourneyDetailRef:{ref:"ref1"},date:day,time:"17:40:00",journeyToken:"token1"}];
 let incomplete=false,onlyU4=false,collision=false,late=false,lateIncomplete=false;const calls=[];
 await page.route("**/*",async route=>{
 const url=new URL(route.request().url()),p=url.searchParams;
 if(url.hostname==="test.invalid")return route.fulfill({contentType:"text/html",body:html});
 if(url.hostname!=="zug-verkehr-api.77versichert-drehung.workers.dev")return route.abort();
 calls.push(url.pathname);let data;
 if(url.pathname==="/rmv-subway")data={version:"0.7.8-f55-dev1",incomplete:incomplete||(lateIncomplete&&p.get("time")!=="17:10"),connections:late&&p.get("time")!=="17:10"?[u("U4",52,55)]:onlyU4?[u("U4",12,15)]:[u("U4",12,15),u("U5",22,25)]};
 else if(url.pathname==="/rmv-departures"){const selected=rows.filter(x=>x.stopExtId===p.get("station")&&p.get("time")==="17:25");if(late&&p.get("station")==="3007010"&&p.get("time")==="17:55")selected.push({...rows[0],time:"18:10:00",journeyToken:"token3",JourneyDetailRef:{ref:"ref3"}});if(collision&&selected.some(x=>x.journeyToken==="token1"))selected.push({...rows[1],journeyToken:"token2",JourneyDetailRef:{ref:"ref2"}});data={backendRelease:"0.7.7",rawCount:selected.length,limitReached:false,result:{Departure:selected}};}
 else if(url.pathname==="/rmv-journey"){const i=Number(p.get("journeyToken").slice(-1)),event=time=>({actual:time,scheduled:time,actualDate:day,scheduledDate:day,platform:"1",delayMinutes:0});data={status:"success",journey:{line:i===3?"S1":i?"RE4":"S1",productNumber:i===3?"S1-late":i?"RE"+i:"S1",rmvMatchId:"match"+i,routeValidation:{hochheimFoundAfterFrankfurt:true},departure:event(i===3?"18:10":i?"17:40":"17:30"),arrival:event(i===3?"18:40":i?"18:02":"18:05")}};}
 else if(url.pathname==="/tomtom-route"){const start=p.get("departAt"),ms=Date.parse(start);data={backendRelease:"0.7.7",direction:"return",routingMode:"departAt",requestedDeparture:start,route:{departureTime:start,arrivalTime:new Date(ms+1200000).toISOString(),travelTimeSeconds:1200,distanceMeters:22100,points:[{lat:50.01,lon:8.35},{lat:49.88,lon:8.26}]}};}
 else throw Error("Unexpected request "+url.pathname);
 return route.fulfill({contentType:"application/json",headers:{"access-control-allow-origin":"*"},body:JSON.stringify({version:"0.7.4",...data})});
 });
 await page.goto("https://test.invalid/app-f55");
 await page.locator("#returnTab").click();
 await page.locator("#returnCheck").click();
 try{await page.locator("#returnHome").waitFor({timeout:10000});}catch(e){console.error("F55 status",await page.locator("#status").innerText(),calls);throw e;}
 assert.match(await page.locator("#returnHome").innerText(),/18:27/);
 assert.match(await page.locator("#returnRecommendation").innerText(),/U5/);
 assert.match(await page.locator("#returnRecommendation").innerText(),/RE4/);
 assert.match(await page.locator("#returnCountdown").innerText(),/12 Min/);
 await page.locator("summary").filter({hasText:"Alternative Zugverbindungen"}).click();
 const buttons=page.locator("[data-return-index]");assert.equal(await buttons.count(),2);assert.match(await buttons.nth(0).innerText(),/U-Bahn ab 17:22/);assert.match(await buttons.nth(1).innerText(),/U-Bahn ab 17:12/);
 await buttons.nth(1).click();assert.match(await page.locator("#returnHome").innerText(),/18:30/);assert.match(await page.locator("#returnCountdown").innerText(),/2 Min/);assert.match(await page.locator("#returnRecommendation").innerText(),/Echtzeitdaten teilweise oder vollständig nicht verfügbar/);await buttons.nth(0).click();assert.match(await page.locator("#returnCountdown").innerText(),/12 Min/);
 collision=true;await page.locator("#returnCheck").click();await page.locator("#returnHome").waitFor();assert.equal(await buttons.count(),3);collision=false;onlyU4=true;await page.locator("#returnCheck").click();await page.locator("#returnHome").waitFor();assert.match(await page.locator("#returnRecommendation").innerText(),/U4/);
 late=true;await page.locator("#returnCheck").click();await page.locator("#returnHome").waitFor();assert.equal(await buttons.count(),3);assert.match(await buttons.nth(2).textContent(),/U-Bahn ab 17:52/);lateIncomplete=true;await page.locator("#returnCheck").click();await page.getByText("Keine vollständige Optimierung.",{exact:false}).waitFor();assert.equal(await page.locator("#returnHome").count(),1);late=false;lateIncomplete=false;
 incomplete=true;await page.locator("#returnCheck").click();await page.getByText("Keine vollständige Optimierung.",{exact:false}).waitFor();assert.equal(await page.locator("#returnHome").count(),1);
 console.log("F55 browser integrated return chain PASS");
 }finally{await browser.close();}
}

f55().catch(e=>{console.error(e);process.exitCode=1;});
