// Apple push notifications for the iPhone app (Dec 2026).
//
// The old app (Expo) got its notifications through Expo's push service. The
// new app (Capacitor) gets them straight from Apple. A phone's token is saved
// on the person as pushToken: "ExponentPushToken[…]" for the old app,
// "apns:<hex>" for the new one, so both keep working while people switch.
//
// The Apple key lives in Firestore at serverSecrets/apns (no security rule
// opens it, so only the server can read it): { keyId, teamId, key } where
// key is the whole .p8 file. Without it, the new app just gets no pushes.
const admin = require('firebase-admin');
const http2 = require('http2');
const crypto = require('crypto');

const BUNDLE = 'com.cigconcepts.executivehub';
const HOSTS = ['https://api.push.apple.com', 'https://api.sandbox.push.apple.com'];
let cfg = null; let cfgAt = 0;
let jwt = null; let jwtAt = 0;

// The key as Apple's .p8 file has it, rebuilt if its line breaks were lost
// when it was pasted into the Firebase console (30 Dec 2026).
function pem(k) {
  if (!k) return k;
  const body = String(k).replace(/\\n/g, '\n').replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  return '-----BEGIN PRIVATE KEY-----\n' + (body.match(/.{1,64}/g) ?? []).join('\n') + '\n-----END PRIVATE KEY-----\n';
}

async function config() {
  if (cfg && Date.now() - cfgAt < 10 * 60 * 1000) return cfg;
  const snap = await admin.firestore().collection('serverSecrets').doc('apns').get();
  cfg = snap.exists ? { ...snap.data(), key: pem(snap.data().key) } : null;
  cfgAt = Date.now();
  return cfg;
}

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
function token(c) {
  // Apple wants a fresh signed token at least once an hour.
  if (jwt && Date.now() - jwtAt < 45 * 60 * 1000) return jwt;
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: c.keyId }));
  const body = b64url(JSON.stringify({ iss: c.teamId, iat: Math.floor(Date.now() / 1000) }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key: c.key, dsaEncoding: 'ieee-p1363' });
  jwt = head + '.' + body + '.' + b64url(sig);
  jwtAt = Date.now();
  return jwt;
}

function send(host, device, payload, bearer) {
  return new Promise((resolve) => {
    const client = http2.connect(host);
    client.on('error', (e) => resolve({ status: 0, reason: e.message }));
    const req = client.request({
      ':method': 'POST', ':path': '/3/device/' + device,
      authorization: 'bearer ' + bearer, 'apns-topic': BUNDLE, 'apns-push-type': 'alert', 'apns-priority': '10',
      'content-type': 'application/json',
    });
    let status = 0; let data = '';
    req.on('response', (h) => { status = h[':status']; });
    req.on('data', (d) => { data += d; });
    req.on('end', () => { client.close(); let reason = ''; try { reason = JSON.parse(data).reason ?? ''; } catch { /* empty body */ } resolve({ status, reason }); });
    req.on('error', (e) => { client.close(); resolve({ status: 0, reason: e.message }); });
    req.end(JSON.stringify(payload));
  });
}

// tokens: anything; only "apns:" ones are used. Never throws.
async function sendApns(tokens, title, body, data = {}) {
  const devices = [...new Set(tokens.filter((t) => typeof t === 'string' && t.startsWith('apns:')).map((t) => t.slice(5)))];
  if (!devices.length) return;
  try {
    const c = await config();
    if (!c?.key || !c?.keyId || !c?.teamId) { console.error('apns: no key in serverSecrets/apns - push not sent'); return; }
    const payload = { aps: { alert: { title, body }, sound: 'default' }, ...data };
    let sent = 0;
    for (const d of devices) {
      // The App Store / TestFlight app is on Apple's main service; an app run
      // from Xcode is on the sandbox one. Try main, then sandbox.
      let r = await send(HOSTS[0], d, payload, token(c));
      if (r.status === 400 && r.reason === 'BadDeviceToken') r = await send(HOSTS[1], d, payload, token(c));
      if (r.status === 200) sent++;
      else console.error('apns ' + r.status + ' ' + r.reason);
    }
    console.log(`apns "${title}" to ${sent} of ${devices.length}`);
  } catch (err) {
    console.error('apns failed: ' + err.message);
  }
}

module.exports = { sendApns };
