// The panel dock beside the sidebar (Dec 2026). The Hub Guide and
// Notifications both open there on a computer, and only one at a time: opening
// one closes the other, and the page keeps the room it already made instead of
// sliding back and forth. Whoever holds the dock is in html[data-dock].
//
// Making room: the page takes its narrower width while held still, then slides
// over; giving it back runs the other way. Re-laying out the glass page is the
// slow step, so it happens while nothing else moves.

export const PANEL_W = 400;
export const PUSH = PANEL_W + 14;
const PAGE_MS = 380;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

const root = () => document.documentElement;

export function isPushed() {
  const v = root().style.getPropertyValue('--guide-push').trim();
  return v !== '' && v !== '0px';
}

// Claim the dock. Tells the other panel to close (without giving the room back).
export function claimDock(who) {
  root().setAttribute('data-dock', who);
  window.dispatchEvent(new CustomEvent('hub:dock', { detail: { who } }));
}

export function holdsDock(who) {
  return root().getAttribute('data-dock') === who;
}

export function releaseDock(who) {
  if (holdsDock(who)) root().removeAttribute('data-dock');
}

// Change the page's room, then call `then` once it has settled. Returns a
// cancel function.
export function resizePage(on, then = () => {}, { animate = true } = {}) {
  const content = document.querySelector('[data-hub-content]');
  const before = content?.getBoundingClientRect().left ?? 0;
  root().style.setProperty('--guide-push', on ? PUSH + 'px' : '0px');
  const shift = content ? before - content.getBoundingClientRect().left : 0;
  if (!animate || !content || !shift) { then(); return () => {}; }
  let raf = 0, timer = 0;
  content.style.transform = `translateX(${shift}px)`;
  raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => {
    content.style.transform = '';
    content.animate([{ transform: `translateX(${shift}px)` }, { transform: 'none' }], { duration: PAGE_MS, easing: EASE });
    timer = setTimeout(then, PAGE_MS - 60);
  }); });
  return () => { cancelAnimationFrame(raf); clearTimeout(timer); content.style.transform = ''; };
}

export function dockLeft() {
  const sidebar = document.querySelector('[data-hub-sidebar]');
  return sidebar ? Math.round(sidebar.getBoundingClientRect().right) + 14 : 92;
}
