// Recent changes by either of you, newest first, grouped by day. Tap one to open its list.
import type { ComponentChildren } from 'preact';
import type { Activity, TaskList } from '../backend';
import { dayLabel, timeAgo } from '../util';
import { avatarClass } from './settings';

const isCount = (t: string) => /^\d+$/.test(t);
const q = (t: string) => <strong>“{t}”</strong>;

function describe(a: Activity): ComponentChildren {
  switch (a.type) {
    case 'list_created': return <>created the list</>;
    case 'list_renamed': return <>renamed a list to {q(a.text)}</>;
    case 'list_edited': return <>changed the list’s icon or colour</>;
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
    default: return <>made a change</>;
  }
}

export function ActivityFeed({ activity, lists, me, onOpen }: {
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
      <header class="top"><h1 class="title">Activity</h1></header>
      {activity && activity.length === 0 && (
        <div class="empty static"><strong>Nothing yet</strong><span>Changes either of you make will show up here.</span></div>
      )}
      <ul class="activity" data-testid="activity">{rows}</ul>
    </>
  );
}
