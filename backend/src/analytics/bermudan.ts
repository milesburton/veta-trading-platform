/**
 * Bermudan swaptions on a one-factor Hull-White trinomial tree (Hull and White, 1994), fitted to
 * today's discount curve. The short-rate vol is calibrated so the tree reprices the first
 * co-terminal European swaption at the quoted vol; the Bermudan is then valued by rolling back
 * with an exercise check on every exercise date. See platform/rates-bermudan in the docs.
 */

/** Mean reversion of the short rate; fixed rather than calibrated (a common desk default). */
export const MEAN_REVERSION = 0.03;
const STEPS_PER_PERIOD = 6; // tree steps per fixed-leg period: monthly on semi-annual
const SIGMA_RANGE: [number, number] = [1e-6, 0.1];
const CALIBRATION_ITERATIONS = 40;
const CALIBRATION_TOLERANCE = 1e-10; // per unit notional: a cent on 100m

export interface BermudanSpec {
  dates: number[]; // exercise times in years, ascending; the first is the start of the swap
  maturity: number; // final swap maturity in years (co-terminal)
  fixedStep: number; // fixed-leg accrual in years
  strike: number;
  omega: 1 | -1; // +1 payer (pay fixed on exercise), -1 receiver
  notional: number;
}

type Discount = (t: number) => number;

/**
 * Steps of `dt` after an optional short first step (`stub`), so the first exercise date and every
 * later fixed-leg date fall exactly on the grid.
 */
interface Grid {
  dt: number;
  stub: number; // 0, or the length of the first step (0 < stub < dt)
  steps: number;
  exercise: Set<number>; // step indices
  pays: Set<number>; // fixed-leg payment step indices after the first exercise
}

interface Branch {
  k: number; // middle destination node
  p: [number, number, number]; // up, middle, down
}

interface Tree {
  grid: Grid;
  dx: number;
  jmax: number;
  alphas: number[];
  branches: Map<number, Branch>;
  stubBranch: Branch;
}

/** Exercise dates from `first`, every `every` years, before the co-terminal maturity. */
export function exerciseSchedule(first: number, tenor: number, every: number): number[] {
  const count = Math.max(1, Math.ceil(tenor / every - 1e-9));
  return Array.from({ length: count }, (_, i) => first + i * every);
}

type Spacing = Pick<Grid, "dt" | "stub">;

const timeAt = (g: Spacing, i: number): number => {
  if (g.stub === 0) return i * g.dt;
  return i === 0 ? 0 : g.stub + (i - 1) * g.dt;
};

const lengthAt = (g: Spacing, i: number): number => timeAt(g, i + 1) - timeAt(g, i);

const indexOf = (g: Spacing, t: number): number =>
  g.stub === 0 ? Math.round(t / g.dt) : 1 + Math.round((t - g.stub) / g.dt);

function gridFor(spec: BermudanSpec): Grid {
  const first = spec.dates[0];
  const dt = spec.fixedStep / STEPS_PER_PERIOD;
  const whole = Math.floor(first / dt + 1e-9);
  const rest = first - whole * dt;
  const shape: Spacing = { dt, stub: rest > 1e-9 ? rest : 0 };
  const payCount = Math.round((spec.maturity - first) / spec.fixedStep);
  const pays = Array.from({ length: payCount }, (_, i) => first + (i + 1) * spec.fixedStep);
  return {
    ...shape,
    steps: indexOf(shape, spec.maturity),
    exercise: new Set(spec.dates.map((t) => indexOf(shape, t))),
    pays: new Set(pays.map((t) => indexOf(shape, t))),
  };
}

const NORMAL = (j: number, m: number): Branch => ({
  k: j,
  p: [
    1 / 6 + (j * j * m * m + j * m) / 2,
    2 / 3 - j * j * m * m,
    1 / 6 + (j * j * m * m - j * m) / 2,
  ],
});

const TOP = (j: number, m: number): Branch => ({
  k: j - 1,
  p: [
    7 / 6 + (j * j * m * m + 3 * j * m) / 2,
    -1 / 3 - j * j * m * m - 2 * j * m,
    1 / 6 + (j * j * m * m + j * m) / 2,
  ],
});

