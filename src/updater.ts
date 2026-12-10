import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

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

/** Release tags look like v1.0.42 — the last number is the Android versionCode (the CI run number). */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!VERSION_CODE) return null; // dev builds never nag
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) return null;
    const rel = await r.json();
    const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(rel.tag_name ?? '');
    if (!m) return null;
    const code = Number(m[3]);
    const apk = (rel.assets ?? []).find((a: { name: string }) => a.name.endsWith('.apk'));
    if (!apk || code <= VERSION_CODE) return null;
    return { version: rel.tag_name.replace(/^v/, ''), code, apkUrl: apk.browser_download_url, notes: rel.body ?? '' };
  } catch {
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
