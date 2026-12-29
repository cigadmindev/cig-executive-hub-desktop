// Expenses by fiscal period.
//
//   closeExpensePeriod     00:05 daily - the period whose seven-day catch-up
//                          week ended yesterday (a Sunday) gets its report:
//                          spreadsheet + photo zip, and an email to finance.
//   rebuildPeriodReport    Finance or admin - rebuild a period from its receipts
//                          as they stand now.
//   moveReceiptPeriod      Finance and admins - put a receipt in a different period,
//                          open or shut.
//   expenseDailyToCoo      07:00 - yesterday's receipts, by email, to the COO,
//                          so he can follow up with whoever submitted them.
//   expensePeriodJobs      08:00 - three days before a period ends, "get this
//                          period's receipts in"; the Monday after, "it ended,
//                          you have until Sunday"; that Friday, "two days
//                          left"; and a warning when the calendar runs out.
//                          (512 MiB from 29 Dec 2026: at 256 it ran out of
//                          memory on 24 Dec and the Period 12 reminder never
//                          went.)
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const { Resend } = require('resend');
const ExcelJS = require('exceljs');
const { buildReceiptArchive, hasPhoto } = require('./receiptArchive');
const T = require('./emailTemplate');
const { ZONE, PERIODS, centralDateKey, addDays, weekday, loadPeriods, periodFor, periodRange } = require('./fiscal');
const { requireLive } = require('./caller');

const RECEIPTS = 'expenseReceipts';
const REPORTS = 'expenseReports';
const FROM = 'CIG Executive Hub <no-reply@cigconcepts.com>';
const WEB = 'https://hub.cigconcepts.com';

const money = (cents) => (cents / 100).toFixed(2);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function isFinance(u) {
  return u?.job === 'Financials';
}

// Who may submit receipts: the Expenses column of Who sees what (14 Oct
// 2026) - it read an old per-person list nothing else uses, so Marketing
// and Video were emailed about a page they cannot open. Ghost logins never.
const M = require('./accessMatrix.gen');
function canSubmitExpenses(u) {
  if (u.active === false || u.isGhost === true) return false;
  return M.accessLevel(u, 'expenses') !== 'none';
}

async function ghostUids(db) {
  const snap = await db.collection('users').where('isGhost', '==', true).get();
  return new Set(snap.docs.map((d) => d.id));
}

// ---------------------------------------------------------------------------
// The period report - one builder for the scheduled close and the rebuild
// ---------------------------------------------------------------------------
//
// One spreadsheet for Sam, with four tabs (B2.4, 9 Oct 2026):
//   Receipts     every receipt: photo number, account code, account, heading,
//                location, opening or operating, executive or store, which of
//                Mark's six it was filed as, who, when, where, why, amount, notes
//   By account   totals by Sam's headings and accounts, in his order
//   By person    totals per person
//   By location  totals per location (opening or operating), Corporate first
// The photo zip numbers each photo the same way, so "Photo 007" in the sheet
// is 007_… in the zip. Voided receipts are listed (marked) but never counted.
const NOT_CODED = 'Not coded yet';
const accountOf = (r) => (r.accountCode ? r.accountCode + ' · ' + (r.accountName ?? '') : NOT_CODED);

