// Small shared building blocks: icons, progress ring, bottom sheets.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { CATEGORY_COLORS, categoryStyle, GRADIENTS, dateLabel, daysUntil, dueLabel, fromDateInput, startOfDay, toDateInput, whenLabel } from './util';
import { MAX_CATEGORIES, type Category, type ListLook } from './backend/types';

export function Icon({ name }: { name: string }) {
  const p: Record<string, ComponentChildren> = {
    home: <><path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" /><path d="M9 15.5c1.8 1.4 4.2 1.4 6 0" /></>,
    people: <><circle cx="9" cy="9" r="3.2" /><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6" /><circle cx="16.5" cy="8" r="2.6" /><path d="M15.5 13.2c2.6-.3 4.5 1.2 5 4" /></>,
    clock: <><circle cx="12" cy="12" r="8" /><path d="M12 7.5V12l3 2" /></>,
    gear: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
    plus: <><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>,
    back: <path d="M15 5l-7 7 7 7" />,
    dots: <><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></>,
    check: <path d="M5 12.5l4.2 4.2L19 7" />,
    pen: <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />,
    trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />,
    up: <path d="M6 15l6-6 6 6" />,
    down: <path d="M6 9l6 6 6-6" />,
    tag: <><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h6L20 12.5 12.5 20 4 11.5z" /><circle cx="8.5" cy="8.5" r="1.2" /></>,
    calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="3" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>,
    bell: <><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
    reset: <><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></>,
    wave: <><path d="M8.5 12.5V6.8a1.4 1.4 0 0 1 2.8 0v4.7M11.3 11V5.4a1.4 1.4 0 0 1 2.8 0V11M14.1 11V6.6a1.4 1.4 0 0 1 2.8 0v6.9c0 3.9-2.6 6.5-6 6.5-2.4 0-3.9-1.1-5.1-3l-2.2-3.6a1.4 1.4 0 0 1 2.3-1.6l1.6 2V8.9a1.4 1.4 0 0 1 2.8 0" /><path d="M19 3.5c1 .8 1.6 1.8 1.8 3M4.5 3.8C3.6 4.6 3 5.6 2.8 6.8" /></>,
    inbox: <><path d="M4 13.5 6.2 6a1.5 1.5 0 0 1 1.4-1h8.8a1.5 1.5 0 0 1 1.4 1L20 13.5V18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" /><path d="M4 13.5h4.5l1 2h5l1-2H20" /></>,
    flag: <><path d="M6 21V4" /><path d="M6 4.5h10.5l-2 4 2 4H6" /></>,
    send: <path d="M4.5 12 20 4.5 15.5 20l-3.2-6.3zM12.3 13.7 20 4.5" />,
    cloud: <><path d="M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z" /></>,
    grip: <><circle cx="9" cy="7" r="1" /><circle cx="15" cy="7" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="17" r="1" /><circle cx="15" cy="17" r="1" /></>,
  };
  return <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{p[name]}</svg>;
}

export function GoogleG() {
  return (
    <svg width="22" height="22" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
    </svg>
  );
}

/** Progress ring; a full ring shows a tick. */
export function Ring({ value, size = 64 }: { value: number; size?: number }) {
  const r = 26, c = 2 * Math.PI * r;
  const full = value >= 1;
  return (
    <svg class="ring" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r={r} fill={full ? '#fff' : 'none'} stroke="rgba(255,255,255,.25)" stroke-width="7" />
      {!full && <circle cx="32" cy="32" r={r} fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"
        stroke-dasharray={`${c * value} ${c}`} transform="rotate(-90 32 32)" />}
      {full && <path d="M21 33l7.5 7.5L44 25" fill="none" stroke="#1a1030" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />}
    </svg>
  );
}

/**
 * Days until a list's end date: the number, with a ring that drains from when the list was made
 * to the end of the due day. Turns amber in the last week, orange on the last day, red when late.
 */
export function Countdown({ dueAt, from, size = 46 }: { dueAt: number; from: number; size?: number }) {
  const days = daysUntil(dueAt);
  const end = startOfDay(dueAt) + 864e5;
  const left = Math.max(0, Math.min(1, (end - Date.now()) / Math.max(1, end - Math.min(from, end - 864e5))));
  const tone = days < 0 ? 'late' : days <= 1 ? 'urgent' : days <= 7 ? 'soon' : 'ok';
  const r = 26, c = 2 * Math.PI * r;
  const [num, unit] = days < 0 ? [String(-days), 'late'] : days === 0 ? ['!', 'today'] : [String(days), days === 1 ? 'day' : 'days'];
  return (
    <span class={`countdown ${tone}`} style={{ width: `${size}px`, height: `${size}px` }} role="img" aria-label={dueLabel(dueAt)} data-testid="countdown">
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r={r} fill="rgba(18,10,29,.28)" stroke="rgba(255,255,255,.22)" stroke-width="6" />
        <circle class="cd-arc" cx="32" cy="32" r={r} fill="none" stroke-width="6" stroke-linecap="round"
          stroke-dasharray={`${c * left} ${c}`} transform="rotate(-90 32 32)" />
      </svg>
      <b>{num}</b><small>{unit}</small>
    </span>
  );
}

