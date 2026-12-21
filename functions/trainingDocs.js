// Training documents (21 Dec 2026, Brenner): the CIG Employee Handbook for
// everyone, and each restaurant's own documents (Taste Employee Procedures &
// Expectations first), on the company-wide Training pages.
//
//   trainingDocAdd      admins and executives add a document to CIG or to a
//                       restaurant.
//   trainingDocReplace  admins and executives upload a new version. The old
//                       one is renamed "[Archived] …", moved to that
//                       section's Archive folder in Drive, and listed under
//                       Old versions.
//   trainingDocArchiveOld  admins only: file older copies that already sit in
//                       Drive as old versions of a document (the two "[Archived]
//                       Taste Employee Handbook" PDFs).
//   trainingDocUrl      a 10-minute link to read a document, for the people
//                       allowed to see it. Old versions: admins and executives.
//
// The file is kept twice: the original in the shared drive (Training › CIG,
// or Training › <restaurant>), where it can be found and revised, and a PDF
// copy in private Storage that the Hub hands out. Most staff can't open the
// shared drive; everyone can open a link from here. A Word file is turned
// into a PDF by Drive on the way in, so it reads the same on every phone.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { google } = require('googleapis');
const { Readable } = require('stream');
const { requireLive } = require('./caller');
const M = require('./accessMatrix.gen');

const DRIVE_ID = '0ANOluAAxZB7lUk9PVA';
const FOLDER = 'application/vnd.google-apps.folder';
const GDOC = 'application/vnd.google-apps.document';
const SHARED = { corpora: 'drive', driveId: DRIVE_ID, includeItemsFromAllDrives: true, supportsAllDrives: true };
const DOCS = 'trainingDocs';
const MAX_BYTES = 7 * 1024 * 1024;
const URL_MINUTES = 10;
const SCOPES = { cig: 'CIG', taste: 'Taste Italian Kitchen', heritage: 'Heritage Chophouse', pronto: 'Pronto Gusto', stellas: 'Sunnyside Social', cajun: 'Cajun Depot', blutos: 'Blutos Greek Tavern' };
const WORD = ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'];

