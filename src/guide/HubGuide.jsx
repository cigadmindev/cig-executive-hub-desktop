import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Orb from './Orb';
import Icon from '../components/Icon';
import { answer, liveMatches, openingLines, docsAnswer } from './brain';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { brands } from '../data/mockData';
import { accessLevel, seesEveryRestaurant } from '../data/accessMatrix';
import { useAuth } from '../context/AuthContext';
import { useSchedule } from '../context/ScheduleContext';
import { useRenewals } from '../context/RenewalsContext';
import { useOpeningInfo } from '../context/OpeningInfoContext';
import { useCustomLocations } from '../context/CustomLocationsContext';
import { useOpeningOngoingContacts } from '../context/OpeningOngoingContactsContext';
import { useAvailability } from '../context/AvailabilityContext';
import { useExpenses } from '../context/ExpensesContext';
import { useCatering } from '../context/CateringContext';
import { useWorkOrders } from '../context/WorkOrdersContext';
import { useHomeSummary, calendarLink } from '../hooks/useHomeSummary';
import { useChat } from '../context/ChatContext';
import { useNotifications } from '../context/NotificationsContext';
import { useEventRequests } from '../context/EventRequestsContext';
import { useAccessRequests } from '../context/AccessRequestsContext';
import { atLeast } from '../data/accessMatrix';
import { useIsNarrow } from '../hooks/useIsNarrow';

// The Hub Guide (Nov 2026): the glowing orb. Since Dec 2026 (Round 1) it
// lives in the sidebar on a computer and in the page header on a phone
// (GuideOrbButton). On a computer the Guide opens as a panel beside the
// sidebar, pushing the page over, and the orb flies into it; on a phone it
// opens as a sheet from the bottom and the orb pops up at its top. Ask it anything
// about the Hub and it answers in plain words, with buttons to the right
// place. It reads only what this person's Hub has already loaded (or loads
// it the same way the page would), so it never shows more than they could
// open. No AI behind it - see brain.js. ⌘K / Ctrl+K opens it.

// Admins and executives first; switch on for everyone once it has settled.
const FOR_EVERYONE = true;

const ICON = { doc: 'document', check: 'clipboard', phone: 'phone', folder: 'folder', page: 'document', person: 'person', cal: 'calendar', pin: 'pin' };

function useGuideContext(pathname) {
  const { user, activeUsers, hasLocationAccess, hasBrandAccess, viewAs } = useAuth();
  const { entries } = useSchedule();
  const { getByLocation: renewalsFor } = useRenewals();
  const { getInfo } = useOpeningInfo();
  const { getByBrand } = useCustomLocations();
  const contacts = useOpeningOngoingContacts();
  const { timeOffRequests } = useAvailability();
  const { receipts, periods, seesAll } = useExpenses();
  const { enquiries } = useCatering();
  const { getMyQueue } = useWorkOrders();
  const summary = useHomeSummary();
  const chat = useChat();
  const notes = useNotifications();
  const { requests: eventRequests } = useEventRequests();
  const { requests: accessRequests } = useAccessRequests();

  const locations = useMemo(
    () =>
      brands
        .filter((b) => hasBrandAccess(user, b.id))
        .flatMap((b) => [
          ...b.locations.filter((l) => l.status === 'active').map((l) => ({ ...l, brandId: b.id, brandName: b.name })),
          ...getByBrand(b.id).map((l) => ({ ...l, brandId: b.id, brandName: b.name, isCustom: true })),
        ])
        .filter((l) => hasLocationAccess(user, l.brandId, l.id)),
    [user, getByBrand, hasBrandAccess, hasLocationAccess]
  );

  const m = pathname.match(/^\/brand\/([^/]+)(?:\/location\/([^/]+))?/);
  const hereLoc = m?.[2] ? locations.find((l) => l.id === m[2]) : null;

  return {
    now: Date.now(),
    user,
    viewAsUid: viewAs?.uid ?? null,
    users: activeUsers ?? [],
    isAdmin: user?.role === 'admin',
    can: (col) => user?.role === 'admin' || !['none', undefined, null].includes(accessLevel(user, col)),
    seesEverything: (u) => seesEveryRestaurant(u),
    hasLocationAccess,
    locations,
    here: { brandId: m?.[1], locationId: m?.[2], loc: hereLoc },
    pathname,
    entries: entries ?? [],
    renewalsFor,
    getInfo,
    contactsFor: (id) => {
      const list = contacts.getByLocation(id);
      return list.length ? list : null;
    },
    watchContacts: contacts.watch,
    pocMine: contacts.assignedToMe ?? [],
    timeOff: timeOffRequests ?? [],
    receipts: receipts ?? [],
    periods: periods ?? [],
    seesAllReceipts: !!seesAll,
    enquiries: enquiries ?? [],
    signQueue: getMyQueue?.() ?? [],
    summary,
    calendarLink,
    unreadMessages: chat.unreadCount ?? 0,
    conversations: chat.conversations ?? [],
    unreadFor: chat.getUnreadCountForConversation,
    notifications: notes.forYou ?? [],
    unreadNotes: notes.unreadCount ?? 0,
    eventRequests: eventRequests ?? [],
    accessRequests: accessRequests ?? [],
    canApproveTimeOff: user?.role === 'admin' || atLeast(user, 'availability', 'approve'),
    canApproveEvents: user?.role === 'admin' || atLeast(user, 'eventRequests', 'approve'),
  };
}

