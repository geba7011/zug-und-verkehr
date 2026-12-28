import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source = await readFile(new URL('./worker.js', import.meta.url), 'utf8');
const {default: worker} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const call = (path, env = {}) => worker.fetch(new Request('https://zug-verkehr-api.77versichert-drehung.workers.dev' + path), env);
test('health and retired DB routes', async () => {
  const r = await call('/health');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).version, '0.7.4');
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

test('preview authentication fails closed before any upstream call', async () => {
  const host='release-frontend-0-8-3-zug-verkehr-api.77versichert-drehung.workers.dev';
  const env={PREVIEW_AUTH_USER:'tester',PREVIEW_AUTH_PASSWORD:'fixture-only-long-password-123',RMV_ACCESS_ID:'dummy',TOMTOM_API_KEY:'dummy'};
  const auth='Basic '+Buffer.from(env.PREVIEW_AUTH_USER+':'+env.PREVIEW_AUTH_PASSWORD).toString('base64');
  const req=(path,authorization,method='GET',hostname=host,scheme='https')=>new Request(scheme+'://'+hostname+path,{method,headers:authorization?{Authorization:authorization}:{}});
  const original=globalThis.fetch;
  let calls=0;
  try {
    globalThis.fetch=async()=>{calls++;return Response.json({Departure:[]});};
    for(const path of ['/health','/rmv-test','/rmv-departures','/rmv-journey','/tomtom-route','/departures','/unknown']){
      const r=await worker.fetch(req(path),env);
      assert.equal(r.status,401);
      assert.match(r.headers.get('WWW-Authenticate'),/^Basic /);
      assert.equal(r.headers.get('Cache-Control'),'no-store');
    }
    for(const bad of ['Bearer abc','Basic !!!','Basic YQ==','Basic '+Buffer.from('tester:wrong').toString('base64')]){
      assert.equal((await worker.fetch(req('/health',bad),env)).status,401);
    }
    for(const config of [{},{...env,PREVIEW_AUTH_PASSWORD:''},{...env,PREVIEW_AUTH_PASSWORD:'short'},{...env,PREVIEW_AUTH_USER:'bad:user'}]){
      assert.equal((await worker.fetch(req('/health',auth),config)).status,401);
    }
    assert.equal((await worker.fetch(req('/health',null,'OPTIONS'),env)).status,401);
    assert.equal((await worker.fetch(req('/health',auth,'GET',host,'http'),env)).status,403);
    assert.equal((await worker.fetch(req('/health',null,'GET','zug-verkehr-api.77versichert-drehung.workers.dev.example.test'),env)).status,401);
    assert.equal(calls,0);
    const ok=await worker.fetch(req('/health',auth),env);
    assert.equal(ok.status,200);
    assert.equal((await ok.json()).version,'0.7.4');
    assert.equal(ok.headers.get('Cache-Control'),'no-store');
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'),null);
    assert.equal((await worker.fetch(req('/rmv-test',auth),env)).status,200);
    assert.equal(calls,1);
    assert.equal((await worker.fetch(req('/departures',auth),env)).status,404);
    const prod=await call('/health',env);
    assert.equal(prod.status,200);
    assert.equal(prod.headers.get('Access-Control-Allow-Origin'),'*');
  } finally {globalThis.fetch=original;}
});

test('preview app is authenticated, same origin and matches frontend snapshot', async()=>{
  const base='https://release-frontend-0-8-3-zug-verkehr-api.77versichert-drehung.workers.dev';
  const env={PREVIEW_AUTH_USER:'tester',PREVIEW_AUTH_PASSWORD:'fixture-only-long-password-123'};
  const auth='Basic '+Buffer.from(env.PREVIEW_AUTH_USER+':'+env.PREVIEW_AUTH_PASSWORD).toString('base64');
  assert.equal((await worker.fetch(new Request(base+'/app'),env)).status,401);
  assert.equal((await call('/app',env)).status,404);
  const response=await worker.fetch(new Request(base+'/app',{headers:{Authorization:auth}}),env);
  assert.equal(response.status,200);
  assert.match(response.headers.get('Content-Type'),/^text\/html/);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),null);
  assert.match(response.headers.get('Content-Security-Policy'),/connect-src 'self'/);
  assert.equal(response.headers.get('Content-Security-Policy'),"default-src 'none'; script-src 'unsafe-inline' https://unpkg.com/leaflet@1.9.4/dist/leaflet.js; style-src 'unsafe-inline' https://unpkg.com/leaflet@1.9.4/dist/leaflet.css; img-src https://tile.openstreetmap.org https://unpkg.com/leaflet@1.9.4/dist/images/ data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  const expected=await readFile(new URL('./fixtures/preview-0.9.4.txt',import.meta.url),'utf8');
  assert.equal(await response.text(),expected);
});

