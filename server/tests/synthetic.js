// Deliberately fictional, deterministic records for local tests and benchmarks only.
export async function synthetic(size) {
  const { Neighborhood } = await import('../src/models/Neighborhood.js');
  const { Metric } = await import('../src/models/Metric.js');
  const { Poi } = await import('../src/models/Poi.js');
  await Promise.all([Neighborhood.init(), Metric.init(), Poi.init()]);
  const docs = await Neighborhood.insertMany(Array.from({ length: size }, (_, i) => {
    const name = 'Fixture ' + String(i).padStart(5, '0');
    const city = 'Sector ' + (i % 10);
    return { name, city, state: 'Synthetic', country: 'Synthetic', slug: 'fixture-' + i, origin: 'seed',
      searchKey: (name + ' ' + city + ' synthetic').toLowerCase(), lat: Math.floor(i / 100) / 100, lng: i % 100 / 100 };
  }));
  const meta = { origin: 'seed', sourceKey: 'demo-fixture', collectedAt: new Date('2026-01-01') };
  await Metric.insertMany(docs.flatMap((nb, i) => [
    { category: 'education', key: 'schools_1500m', value: i === size - 1 ? 8 : i % 8 },
    { category: 'environment', key: 'parks_1000m', value: i % 5 },
  ].map((m) => ({ ...m, ...meta, label: m.key, unit: 'count', granularity: 'neighborhood', neighborhoodId: nb._id }))));
  await Poi.insertMany(docs.map((nb, i) => ({ ...meta, ref: 'fixture:' + i, neighborhoodId: nb._id,
    type: i % 2 ? 'park' : 'school', lat: nb.lat, lng: nb.lng, distanceM: 0 })));
  return docs;
}
