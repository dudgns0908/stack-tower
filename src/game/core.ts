// Pure game logic for Stack Tower. No DOM access — fully unit-testable.

export const WORLD = {
  /** Visible world width in world units (wide sweep around the tower). */
  width: 230,
  /** Width of the base block. */
  baseWidth: 100,
  /** Height of every block (world units). */
  blockHeight: 16,
  /** Max center offset (world units) that still counts as Perfect (~75ms window at start speed). */
  perfectEps: 3,
  /** Width regained (world units) on a Perfect, capped at baseWidth. */
  perfectRegrow: 3,
  gravity: 420,
  /** Mover speed at level 0 (world units / s). */
  baseSpeed: 80,
  /** Mover speed multiplier per level. */
  speedGrowth: 1.05,
  /** Mover speed cap (world units / s). */
  maxSpeed: 240,
  /** Debris below this world Y is removed. */
  debrisFloor: -220,
  /** Consecutive perfects needed to earn one shield charge. */
  shieldEvery: 5,
  /** Maximum shield charges that can be stockpiled. */
  maxShields: 3,
  /** Block level from which movers may fake-out (reverse mid-sweep). */
  fakeoutFrom: 25,
  /** Every N-th level from fakeoutFrom on arms a fake-out. */
  fakeoutEvery: 3,
  /** Level from which high-altitude gusts modulate mover speed. */
  gustFrom: 40,
  /** Amplitude of the gust speed modulation (fraction of base speed). */
  gustAmp: 0.22,
} as const;

export interface Block {
  /** Center X in world units. */
  x: number;
  /** Width in world units. */
  width: number;
  /** Stack index; 0 is the base. */
  level: number;
  /** Hue (degrees) used by the renderer. */
  hue: number;
}

export interface Debris {
  x: number;
  /** Bottom Y in world units. */
  y: number;
  width: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  hue: number;
  alpha: number;
}

export interface Mover {
  x: number;
  width: number;
  dir: 1 | -1;
  speed: number;
  /** World X where an armed fake-out reverses the mover; null when none. */
  fake: number | null;
  /** Seconds of warning blink left after a fake-out fires. */
  blip: number;
}

export type Status = 'ready' | 'playing' | 'paused' | 'over';

export type PlaceEvent =
  | { type: 'normal'; level: number; x: number; y: number; hue: number; score: number; gained: number; width: number; delta: number }
  | { type: 'perfect'; level: number; x: number; y: number; hue: number; score: number; gained: number; combo: number; width: number; delta: number }
  | { type: 'shield'; level: number; x: number; y: number; hue: number; score: number; gained: number; width: number; delta: number }
  | { type: 'miss'; level: number; x: number; y: number; hue: number };

/** Mover speed for the block that will be placed at `level`. */
export function speedForLevel(level: number): number {
  return Math.min(WORLD.baseSpeed * Math.pow(WORLD.speedGrowth, level), WORLD.maxSpeed);
}

/** Points awarded for a Perfect placement with `combo` consecutive perfects (combo >= 1). */
export function perfectPoints(combo: number): number {
  return 2 + Math.min(combo - 1, 3);
}

/** Perfect tolerance for a block of `width`: fixed cap, shrinks for very thin blocks. */
export function perfectTolerance(width: number): number {
  return Math.min(WORLD.perfectEps, width * 0.06);
}

/** Curated teal→violet→magenta ramp, mirrored so it never crosses green/yellow hues. */
const HUE_RAMP = [195, 225, 255, 285, 315, 340];

/** Levels per hue direction: consecutive blocks differ by a few degrees, so the
 *  tower reads as one smooth gradient ribbon instead of stepped rainbow bands. */
const HUE_SWEEP = 20;

export function hueFor(level: number): number {
  const cycle = HUE_SWEEP * 2;
  const t = ((level % cycle) + cycle) % cycle;
  const pos = t <= HUE_SWEEP ? t : cycle - t;
  const lo = HUE_RAMP[0];
  const hi = HUE_RAMP[HUE_RAMP.length - 1];
  return lo + (hi - lo) * (pos / HUE_SWEEP);
}

/** Target silhouette of one run: the picture the blocks assemble into. */
export interface Blueprint {
  name: string;
  height: number;
  /** Target width per level, monotonically non-increasing. */
  widths: number[];
}

function bp(name: string, widths: number[]): Blueprint {
  return { name, height: widths.length, widths };
}