test('signed journey reference avoids redundant board and rejects tampering', async()=>{
 const original=globalThis.fetch;
 const env={RMV_ACCESS_ID:'dummy'};
 let calls=[];
 try{
 globalThis.fetch=async(url,options)=>{
 calls.push(url.pathname);
 assert.ok(options.signal);
 if(url.pathname.endsWith('/departureBoard')) return Response.json({Departure:[{ProductAtStop:{name:'S1'},date:'2026-12-25',time:'08:00:00',JourneyDetailRef:{ref:'fixture'},cancelled:true}]});
 assert.equal(url.searchParams.get('id'),'fixture');
 return Response.json({Stops:{Stop:[{extId:'3006998',depDate:'2026-12-25',depTime:'08:00:00'},{extId:'3007010',arrDate:'2026-12-25',arrTime:'08:31:00'}]}});
 };
 const board=await (await call('/rmv-departures?date=2026-12-25&time=08:00',env)).json();
 const token=board.result.Departure[0].journeyToken;
 assert.ok(token);
 const path='/rmv-journey?date=2026-12-25&time=08:00&line=S1&journeyToken=';
 const response=await call(path+token,env);
 assert.equal(response.status,200);
 assert.equal((await response.json()).journey.explicitlyUnavailable,true);
 assert.equal(calls.length,2);
 for(const p of [path+'x'+token,path.replace('line=S1','line=RE4')+token,path.replace('08:00','08:01')+token]){
 assert.equal((await call(p,env)).status,400);
 }
 assert.equal((await call(path+token,{RMV_ACCESS_ID:'different'})).status,400);
 const now=Date.now;
 try{Date.now=()=>now()+601000;assert.equal((await call(path+token,env)).status,400);}finally{Date.now=now;}
 assert.equal(calls.length,2);
 }finally{globalThis.fetch=original;}
});
test('upstream failures are sanitized and timeout has distinct status',async()=>{
 const original=globalThis.fetch;
 try{
 for(const [name,status,code] of [['TimeoutError',504,'UPSTREAM_TIMEOUT'],['Error',502,'UPSTREAM_FAILURE']]){
 globalThis.fetch=async()=>{const e=new Error('secret must not leak');e.name=name;throw e;};
 for(const [path,env,stage] of [['/rmv-departures',{RMV_ACCESS_ID:'dummy'},'rmv.departureBoard'],['/tomtom-route',{TOMTOM_API_KEY:'dummy'},'tomtom.geocode']]){
 const r=await call(path,env);assert.equal(r.status,status);
 const data=await r.json();assert.equal(data.code,code);assert.equal(data.stage,stage);assert.ok(!JSON.stringify(data).includes('secret must not leak'));
 }
 }
 }finally{globalThis.fetch=original;}
});

test('integration runner is preview-only, authenticated and syntactically valid', async()=>{
 const host='https://release-frontend-0-8-3-zug-verkehr-api.77versichert-drehung.workers.dev';
 const env={PREVIEW_AUTH_USER:'tester',PREVIEW_AUTH_PASSWORD:'a-long-test-password-123456789'};
 assert.equal((await call('/tests')).status,404);
 assert.equal((await worker.fetch(new Request(host+'/tests'),env)).status,401);
 const headers={Authorization:'Basic '+btoa(env.PREVIEW_AUTH_USER+':'+env.PREVIEW_AUTH_PASSWORD)};
 const r=await worker.fetch(new Request(host+'/tests',{headers}),env);
 assert.equal(r.status,200);
 assert.equal(r.headers.get('cache-control'),'no-store');
 assert.match(r.headers.get('content-security-policy'),/connect-src 'self'/);
 assert.equal(r.headers.get('access-control-allow-origin'),null);
 const html=await r.text();
 const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
 const vm=await import('node:vm');
 new vm.Script(script);
 const health=await (await call('/health')).json();
 assert.ok(script.includes('const EXPECTED_BACKEND_RELEASE='+JSON.stringify(health.backendRelease)+';'));
 assert.ok(script.includes('r.data.backendRelease===EXPECTED_BACKEND_RELEASE'));
 assert.ok(script.includes('backendRelease:r.data.backendRelease||null'));
 assert.ok(!script.includes('__EXPECTED_BACKEND_RELEASE__'));
 assert.ok(script.includes('params.set("journeyToken",candidate.journeyToken)'));
 assert.equal((await worker.fetch(new Request(host+'/tests',{headers,method:'POST'}),env)).status,404);
});

