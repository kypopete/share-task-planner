// The app's Cloudflare Worker (set by CI at build time): it pushes nudges to the other phone and
// hosts app updates (the GitHub repo is private, so phones can't download from it).
// Empty = not set up: nudges still arrive in the in-app inbox; updates fall back to GitHub.
export const WORKER_URL = ((import.meta.env.VITE_WORKER_URL as string | undefined) ?? '').replace(/\/$/, '');
export const NUDGE_URL = WORKER_URL ? `${WORKER_URL}/nudge` : '';
export const PUSH_ENABLED = import.meta.env.VITE_PUSH === '1' && !!WORKER_URL;
