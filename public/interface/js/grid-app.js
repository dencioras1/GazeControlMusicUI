/**
 * grid-app.js — layout test 1: a traditional 8 x 8 grid sequencer.
 *
 *   rows     tappers 1-8 (top to bottom)
 *   columns  beats 1-8; while playing, the playhead column moves left to right
 *
 * Every cell is a gaze target. Activation is switched on the settings screen
 * (stored per device, like tempo, dwell time and cursor size); the first time
 * it is CONFIG.activation.grid, and ?activation=dwell|blink in the URL overrides it:
 *   'dwell'  look at a cell for the dwell time and the note toggles
 *   'blink'  dwell arms the cell, a blink toggles it
 * In 'dwell' mode, after a toggle, the gaze has to move
 * away before anything can be activated again, so a long look doesn't toggle
 * the same cell back and forth (see gaze-targets.js).
 *
 * Same building blocks as the pie interface (app.js): GazeInput, GazeTargets,
 * Sequencer, PursuitSlider, serial-output.
 */
import { CONFIG, isOutOfOrder, outOfOrderTitle } from './config.js';
import { GazeInput } from './gaze-input.js';
import { GazeTargets } from './gaze-targets.js';
import { Sequencer } from './sequencer.js';
import { rectTarget, loadStoredSettings, setupSettingsScreen, setupDevBar } from './page-common.js';
import * as audio from './audio.js';
import * as serialOut from './serial-output.js';

const $ = (id) => document.getElementById(id);

const STORE_KEY = 'gazeGrid.settings';
const stored = loadStoredSettings(STORE_KEY, 'grid', CONFIG);
const settings = stored.settings;      // { dwellMs, cursorRadius }, changed on the settings screen

const gazeInput = new GazeInput(CONFIG);
const targets = new GazeTargets({ cursorEl: $('gazeCursor'), settings, cfg: CONFIG, activation: stored.activation });
const seq = new Sequencer(CONFIG.sequencer);
seq.bpm = stored.bpm;

// ---------------------------------------------------------------------------
// The grid: a header row with beat numbers, then one row per tapper
// ---------------------------------------------------------------------------

const grid = $('grid');
grid.style.setProperty('--steps', seq.steps);
grid.style.setProperty('--tappers', seq.tappers);

const corner = document.createElement('div');
corner.className = 'corner';
grid.appendChild(corner);

const stepHeads = [];
for (let s = 0; s < seq.steps; s++) {
  const h = document.createElement('div');
  h.className = 'step-head';
  h.textContent = s + 1;
  grid.appendChild(h);
  stepHeads.push(h);
}

const rowHeads = [];
const cells = [];            // cells[tapper][step]
for (let t = 0; t < seq.tappers; t++) {
  const head = document.createElement('div');
  head.className = 'row-head';
  head.textContent = t + 1;
  const broken = isOutOfOrder(t);   // hardware fault: shown, but still fully usable
  if (broken) { head.classList.add('broken'); head.title = outOfOrderTitle(t); }
  grid.appendChild(head);
  rowHeads.push(head);
  cells.push([]);
  for (let s = 0; s < seq.steps; s++) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    if (s % 4 === 0) cell.classList.add('bar-start');   // beats 1 and 5: start of a 4/4 bar
    if (broken) { cell.classList.add('broken'); cell.title = outOfOrderTitle(t); }
    grid.appendChild(cell);
    cells[t].push(cell);
    rectTarget(targets, {
      id: `cell-${t}-${s}`,
      el: cell,
      onBlink: () => {
        seq.toggle(t, s);
        return `note ${seq.pattern[t][s] ? 'ON' : 'OFF'}: tapper ${t + 1}, beat ${s + 1}`;
      },
    });
  }
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

let clearArmedUntil = 0;     // "Clear all" needs a second activation within 4 s

const button = (id, onBlink) => rectTarget(targets, { id, el: $(id), onBlink });
button('btnPlay', () => { seq.play(); return 'play'; });
button('btnPause', () => { seq.pause(); return 'pause'; });
button('btnStop', () => { seq.stop(); return 'stop, back to beat 1'; });
button('btnClear', () => {
  const now = performance.now();
  if (now < clearArmedUntil) {
    clearArmedUntil = 0;
    seq.clearAll();
    renderButtons();
    return 'clear all notes';
  }
  clearArmedUntil = now + 4000;
  renderButtons();
  setTimeout(renderButtons, 4100);
  return 'clear all: activate again within 4 s to confirm';
});
// Tempo, Settings and the settings screen: set up with the toolbar below.

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderCells() {
  for (let t = 0; t < seq.tappers; t++) {
    rowHeads[t].classList.toggle('has-notes', seq.hasNotes(t));
    for (let s = 0; s < seq.steps; s++) cells[t][s].classList.toggle('note', seq.pattern[t][s]);
  }
}

function renderPlayhead() {
  const ph = seq.lastStep;
  for (let s = 0; s < seq.steps; s++) {
    const on = s === ph;
    stepHeads[s].classList.toggle('playhead', on);
    for (let t = 0; t < seq.tappers; t++) cells[t][s].classList.toggle('playhead', on);
  }
}

function renderButtons() {
  $('btnPlay').classList.toggle('active', seq.state === 'playing');
  $('btnPause').classList.toggle('active', seq.state === 'paused');
  $('btnClear').classList.toggle('confirm', performance.now() < clearArmedUntil);
  $('clearHint').textContent = targets.activation === 'blink' ? 'blink again to confirm' : 'look again to confirm';
}

// ---------------------------------------------------------------------------
// Sequencer events -> screen + device
// ---------------------------------------------------------------------------

seq.on('pattern', ({ tapper, step }) => {
  renderCells();
  if (tapper === null) {
    for (let t = 0; t < seq.tappers; t++) serialOut.sequenceCleared(t, seq.steps);
  } else if (step === null) {
    serialOut.sequenceCleared(tapper, seq.steps);
  } else {
    serialOut.noteChanged(tapper, step, seq.pattern[tapper][step]);
  }
});

seq.on('transport', (state) => {
  renderPlayhead();
  renderButtons();
  serialOut.transportChanged(state, seq.bpm);
});

seq.on('step', ({ step, tappers }) => {
  renderPlayhead();
  audio.tick(step % 4 === 0);
  const flashMs = Math.min(250, seq.stepMs * 0.6);
  for (const t of tappers) {
    audio.hit(t);
    for (const el of [cells[t][step], rowHeads[t]]) {
      el.classList.add('playing');
      clearTimeout(el._flash);
      el._flash = setTimeout(() => el.classList.remove('playing'), flashMs);
    }
  }
  serialOut.stepPlayed(step, tappers);
});

// ---------------------------------------------------------------------------
// Gaze input -> targets, toolbar, start
// ---------------------------------------------------------------------------

gazeInput.on('gaze', ({ x, y, t }) => targets.handleGaze(x, y, t));
gazeInput.on('blink', (blink) => targets.handleBlink(blink));
gazeInput.on('eyes', (closed) => $('gazeCursor').classList.toggle('eyes-closed', closed));

const devBar = setupDevBar({ gazeInput, targets, seq, cfg: CONFIG, inputHint: false });
serialOut.setupConnectButton($('devSerial'));   // RhythmSquid over USB
setupSettingsScreen({
  storeKey: STORE_KEY, page: 'grid', targets, seq, settings, cfg: CONFIG, sound: stored.sound,
  restartMouse: devBar.restartMouse, onChange: renderButtons,
});

renderCells();
renderPlayhead();
renderButtons();
devBar.startMouse();   // start in mouse mode: works without a camera, and with a Tobii that moves the pointer