test('forecast opt-in and legacy protocol',async()=>{
 const original=globalThis.fetch;
 const arrival=new Date(Math.floor(Date.now()/1000)*1000+86400000).toISOString().replace('.000Z','Z');
 const path='/tomtom-route?arriveAt='+encodeURIComponent(arrival);
 let calls=0, invalid=0;
 try{
 globalThis.fetch=async url=>{
 calls++;
 if(url.pathname.includes('/geocode/'))return Response.json({results:[{position:{lat:49.88,lon:8.27}}]});
 assert.equal(url.searchParams.get('arriveAt'),arrival);
 return Response.json({routes:[{summary:{travelTimeInSeconds:1200,departureTime:new Date(Date.parse(arrival)-1200000).toISOString(),arrivalTime:invalid?new Date(Date.parse(arrival)+invalid).toISOString():arrival,historicTrafficTravelTimeInSeconds:1200},legs:[]}]});
 };
 const env={TOMTOM_API_KEY:'dummy'};
 for(const v of ['','bad','2020-01-01T00:00:00Z',new Date(Date.now()+9*86400000).toISOString().replace(/\.\d+Z$/,'Z')])assert.equal((await call('/tomtom-route?arriveAt='+encodeURIComponent(v),env)).status,400);
 assert.equal(calls,0);
 const response=await call(path,env);assert.equal(response.status,200);
 const data=await response.json();assert.equal(data.version,'0.7.4');assert.equal(data.backendRelease,'0.7.6');assert.equal(data.implementationRelease,'0.7.7');assert.equal(data.routingMode,'arriveAt');
 const negotiated=await (await call(path+'&forecastContract=0.7.7',env)).json();assert.equal(negotiated.backendRelease,'0.7.7');assert.equal(negotiated.implementationRelease,'0.7.7');assert.deepEqual(negotiated.route,data.route);
 const unknown=await (await call(path+'&forecastContract=unknown',env)).json();assert.equal(unknown.backendRelease,'0.7.6');
 invalid=1000;assert.equal((await call(path,env)).status,200);
 invalid=61000;const rejected=await call(path,env);assert.equal(rejected.status,502);assert.equal((await rejected.json()).reason,'ARRIVAL_OFFSET');
 assert.equal((await (await call('/health')).json()).backendRelease,'0.7.7');
 }finally{globalThis.fetch=original;}
});

