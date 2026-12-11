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
}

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
  onConnection(cb: (online: boolean) => void): Unsub;

  createSpace(user: SessionUser, name: string): Promise<void>;
  joinSpace(user: SessionUser, code: string): Promise<void>;
  onSpace(spaceId: string, cb: (s: Space | null) => void): Unsub;
  renameSpace(spaceId: string, name: string): Promise<void>;

  onLists(spaceId: string, cb: (lists: TaskList[]) => void): Unsub;
  createList(spaceId: string, user: SessionUser, name: string, color: number): Promise<string>;
  renameList(spaceId: string, listId: string, user: SessionUser, name: string): Promise<void>;
  deleteList(spaceId: string, listId: string): Promise<void>;

  onItems(spaceId: string, listId: string, cb: (items: Item[]) => void): Unsub;
  addItem(spaceId: string, listId: string, user: SessionUser, text: string): Promise<void>;
  editItem(spaceId: string, listId: string, user: SessionUser, itemId: string, text: string): Promise<void>;
  setItemDone(spaceId: string, listId: string, user: SessionUser, item: Item, done: boolean): Promise<void>;
  deleteItem(spaceId: string, listId: string, user: SessionUser, item: Item): Promise<void>;
  clearCompleted(spaceId: string, listId: string, user: SessionUser, items: Item[]): Promise<void>;
  /** Overwrite a list's cached counts (they can drift if two people tick the same item at once). */
  repairCounts(spaceId: string, listId: string, total: number, doneCount: number): void;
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
  if (code.includes('popup-closed') || code.includes('cancelled-popup')) return '';
  if (msg.startsWith('GOOGLE_CANCELLED')) return '';
  if (msg.startsWith('GOOGLE_STATUS_10')) return `Google says the app isn’t registered (DEVELOPER_ERROR): the package name or SHA-1 doesn’t match an Android client in Google Cloud. ${msg.slice(17)}`;
  if (msg.startsWith('GOOGLE_STATUS_7')) return 'No connection to Google. Check your internet and try again.';
  if (msg.startsWith('GOOGLE_STATUS_')) return `Google sign-in failed: ${msg.slice(msg.indexOf(' ') + 1)}`;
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
