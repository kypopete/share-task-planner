import type { Backend } from './types';
import { createFirebaseBackend } from './firebase';
import { createFakeBackend } from './fake';

// VITE_BACKEND: "firebase" (default, real project), "emulator" (Firebase emulators), "fake" (local only)
const mode = (import.meta.env.VITE_BACKEND as string) || 'firebase';

export const backend: Backend = mode === 'fake' ? createFakeBackend() : createFirebaseBackend(mode === 'emulator');
export * from './types';
