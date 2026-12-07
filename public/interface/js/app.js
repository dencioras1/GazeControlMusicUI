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
 *   settings        settings screen: Dwell time / Cursor size / Activation / Back
 *   modal + modal-x one pursuit slider (x = bpm, dwell or cursor) + Done
 *
 * Tempo, dwell time, cursor size and activation mode are stored in the
 * browser (localStorage), so they survive a reload on that device.
 *   serial-output  hooks where messages to the RhythmSquid will be sent
 *
 * Data flow:
 *   GazeInput --gaze/blink--> GazeTargets --onBlink--> Sequencer (change data)
 *   Sequencer --events--> render functions below (update what you see)
 *                     \--> serial-output (send to the device)
 */
import { CONFIG } from './config.js';
import { GazeInput } from './gaze-input.js';
import { GazeTargets } from './gaze-targets.js';
import { Sequencer } from './sequencer.js';
import { PieMenu } from './pie-menu.js';
import { PursuitSlider } from './pursuit-slider.js';
import { runCalibration } from './calibration.js';
import * as serialOut from './serial-output.js';
import * as audio from './audio.js';
import { showWebGazerControls } from './page-common.js';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------

// Stored settings (this device only). Values out of range fall back to CONFIG.
const STORE_KEY = 'gazePie.settings';
const stored = (() => { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } })();
const inRange = (v, { min, max }, fallback) => (Number.isFinite(v) && v >= min && v <= max ? v : fallback);
const urlActivation = new URLSearchParams(location.search).get('activation');
const validMode = (m) => m === 'dwell' || m === 'blink';

/** Live settings, changed by the pursuit sliders and read by GazeTargets. */
const settings = {
  dwellMs: inRange(stored.dwellMs, CONFIG.settings.dwell, CONFIG.gaze.defaultDwellMs),
  cursorRadius: inRange(stored.cursorRadius, CONFIG.settings.cursor, CONFIG.gaze.defaultCursorRadius),
};

const gazeInput = new GazeInput(CONFIG);
const startMode = validMode(urlActivation) ? urlActivation
  : validMode(stored.activation) ? stored.activation : CONFIG.activation.pie;
const targets = new GazeTargets({ cursorEl: $('gazeCursor'), settings, cfg: CONFIG, activation: startMode });
const seq = new Sequencer(CONFIG.sequencer);
seq.bpm = inRange(stored.bpm, CONFIG.settings.bpm, seq.bpm);

function saveSettings() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      dwellMs: settings.dwellMs, cursorRadius: settings.cursorRadius,
      activation: targets.activation, bpm: seq.bpm,
    }));
  } catch { /* storage blocked: settings just aren't remembered */ }
}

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

// Main screen. Each action returns a short description for the blink debug log.
addButton('btnPlay', () => { const was = seq.state; seq.play(); return was === 'playing' ? 'play (already playing)' : `play (from beat ${seq.lastStep + 1})`; });
addButton('btnPause', () => { const was = seq.state; seq.pause(); return was === 'playing' ? `pause at beat ${seq.lastStep + 1}` : `pause (not playing, nothing to do)`; });
addButton('btnStop', () => { seq.stop(); return 'stop, back to beat 1'; });
addButton('btnBpm', () => { openSlider('bpm'); return 'open tempo slider'; });
addButton('btnSettings', () => { showScreen('settings'); return 'open settings'; });

// Settings screen
addButton('btnDwell', () => { openSlider('dwell'); return 'open dwell-time slider'; }, 'settings');
addButton('btnCursor', () => { openSlider('cursor'); return 'open cursor-size slider'; }, 'settings');
addButton('btnMode', () => {
  const mode = targets.activation === 'blink' ? 'dwell' : 'blink';
  setActivation(mode);
  return `activation: ${mode}`;
}, 'settings');
addButton('btnBack', () => { showScreen('main'); return 'close settings'; }, 'settings');

/** Switch blink / dwell activation while running, and remember it. */
function setActivation(mode) {
  targets.setActivation(mode);
  // Blinks from a still pointer only exist in 'blink' mode.
  if (gazeInput.mode === 'mouse') startMouse();
  saveSettings();
  renderButtons();
}

