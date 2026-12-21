export type Unsub = () => void;

export interface SessionUser {
  uid: string;
  username: string;
}

export interface Profile {
  username: string;
  spaceId: string | null;
}

export interface Space {
  id: string;
  name: string;
  ownerId: string;
  members: string[];
  memberNames: Record<string, string>;
  inviteCode: string;
  /** Emoji and gradient for the space's panel. */
  icon: string;
  color: number;
}

export interface TaskList {
  id: string;
  name: string;
  color: number;
  total: number;
  doneCount: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
  /** Sort key; lists made before reordering existed fall back to createdAt. */
  order: number;
  /** Emoji shown on the list card ('' = none). */
  icon: string;
  /** Shared reminder for the whole list (ms). */
  remindAt: number | null;
  /** Optional end date: local midnight of the day it's due (ms), or null. */
  dueAt: number | null;
  /** High / Normal / Low panels — off unless turned on for this list. */
  priorities: boolean;
  /** Custom category panels — off unless turned on for this list. */
  categoriesOn: boolean;
  /** This list's own categories, in order. Kept while they're switched off. */
  categories: Category[];
}

export interface Category { id: string; name: string; /** Index into CATEGORY_COLORS (util). */ color: number }
export const MAX_CATEGORIES = 20;
/** Tolerate anything odd in stored data. */
export const asCategories = (v: unknown): Category[] => (Array.isArray(v) ? v : [])
  .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
  .map((c) => ({ id: c.id, name: c.name, color: typeof c.color === 'number' ? c.color : 0 }));

/** Leave categories undefined when they weren't edited, so a rename can't undo the other person's category changes. */
export interface ListLook {
  name: string; color: number; icon: string; dueAt?: number | null; priorities?: boolean; categoriesOn?: boolean; categories?: Category[];
}

export interface Item {
  id: string;
  text: string;
  done: boolean;
  doneBy: string | null;
  doneAt: number | null;
  createdBy: string;
  createdAt: number;
  order: number;
  /** Shared reminder time (ms) — both phones get a notification. */
  remindAt: number | null;
  priority: Priority;
  /** Category id, or '' for none (also treat an id the list no longer has as none). */
  category: string;
  /** Last change to this item (add, edit, tick, priority) and who made it. */
  updatedAt: number;
  updatedBy: string;
}

export type Priority = 'high' | 'normal' | 'low';
export const PRIORITIES: Priority[] = ['high', 'normal', 'low'];
export const asPriority = (v: unknown): Priority => (v === 'high' || v === 'low' ? v : 'normal');

/** A message from one member to the others about a list ("can you grab these?"). */
export interface Nudge {
  id: string;
  from: string;
  fromUid: string;
  listId: string;
  listName: string;
  /** Items left to do when it was sent. */
  left: number;
  message: string;
  at: number;
  /** uids who have opened it. */
  readBy: string[];
}

export type ActivityType =
  | 'list_created' | 'list_renamed' | 'list_edited' | 'list_deleted' | 'list_restored'
  | 'item_added' | 'item_edited' | 'item_done' | 'item_undone'
  | 'items_deleted' | 'items_restored' | 'unchecked_all' | 'reminder_set' | 'priority_set' | 'category_set' | 'nudged';

export interface Activity {
  id: string;
  type: ActivityType;
  by: string;
  at: number;
  listId: string;
  listName: string;
  /** Item text, new list name, or a count for bulk actions. */
  text: string;
}

export interface Reminder {
  /** Item id, or `list:<listId>` for a reminder about a whole list. */
  itemId: string;
  listId: string;
  listName: string;
  text: string;
  at: number;
  by: string;
  /** Which space it's from (filled in by the app when it merges every space's reminders). */
  spaceId?: string;
}

export interface SyncState {
  online: boolean;
  /** Changes made on this phone that the server hasn't confirmed yet. */
  pending: number;
  /** When this phone last had confirmed up-to-date data from the server (ms), or null if never. */
  lastSynced: number | null;
}

/** Who is acting, in which space. */
export interface Ctx {
  spaceId: string;
  user: SessionUser;
}
/** Enough of a list to label activity entries. */
export type ListRef = Pick<TaskList, 'id' | 'name'>;

export interface Backend {
  readonly kind: 'firebase' | 'emulator' | 'fake';
  onAuth(cb: (u: SessionUser | null) => void): Unsub;
  signUp(username: string, password: string): Promise<void>;
  signIn(username: string, password: string): Promise<void>;
  /** Google account picker (native on Android). New Google users then pick a username. */
  signInWithGoogle(): Promise<void>;
  /** Reserve a username and create the profile for a signed-in user who has none yet. */
  chooseUsername(uid: string, username: string): Promise<void>;
  signOut(): Promise<void>;
  onProfile(uid: string, cb: (p: Profile | null) => void): Unsub;
  onSyncState(cb: (s: SyncState) => void): Unsub;

