import { initializeApp } from 'firebase/app';
import {
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut as fbSignOut,
  signInWithCredential,
  signInWithPopup,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  type Auth,
} from 'firebase/auth';
import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
  doc,
  collection,
  getDoc,
  setDoc,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  increment,
  arrayUnion,
  query,
  orderBy,
  limit,
  Timestamp,
  type Firestore,
  type DocumentSnapshot,
  type DocumentReference,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import { firebaseConfig, googleWebClientId } from '../firebase-config';
import {
  makeInviteCode,
  normaliseUsername,
  type Backend,
  type Item,
  type SessionUser,
  type TaskList,
  type Activity,
  type ActivityType,
  type Ctx,
  type ListRef,
  type Reminder,
} from './types';

const EMAIL_DOMAIN = 'users.share-task-planner.app';

interface GoogleSignInPlugin {
  signIn(opts: { webClientId: string }): Promise<{ idToken: string }>;
}
const NativeGoogle = registerPlugin<GoogleSignInPlugin>('GoogleSignIn');
const toMs = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : typeof v === 'number' ? v : Date.now());

export function createFirebaseBackend(useEmulator: boolean): Backend {
  const cfg = useEmulator
    ? { apiKey: 'demo-key', authDomain: 'demo-planner.firebaseapp.com', projectId: 'demo-planner', appId: 'demo' }
    : firebaseConfig;
  const app = initializeApp(cfg);
  // initializeAuth (not getAuth) avoids the popup/redirect iframe that hangs inside Android WebViews.
  const auth: Auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  const db: Firestore = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    ...(useEmulator ? { experimentalForceLongPolling: true } : {}),
  });
  if (useEmulator) {
    const host = (import.meta.env.VITE_EMULATOR_HOST as string) || location.hostname || '127.0.0.1';
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, 8080);
  }

  let creatingProfile = false;
  const emailFor = (u: string) => `${normaliseUsername(u)}@${EMAIL_DOMAIN}`;
  const listsCol = (spaceId: string) => collection(db, 'spaces', spaceId, 'lists');
  const listDoc = (spaceId: string, listId: string) => doc(db, 'spaces', spaceId, 'lists', listId);
  const itemsCol = (spaceId: string, listId: string) => collection(db, 'spaces', spaceId, 'lists', listId, 'items');
  const touch = (user: SessionUser) => ({ updatedAt: serverTimestamp(), updatedBy: user.username });
  /**
   * onSnapshot that keeps retrying after an error. A listener can be refused if it starts a moment
   * before the write that grants access (creating/joining a space) reaches the server, and
   * Firestore never retries a failed listener by itself.
   */
  function listen<T>(target: DocumentReference | Query, next: (snap: T) => void, includeMetadataChanges = false): () => void {
    let unsub: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let delay = 500;
    const start = () => {
      unsub = onSnapshot(target as never, { includeMetadataChanges } as never,
        (snap: unknown) => { delay = 500; next(snap as T); },
        () => { if (!stopped) { timer = setTimeout(start, delay); delay = Math.min(delay * 2, 15000); } });
    };
    start();
    return () => { stopped = true; clearTimeout(timer); unsub?.(); };
  }

  /** Claims usernames/{name} (create-only, so first come first served) and writes the profile. */
  async function reserveUsername(uid: string, name: string) {
    const b = writeBatch(db);
    b.set(doc(db, 'usernames', name), { uid });
    b.set(doc(db, 'users', uid), { username: name, spaceId: null, createdAt: serverTimestamp() });
    try {
      await b.commit();
    } catch (e) {
      const taken = await getDoc(doc(db, 'usernames', name)).then((d) => d.exists() && d.data().uid !== uid).catch(() => false);
      throw taken ? new Error('USERNAME_TAKEN') : e;
    }
  }

  /** Accounts made before usernames were reserved: claim theirs so nobody else can take it. */
  let legacyChecked = '';
  function claimLegacyUsername(uid: string, name: string) {
    if (legacyChecked === uid || !name) return;
    legacyChecked = uid;
    getDoc(doc(db, 'usernames', name))
      .then((d) => { if (!d.exists()) return setDoc(doc(db, 'usernames', name), { uid }); })
      .catch(() => {});
  }

  // Writes are fire-and-forget so the UI stays instant offline. `pending` counts writes the server
  // hasn't confirmed yet (drives the Live / Syncing / Offline pill); failures surface as a toast.
  let pending = 0;
  const syncListeners = new Set<() => void>();
  const emitSync = () => syncListeners.forEach((l) => l());
  const commit = (b: ReturnType<typeof writeBatch>) => {
    pending++; emitSync();
    b.commit()
      .catch((e) => window.dispatchEvent(new CustomEvent('backend-error', { detail: e })))
      .finally(() => { pending--; emitSync(); });
  };
  /** Activity + reminder docs: a separate batch whose failure is ignored, so the core list
   *  features keep working even before the Firestore rules that allow them are published. */
  const sideCommit = (fill: (b: ReturnType<typeof writeBatch>) => void) => {
    const b = writeBatch(db);
    fill(b);
    b.commit().catch((e) => console.warn('activity/reminder write failed', e));
  };
  const log = (c: Ctx, list: ListRef, type: ActivityType, text = '') => sideCommit((b) =>
    b.set(doc(collection(db, 'spaces', c.spaceId, 'activity')),
      { type, by: c.user.username, at: serverTimestamp(), listId: list.id, listName: list.name, text: text.slice(0, 200) }));
  const listReminderId = (listId: string) => `list:${listId}`;
  const reminderDoc = (spaceId: string, itemId: string) => doc(db, 'spaces', spaceId, 'reminders', itemId);
  const ts = (ms: number | null) => (ms == null ? null : Timestamp.fromMillis(ms));
  const itemData = (i: Item) => ({
    text: i.text, done: i.done, doneBy: i.doneBy, doneAt: ts(i.doneAt), createdBy: i.createdBy,
    createdAt: ts(i.createdAt), order: i.order, remindAt: ts(i.remindAt),
  });
  const toItem = (id: string, x: Record<string, unknown>): Item => ({
    id, text: x.text as string, done: !!x.done, doneBy: (x.doneBy as string) ?? null, doneAt: x.doneAt ? toMs(x.doneAt) : null,
    createdBy: x.createdBy as string, createdAt: toMs(x.createdAt), order: (x.order as number) ?? 0,
    remindAt: x.remindAt ? toMs(x.remindAt) : null,
  });

  function restoreReminders(c: Ctx, list: ListRef, items: Item[]) {
    const future = items.filter((i) => i.remindAt && i.remindAt > Date.now() && !i.done);
    if (future.length) sideCommit((sb) => future.forEach((i) => sb.set(reminderDoc(c.spaceId, i.id),
      { listId: list.id, listName: list.name, text: i.text, at: Timestamp.fromMillis(i.remindAt!), by: c.user.username })));
  }

  return {
    kind: useEmulator ? 'emulator' : 'firebase',

    onAuth(cb) {
      return onAuthStateChanged(auth, (u) => {
        if (!u) return cb(null);
        cb({ uid: u.uid, username: '' }); // the username comes from the profile
      });
    },

    async signUp(username, password) {
      const name = normaliseUsername(username);
      creatingProfile = true;
      try {
        const cred = await createUserWithEmailAndPassword(auth, emailFor(name), password);
        try {
          await reserveUsername(cred.user.uid, name);
        } catch (e) {
          await cred.user.delete().catch(() => {}); // don't leave an account without a profile
          throw e;
        }
      } finally {
        creatingProfile = false;
      }
    },

    async signIn(username, password) {
      await signInWithEmailAndPassword(auth, emailFor(username), password);
    },

    async signInWithGoogle() {
      if (useEmulator) {
        // The Auth emulator accepts an unsigned JSON "ID token"; tests set window.__fakeGoogleAccount.
        const acct = (window as unknown as { __fakeGoogleAccount?: { sub: string; email: string } }).__fakeGoogleAccount
          ?? { sub: 'google-demo', email: 'demo@example.com' };
        await signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ ...acct, email_verified: true })));
      } else if (Capacitor.isNativePlatform()) {
        const picker = NativeGoogle.signIn({ webClientId: googleWebClientId });
        const timeout = new Promise<never>((_, rej) => setTimeout(() => rej({ code: 'TIMEOUT', message: 'no answer from Google after 90s' }), 90_000));
        let idToken: string;
        try {
          ({ idToken } = await Promise.race([picker, timeout]));
        } catch (e) {
          const err = e as { code?: string; message?: string };
          throw new Error(`GOOGLE_${err.code ?? 'ERROR'} ${err.message ?? ''}`);
        }
        try {
          await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
        } catch (e) {
          const err = e as { code?: string; message?: string };
          throw new Error(`FIREBASE_GOOGLE ${err.code ?? ''} ${err.message ?? ''}`);
        }
      } else {
        await signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
      }
    },

    async chooseUsername(uid, username) {
      await reserveUsername(uid, normaliseUsername(username));
    },

    async signOut() {
      await fbSignOut(auth);
    },

    onProfile(uid, cb) {
      return listen<DocumentSnapshot>(doc(db, 'users', uid), (s) => {
        if (s.metadata.hasPendingWrites) return; // wait until the server has accepted a create/join
        // "No profile" only once the server confirms it (e.g. a new Google user who must pick a username)
        if (!s.exists()) { if (s.metadata.fromCache || creatingProfile) return; return cb(null); }
        const d = s.data();
        claimLegacyUsername(uid, d.username);
        cb({ username: d.username, spaceId: d.spaceId ?? null });
      }, true);
    },

    onSyncState(cb) {
      const fire = () => cb({ online: navigator.onLine, pending });
      syncListeners.add(fire);
      window.addEventListener('online', fire);
      window.addEventListener('offline', fire);
      fire();
      return () => {
        syncListeners.delete(fire);
        window.removeEventListener('online', fire);
        window.removeEventListener('offline', fire);
      };
    },

    async createSpace(user, name) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = makeInviteCode();
        const spaceRef = doc(collection(db, 'spaces'));
        const b = writeBatch(db);
        b.set(spaceRef, {
          name: name.trim() || 'Our plans',
          ownerId: user.uid,
          members: [user.uid],
          memberNames: { [user.uid]: user.username },
          inviteCode: code,
          createdAt: serverTimestamp(),
        });
        b.set(doc(db, 'invites', code), { spaceId: spaceRef.id });
        b.set(doc(db, 'users', user.uid), { username: user.username, spaceId: spaceRef.id }, { merge: true });
        try {
          await b.commit();
          return;
        } catch (e) {
          if (attempt === 4) throw e; // probably an invite-code collision; retry with a new code
        }
      }
    },

    async joinSpace(user, rawCode) {
      const code = rawCode.trim().toUpperCase();
      const inv = await getDoc(doc(db, 'invites', code)).catch(() => null);
      if (!inv || !inv.exists()) throw new Error('BAD_CODE');
      const spaceId = inv.data().spaceId as string;
      const b = writeBatch(db);
      b.update(doc(db, 'spaces', spaceId), {
        members: arrayUnion(user.uid),
        [`memberNames.${user.uid}`]: user.username,
        joinCode: code,
      });
      b.set(doc(db, 'users', user.uid), { username: user.username, spaceId }, { merge: true });
      await b.commit();
    },

    onSpace(spaceId, cb) {
      return listen<DocumentSnapshot>(doc(db, 'spaces', spaceId), (s) => {
        if (!s.exists()) return cb(null);
        const d = s.data();
        cb({ id: s.id, name: d.name, ownerId: d.ownerId, members: d.members, memberNames: d.memberNames ?? {}, inviteCode: d.inviteCode });
      });
    },

    async renameSpace(spaceId, name) {
      const b = writeBatch(db);
      b.update(doc(db, 'spaces', spaceId), { name: name.trim() });
      await b.commit();
    },

    onLists(spaceId, cb) {
      return listen<QuerySnapshot>(query(listsCol(spaceId), orderBy('createdAt', 'asc')), (s) => {
        const lists = s.docs.map((d) => {
          const x = d.data({ serverTimestamps: 'estimate' });
          const createdAt = toMs(x.createdAt);
          return {
            id: d.id, name: x.name, color: x.color ?? 0, total: x.total ?? 0, doneCount: x.doneCount ?? 0,
            createdBy: x.createdBy, createdAt, updatedAt: toMs(x.updatedAt), updatedBy: x.updatedBy ?? '',
            order: typeof x.order === 'number' ? x.order : createdAt,
            icon: typeof x.icon === 'string' ? x.icon : '', remindAt: x.remindAt ? toMs(x.remindAt) : null,
          } satisfies TaskList;
        });
        cb(lists.sort((a, b) => a.order - b.order));
      });
    },

    createList(c, look) {
      const ref = doc(listsCol(c.spaceId));
      const b = writeBatch(db);
      b.set(ref, {
        name: look.name.trim(), color: look.color, icon: look.icon, total: 0, doneCount: 0, createdBy: c.user.username,
        createdAt: serverTimestamp(), order: Date.now(), remindAt: null, ...touch(c.user),
      });
      commit(b);
      log(c, { id: ref.id, name: look.name.trim() }, 'list_created');
      return ref.id;
    },

    updateList(c, list, look) {
      const name = look.name.trim();
      const b = writeBatch(db);
      b.update(listDoc(c.spaceId, list.id), { name, color: look.color, icon: look.icon, ...touch(c.user) });
      commit(b);
      if (list.remindAt && name !== list.name) sideCommit((sb) => sb.update(reminderDoc(c.spaceId, listReminderId(list.id)), { text: name, listName: name }));
      log(c, { id: list.id, name }, name !== list.name ? 'list_renamed' : 'list_edited', name);
    },

    setListReminder(c, list, at) {
      const b = writeBatch(db);
      b.update(listDoc(c.spaceId, list.id), { remindAt: ts(at) });
      commit(b);
      sideCommit((sb) => {
        if (at == null) sb.delete(reminderDoc(c.spaceId, listReminderId(list.id)));
        else sb.set(reminderDoc(c.spaceId, listReminderId(list.id)), { listId: list.id, listName: list.name, text: list.name, at: Timestamp.fromMillis(at), by: c.user.username });
      });
      if (at != null) log(c, list, 'reminder_set', list.name);
    },

    async deleteList(c, list) {
      const items = await new Promise<Item[]>((res) => {
        const u = onSnapshot(itemsCol(c.spaceId, list.id), (s) => { u(); res(s.docs.map((d) => toItem(d.id, d.data({ serverTimestamps: 'estimate' })))); });
      });
      const b = writeBatch(db);
      items.forEach((i) => b.delete(doc(itemsCol(c.spaceId, list.id), i.id)));
      b.delete(listDoc(c.spaceId, list.id));
      commit(b);
      sideCommit((sb) => {
        items.forEach((i) => { if (i.remindAt) sb.delete(reminderDoc(c.spaceId, i.id)); });
        if (list.remindAt) sb.delete(reminderDoc(c.spaceId, listReminderId(list.id)));
      });
      log(c, list, 'list_deleted');
      return items;
    },

    restoreList(c, list, items) {
      const b = writeBatch(db);
      b.set(listDoc(c.spaceId, list.id), {
        name: list.name, color: list.color, icon: list.icon, total: items.length, doneCount: items.filter((i) => i.done).length,
        createdBy: list.createdBy, createdAt: Timestamp.fromMillis(list.createdAt), order: list.order, remindAt: ts(list.remindAt), ...touch(c.user),
      });
      items.forEach((i) => b.set(doc(itemsCol(c.spaceId, list.id), i.id), itemData(i)));
      commit(b);
      restoreReminders(c, list, items);
      if (list.remindAt && list.remindAt > Date.now()) sideCommit((sb) => sb.set(reminderDoc(c.spaceId, listReminderId(list.id)),
        { listId: list.id, listName: list.name, text: list.name, at: Timestamp.fromMillis(list.remindAt!), by: c.user.username }));
      log(c, list, 'list_restored');
    },

    reorderList(c, listId, order) {
      const b = writeBatch(db);
      b.update(listDoc(c.spaceId, listId), { order });
      commit(b);
    },

    onItems(spaceId, listId, cb) {
      return listen<QuerySnapshot>(query(itemsCol(spaceId, listId), orderBy('order', 'asc')), (s) => {
        cb(s.docs.map((d) => toItem(d.id, d.data({ serverTimestamps: 'estimate' }))));
      });
    },

    addItem(c, list, text) {
      const b = writeBatch(db);
      b.set(doc(itemsCol(c.spaceId, list.id)), {
        text: text.trim(), done: false, doneBy: null, doneAt: null, createdBy: c.user.username, createdAt: serverTimestamp(), order: Date.now(), remindAt: null,
      });
      b.update(listDoc(c.spaceId, list.id), { total: increment(1), ...touch(c.user) });
      commit(b);
      log(c, list, 'item_added', text.trim());
    },

    editItem(c, list, item, text) {
      const b = writeBatch(db);
      b.update(doc(itemsCol(c.spaceId, list.id), item.id), { text: text.trim() });
      b.update(listDoc(c.spaceId, list.id), touch(c.user));
      commit(b);
      if (item.remindAt) sideCommit((sb) => sb.update(reminderDoc(c.spaceId, item.id), { text: text.trim() }));
      log(c, list, 'item_edited', text.trim());
    },

    setItemDone(c, list, item, done) {
      if (item.done === done) return;
      const b = writeBatch(db);
      b.update(doc(itemsCol(c.spaceId, list.id), item.id), done
        ? { done: true, doneBy: c.user.username, doneAt: serverTimestamp(), remindAt: null }
        : { done: false, doneBy: null, doneAt: null });
      b.update(listDoc(c.spaceId, list.id), { doneCount: increment(done ? 1 : -1), ...touch(c.user) });
      commit(b);
      if (done && item.remindAt) sideCommit((sb) => sb.delete(reminderDoc(c.spaceId, item.id)));
      log(c, list, done ? 'item_done' : 'item_undone', item.text);
    },

    deleteItems(c, list, items) {
      if (!items.length) return;
      const b = writeBatch(db);
      items.forEach((i) => b.delete(doc(itemsCol(c.spaceId, list.id), i.id)));
      b.update(listDoc(c.spaceId, list.id), {
        total: increment(-items.length), doneCount: increment(-items.filter((i) => i.done).length), ...touch(c.user),
      });
      commit(b);
      sideCommit((sb) => items.forEach((i) => { if (i.remindAt) sb.delete(reminderDoc(c.spaceId, i.id)); }));
      log(c, list, 'items_deleted', items.length === 1 ? items[0].text : String(items.length));
    },

    restoreItems(c, list, items) {
      if (!items.length) return;
      const b = writeBatch(db);
      items.forEach((i) => b.set(doc(itemsCol(c.spaceId, list.id), i.id), itemData(i)));
      b.update(listDoc(c.spaceId, list.id), {
        total: increment(items.length), doneCount: increment(items.filter((i) => i.done).length), ...touch(c.user),
      });
      commit(b);
      restoreReminders(c, list, items);
      log(c, list, 'items_restored', items.length === 1 ? items[0].text : String(items.length));
    },

    uncheckAll(c, list, items) {
      const done = items.filter((i) => i.done);
      if (!done.length) return;
      const b = writeBatch(db);
      done.forEach((i) => b.update(doc(itemsCol(c.spaceId, list.id), i.id), { done: false, doneBy: null, doneAt: null }));
      b.update(listDoc(c.spaceId, list.id), { doneCount: increment(-done.length), ...touch(c.user) });
      commit(b);
      log(c, list, 'unchecked_all', String(done.length));
    },

    reorderItem(c, listId, itemId, order) {
      const b = writeBatch(db);
      b.update(doc(itemsCol(c.spaceId, listId), itemId), { order });
      commit(b);
    },

    setReminder(c, list, item, at) {
      const b = writeBatch(db);
      b.update(doc(itemsCol(c.spaceId, list.id), item.id), { remindAt: ts(at) });
      commit(b);
      sideCommit((sb) => {
        if (at == null) sb.delete(reminderDoc(c.spaceId, item.id));
        else sb.set(reminderDoc(c.spaceId, item.id), { listId: list.id, listName: list.name, text: item.text, at: Timestamp.fromMillis(at), by: c.user.username });
      });
      if (at != null) log(c, list, 'reminder_set', item.text);
    },

    repairCounts(spaceId, listId, total, doneCount) {
      const b = writeBatch(db);
      b.update(listDoc(spaceId, listId), { total, doneCount });
      commit(b);
    },

    onActivity(spaceId, cb) {
      return listen<QuerySnapshot>(query(collection(db, 'spaces', spaceId, 'activity'), orderBy('at', 'desc'), limit(80)), (s) => {
        cb(s.docs.map((d) => {
          const x = d.data({ serverTimestamps: 'estimate' });
          return { id: d.id, type: x.type, by: x.by, at: toMs(x.at), listId: x.listId, listName: x.listName, text: x.text ?? '' } satisfies Activity;
        }));
      });
    },

    onReminders(spaceId, cb) {
      return listen<QuerySnapshot>(collection(db, 'spaces', spaceId, 'reminders'), (s) => {
        cb(s.docs.map((d) => {
          const x = d.data();
          return { itemId: d.id, listId: x.listId, listName: x.listName, text: x.text, at: toMs(x.at), by: x.by } satisfies Reminder;
        }));
      });
    },
  };
}
