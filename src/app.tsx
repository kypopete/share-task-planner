import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import {
  backend,
  friendlyError,
  normaliseUsername,
  USERNAME_RE,
  type Item,
  type Profile,
  type SessionUser,
  type Space,
  type TaskList,
} from './backend';
import { firebaseConfigured } from './firebase-config';
import { Dots } from './dots';
import { APP_VERSION, checkForUpdate, installUpdate, type UpdateInfo } from './updater';

export const GRADIENTS = ['sunset', 'teal', 'magenta', 'indigo', 'sky', 'lime'];

type Tab = 'home' | 'share' | 'updates' | 'settings';

function timeAgo(ms: number) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

// ───────────────────────── root ─────────────────────────
export function App() {
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [toast, setToast] = useState('');
  const { update, dismiss, checkNow } = useUpdates();

  useEffect(() => backend.onAuth(setUser), []);
  useEffect(() => {
    if (!user) { setProfile(undefined); return; }
    return backend.onProfile(user.uid, setProfile);
  }, [user?.uid]);
  useEffect(() => {
    const h = (e: Event) => setToast(friendlyError((e as CustomEvent).detail));
    window.addEventListener('backend-error', h);
    return () => window.removeEventListener('backend-error', h);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), toast.length > 80 ? 12000 : 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const notConfigured = backend.kind === 'firebase' && !firebaseConfigured;
  let body: ComponentChildren;
  if (notConfigured) body = <Centered title="Almost there">Firebase isn’t configured in this build yet.</Centered>;
  else if (user === undefined || (user && profile === undefined)) body = <Splash />;
  else if (!user) body = <AuthScreen onError={setToast} />;
  else if (!profile) body = <ChooseUsername uid={user.uid} onError={setToast} />;
  else if (!profile.spaceId) body = <SpaceSetup user={{ uid: user.uid, username: profile.username }} onError={setToast} />;
  else body = <Main user={{ uid: user.uid, username: profile.username }} spaceId={profile.spaceId} onToast={setToast}
    update={update} onCheckUpdate={async () => { if (!(await checkNow())) setToast(`You’re on the latest version (${APP_VERSION}).`); }} />;

  return (
    <div class="app">
      {update && <UpdateBanner info={update} onDismiss={dismiss} onError={setToast} />}
      {body}
      {toast && <div class="toast" role="alert" data-testid="toast">{toast}</div>}
    </div>
  );
}

/**
 * Looks for a newer GitHub release when the app starts, whenever it comes back to the foreground,
 * and every 30 minutes while open. At most one request a minute (GitHub allows 60 an hour).
 */
function useUpdates() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const dismissed = useRef('');
  const lastCheck = useRef(0);
  const checkNow = async () => {
    lastCheck.current = Date.now();
    const u = await checkForUpdate();
    setUpdate(u);
    if (u) dismissed.current = '';
    return u;
  };
  useEffect(() => {
    const maybeCheck = () => {
      if (Date.now() - lastCheck.current < 60_000) return;
      lastCheck.current = Date.now();
      checkForUpdate().then((u) => setUpdate(u && u.version !== dismissed.current ? u : null));
    };
    maybeCheck();
    const onVisible = () => { if (document.visibilityState === 'visible') maybeCheck(); };
    document.addEventListener('visibilitychange', onVisible);
    const resume = Capacitor.isNativePlatform() ? CapApp.addListener('resume', maybeCheck) : null;
    const t = setInterval(maybeCheck, 30 * 60 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      resume?.then((h) => h.remove());
      clearInterval(t);
    };
  }, []);
  // "Later" hides this version until the app is restarted or the user checks by hand
  const dismiss = () => { if (update) dismissed.current = update.version; setUpdate(null); };
  return { update, dismiss, checkNow };
}

function Splash() {
  return <div class="splash"><Dots text="..." size={10} className="pulse" label="Loading" /></div>;
}

