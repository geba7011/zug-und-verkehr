import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const node={value:"08:30",addEventListener(){}};
const nodes=new Map();
const context=vm.createContext({document:{getElementById:id=>{if(!nodes.has(id))nodes.set(id,{...node});return nodes.get(id);}},localStorage:{getItem:()=>null},location:{hostname:'localhost'},Intl,Date});
vm.runInContext(script.replace(/\}\)\(\);\s*$/, "globalThis.logic={berlinStamp,assessJourney,selectCandidates,germanDate,classifyDetail,searchStats,routeCoordinates,trafficSegments,trafficDelayLabel,selectableJourney,renderDeparture,normalizeBuffer,forecastArrival,applyForecast,forecastChoice,forecastRequest,countdownState,assessReturn,applyReturnForecast,bounded,selectReturnCandidates,returnWindows,loadReturnBoard,returnCountdownState,returnSelection,routeDriveMinutes};})();"),context);
const {berlinStamp:t,assessJourney:assess}=context.logic;
const day="2026-12-28";
const stamp=time=>t(day,time);
const event=(time,date=day)=>({scheduled:time,actual:time,scheduledDate:date,actualDate:date});
const journey=()=>({routeValidation:{hochheimFound:true,frankfurtFoundAfterHochheim:true},departure:event("08:01"),arrival:event("08:23")});
const run=(j=journey(),now="07:20",drive=21)=>assess(j,stamp("08:30"),stamp(now),drive);
test("normal journey and five minute buffer",()=>assert.equal(run()._leave,stamp("07:35")));
test("past train",()=>assert.equal(run(journey(),"08:02"),null));
test("unreachable train",()=>assert.equal(run(journey(),"07:36"),null));
test("cancelled train",()=>assert.equal(run({...journey(),cancellation:{journeyCancelled:true}}),null));
test("boarding forbidden",()=>assert.equal(run({...journey(),boardingAllowed:false}),null));
test("alighting forbidden",()=>assert.equal(run({...journey(),alightingAllowed:false}),null));
test("partial cancellation alone not exclusion",()=>assert.ok(run({...journey(),cancellation:{partCancelled:true}})));
test("delay does not extend deadline",()=>{const j=journey();j.departure.actual="08:05";assert.equal(run(j)._leave,stamp("07:35"));});
test("earlier departure reduces deadline",()=>{const j=journey();j.departure.actual="07:59";assert.equal(run(j)._leave,stamp("07:33"));});
test("late arrival excluded",()=>{const j=journey();j.arrival.actual="08:31";assert.equal(run(j),null);});
test("missing date excluded",()=>{const j=journey();delete j.arrival.actualDate;assert.equal(run(j),null);});
test("TomTom unavailable retains train without recommendation",()=>assert.equal(run(journey(),"07:20",null)._leave,null));
test("midnight journey",()=>{const j=journey();j.departure=event("23:55","2026-12-27");j.arrival=event("00:20");assert.ok(assess(j,stamp("00:30"),t("2026-12-27","23:00"),21));});
test("DST ambiguity and gap rejected",()=>{assert.ok(Number.isNaN(t("2026-10-25","02:30")));assert.ok(Number.isNaN(t("2026-03-29","02:30")));});
test("invalid calendar date rejected",()=>assert.ok(Number.isNaN(t("2026-02-30","08:00"))));

const select=context.logic.selectCandidates;
const item=(time,extra={})=>({ProductAtStop:{name:"S1"},date:day,time:time+":00",journeyToken:"original",...extra});
test("prefilter unreachable and past",()=>assert.equal(select([item("07:30"),item("07:50"),item("08:01")],stamp("08:30"),stamp("07:30"),21).candidates.length,1));
test("prefilter preserves original token and sorts latest first",()=>{const r=select([item("08:01"),item("08:15",{journeyToken:"exact.token"})],stamp("08:30"),stamp("07:20"),21);assert.equal(r.candidates[0].journeyToken,"exact.token");});
test("missing token marks incomplete",()=>assert.equal(select([item("08:01",{journeyToken:null})],stamp("08:30"),stamp("07:20"),21).missing,1));
test("cancelled string excluded",()=>assert.equal(select([item("08:01",{cancelled:"true"})],stamp("08:30"),stamp("07:20"),21).candidates.length,0));
test("delay does not extend prefilter deadline",()=>assert.equal(select([item("08:01",{rtDate:day,rtTime:"08:20:00"})],stamp("08:30"),stamp("07:36"),21).candidates.length,0));
test("candidate cap reported",()=>assert.equal(select(Array.from({length:25},()=>item("08:01")),stamp("08:30"),stamp("07:20"),21).truncated,1));
test("German date",()=>assert.equal(context.logic.germanDate(day),"28.12.2026"));

