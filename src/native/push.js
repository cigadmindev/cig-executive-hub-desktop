// Push notifications in the iPhone app (Dec 2026). Asks once, then saves the
// phone's Apple token on the person as pushToken "apns:<token>" - the server
// (functions/apns.js) sends to it. Tapping a notification opens the page it
// is about. Does nothing on the web.
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { isApp } from './platform';

let started = false;
export async function registerPush(uid) {
  if (!isApp || !uid || started) return;
  started = true;
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    await PushNotifications.addListener('registration', (t) => {
      if (t?.value) updateDoc(doc(db, 'users', uid), { pushToken: 'apns:' + t.value }).catch((e) => console.error('push token: ' + e.message));
    });
    await PushNotifications.addListener('registrationError', (e) => console.error('push registration: ' + (e?.error ?? e)));
    await PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
      const path = a?.notification?.data?.path;
      if (path) window.dispatchEvent(new CustomEvent('hub:open', { detail: path }));
    });
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await PushNotifications.requestPermissions();
    if (perm.receive === 'granted') await PushNotifications.register();
  } catch (e) {
    console.error('push: ' + e.message);
  }
}
