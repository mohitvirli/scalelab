import { describe, expect, it } from 'vitest'
import { bowFor, colsFor, fitInside, fits, flightTime, gatherTime, joins, keyAcross, pose, Puzzle, shapesFor, speedFor, TAB, type Piece, type Seg } from './jigsaw'

const ends = (segs: Seg[]) => segs.map((s) => [s[s.length - 2], s[s.length - 1]] as [number, number])
const allPoints = (segs: Seg[]) => segs.flatMap((s) => {
  const out: [number, number][] = []
  for (let i = 1; i < s.length; i += 2) out.push([s[i] as number, s[i + 1] as number])
  return out
})

describe('shapesFor', () => {
  it('gives a note one cell and bigger chords bigger pieces', () => {
    const area = (n: number) => shapesFor(n)[0][0] * shapesFor(n)[0][1]
    expect(area(1)).toBe(1)
    expect(area(2)).toBe(2)
    expect(area(3)).toBe(4)
    expect(area(4)).toBe(4)
    expect(area(6)).toBe(6)
  })

  it('always falls back to a single cell last', () => {
    for (const n of [1, 2, 3, 5, 8]) expect(shapesFor(n).at(-1)).toEqual([1, 1])
  })
})

describe('joins', () => {
  it('joins a chord, not a single note or a clash', () => {
    expect(joins(3, 0)).toBe(true)
    expect(joins(2, 0.3)).toBe(true)
    expect(joins(1, 0)).toBe(false)
    expect(joins(3, 0.9)).toBe(false)
  })
})

describe('fits', () => {
  const cMajor = [0, 2, 4, 5, 7, 9, 11]

  it('fits notes in the scale and not ones outside it', () => {
    expect(fits([4], cMajor)).toBe(true)
    expect(fits([1], cMajor)).toBe(false)
    expect(fits([13], cMajor)).toBe(false)
  })

  it('fits a chord when at least half its notes are in the scale', () => {
    expect(fits([0, 4, 7], cMajor)).toBe(true)
    expect(fits([0, 4, 6], cMajor)).toBe(true)
    expect(fits([1, 3, 7], cMajor)).toBe(false)
  })

  it('fits everything until a scale is worked out', () => {
    expect(fits([1, 3, 6], null)).toBe(true)
  })
})

describe('keyAcross', () => {
  const keys = new Map([[60, { left: 0, width: 0.5 }], [61, { left: 0.4, width: 0.2 }], [62, { left: 0.5, width: 0.5 }]])

  it('is the middle of the note\'s key', () => {
    expect(keyAcross(60, keys)).toBe(0.25)
    expect(keyAcross(61, keys)).toBe(0.5)
  })

  it('uses the nearest edge for notes off the keyboard', () => {
    expect(keyAcross(20, keys)).toBe(0)
    expect(keyAcross(100, keys)).toBe(1)
  })
})

describe('fitInside', () => {
  it('leaves the margin clear and keeps the shape, centred', () => {
    const r = fitInside(2, 1000, 1000, 0.1)
    expect(r.w).toBeCloseTo(800)
    expect(r.h).toBeCloseTo(400)
    expect(r.x).toBeCloseTo(100)
    expect(r.y).toBeCloseTo(300)
  })

  it('is limited by height in a wide view', () => {
    const r = fitInside(1.5, 2000, 500, 0.1)
    expect(r.h).toBeCloseTo(400)
    expect(r.w).toBeCloseTo(600)
    expect(r.x).toBeCloseTo(700)
  })
})

describe('colsFor', () => {
  it('uses fewer cells across on a narrow screen', () => {
    expect(colsFor(1.78)).toBe(22)
    expect(colsFor(2.4)).toBe(22)
    expect(colsFor(0.5)).toBeLessThan(14)
    expect(colsFor(0.1)).toBe(10)
  })
})

