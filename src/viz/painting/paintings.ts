import { CATALOGUE } from './catalogue'

export interface Painting {
  /** Index in the catalogue; stable for as long as the catalogue only grows at the end. */
  id: number
  title: string
  artist: string
  year: number | null
  /** Path on Wikimedia Commons: hash folders + file name. */
  file: string
  /** The work's asset id on Google Arts & Culture, where known. */
  google: string | null
}

export const PAINTINGS: readonly Painting[] = CATALOGUE.map(([title, artist, year, file, google], id) => ({
  id, title, artist, year, file, google,
}))

const COMMONS = 'https://upload.wikimedia.org/wikipedia/commons/thumb'

/** The painting scaled to `width` pixels wide. Commons only serves a fixed set of widths; 1280 is one. */
export function paintingUrl(p: Painting, width = 1280): string {
  const parts = p.file.split('/')
  const name = parts[parts.length - 1]
  return `${COMMONS}/${parts.map(encodeURIComponent).join('/')}/${width}px-${encodeURIComponent(name)}`
}

const GOOGLE = 'https://artsandculture.google.com'

/**
 * The work on Google Arts & Culture: its own page where its id is known, otherwise a search there
 * for the title and painter.
 */
export function googlePage(p: Painting): string {
  if (p.google) return `${GOOGLE}/asset/wd/${p.google}`
  return `${GOOGLE}/search?q=${encodeURIComponent(`${p.title} ${p.artist}`)}`
}

/** "Impression, Sunrise · Claude Monet, 1872" */
export function caption(p: Painting): string {
  return `${p.title} · ${p.artist}${p.year === null ? '' : `, ${p.year}`}`
}

/**
 * A painting that hasn't been shown lately. `recent` holds the ids already seen, newest last; once
 * everything has been seen, the ones seen longest ago come round again.
 */
export function pickPainting(recent: readonly number[], rand: () => number = Math.random, all = PAINTINGS): Painting {
  const seen = new Set(recent)
  let pool = all.filter((p) => !seen.has(p.id))
  if (pool.length === 0) {
    // Everything has been shown: offer the half seen longest ago.
    const stale = new Set(recent.slice(0, Math.ceil(recent.length / 2)))
    pool = all.filter((p) => stale.has(p.id))
    if (pool.length === 0) pool = [...all]
  }
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]
}

/** `recent` with `id` added as the newest, keeping at most `keep`. */
export function rememberPainting(recent: readonly number[], id: number, keep = PAINTINGS.length): number[] {
  return [...recent.filter((r) => r !== id), id].slice(-keep)
}
