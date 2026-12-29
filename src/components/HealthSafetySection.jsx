import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db } from '../firebaseConfig';
import { modalBackdrop, modalSurface } from '../theme/modal';
import { segTrack, segItem, segItemOn } from '../theme/segmented';
import { plainError } from '../lib/errors';
import ServSafeCard from './ServSafeCard';

// Health & safety records (Dec 2026, Brenner): each location's health
// inspections, pest control and grease trap visits, newest first, on its
// Operational POC page. Every location keeps its own health department and
// its own gap between pest control and grease trap visits. Written through
// functions/safetyRecords.js; the GM hears about a C grade or a missed visit,
// and Ronnie if it is still open three days later.

const call = (name, timeout) => httpsCallable(getFunctions(undefined, 'us-central1'), name, timeout ? { timeout } : undefined);
const KINDS = [
  { id: 'health', label: 'Health inspection', vendorItem: null },
  { id: 'pest', label: 'Pest control', vendorItem: 'Pest Control Co.' },
  { id: 'grease', label: 'Grease trap', vendorItem: 'Grease Trap' },
];
const GRADES = ['A', 'B', 'C'];
const DAY = 24 * 60 * 60 * 1000;
const todayKey = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t).value;
  return g('year') + '-' + g('month') + '-' + g('day');
};
const addDays = (key, n) => new Date(Date.parse(key + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
const pretty = (key, year = true) =>
  new Date(key + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
const readFile = (f) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Could not read ' + f.name + '.'));
    r.readAsDataURL(f);
  });

export default function HealthSafetySection({ brandId, locationId, contacts, canEdit, isAdmin, notify, confirm }) {
  const [visits, setVisits] = useState([]);
  const [settings, setSettings] = useState(null);
  const [logging, setLogging] = useState(null); // the form, or null
  const [editingSettings, setEditingSettings] = useState(null);
  const [fixing, setFixing] = useState(null); // { id, note }
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState({});

  useEffect(() => {
    const q = query(collection(db, 'safetyVisits'), where('brandId', '==', brandId), where('locationId', '==', locationId));
    return onSnapshot(q, (s) => setVisits(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => console.error('[safetyVisits] ' + e.code));
  }, [brandId, locationId]);
  useEffect(() => {
    const q = query(collection(db, 'safetySettings'), where('brandId', '==', brandId), where('locationId', '==', locationId));
    return onSnapshot(q, (s) => setSettings(s.docs[0]?.data() ?? {}), (e) => console.error('[safetySettings] ' + e.code));
  }, [brandId, locationId]);

  const byKind = useMemo(() => {
    const out = {};
    for (const k of KINDS) out[k.id] = visits.filter((v) => v.kind === k.id).sort((a, b) => (b.date + b.loggedAt).localeCompare(a.date + a.loggedAt));
    return out;
  }, [visits]);
  const today = todayKey();

  const companyFor = (k) => {
    if (k.id === 'health') return settings?.healthAgency || (canEdit ? 'Add the health department in Settings' : '');
    const c = (contacts ?? []).find((x) => x.item === k.vendorItem);
    const bits = [c?.vendor, c?.contactNameNumber].filter((x) => x && String(x).trim());
    return bits.length ? bits.join(' · ') : 'Not filled in below yet';
  };

  const openLog = (kind = 'health') => setLogging({ kind, date: today, grade: '', summary: '', notes: '', file: null });
  const saveLog = async () => {
    const f = logging;
    if (f.kind === 'health' && !f.grade) return notify('Pick the grade', 'Choose the letter grade the inspector gave.');
    if (f.file && f.file.size > 7 * 1024 * 1024) return notify('That file is too big', 'Keep it under 7 MB. A photo of the report is fine.');
    setBusy(true);
    try {
      const file = f.file ? { name: f.file.name, mimeType: f.file.type, dataBase64: await readFile(f.file) } : null;
      await call('safetyLogVisit', 120000)({ locationId, kind: f.kind, date: f.date, grade: f.kind === 'health' ? f.grade : null, summary: f.summary, notes: f.notes, file });
      setLogging(null);
      if (f.kind === 'health' && f.grade === 'C') notify('Logged', "The GM has been told. Once the items are fixed, press Mark fixed. If it's still open in 3 days, Ronnie hears about it.");
    } catch (err) {
      notify('Nothing was saved', plainError(err, 'Try again.'));
    } finally {
      setBusy(false);
    }
  };
  const saveSettings = async () => {
    setBusy(true);
    try {
      await call('safetySaveSettings')({ locationId, ...editingSettings });
      setEditingSettings(null);
    } catch (err) {
      notify('Nothing was saved', plainError(err, 'Try again.'));
    } finally {
      setBusy(false);
    }
  };
  const saveFixed = async () => {
    setBusy(true);
    try {
      await call('safetyMarkFixed')({ id: fixing.id, note: fixing.note });
      setFixing(null);
    } catch (err) {
      notify('Nothing was saved', plainError(err, 'Try again.'));
    } finally {
      setBusy(false);
    }
  };
  const remove = (v) =>
    confirm({
      title: 'Take this visit off?',
      body: pretty(v.date) + ' · ' + (KINDS.find((k) => k.id === v.kind)?.label ?? '') + '. Any report stays in Drive.',
      confirmLabel: 'Take it off',
      onConfirm: () => call('safetyRemoveVisit')({ id: v.id }).catch((err) => notify('Nothing was changed', plainError(err))),
    });

  return (
    <div id="health-safety" style={s.section}>
      <div style={s.head}>
        <div style={{ minWidth: 0 }}>
          <div style={s.title}>Health &amp; safety</div>
          <div style={s.sub}>Every inspection and service visit, newest first. Reports are filed to this location's Drive.</div>
        </div>
        {canEdit ? (
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button style={s.ghost} onClick={() => setEditingSettings({ healthAgency: settings?.healthAgency ?? '', pestEveryDays: settings?.pestEveryDays ?? '', greaseEveryDays: settings?.greaseEveryDays ?? '' })}>Settings</button>
            <button style={s.primary} onClick={() => openLog()}>+ Log a visit</button>
          </div>
        ) : null}
      </div>

      <div style={s.grid}>
        {KINDS.map((k) => {
          const list = byKind[k.id];
          const last = list[0];
          const every = k.id === 'health' ? null : settings?.[k.id + 'EveryDays'];
          const due = every && last ? addDays(last.date, every) : null;
          const late = due && today > due;
          const failed = list.filter((v) => v.grade === 'C' && !v.fixedAt);
          const shown = showAll[k.id] ? list : list.slice(0, 4);
          return (
            <div key={k.id} style={s.card}>
              <div style={s.cardTitle}>{k.label}</div>
              <div style={s.company}>{companyFor(k)}</div>
              <div style={s.chips}>
                {last ? (
                  <span style={{ ...s.chip, ...(last.grade === 'C' ? s.chipBad : last.grade ? s.chipGood : {}) }}>
                    Last: {last.grade ? last.grade + ' · ' : ''}{pretty(last.date, false)}
                  </span>
                ) : (
                  <span style={s.chip}>Nothing logged yet</span>
                )}
                {due ? <span style={{ ...s.chip, ...(late ? s.chipBad : s.chipWarn) }}>{late ? 'Past due since ' : 'Next due '}{pretty(due, false)}</span> : null}
                {k.id !== 'health' && !every && canEdit ? <span style={s.chip}>No gap set</span> : null}
              </div>
              {failed.map((v) => (
                <div key={v.id} style={s.failBox}>
                  <span>C grade on {pretty(v.date, false)}. Not marked fixed yet.</span>
                  {canEdit ? <button style={s.fixBtn} onClick={() => setFixing({ id: v.id, note: '' })}>Mark fixed</button> : null}
                </div>
              ))}
              {list.length ? (
                <div style={s.history}>
                  {shown.map((v, i) => (
                    <div key={v.id} style={{ ...s.histRow, color: i === 0 ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap' }}>
                        <span>{pretty(v.date)}{v.grade ? ' · ' + v.grade : ''}{v.summary ? ' · ' + v.summary : ''}</span>
                        {v.fileUrl ? <a href={v.fileUrl} target="_blank" rel="noreferrer" style={s.link}>Report</a> : null}
                        {isAdmin ? <button style={s.removeLink} onClick={() => remove(v)}>Remove</button> : null}
                      </div>
                      {v.notes ? <div style={s.note}>{v.notes}</div> : null}
                      {v.fixedAt ? <div style={s.note}>Fixed{v.fixedByName ? ' · ' + v.fixedByName : ''}{v.fixedNote ? ' · ' + v.fixedNote : ''}</div> : null}
                      <div style={s.by}>Logged by {v.loggedByName || 'someone'}</div>
                    </div>
                  ))}
                  {list.length > 4 ? (
                    <button style={s.more} onClick={() => setShowAll({ ...showAll, [k.id]: !showAll[k.id] })}>
                      {showAll[k.id] ? 'Show fewer' : 'Show all ' + list.length}
                    </button>
                  ) : null}
                </div>
              ) : canEdit ? (
                <button style={s.more} onClick={() => openLog(k.id)}>Log the last visit</button>
              ) : null}
            </div>
          );
        })}
      </div>

      <ServSafeCard brandId={brandId} locationId={locationId} canEdit={canEdit} notify={notify} confirm={confirm} />

      {logging ? createPortal(
        <div style={s.backdrop} onClick={() => !busy && setLogging(null)}>
          <div style={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Log a visit">
            <div style={s.modalTitle}>Log a visit</div>
            <div style={{ ...segTrack, display: 'flex', width: '100%', marginBottom: 14 }} role="radiogroup" aria-label="Type">
              {KINDS.map((k) => (
                <button key={k.id} type="button" role="radio" aria-checked={logging.kind === k.id} style={{ ...(logging.kind === k.id ? { ...segItem, ...segItemOn } : segItem), flex: 1 }} onClick={() => setLogging({ ...logging, kind: k.id })}>
                  {k.label}
                </button>
              ))}
            </div>
            <label style={s.label}>Date of the visit</label>
            <input type="date" style={s.input} value={logging.date} max={today} onChange={(e) => setLogging({ ...logging, date: e.target.value })} />
            {logging.kind === 'health' ? (
              <>
                <label style={s.label}>Grade</label>
                <div style={{ ...segTrack, marginBottom: 12 }} role="radiogroup" aria-label="Grade">
                  {GRADES.map((g) => (
                    <button key={g} type="button" role="radio" aria-checked={logging.grade === g} style={{ ...(logging.grade === g ? { ...segItem, ...segItemOn } : segItem), minWidth: 56 }} onClick={() => setLogging({ ...logging, grade: g })}>
                      {g}
                    </button>
                  ))}
                </div>
                {logging.grade === 'C' ? <p style={s.warnText}>A C grade tells the GM now, and Ronnie if it isn't marked fixed within 3 days.</p> : null}
              </>
            ) : (
              <>
                <label style={s.label}>What was done</label>
                <input style={s.input} value={logging.summary} maxLength={200} placeholder={logging.kind === 'pest' ? 'Monthly service' : 'Pumped, 1,000 gal'} onChange={(e) => setLogging({ ...logging, summary: e.target.value })} />
              </>
            )}
            <label style={s.label}>Notes (optional)</label>
            <textarea style={{ ...s.input, height: 72, padding: 10, resize: 'vertical' }} value={logging.notes} maxLength={2000} placeholder="Anything the inspector or tech pointed out" onChange={(e) => setLogging({ ...logging, notes: e.target.value })} />
            <label style={s.label}>Report (optional, photo or PDF)</label>
            <input type="file" accept="image/*,application/pdf" style={{ fontSize: 13, marginBottom: 16 }} onChange={(e) => setLogging({ ...logging, file: e.target.files?.[0] ?? null })} />
            <div style={s.actions}>
              <button style={s.ghost} disabled={busy} onClick={() => setLogging(null)}>Cancel</button>
              <button style={s.primary} disabled={busy} onClick={saveLog}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}

      {editingSettings ? createPortal(
        <div style={s.backdrop} onClick={() => !busy && setEditingSettings(null)}>
          <div style={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Health and safety settings">
            <div style={s.modalTitle}>Settings for this location</div>
            <label style={s.label}>Health department</label>
            <input style={s.input} value={editingSettings.healthAgency} maxLength={120} placeholder="MS State Dept. of Health" onChange={(e) => setEditingSettings({ ...editingSettings, healthAgency: e.target.value })} />
            <label style={s.label}>Pest control is due every … days</label>
            <input type="number" min="1" max="730" style={s.input} value={editingSettings.pestEveryDays} placeholder="30" onChange={(e) => setEditingSettings({ ...editingSettings, pestEveryDays: e.target.value })} />
            <label style={s.label}>Grease trap is due every … days</label>
            <input type="number" min="1" max="730" style={s.input} value={editingSettings.greaseEveryDays} placeholder="90" onChange={(e) => setEditingSettings({ ...editingSettings, greaseEveryDays: e.target.value })} />
            <p style={s.hint}>Counted from the last visit logged. Leave a gap empty and nobody is reminded. The companies come from this location's contacts below.</p>
            <div style={s.actions}>
              <button style={s.ghost} disabled={busy} onClick={() => setEditingSettings(null)}>Cancel</button>
              <button style={s.primary} disabled={busy} onClick={saveSettings}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}

      {fixing ? createPortal(
        <div style={s.backdrop} onClick={() => !busy && setFixing(null)}>
          <div style={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Mark fixed">
            <div style={s.modalTitle}>Mark the inspection items fixed</div>
            <label style={s.label}>What was fixed (optional)</label>
            <textarea style={{ ...s.input, height: 72, padding: 10, resize: 'vertical' }} value={fixing.note} maxLength={500} onChange={(e) => setFixing({ ...fixing, note: e.target.value })} />
            <div style={s.actions}>
              <button style={s.ghost} disabled={busy} onClick={() => setFixing(null)}>Cancel</button>
              <button style={s.primary} disabled={busy} onClick={saveFixed}>{busy ? 'Saving…' : 'Mark fixed'}</button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}
    </div>
  );
}

const s = {
  section: { background: 'var(--bg-card)', borderRadius: 24, padding: '16px 16px 14px', marginBottom: 16 },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', padding: '0 4px 12px', borderBottom: '1px solid var(--border)', marginBottom: 12 },
  title: { fontSize: 18, fontWeight: 700, color: 'var(--text-primary)', letterSpacing: -0.3 },
  sub: { fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 },
  card: { border: '1px solid rgba(var(--ink-rgb), 0.08)', borderRadius: 16, padding: 14, background: 'rgba(var(--paper-rgb), 0.35)', minWidth: 0 },
  cardTitle: { fontSize: 14.5, fontWeight: 700, color: 'var(--text-primary)' },
  company: { fontSize: 12.5, color: 'var(--text-secondary)', margin: '2px 0 8px', overflowWrap: 'anywhere' },
  chips: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 },
  chip: { fontSize: 12, fontWeight: 600, padding: '3px 9px', borderRadius: 999, background: 'rgba(var(--ink-rgb), 0.06)', color: 'var(--text-secondary)' },
  chipGood: { background: 'rgba(40,160,90,0.14)', color: 'var(--success, #1f7a45)' },
  chipWarn: { background: 'rgba(220,160,30,0.16)', color: 'var(--warning, #8a5a00)' },
  chipBad: { background: 'rgba(220,60,60,0.14)', color: 'var(--danger)' },
  failBox: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--danger)', background: 'rgba(220,60,60,0.08)', borderRadius: 10, padding: '8px 10px', marginBottom: 8 },
  fixBtn: { fontSize: 12, fontWeight: 700, border: 'none', borderRadius: 999, padding: '5px 12px', background: 'var(--danger)', color: '#fff', cursor: 'pointer', fontFamily: 'inherit', minHeight: 0 },
  history: { borderTop: '1px solid var(--border)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 6 },
  histRow: { fontSize: 12.5, lineHeight: 1.45 },
  note: { fontSize: 12, color: 'var(--text-secondary)', overflowWrap: 'anywhere' },
  by: { fontSize: 11, color: 'var(--text-tertiary)' },
  link: { fontSize: 12, fontWeight: 600, color: 'var(--neon)' },
  removeLink: { background: 'none', border: 'none', padding: 0, minHeight: 0, color: 'var(--danger)', fontSize: 11.5, cursor: 'pointer', fontFamily: 'inherit' },
  more: { alignSelf: 'flex-start', background: 'none', border: 'none', padding: '4px 0', minHeight: 0, color: 'var(--neon)', fontWeight: 600, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' },
  ghost: { background: 'rgba(var(--paper-rgb), 0.6)', border: '1px solid rgba(var(--ink-rgb), 0.1)', color: 'var(--text-primary)', borderRadius: 999, padding: '9px 14px', fontWeight: 600, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit', minHeight: 38 },
  primary: { background: 'var(--ink)', border: 'none', color: 'var(--ink-text)', borderRadius: 999, padding: '9px 16px', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit', minHeight: 38 },
  backdrop: { ...modalBackdrop },
  modal: { ...modalSurface, padding: 22, width: 'min(480px, 100%)' },
  modalTitle: { fontSize: 17, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 14px' },
  label: { display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)', marginBottom: 4 },
  input: { width: '100%', boxSizing: 'border-box', height: 40, borderRadius: 8, border: '1px solid var(--border-strong)', background: 'var(--bg-inset)', color: 'var(--text-primary)', padding: '0 10px', fontFamily: 'inherit', fontSize: 14, marginBottom: 12 },
  hint: { fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 14px' },
  warnText: { fontSize: 12.5, color: 'var(--danger)', margin: '-4px 0 12px' },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: 8 },
};