function Centered({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <div class="screen center">
      <h1 class="title">{title}</h1>
      <p class="muted">{children}</p>
    </div>
  );
}

// ───────────────────────── auth ─────────────────────────
function AuthScreen({ onError }: { onError: (m: string) => void }) {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = USERNAME_RE.test(normaliseUsername(username)) && password.length >= 6;

  async function submit(e: Event) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      if (mode === 'up') await backend.signUp(username, password);
      else await backend.signIn(username, password);
    } catch (err) {
      onError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="screen auth" onSubmit={submit}>
      <div class="auth-hero">
        <Dots text="2/2" size={11} className="hero-dots" label="" />
        <h1 class="title">Planner</h1>
        <p class="muted">Shared lists for two.</p>
      </div>
      <div class="seg" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'in'} class={mode === 'in' ? 'on' : ''} onClick={() => setMode('in')}>Sign in</button>
        <button type="button" role="tab" aria-selected={mode === 'up'} class={mode === 'up' ? 'on' : ''} onClick={() => setMode('up')} data-testid="tab-signup">Create account</button>
      </div>
      <label class="field">
        <span>Username</span>
        <input data-testid="username" autoCapitalize="none" autoCorrect="off" autoComplete="username" value={username}
          onInput={(e) => setUsername((e.target as HTMLInputElement).value)} placeholder="e.g. pete" />
      </label>
      {mode === 'up' && username && !USERNAME_RE.test(normaliseUsername(username)) && (
        <p class="hint">3–20 letters, numbers or underscores.</p>
      )}
      <label class="field">
        <span>Password</span>
        <input data-testid="password" type="password" autoComplete={mode === 'up' ? 'new-password' : 'current-password'} value={password}
          onInput={(e) => setPassword((e.target as HTMLInputElement).value)} placeholder="At least 6 characters" />
      </label>
      <button class="btn primary" type="submit" disabled={!valid || busy} data-testid="auth-submit">
        {busy ? 'One moment…' : mode === 'up' ? 'Create account' : 'Sign in'}
      </button>
      <div class="or"><span>or</span></div>
      <button class="btn google" type="button" disabled={busy} data-testid="google-btn" onClick={async () => {
        setBusy(true);
        try { await backend.signInWithGoogle(); } catch (err) { onError(friendlyError(err)); } finally { setBusy(false); }
      }}>
        <GoogleG /> {busy ? 'Opening Google…' : 'Continue with Google'}
      </button>
    </form>
  );
}

function GoogleG() {
  return (
    <svg width="22" height="22" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
    </svg>
  );
}

// ───────────────────────── username for Google accounts ─────────────────────────
function ChooseUsername({ uid, onError }: { uid: string; onError: (m: string) => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = USERNAME_RE.test(normaliseUsername(name));
  return (
    <form class="screen auth" onSubmit={async (e) => {
      e.preventDefault();
      if (!valid || busy) return;
      setBusy(true);
      try { await backend.chooseUsername(uid, name); } catch (err) { onError(friendlyError(err)); } finally { setBusy(false); }
    }}>
      <h1 class="title">Pick a username</h1>
      <p class="muted">This is the name the other person sees on lists and ticks.</p>
      <label class="field">
        <span>Username</span>
        <input data-testid="choose-username" autoCapitalize="none" autoCorrect="off" value={name} placeholder="e.g. pete"
          onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      </label>
      {name && !valid && <p class="hint">3–20 letters, numbers or underscores.</p>}
      <button class="btn primary" type="submit" disabled={!valid || busy} data-testid="choose-submit">{busy ? 'One moment…' : 'Continue'}</button>
      <button class="link" type="button" onClick={() => backend.signOut()}>Use a different account</button>
    </form>
  );
}

// ───────────────────────── space setup ─────────────────────────
function SpaceSetup({ user, onError }: { user: SessionUser; onError: (m: string) => void }) {
  const [name, setName] = useState('Our plans');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { onError(friendlyError(e)); } finally { setBusy(false); }
  };
  return (
    <div class="screen setup">
      <h1 class="title">Hi {user.username}</h1>
      <p class="muted">Start a shared space, or join the one someone invited you to.</p>
      <div class="card grad-indigo">
        <h2>Start a space</h2>
        <input class="on-card" data-testid="space-name" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <button class="btn light" disabled={busy} data-testid="create-space" onClick={() => run(() => backend.createSpace(user, name))}>Create</button>
      </div>
      <div class="card grad-teal">
        <h2>Join with a code</h2>
        <input class="on-card code" data-testid="join-code" maxLength={6} placeholder="ABC123" value={code}
          onInput={(e) => setCode((e.target as HTMLInputElement).value.toUpperCase())} />
        <button class="btn light" disabled={busy || code.trim().length !== 6} data-testid="join-space"
          onClick={() => run(() => backend.joinSpace(user, code))}>Join</button>
      </div>
      <button class="link" onClick={() => backend.signOut()}>Sign out</button>
    </div>
  );
}

