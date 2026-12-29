import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getFunctions, httpsCallable } from 'firebase/functions';
import PageHeader from '../../components/PageHeader';
import { brands } from '../../data/mockData';
import { brandColors } from '../../theme/colors';
import { useAuth } from '../../context/AuthContext';
import { useDialog } from '../../hooks/useDialog';
import { useTight } from '../../hooks/usePageWidth';
import { useTrainingDocs, DocCard, UploadModal, SECTION_NAMES, S } from '../../components/TrainingDocs';
import { DEMO_TRAINEE, useTrainees, TraineeCard, StartTraineeModal, startsTrainees, useTrainingPlaces } from '../../components/Trainees';

// Training, company-wide (21 Dec 2026, Brenner). The CIG Employee Handbook
// first, for everyone; then a card for each restaurant the person has, which
// opens that restaurant's own documents and courses. Taste is the only one
// with training so far; the rest say "Coming soon" until they have some.
const call = (name, timeout) => httpsCallable(getFunctions(undefined, 'us-central1'), name, timeout ? { timeout } : undefined);
// Restaurants with their own training page.
export const TRAINING_PAGES = { taste: '/training/taste' };

export default function TrainingHome() {
  const navigate = useNavigate();
  const { user, hasBrandAccess } = useAuth();
  const { dialogNode, notify } = useDialog();
  const narrow = useTight(620);
  const isLead = user?.role === 'admin' || user?.role === 'executive';
  const cig = useTrainingDocs('cig');
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState(false);
  const trainees = useTrainees();
  const places = useTrainingPlaces();
  const placeName = (id) => places.find((p) => p.id === id)?.label ?? '';
  const canStart = startsTrainees(user);
  const activeOthers = [...trainees.others.filter((t) => t.status === 'active'), ...(DEMO_TRAINEE && new URLSearchParams(window.location.search).has('demo') ? [DEMO_TRAINEE] : [])];
  const finished = trainees.others.filter((t) => t.status === 'complete');
  const [showFinished, setShowFinished] = useState(false);
  const mine = brands.filter((b) => isLead || hasBrandAccess(user, b.id));
  const sections = [['cig', SECTION_NAMES.cig], ...brands.filter((b) => SECTION_NAMES[b.id]).map((b) => [b.id, b.name])];

  return (
    <div style={P.page}>
      <PageHeader
        back={{ to: '/directory', label: 'Directory' }}
        title="Training"
        subtitle="Everything you need to learn at CIG, starting with the handbook."
        plainCase
        extras={canStart ? <button style={S.ghost} onClick={() => setStarting(true)}>+ Start a trainee</button> : null}
        actionLabel={isLead ? '+ Add document' : undefined}
        onAction={() => setAdding(true)}
      />

      {trainees.mine.map((t) => <div key={t.id} style={{ marginBottom: 6 }}><p style={S.section}>My training</p><TraineeCard t={t} placeName={placeName} self /></div>)}

      <p style={S.section}>Start here</p>
      {cig === null ? <div style={{ ...S.card, height: 78, opacity: 0.5 }} /> : cig.length === 0 ? (
        <p style={S.empty}>{isLead ? 'No company documents yet. Add the handbook with + Add document.' : 'The handbook is on its way.'}</p>
      ) : cig.map((d, i) => <DocCard key={d.id} doc={d} isLead={isLead} notify={notify} big={i === 0} />)}

      {activeOthers.length || finished.length || canStart ? (
        <>
          <p style={S.section}>Trainees</p>
          {activeOthers.length ? (
            <div style={{ ...P.grid, gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', marginBottom: 6 }}>
              {activeOthers.map((t) => <TraineeCard key={t.id} t={t} placeName={placeName} />)}
            </div>
          ) : <p style={S.empty}>{canStart ? 'Nobody in training right now. Start one with + Start a trainee.' : 'Nobody in training right now.'}</p>}
          {finished.length ? (
            <>
              <button style={{ ...S.link, margin: '4px 4px 8px' }} onClick={() => setShowFinished(!showFinished)}>{showFinished ? 'Hide finished' : 'Finished training (' + finished.length + ')'}</button>
              {showFinished ? <div style={{ ...P.grid, gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>{finished.map((t) => <TraineeCard key={t.id} t={t} placeName={placeName} />)}</div> : null}
            </>
          ) : null}
        </>
      ) : null}

      <p style={S.section}>{mine.length === 1 ? 'Your restaurant' : 'Restaurants'}</p>
      <div style={{ ...P.grid, gridTemplateColumns: narrow ? '1fr 1fr' : 'repeat(auto-fill, minmax(210px, 1fr))' }}>
        {mine.map((b) => {
          const to = TRAINING_PAGES[b.id];
          return (
            <button key={b.id} data-card="" style={{ ...P.tile, ...(narrow ? P.tileSmall : {}), opacity: to ? 1 : 0.62, cursor: to ? 'pointer' : 'default' }} onClick={() => (to ? navigate(to) : null)} disabled={!to}>
              <span style={{ ...P.swatch, background: brandColors[b.name] ?? '#999' }} />
              <span style={{ ...P.tileTitle, ...(narrow ? { fontSize: 14 } : {}) }}>{b.name}</span>
              <span style={{ ...S.muted, ...(narrow ? { fontSize: 12 } : {}) }}>{to ? 'Documents · back-of-house course' : 'Coming soon'}</span>
              {to ? <span style={P.open}>Open →</span> : null}
            </button>
          );
        })}
      </div>

      {adding ? <UploadModal title="Add a training document" sections={sections} defaultScope="cig" notify={notify} onClose={() => setAdding(false)}
        onSave={({ scope, title, note, file }) => call('trainingDocAdd', 120000)({ scope, title, note, file })} /> : null}
      {starting ? <StartTraineeModal notify={notify} onClose={() => setStarting(false)} onMade={(id) => navigate('/training/trainees/' + id)} /> : null}
      {dialogNode}
    </div>
  );
}

const P = {
  page: { padding: '40px max(22px, min(48px, 4vw)) 56px', maxWidth: 1180 },
  grid: { display: 'grid', gap: 12 },
  tile: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4, minHeight: 132, padding: '16px 18px', background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, boxShadow: 'var(--shadow-md)', fontFamily: 'inherit', textAlign: 'left', color: 'var(--text-primary)' },
  tileSmall: { minHeight: 112, padding: '12px 14px', borderRadius: 20 },
  swatch: { width: 30, height: 30, borderRadius: 10, marginBottom: 6, border: '1px solid rgba(var(--ink-rgb), 0.12)' },
  tileTitle: { fontSize: 16, fontWeight: 700 },
  open: { marginTop: 'auto', paddingTop: 8, color: 'var(--neon)', fontWeight: 600, fontSize: 13 },
};
