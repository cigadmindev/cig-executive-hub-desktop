import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import Icon from '../components/Icon';
import { tapFeel } from '../native/feel';

// The phone bottom bar (Dec 2026, Round 1): the same bar as the TestFlight
// iPhone app (ExecutiveHubMobile/src/components/BottomBar.tsx), which Brenner
// picked over the ball-and-notch version. A frosted bar with a smooth dip in
// its top edge; the page you're on sits in a raised glass circle over the
// dip, with its name on the bar just under it. Tap another tab and the circle
// and the dip glide over together (300 ms), the icon you left sinks back into
// the bar and the new one rises into the circle. Red dots stay on the icons.
//
// The glide is drawn frame by frame (requestAnimationFrame), not with a CSS
// transition, so the dip's curve moves smoothly in Safari, Chrome and the
// iPhone app alike.

const SIDE_MARGIN = 18;
const BAR_H = 62;
const CORNER = 22;
const DIP_R = 31;   // half-width of the dip
const DIP_S = 6;    // its soft shoulders
const DIP_D = 33;   // how deep it goes
const CIRCLE = 54;
const GLIDE_MS = 300;

const TABS = [
  { key: 'calendar', icon: 'calendar', label: 'Calendar', to: '/calendar', size: 23 },
  { key: 'messages', icon: 'message', label: 'Messages', to: '/messages', size: 22 },
  { key: 'home', icon: 'home', label: 'Home', to: '/', size: 23 },
  { key: 'directory', icon: 'grid', label: 'Directory', to: '/directory', size: 22 },
  { key: 'profile', icon: 'person', label: 'Profile', to: '/profile', size: 24 },
];

// Which URLs light up which tab. Mirrors the iPhone app's groups.
const ROUTE_GROUPS = {
  home: ['/brand'],
  calendar: ['/calendar'],
  messages: ['/messages'],
  directory: [
    '/directory', '/availability', '/work-orders', '/announcements', '/executive-notes',
    '/access-requests', '/device-requests', '/catering', '/expenses',
    '/integration-requests', '/hr', '/emergency', '/pre-opening-documents', '/wares-inventory',
  ],
  profile: ['/profile', '/support', '/admin', '/my-space'],
};

function activeKey(pathname) {
  for (const key of ['calendar', 'messages', 'directory', 'profile']) {
    if (ROUTE_GROUPS[key].some((r) => pathname === r || pathname.startsWith(r + '/'))) return key;
  }
  return 'home';
}

// Where each of the five sits across the bar (a little in from the ends, so
// the dip never runs into the rounded corners).
function slotX(i, w) {
  const pad = 30 * (w / 354);
  return pad + ((w - pad * 2) * (i + 0.5)) / TABS.length;
}

// The bar's outline with the dip centred at cx.
function barPath(cx, w) {
  const a = cx - DIP_R - DIP_S;
  const b = cx + DIP_R + DIP_S;
  const H = BAR_H;
  const C = CORNER;
  return (
    `M ${C} 0 H ${a} ` +
    `C ${cx - DIP_R + 2} 0 ${cx - DIP_R} ${DIP_D} ${cx} ${DIP_D} ` +
    `C ${cx + DIP_R} ${DIP_D} ${cx + DIP_R - 2} 0 ${b} 0 ` +
    `H ${w - C} A ${C} ${C} 0 0 1 ${w} ${C} V ${H - C} A ${C} ${C} 0 0 1 ${w - C} ${H} ` +
    `H ${C} A ${C} ${C} 0 0 1 0 ${H - C} V ${C} A ${C} ${C} 0 0 1 ${C} 0 Z`
  );
}

// The iPhone app's Glide curve: cubic-bezier(0.25, 1, 0.5, 1).
function glide(t) {
  const x1 = 0.25, y1 = 1, x2 = 0.5, y2 = 1;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 20; i++) {
    u = (lo + hi) / 2;
    const x = 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u;
    if (x < t) lo = u; else hi = u;
  }
  return 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u;
}

