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
    tappers: 8,          // number of solenoids / tappers on the RhythmSquid
    steps: 8,            // beats in the loop (8 beats = 2 bars of 4/4)
    bpm: 100,            // playback speed in beats per minute (the grid and context-switch pages can change it in the toolbar)
    // Tapper numbers (1-8) with a hardware fault. Shown as out of order (hatched,
    // number struck through) on every page; they can still be programmed and played.
    // Empty the list once they are repaired.
    outOfOrder: [1, 4, 6],
  },

  /** Gaze targets and the area cursor (gaze-targets.js) */
  gaze: {
    defaultDwellMs: 800,      // how long you must look at a target before it activates ('dwell') or a blink counts ('blink')
    defaultCursorRadius: 80,  // radius of the area cursor (circle around the gaze point), px
    minOverlap: 0.3,          // share of the cursor circle that must cover a target (0-1)
    decayFactor: 0.5,         // looking away drains dwell progress at this fraction of the fill speed
    maxDtMs: 200,             // gaps between gaze samples longer than this don't count as dwell
    blinkLookbackMs: 150,     // a blink is applied to the target you looked at this long before the eyes closed
    historyMs: 1500,          // how much gaze history is kept for that lookup
  },

  /** Ranges of the pursuit sliders (app.js, page-common.js) */
  settings: {
    dwell:  { min: 200, max: 2000, step: 1 },   // ms
    cursor: { min: 20,  max: 250,  step: 1 },   // px
    bpm:    { min: 20,  max: 300,  step: 1 },   // beats per minute (pie interface; same range as the BPM box in the toolbars)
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
   * How gaze targets are activated, per page (app.js, grid-app.js, cs-app.js;
   * gaze-targets.js):
   *   'dwell'  as soon as the dwell time is complete, no blink needed
   *   'blink'  dwell arms the target, a blink activates it
   * The pie and grid pages can also be switched with the URL, which overrides
   * this: interface.html?activation=dwell, grid.html?activation=blink
   */
  activation: {
    pie: 'blink',
    grid: 'dwell',
    contextSwitch: 'dwell',
  },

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

  /** Sound in the browser (audio.js); switched on with the "sound" checkbox in the toolbar */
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
    // Strike value per tapper (index 0 = tapper 1): how long the solenoid is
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

/** True if tapper index t (0-7) is listed in CONFIG.sequencer.outOfOrder. */
export function isOutOfOrder(t) {
  return (CONFIG.sequencer.outOfOrder ?? []).includes(t + 1);
}

/** Tooltip text for an out-of-order tapper. */
export const outOfOrderTitle = (t) => `Tapper ${t + 1} is out of order (hardware fault): notes can still be set, but it will not tap`;

/**
 * Activation mode of a page ('pie', 'grid' or 'contextSwitch'):
 * ?activation=dwell|blink in the URL, otherwise CONFIG.activation[page].
 */
export function activationFor(page) {
  const fromUrl = new URLSearchParams(location.search).get('activation');
  return fromUrl === 'dwell' || fromUrl === 'blink' ? fromUrl : CONFIG.activation[page];
}

/**
 * The webcam eye tracker (WebGazer) controls are hidden in the toolbars.
 * Add ?webgazer to a page's URL to show them (e.g. grid.html?webgazer).
 */
export const SHOW_WEBGAZER = new URLSearchParams(location.search).has('webgazer');
