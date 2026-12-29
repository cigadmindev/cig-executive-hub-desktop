import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db } from '../firebaseConfig';
import { useAuth } from '../context/AuthContext';
import { useCustomLocations } from '../context/CustomLocationsContext';
import { brands } from '../data/mockData';
import { rowForJob } from '../data/accessMatrix';
import { PROGRAMS, allSkills } from '../data/trainingPrograms';
import { modalBackdrop, modalSurface } from '../theme/modal';
import { plainError } from '../lib/errors';

// Trainees (28 Dec 2026, Brenner and Cameron): who's in training, their
// trainer and how far along they are. Started by the GM or AGM there, Ronnie,
// Cameron (a GM) or an admin - not executives. Written by functions/trainees.js.
// PREVIEW ONLY (local dev): a made-up trainee for walking through the screens.
export const DEMO_TRAINEE = import.meta.env.DEV ? {
  id: 'demo', uid: 'demo-uid', name: 'Jordan Ellis', programId: 'manager', brandId: 'taste', locationId: 'taste-starkville', transferLocationId: 'sKJwgAZIDSVblXopvLPP',
  trainerUid: 'demo-trainer', trainerName: 'Cameron McQueen', startDate: '2026-12-07', status: 'active', daysLogged: 13,
  skillsDone: { 'W1: Tech Stack': true, 'W1: Nightly Report & Safe': true, 'W1: OpenTable & Reservations': true, 'W1: Host Stand': true, 'W1: Gift Cards & To-Go': true, 'W1: Private Dining': true, 'W2: Inventory': true, 'W2: Bank Run & Change Orders': true, 'W2: Table Setting & Marking': true, 'W2: Hosting with Trainer': true, 'W3: Receiving Liquor Orders': true },
  schedule: { '2026-12-28': { days: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-02'], shifts: { '2026-12-28': '10 AM – 4 PM' } } },
} : null;
export const DEMO_LOGS = import.meta.env.DEV ? [
  { date: '2026-12-28', week: 3, managerShift: '10 AM – 4 PM', trainerShift: '12 PM – Close', focus: ['Opening', 'Lunch Floor', 'Afternoon & Cuts'], skills: ['Receiving Liquor Orders'], otherFocus: '', notes: 'Ran the lunch floor on her own after 12:30. Needs more reps on cuts.', additional: '', byName: 'Cameron McQueen' },
  { date: '2026-12-26', week: 3, managerShift: '4 PM – Close', trainerShift: '4 PM – Close', focus: ['Dinner Floor', 'Closing'], skills: [], otherFocus: 'Private party of 40', notes: 'Strong close. Counted the safe with me.', additional: '', byName: 'Cameron McQueen' },
] : [];

export const call = (name, timeout) => httpsCallable(getFunctions(undefined, 'us-central1'), name, timeout ? { timeout } : undefined);
export const todayKey = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = (t) => p.find((x) => x.type === t).value;
  return g('year') + '-' + g('month') + '-' + g('day');
};
export const addDays = (key, n) => new Date(Date.parse(key + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const weekOf = (key) => addDays(key, -((new Date(key + 'T12:00:00Z').getUTCDay() + 6) % 7));
export const pretty = (key, opts = { month: 'short', day: 'numeric' }) => new Date(key + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });

const rowOf = (u) => (u?.role === 'admin' ? 'admin' : rowForJob(u?.job)?.id ?? null);
// May start trainees and pick trainers somewhere (the server checks the
// location too).
export const startsTrainees = (u) => ['admin', 'coo', 'gm', 'agm'].includes(rowOf(u)) || ['gm', 'agm'].includes(rowForJob(u?.alsoJob?.job)?.id);
export function mayStartAt(u, brandId, locationId, hasLocationAccess) {
  const row = rowOf(u);
  if (row === 'admin' || row === 'coo') return true;
  if (['gm', 'agm'].includes(row) && hasLocationAccess(u, brandId, locationId)) return true;
  return ['gm', 'agm'].includes(rowForJob(u?.alsoJob?.job)?.id) && u?.alsoJob?.locationId === locationId;
}

export function progressOf(t) {
  const p = PROGRAMS[t.programId];
  const days = t.daysLogged ?? 0;
  const total = p ? allSkills(p).length : 0;
  const skills = Object.keys(t.skillsDone ?? {}).length;
  const week = p ? Math.min(p.weeks, Math.floor(days / 5) + 1) : 1;
  return { days, target: p?.targetDays ?? 30, skills, total, week, pct: Math.min(100, Math.round((days / (p?.targetDays ?? 30)) * 100)) };
}

// Everyone the person may see: themselves, the people they train, and as a
// GM/AGM/Ronnie their restaurants' trainees (admins and executives: all).
export function useTrainees() {
  const { user } = useAuth();
  const [lists, setLists] = useState({});
  useEffect(() => {
    if (!user?.uid) return undefined;
    const row = rowOf(user);
    const all = user.role === 'admin' || user.role === 'executive';
    const mine = (user.permissions?.brandIds ?? []).slice(0, 30);
    const qs = { me: query(collection(db, 'trainees'), where('uid', '==', user.uid)), trainer: query(collection(db, 'trainees'), where('trainerUid', '==', user.uid)) };
    if (all) qs.all = collection(db, 'trainees');
    else if (['gm', 'agm', 'coo'].includes(row) && mine.length) qs.brands = query(collection(db, 'trainees'), where('brandId', 'in', mine));
    const offs = Object.entries(qs).map(([k, q]) => onSnapshot(q, (s) => setLists((l) => ({ ...l, [k]: s.docs.map((d) => ({ id: d.id, ...d.data() })) })), () => setLists((l) => ({ ...l, [k]: [] }))));
    return () => offs.forEach((o) => o());
  }, [user?.uid]);
  return useMemo(() => {
    const seen = new Map();
    Object.values(lists).flat().forEach((t) => { if (t.status !== 'removed') seen.set(t.id, t); });
    const list = [...seen.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return { loaded: Object.keys(lists).length > 0, mine: list.filter((t) => t.uid === user?.uid && t.status === 'active'), others: list.filter((t) => t.uid !== user?.uid) };
  }, [lists, user?.uid]);
}

export function Bar({ pct, height = 8 }) {
  return <span style={{ display: 'block', height, borderRadius: height / 2, background: 'rgba(var(--ink-rgb), 0.08)', overflow: 'hidden' }}><span style={{ display: 'block', height, width: pct + '%', borderRadius: height / 2, background: 'var(--neon)', transition: 'width .4s' }} /></span>;
}

export function TraineeCard({ t, placeName, self = false }) {
  const navigate = useNavigate();
  const g = progressOf(t);
  const done = t.status === 'complete';
  return (
    <button data-card="" style={S.tCard} onClick={() => navigate('/training/trainees/' + t.id)}>
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', width: '100%' }}>
        <span style={S.tName}>{self ? 'My training' : t.name}</span>
        <span style={{ ...S.tag, ...(done ? S.tagDone : {}) }}>{done ? 'Complete' : 'Week ' + g.week + ' of 6'}</span>
      </span>
      <span style={S.muted}>{PROGRAMS[t.programId]?.title} · {placeName(t.locationId)}{t.transferLocationId && t.transferLocationId !== t.locationId ? ' → ' + placeName(t.transferLocationId) : ''}</span>
      {self ? null : <span style={{ ...S.muted, margin: 0 }}>Trainer: {t.trainerName || '—'}</span>}
      <span style={{ width: '100%', marginTop: 10 }}><Bar pct={done ? 100 : g.pct} /></span>
      <span style={{ ...S.muted, fontSize: 12 }}>{g.days} of {g.target} training days · {g.skills} of {g.total} skills</span>
    </button>
  );
}

// The places someone may start a trainee at, as [{ id, brandId, label }].
export function useTrainingPlaces() {
  const { getByBrand } = useCustomLocations();
  return useMemo(() => brands.flatMap((b) => [...(b.locations ?? []), ...getByBrand(b.id)].map((l) => ({ id: l.id, brandId: b.id, label: b.name + ' · ' + l.name }))), [getByBrand]);
}

export function StartTraineeModal({ onClose, notify, onMade }) {
  const { user, activeUsers, hasLocationAccess } = useAuth();
  const places = useTrainingPlaces().filter((p) => mayStartAt(user, p.brandId, p.id, hasLocationAccess));
  const [loc, setLoc] = useState(places[0]?.id ?? '');
  const allPlaces = useTrainingPlaces();
  const [moveTo, setMoveTo] = useState('');
  const [uid, setUid] = useState('');
  const [trainerUid, setTrainerUid] = useState('');
  const [start, setStart] = useState(todayKey());
  const [busy, setBusy] = useState(false);
  const place = places.find((p) => p.id === loc);
  const people = (activeUsers ?? []).filter((u) => !u.isGhost && u.job !== 'Trainee' && u.job !== 'App Review').sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const here = (u) => place && (hasLocationAccess(u, place.brandId, place.id) || u.alsoJob?.locationId === place.id);
  const trainers = people.filter((u) => u.uid !== uid && u.role !== 'admin' && here(u));
  const save = async () => {
    if (!loc || !uid || !trainerUid) return notify('A few things missing', 'Pick the location, the person and their trainer.');
    setBusy(true);
    try {
      const r = await call('traineeStart')({ uid, programId: 'manager', locationId: loc, transferLocationId: moveTo || loc, trainerUid, startDate: start });
      onClose();
      onMade?.(r.data.id);
    } catch (err) {
      notify('Nothing was saved', plainError(err, 'Try again.'));
    } finally {
      setBusy(false);
    }
  };
  return createPortal(
    <div style={S.backdrop} onClick={() => !busy && onClose()}>
      <div style={S.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Start a trainee">
        <div style={S.modalTitle}>Start a trainee</div>
        <label style={S.label}>Program</label>
        <select style={S.input} value="manager" onChange={() => {}}><option value="manager">Manager Training · 6 weeks</option></select>
        <label style={S.label}>Training at</label>
        <select style={S.input} value={loc} onChange={(e) => { setLoc(e.target.value); setTrainerUid(''); }}>
          {places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <label style={S.label}>Will work at after training</label>
        <select style={S.input} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
          <option value="">Same place they train</option>
          {allPlaces.filter((p) => p.id !== loc).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <label style={S.label}>Trainee</label>
        <select style={S.input} value={uid} onChange={(e) => setUid(e.target.value)}>
          <option value="">Pick the new manager…</option>
          {people.filter(here).length ? <optgroup label="At this location">{people.filter(here).map((u) => <option key={u.uid} value={u.uid}>{u.name}{u.job ? ' · ' + u.job : ''}</option>)}</optgroup> : null}
          <optgroup label="Everyone else">{people.filter((u) => !here(u)).map((u) => <option key={u.uid} value={u.uid}>{u.name}{u.job ? ' · ' + u.job : ''}</option>)}</optgroup>
        </select>
        <label style={S.label}>Trainer</label>
        <select style={S.input} value={trainerUid} onChange={(e) => setTrainerUid(e.target.value)}>
          <option value="">Pick their trainer…</option>
          {trainers.map((u) => <option key={u.uid} value={u.uid}>{u.name}{u.job ? ' · ' + u.job : ''}</option>)}
        </select>
        <label style={S.label}>First training day</label>
        <input type="date" style={S.input} value={start} onChange={(e) => setStart(e.target.value)} />
        <p style={{ ...S.muted, margin: '0 0 14px' }}>The trainer is told straight away. Each Monday they tick the training days, and after each one they fill in the daily log.</p>
        <div style={S.btnRow}>
          <button style={S.ghost} disabled={busy} onClick={onClose}>Cancel</button>
          <button style={S.primary} disabled={busy} onClick={save}>{busy ? 'Starting…' : 'Start training'}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

const btn = { borderRadius: 999, padding: '10px 16px', fontWeight: 600, fontSize: 14, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit', minHeight: 40 };
export const S = {
  tCard: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, padding: '16px 18px', background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, boxShadow: 'var(--shadow-md)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', color: 'var(--text-primary)', width: '100%' },
  tName: { fontSize: 17, fontWeight: 700 },
  tag: { fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: 'rgba(10,126,164,0.1)', color: 'var(--neon)', whiteSpace: 'nowrap' },
  tagDone: { background: 'rgba(31,143,132,0.12)', color: '#167f76' },
  muted: { display: 'block', fontSize: 13, color: 'var(--text-secondary)', margin: '4px 0 0', lineHeight: 1.45 },
  ghost: { ...btn, background: 'rgba(var(--paper-rgb), 0.6)', border: '1px solid rgba(var(--ink-rgb), 0.12)', color: 'var(--text-primary)' },
  primary: { ...btn, background: 'var(--ink)', border: 'none', color: 'var(--ink-text)' },
  backdrop: { ...modalBackdrop },
  modal: { ...modalSurface, padding: 22, width: 'min(500px, 100%)' },
  modalTitle: { fontSize: 17, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 14px' },
  label: { display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)', marginBottom: 4 },
  input: { width: '100%', boxSizing: 'border-box', height: 40, borderRadius: 8, border: '1px solid var(--border-strong)', background: 'var(--bg-inset)', color: 'var(--text-primary)', padding: '0 10px', fontFamily: 'inherit', fontSize: 14, marginBottom: 12 },
  btnRow: { display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' },
};
