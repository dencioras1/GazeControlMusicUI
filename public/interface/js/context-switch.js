/**
 * context-switch.js — note selection by "context switching".
 *
 * Paradigm (Morimoto et al., "Eyejam: A Gaze-Controlled Musical Interface",
 * IHC '15, as summarised by Davanzo et al., AM '23): the screen holds two
 * identical keyboards side by side, separated by an empty space called the
 * bridge. A note is played by moving the gaze ACROSS the bridge to the other
 * keyboard. Looking around within one keyboard never plays anything, so there
 * is no dwell time and no blink: the switch itself is the selection. Gaze
 * alternates left - right - left ..., and never has to pass over other keys.
 *
 * Which key is played (CONFIG.contextSwitch.trigger):
 *   'arrive'  the key the gaze lands on in the other keyboard (default)
 *   'leave'   the key last looked at in the keyboard the gaze came from
 * Both fire at the moment the gaze arrives in the other keyboard. The sources
 * read so far do not say which of the two Eyejam uses, hence the option.
 *
 * CONFIG.contextSwitch.landingMs: the gaze must stay in the new keyboard (and,
 * for 'arrive', on the same key) this long before the note fires. 0 = on the
 * first gaze sample. The reported hit time is the moment of arrival, so the
 * delay does not distort the timing measurement, only the feedback.
 *
 * CONFIG.contextSwitch.requireBridge (default true): a switch only counts when
 * the gaze actually passed through the bridge. Entering a keyboard from
 * elsewhere (e.g. coming back from the buttons below) plays nothing, even if it
 * is the other keyboard; the next crossing does.
 *
 * CONFIG.contextSwitch.sameSide (default true): a dip into the bridge and back
 * into the SAME keyboard also plays, so either side can be played at any time.
 * With false, notes must alternate left - right - left (original Eyejam).
 *
 * Gaze outside the keyboards and the bridge (e.g. on the buttons) is ignored
 * and does not reset anything.
 */
export class ContextSwitch {
  /**
   * @param keyboards [leftEl, rightEl]   the two keyboard containers
   * @param keys      [[leftKeyEls], [rightKeyEls]]  same order on both sides
   * @param bridge    the bridge element between them
   * @param cfg       CONFIG.contextSwitch
   * @param onSelect  ({ key, side, time, fromSide }) => void
   */
  constructor({ keyboards, keys, bridge, cfg, onSelect }) {
    this.keyboards = keyboards;
    this.bridge = bridge;
    this.keys = keys;
    this.cfg = cfg;
    this.onSelect = onSelect;
    this.enabled = true;
    this.rects = { boards: [], keys: [[], []], bridge: null };
    const measure = () => this.measure();
    for (const el of [...keyboards, bridge]) new ResizeObserver(measure).observe(el);
    window.addEventListener('resize', measure);
    this.measure();
    this.reset();
  }

  /** Cache the keyboards' and keys' positions (called on resize). */
  measure() {
    this.rects.boards = this.keyboards.map((el) => el.getBoundingClientRect());
    this.rects.keys = this.keys.map((side) => side.map((el) => el.getBoundingClientRect()));
    this.rects.bridge = this.bridge.getBoundingClientRect();
  }

  reset() {
    this.side = null;          // keyboard the gaze is in now (0, 1) or null (bridge / elsewhere)
    this.homeSide = null;      // keyboard the gaze was last in (played from / looked around in)
    this.lastKey = [null, null];  // per side: key last looked at
    this.landing = null;       // { side, key, since } while waiting for landingMs
    this.crossed = false;      // gaze passed through the bridge since it was last in homeSide
  }

  /** May entering the other keyboard count as a switch? */
  get allowed() { return !this.cfg.requireBridge || this.crossed; }

  /** Is entering `side` a switch? The other keyboard always; the same one only after a bridge dip (sameSide). */
  isSwitch(side) { return side !== this.homeSide || (this.cfg.sameSide && this.crossed); }

  /** Which keyboard (0 = left, 1 = right) is at (x, y), or null. */
  sideAt(x, y) {
    const i = this.rects.boards.findIndex((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    return i < 0 ? null : i;
  }

  /** Which key of keyboard `side` is at (x, y), or null (e.g. a gap between keys). */
  keyAt(side, x, y) {
    const i = this.rects.keys[side].findIndex((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    return i < 0 ? null : i;
  }

  /** Process one gaze sample (page pixels, time from performance.now()). */
  handleGaze(x, y, now) {
    if (!this.enabled) return;
    const side = this.sideAt(x, y);
    const key = side === null ? null : this.keyAt(side, x, y);
    this.side = side;
    if (side === null) {
      const b = this.rects.bridge;
      if (b && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) this.crossed = true;
      this.landing = null;
      return;
    }

    if (this.cfg.trigger === 'leave') this.handleLeave(side, key, now);
    else this.handleArrive(side, key, now);
  }

  /** 'arrive': play the key landed on, once per switch. */
  handleArrive(side, key, now) {
    if (!this.isSwitch(side)) { this.crossed = false; this.landing = null; return; }
    if (!this.allowed) {
      // Arrived without crossing the bridge (e.g. from the buttons): play
      // nothing, but this keyboard is now the one to cross from.
      this.homeSide = side;
      this.landing = null;
      return;
    }
    if (key === null) { this.landing = null; return; }
    if (!this.landing || this.landing.side !== side || this.landing.key !== key) {
      this.landing = { side, key, since: now };
    }
    if (now - this.landing.since >= this.cfg.landingMs) {
      const fromSide = this.homeSide;
      this.homeSide = side;
      this.crossed = false;
      const time = this.landing.since;
      this.landing = null;
      this.onSelect({ key, side, time, fromSide });
    }
  }

  /** 'leave': on a switch, play the key last looked at in the keyboard left behind. */
  handleLeave(side, key, now) {
    if (!this.isSwitch(side) || this.homeSide === null || !this.allowed) {
      if (side !== this.homeSide) this.lastKey = [null, null];   // arrived without crossing: start over here
      this.homeSide = side;
      this.crossed = false;
      this.landing = null;
      if (key !== null) this.lastKey[side] = key;
      return;
    }
    if (!this.landing || this.landing.side !== side) this.landing = { side, key, since: now };
    if (now - this.landing.since < this.cfg.landingMs) return;

    const fromSide = this.homeSide;
    const played = this.lastKey[fromSide];
    const time = this.landing.since;
    this.homeSide = side;
    this.crossed = false;
    this.landing = null;
    this.lastKey = [null, null];
    if (key !== null) this.lastKey[side] = key;
    if (played !== null) this.onSelect({ key: played, side: fromSide, time, fromSide });
  }
}
