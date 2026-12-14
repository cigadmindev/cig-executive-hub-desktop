const { onCall, HttpsError } = require('firebase-functions/https');
const { setGlobalOptions } = require('firebase-functions');
const admin = require('firebase-admin');
const { google } = require('googleapis');
const { Resend } = require('resend');
const { welcomeHtml } = require('./welcomeEmail');
const { issueSetupToken } = require('./accountSetup');
const { sendEmail } = require('./notify');
const { requireLive } = require('./caller');

admin.initializeApp();

setGlobalOptions({ maxInstances: 10, region: 'us-central1' });

// Creates a login for a new team member.
//
// This exists because public sign-up is disabled on the project — anyone with
// the (public, by design) Firebase API key could otherwise create an account
// and satisfy every `isSignedIn()` rule in Firestore. With sign-up closed, the
// client SDK can no longer create users at all, so account creation has to
// happen here, where the Admin SDK acts with project authority rather than
// asking permission as a client.
//
// The caller's admin role is verified server-side against their own users
// document. A client-side role check would be trivially bypassed by calling
// this endpoint directly.
exports.createUser = onCall(async (request) => {
  await requireLive(request);
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }

  const callerDoc = await admin
    .firestore()
    .collection('users')
    .doc(request.auth.uid)
    .get();

  if (!callerDoc.exists || callerDoc.data().role !== 'admin') {
    throw new HttpsError('permission-denied', 'Only admins can create users.');
  }

  const { name, password, permissions, job } = request.data || {};
  // Choosing the Investor job makes an investor login (5 Dec 2026), the same
  // as choosing the Investor role.
  const role = job === 'Investor' ? 'investor' : request.data?.role;
  // Stored lower-case (Dec 2026), so the sign-in page's password reset - which
  // looks the address up lower-cased - finds everyone.
  const email = String(request.data?.email ?? '').trim().toLowerCase();

  if (!email || !password || !name || !role) {
    throw new HttpsError('invalid-argument', 'Name, email, password, and role are required.');
  }
  // investor (Dec 2026): sees the whole Hub, changes nothing.
  if (!['admin', 'executive', 'manager', 'investor'].includes(role)) {
    throw new HttpsError('invalid-argument', `Unrecognized role: ${role}`);
  }
  if (String(password).length < 12) {
    throw new HttpsError('invalid-argument', 'Password must be at least 12 characters.');
  }

  let userRecord;
  try {
    userRecord = await admin.auth().createUser({
      email,
      password,
      displayName: name.trim(),
    });
  } catch (err) {
    if (err.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'That email already has a login.');
    }
    console.error('createUser', err);
    throw new HttpsError('internal', 'The login could not be created. Try again.');
  }

  // If this write fails we delete the auth user we just made. Otherwise we'd
  // leave someone who can sign in but has no profile document — which reads
  // as "signed out" in the app and is confusing to diagnose later.
  // Their own colour in Messages (18 Oct 2026): the lowest number nobody
  // has, so no two people share one.
  let chatColor = 0;
  try {
    const taken = new Set((await admin.firestore().collection('users').get()).docs.map((d) => d.data().chatColor).filter(Number.isInteger));
    while (taken.has(chatColor)) chatColor++;
  } catch (e) { console.error('chatColor: ' + e.message); }

  try {
    await admin.firestore().collection('users').doc(userRecord.uid).set({
      chatColor,
      email,
      name: name.trim(),
      role,
      // An investor has no job and no restaurants: they see them all, to read.
      job: role === 'investor' ? null : job || null,
      permissions: role === 'investor' ? { brandIds: [], categoryIds: [] } : permissions || { brandIds: [], categoryIds: [] },
      ...(role === 'investor' ? { privateSpace: false } : {}),
      active: true,
      pushToken: null,
      photoUrl: null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      createdBy: request.auth.uid,
    });
  } catch (err) {
    await admin.auth().deleteUser(userRecord.uid);
    console.error('createUser profile', err);
    throw new HttpsError('internal', 'The profile could not be saved, so the login was not created. Try again.');
  }

  return { uid: userRecord.uid, email };
});

