import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { feel } from './tactile';
import { backend, friendlyError, type Profile, type SessionUser, type Space } from './backend';
import { firebaseConfigured } from './firebase-config';
import { Splash } from './ui';
import { APP_VERSION, checkForUpdate, installUpdate, type UpdateInfo } from './updater';
import { AuthScreen, ChooseUsername, SpaceSetup } from './screens/auth';
import { Main } from './screens/main';

// ───────────────────────── root ─────────────────────────
export function App() {
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [toast, setToast] = useState('');
  const [spaces, setSpaces] = useState<{ list: Space[]; confirmed: boolean } | null>(null);
  const { update, dismiss, checkNow } = useUpdates();

  useEffect(() => backend.onAuth(setUser), []);
  useEffect(() => {
    if (!user) { setProfile(undefined); return; }
    return backend.onProfile(user.uid, setProfile);
  }, [user?.uid]);
  useEffect(() => {
    if (!user) { setSpaces(null); return; }
    return backend.onSpaces(user.uid, (list, confirmed) => setSpaces({ list, confirmed }));
  }, [user?.uid]);
  // Your current space was deleted (by you on another phone, or by the other person): move to
  // another of your spaces, or to setup if none are left. Waits a moment so a space you've only
  // just created or joined has time to show up.
  const current = profile?.spaceId;
  const missing = !!(user && profile && current && spaces?.confirmed && !spaces.list.some((s) => s.id === current));
  useEffect(() => {
    if (!missing || !user || !profile) return;
    const t = setTimeout(() => backend.switchSpace({ uid: user.uid, username: profile.username }, spaces?.list[0]?.id ?? null), 4000);
    return () => clearTimeout(t);
  }, [missing, current]);

  useEffect(() => {
    const h = (e: Event) => { feel('error'); setToast(friendlyError((e as CustomEvent).detail)); };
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
  else body = <Main key={profile.spaceId} user={{ uid: user.uid, username: profile.username }} spaceId={profile.spaceId} spaces={spaces?.list ?? []} onToast={setToast}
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

function Centered({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <div class="screen center">
      <h1 class="title">{title}</h1>
      <p class="muted">{children}</p>
    </div>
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
        try { await installUpdate(info, setPct); } catch (e) { onError((e as Error).message || 'Update failed'); }
        setPct(null); // back to "Install" if they leave the installer without updating
      }}>Install</button>
    </div>
  );
}
