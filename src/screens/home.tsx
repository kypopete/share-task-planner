// Lists overview: a compact summary, then every list as a card. Long-press a card to reorder.
import { backend, type Ctx, type Space, type SyncState, type TaskList } from '../backend';
import { GestureList } from '../gestures';
import { Icon, Num, Progress, Ring } from '../ui';
import { gradientOf, timeAgo, whenLabel } from '../util';
import type { Seen } from '../seen';

export function SyncPill({ sync }: { sync: SyncState }) {
  const synced = sync.lastSynced ? `synced ${timeAgo(sync.lastSynced)}` : 'not synced yet';
  const [cls, label] = !sync.online
    ? ['off', sync.pending ? `Offline · ${sync.pending} waiting` : `Offline · ${synced}`]
    : sync.pending ? ['busy', 'Syncing…'] : ['', 'Live'];
  return <span class={`pill live ${cls}`} data-testid="live"
    title={sync.online ? 'Live means everything you’ve changed has reached the other phone' : `Showing the copy on this phone, ${synced}. Changes are saved and sent when you’re back online.`}><i />{label}</span>;
}

export function Home({ ctx, lists, space, sync, seen, onOpen, onNew, onBin }: {
  ctx: Ctx; lists: TaskList[] | null; space: Space | null; sync: SyncState; seen: Seen | null; onOpen: (id: string) => void; onNew: () => void;
  onBin: (list: TaskList) => void;
}) {
  const open = lists?.reduce((n, l) => n + (l.total - l.doneCount), 0) ?? 0;
  const total = lists?.reduce((n, l) => n + l.total, 0) ?? 0;
  const pct = total ? Math.round(((total - open) / total) * 100) : 0;
  const people = space ? Object.keys(space.memberNames).length : 0;
  return (
    <>
      <header class="top">
        <h1 class="title">Lists</h1>
        <SyncPill sync={sync} />
      </header>
      <section class="summary-row">
        <div class="summary-line">
          <Num value={open} class="xl" label={`${open} to do`} />
          <div class="summary-text">
            <strong>{open === 1 ? 'thing to do' : 'things to do'}</strong>
            <span class="muted small" data-testid="summary">
              {total === 0 ? 'Nothing yet' : open === 0 ? 'All clear — nice one' : `${pct}% done · ${lists?.length ?? 0} ${lists?.length === 1 ? 'list' : 'lists'}`}
              {space ? ` · ${space.name}, ${people} ${people === 1 ? 'person' : 'people'}` : ''}
            </span>
          </div>
        </div>
        {total > 0 && <Progress value={(total - open) / total} />}
      </section>
      {lists === null ? null : lists.length === 0 ? (
        <button class="empty" onClick={onNew}>
          <strong>No lists yet</strong>
          <span>Tap + to make your first one.</span>
        </button>
      ) : (
        <>
          <GestureList items={lists} class="lists" testId="lists"
            onMove={(l, order) => backend.reorderList(ctx, l.id, order)} onBin={onBin}
            render={(l) => <ListCard list={l} onOpen={() => onOpen(l.id)}
              changed={!!seen && l.updatedBy !== ctx.user.username && !!l.updatedBy && l.updatedAt > (seen[l.id] ?? 0)} />} />
          <p class="muted small center-text hint-line">Hold a list to move it, or drag it onto the bin</p>
        </>
      )}
    </>
  );
}

function ListCard({ list, onOpen, changed }: { list: TaskList; onOpen: () => void; changed: boolean }) {
  const finished = list.total > 0 && list.doneCount >= list.total;
  const due = list.remindAt && list.remindAt > Date.now() - 3600e3 ? list.remindAt : null;
  return (
    <button class={`card list-card grad-${gradientOf(list.color)} ${finished ? 'finished' : ''}`} onClick={onOpen}
      data-testid="list-card" data-name={list.name} data-changed={changed ? '1' : undefined}>
      <span class="icon-tile" aria-hidden="true" data-testid="list-icon">{list.icon || '📝'}</span>
      <div class="lc-text">
        <h2>{list.name}</h2>
        <p class="lc-meta">
          {finished ? <b>All done</b> : list.total === 0 ? 'Empty' : <span role="img" aria-label={`${list.doneCount} of ${list.total} done`}>{list.doneCount} of {list.total}</span>}
          {list.updatedBy ? <span class={changed ? 'fresh-meta' : ''}> · {list.updatedBy} · {timeAgo(list.updatedAt)}</span> : ''}
        </p>
        {due && <p class="lc-meta remind-line" data-testid="list-reminder"><Icon name="bell" />{whenLabel(due)}</p>}
      </div>
      {changed && <i class="new-dot" aria-label="changed since you last looked" data-testid="changed-dot" />}
      <Ring value={list.total ? list.doneCount / list.total : 0} size={40} />
    </button>
  );
}
