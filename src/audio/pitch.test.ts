import { describe, expect, it } from 'vitest'
import { detectPitch, hzToMidi, rms } from './pitch'
import { NoteTracker, velocityFor } from './noteTracker'

const SR = 48000
const N = 2048

/** A tone with the given harmonic amplitudes (index 0 = fundamental). */
function tone(hz: number, harmonics: number[] = [1], amp = 0.5): Float32Array {
  const buf = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    let s = 0
    harmonics.forEach((a, h) => (s += a * Math.sin((2 * Math.PI * hz * (h + 1) * i) / SR)))
    buf[i] = amp * s
  }
  return buf
}

describe('detectPitch', () => {
  it('finds a pure tone', () => {
    const p = detectPitch(tone(440), SR)
    expect(p.hz).toBeCloseTo(440, 0)
    expect(p.clarity).toBeGreaterThan(0.95)
  })

  it.each([65.41, 130.81, 261.63, 523.25, 1046.5, 2093])('finds %f Hz across the keyboard', (hz) => {
    expect(hzToMidi(detectPitch(tone(hz, [1, 0.5, 0.3]), SR).hz)).toBe(hzToMidi(hz))
  })

  it('reads the fundamental when the 2nd harmonic is louder (piano bass)', () => {
    const p = detectPitch(tone(110, [0.4, 1, 0.6, 0.3]), SR)
    expect(hzToMidi(p.hz)).toBe(45)
  })

  it('reports nothing for silence and low clarity for noise', () => {
    expect(detectPitch(new Float32Array(N), SR).clarity).toBe(0)
    let seed = 1
    const noise = Float32Array.from({ length: N }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5)
    expect(detectPitch(noise, SR).clarity).toBeLessThan(0.6)
  })

  it('measures loudness', () => {
    expect(rms(tone(440, [1], 1))).toBeCloseTo(Math.SQRT1_2, 2)
  })
})

describe('NoteTracker', () => {
  const feed = (t: NoteTracker, frames: [number | null, number][]) => frames.flatMap(([note, r]) => t.update({ note, rms: r }))

  it('waits for a stable reading before note-on', () => {
    const t = new NoteTracker()
    expect(feed(t, [[60, 0.1], [60, 0.1]])).toEqual([])
    expect(feed(t, [[60, 0.1]])).toEqual([{ type: 'on', note: 60, velocity: velocityFor(0.1) }])
  })

  it('ignores a one-frame glitch', () => {
    const t = new NoteTracker()
    feed(t, [[60, 0.1], [60, 0.1], [60, 0.1]])
    expect(feed(t, [[72, 0.1], [60, 0.1], [60, 0.1]])).toEqual([])
    expect(t.note).toBe(60)
  })

  it('moves to a new note, releasing the old one', () => {
    const t = new NoteTracker()
    feed(t, [[60, 0.1], [60, 0.1], [60, 0.1]])
    expect(feed(t, [[62, 0.1], [62, 0.1], [62, 0.1]])).toEqual([
      { type: 'off', note: 60 },
      { type: 'on', note: 62, velocity: velocityFor(0.1) },
    ])
  })

  it('releases when the sound fades', () => {
    const t = new NoteTracker()
    feed(t, [[60, 0.1], [60, 0.1], [60, 0.1]])
    const quiet = Array.from({ length: 4 }, (): [null, number] => [null, 0.001])
    expect(feed(t, quiet)).toEqual([{ type: 'off', note: 60 }])
    expect(t.note).toBeNull()
  })

  it('catches a re-strike of the same note', () => {
    const t = new NoteTracker()
    feed(t, [[60, 0.2], [60, 0.2], [60, 0.2], [60, 0.05], [60, 0.04]])
    expect(feed(t, [[60, 0.2]])).toEqual([
      { type: 'off', note: 60 },
      { type: 'on', note: 60, velocity: velocityFor(0.2) },
    ])
  })

  it('stays quiet under the gate', () => {
    const t = new NoteTracker()
    expect(feed(t, [[60, 0.001], [60, 0.001], [60, 0.001]])).toEqual([])
  })
})
