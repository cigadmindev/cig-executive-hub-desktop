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

module.exports = { restaurantsConfig, isClosedLocation };
