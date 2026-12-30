/**
 * page-common.js — parts shared by the three interfaces (app.js, grid-app.js, cs-app.js):
 *
 *   rectTarget()          register a rectangular element as a gaze target
 *   loadStoredSettings()  tempo and browser sounds saved in the browser
 *   setupTempo()          the Tempo button and its slider
 *   setupSoundButton()    the "Browser sounds" button in the toolbar
 *   setupDevBar()         the toolbar (input source, calibration); app.js has its own copy
 *
 * There is no settings screen: the interface and the activation mode are chosen
 * with the URL (pie.html | grid.html | context-switch.html, each with
 * ?activation=dwell|click), dwell time and cursor size are fixed in config.js.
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
// Tempo and browser sounds, remembered per interface in this browser
// ---------------------------------------------------------------------------

const readStore = (storeKey) => {
  try { return JSON.parse(localStorage.getItem(storeKey)) || {}; } catch { return {}; }
};
const writeStore = (storeKey, change) => {
  try { localStorage.setItem(storeKey, JSON.stringify({ ...readStore(storeKey), ...change })); }
  catch { /* storage blocked: just not remembered */ }
};

/**
 * Tempo and browser sounds as last used on this device. Dwell time, cursor size
 * and activation mode are never read from here (older versions stored them).
 * @returns { bpm, sound }
 */
export function loadStoredSettings(storeKey, cfg) {
  const { bpm, sound } = readStore(storeKey);
  const { min, max } = cfg.settings.bpm;
  return {
    bpm: Number.isFinite(bpm) && bpm >= min && bpm <= max ? bpm : cfg.sequencer.bpm,
    sound: sound === true,
  };
}

/**
 * Tempo button (#btnBpm with #bpmValue) and its dialog (#modal with #sliderBpm, #btnDone).
 * Gaze target groups: 'main', 'modal', 'modal-bpm'.
 * @param onScreen  called with 'main' | 'modal' when the dialog closes or opens
 */
export function setupTempo({ storeKey, targets, seq, settings, cfg, onScreen = () => {} }) {
  const render = () => { $('bpmValue').textContent = `${seq.bpm} BPM`; };
  const slider = new PursuitSlider($('sliderBpm'), {
    id: 'sliderBpm', label: 'tempo (BPM)', group: 'modal-bpm',
    ...cfg.settings.bpm, value: seq.bpm, format: (v) => `${v}`,
    onChange: (v) => {                    // from the next beat
      seq.bpm = v;
      seq.emit('tempo', v);
      writeStore(storeKey, { bpm: v });
      render();
    },
    targets, cfg: cfg.pursuit, debug: cfg.debug, getCursorRadius: () => settings.cursorRadius,
  });
  rectTarget(targets, { id: 'btnBpm', el: $('btnBpm'), onBlink: () => {
    $('modal').classList.add('show');
    slider.measure();                     // its size is only known once visible
    targets.setActiveGroups(['modal', 'modal-bpm']);
    onScreen('modal');
    return 'open tempo slider';
  } });
  rectTarget(targets, { id: 'btnDone', el: $('btnDone'), group: 'modal', onBlink: () => {
    $('modal').classList.remove('show');
    targets.setActiveGroups(['main']);
    onScreen('main');
    return `close tempo slider (${seq.bpm} BPM)`;
  } });
  render();
}

/** "Browser sounds" button (#devSound) in the toolbar, clicked with the mouse. */
export function setupSoundButton({ storeKey, cfg, sound }) {
  const button = $('devSound');
  const render = () => {
    button.textContent = `Browser sounds: ${!sound ? 'off' : audio.blocked() ? 'on (click the page once to start)' : 'on'}`;
    button.classList.toggle('on', sound);
  };
  audio.configure(cfg.audio);
  audio.enable(sound);
  audio.onUnblock(render);
  button.onclick = () => {
    sound = !sound;
    audio.enable(sound);
    writeStore(storeKey, { sound });
    render();
  };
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
 * in the page.
 * @param inputHint  show which input / activation is in use in #devStatus
 * @returns { setStatus, startMouse }
 */
export function setupDevBar({ gazeInput, targets, seq, cfg, inputHint = true }) {
  const setStatus = (text) => { $('devStatus').textContent = text; };
  showWebGazerControls();
  const stillBlinks = () => targets.activation === 'blink' && !!cfg.stillBlink?.enabled;
  const activationHint = () => ({
    dwell: 'dwell mode: targets activate after the dwell time, no click or blink needed',
    click: 'click mode: a click activates the target it lands on',
    blink: `blink mode: dwell, then blink${stillBlinks() ? ' (pointer still, then moves)' : ''}, click or B`,
  })[targets.activation];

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
  return { setStatus, startMouse: () => $('devMouse').onclick() };
}
