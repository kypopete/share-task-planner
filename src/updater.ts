import { Capacitor, CapacitorHttp, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { WORKER_URL } from './push-config';

export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION || '0.0.0-dev';
export const VERSION_CODE: number = Number(import.meta.env.VITE_VERSION_CODE || 0);
export const REPO: string = import.meta.env.VITE_GITHUB_REPO || 'kypopete/share-task-planner';

export interface UpdateInfo {
  version: string;
  code: number;
  apkUrl: string;
  notes: string;
}

interface AppUpdaterPlugin {
  install(opts: { url: string }): Promise<void>;
  addListener(ev: 'progress', cb: (p: { percent: number }) => void): Promise<PluginListenerHandle>;
}
const AppUpdater = registerPlugin<AppUpdaterPlugin>('AppUpdater');

/**
 * Each release publishes version.json next to the APK: on the app's Cloudflare Worker (works with a
 * private repo) and on GitHub Releases. Reading it is a plain file download (no API rate limit); on
 * the phone it goes through native HTTP, which isn't subject to browser CORS. Last resort: GitHub API.
 */
async function versionJson(url: string): Promise<UpdateInfo | null> {
  try {
    const r = await CapacitorHttp.get({ url, responseType: 'json', headers: { 'cache-control': 'no-cache' } });
    const v = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    if (r.status === 200 && v?.code && v?.apk) return { version: v.version, code: Number(v.code), apkUrl: v.apk, notes: v.notes ?? '' };
    console.info(`[updates] ${url}: HTTP ${r.status}`);
  } catch (e) {
    console.info(`[updates] ${url} failed`, e);
  }
  return null;
}

async function latestRelease(): Promise<UpdateInfo | null> {
  if (Capacitor.isNativePlatform()) {
    if (WORKER_URL) { const v = await versionJson(`${WORKER_URL}/updates/version.json`); if (v) return v; }
    const v = await versionJson(`https://github.com/${REPO}/releases/latest/download/version.json`);
    if (v) return v;
  }
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) {
    console.warn(`[updates] GitHub API: HTTP ${r.status} ${r.headers.get('x-ratelimit-remaining') === '0' ? '(rate limited)' : ''}`);
    return null;
  }
  const rel = await r.json();
  // Release tags look like v1.0.42 — the last number is the Android versionCode (the CI run number).
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(rel.tag_name ?? '');
  const apk = (rel.assets ?? []).find((a: { name: string }) => a.name.endsWith('.apk'));
  if (!m || !apk) return null;
  return { version: rel.tag_name.replace(/^v/, ''), code: Number(m[3]), apkUrl: apk.browser_download_url, notes: rel.body ?? '' };
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!VERSION_CODE) return null; // dev builds never nag
  try {
    const latest = await latestRelease();
    return latest && latest.code > VERSION_CODE ? latest : null;
  } catch (e) {
    console.warn('[updates] check failed', e);
    return null;
  }
}

export async function installUpdate(u: UpdateInfo, onProgress: (pct: number) => void): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    window.open(u.apkUrl, '_blank');
    return;
  }
  const h = await AppUpdater.addListener('progress', (p) => onProgress(p.percent));
  try {
    await AppUpdater.install({ url: u.apkUrl });
  } finally {
    h.remove();
  }
}
