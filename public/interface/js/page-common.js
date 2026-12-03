/**
 * page-common.js — parts shared by the grid page (grid-app.js) and the
 * context-switch page (cs-app.js):
 *
 *   rectTarget()      register a rectangular element as a gaze target
 *   setupSettings()   the dwell-time / cursor-size dialog with pursuit sliders
 *   setupDevBar()     the experimenter's toolbar (input source, calibration,
 *                     tempo, sound)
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

/**
 * Dwell-time and cursor-size dialog. Expects #modal, #sliderDwell,
 * #sliderCursor and #btnDone in the page.
 * @returns open(which), with which = 'dwell' | 'cursor'
 */
export function setupSettings({ targets, settings, cfg, onChange, onOpen, onClose }) {
  const common = {
    targets, cfg: cfg.pursuit, debug: cfg.debug, getCursorRadius: () => settings.cursorRadius,
  };
  const sliders = {
    dwell: new PursuitSlider($('sliderDwell'), {
      id: 'sliderDwell', label: 'dwell time', group: 'modal-dwell',
      ...cfg.settings.dwell, value: settings.dwellMs, format: (v) => `${v} ms`,
      onChange: (v) => { settings.dwellMs = v; onChange(); }, ...common,
    }),
    cursor: new PursuitSlider($('sliderCursor'), {
      id: 'sliderCursor', label: 'cursor size', group: 'modal-cursor',
      ...cfg.settings.cursor, value: settings.cursorRadius, format: (v) => `${v} px`,
      onChange: (v) => { settings.cursorRadius = v; onChange(); }, ...common,
    }),
  };

  rectTarget(targets, {
    id: 'btnDone', el: $('btnDone'), group: 'modal',
    onBlink: () => {
      $('modal').classList.remove('show');
      targets.setActiveGroups(['main']);
      onClose?.();
      return `close settings (dwell ${settings.dwellMs} ms, cursor ${settings.cursorRadius} px)`;
    },
  });

  return function open(which) {
    $('sliderDwell').hidden = which !== 'dwell';
    $('sliderCursor').hidden = which !== 'cursor';
    $('modal').classList.add('show');
    sliders[which].measure();            // its size is only known once visible
    targets.setActiveGroups(['modal', `modal-${which}`]);
    onOpen?.();
  };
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
 * Expects #devbar, #devMouse, #devEye, #devCalibrate, #devCamera, #devStatus,
 * #devBpm and #devSound in the page.
 */
export function setupDevBar({ gazeInput, targets, seq, cfg }) {
  const setStatus = (text) => { $('devStatus').textContent = text; };
  showWebGazerControls();
  const blinkMode = targets.activation === 'blink';
  const stillBlinks = blinkMode && cfg.stillBlink?.enabled;
  const activationHint = !blinkMode
    ? 'dwell mode: targets activate after the dwell time, no click or blink needed'
    : `blink mode: dwell, then blink${stillBlinks ? ' (pointer still, then moves)' : ''}, click or B`;

  const render = () => {
    const wg = gazeInput.mode === 'webgazer';
    $('devEye').disabled = wg;
    $('devMouse').disabled = gazeInput.mode === 'mouse';
    $('devCalibrate').disabled = !wg;
    $('devCamera').disabled = !wg;
  };

  $('devMouse').onclick = () => {
    gazeInput.useMouse($('devbar'), { stillBlinks });
    targets.resetState();
    setStatus(`Input: mouse / Tobii pointer — ${activationHint}`);
    render();
  };

  $('devEye').onclick = async () => {
    setStatus('Starting eye tracker… allow camera access');
    try {
      await gazeInput.useWebGazer();
      targets.resetState();
      window.webgazer.showVideoPreview($('devCamera').checked);
      setStatus(`Input: webcam eye tracker — calibrate first; ${activationHint}`);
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

  // Tempo: takes effect from the next beat
  $('devBpm').value = seq.bpm;
  $('devBpm').onchange = () => {
    const v = Math.round(Number($('devBpm').value));
    if (v >= 20 && v <= 300) seq.bpm = v;
    $('devBpm').value = seq.bpm;
    seq.emit('tempo', seq.bpm);
  };

  audio.configure(cfg.audio);
  $('devSound').onchange = () => audio.enable($('devSound').checked);

  window.addEventListener('beforeunload', () => gazeInput.stop());
  return { setStatus, startMouse: () => $('devMouse').onclick() };
}
