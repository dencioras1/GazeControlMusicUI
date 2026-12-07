/**
 * page-common.js — parts shared by the grid page (grid-app.js) and the
 * context-switch page (cs-app.js):
 *
 *   rectTarget()          register a rectangular element as a gaze target
 *   loadStoredSettings()  tempo, dwell, cursor and activation mode saved in the browser
 *   setupSettingsScreen() settings screen (dwell, cursor, blink/dwell, browser
 *                         sounds, switch interface) + tempo slider
 *   setupDevBar()         the experimenter's toolbar (input source, calibration)
 *
 * The original pie interface (app.js) has its own copies of these and is not
 * affected by this file.
 */
import { PursuitSlider } from './pursuit-slider.js';
import { runCalibration } from './calibration.js';
import * as audio from './audio.js';
import { SHOW_WEBGAZER } from './config.js';

const $ = (id) => document.getElementById(id);

/**
 * Registers an element as a rectangular gaze target. Its position is cached
 * and refreshed on resize, so the hit test needs no layout work per gaze sample.
 */
export function rectTarget(targets, { id, el, onBlink, group = 'main' }) {
  let r = el.getBoundingClientRect();
  const measure = () => { r = el.getBoundingClientRect(); };
  new ResizeObserver(measure).observe(el);
  window.addEventListener('resize', measure);
  targets.add({
    id, el, group, onBlink,
    contains: (x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
  });
  return measure;
}

// ---------------------------------------------------------------------------
// Stored settings + settings screen
// ---------------------------------------------------------------------------

const inRange = (v, { min, max }, fallback) => (Number.isFinite(v) && v >= min && v <= max ? v : fallback);
const validMode = (m) => m === 'dwell' || m === 'blink';

/**
 * Settings remembered in this browser (localStorage, per device) under
 * storeKey. Values out of range fall back to CONFIG. ?activation=dwell|blink
 * in the URL overrides the stored activation mode.
 * @param page 'pie' | 'grid' | 'contextSwitch' (key of CONFIG.activation)
 * @returns { settings: { dwellMs, cursorRadius }, activation, bpm, sound }
 */
export function loadStoredSettings(storeKey, page, cfg) {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(storeKey)) || {}; } catch { /* nothing stored */ }
  const url = new URLSearchParams(location.search).get('activation');
  return {
    settings: {
      dwellMs: inRange(stored.dwellMs, cfg.settings.dwell, cfg.gaze.defaultDwellMs),
      cursorRadius: inRange(stored.cursorRadius, cfg.settings.cursor, cfg.gaze.defaultCursorRadius),
    },
    activation: validMode(url) ? url : validMode(stored.activation) ? stored.activation : cfg.activation[page],
    bpm: inRange(stored.bpm, cfg.settings.bpm, cfg.sequencer.bpm),
    sound: stored.sound === true,
  };
}

/** The three interfaces, for the tiles on the settings screen. */
const INTERFACES = [
  { page: 'pie', id: 'goPie', href: 'interface.html' },
  { page: 'grid', id: 'goGrid', href: 'grid.html' },
  { page: 'contextSwitch', id: 'goContextSwitch', href: 'context-switch.html' },
];

/**
 * Settings screen and tempo slider, shared by all three interfaces. Expects in the page:
 *   main screen      #btnBpm (with #bpmValue), #btnSettings
 *   #settingsScreen  2 x 4 tiles: #btnDwell (#dwellValue), #btnCursor (#cursorValue),
 *                    #btnMode (#modeValue), #btnBack, #btnSound (#soundValue),
 *                    #goPie, #goGrid, #goContextSwitch (switch to that interface)
 *   #modal           #sliderBpm, #sliderDwell, #sliderCursor, #btnDone
 * Gaze target groups: 'main', 'settings', 'modal' + 'modal-<slider>'.
 * Every change is saved under storeKey.
 * @param restartMouse  restarts mouse input after a mode switch (still-pointer
 *                      blinks only exist in 'blink' mode), see setupDevBar
 * @param onChange      called after every change (to update the page)
 * @param onScreen      called with 'main' | 'settings' | 'modal' when the screen changes
 * @param page          this interface ('pie' | 'grid' | 'contextSwitch'): its tile is marked as current
 * @param sound         browser sounds on at start (from loadStoredSettings)
 */
