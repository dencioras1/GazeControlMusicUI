/**
 * config.js — every tunable number of the gaze interface, in one place.
 *
 * While experimenting you should only need to change values here. Each value
 * is used by exactly one module (named in the comment), so it is easy to find
 * out what a change will affect.
 */
export const CONFIG = {
  /** Sequencer (sequencer.js) */
  sequencer: {
    // Solenoids (1-8) on the RhythmSquid that are used, in the order the pages
    // show them. The pages number them 1, 2, 3, ... (front-end tapper 1 = solenoid 2);
    // solenoidOf() below translates back, so each one keeps its own solenoid,
    // strike value and browser tone. Left out: 1, 4 and 6 (hardware fault).
    // Add them back here once they are repaired.
    solenoids: [2, 3, 5, 7, 8],
    steps: 8,            // beats in the loop (8 beats = 2 bars of 4/4)
    bpm: 100,            // playback speed in beats per minute (the grid and context-switch pages can change it in the toolbar)
  },

  /** Gaze targets and the area cursor (gaze-targets.js) */
  gaze: {
    // Dwell time: optimum found by Li et al. (2025), "Effects of Dwell Time and Area
    // on Task Performance of Gaze-Triggered Eye Control in AR-Aided Aircraft
    // Cockpits", doi 10.1080/10447318.2025.2462085. Measured with AR in a cockpit
    // (12 people), so a baseline, not proven best for this set-up.
    dwellMs: 500,             // how long you must look at a target before it activates
    // Same size as in co-design session 1, where it was seen to be slightly larger
    // than the gaze outline of the participant's own eye-control software.
    cursorRadius: 80,         // radius of the area cursor (circle around the gaze point), px
    clickRepeatMs: 400,       // 'click': a second click on the same target within this time is ignored (double click)
    minOverlap: 0.3,          // share of the cursor circle that must cover a target (0-1)
    decayFactor: 0.5,         // looking away drains dwell progress at this fraction of the fill speed
    maxDtMs: 200,             // gaps between gaze samples longer than this don't count as dwell
    blinkLookbackMs: 150,     // a blink is applied to the target you looked at this long before the eyes closed
    historyMs: 1500,          // how much gaze history is kept for that lookup
  },

  /** Range of the tempo slider (page-common.js) */
  settings: {
    bpm:    { min: 20,  max: 300,  step: 1 },   // beats per minute
  },

  /** Blink detection from the webcam (gaze-input.js) */
  blink: {
    closedRatio: 0.6,      // eyes count as closed when their openness drops below 60% of normal
    reopenRatio: 0.7,      // ...and as open again above 70% (gap avoids flickering)
    minMs: 200,            // shorter closures are natural blinks and are ignored
    maxMs: 1000,           // longer closures are resting eyes, not a command
    doubleWindowMs: 700,   // two blinks within this time form a double blink
    baselineSamples: 90,   // camera frames used to learn your normal (open) eye openness
    warmupSamples: 20,     // no blinks are detected until this many frames were seen
  },

  /** Mouse mode (gaze-input.js) */
  mouse: {
    sampleMs: 33,          // the mouse position is sent as a gaze sample this often (~30 per second, like the eye tracker)
  },

  /**
   * Blinks from a pointer-driven eye tracker (gaze-input.js, mouse mode).
   * A Tobii through MyTobii keeps the pointer where it is while the eyes are
   * closed, so "the pointer stopped, then moved again" is read as a blink.
   * Only used on pages whose activation (below) is 'blink'.
   * The numbers are starting points: tune them with the console log
   * (closures that don't count are logged at the "Verbose" level).
   */
  stillBlink: {
    enabled: true,
    closedMs: 150,         // no pointer movement for this long = eyes count as closed
    minMs: 300,            // shorter stillness is not a command (natural blink)
    maxMs: 1500,           // longer stillness is resting, not a command
    minMovePx: 0,          // pointer moves this small or smaller don't count as movement (0 = any move counts)
  },

  /** Debug output in the browser console (F12 → Console) */
  debug: {
    logBlinks: true,       // log every blink: single/double, which target, and what it did
  },

  /**
   * How gaze targets are activated (gaze-targets.js), unless the URL says otherwise:
   *   'dwell'  looking at a target for gaze.dwellMs activates it; clicks do nothing
   *   'click'  a mouse click (e.g. from the eye tracker's own software) activates
   *            the target it lands on at once; looking alone does nothing
   *   'blink'  dwell arms the target, a blink activates it (used in session 1)
   * Set it per link: grid.html?activation=click
   */
  activation: 'dwell',

  /** Context-switch page (context-switch.js, cs-app.js) */
  contextSwitch: {
    // Which key is played when the gaze crosses the bridge:
    //   'arrive'  the key the gaze lands on in the other keyboard
    //   'leave'   the key last looked at in the keyboard the gaze came from
    trigger: 'arrive',
    landingMs: 0,          // gaze must stay on the landing key this long before it plays (0 = at once)
    requireBridge: true,   // a switch only counts if the gaze passed through the bridge (not e.g. coming from the buttons)
    sameSide: true,        // a dip into the bridge and back into the same keyboard also plays (false: notes must alternate sides)
    recordOnStart: true,   // record hits into the loop from the start (Rec button toggles it)
  },

  /** Quantization of live-recorded hits (cs-app.js) */
  quantize: {
    enabled: true,         // snap a hit to the nearest step (false: always the step that is playing)
  },

  /** Sound in the browser (audio.js); switched on with the "Browser sounds" button in the toolbar */
  audio: {
    metronome: true,       // tick on every beat, accented on beats 1 and 5
    hits: true,            // a short tone per tapper hit (pitch per tapper)
    volume: 0.5,           // 0-1
  },

  /**
   * Connection to the RhythmSquid over USB (serial-output.js).
   * The page keeps time and sends one hit message per tapper per beat;
   * the Arduino passes it on to the solenoid driver board.
   */
  serial: {
    baudRate: 115200,      // must match USB_HIT_BAUD in the firmware's Config.h
    // Strike value per solenoid (index 0 = solenoid 1): how long the solenoid is
    // switched on, in steps of 10 ms (5 = 50 ms). The firmware accepts 5-120.
    hitValues: [5, 5, 5, 5, 5, 5, 5, 5],
    readyDelayMs: 2000,    // opening the port restarts the Arduino; hits are dropped until this long after connecting
    autoConnect: true,     // on page load, reconnect to a port this browser was already allowed to use
  },

  /** Pursuit slider (pursuit-slider.js) */
  pursuit: {
    degPerSecond: 30,      // how fast the +/- circles travel around the dial (30 = one full turn in 12 s)
    stepsPerSecond: 6,     // how many value steps per second while following
    graceMs: 300,          // you may look off the moving circle this long before it stops
    followFactor: 0.5,     // extra tolerance: this fraction of the cursor radius counts as "on" the circle
  },
};

/** Solenoid index (0-7) on the RhythmSquid of front-end tapper index t (0, 1, ...). */
export const solenoidOf = (t) => CONFIG.sequencer.solenoids[t] - 1;

/** Activation mode: ?activation=dwell|click|blink in the URL, otherwise CONFIG.activation. */
export function activationMode() {
  const fromUrl = new URLSearchParams(location.search).get('activation');
  return ['dwell', 'click', 'blink'].includes(fromUrl) ? fromUrl : CONFIG.activation;
}

/**
 * The webcam eye tracker (WebGazer) controls are hidden in the toolbars.
 * Add ?webgazer to a page's URL to show them (e.g. grid.html?webgazer).
 */
export const SHOW_WEBGAZER = new URLSearchParams(location.search).has('webgazer');