  /** Creates a space and makes it your current one. */
  createSpace(user: SessionUser, name: string, look?: { icon: string; color: number }): Promise<void>;
  joinSpace(user: SessionUser, code: string): Promise<void>;
  onSpace(spaceId: string, cb: (s: Space | null) => void): Unsub;
  /** Every space you're in. `confirmed` is false while the list may still be stale (from cache). */
  onSpaces(uid: string, cb: (spaces: Space[], confirmed: boolean) => void): Unsub;
  /** Make another of your spaces the current one (or null: none left). */
  switchSpace(user: SessionUser, spaceId: string | null): Promise<void>;
  /** Delete a space and everything in it, for every member. Needs a connection. */
  deleteSpace(user: SessionUser, space: Space, next: string | null): Promise<void>;
  /** How many lists a space has (null if unknown, e.g. offline). */
  countLists(spaceId: string): Promise<number | null>;
  /** Rename / re-icon / recolour a space. */
  updateSpace(spaceId: string, look: { name: string; icon: string; color: number }): Promise<void>;

  onLists(spaceId: string, cb: (lists: TaskList[]) => void): Unsub;
  createList(c: Ctx, look: ListLook): string;
  /** Change a list's name, look, end date and grouping. Turning priorities on or off puts every item back to Normal, so pass the list's items. */
  updateList(c: Ctx, list: TaskList, look: ListLook, items?: Item[]): void;
  setListReminder(c: Ctx, list: TaskList, at: number | null): void;
  /** Deletes the list and its items; returns the items so the deletion can be undone. */
  deleteList(c: Ctx, list: TaskList): Promise<Item[]>;
  restoreList(c: Ctx, list: TaskList, items: Item[]): void;
  reorderList(c: Ctx, listId: string, order: number): void;

  onItems(spaceId: string, listId: string, cb: (items: Item[]) => void): Unsub;
  addItem(c: Ctx, list: ListRef, text: string, priority?: Priority, category?: string): void;
  /** Change an item's priority (dragging it to another section passes its new sort key too). */
  setPriority(c: Ctx, list: ListRef, item: Item, priority: Priority, order?: number): void;
  /** Move an item to a category (null = none). */
  setCategory(c: Ctx, list: ListRef, item: Item, category: Category | null, order?: number): void;
  editItem(c: Ctx, list: ListRef, item: Item, text: string): void;
  setItemDone(c: Ctx, list: ListRef, item: Item, done: boolean): void;
  /** Delete one item or many (clear completed). Undo with restoreItems. */
  deleteItems(c: Ctx, list: ListRef, items: Item[]): void;
  restoreItems(c: Ctx, list: ListRef, items: Item[]): void;
  uncheckAll(c: Ctx, list: ListRef, items: Item[]): void;
  reorderItem(c: Ctx, listId: string, itemId: string, order: number): void;
  setReminder(c: Ctx, list: ListRef, item: Item, at: number | null): void;
  /** Overwrite a list's cached counts (they can drift if two people tick the same item at once). */
  repairCounts(spaceId: string, listId: string, total: number, doneCount: number): void;

  onActivity(spaceId: string, cb: (a: Activity[]) => void): Unsub;
  onReminders(spaceId: string, cb: (r: Reminder[]) => void): Unsub;

  /** Send a nudge to the other members; returns its id. Queued while offline. */
  sendNudge(c: Ctx, list: TaskList, message: string): string;
  onNudges(spaceId: string, cb: (n: Nudge[]) => void): Unsub;
  markNudgeRead(c: Ctx, nudgeId: string): void;
  /** Remember this phone's push token so nudges reach it when the app is closed. */
  registerPushToken(c: Ctx, token: string): void;
}

export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export function normaliseUsername(u: string) {
  return u.trim().toLowerCase();
}

export function friendlyError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  const msg = (e as Error)?.message ?? String(e);
  if (msg.startsWith('FIREBASE_GOOGLE')) return `Firebase rejected the Google sign-in. Is Google enabled under Authentication → Sign-in method? Details: ${msg.slice(16)}`;
  if (code.includes('email-already-in-use') || msg.includes('USERNAME_TAKEN')) return 'That username is taken.';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found') || msg.includes('BAD_LOGIN'))
    return 'Wrong username or password.';
  if (code.includes('weak-password') || msg.includes('WEAK_PASSWORD')) return 'Password needs at least 6 characters.';
  if (code.includes('network-request-failed')) return 'No connection. Try again when you are online.';
  if (msg.includes('BAD_CODE')) return 'That invite code didn’t work.';
  if (msg.includes('SPACE_FULL')) return 'That space already has its two people, so nobody else can join it.';
  if (code.includes('popup-closed') || code.includes('cancelled-popup')) return '';
  if (msg.startsWith('GOOGLE_CANCELLED')) return '';
  if (msg.startsWith('GOOGLE_NOT_REGISTERED')) return 'Google doesn’t recognise this build of the app: check the package name and SHA-1 on the Android OAuth client in Google Cloud.';
  if (msg.startsWith('GOOGLE_NO_GOOGLE_ACCOUNT')) return `Google offered no account to use (${msg.slice(25)})`;
  if (msg.startsWith('GOOGLE_')) return `Google sign-in failed: ${msg.slice(msg.indexOf(' ') + 1)}`;
  if (code.includes('permission-denied')) return 'The server refused that. Are the latest Firestore rules published?';
  return msg.replace(/^Firebase:\s*/, '');
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeInviteCode(): string {
  const a = new Uint32Array(6);
  crypto.getRandomValues(a);
  return Array.from(a, (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('');
}
