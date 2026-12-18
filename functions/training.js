// TASTE BACK-OF-HOUSE TRAINING (Dec 2026)
//
// Six days of videos and a quiz a day. Everything that decides a grade
// happens here, never in the browser: the questions and answers live in
// trainingQuiz/day-N (admins only), a quiz attempt is dealt here (20 at
// random from the day's bank) and marked here. Videos are played through a
// short-lived signed link, only for people allowed to train.
//
// Until an admin opens training in the Hub Editor (hubConfig/training.open),
// only admins can use any of it.
//
// Trainees sign in with a username the manager makes up. Firebase needs an
// email, so the login is username@trainee.cigconcepts.com - an address that
// never receives mail.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { google } = require('googleapis');
const { Readable } = require('stream');
const { requireLive } = require('./caller');
const R = require('./routing');

const BRAND = 'taste';
const DAYS = 6; // Six days from 18 Dec 2026; same as src/data/training.js
const PER_QUIZ = 20;
const PASS = 80;
const TRAINEE_DOMAIN = 'trainee.cigconcepts.com';
const MANAGER_JOBS = ['General Manager', 'Assistant Manager', 'Executive Chef', 'Kitchen Manager'];
const db = () => admin.firestore();

async function config() {
  const snap = await db().collection('hubConfig').doc('training').get();
  return snap.exists ? snap.data() : {};
}
const isAdmin = (me) => me.role === 'admin';
// May take the training: a trainee, or anyone with Taste - once it's open.
const mayTrain = (me, cfg) => isAdmin(me) || (cfg.open === true && (me.job === 'Trainee' || R.seesLocation(me, BRAND)));
// May look after trainees at a location: admins; once open, the COO and
// culinary leads everywhere, and that location's GM, AGM and kitchen leads.
function managesAt(me, cfg, locationId) {
  if (isAdmin(me)) return true;
  if (cfg.open !== true) return false;
  if (['COO', 'Culinary Director', 'Culinary Manager'].includes(me.job)) return true;
  return MANAGER_JOBS.includes(me.job) && R.seesLocation(me, BRAND, locationId);
}

const progressRef = (uid) => db().collection('trainingProgress').doc(uid);

exports.createTrainee = onCall(async (request) => {
  const me = await requireLive(request);
  const cfg = await config();
  const { name, username, password, locationId } = request.data || {};
  if (!managesAt(me, cfg, locationId)) throw new HttpsError('permission-denied', 'You can’t add trainees here.');
  const user = String(username || '').trim().toLowerCase();
  if (!name?.trim() || !locationId) throw new HttpsError('invalid-argument', 'A name and a location are needed.');
  if (!/^[a-z0-9][a-z0-9.\-_]{2,29}$/.test(user)) throw new HttpsError('invalid-argument', 'Usernames are 3 to 30 letters or numbers, no spaces.');
  if (String(password || '').length < 6) throw new HttpsError('invalid-argument', 'The password needs at least 6 characters.');
  const email = user + '@' + TRAINEE_DOMAIN;
  let rec;
  try {
    rec = await admin.auth().createUser({ email, password: String(password), displayName: name.trim() });
  } catch (err) {
    if (err.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'That username is taken. Try another.');
    throw new HttpsError('internal', err.message);
  }
  try {
    await db().collection('users').doc(rec.uid).set({
      // No restaurants on the login: a trainee sees Training and nothing else,
      // and the security rules give them nothing of Taste's to read.
      name: name.trim(), email, username: user, role: 'manager', job: 'Trainee', trainee: true, trainingLocationId: locationId,
      permissions: { brandIds: [], categoryIds: [] },
      active: true, notifyEmail: 'none', pushToken: null, photoUrl: null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(), createdBy: me.uid,
    });
    await progressRef(rec.uid).set({ uid: rec.uid, name: name.trim(), locationId, brandId: BRAND, startedAt: Date.now(), watched: {}, maxPos: {}, days: {} });
  } catch (err) {
    await admin.auth().deleteUser(rec.uid);
    throw new HttpsError('internal', 'The login was not made: ' + err.message);
  }
  return { uid: rec.uid, username: user };
});