/** A number that counts smoothly to its new value (big, bold, gradient — see .num). */
export function Num({ value, class: cls = '', label }: { value: number; class?: string; label?: string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now(), a = from.current, b = value;
    if (a === b) return;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 450);
      const v = Math.round(a + (b - a) * (1 - Math.pow(1 - k, 3)));
      setShown(v);
      from.current = v;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  // longer numbers get a smaller size so they always fit (d3 = 3 digits, d4 = 4+)
  const digits = String(Math.max(shown, value)).length;
  return <span class={`num ${cls} ${digits >= 4 ? 'd4' : digits === 3 ? 'd3' : ''}`} role="img" aria-label={label ?? String(value)}>{shown}</span>;
}

/** Thin rounded progress bar that fills smoothly. */
export function Progress({ value, light }: { value: number; light?: boolean }) {
  return (
    <div class={`progress ${light ? 'light' : ''}`} role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </div>
  );
}

/** App mark: a ticked box in the brand gradient. */
export function Logo({ size = 72 }: { size?: number }) {
  return (
    <svg class="logo" width={size} height={size} viewBox="0 0 72 72" aria-hidden="true">
      <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d4f56a" /><stop offset="1" stop-color="#5fe3c7" /></linearGradient></defs>
      <rect x="4" y="4" width="64" height="64" rx="22" fill="url(#lg)" />
      <path d="M22 37.5l9.5 9.5L51 27" fill="none" stroke="#1a1030" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

export function Splash() {
  return <div class="splash"><span class="pulse"><Logo size={64} /></span></div>;
}

export function Sheet({ title, onClose, children, danger = false }: { title: string; onClose: () => void; children: ComponentChildren; danger?: boolean }) {
  return (
    <div class={`sheet-wrap ${danger ? 'danger' : ''}`} onClick={onClose}>
      <div class={`sheet ${danger ? 'danger' : ''}`} role={danger ? 'alertdialog' : 'dialog'} aria-label={title} onClick={(e) => e.stopPropagation()}>
        <i class="grabber" />
        {title && <h2>{title}</h2>}
        {children}
      </div>
    </div>
  );
}

export function NameSheet({ title, initial, cta, onSubmit, onClose }: { title: string; initial: string; cta: string; onSubmit: (n: string) => void; onClose: () => void }) {
  const [name, setName] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSubmit(name); }}>
        <input ref={ref} class="sheet-input" data-testid="name-input" value={name} maxLength={60} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <button class="btn primary" type="submit" disabled={!name.trim()} data-testid="name-submit">{cta}</button>
      </form>
    </Sheet>
  );
}

export const LIST_ICONS = ['📝', '🛒', '🧳', '🏠', '🎄', '🎁', '🔧', '🧹', '📚', '💊', '🐶', '🍳', '🌱', '✈️', '💼', '🎉'];

