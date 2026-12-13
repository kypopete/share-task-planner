// When you last looked at each list (on this phone), to show what the other person changed since.
const key = (spaceId: string, uid: string) => `list-seen-${spaceId}-${uid}`;
export type Seen = Record<string, number>;
/** Key holding when this phone first tracked anything (lists never opened count as seen then). */
export const FIRST_RUN = '__first';
/** When you last saw a list's changes: when you last left it, else this phone's first run. */
export const seenAtFor = (seen: Seen, listId: string) => seen[listId] ?? seen[FIRST_RUN] ?? 0;

export function loadSeen(spaceId: string, uid: string): Seen | null {
  try { return JSON.parse(localStorage.getItem(key(spaceId, uid)) ?? 'null'); } catch { return null; }
}
export function saveSeen(spaceId: string, uid: string, seen: Seen) {
  localStorage.setItem(key(spaceId, uid), JSON.stringify(seen));
}
