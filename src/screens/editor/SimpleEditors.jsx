import React, { useMemo, useState } from 'react';
import { collection, getDocs, writeBatch, doc } from 'firebase/firestore';
import { db } from '../../firebaseConfig';
import { useDialog } from '../../hooks/useDialog';
import { plainError } from '../../lib/errors';
import { useHubConfig } from '../../context/HubConfigContext';
import { useCustomLocations } from '../../context/CustomLocationsContext';
import { brands } from '../../data/mockData';
import { DEFAULTS } from '../../data/hubConfigAreas';
import { INTEGRATIONS } from '../../data/integrations';
import { OPERATIONAL_ITEMS } from '../../data/locationTiles';
import { categories } from '../../data/mockData';
import { renewalTypes, RENEWAL_TYPES_WITH_OPENING_TASK, RENEWAL_WARNING_WINDOW_DAYS } from '../../data/renewalTypes';
import { PRE_OPENING_ORDERS_SECTIONS, OPERATIONAL_POC_SECTIONS } from '../../data/openingChecklistData';
import { EditorShell, Card, Rows, Text, Area, Num, Chips, Toggle, Label, useDraft, slug, uniqueKey, K } from './kit';

// Hub Editor, Part B (Dec 2026): the smaller page editors.
const clone = (x) => JSON.parse(JSON.stringify(x));
const tagAdded = (list, defaults, key) => list.map((x) => (defaults.some((d) => d[key] === x[key]) ? x : { ...x, added: true }));

// Every open location, for "hide at" choices.
function useAllLocations() {
  const { getByBrand } = useCustomLocations();
  return brands.flatMap((b) => [...(b.locations ?? []), ...getByBrand(b.id)].map((l) => ({ id: l.id, label: `${b.name} · ${l.name}` })));
}

export function IntegrationsEditor() {
  const { version } = useHubConfig();
  const current = useMemo(() => clone(INTEGRATIONS), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  return (
    <EditorShell area="integrations" title="Integrations" subtitle="The systems listed on every location's Integrations page."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['list']}
      makeSaves={() => [{ path: 'list', value: tagAdded(draft, DEFAULTS.integrations, 'key') }]} summary="Integrations updated">
      <Card title="Systems" hint="Name and one line on what it brings in.">
        <Rows items={draft} onChange={setDraft} keyOf={(x) => x.key}
          render={(x, set) => (<><Text bold value={x.label} onChange={(v) => set({ ...x, label: v })} placeholder="Name" /><Text value={x.blurb} onChange={(v) => set({ ...x, blurb: v })} placeholder="What it brings in" /></>)}
          onAdd={() => setDraft([...draft, { key: uniqueKey('system', draft.map((d) => d.key)), label: '', blurb: '', added: true }])} addLabel="+ Add a system" />
      </Card>
    </EditorShell>
  );
}