// Executive Notes — returns metadata for the most recently modified file in
// the executive notes Drive folder.
//
// The previous version ran in the Electron main process with the service
// account key bundled inside the app. That key could be extracted from
// app.asar by anyone who had the DMG, which meant every manager with the app
// installed could read the executive folder regardless of the role check —
// that check only hid the tile in the renderer, it didn't gate the data.
//
// Here the credential is held in Secret Manager and never reaches a client.
// The role check runs server-side against the caller's own users document,
// so it can't be bypassed by calling the endpoint directly.
exports.getExecutiveNotesFile = onCall({ secrets: ['DRIVE_SA_KEY'] }, async (request) => {
  await requireLive(request);
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }

  const callerDoc = await admin
    .firestore()
    .collection('users')
    .doc(request.auth.uid)
    .get();

  if (!callerDoc.exists) {
    throw new HttpsError('permission-denied', 'No profile found for this account.');
  }
  // The Executive notes column of Who sees what, read live (14 Oct 2026) -
  // the same answer the page gives.
  const caller = callerDoc.data();
  const M = require('./accessMatrix.gen');
  const R = require('./routing');
  const matrix = await R.liveMatrix();
  if (caller.role !== 'admin' && M.accessLevel(caller, 'executiveNotes', matrix) === 'none') {
    throw new HttpsError('permission-denied', 'Executive Notes is restricted.');
  }

  // The folder an admin set, read here - not whatever folder the caller
  // names, which let anyone with Executive Notes list any folder the Hub's
  // Drive account can see (Dec 2026).
  const settings = await admin.firestore().collection('appSettings').doc('executiveNotes').get();
  const driveUrl = settings.exists ? settings.data().driveUrl : null;
  if (!driveUrl) {
    throw new HttpsError('invalid-argument', 'No Drive folder is configured.');
  }

  // Accepts either a /folders/<id> share URL or a bare folder id.
  const match = String(driveUrl).match(/[-\w]{25,}/);
  if (!match) {
    throw new HttpsError('invalid-argument', "That doesn't look like a Drive folder link.");
  }
  const folderId = match[0];

  const auth = new google.auth.GoogleAuth({
    credentials: JSON.parse(process.env.DRIVE_SA_KEY),
    scopes: ['https://www.googleapis.com/auth/drive.readonly'],
  });
  const drive = google.drive({ version: 'v3', auth: await auth.getClient() });

  let res;
  try {
    res = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      orderBy: 'modifiedTime desc',
      pageSize: 1,
      fields: 'files(name,webViewLink,iconLink,modifiedTime)',
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
  } catch (err) {
    console.error('getExecutiveNotesFile', err);
    return { error: "Couldn't reach Google Drive. Try again in a minute." };
  }

  const file = res.data.files && res.data.files[0];
  if (!file) {
    return { error: 'That folder is empty, or the connection account cannot see it.' };
  }

  return { file };
});

// Branded invite / password-reset email.
//
// Firebase's own templates are uneditable on this project and its mail lands
// in spam, so we generate the action link with the Admin SDK — which returns
// the URL without sending anything — and deliver it ourselves through Resend
// from an authenticated domain we control.
//
// Table-based layout with explicit per-cell backgrounds: Outlook renders with
// Word's engine and ignores flexbox, and several clients won't inherit a dark
// background reliably.
function inviteHtml({ name, link, isReset }) {
  const T = require('./emailTemplate');
  return T.layout({
    kicker: isReset ? 'Password reset' : 'Welcome',
    title: isReset ? 'Reset your password' : 'Your account is ready',
    intro: (name ? name.split(' ')[0] + ', ' : '') +
      (isReset ? 'use the button below to choose a new password for your CIG Executive Hub account.' : 'an account has been created for you in the CIG Executive Hub. Set a password to get started.'),
    bodyHtml: T.linkFallback(link),
    button: { label: isReset ? 'Set a new password' : 'Set your password', url: link },
    footer: 'This link expires in one hour. If you were not expecting it, you can ignore this email.',
    settingsLine: false,
  });
}

