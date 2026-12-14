// Push notifications for nudges (Firebase Cloud Messaging). Only switched on in builds that have
// google-services.json and a nudge worker; otherwise nudges still show in the in-app inbox.
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { PUSH_ENABLED } from './push-config';

export interface NudgeTap { nudgeId?: string; listId?: string; spaceId?: string }

export function initPush(onToken: (token: string) => void, onTap: (t: NudgeTap) => void): () => void {
  if (!PUSH_ENABLED || !Capacitor.isNativePlatform()) return () => {};
  const handles = [
    PushNotifications.addListener('registration', (t) => onToken(t.value)),
    PushNotifications.addListener('registrationError', (e) => console.warn('[push] registration failed', JSON.stringify(e))),
    PushNotifications.addListener('pushNotificationActionPerformed', (a) => onTap(a.notification.data ?? {})),
  ];
  (async () => {
    try {
      let p = await PushNotifications.checkPermissions();
      if (p.receive === 'prompt' || p.receive === 'prompt-with-rationale') p = await PushNotifications.requestPermissions();
      if (p.receive !== 'granted') { console.info('[push] permission', p.receive); return; }
      await PushNotifications.createChannel({ id: 'nudges', name: 'Nudges', description: 'When someone nudges you about a list', importance: 4, vibration: true });
      await PushNotifications.register();
    } catch (e) {
      console.warn('[push] setup failed', e);
    }
  })();
  return () => handles.forEach((h) => h.then((x) => x.remove()));
}