export function setupSettingsScreen({
  storeKey, page, targets, seq, settings, cfg, restartMouse, sound = false,
  onChange = () => {}, onScreen = () => {},
}) {
  audio.configure(cfg.audio);
  audio.enable(sound);
  const save = () => {
    try {
      localStorage.setItem(storeKey, JSON.stringify({
        dwellMs: settings.dwellMs, cursorRadius: settings.cursorRadius,
        activation: targets.activation, bpm: seq.bpm, sound,
      }));
    } catch { /* storage blocked: settings just aren't remembered */ }
  };
  const changed = () => { save(); render(); onChange(); };

  const render = () => {
    $('bpmValue').textContent = `${seq.bpm} BPM`;
    $('dwellValue').textContent = `${settings.dwellMs} ms`;
    $('cursorValue').textContent = `${settings.cursorRadius} px`;
    $('modeValue').textContent = targets.activation === 'blink' ? 'blink (dwell, then blink)' : 'dwell only';
    $('soundValue').textContent = !sound ? 'off' : audio.blocked() ? 'on (click once to start)' : 'on';
    $('btnSound').classList.toggle('on', sound);
  };
  audio.onUnblock(render);

  let screen = 'main';      // screen the slider dialog returns to
  const showScreen = (which) => {
    screen = which;
    $('settingsScreen').classList.toggle('show', which === 'settings');
    targets.setActiveGroups([which]);
    onScreen(which);
  };

  const common = { targets, cfg: cfg.pursuit, debug: cfg.debug, getCursorRadius: () => settings.cursorRadius };
  const sliders = {
    Bpm: new PursuitSlider($('sliderBpm'), {
      id: 'sliderBpm', label: 'tempo (BPM)', group: 'modal-bpm',
      ...cfg.settings.bpm, value: seq.bpm, format: (v) => `${v}`,
      onChange: (v) => { seq.bpm = v; seq.emit('tempo', v); changed(); },   // from the next beat
      ...common,
    }),
    Dwell: new PursuitSlider($('sliderDwell'), {
      id: 'sliderDwell', label: 'dwell time', group: 'modal-dwell',
      ...cfg.settings.dwell, value: settings.dwellMs, format: (v) => `${v} ms`,
      onChange: (v) => { settings.dwellMs = v; changed(); }, ...common,
    }),
    Cursor: new PursuitSlider($('sliderCursor'), {
      id: 'sliderCursor', label: 'cursor size', group: 'modal-cursor',
      ...cfg.settings.cursor, value: settings.cursorRadius, format: (v) => `${v} px`,
      onChange: (v) => { settings.cursorRadius = v; changed(); }, ...common,
    }),
  };
  const openSlider = (which) => {
    for (const k of Object.keys(sliders)) $(`slider${k}`).hidden = k !== which;
    $('modal').classList.add('show');
    sliders[which].measure();             // its size is only known once visible
    targets.setActiveGroups(['modal', `modal-${which.toLowerCase()}`]);
    onScreen('modal');
  };

  const button = (id, onBlink, group) => rectTarget(targets, { id, el: $(id), group, onBlink });
  button('btnBpm', () => { openSlider('Bpm'); return 'open tempo slider'; }, 'main');
  button('btnSettings', () => { showScreen('settings'); return 'open settings'; }, 'main');
  button('btnDwell', () => { openSlider('Dwell'); return 'open dwell-time slider'; }, 'settings');
  button('btnCursor', () => { openSlider('Cursor'); return 'open cursor-size slider'; }, 'settings');
  button('btnMode', () => {
    const mode = targets.activation === 'blink' ? 'dwell' : 'blink';
    targets.setActivation(mode);
    restartMouse();
    changed();
    return `activation: ${mode}`;
  }, 'settings');
  button('btnBack', () => { showScreen('main'); return 'close settings'; }, 'settings');
  button('btnSound', () => {
    sound = !sound;
    audio.enable(sound);
    changed();
    return `browser sounds ${sound ? 'on' : 'off'}`;
  }, 'settings');
  // Interface tiles: open another interface (its own settings and an empty
  // pattern); the current one is marked and does nothing.
  for (const it of INTERFACES) {
    const current = it.page === page;
    $(it.id).classList.toggle('current', current);
    button(it.id, () => {
      if (current) return 'already on this interface';
      location.href = it.href + (SHOW_WEBGAZER ? '?webgazer' : '');
      return `switch to ${it.href}`;
    }, 'settings');
  }
  button('btnDone', () => {
    $('modal').classList.remove('show');
    showScreen(screen);
    return `close slider (tempo ${seq.bpm} BPM, dwell ${settings.dwellMs} ms, cursor ${settings.cursorRadius} px)`;
  }, 'modal');

  render();
}