// ───────────────────────── main shell ─────────────────────────
function Main({ user, spaceId, onToast, update, onCheckUpdate }: {
  user: SessionUser; spaceId: string; onToast: (m: string) => void; update: UpdateInfo | null; onCheckUpdate: () => Promise<void>;
}) {
  const [space, setSpace] = useState<Space | null>(null);
  const [lists, setLists] = useState<TaskList[] | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [openList, setOpenList] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | 'new-list'>(null);
  const [online, setOnline] = useState(true);
  const addInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => backend.onSpace(spaceId, setSpace), [spaceId]);
  useEffect(() => backend.onLists(spaceId, setLists), [spaceId]);
  useEffect(() => backend.onConnection(setOnline), []);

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

  const fab = () => {
    if (current) addInputRef.current?.focus();
    else setSheet('new-list');
  };

  return (
    <>
      <main class="screen with-nav">
        {current ? (
          <ListDetail list={current} user={user} spaceId={spaceId} space={space} addInputRef={addInputRef}
            onBack={() => setOpenList(null)} onToast={onToast} />
        ) : tab === 'home' ? (
          <Home lists={lists} space={space} online={online} onOpen={setOpenList} onNew={() => setSheet('new-list')} />
        ) : tab === 'share' ? (
          <Share space={space} user={user} onToast={onToast} />
        ) : tab === 'updates' ? (
          <Updates update={update} onCheck={onCheckUpdate} />
        ) : (
          <Settings user={user} />
        )}
      </main>
      <nav class="nav" aria-label="Main">
        <NavBtn label="Lists" icon="home" on={tab === 'home' && !current} onClick={() => { setOpenList(null); setTab('home'); }} />
        <NavBtn label="Share" icon="people" on={tab === 'share' && !current} onClick={() => { setOpenList(null); setTab('share'); }} />
        <button class="fab" aria-label={current ? 'Add item' : 'New list'} data-testid="fab" onClick={fab}>
          <Icon name="plus" />
        </button>
        <NavBtn label="Updates" icon="clock" on={tab === 'updates' && !current} badge={!!update} onClick={() => { setOpenList(null); setTab('updates'); }} />
        <NavBtn label="Settings" icon="gear" on={tab === 'settings' && !current} onClick={() => { setOpenList(null); setTab('settings'); }} />
      </nav>
      {sheet === 'new-list' && (
        <NewListSheet onClose={() => setSheet(null)} onCreate={async (name, color) => {
          setSheet(null);
          const id = await backend.createList(spaceId, user, name, color);
          setTab('home');
          setOpenList(id);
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
      {badge && <i class="nav-badge" />}
    </button>
  );
}

// ───────────────────────── home ─────────────────────────
function Home({ lists, space, online, onOpen, onNew }: {
  lists: TaskList[] | null; space: Space | null; online: boolean; onOpen: (id: string) => void; onNew: () => void;
}) {
  const open = lists?.reduce((n, l) => n + (l.total - l.doneCount), 0) ?? 0;
  const total = lists?.reduce((n, l) => n + l.total, 0) ?? 0;
  const done = total - open;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <>
      <header class="top">
        <h1 class="title">Lists</h1>
        <span class={`pill live ${online ? '' : 'off'}`} data-testid="live"><i />{online ? 'Live' : 'Offline'}</span>
      </header>
      <section class="hero">
        <div class="hero-num"><Dots text={String(open)} size={14} label={`${open} tasks to do`} /></div>
        <div class="hero-meta">
          <span>to do</span>
          <span class={`pill ${open ? 'warn' : 'ok'}`}>{total === 0 ? 'Nothing yet' : open ? 'In progress' : 'All clear'}</span>
        </div>
        <p class="muted small">{space ? `${space.name} · ${Object.keys(space.memberNames).length} ${Object.keys(space.memberNames).length === 1 ? 'person' : 'people'}` : ' '}</p>
      </section>
      <section class="tiles">
        <div class="tile grad-teal"><span>Lists</span><Dots text={String(lists?.length ?? 0)} size={5} /></div>
        <div class="tile grad-magenta"><span>Done</span><Dots text={`${pct}%`} size={5} /></div>
        <div class="tile grad-indigo"><span>Ticked</span><Dots text={String(done)} size={5} /></div>
      </section>
      <section class="lists" data-testid="lists">
        {lists === null ? null : lists.length === 0 ? (
          <button class="empty" onClick={onNew}>
            <strong>No lists yet</strong>
            <span>Tap + to make your first one.</span>
          </button>
        ) : (
          lists.map((l) => <ListCard key={l.id} list={l} onOpen={() => onOpen(l.id)} />)
        )}
      </section>
    </>
  );
}

function Ring({ value }: { value: number }) {
  const r = 26, c = 2 * Math.PI * r;
  return (
    <svg class="ring" width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r={r} fill="none" stroke="rgba(255,255,255,.25)" stroke-width="7" />
      <circle cx="32" cy="32" r={r} fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"
        stroke-dasharray={`${c * value} ${c}`} transform="rotate(-90 32 32)" />
    </svg>
  );
}

function ListCard({ list, onOpen }: { list: TaskList; onOpen: () => void }) {
  const g = GRADIENTS[list.color % GRADIENTS.length];
  return (
    <button class={`card list-card grad-${g}`} onClick={onOpen} data-testid="list-card" data-name={list.name}>
      <div class="lc-text">
        <h2>{list.name}</h2>
        <div class="lc-count">
          <Dots text={`${list.doneCount}/${list.total}`} size={6} label={`${list.doneCount} of ${list.total} done`} />
          <span>done</span>
        </div>
        <p class="lc-meta">{list.updatedBy ? `${list.updatedBy} · ${timeAgo(list.updatedAt)}` : timeAgo(list.updatedAt)}</p>
      </div>
      <Ring value={list.total ? list.doneCount / list.total : 0} />
    </button>
  );
}

// ───────────────────────── list detail ─────────────────────────
function ListDetail({ list, user, spaceId, space, addInputRef, onBack, onToast }: {
  list: TaskList; user: SessionUser; spaceId: string; space: Space | null;
  addInputRef: { current: HTMLInputElement | null }; onBack: () => void; onToast: (m: string) => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [text, setText] = useState('');
  const [menu, setMenu] = useState<null | 'menu' | 'rename' | 'delete'>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(true);
  useEffect(() => backend.onItems(spaceId, list.id, setItems), [spaceId, list.id]);

  const todo = useMemo(() => items?.filter((i) => !i.done) ?? [], [items]);
  const done = useMemo(() => (items?.filter((i) => i.done) ?? []).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0)), [items]);

  // If the list's cached counts disagree with its items for a couple of seconds, fix them.
  const drift = items !== null && (items.length !== list.total || done.length !== list.doneCount);
  useEffect(() => {
    if (!drift || !items) return;
    const t = setTimeout(() => backend.repairCounts(spaceId, list.id, items.length, done.length), 2000);
    return () => clearTimeout(t);
  }, [drift, items, list.total, list.doneCount]);
  const g = GRADIENTS[list.color % GRADIENTS.length];
  const total = items?.length ?? list.total;
  const doneN = items ? done.length : list.doneCount;

  const add = (e: Event) => {
    e.preventDefault();
    if (!text.trim()) return;
    backend.addItem(spaceId, list.id, user, text);
    setText('');
  };

  return (
    <>
      <header class="top detail-top">
        <button class="icon-btn" aria-label="Back" onClick={onBack} data-testid="back"><Icon name="back" /></button>
        <h1 class="title sm" data-testid="list-title">{list.name}</h1>
        <button class="icon-btn" aria-label="List options" onClick={() => setMenu('menu')} data-testid="list-menu"><Icon name="dots" /></button>
      </header>
      <section class={`card summary grad-${g}`}>
        <div>
          <span class="label">Done</span>
          <div class="lc-count"><Dots text={`${doneN}/${total}`} size={8} label={`${doneN} of ${total} done`} /></div>
          <p class="lc-meta">{list.updatedBy ? `Last change by ${list.updatedBy} · ${timeAgo(list.updatedAt)}` : ''}</p>
        </div>
        <Ring value={total ? doneN / total : 0} />
      </section>

      <form class="add-row" onSubmit={add}>
        <input ref={addInputRef} data-testid="add-input" placeholder="Add an item…" value={text} enterKeyHint="done"
          onInput={(e) => setText((e.target as HTMLInputElement).value)} />
        <button class="add-btn" type="submit" aria-label="Add" disabled={!text.trim()} data-testid="add-btn"><Icon name="plus" /></button>
      </form>

      <ul class="items" data-testid="todo">
        {todo.map((it) => (
          <ItemRow key={it.id} item={it} editing={editing === it.id} onEdit={() => setEditing(it.id)} onEndEdit={() => setEditing(null)}
            onToggle={() => backend.setItemDone(spaceId, list.id, user, it, true)}
            onSave={(t) => backend.editItem(spaceId, list.id, user, it.id, t)}
            onDelete={() => backend.deleteItem(spaceId, list.id, user, it)} />
        ))}
        {items && todo.length === 0 && <li class="muted small center-text">{done.length ? 'Everything’s ticked off 🎉' : 'Add the first item above.'}</li>}
      </ul>

      {done.length > 0 && (
        <>
          <button class="section-toggle" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>
            Completed ({done.length}) <Icon name={showDone ? 'up' : 'down'} />
          </button>
          {showDone && (
            <ul class="items done" data-testid="done">
              {done.map((it) => (
                <ItemRow key={it.id} item={it} editing={editing === it.id} onEdit={() => setEditing(it.id)} onEndEdit={() => setEditing(null)}
                  onToggle={() => backend.setItemDone(spaceId, list.id, user, it, false)}
                  onSave={(t) => backend.editItem(spaceId, list.id, user, it.id, t)}
                  onDelete={() => backend.deleteItem(spaceId, list.id, user, it)} />
              ))}
            </ul>
          )}
        </>
      )}

      {menu === 'menu' && (
        <Sheet onClose={() => setMenu(null)} title={list.name}>
          <button class="sheet-item" onClick={() => setMenu('rename')} data-testid="menu-rename"><Icon name="pen" />Rename list</button>
          <button class="sheet-item" disabled={!done.length} onClick={() => { backend.clearCompleted(spaceId, list.id, user, items ?? []); setMenu(null); }} data-testid="menu-clear">
            <Icon name="check" />Clear completed
          </button>
          <button class="sheet-item danger" onClick={() => setMenu('delete')} data-testid="menu-delete"><Icon name="trash" />Delete list</button>
        </Sheet>
      )}
      {menu === 'rename' && (
        <NameSheet title="Rename list" initial={list.name} cta="Save" onClose={() => setMenu(null)}
          onSubmit={(n) => { backend.renameList(spaceId, list.id, user, n); setMenu(null); }} />
      )}
      {menu === 'delete' && (
        <Sheet onClose={() => setMenu(null)} title={`Delete “${list.name}”?`}>
          <p class="muted">This removes it for {space ? Object.values(space.memberNames).join(' and ') : 'everyone'}. It can’t be undone.</p>
          <button class="btn danger" data-testid="confirm-delete" onClick={() => {
            backend.deleteList(spaceId, list.id).catch((e) => onToast(friendlyError(e)));
            setMenu(null);
            onBack();
          }}>Delete list</button>
        </Sheet>
      )}
    </>
  );
}

function ItemRow({ item, editing, onEdit, onEndEdit, onToggle, onSave, onDelete }: {
  item: Item; editing: boolean; onEdit: () => void; onEndEdit: () => void; onToggle: () => void; onSave: (t: string) => void; onDelete: () => void;
}) {
  return (
    <li class={`item ${item.done ? 'is-done' : ''}`} data-testid="item" data-text={item.text}>
      <button class="check" role="checkbox" aria-checked={item.done} aria-label={item.done ? `Untick ${item.text}` : `Tick ${item.text}`} onClick={onToggle} data-testid="check">
        {item.done && <Icon name="check" />}
      </button>
      {editing ? (
        <EditItem initial={item.text} onDone={(t) => { if (t && t !== item.text) onSave(t); onEndEdit(); }} onDelete={() => { onDelete(); onEndEdit(); }} />
      ) : (
        <button class="item-text" onClick={onEdit} data-testid="item-text">
          <span>{item.text}</span>
          {item.done && item.doneBy && <small>✓ {item.doneBy}</small>}
        </button>
      )}
    </li>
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
  return (
    <form class="edit" onSubmit={(e) => { e.preventDefault(); finish(ref.current?.value ?? draft); }}>
      <input ref={ref} value={draft} data-testid="edit-input" onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
        onBlur={() => finish(ref.current?.value ?? draft)} enterKeyHint="done" />
      <button type="button" class="icon-btn sm danger" aria-label="Delete item" data-testid="delete-item"
        onPointerDown={(e) => { e.preventDefault(); finish(null); }}><Icon name="trash" /></button>
    </form>
  );
}

// ───────────────────────── share & settings ─────────────────────────
function Share({ space, user, onToast }: { space: Space | null; user: SessionUser; onToast: (m: string) => void }) {
  const [renaming, setRenaming] = useState(false);
  if (!space) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(space.inviteCode); onToast('Code copied'); } catch { onToast(space.inviteCode); }
  };
  return (
    <>
      <header class="top"><h1 class="title">Sharing</h1></header>
      <section class="card grad-indigo">
        <span class="label">Space</span>
        <button class="space-name" onClick={() => setRenaming(true)}>{space.name} <Icon name="pen" /></button>
        <span class="label">Invite code</span>
        <div class="code-row">
          <span class="invite" data-testid="invite-code">{space.inviteCode}</span>
          <button class="btn light sm" onClick={copy}>Copy</button>
        </div>
        <p class="lc-meta">The other person creates an account, picks “Join with a code” and types this in.</p>
      </section>
      <h2 class="section-h">People</h2>
      <ul class="people" data-testid="people">
        {Object.entries(space.memberNames).map(([uid, name]) => (
          <li key={uid}><span class="avatar">{name.slice(0, 1).toUpperCase()}</span>{name}{uid === user.uid && <span class="muted small"> (you)</span>}</li>
        ))}
      </ul>
      {renaming && (
        <NameSheet title="Rename space" initial={space.name} cta="Save" onClose={() => setRenaming(false)}
          onSubmit={(n) => { backend.renameSpace(space.id, n); setRenaming(false); }} />
      )}
    </>
  );
}

