// A light tap you can feel, inside the iPhone app only. On the web it does
// nothing.
import { isApp } from './platform';

let haptics = null;
if (isApp) import('@capacitor/haptics').then((m) => { haptics = m; }).catch(() => {});

export function tapFeel() {
  try {
    if (haptics) haptics.Haptics.impact({ style: haptics.ImpactStyle.Light });
  } catch {
    // Feel is a nicety; never let it break a tap.
  }
}
