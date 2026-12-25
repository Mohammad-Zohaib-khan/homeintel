import { sha256 } from '../utils/crypto.js';

// A transparent local term-to-concept embedding. Each row is a dimension, and
// overlapping terms can activate several dimensions. Bump the version on edits.
export const MODEL = 'neighborhood-en-1';
const concepts = [
  'transit commute transport bus rail metro subway tram shuttle',
  'bus buses coach shuttle stop depot route',
  'rail station train metro underground subway platform railway',
  'cycle cycling bicycle bike bikeway cyclists',
  'pedestrian footpath pavement walking walkway sidewalk crossing',
  'parking garage parkinglot vehicle car cars',
  'road highway traffic congestion jams intersection vehicles',
  'noise noisy sound decibel loud quiet silence acoustic',
  'park playground garden greenspace recreation greenery trees outdoors',
  'playground swings slide play children kids',
  'sports pool swimming gym recreation exercise fitness',
  'education school schools tuition classroom students pupils academy',
  'childcare daycare preschool nursery kindergarten toddler creche',
  'college university campus degree higher',
  'healthcare medical doctor hospital clinic doctors care ambulance',
  'hospital emergency ambulance trauma urgent casualty',
  'pharmacy chemist medication medicine prescriptions drugs',
  'food grocery groceries supermarket market produce vegetables shops',
  'bank atm cash banking withdrawals',
  'library books reading lending study',
  'safety police patrol security crime policing',
  'fire firefighter brigade hydrant rescue',
  'flood flooding storm drain drainage monsoon waterlogging inundation',
  'water supply tap drinking potable pipeline tank reservoir',
  'electricity electric power outage blackout grid energy voltage',
  'waste rubbish recycling garbage collection refuse trash compost',
  'internet connectivity broadband fiber fibre wifi network',
  'air pollution particulate pm25 pm10 aqi smog emissions',
  'rent rental lease tenant landlord monthly tenancy',
  'housing home flat apartment residential dwelling homes houses',
  'cost prices price sale purchase buying value affordability expensive',
  'build construction development project works zoning building',
  'accessibility accessible wheelchair disabled ramp elevator lift mobility',
  'night late evening overnight midnight',
  'weekend saturday sunday weekends',
  'morning dawn early sunrise',
  'distance far nearby nearest metres meters kilometres km',
  'hours schedule opening closes closing timetable timings open',
  'frequency interval often minutes hourly daily',
  'pet pets dogs dog animals',
  'station charging charger ev electric',
  'child children family families kids toddler',
];
const stop = new Set('a an and are as at be by can do does for from has have how i in is it me my of on or our please tell that the there these this to was what when where which who will with you about near find show'.split(' '));
export const tokenize = (text) => (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  .filter((t) => !stop.has(t));
const basis = concepts.map((row) => row.split(' '));
export function embed(tokens) {
  const words = new Set(tokens);
  for (const word of tokens) {
    if (word.length > 4 && word.endsWith('s')) words.add(word.slice(0, -1));
  }
  const raw = basis.map((row) => Math.sqrt(row.filter((t) => words.has(t)).length));
  const length = Math.hypot(...raw) || 1;
  return raw.map((n) => n / length);
}

export function makeChunks(text, revision) {
  const chunks = [];
  // Offsets refer to the canonical UTF-16 text returned to the owner.
  for (const paragraph of text.matchAll(/[^\n]+/g)) {
    const words = [...paragraph[0].matchAll(/\S+/gu)];
    for (let first = 0; first < words.length;) {
      const start = paragraph.index + words[first].index;
      let last = first;
      while (last + 1 < words.length && last - first < 95 &&
        paragraph.index + words[last + 1].index + words[last + 1][0].length - start <= 700) last++;
      const end = paragraph.index + words[last].index + words[last][0].length;
      const tokens = tokenize(text.slice(start, end));
      if (tokens.length) chunks.push({ start, end, chunkId: sha256([revision, start, end].join(':')), tokens, vector: embed(tokens) });
      if (last === words.length - 1) break;
      first = Math.max(first + 1, last - 11);
    }
  }
  return chunks;
}

export function revisionFor({ title, source, license, synthetic, publishedAt, neighborhoodId, text, fileHash }) {
  return sha256(JSON.stringify([MODEL, title, source, license, synthetic, new Date(publishedAt).toISOString(), String(neighborhoodId), text, ...(fileHash ? [fileHash] : [])]));
}
