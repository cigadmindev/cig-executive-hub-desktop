import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { collection, onSnapshot, query, where, orderBy } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { db } from '../firebaseConfig';
import Icon from './Icon';
import { modalBackdrop, modalSurface } from '../theme/modal';
import { plainError } from '../lib/errors';

// Training documents (21 Dec 2026): the CIG Employee Handbook and each
// restaurant's own documents, on the Training pages. Read through a short
// link from the server (trainingDocUrl); added and replaced only by admins
// and executives (functions/trainingDocs.js).

const call = (name, timeout) => httpsCallable(getFunctions(undefined, 'us-central1'), name, timeout ? { timeout } : undefined);
export const SECTION_NAMES = { cig: 'Everyone at CIG', taste: 'Taste Italian Kitchen', heritage: 'Heritage Chophouse', pronto: 'Pronto Gusto', stellas: 'Sunnyside Social', cajun: 'Cajun Depot' };
const fmt = (t) => (t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const readFile = (f) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Could not read ' + f.name + '.'));
    r.readAsDataURL(f);
  });
const ACCEPT = 'application/pdf,.pdf,.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const mimeOf = (f) => f.type || (/\.docx$/i.test(f.name) ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : /\.doc$/i.test(f.name) ? 'application/msword' : /\.pdf$/i.test(f.name) ? 'application/pdf' : '');

// One section's documents, live. scope: 'cig' or a restaurant id.
export function useTrainingDocs(scope) {
  const [docs, setDocs] = useState(null);
  useEffect(() => {
    if (!scope) return undefined;
    const q = query(collection(db, 'trainingDocs'), where('scope', '==', scope));
    return onSnapshot(q, (s) => setDocs(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))), (e) => {
      console.error('[trainingDocs] ' + e.code);
      setDocs([]);
    });
  }, [scope]);
  return docs;
}

// Opens a document in a new tab. The tab is opened first, on the tap itself,
// so Safari and the iPhone app don't block it while the link is fetched.
export async function openTrainingDoc(id, versionId, notify) {
  const w = window.open('', '_blank');
  try {
    const r = await call('trainingDocUrl')({ id, ...(versionId ? { versionId } : {}) });
    if (!r.data?.url) throw new Error('No file to open yet.');
    if (w) w.location.href = r.data.url;
    else window.location.href = r.data.url;
  } catch (err) {
    if (w) w.close();
    notify?.("Couldn't open it", plainError(err, 'Try again.'));
  }
}

export function DocCard({ doc, isLead, notify, big = false }) {
  const [replacing, setReplacing] = useState(false);
  const [versions, setVersions] = useState(false);
  return (
    <div style={S.card}>
      <div style={S.docRow}>
        <span style={S.docIcon}><Icon name={doc.scope === 'cig' ? 'document' : 'clipboard'} size={22} /></span>
        <span style={{ flex: '1 1 200px', minWidth: 0 }}>
          <span style={S.docTitle}>{doc.title}</span>
          <span style={S.muted}>{[doc.note, 'updated ' + fmt(doc.updatedAt)].filter(Boolean).join(' · ')}</span>
        </span>
        <button style={S.primary} onClick={() => openTrainingDoc(doc.id, null, notify)}>{big ? 'Open handbook' : 'Open'}</button>
      </div>
      {isLead ? (
        <div style={S.adminRow}>
          <button style={S.link} onClick={() => setReplacing(true)}>Upload new version</button>
          <button style={S.link} onClick={() => setVersions(true)}>Old versions ({doc.oldCount ?? 0})</button>
          <span style={S.leadNote}>Admins & executives</span>
        </div>
      ) : null}
      {replacing ? <UploadModal title={'New version of ' + doc.title} onClose={() => setReplacing(false)} notify={notify}
        hint={'The current file becomes "[Archived] …" and moves to Old versions. Everyone sees the new one straight away.'}
        onSave={async ({ file }) => call('trainingDocReplace', 120000)({ id: doc.id, file })} /> : null}
      {versions ? <VersionsModal doc={doc} onClose={() => setVersions(false)} notify={notify} /> : null}
    </div>
  );
}

function VersionsModal({ doc, onClose, notify }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    const q = query(collection(db, 'trainingDocs', doc.id, 'versions'), orderBy('archivedAt', 'desc'));
    return onSnapshot(q, (s) => setList(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setList([]));
  }, [doc.id]);
  return createPortal(
    <div style={S.backdrop} onClick={onClose}>
      <div style={S.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Old versions">
        <div style={S.modalTitle}>{doc.title} · old versions</div>
        {list === null ? <p style={S.muted}>Loading…</p> : list.length === 0 ? <p style={S.muted}>No old versions yet.</p> : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {list.map((v) => (
              <div key={v.id} style={S.verRow}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{v.fileName}</span>
                  <span style={S.muted}>Archived {fmt(v.archivedAt)}{v.archivedByName ? ' by ' + v.archivedByName : ''}</span>
                </span>
                <button style={S.ghost} onClick={() => openTrainingDoc(doc.id, v.id, notify)}>Open</button>
              </div>
            ))}
          </div>
        )}
        <div style={S.actions}><button style={S.ghost} onClick={onClose}>Done</button></div>
      </div>
    </div>,
    document.body
  );
}