async function buildPeriod(period) {
  const db = admin.firestore();
  const ghosts = await ghostUids(db);
  const snap = await db.collection(RECEIPTS).where('periodId', '==', period.id).get();
  // Sorted once, here: this order is the sheet's row order and the photo
  // numbers, for the spreadsheet and the zip alike.
  const receipts = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((r) => !ghosts.has(r.submittedByUid))
    .sort((a, b) => (a.dateSpent ?? '').localeCompare(b.dateSpent ?? '') || (a.submittedAt ?? 0) - (b.submittedAt ?? 0));

  const accSnap = await db.collection('expenseAccounts').get();
  const accounts = Object.fromEntries(accSnap.docs.map((d) => [d.id, d.data()]));

  let photo = 0;
  const photoNo = new Map();
  for (const r of receipts) if (hasPhoto(r)) photoNo.set(r.id, ++photo);

  const byAccount = {};
  const byPerson = {};
  const byLocation = {};
  const byEntity = {};
  const byCategory = {};
  let total = 0;
  const add = (o, k, cents) => {
    o[k] = o[k] ?? { count: 0, cents: 0 };
    o[k].count += 1;
    o[k].cents += cents;
  };
  for (const r of receipts) {
    if (r.voided) continue;
    const cents = r.amountCents ?? 0;
    total += cents;
    add(byAccount, r.accountCode ?? NOT_CODED, cents);
    add(byPerson, r.submittedByName ?? 'Unknown', cents);
    add(byLocation, (r.chargeToName ?? 'Corporate') + (r.locationStage ? ' (' + r.locationStage + ')' : ''), cents);
    add(byEntity, r.entityCode ? r.entityCode + ' · ' + (r.entityName ?? '') : 'No entity number', cents);
    // For the email: the account names, biggest first.
    byCategory[r.accountName ?? NOT_CODED] = (byCategory[r.accountName ?? NOT_CODED] ?? 0) + cents;
  }

  const range = periodRange(period);
  const title = period.label + ' (' + range + ')';
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CIG Executive Hub';
  const head = (ws, row) => {
    const h = ws.getRow(row);
    h.font = { bold: true };
    h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF2' } };
    ws.views = [{ state: 'frozen', ySplit: row }];
  };
  const dollars = '"$"#,##0.00';

  // 1. Every receipt
  const ws1 = wb.addWorksheet('Receipts');
  ws1.addRow([title + ' — every receipt']).font = { bold: true, size: 13 };
  ws1.addRow([]);
  ws1.columns = [
    { key: 'photo', width: 8 }, { key: 'date', width: 12 }, { key: 'who', width: 20 }, { key: 'code', width: 9 },
    { key: 'account', width: 30 }, { key: 'heading', width: 18 }, { key: 'entity', width: 8 }, { key: 'location', width: 30 }, { key: 'where', width: 26 },
    { key: 'stage', width: 18 }, { key: 'level', width: 10 }, { key: 'chosen', width: 22 },
    { key: 'why', width: 40 }, { key: 'amount', width: 12 }, { key: 'notes', width: 40 },
  ];
  ws1.addRow(['Photo', 'Date', 'Who', 'Code', 'Account', 'Heading', 'Entity', 'Location', 'Where', 'Opening / operating', 'Filed as', 'Chosen as', 'Why', 'Amount', 'Notes']);
  head(ws1, 3);
  for (const r of receipts) {
    const notes = [];
    if (r.voided) notes.push('VOIDED by ' + (r.voidedBy ?? '?') + ': ' + (r.voidedReason ?? ''));
    if (!r.accountCode) notes.push('Not coded yet (was "' + (r.categoryLabel ?? '—') + '")');
    if (r.cateringLabel) notes.push('Billed to the customer: ' + r.cateringLabel);
    if (r.movedByName) notes.push('Moved here by ' + r.movedByName + ' from ' + (r.previousPeriodLabel ?? '?'));
    for (const c of r.recodes ?? []) notes.push('Account changed by ' + c.byName + ': ' + c.from + ' → ' + c.to);
    const row = ws1.addRow({
      photo: photoNo.has(r.id) ? String(photoNo.get(r.id)).padStart(3, '0') : '',
      date: r.dateSpent ?? '',
      who: r.submittedByName ?? '',
      code: r.accountCode ?? '',
      account: r.accountName ?? NOT_CODED,
      heading: r.accountHeading ?? '',
      entity: r.entityCode ?? '',
      location: r.chargeToName ?? 'Corporate',
      where: r.where ?? '',
      stage: r.locationStage ? r.locationStage[0].toUpperCase() + r.locationStage.slice(1) : 'Corporate',
      level: r.submitterLevel === 'store' ? 'Store' : r.submitterLevel === 'executive' ? 'Executive' : '',
      chosen: r.execCategoryLabel ?? '',
      why: r.reason ?? '',
      amount: (r.amountCents ?? 0) / 100,
      notes: notes.join(' · '),
    });
    row.getCell('amount').numFmt = dollars;
    if (r.voided) row.font = { color: { argb: 'FF999999' }, strike: true };
  }
  const t1 = ws1.addRow({ account: 'TOTAL (voided not counted)', amount: total / 100 });
  t1.font = { bold: true };
  t1.getCell('amount').numFmt = dollars;

  // 2. By account, in Sam's heading order
  const ws2 = wb.addWorksheet('By account');
  ws2.columns = [{ width: 20 }, { width: 9 }, { width: 32 }, { width: 10 }, { width: 14 }];
  ws2.addRow([title + ' — by account']).font = { bold: true, size: 13 };
  ws2.addRow([]);
  ws2.addRow(['Heading', 'Code', 'Account', 'Receipts', 'Total']);
  head(ws2, 3);
  const codes = Object.keys(byAccount).filter((c) => c !== NOT_CODED).sort((a, b) => {
    const A = accounts[a] ?? {};
    const B = accounts[b] ?? {};
    return (A.headingOrder ?? 99) - (B.headingOrder ?? 99) || (A.order ?? 999) - (B.order ?? 999) || a.localeCompare(b);
  });
  let heading = null;
  let headingCents = 0;
  const closeHeading = () => {
    if (heading === null) return;
    const row = ws2.addRow([heading + ' total', '', '', '', headingCents / 100]);
    row.font = { bold: true };
    row.getCell(5).numFmt = dollars;
    ws2.addRow([]);
  };
  for (const c of codes) {
    const h = accounts[c]?.heading ?? '—';
    if (h !== heading) {
      closeHeading();
      heading = h;
      headingCents = 0;
    }
    headingCents += byAccount[c].cents;
    const row = ws2.addRow([h, c, accounts[c]?.name ?? '', byAccount[c].count, byAccount[c].cents / 100]);
    row.getCell(5).numFmt = dollars;
  }
  closeHeading();
  if (byAccount[NOT_CODED]) {
    const row = ws2.addRow([NOT_CODED, '', 'Give these an account in the Hub, then rebuild', byAccount[NOT_CODED].count, byAccount[NOT_CODED].cents / 100]);
    row.getCell(5).numFmt = dollars;
    row.font = { color: { argb: 'FFB45309' } };
  }
  const t2 = ws2.addRow(['TOTAL', '', '', '', total / 100]);
  t2.font = { bold: true };
  t2.getCell(5).numFmt = dollars;

  // 3 and 4. By person, by location
  const simple = (name, label, o, firstKey) => {
    const ws = wb.addWorksheet(name);
    ws.columns = [{ width: 34 }, { width: 10 }, { width: 14 }];
    ws.addRow([title + ' — ' + name.toLowerCase()]).font = { bold: true, size: 13 };
    ws.addRow([]);
    ws.addRow([label, 'Receipts', 'Total']);
    head(ws, 3);
    const keys = Object.keys(o).sort((a, b) => (a === firstKey ? -1 : b === firstKey ? 1 : o[b].cents - o[a].cents));
    for (const k of keys) ws.addRow([k, o[k].count, o[k].cents / 100]).getCell(3).numFmt = dollars;
    const t = ws.addRow(['TOTAL', '', total / 100]);
    t.font = { bold: true };
    t.getCell(3).numFmt = dollars;
  };
  simple('By person', 'Who', byPerson, null);
  simple('By location', 'Location', byLocation, 'Corporate');
  simple('By entity', 'Entity', byEntity, null);

  const path = 'expenseReports/' + period.id + '.xlsx';
  const buffer = await wb.xlsx.writeBuffer();
  await admin.storage().bucket().file(path).save(Buffer.from(buffer), {
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  let archivePath = null;
  try {
    archivePath = await buildReceiptArchive(receipts, period.id, photoNo);
  } catch (err) {
    console.error('Receipt archive failed for ' + period.id + ': ' + err.message);
  }

  return { receipts, byCategory, total, title, path, archivePath };
}

exports.closeExpensePeriod = onSchedule(
  { schedule: '5 0 * * *', timeZone: ZONE, secrets: ['RESEND_API_KEY'], memory: '1GiB', timeoutSeconds: 540 },
  async () => {
    const db = admin.firestore();
    const yesterday = addDays(centralDateKey(new Date()), -1);
    const periods = await loadPeriods(db);
    const period = periods.find((p) => p.windowEndKey === yesterday);
    if (!period) {
      console.log('No period window ended ' + yesterday + '.');
      return;
    }

    const built = await buildPeriod(period);
    const { receipts, byCategory, total } = built;
    await saveNewReport(db, period, built);

    const users = await db.collection('users').where('active', '==', true).get();
    const to = users.docs
      .map((d) => d.data())
      .filter((u) => u.role === 'admin' || isFinance(u))
      .map((u) => u.email)
      .filter(Boolean);

    if (to.length && process.env.RESEND_API_KEY) {
      const cats = Object.keys(byCategory).sort((a, b) => byCategory[b] - byCategory[a]);
      const top = cats.slice(0, 4).map((c) => [c, '$' + money(byCategory[c])]);
      const rest = cats.slice(4).reduce((s, c) => s + byCategory[c], 0);
      // (byCategory holds Sam's account names now - the biggest four, then the rest.)
      const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
        from: FROM,
        to,
        subject: period.label + ' expense report is ready',
        html: T.layout({
          kicker: 'Expenses',
          title: period.label + ' report is ready',
          intro: periodRange(period) + '. The catch-up week closed last night, so this is final.',
          details: [['Receipts', String(receipts.length)], ['Total', '$' + money(total)], ...top, ...(rest ? [['Other accounts', '$' + money(rest)]] : [])],
          button: { label: 'Download the report and photos', url: WEB + '/expenses' },
          footer: 'You got this because you are finance. Every report stays on the Expenses page for a year, under All reports.',
        }),
      });
      if (error) console.error('Period report email failed: ' + error.message);
    }
    console.log(period.id + ': ' + receipts.length + ' receipt(s), $' + money(total) + '.');
  }
);

