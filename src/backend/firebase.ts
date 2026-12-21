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
  getDocs,
  getDocsFromServer,
  getCountFromServer,
  setDoc,
  deleteDoc,
  where,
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
  type Nudge,
  type Space,
  asPriority,
  asCategories,
} from './types';
import { NUDGE_URL } from '../push-config';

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

  // "Last synced": the last moment this phone's copy was known to match the server — a snapshot
  // straight from the server, all queued writes confirmed, or the moment the connection dropped.
  const SYNC_KEY = 'last-synced';
  let lastSynced: number | null = Number(localStorage.getItem(SYNC_KEY)) || null;
  let heardServer = false;
  const markSynced = () => { lastSynced = Date.now(); localStorage.setItem(SYNC_KEY, String(lastSynced)); };
  const noteServer = (snap: { metadata?: { fromCache: boolean } }) => {
    if (snap.metadata && !snap.metadata.fromCache) { heardServer = true; markSynced(); }
  };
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
        (snap: unknown) => { delay = 500; noteServer(snap as { metadata: { fromCache: boolean } }); next(snap as T); },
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
  type Batch = ReturnType<typeof writeBatch>;
  const write = (fill: (b: Batch) => void) => {
    const b = writeBatch(db);
    fill(b);
    pending++; emitSync();
    b.commit()
      .then(() => { if (pending === 1) markSynced(); })
      .catch((e) => window.dispatchEvent(new CustomEvent('backend-error', { detail: e })))
      .finally(() => { pending--; emitSync(); });
  };
  /** Activity + reminder docs: a separate batch whose failure is ignored, so the core list
   *  features keep working even before the Firestore rules that allow them are published. */
  const sideCommit = (fill: (b: Batch) => void) => {
    const b = writeBatch(db);
    fill(b);
    b.commit().catch((e) => console.warn('activity/reminder write failed', e));
  };
  const log = (c: Ctx, list: ListRef, type: ActivityType, text = '') => sideCommit((b) =>
    b.set(doc(collection(db, 'spaces', c.spaceId, 'activity')),
      { type, by: c.user.username, at: serverTimestamp(), listId: list.id, listName: list.name, text: text.slice(0, 200) }));
  const listReminderId = (listId: string) => `list:${listId}`;
  const reminderDoc = (spaceId: string, itemId: string) => doc(db, 'spaces', spaceId, 'reminders', itemId);
  /** Set (or with at=null, delete) the shared reminder doc that every phone schedules. */
  const putReminder = (b: Batch, c: Ctx, id: string, list: ListRef, text: string, at: number | null) => {
    if (at == null) b.delete(reminderDoc(c.spaceId, id));
    else b.set(reminderDoc(c.spaceId, id), { listId: list.id, listName: list.name, text, at: Timestamp.fromMillis(at), by: c.user.username });
  };
  const ts = (ms: number | null) => (ms == null ? null : Timestamp.fromMillis(ms));
  const itemData = (i: Item) => ({
    text: i.text, done: i.done, doneBy: i.doneBy, doneAt: ts(i.doneAt), createdBy: i.createdBy,
    createdAt: ts(i.createdAt), order: i.order, remindAt: ts(i.remindAt), priority: i.priority, category: i.category,
    updatedAt: ts(i.updatedAt), updatedBy: i.updatedBy,
  });
  const toItem = (id: string, x: Record<string, unknown>): Item => ({
    id, text: x.text as string, done: !!x.done, doneBy: (x.doneBy as string) ?? null, doneAt: x.doneAt ? toMs(x.doneAt) : null,
    createdBy: x.createdBy as string, createdAt: toMs(x.createdAt), order: (x.order as number) ?? 0,
    remindAt: x.remindAt ? toMs(x.remindAt) : null, priority: asPriority(x.priority), category: typeof x.category === 'string' ? x.category : '',
    updatedAt: toMs(x.updatedAt ?? x.doneAt ?? x.createdAt), updatedBy: (x.updatedBy as string) ?? (x.doneBy as string) ?? (x.createdBy as string),
  });

  // Nudges are pushed to the other phones by a tiny Cloudflare Worker (it holds the key that can
  // send notifications). If the call fails — say we're offline — it's retried when back online.
  let pushSpace = '';
  let pushDevice: { spaceId: string; token: string } | null = null;
  async function push(spaceId: string, nudgeId: string) {
    if (!NUDGE_URL || useEmulator) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return;
      const r = await fetch(NUDGE_URL, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ spaceId, nudgeId }),
      });
      if (!r.ok) console.warn('[nudge] push failed', r.status, await r.text());
    } catch (e) {
      console.warn('[nudge] push not sent yet', e);
    }
  }
  /** Push any of my nudges from the last day that haven't gone out (the worker marks them pushed). */
  function retryPushes() {
    const uid = auth.currentUser?.uid;
    if (!uid || !pushSpace || !NUDGE_URL) return;
    const since = Timestamp.fromMillis(Date.now() - 86400e3);
    // a short wait lets queued nudge writes reach the server first
    setTimeout(() => getDocs(query(collection(db, 'spaces', pushSpace, 'nudges'), where('fromUid', '==', uid), where('pushed', '==', false)))
      .then((s) => s.docs.filter((d) => toMs(d.data().at) > since.toMillis()).forEach((d) => push(pushSpace, d.id)))
      .catch(() => {}), 3000);
  }

  const toSpace = (id: string, x: Record<string, any>): Space => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
    id, name: x.name, ownerId: x.ownerId, members: x.members ?? [], memberNames: x.memberNames ?? {}, inviteCode: x.inviteCode ?? '',
    icon: typeof x.icon === 'string' && x.icon ? x.icon : '🏠', color: typeof x.color === 'number' ? x.color : 3,
  });

  function restoreReminders(c: Ctx, list: ListRef, items: Item[]) {
    const future = items.filter((i) => i.remindAt && i.remindAt > Date.now() && !i.done);
    if (future.length) sideCommit((sb) => future.forEach((i) => putReminder(sb, c, i.id, list, i.text, i.remindAt)));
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
      // Stop this phone getting the old account's nudges (best effort: don't hang if offline).
      if (pushDevice) {
        const { spaceId, token } = pushDevice;
        pushDevice = null;
        await Promise.race([deleteDoc(doc(db, 'spaces', spaceId, 'devices', token)).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
      }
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
      const fire = () => cb({ online: navigator.onLine, pending, lastSynced });
      // Going offline: if nothing was waiting, the copy on this phone was current until now.
      const offline = () => { if (heardServer && pending === 0) markSynced(); fire(); };
      const online = () => { retryPushes(); fire(); };
      syncListeners.add(fire);
      window.addEventListener('online', online);
      window.addEventListener('offline', offline);
      fire();
      return () => {
        syncListeners.delete(fire);
        window.removeEventListener('online', online);
        window.removeEventListener('offline', offline);
      };
    },

    async createSpace(user, name, look = { icon: '🏠', color: 3 }) {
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
          icon: look.icon,
          color: look.color,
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
      try {
        await b.commit();
      } catch (e) {
        // the code was right, so a refusal means both places are taken
        if ((e as { code?: string }).code?.includes('permission-denied')) throw new Error('SPACE_FULL');
        throw e;
      }
    },

    onSpace(spaceId, cb) {
      return listen<DocumentSnapshot>(doc(db, 'spaces', spaceId), (s) => {
        if (!s.exists()) return cb(null);
        const d = s.data();
        cb(toSpace(s.id, d));
      });
    },

    onSpaces(uid, cb) {
      return onSnapshot(query(collection(db, 'spaces'), where('members', 'array-contains', uid)), { includeMetadataChanges: true }, (s) => {
        const spaces = s.docs.map((d) => {
          return toSpace(d.id, d.data());
        });
        cb(spaces.sort((a, b) => a.name.localeCompare(b.name)), !s.metadata.fromCache && !s.metadata.hasPendingWrites);
      }, (e) => console.warn('[spaces]', e));
    },

    async switchSpace(user, spaceId) {
      await setDoc(doc(db, 'users', user.uid), { username: user.username, spaceId }, { merge: true });
    },

    async countLists(spaceId) {
      try { return (await getCountFromServer(listsCol(spaceId))).data().count; } catch { return null; }
    },

    async deleteSpace(user, space, next) {
      // Delete everything inside first (the rules check membership through the space document),
      // then the invite code and the space itself, in one go.
      const drop = async (refs: { ref: DocumentReference }[]) => {
        for (let i = 0; i < refs.length; i += 400) {
          const b = writeBatch(db);
          refs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
          await b.commit();
        }
      };
      const lists = await getDocsFromServer(listsCol(space.id));
      for (const l of lists.docs) await drop((await getDocsFromServer(itemsCol(space.id, l.id))).docs);
      await drop(lists.docs);
      for (const sub of ['activity', 'reminders', 'nudges']) await drop((await getDocsFromServer(collection(db, 'spaces', space.id, sub))).docs);
      const b = writeBatch(db);
      if (space.inviteCode) b.delete(doc(db, 'invites', space.inviteCode));
      b.delete(doc(db, 'spaces', space.id));
      b.set(doc(db, 'users', user.uid), { username: user.username, spaceId: next }, { merge: true });
      await b.commit();
    },

    async updateSpace(spaceId, look) {
      write((b) => b.update(doc(db, 'spaces', spaceId), { name: look.name.trim(), icon: look.icon, color: look.color }));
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
            dueAt: x.dueAt ? toMs(x.dueAt) : null, priorities: x.priorities === true,
            categoriesOn: x.categoriesOn === true, categories: asCategories(x.categories),
          } satisfies TaskList;
        });
        cb(lists.sort((a, b) => a.order - b.order));
      });
    },

    createList(c, look) {
      const ref = doc(listsCol(c.spaceId));
      write((b) => {
        b.set(ref, {
          name: look.name.trim(), color: look.color, icon: look.icon, total: 0, doneCount: 0, createdBy: c.user.username,
          createdAt: serverTimestamp(), order: Date.now(), remindAt: null, dueAt: ts(look.dueAt ?? null), priorities: !!look.priorities,
          categoriesOn: !!look.categoriesOn, categories: look.categories ?? [], ...touch(c.user),
        });
      });
      log(c, { id: ref.id, name: look.name.trim() }, 'list_created');
      return ref.id;
    },

    updateList(c, list, look, items = []) {
      const name = look.name.trim();
      const priorities = look.priorities ?? list.priorities;
      write((b) => {
        b.update(listDoc(c.spaceId, list.id), {
          name, color: look.color, icon: look.icon, dueAt: ts(look.dueAt === undefined ? list.dueAt : look.dueAt), priorities,
          ...(look.categoriesOn !== undefined ? { categoriesOn: look.categoriesOn } : {}), ...(look.categories ? { categories: look.categories } : {}), ...touch(c.user),
        });
        // switching priorities on or off starts everyone back at Normal
        if (priorities !== list.priorities) {
          items.filter((i) => i.priority !== 'normal').forEach((i) => b.update(doc(itemsCol(c.spaceId, list.id), i.id), { priority: 'normal' }));
        }
      });
      if (list.remindAt && name !== list.name) sideCommit((sb) => sb.update(reminderDoc(c.spaceId, listReminderId(list.id)), { text: name, listName: name }));
      log(c, { id: list.id, name }, name !== list.name ? 'list_renamed' : 'list_edited', name);
    },

    setListReminder(c, list, at) {
      write((b) => {
        b.update(listDoc(c.spaceId, list.id), { remindAt: ts(at) });
      });
      sideCommit((sb) => putReminder(sb, c, listReminderId(list.id), list, list.name, at));
      if (at != null) log(c, list, 'reminder_set', list.name);
    },

    async deleteList(c, list) {
      const items = await new Promise<Item[]>((res) => {
        const u = onSnapshot(itemsCol(c.spaceId, list.id), (s) => { u(); res(s.docs.map((d) => toItem(d.id, d.data({ serverTimestamps: 'estimate' })))); });
      });
      write((b) => {
        items.forEach((i) => b.delete(doc(itemsCol(c.spaceId, list.id), i.id)));
        b.delete(listDoc(c.spaceId, list.id));
      });
      sideCommit((sb) => {
        items.forEach((i) => { if (i.remindAt) putReminder(sb, c, i.id, list, '', null); });
        if (list.remindAt) putReminder(sb, c, listReminderId(list.id), list, '', null);
      });
      log(c, list, 'list_deleted');
      return items;
    },

    restoreList(c, list, items) {
      write((b) => {
        b.set(listDoc(c.spaceId, list.id), {
          name: list.name, color: list.color, icon: list.icon, total: items.length, doneCount: items.filter((i) => i.done).length,
          createdBy: list.createdBy, createdAt: Timestamp.fromMillis(list.createdAt), order: list.order, remindAt: ts(list.remindAt),
          dueAt: ts(list.dueAt), priorities: list.priorities, categoriesOn: list.categoriesOn, categories: list.categories, ...touch(c.user),
        });
        items.forEach((i) => b.set(doc(itemsCol(c.spaceId, list.id), i.id), itemData(i)));
      });
      restoreReminders(c, list, items);
      if (list.remindAt && list.remindAt > Date.now()) sideCommit((sb) => putReminder(sb, c, listReminderId(list.id), list, list.name, list.remindAt));
      log(c, list, 'list_restored');
    },

    reorderList(c, listId, order) {
      write((b) => {
        b.update(listDoc(c.spaceId, listId), { order });
      });
    },

    onItems(spaceId, listId, cb) {
      return listen<QuerySnapshot>(query(itemsCol(spaceId, listId), orderBy('order', 'asc')), (s) => {
        cb(s.docs.map((d) => toItem(d.id, d.data({ serverTimestamps: 'estimate' }))));
      });
    },

    addItem(c, list, text, priority = 'normal', category = '') {
      write((b) => {
        b.set(doc(itemsCol(c.spaceId, list.id)), {
          text: text.trim(), done: false, doneBy: null, doneAt: null, createdBy: c.user.username, createdAt: serverTimestamp(), order: Date.now(), remindAt: null,
          priority, category, ...touch(c.user),
        });
        b.update(listDoc(c.spaceId, list.id), { total: increment(1), ...touch(c.user) });
      });
      log(c, list, 'item_added', text.trim());
    },

    editItem(c, list, item, text) {
      write((b) => {
        b.update(doc(itemsCol(c.spaceId, list.id), item.id), { text: text.trim(), ...touch(c.user) });
        b.update(listDoc(c.spaceId, list.id), touch(c.user));
      });
      if (item.remindAt) sideCommit((sb) => sb.update(reminderDoc(c.spaceId, item.id), { text: text.trim() }));
      log(c, list, 'item_edited', text.trim());
    },

    setItemDone(c, list, item, done) {
      if (item.done === done) return;
      write((b) => {
        b.update(doc(itemsCol(c.spaceId, list.id), item.id), done
          ? { done: true, doneBy: c.user.username, doneAt: serverTimestamp(), remindAt: null, ...touch(c.user) }
          : { done: false, doneBy: null, doneAt: null, ...touch(c.user) });
        b.update(listDoc(c.spaceId, list.id), { doneCount: increment(done ? 1 : -1), ...touch(c.user) });
      });
      if (done && item.remindAt) sideCommit((sb) => putReminder(sb, c, item.id, list, '', null));
      log(c, list, done ? 'item_done' : 'item_undone', item.text);
    },

    deleteItems(c, list, items) {
      if (!items.length) return;
      write((b) => {
        items.forEach((i) => b.delete(doc(itemsCol(c.spaceId, list.id), i.id)));
        b.update(listDoc(c.spaceId, list.id), {
          total: increment(-items.length), doneCount: increment(-items.filter((i) => i.done).length), ...touch(c.user),
        });
      });
      sideCommit((sb) => items.forEach((i) => { if (i.remindAt) putReminder(sb, c, i.id, list, '', null); }));
      log(c, list, 'items_deleted', items.length === 1 ? items[0].text : String(items.length));
    },

    restoreItems(c, list, items) {
      if (!items.length) return;
      write((b) => {
        items.forEach((i) => b.set(doc(itemsCol(c.spaceId, list.id), i.id), itemData(i)));
        b.update(listDoc(c.spaceId, list.id), {
          total: increment(items.length), doneCount: increment(items.filter((i) => i.done).length), ...touch(c.user),
        });
      });
      restoreReminders(c, list, items);
      log(c, list, 'items_restored', items.length === 1 ? items[0].text : String(items.length));
    },

    uncheckAll(c, list, items) {
      const done = items.filter((i) => i.done);
      if (!done.length) return;
      write((b) => {
        done.forEach((i) => b.update(doc(itemsCol(c.spaceId, list.id), i.id), { done: false, doneBy: null, doneAt: null, ...touch(c.user) }));
        b.update(listDoc(c.spaceId, list.id), { doneCount: increment(-done.length), ...touch(c.user) });
      });
      log(c, list, 'unchecked_all', String(done.length));
    },

    setPriority(c, list, item, priority, order) {
      if (item.priority === priority) return;
      write((b) => {
        b.update(doc(itemsCol(c.spaceId, list.id), item.id), { priority, ...(order != null ? { order } : {}), ...touch(c.user) });
        b.update(listDoc(c.spaceId, list.id), touch(c.user));
      });
      log(c, list, 'priority_set', `${priority}:${item.text}`);
    },

    setCategory(c, list, item, category, order) {
      write((b) => {
        b.update(doc(itemsCol(c.spaceId, list.id), item.id), { category: category?.id ?? '', ...(order != null ? { order } : {}), ...touch(c.user) });
        b.update(listDoc(c.spaceId, list.id), touch(c.user));
      });
      log(c, list, 'category_set', `${category?.name ?? ''}\n${item.text}`);
    },

    reorderItem(c, listId, itemId, order) {
      write((b) => {
        b.update(doc(itemsCol(c.spaceId, listId), itemId), { order });
      });
    },

    setReminder(c, list, item, at) {
      write((b) => {
        b.update(doc(itemsCol(c.spaceId, list.id), item.id), { remindAt: ts(at) });
      });
      sideCommit((sb) => putReminder(sb, c, item.id, list, item.text, at));
      if (at != null) log(c, list, 'reminder_set', item.text);
    },

    repairCounts(spaceId, listId, total, doneCount) {
      write((b) => {
        b.update(listDoc(spaceId, listId), { total, doneCount });
      });
    },

    onActivity(spaceId, cb) {
      return listen<QuerySnapshot>(query(collection(db, 'spaces', spaceId, 'activity'), orderBy('at', 'desc'), limit(300)), (s) => {
        cb(s.docs.map((d) => {
          const x = d.data({ serverTimestamps: 'estimate' });
          return { id: d.id, type: x.type, by: x.by, at: toMs(x.at), listId: x.listId, listName: x.listName, text: x.text ?? '' } satisfies Activity;
        }));
      });
    },

    sendNudge(c, list, message) {
      const ref = doc(collection(db, 'spaces', c.spaceId, 'nudges'));
      write((b) => {
        b.set(ref, {
          from: c.user.username, fromUid: c.user.uid, listId: list.id, listName: list.name, left: Math.max(0, list.total - list.doneCount),
          message: message.trim().slice(0, 300), at: serverTimestamp(), readBy: [c.user.uid], pushed: false,
        });
      });
      log(c, list, 'nudged', message.trim());
      push(c.spaceId, ref.id);
      return ref.id;
    },

    onNudges(spaceId, cb) {
      pushSpace = spaceId;
      retryPushes();
      return listen<QuerySnapshot>(query(collection(db, 'spaces', spaceId, 'nudges'), orderBy('at', 'desc'), limit(50)), (s) => {
        cb(s.docs.map((d) => {
          const x = d.data({ serverTimestamps: 'estimate' });
          return {
            id: d.id, from: x.from, fromUid: x.fromUid, listId: x.listId, listName: x.listName, left: x.left ?? 0,
            message: x.message ?? '', at: toMs(x.at), readBy: x.readBy ?? [],
          } satisfies Nudge;
        }));
      });
    },

    markNudgeRead(c, nudgeId) {
      write((b) => {
        b.update(doc(db, 'spaces', c.spaceId, 'nudges', nudgeId), { readBy: arrayUnion(c.user.uid) });
      });
    },

    registerPushToken(c, token) {
      pushDevice = { spaceId: c.spaceId, token };
      sideCommit((b) => b.set(doc(db, 'spaces', c.spaceId, 'devices', token), { uid: c.user.uid, updatedAt: serverTimestamp() }));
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
