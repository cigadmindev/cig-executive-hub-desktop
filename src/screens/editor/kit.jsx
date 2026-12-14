import React, { useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useHubConfig } from '../../context/HubConfigContext';
import PageHeader from '../../components/PageHeader';
import { useDialog } from '../../hooks/useDialog';
import { plainError } from '../../lib/errors';

// The Hub Editor's building blocks (Round 2 Part B, Dec 2026), so every page
// editor looks and behaves the same: change things, then Save (top right).
// One Save is one line in History, with Undo.

const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A draft of some value, compared with what's saved.
export function useDraft(current) {
  const [draft, setDraft] = useState(() => clone(current));
  const saved = useRef(JSON.stringify(current));
  useEffect(() => {
    // The saved value changed (this Save, an Undo, another admin): start over from it.
    const now = JSON.stringify(current);
    if (now !== saved.current) { saved.current = now; setDraft(clone(current)); }
  }, [current]);
  return [draft, setDraft, !same(draft, current)];
}

// The page around an editor: back to Hub Editor, title, Save top right.
// saves: [{ path, value, before }] - written together, one History line.
export function EditorShell({ area, title, subtitle, dirty, makeSaves, summary, onDiscard, resetPaths, children, alsoSave }) {
  const { user } = useAuth();
  const { saveField, docs } = useHubConfig();
  const { dialogNode, confirm, notify } = useDialog();
  const [saving, setSaving] = useState(false);
  // Closing the tab or reloading with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (user?.role !== 'admin') return <Navigate to="/profile" replace />;
  const get = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), docs[area]);

  const save = async () => {
    setSaving(true);
    try {
      // Firestore can't store 'undefined'; a round trip through JSON drops it.
      for (const s of makeSaves()) await saveField(area, s.path, s.value == null ? null : JSON.parse(JSON.stringify(s.value)), typeof summary === 'function' ? summary(s) : summary, get(s.path) ?? null);
      // Anything kept outside hubConfig (Training's quiz questions).
      if (alsoSave) await alsoSave();
    } catch (e) { notify('That didn’t save', plainError(e)); }
    setSaving(false);
  };

  const reset = () => confirm({
    title: 'Back to the original?',
    body: 'Everything on this page goes back to how the Hub was built. You can undo it in History.',
    confirmLabel: 'Back to the original',
    onConfirm: async () => {
      try { for (const p of resetPaths) if (get(p) !== undefined) await saveField(area, p, null, `${title}: back to the original`, get(p)); }
      catch (e) { notify('That didn’t save', plainError(e)); }
    },
  });
  const changedFromOriginal = (resetPaths ?? []).some((p) => get(p) !== undefined);

  return (
    <div style={K.page}>
      <PageHeader back={{ to: '/admin/editor', label: 'Hub Editor' }} title={title} subtitle={subtitle}
        actionLabel={saving ? 'Saving…' : dirty ? 'Save' : 'Saved'} onAction={save} actionDisabled={!dirty || saving}
        extras={dirty ? <button style={K.ghost} onClick={onDiscard}>Discard</button> : null} phoneExtras="inline" />
      {children}
      {changedFromOriginal ? (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 24 }}>
          <button style={K.ghost} onClick={reset}>Back to the original</button>
        </div>
      ) : null}
      {dialogNode}
    </div>
  );
}

