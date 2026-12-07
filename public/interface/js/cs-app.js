/**
 * cs-app.js — layout test 2: context switching for sequencer performance.
 *
 * Screen:  [ left keyboard ] [ bridge ] [ right keyboard ]
 *          [ dwell buttons: play, pause, stop, rec, undo, clear, settings ]
 *
 * Both keyboards hold the same 8 keys, one per tapper. Moving the gaze across
 * the bridge to the other keyboard plays a tapper at that moment (see
 * context-switch.js). While the loop plays and Rec is on, the hit is written
 * into the pattern:
 *
 *   quantize on   the hit goes to the NEAREST beat: if it came in the second
 *                 half of a beat it is counted as an early hit on the next one
 *   quantize off  the hit goes to the beat that is playing (always "late")
 *
 * Timing feedback in the bridge: the tempo, a pulse on every beat (stronger on
 * beats 1 and 5), the playhead over the 8 beats, a meter showing how early or
 * late the last hit was, and the whole pattern (the "score").
 *
 * Every hit is also logged (console + "Download hit log" in the toolbar) with
 * its offset from the beat, for analysing timing accuracy afterwards.
 *
 * The buttons use dwell activation (CONFIG.activation.contextSwitch); the keyboards use no
 * dwell at all.
 */
import { CONFIG } from './config.js';
import { GazeInput } from './gaze-input.js';
import { GazeTargets } from './gaze-targets.js';
import { Sequencer } from './sequencer.js';
import { ContextSwitch } from './context-switch.js';
import { rectTarget, setupSettings, setupDevBar } from './page-common.js';
import * as audio from './audio.js';
import * as serialOut from './serial-output.js';

const $ = (id) => document.getElementById(id);

const settings = {
  dwellMs: CONFIG.gaze.defaultDwellMs,
  cursorRadius: CONFIG.gaze.defaultCursorRadius,
};

const gazeInput = new GazeInput(CONFIG);
const targets = new GazeTargets({ cursorEl: $('gazeCursor'), settings, cfg: CONFIG, activation: CONFIG.activation.contextSwitch });
const seq = new Sequencer(CONFIG.sequencer);

let recording = CONFIG.contextSwitch.recordOnStart;
let quantize = CONFIG.quantize.enabled;
const undoStack = [];            // [{ tapper, step }] notes added by live hits, newest last
const skipOnce = new Set();      // 'tapper-step': just played live, don't sound again on the coming beat
const hitLog = [];               // one entry per hit, see onHit()
window.hitLog = hitLog;          // inspect in the console: hitLog / console.table(hitLog)

// ---------------------------------------------------------------------------
// Keyboards (identical) and the bridge
// ---------------------------------------------------------------------------

const keys = [$('kbdLeft'), $('kbdRight')].map((kbd) => {
  const list = [];
  for (let t = 0; t < seq.tappers; t++) {
    const key = document.createElement('div');
    key.className = 'key';
    key.style.setProperty('--hue', String(Math.round((t * 360) / seq.tappers)));
    key.textContent = t + 1;
    kbd.appendChild(key);
    list.push(key);
  }
  return list;
});

const stepBoxes = [];
for (let s = 0; s < seq.steps; s++) {
  const b = document.createElement('div');
  b.className = 'stepbox';
  if (s % 4 === 0) b.classList.add('accent');
  b.textContent = s + 1;
  $('steps').appendChild(b);
  stepBoxes.push(b);
}

const score = $('score');
score.style.setProperty('--steps', seq.steps);
const scoreCells = [];
for (let t = 0; t < seq.tappers; t++) {
  scoreCells.push([]);
  for (let s = 0; s < seq.steps; s++) {
    const c = document.createElement('div');
    c.className = 'sc';
    score.appendChild(c);
    scoreCells[t].push(c);
  }
}

const flash = (el, cls, ms) => {
  el.classList.remove(cls);
  void el.offsetWidth;            // restart the CSS animation
  el.classList.add(cls);
  clearTimeout(el[`_${cls}`]);
  el[`_${cls}`] = setTimeout(() => el.classList.remove(cls), ms);
};

// ---------------------------------------------------------------------------
// Context switching -> live hits
// ---------------------------------------------------------------------------

const cs = new ContextSwitch({
  keyboards: [$('kbdLeft'), $('kbdRight')],
  keys,
  bridge: $('bridge'),
  cfg: CONFIG.contextSwitch,
  onSelect: ({ key, side, time }) => onHit(key, side, time),
});

/**
 * A tapper was played by a gaze switch at `time` (performance.now() clock).
 * Plays it now, and records it into the pattern when the loop runs and Rec is on.
 */
