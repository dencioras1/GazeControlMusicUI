/**
 * serial-output.js — the ONLY place where the interface talks to the RhythmSquid.
 *
 * How it works:
 *   - The page keeps time itself (sequencer.js). On every beat it sends one
 *     "hit" message per tapper that plays; the Arduino passes it straight on
 *     to the solenoid driver board. Nothing comes back: one-way only.
 *   - The laptop and the Arduino are connected with a USB cable (the Arduino's
 *     USB-B port). The Web Serial API lets the page open that port directly:
 *     works in Chrome and Edge, and also worked in Firefox (tested on the
 *     squid, 2026-12-07); only on https:// or localhost
 *     (GitHub Pages is fine). A port can only be open in one program at a time:
 *     disconnect the "Serial sender" page / server.js first.
 *   - The browser only shows the port picker after a click, so each page has a
 *     "Connect squid" button in the toolbar. After the first time, the page
 *     reconnects by itself (CONFIG.serial.autoConnect).
 *   - Opening the port restarts the Arduino. Hits are dropped for
 *     CONFIG.serial.readyDelayMs after connecting.
 *
 * Message (bytes in hexadecimal), handled by the firmware's UsbHitInput.h
 * (rhythmsquid, branch web_ui_page_clock):
 *     90 40+t v    hit solenoid t (0-7) with strike value v
 *                  v = how long the solenoid is on, in 10 ms steps (5-120)
 *
 * Pattern edits, transport and tempo stay in the page; the Arduino doesn't
 * need them, so those hooks send nothing.
 */
import { CONFIG, solenoidOf } from './config.js';

const LOG_TO_CONSOLE = true;     // print every message sent (F12 → Console, "Verbose" level)
const cfg = CONFIG.serial;

let port = null;
let writer = null;
let readyAt = Infinity;          // performance.now() from which hits are sent
let state = 'disconnected';      // 'unsupported' | 'disconnected' | 'connecting' | 'connected' | 'error'
let stateText = '';
const listeners = new Set();

const supported = 'serial' in navigator;
if (!supported) setState('unsupported', 'this browser has no Web Serial (try Chrome, Edge or a recent Firefox)');

const hex = (bytes) => bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');

function setState(s, text = '') {
  state = s;
  stateText = text;
  for (const fn of listeners) fn(state, stateText);
}

/** Open a port (from the picker or a remembered one). */
let opening = false;
async function open(p) {
  if (port || opening) return;
  opening = true;
  setState('connecting');
  try {
    await p.open({ baudRate: cfg.baudRate });
  } catch (e) {
    setState('error', `could not open the port (in use by the Serial sender page?): ${e.message}`);
    return;
  } finally {
    opening = false;
  }
  port = p;
  writer = port.writable.getWriter();
  readyAt = performance.now() + cfg.readyDelayMs;
  setState('connecting', 'Arduino restarting');
  setTimeout(() => { if (port === p) setState('connected'); }, cfg.readyDelayMs);
}

/** Close the port, if open. Also used after the cable was pulled. */
async function close() {
  const p = port;
  port = null;
  readyAt = Infinity;
  try { writer?.releaseLock(); } catch { /* already released */ }
  writer = null;
  try { await p?.close(); } catch { /* already gone */ }
  setState('disconnected');
}

/** Ask the user to pick the Arduino's port and open it. Must run from a click. */
export async function connect() {
  if (!supported) return;
  let p;
  try {
    p = await navigator.serial.requestPort();
  } catch {
    return;                      // picker cancelled
  }
  await open(p);
}

export const disconnect = close;

/**
 * Turns a toolbar button into the connect/disconnect switch and keeps its
 * label up to date. Also starts the automatic reconnect.
 */
export function setupConnectButton(button) {
  const render = () => {
    const labels = {
      unsupported: 'Squid: no Web Serial',
      disconnected: 'Connect squid',
      connecting: 'Squid: connecting…',
      connected: 'Squid connected ✓',
      error: 'Squid: error, retry',
    };
    button.textContent = labels[state];
    button.title = stateText || (state === 'connected' ? 'click to disconnect' : '');
    button.disabled = state === 'unsupported' || state === 'connecting';
    button.classList.toggle('serial-on', state === 'connected');
  };
  listeners.add(render);
  render();
  button.onclick = () => (port ? close() : connect());
  if (supported && cfg.autoConnect) autoConnect();
}

let autoStarted = false;
function autoConnect() {
  if (autoStarted) return;
  autoStarted = true;
  // A port this browser was allowed to use before: open it without the picker.
  navigator.serial.getPorts().then((ports) => { if (ports.length === 1) open(ports[0]); });
  // Plugged in later.
  navigator.serial.addEventListener('connect', (e) => open(e.target));
  // Cable pulled.
  navigator.serial.addEventListener('disconnect', (e) => { if (e.target === port) close(); });
}

/** Send raw bytes, if connected and the Arduino has finished restarting. */
function send(bytes, description) {
  const live = writer && performance.now() >= readyAt;
  if (LOG_TO_CONSOLE) console.debug(`[serial] ${hex(bytes)}   ${description}${live ? '' : '  (not sent: not connected)'}`);
  if (!live) return;
  writer.write(new Uint8Array(bytes)).catch((e) => {
    console.warn('[serial] write failed', e);
    close();
  });
}

/** @param tapper front-end tapper index; solenoidOf() gives the solenoid it drives */
function hit(tapper, description) {
  const solenoid = solenoidOf(tapper);
  if (!(solenoid >= 0 && solenoid <= 7)) return;
  // Same range as the firmware (5-120). Never 127: the driver board reads
  // that as "stay on until the next command".
  const v = Math.max(5, Math.min(120, Math.round(cfg.hitValues[solenoid] ?? 5)));
  send([0x90, 0x40 + solenoid, v], `${description}: tapper ${tapper + 1} (solenoid ${solenoid + 1}), value ${v} (${v * 10} ms)`);
}

// ---------------------------------------------------------------------------
// Hooks called by the pages (app.js, grid-app.js, cs-app.js).
// ---------------------------------------------------------------------------

/** A beat was played by the page's clock: hit every tapper in `tappers`. */
export function stepPlayed(step, tappers) {
  for (const t of tappers) hit(t, `beat ${step + 1}`);
}

/** A tapper was played live (context-switch page), at the moment of the gaze switch. */
export function liveHit(tapper) {
  hit(tapper, 'live hit');
}

/** A note was added or removed. Nothing to send: the page plays the pattern. */
export function noteChanged(_tapper, _step, _on) {}

/** All notes of a tapper were cleared. Nothing to send. */
export function sequenceCleared(_tapper, _steps) {}

/** Play / pause / stop. Nothing to send: hits simply stop when the page stops. */
export function transportChanged(_state, _bpm) {}
