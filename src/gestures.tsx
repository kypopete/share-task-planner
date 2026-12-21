// A list whose rows can be long-pressed and dragged into a new order, and/or swiped
// (right / left) to trigger an action. Works with touch and mouse; normal vertical
// scrolling still works because nothing happens until a gesture is clearly recognised.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { buzz, orderBetween } from './util';

const LONG_PRESS_MS = 380;
const SWIPE_TRIGGER = 90; // px
const SLOP = 10; // px of movement before we decide what the finger is doing
const PANEL_SPACE = 10; // px between section panels
const PANEL_PAD = 14; // px of panel below its last row

interface Sortable { id: string; order: number }

// While something is being dragged, the + button turns into a bin (any element with data-bin).
export interface BinState { active: boolean; over: boolean }
let binState: BinState = { active: false, over: false };
const binListeners = new Set<(s: BinState) => void>();
function setBin(next: BinState) {
  if (next.active === binState.active && next.over === binState.over) return;
  binState = next;
  binListeners.forEach((l) => l(next));
}
export function useBinState() {
  const [s, set] = useState(binState);
  useEffect(() => { binListeners.add(set); return () => { binListeners.delete(set); }; }, []);
  return s;
}

interface Props<T extends Sortable> {
  items: T[];
  render: (item: T) => ComponentChildren;
  rowProps?: (item: T) => Record<string, unknown>;
  class?: string;
  testId?: string;
  /** Long-press and drag to reorder; called with the dragged item's new sort key (and, in a
   *  sectioned list, the section it was dropped in). */
  onMove?: (item: T, order: number, section?: string) => void;
  /** Sectioned list: returns a section key for header rows (null for normal rows). Each section is
   *  drawn as a panel behind its rows; rows can be dragged between sections. The first row must be
   *  a header. */
  section?: (item: T) => string | null;
  /** Extra props (class, style) for a section's panel; default is class `panel-<key>`. */
  panelProps?: (header: T) => { class?: string; style?: Record<string, string> };
  swipeRight?: { label: ComponentChildren; run: (item: T) => void };
  swipeLeft?: { label: ComponentChildren; run: (item: T) => void };
  /** Dropping a dragged row on the bin (the + button while dragging) calls this. */
  onBin?: (item: T) => void;
}

type Mode = 'idle' | 'pending' | 'swipe' | 'drag' | 'scroll';