/** New list / Edit list: name, icon and colour (all synced to both phones). */
/** Name, icon and colour for a list (plus end date and priorities) or a space (`space`: look only). */
export function ListSheet({ title, cta, initial, onSubmit, onClose, space = false, placeholder = 'e.g. Weekend jobs', focusCategories = false, children }: {
  title: string; cta: string; initial?: ListLook; onSubmit: (look: ListLook) => void; onClose: () => void;
  space?: boolean; placeholder?: string; /** Open ready to type a new category. */ focusCategories?: boolean; children?: ComponentChildren;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState(initial?.color ?? 0);
  const [icon, setIcon] = useState(initial?.icon || (space ? '🏠' : LIST_ICONS[0]));
  const [dueAt, setDueAt] = useState<number | null>(initial?.dueAt ?? null);
  const [priorities, setPriorities] = useState(!!initial?.priorities);
  const [categoriesOn, setCategoriesOn] = useState(!!initial?.categoriesOn || focusCategories);
  const [cats, setCats] = useState<Category[]>(initial?.categories ?? []);
  const [newCat, setNewCat] = useState('');
  const withNew = (list: Category[]): Category[] => {
    const n = newCat.trim();
    if (!n || list.length >= MAX_CATEGORIES || list.some((c) => c.name.toLowerCase() === n.toLowerCase())) return list;
    // first colour not used yet, so new categories look different from each other
    const free = CATEGORY_COLORS.findIndex((_, i) => !list.some((c) => c.color === i));
    return [...list, { id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: n, color: free < 0 ? list.length % CATEGORY_COLORS.length : free }];
  };
  const addCat = () => { setCats(withNew(cats)); setNewCat(''); };
  const submit = () => {
    if (!name.trim()) return;
    if (space) { onSubmit({ name, color, icon }); return; }
    // include a category typed but not added yet; drop ones whose name was emptied
    const next = (categoriesOn ? withNew(cats) : cats).map((c) => ({ ...c, name: c.name.trim() })).filter((c) => c.name);
    const changed = JSON.stringify(next) !== JSON.stringify(initial?.categories ?? []);
    onSubmit({ name, color, icon, dueAt, priorities, categoriesOn, ...(changed ? { categories: next } : {}) });
  };
  const inDays = (n: number) => startOfDay(Date.now() + n * 864e5);
  const ref = useRef<HTMLInputElement>(null);
  const focusRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusCategories) { focusRef.current?.focus(); focusRef.current?.scrollIntoView({ block: 'center' }); } }, []);
  useEffect(() => { if (focusCategories) return; ref.current?.focus(); if (initial) ref.current?.select(); }, []);
  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div class="name-row">
          <span class={`icon-tile grad-${GRADIENTS[color % GRADIENTS.length]}`} aria-hidden="true">{icon}</span>
          <input ref={ref} class="sheet-input" data-testid="new-list-name" placeholder={placeholder} value={name} maxLength={60}
            onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        </div>
        <div class="icons" role="radiogroup" aria-label="Icon">
          {LIST_ICONS.map((ic) => (
            <button type="button" key={ic} role="radio" aria-checked={icon === ic} aria-label={`Icon ${ic}`} data-testid="icon-option"
              class={`icon-choice ${icon === ic ? 'on' : ''}`} onClick={() => setIcon(ic)}>{ic}</button>
          ))}
        </div>
        <div class="swatches" role="radiogroup" aria-label="Colour">
          {GRADIENTS.map((g, i) => (
            <button type="button" key={g} role="radio" aria-checked={color === i} aria-label={g} class={`swatch grad-${g} ${color === i ? 'on' : ''}`} onClick={() => setColor(i)} />
          ))}
        </div>
        {!space && <><div class="opt-block">
          <div class="opt-head"><Icon name="calendar" /><span>End date</span>
            {dueAt != null && <button type="button" class="link-btn" onClick={() => setDueAt(null)} data-testid="due-clear">Remove</button>}</div>
          <div class="chips">
            {([['1 week', 7], ['2 weeks', 14], ['1 month', 30]] as const).map(([label, n]) => (
              <button type="button" key={label} class={`chip ${dueAt === inDays(n) ? 'on' : ''}`} onClick={() => setDueAt(inDays(n))} data-testid="due-chip">{label}</button>
            ))}
            <input type="date" class="chip date-chip" min={toDateInput(Date.now())} value={dueAt != null ? toDateInput(dueAt) : ''} aria-label="End date"
              data-testid="due-date" onInput={(e) => { const v = (e.target as HTMLInputElement).value; setDueAt(v ? fromDateInput(v) : null); }} />
          </div>
          {dueAt != null && <p class="muted small">{dateLabel(dueAt)} · {dueLabel(dueAt)}</p>}
        </div>
        <label class="opt-block toggle-row opt-toggle">
          <span><span class="opt-head"><Icon name="flag" /><span>Priorities</span></span>
            <small class="muted">Sort tasks into High, Normal and Low</small></span>
          <input type="checkbox" class="switch" checked={priorities} onChange={(e) => setPriorities((e.target as HTMLInputElement).checked)} data-testid="priorities-toggle" />
        </label>
        <div class="opt-block">
          <label class="toggle-row opt-toggle">
            <span><span class="opt-head"><Icon name="tag" /><span>Categories</span></span>
              <small class="muted">Group tasks under headings you choose</small></span>
            <input type="checkbox" class="switch" checked={categoriesOn} onChange={(e) => setCategoriesOn((e.target as HTMLInputElement).checked)} data-testid="categories-toggle" />
          </label>
          {categoriesOn && (
            <div class="cat-edit">
              {cats.map((c, i) => (
                <div class="cat-row" key={c.id} style={categoryStyle(c.color)} data-testid="category-row">
                  <button type="button" class="cat-dot" aria-label={`Change colour of ${c.name}`} data-testid="category-color"
                    onClick={() => setCats(cats.map((x) => (x.id === c.id ? { ...x, color: (x.color + 1) % CATEGORY_COLORS.length } : x)))}><i /></button>
                  <input class="sheet-input" value={c.name} maxLength={30} aria-label="Category name" data-testid="category-name"
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
                    onInput={(e) => { const v = (e.target as HTMLInputElement).value; setCats(cats.map((x) => (x.id === c.id ? { ...x, name: v } : x))); }} />
                  <button type="button" class="cat-btn" aria-label={`Move ${c.name} up`} disabled={i === 0} data-testid="category-up"
                    onClick={() => { const n = [...cats]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setCats(n); }}><Icon name="up" /></button>
                  <button type="button" class="cat-btn" aria-label={`Remove ${c.name}`} data-testid="category-remove"
                    onClick={() => setCats(cats.filter((x) => x.id !== c.id))}><Icon name="trash" /></button>
                </div>
              ))}
              {cats.length < MAX_CATEGORIES && (
                <div class="cat-row">
                  <input class="sheet-input" value={newCat} maxLength={30} placeholder="New category, e.g. Kitchen" data-testid="category-new" enterKeyHint="done"
                    ref={focusRef} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCat(); } }}
                    onInput={(e) => setNewCat((e.target as HTMLInputElement).value)} />
                  <button type="button" class="btn secondary sm" disabled={!newCat.trim()} onClick={addCat} data-testid="category-add">Add</button>
                </div>
              )}
              {cats.length > 0 && <small class="muted">Tap a dot to change its colour. Removing a category keeps its tasks.</small>}
            </div>
          )}
        </div></>}
        <button class="btn primary" type="submit" disabled={!name.trim()} data-testid="create-list">{cta}</button>
      </form>
      {children}
    </Sheet>
  );
}

