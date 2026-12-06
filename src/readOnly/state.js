// The read-only switch. Two things turn it on:
//
// - "See the Hub as someone": an admin looking through someone else's eyes
//   can never change anything on their behalf, whatever they click.
// - An investor login (Dec 2026): they see the Hub and change nothing. The
//   database rules and the server refuse them too; this is so the page says
//   so plainly instead of failing.
//
// While it is on, every save, upload, delete and server action in the app
// refuses before it reaches the network. Enforced here, below every screen,
// rather than screen by screen: the firebase imports are pointed at these
// wrappers in vite.config.js, so a screen built next year is covered without
// anyone remembering to.
let viewingAs = false;
let investor = false;

// Viewing as someone. Cannot lift an investor's lock.
export function setReadOnly(v) {
  viewingAs = !!v;
}
// Set from the signed-in profile: on for investor logins, off otherwise.
export function setInvestorLock(v) {
  investor = !!v;
}
export function isReadOnly() {
  return viewingAs || investor;
}
export function isInvestorLock() {
  return investor;
}

export const INVESTOR_MESSAGE = 'This is a view-only login, so nothing can be changed.';

// own: the few writes that are only about the signed-in person's own visit -
// marking their notifications read, when they were last here, what they have
// seen. An investor may make those; nobody viewing as someone else may.
export function assertWritable({ own = false } = {}) {
  if (viewingAs) throw new Error("You're viewing the Hub as someone else, so nothing can be changed. Use “Back to my view” first.");
  if (investor && !own) throw new Error(INVESTOR_MESSAGE);
}