// ---------------------------------------------------------------------------
// Screens: main, settings, and the slider dialog
// ---------------------------------------------------------------------------

let screen = 'main';      // screen the slider dialog returns to

/** Show the main or the settings screen; only its targets react. */
function showScreen(which) {
  screen = which;
  $('settingsScreen').classList.toggle('show', which === 'settings');
  targets.setActiveGroups([which]);
}

const sliderOpts = { targets, cfg: CONFIG.pursuit, debug: CONFIG.debug, getCursorRadius: () => settings.cursorRadius };
const sliders = {
  bpm: new PursuitSlider($('sliderBpm'), {
    id: 'sliderBpm', label: 'tempo (BPM)', group: 'modal-bpm',
    ...CONFIG.settings.bpm, value: seq.bpm,
    format: (v) => `${v}`,
    onChange: (v) => { seq.bpm = v; seq.emit('tempo', v); saveSettings(); renderButtons(); },   // from the next beat
    ...sliderOpts,
  }),
  dwell: new PursuitSlider($('sliderDwell'), {
    id: 'sliderDwell', label: 'dwell time', group: 'modal-dwell',
    ...CONFIG.settings.dwell, value: settings.dwellMs,
    format: (v) => `${v} ms`,
    onChange: (v) => { settings.dwellMs = v; saveSettings(); renderButtons(); },
    ...sliderOpts,
  }),
  cursor: new PursuitSlider($('sliderCursor'), {
    id: 'sliderCursor', label: 'cursor size', group: 'modal-cursor',
    ...CONFIG.settings.cursor, value: settings.cursorRadius,
    format: (v) => `${v} px`,
    onChange: (v) => { settings.cursorRadius = v; saveSettings(); renderButtons(); },
    ...sliderOpts,
  }),
};

addButton('btnDone', () => {
  closeSlider();
  return `close slider (tempo ${seq.bpm} BPM, dwell ${settings.dwellMs} ms, cursor ${settings.cursorRadius} px)`;
}, 'modal');

/** Show the dialog with one slider; only its targets and "Done" react. */
function openSlider(which) {
  for (const k of Object.keys(sliders)) $(`slider${k[0].toUpperCase()}${k.slice(1)}`).hidden = k !== which;
  $('modal').classList.add('show');
  sliders[which].measure();             // its size is only known once visible
  targets.setActiveGroups(['modal', `modal-${which}`]);
}

/** Back to the screen the slider was opened from. */
function closeSlider() {
  $('modal').classList.remove('show');
  showScreen(screen);
}

// ---------------------------------------------------------------------------
// Rendering: keep what you see in line with the sequencer state
// ---------------------------------------------------------------------------

function renderTapperPie() {
  for (let t = 0; t < seq.tappers; t++) {
    tapperPie.setSegmentClass(t, 'selected', t === seq.selected);
    tapperPie.setSegmentClass(t, 'has-notes', seq.hasNotes(t));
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
}

function renderButtons() {
  $('btnPlay').classList.toggle('active', seq.state === 'playing');
  $('btnPause').classList.toggle('active', seq.state === 'paused');
  $('bpmValue').textContent = `${seq.bpm} BPM`;
  $('dwellValue').textContent = `${settings.dwellMs} ms`;
  $('cursorValue').textContent = `${settings.cursorRadius} px`;
  $('modeValue').textContent = targets.activation === 'blink' ? 'blink (dwell, then blink)' : 'dwell only';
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
  audio.tick(step % 4 === 0);           // browser sounds, if switched on in the toolbar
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

// Browser sounds (metronome + a tone per tapper), for testing without the squid
audio.configure(CONFIG.audio);
$('devSound').onchange = () => audio.enable($('devSound').checked);

/** (Re)start mouse / Tobii input. A still pointer counts as a blink only in 'blink' mode. */
function startMouse() {
  gazeInput.useMouse($('devbar'), { stillBlinks: targets.activation === 'blink' && CONFIG.stillBlink?.enabled });
}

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
