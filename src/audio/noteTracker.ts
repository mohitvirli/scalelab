/**
 * Turns a stream of per-frame pitch readings into note-on / note-off events, the way a MIDI
 * keyboard would send them. One note sounds at a time (monophonic).
 *
 * - A note only starts after it has been the reading for `stableFrames` frames in a row, so the
 *   noisy attack and passing octave errors don't flash wrong notes.
 * - It ends when the sound fades under the off gate (an acoustic piano rings, so this is like a
 *   pedal that lifts by itself), or when a different note takes over.
 * - Striking the same note again is caught as a jump in loudness after it had decayed.
 * - The gate follows the room: while nothing is sounding, a slow average of the level is the noise
 *   floor, and a note has to rise well above it.
 */

export interface Frame {
  /** MIDI note read from this frame, or null if it wasn't a clear tone. */
  note: number | null
  rms: number
}

export type TrackerEvent =
  | { type: 'on'; note: number; velocity: number }
  | { type: 'off'; note: number }

export interface TrackerOptions {
  stableFrames?: number
  /** Frames under the off gate before the note is released. */
  releaseFrames?: number
  /** Lowest the on gate goes, whatever the noise floor. */
  minGate?: number
  /** On gate = noise floor × this. */
  gateRatio?: number
  /** Loudness rise (over the quietest point since the note began) that counts as a re-strike. */
  restrikeRatio?: number
  low?: number
  high?: number
}

export class NoteTracker {
  private current: number | null = null
  private candidate: number | null = null
  private count = 0
  private quiet = 0
  private trough = Infinity
  private floor: number
  private readonly o: Required<TrackerOptions>

  constructor(options: TrackerOptions = {}) {
    this.o = {
      stableFrames: 3, releaseFrames: 4, minGate: 0.008, gateRatio: 4, restrikeRatio: 2.5,
      low: 21, high: 108, ...options,
    }
    this.floor = this.o.minGate / this.o.gateRatio
  }

  /** Current note-on threshold. */
  get gate(): number {
    return Math.max(this.o.minGate, this.floor * this.o.gateRatio)
  }

  get note(): number | null {
    return this.current
  }

  update({ note, rms }: Frame): TrackerEvent[] {
    const events: TrackerEvent[] = []
    const on = this.gate
    const off = on * 0.5
    const valid = note !== null && note >= this.o.low && note <= this.o.high && rms >= on ? note : null

    if (this.current === null && rms < on) this.floor = this.floor * 0.98 + rms * 0.02

    // Release when the sound has faded.
    if (this.current !== null) {
      this.quiet = rms < off ? this.quiet + 1 : 0
      if (this.quiet >= this.o.releaseFrames) {
        events.push({ type: 'off', note: this.current })
        this.current = null
        this.candidate = null
        this.count = 0
        return events
      }
    }

    if (valid === null) {
      this.candidate = null
      this.count = 0
      if (this.current !== null) this.trough = Math.min(this.trough, rms)
      return events
    }

    if (valid === this.current) {
      this.candidate = null
      this.count = 0
      if (rms > this.trough * this.o.restrikeRatio && this.trough < Infinity) {
        events.push({ type: 'off', note: valid }, { type: 'on', note: valid, velocity: velocityFor(rms) })
        this.trough = rms
      } else {
        this.trough = Math.min(this.trough, rms)
      }
      return events
    }

    if (valid === this.candidate) this.count++
    else {
      this.candidate = valid
      this.count = 1
    }
    if (this.count >= this.o.stableFrames) {
      if (this.current !== null) events.push({ type: 'off', note: this.current })
      events.push({ type: 'on', note: valid, velocity: velocityFor(rms) })
      this.current = valid
      this.candidate = null
      this.count = 0
      this.quiet = 0
      this.trough = rms
    }
    return events
  }

  /** Release whatever is sounding (mic switched off). */
  reset(): TrackerEvent[] {
    const events: TrackerEvent[] = this.current === null ? [] : [{ type: 'off', note: this.current }]
    this.current = null
    this.candidate = null
    this.count = 0
    this.quiet = 0
    this.trough = Infinity
    return events
  }
}

/** Loudness to MIDI velocity. Square-root curve: a soft touch at the mic still reads as a soft note. */
export function velocityFor(rms: number): number {
  return Math.max(1, Math.min(127, Math.round(Math.sqrt(Math.min(1, rms / 0.3)) * 127)))
}