export function TilesEditor() {
  const { version } = useHubConfig();
  const locations = useAllLocations();
  const current = useMemo(() => clone(OPERATIONAL_ITEMS), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  return (
    <EditorShell area="tiles" title="Location page tiles" subtitle="The Operations tiles on every location page."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['list']}
      makeSaves={() => [{ path: 'list', value: draft.map(({ key, title, subtitle, hidden, hideAt }) => ({ key, title, subtitle, hidden: !!hidden, hideAt: hideAt ?? [] })) }]} summary="Location page tiles updated">
      <Card title="Tiles" hint="Each tile opens its own page, so tiles can be renamed, reordered and hidden, not added. Who can open each one still follows Who sees what.">
        <Rows items={draft} onChange={setDraft} keyOf={(x) => x.key}
          render={(x, set) => (
            <>
              <Text bold value={x.title} onChange={(v) => set({ ...x, title: v })} />
              <Text value={x.subtitle} onChange={(v) => set({ ...x, subtitle: v })} />
              <Toggle on={!x.hidden} onChange={(v) => set({ ...x, hidden: !v })} label="Show on every location" />
              {!x.hidden ? (
                <details>
                  <summary style={{ ...K.hint, cursor: 'pointer' }}>Hidden at {(x.hideAt ?? []).length ? `${x.hideAt.length} location${x.hideAt.length === 1 ? '' : 's'}` : 'no locations'}</summary>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                    {locations.map((l) => (
                      <label key={l.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
                        <input type="checkbox" checked={(x.hideAt ?? []).includes(l.id)} onChange={(e) => set({ ...x, hideAt: e.target.checked ? [...(x.hideAt ?? []), l.id] : (x.hideAt ?? []).filter((i) => i !== l.id) })} />
                        Hide at {l.label}
                      </label>
                    ))}
                  </div>
                </details>
              ) : null}
            </>
          )} />
      </Card>
    </EditorShell>
  );
}

export function FoldersEditor() {
  const { version } = useHubConfig();
  const current = useMemo(() => categories.map(({ id, label, items }) => ({ id, label, items: [...items] })), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  return (
    <EditorShell area="folders" title="Folders" subtitle="The folders on every location, and the suggested folders inside each."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['list']}
      makeSaves={() => [{ path: 'list', value: draft.map((f) => ({ ...f, items: f.items.map((x) => x.trim()).filter(Boolean) })) }]} summary="Folders updated">
      <p style={{ ...K.hint, marginBottom: 12 }}>Folders can be renamed, reordered and given different items. Nothing in Drive is renamed or deleted from here: new items are made the next time "Set up Drive folders" runs on a location. If you rename a folder here, rename it in Drive too before running that, or Drive gets a second folder. Who can open each folder stays in Who sees what.</p>
      {draft.map((f, i) => {
        const set = (v) => setDraft(draft.map((x, j) => (j === i ? v : x)));
        const move = (d) => { const a = [...draft]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); setDraft(a); };
        return (
          <Card key={f.id} right={<><button style={K.icon} aria-label="Move up" disabled={i === 0} onClick={() => move(-1)}>↑</button><button style={K.icon} aria-label="Move down" disabled={i === draft.length - 1} onClick={() => move(1)}>↓</button></>}
            title={<Text bold value={f.label} onChange={(v) => set({ ...f, label: v })} style={{ fontSize: 17 }} />}>
            <Label>Inside {f.label || 'this folder'}</Label>
            <Rows items={f.items} onChange={(items) => set({ ...f, items })} render={(it, setIt) => <Text value={it} onChange={setIt} />}
              onAdd={() => set({ ...f, items: [...f.items, ''] })} addLabel="+ Add a folder inside" />
          </Card>
        );
      })}
    </EditorShell>
  );
}

export function RenewalsEditor() {
  const { version } = useHubConfig();
  const current = useMemo(() => ({ types: [...renewalTypes], openingTask: [...RENEWAL_TYPES_WITH_OPENING_TASK], warningDays: RENEWAL_WARNING_WINDOW_DAYS }), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  return (
    <EditorShell area="renewals" title="Renewals" subtitle="The permits and leases every location tracks, and when the Hub starts warning."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['types', 'openingTask', 'warningDays']}
      makeSaves={() => [
        { path: 'types', value: draft.types }, { path: 'openingTask', value: draft.openingTask.filter((t) => draft.types.includes(t)) },
        { path: 'warningDays', value: Number(draft.warningDays) > 0 ? Number(draft.warningDays) : 60 },
      ]} summary="Renewals updated">
      <Card title="Renewal types" hint="Each location gets one of each. Removing a type stops new locations getting it; records already made stay. To rename one, add the new name and remove the old.">
        <Rows items={draft.types} onChange={(types) => setDraft({ ...draft, types })}
          render={(t) => (
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>{t}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={draft.openingTask.includes(t)} onChange={(e) => setDraft({ ...draft, openingTask: e.target.checked ? [...draft.openingTask, t] : draft.openingTask.filter((x) => x !== t) })} />
                Also a task when a new location's opening date is set
              </span>
            </label>
          )} />
        <Label>Add a type</Label>
        <Chips values={[]} onChange={(added) => added[0] && !draft.types.includes(added[0]) && setDraft({ ...draft, types: [...draft.types, added[0]] })} placeholder="e.g. Fire Inspection" />
      </Card>
      <Card title="Warnings" hint="When a permit first shows as due soon on Home and the renewals page, and the first warning email goes out. Then 30 and 7 days, and on the day.">
        <Num value={draft.warningDays} onChange={(v) => setDraft({ ...draft, warningDays: v })} min={7} max={365} suffix="days before it expires" />
      </Card>
    </EditorShell>
  );
}

