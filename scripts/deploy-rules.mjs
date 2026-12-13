// Publish firestore.rules with the service account in FIREBASE_SERVICE_ACCOUNT (CI).
// Uses the Firebase Rules API directly: firebase-tools first checks which Google APIs are enabled,
// which the Firebase Admin SDK service account isn't allowed to do.
import { readFileSync } from 'node:fs';
import { accessToken } from '../worker/index.js';

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
const project = sa.project_id;
const token = await accessToken(sa, 'https://www.googleapis.com/auth/firebase https://www.googleapis.com/auth/cloud-platform');
const api = async (method, path, body) => {
  const r = await fetch(`https://firebaserules.googleapis.com/v1/${path}`, {
    method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text}`);
  return JSON.parse(text);
};

const ruleset = await api('POST', `projects/${project}/rulesets`, {
  source: { files: [{ name: 'firestore.rules', content: readFileSync('firestore.rules', 'utf8') }] },
});
const release = `projects/${project}/releases/cloud.firestore`;
await api('PATCH', release, { release: { name: release, rulesetName: ruleset.name } });
console.log(`Published firestore.rules as ${ruleset.name}`);
