import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { collection, query, orderBy, limit, onSnapshot, doc, updateDoc, deleteField } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import { useAuth } from '../../context/AuthContext';
import { useHubConfig } from '../../context/HubConfigContext';
import PageHeader from '../../components/PageHeader';
import { useDialog } from '../../hooks/useDialog';
import { fmtDayTime } from '../../lib/dates';
import { plainError } from '../../lib/errors';

// Hub Editor › History (Round 2, Dec 2026). Every change made in the Editor,
// newest first. Undo puts the old value back and adds its own line - nothing
// in History is ever edited or removed.
export default function HistoryScreen() {
  const { user } = useAuth();
  const { logChange } = useHubConfig();
  const { dialogNode, confirm, notify } = useDialog();
  const [rows, setRows] = useState(null);

  useEffect(() => {
    if (user?.role !== 'admin') return undefined;
    return onSnapshot(query(collection(db, 'hubHistory'), orderBy('at', 'desc'), limit(200)),
      (snap) => setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => { console.error('[hubHistory] ' + err.message); setRows([]); });
  }, [user?.role]);

  if (user?.role !== 'admin') return <Navigate to="/profile" replace />;
  const undone = new Set((rows ?? []).map((r) => r.undoes).filter(Boolean));

  const undo = (r) => confirm({
    title: 'Undo this change?',
    body: r.summary,
    confirmLabel: 'Undo',
    onConfirm: async () => {
      try {
        await updateDoc(doc(db, ...r.docPath.split('/')), { [r.path]: r.before === null || r.before === undefined ? deleteField() : r.before });
        await logChange({ area: r.area, docPath: r.docPath, path: r.path, before: r.after ?? null, after: r.before ?? null, summary: 'Undid: ' + r.summary, undo: false, undoes: r.id });
      } catch (e) { notify('That didn’t undo', plainError(e)); }
    },
  });

  return (
    <div style={styles.page}>
      <PageHeader back={{ to: '/admin/editor', label: 'Hub Editor' }} title="History" subtitle="Every change made in the Hub Editor, newest first." />
      <div style={styles.card}>
        {rows === null ? <p style={styles.hint}>Loading…</p> : rows.length === 0 ? <p style={styles.hint}>No changes yet.</p> : rows.map((r, i) => (
          <div key={r.id} style={{ ...styles.row, ...(i === 0 ? { borderTop: 'none' } : {}) }}>
            <div style={{ minWidth: 0 }}>
              <p style={styles.title}>{r.summary}</p>
              <p style={styles.meta}>{r.byName || 'An admin'} · {fmtDayTime(r.at)}</p>
              {(r.details ?? []).map((d) => <p key={d} style={styles.meta}>{d}</p>)}
            </div>
            {r.undo && r.docPath && !undone.has(r.id) ? <button style={styles.ghost} onClick={() => undo(r)}>Undo</button> : null}
            {undone.has(r.id) ? <span style={styles.tag}>Undone</span> : null}
          </div>
        ))}
      </div>
      {dialogNode}
    </div>
  );
}

const styles = {
  page: { padding: '40px max(22px, min(48px, 4vw)) 56px', maxWidth: 1180 },
  card: { background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, padding: '6px 20px', boxShadow: 'var(--shadow-md)' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 0', borderTop: '1px solid var(--border)' },
  title: { fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', margin: 0 },
  meta: { fontSize: 12, color: 'var(--text-secondary)', margin: '3px 0 0' },
  hint: { fontSize: 14, color: 'var(--text-secondary)', padding: '12px 0' },
  ghost: { padding: '8px 14px', minHeight: 36, borderRadius: 999, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.6)', color: 'var(--text-primary)', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit', flexShrink: 0 },
  tag: { fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'rgba(var(--ink-rgb), 0.08)', color: 'var(--text-secondary)', flexShrink: 0 },
};
