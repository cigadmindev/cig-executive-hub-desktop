import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { doc, onSnapshot, setDoc, collection } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db } from '../../firebaseConfig';
import { useAuth } from '../../context/AuthContext';
import { useHubConfig } from '../../context/HubConfigContext';
import { useCustomLocations } from '../../context/CustomLocationsContext';
import { brands } from '../../data/mockData';
import { JOB_OPTIONS } from '../../context/EventRequestsContext';
import { courseDays, TRAINING_DAYS, DAYS_WORD, PASS_MARK, TRAINING_MANAGER_JOBS } from '../../data/training';
import PageHeader from '../../components/PageHeader';
import { modalBackdrop, modalSurface } from '../../theme/modal';
import { plainError } from '../../lib/errors';
import { fmtDay } from '../../lib/dates';
import { useDialog } from '../../hooks/useDialog';
import { useTrainingDocs, DocCard, UploadModal, S as DS } from '../../components/TrainingDocs';

// TASTE BACK-OF-HOUSE TRAINING (Dec 2026), from the approved mockup: the
// six days, a video player that won't skip ahead, the day's quiz, results,
// the certificate, and the trainees list for managers.
// Locked to admins until an admin opens it in Hub Editor › Training.
const call = (name, data) => httpsCallable(getFunctions(undefined, 'us-central1'), name)(data).then((r) => r.data);

export function useTrainingAccess() {
  const { user, hasBrandAccess } = useAuth();
  const { docs } = useHubConfig();
  const open = docs.training?.open === true;
  const isAdmin = user?.role === 'admin';
  const isTrainee = user?.job === 'Trainee';
  const canTrain = isAdmin || (open && (isTrainee || hasBrandAccess(user, 'taste')));
  const canManage = isAdmin || (open && TRAINING_MANAGER_JOBS.includes(user?.job));
  const isLead = isAdmin || user?.role === 'executive';
  const seesTaste = isLead || isTrainee || hasBrandAccess(user, 'taste');
  return { open, isAdmin, isLead, isTrainee, canTrain, canManage, seesTaste };
}