test('return boards, signed station binding and reverse stop order',async()=>{
 const original=globalThis.fetch,env={RMV_ACCESS_ID:'dummy'};
 let boardId,reverse=false,blocked=false;
 try{
 globalThis.fetch=async url=>{
 if(url.pathname.endsWith('/departureBoard')){boardId=url.searchParams.get('id');return Response.json({Departure:[{stopExtId:boardId,ProductAtStop:{name:'S1'},date:'2026-12-28',time:'17:00:00',JourneyDetailRef:{ref:'fixture'}}]});}
 const stops=[{extId:boardId,depDate:'2026-12-28',depTime:'17:00:00',depTrack:'102'},{extId:'3006998',arrDate:'2026-12-28',arrTime:'17:31:00',alighting:!blocked}];
 return Response.json({Stops:{Stop:reverse?stops.reverse():stops}});
 };
 for(const station of ['3000010','3007010']){
 const suffix='&direction=return&station='+station;
 const board=await (await call('/rmv-departures?date=2026-12-28&time=17:00'+suffix,env)).json();
 assert.equal(board.stationId,station);assert.equal(boardId,station);
 const token=board.result.Departure[0].journeyToken;
 const path='/rmv-journey?date=2026-12-28&time=17:00&line=S1&journeyToken='+token;
 const response=await call(path+suffix,env);assert.equal(response.status,200);
 const j=(await response.json()).journey;
 assert.equal(j.routeValidation.hochheimFoundAfterFrankfurt,true);assert.equal(j.arrival.stationId,'3006998');assert.equal(j.durationMinutes,31);
 assert.equal((await call(path,env)).status,400);
 assert.equal((await call(path+'&direction=return&station='+(station==='3000010'?'3007010':'3000010'),env)).status,400);
 reverse=true;assert.equal((await (await call(path+suffix,env)).json()).journey,undefined);reverse=false;
 blocked=true;assert.equal((await (await call(path+suffix,env)).json()).journey.explicitlyUnavailable,true);blocked=false;
 }
 assert.equal((await call('/rmv-departures?direction=return&station=3006998',env)).status,400);
 }finally{globalThis.fetch=original;}
});
test('return routing departure forecast and reversed coordinates',async()=>{
 const original=globalThis.fetch,env={TOMTOM_API_KEY:'dummy'};
 const ms=Math.floor(Date.now()/1000)*1000+86400000,stamp=new Date(ms).toISOString().replace('.000Z','Z');
 let offset=0,calls=0;
 try{
 globalThis.fetch=async url=>{
 calls++;
 if(url.pathname.includes('/geocode/'))return Response.json({results:[{position:{lat:49.88,lon:8.27}}]});
 assert.ok(url.pathname.includes('50.00435,8.34953:49.88,8.27'));
 assert.equal(url.searchParams.get('departAt'),stamp);assert.equal(url.searchParams.has('arriveAt'),false);
 return Response.json({routes:[{summary:{travelTimeInSeconds:1200,departureTime:new Date(ms+offset).toISOString(),arrivalTime:new Date(ms+offset+1200000).toISOString()},legs:[]}]});
 };
 const path='/tomtom-route?direction=return&departAt='+encodeURIComponent(stamp);
 for(const p of ['/tomtom-route?direction=return&departAt=bad','/tomtom-route?departAt='+stamp,path+'&arriveAt='+stamp,path+'&direction=return'])assert.equal((await call(p,env)).status,400);
 assert.equal(calls,0);
 const r=await call(path,env);assert.equal(r.status,200);const d=await r.json();
 assert.equal(d.routingMode,'departAt');assert.equal(d.requestedDeparture,new Date(ms).toISOString());assert.equal(d.origin.position.lat,50.00435);assert.equal(d.destination.position.lat,49.88);
 offset=1000;assert.equal((await call(path,env)).status,200);
 offset=61000;const bad=await call(path,env);assert.equal(bad.status,502);assert.equal((await bad.json()).reason,'DEPARTURE_OFFSET');
 }finally{globalThis.fetch=original;}
});

test('F46 grouped Frankfurt board uses actual stop and compact diagnostics',async()=>{
 const original=globalThis.fetch,env={RMV_ACCESS_ID:'dummy'};
 try{
 const item={stopExtId:'3007010',ProductAtStop:{name:'S1'},date:'2026-12-28',time:'17:00:00',JourneyDetailRef:{ref:'fixture'}};
 globalThis.fetch=async url=>url.pathname.endsWith('/departureBoard')?Response.json({Departure:[item,{...item,stopExtId:'unknown'}]}):Response.json({Stops:{Stop:[{extId:'3007010',depDate:item.date,depTime:item.time},{extId:'3006998',arrDate:item.date,arrTime:'17:31:00'}]}});
 const path='/rmv-departures?date=2026-12-28&time=17:00&direction=return&station=3000010';
 const board=await (await call(path,env)).json();
 const token=board.result.Departure[0].journeyToken;assert.ok(token);assert.equal(board.result.Departure[1].journeyToken,undefined);
 const detail='/rmv-journey?date=2026-12-28&time=17:00&line=S1&direction=return&journeyToken='+token;
 assert.equal((await call(detail+'&station=3000010',env)).status,400);
 const d=await (await call(detail+'&station=3007010',env)).json();assert.equal(d.journey.routeValidation.hochheimFoundAfterFrankfurt,true);
 const summary=await (await call(path+'&summary=true',env)).json();assert.equal(summary.departures,2);assert.equal(summary.relevantDepartures,2);assert.equal(summary.limitReached,false);assert.equal(summary.result,undefined);assert.ok(!JSON.stringify(summary).includes('journeyToken'));
 }finally{globalThis.fetch=original;}
});

test('F47 compact board preserves raw cap and signs only relevant rows',async()=>{
 const original=globalThis.fetch,env={RMV_ACCESS_ID:'dummy'};
 try{
 const item={stopExtId:'3007010',ProductAtStop:{name:'S1'},date:'2026-12-28',time:'21:12:00',JourneyDetailRef:{ref:'fixture'}};
 globalThis.fetch=async()=>Response.json({Departure:[item,...Array.from({length:101},()=>({...item,ProductAtStop:{name:'U4'}}))]});
 const d=await (await call('/rmv-departures?date=2026-12-28&time=21:00&direction=return&station=3000010&compact=true',env)).json();
 assert.equal(d.rawCount,102);assert.equal(d.limitReached,true);assert.equal(d.result.Departure.length,1);assert.ok(d.result.Departure[0].journeyToken);assert.equal(d.backendRelease,'0.7.7');
 }finally{globalThis.fetch=original;}
});

