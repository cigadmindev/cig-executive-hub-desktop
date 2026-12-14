// Setting up two-step sign-in (Dec 2026): scan a QR code into an
// authenticator app (Google Authenticator, 1Password, Authy, Microsoft
// Authenticator), then type the six-digit code it shows to prove it works.
//
// Used in two places: as a page of its own straight after sign-in, for the
// logins that must have it (admins and investors), and on Profile for anyone
// who wants it.
import React, { useEffect, useState } from 'react';
import { multiFactor, TotpMultiFactorGenerator, signOut } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import QRCode from 'qrcode';
import { auth } from '../firebaseConfig';
import { useAuth } from '../context/AuthContext';

const ISSUER = 'CIG Executive Hub';

// Firebase errors that mean the project cannot take two-step sign-in yet -
// it has to be switched on in the Firebase console first. Nobody is locked
// out because of that: they carry on and are asked again next time.
const NOT_AVAILABLE = ['auth/operation-not-allowed', 'auth/admin-restricted-operation', 'auth/unsupported-first-factor', 'auth/configuration-not-found'];

export default function TwoStepSetup({ required = false, onDone }) {
  const { refreshTwoStep, deferTwoStep } = useAuth();
  const [secret, setSecret] = useState(null);
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [state, setState] = useState('loading'); // loading | ready | saving | unavailable | relogin | error
  const [error, setError] = useState('');
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const start = async (retried = false) => {
      const u = auth.currentUser;
      if (!u) return;
      try {
        const session = await multiFactor(u).getSession();
        const s = await TotpMultiFactorGenerator.generateSecret(session);
        const url = s.generateQrCodeUrl(u.email ?? 'Hub login', ISSUER);
        const img = await QRCode.toDataURL(url, { margin: 1, width: 220, errorCorrectionLevel: 'M' });
        if (cancelled) return;
        setSecret(s);
        setQr(img);
        setState('ready');
      } catch (err) {
        if (cancelled) return;
        const c = err?.code ?? '';
        // Hub logins are made by an admin; the server confirms the address,
        // then this tries once more.
        if (c === 'auth/unverified-email' && !retried) {
          try {
            await httpsCallable(getFunctions(undefined, 'us-central1'), 'confirmEmailForTwoStep')({});
            await u.reload();
            await u.getIdToken(true);
            return start(true);
          } catch {
            // Falls through to the plain error below.
          }
        }
        if (c === 'auth/requires-recent-login') return setState('relogin');
        if (NOT_AVAILABLE.includes(c)) return setState('unavailable');
        setError('Two-step sign-in could not be started. Refresh the page and try again.');
        setState('error');
      }
    };
    start();
    return () => { cancelled = true; };
  }, []);

  const confirm = async (e) => {
    e?.preventDefault();
    const digits = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(digits)) return setError('Type the six-digit code your app shows.');
    setError('');
    setState('saving');
    try {
      const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, digits);
      await multiFactor(auth.currentUser).enroll(assertion, 'Authenticator app');
      refreshTwoStep();
      onDone?.();
    } catch (err) {
      const c = err?.code ?? '';
      if (c === 'auth/requires-recent-login') return setState('relogin');
      // Adding a second step can end the current session; signing in again
      // (now with the code) is the fix.
      if (c === 'auth/user-token-expired') {
        await signOut(auth);
        return;
      }
      setError(c === 'auth/invalid-verification-code' ? 'That code did not match. Codes change every 30 seconds - try the one showing now.' : 'That did not work. Try the code again.');
      setState('ready');
    }
  };

  const body = (() => {
    if (state === 'loading') return <p style={styles.body}>Getting your code ready…</p>;
    if (state === 'relogin') {
      return (
        <>
          <p style={styles.body}>For your security, sign in again first, then set this up straight after.</p>
          <button type="button" style={styles.button} onClick={() => signOut(auth)}>Sign in again</button>
        </>
      );
    }
    if (state === 'unavailable') {
      return (
        <>
          <p style={styles.body}>Two-step sign-in isn't switched on for the Hub yet. You'll be asked to set it up next time you sign in.</p>
          {required ? <button type="button" style={styles.button} onClick={deferTwoStep}>Continue to the Hub</button> : null}
        </>
      );
    }
    if (state === 'error') {
      return (
        <>
          <p style={styles.error}>{error}</p>
          {required ? <button type="button" style={styles.ghost} onClick={() => signOut(auth)}>Sign out</button> : null}
        </>
      );
    }
    return (
      <form onSubmit={confirm}>
        <ol style={styles.steps}>
          <li>Open an authenticator app on your phone - Google Authenticator, Microsoft Authenticator, 1Password or Authy.</li>
          <li>Add an account and scan this code.</li>
          <li>Type the six-digit code it shows.</li>
        </ol>
        <div style={styles.qrWrap}>
          {qr ? <img src={qr} alt="QR code for your authenticator app" width={180} height={180} style={styles.qr} /> : null}
        </div>
        <button type="button" style={styles.link} onClick={() => setShowKey((v) => !v)}>
          {showKey ? 'Hide the setup key' : "Can't scan it? Type a key instead"}
        </button>
        {showKey && secret ? <p style={styles.key}>{secret.secretKey.replace(/(.{4})/g, '$1 ').trim()}</p> : null}
        <input
          style={styles.input}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="6-digit code"
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
        />
        {error ? <p style={styles.error}>{error}</p> : null}
        <button type="submit" style={styles.button} disabled={state === 'saving'}>
          {state === 'saving' ? 'Checking…' : 'Turn on two-step sign-in'}
        </button>
        {required ? (
          <button type="button" style={styles.ghost} onClick={() => signOut(auth)}>Sign out</button>
        ) : null}
      </form>
    );
  })();

  return (
    <div style={required ? styles.page : undefined}>
      <div style={required ? styles.card : styles.inline}>
        {required ? (
          <>
            <div style={styles.logo}>CIG</div>
            <h1 style={styles.title}>Set up two-step sign-in</h1>
            <p style={styles.lead}>
              Your login can see a lot, so it needs a second step: a code from your phone each time you sign in. It takes a minute, once.
            </p>
          </>
        ) : null}
        {body}
      </div>
    </div>
  );
}

