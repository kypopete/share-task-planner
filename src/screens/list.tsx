// One list: add, edit, tick (tap or swipe right), delete (swipe left, with undo),
// reorder (press and hold), reminders, uncheck all, clear completed.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { backend, type Ctx, type Item, type Space, type TaskList } from '../backend';
import { Dots } from '../dots';
import { GestureList } from '../gestures';
import { ensureNotifyPermission } from '../reminders';
import { Icon, NameSheet, Ring, Sheet } from '../ui';
import { buzz, gradientOf, timeAgo, whenLabel } from '../util';

export type OfferUndo = (message: string, undo: () => void) => void;

export function ListDetail({ ctx, list, space, addInputRef, onBack, onToast, offerUndo }: {
  ctx: Ctx; list: TaskList; space: Space | null; addInputRef: { current: HTMLInputElement | null };
  onBack: () => void; onToast: (m: string) => void; offerUndo: OfferUndo;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [text, setText] = useState('');
  const [menu, setMenu] = useState<null | 'menu' | 'rename' | 'delete'>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [reminderFor, setReminderFor] = useState<Item | null>(null);
  const [showDone, setShowDone] = useState(true);
  useEffect(() => backend.onItems(ctx.spaceId, list.id, setItems), [ctx.spaceId, list.id]);

  const todo = useMemo(() => items?.filter((i) => !i.done) ?? [], [items]);
  const done = useMemo(() => (items?.filter((i) => i.done) ?? []).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0)), [items]);

  // If the list's cached counts disagree with its items for a couple of seconds, fix them.
  const drift = items !== null && (items.length !== list.total || done.length !== list.doneCount);
  useEffect(() => {
    if (!drift || !items) return;
    const t = setTimeout(() => backend.repairCounts(ctx.spaceId, list.id, items.length, done.length), 2000);
    return () => clearTimeout(t);
  }, [drift, items, list.total, list.doneCount]);

  const total = items?.length ?? list.total;
  const doneN = items ? done.length : list.doneCount;

  const toggle = (it: Item) => { if (!it.done) buzz(); backend.setItemDone(ctx, list, it, !it.done); };
  const remove = (gone: Item[], message: string) => {
    backend.deleteItems(ctx, list, gone);
    offerUndo(message, () => backend.restoreItems(ctx, list, gone));
  };
  const add = (e: Event) => {
    e.preventDefault();
    if (!text.trim()) return;
    backend.addItem(ctx, list, text);
    setText('');
  };
  const row = (it: Item) => (
    <ItemRow item={it} editing={editing === it.id} onEdit={() => setEditing(it.id)} onEndEdit={() => setEditing(null)}
      onToggle={() => toggle(it)} onSave={(t) => backend.editItem(ctx, list, it, t)}
      onDelete={() => remove([it], `Deleted “${it.text}”`)} onReminder={() => setReminderFor(it)} />
  );
  const swipeLeft = { label: <><Icon name="trash" />Delete</>, run: (it: Item) => remove([it], `Deleted “${it.text}”`) };

  return (
    <>
      <header class="top detail-top">
        <button class="icon-btn" aria-label="Back" onClick={onBack} data-testid="back"><Icon name="back" /></button>
        <h1 class="title sm" data-testid="list-title">{list.name}</h1>
        <button class="icon-btn" aria-label="List options" onClick={() => setMenu('menu')} data-testid="list-menu"><Icon name="dots" /></button>
      </header>
      <section class={`card summary grad-${gradientOf(list.color)}`}>
        <div>
          <span class="label">Done</span>
          <div class="lc-count"><Dots text={`${doneN}/${total}`} size={7} label={`${doneN} of ${total} done`} /></div>
          <p class="lc-meta">{list.updatedBy ? `Last change by ${list.updatedBy} · ${timeAgo(list.updatedAt)}` : ''}</p>
        </div>
        <Ring value={total ? doneN / total : 0} />
      </section>

      <form class="add-row" onSubmit={add}>
        <input ref={addInputRef} data-testid="add-input" placeholder="Add an item…" value={text} enterKeyHint="done"
          onInput={(e) => setText((e.target as HTMLInputElement).value)} />
        <button class="add-btn" type="submit" aria-label="Add" disabled={!text.trim()} data-testid="add-btn"><Icon name="plus" /></button>
      </form>

      <GestureList items={todo} class="items" testId="todo" render={row}
        rowProps={(it) => ({ 'data-testid': 'item', 'data-text': it.text })}
        onMove={(it, order) => backend.reorderItem(ctx, list.id, it.id, order)}
        swipeRight={{ label: <><Icon name="check" />Tick</>, run: toggle }} swipeLeft={swipeLeft} />
      {items && todo.length === 0 && <p class="muted small center-text">{done.length ? 'Everything’s ticked off 🎉' : 'Add the first item above.'}</p>}
      {items && items.length > 0 && items.length < 4 && (
        <p class="muted small center-text hint-line">Swipe right to tick, left to delete · hold to move</p>
      )}

      {done.length > 0 && (
        <>
          <button class="section-toggle" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>
            Completed ({done.length}) <Icon name={showDone ? 'up' : 'down'} />
          </button>
          {showDone && (
            <GestureList items={done} class="items done" testId="done" render={row}
              rowProps={(it) => ({ 'data-testid': 'item', 'data-text': it.text })}
              swipeRight={{ label: <><Icon name="reset" />Untick</>, run: toggle }} swipeLeft={swipeLeft} />
          )}
        </>
      )}

      {menu === 'menu' && (
        <Sheet onClose={() => setMenu(null)} title={list.name}>
          <button class="sheet-item" onClick={() => setMenu('rename')} data-testid="menu-rename"><Icon name="pen" />Rename list</button>
          <button class="sheet-item" disabled={!done.length} data-testid="menu-uncheck"
            onClick={() => { backend.uncheckAll(ctx, list, items ?? []); setMenu(null); }}>
            <Icon name="reset" />Untick everything <small class="muted">to reuse the list</small>
          </button>
          <button class="sheet-item" disabled={!done.length} data-testid="menu-clear"
            onClick={() => { remove(done, `Cleared ${done.length} completed`); setMenu(null); }}>
            <Icon name="check" />Clear completed
          </button>
          <button class="sheet-item danger" onClick={() => setMenu('delete')} data-testid="menu-delete"><Icon name="trash" />Delete list</button>
        </Sheet>
      )}
      {menu === 'rename' && (
        <NameSheet title="Rename list" initial={list.name} cta="Save" onClose={() => setMenu(null)}
          onSubmit={(n) => { backend.renameList(ctx, list, n); setMenu(null); }} />
      )}
      {menu === 'delete' && (
        <Sheet onClose={() => setMenu(null)} title={`Delete “${list.name}”?`}>
          <p class="muted">This removes it for {space ? Object.values(space.memberNames).join(' and ') : 'everyone'}. You can undo for a few seconds.</p>
          <button class="btn danger" data-testid="confirm-delete" onClick={() => {
            const snapshot = { ...list };
            backend.deleteList(ctx, list).then((gone) => offerUndo(`Deleted “${snapshot.name}”`, () => backend.restoreList(ctx, snapshot, gone)));
            setMenu(null);
            onBack();
          }}>Delete list</button>
        </Sheet>
      )}
      {reminderFor && (
        <ReminderSheet item={reminderFor} onClose={() => setReminderFor(null)} onSet={async (at) => {
          setReminderFor(null);
          if (at != null && !(await ensureNotifyPermission())) onToast('Notifications are off for Planner. Turn them on in Android settings to get reminders.');
          backend.setReminder(ctx, list, reminderFor, at);
          if (at != null) onToast(`Reminder set for ${whenLabel(at)} — on both phones`);
        }} />
      )}
    </>
  );
}

