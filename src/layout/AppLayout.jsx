import ViewAsBar from '../components/ViewAsBar';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import UpdateBanner from '../components/UpdateBanner';
import NotificationsPanel, { NotificationsBell } from '../components/NotificationsPanel';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Toaster, prefersReducedMotion } from '../components/Motion';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { useViewTracking } from '../context/ViewTrackingContext';
import { useAvailability } from '../context/AvailabilityContext';
import { useCustomLocations } from '../context/CustomLocationsContext';
import { useSupportRequests } from '../context/SupportRequestsContext';
import { useWorkOrders } from '../context/WorkOrdersContext';
import { useEventRequests } from '../context/EventRequestsContext';
import { useAccessRequests } from '../context/AccessRequestsContext';
import { useExpenses } from '../context/ExpensesContext';
import { brands } from '../data/mockData';
import { useHubConfig } from '../context/HubConfigContext';
import { registerPush } from '../native/push';
import Icon from '../components/Icon';
import BottomBar from './BottomBar';
import HubGuide from '../guide/HubGuide';
import GuideOrbButton from '../guide/GuideOrbButton';
import { chromeTip } from '../native/chromeTip';
import { useIsNarrow } from '../hooks/useIsNarrow';
import { PageWidthContext, useMeasuredWidth, useSlimSidebar } from '../hooks/usePageWidth';
import { useHomeSummary } from '../hooks/useHomeSummary';
import { brandColors } from '../theme/colors';

