import { useCallback, useEffect, useRef, useState } from 'react'
import { NoteTracker } from './noteTracker'
import { detectPitch, hzToMidi, rms } from './pitch'

export type MicStatus = 'off' | 'starting' | 'on' | 'denied' | 'unsupported'

export interface UseMicInputOptions {
  /** Kept in refs, so they may change every render. */
  onNoteOn: (note: number, velocity: number) => void
  onNoteOff: (note: number) => void
  /** Notes outside this range are ignored (they're usually octave errors or noise). */
  low?: number
  high?: number
}

const SUPPORTED = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
/** 2048 samples is ~43 ms at 48 kHz: long enough for the low C of a 61-key board, short enough to feel live. */
const FRAME = 2048

/**
 * Listens to an acoustic piano (or any single-note instrument) through the microphone and reports
 * what it hears as note-on / note-off, like a MIDI keyboard. Monophonic: one note at a time.
 */
export function useMicInput({ onNoteOn, onNoteOff, low = 21, high = 108 }: UseMicInputOptions) {
  const [status, setStatus] = useState<MicStatus>(SUPPORTED ? 'off' : 'unsupported')
  const [error, setError] = useState<string | null>(null)
  const cbs = useRef({ onNoteOn, onNoteOff })
  const range = useRef({ low, high })
  useEffect(() => {
    cbs.current = { onNoteOn, onNoteOff }
    range.current = { low, high }
  })
  const stopRef = useRef<(() => void) | null>(null)

  const stop = useCallback(() => {
    stopRef.current?.()
    stopRef.current = null
    setStatus((s) => (s === 'unsupported' ? s : 'off'))
  }, [])

  const start = useCallback(async () => {
    if (!SUPPORTED || stopRef.current) return
    setStatus('starting')
    setError(null)
    let stream: MediaStream
    try {
      // Voice processing (echo cancellation, noise suppression, auto gain) mangles music: turn it off.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
    } catch (e) {
      setStatus('denied')
      setError(e instanceof Error ? e.message : String(e))
      return
    }

    const ctx = new AudioContext()
    const source = ctx.createMediaStreamSource(stream)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = FRAME
    source.connect(analyser)
    const buf = new Float32Array(FRAME)
    const tracker = new NoteTracker({ low: range.current.low, high: range.current.high })
    const emit = (events: ReturnType<NoteTracker['update']>) => {
      for (const e of events) {
        if (e.type === 'on') cbs.current.onNoteOn(e.note, e.velocity)
        else cbs.current.onNoteOff(e.note)
      }
    }

    let raf = 0
    const tick = () => {
      analyser.getFloatTimeDomainData(buf)
      const level = rms(buf)
      // Skip the expensive pitch search when it's too quiet to start or hold a note.
      let note: number | null = null
      if (level >= tracker.gate * 0.5) {
        const p = detectPitch(buf, ctx.sampleRate)
        if (p.clarity >= 0.88) note = hzToMidi(p.hz)
      }
      emit(tracker.update({ note, rms: level }))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    // The mic was unplugged or permission revoked mid-session.
    const ended = () => stop()
    stream.getTracks().forEach((t) => t.addEventListener('ended', ended))

    stopRef.current = () => {
      cancelAnimationFrame(raf)
      emit(tracker.reset())
      stream.getTracks().forEach((t) => {
        t.removeEventListener('ended', ended)
        t.stop()
      })
      source.disconnect()
      void ctx.close()
    }
    setStatus('on')
  }, [stop])

  useEffect(() => () => stopRef.current?.(), [])

  const toggle = useCallback(() => {
    if (stopRef.current) stop()
    else void start()
  }, [start, stop])

  return { status, error, start, stop, toggle, supported: SUPPORTED }
}
