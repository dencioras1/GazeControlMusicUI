/**
 * audio.js — simple sounds in the browser, for testing without the RhythmSquid.
 *
 *   metronome tick  on every beat, higher on the accented beats (1 and 5)
 *   hit tone        a short tone per tapper, a different pitch per tapper
 *
 * Switched with the "Browser sounds" button in the toolbar. Settings: CONFIG.audio.
 *
 * Browsers only start sound after a real user action on the page (a click or a
 * key press; gaze and pointer movement don't count). If sound is switched on
 * before that, it stays silent (blocked()) and starts at the first click or key.
 */
import { solenoidOf } from './config.js';

let ctx = null;
let enabled = false;
let cfg = { metronome: true, hits: true, volume: 0.5 };

// Pentatonic pitches (Hz), one per solenoid, so chords of hits don't clash
const TAPPER_HZ = [262, 294, 330, 392, 440, 523, 587, 659];

export function configure(audioCfg) { cfg = { ...cfg, ...audioCfg }; }

const unblockListeners = new Set();

export function enable(on) {
  enabled = on;
  if (on && !ctx) {
    ctx = new AudioContext();
    ctx.onstatechange = () => { for (const fn of unblockListeners) fn(); };
  }
  if (on && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

/** Sound is on, but the browser hasn't allowed it to start yet. */
export function blocked() { return enabled && !!ctx && ctx.state !== 'running'; }

/** Call fn when the audio state changes (e.g. it was unblocked by a click). */
export function onUnblock(fn) { unblockListeners.add(fn); }

// The first click or key press on the page lets a blocked context start.
for (const type of ['pointerdown', 'keydown']) {
  window.addEventListener(type, () => { if (enabled && ctx?.state === 'suspended') ctx.resume().catch(() => {}); }, true);
}

function blip(freq, ms, gain, type = 'sine') {
  if (!enabled || !ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  env.gain.setValueAtTime(gain * cfg.volume, t);
  env.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
  osc.connect(env).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + ms / 1000 + 0.02);
}

/** Metronome tick for one beat. */
export function tick(accent) {
  if (cfg.metronome) blip(accent ? 1760 : 1175, 40, accent ? 0.5 : 0.3, 'square');
}

/** Tone for one tapper hit. */
export function hit(tapper) {
  if (cfg.hits) blip(TAPPER_HZ[solenoidOf(tapper) % TAPPER_HZ.length], 180, 0.6, 'triangle');
}