const styles = {
  page: { minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, boxSizing: 'border-box' },
  card: {
    width: '100%', maxWidth: 400, background: 'rgba(var(--paper-rgb), 0.62)', backdropFilter: 'blur(24px) saturate(160%)',
    border: '1px solid var(--glass-edge)', borderRadius: 26, boxShadow: 'var(--shadow-md)', padding: '32px 28px', boxSizing: 'border-box',
  },
  inline: {},
  logo: { width: 48, height: 48, borderRadius: 14, background: 'var(--ink)', color: 'var(--ink-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14, marginBottom: 16 },
  title: { color: 'var(--text-primary)', fontSize: 24, fontWeight: 800, letterSpacing: -0.6, margin: '0 0 8px' },
  lead: { color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.5, margin: '0 0 18px' },
  body: { color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.5, margin: '0 0 14px' },
  steps: { color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.5, paddingLeft: 18, margin: '0 0 14px' },
  qrWrap: { display: 'flex', justifyContent: 'center', margin: '4px 0 8px' },
  qr: { borderRadius: 12, background: '#fff', padding: 8 },
  key: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 14, letterSpacing: 1, textAlign: 'center', color: 'var(--text-primary)', wordBreak: 'break-all', margin: '4px 0 10px' },
  link: { background: 'none', border: 'none', padding: '4px 0 10px', color: 'var(--neon)', fontSize: 13, fontWeight: 600, cursor: 'pointer', width: '100%' },
  input: {
    width: '100%', boxSizing: 'border-box', padding: '13px 16px', borderRadius: 14, border: '1px solid var(--glass-edge)',
    background: 'rgba(var(--paper-rgb), 0.75)', color: 'var(--text-primary)', fontSize: 18, letterSpacing: 4, textAlign: 'center', marginBottom: 10, outline: 'none',
  },
  error: { color: 'var(--bad)', fontSize: 12, margin: '-2px 0 10px' },
  button: { width: '100%', padding: '14px 0', borderRadius: 999, border: 'none', background: 'var(--ink)', color: 'var(--ink-text)', fontWeight: 600, fontSize: 15, cursor: 'pointer' },
  ghost: { width: '100%', padding: '12px 0', marginTop: 8, borderRadius: 999, border: '1px solid var(--glass-edge)', background: 'transparent', color: 'var(--text-secondary)', fontWeight: 600, fontSize: 14, cursor: 'pointer' },
};
