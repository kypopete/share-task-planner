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
        extra: { listId: r.listId },
      })),
    });
    console.info(`[reminders] scheduled ${result.notifications.length}`);
  } catch (e) {
    console.warn('reminder sync failed', e);
  }
}

/** Tapping a reminder opens its list. */
export function onReminderTapped(open: (listId: string) => void): () => void {
  if (!native) return () => {};
  const h = LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
    const listId = a.notification.extra?.listId;
    if (typeof listId === 'string') open(listId);
  });
  return () => { h.then((x) => x.remove()); };
}
