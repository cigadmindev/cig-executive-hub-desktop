// Tells the Hub whether it is running inside the iPhone app (Capacitor) or in
// a normal browser. Capacitor puts window.Capacitor on the page before any of
// our code runs, so this is safe to read at import time.
export const isApp =
  typeof window !== 'undefined' && !!window.Capacitor?.isNativePlatform?.();