function onHit(tapper, side, time) {
  for (const k of [keys[0][tapper], keys[1][tapper]]) flash(k, 'hit', 220);
  renderSides(side);
  audio.hit(tapper);
  serialOut.liveHit(tapper);

  const entry = {
    t: Math.round(time), tapper: tapper + 1, side: side === 0 ? 'left' : 'right',
    bpm: seq.bpm, state: seq.state, quantize, recording, step: null, offsetMs: null, result: '',
  };

  if (seq.state !== 'playing') {
    entry.result = 'not playing: not recorded';
    showHit(`Tapper ${tapper + 1} · loop not playing, not recorded`, null);
  } else {
    // Offset from the beat that is playing; quantize may move it to the next beat.
    const stepMs = seq.stepMs;
    let step = seq.lastStep;
    let offset = time - seq.stepTime;
    if (quantize && offset > stepMs / 2) {
      step = (step + 1) % seq.steps;
      offset -= stepMs;
    }
    entry.step = step + 1;
    entry.offsetMs = Math.round(offset);

    if (!recording) entry.result = 'rec off: not recorded';
    else if (seq.pattern[tapper][step]) entry.result = 'already in the pattern';
    else {
      seq.set(tapper, step, true);
      undoStack.push({ tapper, step });
      if (offset < 0) skipOnce.add(`${tapper}-${step}`);   // its beat is still to come
      entry.result = 'recorded';
    }
    const when = Math.abs(offset) < 1 ? 'on the beat' : `${Math.abs(Math.round(offset))} ms ${offset < 0 ? 'early' : 'late'}`;
    showHit(`Tapper ${tapper + 1} → beat ${step + 1} · ${when}${entry.result === 'recorded' ? '' : ` · ${entry.result}`}`, offset / stepMs);
  }

  hitLog.push(entry);
  if (CONFIG.debug.logBlinks) {
    console.info(`%c[hit]%c tapper ${entry.tapper} (${entry.side}) → beat ${entry.step ?? '-'}, `
      + `offset ${entry.offsetMs ?? '-'} ms: ${entry.result}`, 'color:#ffd88a;font-weight:bold', '');
  }
}

/** Timing meter: fraction = offset / beat length, -0.5 (early) .. +0.5 (late); null hides the marker. */
function showHit(text, fraction) {
  $('hitText').textContent = text;
  const mark = $('meterMark');
  mark.hidden = fraction === null;
  if (fraction !== null) {
    const f = Math.max(-0.5, Math.min(0.5, fraction));
    mark.style.left = `${(f + 0.5) * 100}%`;
    mark.classList.toggle('good', Math.abs(f) <= 0.1);
    flash(mark, 'fresh', 600);
  }
}

/** Dim the keyboard just played from: the next note is on the other side. */
function renderSides(playedSide) {
  $('kbdLeft').classList.toggle('spent', playedSide === 0);
  $('kbdRight').classList.toggle('spent', playedSide === 1);
}

// ---------------------------------------------------------------------------
// Buttons (dwell)
// ---------------------------------------------------------------------------

let clearArmedUntil = 0;     // "Clear all" needs a second activation within 4 s

const button = (id, onBlink) => rectTarget(targets, { id, el: $(id), onBlink });
button('btnPlay', () => { seq.play(); return 'play'; });
button('btnPause', () => { seq.pause(); return 'pause'; });
button('btnStop', () => { seq.stop(); return 'stop, back to beat 1'; });
button('btnRec', () => { recording = !recording; renderButtons(); return `recording ${recording ? 'on' : 'off'}`; });
button('btnUndo', () => {
  const last = undoStack.pop();
  if (!last) return 'undo: nothing to undo';
  seq.set(last.tapper, last.step, false);
  return `undo: removed tapper ${last.tapper + 1}, beat ${last.step + 1}`;
});
button('btnClear', () => {
  const now = performance.now();
  if (now < clearArmedUntil) {
    clearArmedUntil = 0;
    seq.clearAll();
    undoStack.length = 0;
    renderButtons();
    return 'clear all notes';
  }
  clearArmedUntil = now + 4000;
  renderButtons();
  setTimeout(renderButtons, 4100);
  return 'clear all: look away and back within 4 s to confirm';
});
button('btnDwell', () => { openSettings('dwell'); return 'open dwell-time slider'; });
button('btnCursor', () => { openSettings('cursor'); return 'open cursor-size slider'; });

// While the settings dialog is open the keyboards must not play.
const openSettings = setupSettings({
  targets, settings, cfg: CONFIG,
  onChange: () => renderButtons(),
  onOpen: () => { cs.enabled = false; },
  onClose: () => { cs.enabled = true; cs.reset(); renderSides(null); },
});

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderScore() {
  for (let t = 0; t < seq.tappers; t++) {
    for (let s = 0; s < seq.steps; s++) scoreCells[t][s].classList.toggle('note', seq.pattern[t][s]);
  }
}

