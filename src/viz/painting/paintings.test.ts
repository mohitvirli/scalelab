import { describe, expect, it } from 'vitest'
import { caption, googlePage, PAINTINGS, paintingUrl, pickPainting, rememberPainting, type Painting } from './paintings'

const some: Painting[] = [0, 1, 2, 3].map((id) => ({ id, title: `T${id}`, artist: 'A', year: 1800 + id, file: `a/ab/F${id}.jpg`, google: null }))

describe('catalogue', () => {
  it('has plenty of paintings, each listed once', () => {
    expect(PAINTINGS.length).toBeGreaterThan(100)
    expect(new Set(PAINTINGS.map((p) => p.file)).size).toBe(PAINTINGS.length)
  })

  it('has the painters asked for', () => {
    const artists = new Set(PAINTINGS.map((p) => p.artist))
    for (const a of ['Claude Monet', 'Vincent van Gogh', 'Edgar Degas', 'Rembrandt']) expect(artists.has(a)).toBe(true)
  })

  it('every entry is a JPEG at a Commons hash path with a title and painter', () => {
    for (const p of PAINTINGS) {
      expect(p.file).toMatch(/^[0-9a-f]\/[0-9a-f]{2}\/.+\.jpe?g$/i)
      expect(p.title.length).toBeGreaterThan(0)
      expect(p.artist.length).toBeGreaterThan(0)
    }
  })
})

describe('paintingUrl', () => {
  it('builds the Commons thumbnail address', () => {
    expect(paintingUrl(some[1])).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/F1.jpg/1280px-F1.jpg')
  })

  it('escapes awkward file names', () => {
    const p = { ...some[0], file: '5/59/Monet - Impression, Sunrise?.jpg' }
    const url = paintingUrl(p)
    expect(url).not.toContain(' ')
    expect(url).not.toContain('?')
    expect(decodeURIComponent(url)).toContain('1280px-Monet - Impression, Sunrise?.jpg')
  })
})

describe('googlePage', () => {
  it('links to the work\'s own page on Google Arts & Culture when its id is known', () => {
    expect(googlePage({ ...some[0], google: 'bgEuwDxel93-Pg' })).toBe('https://artsandculture.google.com/asset/wd/bgEuwDxel93-Pg')
  })

  it('searches there for the title and painter otherwise', () => {
    expect(googlePage({ ...some[0], title: 'Impression, Sunrise', artist: 'Claude Monet' }))
      .toBe('https://artsandculture.google.com/search?q=Impression%2C%20Sunrise%20Claude%20Monet')
  })

  it('knows the id of about half the catalogue', () => {
    const known = PAINTINGS.filter((p) => p.google !== null)
    expect(known.length).toBeGreaterThan(PAINTINGS.length * 0.5)
    for (const p of known) expect(p.google).toMatch(/^[\w-]+$/)
  })
})

describe('caption', () => {
  it('names the painting, painter and year', () => {
    expect(caption(some[2])).toBe('T2 · A, 1802')
  })

  it('leaves the year out when it is unknown', () => {
    expect(caption({ ...some[2], year: null })).toBe('T2 · A')
  })
})

describe('pickPainting', () => {
  it('never repeats one seen recently while others remain', () => {
    for (let i = 0; i < 50; i++) expect(pickPainting([0, 1, 3], Math.random, some).id).toBe(2)
  })

  it('once all are seen, brings back the ones seen longest ago', () => {
    for (let i = 0; i < 50; i++) expect([2, 0]).toContain(pickPainting([2, 0, 3, 1], Math.random, some).id)
  })

  it('copes with a random source that returns 1', () => {
    expect(pickPainting([], () => 1, some).id).toBe(3)
  })
})

describe('rememberPainting', () => {
  it('adds the newest at the end without duplicates', () => {
    expect(rememberPainting([1, 2, 3], 2)).toEqual([1, 3, 2])
  })

  it('forgets the oldest beyond the limit', () => {
    expect(rememberPainting([1, 2, 3], 4, 3)).toEqual([2, 3, 4])
  })
})
