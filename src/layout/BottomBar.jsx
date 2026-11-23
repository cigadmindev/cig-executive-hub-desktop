import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import Icon from '../components/Icon';
import { tapFeel } from '../native/feel';

// The phone bottom bar (Nov 2026, approved mockup "Hub iPhone App: First
// Look"). A glass pill with a dip cut out of its top. The selected tab rises
// into a glass ball that sits in the dip; tap another tab and the ball and
// the dip slide over together, the icon swaps with a soft blur, and the
// tab's name shows underneath in the accent colour.
//
// Built from plain CSS so it works the same in Safari, Chrome and the
// iPhone app: the dip is a mask (which browsers animate smoothly), the lit
// edge around the dip is a ring that slides with it, and the shadow is a
// separate blurred layer so it never fights the glass.

const SIDE_MARGIN = 16;
const BAR_H = 66;
const CORNER = 33;
const INSET = 39;      // tabs sit in from the rounded ends, so the dip never runs into them
const BALL = 58;       // the glass ball
const BALL_Y = 5;      // ball centre, measured down from the bar's top edge
const DIP_R = 35;      // the dip shares the ball's centre: an even 6px gap all round

const TABS = [
  { key: 'calendar', icon: 'calendar', label: 'Calendar', to: '/calendar', size: 24 },
  { key: 'messages', icon: 'message', label: 'Messages', to: '/messages', size: 22 },
  { key: 'home', icon: 'home', label: 'Home', to: '/', size: 24 },
  { key: 'directory', icon: 'grid', label: 'Directory', to: '/directory', size: 23 },
  { key: 'profile', icon: 'person', label: 'Profile', to: '/profile', size: 25 },
];

// Which URLs light up which tab. Mirrors the old iPhone app's groups.
const ROUTE_GROUPS = {
  // Everything under /brand is reached from Home, so it stays under Home.
  home: ['/brand'],
  calendar: ['/calendar'],
  messages: ['/messages'],
  directory: [
    '/directory', '/availability', '/work-orders', '/announcements', '/executive-notes',
    '/access-requests', '/device-requests', '/catering', '/expenses',
  ],
  profile: ['/profile', '/support', '/admin/users'],
};

function activeKey(pathname) {
  for (const key of ['calendar', 'messages', 'directory', 'profile']) {
    if (ROUTE_GROUPS[key].some((r) => pathname === r || pathname.startsWith(r + '/'))) return key;
  }
  return 'home';
}

