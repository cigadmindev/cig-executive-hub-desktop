// Health & safety records (Dec 2026, Brenner): each location's health
// inspections, pest control visits and grease trap services, on its
// Operational POC page.
//
//   safetyLogVisit     log a visit (date, grade or what was done, notes, an
//                      optional report filed to the location's Drive under
//                      Operations › Health & Safety Records › <type>).
//                      A C grade tells the GM straight away.
//   safetyMarkFixed    the GM says a failed inspection's items are fixed.
//   safetySaveSettings each location's own health department name and how
//                      often pest control and the grease trap are due.
//   safetyRemoveVisit  admins only: take off a visit logged by mistake (the
//                      Drive file stays).
//   safetyServsafeSave / safetyServsafeRemove (28 Dec 2026): each manager's
//                      ServSafe certificate - who, when it runs out, a copy
//                      (Operations › Health & Safety Records › ServSafe).
//   safetyWatch        09:00 every day: a pest control or grease trap visit
//                      past due, or a failed inspection not marked fixed →
//                      the GM. Still not dealt with 3 days later → Ronnie.
//                      A ServSafe certificate 30 days from running out →
//                      the GM once; run out → the GM, then Ronnie 3 days on.
//
// Everything is written here, not from the browser, so the rules only ever
// let people read their own restaurants' records.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');
const { google } = require('googleapis');
const { Readable } = require('stream');
const { notifyPeople, resolveRef, ACTION } = require('./notify');
const R = require('./routing');
const M = require('./accessMatrix.gen');
const { requireLive } = require('./caller');

const ZONE = 'America/Chicago';
const VISITS = 'safetyVisits';
const SETTINGS = 'safetySettings';
const ALERTS = 'safetyAlerts';
const DRIVE_ID = '0ANOluAAxZB7lUk9PVA';
const FOLDER = 'application/vnd.google-apps.folder';
const SHARED = { corpora: 'drive', driveId: DRIVE_ID, includeItemsFromAllDrives: true, supportsAllDrives: true };
const MAX_BYTES = 7 * 1024 * 1024;
const ESCALATE_DAYS = 3;
const KINDS = {
  health: { label: 'Health inspection', folder: 'Health Inspections' },
  pest: { label: 'Pest control', folder: 'Pest Control' },
  grease: { label: 'Grease trap', folder: 'Grease Trap' },
};
const GRADES = ['A', 'B', 'C'];
const FAILED = (v) => v.kind === 'health' && v.grade === 'C';
const DAY = 24 * 60 * 60 * 1000;