/** Pick a time for a shared reminder (both phones are notified). */
export function ReminderSheet({ title, current, onSet, onClose }: { title: string; current: number | null; onSet: (at: number | null) => void; onClose: () => void }) {
  const now = new Date();
  const at = (days: number, h: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const inAnHour = Math.ceil((Date.now() + 3600e3) / 300e3) * 300e3;
  const options: [string, number][] = [['In 1 hour', inAnHour]];
  if (now.getHours() < 17) options.push(['This evening', at(0, 18)]);
  options.push(['Tomorrow morning', at(1, 9)]);
  const pad = (n: number) => String(n).padStart(2, '0');
  const local = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const [custom, setCustom] = useState(local(current ?? at(1, 9)));
  return (
    <Sheet title={title} onClose={onClose}>
      <p class="muted small">{current ? `Currently ${whenLabel(current)}. ` : ''}Both phones get a notification.</p>
      {options.map(([label, ms]) => (
        <button key={label} class="sheet-item" onClick={() => onSet(ms)} data-testid="reminder-option"><Icon name="bell" />{label}<small class="muted">{whenLabel(ms)}</small></button>
      ))}
      <form class="custom-time" onSubmit={(e) => { e.preventDefault(); const ms = new Date(custom).getTime(); if (ms > Date.now()) onSet(ms); }}>
        <input type="datetime-local" class="sheet-input" value={custom} min={local(Date.now())} data-testid="reminder-custom"
          onInput={(e) => setCustom((e.target as HTMLInputElement).value)} />
        <button class="btn secondary sm" type="submit" data-testid="reminder-custom-set">Set</button>
      </form>
      {current && <button class="sheet-item danger" onClick={() => onSet(null)} data-testid="reminder-remove"><Icon name="trash" />Remove reminder</button>}
    </Sheet>
  );
}

const QUICK_NUDGES = ['Can you grab these?', 'Have a look when you can 👀', 'I’ve done my bits!', 'Don’t forget this one 🙏'];

/** Write a nudge to the other person about a list. The message is optional. */
export function NudgeSheet({ to, list, onSend, onClose }: {
  to: string[]; list: { name: string; icon: string; total: number; doneCount: number }; onSend: (message: string) => void; onClose: () => void;
}) {
  const [msg, setMsg] = useState('');
  const left = list.total - list.doneCount;
  return (
    <Sheet title={`Nudge ${to.join(' and ')}`} onClose={onClose}>
      <p class="muted small">About {list.icon || '📝'} <b>{list.name}</b> · {left ? `${left} left to do` : 'all done'}. Their phone shows a notification; the message is in their Inbox.</p>
      <div class="chips">
        {QUICK_NUDGES.map((q) => <button type="button" key={q} class={`chip ${msg === q ? 'on' : ''}`} onClick={() => setMsg(q)} data-testid="nudge-quick">{q}</button>)}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); onSend(msg); }}>
        <textarea class="sheet-input" rows={3} maxLength={300} placeholder="Add a message (optional)" value={msg} data-testid="nudge-text"
          onInput={(e) => setMsg((e.target as HTMLTextAreaElement).value)} />
        <button class="btn primary" type="submit" data-testid="nudge-send"><Icon name="send" />Send nudge</button>
      </form>
    </Sheet>
  );
}
