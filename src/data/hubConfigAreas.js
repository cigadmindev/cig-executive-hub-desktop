// The Hub Editor's notes for each page (Round 2 Part B, Dec 2026).
// Each area is one document, hubConfig/{area}. The code's lists are copied
// here once as the defaults; applying a note starts from the defaults every
// time, so taking a note away ("Back to the original") always works.
// Exported arrays and objects are changed in place, so every screen that
// imported them sees the edit.
import * as D from './dailyChecklists';
import { renewalTypes, RENEWAL_TYPES_WITH_OPENING_TASK, setRenewalWarningDays } from './renewalTypes';
import { INTEGRATIONS } from './integrations';
import { OPERATIONAL_ITEMS } from './locationTiles';
import { categories } from './mockData';
import { TIMELINE_BUCKETS, INITIAL_SETUP_WINDOW, PRE_OPENING_ORDERS_SECTIONS, OPERATIONAL_POC_SECTIONS } from './openingChecklistData';
import { TEMPLATES, DEFAULT_TEMPLATE_ID } from './checklists';
import { SITUATIONS } from './emergency';
import { OUTSIDE_JOBS } from './outsideJobs';
import { brandColors, SHORT_BRAND } from '../theme/colors';
import { brands } from './mockData';
import { defaultBrands } from './hubConfig';
import { setJobAliases } from './accessMatrix';
import { JOB_OPTIONS, EVENT_NEEDS_OPTIONS } from '../context/EventRequestsContext';
import { PAGES } from '../guide/knowledge';

const clone = (x) => JSON.parse(JSON.stringify(x));
const refill = (arr, items) => { arr.length = 0; arr.push(...items); };
const refillObj = (obj, from) => { for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, from); };

export const DEFAULTS = {
  daily: {
    lists: clone(D.DAILY_CHECKLISTS),
    at: clone(D.LISTS_AT),
    times: [...D.TEMP_LOG_TIMES], notTasted: [...D.TEMP_LOG_NOT_TASTED], chefJobs: [...D.CHEF_JOBS], notAt: clone(D.TEMP_LOG_NOT_AT),
  },
  renewals: { types: [...renewalTypes], openingTask: [...RENEWAL_TYPES_WITH_OPENING_TASK], warningDays: 60 },
  integrations: clone(INTEGRATIONS),
  tiles: clone(OPERATIONAL_ITEMS),
  folders: clone(categories),
  poc: Object.fromEntries([...PRE_OPENING_ORDERS_SECTIONS, ...OPERATIONAL_POC_SECTIONS].map((s) => [s.key, [...s.items]])),
  buckets: clone(TIMELINE_BUCKETS),
  setup: { ...INITIAL_SETUP_WINDOW },
  template: clone(TEMPLATES[DEFAULT_TEMPLATE_ID].items),
  emergency: clone(SITUATIONS),
  outside: [...OUTSIDE_JOBS],
  colors: { ...brandColors },
  short: { ...SHORT_BRAND },
  jobs: [...JOB_OPTIONS],
  pages: PAGES.length,
};

const LIST_FIELDS = ['title', 'subtitle', 'intro', 'workers', 'tasks'];

function applyDaily(c = {}) {
  const lists = DEFAULTS.daily.lists.map(clone);
  for (const [id, o] of Object.entries(c.lists ?? {})) {
    const l = lists.find((x) => x.id === id);
    if (l) { for (const f of LIST_FIELDS) if (o[f] !== undefined) l[f] = clone(o[f]); }
    else if (o.custom) lists.push({ notes: [], workers: [], tasks: [], ...clone(o), id });
  }
  refill(D.DAILY_CHECKLISTS, lists);
  refillObj(D.LISTS_AT, { ...clone(DEFAULTS.daily.at), ...clone(c.at ?? {}) });
  refill(D.DAILY_LOCATIONS, Object.keys(D.LISTS_AT).filter((k) => (D.LISTS_AT[k] ?? []).length));
  const t = c.temp ?? {};
  refill(D.TEMP_LOG_TIMES, t.times ?? DEFAULTS.daily.times);
  refill(D.TEMP_LOG_HOURS, D.TEMP_LOG_TIMES.map(D.hourOfTime).filter((h) => h !== null));
  refill(D.TEMP_LOG_NOT_TASTED, t.notTasted ?? DEFAULTS.daily.notTasted);
  refill(D.CHEF_JOBS, t.chefJobs ?? DEFAULTS.daily.chefJobs);
  refillObj(D.TEMP_LOG_NOT_AT, clone(t.notAt ?? DEFAULTS.daily.notAt));
  const log = D.DAILY_CHECKLISTS.find((l) => l.id === 'temp-log');
  if (log) {
    log.times = D.TEMP_LOG_TIMES;
    if (t.items) log.items = [...t.items];
    log.intro = `Record the temperature and initial each item and line station at ${D.TEMP_LOG_TIMES.join(', ').replace(/, ([^,]*)$/, ' and $1')}. Consistent recording protects food safety and keeps HACCP records audit-ready.`;
  }
}

function applyRenewals(c = {}) {
  refill(renewalTypes, c.types ?? DEFAULTS.renewals.types);
  refill(RENEWAL_TYPES_WITH_OPENING_TASK, (c.openingTask ?? DEFAULTS.renewals.openingTask).filter((t) => renewalTypes.includes(t)));
  setRenewalWarningDays(Number(c.warningDays) > 0 ? Number(c.warningDays) : 60);
}

