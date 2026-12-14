// Shared reminders → local notifications on this phone. Every member's phone schedules
// the same reminders, so both of you get the nudge.
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { Reminder } from './backend';

const native = Capacitor.isNativePlatform();

/** Stable positive 31-bit notification id from an item id. */
function idFor(itemId: string) {
  let h = 0;
  for (let i = 0; i < itemId.length; i++) h = (Math.imul(31, h) + itemId.charCodeAt(i)) | 0;
  return Math.abs(h) || 1;
}

/** Ask for notification permission (Android 13+). Returns false if refused. */
export async function ensureNotifyPermission(): Promise<boolean> {
  if (!native) return true;
  const { display } = await LocalNotifications.checkPermissions();
  if (display === 'granted') return true;
  return (await LocalNotifications.requestPermissions()).display === 'granted';
}

/** Make this phone's scheduled notifications match the shared reminder list. */
export async function syncReminders(reminders: Reminder[]) {
  if (!native) return;
  try {
    const perm = (await LocalNotifications.checkPermissions()).display;
    if (perm !== 'granted') { console.info(`[reminders] not scheduling ${reminders.length}: notification permission is ${perm}`); return; }
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    const future = reminders.filter((r) => r.at > Date.now() + 5000);
    console.info(`[reminders] ${future.length} upcoming of ${reminders.length}`);
    if (!future.length) return;
    const result = await LocalNotifications.schedule({
      notifications: future.map((r) => ({
        id: idFor(r.itemId),
        title: r.text,
        body: `${r.listName} · reminder from ${r.by}`,
        schedule: { at: new Date(r.at), allowWhileIdle: true },
        // Inexact alarm: the default (exact) makes Android open "Alarms & reminders" settings
        // and wait for the user on every sync. A to-do nudge can be a few minutes late.
        isExactNotification: false,
        smallIcon: 'ic_stat_planner',
        extra: { listId: r.listId, spaceId: r.spaceId },
      })),
    });
    console.info(`[reminders] scheduled ${result.notifications.length}`);
  } catch (e) {
    console.warn('reminder sync failed', e);
  }
}

/** Tapping a reminder (or a nudge shown by this phone) passes its extras: listId, nudgeId. */
export function onNotificationTapped(open: (extra: { listId?: string; nudgeId?: string }) => void): () => void {
  if (!native) return () => {};
  const h = LocalNotifications.addListener('localNotificationActionPerformed', (a) => open(a.notification.extra ?? {}));
  return () => { h.then((x) => x.remove()); };
}

/** Show a nudge now, from this phone (used when push isn't set up and the app is in the background). */
export async function showNudgeNow(n: { id: string; from: string; listName: string; left: number; listId: string }) {
  if (!native) return;
  try {
    if ((await LocalNotifications.checkPermissions()).display !== 'granted') return;
    await LocalNotifications.schedule({ notifications: [{
      id: idFor(`nudge:${n.id}`), smallIcon: 'ic_stat_planner', title: `👋 ${n.from} nudged you`, body: nudgeBody(n),
      extra: { nudgeId: n.id, listId: n.listId },
    }] });
  } catch (e) { console.warn('nudge notification failed', e); }
}

/** "Groceries · 3 left · tap to read" — the same wording the push worker uses. */
export const nudgeBody = (n: { listName: string; left: number }) =>
  `${n.listName} · ${n.left ? `${n.left} left to do` : 'all done'} · tap to read the message`;