test('F55 subway preview: authorization, direction, dynamic lines and incomplete results',async()=>{
 const original=globalThis.fetch;
 const env={RMV_ACCESS_ID:'dummy',PREVIEW_AUTH_USER:'test',PREVIEW_AUTH_PASSWORD:'test-password-at-least-24-chars'};
 const path='/rmv-subway?date=2026-12-28&time=17:00';
 const preview=(p=path,auth=true)=>worker.fetch(new Request('https://preview.example.com'+p,{headers:auth?{Authorization:'Basic '+Buffer.from(env.PREVIEW_AUTH_USER+':'+env.PREVIEW_AUTH_PASSWORD).toString('base64')}:{} }),env);
 const date='2026-12-28';
 const row=(line,ref,extra={})=>({ProductAtStop:{name:line},date,time:'17:02:00',JourneyDetailRef:{ref},...extra});
 const from={extId:'3000004',depDate:date,depTime:'17:02:00'};
 const to={extId:'3000010',arrDate:date,arrTime:'17:05:00'};
 let rows=[row('U4','normal'),row('U5','realtime'),row('U4','reverse'),row('U4','cancelled',{cancelled:true}),row('U5','blocked'),row('S1','other')];
 let calls=0;
 try{
 globalThis.fetch=async url=>{
  calls++;
  if(url.pathname.endsWith('/departureBoard')){assert.equal(url.searchParams.get('id'),'3000004');return Response.json({Departure:rows});}
  const ref=url.searchParams.get('id');
  if(ref==='error')return Response.json({}, {status:500});
  const stops=ref==='reverse'?[to,from]:ref==='blocked'?[{...from,boarding:false},to]:ref==='realtime'?[{...from,rtDepDate:date,rtDepTime:'17:03:00'},{...to,rtArrDate:date,rtArrTime:'17:06:00'}]:[from,to];
  return Response.json({Stops:{Stop:stops}});
 };
 assert.equal((await call(path,env)).status,404);
 assert.equal((await preview(path,false)).status,401);
 assert.equal((await preview('/rmv-subway?date=2026-02-30&time=17:00')).status,400);
 assert.equal(calls,0);
 const res=await preview();assert.equal(res.status,200);
 const d=await res.json();assert.equal(d.version,'0.7.8-f55-dev1');assert.equal(d.incomplete,false);
 assert.deepEqual(d.connections.map(x=>x.line),['U4','U5']);
 assert.equal(d.connections[0].departure.source,'schedule');
 assert.equal(d.connections[1].arrival.source,'realtime');
 assert.equal(d.connections[1].arrival.actual,'17:06:00');
 const successfulFetch=globalThis.fetch;
 const originalTimeout=AbortSignal.timeout;
 const budgets=[];
 try{
  AbortSignal.timeout=ms=>{budgets.push(ms);return originalTimeout(ms);};
  rows=[row('U4','normal')];
  const beforeBudget=calls;
  assert.equal((await preview()).status,200);
  assert.deepEqual(budgets,[10000,6000]);
  assert.equal(calls-beforeBudget,2);
  globalThis.fetch=async (url,options)=>{calls++;assert.equal(url.pathname.endsWith('/departureBoard'),true);assert.equal(options.redirect,undefined);throw new DOMException('synthetic timeout','TimeoutError');};
  const beforeTimeout=calls;
  const timed=await preview();assert.equal(timed.status,504);assert.deepEqual(await timed.json(),{code:"UPSTREAM_TIMEOUT"});assert.equal(calls-beforeTimeout,1);
 }finally{AbortSignal.timeout=originalTimeout;globalThis.fetch=successfulFetch;}
 rows=[row('U4','normal')];
 const only=await (await preview()).json();assert.equal(only.incomplete,false);assert.deepEqual(only.connections.map(x=>x.line),['U4']);
 rows=[row('U4','error'),row('U5','normal')];const failed=await (await preview()).json();assert.equal(failed.incomplete,true);assert.equal(failed.detailErrors,1);assert.deepEqual(failed.connections.map(x=>x.line),['U5']);
 rows=[row('U4','normal'),...Array.from({length:49},()=>row('U1','normal'))];const rawCapped=await (await preview()).json();assert.equal(rawCapped.incomplete,true);assert.equal(rawCapped.rawCount,50);assert.equal(rawCapped.detailRequests,1);assert.equal(rawCapped.connections.length,1);
 rows=Array.from({length:24},()=>row('U4','normal'));const before=calls;const reused=await (await preview()).json();assert.equal(calls-before,2);assert.equal(reused.detailRequests,1);assert.equal(reused.connections.length,24);assert.equal(reused.incomplete,false);
 rows=Array.from({length:25},()=>row('U4','normal'));const capped=await (await preview()).json();assert.equal(capped.incomplete,true);assert.equal(capped.connections.length,24);assert.equal(capped.detailRequests,1);
 }finally{globalThis.fetch=original;}
});

