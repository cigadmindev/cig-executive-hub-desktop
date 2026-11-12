import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, initializeAuth, indexedDBLocalPersistence } from 'firebase/auth';
import { isApp } from './native/platform';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

// Same project as the mobile app — this is what makes the desktop app show
// live, real-time changes from the phone (and vice versa) automatically,
// with zero extra syncing code needed.
const firebaseConfig = {
  apiKey: 'AIzaSyAI8hEo1YVcMoyhTswtFc_-pzTEx5xqnZo',
  authDomain: 'cig-executive-hub.firebaseapp.com',
  projectId: 'cig-executive-hub',
  storageBucket: 'cig-executive-hub.firebasestorage.app',
  messagingSenderId: '616205359385',
  appId: '1:616205359385:web:9aee5975a18e5757efcd88',
};

// There used to be a second app instance here so an admin could create a
// login without the client SDK signing them in as the new user. Account
// creation now happens in a Cloud Function with the Admin SDK, so the admin's
// session is never touched. Mobile removed its equivalent at the time; this
// one was left behind and referenced nowhere.
const primaryApp = getApps().length ? getApp() : initializeApp(firebaseConfig);

// In a browser, getAuth picks its own storage. Inside the iPhone app it can
// hang at start-up looking for browser pop-up helpers that aren't there, so
// the app says plainly: keep the sign-in in IndexedDB. (initializeAuth throws
// if auth already exists, e.g. after a hot reload, so fall back to getAuth.)
function makeAuth() {
  if (!isApp) return getAuth(primaryApp);
  try {
    return initializeAuth(primaryApp, { persistence: indexedDBLocalPersistence });
  } catch {
    return getAuth(primaryApp);
  }
}
export const auth = makeAuth();
export const db = getFirestore(primaryApp);
export const storage = getStorage(primaryApp);
