// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
// An original implementation of Herbert Kociemba's two-phase algorithm
// (the standard coordinates, move tables and pruning tables as described in
// Kociemba's work and in the cubejs lineage), with a driver that searches
// under whole-cube rotations and spends a fixed node budget per cube looking
// for shorter solutions. Deterministic: it counts search nodes, never reads
// the wall clock, and uses no randomness, so two runs write the same bytes.
//
// Usage: node main.ts, with MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// (defaults /input and /output). Reads /input/<id>/cube.txt (54-letter
// Kociemba facelet string, faces U, R, F, D, L, B) and writes
// /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
//
// Licence: MIT. See LICENSE.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---------------------------------------------------------------- cubie model
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7) and edges UR, UF, UL,
// UB, DR, DF, DL, DB, FR, FL, BL, BR (0..11). A cube is cp/co (corners) and
// ep/eo (edges): cp[i] is the cubie at position i, co[i] its twist.
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// The six face turns as cubie permutations and orientation deltas
// (Kociemba's standard tables, faces U R F D L B).
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(o?: Cube) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  cornerMultiply(m: { cp: number[]; co: number[] }): Cube {
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }
  edgeMultiply(m: { ep: number[]; eo: number[] }): Cube {
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  // Move number m: face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- facelets
// Kociemba's facelet string: 54 letters, faces U, R, F, D, L, B, nine each,
// row by row as seen from outside with U up for R, F, L and B, F at the
// bottom of U's picture and F at the top of D's. Solved:
// UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB.
const fIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function cubeFromFacelets(s: string): Cube | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates
// The two-phase coordinates (Kociemba): corner twist (3^7), edge flip (2^11),
// the slice edges FR..BR (12 choose 4 * 4! = 11880), the corners URF..DLF
// (20160), the edges UR..DF (20160), UR..UL (1320) and UB..DF (1320).
const Cnk = (n: number, k: number): number => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};
const factorial = (n: number): number => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const rotateLeft = (a: number[], l: number, r: number): void => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotateRight = (a: number[], l: number, r: number): void => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

