import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import PageHeader from '../../components/PageHeader';
import { useAuth } from '../../context/AuthContext';
import { useDialog } from '../../hooks/useDialog';
import { PROGRAMS, allSkills } from '../../data/trainingPrograms';
import { plainError } from '../../lib/errors';
import { DEMO_TRAINEE, DEMO_LOGS, call, todayKey, addDays, weekOf, pretty, progressOf, mayStartAt, useTrainingPlaces, Bar, S } from '../../components/Trainees';

// One trainee (28 Dec 2026): their progress, this week's training days, the
// daily log (Cameron's form, question for question) and finishing training.
// The trainee sees it read-only; their trainer and managers fill it in.
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function TraineeScreen() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, activeUsers, hasLocationAccess } = useAuth();
  const { dialogNode, notify, confirm } = useDialog();
  const places = useTrainingPlaces();
  const [t, setT] = useState(undefined);
  const [logs, setLogs] = useState([]);
  const [week, setWeek] = useState(weekOf(todayKey()));
  const [logging, setLogging] = useState(null);
  const [finishing, setFinishing] = useState(false);
  const [changing, setChanging] = useState(false);
  const [open, setOpen] = useState(null);

  const demo = id === 'demo' && DEMO_TRAINEE;
  useEffect(() => (demo ? setT(DEMO_TRAINEE) : onSnapshot(doc(db, 'trainees', id), (s) => setT(s.exists() ? { id: s.id, ...s.data() } : null), () => setT(null))), [id]);
  useEffect(() => (demo ? setLogs(DEMO_LOGS) : onSnapshot(collection(db, 'trainees', id, 'logs'), (s) => setLogs(s.docs.map((d) => d.data()).sort((a, b) => b.date.localeCompare(a.date))), () => setLogs([]))), [id]);
  const placeName = (lid) => places.find((p) => p.id === lid)?.label ?? '';

  const p = t ? PROGRAMS[t.programId] : null;
  const manages = t ? mayStartAt(user, t.brandId, t.locationId, hasLocationAccess) : false;
  const runs = t ? manages || user?.uid === t.trainerUid : false;
  const active = t?.status === 'active';
  const g = t ? progressOf(t) : null;
  const sched = t?.schedule?.[week] ?? null;
  const loggedDays = useMemo(() => new Set(logs.map((l) => l.date)), [logs]);

  const startLog = (date) => {
    const d = date || todayKey();
    const ex = logs.find((l) => l.date === d);
    const sh = t.schedule?.[weekOf(d)]?.shifts?.[d] ?? '';
    setLogging(ex ? { ...ex } : { date: d, week: g.week, managerShift: sh, trainerShift: '', focus: [], skills: [], otherFocus: '', notes: '', additional: '' });
  };
  useEffect(() => {
    const d = params.get('log');
    if (d && t && runs && active && !logging) { startLog(d); setParams({}, { replace: true }); }
  }, [t?.id, runs]);

  if (t === undefined) return <div style={P.page} />;
  if (t === null || !p) return <div style={P.page}><PageHeader back={{ to: '/training', label: 'Training' }} title="Trainee" /><p style={S.muted}>This trainee isn't here, or isn't one of yours.</p></div>;

  const toggleDay = async (d) => {
    const cur = new Set(sched?.days ?? []);
    cur.has(d) ? cur.delete(d) : cur.add(d);
    try { await call('traineeSchedule')({ id, week, days: [...cur], shifts: sched?.shifts ?? {} }); } catch (err) { notify('Nothing was saved', plainError(err, 'Try again.')); }
  };

  return (
    <div style={P.page}>
      <PageHeader back={{ to: '/training', label: 'Training' }} title={t.uid === user?.uid ? 'My training' : t.name} subtitle={p.title} plainCase
        actionLabel={runs && active ? '+ Log a training day' : undefined} onAction={() => startLog(null)} />

      <div style={P.where}>
        <span style={P.whereCell}><span style={P.whereLabel}>Training at</span><b>{placeName(t.locationId)}</b></span>
        <span style={P.arrow}>→</span>
        <span style={P.whereCell}><span style={P.whereLabel}>{active ? 'Will work at' : 'Works at'}</span><b>{placeName(active ? t.transferLocationId || t.locationId : t.finalLocationId || t.transferLocationId || t.locationId)}</b></span>
        {manages && active ? <button style={{ ...P.link, marginLeft: 'auto' }} onClick={() => setChanging(true)}>Change</button> : null}
      </div>

      <div style={P.card}>
        <div style={P.rowBetween}>
          <span><span style={P.big}>{active ? 'Week ' + g.week + ' of ' + p.weeks : 'Training complete'}</span><span style={S.muted}>{active ? p.weeksList[g.week - 1].title : 'Finished ' + (t.completedAt ? new Date(t.completedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '')}</span></span>
          <span style={{ textAlign: 'right' }}><span style={P.big}>{g.days}<span style={P.of}> / {g.target}</span></span><span style={S.muted}>training days</span></span>
        </div>
        <div style={{ margin: '12px 0 6px' }}><Bar pct={active ? g.pct : 100} height={10} /></div>
        <div style={P.rowBetween}>
          <span style={S.muted}>{g.skills} of {g.total} skills covered</span>
          <span style={S.muted}>Trainer: <b style={{ color: 'var(--text-primary)' }}>{t.trainerName || '—'}</b></span>
        </div>
        <div style={P.weeks}>
          {p.weeksList.map((w, i) => {
            const n = w.skills.filter((sk) => t.skillsDone?.['W' + (i + 1) + ': ' + sk]).length;
            return <span key={i} style={{ ...P.weekCell, ...(n === w.skills.length ? P.weekDone : i + 1 === g.week && active ? P.weekNow : {}) }}><b>Week {i + 1}</b><span>{w.title}</span><span>{n}/{w.skills.length} skills</span></span>;
          })}
        </div>
      </div>

      {active ? (
        <div style={P.card}>
          <div style={P.rowBetween}>
            <span style={P.h2}>Training days · week of {pretty(week)}</span>
            <span style={{ display: 'flex', gap: 6 }}>
              <button style={P.small} onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">‹</button>
              <button style={P.small} onClick={() => setWeek(weekOf(todayKey()))}>This week</button>
              <button style={P.small} onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">›</button>
            </span>
          </div>
          <p style={S.muted}>{runs ? 'Tap the days they train. The Hub reminds the trainer at 9 PM on a training day with no log, the GM at 9 AM the next morning, and Ronnie the day after.' : 'The days your trainer has set for this week.'}</p>
          <div style={P.days}>
            {DAYS.map((name, i) => {
              const d = addDays(week, i);
              const on = (sched?.days ?? []).includes(d);
              const done = loggedDays.has(d);
              return (
                <button key={d} disabled={!runs} onClick={() => toggleDay(d)} style={{ ...P.day, ...(on ? P.dayOn : {}), ...(done ? P.dayDone : {}), cursor: runs ? 'pointer' : 'default' }}>
                  <b>{name}</b><span>{pretty(d, { day: 'numeric' })}</span><span style={{ fontSize: 11 }}>{done ? 'Logged' : on ? 'Training' : 'Off'}</span>
                </button>
              );
            })}
          </div>
          {!sched && runs ? <p style={{ ...S.muted, color: 'var(--warning, #8a5a00)' }}>This week isn't set yet.</p> : null}
        </div>
      ) : null}

      <div style={P.card}>
        <span style={P.h2}>Daily logs</span>
        {logs.length === 0 ? <p style={S.muted}>No training days logged yet.</p> : logs.map((l) => (
          <div key={l.date} style={P.logRow}>
            <button style={P.logHead} onClick={() => setOpen(open === l.date ? null : l.date)}>
              <span><b>{pretty(l.date, { weekday: 'short', month: 'short', day: 'numeric' })}</b> · Week {l.week}</span>
              <span style={S.muted}>{l.focus.length + l.skills.length} covered · {l.byName}</span>
            </button>
            {open === l.date ? (
              <div style={P.logBody}>
                <p style={S.muted}>Manager shift: {l.managerShift || '—'} · Trainer shift: {l.trainerShift || '—'}</p>
                {l.focus.length ? <p style={S.muted}><b>Focus:</b> {l.focus.join(', ')}</p> : null}
                {l.skills.length ? <p style={S.muted}><b>New skills:</b> {l.skills.join(', ')}</p> : null}
                {l.otherFocus ? <p style={S.muted}><b>Other:</b> {l.otherFocus}</p> : null}
                {l.notes ? <p style={S.muted}><b>Trainer notes:</b> {l.notes}</p> : null}
                {l.additional ? <p style={S.muted}><b>Additional training:</b> {l.additional}</p> : null}
                {runs && active ? <button style={P.link} onClick={() => startLog(l.date)}>Edit this log</button> : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {manages ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
          {active ? <button style={S.primary} onClick={() => setFinishing(true)}>Complete training</button> : null}
          {t.driveFolderUrl ? <a style={{ ...S.ghost, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }} href={t.driveFolderUrl} target="_blank" rel="noreferrer">Training folder in Drive</a> : null}
          {user?.role === 'admin' && active ? <button style={{ ...S.ghost, color: 'var(--danger)' }} onClick={() => confirm({ title: 'Take ' + t.name + ' off training?', body: 'Only for a trainee started by mistake. Their logs stay in Drive.', confirmLabel: 'Take off', onConfirm: () => call('traineeRemove')({ id }).then(() => navigate('/training')).catch((err) => notify('Nothing was changed', plainError(err))) })}>Remove</button> : null}
        </div>
      ) : null}

      {logging ? <LogModal t={t} p={p} draft={logging} onClose={() => setLogging(null)} notify={notify} /> : null}
      {finishing ? <FinishModal t={t} places={places.filter((x) => mayStartAt(user, x.brandId, x.id, hasLocationAccess))} onClose={() => setFinishing(false)} notify={notify} /> : null}
      {changing ? <TrainerModal t={t} places={places} myPlaces={places.filter((x) => mayStartAt(user, x.brandId, x.id, hasLocationAccess))} people={(activeUsers ?? []).filter((u) => !u.isGhost && u.uid !== t.uid && u.role !== 'admin' && u.job !== 'Trainee' && (hasLocationAccess(u, t.brandId, t.locationId) || u.alsoJob?.locationId === t.locationId))} onClose={() => setChanging(false)} notify={notify} /> : null}
      {dialogNode}
    </div>
  );
}

function LogModal({ t, p, draft, onClose, notify }) {
  const [f, setF] = useState(draft);
  const [busy, setBusy] = useState(false);
  const wk = p.weeksList[f.week - 1];
  const tick = (key, v) => setF({ ...f, [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v] });
  const save = async () => {
    setBusy(true);
    try {
      await call('traineeLog', 120000)({ id: t.id, ...f, focus: f.focus.filter((x) => wk.focus.includes(x)), skills: f.skills.filter((x) => wk.skills.includes(x)) });
      onClose();
    } catch (err) {
      notify('Nothing was saved', plainError(err, 'Try again.'));
    } finally {
      setBusy(false);
    }
  };
  return createPortal(
    <div style={S.backdrop} onClick={() => !busy && onClose()}>
      <div style={{ ...S.modal, width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Daily training log">
        <div style={S.modalTitle}>Daily training log · {t.name}</div>
        <div style={P.two}>
          <span><label style={S.label}>Training day</label><input type="date" style={S.input} value={f.date} max={todayKey()} onChange={(e) => setF({ ...f, date: e.target.value })} /></span>
          <span><label style={S.label}>Week</label><select style={S.input} value={f.week} onChange={(e) => setF({ ...f, week: Number(e.target.value), skills: [] })}>{p.weeksList.map((w, i) => <option key={i} value={i + 1}>Week {i + 1} · {w.title}</option>)}</select></span>
        </div>
        <div style={P.two}>
          <span><label style={S.label}>Manager shift</label><input style={S.input} value={f.managerShift} placeholder="10 AM – 4 PM" onChange={(e) => setF({ ...f, managerShift: e.target.value })} /></span>
          <span><label style={S.label}>Trainer shift</label><input style={S.input} value={f.trainerShift} placeholder="12 PM – Close, or Off" onChange={(e) => setF({ ...f, trainerShift: e.target.value })} /></span>
        </div>
        <label style={S.label}>Focus covered (check each one covered today)</label>
        <div style={P.ticks}>{wk.focus.map((x) => <label key={x} style={P.tick}><input type="checkbox" checked={f.focus.includes(x)} onChange={() => tick('focus', x)} /> {x}</label>)}</div>
        <label style={S.label}>Week {f.week} new skills covered</label>
        <div style={P.ticks}>{wk.skills.map((x) => <label key={x} style={P.tick}><input type="checkbox" checked={f.skills.includes(x)} onChange={() => tick('skills', x)} /> {x}{t.skillsDone?.['W' + f.week + ': ' + x] ? <span style={P.prev}> · done before</span> : null}</label>)}</div>
        <label style={S.label}>Other focus covered</label>
        <input style={S.input} value={f.otherFocus} onChange={(e) => setF({ ...f, otherFocus: e.target.value })} />
        <label style={S.label}>Trainer notes</label>
        <textarea style={{ ...S.input, height: 80, padding: 10, resize: 'vertical' }} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <label style={S.label}>Additional training completed</label>
        <textarea style={{ ...S.input, height: 60, padding: 10, resize: 'vertical' }} value={f.additional} onChange={(e) => setF({ ...f, additional: e.target.value })} />
        <p style={{ ...S.muted, margin: '0 0 14px' }}>Saved as a PDF to their training folder in Drive. Counts as one of their {p.targetDays} training days.</p>
        <div style={S.btnRow}>
          <button style={S.ghost} disabled={busy} onClick={onClose}>Cancel</button>
          <button style={S.primary} disabled={busy} onClick={save}>{busy ? 'Filing…' : 'Save log'}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function FinishModal({ t, places, onClose, notify }) {
  const [loc, setLoc] = useState(t.transferLocationId || t.locationId || places[0]?.id || '');
  const [busy, setBusy] = useState(false);
  const g = progressOf(t);
  const save = async () => {
    setBusy(true);
    try { await call('traineeComplete', 120000)({ id: t.id, locationId: loc }); onClose(); } catch (err) { notify('Nothing was saved', plainError(err, 'Try again.')); } finally { setBusy(false); }
  };
  return createPortal(
    <div style={S.backdrop} onClick={() => !busy && onClose()}>
      <div style={S.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Complete training">
        <div style={S.modalTitle}>Complete {t.name}'s training</div>
        <p style={{ ...S.muted, margin: '0 0 12px' }}>{g.days} of {g.target} training days logged, {g.skills} of {g.total} skills covered.</p>
        <label style={S.label}>Where they'll work</label>
        <select style={S.input} value={loc} onChange={(e) => setLoc(e.target.value)}>{places.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <p style={{ ...S.muted, margin: '0 0 14px' }}>A certificate is added, and their training folder moves to that location's Staffing › Administrative Documentation, with a link to it in their own Staffing › Employee Files folder.</p>
        <div style={S.btnRow}>
          <button style={S.ghost} disabled={busy} onClick={onClose}>Cancel</button>
          <button style={S.primary} disabled={busy || !loc} onClick={save}>{busy ? 'Filing…' : 'Complete training'}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function TrainerModal({ t, people, places, myPlaces, onClose, notify }) {
  const [uid, setUid] = useState(t.trainerUid);
  const [loc, setLoc] = useState(t.locationId);
  const [moveTo, setMoveTo] = useState(t.transferLocationId || t.locationId);
  const [busy, setBusy] = useState(false);
  const changed = uid !== t.trainerUid || loc !== t.locationId || moveTo !== (t.transferLocationId || t.locationId);
  const save = async () => {
    setBusy(true);
    try { await call('traineeUpdate')({ id: t.id, trainerUid: uid, locationId: loc, transferLocationId: moveTo }); onClose(); } catch (err) { notify('Nothing was saved', plainError(err, 'Try again.')); } finally { setBusy(false); }
  };
  return createPortal(
    <div style={S.backdrop} onClick={() => !busy && onClose()}>
      <div style={S.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Change trainer">
        <div style={S.modalTitle}>Change {t.name}'s training</div>
        <label style={S.label}>Training at</label>
        <select style={S.input} value={loc} onChange={(e) => setLoc(e.target.value)}>{(myPlaces.some((x) => x.id === t.locationId) ? myPlaces : [places.find((x) => x.id === t.locationId), ...myPlaces].filter(Boolean)).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <label style={S.label}>Will work at after training</label>
        <select style={S.input} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>{places.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <label style={S.label}>Trainer</label>
        <select style={S.input} value={uid} onChange={(e) => setUid(e.target.value)}>{people.map((u) => <option key={u.uid} value={u.uid}>{u.name}{u.job ? ' · ' + u.job : ''}</option>)}</select>
        <div style={S.btnRow}>
          <button style={S.ghost} disabled={busy} onClick={onClose}>Cancel</button>
          <button style={S.primary} disabled={busy || !changed} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

const P = {
  page: { padding: '40px max(22px, min(48px, 4vw)) 56px', maxWidth: 1180 },
  card: { background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, padding: '16px 18px', marginBottom: 12, boxShadow: 'var(--shadow-md)' },
  where: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, padding: '14px 18px', marginBottom: 12, boxShadow: 'var(--shadow-md)', color: 'var(--text-primary)', fontSize: 15 },
  whereCell: { display: 'flex', flexDirection: 'column', gap: 2 },
  whereLabel: { fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)' },
  arrow: { fontSize: 20, color: 'var(--text-tertiary)' },
  rowBetween: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' },
  big: { display: 'block', fontSize: 22, fontWeight: 800, letterSpacing: -0.3, color: 'var(--text-primary)' },
  of: { fontSize: 15, fontWeight: 600, color: 'var(--text-secondary)' },
  h2: { fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' },
  link: { background: 'none', border: 'none', padding: 0, minHeight: 0, color: 'var(--neon)', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' },
  weeks: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 6, marginTop: 12 },
  weekCell: { display: 'flex', flexDirection: 'column', gap: 1, padding: '8px 10px', borderRadius: 12, background: 'rgba(var(--ink-rgb), 0.05)', fontSize: 12, color: 'var(--text-secondary)' },
  weekNow: { background: 'rgba(10,126,164,0.1)', color: 'var(--neon)' },
  weekDone: { background: 'rgba(31,143,132,0.12)', color: '#167f76' },
  small: { padding: '6px 12px', borderRadius: 999, border: '1px solid rgba(var(--ink-rgb), 0.12)', background: 'rgba(var(--paper-rgb), 0.6)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--text-primary)', minHeight: 0 },
  days: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6, marginTop: 10 },
  day: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, padding: '10px 4px', borderRadius: 14, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.5)', fontSize: 13, color: 'var(--text-secondary)', fontFamily: 'inherit', minHeight: 0 },
  dayOn: { background: 'var(--ink)', color: 'var(--ink-text)', border: 'none' },
  dayDone: { background: '#1f8f84', color: '#fff', border: 'none' },
  logRow: { borderTop: '1px solid var(--border)', marginTop: 8 },
  logHead: { display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', width: '100%', background: 'none', border: 'none', padding: '10px 0 2px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, color: 'var(--text-primary)', textAlign: 'left', minHeight: 0 },
  logBody: { padding: '0 0 10px' },
  two: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', columnGap: 12 },
  ticks: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 6, marginBottom: 14 },
  tick: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'var(--text-primary)', cursor: 'pointer' },
  prev: { fontSize: 12, color: 'var(--text-tertiary)' },
};
