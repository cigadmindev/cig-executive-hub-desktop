import { archivedBrands } from '../data/hubConfig';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import RequestPage, { Pill, detailStyles as d } from '../components/RequestPage';
import { useIsNarrow } from '../hooks/useIsNarrow';
import { useTight } from '../hooks/usePageWidth';
import { useAuth } from '../context/AuthContext';
import { useCustomLocations } from '../context/CustomLocationsContext';
import { brands } from '../data/mockData';
import {
  useExpenses,
  EXEC_CATEGORIES,
  isStoreLevel,
  formatAmount,
  parseAmount,
  centralDateKey,
  previewPeriod,
  previousOpenPeriod,
  periodRange,
} from '../context/ExpensesContext';
import { useDialog } from '../hooks/useDialog';
import Icon from '../components/Icon';
import { modalBackdrop, modalSurface } from '../theme/modal';
import { plainError } from '../lib/errors';
import { fmtDayKey, fmtDayTime } from '../lib/dates';

// Expenses (redesign approved 9 Oct 2026, round 2 on 10 Oct). Receipts for
// things already paid for, filed under Sam's accounts, sorted by location
// (Corporate unless one is picked), and sent to Finance in each period's
// report. Built on the shared request-page layout: a list on the left, the
// selected receipt on the right, the same as every other request page.
//
// Who sees what: you, your own receipts. Executives pick one of Mark's six
// and never see an account number; store managers and Catering & Events
// pick from Sam's list. The COO also sees every store receipt, never an
// executive's. Finance and admins see everything, with the account, and
// whether the location was opening or operating.