const centralKey = (d) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t) => p.find((x) => x.type === t).value;
  return g('year') + '-' + g('month') + '-' + g('day');
};
const addDays = (key, n) => new Date(Date.parse(key + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
const pretty = (key) => new Date(key + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const text = (s, n) => (typeof s === 'string' ? s.trim().slice(0, n) : '');

// Who may log and change: admins, and anyone with Full on Operational POC
// who has this location (GMs, assistant managers, Shannon, Ronnie, Bobbie).
async function mayEdit(me, brandId, locationId) {
  if (me.role === 'admin') return;
  const matrix = await R.liveMatrix();
  const level = M.accessLevel(me, 'operationalPoc', matrix);
  if (!['full', 'assign'].includes(level)) throw new HttpsError('permission-denied', 'Logging visits needs Full on Operational POC.');
  if (!(R.seesLocation(me, brandId, locationId) || me.alsoJob?.locationId === locationId)) throw new HttpsError('permission-denied', 'That location is not one of yours.');
}
async function where(locationId) {
  const brandId = await R.brandForLocation(locationId);
  if (!brandId) throw new HttpsError('not-found', 'Which location?');
  return brandId;
}
const pathFor = (brandId, locationId) => '/brand/' + brandId + '/location/' + locationId + '/operational-poc#health-safety';

// ---- Drive: Operations › Health & Safety Records › <type> ----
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
// The location's Operations folder: the parent of any Operations folder the
// Drive setup recorded for it.
async function operationsFolder(d, locationId) {
  const snap = await admin.firestore().collection('categoryDriveLinks').where('locationId', '==', locationId).where('categoryId', '==', 'operations').get();
  for (const doc of snap.docs) {
    const m = String(doc.data().driveUrl ?? '').match(/folders\/([\w-]+)/);
    if (!m) continue;
    const f = await d.files.get({ fileId: m[1], fields: 'parents', supportsAllDrives: true }).catch(() => null);
    const parent = f?.data?.parents?.[0];
    if (parent) return parent;
  }
  throw new HttpsError('failed-precondition', "This location's Drive folders aren't set up yet, so the report can't be filed. Log the visit without it, or run Drive setup first.");
}

exports.safetyLogVisit = onCall({ timeoutSeconds: 120, memory: '512MiB', secrets: ['RESEND_API_KEY'] }, async (request) => {
  const me = await requireLive(request);
  const { locationId, kind, date, grade, summary, notes, file } = request.data || {};
  if (!KINDS[kind]) throw new HttpsError('invalid-argument', 'Which kind of visit?');
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpsError('invalid-argument', 'When was the visit?');
  if (date > centralKey(new Date())) throw new HttpsError('invalid-argument', "That date hasn't happened yet.");
  if (kind === 'health' && !GRADES.includes(grade)) throw new HttpsError('invalid-argument', 'Pick the grade the inspector gave.');
  const brandId = await where(locationId);
  await mayEdit(me, brandId, locationId);

  let fileUrl = null;
  let fileName = null;
  if (file && typeof file.dataBase64 === 'string') {
    const bytes = Buffer.from(file.dataBase64, 'base64');
    if (!bytes.length) throw new HttpsError('invalid-argument', 'That file is empty.');
    if (bytes.length > MAX_BYTES) throw new HttpsError('invalid-argument', 'That file is over 7 MB. Try a smaller photo or PDF.');
    const d = await drive();
    const ops = await operationsFolder(d, locationId);
    const top = await ensureChild(d, ops, 'Health & Safety Records');
    const sub = await ensureChild(d, top, KINDS[kind].folder);
    const ext = (String(file.name ?? '').match(/\.[A-Za-z0-9]{1,5}$/) ?? [''])[0];
    const place = await R.locationName(locationId);
    fileName = (date + ' ' + KINDS[kind].label + ' - ' + place + (grade ? ' (' + grade + ')' : '')).replace(/[\\/:*?"<>|]/g, '') + ext;
    const made = await d.files.create({
      requestBody: { name: fileName, parents: [sub], appProperties: { addedByName: String(me.name ?? '').slice(0, 100) } },
      media: { mimeType: typeof file.mimeType === 'string' && file.mimeType ? file.mimeType : 'application/octet-stream', body: Readable.from(bytes) },
      fields: 'id, webViewLink', supportsAllDrives: true,
    });
    fileUrl = made.data.webViewLink;
  }

  const db = admin.firestore();
  const visit = {
    brandId, locationId, kind, date,
    grade: kind === 'health' ? grade : null,
    summary: text(summary, 200), notes: text(notes, 2000),
    fileUrl, fileName,
    loggedByUid: me.uid, loggedByName: me.name ?? '', loggedAt: Date.now(),
    fixedAt: null, fixedByName: null, fixedNote: null,
  };
  const ref = await db.collection(VISITS).add(visit);

  // A visit clears the "past due" alert for its kind; a passing inspection
  // clears any failed one before it.
  await resolveRef('safety/' + locationId + '/' + kind, me.name ?? null);
  if (kind === 'health' && grade !== 'C') {
    const open = await db.collection(VISITS).where('locationId', '==', locationId).where('kind', '==', 'health').where('fixedAt', '==', null).get();
    for (const v of open.docs) {
      if (v.id !== ref.id && v.data().grade === 'C' && v.data().date <= date) {
        await v.ref.update({ fixedAt: Date.now(), fixedByName: me.name ?? '', fixedNote: 'Re-inspected: ' + grade });
        await resolveRef('safetyVisit/' + v.id, me.name ?? null);
      }
    }
  }

  if (FAILED(visit)) {
    const users = await R.activeUsers();
    const lead = R.leadAt(users, brandId, locationId);
    const place = await R.locationName(locationId);
    await notifyPeople(lead.people, 'Health inspection: C grade · ' + place, 'Inspected ' + pretty(date) + '. Fix the items and mark it fixed in the Hub. Ronnie hears in ' + ESCALATE_DAYS + ' days if it is still open.', {
      speed: ACTION, topic: 'safety', ref: 'safetyVisit/' + ref.id, path: pathFor(brandId, locationId), button: 'Open Health & safety',
      why: 'You got this because ' + lead.why + ' ' + place + '.',
    });
    await ref.update({ gmAlertedAt: Date.now() });
  }
  return { ok: true, id: ref.id, fileUrl };
});

exports.safetyMarkFixed = onCall({ secrets: ['RESEND_API_KEY'] }, async (request) => {
  const me = await requireLive(request);
  const { id, note } = request.data || {};
  const db = admin.firestore();
  const snap = typeof id === 'string' ? await db.collection(VISITS).doc(id).get() : null;
  if (!snap?.exists) throw new HttpsError('not-found', 'That visit is no longer on the list.');
  const v = snap.data();
  await mayEdit(me, v.brandId, v.locationId);
  if (!FAILED(v)) throw new HttpsError('failed-precondition', 'Only a failed inspection needs marking fixed.');
  if (v.fixedAt) return { ok: true };
  await snap.ref.update({ fixedAt: Date.now(), fixedByName: me.name ?? '', fixedNote: text(note, 500) || null });
  await resolveRef('safetyVisit/' + id, me.name ?? null);
  return { ok: true };
});

exports.safetySaveSettings = onCall(async (request) => {
  const me = await requireLive(request);
  const { locationId, healthAgency, pestEveryDays, greaseEveryDays } = request.data || {};
  const brandId = await where(locationId);
  await mayEdit(me, brandId, locationId);
  const gap = (n) => {
    if (n === null || n === '' || n === undefined) return null;
    const x = Math.round(Number(n));
    if (!Number.isFinite(x) || x < 1 || x > 730) throw new HttpsError('invalid-argument', 'Use a number of days between 1 and 730, or leave it empty.');
    return x;
  };
  await admin.firestore().collection(SETTINGS).doc(locationId).set({
    brandId, locationId,
    healthAgency: text(healthAgency, 120),
    pestEveryDays: gap(pestEveryDays), greaseEveryDays: gap(greaseEveryDays),
    updatedByName: me.name ?? '', updatedAt: Date.now(),
  });
  return { ok: true };
});

// ServSafe (28 Dec 2026, Brenner): every manager's certificate, ready for
// the inspector. A new certificate for the same person replaces the old
// record (the old file stays in Drive).
const SERVSAFE = 'safetyServsafe';
exports.safetyServsafeSave = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
  const me = await requireLive(request);
  const { id, locationId, personName, personUid, expires, file } = request.data || {};
  const brandId = await where(locationId);
  await mayEdit(me, brandId, locationId);
  const name = text(personName, 80);
  if (!name) throw new HttpsError('invalid-argument', "Whose certificate is it?");
  if (typeof expires !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw new HttpsError('invalid-argument', 'When does it run out?');
  const db = admin.firestore();
  let fileUrl = null;
  let fileName = null;
  if (file && typeof file.dataBase64 === 'string') {
    const bytes = Buffer.from(file.dataBase64, 'base64');
    if (!bytes.length || bytes.length > MAX_BYTES) throw new HttpsError('invalid-argument', 'Use a photo or PDF under 7 MB.');
    const d = await drive();
    const ops = await operationsFolder(d, locationId);
    const top = await ensureChild(d, ops, 'Health & Safety Records');
    const sub = await ensureChild(d, top, 'ServSafe');
    const ext = (String(file.name ?? '').match(/\.[A-Za-z0-9]{1,5}$/) ?? [''])[0];
    fileName = ('ServSafe - ' + name + ' - expires ' + expires).replace(/[\\/:*?"<>|]/g, '') + ext;
    const made = await d.files.create({
      requestBody: { name: fileName, parents: [sub], appProperties: { addedByName: String(me.name ?? '').slice(0, 100) } },
      media: { mimeType: typeof file.mimeType === 'string' && file.mimeType ? file.mimeType : 'application/octet-stream', body: Readable.from(bytes) },
      fields: 'id, webViewLink', supportsAllDrives: true,
    });
    fileUrl = made.data.webViewLink;
  }
  const rec = { brandId, locationId, personName: name, personUid: typeof personUid === 'string' ? personUid : null, expires, loggedByName: me.name ?? '', loggedAt: Date.now() };
  if (fileUrl) Object.assign(rec, { fileUrl, fileName });
  if (id) {
    const ref = db.collection(SERVSAFE).doc(String(id));
    const cur = await ref.get();
    if (!cur.exists || cur.data().locationId !== locationId) throw new HttpsError('not-found', 'That certificate is no longer here.');
    await ref.update(rec);
    await resolveRef('servsafe/' + id, me.name ?? null);
    return { ok: true, id };
  }
  const ref = await db.collection(SERVSAFE).add({ fileUrl: null, fileName: null, ...rec });
  return { ok: true, id: ref.id };
});
exports.safetyServsafeRemove = onCall(async (request) => {
  const me = await requireLive(request);
  const ref = admin.firestore().collection(SERVSAFE).doc(String((request.data || {}).id || ''));
  const snap = await ref.get();
  if (!snap.exists) return { ok: true };
  await mayEdit(me, snap.data().brandId, snap.data().locationId);
  await ref.delete();
  await resolveRef('servsafe/' + ref.id, me.name ?? null);
  return { ok: true };
});

exports.safetyRemoveVisit = onCall(async (request) => {
  const me = await requireLive(request);
  if (me.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can take a visit off.');
  const { id } = request.data || {};
  const db = admin.firestore();
  const snap = typeof id === 'string' ? await db.collection(VISITS).doc(id).get() : null;
  if (!snap?.exists) return { ok: true };
  await snap.ref.delete();
  await resolveRef('safetyVisit/' + id, me.name ?? null);
  return { ok: true };
});

// ---- The daily watch ----
// One alert record per thing that is wrong (safetyAlerts/{key}): GM first,
// Ronnie after ESCALATE_DAYS if it is still wrong. The key carries the due
// date, so logging a visit (a new due date) starts the next one fresh.
async function alertStep(db, key, users, brandId, locationId, place, title, body, ref) {
  const aRef = db.collection(ALERTS).doc(key);
  const a = (await aRef.get()).data() ?? null;
  const now = Date.now();
  if (!a) {
    const lead = R.leadAt(users, brandId, locationId);
    await notifyPeople(lead.people, title, body + ' Ronnie hears in ' + ESCALATE_DAYS + ' days if it is still open.', {
      speed: ACTION, topic: 'safety', ref, path: pathFor(brandId, locationId), button: 'Open Health & safety',
      why: 'You got this because ' + lead.why + ' ' + place + '.', throttleKey: key,
    });
    await aRef.set({ locationId, brandId, gmAt: now, cooAt: null });
  } else if (!a.cooAt && now - a.gmAt >= ESCALATE_DAYS * DAY) {
    await notifyPeople(R.backup(users), 'Still open after ' + ESCALATE_DAYS + ' days: ' + title, body + " The GM was told and it hasn't been dealt with yet.", {
      speed: ACTION, topic: 'safety', ref, path: pathFor(brandId, locationId), button: 'Open Health & safety',
      why: 'You got this because the GM at ' + place + " was told " + ESCALATE_DAYS + " days ago and it's still open.", throttleKey: key + '-coo',
    });
    await aRef.update({ cooAt: now });
  }
}

exports.safetyWatch = onSchedule({ schedule: '0 9 * * *', timeZone: ZONE, secrets: ['RESEND_API_KEY'], timeoutSeconds: 300 }, async () => {
  const db = admin.firestore();
  const users = await R.activeUsers();
  const today = centralKey(new Date());

  // Past due: pest control and the grease trap, by each location's own gap.
  const settings = await db.collection(SETTINGS).get();
  for (const s of settings.docs) {
    const cfg = s.data();
    const place = await R.locationName(cfg.locationId);
    for (const kind of ['pest', 'grease']) {
      const every = cfg[kind + 'EveryDays'];
      if (!every) continue;
      const last = await db.collection(VISITS).where('locationId', '==', cfg.locationId).where('kind', '==', kind).orderBy('date', 'desc').limit(1).get();
      if (last.empty) continue; // Nothing logged yet: no date to count from.
      const due = addDays(last.docs[0].data().date, every);
      if (today <= due) continue;
      await alertStep(db, 'due-' + cfg.locationId + '-' + kind + '-' + due, users, cfg.brandId, cfg.locationId, place,
        KINDS[kind].label + ' past due · ' + place, 'It was due ' + pretty(due) + ' (every ' + every + ' days). Log the visit in the Hub once it has been done.',
        'safety/' + cfg.locationId + '/' + kind);
    }
  }

  // ServSafe: 30 days out → the GM once; run out → GM, then Ronnie.
  const certs = await db.collection(SERVSAFE).get();
  for (const c of certs.docs) {
    const x = c.data();
    const place = await R.locationName(x.locationId);
    if (today > x.expires) {
      await alertStep(db, 'servsafe-out-' + c.id + '-' + x.expires, users, x.brandId, x.locationId, place,
        'ServSafe ran out · ' + x.personName + ' · ' + place, x.personName + "'s ServSafe certificate ran out on " + pretty(x.expires) + '. Add the renewed one in the Hub.', 'servsafe/' + c.id);
    } else if (addDays(today, 30) >= x.expires) {
      const key = 'servsafe-soon-' + c.id + '-' + x.expires;
      const aRef = db.collection(ALERTS).doc(key);
      if (!(await aRef.get()).exists) {
        const lead = R.leadAt(users, x.brandId, x.locationId);
        await notifyPeople(lead.people, 'ServSafe runs out soon · ' + x.personName, x.personName + "'s ServSafe certificate runs out " + pretty(x.expires) + '. Book the renewal, then add the new certificate in the Hub.', {
          speed: ACTION, topic: 'safety', ref: 'servsafe/' + c.id, path: pathFor(x.brandId, x.locationId), button: 'Open Health & safety',
          why: 'You got this because ' + lead.why + ' ' + place + '.', throttleKey: key,
        });
        await aRef.set({ locationId: x.locationId, brandId: x.brandId, gmAt: Date.now(), cooAt: Date.now() });
      }
    }
  }

  // Failed inspections not marked fixed.
  const open = await db.collection(VISITS).where('kind', '==', 'health').where('grade', '==', 'C').where('fixedAt', '==', null).get();
  for (const v of open.docs) {
    const x = v.data();
    const key = 'failed-' + v.id;
    // The GM was told when it was logged; start the clock from then.
    if (x.gmAlertedAt && !(await db.collection(ALERTS).doc(key).get()).exists) {
      await db.collection(ALERTS).doc(key).set({ locationId: x.locationId, brandId: x.brandId, gmAt: x.gmAlertedAt, cooAt: null });
    }
    const place = await R.locationName(x.locationId);
    await alertStep(db, key, users, x.brandId, x.locationId, place, 'Health inspection: C grade · ' + place,
      'Inspected ' + pretty(x.date) + ' and not marked fixed yet.', 'safetyVisit/' + v.id);
  }
});
