// Trainees (28 Dec 2026, Brenner and Cameron): a new manager in training,
// their trainer, the weekly schedule, the daily log and their progress.
//
//   traineeStart     GMs and AGMs (at that location), Ronnie, Cameron and
//                    admins start a trainee: an existing Hub person, the
//                    program, the location, the trainer and a start date.
//   traineeUpdate    the same people change the trainer, where they train,
//                    or where they'll work afterwards (a trainee can train
//                    at one restaurant until theirs opens).
//   traineeSchedule  the trainer (or those managers) ticks the week's
//                    training days.
//   traineeLog       the daily log, Cameron's form question for question. Filed
//                    as a PDF to Trainees › <name> · <program> in Drive.
//   traineeComplete  training done: pick the concept and location. The folder
//                    moves to that location's Staffing › Administrative
//                    Documentation, a shortcut goes in Staffing › Employee
//                    Files › "Last, First", and a certificate is added.
//   traineeEvening   21:00 - a scheduled day with no log: the trainer.
//   traineeMorning   09:00 - still missing from yesterday: the GM; from the
//                    day before: Ronnie. Mondays: a trainer whose week isn't
//                    scheduled yet.
//
// Everything is written here; the rules only let people read the trainees
// they train, look after or are.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');
const { google } = require('googleapis');
const { Readable } = require('stream');
const { notifyPeople, resolveRef, ACTION } = require('./notify');
const R = require('./routing');
const M = require('./accessMatrix.gen');
const { requireLive } = require('./caller');
const { PROGRAMS, allSkills } = require('./trainingPrograms');

const ZONE = 'America/Chicago';
const DRIVE_ID = '0ANOluAAxZB7lUk9PVA';
const FOLDER = 'application/vnd.google-apps.folder';
const SHORTCUT = 'application/vnd.google-apps.shortcut';
const SHARED = { corpora: 'drive', driveId: DRIVE_ID, includeItemsFromAllDrives: true, supportsAllDrives: true };
const COL = 'trainees';
const DAY = 24 * 60 * 60 * 1000;
// Who looks after trainees (with admins): Ronnie (COO), and the GM or AGM
// at that location. Cameron is a GM. Not executives (Brenner, 28 Dec).
const LEADS = ['coo'];
const HERE = ['gm', 'agm'];