// A list of things with keys: the note's order and fields over the defaults.
// Default keys the note doesn't mention are kept at the end.
function byKey(defaults, note, key, fields) {
  if (!note) return defaults.map(clone);
  const out = [];
  for (const n of note) {
    const d = defaults.find((x) => x[key] === n[key]);
    if (d) { const x = clone(d); for (const f of fields) if (n[f] !== undefined) x[f] = clone(n[f]); out.push(x); }
    else if (n.added) out.push(clone(n));
  }
  for (const d of defaults) if (!out.some((x) => x[key] === d[key]) && !note.some((n) => n[key] === d[key])) out.push(clone(d));
  return out;
}

function applyIntegrations(c = {}) { refill(INTEGRATIONS, byKey(DEFAULTS.integrations, c.list, 'key', ['label', 'blurb'])); }
function applyTiles(c = {}) { refill(OPERATIONAL_ITEMS, byKey(DEFAULTS.tiles, c.list, 'key', ['title', 'subtitle', 'hidden', 'hideAt'])); }
function applyFolders(c = {}) {
  // Folders can be renamed, reordered and given different items; not added
  // or removed, because Who sees what is set per folder.
  const list = byKey(DEFAULTS.folders, (c.list ?? null)?.map((x) => ({ ...x, added: false })), 'id', ['label', 'items']);
  categories.forEach((cat) => { const n = list.find((x) => x.id === cat.id); if (n) { cat.label = n.label; cat.items = n.items; } });
  categories.sort((a, b) => list.findIndex((x) => x.id === a.id) - list.findIndex((x) => x.id === b.id));
}
function applyPoc(c = {}) {
  for (const s of [...PRE_OPENING_ORDERS_SECTIONS, ...OPERATIONAL_POC_SECTIONS]) s.items = [...(c.sections?.[s.key] ?? DEFAULTS.poc[s.key])];
}
function applyOpening(c = {}) {
  TIMELINE_BUCKETS.forEach((b) => {
    const d = DEFAULTS.buckets.find((x) => x.key === b.key);
    const o = c.buckets?.[b.key] ?? {};
    b.windowStartDaysBefore = o.windowStartDaysBefore ?? d.windowStartDaysBefore;
    b.windowEndDaysBefore = o.windowEndDaysBefore ?? d.windowEndDaysBefore;
    b.items = clone(o.items ?? d.items);
  });
  const s = c.setup ?? DEFAULTS.setup;
  Object.assign(INITIAL_SETUP_WINDOW, s);
  const tpl = TEMPLATES[DEFAULT_TEMPLATE_ID];
  tpl.window = { ...s };
  const removed = new Set(c.template?.removed ?? []);
  const items = DEFAULTS.template.filter((i) => !removed.has(i.key)).map((i) => {
    const e = c.template?.edits?.[i.key] ?? {};
    return { ...clone(i), ...e, dependsOnKeys: (i.dependsOnKeys ?? []).filter((k) => !removed.has(k)) };
  });
  for (const a of c.template?.added ?? []) items.push({ ...clone(DEFAULTS.template[0] ? { description: '', dependsOnKeys: [], coRequisiteKeys: [], alsoDependsOn: [], capstoneOf: null, gatedBy: null, renewable: false, perPerson: null, verification: 'verified' } : {}), ...clone(a) });
  refill(tpl.items, items);
}

function applyEmergency(c = {}) { refill(SITUATIONS, byKey(DEFAULTS.emergency, c.list, 'key', ['title', 'steps', 'needsVendor'])); }
function applyOutside(c = {}) { refill(OUTSIDE_JOBS, c.rows ?? DEFAULTS.outside); }

// Colours and short names follow the restaurant, by id, so a renamed
// restaurant keeps its colour.
function applyCalendar(c = {}) {
  refillObj(brandColors, { ...DEFAULTS.colors });
  refillObj(SHORT_BRAND, { ...DEFAULTS.short });
  for (const d of defaultBrands) {
    const now = brands.find((b) => b.id === d.id)?.name ?? d.name;
    const color = c.colors?.[d.id] ?? DEFAULTS.colors[d.name];
    if (color) { brandColors[now] = color; brandColors[d.name] = color; }
    const short = c.short?.[d.id] ?? DEFAULTS.short[d.name];
    if (short) SHORT_BRAND[now] = short;
  }
}

function applyJobs(c = {}) {
  const aliases = c.aliases ?? {};
  setJobAliases(aliases);
  refill(JOB_OPTIONS, [...DEFAULTS.jobs, ...Object.keys(aliases).filter((j) => !DEFAULTS.jobs.includes(j))]);
  refill(EVENT_NEEDS_OPTIONS, JOB_OPTIONS.filter((j) => j !== 'Investor' && j !== 'App Review'));
}

// Your own Guide answers go after the built-in ones, so they're found the
// same way (by their key words).
function applyGuide(c = {}) {
  PAGES.length = DEFAULTS.pages;
  for (const a of c.answers ?? []) {
    if (!a.a || !(a.k ?? []).length) continue;
    PAGES.push({ id: 'own-' + a.id, k: a.k.map((x) => String(x).toLowerCase()), a: a.a, ...(a.to ? { to: a.to, label: a.label || 'Take me there' } : {}), ...(a.admin ? { admin: true } : {}) });
  }
}

const APPLY = { emergency: applyEmergency, outside: applyOutside, calendar: applyCalendar, jobs: applyJobs, guide: applyGuide, daily: applyDaily, renewals: applyRenewals, integrations: applyIntegrations, tiles: applyTiles, folders: applyFolders, poc: applyPoc, opening: applyOpening };
export const AREAS = Object.keys(APPLY);
export function applyAreas(docs) {
  for (const [area, fn] of Object.entries(APPLY)) {
    try { fn(docs[area] ?? {}); } catch (e) { console.error('[hubConfig] ' + area + ': ' + e.message); }
  }
}
