// Lists overview: a compact summary, then every list as a card. Long-press a card to reorder.
import { backend, type Ctx, type Space, type SyncState, type TaskList } from '../backend';
import { Dots } from '../dots';
import { GestureList } from '../gestures';
import { Ring } from '../ui';
import { gradientOf, timeAgo } from '../util';

export function SyncPill({ sync }: { sync: SyncState }) {
  const [cls, label] = !sync.online
    ? ['off', sync.pending ? `Offline · ${sync.pending} waiting` : 'Offline']
    : sync.pending ? ['busy', 'Syncing…'] : ['', 'Live'];
  return <span class={`pill live ${cls}`} data-testid="live" title="Live means everything you’ve changed has reached the other phone"><i />{label}</span>;
}

export function Home({ ctx, lists, space, sync, onOpen, onNew }: {
  ctx: Ctx; lists: TaskList[] | null; space: Space | null; sync: SyncState; onOpen: (id: string) => void; onNew: () => void;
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
        <Dots text={String(open)} size={10} label={`${open} to do`} />
        <div class="summary-text">
          <strong>to do</strong>
          <span class="muted small" data-testid="summary">
            {total === 0 ? 'Nothing yet' : `${pct}% done · ${lists?.length ?? 0} ${lists?.length === 1 ? 'list' : 'lists'}`}
            {space ? ` · ${space.name}, ${people} ${people === 1 ? 'person' : 'people'}` : ''}
          </span>
        </div>
      </section>
      {lists === null ? null : lists.length === 0 ? (
        <button class="empty" onClick={onNew}>
          <strong>No lists yet</strong>
          <span>Tap + to make your first one.</span>
        </button>
      ) : (
        <>
          <GestureList items={lists} class="lists" testId="lists"
            onMove={(l, order) => backend.reorderList(ctx, l.id, order)}
            render={(l) => <ListCard list={l} onOpen={() => onOpen(l.id)} />} />
          {lists.length > 1 && <p class="muted small center-text hint-line">Press and hold a list to move it</p>}
        </>
      )}
    </>
  );
}

function ListCard({ list, onOpen }: { list: TaskList; onOpen: () => void }) {
  const finished = list.total > 0 && list.doneCount >= list.total;
  return (
    <button class={`card list-card grad-${gradientOf(list.color)} ${finished ? 'finished' : ''}`} onClick={onOpen}
      data-testid="list-card" data-name={list.name}>
      <div class="lc-text">
        <h2>{list.name}</h2>
        <div class="lc-count">
          {finished
            ? <span class="pill done-pill">All done</span>
            : <><Dots text={`${list.doneCount}/${list.total}`} size={4.5} label={`${list.doneCount} of ${list.total} done`} /><span>done</span></>}
        </div>
        <p class="lc-meta">{list.updatedBy ? `${list.updatedBy} · ${timeAgo(list.updatedAt)}` : timeAgo(list.updatedAt)}</p>
      </div>
      <Ring value={list.total ? list.doneCount / list.total : 0} size={52} />
    </button>
  );
}
