// When you last looked at each list (on this phone), to show what the other person changed since.
const key = (spaceId: string, uid: string) => `list-seen-${spaceId}-${uid}`;
export type Seen = Record<string, number>;

export function loadSeen(spaceId: string, uid: string): Seen | null {
  try { return JSON.parse(localStorage.getItem(key(spaceId, uid)) ?? 'null'); } catch { return null; }
}
export function saveSeen(spaceId: string, uid: string, seen: Seen) {
  localStorage.setItem(key(spaceId, uid), JSON.stringify(seen));
}
