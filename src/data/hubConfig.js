// THE HUB EDITOR'S STICKY NOTES (Round 2, Dec 2026)
//
// The lists in data/ are the defaults - what the Hub was built with. An admin
// changing something in Profile › Hub Editor writes a note to Firestore
// (hubConfig/{area}); the Hub reads the note first and the code second, so a
// missing note never breaks anything. The server reads the same notes
// (functions/hubConfig.js).
//
// Restaurants: hubConfig/restaurants
//   brands.{id}:    { name, execOnly, showLocked, closed: { on, at, by, byName, handedTo, movedUids, driveFolderId } }
//   locations.{id}: { name, closed: { on, at, by, byName } }   (built-in locations only;
//                   locations added in the Hub keep name/closed on their own customLocations doc)
//
// `brands` is imported by 30-odd screens, so it is updated in place rather
// than replaced: every screen keeps reading the same array and sees the
// current restaurants. A closed restaurant leaves `brands` (so no menu, picker
// or list shows it) and moves to `archivedBrands`, which only the Hub Editor
// reads.
import { brands } from './mockData';

const DEFAULTS = brands.map((b) => ({ ...b, locations: (b.locations ?? []).map((l) => ({ ...l })) }));
export const defaultBrands = DEFAULTS;
export const archivedBrands = [];
export const closedLocationIds = new Set();

const KEEP = ['name', 'execOnly', 'showLocked'];

export function applyRestaurants(cfg) {
  const bo = cfg?.brands ?? {};
  const lo = cfg?.locations ?? {};
  brands.length = 0;
  archivedBrands.length = 0;
  closedLocationIds.clear();
  for (const d of DEFAULTS) {
    const o = bo[d.id] ?? {};
    const b = { ...d };
    for (const k of KEEP) if (o[k] !== undefined && o[k] !== null) b[k] = o[k];
    b.locations = [];
    for (const l of d.locations) {
      const lc = lo[l.id] ?? {};
      if (lc.closed || o.closed) closedLocationIds.add(l.id);
      if (!lc.closed) b.locations.push({ ...l, ...(lc.name ? { name: lc.name } : {}) });
    }
    if (o.closed) archivedBrands.push({ ...b, closed: o.closed });
    else brands.push(b);
  }
}

// The restaurant a brand id belongs to, open or closed - for old records
// (receipts, reports) that still name a closed restaurant.
export const anyBrand = (id) => brands.find((b) => b.id === id) ?? archivedBrands.find((b) => b.id === id) ?? null;
export const isClosedBrand = (id) => archivedBrands.some((b) => b.id === id);
