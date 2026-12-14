import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { categories, brands } from '../data/mockData';
import { useAnnouncements } from '../context/AnnouncementsContext';
import { useAuth } from '../context/AuthContext';
import { useCustomLocations } from '../context/CustomLocationsContext';
import { useDialog } from '../hooks/useDialog';
import PageHeader from '../components/PageHeader';
import { plainError } from '../lib/errors';

export default function AnnouncementsScreen() {
  const { dialogNode, notify } = useDialog();
  const { brandId, locationId, categoryId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { addAnnouncement } = useAnnouncements();
  const category = categories.find((c) => c.id === categoryId);
  const brand = brands.find((b) => b.id === brandId);
  const { getByBrand } = useCustomLocations();
  const [message, setMessage] = useState('');
  const [emailTeam, setEmailTeam] = useState(false);

  // Who may post: the Announcements column (Post), checked on the route and
  // by the rules (14 Oct 2026).
  if (!brand || !category) return null;
  const allLocations = [...brand.locations, ...getByBrand(brand.id).map((l) => ({ id: l.id, name: l.name }))];
  const location = allLocations.find((l) => l.id === locationId);
  if (!location) return null;

  const backPath = `/brand/${brand.id}/location/${location.id}/category/${categoryId}`;

  const handlePost = async () => {
    if (!message.trim()) return;
    try {
      await addAnnouncement(categoryId, locationId, message.trim(), user.name, emailTeam);
      // Only navigates on success - leaving the page on failure would look
      // like it posted.
      navigate(backPath);
    } catch (err) {
      notify('Could not post', plainError(err, 'Your announcement was not posted. Try again.'));
    }
  };

  return (
    <div style={styles.page}>
      <PageHeader back={{ to: backPath, label: category.label }} title={`New post · ${category.label}`} subtitle={`Posting for ${location.name}.`} />

      <textarea
        style={styles.textarea}
        placeholder="What's going on?"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        autoFocus
      />

      <p style={styles.note}>
        Your post will appear at the top of this category's page with your name and the time posted.
        The team can like it and reply in a comment thread. They see it on the bell; nobody is emailed unless you tick below.
      </p>

      <label style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 16px', fontSize: 14, color: 'var(--text-primary)', cursor: 'pointer', minHeight: 44 }}>
        <input type="checkbox" checked={emailTeam} onChange={(e) => setEmailTeam(e.target.checked)} style={{ width: 18, height: 18 }} />
        Email the team about this one <span style={{ color: 'var(--text-tertiary)', fontSize: 12.5 }}>(in their 8am summary)</span>
      </label>

      <div style={{ display: 'flex', gap: 10 }}>
        <button style={styles.cancelButton} onClick={() => navigate(backPath)}>
          Cancel
        </button>
        <button style={styles.postButton} onClick={handlePost}>
          Post
        </button>
      </div>
    {dialogNode}
    </div>
  );
}

const styles = {
  page: { padding: '40px max(22px, min(48px, 4vw))', maxWidth: 1180 },
  note: { fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 14px' },
  textarea: {
    width: '100%',
    minHeight: 120,
    padding: 14,
    borderRadius: 20,
    border: 'none',
    background: 'var(--bg-card)',
    color: 'var(--text-primary)',
    fontSize: 14,
    outline: 'none',
    boxSizing: 'border-box',
    marginBottom: 12,
    fontFamily: 'inherit',
    resize: 'vertical',
  },
  cancelButton: { minHeight: 40, flex: 1, padding: '10px 0', borderRadius: 999, border: 'none', background: 'var(--bg-inset)', color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600 },
  postButton: { flex: 1, padding: '10px 0', borderRadius: 999, background: 'var(--ink)', color: 'var(--ink-text)', fontWeight: 600, fontSize: 13, textTransform: 'none' },
};
