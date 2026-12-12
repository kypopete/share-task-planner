// One list: add, edit, tick (tap or swipe right), delete (swipe left, with undo),
// reorder (press and hold), reminders, uncheck all, clear completed.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { backend, type Ctx, type Item, type Space, type TaskList } from '../backend';
import { GestureList } from '../gestures';
import { ensureNotifyPermission } from '../reminders';
import { Icon, ListSheet, Num, Progress, ReminderSheet, Ring, Sheet } from '../ui';
import { rewardListDone, rewardTick } from '../celebrate';
import { buzz, gradientOf, timeAgo, whenLabel } from '../util';

export type OfferUndo = (message: string, undo: () => void) => void;

export function ListDetail({ ctx, list, space, addInputRef, onBack, onToast, offerUndo }: {
  ctx: Ctx; list: TaskList; space: Space | null; addInputRef: { current: HTMLInputElement | null };
  onBack: () => void; onToast: (m: string) => void; offerUndo: OfferUndo;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [text, setText] = useState('');
  const [menu, setMenu] = useState<null | 'menu' | 'edit' | 'delete'>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [reminderFor, setReminderFor] = useState<Item | 'list' | null>(null);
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

  // Ticking plays the reward first and saves ~0.7s later, so the row gets its moment (checkbox pop,
  // strike-through, glow) before it moves down to Completed. Pending ticks are saved on leaving.
  const [completing, setCompleting] = useState<Set<string>>(new Set());
  const pendingTicks = useRef(new Map<string, { item: Item; timer: ReturnType<typeof setTimeout> }>());
  useEffect(() => () => {
    for (const { item, timer } of pendingTicks.current.values()) { clearTimeout(timer); backend.setItemDone(ctx, list, item, true); }
    pendingTicks.current.clear();
  }, [list.id]);

  const total = items?.length ?? list.total;
  const doneN = items ? done.length + todo.filter((i) => completing.has(i.id)).length : list.doneCount;

  const toggle = (it: Item) => {
    if (it.done) { buzz(); backend.setItemDone(ctx, list, it, false); return; }
    if (completing.has(it.id)) return;
    const box = document.querySelector(`[data-id="${it.id}"] .check`)?.getBoundingClientRect();
    rewardTick(box ? box.left + box.width / 2 : window.innerWidth / 2, box ? box.top + box.height / 2 : window.innerHeight / 2);
    const lastOne = todo.every((i) => i.id === it.id || completing.has(i.id));
    if (lastOne) setTimeout(rewardListDone, 350);
    setCompleting((c) => new Set(c).add(it.id));
    const timer = setTimeout(() => {
      pendingTicks.current.delete(it.id);
      backend.setItemDone(ctx, list, it, true);
      setCompleting((c) => { const n = new Set(c); n.delete(it.id); return n; });
    }, 700);
    pendingTicks.current.set(it.id, { item: it, timer });
  };
  const remove = (gone: Item[], message: string) => {
    // a tick still waiting to save would otherwise try to update the deleted item
    for (const it of gone) { const p = pendingTicks.current.get(it.id); if (p) { clearTimeout(p.timer); pendingTicks.current.delete(it.id); } }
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
    <ItemRow item={it} completing={completing.has(it.id)} editing={editing === it.id} onEdit={() => setEditing(it.id)} onEndEdit={() => setEditing(null)}
      onToggle={() => toggle(it)} onSave={(t) => backend.editItem(ctx, list, it, t)}
      onDelete={() => deleteOne(it)} onReminder={() => setReminderFor(it)} />
  );
  const deleteOne = (it: Item) => remove([it], `Deleted “${it.text}”`);
  const rowProps = (it: Item) => ({ 'data-testid': 'item', 'data-text': it.text, 'data-id': it.id });
  const setReminder = async (at: number | null) => {
    const target = reminderFor;
    setReminderFor(null);
    if (!target) return;
    if (at != null && !(await ensureNotifyPermission())) onToast('Notifications are off for Planner. Turn them on in Android settings to get reminders.');
    if (target === 'list') backend.setListReminder(ctx, list, at);
    else backend.setReminder(ctx, list, target, at);
    if (at != null) onToast(`Reminder set for ${whenLabel(at)} — on both phones`);
  };
  const listDue = list.remindAt && list.remindAt > Date.now() - 3600e3 ? list.remindAt : null;
  const swipeLeft = { label: <><Icon name="trash" />Delete</>, run: deleteOne };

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
          <div class="count-line" role="img" aria-label={`${doneN} of ${total} done`}>
            <Num value={doneN} class="lg" /><span class="of">/ {total}</span>
          </div>
          <Progress value={total ? doneN / total : 0} light />
          <p class="lc-meta">{list.updatedBy ? `Last change by ${list.updatedBy} · ${timeAgo(list.updatedAt)}` : ''}</p>
          {listDue && <button class="lc-meta remind-line" onClick={() => setReminderFor('list')} data-testid="list-reminder"><Icon name="bell" />{whenLabel(listDue)}</button>}
        </div>
        <Ring value={total ? doneN / total : 0} />
      </section>

      <form class="add-row" onSubmit={add}>
        <input ref={addInputRef} data-testid="add-input" placeholder="Add an item…" value={text} enterKeyHint="done"
          onInput={(e) => setText((e.target as HTMLInputElement).value)} />
        <button class="add-btn" type="submit" aria-label="Add" disabled={!text.trim()} data-testid="add-btn"><Icon name="plus" /></button>
      </form>

      <GestureList items={todo} class="items" testId="todo" render={row}
        rowProps={rowProps} onMove={(it, order) => backend.reorderItem(ctx, list.id, it.id, order)} onBin={deleteOne}
        swipeRight={{ label: <><Icon name="check" />Tick</>, run: toggle }} swipeLeft={swipeLeft} />
      {items && todo.length === 0 && <p class="muted small center-text">{done.length ? 'Everything’s ticked off 🎉' : 'Add the first item above.'}</p>}
      {items && items.length > 0 && items.length < 4 && (
        <p class="muted small center-text hint-line">Swipe right to tick, left to delete · hold to move or bin</p>
      )}

      {done.length > 0 && (
        <>
          <button class="section-toggle" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>
            Completed ({done.length}) <Icon name={showDone ? 'up' : 'down'} />
          </button>
          {showDone && (
            <GestureList items={done} class="items done" testId="done" render={row} onBin={deleteOne} rowProps={rowProps}
              swipeRight={{ label: <><Icon name="reset" />Untick</>, run: toggle }} swipeLeft={swipeLeft} />
          )}
        </>
      )}

      {menu === 'menu' && (
        <Sheet onClose={() => setMenu(null)} title={list.name}>
          <button class="sheet-item" onClick={() => setMenu('edit')} data-testid="menu-edit"><Icon name="pen" />Edit list <small class="muted">name, icon, colour</small></button>
          <button class="sheet-item" onClick={() => { setMenu(null); setReminderFor('list'); }} data-testid="menu-reminder">
            <Icon name="bell" />{list.remindAt ? 'Change reminder' : 'Remind us about this list'}{list.remindAt && <small class="muted">{whenLabel(list.remindAt)}</small>}
          </button>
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
      {menu === 'edit' && (
        <ListSheet title="Edit list" cta="Save" initial={{ name: list.name, color: list.color, icon: list.icon }} onClose={() => setMenu(null)}
          onSubmit={(look) => { backend.updateList(ctx, list, look); setMenu(null); }} />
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
        <ReminderSheet title={reminderFor === 'list' ? `Remind us about “${list.name}”` : `Remind us about “${reminderFor.text}”`}
          current={reminderFor === 'list' ? list.remindAt : reminderFor.remindAt} onSet={setReminder} onClose={() => setReminderFor(null)} />
      )}
    </>
  );
}

function ItemRow({ item, completing, editing, onEdit, onEndEdit, onToggle, onSave, onDelete, onReminder }: {
  item: Item; completing: boolean; editing: boolean; onEdit: () => void; onEndEdit: () => void; onToggle: () => void;
  onSave: (t: string) => void; onDelete: () => void; onReminder: () => void;
}) {
  const due = item.remindAt && !item.done ? item.remindAt : null;
  return (
    <div class={`item ${item.done ? 'is-done' : ''} ${completing ? 'completing' : ''}`}>
      <button class="check" role="checkbox" aria-checked={item.done || completing} aria-label={item.done ? `Untick ${item.text}` : `Tick ${item.text}`} onClick={onToggle} data-testid="check">
        {(item.done || completing) && <svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" /></svg>}
      </button>
      {editing ? (
        <EditItem initial={item.text} onDone={(t) => { if (t && t !== item.text) onSave(t); onEndEdit(); }}
          onDelete={() => { onDelete(); onEndEdit(); }} />
      ) : (
        <>
          <button class="item-text" onClick={onEdit} data-testid="item-text">
            <span>{item.text}</span>
            {item.done && item.doneBy && <small>✓ {item.doneBy}</small>}
            {due && <small class={`remind ${due < Date.now() ? 'past' : ''}`} data-testid="reminder-chip"><Icon name="bell" />{whenLabel(due)}</small>}
          </button>
          {!item.done && !completing && (
            <button class={`bell ${due ? 'on' : ''}`} aria-label={due ? `Reminder ${whenLabel(due)}` : `Remind us about ${item.text}`}
              onClick={onReminder} data-testid="item-bell"><Icon name="bell" /></button>
          )}
        </>
      )}
    </div>
  );
}

function EditItem({ initial, onDone, onDelete }: { initial: string; onDone: (t: string) => void; onDelete: () => void }) {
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
  // The bin acts on pointerdown (keeping focus) so the input's blur doesn't end editing first.
  return (
    <form class="edit" onSubmit={(e) => { e.preventDefault(); finish(ref.current?.value ?? draft); }}>
      <input ref={ref} value={draft} data-testid="edit-input" onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
        onBlur={() => finish(ref.current?.value ?? draft)} enterKeyHint="done" />
      <button type="button" class="icon-btn sm danger" aria-label="Delete item" data-testid="delete-item" data-nogesture
        onPointerDown={(e) => { e.preventDefault(); finish(null); }}><Icon name="trash" /></button>
    </form>
  );
}
