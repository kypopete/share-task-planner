// Spaces (your spaces, their people, invites, new / delete) and Settings (account, app version, updates, sign out).
import { useEffect, useState } from 'preact/hooks';
import { backend, friendlyError, type SessionUser, type Space, type SyncState } from '../backend';
import { GestureList } from '../gestures';
import { feel } from '../tactile';
import { gradientOf, hintUsed, timeAgo } from '../util';
import { Icon, ListSheet, Sheet } from '../ui';
import { APP_VERSION, type UpdateInfo } from '../updater';
import { setSoundOn, soundOn } from '../celebrate';

const AVATAR = ['sunset', 'indigo', 'teal', 'magenta', 'sky'];
/** Same colour for a person everywhere (people list, activity). */
export function avatarClass(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `avatar grad-${AVATAR[Math.abs(h) % AVATAR.length]}`;
}

export const peopleLabel = (s: Space, user: SessionUser) => {
  const others = Object.entries(s.memberNames).filter(([uid]) => uid !== user.uid).map(([, n]) => n);
  return others.length ? `You and ${others.join(', ')}` : 'Just you · private';
};

/**
 * Spaces: each space you're in as a panel (its people inside), the current one marked. Tap one to
 * switch to it; hold and drag one onto the bin to delete it; + makes a new one.
 */
export function Share({ spaces, currentId, user, onToast, onSwitch, onBin }: {
  spaces: Space[]; currentId: string; user: SessionUser; onToast: (m: string) => void;
  onSwitch: (id: string) => void; onBin: (s: Space) => void;
}) {
  const [editing, setEditing] = useState<Space | null>(null);
  const [inviting, setInviting] = useState<string | null>(null);
  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(code); onToast('Code copied'); } catch { onToast(code); }
  };
  // current space first, then the rest by name
  const ordered = [...spaces].sort((a, b) => (a.id === currentId ? -1 : b.id === currentId ? 1 : a.name.localeCompare(b.name)))
    .map((s) => ({ ...s, order: 0 }));
  return (
    <>
      <header class="top"><h1 class="title">Spaces</h1></header>
      <GestureList items={ordered} class="spaces" testId="spaces" onBin={(s) => onBin(s)}
        rowProps={(s) => ({ 'data-testid': 'space-card', 'data-name': s.name })}
        render={(s) => {
          const current = s.id === currentId;
          const alone = s.members.length < 2;
          return (
            <section class={`card space-card grad-${gradientOf(s.color)} ${current ? 'current' : ''}`}
              onClick={(e) => { if (!current && !(e.target as Element).closest('button')) onSwitch(s.id); }}>
              <div class="space-head">
                <span class="icon-tile" aria-hidden="true">{s.icon}</span>
                <div class="space-title">
                  <span class="label">{current ? 'You’re in this space' : 'Tap to switch'}</span>
                  <h2>{s.name}</h2>
                </div>
                <button class="icon-btn on-card" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)} data-testid="space-edit"><Icon name="pen" /></button>
              </div>
              <ul class="people" data-testid="people">
                {Object.entries(s.memberNames).map(([uid, name]) => (
                  <li key={uid}><span class={avatarClass(name)}>{name.slice(0, 1).toUpperCase()}</span>{name}{uid === user.uid && <span class="muted small"> (you)</span>}</li>
                ))}
              </ul>
              {alone ? (
                inviting === s.id ? (
                  <div class="invite-box">
                    <span class="label">Invite code</span>
                    <div class="code-row">
                      <span class="invite" data-testid="invite-code">{s.inviteCode}</span>
                      <button class="btn light sm" onClick={() => copy(s.inviteCode)}>Copy</button>
                    </div>
                    <p class="lc-meta">They make an account, pick “Join with a code” and type this in. Once they’re in, the space closes to anyone else.</p>
                  </div>
                ) : (
                  <p class="lc-meta space-foot"><span>🔒 Only you can see this space.</span>
                    <button class="link-btn on-card" onClick={() => setInviting(s.id)} data-testid="invite-show">Invite someone</button></p>
                )
              ) : (
                <p class="lc-meta space-foot" data-testid="space-full">🔒 Shared by the two of you. Spaces hold two people, so nobody else can join, even with the old code.</p>
              )}
            </section>
          );
        }} />
      {spaces.length > 0 && !hintUsed('spaces') && <p class="muted small center-text hint-line">Tap + for a new space · hold one and drag it onto the bin to delete it</p>}
      {editing && (
        <ListSheet space title="Edit space" cta="Save" placeholder="e.g. Home" initial={{ name: editing.name, icon: editing.icon, color: editing.color }}
          onClose={() => setEditing(null)} onSubmit={(look) => { backend.updateSpace(editing.id, look); setEditing(null); }} />
      )}
    </>
  );
}