function Settings({ user }: { user: SessionUser }) {
  return (
    <>
      <header class="top"><h1 class="title">Settings</h1></header>
      <section class="card plain">
        <div class="row"><span>Signed in as</span><strong data-testid="me">{user.username}</strong></div>
      </section>
      <button class="btn ghost" onClick={() => backend.signOut()} data-testid="sign-out">Sign out</button>
    </>
  );
}

function Updates({ update, onCheck }: { update: UpdateInfo | null; onCheck: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <header class="top"><h1 class="title">Updates</h1></header>
      <section class={`card ${update ? 'grad-lime dark-text' : 'grad-sky'}`}>
        <span class="label">Installed</span>
        <div class="lc-count"><Dots text={APP_VERSION.replace(/[^0-9.]/g, '') || '0'} size={7} label={`Version ${APP_VERSION}`} /></div>
        <p class="lc-meta" data-testid="version">{update ? `Version ${update.version} is ready — use the banner above to install.` : `Version ${APP_VERSION}. New builds appear here automatically.`}</p>
      </section>
      {update?.notes && (<><h2 class="section-h">What’s new</h2><pre class="notes">{update.notes}</pre></>)}
      <button class="btn secondary" disabled={busy} data-testid="check-update" onClick={async () => { setBusy(true); await onCheck(); setBusy(false); }}>
        {busy ? 'Checking…' : 'Check for updates'}
      </button>
    </>
  );
}

