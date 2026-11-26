import type { MidiStatus } from '../midi/useMidiInput'
import type { MicStatus } from '../audio/useMicInput'

interface MidiEmptyStateProps {
  status: MidiStatus
  error: string | null
  onRetry: () => void
  /** Offer the microphone as the input instead. */
  mic?: { status: MicStatus; error: string | null; start: () => void }
}

/** "Or play an acoustic piano": listen through the microphone instead of MIDI. */
function MicOffer({ mic }: { mic: MidiEmptyStateProps['mic'] }) {
  if (!mic || mic.status === 'unsupported') return null
  return (
    <>
      <p className="empty__sub">
        {mic.status === 'denied'
          ? <>Microphone access was blocked. Allow it in the site settings, then try again.{mic.error && <span className="empty__error"> ({mic.error})</span>}</>
          : 'Or play an acoustic piano: Scalelab can listen through the microphone, one note at a time.'}
      </p>
      <button type="button" className="btn" onClick={mic.start} disabled={mic.status === 'starting'}>
        {mic.status === 'starting' ? 'Starting…' : 'Listen with microphone'}
      </button>
    </>
  )
}

/** Shown in the chord area when there's no usable MIDI input. */
export function MidiEmptyState({ status, error, onRetry, mic }: MidiEmptyStateProps) {
  if (status === 'requesting') {
    return (
      <div className="empty">
        <h2>Waiting for MIDI permission…</h2>
        <p>Chrome asks once whether this page may use your MIDI devices. Choose <strong>Allow</strong>.</p>
      </div>
    )
  }

  if (status === 'unsupported') {
    return (
      <div className="empty">
        <h2>This browser has no Web MIDI</h2>
        <p>Open Scalelab in Chrome or Edge. Safari doesn't support Web MIDI.</p>
        <MicOffer mic={mic} />
      </div>
    )
  }

  return (
    <div className="empty">
      <h2>{status === 'denied' ? 'MIDI access was blocked' : 'No MIDI device found'}</h2>
      {status === 'denied' ? (
        <p>
          Chrome needs MIDI permission. Click the icon left of the address bar → <strong>Site settings</strong> →
          set <strong>MIDI devices</strong> to Allow, then retry.
          {error && <span className="empty__error"> ({error})</span>}
        </p>
      ) : (
        <p>
          Plug in your KeyLab over USB; it appears here automatically. On Windows, if Ableton already has the
          port open, see the loopMIDI note in the README.
        </p>
      )}
      <p className="empty__sub">You can still click keys below to find scales.</p>
      {status === 'denied' && (
        <button type="button" className="btn" onClick={onRetry}>Retry</button>
      )}
      <MicOffer mic={mic} />
    </div>
  )
}
