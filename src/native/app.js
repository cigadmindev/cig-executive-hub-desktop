// iPhone-app manners (Nov 2026). Everything here runs only inside the
// iPhone app; on the web nothing changes. Loaded once from main.jsx.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isApp } from './platform';
import { firmFeel } from './feel';

// Printing goes through a small native helper (SceneDelegate.swift), which
// lays the document out and opens the iPhone print sheet - from there it
// can also be saved to Files, AirDropped or shared.
export const HubPrint = registerPlugin('HubPrint');

const WEB_ORIGIN = 'https://hub.cigconcepts.com';

async function openInApp(url) {
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url, presentationStyle: 'popover' });
}

// A downloaded file (a report, a signed PDF) goes to the share sheet.
async function shareBlobUrl(href, name) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);
  const blob = await (await fetch(href)).blob();
  const data = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
  const safe = (name || 'hub-file').replace(/[^\w.\- ]+/g, '_');
  const file = await Filesystem.writeFile({ path: safe, data, directory: Directory.Cache });
  await Share.share({ title: safe, files: [file.uri] });
}

export function initApp() {
  if (!isApp) return;

  // Feel (Dec 2026, Round 1): a firmer tap on the buttons that do something -
  // Submit, Approve, Save, + Add - so the phone answers the press. Tabs and
  // rows give their own lighter tap.
  document.addEventListener('click', (e) => {
    const b = e.target?.closest?.('button');
    if (!b || b.disabled) return;
    const st = b.getAttribute('style') || '';
    if (b.hasAttribute('data-primary') || /background: var\(--(ink|neon|danger)\)/.test(st)) firmFeel();
  }, true);
  const root = document.documentElement;
  root.classList.add('is-app');

  // Links that would leave the Hub open in a pop-up browser instead.
  const realOpen = window.open.bind(window);
  window.open = (url, target, features) => {
    if (url && /^https?:/i.test(url)) { openInApp(url); return null; }
    if (!url) {
      // A blank tab the caller fills in once a link is ready.
      return {
        location: { set href(u) { if (u) openInApp(u); }, assign(u) { if (u) openInApp(u); } },
        close() {},
        focus() {},
        document: { write() {}, close() {} },
      };
    }
    return realOpen(url, target, features);
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.hasAttribute('download')) return;
    const href = a.getAttribute('href');
    if (/^https?:/i.test(href)) { e.preventDefault(); openInApp(href); return; }
    // The Hub's own plain pages (privacy, support) live on the website.
    if (/^\/[\w-]+\.html$/i.test(href)) { e.preventDefault(); openInApp(WEB_ORIGIN + href); }
  }, true);

  // Downloads become a share sheet (save to Files, AirDrop, email).
  const realClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function click() {
    if (this.hasAttribute('download') && /^(blob|data):/i.test(this.href)) {
      shareBlobUrl(this.href, this.getAttribute('download')).catch(() => {});
      return;
    }
    return realClick.call(this);
  };

  // No ⌃ ⌄ ✓ bar above the keyboard.
  import('@capacitor/keyboard').then(({ Keyboard }) => Keyboard.setAccessoryBarVisible({ isVisible: false })).catch(() => {});

  // The clock and battery follow light and dark.
  import('@capacitor/status-bar').then(({ StatusBar, Style }) => {
    const sync = () => {
      const dark = root.getAttribute('data-theme') === 'dark';
      StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {});
    };
    sync();
    new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  }).catch(() => {});
}

export const nativePlatform = () => Capacitor.getPlatform();