// The report record, written the same way by the Saturday close and by
// Build now.
async function saveNewReport(db, period, { receipts, total, title, path, archivePath }) {
  await db.collection(REPORTS).doc(period.id).set({
    dateKey: period.id,
    kind: 'period',
    periodId: period.id,
    label: title,
    receiptCount: receipts.filter((r) => !r.voided).length,
    totalCents: total,
    storagePath: path,
    archivePath,
    generatedAt: Date.now(),
    downloadedByUids: [],
    downloadedByNames: [],
    changedReceiptIds: [],
    staleSince: null,
  });
}

async function financeOrAdmin(uid) {
  const me = await admin.firestore().collection('users').doc(uid).get();
  return me.exists ? me.data() : null;
}

exports.rebuildPeriodReport = onCall({ memory: '1GiB', timeoutSeconds: 540 }, async (request) => {
  await requireLive(request);
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const me = await financeOrAdmin(request.auth.uid);
  if (!me || (me.role !== 'admin' && !isFinance(me))) throw new HttpsError('permission-denied', 'Finance and admins only.');

  const db = admin.firestore();
  const periodId = String(request.data?.periodId ?? '');
  const periodDoc = await db.collection(PERIODS).doc(periodId).get();
  if (!periodDoc.exists) throw new HttpsError('not-found', 'No such period.');
  const reportRef = db.collection(REPORTS).doc(periodId);
  const report = await reportRef.get();
  const period = { id: periodDoc.id, ...periodDoc.data() };

  // Build now (14 Dec 2026): a period whose catch-up week is over but has no
  // report - the Saturday job missed it - is built here instead of waiting.
  if (!report.exists) {
    if (!(period.windowEndKey < centralDateKey(new Date()))) {
      throw new HttpsError('failed-precondition', "That period's catch-up week is not over yet - receipts can still come in.");
    }
    const built = await buildPeriod(period);
    await saveNewReport(db, period, built);
    console.log(period.id + ' built by ' + (me.name ?? request.auth.uid) + ': ' + built.receipts.length + ' receipt(s).');
    return { ok: true, built: true, receipts: built.receipts.length, previousReceipts: 0, totalCents: built.total };
  }

  const was = report.data();
  const { receipts, total, title, path, archivePath } = await buildPeriod(period);
  await reportRef.update({
    label: title,
    receiptCount: receipts.filter((r) => !r.voided).length,
    totalCents: total,
    storagePath: path,
    archivePath,
    regeneratedAt: Date.now(),
    changedReceiptIds: [],
    staleSince: null,
    // What anyone downloaded before is no longer the report.
    downloadedByUids: [],
    downloadedByNames: [],
  });
  return { ok: true, receipts: receipts.length, previousReceipts: was.receiptCount ?? 0, totalCents: total };
});

