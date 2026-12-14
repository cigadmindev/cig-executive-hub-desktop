import React, { useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { useAuth } from '../../context/AuthContext';
import { useHubConfig } from '../../context/HubConfigContext';
import { useCustomLocations } from '../../context/CustomLocationsContext';
import { brands } from '../../data/mockData';
import { defaultBrands, archivedBrands } from '../../data/hubConfig';
import { brandColors } from '../../theme/colors';
import PageHeader from '../../components/PageHeader';
import { useDialog } from '../../hooks/useDialog';
import { modalBackdrop, modalSurface } from '../../theme/modal';
import { fmtDay } from '../../lib/dates';
import { plainError } from '../../lib/errors';

// Hub Editor › Restaurants & Locations (Round 2, Dec 2026).
// Rename, executives-only, close and reopen restaurants and locations, and
// the Archive of closed restaurants. Closing a whole restaurant runs on the
// server (functions/hubEditor.js) because it moves Drive folders and logins.
const fns = () => getFunctions(undefined, 'us-central1');
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayLabel = (key) => { if (!key) return ''; const [y, m, d] = key.split('-').map(Number); return fmtDay(new Date(y, m - 1, d).getTime()); };
const word = (name) => (name.replace(/['’]/g, '').split(/\s+/)[0] || name).toUpperCase();

export default function RestaurantsEditor() {
  const { user, realUser, users } = useAuth();
  const { version, restaurants, saveField, logChange } = useHubConfig();
  const { allLocations, updateLocation, deleteLocation } = useCustomLocations();
  const { dialogNode, confirm, notify } = useDialog();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(null); // { kind, id, value }
  const [closing, setClosing] = useState(null); // brand
  const [typed, setTyped] = useState(null); // { title, body, word, label, run }
  const [busy, setBusy] = useState(false);

  // Every location of a restaurant, closed ones too.
  const locationsOf = useMemo(() => (brandId) => {
    const builtIn = (defaultBrands.find((b) => b.id === brandId)?.locations ?? []).map((l) => {
      const c = restaurants.locations?.[l.id] ?? {};
      return { id: l.id, name: c.name ?? l.name, closed: c.closed ?? null, builtIn: true };
    });
    const added = allLocations.filter((l) => l.brandId === brandId).map((l) => ({ id: l.id, name: l.name, closed: l.closed ?? null, builtIn: false }));
    return [...builtIn, ...added];
  }, [restaurants, allLocations, version]); // eslint-disable-line react-hooks/exhaustive-deps

  if (user?.role !== 'admin') return <Navigate to="/profile" replace />;

  const me = { by: realUser?.uid ?? null, byName: realUser?.name ?? '' };
  const run = async (fn) => { try { setBusy(true); await fn(); } catch (e) { notify('That didn’t save', plainError(e)); } finally { setBusy(false); } };

  const saveName = (kind, id, oldName, value) => run(async () => {
    const name = value.trim();
    if (!name || name === oldName) return;
    if (kind === 'brand') await saveField('restaurants', `brands.${id}.name`, name, `Renamed ${oldName} to ${name}`, restaurants.brands?.[id]?.name ?? null);
    else if (kind === 'builtIn') await saveField('restaurants', `locations.${id}.name`, name, `Renamed location ${oldName} to ${name}`, restaurants.locations?.[id]?.name ?? null);
    else {
      await updateLocation(id, { name });
      await logChange({ area: 'restaurants', docPath: 'customLocations/' + id, path: 'name', before: oldName, after: name, summary: `Renamed location ${oldName} to ${name}`, undo: true });
    }
    setEditing(null);
  });

  const toggle = (b, key, label) => run(async () => {
    const before = restaurants.brands?.[b.id]?.[key] ?? null;
    const now = !b[key];
    await saveField('restaurants', `brands.${b.id}.${key}`, now, `${b.name}: ${label} ${now ? 'on' : 'off'}`, before);
  });

  const closeLocation = (b, l) => confirm({
    title: `Close ${b.name} ${l.name}?`,
    body: 'It leaves every list and its reminders stop. Everything it has is kept, and you can reopen it here. Its Drive folders stay where they are.',
    confirmLabel: 'Close location', tone: 'danger',
    onConfirm: () => run(async () => {
      const closed = { on: todayKey(), at: Date.now(), ...me };
      if (l.builtIn) await saveField('restaurants', `locations.${l.id}.closed`, closed, `Closed ${b.name} ${l.name}`, null);
      else {
        await updateLocation(l.id, { closed });
        await logChange({ area: 'restaurants', docPath: 'customLocations/' + l.id, path: 'closed', before: null, after: closed, summary: `Closed ${b.name} ${l.name}`, undo: true });
      }
    }),
  });

  const reopenLocation = (b, l) => run(async () => {
    if (l.builtIn) await saveField('restaurants', `locations.${l.id}.closed`, null, `Reopened ${b.name} ${l.name}`, l.closed);
    else {
      await updateLocation(l.id, { closed: null });
      await logChange({ area: 'restaurants', docPath: 'customLocations/' + l.id, path: 'closed', before: l.closed, after: null, summary: `Reopened ${b.name} ${l.name}`, undo: true });
    }
  });

  const removeLocation = (b, l) => setTyped({
    title: `Delete ${b.name} ${l.name}?`,
    body: 'Everything under it is removed for good: checklists, contacts, renewals, schedules. Closing it keeps all of that. This cannot be undone.',
    word: word(l.name), label: 'Delete for good',
    run: () => run(async () => {
      await deleteLocation(l.id);
      await logChange({ area: 'restaurants', summary: `Deleted ${b.name} ${l.name}`, undo: false });
    }),
  });

  const reopenRestaurant = (b) => setTyped({
    title: `Reopen ${b.name}?`,
    body: 'It comes back into every list and its Drive folder moves back out of the Archive. Logins that were moved are not changed back - add it to anyone who needs it in Manage Logins.',
    word: word(b.name), label: 'Reopen', tone: 'default',
    run: () => run(async () => {
      const res = await httpsCallable(fns(), 'reopenRestaurant')({ brandId: b.id, brandName: b.name });
      notify(`${b.name} is open again`, res.data?.driveError ? `It's back in the Hub, but the Drive folder didn't move: ${res.data.driveError}` : 'It’s back in the Hub, and its Drive folder is out of the Archive.');
    }),
  });

  const nameOfUid = (uid) => users?.find?.((u) => u.uid === uid || u.id === uid)?.name ?? '';

  return (
    <div style={styles.page}>
      <PageHeader back={{ to: '/admin/editor', label: 'Hub Editor' }} title="Restaurants & Locations" subtitle="Rename, close and reopen. Closing keeps everything; deleting doesn't." />
      <p style={{ ...styles.hint, marginBottom: 12 }}>Renaming changes the name in the Hub and its emails, not in Drive. Rename the Drive folder too before running "Set up Drive folders", or Drive gets a second folder.</p>

      {brands.map((b) => {
        const locs = locationsOf(b.id);
        const open = locs.filter((l) => !l.closed);
        const shut = locs.filter((l) => l.closed);
        const isEditing = editing?.kind === 'brand' && editing.id === b.id;
        return (
          <section key={b.id} style={styles.card}>
            <div style={styles.head}>
              <span style={{ ...styles.dot, background: brandColors[b.name] ?? brandColors[defaultBrands.find((d) => d.id === b.id)?.name] ?? '#A1A1AA' }} />
              {isEditing ? (
                <NameInput value={editing.value} onChange={(v) => setEditing({ ...editing, value: v })} onSave={() => saveName('brand', b.id, b.name, editing.value)} onCancel={() => setEditing(null)} />
              ) : (
                <>
                  <h2 style={styles.name}>{b.name}</h2>
                  <button style={styles.link} onClick={() => setEditing({ kind: 'brand', id: b.id, value: b.name })}>Rename</button>
                </>
              )}
            </div>

            <div style={styles.switches}>
              <Switch on={!!b.execOnly} label="Executives only" hint="Admins, executives, and people with it on their login" onClick={() => toggle(b, 'execOnly', 'executives only')} disabled={busy} />
              {b.execOnly ? <Switch on={!!b.showLocked} label="Show it to everyone, locked" hint="Others see it on Home and can ask for access" onClick={() => toggle(b, 'showLocked', 'shown locked')} disabled={busy} /> : null}
            </div>

            <p style={styles.label}>Locations</p>
            {open.length === 0 ? <p style={styles.hint}>No locations yet. Add one from the restaurant's page (top right).</p> : null}
            {open.map((l) => {
              const ed = editing?.kind === 'loc' && editing.id === l.id;
              return (
                <div key={l.id} style={styles.row}>
                  {ed ? (
                    <NameInput value={editing.value} onChange={(v) => setEditing({ ...editing, value: v })} onSave={() => saveName(l.builtIn ? 'builtIn' : 'custom', l.id, l.name, editing.value)} onCancel={() => setEditing(null)} />
                  ) : (
                    <>
                      <span style={styles.rowName}>{l.name}</span>
                      <span style={styles.rowBtns}>
                        <button style={styles.ghost} onClick={() => setEditing({ kind: 'loc', id: l.id, value: l.name })}>Rename</button>
                        <button style={styles.ghost} onClick={() => closeLocation(b, l)} disabled={busy}>Close</button>
                        {!l.builtIn ? <button style={{ ...styles.ghost, color: 'var(--danger)' }} onClick={() => removeLocation(b, l)} disabled={busy}>Delete</button> : null}
                      </span>
                    </>
                  )}
                </div>
              );
            })}
            {shut.map((l) => (
              <div key={l.id} style={{ ...styles.row, opacity: 0.7 }}>
                <span style={styles.rowName}>{l.name} <span style={styles.tag}>Closed {dayLabel(l.closed.on)}</span></span>
                <button style={styles.ghost} onClick={() => reopenLocation(b, l)} disabled={busy}>Reopen</button>
              </div>
            ))}

            <div style={styles.foot}>
              <button style={styles.ghost} onClick={() => navigate('/brand/' + b.id)}>Open restaurant</button>
              <button style={{ ...styles.ghost, color: 'var(--danger)' }} onClick={() => setClosing(b)} disabled={busy}>Close restaurant…</button>
            </div>
          </section>
        );
      })}

      <h2 style={styles.section}>Archive</h2>
      <p style={styles.hint}>Closed restaurants. Only admins can see them. Their Drive folders are in "Archive" at the top of the shared drive.</p>
      {archivedBrands.length === 0 ? <div style={styles.card}><p style={styles.hint}>Nothing closed.</p></div> : null}
      {archivedBrands.map((b) => {
        const c = b.closed;
        return (
          <section key={b.id} style={styles.card}>
            <div style={styles.head}><h2 style={styles.name}>{b.name}</h2><span style={styles.tag}>Closed {dayLabel(c.on)}</span></div>
            {c.handedTo?.name ? <p style={styles.meta}>Building handed to {c.handedTo.name}</p> : null}
            {c.movedUids?.length ? <p style={styles.meta}>Moved on logins: {c.movedUids.map(nameOfUid).filter(Boolean).join(', ') || c.movedUids.length + ' people'}</p> : null}
            <p style={styles.meta}>Closed by {c.byName || 'an admin'}{c.note ? ` · ${c.note}` : ''}</p>
            <div style={styles.foot}>
              {c.driveFolderId ? <a style={{ ...styles.ghost, textDecoration: 'none' }} href={'https://drive.google.com/drive/folders/' + c.driveFolderId} target="_blank" rel="noreferrer">Open in Drive</a> : null}
              <button style={styles.ghost} onClick={() => reopenRestaurant(b)} disabled={busy}>Reopen…</button>
            </div>
          </section>
        );
      })}

      {closing ? <CloseRestaurant brand={closing} users={users ?? []} locationsOf={locationsOf} onClose={() => setClosing(null)} onDone={(res, b, handTo) => {
        setClosing(null);
        const lines = [
          res.driveMoved ? 'Its Drive folder is in the Archive.' : `Drive didn't move: ${res.driveError || 'unknown'}`,
          handTo ? `${res.contacts ?? 0} contacts and ${res.renewals ?? 0} renewals copied to ${handTo.name}.` : null,
          res.moved?.length ? `Moved on logins: ${res.moved.map((m) => m.name).join(', ')}.` : null,
        ].filter(Boolean);
        notify(`${b.name} is closed`, lines.join(' '));
      }} /> : null}

      {typed ? <TypedConfirm {...typed} onClose={() => setTyped(null)} /> : null}
      {dialogNode}
    </div>
  );
}

function NameInput({ value, onChange, onSave, onCancel }) {
  return (
    <span style={styles.edit}>
      <input autoFocus style={styles.input} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onSave(); if (e.key === 'Escape') onCancel(); }} />
      <button style={styles.ghost} onClick={onCancel}>Cancel</button>
      <button style={styles.primary} onClick={onSave}>Save</button>
    </span>
  );
}

function Switch({ on, label, hint, onClick, disabled }) {
  return (
    <button style={styles.switchRow} onClick={onClick} disabled={disabled} role="switch" aria-checked={on}>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left' }}>
        <span style={styles.switchLabel}>{label}</span>
        <span style={styles.switchHint}>{hint}</span>
      </span>
      <span style={{ ...styles.track, ...(on ? styles.trackOn : {}) }}><span style={{ ...styles.knob, ...(on ? styles.knobOn : {}) }} /></span>
    </button>
  );
}

function TypedConfirm({ title, body, word: w, label, tone = 'danger', run, onClose }) {
  const [text, setText] = useState('');
  const ok = text.trim().toUpperCase() === w;
  return (
    <div data-modal="" style={modalBackdrop} onClick={onClose}>
      <div style={{ ...modalSurface, padding: 24, width: 'min(420px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <h2 style={styles.mTitle}>{title}</h2>
        <p style={styles.mBody}>{body}</p>
        <p style={styles.mBody}>Type <b style={{ color: 'var(--text-primary)' }}>{w}</b> to confirm.</p>
        <input autoFocus style={{ ...styles.input, width: '100%' }} value={text} onChange={(e) => setText(e.target.value)} />
        <div style={styles.mButtons}>
          <button style={styles.ghost} onClick={onClose}>Cancel</button>
          <button style={{ ...styles.primary, ...(tone === 'danger' ? { background: 'var(--danger)', color: '#fff' } : {}), opacity: ok ? 1 : 0.4 }} disabled={!ok} onClick={() => { onClose(); run(); }}>{label}</button>
        </div>
      </div>
    </div>
  );
}

// Close a restaurant: when and who's next, what happens, confirm.
function CloseRestaurant({ brand, users, locationsOf, onClose, onDone }) {
  const [step, setStep] = useState(1);
  const [on, setOn] = useState(todayKey());
  const [to, setTo] = useState(''); // 'brandId|locationId'
  const [copy, setCopy] = useState(true);
  const [move, setMove] = useState(true);
  const [showLocked, setShowLocked] = useState(true);
  const [note, setNote] = useState('');
  const [text, setText] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const targets = brands.filter((b) => b.id !== brand.id).flatMap((b) => locationsOf(b.id).filter((l) => !l.closed).map((l) => ({ key: b.id + '|' + l.id, brand: b, loc: l, label: `${b.name} · ${l.name}` })));
  const target = targets.find((t) => t.key === to) ?? null;
  const onLogin = users.filter((u) => u.active !== false && (u.permissions?.brandIds ?? []).includes(brand.id));
  const onlyHere = onLogin.filter((u) => (u.permissions?.brandIds ?? []).length === 1);
  const w = word(brand.name);

  const go = async () => {
    setWorking(true); setError('');
    try {
      const handTo = target ? { brandId: target.brand.id, locationId: target.loc.id, name: target.label } : null;
      const res = await httpsCallable(fns(), 'closeRestaurant')({
        brandId: brand.id, brandName: brand.name, closedOn: on, handTo, copyBuilding: !!target && copy, moveAccess: !!target && move,
        showHandToLocked: !!target && !!target.brand.execOnly && showLocked, note: note.trim(),
      });
      onDone(res.data ?? {}, brand, handTo);
    } catch (e) { setError(plainError(e)); setWorking(false); }
  };

  const Check = ({ on: c, set, children }) => (
    <label style={styles.check}><input type="checkbox" checked={c} onChange={(e) => set(e.target.checked)} style={{ width: 18, height: 18 }} /> <span>{children}</span></label>
  );
  const Line = ({ k, v, warn }) => <div style={styles.row}><span style={styles.rowName}>{k}</span><span style={{ fontSize: 13, fontWeight: 600, color: warn ? '#B45309' : 'var(--success, #1f8a4c)' }}>{v}</span></div>;

  return (
    <div data-modal="" style={modalBackdrop} onClick={working ? undefined : onClose}>
      <div style={{ ...modalSurface, padding: 24, width: 'min(480px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <p style={styles.stepNum}>Step {step} of 3</p>
        {step === 1 ? (
          <>
            <h2 style={styles.mTitle}>Close {brand.name}</h2>
            <label style={styles.fLabel}>Closed on</label>
            <input type="date" style={{ ...styles.input, width: '100%' }} value={on} onChange={(e) => setOn(e.target.value)} />
            <label style={styles.fLabel}>The building goes to</label>
            <select style={{ ...styles.input, width: '100%' }} value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Nobody</option>
              {targets.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
            {target ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                <Check on={copy} set={setCopy}>Copy the building's contacts (Operational POC) and its lease, building and sign permits to {target.label}. Nothing it already has is overwritten.</Check>
                <Check on={move} set={setMove}>Move everyone with {brand.name} on their login to {target.brand.name}.</Check>
                {target.brand.execOnly ? <Check on={showLocked} set={setShowLocked}>Show {target.brand.name} to everyone, locked. Only people with it on their login can open it.</Check> : null}
              </div>
            ) : null}
            <label style={styles.fLabel}>Note for History (optional)</label>
            <input style={{ ...styles.input, width: '100%' }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Lease ended" />
            <div style={styles.mButtons}><button style={styles.ghost} onClick={onClose}>Cancel</button><button style={styles.primary} onClick={() => setStep(2)} disabled={!on}>Next</button></div>
          </>
        ) : step === 2 ? (
          <>
            <h2 style={styles.mTitle}>What happens</h2>
            <Line k="Hidden from menus, pickers and Home" v="Yes" />
            <Line k="Reminders and emails" v="Stop" />
            <Line k="Receipts, reports, signed checklists" v="Kept" />
            <Line k="Who can open its history" v="Admins only" />
            <Line k="Drive folder" v="Moves to Archive" />
            {target && copy ? <Line k={`Building contacts and permits`} v={`Copied to ${target.brand.name}`} /> : null}
            {target && move ? <Line k={`${onLogin.length} ${onLogin.length === 1 ? 'person has' : 'people have'} it on their login`} v={`Moved to ${target.brand.name}`} /> : (
              onlyHere.length ? <Line k={`${onlyHere.length} ${onlyHere.length === 1 ? 'person only works' : 'people only work'} here`} v="Review" warn /> : null
            )}
            {(target && move ? onLogin : onlyHere).length ? <p style={styles.names}>{(target && move ? onLogin : onlyHere).map((u) => u.name).join(', ')}</p> : null}
            {!(target && move) && onlyHere.length ? <p style={styles.hint}>Nobody is switched off. After closing, move them in Manage Logins or use Offboarding.</p> : null}
            <div style={styles.mButtons}><button style={styles.ghost} onClick={() => setStep(1)}>Back</button><button style={styles.primary} onClick={() => setStep(3)}>Next</button></div>
          </>
        ) : (
          <>
            <h2 style={styles.mTitle}>Confirm</h2>
            <p style={styles.mBody}>Type <b style={{ color: 'var(--text-primary)' }}>{w}</b> to close {brand.name}. An admin can reopen it from the Archive.</p>
            <input autoFocus style={{ ...styles.input, width: '100%' }} value={text} onChange={(e) => setText(e.target.value)} />
            {error ? <p style={{ ...styles.mBody, color: 'var(--danger)', marginTop: 10 }}>{error}</p> : null}
            <div style={styles.mButtons}>
              <button style={styles.ghost} onClick={() => setStep(2)} disabled={working}>Back</button>
              <button style={{ ...styles.primary, background: 'var(--danger)', color: '#fff', opacity: text.trim().toUpperCase() === w && !working ? 1 : 0.4 }} disabled={text.trim().toUpperCase() !== w || working} onClick={go}>
                {working ? 'Closing…' : `Close ${brand.name}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const ghost = { padding: '8px 14px', minHeight: 36, borderRadius: 999, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.6)', color: 'var(--text-primary)', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center' };
const styles = {
  page: { padding: '40px max(22px, min(48px, 4vw)) 56px', maxWidth: 1180 },
  card: { background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, padding: '18px 20px', marginBottom: 14, boxShadow: 'var(--shadow-md)' },
  head: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  dot: { width: 12, height: 12, borderRadius: 6, flexShrink: 0 },
  name: { fontSize: 19, fontWeight: 700, letterSpacing: -0.3, margin: 0, color: 'var(--text-primary)' },
  link: { background: 'none', border: 'none', color: 'var(--neon)', fontWeight: 600, fontSize: 13, cursor: 'pointer', padding: 4, fontFamily: 'inherit' },
  switches: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 8, margin: '14px 0 6px' },
  switchRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 12px', borderRadius: 14, background: 'rgba(var(--paper-rgb), 0.45)', border: '1px solid rgba(var(--ink-rgb), 0.06)', cursor: 'pointer', fontFamily: 'inherit', color: 'var(--text-primary)' },
  switchLabel: { fontSize: 14, fontWeight: 600 },
  switchHint: { fontSize: 12, color: 'var(--text-secondary)' },
  track: { width: 44, height: 26, borderRadius: 13, background: 'rgba(var(--ink-rgb), 0.15)', position: 'relative', flexShrink: 0, transition: 'background 0.2s' },
  trackOn: { background: 'var(--neon)' },
  knob: { position: 'absolute', top: 3, left: 3, width: 20, height: 20, borderRadius: 10, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.2)', transition: 'left 0.2s' },
  knobOn: { left: 21 },
  label: { fontSize: 13, fontWeight: 700, color: 'var(--text-tertiary)', margin: '14px 0 6px' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 0', borderTop: '1px solid var(--border)', flexWrap: 'wrap' },
  rowName: { fontSize: 14, color: 'var(--text-primary)', minWidth: 0 },
  rowBtns: { display: 'flex', gap: 6, flexWrap: 'wrap' },
  foot: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12, flexWrap: 'wrap' },
  ghost,
  primary: { ...ghost, background: 'var(--ink)', color: 'var(--ink-text)', border: 'none' },
  tag: { fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'rgba(var(--ink-rgb), 0.08)', color: 'var(--text-secondary)', marginLeft: 6 },
  hint: { fontSize: 13, color: 'var(--text-secondary)', margin: '4px 0' },
  meta: { fontSize: 13, color: 'var(--text-secondary)', margin: '6px 0 0' },
  section: { fontSize: 22, fontWeight: 700, letterSpacing: -0.4, color: 'var(--text-primary)', margin: '28px 0 4px' },
  edit: { display: 'flex', gap: 6, alignItems: 'center', flex: 1, flexWrap: 'wrap' },
  input: { padding: '10px 12px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg-inset)', color: 'var(--text-primary)', fontSize: 16, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box', minWidth: 0, flex: 1 },
  mTitle: { fontSize: 21, fontWeight: 700, letterSpacing: -0.4, margin: '0 0 10px', color: 'var(--text-primary)' },
  mBody: { fontSize: 14.5, color: 'var(--text-secondary)', lineHeight: 1.5, margin: '0 0 10px' },
  mButtons: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 },
  stepNum: { fontSize: 13, fontWeight: 700, color: 'var(--neon)', margin: '0 0 6px' },
  fLabel: { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', margin: '12px 0 6px' },
  check: { display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14, color: 'var(--text-primary)', lineHeight: 1.4, cursor: 'pointer' },
  names: { fontSize: 13, color: 'var(--text-secondary)', margin: '8px 0 0' },
};