export function Card({ title, hint, right, children, style }) {
  return (
    <section style={{ ...K.card, ...style }}>
      {title || right ? (
        <div style={K.cardHead}>
          <div style={{ minWidth: 0, flex: 1 }}>{title ? (typeof title === 'string' ? <h2 style={K.cardTitle}>{title}</h2> : title) : null}{hint ? <p style={K.hint}>{hint}</p> : null}</div>
          {right ? <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{right}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

// Rows that can be moved up and down, removed, and added to.
export function Rows({ items, onChange, render, onAdd, addLabel = '+ Add', empty = 'Nothing here yet.', keyOf = (x, i) => i }) {
  const move = (i, d) => { const a = [...items]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); onChange(a); };
  const remove = (i) => onChange(items.filter((_, j) => j !== i));
  const set = (i, v) => onChange(items.map((x, j) => (j === i ? v : x)));
  return (
    <div>
      {items.length === 0 ? <p style={K.hint}>{empty}</p> : null}
      {items.map((x, i) => (
        <div key={keyOf(x, i)} style={K.row}>
          <div style={K.rowBody}>{render(x, (v) => set(i, v), i)}</div>
          <div style={K.rowTools}>
            <button style={K.icon} aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button style={K.icon} aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button style={{ ...K.icon, color: 'var(--danger)' }} aria-label="Remove" onClick={() => remove(i)}>×</button>
          </div>
        </div>
      ))}
      {onAdd ? <button style={{ ...K.ghost, marginTop: 10 }} onClick={onAdd}>{addLabel}</button> : null}
    </div>
  );
}

export function Text({ value, onChange, placeholder, style, bold }) {
  return <input style={{ ...K.input, ...(bold ? { fontWeight: 600 } : {}), ...style }} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}
export function Area({ value, onChange, placeholder, rows = 2 }) {
  return <textarea style={{ ...K.input, minHeight: rows * 22 + 20, resize: 'vertical', lineHeight: 1.45 }} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}
export function Num({ value, onChange, min = 0, max = 999, suffix }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <input type="number" min={min} max={max} style={{ ...K.input, width: 90 }} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
      {suffix ? <span style={K.hint}>{suffix}</span> : null}
    </span>
  );
}
export function Label({ children }) { return <p style={K.label}>{children}</p>; }

// A list of short words (jobs, times, types): chips with ×, and a box to add.
export function Chips({ values, onChange, placeholder = 'Add…', check, suggestions }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const add = () => {
    const v = text.trim();
    if (!v) return;
    const problem = check ? check(v) : null;
    if (problem) { setErr(problem); return; }
    if (!values.includes(v)) onChange([...values, v]);
    setText(''); setErr('');
  };
  return (
    <div>
      <div style={K.chips}>
        {values.map((v) => (
          <span key={v} style={K.chip}>{v}<button style={K.chipX} aria-label={'Remove ' + v} onClick={() => onChange(values.filter((x) => x !== v))}>×</button></span>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <input style={K.input} list={suggestions ? 'sugg-' + placeholder : undefined} value={text} placeholder={placeholder} onChange={(e) => { setText(e.target.value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        {suggestions ? <datalist id={'sugg-' + placeholder}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist> : null}
        <button style={K.ghost} onClick={add}>Add</button>
      </div>
      {err ? <p style={{ ...K.hint, color: 'var(--danger)' }}>{err}</p> : null}
    </div>
  );
}

export function Toggle({ on, onChange, label, hint }) {
  return (
    <button style={K.switchRow} onClick={() => onChange(!on)} role="switch" aria-checked={!!on}>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left' }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{label}</span>
        {hint ? <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{hint}</span> : null}
      </span>
      <span style={{ ...K.track, ...(on ? K.trackOn : {}) }}><span style={{ ...K.knob, ...(on ? K.knobOn : {}) }} /></span>
    </button>
  );
}

export function Select({ value, onChange, options, style }) {
  return (
    <select style={{ ...K.input, ...style }} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';
export const uniqueKey = (base, taken) => { let k = base; let n = 2; while (taken.includes(k)) k = base + '-' + n++; return k; };

const ghost = { padding: '8px 14px', minHeight: 36, borderRadius: 999, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.6)', color: 'var(--text-primary)', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' };
export const K = {
  page: { padding: '40px max(22px, min(48px, 4vw)) 56px', maxWidth: 1180 },
  card: { background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, padding: '18px 20px', marginBottom: 14, boxShadow: 'var(--shadow-md)' },
  cardHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 8 },
  cardTitle: { fontSize: 18, fontWeight: 700, letterSpacing: -0.3, margin: 0, color: 'var(--text-primary)' },
  hint: { fontSize: 13, color: 'var(--text-secondary)', margin: '4px 0 0', lineHeight: 1.45 },
  label: { fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)', margin: '14px 0 6px' },
  row: { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 0', borderTop: '1px solid var(--border)' },
  rowBody: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 },
  rowTools: { display: 'flex', gap: 4, flexShrink: 0, paddingTop: 2 },
  icon: { width: 34, height: 34, borderRadius: 17, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.6)', color: 'var(--text-secondary)', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0 },
  input: { width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-inset)', color: 'var(--text-primary)', fontSize: 16, fontFamily: 'inherit', outline: 'none', minWidth: 0 },
  ghost,
  chips: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  chip: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 6px 5px 12px', borderRadius: 999, background: 'rgba(var(--ink-rgb), 0.06)', fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' },
  chipX: { border: 'none', background: 'none', color: 'var(--text-secondary)', fontSize: 15, cursor: 'pointer', width: 24, height: 24, borderRadius: 12, padding: 0 },
  switchRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 12px', borderRadius: 14, background: 'rgba(var(--paper-rgb), 0.45)', border: '1px solid rgba(var(--ink-rgb), 0.06)', cursor: 'pointer', fontFamily: 'inherit', color: 'var(--text-primary)', width: '100%' },
  track: { width: 44, height: 26, borderRadius: 13, background: 'rgba(var(--ink-rgb), 0.15)', position: 'relative', flexShrink: 0, transition: 'background 0.2s' },
  trackOn: { background: 'var(--neon)' },
  knob: { position: 'absolute', top: 3, left: 3, width: 20, height: 20, borderRadius: 10, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.2)', transition: 'left 0.2s' },
  knobOn: { left: 21 },
  h2: { fontSize: 22, fontWeight: 700, letterSpacing: -0.4, color: 'var(--text-primary)', margin: '18px 0 10px' },
  two: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 10 },
};