// ---------------------------------------------------------------------------
// Finance moves a receipt between periods
// ---------------------------------------------------------------------------
exports.moveReceiptPeriod = onCall(async (request) => {
  await requireLive(request);
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const me = await financeOrAdmin(request.auth.uid);
  // Finance, and admins (who can do everything in the Hub - decided 6 Oct).
  if (!me || (me.role !== 'admin' && !isFinance(me))) throw new HttpsError('permission-denied', 'Only Finance can move a receipt between periods.');

  const db = admin.firestore();
  const receiptId = String(request.data?.receiptId ?? '');
  const periodId = String(request.data?.periodId ?? '');
  const [rSnap, pSnap] = await Promise.all([
    db.collection(RECEIPTS).doc(receiptId).get(),
    db.collection(PERIODS).doc(periodId).get(),
  ]);
  if (!rSnap.exists) throw new HttpsError('not-found', 'That receipt no longer exists.');
  if (!pSnap.exists) throw new HttpsError('not-found', 'No such period.');
  const r = rSnap.data();
  const fromPeriodId = r.periodId ?? null;   // captured before the write below
  if (fromPeriodId === periodId) return { ok: true, unchanged: true };

  const now = Date.now();
  await rSnap.ref.update({
    periodId,
    periodLabel: pSnap.data().label,
    previousPeriodId: fromPeriodId,
    previousPeriodLabel: r.periodLabel ?? null,
    movedByUid: request.auth.uid,
    movedByName: me.name ?? 'Finance',
    movedAt: now,
  });

  // A report already built for either side no longer matches. Say so on it.
  const flagged = [];
  for (const id of [fromPeriodId, periodId].filter(Boolean)) {
    const ref = db.collection(REPORTS).doc(id);
    const rep = await ref.get();
    if (!rep.exists) continue;
    await ref.update({
      changedReceiptIds: admin.firestore.FieldValue.arrayUnion(receiptId),
      staleSince: rep.data().staleSince ?? now,
    });
    flagged.push(id);
  }
  return { ok: true, flagged };
});

