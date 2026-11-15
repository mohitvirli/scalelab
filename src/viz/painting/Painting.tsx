import { useEffect, useRef, useState, type ReactNode } from 'react'
import { keyLayout } from '../../components/keyLayout'
import { getScale, pitchClass, resolves, tension, type HarmonySnapshot, type ScaleTypeId } from '../../theory'
import { fitCanvas } from '../gpu'
import type { NoteBus } from '../noteBus'
import {
  bowFor, CHORD_WINDOW, colsFor, fitInside, fits, flightTime, gatherTime, joins, keyAcross, pose, Puzzle, TAB, type Piece, type Point, type Rect, type Seg,
} from './jigsaw'
import { googlePage, paintingUrl, pickPainting, rememberPainting, type Painting as PaintingInfo } from './paintings'

const SEEN_KEY = 'scalelab.paintings.seen'
/** Width of the canvas the placed pieces are kept on, in pixels. Its height follows the painting's shape. */
const MASTER_WIDTH = 1680
/** Clear wall round the painting, as a share of the shorter side of the space it hangs in. */
const MARGIN = 0.1
/** The share of the stage's height the painting hangs in; the rest, below, is for its label. */
const HANG = 0.87
/** Width of the wooden frame, as a share of the stage's shorter side. */
const FRAME = 0.03
/** Extra room round a piece's cells in its own image, in cells: enough for its tabs and its outline. */
const PAD = TAB + 0.08
/** Seconds after tension releases during which a piece placed counts as landing on the resolution. */
const RESOLVE_GLOW = 1.2
/** Seconds a piece that doesn't fit wobbles in place before it drops. */
const WOBBLE = 0.35
/** How many paintings to try before giving up (no connection). */
const TRIES = 3

/** The block one key sends up: as wide as its key. */
interface Slab {
  across: number
  /** Width as a share of the stage's width. */
  width: number
  black: boolean
  color: string
}

/** A piece on its way from the keys to its place. */
interface Flyer {
  piece: Piece
  sprite: HTMLCanvasElement
  slabs: Slab[]
  /** Where the slabs meet and the piece's place, as fractions of the stage. */
  meet: Point
  to: Point
  start: number
  /** Seconds the slabs take to come together, then seconds the piece is in the air. */
  gather: number
  time: number
  bow: number
  spin: number
  flips: number
  fit: boolean
  /** Placed as tension resolved: it lands with a brighter flash. */
  glow: boolean
}

/** A piece that didn't fit, dropping back down. */
interface Faller {
  piece: Piece
  sprite: HTMLCanvasElement
  at: Point
  start: number
  drift: number
  turn: number
}

/** The flash as a piece clicks into place. */
interface Pop {
  piece: Piece
  start: number
  glow: boolean
}

function readSeen(): number[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : []
  } catch {
    return []
  }
}

function writeSeen(seen: number[]) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen))
  } catch {
    // Storage blocked: paintings may repeat sooner.
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    // Needed to read the pixels back; Commons allows it.
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image failed to load'))
    img.src = url
  })
}

/** The part of the painting in use, shrunk to one pixel per cell, for the colour of each key's block. */
function shrink(img: HTMLImageElement, crop: Rect, cols: number, rows: number): ImageData {
  const c = document.createElement('canvas')
  c.width = cols
  c.height = rows
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, cols, rows)
  return ctx.getImageData(0, 0, cols, rows)
}

/** The pitch classes of a scale from its key ("9:minor"), or null. */
function scalePcsOf(key: string | null): readonly number[] | null {
  if (!key) return null
  const [root, type] = key.split(':')
  try {
    return getScale(Number(root), type as ScaleTypeId).pcs
  } catch {
    return null
  }
}

