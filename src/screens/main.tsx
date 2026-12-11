// Signed-in shell: tabs, floating nav, the open list, undo bar, reminders, Android back button.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { backend, type Activity, type SessionUser, type Space, type SyncState, type TaskList } from '../backend';
import { onReminderTapped, syncReminders } from '../reminders';
import { Icon, ListSheet } from '../ui';
import { useBinState } from '../gestures';
import type { UpdateInfo } from '../updater';
import { ActivityFeed } from './activity';
import { Home } from './home';
import { ListDetail } from './list';
import { Settings, Share } from './settings';

type Tab = 'home' | 'share' | 'activity' | 'settings';
interface Undo { message: string; run: () => void; key: number }

export function Main({ user, spaceId, onToast, update, onCheckUpdate }: {
  user: SessionUser; spaceId: string; onToast: (m: string) => void; update: UpdateInfo | null; onCheckUpdate: () => Promise<void>;
}) {
  const ctx = useMemo(() => ({ spaceId, user }), [spaceId, user.uid, user.username]);
  const [space, setSpace] = useState<Space | null>(null);
  const [lists, setLists] = useState<TaskList[] | null>(null);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [openList, setOpenList] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | 'new-list'>(null);
  const [sync, setSync] = useState<SyncState>({ online: true, pending: 0 });
  const [undo, setUndo] = useState<Undo | null>(null);
  const addInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => backend.onSpace(spaceId, setSpace), [spaceId]);
  useEffect(() => backend.onLists(spaceId, setLists), [spaceId]);
  useEffect(() => backend.onActivity(spaceId, setActivity), [spaceId]);
  useEffect(() => backend.onSyncState(setSync), []);
  useEffect(() => backend.onReminders(spaceId, syncReminders), [spaceId]);
  useEffect(() => onReminderTapped((listId) => { setTab('home'); setOpenList(listId); }), []);

  // Undo bar disappears after a few seconds.
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 6000);
    return () => clearTimeout(t);
  }, [undo?.key]);
  const offerUndo = (message: string, run: () => void) => setUndo({ message, run, key: Date.now() });

  // Activity badge: changes by the other person since you last looked.
  const seenKey = `activity-seen-${spaceId}`;
  const [seenAt, setSeenAt] = useState(() => Number(localStorage.getItem(seenKey) ?? Date.now()));
  useEffect(() => {
    if (tab !== 'activity' || openList) return;
    const now = Date.now();
    localStorage.setItem(seenKey, String(now));
    setSeenAt(now);
  }, [tab, openList, activity]);
  const unseen = activity?.some((a) => a.by !== user.username && a.at > seenAt) ?? false;

  // Android back button: close sheet → close list → leave tab → exit
  const stateRef = useRef({ sheet, openList, tab });
  stateRef.current = { sheet, openList, tab };
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const h = CapApp.addListener('backButton', () => {
      const s = stateRef.current;
      if (s.sheet) setSheet(null);
      else if (s.openList) setOpenList(null);
      else if (s.tab !== 'home') setTab('home');
      else CapApp.exitApp();
    });
    return () => { h.then((x) => x.remove()); };
  }, []);

  const current = lists?.find((l) => l.id === openList) ?? null;
  // Leave a list only if it existed and then disappeared (someone deleted it) — a just-created
  // list may not have reached the snapshot yet.
  const seenOpen = useRef(false);
  useEffect(() => { seenOpen.current = false; }, [openList]);
  useEffect(() => {
    if (current) seenOpen.current = true;
    else if (openList && seenOpen.current) setOpenList(null);
  }, [lists, openList]);

  const go = (t: Tab) => { setOpenList(null); setTab(t); };
  const bin = useBinState();
  const binList = (l: TaskList) => {
    backend.deleteList(ctx, l).then((gone) => offerUndo(`Deleted “${l.name}”`, () => backend.restoreList(ctx, l, gone)));
  };
  const open = (listId: string) => { setTab('home'); setOpenList(listId); };

  return (
    <>
      <main class="screen with-nav">
        {current ? (
          <ListDetail ctx={ctx} list={current} space={space} addInputRef={addInputRef}
            onBack={() => setOpenList(null)} onToast={onToast} offerUndo={offerUndo} />
        ) : tab === 'home' ? (
          <Home ctx={ctx} lists={lists} space={space} sync={sync} onOpen={open} onNew={() => setSheet('new-list')} onBin={binList} />
        ) : tab === 'share' ? (
          <Share space={space} user={user} onToast={onToast} />
        ) : tab === 'activity' ? (
          <ActivityFeed activity={activity} lists={lists} me={user.username} onOpen={open} />
        ) : (
          <Settings user={user} update={update} onCheckUpdate={onCheckUpdate} />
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
        <NavBtn label="Share" icon="people" on={tab === 'share' && !current} onClick={() => go('share')} />
        <button class={`fab ${bin.active ? 'bin' : ''} ${bin.over ? 'over' : ''}`} data-bin data-testid="fab"
          aria-label={bin.active ? 'Drop here to delete' : current ? 'Add item' : 'New list'}
          onClick={() => (current ? addInputRef.current?.focus() : setSheet('new-list'))}>
          <Icon name={bin.active ? 'trash' : 'plus'} />
        </button>
        <NavBtn label="Activity" icon="clock" on={tab === 'activity' && !current} badge={unseen} onClick={() => go('activity')} />
        <NavBtn label="Settings" icon="gear" on={tab === 'settings' && !current} badge={!!update} onClick={() => go('settings')} />
      </nav>
      {sheet === 'new-list' && (
        <ListSheet title="New list" cta="Create list" onClose={() => setSheet(null)} onSubmit={(look) => {
          setSheet(null);
          open(backend.createList(ctx, look));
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