function ItemRow({ item, editing, onEdit, onEndEdit, onToggle, onSave, onDelete, onReminder }: {
  item: Item; editing: boolean; onEdit: () => void; onEndEdit: () => void; onToggle: () => void;
  onSave: (t: string) => void; onDelete: () => void; onReminder: () => void;
}) {
  const due = item.remindAt && !item.done ? item.remindAt : null;
  return (
    <div class={`item ${item.done ? 'is-done' : ''}`}>
      <button class="check" role="checkbox" aria-checked={item.done} aria-label={item.done ? `Untick ${item.text}` : `Tick ${item.text}`} onClick={onToggle} data-testid="check">
        {item.done && <Icon name="check" />}
      </button>
      {editing ? (
        <EditItem initial={item.text} onDone={(t) => { if (t && t !== item.text) onSave(t); onEndEdit(); }}
          onDelete={() => { onDelete(); onEndEdit(); }} onReminder={() => { onEndEdit(); onReminder(); }} />
      ) : (
        <button class="item-text" onClick={onEdit} data-testid="item-text">
          <span>{item.text}</span>
          {item.done && item.doneBy && <small>✓ {item.doneBy}</small>}
          {due && <small class={`remind ${due < Date.now() ? 'past' : ''}`} data-testid="reminder-chip"><Icon name="bell" />{whenLabel(due)}</small>}
        </button>
      )}
    </div>
  );
}

