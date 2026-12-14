// The push worker, with Google's services faked: token checks, who gets the push, dead tokens, retries.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { _resetCaches } from '../../worker/index.js';

const PROJECT = 'share-task-planner';
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', privateKey)).toString('base64');
const SA = JSON.stringify({ client_email: 'sa@x.iam', token_uri: 'https://oauth2.googleapis.com/token', private_key: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----\n` });

async function idToken(sub, over = {}) {
  const h = enc({ alg: 'RS256', kid: 'k1' });
  const c = enc({ sub, aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, exp: Date.now() / 1000 + 600, ...over });
  const sig = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, Buffer.from(`${h}.${c}`))).toString('base64url');
  return `${h}.${c}.${sig}`;
}

const str = (s) => ({ stringValue: s });
let docs, calls, times;
beforeEach(() => {
  _resetCaches();
  calls = [];
  times = {};
  docs = {
    'spaces/s1': { members: { arrayValue: { values: [str('pete'), str('sam')] } } },
    'spaces/s1/nudges/n1': { from: str('sam'), fromUid: str('sam'), listId: str('l1'), listName: str('Shopping'), left: { integerValue: '3' }, pushed: { booleanValue: false } },
    'spaces/s1/devices/tok-pete': { uid: str('pete') },
    'spaces/s1/devices/tok-sam': { uid: str('sam') },
    'spaces/s1/devices/tok-gone': { uid: str('pete') },
  };
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body });
    const res = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    if (url.includes('securetoken')) return res({ keys: [jwk] });
    if (url.includes('oauth2')) return res({ access_token: 'AT', expires_in: 3600 });
    if (url.includes('fcm.googleapis.com')) {
      const token = JSON.parse(init.body).message.token;
      return token === 'tok-gone' ? res('{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}', 404) : res({ name: 'm1' });
    }
    const path = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
    if (method === 'DELETE') { delete docs[path]; return res({}); }
    if (method === 'PATCH') {
      const pre = new URL(url).searchParams.get('currentDocument.updateTime');
      if (pre && pre !== (times[path] ?? 't0')) return res({ error: { status: 'FAILED_PRECONDITION' } }, 400);
      Object.assign(docs[path], JSON.parse(init.body).fields);
      times[path] = `t${Number((times[path] ?? 't0').slice(1)) + 1}`;
      return res({});
    }
    if (docs[path]) return res({ name: path, fields: docs[path], updateTime: times[path] ?? 't0' });
    const kids = Object.keys(docs).filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes('/'));
    if (kids.length) return res({ documents: kids.map((k) => ({ name: `projects/p/databases/(default)/documents/${k}`, fields: docs[k] })) });
    return res({ error: 'nope' }, 404);
  };
});

const env = { FIREBASE_PROJECT_ID: PROJECT, FIREBASE_SERVICE_ACCOUNT: SA };
const call = async (token, body = { spaceId: 's1', nudgeId: 'n1' }) => {
  const r = await worker.fetch(new Request('https://w/', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), env);
  return { status: r.status, body: await r.json() };
};

test('pushes to the other member only, drops dead tokens, marks the nudge pushed', async () => {
  const r = await call(await idToken('sam'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sent, 1);
  const pushes = calls.filter((c) => c.url.includes('fcm')).map((c) => JSON.parse(c.body).message);
  assert.deepEqual(pushes.map((m) => m.token).sort(), ['tok-gone', 'tok-pete']);
  assert.equal(pushes[0].notification.title, '👋 sam nudged you');
  assert.equal(pushes[0].notification.body, 'Shopping · 3 left to do · tap to read the message');
  assert.deepEqual(pushes[0].data, { nudgeId: 'n1', listId: 'l1', spaceId: 's1' });
  assert.equal(docs['spaces/s1/devices/tok-gone'], undefined);
  assert.deepEqual(docs['spaces/s1/nudges/n1'].pushed, { booleanValue: true });
  // a retry doesn't push twice
  const again = await call(await idToken('sam'));
  assert.equal(again.body.already, true);
});

test('two calls at once push the nudge only once', async () => {
  const [a, b] = await Promise.all([call(await idToken('sam')), call(await idToken('sam'))]);
  assert.equal(a.body.sent + b.body.sent, 1);
  assert.equal(calls.filter((c) => c.url.includes('fcm') && JSON.parse(c.body).message.token === 'tok-pete').length, 1);
});

test('only the sender can push their nudge', async () => {
  assert.equal((await call(await idToken('pete'))).status, 403);
  assert.equal((await call(await idToken('eve'))).status, 403);
});

test('rejects missing, forged, expired and wrong-project tokens', async () => {
  assert.equal((await call('')).status, 401);
  const good = await idToken('sam');
  const forged = good.split('.').slice(0, 2).concat(Buffer.from('nope').toString('base64url')).join('.');
  assert.equal((await call(forged)).status, 401);
  assert.equal((await call(await idToken('sam', { exp: Date.now() / 1000 - 5 }))).status, 401);
  assert.equal((await call(await idToken('sam', { aud: 'other' }))).status, 401);
  assert.equal(calls.filter((c) => c.url.includes('fcm')).length, 0);
});

test('bad input', async () => {
  assert.equal((await call(await idToken('sam'), { spaceId: '../x', nudgeId: 'n1' })).status, 400);
  assert.equal((await call(await idToken('sam'), { spaceId: 's1', nudgeId: 'missing' })).status, 404);
});
