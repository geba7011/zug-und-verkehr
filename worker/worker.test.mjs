import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source = await readFile(new URL('./worker.js', import.meta.url), 'utf8');
const {default: worker} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const call = (path, env = {}) => worker.fetch(new Request('https://example.test' + path), env);
test('health and retired DB routes', async () => {
  const r = await call('/health');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).version, '0.7.1');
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
