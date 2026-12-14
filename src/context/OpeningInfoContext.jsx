import React, { createContext, useContext, useEffect, useState } from 'react';
import { collection, onSnapshot, doc, setDoc, query, where, getDocs, writeBatch, runTransaction } from 'firebase/firestore';
import { db, auth } from '../firebaseConfig';
import { brandOfLocation } from '../data/brandOfLocation';
import { useAuth } from './AuthContext';
import {
  TIMELINE_BUCKETS,
  computeInitialSetupDates,
  computeRenewalOpeningTaskDates,
  spreadDatesInWindow,
} from '../data/openingChecklistData';
import { getTemplateForLocation } from '../data/checklists';
import { planLocation } from '../lib/openingPlan';
import { renewalTypes, RENEWAL_TYPES_WITH_OPENING_TASK } from '../data/renewalTypes';
import { renewalDocId } from './RenewalsContext';

const OpeningInfoContext = createContext(undefined);
const COLLECTION = 'openingLocationInfo';
const SCHEDULES_COLLECTION = 'schedules';
const RENEWALS_COLLECTION = 'licenseRenewals';

export function OpeningInfoProvider({ children }) {
  const { user } = useAuth();
  const [infoByLocation, setInfoByLocation] = useState({});

  useEffect(() => {
    if (!user) {
      setInfoByLocation({});
      return;
    }
    const seesAll = ['admin', 'executive', 'investor'].includes(user.role);
    const mine = user.permissions?.brandIds ?? [];
    if (!seesAll && mine.length === 0) {
      setInfoByLocation({});
      return;
    }
    const source = seesAll
      ? collection(db, COLLECTION)
      : query(collection(db, COLLECTION), where('brandId', 'in', mine.slice(0, 30)));

    const unsubscribe = onSnapshot(source, (snapshot) => {
      const map = {};
      snapshot.docs.forEach((d) => {
        const data = d.data();
        map[d.id] = {
          locationId: d.id,
          propertyManager: data.propertyManager ?? '',
          propertyManagerContact: data.propertyManagerContact ?? '',
          landlord: data.landlord ?? '',
          landlordContact: data.landlordContact ?? '',
          contractor: data.contractor ?? '',
          contractorContact: data.contractorContact ?? '',
          projectManager: data.projectManager ?? '',
          projectManagerContact: data.projectManagerContact ?? '',
          // The location's street address (15 Oct 2026), beside Project Manager.
          address: data.address ?? '',
          openingDate: data.openingDate ?? null,
          importantNumbers: data.importantNumbers ?? ['', '', '', ''],
          // An admin has checked this location's pre-opening checklist is
          // right for its area (16 Oct 2026): { byName, at } or null.
          checkedForArea: data.checkedForArea ?? null,
          // Marked open by an admin (18 Oct 2026): { openedOn, at, byName } or
          // null. The Opening Checklist is the Operating Checklist from then on.
          operating: data.operating ?? null,
        };
      });
      setInfoByLocation(map);
    },
      (err) => console.error('[OpeningInfo listener] ' + err.code + ': ' + err.message)
    );
    return unsubscribe;
  }, [user]);

  const getInfo = (locationId) =>
    infoByLocation[locationId] ?? {
      locationId,
      propertyManager: '',
      propertyManagerContact: '',
      landlord: '',
      landlordContact: '',
      contractor: '',
      contractorContact: '',
      projectManager: '',
      projectManagerContact: '',
      address: '',
      openingDate: null,
      importantNumbers: ['', '', '', ''],
    };

  // Plain field edits — no auto-population involved.
  const updateInfoField = async (locationId, field, value) => {
    const current = getInfo(locationId);
    await setDoc(
      doc(db, COLLECTION, locationId),
      { ...current, [field]: value, brandId: await brandOfLocation(locationId) },
      { merge: true }
    );
  };

  // The trigger: setting/changing the opening date wipes any previously
  // auto-generated timeline + setup entries for this location and rebuilds
  // them from scratch against the new date — so changing the date later
  // just re-spreads everything instead of leaving stale duplicates behind.
  const setOpeningDate = async (locationId, openingDate) => {
    // Claimed in one step, so a second save arriving within ten seconds - a
    // double click, or two tabs - finds the claim and stops rather than
    // rebuilding alongside the first.
    const claimRef = doc(db, COLLECTION, locationId);
    const claimed = await runTransaction(db, async (tx) => {
      const snap = await tx.get(claimRef);
      const at = snap.exists() ? snap.data().rebuildingAt ?? 0 : 0;
      if (Date.now() - at < 10000) return false;
      tx.set(claimRef, { rebuildingAt: Date.now() }, { merge: true });
      return true;
    });
    if (!claimed) return;

    const current = getInfo(locationId);
    await setDoc(
      doc(db, COLLECTION, locationId),
      { ...current, openingDate, brandId: await brandOfLocation(locationId) },
      { merge: true }
    );

    const existingQuery = query(
      collection(db, SCHEDULES_COLLECTION),
      where('locationId', '==', locationId),
      where('openingItem', '==', true)
    );
    const existingSnap = await getDocs(existingQuery);
    // Existing items, by type and key ('setup:llc', 'timeline:menu'). Nothing
    // is deleted up front. On 5 October 2026 a date change here deleted every
    // item at Heritage, signed off or not, because this list was keyed with
    // the type in front and the "still on the template" check below was not -
    // so nothing ever matched. Items people added themselves (no setupKey)
    // are never touched at all.
    const existingSetupByKey = {};
    existingSnap.docs.forEach((d) => {
      const data = d.data();
      if (data.setupKey) {
        existingSetupByKey[(data.openingItemType ?? 'setup') + ':' + data.setupKey] = { ref: d.ref, data };
      }
    });

    // Also clear out any previously-generated renewal-linked calendar tasks
    // (not the renewal records themselves — those hold real approved
    // dates and must never be wiped, just the calendar entries pointing at
    // them, same as the regular opening-item wipe above).
    const existingRenewalTasksQuery = query(
      collection(db, SCHEDULES_COLLECTION),
      where('locationId', '==', locationId),
      where('renewalItem', '==', true)
    );
    // Kept and moved, not deleted and recreated - they carry sign-offs too.
    const existingRenewalTasksSnap = await getDocs(existingRenewalTasksQuery);
    const existingRenewalTaskByType = {};
    existingRenewalTasksSnap.docs.forEach((d) => {
      const t = d.data().renewalType;
      // Duplicates from older rebuilds: keep the signed-off one if any.
      if (!existingRenewalTaskByType[t] || d.data().done) existingRenewalTaskByType[t] = { ref: d.ref, data: d.data() };
    });

    // Make sure every renewal type has a record for this location —
    // transaction-guarded per type, so this never overwrites a renewal
    // that already has real approved/expiration dates on it.
    await Promise.all(
      renewalTypes.map(async (type) => {
        const ref = doc(db, RENEWALS_COLLECTION, renewalDocId(locationId, type));
        try {
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            if (snap.exists()) return;
            tx.set(ref, { locationId, type, approvedDate: null, expirationDate: null, signedOffBy: null, signedOffAt: null });
          });
        } catch (err) {
          // Someone else's seed attempt won the race — fine, doc exists either way.
        }
      })
    );

    const entryBrandId = await brandOfLocation(locationId);
    const createBatch = writeBatch(db);
    const authorUid = auth.currentUser?.uid ?? null;
    const authorName = user?.name ?? 'Unknown';

    // Already-open locations (a past opening date) don't need the
    // pre-opening prep work anymore — skip generating the 3-month/2-month/
    // opening-month timeline and the Initial Set-Up checklist entirely.
    // Operational POC (a separate, always-on seed) and the renewal-linked
    // tasks below are unaffected either way, since those matter regardless
    // of whether the location already opened.
    const isPastOpening = openingDate < Date.now();

    // Keys the templates still list - same 'type:key' form as above.
    const seenKeys = new Set();

    // Dates from the phased plan (19 Oct 2026, sketch 24): in the order
    // things can really be done, never before tomorrow. Signed off, waiting
    // on a signature, set by hand or already in the works keep their dates.
    const planTemplate = getTemplateForLocation(locationId);
    const vId = {};
    existingSnap.docs.forEach((d) => { const x = d.data(); if (x.setupKey) vId[d.id] = (x.openingItemType ?? 'setup') + ':' + x.setupKey; });
    const virtualOf = (type, key, section) => {
      const ex = existingSetupByKey[type + ':' + key]?.data;
      return {
        ...(ex ?? {}),
        id: type + ':' + key, setupKey: key, openingItemType: type, openingSection: section,
        done: !!ex?.done, dateTime: ex?.dateTime ?? null,
        dependsOnIds: Array.isArray(ex?.dependsOnIds) ? ex.dependsOnIds.map((i) => vId[i]).filter(Boolean) : undefined,
      };
    };
    const planRows = isPastOpening ? [] : planLocation({
      locationId,
      openingDate,
      items: [
        ...TIMELINE_BUCKETS.flatMap((b) => b.items.map((t) => virtualOf('timeline', t.key, b.label))),
        ...planTemplate.items.map((t) => virtualOf('setup', t.key, t.section)),
      ],
    }).rows;
    const planOf = (id) => planRows.find((r) => r.item.id === id);
    const planFields = (id) => {
      const r = planOf(id);
      if (!r || r.keep) return {};
      return { dateTime: r.newDate, attentionFlag: false, lateSince: null, slidWhileWaiting: false, atRisk: !!r.atRisk, planGapDays: r.gapDays ?? 3 };
    };
    if (!isPastOpening) {
      TIMELINE_BUCKETS.forEach((bucket) => {
        const dates = spreadDatesInWindow(openingDate, bucket.windowStartDaysBefore, bucket.windowEndDaysBefore, bucket.items.length);
        bucket.items.forEach((tlItem, i) => {
          const planned = planFields('timeline:' + tlItem.key);
          const label = tlItem.name;
          const existing = existingSetupByKey['timeline:' + tlItem.key];
          seenKeys.add('timeline:' + tlItem.key);
          if (existing) {
            if (existing.data.done) return;
            createBatch.update(existing.ref, { ...planned, openingSection: bucket.label });
            return;
          }
          const ref = doc(collection(db, SCHEDULES_COLLECTION));
          createBatch.set(ref, {
            locationId,
            brandId: entryBrandId,
            title: label,
            dateTime: dates[i],
            ...planned,
            note: '',
            authorName,
            authorUid,
            timestamp: Date.now(),
            openingItem: true,
            openingItemType: 'timeline',
            openingSection: bucket.label,
            openingFields: null,
            setupKey: tlItem.key,
            done: false,
            doneBy: null,
            doneAt: null,
            attentionFlag: false,
          });
        });
      });

      // Requirements differ by city, so the item list comes from this
      // location's template rather than one global list. Everything
      // downstream — depth ordering, date spreading, dependency locking —
      // works the same; it just operates on whichever template applies.
      //
      // Dependency-aware: capstone items (Food Permit, Liquor License,
      // Business License) always land after everything they depend on —
      // see computeInitialSetupDates.
      const template = getTemplateForLocation(locationId);
      const setupDatesByKey = computeInitialSetupDates(openingDate, template);
      template.items.forEach((item) => {
        seenKeys.add('setup:' + item.key);
        const existing = existingSetupByKey['setup:' + item.key];

        if (existing) {
          // Already done: leave it entirely alone. Its date records when the
          // work actually happened, and re-spreading it into a future window
          // would misrepresent history.
          if (existing.data.done) return;
          // Not done yet: move it to its new slot, but keep any fields
          // someone has already filled in.
          createBatch.update(existing.ref, {
            ...planFields('setup:' + item.key),
            openingSection: item.section,
            templateId: template.id,
          });
          return;
        }

        const ref = doc(collection(db, SCHEDULES_COLLECTION));
        createBatch.set(ref, {
          locationId,
          brandId: entryBrandId,
          title: item.name,
          dateTime: setupDatesByKey[item.key],
          ...planFields('setup:' + item.key),
          note: '',
          authorName,
          authorUid,
          timestamp: Date.now(),
          openingItem: true,
          openingItemType: 'setup',
          openingSection: item.section,
          openingFields: { company: '', accountNumber: '', contact: '' },
          setupKey: item.key,
          // Which template produced this, so an old checklist can still be
          // explained after its template changes.
          templateId: template.id,
          done: false,
          doneBy: null,
          doneAt: null,
          attentionFlag: false,
        });
      });

      // Anything on this location that the template no longer lists — a
      // requirement that was removed, or an item from before this location
      // was mapped to the right city. Dropped so the checklist reflects
      // what actually applies rather than accumulating history.
      // Only ever an item nobody has signed off: a signed-off item is a record
      // of work done and is never deleted by a date change.
      Object.entries(existingSetupByKey).forEach(([key, entry]) => {
        if (!seenKeys.has(key) && !entry.data.done) createBatch.delete(entry.ref);
      });
    }

    await createBatch.commit();

    // Renewal-linked tasks (Beer Permit, Liquor License, Food Permit,
    // Building Permit, Business License, Sign Permit) — kept regardless of
    // past/future opening date, since an already-open location still
    // needs these tracked. Separate batch since it references the renewal
    // docs we just ensured exist above. Marking one of these done happens
    // from the Renewals screen when its dates get filled in, not from
    // here — see RenewalsScreen.
    const renewalTaskBatch = writeBatch(db);
    const renewalTaskDates = computeRenewalOpeningTaskDates(openingDate, RENEWAL_TYPES_WITH_OPENING_TASK);
    RENEWAL_TYPES_WITH_OPENING_TASK.forEach((type) => {
      const existing = existingRenewalTaskByType[type];
      if (existing) {
        if (!existing.data.done) renewalTaskBatch.update(existing.ref, { dateTime: renewalTaskDates[type] });
        return;
      }
      const ref = doc(collection(db, SCHEDULES_COLLECTION));
      renewalTaskBatch.set(ref, {
        locationId,
        brandId: entryBrandId,
        title: type,
        dateTime: renewalTaskDates[type],
        note: '',
        authorName,
        authorUid,
        timestamp: Date.now(),
        openingItem: false,
        renewalItem: true,
        renewalType: type,
        done: false,
        doneBy: null,
        doneAt: null,
        attentionFlag: false,
      });
    });
    await renewalTaskBatch.commit();
  };

  // An admin marks the restaurant open (18 Oct 2026). Its Opening Checklist
  // becomes its Operating Checklist - the record of what was set up. A
  // location that never had a checklist (Starkville, Ridgeland, Bluto's were
  // open before the Hub) gets one built from its template: every set-up item
  // as a record with blank details to fill in, not as work to do.
  const markOperating = async (locationId, openedOn) => {
    const brandId = await brandOfLocation(locationId);
    await setDoc(doc(db, COLLECTION, locationId), {
      brandId,
      operating: { openedOn: openedOn ?? Date.now(), at: Date.now(), byName: user?.name ?? '' },
    }, { merge: true });
    const existing = await getDocs(query(
      collection(db, SCHEDULES_COLLECTION),
      where('locationId', '==', locationId),
      where('openingItem', '==', true)
    ));
    if (existing.docs.some((d) => (d.data().openingItemType ?? 'setup') === 'setup')) return;
    const template = getTemplateForLocation(locationId);
    if (!template?.items?.length) return;
    const batch = writeBatch(db);
    template.items.forEach((item) => {
      batch.set(doc(collection(db, SCHEDULES_COLLECTION)), {
        locationId,
        brandId,
        title: item.name,
        // No date: a record, not a task, so it never shows as due or late.
        dateTime: null,
        note: '',
        authorName: user?.name ?? 'Unknown',
        authorUid: auth.currentUser?.uid ?? null,
        timestamp: Date.now(),
        openingItem: true,
        openingItemType: 'setup',
        openingSection: item.section,
        openingFields: { company: '', accountNumber: '', contact: '' },
        setupKey: item.key,
        templateId: template.id,
        recordOnly: true,
        done: true,
        doneBy: null,
        doneAt: null,
        attentionFlag: false,
      });
    });
    await batch.commit();
  };
  // "Back to opening": the checklist is the Opening Checklist again.
  const unmarkOperating = (locationId) => setDoc(doc(db, COLLECTION, locationId), { operating: null }, { merge: true });

  return (
    <OpeningInfoContext.Provider value={{ getInfo, updateInfoField, setOpeningDate, markOperating, unmarkOperating }}>
      {children}
    </OpeningInfoContext.Provider>
  );
}

export function useOpeningInfo() {
  const ctx = useContext(OpeningInfoContext);
  if (!ctx) throw new Error('useOpeningInfo must be used within OpeningInfoProvider');
  return ctx;
}
