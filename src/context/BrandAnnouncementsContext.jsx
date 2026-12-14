import React, { createContext, useContext, useEffect, useState } from 'react';
import { collection, onSnapshot, addDoc, doc, deleteDoc, query, where, updateDoc } from 'firebase/firestore';
import { db, auth } from '../firebaseConfig';
import { brands, brandIdForTarget } from '../data/mockData';
import { reactToPost } from '../lib/reactToPost';
import { useAuth } from './AuthContext';

const BrandAnnouncementsContext = createContext(undefined);
const COLLECTION = 'brandPosts';

export function BrandAnnouncementsProvider({ children }) {
  const [raw, setRaw] = useState([]);
  const { user } = useAuth();

  useEffect(() => {
    if (!user) {
      setRaw([]);
      return;
    }
    // targetId is 'all', a restaurant, or a location. Admins and executives
    // read everything. Everyone else reads two ways, because the database can
    // only prove one thing per query: company-wide and restaurant posts by
    // targetId, and location posts by the restaurant they belong to (brandId).
    // Which location within a restaurant is narrowed in the app.
    const seesAll = ['admin', 'executive', 'investor'].includes(user.role);
    const mine = (user.permissions?.brandIds ?? []).slice(0, 29);
    const map = (snapshot) =>
      snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          targetId: data.targetId,
          targetName: data.targetName ?? null,
          brandId: data.brandId ?? null,
          homeOnly: data.homeOnly === true,
          title: data.title ?? null,
          message: data.message,
          authorName: data.authorName,
          authorUid: data.authorUid ?? null,
          timestamp: data.timestamp,
          // Kept at the top of Home until this time; 'forever' until removed.
          pinnedUntil: data.pinnedUntil ?? null,
          likedBy: data.likedBy ?? [],
          comments: data.comments ?? [],
        };
      });
    const onErr = (err) => console.error('[BrandAnnouncements listener] ' + err.code + ': ' + err.message);
    if (seesAll) return onSnapshot(collection(db, COLLECTION), (s) => setRaw(map(s)), onErr);

    let byTarget = [];
    let byBrand = [];
    const merge = () => {
      const seen = new Set();
      setRaw([...byTarget, ...byBrand].filter((p) => (seen.has(p.id) ? false : seen.add(p.id))));
    };
    const u1 = onSnapshot(query(collection(db, COLLECTION), where('targetId', 'in', ['all', ...mine])), (s) => { byTarget = map(s); merge(); }, onErr);
    const u2 = mine.length
      ? onSnapshot(query(collection(db, COLLECTION), where('brandId', 'in', mine)), (s) => { byBrand = map(s); merge(); }, onErr)
      : () => {};
    return () => { u1(); u2(); };
  }, [user]);

  const toShapedComment = (c) => {
    const uid = auth.currentUser?.uid;
    return {
      id: c.id,
      text: c.text,
      authorName: c.authorName,
      timestamp: c.timestamp,
      likes: c.likedBy.length,
      likedByMe: !!uid && c.likedBy.includes(uid),
    };
  };

  const toShaped = (a) => {
    const uid = auth.currentUser?.uid;
    return {
      id: a.id,
      targetId: a.targetId,
      // Home-only posts (2 Nov 2026): on Home and nowhere else, with a title.
      homeOnly: a.homeOnly === true,
      title: a.title ?? null,
      message: a.message,
      authorName: a.authorName,
      authorUid: a.authorUid,
      timestamp: a.timestamp,
      likes: a.likedBy.length,
      likedByMe: !!uid && a.likedBy.includes(uid),
      comments: a.comments.map(toShapedComment),
      targetName: a.targetName,
      brandId: a.brandId,
      pinnedUntil: a.pinnedUntil,
    };
  };

  // pinDays: how long it stays at the top of Home - a number of days, or
  // 'forever' to keep it until someone removes it.
  // opts.homeOnly: a post for everyone's Home only - no restaurant page, no
  // email, not in the morning summary (2 Nov 2026). opts.title heads it.
  const addAnnouncement = async (targetId, message, authorName, targetLabel, pinDays = 7, brandIdOfTarget = null, opts = {}) => {
    // targetName is stored on the document so the push-notification function
    // can name the brand. Brands live in mockData inside the app, so the
    // server has no way to resolve an id like 'taste' on its own.
    const brand = brands.find((b) => b.id === targetId);
    await addDoc(collection(db, COLLECTION), {
      targetId,
      // targetId can be a brand OR a location — a brand-only lookup left
      // targetName null for location posts, so the notification lost the name.
      targetName: targetId === 'all' ? null : targetLabel ?? brand?.name ?? null,
      message,
      authorName,
      authorUid: auth.currentUser?.uid ?? null,
      timestamp: Date.now(),
      // The restaurant it belongs to, so people at that restaurant can read a
      // post aimed at one of its locations. Null for company-wide posts.
      brandId: targetId === 'all' ? null : brand ? brand.id : brandIdOfTarget,
      // null: not on Home - only on its restaurant or location page.
      pinnedUntil: pinDays == null ? null : pinDays === 'forever' ? 'forever' : Date.now() + pinDays * 24 * 60 * 60 * 1000,
      likedBy: [],
      comments: [],
      ...(opts.homeOnly ? { homeOnly: true, title: (opts.title ?? '').trim() || null } : {}),
    });
  };

  const toggleLike = async (id) => {
    await reactToPost('brandPosts', id, 'like');
  };

  // The server stamps who wrote it; authorName is kept in the signature for
  // the screens that pass it.
  const addComment = async (announcementId, text, _authorName) => {
    await reactToPost('brandPosts', announcementId, 'comment', { text });
  };

  const toggleCommentLike = async (announcementId, commentId) => {
    await reactToPost('brandPosts', announcementId, 'commentLike', { commentId });
  };

  // A brand page shows posts aimed at the whole brand, "everywhere" posts,
  // and posts targeted at any specific location under this brand.
  const getByBrand = (brandId, locationIds = []) =>
    raw.filter((a) => a.homeOnly !== true && (a.targetId === brandId || a.targetId === 'all' || locationIds.includes(a.targetId))).map(toShaped);

  const deletePost = async (id) => {
    await deleteDoc(doc(db, COLLECTION, id));
  };

  const deleteComment = async (announcementId, commentId) => {
    await reactToPost('brandPosts', announcementId, 'deleteComment', { commentId });
  };

  return (
    <BrandAnnouncementsContext.Provider
      value={{
        announcements: raw.map(toShaped),
        unpin: (id) => updateDoc(doc(db, COLLECTION, id), { pinnedUntil: null }),
        addAnnouncement,
        toggleLike,
        addComment,
        toggleCommentLike,
        deletePost,
        deleteComment,
        getByBrand,
      }}
    >
      {children}
    </BrandAnnouncementsContext.Provider>
  );
}

export function useBrandAnnouncements() {
  const ctx = useContext(BrandAnnouncementsContext);
  if (!ctx) throw new Error('useBrandAnnouncements must be used within BrandAnnouncementsProvider');
  return ctx;
}
