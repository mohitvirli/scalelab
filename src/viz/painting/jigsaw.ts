/**
 * Painting visualization model: the painting is a jigsaw puzzle that playing puts together. A note
 * places a one-cell piece, a chord a bigger one. Pure functions and classes, shared by the component
 * and the tests.
 *
 * The puzzle is a grid of cells whose shared edges each carry a tab on one side and a socket on the
 * other, so any block of cells is a jigsaw piece that locks with its neighbours. Positions on the
 * painting are fractions (0–1 across and down) unless stated.
 */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

/** A jigsaw piece: a block of cells, by its top-left cell and its size in cells. */
export interface Piece {
  col: number
  row: number
  w: number
  h: number
}

/** One step of a piece's outline, in cell units: move, line or cubic curve. */
export type Seg = ['M' | 'L', number, number] | ['C', number, number, number, number, number, number]

/** Cells across the puzzle on a wide screen. */
export const COLS = 22
/** How far a tab sticks out of its edge, in cells. */
export const TAB = 0.25
/** Notes struck within this many milliseconds of each other are one chord. */
export const CHORD_WINDOW = 60

/**
 * The piece shapes (cells wide × high) to try for a number of notes struck together, best first:
 * one note is one cell, two notes two cells, three or four a 2 × 2 block, five or more a 3 × 2 one.
 * Smaller shapes follow as fallbacks for when the puzzle has no room left for the big one.
 */
export function shapesFor(notes: number): [number, number][] {
  const one: [number, number][] = [[1, 1]]
  const two: [number, number][] = [[2, 1], [1, 2], ...one]
  const four: [number, number][] = [[2, 2], ...two]
  if (notes <= 1) return one
  if (notes === 2) return two
  if (notes <= 4) return four
  return [[3, 2], [2, 3], ...four]
}

/**
 * Do notes struck together join into one piece? They do when they make a chord rather than a clash:
 * `tension` is how dissonant they are together, 0 to 1.
 */
export function joins(notes: number, tension: number): boolean {
  return notes >= 2 && tension < 0.6
}

/**
 * Does a piece fit? A note outside the scale doesn't, and a chord doesn't when most of its notes are
 * outside it. With no scale worked out yet, everything fits.
 */
export function fits(pcs: readonly number[], scalePcs: readonly number[] | null): boolean {
  if (!scalePcs || pcs.length === 0) return true
  const inside = pcs.filter((pc) => scalePcs.includes(((pc % 12) + 12) % 12)).length
  return inside * 2 >= pcs.length && inside > 0
}

/**
 * Where a note's key sits across the keyboard, 0 to 1, given each key's left edge and width. Notes
 * off either end of the keyboard leave from its nearest edge.
 */
export function keyAcross(note: number, keys: ReadonlyMap<number, { left: number; width: number }>): number {
  const k = keys.get(note)
  if (k) return k.left + k.width / 2
  let low = Infinity
  for (const midi of keys.keys()) low = Math.min(low, midi)
  return note < low ? 0 : 1
}

/**
 * The largest box of shape `aspect` that fits inside a view with `margin` (a share of the view's
 * shorter side) left clear all round, centred. In the view's own units.
 */
export function fitInside(aspect: number, viewW: number, viewH: number, margin: number): Rect {
  const pad = Math.min(viewW, viewH) * margin
  const availW = Math.max(1, viewW - pad * 2)
  const availH = Math.max(1, viewH - pad * 2)
  const w = Math.min(availW, availH * aspect)
  const h = w / aspect
  return { x: (viewW - w) / 2, y: (viewH - h) / 2, w, h }
}

/**
 * Cells across the puzzle for a painting of shape `aspect` (width over height): `COLS` for a wide
 * one, fewer for a narrow one so the pieces stay a comfortable size and the puzzle a fair length.
 */
export function colsFor(aspect: number): number {
  return Math.max(10, Math.min(COLS, Math.round(COLS * Math.sqrt(aspect / 1.6))))
}

/** One edge with a tab, from (0, 0) to (1, 0), bulging towards +y. Cubic curves: [c1, c2, end] pairs. */
const TAB_CURVES: [number, number][][] = [
  [[0.42, 0], [0.3, TAB], [0.5, TAB]],
  [[0.7, TAB], [0.58, 0], [0.65, 0]],
]
const TAB_START = 0.35

export class Puzzle {
  readonly cols: number
  readonly rows: number
  /** Tabs on the edges between rows: +1 points down, −1 up, 0 for the puzzle's flat outer edge. */
  private readonly across: Int8Array
  /** Tabs on the edges between columns: +1 points right, −1 left, 0 for the outer edge. */
  private readonly down: Int8Array
  private readonly taken: Uint8Array
  private free: number

