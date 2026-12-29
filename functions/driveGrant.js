// Giving Drive access when a login is made (28 Dec 2026, Brenner) - the
// other half of driveAccess.js, which takes it away when someone leaves.
//
// A new login gets "Viewer" (look and download, never upload or change) on
// the Drive folders the Hub already lets them open: each of their locations,
// and in each, only the folder types their job can see (Who sees what, plus
// any folder an admin added for them). Nothing wider than the Hub itself.
//
//   onUserCreatedGrantDrive  runs by itself when a login is created.
//   grantDriveAccess         admins: run it again for someone (logins made
//                            before this existed, or after their locations
//                            or job changed). Never lowers access anyone
//                            already has.
//
// Every folder it shares is recorded in driveGrants/{uid}, so offboarding
// (which removes everything they hold) has a list to check against.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const admin = require('firebase-admin');
const { google } = require('googleapis');
const { requireLive } = require('./caller');
const R = require('./routing');

const db = () => admin.firestore();
async function drive() {
  const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
  return google.drive({ version: 'v3', auth: await auth.getClient() });
}
// Not for trainee logins (made-up addresses that never receive mail) or
// admins (Drive managers already), or anyone without an email.
const skip = (u) => !u?.email || u.role === 'admin' || u.job === 'Trainee' || /@trainee\./i.test(u.email) || u.active === false || u.isGhost === true;

async function grant(uid, byName) {
  const snap = await db().collection('users').doc(uid).get();
  if (!snap.exists) return { granted: 0, skipped: 'no profile' };
  const u = { uid, ...snap.data() };
  if (skip(u)) return { granted: 0, skipped: 'not needed for this login' };
  const matrix = await R.liveMatrix();
  const d = await drive();

  // Each location's folder-type folders: the parent of any of its item folders.
  const links = (await db().collection('categoryDriveLinks').get()).docs.map((x) => x.data()).filter((x) => x.driveUrl);
  const wanted = new Map(); // "locationId|categoryId" -> item folder id
  for (const l of links) {
    const key = l.locationId + '|' + l.categoryId;
    if (wanted.has(key)) continue;
    const brandId = l.brandId ?? (await R.brandForLocation(l.locationId));
    if (!R.seesLocation(u, brandId, l.locationId) || !R.hearsFolder(u, l.categoryId, matrix)) continue;
    const id = l.driveUrl.match(/folders\/([\w-]+)/)?.[1];
    if (id) wanted.set(key, id);
  }

  const email = String(u.email).trim().toLowerCase();
  const done = [];
  const failed = [];
  for (const [key, itemId] of wanted) {
    const [locationId, categoryId] = key.split('|');
    try {
      const item = await d.files.get({ fileId: itemId, fields: 'parents', supportsAllDrives: true });
      const folderId = item.data.parents?.[0];
      if (!folderId) continue;
      const perms = await d.permissions.list({ fileId: folderId, fields: 'permissions(emailAddress, role)', supportsAllDrives: true });
      if ((perms.data.permissions ?? []).some((p) => String(p.emailAddress ?? '').toLowerCase() === email)) { done.push({ folderId, locationId, categoryId, already: true }); continue; }
      await d.permissions.create({ fileId: folderId, sendNotificationEmail: false, supportsAllDrives: true, requestBody: { type: 'user', role: 'reader', emailAddress: email } });
      done.push({ folderId, locationId, categoryId });
    } catch (e) {
      failed.push({ locationId, categoryId, error: String(e.message).slice(0, 200) });
    }
  }
  await db().collection('driveGrants').doc(uid).set({
    email, role: 'reader', folders: done, failed, at: Date.now(), byName: byName ?? 'Set up automatically',
  }, { merge: true });
  return { granted: done.filter((x) => !x.already).length, already: done.filter((x) => x.already).length, failed: failed.length };
}

exports.onUserCreatedGrantDrive = onDocumentCreated({ document: 'users/{uid}', timeoutSeconds: 540, memory: '512MiB' }, async (event) => {
  try {
    const r = await grant(event.params.uid, null);
    console.log('drive grant ' + event.params.uid + ': ' + JSON.stringify(r));
  } catch (e) {
    console.error('drive grant failed for ' + event.params.uid + ': ' + e.message);
  }
});

exports.grantDriveAccess = onCall({ timeoutSeconds: 540, memory: '512MiB' }, async (request) => {
  const me = await requireLive(request);
  if (me.role !== 'admin') throw new HttpsError('permission-denied', 'Admins only.');
  const { uid } = request.data || {};
  if (typeof uid !== 'string' || !uid) throw new HttpsError('invalid-argument', 'Whose access?');
  return grant(uid, me.name ?? '');
});