// Mirrors mobile's bottom-tab structure: Home, Messages, Master Calendar,
// Directory, Profile — everything else (Availability, Support,
// Signature Directory, admin tools, account management) now lives inside
// the Directory or Profile screens instead of being loose in the
// sidebar.
export default function AppLayout({ children }) {
  const isNarrow = useIsNarrow();
  const slim = useSlimSidebar();
  // Redraws the menus when the Hub Editor changes a restaurant.
  useHubConfig();
  // Signed in: a quick tip if this browser isn't Chrome (Dec 2026).
  useEffect(() => { chromeTip(); }, []);
  // iPhone app: notifications (Dec 2026). A tapped notification opens its page.
  // realUser, so 'View as' never saves this phone onto someone else.
  const { realUser: pushUser } = useAuth();
  const goTo = useNavigate();
  useEffect(() => { registerPush(pushUser?.uid); }, [pushUser?.uid]);
  useEffect(() => {
    const open = (e) => { if (typeof e.detail === 'string' && e.detail.startsWith('/')) goTo(e.detail); };
    window.addEventListener('hub:open', open);
    return () => window.removeEventListener('hub:open', open);
  }, [goTo]);
  // Half-screen windows (Nov 2026): the sidebar is a slim strip of icons and
  // restaurant dots, and slides out in full when you point at it or click it.
  // One strip that widens in place: its icons never move, the names fade in
  // beside them (Nov 2026). A short pause before opening and closing, so
  // brushing past it doesn't flick it open.
  const [flyout, setFlyoutState] = useState(false);
  const timers = useRef({});
  const setFlyout = (open, delay = 0) => {
    clearTimeout(timers.current.intent);
    timers.current.intent = setTimeout(() => setFlyoutState(open), delay);
  };
  const [notifOpen, setNotifOpen] = useState(false);
  // The bell in the phone Home header opens the same panel (Nov 2026).
  useEffect(() => {
    const openIt = () => setNotifOpen(true);
    window.addEventListener('hub:notifications-open', openIt);
    return () => window.removeEventListener('hub:notifications-open', openIt);
  }, []);
  // Each page settles in when you arrive on it (28 Oct 2026). The page itself
  // is animated in place - nothing is re-mounted, so no page loses its state.
  const { pathname } = useLocation();
  const contentRef = useRef(null);
  const pageWidth = useMeasuredWidth(contentRef);
  useLayoutEffect(() => { setFlyout(false); }, [pathname]);
  useLayoutEffect(() => {
    // A new page starts at the top, not wherever the last one was scrolled to.
    if (contentRef.current) contentRef.current.scrollTop = 0;
    const page = contentRef.current?.lastElementChild;
    if (!page || !page.animate || prefersReducedMotion()) return;
    // Movement only, no fading: a fade on a section would switch off the
    // glass inside it until the fade finished (Glass, Nov 2026).
    // The page's own sections rise in one after another, the same way Home
    // does - header first, then each block a fraction of a second later.
    // Pop-ups and anything pinned in place are left alone.
    const parts = [...page.children].filter((el) => {
      const pos = getComputedStyle(el).position;
      return pos !== 'fixed' && pos !== 'sticky' && !el.hasAttribute('data-modal');
    });
    const targets = parts.length > 1 ? parts.slice(0, 10) : [page];
    targets.forEach((el, i) =>
      el.animate(
        [{ transform: 'translateY(10px)' }, { transform: 'none' }],
        { duration: 460, delay: Math.min(i, 7) * 40, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
      )
    );
  }, [pathname]);
  const { user, hasBrandAccess, hasLocationAccess } = useAuth();
  const summary = useHomeSummary();
  const { unreadCount } = useChat();
  const { hasUnseenTimeOff, hasUnseenCalendar } = useViewTracking();
  const { weeklyAvailability, getWeekStart } = useAvailability();
  const myWeekly = weeklyAvailability.find((w) => w.uid === user?.uid);
  // Only until the usual week is set once - it carries forward, so there is
  // no Monday reminder any more.
  const myWeeklyIsStale = !myWeekly;
  const { hasNeedMatchingJob } = useEventRequests();
  const { getByBrand } = useCustomLocations();
  const { requests: supportRequests } = useSupportRequests();
  const { getMyQueue, hasUndownloadedComplete } = useWorkOrders();
  const isAdmin = user?.role === 'admin';
  const isExecutive = user?.role === 'executive';
  const { requests: accessRequests } = useAccessRequests();
  const { hasUncollectedReport } = useExpenses();

  const anyEventNeedsMyJob =
    !!user?.job &&
    brands.some((b) => {
      const locationIds = [...b.locations.filter((l) => l.status === 'active').map((l) => l.id), ...getByBrand(b.id).map((l) => l.id)];
      return hasNeedMatchingJob(locationIds, user.job, user.uid);
    });

  const visibleBrands = brands.filter((b) => hasBrandAccess(user, b.id));
  const anyCalendarUnseen = visibleBrands.some((b) =>
    hasUnseenCalendar(b.id, [...b.locations.map((l) => l.id), ...getByBrand(b.id).map((l) => l.id)])
  );

  // Same formulas as mobile's BottomBar badge logic — one aggregate dot
  // per tab, not a badge per item inside it.
  // Pending access requests were missing: the Pending Requests tile inside
  // Directory carried its own badge, but nothing told you to open Directory
  // in the first place. A dot has to lead the whole way to the thing.
  const anyPendingAccess =
    isAdmin && accessRequests.some((r) => r.status === 'pending');
  const directoryNeedsAttention =
    myWeeklyIsStale ||
    hasUnseenTimeOff() ||
    getMyQueue().length > 0 ||
    hasUndownloadedComplete() ||
    hasUncollectedReport() ||
    anyPendingAccess;
  const profileNeedsAttention = isAdmin && supportRequests.some((r) => r.status !== 'completed');

  const navItemStyle = ({ isActive }) => ({
    ...styles.navItem,
    ...(isActive ? styles.navItemActive : {}),
  });

  // Below the breakpoint the sidebar is replaced by the same notched bar
  // the iPhone uses - a phone browser gets phone navigation. The packaged
  // Mac app never crosses this, so its layout is untouched.
  if (isNarrow) {
    return (
      <div style={styles.narrowWindow}>
        <div style={styles.narrowContent} ref={contentRef}>
          <div style={styles.narrowBanner}>
            <UpdateBanner />
          </div>
          <ViewAsBar />
          <PageWidthContext.Provider value={pageWidth}>{children}</PageWidthContext.Provider>
        </div>
        <BottomBar
          homeBadge={anyEventNeedsMyJob}
          messagesBadge={unreadCount > 0}
          calendarBadge={anyCalendarUnseen}
          directoryBadge={directoryNeedsAttention}
          profileBadge={profileNeedsAttention}
        />
        {notifOpen ? <NotificationsPanel onClose={() => setNotifOpen(false)} /> : null}
        <HubGuide />
        <Toaster bottom={130} />
      </div>
    );
  }

  const navItem = (to, icon, label, dot, end = false) => (
    <NavLink to={to} end={end} style={navItemStyle}>
      {({ isActive }) => (
        <div style={styles.navItemRow}>
          <div style={styles.navItemLabel}>
            <span style={{ display: 'flex', color: isActive ? 'var(--neon)' : 'var(--text-secondary)' }}><Icon name={icon} size={18} /></span>
            <span>{label}</span>
          </div>
          {dot ? <span style={styles.navDot} /> : null}
        </div>
      )}
    </NavLink>
  );

  const fullSidebar = (
      <div style={styles.sidebar} data-hub-sidebar="">
        <div style={styles.dragArea} />

        <div style={styles.brandRow}>
          <div style={styles.badge}>CIG</div>
          <span style={styles.brandName}>Executive Hub</span>
        </div>

        <nav style={styles.nav} aria-label="Main">
          {navItem('/', 'home', 'Home', anyEventNeedsMyJob, true)}
          {navItem('/messages', 'message', 'Messages', unreadCount > 0)}
          {navItem('/calendar', 'calendar', 'Master Calendar', anyCalendarUnseen)}
          {navItem('/directory', 'grid', 'Directory', directoryNeedsAttention)}
          {/* The Hub Guide lives here on a computer (Dec 2026). */}
          <GuideOrbButton size={24} style={styles.guideRow}>
            <span style={{ flex: 1, textAlign: 'left' }}>Hub Guide</span>
            <span style={styles.kbd}>⌘K</span>
          </GuideOrbButton>

          <SidebarRestaurants
            user={user}
            hasBrandAccess={hasBrandAccess}
            hasLocationAccess={hasLocationAccess}
            getByBrand={getByBrand}
            pathname={pathname}
            byBrand={summary.byBrand}
            worksChecklist={summary.worksChecklist}
          />
        </nav>

        <div style={styles.sidebarFooter}>
          <UpdateBanner />

          <div style={styles.profileRow}>
            <NavLink to="/profile" style={styles.userRow}>
            <div style={styles.avatar}>{user?.name?.[0]?.toUpperCase() ?? '?'}</div>
            <div style={{ overflow: 'hidden', flex: 1 }}>
              <div style={styles.userName}>{user?.name}</div>
              <div style={styles.userRole}>{isAdmin ? 'Admin' : isExecutive ? 'Executive' : 'Manager'}</div>
            </div>
            {profileNeedsAttention ? <span style={styles.navDot} /> : null}
            </NavLink>
            <NotificationsBell onClick={() => setNotifOpen((o) => !o)} />
          </div>
        </div>
      </div>
  );

  return (
    <div style={styles.window}>
      {/* Glass sidebar (Nov 2026): a frosted panel floating over the page,
          the four main places, then every restaurant you can open. */}
      {slim ? (
        // The rest of the page softly blurs while the sidebar is out.
        <div style={{ ...styles.scrim, ...(flyout ? styles.scrimOn : {}) }} onClick={() => setFlyout(false)} aria-hidden="true" />
      ) : null}
      {slim ? (
        <div
          data-hub-sidebar=""
          style={styles.railWrap}
          onMouseEnter={() => setFlyout(true, 70)}
          onMouseLeave={() => setFlyout(false, 140)}
          onFocus={() => setFlyout(true)}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFlyout(false); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setFlyout(false); }}
        >
          <SlimRail
            open={flyout}
            onOpen={() => setFlyout(true)}
            user={user}
            hasBrandAccess={hasBrandAccess}
            byBrand={summary.byBrand}
            worksChecklist={summary.worksChecklist}
            dots={{ home: anyEventNeedsMyJob, messages: unreadCount > 0, calendar: anyCalendarUnseen, directory: directoryNeedsAttention, profile: profileNeedsAttention }}
            onBell={() => setNotifOpen((o) => !o)}
          />
        </div>
      ) : (
        fullSidebar
      )}

      <div style={styles.content} ref={contentRef} data-hub-content="">
        <ViewAsBar />
        <PageWidthContext.Provider value={pageWidth}>{children}</PageWidthContext.Provider>
      </div>
      {notifOpen ? <NotificationsPanel onClose={() => setNotifOpen(false)} /> : null}
      <HubGuide />
      <Toaster />
    </div>
  );
}