export function GestureList<T extends Sortable>({ items, render, rowProps, class: cls, testId, onMove, swipeRight, swipeLeft, onBin, section, panelProps }: Props<T>) {
  const ul = useRef<HTMLUListElement>(null);
  const panels = useRef<HTMLDivElement>(null);
  const g = useRef({
    mode: 'idle' as Mode, item: null as T | null, li: null as HTMLLIElement | null, fg: null as HTMLElement | null,
    x0: 0, y0: 0, dx: 0, dy: 0, pid: 0, timer: 0 as unknown as ReturnType<typeof setTimeout>,
    rows: [] as { li: HTMLLIElement; top: number; mid: number; h: number }[], from: 0, to: 0, gap: 8, swallowClick: false,
    bin: null as DOMRect | null, overBin: false, rect: null as DOMRect | null,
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

  /** Size each section's panel to span its header and rows. `shift(i)` is how far row i is
   *  currently being moved by a drag, so panels grow and shrink as rows move between them. */
  function layoutPanels(rows: { li: HTMLLIElement; top: number; h: number }[], shift: (i: number) => number = () => 0) {
    const box = panels.current;
    if (!box || !section || !rows.length) return;
    const origin = box.getBoundingClientRect().top;
    // read headers from the DOM: this also runs from a ResizeObserver that may hold older props
    const heads = rows.map((r, i) => (r.li.classList.contains('section-head') ? i : -1)).filter((i) => i >= 0);
    const last = rows[rows.length - 1];
    heads.forEach((hi, k) => {
      const el = box.children[k] as HTMLElement | undefined;
      if (!el || !rows[hi]) return;
      const top = rows[hi].top + shift(hi) - origin;
      const next = heads[k + 1];
      const bottom = next != null ? rows[next].top + shift(next) - PANEL_SPACE - origin : last.top + last.h + PANEL_PAD - origin;
      el.style.top = `${top}px`;
      el.style.height = `${Math.max(0, bottom - top)}px`;
    });
  }
  const measure = () => lis().map((li) => { const r = li.getBoundingClientRect(); return { li, top: r.top, mid: r.top + r.height / 2, h: r.height }; });
  useLayoutEffect(() => { if (section && g.current.mode !== 'drag') layoutPanels(measure()); });
  useEffect(() => {
    if (!section) return;
    const relayout = () => { if (g.current.mode !== 'drag') layoutPanels(measure()); };
    const ro = new ResizeObserver(relayout);
    if (ul.current) ro.observe(ul.current);
    return () => ro.disconnect();
  }, [!!section]);

  function reset(animate: boolean) {
    const s = g.current;
    clearTimeout(s.timer);
    if (s.fg) {
      s.fg.style.transition = animate ? 'transform .18s ease-out' : '';
      s.fg.style.transform = '';
    }
    for (const li of lis()) { li.style.transform = ''; li.style.transition = ''; li.classList.remove('dragging', 'armed', 'to-bin'); delete li.dataset.swipe; }
    s.mode = 'idle'; s.item = null; s.li = null; s.fg = null; s.overBin = false; s.bin = null;
    setBin({ active: false, over: false });
  }

  function beginDrag() {
    const s = g.current;
    if (s.mode !== 'pending' || !s.li) return;
    s.mode = 'drag';
    s.swallowClick = true;
    buzz(true);
    try { s.li.setPointerCapture(s.pid); } catch { /* pointer already gone */ }
    const all = lis();
    s.rows = measure();
    s.from = s.to = all.indexOf(s.li);
    s.rect = s.li.getBoundingClientRect();
    s.gap = parseFloat(getComputedStyle(ul.current!).rowGap) || 8;
    s.li.classList.add('dragging');
    for (const li of all) if (li !== s.li) li.style.transition = 'transform .15s ease-out';
    if (onBin) {
      setBin({ active: true, over: false });
      // measure after the + has turned into the bin
      requestAnimationFrame(() => { s.bin = document.querySelector('[data-bin]')?.getBoundingClientRect() ?? null; });
    }
  }

  function onDown(e: PointerEvent, item: T) {
    if (e.button !== 0) return;
    if (section?.(item) != null) return; // headers stay put
    if ((e.target as HTMLElement).closest('input, textarea, [data-nogesture]')) return;
    const s = g.current;
    reset(false);
    const li = e.currentTarget as HTMLLIElement;
    Object.assign(s, { mode: 'pending', item, li, fg: li.querySelector('.srow-fg'), x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, pid: e.pointerId, swallowClick: false });
    if (onMove || onBin) s.timer = setTimeout(beginDrag, LONG_PRESS_MS);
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
      const b = s.bin;
      const over = !!(onBin && b && e.clientX > b.left - 28 && e.clientX < b.right + 28 && e.clientY > b.top - 28 && e.clientY < b.bottom + 28);
      if (over !== s.overBin) { s.overBin = over; if (over) buzz(true); setBin({ active: true, over }); s.li.classList.toggle('to-bin', over); }
      if (over && b && s.rect) {
        // snap into the middle of the bin and shrink, as if dropping in
        const tx = b.left + b.width / 2 - (s.rect.left + s.rect.width / 2);
        const ty = b.top + b.height / 2 - (s.rect.top + s.rect.height / 2);
        s.li.style.transform = `translate(${tx}px, ${ty}px) scale(0.25)`;
      } else {
        // follow the finger (sideways too when there's a bin to aim for)
        s.li.style.transform = `translate(${onBin ? s.dx : 0}px, ${s.dy}px)`;
      }
      const centre = me.mid + s.dy;
      let to = 0;
      s.rows.forEach((r, i) => { if (i !== s.from && r.mid < centre) to++; });
      if (section && to === 0) to = 1; // nothing goes above the first section's header
      const next = over ? s.from : to;
      if (next !== s.to) buzz(); // a detent tick each time the row passes another
      s.to = next;
      const shift = me.h + s.gap;
      const yOf = (i: number) => {
        if (i === s.from) return 0;
        if (s.from < s.to && i > s.from && i <= s.to) return -shift;
        if (s.to < s.from && i >= s.to && i < s.from) return shift;
        return 0;
      };
      s.rows.forEach((r, i) => {
        if (i === s.from) return;
        const y = yOf(i);
        r.li.style.transform = y ? `translateY(${y}px)` : '';
      });
      layoutPanels(s.rows, yOf);
    }
  }

  function onUp() {
    const s = g.current;
    const item = s.item;
    if (s.mode === 'swipe' && item) {
      if (s.dx > SWIPE_TRIGGER && swipeRight) swipeRight.run(item);
      else if (s.dx < -SWIPE_TRIGGER && swipeLeft) swipeLeft.run(item);
    }
    if (s.mode === 'drag' && item && s.overBin && onBin) onBin(item);
    else if (s.mode === 'drag' && item && onMove && s.to !== s.from) {
      const rest = items.filter((x) => x.id !== item.id);
      if (section) {
        // the section is the nearest header above the drop point; neighbours from that section only
        let key = '';
        for (let i = s.to - 1; i >= 0; i--) { const k = section(rest[i]); if (k != null) { key = k; break; } }
        const before = rest[s.to - 1], after = rest[s.to];
        const ord = (x: T | undefined) => (x && section(x) == null ? x.order : undefined);
        onMove(item, orderBetween(ord(before), ord(after)), key);
      } else onMove(item, orderBetween(rest[s.to - 1]?.order, rest[s.to]?.order));
    }
    const wasDrag = s.mode === 'drag';
    reset(s.mode === 'swipe');
    if (wasDrag && section) layoutPanels(measure());
  }

  const list = (
    <ul ref={ul} class={`${cls ?? ''} ${section ? 'sectioned' : ''}`} data-testid={testId}>
      {items.map((item) => section?.(item) != null ? (
        <li key={item.id} class="srow section-head" {...(rowProps?.(item) ?? {})}>{render(item)}</li>
      ) : (
        <li key={item.id} class={`srow ${swipeRight || swipeLeft ? 'swipeable' : ''} ${onMove || onBin ? 'sortable' : ''}`} {...(rowProps?.(item) ?? {})}
          onPointerDown={(e) => onDown(e as unknown as PointerEvent, item)}
          onPointerMove={(e) => onMovePtr(e as unknown as PointerEvent)}
          onPointerUp={onUp}
          onPointerCancel={() => reset(true)}
          onContextMenu={(e) => { if (onMove || onBin) e.preventDefault(); }}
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
  if (!section) return list;
  return (
    <div class="sections">
      <div class="panels" ref={panels} aria-hidden="true">
        {items.filter((it) => section(it) != null).map((it) => {
          const { class: pc = `panel-${section(it)}`, style } = panelProps?.(it) ?? {};
          return <div key={it.id} class={`panel ${pc}`} style={style} />;
        })}
      </div>
      {list}
    </div>
  );
}
