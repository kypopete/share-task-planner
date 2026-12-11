import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

export const GRADIENTS = ['sunset', 'teal', 'magenta', 'indigo', 'sky', 'lime'];
export const gradientOf = (color: number) => GRADIENTS[color % GRADIENTS.length];

export function timeAgo(ms: number) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

const DAY = 86_400_000;
const startOfDay = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "Today", "Yesterday", "Tue 9 Dec" */
export function dayLabel(ms: number) {
  const diff = Math.round((startOfDay(Date.now()) - startOfDay(ms)) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff === -1) return 'Tomorrow';
  return new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "14:30", "Tomorrow 09:00", "Tue 9 Dec 18:00" */
export function whenLabel(ms: number) {
  const day = dayLabel(ms);
  return day === 'Today' ? hhmm(ms) : `${day} ${hhmm(ms)}`;
}

/** Sort key for an item dropped between two neighbours. */
export function orderBetween(before: number | undefined, after: number | undefined) {
  if (before !== undefined && after !== undefined) return (before + after) / 2;
  if (before !== undefined) return before + 1000;
  if (after !== undefined) return after - 1000;
  return Date.now();
}

/** A short tap on the phone's vibration motor (tick, long-press). */
export function buzz(strong = false) {
  if (Capacitor.isNativePlatform()) Haptics.impact({ style: strong ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {});
  else navigator.vibrate?.(strong ? 20 : 10);
}