const classify=context.logic.classifyDetail, stats=context.logic.searchStats;
const noFrankfurt={status:"Fahrtverlauf erhalten, Zielhalt nicht eindeutig gefunden",hochheimFound:true,frankfurtFound:false,stopsFound:8};
test("F28 valid route without Frankfurt is excluded, not error",()=>assert.equal(classify(noFrankfurt)._excluded,"NO_FRANKFURT_STOP"));
test("F28 missing Hochheim remains error",()=>assert.throws(()=>classify({...noFrankfurt,hochheimFound:false})));
test("F28 empty stop list remains error",()=>assert.throws(()=>classify({...noFrankfurt,stopsFound:0})));
test("F28 unknown response remains error",()=>assert.throws(()=>classify({status:"RMV error"})));
test("F28 valid journey retained",()=>{const j=journey();assert.equal(classify({status:"success",journey:j}),j);});
test("F28 exclusions do not block recommendation",()=>{const j=journey();const r=stats([j,classify(noFrankfurt)],{missing:0,truncated:0},[j],[j]);assert.equal(r.incomplete,false);assert.equal(r.excluded,1);assert.equal(r.confirmed,1);});
test("F28 technical failure still blocks recommendation",()=>assert.equal(stats([{_error:"timeout"}],{missing:0,truncated:0},[],[]).incomplete,true));
test("F28 missing and truncated still block recommendation",()=>{for(const selection of [{missing:1,truncated:0},{missing:0,truncated:1}])assert.equal(stats([],selection,[],[]).incomplete,true);});
test("F28 statistics reconcile duplicates and unsuitable journeys",()=>{const j=journey();const r=stats([j,j,j,classify(noFrankfurt),{_error:"timeout"}],{missing:0,truncated:0},[j,j],[j]);assert.equal(r.checked,r.excluded+r.unsuitable+r.duplicates+r.confirmed+r.failed);});

const coords=context.logic.routeCoordinates;
test("route geometry preserves order",()=>assert.equal(JSON.stringify(coords([{lat:49.9,lon:8.2},{lat:50,lon:8.3}])),JSON.stringify([[49.9,8.2],[50,8.3]])));
test("missing or short geometry rejected",()=>{assert.equal(coords(null),null);assert.equal(coords([{lat:49,lon:8}]),null);});
test("invalid geometry rejected without joining gaps",()=>{assert.equal(coords([{lat:49,lon:8},{lat:91,lon:8}]),null);assert.equal(coords([{lat:49,lon:8},{lat:50,lon:"8"}]),null);});

const traffic=context.logic.trafficSegments;
test("traffic section preserves inclusive indices",()=>assert.equal(JSON.stringify(traffic([{sectionType:"TRAFFIC",startPointIndex:0,endPointIndex:2,magnitudeOfDelay:3}],3)),JSON.stringify([{start:0,end:2,severity:3}])));
test("traffic ignores missing and invalid sections",()=>{assert.equal(traffic(null,3).length,0);assert.equal(traffic([{sectionType:"TRAFFIC",startPointIndex:0,endPointIndex:3,magnitudeOfDelay:2}],3).length,0);});
test("traffic ignores nontraffic but preserves unknown severity",()=>assert.equal(traffic([{sectionType:"TOLL",startPointIndex:0,endPointIndex:2,magnitudeOfDelay:2},{sectionType:"TRAFFIC",startPointIndex:0,endPointIndex:2,magnitudeOfDelay:0}],3).length,1));

