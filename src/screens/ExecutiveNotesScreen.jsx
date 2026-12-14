import React, { useEffect, useState } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { useAuth } from '../context/AuthContext';
import { useExecutiveNotes } from '../context/ExecutiveNotesContext';
import PageHeader from '../components/PageHeader';
import { fmtDayTime } from '../lib/dates';
import { plainError } from '../lib/errors';

const formatDate = (iso) => fmtDayTime(iso);

export default function ExecutiveNotesScreen() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { driveUrl, setLink } = useExecutiveNotes();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [preview, setPreview] = useState(null); // { file } or { error } or null (loading)

  useEffect(() => {
    if (!driveUrl) {
      setPreview(null);
      return;
    }
    setPreview(null);
    // Runs server-side: the Drive credential lives in Secret Manager and the
    // admin/executive check happens in the function, not here. A role check in
    // the renderer only hides the tile — it doesn't protect the data.
    const fn = httpsCallable(getFunctions(undefined, 'us-central1'), 'getExecutiveNotesFile');
    fn({ driveUrl })
      .then((res) => setPreview(res.data))
      .catch((err) => setPreview({ error: plainError(err, 'Could not reach Google Drive.') }));
  }, [driveUrl]);

  const startEdit = () => {
    setDraft(driveUrl ?? '');
    setEditing(true);
  };

  const save = async () => {
    if (!draft.trim()) return;
    await setLink(draft.trim(), user?.name ?? 'Unknown');
    setEditing(false);
  };

  return (
    <div style={styles.page}>
      <PageHeader back={{ to: '/directory', label: 'Directory' }} title="Executive Notes" subtitle="Notes from executive meetings, for the whole company." />

      {driveUrl && !editing ? (
        <div style={styles.card}>
          <p style={styles.cardText}>Executive notes are stored in Google Drive.</p>
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <button style={styles.openButton} onClick={() => window.open(driveUrl, '_blank')}>
              Open in Google Drive
            </button>
            {isAdmin && !(preview && preview.error) ? (
              <button style={styles.editButton} onClick={startEdit}>
                Edit link
              </button>
            ) : null}
          </div>

          <div style={styles.previewBlock}>
            <p style={styles.previewLabel}>Most recently updated document</p>
            {preview === null ? (
              <p style={styles.cardText}>Checking Drive…</p>
            ) : preview.error ? (
              <p style={styles.cardText}>{preview.error}</p>
            ) : (
              <a
                href={preview.file.webViewLink}
                target="_blank"
                rel="noreferrer"
                style={styles.previewCard}
              >
                {preview.file.iconLink ? <img src={preview.file.iconLink} alt="" style={styles.previewIcon} /> : null}
                <div style={{ minWidth: 0 }}>
                  <p style={styles.previewFileName}>{preview.file.name}</p>
                  <p style={styles.previewMeta}>Updated {formatDate(preview.file.modifiedTime)}</p>
                </div>
              </a>
            )}
          </div>
        </div>
      ) : editing ? (
        <div style={styles.card}>
          <label style={styles.label}>Google Drive folder link</label>
          <input
            style={styles.input}
            placeholder="Paste the Drive folder link…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <button style={styles.cancelButton} onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button style={styles.openButton} onClick={save}>
              Save
            </button>
          </div>
        </div>
      ) : (
        <div style={styles.card}>
          <p style={styles.cardText}>
            {isAdmin ? 'Not connected yet — connect your executive notes Drive folder.' : 'Not connected yet — ask an admin to connect it.'}
          </p>
          {isAdmin ? (
            <button style={{ ...styles.openButton, marginTop: 14 }} onClick={startEdit}>
              Connect Drive folder
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

const styles = {
  page: { padding: '40px max(22px, min(48px, 4vw))', maxWidth: 1180 },
  card: { background: 'var(--bg-card)', border: 'none', borderRadius: 24, padding: 20 },
  cardText: { fontSize: 13, color: 'var(--text-secondary)', margin: 0, lineHeight: 1.5 },
  label: { display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 },
  input: {
    width: '100%',
    padding: '9px 11px',
    borderRadius: 10,
    border: 'none',
    background: 'var(--bg-inset)',
    color: 'var(--text-primary)',
    fontSize: 13,
    outline: 'none',
    boxSizing: 'border-box',
  },
  openButton: { padding: '10px 18px', borderRadius: 999, background: 'var(--ink)', color: 'var(--ink-text)', fontWeight: 600, fontSize: 13, textTransform: 'none' },
  editButton: { padding: '10px 16px', borderRadius: 999, border: 'none', background: 'var(--bg-inset)', color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600 },
  cancelButton: { minHeight: 40, padding: '10px 16px', borderRadius: 999, border: 'none', background: 'var(--bg-inset)', color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600 },
  previewBlock: { marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' },
  previewLabel: { fontSize: 12, fontWeight: 700, color: 'var(--neon)', textTransform: 'none', letterSpacing: 0, margin: '0 0 10px' },
  previewCard: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 10,
    background: 'var(--bg-inset)',
    border: 'none',
    textDecoration: 'none',
  },
  previewIcon: { width: 28, height: 28, flexShrink: 0 },
  previewFileName: { fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  previewMeta: { fontSize: 11, color: 'var(--text-tertiary)', margin: '2px 0 0' },
};
