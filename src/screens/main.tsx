// Signed-in shell: tabs, floating nav, the open list, undo bar, reminders, nudges (inbox, push,
// arrival banner), "seen" tracking for what-changed, Android back button.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { backend, type Activity, type Nudge, type Reminder, type SessionUser, type Space, type SyncState, type TaskList } from '../backend';
import { feel } from '../tactile';
import { ensureNotifyPermission, onNotificationTapped, showNudgeNow, syncReminders } from '../reminders';
import { initPush, type NudgeTap } from '../push';
import { PUSH_ENABLED } from '../push-config';
import { gradientOf } from '../util';
import { FIRST_RUN, loadSeen, saveSeen, type Seen } from '../seen';
import { Icon, ListSheet, NudgeSheet, Sheet } from '../ui';
import { useBinState } from '../gestures';
import type { UpdateInfo } from '../updater';
import { Inbox, NudgeView, isUnread, type InboxView } from './inbox';
import { Home } from './home';
import { ListDetail } from './list';
import { DeleteSpaceSheet, NewSpaceSheet, Settings, Share, peopleLabel } from './settings';

type Tab = 'home' | 'share' | 'inbox' | 'settings';
interface Undo { message: string; run: () => void; key: number }

export function Main({ user, spaceId, spaces, onToast, update, onCheckUpdate }: {
  user: SessionUser; spaceId: string; spaces: Space[]; onToast: (m: string) => void; update: UpdateInfo | null; onCheckUpdate: () => Promise<void>;
}) {
  const ctx = useMemo(() => ({ spaceId, user }), [spaceId, user.uid, user.username]);
  const [space, setSpace] = useState<Space | null>(null);
  const [lists, setLists] = useState<TaskList[] | null>(null);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [nudges, setNudges] = useState<Nudge[] | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [inboxView, setInboxView] = useState<InboxView>('nudges');
  const [openList, setOpenList] = useState<string | null>(null);
  const [openNudge, setOpenNudge] = useState<string | null>(null);
  const [composeFor, setComposeFor] = useState<string | null>(null);
  const [arrival, setArrival] = useState<Nudge | null>(null);
  const [sheet, setSheet] = useState<null | 'new-list' | 'new-space' | 'switch-space'>(null);
  const [deleting, setDeleting] = useState<Space | null>(null);
  const [sync, setSync] = useState<SyncState>({ online: true, pending: 0, lastSynced: null });
  const [undo, setUndo] = useState<Undo | null>(null);
  const addInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => backend.onSpace(spaceId, setSpace), [spaceId]);
  useEffect(() => backend.onLists(spaceId, setLists), [spaceId]);
  useEffect(() => backend.onActivity(spaceId, setActivity), [spaceId]);
  useEffect(() => backend.onNudges(spaceId, setNudges), [spaceId]);
  useEffect(() => backend.onSyncState(setSync), []);
  // Reminders from every space you're in, so switching spaces doesn't cancel the others'.
  const spaceIds = spaces.map((s) => s.id).sort().join(',');
  useEffect(() => {
    const all = new Map<string, Reminder[]>();
    const unsubs = (spaceIds ? spaceIds.split(',') : [spaceId]).map((sid) => backend.onReminders(sid, (r) => {
      all.set(sid, r.map((x) => ({ ...x, spaceId: sid })));
      syncReminders([...all.values()].flat());
    }));
    return () => unsubs.forEach((u) => u());
  }, [spaceIds]);

  const open = (listId: string) => { setTab('home'); setOpenList(listId); setOpenNudge(null); };
  const showNudge = (id: string) => { setTab('inbox'); setInboxView('nudges'); setOpenList(null); setOpenNudge(id); };
  // A tapped notification from another space: switch to it, and pick the tap up once it's open.
  const tapped = (t: NudgeTap) => {
    if (t.spaceId && t.spaceId !== spaceId) { sessionStorage.setItem('pending-tap', JSON.stringify(t)); backend.switchSpace(user, t.spaceId); return; }
    if (t.nudgeId) showNudge(t.nudgeId); else if (t.listId) open(t.listId);
  };
  useEffect(() => {
    const pending = JSON.parse(sessionStorage.getItem('pending-tap') ?? 'null') as NudgeTap | null;
    if (pending?.spaceId === spaceId) { sessionStorage.removeItem('pending-tap'); tapped(pending); }
    return onNotificationTapped(tapped);
  }, []);
  // This phone's push token goes on every space you're in, so nudges reach you from all of them.
  const [pushToken, setPushToken] = useState<string | null>(null);
  useEffect(() => initPush(setPushToken, tapped), []);
  useEffect(() => {
    if (pushToken) (spaceIds ? spaceIds.split(',') : [spaceId]).forEach((sid) => backend.registerPushToken({ spaceId: sid, user }, pushToken));
  }, [pushToken, spaceIds]);

  // A nudge for me arrives: banner if the app is open; a notification from this phone if it's in
  // the background and push isn't set up (with push, the push itself is the notification).
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!nudges) return;
    const notifiedKey = `nudges-notified-${spaceId}-${user.uid}`;
    if (!known.current) {
      known.current = new Set(JSON.parse(localStorage.getItem(notifiedKey) ?? '[]'));
      if (!localStorage.getItem(notifiedKey)) nudges.forEach((n) => known.current!.add(n.id)); // first run: old ones aren't news
    }
    for (const n of nudges) {
      if (known.current.has(n.id)) continue;
      known.current.add(n.id);
      if (!isUnread(n, user)) continue;
      if (document.hidden) { if (!PUSH_ENABLED) showNudgeNow(n); } else setArrival(n);
    }
    localStorage.setItem(notifiedKey, JSON.stringify([...known.current].slice(-200)));
  }, [nudges]);
  useEffect(() => {
    if (!arrival) return;
    const t = setTimeout(() => setArrival(null), 7000);
    return () => clearTimeout(t);
  }, [arrival?.id]);

  // Opening a nudge marks it read (so the other person sees "seen").
  const current = lists?.find((l) => l.id === openList) ?? null;
  const nudge = nudges?.find((n) => n.id === openNudge) ?? null;
  useEffect(() => { if (nudge && isUnread(nudge, user)) backend.markNudgeRead(ctx, nudge.id); }, [nudge?.id]);

  // Undo bar disappears after a few seconds.
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 6000);
    return () => clearTimeout(t);
  }, [undo?.key]);
  const offerUndo = (message: string, run: () => void) => setUndo({ message, run, key: Date.now() });

  // Inbox badge: unread nudges, or changes by the other person since you last looked at Activity.
  const seenKey = `activity-seen-${spaceId}`;
  const [activitySeenAt, setActivitySeenAt] = useState(() => Number(localStorage.getItem(seenKey) ?? Date.now()));
  useEffect(() => {
    if (tab !== 'inbox' || inboxView !== 'activity' || openList) return;
    const now = Date.now();
    localStorage.setItem(seenKey, String(now));
    setActivitySeenAt(now);
  }, [tab, inboxView, openList, activity]);
  const unreadNudges = nudges?.filter((n) => isUnread(n, user)).length ?? 0;
  const unseen = unreadNudges > 0 || (activity?.some((a) => a.by !== user.username && a.type !== 'nudged' && a.at > activitySeenAt) ?? false);
  const goInbox = () => { setInboxView(unreadNudges ? 'nudges' : inboxView); go('inbox'); };

  // When you last looked at each list (this phone), for "since you last looked" and the dots on cards.
  // First run on this phone: remember when, so changes made before it don't all count as new.
  const [seen, setSeen] = useState<Seen>(() => {
    const s = loadSeen(spaceId, user.uid) ?? { [FIRST_RUN]: Date.now() };
    saveSeen(spaceId, user.uid, s);
    return s;
  });
  const markSeen = (listId: string) => setSeen((s) => { const n = { ...s, [listId]: Date.now() }; saveSeen(spaceId, user.uid, n); return n; });

  // Android back button: close sheet → close list → leave tab → exit
  const stateRef = useRef({ sheet, openList, tab, openNudge, composeFor, deleting });
  stateRef.current = { sheet, openList, tab, openNudge, composeFor, deleting };
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const h = CapApp.addListener('backButton', () => {
      const s = stateRef.current;
      if (s.deleting) setDeleting(null);
      else if (s.composeFor) setComposeFor(null);
      else if (s.sheet) setSheet(null);
      else if (s.openNudge) setOpenNudge(null);
      else if (s.openList) setOpenList(null);
      else if (s.tab !== 'home') setTab('home');
      else CapApp.exitApp();
    });
    return () => { h.then((x) => x.remove()); };
  }, []);

  // Leave a list only if it existed and then disappeared (someone deleted it) — a just-created
  // list may not have reached the snapshot yet.
  const seenOpen = useRef(false);
  useEffect(() => { seenOpen.current = false; }, [openList]);
  useEffect(() => {
    if (current) seenOpen.current = true;
    else if (openList && seenOpen.current) setOpenList(null);
  }, [lists, openList]);

  const go = (t: Tab) => { setOpenList(null); setTab(t); };
  const switchTo = (id: string) => { if (id !== spaceId) backend.switchSpace(user, id); };
  const bin = useBinState();
  const binList = (l: TaskList) => {
    backend.deleteList(ctx, l).then((gone) => offerUndo(`Deleted “${l.name}”`, () => backend.restoreList(ctx, l, gone)));
  };
  const others = space ? Object.entries(space.memberNames).filter(([uid]) => uid !== user.uid).map(([, n]) => n) : [];
  const composeList = lists?.find((l) => l.id === composeFor) ?? null;
  const startNudge = (listId: string) => {
    if (!others.length) { onToast('Invite someone on the Share tab first, then you can nudge them.'); return; }
    setComposeFor(listId);
  };

  return (
    <>
      {arrival && (
        <button class="arrival" data-testid="nudge-arrival" onClick={() => { showNudge(arrival.id); setArrival(null); }}>
          <span class="arrival-wave" aria-hidden="true">👋</span>
          <span><b>{arrival.from} nudged you</b><small>{arrival.listName} · tap to read</small></span>
        </button>
      )}
      <main class="screen with-nav">
        {current ? (
          <ListDetail key={current.id} ctx={ctx} list={current} space={space} addInputRef={addInputRef} sync={sync}
            activity={activity} seenAt={seen[current.id] ?? 0} onSeen={() => markSeen(current.id)}
            onBack={() => setOpenList(null)} onToast={onToast} offerUndo={offerUndo} onNudge={() => startNudge(current.id)} canNudge={others.length > 0} />
        ) : tab === 'home' ? (
          <Home ctx={ctx} lists={lists} space={space} sync={sync} seen={seen} onOpen={open} onNew={() => setSheet('new-list')} onBin={binList}
            onSwitchSpace={() => setSheet('switch-space')} />
        ) : tab === 'share' ? (
          <Share spaces={spaces} currentId={spaceId} user={user} onToast={onToast} onSwitch={switchTo} onBin={setDeleting} />
        ) : tab === 'inbox' ? (
          <Inbox view={inboxView} onView={setInboxView} nudges={nudges} activity={activity} lists={lists} user={user}
            onOpenList={open} onOpenNudge={(n) => setOpenNudge(n.id)} />
        ) : (
          <Settings user={user} update={update} onCheckUpdate={onCheckUpdate} sync={sync} />
        )}
      </main>
      {undo && (
        <div class="undo-bar" role="status" data-testid="undo-bar">
          <span>{undo.message}</span>
          <button onClick={() => { undo.run(); setUndo(null); }} data-testid="undo">Undo</button>
        </div>
      )}
      <nav class="nav" aria-label="Main">
        <NavBtn label="Lists" icon="home" on={tab === 'home' && !current} onClick={() => go('home')} />
        <NavBtn label="Spaces" icon="people" on={tab === 'share' && !current} onClick={() => go('share')} />
        <button class={`fab ${bin.active ? 'bin' : ''} ${bin.over ? 'over' : ''} ${tab === 'share' && !current && !bin.active ? 'space' : ''}`} data-bin data-testid="fab"
          aria-label={bin.active ? 'Drop here to delete' : current ? 'Add item' : tab === 'share' ? 'New space' : 'New list'}
          onClick={() => (current ? addInputRef.current?.focus() : setSheet(tab === 'share' ? 'new-space' : 'new-list'))}>
          <Icon name={bin.active ? 'trash' : 'plus'} />
        </button>
        <NavBtn label={unreadNudges ? `Inbox, ${unreadNudges} unread` : 'Inbox'} icon="inbox" on={tab === 'inbox' && !current} badge={unseen} onClick={goInbox} />
        <NavBtn label="Settings" icon="gear" on={tab === 'settings' && !current} badge={!!update} onClick={() => go('settings')} />
      </nav>
      {sheet === 'new-list' && (
        <ListSheet title="New list" cta="Create list" onClose={() => setSheet(null)} onSubmit={(look) => {
          setSheet(null);
          open(backend.createList(ctx, look));
        }} />
      )}
      {sheet === 'new-space' && <NewSpaceSheet user={user} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'switch-space' && (
        <Sheet title="Your spaces" onClose={() => setSheet(null)}>
          <div class="space-pick">
            {spaces.map((s) => (
              <button key={s.id} class={`space-opt ${s.id === spaceId ? 'on' : ''}`} onClick={() => { setSheet(null); switchTo(s.id); }} data-testid="space-option" data-name={s.name}>
                <span class={`icon-tile sm grad-${gradientOf(s.color)}`} aria-hidden="true">{s.icon}</span>
                <b>{s.name}</b><small class="muted">{peopleLabel(s, user)}</small>
                {s.id === spaceId && <Icon name="check" />}
              </button>
            ))}
          </div>
          <button class="btn secondary" onClick={() => setSheet('new-space')} data-testid="switch-new-space"><Icon name="plus" />New space</button>
        </Sheet>
      )}
      {deleting && <DeleteSpaceSheet space={deleting} user={user} lists={deleting.id === spaceId ? lists?.length ?? null : undefined}
        onClose={() => setDeleting(null)} onDelete={async () => {
          const next = deleting.id === spaceId ? spaces.find((s) => s.id !== deleting.id)?.id ?? null : spaceId;
          await backend.deleteSpace(user, deleting, next);
          feel('click');
          onToast(`Deleted “${deleting.name}”`);
          setDeleting(null);
        }} />}
      {nudge && !current && (
        <NudgeView nudge={nudge} list={lists?.find((l) => l.id === nudge.listId) ?? null} user={user}
          onOpenList={() => open(nudge.listId)} onReply={() => { setOpenNudge(null); startNudge(nudge.listId); }}
          onClose={() => setOpenNudge(null)} />
      )}
      {composeList && (
        <NudgeSheet to={others} list={composeList} onClose={() => setComposeFor(null)} onSend={(message) => {
          setComposeFor(null);
          backend.sendNudge(ctx, composeList, message);
          ensureNotifyPermission(); // so their nudges back can reach this phone too
          onToast(sync.online ? `Nudge sent to ${others.join(' and ')}` : 'You’re offline: the nudge will send when you reconnect');
        }} />
      )}
    </>
  );
}

function NavBtn({ label, icon, on, onClick, badge }: { label: string; icon: string; on: boolean; onClick: () => void; badge?: boolean }) {
  return (
    <button class={`nav-btn ${on ? 'on' : ''}`} aria-label={label} aria-current={on ? 'page' : undefined} onClick={onClick} data-testid={`nav-${icon}`}>
      <Icon name={icon} />
      <i class="nav-dot" />
      {badge && <i class="nav-badge" data-testid={`badge-${icon}`} />}
    </button>
  );
}
