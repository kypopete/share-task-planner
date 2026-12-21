// Inbox: nudges from the other person (tap to read, then jump to the list), and the activity feed
// of recent changes by either of you.
import type { ComponentChildren } from 'preact';
import type { Activity, Nudge, SessionUser, TaskList } from '../backend';
import { Icon, Sheet } from '../ui';
import { dayLabel, gradientOf, timeAgo, whenLabel } from '../util';
import { avatarClass } from './settings';

const isCount = (t: string) => /^\d+$/.test(t);
const q = (t: string) => <strong>“{t}”</strong>;
/** priority_set entries store "high:Milk". */
export const splitPriority = (t: string) => { const i = t.indexOf(':'); return [t.slice(0, i), t.slice(i + 1)] as const; };

export function describe(a: Activity): ComponentChildren {
  switch (a.type) {
    case 'list_created': return <>created the list</>;
    case 'list_renamed': return <>renamed a list to {q(a.text)}</>;
    case 'list_edited': return <>changed the list’s look or settings</>;
    case 'list_deleted': return <>deleted the list</>;
    case 'list_restored': return <>brought back the list</>;
    case 'item_added': return <>added {q(a.text)}</>;
    case 'item_edited': return <>changed an item to {q(a.text)}</>;
    case 'item_done': return <>ticked {q(a.text)}</>;
    case 'item_undone': return <>unticked {q(a.text)}</>;
    case 'items_deleted': return isCount(a.text) ? <>deleted {a.text} items</> : <>deleted {q(a.text)}</>;
    case 'items_restored': return isCount(a.text) ? <>brought back {a.text} items</> : <>brought back {q(a.text)}</>;
    case 'unchecked_all': return <>unticked all {a.text} items</>;
    case 'reminder_set': return <>set a reminder for {q(a.text)}</>;
    case 'priority_set': { const [p, t] = splitPriority(a.text); return <>made {q(t)} {p} priority</>; }
    case 'category_set': { // stored as "Category\nitem"; no category = taken out of one
      const [cat, ...rest] = a.text.split('\n');
      return cat ? <>moved {q(rest.join(' '))} to {cat}</> : <>took {q(rest.join(' '))} out of its category</>;
    }
    case 'nudged': return a.text ? <>sent a nudge: {q(a.text)}</> : <>sent a nudge</>;
    default: return <>made a change</>;
  }
}

export type InboxView = 'nudges' | 'activity';

export function Inbox({ view, onView, nudges, activity, lists, user, onOpenList, onOpenNudge }: {
  view: InboxView; onView: (v: InboxView) => void; nudges: Nudge[] | null; activity: Activity[] | null; lists: TaskList[] | null;
  user: SessionUser; onOpenList: (listId: string) => void; onOpenNudge: (n: Nudge) => void;
}) {
  const unread = nudges?.filter((n) => isUnread(n, user)).length ?? 0;
  return (
    <>
      <header class="top"><h1 class="title">Inbox</h1></header>
      <div class="segmented" role="tablist">
        <button role="tab" aria-selected={view === 'nudges'} class={view === 'nudges' ? 'on' : ''} onClick={() => onView('nudges')} data-testid="inbox-nudges">
          Nudges{unread > 0 && <b class="count-badge">{unread}</b>}
        </button>
        <button role="tab" aria-selected={view === 'activity'} class={view === 'activity' ? 'on' : ''} onClick={() => onView('activity')} data-testid="inbox-activity">
          Activity
        </button>
      </div>
      {view === 'nudges'
        ? <NudgeList nudges={nudges} lists={lists} user={user} onOpen={onOpenNudge} />
        : <ActivityFeed activity={activity} lists={lists} me={user.username} onOpen={onOpenList} />}
    </>
  );
}

export const isUnread = (n: Nudge, user: SessionUser) => n.fromUid !== user.uid && !n.readBy.includes(user.uid);

