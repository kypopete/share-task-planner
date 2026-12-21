// One list: add, edit, tick (tap or swipe right), delete (swipe left, with undo), priority panels
// (drag between High / Normal / Low), reorder (press and hold), reminders, nudge, uncheck all,
// clear completed, and "since you last looked" for the other person's changes.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { backend, PRIORITIES, type Category, type ListLook, type Activity, type Ctx, type Item, type Priority, type Space, type SyncState, type TaskList } from '../backend';
import { describe } from './inbox';
import { GestureList } from '../gestures';
import { ensureNotifyPermission } from '../reminders';
import { Icon, ListSheet, Num, Progress, ReminderSheet, Ring, Sheet } from '../ui';
import { rewardListDone, rewardTick } from '../celebrate';
import { buzz, categoryStyle, dateLabel, daysUntil, dueLabel, gradientOf, hintUsed, markHint, timeAgo, whenLabel } from '../util';

export type OfferUndo = (message: string, undo: () => void) => void;

export const PRIORITY_LABEL: Record<Priority, string> = { high: 'High priority', normal: 'Normal', low: 'Low priority' };
/** A panel's heading. `head` is what a dropped task gets: a priority, or a category id ('' = none). */
interface Head { id: string; order: number; head: string; label: string; count: number; category?: Category | null }
type Row = Item | Head;
const isHead = (r: Row): r is Head => 'head' in r;