describe('Puzzle', () => {
  it('has square-ish cells for the painting\'s shape', () => {
    const p = new Puzzle(1.4, Math.random, 28)
    expect(p.rows).toBe(20)
    expect(p.left).toBe(560)
  })

  const onBorder = (p: Puzzle, q: Piece) => q.col === 0 || q.row === 0 || q.col + q.w === p.cols || q.row + q.h === p.rows

  it('starts with the four corners', () => {
    const p = new Puzzle(1.5, Math.random, 24)
    const got = [0, 1, 2, 3].map(() => p.claim(Math.random(), 1)!)
    const corners = new Set(got.map((q) => `${q.col},${q.row}`))
    expect(corners).toEqual(new Set(['0,0', '23,0', `0,${p.rows - 1}`, `23,${p.rows - 1}`]))
  })

  it('takes the corner nearest the note first, the lower one', () => {
    const p = new Puzzle(1.5, Math.random, 24)
    expect(p.claim(0.9, 1)).toEqual({ col: 23, row: p.rows - 1, w: 1, h: 1 })
  })

  it('finishes the edge before starting on the inside', () => {
    const p = new Puzzle(1.5, Math.random, 12)
    const edgeCells = 2 * p.cols + 2 * p.rows - 4
    for (let i = 0; i < edgeCells; i++) expect(onBorder(p, p.claim(Math.random(), 1)!)).toBe(true)
    expect(onBorder(p, p.claim(Math.random(), 1)!)).toBe(false)
  })

  it('puts an edge piece as near above its note as it can', () => {
    const p = new Puzzle(1.5, Math.random, 24)
    for (let i = 0; i < 4; i++) p.claim(Math.random(), 1)
    const piece = p.claim(0.4, 1)!
    expect(piece.row).toBe(p.rows - 1)
    expect(Math.abs((piece.col + 0.5) / 24 - 0.4)).toBeLessThan(0.15)
  })

  it('works inwards, each inside piece against one already placed', () => {
    const p = new Puzzle(1.5, Math.random, 24)
    const placed: Piece[] = []
    for (let i = 0; i < 200 && p.left > 0; i++) {
      const piece = p.claim(Math.random(), 1 + (i % 4))!
      const against = placed.some((q) =>
        piece.col < q.col + q.w + 1 && q.col < piece.col + piece.w + 1 && piece.row < q.row + q.h + 1 && q.row < piece.row + piece.h + 1)
      expect(onBorder(p, piece) || against).toBe(true)
      placed.push(piece)
    }
  })

  it('gives chords bigger pieces than notes', () => {
    const p = new Puzzle(1.5, Math.random, 24)
    expect(p.claim(0.5, 1)).toMatchObject({ w: 1, h: 1 })
    const chord = p.claim(0.5, 3)!
    expect(chord.w * chord.h).toBe(4)
    const big = p.claim(0.5, 6)!
    expect(big.w * big.h).toBe(6)
  })

  it('covers every cell exactly once and then is complete', () => {
    const p = new Puzzle(1.5, Math.random, 12)
    const count = new Uint8Array(p.cols * p.rows)
    for (let i = 0; i < 1000 && p.left > 0; i++) {
      const piece = p.claim(Math.random(), 1 + (i % 6))!
      for (let r = piece.row; r < piece.row + piece.h; r++) for (let c = piece.col; c < piece.col + piece.w; c++) count[r * p.cols + c]++
    }
    expect([...count].every((n) => n === 1)).toBe(true)
    expect(p.left).toBe(0)
    expect(p.claim(0.5, 1)).toBeNull()
  })

  it('falls back to a smaller piece when the chord\'s shape no longer fits', () => {
    const p = new Puzzle(1, Math.random, 3)
    // Fill all but one cell with single pieces.
    for (let i = 0; i < 8; i++) p.claim(Math.random(), 1)
    expect(p.claim(0.5, 4)).toMatchObject({ w: 1, h: 1 })
  })

  it('takes a piece that didn\'t fit back', () => {
    const p = new Puzzle(1.5, Math.random, 12)
    const piece = p.claim(0.5, 4)!
    expect(p.left).toBe(12 * 8 - 4)
    p.release(piece)
    expect(p.left).toBe(12 * 8)
    expect(p.claim(0.5, 4)).toMatchObject({ w: 2, h: 2, row: piece.row })
  })

  it('puts each piece where it belongs', () => {
    const p = new Puzzle(2, Math.random, 20)
    expect(p.place({ col: 10, row: 5, w: 2, h: 1 })).toEqual({ x: 0.5, y: 0.5, w: 0.1, h: 0.1 })
  })
})