const BOTTOM = (j: number, m: number): Branch => ({
  k: j + 1,
  p: [
    1 / 6 + (j * j * m * m - j * m) / 2,
    -1 / 3 - j * j * m * m + 2 * j * m,
    7 / 6 + (j * j * m * m - 3 * j * m) / 2,
  ],
});

function branchFor(j: number, jmax: number, m: number): Branch {
  if (j === jmax) return TOP(j, m);
  return j === -jmax ? BOTTOM(j, m) : NORMAL(j, m);
}

/** From the root over a short first step: variance matches sigma^2 * stub on the same dx. */
const stubBranchFor = (g: Grid): Branch => {
  const share = g.stub / (6 * g.dt);
  return { k: 0, p: [share, 1 - 2 * share, share] };
};

const branchAt = (tree: Tree, step: number, j: number): Branch =>
  step === 0 && tree.grid.stub > 0 ? tree.stubBranch : (tree.branches.get(j) as Branch);

const nodes = (width: number): number[] =>
  Array.from({ length: 2 * width + 1 }, (_, i) => i - width);

const widthAt = (tree: Pick<Tree, "jmax">, step: number): number => Math.min(step, tree.jmax);

/** Arrow-Debreu prices one step on, given this step's prices and its fitted shift. */
function nextStates(tree: Tree, step: number, q: Map<number, number>): Map<number, number> {
  const out = new Map<number, number>();
  const h = lengthAt(tree.grid, step);
  for (const [j, value] of q) {
    const { k, p } = branchAt(tree, step, j);
    const weight = value * Math.exp(-(tree.alphas[step] + j * tree.dx) * h);
    for (const [i, prob] of p.entries()) {
      out.set(k + 1 - i, (out.get(k + 1 - i) ?? 0) + weight * prob);
    }
  }
  return out;
}

/** The shift at a step that makes the tree reprice the discount factor one step later. */
function fittedAlpha(tree: Tree, step: number, q: Map<number, number>, df: number): number {
  const h = lengthAt(tree.grid, step);
  const sum = [...q].reduce((s, [j, v]) => s + v * Math.exp(-j * tree.dx * h), 0);
  return (Math.log(sum) - Math.log(df)) / h;
}

function buildTree(sigma: number, grid: Grid, discount: Discount): Tree {
  const m = Math.exp(-MEAN_REVERSION * grid.dt) - 1;
  const jmax = Math.ceil(0.184 / -m);
  const tree: Tree = {
    grid,
    dx: sigma * Math.sqrt(3 * grid.dt),
    jmax,
    alphas: [],
    branches: new Map(nodes(jmax).map((j) => [j, branchFor(j, jmax, m)])),
    stubBranch: stubBranchFor(grid),
  };
  let q = new Map([[0, 1]]);
  for (let step = 0; step < grid.steps; step++) {
    tree.alphas.push(fittedAlpha(tree, step, q, discount(timeAt(grid, step + 1))));
    q = nextStates(tree, step, q);
  }
  return tree;
}

interface Layer {
  bond: Map<number, number>; // the swap's fixed leg plus principal, per unit notional
  option: Map<number, number>;
}

/** Expected discounted value one step back, at node j. */
function stepBack(tree: Tree, step: number, j: number, values: Map<number, number>): number {
  const { k, p } = branchAt(tree, step, j);
  const expected = p.reduce((s, prob, i) => s + prob * (values.get(k + 1 - i) ?? 0), 0);
  return Math.exp(-(tree.alphas[step] + j * tree.dx) * lengthAt(tree.grid, step)) * expected;
}

/** One step of the rollback: discount, then exercise, then add any coupon paid at this step. */
function layerAt(tree: Tree, grid: Grid, spec: BermudanSpec, step: number, next: Layer): Layer {
  const coupon = grid.pays.has(step) ? spec.strike * spec.fixedStep : 0;
  const exercisable = grid.exercise.has(step);
  const layer: Layer = { bond: new Map(), option: new Map() };
  for (const j of nodes(widthAt(tree, step))) {
    const bond = stepBack(tree, step, j, next.bond);
    const hold = stepBack(tree, step, j, next.option);
    const exercise = exercisable ? spec.omega * (1 - bond) : 0;
    layer.bond.set(j, bond + coupon);
    layer.option.set(j, Math.max(hold, exercise));
  }
  return layer;
}

