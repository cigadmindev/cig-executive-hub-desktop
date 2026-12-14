import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { doc, onSnapshot, setDoc, updateDoc, addDoc, collection, deleteField } from 'firebase/firestore';
import { db } from '../firebaseConfig';
import { useAuth } from './AuthContext';
import { applyRestaurants } from '../data/hubConfig';

// Reads the Hub Editor's notes (data/hubConfig.js) and keeps them live.
// The Hub waits for the first answer (or a cached copy) before drawing, so a
// closed restaurant never flashes up and disappears.
const HubConfigContext = createContext({ version: 0, restaurants: {}, saveField: async () => {}, logChange: async () => {} });
const CACHE = 'hub.config.restaurants';

const read = () => { try { return JSON.parse(localStorage.getItem(CACHE) || 'null'); } catch { return null; } };

export function HubConfigProvider({ children }) {
  const { realUser } = useAuth();
  const cached = read();
  const [restaurants, setRestaurants] = useState(() => { if (cached) applyRestaurants(cached); return cached ?? {}; });
  const [ready, setReady] = useState(!!cached);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    // Never wait more than a moment: with no answer the Hub uses its defaults.
    const t = setTimeout(() => setReady(true), 2500);
    const off = onSnapshot(doc(db, 'hubConfig', 'restaurants'), (snap) => {
      const data = snap.exists() ? snap.data() : {};
      applyRestaurants(data);
      setRestaurants(data);
      try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch { /* private window */ }
      setVersion((v) => v + 1);
      setReady(true);
    }, (err) => { console.error('[hubConfig] ' + err.code + ': ' + err.message); setReady(true); });
    return () => { clearTimeout(t); off(); };
  }, []);

  // Writes one field and its line in History, with what it was before so it
  // can be undone. path is dotted, e.g. 'brands.cajun.showLocked'.
  const logChange = useCallback(async (entry) => {
    await addDoc(collection(db, 'hubHistory'), {
      at: Date.now(), by: realUser?.uid ?? null, byName: realUser?.name ?? '', ...entry,
    });
  }, [realUser]);

  const saveField = useCallback(async (area, path, value, summary, before) => {
    const ref = doc(db, 'hubConfig', area);
    await setDoc(ref, {}, { merge: true });
    await updateDoc(ref, { [path]: value === undefined || value === null ? deleteField() : value });
    await logChange({ area, docPath: 'hubConfig/' + area, path, before: before ?? null, after: value ?? null, summary, undo: true });
  }, [logChange]);

  if (!ready) return <div style={{ minHeight: '100vh' }} />;
  return (
    <HubConfigContext.Provider value={{ version, restaurants, saveField, logChange }}>
      {children}
    </HubConfigContext.Provider>
  );
}

export const useHubConfig = () => useContext(HubConfigContext);