const db = () => admin.firestore();
const isLead = (me) => me.role === 'admin' || me.role === 'executive';
function mustLead(me) {
  if (!isLead(me)) throw new HttpsError('permission-denied', 'Only admins and executives can add or change training documents.');
}
// Who may read a section: everyone for CIG; a restaurant's people for its
// own; trainees for Taste (the only restaurant with trainees so far). Never
// Apple's reviewer login ("no document access").
function mayRead(me, scope) {
  if (M.rowForJob(me.job)?.id === 'review') return false;
  if (isLead(me) || scope === 'cig') return true;
  if (me.job === 'Trainee') return scope === 'taste';
  return (me.permissions?.brandIds ?? []).includes(scope);
}
const clean = (s, n) => String(s ?? '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, n);

async function drive() {
  const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
  return google.drive({ version: 'v3', auth: await auth.getClient() });
}
async function ensureChild(d, parentId, name) {
  const esc = String(name).replace(/'/g, "\\'");
  const found = await d.files.list({ q: `'${parentId}' in parents and name = '${esc}' and mimeType = '${FOLDER}' and trashed = false`, fields: 'files(id)', pageSize: 1, ...SHARED });
  if (found.data.files?.[0]) return found.data.files[0].id;
  const made = await d.files.create({ requestBody: { name, mimeType: FOLDER, parents: [parentId] }, fields: 'id', supportsAllDrives: true });
  return made.data.id;
}
// Training › <section>, and its Archive.
async function sectionFolders(d, scope) {
  const top = await ensureChild(d, DRIVE_ID, 'Training');
  const sec = await ensureChild(d, top, SCOPES[scope]);
  return { sec, archive: () => ensureChild(d, sec, 'Archive') };
}

// The PDF the Hub hands out. A PDF as it is; a Word file through Drive.
async function viewPdf(d, bytes, mimeType, name, parentId) {
  if (mimeType === 'application/pdf') return bytes;
  if (!WORD.includes(mimeType)) throw new HttpsError('invalid-argument', 'Use a PDF or a Word file.');
  const tmp = await d.files.create({
    requestBody: { name: 'tmp ' + name, mimeType: GDOC, parents: [parentId] },
    media: { mimeType, body: Readable.from(bytes) }, fields: 'id', supportsAllDrives: true,
  });
  try {
    const out = await d.files.export({ fileId: tmp.data.id, mimeType: 'application/pdf' }, { responseType: 'arraybuffer' });
    return Buffer.from(out.data);
  } finally {
    await d.files.delete({ fileId: tmp.data.id, supportsAllDrives: true }).catch(() => {});
  }
}
async function savePdf(docId, pdf) {
  const path = 'trainingDocs/' + docId + '/' + Date.now() + '.pdf';
  await admin.storage().bucket().file(path).save(pdf, { contentType: 'application/pdf', resumable: false });
  return path;
}
function readFile(file) {
  if (!file || typeof file.dataBase64 !== 'string' || !file.name) throw new HttpsError('invalid-argument', 'Choose the file.');
  const bytes = Buffer.from(file.dataBase64, 'base64');
  if (!bytes.length) throw new HttpsError('invalid-argument', 'That file is empty.');
  if (bytes.length > MAX_BYTES) throw new HttpsError('invalid-argument', 'That file is over 7 MB.');
  const mimeType = String(file.mimeType || '');
  if (mimeType !== 'application/pdf' && !WORD.includes(mimeType)) throw new HttpsError('invalid-argument', 'Use a PDF or a Word file.');
  return { bytes, mimeType, name: clean(file.name, 150) || 'Document' };
}
async function upload(d, parent, f, me) {
  const made = await d.files.create({
    requestBody: { name: f.name, parents: [parent], appProperties: { addedByName: String(me.name ?? '').slice(0, 100) } },
    media: { mimeType: f.mimeType, body: Readable.from(f.bytes) }, fields: 'id, webViewLink', supportsAllDrives: true,
  });
  return made.data;
}
// Rename to "[Archived] …" and move into the section's Archive folder.
async function archiveInDrive(d, fileId, archiveId) {
  const f = await d.files.get({ fileId, fields: 'name, parents, webViewLink', supportsAllDrives: true });
  const name = f.data.name.startsWith('[Archived]') ? f.data.name : '[Archived] ' + f.data.name;
  const moved = await d.files.update({
    fileId, requestBody: { name }, addParents: archiveId, removeParents: (f.data.parents ?? []).join(','),
    fields: 'id, name, webViewLink', supportsAllDrives: true,
  });
  return moved.data;
}

exports.trainingDocAdd = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
  const me = await requireLive(request);
  mustLead(me);
  const { scope, title, note, file } = request.data || {};
  if (!SCOPES[scope]) throw new HttpsError('invalid-argument', 'Which section?');
  const t = clean(title, 120);
  if (!t) throw new HttpsError('invalid-argument', 'Give it a title.');
  const f = readFile(file);
  const d = await drive();
  const { sec } = await sectionFolders(d, scope);
  const up = await upload(d, sec, f, me);
  const ref = db().collection(DOCS).doc();
  const viewPath = await savePdf(ref.id, await viewPdf(d, f.bytes, f.mimeType, f.name, sec));
  const n = (await db().collection(DOCS).where('scope', '==', scope).get()).size;
  await ref.set({
    scope, title: t, note: clean(note, 200), order: n + 1,
    fileName: f.name, mimeType: f.mimeType, driveFileId: up.id, driveUrl: up.webViewLink ?? null, viewPath,
    oldCount: 0, updatedAt: Date.now(), updatedByName: me.name ?? '', addedAt: Date.now(), addedByName: me.name ?? '',
  });
  return { ok: true, id: ref.id };
});