const NOT_CODED = 'Not coded yet';
const money = (cents) => '$' + Number((cents ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function ExpensesScreen() {
  const { dialogNode, confirm, notify } = useDialog();
  const { user, users, hasBrandAccess } = useAuth();
  // Half-screen windows use the tidy phone layout too (Nov 2026).
  const isNarrow = useTight(900);
  const { getByBrand } = useCustomLocations();
  const {
    receipts, reports, seesAll, seesStores, readsAll, loading, periods, accounts,
    submitReceipt, editReceipt, recodeReceipt, voidReceipt, isEditable, getImageUrls,
    downloadReport, rebuildPeriod, movePeriod, addAccount, setAccountRetired,
    entities, myDefaultEntity, defaults, addEntity, setDefaultEntity,
    renameAccount, renumberAccount, editEntity, setEntityRetired, renumberEntity,
  } = useExpenses();

  const isAdmin = user?.role === 'admin';
  const isFinance = user?.job === 'Financials';
  const today = centralDateKey(new Date());
  const currentPeriod = previewPeriod(periods, today, today);
  const lastPeriod = currentPeriod ? [...periods].reverse().find((p) => p.endKey < currentPeriod.startKey) ?? null : null;
  const storeUser = isStoreLevel(user);
  // Sees other people's receipts: Finance and admins all; the COO the stores'.
  // Investors all of them, to read (5 Dec 2026) - none of Finance's tools.
  const readsOnly = readsAll && !seesAll;
  const seesOthers = seesAll || seesStores || readsOnly;

  // Every location in the Hub, open or opening, after Corporate.
  const locations = useMemo(
    () =>
      brands.filter((b) => !b.execOnly || hasBrandAccess(user, b.id)).flatMap((b) =>
        [...(b.locations ?? []), ...getByBrand(b.id)].map((l) => ({ id: l.id, label: b.name + ' · ' + l.name }))
      ),
    [getByBrand, user?.uid]
  );

  // ---------------------------------------------------------------- list
  const [filter, setFilter] = useState('current');
  const [person, setPerson] = useState('all');
  const [place, setPlace] = useState('all');
  const [selectedId, setSelectedId] = useState(null);

  const mine = seesOthers ? receipts : receipts.filter((r) => r.submittedByUid === user?.uid);
  const isMine = (r) => r.submittedByUid === user?.uid;
  const inPeriod = (p) => (r) => p && r.periodId === p.id;
  const filters = seesAll
    ? [
        ['current', currentPeriod ? currentPeriod.label : 'This period', (r) => inPeriod(currentPeriod)(r) && !r.voided],
        ['uncoded', NOT_CODED, (r) => !r.accountCode && !r.voided],
        ['last', lastPeriod ? lastPeriod.label : 'Last period', (r) => inPeriod(lastPeriod)(r) && !r.voided],
        ['voided', 'Voided', (r) => r.voided],
        ['all', 'All', () => true],
      ]
    : seesStores || readsOnly
    ? [
        ['current', 'This period', (r) => inPeriod(currentPeriod)(r) && !r.voided],
        ['last', 'Last period', (r) => inPeriod(lastPeriod)(r) && !r.voided],
        ['mine', 'Mine', isMine],
        ['all', 'All', () => true],
      ]
    : [
        ['current', 'This period', inPeriod(currentPeriod)],
        ['last', 'Last period', inPeriod(lastPeriod)],
        ['all', 'All mine', () => true],
      ];
  const byPerson = (r) => person === 'all' || r.submittedByUid === person;
  const byPlace = (r) => place === 'all' || (place === 'corporate' ? !r.locationId && (r.chargeToName ?? 'Corporate') === 'Corporate' : r.locationId === place);
  const active = filters.find((f) => f[0] === filter) ?? filters[0];
  const rows = mine
    .filter(active[2])
    .filter(byPerson)
    .filter(byPlace)
    .sort((a, b) => (b.dateSpent ?? '').localeCompare(a.dateSpent ?? '') || (b.submittedAt ?? 0) - (a.submittedAt ?? 0));
  const selected = rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;
  const people = [...new Map(receipts.map((r) => [r.submittedByUid, r.submittedByName])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));

  // Signed photo links for what is on screen; they expire, so not stored.
  const [urls, setUrls] = useState({});
  const idKey = rows.slice(0, 100).map((r) => r.id).join(',');
  useEffect(() => {
    const ids = rows.slice(0, 100).filter((r) => !r.imageDeletedAt).map((r) => r.id);
    if (ids.length === 0) return undefined;
    let cancelled = false;
    getImageUrls(ids)
      .then((map) => !cancelled && setUrls((prev) => ({ ...prev, ...map })))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [idKey]);

  const accountLabel = (r) => (r.accountCode ? r.accountCode + ' · ' + r.accountName : null);
  // What a receipt was for, as this person should see it. Finance and store
  // managers get Sam's account; an executive gets the one of Mark's six they
  // chose - no account numbers (Mark, 10 Oct); the COO the account's name.
  const forLabel = (r) =>
    seesAll || (storeUser && isMine(r)) ? accountLabel(r) : r.execCategoryLabel ?? r.accountName ?? null;
  const stagePill = (r) =>
    r.locationStage === 'opening' ? <Pill tone="amber">Opening</Pill> : r.locationStage === 'operating' ? <Pill tone="grey">Operating</Pill> : null;
  const statusCell = (r) =>
    r.voided ? <Pill tone="red">Voided</Pill> : !r.accountCode ? (
      <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <Pill tone="amber">{NOT_CODED}</Pill>
        {r.categoryLabel ? <span style={styles.muted}>was "{r.categoryLabel}"</span> : null}
      </span>
    ) : (
      <span style={{ fontWeight: 700 }}>{forLabel(r)}</span>
    );
  const columns = [
    { key: 'date', label: 'Date', render: (r) => <span style={styles.nowrap}>{fmtDayKey(r.dateSpent)}</span> },
    ...(seesOthers ? [{ key: 'who', label: 'Who', render: (r) => r.submittedByName }] : []),
    { key: 'account', label: seesAll || storeUser ? 'Account' : 'For', render: statusCell },
    ...(seesOthers ? [] : [{ key: 'where', label: 'Where', render: (r) => <span style={styles.muted}>{r.where}</span> }]),
    {
      key: 'loc',
      label: 'Location',
      render: (r) => (
        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={styles.muted}>{r.chargeToName ?? 'Corporate'}</span>
          {seesAll ? stagePill(r) : null}
        </span>
      ),
    },
    {
      key: 'amount',
      label: 'Amount',
      render: (r) => <span style={{ fontWeight: 700, ...(r.voided ? { textDecoration: 'line-through', color: 'var(--text-tertiary)' } : {}) }}>{money(r.amountCents)}</span>,
    },
  ];

  // ---------------------------------------------------------------- forms
  const [form, setForm] = useState(null); // { mode: 'add' | 'edit', receipt? }
  const [voiding, setVoiding] = useState(null);
  const [moving, setMoving] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [managing, setManaging] = useState(false);
  const [managingEntities, setManagingEntities] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (fn, ok, failTitle) => {
    setBusy(true);
    try {
      const res = await fn();
      if (ok) ok(res);
    } catch (err) {
      notify(failTitle ?? 'Nothing was changed', plainError(err, 'Try again.'));
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------- top of page
  const myCurrent = receipts.filter((r) => r.submittedByUid === user?.uid && currentPeriod && r.periodId === currentPeriod.id && !r.voided);
  const allCurrent = receipts.filter((r) => currentPeriod && r.periodId === currentPeriod.id && !r.voided);
  // The COO's cards count the store receipts only, not his own.
  const storeCurrent = allCurrent.filter((r) => r.submitterLevel === 'store');
  const topPlace = Object.entries(
    storeCurrent.reduce((o, r) => ({ ...o, [r.chargeToName ?? 'Corporate']: (o[r.chargeToName ?? 'Corporate'] ?? 0) + (r.amountCents ?? 0) }), {})
  ).sort((a, b) => b[1] - a[1])[0] ?? null;
  const uncodedCount = receipts.filter((r) => !r.accountCode && !r.voided).length;
  const sum = (list) => list.reduce((n, r) => n + (r.amountCents ?? 0), 0);

  const periodReports = reports.filter((r) => r.kind === 'period').sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  const latest = periodReports[0] ?? null;
  // Every report in one list, newest first (14 Dec 2026): Sam collects them
  // all from one place. A period that has ended with no report yet is listed
  // too, with Build now - so a missed Saturday never means waiting a week.
  const builtIds = new Set(reports.map((r) => r.periodId ?? r.dateKey));
  const unbuilt = periods
    .filter((p) => p.windowEndKey < today && !builtIds.has(p.id) && p.startKey >= '2026-09-28')
    .map((p) => ({ dateKey: p.id, periodId: p.id, label: p.label + ' (' + periodRange(p) + ')', kind: 'period', missing: true }));
  const older = [...reports.filter((r) => r.kind === 'period' || r.kind === 'monthly'), ...unbuilt]
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  const [pastOpen, setPastOpen] = useState(false);
  const [rebuilding, setRebuilding] = useState(null);

  const download = (key, which) =>
    run(() => downloadReport(key, which), null, 'Could not download');
  const rebuild = (r) =>
    confirm({
      title: r.missing ? `Build ${r.label.split(' (')[0]} now?` : `Rebuild ${r.label}?`,
      body: r.missing
        ? 'The spreadsheet and photos are made from every receipt in that period, and appear here to download.'
        : 'The spreadsheet and photos are made again from every receipt in that period as it is now, including accounts Finance has given and receipts moved in or out.',
      confirmLabel: r.missing ? 'Build now' : 'Rebuild',
      onConfirm: async () => {
        setRebuilding(r.dateKey);
        try {
          const res = await rebuildPeriod(r.periodId ?? r.dateKey);
          notify(r.missing ? 'Built' : 'Rebuilt', `${r.label.split(' (')[0]}: ${res.receipts} receipts, $${formatAmount(res.totalCents)}.`);
        } catch (err) {
          notify('Could not rebuild', plainError(err, 'Try again.'));
        } finally {
          setRebuilding(null);
        }
      },
    });

  // On a phone (15 Oct 2026): the summary cards two across with the report
  // card full width, the two filters side by side, and Finance's buttons on
  // their own row - instead of three tall cards and a jumble of controls.
  const cardsStyle = isNarrow ? { ...styles.cards, gridTemplateColumns: '1fr 1fr', gap: 10 } : styles.cards;
  const cardStyle = isNarrow ? { ...styles.card, padding: '12px 14px' } : styles.card;
  const wide = isNarrow ? { gridColumn: '1 / -1' } : {};
  const bigStyle = isNarrow ? { ...styles.big, fontSize: 16 } : styles.big;
  const top = (
    <>
      {!currentPeriod && periods.length > 0 ? (
        <div style={styles.warn}>Today is outside the fiscal calendar loaded in the Hub, so receipts can't be filed yet. Finance needs to load the next year.</div>
      ) : null}
      {seesStores ? (
        <div style={cardsStyle}>
          <div style={cardStyle}>
            <p style={styles.kicker}>{currentPeriod ? currentPeriod.label + ' so far · stores' : 'This period · stores'}</p>
            <p style={bigStyle}>{money(sum(storeCurrent))}</p>
            <p style={styles.small}>{storeCurrent.length} receipt{storeCurrent.length === 1 ? '' : 's'}{currentPeriod ? ' · ' + periodRange(currentPeriod) : ''}</p>
          </div>
          <div style={cardStyle}>
            <p style={styles.kicker}>Biggest location</p>
            <p style={bigStyle}>{topPlace ? topPlace[0] : '—'}</p>
            <p style={styles.small}>{topPlace ? money(topPlace[1]) + ' this period' : 'No store receipts yet this period.'}</p>
          </div>
          <div style={{ ...cardStyle, ...wide }}>
            <p style={styles.kicker}>Your 7am email</p>
            <p style={{ ...styles.big, fontSize: 15 }}>Same receipts as this page</p>
            <p style={styles.small}>Stores and Catering &amp; Events only</p>
          </div>
        </div>
      ) : null}
      {seesAll ? (
        <div style={cardsStyle}>
          <div style={cardStyle}>
            <p style={styles.kicker}>{currentPeriod ? currentPeriod.label + ' so far' : 'This period'}</p>
            <p style={bigStyle}>{money(sum(allCurrent))} · {allCurrent.length} receipt{allCurrent.length === 1 ? '' : 's'}</p>
            {currentPeriod ? <p style={styles.small}>{periodRange(currentPeriod)} · report {fmtDayKey(addDay(currentPeriod.windowEndKey))}</p> : null}
          </div>
          <button style={{ ...cardStyle, ...styles.cardButton, ...(uncodedCount ? styles.cardAmber : {}) }} onClick={() => setFilter('uncoded')}>
            <p style={{ ...styles.kicker, ...(uncodedCount ? { color: 'var(--warn)' } : {}) }}>{NOT_CODED}</p>
            <p style={bigStyle}>{uncodedCount} receipt{uncodedCount === 1 ? '' : 's'}</p>
            <p style={styles.small}>{uncodedCount ? 'Give each one an account before the report.' : 'Every receipt has an account.'}</p>
          </button>
          <div style={{ ...cardStyle, ...wide }}>
            {/* Rebuild sits as a small link by the heading so the two
                download buttons share one tidy row (Nov 2026). */}
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <p style={styles.kicker}>{latest ? latest.label.split(' (')[0] + ' report' : 'Period reports'}</p>
              {latest && (isAdmin || isFinance) ? (
                <button style={styles.textBtn} disabled={rebuilding === latest.dateKey} onClick={() => rebuild(latest)}>
                  {rebuilding === latest.dateKey ? 'Rebuilding…' : 'Rebuild'}
                </button>
              ) : null}
            </div>
            {latest ? (
              <>
                <p style={bigStyle}>
                  {(latest.downloadedByUids ?? []).includes(user?.uid) ? 'Downloaded' : 'Ready'}
                  {(latest.changedReceiptIds ?? []).length ? <span style={styles.stale}> · needs a rebuild</span> : null}
                </p>
                <div style={styles.cardActions}>
                  <button data-primary="" style={{ ...d.primary, ...styles.reportBtn }} onClick={() => download(latest.dateKey)}>Spreadsheet</button>
                  {latest.archivePath ? <button style={{ ...d.ghost, ...styles.reportBtn }} onClick={() => download(latest.dateKey, 'photos')}>Photos</button> : null}
                </div>
              </>
            ) : (
              <p style={styles.small}>The first report is made the Saturday after a period's catch-up week.</p>
            )}
          </div>
        </div>
      ) : seesStores ? null : (
        <div style={styles.bar}>
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            <p style={styles.kicker}>This period</p>
            <p style={{ ...styles.big, fontSize: 16 }}>{currentPeriod ? currentPeriod.label + ' · ' + periodRange(currentPeriod) : '—'}</p>
          </div>
          <div style={styles.barStats}>
            <div><p style={styles.small}>Your receipts</p><p style={bigStyle}>{myCurrent.length}</p></div>
            <div><p style={styles.small}>Your total</p><p style={bigStyle}>{money(sum(myCurrent))}</p></div>
            {currentPeriod ? <div><p style={styles.small}>Report goes to Finance</p><p style={bigStyle}>{fmtDayKey(addDay(currentPeriod.windowEndKey))}</p></div> : null}
          </div>
        </div>
      )}
      {seesOthers ? (
        <div style={isNarrow ? { ...styles.toolsRow, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } : styles.toolsRow}>
          <label style={isNarrow ? { ...styles.selectLabel, flexDirection: 'column', alignItems: 'stretch', gap: 4 } : styles.selectLabel}>
            Person
            <select style={isNarrow ? { ...styles.smallSelect, height: 40, width: '100%' } : styles.smallSelect} value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="all">Everyone</option>
              {people.map(([uid, name]) => <option key={uid} value={uid}>{name}</option>)}
            </select>
          </label>
          <label style={isNarrow ? { ...styles.selectLabel, flexDirection: 'column', alignItems: 'stretch', gap: 4 } : styles.selectLabel}>
            Location
            <select style={isNarrow ? { ...styles.smallSelect, height: 40, width: '100%' } : styles.smallSelect} value={place} onChange={(e) => setPlace(e.target.value)}>
              <option value="all">All</option>
              <option value="corporate">Corporate</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
          <span style={isNarrow ? { display: 'none' } : { flex: 1 }} />
          {isNarrow ? <span style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>{[
            isAdmin || isFinance ? <button key="a" style={styles.toolBtn} onClick={() => setManaging(true)}>Manage accounts</button> : null,
            isAdmin || isFinance ? <button key="e" style={styles.toolBtn} onClick={() => setManagingEntities(true)}>Entities</button> : null,
            older.length ? <button key="p" style={styles.toolBtn} onClick={() => setPastOpen((v) => !v)}>{pastOpen ? 'Hide reports' : `All reports · ${older.length}`}</button> : null,
          ]}</span> : null}
          {!isNarrow ? (
            <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end', marginLeft: 'auto' }}>
              {isAdmin || isFinance ? <button style={styles.toolBtn} onClick={() => setManaging(true)}>Manage accounts</button> : null}
              {isAdmin || isFinance ? <button style={styles.toolBtn} onClick={() => setManagingEntities(true)}>Entities</button> : null}
              {older.length ? <button style={styles.toolBtn} onClick={() => setPastOpen((v) => !v)}>{pastOpen ? 'Hide reports' : `All reports · ${older.length}`}</button> : null}
            </span>
          ) : null}
        </div>
      ) : null}
      {seesAll && pastOpen ? (
        <div style={{ ...styles.card, marginBottom: 14 }}>
          {older.map((r) => (
            <div key={r.dateKey} style={styles.pastRow}>
              <div style={{ flex: isNarrow ? '1 1 100%' : '1 1 180px', minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>
                  {r.label.split(' (')[0]}
                  {r.kind === 'monthly' ? <span style={styles.muted}> · before fiscal periods</span> : null}
                  {!r.missing && !(r.downloadedByUids ?? []).includes(user?.uid) ? <span style={styles.newTag}> · New</span> : null}
                </div>
                <div style={styles.small}>{r.missing ? 'Not built yet' : `${r.receiptCount} receipt${r.receiptCount === 1 ? '' : 's'} · ${money(r.totalCents)}`}</div>
              </div>
              {r.missing ? (
                isAdmin || isFinance ? <button style={styles.rowBtn} disabled={rebuilding === r.dateKey} onClick={() => rebuild(r)}>{rebuilding === r.dateKey ? 'Building…' : 'Build now'}</button> : null
              ) : (
                <>
                  <button style={styles.rowBtn} onClick={() => download(r.dateKey)}>Spreadsheet</button>
                  {r.archivePath ? <button style={styles.rowBtn} onClick={() => download(r.dateKey, 'photos')}>Photos</button> : null}
                  {r.kind === 'period' && (isAdmin || isFinance) ? <button style={styles.textBtn} disabled={rebuilding === r.dateKey} onClick={() => rebuild(r)}>{rebuilding === r.dateKey ? 'Rebuilding…' : 'Rebuild'}</button> : null}
                </>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );

  // ---------------------------------------------------------------- detail
  const [recodeTo, setRecodeTo] = useState('');
  useEffect(() => setRecodeTo(selected?.accountCode ?? ''), [selected?.id, selected?.accountCode]);
  const isPdf = (r) => (r?.storagePath ?? '').toLowerCase().endsWith('.pdf');
  const canFinance = isAdmin || isFinance;

  const detail = selected ? (
    <div style={d.card}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
        <button style={styles.thumb} onClick={() => setViewing(selected)} aria-label="View the receipt">
          {urls[selected.id] && !isPdf(selected) ? <img src={urls[selected.id]} alt="" style={styles.thumbImg} /> : <span style={styles.small}>{isPdf(selected) ? 'PDF' : selected.imageDeletedAt ? 'Photo removed' : 'Photo'}</span>}
        </button>
        <div style={{ minWidth: 0 }}>
          <p style={{ ...d.kicker, color: selected.voided ? 'var(--bad)' : selected.accountCode ? 'var(--text-tertiary)' : 'var(--warn)' }}>
            {selected.voided ? 'Voided' : !selected.accountCode ? NOT_CODED : seesAll ? selected.accountHeading || 'Account' : 'Receipt'}
          </p>
          <p style={styles.amount}>{money(selected.amountCents)}</p>
          <p style={styles.small}>{forLabel(selected) ?? (selected.categoryLabel ? 'was "' + selected.categoryLabel + '"' : NOT_CODED)}</p>
        </div>
      </div>
      <div style={{ marginTop: 14 }}>
        {[
          ['Date', fmtDayKey(selected.dateSpent)],
          ...(seesOthers ? [['Who', selected.submittedByName]] : []),
          ...(seesAll && selected.execCategoryLabel ? [['Chosen as', selected.execCategoryLabel]] : []),
          ['Where', selected.where],
          ['Why', selected.reason],
          ...(selected.cateringLabel ? [['Event', 'Billed to the customer · ' + selected.cateringLabel]] : []),
          [
            'Location',
            seesAll && selected.locationStage ? (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>{selected.chargeToName}{stagePill(selected)}</span>
            ) : (
              selected.chargeToName ?? 'Corporate'
            ),
          ],
          ...(selected.entityCode ? [['Entity', selected.entityCode + ' · ' + (selected.entityName ?? '')]] : []),
          ['Period', selected.periodLabel ?? '—'],
          ['Filed', fmtDayTime(selected.submittedAt)],
        ].map(([k, v]) => (
          <div key={k} style={d.row}><span style={d.k}>{k}</span><span style={d.v}>{v}</span></div>
        ))}
      </div>
      {selected.voided ? <p style={{ ...styles.small, color: 'var(--bad)', marginTop: 10 }}>Voided by {selected.voidedBy}: {selected.voidedReason}</p> : null}
      <div style={d.actions}>
        <button style={d.ghost} onClick={() => setViewing(selected)}>View receipt</button>
        {isEditable(selected) ? (
          <>
            <button style={d.ghost} onClick={() => setForm({ mode: 'edit', receipt: selected })}>Edit</button>
            <button style={styles.danger} onClick={() => setVoiding(selected)}>Void…</button>
          </>
        ) : null}
      </div>
      {!selected.voided && selected.submittedByUid === user?.uid && !isEditable(selected) ? (
        <p style={{ ...styles.small, marginTop: 10 }}>This period's report has been made. Ask Finance if something needs changing.</p>
      ) : selected.submittedByUid === user?.uid && !selected.voided ? (
        <p style={{ ...styles.small, marginTop: 10 }}>You can edit or void it until the period's report is made.</p>
      ) : seesStores && !isMine(selected) ? (
        <p style={{ ...styles.small, marginTop: 10 }}>View only. Sam in Finance handles account changes.</p>
      ) : null}

      {canFinance ? (
        <div style={d.section}>
          <p style={d.sectionLabel}>Finance</p>
          <label style={styles.fieldLabel}>
            Account
            <AccountSelect accounts={accounts} value={recodeTo} onChange={setRecodeTo} includeRetired={selected.accountCode} />
          </label>
          <div style={d.actions}>
            <button
              data-primary=""
              style={d.primary}
              disabled={busy || !recodeTo || recodeTo === selected.accountCode}
              onClick={() => run(() => recodeReceipt(selected.id, recodeTo), () => notify('Account saved', 'Any report already made for this period is marked as needing a rebuild.'))}
            >
              Save
            </button>
            <button style={d.ghost} onClick={() => setMoving(selected)}>Move period…</button>
            {!selected.voided && !isEditable(selected) ? <button style={styles.danger} onClick={() => setVoiding(selected)}>Void…</button> : null}
          </div>
          <p style={{ ...styles.small, marginTop: 8 }}>Finance can change the account, never the amount. Every change is kept with who made it and when.</p>
          {[...(selected.recodes ?? []), ...(selected.editHistory ?? []).map((e) => ({ ...e, edit: true }))]
            .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
            .map((h, i) => (
              <p key={i} style={d.history}>
                {fmtDayTime(h.at)} · {h.byName}: {h.edit ? 'edited ' + (h.fields ?? []).join(', ') : h.from + ' → ' + h.to}
              </p>
            ))}
          {selected.movedByName ? <p style={d.history}>Moved from {selected.previousPeriodLabel ?? 'another period'} by {selected.movedByName}</p> : null}
        </div>
      ) : null}
    </div>
  ) : (
    <div style={d.placeholder}>{loading ? 'Loading…' : 'Pick a receipt to see it here.'}</div>
  );

  return (
    <>
      <RequestPage back={{ to: '/directory', label: 'Directory' }}
        title="Expenses"
        subtitle={
          seesAll
            ? "Everyone's receipts, coded to Sam's accounts, and each period's report."
            : readsOnly
            ? "Everyone's receipts, to look through. Finance codes them and makes each period's report."
            : seesStores
            ? "Receipts from the restaurants and Catering & Events, plus your own. Other executives' receipts aren't shown here."
            : "Receipts for things you've already paid for. They go to Finance in each period's report."
        }
        actionLabel="+ Add receipt"
        onAction={() => setForm({ mode: 'add' })}
        filters={filters.map(([key, label, test]) => ({ key, label, count: mine.filter(test).filter(byPerson).filter(byPlace).length }))}
        filter={active[0]}
        onFilter={(k) => {
          setFilter(k);
          setSelectedId(null);
        }}
        columns={columns}
        rows={rows}
        selectedId={selected?.id}
        onSelect={setSelectedId}
        detail={detail}
        phoneRow={(r) => (
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 15, fontWeight: 700 }}>
                {r.voided ? 'Voided' : (seesAll || storeUser ? r.accountName : r.execCategoryLabel ?? r.accountName) ?? NOT_CODED}
              </span>
              <span style={{ display: 'block', fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>
                {fmtDayKey(r.dateSpent)} · {seesOthers ? r.submittedByName : r.where}
              </span>
            </span>
            <span style={{ fontSize: 15, fontWeight: 800, ...(r.voided ? { textDecoration: 'line-through', color: 'var(--text-tertiary)' } : {}) }}>{money(r.amountCents)}</span>
          </span>
        )}
        empty={loading ? 'Loading…' : filter === 'uncoded' ? 'Every receipt has an account.' : 'No receipts here yet. Add one with + Add receipt.'}
      >
        {top}
      </RequestPage>

      {form ? (
        <ReceiptForm
          mode={form.mode}
          receipt={form.receipt}
          accounts={accounts}
          locations={locations}
          entities={entities}
          defaultEntity={myDefaultEntity}
          periods={periods}
          myReceipts={receipts.filter((r) => r.submittedByUid === user?.uid)}
          storeUser={storeUser}
          notify={notify}
          onClose={() => setForm(null)}
          onSave={async (fields, file) => {
            if (form.mode === 'add') {
              const res = await submitReceipt({ file, ...fields });
              notify('Receipt added', res?.periodLabel ? `It goes into ${res.periodLabel}.` : 'Saved.');
              setSelectedId(res?.id ?? null);
            } else {
              await editReceipt(form.receipt.id, fields);
              notify('Receipt updated', 'Your changes are saved.');
            }
            setForm(null);
          }}
        />
      ) : null}

      {voiding ? (
        <ReasonModal
          title={`Void this ${money(voiding.amountCents)} receipt?`}
          body="It stays on the list, greyed out, but no longer counts toward any total. Say why, so Finance knows."
          confirmLabel="Void"
          onClose={() => setVoiding(null)}
          onConfirm={(reason) => run(() => voidReceipt(voiding.id, reason), () => setVoiding(null), 'Could not void it')}
          busy={busy}
        />
      ) : null}

      {moving ? (
        <MoveModal
          receipt={moving}
          periods={periods}
          busy={busy}
          onClose={() => setMoving(null)}
          onMove={(periodId) =>
            run(() => movePeriod(moving.id, periodId), (res) => {
              setMoving(null);
              notify('Moved', `Now in ${periods.find((p) => p.id === periodId)?.label ?? 'that period'}.` + ((res?.flagged ?? []).length ? ' A report already made is marked as needing a rebuild.' : ''));
            }, 'Could not move it')
          }
        />
      ) : null}

      {viewing ? (
        <div data-modal="" style={styles.backdrop} onClick={() => setViewing(null)}>
          <div style={{ ...styles.modal, width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            {urls[viewing.id] ? (
              isPdf(viewing) ? (
                <a href={urls[viewing.id]} target="_blank" rel="noreferrer" style={styles.pdfOpen}>Open the PDF</a>
              ) : (
                <img src={urls[viewing.id]} alt="The receipt" style={styles.viewerImg} />
              )
            ) : (
              <p style={styles.small}>{viewing.imageDeletedAt ? 'The photo was removed after ninety days. The record is still here.' : 'The photo is loading or unavailable.'}</p>
            )}
            <p style={{ ...styles.amount, marginTop: 12 }}>{money(viewing.amountCents)}</p>
            <p style={styles.small}>{forLabel(viewing) ?? NOT_CODED} · {viewing.where} · {fmtDayKey(viewing.dateSpent)}</p>
            <div style={{ ...d.actions, justifyContent: 'flex-end' }}>
              <button style={d.ghost} onClick={() => setViewing(null)}>Close</button>
            </div>
          </div>
        </div>
      ) : null}

      {managing ? (
        <ManageAccounts
          accounts={accounts}
          notify={notify}
          confirm={confirm}
          onClose={() => setManaging(false)}
          addAccount={addAccount}
          setAccountRetired={setAccountRetired}
          renameAccount={renameAccount}
          renumberAccount={renumberAccount}
        />
      ) : null}
      {managingEntities ? (
        <ManageEntities
          entities={entities}
          defaults={defaults}
          locations={locations}
          people={(users ?? []).filter((u) => u.active !== false && !u.isGhost).sort((a, b) => String(a.name).localeCompare(String(b.name)))}
          notify={notify}
          onClose={() => setManagingEntities(false)}
          addEntity={addEntity}
          setDefaultEntity={setDefaultEntity}
          editEntity={editEntity}
          setEntityRetired={setEntityRetired}
          renumberEntity={renumberEntity}
          confirm={confirm}
        />
      ) : null}
      {dialogNode}
    </>
  );
}

// The day after a 'YYYY-MM-DD' key - the report is made the Saturday after
// the catch-up week's last day.
function addDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return t.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ pieces

// A plain grouped list of Sam's accounts, for Finance's quick recode.
function AccountSelect({ accounts, value, onChange, includeRetired }) {
  const headings = [...new Set(accounts.map((a) => a.heading))];
  return (
    <select style={styles.input} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose an account…</option>
      {headings.map((h) => (
        <optgroup key={h} label={h}>
          {accounts
            .filter((a) => a.heading === h && (!a.retired || a.code === includeRetired))
            .map((a) => (
              <option key={a.code} value={a.code}>{a.code} · {a.name}</option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

// "What was it for?" - search, your most-used first, then Sam's headings.
function AccountPicker({ accounts, value, onChange, recent }) {
  const [open, setOpen] = useState(!value);
  const [q, setQ] = useState('');
  const chosen = accounts.find((a) => a.code === value);
  const live = accounts.filter((a) => !a.retired);
  const query = q.trim().toLowerCase();
  const matches = query
    ? live.filter((a) => (a.code + ' ' + a.name + ' ' + a.heading).toLowerCase().includes(query))
    : live;
  const recentList = query ? [] : recent.map((c) => live.find((a) => a.code === c)).filter(Boolean);
  const headings = [...new Set(matches.map((a) => a.heading))];
  const pick = (code) => {
    onChange(code);
    setOpen(false);
    setQ('');
  };
  const row = (a) => (
    <button key={a.code} type="button" style={{ ...styles.pickRow, ...(a.code === value ? styles.pickRowOn : {}) }} onClick={() => pick(a.code)}>
      <span style={styles.pickCode}>{a.code}</span> {a.name}
    </button>
  );
  return (
    <div>
      <button type="button" style={{ ...styles.input, ...styles.pickField, ...(open ? { border: '1px solid var(--neon)' } : {}) }} onClick={() => setOpen((v) => !v)}>
        <span>{chosen ? chosen.code + ' · ' + chosen.name : 'Choose an account…'}</span>
        <span style={{ color: 'var(--text-tertiary)' }}>{open ? '▴' : '▾'}</span>
      </button>
      {open ? (
        <div style={styles.pickPanel}>
          <input autoFocus style={{ ...styles.input, marginBottom: 6 }} placeholder="Search: gas, meals, 7255…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search accounts" />
          <div style={styles.pickScroll}>
            {recentList.length ? (
              <>
                <p style={{ ...styles.pickHead, color: 'var(--neon)' }}>You use these most</p>
                {recentList.map(row)}
              </>
            ) : null}
            {headings.map((h) => (
              <div key={h}>
                <p style={styles.pickHead}>{h}</p>
                {matches.filter((a) => a.heading === h).map(row)}
              </div>
            ))}
            {matches.length === 0 ? <p style={styles.small}>No account matches "{q}".</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Mark's six, as big buttons. No account numbers: the server files each one
// under the account Sam wants.
function ExecChoices({ value, onChange }) {
  return (
    <div style={styles.choiceGrid} role="radiogroup" aria-label="What was it for?">
      {EXEC_CATEGORIES.map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          style={{ ...styles.choice, ...(value === key ? styles.choiceOn : {}) }}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function ReceiptForm({ mode, receipt, accounts, locations, entities, defaultEntity, periods, myReceipts, storeUser, notify, onClose, onSave }) {
  const editing = mode === 'edit';
  const today = centralDateKey(new Date());
  const fileRef = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [amount, setAmount] = useState(editing ? formatAmount(receipt.amountCents) : '');
  // Store managers pick Sam's account; executives one of Mark's six. On an
  // edit, an executive who picks nothing keeps what it is filed under.
  const [accountCode, setAccountCode] = useState(editing ? receipt.accountCode ?? '' : '');
  const [execCategory, setExecCategory] = useState(editing ? receipt.execCategory ?? null : null);
  const [where, setWhere] = useState(editing ? receipt.where : '');
  const [reason, setReason] = useState(editing ? receipt.reason : '');
  // A receipt filed under the old charge-to list ("General", "Events"…)
  // keeps it unless a location is picked.
  const legacyPlace = editing && !receipt.locationId && (receipt.chargeToName ?? 'Corporate') !== 'Corporate' ? receipt.chargeToName : null;
  // A new receipt starts on the person's default entity (Sam, 12 Oct 2026).
  const defaultPlace = entities.find((e) => e.code === defaultEntity && !e.retired)?.locationId ?? 'corporate';
  const [locationId, setLocationId] = useState(editing ? receipt.locationId ?? (legacyPlace ? 'keep' : 'corporate') : defaultPlace);
  const [placeTouched, setPlaceTouched] = useState(false);
  // The entities can arrive a moment after the form opens.
  useEffect(() => {
    if (!editing && !placeTouched) setLocationId(defaultPlace);
  }, [defaultPlace]);
  // Each place labelled with its entity number, numbered ones first.
  const placeOptions = useMemo(() => {
    const all = [{ id: 'corporate', label: 'Corporate' }, ...locations];
    const withEntity = all.map((l) => {
      const e = entities.find((x) => x.locationId === l.id && !x.retired);
      return { id: l.id, code: e?.code ?? null, label: e ? e.code + ' · ' + e.name + (l.id === 'corporate' ? ' (Corporate)' : '') : l.label + ' — no entity number yet' };
    });
    return [
      ...withEntity.filter((o) => o.code).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
      ...withEntity.filter((o) => !o.code),
    ];
  }, [locations, entities]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // The three accounts this person files under most.
  const recent = useMemo(() => {
    const n = {};
    myReceipts.forEach((r) => r.accountCode && (n[r.accountCode] = (n[r.accountCode] ?? 0) + 1));
    return Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 3);
  }, [myReceipts]);

  const cents = parseAmount(amount);
  // Dated the day it is filed - no date to pick (Brenner, 10 Oct). During
  // the week after a period ends, they say which period it's for (29 Dec).
  const current = editing ? null : previewPeriod(periods, today, today);
  const prevOpen = editing ? null : previousOpenPeriod(periods, today);
  const [pick, setPick] = useState(null);
  const period = prevOpen && pick === prevOpen.id ? prevOpen : current;
  const chosen = storeUser ? accountCode : execCategory || (editing && receipt.accountCode);
  const ready = (editing || file) && cents !== null && chosen && where.trim().length >= 2 && reason.trim().length >= 2 && (!prevOpen || pick);

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      await onSave(
        {
          amountCents: cents,
          ...(prevOpen && pick === prevOpen.id ? { periodId: prevOpen.id } : {}),
          ...(storeUser ? { accountCode } : { execCategory: execCategory ?? null }),
          where: where.trim(),
          reason: reason.trim(),
          locationId: locationId === 'corporate' ? null : locationId,
        },
        file
      );
    } catch (err) {
      notify(editing ? 'Could not save it' : 'Could not add it', plainError(err, 'Nothing was saved. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-modal="" data-modal-keep="" style={styles.backdrop} onClick={() => !saving && onClose()}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <h2 style={styles.modalTitle}>{editing ? 'Edit receipt' : 'Add receipt'}</h2>
          <button style={styles.close} aria-label="Close" onClick={onClose}><Icon name="close" size={16} /></button>
        </div>

        {editing ? (
          <p style={styles.small}>The photo stays the same. To change the photo, void this one and add it again.</p>
        ) : preview ? (
          <div style={styles.previewWrap}>
            {file?.type === 'application/pdf' ? <span style={styles.pdfBadge}>PDF · {file.name}</span> : <img src={preview} alt="" style={styles.preview} />}
            <button style={d.ghost} onClick={() => setFile(null)}>Remove</button>
          </div>
        ) : (
          <button style={styles.photoButton} onClick={() => fileRef.current?.click()}>+ Take or choose a photo of the receipt (or a PDF)</button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          style={{ display: 'none' }}
          onChange={(e) => {
            const picked = e.target.files?.[0] ?? null;
            if (picked && picked.size >= 12 * 1024 * 1024) {
              notify('That file is too large', 'Receipts can be up to 12 MB. Try a smaller photo or a PDF.');
              e.target.value = '';
              return;
            }
            setFile(picked);
          }}
        />

        <label style={styles.fieldLabel}>
          Amount
          <input
            style={styles.input}
            value={amount}
            inputMode="decimal"
            placeholder="0.00"
            onChange={(e) => {
              const cleaned = e.target.value.replace(/[^0-9.]/g, '');
              const parts = cleaned.split('.');
              setAmount(parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}` : cleaned);
            }}
          />
        </label>

        <div style={styles.fieldLabel}>
          What was it for?
          {storeUser ? (
            <AccountPicker accounts={accounts} value={accountCode} onChange={setAccountCode} recent={recent} />
          ) : (
            <>
              <ExecChoices value={execCategory} onChange={setExecCategory} />
              {editing && !receipt.execCategory && receipt.accountCode && !execCategory ? (
                <span style={{ ...styles.small, fontWeight: 400 }}>Filed as {receipt.accountName}. Pick one only to change it.</span>
              ) : null}
            </>
          )}
        </div>
        <label style={styles.fieldLabel}>
          Where
          <input style={styles.input} value={where} onChange={(e) => setWhere(e.target.value)} placeholder="The business on the receipt" />
        </label>
        <label style={styles.fieldLabel}>
          Why it was for the business
          <input style={styles.input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="One line" />
        </label>
        <label style={styles.fieldLabel}>
          Entity
          <select
            style={styles.input}
            value={locationId}
            onChange={(e) => {
              setPlaceTouched(true);
              setLocationId(e.target.value);
            }}
          >
            {legacyPlace ? <option value="keep">{legacyPlace} (as filed)</option> : null}
            {placeOptions.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
          </select>
          {!editing && defaultEntity && locationId !== defaultPlace ? (
            <span style={{ ...styles.small, fontWeight: 400 }}>Your default is {placeOptions.find((o) => o.id === defaultPlace)?.label ?? defaultEntity}.</span>
          ) : !editing && defaultEntity ? (
            <span style={{ ...styles.small, fontWeight: 400 }}>Your default. Change it if this belongs somewhere else.</span>
          ) : null}
        </label>
        {editing ? (
          <p style={styles.small}>Dated {fmtDayKey(receipt.dateSpent)}. Stays in {receipt.periodLabel ?? 'its period'}.</p>
        ) : (
          prevOpen ? (
            <div style={{ margin: '4px 0 8px' }}>
              <p style={{ ...styles.small, fontWeight: 700, color: 'var(--text-primary)' }}>Which period is this receipt for?</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                {[prevOpen, current].filter(Boolean).map((p) => (
                  <button key={p.id} type="button" onClick={() => setPick(p.id)}
                    style={{ flex: '1 1 200px', textAlign: 'left', padding: '10px 12px', borderRadius: 14, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--text-primary)', border: pick === p.id ? '2px solid var(--neon)' : '1px solid rgba(var(--ink-rgb), 0.12)', background: pick === p.id ? 'rgba(10,126,164,0.08)' : 'rgba(var(--paper-rgb), 0.5)' }}>
                    <b style={{ display: 'block', fontSize: 14 }}>{p.label.split(' · ')[0]}</b>
                    <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{p.id === prevOpen.id ? 'Bought by ' + fmtDayKey(p.endKey) + ' · open until ' + fmtDayKey(p.windowEndKey) : 'Bought since ' + fmtDayKey(p.startKey)}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : <p style={styles.small}>Dated today, {fmtDayKey(today)}.{period ? ' Goes into ' + period.label + '.' : ''}</p>
        )}

        <div style={styles.modalButtons}>
          <button style={d.ghost} onClick={onClose} disabled={saving}>Cancel</button>
          <button data-primary="" style={d.primary} disabled={!ready || saving} onClick={save}>
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add receipt'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReasonModal({ title, body, confirmLabel, onClose, onConfirm, busy }) {
  const [reason, setReason] = useState('');
  return (
    <div data-modal="" data-modal-keep="" style={styles.backdrop} onClick={onClose}>
      <div style={{ ...styles.modal, width: 'min(400px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <h2 style={styles.modalTitle}>{title}</h2>
        <p style={styles.small}>{body}</p>
        <textarea autoFocus style={{ ...styles.input, minHeight: 70, resize: 'vertical' }} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" />
        <div style={styles.modalButtons}>
          <button style={d.ghost} onClick={onClose}>Keep it</button>
          <button style={styles.dangerFill} disabled={busy || reason.trim().length < 2} onClick={() => onConfirm(reason.trim())}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

function MoveModal({ receipt, periods, busy, onClose, onMove }) {
  const [to, setTo] = useState(receipt.periodId ?? '');
  return (
    <div data-modal="" data-modal-keep="" style={styles.backdrop} onClick={onClose}>
      <div style={{ ...styles.modal, width: 'min(420px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <h2 style={styles.modalTitle}>Move to another period</h2>
        <p style={styles.small}>
          {money(receipt.amountCents)} · {receipt.submittedByName} · dated {fmtDayKey(receipt.dateSpent)}. Now in {receipt.periodLabel ?? 'no period'}. A report already made on either side is marked as needing a rebuild.
        </p>
        <select style={styles.input} value={to} onChange={(e) => setTo(e.target.value)}>
          {periods.slice().reverse().map((p) => <option key={p.id} value={p.id}>{p.label} ({periodRange(p)})</option>)}
        </select>
        <div style={styles.modalButtons}>
          <button style={d.ghost} onClick={onClose}>Cancel</button>
          <button data-primary="" style={d.primary} disabled={busy || !to || to === receipt.periodId} onClick={() => onMove(to)}>Move</button>
        </div>
      </div>
    </div>
  );
}

// One row being changed: { code, mode: 'name' | 'number', value }. Used by
// both lists below (Dec 2026).
function InlineEdit({ edit, setEdit, onSave, placeholder }) {
  return (
    <span style={{ display: 'flex', gap: 6, flex: '1 1 100%', alignItems: 'center' }}>
      <input autoFocus style={{ ...styles.input, flex: 1, margin: 0 }} value={edit.value} placeholder={placeholder}
        onChange={(e) => setEdit({ ...edit, value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') onSave(); if (e.key === 'Escape') setEdit(null); }} />
      <button style={d.ghost} onClick={() => setEdit(null)}>Cancel</button>
      <button data-primary="" style={d.primary} disabled={!edit.value.trim()} onClick={onSave}>Save</button>
    </span>
  );
}

function ManageAccounts({ accounts, notify, confirm, onClose, addAccount, setAccountRetired, renameAccount, renumberAccount }) {
  const [edit, setEdit] = useState(null);
  const saveEdit = async () => {
    try {
      if (edit.mode === 'name') await renameAccount(edit.code, edit.value);
      else {
        await renumberAccount(edit.code, edit.value);
        notify('New number saved', `${edit.value.trim()} takes over for new receipts. ${edit.code} stays, closed, on receipts already filed under it.`);
      }
      setEdit(null);
    } catch (err) { notify('Nothing was changed', plainError(err)); }
  };
  const headings = [...new Set(accounts.map((a) => a.heading))];
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [heading, setHeading] = useState(headings[0] ?? '');
  const [saving, setSaving] = useState(false);
  const add = async () => {
    setSaving(true);
    try {
      await addAccount({ code, name, heading });
      setCode('');
      setName('');
      notify('Account added', 'Everyone can file under it now.');
    } catch (err) {
      notify('Could not add it', plainError(err, 'Nothing was saved. Try again.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div data-modal="" data-modal-keep="" style={styles.backdrop} onClick={onClose}>
      <div style={{ ...styles.modal, width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <h2 style={styles.modalTitle}>Accounts</h2>
          <button style={styles.close} aria-label="Close" onClick={onClose}><Icon name="close" size={16} /></button>
        </div>
        <p style={styles.small}>Sam's accounts, in his order. Rename one, give it a new number, or close it. A closed account can't be picked for new receipts but stays on old receipts and reports.</p>
        <div style={styles.addAccountRow}>
          <input style={{ ...styles.input, flex: '0 0 90px' }} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code" aria-label="Account code" />
          <input style={{ ...styles.input, flex: '1 1 160px' }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Account name" aria-label="Account name" />
          <select style={{ ...styles.input, flex: '1 1 140px' }} value={heading} onChange={(e) => setHeading(e.target.value)} aria-label="Heading">
            {headings.map((h) => <option key={h} value={h}>{h}</option>)}
          </select>
          <button data-primary="" style={d.primary} disabled={saving || !code.trim() || !name.trim()} onClick={add}>Add</button>
        </div>
        <div style={styles.accountsScroll}>
          {headings.map((h) => (
            <div key={h}>
              <p style={styles.pickHead}>{h}</p>
              {accounts.filter((a) => a.heading === h).map((a) => (
                <div key={a.code} style={{ ...styles.pastRow, opacity: a.retired ? 0.5 : 1 }}>
                  {edit?.code === a.code ? (
                    <InlineEdit edit={edit} setEdit={setEdit} onSave={saveEdit} placeholder={edit.mode === 'name' ? 'New name' : 'New number, e.g. 7261'} />
                  ) : (<>
                  <span style={{ flex: 1, fontSize: 13, minWidth: 160 }}><span style={styles.pickCode}>{a.code}</span> {a.name}{a.retired ? (a.replacedBy ? ' · closed, now ' + a.replacedBy : ' · closed') : ''}</span>
                  {!a.retired ? <button style={d.ghost} onClick={() => setEdit({ code: a.code, mode: 'name', value: a.name })}>Rename</button> : null}
                  {!a.retired ? <button style={d.ghost} onClick={() => setEdit({ code: a.code, mode: 'number', value: '' })}>New number</button> : null}
                  <button
                    style={d.ghost}
                    onClick={() =>
                      a.retired
                        ? setAccountRetired(a.code, false).catch((err) => notify('Nothing was changed', plainError(err)))
                        : confirm({
                            title: `Close ${a.code} · ${a.name}?`,
                            body: 'Nobody can pick it for a new receipt. Receipts and reports that already use it keep it. You can reopen it any time.',
                            confirmLabel: 'Close account',
                            onConfirm: () => setAccountRetired(a.code, true).catch((err) => notify('Nothing was changed', plainError(err))),
                          })
                    }
                  >
                    {a.retired ? 'Reopen' : 'Close'}
                  </button>
                  </>)}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// Sam's entity numbers and each person's default (12 Oct 2026). An entity
// is tied to one Hub location; a receipt filed at that location carries its
// number. Every person's receipts start on their default; they can change it.
function ManageEntities({ entities, defaults, locations, people, notify, onClose, addEntity, setDefaultEntity, editEntity, setEntityRetired, renumberEntity, confirm }) {
  const places = [{ id: 'corporate', label: 'Corporate' }, ...locations];
  // A location that's gone (Blutos Starkville) still shows by name.
  const placeName = (id) => places.find((p) => p.id === id)?.label
    ?? (() => { const b = archivedBrands.find((x) => (x.locations ?? []).some((l) => l.id === id)); return b ? b.name + ' · ' + b.locations.find((l) => l.id === id).name + ' (closed)' : id; })();
  const [edit, setEdit] = useState(null); // { code, mode: 'name' | 'number' | 'move', value }
  const saveEdit = async () => {
    try {
      if (edit.mode === 'name') await editEntity(edit.code, { name: edit.value });
      else if (edit.mode === 'move') await editEntity(edit.code, { locationId: edit.value });
      else {
        await renumberEntity(edit.code, edit.value);
        notify('New number saved', `${edit.value.trim()} takes over at ${placeName(entities.find((e) => e.code === edit.code)?.locationId)}, and everyone who started on ${edit.code} now starts on it. Receipts already filed keep ${edit.code}.`);
      }
      setEdit(null);
    } catch (err) { notify('Nothing was changed', plainError(err)); }
  };
  const free = places.filter((p) => !entities.some((e) => e.locationId === p.id && !e.retired));
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [locationId, setLocationId] = useState('');
  const [saving, setSaving] = useState(false);
  const live = entities.filter((e) => !e.retired);
  const add = async () => {
    setSaving(true);
    try {
      await addEntity({ code, name, locationId });
      setCode('');
      setName('');
      setLocationId('');
      notify('Entity added', 'Receipts filed at ' + placeName(locationId) + ' carry it from now on.');
    } catch (err) {
      notify('Could not add it', plainError(err, 'Nothing was saved. Try again.'));
    } finally {
      setSaving(false);
    }
  };
  const setFor = (uid, entityCode) =>
    setDefaultEntity(uid, entityCode).catch((err) => notify('Nothing was changed', plainError(err, 'Try again.')));
  return (
    <div data-modal="" data-modal-keep="" style={styles.backdrop} onClick={onClose}>
      <div style={{ ...styles.modal, width: 'min(620px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHead}>
          <h2 style={styles.modalTitle}>Entities</h2>
          <button style={styles.close} aria-label="Close" onClick={onClose}><Icon name="close" size={16} /></button>
        </div>
        <div style={styles.accountsScroll}>
          <p style={styles.pickHead}>Entity numbers</p>
          <p style={{ ...styles.small, margin: '0 4px 6px' }}>Rename one, move it to another location (Blutos → Cajun Depot), give it a new number, or close it. Receipts already filed keep the number they were filed with.</p>
          {[...live, ...entities.filter((e) => e.retired)].map((e) => (
            <div key={e.code} style={{ ...styles.pastRow, opacity: e.retired ? 0.5 : 1 }}>
              {edit?.code === e.code && edit.mode === 'move' ? (
                <span style={{ display: 'flex', gap: 6, flex: '1 1 100%', alignItems: 'center' }}>
                  <select autoFocus style={{ ...styles.input, flex: 1, margin: 0 }} value={edit.value} onChange={(ev) => setEdit({ ...edit, value: ev.target.value })} aria-label="Move to location">
                    <option value="">Move to…</option>
                    {places.filter((p) => p.id !== e.locationId && !entities.some((x) => x.locationId === p.id && !x.retired)).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                  <button style={d.ghost} onClick={() => setEdit(null)}>Cancel</button>
                  <button data-primary="" style={d.primary} disabled={!edit.value} onClick={saveEdit}>Move</button>
                </span>
              ) : edit?.code === e.code ? (
                <InlineEdit edit={edit} setEdit={setEdit} onSave={saveEdit} placeholder={edit.mode === 'name' ? 'New name' : 'New number, e.g. 205'} />
              ) : (<>
                <span style={{ flex: 1, fontSize: 13, minWidth: 160 }}><span style={styles.pickCode}>{e.code}</span> {e.name}{e.retired ? (e.replacedBy ? ' · closed, now ' + e.replacedBy : ' · closed') : ''}<br /><span style={styles.muted}>{placeName(e.locationId)}</span></span>
                {!e.retired ? <>
                  <button style={d.ghost} onClick={() => setEdit({ code: e.code, mode: 'name', value: e.name })}>Rename</button>
                  <button style={d.ghost} onClick={() => setEdit({ code: e.code, mode: 'move', value: '' })}>Move</button>
                  <button style={d.ghost} onClick={() => setEdit({ code: e.code, mode: 'number', value: '' })}>New number</button>
                </> : null}
                <button style={d.ghost} onClick={() => (e.retired
                  ? Promise.resolve().then(() => setEntityRetired(e.code, false)).catch((err) => notify('Nothing was changed', plainError(err)))
                  : confirm({ title: `Close entity ${e.code} · ${e.name}?`, body: 'New receipts at ' + placeName(e.locationId) + " won't carry it. Receipts already filed keep it. You can reopen it any time.", confirmLabel: 'Close entity', onConfirm: () => Promise.resolve().then(() => setEntityRetired(e.code, true)).catch((err) => notify('Nothing was changed', plainError(err))) }))}>
                  {e.retired ? 'Reopen' : 'Close'}
                </button>
              </>)}
            </div>
          ))}
          <div style={{ ...styles.addAccountRow, marginTop: 8 }}>
            <input style={{ ...styles.input, flex: '0 0 80px' }} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Number" aria-label="Entity number" />
            <input style={{ ...styles.input, flex: '1 1 150px' }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Taste Chelsea" aria-label="Entity name" />
            <select style={{ ...styles.input, flex: '1 1 150px' }} value={locationId} onChange={(e) => setLocationId(e.target.value)} aria-label="Hub location">
              <option value="">Which Hub location</option>
              {free.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            <button data-primary="" style={d.primary} disabled={saving || !code.trim() || !name.trim() || !locationId} onClick={add}>Add</button>
          </div>

          <p style={{ ...styles.pickHead, marginTop: 18 }}>Each person's default</p>
          <p style={{ ...styles.small, margin: '0 4px 6px' }}>Their receipts start on this entity. They can still pick another on any receipt.</p>
          {people.map((p) => (
            <div key={p.uid} style={styles.pastRow}>
              <span style={{ flex: 1, fontSize: 13 }}>{p.name}<span style={styles.muted}>{p.job ? ' · ' + p.job : ''}</span></span>
              <select style={{ ...styles.smallSelect, maxWidth: 240 }} value={defaults[p.uid] ?? ''} onChange={(e) => e.target.value && setFor(p.uid, e.target.value)} aria-label={'Default entity for ' + p.name}>
                {!defaults[p.uid] ? <option value="">Not set (Corporate)</option> : null}
                {live.map((e) => <option key={e.code} value={e.code}>{e.code} · {e.name}</option>)}
              </select>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const styles = {
  nowrap: { whiteSpace: 'nowrap', color: 'var(--text-secondary)' },
  muted: { color: 'var(--text-tertiary)', fontSize: 12 },
  warn: { background: 'rgba(232,185,59,0.1)', border: '1px solid rgba(232,185,59,0.35)', color: 'var(--text-primary)', borderRadius: 12, padding: '12px 16px', fontSize: 13, marginBottom: 14 },
  bar: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 24, padding: '14px 18px', marginBottom: 14 },
  barStats: { display: 'flex', gap: 28, flexWrap: 'wrap' },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginBottom: 14 },
  card: { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 24, padding: '14px 18px', textAlign: 'left', color: 'var(--text-primary)', fontFamily: 'inherit' },
  cardButton: { cursor: 'pointer', display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', alignItems: 'stretch', textAlign: 'left' },
  cardAmber: { borderColor: 'rgba(232,185,59,0.4)' },
  cardActions: { display: 'grid', gridAutoFlow: 'column', gridAutoColumns: '1fr', gap: 8, marginTop: 10 },
  reportBtn: { minWidth: 0, padding: '0 10px', whiteSpace: 'nowrap' },
  textBtn: { background: 'none', border: 'none', padding: '4px 10px', margin: '-4px -10px', minHeight: 0, borderRadius: 999, color: 'var(--neon)', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer', flexShrink: 0 },
  kicker: { margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'none', color: 'var(--text-tertiary)' },
  big: { margin: '4px 0 0', fontSize: 18, fontWeight: 800, color: 'var(--text-primary)' },
  small: { margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 },
  stale: { fontSize: 12, fontWeight: 700, color: 'var(--warn)' },
  rowBtn: { ...d.ghost, flex: '0 0 auto', width: 'auto', minWidth: 0, padding: '0 14px' },
  newTag: { fontSize: 12, fontWeight: 700, color: 'var(--neon)' },
  toolsRow: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 },
  selectLabel: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: 'var(--text-tertiary)' },
  smallSelect: { background: 'var(--bg-inset)', border: '1px solid var(--border)', borderRadius: 12, height: 38, color: 'var(--text-primary)', fontFamily: 'inherit', fontSize: 13.5, padding: '0 10px' },
  toolBtn: { ...d.ghost, flex: 'none', minHeight: 38, padding: '0 16px' },
  pastRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '8px 0', borderTop: '1px solid var(--border)' },
  thumb: { width: 84, height: 112, borderRadius: 8, background: 'var(--bg-inset)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden', padding: 0, cursor: 'pointer' },
  thumbImg: { width: '100%', height: '100%', objectFit: 'cover' },
  amount: { margin: '6px 0 2px', fontSize: 24, fontWeight: 800, color: 'var(--text-primary)' },
  danger: { flex: '1 1 auto', minWidth: 0, minHeight: 40, whiteSpace: 'nowrap', background: 'none', border: '1px solid rgba(232,82,75,0.5)', color: 'var(--bad)', borderRadius: 8, padding: '7px 10px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' },
  dangerFill: { background: '#B42F28', border: 'none', color: '#FFFFFF', borderRadius: 8, padding: '8px 14px', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' },
  backdrop: { ...modalBackdrop },
  modal: { ...modalSurface, width: 'min(460px, 100%)', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 },
  modalHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { margin: 0, fontSize: 21, fontWeight: 700, letterSpacing: -0.4, color: 'var(--text-primary)' },
  close: { background: 'none', border: 'none', color: 'var(--accent)', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, borderRadius: 8, fontSize: 16, cursor: 'pointer' },
  modalButtons: { display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 },
  choiceGrid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 },
  choice: { minHeight: 48, borderRadius: 10, border: '1px solid var(--border-strong)', background: 'none', color: 'var(--text-primary)', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', padding: '6px 10px' },
  choiceOn: { border: '1px solid var(--neon)', background: 'rgba(10,126,164,0.1)', color: 'var(--neon)', fontWeight: 800 },
  fieldLabel: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' },
  input: { width: '100%', boxSizing: 'border-box', background: 'var(--bg-inset)', border: '1px solid var(--border)', borderRadius: 8, padding: '0 11px', minHeight: 40, fontSize: 14, color: 'var(--text-primary)', fontFamily: 'inherit' },
  photoButton: { minHeight: 90, border: '1px dashed var(--border-strong)', borderRadius: 12, background: 'rgba(var(--ink-rgb), 0.04)', color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' },
  previewWrap: { display: 'flex', alignItems: 'center', gap: 12 },
  preview: { width: 90, height: 120, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' },
  pdfBadge: { fontSize: 13, color: 'var(--text-secondary)' },
  pickField: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', textAlign: 'left', cursor: 'pointer' },
  pickPanel: { marginTop: 6, background: 'var(--bg-inset)', border: '1px solid var(--border)', borderRadius: 10, padding: 8 },
  pickScroll: { maxHeight: 260, overflowY: 'auto' },
  pickHead: { margin: '8px 4px 2px', fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'none', color: 'var(--text-tertiary)' },
  pickRow: { display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', borderRadius: 8, padding: '8px 8px', color: 'var(--text-primary)', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' },
  pickRowOn: { background: 'rgba(10,126,164,0.1)' },
  pickCode: { color: 'var(--text-tertiary)', fontVariantNumeric: 'tabular-nums', marginRight: 4 },
  viewerImg: { width: '100%', maxHeight: '60vh', objectFit: 'contain', borderRadius: 10, background: '#000' },
  pdfOpen: { display: 'inline-block', padding: '12px 16px', border: '1px solid var(--border-strong)', borderRadius: 10, color: 'var(--neon)', fontWeight: 700, textDecoration: 'none' },
  addAccountRow: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  accountsScroll: { maxHeight: '50vh', overflowY: 'auto' },
};