exports.sendInviteEmail = onCall({ secrets: ['RESEND_API_KEY'] }, async (request) => {
  await requireLive(request);
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in.');
  }

  const callerDoc = await admin.firestore().collection('users').doc(request.auth.uid).get();
  if (!callerDoc.exists || callerDoc.data().role !== 'admin') {
    throw new HttpsError('permission-denied', 'Only admins can send invites.');
  }

  const { email, name, isReset } = request.data || {};
  if (!email) {
    throw new HttpsError('invalid-argument', 'An email address is required.');
  }

  let link;
  try {
    if (!isReset) {
      // The welcome link carries a one-time token rather than a Firebase
      // link, which expires after an hour. This one works until it is used.
      const userRecord = await admin.auth().getUserByEmail(email.trim());
      const token = await issueSetupToken(userRecord.uid, email.trim());
      link = 'https://hub.cigconcepts.com/welcome?token=' + token;
    } else {
      link = await admin.auth().generatePasswordResetLink(email.trim());
    }
  } catch (err) {
    if (err.code === 'auth/user-not-found') {
      throw new HttpsError('not-found', 'No account exists for that email.');
    }
    console.error('sendInviteEmail link', err);
    throw new HttpsError('internal', 'The link could not be made. Try again.');
  }

  // Their job and where they work, for "You've been set up as..." and the
  // "What you'll use" list in the welcome email.
  let job = null;
  let where = null;
  if (!isReset) {
    const R = require('./routing');
    const found = await admin.firestore().collection('users').where('email', '==', email.trim()).limit(1).get();
    const p = found.empty ? null : found.docs[0].data();
    job = p?.role === 'investor' || p?.job === 'Investor' ? 'Investor' : p?.job ?? null;
    const brands = p?.permissions?.brandIds ?? [];
    const own = ['General Manager', 'Assistant Manager', 'Kitchen Manager', 'Executive Chef', 'Sous Chef', 'Catering & Events'].includes(job);
    if (own && brands.length === 1) {
      const locs = p?.permissions?.locationsByBrand?.[brands[0]] ?? [];
      where = locs.length === 1 ? await R.locationName(locs[0]) : null;
    }
  }

  const resend = new Resend(process.env.RESEND_API_KEY);
  const { error } = await resend.emails.send({
    from: 'CIG Executive Hub <no-reply@cigconcepts.com>',
    to: [email.trim()],
    subject: isReset ? 'Reset your CIG Executive Hub password' : 'Set up your CIG Executive Hub account',
    html: isReset ? inviteHtml({ name, link, isReset: true }) : welcomeHtml({ name, link, job, where }),
  });

  if (error) {
    throw new HttpsError('internal', `Email failed to send: ${error.message}`);
  }

  return { sent: true, email: email.trim() };
});

// Push notification triggers live in their own module.
// pushNotifications.js removed 6 Oct 2026: its onAnnouncementCreated sent a
// second notification for every folder post (onCategoryPostCreated sends the one).

Object.assign(exports, require('./chatCleanup'));
Object.assign(exports, require('./chatAndEventPush'));

Object.assign(exports, require('./expenses'));

Object.assign(exports, require('./expenseReports'));

Object.assign(exports, require('./notifications'));

Object.assign(exports, require('./expensePeriods'));

Object.assign(exports, require('./sweepIntegrationRequests'));

Object.assign(exports, require('./documentUrls'));
// The Hub Guide's document search (Nov 2026).
Object.assign(exports, require('./guideDrive'));

Object.assign(exports, require('./assembleSignedDocument'));

Object.assign(exports, require('./sweepSignedDocuments'));

Object.assign(exports, require('./sweepReceiptPhotos'));


