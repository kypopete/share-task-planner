// In-browser stand-in for Firebase, used only for local development and the quick local test run.
// Data lives in localStorage (shared between tabs, so two tabs act as two phones); the signed-in user
// lives in sessionStorage (per tab). Mirrors the Firestore rules' membership checks.
import { makeInviteCode, normaliseUsername, type Activity, type ActivityType, type Backend, type Ctx, type Item, type ListRef, type Reminder, type Space, type TaskList, type Nudge, asPriority, asCategories } from './types';

interface DB {
  accounts: Record<string, { uid: string; password: string }>;
  users: Record<string, { username: string; spaceId: string | null }>;
  invites: Record<string, string>;
  spaces: Record<string, Omit<Space, 'id' | 'icon' | 'color'> & Partial<Pick<Space, 'icon' | 'color'>>>;
  lists: Record<string, Record<string, Omit<TaskList, 'id'>>>;
  items: Record<string, Record<string, Omit<Item, 'id'>>>;
  activity: Record<string, Activity[]>;
  reminders: Record<string, Record<string, Omit<Reminder, 'itemId'>>>;
  nudges: Record<string, Nudge[]>;
}

const KEY = 'fake-db-v1';
const load = (): DB => {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { accounts: {}, users: {}, invites: {}, spaces: {}, lists: {}, items: {}, activity: {}, reminders: {}, nudges: {} };
};
const id = () => Math.random().toString(36).slice(2, 12);