test('F55.4 ranks entire return chain, respects transfer and cutoff, and reports incomplete input',async()=>{
 const {optimizeReturnChains}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const t=m=>Date.parse('2026-12-28T16:00:00Z')+m*60000;
 const u=(line,dep,arr,plan=dep)=>({line,departure:{scheduledMs:t(plan),actualMs:t(dep)},arrival:{actualMs:t(arr)}});
 const j=(line,dep,arr,home,cutoff=dep)=>({line,_dep:t(dep),_cutoff:t(cutoff),_arr:t(arr),_carStart:t(arr+5),_home:t(home)});
 const opts={earliest:t(0),now:t(0),accessMinutes:2,transferMinutes:5};
 const subway=[u('U4',2,5),u('U5',7,10),u('U4',1,4),u('U5',12,15,1)];
 const rail=[j('S1',10,40,80),j('RE4',15,35,60),j('RE14',20,38,58),j('RE4',14,30,50,9)];
 const result=optimizeReturnChains(subway,rail,opts);
 assert.equal(result.incomplete,false);
 assert.equal(result.choices[0].line,'RE14');
 assert.equal(result.choices[0].subway.line,'U5');
 assert.equal(result.choices[0]._home,t(58));
 assert.equal(result.choices[0]._cutoff,t(7));
 assert.ok(result.choices.every(x=>x._railCutoff>=x.subway.arrival.actualMs+5*60000));
 assert.ok(result.choices.every(x=>x._cutoff>=t(2)));
 assert.ok(!result.choices.some(x=>x._home===t(50)));
 const only=optimizeReturnChains([subway[0],subway[0]],rail,opts);
 assert.equal(only.choices.length,3);assert.ok(only.choices.every(x=>x.subway.line==='U4'));
 assert.equal(optimizeReturnChains([],rail,opts).choices.length,0);
 assert.equal(optimizeReturnChains(subway,rail,{...opts,incomplete:true}).incomplete,true);
 assert.equal(optimizeReturnChains([u('U4',5,4)],rail,opts).incomplete,true);
 assert.throws(()=>optimizeReturnChains(subway,rail,{...opts,transferMinutes:-1}),/INVALID_CHAIN_INPUT/);
});

test('F55.5 isolated preview frontend contains integrated return chain and preserves production protection',async()=>{
 const env={PREVIEW_AUTH_USER:'test',PREVIEW_AUTH_PASSWORD:'test-password-at-least-24-chars'};
 const req=(path,auth=true)=>worker.fetch(new Request('https://preview.example.com'+path,{headers:auth?{Authorization:'Basic '+Buffer.from(env.PREVIEW_AUTH_USER+':'+env.PREVIEW_AUTH_PASSWORD).toString('base64')}:{} }),env);
 assert.equal((await call('/app-f55',env)).status,404);
 assert.equal((await req('/app-f55',false)).status,401);
 const response=await req('/app-f55');assert.equal(response.status,200);
 const html=await response.text();
 assert.match(html,/0\.9\.6-dev8/);
 assert.match(html,/id="transferBuffer"/);
 assert.match(html,/getJson\("\/rmv-subway",start,deadline\)/);
 assert.match(html,/optimizeReturnChains\(feeders,forecasts/);
 assert.match(html,/returnWindows\(railEarliest\)/);
 assert.match(html,/Gesamt ab U-Bahn-Abfahrt/);
 const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).filter(x=>x.trim());
 assert.ok(scripts.length);for(const script of scripts)new Function(script);
 const legacy=await (await req('/app')).text();assert.doesNotMatch(legacy,/0\.9\.6-dev8/);
});

 test('F56 unique rail journeys retain latest safe feeder and distinct departures',async()=>{
 const {optimizeReturnChains}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const t=m=>Date.parse('2026-12-28T16:00:00Z')+m*60000;
 const u=(line,d,a,p=d)=>({line,departure:{scheduledMs:t(p),actualMs:t(d)},arrival:{actualMs:t(a)}});
 const j=(line,d,a,h)=>({line,_dep:t(d),_cutoff:t(d),_arr:t(a),_carStart:t(a+5),_home:t(h)});
 const opts={earliest:t(0),now:t(0),transferMinutes:10};
 const rails=[j('RE14',38,58,84),j('S1',42,70,96),j('RE14',48,68,94)];
 const result=optimizeReturnChains([u('U4',10,13),u('U4',15,18),u('U4',20,23),u('U4',25,28),u('U5',29,32),u('U5',30,33,12)],rails,opts);
 assert.equal(result.choices.length,3);assert.deepEqual(result.choices.map(x=>x._home),[t(84),t(94),t(96)]);assert.equal(result.choices[0]._start,t(25));assert.equal(result.choices[2]._start,t(29));
 assert.ok(result.choices.every(x=>x.subway.arrival.actualMs+600000<=x._railCutoff));
 });