  constructor(aspect: number, rand: () => number = Math.random, cols = COLS) {
    this.cols = cols
    this.rows = Math.max(1, Math.round(cols / aspect))
    this.across = new Int8Array((this.rows + 1) * cols)
    this.down = new Int8Array(this.rows * (cols + 1))
    for (let r = 1; r < this.rows; r++) for (let c = 0; c < cols; c++) this.across[r * cols + c] = rand() < 0.5 ? 1 : -1
    for (let r = 0; r < this.rows; r++) for (let c = 1; c < cols; c++) this.down[r * (cols + 1) + c] = rand() < 0.5 ? 1 : -1
    this.taken = new Uint8Array(cols * this.rows)
    this.free = cols * this.rows
  }

  /** Cells not yet placed or on their way. */
  get left(): number {
    return this.free
  }

  /** Where a piece belongs on the painting (its cells, without the tabs). */
  place(p: Piece): Rect {
    return { x: p.col / this.cols, y: p.row / this.rows, w: p.w / this.cols, h: p.h / this.rows }
  }

  private isFree(col: number, row: number, w: number, h: number): boolean {
    if (col < 0 || row < 0 || col + w > this.cols || row + h > this.rows) return false
    for (let r = row; r < row + h; r++) for (let c = col; c < col + w; c++) if (this.taken[r * this.cols + c]) return false
    return true
  }

  /** Does a block sit against a cell that is already taken? */
  private touches(col: number, row: number, w: number, h: number): boolean {
    const at = (c: number, r: number) => c >= 0 && r >= 0 && c < this.cols && r < this.rows && this.taken[r * this.cols + c] === 1
    for (let c = col; c < col + w; c++) if (at(c, row - 1) || at(c, row + h)) return true
    for (let r = row; r < row + h; r++) if (at(col - 1, r) || at(col + w, r)) return true
    return false
  }

  /**
   * How easy a block is to place, as on a real puzzle: 0 for a corner, 1 for the rest of the edge
   * (one flat side), 2 for the inside.
   */
  private rank(col: number, row: number, w: number, h: number): number {
    const side = col === 0 || col + w === this.cols
    const end = row === 0 || row + h === this.rows
    return side && end ? 0 : side || end ? 1 : 2
  }

  private mark(p: Piece, value: 0 | 1) {
    for (let r = p.row; r < p.row + p.h; r++) for (let c = p.col; c < p.col + p.w; c++) this.taken[r * this.cols + c] = value
    this.free += value ? -p.w * p.h : p.w * p.h
  }

  /**
   * The next piece for `notes` struck together at `across` (0–1 over the painting's width), marked as
   * taken. It is as big as the chord allows and the puzzle still has room for. The puzzle is solved
   * the way people solve one, easy pieces first: the four corners, then the rest of the edge, then
   * the inside, working inwards from pieces already placed. Within that order a piece sits as near
   * above its notes as it can. Null once the puzzle is complete.
   */
  claim(across: number, notes: number, rand: () => number = Math.random): Piece | null {
    for (const [w, h] of shapesFor(notes)) {
      let best: Piece | null = null
      let bestScore = Infinity
      for (let row = 0; row + h <= this.rows; row++) {
        for (let col = 0; col + w <= this.cols; col++) {
          if (!this.isFree(col, row, w, h)) continue
          const off = Math.abs((col + w / 2) / this.cols - across)
          const rank = this.rank(col, row, w, h)
          // An inside piece needs a neighbour to go against; an edge piece has its flat side to go by.
          const loose = this.touches(col, row, w, h) ? 0 : rank === 2 ? 0.6 : 0.12
          // Among equally near, joined spots, the lower one wins; a little chance keeps it from looking mechanical.
          const score = rank * 10 + off + loose + ((this.rows - row - h) / this.rows) * 0.05 + rand() * 0.02
          if (score < bestScore) {
            bestScore = score
            best = { col, row, w, h }
          }
        }
      }
      if (best) {
        this.mark(best, 1)
        return best
      }
    }
    return null
  }

  /** Give a piece's cells back: it didn't fit. */
  release(p: Piece) {
    this.mark(p, 0)
  }

