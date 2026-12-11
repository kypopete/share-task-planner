// A list whose rows can be long-pressed and dragged into a new order, and/or swiped
// (right / left) to trigger an action. Works with touch and mouse; normal vertical
// scrolling still works because nothing happens until a gesture is clearly recognised.
import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { buzz, orderBetween } from './util';

const LONG_PRESS_MS = 380;
const SWIPE_TRIGGER = 90; // px
const SLOP = 10; // px of movement before we decide what the finger is doing

interface Sortable { id: string; order: number }

interface Props<T extends Sortable> {
  items: T[];
  render: (item: T) => ComponentChildren;
  rowProps?: (item: T) => Record<string, unknown>;
  class?: string;
  testId?: string;
  /** Long-press and drag to reorder; called with the dragged item's new sort key. */
  onMove?: (item: T, order: number) => void;
  swipeRight?: { label: ComponentChildren; run: (item: T) => void };
  swipeLeft?: { label: ComponentChildren; run: (item: T) => void };
}

type Mode = 'idle' | 'pending' | 'swipe' | 'drag' | 'scroll';

export function GestureList<T extends Sortable>({ items, render, rowProps, class: cls, testId, onMove, swipeRight, swipeLeft }: Props<T>) {
  const ul = useRef<HTMLUListElement>(null);
  const g = useRef({
    mode: 'idle' as Mode, item: null as T | null, li: null as HTMLLIElement | null, fg: null as HTMLElement | null,
    x0: 0, y0: 0, dx: 0, dy: 0, pid: 0, timer: 0 as unknown as ReturnType<typeof setTimeout>,
    rows: [] as { li: HTMLLIElement; mid: number; h: number }[], from: 0, to: 0, gap: 8, swallowClick: false,
  });

  // Stop the page scrolling while a swipe or drag is in progress (needs a non-passive listener).
  useEffect(() => {
    const el = ul.current;
    if (!el) return;
    const block = (e: TouchEvent) => { if (g.current.mode === 'drag' || g.current.mode === 'swipe') e.preventDefault(); };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, []);

  const lis = () => Array.from(ul.current?.children ?? []) as HTMLLIElement[];

  function reset(animate: boolean) {
    const s = g.current;
    clearTimeout(s.timer);
    if (s.fg) {
      s.fg.style.transition = animate ? 'transform .18s ease-out' : '';
      s.fg.style.transform = '';
    }
    for (const li of lis()) { li.style.transform = ''; li.style.transition = ''; li.classList.remove('dragging', 'armed'); delete li.dataset.swipe; }
    s.mode = 'idle'; s.item = null; s.li = null; s.fg = null;
  }

  function beginDrag() {
    const s = g.current;
    if (s.mode !== 'pending' || !s.li) return;
    s.mode = 'drag';
    s.swallowClick = true;
    buzz(true);
    try { s.li.setPointerCapture(s.pid); } catch { /* pointer already gone */ }
    const all = lis();
    s.rows = all.map((li) => { const r = li.getBoundingClientRect(); return { li, mid: r.top + r.height / 2, h: r.height }; });
    s.from = s.to = all.indexOf(s.li);
    s.gap = parseFloat(getComputedStyle(ul.current!).rowGap) || 8;
    s.li.classList.add('dragging');
    for (const li of all) if (li !== s.li) li.style.transition = 'transform .15s ease-out';
  }

  function onDown(e: PointerEvent, item: T) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('input, textarea, [data-nogesture]')) return;
    const s = g.current;
    reset(false);
    const li = e.currentTarget as HTMLLIElement;
    Object.assign(s, { mode: 'pending', item, li, fg: li.querySelector('.srow-fg'), x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, pid: e.pointerId, swallowClick: false });
    if (onMove) s.timer = setTimeout(beginDrag, LONG_PRESS_MS);
  }

  function onMovePtr(e: PointerEvent) {
    const s = g.current;
    if (s.mode === 'idle' || s.mode === 'scroll' || !s.li) return;
    s.dx = e.clientX - s.x0;
    s.dy = e.clientY - s.y0;

    if (s.mode === 'pending') {
      const horizontal = Math.abs(s.dx) > SLOP && Math.abs(s.dx) > Math.abs(s.dy) * 1.3;
      if (horizontal && (swipeRight || swipeLeft)) {
        clearTimeout(s.timer);
        s.mode = 'swipe';
        s.swallowClick = true;
        try { s.li.setPointerCapture(s.pid); } catch { /* ignore */ }
      } else if (Math.hypot(s.dx, s.dy) > SLOP) {
        clearTimeout(s.timer);
        s.mode = 'scroll';
        return;
      } else return;
    }

    if (s.mode === 'swipe' && s.fg) {
      let dx = s.dx;
      if (dx > 0 && !swipeRight) dx = 0;
      if (dx < 0 && !swipeLeft) dx = 0;
      s.fg.style.transition = '';
      s.fg.style.transform = `translateX(${dx}px)`;
      if (dx === 0) delete s.li.dataset.swipe; else s.li.dataset.swipe = dx > 0 ? 'right' : 'left';
      const armed = Math.abs(dx) > SWIPE_TRIGGER;
      if (armed && !s.li.classList.contains('armed')) buzz();
      s.li.classList.toggle('armed', armed);
    }

    if (s.mode === 'drag') {
      e.preventDefault();
      const me = s.rows[s.from];
      s.li.style.transform = `translateY(${s.dy}px)`;
      const centre = me.mid + s.dy;
      let to = 0;
      s.rows.forEach((r, i) => { if (i !== s.from && r.mid < centre) to++; });
      s.to = to;
      const shift = me.h + s.gap;
      s.rows.forEach((r, i) => {
        if (i === s.from) return;
        let y = 0;
        if (s.from < s.to && i > s.from && i <= s.to) y = -shift;
        if (s.to < s.from && i >= s.to && i < s.from) y = shift;
        r.li.style.transform = y ? `translateY(${y}px)` : '';
      });
    }
  }

  function onUp() {
    const s = g.current;
    const item = s.item;
    if (s.mode === 'swipe' && item) {
      if (s.dx > SWIPE_TRIGGER && swipeRight) swipeRight.run(item);
      else if (s.dx < -SWIPE_TRIGGER && swipeLeft) swipeLeft.run(item);
    }
    if (s.mode === 'drag' && item && onMove && s.to !== s.from) {
      const rest = items.filter((x) => x.id !== item.id);
      onMove(item, orderBetween(rest[s.to - 1]?.order, rest[s.to]?.order));
    }
    reset(s.mode === 'swipe');
  }

  return (
    <ul ref={ul} class={cls} data-testid={testId}>
      {items.map((item) => (
        <li key={item.id} class={`srow ${swipeRight || swipeLeft ? 'swipeable' : ''} ${onMove ? 'sortable' : ''}`} {...(rowProps?.(item) ?? {})}
          onPointerDown={(e) => onDown(e as unknown as PointerEvent, item)}
          onPointerMove={(e) => onMovePtr(e as unknown as PointerEvent)}
          onPointerUp={onUp}
          onPointerCancel={() => reset(true)}
          onContextMenu={(e) => { if (onMove) e.preventDefault(); }}
          onClickCapture={(e) => { if (g.current.swallowClick) { e.stopPropagation(); e.preventDefault(); g.current.swallowClick = false; } }}>
          {(swipeRight || swipeLeft) && (
            <div class="srow-bg" aria-hidden="true">
              <span class="srow-right">{swipeRight?.label}</span>
              <span class="srow-left">{swipeLeft?.label}</span>
            </div>
          )}
          <div class="srow-fg">{render(item)}</div>
        </li>
      ))}
    </ul>
  );
}
