import { isApp } from './platform';
import { toast } from '../components/Motion';

// "Works best in Chrome" (Dec 2026): the Hub's liquid glass and a few
// animations only show fully in Chrome. Once per browser session, a second
// or two after signing in, anyone on the web in another browser gets a small
// tip. Never in the iPhone app.
export function isChrome() {
  const brands = navigator.userAgentData?.brands?.map((b) => b.brand) ?? [];
  if (brands.length) return brands.includes('Google Chrome');
  const ua = navigator.userAgent;
  return /Chrome\//.test(ua) && !/Edg\/|OPR\/|Brave/.test(ua);
}

export function chromeTip() {
  if (isApp || isChrome()) return;
  try {
    if (sessionStorage.getItem('hub-chrome-tip')) return;
    sessionStorage.setItem('hub-chrome-tip', '1');
  } catch {
    // Storage blocked: show it anyway, once per page load.
  }
  setTimeout(() => toast('Tip:', 'The Hub looks and works best in Google Chrome.', 5000), 1500);
}