export default function BottomBar({ messagesBadge, calendarBadge, profileBadge, directoryBadge, homeBadge }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const badges = { calendar: calendarBadge, messages: messagesBadge, home: homeBadge, directory: directoryBadge, profile: profileBadge };

  // The bar's real width (phones differ).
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
  const target = w ? slotX(index, w) : 0;

  // x: where the circle and dip are right now, gliding towards target.
  const [x, setX] = useState(target);
  const xRef = useRef(target);
  const lastW = useRef(0);
  useEffect(() => {
    if (!w) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // First measure, or the phone turned: jump, don't glide.
    if (!lastW.current || lastW.current !== w || reduce) {
      lastW.current = w;
      xRef.current = target;
      setX(target);
      return undefined;
    }
    const from = xRef.current;
    if (Math.abs(from - target) < 0.5) return undefined;
    const start = performance.now();
    let raf = 0;
    const step = (now) => {
      const t = Math.min(1, (now - start) / GLIDE_MS);
      const v = from + (target - from) * glide(t);
      xRef.current = v;
      setX(v);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, w]);

  const go = (tab) => {
    tapFeel();
    if (tab.key === current && pathname === tab.to) return;
    navigate(tab.to);
  };

  const slot = w ? (w - 60 * (w / 354)) / TABS.length : 0;

  return (
    <nav className="hub-bottom-bar" style={styles.wrap} aria-label="Main">
      <div ref={barRef} style={styles.bar}>
        {w ? (
          <>
            {/* Frost under the bar, cut to the bar's exact shape, dip included
                (Dec 2026). It used to be a plain rectangle starting lower
                down, and its top edge showed through as a second bar. */}
            <div className="hub-bar-frost" style={{ ...styles.frost, clipPath: `path('${barPath(x, w)}')`, WebkitClipPath: `path('${barPath(x, w)}')` }} aria-hidden="true" />
            <svg width={w} height={BAR_H} style={styles.svg} aria-hidden="true">
              <defs>
                <linearGradient id="hubBarFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" style={{ stopColor: 'var(--tf-bar-top)' }} />
                  <stop offset="1" style={{ stopColor: 'var(--tf-bar-bottom)' }} />
                </linearGradient>
              </defs>
              <path d={barPath(x, w)} fill="url(#hubBarFill)" style={{ stroke: 'var(--tf-bar-edge)' }} strokeWidth={1.2} />
            </svg>

            {/* The plain icons in the bar: each fades out as the circle passes over it. */}
            {TABS.map((t, i) => {
              const at = slotX(i, w);
              const d = Math.abs(x - at);
              const k = Math.max(0, Math.min(1, (d - 6) / 28));
              return (
                <span key={t.key} style={{ ...styles.barIcon, left: at - 20, opacity: k, transform: `translateY(${-3 * (1 - Math.min(1, d / 34))}px)` }} aria-hidden="true">
                  <span style={{ position: 'relative', display: 'flex' }}>
                    <Icon name={t.icon} size={t.size} color="var(--text-tertiary)" />
                    {badges[t.key] ? <span style={styles.dot} /> : null}
                  </span>
                </span>
              );
            })}

            {/* The raised glass circle with this page's icon. */}
            <div className="hub-bar-circle" style={{ ...styles.circle, transform: `translateX(${x - CIRCLE / 2}px)` }} aria-hidden="true">
              <span key={current} className="hub-bar-rise" style={{ position: 'relative', display: 'flex' }}>
                <Icon name={TABS[index].icon} size={TABS[index].size + 1} color="var(--text-primary)" filled />
                {badges[current] ? <span style={styles.dot} /> : null}
              </span>
            </div>

            {/* Where you are: on the bar, just under the circle. */}
            <span key={'l' + current} className="hub-bar-rise" style={{ ...styles.label, transform: `translateX(${x - 50}px)` }}>{TABS[index].label}</span>

            {/* Tap targets: one per slot, the full height of the bar and circle. */}
            {TABS.map((t, i) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-label={t.label}
                aria-selected={t.key === current}
                onClick={() => go(t)}
                style={{ ...styles.tap, width: slot, left: slotX(i, w) - slot / 2 }}
              />
            ))}
          </>
        ) : null}
      </div>
    </nav>
  );
}

const styles = {
  wrap: { position: 'fixed', left: SIDE_MARGIN, right: SIDE_MARGIN, bottom: 'calc(24px + env(safe-area-inset-bottom, 0px) * 0.5)', zIndex: 200 },
  bar: { position: 'relative', height: BAR_H },
  frost: { position: 'absolute', inset: 0, WebkitBackdropFilter: 'blur(20px) saturate(180%)', backdropFilter: 'blur(20px) saturate(180%)' },
  svg: { position: 'absolute', inset: 0, overflow: 'visible', filter: 'drop-shadow(0 8px 12px var(--tf-bar-shadow))' },
  barIcon: { position: 'absolute', top: 0, height: BAR_H, width: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', paddingTop: 6, boxSizing: 'border-box', pointerEvents: 'none' },
  circle: {
    position: 'absolute', top: -CIRCLE / 2, left: 0, width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2, boxSizing: 'border-box',
    border: '1.3px solid var(--tf-bar-edge)', background: 'var(--tf-bar-top)',
    WebkitBackdropFilter: 'blur(20px) saturate(180%)', backdropFilter: 'blur(20px) saturate(180%)',
    boxShadow: '0 6px 12px var(--tf-circle-shadow)', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none',
  },
  label: { position: 'absolute', top: CIRCLE / 2 + 9, left: 0, width: 100, textAlign: 'center', fontSize: 11, fontWeight: 700, color: 'var(--neon)', pointerEvents: 'none' },
  dot: { position: 'absolute', top: -3, right: -6, width: 9, height: 9, borderRadius: 5, background: '#E8524B' },
  tap: { position: 'absolute', top: -CIRCLE / 2, height: BAR_H + CIRCLE / 2, border: 0, padding: 0, background: 'none', cursor: 'pointer', WebkitTapHighlightColor: 'transparent' },
};