/** Trace an outline given in cells: `scale` pixels per cell, with cell (ox, oy) at the origin. */
function trace(ctx: CanvasRenderingContext2D, segs: Seg[], scale: number, ox: number, oy: number) {
  ctx.beginPath()
  for (const s of segs) {
    if (s[0] === 'C') ctx.bezierCurveTo((s[1] - ox) * scale, (s[2] - oy) * scale, (s[3] - ox) * scale, (s[4] - oy) * scale, (s[5] - ox) * scale, (s[6] - oy) * scale)
    else if (s[0] === 'M') ctx.moveTo((s[1] - ox) * scale, (s[2] - oy) * scale)
    else ctx.lineTo((s[1] - ox) * scale, (s[2] - oy) * scale)
  }
  ctx.closePath()
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/**
 * The gallery: a pale wall in a dim room, lit by one lamp aimed at the picture, a wooden frame with
 * mitred corners casting a shadow on it, and inside the frame the bare linen canvas the puzzle is
 * laid on, with the faintest ghost of the painting (`ghost`, a tiny blurred copy) showing through. The wall darkens away from the lamp and where it meets the floor. `box` is the painting's
 * place and `t` the frame's width, in pixels.
 */
function paintBackdrop(g: CanvasRenderingContext2D, w: number, h: number, box: Rect, t: number, wall: string, ghost: HTMLCanvasElement) {
  g.fillStyle = wall
  g.fillRect(0, 0, w, h)
  const cx = box.x + box.w / 2
  // The lamp's pool of light: warm and bright on the picture, falling off into the dim of the room.
  const cy = box.y + box.h * 0.45
  const reach = Math.max(box.w, box.h) * 0.5
  const light = g.createRadialGradient(cx, cy, reach * 0.5, cx, cy, reach + Math.hypot(w, h) * 0.42)
  light.addColorStop(0, 'rgba(255, 238, 205, 0.1)')
  light.addColorStop(0.22, 'rgba(60, 48, 36, 0.22)')
  light.addColorStop(0.6, 'rgba(26, 21, 16, 0.6)')
  light.addColorStop(1, 'rgba(12, 10, 8, 0.82)')
  g.fillStyle = light
  g.fillRect(0, 0, w, h)
  // Where the wall meets the floor, it is darker still.
  const foot = g.createLinearGradient(0, h * 0.9, 0, h)
  foot.addColorStop(0, 'rgba(0, 0, 0, 0)')
  foot.addColorStop(1, 'rgba(0, 0, 0, 0.42)')
  g.fillStyle = foot
  g.fillRect(0, h * 0.9, w, h * 0.1)

  const x0 = box.x - t
  const y0 = box.y - t
  const x1 = box.x + box.w + t
  const y1 = box.y + box.h + t
  // The frame's shadow on the wall.
  g.save()
  g.shadowColor = 'rgba(8, 5, 2, 0.7)'
  g.shadowBlur = t * 1.8
  g.shadowOffsetY = t * 0.9
  g.fillStyle = '#3a2615'
  g.fillRect(x0, y0, x1 - x0, y1 - y0)
  g.restore()

  /** One side of the frame: a mitred strip from its outer edge (a → b) to its inner one (c → d), lit by `lit`. */
  const side = (a: number[], b: number[], c: number[], d: number[], lit: number) => {
    g.save()
    g.beginPath()
    g.moveTo(a[0], a[1])
    g.lineTo(b[0], b[1])
    g.lineTo(c[0], c[1])
    g.lineTo(d[0], d[1])
    g.closePath()
    g.clip()
    // Across the moulding: a rounded outer edge, a broad face, a dark step down to the picture.
    const mx = (a[0] + b[0]) / 2
    const my = (a[1] + b[1]) / 2
    const nx = (c[0] + d[0]) / 2
    const ny = (c[1] + d[1]) / 2
    const wood = g.createLinearGradient(mx, my, nx, ny)
    wood.addColorStop(0, '#4e3219')
    wood.addColorStop(0.14, '#9c6d3d')
    wood.addColorStop(0.5, '#7d5630')
    wood.addColorStop(0.8, '#5b3c20')
    wood.addColorStop(0.9, '#2e1c0d')
    wood.addColorStop(1, '#b08a52')
    g.fillStyle = wood
    g.fillRect(x0, y0, x1 - x0, y1 - y0)
    // Grain along the length of the strip.
    const along = [b[0] - a[0], b[1] - a[1]]
    const across = [nx - mx, ny - my]
    for (let i = 0; i < 16; i++) {
      const f = (i + 0.5) / 16 + Math.sin(i * 12.9898) * 0.02
      g.strokeStyle = `rgba(${i % 3 === 0 ? '255, 220, 170' : '25, 12, 0'}, ${0.05 + (Math.sin(i * 78.233) + 1) * 0.04})`
      g.lineWidth = Math.max(1, t * 0.02)
      g.beginPath()
      for (let s = 0; s <= 24; s++) {
        const k = s / 24
        const wob = f + Math.sin(k * 9 + i * 2.1) * 0.012
        const px = a[0] + along[0] * k + across[0] * wob
        const py = a[1] + along[1] * k + across[1] * wob
        if (s === 0) g.moveTo(px, py)
        else g.lineTo(px, py)
      }
      g.stroke()
    }
    g.fillStyle = lit >= 0 ? `rgba(255, 240, 215, ${lit})` : `rgba(0, 0, 0, ${-lit})`
    g.fillRect(x0, y0, x1 - x0, y1 - y0)
    g.restore()
  }
  const ix0 = box.x
  const iy0 = box.y
  const ix1 = box.x + box.w
  const iy1 = box.y + box.h
  side([x0, y0], [x1, y0], [ix1, iy0], [ix0, iy0], 0.1)
  side([x1, y0], [x1, y1], [ix1, iy1], [ix1, iy0], -0.1)
  side([x1, y1], [x0, y1], [ix0, iy1], [ix1, iy1], -0.2)
  side([x0, y1], [x0, y0], [ix0, iy0], [ix0, iy1], 0.02)
  // The mitre joints.
  g.strokeStyle = 'rgba(20, 10, 0, 0.35)'
  g.lineWidth = Math.max(1, t * 0.025)
  g.beginPath()
  for (const [ox, oy, px, py] of [[x0, y0, ix0, iy0], [x1, y0, ix1, iy0], [x1, y1, ix1, iy1], [x0, y1, ix0, iy1]]) {
    g.moveTo(ox, oy)
    g.lineTo(px, py)
  }
  g.stroke()
  // The board the puzzle is laid on.
  g.save()
  g.beginPath()
  g.rect(box.x, box.y, box.w, box.h)
  g.clip()
  // Linen in the wall's own tone, a shade deeper, so board and wall belong to one room.
  g.fillStyle = '#d8d3c8'
  g.fillRect(box.x, box.y, box.w, box.h)
  // The ghost: only soft masses of colour, enough to sense the picture, not to know it.
  g.globalAlpha = 0.24
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.drawImage(ghost, box.x, box.y, box.w, box.h)
  g.globalAlpha = 1
  // The weave: fine threads across and down, each a little lighter or darker than the last.
  const thread = Math.max(2, Math.round(box.w / 420))
  for (let i = 0, y = box.y; y < box.y + box.h; y += thread, i++) {
    g.fillStyle = i % 2 === 0 ? `rgba(255, 248, 230, ${0.05 + (Math.sin(i * 12.9898) + 1) * 0.025})` : `rgba(70, 62, 50, ${0.04 + (Math.sin(i * 78.233) + 1) * 0.025})`
    g.fillRect(box.x, y, box.w, thread)
  }
  for (let i = 0, x = box.x; x < box.x + box.w; x += thread, i++) {
    g.fillStyle = i % 2 === 0 ? `rgba(255, 248, 230, ${0.04 + (Math.sin(i * 39.346) + 1) * 0.025})` : `rgba(70, 62, 50, ${0.03 + (Math.sin(i * 11.135) + 1) * 0.025})`
    g.fillRect(x, box.y, thread, box.h)
  }
  g.restore()
}

/**
 * A well-known painting as a jigsaw puzzle that your playing puts together, piece by piece, in a
 * wooden frame on a gallery wall above the keyboard. Each key struck sends up a block its own width, in a colour from the painting. A
 * single note becomes a one-cell piece; notes struck together as a chord draw together and join
 * into one bigger piece, while a clash stays as separate small ones. Pieces tumble up from the keys
 * with a shadow under them, faster for harder hits, and click into place against the pieces already
 * there. A piece from outside the scale doesn't fit and drops back. When the last piece is in, the
 * painter's name and the title appear on a label below the frame; clicking it opens the work on
 * Google Arts & Culture.
 */
export function Painting({ bus, low, high, turn = 0, onKeyColors, children }: {
  bus: NoteBus
  /** Lowest and highest keys of the keyboard below, so blocks leave from the right key. */
  low: number
  high: number
  turn?: number
  /** Told the painting colour each struck key sent up, so the keyboard can light in it. */
  onKeyColors?: (colors: ReadonlyMap<number, string>) => void
  children?: ReactNode
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const captionRef = useRef<HTMLAnchorElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'offline'>('loading')
  const [info, setInfo] = useState<PaintingInfo | null>(null)
  const [done, setDone] = useState(false)
  const colorsOut = useRef(onKeyColors)
  useEffect(() => {
    colorsOut.current = onKeyColors
  })

  useEffect(() => {
    const canvas = canvasRef.current
    const screen = canvas?.getContext('2d')
    if (!canvas || !screen) return
    let cancelled = false
    let raf = 0
    const cleanups: (() => void)[] = []
    setStatus('loading')
    setDone(false)

    const fetchOne = async (): Promise<{ painting: PaintingInfo; img: HTMLImageElement } | null> => {
      let seen = readSeen()
      for (let i = 0; i < TRIES; i++) {
        const painting = pickPainting(seen)
        try {
          const img = await loadImage(paintingUrl(painting))
          writeSeen(rememberPainting(readSeen(), painting.id))
          return { painting, img }
        } catch {
          // Skip it for this round and try another.
          seen = rememberPainting(seen, painting.id)
        }
      }
      return null
    }

    void fetchOne().then((got) => {
      if (cancelled) return
      if (!got) {
        setStatus('offline')
        return
      }
      const { img } = got
      // The puzzle's cells are square, so its shape is a touch off the painting's: trim the painting to it.
      const shape = img.naturalWidth / img.naturalHeight
      const puzzle = new Puzzle(shape, Math.random, colsFor(shape))
      const aspect = puzzle.cols / puzzle.rows
      const crop = fitInside(aspect, img.naturalWidth, img.naturalHeight, 0)
      const colors = shrink(img, crop, puzzle.cols, puzzle.rows)
      // A copy a few pixels across: scaled back up it is the painting as a blur.
      const ghost = document.createElement('canvas')
      ghost.width = 26
      ghost.height = Math.max(2, Math.round(26 / aspect))
      const tiny = ghost.getContext('2d')!
      tiny.imageSmoothingQuality = 'high'
      tiny.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, ghost.width, ghost.height)
      setInfo(got.painting)
      setStatus('ready')

      // Placed pieces are kept here at full detail; the screen shows it scaled into the frame.
      const master = document.createElement('canvas')
      master.width = MASTER_WIDTH
      master.height = Math.round((MASTER_WIDTH / puzzle.cols) * puzzle.rows)
      const placed = master.getContext('2d')!
      const cell = MASTER_WIDTH / puzzle.cols

      const keys = new Map(keyLayout(low, high).map((k) => [k.midi, k]))
      const keyColors = new Map<number, string>()
      let struck: { note: number; velocity: number; time: number }[] = []
      cleanups.push(bus.onNoteOn(({ note, velocity, time }) => {
        struck.push({ note, velocity, time })
      }))
      let flyers: Flyer[] = []
      let fallers: Faller[] = []
      let pops: Pop[] = []

      /** A piece cut out of the painting, with its jigsaw outline drawn on, ready to be moved about. */
      const cutOut = (piece: Piece): HTMLCanvasElement => {
        const c = document.createElement('canvas')
        c.width = Math.ceil((piece.w + PAD * 2) * cell)
        c.height = Math.ceil((piece.h + PAD * 2) * cell)
        const ctx = c.getContext('2d')!
        const outline = puzzle.outline(piece)
        const ox = piece.col - PAD
        const oy = piece.row - PAD
        ctx.save()
        trace(ctx, outline, cell, ox, oy)
        ctx.clip()
        const sx = crop.w / puzzle.cols
        const sy = crop.h / puzzle.rows
        ctx.drawImage(img, crop.x + ox * sx, crop.y + oy * sy, (piece.w + PAD * 2) * sx, (piece.h + PAD * 2) * sy, 0, 0, c.width, c.height)
        ctx.restore()
        // The cut line: a dark seam with a faint light edge, as on a real puzzle.
        trace(ctx, outline, cell, ox, oy)
        ctx.lineJoin = 'round'
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)'
        ctx.lineWidth = 1.6
        ctx.stroke()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
        ctx.lineWidth = 0.6
        ctx.stroke()
        return c
      }

      const colorOfCell = (col: number, row: number) => {
        const i = (Math.min(puzzle.rows - 1, row) * puzzle.cols + Math.min(puzzle.cols - 1, col)) * 4
        return `rgb(${colors.data[i]},${colors.data[i + 1]},${colors.data[i + 2]})`
      }

      let scaleKey: string | null = null
      let scalePcs: readonly number[] | null = null
      let lastHarmony = -1
      let before: HarmonySnapshot | null = null
      let resolvedAt = -Infinity
      // The painting's box on the stage and its frame's width, in canvas pixels.
      let frameBox: Rect = { x: 0, y: 0, w: 1, h: 1 }
      let frameT = 0
      let stageW = 1
      let stageH = 1
      // The wall, the frame and the empty board inside it: drawn once per size, then copied each frame.
      const backdrop = document.createElement('canvas')

      const hang = (dpr: number) => {
        frameBox = fitInside(aspect, stageW, stageH * HANG, MARGIN)
        frameT = Math.min(stageW, stageH) * FRAME
        backdrop.width = stageW
        backdrop.height = stageH
        paintBackdrop(backdrop.getContext('2d')!, stageW, stageH, frameBox, frameT, getComputedStyle(canvas).getPropertyValue('--wall').trim() || '#e9e6df', ghost)
        const label = captionRef.current
        if (label) label.style.top = `${(frameBox.y + frameBox.h + frameT) / dpr + 9}px`
      }

      /** Send the keys of one note or one chord up as blocks that become a single piece. */
      const send = (notes: { note: number; velocity: number }[], now: number) => {
        const sorted = [...notes].sort((a, b) => a.note - b.note)
        const acrosses = sorted.map((n) => keyAcross(n.note, keys))
        const centre = acrosses.reduce((s, a) => s + a, 0) / acrosses.length
        // The keyboard is wider than the painting: its whole range is spread over the painting's width.
        const piece = puzzle.claim(centre, sorted.length)
        if (!piece) return
        const slabs = sorted.map((n, i) => {
          const key = keys.get(n.note)
          // Each key takes the colour of one cell of the piece.
          const color = colorOfCell(piece.col + (i % piece.w), piece.row + (Math.floor(i / piece.w) % piece.h))
          keyColors.set(n.note, color)
          return { across: acrosses[i], width: key?.width ?? 1 / 36, black: key?.black ?? false, color }
        })
        colorsOut.current?.(new Map(keyColors))
        const velocity = sorted.reduce((s, n) => s + n.velocity, 0) / sorted.length
        const place = puzzle.place(piece)
        const meet = { x: centre, y: 0.95 }
        const to = {
          x: (frameBox.x + (place.x + place.w / 2) * frameBox.w) / stageW,
          y: (frameBox.y + (place.y + place.h / 2) * frameBox.h) / stageH,
        }
        const fit = fits(sorted.map((n) => pitchClass(n.note)), scalePcs)
        flyers.push({
          piece, sprite: cutOut(piece), slabs, meet, to, start: now,
          gather: gatherTime(velocity), time: flightTime(meet, to, velocity, stageW / stageH),
          bow: bowFor(bus.harmony.tension), spin: (Math.random() - 0.5) * 2.6, flips: 1,
          fit, glow: fit && (now - resolvedAt) / 1000 < RESOLVE_GLOW,
        })
      }

      /** Draw a piece's image centred at a point on the stage, turned, tumbled and lifted off the table. */
      const drawPiece = (
        sprite: HTMLCanvasElement, x: number, y: number, size: number, spin: number, flip: number, lift: number, alpha: number, dpr: number,
      ) => {
        const k = (frameBox.w / MASTER_WIDTH) * size
        screen.save()
        screen.globalAlpha = alpha * (flip < 0 ? 0.8 : 1)
        // The shadow falls further and softer the higher the piece is.
        screen.shadowColor = `rgba(0, 0, 0, ${0.55 - lift * 0.2})`
        screen.shadowBlur = (3 + lift * 26) * dpr
        screen.shadowOffsetX = lift * 9 * dpr
        screen.shadowOffsetY = (2 + lift * 24) * dpr
        screen.translate(x, y)
        screen.rotate(spin)
        // Edge-on it would vanish; keep a sliver so it reads as a thin piece turning.
        screen.scale((flip < 0 ? -1 : 1) * Math.max(0.07, Math.abs(flip)) * k, k)
        screen.drawImage(sprite, -sprite.width / 2, -sprite.height / 2)
        screen.restore()
      }

      let shown = ''
      let dirty = true
      let finished = false
      const frame = () => {
        raf = requestAnimationFrame(frame)
        const now = performance.now()
        const { dpr } = fitCanvas(canvas)
        const key = `${canvas.width}x${canvas.height}`
        if (key !== shown) {
          shown = key
          dirty = true
          stageW = canvas.width
          stageH = canvas.height
          hang(dpr)
        }

        const hm = bus.harmony
        if (hm.scaleKey !== scaleKey) {
          scaleKey = hm.scaleKey
          scalePcs = scalePcsOf(scaleKey)
        }
        // A chord that releases the tension of the one before: pieces placed now land with a flash.
        if (hm.id !== lastHarmony) {
          lastHarmony = hm.id
          if (hm.rootPc !== null) {
            const snap = { rootPc: hm.rootPc, pcs: hm.pcs, tension: hm.tension }
            if (before && resolves(before, snap)) resolvedAt = now
            before = snap
          }
        }

        // Notes struck together are gathered for a moment, then go up as one piece or as separate ones.
        while (struck.length > 0 && now - struck[0].time >= CHORD_WINDOW) {
          const first = struck[0].time
          const group = struck.filter((s) => s.time - first <= CHORD_WINDOW)
          struck = struck.filter((s) => s.time - first > CHORD_WINDOW)
          const pcs = [...new Set(group.map((s) => pitchClass(s.note)))]
          const lowest = group.reduce((a, b) => (b.note < a.note ? b : a))
          if (joins(group.length, tension(pitchClass(lowest.note), pcs))) send(group, now)
          else for (const s of group) send([s], now)
        }

        if (dirty || flyers.length > 0 || fallers.length > 0 || pops.length > 0) {
          dirty = false
          const per = frameBox.w / puzzle.cols
          screen.globalAlpha = 1
          screen.clearRect(0, 0, stageW, stageH)
          screen.drawImage(backdrop, 0, 0)
          screen.drawImage(master, frameBox.x, frameBox.y, frameBox.w, frameBox.h)
          // The frame stands proud of the picture and shades its top and left edges.
          const depth = frameT * 0.5
          const shade = (x0: number, y0: number, x1: number, y1: number, w: number, h: number) => {
            const g = screen.createLinearGradient(x0, y0, x1, y1)
            g.addColorStop(0, 'rgba(0, 0, 0, 0.38)')
            g.addColorStop(1, 'rgba(0, 0, 0, 0)')
            screen.fillStyle = g
            screen.fillRect(frameBox.x, frameBox.y, w, h)
          }
          shade(0, frameBox.y, 0, frameBox.y + depth * 1.6, frameBox.w, depth * 1.6)
          shade(frameBox.x, 0, frameBox.x + depth * 0.6, 0, depth * 0.6, frameBox.h)

          // Pieces that have just clicked in flash briefly.
          pops = pops.filter((p) => (now - p.start) / 1000 < (p.glow ? 0.7 : 0.35))
          for (const p of pops) {
            const age = (now - p.start) / 1000 / (p.glow ? 0.7 : 0.35)
            screen.save()
            screen.translate(frameBox.x, frameBox.y)
            trace(screen, puzzle.outline(p.piece), per, 0, 0)
            // Only a breath of light: enough to see where the piece went in.
            screen.fillStyle = p.glow ? `rgba(255, 244, 214, ${0.26 * (1 - age)})` : `rgba(255, 255, 255, ${0.09 * (1 - age)})`
            screen.fill()
            screen.restore()
          }

          const flying: Flyer[] = []
          for (const f of flyers) {
            const t = (now - f.start) / 1000
            if (t < f.gather) {
              // The keys' blocks rise and draw together.
              const k = 1 - (1 - t / f.gather) ** 2
              const total = f.slabs.reduce((s, b) => s + b.width, 0)
              let run = f.meet.x - total / 2
              for (const b of f.slabs) {
                const side = run + b.width / 2
                run += b.width
                const x = (b.across + (side - b.across) * k) * stageW
                const y = (1.04 + (f.meet.y - 1.04) * k) * stageH
                const w = b.width * stageW * 0.92
                const h = w * (b.black ? 2.1 : 1.3)
                screen.save()
                screen.shadowColor = 'rgba(0, 0, 0, 0.45)'
                screen.shadowBlur = 8 * dpr
                screen.shadowOffsetY = 5 * dpr
                screen.fillStyle = b.color
                roundRect(screen, x - w / 2, y - h / 2, w, h, Math.min(w, h) * 0.18)
                screen.fill()
                screen.restore()
              }
              flying.push(f)
              continue
            }
            const u = (t - f.gather) / f.time
            if (u < 1) {
              const p = pose(f.meet, f.to, u, f.bow, f.spin, f.flips)
              drawPiece(f.sprite, p.x * stageW, p.y * stageH, p.scale, p.spin, p.flip, p.lift, 1, dpr)
              flying.push(f)
            } else if (f.fit) {
              placed.drawImage(f.sprite, (f.piece.col - PAD) * cell, (f.piece.row - PAD) * cell)
              pops.push({ piece: f.piece, start: now, glow: f.glow })
              // Show it in place this frame; the next frame draws it from the placed pieces.
              drawPiece(f.sprite, f.to.x * stageW, f.to.y * stageH, 1, 0, 1, 0, 1, dpr)
              dirty = true
            } else {
              puzzle.release(f.piece)
              fallers.push({ piece: f.piece, sprite: f.sprite, at: f.to, start: now, drift: (Math.random() - 0.5) * 0.12, turn: (Math.random() - 0.5) * 5 })
            }
          }
          flyers = flying

          // A piece that doesn't fit shakes where it was tried, then drops off the table.
          fallers = fallers.filter((f) => (now - f.start) / 1000 < WOBBLE + 1.4)
          for (const f of fallers) {
            const t = (now - f.start) / 1000
            if (t < WOBBLE) {
              drawPiece(f.sprite, f.at.x * stageW, f.at.y * stageH, 1.04, Math.sin(t * 46) * 0.1, 1, 0.12, 1, dpr)
            } else {
              const d = t - WOBBLE
              const y = f.at.y + 1.1 * d * d
              drawPiece(f.sprite, (f.at.x + f.drift * d) * stageW, y * stageH, 1 + d * 0.25, f.turn * d, 1, Math.min(1, 0.15 + d), Math.max(0, 1 - d / 1.2), dpr)
            }
          }
          if (fallers.length === 0 && flyers.length === 0 && pops.length === 0) dirty = true
        }

        if (!finished && puzzle.left === 0 && flyers.length === 0) {
          finished = true
          setDone(true)
        }
      }
      raf = requestAnimationFrame(frame)
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      for (const c of cleanups) c()
      colorsOut.current?.(new Map())
    }
  }, [bus, low, high, turn])

  return (
    <div className="viz">
      <canvas ref={canvasRef} className="viz__canvas" aria-hidden />
      {info && status === 'ready' && (
        <a
          ref={captionRef} className={`painting__caption ${done ? 'is-on' : ''}`} aria-hidden={!done} tabIndex={done ? 0 : -1}
          href={googlePage(info)} target="_blank" rel="noreferrer" title="See it on Google Arts & Culture"
        >
          <strong>{info.artist}</strong>
          <span><em>{info.title}</em>{info.year !== null && `, ${info.year}`}</span>
        </a>
      )}
      {(children || status === 'offline') && (
        <div className="viz__overlay">
          {children ?? (
            <div className="empty">
              <h2>Couldn't fetch a painting</h2>
              <p>Paintings come from Wikimedia Commons, so this needs an internet connection. Press Reset to try again.</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