export function createFakeBackend(): Backend {
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const mutate = (fn: (db: DB) => void) => {
    const db = load();
    db.activity ??= {}; db.reminders ??= {}; db.nudges ??= {};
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
    onSyncState(cb) { cb({ online: true, pending: 0, lastSynced: Date.now() }); return () => {}; },

    async createSpace(user, name, look = { icon: '🏠', color: 3 }) {
      const sid = 's_' + id();
      const code = makeInviteCode();
      mutate((db) => {
        db.spaces[sid] = { name: name.trim() || 'Our plans', ownerId: user.uid, members: [user.uid], memberNames: { [user.uid]: user.username }, inviteCode: code, icon: look.icon, color: look.color };
        db.invites[code] = sid;
        db.users[user.uid] = { username: user.username, spaceId: sid };
      });
    },
    async joinSpace(user, raw) {
      await delay();
      const code = raw.trim().toUpperCase();
      const sid = load().invites[code];
      if (!sid) throw new Error('BAD_CODE');
      const members = load().spaces[sid].members;
      if (!members.includes(user.uid) && members.length >= 2) throw new Error('SPACE_FULL');
      mutate((db) => {
        const s = db.spaces[sid];
        if (!s.members.includes(user.uid)) s.members.push(user.uid);
        s.memberNames[user.uid] = user.username;
        db.users[user.uid] = { username: user.username, spaceId: sid };
      });
    },
    onSpace(spaceId, cb) {
      return sub(() => { const db = load(); cb(isMember(db, spaceId) ? { id: spaceId, icon: '🏠', color: 3, ...db.spaces[spaceId] } : null); });
    },
    onSpaces(uid, cb) {
      return sub(() => {
        const db = load();
        cb(Object.entries(db.spaces).filter(([, s]) => s.members.includes(uid)).map(([k, s]) => ({ id: k, icon: '🏠', color: 3, ...s })).sort((a, b) => a.name.localeCompare(b.name)), true);
      });
    },
    async switchSpace(user, spaceId) { mutate((db) => { db.users[user.uid] = { username: user.username, spaceId }; }); },
    async countLists(spaceId) { return Object.keys(load().lists[spaceId] ?? {}).length; },
    async deleteSpace(user, space, next) {
      await delay();
      mutate((db) => {
        if (!isMember(db, space.id)) return;
        for (const lid of Object.keys(db.lists[space.id] ?? {})) delete db.items[lid];
        delete db.lists[space.id]; delete db.activity[space.id]; delete db.reminders[space.id]; delete db.nudges[space.id];
        delete db.invites[space.inviteCode];
        delete db.spaces[space.id];
        db.users[user.uid] = { username: user.username, spaceId: next };
      });
    },
    async updateSpace(spaceId, look) { mutate((db) => { if (isMember(db, spaceId)) Object.assign(db.spaces[spaceId], { name: look.name.trim(), icon: look.icon, color: look.color }); }); },

    onLists(spaceId, cb) {
      return sub(() => {
        const db = load();
        if (!isMember(db, spaceId)) return cb([]);
        cb(Object.entries(db.lists[spaceId] ?? {}).map(([k, v]) => ({ id: k, ...v, icon: v.icon ?? '', remindAt: v.remindAt ?? null, dueAt: v.dueAt ?? null, priorities: v.priorities === true, categoriesOn: v.categoriesOn === true, categories: asCategories(v.categories) })).sort((a, b) => a.order - b.order));
      });
    },
    createList(c, look) {
      const lid = 'l_' + id();
      const now = Date.now();
      mutate((db) => {
        (db.lists[c.spaceId] ??= {})[lid] = { name: look.name.trim(), color: look.color, icon: look.icon, total: 0, doneCount: 0, createdBy: c.user.username, createdAt: now, updatedAt: now, updatedBy: c.user.username, order: now, remindAt: null, dueAt: look.dueAt ?? null, priorities: !!look.priorities, categoriesOn: !!look.categoriesOn, categories: look.categories ?? [] };
        log(db, c, { id: lid, name: look.name.trim() }, 'list_created');
      });
      return lid;
    },
    updateList(c, list, look) {
      const name = look.name.trim();
      const priorities = look.priorities ?? list.priorities;
      mutate((db) => {
        const l = db.lists[c.spaceId]?.[list.id];
        if (l) Object.assign(l, { name, color: look.color, icon: look.icon, dueAt: look.dueAt === undefined ? list.dueAt : look.dueAt, priorities, categoriesOn: look.categoriesOn ?? list.categoriesOn, categories: look.categories ?? l.categories ?? [], updatedAt: Date.now(), updatedBy: c.user.username });
        if (priorities !== list.priorities) for (const it of Object.values(db.items[list.id] ?? {})) it.priority = 'normal';
        const r = db.reminders[c.spaceId]?.[`list:${list.id}`];
        if (r) Object.assign(r, { text: name, listName: name });
        log(db, c, { id: list.id, name }, name !== list.name ? 'list_renamed' : 'list_edited', name);
      });
    },
    setListReminder(c, list, at) {
      mutate((db) => {
        const l = db.lists[c.spaceId]?.[list.id];
        if (l) l.remindAt = at;
        const rs = (db.reminders[c.spaceId] ??= {});
        if (at == null) delete rs[`list:${list.id}`];
        else { rs[`list:${list.id}`] = { listId: list.id, listName: list.name, text: list.name, at, by: c.user.username }; log(db, c, list, 'reminder_set', list.name); }
      });
    },
    async deleteList(c, list) {
      const items = Object.entries(load().items[list.id] ?? {}).map(([k, v]) => ({ id: k, ...v }));
      mutate((db) => {
        delete db.lists[c.spaceId]?.[list.id];
        delete db.items[list.id];
        for (const i of items) delete db.reminders[c.spaceId]?.[i.id];
        delete db.reminders[c.spaceId]?.[`list:${list.id}`];
        log(db, c, list, 'list_deleted');
      });
      return items;
    },
    restoreList(c, list, items) {
      mutate((db) => {
        const { id: lid, ...rest } = list;
        (db.lists[c.spaceId] ??= {})[lid] = rest;
        db.items[lid] = Object.fromEntries(items.map(({ id: iid, ...v }) => [iid, v]));
        recount(db, c.spaceId, lid, c.user.username);
        restoreReminders(db, c, list, items);
        if (list.remindAt && list.remindAt > Date.now()) (db.reminders[c.spaceId] ??= {})[`list:${lid}`] = { listId: lid, listName: list.name, text: list.name, at: list.remindAt, by: c.user.username };
        log(db, c, list, 'list_restored');
      });
    },
    reorderList(c, listId, order) {
      mutate((db) => { const l = db.lists[c.spaceId]?.[listId]; if (l) l.order = order; });
    },
    onItems(_spaceId, listId, cb) {
      return sub(() => cb(Object.entries(load().items[listId] ?? {})
        .map(([k, v]) => ({ id: k, ...v, priority: asPriority(v.priority), category: v.category ?? '', updatedAt: v.updatedAt ?? v.createdAt, updatedBy: v.updatedBy ?? v.createdBy }))
        .sort((a, b) => a.order - b.order)));
    },
    addItem(c, list, text, priority = 'normal', category = '') {
      mutate((db) => {
        const now = Date.now();
        (db.items[list.id] ??= {})['i_' + id()] = { text: text.trim(), done: false, doneBy: null, doneAt: null, createdBy: c.user.username, createdAt: now, order: now + Math.random(), remindAt: null, priority, category, updatedAt: now, updatedBy: c.user.username };
        recount(db, c.spaceId, list.id, c.user.username);
        log(db, c, list, 'item_added', text.trim());
      });
    },
    editItem(c, list, item, text) {
      mutate((db) => {
        const it = db.items[list.id]?.[item.id];
        if (it) Object.assign(it, { text: text.trim(), updatedAt: Date.now(), updatedBy: c.user.username });
        const r = db.reminders[c.spaceId]?.[item.id];
        if (r) r.text = text.trim();
        recount(db, c.spaceId, list.id, c.user.username);
        log(db, c, list, 'item_edited', text.trim());
      });
    },
    setItemDone(c, list, item, done) {
      mutate((db) => {
        const it = db.items[list.id]?.[item.id];
        const t = { updatedAt: Date.now(), updatedBy: c.user.username };
        if (it) Object.assign(it, done ? { done: true, doneBy: c.user.username, doneAt: Date.now(), remindAt: null, ...t } : { done: false, doneBy: null, doneAt: null, ...t });
        if (done) delete db.reminders[c.spaceId]?.[item.id];
        recount(db, c.spaceId, list.id, c.user.username);
        log(db, c, list, done ? 'item_done' : 'item_undone', item.text);
      });
    },
    deleteItems(c, list, items) {
      mutate((db) => {
        for (const i of items) { delete db.items[list.id]?.[i.id]; delete db.reminders[c.spaceId]?.[i.id]; }
        recount(db, c.spaceId, list.id, c.user.username);
        log(db, c, list, 'items_deleted', items.length === 1 ? items[0].text : String(items.length));
      });
    },
    restoreItems(c, list, items) {
      mutate((db) => {
        const its = (db.items[list.id] ??= {});
        for (const { id: iid, ...v } of items) its[iid] = v;
        recount(db, c.spaceId, list.id, c.user.username);
        restoreReminders(db, c, list, items);
        log(db, c, list, 'items_restored', items.length === 1 ? items[0].text : String(items.length));
      });
    },
    uncheckAll(c, list, items) {
      const n = items.filter((i) => i.done).length;
      mutate((db) => {
        for (const it of Object.values(db.items[list.id] ?? {})) if (it.done) Object.assign(it, { done: false, doneBy: null, doneAt: null, updatedAt: Date.now(), updatedBy: c.user.username });
        recount(db, c.spaceId, list.id, c.user.username);
        log(db, c, list, 'unchecked_all', String(n));
      });
    },
    setPriority(c, list, item, priority, order) {
      mutate((db) => {
        const it = db.items[list.id]?.[item.id];
        if (!it || it.priority === priority) return;
        Object.assign(it, { priority, updatedAt: Date.now(), updatedBy: c.user.username }, order != null ? { order } : {});
        recount(db, c.spaceId, list.id, c.user.username);
        log(db, c, list, 'priority_set', `${priority}:${item.text}`);
      });
    },
    setCategory(c, list, item, category, order) {
      mutate((db) => {
        const it = db.items[list.id]?.[item.id];
        if (!it) return;
        Object.assign(it, { category: category?.id ?? '', updatedAt: Date.now(), updatedBy: c.user.username }, order != null ? { order } : {});
        recount(db, c.spaceId, list.id, c.user.username);
        log(db, c, list, 'category_set', `${category?.name ?? ''}\n${item.text}`);
      });
    },
    reorderItem(_c, listId, itemId, order) {
      mutate((db) => { const it = db.items[listId]?.[itemId]; if (it) it.order = order; });
    },
    setReminder(c, list, item, at) {
      mutate((db) => {
        const it = db.items[list.id]?.[item.id];
        if (it) it.remindAt = at;
        const rs = (db.reminders[c.spaceId] ??= {});
        if (at == null) delete rs[item.id];
        else { rs[item.id] = { listId: list.id, listName: list.name, text: item.text, at, by: c.user.username }; log(db, c, list, 'reminder_set', item.text); }
      });
    },
    repairCounts() { /* fake backend recounts exactly on every write */ },
    onActivity(spaceId, cb) {
      return sub(() => { const db = load(); cb(isMember(db, spaceId) ? (db.activity?.[spaceId] ?? []).slice(0, 300) : []); });
    },
    sendNudge(c, list, message) {
      const nid = 'n_' + id();
      mutate((db) => {
        (db.nudges[c.spaceId] ??= []).unshift({
          id: nid, from: c.user.username, fromUid: c.user.uid, listId: list.id, listName: list.name,
          left: Math.max(0, list.total - list.doneCount), message: message.trim().slice(0, 300), at: Date.now(), readBy: [c.user.uid],
        });
        log(db, c, list, 'nudged', message.trim());
      });
      return nid;
    },
    onNudges(spaceId, cb) {
      return sub(() => { const db = load(); cb(isMember(db, spaceId) ? (db.nudges?.[spaceId] ?? []).slice(0, 50) : []); });
    },
    markNudgeRead(c, nudgeId) {
      mutate((db) => {
        const n = db.nudges[c.spaceId]?.find((x) => x.id === nudgeId);
        if (n && !n.readBy.includes(c.user.uid)) n.readBy.push(c.user.uid);
      });
    },
    registerPushToken() { /* no push in the browser stand-in */ },
    onReminders(spaceId, cb) {
      return sub(() => cb(Object.entries(load().reminders?.[spaceId] ?? {}).map(([k, v]) => ({ itemId: k, ...v }))));
    },
  };
}

function log(db: DB, c: Ctx, list: ListRef, type: ActivityType, text = '') {
  (db.activity[c.spaceId] ??= []).unshift({ id: 'a_' + Math.random().toString(36).slice(2, 10), type, by: c.user.username, at: Date.now(), listId: list.id, listName: list.name, text });
  db.activity[c.spaceId].length = Math.min(db.activity[c.spaceId].length, 400);
}

function restoreReminders(db: DB, c: Ctx, list: ListRef, items: Item[]) {
  const rs = (db.reminders[c.spaceId] ??= {});
  for (const i of items) if (i.remindAt && i.remindAt > Date.now() && !i.done) rs[i.id] = { listId: list.id, listName: list.name, text: i.text, at: i.remindAt, by: c.user.username };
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
