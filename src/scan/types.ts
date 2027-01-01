/** A point measured in units of the picture's longer side, so distances are the same in x and y. */
export type Pt = [number, number]
/** top-left, top-right, bottom-right, bottom-left */
export type Quad = [Pt, Pt, Pt, Pt]

export interface Found {
  quad: Quad
  /** What the four sides (top, right, bottom, left) really look like, or null when they're just straight. */
  bends: Bends | null
  /** 0..1, how sure we are that this is a sheet of paper */
  score: number
  /** which sides run out of the picture (top, right, bottom, left) */
  cut: [boolean, boolean, boolean, boolean]
  /** share of the picture covered by the paper */
  area: number
}

/** One side of the paper, measured at STEPS evenly spaced points. */
export interface Side {
  /** how far the side bows outward from a straight line: the curl of the paper */
  bow: Float32Array
  /** how far inside that line the paper actually starts: tears, notches, folded corners */
  rim: Float32Array
}
export type Bends = [Side, Side, Side, Side]
export const STEPS = 49
export const straight = (): Side => ({ bow: new Float32Array(STEPS), rim: new Float32Array(STEPS) })

export type Look = 'clean' | 'original' | 'mono'

export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}