  /**
   * A piece's outline as a closed path, clockwise from its top-left corner, in cell units on the
   * puzzle's grid. Each cell-length of edge is flat on the puzzle's outer edge, and otherwise has a
   * tab sticking out or a socket cut in, matching the piece on the other side.
   */
  outline(p: Piece): Seg[] {
    const segs: Seg[] = [['M', p.col, p.row]]
    /** One cell of edge from (x, y) along (dx, dy), with a tab `bump` cells towards the outside (0 for flat). */
    const edge = (x: number, y: number, dx: number, dy: number, bump: number) => {
      if (bump !== 0) {
        // The outside is to the left of a clockwise walk: (dy, −dx).
        const at = (t: number, n: number): [number, number] => [x + dx * t + dy * n * bump, y + dy * t - dx * n * bump]
        segs.push(['L', ...at(TAB_START, 0)])
        for (const [c1, c2, end] of TAB_CURVES) segs.push(['C', ...at(c1[0], c1[1]), ...at(c2[0], c2[1]), ...at(end[0], end[1])])
      }
      segs.push(['L', x + dx, y + dy])
    }
    const { col, row, w, h } = p
    for (let i = 0; i < w; i++) edge(col + i, row, 1, 0, -this.across[row * this.cols + col + i])
    for (let j = 0; j < h; j++) edge(col + w, row + j, 0, 1, this.down[(row + j) * (this.cols + 1) + col + w])
    for (let i = w - 1; i >= 0; i--) edge(col + i + 1, row + h, -1, 0, this.across[(row + h) * this.cols + col + i])
    for (let j = h - 1; j >= 0; j--) edge(col, row + j + 1, 0, -1, -this.down[(row + j) * (this.cols + 1) + col])
    return segs
  }
}

/** Piece speed in view-heights per second for the hardest hit (MIDI velocity 127). */
const SPEED_HARD = 2.4
/** The softest touch still moves its piece: velocities below this count as this. */
const VELOCITY_FLOOR = 8

/**
 * How fast a note's piece travels, in view-heights per second: in exact proportion to the MIDI
 * velocity it was struck at (0–127), so a note played half as hard moves half as fast.
 */
export function speedFor(velocity: number): number {
  return (SPEED_HARD * Math.min(127, Math.max(VELOCITY_FLOOR, velocity))) / 127
}

/**
 * How long a piece takes to reach its place, in seconds: the distance over the speed its note was
 * struck at, so the same touch always moves a piece at the same speed, near or far. Points are
 * fractions of the view; `aspect` is the view's width over its height.
 */
export function flightTime(from: Point, to: Point, velocity: number, aspect: number): number {
  const far = Math.hypot((to.x - from.x) * aspect, to.y - from.y)
  return Math.max(0.05, far / speedFor(velocity))
}

/** Seconds a key's block takes to rise and meet the others before the piece sets off: brisk for a hard hit. */
export function gatherTime(velocity: number): number {
  return Math.min(0.5, Math.max(0.05, 0.11 / speedFor(velocity)))
}

/** How a piece is held at one moment of its flight. */
export interface Pose {
  x: number
  y: number
  /** Size relative to its size in place. */
  scale: number
  /** Turn in its own plane, in radians. */
  spin: number
  /** Width multiplier from tumbling end over end, 1 (flat) through 0 (edge-on) to −1 (showing its back). */
  flip: number
  /** Height above the table, 0 (lying on it) to 1: sets how far away and how soft its shadow is. */
  lift: number
}

/**
 * Where and how a piece is `t` of the way (0–1) through its flight. It moves at a steady pace, on
 * an arc bowing sideways by `bow`; it rises towards the viewer in the middle of the
 * flight, tumbling `flips` times and turning from `spin` radians, and arrives flat, square and in place.
 */
export function pose(from: Point, to: Point, t: number, bow: number, spin: number, flips: number): Pose {
  const c = Math.min(1, Math.max(0, t))
  const e = c
  const dx = to.x - from.x
  const dy = to.y - from.y
  const hx = from.x + dx / 2 - dy * bow
  const hy = from.y + dy / 2 + dx * bow
  const u = 1 - e
  const lift = Math.sin(Math.PI * e) * 0.85 + u * 0.15
  return {
    x: u * u * from.x + 2 * u * e * hx + e * e * to.x,
    y: u * u * from.y + 2 * u * e * hy + e * e * to.y,
    scale: (0.5 + 0.5 * e) * (1 + 0.4 * lift),
    spin: spin * u,
    flip: Math.cos(2 * Math.PI * flips * u),
    lift: c >= 1 ? 0 : lift,
  }
}

/** How far a flight bows: gently when the harmony is calm, in wide swings when it is tense. */
export function bowFor(tension: number, rand: () => number = Math.random): number {
  const t = Math.min(1, Math.max(0, tension))
  return (rand() * 2 - 1) * (0.1 + t * 0.5)
}