/** + on the Spaces screen: start a new space (private until you invite someone), or join one with a code. */
export function NewSpaceSheet({ user, onClose, onToast }: { user: SessionUser; onClose: () => void; onToast: (m: string) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>, done: string) => {
    setBusy(true);
    try { await fn(); onClose(); onToast(done); } catch (e) { feel('error'); onToast(friendlyError(e)); } finally { setBusy(false); }
  };
  return (
    <ListSheet space title="New space" cta="Create space" placeholder="e.g. My own lists" onClose={onClose}
      onSubmit={(look) => { if (!busy) run(() => backend.createSpace(user, look.name, { icon: look.icon, color: look.color }), `Created “${look.name.trim()}”`); }}>
      <div class="opt-block join-block">
        <div class="opt-head"><Icon name="people" /><span>Or join someone’s space</span></div>
        <div class="code-row">
          <input class="sheet-input code" data-testid="join-code" maxLength={6} placeholder="ABC123" value={code}
            onInput={(e) => setCode((e.target as HTMLInputElement).value.toUpperCase())} />
          <button class="btn secondary sm" disabled={busy || code.trim().length !== 6} data-testid="join-space"
            onClick={() => run(() => backend.joinSpace(user, code), 'Joined')}>Join</button>
        </div>
      </div>
    </ListSheet>
  );
}

/** Deleting a space takes everything in it, for everyone, so it asks you to type its name. */
export function DeleteSpaceSheet({ space, user, lists, onDelete, onClose }: {
  space: Space; user: SessionUser; lists: number | null | undefined; onDelete: () => Promise<void>; onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [count, setCount] = useState<number | null>(lists ?? null);
  useEffect(() => { if (lists === undefined) backend.countLists(space.id).then(setCount); }, []);
  useEffect(() => { feel('error'); }, []);
  const others = Object.entries(space.memberNames).filter(([uid]) => uid !== user.uid).map(([, n]) => n);
  const match = typed.trim().toLowerCase() === space.name.trim().toLowerCase();
  return (
    <Sheet title="" danger onClose={onClose}>
      <div class="danger-zone" data-testid="delete-space-sheet">
        <div class="danger-icon" aria-hidden="true">⚠️</div>
        <h2>Delete “{space.name}”?</h2>
        <p>This deletes the space and <b>everything in it</b>: {count == null ? 'all its lists' : count === 1 ? '1 list' : `${count} lists`}, every task, its history and nudges.</p>
        {others.length > 0 && <p><b>It’s deleted for {others.join(' and ')} too.</b> It disappears from their phone as well.</p>}
        <p class="danger-strong">This can’t be undone.</p>
        <label class="label" for="confirm-name">Type <b>{space.name}</b> to confirm</label>
        <input id="confirm-name" class="sheet-input" value={typed} autocomplete="off" data-testid="delete-space-name"
          onInput={(e) => setTyped((e.target as HTMLInputElement).value)} />
        {error && <p class="danger-error">{error}</p>}
        <button class="btn danger" disabled={!match || busy} data-testid="delete-space-confirm"
          onClick={async () => {
            setBusy(true);
            try { await onDelete(); } catch (e) { feel('error'); setError(`Couldn’t delete it: ${friendlyError(e)} You need a connection to delete a space.`); setBusy(false); }
          }}>{busy ? 'Deleting…' : 'Delete forever'}</button>
        <button class="btn secondary" onClick={onClose}>Keep it</button>
      </div>
    </Sheet>
  );
}

export function Settings({ user, update, onCheckUpdate, sync }: { user: SessionUser; update: UpdateInfo | null; onCheckUpdate: () => Promise<void>; sync: SyncState }) {
  const [busy, setBusy] = useState(false);
  const [sound, setSound] = useState(soundOn());
  return (
    <>
      <header class="top"><h1 class="title">Settings</h1></header>
      <section class="card plain">
        <div class="row"><span>Signed in as</span><strong data-testid="me">{user.username}</strong></div>
        <div class="row"><span>Lists on this phone</span><strong data-testid="settings-sync">
          {sync.online && !sync.pending ? 'Up to date' : sync.lastSynced ? `Synced ${timeAgo(sync.lastSynced)}` : 'Not synced yet'}
          {sync.pending ? ` · ${sync.pending} waiting` : ''}</strong></div>
        <label class="row toggle-row"><span>Sound when ticking things off</span>
          <input type="checkbox" class="switch" checked={sound} data-testid="sound-toggle"
            onChange={(e) => { const on = (e.target as HTMLInputElement).checked; setSoundOn(on); setSound(on); }} />
        </label>
      </section>
      <section class={`card ${update ? 'grad-lime dark-text' : 'grad-sky'}`}>
        <span class="label">App version</span>
        <span class="num md">{APP_VERSION}</span>
        <p class="lc-meta" data-testid="version">
          {update ? `Version ${update.version} is ready — use the banner at the top to install it.` : 'Up to date. New versions show a banner at the top.'}
        </p>
        <button class={`btn sm ${update ? 'dark' : 'light'}`} disabled={busy} data-testid="check-update"
          onClick={async () => { setBusy(true); await onCheckUpdate(); setBusy(false); }}>
          {busy ? 'Checking…' : 'Check for updates'}
        </button>
      </section>
      {update?.notes && (<><h2 class="section-h">What’s new in {update.version}</h2><pre class="notes">{update.notes}</pre></>)}
      <button class="btn ghost" onClick={() => backend.signOut()} data-testid="sign-out">Sign out</button>
    </>
  );
}