describe('Puzzle.outline', () => {
  const puzzle = new Puzzle(1.5, Math.random, 12)

  it('is a closed path round the piece\'s corners', () => {
    const piece = { col: 3, row: 2, w: 2, h: 2 }
    const segs = puzzle.outline(piece)
    expect(segs[0]).toEqual(['M', 3, 2])
    expect(ends(segs).at(-1)).toEqual([3, 2])
    const corners = ends(segs).map((p) => p.join(','))
    for (const c of ['5,2', '5,4', '3,4']) expect(corners).toContain(c)
  })

  it('stays within a tab\'s reach of the piece', () => {
    for (const [x, y] of allPoints(puzzle.outline({ col: 3, row: 2, w: 2, h: 2 }))) {
      expect(x).toBeGreaterThanOrEqual(3 - TAB - 1e-9)
      expect(x).toBeLessThanOrEqual(5 + TAB + 1e-9)
      expect(y).toBeGreaterThanOrEqual(2 - TAB - 1e-9)
      expect(y).toBeLessThanOrEqual(4 + TAB + 1e-9)
    }
  })

  it('is flat along the puzzle\'s outer edge', () => {
    const whole = { col: 0, row: 0, w: puzzle.cols, h: puzzle.rows }
    for (const [x, y] of allPoints(puzzle.outline(whole))) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(puzzle.cols)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(y).toBeLessThanOrEqual(puzzle.rows)
    }
    expect(puzzle.outline(whole)).toHaveLength(1 + 2 * puzzle.cols + 2 * puzzle.rows)
  })

  it('has a tab or a socket on every inside edge', () => {
    // A cell in the middle: four edges, each a line, two curves and a line.
    expect(puzzle.outline({ col: 5, row: 4, w: 1, h: 1 })).toHaveLength(1 + 4 * 4)
  })

  it('locks with its neighbours: where one has a tab the other has the matching socket', () => {
    const reach = (segs: Seg[], pick: (p: [number, number]) => number) => allPoints(segs).map(pick)
    for (let col = 2; col < 8; col++) {
      const left = puzzle.outline({ col, row: 4, w: 1, h: 1 })
      const right = puzzle.outline({ col: col + 1, row: 4, w: 1, h: 1 })
      // Along their shared edge both outlines go the same distance to the same side.
      const leftOut = Math.max(...reach(left, (p) => p[0])) - (col + 1)
      const rightIn = (col + 1) - Math.min(...reach(right, (p) => p[0]))
      expect(Math.abs(leftOut - rightIn) === TAB || (leftOut === TAB) !== (rightIn === TAB)).toBe(true)
      expect(leftOut === TAB || rightIn === TAB).toBe(true)
      expect(leftOut === TAB && rightIn === TAB).toBe(false)
    }
    for (let row = 2; row < 6; row++) {
      const top = puzzle.outline({ col: 5, row, w: 1, h: 1 })
      const bottom = puzzle.outline({ col: 5, row: row + 1, w: 1, h: 1 })
      const topOut = Math.max(...reach(top, (p) => p[1])) - (row + 1)
      const bottomIn = (row + 1) - Math.min(...reach(bottom, (p) => p[1]))
      expect(topOut === TAB || bottomIn === TAB).toBe(true)
      expect(topOut === TAB && bottomIn === TAB).toBe(false)
    }
  })

  it('a joined piece has no tabs inside it: its outline is its neighbours\' outer edges', () => {
    const a = allPoints(puzzle.outline({ col: 4, row: 3, w: 2, h: 1 })).map((p) => p.join(','))
    // Nothing on the line between its two cells except the corners where that line meets the outline.
    expect(a.filter((p) => p.startsWith('5,') && p !== '5,3' && p !== '5,4')).toEqual([])
  })
})

