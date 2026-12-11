// Sign in / create account, pick a username (new Google users), start or join a space.
import { useState } from 'preact/hooks';
import { backend, friendlyError, normaliseUsername, USERNAME_RE, type SessionUser } from '../backend';
import { Dots } from '../dots';
import { GoogleG } from '../ui';

// ───────────────────────── auth ─────────────────────────
export function AuthScreen({ onError }: { onError: (m: string) => void }) {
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

// ───────────────────────── username for Google accounts ─────────────────────────
export function ChooseUsername({ uid, onError }: { uid: string; onError: (m: string) => void }) {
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
export function SpaceSetup({ user, onError }: { user: SessionUser; onError: (m: string) => void }) {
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

