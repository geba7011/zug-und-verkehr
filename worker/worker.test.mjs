import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source = await readFile(new URL('./worker.js', import.meta.url), 'utf8');
const {default: worker} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const call = (path, env = {}) => worker.fetch(new Request('https://example.test' + path), env);
test('health and retired DB routes', async () => {
  const r = await call('/health');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).version, '0.7.2');
  for (const p of ['/departures','/arrivals','/connections','/diagnostics']) assert.equal((await call(p)).status,404);
});
test('missing credentials', async () => {
  for (const p of ['/rmv-test','/rmv-departures','/rmv-journey','/tomtom-route']) assert.equal((await call(p)).status,500);
});
test('RMV location and departures with mocked upstream', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      assert.equal(url.hostname,'www.rmv.de');
      assert.equal(url.searchParams.get('accessId'),'dummy');
      if (url.pathname.endsWith('/departureBoard')) assert.equal(url.searchParams.get('id'),'3006998');
      return Response.json({Departure:[]});
    };
    for (const p of ['/rmv-test','/rmv-departures?date=2026-12-24&time=08:00']) assert.equal((await call(p,{RMV_ACCESS_ID:'dummy'})).status,200);
    assert.equal((await call('/rmv-departures?time=99:00',{RMV_ACCESS_ID:'dummy'})).status,400);
  } finally { globalThis.fetch = original; }
});
test('TomTom routing with mocked upstream', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      assert.equal(url.hostname,'api.tomtom.com');
      if (url.pathname.includes('/geocode/')) return Response.json({results:[{position:{lat:49.88,lon:8.27}}]});
      assert.equal(url.searchParams.get('traffic'),'true');
      return Response.json({routes:[{summary:{lengthInMeters:22935,travelTimeInSeconds:1215,trafficDelayInSeconds:0},legs:[]}]});
    };
    const r = await call('/tomtom-route',{TOMTOM_API_KEY:'dummy'});
    assert.equal(r.status,200);
    assert.equal((await r.json()).route.travelTimeSeconds,1215);
  } finally { globalThis.fetch = original; }
});

test('journey dates across midnight and explicit cancellation flags', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      if (url.pathname.endsWith('/departureBoard')) return Response.json({Departure:[{
        ProductAtStop:{name:'S1'},time:'23:47:00',date:'2026-12-24',
        JourneyDetailRef:{ref:'fixture'},cancelled:false
      }]});
      assert.ok(url.pathname.endsWith('/journeyDetail'));
      return Response.json({Stops:{Stop:[
        {extId:'3006998',depDate:'2026-12-24',depTime:'23:47:00',rtDepDate:'2026-12-25',rtDepTime:'00:02:00',depCancelled:false},
        {extId:'3007010',arrDate:'2026-12-25',arrTime:'00:18:00',arrCancelled:true}
      ]}});
    };
    const r = await call('/rmv-journey?date=2026-12-24&time=23:47&line=S1',{RMV_ACCESS_ID:'dummy'});
    assert.equal(r.status,200);
    const {journey:j} = await r.json();
    assert.equal(j.departure.scheduledDate,'2026-12-24');
    assert.equal(j.departure.actualDate,'2026-12-25');
    assert.equal(j.arrival.actualDate,'2026-12-25');
    assert.equal(j.cancellation.journeyCancelled,false);
    assert.equal(j.cancellation.departureCancelled,false);
    assert.equal(j.cancellation.arrivalCancelled,true);
    assert.equal(j.departure.scheduled,'23:47');
    assert.equal(j.departure.delayMinutes,15);
    assert.equal(j.scheduledDurationMinutes,31);
    assert.equal(j.durationMinutes,16);
    assert.equal(j.realtimeDurationMinutes,null);
  } finally { globalThis.fetch = original; }
});

test('invalid calendar dates rejected before upstream', async () => {
  for (const p of ['/rmv-departures?date=2026-02-30','/rmv-journey?date=2026-02-30&time=08:00&line=S1']) {
    assert.equal((await call(p,{RMV_ACCESS_ID:'dummy'})).status,400);
  }
});
test('mixed Unicode repair preserves valid text', async () => {
  const original=globalThis.fetch;
  try {
    globalThis.fetch=async()=>Response.json({name:'RÃ¶dermark – SÃœWEX, AlleestraÃŸe, gültig 🚆'});
    const r=await call('/rmv-test',{RMV_ACCESS_ID:'dummy'});
    assert.equal((await r.json()).result.name,'Rödermark – SÜWEX, Alleestraße, gültig 🚆');
  } finally {globalThis.fetch=original;}
});
test('Berlin DST and missing realtime dates', async () => {
  const original=globalThis.fetch;
  try {
    for (const [date,dep,arr,expected] of [
      ['2027-03-28','01:50','03:10',20],
      ['2027-10-31','02:10','03:10',null],
      ['2027-03-28','02:10','03:10',null]
    ]) {
      globalThis.fetch=async url=>Response.json(url.pathname.endsWith('/departureBoard')?{Departure:[{ProductAtStop:{name:'S1'},date,time:dep+':00',JourneyDetailRef:{ref:'fixture'}}]}:{Stops:{Stop:[{extId:'3006998',depDate:date,depTime:dep+':00',rtDepTime:dep+':00'},{extId:'3007010',arrDate:date,arrTime:arr+':00'}]}});
      const r=await call('/rmv-journey?date='+date+'&time='+dep+'&line=S1',{RMV_ACCESS_ID:'dummy'});
      assert.equal(r.status,200);
      const j=(await r.json()).journey;
      assert.equal(j.scheduledDurationMinutes,expected);
      assert.equal(j.departure.actualDate,null);
      assert.equal(j.durationMinutes,null);
      assert.equal(j.cancellation.journeyCancelled,null);
    }
  } finally {globalThis.fetch=original;}
});

test('partial cancellation and endpoint boarding restrictions', async () => {
  const original=globalThis.fetch;
  try {
    for (const [board,detail,dep,arr,expected] of [
      [{partCancelled:true},{},{},{},false],
      [{cancelled:true},{},{},{},true],
      [{},{cancelled:true},{},{},true],
      [{},{},{rtBoarding:false,boarding:true},{},true],
      [{},{},{},{rtAlighting:false,alighting:true},true],
      [{},{},{rtBoarding:true,boarding:false},{},false],
      [{},{},{cancelled:true},{},true],
      [{},{},{},{cancelled:true},true]
    ]) {
      globalThis.fetch=async url=>Response.json(url.pathname.endsWith('/departureBoard')?{Departure:[{ProductAtStop:{name:'S1'},date:'2026-12-24',time:'08:00:00',JourneyDetailRef:{ref:'fixture'},...board}]}:{...detail,Stops:{Stop:[{extId:'3006998',depDate:'2026-12-24',depTime:'08:00:00',...dep},{extId:'3007010',arrDate:'2026-12-24',arrTime:'08:31:00',...arr}]}});
      const r=await call('/rmv-journey?date=2026-12-24&time=08:00&line=S1',{RMV_ACCESS_ID:'dummy'});
      assert.equal(r.status,200);
      const j=(await r.json()).journey;
      assert.equal(j.explicitlyUnavailable,expected);
      if(board.partCancelled) assert.equal(j.cancellation.partCancelled,true);
    }
  } finally {globalThis.fetch=original;}
});