test('F56.1 rail identity preserves collisions and stable schedule fallback',async()=>{
 const {railIdentity,optimizeReturnChains}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const t=m=>Date.parse('2026-12-28T16:00:00Z')+m*60000;
 const base={line:'RE14',operator:'DB',productNumber:'123',rmvMatchId:'a',departure:{scheduledDate:'2026-12-28',scheduled:'17:38'},arrival:{scheduledDate:'2026-12-28',scheduled:'17:58'},_dep:t(38),_cutoff:t(38),_arr:t(58),_carStart:t(63),_home:t(84)};
 const other={...base,productNumber:'124'},match={...base,rmvMatchId:'b'},op={...base,operator:'other'};
 assert.equal(new Set([base,other,match,op].map(railIdentity)).size,4);
 assert.equal(railIdentity(base),railIdentity({...base,_dep:t(39),_arr:t(59)}));
 const fallback={...base,productNumber:null,rmvMatchId:null,operator:null};assert.equal(railIdentity(fallback),railIdentity({...fallback,productNumber:undefined,rmvMatchId:'',operator:''}));
 assert.notEqual(railIdentity(fallback),railIdentity({...fallback,departure:{...fallback.departure,scheduledDate:'2026-12-29'}}));
 assert.notEqual(railIdentity({line:'RE14',_dep:t(38),_arr:t(58)}),railIdentity({line:'RE14',_dep:t(39),_arr:t(59)}));
 const u={line:'U4',departure:{scheduledMs:t(25),actualMs:t(25)},arrival:{actualMs:t(28)}};
 assert.equal(optimizeReturnChains([u,u],[base,base,other,match,op],{earliest:t(0),now:t(0)}).choices.length,4);
 const html=JSON.parse(source.match(/^const F55_HTML = (".*");$/m)[1]);assert.ok(html.includes(railIdentity.toString()));assert.equal((html.match(/const key=railIdentity\(j\);/g)||[]).length,2);
});

test('F57 bounded overlapping feeder windows and late safe connections',async()=>{
 const {subwayWindowStarts,optimizeReturnChains}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const t=m=>Date.parse('2026-12-28T22:30:00Z')+m*60000;
 assert.deepEqual(subwayWindowStarts(t(0),t(90),10),[t(29),t(58)]);
 assert.deepEqual(subwayWindowStarts(t(0),t(38),10),[]);
 assert.throws(()=>subwayWindowStarts(t(0),t(180),10),/Abfragelimit/);
 const u=(d,a)=>({line:'U4',departure:{scheduledMs:t(d),actualMs:t(d)},arrival:{actualMs:t(a)}});
 const j=(d)=>({line:'S1',_dep:t(d),_cutoff:t(d),_arr:t(d+30),_carStart:t(d+35),_home:t(d+55)});
 const result=optimizeReturnChains([u(12,15),u(42,45),u(72,75)],[j(30),j(60),j(90)],{earliest:t(0),now:t(0),transferMinutes:10});
 assert.deepEqual(result.choices.map(x=>x._start),[t(12),t(42),t(72)]);
 const html=JSON.parse(source.match(/^const F55_HTML = (".*");$/m)[1]);assert.ok(html.includes(subwayWindowStarts.toString()));
});