exports.trainingDocReplace = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
  const me = await requireLive(request);
  mustLead(me);
  const { id, file } = request.data || {};
  const ref = db().collection(DOCS).doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That document is no longer here.');
  const cur = snap.data();
  const f = readFile(file);
  const d = await drive();
  const { sec, archive } = await sectionFolders(d, cur.scope);
  const up = await upload(d, sec, f, me);
  const viewPath = await savePdf(ref.id, await viewPdf(d, f.bytes, f.mimeType, f.name, sec));
  let old = null;
  if (cur.driveFileId) old = await archiveInDrive(d, cur.driveFileId, await archive()).catch(() => null);
  await ref.collection('versions').add({
    fileName: old?.name ?? '[Archived] ' + (cur.fileName ?? cur.title), driveUrl: old?.webViewLink ?? cur.driveUrl ?? null,
    viewPath: cur.viewPath ?? null, wasUpdatedAt: cur.updatedAt ?? null, archivedAt: Date.now(), archivedByName: me.name ?? '',
  });
  await ref.update({
    fileName: f.name, mimeType: f.mimeType, driveFileId: up.id, driveUrl: up.webViewLink ?? null, viewPath,
    oldCount: admin.firestore.FieldValue.increment(1), updatedAt: Date.now(), updatedByName: me.name ?? '',
  });
  return { ok: true };
});

// Older copies already in Drive, filed as old versions of a document.
exports.trainingDocArchiveOld = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
  const me = await requireLive(request);
  if (me.role !== 'admin') throw new HttpsError('permission-denied', 'Admins only.');
  const { id, driveFileIds } = request.data || {};
  const ref = db().collection(DOCS).doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That document is no longer here.');
  if (!Array.isArray(driveFileIds) || !driveFileIds.length || driveFileIds.length > 10) throw new HttpsError('invalid-argument', 'Which files?');
  const d = await drive();
  const { archive } = await sectionFolders(d, snap.data().scope);
  const archiveId = await archive();
  let n = 0;
  for (const fileId of driveFileIds) {
    const meta = await d.files.get({ fileId: String(fileId), fields: 'id, name, mimeType, modifiedTime, driveId', supportsAllDrives: true });
    if (meta.data.driveId !== DRIVE_ID) throw new HttpsError('permission-denied', 'Only files in the CIG shared drive.');
    let viewPath = null;
    if (meta.data.mimeType === 'application/pdf') {
      const bytes = await d.files.get({ fileId: meta.data.id, alt: 'media', supportsAllDrives: true }, { responseType: 'arraybuffer' });
      viewPath = await savePdf(ref.id, Buffer.from(bytes.data));
    }
    const moved = await archiveInDrive(d, meta.data.id, archiveId);
    await ref.collection('versions').add({
      fileName: moved.name, driveUrl: moved.webViewLink ?? null, viewPath,
      wasUpdatedAt: meta.data.modifiedTime ? Date.parse(meta.data.modifiedTime) : null, archivedAt: Date.now(), archivedByName: me.name ?? '',
    });
    n++;
  }
  await ref.update({ oldCount: admin.firestore.FieldValue.increment(n) });
  return { ok: true, archived: n };
});

exports.trainingDocUrl = onCall(async (request) => {
  const me = await requireLive(request);
  const { id, versionId } = request.data || {};
  const ref = db().collection(DOCS).doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That document is no longer here.');
  const docData = snap.data();
  if (!mayRead(me, docData.scope)) throw new HttpsError('permission-denied', "That document isn't for your restaurant.");
  let path = docData.viewPath;
  if (versionId) {
    if (!isLead(me)) throw new HttpsError('permission-denied', 'Old versions are for admins and executives.');
    const v = await ref.collection('versions').doc(String(versionId)).get();
    if (!v.exists) throw new HttpsError('not-found', 'That version is no longer here.');
    path = v.data().viewPath;
    if (!path) return { url: v.data().driveUrl ?? null };
  }
  if (!path || !path.startsWith('trainingDocs/' + ref.id + '/')) throw new HttpsError('not-found', 'No file yet.');
  const [url] = await admin.storage().bucket().file(path).getSignedUrl({ action: 'read', expires: Date.now() + URL_MINUTES * 60 * 1000 });
  return { url };
});