export default function BottomBar({ messagesBadge, calendarBadge, profileBadge, directoryBadge, homeBadge }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const badges = { calendar: calendarBadge, messages: messagesBadge, home: homeBadge, directory: directoryBadge, profile: profileBadge };

  // Tab positions depend on the bar's real width (phones differ).
  const barRef = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return undefined;
    const measure = () => setW(el.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const current = activeKey(pathname);
  const index = TABS.findIndex((t) => t.key === current);
  const slot = w ? (w - INSET * 2) / TABS.length : 0;
  const cx = INSET + slot * (index + 0.5);

  const go = (tab) => {
    if (tab.key !== current) tapFeel();
    navigate(tab.to);
  };

  return (
    <nav className="hub-bottom-bar" style={styles.wrap} aria-label="Main">
      <div ref={barRef} style={styles.bar}>
        {w > 0 ? (
          <>
            {/* Shadow: a soft blurred copy under the bar. */}
            <div style={styles.shadowWrap} aria-hidden="true">
              <div className="hub-bar-dip" style={{ ...styles.shadow, WebkitMaskPosition: `${cx - 50}px 0px, 0px 0px`, maskPosition: `${cx - 50}px 0px, 0px 0px` }} />
            </div>
            {/* The glass itself, with the dip cut out. */}
            <div
              className="hub-bar-dip hub-bar-glass"
              aria-hidden="true"
              style={{ ...styles.glass, WebkitMaskPosition: `${cx - 50}px 0px, 0px 0px`, maskPosition: `${cx - 50}px 0px, 0px 0px` }}
            />
            {/* The lit edge around the dip, sliding with it. */}
            <div className="hub-bar-slide" style={{ ...styles.dipEdgeClip, left: cx - DIP_R - 1 }} aria-hidden="true">
              <div style={styles.dipEdge} />
            </div>
          </>
        ) : null}

        {w > 0 ? TABS.map((t, i) => (
          <button
            key={t.key}
            type="button"
            onClick={() => go(t)}
            aria-label={t.label}
            aria-current={t.key === current ? 'page' : undefined}
            style={{ ...styles.tab, left: INSET + slot * i, width: slot }}
          >
            <span className="hub-bar-swap" style={{ ...styles.tabIcon, opacity: t.key === current ? 0 : 1 }}>
              <Icon name={t.icon} size={t.size} />
              {badges[t.key] ? <span style={styles.badgeDot} /> : null}
            </span>
          </button>
        )) : null}

        {w > 0 ? (
          <>
            {/* The glass ball holding the selected tab's icon. */}
            <div className="hub-bar-slide hub-bar-ball" style={{ ...styles.ball, left: cx - BALL / 2 }} aria-hidden="true">
              {TABS.map((t) => (
                <span
                  key={t.key}
                  className="hub-bar-swap"
                  style={{
                    ...styles.ballIcon,
                    opacity: t.key === current ? 1 : 0,
                    filter: t.key === current ? 'none' : 'blur(6px)',
                  }}
                >
                  <span style={styles.tabIcon}>
                    <Icon name={t.icon} size={t.size} filled />
                    {badges[t.key] ? <span style={styles.badgeDot} /> : null}
                  </span>
                </span>
              ))}
            </div>
            <span className="hub-bar-slide" style={{ ...styles.label, left: cx - 45 }}>{TABS[index].label}</span>
          </>
        ) : null}
      </div>
    </nav>
  );
}

const styles = {
  wrap: {
    position: 'fixed',
    left: SIDE_MARGIN,
    right: SIDE_MARGIN,
    bottom: 'calc(22px + env(safe-area-inset-bottom, 0px))',
    zIndex: 50,
    pointerEvents: 'none',
  },
  bar: { position: 'relative', height: BAR_H, pointerEvents: 'auto' },
  shadowWrap: { position: 'absolute', inset: 0, transform: 'translateY(8px)', filter: 'blur(10px)', opacity: 'var(--bar-shadow-o, 0.9)' },
  shadow: { position: 'absolute', inset: 0, borderRadius: CORNER, background: 'var(--bar-shadow)' },
  glass: {
    position: 'absolute',
    inset: 0,
    borderRadius: CORNER,
    background: 'var(--bar-fill)',
    boxShadow: 'inset 0 1px 0 var(--bar-hl), inset 0 -1px 0 var(--bar-low)',
  },
  dipEdgeClip: { position: 'absolute', top: 0, width: DIP_R * 2 + 2, height: BAR_H, overflow: 'hidden', pointerEvents: 'none' },
  dipEdge: {
    position: 'absolute',
    left: 0,
    top: BALL_Y - DIP_R - 1,
    width: DIP_R * 2 + 2,
    height: DIP_R * 2 + 2,
    borderRadius: '50%',
    boxSizing: 'border-box',
    border: '1.2px solid var(--bar-dip-edge)',
  },
  tab: {
    position: 'absolute',
    top: 0,
    height: BAR_H,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'none',
    border: 'none',
    padding: 0,
    cursor: 'pointer',
    color: 'var(--text-secondary)',
    WebkitTapHighlightColor: 'transparent',
  },
  tabIcon: { position: 'relative', display: 'flex' },
  ball: {
    position: 'absolute',
    top: BALL_Y - BALL / 2,
    width: BALL,
    height: BALL,
    borderRadius: '50%',
    background: 'var(--ball-fill)',
    boxShadow: 'var(--ball-shadow)',
    color: 'var(--neon)',
    pointerEvents: 'none',
  },
  ballIcon: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    position: 'absolute',
    top: 44,
    width: 90,
    textAlign: 'center',
    fontSize: 11.5,
    fontWeight: 700,
    color: 'var(--neon)',
    pointerEvents: 'none',
    whiteSpace: 'nowrap',
  },
  badgeDot: {
    position: 'absolute',
    top: -3,
    right: -4,
    width: 8,
    height: 8,
    borderRadius: 4,
    background: 'var(--danger)',
  },
};