test("delay labels distinguish unknown and short delays",()=>{const f=context.logic.trafficDelayLabel;assert.equal(f(undefined),"Verzögerungsdauer unbekannt");assert.equal(f(30),"Unter 1 Min. Verzögerung");assert.equal(f(120),"2 Min. Verzögerung (aufgerundet)");});

test('alternative departure uses its own leave time',()=>{const j=journey();j.departure=event('07:47');j.arrival=event('08:18');const a=run(j,'07:00');assert.equal(a._leave,stamp('07:21'));assert.match(context.logic.renderDeparture(a,{},21,stamp('07:00')),/07:21/);});
test('expired or missing leave time cannot produce recommendation',()=>{assert.equal(context.logic.selectableJourney({_leave:null},0),false);assert.match(context.logic.renderDeparture(run(),{},21,stamp('07:36')),/nicht mehr erreichbar/);});

test('station buffer validates range and integer',()=>{const f=context.logic.normalizeBuffer;for(const x of [null,4,31,5.5,'bad'])assert.equal(f(x),5);assert.equal(f('15'),15);assert.equal(f(30),30);});
test('variable buffer changes leave and reachability',()=>{const a=assess(journey(),stamp('08:30'),stamp('07:00'),21,15);assert.equal(a._leave,stamp('07:25'));assert.equal(assess(journey(),stamp('08:30'),stamp('07:26'),21,15),null);assert.match(context.logic.renderDeparture(a,{},21,stamp('07:00'),15),/15 Minuten/);});

const {forecastArrival,applyForecast}=context.logic;
const forecastJourney=()=>run(journey(),"07:00",null);
const forecastData=()=>({backendRelease:"0.7.6",routingMode:"arriveAt",requestedArrival:"2026-12-28T06:54:00.000Z",route:{departureTime:"2026-12-28T07:28:08+01:00",arrivalTime:"2026-12-28T07:53:59+01:00",travelTimeSeconds:1551}});
test("forecast uses seven minute station buffer",()=>assert.equal(forecastArrival(forecastJourney(),7),stamp("07:54")));
test("forecast rounds departure down",()=>assert.equal(applyForecast(forecastJourney(),forecastData(),stamp("07:54"),stamp("07:00"))._leave,stamp("07:28")));
test("forecast marks expired departure unreachable",()=>assert.equal(applyForecast(forecastJourney(),forecastData(),stamp("07:54"),stamp("07:29"))._reachable,false));
test("forecast rejects mismatched requested arrival",()=>assert.throws(()=>applyForecast(forecastJourney(),forecastData(),stamp("07:55"),stamp("07:00"))));
test("forecast compensates one second late arrival",()=>{const d=forecastData();d.route.arrivalTime="2026-12-28T07:54:01+01:00";assert.equal(applyForecast(forecastJourney(),d,stamp("07:54"),stamp("07:00"))._leave,stamp("07:28"));});
test("forecast rejects large arrival offset",()=>{const d=forecastData();d.route.arrivalTime="2026-12-28T07:55:01+01:00";assert.throws(()=>applyForecast(forecastJourney(),d,stamp("07:54"),stamp("07:00")));});
test("forecast rejects legacy response",()=>{const d=forecastData();delete d.backendRelease;assert.throws(()=>applyForecast(forecastJourney(),d,stamp("07:54"),stamp("07:00")));});

 test("result count retains confirmed count before forecast filtering",()=>{assert.match(script,/const confirmedCount=unique\.length;[\s\S]*unique\.splice/);assert.match(script,/\$\{confirmedCount\} bestätigte Zugverbindungen/);});

