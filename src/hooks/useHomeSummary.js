import { useMemo } from 'react';
import { assigneesOf, isAssignedTo } from '../data/assignees';
import { brands , hasFeature } from '../data/mockData';
import { useSchedule } from '../context/ScheduleContext';
import { useRenewals } from '../context/RenewalsContext';
import { useOpeningInfo } from '../context/OpeningInfoContext';
import { useCustomLocations } from '../context/CustomLocationsContext';
import { useAuth } from '../context/AuthContext';
import { useOpeningOngoingContacts } from '../context/OpeningOngoingContactsContext';
import { RENEWAL_WARNING_WINDOW_DAYS } from '../data/renewalTypes';
import { useWaitingOnYou } from './useWaitingOnYou';
import { blockersOf, isLate } from '../lib/openingPlan';
import { getTemplateForLocation } from '../data/checklists';
import { atLeast } from '../data/accessMatrix';

// The calendar on the entry's own day, with the entry open. The day is the
// local one: toISOString gave the UTC day, so an evening event linked to the
// next morning.
export const calendarLink = (e) => {
  if (!e.dateTime) return '/calendar';
  const d = new Date(e.dateTime);
  const day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return '/calendar?date=' + day + (e.id ? '&entry=' + encodeURIComponent(e.id) : '');
};

const DAY = 24 * 60 * 60 * 1000;