function EditItem({ initial, onDone, onDelete, onReminder }: { initial: string; onDone: (t: string) => void; onDelete: () => void; onReminder: () => void }) {
  const [draft, setDraft] = useState(initial);
  const finished = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { ref.current?.focus(); }, []);
  const finish = (t: string | null) => {
    if (finished.current) return;
    finished.current = true;
    if (t === null) onDelete();
    else onDone(t.trim());
  };
  // Buttons act on pointerdown (and keep focus) so the input's blur doesn't end editing first.
  return (
    <form class="edit" onSubmit={(e) => { e.preventDefault(); finish(ref.current?.value ?? draft); }}>
      <input ref={ref} value={draft} data-testid="edit-input" onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
        onBlur={() => finish(ref.current?.value ?? draft)} enterKeyHint="done" />
      <button type="button" class="icon-btn sm" aria-label="Reminder" data-testid="reminder-btn" data-nogesture
        onPointerDown={(e) => { e.preventDefault(); finish(ref.current?.value ?? draft); onReminder(); }}><Icon name="bell" /></button>
      <button type="button" class="icon-btn sm danger" aria-label="Delete item" data-testid="delete-item" data-nogesture
        onPointerDown={(e) => { e.preventDefault(); finish(null); }}><Icon name="trash" /></button>
    </form>
  );
}

function ReminderSheet({ item, onSet, onClose }: { item: Item; onSet: (at: number | null) => void; onClose: () => void }) {
  const now = new Date();
  const at = (days: number, h: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const inAnHour = Math.ceil((Date.now() + 3600e3) / 300e3) * 300e3; // next 5 minutes after +1h
  const options: [string, number][] = [['In 1 hour', inAnHour]];
  if (now.getHours() < 17) options.push(['This evening', at(0, 18)]);
  options.push(['Tomorrow morning', at(1, 9)]);
  const pad = (n: number) => String(n).padStart(2, '0');
  const local = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const [custom, setCustom] = useState(local(item.remindAt ?? at(1, 9)));
  return (
    <Sheet title={`Remind us about “${item.text}”`} onClose={onClose}>
      <p class="muted small">Both phones get a notification.</p>
      {options.map(([label, ms]) => (
        <button key={label} class="sheet-item" onClick={() => onSet(ms)} data-testid="reminder-option"><Icon name="bell" />{label}<small class="muted">{whenLabel(ms)}</small></button>
      ))}
      <form class="custom-time" onSubmit={(e) => { e.preventDefault(); const ms = new Date(custom).getTime(); if (ms > Date.now()) onSet(ms); }}>
        <input type="datetime-local" class="sheet-input" value={custom} min={local(Date.now())} data-testid="reminder-custom"
          onInput={(e) => setCustom((e.target as HTMLInputElement).value)} />
        <button class="btn secondary sm" type="submit" data-testid="reminder-custom-set">Set</button>
      </form>
      {item.remindAt && <button class="sheet-item danger" onClick={() => onSet(null)} data-testid="reminder-remove"><Icon name="trash" />Remove reminder</button>}
    </Sheet>
  );
}