test("partial forecast failure preserves valid choice",()=>{const j={_forecast:true,_leave:stamp("07:28")};assert.equal(context.logic.forecastChoice([{_forecastFailed:true},j],false,stamp("07:00")),1);assert.equal(context.logic.forecastChoice([j],true,stamp("07:00")),-1);assert.equal(context.logic.forecastChoice([j],false,stamp("07:29")),-1);});
test("temporary forecast failure retries once",async()=>{let n=0;assert.equal(await context.logic.forecastRequest(async()=>{if(++n===1)throw Error("HTTP 503");return 42;},10000,()=>0),42);assert.equal(n,2);});
test("invalid forecast does not retry",async()=>{let n=0;await assert.rejects(context.logic.forecastRequest(async()=>{n++;throw Error("HTTP 400");},10000,()=>0));assert.equal(n,1);});

const countdown=context.logic.countdownState;
test("cockpit countdown only on departure day",()=>assert.equal(countdown(stamp("07:30"),t("2026-12-27","07:00"),0).state,"future"));
test("cockpit countdown normal above fifteen minutes",()=>assert.equal(countdown(stamp("07:30"),stamp("07:14"),stamp("07:14")).state,"normal"));
test("cockpit countdown fifteen minute boundary",()=>assert.equal(countdown(stamp("07:30"),stamp("07:15"),stamp("07:15")).state,"soon"));
test("cockpit countdown five minute boundary",()=>assert.equal(countdown(stamp("07:30"),stamp("07:25"),stamp("07:25")).state,"urgent"));
test("cockpit countdown expires at departure",()=>assert.equal(countdown(stamp("07:30"),stamp("07:30"),stamp("07:25")).state,"expired"));
test("cockpit stale forecast warning",()=>assert.match(countdown(stamp("07:30"),stamp("07:20"),stamp("07:14")).label,/älter als 5 Min/));
test("cockpit timeline and arrival reserve",()=>{const j=applyForecast(forecastJourney(),forecastData(),stamp("07:54"),stamp("07:00"));const h=context.logic.renderDeparture(j,j._route,26,stamp("07:00"),7,stamp("08:30"));assert.match(h,/07:28 Uhr/);assert.match(h,/07:54/);assert.match(h,/08:23/);assert.match(h,/Gesamtreisezeit: 55 Min/);assert.match(h,/Ankunftsreserve: 7 Min/);});
test("cockpit recommendation prepended before details",()=>assert.match(script,/html = `<div id="departure-recommendation"[\s\S]*?\+ html;/));

test("cockpit highlights selected rail journey and platforms",()=>{const j=run(journey(),"07:00");j.displayNumber="RE4";j.departure.platform="2";j.arrival.platform="1";const h=context.logic.renderDeparture(j,{},21,stamp("07:00"));assert.match(h,/class="rail-highlight"/);assert.match(h,/RE4/);assert.match(h,/Gleis 2/);assert.match(h,/Gleis 1/);assert.match(h,/22 Min. Zugfahrt/);});

const back=context.logic.assessReturn,backForecast=context.logic.applyReturnForecast;
const returnJourney=()=>({line:"RE4",routeValidation:{hochheimFoundAfterFrankfurt:true},departure:event("17:00"),arrival:event("17:23")});
test("return journey direction and earliest departure",()=>{assert.equal(back(returnJourney(),stamp("16:55"),stamp("16:45"))._arr,stamp("17:23"));assert.equal(back(journey(),stamp("07:00"),stamp("06:00")),null);assert.equal(back(returnJourney(),stamp("17:01"),stamp("16:45")),null);});
test("return cancellation and boarding restrictions",()=>{for(const flags of [{explicitlyUnavailable:true},{boardingAllowed:false},{alightingAllowed:false},{cancellation:{arrivalCancelled:true}}])assert.equal(back({...returnJourney(),...flags},stamp("16:55"),stamp("16:45")),null);});
test("return delay does not extend boarding cutoff",()=>{const j=returnJourney();j.departure.actual="17:10";assert.equal(back(j,stamp("17:01"),stamp("16:45")),null);});
test("return missing arrival date rejected",()=>{const j=returnJourney();delete j.arrival.actualDate;assert.equal(back(j,stamp("16:55"),stamp("16:45")),null);});
const returnData=()=>({backendRelease:"0.7.7",direction:"return",routingMode:"departAt",requestedDeparture:new Date(stamp("17:28")).toISOString(),route:{departureTime:new Date(stamp("17:28")).toISOString(),arrivalTime:new Date(stamp("17:50")).toISOString(),travelTimeSeconds:1320}});
test("return forecast computes home arrival",()=>assert.equal(backForecast(returnJourney(),returnData(),stamp("17:28"))._home,stamp("17:50")));
test("return forecast rounds conservatively",()=>{const d=returnData();d.route.arrivalTime=new Date(stamp("17:50")+1000).toISOString();assert.equal(backForecast(returnJourney(),d,stamp("17:28"))._home,stamp("17:51"));});
test("return forecast rejects wrong direction or requested departure",()=>{for(const d of [{...returnData(),direction:"outbound"},{...returnData(),requestedDeparture:new Date(stamp("17:29")).toISOString()}])assert.throws(()=>backForecast(returnJourney(),d,stamp("17:28")));});
test("return forecast rejects inconsistent duration",()=>{const d=returnData();d.route.travelTimeSeconds=1000;assert.throws(()=>backForecast(returnJourney(),d,stamp("17:28")));});
test("return settings bounds",()=>{assert.equal(context.logic.bounded("",0,60,10),10);assert.equal(context.logic.bounded("0",0,60,10),0);assert.equal(context.logic.bounded("31",5,30,5),5);});
test("outbound accepts new backend release",()=>{const d=forecastData();d.backendRelease="0.7.7";assert.ok(applyForecast(forecastJourney(),d,stamp("07:54"),stamp("07:00"))._forecast);});

const returnSelect=context.logic.selectReturnCandidates;
const returnItem=(ref,extra={})=>item("17:00",{stopExtId:"3007010",JourneyDetailRef:{ref},...extra});
const board=(rows,station="3000010")=>({station,data:{result:{Departure:rows}}});
test("F46 duplicate boards do not exhaust detail cap",()=>{const rows=Array.from({length:15},(_,i)=>returnItem("ref"+i));const r=returnSelect([board(rows),board(rows,"3007010")],stamp("16:55"));assert.equal(r.candidates.length,15);assert.equal(r.duplicates,15);assert.equal(r.incomplete,false);assert.equal(r.candidates[0].station,"3007010");});
test("F46 distinct references and boarding stops retained",()=>{const r=returnSelect([board([returnItem("a"),returnItem("b"),returnItem("a",{stopExtId:"3000010"})])],stamp("16:55"));assert.equal(r.candidates.length,3);});
test("F46 capped or malformed board fails closed",()=>{for(const b of [board(Array.from({length:100},()=>returnItem("a"))),board(null),board([returnItem("a",{stopExtId:"unknown"})])])assert.equal(returnSelect([b],stamp("16:55")).incomplete,true);});

test("F47 windows cover 90 minutes per station",()=>{const w=context.logic.returnWindows(stamp("21:00"));assert.equal(w.length,6);assert.equal(w.reduce((n,x)=>n+x.duration,0),180);});
test("F47 capped board subdivides and preserves station errors",async()=>{const w=context.logic.returnWindows(stamp("21:00"))[0];const calls=[];const rows=await context.logic.loadReturnBoard(w,Infinity,async(p,q)=>{calls.push(q.duration);if(q.duration===30)return {backendRelease:"0.7.7",rawCount:102,limitReached:true,result:{Departure:[]}};return {backendRelease:"0.7.7",rawCount:2,limitReached:false,result:{Departure:[]}};});assert.equal(calls.join(","),"30,15,15");assert.equal(rows.length,2);const fail=await context.logic.loadReturnBoard(w,Infinity,async()=>{throw Error("HTTP 502");});assert.equal(fail[0].station,w.station);assert.equal(fail[0]._error,"HTTP 502");});

test("F48 future return countdown and access cutoff",()=>{const j={_dep:stamp("21:12"),_cutoff:stamp("21:12")};const f=context.logic.returnCountdownState;assert.equal(f(j,10,false,stamp("20:00"),t("2026-12-26","20:00")).state,"future");assert.equal(f(j,10,false,stamp("20:00"),stamp("21:02")).state,"expired");assert.match(f(j,10,true,stamp("20:55"),stamp("20:55")).label,/7 Min/);});
test("F48 selection uses same route for card and map",()=>{const j={line:"S1",_dep:stamp("21:12"),_arr:stamp("21:40"),_carStart:stamp("21:45"),_home:stamp("22:06"),departure:{},arrival:{},_route:{travelTimeSeconds:1201}};const a=context.logic.returnSelection(j);assert.equal(a.route,j._route);assert.match(a.html,/Autofahrt ca. 21 Min/);const b=context.logic.returnSelection({...j,_route:{travelTimeSeconds:1199},_home:stamp("22:05")});assert.match(b.html,/Autofahrt ca. 20 Min/);assert.equal(context.logic.routeDriveMinutes(b.route),20);assert.match(b.html,/22:05 Uhr/);});

test("F53 return card highlights train, platforms and midnight dates",()=>{const j={line:"S1",_dep:stamp("21:12"),_arr:stamp("21:40"),_carStart:stamp("21:45"),_home:stamp("22:06"),departure:{stationId:"3007010",platform:"102",platformChanged:true,delayMinutes:3},arrival:{platform:"1",delayMinutes:0},_route:{travelTimeSeconds:1201}};const h=context.logic.returnSelection(j).html;for(const value of ["Frankfurt Hbf tief","Gleis 102","Gleisänderung","28 Min. Zugfahrt","+3 Min. Verspätung","21:12 Uhr","22:06 Uhr"])assert.ok(h.includes(value),value);const midnight={...j,_dep:Date.parse("2026-12-26T22:50:00Z"),_arr:Date.parse("2026-12-26T23:10:00Z"),_carStart:Date.parse("2026-12-26T23:15:00Z"),_home:Date.parse("2026-12-26T23:36:00Z")};assert.match(context.logic.returnSelection(midnight).html,/23:50 Uhr <small class="return-date">26.12.2026/);});

test("F59 partial subway response reaches rail search only with confirmed feeder",async()=>{
 const source=readFileSync(new URL("../worker/worker.js",import.meta.url),"utf8");
 const preview=JSON.parse(source.match(/^const F55_HTML = (".*");$/m)[1]);
 const js=preview.match(/<script>([\s\S]*?)<\/script>/)[1];
 for(const hasFeeder of [true,false]){
  const elements=new Map(),calls=[];
  const now=Date.parse("2026-12-28T15:00:00Z");
  class FixedDate extends Date {static now(){return now;}}
  const ctx=vm.createContext({document:{getElementById:id=>{if(!elements.has(id))elements.set(id,{value:({returnMode:"plan",returnTime:"17:00",accessBuffer:"10",transferBuffer:"10",returnBuffer:"5"})[id]||"08:30",addEventListener(){}});return elements.get(id);}},localStorage:{getItem:()=>null},location:{origin:"https://preview.example.com"},Intl,Date:FixedDate,URL,AbortController,setTimeout,clearTimeout,fetch:async url=>{
   const p=new URL(url).pathname;calls.push(p);
   if(p==="/rmv-subway")return {ok:true,json:async()=>({version:"0.7.8-f55-dev1",incomplete:true,connections:hasFeeder?[{line:"U4",departure:{scheduledMs:now+3720000,actualMs:now+3720000},arrival:{actualMs:now+3900000}}]:[]})};
   return {ok:true,json:async()=>({version:"0.7.4",backendRelease:"0.7.7",rawCount:0,limitReached:false,result:{Departure:[]}})};
  }});
  vm.runInContext(js.replace(/\}\)\(\);\s*$/,"globalThis.run=checkReturn;})();"),ctx);
  await ctx.run();
  assert.equal(calls.includes("/rmv-departures"),hasFeeder);
  assert.match(elements.get("status").textContent,hasFeeder?/U-Bahn-Suchabdeckung unvollständig/:/keine geeignete bestätigte Verbindung/);
  assert.ok(!calls.includes("/tomtom-route"));
 }
});