export function PocEditor() {
  const { version } = useHubConfig();
  const sections = [...PRE_OPENING_ORDERS_SECTIONS, ...OPERATIONAL_POC_SECTIONS];
  const current = useMemo(() => Object.fromEntries(sections.map((s) => [s.key, [...s.items]])), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  const group = (title, list) => (
    <>
      <h2 style={{ fontSize: 22, fontWeight: 700, letterSpacing: -0.4, margin: '18px 0 10px' }}>{title}</h2>
      {list.map((s) => (
        <Card key={s.key} title={s.label}>
          <Rows items={draft[s.key] ?? []} onChange={(items) => setDraft({ ...draft, [s.key]: items })} render={(it, set) => <Text value={it} onChange={set} />}
            onAdd={() => setDraft({ ...draft, [s.key]: [...(draft[s.key] ?? []), ''] })} addLabel="+ Add a contact slot" />
        </Card>
      ))}
    </>
  );
  return (
    <EditorShell area="poc" title="Operational POC" subtitle="The contact slots every location fills in."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['sections']}
      makeSaves={() => [{ path: 'sections', value: Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v.map((x) => x.trim()).filter(Boolean)])) }]} summary="Operational POC slots updated">
      <PocSync dirty={dirty} />
      {group('Operational POC', OPERATIONAL_POC_SECTIONS)}
      {group('Pre-opening orders', PRE_OPENING_ORDERS_SECTIONS)}
    </EditorShell>
  );
}

// Brings every location's contact slots in line with the saved list: adds
// the new slots, and removes slots no longer on the list that nobody has
// filled in or been asked to fill in. Filled-in contacts are never touched.
function PocSync({ dirty }) {
  const { dialogNode, confirm, notify } = useDialog();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const snap = await getDocs(collection(db, 'openingOngoingContacts'));
      const byLoc = {};
      snap.docs.forEach((d) => { const x = d.data(); (byLoc[x.locationId] ??= []).push({ ref: d.ref, ...x }); });
      const sections = [...PRE_OPENING_ORDERS_SECTIONS, ...OPERATIONAL_POC_SECTIONS];
      const wanted = sections.flatMap((s) => s.items.map((item) => [s.label, item]));
      let added = 0; let removed = 0; let batch = writeBatch(db); let n = 0;
      const flush = async () => { if (n) { await batch.commit(); batch = writeBatch(db); n = 0; } };
      for (const [loc, list] of Object.entries(byLoc)) {
        const have = new Set(list.map((c) => c.section + '::' + c.item));
        let order = Math.max(0, ...list.map((c) => c.order ?? 0));
        const brandId = list[0]?.brandId ?? null;
        for (const [section, item] of wanted) {
          if (have.has(section + '::' + item)) continue;
          batch.set(doc(collection(db, 'openingOngoingContacts')), { locationId: loc, brandId, section, item, who: '', vendor: '', contactNameNumber: '', accountNumber: '', order: ++order });
          added++; if (++n >= 400) await flush();
        }
        const keep = new Set(wanted.map(([a, b]) => a + '::' + b));
        for (const c of list) {
          const empty = !(c.who || c.vendor || c.contactNameNumber || c.accountNumber) && !c.assignedToUid && !(c.assignedToUids ?? []).length;
          if (!keep.has(c.section + '::' + c.item) && empty) { batch.delete(c.ref); removed++; if (++n >= 400) await flush(); }
        }
      }
      await flush();
      notify('Every location is up to date', `${added} slot${added === 1 ? '' : 's'} added, ${removed} empty slot${removed === 1 ? '' : 's'} removed. Filled-in contacts weren't touched.`);
    } catch (e) { notify('That didn\u2019t finish', plainError(e)); }
    setBusy(false);
  };
  return (
    <Card title="Every location" hint="Saving changes the list. This puts the saved list on every location that already has contacts: new slots are added, and slots you removed go away only if nobody has filled them in or been asked to.">
      <button style={K.ghost} disabled={dirty || busy} onClick={() => confirm({ title: 'Bring every location up to date?', body: 'New slots are added everywhere. Removed slots go only where they are empty and unassigned.', confirmLabel: 'Update', onConfirm: run })}>
        {busy ? 'Updating…' : dirty ? 'Save first' : 'Bring every location up to date'}
      </button>
      {dialogNode}
    </Card>
  );
}

export { Area };
