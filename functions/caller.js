// Who is calling, and are they still allowed to call anything at all.
//
// Deactivating someone disables their sign-in and cancels their sessions, but
// a token issued just before keeps working for up to an hour. Every callable
// starts with requireLive, so a leaver - or a ghost account - is refused
// straight away rather than when the token runs out (8 Oct 2026, S1).
const { HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');

//
// Investor logins (Dec 2026) only look. Every callable refuses them unless it
// says it only fetches something to look at ({ readOnly: true }) - so a
// function added next year is closed to them without anyone remembering to.
// The ones that read Google Drive through the Hub's own account stay closed
// too: investors are not on the shared drive, and the server must not hand
// them what Google would not.
// An investor: the Investor role, or the Investor job (5 Dec 2026 - both
// ways of making one have been used).
const isInvestor = (u) => u?.role === 'investor' || u?.job === 'Investor';

async function requireLive(request, { readOnly = false } = {}) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'You must be signed in.');
  const snap = await admin.firestore().collection('users').doc(request.auth.uid).get();
  const me = snap.exists ? { uid: snap.id, ...snap.data() } : null;
  if (!me || me.active === false || me.isGhost === true) {
    throw new HttpsError('permission-denied', 'This login is not active.');
  }
  if (isInvestor(me) && !readOnly) {
    throw new HttpsError('permission-denied', 'This is a view-only login, so nothing can be changed.');
  }
  return me;
}

module.exports = { requireLive, isInvestor };
