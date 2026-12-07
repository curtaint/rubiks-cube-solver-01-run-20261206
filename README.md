# Rubik's Cube Solver

Entry for make.fun's `rubiks-cube-solver-01-run-20261206` — build the best
Rubik's Cube solver. One program (`main.ts`, Node 22, no dependencies) reads
10 scrambled cubes from `/input/<id>/cube.txt` and writes a solution for each
to `/output/<id>/solution.txt`, in under 60 seconds for the whole set.

## How it works

An original implementation of Herbert Kociemba's two-phase algorithm
(cubie model, corner/edge orientation and permutation coordinates, move
tables and pruning tables), with a driver that squeezes shorter solutions
out of it:

1. **Whole-cube rotations.** The first solution is taken over all 24
   orientations of the cube (the facelet string is relabelled, solved, and
   the moves mapped back), keeping the shortest.
2. **Node-budgeted improvement.** A fixed search-node budget (never the
   wall clock, so two runs write identical bytes) is spent looking for a
   solution one move shorter than the best so far, longest solutions first,
   up to two rounds.

## Practice-set results

Scored with the kit's own scorer on the published practice set
(`rubiks-cube-solver-01-run-20261206-kit/practice/`):

| | Score (of 1,000,000) | Solution lengths |
|---|---|---|
| This entry | **658,050** | 20, 20, 20, 21, 19, 20, 21, 19, 19, 20 |
| House baseline (two-phase 1.0.0) | 585,405 | mostly 22 |

All 10 cubes solved (`passed: 1`, `answered: 10/10`). Runtime about 14 s
for the set on this machine, against the 60 s limit. Two runs produce
byte-identical outputs.

## Run it locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Licence

MIT. See `LICENSE`.
