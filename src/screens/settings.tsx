// Sharing (invite code, people) and Settings (account, app version, updates, sign out).
import { useState } from 'preact/hooks';
import { backend, type SessionUser, type Space, type SyncState } from '../backend';
import { timeAgo } from '../util';
import { Icon, NameSheet } from '../ui';
import { APP_VERSION, type UpdateInfo } from '../updater';
import { setSoundOn, soundOn } from '../celebrate';

const AVATAR = ['sunset', 'indigo', 'teal', 'magenta', 'sky'];
/** Same colour for a person everywhere (people list, activity). */
export function avatarClass(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `avatar grad-${AVATAR[Math.abs(h) % AVATAR.length]}`;
}

export function Share({ space, user, onToast }: { space: Space | null; user: SessionUser; onToast: (m: string) => void }) {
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
        {space.members.length < 2 ? (
          <>
            <span class="label">Invite code</span>
            <div class="code-row">
              <span class="invite" data-testid="invite-code">{space.inviteCode}</span>
              <button class="btn light sm" onClick={copy}>Copy</button>
            </div>
            <p class="lc-meta">The other person creates an account, picks “Join with a code” and types this in.</p>
          </>
        ) : (
          <p class="lc-meta" data-testid="space-full">🔒 You’re both in, so the space is closed: nobody else can join, even with the old invite code.</p>
        )}
      </section>
      <h2 class="section-h">People</h2>
      <ul class="people" data-testid="people">
        {Object.entries(space.memberNames).map(([uid, name]) => (
          <li key={uid}><span class={avatarClass(name)}>{name.slice(0, 1).toUpperCase()}</span>{name}{uid === user.uid && <span class="muted small"> (you)</span>}</li>
        ))}
      </ul>
      {renaming && (
        <NameSheet title="Rename space" initial={space.name} cta="Save" onClose={() => setRenaming(false)}
          onSubmit={(n) => { backend.renameSpace(space.id, n); setRenaming(false); }} />
      )}
    </>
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