// ---------------------------------------------------------------------------
// 07:00 - yesterday's receipts to the COO
// ---------------------------------------------------------------------------
exports.expenseDailyToCoo = onSchedule(
  { schedule: '0 7 * * *', timeZone: ZONE, secrets: ['RESEND_API_KEY'], timeoutSeconds: 540 },
  async () => {
    const db = admin.firestore();
    const yesterday = addDays(centralDateKey(new Date()), -1);
    const ghosts = await ghostUids(db);
    const snap = await db.collection(RECEIPTS).where('submittedDateKey', '==', yesterday).get();
    const receipts = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((r) => !ghosts.has(r.submittedByUid))
      // The restaurants' and Catering & Events' receipts only - never an
      // executive's (Brenner, 10 Oct). The same receipts the COO sees in the Hub.
      .filter((r) => r.submitterLevel === 'store')
      .sort((a, b) => (a.submittedAt ?? 0) - (b.submittedAt ?? 0));
    if (receipts.length === 0) {
      console.log('No store receipts submitted ' + yesterday + '; no COO email.');
      return;
    }

    const users = await db.collection('users').where('active', '==', true).get();
    const people = users.docs.map((d) => ({ uid: d.id, ...d.data() }));
    const emailOf = new Map(people.map((u) => [u.uid, u.email]));
    const to = people.filter((u) => u.job === 'COO').map((u) => u.email).filter(Boolean);
    if (to.length === 0 || !process.env.RESEND_API_KEY) {
      console.log('No COO to send to.');
      return;
    }

    // Links last seven days, the longest Storage allows - long enough to look
    // through the week's emails.
    const bucket = admin.storage().bucket();
    const expires = Date.now() + 7 * 24 * 60 * 60 * 1000;
    let total = 0;
    const rows = [];
    for (const r of receipts) {
      if (!r.voided) total += r.amountCents ?? 0;
      let url = null;
      if (r.storagePath && !r.imageDeletedAt) {
        try {
          [url] = await bucket.file(r.storagePath).getSignedUrl({ action: 'read', expires });
        } catch (err) {
          console.error('Signed URL failed for ' + r.id + ': ' + err.message);
        }
      }
      const mail = emailOf.get(r.submittedByUid);
      const first = String(r.submittedByName ?? '').split(' ')[0];
      const mailto = mail ? 'mailto:' + mail + '?subject=' + encodeURIComponent('Receipt: $' + money(r.amountCents) + ' at ' + r.where) : null;
      rows.push({
        title: '$' + money(r.amountCents) + (r.voided ? ' · VOID' : '') + ' · ' + r.submittedByName,
        line: [r.accountName ?? r.categoryLabel, r.where, (r.chargeToName ?? 'Corporate') + (r.locationStage === 'opening' ? ' (opening)' : ''), r.periodLabel].filter(Boolean).join(' · ') + ' · "' + r.reason + '"',
        url: url ?? mailto,
        action: url ? 'View receipt' : 'Email ' + first,
        url2: url ? mailto : null,
        action2: 'Email ' + first,
      });
    }

    const pretty = new Date(yesterday + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: FROM,
      to,
      subject: 'Receipts submitted ' + pretty + ' — $' + money(total),
      html: T.layout({
        kicker: 'Expenses · daily',
        title: 'Receipts submitted ' + pretty,
        intro: receipts.length + ' receipt' + (receipts.length === 1 ? '' : 's') + ' from the restaurants and Catering & Events, totalling $' + money(total) + '. Any questions, reach out to whoever submitted it.',
        bodyHtml: T.itemList(rows),
        footer: 'You got this because you are COO. For review only - finance works from the period report. Receipt links work for seven days.',
      }),
    });
    if (error) console.error('COO daily email failed: ' + error.message);
    else console.log('COO daily for ' + yesterday + ': ' + receipts.length + ' receipt(s).');
  }
);

