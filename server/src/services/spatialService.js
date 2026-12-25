import { Neighborhood } from '../models/Neighborhood.js';
import { Poi } from '../models/Poi.js';
import { point, searchFields } from '../utils/geo.js';

// Only derive fields from existing coordinates. No replacements or coordinate inference.
export async function backfillSpatial() {
  for (const model of [Neighborhood, Poi]) {
    await model.init();
    const migrations = model.db.collection('homeintel_migrations');
    const marker = { _id: 'geo-search-v1-' + model.collection.name };
    if (await migrations.findOne(marker)) continue;
    const missing = [{ location: { $exists: false } }];
    if (model === Neighborhood) missing.push({ searchTerms: { $exists: false } });
    const cursor = model.collection.find({ $or: missing }, { projection: { lat: 1, lng: 1, name: 1, searchKey: 1 } });
    let batch = [];
    for await (const row of cursor) {
      const { _id, lat, lng } = row;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      const fields = model === Neighborhood ? searchFields(row.name, row.searchKey) : {};
      batch.push({ updateOne: { filter: { _id, lat, lng, ...(row.searchKey && { searchKey: row.searchKey }) },
        update: { $set: { ...fields, location: point(lat, lng) } } } });
      if (batch.length === 500) { await model.collection.bulkWrite(batch); batch = []; }
    }
    if (batch.length) await model.collection.bulkWrite(batch);
    await migrations.updateOne(marker, { $set: { completedAt: new Date() } }, { upsert: true });
  }
}

export function nearPipeline({ lat, lng, radiusM, limit, type }, amenities = false) {
  const projection = amenities
    ? { _id: 0, id: '$ref', neighborhoodId: 1, name: 1, type: 1, lat: 1, lng: 1, distanceM: 1, origin: 1, sourceKey: 1 }
    : { _id: 0, id: '$_id', slug: 1, name: 1, city: 1, state: 1, lat: 1, lng: 1, distanceM: 1, origin: 1 };
  return [
    { $geoNear: { near: point(lat, lng), spherical: true, key: 'location', maxDistance: radiusM,
      query: type ? { type } : {}, distanceField: 'distanceM' } },
    { $limit: limit }, { $project: projection },
  ];
}

export const nearby = (params, amenities = false) =>
  (amenities ? Poi : Neighborhood).aggregate(nearPipeline(params, amenities));