// A trainee's new job, once they're through. They keep their username.
exports.promoteTrainee = onCall(async (request) => {
  const me = await requireLive(request);
  const cfg = await config();
  const { uid, job } = request.data || {};
  const p = await progressRef(uid).get();
  if (!p.exists) throw new HttpsError('not-found', 'No trainee found.');
  if (!managesAt(me, cfg, p.data().locationId)) throw new HttpsError('permission-denied', 'You can’t change this trainee.');
  if (!job || job === 'Trainee') throw new HttpsError('invalid-argument', 'Pick their new job.');
  // Their job and their restaurant: the location they trained at.
  await db().collection('users').doc(uid).update({ job, trainee: false, 'permissions.brandIds': [BRAND], 'permissions.locationsByBrand': { [BRAND]: [p.data().locationId] } });
  await progressRef(uid).update({ promotedTo: job, promotedAt: Date.now(), promotedBy: me.name ?? '' });
  return { ok: true };
});

exports.trainingVideoUrl = onCall(async (request) => {
  const me = await requireLive(request);
  const cfg = await config();
  if (!mayTrain(me, cfg)) throw new HttpsError('permission-denied', 'Training isn’t open yet.');
  const { videoId } = request.data || {};
  const video = (cfg.days ?? []).flatMap((d) => d.videos ?? []).find((v) => v.id === videoId);
  if (!video?.path) throw new HttpsError('not-found', 'That video hasn’t been added yet.');
  const [url] = await admin.storage().bucket().file(video.path).getSignedUrl({ action: 'read', expires: Date.now() + 3 * 60 * 60 * 1000 });
  return { url };
});

// Deal a quiz: the day's videos must all be watched and the day before passed.
exports.startQuiz = onCall(async (request) => {
  const me = await requireLive(request);
  const cfg = await config();
  if (!mayTrain(me, cfg)) throw new HttpsError('permission-denied', 'Training isn’t open yet.');
  const day = Number(request.data?.day);
  if (!(day >= 1 && day <= DAYS)) throw new HttpsError('invalid-argument', 'Which day?');
  const ref = progressRef(me.uid);
  const p = (await ref.get()).data() ?? {};
  if (day > 1 && !p.days?.[day - 1]?.passed && !isAdmin(me)) throw new HttpsError('failed-precondition', 'Pass Day ' + (day - 1) + ' first.');
  const videos = cfg.days?.[day - 1]?.videos ?? [];
  const unwatched = videos.filter((v) => v.path && !p.watched?.[v.id]);
  if (unwatched.length && !isAdmin(me)) throw new HttpsError('failed-precondition', 'Watch every video for the day first.');
  const bank = (await db().collection('trainingQuiz').doc('day-' + day).get()).data()?.questions ?? [];
  if (!bank.length) throw new HttpsError('failed-precondition', 'The quiz for Day ' + day + ' isn’t ready yet.');
  const picked = [...bank].sort(() => Math.random() - 0.5).slice(0, PER_QUIZ);
  await ref.set({ uid: me.uid, name: me.name ?? '', brandId: BRAND, pending: { day, ids: picked.map((q) => q.id), at: Date.now() } }, { merge: true });
  return { day, questions: picked.map((q) => ({ id: q.id, q: q.q, options: q.options })) };
});

exports.submitQuiz = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
  const me = await requireLive(request);
  const cfg = await config();
  if (!mayTrain(me, cfg)) throw new HttpsError('permission-denied', 'Training isn’t open yet.');
  const { day, answers } = request.data || {};
  const ref = progressRef(me.uid);
  const p = (await ref.get()).data() ?? {};
  if (!p.pending || p.pending.day !== Number(day)) throw new HttpsError('failed-precondition', 'Start the quiz again.');
  const bank = (await db().collection('trainingQuiz').doc('day-' + day).get()).data()?.questions ?? [];
  const asked = p.pending.ids.map((id) => bank.find((q) => q.id === id)).filter(Boolean);
  const wrong = [];
  let right = 0;
  for (const q of asked) {
    const chosen = answers?.[q.id];
    if (Number(chosen) === Number(q.answer)) right++;
    else wrong.push({ q: q.q, chosen: chosen === undefined ? null : q.options[chosen] ?? null, correct: q.options[q.answer] });
  }
  const score = asked.length ? Math.round((right / asked.length) * 100) : 0;
  const passed = score >= PASS;
  const before = p.days?.[day] ?? {};
  const rec = { tries: (before.tries ?? 0) + 1, lastScore: score, best: Math.max(before.best ?? 0, score), passed: !!before.passed || passed, at: Date.now(), ...(passed && !before.passed ? { passedAt: Date.now(), passedScore: score } : {}) };
  await ref.update({ [`days.${day}`]: rec, pending: admin.firestore.FieldValue.delete() });

  let certificate = false;
  if (passed && Number(day) === DAYS && !p.certificate) {
    const days = { ...(p.days ?? {}), [day]: rec };
    if (Array.from({ length: DAYS }, (_, i) => days[i + 1]?.passed).every(Boolean)) {
      try { await makeCertificate(me, { ...p, days }); certificate = true; } catch (e) { console.error('certificate: ' + e.message); }
    }
  }
  return { score, passed, right, total: asked.length, wrong, certificate };
});

