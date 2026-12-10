// In-browser stand-in for Firebase, used only for local development and the quick local test run.
// Data lives in localStorage (shared between tabs, so two tabs act as two phones); the signed-in user
// lives in sessionStorage (per tab). Mirrors the Firestore rules' membership checks.
import { makeInviteCode, normaliseUsername, type Backend, type Item, type Space, type TaskList } from './types';

interface DB {
  accounts: Record<string, { uid: string; password: string }>;
  users: Record<string, { username: string; spaceId: string | null }>;
  invites: Record<string, string>;
  spaces: Record<string, Omit<Space, 'id'>>;
  lists: Record<string, Record<string, Omit<TaskList, 'id'>>>;
  items: Record<string, Record<string, Omit<Item, 'id'>>>;
}

const KEY = 'fake-db-v1';
const load = (): DB => {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { accounts: {}, users: {}, invites: {}, spaces: {}, lists: {}, items: {} };
};
const id = () => Math.random().toString(36).slice(2, 12);

export function createFakeBackend(): Backend {
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const mutate = (fn: (db: DB) => void) => {
    const db = load();
    fn(db);
    localStorage.setItem(KEY, JSON.stringify(db));
    queueMicrotask(emit);
  };
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) emit(); });
  const sub = (fn: () => void) => { listeners.add(fn); fn(); return () => { listeners.delete(fn); }; };

  let session: { uid: string; username: string } | null = JSON.parse(sessionStorage.getItem('fake-session') ?? 'null');
  const authListeners = new Set<(u: typeof session) => void>();
  const setSession = (s: typeof session) => {
    session = s;
    sessionStorage.setItem('fake-session', JSON.stringify(s));
    authListeners.forEach((l) => l(s));
  };
  const isMember = (db: DB, spaceId: string) => !!session && !!db.spaces[spaceId]?.members.includes(session.uid);
  const delay = () => new Promise((r) => setTimeout(r, 120));

  return {
    kind: 'fake',
    onAuth(cb) { authListeners.add(cb); cb(session); return () => { authListeners.delete(cb); }; },
    async signUp(username, password) {
      await delay();
      const name = normaliseUsername(username);
      if (password.length < 6) throw new Error('WEAK_PASSWORD');
      const db0 = load();
      if (db0.accounts[name] || Object.values(db0.users).some((u) => u.username === name)) throw new Error('USERNAME_TAKEN');
      const uid = 'u_' + id();
      mutate((db) => { db.accounts[name] = { uid, password }; db.users[uid] = { username: name, spaceId: null }; });
      setSession({ uid, username: name });
    },
    async signIn(username, password) {
      await delay();
      const name = normaliseUsername(username);
      const acc = load().accounts[name];
      if (!acc || acc.password !== password) throw new Error('BAD_LOGIN');
      setSession({ uid: acc.uid, username: name });
    },
    async signInWithGoogle() {
      await delay();
      const acct = (window as unknown as { __fakeGoogleAccount?: { sub: string } }).__fakeGoogleAccount ?? { sub: 'demo' };
      const uid = 'g_' + acct.sub;
      setSession({ uid, username: load().users[uid]?.username ?? '' });
      queueMicrotask(emit);
    },
    async chooseUsername(uid, username) {
      await delay();
      const name = normaliseUsername(username);
      const db0 = load();
      if (db0.accounts[name] || Object.values(db0.users).some((u) => u.username === name)) throw new Error('USERNAME_TAKEN');
      mutate((db) => { db.users[uid] = { username: name, spaceId: null }; });
      if (session) setSession({ ...session, username: name });
    },
    async signOut() { setSession(null); },
    onProfile(uid, cb) { return sub(() => cb(load().users[uid] ?? null)); },
    onConnection(cb) { cb(true); return () => {}; },

    async createSpace(user, name) {
      const sid = 's_' + id();
      const code = makeInviteCode();
      mutate((db) => {
        db.spaces[sid] = { name: name.trim() || 'Our plans', ownerId: user.uid, members: [user.uid], memberNames: { [user.uid]: user.username }, inviteCode: code };
        db.invites[code] = sid;
        db.users[user.uid] = { username: user.username, spaceId: sid };
      });
    },
    async joinSpace(user, raw) {
      await delay();
      const code = raw.trim().toUpperCase();
      const sid = load().invites[code];
      if (!sid) throw new Error('BAD_CODE');
      mutate((db) => {
        const s = db.spaces[sid];
        if (!s.members.includes(user.uid)) s.members.push(user.uid);
        s.memberNames[user.uid] = user.username;
        db.users[user.uid] = { username: user.username, spaceId: sid };
      });
    },
    onSpace(spaceId, cb) {
      return sub(() => { const db = load(); cb(isMember(db, spaceId) ? { id: spaceId, ...db.spaces[spaceId] } : null); });
    },
    async renameSpace(spaceId, name) { mutate((db) => { if (isMember(db, spaceId)) db.spaces[spaceId].name = name.trim(); }); },

    onLists(spaceId, cb) {
      return sub(() => {
        const db = load();
        if (!isMember(db, spaceId)) return cb([]);
        cb(Object.entries(db.lists[spaceId] ?? {}).map(([k, v]) => ({ id: k, ...v })).sort((a, b) => a.createdAt - b.createdAt));
      });
    },
    async createList(spaceId, user, name, color) {
      const lid = 'l_' + id();
      const now = Date.now();
      mutate((db) => {
        (db.lists[spaceId] ??= {})[lid] = { name: name.trim(), color, total: 0, doneCount: 0, createdBy: user.username, createdAt: now, updatedAt: now, updatedBy: user.username };
      });
      return lid;
    },
    async renameList(spaceId, listId, user, name) {
      mutate((db) => { const l = db.lists[spaceId]?.[listId]; if (l) Object.assign(l, { name: name.trim(), updatedAt: Date.now(), updatedBy: user.username }); });
    },
    async deleteList(spaceId, listId) {
      mutate((db) => { delete db.lists[spaceId]?.[listId]; delete db.items[listId]; });
    },
    onItems(_spaceId, listId, cb) {
      return sub(() => cb(Object.entries(load().items[listId] ?? {}).map(([k, v]) => ({ id: k, ...v })).sort((a, b) => a.order - b.order)));
    },
    async addItem(spaceId, listId, user, text) {
      mutate((db) => {
        (db.items[listId] ??= {})['i_' + id()] = { text: text.trim(), done: false, doneBy: null, doneAt: null, createdBy: user.username, createdAt: Date.now(), order: Date.now() };
        recount(db, spaceId, listId, user.username);
      });
    },
    async editItem(spaceId, listId, user, itemId, text) {
      mutate((db) => { const it = db.items[listId]?.[itemId]; if (it) it.text = text.trim(); recount(db, spaceId, listId, user.username); });
    },
    async setItemDone(spaceId, listId, user, item, done) {
      mutate((db) => {
        const it = db.items[listId]?.[item.id];
        if (it) Object.assign(it, done ? { done: true, doneBy: user.username, doneAt: Date.now() } : { done: false, doneBy: null, doneAt: null });
        recount(db, spaceId, listId, user.username);
      });
    },
    async deleteItem(spaceId, listId, user, item) {
      mutate((db) => { delete db.items[listId]?.[item.id]; recount(db, spaceId, listId, user.username); });
    },
    repairCounts() { /* fake backend recounts exactly on every write */ },
    async clearCompleted(spaceId, listId, user) {
      mutate((db) => {
        const its = db.items[listId] ?? {};
        for (const k of Object.keys(its)) if (its[k].done) delete its[k];
        recount(db, spaceId, listId, user.username);
      });
    },
  };
}

function recount(db: DB, spaceId: string, listId: string, by: string) {
  const l = db.lists[spaceId]?.[listId];
  if (!l) return;
  const its = Object.values(db.items[listId] ?? {});
  l.total = its.length;
  l.doneCount = its.filter((i) => i.done).length;
  l.updatedAt = Date.now();
  l.updatedBy = by;
}