// Self-serve password reset, from the sign-in page.
//
// The only function anyone can call without being signed in, so it is
// careful in three ways. It never says whether an address has an account -
// the answer is the same either way - so it cannot be used to find out who
// works here. It refuses a second request for the same address within a
// minute, so it cannot be used to flood someone's inbox. And deactivated
// accounts get nothing.
//
// Needed because setup and reset links expire after an hour, a Firebase limit
// that cannot be extended, and the sign-in page used to tell people to ask an
// administrator. Anyone who missed the window was stuck until someone noticed.
exports.requestPasswordReset = onCall({ secrets: ['RESEND_API_KEY'] }, async (request) => {
  const email = String(request.data?.email ?? '').trim().toLowerCase();
  const ok = { sent: true };

  if (!email || !email.includes('@') || email.length > 200) return ok;

  const db = admin.firestore();

  // Looked up first, and the throttle written only for a real login - it used
  // to write a record for any string anyone sent (Dec 2026). Older logins
  // were saved with capitals, so both spellings are tried.
  let profiles = await db.collection('users').where('email', '==', email).limit(1).get();
  if (profiles.empty) {
    try {
      const rec = await admin.auth().getUserByEmail(email);
      const byUid = await db.collection('users').doc(rec.uid).get();
      if (byUid.exists) profiles = { empty: false, docs: [byUid] };
    } catch {
      return ok;
    }
  }
  if (profiles.empty) return ok;
  const profile = profiles.docs[0].data();
  if (profile.active === false) return ok;

  const throttleRef = db.collection('passwordResetRequests').doc(profiles.docs[0].id);
  const last = await throttleRef.get();
  if (last.exists && Date.now() - (last.data().at ?? 0) < 60 * 1000) return ok;
  await throttleRef.set({ at: Date.now() });

  let link;
  try {
    link = await admin.auth().generatePasswordResetLink(email);
  } catch {
    return ok;
  }

  // Checked (S11): Resend reports a failure rather than throwing it.
  await sendEmail({
    to: [email],
    subject: 'Reset your CIG Executive Hub password',
    html: inviteHtml({ name: profile.name, link, isReset: true }),
  });

  return ok;
});

Object.assign(exports, require('./sweepOrphanDocs'));

Object.assign(exports, require('./driveSetup'));

Object.assign(exports, require('./accountSetup'));

Object.assign(exports, require('./driveAccess'));
// Leavers lose sign-in, setup links and Drive the moment they are deactivated.
Object.assign(exports, require('./leavers'));
// Deleting a request, enquiry or renewal clears its waiting items (S13).
Object.assign(exports, require('./clearOnDelete'));
// Likes and comments go through the server, so nobody can edit someone else's (S5).
Object.assign(exports, require('./postReactions'));
// Chat files open through a short link checked against the conversation.
Object.assign(exports, require('./chatAttachments'));

Object.assign(exports, require('./dailyDigest'));

Object.assign(exports, require('./taggedItems'));

// Invoices were removed on 6 October 2026.
Object.assign(exports, require('./emailPreview'));
Object.assign(exports, require('./dailyChecklists'));

Object.assign(exports, require('./deviceRequests'));

Object.assign(exports, require('./cateringIntake'));
// "Needs a signature from…" on checklist items (10 Oct 2026).
Object.assign(exports, require('./checklistSignatures'));
// My space: a private Drive folder only its person can open (12 Oct 2026).
Object.assign(exports, require('./privateSpace'));
// Operational POC: the COO assigns who fills each contact in (15 Oct 2026).
Object.assign(exports, require('./pocAssign'));
Object.assign(exports, require('./assignmentSummary'));
Object.assign(exports, require('./preOpeningDocs'));
// Late opening checklist items, emailed to whoever has them (19 Oct 2026).
Object.assign(exports, require('./openingLate'));
Object.assign(exports, require('./outreach'));
// Archive a leaver's Employee Files folder, after their offboarding docs are marked (22 Oct 2026).
Object.assign(exports, require('./employeeFiles'));
// Two-step sign-in: confirming the address, and an admin's reset (Dec 2026).
Object.assign(exports, require('./twoStep'));
