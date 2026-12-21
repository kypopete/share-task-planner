import { feel } from './tactile';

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
export const startOfDay = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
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

/** A short haptic: a light tick, or a firmer click when something snaps into place. */
export function buzz(strong = false) {
  feel(strong ? 'click' : 'tick');
}

/** Whole calendar days from today until the due day (0 = today, negative = overdue). */
export const daysUntil = (dueAt: number) => Math.round((startOfDay(dueAt) - startOfDay(Date.now())) / DAY);
export function dueLabel(dueAt: number) {
  const d = daysUntil(dueAt);
  if (d < 0) return `${-d} ${d === -1 ? 'day' : 'days'} overdue`;
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  return `${d} days left`;
}
export const dateLabel = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
/** 'YYYY-MM-DD' for <input type=date> ⇄ local midnight ms. */
export const toDateInput = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const fromDateInput = (v: string) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

/** "r, g, b" for category panels, dots and tags. */
export const CATEGORY_COLORS = ['110, 231, 192', '88, 160, 255', '190, 130, 255', '255, 120, 180', '255, 163, 64', '240, 220, 90', '80, 210, 230', '255, 100, 100'];
export const categoryStyle = (color: number) => ({ '--cat': CATEGORY_COLORS[color % CATEGORY_COLORS.length] });

/** Gesture hints disappear once you've used the gesture they describe. */
export const hintUsed = (k: string) => localStorage.getItem(`hint-${k}`) === 'used';
export const markHint = (k: string) => localStorage.setItem(`hint-${k}`, 'used');
