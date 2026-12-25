import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { connectTestDb, disconnectTestDb, Client } from './helpers.js';
import { synthetic } from './synthetic.js';
import { once } from 'node:events';

await connectTestDb();
const { createApp } = await import('../src/app.js');
const { Neighborhood } = await import('../src/models/Neighborhood.js');
const { Poi } = await import('../src/models/Poi.js');
const { searchFilter } = await import('../src/services/neighborhoodService.js');
const { backfillSpatial } = await import('../src/services/spatialService.js');
const server = createApp().listen(0, '127.0.0.1');
await once(server, 'listening');
const c = new Client('http://127.0.0.1:' + server.address().port);
after(async () => { server.close(); await disconnectTestDb(); });
const docs = await synthetic(537);
const get = (path) => c.get('/api/neighborhoods/' + path);

test('all pages match the complete custom-weight ranking, including a winner after 500', async () => {
  const order = docs.map((n, i) => ({ id: String(n._id), value: i === docs.length - 1 ? 8 : i % 8 }))
    .sort((a, b) => b.value - a.value);
  const ids = [];
  for (let page = 1; page <= 11; page++) {
    const r = await get('search?q=fixture&weights=education:5,environment:0&limit=50&page=' + page);
    assert.equal(r.status, 200);
    assert.equal(r.body.meta.total, 537);
    ids.push(...r.body.data.map((x) => x.id));
  }
  assert.deepEqual(ids, order.map((x) => x.id));
  const names = await get('search?sort=name&q=fixture&limit=50&page=11');
  assert.deepEqual(names.body.data.map((n) => n.name), docs.slice(500).map((n) => n.name));
  const q = 'sector 7';
  const result = await get('search?q=sector%207');
  assert.equal(result.body.meta.total, 53);
  const plan = await Neighborhood.find(searchFilter({ q })).explain('executionStats');
  assert.ok(plan.executionStats.totalDocsExamined < 100);
  assert.match(JSON.stringify(plan.queryPlanner.winningPlan), /IXSCAN/);
});

test('native radius in meters uses longitude first and respects amenity types', async () => {
  assert.deepEqual([...docs[1].location.coordinates], [0.01, 0]);
  const page = await get('nearby?lat=0&lng=0.01&radiusM=1200');
  assert.equal(page.status, 200);
  const rows = page.body.data;
  assert.equal(rows[0].slug, 'fixture-1');
  assert.equal(rows.length, 4);
  assert.ok(rows.slice(1).every((r) => Math.abs(r.distanceM - 1113) < 3));
  assert.ok(!JSON.stringify(rows).includes('createdBy'));
  const parks = await get('amenities/nearby?lat=0&lng=0&radiusM=1200&type=park');
  assert.deepEqual(parks.body.data.map((p) => p.id), ['fixture:1']);
  assert.equal((await get('nearby?lat=0&lng=0&radiusM=1000')).body.data.length, 1);
  for (const query of ['lat=91&lng=2', 'lat=1&lng=-181', 'lat=&lng=0', 'lat=0&lng=0&radiusM=0',
    'lat=0&lng=0&radiusM=50001', 'lat=0&lng=0&limit=101', 'lat=NaN&lng=0']) {
    assert.equal((await get('nearby?' + query)).status, 400);
  }
});

test('one-time migration preserves legacy coordinates, POIs and word prefixes', async () => {
  await Neighborhood.collection.updateOne({ _id: docs[0]._id }, { $unset: { location: 1, searchTerms: 1, nameKey: 1 } });
  await Poi.collection.updateOne({ ref: 'fixture:0' }, { $unset: { location: 1 } });
  await backfillSpatial();
  await backfillSpatial();
  const legacy = await Neighborhood.findById(docs[0]._id);
  assert.equal(legacy.name, docs[0].name);
  assert.ok(legacy.searchTerms.includes('sector 0 synthetic'));
  assert.deepEqual([...legacy.location.coordinates], [legacy.lng, legacy.lat]);
  assert.ok((await Poi.findOne({ ref: 'fixture:0' })).location);
});