const db = () => admin.firestore();
const text = (s, n) => (typeof s === 'string' ? s.trim().slice(0, n) : '');
const centralKey = (d) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t) => p.find((x) => x.type === t).value;
  return g('year') + '-' + g('month') + '-' + g('day');
};
const addDays = (key, n) => new Date(Date.parse(key + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
// The Monday of a date's week - the schedule's key.
const weekOf = (key) => { const d = new Date(key + 'T12:00:00Z'); const back = (d.getUTCDay() + 6) % 7; return addDays(key, -back); };
const pretty = (key) => new Date(key + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const pathFor = (id) => '/training/trainees/' + id;

const rowOf = (u) => (u.role === 'admin' ? 'admin' : M.rowForJob(u.job)?.id ?? null);
function mayStart(u, brandId, locationId) {
  const row = rowOf(u);
  if (row === 'admin' || LEADS.includes(row)) return true;
  if (HERE.includes(row) && (R.seesLocation(u, brandId, locationId) || u.alsoJob?.locationId === locationId)) return true;
  return HERE.includes(M.rowForJob(u.alsoJob?.job)?.id) && u.alsoJob?.locationId === locationId;
}
const mayRun = (u, t) => mayStart(u, t.brandId, t.locationId) || u.uid === t.trainerUid;
async function load(id) {
  const ref = db().collection(COL).doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That trainee is no longer here.');
  return { ref, t: snap.data() };
}
async function person(uid) {
  const s = await db().collection('users').doc(String(uid || '')).get();
  if (!s.exists || s.data().active === false || s.data().isGhost) throw new HttpsError('invalid-argument', 'Pick someone with an active Hub login.');
  return { uid: s.id, ...s.data() };
}

// ---- Drive ----
async function drive() {
  const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
  return google.drive({ version: 'v3', auth: await auth.getClient() });
}
async function ensureChild(d, parentId, name) {
  const esc = String(name).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const found = await d.files.list({ q: `'${parentId}' in parents and name = '${esc}' and mimeType = '${FOLDER}' and trashed = false`, fields: 'files(id, webViewLink)', pageSize: 1, ...SHARED });
  if (found.data.files?.[0]) return found.data.files[0];
  const made = await d.files.create({ requestBody: { name, mimeType: FOLDER, parents: [parentId] }, fields: 'id, webViewLink', supportsAllDrives: true });
  return made.data;
}
async function staffingFolder(locationId, itemName) {
  const snap = await db().collection('categoryDriveLinks').where('locationId', '==', locationId).where('categoryId', '==', 'staffing').where('itemName', '==', itemName).get();
  const url = snap.docs.map((x) => x.data().driveUrl).find(Boolean);
  return url?.match(/folders\/([\w-]+)/)?.[1] ?? null;
}
const lastFirst = (name) => { const p = String(name || '').trim().split(/\s+/); return p.length > 1 ? p[p.length - 1] + ', ' + p.slice(0, -1).join(' ') : p[0] || 'Unknown'; };
async function traineeFolder(d, t) {
  if (t.driveFolderId) return t.driveFolderId;
  const top = await ensureChild(d, DRIVE_ID, 'Trainees');
  const f = await ensureChild(d, top.id, t.name + ' · ' + (PROGRAMS[t.programId]?.title ?? 'Training'));
  return f.id;
}
async function filePdf(d, folderId, name, bytes) {
  const made = await d.files.create({
    requestBody: { name, parents: [folderId], mimeType: 'application/pdf' },
    media: { mimeType: 'application/pdf', body: Readable.from(Buffer.from(bytes)) }, fields: 'id, webViewLink', supportsAllDrives: true,
  });
  return made.data;
}

// ---- The PDFs, in CIG's outline template ----
async function logPdf(t, log, where) {
  const { CigDoc, LEFT, RIGHT } = require('./cigPdf');
  const p = PROGRAMS[t.programId];
  const d = await CigDoc.create({ eyebrow: p.title + ' · ' + where, title: 'Daily Training Log', category: 'Training' });
  d.header('Week ' + log.week + ' · ' + p.weeksList[log.week - 1].title + '. One log per training day, filled in by the trainer.');
  const half = (LEFT + RIGHT) / 2;
  d.label('The day');
  d.y -= 16; d.field(LEFT, half - 12, 'Manager', t.name); d.field(half + 12, RIGHT, 'Trainer', log.trainerName || t.trainerName);
  d.y -= 18; d.field(LEFT, half - 12, 'Date', pretty(log.date)); d.field(half + 12, RIGHT, 'Location', where);
  d.y -= 18; d.field(LEFT, half - 12, 'Manager shift', log.managerShift || '-'); d.field(half + 12, RIGHT, 'Trainer shift', log.trainerShift || '-');
  const list = (label, items) => {
    d.y -= 24; d.label(label);
    if (!items.length) { d.y -= 14; d.text('None checked.', { size: 8 }); return; }
    for (const it of items) { d.y -= 13; d.need?.(16); d.text('-  ' + it, { size: 8.4 }); }
  };
  list('Focus covered', log.focus);
  list('Week ' + log.week + ' new skills covered', log.skills);
  const para = (label, s) => {
    if (!s) return;
    d.y -= 24; d.label(label);
    for (const line of d.wrap(s, 8.4, RIGHT - LEFT)) { d.y -= 12; d.need?.(16); d.text(line, { size: 8.4 }); }
  };
  para('Other focus covered', log.otherFocus);
  para('Trainer notes', log.notes);
  para('Additional training completed', log.additional);
  return d.save();
}
async function certificatePdf(t, where, done) {
  const { CigDoc, LEFT, RIGHT } = require('./cigPdf');
  const p = PROGRAMS[t.programId];
  const d = await CigDoc.create({ eyebrow: 'CIG Concepts · ' + where, title: p.title + ' Certificate', category: 'Training' });
  d.header('This confirms that ' + t.name + ' completed ' + p.title + ' with ' + (t.trainerName || 'their trainer') + ': ' + done.days + ' training days logged and ' + done.skills + ' of ' + done.total + ' skills covered.');
  const half = (LEFT + RIGHT) / 2;
  d.y -= 8; d.label('Completed');
  d.y -= 16; d.field(LEFT, half - 12, 'Name', t.name); d.field(half + 12, RIGHT, 'Trainer', t.trainerName || '');
  d.y -= 18; d.field(LEFT, half - 12, 'Started', pretty(t.startDate)); d.field(half + 12, RIGHT, 'Completed', pretty(centralKey(new Date())));
  d.y -= 34; d.label('Signatures');
  d.y -= 22; d.field(LEFT, half - 12, 'Trainee', ''); d.field(half + 12, RIGHT, 'Trainer', '');
  d.y -= 22; d.field(LEFT, half - 12, 'General Manager', ''); d.field(half + 12, RIGHT, 'Date', '');
  return d.save();
}

// ---- Callables ----
exports.traineeStart = onCall({ timeoutSeconds: 60 }, async (request) => {
  const me = await requireLive(request);
  const { uid, programId, locationId, trainerUid, startDate, transferLocationId } = request.data || {};
  const p = PROGRAMS[programId];
  if (!p) throw new HttpsError('invalid-argument', 'Which program?');
  const brandId = await R.brandForLocation(locationId);
  if (!brandId) throw new HttpsError('invalid-argument', 'Which location?');
  if (!mayStart(me, brandId, locationId)) throw new HttpsError('permission-denied', 'Trainees are started by the GM or AGM there, Ronnie, Cameron or an admin.');
  if (!isDate(startDate)) throw new HttpsError('invalid-argument', 'When do they start?');
  const moveTo = transferLocationId || locationId;
  if (!(await R.brandForLocation(moveTo))) throw new HttpsError('invalid-argument', "Where will they work after training?");
  const who = await person(uid);
  const trainer = await person(trainerUid);
  if (who.uid === trainer.uid) throw new HttpsError('invalid-argument', "A trainee can't be their own trainer.");
  const dup = await db().collection(COL).where('uid', '==', who.uid).where('status', '==', 'active').get();
  if (!dup.empty) throw new HttpsError('already-exists', who.name + ' is already in training.');
  const ref = db().collection(COL).doc();
  const t = {
    uid: who.uid, name: who.name ?? '', programId, brandId, locationId, transferLocationId: moveTo,
    trainerUid: trainer.uid, trainerName: trainer.name ?? '', startDate, status: 'active',
    daysLogged: 0, skillsDone: {}, schedule: {}, lastLogDate: null,
    driveFolderId: null, driveFolderUrl: null,
    createdByName: me.name ?? '', createdAt: Date.now(),
  };
  try {
    const d = await drive();
    const top = await ensureChild(d, DRIVE_ID, 'Trainees');
    const f = await ensureChild(d, top.id, t.name + ' · ' + p.title);
    t.driveFolderId = f.id; t.driveFolderUrl = f.webViewLink ?? null;
  } catch (e) { console.error('trainee folder: ' + e.message); }
  await ref.set(t);
  const where = await R.locationName(locationId);
  await notifyPeople([trainer], "You're training " + t.name, p.title + ' at ' + where + (moveTo !== locationId ? ' (then moving to ' + (await R.locationName(moveTo)) + ')' : '') + ', starting ' + pretty(startDate) + '. Each Monday, tick their training days; after each one, fill in the daily log.', {
    speed: ACTION, topic: 'training', path: pathFor(ref.id), button: 'Open their training', why: (me.name ?? 'A manager') + ' made you their trainer.',
  });
  return { ok: true, id: ref.id };
});

exports.traineeUpdate = onCall(async (request) => {
  const me = await requireLive(request);
  const { id, trainerUid, locationId, transferLocationId } = request.data || {};
  const { ref, t } = await load(id);
  if (!mayStart(me, t.brandId, t.locationId)) throw new HttpsError('permission-denied', 'Only the GM or AGM there, Ronnie, Cameron or an admin can change this.');
  const up = {};
  if (locationId && locationId !== t.locationId) {
    const b = await R.brandForLocation(locationId);
    if (!b) throw new HttpsError('invalid-argument', 'Which location?');
    if (!mayStart(me, b, locationId)) throw new HttpsError('permission-denied', "You can't move a trainee to a location that isn't yours.");
    Object.assign(up, { locationId, brandId: b });
  }
  if (transferLocationId && transferLocationId !== t.transferLocationId) {
    if (!(await R.brandForLocation(transferLocationId))) throw new HttpsError('invalid-argument', 'Where will they work after training?');
    up.transferLocationId = transferLocationId;
  }
  const newTrainer = trainerUid && trainerUid !== t.trainerUid;
  let trainer = null;
  if (newTrainer) {
    trainer = await person(trainerUid);
    if (trainer.uid === t.uid) throw new HttpsError('invalid-argument', "A trainee can't be their own trainer.");
    Object.assign(up, { trainerUid: trainer.uid, trainerName: trainer.name ?? '' });
  }
  if (!Object.keys(up).length) return { ok: true };
  await ref.update(up);
  if (!newTrainer) return { ok: true };
  await notifyPeople([trainer], "You're training " + t.name, 'You are now their trainer for ' + PROGRAMS[t.programId].title + '.', {
    speed: ACTION, topic: 'training', path: pathFor(ref.id), button: 'Open their training', why: (me.name ?? 'A manager') + ' made you their trainer.',
  });
  return { ok: true };
});

exports.traineeSchedule = onCall(async (request) => {
  const me = await requireLive(request);
  const { id, week, days, shifts } = request.data || {};
  const { ref, t } = await load(id);
  if (!mayRun(me, t)) throw new HttpsError('permission-denied', 'Only their trainer or their managers can set the schedule.');
  if (!isDate(week) || weekOf(week) !== week) throw new HttpsError('invalid-argument', 'Which week?');
  const ok = (Array.isArray(days) ? days : []).filter((x) => isDate(x) && weekOf(x) === week);
  const sh = {};
  for (const k of ok) if (shifts?.[k]) sh[k] = text(shifts[k], 60);
  await ref.update({ ['schedule.' + week]: { days: [...new Set(ok)].sort(), shifts: sh, setByName: me.name ?? '', setAt: Date.now() } });
  await resolveRef('trainee/' + ref.id + '/week/' + week, me.name ?? null);
  return { ok: true };
});

exports.traineeLog = onCall({ timeoutSeconds: 120, memory: '512MiB', secrets: ['RESEND_API_KEY'] }, async (request) => {
  const me = await requireLive(request);
  const x = request.data || {};
  const { ref, t } = await load(x.id);
  if (t.status !== 'active') throw new HttpsError('failed-precondition', 'This training is finished.');
  if (!mayRun(me, t)) throw new HttpsError('permission-denied', 'Only their trainer or their managers can fill in the log.');
  const p = PROGRAMS[t.programId];
  if (!isDate(x.date) || x.date > centralKey(new Date())) throw new HttpsError('invalid-argument', 'Pick the training day.');
  const week = Math.round(Number(x.week));
  if (!(week >= 1 && week <= p.weeks)) throw new HttpsError('invalid-argument', 'Which week?');
  const wk = p.weeksList[week - 1];
  const pick = (arr, allowed) => [...new Set((Array.isArray(arr) ? arr : []).filter((s) => allowed.includes(s)))];
  const log = {
    date: x.date, week, managerShift: text(x.managerShift, 60), trainerShift: text(x.trainerShift, 60),
    focus: pick(x.focus, wk.focus), skills: pick(x.skills, wk.skills),
    otherFocus: text(x.otherFocus, 300), notes: text(x.notes, 3000), additional: text(x.additional, 2000),
    byUid: me.uid, byName: me.name ?? '', trainerName: t.trainerName, at: Date.now(), fileUrl: null,
  };
  const where = await R.locationName(t.locationId);
  try {
    const d = await drive();
    const folder = await traineeFolder(d, t);
    const f = await filePdf(d, folder, x.date + ' Daily Training Log - ' + t.name + ' (Week ' + week + ').pdf', await logPdf(t, log, where));
    log.fileUrl = f.webViewLink ?? null;
    if (!t.driveFolderId) await ref.update({ driveFolderId: folder });
  } catch (e) { console.error('trainee log to Drive: ' + e.message); }
  await ref.collection('logs').doc(x.date).set(log);
  const n = (await ref.collection('logs').count().get()).data().count;
  const done = { ...(t.skillsDone ?? {}) };
  for (const s of log.skills) done['W' + week + ': ' + s] = true;
  await ref.update({ daysLogged: n, skillsDone: done, lastLogDate: t.lastLogDate && t.lastLogDate > x.date ? t.lastLogDate : x.date });
  await resolveRef('trainee/' + ref.id + '/' + x.date, me.name ?? null);
  return { ok: true, daysLogged: n, filed: !!log.fileUrl };
});

exports.traineeComplete = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
  const me = await requireLive(request);
  const { id, locationId } = request.data || {};
  const { ref, t } = await load(id);
  if (!mayStart(me, t.brandId, t.locationId)) throw new HttpsError('permission-denied', 'Only the GM or AGM there, Ronnie, Cameron or an admin can complete training.');
  if (t.status !== 'active') return { ok: true };
  const brandId = await R.brandForLocation(locationId);
  if (!brandId) throw new HttpsError('invalid-argument', 'Which location will they work at?');
  const adminDocs = await staffingFolder(locationId, 'Administrative Documentation');
  const empFiles = await staffingFolder(locationId, 'Employee Files');
  if (!adminDocs || !empFiles) throw new HttpsError('failed-precondition', "That location's Drive folders aren't set up yet. Run Drive setup for it first.");
  const p = PROGRAMS[t.programId];
  const where = await R.locationName(locationId);
  const d = await drive();
  const folder = await traineeFolder(d, t);
  const total = allSkills(p).length;
  const doneCount = Object.keys(t.skillsDone ?? {}).length;
  const cert = await filePdf(d, folder, p.title + ' Certificate - ' + t.name + '.pdf', await certificatePdf(t, where, { days: t.daysLogged ?? 0, skills: doneCount, total }));
  const meta = await d.files.get({ fileId: folder, fields: 'parents', supportsAllDrives: true });
  const name = p.title + ' - ' + t.name + ' (' + pretty(t.startDate) + ')';
  const moved = await d.files.update({
    fileId: folder, requestBody: { name }, addParents: adminDocs, removeParents: (meta.data.parents ?? []).join(','),
    fields: 'id, webViewLink', supportsAllDrives: true,
  });
  const personFolder = await ensureChild(d, empFiles, lastFirst(t.name));
  await d.files.create({ requestBody: { name, mimeType: SHORTCUT, parents: [personFolder.id], shortcutDetails: { targetId: folder } }, fields: 'id', supportsAllDrives: true });
  await ref.update({
    status: 'complete', completedAt: Date.now(), completedByName: me.name ?? '', finalBrandId: brandId, finalLocationId: locationId,
    driveFolderUrl: moved.data.webViewLink ?? t.driveFolderUrl ?? null, certificateUrl: cert.webViewLink ?? null,
  });
  return { ok: true };
});

exports.traineeRemove = onCall(async (request) => {
  const me = await requireLive(request);
  if (me.role !== 'admin') throw new HttpsError('permission-denied', 'Admins only.');
  const { ref } = await load((request.data || {}).id);
  await ref.update({ status: 'removed', removedByName: me.name ?? '', removedAt: Date.now() });
  return { ok: true };
});

// ---- Reminders ----
async function active() {
  return (await db().collection(COL).where('status', '==', 'active').get()).docs.map((x) => ({ id: x.id, ...x.data() }));
}
const scheduled = (t, day) => (t.schedule?.[weekOf(day)]?.days ?? []).includes(day);
const logged = async (id, day) => (await db().collection(COL).doc(id).collection('logs').doc(day).get()).exists;

exports.traineeEvening = onSchedule({ schedule: '0 21 * * *', timeZone: ZONE, secrets: ['RESEND_API_KEY'], timeoutSeconds: 300 }, async () => {
  const today = centralKey(new Date());
  const users = await R.activeUsers();
  for (const t of await active()) {
    if (!scheduled(t, today) || (await logged(t.id, today))) continue;
    const trainer = users.filter((u) => u.uid === t.trainerUid);
    await notifyPeople(trainer, "Today's training log · " + t.name, "Today was one of " + t.name + "'s training days and the log isn't in yet. The GM hears tomorrow at 9 if it's still missing.", {
      speed: ACTION, topic: 'training', ref: 'trainee/' + t.id + '/' + today, path: pathFor(t.id) + '?log=' + today, button: 'Fill in the log',
      why: "You're " + t.name + "'s trainer.", throttleKey: 'trainee-' + t.id + '-' + today,
    });
  }
});

exports.traineeMorning = onSchedule({ schedule: '0 9 * * *', timeZone: ZONE, secrets: ['RESEND_API_KEY'], timeoutSeconds: 300 }, async () => {
  const today = centralKey(new Date());
  const y1 = addDays(today, -1);
  const y2 = addDays(today, -2);
  const users = await R.activeUsers();
  const monday = weekOf(today) === today;
  for (const t of await active()) {
    const place = await R.locationName(t.locationId);
    if (scheduled(t, y1) && !(await logged(t.id, y1))) {
      const lead = R.leadAt(users, t.brandId, t.locationId);
      await notifyPeople(lead.people, 'Training log missing · ' + t.name, pretty(y1) + ' was a training day and ' + (t.trainerName || 'the trainer') + " hasn't filled in the log. Ronnie hears tomorrow if it's still missing.", {
        speed: ACTION, topic: 'training', ref: 'trainee/' + t.id + '/' + y1, path: pathFor(t.id) + '?log=' + y1, button: 'Open their training',
        why: 'You got this because ' + lead.why + ' ' + place + '.', throttleKey: 'trainee-gm-' + t.id + '-' + y1,
      });
    }
    if (scheduled(t, y2) && !(await logged(t.id, y2))) {
      await notifyPeople(R.backup(users), 'Training log still missing · ' + t.name, pretty(y2) + ' at ' + place + ' (trainer: ' + (t.trainerName || 'not set') + '). The trainer and the GM were told.', {
        speed: ACTION, topic: 'training', ref: 'trainee/' + t.id + '/' + y2, path: pathFor(t.id) + '?log=' + y2, button: 'Open their training',
        why: "You got this because a training log is two days late and nobody's filled it in.", throttleKey: 'trainee-coo-' + t.id + '-' + y2,
      });
    }
    if (monday && today >= weekOf(t.startDate) && !t.schedule?.[today]) {
      await notifyPeople(users.filter((u) => u.uid === t.trainerUid), "Set this week's training days · " + t.name, 'Tick the days ' + t.name + ' is training this week, so the Hub knows when to expect a log.', {
        speed: ACTION, topic: 'training', ref: 'trainee/' + t.id + '/week/' + today, path: pathFor(t.id), button: 'Set the week',
        why: "You're " + t.name + "'s trainer.", throttleKey: 'trainee-week-' + t.id + '-' + today,
      });
    }
  }
});
