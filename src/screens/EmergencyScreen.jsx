import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCustomLocations } from '../context/CustomLocationsContext';
import { brands } from '../data/mockData';
import { SITUATIONS } from '../data/emergency';
import PageHeader from '../components/PageHeader';
import { modalBackdrop, modalSurface } from '../theme/modal';

// What to do when something happens at a restaurant.
//
// The same everywhere, so it lives here rather than in each location's
// folders. Written to be read on a phone by someone standing in the middle of
// it - short steps, no preamble, the most important thing first.
//
// Where a situation needs a vendor, it links to that location's Operational
// POC rather than copying numbers here, which would go stale.

export default function EmergencyScreen() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { getByBrand } = useCustomLocations();
  const [openKey, setOpenKey] = useState(null);
  const [pickingFor, setPickingFor] = useState(null);

  // Only the locations this person can actually open.
  const places = brands
    .filter((b) => user?.role === 'admin' || user?.role === 'executive' || (user?.permissions?.brandIds ?? []).includes(b.id))
    .map((b) => ({
      brandId: b.id,
      brandName: b.name,
      locations: [
        ...(b.locations ?? []).map((l) => ({ id: l.id, name: l.name })),
        ...getByBrand(b.id).map((l) => ({ id: l.id, name: l.name })),
      ],
    }))
    .filter((b) => b.locations.length > 0);

  return (
    <div style={styles.page}>
      <PageHeader back={{ to: '/directory', label: 'Directory' }} title="Emergency Procedures" subtitle="Guests and staff come first, every time. Always call your direct supervisor." />

      <div style={styles.list}>
        {SITUATIONS.map((s) => {
          const open = openKey === s.key;
          return (
            <div key={s.key} style={styles.item}>
              <button data-row="" data-inset="" style={styles.itemHead} onClick={() => setOpenKey(open ? null : s.key)}>
                <span style={styles.itemTitle}>{s.title}</span>
                <span style={styles.chevron}>{open ? '▾' : '▸'}</span>
              </button>

              {open ? (
                <div style={styles.steps}>
                  {s.steps.map((step, i) => (
                    <div key={i} style={styles.step}>
                      <span style={styles.stepNumber}>{i + 1}</span>
                      <span style={styles.stepText}>{step}</span>
                    </div>
                  ))}

                  {s.needsVendor ? (
                    <button style={styles.contactsButton} onClick={() => setPickingFor(s)}>
                      Find {s.needsVendor} →
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <p style={styles.closing}>
        In any of these, and in anything not covered here, managers should work together and document as much as
        possible. Your direct supervisor has more experience with these — in some cases you may call them first, and
        that is fine. Always choose to be more thorough than less.
      </p>

      {pickingFor ? (
        <div data-modal="" style={styles.backdrop} onClick={() => setPickingFor(null)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={styles.modalTitle}>Which location?</h2>
            <p style={styles.modalBody}>
              Contacts are kept per location, so they stay current. This opens that location's Operational POC.
            </p>
            {places.map((b) => (
              <div key={b.brandId} style={styles.brandBlock}>
                <p style={styles.brandName}>{b.brandName}</p>
                {b.locations.map((l) => (
                  <button
                    key={l.id}
                    style={styles.locationButton}
                    onClick={() => navigate(`/brand/${b.brandId}/location/${l.id}/operational-poc`)}
                  >
                    {l.name}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const styles = {
  page: { padding: '40px max(22px, min(48px, 4vw))', maxWidth: 1180 },

  list: { background: 'var(--bg-card)', border: '1px solid var(--glass-edge)', borderRadius: 24, overflow: 'hidden' },
  item: { borderBottom: '1px solid var(--border)' },
  itemHead: { display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '16px 20px', background: 'none', border: 'none', borderRadius: 0, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' },
  itemTitle: { flex: 1, fontSize: 15.5, fontWeight: 600, color: 'var(--text-primary)' },
  chevron: { fontSize: 13, color: 'var(--text-tertiary)' },

  steps: { padding: '0 20px 18px' },
  step: { display: 'flex', gap: 10, padding: '6px 0' },
  stepNumber: { flexShrink: 0, width: 20, height: 20, borderRadius: 10, background: 'var(--bg-inset)', color: 'var(--text-tertiary)', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 14.5, lineHeight: 1.55, color: 'var(--text-secondary)' },
  contactsButton: { marginTop: 10, padding: '8px 12px', borderRadius: 999, border: '1px solid rgba(var(--ink-rgb), 0.1)', background: 'rgba(var(--paper-rgb), 0.6)', color: 'var(--neon)', fontSize: 12, fontWeight: 600, cursor: 'pointer' },

  closing: { fontSize: 13.5, lineHeight: 1.6, color: 'var(--text-tertiary)', margin: '18px 0 0' },

  backdrop: { ...modalBackdrop, zIndex: 100 },
  modal: { padding: 22, ...modalSurface, width: 'min(400px, 100%)' },
  modalTitle: { fontSize: 21, fontWeight: 700, letterSpacing: -0.4, color: 'var(--text-primary)', margin: '0 0 6px' },
  modalBody: { fontSize: 13.5, lineHeight: 1.5, color: 'var(--text-tertiary)', margin: '0 0 14px' },
  brandBlock: { marginBottom: 14 },
  brandName: { fontSize: 12, fontWeight: 700, letterSpacing: 0, textTransform: 'none', color: 'var(--text-tertiary)', margin: '0 0 6px' },
  locationButton: { display: 'block', width: '100%', padding: '10px 12px', marginBottom: 6, borderRadius: 9, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-primary)', fontSize: 13, textAlign: 'left', cursor: 'pointer' },
};