function UpdateBanner({ info, onDismiss, onError }: { info: UpdateInfo; onDismiss: () => void; onError: (m: string) => void }) {
  const [pct, setPct] = useState<number | null>(null);
  return (
    <div class="update" data-testid="update-banner">
      <div>
        <strong>Update {info.version} available</strong>
        <span>{pct === null ? 'Tap install to download it.' : pct < 100 ? `Downloading… ${pct}%` : 'Opening installer…'}</span>
      </div>
      {pct === null && <button class="link" onClick={onDismiss}>Later</button>}
      <button class="btn light sm" disabled={pct !== null && pct < 100} onClick={async () => {
        setPct(0);
        try { await installUpdate(info, setPct); } catch (e) { setPct(null); onError((e as Error).message || 'Update failed'); }
      }}>Install</button>
    </div>
  );
}

// ───────────────────────── sheets ─────────────────────────
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  return (
    <div class="sheet-wrap" onClick={onClose}>
      <div class="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <i class="grabber" />
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function NameSheet({ title, initial, cta, onSubmit, onClose }: { title: string; initial: string; cta: string; onSubmit: (n: string) => void; onClose: () => void }) {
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

function NewListSheet({ onCreate, onClose }: { onCreate: (name: string, color: number) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <Sheet title="New list" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) onCreate(name, color); }}>
        <input ref={ref} class="sheet-input" data-testid="new-list-name" placeholder="e.g. Weekend jobs" value={name} maxLength={60}
          onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <div class="swatches" role="radiogroup" aria-label="Colour">
          {GRADIENTS.map((g, i) => (
            <button type="button" key={g} role="radio" aria-checked={color === i} aria-label={g} class={`swatch grad-${g} ${color === i ? 'on' : ''}`} onClick={() => setColor(i)} />
          ))}
        </div>
        <button class="btn primary" type="submit" disabled={!name.trim()} data-testid="create-list">Create list</button>
      </form>
    </Sheet>
  );
}

// ───────────────────────── icons ─────────────────────────
function Icon({ name }: { name: string }) {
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
  };
  return <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{p[name]}</svg>;
}