// Add a document (pick the section) or upload a new version (file only).
export function UploadModal({ title, hint, sections, defaultScope, onClose, onSave, notify }) {
  const [scope, setScope] = useState(defaultScope ?? sections?.[0]?.[0] ?? 'cig');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!file) return notify('Choose the file', 'A PDF or a Word file.');
    if (sections && !name.trim()) return notify('Give it a title', 'This is what everyone sees on the card.');
    if (file.size > 7 * 1024 * 1024) return notify('That file is too big', 'Keep it under 7 MB.');
    setBusy(true);
    try {
      const f = { name: file.name, mimeType: mimeOf(file), dataBase64: await readFile(file) };
      await onSave({ scope, title: name.trim(), note: note.trim(), file: f });
      onClose();
    } catch (err) {
      notify('Nothing was saved', plainError(err, 'Try again.'));
    } finally {
      setBusy(false);
    }
  };
  return createPortal(
    <div style={S.backdrop} onClick={() => !busy && onClose()}>
      <div style={S.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div style={S.modalTitle}>{title}</div>
        {sections ? (
          <>
            <label style={S.label}>Who it's for</label>
            <select style={S.input} value={scope} onChange={(e) => setScope(e.target.value)}>
              {sections.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <label style={S.label}>Title</label>
            <input style={S.input} value={name} maxLength={120} placeholder="CIG Employee Handbook" onChange={(e) => setName(e.target.value)} />
            <label style={S.label}>Short note (optional)</label>
            <input style={S.input} value={note} maxLength={200} placeholder="2026 edition" onChange={(e) => setNote(e.target.value)} />
          </>
        ) : null}
        <label style={S.label}>File (PDF or Word, under 7 MB)</label>
        <input type="file" accept={ACCEPT} style={{ fontSize: 13, marginBottom: 12 }} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {hint ? <p style={{ ...S.muted, margin: '0 0 14px' }}>{hint}</p> : null}
        <div style={S.actions}>
          <button style={S.ghost} disabled={busy} onClick={onClose}>Cancel</button>
          <button style={S.primary} disabled={busy} onClick={save}>{busy ? 'Uploading…' : 'Save'}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

const ghost = { padding: '10px 16px', borderRadius: 999, border: '1px solid rgba(var(--ink-rgb), 0.12)', background: 'rgba(var(--paper-rgb), 0.6)', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--text-primary)', whiteSpace: 'nowrap', minHeight: 40 };
export const S = {
  card: { background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, padding: '16px 18px', marginBottom: 12, boxShadow: 'var(--shadow-md)' },
  docRow: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
  docIcon: { width: 46, height: 46, borderRadius: 14, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(10,126,164,0.1)', color: 'var(--neon)' },
  docTitle: { display: 'block', fontSize: 17, fontWeight: 700, color: 'var(--text-primary)' },
  muted: { display: 'block', fontSize: 13, color: 'var(--text-secondary)', margin: '4px 0 0', lineHeight: 1.45 },
  adminRow: { display: 'flex', alignItems: 'center', gap: 16, marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)', flexWrap: 'wrap' },
  leadNote: { fontSize: 12, color: 'var(--text-tertiary)', marginLeft: 'auto' },
  link: { background: 'none', border: 'none', padding: 0, minHeight: 0, color: 'var(--neon)', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' },
  ghost,
  primary: { ...ghost, background: 'var(--ink)', color: 'var(--ink-text)', border: 'none' },
  section: { fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', margin: '18px 4px 8px' },
  empty: { fontSize: 13, color: 'var(--text-secondary)', margin: '0 4px 12px' },
  backdrop: { ...modalBackdrop },
  modal: { ...modalSurface, padding: 22, width: 'min(480px, 100%)' },
  modalTitle: { fontSize: 17, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 14px' },
  label: { display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)', marginBottom: 4 },
  input: { width: '100%', boxSizing: 'border-box', height: 40, borderRadius: 8, border: '1px solid var(--border-strong)', background: 'var(--bg-inset)', color: 'var(--text-primary)', padding: '0 10px', fontFamily: 'inherit', fontSize: 14, marginBottom: 12 },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 },
  verRow: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--border)' },
};