export default function TrainingScreen({ standalone = false }) {
  const { user } = useAuth();
  const { docs } = useHubConfig();
  const access = useTrainingAccess();
  const days = courseDays(docs.training);
  const [tab, setTab] = useState(access.isTrainee ? 'mine' : access.canManage ? 'trainees' : 'mine');
  const [progress, setProgress] = useState(null);
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState(null); // { day } | { day, video } | { day, quiz } | { day, result }
  const [addingDoc, setAddingDoc] = useState(false);
  const { dialogNode, notify } = useDialog();

  useEffect(() => {
    if (!user?.uid) return undefined;
    return onSnapshot(doc(db, 'trainingProgress', user.uid), (s) => setProgress(s.exists() ? s.data() : {}), () => setProgress({}));
  }, [user?.uid]);

  // Taste's page (21 Dec 2026): its documents are open to everyone at Taste
  // (and admins, executives and trainees) even while the course is locked.
  if (!access.seesTaste) return standalone ? <Locked /> : <Navigate to="/training" replace />;
  const courseOk = access.canTrain || access.canManage;

  const p = progress ?? {};
  const passed = (n) => !!p.days?.[n]?.passed;
  const unlocked = (n) => access.isAdmin || n === 1 || passed(n - 1);
  const current = Array.from({ length: TRAINING_DAYS }, (_, i) => i + 1).find((n) => !passed(n)) ?? TRAINING_DAYS;

  if (view?.video) return <VideoView day={view.day} video={view.video} progress={p} uid={user.uid} onBack={() => setView({ day: view.day })} />;
  if (view?.quiz) return <QuizView day={view.day} onBack={() => setView({ day: view.day })} onDone={(result) => setView({ day: view.day, result })} />;
  if (view?.result) return <ResultView day={view.day} result={view.result} onBack={() => setView(null)} onRetake={() => setView({ day: view.day, quiz: true })} />;
  if (view?.day) return <DayView n={view.day} day={days[view.day - 1]} progress={p} isAdmin={access.isAdmin} onBack={() => setView(null)} onVideo={(v) => setView({ day: view.day, video: v })} onQuiz={() => setView({ day: view.day, quiz: true })} />;

  return (
    <div style={S.page}>
      <PageHeader back={standalone ? null : { to: '/training', label: 'Training' }} title={standalone ? 'Training' : 'Taste Italian Kitchen'} subtitle={standalone ? 'Taste Italian Kitchen' : 'Training'} plainCase
        extras={access.isLead && !standalone ? <button style={S.ghost} onClick={() => setAddingDoc(true)}>+ Add document</button> : null}
        actionLabel={courseOk && tab === 'trainees' && access.canManage && !access.isTrainee ? '+ New trainee' : undefined} onAction={() => setAdding(true)} />
      <ReadFirst standalone={standalone} isLead={access.isLead} notify={notify} />
      {addingDoc ? <UploadModal title="Add a Taste document" sections={[['taste', 'Taste Italian Kitchen']]} defaultScope="taste" notify={notify} onClose={() => setAddingDoc(false)}
        onSave={({ scope, title, note, file }) => httpsCallable(getFunctions(undefined, 'us-central1'), 'trainingDocAdd', { timeout: 120000 })({ scope, title, note, file })} /> : null}
      {dialogNode}
      <p style={DS.section}>Back-of-house course</p>
      {!courseOk ? <div style={S.card}><h2 style={S.h2}>The course isn't open yet</h2><p style={S.muted}>The back-of-house videos and quizzes will show here once they're ready.</p></div> : null}
      {courseOk && !access.open ? <div style={S.notice}>Only admins can see the course until it's opened in Hub Editor › Training.</div> : null}
      {courseOk && access.canManage && !access.isTrainee ? (
        <div style={S.tabs}>
          {[['trainees', 'Trainees'], ['mine', access.isAdmin ? 'Preview the course' : 'Take the course']].map(([k, l]) => (
            <button key={k} style={{ ...S.tab, ...(tab === k ? S.tabOn : {}) }} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      ) : null}
      {!courseOk ? null : tab === 'trainees' && access.canManage ? <Trainees adding={adding} setAdding={setAdding} /> : (
        <>
          <div style={S.card}>
            <h2 style={S.h2}>{TRAINING_DAYS}-day kitchen training</h2>
            <p style={S.muted}>Watch each video all the way through, then pass the day's quiz ({PASS_MARK}% or better) to unlock the next day.</p>
            <div style={{ ...S.row, borderTop: 'none', paddingBottom: 0 }}>
              <b style={{ fontSize: 14 }}>{passed(TRAINING_DAYS) ? `All ${TRAINING_DAYS} days done` : `Day ${current} of ${TRAINING_DAYS}`}</b>
              {p.startedAt ? <span style={S.muted}>Started {fmtDay(p.startedAt)}</span> : null}
            </div>
          </div>
          {p.certificate ? <CertificateCard uid={user.uid} /> : null}
          {days.map((d, i) => {
            const n = i + 1;
            const done = passed(n);
            const open = unlocked(n);
            const vids = d.videos.filter((v) => v.path);
            const watched = vids.filter((v) => p.watched?.[v.id]).length;
            return (
              <button key={n} data-card="" style={{ ...S.day, opacity: open ? 1 : 0.6 }} disabled={!open} onClick={() => setView({ day: n })}>
                <span style={{ ...S.dayIcon, ...(done ? S.dayDone : open ? S.dayNow : {}) }}>{done ? '✓' : open ? n : '🔒'}</span>
                <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <span style={{ ...S.dayLabel, color: done ? 'var(--success, #167f76)' : open ? 'var(--neon)' : 'var(--text-tertiary)' }}>Day {n}</span>
                  <span style={S.dayTitle}>{d.title}</span>
                  <span style={S.muted}>
                    {d.videos.length ? `${d.videos.length} video${d.videos.length === 1 ? '' : 's'}` : 'Videos coming soon'}
                    {done ? ` · Quiz passed ${p.days[n].passedScore ?? p.days[n].best}%` : open && vids.length ? ` · ${watched} of ${vids.length} watched` : ' · Quiz'}
                  </span>
                  {open && !done && vids.length ? <span style={S.bar}><span style={{ ...S.barFill, width: `${Math.round((watched / vids.length) * 100)}%` }} /></span> : null}
                </span>
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}

// The documents to read before the course: Taste's own, and for a trainee
// (whose whole Hub is this page) the CIG Employee Handbook first.
function ReadFirst({ standalone, isLead, notify }) {
  const cig = useTrainingDocs(standalone ? 'cig' : null);
  const taste = useTrainingDocs('taste');
  const list = [...(standalone ? cig ?? [] : []), ...(taste ?? [])];
  if (taste === null) return null;
  return (
    <>
      <p style={DS.section}>Read first</p>
      {list.length ? list.map((d) => <DocCard key={d.id} doc={d} isLead={isLead && !standalone} notify={notify} />) : (
        <p style={DS.empty}>{isLead ? 'No Taste documents yet. Add one with + Add document.' : 'Nothing to read yet.'}</p>
      )}
    </>
  );
}

function Locked() {
  return <div style={S.page}><div style={S.card}><h2 style={S.h2}>Training isn't open yet</h2><p style={S.muted}>Your manager will let you know when it's ready.</p></div></div>;
}

function DayView({ n, day, progress, isAdmin, onBack, onVideo, onQuiz }) {
  const vids = day.videos;
  const ready = vids.filter((v) => v.path);
  const allWatched = ready.every((v) => progress.watched?.[v.id]);
  const rec = progress.days?.[n];
  return (
    <div style={S.page}>
      <button style={S.backBtn} onClick={onBack}>‹ Training</button>
      <h1 className="hub-page-title" style={{ margin: '4px 0 4px' }}>Day {n}: {day.title}</h1>
      <p style={S.muted}>{rec?.passed ? `Passed with ${rec.passedScore ?? rec.best}%.` : 'Watch every video, then take the quiz.'}</p>
      <div style={{ ...S.card, marginTop: 14 }}>
        {vids.length === 0 ? <p style={S.muted}>The videos for this day are coming soon.</p> : vids.map((v, i) => {
          const done = !!progress.watched?.[v.id];
          return (
            <div key={v.id} style={{ ...S.row, ...(i === 0 ? { borderTop: 'none' } : {}) }}>
              <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
                <span style={{ ...S.dot, ...(done ? S.dotDone : {}) }}>{done ? '✓' : i + 1}</span>
                <span style={{ fontSize: 15, fontWeight: 600 }}>{v.title || `Video ${i + 1}`}</span>
              </span>
              {v.path ? <button style={S.ghost} onClick={() => onVideo(v)}>{done ? 'Watch again' : 'Watch'}</button> : <span style={S.muted}>Coming soon</span>}
            </div>
          );
        })}
      </div>
      <div style={{ ...S.card, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span><b>Day {n} quiz</b><br /><span style={S.muted}>20 questions · {PASS_MARK}% to pass{rec?.tries ? ` · ${rec.tries} ${rec.tries === 1 ? 'try' : 'tries'} so far` : ''}</span></span>
        <button style={{ ...S.primary, opacity: allWatched || isAdmin ? 1 : 0.4 }} disabled={!(allWatched || isAdmin)} onClick={onQuiz}>{rec?.passed ? 'Retake quiz' : 'Start quiz'}</button>
      </div>
      {!allWatched && !isAdmin ? <p style={S.muted}>The quiz opens once every video is watched.</p> : null}
    </div>
  );
}

// Plays through a short-lived link. Skipping ahead past what's been watched
// jumps back; finishing the video ticks it off.
function VideoView({ day, video, progress, uid, onBack }) {
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState('');
  const ref = useRef(null);
  const furthest = useRef(progress.maxPos?.[video.id] ?? 0);
  const lastSave = useRef(0);
  const done = !!progress.watched?.[video.id];

  useEffect(() => { call('trainingVideoUrl', { videoId: video.id }).then((r) => setUrl(r.url)).catch((e) => setErr(plainError(e))); }, [video.id]);
  const save = (patch) => setDoc(doc(db, 'trainingProgress', uid), { uid, ...patch }, { merge: true }).catch(() => {});

  const onTime = () => {
    const v = ref.current; if (!v) return;
    if (v.currentTime > furthest.current) furthest.current = v.currentTime;
    if (Date.now() - lastSave.current > 10000) { lastSave.current = Date.now(); save({ maxPos: { [video.id]: Math.floor(furthest.current) } }); }
  };
  const onSeeking = () => {
    const v = ref.current;
    if (!done && v && v.currentTime > furthest.current + 2) v.currentTime = furthest.current;
  };
  return (
    <div style={S.page}>
      <button style={S.backBtn} onClick={onBack}>‹ Day {day}</button>
      <h1 className="hub-page-title" style={{ margin: '4px 0 12px' }}>{video.title}</h1>
      <div style={{ ...S.card, padding: 0, overflow: 'hidden', background: '#000' }}>
        {err ? <p style={{ ...S.muted, padding: 20, color: '#fff' }}>{err}</p> : !url ? <p style={{ ...S.muted, padding: 20, color: '#ccc' }}>Loading…</p> : (
          <video ref={ref} src={url} controls playsInline controlsList="nodownload noplaybackrate" disablePictureInPicture onContextMenu={(e) => e.preventDefault()}
            style={{ width: '100%', display: 'block', maxHeight: '70vh' }}
            onLoadedMetadata={() => { if (ref.current && furthest.current > 0 && !done) ref.current.currentTime = Math.max(0, furthest.current - 2); }}
            onTimeUpdate={onTime} onSeeking={onSeeking} onPause={() => save({ maxPos: { [video.id]: Math.floor(furthest.current) } })}
            onEnded={() => save({ watched: { [video.id]: true }, maxPos: { [video.id]: Math.floor(furthest.current) } })} />
        )}
      </div>
      <p style={S.muted}>{done ? 'Watched. You can watch it again any time.' : 'Watch to the end to tick it off. Skipping ahead isn’t allowed the first time.'}</p>
    </div>
  );
}

function QuizView({ day, onBack, onDone }) {
  const [quiz, setQuiz] = useState(null);
  const [err, setErr] = useState('');
  const [answers, setAnswers] = useState({});
  const [sending, setSending] = useState(false);
  useEffect(() => { call('startQuiz', { day }).then(setQuiz).catch((e) => setErr(plainError(e))); }, [day]);
  const count = Object.keys(answers).length;
  const submit = async () => {
    setSending(true);
    try { onDone(await call('submitQuiz', { day, answers })); } catch (e) { setErr(plainError(e)); setSending(false); }
  };
  return (
    <div style={S.page}>
      <button style={S.backBtn} onClick={onBack}>‹ Day {day}</button>
      <h1 className="hub-page-title" style={{ margin: '4px 0 4px' }}>Day {day} quiz</h1>
      {err ? <div style={S.card}><p style={S.muted}>{err}</p></div> : !quiz ? <p style={S.muted}>Getting your questions…</p> : (
        <>
          <p style={S.muted}>{quiz.questions.length} questions · {PASS_MARK}% to pass · {count} answered</p>
          {quiz.questions.map((q, i) => (
            <div key={q.id} style={S.card}>
              <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--neon)', margin: 0 }}>Question {i + 1}</p>
              <p style={{ fontSize: 16, fontWeight: 600, margin: '4px 0 10px' }}>{q.q}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {q.options.map((o, j) => (
                  <button key={j} style={{ ...S.option, ...(answers[q.id] === j ? S.optionOn : {}) }} onClick={() => setAnswers({ ...answers, [q.id]: j })}>{o}</button>
                ))}
              </div>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button style={{ ...S.primary, opacity: count === quiz.questions.length && !sending ? 1 : 0.4 }} disabled={count < quiz.questions.length || sending} onClick={submit}>{sending ? 'Marking…' : 'Hand it in'}</button>
          </div>
        </>
      )}
    </div>
  );
}

function ResultView({ day, result, onBack, onRetake }) {
  return (
    <div style={S.page}>
      <div style={{ ...S.card, textAlign: 'center', padding: '28px 20px' }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: result.passed ? 'var(--success, #167f76)' : 'var(--danger)', margin: 0 }}>{result.passed ? 'Passed' : 'Not yet'}</p>
        <p style={{ fontSize: 56, fontWeight: 800, letterSpacing: -2, margin: '4px 0' }}>{result.score}%</p>
        <p style={S.muted}>{result.right} of {result.total} right · {PASS_MARK}% to pass</p>
        {result.certificate ? <p style={{ fontWeight: 600 }}>That's all {DAYS_WORD} days. Your certificate is ready on the Training page.</p> : null}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 14, flexWrap: 'wrap' }}>
          {!result.passed ? <button style={S.primary} onClick={onRetake}>Try again</button> : null}
          <button style={S.ghost} onClick={onBack}>{result.passed && day < TRAINING_DAYS ? `On to Day ${day + 1}` : 'Back to Training'}</button>
        </div>
      </div>
      {result.wrong?.length ? (
        <div style={S.card}>
          <h2 style={S.h2}>To go over</h2>
          {result.wrong.map((w, i) => (
            <div key={i} style={{ ...S.row, flexDirection: 'column', alignItems: 'flex-start', ...(i === 0 ? { borderTop: 'none' } : {}) }}>
              <b style={{ fontSize: 14 }}>{w.q}</b>
              <span style={{ fontSize: 13, color: 'var(--danger)' }}>You said: {w.chosen ?? '—'}</span>
              <span style={{ fontSize: 13, color: 'var(--success, #167f76)' }}>Right answer: {w.correct}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CertificateCard({ uid }) {
  const [busy, setBusy] = useState(false);
  const open = async () => { setBusy(true); try { const r = await call('trainingCertificateUrl', { uid }); window.open(r.url, '_blank'); } finally { setBusy(false); } };
  return (
    <div style={{ ...S.card, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <span><b>Certificate</b><br /><span style={S.muted}>All {DAYS_WORD} days complete.</span></span>
      <button style={S.primary} onClick={open} disabled={busy}>{busy ? 'Opening…' : 'Download certificate'}</button>
    </div>
  );
}

// Managers' view: every trainee, where they are, their scores.
function Trainees({ adding, setAdding }) {
  const { users, user } = useAuth();
  const { getByBrand } = useCustomLocations();
  const [rows, setRows] = useState(null);
  const [made, setMade] = useState(null);
  const [promoting, setPromoting] = useState(null);
  const taste = brands.find((b) => b.id === 'taste');
  const locations = [...(taste?.locations ?? []), ...getByBrand('taste')];
  const locName = (id) => locations.find((l) => l.id === id)?.name ?? '';

  useEffect(() => onSnapshot(collection(db, 'trainingProgress'), (s) => setRows(s.docs.map((d) => ({ uid: d.id, ...d.data() })).filter((r) => r.locationId)), () => setRows([])), []);
  const mine = (rows ?? []).filter((r) => user.role === 'admin' || !['General Manager', 'Assistant Manager', 'Executive Chef', 'Kitchen Manager'].includes(user.job) || (user.permissions?.locationsByBrand?.taste ?? []).length === 0 || user.permissions.locationsByBrand.taste.includes(r.locationId));

  return (
    <>
      {rows === null ? <p style={S.muted}>Loading…</p> : mine.length === 0 ? <div style={S.card}><p style={S.muted}>No trainees yet. Add one with "+ New trainee" and give them the username and password.</p></div> : mine.map((r) => {
        const u = (users ?? []).find((x) => (x.uid ?? x.id) === r.uid);
        const done = Array.from({ length: TRAINING_DAYS }, (_, i) => r.days?.[i + 1]).filter((d) => d?.passed).length;
        return (
          <div key={r.uid} style={S.card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div>
                <h2 style={S.h2}>{r.name}</h2>
                <p style={S.muted}>Taste {locName(r.locationId)}{u?.username ? ` · username ${u.username}` : ''}{r.startedAt ? ` · started ${fmtDay(r.startedAt)}` : ''}</p>
              </div>
              <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {r.certificate ? <CertButton uid={r.uid} /> : null}
                {r.promotedTo ? <span style={S.tag}>Now {r.promotedTo}</span> : <button style={S.ghost} onClick={() => setPromoting(r)}>Promote…</button>}
              </span>
            </div>
            <div style={S.dayGrid}>
              {Array.from({ length: TRAINING_DAYS }, (_, i) => {
                const d = r.days?.[i + 1];
                return (
                  <div key={i} style={{ ...S.dayCell, ...(d?.passed ? S.dayCellDone : {}) }}>
                    <b>Day {i + 1}</b>
                    <span>{d ? `${d.passed ? 'Passed' : 'Best'} ${d.passedScore ?? d.best}%` : '—'}</span>
                    <span>{d?.tries ? `${d.tries} ${d.tries === 1 ? 'try' : 'tries'}` : ''}</span>
                  </div>
                );
              })}
            </div>
            <p style={S.muted}>{done} of {TRAINING_DAYS} days passed{r.certificate ? ' · certificate issued' : ''}</p>
          </div>
        );
      })}
      {adding ? <NewTrainee locations={locations} onClose={() => setAdding(false)} onMade={(m) => { setAdding(false); setMade(m); }} /> : null}
      {made ? (
        <div data-modal="" style={modalBackdrop} onClick={() => setMade(null)}>
          <div style={{ ...modalSurface, padding: 24, width: 'min(400px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={S.h2}>{made.name} can sign in</h2>
            <p style={S.muted}>Give them these. They sign in on the Hub's normal sign-in page, with the username where it asks for an email.</p>
            <div style={{ ...S.card, margin: '12px 0', fontSize: 16 }}>Username: <b>{made.username}</b><br />Password: <b>{made.password}</b></div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button style={S.primary} onClick={() => setMade(null)}>Done</button></div>
          </div>
        </div>
      ) : null}
      {promoting ? <Promote row={promoting} onClose={() => setPromoting(null)} /> : null}
    </>
  );
}

function CertButton({ uid }) {
  return <button style={S.ghost} onClick={async () => { const r = await call('trainingCertificateUrl', { uid }); window.open(r.url, '_blank'); }}>Certificate</button>;
}

function NewTrainee({ locations, onClose, onMade }) {
  const [name, setName] = useState('');
  const [loc, setLoc] = useState(locations[0]?.id ?? '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const suggested = useMemo(() => name.trim().toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean).map((w, i) => (i === 0 ? w : w[0])).join('.'), [name]);
  const go = async () => {
    setBusy(true); setErr('');
    const u = (username || suggested).trim().toLowerCase();
    try { await call('createTrainee', { name, username: u, password, locationId: loc }); onMade({ name, username: u, password }); }
    catch (e) { setErr(plainError(e)); setBusy(false); }
  };
  return (
    <div data-modal="" style={modalBackdrop} onClick={busy ? undefined : onClose}>
      <div style={{ ...modalSurface, padding: 24, width: 'min(420px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <h2 style={S.h2}>New trainee</h2>
        <p style={S.muted}>They'll see Training and nothing else, until you promote them.</p>
        <label style={S.label}>Name</label>
        <input style={S.input} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <label style={S.label}>Location</label>
        <select style={S.input} value={loc} onChange={(e) => setLoc(e.target.value)}>{locations.map((l) => <option key={l.id} value={l.id}>Taste {l.name}</option>)}</select>
        <label style={S.label}>Username</label>
        <input style={S.input} value={username} placeholder={suggested || 'e.g. maria.s'} autoCapitalize="none" onChange={(e) => setUsername(e.target.value)} />
        <label style={S.label}>Password (at least 6 characters)</label>
        <input style={S.input} value={password} onChange={(e) => setPassword(e.target.value)} />
        {err ? <p style={{ ...S.muted, color: 'var(--danger)' }}>{err}</p> : null}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button style={S.ghost} onClick={onClose} disabled={busy}>Cancel</button>
          <button style={{ ...S.primary, opacity: name.trim() && password.length >= 6 && !busy ? 1 : 0.4 }} disabled={!name.trim() || password.length < 6 || busy} onClick={go}>{busy ? 'Making…' : 'Make login'}</button>
        </div>
      </div>
    </div>
  );
}

function Promote({ row, onClose }) {
  const [job, setJob] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await call('promoteTrainee', { uid: row.uid, job }); onClose(); } catch (e) { setErr(plainError(e)); setBusy(false); } };
  return (
    <div data-modal="" style={modalBackdrop} onClick={busy ? undefined : onClose}>
      <div style={{ ...modalSurface, padding: 24, width: 'min(400px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <h2 style={S.h2}>Promote {row.name}</h2>
        <p style={S.muted}>They get the job you pick and Taste {''}at the location they trained at. Their username and password stay the same.</p>
        <select style={S.input} value={job} onChange={(e) => setJob(e.target.value)}>
          <option value="">Pick their job…</option>
          {JOB_OPTIONS.filter((j) => !['Owner', 'CEO', 'COO', 'Investor', 'Financials', 'Trainee'].includes(j)).map((j) => <option key={j} value={j}>{j}</option>)}
        </select>
        {err ? <p style={{ ...S.muted, color: 'var(--danger)' }}>{err}</p> : null}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button style={S.ghost} onClick={onClose} disabled={busy}>Cancel</button>
          <button style={{ ...S.primary, opacity: job && !busy ? 1 : 0.4 }} disabled={!job || busy} onClick={go}>Promote</button>
        </div>
      </div>
    </div>
  );
}

const ghost = { padding: '9px 16px', minHeight: 40, borderRadius: 999, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.6)', color: 'var(--text-primary)', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' };
const S = {
  page: { padding: '40px max(22px, min(48px, 4vw)) 56px', maxWidth: 1180 },
  card: { background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, padding: '16px 18px', marginBottom: 12, boxShadow: 'var(--shadow-md)' },
  notice: { padding: '10px 14px', borderRadius: 14, background: 'rgba(var(--ink-rgb), 0.06)', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 12 },
  h2: { fontSize: 19, fontWeight: 700, letterSpacing: -0.3, margin: 0, color: 'var(--text-primary)' },
  muted: { fontSize: 13, color: 'var(--text-secondary)', margin: '4px 0 0', lineHeight: 1.45 },
  row: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '12px 0', borderTop: '1px solid var(--border)' },
  tabs: { display: 'inline-flex', gap: 4, padding: 4, borderRadius: 999, background: 'rgba(var(--ink-rgb), 0.06)', marginBottom: 14 },
  tab: { padding: '8px 16px', borderRadius: 999, border: 'none', background: 'none', fontSize: 14, fontWeight: 600, color: 'var(--text-secondary)', cursor: 'pointer', fontFamily: 'inherit' },
  tabOn: { background: 'var(--bg-elevated)', color: 'var(--text-primary)', boxShadow: 'var(--shadow-sm, 0 1px 3px rgba(0,0,0,.1))' },
  day: { display: 'flex', alignItems: 'center', gap: 14, width: '100%', padding: '16px 18px', marginBottom: 12, background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, boxShadow: 'var(--shadow-md)', cursor: 'pointer', fontFamily: 'inherit', color: 'var(--text-primary)' },
  dayIcon: { width: 46, height: 46, borderRadius: 14, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(var(--ink-rgb), 0.07)', color: 'var(--text-tertiary)', fontWeight: 800, fontSize: 18 },
  dayNow: { background: 'var(--ink)', color: 'var(--ink-text)' },
  dayDone: { background: '#1f8f84', color: '#fff' },
  dayLabel: { display: 'block', fontSize: 12, fontWeight: 700 },
  dayTitle: { display: 'block', fontSize: 17, fontWeight: 700 },
  bar: { display: 'block', marginTop: 10, height: 6, borderRadius: 3, background: 'rgba(var(--ink-rgb), 0.08)' },
  barFill: { display: 'block', height: 6, borderRadius: 3, background: 'var(--neon)' },
  dot: { width: 28, height: 28, borderRadius: 14, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(var(--ink-rgb), 0.07)', fontSize: 13, fontWeight: 700 },
  dotDone: { background: '#1f8f84', color: '#fff' },
  backBtn: { background: 'none', border: 'none', padding: 0, color: 'var(--neon)', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' },
  ghost,
  primary: { ...ghost, background: 'var(--ink)', color: 'var(--ink-text)', border: 'none' },
  option: { textAlign: 'left', padding: '12px 14px', borderRadius: 14, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.55)', fontSize: 15, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--text-primary)' },
  optionOn: { border: '2px solid var(--neon)', background: 'rgba(10,126,164,0.08)', fontWeight: 600 },
  dayGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 6, marginTop: 12 },
  dayCell: { display: 'flex', flexDirection: 'column', gap: 2, padding: '8px 10px', borderRadius: 12, background: 'rgba(var(--ink-rgb), 0.05)', fontSize: 12, color: 'var(--text-secondary)' },
  dayCellDone: { background: 'rgba(31,143,132,0.12)', color: '#167f76' },
  tag: { fontSize: 12, fontWeight: 700, padding: '6px 10px', borderRadius: 999, background: 'rgba(31,143,132,0.12)', color: '#167f76' },
  label: { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', margin: '12px 0 6px' },
  input: { width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-inset)', color: 'var(--text-primary)', fontSize: 16, fontFamily: 'inherit', outline: 'none' },
};
