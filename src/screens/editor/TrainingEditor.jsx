import React, { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import { db, storage } from '../../firebaseConfig';
import { useHubConfig } from '../../context/HubConfigContext';
import { courseDays, TRAINING_DAYS, QUIZ_SIZE, PASS_MARK } from '../../data/training';
import { EditorShell, Card, Rows, Text, Label, Toggle, useDraft, uniqueKey, K } from './kit';

// Hub Editor › Training (Dec 2026). Admins only: open or lock Training, name
// each day, upload its videos, and write its quiz questions. Questions are
// kept in trainingQuiz/day-N, which only admins and the server can read, so
// nobody taking the quiz can see the answers.
const clone = (x) => JSON.parse(JSON.stringify(x));
const LETTERS = ['A', 'B', 'C', 'D'];

export default function TrainingEditor() {
  const { docs, logChange } = useHubConfig();
  const current = useMemo(() => ({ open: docs.training?.open === true, days: courseDays(docs.training).map((d) => ({ title: d.title, videos: d.videos })) }), [docs.training]);
  const [draft, setDraft, dirty] = useDraft(current);
  const [quizzes, setQuizzes] = useState(null); // saved: [[q...], ...]
  const [qDraft, setQDraft] = useState(null);
  const [day, setDay] = useState(1);
  const [uploads, setUploads] = useState({}); // videoId -> percent | 'error'

  const loadQuizzes = async () => {
    const all = await Promise.all(Array.from({ length: TRAINING_DAYS }, (_, i) => getDoc(doc(db, 'trainingQuiz', 'day-' + (i + 1))).then((s) => (s.exists() ? s.data().questions ?? [] : [])).catch(() => [])));
    setQuizzes(all); setQDraft(clone(all));
  };
  useEffect(() => { loadQuizzes(); }, []);
  const qDirty = quizzes && JSON.stringify(quizzes) !== JSON.stringify(qDraft);

  const setDayData = (patch) => setDraft({ ...draft, days: draft.days.map((d, i) => (i === day - 1 ? { ...d, ...patch } : d)) });
  const d = draft.days[day - 1];
  const qs = qDraft?.[day - 1] ?? [];
  const setQs = (list) => setQDraft(qDraft.map((x, i) => (i === day - 1 ? list : x)));

  const upload = (v, file) => {
    if (!file) return;
    const ext = (file.name.split('.').pop() || 'mp4').toLowerCase();
    const path = `training/taste/${v.id}-${Date.now()}.${ext}`;
    const task = uploadBytesResumable(storageRef(storage, path), file, { contentType: file.type || 'video/mp4' });
    task.on('state_changed',
      (s) => setUploads((u) => ({ ...u, [v.id]: Math.round((s.bytesTransferred / s.totalBytes) * 100) })),
      () => setUploads((u) => ({ ...u, [v.id]: 'error' })),
      () => {
        setUploads((u) => ({ ...u, [v.id]: 'done' }));
        setDraft((dr) => ({ ...dr, days: dr.days.map((x) => ({ ...x, videos: x.videos.map((y) => (y.id === v.id ? { ...y, path, file: file.name } : y)) })) }));
      });
  };

  const saveQuizzes = async () => {
    for (let i = 0; i < TRAINING_DAYS; i++) {
      if (JSON.stringify(quizzes[i]) === JSON.stringify(qDraft[i])) continue;
      const clean = qDraft[i].filter((q) => q.q.trim() && q.options.every((o) => o.trim())).map((q) => ({ ...q, q: q.q.trim(), options: q.options.map((o) => o.trim()) }));
      await setDoc(doc(db, 'trainingQuiz', 'day-' + (i + 1)), { questions: clean, updatedAt: Date.now() }, { merge: true });
      await logChange({ area: 'training', docPath: 'trainingQuiz/day-' + (i + 1), path: 'questions', before: quizzes[i], after: clean, summary: `Training: Day ${i + 1} quiz updated (${clean.length} questions)`, undo: true });
    }
    await loadQuizzes();
  };

  const allIds = draft.days.flatMap((x) => x.videos.map((v) => v.id));
  return (
    <EditorShell area="training" title="Training" subtitle="Taste back-of-house: days, videos and quizzes. Admins only."
      dirty={dirty || !!qDirty} onDiscard={() => { setDraft(clone(current)); setQDraft(clone(quizzes)); }} resetPaths={[]}
      makeSaves={() => (dirty ? [{ path: 'open', value: draft.open }, { path: 'days', value: draft.days.map((x) => ({ title: x.title, videos: x.videos.map(({ id, title, path, file }) => ({ id, title, ...(path ? { path } : {}), ...(file ? { file } : {}) })) })) }] : [])}
      alsoSave={qDirty ? saveQuizzes : null} summary="Training updated">
      <Card>
        <Toggle on={draft.open} onChange={(v) => setDraft({ ...draft, open: v })} label="Open Training to the team"
          hint={draft.open ? 'Taste logins, trainees and their managers can use it.' : 'Locked: only admins can see Training. Open it once the videos and quizzes are in.'} />
      </Card>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {draft.days.map((x, i) => (
          <button key={i} onClick={() => setDay(i + 1)} style={{ ...K.ghost, ...(day === i + 1 ? { background: 'var(--ink)', color: 'var(--ink-text)', border: 'none' } : {}) }}>
            Day {i + 1}
          </button>
        ))}
      </div>

      <Card title={`Day ${day}`}>
        <Label>Title</Label>
        <Text bold value={d.title} onChange={(v) => setDayData({ title: v })} />
        <Label>Videos (watched in this order)</Label>
        <Rows items={d.videos} onChange={(videos) => setDayData({ videos })} keyOf={(v) => v.id} empty="No videos yet. Add a slot, then upload."
          render={(v, set) => {
            const up = uploads[v.id];
            return (
              <>
                <Text bold value={v.title} onChange={(t) => set({ ...v, title: t })} placeholder="Video title" />
                <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, color: 'var(--text-secondary)' }}>
                  <label style={{ ...K.ghost, cursor: 'pointer' }}>
                    {v.path ? 'Replace video' : 'Upload video'}
                    <input type="file" accept="video/*" style={{ display: 'none' }} onChange={(e) => upload(v, e.target.files?.[0])} />
                  </label>
                  {typeof up === 'number' ? `Uploading… ${up}%` : up === 'error' ? <span style={{ color: 'var(--danger)' }}>Upload failed. Try again.</span> : up === 'done' ? 'Uploaded. Press Save.' : v.path ? `Uploaded${v.file ? ': ' + v.file : ''}` : 'Coming soon (no video yet)'}
                </span>
              </>
            );
          }}
          onAdd={() => setDayData({ videos: [...d.videos, { id: uniqueKey('d' + day + '-v', allIds), title: '' }] })} addLabel="+ Add a video slot" />
      </Card>

      <Card title={`Day ${day} quiz`} hint={`Each try deals ${QUIZ_SIZE} of these at random; ${PASS_MARK}% passes. Write about 40 so no two tries are the same. Tap the letter of the right answer.`}>
        {qDraft === null ? <p style={K.hint}>Loading…</p> : (
          <Rows items={qs} onChange={setQs} keyOf={(q) => q.id} empty="No questions yet."
            render={(q, set, i) => (
              <>
                <Text bold value={q.q} onChange={(t) => set({ ...q, q: t })} placeholder={`Question ${i + 1}`} />
                {q.options.map((o, j) => (
                  <span key={j} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button aria-label={'Right answer ' + LETTERS[j]} onClick={() => set({ ...q, answer: j })}
                      style={{ ...K.icon, ...(q.answer === j ? { background: '#1f8f84', color: '#fff', border: 'none' } : {}) }}>{LETTERS[j]}</button>
                    <Text value={o} onChange={(t) => set({ ...q, options: q.options.map((x, k) => (k === j ? t : x)) })} placeholder={`Answer ${LETTERS[j]}`} />
                  </span>
                ))}
              </>
            )}
            onAdd={() => setQs([...qs, { id: uniqueKey('d' + day + '-q', qs.map((x) => x.id)), q: '', options: ['', '', '', ''], answer: 0 }])} addLabel="+ Add a question" />
        )}
        <p style={K.hint}>{qs.length} question{qs.length === 1 ? '' : 's'}. Questions missing an answer aren't saved.</p>
      </Card>
    </EditorShell>
  );
}
