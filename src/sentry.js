// Error reporting. Without this we only learn about breakage when someone
// files a support request — which means most problems go unreported.
//
// The DSN is not a secret. It's write-only and designed to live in client
// code; it identifies where to send events and can't read anything back.
import * as Sentry from '@sentry/react';

const DSN = 'https://0696814190858dc47ad6713f39cbe831@o4511988923629568.ingest.us.sentry.io/4511988932149248';

export function initSentry() {
  // Skip in dev — local errors are already visible in the console, and
  // filling the dashboard with them makes real reports harder to spot.
  if (import.meta.env.DEV) return;

  Sentry.init({
    dsn: DSN,
    // 'web' or 'desktop' — same bundle, different shell, and it matters when
    // a bug only reproduces in one of them.
    environment: window.location.protocol === 'file:' ? 'desktop' : 'web',
    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    sendDefaultPii: false,
    // Security (Dec 2026): sign-in and setup links carry one-time tokens in
    // the address. Those never leave the browser in an error report.
    beforeSend: (event) => scrub(event),
    beforeBreadcrumb: (crumb) => {
      if (crumb?.data?.url) crumb.data.url = clean(crumb.data.url);
      if (crumb?.data?.from) crumb.data.from = clean(crumb.data.from);
      if (crumb?.data?.to) crumb.data.to = clean(crumb.data.to);
      if (typeof crumb?.message === 'string') crumb.message = clean(crumb.message);
      return crumb;
    },
  });
}

// Query values that must never be sent anywhere: one-time tokens from the
// welcome and reset links, Firebase action codes, API keys.
const SECRET_PARAMS = /([?&#](?:token|oobCode|apiKey|code|key|t|continueUrl)=)[^&#\s]*/gi;
function clean(s) {
  return typeof s === 'string' ? s.replace(SECRET_PARAMS, '$1[removed]') : s;
}
function scrub(event) {
  if (event.request?.url) event.request.url = clean(event.request.url);
  if (event.request?.query_string) event.request.query_string = '[removed]';
  if (event.request?.cookies) delete event.request.cookies;
  if (event.request?.headers) {
    delete event.request.headers.Referer;
    delete event.request.headers.referer;
  }
  if (event.transaction) event.transaction = clean(event.transaction);
  (event.breadcrumbs ?? []).forEach((b) => {
    if (b?.data?.url) b.data.url = clean(b.data.url);
    if (typeof b?.message === 'string') b.message = clean(b.message);
  });
  return event;
}

// Attaches the signed-in user to every report, so an error tells you who hit
// it. The login's id and role only (Dec 2026: no email address leaves the
// Hub in an error report; the id finds them in Manage Logins).
export function setSentryUser(user) {
  if (import.meta.env.DEV) return;
  Sentry.setUser(user ? { id: user.uid, role: user.role } : null);
}