// ---------------------------------------------------------------------------
// 08:00 - reminders, and a warning before the calendar runs out
// ---------------------------------------------------------------------------
exports.expensePeriodJobs = onSchedule(
  { schedule: '0 8 * * *', timeZone: ZONE, secrets: ['RESEND_API_KEY'], timeoutSeconds: 540, memory: '512MiB' },
  async () => {
    const { notifyPeople, ACTION } = require('./notify');
    const db = admin.firestore();
    const today = centralDateKey(new Date());
    const day = weekday(today);
    const periods = await loadPeriods(db);
    const users = (await db.collection('users').where('active', '==', true).get()).docs.map((d) => ({ uid: d.id, ...d.data() }));

    // A receipt is dated the day it is filed (10 Oct 2026), so it lands in
    // whichever period it is filed in. Three days before a period ends,
    // everyone who files receipts gets one heads-up to get them in.
    const closing = periods.find((p) => p.endKey === addDays(today, 3)) ?? null;
    if (closing) {
      const ends = new Date(closing.endKey + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });
      const people = users.filter(canSubmitExpenses);
      const title = closing.label + ' ends ' + ends.split(',')[0];
      const windowEnds = new Date(closing.windowEndKey + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });
      const body = 'Add any receipts you still have by end of day ' + ends + '. If you miss it, you have until ' + windowEnds + ' to add them to ' + closing.label.split(' · ')[0] + ' before its report goes to finance.';
      await notifyPeople(people, title, body, {
        speed: ACTION,
        path: '/expenses',
        topic: 'expenses',
        button: 'Add a receipt',
        why: 'You got this because you can submit expenses.',
        throttleKey: 'period-ending-' + closing.id,
      });
      console.log('Reminder sent for ' + closing.id + ' to ' + people.length + ' people.');
    }

    // The catch-up week (29 Dec 2026): the Monday after a period ends, and
    // the Friday before its week closes.
    const fmtDay = (k) => new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });
    const justEnded = periods.find((p) => addDays(p.endKey, 1) === today) ?? null;
    const lastCall = periods.find((p) => addDays(p.windowEndKey, -2) === today) ?? null;
    for (const [p, kind] of [[justEnded, 'ended'], [lastCall, 'last']]) {
      if (!p) continue;
      const name = p.label.split(' · ')[0];
      const people = users.filter(canSubmitExpenses);
      const title = kind === 'ended' ? name + ' has ended · receipts due ' + fmtDay(p.windowEndKey).split(',')[0] : 'Two days left for ' + name + ' receipts';
      const body = kind === 'ended'
        ? 'Still have receipts from ' + periodRange(p) + '? Add them by end of day ' + fmtDay(p.windowEndKey) + ' and choose ' + name + ' when the Hub asks which period. Then its report goes to finance.'
        : 'Receipts from ' + periodRange(p) + ' can be added until end of day ' + fmtDay(p.windowEndKey) + '. Choose ' + name + ' when the Hub asks which period.';
      await notifyPeople(people, title, body, {
        speed: ACTION, path: '/expenses', topic: 'expenses', button: 'Add a receipt',
        why: 'You got this because you can submit expenses.', throttleKey: 'period-' + kind + '-' + p.id,
      });
      console.log('Catch-up ' + kind + ' reminder for ' + p.id + ' to ' + people.length + ' people.');
    }

    // A period report finance has not downloaded (14 Dec 2026): Period 11
    // sat unopened for two weeks. Three days after it is made, and every
    // three days after that for up to a month, whoever holds Financials and
    // has not downloaded it gets a nudge. Admins are not nagged.
    const finance = users.filter((u) => isFinance(u) && u.isGhost !== true);
    if (finance.length) {
      const reps = await db.collection(REPORTS).where('kind', '==', 'period').get();
      for (const d of reps.docs) {
        const rep = d.data();
        const days = Math.floor((Date.now() - (rep.generatedAt ?? 0)) / 86400000);
        if (days < 3 || days > 30 || days % 3 !== 0) continue;
        const waiting = finance.filter((u) => !(rep.downloadedByUids ?? []).includes(u.uid));
        if (!waiting.length) continue;
        const name = (rep.label ?? d.id).split(' (')[0];
        await notifyPeople(waiting, name + ' report is waiting', 'The spreadsheet and receipt photos are ready to download on the Expenses page.', {
          speed: ACTION,
          path: '/expenses',
          topic: 'expenses',
          button: 'Download the report',
          why: 'You got this because you are finance and have not downloaded this report yet.',
          throttleKey: 'report-waiting-' + d.id + '-' + today,
        });
        console.log('Reminded ' + waiting.length + ' about ' + d.id + '.');
      }
    }

    // The calendar has to be loaded before it runs out, or receipts stop
    // being accepted. Warn finance and admins 45 days ahead, then weekly.
    const last = periods[periods.length - 1];
    if (last) {
      const daysLeft = Math.round((Date.parse(last.endKey) - Date.parse(today)) / 86400000);
      if (daysLeft <= 45 && (daysLeft === 45 || day === 1)) {
        const people = users.filter((u) => u.role === 'admin' || isFinance(u));
        await notifyPeople(
          people,
          'The fiscal calendar ends in ' + daysLeft + ' days',
          'The last period loaded in the Hub is ' + last.label + ', ending ' + last.endKey + '. Load the next year before then or receipts cannot be submitted.',
          { speed: ACTION, path: '/expenses', topic: 'expenses', why: 'You got this because you are an admin or finance.', throttleKey: 'calendar-ending-' + today }
        );
      }
    } else {
      console.error('No fiscal periods loaded.');
    }
  }
);


