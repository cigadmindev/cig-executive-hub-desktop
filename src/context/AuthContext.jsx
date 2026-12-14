import { setReadOnly, setInvestorLock } from '../readOnly/state';
import { accessLevel, canSeeFolder, seesEveryRestaurant } from '../data/accessMatrix';
import { isExecOnlyBrand } from '../data/mockData';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, deleteUser, reauthenticateWithCredential, EmailAuthProvider, getMultiFactorResolver, multiFactor, TotpMultiFactorGenerator } from 'firebase/auth';
import { doc, getDoc, getDocs, collection, updateDoc, deleteDoc, onSnapshot, ownUpdateDoc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { setSentryUser } from '../sentry';
import { auth, db } from '../firebaseConfig';
import { plainError } from '../lib/errors';

const AuthContext = createContext(undefined);

// Same shape as the mobile app's UserAccount — this file reads the exact
// same `users` Firestore collection, so any account, permission, or
// deactivation set from the phone applies identically here.
// When someone last opened the Hub (17 Oct 2026), shown in Manage Logins.
// Written at most every 30 minutes, and again every hour the Hub stays open,
// so it costs next to nothing. Never written while an admin is using View as
// (this is the real signed-in person's own record).
let lastNoted = 0;
let activeTimer = null;
function noteActive(uid) {
  const write = () => {
    if (Date.now() - lastNoted < 30 * 60 * 1000) return;
    lastNoted = Date.now();
    // ownUpdateDoc: their own visit, which an investor records too. Never
    // while viewing as someone (it refuses).
    try {
      ownUpdateDoc(doc(db, 'users', uid), { lastActiveAt: lastNoted }).catch(() => {});
    } catch {
      // Viewing as someone - not this person's visit to record.
    }
  };
  write();
  clearInterval(activeTimer);
  activeTimer = setInterval(write, 60 * 60 * 1000);
}

// Signed out after this long with no mouse, keyboard or touch (Dec 2026), so
// a Hub left open on a shared or lost computer does not stay open. Admins and
// investors, who can see the most, get the shorter time.
const IDLE_SHORT = 30 * 60 * 1000;
const IDLE_LONG = 8 * 60 * 60 * 1000;
const IDLE_KEY = 'hub.lastActivity';
// A fresh sign-in is activity: without this, yesterday's idle time would sign
// someone straight back out.
export function noteFreshSignIn() {
  try { localStorage.setItem(IDLE_KEY, String(Date.now())); } catch { /* private window */ }
}

// Investor logins come two ways (5 Dec 2026): the Investor role, or the
// Investor job. Either one reads as role 'investor' everywhere in the app,
// so every view-only check covers both.
const roleOf = (data) => (data?.job === 'Investor' ? 'investor' : data?.role);

async function fetchProfile(uid, email) {
  const snap = await getDoc(doc(db, 'users', uid));
  if (!snap.exists()) return null;
  const data = snap.data();
  return {
    uid,
    email,
    role: roleOf(data),
    name: data.name,
    permissions: data.permissions ?? { brandIds: [], categoryIds: [] },
    active: data.active ?? true,
    pushToken: data.pushToken ?? null,
    job: data.job ?? null,
    // A second job at one location (12 Oct 2026): Cameron is IT & Training
    // and also Taste Starkville's General Manager. { job, locationId } or null.
    alsoJob: data.alsoJob ?? null,
    // My space (12 Oct 2026): a private page and Drive folder. Switched on
    // per person by an admin; switching it on does not let the admin in.
    privateSpace: data.privateSpace === true,
    // Assigned work only (16 Oct 2026): see accessMatrix assignedWorkOnly.
    assignedWork: data.assignedWork === true,
    // A test login. Hidden from every list, picker and feed, and from
    // reports and activity - so testing does not clutter anyone else's Hub.
    isGhost: data.isGhost === true,
    // default | all | action | none. Absent is the default: immediate for
    // anything waiting on you, one 8am summary for everything else.
    notifyEmail: data.notifyEmail ?? 'default',
    photoUrl: data.photoUrl ?? null,
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // See the Hub as someone (admins only): their profile stands in for
  // "user" everywhere, and the read-only switch blocks every write.
  const [viewAsUser, setViewAsUser] = useState(null);
  const startViewAs = async (uid) => {
    if (user?.role !== 'admin' || uid === user.uid) return;
    const target = users.find((u) => u.uid === uid);
    const profile = await fetchProfile(uid, target?.email ?? '');
    if (!profile) return;
    setReadOnly(true);
    setViewAsUser(profile);
  };
  const stopViewAs = () => {
    setReadOnly(false);
    setViewAsUser(null);
  };
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  // Two-step sign-in (Dec 2026). The pending sign-in waiting for its code,
  // and whether this login has an authenticator app set up.
  const [twoStepResolver, setTwoStepResolver] = useState(null);
  const [twoStepOn, setTwoStepOn] = useState(false);
  // Set up later, this session only - when the project cannot take it yet.
  const [twoStepDeferred, setTwoStepDeferred] = useState(false);
  const readTwoStep = () => {
    const u = auth.currentUser;
    setTwoStepOn(!!u && multiFactor(u).enrolledFactors.length > 0);
  };

  const refreshUsers = async () => {
    const snap = await getDocs(collection(db, 'users'));
    setUsers(
      snap.docs.map((d) => {
        const data = d.data();
        return {
          uid: d.id,
          email: data.email,
          role: roleOf(data),
          name: data.name,
          permissions: data.permissions ?? { brandIds: [], categoryIds: [] },
          active: data.active ?? true,
          pushToken: data.pushToken ?? null,
          job: data.job ?? null,
          chatColor: Number.isInteger(data.chatColor) ? data.chatColor : null,
          alsoJob: data.alsoJob ?? null,
          privateSpace: data.privateSpace === true,
          assignedWork: data.assignedWork === true,
          isGhost: data.isGhost === true,
          // default | all | action | none. Absent is the default: immediate for
          // anything waiting on you, one 8am summary for everything else.
          notifyEmail: data.notifyEmail ?? 'default',
          photoUrl: data.photoUrl ?? null,
          // When they last opened the Hub (17 Oct 2026), for Manage Logins.
          lastActiveAt: data.lastActiveAt ?? null,
        };
      })
    );
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        const profile = await fetchProfile(firebaseUser.uid, firebaseUser.email ?? '');
        // An investor login looks and never changes anything (Dec 2026).
        setInvestorLock(profile?.role === 'investor');
        readTwoStep();
        if (profile && !profile.active) {
          await signOut(auth);
          setUser(null);
          setSentryUser(null);
        } else {
          setUser(profile);
          // So an error report says who hit it, not just that something broke.
          setSentryUser(profile);
          noteActive(firebaseUser.uid);
        }
        await refreshUsers();
      } else {
        setInvestorLock(false);
        setUser(null);
        setSentryUser(null);
      }
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  // Their own profile, watched (Dec 2026). Deactivated, deleted, or turned
  // into an investor while the Hub is open: the page follows straight away,
  // instead of carrying on with what it loaded at sign-in.
  const myUid = user?.uid ?? null;
  useEffect(() => {
    if (!myUid) return undefined;
    return onSnapshot(
      doc(db, 'users', myUid),
      (snap) => {
        const data = snap.exists() ? snap.data() : null;
        if (!data || data.active === false) {
          signOut(auth);
          return;
        }
        setInvestorLock(roleOf(data) === 'investor');
        setUser((prev) => (prev && prev.uid === myUid && (prev.role !== roleOf(data) || prev.job !== (data.job ?? null))
          ? { ...prev, role: roleOf(data), job: data.job ?? null, permissions: data.permissions ?? prev.permissions }
          : prev));
      },
      () => {}
    );
  }, [myUid]);

  // Idle sign-out (Dec 2026). Activity in any tab counts - the time is shared
  // through localStorage - so a second tab left open does not sign out the
  // one being used.
  const myRole = user?.role ?? null;
  useEffect(() => {
    if (!myUid) return undefined;
    const limit = myRole === 'admin' || myRole === 'investor' ? IDLE_SHORT : IDLE_LONG;
    const now = () => Date.now();
    let last = now();
    const stamp = () => {
      last = now();
      try { localStorage.setItem(IDLE_KEY, String(last)); } catch { /* private window */ }
    };
    const seen = () => {
      let shared = 0;
      try { shared = Number(localStorage.getItem(IDLE_KEY)) || 0; } catch { /* private window */ }
      return Math.max(last, shared);
    };
    let throttle = 0;
    const onActivity = () => {
      if (now() - throttle < 15000) return;
      throttle = now();
      stamp();
    };
    const check = () => {
      if (now() - seen() > limit) signOut(auth);
    };
    // Coming back to a Hub left signed in: too long since anyone used it in
    // this browser, and it starts signed out.
    let before = 0;
    try { before = Number(localStorage.getItem(IDLE_KEY)) || 0; } catch { /* private window */ }
    if (before && now() - before > limit) {
      try { localStorage.removeItem(IDLE_KEY); } catch { /* private window */ }
      signOut(auth);
      return undefined;
    }
    stamp();
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'];
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(check, 60 * 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, onActivity));
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [myUid, myRole]);

  const login = async (email, password) => {
    try {
      noteFreshSignIn();
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const profile = await fetchProfile(cred.user.uid, cred.user.email ?? '');
      if (!profile) return 'no-profile';
      if (!profile.active) {
        await signOut(auth);
        return 'deactivated';
      }
      return 'success';
    } catch (err) {
      // Deactivating someone disables their sign-in on the server too.
      if (err?.code === 'auth/user-disabled') return 'deactivated';
      // Password right; now the code from their authenticator app.
      if (err?.code === 'auth/multi-factor-auth-required') {
        setTwoStepResolver(getMultiFactorResolver(auth, err));
        return 'needs-code';
      }
      return 'invalid-credentials';
    }
  };

  // The second step of signing in: the six-digit code.
  const finishTwoStepSignIn = async (code) => {
    const resolver = twoStepResolver;
    if (!resolver) return 'expired';
    const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
    if (!hint) return 'no-app';
    try {
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(hint.uid, String(code).replace(/\s/g, ''));
      const cred = await resolver.resolveSignIn(assertion);
      setTwoStepResolver(null);
      const profile = await fetchProfile(cred.user.uid, cred.user.email ?? '');
      if (!profile) return 'no-profile';
      if (!profile.active) {
        await signOut(auth);
        return 'deactivated';
      }
      readTwoStep();
      return 'success';
    } catch (err) {
      if (err?.code === 'auth/invalid-verification-code' || err?.code === 'auth/missing-code') return 'wrong-code';
      if (err?.code === 'auth/totp-challenge-timeout' || err?.code === 'auth/code-expired') {
        setTwoStepResolver(null);
        return 'expired';
      }
      if (err?.code === 'auth/too-many-requests') return 'too-many';
      return 'wrong-code';
    }
  };
  const cancelTwoStepSignIn = () => setTwoStepResolver(null);

  const logout = () => signOut(auth);

  // Account creation runs server-side in a Cloud Function. Public sign-up is
  // disabled on the project, so the client SDK can't create users at all —
  // and shouldn't. The function verifies the caller is an admin against their
  // own users document before doing anything, which a client-side check can't
  // guarantee since anyone could call the endpoint directly.
  //
  // This also makes the auth user and the profile document a single unit: if
  // the profile write fails, the function deletes the login it just created
  // rather than leaving someone who can sign in but has no role.
  const addUser = async ({ name, email, password, role, permissions, job }) => {
    const fn = httpsCallable(getFunctions(undefined, 'us-central1'), 'createUser');
    const result = await fn({ name, email, password, role, permissions, job });
    await refreshUsers();

    // The account is usable whether or not the invite lands, so a failed send
    // is reported rather than thrown — rolling back a good account because an
    // email bounced would be worse than telling the admin to resend.
    let invited = true;
    try {
      const invite = httpsCallable(getFunctions(undefined, 'us-central1'), 'sendInviteEmail');
      await invite({ email, name, isReset: false });
    } catch (err) {
      invited = false;
    }
    return { ...result.data, invited };
  };

  // Firebase's own reset email can't be styled on this project and lands in
  // spam. The function generates the action link server-side and sends it
  // through Resend from our own authenticated domain.
  // The welcome link carries a one-time token that works until it is used,
  // unlike a reset link, which expires after an hour.
  const sendWelcomeLink = async (email, name) => {
    const fn = httpsCallable(getFunctions(undefined, 'us-central1'), 'sendInviteEmail');
    await fn({ email, name, isReset: false });
  };

  const sendPasswordReset = async (email, name) => {
    const fn = httpsCallable(getFunctions(undefined, 'us-central1'), 'sendInviteEmail');
    await fn({ email, name, isReset: true });
  };

  // Apple requires apps that support login to also let people delete their
  // own account from within the app. Firebase requires a fresh login before
  // allowing self-deletion, so this re-authenticates with the password first.
  const deleteMyAccount = async (password) => {
    const current = auth.currentUser;
    if (!current || !current.email) return { success: false, error: 'Not logged in.' };
    try {
      const credential = EmailAuthProvider.credential(current.email, password);
      await reauthenticateWithCredential(current, credential);
    } catch (err) {
      return { success: false, error: 'Incorrect password.' };
    }
    try {
      await deleteDoc(doc(db, 'users', current.uid));
      await deleteUser(current);
      return { success: true };
    } catch (err) {
      return { success: false, error: plainError(err, 'Something went wrong deleting your account.') };
    }
  };

  // Job could only be set when an account was created, which meant anyone
  // whose responsibilities changed had to be deleted and recreated. It drives
  // real behaviour now - Financials sees expense reports, COO and the beverage
  // manager restructure checklists, IT / Training handles integration requests
  // - so it has to be editable.
  const setMyEmailPreference = async (notifyEmail) => {
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;
    await updateDoc(doc(db, 'users', uid), { notifyEmail });
    setUser((prev) => (prev && prev.uid === uid ? { ...prev, notifyEmail } : prev));
  };

  const setUserGhost = async (uid, isGhost) => {
    await updateDoc(doc(db, 'users', uid), { isGhost });
    await refreshUsers();
  };

  const updateUserJob = async (uid, job) => {
    await updateDoc(doc(db, 'users', uid), { job: job ?? null });
    await refreshUsers();
    setUser((prev) => (prev && prev.uid === uid ? { ...prev, job: job ?? null } : prev));
  };

  const updateUserPrivateSpace = async (uid, on) => {
    await updateDoc(doc(db, 'users', uid), { privateSpace: on === true });
    await refreshUsers();
    setUser((prev) => (prev && prev.uid === uid ? { ...prev, privateSpace: on === true } : prev));
  };

  // { job, locationId } or null to take it off.
  const updateUserAlsoJob = async (uid, alsoJob) => {
    const value = alsoJob?.job && alsoJob?.locationId ? { job: alsoJob.job, locationId: alsoJob.locationId } : null;
    await updateDoc(doc(db, 'users', uid), { alsoJob: value });
    await refreshUsers();
    setUser((prev) => (prev && prev.uid === uid ? { ...prev, alsoJob: value } : prev));
  };

  const updatePermissions = async (uid, permissions) => {
    await updateDoc(doc(db, 'users', uid), { permissions });
    await refreshUsers();
    setUser((prev) => (prev && prev.uid === uid ? { ...prev, permissions } : prev));
  };

  // Changing an existing login's role from Manage Logins. Managers'
  // brand/category permissions stay on the record even if they're moved
  // to admin/executive — switching back to manager later restores
  // exactly what they had before.
  const updateUserRole = async (uid, role) => {
    await updateDoc(doc(db, 'users', uid), { role });
    await refreshUsers();
    setUser((prev) => (prev && prev.uid === uid ? { ...prev, role } : prev));
  };

  // Self-service profile editing — name and/or a profile photo, from the
  // sidebar. photoFile is an actual File from a picker; passing null for
  // it leaves the existing photo untouched (so name-only edits don't wipe
  // the picture).
  // Name only. Profile photos were removed: they had no retention, served
  // little purpose, and stored a download link anyone holding could open.
  const updateMyProfile = async ({ name }) => {
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;
    const updates = {};
    if (name && name.trim()) updates.name = name.trim();

    if (Object.keys(updates).length === 0) return;
    await updateDoc(doc(db, 'users', uid), updates);
    setUser((prev) => (prev ? { ...prev, ...updates } : prev));
    await refreshUsers();
  };

  // Deactivating doesn't delete the Firebase Auth account (needs a
  // server-side Admin SDK this client-only setup doesn't have) — it flips a
  // Firestore flag that blocks login on the app's side instead.
  // Deactivating now fully removes the Firestore profile — they disappear
  // from Manage Logins, every assignee/needs picker, everywhere, and can no
  // longer get into the app at all (no profile = the app treats them as
  // signed out). This is permanent — there's no more reactivate toggle,
  // since there's nothing left to reactivate. One real limit: this can't
  // delete the underlying Firebase Auth credential itself (needs a backend
  // with admin access, which this client-only app doesn't have) — but
  // without a profile, that credential is functionally useless anyway.
  const setUserActive = async (uid, active) => {
    // Flag, don't delete. Both apps already refuse login when active is false,
    // so the profile can stay: the person keeps their account, their id, and
    // everything attached to it, and reinstating is one toggle.
    await updateDoc(doc(db, 'users', uid), { active });
    await refreshUsers();
  };

  // Same permission logic as mobile: admins see everything, managers only
  // what's explicitly granted.
  // From the who-sees-what table: "All" or "All brands" sees every restaurant;
  // "Own location" uses the restaurants and locations on the person's login.
  // A manager's login decides their places (14 Oct 2026) - see accessMatrix.
  const widest = (u) => seesEveryRestaurant(u);
  // An executives-only restaurant (Cajun Depot, 10 Oct 2026) is not opened by
  // "All" or "All brands" - only by being an admin or executive, or having it
  // on your own login. The server's rules and emails work the same way.
  const hasBrandAccess = (u, brandId) =>
    !!u &&
    ((u.permissions?.brandIds ?? []).includes(brandId) ||
      (isExecOnlyBrand(brandId) ? ['admin', 'executive', 'investor'].includes(u.role) : widest(u)));
  const hasCategoryAccess = (u, categoryId) => !!u && (u.role === 'admin' || canSeeFolder(u, categoryId));

  // Per-location access, layered on the brand check. locationsByBrand maps a
  // brand to the locations someone may see there; a brand with no entry - or
  // an empty one - means every location in it. So nobody's access changed when
  // this arrived, someone can hold all of one restaurant and part of another,
  // and a person on "all locations" picks up new ones as they open.
  const hasLocationAccess = (u, brandId, locationId) => {
    if (!hasBrandAccess(u, brandId)) return false;
    if (widest(u)) return true;
    const only = u.permissions?.locationsByBrand?.[brandId];
    return !Array.isArray(only) || only.length === 0 || only.includes(locationId);
  };

  return (
    <AuthContext.Provider
      value={{
        // While an admin is viewing as someone, everything reads as them.
        user: viewAsUser ?? user,
        realUser: user,
        viewAs: viewAsUser,
        startViewAs,
        stopViewAs,
        users, // everyone, including deactivated - for Manage Logins
        // Everyone who can still sign in, minus test logins. This is what
        // the assignee pickers, message recipients, team lists and
        // "who needs to know" pickers all read, so filtering here covers them.
        // Investors are left out too (Dec 2026): nobody assigns them work,
        // tags them, or counts them in a team.
        activeUsers: users.filter((u) => u.active && !u.isGhost && u.role !== 'investor'),
        loading,
        login,
        logout,
        // Two-step sign-in (Dec 2026).
        awaitingCode: !!twoStepResolver,
        finishTwoStepSignIn,
        cancelTwoStepSignIn,
        twoStepOn,
        refreshTwoStep: readTwoStep,
        // Required for admins and investors; everyone else may switch it on.
        twoStepRequired: !!user && (user.role === 'admin' || user.role === 'investor'),
        twoStepDeferred,
        deferTwoStep: () => setTwoStepDeferred(true),
        addUser,
        updatePermissions,
        updateUserJob,
        updateUserAlsoJob,
        updateUserPrivateSpace,
        setUserGhost,
        setMyEmailPreference,
        updateUserRole,
        updateMyProfile,
        setUserActive,
        sendPasswordReset,
        sendWelcomeLink,
        deleteMyAccount,
        hasBrandAccess,
        hasCategoryAccess,
        hasLocationAccess,
        refreshUsers,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