// The certificate, in CIG's acknowledgement template. Kept in Storage for
// the trainee and their managers, and a copy filed to the location's
// Staffing › Training Materials & Guidelines folder when Drive is set up.
async function makeCertificate(me, p) {
  const { CigDoc, LEFT, RIGHT } = require('./cigPdf');
  const where = await R.locationName(p.locationId);
  const name = p.name || me.name || '';
  const fmt = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'long', day: 'numeric', year: 'numeric' });
  const d = await CigDoc.create({ eyebrow: 'Taste Italian Kitchen · ' + where, title: 'Back-of-House Training Certificate', category: 'Training' });
  d.header('This confirms that ' + name + ' completed all ' + ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][DAYS] + ' days of Taste Italian Kitchen back-of-house training, watched every video and passed each day’s quiz with 80% or better.');
  d.y -= 8;
  d.label('Results');
  for (let i = 1; i <= DAYS; i++) {
    d.y -= 16;
    d.field(LEFT, (LEFT + RIGHT) / 2 - 12, 'Day ' + i, (p.days[i].passedScore ?? p.days[i].best) + '%  ·  ' + p.days[i].tries + (p.days[i].tries === 1 ? ' try' : ' tries'));
  }
  d.y -= 24;
  d.label('Completed');
  d.y -= 16; d.field(LEFT, (LEFT + RIGHT) / 2 - 12, 'Name', name);
  d.y -= 18; d.field(LEFT, (LEFT + RIGHT) / 2 - 12, 'Date', fmt(Date.now()));
  const bytes = await d.save();
  const path = 'training/certificates/' + me.uid + '.pdf';
  await admin.storage().bucket().file(path).save(Buffer.from(bytes), { contentType: 'application/pdf' });
  let driveUrl = null;
  try {
    const snap = await db().collection('categoryDriveLinks').where('locationId', '==', p.locationId).where('categoryId', '==', 'staffing').get();
    const link = snap.docs.map((x) => x.data()).find((x) => /training/i.test(x.itemName || '')) ?? snap.docs[0]?.data();
    const folder = link?.driveUrl?.match(/folders\/([\w-]+)/)?.[1];
    if (folder) {
      const auth = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
      const drv = google.drive({ version: 'v3', auth: await auth.getClient() });
      const made = await drv.files.create({
        requestBody: { name: 'Training Certificate - ' + name + '.pdf', parents: [folder], mimeType: 'application/pdf' },
        media: { mimeType: 'application/pdf', body: Readable.from(Buffer.from(bytes)) }, fields: 'id, webViewLink', supportsAllDrives: true,
      });
      driveUrl = made.data.webViewLink ?? null;
    }
  } catch (e) { console.error('certificate to Drive: ' + e.message); }
  await progressRef(me.uid).update({ certificate: { path, at: Date.now(), driveUrl } });
}

exports.trainingCertificateUrl = onCall(async (request) => {
  const me = await requireLive(request);
  const cfg = await config();
  const uid = request.data?.uid || me.uid;
  const p = (await progressRef(uid).get()).data();
  if (!p?.certificate?.path) throw new HttpsError('not-found', 'No certificate yet.');
  if (uid !== me.uid && !managesAt(me, cfg, p.locationId)) throw new HttpsError('permission-denied', 'Not yours to see.');
  const [url] = await admin.storage().bucket().file(p.certificate.path).getSignedUrl({ action: 'read', expires: Date.now() + 15 * 60 * 1000 });
  return { url };
});
