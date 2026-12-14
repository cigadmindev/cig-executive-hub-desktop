import React, { useMemo } from 'react';
import { useHubConfig } from '../../context/HubConfigContext';
import { DEFAULTS } from '../../data/hubConfigAreas';
import { TIMELINE_BUCKETS, INITIAL_SETUP_WINDOW } from '../../data/openingChecklistData';
import { TEMPLATES, DEFAULT_TEMPLATE_ID } from '../../data/checklists';
import { PHASES } from '../../lib/openingPlan';
import { EditorShell, Card, Rows, Text, Area, Num, Label, Select, useDraft, slug, uniqueKey, K } from './kit';

// Hub Editor › Opening Checklist (Part B, Dec 2026). The template a new
// restaurant's checklist is made from: set-up items (permits, utilities…),
// and the countdown items in each month before opening. A checklist already
// made for a location keeps its own items; this changes what new ones get.
const clone = (x) => JSON.parse(JSON.stringify(x));
const FIELDS = ['name', 'description', 'section', 'phase'];

export default function OpeningEditor() {
  const { version } = useHubConfig();
  const current = useMemo(() => ({
    buckets: Object.fromEntries(TIMELINE_BUCKETS.map((b) => [b.key, { windowStartDaysBefore: b.windowStartDaysBefore, windowEndDaysBefore: b.windowEndDaysBefore, items: b.items.map(({ key, name, description }) => ({ key, name, description: description ?? '' })) }])),
    setup: { windowStartDaysBefore: INITIAL_SETUP_WINDOW.windowStartDaysBefore, windowEndDaysBefore: INITIAL_SETUP_WINDOW.windowEndDaysBefore },
    template: TEMPLATES[DEFAULT_TEMPLATE_ID].items.map(({ key, name, description, section, phase }) => ({ key, name, description: description ?? '', section, phase })),
  }), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  const sections = [...new Set([...DEFAULTS.template.map((i) => i.section), ...draft.template.map((i) => i.section)])];
  const allKeys = () => [...draft.template.map((i) => i.key), ...Object.values(draft.buckets).flatMap((b) => b.items.map((i) => i.key))];

  // The template is saved as changes to the built-in list, so a future code
  // update to the list still comes through for anything not edited here.
  const templateNote = () => {
    const edits = {}; const added = [];
    const removed = DEFAULTS.template.filter((d) => !draft.template.some((i) => i.key === d.key)).map((d) => d.key);
    for (const i of draft.template) {
      const d = DEFAULTS.template.find((x) => x.key === i.key);
      if (!d) { added.push({ ...i, dependsOnKeys: [] }); continue; }
      const e = {};
      for (const f of FIELDS) if ((i[f] ?? '') !== (d[f] ?? '')) e[f] = i[f];
      if (Object.keys(e).length) edits[i.key] = e;
    }
    return { edits, added, removed };
  };

  const setBucket = (key, patch) => setDraft({ ...draft, buckets: { ...draft.buckets, [key]: { ...draft.buckets[key], ...patch } } });
  const setSection = (section, items) => {
    const others = draft.template.filter((i) => i.section !== section);
    setDraft({ ...draft, template: [...others, ...items.map((i) => ({ ...i, section: i.section ?? section }))] });
  };

  return (
    <EditorShell area="opening" title="Opening Checklist" subtitle="What a new restaurant's opening checklist starts with."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['buckets', 'setup', 'template']}
      makeSaves={() => [{ path: 'buckets', value: draft.buckets }, { path: 'setup', value: draft.setup }, { path: 'template', value: templateNote() }]}
      summary="Opening checklist template updated">
      <p style={{ ...K.hint, marginBottom: 12 }}>Changes here are for checklists made from now on. A location whose checklist already exists keeps its own items and dates.</p>

      <h2 style={K.h2}>Set-up</h2>
      <Card title="When set-up happens" hint="Permits, utilities, bank and insurance are spread across this window before opening day.">
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <span><Label>Starts</Label><Num value={draft.setup.windowStartDaysBefore} onChange={(v) => setDraft({ ...draft, setup: { ...draft.setup, windowStartDaysBefore: v } })} suffix="days before opening" /></span>
          <span><Label>Ends</Label><Num value={draft.setup.windowEndDaysBefore} onChange={(v) => setDraft({ ...draft, setup: { ...draft.setup, windowEndDaysBefore: v } })} suffix="days before opening" /></span>
        </div>
      </Card>
      {sections.map((section) => {
        const items = draft.template.filter((i) => i.section === section);
        return (
          <Card key={section} title={section}>
            <Rows items={items} onChange={(list) => setSection(section, list)} keyOf={(x) => x.key}
              render={(x, set) => (
                <>
                  <Text bold value={x.name} onChange={(v) => set({ ...x, name: v })} placeholder="Item" />
                  <Area value={x.description} onChange={(v) => set({ ...x, description: v })} placeholder="What it is, in plain English" />
                  <Select value={String(x.phase ?? 2)} onChange={(v) => set({ ...x, phase: Number(v) })} options={PHASES.map((p) => [String(p.n), `Phase ${p.n}: ${p.label}`])} style={{ maxWidth: 320 }} />
                </>
              )}
              onAdd={() => setSection(section, [...items, { key: uniqueKey(slug('custom-' + section), allKeys()), name: '', description: '', section, phase: 2 }])} addLabel={`+ Add to ${section}`} />
          </Card>
        );
      })}

      <h2 style={K.h2}>Countdown</h2>
      {TIMELINE_BUCKETS.map((b) => {
        const d = draft.buckets[b.key];
        return (
          <Card key={b.key} title={b.label} hint="The name of each month stays the same, because existing checklists are grouped by it.">
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 6 }}>
              <span><Label>From</Label><Num value={d.windowStartDaysBefore} onChange={(v) => setBucket(b.key, { windowStartDaysBefore: v })} suffix="days before" /></span>
              <span><Label>To</Label><Num value={d.windowEndDaysBefore} onChange={(v) => setBucket(b.key, { windowEndDaysBefore: v })} suffix="days before" /></span>
            </div>
            <Rows items={d.items} onChange={(items) => setBucket(b.key, { items })} keyOf={(x) => x.key}
              render={(x, set) => (<><Text bold value={x.name} onChange={(v) => set({ ...x, name: v })} /><Area value={x.description} onChange={(v) => set({ ...x, description: v })} /></>)}
              onAdd={() => setBucket(b.key, { items: [...d.items, { key: uniqueKey('custom-' + b.key, allKeys()), name: '', description: '' }] })} addLabel={`+ Add to ${b.label}`} />
          </Card>
        );
      })}
    </EditorShell>
  );
}