/** The option's value today per unit notional, exercisable on `grid.exercise`. */
function rollback(tree: Tree, grid: Grid, spec: BermudanSpec): number {
  const last = nodes(widthAt(tree, grid.steps));
  let layer: Layer = {
    bond: new Map(last.map((j) => [j, 1 + spec.strike * spec.fixedStep])),
    option: new Map(last.map((j) => [j, 0])),
  };
  for (let step = grid.steps - 1; step >= 0; step--) {
    layer = layerAt(tree, grid, spec, step, layer);
  }
  return layer.option.get(0) ?? 0;
}

const europeanGrid = (grid: Grid, spec: BermudanSpec): Grid => ({
  ...grid,
  exercise: new Set([indexOf(grid, spec.dates[0])]),
});

interface Bracket {
  lo: number;
  flo: number;
  hi: number;
  fhi: number;
  side: -1 | 0 | 1; // which end moved last, for the Illinois halving
}

/** One Illinois (modified regula falsi) step on a bracket around the root of `f`. */
function narrow(b: Bracket, f: (x: number) => number): Bracket {
  const x = b.hi - (b.fhi * (b.hi - b.lo)) / (b.fhi - b.flo);
  const fx = f(x);
  if (fx < 0) {
    return { lo: x, flo: fx, hi: b.hi, fhi: b.side === -1 ? b.fhi / 2 : b.fhi, side: -1 };
  }
  return { lo: b.lo, flo: b.side === 1 ? b.flo / 2 : b.flo, hi: x, fhi: fx, side: 1 };
}

const solved = (b: Bracket): boolean =>
  Math.min(Math.abs(b.flo), Math.abs(b.fhi)) < CALIBRATION_TOLERANCE || b.hi - b.lo < 1e-12;

const best = (b: Bracket): number => (Math.abs(b.flo) < Math.abs(b.fhi) ? b.lo : b.hi);

/** A bracket around the root of `f` on SIGMA_RANGE, or the end to use when there is none. */
function bracketFor(f: (x: number) => number): Bracket | number {
  const [lo, hi] = SIGMA_RANGE;
  const b: Bracket = { lo, flo: f(lo), hi, fhi: f(hi), side: 0 };
  if (b.flo >= 0) return lo;
  return b.fhi <= 0 ? hi : b;
}

function solve(start: Bracket, f: (x: number) => number): number {
  let b = start;
  for (let i = 0; i < CALIBRATION_ITERATIONS && !solved(b); i++) b = narrow(b, f);
  return best(b);
}

/** The short-rate vol at which the tree's first-date European is worth `target` (per notional). */
function calibrate(grid: Grid, spec: BermudanSpec, discount: Discount, target: number): number {
  const european = europeanGrid(grid, spec);
  const f = (sigma: number) => rollback(buildTree(sigma, grid, discount), european, spec) - target;
  const b = bracketFor(f);
  return typeof b === "number" ? b : solve(b, f);
}

export interface BermudanValue {
  price: number; // Bermudan PV in currency
  treeEuropean: number; // the tree's first-date European PV, matching the calibration target
  sigma: number; // calibrated Hull-White short-rate vol
}

/**
 * Prices a Bermudan swaption whose first-date European is worth `europeanPrice` (in currency,
 * from Black or Bachelier at the quoted vol).
 */
export function priceBermudan(
  spec: BermudanSpec,
  discount: Discount,
  europeanPrice: number
): BermudanValue {
  const grid = gridFor(spec);
  const sigma = calibrate(grid, spec, discount, europeanPrice / spec.notional);
  const tree = buildTree(sigma, grid, discount);
  return {
    price: rollback(tree, grid, spec) * spec.notional,
    treeEuropean: rollback(tree, europeanGrid(grid, spec), spec) * spec.notional,
    sigma,
  };
}