function profile(steps: [number, number][]): number[] {
  const out: number[] = [];
  for (const [w, n] of steps) for (let i = 0; i < n; i++) out.push(w);
  return out;
}

/** Three finished-tower pictures; consecutive runs cycle through them. */
export const BLUEPRINTS: Blueprint[] = [
  bp('아르데코', profile([[100, 8], [84, 6], [70, 6], [58, 6], [46, 6], [36, 4], [28, 4], [20, 4], [12, 4], [8, 6]])),
  bp('스파이어', Array.from({ length: 48 }, (_, i) => Math.max(8, Math.round(100 * Math.pow(1 - i / 52, 1.25))))),
  bp('오벨리스크', profile([[100, 4], [64, 4], [52, 6], [44, 6], [36, 6], [30, 6], [24, 6], [18, 6], [12, 4]])),
];

/** Placed widths within this distance of the blueprint count as a match. */
export const BLUEPRINT_EPS = 2.5;

export class GameCore {
  tower: Block[] = [];
  mover: Mover | null = null;
  debris: Debris[] = [];
  status: Status = 'ready';
  score = 0;
  combo = 0;
  bestCombo = 0;
  /** Blocks placed so far (tower.length - 1). */
  placed = 0;
  /** Perfect placements so far. */
  perfects = 0;
  /** Forgiveness charges earned by combo streaks; spent on a miss instead of game over. */
  shields = 0;
  /** Run clock in seconds; drives the high-altitude gust phase. */
  private clock = 0;
  /** The finished-tower picture this run assembles. */
  blueprint: Blueprint = BLUEPRINTS[0];
  /** Floors whose placed width matched the blueprint. */
  matched = 0;
  private runs = 0;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.tower = [{ x: 0, width: WORLD.baseWidth, level: 0, hue: hueFor(0) }];
    this.mover = null;
    this.debris = [];
    this.status = 'ready';
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.placed = 0;
    this.perfects = 0;
    this.shields = 0;
    this.clock = 0;
    this.matched = 0;
  }

  start(): void {
    this.reset();
    this.blueprint = BLUEPRINTS[this.runs % BLUEPRINTS.length];
    this.runs += 1;
    this.status = 'playing';
    this.spawnMover();
  }

  togglePause(): void {
    if (this.status === 'playing') this.status = 'paused';
    else if (this.status === 'paused') this.status = 'playing';
  }

  get top(): Block {
    return this.tower[this.tower.length - 1];
  }

  /** World Y of the top surface of the highest block. */
  get towerTopY(): number {
    return this.tower.length * WORLD.blockHeight;
  }

  /** Blueprint target width for `level` (clamped past the crown). */
  targetWidth(level: number): number {
    return this.blueprint.widths[Math.min(level, this.blueprint.widths.length - 1)];
  }

  private spawnMover(): void {
    const width = this.top.width;
    const half = WORLD.width / 2;
    // Alternate sides so the rhythm stays readable.
    const dir: 1 | -1 = this.placed % 2 === 0 ? 1 : -1;
    const x = dir === 1 ? -half + width / 2 : half - width / 2;
    // Late in the run some sweeps fake-out: a deterministic mid-sweep reversal.
    const level = this.tower.length;
    const limit = half - width / 2;
    const armed = level >= WORLD.fakeoutFrom && level % WORLD.fakeoutEvery === 0;
    const fake = armed ? (level % 2 === 0 ? -1 : 1) * limit * 0.25 : null;
    this.mover = { x, width, dir, speed: speedForLevel(this.placed), fake, blip: 0 };
  }

  update(dt: number): void {
    if (this.status === 'paused') return;
    this.clock += dt;

    for (const d of this.debris) {
      d.vy -= WORLD.gravity * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.rot += d.vrot * dt;
      d.alpha = Math.max(0, d.alpha - dt * 0.45);
    }
    if (this.debris.length > 0) {
      this.debris = this.debris.filter((d) => d.y > WORLD.debrisFloor && d.alpha > 0);
    }

    if (this.status !== 'playing' || !this.mover) return;

    const m = this.mover;
    m.blip = Math.max(0, m.blip - dt);
    const limit = WORLD.width / 2 - m.width / 2;
    const prev = m.x;
    m.x += m.dir * m.speed * this.gustFactor() * dt;
    if (m.fake !== null && prev !== m.x && (prev - m.fake) * (m.x - m.fake) <= 0) {
      // Fake-out: reverse once at the armed point, then carry on to the edge.
      m.dir = m.dir === 1 ? -1 : 1;
      m.fake = null;
      m.blip = 0.4;
    }
    if (m.x >= limit) {
      m.x = limit;
      m.dir = -1;
    } else if (m.x <= -limit) {
      m.x = -limit;
      m.dir = 1;
    }
  }

  /** Current gust speed multiplier (1.0 below the gust altitude). */
  gustFactor(): number {
    return this.placed >= WORLD.gustFrom
      ? 1 + WORLD.gustAmp * Math.sin(this.clock * 1.1 + this.placed * 0.7)
      : 1;
  }

  /**
   * Drop the current mover. Returns what happened, or null when not playable.
   * Scoring: normal +1 (combo reset); Perfect +2 + min(combo-1, 3) bonus.
   * A miss is absorbed by a shield charge (block snaps back, +1) when one is held.
   */
  place(): PlaceEvent | null {
    if (this.status !== 'playing' || !this.mover) return null;

    const m = this.mover;
    const top = this.top;
    const level = this.tower.length;
    const y = level * WORLD.blockHeight;
    const hue = hueFor(level);
    const delta = m.x - top.x;
    this.mover = null;

    // Perfect: snap onto the block below and regain a sliver of width.
    if (Math.abs(delta) <= perfectTolerance(top.width)) {
      const width = m.width + Math.min(WORLD.perfectRegrow, WORLD.baseWidth - m.width, Math.max(0, this.targetWidth(level) - m.width));
      this.tower.push({ x: top.x, width, level, hue });
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.perfects += 1;
      if (this.combo % WORLD.shieldEvery === 0) this.shields = Math.min(this.shields + 1, WORLD.maxShields);
      if (Math.abs(width - this.targetWidth(level)) <= BLUEPRINT_EPS) this.matched += 1;
      const gained = perfectPoints(this.combo);
      this.score += gained;
      this.placed += 1;
      this.spawnMover();
      return { type: 'perfect', level, x: top.x, y, hue, score: this.score, gained, combo: this.combo, width, delta };
    }

    const mLeft = m.x - m.width / 2;
    const mRight = m.x + m.width / 2;
    const tLeft = top.x - top.width / 2;
    const tRight = top.x + top.width / 2;
    const oLeft = Math.max(mLeft, tLeft);
    const oRight = Math.min(mRight, tRight);
    const overlap = oRight - oLeft;

    // No overlap at all: a shield charge absorbs the miss, else the mover falls.
    if (overlap <= 0) {
      if (this.shields > 0) {
        this.shields -= 1;
        this.tower.push({ x: top.x, width: m.width, level, hue });
        if (Math.abs(m.width - this.targetWidth(level)) <= BLUEPRINT_EPS) this.matched += 1;
        this.combo = 0;
        const gained = 1;
        this.score += gained;
        this.placed += 1;
        this.spawnMover();
        return { type: 'shield', level, x: top.x, y, hue, score: this.score, gained, width: m.width, delta };
      }
      this.debris.push({
        x: m.x,
        y,
        width: m.width,
        vx: delta > 0 ? 70 : -70,
        vy: 60,
        rot: 0,
        vrot: delta > 0 ? 3.2 : -3.2,
        hue,
        alpha: 1,
      });
      this.combo = 0;
      this.status = 'over';
      return { type: 'miss', level, x: m.x, y, hue };
    }

    // Partial overlap: keep the intersection, the rest becomes debris.
    this.tower.push({ x: (oLeft + oRight) / 2, width: overlap, level, hue });
    if (Math.abs(overlap - this.targetWidth(level)) <= BLUEPRINT_EPS) this.matched += 1;
    if (delta > 0) {
      this.debris.push({
        x: (oRight + mRight) / 2,
        y,
        width: mRight - oRight,
        vx: 95,
        vy: 40,
        rot: 0,
        vrot: 4.2,
        hue,
        alpha: 1,
      });
    } else {
      this.debris.push({
        x: (mLeft + oLeft) / 2,
        y,
        width: oLeft - mLeft,
        vx: -95,
        vy: 40,
        rot: 0,
        vrot: -4.2,
        hue,
        alpha: 1,
      });
    }
    this.combo = 0;
    const gained = 1;
    this.score += gained;
    this.placed += 1;
    this.spawnMover();
    return { type: 'normal', level, x: (oLeft + oRight) / 2, y, hue, score: this.score, gained, width: overlap, delta };
  }
}