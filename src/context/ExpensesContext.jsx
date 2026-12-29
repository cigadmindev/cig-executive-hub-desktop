import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { recordDid } from './NotificationsContext';
import { collection, onSnapshot, query, where, orderBy, doc, setDoc, updateDoc } from 'firebase/firestore';
import { ref as storageRef, uploadBytes } from 'firebase/storage';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db, storage } from '../firebaseConfig';
import { useAuth } from './AuthContext';

// Receipts are filed under Sam's accounts (9 Oct 2026) - the expenseAccounts
// collection, which Finance looks after in the Hub. Receipts filed before
// then keep their old category label until they are given an account.
//
// Executives don't see account numbers: they pick one of Mark's six (10 Oct
// 2026) and the server files it under Sam's account for it
// (functions/expenseAccounts.js holds the mapping). Same keys and labels here.
export const EXEC_CATEGORIES = [
  ['airfare', 'Airfare'],
  ['autoRental', 'Auto rental & related'],
  ['hotel', 'Hotel'],
  ['meals', 'Meals / Entertainment'],
  ['officeSupplies', 'Office / Other supplies'],
  ['misc', 'Miscellaneous'],
];

// Who files from a restaurant or Catering & Events. They keep Sam's full
// account list; everyone else gets Mark's six. Matches the server.
const STORE_JOBS = ['General Manager', 'Assistant Manager', 'Kitchen Manager', 'Executive Chef', 'Sous Chef', 'Catering & Events'];
export const isStoreLevel = (user) => STORE_JOBS.includes(user?.job);

const ExpensesContext = createContext(undefined);
const COLLECTION = 'expenseReceipts';
const REPORTS = 'expenseReports';

