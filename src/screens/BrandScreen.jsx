import RequestPill from '../components/RequestPill';
import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { brands } from '../data/mockData';
import Icon from '../components/Icon';
import { useCustomLocations } from '../context/CustomLocationsContext';
import { useAuth } from '../context/AuthContext';
import { useBrandAnnouncements } from '../context/BrandAnnouncementsContext';
import { useViewTracking } from '../context/ViewTrackingContext';
import PostCard from '../components/PostCard';
import { useDialog } from '../hooks/useDialog';
import { useAccessRequests } from '../context/AccessRequestsContext';
import RequestAccessModal from '../components/RequestAccessModal';
import { nike } from '../theme/nike';
import { SEC_CITIES, SEC_STATE_NAMES } from '../data/secCities';
import PageHeader from '../components/PageHeader';
import { plainError } from '../lib/errors';
import { useHomeSummary } from '../hooks/useHomeSummary';
import { brandColors } from '../theme/colors';

export default function BrandScreen() {
  const { dialogNode, confirm, notify } = useDialog();
  const { brandId } = useParams();
  const navigate = useNavigate();
  const brand = brands.find((b) => b.id === brandId);
  const { getByBrand, addLocation, deleteLocation } = useCustomLocations();
  const { user, hasLocationAccess } = useAuth();
  const { addRequest, hasPendingRequest } = useAccessRequests();
  const [requestTarget, setRequestTarget] = useState(null);
  const { getByBrand: getPostsByBrand, toggleLike, addComment, toggleCommentLike, deletePost, deleteComment } = useBrandAnnouncements();
  const { markBrandViewed, hasUnseenForLocation, hasUnseenBrandPosts } = useViewTracking();

  const summary = useHomeSummary();
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newLat, setNewLat] = useState('');
  const [newLng, setNewLng] = useState('');
  const [pickedState, setPickedState] = useState(null);

  // Marked on leaving, not on arriving. Marking on open cleared the dot the
  // instant you tapped the tile - before you had scrolled to the posts it was
  // telling you about - so the trail died at the brand screen and nothing
  // inside showed why you had been sent there.
  useEffect(() => {
    if (!brandId) return undefined;
    return () => markBrandViewed(brandId);
  }, [brandId]);

  if (!brand) return null;

  const customLocations = getByBrand(brand.id);
  const allLocations = [
    ...brand.locations.map((l) => ({ ...l, isCustom: false })),
    ...customLocations.map((l) => ({ id: l.id, name: l.name, isCustom: true })),
  ];
  const canOpen = (loc) => hasLocationAccess(user, brand.id, loc.id);
  const posts = [...getPostsByBrand(brand.id, allLocations.filter(canOpen).map((l) => l.id))].sort(
    (a, b) => b.timestamp - a.timestamp
  );

  const openLocation = (loc) => {
    if (canOpen(loc)) {
      navigate(`/brand/${brand.id}/location/${loc.id}`);
      return;
    }
    if (hasPendingRequest(user.email, 'location', loc.id)) {
      notify('Already requested', `Your request for ${loc.name} is still waiting on approval.`);
      return;
    }
    setRequestTarget({ id: loc.id, label: `${brand.name} · ${loc.name}` });
  };

  const submitRequest = async (reason) => {
    await addRequest({
      userEmail: user.email,
      userName: user.name,
      type: 'location',
      brandId: brand.id,
      targetId: requestTarget.id,
      targetLabel: requestTarget.label,
      reason,
    });
    const label = requestTarget.label;
    setRequestTarget(null);
    notify('Request sent', `An admin will review your request for access to ${label}.`);
  };

  const handleAddLocation = async () => {
    if (!newName.trim()) return;
    const lat = parseFloat(newLat);
    const lng = parseFloat(newLng);
    if (newLat.trim() === '' || newLng.trim() === '' || isNaN(lat) || isNaN(lng)) {
      notify('Location needed', "Pick a city above, or enter this location's latitude and longitude manually.");
      return;
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      notify('Coordinates out of range', 'Latitude has to be between -90 and 90, longitude between -180 and 180.');
      return;
    }
    try {
      await addLocation(brand.id, newName.trim(), lat, lng);
      closeAddForm();
    } catch (err) {
      notify('Could not add location', plainError(err, 'Something went wrong saving this location. Please try again.'));
    }
  };

  const selectCity = (city) => {
    setNewName(city.name);
    setNewLat(String(city.latitude));
    setNewLng(String(city.longitude));
  };

  const closeAddForm = () => {
    setAddOpen(false);
    setNewName('');
    setNewLat('');
    setNewLng('');
    setPickedState(null);
  };

  const handleDeleteLocation = (loc) => {
    confirm({
      title: `Delete "${loc.name}"?`,
      body: 'Everything under it will be removed. This cannot be undone.',
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: () => deleteLocation(loc.id),
    });
  };

  return (
    <div style={styles.page}>
      <PageHeader
        back={{ to: '/', label: 'All Restaurants' }}
        title={brand.name}
        subtitle="Pick a location to open its operations, folders and requests."
        actionLabel={user?.role === 'admin' && !addOpen ? '+ Add location' : null}
        onAction={() => setAddOpen(true)}
      />

      {user?.role === 'admin' ? (
        addOpen ? (
          <div style={styles.addForm}>
            <p style={styles.pickerLabel}>State</p>
            <div style={styles.chipWrap}>
              {Object.keys(SEC_STATE_NAMES).map((abbr) => (
                <button
                  key={abbr}
                  style={{ ...styles.stateChip, ...(pickedState === abbr ? styles.stateChipActive : {}) }}
                  onClick={() => setPickedState(abbr)}
                >
                  {SEC_STATE_NAMES[abbr]}
                </button>
              ))}
            </div>

            {pickedState ? (
              <>
                <p style={styles.pickerLabel}>City</p>
                <div style={styles.chipWrap}>
                  {SEC_CITIES[pickedState].map((city) => (
                    <button
                      key={city.name}
                      style={{ ...styles.stateChip, ...(newName === city.name ? styles.stateChipActive : {}) }}
                      onClick={() => selectCity(city)}
                    >
                      {city.name}
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            <p style={styles.pickerLabel}>Location name</p>
            <input
              style={styles.input}
              placeholder="Location name (e.g. Nashville)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <p style={styles.pickerLabel}>Coordinates — filled in automatically from the city above</p>
            <div style={{ display: 'flex', gap: 10 }}>
              <input
                style={{ ...styles.input, flex: 1 }}
                placeholder="Latitude (e.g. 33.4504)"
                value={newLat}
                onChange={(e) => setNewLat(e.target.value)}
              />
              <input
                style={{ ...styles.input, flex: 1 }}
                placeholder="Longitude (e.g. -88.8184)"
                value={newLng}
                onChange={(e) => setNewLng(e.target.value)}
              />
            </div>
            <p style={styles.modalNote}>
              The new location gets the same folders and pages as every other location.
            </p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button style={styles.cancelButton} onClick={closeAddForm}>
                Cancel
              </button>
              <button style={{ ...styles.saveButton, ...nike.primaryButton }} onClick={handleAddLocation}>
                Add location
              </button>
            </div>
          </div>
        ) : null
      ) : null}

      {allLocations.length === 0 ? (
        // A brand still on the drawing board (Dec 2026): a proper card rather
        // than a line of small print, since this is a page investors open.
        <div style={styles.comingCard}>
          <span style={{ ...styles.comingDot, background: brandColors[brand.name] ?? 'var(--neon)' }} />
          <div style={{ minWidth: 0 }}>
            <p style={styles.comingTitle}>Opening soon</p>
            <p style={styles.comingText}>{brand.name}'s first location isn't in the Hub yet. Its checklist, dates and contacts appear here as soon as it is.</p>
          </div>
        </div>
      ) : (
        <div style={styles.grid}>
          {allLocations.map((loc) => (
            <div key={loc.id} style={styles.cardWrap}>
              {/* Glass (Nov 2026): each location card says where it stands -
                  open, or how far from opening and how ready - so the brand
                  page is worth looking at before you click in. */}
              {(() => {
                const o = summary.openingSoon.find((x) => x.id === loc.id);
                const pct = o && o.total ? Math.round((o.done / o.total) * 100) : 0;
                const late = o && summary.worksChecklist ? o.overdue : 0;
                return (
                  <button
                    data-card=""
                    style={{ ...styles.card, ...(canOpen(loc) ? {} : styles.cardLocked), ...(loc.isCustom && user?.role === 'admin' ? { paddingBottom: 46 } : {}) }}
                    onClick={() => openLocation(loc)}
                  >
                    <span style={styles.cardTop}>
                      <span style={{ ...styles.cardDot, background: brandColors[brand.name] ?? 'var(--neon)' }} />
                      <span style={styles.cardName}>{loc.name}</span>
                      {canOpen(loc) ? (
                        <span style={styles.cardChevron}>›</span>
                      ) : (
                        <RequestPill pending={user ? hasPendingRequest(user.email, 'location', loc.id) : false} />
                      )}
                    </span>
                    {o ? (
                      <>
                        <span style={styles.cardSub}>
                          Opens {new Date(o.openingDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: o.daysOut > 300 ? 'numeric' : undefined })} · {o.daysOut} {o.daysOut === 1 ? 'day' : 'days'}
                        </span>
                        <span style={styles.bar}><span style={{ ...styles.barFill, width: pct + '%' }} /></span>
                        <span style={styles.cardMeta}>
                          <span>{pct}% ready</span>
                          {late ? <span style={{ color: 'var(--bad)', fontWeight: 700 }}>{late} late</span> : null}
                        </span>
                      </>
                    ) : (
                      <>
                        <span style={styles.cardSub}><span style={styles.openDot} />Open</span>
                        <span style={{ ...styles.cardMeta, marginTop: 'auto' }}>Checklists, folders and requests</span>
                      </>
                    )}
                  </button>
                );
              })()}
              {canOpen(loc) && hasUnseenForLocation(loc.id) ? <span style={styles.unseenDot} /> : null}
              {loc.isCustom && user?.role === 'admin' ? (
                <button style={styles.deleteLink} onClick={() => handleDeleteLocation(loc)} title="Delete location">
                  Delete
                </button>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {requestTarget ? (
        <RequestAccessModal target={requestTarget} onSubmit={submitRequest} onClose={() => setRequestTarget(null)} />
      ) : null}

      {posts.length > 0 ? (
        <div style={styles.postsSection}>
          <div style={styles.divider} />
          <div style={styles.postsHeaderRow}>
            <h2 style={styles.postsHeader}>Team posts</h2>
            {hasUnseenBrandPosts(brand.id) ? <span style={styles.postsDot} /> : null}
          </div>
          {posts.map((post, index) => {
            const targetedLocation =
              post.targetId !== brand.id && post.targetId !== 'all'
                ? allLocations.find((l) => l.id === post.targetId)
                : null;
            return (
              <div key={post.id}>
                {targetedLocation ? (
                  <p style={styles.postLocationTag}>
                    <Icon name="pin" size={11} color="var(--text-secondary)" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    Posted to {targetedLocation.name}
                  </p>
                ) : null}
                <PostCard
                  post={post}
                  isNewest={index === 0}
                  onToggleLike={toggleLike}
                  onAddComment={addComment}
                  onToggleCommentLike={toggleCommentLike}
                  onDeletePost={deletePost}
                  onDeleteComment={deleteComment}
                />
              </div>
            );
          })}
        </div>
      ) : null}
      {dialogNode}
    </div>
  );
}

const styles = {
  page: { padding: '40px max(22px, min(48px, 4vw))', maxWidth: 1180 },
  addForm: { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 20, padding: 16, marginBottom: 16 },
  input: {
    width: '100%',
    padding: '9px 12px',
    borderRadius: 8,
    border: '1px solid var(--border)',
    background: 'rgba(var(--ink-rgb), 0.04)',
    color: 'var(--text-primary)',
    fontSize: 13,
    outline: 'none',
    boxSizing: 'border-box',
  },
  modalNote: { fontSize: 13, color: 'var(--text-secondary)', margin: '8px 0', lineHeight: 1.5 },
  pickerLabel: { fontSize: 12, color: 'var(--text-secondary)', textTransform: 'none', fontWeight: 700, margin: '10px 0 6px' },
  chipWrap: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  stateChip: {
    background: 'rgba(var(--ink-rgb), 0.05)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    padding: '7px 12px',
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--text-secondary)',
    cursor: 'pointer',
  },
  stateChipActive: { background: 'var(--ink)', borderColor: 'var(--ink)', color: 'var(--ink-text)', fontWeight: 800 },
  cancelButton: { minHeight: 40, flex: 1, padding: '9px 0', borderRadius: 999, border: '1px solid var(--border)', color: 'var(--text-secondary)', fontSize: 12 },
  saveButton: { flex: 1, padding: '9px 0', borderRadius: 999, background: 'var(--ink)', color: 'var(--ink-text)', fontWeight: 600, fontSize: 12, textTransform: 'none' },
  hint: { color: 'var(--text-secondary)', fontSize: 13 },
  comingCard: {
    display: 'flex', alignItems: 'flex-start', gap: 16, padding: '22px 24px', maxWidth: 560,
    background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, boxShadow: 'var(--shadow-md)',
  },
  comingDot: { width: 28, height: 28, borderRadius: 14, flexShrink: 0, marginTop: 2, boxShadow: 'inset 0 0 0 2px rgba(255,255,255,0.7)' },
  comingTitle: { margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--text-primary)' },
  comingText: { margin: '4px 0 0', fontSize: 14, lineHeight: 1.5, color: 'var(--text-secondary)' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))', gap: 14 },
  cardWrap: { position: 'relative' },
  cardLocked: { opacity: 0.55 },
  unseenDot: { position: 'absolute', top: 10, left: 10, width: 10, height: 10, borderRadius: 5, background: 'var(--danger)' },
  card: {
    width: '100%',
    minHeight: 124,
    background: 'var(--bg-card)',
    border: '1px solid var(--glass-edge)',
    borderRadius: 24,
    padding: '18px 20px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    gap: 8,
    textAlign: 'left',
    cursor: 'pointer',
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
  },
  cardTop: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 },
  cardDot: { width: 10, height: 10, borderRadius: 5, flexShrink: 0, boxShadow: 'inset 0 0 0 1px rgba(var(--ink-rgb), 0.12)' },
  cardName: { flex: 1, minWidth: 0, fontSize: 20, fontWeight: 700, letterSpacing: -0.4 },
  cardChevron: { color: 'var(--text-tertiary)', fontSize: 22, lineHeight: 1 },
  cardSub: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'var(--text-secondary)' },
  openDot: { width: 8, height: 8, borderRadius: 4, background: 'var(--success)' },
  bar: { display: 'block', height: 6, borderRadius: 3, background: 'rgba(var(--ink-rgb), 0.08)', overflow: 'hidden', marginTop: 'auto' },
  barFill: { display: 'block', height: '100%', borderRadius: 3, background: 'var(--neon)' },
  cardMeta: { display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--text-tertiary)' },
  // Bottom right, under the card's own lines, so it never covers the name
  // on a narrow card (Nov 2026).
  deleteLink: { position: 'absolute', bottom: 14, right: 16, fontSize: 12, fontWeight: 600, color: 'var(--danger)', background: 'rgba(var(--paper-rgb), 0.7)', border: 'none', borderRadius: 999, padding: '4px 10px', cursor: 'pointer' },
  postsSection: { marginTop: 32 },
  postsHeaderRow: { display: 'flex', alignItems: 'center', gap: 10 },
  postsDot: { width: 8, height: 8, borderRadius: 4, background: 'var(--danger)' },
  divider: { height: 1, background: 'var(--border)', marginBottom: 20 },
  postsHeader: { fontSize: 12, fontWeight: 700, color: 'var(--neon)', textTransform: 'none', letterSpacing: 0, margin: '0 0 14px' },
  postLocationTag: { fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', margin: '0 0 4px' },
};