// Admins: send the "period has ended, receipts due Sunday" reminder now, for
// the period whose catch-up week is open (29 Dec 2026: Period 12's went
// missing while the daily job was running out of memory). Once per period.
exports.expenseCatchUpNow = onCall({ secrets: ['RESEND_API_KEY'], timeoutSeconds: 300, memory: '512MiB' }, async (request) => {
  const me = await requireLive(request);
  if (me.role !== 'admin') throw new HttpsError('permission-denied', 'Admins only.');
  const { notifyPeople, ACTION } = require('./notify');
  const { previousOpen } = require('./fiscal');
  const db = admin.firestore();
  const today = centralDateKey(new Date());
  const p = previousOpen(await loadPeriods(db), today);
  if (!p) throw new HttpsError('failed-precondition', 'No period is in its catch-up week right now.');
  const users = (await db.collection('users').where('active', '==', true).get()).docs.map((d) => ({ uid: d.id, ...d.data() }));
  const people = users.filter(canSubmitExpenses);
  const day = new Date(p.windowEndKey + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });
  const name = p.label.split(' · ')[0];
  const r = await notifyPeople(people, name + ' has ended · receipts due ' + day.split(',')[0],
    'Still have receipts from ' + periodRange(p) + '? Add them by end of day ' + day + ' and choose ' + name + ' when the Hub asks which period. Then its report goes to finance.', {
      speed: ACTION, path: '/expenses', topic: 'expenses', button: 'Add a receipt',
      why: 'You got this because you can submit expenses.', throttleKey: 'period-ended-' + p.id,
    });
  return { ok: true, period: p.label, sent: r.sent ?? people.length };
});
