import React, { createContext, useContext, useEffect, useState } from 'react';
import { collection, onSnapshot, addDoc, deleteDoc, doc, query, where, getDocs, writeBatch, updateDoc, deleteField } from 'firebase/firestore';
import { db, auth } from '../firebaseConfig';
import { useAuth } from './AuthContext';
import { isExecOnlyBrand } from '../data/mockData';

const CustomLocationsContext = createContext(undefined);

export function CustomLocationsProvider({ children }) {
  const { user, hasBrandAccess } = useAuth();
  const [locations, setLocations] = useState([]);

  useEffect(() => {
    if (!user) {
      setLocations([]);
      return;
    }
    const unsubscribe = onSnapshot(collection(db, 'customLocations'), (snapshot) => {
      const list = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          brandId: data.brandId,
          name: data.name,
          createdBy: data.createdBy ?? null,
          timestamp: data.timestamp,
          latitude: data.latitude ?? undefined,
          longitude: data.longitude ?? undefined,
          // Closed in the Hub Editor (Dec 2026): kept, but out of every list.
          closed: data.closed ?? null,
        };
      });
      setLocations(list);
    },
      (err) => console.error('[CustomLocations listener] ' + err.code + ': ' + err.message)
    );
    return unsubscribe;
  }, [user]);

  // An executives-only restaurant's locations (Cajun Depot) are left out of
  // every list for anyone who can't open that restaurant - one place, so no
  // dropdown or picker anywhere in the Hub can show them by accident.
  const getByBrand = (brandId) =>
    isExecOnlyBrand(brandId) && !hasBrandAccess(user, brandId)
      ? []
      : locations.filter((l) => l.brandId === brandId && !l.closed).sort((a, b) => a.timestamp - b.timestamp);

  // The Hub Editor's view: every location added in the Hub, closed ones too.
  const allLocations = [...locations].sort((a, b) => a.timestamp - b.timestamp);
  const updateLocation = async (id, patch) => {
    const out = {};
    for (const [k, v] of Object.entries(patch)) out[k] = v === null || v === undefined ? deleteField() : v;
    await updateDoc(doc(db, 'customLocations', id), out);
  };

  const addLocation = async (brandId, name, latitude, longitude) => {
    await addDoc(collection(db, 'customLocations'), {
      brandId,
      name,
      createdBy: auth.currentUser?.uid ?? null,
      timestamp: Date.now(),
      latitude,
      longitude,
    });
  };

  // Deletes the location itself, plus every piece of data tied to it that
  // would otherwise be orphaned — same cascade as mobile.
  const deleteLocation = async (id) => {
    await deleteDoc(doc(db, 'customLocations', id));
    const collectionsToClean = [
      'categoryPosts',
      'schedules',
      'licenseRenewals',
      'eventRequests',
      'openingOngoingContacts',
      'categoryDriveLinks',
    ];
    for (const collName of collectionsToClean) {
      const snap = await getDocs(query(collection(db, collName), where('locationId', '==', id)));
      if (snap.empty) continue;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    // These two use the location id as their own id, so they are not found by
    // the queries above.
    for (const collName of ['openingLocationInfo', 'openingOngoingContactsSeedMarker']) {
      await deleteDoc(doc(db, collName, id)).catch(() => {});
    }
  };

  return (
    <CustomLocationsContext.Provider value={{ getByBrand, addLocation, deleteLocation, allLocations, updateLocation }}>
      {children}
    </CustomLocationsContext.Provider>
  );
}

export function useCustomLocations() {
  const ctx = useContext(CustomLocationsContext);
  if (!ctx) throw new Error('useCustomLocations must be used within CustomLocationsProvider');
  return ctx;
}
