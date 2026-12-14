// Planner nudge pusher (Cloudflare Worker, free plan).
//
// The app writes a nudge to Firestore, then POSTs { spaceId, nudgeId } here with the sender's
// Firebase ID token. This checks the token, checks the nudge really is from that person, and sends a
// push notification (Firebase Cloud Messaging) to every other member's phone. It holds the only key
// that can send notifications, which is why it can't live in the app.

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...CORS } });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (req.method !== 'POST') return json({ ok: true, service: 'planner-nudge' });
    try {
      return await handle(req, env);
    } catch (e) {
      console.error(e);
      return json({ error: String(e?.message ?? e) }, e?.status ?? 500);
    }
  },
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function handle(req, env) {
  const project = env.FIREBASE_PROJECT_ID;
  const uid = await verifyIdToken((req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''), project);
  const { spaceId, nudgeId } = await req.json().catch(() => ({}));
  if (!/^[\w-]{1,64}$/.test(spaceId ?? '') || !/^[\w-]{1,64}$/.test(nudgeId ?? '')) throw new HttpError(400, 'bad request');

  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const token = await accessToken(sa);
  const fs = firestore(project, token);

  const space = await fs.get(`spaces/${spaceId}`);
  const nudge = await fs.get(`spaces/${spaceId}/nudges/${nudgeId}`);
  if (!space || !nudge) throw new HttpError(404, 'not found');
  const members = space.members ?? [];
  if (!members.includes(uid) || nudge.fromUid !== uid) throw new HttpError(403, 'not your nudge');
  if (nudge.pushed) return json({ ok: true, sent: 0, already: true });
  // Claim it first (only succeeds if nobody changed it since we read it), so a retry racing this
  // call can't send the same nudge twice.
  if (!(await fs.patch(`spaces/${spaceId}/nudges/${nudgeId}`, { pushed: { booleanValue: true } }, nudge._updateTime)))
    return json({ ok: true, sent: 0, already: true });

  const devices = (await fs.list(`spaces/${spaceId}/devices`)).filter((d) => d.uid !== uid && members.includes(d.uid));
  const left = Number(nudge.left ?? 0);
  const title = `👋 ${nudge.from} nudged you`;
  const body = `${nudge.listName} · ${left ? `${left} left to do` : 'all done'} · tap to read the message`;
  let sent = 0;
  for (const d of devices) {
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: {
        token: d.id,
        notification: { title, body },
        data: { nudgeId, listId: String(nudge.listId ?? ''), spaceId },
        android: { priority: 'high', notification: { channel_id: 'nudges', tag: nudgeId, icon: 'ic_stat_planner', color: '#5FE3C7' } },
      } }),
    });
    if (r.ok) sent++;
    else {
      const err = await r.text();
      console.warn('fcm', r.status, err);
      if (r.status === 404 || err.includes('UNREGISTERED')) await fs.delete(`spaces/${spaceId}/devices/${d.id}`); // app uninstalled / token rotated
    }
  }
  return json({ ok: true, sent });
}

// ── Firebase ID token check (RS256, Google's securetoken keys) ──
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
const b64urlEncode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const utf8 = (s) => new TextEncoder().encode(s);
let jwks = null;
export async function verifyIdToken(jwt, project) {
  const parts = (jwt ?? '').split('.');
  if (parts.length !== 3) throw new HttpError(401, 'no token');
  const header = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
  if (!jwks || !jwks.keys.some((k) => k.kid === header.kid)) {
    jwks = await (await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')).json();
  }
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (header.alg !== 'RS256' || !jwk) throw new HttpError(401, 'unknown key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), utf8(`${parts[0]}.${parts[1]}`));
  const now = Date.now() / 1000;
  if (!ok || claims.aud !== project || claims.iss !== `https://securetoken.google.com/${project}` || !(claims.exp > now) || !claims.sub)
    throw new HttpError(401, 'bad token');
  return claims.sub;
}

// ── Google access token from the service account (cached ~50 min) ──
const SCOPES = 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging';
let cached = null;
export async function accessToken(sa, scope = SCOPES) {
  if (cached && cached.scope === scope && cached.exp > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64urlEncode(utf8(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = b64urlEncode(utf8(JSON.stringify({
    iss: sa.client_email, aud: sa.token_uri ?? 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
    scope,
  })));
  const der = b64url(sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '').replace(/\+/g, '-').replace(/\//g, '_'));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64urlEncode(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, utf8(`${head}.${claim}`)));
  const r = await fetch(sa.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${head}.${claim}.${sig}`,
  });
  if (!r.ok) throw new Error(`token exchange failed ${r.status} ${await r.text()}`);
  const t = await r.json();
  cached = { token: t.access_token, scope, exp: Date.now() + t.expires_in * 1000 };
  return cached.token;
}
export const _resetCaches = () => { jwks = null; cached = null; };

// ── Minimal Firestore REST client (admin access, so rules don't apply) ──
function firestore(project, token) {
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const h = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const val = (v) => v.stringValue ?? v.booleanValue ?? (v.integerValue != null ? Number(v.integerValue) : undefined) ?? v.doubleValue
    ?? v.timestampValue ?? (v.arrayValue ? (v.arrayValue.values ?? []).map(val) : undefined) ?? (v.mapValue ? fields(v.mapValue.fields ?? {}) : null);
  const fields = (f) => Object.fromEntries(Object.entries(f ?? {}).map(([k, v]) => [k, val(v)]));
  return {
    async get(path) {
      const r = await fetch(`${base}/${path}`, { headers: h });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`firestore get ${r.status} ${await r.text()}`);
      const d = await r.json();
      return { ...fields(d.fields), _updateTime: d.updateTime };
    },
    async list(path) {
      const r = await fetch(`${base}/${path}?pageSize=50`, { headers: h });
      if (!r.ok) throw new Error(`firestore list ${r.status} ${await r.text()}`);
      return ((await r.json()).documents ?? []).map((d) => ({ id: d.name.split('/').pop(), ...fields(d.fields) }));
    },
    /** Returns false if `ifUpdateTime` is given and the document changed since then. */
    async patch(path, f, ifUpdateTime) {
      const pre = ifUpdateTime ? `&currentDocument.updateTime=${encodeURIComponent(ifUpdateTime)}` : '';
      const r = await fetch(`${base}/${path}?${Object.keys(f).map((k) => `updateMask.fieldPaths=${k}`).join('&')}${pre}`, { method: 'PATCH', headers: h, body: JSON.stringify({ fields: f }) });
      if (ifUpdateTime && (r.status === 400 || r.status === 409 || r.status === 412)) return false;
      if (!r.ok) throw new Error(`firestore patch ${r.status} ${await r.text()}`);
      return true;
    },
    async delete(path) { await fetch(`${base}/${path}`, { method: 'DELETE', headers: h }); },
  };
}
