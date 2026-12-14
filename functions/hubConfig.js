// The Hub Editor's notes, read by the server (Round 2, Dec 2026).
// The app reads the same document (src/data/hubConfig.js): hubConfig/restaurants
// holds renamed and closed restaurants and locations. Read at most once a
// minute per server instance.
const admin = require('firebase-admin');

let cache = null;
let cachedAt = 0;

async function restaurantsConfig() {
  if (cache && Date.now() - cachedAt < 60 * 1000) return cache;
  const snap = await admin.firestore().collection('hubConfig').doc('restaurants').get();
  cache = snap.exists ? snap.data() : {};
  cachedAt = Date.now();
  return cache;
}

// Is this location closed - itself, or because its restaurant closed?
// brandId is optional; pass it when known to save a read.
async function isClosedLocation(locationId, brandId) {
  if (!locationId) return false;
  const cfg = await restaurantsConfig();
  if (cfg.locations?.[locationId]?.closed) return true;
  let brand = brandId;
  if (!brand) brand = await require('./routing').brandForLocation(locationId);
  if (brand && cfg.brands?.[brand]?.closed) return true;
  const custom = await admin.firestore().collection('customLocations').doc(locationId).get();
  return custom.exists && !!custom.data().closed;
}

// Job titles added in the Hub Editor (hubConfig/jobs.aliases: { title: rowId }).
// Loaded into the Who sees what table, and a person on an added title is
// treated as the row's main job everywhere the server checks a job by name.
let jobsAt = 0;
async function loadJobAliases() {
  if (Date.now() - jobsAt < 60 * 1000) return;
  const snap = await admin.firestore().collection('hubConfig').doc('jobs').get().catch(() => null);
  require('./accessMatrix.gen').setJobAliases(snap?.exists ? snap.data().aliases ?? {} : {});
  jobsAt = Date.now();
}
function withMainJob(u) {
  if (!u) return u;
  const M = require('./accessMatrix.gen');
  const main = M.mainJob(u.job);
  return main && main !== u.job ? { ...u, jobTitle: u.job, job: main } : u;
}

module.exports = { restaurantsConfig, isClosedLocation, loadJobAliases, withMainJob };