test('F57.10 diagnostic session authorization, bounded calls, aliases and fail closed',async()=>{
 const original=globalThis.fetch,env={RMV_ACCESS_ID:'secret-key',PREVIEW_AUTH_USER:'test',PREVIEW_AUTH_PASSWORD:'test-password-at-least-24-chars'};
 const origin='https://preview.example.com',path='/rmv-subway-diagnostics?date=2026-12-28&time=23:45';
 const headers={Authorization:'Basic '+Buffer.from(env.PREVIEW_AUTH_USER+':'+env.PREVIEW_AUTH_PASSWORD).toString('base64'),Origin:origin,'X-RMV-Diagnostic':'session-v1'};
 const run=(p=path,h=headers,method='POST')=>worker.fetch(new Request(origin+p,{method,headers:h}),env);
 let calls=0,mode='normal';
 try{
 globalThis.fetch=async (url,options)=>{
  calls++;assert.equal(options.redirect,"manual");assert.ok(options.signal);
  if(mode==='reject')throw new TypeError('secret-key private-reference');
  if(mode==='timeout')throw new DOMException('secret-key','TimeoutError');
  if(mode==='json')return new Response('secret-key invalid json');
  if(mode==='redirect')return new Response(null,{status:302,headers:{Location:'https://other.example'}});
  if(mode==='forbidden')return Response.json({}, {status:403});
  if(mode==='rate')return Response.json({}, {status:429});
  if(url.pathname.endsWith('/departureBoard')){
   const date=url.searchParams.get('date');
   return Response.json({Departure:Array.from({length:mode==='cap'?50:12},(_,i)=>({ProductAtStop:{name:'U4'},date,time:'23:50:00',JourneyDetailRef:{ref:'private-reference-'+i},extra:'secret-key'}))});
  }
  return Response.json({Stops:{Stop:[{extId:'3000004',depDate:'2026-12-28',depTime:'23:50:00'},{extId:'3000010',arrDate:'2026-12-28',arrTime:'23:53:00'}]}});
 };
 assert.equal((await call(path,env)).status,404);
 assert.equal((await call('/diagnostics-f57',env)).status,404);
 assert.equal((await run('/diagnostics-f57',{},'GET')).status,401);
 const page=await run('/diagnostics-f57',headers,'GET');assert.equal(page.status,200);assert.ok((await page.text()).includes('Diagnose starten'));
 assert.equal((await run(path,{})).status,401);
 assert.equal((await run(path,{...headers,Origin:'https://other.example'})).status,403);
 assert.equal((await run(path,headers,'GET')).status,403);
 assert.equal((await run(path+'&products=8')).status,400);
 assert.equal((await run(path+'&date=2026-12-29')).status,400);
 assert.equal((await run(path+'&time=12:00')).status,400);
 assert.equal(calls,0);
 const res=await run();assert.equal(res.status,200);assert.equal(res.headers.get('Cache-Control'),'no-store');
 const raw=await res.text(),d=JSON.parse(raw);
 assert.equal(d.requests,12);assert.equal(calls,12);assert.equal(d.windows.length,4);assert.equal(d.details.length,8);
 assert.equal(d.windows[1].date,'2026-12-29');assert.equal(d.windows[0].rows[0].alias,d.windows[3].rows[0].alias);
 assert.notEqual(d.windows[0].rows[0].alias,d.windows[1].rows[0].alias);
 assert.equal(d.validationComplete,false);assert.equal(d.detailSampleLimited,true);assert.equal(d.productFilter.status,'SKIPPED');assert.ok(!raw.includes('private-reference'));assert.ok(!raw.includes('secret-key'));
 mode='rate';calls=0;const rate=await (await run()).json();assert.equal(rate.stopped,'HTTP_429');assert.equal(calls,1);
 mode='redirect';calls=0;const red=await (await run()).json();assert.equal(red.stopped,'REDIRECT_BLOCKED');assert.equal(red.failure.httpStatus,302);assert.equal(red.responsesReceived,1);assert.equal(calls,1);
 for(const [m,code,received] of [['reject','FETCH_REJECTED',0],['timeout','UPSTREAM_TIMEOUT',0],['json','INVALID_JSON',1]]){mode=m;calls=0;const x=await (await run()).json();assert.equal(x.stopped,code);assert.equal(x.responsesReceived,received);assert.equal(calls,1);assert.ok(!JSON.stringify(x).includes('secret-key'));}
 mode='forbidden';calls=0;assert.equal((await (await run()).json()).stopped,'HTTP_403');assert.equal(calls,1);
 mode='cap';calls=0;const cap=await (await run()).json();assert.equal(cap.stopped,'BOARD_CAP');assert.equal(calls,1);assert.equal(cap.details.length,0);
 }finally{globalThis.fetch=original;}
});