describe('speedFor', () => {
  it('is in exact proportion to the velocity played', () => {
    expect(speedFor(120) / speedFor(60)).toBeCloseTo(2)
    expect(speedFor(127) / speedFor(40)).toBeCloseTo(127 / 40)
    for (let v = 9; v <= 127; v++) expect(speedFor(v) - speedFor(v - 1)).toBeCloseTo(speedFor(127) / 127)
  })

  it('still moves for the softest touch', () => {
    expect(speedFor(0)).toBeGreaterThan(0)
    expect(speedFor(0)).toBe(speedFor(8))
  })
})

describe('flightTime', () => {
  const from = { x: 0.5, y: 1 }
  const to = { x: 0.5, y: 0.2 }

  it('a harder hit gets there sooner', () => {
    expect(flightTime(from, to, 120, 1.6)).toBeLessThan(flightTime(from, to, 30, 1.6) / 2)
  })

  it('moves at the note\'s speed whatever the distance', () => {
    const near = flightTime(from, { x: 0.5, y: 0.7 }, 80, 1.6)
    const far = flightTime(from, { x: 0.5, y: 0.1 }, 80, 1.6)
    expect(0.3 / near).toBeCloseTo(speedFor(80))
    expect(0.9 / far).toBeCloseTo(speedFor(80))
  })

  it('is never instant and always arrives', () => {
    expect(flightTime(from, { x: 0.5, y: 0.99 }, 127, 1.6)).toBeGreaterThan(0)
    expect(Number.isFinite(flightTime({ x: 0, y: 1 }, { x: 1, y: 0 }, 0, 2))).toBe(true)
  })
})

describe('gatherTime', () => {
  it('is shorter for a harder hit', () => {
    expect(gatherTime(110)).toBeLessThan(gatherTime(40) / 2)
    expect(gatherTime(0)).toBeLessThanOrEqual(0.5)
  })
})

describe('pose', () => {
  const from = { x: 0.2, y: 1 }
  const to = { x: 0.7, y: 0.3 }

  it('arrives in place, full size, square, face up and flat on the table', () => {
    const p = pose(from, to, 1, 0.3, 2, 2)
    expect(p.x).toBeCloseTo(to.x)
    expect(p.y).toBeCloseTo(to.y)
    expect(p.scale).toBeCloseTo(1)
    expect(p.spin).toBeCloseTo(0)
    expect(p.flip).toBeCloseTo(1)
    expect(p.lift).toBe(0)
  })

  it('starts at the keys, small and turned', () => {
    const p = pose(from, to, 0, 0.3, 2, 1)
    expect(p.x).toBeCloseTo(from.x)
    expect(p.y).toBeCloseTo(from.y)
    expect(p.scale).toBeLessThan(0.7)
    expect(p.spin).toBeCloseTo(2)
  })

  it('rises off the table in mid-flight and comes nearer', () => {
    const mid = pose(from, to, 0.25, 0, 0, 1)
    expect(mid.lift).toBeGreaterThan(0.5)
    expect(pose(from, to, 0.9, 0, 0, 1).scale).toBeGreaterThan(1)
  })

  it('tumbles through edge-on and its back on the way', () => {
    const flips = Array.from({ length: 50 }, (_, i) => pose(from, to, i / 50, 0, 0, 1).flip)
    expect(Math.min(...flips)).toBeLessThan(-0.8)
    expect(flips.some((f) => Math.abs(f) < 0.2)).toBe(true)
  })

  it('does not tumble when asked not to', () => {
    for (const t of [0, 0.3, 0.7, 1]) expect(pose(from, to, t, 0, 0, 0).flip).toBeCloseTo(1)
  })
})

describe('bowFor', () => {
  it('bows either way, wider under tension', () => {
    expect(bowFor(0, () => 1)).toBeGreaterThan(0)
    expect(bowFor(0, () => 0)).toBeLessThan(0)
    expect(bowFor(1, () => 1)).toBeGreaterThan(bowFor(0, () => 1) * 3)
  })
})
