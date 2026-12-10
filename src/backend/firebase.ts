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
} from './types';

const EMAIL_DOMAIN = 'users.share-task-planner.app';

interface GoogleSignInPlugin {
  signIn(opts: { webClientId: string }): Promise<{ idToken: string }>;
  signOut(): Promise<void>;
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
  // Writes are fire-and-forget so the UI stays instant offline; failures surface as a toast.
  /**
   * onSnapshot that re-subscribes after an error. A listener can be refused if it starts a moment
   * before the write that grants access (creating/joining a space) reaches the server; Firestore
   * never retries a failed listener by itself.
   */
  function listen<T>(target: DocumentReference | Query, next: (snap: T) => void, onGiveUp?: () => void, includeMetadataChanges = false): () => void {
    let unsub: (() => void) | null = null;
    let stopped = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      unsub = onSnapshot(target as never, { includeMetadataChanges } as never, (snap: unknown) => { tries = 0; next(snap as T); }, (err: Error) => {
        unsub = null;
        if (stopped) return;
        if (tries++ < 8) timer = setTimeout(start, Math.min(500 * 2 ** tries, 15000));
        else { console.warn('listener gave up', err); onGiveUp?.(); }
      });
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

  const commit = (b: ReturnType<typeof writeBatch>) => {
    b.commit().catch((e) => window.dispatchEvent(new CustomEvent('backend-error', { detail: e })));
  };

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
        const started = Date.now();
        let idToken: string;
        try {
          ({ idToken } = await NativeGoogle.signIn({ webClientId: googleWebClientId }));
        } catch (e) {
          const err = e as { code?: string; message?: string };
          // A "cancel" that arrives before anyone could have tapped anything is Google refusing the app
          // (fingerprint / client ID mismatch), not the user backing out.
          if (err.code === 'CANCELLED' && Date.now() - started > 2500) throw new Error('CANCELLED');
          if (err.code === 'NO_GOOGLE_ACCOUNT') throw new Error(`NO_GOOGLE_ACCOUNT (${err.message})`);
          throw new Error(`GOOGLE_REFUSED ${err.message ?? ''}`);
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
      if (Capacitor.isNativePlatform()) await NativeGoogle.signOut().catch(() => {});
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
      }, () => cb(null), true);
    },

    onConnection(cb) {
      // Firestore exposes sync state via snapshot metadata; we watch a cheap doc-free signal using navigator.
      const fire = () => cb(navigator.onLine);
      window.addEventListener('online', fire);
      window.addEventListener('offline', fire);
      fire();
      return () => {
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
      }, () => cb(null));
    },

    async renameSpace(spaceId, name) {
      const b = writeBatch(db);
      b.update(doc(db, 'spaces', spaceId), { name: name.trim() });
      await b.commit();
    },

    onLists(spaceId, cb) {
      return listen<QuerySnapshot>(query(listsCol(spaceId), orderBy('createdAt', 'asc')), (s) => {
        cb(s.docs.map((d) => {
          const x = d.data({ serverTimestamps: 'estimate' });
          return {
            id: d.id, name: x.name, color: x.color ?? 0, total: x.total ?? 0, doneCount: x.doneCount ?? 0,
            createdBy: x.createdBy, createdAt: toMs(x.createdAt), updatedAt: toMs(x.updatedAt), updatedBy: x.updatedBy ?? '',
          } satisfies TaskList;
        }));
      });
    },

    async createList(spaceId, user, name, color) {
      const ref = doc(listsCol(spaceId));
      const b = writeBatch(db);
      b.set(ref, { name: name.trim(), color, total: 0, doneCount: 0, createdBy: user.username, createdAt: serverTimestamp(), ...touch(user) });
      commit(b); // not awaited: resolves only once the server acks, which never happens offline
      return ref.id;
    },

    async renameList(spaceId, listId, user, name) {
      const b = writeBatch(db);
      b.update(listDoc(spaceId, listId), { name: name.trim(), ...touch(user) });
      commit(b);
    },

    async deleteList(spaceId, listId) {
      const ids = await new Promise<string[]>((res) => {
        const u = onSnapshot(itemsCol(spaceId, listId), (s) => { u(); res(s.docs.map((d) => d.id)); });
      });
      const b = writeBatch(db);
      ids.forEach((id) => b.delete(doc(itemsCol(spaceId, listId), id)));
      b.delete(listDoc(spaceId, listId));
      commit(b);
    },

    onItems(spaceId, listId, cb) {
      return listen<QuerySnapshot>(query(itemsCol(spaceId, listId), orderBy('order', 'asc')), (s) => {
        cb(s.docs.map((d) => {
          const x = d.data({ serverTimestamps: 'estimate' });
          return {
            id: d.id, text: x.text, done: !!x.done, doneBy: x.doneBy ?? null, doneAt: x.doneAt ? toMs(x.doneAt) : null,
            createdBy: x.createdBy, createdAt: toMs(x.createdAt), order: x.order ?? 0,
          } satisfies Item;
        }));
      });
    },

    async addItem(spaceId, listId, user, text) {
      const b = writeBatch(db);
      b.set(doc(itemsCol(spaceId, listId)), {
        text: text.trim(), done: false, doneBy: null, doneAt: null, createdBy: user.username, createdAt: serverTimestamp(), order: Date.now(),
      });
      b.update(listDoc(spaceId, listId), { total: increment(1), ...touch(user) });
      commit(b);
    },

    async editItem(spaceId, listId, user, itemId, text) {
      const b = writeBatch(db);
      b.update(doc(itemsCol(spaceId, listId), itemId), { text: text.trim() });
      b.update(listDoc(spaceId, listId), touch(user));
      commit(b);
    },

    async setItemDone(spaceId, listId, user, item, done) {
      if (item.done === done) return;
      const b = writeBatch(db);
      b.update(doc(itemsCol(spaceId, listId), item.id), done
        ? { done: true, doneBy: user.username, doneAt: serverTimestamp() }
        : { done: false, doneBy: null, doneAt: null });
      b.update(listDoc(spaceId, listId), { doneCount: increment(done ? 1 : -1), ...touch(user) });
      commit(b);
    },

    async deleteItem(spaceId, listId, user, item) {
      const b = writeBatch(db);
      b.delete(doc(itemsCol(spaceId, listId), item.id));
      b.update(listDoc(spaceId, listId), { total: increment(-1), doneCount: increment(item.done ? -1 : 0), ...touch(user) });
      commit(b);
    },

    async clearCompleted(spaceId, listId, user, items) {
      const done = items.filter((i) => i.done);
      if (!done.length) return;
      const b = writeBatch(db);
      done.forEach((i) => b.delete(doc(itemsCol(spaceId, listId), i.id)));
      b.update(listDoc(spaceId, listId), { total: increment(-done.length), doneCount: increment(-done.length), ...touch(user) });
      commit(b);
    },
  };
}