function renderPlayhead() {
  for (let s = 0; s < seq.steps; s++) {
    const on = s === seq.lastStep;
    stepBoxes[s].classList.toggle('playhead', on);
    for (let t = 0; t < seq.tappers; t++) scoreCells[t][s].classList.toggle('playhead', on);
  }
  $('pulseText').textContent = seq.lastStep === null ? '–' : seq.lastStep + 1;
}

function renderButtons() {
  $('btnPlay').classList.toggle('active', seq.state === 'playing');
  $('btnPause').classList.toggle('active', seq.state === 'paused');
  $('btnRec').classList.toggle('rec-on', recording);
  $('recValue').textContent = recording ? 'on' : 'off';
  $('recBadge').hidden = !recording;
  $('btnClear').classList.toggle('confirm', performance.now() < clearArmedUntil);
  $('dwellValue').textContent = `${settings.dwellMs} ms`;
  $('cursorValue').textContent = `${settings.cursorRadius} px`;
  $('bpmText').textContent = seq.bpm;
  document.body.style.setProperty('--beat-ms', `${Math.round(seq.stepMs)}ms`);
}

// ---------------------------------------------------------------------------
// Sequencer events -> screen + device
// ---------------------------------------------------------------------------

seq.on('pattern', ({ tapper, step }) => {
  renderScore();
  if (tapper === null) {
    for (let t = 0; t < seq.tappers; t++) serialOut.sequenceCleared(t, seq.steps);
  } else if (step !== null) {
    serialOut.noteChanged(tapper, step, seq.pattern[tapper][step]);
  }
});

seq.on('transport', (state) => {
  if (state === 'stopped') skipOnce.clear();
  renderPlayhead();
  renderButtons();
  serialOut.transportChanged(state, seq.bpm);
});

seq.on('tempo', () => renderButtons());

seq.on('step', ({ step, tappers }) => {
  renderPlayhead();
  const accent = step % 4 === 0;
  audio.tick(accent);
  flash($('pulse'), accent ? 'beat-accent' : 'beat', Math.round(seq.stepMs * 0.9));
  const flashMs = Math.min(250, seq.stepMs * 0.6);
  const played = [];
  for (const t of tappers) {
    if (skipOnce.delete(`${t}-${step}`)) continue;   // was just played live
    played.push(t);
    audio.hit(t);
    for (const k of [keys[0][t], keys[1][t]]) flash(k, 'playing', flashMs);
    flash(scoreCells[t][step], 'playing', flashMs);
  }
  serialOut.stepPlayed(step, played);   // not the skipped ones: the solenoid already fired live
});

// ---------------------------------------------------------------------------
// Gaze input, toolbar, start
// ---------------------------------------------------------------------------

// The keyboards only play while the main screen is active (not during the
// settings dialog, calibration or a pursuit slider).
const csActive = () => !targets.frozen && targets.activeGroups.has('main');

gazeInput.on('gaze', ({ x, y, t }) => {
  targets.handleGaze(x, y, t);
  if (csActive()) cs.handleGaze(x, y, t);
});
// Mouse / Tobii pointer: also feed the switch detector every pointer event with
// its own timestamp. gaze-input only re-sends the position on a ~33 ms timer,
// which alone would add up to 33 ms of jitter to every hit time. (The timer
// samples are still needed for CONFIG.contextSwitch.landingMs when the pointer
// stops moving.)
window.addEventListener('pointermove', (e) => {
  if (gazeInput.mode === 'mouse' && csActive()) cs.handleGaze(e.clientX, e.clientY, e.timeStamp);
});
gazeInput.on('blink', (blink) => targets.handleBlink(blink));
gazeInput.on('eyes', (closed) => $('gazeCursor').classList.toggle('eyes-closed', closed));

const devBar = setupDevBar({ gazeInput, targets, seq, cfg: CONFIG });
serialOut.setupConnectButton($('devSerial'));   // RhythmSquid over USB

$('devQuantize').checked = quantize;
$('devQuantize').onchange = () => { quantize = $('devQuantize').checked; };

$('devLog').onclick = () => {
  const blob = new Blob([JSON.stringify({ config: CONFIG, hits: hitLog }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `cs-hits-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};

renderScore();
renderPlayhead();
renderButtons();
showHit('Look across the bridge to play a tapper', null);
devBar.startMouse();   // start in mouse mode: works without a camera, and with a Tobii that moves the pointer
