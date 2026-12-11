// The "that felt good" moment when something is ticked off: confetti burst from the checkbox,
// a soft chime and a success buzz. Finishing a whole list gets a confetti shower and a bigger chime.
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

const COLOURS = ['#6ee7c0', '#c7f36b', '#f7a03f', '#f0628f', '#8b5cf6', '#27c3e0', '#ffffff'];
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const SOUND_KEY = 'tick-sound';
export const soundOn = () => localStorage.getItem(SOUND_KEY) !== 'off';
export const setSoundOn = (on: boolean) => localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');

let audio: AudioContext | null = null;
function tone(freq: number, start: number, length: number, volume: number) {
  audio ??= new AudioContext();
  const t = audio.currentTime + start;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, t);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length + 0.05);
}

function chime(big: boolean) {
  if (!soundOn()) return;
  try {
    if (big) [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.09, 0.5, 0.18)); // C E G C
    else { tone(1318.5, 0, 0.18, 0.12); tone(1760, 0.07, 0.32, 0.14); } // E6 → A6 "ding"
  } catch { /* audio not available */ }
}

function buzzSuccess(big: boolean) {
  if (Capacitor.isNativePlatform()) {
    (big ? Haptics.notification({ type: NotificationType.Success }) : Haptics.impact({ style: ImpactStyle.Medium })).catch(() => {});
  } else navigator.vibrate?.(big ? [20, 60, 30] : 15);
}

/** Little confetti pop around a point (the checkbox). */
function burst(x: number, y: number) {
  if (reducedMotion()) return;
  const layer = document.createElement('div');
  layer.className = 'fx-layer';
  for (let i = 0; i < 14; i++) {
    const p = document.createElement('i');
    const angle = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const dist = 34 + Math.random() * 30;
    p.className = i % 3 === 0 ? 'fx-bit fx-strip' : 'fx-bit';
    p.style.left = `${x}px`;
    p.style.top = `${y}px`;
    p.style.background = COLOURS[i % COLOURS.length];
    p.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    p.style.setProperty('--dy', `${Math.sin(angle) * dist}px`);
    p.style.setProperty('--r', `${Math.random() * 360}deg`);
    layer.appendChild(p);
  }
  const ring = document.createElement('i');
  ring.className = 'fx-ring';
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  layer.appendChild(ring);
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 900);
}

/** Confetti raining down the whole screen. */
function shower() {
  if (reducedMotion()) return;
  const layer = document.createElement('div');
  layer.className = 'fx-layer';
  const w = window.innerWidth;
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i');
    p.className = i % 2 ? 'fx-fall fx-strip' : 'fx-fall';
    p.style.left = `${Math.random() * w}px`;
    p.style.background = COLOURS[i % COLOURS.length];
    p.style.animationDelay = `${Math.random() * 0.5}s`;
    p.style.animationDuration = `${1.6 + Math.random() * 1.2}s`;
    p.style.setProperty('--drift', `${(Math.random() - 0.5) * 160}px`);
    p.style.setProperty('--r', `${360 + Math.random() * 720}deg`);
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 3500);
}

/** One item ticked. */
export function rewardTick(x: number, y: number) {
  burst(x, y);
  chime(false);
  buzzSuccess(false);
}

/** The last item of a list ticked. */
export function rewardListDone() {
  shower();
  setTimeout(() => chime(true), 120);
  buzzSuccess(true);
}
