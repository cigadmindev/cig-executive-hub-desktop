import React, { useMemo, useState } from 'react';
import { useHubConfig } from '../../context/HubConfigContext';
import { useCustomLocations } from '../../context/CustomLocationsContext';
import { brands } from '../../data/mockData';
import { DEFAULTS } from '../../data/hubConfigAreas';
import * as D from '../../data/dailyChecklists';
import { EditorShell, Card, Rows, Text, Area, Chips, Label, Select, useDraft, slug, uniqueKey, K } from './kit';

// Hub Editor › Daily Checklists (Part B, Dec 2026).
// Which lists each location runs, every list's tasks, and the temperature
// log. A day's checklist copies its tasks when it's started, so filed
// checklists never change; one still open picks up the new tasks next time.
const clone = (x) => JSON.parse(JSON.stringify(x));
const LIST_FIELDS = ['title', 'subtitle', 'intro', 'workers', 'tasks'];
const DAYS = [['', 'Every day'], ['0', 'Sundays'], ['1', 'Mondays'], ['2', 'Tuesdays'], ['3', 'Wednesdays'], ['4', 'Thursdays'], ['5', 'Fridays'], ['6', 'Saturdays']];
const TIME = /^(1[0-2]|[1-9]):[0-5]\d (AM|PM)$/;
const pickList = (l) => Object.fromEntries(['id', 'kind', 'custom', ...LIST_FIELDS].filter((f) => l[f] !== undefined).map((f) => [f, clone(l[f])]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export default function DailyEditor() {
  const { version } = useHubConfig();
  const { getByBrand } = useCustomLocations();
  const locations = brands.flatMap((b) => [...(b.locations ?? []), ...getByBrand(b.id)].map((l) => ({ id: l.id, label: `${b.name} · ${l.name}` })));
  const current = useMemo(() => {
    const log = D.DAILY_CHECKLISTS.find((l) => l.id === 'temp-log');
    return {
      lists: Object.fromEntries(D.DAILY_CHECKLISTS.filter((l) => l.kind !== 'log').map((l) => [l.id, pickList(l)])),
      at: clone(D.LISTS_AT),
      temp: { times: [...D.TEMP_LOG_TIMES], items: [...(log?.items ?? [])], notTasted: [...D.TEMP_LOG_NOT_TASTED], chefJobs: [...D.CHEF_JOBS], notAt: clone(D.TEMP_LOG_NOT_AT) },
    };
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  const [loc, setLoc] = useState(() => D.DAILY_LOCATIONS[0] ?? locations[0]?.id);
  const [open, setOpen] = useState(null); // list id being edited
  const [newList, setNewList] = useState(null); // { title, kind }

  const at = draft.at[loc] ?? [];
  const setAt = (ids) => setDraft({ ...draft, at: { ...draft.at, [loc]: ids } });
  const listName = (id) => (id === 'temp-log' ? 'Daily Time & Temperature Log' : draft.lists[id]?.title ?? id);
  const others = [...Object.keys(draft.lists), 'temp-log'].filter((id) => !at.includes(id));
  const setList = (id, patch) => setDraft({ ...draft, lists: { ...draft.lists, [id]: { ...draft.lists[id], ...patch } } });
  const setTemp = (patch) => setDraft({ ...draft, temp: { ...draft.temp, ...patch } });

  // Only what differs from the built-in lists is saved.
  const saves = () => {
    const defLists = Object.fromEntries(DEFAULTS.daily.lists.map((l) => [l.id, pickList(l)]));
    const lists = {};
    for (const [id, l] of Object.entries(draft.lists)) {
      if (!defLists[id]) lists[id] = { ...l, custom: true };
      else if (!same(l, defLists[id])) lists[id] = Object.fromEntries(LIST_FIELDS.map((f) => [f, l[f]]));
    }
    const atNote = {};
    for (const [k, v] of Object.entries(draft.at)) if (!same(v, DEFAULTS.daily.at[k] ?? [])) atNote[k] = v;
    const t = draft.temp; const temp = {};
    if (!same(t.times, DEFAULTS.daily.times)) temp.times = t.times;
    const defItems = DEFAULTS.daily.lists.find((l) => l.id === 'temp-log')?.items ?? [];
    if (!same(t.items, defItems)) temp.items = t.items;
    if (!same(t.notTasted, DEFAULTS.daily.notTasted)) temp.notTasted = t.notTasted;
    if (!same(t.chefJobs, DEFAULTS.daily.chefJobs)) temp.chefJobs = t.chefJobs;
    if (!same(t.notAt, DEFAULTS.daily.notAt)) temp.notAt = t.notAt;
    return [{ path: 'lists', value: Object.keys(lists).length ? lists : null }, { path: 'at', value: Object.keys(atNote).length ? atNote : null }, { path: 'temp', value: Object.keys(temp).length ? temp : null }];
  };

  const addNew = () => {
    const title = newList.title.trim();
    if (!title) return;
    const stem = uniqueKey('custom-' + slug(title).replace(/-(opening|closing)$/, ''), Object.keys(draft.lists).map((k) => k.replace(/-(opening|closing)$/, '')));
    const id = stem + '-' + newList.kind;
    setDraft({ ...draft, lists: { ...draft.lists, [id]: { id, kind: newList.kind, custom: true, title, subtitle: '', intro: 'Complete each task and initial the box once it is done.', workers: [], tasks: [] } }, at: { ...draft.at, [loc]: [...at, id] } });
    setNewList(null); setOpen(id);
  };

  const list = open && open !== 'temp-log' ? draft.lists[open] : null;
  const t = draft.temp;
  return (
    <EditorShell area="daily" title="Daily Checklists" subtitle="Opening and closing lists, and the temperature log."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['lists', 'at', 'temp']} makeSaves={saves} summary="Daily checklists updated">
      <Card title="Location">
        <Select value={loc} onChange={(v) => { setLoc(v); setOpen(null); }} options={locations.map((l) => [l.id, l.label + ((draft.at[l.id] ?? []).length ? '' : ' (no lists)')])} />
      </Card>

      <Card title="Lists here" hint="In the order they show. Removing a list here only stops it at this location.">
        <Rows items={at} onChange={setAt} keyOf={(x) => x}
          render={(id) => (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>{listName(id)} <span style={{ ...K.hint, display: 'inline' }}>· {id === 'temp-log' ? 'log' : draft.lists[id]?.kind}</span></span>
              <button style={K.ghost} onClick={() => setOpen(open === id ? null : id)}>{open === id ? 'Close' : 'Edit'}</button>
            </div>
          )} empty="No lists at this location yet." />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {others.length ? <Select value="" onChange={(v) => v && setAt([...at, v])} options={[['', '+ Add a list from another location…'], ...others.map((id) => [id, listName(id)])]} style={{ maxWidth: 360 }} /> : null}
          <button style={K.ghost} onClick={() => setNewList({ title: '', kind: 'opening' })}>+ New list</button>
        </div>
        {newList ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
            <Text value={newList.title} onChange={(v) => setNewList({ ...newList, title: v })} placeholder="e.g. Patio Opening Checklist" style={{ flex: '1 1 240px' }} />
            <Select value={newList.kind} onChange={(v) => setNewList({ ...newList, kind: v })} options={[['opening', 'Opening'], ['closing', 'Closing']]} style={{ width: 140 }} />
            <button style={K.ghost} onClick={() => setNewList(null)}>Cancel</button>
            <button style={{ ...K.ghost, background: 'var(--ink)', color: 'var(--ink-text)', border: 'none' }} onClick={addNew}>Add</button>
          </div>
        ) : null}
      </Card>

      {list ? (
        <Card title={list.title || 'New list'} hint={(Object.entries(draft.at).filter(([, ids]) => ids.includes(open)).length > 1 ? 'This list is used at more than one location; changes show at all of them. ' : '') + 'Groups are headings inside the list (kitchen stations, for example).'}>
          <Label>Title</Label><Text bold value={list.title} onChange={(v) => setList(open, { title: v })} />
          <Label>Under the title</Label><Text value={list.subtitle} onChange={(v) => setList(open, { subtitle: v })} />
          <Label>Instructions at the top</Label><Area value={list.intro} onChange={(v) => setList(open, { intro: v })} />
          <Label>Name boxes (who worked it)</Label><Chips values={list.workers ?? []} onChange={(v) => setList(open, { workers: v })} placeholder="e.g. Host" />
          <Label>Tasks</Label>
          <Rows items={list.tasks} onChange={(tasks) => setList(open, { tasks })}
            render={(x, set) => (x.group !== undefined ? (
              <Text bold value={x.group} onChange={(v) => set({ ...x, group: v })} placeholder="Group heading" style={{ background: 'rgba(var(--ink-rgb), 0.06)' }} />
            ) : (
              <>
                <Text bold value={x.title} onChange={(v) => set({ ...x, title: v })} placeholder="Task" />
                <Area value={x.details} onChange={(v) => set({ ...x, details: v })} placeholder="How to do it (optional)" />
                {x.days ? <p style={K.hint}>Only on {x.days.map((d) => DAYS[d + 1][1]).join(', ')} <button style={{ ...K.ghost, minHeight: 28, padding: '4px 10px' }} onClick={() => { const { days, ...rest } = x; set(rest); }}>Every day</button></p>
                  : <Select value={x.day === undefined ? '' : String(x.day)} onChange={(v) => { const { day, ...rest } = x; set(v === '' ? rest : { ...rest, day: Number(v) }); }} options={DAYS} style={{ maxWidth: 200 }} />}
              </>
            ))}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button style={K.ghost} onClick={() => setList(open, { tasks: [...list.tasks, { title: '', details: '' }] })}>+ Add a task</button>
            <button style={K.ghost} onClick={() => setList(open, { tasks: [...list.tasks, { group: '' }] })}>+ Add a group heading</button>
          </div>
        </Card>
      ) : null}

      {open === 'temp-log' ? (
        <Card title="Daily Time & Temperature Log" hint="Chefs get a reminder half an hour after each check time if nothing is logged.">
          <Label>Check times</Label>
          <Chips values={t.times} onChange={(times) => setTemp({ times: [...times].sort((a, b) => D.hourOfTime(a) - D.hourOfTime(b)) })} placeholder="e.g. 7:00 PM" check={(v) => (TIME.test(v.toUpperCase()) ? null : 'Write it like 2:00 PM')} />
          <Label>Who keeps it (jobs)</Label>
          <Chips values={t.chefJobs} onChange={(chefJobs) => setTemp({ chefJobs })} placeholder="e.g. Kitchen Manager" />
          <Label>Items and line stations</Label>
          <Rows items={t.items} onChange={(items) => setTemp({ items })} keyOf={(x, i) => i}
            render={(x, set) => (
              <>
                <Text value={x} onChange={(v) => { setTemp({ items: t.items.map((y) => (y === x ? v : y)), notTasted: t.notTasted.map((y) => (y === x ? v : y)) }); }} />
                <span style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13, color: 'var(--text-secondary)' }}>
                  <label><input type="checkbox" checked={!t.notTasted.includes(x)} onChange={(e) => setTemp({ notTasted: e.target.checked ? t.notTasted.filter((y) => y !== x) : [...t.notTasted, x] })} /> Tasted (food)</label>
                  <label><input type="checkbox" checked={(t.notAt[loc] ?? []).includes(x)} onChange={(e) => setTemp({ notAt: { ...t.notAt, [loc]: e.target.checked ? [...(t.notAt[loc] ?? []), x] : (t.notAt[loc] ?? []).filter((y) => y !== x) } })} /> Not at this location</label>
                </span>
              </>
            )}
            onAdd={() => setTemp({ items: [...t.items, ''] })} addLabel="+ Add an item" />
        </Card>
      ) : null}
    </EditorShell>
  );
}