export function ListDetail({ ctx, list, space, addInputRef, sync, activity, seenAt, onSeen, onBack, onToast, offerUndo, onNudge, canNudge }: {
  ctx: Ctx; list: TaskList; space: Space | null; addInputRef: { current: HTMLInputElement | null }; sync: SyncState;
  activity: Activity[] | null; seenAt: number; onSeen: () => void;
  onBack: () => void; onToast: (m: string) => void; offerUndo: OfferUndo; onNudge: () => void; canNudge: boolean;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [text, setText] = useState('');
  const [prio, setPrio] = useState<Priority>('normal');
  const [cat, setCat] = useState('');
  const cats = list.categoriesOn ? list.categories : [];
  const catOf = (id: string) => cats.find((c) => c.id === id) ?? null;
  // With both turned on, this phone picks which one makes the panels (the other shows as a tag).
  const [groupPref, setGroupPref] = useState(() => localStorage.getItem(`group-${list.id}`) ?? 'category');
  const groupBy: 'category' | 'priority' | null = cats.length && list.priorities ? (groupPref === 'priority' ? 'priority' : 'category')
    : cats.length ? 'category' : list.priorities ? 'priority' : null;
  // "Since you last looked" compares against the moment you last left this list (kept fixed while it's open).
  const [since] = useState(seenAt);
  useEffect(() => () => onSeen(), []);
  const me = ctx.user.username;
  const [menu, setMenu] = useState<null | 'menu' | 'edit' | 'delete' | 'priorities-off' | 'categories'>(null);
  const [pendingLook, setPendingLook] = useState<ListLook | null>(null);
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
    backend.addItem(ctx, list, text, list.priorities ? prio : 'normal', catOf(cat)?.id ?? '');
    setText('');
    setPrio('normal');
  };
  const freshness = (it: Item): 'new' | 'changed' | null =>
    !since || it.updatedBy === me || it.updatedAt <= since ? null : it.createdAt > since && it.createdBy !== me ? 'new' : 'changed';
  const row = (it: Item) => (
    <ItemRow item={it} category={groupBy === 'category' && !it.done ? null : catOf(it.category)} showPriority={list.priorities && groupBy === 'category'} fresh={freshness(it)} completing={completing.has(it.id)} editing={editing === it.id} onEdit={() => setEditing(it.id)} onEndEdit={() => setEditing(null)}
      onToggle={() => toggle(it)} onSave={(t) => backend.editItem(ctx, list, it, t)}
      onDelete={() => deleteOne(it)} onReminder={() => setReminderFor(it)} />
  );
  const deleteOne = (it: Item) => remove([it], `Deleted “${it.text}”`);
  const rowProps = (it: Item) => ({ 'data-testid': 'item', 'data-text': it.text, 'data-id': it.id, 'data-priority': it.priority, 'data-category': catOf(it.category)?.name ?? '' });
  // To-do items in panels: High / Normal / Low, or this list's categories with "No category" last.
  // Drag a task within or between them.
  const sections: Row[] = groupBy === 'category'
    ? [...cats, null].flatMap((c) => {
      const its = todo.filter((i) => (catOf(i.category)?.id ?? '') === (c?.id ?? ''));
      return [{ id: `head-c-${c?.id ?? ''}`, order: 0, head: c?.id ?? '', label: c?.name ?? 'No category', count: its.length, category: c } as Row, ...its];
    })
    : PRIORITIES.flatMap((p) => {
      const its = todo.filter((i) => i.priority === p);
      return [{ id: `head-${p}`, order: 0, head: p, label: PRIORITY_LABEL[p], count: its.length } as Row, ...its];
    });
  const moveRow = (r: Row, order: number, section?: string) => {
    if (isHead(r)) return;
    markHint('items');
    if (groupBy === 'category') {
      if (section !== undefined && section !== (catOf(r.category)?.id ?? '')) backend.setCategory(ctx, list, r, catOf(section), order);
      else backend.reorderItem(ctx, list.id, r.id, order);
      return;
    }
    const p = (section as Priority | undefined) ?? r.priority;
    if (p !== r.priority) backend.setPriority(ctx, list, r, p, order);
    else backend.reorderItem(ctx, list.id, r.id, order);
  };
  const changes = useMemo(() => (since ? (activity ?? []).filter((a) => a.listId === list.id && a.by !== me && a.at > since && a.type !== 'nudged') : []), [activity, since]);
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
        {canNudge && <button class="icon-btn" aria-label="Nudge about this list" onClick={onNudge} data-testid="nudge-btn"><Icon name="wave" /></button>}
        <button class="icon-btn" aria-label="List options" onClick={() => setMenu('menu')} data-testid="list-menu"><Icon name="dots" /></button>
      </header>
      <section class={`card summary grad-${gradientOf(list.color)}`}>
        <div>
          <span class="label">Done</span>
          <div class="count-line" role="img" aria-label={`${doneN} of ${total} done`}>
            <Num value={doneN} class="lg" /><span class="of">/ {total}</span>
          </div>
          <Progress value={total ? doneN / total : 0} light />
          {list.dueAt != null && !(total > 0 && doneN === total) && (
            <button class={`lc-meta due-line ${daysUntil(list.dueAt) < 0 ? 'late' : ''}`} onClick={() => setMenu('edit')} data-testid="due-line">
              <Icon name="calendar" />Ends {dateLabel(list.dueAt)} · {dueLabel(list.dueAt)}
            </button>
          )}
          {list.updatedBy && <p class="lc-meta">Last change by {list.updatedBy} · {timeAgo(list.updatedAt)}</p>}
          {listDue && <button class="lc-meta remind-line" onClick={() => setReminderFor('list')} data-testid="list-reminder"><Icon name="bell" />{whenLabel(listDue)}</button>}
        </div>
        <Ring value={total ? doneN / total : 0} />
      </section>

      {!sync.online && (
        <p class="offline-line" data-testid="offline-line"><Icon name="cloud" />
          Offline · this phone’s copy{sync.lastSynced ? `, synced ${timeAgo(sync.lastSynced)}` : ''}. Changes send when you reconnect.</p>
      )}
      {changes.length > 0 && <Changes changes={changes} />}

      <form class="add-row" onSubmit={add}>
        <input ref={addInputRef} data-testid="add-input" placeholder="Add an item…" value={text} enterKeyHint="done"
          onInput={(e) => setText((e.target as HTMLInputElement).value)} />
        <button class="add-btn" type="submit" aria-label="Add" disabled={!text.trim()} data-testid="add-btn"><Icon name="plus" /></button>
      </form>
      {list.priorities && (
        <div class="prio-pick" role="radiogroup" aria-label="Priority for the new item">
          {PRIORITIES.map((p) => (
            <button type="button" key={p} role="radio" aria-checked={prio === p} class={`prio-opt prio-${p} ${prio === p ? 'on' : ''}`}
              onClick={() => setPrio(p)} data-testid={`prio-${p}`}><i />{p === 'normal' ? 'Normal' : p === 'high' ? 'High' : 'Low'}</button>
          ))}
        </div>
      )}

      {list.categoriesOn && (
        <div class="cat-pick" role="radiogroup" aria-label="Category for the new item">
          {cats.map((c) => (
            <button type="button" key={c.id} role="radio" aria-checked={cat === c.id} class={`cat-opt ${cat === c.id ? 'on' : ''}`} style={categoryStyle(c.color)}
              onClick={() => setCat(cat === c.id ? '' : c.id)} data-testid="category-option" data-name={c.name}><i />{c.name}</button>
          ))}
          <button type="button" class="cat-opt new" onClick={() => setMenu('categories')} data-testid="category-manage"><Icon name="plus" />{cats.length ? 'New' : 'Add a category'}</button>
        </div>
      )}
      {cats.length > 0 && list.priorities && (
        <div class="segmented group-by" role="tablist" aria-label="Group tasks by">
          {(['category', 'priority'] as const).map((g) => (
            <button key={g} role="tab" aria-selected={groupBy === g} class={groupBy === g ? 'on' : ''} data-testid={`group-${g}`}
              onClick={() => { setGroupPref(g); localStorage.setItem(`group-${list.id}`, g); }}>By {g}</button>
          ))}
        </div>
      )}

      <GestureList<Row> key={groupBy ?? 'flat'} items={groupBy ? sections : todo} class="items" testId="todo"
        section={groupBy ? (r) => (isHead(r) ? r.head : null) : undefined}
        panelProps={groupBy === 'category' ? (r) => (isHead(r) && r.category ? { class: 'panel-cat', style: categoryStyle(r.category.color) } : { class: 'panel-none' }) : undefined}
        render={(r) => (isHead(r) ? (
          <div class={`section-label ${groupBy === 'priority' ? `prio-${r.head}` : r.category ? 'cat-label' : 'muted'}`} style={r.category ? categoryStyle(r.category.color) : undefined}>
            <i /><b>{r.label}</b><span class="muted">{r.count || 'drag tasks here'}</span></div>
        ) : row(r))}
        rowProps={(r) => (isHead(r) ? { 'data-testid': groupBy === 'priority' ? `section-${r.head}` : 'category-section', 'data-name': r.label } : rowProps(r))}
        onMove={moveRow} onBin={(r) => { if (!isHead(r)) deleteOne(r); }}
        swipeRight={{ label: <><Icon name="check" />Tick</>, run: (r) => { if (!isHead(r)) { markHint('items'); toggle(r); } } }}
        swipeLeft={{ ...swipeLeft, run: (r) => { if (!isHead(r)) { markHint('items'); deleteOne(r); } } }} />
      {items && todo.length === 0 && <p class="muted small center-text">{done.length ? 'Everything’s ticked off 🎉' : 'Add the first item above.'}</p>}
      {items && items.length > 0 && items.length < 4 && !hintUsed('items') && (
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
          <button class="sheet-item" onClick={() => setMenu('edit')} data-testid="menu-edit"><Icon name="pen" />Edit list <small class="muted">name, look, end date, priorities, categories</small></button>
          <button class="sheet-item" onClick={() => { setMenu(null); setReminderFor('list'); }} data-testid="menu-reminder">
            <Icon name="bell" />{list.remindAt ? 'Change reminder' : 'Remind us about this list'}{list.remindAt && <small class="muted">{whenLabel(list.remindAt)}</small>}
          </button>
          {done.length > 0 && (
            <>
              <button class="sheet-item" data-testid="menu-uncheck" onClick={() => { backend.uncheckAll(ctx, list, items ?? []); setMenu(null); }}>
                <Icon name="reset" />Untick everything <small class="muted">to reuse the list</small>
              </button>
              <button class="sheet-item" data-testid="menu-clear" onClick={() => { remove(done, `Cleared ${done.length} completed`); setMenu(null); }}>
                <Icon name="check" />Clear completed
              </button>
            </>
          )}
          <button class="sheet-item danger" onClick={() => setMenu('delete')} data-testid="menu-delete"><Icon name="trash" />Delete list</button>
        </Sheet>
      )}
      {(menu === 'edit' || menu === 'categories') && (
        <ListSheet title="Edit list" cta="Save" focusCategories={menu === 'categories'} initial={list}
          onClose={() => setMenu(null)}
          onSubmit={(look) => {
            // turning priorities off would put tasks that have one back to Normal: check first
            if (list.priorities && !look.priorities && (items ?? []).some((i) => i.priority !== 'normal')) { setPendingLook(look); setMenu('priorities-off'); return; }
            backend.updateList(ctx, list, look, items ?? []);
            setMenu(null);
          }} />
      )}
      {menu === 'priorities-off' && pendingLook && (
        <Sheet onClose={() => setMenu(null)} title="Turn off priorities?">
          <p class="muted">{(items ?? []).filter((i) => i.priority !== 'normal').length} tasks have a High or Low priority. They’ll all go back to Normal, in one list.</p>
          <button class="btn danger" data-testid="confirm-priorities-off" onClick={() => { backend.updateList(ctx, list, pendingLook, items ?? []); setMenu(null); }}>Turn off priorities</button>
          <button class="btn secondary" onClick={() => setMenu('edit')}>Keep them</button>
        </Sheet>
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

const CHANGE_ORDER = ['added', 'ticked', 'unticked', 'removed', 'brought back', 'changed'];
/** "Since you last looked: Sam added 3, ticked 2" — tap to see each change. */
function Changes({ changes }: { changes: Activity[] }) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const byPerson = new Map<string, Record<string, number>>();
  for (const a of changes) {
    const c = byPerson.get(a.by) ?? {};
    const n = /^\d+$/.test(a.text) ? Number(a.text) : 1;
    const k = a.type === 'item_added' ? 'added' : a.type === 'item_done' ? 'ticked' : a.type === 'item_undone' || a.type === 'unchecked_all' ? 'unticked'
      : a.type === 'items_deleted' ? 'removed' : a.type === 'items_restored' ? 'brought back' : 'changed';
    c[k] = (c[k] ?? 0) + (k === 'added' || k === 'ticked' || k === 'changed' ? 1 : n);
    byPerson.set(a.by, c);
  }
  const summary: ComponentChildren[] = [...byPerson].map(([who, c]) => (
    <span key={who}><b>{who}</b> {CHANGE_ORDER.filter((k) => c[k]).map((k) => `${k} ${c[k]}`).join(', ')}</span>
  ));
  return (
    <section class="changes" data-testid="changes">
      <button class="changes-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span class="changes-title">Since you last looked</span>
        <span class="changes-sum" data-testid="changes-summary">{summary}</span>
        <Icon name={open ? 'up' : 'down'} />
      </button>
      {open && (
        <ul class="changes-list">
          {changes.slice(0, 25).map((a) => <li key={a.id}><b>{a.by}</b> {describe(a)} <small class="muted">{timeAgo(a.at)}</small></li>)}
        </ul>
      )}
      <button class="changes-x" aria-label="Dismiss" onClick={() => setHidden(true)}>×</button>
    </section>
  );
}

function ItemRow({ item, category, showPriority, fresh, completing, editing, onEdit, onEndEdit, onToggle, onSave, onDelete, onReminder }: {
  item: Item; category: Category | null; showPriority: boolean; fresh: 'new' | 'changed' | null; completing: boolean; editing: boolean; onEdit: () => void; onEndEdit: () => void; onToggle: () => void;
  onSave: (t: string) => void; onDelete: () => void; onReminder: () => void;
}) {
  const due = item.remindAt && !item.done ? item.remindAt : null;
  return (
    <div class={`item ${item.done ? 'is-done' : ''} ${completing ? 'completing' : ''} ${fresh ? 'fresh' : ''}`}>
      <button class="check" role="checkbox" aria-checked={item.done || completing} aria-label={item.done ? `Untick ${item.text}` : `Tick ${item.text}`} onClick={onToggle} data-testid="check">
        {(item.done || completing) && <svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" /></svg>}
      </button>
      {editing ? (
        <EditItem initial={item.text} onDone={(t) => { if (t && t !== item.text) onSave(t); onEndEdit(); }}
          onDelete={() => { onDelete(); onEndEdit(); }} />
      ) : (
        <>
          <button class="item-text" onClick={onEdit} data-testid="item-text">
            <span>{item.text}{fresh && <em class={`fresh-tag ${fresh}`} data-testid="fresh-tag">{fresh}</em>}</span>
            {(category || (showPriority && !item.done && item.priority !== 'normal')) && (
              <span class="tags">
                {category && <em class="tag" style={categoryStyle(category.color)} data-testid="category-tag"><i />{category.name}</em>}
                {showPriority && !item.done && item.priority !== 'normal' && <em class={`tag prio-${item.priority}`} data-testid="priority-tag"><i />{item.priority === 'high' ? 'High' : 'Low'}</em>}
              </span>
            )}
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