export default function HubGuide() {
  const { user, realUser } = useAuth();
  // While an admin views the Hub as someone, the Guide stays, answering as them.
  const who = realUser ?? user;
  if (!user || !who || (!FOR_EVERYONE && !['admin', 'executive'].includes(who.role))) return null;
  return <GuideInner />;
}

function GuideInner() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isNarrow = useIsNarrow();
  const ctx = useGuideContext(pathname);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  // In the preview only: lets the question-bank test reach the same data.
  if (import.meta.env.DEV) {
    window.__guideCtx = ctx;
    window.__guideSearch = (data) => httpsCallable(getFunctions(undefined, 'us-central1'), 'guideDriveSearch', { timeout: 45000 })(data).then((r) => r.data);
  }

  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([]); // { id, who: 'me'|'hub', text, shown, cards, chips, go }
  const [mood, setMood] = useState('idle');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [focusMatch, setFocusMatch] = useState(-1);
  const memory = useRef({});
  const tried = useRef(new Set());
  const feedRef = useRef(null);
  const inputRef = useRef(null);
  const greeted = useRef(false);

  const matches = useMemo(() => (q.trim().length >= 2 && !busy ? liveMatches(q, ctx) : []), [q, busy, ctx]);

  // On a phone the Guide is opened from the Home header (Nov 2026), and the
  // bottom bar steps aside while it's open.
  useEffect(() => {
    const openIt = () => setOpen(true);
    const toggle = () => setOpen((o) => !o);
    window.addEventListener('hub:guide-open', openIt);
    window.addEventListener('hub:guide-toggle', toggle);
    return () => { window.removeEventListener('hub:guide-open', openIt); window.removeEventListener('hub:guide-toggle', toggle); };
  }, []);

  // Where the panel sits on a computer: right beside the sidebar.
  const [dockLeft, setDockLeft] = useState(92);
  const PANEL_W = 400;
  // The orb's trip between its home (sidebar or header) and the panel.
  const [flight, setFlight] = useState(null); // { from, to, opening, id }
  const [headOrbShown, setHeadOrbShown] = useState(false);
  // On a computer the panel shows a beat after `open`, once the page has made room.
  const [panelShown, setPanelShown] = useState(false);
  const firstRun = useRef(true);
  useEffect(() => {
    const root = document.documentElement;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (isNarrow) root.setAttribute('data-guide-narrow', '');
    else root.removeAttribute('data-guide-narrow');
    const first = firstRun.current;
    firstRun.current = false;

    // On a phone: the sheet slides up and the orb pops up in it (CSS).
    if (isNarrow) {
      if (open) root.setAttribute('data-guide-open', '');
      else root.removeAttribute('data-guide-open');
      if (open) root.setAttribute('data-guide-orb-away', '');
      else root.removeAttribute('data-guide-orb-away');
      setPanelShown(open);
      setHeadOrbShown(open);
      return undefined;
    }

    // On a computer (smoothed Dec 2026, order set by Brenner): the page
    // makes room FIRST - it takes its narrower width while held still, then
    // slides over - and only once it has settled does the panel slide out and
    // the orb fly in. Closing runs backwards: panel and orb first, then the
    // page takes its room back. Re-laying out the glass page is the slow step,
    // so it always happens while nothing else is moving.
    const home = [...document.querySelectorAll('[data-guide-orb]')].find((el) => el.offsetParent !== null);
    const homeRect = home?.getBoundingClientRect();
    const sidebar = document.querySelector('[data-hub-sidebar]');
    const left = sidebar ? Math.round(sidebar.getBoundingClientRect().right) + 14 : 92;
    const content = document.querySelector('[data-hub-content]');
    const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';
    const push = PANEL_W + 14;
    const panelOrb = { x: left + 17, y: 29, s: 40 };
    const homeOrb = homeRect ? { x: homeRect.left, y: homeRect.top, s: homeRect.width } : null;
    const moving = !reduce && !first;
    const PAGE_MS = 380;
    let timer = 0, raf = 0;

    // Change the page's width while holding it where it was, then (two
    // frames later, after the slow paint) let it slide to its new place.
    const resizePage = (on, then) => {
      const before = content?.getBoundingClientRect().left ?? 0;
      root.style.setProperty('--guide-push', on ? push + 'px' : '0px');
      const shift = content ? before - content.getBoundingClientRect().left : 0;
      if (!content || !shift) { then(); return; }
      content.style.transform = `translateX(${shift}px)`;
      raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => {
        content.style.transform = '';
        content.animate([{ transform: `translateX(${shift}px)` }, { transform: 'none' }], { duration: PAGE_MS, easing: ease });
        timer = setTimeout(then, PAGE_MS - 60);
      }); });
    };

    if (open) {
      root.setAttribute('data-guide-open', '');
      root.setAttribute('data-guide-orb-away', '');
      setDockLeft(left);
      if (!moving) {
        root.style.setProperty('--guide-push', push + 'px');
        setPanelShown(true);
        setHeadOrbShown(true);
      } else {
        // The orb stays home until the page has made room.
        root.removeAttribute('data-guide-orb-away');
        resizePage(true, () => {
          root.setAttribute('data-guide-orb-away', '');
          setPanelShown(true);
          if (homeOrb) setFlight({ from: homeOrb, to: panelOrb, opening: true, id: Date.now() });
          else setHeadOrbShown(true);
        });
      }
    } else {
      root.removeAttribute('data-guide-open');
      setPanelShown(false);
      setHeadOrbShown(false);
      if (!moving) {
        root.removeAttribute('data-guide-orb-away');
        root.style.setProperty('--guide-push', '0px');
      } else {
        if (homeOrb) setFlight({ from: panelOrb, to: homeOrb, opening: false, id: Date.now() });
        else root.removeAttribute('data-guide-orb-away');
        timer = setTimeout(() => resizePage(false, () => {}), 420);
      }
    }
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [open, isNarrow]);

  // The trip itself (smoothed Dec 2026): one element drawn where the orb
  // lands, moved and scaled from where it starts with the compositor
  // (transform only, so no layout work per frame) on a soft ease-out. The
  // orb at home vanishes the instant the traveller covers it, and the one
  // in the panel appears the instant it lands, so there's never a double.
  const flyRef = useRef(null);
  useLayoutEffect(() => {
    const el = flyRef.current;
    if (!flight || !el) return undefined;
    const { from, to, opening } = flight;
    const dx = from.x - to.x;
    const dy = from.y - to.y;
    const sc = from.s / to.s;
    const anim = el.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sc})` },
        { transform: 'translate(0px, 0px) scale(1)' },
      ],
      { duration: 520, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
    );
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (opening) setHeadOrbShown(true);
      else document.documentElement.removeAttribute('data-guide-orb-away');
      setFlight(null);
    };
    anim.onfinish = finish;
    return () => { anim.onfinish = null; anim.cancel(); };
  }, [flight]);
  useEffect(() => () => {
    const root = document.documentElement;
    root.removeAttribute('data-guide-open');
    root.removeAttribute('data-guide-orb-away');
    root.style.removeProperty('--guide-push');
  }, []);

  // ⌘K / Ctrl+K, and Escape.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => inputRef.current?.focus(), 560);
    if (!greeted.current) {
      greeted.current = true;
      const g = openingLines(ctxRef.current);
      // After the orb has landed, so the typing doesn't share its frames.
      say({ text: g.text, chips: g.chips }, isNarrow ? 420 : 600);
    }
  }, [open]);

  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Types the answer out word by word, then lets the cards and chips rise in.
  async function say(a, delay = 0) {
    const id = Math.random().toString(36).slice(2);
    if (delay) await sleep(delay);
    setMood(a.mood === 'joke' ? 'joke' : 'talk');
    setMsgs((m) => [...m, { id, who: 'hub', text: a.text, shown: '', cards: [], chips: [], go: null }]);
    const words = String(a.text).split(' ');
    for (let i = 1; i <= words.length; i++) {
      const shown = words.slice(0, i).join(' ');
      setMsgs((m) => m.map((x) => (x.id === id ? { ...x, shown } : x)));
      await sleep(18 + Math.random() * 22);
    }
    setMsgs((m) => m.map((x) => (x.id === id ? { ...x, cards: a.cards ?? [], chips: a.chips ?? [], go: a.go ?? null } : x)));
    setTimeout(() => setMood('idle'), 500);
  }

  async function ask(text, extraMemory) {
    if (busy || !String(text).trim()) return;
    // A few chips are really buttons.
    const last = [...msgs].reverse().find((m) => m.who === 'hub');
    if (/^show all|^see all|^take me there|^open /i.test(text) && last?.go) return go(last.go.to);
    if (/^ask brenner in support$/i.test(text)) return go('/support');
    if (/^message /i.test(text)) return go('/messages');
    setBusy(true);
    setQ('');
    setFocusMatch(-1);
    setMsgs((m) => [...m, { id: Math.random().toString(36).slice(2), who: 'me', text }]);
    setMood('think');
    if (extraMemory) memory.current = { ...memory.current, ...extraMemory };
    await sleep(520 + Math.random() * 260);
    let a = answer(text, ctxRef.current, memory.current);
    // A location's contacts load only when asked for, the same way their page loads them.
    if (a.load) {
      const key = a.load.locationId;
      if (!tried.current.has(key)) {
        tried.current.add(key);
        ctxRef.current.watchContacts(a.load.brandId, a.load.locationId);
        for (let i = 0; i < 20 && !ctxRef.current.contactsFor(key); i++) await sleep(150);
        a = answer(text, ctxRef.current, memory.current);
        // Put back the contacts page that's open, if there is one.
        const h = ctxRef.current.here;
        if (h?.locationId && /operational-poc/.test(pathname) && h.locationId !== key) ctxRef.current.watchContacts(h.brandId, h.locationId);
      }
      if (a.load) a = { text: "I couldn't load that location's contacts just now. Here's their page.", go: { to: `/brand/${a.load.brandId}/location/${a.load.locationId}/operational-poc`, label: 'Contacts' } };
    }
    // Documents: the server searches the shared Drive and keeps only files
    // this person may open.
    if (a.search) {
      try {
        const fns = getFunctions(undefined, 'us-central1');
        const viewAs = ctxRef.current.viewAsUid;
        const call = () => httpsCallable(fns, 'guideDriveSearch', { timeout: 45000 })({ ...a.search, ...(viewAs ? { asUid: viewAs } : {}) });
        // One quiet retry: the first search after a quiet spell can stumble while the server wakes.
        const res = await call().catch(() => new Promise((r) => setTimeout(r, 800)).then(call));
        a = { ...docsAnswer(res.data, a.meta, ctxRef.current), memory: a.memory };
      } catch (err) {
        console.error('[Hub Guide] Drive search', err);
        a = { text: "I couldn't reach Google Drive just now. Try again in a minute, or open the folders yourself.", memory: a.memory };
      }
    }
    memory.current = a.memory ?? memory.current;
    await say(a);
    setBusy(false);
  }

  function go(to) {
    if (/^https?:/.test(to)) window.open(to, '_blank', 'noopener');
    else navigate(to);
    if (isNarrow) setOpen(false);
  }

  const onCard = (c) => {
    if (c.href) return go(c.href);
    if (c.to) go(c.to);
  };

  const copy = async (e, text, idx) => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(text); } catch { /* not allowed */ }
    e.currentTarget.textContent = 'Copied';
  };

  return (
    <>
      {open && isNarrow ? <div style={s.scrim} onClick={() => setOpen(false)} aria-hidden="true" /> : null}
      {flight ? (
        <div key={flight.id} ref={flyRef} aria-hidden="true" style={{ ...s.flyer, left: flight.to.x, top: flight.to.y, width: flight.to.s, height: flight.to.s }}>
          <Orb mood="listen" size={flight.to.s} />
        </div>
      ) : null}

      <section
        style={{ ...s.panel, ...(isNarrow ? s.panelNarrow : { left: dockLeft, width: PANEL_W }), ...((isNarrow ? open : panelShown) ? s.panelOpen : isNarrow ? s.sheetShut : s.panelShut) }}
        aria-label="Hub Guide"
        data-guide-panel=""
        data-sheet={isNarrow ? '' : undefined}
        aria-hidden={open ? undefined : true}
      >
        {isNarrow ? (
          <button style={s.grabber} onClick={() => setOpen(false)} aria-label="Close the Guide"><span style={s.grabberBar} /></button>
        ) : null}
        <div style={isNarrow ? s.headNarrow : s.head}>
          <span className={isNarrow && open ? 'hub-guide-pop' : undefined} style={{ display: 'flex', borderRadius: '50%', opacity: headOrbShown || (isNarrow && open) ? 1 : 0 }}>
            <Orb mood={mood} size={isNarrow ? 64 : 40} />
          </span>
          <div style={{ minWidth: 0, textAlign: isNarrow ? 'center' : undefined }}>
            <div style={s.title}>Hub Guide</div>
            <div style={s.sub}>Knows everything you can see in the Hub</div>
          </div>
          <button style={isNarrow ? { ...s.close, position: 'absolute', right: 14, top: 6 } : s.close} onClick={() => setOpen(false)} aria-label="Close">
            <Icon name="close" size={15} />
          </button>
        </div>

        <div ref={feedRef} style={s.feed}>
          {msgs.map((m) =>
            m.who === 'me' ? (
              <div key={m.id} style={s.me} data-guide-rise="">{m.text}</div>
            ) : (
              <div key={m.id} style={s.hub} data-guide-rise="">
                <div style={s.hubText}>{m.shown}</div>
                {m.cards?.length ? (
                  <div style={s.cards}>
                    {m.cards.map((c, i) => (
                      <div key={i} role="button" tabIndex={0} style={{ ...s.card, animationDelay: i * 80 + 'ms' }} data-guide-rise="" data-row="" onClick={() => onCard(c)} onKeyDown={(e) => { if (e.key === 'Enter') onCard(c); }}>
                        <span style={s.cardIcon}><Icon name={ICON[c.icon] ?? 'document'} size={16} /></span>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={s.cardTitle}>{c.title}</span>
                          {c.sub ? <span style={s.cardSub}>{c.sub}</span> : null}
                        </span>
                        {c.tag ? <span style={{ ...s.tag, ...(TONES[c.tag[1]] ?? TONES.grey) }}>{c.tag[0]}</span> : null}
                        {c.whyId ? (
                          <button style={s.mini} onClick={(e) => { e.stopPropagation(); ask(`Why does ${c.title} matter?`, { lastItemId: c.whyId }); }}>Why?</button>
                        ) : null}
                        {c.copy ? <button style={s.mini} onClick={(e) => copy(e, c.copy)}>Copy</button> : <span style={s.chev}>›</span>}
                      </div>
                    ))}
                  </div>
                ) : null}
                {m.go ? (
                  <button style={s.goBtn} onClick={() => go(m.go.to)} data-guide-rise="">{m.go.label} ›</button>
                ) : null}
                {m.chips?.length ? (
                  <div style={s.chips}>
                    {m.chips.map((c, i) => (
                      <button key={c} style={{ ...s.chip, animationDelay: i * 60 + 'ms' }} data-guide-rise="" onClick={() => ask(c)}>{c}</button>
                    ))}
                  </div>
                ) : null}
              </div>
            )
          )}
          {busy && mood === 'think' ? (
            <div style={s.dots} data-guide-rise=""><i style={s.dot} /><i style={{ ...s.dot, animationDelay: '.15s' }} /><i style={{ ...s.dot, animationDelay: '.3s' }} /></div>
          ) : null}
        </div>

        <div style={s.foot}>
          {matches.length ? (
            <div style={s.live}>
              <div style={s.liveHead}>Matches</div>
              {matches.map((c, i) => (
                <div key={i} role="button" tabIndex={-1} style={{ ...s.liveRow, ...(focusMatch === i ? s.liveRowOn : {}) }} onMouseDown={(e) => { e.preventDefault(); setQ(''); onCard(c); }}>
                  <span style={{ ...s.cardIcon, width: 24, height: 24, borderRadius: 7 }}><Icon name={ICON[c.icon] ?? 'document'} size={13} /></span>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
                  <span style={s.liveSub}>{c.sub}</span>
                </div>
              ))}
            </div>
          ) : null}
          <form
            style={s.inRow}
            onSubmit={(e) => {
              e.preventDefault();
              if (focusMatch >= 0 && matches[focusMatch]) { setQ(''); onCard(matches[focusMatch]); return; }
              ask(q);
            }}
          >
            <input
              ref={inputRef}
              id="hub-guide-input"
              style={s.input}
              value={q}
              placeholder="Ask anything about the Hub…"
              autoComplete="off"
              onChange={(e) => { setQ(e.target.value); setFocusMatch(-1); if (!busy) setMood('listen'); }}
              onBlur={() => !busy && setMood('idle')}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' && matches.length) { e.preventDefault(); setFocusMatch((i) => Math.min(matches.length - 1, i + 1)); }
                if (e.key === 'ArrowUp' && matches.length) { e.preventDefault(); setFocusMatch((i) => Math.max(-1, i - 1)); }
              }}
              aria-label="Ask the Hub"
            />
            <button style={s.send} aria-label="Ask" disabled={busy || !q.trim()}>↑</button>
          </form>
          <div style={s.hint}>Only shows what you're allowed to see{isNarrow ? '' : ' · esc to close'}</div>
        </div>
      </section>
    </>
  );
}

const TONES = {
  red: { background: 'var(--red-bg)', color: 'var(--red-fg)' },
  amber: { background: 'var(--amber-bg)', color: 'var(--amber-fg)' },
  green: { background: 'var(--green-bg)', color: 'var(--green-fg)' },
  grey: { background: 'rgba(var(--ink-rgb), 0.06)', color: 'var(--text-secondary)' },
};

const s = {
  scrim: { position: 'fixed', inset: 0, zIndex: 280, background: 'rgba(20,24,32,0.12)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', animation: 'hubFade 0.25s ease' },
  // The orb on its way between its home and the panel (Dec 2026).
  flyer: {
    position: 'fixed', zIndex: 400, borderRadius: '50%', overflow: 'hidden', pointerEvents: 'none', transformOrigin: '0 0', willChange: 'transform',
    display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 12px rgba(20, 26, 30, 0.22), inset 0 0 0 1px rgba(255, 255, 255, 0.35)',
  },
  // On a computer: docked beside the sidebar, the page pushed over to make room.
  panel: {
    position: 'fixed', bottom: 14, top: 14, maxWidth: 'calc(100vw - 120px)', zIndex: 290,
    display: 'flex', flexDirection: 'column', borderRadius: 26, background: 'var(--bg-sidebar)', border: '1px solid var(--glass-edge)',
    transformOrigin: 'left center', transition: 'transform 0.5s cubic-bezier(0.2,0.9,0.2,1), opacity 0.25s ease',
  },
  // On a phone: a sheet that slides up from the bottom edge (Nov 2026).
  panelNarrow: { left: 0, right: 0, width: 'auto', maxWidth: 'none', top: 'calc(70px + env(safe-area-inset-top, 0px))', bottom: 0, borderRadius: '30px 30px 0 0', paddingBottom: 'env(safe-area-inset-bottom, 0px)', transition: 'transform 0.5s cubic-bezier(0.2,0.9,0.2,1), opacity 0.2s ease' },
  sheetShut: { transform: 'translateY(105%)', opacity: 1, pointerEvents: 'none' },
  grabber: { alignSelf: 'center', width: 64, height: 22, border: 0, background: 'none', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 },
  grabberBar: { width: 40, height: 5, borderRadius: 3, background: 'var(--text-quaternary)' },
  panelOpen: { transform: 'none', opacity: 1, pointerEvents: 'auto' },
  panelShut: { transform: 'translateX(-28px)', opacity: 0, pointerEvents: 'none' },
  head: { display: 'flex', alignItems: 'center', gap: 12, padding: '14px 14px 12px 16px', borderBottom: '1px solid var(--border)' },
  // On a phone the orb sits centred at the top of the sheet, big.
  headNarrow: { position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '0 14px 12px', borderBottom: '1px solid var(--border)' },
  title: { fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' },
  sub: { fontSize: 12, color: 'var(--text-tertiary)' },
  close: { marginLeft: 'auto', width: 34, height: 34, borderRadius: 17, border: '1px solid var(--border)', background: 'rgba(var(--paper-rgb), 0.4)', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 },
  feed: { flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12, scrollBehavior: 'smooth' },
  me: { alignSelf: 'flex-end', maxWidth: '86%', background: 'color-mix(in srgb, var(--neon) 30%, var(--surface))', color: 'var(--text-primary)', padding: '9px 13px', borderRadius: '16px 16px 4px 16px', fontSize: 14, lineHeight: 1.45 },
  hub: { alignSelf: 'stretch', display: 'flex', flexDirection: 'column', gap: 10 },
  hubText: { fontSize: 14, lineHeight: 1.5, color: 'var(--text-primary)', maxWidth: '94%', minHeight: 20 },
  cards: { display: 'flex', flexDirection: 'column', gap: 7 },
  card: { display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--border)', cursor: 'pointer', textAlign: 'left' },
  cardIcon: { width: 30, height: 30, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in srgb, var(--neon) 14%, transparent)', color: 'var(--neon)', flexShrink: 0 },
  cardTitle: { display: 'block', fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  cardSub: { display: 'block', fontSize: 12, color: 'var(--text-tertiary)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tag: { fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, whiteSpace: 'nowrap', flexShrink: 0, textTransform: 'capitalize' },
  mini: { border: '1px solid var(--border)', background: 'rgba(var(--paper-rgb), 0.5)', color: 'var(--text-secondary)', borderRadius: 999, fontSize: 11.5, fontWeight: 600, padding: '4px 9px', cursor: 'pointer', flexShrink: 0 },
  chev: { color: 'var(--text-quaternary)', fontSize: 16, flexShrink: 0 },
  goBtn: { alignSelf: 'flex-start', border: 'none', background: 'var(--ink)', color: 'var(--ink-text)', borderRadius: 999, padding: '7px 13px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' },
  chips: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  chip: { border: '1px solid var(--border)', background: 'rgba(var(--paper-rgb), 0.45)', color: 'var(--text-primary)', borderRadius: 999, padding: '7px 11px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', textAlign: 'left' },
  dots: { display: 'inline-flex', gap: 4, padding: '10px 12px', borderRadius: 14, background: 'rgba(var(--paper-rgb), 0.45)', border: '1px solid var(--border)', alignSelf: 'flex-start' },
  dot: { width: 6, height: 6, borderRadius: 3, background: 'var(--text-tertiary)', animation: 'hubGuideDot 1s infinite' },
  foot: { padding: 12, borderTop: '1px solid var(--border)', position: 'relative' },
  live: { position: 'absolute', left: 12, right: 12, bottom: 'calc(100% - 4px)', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 16, padding: 6, boxShadow: '0 14px 34px rgba(20,24,32,0.16)', display: 'flex', flexDirection: 'column', gap: 2, zIndex: 2 },
  liveHead: { fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', padding: '6px 8px 2px' },
  liveRow: { display: 'flex', alignItems: 'center', gap: 8, padding: '7px 8px', borderRadius: 10, fontSize: 13, cursor: 'pointer', color: 'var(--text-primary)' },
  liveRowOn: { background: 'color-mix(in srgb, var(--neon) 14%, transparent)' },
  liveSub: { color: 'var(--text-tertiary)', fontSize: 12, marginLeft: 'auto', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '45%' },
  inRow: { display: 'flex', gap: 8, alignItems: 'center', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 999, padding: '5px 5px 5px 14px' },
  input: { flex: 1, minWidth: 0, border: 0, background: 'transparent', color: 'var(--text-primary)', fontSize: 14, outline: 'none', boxShadow: 'none', height: 30 },
  send: { width: 34, height: 34, borderRadius: 17, border: 0, background: 'var(--ink)', color: 'var(--ink-text)', fontSize: 16, cursor: 'pointer', flexShrink: 0 },
  hint: { fontSize: 11.5, color: 'var(--text-tertiary)', textAlign: 'center', marginTop: 8 },
};
