/**
 * app.js — builds the gaze interface and connects all parts.
 *
 * Parts (each in its own file):
 *   GazeInput      gaze points + blinks, from the webcam or the mouse
 *   GazeTargets    decides which UI element is looked at and activates it
 *                  (after a blink or the dwell time: switched on the settings
 *                  screen; ?activation=dwell|blink in the URL overrides it)
 *   Sequencer      the 8 x 8 pattern and the playback clock
 *   PieMenu        the tapper pie (left) and the beat pie (right)
 *   PursuitSlider  the tempo, dwell-time and cursor-size controls
 *
 * Screens (gaze target groups):
 *   main            pies + Play / Pause / Stop / Tempo / Settings
 *   settings        settings screen (shared with the other interfaces, see
 *                   setupSettingsScreen in page-common.js)
 *   modal + modal-x one pursuit slider (x = bpm, dwell or cursor) + Done
 *
 * Tempo, dwell time, cursor size, activation mode and browser sounds are
 * stored in the browser (localStorage), so they survive a reload on that device.
 *   serial-output  hooks where messages to the RhythmSquid will be sent
 *
 * Data flow:
 *   GazeInput --gaze/blink--> GazeTargets --onBlink--> Sequencer (change data)
 *   Sequencer --events--> render functions below (update what you see)
 *                     \--> serial-output (send to the device)
 */
import { CONFIG, isOutOfOrder } from './config.js';
import { GazeInput } from './gaze-input.js';
import { GazeTargets } from './gaze-targets.js';
import { Sequencer } from './sequencer.js';
import { PieMenu } from './pie-menu.js';
import { runCalibration } from './calibration.js';
import * as serialOut from './serial-output.js';
import * as audio from './audio.js';
import { showWebGazerControls, loadStoredSettings, setupSettingsScreen } from './page-common.js';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------

const STORE_KEY = 'gazePie.settings';
const stored = loadStoredSettings(STORE_KEY, 'pie', CONFIG);
const settings = stored.settings;      // { dwellMs, cursorRadius }, changed on the settings screen

const gazeInput = new GazeInput(CONFIG);
const targets = new GazeTargets({ cursorEl: $('gazeCursor'), settings, cfg: CONFIG, activation: stored.activation });
const seq = new Sequencer(CONFIG.sequencer);
seq.bpm = stored.bpm;

// ---------------------------------------------------------------------------
// Pies
// ---------------------------------------------------------------------------

/** Left: one segment per tapper. Blink on a segment to select that tapper. */
const tapperPie = new PieMenu($('tapperPie'), {
  id: 'tapperPie',
  labels: Array.from({ length: seq.tappers }, (_, i) => String(i + 1)),
  targets,
  onSegmentBlink: (i) => { seq.select(i); return `select tapper ${i + 1}`; },
});

/** Right: one segment per beat of the selected tapper. Blink toggles a note.
 *  The hub clears the tapper's sequence: a single blink in 'blink' mode; in
 *  'dwell' mode a dwell on the hub, then a second one within 4 s to confirm.
 *  The mode is checked at the moment of activation, as it can be switched. */
let hubClearArmedUntil = 0;
const clearSelected = () => { seq.clear(seq.selected); return `clear all beats of tapper ${seq.selected + 1}`; };
const beatPie = new PieMenu($('beatPie'), {
  id: 'beatPie',
  labels: Array.from({ length: seq.steps }, (_, i) => String(i + 1)),
  targets,
  onSegmentBlink: (step) => {
    seq.toggle(seq.selected, step);
    return `note ${seq.pattern[seq.selected][step] ? 'ON' : 'OFF'}: tapper ${seq.selected + 1}, beat ${step + 1}`;
  },
  onHubBlink: () => {
    if (targets.activation !== 'dwell') return clearSelected();
    const now = performance.now();
    if (now < hubClearArmedUntil) { hubClearArmedUntil = 0; const r = clearSelected(); renderBeatPie(); return r; }
    hubClearArmedUntil = now + 4000;
    renderBeatPie();
    setTimeout(renderBeatPie, 4100);
    return `clear tapper ${seq.selected + 1}: activate again within 4 s to confirm`;
  },
});

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

/** Registers a plain element as a gaze button. */
function addButton(id, onBlink, group = 'main') {
  const el = $(id);
  targets.add({
    id,
    el,
    group,
    onBlink,
    contains: (x, y) => {
      const r = el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    },
  });
}

// Each action returns a short description for the blink debug log.
addButton('btnPlay', () => { const was = seq.state; seq.play(); return was === 'playing' ? 'play (already playing)' : `play (from beat ${seq.lastStep + 1})`; });
addButton('btnPause', () => { const was = seq.state; seq.pause(); return was === 'playing' ? `pause at beat ${seq.lastStep + 1}` : `pause (not playing, nothing to do)`; });
addButton('btnStop', () => { seq.stop(); return 'stop, back to beat 1'; });
// Tempo, Settings and the settings screen: set up with the toolbar below.

// ---------------------------------------------------------------------------
// Rendering: keep what you see in line with the sequencer state
// ---------------------------------------------------------------------------