// Everything Home needs, aggregated across every brand and location.
//
// Every other screen loads one location at a time; Home is the only place
// that asks "what's happening everywhere". Both Schedule and Renewals already
// hold their full collections and filter client-side, so this is a reduce
// over data that's in memory, not a new set of queries.
export function useHomeSummary() {
  const { entries } = useSchedule();
  const { getByLocation: renewalsFor } = useRenewals();
  const { getInfo } = useOpeningInfo();
  const { getByBrand } = useCustomLocations();
  const { user, users, hasBrandAccess, hasLocationAccess } = useAuth();
  const { getByLocation: contactsFor, assignedToMe } = useOpeningOngoingContacts();
  // Decisions, signatures, claims and deadlines waiting on this person.
  const waiting = useWaitingOnYou();

  return useMemo(() => {
    const now = Date.now();

    // Only brands this account can reach. Filtering here rather than at each
    // display site means restricted data never enters the summary at all -
    // everything below derives from this list, so one filter covers the
    // attention items, the per-brand rollup and the opening-soon panel.
    // Admins and executives see everything; a manager sees their own brands.
    const locations = brands.filter((b) => hasBrandAccess(user, b.id)).flatMap((b) => [
      ...b.locations.map((l) => ({ ...l, brandId: b.id, brandName: b.name })),
      ...getByBrand(b.id).map((l) => ({ ...l, brandId: b.id, brandName: b.name })),
    ]);

    const attention = [];
    const byBrand = {};
    // Late opening items nobody is assigned to (2 Nov 2026). Needs you lists
    // only your own work now; admins and the COO, who hand the work out, get
    // one line saying how many have nobody on them instead of every row.
    const handsOutWork = !!user && (user.role === 'admin' || user.job === 'COO');
    const unassignedLate = []; // { loc, count }
    const renewalsAt = {}; // locationId -> { loc, n }, so the tile can open one
    // Renewals land on Needs you only for the people they are emailed to:
    // the COO, and the GM of that location (2 Nov 2026).
    const ownsRenewalsAt = (loc) =>
      !!user && (user.job === 'COO' ||
        (user.job === 'General Manager' && user.role === 'manager') ||
        (user.alsoJob?.job === 'General Manager' && user.alsoJob.locationId === loc.id));
    const openingSoon = [];

    // Brand access picks the restaurants; this narrows to the locations
    // someone actually has within them.
    const visibleLocations = locations.filter((l) => hasLocationAccess(user, l.brandId, l.id));

    visibleLocations.forEach((loc) => {
      const info = getInfo(loc.id);
      // Open restaurants (18 Oct 2026) are not "opening soon".
      const openingDate = info?.operating ? null : (info?.openingDate ?? null);
      const allOpening = entries.filter((e) => e.locationId === loc.id && e.openingItem);

      // Progress bars and counts use every item - whether an opening is on
      // track is a summary, not a task list. The individual rows below are
      // gated instead: listing work someone cannot open is the thing to
      // avoid, not telling them how the restaurant is doing.
      const canSeeChecklistItems = hasFeature(user, 'openingChecklist');
      // Tracked separately: setup is the permit and account work, timeline is
      // the build-out milestones. They progress at different rates and mixing
      // them into one number hides which half is behind.
      const items = allOpening.filter((e) => e.openingItemType === 'setup');
      const timeline = allOpening.filter((e) => e.openingItemType === 'timeline');
      const done = items.filter((i) => i.done).length;
      const timelineDone = timeline.filter((i) => i.done).length;
      // Waiting on another item is not late (19 Oct 2026).
      const tpl = getTemplateForLocation(loc.id);
      const lateHere = (i) => isLate(i, blockersOf(i, items, tpl).length > 0, now);
      const timelineOverdue = timeline.filter(lateHere);

      // The generator clamps its window so nothing is placed in the past, so
      // anything overdue here genuinely slipped rather than being backdated.
      const overdueItems = items.filter(lateHere);

      const b = (byBrand[loc.brandId] ??= { overdue: 0, unassigned: 0, total: 0, done: 0, dueSoon: 0, openingDate: null, locations: 0, open: 0, opening: 0 });
      // The company-wide picture (investor Home, Dec 2026).
      b.locations += 1;
      if (info?.operating) b.open += 1;
      else if (openingDate && openingDate > now) b.opening += 1;
      b.overdue += overdueItems.length + timelineOverdue.length;
      // Of those, the ones nobody is assigned to (2 Nov 2026).
      const nobodyHere = [...overdueItems, ...timelineOverdue].filter((i) => assigneesOf(i).uids.length === 0).length;
      b.unassigned += nobodyHere;
      b.total += items.length;
      b.done += done;
      if (openingDate && openingDate > now) b.openingDate = openingDate;

      // One row per item, not one per location. "7 checklist items overdue"
      // tells you a number and nothing else - you still have to open the
      // location to find out which. The iPhone app has always listed them.
      // Someone else's late item is no longer listed here (2 Nov 2026): it
      // is on that person's Needs you. Late items with nobody on them are
      // counted for the people who assign work.
      if (handsOutWork && canSeeChecklistItems && nobodyHere > 0) unassignedLate.push({ loc, count: nobodyHere });

      // Anything assigned to you, whether or not it is late. Being given a
      // task is itself the signal - waiting for it to go overdue before
      // saying so defeats the point of assigning it.
      //
      // Overdue items are already pushed above, so this skips them rather
      // than listing the same task twice. Late is the more urgent framing.
      (canSeeChecklistItems ? items : [])
        .filter((i) => !i.done && isAssignedTo(i, user?.uid) && !lateHere(i))
        .forEach((item) => {
          attention.push({
            level: 'assigned',
            text: item.title,
            where: `${loc.brandName} · ${loc.name}`,
            to: `/brand/${loc.brandId}/location/${loc.id}/opening-checklist`,
            sort: item.dateTime ?? 0,
          });
        });


      (hasFeature(user, 'renewals') ? renewalsFor(loc.id) ?? [] : []).forEach((r) => {
        if (!r.expirationDate) return;
        const days = Math.round((r.expirationDate - now) / DAY);
        if (days > RENEWAL_WARNING_WINDOW_DAYS) return;
        b.dueSoon += 1;
        (renewalsAt[loc.id] ??= { loc, n: 0 }).n += 1;
        if (!ownsRenewalsAt(loc)) return;
        attention.push({
          level: days < 0 ? 'overdue' : 'soon',
          text: days < 0 ? `${r.type} expired` : `${r.type} expires in ${days} day${days === 1 ? '' : 's'}`,
          where: `${loc.brandName} · ${loc.name}`,
          to: `/brand/${loc.brandId}/location/${loc.id}/renewals`,
          sort: days,
        });
      });

      if (openingDate && openingDate > now) {
        openingSoon.push({
          ...loc,
          openingDate,
          daysOut: Math.round((openingDate - now) / DAY),
          done,
          total: items.length,
          overdue: overdueItems.length,
          unassigned: nobodyHere,
          timelineDone,
          timelineTotal: timeline.length,
          timelineOverdue: timelineOverdue.length,
        });
      }
    });

    attention.sort((a, b2) => a.sort - b2.sort);

    // For managers without the opening checklist, the Operational POC contacts
    // at their locations that nobody has filled in yet. It gives them work
    // they can actually do rather than an empty panel. Appended after the
    // sort, so a contact can never sit above a real deadline, and given its
    // own level so the overdue count ignores it.
    //
    // "Unfilled" is no company and no contact name or number - a row with
    // only Who filled in still needs doing.
    // A contact the COO assigned to this person goes in their own "Tagged for
    // you" list instead (15 Oct 2026); one assigned to someone else is theirs,
    // so it leaves everyone else's to-do list.
    // Read from its own small listener, so it arrives for everyone - not
    // only the managers whose Home loads every contact.
    const pocMine = [];
    {
      const locHere = Object.fromEntries(visibleLocations.map((l) => [l.id, l]));
      for (const c of assignedToMe ?? []) {
        const loc = locHere[c.locationId];
        if (!loc) continue;
        if ((c.vendor ?? '').trim() || (c.contactNameNumber ?? '').trim()) continue;
        if (!isAssignedTo(c, user?.uid)) continue;
        {
          pocMine.push({
            level: 'tagged',
            mine: true,
            text: c.item,
            where: `POC · ${loc.name}`,
            to: `/brand/${loc.brandId}/location/${loc.id}/operational-poc`,
            sort: Infinity,
          });
        }
      }
    }
    if (!hasFeature(user, 'openingChecklist') && hasFeature(user, 'operationalPoc')) {
      const todo = [];
      for (const loc of visibleLocations) {
        for (const c of contactsFor(loc.id) ?? []) {
          if ((c.vendor ?? '').trim() || (c.contactNameNumber ?? '').trim()) continue;
          if (assigneesOf(c).uids.length) continue;
          todo.push({
            level: 'todo',
            text: c.item,
            where: `${c.section} · ${loc.name}`,
            to: `/brand/${loc.brandId}/location/${loc.id}/operational-poc`,
            sort: Infinity,
          });
        }
      }
      if (todo.length > 0) {
        attention.push({ level: 'header', text: 'Contacts to fill in', sort: Infinity });
        attention.push(...todo);
      }
    }

    if (unassignedLate.length > 0) {
      const total = unassignedLate.reduce((n, u) => n + u.count, 0);
      const most = [...unassignedLate].sort((x, y) => y.count - x.count)[0].loc;
      attention.unshift({
        level: 'unassigned',
        mine: true,
        text: `${total} late item${total === 1 ? ' has' : 's have'} nobody assigned`,
        where: unassignedLate.map((u) => u.loc.name).join(' · '),
        to: `/brand/${most.brandId}/location/${most.id}/opening-checklist?show=unassigned`,
        sort: -1,
      });
    }

    const locById = Object.fromEntries(visibleLocations.map((l) => [l.id, l]));

    // Tagged or assigned to this person, and not finished. It leaves when the
    // work is done - not when they have read about it. Reading tells you
    // something exists; it does not do it.
    const isMine = (e) =>
      !!user &&
      ((user.uid && (e.notifyUids ?? []).includes(user.uid)) ||
        (user.job && (e.needs ?? []).includes(user.job)) ||
        // A second job at exactly this location (Cameron: Starkville GM).
        (user.alsoJob?.job && (e.needs ?? []).includes(user.alsoJob.job) && e.locationId === user.alsoJob.locationId) ||
        isAssignedTo(e, user.uid));

    const mine = [];
    if (user) {
      for (const e of entries) {
        if (e.done) continue;
        const loc = locById[e.locationId];
        if (!loc) continue;
        const tagged = isMine(e);
        if (!tagged) continue;

        const overdue = e.openingItem
          ? isLate(e, blockersOf(e, entries.filter((x) => x.locationId === e.locationId && x.openingItem && x.openingItemType === 'setup'), getTemplateForLocation(e.locationId)).length > 0, now)
          : e.dateTime && e.dateTime < now;
        const soon = e.dateTime && e.dateTime - now < 7 * DAY;
        mine.push({
          level: overdue ? 'overdue' : soon ? 'soon' : 'tagged',
          // Marks the row as this person's, whatever its urgency.
          mine: true,
          text: e.title,
          where: isAssignedTo(e, user.uid) ? `Assigned to you · ${loc.name}` : `Tagged · ${loc.name}`,
          to: e.openingItem
            ? `/brand/${loc.brandId}/location/${loc.id}/opening-checklist`
            : calendarLink(e),
          sort: e.dateTime ?? Infinity,
        });
      }
      mine.sort((a, b2) => a.sort - b2.sort);
      mine.push(...pocMine);
      if (mine.length > 0) {
        // Anything in the tagged section, so it is not repeated below.
        const mineText = new Set(mine.map((m) => m.text));
        for (let i = attention.length - 1; i >= 0; i--) {
          if (attention[i].level !== 'header' && mineText.has(attention[i].text)) attention.splice(i, 1);
        }

        const rest = attention.length > 0;
        attention.unshift(
          { level: 'header', text: 'Tagged for you', sort: -Infinity },
          ...mine,
          ...(rest ? [{ level: 'header', text: 'Everything else', sort: -Infinity }] : [])
        );
      }
    }
    // Waiting on you goes first: things only this person (or their job) can
    // move forward, each clearing as soon as it is dealt with.
    if (waiting.length > 0) {
      const rest = attention.length > 0;
      attention.unshift(
        { level: 'header', text: 'Waiting on you', sort: -Infinity },
        ...waiting,
        ...(rest && attention[0]?.level !== 'header' ? [{ level: 'header', text: 'Everything else', sort: -Infinity }] : [])
      );
    }
    const weekEnd = now + 7 * DAY;

    // Everything landing in the next seven days, across every location. The
    // Master Calendar shows the same entries but a month at a time; this is
    // the near horizon, which is what someone actually plans around.
    // locById holds only accessible locations, so requiring an entry to be
    // in it scopes this the same way the tiles are. It was previously used
    // for labelling alone, which let another brand's items through with a
    // blank where.
    // Not "hide This Week from restricted people" - it holds whatever they
    // can reach. Someone without the opening checklist still sees an event on
    // Tuesday; they just do not see a permit task they cannot open.
    const showChecklistItems = hasFeature(user, 'openingChecklist');
    const thisWeekAll = entries.filter(
      (e) =>
        locById[e.locationId] &&
        e.dateTime >= now &&
        e.dateTime <= weekEnd &&
        !e.done &&
        (showChecklistItems || !e.openingItem)
    );
    const thisWeekCount = thisWeekAll.length;

    const thisWeek = thisWeekAll
      .sort((a, b2) => a.dateTime - b2.dateTime)
      .slice(0, 6)
      .map((e) => ({
        id: e.id,
        title: e.title,
        dateTime: e.dateTime,
        mine: isMine(e),
        where: locById[e.locationId]
          ? `${locById[e.locationId].brandName} · ${locById[e.locationId].name}`
          : '',
        // An opening task opens the opening checklist; anything else (an
        // event, a renewal, a calendar entry) opens that day on the calendar
        // with the entry open (14 Oct 2026). Before, every row went to the
        // opening checklist, which a GM cannot open, so the click just landed
        // back on Home.
        to: e.openingItem && showChecklistItems
          ? `/brand/${locById[e.locationId].brandId}/location/${e.locationId}/opening-checklist`
          : calendarLink(e),
      }));

    // Approximated from sign-off timestamps rather than a real activity log —
    // there isn't one yet, and writing activity records on every change is
    // more plumbing than this panel is worth today. Covers the common case:
    // seeing that someone else moved something forward.
    // A test login's sign-offs stay out of everyone's activity feed.
    const ghostUids = new Set((users ?? []).filter((u) => u.isGhost).map((u) => u.uid));
    const recent = entries.filter((e) => !ghostUids.has(e.doneBy) && !ghostUids.has(e.authorUid))
      .filter((e) => locById[e.locationId] && e.done && e.doneAt)
      .sort((a, b2) => b2.doneAt - a.doneAt)
      .slice(0, 4)
      .map((e) => ({
        id: e.id,
        text: `${e.doneBy || 'Someone'} signed off ${e.title}`,
        at: e.doneAt,
        where: locById[e.locationId]?.brandName ?? '',
        // Every row on Home opens something (2 Nov 2026).
        to: e.openingItem && hasFeature(user, 'openingChecklist')
          ? `/brand/${locById[e.locationId].brandId}/location/${e.locationId}/opening-checklist`
          : calendarLink(e),
      }));
    const topRenewals = Object.values(renewalsAt).sort((x, y) => y.n - x.n)[0]?.loc ?? null;

    return {
      // Whether this person works the opening checklists (ticks or edits),
      // rather than only reading them. Overdue numbers on the restaurant
      // tiles and the late pills are for them (2 Nov 2026).
      worksChecklist: !!user && (user.role === 'admin' || atLeast(user, 'openingChecklist', 'tick')),
      attention,
      thisWeek,
      recent,
      byBrand,
      openingSoon: openingSoon.sort((a, b2) => a.openingDate - b2.openingDate),
      counts: {
        // Only for people who can open the checklist. Everything counted here
        // is checklist work, so for anyone else it was a number they could do
        // nothing about - "26 overdue" above a Needs You panel with nothing in it.
        overdue: attention.filter((a) => a.level === 'overdue').length,
        // Late items with nobody on them, for the people who hand out work
        // (null for everyone else, so the tile isn't shown).
        unassigned: handsOutWork ? unassignedLate.reduce((n, u) => n + u.count, 0) : null,
        renewalsTo: topRenewals ? `/brand/${topRenewals.brandId}/location/${topRenewals.id}/renewals` : null,
        unassignedTo: unassignedLate.length ? (() => { const m = [...unassignedLate].sort((x, y) => y.count - x.count)[0].loc; return `/brand/${m.brandId}/location/${m.id}/opening-checklist?show=unassigned`; })() : null,
        // byBrand.dueSoon is incremented only by renewals inside the window,
        // so this has always been a renewal count - it just wasn't named one.
        renewals: Object.values(byBrand).reduce((n, b) => n + b.dueSoon, 0),
        // Counted before thisWeek is sliced to six for display, or a busy
        // week would under-report.
        thisWeek: thisWeekCount,
      },
      // Across every restaurant this person can see: how many are open, how
      // many are on the way, and how many opening items have slipped.
      company: Object.values(byBrand).reduce(
        (t, x) => ({ open: t.open + x.open, opening: t.opening + x.opening, late: t.late + x.overdue }),
        { open: 0, opening: 0, late: 0 },
      ),
    };
    // user is a dependency: without it, someone whose permissions change
    // would keep seeing the old summary until they reloaded the app.
  }, [entries, getByBrand, getInfo, renewalsFor, contactsFor, assignedToMe, users, user, waiting]);
}
