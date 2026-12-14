// The Operations tiles on every location page. Titles, subtitles, order and
// which locations show each one are editable in the Hub Editor (Dec 2026);
// this is the default. Keys and paths are fixed - each tile is a real page.
export const OPERATIONAL_ITEMS = [
  { key: 'daily-checklists', icon: 'clipboard-outline', title: 'Daily Checklists', subtitle: 'Opening and closing, ticked off each day', path: 'daily-checklists' },
  { key: 'event-requests', icon: 'sparkles-outline', title: 'Event / Promo Requests', subtitle: 'Request and track events & promotions', path: 'event-requests' },
  { key: 'renewals', icon: 'document-text-outline', title: 'License & Lease Renewals', subtitle: 'Expiration dates and renewals', path: 'renewals' },
  { key: 'opening-checklist', icon: 'rocket-outline', title: 'Opening Checklist', subtitle: 'Everything needed before opening day', path: 'opening-checklist' },
  { key: 'operational-poc', icon: 'call-outline', title: 'Operational POC', subtitle: 'Points of contact and set-up info', path: 'operational-poc' },
  { key: 'integrations', icon: 'git-network-outline', title: 'Integrations', subtitle: 'Toast, R365, OpenTable & more', path: 'integrations' },
];