function permutationIndex(corners: boolean, start: number, end: number, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube: Cube, index: number): Cube {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = (cube as unknown as Record<string, number[]>)[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(our, 0, j);
          k--;
        }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[maxOur - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube: Cube): number {
      const perm = (cube as unknown as Record<string, number[]>)[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) {
          rotateLeft(our, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube: Cube, twist: number): Cube {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube: Cube, flip: number): Cube {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const cornerParity = (cube: Cube): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face f (no face twice running, opposite
// faces only in the order U D, R L, F B).
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const T: Record<string, Int32Array | Uint8Array> = {};

function moveTable(corners: boolean, coord: string, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    (COORD as Record<string, { set: (c: Cube, v: number) => Cube; get: (c: Cube) => number }>)[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        (cube as unknown as Record<string, (m: unknown) => Cube>)[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = (COORD as Record<string, { get: (c: Cube) => number }>)[coord].get(cube);
      }
      (cube as unknown as Record<string, (m: unknown) => Cube>)[apply](BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) {
          table[j] = depth + 1;
          done++;
        }
      }
    }
  }
  return table;
}

function initTables(): void {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            v = -1;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      (T.merge as Int32Array)[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  const twist = T.twist as Int32Array;
  const flip = T.flip as Int32Array;
  const frtobr = T.FRtoBR as Int32Array;
  const urftodlf = T.URFtoDLF as Int32Array;
  const urtodf = T.URtoDF as Int32Array;
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const tw = (i / N_SLICE1) | 0;
    return twist[tw * 18 + m] * N_SLICE1 + ((frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const fl = (i / N_SLICE1) | 0;
    return flip[fl * 18 + m] * N_SLICE1 + ((frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (urftodlf[c * 18 + m] * N_SLICE2 + frtobr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (urtodf[c * 18 + m] * N_SLICE2 + frtobr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = new Uint8Array([1]);
}

// ---------------------------------------------------------------- the search
// Two-phase search: phase 1 by iterative deepening to the subgroup
// <U, D, R2, F2, L2, B2>, then phase 2 inside the moves left. It keeps the
// shortest solution found within maxLength moves and a node budget, and
// reports whether the search ran out (exhausted) or stopped on the budget.
interface SolveResult {
  moves: number[] | null;
  nodes: number;
  exhausted: boolean;
}

function solve(cube: Cube, opts: { maxLength?: number; nodes?: number; first?: boolean } = {}): SolveResult {
  initTables();
  const maxLength = opts.maxLength ?? 22;
  const nodeCap = opts.nodes ?? Infinity;
  const first = opts.first ?? false;
  const flip = T.flip as Int32Array;
  const twist = T.twist as Int32Array;
  const frtobr = T.FRtoBR as Int32Array;
  const urftodlf = T.URFtoDLF as Int32Array;
  const urtodf = T.URtoDF as Int32Array;
  const urtoul = T.URtoUL as Int32Array;
  const ubtodf = T.UBtoDF as Int32Array;
  const merge = T.merge as Int32Array;
  const sliceFlip = T.sliceFlip as Uint8Array;
  const sliceTwist = T.sliceTwist as Uint8Array;
  const sliceURFtoDLFParity = T.sliceURFtoDLFParity as Uint8Array;
  const sliceURtoDFParity = T.sliceURtoDFParity as Uint8Array;

  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (fl: number, tw: number, sl: number): number =>
    Math.max(sliceFlip[N_SLICE1 * fl + sl], sliceTwist[N_SLICE1 * tw + sl]);
  const dist2 = (utd: number, utl: number, frb: number, par: number): number =>
    Math.max(sliceURtoDFParity[(N_SLICE2 * utd + frb) * 2 + par], sliceURFtoDLFParity[(N_SLICE2 * utl + frb) * 2 + par]);

  function phase2(depth: number, togo: number, utd: number, utl: number, frb: number, par: number, last: number): boolean {
    if (++spent > nodeCap) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(utd, utl, frb, par) === 0;
    if (dist2(utd, utl, frb, par) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, urtodf[utd * 18 + m], urftodlf[utl * 18 + m], frtobr[frb * 18 + m], PARITY_MOVE[par][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let utl = urftodlf0;
    let frb = frtobr0;
    let par = parity0;
    let uul = urtoul0;
    let ubd = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      utl = urftodlf[utl * 18 + m];
      frb = frtobr[frb * 18 + m];
      par = PARITY_MOVE[par][m];
      uul = urtoul[uul * 18 + m];
      ubd = ubtodf[ubd * 18 + m];
    }
    const utd = merge[uul * 336 + ubd];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(utd, utl, frb, par);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, utd, utl, frb, par, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, fl: number, tw: number, sl: number, last: number): void {
    if (++spent > nodeCap) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(fl, tw, sl) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(fl, tw, sl) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, flip[fl * 18 + m], twist[tw * 18 + m], (frtobr[sl * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeCap), exhausted: !stop };
}

// ---------------------------------------------------------------- rotations
// Whole-cube rotations, built from the 3D geometry of the 54 facelets: each
// facelet has a position and an outward normal, and a rotation moves it to a
// new slot. Relabelling the cube by a rotation (permute the facelets, rename
// the colours by the face map) gives the same cube seen from another side,
// and the two-phase search finds a different first solution there; the
// shortest over all 24 rotations is kept, its moves mapped back by the
// inverse face map. Verified locally: a relabelled solved cube stays solved,
// and mapped-back solutions solve the original cube.
type Vec = [number, number, number];
const FNORM: Record<string, Vec> = { U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0] };
const FUP: Record<string, Vec> = { U: [0, 0, -1], D: [0, 0, 1], F: [0, 1, 0], B: [0, 1, 0], R: [0, 1, 0], L: [0, 1, 0] };
const vcross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vadd = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vscale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const vkey = (p: Vec, n: Vec): string => p.join(',') + '|' + n.join(',');

const FACELETS: { pos: Vec; normal: Vec }[] = [];
for (let f = 0; f < 6; f++) {
  const face = FACES[f];
  const n = FNORM[face];
  const u = FUP[face];
  const right = vcross(vscale(n, -1), u);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    FACELETS.push({ pos: vadd(vadd(n, vscale(right, c - 1)), vscale(u, 1 - r)), normal: n });
  }
}
const SLOT_BY_KEY = new Map(FACELETS.map((fl, i) => [vkey(fl.pos, fl.normal), i]));

type Mat = [Vec, Vec, Vec];
const applyMat = (M: Mat, v: Vec): Vec => [
  M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
  M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
  M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
];
const composeMat = (A: Mat, B: Mat): Mat => [applyMat(A, B[0]), applyMat(A, B[1]), applyMat(A, B[2])];
const MAT_ID: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const MAT_GEN: Mat[] = [
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
];

interface Rotation {
  perm: number[];
  faceMap: Record<string, string>;
  invFace: Record<string, string>;
}

function buildRotations(): Rotation[] {
  const seen = new Map<string, Mat>([[JSON.stringify(MAT_ID), MAT_ID]]);
  const queue: Mat[] = [MAT_ID];
  while (queue.length) {
    const M = queue.shift() as Mat;
    for (const G of MAT_GEN) {
      const C = composeMat(G, M);
      const k = JSON.stringify(C);
      if (!seen.has(k)) {
        seen.set(k, C);
        queue.push(C);
      }
    }
  }
  const out: Rotation[] = [];
  for (const M of seen.values()) {
    const perm = new Array(54);
    for (let i = 0; i < 54; i++) {
      const np = applyMat(M, FACELETS[i].pos);
      const nn = applyMat(M, FACELETS[i].normal);
      perm[SLOT_BY_KEY.get(vkey(np, nn)) as number] = i;
    }
    const faceMap: Record<string, string> = {};
    for (let f = 0; f < 6; f++) {
      const nn = applyMat(M, FNORM[FACES[f]]);
      faceMap[FACES[f]] = [...FACES].find((g) => FNORM[g].join() === nn.join()) as string;
    }
    const invFace: Record<string, string> = {};
    for (const [a, b] of Object.entries(faceMap)) invFace[b] = a;
    out.push({ perm, faceMap, invFace });
  }
  return out;
}

// Relabel a facelet string by a rotation: permute the facelets, rename the
// colours by the face map, so the centres match their faces again.
function relabelFacelets(s: string, rot: Rotation): string {
  let out = '';
  for (let j = 0; j < 54; j++) out += rot.faceMap[s[rot.perm[j]]];
  return out;
}

// Map a move list from the relabelled frame back to the original faces.
function mapMovesBack(moves: number[], rot: Rotation): number[] {
  return moves.map((m) => FACES.indexOf(rot.invFace[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

// ---------------------------------------------------------------- driver
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Node budgets only (never the clock, so two runs agree byte for byte).
// The whole set shares one improvement budget, spent longest-first.
const TOTAL_IMPROVE_NODES = 200_000_000;
const ROUND_CAP = 20_000_000;
let spentTotal = 0;

interface CubeWork {
  id: string;
  facelets: string;
  cube: Cube;
  best: number[];
  bestLen: number;
  rot: Rotation;
  relabelled: Cube;
}

function rotationPass(facelets: string, cube: Cube): CubeWork | null {
  const rotations = buildRotations();
  let best: number[] | null = null;
  let bestLen = 23;
  let bestRot: Rotation | null = null;
  let bestRelabelled: Cube | null = null;
  for (const rot of rotations) {
    const relabelled = relabelFacelets(facelets, rot);
    const c2 = cubeFromFacelets(relabelled);
    if (c2 === null) continue;
    const r = solve(c2, { maxLength: 22, first: true });
    if (!r.moves) continue;
    const back = mapMovesBack(r.moves, rot);
    if (back.length < bestLen && new Cube(cube).apply(back).isSolved()) {
      best = back;
      bestLen = back.length;
      bestRot = rot;
      bestRelabelled = c2;
    }
  }
  if (best === null || bestRot === null || bestRelabelled === null) {
    const r = solve(cube, { maxLength: 22, first: true });
    if (r.moves && new Cube(cube).apply(r.moves).isSolved()) {
      return { id: '', facelets, cube, best: r.moves, bestLen: r.moves.length, rot: rotations[0], relabelled: cube };
    }
    return null;
  }
  return { id: '', facelets, cube, best, bestLen, rot: bestRot, relabelled: bestRelabelled };
}

// One improvement attempt on a cube: look for a solution shorter than the
// current best, spending at most nodeCap nodes. Returns nodes spent.
function improve(w: CubeWork, nodeCap: number): number {
  const target = w.bestLen - 1;
  if (target < 18) return 0;
  const r = solve(w.relabelled, { maxLength: target, nodes: nodeCap });
  if (r.moves) {
    const back = mapMovesBack(r.moves, w.rot);
    if (back.length < w.bestLen && new Cube(w.cube).apply(back).isSolved()) {
      w.best = back;
      w.bestLen = back.length;
    }
  }
  return r.nodes;
}

function main(): void {
  initTables();
  const ids = readdirSync(INPUT_DIR).sort();
  const works: CubeWork[] = [];
  for (const id of ids) {
    const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const cube = cubeFromFacelets(facelets);
    if (cube === null) {
      works.push({ id, facelets, cube: new Cube(), best: [], bestLen: 99, rot: buildRotations()[0], relabelled: new Cube() });
      continue;
    }
    const w = rotationPass(facelets, cube);
    if (w === null) {
      works.push({ id, facelets, cube, best: [], bestLen: 99, rot: buildRotations()[0], relabelled: cube });
    } else {
      w.id = id;
      works.push(w);
    }
  }
  // Improvement rounds, longest solutions first, sharing one node budget.
  for (let round = 0; round < 2 && spentTotal < TOTAL_IMPROVE_NODES; round++) {
    const order = works.slice().sort((a, b) => b.bestLen - a.bestLen);
    for (const w of order) {
      if (spentTotal >= TOTAL_IMPROVE_NODES) break;
      if (w.bestLen <= 19) continue;
      const cap = Math.min(ROUND_CAP, TOTAL_IMPROVE_NODES - spentTotal);
      spentTotal += improve(w, cap);
    }
  }
  for (const w of works) {
    mkdirSync(join(OUTPUT_DIR, w.id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, w.id, 'solution.txt'), w.best.map(moveName).join(' ') + '\n');
  }
}

export { initTables, T, solve, cubeFromFacelets, Cube, buildRotations, relabelFacelets, mapMovesBack };

// Only run when executed directly (node main.ts); importing this module for
// tests must not solve anything.
if (process.argv[1] && (process.argv[1].endsWith('/main.ts') || process.argv[1].endsWith('/main.js'))) main();
