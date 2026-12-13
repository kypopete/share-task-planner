// Touch feel (from the BloodSugars app): haptics for presses, detents and outcomes, plus the
// squash-and-spring press animation on every button and card.
import { Capacitor, registerPlugin } from '@capacitor/core';

type Feel = 'tick' | 'click' | 'success' | 'celebrate' | 'error';
const Tactile = registerPlugin<Record<Feel, () => Promise<void>>>('Tactile');
const WEB: Record<Feel, number | number[]> = { tick: 8, click: 18, success: [12, 50, 25], celebrate: [15, 50, 25, 60, 30], error: [40, 80, 40] };

/** Play a haptic: tick (press/detent), click (snap), success (done), celebrate (list finished), error. */
export function feel(kind: Feel) {
  if (Capacitor.isNativePlatform()) Tactile[kind]().catch(() => {});
  else navigator.vibrate?.(WEB[kind]);
}

// ── Press: quick squash with a tick on touch; bouncy overshoot on release. Even a very quick tap
// plays the whole squash, so it never feels dead. Uses the `scale` property via the Web Animations
// API, so it never fights an element's own transform or transitions.
const PRESSABLE = 'button:not(:disabled), .card, [data-press]';
const SQUASH_MS = 90;
const MOVE_CANCEL = 10;

/** A damped spring (ratio .38, stiffness 520 — the BloodSugars values) sampled as a CSS linear() easing. */
function springEasing() {
  const k = 520, c = 2 * 0.38 * Math.sqrt(k), dt = 1 / 600;
  let x = 0, v = 0;
  const pts: string[] = [];
  for (let i = 0, t = 0; i <= 36; i++) {
    const target = (i / 36) * 0.6;
    for (; t < target; t += dt) { v += (k * (1 - x) - c * v) * dt; x += v * dt; }
    pts.push(x.toFixed(3));
  }
  pts[pts.length - 1] = '1';
  return `linear(${pts.join(', ')})`;
}
const SPRING = typeof CSS !== 'undefined' && CSS.supports?.('transition-timing-function', 'linear(0, 1)') ? springEasing() : 'cubic-bezier(.34, 1.56, .64, 1)';

const depth = (el: Element) => (el.classList.contains('fab') ? 0.9 : el.classList.contains('card') || el.closest('.items') ? 0.97 : 0.94);

export function installPressFeel() {
  let cur: { el: HTMLElement; x: number; y: number; at: number; to: number; hold: Animation } | null = null;
  const release = () => {
    if (!cur) return;
    const { el, at, to, hold } = cur;
    cur = null;
    setTimeout(() => {
      el.animate([{ scale: String(to) }, { scale: '1' }], { duration: 600, easing: SPRING });
      hold.cancel();
    }, Math.max(0, SQUASH_MS - (performance.now() - at)));
  };
  document.addEventListener('pointerdown', (e) => {
    const el = (e.target as Element | null)?.closest<HTMLElement>(PRESSABLE);
    if (!el || e.button !== 0) return;
    release();
    const to = depth(el);
    const hold = el.animate([{ scale: '1' }, { scale: String(to) }], { duration: SQUASH_MS, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' });
    cur = { el, x: e.clientX, y: e.clientY, at: performance.now(), to, hold };
    feel('tick');
  }, { capture: true, passive: true });
  // a drag, swipe or scroll isn't a press: spring back as soon as the finger travels
  document.addEventListener('pointermove', (e) => {
    if (cur && Math.hypot(e.clientX - cur.x, e.clientY - cur.y) > MOVE_CANCEL) release();
  }, { capture: true, passive: true });
  for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, release, { capture: true, passive: true });
}
