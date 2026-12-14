// Two-step sign-in (Dec 2026): a six-digit code from an authenticator app,
// on top of the password. Required for admins and investors, optional for
// everyone else. Enrolling happens in the browser with Firebase; these are
// the two things the browser cannot do for itself.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { requireLive } = require('./caller');

// Firebase only lets an address with a verified email add a second step.
// Hub logins are made by an admin and their address is the company's, and
// the person is signed in with its password - so the server marks it
// verified for them rather than sending yet another email. Allowed for
// investors: setting up their own sign-in is not changing the Hub.
exports.confirmEmailForTwoStep = onCall(async (request) => {
  const me = await requireLive(request, { readOnly: true });
  const rec = await admin.auth().getUser(me.uid);
  if (!rec.emailVerified) await admin.auth().updateUser(me.uid, { emailVerified: true });
  return { ok: true };
});

// Lost phone: an admin takes someone's second step off, so they can sign in
// with their password and set it up again. Not their own - another admin
// does that, so a stolen admin password alone cannot strip it.
exports.resetTwoStep = onCall(async (request) => {
  const me = await requireLive(request);
  if (me.role !== 'admin') throw new HttpsError('permission-denied', 'Only admins can reset two-step sign-in.');
  const uid = String(request.data?.uid ?? '');
  if (!uid) throw new HttpsError('invalid-argument', 'Whose?');
  if (uid === me.uid) throw new HttpsError('failed-precondition', 'Ask another admin to reset yours.');
  try {
    await admin.auth().updateUser(uid, { multiFactor: { enrolledFactors: null } });
    // Signed out everywhere, so the old phone's sessions end too.
    await admin.auth().revokeRefreshTokens(uid);
  } catch (err) {
    console.error('resetTwoStep', err);
    throw new HttpsError('internal', 'Could not reset it. Try again.');
  }
  await admin.firestore().collection('users').doc(uid).update({
    twoStepResetAt: Date.now(),
    twoStepResetBy: me.name ?? 'An admin',
  });
  return { ok: true };
});