function NudgeList({ nudges, lists, user, onOpen }: { nudges: Nudge[] | null; lists: TaskList[] | null; user: SessionUser; onOpen: (n: Nudge) => void }) {
  if (nudges && nudges.length === 0) {
    return (
      <div class="empty static"><strong>No nudges yet</strong>
        <span>Open a list and tap <Icon name="wave" /> to nudge the other person about it.</span></div>
    );
  }
  return (
    <ul class="activity nudges" data-testid="nudges">
      {nudges?.map((n) => {
        const mine = n.fromUid === user.uid;
        const list = lists?.find((l) => l.id === n.listId);
        return (
          <li key={n.id}>
            <button class={`act nudge-row ${isUnread(n, user) ? 'unread' : ''}`} onClick={() => onOpen(n)} data-testid="nudge-entry" data-from={n.from}>
              <span class={avatarClass(n.from)}>{n.from.slice(0, 1).toUpperCase()}</span>
              <span class="act-text">
                <span><b>{mine ? 'You' : n.from}</b> {mine ? 'sent a nudge' : 'nudged you'} · {list?.icon ?? ''} {n.listName}</span>
                {n.message && <span class="nudge-preview">“{n.message}”</span>}
                <small class="muted">{timeAgo(n.at)}{mine && n.readBy.length > 1 ? ' · seen' : ''}</small>
              </span>
              {isUnread(n, user) && <i class="unread-dot" aria-label="unread" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** One nudge, opened: the message, and a button to the list. */
export function NudgeView({ nudge, list, user, onOpenList, onReply, onClose }: {
  nudge: Nudge; list: TaskList | null; user: SessionUser; onOpenList: () => void; onReply: () => void; onClose: () => void;
}) {
  const mine = nudge.fromUid === user.uid;
  const left = list ? list.total - list.doneCount : nudge.left;
  return (
    <Sheet title={mine ? 'Your nudge' : `${nudge.from} nudged you`} onClose={onClose}>
      <p class="muted small">{whenLabel(nudge.at)}</p>
      <div class="bubble" data-testid="nudge-message">{nudge.message || <span class="muted">No message, just a nudge 👋</span>}</div>
      {list ? (
        <button class={`card list-card mini grad-${gradientOf(list.color)}`} onClick={onOpenList} data-testid="nudge-open-list">
          <span class="icon-tile" aria-hidden="true">{list.icon || '📝'}</span>
          <div class="lc-text"><h2>{list.name}</h2><p class="lc-meta">{left ? `${left} left to do` : 'All done'} · open list</p></div>
          <Icon name="back" />
        </button>
      ) : <p class="muted">“{nudge.listName}” has been deleted.</p>}
      {!mine && list && <button class="btn secondary" onClick={onReply} data-testid="nudge-reply"><Icon name="wave" />Nudge back</button>}
    </Sheet>
  );
}

function ActivityFeed({ activity, lists, me, onOpen }: {
  activity: Activity[] | null; lists: TaskList[] | null; me: string; onOpen: (listId: string) => void;
}) {
  const exists = new Set(lists?.map((l) => l.id));
  const rows: ComponentChildren[] = [];
  let lastDay = '';
  for (const a of activity ?? []) {
    const day = dayLabel(a.at);
    if (day !== lastDay) { rows.push(<li class="act-day" key={`d-${day}`}>{day}</li>); lastDay = day; }
    rows.push(
      <li key={a.id}>
        <button class={`act ${a.by === me ? 'mine' : ''}`} disabled={!exists.has(a.listId)} onClick={() => onOpen(a.listId)} data-testid="activity-entry">
          <span class={avatarClass(a.by)}>{a.by.slice(0, 1).toUpperCase()}</span>
          <span class="act-text">
            <span><b>{a.by === me ? 'You' : a.by}</b> {describe(a)}</span>
            <small class="muted">{a.listName} · {timeAgo(a.at)}</small>
          </span>
        </button>
      </li>,
    );
  }
  return (
    <>
      {activity && activity.length === 0 && (
        <div class="empty static"><strong>Nothing yet</strong><span>Changes either of you make will show up here.</span></div>
      )}
      <ul class="activity" data-testid="activity">{rows}</ul>
    </>
  );
}
