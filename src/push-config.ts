// Address of the Cloudflare Worker that pushes nudges to the other phone (set by CI at build time).
// Empty = push not set up yet: nudges still arrive in the in-app inbox.
export const NUDGE_URL = (import.meta.env.VITE_NUDGE_URL as string | undefined) ?? '';
export const PUSH_ENABLED = import.meta.env.VITE_PUSH === '1' && !!NUDGE_URL;