/**
 * The webcam eye tracker (WebGazer) controls in the toolbar carry the
 * 'webgazer-only' class and are hidden unless the URL has ?webgazer.
 */
export function showWebGazerControls() {
  for (const el of document.querySelectorAll('.webgazer-only')) el.hidden = !SHOW_WEBGAZER;
}

/**
 * Developer toolbar, operated with the mouse by the experimenter.
 * Expects #devbar, #devMouse, #devEye, #devCalibrate, #devCamera and #devStatus
 * in the page. Tempo, browser sounds and switching interface are on the gaze
 * settings screen (setupSettingsScreen).
 * @param inputHint  show which input / activation is in use in #devStatus
 * @returns { setStatus, startMouse, restartMouse }
 */
export function setupDevBar({ gazeInput, targets, seq, cfg, inputHint = true }) {
  const setStatus = (text) => { $('devStatus').textContent = text; };
  showWebGazerControls();
  // Read at use, as the activation mode can be switched on the settings screen.
  const stillBlinks = () => targets.activation === 'blink' && !!cfg.stillBlink?.enabled;
  const activationHint = () => (targets.activation !== 'blink'
    ? 'dwell mode: targets activate after the dwell time, no click or blink needed'
    : `blink mode: dwell, then blink${stillBlinks() ? ' (pointer still, then moves)' : ''}, click or B`);

  const render = () => {
    const wg = gazeInput.mode === 'webgazer';
    $('devEye').disabled = wg;
    $('devMouse').disabled = gazeInput.mode === 'mouse';
    $('devCalibrate').disabled = !wg;
    $('devCamera').disabled = !wg;
  };

  $('devMouse').onclick = () => {
    gazeInput.useMouse($('devbar'), { stillBlinks: stillBlinks() });
    targets.resetState();
    setStatus(inputHint ? `Input: mouse / Tobii pointer — ${activationHint()}` : '');
    render();
  };

  /** Restart mouse input (if in use) without touching the gaze targets' state. */
  const restartMouse = () => {
    if (gazeInput.mode === 'mouse') gazeInput.useMouse($('devbar'), { stillBlinks: stillBlinks() });
  };

  $('devEye').onclick = async () => {
    setStatus('Starting eye tracker… allow camera access');
    try {
      await gazeInput.useWebGazer();
      targets.resetState();
      window.webgazer.showVideoPreview($('devCamera').checked);
      setStatus(`Input: webcam eye tracker — calibrate first; ${activationHint()}`);
    } catch (e) {
      setStatus(`Eye tracker failed: ${e?.message || e}`);
      $('devMouse').onclick();
    }
    render();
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
  return { setStatus, startMouse: () => $('devMouse').onclick(), restartMouse };
}
