// HUB EDITOR - closing and reopening a restaurant (Round 2, Dec 2026).
//
// Closing never deletes anything. It:
//   1. marks the restaurant closed in hubConfig/restaurants, so the app hides
//      it everywhere and reminders stop (functions/hubConfig.js);
//   2. moves its Drive folder into "Archive" at the top of the shared drive;
//   3. if a restaurant takes over the building: copies the building's
//      Operational POC contacts (into empty slots only) and its lease,
//      building and sign permits, and moves everyone who had the closing
//      restaurant on their login over to the new one;
//   4. writes a line in History (hubHistory).
// Reopening puts the Drive folder back and clears the closed mark. Logins
// are not moved back by themselves - the History line lists who was moved.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { google } = require('googleapis');
const { requireLive } = require('./caller');

const DRIVE_ID = '0ANOluAAxZB7lUk9PVA';
const FOLDER = 'application/vnd.google-apps.folder';
const ARCHIVE = 'Archive';
const STATIC_LOCATIONS = { 'taste-starkville': 'taste', 'taste-ridgeland': 'taste', 'blutos-starkville': 'blutos', 'heritage-starkville': 'heritage' };
// The sections that belong to the building rather than the restaurant.
const BUILDING_SECTIONS = ['Marketing — Ongoing Contacts', 'Operations Ongoing Business', 'Other Tasks / Numbers'];
const BUILDING_RENEWALS = ['Lease Expiration', 'Building Permit', 'Sign Permit'];
const esc = (s) => String(s).replace(/'/g, "\\'");
const filled = (c) => !!(c.who || c.vendor || c.contactNameNumber || c.accountNumber);

async function requireAdmin(request) {
  const me = await requireLive(request);
  if (me.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can use the Hub Editor.');
  return me;
}

async function drive() {
  const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
  return google.drive({ version: 'v3', auth: await auth.getClient() });
}

async function archiveFolderId(d) {
  const res = await d.files.list({
    q: `'${DRIVE_ID}' in parents and name = '${esc(ARCHIVE)}' and mimeType = '${FOLDER}' and trashed = false`,
    fields: 'files(id)', corpora: 'drive', driveId: DRIVE_ID, includeItemsFromAllDrives: true, supportsAllDrives: true,
  });
  if (res.data.files?.[0]) return res.data.files[0].id;
  const made = await d.files.create({ requestBody: { name: ARCHIVE, mimeType: FOLDER, parents: [DRIVE_ID] }, fields: 'id', supportsAllDrives: true });
  return made.data.id;
}

// The restaurant's top folder in the shared drive, found from any linked
// folder of its locations: climb until the parent is the drive itself.
async function brandFolderId(d, db, locationIds, brandName) {
  for (const loc of locationIds) {
    const snap = await db.collection('categoryDriveLinks').where('locationId', '==', loc).limit(5).get();
    for (const doc of snap.docs) {
      const m = /folders\/([\w-]+)/.exec(doc.data().driveUrl || '');
      if (!m) continue;
      let id = m[1];
      for (let i = 0; i < 6; i++) {
        const f = await d.files.get({ fileId: id, fields: 'id, parents', supportsAllDrives: true }).catch(() => null);
        const parent = f?.data.parents?.[0];
        if (!parent) break;
        if (parent === DRIVE_ID) return id;
        id = parent;
      }
    }
  }
  if (!brandName) return null;
  const res = await d.files.list({
    q: `'${DRIVE_ID}' in parents and name = '${esc(brandName)}' and mimeType = '${FOLDER}' and trashed = false`,
    fields: 'files(id)', corpora: 'drive', driveId: DRIVE_ID, includeItemsFromAllDrives: true, supportsAllDrives: true,
  });
  return res.data.files?.[0]?.id ?? null;
}

async function locationsOf(db, brandId) {
  const ids = Object.entries(STATIC_LOCATIONS).filter(([, b]) => b === brandId).map(([id]) => id);
  const custom = await db.collection('customLocations').where('brandId', '==', brandId).get();
  return [...ids, ...custom.docs.map((d) => d.id)];
}

async function copyBuilding(db, fromLoc, toLoc, toBrand) {
  let contacts = 0;
  let renewals = 0;
  const [fromSnap, toSnap] = await Promise.all([
    db.collection('openingOngoingContacts').where('locationId', '==', fromLoc).get(),
    db.collection('openingOngoingContacts').where('locationId', '==', toLoc).get(),
  ]);
  const there = new Map(toSnap.docs.map((d) => [d.data().section + '::' + d.data().item, d]));
  let order = Math.max(0, ...toSnap.docs.map((d) => d.data().order ?? 0));
  const batch = db.batch();
  for (const d of fromSnap.docs) {
    const c = d.data();
    if (!BUILDING_SECTIONS.includes(c.section) || !filled(c)) continue;
    const fields = { who: c.who ?? '', vendor: c.vendor ?? '', contactNameNumber: c.contactNameNumber ?? '', accountNumber: c.accountNumber ?? '', copiedFrom: fromLoc };
    const target = there.get(c.section + '::' + c.item);
    if (target && filled(target.data())) continue; // never overwrite what Cajun already has
    if (target) batch.update(target.ref, fields);
    else batch.set(db.collection('openingOngoingContacts').doc(), { locationId: toLoc, brandId: toBrand, section: c.section, item: c.item, order: ++order, ...fields });
    contacts++;
  }
  const rSnap = await db.collection('licenseRenewals').where('locationId', '==', fromLoc).get();
  for (const d of rSnap.docs) {
    const r = d.data();
    if (!BUILDING_RENEWALS.includes(r.type) || !r.expirationDate) continue;
    const ref = db.collection('licenseRenewals').doc(toLoc + '_' + r.type);
    const cur = await ref.get();
    if (cur.exists && cur.data().expirationDate) continue;
    batch.set(ref, {
      locationId: toLoc, brandId: toBrand, type: r.type,
      approvedDate: r.approvedDate ?? null, expirationDate: r.expirationDate, document: r.document ?? null,
      signedOffBy: null, signedOffAt: null, hidden: false, custom: !!r.custom, copiedFrom: fromLoc,
    }, { merge: true });
    renewals++;
  }
  await batch.commit();
  return { contacts, renewals };
}

// Everyone with the closing restaurant on their login gets the new one in
// its place (and the new location, where their login lists locations).
async function moveLogins(db, fromBrand, toBrand, toLoc) {
  const snap = await db.collection('users').where('permissions.brandIds', 'array-contains', fromBrand).get();
  const moved = [];
  for (const d of snap.docs) {
    const p = d.data().permissions ?? {};
    const brandIds = [...new Set((p.brandIds ?? []).map((b) => (b === fromBrand ? toBrand : b)))];
    const lbb = { ...(p.locationsByBrand ?? {}) };
    const had = lbb[fromBrand];
    delete lbb[fromBrand];
    if (Array.isArray(had) && had.length && toLoc) lbb[toBrand] = [toLoc];
    await d.ref.update({ 'permissions.brandIds': brandIds, 'permissions.locationsByBrand': lbb });
    moved.push({ uid: d.id, name: d.data().name ?? '' });
  }
  return moved;
}

exports.closeRestaurant = onCall({ timeoutSeconds: 300 }, async (request) => {
  const me = await requireAdmin(request);
  const { brandId, brandName, closedOn, handTo, copyBuilding: doCopy, moveAccess, showHandToLocked, note } = request.data || {};
  if (!brandId || !closedOn) throw new HttpsError('invalid-argument', 'Which restaurant, and when it closed.');
  if (handTo?.brandId === brandId) throw new HttpsError('invalid-argument', 'A restaurant cannot hand its building to itself.');
  const db = admin.firestore();
  const ref = db.collection('hubConfig').doc('restaurants');
  const before = (await ref.get()).data() ?? {};
  if (before.brands?.[brandId]?.closed) throw new HttpsError('failed-precondition', 'That restaurant is already closed.');

  const locs = await locationsOf(db, brandId);
  const result = { contacts: 0, renewals: 0, moved: [], driveMoved: false, driveError: null };

  // Drive first: if it fails, the restaurant still closes and History says so.
  let driveFolder = null;
  try {
    const d = await drive();
    driveFolder = await brandFolderId(d, db, locs, brandName);
    if (driveFolder) {
      const archive = await archiveFolderId(d);
      await d.files.update({ fileId: driveFolder, addParents: archive, removeParents: DRIVE_ID, supportsAllDrives: true, fields: 'id' });
      result.driveMoved = true;
    } else result.driveError = 'No Drive folder was found for this restaurant.';
  } catch (err) {
    result.driveError = 'Drive: ' + err.message;
  }

  if (handTo?.brandId && handTo?.locationId) {
    if (doCopy) {
      const fromLoc = locs[0];
      if (fromLoc) Object.assign(result, await copyBuilding(db, fromLoc, handTo.locationId, handTo.brandId));
    }
    if (moveAccess) result.moved = await moveLogins(db, brandId, handTo.brandId, handTo.locationId);
  }

  const closed = {
    on: closedOn, at: Date.now(), by: me.uid, byName: me.name ?? '', note: note ?? '',
    handedTo: handTo?.brandId ? handTo : null, movedUids: result.moved.map((m) => m.uid),
    driveFolderId: result.driveMoved ? driveFolder : null,
  };
  const patch = { [`brands.${brandId}.closed`]: closed };
  if (handTo?.brandId && showHandToLocked) patch[`brands.${handTo.brandId}.showLocked`] = true;
  await ref.set({}, { merge: true });
  await ref.update(patch);

  await db.collection('hubHistory').add({
    at: Date.now(), by: me.uid, byName: me.name ?? '', area: 'restaurants', action: 'close', brandId,
    summary: `Closed ${brandName || brandId}` + (handTo?.name ? ` · building to ${handTo.name}` : ''),
    details: [
      result.driveMoved ? 'Drive folder moved to Archive' : (result.driveError || 'Drive not moved'),
      handTo?.brandId && doCopy ? `${result.contacts} contacts and ${result.renewals} renewals copied` : null,
      result.moved.length ? `Moved on logins: ${result.moved.map((m) => m.name).join(', ')}` : null,
    ].filter(Boolean),
    undo: false,
  });
  return result;
});

exports.reopenRestaurant = onCall({ timeoutSeconds: 120 }, async (request) => {
  const me = await requireAdmin(request);
  const { brandId, brandName } = request.data || {};
  const db = admin.firestore();
  const ref = db.collection('hubConfig').doc('restaurants');
  const closed = (await ref.get()).data()?.brands?.[brandId]?.closed;
  if (!closed) throw new HttpsError('failed-precondition', 'That restaurant is not closed.');
  let driveError = null;
  if (closed.driveFolderId) {
    try {
      const d = await drive();
      const archive = await archiveFolderId(d);
      await d.files.update({ fileId: closed.driveFolderId, addParents: DRIVE_ID, removeParents: archive, supportsAllDrives: true, fields: 'id' });
    } catch (err) { driveError = 'Drive: ' + err.message; }
  }
  await ref.update({ [`brands.${brandId}.closed`]: admin.firestore.FieldValue.delete() });
  await db.collection('hubHistory').add({
    at: Date.now(), by: me.uid, byName: me.name ?? '', area: 'restaurants', action: 'reopen', brandId,
    summary: `Reopened ${brandName || brandId}`,
    details: [driveError || (closed.driveFolderId ? 'Drive folder moved back' : 'No Drive folder to move'), 'Logins were not changed back'],
    undo: false,
  });
  return { driveError };
});
