/**
 * Monophonic pitch detection with the McLeod Pitch Method (normalized square difference function).
 * It copes with piano tones, whose fundamental is often weaker than the 2nd harmonic, better than
 * picking the biggest FFT bin, and needs no dependency.
 */

export interface Pitch {
  /** Detected fundamental in Hz, or 0 when nothing periodic was found. */
  hz: number
  /** 0..1: how periodic the frame is. Above ~0.9 is a clear tone. */
  clarity: number
}

export interface PitchOptions {
  minHz?: number
  maxHz?: number
  /** Accept the first NSDF peak within this fraction of the highest one (MPM's k). */
  k?: number
}

const NONE: Pitch = { hz: 0, clarity: 0 }

/** Root mean square of a frame: its loudness. */
export function rms(buf: Float32Array): number {
  let s = 0
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]
  return Math.sqrt(s / buf.length)
}

/** Nearest MIDI note to a frequency (A4 = 440 Hz = 69). */
export function hzToMidi(hz: number): number {
  return Math.round(69 + 12 * Math.log2(hz / 440))
}

export function detectPitch(
  buf: Float32Array,
  sampleRate: number,
  { minHz = 50, maxHz = 4200, k = 0.9 }: PitchOptions = {},
): Pitch {
  const n = buf.length
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz))
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / minHz))
  if (maxLag <= minLag + 2) return NONE

  // NSDF over lags 0..maxLag+1. Lags below minLag are still computed so the zero-crossing walk
  // starts from the lag-0 peak; they're cheap compared with the long ones.
  const nsdf = new Float32Array(maxLag + 2)
  for (let tau = 0; tau < nsdf.length; tau++) {
    let acf = 0
    let m = 0
    for (let j = 0; j < n - tau; j++) {
      const a = buf[j]
      const b = buf[j + tau]
      acf += a * b
      m += a * a + b * b
    }
    nsdf[tau] = m > 0 ? (2 * acf) / m : 0
  }
  if (nsdf[0] === 0) return NONE

  // Key maxima: the highest point of each positive lobe after the first negative-going crossing.
  const peaks: number[] = []
  let tau = 0
  while (tau < nsdf.length - 1 && nsdf[tau] > 0) tau++ // leave the lag-0 lobe
  while (tau < nsdf.length - 1) {
    while (tau < nsdf.length - 1 && nsdf[tau] <= 0) tau++
    let best = -1
    while (tau < nsdf.length - 1 && nsdf[tau] > 0) {
      if (tau >= minLag && tau <= maxLag && (best < 0 || nsdf[tau] > nsdf[best])) best = tau
      tau++
    }
    if (best > 0) peaks.push(best)
  }
  if (peaks.length === 0) return NONE

  const highest = Math.max(...peaks.map((p) => nsdf[p]))
  const chosen = peaks.find((p) => nsdf[p] >= k * highest)!

  // Parabolic interpolation around the chosen lag for sub-sample accuracy.
  const y0 = nsdf[chosen - 1]
  const y1 = nsdf[chosen]
  const y2 = nsdf[chosen + 1]
  const denom = y0 - 2 * y1 + y2
  const shift = denom !== 0 ? (0.5 * (y0 - y2)) / denom : 0
  const lag = chosen + shift
  const clarity = Math.min(1, y1 - 0.25 * (y0 - y2) * shift)
  return { hz: sampleRate / lag, clarity }
}
