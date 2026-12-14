import React, { useState } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import PageHeader from '../../components/PageHeader';
import Icon from '../../components/Icon';
import { nike } from '../../theme/nike';

// HUB EDITOR (Round 2, Dec 2026) - change the Hub without code.
// One card per Hub page, grouped the way the Hub is. A card opens everything
// on that page that can be changed. "Next" cards are planned (Parts B and C);
// "In the Hub" cards are things that can already be changed where they live.
const GROUPS = [
  { label: 'Restaurants', cards: [
    { key: 'restaurants', icon: 'utensils', title: 'Restaurants & Locations', sub: 'Names, executives-only, close, reopen, Archive', to: '/admin/editor/restaurants' },
    { key: 'tiles', icon: 'grid', title: 'Location page tiles', sub: 'The tiles on every location', to: '/admin/editor/tiles' },
    { key: 'folders', icon: 'folder', title: 'Folders', sub: 'The folders and what goes in each', to: '/admin/editor/folders' },
  ] },
  { label: 'Operations', cards: [
    { key: 'daily', icon: 'clipboard', title: 'Daily Checklists', sub: 'Items, temperature log times, who signs', to: '/admin/editor/daily-checklists' },
    { key: 'opening', icon: 'rocket', title: 'Opening Checklist', sub: 'Template, phases, timing', to: '/admin/editor/opening-checklist' },
    { key: 'poc', icon: 'phone', title: 'Operational POC', sub: 'Sections and contact slots', to: '/admin/editor/operational-poc' },
    { key: 'renewals', icon: 'document', title: 'Renewals', sub: 'Renewal types, warning days', to: '/admin/editor/renewals' },
    { key: 'integrations', icon: 'network', title: 'Integrations', sub: 'Systems each location uses', to: '/admin/editor/integrations' },
  ] },
  { label: 'Directory', cards: [
    { key: 'emergency', icon: 'warning', title: 'Emergency Procedures', sub: 'Situations and their steps', to: '/admin/editor/emergency' },
    { key: 'availability', icon: 'calendar', title: 'Availability', sub: 'Jobs outside the restaurants', to: '/admin/editor/availability' },
    { key: 'hr', icon: 'people', title: 'HR', sub: 'HR firm, contacts, form links', to: '/hr', here: true },
    { key: 'expenses', icon: 'cash', title: 'Expenses', sub: 'Chart of accounts and periods (Finance)', to: '/expenses', here: true },
  ] },
  { label: 'Everyone', cards: [
    { key: 'calendar', icon: 'calendar', title: 'Calendar', sub: 'Short restaurant names and colours', to: '/admin/editor/calendar' },
    { key: 'jobtitles', icon: 'person', title: 'Job titles', sub: 'Add a title that works like an existing job', to: '/admin/editor/jobs' },
    { key: 'jobs', icon: 'lock', title: 'Who sees what', sub: 'What each job can see and do (Manage Logins)', to: '/admin/users', here: true },
    { key: 'training', icon: 'clipboard', title: 'Training', sub: 'Taste days, videos and quizzes; open or lock it', to: '/admin/editor/training' },
    { key: 'guide', icon: 'sparkles', title: 'Hub Guide', sub: 'Your own questions and answers', to: '/admin/editor/guide' },
    { key: 'repair', icon: 'wrench', title: 'Under repair', sub: 'Switch a page off for a while (Manage Logins tab)', to: '/admin/users', here: true },
  ] },
];

export default function HubEditorScreen() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  if (user?.role !== 'admin') return <Navigate to="/profile" replace />;

  const match = (c) => !q.trim() || (c.title + ' ' + c.sub).toLowerCase().includes(q.trim().toLowerCase());
  const groups = GROUPS.map((g) => ({ ...g, cards: g.cards.filter(match) })).filter((g) => g.cards.length);

  return (
    <div style={styles.page}>
      <PageHeader
        back={{ to: '/profile', label: 'Profile' }}
        title="Hub Editor"
        subtitle="Change the Hub without code. Admins only; every change is kept in History."
        actionLabel="History"
        onAction={() => navigate('/admin/editor/history')}
      />
      <input style={styles.search} placeholder="Search everything you can edit…" value={q} onChange={(e) => setQ(e.target.value)} />
      {groups.map((g) => (
        <div key={g.label} style={styles.group}>
          <p style={styles.groupLabel}>{g.label}</p>
          <div style={styles.grid}>
            {g.cards.map((c) => (
              <button key={c.key} data-card="" disabled={!!c.next} style={{ ...styles.card, ...nike.card, ...(c.next ? styles.cardNext : {}) }} onClick={() => c.to && navigate(c.to)}>
                <div style={styles.iconCircle}><Icon name={c.icon} color="var(--neon)" /></div>
                <div style={styles.textCol}>
                  <div style={styles.titleRow}>
                    <span style={styles.title}>{c.title}</span>
                    {c.next ? <span style={styles.pill}>Next</span> : c.here ? <span style={styles.pill}>In the Hub</span> : null}
                  </div>
                  <span style={styles.sub}>{c.sub}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
      {groups.length === 0 ? <p style={styles.none}>Nothing matches "{q}".</p> : null}
    </div>
  );
}

const styles = {
  page: { padding: '40px max(22px, min(48px, 4vw)) 56px', maxWidth: 1180 },
  search: { width: '100%', boxSizing: 'border-box', padding: '12px 16px', borderRadius: 16, border: '1px solid var(--glass-edge)', background: 'var(--bg-card)', color: 'var(--text-primary)', fontSize: 16, fontFamily: 'inherit', outline: 'none', marginBottom: 8 },
  group: { marginBottom: 24 },
  groupLabel: { fontSize: 22, fontWeight: 700, letterSpacing: -0.4, color: 'var(--text-primary)', margin: '10px 0 12px' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: 14 },
  card: { display: 'flex', alignItems: 'center', gap: 16, padding: 18, textAlign: 'left', width: '100%', position: 'relative' },
  cardNext: { opacity: 0.6, cursor: 'default' },
  iconCircle: { width: 46, height: 46, borderRadius: 23, background: 'rgba(10,126,164,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  textCol: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 },
  titleRow: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  title: { fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' },
  sub: { fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.4 },
  pill: { background: 'rgba(var(--ink-rgb), 0.08)', color: 'var(--text-secondary)', fontSize: 10, fontWeight: 700, padding: '3px 7px', borderRadius: 6 },
  none: { fontSize: 14, color: 'var(--text-secondary)' },
};
