// firebase/firestore, with every write checked against the read-only switch.
export * from '@firebase/firestore';
import * as F from '@firebase/firestore';
import { assertWritable } from './state';

export const setDoc = (...a) => { assertWritable(); return F.setDoc(...a); };
export const updateDoc = (...a) => { assertWritable(); return F.updateDoc(...a); };
export const addDoc = (...a) => { assertWritable(); return F.addDoc(...a); };
export const deleteDoc = (...a) => { assertWritable(); return F.deleteDoc(...a); };
export const runTransaction = (...a) => { assertWritable(); return F.runTransaction(...a); };
export const writeBatch = (...a) => {
  const batch = F.writeBatch(...a);
  const commit = batch.commit.bind(batch);
  batch.commit = () => { assertWritable(); return commit(); };
  return batch;
};

// Writes about the signed-in person's own visit only (notifications read,
// last active, what they have seen). Allowed for investors; still refused
// while an admin is viewing as someone else.
export const ownUpdateDoc = (...a) => { assertWritable({ own: true }); return F.updateDoc(...a); };
export const ownSetDoc = (...a) => { assertWritable({ own: true }); return F.setDoc(...a); };
export const ownWriteBatch = (...a) => {
  const batch = F.writeBatch(...a);
  const commit = batch.commit.bind(batch);
  batch.commit = () => { assertWritable({ own: true }); return commit(); };
  return batch;
};
