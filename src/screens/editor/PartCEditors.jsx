import React, { useMemo } from 'react';
import { useHubConfig } from '../../context/HubConfigContext';
import { DEFAULTS } from '../../data/hubConfigAreas';
import { defaultBrands } from '../../data/hubConfig';
import { brands } from '../../data/mockData';
import { SITUATIONS } from '../../data/emergency';
import { OUTSIDE_JOBS } from '../../data/outsideJobs';
import { ROWS, jobAliases } from '../../data/accessMatrix';
import { brandColors, SHORT_BRAND } from '../../theme/colors';
import { PAGES } from '../../guide/knowledge';
import { EditorShell, Card, Rows, Text, Area, Chips, Label, Select, Toggle, useDraft, slug, uniqueKey, K } from './kit';

// Hub Editor, Part C (Dec 2026): Emergency Procedures, Availability,
// Calendar, Jobs and your own Hub Guide answers.
const clone = (x) => JSON.parse(JSON.stringify(x));

export function EmergencyEditor() {
  const { version } = useHubConfig();
  const current = useMemo(() => clone(SITUATIONS), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  return (
    <EditorShell area="emergency" title="Emergency Procedures" subtitle="What to do when something happens, step by step."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['list']}
      makeSaves={() => [{ path: 'list', value: draft.map((x) => ({ ...x, steps: x.steps.map((st) => st.trim()).filter(Boolean), ...(DEFAULTS.emergency.some((d) => d.key === x.key) ? {} : { added: true }) })) }]}
      summary="Emergency procedures updated">
      <p style={{ ...K.hint, marginBottom: 12 }}>Written to be read on a phone in the middle of it: short steps, the most important first. Keep "call 911" and "call your direct supervisor" where they are.</p>
      {draft.map((x, i) => {
        const set = (v) => setDraft(draft.map((y, j) => (j === i ? v : y)));
        const move = (d) => { const a = [...draft]; const [y] = a.splice(i, 1); a.splice(i + d, 0, y); setDraft(a); };
        return (
          <Card key={x.key} title={<Text bold value={x.title} onChange={(v) => set({ ...x, title: v })} style={{ fontSize: 17 }} />}
            right={<><button style={K.icon} aria-label="Move up" disabled={i === 0} onClick={() => move(-1)}>↑</button><button style={K.icon} aria-label="Move down" disabled={i === draft.length - 1} onClick={() => move(1)}>↓</button><button style={{ ...K.icon, color: 'var(--danger)' }} aria-label="Remove" onClick={() => setDraft(draft.filter((_, j) => j !== i))}>×</button></>}>
            <Label>Vendor to call (links to the location's Operational POC; optional)</Label>
            <Text value={x.needsVendor ?? ''} onChange={(v) => set({ ...x, needsVendor: v || undefined })} placeholder="e.g. the plumber" />
            <Label>Steps</Label>
            <Rows items={x.steps} onChange={(steps) => set({ ...x, steps })} render={(st, setSt) => <Area value={st} onChange={setSt} rows={1} />}
              onAdd={() => set({ ...x, steps: [...x.steps, ''] })} addLabel="+ Add a step" />
          </Card>
        );
      })}
      <button style={K.ghost} onClick={() => setDraft([...draft, { key: uniqueKey('situation', draft.map((d) => d.key)), title: '', steps: ['If anyone is in danger, call 911.', 'Call your direct supervisor.'], added: true }])}>+ Add a situation</button>
    </EditorShell>
  );
}

export function AvailabilityEditor() {
  const { version } = useHubConfig();
  const current = useMemo(() => [...OUTSIDE_JOBS], [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  return (
    <EditorShell area="outside" title="Availability" subtitle="Who is left off the team's availability and time off."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['rows']} makeSaves={() => [{ path: 'rows', value: draft }]} summary="Availability: jobs outside the restaurants updated">
      <Card title="Jobs outside the restaurants" hint="People on these jobs don't show in the restaurants' availability and time off. The owners are always left off.">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {ROWS.map((r) => <Toggle key={r.id} on={draft.includes(r.id)} label={r.label} hint={r.jobs.join(', ')} onChange={(on) => setDraft(on ? [...draft, r.id] : draft.filter((x) => x !== r.id))} />)}
        </div>
      </Card>
    </EditorShell>
  );
}

export function CalendarEditor() {
  const { version } = useHubConfig();
  const current = useMemo(() => Object.fromEntries(defaultBrands.map((d) => {
    const name = brands.find((b) => b.id === d.id)?.name ?? d.name;
    return [d.id, { color: brandColors[name] ?? brandColors[d.name] ?? '#A1A1AA', short: SHORT_BRAND[name] ?? '' }];
  })), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  const nameOf = (id) => brands.find((b) => b.id === id)?.name ?? defaultBrands.find((b) => b.id === id)?.name;
  return (
    <EditorShell area="calendar" title="Calendar" subtitle="Each restaurant's colour and short name."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['colors', 'short']}
      makeSaves={() => [
        { path: 'colors', value: Object.fromEntries(Object.entries(draft).map(([id, v]) => [id, v.color])) },
        { path: 'short', value: Object.fromEntries(Object.entries(draft).filter(([, v]) => v.short.trim()).map(([id, v]) => [id, v.short.trim()])) },
      ]} summary="Calendar colours and short names updated">
      <Card hint="The colour is used everywhere the restaurant shows: the sidebar dot, Home and the calendar. The short name is what calendar entries show.">
        {defaultBrands.map((d) => (
          <div key={d.id} style={{ ...K.row, alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="color" aria-label={'Colour for ' + nameOf(d.id)} value={draft[d.id].color} onChange={(e) => setDraft({ ...draft, [d.id]: { ...draft[d.id], color: e.target.value } })} style={{ width: 44, height: 36, border: 'none', background: 'none', padding: 0, cursor: 'pointer' }} />
            <span style={{ fontSize: 15, fontWeight: 600, flex: '1 1 180px' }}>{nameOf(d.id)}</span>
            <span style={{ flex: '1 1 160px' }}><Text value={draft[d.id].short} onChange={(v) => setDraft({ ...draft, [d.id]: { ...draft[d.id], short: v } })} placeholder="Short name (optional)" /></span>
          </div>
        ))}
      </Card>
    </EditorShell>
  );
}

export function JobsEditor() {
  const { version } = useHubConfig();
  const current = useMemo(() => Object.entries(jobAliases()).map(([title, row]) => ({ title, row })), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft, dirty] = useDraft(current);
  const builtIn = DEFAULTS.jobs;
  const titles = draft.map((x) => x.title.trim());
  const problem = titles.find((t, i) => !t || builtIn.includes(t) || titles.indexOf(t) !== i);
  return (
    <EditorShell area="jobs" title="Job titles" subtitle="Add a job title that works like one you already have."
      dirty={dirty && !problem} onDiscard={() => setDraft(clone(current))} resetPaths={['aliases']}
      makeSaves={() => [{ path: 'aliases', value: Object.fromEntries(draft.map((x) => [x.title.trim(), x.row])) }]} summary="Job titles updated">
      <Card title="Added titles" hint="A new title gets everything its row gets in Who sees what, the same emails, and the same access in the security rules. It shows in Manage Logins' job list straight away.">
        <Rows items={draft} onChange={setDraft}
          render={(x, set) => (
            <div style={K.two}>
              <Text bold value={x.title} onChange={(v) => set({ ...x, title: v })} placeholder="e.g. Kitchen Lead" />
              <Select value={x.row} onChange={(v) => set({ ...x, row: v })} options={ROWS.map((r) => [r.id, 'Works like ' + r.label])} />
            </div>
          )}
          onAdd={() => setDraft([...draft, { title: '', row: 'agm' }])} addLabel="+ Add a job title" empty="No added titles yet." />
        {problem !== undefined && draft.length ? <p style={{ ...K.hint, color: 'var(--danger)' }}>{problem ? `"${problem}" is already a job title.` : 'Every title needs a name.'}</p> : null}
      </Card>
      <Card title="Built-in titles" hint="These come with the Hub and can't be renamed, because the security rules know them by name.">
        <div style={K.chips}>{builtIn.map((j) => <span key={j} style={K.chip}>{j}</span>)}</div>
      </Card>
    </EditorShell>
  );
}

// Your own answers for the Hub Guide: key words, the answer, and a page to
// open. Found the same way as the built-in ones.
const HUB_PAGES = [['', 'No link'], ['/', 'Home'], ['/calendar', 'Master Calendar'], ['/messages', 'Messages'], ['/directory', 'Directory'], ['/profile', 'Profile'],
  ['/availability', 'Availability'], ['/expenses', 'Expenses'], ['/work-orders', 'Signature Directory'], ['/catering', 'Catering'], ['/hr', 'HR'], ['/emergency', 'Emergency Procedures'],
  ['/integration-requests', 'Systems Help'], ['/device-requests', 'Device Requests'], ['/support', 'Support'], ['/pre-opening-documents', 'Pre-Opening Documents'], ['/wares-inventory', 'Wares Inventory'], ['/my-space', 'My Space']];
export function GuideEditor() {
  const { docs } = useHubConfig();
  const current = useMemo(() => clone(docs.guide?.answers ?? []), [docs.guide]);
  const [draft, setDraft, dirty] = useDraft(current);
  return (
    <EditorShell area="guide" title="Hub Guide answers" subtitle="Teach the Guide your own answers."
      dirty={dirty} onDiscard={() => setDraft(clone(current))} resetPaths={['answers']}
      makeSaves={() => [{ path: 'answers', value: draft.filter((a) => a.a.trim() && a.k.length).map((a) => ({ ...a, label: HUB_PAGES.find(([p]) => p === a.to)?.[1] ?? '' })) }]} summary="Hub Guide answers updated">
      <p style={{ ...K.hint, marginBottom: 12 }}>When someone asks a question with your key words in it, the Guide gives your answer. The Guide already knows {DEFAULTS.pages} things about the Hub; yours are added to those. Keep answers short and plain.</p>
      <Rows items={draft} onChange={setDraft} keyOf={(x) => x.id} empty="No answers of your own yet."
        render={(a, set) => (
          <>
            <Label>Key words (any one of these matches)</Label>
            <Chips values={a.k} onChange={(k) => set({ ...a, k })} placeholder="e.g. dress code" />
            <Label>The answer</Label>
            <Area value={a.a} onChange={(v) => set({ ...a, a: v })} placeholder="Black shirt, black pants, non-slip shoes. Aprons are at the host stand." />
            <div style={K.two}>
              <Select value={a.to ?? ''} onChange={(v) => set({ ...a, to: v })} options={HUB_PAGES.map(([p, l]) => [p, p ? 'Link to ' + l : l])} />
              <Toggle on={!!a.admin} onChange={(v) => set({ ...a, admin: v })} label="Admins only" />
            </div>
          </>
        )}
        onAdd={() => setDraft([...draft, { id: uniqueKey(slug('answer-' + Date.now().toString(36)), draft.map((d) => d.id)), k: [], a: '', to: '', admin: false }])} addLabel="+ Add an answer" />
    </EditorShell>
  );
}

export { PAGES };