export function ExpensesProvider({ children }) {
  const [receipts, setReceipts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [reports, setReports] = useState([]);
  const { user } = useAuth();

  const seesAll = user?.role === 'admin' || user?.job === 'Financials';
  // Investors read every receipt too (5 Dec 2026), and nothing else of
  // Finance's - not the reports or the default entities.
  const readsAll = seesAll || user?.job === 'Investor';
  // The COO also sees the restaurants' and Catering & Events' receipts -
  // never another executive's (10 Oct 2026).
  const seesStores = !seesAll && user?.job === 'COO';

  useEffect(() => {
    if (!user) {
      setReceipts([]);
      setLoading(false);
      return;
    }

    // Separate queries rather than fetching everything and filtering in the
    // app: the Firestore rules refuse to return receipts you may not see, so
    // an unfiltered listener would simply fail for most accounts. The COO
    // has two - his own, and the store receipts - merged here.
    const base = collection(db, COLLECTION);
    const queries = readsAll
      ? [query(base, orderBy('dateSpent', 'desc'))]
      : [
          query(base, where('submittedByUid', '==', user.uid), orderBy('dateSpent', 'desc')),
          ...(seesStores ? [query(base, where('submitterLevel', '==', 'store'))] : []),
        ];
    const parts = queries.map(() => null);
    const publish = () => {
      if (parts.some((p) => p === null)) return;
      const byId = new Map();
      parts.flat().forEach((r) => byId.set(r.id, r));
      setReceipts([...byId.values()].sort((a, b) => (b.dateSpent ?? '').localeCompare(a.dateSpent ?? '')));
      setLoading(false);
    };

    const unsubs = queries.map((q, i) => onSnapshot(
      q,
      (snapshot) => {
        parts[i] = (
          snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              submittedByUid: data.submittedByUid,
              submittedByName: data.submittedByName ?? 'Unknown',
              amountCents: data.amountCents ?? 0,
              categoryKey: data.categoryKey ?? null,
              categoryLabel: data.categoryLabel ?? null,
              accountCode: data.accountCode ?? null,
              accountName: data.accountName ?? null,
              accountHeading: data.accountHeading ?? null,
              execCategory: data.execCategory ?? null,
              execCategoryLabel: data.execCategoryLabel ?? null,
              submitterLevel: data.submitterLevel ?? null,
              locationId: data.locationId ?? null,
              locationStage: data.locationStage ?? null,
              // A cost added on a catering order or private event.
              cateringLabel: data.cateringLabel ?? null,
              recodes: data.recodes ?? [],
              editHistory: data.editHistory ?? [],
              where: data.where ?? '',
              reason: data.reason ?? '',
              dateSpent: data.dateSpent ?? '',
              submittedAt: data.submittedAt ?? 0,
              submittedDateKey: data.submittedDateKey ?? '',
              editableUntil: data.editableUntil ?? 0,
              storagePath: data.storagePath ?? '',
              imageDeletedAt: data.imageDeletedAt ?? null,
              voided: data.voided === true,
              voidedBy: data.voidedBy ?? null,
              voidedReason: data.voidedReason ?? null,
              voidedAt: data.voidedAt ?? null,
              chargeToId: data.chargeToId ?? null,
              chargeToName: data.chargeToName ?? 'Corporate',
              // The fiscal period, set by the server. Finance can move it.
              periodId: data.periodId ?? null,
              periodLabel: data.periodLabel ?? null,
              movedByName: data.movedByName ?? null,
              previousPeriodLabel: data.previousPeriodLabel ?? null,
            };
          })
        );
        publish();
      },
      // Clears the spinner and says why. Stopping the spinner without
      // logging is the silent-failure pattern this pass is removing.
      (err) => {
        console.error('[Expenses listener] ' + err.code + ': ' + err.message);
        parts[i] = [];
        publish();
      }
    ));

    return () => unsubs.forEach((u) => u());
  }, [user?.uid, readsAll, seesStores]);


  // Daily reports. Only finance and admins can read the collection at all -
  // the rules reject anyone else - so the listener does not mount for them.
  useEffect(() => {
    if (!user || !seesAll) {
      setReports([]);
      return undefined;
    }
    const q = query(collection(db, REPORTS), orderBy('dateKey', 'desc'));
    return onSnapshot(
      q,
      (snapshot) => {
        setReports(
          snapshot.docs.map((d) => {
            const data = d.data();
            return {
              dateKey: d.id,
              label: data.label ?? d.id,
              // 'monthly' or 'daily'. Without it the page cannot tell them
              // apart, and the month never gets its own block.
              kind: data.kind ?? (d.id.endsWith('-monthly') ? 'monthly' : 'daily'),
              // A monthly report carries that month's receipt photos as a zip.
              // Null on dailies, and on months that had none.
              archivePath: data.archivePath ?? null,
              // Receipts dated into this month that arrived after it closed.
              lateReceiptIds: data.lateReceiptIds ?? [],
              // Receipts finance moved into or out of this period after it was built.
              changedReceiptIds: data.changedReceiptIds ?? [],
              staleSince: data.staleSince ?? null,
              regeneratedAt: data.regeneratedAt ?? null,
              receiptCount: data.receiptCount ?? 0,
              totalCents: data.totalCents ?? 0,
              // Collection is per person now: the report used to be deleted when
              // anyone downloaded it, which took it away from everyone else.
              downloadedByUids: data.downloadedByUids ?? [],
              downloadedByNames: data.downloadedByNames ?? [],
              downloadedBy: data.downloadedBy ?? null,
            };
          })
        );
      },
      (err) => console.error('[ExpenseReports listener] ' + err.code + ': ' + err.message)
    );
  }, [user?.uid, seesAll]);

  // Sam's accounts, in his order. Read by everyone who files receipts.
  const [accounts, setAccounts] = useState([]);
  useEffect(() => {
    if (!user) {
      setAccounts([]);
      return undefined;
    }
    return onSnapshot(
      collection(db, 'expenseAccounts'),
      (snap) =>
        setAccounts(
          snap.docs
            .map((d) => ({ code: d.id, ...d.data() }))
            .sort((a, b) => (a.headingOrder ?? 99) - (b.headingOrder ?? 99) || (a.order ?? 999) - (b.order ?? 999) || a.code.localeCompare(b.code))
        ),
      (err) => console.error('[ExpenseAccounts listener] ' + err.code + ': ' + err.message)
    );
  }, [user?.uid]);

  // Sam's entity numbers (12 Oct 2026), each tied to a Hub location
  // ('corporate' for 100), and the default each person's receipts start on.
  const [entities, setEntities] = useState([]);
  const [myDefaultEntity, setMyDefaultEntity] = useState(null);
  const [defaults, setDefaults] = useState({});
  useEffect(() => {
    if (!user) {
      setEntities([]);
      return undefined;
    }
    return onSnapshot(
      collection(db, 'expenseEntities'),
      (snap) => setEntities(snap.docs.map((d) => ({ code: d.id, ...d.data() })).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))),
      (err) => console.error('[ExpenseEntities listener] ' + err.code + ': ' + err.message)
    );
  }, [user?.uid]);
  useEffect(() => {
    if (!user) {
      setMyDefaultEntity(null);
      return undefined;
    }
    return onSnapshot(
      doc(db, 'expenseDefaults', user.uid),
      (snap) => setMyDefaultEntity(snap.exists() ? snap.data().entityCode ?? null : null),
      (err) => console.error('[ExpenseDefault listener] ' + err.code + ': ' + err.message)
    );
  }, [user?.uid]);
  useEffect(() => {
    if (!user || !seesAll) {
      setDefaults({});
      return undefined;
    }
    return onSnapshot(
      collection(db, 'expenseDefaults'),
      (snap) => setDefaults(Object.fromEntries(snap.docs.map((d) => [d.id, d.data().entityCode ?? null]))),
      (err) => console.error('[ExpenseDefaults listener] ' + err.code + ': ' + err.message)
    );
  }, [user?.uid, seesAll]);

  const addEntity = async ({ code, name, locationId }) => {
    const c = String(code).trim();
    if (!/^[0-9]{2,6}$/.test(c)) throw new Error('Use the entity number from the books, e.g. 204.');
    if (entities.some((e) => e.code === c)) throw new Error('Entity ' + c + ' is already on the list.');
    if (!locationId) throw new Error('Choose which Hub location it is.');
    if (entities.some((e) => e.locationId === locationId && !e.retired)) throw new Error('That location already has an entity number.');
    await setDoc(doc(db, 'expenseEntities', c), {
      code: c,
      name: String(name).trim(),
      locationId,
      order: Number(c),
      retired: false,
      addedByName: user?.name ?? null,
      addedAt: Date.now(),
    });
  };
  const setDefaultEntity = (uid, entityCode) =>
    setDoc(doc(db, 'expenseDefaults', uid), { entityCode, setByName: user?.name ?? null, setAt: Date.now() });

  // The fiscal calendar - a few dozen small documents, read by everyone so
  // the form can say which period a receipt will go into.
  const [periods, setPeriods] = useState([]);
  useEffect(() => {
    if (!user) {
      setPeriods([]);
      return undefined;
    }
    return onSnapshot(
      collection(db, 'fiscalPeriods'),
      (snap) =>
        setPeriods(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            // Seven-day catch-up week after each period (29 Dec 2026), the
            // same as functions/fiscal.js.
            .map((p) => ({ ...p, windowEndKey: addDayKey(p.endKey, 7) }))
            .sort((a, b) => a.startKey.localeCompare(b.startKey))
        ),
      (err) => console.error('[FiscalPeriods listener] ' + err.code + ': ' + err.message)
    );
  }, [user?.uid]);

  // Two calls rather than one: the URL is issued first, and only once the
  // browser has the file do we mark it collected and delete it. A failed
  // download must not lose the report.
  // which: 'csv' by default, or 'photos' for the monthly receipt archive.
  const downloadReport = async (dateKey, which = 'csv') => {
    const fns = getFunctions(undefined, 'us-central1');
    const res = await httpsCallable(fns, 'getExpenseReportUrl')({ dateKey, which });
    const { url, label } = res.data;

    const file = await fetch(url);
    if (!file.ok) throw new Error('The report could not be downloaded.');
    const blob = await file.blob();

    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    // The server names the file: old reports are .csv, new ones .xlsx.
    a.download = res.data.fileName ?? (which === 'photos' ? 'receipts-' + dateKey + '.zip' : 'expenses-' + dateKey + '.xlsx');
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);

    if (which !== 'photos') {
      await httpsCallable(fns, 'confirmExpenseReportDownloaded')({ dateKey });
    }
  };

  // Rebuilds a closed month from the receipts as they stand now. Admins only.
  const rebuildPeriod = async (periodId) => {
    const fns = getFunctions(undefined, 'us-central1');
    const res = await httpsCallable(fns, 'rebuildPeriodReport', { timeout: 540000 })({ periodId });
    return res.data;
  };

  // Finance and admins - enforced by the function.
  const movePeriod = async (receiptId, periodId) => {
    const fns = getFunctions(undefined, 'us-central1');
    const res = await httpsCallable(fns, 'moveReceiptPeriod')({ receiptId, periodId });
    return res.data;
  };

  // Uncollected by you specifically. Someone else downloading it does not
  // clear your dot, and yours does not clear theirs.
  // Period reports only - the old dailies are history and age out on their own.
  const hasUncollectedReport = () =>
    reports.some((r) => r.kind === 'period' && !(r.downloadedByUids ?? []).includes(user?.uid));

  // Upload first, then record. The Storage rules already restrict a person to
  // their own folder, and the Cloud Function verifies the file exists before
  // writing anything — so a record can never point at a missing image.
  //
  // Takes a File straight from an <input type="file">, which uploadBytes
  // accepts as-is. The mobile version has to fetch its local URI into a blob
  // first; same destination, different starting point.
  const submitReceipt = async ({ file, amountCents, execCategory, accountCode, locationId, where: whereText, reason, periodId }) => {
    recordDid('You submitted a receipt', 'Submitted from the Hub', '/expenses');
    if (!user) throw new Error('You must be signed in.');

    // Named here rather than by the server: the upload has to happen before
    // the record exists, so there is no document id to use yet.
    const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${file.name}`;
    const path = `receipts/${user.uid}/${fileName}`;
    await uploadBytes(storageRef(storage, path), file);

    // The server dates it today, stamps editableUntil from its own clock and
    // validates every field. Writing the record here would let a device
    // decide its own date and deadline.
    const fn = httpsCallable(getFunctions(undefined, 'us-central1'), 'submitExpenseReceipt');
    const res = await fn({
      amountCents,
      execCategory: execCategory ?? null,
      accountCode: accountCode ?? null,
      locationId: locationId ?? null,
      where: whereText,
      reason,
      storagePath: path,
      periodId: periodId ?? null,
    });
    return res.data;
  };

  // Every change goes through the server, which checks who is asking and
  // keeps a record of it (9 Oct 2026).
  const call = async (name, data) => (await httpsCallable(getFunctions(undefined, 'us-central1'), name)(data)).data;
  const editReceipt = (receiptId, fields) => call('editExpenseReceipt', { receiptId, ...fields });
  const recodeReceipt = (receiptId, accountCode) => call('recodeExpenseReceipt', { receiptId, accountCode });

  // Finance and admins look after the account list. An account is never
  // deleted - retired, so old receipts and reports keep their name.
  const addAccount = async ({ code, name, heading }) => {
    const c = String(code).trim();
    if (!/^[0-9][0-9A-Za-z-]{1,15}$/.test(c)) throw new Error('Use the account number from the books, e.g. 7260.');
    if (accounts.some((a) => a.code === c)) throw new Error('Account ' + c + ' is already on the list.');
    const sameHeading = accounts.filter((a) => a.heading === heading);
    await setDoc(doc(db, 'expenseAccounts', c), {
      code: c,
      name: String(name).trim(),
      heading,
      headingOrder: sameHeading[0]?.headingOrder ?? 99,
      order: Math.max(0, ...accounts.map((a) => a.order ?? 0)) + 1,
      retired: false,
      addedByName: user?.name ?? null,
      addedAt: Date.now(),
    });
  };
  const setAccountRetired = (code, retired) =>
    updateDoc(doc(db, 'expenseAccounts', code), retired ? { retired: true, retiredByName: user?.name ?? null, retiredAt: Date.now() } : { retired: false });

  // Rename an account (Dec 2026). The number stays; receipts already filed
  // under it show the new name.
  const renameAccount = (code, name) => {
    const n = String(name).trim();
    if (!n) throw new Error('Give it a name.');
    return updateDoc(doc(db, 'expenseAccounts', code), { name: n, editedByName: user?.name ?? null, editedAt: Date.now() });
  };
  // A new number for an account (Dec 2026). The number is how the books know
  // it, so the old one is kept, retired, on every receipt already filed
  // under it; the new one takes its place for new receipts.
  const renumberAccount = async (oldCode, newCode) => {
    const c = String(newCode).trim();
    const old = accounts.find((a) => a.code === oldCode);
    if (!old) throw new Error('That account is no longer on the list.');
    if (!/^[0-9][0-9A-Za-z-]{1,15}$/.test(c)) throw new Error('Use the account number from the books, e.g. 7260.');
    if (accounts.some((a) => a.code === c)) throw new Error('Account ' + c + ' is already on the list.');
    await setDoc(doc(db, 'expenseAccounts', c), {
      code: c, name: old.name, heading: old.heading, headingOrder: old.headingOrder ?? 99, order: old.order ?? 0,
      retired: false, replaces: oldCode, addedByName: user?.name ?? null, addedAt: Date.now(),
    });
    await updateDoc(doc(db, 'expenseAccounts', oldCode), { retired: true, replacedBy: c, retiredByName: user?.name ?? null, retiredAt: Date.now() });
  };

  // Entities (Dec 2026, Blutos → Cajun Depot): rename, move to another
  // location, close, reopen and renumber. Never deleted: receipts keep the
  // number they were filed with.
  const editEntity = (code, fields) => {
    const out = {};
    if (fields.name !== undefined) { if (!String(fields.name).trim()) throw new Error('Give it a name.'); out.name = String(fields.name).trim(); }
    if (fields.locationId !== undefined) {
      if (entities.some((e) => e.code !== code && e.locationId === fields.locationId && !e.retired)) throw new Error('That location already has an entity number. Close that one first.');
      out.locationId = fields.locationId;
    }
    return updateDoc(doc(db, 'expenseEntities', code), { ...out, editedByName: user?.name ?? null, editedAt: Date.now() });
  };
  const setEntityRetired = (code, retired) => {
    const e = entities.find((x) => x.code === code);
    if (!retired && entities.some((x) => x.code !== code && x.locationId === e?.locationId && !x.retired)) throw new Error('That location already has an open entity number.');
    return updateDoc(doc(db, 'expenseEntities', code), retired ? { retired: true, retiredByName: user?.name ?? null, retiredAt: Date.now() } : { retired: false });
  };
  // A new number: the new entity takes over the location, and everyone whose
  // default was the old number moves to the new one.
  const renumberEntity = async (oldCode, newCode) => {
    const c = String(newCode).trim();
    const old = entities.find((e) => e.code === oldCode);
    if (!old) throw new Error('That entity is no longer on the list.');
    if (!/^[0-9]{2,6}$/.test(c)) throw new Error('Use the entity number from the books, e.g. 204.');
    if (entities.some((e) => e.code === c)) throw new Error('Entity ' + c + ' is already on the list.');
    await updateDoc(doc(db, 'expenseEntities', oldCode), { retired: true, replacedBy: c, retiredByName: user?.name ?? null, retiredAt: Date.now() });
    await setDoc(doc(db, 'expenseEntities', c), {
      code: c, name: old.name, locationId: old.locationId, order: Number(c), retired: false, replaces: oldCode,
      addedByName: user?.name ?? null, addedAt: Date.now(),
    });
    for (const [uid, ec] of Object.entries(defaults ?? {})) {
      if (ec === oldCode) await setDoc(doc(db, 'expenseDefaults', uid), { entityCode: c, setByName: user?.name ?? null, setAt: Date.now() });
    }
  };

  // Storage denies reads to every client, so this is the only way to see a
  // receipt image. Batched: a page of receipts should not be a round trip each.
  const getImageUrls = async (ids) => {
    if (ids.length === 0) return {};
    const fn = httpsCallable(getFunctions(undefined, 'us-central1'), 'getReceiptUrls');
    const res = await fn({ ids });
    return res.data?.urls ?? {};
  };

  // Your own, until the period's report is made; Finance and admins any time.
  const voidReceipt = (receiptId, reason) => call('voidExpenseReceipt', { receiptId, reason });

  // Your own receipt can be changed until its period's report is made - the
  // Saturday after the catch-up week ends. The server makes the real check;
  // this only decides whether to offer the buttons.
  const isEditable = (r) => {
    if (r.voided || r.submittedByUid !== user?.uid) return false;
    const p = periods.find((x) => x.id === r.periodId);
    return !p || centralDateKey(new Date()) <= p.windowEndKey;
  };

  const value = useMemo(
    () => ({
      receipts,
      reports,
      seesAll,
      seesStores,
      readsAll,
      loading,
      submitReceipt,
      editReceipt,
      recodeReceipt,
      getImageUrls,
      voidReceipt,
      isEditable,
      accounts,
      addAccount,
      setAccountRetired,
      renameAccount,
      renumberAccount,
      editEntity,
      setEntityRetired,
      renumberEntity,
      entities,
      myDefaultEntity,
      defaults,
      addEntity,
      setDefaultEntity,
      downloadReport,
      rebuildPeriod,
      movePeriod,
      periods,
      hasUncollectedReport,
    }),
    [receipts, reports, periods, accounts, entities, myDefaultEntity, defaults, seesAll, seesStores, readsAll, loading, user?.uid]
  );

  return <ExpensesContext.Provider value={value}>{children}</ExpensesContext.Provider>;
}

export function useExpenses() {
  const ctx = useContext(ExpensesContext);
  if (!ctx) throw new Error('useExpenses must be used within an ExpensesProvider');
  return ctx;
}

/** Cents to a displayed amount: 21477 becomes "214.77". */
export function formatAmount(cents) {
  return (cents / 100).toFixed(2);
}

/** A typed amount to cents: "214.77" becomes 21477. Null if it isn't a number. */
export function parseAmount(text) {
  const cleaned = String(text).replace(/[^0-9.]/g, '');
  if (!cleaned) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0) return null;
  // Rounding rather than truncating: 0.1 + 0.2 arithmetic means 214.77 can
  // arrive as 21476.999999, and a receipt should not lose a cent to that.
  return Math.round(value * 100);
}

/** YYYY-MM-DD in Central, matching what the server stores. */
export function centralDateKey(d) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}



// The same rule the server applies (functions/fiscal.js), used only to tell
// the person in advance where their receipt will go. The server decides.
function addDayKey(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12) + n * 86400000).toISOString().slice(0, 10);
}
// The period that just ended, while its catch-up week is open (29 Dec 2026).
export function previousOpenPeriod(periods, todayKey) {
  return periods.find((p) => p.endKey < todayKey && todayKey <= p.windowEndKey) ?? null;
}

export function previewPeriod(periods, dateSpent, todayKey) {
  const find = (k) => periods.find((p) => p.startKey <= k && k <= p.endKey) ?? null;
  const current = find(todayKey);
  if (!current) return null;
  const spent = find(dateSpent);
  if (spent && spent.id !== current.id && todayKey <= spent.windowEndKey) return spent;
  return current;
}

// "Sep 28 – Oct 25"
export function periodRange(p) {
  const fmt = (k) => {
    const [y, m, d] = k.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  };
  return p ? fmt(p.startKey) + ' – ' + fmt(p.endKey) : '';
}