// The slim sidebar for half-screen windows (Nov 2026): the four main places
// as icons, a coloured dot per restaurant, and you at the bottom. Red dots
// stay. Pointing at it widens the same strip in place: every icon stays
// exactly where it is and its name fades in beside it, so opening and
// closing is seamless.
function SlimRail({ open, onOpen, user, hasBrandAccess, byBrand, worksChecklist, dots, onBell }) {
  const { pathname } = useLocation();
  const label = (text, extra) => (
    <span style={{ ...styles.railLabel, ...(open ? styles.railLabelOn : {}), ...extra }}>{text}</span>
  );
  const row = (to, name, text, dot, end = false) => (
    <NavLink to={to} end={end} aria-label={text} tabIndex={0} style={({ isActive }) => ({ ...styles.railRow, ...(isActive ? styles.railItemActive : {}) })}>
      {({ isActive }) => (
        <>
          <span style={styles.railIcon}>
            <Icon name={name} size={19} color={isActive ? 'var(--neon)' : 'var(--text-secondary)'} />
            {dot ? <span style={styles.railDot} /> : null}
          </span>
          {label(text, isActive ? { color: 'var(--text-primary)' } : null)}
        </>
      )}
    </NavLink>
  );
  const mine = brands.filter((b) => hasBrandAccess(user, b.id));
  const isAdmin = user?.role === 'admin';
  return (
    <div style={{ ...styles.rail, ...(open ? styles.railOpen : {}) }} data-flyout="">
      <div style={styles.dragArea} />
      <button style={{ ...styles.railRow, background: 'none', border: 'none', cursor: 'pointer', padding: 0, marginBottom: 10, fontFamily: 'inherit' }} onClick={onOpen} aria-label="Open the sidebar">
        <span style={styles.railIcon}><span style={styles.badge}>CIG</span></span>
        {label('Executive Hub', { fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' })}
      </button>
      {row('/', 'home', 'Home', dots.home, true)}
      {row('/messages', 'message', 'Messages', dots.messages)}
      {row('/calendar', 'calendar', 'Master Calendar', dots.calendar)}
      {row('/directory', 'grid', 'Directory', dots.directory)}
      <GuideOrbButton size={28} style={{ ...styles.railRow, background: 'none', border: 'none', cursor: 'pointer', padding: '0 0 0 7px', fontFamily: 'inherit', gap: 0 }}>
        <span style={{ ...styles.railLabel, ...(open ? styles.railLabelOn : {}), marginLeft: 11, textAlign: 'left' }}>Hub Guide</span>
      </GuideOrbButton>
      {mine.length ? <div style={styles.railSep} /> : null}
      <div style={styles.railBrands}>
        {mine.map((b) => {
          const here = pathname === '/brand/' + b.id || pathname.startsWith('/brand/' + b.id + '/');
          const late = worksChecklist ? byBrand?.[b.id]?.overdue ?? 0 : 0;
          return (
            <NavLink key={b.id} to={'/brand/' + b.id} aria-label={b.name + (late ? ', ' + late + ' late' : '')} style={{ ...styles.railRow, ...(here ? styles.railItemActive : {}) }}>
              <span style={styles.railIcon}>
                <span style={{ ...styles.brandDot, width: 12, height: 12, borderRadius: 6, boxShadow: 'inset 0 0 0 1px rgba(var(--ink-rgb), 0.28)', background: brandColors[b.name] ?? '#A1A1AA' }} />
                {late > 0 ? <span style={{ ...styles.railDot, opacity: open ? 0 : 1 }} /> : null}
              </span>
              {label(b.name, { color: 'var(--text-primary)', fontSize: 14 })}
              {late > 0 ? <span style={{ ...styles.lateCount, ...styles.railLabel, ...(open ? styles.railLabelOn : {}), flex: 'none', marginRight: 10 }}>{late}</span> : null}
            </NavLink>
          );
        })}
      </div>
      <div style={{ flex: 1 }} />
      <div style={styles.railRow}>
        <span style={styles.railIcon}><NotificationsBell onClick={onBell} /></span>
        {label('Notifications')}
      </div>
      <NavLink to="/profile" aria-label="Profile" style={({ isActive }) => ({ ...styles.railRow, height: 46, marginTop: 4, ...(isActive ? styles.railItemActive : {}) })}>
        <span style={styles.railIcon}>
          <span style={styles.avatar}>{user?.name?.[0]?.toUpperCase() ?? '?'}</span>
          {dots.profile ? <span style={styles.railDot} /> : null}
        </span>
        <span style={{ ...styles.railLabel, ...(open ? styles.railLabelOn : {}), display: 'flex', flexDirection: 'column' }}>
          <span style={styles.userName}>{user?.name}</span>
          <span style={styles.userRole}>{isAdmin ? 'Admin' : user?.role === 'executive' ? 'Executive' : 'Manager'}</span>
        </span>
      </NavLink>
    </div>
  );
}

// Every restaurant this person can open, in the sidebar (Nov 2026). A
// restaurant opens out to its locations; the one you are in opens by itself,
// and the ones you open stay open on this computer. The late count is for
// the people who work the checklists, the same rule as Home.
function SidebarRestaurants({ user, hasBrandAccess, hasLocationAccess, getByBrand, pathname, byBrand, worksChecklist }) {
  const [open, setOpen] = useState(() => {
    try { return JSON.parse(localStorage.getItem('sidebarOpenBrands') || '[]'); } catch { return []; }
  });
  const toggle = (id) => {
    const next = open.includes(id) ? open.filter((x) => x !== id) : [...open, id];
    setOpen(next);
    try { localStorage.setItem('sidebarOpenBrands', JSON.stringify(next)); } catch { /* private window */ }
  };
  const mine = brands.filter((b) => hasBrandAccess(user, b.id) && (!b.execOnly || hasBrandAccess(user, b.id)));
  if (!mine.length) return null;
  return (
    <div style={styles.restaurants}>
      <p style={styles.sectionLabel}>Restaurants</p>
      {mine.map((b) => {
        const locs = [
          ...b.locations.filter((l) => l.status === 'active'),
          ...getByBrand(b.id).map((l) => ({ id: l.id, name: l.name })),
        ].filter((l) => hasLocationAccess(user, b.id, l.id));
        const here = pathname === '/brand/' + b.id || pathname.startsWith('/brand/' + b.id + '/');
        const isOpen = here || open.includes(b.id);
        const late = worksChecklist ? byBrand?.[b.id]?.overdue ?? 0 : 0;
        return (
          <div key={b.id}>
            <div style={styles.brandItem}>
              <NavLink to={'/brand/' + b.id} end style={({ isActive }) => ({ ...styles.brandLink, ...(isActive ? styles.brandLinkActive : {}) })}>
                <span style={{ ...styles.brandDot, background: brandColors[b.name] ?? '#A1A1AA' }} />
                <span style={styles.brandLabel}>{b.name}</span>
                {late > 0 ? <span style={styles.lateCount}>{late}</span> : null}
              </NavLink>
              {locs.length > 1 ? (
                <button
                  style={styles.chevBtn}
                  onClick={() => toggle(b.id)}
                  aria-expanded={isOpen}
                  aria-label={(isOpen ? 'Hide ' : 'Show ') + b.name + ' locations'}
                >
                  <span style={{ display: 'inline-block', transition: 'transform 0.2s', transform: isOpen ? 'rotate(90deg)' : 'none' }}>›</span>
                </button>
              ) : null}
            </div>
            {isOpen && locs.length > 1
              ? locs.map((l) => (
                  <NavLink
                    key={l.id}
                    to={'/brand/' + b.id + '/location/' + l.id}
                    style={() => {
                      const at = pathname === '/brand/' + b.id + '/location/' + l.id || pathname.startsWith('/brand/' + b.id + '/location/' + l.id + '/');
                      return { ...styles.locLink, ...(at ? styles.locLinkActive : {}) };
                    }}
                  >
                    {l.name}
                  </NavLink>
                ))
              : null}
          </div>
        );
      })}
    </div>
  );
}

const styles = {
  // The page sits on the colour wash; the sidebar floats on it as glass.
  window: { display: 'flex', height: '100vh', background: 'transparent', padding: 14, gap: 14, boxSizing: 'border-box', position: 'relative', overflow: 'hidden' },
  // A 64px space in the layout; the strip itself floats over it so it can
  // widen over the page without pushing anything.
  railWrap: { position: 'relative', flexShrink: 0, width: 64, zIndex: 60 },
  rail: {
    position: 'absolute', left: 0, top: 0, bottom: 0, width: 64,
    background: 'var(--bg-sidebar)', border: '1px solid var(--glass-edge)', borderRadius: 22, boxShadow: 'var(--shadow-md)',
    display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 4, padding: '0 0 14px', boxSizing: 'border-box', overflow: 'hidden',
    transition: 'width 0.34s cubic-bezier(0.22, 1, 0.36, 1), border-radius 0.34s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.34s ease',
  },
  railOpen: { width: 256, borderRadius: 26, boxShadow: '0 20px 60px rgba(20,24,32,0.30)' },
  // Each line: the icon in a fixed 42px box 10px from the edge (where it
  // sits in the strip), then its name.
  railRow: {
    position: 'relative', display: 'flex', alignItems: 'center', height: 40, margin: '0 10px', borderRadius: 13, flexShrink: 0,
    textDecoration: 'none', color: 'var(--text-secondary)', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap',
    transition: 'background-color 0.22s ease, box-shadow 0.22s ease',
  },
  railIcon: { position: 'relative', width: 42, height: 40, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  railLabel: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', marginLeft: 4, opacity: 0, transform: 'translateX(-6px)', transition: 'opacity 0.16s ease, transform 0.16s ease' },
  railLabelOn: { opacity: 1, transform: 'none', transition: 'opacity 0.24s ease 0.08s, transform 0.3s cubic-bezier(0.22, 1, 0.36, 1) 0.06s' },
  railItemActive: { background: 'var(--surface)', boxShadow: '0 2px 10px rgba(30,40,60,0.08)' },
  railDot: { position: 'absolute', top: 6, right: 6, width: 7, height: 7, borderRadius: 4, background: 'var(--danger)', transition: 'opacity 0.2s ease' },
  railSep: { height: 1, background: 'var(--border)', margin: '10px 19px', flexShrink: 0 },
  railBrands: { display: 'flex', flexDirection: 'column', gap: 2, overflowY: 'auto', overflowX: 'hidden', minHeight: 0 },
  // The full sidebar sliding out over the page from the slim strip.
  scrim: { position: 'fixed', inset: 0, zIndex: 55, background: 'rgba(20, 24, 32, 0.16)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', opacity: 0, pointerEvents: 'none', transition: 'opacity 0.3s ease' },
  scrimOn: { opacity: 1, pointerEvents: 'auto' },
  // dvh, not vh: the phone container has to shrink when the keyboard opens,
  // or the fixed bar strands itself mid-screen.
  narrowWindow: { height: '100dvh', background: 'transparent' },
  // Bottom padding clears the floating bar: its height, its 24px offset,
  // and the home button poking out of the top.
  narrowContent: {
    height: '100dvh',
    overflowX: 'hidden',
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    WebkitOverflowScrolling: 'touch',
    paddingTop: 'env(safe-area-inset-top, 0px)',
    paddingBottom: 'calc(130px + env(safe-area-inset-bottom, 0px))',
  },
  sidebar: {
    width: 256,
    background: 'var(--bg-sidebar)',
    border: '1px solid var(--glass-edge)',
    borderRadius: 26,
    boxShadow: 'var(--shadow-md)',
    display: 'flex',
    flexDirection: 'column',
    flexShrink: 0,
    overflow: 'hidden',
  },
  dragArea: { height: 14, WebkitAppRegion: 'drag' },
  brandRow: { display: 'flex', alignItems: 'center', gap: 10, padding: '6px 20px 18px' },
  badge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    background: 'var(--ink)',
    color: 'var(--ink-text)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 11,
    fontWeight: 800,
    letterSpacing: 0.3,
  },
  brandName: { fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' },
  nav: { flex: 1, padding: '0 12px 12px', display: 'flex', flexDirection: 'column', gap: 2, overflowY: 'auto' },
  navItem: {
    display: 'block',
    padding: '10px 12px',
    borderRadius: 14,
    fontSize: 15,
    fontWeight: 600,
    color: 'var(--text-secondary)',
    textDecoration: 'none',
    transition: 'background-color 0.22s ease, color 0.22s ease, box-shadow 0.22s ease',
  },
  navItemActive: { background: 'var(--surface)', color: 'var(--text-primary)', boxShadow: '0 2px 10px rgba(30,40,60,0.08)' },
  navItemRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  navItemLabel: { display: 'flex', alignItems: 'center', gap: 10 },
  navDot: { width: 8, height: 8, borderRadius: 4, background: 'var(--danger)', flexShrink: 0 },
  restaurants: { marginTop: 18, display: 'flex', flexDirection: 'column', gap: 1 },
  sectionLabel: { fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)', margin: '0 12px 6px' },
  brandItem: { display: 'flex', alignItems: 'center', gap: 2 },
  brandLink: {
    flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 12,
    fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', textDecoration: 'none',
    transition: 'background-color 0.22s ease, box-shadow 0.22s ease',
  },
  brandLinkActive: { background: 'var(--surface)', boxShadow: '0 2px 10px rgba(30,40,60,0.08)' },
  brandDot: { width: 10, height: 10, borderRadius: 5, flexShrink: 0, boxShadow: 'inset 0 0 0 1px rgba(var(--ink-rgb), 0.12)' },
  brandLabel: { flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  lateCount: { fontSize: 11.5, fontWeight: 700, color: 'var(--bad)' },
  chevBtn: { width: 30, height: 30, border: 'none', borderRadius: 999, background: 'none', color: 'var(--text-tertiary)', fontSize: 17, fontWeight: 600, padding: 0, flexShrink: 0 },
  locLink: { display: 'block', padding: '7px 12px 7px 32px', borderRadius: 10, fontSize: 13.5, fontWeight: 500, color: 'var(--text-secondary)', textDecoration: 'none' },
  locLinkActive: { background: 'var(--surface)', color: 'var(--neon)', fontWeight: 700, boxShadow: '0 2px 10px rgba(30,40,60,0.08)' },
  narrowBanner: { padding: '10px 14px 0' },
  profileRow: { display: 'flex', alignItems: 'center', gap: 8 },
  sidebarFooter: { padding: 14, borderTop: '1px solid var(--border)' },
  userRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 9,
    width: '100%',
    textDecoration: 'none',
    padding: '6px 4px',
    borderRadius: 12,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    background: 'linear-gradient(135deg, #8EC5FC, #E0C3FC)',
    color: 'var(--text-primary)',
    fontSize: 13,
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarImage: { width: 34, height: 34, borderRadius: 17, objectFit: 'cover', flexShrink: 0 },
  userName: { fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  userRole: { fontSize: 12, color: 'var(--text-tertiary)' },
  // The page scrolls inside its own area, on the wash.
  // --guide-push: the Hub Guide's room when it's open beside the sidebar.
  content: { flex: 1, overflow: 'auto', background: 'var(--bg-window)', borderRadius: 26, minWidth: 0, marginLeft: 'var(--guide-push, 0px)' },
  guideRow: {
    display: 'flex', alignItems: 'center', gap: 7, width: '100%', padding: '7px 12px 7px 9px', marginTop: 2, borderRadius: 13,
    border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 15, fontWeight: 600, color: 'var(--text-secondary)',
  },
  kbd: { fontSize: 11, fontWeight: 700, color: 'var(--text-tertiary)', border: '1px solid var(--border)', borderRadius: 6, padding: '1px 5px' },
};