function renderTapperPie() {
  for (let t = 0; t < seq.tappers; t++) {
    tapperPie.setSegmentClass(t, 'selected', t === seq.selected);
    tapperPie.setSegmentClass(t, 'has-notes', seq.hasNotes(t));
    tapperPie.setSegmentClass(t, 'broken', isOutOfOrder(t));   // shown only; still selectable
  }
  tapperPie.setHubText('Tappers');
}

function renderBeatPie() {
  const row = seq.pattern[seq.selected];
  for (let s = 0; s < seq.steps; s++) {
    beatPie.setSegmentClass(s, 'note', row[s]);
    beatPie.setSegmentClass(s, 'playhead', s === seq.lastStep);
  }
  const hubHint = targets.activation === 'blink' ? 'blink: clear'
    : performance.now() < hubClearArmedUntil ? 'again: confirm' : 'dwell: clear';
  beatPie.setHubText(`Tapper ${seq.selected + 1}`, hubHint);
  beatPie.hub.classList.toggle('broken', isOutOfOrder(seq.selected));
}

function renderButtons() {
  $('btnPlay').classList.toggle('active', seq.state === 'playing');
  $('btnPause').classList.toggle('active', seq.state === 'paused');
  renderBeatPie();                      // hub hint depends on the activation mode
}

// ---------------------------------------------------------------------------
// Sequencer events -> screen + device
// ---------------------------------------------------------------------------

seq.on('select', () => { renderTapperPie(); renderBeatPie(); });

seq.on('pattern', ({ tapper, step }) => {
  renderTapperPie();
  renderBeatPie();
  if (step === null) serialOut.sequenceCleared(tapper, seq.steps);
  else serialOut.noteChanged(tapper, step, seq.pattern[tapper][step]);
});

seq.on('transport', (state) => {
  renderTapperPie();
  renderBeatPie();
  renderButtons();
  serialOut.transportChanged(state, seq.bpm);
});

seq.on('step', ({ step, tappers }) => {
  // Light up every tapper that hits on this beat, for most of the beat.
  const flashMs = Math.min(250, seq.stepMs * 0.6);
  for (const t of tappers) tapperPie.flashSegment(t, 'playing', flashMs);
  audio.tick(step % 4 === 0);           // browser sounds, if switched on in the settings
  for (const t of tappers) audio.hit(t);
  renderBeatPie();
  serialOut.stepPlayed(step, tappers);
});

// ---------------------------------------------------------------------------
// Gaze input -> targets
// ---------------------------------------------------------------------------

gazeInput.on('gaze', ({ x, y, t }) => targets.handleGaze(x, y, t));
gazeInput.on('blink', (blink) => targets.handleBlink(blink));
gazeInput.on('eyes', (closed) => $('gazeCursor').classList.toggle('eyes-closed', closed));

// ---------------------------------------------------------------------------
// Developer toolbar (operated with the mouse by the experimenter)
// ---------------------------------------------------------------------------

function setStatus(text) { $('devStatus').textContent = text; }

function renderDevBar() {
  const wg = gazeInput.mode === 'webgazer';
  $('devEye').disabled = wg;
  $('devMouse').disabled = gazeInput.mode === 'mouse';
  $('devCalibrate').disabled = !wg;
  $('devCamera').disabled = !wg;
}

showWebGazerControls();
serialOut.setupConnectButton($('devSerial'));   // RhythmSquid over USB

/** (Re)start mouse / Tobii input. A still pointer counts as a blink only in 'blink' mode. */
function startMouse() {
  gazeInput.useMouse($('devbar'), { stillBlinks: targets.activation === 'blink' && CONFIG.stillBlink?.enabled });
}

setupSettingsScreen({
  storeKey: STORE_KEY, page: 'pie', targets, seq, settings, cfg: CONFIG, sound: stored.sound,
  restartMouse: () => { if (gazeInput.mode === 'mouse') startMouse(); },
  onChange: renderButtons,
});

$('devMouse').onclick = () => {
  startMouse();
  targets.resetState();
  setStatus('');
  renderDevBar();
};

$('devEye').onclick = async () => {
  setStatus('Starting eye tracker… allow camera access');
  try {
    await gazeInput.useWebGazer();
    targets.resetState();
    window.webgazer.showVideoPreview($('devCamera').checked);
    setStatus('Input: eye tracker — calibrate first. Blinks shorter than '
      + `${CONFIG.blink.minMs} ms are ignored, so blink deliberately.`);
  } catch (e) {
    setStatus(`Eye tracker failed: ${e?.message || e}`);
    $('devMouse').onclick();
  }
  renderDevBar();
};

$('devCalibrate').onclick = async () => {
  const before = [...targets.activeGroups];
  targets.setActiveGroups([]);          // nothing reacts to gaze during calibration
  const done = await runCalibration(window.webgazer);
  targets.setActiveGroups(before);
  setStatus(done ? 'Calibration done' : 'Calibration cancelled');
};

$('devCamera').onchange = () => {
  if (gazeInput.mode === 'webgazer') window.webgazer.showVideoPreview($('devCamera').checked);
};

window.addEventListener('beforeunload', () => gazeInput.stop());

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

renderTapperPie();
renderBeatPie();
renderButtons();
$('devMouse').onclick();   // start in mouse mode, so the page works without a camera
