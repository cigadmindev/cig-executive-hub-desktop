import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db } from '../firebaseConfig';
import { useAuth } from '../context/AuthContext';
import { modalBackdrop, modalSurface } from '../theme/modal';
import { plainError } from '../lib/errors';

// ServSafe (28 Dec 2026, Brenner): every manager's certificate at this
// location, with when it runs out and a copy, ready when the inspector asks.
// The GM hears 30 days before one runs out, and again (then Ronnie) once it
// has (functions/safetyRecords.js).
const call = (name, timeout) => httpsCallable(getFunctions(undefined, 'us-central1'), name, timeout ? { timeout } : undefined);
const todayKey = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t).value;
  return g('year') + '-' + g('month') + '-' + g('day');
};
const addDays = (key, n) => new Date(Date.parse(key + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const pretty = (key) => new Date(key + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const readFile = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = () => rej(new Error('Could not read the file.')); r.readAsDataURL(f); });

export default function ServSafeCard({ brandId, locationId, canEdit, notify, confirm }) {
  const { activeUsers, hasLocationAccess } = useAuth();
  const [certs, setCerts] = useState(null);
  const [editing, setEditing] = useState(null); // { id?, personName, personUid, expires, file }
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const q = query(collection(db, 'safetyServsafe'), where('brandId', '==', brandId), where('locationId', '==', locationId));
    return onSnapshot(q, (s) => setCerts(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.expires.localeCompare(b.expires))), () => setCerts([]));
  }, [brandId, locationId]);
  // Managers here, offered as names; anyone else can be typed.
  const people = useMemo(() => (activeUsers ?? []).filter((u) => !u.isGhost && u.role !== 'admin' && u.job !== 'Trainee' && (hasLocationAccess?.(u, brandId, locationId) || u.alsoJob?.locationId === locationId)), [activeUsers, brandId, locationId]);
  const today = todayKey();

  const save = async () => {
    const e = editing;
    if (!e.personName.trim()) return notify('Whose certificate?', 'Pick or type the manager.');
    if (!e.expires) return notify('When does it run out?', 'The expiry date is on the certificate.');
    if (e.file && e.file.size > 7 * 1024 * 1024) return notify('That file is too big', 'Keep it under 7 MB.');
    setBusy(true);
    try {
      const file = e.file ? { name: e.file.name, mimeType: e.file.type, dataBase64: await readFile(e.file) } : null;
      const match = people.find((u) => u.name === e.personName.trim());
      await call('safetyServsafeSave', 120000)({ id: e.id ?? null, locationId, personName: e.personName.trim(), personUid: match?.uid ?? null, expires: e.expires, file });
      setEditing(null);
    } catch (err) {
      notify('Nothing was saved', plainError(err, 'Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={s.card}>
      <div style={s.head}>
        <div>
          <div style={s.title}>ServSafe · managers</div>
          <div style={s.sub}>Each manager's certificate and when it runs out. The GM hears 30 days before.</div>
        </div>
        {canEdit ? <button style={s.ghost} onClick={() => setEditing({ personName: '', expires: '', file: null })}>+ Add certificate</button> : null}
      </div>
      {certs === null ? null : certs.length === 0 ? <div style={s.empty}>No certificates yet.</div> : certs.map((c) => {
        const out = today > c.expires;
        const soon = !out && addDays(today, 30) >= c.expires;
        return (
          <div key={c.id} style={s.row}>
            <span style={{ flex: '1 1 160px', minWidth: 0 }}>
              <span style={s.name}>{c.personName}</span>
              <span style={{ ...s.chip, ...(out ? s.bad : soon ? s.warn : s.good) }}>{out ? 'Ran out ' : soon ? 'Runs out ' : 'Good until '}{pretty(c.expires)}</span>
            </span>
            <span style={s.actions}>
              {c.fileUrl ? <a href={c.fileUrl} target="_blank" rel="noreferrer" style={s.link}>Certificate</a> : <span style={s.muted}>No copy yet</span>}
              {canEdit ? <button style={s.linkBtn} onClick={() => setEditing({ id: c.id, personName: c.personName, expires: '', file: null })}>Renewed</button> : null}
              {canEdit ? <button style={{ ...s.linkBtn, color: 'var(--danger)' }} onClick={() => confirm({ title: 'Take off ' + c.personName + "'s certificate?", body: 'For someone who no longer works here. The copy stays in Drive.', confirmLabel: 'Take it off', onConfirm: () => call('safetyServsafeRemove')({ id: c.id }).catch((err) => notify('Nothing was changed', plainError(err))) })}>Remove</button> : null}
            </span>
          </div>
        );
      })}
      {editing ? createPortal(
        <div style={s.backdrop} onClick={() => !busy && setEditing(null)}>
          <div style={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="ServSafe certificate">
            <div style={s.modalTitle}>{editing.id ? 'Renewed certificate' : 'Add a ServSafe certificate'}</div>
            <label style={s.label}>Manager</label>
            <input style={s.input} list="servsafe-people" value={editing.personName} disabled={!!editing.id} placeholder="Start typing a name" onChange={(e) => setEditing({ ...editing, personName: e.target.value })} />
            <datalist id="servsafe-people">{people.map((u) => <option key={u.uid} value={u.name} />)}</datalist>
            <label style={s.label}>Runs out on</label>
            <input type="date" style={s.input} value={editing.expires} min={addDays(today, -3650)} onChange={(e) => setEditing({ ...editing, expires: e.target.value })} />
            <label style={s.label}>Copy of the certificate (photo or PDF{editing.id ? '' : ', optional'})</label>
            <input type="file" accept="image/*,application/pdf" style={{ fontSize: 13, marginBottom: 16 }} onChange={(e) => setEditing({ ...editing, file: e.target.files?.[0] ?? null })} />
            <div style={s.btnRow}>
              <button style={s.ghost} disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
              <button style={s.primary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}
    </div>
  );
}

const btn = { borderRadius: 999, padding: '9px 14px', fontWeight: 600, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit', minHeight: 38 };
const s = {
  card: { border: '1px solid rgba(var(--ink-rgb), 0.08)', borderRadius: 16, padding: 14, background: 'rgba(var(--paper-rgb), 0.35)', marginTop: 12 },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', marginBottom: 6 },
  title: { fontSize: 14.5, fontWeight: 700, color: 'var(--text-primary)' },
  sub: { fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 },
  empty: { fontSize: 12.5, color: 'var(--text-secondary)', padding: '6px 0' },
  row: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '9px 0', borderTop: '1px solid var(--border)' },
  name: { display: 'block', fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 3 },
  chip: { display: 'inline-block', fontSize: 12, fontWeight: 600, padding: '2px 9px', borderRadius: 999, background: 'rgba(var(--ink-rgb), 0.06)', color: 'var(--text-secondary)' },
  good: { background: 'rgba(40,160,90,0.14)', color: 'var(--success, #1f7a45)' },
  warn: { background: 'rgba(220,160,30,0.16)', color: 'var(--warning, #8a5a00)' },
  bad: { background: 'rgba(220,60,60,0.14)', color: 'var(--danger)' },
  actions: { display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' },
  link: { fontSize: 12.5, fontWeight: 600, color: 'var(--neon)' },
  linkBtn: { background: 'none', border: 'none', padding: 0, minHeight: 0, color: 'var(--neon)', fontWeight: 600, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' },
  muted: { fontSize: 12, color: 'var(--text-tertiary)' },
  ghost: { ...btn, background: 'rgba(var(--paper-rgb), 0.6)', border: '1px solid rgba(var(--ink-rgb), 0.1)', color: 'var(--text-primary)' },
  primary: { ...btn, background: 'var(--ink)', border: 'none', color: 'var(--ink-text)', fontWeight: 700 },
  backdrop: { ...modalBackdrop },
  modal: { ...modalSurface, padding: 22, width: 'min(460px, 100%)' },
  modalTitle: { fontSize: 17, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 14px' },
  label: { display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)', marginBottom: 4 },
  input: { width: '100%', boxSizing: 'border-box', height: 40, borderRadius: 8, border: '1px solid var(--border-strong)', background: 'var(--bg-inset)', color: 'var(--text-primary)', padding: '0 10px', fontFamily: 'inherit', fontSize: 14, marginBottom: 12 },
  btnRow: { display: 'flex', justifyContent: 'flex-end', gap: 8 },
};
